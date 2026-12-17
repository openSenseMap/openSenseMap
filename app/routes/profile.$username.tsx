import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { redirect, useFetcher } from 'react-router'
import { type Route } from './+types/profile.$username'
import { type loader as measurementEstimateLoader } from './resources.profile-measurement-estimate.$userId'
import { getColumns } from '~/components/mydevices/dt/columns'
import {
	type CustomTableFeatures,
	DataTable,
} from '~/components/mydevices/dt/data-table'
import { NavBar } from '~/components/nav-bar'
import { Avatar, AvatarFallback, AvatarImage } from '~/components/ui/avatar'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import Spinner from '~/components/spinner'
import { getPublicDeviceSchemasForUser } from '~/db/models/device-schema.server'
import {
	getProfileByUserId,
	getProfileByUsername,
	getProfileDeviceStats,
	getProfileSensorCount,
} from '~/db/models/profile.server'
import { formatCount } from '~/lib/numbers'
import { shouldRevalidateExceptRootPreferences } from '~/lib/root-preference-revalidation'
import { getInitials } from '~/lib/strings'
import { cn } from '~/lib/utils'
import { getLoginId, getUserId } from '~/services/session-service.server'
import { claimDevice } from '~/services/transfer-service.server'
import { userNameFromURl } from '~/services/user-service.server'
import { useHydrated } from '~/hooks/use-hydrated'
import { type ColumnDef, type RowData } from '@tanstack/react-table'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '~/components/ui/tooltip'
import { InfoIcon } from 'lucide-react'

export { shouldRevalidateExceptRootPreferences as shouldRevalidate }

type ActionData = {
	success: boolean
	message?: string
	error?: string
	claimedBoxId?: string
}

export async function loader({ params, request }: Route.LoaderArgs) {
	const requestingUserId = await getUserId(request)

	const username = userNameFromURl(params.username as string)
	if (!username) {
		return {
			profile: null,
			requestingUserId,
			loginId: null,
			sensorsCount: 0,
			deviceStats: [],
			deviceSchemas: [],
		}
	}

	const profile = await getProfileByUsername(username)

	if (!profile) return redirect('/explore')

	// Block access only if private AND not the owner
	if (!profile.public && requestingUserId !== profile.userId) {
		return redirect('/explore')
	}

	const isOwner = requestingUserId === profile.userId
	const deviceIds = profile.user?.devices.map((device) => device.id) ?? []
	const [deviceSchemas, sensorsCount, deviceStats, loginId] = await Promise.all(
		[
			getPublicDeviceSchemasForUser(profile.userId),
			isOwner ? 0 : getProfileSensorCount(deviceIds),
			isOwner ? getProfileDeviceStats(deviceIds) : [],
			isOwner ? getLoginId(request) : null,
		],
	)

	return {
		profile,
		requestingUserId,
		loginId,
		sensorsCount,
		deviceStats,
		deviceSchemas,
	}
}

export async function action({ request, params }: Route.ActionArgs) {
	const userId = await getUserId(request)
	if (!userId) return redirect('/')

	const username = params.username
	if (!username) {
		return {
			success: false,
			error: 'Missing username.',
		} satisfies ActionData
	}

	const profile = await getProfileByUserId(userId)
	if (!profile || profile.userId !== userId) {
		return {
			success: false,
			error: 'You can only claim a device from your own profile page.',
		} satisfies ActionData
	}

	const formData = await request.formData()
	const intent = formData.get('intent')?.toString()
	const token = formData.get('token')?.toString().trim()

	if (intent !== 'claim-device') {
		return {
			success: false,
			error: 'Unknown action.',
		} satisfies ActionData
	}

	if (!token) {
		return {
			success: false,
			error: 'Please enter a transfer token.',
		} satisfies ActionData
	}

	try {
		const result = await claimDevice(userId, token)

		return {
			success: true,
			message: result.message,
			claimedBoxId: result.boxId,
		} satisfies ActionData
	} catch (err) {
		const message =
			err instanceof Error ? err.message : 'Failed to claim device.'

		return {
			success: false,
			error: message,
		} satisfies ActionData
	}
}

