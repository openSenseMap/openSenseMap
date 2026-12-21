import { isIP } from 'node:net'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { getMcpOrigin } from './config.server'
import { createServer } from './tools.server'

const handler = createMcpHandler(
	({ requestInfo }) => {
		const origin = getMcpOrigin()
		if (!origin) throw new Error('MCP disabled')
		return createServer(origin, requestInfo?.signal)
	},
	{ maxRequestBodySize: 16 * 1024 },
)

// Without a trusted forwarding proxy there is one shared anonymous quota.
// Cap both memory and the total work a process will accept per minute.
const clients = new Map<string, number>()
let resetAt = 0
let requests = 0

export async function handleMcp(request: Request) {
	const origin = getMcpOrigin()
	if (!origin) return new Response(null, { status: 404 })
	const supplied = request.headers.get('Origin')
	if (supplied !== null && supplied !== origin)
		return new Response(null, { status: 403 })
	if (request.method !== 'POST')
		return new Response(null, { status: 405, headers: { Allow: 'POST' } })
	const now = Date.now()
	if (now >= resetAt) {
		resetAt = now + 60_000
		clients.clear()
		requests = 0
	}
	const address =
		process.env.MCP_TRUST_PROXY === 'true'
			? request.headers.get('X-Real-IP')
			: null
	const key = address && isIP(address) ? address : 'anonymous'
	const used = clients.get(key) ?? 0
	if (used >= 60 || requests >= 600)
		return new Response(null, {
			status: 429,
			headers: { 'Retry-After': String(Math.ceil((resetAt - now) / 1000)) },
		})
	requests++
	clients.set(key, used + 1)
	return handler.fetch(request)
}
