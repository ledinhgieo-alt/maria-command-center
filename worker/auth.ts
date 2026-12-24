// Đăng nhập SSO chuẩn OpenID Connect (Google Workspace, Microsoft Entra ID…) + phiên máy chủ.
import type { Env } from './env'
import type { Rec } from '../src/lib/db'
import { countRecords, findUserByCode, findUserByEmail, findUserById, insertStmt, saveUser } from './store'
import { b64url, b64urlDecode, clientIp, cookie, HttpError, isLocalhost, json, nowIso, randomToken, redirect, sha256Hex, trail } from './util'

const COOKIE = 'mcc_session'
type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string }
let discoveryCache: { at: number; issuer: string; doc: Discovery } | null = null

export function oidcConfigured(env: Env) { return !!(env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET) }
export function devLoginEnabled(env: Env, req: Request) { return env.DEV_LOGIN === 'true' && isLocalhost(req) }
export function providers(env: Env) { return oidcConfigured(env) ? [env.OIDC_PROVIDER_NAME || 'SSO doanh nghiệp'] : [] }

async function discovery(env: Env): Promise<Discovery> {
  const issuer = env.OIDC_ISSUER!.replace(/\/$/, '')
  if (discoveryCache && discoveryCache.issuer === issuer && Date.now() - discoveryCache.at < 3600e3) return discoveryCache.doc
  const res = await fetch(`${issuer}/.well-known/openid-configuration`)
  if (!res.ok) throw new HttpError(502, 'OIDC_DISCOVERY', 'Không đọc được cấu hình nhà cung cấp đăng nhập.')
  const doc = (await res.json()) as Discovery
  discoveryCache = { at: Date.now(), issuer, doc }
  return doc
}

function sessionCookie(req: Request, token: string, maxAge: number) {
  const secure = new URL(req.url).protocol === 'https:' || isLocalhost(req) ? '; Secure' : ''
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
}

