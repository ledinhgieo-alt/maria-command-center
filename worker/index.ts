// MARIA COMMAND CENTER — API máy chủ (Cloudflare Workers + D1).
// /api/*  : dữ liệu (đọc lọc theo quyền, ghi qua commit có kiểm quyền + version + audit)
// /auth/* : đăng nhập SSO OIDC, đăng xuất, đăng nhập dev (chỉ localhost)
import type { Env } from './env'
import { __runtimeLoad, type Rec } from '../src/lib/db'
import { buildSeed } from '../src/lib/seed'
import { currentUser, devLoginEnabled, handleAuth, providers, revokeUserSessions } from './auth'
import { authorizeChange, filterForUser, type CommitCtx } from './policy'
import { countRecords, insertStmt, loadOrg, updateStmts } from './store'
import { HttpError, isLocalhost, json, nowIso, trail } from './util'

const MAX_CHANGES = 500
const MAX_BODY = 2_000_000
const TABLE_RE = /^[a-z][a-z0-9_]{1,40}$/

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    try {
      if (path.startsWith('/auth/')) return await handleAuth(env, req, path)
      if (path.startsWith('/api/')) {
        if (req.method !== 'GET') csrfCheck(req)
        return await handleApi(env, req, path)
      }
      return env.ASSETS.fetch(req)
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status)
      console.error(e)
      return json({ error: 'INTERNAL', message: 'Lỗi máy chủ. Vui lòng thử lại.' }, 500)
    }
  },
}

function csrfCheck(req: Request) {
  if (req.headers.get('x-mcc') !== '1') throw new HttpError(403, 'CSRF', 'Thiếu header bảo vệ CSRF.')
  const origin = req.headers.get('origin')
  if (origin && origin !== new URL(req.url).origin) throw new HttpError(403, 'CSRF', 'Sai nguồn gọi (origin).')
}

async function handleApi(env: Env, req: Request, path: string): Promise<Response> {
  if (path === '/api/health') return json({ ok: true, at: nowIso() })

  if (path === '/api/setup/seed-demo' && req.method === 'POST') {
    if (env.ALLOW_DEMO_SEED !== 'true' && !(env.DEV_LOGIN === 'true' && isLocalhost(req))) throw new HttpError(404, 'NOT_FOUND', 'Không có.')
    if ((await countRecords(env)) > 0) throw new HttpError(409, 'NOT_EMPTY', 'CSDL đã có dữ liệu — không nạp demo.')
    const tables = buildSeed() as Record<string, Rec[]>
    const stmts = Object.entries(tables).filter(([t]) => t !== 'idempotency_keys').flatMap(([t, rows]) => rows.map((r) => insertStmt(env, t, { ...r, version: r.version ?? 1, updated_at: r.updated_at ?? nowIso() }, null)))
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80))
    await trail(env, req, 'setup.seed_demo', null, { records: stmts.length })
    return json({ ok: true, records: stmts.length })
  }

  const cu = await currentUser(env, req)
  if (path === '/api/me') {
    if (!cu) return json({ error: 'UNAUTHENTICATED', message: 'Chưa đăng nhập.', providers: providers(env), dev_login: devLoginEnabled(env, req) }, 401)
    const { id, display_name, email, org_id, department_id, roles, title } = cu.user
    return json({ user: { id, display_name, email, org_id, department_id, roles, title }, providers: providers(env), dev_login: devLoginEnabled(env, req) })
  }
  if (!cu) throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
  const user = cu.user

  if (path === '/api/bootstrap' && req.method === 'GET') {
    const tables = await loadOrg(env, user.org_id)
    __runtimeLoad(tables, user.id)
    return json({ tables: filterForUser(tables, user), loaded_at: nowIso() })
  }

  if (path === '/api/commit' && req.method === 'POST') return commit(env, req, user)

  throw new HttpError(404, 'NOT_FOUND', 'Không có API này.')
}

