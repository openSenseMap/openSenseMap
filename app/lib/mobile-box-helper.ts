import { MAX_CHART_MEASUREMENTS_PER_SENSOR } from './measurement-chart'
import { type SensorWithMeasurementData } from '~/db/schema'

export const MAX_TRACK_LOCATIONS = 1000

export interface LocationPoint {
	geometry: {
		x: number
		y: number
	}
	time: string
}

export function isLiveView(search: URLSearchParams) {
	const timeMode = search.get('timeMode')
	return (
		timeMode !== 'pointintime' &&
		timeMode !== 'timeperiod' &&
		!search.has('date_from') &&
		!search.has('date_to') &&
		(search.get('aggregation') ?? 'raw') === 'raw'
	)
}

// Locations and measurements arrive newest first, both on load and on refresh.
export function recentLocations(locations: LocationPoint[]) {
	const points = locations.slice(0, MAX_TRACK_LOCATIONS)
	const cutoff = categorizeIntoTrips(points, 60).at(-5)?.startTime
	if (!cutoff) return points
	const start = Date.parse(cutoff)
	return points.filter((p) => Date.parse(p.time) >= start)
}

export function latestMobileTrip(data: SensorWithMeasurementData['data']) {
	// The sensor view shows one trip. A gap of more than ten minutes
	// separates it from older trips, even when either trip is very short.
	const trip: SensorWithMeasurementData['data'] = []
	let previousTime: number | undefined
	for (const point of data) {
		if (!point.time || !point.location) continue
		const time = point.time.getTime()
		if (previousTime !== undefined && previousTime - time > 600_000) break
		trip.push(point)
		if (trip.length === MAX_CHART_MEASUREMENTS_PER_SENSOR) break
		previousTime = time
	}
	return trip
}

type MobileMeasurement = LocationPoint & {
	value: number | null
	locationId: number
}

export function fetchMobileTrack(
	deviceId: string,
	signal: AbortSignal,
	after: string | undefined,
	sensorId: string,
): Promise<MobileMeasurement[]>
export function fetchMobileTrack(
	deviceId: string,
	signal: AbortSignal,
	after?: string,
): Promise<LocationPoint[]>
export async function fetchMobileTrack(
	deviceId: string,
	signal: AbortSignal,
	after?: string,
	sensorId?: string,
) {
	const params = new URLSearchParams()
	if (after) params.set('after', after)
	if (sensorId) params.set('sensor', sensorId)
	const response = await fetch(
		`/resources/mobile-track/${encodeURIComponent(deviceId)}?${params}`,
		{ signal, cache: 'no-store' },
	)
	if (!response.ok) throw new Error('Failed to refresh mobile track')
	const points: LocationPoint[] = await response.json()
	if (!after) return points
	// The database can store sub-millisecond timestamps. Do not append
	// the same position again when it rounds to the cursor in JavaScript.
	const cursor = Date.parse(after)
	return points.filter((point) => Date.parse(point.time) > cursor)
}

interface Trip {
	points: LocationPoint[]
	startTime: string
	endTime: string
}

export function categorizeIntoTrips(
	dataPoints: LocationPoint[],
	timeThreshold: number, // in seconds, time threshold for a new trip
): Trip[] {
	const trips: Trip[] = []

	// Pre-sort data by time to ensure order
	const sorted = [...dataPoints].sort(
		(a, b) => new Date(a.time).getTime() - new Date(b.time).getTime(),
	)

	let currentTrip = sorted.slice(0, 1)
	for (let i = 1; i < sorted.length; i++) {
		const previousPoint = sorted[i - 1]
		const currentPoint = sorted[i]

		// Calculate time difference in seconds
		const timeDifference =
			(new Date(currentPoint.time).getTime() -
				new Date(previousPoint.time).getTime()) /
			1000

		// Check if a new trip should start based solely on the time difference
		const isNewTrip = timeDifference > timeThreshold

		if (isNewTrip) {
			if (currentTrip.length > 0) {
				trips.push({
					points: currentTrip,
					startTime: currentTrip[0].time,
					endTime: currentTrip[currentTrip.length - 1].time,
				})
			}
			currentTrip = []
		}
		currentTrip.push(currentPoint)
	}

	// Add the final trip
	if (currentTrip.length > 0) {
		trips.push({
			points: currentTrip,
			startTime: currentTrip[0].time,
			endTime: currentTrip[currentTrip.length - 1].time,
		})
	}

	// Optionally merge small trips (can be removed if not needed)
	return mergeSmallTrips(trips, timeThreshold)
}

function mergeSmallTrips(trips: Trip[], timeThreshold: number): Trip[] {
	if (trips.length <= 1) return trips

	const mergedTrips: Trip[] = []
	let currentTrip: Trip | null = null

	for (const trip of trips) {
		// If a trip is too small (in terms of points or duration), merge it with the current trip
		const tripDuration =
			(new Date(trip.endTime).getTime() - new Date(trip.startTime).getTime()) /
			1000

		if (tripDuration >= timeThreshold) {
			if (currentTrip) {
				mergedTrips.push(currentTrip)
				currentTrip = null
			}
			mergedTrips.push(trip)
		} else {
			if (!currentTrip) {
				currentTrip = { points: [], startTime: '', endTime: '' }
			}
			currentTrip.points.push(...trip.points)

			// Recompute start and end times
			if (currentTrip.points.length > 0) {
				currentTrip.startTime = currentTrip.points[0].time
				currentTrip.endTime =
					currentTrip.points[currentTrip.points.length - 1].time
			}
		}
	}

	// Add any remaining combined trip
	if (currentTrip && currentTrip.points.length > 0) {
		mergedTrips.push(currentTrip)
	}

	// Post-process to sort all trips by time
	return mergedTrips.map((trip) => {
		trip.points.sort(
			(a, b) => new Date(a.time).getTime() - new Date(b.time).getTime(),
		)
		return trip
	})
}