async function createSession(env: Env, req: Request, user: Rec) {
  const token = randomToken(32)
  const ttlH = Number(env.SESSION_TTL_HOURS ?? 12)
  const exp = new Date(Date.now() + ttlH * 3600e3).toISOString()
  await env.DB.prepare('INSERT INTO sessions (id_hash, user_id, org_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), user.id, user.org_id ?? '', nowIso(), exp, clientIp(req), (req.headers.get('user-agent') ?? '').slice(0, 200)).run()
  return sessionCookie(req, token, ttlH * 3600)
}

/** Trả người dùng của phiên hiện tại, hoặc null. */
export async function currentUser(env: Env, req: Request): Promise<{ user: Rec; sessionHash: string } | null> {
  const token = cookie(req, COOKIE)
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null
  const h = await sha256Hex(token)
  const s = await env.DB.prepare('SELECT user_id, expires_at, revoked_at FROM sessions WHERE id_hash = ?').bind(h).first<{ user_id: string; expires_at: string; revoked_at: string | null }>()
  if (!s || s.revoked_at || s.expires_at < nowIso()) return null
  const user = await findUserById(env, s.user_id)
  if (!user || user.status !== 'active') return null
  return { user, sessionHash: h }
}

export async function revokeUserSessions(env: Env, userId: string) {
  await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(nowIso(), userId).run()
}

export async function handleAuth(env: Env, req: Request, path: string): Promise<Response> {
  const url = new URL(req.url)
  if (path === '/auth/login') {
    if (!oidcConfigured(env)) return redirect('/login?auth_error=not_configured')
    const d = await discovery(env)
    const state = randomToken(16), nonce = randomToken(16), verifier = randomToken(32)
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
    await env.DB.prepare("DELETE FROM oidc_states WHERE created_at < ?").bind(new Date(Date.now() - 600e3).toISOString()).run()
    await env.DB.prepare('INSERT INTO oidc_states (state, nonce, verifier, created_at) VALUES (?, ?, ?, ?)').bind(state, nonce, verifier, nowIso()).run()
    const q = new URLSearchParams({ response_type: 'code', client_id: env.OIDC_CLIENT_ID!, redirect_uri: `${url.origin}/auth/callback`, scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })
    return redirect(`${d.authorization_endpoint}?${q}`)
  }

  if (path === '/auth/callback') {
    const fail = async (code: string, detail?: unknown) => { await trail(env, req, 'auth.login_failed', null, { code, detail }); return redirect(`/login?auth_error=${code}`) }
    if (!oidcConfigured(env)) return fail('not_configured')
    if (url.searchParams.get('error')) return fail('provider_denied', url.searchParams.get('error'))
    const state = url.searchParams.get('state') ?? '', code = url.searchParams.get('code') ?? ''
    const st = await env.DB.prepare('SELECT nonce, verifier, created_at FROM oidc_states WHERE state = ?').bind(state).first<{ nonce: string; verifier: string; created_at: string }>()
    await env.DB.prepare('DELETE FROM oidc_states WHERE state = ?').bind(state).run()
    if (!st || Date.now() - Date.parse(st.created_at) > 600e3 || !code) return fail('state_invalid')
    const d = await discovery(env)
    const tokRes = await fetch(d.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/auth/callback`, client_id: env.OIDC_CLIENT_ID!, client_secret: env.OIDC_CLIENT_SECRET!, code_verifier: st.verifier }) })
    if (!tokRes.ok) return fail('token_exchange', tokRes.status)
    const tok = (await tokRes.json()) as { id_token?: string }
    if (!tok.id_token) return fail('no_id_token')
    // id_token nhận trực tiếp từ token endpoint qua TLS bằng client secret (OIDC Core 3.1.3.7) — kiểm tra claims.
    let claims: Record<string, any>
    try { claims = JSON.parse(b64urlDecode(tok.id_token.split('.')[1])) } catch { return fail('id_token_invalid') }
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (claims.iss !== d.issuer || !aud.includes(env.OIDC_CLIENT_ID) || Number(claims.exp) * 1000 < Date.now() || claims.nonce !== st.nonce) return fail('id_token_claims')
    const email = String(claims.email ?? claims.preferred_username ?? '').toLowerCase()
    if (!email || claims.email_verified === false) return fail('email_unverified')
    const domains = (env.ALLOWED_EMAIL_DOMAINS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)
    if (domains.length && !domains.includes(email.split('@')[1])) return fail('domain_not_allowed', email.split('@')[1])

    let user = await findUserByEmail(env, email)
    if (!user && env.BOOTSTRAP_ADMIN_EMAIL && email === env.BOOTSTRAP_ADMIN_EMAIL.toLowerCase() && (await countRecords(env)) === 0) user = await bootstrapOrg(env, email, claims.name)
    if (!user) return fail('not_provisioned')
    if (user.status === 'disabled') return fail('disabled')
    if (user.status === 'invited') user.status = 'active'
    user.last_login_at = nowIso()
    if (claims.name && !user.display_name) user.display_name = claims.name
    user = await saveUser(env, user)
    const set = await createSession(env, req, user)
    await trail(env, req, 'auth.login', user, { method: 'oidc', email })
    return redirect('/', { 'set-cookie': set })
  }

  if (path === '/auth/dev') {
    if (!devLoginEnabled(env, req)) return json({ error: 'NOT_FOUND', message: 'Không có.' }, 404)
    const user = await findUserByCode(env, url.searchParams.get('code') ?? '')
    if (!user || user.status !== 'active') return redirect('/login?auth_error=not_provisioned')
    const set = await createSession(env, req, user)
    await trail(env, req, 'auth.login', user, { method: 'dev' })
    return redirect(url.searchParams.get('next') || '/', { 'set-cookie': set })
  }

  if (path === '/auth/logout' && req.method === 'POST') {
    const cu = await currentUser(env, req)
    if (cu) { await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id_hash = ?').bind(nowIso(), cu.sessionHash).run(); await trail(env, req, 'auth.logout', cu.user) }
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(req, '', 0) })
  }
  return json({ error: 'NOT_FOUND', message: 'Không có.' }, 404)
}

/** Tài khoản đầu tiên: tạo tổ chức + quản trị IT (không có quyền dữ liệu nghiệp vụ; mời người dùng khác). */
async function bootstrapOrg(env: Env, email: string, name?: string): Promise<Rec> {
  const now = nowIso()
  const orgId = crypto.randomUUID()
  const org = { id: orgId, org_id: orgId, code: 'MARIA', name: env.BOOTSTRAP_ORG_NAME || 'MARIA', timezone: 'Asia/Ho_Chi_Minh', currency: 'VND', created_at: now, updated_at: now, version: 1 }
  const deptId = crypto.randomUUID()
  const dept = { id: deptId, org_id: orgId, code: 'IT', name: 'Công nghệ thông tin', created_at: now, updated_at: now, version: 1 }
  const user = { id: crypto.randomUUID(), org_id: orgId, code: 'it', display_name: name || email, email, title: 'Quản trị hệ thống', department_id: deptId, status: 'active', mfa: true, roles: [{ role: 'IT_ADMIN', scope_type: 'org', scope_id: orgId }, { role: 'SEC_ADMIN', scope_type: 'org', scope_id: orgId }], created_at: now, updated_at: now, version: 1 }
  await env.DB.batch([insertStmt(env, 'organizations', org, null), insertStmt(env, 'departments', dept, null), insertStmt(env, 'users', user, null)])
  await trail(env, null, 'org.bootstrap', user, { email })
  return user
}
