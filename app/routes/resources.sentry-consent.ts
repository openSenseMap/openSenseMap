import { type Route } from './+types/resources.sentry-consent'
import { setSentryPerformanceConsent } from '~/services/sentry-consent.server'

export async function action({ request }: Route.ActionArgs) {
	const formData = await request.formData()
	const consent = formData.get('consent')

	if (consent !== 'granted' && consent !== 'denied') {
		return Response.json({ error: 'invalid_consent' }, { status: 400 })
	}

	return Response.json(
		{ ok: true },
		{
			headers: {
				'Set-Cookie': await setSentryPerformanceConsent(consent),
			},
		},
	)
}
