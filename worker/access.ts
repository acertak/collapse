import { portalAuth, readPortalSession, type PortalBindings, type PortalSession } from './portal-auth'

const sites = {
  production: ['https://collapse.acertak.app', 'https://portal.acertak.app'],
  development: ['http://localhost:8794', 'http://localhost:8790'],
}

type AppBindings = PortalBindings & {
  APP_ENV: string
  ASSETS: { fetch(request: Request): Promise<Response> }
  ROOMS: { getByName(room: string): { fetch(request: Request): Promise<Response> } }
}

function configured(env: AppBindings) {
  const origins =
    env.APP_ENV === 'production' ? sites.production : env.APP_ENV === 'development' ? sites.development : null
  return (
    origins &&
    env.PORTAL_APP_ORIGIN === origins[0] &&
    env.PORTAL_ORIGIN === origins[1] &&
    env.PORTAL_SSO_ENABLED === 'true' &&
    typeof env.PORTAL?.fetch === 'function' &&
    typeof env.ASSETS?.fetch === 'function' &&
    typeof env.ROOMS?.getByName === 'function' &&
    typeof env.APP_LOGIN_SESSION_SECRET === 'string' &&
    env.APP_LOGIN_SESSION_SECRET.trim().length >= 32
  )
}

function valid(session: PortalSession | null | undefined): session is PortalSession {
  return (
    !!session &&
    typeof session.id === 'string' &&
    !!session.id.trim() &&
    typeof session.sub === 'string' &&
    !!session.sub.trim() &&
    typeof session.name === 'string' &&
    Number.isFinite(session.expires) &&
    session.expires > Date.now() &&
    typeof session.token === 'string' &&
    /^[A-Za-z0-9_.-]{1,12000}$/.test(session.token)
  )
}

function privateResponse(response: Response) {
  // A successful upgrade must keep its original WebSocket endpoint.
  if (response.status === 101) return response
  const secured = new Response(response.body, response)
  const h = secured.headers
  h.set('Cache-Control', 'private, no-store')
  h.set('CDN-Cache-Control', 'no-store')
  h.set('Cloudflare-CDN-Cache-Control', 'no-store')
  h.delete('Surrogate-Control')
  if (
    !h
      .get('Vary')
      ?.split(',')
      .some((k) => ['cookie', '*'].includes(k.trim().toLowerCase()))
  )
    h.append('Vary', 'Cookie')
  h.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('X-Frame-Options', 'DENY')
  return secured
}

export async function validateConnection(env: PortalBindings, token: string) {
  if (!/^[A-Za-z0-9_.-]{1,12000}$/.test(token)) return null
  try {
    const session = await readPortalSession(env, 'collapse', token)
    return valid(session) ? session : null
  } catch {
    return null
  }
}

async function route(request: Request, env: AppBindings): Promise<Response> {
  const url = new URL(request.url)
  if (!configured(env)) return new Response('Portal authentication unavailable.', { status: 503 })
  if (url.origin !== env.PORTAL_APP_ORIGIN) return new Response('Not found.', { status: 404 })
  const websocket = request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
  if (websocket && (url.pathname !== '/api/play' || request.headers.get('Origin') !== url.origin)) {
    return new Response('Invalid origin or endpoint.', { status: 403 })
  }

  // Only document navigation may start SSO. Never send assets or API clients through Google.
  const auth = await portalAuth(request, env, 'collapse')
  if (auth.response) {
    if (
      auth.response.status === 302 &&
      auth.response.headers.get('Location')?.startsWith('/login?') &&
      !['/', '/index.html'].includes(url.pathname)
    )
      return new Response('Unauthorized', { status: 401 })
    return auth.response
  }
  if (!valid(auth.session)) return new Response('Unauthorized', { status: 401 })
  if (url.pathname === '/api/health') {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    return Response.json({ ok: true })
  }
  if (url.pathname === '/api/play') {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    if (!websocket) return new Response(null, { status: 426, headers: { Upgrade: 'websocket' } })
    const room = url.searchParams.get('room') ?? 'PUBLIC'
    if (!/^[A-Z0-9]{1,8}$/.test(room)) return new Response('Invalid room code.', { status: 400 })
    // Never forward portal cookies or client-supplied authorization headers.
    const internal = new Request(url, {
      headers: { Upgrade: 'websocket', Authorization: 'Bearer ' + auth.session.token },
    })
    return env.ROOMS.getByName(room).fetch(internal)
  }
  if (url.pathname === '/portal') return Response.redirect(env.PORTAL_ORIGIN + '/', 302)
  if (url.pathname.startsWith('/api/')) return new Response('Not found.', { status: 404 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  return env.ASSETS.fetch(request)
}

export async function serve(request: Request, env: AppBindings) {
  try {
    return privateResponse(await route(request, env))
  } catch {
    return privateResponse(new Response('Service unavailable.', { status: 503 }))
  }
}
