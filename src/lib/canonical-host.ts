/**
 * The site answers on its own domain and also on Cloud Run's run.app address.
 * Search engines should only ever see the domain, so a page asked for on the
 * run.app address is sent there. API calls are left alone: the deploy checks
 * the new revision's health on its run.app address.
 */
export function canonicalRedirect(
  requestUrl: string,
  host: string | null,
  baseUrl: string | undefined,
): string | null {
  if (!host || !baseUrl) return null
  let canonical: URL
  try {
    canonical = new URL(baseUrl)
  } catch {
    return null
  }
  if (canonical.protocol !== 'https:') return null
  const requestHost = host.toLowerCase().split(':')[0]
  if (requestHost === canonical.hostname) return null
  if (!requestHost.endsWith('.run.app')) return null
  const url = new URL(requestUrl)
  if (url.pathname.startsWith('/api/')) return null
  return `${canonical.origin}${url.pathname}${url.search}`
}
