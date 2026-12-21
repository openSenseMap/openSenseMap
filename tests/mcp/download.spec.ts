// @vitest-environment node
import { vi, onTestFinished } from 'vite-plus/test'
import { inspectPublicExport } from '~/db/models/public-observations.server'
import { streamMeasurements } from '~/db/models/measurement.stream.server'
import { exportOutput } from '~/services/measurement-download.server'
import { loader } from '~/routes/api.mcp_.download'
import { connectClient, origin } from './client'

vi.mock('~/db/models/public-observations.server', () => ({
	inspectPublicExport: vi.fn<typeof inspectPublicExport>(),
}))
vi.mock('~/db/models/measurement.stream.server', () => ({
	streamMeasurements: vi.fn<typeof streamMeasurements>(),
}))
vi.mock('~/services/statistics-service.server', () => ({}))
const inspect = vi.mocked(inspectPublicExport)
const stream = vi.mocked(streamMeasurements)
const args = {
	boxId: 'box-1',
	sensorId: 'temp',
	from: '2025-01-01T00:00:00Z',
	to: '2025-01-02T00:00:00Z',
}
const url = origin + '/api/mcp/download?' + new URLSearchParams(args)
const first = new Date(args.from)
function row(i: number) {
	return {
		sensor_id: args.sensorId,
		time: new Date(first.getTime() + i * 1000),
		value: i === 1 ? null : i,
		location_id: null,
		lat: null,
		lon: null,
	}
}
function coverage(rows: number) {
	return {
		unit: '°C',
		rows,
		first: rows ? first : null,
		last: rows ? row(rows - 1).time : null,
	}
}
function download(path = url, init?: RequestInit) {
	return loader({ request: new Request(path, init) })
}

function setup() {
	vi.stubEnv('MCP_PUBLIC_ORIGIN', origin)
	vi.stubEnv('MCP_ARCHIVE_ORIGIN', undefined)
	inspect.mockResolvedValue(coverage(2))
	stream.mockImplementation(async function* () {
		yield [row(0), row(1)]
	})
	onTestFinished(() => {
		vi.unstubAllEnvs()
		vi.resetAllMocks()
	})
}

async function largeDownload(format: 'csv' | 'json') {
	setup()
	const client = await connectClient(format === 'csv')
	inspect.mockResolvedValue(coverage(10001))
	stream.mockImplementation(async function* () {
		for (let i = 0; i < 10001; i += 1000)
			yield Array.from({ length: Math.min(1000, 10001 - i) }, (_, n) =>
				row(i + n),
			)
	})
	const result = await client.callTool({
		name: 'export_data',
		arguments: { ...args, format },
	})
	expect(result.structuredContent).toMatchObject({
		rowCount: 10001,
		firstObservation: first.toISOString(),
		lastObservation: row(10000).time.toISOString(),
		source: 'measurement',
		format,
		unit: '°C',
	})
	expect(stream).not.toHaveBeenCalled()
	const link = exportOutput.parse(result.structuredContent).downloadUrl!
	expect(new URL(link).origin).toBe(origin)
	const response = await download(link)
	expect(response.status).toBe(200)
	expect(response.headers.get('X-Row-Count')).toBe('10001')
	expect(response.headers.get('Content-Disposition')).toContain(
		'box-1-temp.' + format,
	)
	const body = await response.text()
	expect(inspect).toHaveBeenCalledTimes(2)
	expect(stream).toHaveBeenCalledWith(
		['temp'],
		first,
		new Date(args.to),
		undefined,
		1000,
		expect.objectContaining({
			boxId: 'box-1',
			signal: expect.any(AbortSignal),
		}),
	)
	return body
}

it('streams all 10,001 CSV rows for exactly the requested sensor', async () => {
	const lines = (await largeDownload('csv')).trimEnd().split('\n')
	expect(lines).toHaveLength(10002)
	expect(lines.slice(0, 3)).toEqual([
		'observedAt,value',
		first.toISOString() + ',0',
		row(1).time.toISOString() + ',',
	])
	expect(lines.at(-1)).toBe(row(10000).time.toISOString() + ',10000')
})
it('streams all 10,001 JSON rows for exactly the requested sensor', async () => {
	const rows = JSON.parse(await largeDownload('json'))
	expect(rows).toHaveLength(10001)
	expect(rows[0]).toEqual({ observedAt: first.toISOString(), value: 0 })
	expect(rows[1].value).toBeNull()
	expect(rows.at(-1).value).toBe(10000)
})

it('rechecks access when the link is opened and refuses empty or oversized exports', async () => {
	setup()
	const client = await connectClient()
	const call = { name: 'export_data', arguments: args }
	const result = await client.callTool(call)
	inspect.mockResolvedValueOnce(undefined)
	expect(
		(await download(exportOutput.parse(result.structuredContent).downloadUrl!))
			.status,
	).toBe(404)
	inspect.mockResolvedValue(coverage(0))
	expect((await client.callTool(call)).structuredContent).toMatchObject({
		downloadUrl: null,
		rowCount: 0,
		firstObservation: null,
		lastObservation: null,
	})
	inspect.mockResolvedValue(coverage(100001))
	expect((await client.callTool(call)).isError).toBe(true)
	expect((await download()).status).toBe(413)
	expect(stream).not.toHaveBeenCalled()
})

it('checks method, origin, query shape and interval before touching the database', async () => {
	setup()
	expect((await download(url, { method: 'POST' })).status).toBe(405)
	expect(
		(await download(url, { headers: { Origin: 'https://other.example' } }))
			.status,
	).toBe(403)
	for (const bad of [
		url + '&sensorId=second',
		url + '&path=other',
		url.replace('temp', '..'),
		url.replace('2025-01-02', '2025-04-02'),
	])
		expect((await download(bad)).status).toBe(400)
	vi.stubEnv('MCP_PUBLIC_ORIGIN', undefined)
	expect((await download()).status).toBe(404)
	expect(inspect).not.toHaveBeenCalled()
})

it('fails a stream if rows disappear or a batch contains an unrelated sensor', async () => {
	setup()
	stream.mockImplementationOnce(async function* () {
		yield [row(0)]
	})
	await expect((await download()).text()).rejects.toThrow('Incomplete')
	stream.mockImplementationOnce(async function* () {
		yield [row(0), { ...row(1), sensor_id: 'another' }]
	})
	await expect((await download()).text()).rejects.toThrow('Incomplete')
})

it('holds slots through streaming, aborts the cursor and releases slots after cancellation', async () => {
	setup()
	const a = await download()
	const b = await download()
	expect((await download()).status).toBe(429)
	const signal = stream.mock.calls[0][5]?.signal
	await a.body?.cancel()
	expect(signal?.aborted).toBe(true)
	await b.body?.cancel()
	expect(await (await download()).text()).toContain('observedAt,value')
})
