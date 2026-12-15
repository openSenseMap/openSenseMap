import { timingSafeEqual } from 'node:crypto'
import { redirect, type LoaderFunctionArgs } from 'react-router'
import invariant from 'tiny-invariant'
import {
	buildDiscourseUrl,
	signDiscoursePayload,
} from '~/services/discourse-service.server'
import { getUser } from '~/services/session-service.server'

invariant(
	process.env.DISCOURSE_CONNECT_SECRET,
	'DISCOURSE_CONNECT_SECRET must be set',
)

const DISCOURSE_CONNECT_SECRET = process.env.DISCOURSE_CONNECT_SECRET

function safeEqualHex(a: string, b: string) {
	try {
		const ab = Buffer.from(a, 'hex')
		const bb = Buffer.from(b, 'hex')
		return ab.length === bb.length && timingSafeEqual(ab, bb)
	} catch {
		return false
	}
}

function decodeDiscoursePayload(sso: string) {
	const decoded = Buffer.from(sso, 'base64').toString('utf8')
	return new URLSearchParams(decoded)
}

function buildAbsoluteLoginRedirect(request: Request) {
	const url = new URL(request.url)
	const redirectTo = `${url.pathname}${url.search}`

	return `/explore/login?${new URLSearchParams({ redirectTo }).toString()}`
}

export async function loader({ request }: LoaderFunctionArgs) {
	const url = new URL(request.url)
	const sso = url.searchParams.get('sso')
	const sig = url.searchParams.get('sig')

	if (!sso || !sig) {
		throw new Response('Missing sso or sig', { status: 400 })
	}

	const expectedSig = signDiscoursePayload(sso, DISCOURSE_CONNECT_SECRET)
	if (!safeEqualHex(sig, expectedSig)) {
		throw new Response('Invalid DiscourseConnect signature', { status: 403 })
	}

	const incoming = decodeDiscoursePayload(sso)
	const nonce = incoming.get('nonce')
	const returnSsoUrl = incoming.get('return_sso_url')

	if (!nonce || !returnSsoUrl) {
		throw new Response('Missing nonce or return_sso_url', { status: 400 })
	}

	const user = await getUser(request)

	if (!user) {
		const loginRedirect = buildAbsoluteLoginRedirect(request)
		throw redirect(loginRedirect)
	}

	if (!user.email) {
		throw new Response('User has no email', { status: 400 })
	}

	const username = user.name ?? `user_${user.id}`

	const outgoing = new URLSearchParams()
	outgoing.set('nonce', nonce)
	outgoing.set('external_id', String(user.id))
	outgoing.set('email', user.email)
	outgoing.set('username', username)

	if (user.name) {
		outgoing.set('name', user.name)
	}

	if (!user.emailIsConfirmed) {
		outgoing.set('require_activation', 'true')
	}

	throw redirect(
		buildDiscourseUrl(
			new URL(returnSsoUrl),
			outgoing,
			DISCOURSE_CONNECT_SECRET,
		),
	)
}
