import { type ZodOpenApiPathItemObject } from 'zod-openapi'
import { type Route } from './+types/api.statistics.idw'
import { getIdwRows } from '~/db/models/measurement.statistics.server'
import { idwQuery, parseIdwQuery } from '~/lib/api-schemas/statistics'
import { idwResponse, statisticsErrors } from '~/lib/openapi/schemas/statistics'
import {
	jsonResponse,
	notFoundResponse,
	NotFoundErrorSchema,
} from '~/lib/openapi/errors'
import { StandardResponse } from '~/lib/responses'
import { planGrid } from '~/services/idw-grid.server'
import { interpolate } from '~/services/idw-service.server'
import { statisticsError } from '~/services/statistics-response.server'

export const openapi: ZodOpenApiPathItemObject = {
	get: {
		tags: ['Statistics'],
		summary: 'Interpolate sensor measurements using inverse distance weighting',
		description:
			'Average readings per sensor, position and time step, then combine co-located sensors and weight sites by great-circle distance. Only complete cells inside the bbox are returned. Use cellWidth=1 for a city. Maximum 7 days, 2,500 cells, 20,000 groups and 1,000,000 cell/group combinations. Dates also accept fromDate and toDate.',
		requestParams: { query: idwQuery },
		responses: {
			200: jsonResponse(
				'Polygon grid with a time series for each cell.',
				idwResponse,
			),
			404: notFoundResponse(NotFoundErrorSchema, 'No eligible measurements.'),
			...statisticsErrors,
		},
	},
}

export async function loader({ request }: Route.LoaderArgs) {
	try {
		const query = parseIdwQuery(new URL(request.url))
		const grid = planGrid(query)
		const rows = await getIdwRows(query, request.signal)
		const data = await interpolate(query, grid, rows, request.signal)
		return StandardResponse.ok({ code: 'Ok', data })
	} catch (error) {
		return statisticsError(error, request)
	}
}
