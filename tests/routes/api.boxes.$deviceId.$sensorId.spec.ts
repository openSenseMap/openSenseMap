import { describe, expect, it, vi } from 'vite-plus/test'
import { action } from '~/routes/api.boxes.$deviceId.$sensorId'
import { postSingleMeasurement } from '~/services/measurement-service.server'

vi.mock('~/db/models/integration.server', () => ({
	isValidServiceKey: async () => false,
}))

vi.mock('~/routes/api.users.refresh-auth', () => ({
	RefreshAuthRequestSchema: undefined,
}))

vi.mock('~/services/measurement-service.server', () => ({
	postSingleMeasurement: vi.fn<typeof postSingleMeasurement>(),
}))

function postMeasurement(value: unknown) {
	vi.mocked(postSingleMeasurement).mockClear()
	return action({
		request: new Request('http://localhost/api/boxes/fixture/sensor', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ value }),
		}),
		params: { deviceId: 'fixture', sensorId: 'sensor' },
	} as Parameters<typeof action>[0])
}

describe('Single-sensor measurement values', () => {
	it.each([21.5, '21.5', '  +2.15e1  '])(
		'passes %j to the writer as a number',
		async (value) => {
			const response = await postMeasurement(value)

			expect(response.status).toBe(201)
			expect(vi.mocked(postSingleMeasurement).mock.calls[0]?.[2]).toEqual({
				value: 21.5,
			})
		},
	)

	it.each(['', ' ', '21.5 C', '0x10', 'NaN', 'Infinity', '1e1000', true, null])(
		'rejects %j before writing a measurement',
		async (value) => {
			const response = await postMeasurement(value)

			expect(response.status).toBe(400)
			expect(postSingleMeasurement).not.toHaveBeenCalled()
		},
	)
})
