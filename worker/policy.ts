// Chính sách đọc/ghi phía máy chủ — tái sử dụng đúng hàm RBAC và state machine của ứng dụng.
import type { Rec } from '../src/lib/db'
import { check, rolesOf } from '../src/lib/rbac'
import { MACHINES, currentApprovers } from '../src/lib/machines'
import { HttpError } from './util'

const NEVER_SEND = new Set(['idempotency_keys'])
const ADMIN_READ = new Set(['outbox_events', 'sessions', 'backups', 'restore_drills', 'system_health', 'sync_runs', 'ai_tool_calls', 'delivery_attempts'])
const PERSONAL = new Set(['notifications', 'notification_acks', 'notification_preferences', 'ai_messages', 'ai_feedback', 'ai_sessions', 'ai_drafts'])
const FINANCE = new Set(['budget_snapshots', 'cash_forecasts', 'receivable_snapshots', 'working_capital', 'profitability_facts', 'finance_scenarios', 'forecasts'])
/** Bảng có kiểm quyền theo bản ghi khi đọc */
const READ_RESOURCE: Record<string, string> = { tasks: 'task', meetings: 'meeting', incidents: 'incident', documents: 'knowledge', assessments: 'performance', development_plans: 'performance' }
/** Bảng chính có kiểm quyền theo bản ghi khi ghi (gồm các bảng có state machine) */
const MACHINE_BY_TABLE: Record<string, { key: string; resource: string }> = Object.fromEntries(Object.entries(MACHINES).map(([k, m]) => [m.table, { key: k, resource: m.resource }]))
const WRITE_RESOURCE: Record<string, string> = { ...Object.fromEntries(Object.entries(MACHINE_BY_TABLE).map(([t, m]) => [t, m.resource])), meetings: 'meeting', risk_register: 'risk' }
const CONFIG = new Set(['config_items', 'catalog_items', 'sla_policies', 'ai_model_configs', 'metric_definitions', 'alert_rules', 'approval_policies', 'approval_types', 'health_policies', 'okr_scoring_rules', 'okr_cycles', 'evaluation_rubrics', 'report_templates', 'task_templates', 'meeting_templates'])
const SYSTEM = new Set(['integrations', 'sync_runs', 'system_health', 'backups', 'restore_drills'])
/** Bản ghi sự kiện do hệ thống phát khi người dùng thao tác: ai cũng được tạo, chỉ quản trị được sửa (replay) */
const SYSTEM_EVENTS = new Set(['outbox_events', 'delivery_attempts'])
const BIZ_ROLES = ['CEO', 'COO', 'DEPUTY', 'HEAD', 'TEAM_LEAD', 'STAFF', 'FIN_APPROVER', 'HR']
const PROTECTED_ROLES = ['CEO', 'COO', 'FIN_APPROVER']

const isAdmin = (u: Rec) => { const r = rolesOf(u); return r.has('IT_ADMIN') || r.has('SEC_ADMIN') }
const isExec = (u: Rec) => { const r = rolesOf(u); return r.has('CEO') || r.has('COO') }
const isBusiness = (u: Rec) => BIZ_ROLES.some((x) => rolesOf(u).has(x))

