import { canonicalRedirect } from '@/lib/canonical-host'
import { NextRequest, NextResponse } from 'next/server'

// Sends pages asked for on the run.app address to the site's own domain, so
// search engines see one copy of each page. See canonical-host.ts.
export function proxy(request: NextRequest) {
  const target = canonicalRedirect(
    request.url,
    request.headers.get('host'),
    process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL,
  )
  if (target) return NextResponse.redirect(target, 308)
  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!api/|_next/static|_next/image).*)'],
}
