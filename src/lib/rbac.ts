// RBAC + scope: deny-by-default, roles composable, security deny thắng allow.
import { ApiError, find, getSessionUserId, T, type Rec } from './db'

export type Action =
  | 'read' | 'list' | 'create' | 'update' | 'submit' | 'assign' | 'approve' | 'reject'
  | 'review' | 'reopen' | 'archive' | 'export' | 'configure' | 'admin'

export const ROLE_LABEL: Record<string, string> = {
  CEO: 'Tổng Giám đốc (CEO)',
  COO: 'Giám đốc vận hành (COO)',
  DEPUTY: 'Phó TGĐ / BGĐ khác',
  HEAD: 'Trưởng phòng',
  TEAM_LEAD: 'Quản lý nhóm',
  STAFF: 'Nhân viên',
  IT_ADMIN: 'Quản trị IT',
  SEC_ADMIN: 'Quản trị bảo mật',
  DATA_STEWARD: 'Data steward',
  FIN_APPROVER: 'Phê duyệt tài chính',
  HR: 'Nhân sự (HR)',
}

export function me(): Rec {
  return find('users', getSessionUserId())!
}

export function rolesOf(u: Rec | undefined): Set<string> {
  if (!u) return new Set()
  const now = Date.now()
  return new Set(
    (u.roles ?? [])
      .filter((b: any) => (!b.valid_to || Date.parse(b.valid_to) > now))
      .map((b: any) => b.role as string),
  )
}

export function headOf(u: Rec): string[] {
  return (u.roles ?? []).filter((b: any) => b.role === 'HEAD' || b.role === 'TEAM_LEAD').map((b: any) => b.scope_id)
}

export function isExec(u: Rec) {
  const r = rolesOf(u)
  return r.has('CEO') || r.has('COO')
}

const BUSINESS = ['dashboard', 'strategy', 'okr', 'task', 'project', 'department', 'plan', 'meeting', 'report', 'approval', 'risk', 'incident', 'finance', 'performance', 'knowledge', 'ai']

function deptOf(rec?: Rec): string | undefined {
  return rec?.department_id ?? rec?.scope_department_id
}

function involves(u: Rec, rec?: Rec): boolean {
  if (!rec) return false
  const ids = [rec.owner_id, rec.reviewer_id, rec.created_by, rec.requester_id, rec.reporter_id, rec.assignee_id, rec.verifier_id, rec.user_id, rec.pm_id, rec.sponsor_id, rec.chair_id]
  if (ids.includes(u.id)) return true
  if (Array.isArray(rec.contributors) && rec.contributors.includes(u.id)) return true
  if (Array.isArray(rec.attendees) && rec.attendees.some((a: any) => a.user_id === u.id)) return true
  if (Array.isArray(rec.members) && rec.members.some((a: any) => a.user_id === u.id)) return true
  if (Array.isArray(rec.approver_ids) && rec.approver_ids.includes(u.id)) return true
  return false
}

