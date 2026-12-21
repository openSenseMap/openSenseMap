// @vitest-environment node
import {
	Client,
	StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import type * as queries from '~/db/models/public-observations.server'
import { onTestFinished, vi } from 'vite-plus/test'
import { handleMcp } from '~/mcp/handler.server'
import { tools } from '~/mcp/config.server'

type Queries = typeof queries
const db = vi.hoisted(() => ({
	findPublicBoxes: vi.fn<Queries['findPublicBoxes']>(),
	findPublicSensor: vi.fn<Queries['findPublicSensor']>(),
	readObservations: vi.fn<Queries['readObservations']>(),
	getStatistics:
		vi.fn<(human: boolean, signal: AbortSignal) => Promise<number[]>>(),
}))
vi.mock('~/db/models/public-observations.server', () => db)
vi.mock('~/services/statistics-service.server', () => db)

const origin = 'https://map.example'
const endpoint = new URL('/api/mcp', origin)
const sensor = {
	id: 'pm',
	title: 'PM2.5',
	unit: 'µg/m³',
	phenomenon: 'pm25',
	value: 0,
	observedAt: '2026-01-01T01:00:00+01:00',
}
const box = {
	id: 'box',
	name: 'Station',
	exposure: 'outdoor',
	latitude: 51,
	longitude: 7,
	distance: 11,
	sensors: [sensor],
	apiKey: 'omitted',
	userId: 'omitted',
}

async function connect(modern = true) {
	setup()
	const client = new Client(
		{ name: 'test', version: '1' },
		{ versionNegotiation: { mode: modern ? { pin: '2026-07-28' } : 'legacy' } },
	)
	const transport = new StreamableHTTPClientTransport(endpoint, {
		fetch: async (url, init) => handleMcp(new Request(url, init)),
	})
	onTestFinished(() => client.close())
	await client.connect(transport)
	return client
}

function setup() {
	onTestFinished(() => {
		vi.unstubAllEnvs()
		vi.resetAllMocks()
	})
	vi.stubEnv('MCP_PUBLIC_ORIGIN', origin)
	vi.stubEnv('MCP_TRUST_PROXY', 'false')
	db.findPublicBoxes.mockResolvedValue([box])
	db.findPublicSensor.mockResolvedValue(sensor)
	db.readObservations.mockResolvedValue([])
	db.getStatistics.mockResolvedValue([12, 34, 5])
}

it.each([true, false])(
	'negotiates, lists and calls all read-only tools (modern=%s)',
	async (modern) => {
		const client = await connect(modern)
		const listing = await client.listTools()
		expect(listing.tools.map((t) => t.name).sort()).toEqual(
			Object.keys(tools).sort(),
		)
		for (const tool of listing.tools) {
			expect(tool.annotations?.readOnlyHint).toBe(true)
			expect(tool.outputSchema).toBeDefined()
		}
		const search = await client.callTool({
			name: 'search_boxes',
			arguments: {
				phenomenon: 'PM2.5',
				near: { latitude: 51, longitude: 7, radiusMeters: 1000 },
				maxAgeMinutes: 60,
				limit: 1,
			},
		})
		expect(search.structuredContent).toMatchObject({
			returnedCount: 1,
			boxes: [{ boxId: 'box', sensors: [{ sensorId: 'pm', value: 0 }] }],
		})
		expect(search.content[0]).toEqual({
			type: 'text',
			text: JSON.stringify(search.structuredContent),
		})
		expect(JSON.stringify(search)).not.toContain('omitted')
		expect(db.findPublicBoxes.mock.calls[0][1][0].sensorWikiPhenomenon).toBe(
			'pm25',
		)
		const detail = await client.callTool({
			name: 'get_box_info',
			arguments: { boxId: 'box' },
		})
		expect(detail.structuredContent).toMatchObject({
			box: {
				exploreUrl: origin + '/explore/box',
				sensors: [{ observedAt: '2026-01-01T00:00:00.000Z' }],
			},
		})
		const series = await client.callTool({
			name: 'get_sensor_data',
			arguments: { boxId: 'box', sensorId: 'pm' },
		})
		expect(series.structuredContent).toMatchObject({
			resolution: '1h',
			points: [],
			truncated: false,
		})
		const stats = await client.callTool({
			name: 'get_platform_stats',
			arguments: {},
		})
		expect(stats.structuredContent).toMatchObject({
			estimatedDevices: 12,
			estimatedMeasurements: 34,
			measurementsLastMinute: 5,
		})
	},
)

it('rejects invalid arguments and arbitrary tools before querying', async () => {
	const client = await connect()
	for (const args of [
		{ path: '/stats' },
		{ limit: 21 },
		{ near: { latitude: 91, longitude: 0, radiusMeters: 10 } },
		{ phenomenon: 'unknown term' },
	]) {
		expect(
			(await client.callTool({ name: 'search_boxes', arguments: args }))
				.isError,
		).toBe(true)
	}
	await expect(
		client.callTool({ name: 'opensensemap_api', arguments: {} }),
	).rejects.toThrow(/tool/i)
	expect(db.findPublicBoxes).not.toHaveBeenCalled()
})

it('does not read measurements of an unrelated sensor or expose internal errors', async () => {
	const client = await connect()
	db.findPublicSensor.mockResolvedValueOnce(undefined)
	const result = await client.callTool({
		name: 'get_sensor_data',
		arguments: { boxId: 'other', sensorId: 'pm' },
	})
	expect(result.isError).toBe(true)
	expect(db.readObservations).not.toHaveBeenCalled()
	db.findPublicBoxes.mockRejectedValueOnce(
		new Error('private database details'),
	)
	const failed = await client.callTool({ name: 'search_boxes', arguments: {} })
	expect(failed.isError).toBe(true)
	expect(JSON.stringify(failed)).not.toContain('private database details')
})

it('enforces explicit origin configuration, method and body limits', async () => {
	setup()
	const post = (headers: Record<string, string> = {}, body = '{}') =>
		handleMcp(
			new Request(endpoint, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json, text/event-stream',
					...headers,
				},
				body,
			}),
		)
	expect((await handleMcp(new Request(endpoint))).status).toBe(405)
	expect((await post({ Origin: 'https://other.example' })).status).toBe(403)
	expect((await post({ Origin: 'null' })).status).toBe(403)
	expect((await post({ Origin: origin }, 'x'.repeat(16_385))).status).toBe(413)
	vi.stubEnv('MCP_PUBLIC_ORIGIN', undefined)
	expect((await post()).status).toBe(404)
	vi.stubEnv('MCP_PUBLIC_ORIGIN', origin + '/not-an-origin')
	expect((await post()).status).toBe(404)
})

