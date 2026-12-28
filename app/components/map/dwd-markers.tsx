import { RadioTower } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Layer, Marker, Source, useMap } from 'react-map-gl/maplibre'
import { type GeoJSONSource } from 'maplibre-gl'
import { type DwdCollection } from '~/lib/dwd'
import { cn } from '~/lib/utils'

const SOURCE_ID = 'dwd-stations'
type Pin = {
	key: string
	longitude: number
	latitude: number
	clusterId?: number
	count?: number
}

export function DwdMarkers({
	data,
	selected,
	onSelect,
}: {
	data: DwdCollection
	selected: string
	onSelect: (id: string) => void
}) {
	const { current: map } = useMap()
	const { t } = useTranslation('dwd')
	const [pins, setPins] = useState<Pin[]>([])

	// MapLibre owns clustering. Use keyboard-accessible HTML pins above the
	// community's DOM markers, deduplicating features along tile boundaries.
	useEffect(() => {
		if (!map) return
		function update() {
			if (!map?.getSource(SOURCE_ID) || !map.isSourceLoaded(SOURCE_ID)) return
			const visible = new Map<string, Pin>()
			for (const feature of map.querySourceFeatures(SOURCE_ID)) {
				if (feature.geometry.type !== 'Point') continue
				const [longitude, latitude] = feature.geometry.coordinates
				const {
					cluster_id: clusterId,
					point_count: count,
					id,
				} = feature.properties
				const key = clusterId === undefined ? id : `cluster-${clusterId}`
				visible.set(key, { key, longitude, latitude, clusterId, count })
			}
			setPins([...visible.values()])
		}
		map.on('idle', update)
		return () => {
			map.off('idle', update)
		}
	}, [map])

	async function expand(pin: Pin) {
		if (pin.clusterId === undefined || !map) return
		const source = map.getSource<GeoJSONSource>(SOURCE_ID)
		if (!source) return
		try {
			const zoom = await source.getClusterExpansionZoom(pin.clusterId)
			if (map.getSource(SOURCE_ID) === source)
				map.easeTo({
					center: [pin.longitude, pin.latitude],
					zoom,
					duration: 350,
				})
		} catch {
			// A refresh can replace a cluster while its expansion zoom is pending.
			if (map.getSource(SOURCE_ID) === source) map.zoomIn()
		}
	}

	return (
		<>
			<Source
				id={SOURCE_ID}
				type="geojson"
				data={data}
				cluster
				clusterRadius={52}
				clusterMaxZoom={9}
			>
				<Layer id="dwd-points" type="circle" paint={{ 'circle-opacity': 0 }} />
			</Source>
			{pins.map((pin) => {
				const station = data.features.find(
					(f) => f.properties.id === pin.key,
				)?.properties
				if (!station && pin.clusterId === undefined) return null
				const label = station
					? `DWD · ${station.name}`
					: t('cluster', { count: pin.count })
				return (
					<Marker
						key={pin.key}
						longitude={pin.longitude}
						latitude={pin.latitude}
						style={{ zIndex: 4 }}
						className="dwd-pin"
					>
						<button
							type="button"
							aria-label={label}
							title={label}
							aria-pressed={station ? selected === pin.key : undefined}
							className={cn(
								'flex size-8 cursor-pointer items-center justify-center rounded-full border-2 border-white bg-violet-700 text-sm font-bold text-white shadow-md hover:bg-violet-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600',
								!station && 'size-10 ring-4 ring-violet-500/30',
								station?.stale && 'bg-slate-600',
								selected === pin.key && 'ring-4 ring-violet-400',
							)}
							onClick={(event) => {
								event.stopPropagation()
								if (station) onSelect(pin.key)
								else void expand(pin)
							}}
						>
							{station ? (
								<RadioTower className="size-4" aria-hidden />
							) : (
								pin.count
							)}
						</button>
					</Marker>
				)
			})}
		</>
	)
}
