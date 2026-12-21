import { type Route } from './+types/api.mcp'
import { handleMcp } from '~/mcp/handler.server'

export function action({ request }: Route.ActionArgs) {
	return handleMcp(request)
}

export function loader({ request }: Route.LoaderArgs) {
	return handleMcp(request)
}