/** Lọc dữ liệu gửi xuống trình duyệt theo quyền của người dùng. */
export function filterForUser(tables: Record<string, Rec[]>, u: Rec): Record<string, Rec[]> {
  const out: Record<string, Rec[]> = {}
  const admin = check('admin', 'read', undefined, u).ok
  const visible = new Set<string>()
  for (const [t, rows] of Object.entries(tables)) {
    if (NEVER_SEND.has(t) || t === 'audit_logs') continue
    let keep: Rec[]
    if (ADMIN_READ.has(t)) keep = admin ? rows : []
    else if (PERSONAL.has(t)) keep = rows.filter((r) => r.user_id === u.id)
    else if (FINANCE.has(t)) keep = rows.filter((r) => check('finance', 'read', r, u).ok)
    else if (READ_RESOURCE[t]) keep = rows.filter((r) => check(READ_RESOURCE[t], 'read', r, u).ok)
    else if (t === 'approval_requests') keep = rows.filter((r) => r.requester_id === u.id || (r.steps ?? []).some((s: any) => (s.approver_ids ?? []).includes(u.id)) || currentApprovers(r).includes(u.id) || check('approval', 'read', r, u).ok)
    else if (t === 'feedback') keep = rows.filter((r) => isExec(u) || rolesOf(u).has('HR') || r.subject_user_id === u.id || r.from_user_id === u.id)
    else if (t === 'approval_actions') keep = rows // lọc sau theo yêu cầu phê duyệt nhìn thấy
    else keep = rows
    out[t] = keep
    for (const r of keep) visible.add(r.id)
  }
  if (out.approval_actions) out.approval_actions = out.approval_actions.filter((a) => visible.has(a.request_id))
  out.audit_logs = (tables.audit_logs ?? []).filter((l) => admin || isExec(u) || l.actor_id === u.id || visible.has(l.entity_id))
  if (out.users) out.users = out.users.map((x) => { const { password, password_hash, mfa_secret, ...rest } = x as any; return rest })
  return out
}

export type CommitCtx = { now: string; revokeUsers: Set<string>; changes: { table: string; old?: Rec; neu: Rec }[] }

/** Kiểm quyền một thay đổi. Ném HttpError nếu bị từ chối. */
export function authorizeChange(table: string, old: Rec | undefined, neu: Rec, u: Rec, ctx: CommitCtx) {
  const admin = isAdmin(u)
  const canConfigure = check('admin', 'configure', undefined, u).ok
  const deny = (msg: string) => { throw new HttpError(403, 'FORBIDDEN', msg) }

  if (table === 'organizations') deny('Không sửa thông tin tổ chức qua ứng dụng.')
  if (table === 'audit_logs') {
    if (old) deny('Nhật ký kiểm soát là append-only — không được sửa.')
    neu.actor_id = u.id
    neu.occurred_at = ctx.now
    return
  }
  if (table === 'users') return authorizeUser(old, neu, u, admin)
  if (table === 'sessions') {
    if (!admin) deny('Chỉ quản trị bảo mật được thu hồi phiên.')
    if (neu.user_id) ctx.revokeUsers.add(neu.user_id)
    return
  }
  if (CONFIG.has(table)) { if (!(canConfigure || isExec(u))) deny('Cấu hình chỉ do quản trị hệ thống hoặc BGĐ thay đổi.'); return }
  if (SYSTEM.has(table)) { if (!canConfigure) deny('Chỉ quản trị hệ thống.'); return }
  if (SYSTEM_EVENTS.has(table)) { if (old && !admin) deny('Chỉ quản trị được replay sự kiện.'); return }
  if (PERSONAL.has(table)) {
    if (old) { if (old.user_id !== u.id) deny('Không sửa dữ liệu cá nhân của người khác.'); if (neu.user_id !== old.user_id) deny('Không đổi chủ sở hữu.'); return }
    if (table === 'notifications') return // thông báo do hệ thống phát cho người nhận
    if (neu.user_id !== u.id) deny('Chỉ tạo dữ liệu cá nhân cho chính mình.')
    return
  }
  if (FINANCE.has(table)) {
    if (check('finance', old ? 'update' : 'create', old ?? neu, u).ok || canConfigure) return
    deny('Dữ liệu tài chính chỉ cho CEO/COO/Tài chính.')
  }
  if (table === 'alerts' && canConfigure && String(neu.dedupe_key ?? '').startsWith('R20-SYNC')) return // cảnh báo kỹ thuật do job đồng bộ tạo/đóng

  const res = WRITE_RESOURCE[table]
  if (res) {
    if (old) {
      if (old.org_id !== neu.org_id) deny('Không chuyển bản ghi sang tổ chức khác.')
      const approver = table === 'approval_requests' && currentApprovers(old).includes(u.id) && old.requester_id !== u.id
      if (!approver && !check(res, 'update', old, u).ok) deny(check(res, 'update', old, u).reason ?? 'Ngoài phạm vi được cấp.')
      validateTransition(table, old, neu, u, ctx)
    } else if (!check(res, 'create', neu, u).ok) deny(check(res, 'create', neu, u).reason ?? 'Không có quyền tạo.')
    return
  }
  if (!(isBusiness(u) || admin)) deny('Tài khoản không có vai trò nghiệp vụ.')
}

