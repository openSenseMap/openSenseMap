import { type DescriptiveRow } from '~/db/models/measurement.statistics.server'
import { type DescriptiveQuery } from '~/lib/api-schemas/statistics'
import { escapeCSVValue } from '~/lib/csv'
import { StandardResponse } from '~/lib/responses'

function windowLabel(ms: number) {
	for (const [suffix, unit] of [
		['d', 86400000],
		['h', 3600000],
		['m', 60000],
	] as const) {
		if (ms % unit === 0) return ms / unit + suffix
	}
}

function* serialize(
	q: DescriptiveQuery,
	groups: Map<string, DescriptiveRow[]>,
) {
	const delimiter = q.delimiter === 'comma' ? ',' : ';'
	const csv = (fields: unknown[]) =>
		fields.map((field) => escapeCSVValue(field, delimiter)).join(delimiter) +
		'\n'
	const times = Array.from({ length: q.windows + 1 }, (_, i) =>
		new Date(q.from + i * q.window).toISOString(),
	)
	const columns = ['sensorId', ...q.columns] as const
	if (q.format === 'json') yield '['
	else if (q.format === 'tidy')
		yield csv([
			...columns,
			'time_start',
			q.operation + '_' + windowLabel(q.window),
		])
	else {
		const slug = q.phenomenon
			.replace(/([a-z])([A-Z])/g, '$1-$2')
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, '-')
			.replace(/^-|-$/g, '')
		const precision =
			q.window % 86400000 === 0 ? 10 : q.window % 3600000 === 0 ? 13 : 16
		yield csv([
			...columns,
			...times.map((iso) => slug + '_' + iso.slice(0, precision) + 'Z'),
		])
	}
	let first = true
	for (const rows of groups.values()) {
		if (q.format === 'tidy') {
			for (const row of rows)
				yield csv([
					...columns.map((key) => row[key]),
					times[row.step],
					row.value,
				])
			continue
		}
		const metadata = columns.map((key) => {
			const value = rows[0][key]
			if (
				(key === 'lat' || key === 'lon') &&
				rows.some((r) => r[key] !== value)
			)
				return null
			return value
		})
		if (q.format === 'json') {
			const record = Object.fromEntries(
				columns.map((key, i) => [key, metadata[i]]),
			)
			for (const row of rows) record[times[row.step]] = row.value
			yield (first ? '' : ',') + JSON.stringify(record)
			first = false
		} else {
			const values = Array<number | null>(times.length).fill(null)
			for (const row of rows) values[row.step] = row.value
			yield csv([...metadata, ...values])
		}
	}
	if (q.format === 'json') yield ']'
}

export function descriptiveResponse(
	q: DescriptiveQuery,
	rows: DescriptiveRow[],
	signal: AbortSignal,
) {
	const groups = new Map<string, DescriptiveRow[]>()
	for (const row of rows) {
		const group = groups.get(row.sensorId)
		if (group) group.push(row)
		else groups.set(row.sensorId, [row])
	}
	if (q.format === 'csv' && groups.size * (q.windows + 1) > 250_000)
		throw StandardResponse.unprocessableContent(
			'Too many CSV fields. Increase the window length or use tidy format.',
		)
	const json = q.format === 'json'
	const headers = new Headers({
		'Content-Type':
			(json ? 'application/json' : 'text/csv') + '; charset=utf-8',
	})
	if (q.download === 'true')
		headers.set(
			'Content-Disposition',
			`attachment; filename="opensensemap_${q.operation}_${new Date(q.from).toISOString().slice(0, 10)}.${json ? 'json' : 'csv'}"`,
		)
	const chunks = serialize(q, groups)
	const encoder = new TextEncoder()
	return new Response(
		new ReadableStream({
			pull(controller) {
				signal.throwIfAborted()
				const chunk = chunks.next()
				if (chunk.done) controller.close()
				else controller.enqueue(encoder.encode(chunk.value))
			},
			cancel() {
				chunks.return(undefined)
			},
		}),
		{ headers },
	)
}
