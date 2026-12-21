import { Bell } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useFetcher } from 'react-router'
import { Button } from './ui/button'

export function NotificationBell() {
	const { t } = useTranslation('notifications')
	const { data, load } = useFetcher<{ unread: number }>()
	useEffect(() => {
		const refresh = () => {
			if (!document.hidden) void load('/resources/notifications')
		}
		refresh()
		const timer = setInterval(refresh, 60_000)
		document.addEventListener('visibilitychange', refresh)
		return () => {
			clearInterval(timer)
			document.removeEventListener('visibilitychange', refresh)
		}
	}, [load])
	const count = data?.unread ?? 0
	return (
		<Button
			variant="topbar"
			size="topbarIcon"
			className="pointer-events-auto relative shrink-0"
			asChild
		>
			<Link
				to="/settings/notifications"
				aria-label={t('unread', { count })}
				title={t('heading')}
			>
				<Bell />
				{count > 0 && (
					<span className="bg-light-green absolute -top-1 -right-1 min-w-4 rounded-full px-1 text-center text-xs text-white">
						{count > 99 ? '99+' : count}
					</span>
				)}
			</Link>
		</Button>
	)
}
