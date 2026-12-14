import { useState } from 'react'
import {
	Outlet,
	useMatches,
	useSearchParams,
	type ShouldRevalidateFunctionArgs,
} from 'react-router'
import { type Route } from './+types/explore.$deviceId'
import DeviceDetailBox from '~/components/device-detail/device-detail-box'
import { HoveredPointContext } from '~/components/map/layers/mobile/mobile-box-layer'
import MobileOverviewLayer from '~/components/map/layers/mobile/mobile-overview-layer'
import { getDevice } from '~/db/models/device.server'
import { getSensorsWithLastMeasurement } from '~/db/models/sensor.server'
import { useLiveRefresh } from '~/hooks/use-live-refresh'
import {
	MAX_TRACK_LOCATIONS,
	fetchMobileTrack,
	isLiveView,
	recentLocations,
} from '~/lib/mobile-box-helper'
import { getDeviceImageUrl } from '~/lib/s3.server'
import { shouldRevalidateExceptRootPreferences } from '~/lib/root-preference-revalidation'

export function shouldRevalidate(args: ShouldRevalidateFunctionArgs) {
	// The device summary is independent of map filters and chart controls.
	if (
		args.currentParams.deviceId === args.nextParams.deviceId &&
		args.currentUrl.search !== args.nextUrl.search &&
		(!args.formMethod || args.formMethod.toUpperCase() === 'GET')
	) {
		return false
	}

	return shouldRevalidateExceptRootPreferences(args)
}

export async function loader({ params }: Route.LoaderArgs) {
	if (!params.deviceId) {
		throw new Response('Device not found', { status: 502 })
	}

	const [device, sensors] = await Promise.all([
		getDevice({ id: params.deviceId, locationLimit: MAX_TRACK_LOCATIONS }),
		getSensorsWithLastMeasurement(params.deviceId),
	])

	const locations =
		device?.exposure === 'mobile'
			? recentLocations(
					device.locations.map(({ time, geometry }) => ({
						time: new Date(time).toISOString(),
						geometry,
					})),
				)
			: []

	let deviceImageUrl: string | null = null

	if (device?.image) {
		try {
			deviceImageUrl = await getDeviceImageUrl(device.image)
		} catch (error) {
			console.error('Failed to create signed device image URL:', error)
		}
	}

	// Combine the device data with the selected sensors and return the result as JSON + add env variable
	const data = {
		device: device && { ...device, locations },
		deviceImageUrl,
		sensors,
		OSEM_API_URL: process.env.OSEM_API_URL,
	}

	return data
}

// Defining the component that will render the page
export default function DeviceId({ loaderData: data }: Route.ComponentProps) {
	const matches = useMatches()
	const [searchParams] = useSearchParams()
	const mobile = data.device?.exposure === 'mobile'
	const showTrack = mobile && !matches.at(-1)?.params.sensorId
	const liveMobile =
		mobile && !data.device?.archivedAt && isLiveView(searchParams)
	const locations = useLiveRefresh(
		data.device?.locations,
		showTrack && liveMobile,
		async (current, signal) => {
			if (!data.device || !current) return current
			const updates = await fetchMobileTrack(
				data.device.id,
				signal,
				current[0]?.time,
			)
			return updates.length
				? recentLocations([...updates, ...current])
				: current
		},
	)
	const [hoveredPoint, setHoveredPoint] = useState<number | null>(null)

	if (!data?.device && !data.sensors) {
		return null
	}

	return (
		<>
			<HoveredPointContext.Provider value={{ hoveredPoint, setHoveredPoint }}>
				{showTrack && locations && (
					<MobileOverviewLayer key={data.device?.id} locations={locations} />
				)}
				<DeviceDetailBox />
				<Outlet context={liveMobile} />
			</HoveredPointContext.Provider>
		</>
	)
}
