import { ChevronDown, RadioTower, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { Button } from '../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { DWD_ATTRIBUTION, type DwdComparison } from '~/lib/dwd'

type Props = {
	comparison: DwdComparison | null
	confirmed: boolean
	onConfirm: () => void
	aggregation: string
}

export function DwdComparisonControl({
	comparison,
	confirmed,
	onConfirm,
	aggregation,
}: Props) {
	const { t, i18n } = useTranslation('dwd')
	const { search, pathname, hash } = useLocation()
	const navigate = useNavigate()
	const params = new URLSearchParams(search)
	const requested = params.get('dwd')
	const [open, setOpen] = useState(false)
	const [choice, setChoice] = useState('')
	const [checked, setChecked] = useState(false)
	const stations = comparison?.stations ?? []
	const active = stations.find((station) => station.id === requested)
	const selected =
		stations.find((station) => station.id === choice) ?? active ?? stations[0]
	const needsConfirmation = comparison?.requiresConfirmation && !confirmed
	const format = new Intl.NumberFormat(i18n.language, {
		maximumFractionDigits: 1,
	})
	const distance = (km: number) => t('distance', { km: format.format(km) })

	function change(id: string | null) {
		setOpen(false)
		if (id) {
			if (needsConfirmation) onConfirm()
			params.set('dwd', id)
		} else {
			params.delete('dwd')
		}
		if (id !== requested) {
			// MapLibre updates the hash directly when the map moves.
			void navigate(
				{
					pathname,
					search: params.toString(),
					hash: window.location.hash || hash,
				},
				{ preventScrollReset: true },
			)
		}
	}

	if (!comparison && requested === null) return null
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs">
			{comparison && (
				<Popover
					open={open}
					onOpenChange={(value) => {
						setChoice('')
						setChecked(false)
						setOpen(value)
					}}
				>
					<PopoverTrigger asChild>
						<button
							type="button"
							className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 font-medium text-violet-900 hover:bg-violet-100 dark:border-violet-600 dark:bg-violet-950 dark:text-violet-100"
						>
							<RadioTower className="size-4 shrink-0" aria-hidden />
							<span className="truncate">
								{active && !needsConfirmation
									? `DWD · ${active.name} · ${distance(active.distanceKm)}`
									: t('compare')}
							</span>
							<ChevronDown className="size-3.5 shrink-0" aria-hidden />
						</button>
					</PopoverTrigger>
					<PopoverContent
						collisionPadding={12}
						align="start"
						side="top"
						className="max-h-[var(--radix-popover-content-available-height)] w-88 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto rounded-xl text-sm shadow-lg"
					>
						<h3 className="font-semibold">
							{t('title')} · {t(comparison.field)}
						</h3>
						{selected ? (
							<>
								<label className="block">
									<span className="text-xs">{t('choose')}</span>
									<select
										aria-label={t('choose')}
										value={selected.id}
										onChange={(event) => setChoice(event.target.value)}
										className="mt-1 h-9 w-full rounded-md border bg-white px-2 dark:bg-zinc-900"
									>
										{stations.map((station, index) => (
											<option key={station.id} value={station.id}>
												{station.name} · {distance(station.distanceKm)}
												{index === 0 ? ` · ${t('nearest')}` : ''}
											</option>
										))}
									</select>
								</label>
								<div className="space-y-1 rounded-lg bg-zinc-100 p-2.5 text-xs dark:bg-zinc-900">
									<p className="font-semibold">
										DWD {selected.id} ·{' '}
										{t('elevation', {
											height: format.format(selected.elevation),
										})}
									</p>
									<p>
										{t('latest')}{' '}
										<time dateTime={selected.latestTime}>
											{new Date(selected.latestTime).toLocaleString(
												i18n.language,
												{ dateStyle: 'short', timeStyle: 'short' },
											)}
										</time>{' '}
										· {t('quality', { quality: selected.quality ?? '—' })}
									</p>
									{selected.stale && (
										<p className="text-amber-800 dark:text-amber-300">
											{t('stale')}
										</p>
									)}
									<p>
										{comparison.heightAboveGround === null
											? t('unknownHeight')
											: t('mounting', {
													height: format.format(comparison.heightAboveGround),
												})}
									</p>
									{comparison.terrainElevation !== null && (
										<p>
											{t('terrain', {
												height: format.format(comparison.terrainElevation),
											})}
										</p>
									)}
								</div>
								<p className="text-xs">{t('conditions')}</p>
								<p className="text-xs">
									{t(
										aggregation === '1h' || aggregation === '1d'
											? 'averaged'
											: 'observations',
									)}
								</p>
								{needsConfirmation && (
									<label className="flex items-start gap-2 text-sm">
										<input
											type="checkbox"
											className="mt-1"
											checked={checked}
											onChange={(event) => setChecked(event.target.checked)}
										/>
										{t('confirmAir')}
									</label>
								)}
								<Button
									type="button"
									className="w-full bg-violet-700 text-white hover:bg-violet-800"
									disabled={needsConfirmation && !checked}
									onClick={() => change(selected.id)}
								>
									{t('applyComparison')}
								</Button>
							</>
						) : (
							<p role="status">{t('noOverlap')}</p>
						)}
					</PopoverContent>
				</Popover>
			)}
			{requested !== null && (
				<>
					{!active ? (
						<span role="status">{t('unavailableComparison')}</span>
					) : needsConfirmation ? (
						<span role="status">{t('confirmRequired')}</span>
					) : (
						<>
							{active.stale && (
								<span className="text-amber-800 dark:text-amber-300">
									{t('delayed')}
								</span>
							)}
							<span>
								<a
									href={DWD_ATTRIBUTION.product}
									target="_blank"
									rel="noreferrer"
									className="underline"
								>
									DWD CDC
								</a>{' '}
								·{' '}
								<a
									href={DWD_ATTRIBUTION.licenseUrl}
									target="_blank"
									rel="noreferrer"
									className="underline"
								>
									{DWD_ATTRIBUTION.license}
								</a>
							</span>
						</>
					)}
					<button
						type="button"
						aria-label={t('remove')}
						title={t('remove')}
						onClick={() => change(null)}
						className="cursor-pointer rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-700"
					>
						<X className="size-4" aria-hidden />
					</button>
				</>
			)}
		</div>
	)
}
