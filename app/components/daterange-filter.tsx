import { format, type Locale } from 'date-fns'
import { de, enGB } from 'date-fns/locale'
import { CalendarIcon } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useEffect, useId, useMemo, useState } from 'react'
import { type DateRange } from '@daypicker/react'
import {
	useLoaderData,
	useLocation,
	useNavigate,
	useNavigation,
	useSearchParams,
} from 'react-router'

import { Badge } from './ui/badge'
import { Button } from './ui/button'
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from './ui/command'
import { Input } from './ui/input'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Separator } from './ui/separator'

import { getDateTimeRanges, type DateTimeRange } from '~/lib/date-ranges'
import { type loader } from '~/routes/explore.$deviceId.$sensorId.$'
import { useTranslation } from 'react-i18next'
import { type TFunction } from 'i18next'

const commonPresets = new Set(['last-6-hours', 'last-24-hours', 'last-7-days'])

function formatDateRange(t: TFunction, date?: DateRange) {
	if (!date?.from) return t('pick_range')

	if (date.to) {
		return `${format(date.from, 'LLL dd, y HH:mm')} - ${format(
			date.to,
			'LLL dd, y HH:mm',
		)}`
	}

	return format(date.from, 'LLL dd, y HH:mm')
}

function toDateTimeLocalValue(date?: Date) {
	if (!date) return ''

	return format(date, "yyyy-MM-dd'T'HH:mm")
}

function fromDateTimeLocalValue(value: string) {
	if (!value) return undefined

	const [datePart, timePart] = value.split('T')
	const [year, month, day] = datePart.split('-').map(Number)
	const [hours, minutes] = timePart.split(':').map(Number)

	return new Date(year, month - 1, day, hours, minutes)
}

function getInitialDateRange(
	loaderData: ReturnType<typeof useLoaderData<typeof loader>>,
) {
	if (loaderData.startDate || loaderData.endDate) {
		const from = loaderData.startDate
			? new Date(loaderData.startDate)
			: undefined
		const to = loaderData.endDate ? new Date(loaderData.endDate) : undefined
		return {
			from: from && Number.isFinite(from.getTime()) ? from : undefined,
			to: to && Number.isFinite(to.getTime()) ? to : undefined,
		}
	}

	const data = loaderData.sensors?.[0]?.data ?? []

	if (data.length === 0) return undefined

	const timestamps = data
		.map((measurement) => new Date(measurement.time!).getTime())
		.filter(Number.isFinite)

	if (timestamps.length === 0) return undefined

	return {
		from: new Date(Math.min(...timestamps)),
		to: new Date(Math.max(...timestamps)),
	}
}

