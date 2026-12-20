import { z } from 'zod'
import { DeviceExposureZodEnum } from '~/lib/device-enums'
import { StandardResponse } from '~/lib/responses'

const day = 86_400_000
const timestamp = z.iso.datetime({ offset: true })
const common = {
	phenomenon: z
		.string()
		.trim()
		.min(1)
		.max(256)
		.meta({ example: 'Temperatur', description: 'Exact sensor title.' }),
	exposure: z.string().optional().meta({
		description: 'Comma-separated device exposures.',
		example: 'outdoor',
	}),
	unit: z.string().trim().min(1).max(64).optional().meta({
		description:
			'Exact unit, useful when sensors with the same title report different units.',
	}),
}
const bounds = z.string().meta({
	description:
		'West,south,east,north in WGS84. Bounds must not cross the antimeridian.',
	example: '7.55,51.9,7.75,52.05',
})
export const idwQuery = z.object({
	...common,
	bbox: bounds,
	'from-date': timestamp.optional().meta({
		description: 'Exclusive start. Defaults to 48 hours before the end.',
	}),
	'to-date': timestamp
		.optional()
		.meta({ description: 'Exclusive end. Defaults to now.' }),
	gridType: z.enum(['hex', 'square', 'triangle']).default('hex'),
	cellWidth: z.coerce.number().min(0.001).default(50).meta({
		description: 'Cell side in km. Triangles split a square with this side.',
		example: 1,
	}),
	power: z.coerce.number().min(1).max(9).default(1),
	numTimeSteps: z.coerce.number().int().min(1).max(10).default(6),
	numClasses: z.coerce.number().int().min(1).max(32).default(6),
	minSensors: z.coerce.number().int().min(1).max(1000).default(1).meta({
		description:
			'Minimum distinct reporting sensors within range per cell and step.',
	}),
	maxDistance: z.coerce.number().positive().optional().meta({
		description: 'Maximum distance to a contributing observation in km.',
	}),
})

const metadataColumns = z.enum([
	'boxId',
	'boxName',
	'exposure',
	'height',
	'lat',
	'lon',
	'phenomenon',
	'sensorType',
	'unit',
])
export const descriptiveQuery = z.object({
	...common,
	bbox: bounds.optional(),
	boxId: z.string().optional().meta({
		description: 'Comma-separated box IDs. Supply either boxId or bbox.',
	}),
	'from-date': timestamp,
	'to-date': timestamp,
	operation: z.enum([
		'arithmeticMean',
		'geometricMean',
		'harmonicMean',
		'max',
		'median',
		'min',
		'mode',
		'rootMeanSquare',
		'standardDeviation',
		'sum',
		'variance',
	]),
	window: z.string().max(40).meta({
		description:
			'Duration rounded to the nearest minute. Bare numbers are milliseconds.',
		example: '1h',
	}),
	format: z.enum(['csv', 'tidy', 'json']).default('csv'),
	columns: z
		.string()
		.optional()
		.meta({
			description:
				'Extra output columns separated by commas. ' +
				metadataColumns.options.join(', '),
		}),
	delimiter: z.enum(['comma', 'semicolon']).default('comma'),
	download: z.enum(['true', 'false']).default('true'),
})

function parameters(url: URL, descriptive = false) {
	const aliases: Record<string, string> = {
		fromDate: 'from-date',
		toDate: 'to-date',
		...(descriptive
			? {
					boxid: 'boxId',
					boxids: 'boxId',
					senseboxid: 'boxId',
					senseboxids: 'boxId',
					separator: 'delimiter',
				}
			: { numberTimeSteps: 'numTimeSteps' }),
	}
	const params: Record<string, string> = Object.create(null)
	for (const [name, value] of url.searchParams) {
		const key = Object.hasOwn(aliases, name) ? aliases[name] : name
		if (key in params && params[key] !== value)
			throw StandardResponse.badRequest('Conflicting parameters for ' + key)
		params[key] = value
	}
	return params
}

function splitList(value: string) {
	return value.split(',').map((part) => part.trim())
}

