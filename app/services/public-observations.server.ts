import {
	findPublicBoxes,
	findPublicSensor,
	readObservations,
	type SensorRow,
	type ObservationRow,
	type ObservationRead,
} from '~/db/models/public-observations.server'
import {
	MAX_SENSORS,
	SEARCH_SENSOR_LIMIT,
	MAX_POINTS,
	ObservationError,
	observationRange,
	type SearchInput,
	type BoxInput,
	type DataInput,
} from '~/lib/public-observations'
import { sensorWikiAliasEntries } from '~/lib/sensor-wiki/alias-catalog'
import { normalizeSensorWikiAliasValue } from '~/lib/sensor-wiki/aliases'
import { getStatistics } from './statistics-service.server'

export type ObservationContext = ObservationRead & { origin: string }

function resolvePhenomenon(term?: string) {
	if (!term) return []
	const key = normalizeSensorWikiAliasValue(term)
	const exact = sensorWikiAliasEntries.filter(
		(entry) => entry.sensorWikiPhenomenon === term.toLowerCase(),
	)
	if (exact.length) return exact
	const matches = sensorWikiAliasEntries.filter((entry) =>
		[entry.title, ...entry.titleAliases].some(
			(alias) => normalizeSensorWikiAliasValue(alias) === key,
		),
	)
	if (new Set(matches.map((e) => e.sensorWikiPhenomenon)).size !== 1)
		throw new ObservationError(
			'Unknown or ambiguous phenomenon. Use an ID from /phenomenon-catalog.',
		)
	return matches
}

function latest(sensor: SensorRow, now: Date, age: number) {
	const time = sensor.observedAt ? Date.parse(sensor.observedAt) : NaN
	const valid =
		Number.isFinite(sensor.value) &&
		Number.isFinite(time) &&
		time <= now.getTime()
	return {
		sensorId: sensor.id,
		title: sensor.title,
		unit: sensor.unit,
		phenomenon: sensor.phenomenon,
		value: valid ? sensor.value : null,
		observedAt: valid ? new Date(time).toISOString() : null,
		stale: valid ? now.getTime() - time > age * 60_000 : null,
	}
}

async function listBoxes(
	input: SearchInput,
	ctx: ObservationContext,
	detail?: BoxInput,
) {
	const entries = resolvePhenomenon(input.phenomenon)
	const rows = await findPublicBoxes(input, entries, ctx, detail)
	const asOf = ctx.now.toISOString()
	if (typeof rows === 'number')
		return {
			mode: 'count' as const,
			totalCount: rows,
			boxes: [],
			returnedCount: 0,
			hasMore: null,
			asOf,
		}
	const sensorLimit = detail ? MAX_SENSORS : SEARCH_SENSOR_LIMIT
	const boxes = rows.slice(0, input.limit).map((row) => {
		const sensors = row.sensors
			.slice(0, sensorLimit)
			.map((s) =>
				latest(
					s,
					ctx.now,
					detail?.maxAgeMinutes ?? input.maxAgeMinutes ?? 1440,
				),
			)
		return {
			boxId: row.id,
			name: row.name,
			exposure: row.exposure,
			latitude: row.latitude,
			longitude: row.longitude,
			distanceMeters: row.distance,
			exploreUrl: `${ctx.origin}/explore/${encodeURIComponent(row.id)}`,
			sensors,
			hasMoreSensors: row.sensors.length > sensorLimit,
		}
	})
	return {
		mode: 'list' as const,
		totalCount: null,
		boxes,
		returnedCount: boxes.length,
		hasMore: rows.length > input.limit,
		asOf,
	}
}

export function searchBoxes(input: SearchInput, ctx: ObservationContext) {
	return listBoxes(input, ctx)
}

export async function getBoxInfo(input: BoxInput, ctx: ObservationContext) {
	const result = await listBoxes({ mode: 'list', limit: 1 }, ctx, input)
	if (!result.boxes.length) throw new ObservationError('Public box not found.')
	const [box] = result.boxes
	return {
		asOf: result.asOf,
		box: {
			...box,
			nextSensorOffset: box.hasMoreSensors
				? input.sensorOffset + MAX_SENSORS
				: null,
		},
	}
}

function point(row: ObservationRow, from: Date) {
	return {
		from: new Date(Math.max(row.time.getTime(), from.getTime())).toISOString(),
		min: row.min,
		max: row.max,
		mean: row.mean,
		sampleCount: row.count,
		excludedCount: row.excluded,
		firstObservation: row.first?.toISOString() ?? null,
		lastObservation: row.last?.toISOString() ?? null,
		source:
			row.count === null
				? ('continuous_aggregate' as const)
				: ('measurement' as const),
	}
}

export async function getSensorData(input: DataInput, ctx: ObservationContext) {
	const range = observationRange(input, ctx.now)
	const sensor = await findPublicSensor(input, ctx)
	if (!sensor)
		throw new ObservationError('Sensor not found on this public box.')
	const rows = await readObservations(input, range, ctx)
	if (rows.length > MAX_POINTS)
		throw new ObservationError(
			'Over 200 points. Use a larger resolution, summary, or a shorter interval.',
		)
	const { firstBucket, step, buckets, from, to } = range
	const missingBuckets: string[] = []
	if (step && firstBucket !== null && buckets !== null) {
		const covered = new Set(
			rows.filter((r) => r.mean !== null).map((r) => r.time.getTime()),
		)
		for (let i = 0; i < buckets; i++) {
			const time = firstBucket + i * step
			if (!covered.has(time))
				missingBuckets.push(
					new Date(Math.max(time, from.getTime())).toISOString(),
				)
		}
	}
	return {
		boxId: input.boxId,
		sensorId: sensor.id,
		title: sensor.title,
		unit: sensor.unit,
		exploreUrl: `${ctx.origin}/explore/${encodeURIComponent(input.boxId)}/${encodeURIComponent(sensor.id)}`,
		from: from.toISOString(),
		to: to.toISOString(),
		resolution: input.resolution,
		asOf: ctx.now.toISOString(),
		points: rows.map((row) =>
			input.resolution === 'raw'
				? {
						observedAt: row.time.toISOString(),
						value: row.mean,
						source: 'measurement' as const,
					}
				: point(row, from),
		),
		missingBuckets: step ? missingBuckets : null,
		truncated: false,
	}
}

export async function getPlatformStats(ctx: ObservationContext) {
	const [estimatedDevices, estimatedMeasurements, measurementsLastMinute] =
		await getStatistics(false, ctx.signal)
	return {
		estimatedDevices,
		estimatedMeasurements,
		measurementsLastMinute,
		asOf: ctx.now.toISOString(),
	}
}
