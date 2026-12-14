import { useEffect, useId, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useFetcher } from 'react-router'
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { PasswordInput } from '~/components/ui/password-input'
import { type Device } from '~/db/schema'
import { type action } from '~/routes/device.$deviceId.edit.delete'

export function DeleteArchivedDeviceDialog({
	device,
	onClose,
	onRestoreFocus,
}: {
	device: Pick<Device, 'id' | 'name'>
	onClose: () => void
	onRestoreFocus: () => void
}) {
	const { t } = useTranslation('delete-device')
	const fetcher = useFetcher<typeof action>()
	const [password, setPassword] = useState('')
	const passwordRef = useRef<HTMLInputElement>(null)
	const passwordId = useId()
	const passwordErrorId = `${passwordId}-error`
	const isSubmitting = fetcher.state !== 'idle'
	const passwordInvalid = !isSubmitting && !!fetcher.data?.errors.passwordDelete
	const integrationCleanupFailed =
		!isSubmitting && !!fetcher.data?.errors.integrationCleanup

	useEffect(() => {
		if (passwordInvalid) {
			passwordRef.current?.focus()
			passwordRef.current?.select()
		}
	}, [passwordInvalid])

	return (
		<AlertDialog
			open
			onOpenChange={(open) => {
				if (!open && !isSubmitting) onClose()
			}}
		>
			<AlertDialogContent
				onCloseAutoFocus={(event) => {
					event.preventDefault()
					onRestoreFocus()
				}}
			>
				<AlertDialogHeader>
					<AlertDialogTitle>{t('delete_device')}</AlertDialogTitle>
					<AlertDialogDescription>
						<Trans
							t={t}
							i18nKey="confirm_permanent_deletion"
							values={{ device: device.name }}
							components={{ b: <b /> }}
						/>
					</AlertDialogDescription>
				</AlertDialogHeader>
				<fetcher.Form
					method="post"
					action={`/device/${device.id}/edit/delete`}
					className="space-y-4"
					aria-busy={isSubmitting}
				>
					<div className="space-y-2">
						<Label htmlFor={passwordId}>{t('password')}</Label>
						<PasswordInput
							id={passwordId}
							name="passwordDelete"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							ref={passwordRef}
							aria-invalid={passwordInvalid}
							aria-describedby={passwordInvalid ? passwordErrorId : undefined}
							readOnly={isSubmitting}
							required
						/>
						{passwordInvalid && (
							<p
								id={passwordErrorId}
								role="alert"
								className="text-destructive text-sm"
							>
								{t('invalid_password')}
							</p>
						)}
					</div>
					{integrationCleanupFailed && (
						<p role="alert" className="text-destructive text-sm">
							{t('integration_cleanup_failed')}
						</p>
					)}
					<AlertDialogFooter>
						<AlertDialogCancel type="button" disabled={isSubmitting}>
							{t('cancel')}
						</AlertDialogCancel>
						<Button
							type="submit"
							variant="destructive"
							disabled={!password || isSubmitting}
						>
							{isSubmitting ? t('deleting_device') : t('delete_device')}
						</Button>
					</AlertDialogFooter>
				</fetcher.Form>
			</AlertDialogContent>
		</AlertDialog>
	)
}
