// @vitest-environment jsdom
import { act, render, fireEvent, screen } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { onTestFinished, expect, it, vi } from 'vite-plus/test'
import {
	InterpolationControl,
	InterpolationLayer,
	type Interpolation,
} from '~/components/map/interpolation'

vi.mock('react-i18next', () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
vi.mock('react-map-gl/maplibre', () => ({
	useMap: () => ({
		osem: {
			getBounds: () => ({
				getWest: () => 7,
				getEast: () => 8,
				getSouth: () => 51,
				getNorth: () => 52,
			}),
		},
	}),
	Source: ({ children, data }: { children: ReactNode; data: unknown }) => (
		<div data-testid="source" data-json={JSON.stringify(data)}>
			{children}
		</div>
	),
	Layer: ({ filter }: { filter: string[] }) => (
		<div data-testid="fill">{filter.join(' ')}</div>
	),
}))

function MapControls() {
	const [result, setResult] = useState<Interpolation | null>(null)
	return (
		<>
			<InterpolationControl result={result} onChange={setResult} />
			{result && <InterpolationLayer result={result} beforeId="devices" />}
		</>
	)
}

function click(name: string) {
	fireEvent.click(screen.getByRole('button', { name }))
}

it('requests the viewport once, hides empty cells and plays the series locally', async () => {
	const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
		Response.json({
			code: 'Ok',
			data: {
				timesteps: [
					'2026-02-01T10:00:00Z',
					'2026-02-01T11:00:00Z',
					'2026-02-01T12:00:00Z',
				],
				sensorCounts: [3, 0, 4],
				breaks: [0, 20],
				unit: '°C',
				featureCollection: {
					type: 'FeatureCollection',
					features: [
						{
							type: 'Feature',
							geometry: {
								type: 'Polygon',
								coordinates: [
									[
										[7, 51],
										[8, 51],
										[7, 52],
										[7, 51],
									],
								],
							},
							properties: { idwValues: [0, null, 15] },
						},
					],
				},
			},
		}),
	)
	vi.stubGlobal('fetch', fetch)
	onTestFinished(() => {
		vi.unstubAllGlobals()
	})
	render(<MapControls />)
	click('idw_title')
	click('idw_calculate')
	const fill = await screen.findByTestId('fill')
	expect(fill.textContent).toBe('has step2')
	const path = fetch.mock.calls[0][0]
	if (typeof path !== 'string') throw new Error('Expected request URL')
	const url = new URL(path, 'http://localhost')
	expect(url.pathname).toBe('/api/statistics/idw')
	expect(url.searchParams.get('bbox')).toBe('7,51,8,52')
	expect(url.searchParams.get('exposure')).toBe('outdoor')
	expect(screen.getByTestId('source').dataset.json).toContain(
		'"properties":{"step0":0,"step2":15}',
	)
	vi.useFakeTimers()
	onTestFinished(() => {
		vi.useRealTimers()
	})
	click('idw_play')
	await act(async () => {
		vi.advanceTimersByTime(1200)
	})
	expect(fill.textContent).toBe('has step0')
	await act(async () => {
		vi.advanceTimersByTime(1200)
	})
	expect(screen.getByRole('status').textContent).toBe('idw_sparse')
	click('idw_pause')
	expect(fetch).toHaveBeenCalledTimes(1)
	click('idw_close')
	expect(screen.queryByTestId('fill')).toBeNull()
})

it('reports missing measurements and cancels an outstanding request on close', async () => {
	const fetch = vi
		.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(Response.json({}, { status: 404 }))
		.mockReturnValueOnce(new Promise(() => {}))
	vi.stubGlobal('fetch', fetch)
	onTestFinished(() => {
		vi.unstubAllGlobals()
	})
	render(<MapControls />)
	click('idw_title')
	click('idw_calculate')
	expect((await screen.findByRole('alert')).textContent).toBe('idw_no_data')
	click('idw_calculate')
	click('idw_close')
	expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
})