async function commit(env: Env, req: Request, user: Rec): Promise<Response> {
  const text = await req.text()
  if (text.length > MAX_BODY) throw new HttpError(413, 'TOO_LARGE', 'Gói thay đổi quá lớn.')
  let body: { idempotency_key?: string; changes?: { table: string; id: string; base_version: number | null; data: Rec }[] }
  try { body = JSON.parse(text) } catch { throw new HttpError(400, 'BAD_JSON', 'Dữ liệu gửi lên không hợp lệ.') }
  const changes = body.changes ?? []
  if (!Array.isArray(changes) || !changes.length) return json({ records: [] })
  if (changes.length > MAX_CHANGES) throw new HttpError(413, 'TOO_MANY', 'Quá nhiều thay đổi trong một lần.')
  const idem = typeof body.idempotency_key === 'string' ? body.idempotency_key.slice(0, 100) : null
  if (idem) {
    const prev = await env.DB.prepare('SELECT response FROM idempotency WHERE key = ? AND user_id = ?').bind(idem, user.id).first<{ response: string }>()
    if (prev) return new Response(prev.response, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  }

  const tables = await loadOrg(env, user.org_id)
  __runtimeLoad(tables, user.id)
  const now = nowIso()
  const ctx: CommitCtx = { now, revokeUsers: new Set(), changes: [] }
  const prepared: { table: string; base: number | null; rec: Rec }[] = []
  const seen = new Set<string>()

  for (const c of changes) {
    if (!c || typeof c.table !== 'string' || !TABLE_RE.test(c.table) || typeof c.id !== 'string' || c.id.length > 80 || !c.data || typeof c.data !== 'object') throw new HttpError(400, 'BAD_CHANGE', 'Thay đổi không hợp lệ.')
    if (c.table === 'idempotency_keys') continue
    const key = c.table + '/' + c.id
    if (seen.has(key)) throw new HttpError(400, 'DUPLICATE_CHANGE', 'Trùng bản ghi trong cùng lần gửi.')
    seen.add(key)
    const old = (tables[c.table] ?? []).find((r) => r.id === c.id)
    if (old && old.org_id && old.org_id !== user.org_id) throw new HttpError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi hoặc bạn không có quyền xem.')
    if (!old && c.base_version != null) throw new HttpError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi hoặc bạn không có quyền xem.')
    if (old && c.base_version == null) throw new HttpError(409, 'DUPLICATE_ID', 'Bản ghi đã tồn tại.')
    if (old && c.base_version !== old.version) throw new HttpError(409, 'VERSION_CONFLICT', `"${old.title ?? old.name ?? old.code ?? c.table}" vừa được người khác cập nhật (phiên bản ${old.version}). Hãy tải lại rồi thử lại.`)
    const neu: Rec = { ...c.data, id: c.id, org_id: old ? old.org_id : user.org_id, updated_at: now, updated_by: user.id, version: old ? old.version + 1 : 1 }
    if (old) { neu.created_at = old.created_at; neu.created_by = old.created_by } else { neu.created_at = now; neu.created_by = user.id }
    ctx.changes.push({ table: c.table, old, neu })
    prepared.push({ table: c.table, base: old ? old.version : null, rec: neu })
  }

  // Kiểm quyền sau khi đã có toàn bộ gói (để nhận biết hiệu ứng phụ hợp lệ trong cùng commit)
  for (const ch of ctx.changes) {
    try { authorizeChange(ch.table, ch.old, ch.neu, user, ctx) } catch (e) {
      if (e instanceof HttpError) await trail(env, req, 'api.denied', user, { table: ch.table, id: ch.neu.id, code: e.code, message: e.message })
      throw e
    }
  }

  const stmts = prepared.flatMap((p) => (p.base == null ? [insertStmt(env, p.table, p.rec, user.id)] : updateStmts(env, p.table, p.rec, p.base, user.id)))
  const response = JSON.stringify({ records: prepared.map((p) => ({ table: p.table, id: p.rec.id, data: p.rec })) })
  stmts.push(env.DB.prepare('INSERT INTO audit_trail (org_id, actor_id, action, detail, ip, at) VALUES (?, ?, ?, ?, ?, ?)').bind(user.org_id, user.id, 'api.commit', JSON.stringify(prepared.map((p) => ({ t: p.table, id: p.rec.id, op: p.base == null ? 'insert' : 'update', v: p.rec.version, status: p.rec.status }))).slice(0, 8000), req.headers.get('cf-connecting-ip'), now))
  if (idem) stmts.push(env.DB.prepare('INSERT INTO idempotency (key, user_id, response, created_at) VALUES (?, ?, ?, ?)').bind(idem, user.id, response, now))
  try {
    await env.DB.batch(stmts)
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    if (/CHECK constraint|UNIQUE constraint|PRIMARY KEY/i.test(msg)) throw new HttpError(409, 'VERSION_CONFLICT', 'Dữ liệu vừa được người khác cập nhật. Hãy tải lại rồi thử lại.')
    if (/append-only/i.test(msg)) throw new HttpError(403, 'APPEND_ONLY', 'Nhật ký kiểm soát không được sửa.')
    throw e
  }
  for (const uid of ctx.revokeUsers) await revokeUserSessions(env, uid)
  // Tài khoản bị vô hiệu hoá → thu hồi mọi phiên ngay
  for (const ch of ctx.changes) if (ch.table === 'users' && ch.old?.status === 'active' && ch.neu.status !== 'active') await revokeUserSessions(env, ch.neu.id)
  return new Response(response, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
}
