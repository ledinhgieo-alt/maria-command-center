// MCC demo data layer — thay thế PostgreSQL bằng kho dữ liệu trong trình duyệt (localStorage).
// Giữ đúng invariants của đặc tả: UUID, org_id, version (optimistic lock), audit append-only,
// outbox event, idempotency key. Đây là DEMO với dữ liệu giả lập, không phải production.
import { useSyncExternalStore } from 'react'
import { buildSeed } from './seed'

export type Rec = Record<string, any>
export type DB = { tables: Record<string, Rec[]>; meta: { seeded_at: string; schema: number } }

const KEY = 'mcc-demo-db-v1'
const SESSION_KEY = 'mcc-demo-session-v1'
const SCHEMA = 3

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

function init() {
  if (db) return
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
  storageSet(KEY, JSON.stringify(db))
  tick++
  listeners.forEach((l) => l())
}

export function resetDemo() {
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
  const s = storageGet(SESSION_KEY)
  const users = raw('users')
  if (s && users.some((u) => u.id === s && u.status === 'active')) return s
  return users.find((u) => u.code === 'coo')!.id
}
export function setSessionUser(id: string) {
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
