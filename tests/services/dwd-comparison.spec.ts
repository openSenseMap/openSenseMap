import { expect, it, vi } from 'vite-plus/test'
import {
	getDwdComparison,
	matchDwdField,
} from '~/services/dwd/comparison.server'
import * as cache from '~/services/dwd/cache.server'

const device = {
	id: 'box',
	exposure: 'outdoor' as const,
	latitude: 52,
	longitude: 7,
	heightAboveGround: 1.5,
	terrainElevation: 62,
}
const sensor = {
	deviceId: 'box',
	title: 'Lufttemperatur',
	unit: '°C',
	sensorWikiUnit: null,
	sensorWikiPhenomenon: null,
}
const start = Date.parse('2026-03-29T00:00:00Z')
const sample = 600_000
const series = [0, 7].map((n) => ({
	time: new Date(start + n * sample),
	value: 0,
}))

function station(
	id: string,
	latitude: number,
	temperatures: (number | null)[],
): cache.CachedStation {
	return {
		id,
		name: id,
		latitude,
		longitude: 7,
		elevation: 81,
		liveFailed: false,
		recentAt: null,
		rows: temperatures.map((TT_10, index) => ({
			TT_10,
			RF_10: 75,
			quality: 2,
			source: 'now',
			publishedAt: null,
			time: new Date(start + index * sample).toISOString(),
		})),
	}
}
function snapshot(...stations: cache.CachedStation[]) {
	return vi.spyOn(cache, 'readCache').mockResolvedValue({
		version: 1,
		updatedAt: new Date(start).toISOString(),
		metadataAt: new Date(start).toISOString(),
		stations,
	})
}

it('checks canonical and legacy fields, including ambiguous temperatures', () => {
	expect(matchDwdField(sensor)).toEqual({
		field: 'TT_10',
		requiresConfirmation: false,
	})
	expect(
		matchDwdField({
			...sensor,
			title: 'Temperatur',
			sensorWikiPhenomenon: 'Temperatur',
			sensorWikiUnit: 'Cel',
		}),
	).toEqual({ field: 'TT_10', requiresConfirmation: true })
	expect(
		matchDwdField({
			...sensor,
			title: 'Sensor A',
			sensorWikiPhenomenon: 'relative_humidity',
			unit: '%RH',
		}),
	).toEqual({ field: 'RF_10', requiresConfirmation: false })
	expect(
		matchDwdField({ ...sensor, title: 'rel. Luftfeuchte', unit: '%' })?.field,
	).toBe('RF_10')
	for (const incompatible of [
		{ title: 'Bodentemperatur 10cm' },
		{ title: 'Soil', sensorWikiPhenomenon: 'temperature' },
		{ title: 'Battery' },
		{ unit: '°F' },
		{ sensorWikiUnit: 'K' },
		{ unit: null },
		{ sensorWikiPhenomenon: 'soil_temperature' },
		{ sensorWikiPhenomenon: 'relative_humidity', unit: '%' },
	])
		expect(matchDwdField({ ...sensor, ...incompatible })).toBeNull()
})

it('rejects incompatible devices, empty charts and unsupported periods before reading the cache', async () => {
	using load = snapshot()
	for (const exposure of ['mobile', 'indoor', 'unknown', null] as const) {
		expect(
			await getDwdComparison(
				{ ...device, exposure },
				sensor,
				series,
				'raw',
				'01766',
			),
		).toBeNull()
	}
	expect(
		await getDwdComparison(
			{ ...device, id: 'other' },
			sensor,
			series,
			'raw',
			'01766',
		),
	).toBeNull()
	expect(
		await getDwdComparison(
			{ ...device, heightAboveGround: -1 },
			sensor,
			series,
			'raw',
			'01766',
		),
	).toBeNull()
	expect(await getDwdComparison(device, sensor, [], 'raw', '01766')).toBeNull()
	expect(
		await getDwdComparison(device, sensor, series, '1m', '01766'),
	).toBeNull()
	expect(load).not.toHaveBeenCalled()
})

it('ranks only stations with overlapping data for this field and returns points for the explicit choice', async () => {
	using load = snapshot(
		station('00433', 53, [0, null, -1, null, null, null, null, null, 11]),
		station('00142', 52, [null, null]),
		station('01766', 52.1, [2, 3]),
	)
	const available = await getDwdComparison(device, sensor, series, 'raw', null)
	expect(available?.stations.map(({ id }) => id)).toEqual(['01766', '00433'])
	expect(available?.stations[0].distanceKm).toBeCloseTo(11.12, 2)
	expect(available?.reference).toBeNull()
	const chosen = await getDwdComparison(device, sensor, series, 'raw', '00433')
	expect(chosen?.reference?.data).toEqual([
		{ time: start, value: 0 },
		{ time: start + 2 * sample, value: -1 },
	])
	expect(chosen?.stations[0]).toMatchObject({ elevation: 81, quality: 2 })
	const humidity = await getDwdComparison(
		device,
		{ ...sensor, title: 'Humidity', unit: '%' },
		series,
		'raw',
		'00142',
	)
	expect(humidity?.stations[0].id).toBe('00142')
	expect(humidity?.reference?.data[0].value).toBe(75)
	const absent = await getDwdComparison(device, sensor, series, 'raw', '99999')
	expect(absent?.reference).toBeNull()
	const old = await getDwdComparison(
		device,
		sensor,
		[{ time: new Date(0), value: 12 }],
		'raw',
		'01766',
	)
	expect(old?.stations).toEqual([])
	expect(load).toHaveBeenCalled()
})

it('averages complete UTC buckets and keeps gaps for missing samples', async () => {
	using load = snapshot(
		station('01766', 52, [0, 1, 2, 3, 4, 5, 6, 7, null, 9, 10, 11]),
	)
	const hourly = await getDwdComparison(device, sensor, series, '1h', '01766')
	expect(hourly?.reference?.data).toEqual([{ time: start, value: 2.5 }])
	const daily = await getDwdComparison(device, sensor, series, '1d', '01766')
	expect(daily?.stations).toEqual([])
	load.mockRejectedValueOnce(new Error('unreadable cache'))
	expect(
		await getDwdComparison(device, sensor, series, '10m', '01766'),
	).toBeNull()
})
