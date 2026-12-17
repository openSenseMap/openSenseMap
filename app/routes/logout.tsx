import { redirect } from 'react-router'
import { type Route } from './+types/logout'
import {
	getDiscourseLogoutUrl,
	logoutReturnCookie,
} from '~/services/discourse-service.server'
import { getUserId, logout } from '~/services/session-service.server'

function exploreDestination(value: unknown) {
	if (typeof value !== 'string' || !value.startsWith('/explore?')) {
		return '/explore'
	}
	const search = new URLSearchParams(value.slice('/explore?'.length))
	return search.size ? `/explore?${search}` : '/explore'
}

export async function action({ request }: Route.ActionArgs) {
	const formData = await request.formData()
	const redirectTo = exploreDestination(formData.get('redirectTo'))
	if (!(await getUserId(request))) return logout({ request, redirectTo })

	const returnCookie =
		redirectTo === '/explore'
			? null
			: await logoutReturnCookie.serialize(redirectTo)
	// Oversized filter lists must never prevent logout.
	const saveFilters = returnCookie && returnCookie.length <= 4096
	const forumUrl = getDiscourseLogoutUrl(
		saveFilters ? '/logout?complete' : '/explore',
	)
	const response = await logout({ request, redirectTo: forumUrl ?? redirectTo })
	if (forumUrl && saveFilters) {
		response.headers.append('Set-Cookie', returnCookie)
	}
	return response
}

export async function loader({ request }: Route.LoaderArgs) {
	if (!new URL(request.url).searchParams.has('complete')) {
		return redirect('/explore/login')
	}

	const destination = await logoutReturnCookie.parse(
		request.headers.get('Cookie'),
	)
	return redirect(exploreDestination(destination), {
		headers: {
			'Cache-Control': 'no-store',
			'Set-Cookie': await logoutReturnCookie.serialize('', { maxAge: 0 }),
		},
	})
}
