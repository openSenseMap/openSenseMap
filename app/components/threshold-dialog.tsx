import { BellPlus, Pencil } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useFetcher } from 'react-router'
import { Button } from './ui/button'
import {
	Dialog,
	DialogTrigger,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
	DialogFooter,
} from './ui/dialog'
import { Input } from './ui/input'
import { toast } from './ui/use-toast'
import { useOptionalUser } from '~/utils'
import { type RuleInput } from '~/lib/threshold'
import { type action } from '~/routes/settings.notifications'

type Props = {
	sensorId: string
	title: string
	name: string
	unit: string | null
	rule?: RuleInput & { id: string }
}

export function ThresholdDialog(props: Props) {
	const { t } = useTranslation('notifications')
	const [open, setOpen] = useState(false)
	const label = t(props.rule ? 'edit' : 'create', { sensor: props.title })
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="icon-lg"
					aria-label={label}
					title={label}
				>
					{props.rule ? <Pencil /> : <BellPlus />}
				</Button>
			</DialogTrigger>
			<DialogContent className="text-foreground sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="pr-6">{label}</DialogTitle>
					<DialogDescription>
						{props.name} · {props.title} {props.unit}
					</DialogDescription>
				</DialogHeader>
				<RuleForm {...props} setOpen={setOpen} />
			</DialogContent>
		</Dialog>
	)
}

function RuleForm({
	sensorId,
	rule,
	unit,
	setOpen,
}: Props & { setOpen: (open: boolean) => void }) {
	const { t } = useTranslation('notifications')
	const user = useOptionalUser()
	const fetcher = useFetcher<typeof action>()
	const busy = fetcher.state !== 'idle'
	useEffect(() => {
		if (!busy && fetcher.data?.error === null) {
			setOpen(false)
			toast({
				variant: 'success',
				title: t('saved'),
				description: (
					<Link className="underline" to="/settings/notifications">
						{t('manage')}
					</Link>
				),
			})
		}
	}, [busy, fetcher.data, setOpen, t])

	return (
		<fetcher.Form
			method="post"
			action="/settings/notifications"
			className="space-y-4 text-sm"
		>
			<input type="hidden" name="sensorId" value={sensorId} />
			<input type="hidden" name="intent" value={rule ? 'edit' : 'create'} />
			{rule && <input type="hidden" name="id" value={rule.id} />}
			<div className="grid grid-cols-2 gap-3">
				<label className="grid gap-1.5 font-medium">
					{t('condition')}
					<select
						name="direction"
						defaultValue={rule?.direction ?? 'above'}
						className="bg-background border-input h-10 rounded-md border px-3"
					>
						<option value="above">{t('above')}</option>
						<option value="below">{t('below')}</option>
					</select>
				</label>
				<label className="grid gap-1.5 font-medium">
					{t('threshold')} {unit}
					<Input
						type="number"
						step="any"
						name="threshold"
						defaultValue={rule?.threshold}
						required
					/>
				</label>
			</div>
			<label className="grid gap-1.5 font-medium">
				{t('margin')} {unit}
				<Input
					type="number"
					step="any"
					min="0"
					name="margin"
					defaultValue={rule?.margin ?? 0}
					required
				/>
				<span className="text-muted-foreground text-xs font-normal">
					{t('marginHelp')}
				</span>
			</label>
			<label className="flex items-start gap-2">
				<input
					type="checkbox"
					className="accent-light-green mt-1"
					name="confirm"
					defaultChecked={rule?.confirm}
				/>
				{t('confirm')}
			</label>
			<label className="flex items-start gap-2">
				<input
					type="checkbox"
					className="accent-light-green mt-1"
					name="email"
					disabled={!user?.emailIsConfirmed}
					defaultChecked={!!user?.emailIsConfirmed && rule?.email}
				/>
				<span className="wrap-anywhere">
					{user?.emailIsConfirmed
						? t('email', { email: user.email })
						: t('unconfirmed')}
				</span>
			</label>
			<p className="text-muted-foreground text-xs">{t('timing')}</p>
			{fetcher.data?.error && (
				<p role="alert" className="text-[#b91c1c] dark:text-[#fca5a5]">
					{t(fetcher.data.error)}{' '}
					{fetcher.data.error === 'duplicate' && (
						<Link className="underline" to="/settings/notifications">
							{t('manage')}
						</Link>
					)}
				</p>
			)}
			<DialogFooter>
				<Button variant="outline" type="button" onClick={() => setOpen(false)}>
					{t('cancel')}
				</Button>
				<Button type="submit" disabled={busy}>
					{t(busy ? 'saving' : 'save')}
				</Button>
			</DialogFooter>
		</fetcher.Form>
	)
}
