// MCC demo data layer — thay thế PostgreSQL bằng kho dữ liệu trong trình duyệt (localStorage).
// Giữ đúng invariants của đặc tả: UUID, org_id, version (optimistic lock), audit append-only,
// outbox event, idempotency key. Đây là DEMO với dữ liệu giả lập, không phải production.
import { useSyncExternalStore } from 'react'
import { buildSeed } from './seed'

export type Rec = Record<string, any>
export type DB = { tables: Record<string, Rec[]>; meta: { seeded_at: string; schema: number } }

const KEY = 'mcc-demo-db-v1'
const SESSION_KEY = 'mcc-demo-session-v1'
const SCHEMA = 4

export class ApiError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  request_id: string
  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
    this.request_id = 'req_' + Math.random().toString(36).slice(2, 10)
  }
}

let db: DB
let tick = 0
const listeners = new Set<() => void>()

function storageGet(k: string): string | null {
  try { return localStorage.getItem(k) } catch { return null }
}
function storageSet(k: string, v: string) {
  try { localStorage.setItem(k, v) } catch { /* private mode */ }
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function nowIso() { return new Date().toISOString() }

// ---------- chế độ chạy: demo (localStorage) | server (API + D1, đăng nhập thật) | runtime (bên trong Worker) ----------
export type Mode = 'demo' | 'server' | 'runtime'
let mode: Mode = 'demo'
let serverUserId = ''
export type AuthInfo = { state: 'demo' | 'anon' | 'authed'; providers?: string[]; dev_login?: boolean; error?: string }
let auth: AuthInfo = { state: 'demo' }
export function getMode() { return mode }
export function getAuth() { return auth }
const LOCAL_ONLY = new Set(['idempotency_keys'])
let snapshot = new Map<string, Map<string, { v: number; j: string }>>()
const syncErrorListeners = new Set<(msg: string) => void>()
export function onSyncError(l: (msg: string) => void) { syncErrorListeners.add(l); return () => syncErrorListeners.delete(l) }
const syncStateListeners = new Set<() => void>()
let syncing = 0
export function isSyncing() { return syncing > 0 }

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', 'x-mcc': '1', ...(init?.headers ?? {}) } })
  const ct = res.headers.get('content-type') ?? ''
  if (!ct.includes('application/json')) return { res, body: null as any }
  return { res, body: await res.json() }
}

function takeSnapshot() {
  snapshot = new Map()
  for (const [t, rows] of Object.entries(db.tables)) {
    if (LOCAL_ONLY.has(t)) continue
    const m = new Map<string, { v: number; j: string }>()
    for (const r of rows) m.set(r.id, { v: r.version, j: JSON.stringify(r) })
    snapshot.set(t, m)
  }
}

/** Gọi trước khi render: phát hiện có backend thật hay không. */
export async function bootstrapBackend(): Promise<AuthInfo> {
  try {
    const { res, body } = await api('/api/me')
    if (!body) { auth = { state: 'demo' }; return auth } // không có API (bản demo tĩnh)
    mode = 'server'
    if (res.status === 401) { auth = { state: 'anon', providers: body.providers, dev_login: body.dev_login, error: new URLSearchParams(location.search).get('auth_error') ?? undefined }; db = { tables: {}, meta: { seeded_at: nowIso(), schema: SCHEMA } }; return auth }
    if (!res.ok) throw new Error(body?.message ?? 'Lỗi máy chủ')
    serverUserId = body.user.id
    await loadFromServer()
    auth = { state: 'authed', providers: body.providers }
    return auth
  } catch (e) {
    if (mode === 'server') throw e
    auth = { state: 'demo' }
    return auth
  }
}

async function loadFromServer() {
  const { res, body } = await api('/api/bootstrap')
  if (!res.ok || !body) throw new Error(body?.message ?? 'Không tải được dữ liệu')
  db = { tables: body.tables, meta: { seeded_at: body.loaded_at, schema: SCHEMA } }
  takeSnapshot()
}

export async function reloadFromServer() {
  await loadFromServer()
  tick++
  listeners.forEach((l) => l())
}

export async function logout() {
  await api('/auth/logout', { method: 'POST' })
  location.href = '/login'
}

