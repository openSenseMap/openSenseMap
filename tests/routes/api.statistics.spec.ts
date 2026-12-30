import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createDocument } from 'zod-openapi'
import {
	getDescriptiveRows,
	getIdwRows,
	type IdwRow,
	type DescriptiveRow,
} from '~/db/models/measurement.statistics.server'
import { idwResponse } from '~/lib/openapi/schemas/statistics'
import { loader as idw, openapi as idwApi } from '~/routes/api.statistics.idw'
import {
	loader as descriptive,
	openapi as descriptiveApi,
} from '~/routes/api.statistics.descriptive'

vi.mock('~/db/models/measurement.statistics.server', () => ({
	getIdwRows: vi.fn<typeof getIdwRows>(),
	getDescriptiveRows: vi.fn<typeof getDescriptiveRows>(),
}))
vi.mock('~/lib/sentry.server', () => ({ logServerError: vi.fn<() => void>() }))
afterEach(() => vi.resetAllMocks())

function request(url: string) {
	return new Request('http://localhost/api/statistics/' + url)
}
function grid(extra: Record<string, string> = {}) {
	const params = new URLSearchParams({
		phenomenon: 'Temperatur',
		bbox: '-0.005,-0.005,0.005,0.005',
		'from-date': '2017-01-01T12:00:00Z',
		'to-date': '2017-01-01T12:12:00Z',
		numTimeSteps: '3',
		gridType: 'square',
		cellWidth: '1',
		...extra,
	})
	return idw({ request: request('idw?' + params) } as Parameters<typeof idw>[0])
}

const site: IdwRow = {
	sensorId: 'a',
	unit: '°C',
	step: 0,
	mean: 10,
	minimum: 1,
	maximum: 16,
	lon: 0,
	lat: 0,
}
const row: DescriptiveRow = {
	sensorId: 'a',
	boxId: 'box',
	boxName: 'Test; "Box"',
	exposure: 'outdoor',
	unit: '°C',
	step: 0,
	value: 10,
	height: null,
	sensorType: null,
	phenomenon: 'Temperatur',
	lat: 0,
	lon: 0,
}
function summary(extra: Record<string, string> = {}) {
	const params = new URLSearchParams({
		phenomenon: 'Temperatur',
		boxids: 'one,two',
		fromDate: '2018-02-01T12:05:01.909Z',
		toDate: '2018-02-06T12:05:01.913Z',
		window: '1d',
		operation: 'arithmeticMean',
		...extra,
	})
	return descriptive({
		request: request('descriptive?' + params),
	} as Parameters<typeof descriptive>[0])
}

