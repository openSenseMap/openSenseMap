import {
	type ZodOpenApiObject,
	type ZodOpenApiPathItemObject,
	type ZodOpenApiPathsObject,
} from 'zod-openapi'
import { apiDescription } from './openapi/description'
import { generateIntegrationApiSpec } from './openapi/integrations'

const DEV_SERVER = {
	url: 'http://localhost:3000',
	description: 'Development server',
}

const convertFilePathToApiPath = (filePath: string) => {
	// Extract filename and remove extension
	// /app/routes/api.users.$id.tsx -> api.users.$id
	const fileName =
		filePath
			.split('/')
			.pop()
			?.replace(/\.(tsx|ts|jsx|js)$/, '') || ''

	// Handle root routes
	if (fileName === 'root' || fileName === 'home' || fileName === 'index') {
		return '/'
	}

	// Convert dots to slashes (path separator convention)
	// api.users.$id -> api/users/$id
	let path = fileName.replace(/\./g, '/')

	// Convert $param to {param} for OpenAPI
	// api/users/$id -> api/users/{id}
	path = path.replace(/\$(\w+)/g, '{$1}')

	// Add leading slash
	return `/${path}`
}

export const generateOpenApiPathsSpec = (): ZodOpenApiPathsObject => {
	const routes = {
		...import.meta.glob<{
			openapi?: ZodOpenApiPathItemObject
			[key: string]: any
		}>('/app/routes/api.ts', { eager: true }),
		...import.meta.glob<{
			openapi?: ZodOpenApiPathItemObject
			[key: string]: any
		}>('/app/routes/api.*.ts', { eager: true }),
	}

	const paths: ZodOpenApiPathsObject = {}

	for (const [filePath, module] of Object.entries(routes)) {
		if (!module.openapi) continue

		const apiPath = convertFilePathToApiPath(filePath)

		// Merge methods into path
		paths[apiPath] = {
			...paths[apiPath],
			...module.openapi,
		}
	}

	return paths
}

export const generateOpenApiServerSpec = (): {
	url: string
	description: string
}[] => {
	return [
		...(process.env.NODE_ENV !== 'production' ? [DEV_SERVER] : []),
		{
			url: process.env.OSEM_API_URL,
			description: 'Production server',
		},
	]
}

export const generateRestApiSpec = (): ZodOpenApiObject => ({
	openapi: '3.1.0',
	info: {
		title: 'openSenseMap API',
		version: '1.0.0',
		description: apiDescription,
		license: {
			name: 'Public Domain Dedication and License 1.0',
			url: 'https://opendatacommons.org/licenses/pddl/summary/',
		},
	},
	servers: generateOpenApiServerSpec(),
	components: {
		securitySchemes: {
			bearerAuth: {
				type: 'http',
				scheme: 'bearer',
				bearerFormat: 'JWT',
				description:
					'Paste the access token returned by POST /api/users/sign-in. Swagger adds the Bearer prefix.',
			},
			deviceApiKey: {
				type: 'apiKey',
				in: 'header',
				name: 'Authorization',
				description:
					'For measurement uploads to devices with authentication enabled. Paste the raw device key from the device security settings.',
			},
		},
	},
	paths: generateOpenApiPathsSpec(),
})

export { generateIntegrationApiSpec }
