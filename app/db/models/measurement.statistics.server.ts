import { type PendingQuery } from 'postgres'
import { pg } from '~/db.server'
import {
	type DescriptiveQuery,
	type IdwQuery,
} from '~/lib/api-schemas/statistics'
import { StandardResponse } from '~/lib/responses'

export type IdwRow = {
	sensorId: string
	unit: string | null
	lon: number
	lat: number
	step: number
	mean: number
	minimum: number
	maximum: number
}

export type DescriptiveRow = {
	sensorId: string
	boxId: string
	boxName: string
	exposure: string | null
	phenomenon: string
	sensorType: string | null
	unit: string | null
	height: number | null
	lat: number | null
	lon: number | null
	step: number
	value: number | null
}

const MAX_GROUPS = 20_000

// Restrict by recorded position first. A relocated sensor's current position
// can be outside the envelope even when the reading is inside (and vice versa).
function observations(q: IdwQuery | DescriptiveQuery) {
	const ids = 'boxIds' in q ? q.boxIds : undefined
	const exposure = q.exposure
		? pg`AND d.exposure IN ${pg(q.exposure)}`
		: 'operation' in q
			? pg`AND d.exposure IS DISTINCT FROM 'mobile'`
			: pg``
	const b = q.bbox
	const locationFilter = b
		? pg`AND ST_Covers(ST_MakeEnvelope(${b.west},${b.south},${b.east},${b.north},4326),l.location)`
		: pg``
	const stationFilter = b
		? pg`AND longitude BETWEEN ${b.west} AND ${b.east} AND latitude BETWEEN ${b.south} AND ${b.north}`
		: pg``
	return pg`
  WITH readings AS NOT MATERIALIZED (
    SELECT s.id AS sensor_id, m.time, m.value, m.location_id, d.exposure, d.latitude, d.longitude
    FROM device d JOIN sensor s ON s.device_id=d.id JOIN measurement m ON m.sensor_id=s.id
    WHERE d.archived_at IS NULL AND s.title=${q.phenomenon}
      ${exposure}
      ${ids ? pg`AND d.id IN ${pg(ids)}` : pg``}
      ${q.unit ? pg`AND s.unit=${q.unit}` : pg``}
      AND m.time > ${new Date(q.from)}
      AND m.time ${'operation' in q ? pg`<=` : pg`<`} ${new Date(q.to)}
      AND m.value > '-Infinity'::float8 AND m.value < 'Infinity'::float8
  ), observations AS (
    SELECT sensor_id,time,value,longitude AS lon,latitude AS lat
    FROM readings WHERE location_id IS NULL AND exposure IS DISTINCT FROM 'mobile'
    ${stationFilter}
    UNION ALL
    SELECT r.sensor_id,r.time,r.value,ST_X(l.location),ST_Y(l.location)
    FROM readings r JOIN location l ON r.location_id=l.id
    WHERE TRUE ${locationFilter}
  )
 `
}

async function bounded<T extends object>(
	statement: PendingQuery<T[]>,
	signal: AbortSignal,
): Promise<T[]> {
	signal.throwIfAborted()
	const rows = await pg.begin('read only', async (sql) => {
		await sql`SET LOCAL statement_timeout = '5s'`
		return sql<T[]>`${statement} LIMIT ${MAX_GROUPS + 1}`.signal(signal)
	})
	if (rows.length > MAX_GROUPS)
		throw StandardResponse.unprocessableContent(
			'Too many measurement groups. Reduce the area or time range.',
		)
	return rows
}

export function getIdwRows(q: IdwQuery, signal: AbortSignal) {
	return bounded(idwStatement(q), signal)
}

export function idwStatement(q: IdwQuery) {
	return pg<IdwRow[]>`
    ${observations(q)}
    SELECT o.sensor_id AS "sensorId",s.unit,o.lon,o.lat,
      width_bucket(extract(epoch FROM o.time),extract(epoch FROM ${new Date(q.from)}::timestamptz),
        extract(epoch FROM ${new Date(q.to)}::timestamptz),${q.numTimeSteps}::int)-1 AS step,
      avg(o.value) AS mean,min(o.value) AS minimum,max(o.value) AS maximum
    FROM observations o JOIN sensor s ON s.id=o.sensor_id
    GROUP BY o.sensor_id,s.unit,o.lon,o.lat,step
    ORDER BY step,o.sensor_id,o.lon,o.lat
  `
}

// Each operation works on the original samples in a window. An undefined
// mean (e.g. geometric mean of a negative value) leaves a gap.
function aggregate(operation: DescriptiveQuery['operation']) {
	const expressions = {
		arithmeticMean: pg`avg(value)`,
		geometricMean: pg`CASE WHEN min(value)>0 THEN exp(avg(ln(value)) FILTER (WHERE value>0)) WHEN min(value)=0 THEN 0 END`,
		harmonicMean: pg`CASE WHEN min(value)>0 THEN 1/avg(1/nullif(value,0)) END`,
		max: pg`max(value)`,
		min: pg`min(value)`,
		median: pg`percentile_cont(0.5) WITHIN GROUP (ORDER BY value)`,
		mode: pg`mode() WITHIN GROUP (ORDER BY value)`,
		rootMeanSquare: pg`sqrt(avg(value*value))`,
		standardDeviation: pg`stddev_pop(value)`,
		sum: pg`sum(value)`,
		variance: pg`var_pop(value)`,
	}
	return expressions[operation]
}

export function getDescriptiveRows(q: DescriptiveQuery, signal: AbortSignal) {
	return bounded(descriptiveStatement(q), signal)
}

export function descriptiveStatement(q: DescriptiveQuery) {
	// The legacy windows are right-closed. Measurement timestamps have ms precision.
	return pg<DescriptiveRow[]>`
    ${observations(q)}, summary AS (
      SELECT sensor_id,
        floor(extract(epoch FROM (time - interval '1 millisecond' - ${new Date(q.from)}::timestamptz))*1000 / ${q.window})::int AS step,
        ${aggregate(q.operation)} AS value,
        CASE WHEN min(lat)=max(lat) THEN min(lat) END AS lat,
        CASE WHEN min(lon)=max(lon) THEN min(lon) END AS lon
      FROM observations GROUP BY sensor_id,step
    )
    SELECT s.id AS "sensorId",d.id AS "boxId",d.name AS "boxName",d.exposure,
      d.terrain_elevation+d.height_above_ground AS height,a.lat,a.lon,
      s.title AS phenomenon,s.sensor_type AS "sensorType",s.unit,a.step,a.value
    FROM summary a JOIN sensor s ON s.id=a.sensor_id JOIN device d ON d.id=s.device_id
    ORDER BY s.id,a.step
  `
}
