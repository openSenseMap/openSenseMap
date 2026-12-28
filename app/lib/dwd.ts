import { type FeatureCollection, type Point } from 'geojson'

export const DWD_PRODUCT =
	'https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/10_minutes/air_temperature/'
export const DWD_ATTRIBUTION = {
	provider: 'Deutscher Wetterdienst (DWD), Climate Data Center',
	product: DWD_PRODUCT,
	license: 'CC BY 4.0',
	licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
	changes:
		'Selected fields, normalized timestamps and station IDs. Provisional observations.',
}

export const DWD_FIELDS = {
	TT_10: { phenomenon: 'air_temperature', unit: '°C' },
	RF_10: { phenomenon: 'relative_humidity', unit: '%' },
} as const
export type DwdField = keyof typeof DWD_FIELDS

export type DwdReading = {
	value: number
	time: string
	quality: number | null
	source: 'now' | 'recent'
	publishedAt: string | null
}

export function archivePath(id: string, source: DwdReading['source']) {
	return `${source}/10minutenwerte_TU_${id}_${source === 'now' ? 'now' : 'akt'}.zip`
}

export type DwdStation = {
	id: string
	name: string
	elevation: number
	stale: boolean
	readings: Record<DwdField, DwdReading | null>
}

export type DwdCollection = FeatureCollection<Point, DwdStation> & {
	attribution: typeof DWD_ATTRIBUTION
	updatedAt: string
}

export type DwdComparison = {
	field: DwdField
	requiresConfirmation: boolean
	heightAboveGround: number | null
	terrainElevation: number | null
	stations: Array<
		Pick<DwdStation, 'id' | 'name' | 'elevation' | 'stale'> & {
			distanceKm: number
			latestTime: string
			quality: number | null
		}
	>
	reference: {
		id: string
		name: string
		data: { time: number; value: number }[]
	} | null
}
