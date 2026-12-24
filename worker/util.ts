import type { Env } from './env'

export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}

const SEC_HEADERS: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...SEC_HEADERS, ...extra } })
}

export function redirect(location: string, extra: Record<string, string> = {}) {
  return new Response(null, { status: 302, headers: { location, ...SEC_HEADERS, ...extra } })
}

export function nowIso() { return new Date().toISOString() }

export function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function b64url(buf: ArrayBuffer | Uint8Array) {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of a) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function b64urlDecode(s: string) {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(pad)
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

export async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function cookie(req: Request, name: string) {
  const c = req.headers.get('cookie') ?? ''
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return null
}

export function isLocalhost(req: Request) {
  const h = new URL(req.url).hostname
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]'
}

export function clientIp(req: Request) {
  return req.headers.get('cf-connecting-ip') ?? (isLocalhost(req) ? '127.0.0.1' : null)
}

export async function trail(env: Env, req: Request | null, action: string, actor: { id?: string; org_id?: string } | null, detail?: unknown) {
  await env.DB.prepare('INSERT INTO audit_trail (org_id, actor_id, action, detail, ip, at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(actor?.org_id ?? null, actor?.id ?? null, action, detail === undefined ? null : JSON.stringify(detail).slice(0, 8000), req ? clientIp(req) : null, nowIso())
    .run()
}
