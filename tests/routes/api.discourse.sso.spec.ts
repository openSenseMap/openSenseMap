// @vitest-environment node
import { createHmac } from 'node:crypto'
import { type LoaderFunctionArgs } from 'react-router'
import { assert, onTestFinished } from 'vite-plus/test'

vi.mock('~/services/session-service.server', () => ({
	getUser: () =>
		Promise.resolve({
			id: 'test-user',
			email: 'test@example.org',
			name: 'Test',
			emailIsConfirmed: true,
		}),
}))

it('still signs Discourse login with the connect secret when forum logout is enabled', async () => {
	const secret = 'test-connect-secret'
	vi.stubEnv('DISCOURSE_CONNECT_SECRET', secret)
	vi.stubEnv('DISCOURSE_PROVIDER_SECRET', 'different-provider-secret')
	onTestFinished(() => {
		vi.unstubAllEnvs()
	})
	const { loader } = await import('~/routes/api.discourse.sso')
	const sign = (value: string) =>
		createHmac('sha256', secret).update(value).digest('hex')
	const params = new URLSearchParams({
		nonce: 'login-nonce',
		return_sso_url: 'https://forum.example.org/session/sso_login',
	})
	const sso = Buffer.from(params.toString()).toString('base64')
	const query = new URLSearchParams({ sso, sig: sign(sso) })
	const request = new Request(
		`https://map.example.org/api/discourse/sso?${query}`,
	)
	const response = await loader({ request } as LoaderFunctionArgs).catch(
		(error: unknown) => error,
	)
	assert(response instanceof Response)
	const url = new URL(response.headers.get('Location')!)
	expect(url.origin + url.pathname).toBe(params.get('return_sso_url'))
	const payload = url.searchParams.get('sso')!
	expect(url.searchParams.get('sig')).toBe(sign(payload))
	const fields = new URLSearchParams(Buffer.from(payload, 'base64').toString())
	expect(fields.get('nonce')).toBe('login-nonce')
	expect(fields.get('external_id')).toBe('test-user')
	expect(fields.has('logout')).toBe(false)
})
