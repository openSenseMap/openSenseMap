import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vite-plus/test'
import en from '../../public/locales/en/dwd.json'
import { DwdLayer } from '~/components/map/dwd-layer'
import { DWD_ATTRIBUTION, type DwdCollection } from '~/lib/dwd'

const { flyTo } = vi.hoisted(() => ({ flyTo: vi.fn<() => void>() }))
vi.mock('react-map-gl/maplibre', () => ({
	useMap: () => ({
		current: {
			flyTo,
			getContainer: () => ({ clientWidth: 390, clientHeight: 844 }),
			getZoom: () => 4,
		},
	}),
}))
vi.mock('~/components/map/dwd-markers', () => ({ DwdMarkers: () => null }))
vi.mock('maplibre-gl', () => ({ LngLatBounds: class {} }))

const data: DwdCollection = {
	type: 'FeatureCollection',
	updatedAt: '2026-03-29T01:10:00.000Z',
	attribution: DWD_ATTRIBUTION,
	features: [
		{
			type: 'Feature',
			geometry: { type: 'Point', coordinates: [7.69, 52.13] },
			properties: {
				id: '01766',
				name: 'Münster/Osnabrück',
				elevation: 48,
				stale: true,
				readings: {
					TT_10: {
						time: '2026-03-29T01:00:00.000Z',
						quality: 2,
						source: 'now',
						value: 0,
						publishedAt: null,
					},
					RF_10: {
						time: '2026-03-29T00:50:00.000Z',
						quality: 1,
						source: 'now',
						value: 79.4,
						publishedAt: null,
					},
				},
			},
		},
	],
}

async function setup() {
	const i18n = createInstance()
	await i18n.init({ lng: 'en', resources: { en: { dwd: en } } })
	const load = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
	vi.stubGlobal('fetch', load)
	render(
		<I18nextProvider i18n={i18n}>
			<DwdLayer />
		</I18nextProvider>,
	)
	return {
		[Symbol.dispose]() {
			vi.unstubAllGlobals()
		},
		user: userEvent.setup(),
		load,
		toggle: screen.getByRole('button', { name: en.title }),
	}
}

it('loads on demand, flies to the station and shows independent reading times and attribution', async () => {
	using fixture = await setup()
	const { user, load, toggle } = fixture
	expect(load).not.toHaveBeenCalled()
	await user.click(toggle)
	const select = await screen.findByRole('combobox', { name: en.choose })
	expect(load).toHaveBeenCalledWith(
		'/resources/dwd/stations',
		expect.anything(),
	)
	await user.selectOptions(select, '01766')
	expect(flyTo).toHaveBeenCalledWith(
		expect.objectContaining({ center: [7.69, 52.13], offset: [0, 211] }),
	)
	expect(screen.getByText('0 °C')).toBeVisible()
	expect(screen.getByText('79.4 %')).toBeVisible()
	expect(screen.getByText(en.stale)).toBeVisible()
	expect(
		screen.getByText(/Quality level 2/).querySelector('time'),
	).toHaveAttribute('datetime', '2026-03-29T01:00:00.000Z')
	expect(
		screen.getByText(/Quality level 1/).querySelector('time'),
	).toHaveAttribute('datetime', '2026-03-29T00:50:00.000Z')
	expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toHaveAttribute(
		'href',
		DWD_ATTRIBUTION.licenseUrl,
	)
	await user.click(screen.getByRole('button', { name: en.close }))
	expect(screen.queryByText('0 °C')).toBeNull()
	await user.click(toggle)
	expect(toggle).toHaveAttribute('aria-pressed', 'false')
	expect(screen.queryByRole('combobox')).toBeNull()
})

it('isolates service failures and retries without leaving Explore', async () => {
	using fixture = await setup()
	const { user, load, toggle } = fixture
	load.mockResolvedValueOnce(new Response(null, { status: 503 }))
	await user.click(toggle)
	await user.click(await screen.findByRole('button', { name: en.retry }))
	expect(await screen.findByRole('combobox')).toBeVisible()
	expect(load).toHaveBeenCalledTimes(2)
})
