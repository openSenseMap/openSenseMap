import { useCallback, useLayoutEffect, useState } from 'react'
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
import { generateIntegrationApiSpec, generateRestApiSpec } from '~/lib/openapi'

export const loader = () => ({
	spec: createDocument(generateRestApiSpec()),
	integrationSpec: createDocument(generateIntegrationApiSpec()),
})

// Keep links from apiDoc and the previous auto-generated Swagger IDs working.
const legacyLinks = new Map([
	['#api-Measurements-postNewMeasurement', '#/Measurements/postNewMeasurement'],
	[
		'#/Measurements/post_api_boxes__deviceId___sensorId_',
		'#/Measurements/postNewMeasurement',
	],
	[
		'#api-Measurements-postNewMeasurements',
		'#/Measurements/postNewMeasurements',
	],
	[
		'#/Sensors/post_api_boxes__deviceId__data',
		'#/Measurements/postNewMeasurements',
	],
	['#api-Users-confirm_email', '#/User%20Management/confirmEmail'],
])

// Swagger tries to scroll the horizontal overflow wrapper instead of the page.
function scrollToLinkedOperation() {
	if (!window.location.hash.startsWith('#/')) return
	requestAnimationFrame(() => {
		document.querySelector('.swagger-ui .opblock.is-open')?.scrollIntoView()
	})
}

export default function ApiDocumentation({ loaderData }: Route.ComponentProps) {
	const { spec, integrationSpec } = loaderData
	const [currentSpec, setCurrentSpec] = useState(spec)

	// Swagger reads the fragment in its mount effect. Fragments never reach the loader.
	useLayoutEffect(() => {
		const target = legacyLinks.get(window.location.hash)
		if (target) window.history.replaceState(window.history.state, '', target)
	}, [])

	const handleSpecSelect = useCallback(
		(value: string): void => {
			if (value === spec.info.title) setCurrentSpec(spec)
			if (value === integrationSpec.info.title) setCurrentSpec(integrationSpec)
		},
		[setCurrentSpec, spec, integrationSpec],
	)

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
				<Select
					value={currentSpec.info.title}
					onValueChange={handleSpecSelect}
					name="spec"
				>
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
					</SelectContent>
				</Select>
			</div>
			<div className="max-w-full min-w-0 overflow-x-auto">
				<SwaggerUI
					spec={currentSpec}
					onComplete={scrollToLinkedOperation}
					docExpansion="list"
					defaultModelsExpandDepth={1}
					deepLinking={true}
				/>
			</div>
		</main>
	)
}