/** Diff so với lần đồng bộ trước → gửi /api/commit. Server kiểm quyền, version, chuẩn hoá actor/time, audit. */
let commitChain: Promise<void> = Promise.resolve()
let commitQueued = false
function scheduleCommit() {
  if (commitQueued) return
  commitQueued = true
  queueMicrotask(() => {
    commitQueued = false
    commitChain = commitChain.then(sendCommit)
  })
}
async function sendCommit() {
  const changes: { table: string; id: string; base_version: number | null; data: Rec }[] = []
  for (const [t, rows] of Object.entries(db.tables)) {
    if (LOCAL_ONLY.has(t)) continue
    const snap = snapshot.get(t)
    for (const r of rows) {
      const s = snap?.get(r.id)
      const j = JSON.stringify(r)
      if (!s) changes.push({ table: t, id: r.id, base_version: null, data: r })
      else if (s.j !== j) changes.push({ table: t, id: r.id, base_version: s.v, data: r })
    }
  }
  if (!changes.length) return
  syncing++; syncStateListeners.forEach((l) => l())
  try {
    const { res, body } = await api('/api/commit', { method: 'POST', body: JSON.stringify({ idempotency_key: uuid(), changes }) })
    if (!res.ok || !body) {
      const msg = body?.message ?? `Máy chủ từ chối thay đổi (HTTP ${res.status}).`
      if (res.status === 401) { location.href = '/login'; return }
      syncErrorListeners.forEach((l) => l(msg + ' Dữ liệu đã được tải lại từ máy chủ.'))
      await reloadFromServer()
      return
    }
    const sent = new Map(changes.map((c) => [c.table + '/' + c.id, JSON.stringify(c.data)]))
    for (const s of body.records as { table: string; id: string; data: Rec }[]) {
      const rows = raw(s.table)
      const local = rows.find((r) => r.id === s.id)
      if (!snapshot.has(s.table)) snapshot.set(s.table, new Map())
      if (local && JSON.stringify(local) !== sent.get(s.table + '/' + s.id)) {
        // người dùng sửa tiếp trong lúc chờ: giữ bản local, chỉ cập nhật version để lần đồng bộ sau gửi tiếp
        local.version = s.data.version
        snapshot.get(s.table)!.set(s.id, { v: s.data.version, j: JSON.stringify(s.data) })
        scheduleCommit()
        continue
      }
      if (local) { for (const k of Object.keys(local)) if (!(k in s.data)) delete local[k]; Object.assign(local, s.data) } else rows.push(s.data)
      snapshot.get(s.table)!.set(s.id, { v: s.data.version, j: JSON.stringify(local ?? s.data) })
    }
    tick++
    listeners.forEach((l) => l())
  } catch {
    syncErrorListeners.forEach((l) => l('Mất kết nối máy chủ — thay đổi chưa được lưu. Đang tải lại.'))
    try { await reloadFromServer() } catch { /* offline */ }
  } finally { syncing--; syncStateListeners.forEach((l) => l()) }
}

/** Dùng bên trong Worker: nạp dữ liệu đã đọc từ D1 và đặt người dùng của request. */
export function __runtimeLoad(tables: Record<string, Rec[]>, userId: string) {
  mode = 'runtime'
  serverUserId = userId
  db = { tables, meta: { seeded_at: nowIso(), schema: SCHEMA } }
}
export function __runtimeTables() { return db.tables }

function init() {
  if (db) return
  if (mode !== 'demo') { db = { tables: {}, meta: { seeded_at: nowIso(), schema: SCHEMA } }; return }
  const raw = storageGet(KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as DB
      if (parsed.meta?.schema === SCHEMA) { db = parsed; return }
    } catch { /* ignore */ }
  }
  db = { tables: buildSeed() as any, meta: { seeded_at: nowIso(), schema: SCHEMA } }
  storageSet(KEY, JSON.stringify(db))
}

export function persist() {
  if (mode === 'runtime') return
  if (mode === 'demo') storageSet(KEY, JSON.stringify(db))
  tick++
  listeners.forEach((l) => l())
  if (mode === 'server') scheduleCommit()
}

export function resetDemo() {
  if (mode !== 'demo') throw new ApiError(403, 'NOT_DEMO', 'Môi trường vận hành không cho phép khôi phục dữ liệu demo.')
  db = { tables: buildSeed() as any, meta: { seeded_at: nowIso(), schema: SCHEMA } }
  persist()
}

export function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Hook: re-render khi dữ liệu thay đổi */
export function useDB() {
  init()
  useSyncExternalStore(subscribe, () => tick)
  return db
}

export function getDB() { init(); return db }

/** Bảng thô (chỉ dùng cho ghi/hạ tầng). */
export function raw(name: string): Rec[] {
  init()
  if (!db.tables[name]) db.tables[name] = []
  return db.tables[name]
}

