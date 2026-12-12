import { serve, validateConnection } from './access'
import type { PortalSession } from './portal-auth'
import { DurableObject } from 'cloudflare:workers'
import { Arena, MAX_PLAYERS, parseControls } from '../src/game/sim'
import { idle, type Frame } from '../src/game/types'

type Session = {
  id: string
  portal: PortalSession
  validatedAt: number
  validating: boolean
  budgetAt: number
  budget: number
  released?: boolean
}

const UPDATE_MS = 50
const INPUT_BURST = 24
const INPUT_PER_SECOND = 90
const MAX_PACKET = 512
const MAX_BACKLOG = 96 * 1024
const JSON_HEADERS = { 'Cache-Control': 'no-store' }

function failure(message: string, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(
    { type: 'error', message },
    {
      status,
      headers: { ...JSON_HEADERS, ...headers },
    },
  )
}

function upgrade(request: Request): Response | undefined {
  if (request.method !== 'GET') return failure('Use GET.', 405, { Allow: 'GET' })
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return failure('WebSocket required.', 426, { Upgrade: 'websocket' })
  }
}

function callsign(value: string | null): string {
  // Remove invisible controls and directional overrides from public callsigns.
  const clean = (value ?? '')
    .slice(0, 96)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .trim()
  return [...clean].slice(0, 20).join('').trim() || 'PILOT'
}

function close(socket: WebSocket, code: number, reason: string): void {
  try {
    socket.close(code, reason)
  } catch {
    // A network failure can close the transport before this event is handled.
  }
}

export class ArenaRoom extends DurableObject<Env> {
  private arena?: Arena
  private clients = new Map<WebSocket, Session>()
  private timer?: ReturnType<typeof setInterval>
  private lastTick = 0

  async fetch(request: Request): Promise<Response> {
    const invalid = upgrade(request)
    if (invalid) return invalid

    const credential = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1]
    const portal = credential && (await validateConnection(this.env, credential))
    if (!portal) return failure('Portal login required.', 401)
    const url = new URL(request.url)
    const frame = url.searchParams.get('frame') ?? '0'
    if (frame !== '0' && frame !== '1' && frame !== '2') return failure('Invalid frame.', 400)

    const { 0: client, 1: server } = new WebSocketPair()
    server.accept()
    if (this.clients.size >= MAX_PLAYERS) {
      server.send(JSON.stringify({ type: 'error', message: 'Room is full.' }))
      close(server, 1008, 'Room is full.')
      return new Response(null, { status: 101, webSocket: client })
    }

    const id = crypto.randomUUID()
    const session: Session = {
      id,
      portal,
      validatedAt: Date.now(),
      validating: false,
      budgetAt: performance.now(),
      budget: INPUT_BURST,
    }
    this.clients.set(server, session)
    this.arena ??= new Arena()
    this.arena.add(id, callsign(url.searchParams.get('name')), Number(frame) as Frame)

    server.addEventListener('message', ({ data }) => this.receive(server, session, data))
    server.addEventListener('close', () => this.remove(server))
    server.addEventListener('error', () => {
      this.remove(server)
      close(server, 1011, 'Connection error.')
    })

    try {
      server.send(JSON.stringify({ type: 'hello', id }))
    } catch {
      this.remove(server)
      close(server, 1011, 'Connection error.')
      return failure('Connection error.', 503)
    }

    if (this.timer === undefined) {
      this.lastTick = performance.now()
      this.timer = setInterval(() => this.tick(), UPDATE_MS)
    }
    this.broadcast()
    return new Response(null, { status: 101, webSocket: client })
  }

  private receive(socket: WebSocket, session: Session, packet: unknown): void {
    if (!this.clients.has(socket)) return
    if (typeof packet !== 'string' || packet.length > MAX_PACKET) {
      this.reject(socket, 'Expected a short JSON message.')
      return
    }

    const now = performance.now()
    session.budget = Math.min(
      INPUT_BURST,
      session.budget + ((now - session.budgetAt) * INPUT_PER_SECOND) / 1000,
    )
    session.budgetAt = now
    session.released = false
    if (session.budget < 1) {
      this.reject(socket, 'Input rate exceeded.')
      return
    }
    session.budget--

    let value: unknown
    try {
      value = JSON.parse(packet)
    } catch {
      this.reject(socket, 'Invalid JSON.')
      return
    }
    const controls = parseControls(value)
    if (!controls) {
      this.reject(socket, 'Invalid controls.')
      return
    }
    this.arena?.input(session.id, controls)
  }

  private reject(socket: WebSocket, message: string): void {
    try {
      socket.send(JSON.stringify({ type: 'error', message }))
    } catch {
      // The peer may have already disconnected.
    } finally {
      this.remove(socket)
      close(socket, 1008, message)
    }
  }

  private remove(socket: WebSocket): void {
    const session = this.clients.get(socket)
    if (!session) return
    this.clients.delete(socket)
    this.arena?.remove(session.id)
    if (this.clients.size === 0) {
      if (this.timer !== undefined) clearInterval(this.timer)
      this.timer = undefined
      this.arena = undefined
    }
  }

  private async revalidate(socket: WebSocket, session: Session) {
    session.validating = true
    const current = await validateConnection(this.env, session.portal.token)
    if (this.clients.get(socket) !== session) return
    if (!current || current.id !== session.portal.id || current.sub !== session.portal.sub) {
      this.remove(socket)
      close(socket, 4001, 'Portal session ended.')
      return
    }
    session.portal = current
    session.validatedAt = Date.now()
    session.validating = false
  }

  private tick(): void {
    const now = performance.now()
    const wallTime = Date.now()
    for (const [socket, session] of this.clients) {
      const age = wallTime - session.validatedAt
      if (wallTime >= session.portal.expires || age >= 30000) {
        this.remove(socket)
        close(socket, 4001, 'Portal session ended.')
        continue
      }
      if (age >= 24000 && !session.validating) this.ctx.waitUntil(this.revalidate(socket, session))
      const idleFor = now - session.budgetAt
      if (idleFor > 60000) {
        this.remove(socket)
        close(socket, 1001, 'Inactive client')
      } else if (idleFor > 1200 && !session.released) {
        this.arena?.input(session.id, idle())
        session.released = true
      }
    }
    this.arena?.step(Math.min((now - this.lastTick) / 1000, 0.15))
    this.lastTick = now
    this.broadcast()
  }

  private broadcast(): void {
    if (!this.arena) return
    const packet = JSON.stringify({ type: 'state', state: this.arena.snapshot() })
    for (const socket of this.clients.keys()) {
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_BACKLOG) {
        this.remove(socket)
        close(socket, 1013, 'Connection too slow.')
        continue
      }
      try {
        socket.send(packet)
      } catch {
        this.remove(socket)
        close(socket, 1011, 'Connection error.')
      }
    }
  }
}

export default { fetch: serve } satisfies ExportedHandler<Env>