it('separates limited search results and exact counts', async () => {
	const client = await connect()
	db.findPublicBoxes
		.mockResolvedValueOnce([box, { ...box, id: 'other' }])
		.mockResolvedValueOnce(23)
	const page = await client.callTool({
		name: 'search_boxes',
		arguments: { limit: 1, phenomenon: 'Temperatur' },
	})
	expect(page.structuredContent).toMatchObject({
		returnedCount: 1,
		totalCount: null,
		hasMore: true,
	})
	expect(db.findPublicBoxes.mock.calls[0][1][0].sensorWikiPhenomenon).toBe(
		'temperature',
	)
	const count = await client.callTool({
		name: 'search_boxes',
		arguments: { mode: 'count' },
	})
	expect(count.structuredContent).toMatchObject({
		totalCount: 23,
		returnedCount: 0,
		boxes: [],
	})
})

it('preserves gaps, zero values and unknown sample counts on historical buckets', async () => {
	const client = await connect()
	const from = '2025-01-01T00:30:00Z',
		to = '2025-01-01T03:00:00Z'
	const row = {
		time: new Date('2025-01-01T00:00:00Z'),
		min: 0,
		max: 0,
		mean: 0,
		first: new Date(from),
		last: new Date(from),
		count: 1,
		excluded: 2,
	}
	db.readObservations.mockResolvedValueOnce([
		row,
		{
			...row,
			time: new Date('2025-01-01T02:00:00Z'),
			count: null,
			excluded: null,
			first: null,
			last: null,
		},
	])
	const result = await client.callTool({
		name: 'get_sensor_data',
		arguments: { boxId: 'box', sensorId: 'pm', from, to },
	})
	expect(result.structuredContent).toMatchObject({
		points: [
			{
				from: '2025-01-01T00:30:00.000Z',
				sampleCount: 1,
				excludedCount: 2,
				mean: 0,
			},
			{
				from: '2025-01-01T02:00:00.000Z',
				sampleCount: null,
				source: 'continuous_aggregate',
			},
		],
		missingBuckets: ['2025-01-01T01:00:00.000Z'],
	})
})

it('rejects reversed intervals, malformed timestamps and overly large requests', async () => {
	const client = await connect()
	const from = '2026-01-01T00:00:00Z',
		to = '2026-01-05T00:00:00Z'
	for (const args of [
		{ from: to, to: from },
		{ from: '2026-01-01' },
		{ from, to, resolution: 'raw' },
		{ from, to, resolution: '10m' },
		{ from, to: '2026-02-02T00:00:00Z' },
	]) {
		const result = await client.callTool({
			name: 'get_sensor_data',
			arguments: { boxId: 'box', sensorId: 'pm', ...args },
		})
		expect(result.isError).toBe(true)
	}
	expect(db.findPublicSensor).not.toHaveBeenCalled()
})

