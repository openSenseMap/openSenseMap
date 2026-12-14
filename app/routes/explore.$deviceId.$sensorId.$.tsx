import { addDays } from 'date-fns'
import { redirect, useOutletContext } from 'react-router'
import { type Route } from './+types/explore.$deviceId.$sensorId.$'
import Graph from '~/components/device-detail/graph'
import MobileBoxView from '~/components/map/layers/mobile/mobile-box-view'
import { getDeviceExposure } from '~/db/models/device.server'
import { getChartMeasurement } from '~/db/models/measurement.query.server'
import { getSensor } from '~/db/models/sensor.server'
import { type SensorWithMeasurementData } from '~/db/schema'
import { useLiveRefresh } from '~/hooks/use-live-refresh'
import { MAX_CHART_MEASUREMENTS_PER_SENSOR } from '~/lib/measurement-chart'
import { fetchMobileTrack, latestMobileTrip } from '~/lib/mobile-box-helper'
import { shouldRevalidateExceptRootPreferences } from '~/lib/root-preference-revalidation'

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

	const device = await getDeviceExposure({ id: deviceId })

	if (!device) {
		return redirect('/explore')
	}

	const url = new URL(request.url)
	const aggregation = url.searchParams.get('aggregation') || 'raw'
	const startDate = url.searchParams.get('date_from')
	const endDate = url.searchParams.get('date_to')

	if (!sensorId) {
		throw new Response('Sensor 1 not found', { status: 404 })
	}

	const sensor1 = (await getSensor(sensorId)) as SensorWithColor
	const sensor1Data = await getChartMeasurement(
		sensorId,
		aggregation,
		startDate ? new Date(startDate) : undefined,
		endDate ? addDays(new Date(endDate), 1) : undefined,
	)
	let sensor2: SensorWithColor | null = null
	let sensor2Data: Awaited<ReturnType<typeof getChartMeasurement>> | null = null

	if (sensorId2) {
		sensor2 = (await getSensor(sensorId2)) as SensorWithColor
		sensor2Data = await getChartMeasurement(
			sensorId2,
			aggregation,
			startDate ? new Date(startDate) : undefined,
			endDate ? addDays(new Date(endDate), 1) : undefined,
		)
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
			sensors: sensor2 ? [sensor1, sensor2] : [sensor1],
			startDate,
			endDate,
			aggregation,
			limitExceeded,
			showingLatestOnly,
		}
	}

	const liveTrip =
		device.exposure === 'mobile' &&
		aggregation === 'raw' &&
		!startDate &&
		!endDate
	function normalize(rows: typeof sensor1Data) {
		const measurements = rows
			.slice(0, MAX_CHART_MEASUREMENTS_PER_SENSOR)
			.map((row) => {
				if (!('location' in row)) return row
				return {
					...row,
					locationId: row.locationId === null ? null : Number(row.locationId),
					location: row.location
						? { ...row.location, id: Number(row.location.id) }
						: null,
				}
			})
		return liveTrip ? latestMobileTrip(measurements) : measurements
	}

	sensor1.data = normalize(sensor1Data)
	sensor1.color ||= '#8da0cb'
	if (sensor2 && sensor2Data) {
		sensor2.data = normalize(sensor2Data)
		sensor2.color ||= '#fc8d62'
	}

	return {
		device,
		sensors: sensor2 ? [sensor1, sensor2] : [sensor1],
		startDate,
		endDate,
		aggregation,
		limitExceeded,
		showingLatestOnly,
	}
}

export default function SensorView({
	loaderData,
	params,
}: Route.ComponentProps) {
	const liveMobile = useOutletContext<boolean>()
	const data = useLiveRefresh(
		loaderData,
		liveMobile,
		async (current, signal) => {
			let limitExceeded = current.limitExceeded
			const sensors = await Promise.all(
				current.sensors.map(async (sensor) => {
					const updates = await fetchMobileTrack(
						params.deviceId,
						signal,
						sensor.data[0]?.time?.toISOString(),
						sensor.id,
					)
					if (!updates.length) return sensor
					const points = updates.map(
						({ time, value, locationId, geometry }) => ({
							time: new Date(time),
							value,
							sensorId: sensor.id,
							locationId,
							location: { id: locationId, ...geometry },
						}),
					)
					const combined = [...points, ...sensor.data]
					if (combined.length > MAX_CHART_MEASUREMENTS_PER_SENSOR)
						limitExceeded = true
					return { ...sensor, data: latestMobileTrip(combined) }
				}),
			)
			if (sensors.every((sensor, i) => sensor === current.sensors[i]))
				return current
			return {
				...current,
				sensors,
				limitExceeded,
				showingLatestOnly: limitExceeded,
			}
		},
	)
	return (
		<>
			<Graph
				aggregation={data.aggregation}
				sensors={data.sensors}
				startDate={data.startDate ?? undefined}
				endDate={data.endDate ?? undefined}
				limitExceeded={data.limitExceeded}
				showingLatestOnly={data.showingLatestOnly}
			/>
			{data.device?.exposure === 'mobile' &&
				(!data.limitExceeded || data.showingLatestOnly) && (
					<MobileBoxView
						key={data.sensors.map((s) => s.id).join('/')}
						sensors={data.sensors}
					/>
				)}
		</>
	)
}
