import { createMeasurementChartData } from '~/lib/measurement-chart'

const sensor = {
	title: 'Temperature',
	color: '#ff0000',
	data: [
		{
			time: '2025-01-02T10:00:00Z',
			value: '21.456789',
			min_value: 20.004,
			max_value: '22.996',
		},
	],
}

test('aggregated values are rounded to two decimals', () => {
	const { datasets } = createMeasurementChartData([sensor], true)

	expect(datasets.map((dataset) => dataset.data[0].y)).toEqual([
		23, // max: 22.996
		21.46, // avg: 21.456789
		20, // min: 20.004
	])
})

test('aggregated midpoint values round up', () => {
	const { datasets } = createMeasurementChartData(
		[
			{
				...sensor,
				data: [
					{
						time: '2025-01-02T10:00:00Z',
						value: '1.005',
						min_value: 0.995,
						max_value: '1.015',
					},
				],
			},
		],
		true,
	)

	expect(datasets.map((dataset) => dataset.data[0].y)).toEqual([
		1.02, // max: 1.015
		1.01, // avg: 1.005
		1, // min: 0.995
	])
})

test('raw values are not rounded', () => {
	const { datasets } = createMeasurementChartData([sensor], false)

	expect(datasets[0].data[0].y).toBe(21.456789)
})

test('a DWD comparison shares a scale without aligning observations by index', () => {
	const community = {
		...sensor,
		data: [
			{ time: 3010, value: 9 },
			{ time: 1000, value: 0 },
		],
	}
	const reference = {
		id: '01766',
		name: 'Münster',
		data: [{ time: 2010, value: -2 }],
	}
	const { datasets } = createMeasurementChartData([community], false, reference)
	expect(datasets.map((d) => d.yAxisID)).toEqual(['y', 'y'])
	expect(datasets.map((d) => d.data.map(({ x, y }) => [x, y]))).toEqual([
		[
			[1000, 0],
			[3010, 9],
		],
		[[2010, -2]],
	])
	expect(datasets[1].showLine).toBe(false)
	expect(datasets[1].label).toContain('01766')
	expect(
		createMeasurementChartData([sensor], true, reference).datasets,
	).toHaveLength(2)
	const pair = createMeasurementChartData([sensor, community], false, reference)
	expect(pair.datasets.map((d) => d.yAxisID)).toEqual(['y', 'y1'])
})
