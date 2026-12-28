import { z } from 'zod'
import { type Route } from './+types/resources.dwd.stations.$stationId'
import {
	archivePath,
	DWD_ATTRIBUTION,
	DWD_FIELDS,
	DWD_PRODUCT,
} from '~/lib/dwd'
import {
	isStale,
	latestReading,
	readCache,
	reading,
	WEEK,
} from '~/services/dwd/cache.server'

const querySchema = z.strictObject({
	field: z.enum(['TT_10', 'RF_10']),
	from: z.iso.datetime({ offset: true }).optional(),
	to: z.iso.datetime({ offset: true }).optional(),
})

export async function loader({ request, params }: Route.LoaderArgs) {
	const query = querySchema.safeParse(
		Object.fromEntries(new URL(request.url).searchParams),
	)
	if (!query.success)
		return Response.json({ error: 'invalid_dwd_query' }, { status: 400 })
	const { field, from, to } = query.data
	const now = Date.now()
	const end = to ? Date.parse(to) : now
	const start = from ? Date.parse(from) : end - WEEK
	if (!(start < end && end - start <= WEEK))
		return Response.json({ error: 'invalid_time_range' }, { status: 400 })
	const cache = await readCache().catch(() => null)
	if (!cache)
		return Response.json({ error: 'dwd_unavailable' }, { status: 503 })
	const station = cache.stations.find((s) => s.id === params.stationId)
	if (!station)
		return Response.json({ error: 'unknown_station' }, { status: 404 })
	const latest = latestReading(station, field)
	const points = station.rows
		.filter((r) => Date.parse(r.time) >= start && Date.parse(r.time) < end)
		.map((row) => reading(row, field))
		.filter((r) => r !== null)
	return Response.json(
		{
			stationId: station.id,
			field,
			...DWD_FIELDS[field],
			points,
			latestObservedAt: latest?.time ?? null,
			stale: isStale(station, latest, now),
			sourceFiles: {
				now: DWD_PRODUCT + archivePath(station.id, 'now'),
				recent: DWD_PRODUCT + archivePath(station.id, 'recent'),
			},
			attribution: DWD_ATTRIBUTION,
			updatedAt: cache.updatedAt,
		},
		{ headers: { 'Cache-Control': 'public, max-age=60' } },
	)
}
