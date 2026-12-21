import {
	Bell,
	BellRing,
	Check,
	CheckCheck,
	Pause,
	Play,
	Trash2,
} from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { data, Link, useFetcher, useRevalidator } from 'react-router'
import { type Route } from './+types/settings.notifications'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { ThresholdDialog } from '~/components/threshold-dialog'
import {
	listEvents,
	listRules,
	manageRule,
	markRead,
	saveRule,
} from '~/db/models/threshold.server'
import { freshnessMs, ruleInput } from '~/lib/threshold'
import { requireUserId } from '~/services/session-service.server'

export async function loader({ request }: Route.LoaderArgs) {
	const userId = await requireUserId(request)
	const [rules, events] = await Promise.all([
		listRules(userId),
		listEvents(userId),
	])
	return { rules, events, staleBefore: Date.now() - freshnessMs }
}

export async function action({ request }: Route.ActionArgs) {
	const userId = await requireUserId(request)
	if (request.method !== 'POST') return data({ error: 'invalid' }, 405)
	const form = Object.fromEntries(await request.formData())
	const id =
		typeof form.id === 'string' && form.id.length > 0 ? form.id : undefined
	const intent = form.intent
	if (intent === 'create' || (intent === 'edit' && id)) {
		const result = ruleInput.safeParse(form)
		if (!result.success) return data({ error: 'invalid' }, 400)
		const error = await saveRule(
			userId,
			result.data,
			intent === 'edit' ? id : undefined,
		)
		if (error) return data({ error }, 400)
	} else if (
		id &&
		(intent === 'pause' || intent === 'resume' || intent === 'delete')
	) {
		await manageRule(userId, id, intent)
	} else if (intent === 'readAll' || (intent === 'read' && id)) {
		await markRead(userId, intent === 'read' ? id : undefined)
	} else {
		return data({ error: 'invalid' }, 400)
	}
	return { error: null }
}

const icons = {
	pause: Pause,
	resume: Play,
	delete: Trash2,
	read: Check,
	readAll: CheckCheck,
}

function ActionButton({
	intent,
	id,
	label,
}: {
	intent: keyof typeof icons
	id?: string
	label?: string
}) {
	const { t } = useTranslation('notifications')
	const fetcher = useFetcher<typeof action>()
	const Icon = icons[intent]
	const title = [t(intent), label].filter(Boolean).join(' · ')
	return (
		<fetcher.Form
			method="post"
			onSubmit={(e) => {
				if (intent === 'delete' && !window.confirm(t('deleteConfirm')))
					e.preventDefault()
			}}
		>
			{id && <input type="hidden" name="id" value={id} />}
			<Button
				name="intent"
				value={intent}
				type="submit"
				variant="ghost"
				size={intent === 'readAll' ? 'sm' : 'icon-lg'}
				disabled={fetcher.state !== 'idle'}
				aria-label={title}
				title={title}
			>
				<Icon />
				{intent === 'readAll' && title}
			</Button>
		</fetcher.Form>
	)
}

export default function NotificationsPage({
	loaderData: { rules, events, staleBefore },
}: Route.ComponentProps) {
	const { t, i18n } = useTranslation('notifications')
	const { revalidate } = useRevalidator()
	useEffect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) void revalidate()
		}, 60_000)
		return () => clearInterval(timer)
	}, [revalidate])
	const format = new Intl.NumberFormat(i18n.language, {
		maximumSignificantDigits: 12,
	})
	const date = new Intl.DateTimeFormat(i18n.language, {
		dateStyle: 'medium',
		timeStyle: 'short',
		timeZone: 'UTC',
	})
	return (
		<div className="space-y-7">
			<section className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="text-xl font-semibold">{t('heading')}</h2>
					{events.length > 0 && <ActionButton intent="readAll" />}
				</div>
				<Card className="divide-y">
					{!events.length && (
						<div className="text-muted-foreground flex flex-col items-center gap-2 p-6 text-center text-sm">
							<Bell />
							{t('emptyHistory')}
						</div>
					)}
					{events.map((item) => (
						<div key={item.id} className="flex items-center gap-3 p-4 text-sm">
							{item.kind === 'triggered' ? (
								<BellRing className="size-5 shrink-0 text-[#b45309] dark:text-[#fbbf24]" />
							) : (
								<CheckCheck className="text-light-green dark:text-dark-green size-5 shrink-0" />
							)}
							<div className="min-w-0 grow">
								<div className="flex flex-wrap items-center gap-2">
									<Link
										className="min-w-0 font-medium wrap-anywhere hover:underline"
										to={'/explore/' + item.deviceId + '/' + item.sensorId}
									>
										{item.name} · {item.title}
									</Link>
									{!item.readAt && (
										<Badge variant="secondary">{t('new')}</Badge>
									)}
								</div>
								<p>
									{t(item.kind)} · {format.format(item.value)} {item.unit}
								</p>
								<p className="text-muted-foreground text-xs">
									{t(item.direction)} {format.format(item.threshold)}{' '}
									{item.unit} ·{' '}
									<time dateTime={item.time.toISOString()}>
										{date.format(item.time)} UTC
									</time>
								</p>
							</div>
							{!item.readAt && (
								<ActionButton intent="read" id={item.id} label={item.title} />
							)}
						</div>
					))}
				</Card>
				{events.length === 50 && (
					<p className="text-muted-foreground text-xs">{t('latest')}</p>
				)}
			</section>
			<section className="space-y-3">
				<h2 className="text-lg font-semibold">{t('rules')}</h2>
				<p className="text-muted-foreground text-sm">
					{t('hint')}{' '}
					<Link className="text-foreground underline" to="/explore">
						{t('explore')}
					</Link>
				</p>
				{rules.map((rule) => {
					const status = !rule.available
						? 'unavailable'
						: !rule.enabled
							? 'paused'
							: rule.cursor.getTime() < staleBefore
								? 'stale'
								: rule.phase
					return (
						<Card
							key={rule.id}
							className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
						>
							<div className="min-w-0 space-y-1">
								{rule.deviceId && (
									<Link
										className="font-semibold wrap-anywhere hover:underline"
										to={'/explore/' + rule.deviceId + '/' + rule.sensorId}
									>
										{rule.name} · {rule.title}
									</Link>
								)}
								<p>
									{t(rule.direction)} {format.format(rule.threshold)}{' '}
									{rule.unit} · {t(rule.email ? 'both' : 'inApp')}
								</p>
								<Badge variant={status === 'active' ? 'default' : 'secondary'}>
									{t(status)}
								</Badge>
							</div>
							<div className="flex items-center">
								{rule.available &&
									rule.name !== null &&
									rule.title !== null && (
										<>
											<ThresholdDialog
												sensorId={rule.sensorId}
												name={rule.name}
												title={rule.title}
												unit={rule.unit}
												rule={rule}
											/>
											<ActionButton
												intent={rule.enabled ? 'pause' : 'resume'}
												id={rule.id}
												label={rule.title}
											/>
										</>
									)}
								<ActionButton
									intent="delete"
									id={rule.id}
									label={rule.title ?? undefined}
								/>
							</div>
						</Card>
					)
				})}
			</section>
		</div>
	)
}
