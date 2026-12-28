import { addDays } from 'date-fns'
import { redirect } from 'react-router'
import { type Route } from './+types/explore.$deviceId.$sensorId.$'
import Graph from '~/components/device-detail/graph'
import MobileBoxView from '~/components/map/layers/mobile/mobile-box-view'
import { getChartDevice } from '~/db/models/device.server'
import {
	getChartMeasurement,
	MAX_CHART_MEASUREMENTS_PER_SENSOR,
} from '~/db/models/measurement.query.server'
import { getSensor } from '~/db/models/sensor.server'
import { type SensorWithMeasurementData } from '~/db/schema'
import {
	categorizeIntoTrips,
	type LocationPoint,
} from '~/lib/mobile-box-helper'
import { shouldRevalidateExceptRootPreferences } from '~/lib/root-preference-revalidation'
import { getDwdComparison } from '~/services/dwd/comparison.server'

export { shouldRevalidateExceptRootPreferences as shouldRevalidate }

interface SensorWithColor extends SensorWithMeasurementData {
	color: string
}

export async function loader({ params, request }: Route.LoaderArgs) {
	const { deviceId, sensorId } = params
	const sensorId2 = params['*']

	if (!deviceId) {
		return redirect('/explore')
	}

	const device = await getChartDevice({ id: deviceId })

	if (!device) {
		return redirect('/explore')
	}

	const url = new URL(request.url)
	const aggregation = url.searchParams.get('aggregation') || 'raw'
	const startDate = url.searchParams.get('date_from')
	const endDate = url.searchParams.get('date_to')
	const from = startDate ? new Date(startDate) : undefined
	// Legacy day-only links include the last day. The time picker sends
	// exact instants, which must not extend the chart by another 24 hours.
	const to = !endDate
		? undefined
		: /^\d{4}-\d\d-\d\d$/.test(endDate)
			? addDays(new Date(endDate), 1)
			: new Date(endDate)

	if (!sensorId) {
		throw new Response('Sensor 1 not found', { status: 404 })
	}

	const sensor1 = (await getSensor(sensorId)) as SensorWithColor
	const sensor1Data = await getChartMeasurement(sensorId, aggregation, from, to)
	let sensor2: SensorWithColor | null = null
	let sensor2Data: Awaited<ReturnType<typeof getChartMeasurement>> | null = null

	if (sensorId2) {
		sensor2 = (await getSensor(sensorId2)) as SensorWithColor
		sensor2Data = await getChartMeasurement(sensorId2, aggregation, from, to)
	}

	const limitExceeded =
		sensor1Data.length > MAX_CHART_MEASUREMENTS_PER_SENSOR ||
		(sensor2Data?.length ?? 0) > MAX_CHART_MEASUREMENTS_PER_SENSOR
	const showingLatestOnly =
		limitExceeded && aggregation === 'raw' && !startDate && !endDate

	// A selected range must never show a partial chart as though it were complete.
	if (limitExceeded && !showingLatestOnly) {
		sensor1.data = []
		if (sensor2) sensor2.data = []
		return {
			device,
			comparison: null,
			sensors: sensor2 ? [sensor1, sensor2] : [sensor1],
			startDate,
			endDate,
			aggregation,
			limitExceeded,
			showingLatestOnly,
		}
	}

	const normalizedSensor1Data = (
		sensor1Data.slice(0, MAX_CHART_MEASUREMENTS_PER_SENSOR) as {
			sensorId: string
			locationId: bigint | null
			time: Date
			value: number | null
			location: {
				id: bigint
				x: number
				y: number
			}
		}[]
	).map((d) => ({
		...d,
		locationId: Number(d.locationId),
		location: d.location
			? {
					...d.location,
					id: Number(d.location.id),
				}
			: null,
	}))

	// If device exposure is 'mobile', process trips
	if (device.exposure === 'mobile' && !startDate) {
		// Categorize data into trips
		const dataPoints: LocationPoint[] = normalizedSensor1Data
			.filter((d) => d.location !== null)
			.map((d) => ({
				// null locations cannot be shown on the map and have been filtered above
				// hence the ! operator is fine here
				geometry: { x: d.location!.x, y: d.location!.y },
				time: d.time.toISOString(), // Ensure the time is in ISO format
			}))

		const trips = categorizeIntoTrips(dataPoints, 600) // 600 seconds (10 minutes) as the time threshold

		// Get the latest 5 trips
		const latestTrips = trips.slice(0, 1)

		// Calculate the time range of the latest 5 trips
		const latestTripTimeRange = {
			startTime: latestTrips[0]?.startTime,
			endTime: latestTrips[latestTrips.length - 1]?.endTime,
		}

		// Filter sensor data to include only the points within the time range of the latest 5 trips
		const filteredData = normalizedSensor1Data.filter((point) => {
			if (!latestTripTimeRange.startTime || !latestTripTimeRange.endTime)
				return false
			const pointTime = point.time.getTime()
			const tripStartTime = new Date(latestTripTimeRange.startTime).getTime()
			const tripEndTime = new Date(latestTripTimeRange.endTime).getTime()

			// Keep only the points within the time range of the latest trips
			return pointTime >= tripStartTime && pointTime <= tripEndTime
		})

		// Update sensor1 data with the filtered data
		sensor1.data = filteredData.map((d) => ({
			...d,
			sensorId: sensorId, // Set the sensorId to match
			locationId: d.locationId ?? null, // Retain the locationId if available
			location: d.location,
			time: d.time, // Keep the timestamp
			value: d.value ?? 0, // Set value to the actual value or default it to 0
		}))

		sensor1.color = sensor1.color || '#8da0cb'
	} else {
		sensor1.data = normalizedSensor1Data
		sensor1.color = sensor1.color || '#8da0cb'
	}

	if (sensor2 && sensor2Data) {
		const normalizedSensor2Data = (
			sensor2Data.slice(0, MAX_CHART_MEASUREMENTS_PER_SENSOR) as {
				sensorId: string
				locationId: bigint | null
				time: Date
				value: number | null
				location: {
					id: bigint
					x: number
					y: number
				}
			}[]
		).map((d) => ({
			...d,
			locationId: Number(d.locationId),
			location: d.location
				? {
						...d.location,
						id: Number(d.location.id),
					}
				: null,
		}))

		if (device.exposure === 'mobile') {
			// Categorize data into trips
			const dataPoints: LocationPoint[] = normalizedSensor2Data
				.filter((d) => d.location !== null)
				.map((d) => ({
					// null locations cannot be shown on the map and have been filtered above
					// hence the ! operator is fine here
					geometry: { x: d.location!.x, y: d.location!.y },
					time: d.time.toISOString(), // Ensure the time is in ISO format
				}))

			const trips = categorizeIntoTrips(dataPoints, 600) // 600 seconds (10 minutes) as the time threshold

			// Get the latest trip --- slice to get more trips if needed
			const latestTrips = trips.slice(0, 1)

			// Calculate the time range of the latest 5 trips
			const latestTripTimeRange = {
				startTime: latestTrips[0]?.startTime,
				endTime: latestTrips[latestTrips.length - 1]?.endTime,
			}

			// Filter sensor data to include only the points within the time range of the latest 5 trips
			const filteredData = normalizedSensor2Data.filter((point) => {
				if (!latestTripTimeRange.startTime || !latestTripTimeRange.endTime)
					return false
				const pointTime = point.time.getTime()
				const tripStartTime = new Date(latestTripTimeRange.startTime).getTime()
				const tripEndTime = new Date(latestTripTimeRange.endTime).getTime()

				// Keep only the points within the time range of the latest trips
				return pointTime >= tripStartTime && pointTime <= tripEndTime
			})

			// Update sensor2 data with the filtered data
			sensor2.data = filteredData.map((d) => ({
				...d,
				sensorId: sensorId2, // Set the sensorId to match
				locationId: d.locationId ?? null, // Retain the locationId if available
				location: d.location,
				time: d.time, // Keep the timestamp
				value: d.value ?? 0, // Set value to the actual value or default it to 0
			}))
			sensor2.color = sensor2.color || '#fc8d62'
		} else {
			sensor2.data = normalizedSensor2Data
			sensor2.color = sensor2.color || '#fc8d62'
		}
	}

	return {
		device,
		comparison: sensor2
			? null
			: await getDwdComparison(
					device,
					sensor1,
					sensor1.data,
					aggregation,
					url.searchParams.get('dwd'),
				),
		sensors: sensor2 ? [sensor1, sensor2] : [sensor1],
		startDate,
		endDate,
		aggregation,
		limitExceeded,
		showingLatestOnly,
	}
}

export default function SensorView({ loaderData }: Route.ComponentProps) {
	return (
		<>
			<Graph
				comparison={loaderData.comparison}
				aggregation={loaderData.aggregation}
				sensors={loaderData.sensors}
				startDate={loaderData.startDate ?? undefined}
				endDate={loaderData.endDate ?? undefined}
				limitExceeded={loaderData.limitExceeded}
				showingLatestOnly={loaderData.showingLatestOnly}
			/>
			{loaderData.device?.exposure === 'mobile' &&
				(!loaderData.limitExceeded || loaderData.showingLatestOnly) && (
					<MobileBoxView sensors={loaderData.sensors} />
				)}
		</>
	)
}
