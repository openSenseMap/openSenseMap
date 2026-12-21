import { z } from 'zod'
import { findPublicSensor } from '~/db/models/public-observations.server'
import {
	DAY,
	MAX_POINTS,
	MAX_SENSORS,
	boxInput,
	instant,
	observationId,
	ObservationError,
} from '~/lib/public-observations'
import {
	getBoxInfo,
	type ObservationContext,
} from './public-observations.server'
import { archiveFiles, parseArchiveCsv } from './archive-files.server'

const date = z.iso.date()
const timestamp = z.iso.datetime()
const count = z.int().nonnegative()
export const archiveBoxInput = boxInput
	.pick({ boxId: true, sensorOffset: true })
	.extend({
		date: date.describe('Completed UTC day, YYYY-MM-DD'),
	})
export const archiveBoxOutput = z.strictObject({
	boxId: observationId,
	date,
	status: z.enum(['available', 'metadata_missing']),
	sensors: z
		.array(
			z.strictObject({
				sensorId: observationId,
				title: z.string(),
				unit: z.string().nullable(),
			}),
		)
		.max(MAX_SENSORS),
	nextSensorOffset: count.nullable(),
})
export const archiveSensorInput = z.strictObject({
	boxId: observationId,
	sensorId: observationId,
	from: instant.describe('Inclusive ISO timestamp'),
	to: instant.describe('Exclusive ISO timestamp'),
	includeReadings: z.boolean().default(false),
})

const summary = z.strictObject({
	sampleCount: count,
	excludedCount: count,
	min: z.number().nullable(),
	max: z.number().nullable(),
	mean: z.number().nullable(),
	firstObservation: timestamp.nullable(),
	lastObservation: timestamp.nullable(),
})
export const archiveSensorOutput = z.strictObject({
	boxId: observationId,
	sensorId: observationId,
	unit: z.string().nullable(),
	source: z.literal('archive'),
	fileCoverage: z.enum(['all', 'partial', 'none']),
	from: timestamp,
	to: timestamp,
	summary,
	days: z
		.array(
			z.strictObject({
				date,
				status: z.enum(['available', 'metadata_missing', 'csv_missing']),
				fullDayCsv: z.url().nullable(),
				countVerified: z.boolean(),
				summary: summary.nullable(),
			}),
		)
		.max(7),
	readings: z
		.array(
			z.strictObject({ observedAt: timestamp, value: z.number().nullable() }),
		)
		.max(MAX_POINTS)
		.nullable(),
})

function midnight(time: number) {
	return Math.floor(time / DAY) * DAY
}

export async function archiveBox(
	input: z.infer<typeof archiveBoxInput>,
	ctx: ObservationContext,
	origin: string,
) {
	const { boxId, date, sensorOffset } = input
	if (Date.parse(date) >= midnight(ctx.now.getTime()))
		throw new ObservationError('Choose a completed UTC day.')
	const { box } = await getBoxInfo(boxInput.parse({ boxId }), ctx)
	const sensors = await archiveFiles(
		origin,
		boxId,
		box.name,
		ctx.signal,
	).sensors(date)
	return {
		boxId,
		date,
		status: sensors ? ('available' as const) : ('metadata_missing' as const),
		sensors: (sensors ?? [])
			.slice(sensorOffset, sensorOffset + MAX_SENSORS)
			.map(({ sensorId, title, unit }) => ({ sensorId, title, unit })),
		nextSensorOffset:
			sensors && sensors.length > sensorOffset + MAX_SENSORS
				? sensorOffset + MAX_SENSORS
				: null,
	}
}

function statistics() {
	let sampleCount = 0,
		excludedCount = 0,
		sum = 0
	let min = Infinity,
		max = -Infinity,
		first = Infinity,
		last = -Infinity
	return {
		add(time: number, value: number | null) {
			if (value === null) {
				excludedCount++
				return
			}
			sampleCount++
			sum += value
			if (!Number.isFinite(sum))
				throw new ObservationError('Archive numeric range exceeded.')
			min = Math.min(min, value)
			max = Math.max(max, value)
			first = Math.min(first, time)
			last = Math.max(last, time)
		},
		result() {
			return {
				sampleCount,
				excludedCount,
				min: sampleCount ? min : null,
				max: sampleCount ? max : null,
				mean: sampleCount ? sum / sampleCount : null,
				firstObservation: sampleCount ? new Date(first).toISOString() : null,
				lastObservation: sampleCount ? new Date(last).toISOString() : null,
			}
		},
	}
}

export async function archiveSensor(
	input: z.infer<typeof archiveSensorInput>,
	ctx: ObservationContext,
	origin: string,
) {
	const { boxId, sensorId } = input
	const from = Date.parse(input.from),
		to = Date.parse(input.to)
	const start = midnight(from)
	if (from >= to || to > midnight(ctx.now.getTime()) || to > start + 7 * DAY)
		throw new ObservationError(
			'Request an increasing interval covering at most seven completed UTC days.',
		)
	const sensor = await findPublicSensor(input, ctx)
	if (!sensor)
		throw new ObservationError('Sensor not found on this public box.')
	const files = archiveFiles(origin, boxId, sensor.boxName, ctx.signal)
	const total = statistics()
	const days: z.infer<typeof archiveSensorOutput>['days'] = []
	const readings: z.infer<typeof archiveSensorOutput>['readings'] =
		input.includeReadings ? [] : null
	let unit: string | null | undefined
	// Read one file at a time under the same abort signal and byte budget.
	for (let day = start; day < to; day += DAY) {
		const date = new Date(day).toISOString().slice(0, 10)
		const sensors = await files.sensors(date)
		const match = sensors?.find((s) => s.sensorId === sensorId)
		if (sensors && !match) {
			const ids = sensors
				.slice(0, MAX_SENSORS)
				.map((s) => s.sensorId)
				.join(', ')
			throw new ObservationError(
				`No exact archive sensor ID on ${date}. Candidate IDs: ${ids || 'none'}. Check archive_get_box_data.`,
			)
		}
		const csv = match ? await files.readings(date, sensorId) : null
		if (!match || !csv) {
			days.push({
				date,
				status: match ? 'csv_missing' : 'metadata_missing',
				fullDayCsv: null,
				countVerified: false,
				summary: null,
			})
			continue
		}
		if (unit !== undefined && unit !== match.unit)
			throw new ObservationError(
				'Archive units changed. Query each day separately.',
			)
		unit = match.unit
		const daily = statistics()
		parseArchiveCsv(csv.text, date, match.count, (time, value) => {
			if (time < from || time >= to) return
			daily.add(time, value)
			total.add(time, value)
			if (readings) {
				if (readings.length >= MAX_POINTS)
					throw new ObservationError(
						'Over 200 readings. Omit includeReadings or use a shorter interval.',
					)
				readings.push({ observedAt: new Date(time).toISOString(), value })
			}
		})
		days.push({
			date,
			status: 'available',
			fullDayCsv: csv.url,
			countVerified: match.count !== undefined,
			summary: daily.result(),
		})
	}
	readings?.sort((a, b) => a.observedAt.localeCompare(b.observedAt))
	const available = days.filter((day) => day.status === 'available').length
	return {
		boxId,
		sensorId,
		source: 'archive' as const,
		fileCoverage:
			available === 0
				? ('none' as const)
				: available === days.length
					? ('all' as const)
					: ('partial' as const),
		unit: unit ?? null,
		from: new Date(from).toISOString(),
		to: new Date(to).toISOString(),
		summary: total.result(),
		days,
		readings,
	}
}
