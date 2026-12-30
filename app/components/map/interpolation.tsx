import { format } from 'date-fns'
import { Hexagon, Pause, Play, Settings2, X } from 'lucide-react'
import { type ExpressionSpecification } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Layer, Source, useMap } from 'react-map-gl/maplibre'
import { type z } from 'zod'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { type idwResponse } from '~/lib/openapi/schemas/statistics'

const colors = ['#3730a3', '#0891b2', '#10b981', '#facc15', '#dc2626']
type Result = z.infer<typeof idwResponse>['data']

function hasEstimates(data: Result, step: number) {
	return data.featureCollection.features.some(
		(f) => f.properties.idwValues[step] !== null,
	)
}

export type Interpolation = {
	data: Result
	phenomenon: string
	from: number
	to: number
	step: number
	opacity: number
}

export function InterpolationLayer({
	result,
	beforeId,
}: {
	result: Interpolation
	beforeId: string
}) {
	const { data, step, opacity } = result
	// MapLibre vector tiles keep scalar properties. Upload the grid once and
	// switch the active property locally during playback.
	const source = useMemo(
		() => ({
			type: 'FeatureCollection' as const,
			features: data.featureCollection.features.map(
				({ geometry, properties }) => ({
					type: 'Feature' as const,
					geometry,
					properties: Object.fromEntries(
						properties.idwValues.flatMap((v, i) =>
							v === null ? [] : [[`step${i}`, v]],
						),
					),
				}),
			),
		}),
		[data],
	)
	const key = `step${step}`
	const min = data.breaks[0]
	const max = data.breaks[data.breaks.length - 1]
	const color: string | ExpressionSpecification =
		min === max
			? colors[2]
			: [
					'interpolate',
					['linear'],
					['get', key],
					...colors.flatMap((c, i) => [
						min + ((max - min) * i) / (colors.length - 1),
						c,
					]),
				]
	return (
		<Source id="idw-grid" type="geojson" data={source}>
			<Layer
				id="idw-estimates"
				beforeId={beforeId}
				type="fill"
				filter={['has', key]}
				paint={{
					'fill-color': color,
					'fill-opacity': opacity,
					'fill-antialias': false,
				}}
			/>
		</Source>
	)
}

type Props = {
	result: Interpolation | null
	onChange: (result: Interpolation | null) => void
}

