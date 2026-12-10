import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { BOT_CLIENTS_PATH, BOT_INTERNAL_REVIEW_PATH, BOT_MOCKUPS_PATH, BOT_MOCKUPS_COMPLETE_PATH, botRequestDecision, isBotApprovalUpdateRoute } from '@/lib/bots/scope'
import { PUBLIC_REVIEW_HEADERS } from '@/lib/gbp-approvals/public-headers'
import { guidedSetupEnabledForClient } from '@/lib/guided-setup/flags'
import { publicInternalReviewPath } from '@/lib/internal-review/model'
import { classifyActor, clientPortalAllowedPath, contactErrorKind, isPortalLoginPath } from '@/lib/portal/access-policy'
import { isPublicRoute, isSessionIndependentPublicRoute } from '@/lib/security/public-routes'
import { safeNextPath } from '@/lib/security/safe-next'
import { stationLineEnabled } from '@/lib/stations/flags'
import { stationRouteFamily } from '@/lib/stations/paths'

export async function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl
    const stationRoute = stationRouteFamily(pathname, request.method)
    if (stationRoute && !stationLineEnabled()) return new NextResponse(null, { status: 404 })
    const guidedSetupRoute = /^(?:\/api\/clients\/([^/]+)\/(?:guided-setup|keywords(?:\/(?:export|promote))?)|\/workspace\/([^/]+)\/setup)\/?$/.exec(pathname)
    if (guidedSetupRoute && !guidedSetupEnabledForClient(guidedSetupRoute[1] ?? guidedSetupRoute[2])) {
        return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    }

    // Bot handlers verify their own bearer keys.
    const botDecision = botRequestDecision({
        pathname,
        method: request.method,
        authorization: request.headers.get('authorization'),
    })
    if (botDecision === 'forbid') {
        return NextResponse.json(
            { error: 'This key cannot call that route.', code: 'forbidden' },
            { status: 403 },
        )
    }
    if (botDecision === 'allow') return NextResponse.next()

    // Station handlers perform their own session or bot-key authorization.
    if (stationRoute) return NextResponse.next()

    if (isSessionIndependentPublicRoute(pathname)) return NextResponse.next()

    // Let the lookup handler return its API-key error for missing or malformed credentials.
    if (request.method === 'GET' && pathname === BOT_CLIENTS_PATH) return NextResponse.next()
    if (isBotApprovalUpdateRoute(pathname, request.method)) return NextResponse.next()

    if (request.method === 'POST' && [BOT_INTERNAL_REVIEW_PATH, BOT_MOCKUPS_PATH, BOT_MOCKUPS_COMPLETE_PATH].includes(pathname)) {
        return NextResponse.next()
    }

    // Public GBP review. The share token is the credential. Do not attach a session,
    // and do not cache or send a referrer that could leak the token.
    if (pathname.startsWith('/r/') || pathname.startsWith('/api/public/approvals') || publicInternalReviewPath(pathname)) {
        return NextResponse.next({ headers: PUBLIC_REVIEW_HEADERS })
    }
    const isDevShowcase = pathname === '/dev/gbp-approvals'
        || pathname === '/dev/gbp-approvals/sample.mp4'
        || pathname === '/dev/agency-approvals'
        || pathname === '/dev/position-tracking-preview'
    if (isDevShowcase && process.env.NODE_ENV !== 'production') {
        return NextResponse.next()
    }

    // Fixture screen for the paused bot timer. Dev only. It renders labeled
    // sample rows and does not read or write the database.
    if (
        request.nextUrl.pathname === '/dev/bot-timer-paused'
        && process.env.NODE_ENV !== 'production'
    ) {
        return NextResponse.next()
    }

    // The metrics handler validates the cron secret or client-scoped session itself.
    if (request.nextUrl.pathname === '/api/sync/metrics') return NextResponse.next();

    let response = NextResponse.next({
        request: {
            headers: request.headers,
        },
    })

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

    const isMock = !supabaseUrl || !supabaseKey ||
        supabaseUrl.includes('your_supabase') ||
        supabaseKey.includes('your_supabase')

    // Mock Mode is only safe for local development without connected Supabase.
    if (isMock) {
        if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
            return new NextResponse('Supabase environment is not configured', { status: 500 })
        }
        return NextResponse.next({
            request: {
                headers: request.headers,
            },
        })
    }

    const supabase = createServerClient(
        supabaseUrl,
        supabaseKey,
        {
            cookies: {
                get(name: string) {
                    return request.cookies.get(name)?.value
                },
                set(name: string, value: string, options: CookieOptions) {
                    request.cookies.set({
                        name,
                        value,
                        ...options,
                    })
                    response = NextResponse.next({
                        request: {
                            headers: request.headers,
                        },
                    })
                    response.cookies.set({
                        name,
                        value,
                        ...options,
                    })
                },
                remove(name: string, options: CookieOptions) {
                    request.cookies.set({
                        name,
                        value: '',
                        ...options,
                    })
                    response = NextResponse.next({
                        request: {
                            headers: request.headers,
                        },
                    })
                    response.cookies.set({
                        name,
                        value: '',
                        ...options,
                    })
                },
            },
        }
    )

    const { data: { user } } = await supabase.auth.getUser()

    // The update page can explain an expired link while requiring recovery claims for its form.
    if (pathname === '/forgot-password' || pathname === '/update-password') return response

    // Client content-approval portal. Authorization is the share token itself, verified
    // server-side against a stored sha-256 hash — clients have no account here, so any
    // session check would lock out exactly the people the link is for.
    const isReviewPortal = pathname.startsWith('/review') || pathname.startsWith('/events') || pathname.startsWith('/roadmap') || pathname.startsWith('/api/portal')

    // API routes that authenticate via secret/token, not session cookies
    const isWebhookRoute = pathname.startsWith('/api/integrations/basecamp/webhook') ||
        pathname.startsWith('/api/cron/') ||
        pathname === '/api/queues/gsc-v2-backfill' ||
        pathname === '/api/queues/bing-webmaster-sync' ||
        pathname === '/api/queues/client-sheet-mirror'

    // Portal sign-in is invite + magic link. The hub itself still requires a session.
    const isPortalEntry = isPortalLoginPath(pathname)

    // If user is not signed in and tries to access a protected route, redirect to /login
    if (!user && !isPublicRoute(pathname) && !isReviewPortal && !isWebhookRoute && !isPortalEntry && !pathname.startsWith('/auth')) {
        if (
            /^\/api\/approval-requests\/[^/]+\/internal-links$/.test(pathname) ||
            (request.method === 'POST' && (
                pathname === '/api/integrations/basecamp/reconcile-scope' ||
                /^\/api\/timesheets\/ledger\/[^/]+\/review$/.test(pathname)
            ))
        ) {
            return NextResponse.json({ error: 'Unauthorized', code: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
        }
        if (pathname.startsWith('/api/client-portal/')) {
            const unauthorized = NextResponse.json({ error: 'Your sign-in has expired. Sign in again to continue.' }, { status: 401 })
            response.cookies.getAll().forEach(cookie => unauthorized.cookies.set(cookie))
            return unauthorized
        }
        if (pathname === '/portal' || pathname.startsWith('/portal/')) {
            const login = new URL('/portal/login', request.url)
            login.searchParams.set('next', pathname)
            return NextResponse.redirect(login)
        }
        const login = new URL('/login', request.url)
        if (
            (request.method === 'GET' || request.method === 'HEAD') &&
            !isDevShowcase && pathname !== '/dashboard' && pathname !== '/api' && !pathname.startsWith('/api/')
        ) {
            const next = safeNextPath(pathname + request.nextUrl.search, '')
            if (next) login.searchParams.set('next', next)
        }
        return NextResponse.redirect(login)
    }

    // Client contacts are not organization members. Keep them off staff pages and
    // staff APIs, which authorize "any signed-in user" in a few places.
    if (user && !isReviewPortal && !pathname.startsWith('/auth')) {
        const [memberships, contacts] = await Promise.all([
            supabase.from('organization_members').select('organization_id').limit(1),
            supabase.from('client_portal_contacts').select('id').eq('user_id', user.id).is('revoked_at', null).limit(1),
        ])
        const kind = classifyActor({
            membershipError: Boolean(memberships.error),
            membershipCount: memberships.data?.length ?? 0,
            contactError: contactErrorKind(contacts.error),
            contactCount: contacts.data?.length ?? 0,
        })
        const withSessionCookies = (next: NextResponse) => {
            response.cookies.getAll().forEach(cookie => next.cookies.set(cookie))
            return next
        }
        if (kind === 'client') {
            if (pathname === '/portal/login') {
                return withSessionCookies(NextResponse.redirect(new URL('/portal', request.url)))
            }
            if (!clientPortalAllowedPath(pathname)) {
                if (pathname.startsWith('/api/')) {
                    return withSessionCookies(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
                }
                return withSessionCookies(NextResponse.redirect(new URL('/portal', request.url)))
            }
            return response
        }
    }

    // Redirect signed-in staff and other non-portal users from marketing and sign-in pages.
    if (user && isPublicRoute(pathname)) {
        const destination = pathname === '/login'
            ? new URL(safeNextPath(request.nextUrl.searchParams.get('next')), request.url)
            : new URL('/dashboard', request.url)
        const redirect = NextResponse.redirect(destination)
        response.cookies.getAll().forEach(cookie => redirect.cookies.set(cookie))
        return redirect
    }

    return response
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * Feel free to modify this pattern to include more paths.
         */
        '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
