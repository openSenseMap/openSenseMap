import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { createRoutesStub } from 'react-router'
import { afterEach, beforeAll, expect, it, vi } from 'vite-plus/test'
import notifications from '../../public/locales/en/notifications.json'
import { NotificationBell } from '~/components/notification-bell'
import { ThresholdDialog } from '~/components/threshold-dialog'
import { markRead, saveRule } from '~/db/models/threshold.server'
import NotificationsPage, { action } from '~/routes/settings.notifications'
import { requireUserId } from '~/services/session-service.server'

vi.mock('~/db/models/threshold.server', () => ({
	saveRule: vi.fn<typeof saveRule>(),
	markRead: vi.fn<typeof markRead>(),
}))
vi.mock('~/services/session-service.server', () => ({
	requireUserId: vi.fn<typeof requireUserId>(),
}))
vi.mock('~/utils', () => ({
	useOptionalUser: () => ({
		email: 'me@example.invalid',
		emailIsConfirmed: true,
	}),
}))
vi.mock('~/components/ui/use-toast', () => ({ toast: vi.fn<() => void>() }))

const i18n = createInstance()
beforeAll(async () => {
	await i18n.init({ lng: 'en', resources: { en: { notifications } } })
})
afterEach(() => {
	cleanup()
	vi.resetAllMocks()
})

function submit(body: Record<string, string>) {
	const request = new Request('http://localhost/settings/notifications', {
		method: 'POST',
		body: new URLSearchParams(body),
	})
	return action({ request } as Parameters<typeof action>[0])
}

it('requires a session before processing a submission', async () => {
	vi.mocked(requireUserId).mockRejectedValueOnce(new Error('signed out'))
	await expect(submit({ intent: 'readAll' })).rejects.toThrow('signed out')
	expect(markRead).not.toHaveBeenCalled()
})

it('rejects a missing event id without reading the whole inbox', async () => {
	vi.mocked(requireUserId).mockResolvedValue('me')
	await submit({ intent: 'read' })
	expect(markRead).not.toHaveBeenCalled()
	await submit({ intent: 'read', id: 'event', userId: 'other' })
	expect(markRead).toHaveBeenCalledWith('me', 'event')
})

it('keeps invalid submissions open and closes only after the rule is saved', async () => {
	const user = userEvent.setup()
	vi.mocked(requireUserId).mockResolvedValue('me')
	vi.mocked(saveRule)
		.mockResolvedValueOnce('duplicate')
		.mockResolvedValueOnce(null)
	const Stub = createRoutesStub([
		{
			path: '/explore',
			Component: () => (
				<ThresholdDialog
					sensorId="s"
					title="Temperature"
					name="Garden"
					unit="°C"
				/>
			),
		},
		{
			path: '/settings/notifications',
			action: (args) => action(args as Parameters<typeof action>[0]),
		},
	])
	render(
		<I18nextProvider i18n={i18n}>
			<Stub initialEntries={['/explore']} />
		</I18nextProvider>,
	)
	await user.click(
		screen.getByRole('button', { name: 'Set alert for Temperature' }),
	)
	await user.selectOptions(screen.getByRole('combobox'), 'below')
	await user.type(screen.getByRole('spinbutton', { name: /Threshold/ }), '-1.5')
	await user.click(screen.getByRole('checkbox', { name: /Also email/ }))
	await user.click(screen.getByRole('button', { name: 'Save alert' }))
	expect((await screen.findByRole('alert')).textContent).toContain(
		notifications.duplicate,
	)
	expect(saveRule).toHaveBeenCalledWith(
		'me',
		{
			sensorId: 's',
			direction: 'below',
			threshold: -1.5,
			margin: 0,
			confirm: false,
			email: true,
		},
		undefined,
	)
	await user.click(screen.getByRole('button', { name: 'Save alert' }))
	await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('links the event to its sensor and marks it read independently of its rule', async () => {
	const user = userEvent.setup()
	vi.mocked(requireUserId).mockResolvedValue('me')
	const event = {
		id: 'event',
		name: 'Garden',
		deviceId: 'd',
		title: 'Temperature',
		sensorId: 's',
		time: new Date(),
		value: 31,
		threshold: 30,
		unit: '°C',
		direction: 'above',
		kind: 'triggered',
		readAt: null,
	}
	const Stub = createRoutesStub([
		{
			path: '/settings/notifications',
			Component: NotificationsPage,
			loader: () => ({ rules: [], events: [event], staleBefore: 0 }),
			action: (args) => action(args as Parameters<typeof action>[0]),
			HydrateFallback: () => null,
		},
	])
	render(
		<I18nextProvider i18n={i18n}>
			<Stub initialEntries={['/settings/notifications']} />
		</I18nextProvider>,
	)
	expect(
		(await screen.findByRole('link', { name: /Garden/ })).getAttribute('href'),
	).toBe('/explore/d/s')
	await user.click(screen.getByRole('button', { name: /Mark as read/ }))
	await waitFor(() => expect(markRead).toHaveBeenCalledWith('me', 'event'))
})

it('shows only the unread count and links to the notification center', async () => {
	const Stub = createRoutesStub([
		{ path: '/explore', Component: NotificationBell },
		{
			path: '/resources/notifications',
			loader: () => Response.json({ unread: 2 }),
		},
	])
	render(
		<I18nextProvider i18n={i18n}>
			<Stub initialEntries={['/explore']} />
		</I18nextProvider>,
	)
	const link = await screen.findByRole('link', {
		name: 'Notifications, 2 unread',
	})
	expect(link.getAttribute('href')).toBe('/settings/notifications')
	expect(link.textContent).toBe('2')
})
