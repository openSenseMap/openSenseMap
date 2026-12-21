import { type Route } from './+types/api.mcp_.download'
import { ObservationError } from '~/lib/public-observations'
import { checkMcpRequest } from '~/mcp/access.server'
import {
	DownloadError,
	exportInput,
	streamDownload,
} from '~/services/measurement-download.server'

let active = 0

export const action = loader
export async function loader({ request }: Pick<Route.LoaderArgs, 'request'>) {
	const access = checkMcpRequest(request, 'GET')
	if (access instanceof Response) return access
	const params = new URL(request.url).searchParams
	const args = Object.fromEntries(params)
	const parsed = exportInput.safeParse(args)
	if (!parsed.success || Object.keys(args).length !== params.size)
		return new Response('Invalid download query.', { status: 400 })
	if (active >= 2)
		return new Response('Busy. Retry later.', {
			status: 429,
			headers: { 'Retry-After': '5' },
		})
	active++
	const release = () => {
		active--
	}
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)])
	try {
		return await streamDownload(
			parsed.data,
			{ signal, now: new Date() },
			release,
		)
	} catch (error) {
		release()
		if (error instanceof ObservationError)
			return new Response(error.message, {
				status: error instanceof DownloadError ? error.status : 400,
			})
		return new Response('Download unavailable.', {
			status: signal.aborted ? 504 : 503,
		})
	}
}
