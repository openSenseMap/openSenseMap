'use client'

import {
	createColumnHelper,
	type Column,
	type ColumnDef,
	sortFn_basic,
} from '@tanstack/react-table'
import {
	ArrowDown,
	ArrowUp,
	ArrowUpDown,
	Ellipsis,
	LucideMapPin,
} from 'lucide-react'
import { type UseTranslationResponse } from 'react-i18next'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { type Device } from '~/db/schema'
import { DeviceIdCell } from './device-id-cell'
import { type CustomTableFeatures } from './data-table'

export type SenseBox = {
	id: string
	name: string
	exposure: Device['exposure']
	createdAt: Date
	archivedAt: Date | null
	model: Device['model']
	sensorCount: number
	lastMeasurementAt: Date | null
}

function SortableHeader({
	column,
	label,
}: {
	column: Pick<
		Column<CustomTableFeatures, SenseBox, unknown>,
		'getIsSorted' | 'toggleSorting'
	>
	label: string
}) {
	const sorted = column.getIsSorted()
	const SortIcon =
		sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown

	return (
		<Button
			variant="ghost"
			onClick={() => column.toggleSorting(sorted === 'asc')}
			className="pl-0 dark:text-white"
		>
			{label}
			<SortIcon className="ml-2 h-4 w-4" aria-hidden="true" />
		</Button>
	)
}

export function getColumns(
	useTranslation: UseTranslationResponse<'data-table', any>,
	hydrated: boolean,
	opts?: { isOwner?: boolean },
): ColumnDef<CustomTableFeatures, SenseBox, unknown>[] {
	const { t, i18n } = useTranslation
	const isOwner = opts?.isOwner ?? false

	const columnHelper = createColumnHelper<CustomTableFeatures, SenseBox>()
	const activityColumns = isOwner
		? columnHelper.columns([
				columnHelper.accessor(
					(device) => {
						if (device.lastMeasurementAt === null) return undefined
						const date = new Date(device.lastMeasurementAt)
						return Number.isFinite(date.getTime()) ? date : undefined
					},
					{
						id: 'lastMeasurementAt',
						sortFn: 'datetime',
						sortUndefined: 'last',
						header: ({ column }) => (
							<SortableHeader column={column} label={t('last_measurement')} />
						),
						cell: ({ getValue }) => {
							const date = getValue()
							if (date === undefined) return t('no_measurements')
							if (!hydrated) return null
							return (
								<time
									className="whitespace-nowrap"
									dateTime={date.toISOString()}
								>
									{date.toLocaleString(i18n.language, {
										dateStyle: 'short',
										timeStyle: 'short',
									})}
								</time>
							)
						},
					},
				),
				columnHelper.accessor('sensorCount', {
					sortFn: sortFn_basic,
					header: ({ column }) => (
						<SortableHeader column={column} label={t('sensor_count')} />
					),
					cell: ({ getValue }) => getValue().toLocaleString(i18n.language),
				}),
			])
		: []

	return columnHelper.columns([
		columnHelper.accessor('name', {
			header: ({ column }) => (
				<SortableHeader column={column} label={t('name')} />
			),
			cell: ({ row }) => {
				const device = row.original
				const isArchived = !!device.archivedAt

				return (
					<div className="flex items-center gap-2">
						{isOwner ? (
							<Link
								to={
									isArchived
										? `/device/${device.id}/overview`
										: `/device/${device.id}/edit/general`
								}
								prefetch="intent"
								className="text-primary font-medium underline-offset-4 hover:underline"
							>
								{device.name}
							</Link>
						) : (
							<span
								className={
									isArchived
										? 'text-muted-foreground line-through opacity-70'
										: undefined
								}
							>
								{device.name}
							</span>
						)}
						{isArchived ? (
							<span className="text-muted-foreground rounded-md border px-2 py-0.5 text-xs">
								{t('archived')}
							</span>
						) : null}
					</div>
				)
			},
		}),
		columnHelper.accessor('createdAt', {
			sortFn: 'datetime',
			header: ({ column }) => (
				<SortableHeader column={column} label={t('createdAt')} />
			),
			cell: ({ row }) => {
				const date = new Date(row.getValue('createdAt'))
				return <div>{hydrated && date.toLocaleDateString(i18n.language)}</div>
			},
		}),
		columnHelper.accessor('exposure', {
			header: ({ column }) => (
				<SortableHeader column={column} label={t('exposure')} />
			),
			cell: ({ row }) => {
				const exposure = row.original.exposure
				return <div>{t(`exposure_values.${exposure}`)}</div>
			},
		}),
		...activityColumns,
		columnHelper.accessor('id', {
			header: () => (
				<div className="text-muted-foreground pl-0">{t('device_id')}</div>
			),
			cell: ({ row }) => {
				const device = row.original

				return (
					<DeviceIdCell
						deviceId={device.id}
						copyLabel={t('copy_id')}
						copiedLabel={t('copied')}
					/>
				)
			},
		}),
		columnHelper.display({
			id: 'actions',
			header: () => (
				<div className="text-center dark:text-white">{t('actions')}</div>
			),
			cell: ({ row }) => {
				const device = row.original
				const isArchived = !!device.archivedAt

				if (isOwner)
					return (
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button variant="ghost" className="h-8 w-8 p-0">
									<span className="sr-only">Open menu</span>
									<Ellipsis className="h-4 w-4" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent
								align="end"
								className="dark:bg-dark-background dark:text-dark-text"
							>
								<DropdownMenuLabel>{t('actions')}</DropdownMenuLabel>
								<DropdownMenuSeparator />
								<DropdownMenuItem asChild>
									<Link to={`/device/${device.id}/overview`} prefetch="intent">
										{t('overview')}
									</Link>
								</DropdownMenuItem>
								<DropdownMenuItem disabled={isArchived} asChild>
									<Link to={`/explore/${device.id}`} prefetch="intent">
										{t('show_on_map')}
									</Link>
								</DropdownMenuItem>
								<DropdownMenuItem disabled={isArchived} asChild={!isArchived}>
									{isArchived ? (
										<span>{t('edit')}</span>
									) : (
										<Link
											to={`/device/${device.id}/edit/general`}
											prefetch="intent"
										>
											{t('edit')}
										</Link>
									)}
								</DropdownMenuItem>
								<DropdownMenuItem disabled={isArchived} asChild={!isArchived}>
									{isArchived ? (
										<span>{t('data_upload')}</span>
									) : (
										<Link
											to={`/device/${device.id}/dataupload`}
											prefetch="intent"
										>
											{t('data_upload')}
										</Link>
									)}
								</DropdownMenuItem>
								{((device.model?.toLowerCase() ?? '').indexOf('sensebox') >=
									0 ||
									(device.model?.toLowerCase() ?? '').indexOf('home') >= 0) && (
									<DropdownMenuItem disabled={isArchived} asChild>
										<a
											href="https://sensebox.de/de/go-home"
											target="_blank"
											rel="noopener noreferrer"
										>
											{t('support')}
										</a>
									</DropdownMenuItem>
								)}
								<DropdownMenuItem
									onClick={() => navigator.clipboard.writeText(device.id)}
									className="cursor-pointer"
								>
									{t('copy_id')}
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					)
				else
					return (
						<Link
							to={`/explore/${device.id}`}
							prefetch="intent"
							title={t('show_on_map')}
						>
							<span className="sr-only">Show on map</span>
							<LucideMapPin className="h-4 w-4" />
						</Link>
					)
			},
		}),
	])
}
