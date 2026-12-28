import { expect, it, vi } from 'vite-plus/test'
import { loader } from '~/routes/explore.$deviceId.$sensorId.$'

const { measurements, compare } = vi.hoisted(() => ({
	measurements: vi.fn<() => { time: Date; value: number }[]>(),
	compare: vi.fn<(...args: unknown[]) => null>(() => null),
}))
vi.mock('~/components/device-detail/graph', () => ({ default: () => null }))
vi.mock('~/components/map/layers/mobile/mobile-box-view', () => ({
	default: () => null,
}))
vi.mock('~/db/models/device.server', () => ({
	getChartDevice: () => ({ id: 'box', exposure: 'outdoor' }),
}))
vi.mock('~/db/models/sensor.server', () => ({
	getSensor: (id: string) => ({ id, deviceId: 'box' }),
}))
vi.mock('~/db/models/measurement.query.server', () => ({
	getChartMeasurement: measurements,
	MAX_CHART_MEASUREMENTS_PER_SENSOR: 3600,
}))
vi.mock('~/services/dwd/comparison.server', () => ({
	getDwdComparison: compare,
}))

async function chart(search: string, second = '') {
	const data = await loader({
		request: new Request(`http://localhost/explore/box/sensor?${search}`),
		params: { deviceId: 'box', sensorId: 'sensor', '*': second },
	} as Parameters<typeof loader>[0])
	if (data instanceof Response) throw new Error('Unexpected redirect')
	return data
}

it('uses exact time picker bounds, preserves day-only links and skips DWD on two-sensor charts', async () => {
	measurements.mockReturnValue([
		{ time: new Date('2026-03-01T10:00:00Z'), value: 0 },
	])
	compare.mockClear()
	await chart(
		'date_from=2026-03-01T09:00:00Z&date_to=2026-03-01T10:30:00Z&dwd=01766',
	)
	expect(measurements).toHaveBeenLastCalledWith(
		'sensor',
		'raw',
		new Date('2026-03-01T09:00:00Z'),
		new Date('2026-03-01T10:30:00Z'),
	)
	expect(compare).toHaveBeenCalledWith(
		expect.objectContaining({ id: 'box' }),
		expect.objectContaining({ id: 'sensor' }),
		expect.any(Array),
		'raw',
		'01766',
	)
	const pair = await chart(
		'date_from=2026-03-01&date_to=2026-03-01&dwd=01766',
		'other',
	)
	expect(measurements).toHaveBeenLastCalledWith(
		'other',
		'raw',
		new Date('2026-03-01'),
		new Date('2026-03-02'),
	)
	expect(pair.sensors).toHaveLength(2)
	expect(pair.comparison).toBeNull()
	expect(compare).toHaveBeenCalledTimes(1)
})

it('compares only the 3,600 displayed measurements and skips truncated explicit selections', async () => {
	measurements.mockReturnValue(
		Array.from({ length: 3601 }, (_, i) => ({
			time: new Date(4_000_000 - i * 1000),
			value: i,
		})),
	)
	compare.mockClear()
	const limited = await chart(
		'date_from=2026-03-01&date_to=2026-03-02&dwd=01766',
	)
	expect(limited.sensors[0].data).toEqual([])
	expect(compare).not.toHaveBeenCalled()
	const latest = await chart('dwd=01766')
	expect(latest.showingLatestOnly).toBe(true)
	expect(compare.mock.calls[0][2]).toHaveLength(3600)
})
