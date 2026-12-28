export const CHART_SEARCH_PARAMS = [
	'aggregation',
	'date_from',
	'date_to',
	'dwd',
] as const

export function searchWithoutChartParams(search: string) {
	const params = new URLSearchParams(search)
	for (const key of CHART_SEARCH_PARAMS) params.delete(key)
	return params.toString()
}

// Keep the date range and map filters when another sensor is opened.
export function searchWithoutDwd(search: string | URLSearchParams) {
	const params = new URLSearchParams(search)
	params.delete('dwd')
	return params.toString()
}
