import { z } from 'zod'
import { DEVICE_EXPOSURE_VALUES } from './device-enums'

export const MAX_BOXES = 20
export const SEARCH_SENSOR_LIMIT = 5
export const MAX_SENSORS = 20
export const MAX_POINTS = 200
export const DAY = 86_400_000
export const BUCKET_MS = { '10m': 600_000, '1h': 3_600_000, '1d': DAY }

export class ObservationError extends Error {}

export const observationId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const term = z.string().trim().min(1).max(100)
const age = z
	.int()
	.positive()
	.max(31 * 1440)
export const searchInput = z
	.strictObject({
		name: term.optional().describe('Case-insensitive part of the box name'),
		tag: term.optional(),
		exposure: z.enum(DEVICE_EXPOSURE_VALUES).optional(),
		phenomenon: term
			.optional()
			.describe('Catalog ID or alias, e.g. pm25 or Temperatur'),
		maxAgeMinutes: age
			.optional()
			.describe('Require a reading this recent on a matching sensor'),
		near: z
			.strictObject({
				latitude,
				longitude,
				radiusMeters: z.number().positive().max(100_000),
			})
			.optional(),
		bbox: z
			.strictObject({
				west: longitude,
				south: latitude,
				east: longitude,
				north: latitude,
			})
			.optional(),
		mode: z.enum(['list', 'count']).default('list'),
		limit: z.int().min(1).max(MAX_BOXES).default(10),
	})
	.refine(({ near, bbox }) => !near || !bbox, 'Use near or bbox, not both')
	.refine(
		({ bbox }) => !bbox || (bbox.west < bbox.east && bbox.south < bbox.north),
		'Invalid bounding box',
	)

export const boxInput = z.strictObject({
	boxId: observationId,
	sensorOffset: z.int().nonnegative().max(10000).default(0),
	maxAgeMinutes: age
		.default(1440)
		.describe('Mark readings older than this as stale'),
})

export const instant = z.iso
	.datetime({ offset: true })
	.refine(
		(value) => Number.isFinite(Date.parse(value)) && !/\.\d{4}/.test(value),
		'Use an ISO timestamp with UTC offset and at most millisecond precision',
	)
export const dataInput = z.strictObject({
	boxId: observationId,
	sensorId: observationId,
	from: instant
		.optional()
		.describe('Inclusive start. Defaults to 24 hours before to'),
	to: instant.optional().describe('Exclusive end. Defaults to now'),
	resolution: z
		.enum(['raw', '10m', '1h', '1d', 'summary'])
		.default('1h')
		.describe(
			'UTC time buckets, raw readings, or one exact summary of retained raw readings',
		),
})

export type SearchInput = z.infer<typeof searchInput>
export type BoxInput = z.infer<typeof boxInput>
export type DataInput = z.infer<typeof dataInput>

export function observationRange(input: DataInput, now: Date) {
	const to = input.to ? new Date(input.to) : now
	const from = input.from ? new Date(input.from) : new Date(to.getTime() - DAY)
	const duration = to.getTime() - from.getTime()
	const days = input.resolution === 'raw' ? 2 : 31
	if (duration <= 0 || duration > days * DAY) {
		throw new ObservationError(
			`Specify an increasing interval of at most ${days} days.`,
		)
	}
	const { resolution } = input
	const step =
		resolution === 'raw' || resolution === 'summary'
			? null
			: BUCKET_MS[resolution]
	const firstBucket = step && Math.floor(from.getTime() / step) * step
	const buckets =
		step && firstBucket !== null
			? Math.ceil((to.getTime() - firstBucket) / step)
			: null
	if (buckets !== null && buckets > MAX_POINTS)
		throw new ObservationError(
			'Over 200 buckets. Use a larger resolution or summary.',
		)
	return { from, to, step, firstBucket, buckets }
}
