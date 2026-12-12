import { test, expect, mock } from 'bun:test'
import { serve, validateConnection } from '../worker/access'

const origin = 'https://collapse.acertak.app'
const portal = 'https://portal.acertak.app'
const token = 'local.test.token'
const session = { id: 'fixture', name: 'Alice', sub: 'member', expires: Date.now() + 60000 }
const cookie = { Cookie: '__Host-collapse_portal=' + token }
const ws = { Origin: origin, Upgrade: 'websocket' }

function harness() {
  const assets = mock(
    async (_r: Request) =>
      new Response('gated asset', {
        headers: {
          'Cache-Control': 'public, immutable',
          Vary: 'Accept-Encoding',
          'Surrogate-Control': 'public',
        },
      }),
  )
  const room = mock(async (_r: Request) => new Response('joined'))
  const getByName = mock((_name: string) => ({ fetch: room }))
  const validate = mock(async (r: Request) => {
    expect(r.url).toBe(portal + '/api/apps/validate')
    expect(r.method).toBe('POST')
    expect(r.headers.get('X-Portal-Client')).toBe('collapse')
    return r.headers.get('Authorization') === 'Bearer ' + token
      ? Response.json(session)
      : new Response('', { status: 401 })
  })
  const env = {
    APP_ENV: 'production',
    PORTAL_APP_ORIGIN: origin,
    PORTAL_ORIGIN: portal,
    PORTAL_SSO_ENABLED: 'true',
    APP_LOGIN_SESSION_SECRET: 'local-tests-only-'.repeat(3),
    ASSETS: { fetch: assets },
    ROOMS: { getByName },
    PORTAL: { fetch: validate },
  }
  const request = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    serve(new Request(origin + path, { headers, method }), env)
  return { env, assets, request, room, getByName, validate }
}
test('all server environments require Portal and disable alternate origins', async () => {
  const config = await Bun.file('wrangler.jsonc').json()
  for (const cfg of [config, config.env.production]) {
    expect(cfg).toMatchObject({
      workers_dev: false,
      preview_urls: false,
      assets: { run_worker_first: true, binding: 'ASSETS' },
      secrets: { required: ['APP_LOGIN_SESSION_SECRET'] },
    })
  }
  expect(config.env.production.routes).toEqual([{ pattern: new URL(origin).hostname, custom_domain: true }])
  expect(config.env.production.services).toEqual([{ binding: 'PORTAL', service: 'portal-production' }])
  const { env, assets, request } = harness()
  for (const wrong of ['https://example.com', 'http://localhost:8794']) {
    expect((await serve(new Request(wrong, { headers: cookie }), env)).status).toBe(404)
  }
  for (const key of [
    'APP_ENV',
    'PORTAL_APP_ORIGIN',
    'PORTAL_ORIGIN',
    'PORTAL_SSO_ENABLED',
    'APP_LOGIN_SESSION_SECRET',
    'ASSETS',
    'PORTAL',
    'ROOMS',
  ]) {
    expect((await serve(new Request(origin, { headers: cookie }), { ...env, [key]: undefined })).status).toBe(
      503,
    )
  }
  env.APP_LOGIN_SESSION_SECRET = 'short'
  expect((await request('/', cookie)).status).toBe(503)
  expect(assets).not.toHaveBeenCalled()
})
test('OIDC preserves a deep link, requests PKCE, and rejects an incomplete callback', async () => {
  const { request, assets } = harness()
  const page = await request('/?room=TEST42', { Accept: 'text/html' })
  expect(page.status).toBe(302)
  expect(page.headers.get('location')).toBe('/login?next=%2F%3Froom%3DTEST42')
  const login = await request(page.headers.get('location')!)
  const auth = new URL(login.headers.get('location')!)
  expect(auth.origin + auth.pathname).toBe(portal + '/api/auth/oauth2/authorize')
  expect(auth.searchParams.get('client_id')).toBe('collapse')
  expect(auth.searchParams.get('redirect_uri')).toBe(origin + '/auth/callback')
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
  expect(auth.searchParams.get('code_challenge')).toHaveLength(43)
  expect(login.headers.get('Set-Cookie')).toContain('__Host-collapse_oidc=')
  expect((await request('/auth/callback?code=bad')).status).toBe(401)
  expect(assets).not.toHaveBeenCalled()
})
test('anonymous static files, cache revalidation, health and gameplay never reach their bindings', async () => {
  const { request, assets, getByName } = harness()
  for (const path of [
    '/icon.svg',
    '/sky.webp',
    '/sumida.webp',
    '/wordmark.svg',
    '/assets/entry.js',
    '/assets/x.woff2',
    '/assets/x.css',
    '/THIRD_PARTY_NOTICES.txt',
    '/api/health',
    '/api/play',
  ]) {
    const res = await request(path, { Accept: 'text/html', 'If-None-Match': '*' })
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store')
  }
  expect((await request('/api/play', { ...ws, Authorization: 'Bearer ' + token })).status).toBe(401)
  expect((await request('/sumida.webp', {}, 'HEAD')).status).toBe(401)
  expect(assets).not.toHaveBeenCalled()
  expect(getByName).not.toHaveBeenCalled()
})
test('authenticated access is private and Portal revocation is checked on each request', async () => {
  const { request, assets, validate, env } = harness()
  const asset = await request('/assets/game.js', cookie)
  expect(await asset.text()).toBe('gated asset')
  expect(asset.headers.get('Surrogate-Control')).toBeNull()
  expect(asset.headers.get('Cache-Control')).toBe('private, no-store')
  expect(asset.headers.get('Vary')).toBe('Accept-Encoding, Cookie')
  expect((await request('/portal', cookie)).headers.get('Location')).toBe(portal + '/')
  expect((await request('/api/health', cookie)).status).toBe(200)
  expect((await validateConnection(env, token))?.id).toBe(session.id)
  validate.mockImplementation(async () => new Response('', { status: 401 }))
  expect((await request('/assets/game.js', cookie)).status).toBe(401)
  expect(await validateConnection(env, token)).toBeNull()
  validate.mockImplementation(async () => new Response('', { status: 503 }))
  expect((await request('/', cookie)).status).toBe(503)
  expect(await validateConnection(env, token)).toBeNull()
  expect(assets).toHaveBeenCalledTimes(1)
})
test('WS enforces the site origin and replaces caller-provided credentials with the verified token', async () => {
  const { request, getByName, room } = harness()
  for (const invalidOrigin of ['', portal, 'null']) {
    expect((await request('/api/play', { ...cookie, ...ws, Origin: invalidOrigin })).status).toBe(403)
  }
  expect((await request('/api/play?room=BAD-ROOM', { ...cookie, ...ws })).status).toBe(400)
  expect(getByName).not.toHaveBeenCalled()
  const response = await request('/api/play?room=ABC', { ...cookie, ...ws, Authorization: 'Bearer invalid' })
  expect(await response.text()).toBe('joined')
  expect(getByName).toHaveBeenCalledWith('ABC')
  const headers = room.mock.calls[0][0].headers
  expect(headers.has('Cookie')).toBe(false)
  expect(headers.get('Authorization')).toBe('Bearer ' + token)
})
