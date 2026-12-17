import { createHmac, randomBytes } from 'node:crypto'
import { createCookie } from 'react-router'

// Keep map filters out of the signed URL and off the forum's domain.
export const logoutReturnCookie = createCookie('osem_logout_return', {
	path: '/logout',
	httpOnly: true,
	sameSite: 'lax',
	secure: process.env.NODE_ENV === 'production',
	secrets: [process.env.SESSION_SECRET],
	maxAge: 120,
})

export function signDiscoursePayload(payload: string, secret: string) {
	return createHmac('sha256', secret).update(payload).digest('hex')
}

export function buildDiscourseUrl(
	url: URL,
	params: URLSearchParams,
	secret: string,
) {
	const sso = Buffer.from(params.toString()).toString('base64')
	url.searchParams.set('sso', sso)
	url.searchParams.set('sig', signDiscoursePayload(sso, secret))
	return url.toString()
}

export function getDiscourseLogoutUrl(
	returnPath: '/explore' | '/logout?complete',
) {
	const { DISCOURSE_URL, DISCOURSE_PROVIDER_SECRET, OSEM_URL } = process.env
	if (!DISCOURSE_URL || !DISCOURSE_PROVIDER_SECRET || !OSEM_URL) return null

	// Only sign a return URL for the configured host, never a request header.
	const origin = URL.parse(`https://${OSEM_URL}`)
	const forum = URL.parse(DISCOURSE_URL)
	if (!origin || origin.host !== OSEM_URL.toLowerCase()) return null
	if (!forum || forum.username || forum.password) return null
	const localHttp =
		forum.protocol === 'http:' && process.env.NODE_ENV !== 'production'
	if (forum.protocol !== 'https:' && !localHttp) return null

	const endpoint = new URL('/session/sso_provider', forum)
	const payload = new URLSearchParams({
		nonce: randomBytes(32).toString('hex'),
		logout: 'true',
		return_sso_url: new URL(returnPath, origin).href,
	})
	return buildDiscourseUrl(endpoint, payload, DISCOURSE_PROVIDER_SECRET)
}
