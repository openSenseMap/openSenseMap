/**
 * Builds an absolute URL that is shown to the user or meant to be shared.
 *
 * Behind a TLS-terminating proxy `request.url` reports `http://`, so the link
 * would start with `http` even though the site is served over https. When
 * `OSEM_DOMAIN` is set, it takes precedence and https is assumed. Otherwise the
 * request URL is used, so local development keeps working.
 */
export function getPublicUrl(path: string, request: Request): string {
	const configuredHost = process.env.OSEM_DOMAIN
	const base = configuredHost ? `https://${configuredHost}` : request.url
	return new URL(path, base).toString()
}
