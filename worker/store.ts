import type { Env } from './env'
import type { Rec } from '../src/lib/db'

/** Đọc toàn bộ bản ghi của một tổ chức (kèm bản ghi dùng chung org_id = ''). */
export async function loadOrg(env: Env, orgId: string): Promise<Record<string, Rec[]>> {
  const { results } = await env.DB.prepare("SELECT tbl, data, version FROM records WHERE org_id = ? OR org_id = ''").bind(orgId).all<{ tbl: string; data: string; version: number }>()
  const tables: Record<string, Rec[]> = {}
  // Cột version là nguồn sự thật cho khoá lạc quan (kể cả khi CSDL bị sửa tay bằng SQL)
  for (const r of results) { const rec = JSON.parse(r.data); rec.version = r.version; (tables[r.tbl] ??= []).push(rec) }
  return tables
}

export async function findUserByEmail(env: Env, email: string): Promise<Rec | null> {
  const row = await env.DB.prepare("SELECT data, version FROM records WHERE tbl = 'users' AND lower(json_extract(data, '$.email')) = lower(?) LIMIT 1").bind(email).first<{ data: string; version: number }>()
  return row ? { ...JSON.parse(row.data), version: row.version } : null
}

export async function findUserById(env: Env, id: string): Promise<Rec | null> {
  const row = await env.DB.prepare("SELECT data, version FROM records WHERE tbl = 'users' AND id = ?").bind(id).first<{ data: string; version: number }>()
  return row ? { ...JSON.parse(row.data), version: row.version } : null
}

export async function findUserByCode(env: Env, code: string): Promise<Rec | null> {
  const row = await env.DB.prepare("SELECT data, version FROM records WHERE tbl = 'users' AND json_extract(data, '$.code') = ? LIMIT 1").bind(code).first<{ data: string; version: number }>()
  return row ? { ...JSON.parse(row.data), version: row.version } : null
}

export async function countRecords(env: Env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM records').first<{ n: number }>()
  return r?.n ?? 0
}

export function insertStmt(env: Env, tbl: string, rec: Rec, by: string | null) {
  return env.DB.prepare('INSERT INTO records (tbl, id, org_id, version, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(tbl, rec.id, rec.org_id ?? '', rec.version ?? 1, JSON.stringify(rec), rec.updated_at ?? new Date().toISOString(), by)
}

/** Cập nhật kèm kiểm tra version nguyên tử: lệch version → chèn conflict_guard(x=1) vi phạm CHECK → cả batch rollback. */
export function updateStmts(env: Env, tbl: string, rec: Rec, baseVersion: number, by: string | null) {
  return [
    env.DB.prepare('INSERT INTO conflict_guard (x) SELECT 1 WHERE COALESCE((SELECT version FROM records WHERE tbl = ? AND id = ?), -1) != ?').bind(tbl, rec.id, baseVersion),
    env.DB.prepare('UPDATE records SET version = ?, data = ?, updated_at = ?, updated_by = ? WHERE tbl = ? AND id = ?')
      .bind(rec.version, JSON.stringify(rec), rec.updated_at, by, tbl, rec.id),
  ]
}

export async function saveUser(env: Env, user: Rec) {
  const base = user.version
  user.version = base + 1
  user.updated_at = new Date().toISOString()
  await env.DB.batch(updateStmts(env, 'users', user, base, user.id))
  return user
}