export function InterpolationControl({ result, onChange }: Props) {
	const { t, i18n } = useTranslation()
	const { osem: map } = useMap()
	const [open, setOpen] = useState(false)
	const [editing, setEditing] = useState(true)
	const [loading, setLoading] = useState(false)
	const [playing, setPlaying] = useState(false)
	const [error, setError] = useState('')
	const [now, setNow] = useState(0)
	const controller = useRef<AbortController | null>(null)
	useEffect(() => () => controller.current?.abort(), [])
	useEffect(() => {
		if (!playing || !result) return
		const timeout = setTimeout(
			() =>
				onChange({
					...result,
					step: (result.step + 1) % result.data.timesteps.length,
				}),
			1200,
		)
		return () => clearTimeout(timeout)
	}, [result, playing, onChange])

	async function calculate(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		if (!map) return
		const bounds = map.getBounds()
		const [west, south, east, north] = [
			bounds.getWest(),
			bounds.getSouth(),
			bounds.getEast(),
			bounds.getNorth(),
		]
		if (west < -180 || east > 180 || west >= east || south >= north) {
			setError(t('idw_zoom'))
			return
		}
		const form = new FormData(event.currentTarget)
		const params = new URLSearchParams({
			bbox: [west, south, east, north].join(','),
			exposure: 'outdoor',
		})
		for (const [name, value] of form) {
			if (typeof value !== 'string' || !value.trim()) continue
			params.set(
				name,
				name.endsWith('-date') ? new Date(value).toISOString() : value.trim(),
			)
		}
		controller.current?.abort()
		const abort = new AbortController()
		controller.current = abort
		setError('')
		setPlaying(false)
		setLoading(true)
		try {
			const response = await fetch('/api/statistics/idw?' + params.toString(), {
				signal: abort.signal,
			})
			const body = await response.json()
			if (abort.signal.aborted) return
			if (!response.ok) {
				setError(
					response.status === 404
						? t('idw_no_data')
						: (body.message ?? t('error_generic_message')),
				)
				return
			}
			const data: Result = body.data
			const last = data.timesteps
				.map((_, i) => hasEstimates(data, i))
				.lastIndexOf(true)
			if (last === -1) {
				setError(t('idw_sparse'))
				return
			}
			onChange({
				data,
				phenomenon: params.get('phenomenon')!,
				from: Date.parse(params.get('from-date')!),
				to: Date.parse(params.get('to-date')!),
				opacity: result?.opacity ?? 0.65,
				step: last,
			})
			setEditing(false)
		} catch {
			if (!abort.signal.aborted) setError(t('error_network_title'))
		} finally {
			if (!abort.signal.aborted) setLoading(false)
		}
	}

	function close() {
		controller.current?.abort()
		setPlaying(false)
		setOpen(false)
		setLoading(false)
		setError('')
		setEditing(true)
		onChange(null)
	}

	const number = new Intl.NumberFormat(i18n.language, {
		maximumSignificantDigits: 4,
	})
	return (
		<div className="absolute bottom-9 left-3 z-10 max-w-[calc(100%-4.5rem)]">
			{!open ? (
				<Button
					variant="topbar"
					size="topbarPill"
					onClick={() => {
						setNow(Date.now())
						setOpen(true)
					}}
				>
					<Hexagon aria-hidden />
					{t('idw_title')}
				</Button>
			) : (
				<section
					aria-label={t('idw_title')}
					className="max-h-[calc(100dvh-7rem)] w-80 max-w-full space-y-3 overflow-y-auto rounded-2xl border bg-white p-4 text-sm text-zinc-900 shadow-xl dark:bg-zinc-900 dark:text-zinc-100"
				>
					<div className="flex items-center gap-2">
						<Hexagon aria-hidden className="size-5 text-emerald-600" />
						<h2 className="grow font-semibold">{t('idw_title')}</h2>
						{result && (
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t('idw_settings')}
								aria-expanded={editing}
								onClick={() => {
									setEditing(!editing)
									setPlaying(false)
								}}
							>
								<Settings2 />
							</Button>
						)}
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t('idw_close')}
							onClick={close}
						>
							<X />
						</Button>
					</div>
					{result && (
						<div className="space-y-2">
							<div className="flex justify-between gap-2">
								<strong className="truncate">
									{result.phenomenon} {result.data.unit}
								</strong>
								<span className="shrink-0">
									{t('idw_sensors', {
										count: result.data.sensorCounts[result.step],
									})}
								</span>
							</div>
							<div
								className="h-2 rounded-full"
								style={{
									background:
										result.data.breaks[0] === result.data.breaks.at(-1)
											? colors[2]
											: `linear-gradient(to right, ${colors.join(',')})`,
								}}
							/>
							<div className="flex justify-between text-xs tabular-nums">
								<span>{number.format(result.data.breaks[0])}</span>
								<span>{number.format(result.data.breaks.at(-1)!)}</span>
							</div>
							<div className="flex items-center gap-2">
								<Button
									size="icon-sm"
									variant="outline"
									aria-label={t(playing ? 'idw_pause' : 'idw_play')}
									disabled={result.data.timesteps.length === 1}
									onClick={() => setPlaying(!playing)}
								>
									{playing ? <Pause /> : <Play />}
								</Button>
								<div className="grid grow text-xs">
									<StepPeriod result={result} />
									<input
										aria-label={t('idw_step')}
										type="range"
										min="0"
										max={result.data.timesteps.length - 1}
										value={result.step}
										onChange={(event) => {
											setPlaying(false)
											onChange({ ...result, step: Number(event.target.value) })
										}}
									/>
								</div>
							</div>
							{!hasEstimates(result.data, result.step) && (
								<p role="status">{t('idw_sparse')}</p>
							)}
							<label className="flex items-center gap-2 text-xs">
								{t('idw_opacity')}
								<input
									className="min-w-0 grow"
									type="range"
									min="0"
									max="1"
									step="0.05"
									value={result.opacity}
									onChange={(event) =>
										onChange({ ...result, opacity: Number(event.target.value) })
									}
								/>
							</label>
							<p className="text-xs text-zinc-500 dark:text-zinc-400">
								{t('idw_estimate')}
							</p>
						</div>
					)}
					<form hidden={!editing} onSubmit={calculate} className="space-y-3">
						<p className="text-xs text-zinc-600 dark:text-zinc-300">
							{t('idw_hint')}
						</p>
						<SettingsFields now={now} loading={loading} />
						{error && (
							<p
								role="alert"
								className="text-sm text-red-600 dark:text-red-300"
							>
								{error}
							</p>
						)}
						<Button className="w-full" type="submit" disabled={!map || loading}>
							{t(loading ? 'idw_loading' : 'idw_calculate')}
						</Button>
					</form>
				</section>
			)}
		</div>
	)
}

