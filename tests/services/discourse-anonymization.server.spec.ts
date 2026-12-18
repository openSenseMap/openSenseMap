import { captureMessage, logger } from '@sentry/react-router'
import { onTestFinished } from 'vite-plus/test'
import { deleteUserByEmail, deleteUserById } from '~/db/models/user.server'
import { deleteProfileImage } from '~/lib/s3.server'
import { anonymizeDiscourseUser } from '~/services/discourse-anonymization.server'

const deleteRow = vi.hoisted(() => vi.fn<() => Promise<{ count: number }>>())
vi.mock('~/db.server', () => ({
	drizzleClient: {
		query: {
			user: { findFirst: async () => ({ id: 'map-id' }) },
			profile: { findFirst: async () => ({ image: 'portrait' }) },
			device: { findMany: async () => [] },
		},
		delete: () => ({ where: deleteRow }),
	},
}))
vi.mock('~/lib/s3.server', () => ({
	deleteProfileImage: vi.fn<typeof deleteProfileImage>(),
}))
vi.mock('@sentry/react-router', () => ({
	captureMessage: vi.fn<typeof captureMessage>(),
	logger: { warn: vi.fn<typeof logger.warn>() },
}))

const forum = 'https://forum.example.test/community'
const lookup = () => Response.json({ user: { id: 42 } })
const success = () => Response.json({ success: 'OK' })

function setup() {
	const request = vi.fn<typeof fetch>()
	vi.stubGlobal('fetch', request)
	vi.stubEnv('DISCOURSE_URL', forum + '/')
	vi.stubEnv('DISCOURSE_API_KEY', 'test-key')
	vi.stubEnv('DISCOURSE_API_USERNAME', 'test-admin')
	vi.stubEnv('SENTRY_DSN', 'https://test@example.test/1')
	onTestFinished(() => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
		vi.clearAllMocks()
	})
	return request
}

describe('Discourse cleanup after account deletion', () => {
	it('uses the SSO ID, then logs out and anonymises the linked forum user', async () => {
		const request = setup()
		request
			.mockResolvedValueOnce(lookup())
			.mockResolvedValueOnce(success())
			.mockResolvedValueOnce(success())
		await anonymizeDiscourseUser('map/id')

		const options = {
			headers: {
				Accept: 'application/json',
				'Api-Key': 'test-key',
				'Api-Username': 'test-admin',
			},
			redirect: 'error',
			signal: expect.anything(),
		}
		expect(request.mock.calls).toEqual([
			[forum + '/users/by-external/map%2Fid.json', options],
			[forum + '/admin/users/42/log_out', { ...options, method: 'POST' }],
			[forum + '/admin/users/42/anonymize', { ...options, method: 'PUT' }],
		])
		expect(captureMessage).not.toHaveBeenCalled()
	})

	it('skips an unconfigured integration', async () => {
		const request = setup()
		vi.stubEnv('DISCOURSE_API_KEY', '')
		vi.stubEnv('DISCOURSE_API_USERNAME', '')
		await anonymizeDiscourseUser('map-id')
		expect(request).not.toHaveBeenCalled()
		expect(captureMessage).not.toHaveBeenCalled()
	})

	it.each([
		['DISCOURSE_API_USERNAME', ''],
		['DISCOURSE_URL', 'http://public.example.test'],
		['DISCOURSE_URL', 'invalid'],
	])('rejects invalid %s before sending credentials', async (key, value) => {
		const request = setup()
		vi.stubEnv(key, value)
		await anonymizeDiscourseUser('map-id')
		expect(request).not.toHaveBeenCalled()
		expect(captureMessage).toHaveBeenCalledOnce()
	})

	it('treats a missing SSO link as a successful no-op', async () => {
		const request = setup().mockResolvedValueOnce(
			new Response(null, { status: 404 }),
		)
		await anonymizeDiscourseUser('map-id')
		expect(request).toHaveBeenCalledOnce()
		expect(logger.warn).not.toHaveBeenCalled()
		expect(captureMessage).not.toHaveBeenCalled()
	})

	it.each([
		['lookup', () => [new Response(null, { status: 403 })]],
		['lookup', () => [Response.json({ user: { id: 'invalid' } })]],
		['staff', () => [Response.json({ user: { id: 42, moderator: true } })]],
		['log_out', () => [lookup(), new Response(null, { status: 404 })]],
		['anonymize', () => [lookup(), success(), Response.json({ failed: true })]],
		[
			'anonymize',
			() => [lookup(), success(), new Response(null, { status: 503 })],
		],
	] as const)('reports a problem at %s and stops', async (step, responses) => {
		const request = setup()
		const replies = responses()
		for (const reply of replies) request.mockResolvedValueOnce(reply)
		await anonymizeDiscourseUser('map-id')
		expect(request).toHaveBeenCalledTimes(replies.length)
		expect(captureMessage).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({
				extra: expect.objectContaining({
					'user.id': 'map-id',
					'discourse.step': step,
				}),
			}),
		)
	})

	it('preserves local deletion and image cleanup when Discourse times out', async () => {
		const request = setup().mockRejectedValueOnce(
			new DOMException('private data', 'TimeoutError'),
		)
		deleteRow.mockResolvedValueOnce({ count: 1 })
		await expect(deleteUserByEmail('test@example.test')).resolves.toMatchObject(
			{ count: 1 },
		)
		expect(deleteRow).toHaveBeenCalledBefore(request)
		expect(request).toHaveBeenCalledWith(
			forum + '/users/by-external/map-id.json',
			expect.anything(),
		)
		expect(deleteProfileImage).toHaveBeenCalledWith('portrait')
		expect(captureMessage).toHaveBeenCalledOnce()
		expect(JSON.stringify(vi.mocked(captureMessage).mock.calls)).not.toContain(
			'private data',
		)
	})

	it('never contacts Discourse when the local deletion fails or affects no rows', async () => {
		const request = setup()
		deleteRow
			.mockRejectedValueOnce(new Error('database unavailable'))
			.mockResolvedValueOnce({ count: 0 })
		await expect(deleteUserById('map-id')).rejects.toThrow(
			'database unavailable',
		)
		await expect(deleteUserById('map-id')).resolves.toMatchObject({ count: 0 })
		expect(request).not.toHaveBeenCalled()
		expect(deleteProfileImage).not.toHaveBeenCalled()
	})
})
