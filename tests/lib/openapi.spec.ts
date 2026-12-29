import { describe, expect, it, vi } from 'vite-plus/test'
import { createDocument } from 'zod-openapi'
import { generateRestApiSpec } from '~/lib/openapi'
import { decodeMeasurements } from '~/services/decoding-service.server'

// Importing the API routes would otherwise provision a test mail account.
vi.mock('~/lib/mail.server', () => ({ sendMail: vi.fn<() => Promise<void>>() }))

const spec = createDocument(generateRestApiSpec())
const single = spec.paths?.['/api/boxes/{deviceId}/{sensorId}']?.post
const batch = spec.paths?.['/api/boxes/{deviceId}/data']?.post
const sensors = [
	{ id: '5bdbe70f55d0ad001a04edc9', title: 'PM10' },
	{ id: '5bdbe70f55d0ad001a04edc8', title: 'PM2.5' },
]

describe('REST API documentation', () => {
	it('separates user authorization from optional device keys', () => {
		expect(spec.components?.securitySchemes).toMatchObject({
			bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
			deviceApiKey: { type: 'apiKey', in: 'header', name: 'Authorization' },
		})
		expect(spec.paths?.['/api/users/me']?.get?.security).toEqual([
			{ bearerAuth: [] },
		])
		for (const operation of [single, batch]) {
			expect(operation?.security).toEqual([{ deviceApiKey: [] }, {}])
		}
	})

	it('documents email confirmation as a token form with no sign-in', () => {
		const confirm = spec.paths?.['/api/users/confirm-email']?.post
		expect(confirm?.security).toBeUndefined()
		const tokenForm = {
			schema: { $ref: '#/components/schemas/ConfirmEmailRequest' },
		}
		expect(confirm?.requestBody).toEqual({
			required: true,
			content: {
				'application/x-www-form-urlencoded': tokenForm,
				'multipart/form-data': tokenForm,
			},
		})
		expect(spec.components?.schemas?.ConfirmEmailRequest).toMatchObject({
			required: ['token'],
			properties: { token: { type: 'string', minLength: 1 } },
		})
		expect(Object.keys(confirm?.responses ?? {})).toEqual([
			'200',
			'400',
			'403',
			'500',
		])
	})

	it('provides stable links for both upload operations', () => {
		expect(single).toMatchObject({
			tags: ['Measurements'],
			operationId: 'postNewMeasurement',
		})
		expect(batch).toMatchObject({
			tags: ['Measurements'],
			operationId: 'postNewMeasurements',
		})
	})

	it.each([
		['array', 'application/json', [21.5, 42.1]],
		['object', 'application/json', [21.5, 42.1]],
		['luftdaten', 'luftdaten', [5.38, 4.98]],
		['hackair', 'hackair', [5.38, 4.98]],
	] as const)(
		'decodes the published %s example',
		async (name, contentType, values) => {
			const body = batch?.requestBody
			if (!body || !('content' in body)) throw new Error('Missing upload body')
			const json = body.content['application/json']
			if (!('examples' in json)) throw new Error('Missing JSON examples')
			const example = json.examples?.[name]
			if (!example || !('value' in example))
				throw new Error('Missing upload example')

			const readings = await decodeMeasurements(example.value, {
				contentType,
				sensors,
			})
			expect(readings).toMatchObject(
				sensors.map(({ id }, index) => ({
					sensor_id: id,
					value: values[index],
				})),
			)
		},
	)

	it('decodes the CSV example with and without a location', async () => {
		const csv = spec.components?.schemas?.PostDeviceDataCsvRequest
		if (typeof csv !== 'object' || !('example' in csv))
			throw new Error('Missing CSV example')
		const readings = await decodeMeasurements(csv.example, {
			contentType: 'text/csv',
			sensors,
		})
		expect(readings).toMatchObject([
			{ sensor_id: sensors[0].id, value: 21.5, location: null },
			{
				sensor_id: sensors[1].id,
				value: 42.1,
				createdAt: new Date('2026-05-22T12:00:00Z'),
				location: { lng: 7.684, lat: 51.972, height: 66.6 },
			},
		])
	})
})
