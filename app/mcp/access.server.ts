import { isIP } from 'node:net'
import { getMcpOrigin } from './config.server'

// Without a trusted forwarding proxy there is one shared anonymous quota.
// Cap both memory and the total work a process will accept per minute.
const clients = new Map<string, number>()
let resetAt = 0
let requests = 0

export function checkMcpRequest(request: Request, method: 'GET' | 'POST') {
	const origin = getMcpOrigin()
	if (!origin) return new Response(null, { status: 404 })
	const supplied = request.headers.get('Origin')
	if (supplied !== null && supplied !== origin)
		return new Response(null, { status: 403 })
	if (request.method !== method)
		return new Response(null, { status: 405, headers: { Allow: method } })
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
	return origin
}
