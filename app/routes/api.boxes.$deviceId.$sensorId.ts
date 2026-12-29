import { type Route } from './+types/api.boxes.$deviceId.$sensorId'
import { StandardResponse } from '~/lib/responses'

import * as z from 'zod/v4'
import { type ZodOpenApiPathItemObject } from 'zod-openapi'

import {
	BadRequestErrorSchema,
	ConflictErrorSchema,
	InternalServerErrorSchema,
	MethodNotAllowedErrorSchema,
	NotFoundErrorSchema,
	UnauthorizedErrorSchema,
	UnprocessableContentErrorSchema,
	UnsupportedMediaTypeErrorSchema,
	badRequestResponse,
	conflictResponse,
	internalServerErrorResponse,
	methodNotAllowedResponse,
	notFoundResponse,
	unauthorizedResponse,
	unprocessableContentResponse,
	unsupportedMediaTypeResponse,
} from '~/lib/openapi/errors'

import {
	DeviceSensorPathParamsSchema,
	IsoDateTimeSchema,
} from '~/lib/openapi/schemas/common'

import { parsePathParams } from '~/lib/request-parsing'
import { isValidServiceKey } from '~/db/models/integration.server'
import { postSingleMeasurement } from '~/services/measurement-service.server'
import { MeasurementLocationSchema } from '~/lib/openapi/schemas/measurement'
import { createMeasurementTiming } from '~/lib/measurement-timing.server'

const PostSensorMeasurementRequestSchema = z
	.object({
		value: z
			.union([
				z.number(),
				z.string().trim().min(1).transform(Number).pipe(z.number()),
			])
			.meta({
				description: 'Measured value as a number or numeric string.',
				example: 21.5,
			}),

		createdAt: IsoDateTimeSchema.optional().meta({
			description:
				'UTC timestamp in RFC 3339 format. Defaults to server time. Include the timestamp when sending a location to record when the reading was taken.',
			example: '2026-05-22T12:00:00.000Z',
		}),

		location: MeasurementLocationSchema.optional(),
	})
	.meta({
		id: 'PostSensorMeasurementRequest',
		description: 'Payload for posting one measurement to one sensor.',
	})

const PostSensorMeasurementSuccessResponseSchema = z.string().meta({
	id: 'PostSensorMeasurementSuccessResponse',
	description:
		'Plain text success response returned after the measurement was saved.',
	example: 'Measurement saved in box',
})

export const openapi: ZodOpenApiPathItemObject = {
	post: {
		operationId: 'postNewMeasurement',
		tags: ['Measurements'],
		summary: 'Post new measurement',
		description:
			'Send one value to a sensor that belongs to the device. If device authentication is enabled, send the raw device key in `Authorization`. Omit `createdAt` to use server time. The server rejects timestamps more than 30 seconds in the future. Location arrays use `[longitude, latitude, height?]` with height in meters above sea level. To upload several readings, use `POST /api/boxes/{deviceId}/data`.',
		security: [{ deviceApiKey: [] }, {}],

		requestParams: {
			path: DeviceSensorPathParamsSchema,
		},

		requestBody: {
			required: true,
			content: {
				'application/json': {
					schema: PostSensorMeasurementRequestSchema,
					examples: {
						current: { summary: 'Use server time', value: { value: 21.5 } },
						located: {
							summary: 'Reading with time and location',
							value: {
								value: 21.5,
								createdAt: '2026-05-22T12:00:00Z',
								location: [7.684, 51.972, 66.6],
							},
						},
					},
				},
			},
		},

		responses: {
			201: {
				description: 'Measurement saved successfully.',
				content: {
					'text/plain': {
						schema: PostSensorMeasurementSuccessResponseSchema,
					},
				},
			},

			400: badRequestResponse(
				BadRequestErrorSchema,
				'Bad request. This can happen when the device id, sensor id, or request body is invalid.',
			),

			401: unauthorizedResponse(
				UnauthorizedErrorSchema,
				'Unauthorized. The device access token is missing or invalid.',
			),

			404: notFoundResponse(NotFoundErrorSchema, 'Device or sensor not found.'),

			405: methodNotAllowedResponse(
				MethodNotAllowedErrorSchema,
				'Method not allowed.',
			),

			409: conflictResponse(
				ConflictErrorSchema,
				'Conflict. Archived devices are read-only.',
			),

			415: unsupportedMediaTypeResponse(
				UnsupportedMediaTypeErrorSchema,
				'Unsupported media type. Use application/json.',
			),

			422: unprocessableContentResponse(
				UnprocessableContentErrorSchema,
				'Unprocessable content. This can happen when the measurement references an invalid sensor, the timestamp is too far in the future, or location coordinates are invalid.',
			),

			500: internalServerErrorResponse(
				InternalServerErrorSchema,
				'Internal server error.',
			),
		},
	},
}

