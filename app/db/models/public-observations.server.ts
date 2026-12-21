import { type ISql } from 'postgres'
import { pg } from '~/db.server'
import {
	MAX_POINTS,
	MAX_SENSORS,
	SEARCH_SENSOR_LIMIT,
	type SearchInput,
	type DataInput,
	type observationRange,
} from '~/lib/public-observations'
import { type SensorWikiAliasEntry } from '~/lib/sensor-wiki/aliases'

export type ObservationRead = {
	connection?: ISql
	signal: AbortSignal
	now: Date
}

export type SensorRow = {
	id: string
	title: string
	unit: string | null
	phenomenon: string | null
	value: number | null
	observedAt: string | null
}

type BoxRow = {
	id: string
	name: string
	exposure: string | null
	latitude: number
	longitude: number
	distance: number | null
	sensors: SensorRow[]
}

// Every entry point (including direct ID lookups) uses the same visibility policy.
const visible = pg`d.public IS TRUE AND d.archived_at IS NULL`
const latestTime = pg`CASE WHEN pg_input_is_valid(s."lastMeasurement"->>'createdAt', 'timestamptz')
	THEN (s."lastMeasurement"->>'createdAt')::timestamptz END`
const latestValue = pg`CASE WHEN pg_input_is_valid(s."lastMeasurement"->>'value', 'float8')
	THEN (s."lastMeasurement"->>'value')::float8 END`

function sensorFilter(
	entries: SensorWikiAliasEntry[],
	since: Date | null,
	now: Date,
) {
	const fresh = since
		? pg`AND ${latestTime} BETWEEN ${since} AND ${now}
		AND ${latestValue} > '-Infinity'::float8 AND ${latestValue} < 'Infinity'::float8`
		: pg``
	if (!entries.length) return pg`TRUE ${fresh}`
	const titles = entries
		.flatMap((e) => [e.title, ...e.titleAliases])
		.map((v) => v.toLowerCase())
	const units = entries
		.flatMap((e) => [e.sensorWikiUnit, e.unit, ...(e.unitAliases ?? [])])
		.filter((v): v is string => !!v)
		.map((v) => v.toLowerCase())
	const unit = units.length
		? pg`AND lower(trim(coalesce(nullif(s.unit,''),s.sensor_wiki_unit))) = ANY(${units}::text[])`
		: pg``
	// Older registrations sometimes stored the original title in the wiki field.
	return pg`(s.sensor_wiki_phenomenon = ${entries[0].sensorWikiPhenomenon}
		OR ((nullif(s.sensor_wiki_phenomenon,'') IS NULL OR s.sensor_wiki_phenomenon = s.title)
			AND lower(trim(s.title)) = ANY(${titles}::text[]))) ${unit} ${fresh}`
}

export async function findPublicBoxes(
	input: SearchInput,
	entries: SensorWikiAliasEntry[],
	{ now, signal, connection = pg }: ObservationRead,
	detail?: { boxId: string; sensorOffset: number },
): Promise<number | BoxRow[]> {
	const { near, bbox, name, tag, exposure, maxAgeMinutes } = input
	const since = maxAgeMinutes
		? new Date(now.getTime() - maxAgeMinutes * 60_000)
		: null
	const matches = sensorFilter(entries, since, now)
	const point = pg`ST_SetSRID(ST_MakePoint(d.longitude,d.latitude),4326)`
	const center =
		near &&
		pg`ST_SetSRID(ST_MakePoint(${near.longitude},${near.latitude}),4326)::geography`
	const distance = center
		? pg`ST_Distance(${point}::geography, ${center})`
		: pg`NULL::float8`
	const where = pg`${visible}
		${detail ? pg`AND d.id = ${detail.boxId}` : pg``}
		${name ? pg`AND strpos(lower(d.name),lower(${name})) > 0` : pg``}
		${tag ? pg`AND ${tag} = ANY(d.tags)` : pg``}
		${exposure ? pg`AND d.exposure = ${exposure}` : pg``}
		${near && center ? pg`AND ST_DWithin(${point}::geography,${center},${near.radiusMeters})` : pg``}
		${bbox ? pg`AND ST_Covers(ST_MakeEnvelope(${bbox.west},${bbox.south},${bbox.east},${bbox.north},4326),${point})` : pg``}
		${entries.length || since ? pg`AND EXISTS (SELECT 1 FROM sensor s WHERE s.device_id = d.id AND ${matches})` : pg``}`
	if (input.mode === 'count') {
		const [row] = await connection<
			{ total: number }[]
		>`SELECT count(*)::int AS total FROM device d WHERE ${where}`.signal(signal)
		return row.total
	}

	// Limit boxes before loading their sensors. The extra row at each level
	// detects overflow independently, including several sensors per station.
	return await connection<BoxRow[]>`
		WITH boxes AS (
			SELECT d.id, left(d.name, 160) AS name, d.exposure, d.latitude, d.longitude, ${distance} AS distance
			FROM device d WHERE ${where}
			ORDER BY distance, d.id LIMIT ${input.limit + 1}
		)
		SELECT boxes.*, to_json(ARRAY(
			SELECT json_build_object('id',s.id,'title',left(s.title,100),'unit',left(s.unit,40),
				'phenomenon',left(s.sensor_wiki_phenomenon,100),'value',${latestValue},'observedAt',${latestTime})
			FROM sensor s WHERE s.device_id = boxes.id AND ${matches}
			ORDER BY s.id LIMIT ${(detail ? MAX_SENSORS : SEARCH_SENSOR_LIMIT) + 1} OFFSET ${detail?.sensorOffset ?? 0}
		)) AS sensors
		FROM boxes ORDER BY distance, id`.signal(signal)
}

