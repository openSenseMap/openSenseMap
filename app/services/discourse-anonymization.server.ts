import { captureMessage } from '@sentry/react-router'
import { z } from 'zod'
import { getErrorLogAttributes, logServerWarning } from '~/lib/sentry.server'

const forumUser = z.object({
	user: z.object({
		id: z.number().int().positive(),
		admin: z.boolean().optional(),
		moderator: z.boolean().optional(),
	}),
})
const success = z.object({ success: z.literal('OK') })

function getDiscourseApiConfig() {
	const forum = URL.parse(process.env.DISCOURSE_URL)
	const key = process.env.DISCOURSE_API_KEY?.trim()
	const username = process.env.DISCOURSE_API_USERNAME?.trim()
	if (!forum || !key || !username) return null
	if (forum.username || forum.password || forum.search || forum.hash)
		return null
	const localHttp =
		forum.protocol === 'http:' &&
		['localhost', '127.0.0.1', '[::1]'].includes(forum.hostname)
	if (forum.protocol !== 'https:' && !localHttp) return null

	return {
		base: forum.href.replace(/\/+$/, ''),
		headers: {
			Accept: 'application/json',
			'Api-Key': key,
			'Api-Username': username,
		},
	}
}

export function isDiscourseAnonymizationEnabled() {
	return getDiscourseApiConfig() !== null
}

/** Best-effort cleanup after the local deletion has committed. */
export async function anonymizeDiscourseUser(userId: string) {
	if (!process.env.DISCOURSE_API_KEY && !process.env.DISCOURSE_API_USERNAME)
		return

	let step = 'configuration'
	let forumId: number | undefined
	try {
		const config = getDiscourseApiConfig()
		if (!config) throw new Error('Invalid Discourse API configuration')
		const { base, headers } = config

		// Cap the total delay across all three requests. Never forward the key on a redirect.
		const options = {
			headers,
			redirect: 'error',
			signal: AbortSignal.timeout(5000),
		} satisfies RequestInit

		step = 'lookup'
		const lookup = await fetch(
			`${base}/users/by-external/${encodeURIComponent(userId)}.json`,
			options,
		)
		// No SSO link. Never fall back to matching a potentially reused email.
		if (lookup.status === 404) return
		if (!lookup.ok) throw lookup
		const { user } = forumUser.parse(await lookup.json())
		forumId = user.id
		if (user.admin || user.moderator) {
			step = 'staff'
			throw new Error('Discourse staff account requires manual review')
		}

		for (const [action, method] of [
			['log_out', 'POST'],
			['anonymize', 'PUT'],
		] as const) {
			step = action
			const response = await fetch(`${base}/admin/users/${forumId}/${action}`, {
				...options,
				method,
			})
			if (!response.ok) throw response
			success.parse(await response.json())
		}
	} catch (error) {
		// Only report identifiers needed for manual follow-up, never the API payload.
		const message =
			'Discourse anonymisation requires manual review after account deletion'
		const details = {
			'user.id': userId,
			'discourse.step': step,
			...(forumId && { 'discourse.user_id': forumId }),
		}
		logServerWarning(message, error, details)
		if (process.env.SENTRY_DSN) {
			captureMessage(message, {
				level: 'warning',
				extra: { ...details, ...getErrorLogAttributes(error) },
			})
		} else {
			console.warn(message, details, getErrorLogAttributes(error))
		}
	}
}
