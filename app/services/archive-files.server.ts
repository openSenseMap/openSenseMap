import { z } from 'zod'
import {
	instant,
	observationId,
	ObservationError,
} from '~/lib/public-observations'

const metadataId = z.object({
	id: observationId.optional(),
	_id: observationId.optional(),
})
const metadata = metadataId.extend({
	sensors: z
		.array(
			metadataId.extend({
				title: z.string().max(256),
				unit: z.string().max(64).nullish(),
				count: z.int().nonnegative().optional(),
			}),
		)
		.max(1000),
})

function exactId(record: z.infer<typeof metadataId>) {
	const id = record.id ?? record._id
	if (!id || (record._id && id !== record._id))
		throw new ObservationError('Missing or conflicting archive IDs.')
	return id
}

function parseMetadata(text: string, boxId: string) {
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		throw new ObservationError('Invalid archive metadata.')
	}
	const parsed = metadata.safeParse(value)
	if (!parsed.success) throw new ObservationError('Invalid archive metadata.')
	if (exactId(parsed.data) !== boxId)
		throw new ObservationError('Archive box ID mismatch.')
	const ids = new Set<string>()
	return parsed.data.sensors.map((sensor) => {
		const sensorId = exactId(sensor)
		if (ids.has(sensorId))
			throw new ObservationError('Duplicate archive sensor ID.')
		ids.add(sensorId)
		return {
			sensorId,
			title: sensor.title,
			unit: sensor.unit ?? null,
			count: sensor.count,
		}
	})
}

// One reader per tool call. Use only a configured origin and paths derived
// from the public station record. Never follow links from archive content.
export function archiveFiles(
	origin: string,
	boxId: string,
	boxName: string,
	signal: AbortSignal,
) {
	const name = (boxName || 'unnamed_box').replace(/[^A-Za-z0-9._-]/g, '_')
	const directory = (day: string) => `${origin}/${day}/${boxId}-${name}/`
	let remaining = 4 * 1024 * 1024
	async function read(url: string, limit: number) {
		signal.throwIfAborted()
		try {
			const res = await fetch(url, {
				signal,
				redirect: 'error',
				credentials: 'omit',
			})
			if (res.status !== 200 || !res.body) {
				await res.body?.cancel()
				if (res.status === 404) return null
				throw new ObservationError(`Archive unavailable (HTTP ${res.status}).`)
			}
			const reader = res.body.getReader()
			try {
				const decoder = new TextDecoder('utf-8', { fatal: true })
				let text = ''
				while (true) {
					const { done, value } = await reader.read()
					if (done) return text + decoder.decode()
					// Count decoded body bytes, even for compressed or chunked responses.
					remaining -= value.byteLength
					limit -= value.byteLength
					if (remaining < 0 || limit < 0)
						throw new ObservationError(
							'Archive byte limit exceeded. Request fewer days.',
						)
					text += decoder.decode(value, { stream: true })
				}
			} finally {
				await reader.cancel().catch(() => {})
			}
		} catch (error) {
			if (error instanceof ObservationError || signal.aborted) throw error
			throw new ObservationError('Archive unavailable. Retry later.')
		}
	}
	return {
		async sensors(day: string) {
			const text = await read(
				directory(day) + name + '-' + day + '.json',
				128 * 1024,
			)
			return text === null ? null : parseMetadata(text, boxId)
		},
		async readings(day: string, sensorId: string) {
			const url = directory(day) + sensorId + '-' + day + '.csv'
			const text = await read(url, 1024 * 1024)
			return text === null ? null : { url, text }
		},
	}
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

// The archive worker writes UTC timestamps and numeric fields without quoting.
// Earlier stationary files omit both coordinate columns. Never parse a whole
// CSV tail as a value or treat an empty cell as a zero.
export function parseArchiveCsv(
	text: string,
	day: string,
	expected: number | undefined,
	onRow: (time: number, value: number | null) => void,
) {
	const [header, ...lines] = text.trim().split(/\r?\n/)
	if (
		header !== 'createdAt,value' &&
		header !== 'createdAt,value,longitude,latitude'
	)
		throw new ObservationError('Unexpected archive CSV header.')
	const width = header.split(',').length
	const seen = new Set<number>()
	let numeric = 0
	for (const line of lines) {
		const fields = line.split(',')
		const stamp = fields[0]
		const time = Date.parse(stamp)
		if (
			fields.length !== width ||
			!instant.safeParse(stamp).success ||
			!new Date(time).toISOString().startsWith(day + 'T') ||
			seen.has(time)
		)
			throw new ObservationError('Invalid or duplicate archive observation.')
		seen.add(time)
		const cell = fields[1].trim()
		const value = cell === '' ? null : Number(cell)
		if (value !== null) {
			if (!decimal.test(cell) || !Number.isFinite(value))
				throw new ObservationError('Invalid archive value.')
			numeric++
		}
		onRow(time, value)
	}
	// The old worker counted rows. The new one counts numeric measurements.
	if (expected !== undefined && expected !== numeric && expected !== seen.size)
		throw new ObservationError(
			'Archive CSV does not match the daily metadata count.',
		)
}