it('refuses to pass off a truncated raw series as complete', async () => {
	const client = await connect()
	const time = new Date()
	db.readObservations.mockResolvedValueOnce(
		Array.from({ length: 201 }, () => ({
			time,
			min: 1,
			max: 1,
			mean: 1,
			count: 1,
			excluded: 0,
			first: time,
			last: time,
		})),
	)
	const result = await client.callTool({
		name: 'get_sensor_data',
		arguments: { boxId: 'box', sensorId: 'pm', resolution: 'raw' },
	})
	expect(result.isError).toBe(true)
	expect(result.content[0]).toMatchObject({
		text: expect.stringContaining('200 points'),
	})
})

it('bounds concurrent work and forwards cancellation to queries', async () => {
	const client = await connect()
	const abort = new AbortController()
	const signals: AbortSignal[] = []
	db.getStatistics.mockImplementation(async (_human, signal) => {
		signals.push(signal)
		return new Promise((_resolve, reject) =>
			signal.addEventListener('abort', () => reject(new Error('aborted')), {
				once: true,
			}),
		)
	})
	const call = { name: 'get_platform_stats', arguments: {} }
	const pending = Promise.allSettled(
		Array.from({ length: 4 }, () =>
			client.callTool(call, { signal: abort.signal }),
		),
	)
	await vi.waitFor(() => expect(signals).toHaveLength(4))
	expect((await client.callTool(call)).isError).toBe(true)
	abort.abort()
	await pending
	await vi.waitFor(() => expect(signals.every((s) => s.aborted)).toBe(true))
})

it('limits requests per trusted proxy address and returns a retry delay', async () => {
	setup()
	vi.stubEnv('MCP_TRUST_PROXY', 'true')
	const post = (address: string) =>
		handleMcp(
			new Request(endpoint, {
				method: 'POST',
				headers: {
					'X-Real-IP': address,
					'Content-Type': 'application/json',
					Accept: 'application/json, text/event-stream',
				},
				body: '{}',
			}),
		)
	for (let i = 0; i < 60; i++) await post('192.0.2.1')
	const limited = await post('192.0.2.1')
	expect(limited.status).toBe(429)
	expect(limited.headers.has('Retry-After')).toBe(true)
	expect((await post('192.0.2.2')).status).not.toBe(429)
})

it('separates matching sensor previews from full sensor pages', async () => {
	const client = await connect()
	const sensors = Array.from({ length: 21 }, (_, i) => ({
		...sensor,
		id: 's' + i,
	}))
	db.findPublicBoxes
		.mockResolvedValueOnce([{ ...box, sensors }])
		.mockResolvedValueOnce([{ ...box, sensors }])
		.mockResolvedValueOnce([{ ...box, sensors: sensors.slice(20) }])
	const search = await client.callTool({
		name: 'search_boxes',
		arguments: { phenomenon: 'pm25' },
	})
	expect(search.structuredContent).toMatchObject({
		boxes: [
			{ hasMoreSensors: true, sensors: expect.objectContaining({ length: 5 }) },
		],
	})
	const page = await client.callTool({
		name: 'get_box_info',
		arguments: { boxId: 'box' },
	})
	expect(page.structuredContent).toMatchObject({
		box: {
			hasMoreSensors: true,
			nextSensorOffset: 20,
			sensors: expect.objectContaining({ length: 20 }),
		},
	})
	const end = await client.callTool({
		name: 'get_box_info',
		arguments: { boxId: 'box', sensorOffset: 20 },
	})
	expect(end.structuredContent).toMatchObject({
		box: {
			hasMoreSensors: false,
			nextSensorOffset: null,
			sensors: [{ sensorId: 's20' }],
		},
	})
	expect(db.findPublicBoxes.mock.calls[2][3]).toMatchObject({
		sensorOffset: 20,
	})
})

it('returns individual raw values with their observation times', async () => {
	const client = await connect()
	const time = new Date('2026-01-01T01:00:00.000Z')
	db.readObservations.mockResolvedValueOnce([
		{
			time,
			mean: 0,
			min: 0,
			max: 0,
			first: time,
			last: time,
			count: 1,
			excluded: 0,
		},
	])
	const result = await client.callTool({
		name: 'get_sensor_data',
		arguments: {
			boxId: 'box',
			sensorId: 'pm',
			resolution: 'raw',
			from: time.toISOString(),
			to: '2026-01-01T02:00:00Z',
		},
	})
	expect(result.structuredContent).toMatchObject({
		points: [
			{ observedAt: time.toISOString(), value: 0, source: 'measurement' },
		],
		missingBuckets: null,
	})
})