/** Đọc có lọc tenant (org_id) — tương đương RLS phòng thủ: không bao giờ trả dữ liệu tổ chức khác. */
export function currentOrgId(): string | undefined {
  return raw('users').find((u) => u.id === getSessionUserId())?.org_id
}
export function T(name: string): Rec[] {
  const org = currentOrgId()
  return raw(name).filter((r) => !r.org_id || r.org_id === org)
}

export function find(table: string, id: string | undefined | null): Rec | undefined {
  if (!id) return undefined
  return T(table).find((r) => r.id === id)
}

export function mustFind(table: string, id: string): Rec {
  const r = find(table, id)
  if (!r) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi hoặc bạn không có quyền xem.')
  return r
}

// ---------- session (persona demo, không cần đăng nhập) ----------
export function getSessionUserId(): string {
  init()
  if (mode !== 'demo') return serverUserId
  const s = storageGet(SESSION_KEY)
  const users = raw('users')
  if (s && users.some((u) => u.id === s && u.status === 'active')) return s
  return users.find((u) => u.code === 'coo')!.id
}
export function setSessionUser(id: string) {
  if (mode !== 'demo') throw new ApiError(403, 'NOT_DEMO', 'Môi trường vận hành: đổi vai trò bằng cách đăng nhập tài khoản khác.')
  storageSet(SESSION_KEY, id)
  persist()
}

// ---------- write primitives ----------
export function insert(table: string, data: Record<string, any>, actorId?: string): Rec {
  const now = nowIso()
  const actor = actorId ?? getSessionUserId()
  const rec: Rec = {
    id: uuid(),
    org_id: currentOrgId(),
    created_at: now,
    updated_at: now,
    created_by: actor,
    updated_by: actor,
    ...data,
    version: 1,
  }
  raw(table).push(rec)
  return rec
}

/** PATCH với If-Match version; sai version → 409 */
export function patch(table: string, id: string, changes: Record<string, any>, expectedVersion?: number, actorId?: string): Rec {
  const rec = mustFind(table, id)
  if (expectedVersion !== undefined && rec.version !== expectedVersion) {
    throw new ApiError(409, 'VERSION_CONFLICT', `Bản ghi đã được người khác cập nhật (phiên bản ${rec.version}, bạn đang giữ ${expectedVersion}). Hãy tải lại.`)
  }
  Object.assign(rec, changes, { updated_at: nowIso(), updated_by: actorId ?? getSessionUserId(), version: rec.version + 1 })
  return rec
}

const SENSITIVE = ['phone', 'salary', 'national_id', 'secret', 'token', 'password', 'bank_account']
export function redact(obj: any): any {
  if (!obj || typeof obj !== 'object') return obj
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE.some((s) => k.toLowerCase().includes(s))) out[k] = '***'
    else if (Array.isArray(v)) out[k] = `[${v.length} mục]`
    else if (v && typeof v === 'object') out[k] = '{…}'
    else out[k] = v
  }
  return out
}

/** Audit append-only */
export function audit(action: string, entity_type: string, entity_id: string, before?: any, after?: any, reason?: string) {
  const r = insert('audit_logs', {
    actor_id: getSessionUserId(),
    action,
    entity_type,
    entity_id,
    request_id: 'req_' + Math.random().toString(36).slice(2, 10),
    before_redacted: before ? redact(before) : null,
    after_redacted: after ? redact(after) : null,
    reason: reason ?? null,
    occurred_at: nowIso(),
  })
  return r
}

/** Idempotency: cùng key + cùng body → trả kết quả cũ; khác body → 409 */
export function withIdempotency<R>(key: string | undefined, route: string, body: any, fn: () => R): R {
  if (!key) return fn()
  const actor = getSessionUserId()
  const hash = JSON.stringify(body ?? {})
  const existing = raw('idempotency_keys').find((k) => k.key === key && k.route === route && k.actor_id === actor)
  if (existing) {
    if (existing.request_hash !== hash) throw new ApiError(409, 'IDEMPOTENCY_MISMATCH', 'Idempotency-Key đã dùng với nội dung khác.')
    existing.replayed = (existing.replayed ?? 0) + 1
    persist()
    return existing.response as R
  }
  const res = fn()
  insert('idempotency_keys', { actor_id: actor, route, key, request_hash: hash, response: res, status: 'done', replayed: 0 })
  return res
}