export function DateRangeFilter({ compact = false }: { compact?: boolean }) {
	const loaderData = useLoaderData<typeof loader>()
	const [searchParams, setSearchParams] = useSearchParams()
	const location = useLocation()
	const navigate = useNavigate()
	const navigation = useNavigation()
	const { t, i18n } = useTranslation('graph')
	const inputId = useId()

	const dateFnsLocale: Locale = i18n.language.startsWith('de') ? de : enGB

	const dateTimeRanges = useMemo(() => {
		return getDateTimeRanges(dateFnsLocale)
	}, [dateFnsLocale])

	const [open, setOpen] = useState(false)
	const [choice, setChoice] = useState<string>()

	const initialDateRange = useMemo(() => {
		return getInitialDateRange(loaderData)
	}, [loaderData])

	const [date, setDate] = useState<DateRange | undefined>(initialDateRange)
	const hasCompactDraft = compact && open && choice !== undefined

	useEffect(() => {
		if (hasCompactDraft) return
		setDate(initialDateRange)
	}, [initialDateRange, hasCompactDraft])

	useEffect(() => {
		if (compact) return

		const down = (e: KeyboardEvent) => {
			if (e.key === 'd' && (e.metaKey || e.ctrlKey)) {
				e.preventDefault()
				setOpen((open) => !open)
			}
		}

		document.addEventListener('keydown', down)

		return () => {
			document.removeEventListener('keydown', down)
		}
	}, [compact])

	function handleFromChange(value: string) {
		setDate((previousDate) => ({
			from: fromDateTimeLocalValue(value),
			to: previousDate?.to,
		}))
	}

	function handleToChange(value: string) {
		setDate((previousDate) => ({
			from: previousDate?.from,
			to: fromDateTimeLocalValue(value),
		}))
	}

	function applyDateRange() {
		const nextSearchParams = new URLSearchParams(searchParams)

		if (date?.from) {
			nextSearchParams.set('date_from', date.from.toISOString())
		} else {
			nextSearchParams.delete('date_from')
		}

		if (date?.to) {
			nextSearchParams.set('date_to', date.to.toISOString())
		} else {
			nextSearchParams.delete('date_to')
		}

		if (compact) {
			void navigate(
				{
					pathname: location.pathname,
					search: nextSearchParams.toString(),
					hash: location.hash,
				},
				{ replace: true, preventScrollReset: true },
			)
		} else {
			setSearchParams(nextSearchParams)
		}
		setOpen(false)
	}

	function choosePreset(preset: DateTimeRange) {
		setDate(preset.convert())
		setChoice(preset.id)
	}

	function onCompactOpenChange(nextOpen: boolean) {
		if (nextOpen) {
			setDate(initialDateRange)
			setChoice(undefined)
		}
		setOpen(nextOpen)
	}

	const isInvalidRange = Boolean(date?.from && date?.to && date.from > date.to)
	const dateFields = (
		<div className="grid gap-3 p-3">
			<div className="grid min-w-0 gap-1.5">
				<label
					htmlFor={`${inputId}-from`}
					className="text-muted-foreground text-xs font-medium"
				>
					{t('from')}
				</label>
				<Input
					id={`${inputId}-from`}
					type="datetime-local"
					className={compact ? 'h-11 min-w-0 px-2 text-base' : undefined}
					value={toDateTimeLocalValue(date?.from)}
					onChange={(event) => handleFromChange(event.target.value)}
				/>
			</div>
			<div className="grid min-w-0 gap-1.5">
				<label
					htmlFor={`${inputId}-to`}
					className="text-muted-foreground text-xs font-medium"
				>
					{t('to')}
				</label>
				<Input
					id={`${inputId}-to`}
					type="datetime-local"
					className={compact ? 'h-11 min-w-0 px-2 text-base' : undefined}
					value={toDateTimeLocalValue(date?.to)}
					onChange={(event) => handleToChange(event.target.value)}
				/>
			</div>
			{isInvalidRange && (
				<p role="alert" className="text-destructive text-xs">
					{t('start_before_end_error')}
				</p>
			)}
		</div>
	)

	if (compact) {
		const summaryFormat = new Intl.DateTimeFormat(i18n.language, {
			day: 'numeric',
			month: 'short',
			hour: 'numeric',
			minute: '2-digit',
		})
		const summary =
			initialDateRange?.from && initialDateRange.to
				? initialDateRange.from <= initialDateRange.to
					? summaryFormat.formatRange(
							initialDateRange.from,
							initialDateRange.to,
						)
					: t('pick_range')
				: initialDateRange?.from || initialDateRange?.to
					? summaryFormat.format(initialDateRange.from ?? initialDateRange.to)
					: t('pick_range')
		const renderPreset = (preset: DateTimeRange) => (
			<Button
				key={preset.id}
				type="button"
				variant={choice === preset.id ? 'default' : 'outline'}
				aria-pressed={choice === preset.id}
				className="h-auto min-h-11 justify-start px-2 text-left whitespace-normal"
				onClick={() => choosePreset(preset)}
			>
				{t(preset.labelKey)}
			</Button>
		)

		return (
			<Dialog.Root open={open} onOpenChange={onCompactOpenChange}>
				<Dialog.Trigger asChild>
					<Button
						type="button"
						variant="outline"
						className="h-11 w-full min-w-0 justify-start overflow-hidden px-2"
					>
						<CalendarIcon aria-hidden="true" />
						<span>{t('time_range')}</span>
						<span className="text-muted-foreground min-w-0 truncate text-xs font-normal">
							{summary}
						</span>
					</Button>
				</Dialog.Trigger>
				<Dialog.Content
					aria-describedby={undefined}
					className="bg-background text-foreground absolute inset-0 z-50 flex min-h-0 flex-col overflow-hidden rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
				>
					<Dialog.Title className="flex min-h-12 shrink-0 items-center border-b px-4 font-semibold">
						{t('time_range')}
					</Dialog.Title>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
						<div
							role="group"
							aria-label={t('quick_ranges')}
							className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2"
						>
							{dateTimeRanges
								.filter((preset) => commonPresets.has(preset.id))
								.map(renderPreset)}
							<Button
								type="button"
								variant={choice === 'custom' ? 'default' : 'outline'}
								aria-expanded={choice === 'custom'}
								aria-controls={`${inputId}-custom`}
								className="h-auto min-h-11 justify-start px-2 text-left whitespace-normal"
								onClick={() => setChoice('custom')}
							>
								{t('custom_range')}
							</Button>
						</div>
						<div id={`${inputId}-custom`} hidden={choice !== 'custom'}>
							{dateFields}
						</div>
						<details className="mt-2">
							<summary className="min-h-11 cursor-pointer py-3">
								{t('more_ranges')}
							</summary>
							<div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
								{dateTimeRanges
									.filter((preset) => !commonPresets.has(preset.id))
									.map(renderPreset)}
							</div>
						</details>
						{(loaderData.startDate || loaderData.endDate) && (
							<Button
								type="button"
								variant="ghost"
								aria-pressed={choice === 'default'}
								className="h-11 px-2"
								onClick={() => {
									setDate(undefined)
									setChoice('default')
								}}
							>
								{t('reset_range')}
							</Button>
						)}
					</div>
					<footer className="flex shrink-0 justify-between gap-2 border-t p-3">
						<Dialog.Close asChild>
							<Button type="button" variant="ghost" className="h-11">
								{t('cancel')}
							</Button>
						</Dialog.Close>
						<Button
							type="button"
							className="h-11"
							onClick={applyDateRange}
							disabled={
								navigation.state !== 'idle' ||
								isInvalidRange ||
								(choice !== 'default' && (!choice || !date?.from || !date.to))
							}
						>
							{t('apply')}
						</Button>
					</footer>
				</Dialog.Content>
			</Dialog.Root>
		)
	}

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					variant="outline"
					size="sm"
					className="no-drag h-8 max-w-full min-w-0 justify-start gap-2 px-2.5 font-normal"
				>
					<CalendarIcon className="h-4 w-4" />

					<span className="hidden sm:inline">{t('time_range')}</span>

					<Separator orientation="vertical" className="mx-1 h-4" />

					<Badge
						variant="secondary"
						className="max-w-[320px] min-w-0 truncate rounded-sm px-1 font-normal"
					>
						{formatDateRange(t, date)}
					</Badge>
				</Button>
			</PopoverTrigger>

			<PopoverContent
				className="no-drag z-50 flex max-h-(--radix-popover-content-available-height) w-90 max-w-[calc(100vw-2rem)] flex-col p-0"
				align="start"
				side="bottom"
			>
				<div className="flex min-h-0 flex-col rounded-md bg-white text-zinc-950 shadow-md ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-50 dark:ring-zinc-700">
					<div className="min-h-0 overflow-y-auto overscroll-contain">
						{dateFields}

						<Separator />

						<Command>
							<CommandInput placeholder={t('search_quick_range')} />

							<CommandList className="max-h-60 overflow-auto">
								<CommandEmpty>{t('time_range_not_found')}</CommandEmpty>

								<CommandGroup>
									{dateTimeRanges.map((dateTimeRange) => {
										const label = t(dateTimeRange.labelKey)

										return (
											<CommandItem
												key={dateTimeRange.id}
												value={label}
												keywords={[dateTimeRange.id]}
												onSelect={() => {
													choosePreset(dateTimeRange)
												}}
											>
												<span>{label}</span>
											</CommandItem>
										)
									})}
								</CommandGroup>
							</CommandList>
						</Command>
					</div>

					<div className="flex shrink-0 items-center justify-end gap-2 border-t p-3 dark:border-zinc-700">
						<Button
							variant="ghost"
							size="sm"
							type="button"
							onClick={() => setDate(undefined)}
						>
							{t('clear')}
						</Button>

						<Button
							size="sm"
							type="button"
							onClick={applyDateRange}
							disabled={isInvalidRange || (!date?.from && !date?.to)}
						>
							{t('apply')}
						</Button>
					</div>
				</div>
			</PopoverContent>
		</Popover>
	)
}
