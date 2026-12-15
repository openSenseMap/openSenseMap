// @vitest-environment node
import { createHmac } from 'node:crypto'
import { assert, onTestFinished } from 'vite-plus/test'
import { type Route } from '../../.react-router/types/app/routes/+types/logout'
import { action, loader } from '~/routes/logout'
import {
	createUserSession,
	getUser,
	getUserId,
} from '~/services/session-service.server'

vi.mock('~/db/models/user.server', () => ({
	getUserById: () => Promise.resolve(undefined),
}))

const map = 'https://map.example.org'
const forum = 'https://forum.example.org'
const providerSecret = 'test-provider-secret'
const filters = '/explore?phenomenon=PM2.5&tag=one&tag=two'

function cookies(response: Response) {
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(';')[0])
		.join('; ')
}

async function loginCookie() {
	const login = await createUserSession({
		request: new Request(map),
		userId: 'test-user',
		remember: true,
		redirectTo: '/explore',
	})
	return cookies(login)
}

async function postLogout(redirectTo = '/explore', signedIn = true) {
	const request = new Request('http://internal.test/logout', {
		method: 'POST',
		headers: { Cookie: signedIn ? await loginCookie() : '' },
		body: new URLSearchParams({ redirectTo }),
	})
	return action({ request } as Route.ActionArgs)
}

function readLogoutPayload(response: Response) {
	const url = new URL(response.headers.get('Location')!)
	expect(url.origin + url.pathname).toBe(`${forum}/session/sso_provider`)
	const sso = url.searchParams.get('sso')!
	expect(url.searchParams.get('sig')).toBe(
		createHmac('sha256', providerSecret).update(sso).digest('hex'),
	)
	return Object.fromEntries(
		new URLSearchParams(Buffer.from(sso, 'base64').toString()),
	)
}

function configureForum() {
	vi.stubEnv('OSEM_URL', 'map.example.org')
	vi.stubEnv('DISCOURSE_URL', forum)
	vi.stubEnv('DISCOURSE_PROVIDER_SECRET', providerSecret)
	onTestFinished(() => {
		vi.unstubAllEnvs()
	})
}

describe('Browser logout', () => {
	it('clears the map session before redirecting the browser to the forum', async () => {
		configureForum()
		const response = await postLogout()
		expect(response.status).toBe(302)
		expect(cookies(response)).toContain('en_session=')
		const nextRequest = new Request(map, {
			headers: { Cookie: cookies(response) },
		})
		expect(await getUserId(nextRequest)).toBeUndefined()
		const payload = readLogoutPayload(response)
		expect(payload).toEqual({
			logout: 'true',
			nonce: expect.stringMatching(/^[a-f0-9]{64}$/),
			return_sso_url: `${map}/explore`,
		})
		expect(readLogoutPayload(await postLogout()).nonce).not.toBe(payload.nonce)
	})

	it('restores filters once without sending them to Discourse', async () => {
		configureForum()
		const response = await postLogout(filters)
		const payload = readLogoutPayload(response)
		expect(payload.return_sso_url).toBe(`${map}/logout?complete`)
		expect(JSON.stringify(payload)).not.toContain('phenomenon')
		const cookie = response.headers
			.getSetCookie()
			.find((value) => value.startsWith('osem_logout_return='))
		expect(cookie).toContain('Path=/logout')
		expect(cookie).toContain('HttpOnly')
		expect(cookie).not.toContain('Domain=')
		const request = new Request(payload.return_sso_url, {
			headers: { Cookie: cookies(response) },
		})
		const complete = await loader({ request } as Route.LoaderArgs)
		expect(complete.headers.get('Location')).toBe(filters)
		expect(complete.headers.get('Set-Cookie')).toContain('Max-Age=0')
	})

	it.each([
		['DISCOURSE_PROVIDER_SECRET', ''],
		['DISCOURSE_URL', 'invalid'],
		['OSEM_URL', ''],
		['OSEM_URL', 'map.example.org@other.example.org'],
	])('keeps logout local for missing or invalid %s', async (key, value) => {
		configureForum()
		vi.stubEnv(key, value)
		const response = await postLogout(filters)
		expect(response.headers.get('Location')).toBe(filters)
		expect(response.headers.getSetCookie()).toHaveLength(1)
		expect(
			await getUserId(
				new Request(map, { headers: { Cookie: cookies(response) } }),
			),
		).toBeUndefined()
	})

	it('never signs a user-supplied return URL or redirects to it locally', async () => {
		configureForum()
		const target = '//other.example.org'
		expect(readLogoutPayload(await postLogout(target)).return_sso_url).toBe(
			`${map}/explore`,
		)
		vi.stubEnv('DISCOURSE_PROVIDER_SECRET', '')
		expect((await postLogout(target)).headers.get('Location')).toBe('/explore')
	})

	it('still logs out when filters exceed the browser cookie limit', async () => {
		configureForum()
		const response = await postLogout(`/explore?tag=${'x'.repeat(5000)}`)
		expect(readLogoutPayload(response).return_sso_url).toBe(`${map}/explore`)
		expect(response.headers.getSetCookie()).toHaveLength(1)
	})

	it('does not issue signed logout links for anonymous requests', async () => {
		configureForum()
		const response = await postLogout(filters, false)
		expect(response.headers.get('Location')).toBe(filters)
	})

	it('keeps automatic cleanup of a stale user session local', async () => {
		configureForum()
		const request = new Request(map, {
			headers: { Cookie: await loginCookie() },
		})
		const result = await getUser(request).catch((error: unknown) => error)
		assert(result instanceof Response)
		expect(result.headers.get('Location')).toBe('/explore')
	})

	it('ignores a tampered return cookie and keeps ordinary GET requests local', async () => {
		const request = new Request(`${map}/logout?complete`, {
			headers: { Cookie: 'osem_logout_return=invalid' },
		})
		expect(
			(await loader({ request } as Route.LoaderArgs)).headers.get('Location'),
		).toBe('/explore')
		const get = await loader({
			request: new Request(`${map}/logout`),
		} as Route.LoaderArgs)
		expect(get.headers.get('Location')).toBe('/explore/login')
	})
})