/** Kiểm quyền tại "server" (service layer). Trả {ok, reason}. */
export function check(resource: string, action: Action, rec?: Rec, user?: Rec): { ok: boolean; reason?: string } {
  const u = user ?? me()
  if (!u || u.status !== 'active') return { ok: false, reason: 'Tài khoản bị vô hiệu hoá hoặc phiên đã thu hồi.' }
  const r = rolesOf(u)
  // Org isolation
  if (rec?.org_id && u.org_id && rec.org_id !== u.org_id) return { ok: false, reason: 'Khác tổ chức.' }

  // IT/security admin: không mặc định có quyền dữ liệu nghiệp vụ
  const businessRole = ['CEO', 'COO', 'DEPUTY', 'HEAD', 'TEAM_LEAD', 'STAFF', 'FIN_APPROVER', 'HR'].some((x) => r.has(x))
  if (BUSINESS.includes(resource) && !businessRole) {
    if (resource === 'knowledge' && (action === 'read' || action === 'list') && (!rec || rec.classification === 'public' || rec.classification === 'internal')) return { ok: true }
    return { ok: false, reason: 'IT admin không mặc định có quyền dữ liệu nghiệp vụ.' }
  }
  if (resource === 'admin') {
    if (r.has('IT_ADMIN') || r.has('SEC_ADMIN')) return { ok: true }
    if (r.has('DATA_STEWARD') && ['read', 'list', 'configure'].includes(action)) return { ok: true }
    if ((r.has('CEO') || r.has('COO')) && (action === 'read' || action === 'list')) return { ok: true }
    return { ok: false, reason: 'Chỉ quản trị hệ thống.' }
  }
  if (resource === 'notification') return { ok: true }

  const exec = r.has('CEO') || r.has('COO')
  const heads = headOf(u)
  const dep = deptOf(rec)

  switch (resource) {
    case 'finance': {
      if (r.has('CEO') || r.has('COO') || r.has('FIN_APPROVER')) return action === 'configure' ? { ok: false, reason: 'Cấu hình tài chính cần Data steward.' } : { ok: true }
      if (heads.length && (action === 'read' || action === 'list') && (!rec || (rec.cost_center_department_id && heads.includes(rec.cost_center_department_id)))) return { ok: true }
      return { ok: false, reason: 'Dữ liệu tài chính chỉ cho CEO/COO/Tài chính và cost center được cấp.' }
    }
    case 'performance': {
      if (exec || r.has('HR')) return { ok: true }
      if (rec && rec.user_id === u.id && (action === 'read' || action === 'list' || action === 'submit')) return { ok: true }
      if (!rec && action === 'list') return { ok: true }
      return { ok: false, reason: 'Hồ sơ hiệu suất chỉ cho BGĐ, HR và chính người được đánh giá.' }
    }
    case 'strategy': {
      if (action === 'read' || action === 'list') return { ok: true }
      if (action === 'approve') return r.has('CEO') ? { ok: true } : { ok: false, reason: 'Chỉ CEO phê duyệt chiến lược.' }
      return exec ? { ok: true } : { ok: false, reason: 'Chỉ CEO/COO biên tập chiến lược.' }
    }
    case 'dashboard': {
      if (exec) return { ok: true }
      if (rec?.kind === 'department' && heads.includes(rec.id)) return { ok: true }
      if (rec?.kind === 'commercial' && (heads.length > 0 && heads.some((h) => ['KD', 'MKT'].includes(find('departments', h)?.code)))) return { ok: true }
      if (rec?.kind === 'personal') return { ok: true }
      return { ok: false, reason: 'Dashboard này dành cho CEO/COO hoặc trưởng đơn vị.' }
    }
    case 'knowledge': {
      if (!rec) return { ok: true }
      if (rec.classification === 'restricted') {
        const acl: string[] = rec.acl_departments ?? []
        if (r.has('CEO') || heads.some((h) => acl.includes(h)) || acl.includes(u.department_id)) return { ok: true }
        return { ok: false, reason: 'Tài liệu hạn chế (ví dụ công thức Lab) — không thuộc phạm vi được cấp.' }
      }
      if (rec.status !== 'effective' && action === 'read' && !(exec || involves(u, rec) || heads.includes(dep!))) return { ok: false, reason: 'Bản nháp chỉ người soạn/duyệt xem được.' }
      if (['approve'].includes(action)) return exec || heads.includes(dep!) ? { ok: true } : { ok: false, reason: 'Cần trưởng đơn vị hoặc BGĐ ban hành.' }
      return { ok: true }
    }
    case 'ai':
      return { ok: true }
    default: {
      // task/project/okr/plan/meeting/report/approval/risk/incident/department
      if (exec) return { ok: true }
      if (r.has('DEPUTY') && (action === 'read' || action === 'list')) return { ok: true }
      if (!rec) return { ok: true } // list/create — lọc theo scope ở scopeRows
      if (resource === 'okr' && rec.scope_type === 'company' && (action === 'read' || action === 'list')) return { ok: true }
      if (resource === 'department' && (action === 'read' || action === 'list')) {
        if (rec.code === 'LAB' && !heads.includes(rec.id) && u.department_id !== rec.id) return { ok: false, reason: 'Lab độc lập báo cáo TGĐ — không kế thừa quyền.' }
        return { ok: true }
      }
      if (dep && heads.includes(dep)) return { ok: true }
      if (involves(u, rec)) return { ok: true }
      if (resource === 'meeting' && (action === 'read')) return { ok: false, reason: 'Bạn không phải thành phần họp.' }
      return { ok: false, reason: 'Ngoài phạm vi dữ liệu được cấp.' }
    }
  }
}

export function can(resource: string, action: Action, rec?: Rec): boolean {
  return check(resource, action, rec).ok
}

export function assert(resource: string, action: Action, rec?: Rec) {
  const c = check(resource, action, rec)
  if (!c.ok) {
    // Che sự tồn tại khi đọc ngoài phạm vi
    if (rec && (action === 'read')) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi hoặc bạn không có quyền xem.')
    throw new ApiError(403, 'FORBIDDEN', c.reason ?? 'Không có quyền.')
  }
}

/** Lọc danh sách theo scope trước khi tổng hợp/hiển thị */
export function scoped(resource: string, rows: Rec[]): Rec[] {
  return rows.filter((r) => !r.archived_at && check(resource, 'read', r).ok)
}

export function userName(id?: string | null) {
  if (!id) return '—'
  return find('users', id)?.display_name ?? '—'
}
export function deptName(id?: string | null) {
  if (!id) return '—'
  return find('departments', id)?.name ?? '—'
}
export function activeUsers() {
  return T('users').filter((u) => u.status === 'active' && u.org_id === me()?.org_id)
}
