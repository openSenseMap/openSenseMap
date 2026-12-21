import { z } from 'zod'

// Explicit configuration keeps client-supplied Host headers out of response links.
function parseOrigin(value: string | undefined) {
	const parsed = z.url({ protocol: /^https?$/ }).safeParse(value)
	if (!parsed.success) return null
	const origin = new URL(parsed.data).origin
	return value === origin || value === origin + '/' ? origin : null
}

export const getMcpOrigin = () => parseOrigin(process.env.MCP_PUBLIC_ORIGIN)

export function getArchiveOrigin() {
	const origin = parseOrigin(process.env.MCP_ARCHIVE_ORIGIN)
	if (!origin) return null
	const url = new URL(origin)
	return url.protocol === 'https:' ||
		['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
		? origin
		: null
}

export const tools = {
	search_boxes:
		'Find public stations by name, exposure, tag, phenomenon or location. Use near for nearest first. Use mode=count to count distinct boxes. The freshness filter applies to the matching sensor. Shows up to five matching sensors per box. Use get_box_info for the complete sensor list.',
	get_box_info:
		'Inspect a public station and its latest sensor readings. A null value means no usable reading. By default readings older than 24 hours are stale. Pass nextSensorOffset as sensorOffset to continue.',
	get_sensor_data:
		'Read one station sensor over [from, to) in UTC. Defaults to hourly buckets for the last 24 hours. Raw requests allow 48 hours, other resolutions 31 days. Maximum 200 points. Summary covers retained raw readings. Aggregate-only buckets have unknown sample counts.',
	get_platform_stats:
		'Get platform-wide estimates of device and measurement counts and the number of measurements in the preceding minute.',
	export_data:
		'Prepare a CSV or JSON download of retained raw readings for one public sensor over [from, to). Maximum 31 days and 100,000 rows. The row count and timestamps describe current availability. The URL runs the query again when opened.',
}

export const archiveTools = {
	archive_get_box_data:
		'List historical sensor IDs and units for a public box on a completed UTC date. Use the exact same IDs on this instance and in the archive. Pass nextSensorOffset as sensorOffset to continue.',
	archive_get_sensor_data:
		'Read archived observations over [from, to) for one verified box and sensor, up to seven completed UTC days. Returns daily statistics, missing file status, and links to entire daily CSVs. Set includeReadings for up to 200 individual observations.',
}
