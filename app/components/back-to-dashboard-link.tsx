import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { buttonVariants } from '~/components/ui/button'

export function BackToDashboardLink() {
	const { t } = useTranslation('common')

	return (
		<Link
			to="/profile/me"
			prefetch="intent"
			className={buttonVariants({ variant: 'secondary' })}
		>
			<ArrowLeft aria-hidden="true" />
			{t('backToDashboardNavText')}
		</Link>
	)
}