describe('GET /api/statistics/idw', () => {
	it('preserves gaps, exact zero readings, raw extrema and legacy timestamps', async () => {
		vi.mocked(getIdwRows).mockResolvedValue([
			site,
			{ ...site, step: 2, mean: 0, minimum: 0 },
		])
		const response = await grid({ numClasses: '3' })
		expect(response.status).toBe(200)
		const { data } = idwResponse.parse(await response.json())
		expect(data.timesteps).toEqual([
			'2017-01-01T12:02:00.000Z',
			'2017-01-01T12:06:00.000Z',
			'2017-01-01T12:10:00.000Z',
		])
		expect(data.breaks).toEqual([0, 8, 16])
		expect(data.sensorCounts).toEqual([1, 0, 1])
		expect(data.featureCollection.features[0].properties.idwValues).toEqual([
			10,
			null,
			0,
		])
	})
	it('replays the legacy nine-step fixture without shifting empty buckets', async () => {
		vi.mocked(getIdwRows).mockResolvedValue([site])
		const { data } = idwResponse.parse(
			await (await grid({ numTimeSteps: '9' })).json(),
		)
		expect(data.breaks).toEqual([1, 4, 7, 10, 13, 16])
		expect(data.timesteps).toHaveLength(9)
		expect(data.timesteps[0]).toBe('2017-01-01T12:00:40.000Z')
		expect(data.timesteps[8]).toBe('2017-01-01T12:11:20.000Z')
	})
	it('averages coincident sensors before exact matches', async () => {
		vi.mocked(getIdwRows).mockResolvedValue([
			site,
			{ ...site, sensorId: 'b', mean: 20 },
			{ ...site, sensorId: 'c', mean: 100, lat: 0.001 },
		])
		const { data } = idwResponse.parse(await (await grid()).json())
		expect(data.featureCollection.features[0].properties.idwValues[0]).toBe(15)
	})
	it('weights by distance, clips by radius and counts distinct sensors', async () => {
		vi.mocked(getIdwRows).mockResolvedValue([
			{ ...site, lon: 0.001 },
			{ ...site, sensorId: 'b', lon: -0.002, mean: 30 },
		])
		async function value(options: Record<string, string>) {
			const response = await grid(options)
			return idwResponse.parse(await response.json()).data.featureCollection
				.features[0].properties.idwValues[0]
		}
		expect(await value({ power: '2' })).toBeCloseTo(14)
		expect(await value({ maxDistance: '0.2' })).toBe(10)
		expect(await value({ minSensors: '2', maxDistance: '0.2' })).toBeNull()
		vi.mocked(getIdwRows).mockResolvedValue([
			{ ...site, lon: 0.001 },
			{ ...site, lon: 0.002 },
		])
		expect(await value({ minSensors: '2' })).toBeNull()
	})
	it.each([
		['square', 5],
		['triangle', 4],
		['hex', 7],
	] as const)(
		'generates nonempty, closed %s polygons inside the bbox',
		async (gridType, vertices) => {
			vi.mocked(getIdwRows).mockResolvedValue([site])
			const { data } = idwResponse.parse(
				await (await grid({ gridType, cellWidth: '0.2' })).json(),
			)
			expect(data.featureCollection.features.length).toBeGreaterThan(0)
			for (const f of data.featureCollection.features) {
				const ring = f.geometry.coordinates[0]
				expect(ring).toHaveLength(vertices)
				expect(ring[0]).toEqual(ring.at(-1))
				expect(ring.flat().every((v) => Math.abs(v) <= 0.005)).toBe(true)
			}
		},
	)
	it.each([
		[{ phenomenon: ' ' }, 400],
		[{ bbox: '1,2,1,3' }, 400],
		[{ bbox: '0,,1,2' }, 400],
		[{ bbox: '1,1,181,2' }, 400],
		[{ exposure: 'typo' }, 400],
		[{ power: '10' }, 400],
		[{ numTimeSteps: '20' }, 400],
		[{ numClasses: '9999' }, 400],
		[{ fromDate: '2020-01-01T00:00:00Z' }, 400],
		[{ 'to-date': '2017-01-30T00:00:00Z' }, 422],
		[{ cellWidth: '0.01' }, 422],
		[{ cellWidth: '50' }, 422],
	] as [Record<string, string>, number][])(
		'rejects %j before querying',
		async (params, status) => {
			expect((await grid(params)).status).toBe(status)
			expect(getIdwRows).not.toHaveBeenCalled()
		},
	)
	it('rejects mixed units, excessive work and empty selections', async () => {
		vi.mocked(getIdwRows)
			.mockResolvedValueOnce([site, { ...site, unit: '°F' }])
			.mockResolvedValueOnce(Array<IdwRow>(1000).fill(site))
			.mockResolvedValueOnce([])
		expect((await grid()).status).toBe(422)
		expect((await grid({ cellWidth: '0.025' })).status).toBe(422)
		expect((await grid()).status).toBe(404)
	})
	it('resolves default dates relative to an explicit end', async () => {
		vi.mocked(getIdwRows).mockResolvedValue([])
		await idw({
			request: request(
				'idw?phenomenon=Temperatur&bbox=0,0,1,1&toDate=2017-01-01T12:00:00Z',
			),
		} as Parameters<typeof idw>[0])
		expect(getIdwRows).toHaveBeenCalledWith(
			expect.objectContaining({
				from: Date.parse('2016-12-30T12:00:00Z'),
				power: 1,
				numTimeSteps: 6,
				cellWidth: 50,
				gridType: 'hex',
			}),
			expect.anything(),
		)
	})
})

