// State machines — không PATCH status trực tiếp; mọi chuyển trạng thái qua POST /:id/actions/{action}
import { ApiError, audit, find, mustFind, nowIso, patch, persist, raw, T, withIdempotency, type Rec } from './db'
import { emit } from './events'
import { check, headOf, me, rolesOf } from './rbac'

type Ctx = { reason?: string; actor: Rec }
type Tr = {
  from: string[]
  to: string
  label: string
  tone?: 'primary' | 'danger' | 'ghost'
  reason?: boolean
  perm?: 'update' | 'approve' | 'submit' | 'assign' | 'review' | 'reopen' | 'archive'
  who?: (u: Rec, r: Rec) => string | null // trả lý do từ chối hoặc null
  guard?: (r: Rec, c: Ctx) => string | null // lỗi 422
  effect?: (r: Rec, c: Ctx) => void
  notify?: (r: Rec) => (string | undefined)[]
}
type Machine = { table: string; resource: string; label: string; link: (r: Rec) => string; actions: Record<string, Tr> }

const isExec = (u: Rec) => rolesOf(u).has('CEO') || rolesOf(u).has('COO')
const isHeadOf = (u: Rec, dep?: string) => !!dep && headOf(u).includes(dep)
const onlyOwner = (u: Rec, r: Rec) => (u.id === r.owner_id ? null : 'Chỉ người chịu trách nhiệm (owner) thực hiện.')
const managerOrExec = (u: Rec, r: Rec) => (isExec(u) || isHeadOf(u, r.department_id) || u.id === r.created_by ? null : 'Cần người giao việc, trưởng đơn vị hoặc BGĐ.')
const managerOf = (userId?: string) => {
  const u = find('users', userId)
  if (!u) return undefined
  return find('departments', u.department_id)?.manager_user_id
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Bản nháp', assigned: 'Đã giao', accepted: 'Đã nhận', in_progress: 'Đang thực hiện', submitted: 'Chờ nghiệm thu',
  completed: 'Hoàn thành', cancelled: 'Đã huỷ', returned: 'Trả lại', approved: 'Đã duyệt', active: 'Đang thực hiện',
  on_hold: 'Tạm dừng', closing: 'Đang đóng', closed: 'Đã đóng', reviewed: 'Đã review', in_review: 'Chờ duyệt',
  rejected: 'Từ chối', implemented: 'Đã thực hiện', open: 'Mở', acknowledged: 'Đã tiếp nhận', investigating: 'Đang điều tra',
  resolved: 'Đã xử lý', reopened: 'Mở lại', contained: 'Đã khoanh vùng', action: 'Đang khắc phục', verified: 'Đã xác minh',
  review: 'Đang review', effective: 'Hiệu lực', superseded: 'Hết hiệu lực', archived: 'Lưu trữ', generated: 'Đã tổng hợp',
  published: 'Đã phát hành', failed: 'Lỗi', issued: 'Đã ban hành', revoked: 'Đã thu hồi', confirmed: 'Đã xác nhận',
  proposed: 'Đề xuất', converted: 'Đã thành dự án', pilot: 'Đang thí điểm', scheduled: 'Đã lên lịch', done: 'Xong',
  finalized: 'Chốt', self_submitted: 'Đã tự đánh giá', manager_reviewed: 'QL đã đánh giá', planned: 'Kế hoạch', late: 'Nguy cơ trễ',
  on_track: 'Ổn định', healthy: 'Hoạt động', success: 'Hoàn thành', registration: 'Đăng ký', disabled: 'Vô hiệu', in_progress_x: '', achieved: 'Đạt', at_risk: 'Cần chú ý', not_started: 'Chưa bắt đầu', pending: 'Chờ', skipped: 'Bỏ qua',
}