function parseBounds(value: string) {
	const [west, south, east, north] = z
		.tuple([
			z.number().min(-180).max(180),
			z.number().min(-90).max(90),
			z.number().min(-180).max(180),
			z.number().min(-90).max(90),
		])
		.parse(splitList(value).map((part) => (part ? Number(part) : NaN)))
	if (west >= east || south >= north)
		throw StandardResponse.badRequest(
			'Expected a non-empty bbox in west,south,east,north order.',
		)
	return { west, south, east, north }
}

function selection(
	input: { phenomenon: string; exposure?: string; unit?: string },
	from: number,
	to: number,
	maxDays: number,
) {
	if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to)
		throw StandardResponse.badRequest('from-date must precede to-date.')
	if (to - from > day * maxDays)
		throw StandardResponse.unprocessableContent(
			'Reduce the date range to at most ' + maxDays + ' days.',
		)
	const exposure =
		input.exposure === undefined
			? undefined
			: z.array(DeviceExposureZodEnum).parse(splitList(input.exposure))
	return { phenomenon: input.phenomenon, unit: input.unit, exposure, from, to }
}

export function parseIdwQuery(url: URL) {
	const input = idwQuery.parse(parameters(url))
	const to = input['to-date'] ? Date.parse(input['to-date']) : Date.now()
	const from = input['from-date']
		? Date.parse(input['from-date'])
		: to - 2 * day
	const filter = selection(input, from, to, 7)
	if (to - from < input.numTimeSteps)
		throw StandardResponse.badRequest(
			'Provide at least one millisecond per step.',
		)
	return { ...input, ...filter, bbox: parseBounds(input.bbox) }
}

function windowMillis(value: string) {
	const match =
		/^(\d*\.?\d+)\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)?$/i.exec(
			value.trim(),
		)
	if (!match)
		throw StandardResponse.badRequest(
			'Invalid window. Use milliseconds or a duration such as 30m, 1h or 1d.',
		)
	const unit = match[2]?.toLowerCase() ?? 'ms'
	const factor = /^(ms|mill)/.test(unit)
		? 1
		: ({ s: 1000, m: 60000, h: 3600000, d: day, w: 7 * day }[unit[0]] ?? 1)
	const ms = Math.round((Number(match[1]) * factor) / 60000) * 60000
	if (ms < 60000 || ms > 31 * day)
		throw StandardResponse.badRequest(
			'Window must round to between one minute and 31 days.',
		)
	return ms
}

export function parseDescriptiveQuery(url: URL) {
	const input = descriptiveQuery.parse(parameters(url, true))
	if ((input.boxId === undefined) === (input.bbox === undefined))
		throw StandardResponse.badRequest('Specify exactly one of boxId or bbox.')
	const boxIds =
		input.boxId === undefined
			? undefined
			: z
					.array(z.string().min(1).max(128))
					.max(500)
					.parse(splitList(input.boxId))
	const columns =
		input.columns === undefined
			? []
			: z
					.array(metadataColumns)
					.max(metadataColumns.options.length)
					.parse(splitList(input.columns))
	if (new Set(columns).size !== columns.length)
		throw StandardResponse.badRequest('Duplicate columns.')
	const filter = selection(
		input,
		Date.parse(input['from-date']),
		Date.parse(input['to-date']),
		31,
	)
	const window = windowMillis(input.window)
	// Legacy exports round to UTC window boundaries and include a trailing header.
	const from = Math.floor(filter.from / window) * window
	const to = Math.ceil(filter.to / window) * window
	const windows = (to - from) / window
	if (windows > 10080)
		throw StandardResponse.unprocessableContent(
			'Too many windows. Increase the window length.',
		)
	return {
		...input,
		...filter,
		from,
		to,
		window,
		windows,
		columns,
		boxIds,
		bbox: input.bbox === undefined ? undefined : parseBounds(input.bbox),
	}
}

export type IdwQuery = ReturnType<typeof parseIdwQuery>
export type DescriptiveQuery = ReturnType<typeof parseDescriptiveQuery>