describe('GET /api/statistics/descriptive', () => {
	it('exports aligned wide headers, sparse values and escaped columns', async () => {
		vi.mocked(getDescriptiveRows).mockResolvedValue([
			{ ...row, step: 1, value: 138 },
			{ ...row, step: 3, value: 56 },
		])
		const response = await summary({
			columns: 'boxName,unit',
			separator: 'semicolon',
		})
		expect(response.headers.get('Content-Disposition')).toContain('attachment')
		expect(await response.text()).toEqual(
			'sensorId;boxName;unit;temperatur_2018-02-01Z;temperatur_2018-02-02Z;temperatur_2018-02-03Z;temperatur_2018-02-04Z;temperatur_2018-02-05Z;temperatur_2018-02-06Z;temperatur_2018-02-07Z\na;"Test; ""Box""";°C;;138;;56;;;\n',
		)
		expect(getDescriptiveRows).toHaveBeenCalledWith(
			expect.objectContaining({ boxIds: ['one', 'two'], window: 86400000 }),
			expect.anything(),
		)
	})
	it('streams tidy records and JSON per sensor', async () => {
		vi.mocked(getDescriptiveRows).mockResolvedValue([
			row,
			{ ...row, step: 2, value: 0 },
		])
		const response = await summary({ format: 'tidy', download: 'false' })
		expect(response.headers.has('Content-Disposition')).toBe(false)
		expect(await response.text()).toEqual(
			'sensorId,time_start,arithmeticMean_1d\na,2018-02-01T00:00:00.000Z,10\na,2018-02-03T00:00:00.000Z,0\n',
		)
		expect(await (await summary({ format: 'json' })).json()).toEqual([
			{
				sensorId: 'a',
				'2018-02-01T00:00:00.000Z': 10,
				'2018-02-03T00:00:00.000Z': 0,
			},
		])
	})
	it('rounds to the nearest minute and returns a header on empty input', async () => {
		vi.mocked(getDescriptiveRows).mockResolvedValue([])
		expect(await (await summary({ window: '1.5m' })).text()).toMatch(
			/^sensorId,temperatur_2018-02-01T12:04Z,temperatur_2018-02-01T12:06Z/,
		)
		expect(await (await summary({ format: 'json' })).json()).toEqual([])
	})
	it('rejects ambiguous selections and unbounded output', async () => {
		expect((await summary({ bbox: '1,2,3,4' })).status).toBe(400)
		expect((await summary({ window: '0' })).status).toBe(400)
		expect(
			(await summary({ window: '1m', toDate: '2018-02-15T00:00:00Z' })).status,
		).toBe(422)
		expect((await summary({ operation: 'invalid' })).status).toBe(400)
		expect(getDescriptiveRows).not.toHaveBeenCalled()
	})
})
it('publishes the two operations in OpenAPI', () => {
	const doc = createDocument({
		openapi: '3.1.0',
		info: { title: 'test', version: '1' },
		paths: {
			'/api/statistics/idw': idwApi,
			'/api/statistics/descriptive': descriptiveApi,
		},
	})
	expect(doc.paths?.['/api/statistics/idw']?.get?.parameters).toContainEqual(
		expect.objectContaining({ name: 'bbox', required: true }),
	)
	expect(
		doc.paths?.['/api/statistics/descriptive']?.get?.parameters,
	).toContainEqual(
		expect.objectContaining({ name: 'operation', required: true }),
	)
})
