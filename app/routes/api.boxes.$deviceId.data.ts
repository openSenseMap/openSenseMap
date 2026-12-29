import { type Route } from './+types/api.boxes.$deviceId.data'
import { isValidServiceKey } from '~/db/models/integration.server'
import { StandardResponse } from '~/lib/responses'
import { postNewMeasurements } from '~/services/measurement-service.server'

import * as z from 'zod/v4'
import { type ZodOpenApiPathItemObject } from 'zod-openapi'

import {
	BadRequestErrorSchema,
	ConflictErrorSchema,
	InternalServerErrorSchema,
	NotFoundErrorSchema,
	UnauthorizedErrorSchema,
	UnprocessableContentErrorSchema,
	UnsupportedMediaTypeErrorSchema,
	badRequestResponse,
	conflictResponse,
	internalServerErrorResponse,
	notFoundResponse,
	unauthorizedResponse,
	unprocessableContentResponse,
	unsupportedMediaTypeResponse,
} from '~/lib/openapi/errors'

import { DevicePathParamsSchema } from '~/lib/openapi/schemas/common'
import { measurementUploadDescription } from '~/lib/openapi/description'
import { MeasurementLocationSchema } from '~/lib/openapi/schemas/measurement'

const PostDeviceDataQueryParamsSchema = z
	.object({
		luftdaten: z.string().optional().meta({
			description:
				'Set to `true` for Sensor.Community JSON. Omit the parameter entirely for other formats.',
		}),

		hackair: z.string().optional().meta({
			description:
				'Set to `true` for hackAIR JSON. Takes precedence over `luftdaten`. Omit the parameter entirely for other formats.',
		}),
	})
	.meta({
		id: 'PostDeviceDataQueryParams',
		description: 'Query parameters controlling legacy decoder selection.',
	})

const PostDeviceDataHeaderParamsSchema = z
	.object({
		'x-osem-device-api-key': z.string().optional().meta({
			description:
				'Alternative device key header. The server uses this only when `Authorization` is absent.',
		}),
	})
	.meta({
		id: 'PostDeviceDataHeaderParams',
		description: 'Headers accepted when posting measurements to a device.',
	})

const NumericValueSchema = z.union([z.number(), z.string()]).meta({
	description: 'Measured value as a number or numeric string.',
	example: 21.5,
})

const MeasurementJsonArrayItemSchema = z
	.object({
		sensor_id: z.string().optional().meta({
			description: 'ID of the sensor this measurement belongs to.',
			example: '5bdbe70f55d0ad001a04edc9',
		}),

		sensor: z.string().optional().meta({
			description: 'Legacy alias for `sensor_id`.',
			example: '5bdbe70f55d0ad001a04edc9',
		}),

		value: NumericValueSchema,

		createdAt: z.iso.datetime().optional().meta({
			description: 'Measurement timestamp. Defaults to current server time.',
			example: '2026-05-22T12:00:00.000Z',
		}),

		location: MeasurementLocationSchema.optional(),
	})
	.meta({
		id: 'MeasurementJsonArrayItem',
		description: 'Supply either `sensor_id` or its legacy alias `sensor`.',
		override: {
			anyOf: [{ required: ['sensor_id'] }, { required: ['sensor'] }],
		},
	})

const MeasurementJsonObjectValueSchema = z.union([
	NumericValueSchema,
	z
		.tuple([
			NumericValueSchema,
			z.iso.datetime().optional(),
			MeasurementLocationSchema.optional(),
		])
		.meta({ override: { minItems: 1, maxItems: 3, items: false } }),
])

const MeasurementJsonObjectSchema = z
	.record(z.string(), MeasurementJsonObjectValueSchema)
	.meta({
		id: 'MeasurementJsonObject',
		description:
			'JSON object notation. Object keys are sensor IDs. Values can be a measurement value or [value, createdAt?, location?].',
	})

const PostDeviceDataJsonRequestSchema = z
	.union([
		z.array(MeasurementJsonArrayItemSchema),
		MeasurementJsonObjectSchema,
		z
			.object({
				sensordatavalues: z.array(
					z.object({
						value_type: z.string(),
						value: NumericValueSchema,
					}),
				),
			})
			.meta({
				id: 'LuftdatenMeasurements',
				description: 'Requires `?luftdaten=true`.',
			}),
		z
			.object({
				reading: z.record(z.string(), NumericValueSchema),
			})
			.meta({
				id: 'HackAirMeasurements',
				description: 'Requires `?hackair=true`.',
			}),
	])
	.meta({
		id: 'PostDeviceDataJsonRequest',
		description:
			'JSON array, sensor ID map, Sensor.Community or hackAIR payload.',
	})

const PostDeviceDataSuccessResponseSchema = z
	.literal('Measurements saved in box')
	.meta({
		id: 'PostDeviceDataSuccessResponse',
		description: 'Plain text success response.',
		example: 'Measurements saved in box',
	})

const PostDeviceDataCsvRequestSchema = z.string().meta({
	id: 'PostDeviceDataCsvRequest',
	description: 'One reading per line, without a header row.',
	example: [
		'5bdbe70f55d0ad001a04edc9,21.5',
		'5bdbe70f55d0ad001a04edc8,42.1,2026-05-22T12:00:00Z,7.684,51.972,66.6',
	].join('\n'),
})

