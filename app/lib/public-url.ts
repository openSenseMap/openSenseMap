/**
 * Builds an absolute URL that is shown to the user or meant to be shared.
 *
 * Behind a TLS-terminating proxy `request.url` reports `http://`, so the link
 * would start with `http` even though the site is served over https. When
 * `OSEM_URL` (a host name, as the email templates already use it) is set, it
 * takes precedence. Otherwise the request URL is used, so local development
 * keeps working.
 */
export function getPublicUrl(path: string, request: Request): string {
	const configuredHost = process.env.OSEM_URL
	const base = configuredHost ? `https://${configuredHost}` : request.url
	return new URL(path, base).toString()
}
