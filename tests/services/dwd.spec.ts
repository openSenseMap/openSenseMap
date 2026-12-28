import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { expect, it, vi } from 'vite-plus/test'
import { loader as stations } from '~/routes/resources.dwd.stations'
import { loader as series } from '~/routes/resources.dwd.stations.$stationId'
import {
	DAY,
	hasDwdCache,
	readCache,
	stationCollection,
	WEEK,
	STALE_AFTER,
} from '~/services/dwd/cache.server'
import { refreshDwd } from '~/services/dwd/import.server'
import {
	mergeRows,
	parseCatalogue,
	parseProduct,
} from '~/services/dwd/parse.server'

const now = Date.parse('2026-03-29T01:15:00Z')
const catalogue = Buffer.from(
	'01766 19950704 20260329 48 52.1344 7.6969 Münster/Osnabrück   Nordrhein-Westfalen   Frei\n00433 19950531 20260329 48 52.4676 13.4020 Berlin Tempelhof   Berlin   Frei',
	'latin1',
)
const header = 'STATIONS_ID;MESS_DATUM; QN;RF_10; TT_10;eor'
function archive(rows: string[], id = '01766', columns = header) {
	return zipSync({
		[`produkt_zehn_now_tu_20260329_20260329_${id}.txt`]: strToU8(
			[columns, ...rows].join('\r\n'),
		),
	})
}
function parse(rows: string[]) {
	return parseProduct(archive(rows), '01766', 'now', null, now)
}
async function fixture() {
	const directory = await mkdtemp(join(tmpdir(), 'dwd-'))
	vi.stubEnv('DWD_CACHE_DIR', directory)
	return {
		directory,
		async [Symbol.asyncDispose]() {
			vi.unstubAllEnvs()
			await rm(directory, { force: true, recursive: true })
		},
	}
}
function fetchFixture(path: string) {
	const publishedAt = '2026-03-29T01:12:00.000Z'
	if (path.endsWith('.txt'))
		return Promise.resolve({ bytes: catalogue, publishedAt })
	const id = path.includes('00433') ? '00433' : '01766'
	const timestamp = path.startsWith('recent/') ? '202603282350' : '202603290100'
	return Promise.resolve({
		bytes: archive([`${id};${timestamp};2;90.1;4.3;eor`], id),
		publishedAt,
	})
}

it('reads Latin-1 station names, coordinates and heights from the catalogue', () => {
	const result = parseCatalogue(catalogue)
	expect(result.get('01766')).toEqual({
		id: '01766',
		latitude: 52.1344,
		longitude: 7.6969,
		name: 'Münster/Osnabrück',
		elevation: 48,
	})
	expect(result.get('00433')?.name).toBe('Berlin Tempelhof')
	expect(() => parseCatalogue(new Uint8Array())).toThrow('catalogue')
})

it('preserves UTC across DST, zero, negative readings and independent missing fields', () => {
	const rows = parse([
		' 1766;202603290050; 2; 0; -2.1;eor',
		'01766;202603290100;3;-999;0;eor',
		'1766;202603290110;-999;90.5; ;eor',
		'1766;202603290120;2;80;3;eor',
		'1766;202603220110;2;80;3;eor',
		'1766;202602300010;2;70;12;eor',
	])
	expect(rows).toMatchObject([
		{ time: '2026-03-29T00:50:00.000Z', quality: 2, TT_10: -2.1, RF_10: 0 },
		{ time: '2026-03-29T01:00:00.000Z', quality: 3, TT_10: 0, RF_10: null },
		{
			time: '2026-03-29T01:10:00.000Z',
			quality: null,
			TT_10: null,
			RF_10: 90.5,
		},
	])
})

it('rejects foreign stations, missing headers and bad archives', () => {
	expect(() => parse(['00433;202603290100;2;0;1;eor'])).toThrow('station')
	expect(() =>
		parseProduct(archive([], '00433'), '01766', 'now', null, now),
	).toThrow('product')
	expect(() =>
		parseProduct(archive([], '01766', 'bad'), '01766', 'now', null, now),
	).toThrow('columns')
	expect(() =>
		parseProduct(new Uint8Array(20), '01766', 'now', null, now),
	).toThrow(/zip/i)
})

it('replays out of order, accepts corrections and respects explicit withdrawals', () => {
	const [older, latest] = parse([
		'1766;202603290050;1;90;7;eor',
		'1766;202603290100;1;80;0;eor',
	])
	const correction = { ...older, source: 'recent' as const, TT_10: 4 }
	const withdrawal = {
		...latest,
		publishedAt: '2026-03-29T01:14:00.000Z',
		RF_10: null,
	}
	const merged = mergeRows(now, [withdrawal, correction], [latest, older])
	expect(merged).toEqual([correction, withdrawal])
	expect(mergeRows(now, merged, merged)).toEqual(merged)
	expect(mergeRows(now + WEEK, merged)).toEqual([])
})

