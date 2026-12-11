import { getPublicUrl } from '~/lib/public-url'

describe('getPublicUrl', () => {
	afterEach(() => {
		vi.unstubAllEnvs()
	})

	it('uses https and the configured host when OSEM_DOMAIN is set', () => {
		vi.stubEnv('OSEM_DOMAIN', 'opensensemap.org')
		// A TLS-terminating proxy hands the app an http request URL.
		const request = new Request('http://opensensemap.org/settings/profile')

		expect(getPublicUrl('/profile/jane', request)).toBe(
			'https://opensensemap.org/profile/jane',
		)
	})

	it('falls back to the request URL when OSEM_DOMAIN is not set', () => {
		vi.stubEnv('OSEM_DOMAIN', '')
		const request = new Request('http://localhost:3000/settings/profile')

		expect(getPublicUrl('/profile/jane', request)).toBe(
			'http://localhost:3000/profile/jane',
		)
	})
})
