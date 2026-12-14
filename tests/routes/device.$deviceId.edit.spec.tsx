import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { createMemoryRouter, RouterProvider, useLoaderData } from 'react-router'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import tableTranslations from '../../public/locales/en/data-table.json'
import overviewTranslations from '../../public/locales/en/device-overview.json'
import EditDevice, {
	loader as editLoader,
} from '~/routes/device.$deviceId.edit'
import EditDeviceGeneral, {
	action as generalAction,
	loader as generalLoader,
} from '~/routes/device.$deviceId.edit.general'

const mocks = vi.hoisted(() => ({
	name: 'Old station name',
	deviceId: '0123456789abcdef01234567',
}))

vi.mock('~/components/nav-bar', () => ({ NavBar: () => null }))
vi.mock('~/db/models/integration.server', () => ({
	getIntegrations: async () => [],
}))
vi.mock('~/db/models/measurement.server', () => ({}))
vi.mock('~/db/models/user.server', () => ({}))
vi.mock('~/lib/s3.server', () => ({}))
vi.mock('~/lib/sentry.server', () => ({}))
vi.mock('~/services/session-service.server', () => ({
	getUserId: async () => 'owner',
}))
vi.mock('~/db/models/device.server', () => {
	const device = () => ({
		id: mocks.deviceId,
		name: mocks.name,
		userId: 'owner',
		exposure: 'outdoor',
		image: null,
	})
	return {
		getDevice: async () => device(),
		getDeviceWithoutSensors: async () => device(),
		getUserDeviceIdentity: async () => ({
			id: mocks.deviceId,
			name: mocks.name,
		}),
	}
})
vi.mock('~/services/device-service.server', () => ({
	updateDevice: async (
		_userId: string,
		_device: unknown,
		values: { name: string },
	) => {
		mocks.name = values.name.trim()
		return { name: mocks.name }
	},
}))

function EditLayout() {
	const loaderData = useLoaderData<typeof editLoader>()
	return (
		<EditDevice
			{...({ loaderData, params: { deviceId: mocks.deviceId } } as Parameters<
				typeof EditDevice
			>[0])}
		/>
	)
}

function GeneralSettings() {
	const loaderData = useLoaderData<typeof generalLoader>()
	return (
		<EditDeviceGeneral
			{...({ loaderData } as Parameters<typeof EditDeviceGeneral>[0])}
		/>
	)
}

afterEach(cleanup)

it('shows the saved device name in the shared settings header after autosave', async () => {
	const router = createMemoryRouter(
		[
			{
				path: '/device/:deviceId/edit',
				Component: EditLayout,
				loader: (args) => editLoader(args as Parameters<typeof editLoader>[0]),
				HydrateFallback: () => null,
				children: [
					{
						path: 'general',
						Component: GeneralSettings,
						loader: (args) =>
							generalLoader(args as Parameters<typeof generalLoader>[0]),
						action: (args) =>
							generalAction(args as Parameters<typeof generalAction>[0]),
					},
					{ path: 'sensors', element: <h3>Sensor settings</h3> },
				],
			},
		],
		{ initialEntries: [`/device/${mocks.deviceId}/edit/general`] },
	)
	const i18n = i18next.createInstance()
	await i18n.init({
		lng: 'en',
		resources: {
			en: {
				'data-table': tableTranslations,
				'device-overview': overviewTranslations,
			},
		},
	})
	render(
		<I18nextProvider i18n={i18n}>
			<RouterProvider router={router} />
		</I18nextProvider>,
	)
	const user = userEvent.setup()
	await screen.findByRole('heading', { name: 'Old station name' })
	const nameInput = screen.getByRole('textbox', { name: 'Name *' })
	await user.clear(nameInput)
	await user.type(nameInput, ' New station name ')
	expect(
		screen.getByRole('heading', { name: 'Old station name' }),
	).toBeDefined()
	await screen.findByRole(
		'heading',
		{ name: 'New station name' },
		{ timeout: 3_000 },
	)

	await user.click(
		screen.getByRole('link', { name: overviewTranslations.sidebar.sensors }),
	)
	await screen.findByRole('heading', { name: 'Sensor settings' })
	expect(
		screen.getByRole('heading', { name: 'New station name' }),
	).toBeDefined()
	await user.click(
		screen.getByRole('button', { name: tableTranslations.copy_id }),
	)
	expect(await navigator.clipboard.readText()).toBe(mocks.deviceId)
})
