import {
	DAY,
	isStale,
	latestReading,
	readCache,
	type CachedStation,
} from './cache.server'
import { type Device, type Sensor } from '~/db/schema'
import { type DwdComparison, type DwdField } from '~/lib/dwd'
import { validLngLat } from '~/lib/location'
import { sensorWikiAliasEntries } from '~/lib/sensor-wiki/alias-catalog'
import {
	matchSensorWikiAlias,
	normalizeSensorWikiAliasValue,
} from '~/lib/sensor-wiki/aliases'

type ChartDevice = Pick<
	Device,
	| 'id'
	| 'latitude'
	| 'longitude'
	| 'exposure'
	| 'terrainElevation'
	| 'heightAboveGround'
>
type ChartSensor = Pick<
	Sensor,
	'deviceId' | 'title' | 'unit' | 'sensorWikiPhenomenon' | 'sensorWikiUnit'
>

// Some legacy records store the original title and unit in the wiki fields.
// Reject conflicting units even when the phenomenon is explicitly mapped.
export function matchDwdField(sensor: ChartSensor) {
	const { title, unit, sensorWikiUnit, sensorWikiPhenomenon } = sensor
	if (
		!unit ||
		/boden|soil|wasser|water|dew point|taupunkt|surface|oberfläche/i.test(title)
	)
		return null
	const titleMatch = matchSensorWikiAlias(
		{ title, unit },
		sensorWikiAliasEntries,
	)
	const phenomenon = sensorWikiPhenomenon?.trim()
	const mapped =
		!phenomenon || phenomenon === title
			? titleMatch?.sensorWikiPhenomenon
			: phenomenon
	if (
		mapped !== 'temperature' &&
		mapped !== 'air_temperature' &&
		mapped !== 'relative_humidity'
	)
		return null
	const isHumidity = mapped === 'relative_humidity'
	if (titleMatch) {
		const byTitle = titleMatch.sensorWikiPhenomenon
		if (
			isHumidity
				? byTitle !== 'relative_humidity'
				: byTitle !== 'temperature' && byTitle !== 'air_temperature'
		)
			return null
	}
	const entry = sensorWikiAliasEntries.find(
		(item) => item.sensorWikiPhenomenon === mapped,
	)
	if (!entry) return null
	const allowed = [
		entry.unit,
		entry.sensorWikiUnit,
		...(entry.unitAliases ?? []),
	].map(normalizeSensorWikiAliasValue)
	if (
		![unit, sensorWikiUnit].every(
			(u) => !u || allowed.includes(normalizeSensorWikiAliasValue(u)),
		)
	)
		return null
	const field: DwdField = isHumidity ? 'RF_10' : 'TT_10'
	return {
		field,
		requiresConfirmation: mapped === 'temperature',
	}
}

function distanceKm(device: ChartDevice, station: CachedStation) {
	const rad = Math.PI / 180
	const a =
		Math.sin(((station.latitude - device.latitude) * rad) / 2) ** 2 +
		Math.cos(device.latitude * rad) *
			Math.cos(station.latitude * rad) *
			Math.sin(((station.longitude - device.longitude) * rad) / 2) ** 2
	return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)))
}

const SAMPLE = 10 * 60 * 1000
const intervals = new Map([
	['raw', SAMPLE],
	['10m', SAMPLE],
	['1h', 6 * SAMPLE],
	['1d', DAY],
])

// Mirror the community chart's UTC time buckets. A missing ten-minute
// report leaves a gap instead of biasing an hourly or daily mean.
function pointsForStation(
	station: CachedStation,
	field: DwdField,
	first: number,
	last: number,
	interval: number,
	selected: boolean,
) {
	const points: { time: number; value: number }[] = []
	let bucket = -1
	let total = 0
	let count = 0
	for (const row of station.rows) {
		const value = row[field]
		if (value === null) continue
		const time = Math.floor(Date.parse(row.time) / interval) * interval
		if (time < first || time > last) continue
		if (time !== bucket) {
			bucket = time
			total = 0
			count = 0
		}
		total += value
		count++
		if (count === interval / SAMPLE) {
			points.push({ time, value: total / count })
			// Only the selected station's full series crosses the loader boundary.
			if (!selected) break
		}
	}
	return points
}

export async function getDwdComparison(
	device: ChartDevice,
	sensor: ChartSensor,
	measurements: { time: Date | null; value: number | null }[],
	aggregation: string,
	requested: string | null,
): Promise<DwdComparison | null> {
	if (
		device.exposure !== 'outdoor' ||
		device.id !== sensor.deviceId ||
		(device.heightAboveGround !== null && device.heightAboveGround < 0) ||
		!validLngLat(device.longitude, device.latitude)
	)
		return null
	const match = matchDwdField(sensor)
	const interval = intervals.get(aggregation)
	if (!match || !interval) return null
	// Use the extent actually rendered, including the latest-only chart cap.
	let first = Infinity
	let last = -Infinity
	for (const row of measurements) {
		const time = row.time?.getTime()
		if (
			time === undefined ||
			!Number.isFinite(time) ||
			!Number.isFinite(row.value)
		)
			continue
		first = Math.min(first, time)
		last = Math.max(last, time)
	}
	if (first > last) return null
	const cache = await readCache().catch(() => null)
	if (!cache) return null

	const result: DwdComparison = {
		...match,
		heightAboveGround: device.heightAboveGround,
		terrainElevation: device.terrainElevation,
		stations: [],
		reference: null,
	}
	const now = Date.now()
	for (const station of cache.stations) {
		const { id, name, elevation } = station
		const data = pointsForStation(
			station,
			match.field,
			first,
			last,
			interval,
			id === requested,
		)
		if (!data.length) continue
		const latest = latestReading(station, match.field)
		if (!latest) continue
		result.stations.push({
			id,
			name,
			elevation,
			distanceKm: distanceKm(device, station),
			stale: isStale(station, latest, now),
			latestTime: latest.time,
			quality: latest.quality,
		})
		if (id === requested) result.reference = { id, name, data }
	}
	result.stations.sort(
		(a, b) => a.distanceKm - b.distanceKm || a.id.localeCompare(b.id),
	)
	return result
}
