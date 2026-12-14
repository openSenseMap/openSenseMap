import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { type Route } from './+types/resources.mobile-track.$deviceId'
import { drizzleClient } from '~/db.server'
import {
	device,
	deviceToLocation,
	location,
	measurement,
	sensor,
} from '~/db/schema'
import { MAX_CHART_MEASUREMENTS_PER_SENSOR } from '~/lib/measurement-chart'
import { MAX_TRACK_LOCATIONS } from '~/lib/mobile-box-helper'

// Only return new, geolocated samples for the open mobile device. Bound the
// catch-up request after long periods in a background tab like the initial load.
export async function loader({ params, url }: Route.LoaderArgs) {
	const sensorId = url.searchParams.get('sensor')
	const after = url.searchParams.get('after')
	const since = after ? new Date(after) : undefined
	if (since && !Number.isFinite(since.getTime())) {
		return new Response(null, { status: 400 })
	}

	const geometry = {
		x: sql<number>`ST_X(${location.location})`,
		y: sql<number>`ST_Y(${location.location})`,
	}
	const mobileDevice = and(
		eq(device.id, params.deviceId),
		eq(device.exposure, 'mobile'),
		isNull(device.archivedAt),
	)
	const points = sensorId
		? await drizzleClient
				.select({
					time: measurement.time,
					value: measurement.value,
					locationId: sql<number>`${location.id}`.mapWith(Number),
					geometry,
				})
				.from(measurement)
				.innerJoin(sensor, eq(sensor.id, measurement.sensorId))
				.innerJoin(device, eq(device.id, sensor.deviceId))
				.innerJoin(location, eq(location.id, measurement.locationId))
				.where(
					and(
						mobileDevice,
						eq(measurement.sensorId, sensorId),
						since && gt(measurement.time, since),
					),
				)
				.orderBy(desc(measurement.time))
				// Include one extra point to detect a truncated catch-up window.
				.limit(MAX_CHART_MEASUREMENTS_PER_SENSOR + 1)
		: await drizzleClient
				.select({ time: deviceToLocation.time, geometry })
				.from(deviceToLocation)
				.innerJoin(device, eq(device.id, deviceToLocation.deviceId))
				.innerJoin(location, eq(location.id, deviceToLocation.locationId))
				.where(and(mobileDevice, since && gt(deviceToLocation.time, since)))
				.orderBy(desc(deviceToLocation.time))
				.limit(MAX_TRACK_LOCATIONS)

	return Response.json(points, { headers: { 'Cache-Control': 'no-store' } })
}
