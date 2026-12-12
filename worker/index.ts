import { DurableObject } from 'cloudflare:workers'
import { Arena, MAX_PLAYERS, parseControls } from '../src/game/sim'
import { idle, type Frame } from '../src/game/types'

type Session = {
  id: string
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

  fetch(request: Request): Response {
    const invalid = upgrade(request)
    if (invalid) return invalid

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
    const session = { id, budgetAt: performance.now(), budget: INPUT_BURST }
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

  private tick(): void {
    const now = performance.now()
    for (const [socket, session] of this.clients) {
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

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/api/health') {
      if (request.method !== 'GET') return failure('Use GET.', 405, { Allow: 'GET' })
      return Response.json({ ok: true }, { headers: JSON_HEADERS })
    }
    if (url.pathname === '/api/play') {
      const invalid = upgrade(request)
      if (invalid) return invalid
      const room = url.searchParams.get('room') ?? 'PUBLIC'
      if (!/^[A-Z0-9]{1,8}$/.test(room)) return failure('Invalid room code.', 400)
      return env.ROOMS.getByName(room).fetch(request)
    }
    return new Response('Not found.', { status: 404 })
  },
} satisfies ExportedHandler<Env>
