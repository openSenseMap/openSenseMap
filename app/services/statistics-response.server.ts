import { ZodError } from 'zod'
import { StandardResponse } from '~/lib/responses'
import { logServerError } from '~/lib/sentry.server'

export function statisticsError(error: unknown, request: Request) {
	if (error instanceof Response) return error
	if (error instanceof ZodError) {
		const { path, message } = error.issues[0]
		return StandardResponse.badRequest([...path, message].join(' '))
	}
	if (request.signal.aborted) return new Response(null, { status: 499 })
	if (error instanceof Error && 'code' in error && error.code === '57014') {
		return StandardResponse.unprocessableContent(
			'Query time limit exceeded. Reduce the date range or selection.',
		)
	}
	logServerError('Failed to calculate statistics', error)
	return StandardResponse.internalServerError()
}
