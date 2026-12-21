// @vitest-environment node
import { vi, onTestFinished } from 'vite-plus/test'
import {
	findPublicSensor,
	findPublicBoxes,
} from '~/db/models/public-observations.server'
import { archiveTools } from '~/mcp/config.server'
import { connectClient, origin } from './client'

vi.mock('~/db/models/public-observations.server', () => ({
	findPublicSensor: vi.fn<typeof findPublicSensor>(),
	findPublicBoxes: vi.fn<typeof findPublicBoxes>(),
}))
vi.mock('~/db/models/measurement.stream.server', () => ({}))
vi.mock('~/services/statistics-service.server', () => ({}))
const archive = 'https://archive.example'
const remote = vi.fn<typeof fetch>()
const date = '2025-01-01'
const boxId = 'box1'
const sensorId = 'temp'
const folder = archive + '/' + date + '/box1-K_ln_01/'
const sensor = { _id: sensorId, title: 'Temperature', unit: '°C', count: 2 }
const humidity = { id: 'humidity', title: 'Humidity', unit: '%' }
const metadata = { id: boxId, sensors: [humidity, sensor], userId: 'hidden' }
const csv =
	'createdAt,value,longitude,latitude\r\n2025-01-01T04:00:00Z,6,7,51\r\n2025-01-01T03:00:00Z,,,\r\n2025-01-01T02:00:00Z,0,,\r\n'
const range = {
	boxId,
	sensorId,
	from: date + 'T00:00:00Z',
	to: '2025-01-02T00:00:00Z',
}
const sensorCall = { name: 'archive_get_sensor_data', arguments: range }
const boxCall = { name: 'archive_get_box_data', arguments: { boxId, date } }

function setup() {
	vi.stubEnv('MCP_PUBLIC_ORIGIN', origin)
	vi.stubEnv('MCP_ARCHIVE_ORIGIN', archive)
	vi.stubGlobal('fetch', remote)
	vi.mocked(findPublicSensor).mockResolvedValue({
		id: sensorId,
		boxName: 'Köln 01',
		unit: '°C',
		title: 'Temperature',
	})
	vi.mocked(findPublicBoxes).mockResolvedValue([
		{
			id: boxId,
			name: 'Köln 01',
			exposure: 'outdoor',
			latitude: 51,
			longitude: 7,
			distance: null,
			sensors: [],
		},
	])
	onTestFinished(() => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
		vi.resetAllMocks()
	})
}

it('only advertises archive tools for a configured trusted origin', async () => {
	setup()
	for (const value of [
		undefined,
		'https://archive.example/other',
		'http://external.example',
	]) {
		vi.stubEnv('MCP_ARCHIVE_ORIGIN', value)
		const client = await connectClient()
		expect(
			(await client.listTools()).tools.some((t) => t.name in archiveTools),
		).toBe(false)
	}
	expect(remote).not.toHaveBeenCalled()
})

it.each([true, false])(
	'lists historical candidates and returns exact, chronological readings (modern=%s)',
	async (modern) => {
		setup()
		const client = await connectClient(modern)
		const archiveList = (await client.listTools()).tools.filter(
			(t) => t.name in archiveTools,
		)
		expect(archiveList).toHaveLength(2)
		for (const t of archiveList)
			expect(t.annotations).toMatchObject({
				readOnlyHint: true,
				openWorldHint: true,
			})
		remote
			.mockResolvedValueOnce(Response.json(metadata))
			.mockResolvedValueOnce(Response.json(metadata))
			.mockResolvedValueOnce(new Response(csv))
		const box = await client.callTool(boxCall)
		expect(box.structuredContent).toMatchObject({
			boxId,
			date,
			status: 'available',
			sensors: [{ sensorId: 'humidity' }, { sensorId, unit: '°C' }],
		})
		expect(JSON.stringify(box)).not.toContain('hidden')
		const result = await client.callTool({
			...sensorCall,
			arguments: { ...range, includeReadings: true },
		})
		expect(result.structuredContent).toMatchObject({
			boxId,
			sensorId,
			source: 'archive',
			fileCoverage: 'all',
			unit: '°C',
			summary: {
				sampleCount: 2,
				excludedCount: 1,
				min: 0,
				max: 6,
				mean: 3,
				firstObservation: date + 'T02:00:00.000Z',
				lastObservation: date + 'T04:00:00.000Z',
			},
			days: [
				{
					date,
					status: 'available',
					fullDayCsv: folder + 'temp-' + date + '.csv',
					countVerified: true,
				},
			],
			readings: [{ value: 0 }, { value: null }, { value: 6 }],
		})
		expect(remote).toHaveBeenNthCalledWith(
			1,
			folder + 'K_ln_01-' + date + '.json',
			expect.objectContaining({
				signal: expect.any(AbortSignal),
				redirect: 'error',
				credentials: 'omit',
			}),
		)
		expect(remote).toHaveBeenNthCalledWith(
			3,
			folder + 'temp-' + date + '.csv',
			expect.anything(),
		)
	},
)

