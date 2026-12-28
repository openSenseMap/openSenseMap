import { readCache, stationCollection } from '~/services/dwd/cache.server'

export async function loader() {
	const cache = await readCache().catch(() => null)
	if (!cache)
		return Response.json({ error: 'dwd_unavailable' }, { status: 503 })
	return Response.json(stationCollection(cache), {
		headers: { 'Cache-Control': 'public, max-age=60' },
	})
}
