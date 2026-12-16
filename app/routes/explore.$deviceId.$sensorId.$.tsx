import { addDays } from 'date-fns'
import { redirect, useOutletContext } from 'react-router'
import { type Route } from './+types/explore.$deviceId.$sensorId.$'
import Graph from '~/components/device-detail/graph'
import MobileBoxView from '~/components/map/layers/mobile/mobile-box-view'
import { getDevice } from '~/db/models/device.server'
import { getMeasurement } from '~/db/models/measurement.query.server'
import { getSensor } from '~/db/models/sensor.server'
import { type SensorWithMeasurementData } from '~/db/schema'
import {
	categorizeIntoTrips,
	type LocationPoint,
} from '~/lib/mobile-box-helper'

interface SensorWithColor extends SensorWithMeasurementData {
	color: string
}

export async function loader({ params, request }: Route.LoaderArgs) {
	const { deviceId, sensorId } = params
	const sensorId2 = params['*']

	if (!deviceId) {
		return redirect('/explore')
	}

	const device = await getDevice({ id: deviceId })

	if (!device) {
		return redirect('/explore')
	}

	const url = new URL(request.url)
	const aggregation = url.searchParams.get('aggregation') || 'raw'
	const startDate = url.searchParams.get('date_from')
	const endDate = url.searchParams.get('date_to')
	const rangeStart = startDate ? new Date(startDate) : undefined
	// Date-only links include the final day. Date-time values already specify an exact end.
	const rangeEnd = endDate
		? /^\d{4}-\d{2}-\d{2}$/.test(endDate)
			? addDays(new Date(endDate), 1)
			: new Date(endDate)
		: undefined

	if (!sensorId) {
		throw new Response('Sensor 1 not found', { status: 404 })
	}

	const sensor1 = (await getSensor(sensorId)) as SensorWithColor
	const sensor1Data = await getMeasurement(
		sensorId,
		aggregation,
		rangeStart,
		rangeEnd,
	)

	const normalizedSensor1Data = (
		sensor1Data as {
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

	function getDefaultTripData(data: typeof normalizedSensor1Data) {
		const points: LocationPoint[] = data.flatMap(({ location, time }) =>
			location
				? [
						{
							geometry: { x: location.x, y: location.y },
							time: time.toISOString(),
						},
					]
				: [],
		)
		const [trip] = categorizeIntoTrips(points, 600)
		if (!trip) return data

		const tripStartTime = new Date(trip.startTime).getTime()
		const tripEndTime = new Date(trip.endTime).getTime()

		return data
			.filter(
				({ time }) =>
					time.getTime() >= tripStartTime && time.getTime() <= tripEndTime,
			)
			.map((measurement) => ({ ...measurement, value: measurement.value ?? 0 }))
	}

	const showDefaultTrip =
		device.exposure === 'mobile' && !rangeStart && !rangeEnd
	sensor1.data = showDefaultTrip
		? getDefaultTripData(normalizedSensor1Data)
		: normalizedSensor1Data
	sensor1.color ||= '#8da0cb'

	let sensor2: SensorWithColor | null = null

	if (sensorId2) {
		sensor2 = (await getSensor(sensorId2)) as SensorWithColor
		const sensor2Data = await getMeasurement(
			sensorId2,
			aggregation,
			rangeStart,
			rangeEnd,
		)

		const normalizedSensor2Data = (
			sensor2Data as {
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

		sensor2.data = showDefaultTrip
			? getDefaultTripData(normalizedSensor2Data)
			: normalizedSensor2Data
		sensor2.color ||= '#fc8d62'
	}

	return {
		device,
		sensors: sensor2 ? [sensor1, sensor2] : [sensor1],
		// The editor must reapply the same bounds used for the measurement query.
		startDate: rangeStart?.toJSON() ?? null,
		endDate: rangeEnd?.toJSON() ?? null,
		aggregation,
	}
}

export default function SensorView({ loaderData }: Route.ComponentProps) {
	const compact = useOutletContext<boolean>()

	return (
		<>
			<Graph
				compact={compact}
				aggregation={loaderData.aggregation}
				sensors={loaderData.sensors}
				startDate={loaderData.startDate ?? undefined}
				endDate={loaderData.endDate ?? undefined}
			/>
			{loaderData.device?.exposure === 'mobile' && (
				<MobileBoxView compact={compact} sensors={loaderData.sensors} />
			)}
		</>
	)
}
