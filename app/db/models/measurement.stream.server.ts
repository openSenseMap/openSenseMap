import { type ISql } from 'postgres'
import { pg } from '~/db.server'

export type MeasurementBounds = {
	coordinates: [west: number, south: number, east: number, north: number]
	stationSensorIds: string[]
}

type StreamedMeasurement = {
	sensor_id: string
	time: Date
	value: number | null
	location_id: string | null
	lon: number | null
	lat: number | null
}

/**
 * Stream measurements in batches from Postgres
 * @param sensorIds list of sensor IDs
 * @param fromDate start of date range
 * @param toDate end of date range
 * @param bounds optional bounding box and sensors whose box position is inside it
 * @param batchSize number of rows per batch
 * @param publicExport restrict a single-sensor download to a public box and an exclusive end
 */
export async function* streamMeasurements(
	sensorIds: string[],
	fromDate: Date,
	toDate: Date,
	bounds?: MeasurementBounds,
	batchSize = 1000,
	publicExport?: { boxId: string; signal: AbortSignal; connection?: ISql },
) {
	const values: (string[] | string | number)[] = [
		sensorIds, // $1 contains all matching sensor IDs.
		fromDate.toISOString(), // $2 is the inclusive start time.
		toDate.toISOString(),
	]

	const columns = 'm.sensor_id, m.time, m.value, m.location_id'
	const timeRange = publicExport
		? 'm.time >= $2 AND m.time < $3'
		: 'm.time BETWEEN $2 AND $3'
	// With bounds, the first SELECT handles readings that use the box position.
	const stationSensors = bounds ? '$8::text[]' : '$1::text[]'
	let sqlQuery = `
		SELECT ${columns}, NULL::double precision AS lon, NULL::double precision AS lat
		FROM measurement m
		WHERE m.sensor_id = ANY(${stationSensors}) AND ${timeRange}
	`

	if (publicExport) {
		if (bounds || sensorIds.length !== 1)
			throw new Error('Expected one public sensor')
		values.push(publicExport.boxId)
		// Check again in the cursor snapshot, even after the coverage query.
		sqlQuery += ` AND EXISTS (
			SELECT 1 FROM sensor s JOIN device d ON d.id = s.device_id
			WHERE d.public IS TRUE AND d.archived_at IS NULL
			AND d.id = $4 AND s.id = m.sensor_id)`
	}

	if (bounds) {
		// $4 through $7 form the envelope in west, south, east, north order.
		// $8 contains sensors whose box position is inside the envelope.
		values.push(...bounds.coordinates, bounds.stationSensorIds)
		// The second SELECT uses $1 because a reading's point can be inside
		// the envelope even when its box position is outside.
		sqlQuery += `
			AND m.location_id IS NULL
			UNION ALL
			SELECT ${columns}, ST_X(l.location) AS lon, ST_Y(l.location) AS lat
			FROM measurement m
			JOIN location l ON m.location_id = l.id
			WHERE m.sensor_id = ANY($1::text[]) AND ${timeRange}
			  AND ST_Contains(ST_MakeEnvelope($4, $5, $6, $7, 4326), l.location)
		`
	}

	const cursor = (publicExport?.connection ?? pg)
		.unsafe<StreamedMeasurement[]>(`${sqlQuery} ORDER BY time ASC`, values)
		.signal(publicExport?.signal)
		.cursor(batchSize)

	for await (const rows of cursor) {
		yield rows
	}
}