const parsePostSensorMeasurementBody = async (
	request: Request,
): Promise<z.output<typeof PostSensorMeasurementRequestSchema> | Response> => {
	const contentType = request.headers.get('content-type')?.toLowerCase() ?? ''

	if (!contentType.includes('application/json')) {
		return StandardResponse.unsupportedMediaType(
			'Unsupported content-type. Try application/json',
		)
	}

	let body: unknown

	try {
		body = await request.json()
	} catch {
		return StandardResponse.badRequest('Invalid JSON request body')
	}

	const parsed = PostSensorMeasurementRequestSchema.safeParse(body)

	if (!parsed.success) {
		const hasOnlyLocationIssues = parsed.error.issues.every(
			(issue) => issue.path[0] === 'location',
		)

		if (hasOnlyLocationIssues) {
			return StandardResponse.unprocessableContent(
				'Invalid location coordinates',
			)
		}

		return StandardResponse.badRequest(
			parsed.error.issues[0]?.message ?? 'Invalid measurement request body',
		)
	}

	return parsed.data
}

export const action = async ({
	request,
	params,
}: Route.ActionArgs): Promise<Response> => {
	const timing = createMeasurementTiming('singleMeasurementWrite', {
		method: request.method,
	})

	try {
		if (request.method !== 'POST') {
			timing?.finish({ status: 405 })
			return StandardResponse.methodNotAllowed('Endpoint only supports POST')
		}

		const parsedParams = parsePathParams(params, DeviceSensorPathParamsSchema, {
			message: 'Invalid device id or sensor id specified',
		})

		if (parsedParams instanceof Response) {
			timing?.finish({ status: parsedParams.status })
			return parsedParams
		}
		timing?.mark('parsePathParams', {
			deviceId: parsedParams.deviceId,
			sensorId: parsedParams.sensorId,
		})

		const parsedBody = await parsePostSensorMeasurementBody(request)

		if (parsedBody instanceof Response) {
			timing?.finish({ status: parsedBody.status })
			return parsedBody
		}
		timing?.mark('parseBody')

		const authorization = request.headers.get('authorization')
		const serviceKey = request.headers.get('x-service-key')
		const isTrustedService = await isValidServiceKey(serviceKey)
		timing?.mark('serviceKeyLookup', {
			hasAuthorization: Boolean(authorization),
			hasServiceKey: Boolean(serviceKey),
			isTrustedService,
		})

		await postSingleMeasurement(
			parsedParams.deviceId,
			parsedParams.sensorId,
			parsedBody,
			authorization,
			isTrustedService,
			timing,
		)
		timing?.mark('postSingleMeasurement')

		timing?.finish({ status: 201 })
		return new Response('Measurement saved in box', {
			status: 201,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
			},
		})
	} catch (err: any) {
		if (err.name === 'UnauthorizedError') {
			timing?.finish({ status: 401, errorName: err.name })
			return StandardResponse.unauthorized(err.message)
		}

		if (err.name === 'NotFoundError') {
			timing?.finish({ status: 404, errorName: err.name })
			return StandardResponse.notFound(err.message)
		}

		if (err.name === 'UnprocessableEntityError') {
			timing?.finish({ status: 422, errorName: err.name })
			return StandardResponse.unprocessableContent(err.message)
		}

		if (err.name === 'ModelError' && err.type === 'UnprocessableEntityError') {
			timing?.finish({ status: 422, errorName: err.name })
			return StandardResponse.unprocessableContent(err.message)
		}

		if (err.name === 'ArchivedDeviceError') {
			timing?.finish({ status: 409, errorName: err.name })
			return StandardResponse.conflict(
				err.message || 'Archived devices are read-only',
			)
		}

		timing?.finish({ status: 500, errorName: err?.name ?? 'Error' })
		return StandardResponse.internalServerError(
			err.message || 'An unexpected error occurred',
		)
	}
}
