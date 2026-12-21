import { type Route } from './+types/resources.notifications'
import { unreadCount } from '~/db/models/threshold.server'
import { getUserId } from '~/services/session-service.server'

export async function loader({ request }: Route.LoaderArgs) {
	const userId = await getUserId(request)
	return Response.json(
		{ unread: userId ? await unreadCount(userId) : 0 },
		{ headers: { 'Cache-Control': 'private, no-store' } },
	)
}