export const MACHINES: Record<string, Machine> = {
  task: {
    table: 'tasks', resource: 'task', label: 'Công việc', link: (r) => `/tasks/${r.id}`,
    actions: {
      assign: {
        from: ['draft'], to: 'assigned', label: 'Giao việc', tone: 'primary', perm: 'assign', who: managerOrExec,
        guard: (r) => (!r.owner_id ? 'Thiếu người chịu trách nhiệm (owner).' : !r.due_at ? 'Thiếu deadline.' : r.reviewer_id && r.reviewer_id === r.owner_id ? 'Người nghiệm thu phải khác owner.' : null),
        notify: (r) => [r.owner_id, ...(r.contributors ?? [])],
      },
      accept: { from: ['assigned'], to: 'accepted', label: 'Xác nhận nhận việc', tone: 'primary', who: onlyOwner, notify: (r) => [r.created_by] },
      start: { from: ['accepted'], to: 'in_progress', label: 'Bắt đầu làm', tone: 'primary', who: onlyOwner },
      submit: {
        from: ['in_progress'], to: 'submitted', label: 'Gửi nghiệm thu', tone: 'primary', who: onlyOwner,
        guard: (r) => {
          const miss = (r.acceptance ?? []).filter((a: any) => a.required && !a.evidence)
          return miss.length ? `Thiếu bằng chứng cho tiêu chí bắt buộc: ${miss.map((m: any) => m.text).join('; ')}` : null
        },
        notify: (r) => [r.reviewer_id],
      },
      complete: {
        from: ['submitted'], to: 'completed', label: 'Nghiệm thu đạt', tone: 'primary',
        who: (u, r) => (u.id === r.owner_id ? 'Owner không tự nghiệm thu.' : u.id === r.reviewer_id || (!r.reviewer_id && (isExec(u) || isHeadOf(u, r.department_id))) ? null : 'Chỉ người nghiệm thu được chỉ định.'),
        effect: (r) => { r.completed_at = nowIso(); r.progress = 100; (r.acceptance ?? []).forEach((a: any) => (a.passed = true)) },
        notify: (r) => [r.owner_id, r.created_by],
      },
      return: {
        from: ['submitted'], to: 'in_progress', label: 'Trả lại làm lại', tone: 'danger', reason: true,
        who: (u, r) => (u.id === r.reviewer_id || isExec(u) || isHeadOf(u, r.department_id) ? (u.id === r.owner_id ? 'Owner không tự trả lại.' : null) : 'Chỉ người nghiệm thu.'),
        effect: (r) => { r.return_count = (r.return_count ?? 0) + 1 },
        notify: (r) => [r.owner_id],
      },
      reopen: { from: ['completed'], to: 'in_progress', label: 'Mở lại', tone: 'ghost', reason: true, who: (u, r) => (u.id === r.reviewer_id || isExec(u) ? null : 'Chỉ reviewer/BGĐ mở lại.'), effect: (r) => { r.completed_at = null; r.reopen_count = (r.reopen_count ?? 0) + 1 }, notify: (r) => [r.owner_id] },
      cancel: { from: ['draft', 'assigned', 'accepted', 'in_progress'], to: 'cancelled', label: 'Huỷ việc', tone: 'danger', reason: true, who: managerOrExec, notify: (r) => [r.owner_id] },
    },
  },
  project: {
    table: 'projects', resource: 'project', label: 'Dự án', link: (r) => `/projects/${r.id}`,
    actions: {
      submit: { from: ['draft'], to: 'submitted', label: 'Trình duyệt', tone: 'primary', guard: (r) => (!r.sponsor_id || !r.pm_id ? 'Dự án phải có sponsor và PM.' : null), notify: (r) => [r.sponsor_id] },
      approve: { from: ['submitted'], to: 'approved', label: 'Phê duyệt', tone: 'primary', who: (u, r) => (u.id === r.sponsor_id || isExec(u) ? (u.id === r.pm_id ? 'PM không tự duyệt.' : null) : 'Chỉ sponsor/BGĐ.'), effect: (r) => { r.baseline_locked_at = nowIso() }, notify: (r) => [r.pm_id] },
      activate: { from: ['approved'], to: 'active', label: 'Kích hoạt', tone: 'primary' },
      hold: { from: ['active'], to: 'on_hold', label: 'Tạm dừng', tone: 'ghost', reason: true },
      resume: { from: ['on_hold'], to: 'active', label: 'Tiếp tục', tone: 'primary' },
      start_close: { from: ['active'], to: 'closing', label: 'Bắt đầu đóng', tone: 'ghost' },
      close: {
        from: ['closing'], to: 'closed', label: 'Đóng dự án', tone: 'primary',
        who: (u, r) => (u.id === r.sponsor_id || isExec(u) ? null : 'Sponsor duyệt đóng.'),
        guard: (r) => {
          const open = T('tasks').filter((t) => t.project_id === r.id && !['completed', 'cancelled'].includes(t.status))
          const ms = T('project_milestones').filter((m) => m.project_id === r.id && m.status !== 'achieved')
          if (open.length) return `Còn ${open.length} công việc chưa hoàn thành.`
          if (ms.length) return `Còn ${ms.length} milestone chưa nghiệm thu.`
          if (!r.finance_confirmed) return 'Tài chính chưa xác nhận chi phí cuối.'
          return null
        },
      },
      cancel: { from: ['draft', 'submitted', 'approved', 'active', 'on_hold'], to: 'cancelled', label: 'Huỷ dự án', tone: 'danger', reason: true, who: (u) => (isExec(u) ? null : 'Chỉ BGĐ huỷ dự án.') },
    },
  },
  objective: {
    table: 'objectives', resource: 'okr', label: 'Objective', link: (r) => `/okrs/objectives/${r.id}`,
    actions: {
      submit: {
        from: ['draft', 'returned'], to: 'submitted', label: 'Gửi duyệt', tone: 'primary', who: (u, r) => (u.id === r.owner_id || u.id === r.created_by ? null : 'Chỉ owner gửi duyệt.'),
        guard: (r) => {
          const krs = T('key_results').filter((k) => k.objective_id === r.id)
          if (!krs.length) return 'Objective cần ít nhất 1 Key Result.'
          const bad = krs.find((k) => k.metric_mode !== 'milestone' && (k.baseline === null || k.target === null || !k.unit))
          if (bad) return `KR "${bad.title}" thiếu baseline/target/đơn vị.`
          const badRubric = krs.find((k) => k.metric_mode !== 'milestone' && Number(k.baseline) === Number(k.target) && !k.rubric)
          if (badRubric) return `KR "${badRubric.title}" có target = baseline cần rubric.`
          return null
        },
        notify: (r) => [r.scope_type === 'company' ? T('users').find((u) => u.code === 'ceo')?.id : r.scope_type === 'department' ? T('users').find((u) => u.code === 'coo')?.id : managerOf(r.owner_id)],
      },
      approve: {
        from: ['submitted'], to: 'approved', label: 'Phê duyệt', tone: 'primary', perm: 'approve',
        who: (u, r) => {
          if (u.id === r.owner_id) return 'Không tự duyệt OKR của mình.'
          if (r.scope_type === 'company') return rolesOf(u).has('CEO') ? null : 'OKR công ty do CEO duyệt.'
          if (r.scope_type === 'department') return isExec(u) ? null : 'OKR phòng ban do COO review.'
          return isExec(u) || isHeadOf(u, r.department_id) ? null : 'Quản lý trực tiếp xác nhận.'
        },
        effect: (r) => { r.approved_at = nowIso(); r.version_no = (r.version_no ?? 1) },
        notify: (r) => [r.owner_id],
      },
      return: { from: ['submitted'], to: 'returned', label: 'Trả lại', tone: 'danger', reason: true, who: (u, r) => (u.id === r.owner_id ? 'Không tự trả lại.' : null), notify: (r) => [r.owner_id] },
      activate: { from: ['approved'], to: 'active', label: 'Bắt đầu chu kỳ (khoá baseline)', tone: 'primary', effect: (r) => { T('key_results').filter((k) => k.objective_id === r.id).forEach((k) => (k.baseline_locked = true)) } },
      review: { from: ['active'], to: 'reviewed', label: 'Chốt review', tone: 'primary', who: (u, r) => (u.id === r.owner_id ? 'Reviewer khác owner.' : null) },
      close: { from: ['reviewed'], to: 'closed', label: 'Đóng', tone: 'ghost' },
    },
  },
  approval: {
    table: 'approval_requests', resource: 'approval', label: 'Yêu cầu phê duyệt', link: (r) => `/approvals/${r.id}`,
    actions: {
      submit: { from: ['draft', 'returned'], to: 'in_review', label: 'Gửi duyệt', tone: 'primary', who: (u, r) => (u.id === r.requester_id ? null : 'Chỉ người đề nghị.'), guard: (r) => routeApproval(r), notify: (r) => currentApprovers(r) },
      cancel: { from: ['draft', 'returned', 'in_review'], to: 'cancelled', label: 'Huỷ yêu cầu', tone: 'danger', reason: true, who: (u, r) => (u.id === r.requester_id ? null : 'Chỉ người đề nghị.') },
      implement: { from: ['approved'], to: 'implemented', label: 'Xác nhận đã triển khai', tone: 'primary', guard: (r) => (!r.implementation_evidence ? 'Cần bằng chứng triển khai.' : null), who: (u, r) => (u.id === r.requester_id || isExec(u) ? null : 'Người đề nghị xác nhận.') },
    },
  },
  alert: {
    table: 'alerts', resource: 'risk', label: 'Cảnh báo', link: (r) => `/risks/alerts/${r.id}`,
    actions: {
      ack: { from: ['open', 'reopened'], to: 'acknowledged', label: 'Tiếp nhận', tone: 'primary', effect: (r) => { r.ack_at = nowIso() }, who: (u, r) => (u.id === r.owner_id || isExec(u) ? null : 'Chỉ owner/BGĐ tiếp nhận.') },
      investigate: { from: ['acknowledged'], to: 'investigating', label: 'Điều tra', tone: 'primary' },
      resolve: { from: ['investigating'], to: 'resolved', label: 'Đã xử lý', tone: 'primary', guard: (r) => (r.severity === 'critical' && !r.evidence ? 'Cảnh báo critical cần bằng chứng xử lý.' : null) },
      close: { from: ['resolved'], to: 'closed', label: 'Đóng', tone: 'ghost', effect: (r) => { r.closed_at = nowIso() } },
      reopen: { from: ['resolved', 'closed'], to: 'reopened', label: 'Mở lại', tone: 'danger', reason: true },
    },
  },
  incident: {
    table: 'incidents', resource: 'incident', label: 'Sự cố', link: (r) => `/incidents/${r.id}`,
    actions: {
      contain: { from: ['open'], to: 'contained', label: 'Đã khoanh vùng', tone: 'primary', guard: (r) => (!r.containment ? 'Ghi hành động khoanh vùng trước.' : null) },
      investigate: { from: ['contained'], to: 'investigating', label: 'Điều tra RCA', tone: 'primary' },
      action: { from: ['investigating'], to: 'action', label: 'Triển khai CAPA', tone: 'primary', guard: (r) => (!T('capa_actions').some((c) => c.incident_id === r.id) ? 'Cần ít nhất 1 CAPA.' : !r.root_cause_verified ? 'Nguyên nhân gốc chưa được xác minh.' : null) },
      verify: {
        from: ['action'], to: 'verified', label: 'Xác minh hiệu quả', tone: 'primary',
        who: (u, r) => (u.id === r.owner_id ? 'Verifier phải khác owner.' : u.id === r.verifier_id || isExec(u) ? null : 'Chỉ verifier được chỉ định.'),
        guard: (r) => {
          const miss = T('capa_actions').filter((c) => c.incident_id === r.id && !c.evidence)
          return miss.length ? `${miss.length} CAPA chưa có bằng chứng.` : null
        },
      },
      close: { from: ['verified'], to: 'closed', label: 'Đóng sự cố', tone: 'ghost' },
      reopen: { from: ['verified', 'closed'], to: 'investigating', label: 'Mở lại (không đạt)', tone: 'danger', reason: true },
    },
  },
  document: {
    table: 'documents', resource: 'knowledge', label: 'Tài liệu', link: (r) => `/knowledge/${r.id}`,
    actions: {
      submit_review: { from: ['draft'], to: 'review', label: 'Gửi review', tone: 'primary' },
      approve: { from: ['review'], to: 'approved', label: 'Duyệt', tone: 'primary', perm: 'approve', who: (u, r) => (u.id === r.owner_id ? 'Người soạn không tự duyệt.' : null) },
      return: { from: ['review'], to: 'draft', label: 'Trả lại', tone: 'danger', reason: true },
      publish: {
        from: ['approved'], to: 'effective', label: 'Ban hành hiệu lực', tone: 'primary', perm: 'approve',
        effect: (r) => {
          r.effective_from = nowIso()
          T('documents').filter((d) => d.family_id === r.family_id && d.id !== r.id && d.status === 'effective').forEach((d) => { d.status = 'superseded'; d.version += 1; d.superseded_at = nowIso() })
        },
      },
      archive: { from: ['superseded', 'draft'], to: 'archived', label: 'Lưu trữ', tone: 'ghost' },
    },
  },
  report: {
    table: 'report_runs', resource: 'report', label: 'Báo cáo', link: (r) => `/reports/${r.id}`,
    actions: {
      generate: { from: ['draft', 'failed'], to: 'generated', label: 'Tổng hợp snapshot', tone: 'primary', effect: (r) => snapshotReport(r) },
      review: { from: ['generated'], to: 'reviewed', label: 'Xác nhận review', tone: 'primary', who: (u, r) => (u.id === r.preparer_id ? 'Reviewer khác người lập.' : null) },
      publish: {
        from: ['reviewed'], to: 'published', label: 'Phát hành', tone: 'primary',
        guard: (r) => {
          const miss = (r.sections ?? []).filter((s: any) => s.required && (s.quality === 'missing' || s.quality === 'stale'))
          return miss.length ? `Không phát hành: nguồn bắt buộc thiếu/stale — ${miss.map((m: any) => m.title).join(', ')}` : null
        },
        effect: (r) => { r.published_at = nowIso(); r.locked = true },
      },
      regenerate: { from: ['generated', 'reviewed'], to: 'generated', label: 'Tổng hợp lại', tone: 'ghost', effect: (r) => snapshotReport(r) },
    },
  },
  plan: {
    table: 'plans', resource: 'plan', label: 'Kế hoạch', link: (r) => `/planning/${r.id}`,
    actions: {
      submit: { from: ['draft'], to: 'submitted', label: 'Gửi duyệt', tone: 'primary' },
      approve: { from: ['submitted'], to: 'approved', label: 'Phê duyệt', tone: 'primary', who: (u, r) => (isExec(u) ? (u.id === r.owner_id ? 'Không tự duyệt.' : null) : 'COO duyệt kế hoạch.') },
      return: { from: ['submitted'], to: 'draft', label: 'Trả lại', tone: 'danger', reason: true },
      make_effective: {
        from: ['approved'], to: 'effective', label: 'Hiệu lực', tone: 'primary',
        effect: (r) => {
          T('plans').filter((p) => p.id !== r.id && p.department_id === r.department_id && p.period === r.period && p.plan_type === r.plan_type && p.status === 'effective').forEach((p) => { p.status = 'superseded'; p.version += 1 })
          // upstream thay đổi → tạo yêu cầu phối hợp cho downstream, KHÔNG tự sửa kế hoạch downstream
          T('plans').filter((p) => p.depends_on_plan_id === r.family_id && p.status === 'effective').forEach((p) => {
            const exists = T('coordination_requests').some((c) => c.dedupe_key === `impact:${r.id}:${p.id}`)
            if (!exists) {
              const req = { id: crypto.randomUUID(), org_id: r.org_id, version: 1, created_at: nowIso(), updated_at: nowIso(), created_by: me().id, dedupe_key: `impact:${r.id}:${p.id}`, title: `Đánh giá ảnh hưởng: ${r.title} thay đổi`, requester_department_id: r.department_id, receiver_department_id: p.department_id, service_type: 'plan_impact', priority: 'P1', status: 'open', due_at: new Date(Date.now() + 2 * 86400000).toISOString(), output: `Xác nhận điều chỉnh ${p.title}`, plan_id: p.id }
              raw('coordination_requests').push(req)
              emit('plan.changed', 'plan', p.id, { title: `Kế hoạch upstream thay đổi: ${r.title}`, link: '/planning/requests', recipients: [find('departments', p.department_id)?.manager_user_id], severity: 'warning' })
            }
          })
        },
      },
    },
  },
  decision: {
    table: 'decisions', resource: 'meeting', label: 'Quyết định', link: () => `/meetings/decisions`,
    actions: {
      issue: { from: ['draft'], to: 'issued', label: 'Ban hành', tone: 'primary', who: (u) => (isExec(u) ? null : 'Chỉ BGĐ ban hành quyết định.'), effect: (r) => { r.issued_at = nowIso(); r.signer_id = me().id } },
      implement: { from: ['issued'], to: 'implemented', label: 'Đã thực thi', tone: 'primary', guard: (r) => { const open = T('tasks').filter((t) => t.source?.id === r.id && !['completed', 'cancelled'].includes(t.status)); return open.length ? `Còn ${open.length} việc thực thi chưa xong.` : null } },
      revoke: { from: ['issued'], to: 'revoked', label: 'Thu hồi', tone: 'danger', reason: true, who: (u) => (isExec(u) ? null : 'Chỉ BGĐ.') },
    },
  },
  strategy_version: {
    table: 'strategy_versions', resource: 'strategy', label: 'Phiên bản chiến lược', link: () => `/strategy/reviews`,
    actions: {
      submit: { from: ['draft'], to: 'submitted', label: 'Trình CEO', tone: 'primary' },
      publish: {
        from: ['submitted'], to: 'effective', label: 'Phê duyệt & hiệu lực', tone: 'primary', perm: 'approve',
        effect: (r) => {
          r.approved_by = me().id; r.effective_from = nowIso()
          T('strategy_versions').filter((v) => v.id !== r.id && v.status === 'effective').forEach((v) => { v.status = 'superseded'; v.version += 1 })
        },
      },
      return: { from: ['submitted'], to: 'draft', label: 'Trả lại', tone: 'danger', reason: true },
    },
  },
  coordination: {
    table: 'coordination_requests', resource: 'plan', label: 'Yêu cầu phối hợp', link: () => `/planning/requests`,
    actions: {
      accept: { from: ['open'], to: 'accepted', label: 'Tiếp nhận', tone: 'primary', who: (u, r) => (isHeadOf(u, r.receiver_department_id) || isExec(u) ? null : 'Đơn vị nhận xác nhận.') },
      return: { from: ['open', 'accepted'], to: 'returned', label: 'Trả lại', tone: 'danger', reason: true },
      complete: { from: ['accepted'], to: 'completed', label: 'Hoàn thành', tone: 'primary', guard: (r) => (!r.evidence ? 'Cần bằng chứng output.' : null), effect: (r) => { r.completed_at = nowIso() } },
      reopen: { from: ['completed', 'returned'], to: 'open', label: 'Mở lại', tone: 'ghost', reason: true, effect: (r) => { r.reopen_count = (r.reopen_count ?? 0) + 1 } },
    },
  },
  initiative: {
    table: 'initiatives', resource: 'strategy', label: 'Sáng kiến', link: () => `/strategy/goals`,
    actions: {
      approve: { from: ['proposed'], to: 'approved', label: 'Phê duyệt', tone: 'primary', perm: 'approve' },
      convert: {
        from: ['approved'], to: 'converted', label: 'Chuyển thành dự án', tone: 'primary',
        effect: (r) => {
          if (r.project_id) return
          const p = { id: crypto.randomUUID(), org_id: r.org_id, version: 1, created_at: nowIso(), updated_at: nowIso(), created_by: me().id, code: 'PRJ-' + Math.floor(Math.random() * 900 + 100), name: r.title, goal_id: r.goal_id, sponsor_id: me().id, pm_id: r.owner_id, department_id: r.department_id, status: 'draft', start_date: nowIso().slice(0, 10), end_date: null, budget_baseline: r.budget ?? 0, objective: r.benefit, health: 'green' }
          raw('projects').push(p); r.project_id = p.id
        },
      },
    },
  },
  improvement: {
    table: 'improvements', resource: 'incident', label: 'Sáng kiến cải tiến', link: () => `/incidents/improvements`,
    actions: {
      approve: { from: ['proposed'], to: 'approved', label: 'Duyệt phạm vi', tone: 'primary', who: (u, r) => (u.id === r.created_by ? 'Người đề xuất không tự duyệt.' : null) },
      pilot: { from: ['approved'], to: 'pilot', label: 'Thí điểm', tone: 'primary' },
      implement: { from: ['pilot'], to: 'implemented', label: 'Triển khai', tone: 'primary' },
      verify: { from: ['implemented'], to: 'verified', label: 'Xác nhận giá trị', tone: 'primary', guard: (r) => (r.actual_value == null ? 'Cần số đo thực tế (không tự nhận lợi ích).' : null), who: (u, r) => (u.id === r.owner_id ? 'Reviewer khác owner.' : null) },
    },
  },
  assessment: {
    table: 'assessments', resource: 'performance', label: 'Đánh giá', link: (r) => `/performance/${r.manager_profile_id}`,
    actions: {
      self_submit: { from: ['draft'], to: 'self_submitted', label: 'Gửi tự đánh giá', tone: 'primary', perm: 'submit' },
      manager_review: { from: ['self_submitted'], to: 'manager_reviewed', label: 'Quản lý đánh giá', tone: 'primary', guard: (r) => (!r.reviewer_comment ? 'Reviewer phải ghi nhận xét/lý do.' : null), who: (u, r) => (u.id === r.user_id ? 'Không tự đánh giá cấp quản lý.' : null) },
      finalize: { from: ['manager_reviewed'], to: 'finalized', label: 'Chốt kết quả', tone: 'primary', who: (u) => (rolesOf(u).has('HR') || isExec(u) ? null : 'HR/BGĐ chốt.') },
      appeal: { from: ['finalized'], to: 'manager_reviewed', label: 'Phúc khảo', tone: 'ghost', reason: true },
    },
  },
}

