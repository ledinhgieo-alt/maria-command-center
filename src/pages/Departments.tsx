import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, headOf, me, rolesOf, scoped, userName } from '../lib/rbac'
import { availableActions, STATUS_LABEL } from '../lib/machines'
import { date, dt, isOverdue, money, objectiveProgress, pct } from '../lib/format'
import { emit } from '../lib/events'
import { taskStats } from '../lib/metrics'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, Progress, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

// ---------------- UI-06-01 ----------------
export function DepartmentList() {
  useDB()
  const nav = useNavigate()
  const depts = T('departments').filter((d) => !d.archived_at)
  const bgd = depts.find((d) => d.code === 'BGD')
  const coo = T('users').find((u) => u.code === 'coo')
  const underCoo = depts.filter((d) => d.report_to_user_id === coo?.id)
  const underCeo = depts.filter((d) => d.code !== 'BGD' && d.report_to_user_id !== coo?.id)
  const [edit, setEdit] = useState<Rec | null>(null)
  const canAdmin = rolesOf(me()).has('IT_ADMIN') || rolesOf(me()).has('CEO')
  if (!bgd) return <Empty text="Tổ chức chưa có cơ cấu đơn vị." />
  const node = (d: Rec) => {
    const ok = check('department', 'read', d).ok
    return (
      <button key={d.id} onClick={() => ok ? nav(`/departments/${d.id}`) : toast('err', 'Lab độc lập báo cáo TGĐ — bạn không có quyền xem không gian Lab.', '403 FORBIDDEN')} className={`w-full rounded-xl border bg-white p-3 text-left text-sm hover:border-brand-400 ${ok ? 'border-ink-200' : 'border-dashed border-ink-300 opacity-70'}`}>
        <div className="flex items-center justify-between"><b>{d.name}</b><span className="font-mono text-[10px] text-ink-400">{d.code}</span></div>
        <div className="text-xs text-ink-500">{userName(d.manager_user_id)} · {d.headcount ?? '—'} người</div>
      </button>
    )
  }
  return (
    <div>
      <PageHeader ui="UI-06-01" title="Danh mục và sơ đồ tổ chức" subtitle="11 đơn vị MARIA; Lab độc lập báo cáo TGĐ; COO điều phối theo phân quyền, không tự sửa cơ cấu." />
      <Card title="Sơ đồ tổ chức (CC06.01)">
        <div className="mx-auto max-w-md">{node(bgd)}</div>
        <div className="mx-auto h-5 w-px bg-ink-300" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
          <div className="lg:col-span-3 rounded-xl border border-ink-100 bg-ink-50/50 p-3">
            <div className="mb-2 text-xs font-semibold text-ink-500">Báo cáo COO — {coo?.display_name}</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">{underCoo.map(node)}</div>
          </div>
          <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3">
            <div className="mb-2 text-xs font-semibold text-violet-700">Báo cáo trực tiếp TGĐ</div>
            <div className="space-y-2">{underCeo.map(node)}</div>
          </div>
        </div>
      </Card>
      <Card className="mt-4" title="Danh mục đơn vị" pad={false}>
        <Table rows={depts} cols={[{ key: 'code', label: 'Mã' }, { key: 'name', label: 'Đơn vị' }, { key: 'mgr', label: 'Trưởng đơn vị', render: (d) => userName(d.manager_user_id) }, { key: 'rep', label: 'Báo cáo', render: (d) => userName(d.report_to_user_id) }, { key: 'from', label: 'Hiệu lực', render: (d) => date(d.effective_from) }, { key: 'hc', label: 'Nhân sự', render: (d) => d.headcount ?? '—' }, { key: 'act', label: '', render: (d) => canAdmin && <div className="flex gap-1"><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setEdit({ ...d })}>Đổi trưởng</button><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => {
          const hasRecords = ['tasks', 'objectives', 'projects', 'plans'].some((t) => T(t).some((r) => r.department_id === d.id))
          if (hasRecords) throw new ApiError(422, 'HAS_RECORDS', 'Không xoá đơn vị đang có hồ sơ — chỉ có thể archive khi đã chuyển hết hồ sơ.')
          d.archived_at = nowIso(); persist()
        }, 'Đã lưu trữ.')}>Xoá</button></div> }]} />
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Đổi trưởng đơn vị (lưu lịch sử)" footer={<><button className="btn-ghost" onClick={() => setEdit(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        const d = find('departments', edit!.id)!
        if (!edit!.reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do/quyết định bổ nhiệm.')
        audit('department.manager_change', 'departments', d.id, { manager_user_id: d.manager_user_id }, { manager_user_id: edit!.manager_user_id }, edit!.reason)
        d.manager_user_id = edit!.manager_user_id; d.term_until = edit!.term_until; d.version++; persist(); setEdit(null)
      }, 'Đã cập nhật (RBAC trưởng phòng cần cấp riêng ở Quản trị › Phân quyền).')}>Lưu</button></>}>
        {edit && <div className="space-y-3"><Field label="Trưởng đơn vị mới"><UserSelect value={edit.manager_user_id} onChange={(v) => setEdit({ ...edit, manager_user_id: v })} /></Field><Field label="Nhiệm kỳ đến"><input className="input" type="date" value={edit.term_until ?? ''} onChange={(e) => setEdit({ ...edit, term_until: e.target.value })} /></Field><Field label="Căn cứ / lý do"><input className="input" value={edit.reason ?? ''} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-06-02 ----------------
export function DepartmentWorkspace() {
  useDB()
  const { id } = useParams()
  const d = find('departments', id)
  const [tab, setTab] = useState('overview')
  const [req, setReq] = useState<any>(null)
  if (!d) return <Empty />
  const c = check('department', 'read', d)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const isMgr = headOf(me()).includes(d.id) || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  const tasks = T('tasks').filter((t) => t.department_id === d.id)
  const ts = taskStats(tasks)
  const objs = T('objectives').filter((o) => o.department_id === d.id)
  const projs = T('projects').filter((p) => p.department_id === d.id || (p.members ?? []).some((m: any) => find('users', m.user_id)?.department_id === d.id))
  const budget = T('budget_snapshots').find((b) => b.cost_center_department_id === d.id)
  const canFin = budget && check('finance', 'read', budget).ok
  const reqsIn = T('coordination_requests').filter((r) => r.receiver_department_id === d.id)
  const reqsOut = T('coordination_requests').filter((r) => r.requester_department_id === d.id)
  const backlog = [
    ...tasks.filter((t) => t.blocked || isOverdue(t)).map((t) => ({ id: t.id, kind: 'Việc', title: t.title, sev: t.priority, age: Math.round((Date.now() - Date.parse(t.due_at)) / 864e5), link: `/tasks/${t.id}` })),
    ...T('incidents').filter((i) => (i.affected_units ?? []).includes(d.id) && i.status !== 'closed').map((i) => ({ id: i.id, kind: 'Sự cố', title: i.title, sev: i.severity, age: Math.round((Date.now() - Date.parse(i.occurred_at)) / 864e5), link: `/incidents/${i.id}` })),
    ...T('decisions').filter((x) => x.status === 'issued' && (x.scope ?? '').includes(d.name.split(' ')[0])).map((x) => ({ id: x.id, kind: 'Quyết định', title: x.title, sev: '—', age: Math.round((Date.now() - Date.parse(x.issued_at)) / 864e5), link: '/meetings/decisions' })),
  ]
  const workload = Array.from(new Set(tasks.map((t) => t.owner_id))).map((uid) => {
    const mine = tasks.filter((t) => t.owner_id === uid)
    return { id: uid, name: userName(uid), open: mine.filter((t) => !['completed', 'cancelled'].includes(t.status)).length, overdue: mine.filter(isOverdue).length, done: mine.filter((t) => t.status === 'completed').length }
  })
  const health = [
    ['Việc đúng hạn', ts.rate],
    ['Tiến độ OKR', objs.length ? objs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / objs.length : null],
    ['SLA yêu cầu đến', reqsIn.filter((r) => r.status === 'completed').length ? (reqsIn.filter((r) => r.status === 'completed' && Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / reqsIn.filter((r) => r.status === 'completed').length) * 100 : null],
  ] as [string, number | null][]
  return (
    <div>
      <PageHeader ui="UI-06-02" title={`Không gian điều hành — ${d.name}`} subtitle={`Trưởng đơn vị ${userName(d.manager_user_id)} · báo cáo ${userName(d.report_to_user_id)}${d.term_until ? ` · nhiệm kỳ đến ${date(d.term_until)}` : ''}`} actions={<><Link className="btn-ghost" to={`/dashboard/departments/${d.id}`}>Dashboard</Link><Link className="btn-ghost" to={`/departments/${d.id}/review`}>Đánh giá phối hợp</Link>{isMgr && <button className="btn-primary" onClick={() => setReq({ requester_department_id: d.id, priority: 'P2', service_type: 'data_request' })}>Tạo yêu cầu hỗ trợ</button>}</>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Tổng quan & sức khoẻ' }, { key: 'charter', label: 'Chức năng nhiệm vụ & RACI' }, { key: 'work', label: 'Công việc & khối lượng' }, { key: 'res', label: 'Dự án, ngân sách, nguồn lực' }, { key: 'req', label: `Yêu cầu hỗ trợ (${reqsIn.length + reqsOut.length})` }, { key: 'backlog', label: `Tồn đọng (${backlog.length})` }]} />
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title="Sức khoẻ phòng ban (CC06.10)">
            {health.map(([k, v]) => <div key={k} className="flex items-center justify-between py-1.5 text-sm"><span>{k}</span><Progress value={v} /></div>)}
            <div className="mt-2 text-xs text-ink-500">Freshness dữ liệu: MCC realtime; KPI nguồn theo Quản trị › Tích hợp.</div>
            <Field label="Nhận xét của trưởng đơn vị"><textarea className="input mt-1" disabled={!isMgr} value={d.manager_comment ?? ''} onChange={(e) => { d.manager_comment = e.target.value; persist() }} /></Field>
          </Card>
          <Card title="OKRs & chỉ số (CC06.04)" className="xl:col-span-2">
            {objs.length ? objs.map((o) => <Link key={o.id} to={`/okrs/objectives/${o.id}`} className="flex items-center justify-between border-b border-ink-100 py-2 text-sm last:border-0"><span>{o.code} · {o.title}</span><Progress value={objectiveProgress(o.id).value} /></Link>) : <Empty text="Chưa có OKR đơn vị." />}
          </Card>
          <Card title="Kế hoạch hoạt động (CC06.03)" className="xl:col-span-3">
            {T('plans').filter((p) => p.department_id === d.id).map((p) => <Link key={p.id} to={`/planning/${p.id}`} className="flex items-center justify-between border-b border-ink-100 py-2 text-sm last:border-0"><span>{p.title} · v{p.version_no}</span><StatusBadge s={p.status} /></Link>)}
            {!T('plans').some((p) => p.department_id === d.id) && <Empty text="Chưa có kế hoạch — tạo tại Kế hoạch liên phòng." />}
          </Card>
        </div>
      )}
      {tab === 'charter' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Chức năng nhiệm vụ (CC06.02)" actions={isMgr && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const v = prompt('Charter mới (tạo phiên bản, cần BGĐ duyệt):', d.charter); if (!v) return; (d.charter_versions ??= []).push({ text: d.charter, until: nowIso() }); d.charter_draft = v; d.version++; persist() }, 'Đã tạo bản nháp charter chờ duyệt.')}>Đề xuất sửa</button>}>
            <p className="whitespace-pre-line text-sm">{d.charter}</p>
            {d.charter_draft && <InfoBanner tone="warn">Bản nháp chờ duyệt: {d.charter_draft}</InfoBanner>}
            <p className="mt-2 text-xs text-ink-400">SOP liên quan: {T('documents').filter((x) => x.department_id === d.id && x.status === 'effective').map((x) => <Link key={x.id} className="link mr-2" to={`/knowledge/${x.id}`}>{x.code}</Link>)}</p>
          </Card>
          <Card title="RACI liên quan" pad={false}>
            <Table rows={T('raci_assignments').filter((r) => [...r.R, ...r.C, ...r.I].includes(d.id) || r.A === d.id)} cols={[{ key: 'process', label: 'Quy trình' }, { key: 'role', label: 'Vai trò đơn vị', render: (r) => [r.R.includes(d.id) && 'R', r.A === d.id && 'A', r.C.includes(d.id) && 'C', r.I.includes(d.id) && 'I'].filter(Boolean).join(', ') }, { key: 'A', label: 'Người phê duyệt (A)', render: (r) => userName(r.A_user_id) }]} />
          </Card>
        </div>
      )}
      {tab === 'work' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Khối lượng theo người (CC06.05)" pad={false}>
            <Table rows={workload} cols={[{ key: 'name', label: 'Người' }, { key: 'open', label: 'Đang mở' }, { key: 'overdue', label: 'Quá hạn' }, { key: 'done', label: 'Đã xong' }]} />
            <p className="px-3 py-2 text-[11px] text-ink-400">Chỉ đếm theo owner/trạng thái — không suy luận năng suất từ số lượng việc.</p>
          </Card>
          <Card title="Công việc đơn vị" pad={false}>
            <Table rows={tasks} cols={[{ key: 'code', label: 'Mã', render: (t) => <Link className="link" to={`/tasks/${t.id}`}>{t.code}</Link> }, { key: 'title', label: 'Việc' }, { key: 'status', label: 'TT', render: (t) => <StatusBadge s={t.status} /> }]} />
          </Card>
        </div>
      )}
      {tab === 'res' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Dự án tham gia (CC06.06)" pad={false}>
            <Table rows={projs} cols={[{ key: 'code', label: 'Mã', render: (p) => <Link className="link" to={`/projects/${p.id}`}>{p.code}</Link> }, { key: 'name', label: 'Dự án' }, { key: 'role', label: 'Vai trò', render: (p) => (p.department_id === d.id ? 'Chủ trì' : 'Tham gia') }, { key: 'b', label: 'Ngân sách', render: (p) => (p.department_id === d.id ? money(p.budget_baseline) : <span className="text-xs text-ink-400">Tính ở đơn vị chủ trì</span>) }]} />
            <p className="px-3 py-2 text-[11px] text-ink-400">Không cộng trùng ngân sách dự án chung — chỉ cộng ở đơn vị chủ trì.</p>
          </Card>
          <Card title="Ngân sách cost center">
            {canFin ? <KV items={[['Được duyệt', money(budget!.approved)], ['Thực chi', money(budget!.actual)], ['Cam kết', money(budget!.committed)], ['Còn khả dụng', money(budget!.approved - budget!.actual - budget!.committed)], ['As-of', dt(budget!.as_of)]]} /> : <p className="text-sm text-ink-400">Không có quyền xem dữ liệu tài chính của cost center này.</p>}
          </Card>
        </div>
      )}
      {tab === 'req' && (
        <Card title="Yêu cầu hỗ trợ liên phòng (CC06.07)" pad={false}>
          <Table rows={[...reqsIn, ...reqsOut]} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Yêu cầu' }, { key: 'dir', label: 'Chiều', render: (r) => (r.receiver_department_id === d.id ? `Đến từ ${deptName(r.requester_department_id)}` : `Gửi ${deptName(r.receiver_department_id)}`) }, { key: 'due', label: 'Hạn SLA', render: (r) => <span className={Date.parse(r.due_at) < Date.now() && r.status !== 'completed' ? 'text-red-600' : ''}>{dt(r.due_at)}</span> }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> }]} />
          <div className="px-3 py-2"><Link className="link text-xs" to="/planning/requests">Xử lý tại Yêu cầu liên phòng & SLA →</Link></div>
        </Card>
      )}
      {tab === 'backlog' && (
        <Card title="Vấn đề tồn đọng (CC06.09)" pad={false}>
          <Table rows={backlog} cols={[{ key: 'kind', label: 'Loại' }, { key: 'title', label: 'Nội dung', render: (r) => <Link className="link" to={r.link}>{r.title}</Link> }, { key: 'sev', label: 'Mức' }, { key: 'age', label: 'Tuổi (ngày)', sort: (r) => r.age }]} />
        </Card>
      )}
      <NewRequestModal req={req} setReq={setReq} />
    </div>
  )
}

