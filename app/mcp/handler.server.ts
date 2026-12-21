import { checkMcpRequest } from './access.server'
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

export async function handleMcp(request: Request) {
	const access = checkMcpRequest(request, 'POST')
	return access instanceof Response ? access : handler.fetch(request)
}