it('filters partial UTC days, verifies full CSV counts and weights actual observations across days', async () => {
	setup()
	const client = await connectClient()
	remote
		.mockResolvedValueOnce(Response.json(metadata))
		.mockResolvedValueOnce(new Response(csv))
		.mockResolvedValueOnce(
			Response.json({ _id: boxId, sensors: [{ ...sensor, count: 3 }] }),
		)
		.mockResolvedValueOnce(
			new Response(
				'createdAt,value\n2025-01-02T00:00:00Z,9\n2025-01-02T00:01:00Z,12\n2025-01-02T00:02:00Z,999\n',
			),
		)
	const result = await client.callTool({
		...sensorCall,
		arguments: {
			...range,
			from: date + 'T03:00:00Z',
			to: '2025-01-02T00:02:00Z',
		},
	})
	expect(result.structuredContent).toMatchObject({
		summary: { sampleCount: 3, excludedCount: 1, mean: 9 },
		days: [
			{ summary: { sampleCount: 1, mean: 6 } },
			{ summary: { sampleCount: 2, mean: 10.5 } },
		],
		readings: null,
	})
})

it('never selects a different sensor when the archive ID is missing', async () => {
	setup()
	const client = await connectClient()
	remote.mockResolvedValueOnce(
		Response.json({
			...metadata,
			sensors: [humidity, { ...sensor, _id: 'oldTemperature' }],
		}),
	)
	const result = await client.callTool(sensorCall)
	expect(result.isError).toBe(true)
	expect(result.content[0]).toMatchObject({
		text: expect.stringContaining('humidity, oldTemperature'),
	})
	expect(remote).toHaveBeenCalledTimes(1)
})

it('rejects mismatched box, conflicting sensor IDs, duplicate IDs and invalid metadata before CSV fetch', async () => {
	setup()
	const client = await connectClient()
	for (const data of [
		{ ...metadata, id: 'other' },
		{ ...metadata, sensors: [{ ...sensor, id: 'conflict' }] },
		{ ...metadata, sensors: [sensor, sensor] },
		{},
	]) {
		remote.mockResolvedValueOnce(Response.json(data))
		expect((await client.callTool(sensorCall)).isError).toBe(true)
	}
	expect(
		remote.mock.calls.every(
			([url]) => typeof url === 'string' && url.endsWith('.json'),
		),
	).toBe(true)
})

it('distinguishes missing metadata, missing CSV, empty files and upstream failure', async () => {
	setup()
	const client = await connectClient()
	remote
		.mockResolvedValueOnce(new Response(null, { status: 404 }))
		.mockResolvedValueOnce(Response.json(metadata))
		.mockResolvedValueOnce(new Response(null, { status: 404 }))
		.mockResolvedValueOnce(
			Response.json({ ...metadata, sensors: [{ ...sensor, count: 0 }] }),
		)
		.mockResolvedValueOnce(new Response('createdAt,value\n'))
	const result = await client.callTool({
		...sensorCall,
		arguments: { ...range, to: '2025-01-04T00:00:00Z' },
	})
	expect(result.structuredContent).toMatchObject({
		fileCoverage: 'partial',
		days: [
			{ status: 'metadata_missing', summary: null },
			{ status: 'csv_missing', summary: null },
			{ status: 'available', summary: { sampleCount: 0 } },
		],
	})
	remote.mockResolvedValueOnce(
		new Response('private failure details', { status: 503 }),
	)
	const failed = await client.callTool(sensorCall)
	expect(failed.isError).toBe(true)
	expect(failed.content[0]).toMatchObject({
		text: expect.stringContaining('503'),
	})
	expect(JSON.stringify(failed)).not.toContain('private failure details')
})