function StepPeriod({ result }: { result: Interpolation }) {
	const { i18n } = useTranslation()
	const { from, to, data, step } = result
	const width = (to - from) / data.timesteps.length
	const formatter = new Intl.DateTimeFormat(i18n.language, {
		dateStyle: 'medium',
		timeStyle: width < 60000 ? 'medium' : 'short',
	})
	return (
		<span>
			{formatter.formatRange(from + step * width, from + (step + 1) * width)}
		</span>
	)
}

function SettingsFields({ now, loading }: { now: number; loading: boolean }) {
	const { t } = useTranslation()
	return (
		<fieldset
			disabled={loading}
			className="grid grid-cols-2 gap-2 text-xs [&_input]:mt-1 [&_input]:h-9 [&_label]:min-w-0"
		>
			<label>
				{t('idw_phenomenon')}
				<Input
					required
					name="phenomenon"
					defaultValue="Temperatur"
					list="idw-titles"
				/>
			</label>
			<datalist id="idw-titles">
				{[
					'Temperatur',
					'Luftdruck',
					'rel. Luftfeuchte',
					'PM10',
					'PM2.5',
					'Temperature',
				].map((title) => (
					<option key={title} value={title} />
				))}
			</datalist>
			<label>
				{t('idw_unit')}
				<Input name="unit" placeholder="°C" />
			</label>
			<label className="col-span-2">
				{t('idw_from')}
				<Input
					type="datetime-local"
					required
					name="from-date"
					defaultValue={format(now - 86400000, "yyyy-MM-dd'T'HH:mm")}
				/>
			</label>
			<label className="col-span-2">
				{t('idw_to')}
				<Input
					type="datetime-local"
					required
					name="to-date"
					defaultValue={format(now, "yyyy-MM-dd'T'HH:mm")}
				/>
			</label>
			<label>
				{t('idw_grid')}
				<select
					name="gridType"
					className="bg-background mt-1 h-9 w-full rounded-md border px-2 text-sm"
				>
					<option value="hex">{t('idw_hex')}</option>
					<option value="square">{t('idw_square')}</option>
					<option value="triangle">{t('idw_triangle')}</option>
				</select>
			</label>
			<label>
				{t('idw_width')}
				<Input
					name="cellWidth"
					type="number"
					min="0.001"
					step="any"
					required
					defaultValue="1"
				/>
			</label>
			<label>
				{t('idw_power')}
				<Input
					name="power"
					type="number"
					min="1"
					max="9"
					step="any"
					defaultValue="2"
					required
				/>
			</label>
			<label>
				{t('idw_steps')}
				<Input
					name="numTimeSteps"
					type="number"
					min="1"
					max="10"
					defaultValue="6"
					required
				/>
			</label>
			<label>
				{t('idw_min')}
				<Input
					name="minSensors"
					type="number"
					min="1"
					max="1000"
					defaultValue="3"
					required
				/>
			</label>
			<label>
				{t('idw_radius')}
				<Input
					name="maxDistance"
					type="number"
					min="0.001"
					step="any"
					defaultValue="10"
				/>
			</label>
		</fieldset>
	)
}
