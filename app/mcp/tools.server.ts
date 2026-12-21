import { McpServer, type ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { metrics } from '~/lib/metrics.server'
import {
	boxInput,
	dataInput,
	searchInput,
	ObservationError,
	MAX_BOXES,
	MAX_POINTS,
	MAX_SENSORS,
} from '~/lib/public-observations'
import {
	getBoxInfo,
	getPlatformStats,
	getSensorData,
	searchBoxes,
	type ObservationContext,
} from '~/services/public-observations.server'
import {
	exportData,
	exportInput,
	exportOutput,
} from '~/services/measurement-download.server'
import {
	archiveBox,
	archiveBoxInput,
	archiveBoxOutput,
	archiveSensor,
	archiveSensorInput,
	archiveSensorOutput,
} from '~/services/measurement-archive.server'
import { tools, archiveTools, getArchiveOrigin } from './config.server'

const timestamp = z.iso.datetime()
const count = z.int().nonnegative()
const sensor = z.strictObject({
	sensorId: z.string(),
	title: z.string(),
	unit: z.string().nullable(),
	phenomenon: z.string().nullable(),
	value: z.number().nullable(),
	observedAt: timestamp.nullable(),
	stale: z.boolean().nullable(),
})
const box = z.strictObject({
	boxId: z.string(),
	name: z.string(),
	exposure: z.string().nullable(),
	latitude: z.number(),
	longitude: z.number(),
	distanceMeters: z.number().nullable(),
	exploreUrl: z.url(),
	sensors: z.array(sensor).max(MAX_SENSORS),
	hasMoreSensors: z.boolean(),
})
const searchOutput = z.strictObject({
	asOf: timestamp,
	mode: z.enum(['list', 'count']),
	boxes: z.array(box).max(MAX_BOXES),
	returnedCount: count,
	hasMore: z.boolean().nullable(),
	totalCount: count.nullable(),
})
const dataOutput = z.strictObject({
	boxId: z.string(),
	sensorId: z.string(),
	title: z.string(),
	unit: z.string().nullable(),
	exploreUrl: z.url(),
	asOf: timestamp,
	from: timestamp,
	to: timestamp,
	resolution: dataInput.shape.resolution.unwrap(),
	truncated: z.boolean(),
	missingBuckets: z.array(timestamp).max(MAX_POINTS).nullable(),
	points: z
		.array(
			z.union([
				z.strictObject({
					observedAt: timestamp,
					value: z.number().nullable(),
					source: z.literal('measurement'),
				}),
				z.strictObject({
					from: timestamp,
					min: z.number().nullable(),
					max: z.number().nullable(),
					mean: z.number().nullable(),
					sampleCount: count.nullable(),
					excludedCount: count.nullable(),
					firstObservation: timestamp.nullable(),
					lastObservation: timestamp.nullable(),
					source: z.enum(['measurement', 'continuous_aggregate']),
				}),
			]),
		)
		.max(MAX_POINTS),
})
const annotations = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
}

let running = 0

export function createServer(origin: string, requestSignal?: AbortSignal) {
	const server = new McpServer({ name: 'openSenseMap', version: '1.0.0' })
	async function call<T extends object>(
		tool: keyof typeof tools | keyof typeof archiveTools,
		context: ServerContext,
		read: (ctx: ObservationContext) => Promise<T>,
	) {
		const stop = metrics.mcpToolDurationSeconds.startTimer({ tool })
		const failure = (text: string) => ({
			isError: true as const,
			content: [{ type: 'text' as const, text }],
		})
		if (running >= 4) {
			stop({ outcome: 'busy' })
			return failure('Too many concurrent queries. Retry later.')
		}
		const timeout = AbortSignal.timeout(tool in archiveTools ? 15_000 : 5000)
		const signal = AbortSignal.any([
			timeout,
			context.mcpReq.signal,
			...(requestSignal ? [requestSignal] : []),
		])
		running++
		try {
			signal.throwIfAborted()
			const data = await read({ origin, signal, now: new Date() })
			signal.throwIfAborted()
			const text = JSON.stringify(data)
			stop({ outcome: 'ok' })
			return {
				structuredContent: data,
				content: [{ type: 'text' as const, text }],
			}
		} catch (error) {
			stop({ outcome: signal.aborted ? 'cancelled' : 'error' })
			if (signal.aborted)
				return failure('Query cancelled or timed out. Narrow the request.')
			return failure(
				error instanceof ObservationError
					? error.message
					: 'Observation service unavailable. Retry later.',
			)
		} finally {
			running--
		}
	}

	server.registerTool(
		'search_boxes',
		{
			description: tools.search_boxes,
			annotations,
			inputSchema: searchInput,
			outputSchema: searchOutput,
		},
		(input, ctx) => call('search_boxes', ctx, (c) => searchBoxes(input, c)),
	)
	server.registerTool(
		'get_box_info',
		{
			description: tools.get_box_info,
			annotations,
			inputSchema: boxInput,
			outputSchema: z.strictObject({
				asOf: timestamp,
				box: box.extend({ nextSensorOffset: count.nullable() }),
			}),
		},
		(input, ctx) => call('get_box_info', ctx, (c) => getBoxInfo(input, c)),
	)
	server.registerTool(
		'get_sensor_data',
		{
			description: tools.get_sensor_data,
			annotations,
			inputSchema: dataInput,
			outputSchema: dataOutput,
		},
		(input, ctx) =>
			call('get_sensor_data', ctx, (c) => getSensorData(input, c)),
	)
	server.registerTool(
		'get_platform_stats',
		{
			description: tools.get_platform_stats,
			annotations,
			inputSchema: z.strictObject({}),
			outputSchema: z.strictObject({
				asOf: timestamp,
				estimatedDevices: count,
				estimatedMeasurements: count,
				measurementsLastMinute: count,
			}),
		},
		(_input, ctx) => call('get_platform_stats', ctx, getPlatformStats),
	)
	server.registerTool(
		'export_data',
		{
			description: tools.export_data,
			annotations,
			inputSchema: exportInput,
			outputSchema: exportOutput,
		},
		(input, ctx) => call('export_data', ctx, (c) => exportData(input, c)),
	)

	const archive = getArchiveOrigin()
	if (archive) {
		const external = { ...annotations, openWorldHint: true }
		server.registerTool(
			'archive_get_box_data',
			{
				description: archiveTools.archive_get_box_data,
				annotations: external,
				inputSchema: archiveBoxInput,
				outputSchema: archiveBoxOutput,
			},
			(input, ctx) =>
				call('archive_get_box_data', ctx, (c) => archiveBox(input, c, archive)),
		)
		server.registerTool(
			'archive_get_sensor_data',
			{
				description: archiveTools.archive_get_sensor_data,
				annotations: external,
				inputSchema: archiveSensorInput,
				outputSchema: archiveSensorOutput,
			},
			(input, ctx) =>
				call('archive_get_sensor_data', ctx, (c) =>
					archiveSensor(input, c, archive),
				),
		)
	}
	return server
}