function authorizeUser(old: Rec | undefined, neu: Rec, u: Rec, admin: boolean) {
  const deny = (msg: string) => { throw new HttpError(403, 'FORBIDDEN', msg) }
  const rolesKey = (x?: Rec) => JSON.stringify((x?.roles ?? []).map((r: any) => [r.role, r.scope_type, r.scope_id, r.valid_to ?? null]))
  if (old && old.id === u.id && !admin) {
    for (const k of ['roles', 'status', 'email', 'org_id', 'department_id', 'code']) if (JSON.stringify(old[k]) !== JSON.stringify(neu[k])) deny('Không tự thay đổi vai trò, trạng thái hoặc đơn vị của mình.')
    return
  }
  if (!admin) deny('Chỉ quản trị IT/bảo mật quản lý tài khoản.')
  if (old && old.id === u.id && (rolesKey(old) !== rolesKey(neu) || old.status !== neu.status)) deny('Không tự cấp quyền hoặc tự đổi trạng thái tài khoản của mình.')
  const before = new Set((old?.roles ?? []).map((r: any) => r.role))
  const added = (neu.roles ?? []).map((r: any) => r.role).filter((r: string) => !before.has(r))
  if (added.some((r: string) => PROTECTED_ROLES.includes(r))) deny('IT không tự cấp vai trò BGĐ/tài chính — cần quyết định của BGĐ và thao tác trực tiếp trên CSDL có kiểm soát.')
}

function validateTransition(table: string, old: Rec, neu: Rec, u: Rec, ctx: CommitCtx) {
  const m = MACHINE_BY_TABLE[table]
  if (!m || old.status === neu.status) {
    // Phê duyệt: thêm quyết định vào bước hiện tại chỉ dành cho người duyệt
    if (table === 'approval_requests' && old.status === 'in_review' && JSON.stringify(old.steps) !== JSON.stringify(neu.steps) && !(currentApprovers(old).includes(u.id) && old.requester_id !== u.id)) throw new HttpError(403, 'NOT_APPROVER', 'Bạn không phải người duyệt của bước hiện tại.')
    return
  }
  if (table === 'approval_requests' && old.status === 'in_review' && ['approved', 'rejected', 'returned'].includes(neu.status)) {
    if (old.requester_id === u.id) throw new HttpError(403, 'SELF_APPROVAL', 'Không được tự duyệt yêu cầu của chính mình.')
    if (!currentApprovers(old).includes(u.id)) throw new HttpError(403, 'NOT_APPROVER', 'Bạn không phải người duyệt của bước hiện tại.')
    return
  }
  const machine = MACHINES[m.key]
  const edges = Object.values(machine.actions).filter((t) => t.from.includes(old.status) && t.to === neu.status)
  if (!edges.length) {
    // Hiệu ứng phụ hợp lệ: bản cũ chuyển "hết hiệu lực" khi bản mới cùng bảng được ban hành trong cùng commit
    if (neu.status === 'superseded' && ctx.changes.some((c) => c.table === table && c.old && c.old.status !== c.neu.status && ['effective', 'approved'].includes(c.neu.status))) return
    throw new HttpError(422, 'INVALID_TRANSITION', `Không được chuyển "${old.status}" → "${neu.status}" cho ${machine.label}.`)
  }
  const ok = edges.some((t) => check(m.resource, (t.perm ?? 'update') as any, old, u).ok && !(t.who?.(u, old)))
  if (!ok) throw new HttpError(403, 'FORBIDDEN', edges[0].who?.(u, old) ?? 'Bạn không được thực hiện chuyển trạng thái này.')
}
