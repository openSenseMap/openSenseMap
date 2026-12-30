import { z } from 'zod'
import {
	BadRequestErrorSchema,
	InternalServerErrorSchema,
	UnprocessableContentErrorSchema,
	badRequestResponse,
	internalServerErrorResponse,
	unprocessableContentResponse,
} from '../errors'

export const statisticsErrors = {
	400: badRequestResponse(
		BadRequestErrorSchema,
		'Invalid bounds, dates, selection or options.',
	),
	422: unprocessableContentResponse(
		UnprocessableContentErrorSchema,
		'Request exceeds a computation limit or cannot be evaluated.',
	),
	500: internalServerErrorResponse(InternalServerErrorSchema),
}

export const idwResponse = z
	.object({
		code: z.literal('Ok'),
		data: z.object({
			breaks: z
				.array(z.number())
				.describe('Equally spaced values between the raw minimum and maximum.'),
			timesteps: z
				.array(z.iso.datetime())
				.describe('UTC midpoints in chronological order.'),
			sensorCounts: z
				.array(z.number().int())
				.describe(
					'Distinct reporting sensors in the requested area for each time step.',
				),
			unit: z.string().nullable(),
			featureCollection: z.object({
				type: z.literal('FeatureCollection'),
				features: z.array(
					z.object({
						type: z.literal('Feature'),
						geometry: z.object({
							type: z.literal('Polygon'),
							coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))),
						}),
						properties: z.object({
							idwValues: z
								.array(z.number().nullable())
								.describe(
									'One value per time step. Null means insufficient observations.',
								),
						}),
					}),
				),
			}),
		}),
	})
	.meta({ id: 'IdwResponse' })
