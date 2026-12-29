import { z } from 'zod/v4'
import { type ZodOpenApiPathItemObject } from 'zod-openapi'
import { type Route } from './+types/api.users.confirm-email'
import {
	BadRequestErrorSchema,
	ForbiddenErrorSchema,
	InternalServerErrorSchema,
	badRequestResponse,
	forbiddenResponse,
	internalServerErrorResponse,
	jsonResponse,
} from '~/lib/openapi/errors'
import { StandardResponse } from '~/lib/responses'
import { confirmEmail } from '~/services/user-service.server'

const ConfirmEmailRequestSchema = z
	.object({
		token: z.string().trim().min(1).meta({
			description: 'Single-use token from the email confirmation link.',
			example: 'your-email-confirmation-token',
		}),
	})
	.meta({ id: 'ConfirmEmailRequest' })

const ConfirmEmailResponseSchema = z
	.object({
		code: z.literal('Ok'),
		message: z.literal('E-Mail successfully confirmed. Thank you'),
	})
	.meta({ id: 'ConfirmEmailResponse' })

export const openapi: ZodOpenApiPathItemObject = {
	post: {
		operationId: 'confirmEmail',
		tags: ['User Management'],
		summary: 'Confirm an email address',
		description:
			'Submit the token from the confirmation email as a form field to confirm a new account or a pending email address change. No sign-in is required. If the link has expired, sign in and request a new one with `POST /api/users/me/resend-email-confirmation`.',
		requestBody: {
			required: true,
			content: {
				'application/x-www-form-urlencoded': {
					schema: ConfirmEmailRequestSchema,
				},
				'multipart/form-data': { schema: ConfirmEmailRequestSchema },
			},
		},
		responses: {
			200: jsonResponse('Email address confirmed.', ConfirmEmailResponseSchema),
			400: badRequestResponse(
				BadRequestErrorSchema,
				'Missing or empty token, or an unreadable form body.',
			),
			403: forbiddenResponse(
				ForbiddenErrorSchema,
				'The token is invalid or expired.',
			),
			500: internalServerErrorResponse(InternalServerErrorSchema),
		},
	},
}

export const action = async ({ request }: Route.ActionArgs) => {
	let formData = new FormData()

	try {
		formData = await request.formData()
	} catch {
		// Continue so the missing-token validation below handles malformed requests.
	}

	const token = formData.get('token')?.toString().trim()

	if (!token) {
		return StandardResponse.badRequest('No email confirmation token specified.')
	}

	try {
		const result = await confirmEmail(token)

		if (result === 'success') {
			return StandardResponse.ok({
				code: 'Ok',
				message: 'E-Mail successfully confirmed. Thank you',
			})
		}

		if (result === 'expired') {
			return StandardResponse.forbidden(
				'Invalid or expired confirmation token.',
			)
		}

		return StandardResponse.forbidden('Invalid or expired confirmation token.')
	} catch {
		return StandardResponse.internalServerError()
	}
}