it('refreshes live reports hourly and retains cached stations across isolated failures', async () => {
	await using temp = await fixture()
	const ids = ['01766', '00433']
	const load = vi.fn<typeof fetchFixture>(fetchFixture)
	const options = { directory: temp.directory, ids, now, load }
	expect(await hasDwdCache()).toBe(false)
	expect(await refreshDwd(options)).toEqual({
		stations: 2,
		reports: 4,
		errors: [],
	})
	expect(await hasDwdCache()).toBe(true)
	expect(load).toHaveBeenCalledTimes(5)
	load.mockClear()
	load.mockRejectedValueOnce(new Error('offline'))
	const result = await refreshDwd({ ...options, now: now + 3600000 })
	expect(result.errors).toEqual(['01766 now: offline'])
	expect(load).toHaveBeenCalledTimes(2)
	expect(result.reports).toBe(4)
	const cache = await readCache()
	if (!cache) throw new Error('Missing snapshot')
	const data = stationCollection(cache, now)
	expect(data.features.map((f) => f.properties.stale)).toEqual([true, false])
	expect(data.features[0].geometry.coordinates).toEqual([7.6969, 52.1344])
	expect(data.features[0].properties.readings.TT_10?.value).toBe(4.3)
	expect(
		stationCollection(cache, now + STALE_AFTER).features[1].properties.stale,
	).toBe(true)
	await writeFile(join(temp.directory, 'refresh.lock'), '')
	await expect(refreshDwd(options)).rejects.toMatchObject({ code: 'EEXIST' })
	expect(await readCache()).toEqual(cache)
})

it('publishes metadata changes and corrections across a UTC day boundary', async () => {
	await using temp = await fixture()
	const options = { directory: temp.directory, ids: ['01766'] }
	await refreshDwd({ ...options, now, load: fetchFixture })
	const before = await readCache()
	expect(before?.stations[0].latitude).toBe(52.1344)
	const load = async (path: string) => {
		const publishedAt = '2026-03-30T01:10:00.000Z'
		if (path.endsWith('.txt')) {
			const moved = catalogue.toString('latin1').replace('52.1344', '52.2344')
			return { bytes: Buffer.from(moved, 'latin1'), publishedAt }
		}
		const row = path.startsWith('recent/')
			? '1766;202603290100;3;89;4;eor'
			: '1766;202603300010;2;80;5;eor'
		return { bytes: archive([row]), publishedAt }
	}
	await refreshDwd({ ...options, now: now + DAY, load })
	const after = await readCache()
	expect(after?.stations[0]).toMatchObject({
		latitude: 52.2344,
		rows: [
			{ time: '2026-03-28T23:50:00.000Z' },
			{ time: '2026-03-29T01:00:00.000Z', source: 'recent', TT_10: 4 },
			{ time: '2026-03-30T00:10:00.000Z', source: 'now', TT_10: 5 },
		],
	})
	expect(before?.stations[0].rows).toHaveLength(2)
})

it('serves attributed GeoJSON and bounded, half-open per-field series from the snapshot only', async () => {
	await using temp = await fixture()
	expect((await stations()).status).toBe(503)
	await refreshDwd({
		directory: temp.directory,
		ids: ['01766'],
		now,
		load: fetchFixture,
	})
	const data = await (await stations()).json()
	expect(data.attribution.license).toBe('CC BY 4.0')
	expect(data.features[0].properties.readings.RF_10).toMatchObject({
		value: 90.1,
		quality: 2,
		source: 'now',
	})
	const requestSeries = (query: string, stationId = '01766') =>
		series({
			request: new Request(
				`http://localhost/resources/dwd/stations/${stationId}?${query}`,
			),
			params: { stationId },
		} as Parameters<typeof series>[0])
	const response = await requestSeries(
		'field=TT_10&from=2026-03-28T23:50:00Z&to=2026-03-29T01:00:00Z',
	)
	expect(await response.json()).toMatchObject({
		stationId: '01766',
		unit: '°C',
		phenomenon: 'air_temperature',
		latestObservedAt: '2026-03-29T01:00:00.000Z',
		sourceFiles: {
			now: expect.stringContaining('/now/10minutenwerte_TU_01766_now.zip'),
			recent: expect.stringContaining(
				'/recent/10minutenwerte_TU_01766_akt.zip',
			),
		},
		points: [
			{ source: 'recent', time: '2026-03-28T23:50:00.000Z', value: 4.3 },
		],
	})
	expect((await requestSeries('field=RF_10', '00142')).status).toBe(404)
	expect((await requestSeries('field=PP_10')).status).toBe(400)
	expect(
		(
			await requestSeries(
				'field=TT_10&from=2026-03-01T00:00:00Z&to=2026-03-29T01:00:00Z',
			)
		).status,
	).toBe(400)
})
