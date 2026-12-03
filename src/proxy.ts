import { NextResponse, type NextRequest } from 'next/server'
import { checkRole, AUTH_REALM, ROLE_HEADER } from './lib/dashboard-auth'

// Password gate for the dashboard. Runs only for the paths in config.matcher, never for public pages.
// Two roles: the owner password (DASHBOARD_PASSWORD) and an optional staff password (DASHBOARD_STAFF_PASSWORD).
// The role is passed on as a request header; any role header the client sent is replaced. Staff only ever see the
// cockpit home (a staff visit to /dashboard lands there); what staff may do is limited inside the cockpit API routes.
export function proxy(request: NextRequest) {
  const { result, role } = checkRole(request.headers.get('authorization'), process.env.DASHBOARD_PASSWORD, process.env.DASHBOARD_STAFF_PASSWORD)
  const headers: Record<string, string> = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' }
  if (result === 'not_configured') return new NextResponse('Not found', { status: 404, headers })
  if (result === 'unauthorized' || !role) {
    return new NextResponse('Password required', {
      status: 401,
      headers: { ...headers, 'WWW-Authenticate': `Basic realm="${AUTH_REALM}", charset="UTF-8"` },
    })
  }
  if (role === 'staff' && request.nextUrl?.pathname === '/dashboard') {
    const url = request.nextUrl.clone()
    url.pathname = '/dashboard/cockpit'
    const redirect = NextResponse.redirect(url)
    for (const [k, v] of Object.entries(headers)) redirect.headers.set(k, v)
    return redirect
  }
  const forwarded = new Headers(request.headers)
  forwarded.delete(ROLE_HEADER)
  forwarded.set(ROLE_HEADER, role)
  const response = NextResponse.next({ request: { headers: forwarded } })
  for (const [k, v] of Object.entries(headers)) response.headers.set(k, v)
  return response
}

export const config = {
  matcher: ['/dashboard', '/dashboard/:path*', '/api/dashboard/:path*'],
}