// ---------- approval routing ----------
export function policyFor(r: Rec): Rec | undefined {
  const pols = T('approval_policies').filter((p) => p.type_code === r.type_code && p.status === 'effective')
  return pols.find((p) => Number(r.amount ?? 0) >= Number(p.min_amount ?? 0) && (p.max_amount == null || Number(r.amount ?? 0) <= Number(p.max_amount)))
}

function routeApproval(r: Rec): string | null {
  const pol = policyFor(r)
  if (!pol) return 'Chưa có chính sách phê duyệt hiệu lực cho loại/hạn mức này (deny-by-default).'
  if (!r.title || !r.amount && r.type_code !== 'policy') return 'Thiếu tiêu đề hoặc số tiền.'
  // ngân sách
  const b = T('budget_snapshots').find((x) => x.cost_center_department_id === r.department_id && x.period === r.period)
  r.budget_check = b ? (b.stale ? 'verify' : Number(r.amount) <= Number(b.approved) - Number(b.actual) - Number(b.committed) ? 'in_budget' : 'over_budget') : 'verify'
  r.policy_snapshot = { policy_id: pol.id, code: pol.code, version: pol.policy_version, steps: pol.steps, locked_at: nowIso() }
  const steps = pol.steps.map((s: any, i: number) => ({ idx: i, name: s.name, mode: s.mode ?? 'any', approver_ids: resolveApprovers(s, r), decisions: [], status: i === 0 ? 'pending' : 'waiting' }))
  if (r.budget_check === 'over_budget' && !steps.some((s: any) => s.name.includes('CEO'))) {
    steps.push({ idx: steps.length, name: 'CEO (ngoài ngân sách)', mode: 'any', approver_ids: [T('users').find((u) => u.code === 'ceo')!.id], decisions: [], status: 'waiting' })
  }
  for (const s of steps) {
    s.approver_ids = s.approver_ids.filter((id: string) => id !== r.requester_id) // SoD
    if (!s.approver_ids.length) return `Bước "${s.name}" không có người duyệt hợp lệ (người đề nghị không được tự duyệt).`
  }
  r.steps = steps
  r.current_step = 0
  r.submitted_at = nowIso()
  return null
}