export const openapi: ZodOpenApiPathItemObject = {
	post: {
		operationId: 'postNewMeasurements',
		tags: ['Measurements'],
		summary: 'Post multiple new measurements to a device',
		description: measurementUploadDescription,
		security: [{ deviceApiKey: [] }, {}],

		requestParams: {
			path: DevicePathParamsSchema,
			query: PostDeviceDataQueryParamsSchema,
			header: PostDeviceDataHeaderParamsSchema,
		},

		requestBody: {
			required: true,
			content: {
				'application/json': {
					schema: PostDeviceDataJsonRequestSchema,
					examples: {
						array: {
							summary: 'Array of readings',
							value: [
								{ sensor_id: '5bdbe70f55d0ad001a04edc9', value: 21.5 },
								{
									sensor_id: '5bdbe70f55d0ad001a04edc8',
									value: 42.1,
									createdAt: '2026-05-22T12:00:00Z',
									location: [7.684, 51.972, 66.6],
								},
							],
						},
						object: {
							summary: 'Object keyed by sensor ID',
							value: {
								'5bdbe70f55d0ad001a04edc9': 21.5,
								'5bdbe70f55d0ad001a04edc8': [
									42.1,
									'2026-05-22T12:00:00Z',
									[7.684, 51.972, 66.6],
								],
							},
						},
						luftdaten: {
							summary: 'Sensor.Community (set luftdaten=true)',
							value: {
								sensordatavalues: [
									{ value_type: 'SDS_P1', value: '5.38' },
									{ value_type: 'SDS_P2', value: '4.98' },
								],
							},
						},
						hackair: {
							summary: 'hackAIR (set hackair=true)',
							value: {
								reading: {
									PM10_AirPollutantValue: '5.38',
									'PM2.5_AirPollutantValue': '4.98',
								},
							},
						},
					},
				},

				'text/csv': {
					schema: PostDeviceDataCsvRequestSchema,
				},

				'application/sbx-bytes': {
					schema: {
						type: 'string',
						format: 'binary',
						description:
							'16 bytes per record. A 12-byte sensor ID followed by a little-endian float32 value.',
					},
				},

				'application/sbx-bytes-ts': {
					schema: {
						type: 'string',
						format: 'binary',
						description:
							'20 bytes per record. A 12-byte sensor ID followed by a little-endian float32 value and a little-endian uint32 Unix timestamp in seconds.',
					},
				},
			},
		},

		responses: {
			201: {
				description: 'Measurements saved successfully.',
				content: {
					'text/plain': {
						schema: PostDeviceDataSuccessResponseSchema,
					},
				},
			},

			400: badRequestResponse(
				BadRequestErrorSchema,
				'Bad request. This can happen when the device id is missing or the request body is malformed.',
			),

			401: unauthorizedResponse(
				UnauthorizedErrorSchema,
				'Unauthorized. The device access token is missing or invalid.',
			),

			404: notFoundResponse(NotFoundErrorSchema, 'Device not found.'),

			409: conflictResponse(
				ConflictErrorSchema,
				'Conflict. Archived devices are read-only.',
			),

			415: unsupportedMediaTypeResponse(
				UnsupportedMediaTypeErrorSchema,
				'Unsupported media type.',
			),

			422: unprocessableContentResponse(
				UnprocessableContentErrorSchema,
				'Unprocessable content. This can happen when decoding fails, a measurement references a sensor outside the device, a timestamp is too far in the future, or location coordinates are invalid.',
			),

			500: internalServerErrorResponse(
				InternalServerErrorSchema,
				'Internal server error.',
			),
		},
	},
}

export const action = async ({
	request,
	params,
}: Route.ActionArgs): Promise<Response> => {
	try {
		const deviceId = params.deviceId
		if (deviceId === undefined)
			return StandardResponse.badRequest('Invalid device id specified')

		const searchParams = new URL(request.url).searchParams
		const luftdaten = searchParams.get('luftdaten') !== null
		const hackair = searchParams.get('hackair') !== null

		const contentType = request.headers.get('content-type') || ''
		const serviceKey = request.headers.get('x-service-key')
		const authorization =
			request.headers.get('authorization') ??
			request.headers.get('x-osem-device-api-key')

		const isTrustedService = await isValidServiceKey(serviceKey)

		let body: any
		if (contentType.includes('application/json')) {
			body = await request.json()
		} else if (contentType.includes('text/csv')) {
			body = await request.text()
		} else if (contentType.includes('application/sbx-bytes')) {
			body = await request.arrayBuffer()
		} else {
			body = await request.text()
		}

		await postNewMeasurements(deviceId, body, {
			contentType,
			luftdaten,
			hackair,
			authorization: isTrustedService ? undefined : authorization,
			isTrustedService,
		})

		return new Response('Measurements saved in box', {
			status: 201,
			headers: {
				'Content-Type': 'text/plain; charset=utf-8',
			},
		})
	} catch (err: any) {
		// Handle different error types
		if (err.name === 'UnauthorizedError')
			return StandardResponse.unauthorized(err.message)

		if (err.name === 'ModelError' && err.type === 'UnprocessableEntityError')
			return StandardResponse.unprocessableContent(err.message)

		if (err.name === 'UnsupportedMediaTypeError')
			return StandardResponse.unsupportedMediaType(err.message)

		if (err.name === 'ArchivedDeviceError')
			return StandardResponse.conflict(
				err.message || 'Archived devices are read-only',
			)

		return StandardResponse.internalServerError(
			err.message || 'An unexpected error occurred',
		)
	}
}
