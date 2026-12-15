import { createIntl } from '@formatjs/intl'
import {
	Html,
	Head,
	Body,
	Link,
	Preview,
	Container,
	Text,
	Heading,
} from 'react-email'

const messages = {
	en: {
		preview: 'Confirm that openSenseMap may contact you',
		heading: 'Confirm contact permission',
		hello: 'Hi',
		description:
			'Use the link below to confirm that the openSenseMap team may contact you by email about topics such as relevant updates, security matters, or scientific studies.',
		link: 'Confirm contact permission',
		hint: 'If you are unable to click the link, you can also open this address with your web browser:',
		valid: 'This link is valid for 7 days.',
		ignore: "If you didn't request this, please ignore this email.",
		support:
			'If you have any questions, feel free to reach out via the forum or on GitHub.',
		salutation: 'Best wishes your openSenseMap Team',
	},
	de: {
		preview: 'Bestätige, dass openSenseMap Dich kontaktieren darf',
		heading: 'Einwilligung zur Kontaktaufnahme bestätigen',
		hello: 'Hallo',
		description:
			'Bitte bestätige über den folgenden Link, dass das openSenseMap-Team Dich per E-Mail kontaktieren darf (z.B. bei relevanten Updates, Sicherheitsfragen, wissenschaftlichen Studien).',
		link: 'Einwilligung zur Kontaktaufnahme bestätigen',
		hint: 'Wenn sich der Link nicht anklicken lässt, kannst du auch diese Adresse kopieren und mit deinem Browser öffnen:',
		valid: 'Dieser Link ist 7 Tage gültig.',
		ignore: 'Falls Du das nicht angefordert hast, ignoriere diese E-Mail.',
		support:
			'Wenn Du Fragen hast, kontaktiere uns über das Forum oder per GitHub.',
		salutation: 'Viele Grüße, dein openSenseMap Team',
	},
}

interface NewsletterConfirmationEmailProps {
	user: {
		name: string
		email: string
	}
	token: string
	language: 'de' | 'en'
}

const baseUrl = process.env.OSEM_DOMAIN
	? `https://${process.env.OSEM_DOMAIN}`
	: 'https://opensensemap.org'

export const NewsletterConfirmationEmail = ({
	user = { name: 'Max Mustermann', email: 'max.mustermann@example.com' },
	token = '1234-5678-9012',
	language = 'en',
}: NewsletterConfirmationEmailProps) => {
	const intl = createIntl({
		locale: language,
		messages: messages[language],
	})
	const confirmationUrl = `${baseUrl}/account/confirm-newsletter?token=${token}`

	return (
		<Html lang={language} dir="ltr">
			<Head />
			<Preview>{intl.formatMessage({ id: 'preview' })}</Preview>
			<Body style={main}>
				<Container style={container}>
					<Heading style={h1}>{intl.formatMessage({ id: 'heading' })}</Heading>
					<Text>
						{intl.formatMessage({ id: 'hello' })} {user.name},
					</Text>
					<Text>{intl.formatMessage({ id: 'description' })}</Text>
					<Link href={confirmationUrl}>
						{intl.formatMessage({ id: 'link' })}
					</Link>
					<Text>{intl.formatMessage({ id: 'hint' })}</Text>
					<code style={code}>{confirmationUrl}</code>
					<Text
						style={{
							...text,
							color: '#ababab',
							marginTop: '14px',
							marginBottom: '16px',
						}}
					>
						{intl.formatMessage({ id: 'valid' })}
					</Text>
					<Text>{intl.formatMessage({ id: 'ignore' })}</Text>
					<Text>
						{intl.formatMessage({ id: 'support' })} <br />
						<Link
							style={{
								color: '#2754C5',
								fontSize: '14px',
								textDecoration: 'underline',
							}}
							href={'https://community.opensensemap.org/'}
						>
							openSenseMap Forum
						</Link>{' '}
						/{' '}
						<Link
							style={{
								color: '#2754C5',
								fontSize: '14px',
								textDecoration: 'underline',
							}}
							href={'https://github.com/opensensemap/opensensemap'}
						>
							GitHub
						</Link>
					</Text>
					<Text>{intl.formatMessage({ id: 'salutation' })}</Text>
				</Container>
			</Body>
		</Html>
	)
}

export default NewsletterConfirmationEmail

export const subject = {
	de: messages.de.preview,
	en: messages.en.preview,
}

const main = {
	backgroundColor: '#ffffff',
}

const container = {
	paddingLeft: '12px',
	paddingRight: '12px',
	margin: '0 auto',
}

const h1 = {
	color: '#333',
	fontFamily:
		"-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif",
	fontSize: '24px',
	fontWeight: 'bold',
	margin: '40px 0',
	padding: '0',
}

const text = {
	color: '#333',
	fontFamily:
		"-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif",
	fontSize: '14px',
	margin: '24px 0',
}

const code = {
	display: 'inline-block',
	padding: '16px 4.5%',
	width: '90.5%',
	backgroundColor: '#f4f4f4',
	borderRadius: '5px',
	border: '1px solid #eee',
	color: '#333',
}