function resolveApprovers(s: any, r: Rec): string[] {
  if (s.resolver === 'dept_head') return [find('departments', r.department_id)?.manager_user_id].filter(Boolean) as string[]
  if (s.resolver === 'role') return T('users').filter((u) => u.status === 'active' && rolesOf(u).has(s.role)).map((u) => u.id)
  const ids: string[] = [...(s.user_ids ?? [])]
  if (s.include_dept_head) { const h = find('departments', r.department_id)?.manager_user_id; if (h) ids.push(h) }
  return Array.from(new Set(ids))
}

export function currentApprovers(r: Rec): string[] {
  if (r.status !== 'in_review' || !r.steps) return []
  const s = r.steps[r.current_step]
  const base: string[] = s?.approver_ids ?? []
  // delegation còn hiệu lực
  const now = Date.now()
  const dels = T('delegations').filter((d) => base.includes(d.delegator_id) && d.status === 'active' && Date.parse(d.start_at) <= now && Date.parse(d.end_at) > now && (!d.type_code || d.type_code === r.type_code) && (d.max_amount == null || Number(r.amount) <= Number(d.max_amount)))
  return Array.from(new Set([...base, ...dels.map((d) => d.delegatee_id)])).filter((id) => id !== r.requester_id)
}

export function decideApproval(id: string, decision: 'approve' | 'reject' | 'return', opts: { expected_version: number; reason?: string; idempotencyKey?: string }) {
  return withIdempotency(opts.idempotencyKey, `/approvals/${id}/decide`, { decision, reason: opts.reason }, () => {
    const r = mustFind('approval_requests', id)
    const u = me()
    if (r.status !== 'in_review') throw new ApiError(409, 'INVALID_STATE', 'Yêu cầu không ở trạng thái chờ duyệt (có thể đã được người khác xử lý).')
    if (r.version !== opts.expected_version) throw new ApiError(409, 'VERSION_CONFLICT', 'Yêu cầu vừa được cập nhật bởi người khác — tải lại để xem.')
    if (u.id === r.requester_id) throw new ApiError(403, 'SELF_APPROVAL', 'Không được tự duyệt yêu cầu của chính mình.')
    if (!currentApprovers(r).includes(u.id)) throw new ApiError(403, 'NOT_APPROVER', 'Bạn không phải người duyệt của bước hiện tại.')
    if ((decision === 'reject' || decision === 'return') && !opts.reason?.trim()) throw new ApiError(422, 'REASON_REQUIRED', 'Từ chối/trả lại bắt buộc ghi lý do.', { reason: 'Bắt buộc' })
    const before = { status: r.status, current_step: r.current_step }
    const step = r.steps[r.current_step]
    const onBehalf = step.approver_ids.includes(u.id) ? null : T('delegations').find((d) => d.delegatee_id === u.id && step.approver_ids.includes(d.delegator_id))?.delegator_id
    step.decisions.push({ actor_id: u.id, on_behalf_of: onBehalf ?? null, decision, reason: opts.reason ?? null, at: nowIso() })
    insert_action(r, decision, opts.reason, onBehalf)
    if (decision === 'reject') { r.status = 'rejected'; step.status = 'rejected' }
    else if (decision === 'return') { r.status = 'returned'; step.status = 'returned' }
    else {
      const approvals = step.decisions.filter((d: any) => d.decision === 'approve').length
      const need = step.mode === 'all' ? step.approver_ids.length : step.mode === 'quorum' ? step.quorum ?? 2 : 1
      if (approvals >= need) {
        step.status = 'approved'
        if (r.current_step + 1 < r.steps.length) { r.current_step += 1; r.steps[r.current_step].status = 'pending' }
        else { r.status = 'approved'; r.decided_at = nowIso() }
      }
    }
    r.version += 1
    r.updated_at = nowIso()
    audit(`approval.${decision}`, 'approval_request', r.id, before, { status: r.status, current_step: r.current_step }, opts.reason)
    if (r.status === 'in_review') emit('approval.requested', 'approval', r.id, { title: `Chờ bạn duyệt: ${r.title}`, link: `/approvals/${r.id}`, recipients: currentApprovers(r), severity: 'warning' })
    else emit('approval.decided', 'approval', r.id, { title: `Yêu cầu "${r.title}" — ${STATUS_LABEL[r.status]}`, link: `/approvals/${r.id}`, recipients: [r.requester_id] })
    persist()
    return { id: r.id, status: r.status, version: r.version }
  })
}

