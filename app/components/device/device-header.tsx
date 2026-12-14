import { Copy, CopyCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '~/components/ui/button'
import { toast } from '~/components/ui/use-toast'
import { type Device } from '~/db/schema'
import { useCopyToClipboard } from '~/hooks/use-copy-to-clipboard'
import { cn } from '~/lib/utils'

export function DeviceHeader({
	device,
	compact = false,
	className,
}: {
	device: Pick<Device, 'id' | 'name'>
	compact?: boolean
	className?: string
}) {
	const { t } = useTranslation('data-table')
	const { copiedValue, copyToClipboard } = useCopyToClipboard()
	const copied = copiedValue === device.id
	const copyLabel = t(copied ? 'copied' : 'copy_id')

	async function copyDeviceId() {
		try {
			if (await copyToClipboard(device.id)) {
				toast({ title: t('copied'), variant: 'success' })
			}
		} catch {
			toast({ title: t('copy_id_failed'), variant: 'destructive' })
		}
	}

	return (
		<header className={cn('min-w-0', className)}>
			<h2
				className={cn(
					'text-foreground leading-tight font-semibold wrap-break-word',
					compact ? 'line-clamp-2 text-xl' : 'text-2xl sm:text-3xl',
				)}
				title={compact ? device.name : undefined}
			>
				{device.name}
			</h2>
			<div className="text-muted-foreground flex min-w-0 items-center gap-1">
				<code className="min-w-0 text-xs break-all">{device.id}</code>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					className="shrink-0"
					aria-label={copyLabel}
					title={copyLabel}
					onClick={copyDeviceId}
				>
					{copied ? (
						<CopyCheck aria-hidden="true" />
					) : (
						<Copy aria-hidden="true" />
					)}
				</Button>
			</div>
		</header>
	)
}
