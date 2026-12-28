import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import {
	createMemoryRouter,
	RouterProvider,
	useSearchParams,
} from 'react-router'
import { expect, it, vi } from 'vite-plus/test'
import dwd from '../../public/locales/en/dwd.json'
import graph from '../../public/locales/en/graph.json'
import Graph from '~/components/device-detail/graph'
import { TooltipProvider } from '~/components/ui/tooltip'
import { type DwdComparison } from '~/lib/dwd'
import { type MeasurementChartData } from '~/lib/measurement-chart'

vi.mock('~/components/aggregation-filter', () => ({
	AggregationFilter: () => null,
}))
vi.mock('~/components/daterange-filter', () => ({
	DateRangeFilter: () => null,
}))
vi.mock('chartjs-plugin-zoom', () => ({ default: { id: 'zoom' } }))
vi.mock('react-chartjs-2', () => ({
	Line: ({
		data,
		options,
	}: {
		data: MeasurementChartData
		options: { interaction: { mode: string } }
	}) => (
		<output data-testid="series" data-hover={options.interaction.mode}>
			{data.datasets.map((dataset) => dataset.label).join(' / ')}
		</output>
	),
}))

const stations: DwdComparison['stations'] = ['Münster', 'Berlin'].map(
	(name, index) => ({
		id: index ? '00433' : '01766',
		name,
		distanceKm: index ? 100 : 2,
		elevation: 48,
		stale: false,
		latestTime: '2026-03-29T00:00:00Z',
		quality: 2,
	}),
)
const sensors = [
	{
		id: 'sensor',
		deviceId: 'box',
		color: '#333',
		title: 'Temperature',
		unit: '°C',
		data: [
			{ time: 1000, value: 1 },
			{ time: 3000, value: 3 },
		],
	},
]

function TestChart() {
	const [params] = useSearchParams()
	const selected = stations.find((station) => station.id === params.get('dwd'))
	const comparison: DwdComparison = {
		field: 'TT_10',
		requiresConfirmation: true,
		stations,
		heightAboveGround: 1.5,
		terrainElevation: null,
		reference: selected
			? {
					id: selected.id,
					name: selected.name,
					data: [{ time: 2000, value: 2 }],
				}
			: null,
	}
	return (
		<Graph
			sensors={sensors}
			comparison={comparison}
			aggregation="raw"
			limitExceeded={false}
			showingLatestOnly={false}
		/>
	)
}

async function setup(search: string) {
	const i18n = createInstance()
	await i18n.init({ lng: 'en', resources: { en: { dwd, graph } } })
	const router = createMemoryRouter(
		[{ path: '/explore/box/sensor', Component: TestChart }],
		{ initialEntries: [`/explore/box/sensor?${search}#10/52/7`] },
	)
	render(
		<I18nextProvider i18n={i18n}>
			<TooltipProvider>
				<RouterProvider router={router} />
			</TooltipProvider>
		</I18nextProvider>,
	)
	return { user: userEvent.setup(), router }
}

it('suggests the nearest station, allows another, and restores the ordinary chart and URL on removal', async () => {
	const { user, router } = await setup('tags=test&aggregation=raw')
	await user.click(screen.getByRole('button', { name: dwd.compare }))
	const select = await screen.findByRole('combobox', { name: dwd.choose })
	expect(select).toHaveValue('01766')
	await user.selectOptions(select, '00433')
	const show = screen.getByRole('button', { name: dwd.applyComparison })
	expect(show).toBeDisabled()
	await user.click(screen.getByRole('checkbox', { name: dwd.confirmAir }))
	await user.click(show)
	expect(router.state.location.search).toBe(
		'?tags=test&aggregation=raw&dwd=00433',
	)
	expect(router.state.location.hash).toBe('#10/52/7')
	expect(await screen.findByTestId('series')).toHaveTextContent('DWD · Berlin')
	expect(screen.getByTestId('series')).toHaveAttribute('data-hover', 'nearest')
	expect(screen.queryByRole('button', { name: graph.download })).toBeNull()
	expect(screen.getByRole('link', { name: 'CC BY 4.0' })).toBeVisible()
	await user.click(screen.getByRole('button', { name: dwd.remove }))
	expect(screen.getByTestId('series')).not.toHaveTextContent('DWD')
	expect(screen.getByRole('button', { name: graph.download })).toBeVisible()
	expect(router.state.location.search).toBe('?tags=test&aggregation=raw')
})

it('requires explicit air confirmation for a shared link to a generic temperature sensor', async () => {
	const { user } = await setup('dwd=01766')
	expect(screen.getByText(dwd.confirmRequired)).toBeVisible()
	expect(await screen.findByTestId('series')).not.toHaveTextContent('Münster')
	await user.click(screen.getByRole('button', { name: dwd.compare }))
	await user.click(
		await screen.findByRole('checkbox', { name: dwd.confirmAir }),
	)
	await user.click(screen.getByRole('button', { name: dwd.applyComparison }))
	expect(screen.getByTestId('series')).toHaveTextContent('DWD · Münster')
})
