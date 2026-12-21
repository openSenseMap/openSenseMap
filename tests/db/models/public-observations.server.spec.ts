// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { type TransactionSql } from 'postgres'
import { pg } from '~/db.server'
import { boxInput, dataInput, searchInput } from '~/lib/public-observations'
import {
	exportData,
	streamDownload,
} from '~/services/measurement-download.server'
import {
	getBoxInfo,
	getSensorData,
	searchBoxes,
} from '~/services/public-observations.server'

it('filters and aggregates public observations in PostGIS and TimescaleDB', async () => {
	const prefix = randomUUID()
	const now = new Date()
	const from = new Date(Math.floor(now.getTime() / 3600000) * 3600000 - 7200000)
	const to = new Date(from.getTime() + 7200000)
	// All writes and reads use this connection. The fixture never commits.
	await withRollback(async (connection) => {
		const ctx = {
			connection,
			signal: AbortSignal.timeout(8000),
			origin: 'https://map.example',
			now,
		}
		await connection`INSERT INTO "user" (id, name, email) VALUES (${prefix},${prefix},${prefix + '@example.invalid'})`
		await connection`
			INSERT INTO device (id,name,user_id,latitude,longitude,public,archived_at,exposure)
			SELECT ${prefix}::text || i, ${prefix}, ${prefix}, 51.0+(26-i)*0.001, 7, i <> 22,
				CASE WHEN i=23 THEN now() END,'outdoor'
			FROM generate_series(1,25) i`
		// 22 is private, 23 archived, 24 has a different unit, and 25 has
		// recent humidity but stale PM2.5. Each box has two PM sensors.
		await connection`
			INSERT INTO sensor (id,device_id,title,unit,"lastMeasurement")
			SELECT d.id || suffix, d.id,
				CASE WHEN suffix='rh' THEN 'Humidity' ELSE 'PM2.5' END,
				CASE WHEN suffix='rh' THEN '%' WHEN d.id=${prefix + '24'} THEN '°C' ELSE 'µg/m³' END,
				json_build_object('value','0','createdAt',
					CASE WHEN d.id=${prefix + '25'} AND suffix<>'rh' THEN ${from}::timestamptz ELSE ${now}::timestamptz END)
			FROM device d CROSS JOIN (VALUES ('a'),('b'),('rh')) AS sensors(suffix)
			WHERE d.user_id=${prefix}`
		const options = searchInput.parse({
			name: prefix,
			near: { latitude: 51, longitude: 7, radiusMeters: 5000 },
			phenomenon: 'pm25',
			maxAgeMinutes: 60,
			limit: 1,
		})
		const page = await searchBoxes(options, ctx)
		const boxId = prefix + '21'
		expect(page).toMatchObject({
			returnedCount: 1,
			hasMore: true,
			boxes: [
				{
					boxId,
					sensors: [
						{ sensorId: boxId + 'a', value: 0 },
						{ sensorId: boxId + 'b', value: 0 },
					],
				},
			],
		})
		expect(
			(await searchBoxes({ ...options, mode: 'count' }, ctx)).totalCount,
		).toBe(21)
		await expect(
			getBoxInfo(boxInput.parse({ boxId: prefix + '22' }), ctx),
		).rejects.toThrow('Public box not found')

		const sensorId = boxId + 'a'
		await connection`INSERT INTO measurement(sensor_id,time,value)
			SELECT ${sensorId}, ${from}::timestamptz + delta * interval '1 minute', value
			FROM (VALUES (0,0),(1,NULL),(2,6),(60,9),(120,100)) AS points(delta,value)`
		const request = dataInput.parse({
			boxId,
			sensorId,
			from: from.toISOString(),
			to: to.toISOString(),
		})
		await expect(
			getSensorData({ ...request, boxId: prefix + '1' }, ctx),
		).rejects.toThrow('Sensor not found')
		const hourly = await getSensorData(request, ctx)
		expect(hourly.points).toMatchObject([
			{ mean: 3, sampleCount: 2, excludedCount: 1 },
			{ mean: 9, sampleCount: 1 },
		])
		expect(hourly.missingBuckets).toEqual([])
		const summary = await getSensorData(
			{ ...request, resolution: 'summary' },
			ctx,
		)
		expect(summary.points).toMatchObject([
			{ mean: 5, min: 0, max: 9, sampleCount: 3, excludedCount: 1 },
		])

		// The second sensor has the same title. Only the exact ID belongs
		// in this export, even when both sensors have values in the interval.
		await connection`INSERT INTO measurement(sensor_id,time,value)
			VALUES (${boxId + 'b'},${from},999)`
		const query = {
			boxId,
			sensorId,
			from: from.toISOString(),
			to: to.toISOString(),
			format: 'json' as const,
		}
		const link = await exportData(query, ctx)
		expect(link).toMatchObject({
			rowCount: 4,
			firstObservation: from.toISOString(),
			lastObservation: new Date(from.getTime() + 3600000).toISOString(),
		})
		const download = await streamDownload(query, ctx, () => {})
		expect(await download.json()).toMatchObject([
			{ value: 0 },
			{ value: null },
			{ value: 6 },
			{ value: 9 },
		])
		await expect(
			exportData({ ...query, boxId: prefix + '1' }, ctx),
		).rejects.toThrow('Sensor not found')
		await connection`UPDATE device SET public = false WHERE id = ${boxId}`
		await expect(streamDownload(query, ctx, () => {})).rejects.toThrow(
			'Sensor not found',
		)
	})
})

async function withRollback(
	run: (connection: TransactionSql) => Promise<void>,
) {
	const rollback = new Error('roll back test data')
	try {
		await pg.begin(async (connection) => {
			await run(connection)
			throw rollback
		})
	} catch (error) {
		if (error !== rollback) throw error
	}
}
