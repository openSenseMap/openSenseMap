import { useState } from 'react'
import {
	getMcpOrigin,
	getArchiveOrigin,
	tools,
	archiveTools,
} from '~/mcp/config.server'
import SwaggerUI from 'swagger-ui-react'
import 'swagger-ui-react/swagger-ui.css'
import { createDocument } from 'zod-openapi'
import { type Route } from './+types/docs'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '~/components/ui/select'
import {
	generateIntegrationApiSpec,
	generateOpenApiPathsSpec,
	generateOpenApiServerSpec,
} from '~/lib/openapi'

export const loader = () => {
	const doc = createDocument({
		openapi: '3.1.0',
		info: {
			title: 'openSenseMap API',
			version: '1.0.0',
			license: {
				name: 'Public Domain Dedication and License 1.0.',
				identifier: 'PDDL',
				url: 'https://opendatacommons.org/licenses/pddl/summary/',
			},
		},
		servers: generateOpenApiServerSpec(),
		paths: generateOpenApiPathsSpec(),
	})

	const integration = createDocument({ ...generateIntegrationApiSpec() })

	const origin = getMcpOrigin()
	return {
		spec: doc,
		integrationSpec: integration,
		mcp: origin
			? {
					endpoint: origin + '/api/mcp',
					tools: getArchiveOrigin() ? { ...tools, ...archiveTools } : tools,
				}
			: null,
	}
}

export default function ApiDocumentation({ loaderData }: Route.ComponentProps) {
	const { spec, integrationSpec, mcp } = loaderData
	const [selected, setSelected] = useState(spec.info.title)
	const currentSpec =
		selected === integrationSpec.info.title ? integrationSpec : spec

	return (
		<main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
			<div className="flex justify-center p-3">
				<img
					src="./img/openSenseMap_API.png"
					alt="API Image"
					width={350}
					className="h-auto w-full max-w-87.5"
				/>
			</div>
			<div className="flex flex-col items-stretch justify-center gap-2 py-3 sm:flex-row sm:items-center sm:gap-4">
				<p className="shrink-0">Choose API:</p>
				<Select value={selected} onValueChange={setSelected} name="spec">
					<SelectTrigger className="w-full min-w-0 sm:w-auto sm:max-w-full [&>span]:truncate">
						<SelectValue />
					</SelectTrigger>

					<SelectContent>
						<SelectItem value={spec.info.title}>
							openSenseMap REST API
						</SelectItem>
						<SelectItem value={integrationSpec.info.title}>
							Integration Service Contract
						</SelectItem>
						{mcp && (
							<SelectItem value="mcp">Model Context Protocol (MCP)</SelectItem>
						)}
					</SelectContent>
				</Select>
			</div>
			<div className="max-w-full min-w-0 overflow-x-auto">
				{selected === 'mcp' && mcp ? (
					<section className="mx-auto max-w-3xl space-y-5 py-6">
						<h1 className="text-2xl font-semibold">Connect an MCP client</h1>
						<p>
							Add this URL as a Streamable HTTP server in your assistant. Public
							reads require no API key. Only explicitly public, unarchived
							stations appear.
						</p>
						<pre className="overflow-auto rounded-lg bg-zinc-100 p-4 text-sm dark:bg-zinc-800">
							<code>{mcp.endpoint}</code>
						</pre>
						<p>
							Try asking “Which outdoor stations within 5 km of 51.96° N, 7.63°
							E measured PM2.5 in the last hour? Show the closest station’s
							hourly readings for the past day.”
						</p>
						<p>
							For a download, ask for a CSV of those readings. The link checks
							current access and reads the latest retained data when opened.
						</p>
						{'archive_get_sensor_data' in mcp.tools && (
							<p>
								For historical data, ask for daily averages for a specific
								sensor and dates. Check which days have files. Archive links
								include the entire UTC day.
							</p>
						)}
						<h2 className="text-xl font-semibold">Read-only tools</h2>
						<dl className="space-y-4">
							{Object.entries(mcp.tools).map(([name, description]) => (
								<div key={name}>
									<dt className="font-mono font-semibold">{name}</dt>
									<dd>{description}</dd>
								</div>
							))}
						</dl>
						<a className="inline-block underline" href="/phenomenon-catalog">
							Browse phenomenon IDs and aliases
						</a>
					</section>
				) : (
					<SwaggerUI
						spec={currentSpec}
						docExpansion="list"
						defaultModelsExpandDepth={1}
						deepLinking={true}
					/>
				)}
			</div>
		</main>
	)
}