type PublicSensor = Pick<SensorRow, 'id' | 'title' | 'unit'> & {
	boxName: string
}

export async function findPublicSensor(
	input: Pick<DataInput, 'boxId' | 'sensorId'>,
	{ signal, connection = pg }: ObservationRead,
): Promise<PublicSensor | undefined> {
	const [sensor] = await connection<PublicSensor[]>`
		SELECT s.id, left(s.title,100) AS title, left(s.unit,40) AS unit, left(d.name,160) AS "boxName"
		FROM sensor s JOIN device d ON d.id = s.device_id
		WHERE ${visible} AND d.id = ${input.boxId} AND s.id = ${input.sensorId}`.signal(
		signal,
	)
	return sensor
}

type ExportCoverage = {
	unit: string | null
	rows: number
	first: Date | null
	last: Date | null
}

export async function inspectPublicExport(
	{
		boxId,
		sensorId,
		from,
		to,
	}: { boxId: string; sensorId: string; from: Date; to: Date },
	maxRows: number,
	{ signal, connection = pg }: ObservationRead,
): Promise<ExportCoverage | undefined> {
	// Compute coverage without loading the measurements or scanning beyond the budget.
	const [result] = await connection<ExportCoverage[]>`
		SELECT left(s.unit,40) AS unit, coverage.*
		FROM sensor s JOIN device d ON d.id = s.device_id
		CROSS JOIN LATERAL (
			SELECT count(*)::int AS rows, min(time) AS first, max(time) AS last
			FROM (SELECT time FROM measurement
				WHERE sensor_id = s.id AND time >= ${from} AND time < ${to}
				LIMIT ${maxRows + 1}) samples
		) coverage
		WHERE ${visible} AND d.id = ${boxId} AND s.id = ${sensorId}`.signal(signal)
	return result
}

export type ObservationRow = {
	time: Date
	min: number | null
	max: number | null
	mean: number | null
	count: number | null
	excluded: number | null
	first: Date | null
	last: Date | null
}

const views = {
	'10m': 'measurement_10min',
	'1h': 'measurement_1hour',
	'1d': 'measurement_1day',
} as const

export async function readObservations(
	input: DataInput,
	range: ReturnType<typeof observationRange>,
	{ signal, connection = pg }: ObservationRead,
): Promise<ObservationRow[]> {
	const { sensorId, resolution } = input
	const { from, to, step } = range
	const interval = pg`${String(step) + ' milliseconds'}::interval`
	const bucket =
		resolution === 'raw'
			? pg`time`
			: resolution === 'summary'
				? pg`${from}::timestamptz`
				: pg`time_bucket(${interval}, time)`
	// Raw rows are authoritative, including partial or not-yet-refreshed buckets.
	// Older complete buckets can outlive raw retention. Rollup counts are NOT
	// sample counts, so leave those and exact observation times unknown.
	const retained =
		resolution === 'raw' || resolution === 'summary'
			? pg``
			: pg`
		UNION ALL
		SELECT v.time, v.min_value, v.max_value, v.avg_value, NULL, NULL, NULL, NULL
		FROM ${pg(views[resolution])} v
		WHERE v.sensor_id = ${sensorId} AND v.time >= ${from} AND v.time <= ${to}::timestamptz - ${interval}
			AND v.min_value > '-Infinity'::float8 AND v.max_value < 'Infinity'::float8
			AND v.avg_value > '-Infinity'::float8 AND v.avg_value < 'Infinity'::float8
			AND NOT EXISTS (SELECT 1 FROM readings r WHERE r.time = v.time)`
	return await connection<ObservationRow[]>`
		WITH samples AS (
			SELECT time, CASE WHEN value > '-Infinity'::float8 AND value < 'Infinity'::float8 THEN value END AS value
			FROM measurement
			WHERE sensor_id = ${sensorId} AND time >= ${from} AND time < ${to}
		), readings AS (
			SELECT ${bucket} AS time, min(value) AS min, max(value) AS max, avg(value) AS mean,
				count(value)::int AS count, (count(*) - count(value))::int AS excluded,
				min(time) FILTER (WHERE value IS NOT NULL) AS first,
				max(time) FILTER (WHERE value IS NOT NULL) AS last
			FROM samples GROUP BY 1 ORDER BY 1 LIMIT ${MAX_POINTS + 1}
		)
		SELECT * FROM (SELECT * FROM readings ${retained}) results
		WHERE EXISTS (
			SELECT 1 FROM sensor s JOIN device d ON d.id = s.device_id
			WHERE ${visible} AND d.id = ${input.boxId} AND s.id = ${sensorId}
		)
		ORDER BY 1 LIMIT ${MAX_POINTS + 1}`.signal(signal)
}