function insert_action(r: Rec, decision: string, reason?: string, onBehalf?: string | null) {
  raw('approval_actions').push({ id: crypto.randomUUID(), org_id: r.org_id, version: 1, request_id: r.id, step_idx: r.current_step, actor_id: me().id, on_behalf_of: onBehalf ?? null, decision, reason: reason ?? null, policy_version: r.policy_snapshot?.version, at: nowIso(), created_at: nowIso(), updated_at: nowIso() })
}

// ---------- report snapshot ----------
function snapshotReport(r: Rec) {
  const tpl = find('report_templates', r.template_id)
  const sections = (tpl?.sections ?? []).map((s: any) => {
    const m = T('metric_definitions').find((d) => d.code === s.metric_code)
    const sample = T('metric_samples').filter((x) => x.metric_code === s.metric_code && x.period === r.period && (!s.department_id || x.scope_id === s.department_id)).sort((a, b) => (a.as_of < b.as_of ? 1 : -1))[0]
    return { ...s, value: sample?.value ?? null, target: sample?.target ?? null, unit: m?.unit, quality: sample ? sample.quality : 'missing', as_of: sample?.as_of ?? null, source: m?.source ?? '—' }
  })
  r.sections = sections
  r.generated_at = nowIso()
  r.snapshot_id = 'snap_' + Math.random().toString(36).slice(2, 9)
}