export function NewRequestModal({ req, setReq }: { req: any; setReq: (v: any) => void }) {
  return (
    <Modal open={!!req} onClose={() => setReq(null)} title="Tạo yêu cầu phối hợp (CC07.04)" footer={<><button className="btn-ghost" onClick={() => setReq(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
      if (!req.title || !req.receiver_department_id || !req.output) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, đơn vị nhận và output mong đợi.')
      if (req.receiver_department_id === req.requester_department_id) throw new ApiError(422, 'VALIDATION', 'Đơn vị nhận phải khác đơn vị yêu cầu.')
      const sla = T('sla_policies').find((s) => s.service_type === req.service_type)
      const due = new Date(Date.now() + (sla?.hours ?? 24) * 3600e3 * (sla?.business_hours === '24/7' ? 1 : 1.5))
      const r = insert('coordination_requests', { ...req, code: 'YC-' + (300 + T('coordination_requests').length + 1), status: 'open', due_at: due.toISOString(), sla_policy_id: sla?.id })
      emit('coordination.requested', 'coordination', r.id, { title: `Yêu cầu phối hợp: ${r.title}`, link: '/planning/requests', recipients: [find('departments', r.receiver_department_id)?.manager_user_id] })
      persist(); setReq(null)
    }, 'Đã gửi yêu cầu — deadline tự tính theo SLA.')}>Gửi</button></>}>
      {req && <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Field label="Tiêu đề"><input className="input" value={req.title ?? ''} onChange={(e) => setReq({ ...req, title: e.target.value })} /></Field></div>
        <Field label="Đơn vị yêu cầu"><DeptSelect value={req.requester_department_id} onChange={(v) => setReq({ ...req, requester_department_id: v })} allowEmpty={false} /></Field>
        <Field label="Đơn vị nhận"><DeptSelect value={req.receiver_department_id} onChange={(v) => setReq({ ...req, receiver_department_id: v })} /></Field>
        <Field label="Loại dịch vụ (SLA)"><select className="input" value={req.service_type} onChange={(e) => setReq({ ...req, service_type: e.target.value })}>{T('sla_policies').map((s) => <option key={s.id} value={s.service_type}>{s.name} ({s.hours}h)</option>)}</select></Field>
        <Field label="Ưu tiên"><select className="input" value={req.priority} onChange={(e) => setReq({ ...req, priority: e.target.value })}>{['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p}>{p}</option>)}</select></Field>
        <div className="col-span-2"><Field label="Output mong đợi"><input className="input" value={req.output ?? ''} onChange={(e) => setReq({ ...req, output: e.target.value })} /></Field></div>
      </div>}
    </Modal>
  )
}

// ---------------- UI-06-03 ----------------
export function DepartmentReview() {
  useDB()
  const { id } = useParams()
  const d = find('departments', id)
  if (!d) return <Empty />
  if (!check('department', 'read', d).ok) return <Forbidden />
  const recv = T('coordination_requests').filter((r) => r.receiver_department_id === d.id)
  const done = recv.filter((r) => r.status === 'completed')
  const ontime = done.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at))
  const reopen = recv.reduce((s, r) => s + (r.reopen_count ?? 0), 0)
  const fb = recv.filter((r) => r.feedback)
  const MIN = 3
  const all = T('departments').map((x) => {
    const rr = T('coordination_requests').filter((r) => r.receiver_department_id === x.id && r.status === 'completed')
    return { id: x.id, name: x.name, n: rr.length, sla: rr.length ? (rr.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / rr.length) * 100 : null }
  })
  return (
    <div>
      <PageHeader ui="UI-06-03" title={`Đánh giá phối hợp — ${d.name}`} subtitle={`Không xếp hạng khi mẫu < ${MIN} yêu cầu hoàn thành.`} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-xs text-ink-500">Yêu cầu nhận</div><div className="text-2xl font-semibold">{recv.length}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">SLA đúng hạn</div><div className="text-2xl font-semibold">{done.length ? pct((ontime.length / done.length) * 100, 0) : '—'}</div><div className="text-xs text-ink-400">{ontime.length}/{done.length}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">Số lần mở lại</div><div className="text-2xl font-semibold">{reopen}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">Phản hồi bên yêu cầu (1–5)</div><div className="text-2xl font-semibold">{fb.length ? (fb.reduce((s, r) => s + r.feedback, 0) / fb.length).toFixed(1) : '—'}</div><div className="text-xs text-ink-400">{fb.length} phản hồi</div></div>
      </div>
      <Card title="So sánh chất lượng phối hợp (CC06.08)" pad={false}>
        <Table rows={all} cols={[{ key: 'name', label: 'Đơn vị' }, { key: 'n', label: 'Mẫu' }, { key: 'sla', label: 'SLA đúng hạn', render: (r) => (r.n < MIN ? <span className="text-xs text-ink-400">Mẫu quá ít — không xếp hạng</span> : pct(r.sla, 0)) }]} />
      </Card>
      <Card className="mt-4" title="Chi tiết yêu cầu nhận" pad={false}>
        <Table rows={recv} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Yêu cầu' }, { key: 'from', label: 'Từ', render: (r) => deptName(r.requester_department_id) }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> }, { key: 'feedback', label: 'Phản hồi', render: (r) => r.feedback ?? '—' }, { key: 'reopen', label: 'Mở lại', render: (r) => r.reopen_count ?? 0 }]} />
      </Card>
    </div>
  )
}
