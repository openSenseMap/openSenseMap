import { Html, Body, Container, Heading, Link, Text } from 'react-email'
import { sendMail } from '~/lib/mail.server'

type Alert = {
	id: string
	name: string
	title: string
	deviceId: string
	sensorId: string
	value: number
	time: Date
	direction: 'above' | 'below'
	threshold: number
	unit: string | null
}

export function sendThresholdEmail(
	email: string,
	language: string | null,
	alerts: Alert[],
) {
	const de = language?.startsWith('de')
	const locale = de ? 'de' : 'en'
	const subject = de
		? 'openSenseMap · Schwellenwertalarm'
		: 'openSenseMap · Sensor alert'
	const base = process.env.OSEM_URL
		? 'https://' + process.env.OSEM_URL
		: 'http://localhost:3000'
	const format = new Intl.NumberFormat(locale, { maximumSignificantDigits: 12 })
	return sendMail({
		recipientAddress: email,
		subject,
		body: (
			<Html lang={locale}>
				<Body>
					<Container>
						<Heading>{subject}</Heading>
						{alerts.map((alert) => (
							<Text key={alert.id}>
								<Link
									href={
										base +
										'/explore/' +
										encodeURIComponent(alert.deviceId) +
										'/' +
										encodeURIComponent(alert.sensorId)
									}
								>
									{alert.name} · {alert.title}
								</Link>
								<br />
								{format.format(alert.value)} {alert.unit}{' '}
								{alert.direction === 'above' ? '>' : '<'}{' '}
								{format.format(alert.threshold)} {alert.unit}
								<br />
								{alert.time.toLocaleString(locale, { timeZone: 'UTC' })} UTC
							</Text>
						))}
						<Link href={base + '/settings/notifications'}>
							{de
								? 'Benachrichtigungen verwalten oder abbestellen'
								: 'Manage or turn off alerts'}
						</Link>
					</Container>
				</Body>
			</Html>
		),
	})
}
