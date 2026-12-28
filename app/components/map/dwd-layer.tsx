import {
	Clock3,
	Droplets,
	LocateFixed,
	RadioTower,
	Thermometer,
	X,
} from 'lucide-react'
import { LngLatBounds } from 'maplibre-gl'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMap } from 'react-map-gl/maplibre'
import { DwdMarkers } from './dwd-markers'
import { Button } from '~/components/ui/button'
import {
	DWD_ATTRIBUTION,
	DWD_FIELDS,
	type DwdCollection,
	type DwdStation,
} from '~/lib/dwd'

function StationDetails({
	station,
	onClose,
}: {
	station: DwdStation
	onClose: () => void
}) {
	const { t, i18n } = useTranslation('dwd')
	const format = new Intl.NumberFormat(i18n.language, {
		maximumFractionDigits: 1,
	})
	const date = new Intl.DateTimeFormat(i18n.language, {
		dateStyle: 'short',
		timeStyle: 'short',
	})
	return (
		<section
			aria-label={station.name}
			className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-700"
		>
			<div className="flex items-start justify-between gap-2">
				<div>
					<h3 className="text-base font-semibold">{station.name}</h3>
					<p className="text-xs text-zinc-600 dark:text-zinc-300">
						DWD {station.id} ·{' '}
						{t('elevation', { height: format.format(station.elevation) })}
					</p>
				</div>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={t('close')}
					onClick={onClose}
				>
					<X aria-hidden />
				</Button>
			</div>
			{station.stale && (
				<p
					role="status"
					className="mt-2 flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300"
				>
					<Clock3 className="size-4" aria-hidden />
					{t('stale')}
				</p>
			)}
			<dl className="mt-3 space-y-3">
				{(['TT_10', 'RF_10'] as const).map((field) => {
					const point = station.readings[field]
					const Icon = field === 'TT_10' ? Thermometer : Droplets
					return (
						<div
							key={field}
							className="grid grid-cols-[1fr_auto] items-center gap-x-1"
						>
							<dt className="flex items-center gap-1">
								<Icon
									aria-hidden
									className="size-4 text-violet-600 dark:text-violet-300"
								/>
								{t(field)}
							</dt>
							<dd className="text-base font-semibold tabular-nums">
								{point
									? `${format.format(point.value)} ${DWD_FIELDS[field].unit}`
									: '—'}
							</dd>
							{point && (
								<dd className="col-span-2 pl-5 text-xs text-zinc-600 dark:text-zinc-300">
									<time dateTime={point.time}>
										{date.format(new Date(point.time))}
									</time>{' '}
									· {t('quality', { quality: point.quality ?? '—' })}
								</dd>
							)}
						</div>
					)
				})}
			</dl>
			<p className="mt-3 text-xs text-zinc-600 dark:text-zinc-300">
				{t('provisional')}
			</p>
		</section>
	)
}