export default function ProfilePage({ loaderData }: Route.ComponentProps) {
	const {
		profile,
		requestingUserId,
		loginId,
		sensorsCount,
		deviceStats,
		deviceSchemas,
	} = loaderData
	const measurementFetcher = useFetcher<typeof measurementEstimateLoader>()
	const profileUserId = profile?.userId
	const isOwner = !!profileUserId && requestingUserId === profileUserId
	const measurementData = measurementFetcher.data
	const estimatedMeasurementCount =
		measurementData && measurementData.userId === profileUserId
			? measurementData.estimatedMeasurementCount
			: profileUserId
				? undefined
				: 0

	// `load` is stable across fetcher state changes, unlike the fetcher object
	// itself, so depending on it avoids re-requesting after each load.
	const loadMeasurementEstimate = measurementFetcher.load

	useEffect(() => {
		if (profileUserId && !isOwner) {
			void loadMeasurementEstimate(
				`/resources/profile-measurement-estimate/${encodeURIComponent(profileUserId)}`,
			)
		}
	}, [profileUserId, isOwner, loadMeasurementEstimate])

	const { t, i18n } = useTranslation('profile')
	const columnsTranslation = useTranslation('data-table')
	const hydrated = useHydrated()

	const columns = useMemo(
		() =>
			getColumns(columnsTranslation, hydrated, { isOwner }) as ColumnDef<
				CustomTableFeatures,
				RowData,
				unknown
			>[],
		[columnsTranslation, hydrated, isOwner],
	)
	const profileDevices = profile?.user?.devices
	const devices = useMemo(() => {
		const statsByDeviceId = new Map(
			deviceStats.map((stats) => [stats.id, stats]),
		)
		return (profileDevices ?? []).map((device) => {
			const stats = statsByDeviceId.get(device.id)
			return {
				...device,
				sensorCount: stats?.sensorCount ?? 0,
				lastMeasurementAt: stats?.lastMeasurementAt ?? null,
			}
		})
	}, [profileDevices, deviceStats])

	return (
		<div className="bg-background text-foreground min-h-screen">
			<NavBar />
			<div
				className={cn(
					'flex w-full flex-col gap-6 p-4 sm:p-6 lg:gap-8 lg:p-8 lg:pt-4',
					!isOwner && 'lg:flex-row',
				)}
			>
				<div
					className={cn(
						'border-border bg-card text-card-foreground flex w-full min-w-0 flex-col gap-6 rounded-xl border p-4 shadow-sm sm:p-6',
						!isOwner && 'lg:w-1/3',
					)}
				>
					<div className="flex items-center gap-4">
						<Avatar className="h-16 w-16 shrink-0">
							{profile?.image ? (
								<AvatarImage
									className="aspect-auto h-full w-full rounded-full object-cover"
									src={`/resources/profile-image/${profile.id}?v=${encodeURIComponent(profile.image)}`}
								/>
							) : null}
							<AvatarFallback>
								{getInitials(profile?.displayName ?? '')}
							</AvatarFallback>
						</Avatar>
						<div className="min-w-0">
							<h3 className="text-title text-2xl font-semibold wrap-break-word">
								{profile?.displayName || ''}
							</h3>
							<h4 className="text-foreground text-lg wrap-break-word">
								{profile?.user?.name || ''}
							</h4>
							<p className="text-muted-foreground text-sm">
								{t('user_since')}{' '}
								{hydrated &&
									new Date(profile?.user?.createdAt || '').toLocaleDateString(
										i18n.language,
									)}
							</p>
						</div>
					</div>

					{!isOwner && (
						<div className="grid grid-cols-2 gap-4 md:pt-6">
							<div className="border-border bg-muted/60 flex flex-col items-center rounded-lg border p-4">
								<span className="text-primary text-2xl font-bold">
									{formatCount(profile?.user?.devices.length || 0)}
								</span>
								<span className="text-sm text-gray-500 dark:text-gray-400">
									{t('devices')}
								</span>
							</div>
							<div className="border-border bg-muted/60 flex flex-col items-center rounded-lg border p-4">
								<span className="text-primary text-2xl font-bold">
									{formatCount(sensorsCount)}
								</span>
								<span className="text-sm text-gray-500 dark:text-gray-400">
									{t('sensors')}
								</span>
							</div>
							<div className="border-border bg-muted/60 flex flex-col items-center rounded-lg border p-4">
								<div
									className="text-primary text-2xl font-bold"
									title={t('measurements_estimate_hint')}
								>
									{estimatedMeasurementCount === undefined ? (
										<div role="status" aria-label={t('loading_measurements')}>
											<Spinner />
										</div>
									) : estimatedMeasurementCount === null ? (
										'—'
									) : (
										`≈${formatCount(estimatedMeasurementCount)}`
									)}
								</div>
								<div className="flex flex-row items-center gap-1 text-sm text-gray-500 dark:text-gray-400">
									{t('measurements')}
									<Tooltip>
										<TooltipTrigger aria-label={t('measurements')}>
											<InfoIcon className="text-muted-foreground h-4 w-4" />
										</TooltipTrigger>
										<TooltipContent className="max-w-[32ch]">
											<p>{t('measurements_estimate_hint')}</p>
										</TooltipContent>
									</Tooltip>
								</div>
							</div>
						</div>
					)}
				</div>

				<div
					className={cn(
						'flex w-full max-w-full min-w-0 flex-col gap-6',
						!isOwner && 'lg:w-2/3',
					)}
				>
					<div className="border-border bg-card text-card-foreground max-w-full min-w-0 overflow-hidden rounded-xl border p-4 shadow-sm sm:p-6">
						<div className="text-primary mb-4 text-2xl font-semibold sm:text-3xl">
							{t('devices')}
						</div>

						{profileDevices && (
							<DataTable
								key={`${profile?.id}:${isOwner ? (loginId ?? 'owner') : 'public'}`}
								columns={columns}
								data={devices}
								ownerId={isOwner ? profileUserId : undefined}
								loginId={loginId}
								getRowClassName={(device) =>
									device.archivedAt
										? 'opacity-60 bg-slate-100 dark:bg-slate-900/40'
										: ''
								}
							/>
						)}
					</div>

					{deviceSchemas.length > 0 && (
						<div className="border-border bg-card text-card-foreground min-w-0 rounded-xl border p-4 shadow-sm sm:p-6">
							<div className="text-primary mb-4 text-2xl font-semibold sm:text-3xl">
								{t('device_schemas')}
							</div>
							<div className="space-y-3">
								{deviceSchemas.map((schema) => (
									<div
										key={schema.versionId}
										className="border-border bg-muted/40 flex flex-col gap-3 rounded-lg border p-4 md:flex-row md:items-center md:justify-between"
									>
										<div className="space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<h3 className="font-medium">{schema.name}</h3>
												<Badge variant="secondary">v{schema.version}</Badge>
												<Badge variant="outline">
													{schema.content.sensors.length} {t('sensors')}
												</Badge>
											</div>
											{schema.description && (
												<p className="text-muted-foreground text-sm">
													{schema.description}
												</p>
											)}
										</div>
										<Button asChild variant="outline">
											<a href={`/resources/device-schema/${schema.versionId}`}>
												{t('download')}
											</a>
										</Button>
									</div>
								))}
							</div>
						</div>
					)}
				</div>
			</div>
		</div>
	)
}
