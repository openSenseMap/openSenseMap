import {
	Client,
	StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { onTestFinished } from 'vite-plus/test'
import { handleMcp } from '~/mcp/handler.server'

export const origin = 'https://map.example'
export const endpoint = new URL('/api/mcp', origin)

export async function connectClient(modern = true) {
	const client = new Client(
		{ name: 'test', version: '1' },
		{ versionNegotiation: { mode: modern ? { pin: '2026-07-28' } : 'legacy' } },
	)
	const transport = new StreamableHTTPClientTransport(endpoint, {
		fetch: async (url, init) => handleMcp(new Request(url, init)),
	})
	onTestFinished(() => client.close())
	await client.connect(transport)
	return client
}
