import { z } from 'zod'
import { streamMeasurements } from '~/db/models/measurement.stream.server'
import {
	inspectPublicExport,
	type ObservationRead,
} from '~/db/models/public-observations.server'
import {
	instant,
	observationId,
	ObservationError,
	observationRange,
} from '~/lib/public-observations'
import { type ObservationContext } from './public-observations.server'

const MAX_ROWS = 100_000

export const exportInput = z.strictObject({
	boxId: observationId,
	sensorId: observationId,
	from: instant.describe('Inclusive ISO timestamp'),
	to: instant.describe('Exclusive ISO timestamp'),
	format: z.enum(['csv', 'json']).default('csv'),
})
export const exportOutput = exportInput.extend({
	format: exportInput.shape.format.unwrap(),
	downloadUrl: z.url().nullable(),
	source: z.literal('measurement'),
	unit: z.string().nullable(),
	asOf: z.iso.datetime(),
	rowCount: z.int().nonnegative(),
	firstObservation: z.iso.datetime().nullable(),
	lastObservation: z.iso.datetime().nullable(),
})
type ExportInput = z.infer<typeof exportInput>

export class DownloadError extends ObservationError {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message)
	}
}

async function inspect(input: ExportInput, ctx: ObservationRead) {
	const { boxId, sensorId } = input
	const { from, to } = observationRange(
		{ ...input, resolution: 'summary' },
		ctx.now,
	)
	const range = { boxId, sensorId, from, to }
	const coverage = await inspectPublicExport(range, MAX_ROWS, ctx)
	if (!coverage)
		throw new DownloadError('Sensor not found on this public box.', 404)
	if (coverage.rows > MAX_ROWS)
		throw new DownloadError(
			'Over 100,000 rows. Split the download into shorter intervals.',
			413,
		)
	return { ...range, ...coverage }
}

export async function exportData(input: ExportInput, ctx: ObservationContext) {
	const { from, to, unit, rows, first, last } = await inspect(input, ctx)
	const params = { ...input, from: from.toISOString(), to: to.toISOString() }
	const url = new URL('/api/mcp/download', ctx.origin)
	url.search = new URLSearchParams(params).toString()
	return {
		...params,
		source: 'measurement' as const,
		unit,
		asOf: ctx.now.toISOString(),
		rowCount: rows,
		firstObservation: first?.toISOString() ?? null,
		lastObservation: last?.toISOString() ?? null,
		downloadUrl: rows ? url.href : null,
	}
}

// A link describes a public query. Recheck access and coverage on every download.
// Pull one batch at a time so a slow reader cannot fill server memory.
export async function streamDownload(
	input: ExportInput,
	ctx: ObservationRead,
	release: () => void,
) {
	const { boxId, sensorId, from, to, rows } = await inspect(input, ctx)
	if (!rows)
		throw new DownloadError('No retained measurements in this interval.', 404)
	ctx.signal.throwIfAborted()
	const cancel = new AbortController()
	const signal = AbortSignal.any([ctx.signal, cancel.signal])
	const batches = streamMeasurements([sensorId], from, to, undefined, 1000, {
		boxId,
		signal,
		connection: ctx.connection,
	})
	const csv = input.format === 'csv'
	const encoder = new TextEncoder()
	let written = 0
	let closed = false
	function finish() {
		if (closed) return
		closed = true
		cancel.abort()
		void batches.return(undefined).catch(() => {})
		release()
	}
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			ctx.signal.addEventListener(
				'abort',
				() => {
					if (closed) return
					controller.error(new Error('Download cancelled or timed out.'))
					finish()
				},
				{ once: true, signal: cancel.signal },
			)
			controller.enqueue(encoder.encode(csv ? 'observedAt,value\n' : '['))
		},
		async pull(controller) {
			try {
				const batch = await batches.next()
				if (closed) return
				if (batch.done) {
					if (written !== rows) throw new Error('Row count changed')
					if (!csv) controller.enqueue(encoder.encode(']'))
					controller.close()
					finish()
					return
				}
				let chunk = ''
				for (const row of batch.value) {
					if (
						row.sensor_id !== sensorId ||
						row.time < from ||
						row.time >= to ||
						written >= rows
					)
						throw new Error('Unexpected measurement')
					const observedAt = row.time.toISOString()
					const value = Number.isFinite(row.value) ? row.value : null
					chunk += csv
						? `${observedAt},${value ?? ''}\n`
						: (written ? ',' : '') + JSON.stringify({ observedAt, value })
					written++
				}
				controller.enqueue(encoder.encode(chunk))
			} catch {
				if (!closed)
					controller.error(new Error('Incomplete download. Retry the request.'))
				finish()
			}
		},
		cancel: finish,
	})
	return new Response(body, {
		headers: {
			'Content-Type': csv
				? 'text/csv; charset=utf-8'
				: 'application/json; charset=utf-8',
			'Content-Disposition': `attachment; filename="opensensemap-${boxId}-${sensorId}.${input.format}"`,
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff',
			'X-Row-Count': String(rows),
		},
	})
}