function StationPanel() {
	const { t } = useTranslation('dwd')
	const { current: map } = useMap()
	const [data, setData] = useState<DwdCollection | null>(null)
	const [failed, setFailed] = useState(false)
	const [attempt, setAttempt] = useState(0)
	const [selected, setSelected] = useState('')
	const station = data?.features.find(
		(f) => f.properties.id === selected,
	)?.properties

	useEffect(() => {
		const controller = new AbortController()
		let timer: number
		async function load() {
			try {
				const response = await fetch('/resources/dwd/stations', {
					signal: AbortSignal.any([
						controller.signal,
						AbortSignal.timeout(10000),
					]),
				})
				if (!response.ok) throw new Error('DWD unavailable')
				const result: DwdCollection = await response.json()
				if (!result.features?.length) throw new Error('No stations')
				if (controller.signal.aborted) return
				setData(result)
				setFailed(false)
			} catch {
				if (!controller.signal.aborted) setFailed(true)
			} finally {
				if (!controller.signal.aborted)
					timer = window.setTimeout(() => void load(), 300000)
			}
		}
		void load()
		return () => {
			controller.abort()
			window.clearTimeout(timer)
		}
	}, [attempt])

	function select(id: string) {
		setSelected(id)
		const point = data?.features.find((f) => f.properties.id === id)
		if (!point || !map) return
		const [longitude, latitude] = point.geometry.coordinates
		// On narrow screens the details card occupies the upper half of the map.
		const { clientWidth, clientHeight } = map.getContainer()
		map.flyTo({
			center: [longitude, latitude],
			offset: clientWidth < 730 ? [0, Math.round(clientHeight * 0.25)] : [0, 0],
			zoom: Math.max(9, map.getZoom()),
			duration: 650,
		})
	}
	function showAll() {
		if (!data) return
		setSelected('')
		const bounds = new LngLatBounds()
		for (const feature of data.features) {
			const [longitude, latitude] = feature.geometry.coordinates
			bounds.extend([longitude, latitude])
		}
		if (!map) return
		const { clientWidth, clientHeight } = map.getContainer()
		const padding =
			clientWidth < 730
				? {
						top: Math.min(270, clientHeight * 0.5),
						bottom: 72,
						left: 40,
						right: 50,
					}
				: { top: 80, bottom: 56, left: 48, right: 360 }
		map.fitBounds(bounds, { padding, maxZoom: 9, duration: 650 })
	}
	return (
		<>
			{data && <DwdMarkers data={data} selected={selected} onSelect={select} />}
			<aside
				className="absolute top-12 right-0 max-h-[min(48dvh,calc(100dvh-9rem))] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-950 shadow-xl sm:max-h-[calc(100dvh-9rem)] dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
				aria-label={t('title')}
			>
				<h2 className="font-semibold">{t('title')}</h2>
				{failed ? (
					<p role="status" className="mt-2">
						{t('unavailable')}{' '}
						<button
							type="button"
							className="underline"
							onClick={() => {
								setFailed(false)
								setAttempt((n) => n + 1)
							}}
						>
							{t('retry')}
						</button>
					</p>
				) : !data ? (
					<p role="status">{t('loading')}</p>
				) : null}
				{data && (
					<>
						<div className="mt-2 flex items-center gap-1">
							<select
								aria-label={t('choose')}
								value={station?.id ?? ''}
								onChange={(event) => select(event.target.value)}
								className="h-10 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-transparent px-2 text-sm dark:border-zinc-600 dark:bg-zinc-900"
							>
								<option value="">{t('choose')}</option>
								{data.features.map(({ properties: s }) => (
									<option key={s.id} value={s.id}>
										{s.name}
									</option>
								))}
							</select>
							<Button
								variant="ghost"
								size="icon"
								title={t('showAll')}
								aria-label={t('showAll')}
								onClick={showAll}
							>
								<LocateFixed aria-hidden />
							</Button>
						</div>
						{station && (
							<StationDetails
								station={station}
								onClose={() => setSelected('')}
							/>
						)}
						<footer className="mt-3 text-xs text-zinc-600 dark:text-zinc-300">
							<a
								className="underline"
								href={DWD_ATTRIBUTION.product}
								target="_blank"
								rel="noreferrer"
							>
								Deutscher Wetterdienst (CDC)
							</a>{' '}
							·{' '}
							<a
								className="underline"
								href={DWD_ATTRIBUTION.licenseUrl}
								target="_blank"
								rel="noreferrer"
							>
								CC BY 4.0
							</a>
						</footer>
					</>
				)}
			</aside>
		</>
	)
}

export function DwdLayer() {
	const [enabled, setEnabled] = useState(false)
	const { t } = useTranslation('dwd')
	return (
		<div
			className="absolute top-16 right-3 z-10"
			onKeyDown={(e) => {
				if (e.key === 'Escape') setEnabled(false)
			}}
		>
			<Button
				type="button"
				variant="topbar"
				size="topbarPill"
				aria-label={t('title')}
				title={t('title')}
				aria-pressed={enabled}
				onClick={() => setEnabled((v) => !v)}
				className="shadow-lg aria-pressed:border-violet-700 aria-pressed:bg-violet-700 aria-pressed:text-white"
			>
				<RadioTower aria-hidden />
				DWD
			</Button>
			{enabled && <StationPanel />}
		</div>
	)
}
