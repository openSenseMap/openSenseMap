import { z } from 'zod'
import { type ZodOpenApiPathItemObject } from 'zod-openapi'
import { type Route } from './+types/api.statistics.descriptive'
import { getDescriptiveRows } from '~/db/models/measurement.statistics.server'
import {
	descriptiveQuery,
	parseDescriptiveQuery,
} from '~/lib/api-schemas/statistics'
import { statisticsErrors } from '~/lib/openapi/schemas/statistics'
import { descriptiveResponse } from '~/services/descriptive-statistics.server'
import { statisticsError } from '~/services/statistics-response.server'

export const openapi: ZodOpenApiPathItemObject = {
	get: {
		tags: ['Statistics'],
		summary: 'Calculate descriptive statistics by sensor and time window',
		description:
			'Choose boxId or bbox. Mobile devices are excluded unless explicitly selected. Windows align to the Unix epoch, include their end and exclude their start. The range expands to complete windows. An aligned end stays fixed. Wide CSV includes a trailing boundary column. Variance and standard deviation are population statistics. Mode ties select the smallest value. At most 31 days, 10,080 windows, 20,000 groups and 250,000 wide CSV fields. Accepts fromDate, toDate, boxids and separator aliases.',
		requestParams: { query: descriptiveQuery },
		responses: {
			200: {
				description:
					'One row per sensor or one row per populated window in tidy CSV.',
				content: {
					'text/csv': { schema: z.string() },
					'application/json': {
						schema: z.array(
							z
								.object({ sensorId: z.string() })
								.catchall(z.union([z.number(), z.string(), z.null()])),
						),
					},
				},
			},
			...statisticsErrors,
		},
	},
}

export async function loader({ request }: Route.LoaderArgs) {
	try {
		const query = parseDescriptiveQuery(new URL(request.url))
		const rows = await getDescriptiveRows(query, request.signal)
		return descriptiveResponse(query, rows, request.signal)
	} catch (error) {
		return statisticsError(error, request)
	}
}