// ---------- generic transition ----------
export function availableActions(entity: string, rec: Rec) {
  const m = MACHINES[entity]
  const u = me()
  return Object.entries(m.actions)
    .filter(([, t]) => t.from.includes(rec.status))
    .map(([code, t]) => {
      const perm = check(m.resource, (t.perm ?? 'update') as any, rec)
      const whoErr = t.who?.(u, rec) ?? null
      return { code, ...t, disabledReason: !perm.ok ? perm.reason : whoErr }
    })
}

export function transition(entity: string, id: string, action: string, opts: { expected_version: number; reason?: string; idempotencyKey?: string }) {
  const m = MACHINES[entity]
  return withIdempotency(opts.idempotencyKey, `/${m.table}/${id}/actions/${action}`, { reason: opts.reason }, () => {
    const rec = mustFind(m.table, id)
    const t = m.actions[action]
    const u = me()
    if (!t) throw new ApiError(422, 'UNKNOWN_ACTION', 'Hành động không hợp lệ.')
    const perm = check(m.resource, (t.perm ?? 'update') as any, rec)
    if (!perm.ok) throw new ApiError(403, 'FORBIDDEN', perm.reason ?? 'Không có quyền.')
    const whoErr = t.who?.(u, rec)
    if (whoErr) throw new ApiError(403, 'FORBIDDEN', whoErr)
    if (rec.version !== opts.expected_version) throw new ApiError(409, 'VERSION_CONFLICT', `Bản ghi đã thay đổi (v${rec.version}). Tải lại rồi thử lại.`)
    if (!t.from.includes(rec.status)) throw new ApiError(409, 'INVALID_STATE', `Không thể "${t.label}" khi đang ở trạng thái ${STATUS_LABEL[rec.status] ?? rec.status}.`)
    if (t.reason && !opts.reason?.trim()) throw new ApiError(422, 'REASON_REQUIRED', 'Hành động này bắt buộc ghi lý do.', { reason: 'Bắt buộc' })
    const g = t.guard?.(rec, { reason: opts.reason, actor: u })
    if (g) throw new ApiError(422, 'RULE_VIOLATION', g)
    const before = { status: rec.status, version: rec.version }
    const from = rec.status
    rec.status = t.to
    t.effect?.(rec, { reason: opts.reason, actor: u })
    patch(m.table, id, {}, undefined)
    ;(rec.history ??= []).push({ action, from, to: t.to, actor_id: u.id, reason: opts.reason ?? null, at: nowIso() })
    audit(`${entity}.${action}`, m.table, id, before, { status: rec.status, version: rec.version }, opts.reason)
    const rcpt = t.notify?.(rec) ?? []
    if (rcpt.length) emit(`${entity}.${action}`, entity, id, { title: `${m.label} "${rec.title ?? rec.name ?? rec.code}" — ${t.label}`, body: opts.reason, link: m.link(rec), recipients: rcpt.filter((x) => x !== u.id) })
    persist()
    return { id: rec.id, status: rec.status, version: rec.version }
  })
}