it('distinguishes no files from zero measurements and never mixes units', async () => {
	setup()
	const client = await connectClient()
	remote.mockResolvedValueOnce(new Response(null, { status: 404 }))
	expect((await client.callTool(sensorCall)).structuredContent).toMatchObject({
		fileCoverage: 'none',
		summary: { sampleCount: 0, mean: null, firstObservation: null },
	})
	remote
		.mockResolvedValueOnce(Response.json(metadata))
		.mockResolvedValueOnce(new Response(csv))
		.mockResolvedValueOnce(
			Response.json({ ...metadata, sensors: [{ ...sensor, unit: '°F' }] }),
		)
		.mockResolvedValueOnce(new Response(csv.replaceAll(date, '2025-01-02')))
	const result = await client.callTool({
		...sensorCall,
		arguments: { ...range, to: '2025-01-03T00:00:00Z' },
	})
	expect(result.isError).toBe(true)
	expect(result.content[0]).toMatchObject({
		text: expect.stringContaining('units changed'),
	})
})

it('forwards client cancellation and stops fetching subsequent days', async () => {
	setup()
	const client = await connectClient()
	const cancel = new AbortController()
	remote.mockImplementationOnce(
		async (_url, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener(
					'abort',
					() => reject(new Error('cancelled')),
					{ once: true },
				)
			}),
	)
	const pending = client.callTool(
		{ ...sensorCall, arguments: { ...range, to: '2025-01-04T00:00:00Z' } },
		{ signal: cancel.signal },
	)
	await vi.waitFor(() => expect(remote).toHaveBeenCalledOnce())
	cancel.abort()
	await expect(pending).rejects.toThrow(/abort|cancel/i)
	await vi.waitFor(() =>
		expect(remote.mock.calls[0][1]?.signal?.aborted).toBe(true),
	)
	expect(remote).toHaveBeenCalledOnce()
})

it('rejects malformed, truncated and oversized archive responses', async () => {
	setup()
	const client = await connectClient()
	for (const bad of [
		'createdAt,value\n',
		csv.replace(',6,', ',no,'),
		csv.replace('T02:', 'T04:'),
		csv.replace(date, '2025-01-02'),
	]) {
		remote
			.mockResolvedValueOnce(Response.json(metadata))
			.mockResolvedValueOnce(new Response(bad))
		expect((await client.callTool(sensorCall)).isError).toBe(true)
	}
	remote.mockResolvedValueOnce(new Response(' '.repeat(128 * 1024 + 1)))
	const oversized = await client.callTool(sensorCall)
	expect(oversized.content[0]).toMatchObject({
		text: expect.stringContaining('byte limit'),
	})
})

it('stops at the raw point budget and still computes a complete summary', async () => {
	setup()
	const client = await connectClient()
	const samples = Array.from(
		{ length: 201 },
		(_, i) =>
			new Date(Date.parse(range.from) + i * 1000).toISOString() + ',' + i,
	)
	async function call(includeReadings: boolean) {
		remote
			.mockResolvedValueOnce(
				Response.json({ ...metadata, sensors: [{ ...sensor, count: 201 }] }),
			)
			.mockResolvedValueOnce(
				new Response(['createdAt,value', ...samples].join('\n')),
			)
		return client.callTool({
			...sensorCall,
			arguments: { ...range, includeReadings },
		})
	}
	expect((await call(true)).isError).toBe(true)
	expect((await call(false)).structuredContent).toMatchObject({
		summary: { sampleCount: 201, mean: 100 },
	})
})

it('blocks invalid dates, unknown local IDs and caller-selected URLs before requesting any files', async () => {
	setup()
	const client = await connectClient()
	for (const invalid of [
		{ from: range.to },
		{ to: '2025-01-08T00:00:01Z' },
		{ url: 'https://other.example' },
		{ boxId: '../box' },
	]) {
		expect(
			(
				await client.callTool({
					...sensorCall,
					arguments: { ...range, ...invalid },
				})
			).isError,
		).toBe(true)
	}
	vi.mocked(findPublicSensor).mockResolvedValueOnce(undefined)
	vi.mocked(findPublicBoxes).mockResolvedValueOnce([])
	expect((await client.callTool(sensorCall)).isError).toBe(true)
	expect((await client.callTool(boxCall)).isError).toBe(true)
	expect(remote).not.toHaveBeenCalled()
})
