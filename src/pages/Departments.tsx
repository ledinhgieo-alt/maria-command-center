import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, BarChart3, Building2, Clock, Folder, MessageSquare, Settings, Users, Wallet } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, headOf, me, rolesOf, userName } from '../lib/rbac'
import { date, dt, isOverdue, money, objectiveProgress, pct } from '../lib/format'
import { emit } from '../lib/events'
import { taskStats } from '../lib/metrics'
import { BarRow, Card, Col, DeptSelect, Field, Forbidden, Grid, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, StatusBadge, Table, toast, UserSelect, Kv } from '../components/ui'
import { BarCell } from './Dashboard'
import { wbsProgress } from './Projects'

// ---------------- UI-06-01 ----------------
export function DepartmentList() {
  useDB()
  const nav = useNavigate()
  const depts = T('departments').filter((d) => !d.archived_at)
  const [edit, setEdit] = useState<Rec | null>(null)
  const canAdmin = rolesOf(me()).has('IT_ADMIN') || rolesOf(me()).has('CEO')
  if (!depts.length) return <Forbidden reason="Tổ chức chưa có cơ cấu đơn vị." />
  const by = (c: string) => depts.find((d) => d.code === c)
  const groups: [any, string, string, string[]][] = [[BarChart3, 'Kinh doanh', '& Marketing', ['KD', 'MKT']], [Users, 'Nhân sự', '& Tài chính', ['NS', 'KT']], [Building2, 'Nhà máy', '& QAQC', ['NM', 'QAQC']], [Folder, 'Mua hàng', '& Kho vận', ['MH', 'KV']], [Settings, 'Chuyển đổi số', 'Công nghệ', ['CDS']]]
  const open = (d?: Rec) => { if (!d) return; if (check('department', 'read', d).ok) nav(`/departments/${d.id}`); else toast('err', 'Lab độc lập báo cáo TGĐ — bạn không có quyền xem không gian Lab.', '403 FORBIDDEN') }
  return (
    <div>
      <PageHeader ui="UI-06-01" title="Danh mục và sơ đồ tổ chức" subtitle={`Sơ đồ tổ chức và ${depts.length} đơn vị MARIA`} actions={<button className="btn-primary" onClick={() => open(by('KD') ?? depts[1])}>Xem chức năng</button>} />
      <Card title="Sơ đồ tổ chức" className="mb-4">
        <div className="mx-auto max-w-[900px]">
          <div className="mx-auto w-[290px] rounded-lg bg-brand-800 px-4 py-3.5 text-center text-white"><div className="text-[17px] font-bold">Tổng Giám đốc</div><div className="mt-0.5 text-[11px] text-white/85">CEO · Chiến lược và phát triển kinh doanh</div></div>
          <div className="mx-auto h-3 w-px bg-ink-300" />
          <div className="mx-auto grid max-w-[650px] grid-cols-3 gap-2">
            {[['Ban Giám đốc', 'CEO, COO, GĐ khác, PTGĐ', by('BGD')], ['COO', 'Điều phối vận hành', undefined], ['Lab', 'Báo cáo trực tiếp TGĐ', by('LAB')]].map(([t, s, d]: any) => <button key={t} onClick={() => (d ? open(d) : nav('/dashboard/coo'))} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-4 text-center hover:border-brand-400"><div className="text-[13px] font-semibold">{t}</div><div className="mt-1 text-[10px] text-ink-500">{s}</div></button>)}
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
          {groups.map(([Icon, t, s, codes], i) => (
            <div key={t} className="flex flex-1 items-center gap-2">
              <button onClick={() => open(by(codes[0]))} className="flex-1 rounded-lg border border-brand-200 bg-brand-50 px-3 py-4 text-center hover:border-brand-400"><Icon size={17} className="mx-auto text-brand-800" /><div className="mt-1.5 text-[13px] font-semibold">{t}</div><div className="mt-0.5 text-[10.5px] text-ink-500">{s}</div></button>
              {i < groups.length - 1 && <span className="hidden text-ink-400 sm:block">→</span>}
            </div>
          ))}
        </div>
      </Card>
      <Card title="Danh mục đơn vị" pad={false}>
        <Table rows={depts} pageSize={12} onRow={(d) => open(d)} cols={[{ key: 'name', label: 'Phòng ban' }, { key: 'm', label: 'Người phụ trách', render: (d) => userName(d.manager_user_id) }, { key: 'r', label: 'Báo cáo', render: (d) => (d.report_to_user_id ? `${userName(d.report_to_user_id)}` : 'Theo phân quyền') }, { key: 'hc', label: 'Nhân sự', render: (d) => d.headcount ?? '—' }, { key: 'a', label: '', render: (d) => canAdmin && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={(e) => { e.stopPropagation(); setEdit({ ...d }) }}>Đổi trưởng</button> }]} />
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Đổi trưởng đơn vị" sub="Lưu lịch sử; RBAC trưởng phòng cấp riêng ở Quản trị." footer={<><button className="btn-ghost" onClick={() => setEdit(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        const d = find('departments', edit!.id)!
        if (!edit!.reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do/quyết định bổ nhiệm.')
        audit('department.manager_change', 'departments', d.id, { manager_user_id: d.manager_user_id }, { manager_user_id: edit!.manager_user_id }, edit!.reason)
        d.manager_user_id = edit!.manager_user_id; d.term_until = edit!.term_until; d.version++; persist(); setEdit(null)
      }, 'Đã cập nhật trưởng đơn vị')}>Lưu</button></>}>
        {edit && <div className="space-y-3"><Field label="Trưởng đơn vị mới"><UserSelect value={edit.manager_user_id} onChange={(v) => setEdit({ ...edit, manager_user_id: v })} /></Field><Field label="Nhiệm kỳ đến"><input className="input" type="date" value={edit.term_until ?? ''} onChange={(e) => setEdit({ ...edit, term_until: e.target.value })} /></Field><Field label="Căn cứ / lý do *"><input className="input" value={edit.reason ?? ''} onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-06-02 ----------------
export function DepartmentWorkspace() {
  useDB()
  const { id } = useParams()
  const nav = useNavigate()
  const d = find('departments', id)
  const [req, setReq] = useState<any>(null)
  if (!d) return <Forbidden reason="Không tìm thấy đơn vị." />
  const c = check('department', 'read', d)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const isMgr = headOf(me()).includes(d.id) || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  const tasks = T('tasks').filter((t) => t.department_id === d.id)
  const ts = taskStats(tasks)
  const objs = T('objectives').filter((o) => o.department_id === d.id)
  const op = objs.length ? objs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / objs.length : null
  const projs = T('projects').filter((p) => p.department_id === d.id || (p.members ?? []).some((m: any) => find('users', m.user_id)?.department_id === d.id))
  const budget = T('budget_snapshots').find((b) => b.cost_center_department_id === d.id)
  const canFin = budget && check('finance', 'read', budget).ok
  const reqs = T('coordination_requests').filter((r) => r.receiver_department_id === d.id || r.requester_department_id === d.id)
  const plans = [...objs.map((o) => ({ id: o.id, title: o.title, owner: deptName(o.department_id), due: find('okr_cycles', o.cycle_id)?.end_date, p: objectiveProgress(o.id).value, to: `/okrs/objectives/${o.id}` })), ...projs.map((p) => ({ id: p.id, title: p.name, owner: deptName(p.department_id), due: p.end_date, p: wbsProgress(p.id), to: `/projects/${p.id}` }))]
  const backlog = [...tasks.filter((t) => t.blocked || isOverdue(t)).map((t) => ({ id: t.id, title: `${t.code} · ${t.title}`, sub: `Chậm deadline ${date(t.due_at).slice(0, 5)}`, icon: Clock, tone: 'red' as const, pill: <Pill tone="red">Quá hạn</Pill>, to: `/tasks/${t.id}` })), ...T('incidents').filter((i) => (i.affected_units ?? []).includes(d.id) && i.status !== 'closed').map((i) => ({ id: i.id, title: `${i.code} · ${i.title}`, sub: deptName(i.department_id), icon: AlertTriangle, tone: 'amber' as const, pill: <Pill tone="red">Nguy cơ trễ</Pill>, to: `/incidents/${i.id}` }))]
  const users = T('users').filter((u) => u.department_id === d.id && u.status === 'active')
  return (
    <div>
      <PageHeader ui="UI-06-02" title="Không gian điều hành phòng ban" subtitle={`Phòng ${d.name} · Không gian điều hành trưởng phòng`} actions={<><Link className="btn-ghost" to={`/departments/${d.id}/review`}>Đánh giá phối hợp</Link>{isMgr && <button className="btn-ghost" onClick={() => setReq({ requester_department_id: d.id, priority: 'P2', service_type: 'data_request' })}>Tạo yêu cầu</button>}<button className="btn-primary" onClick={() => nav('/planning')}>Cập nhật kế hoạch</button></>} />
      <KpiRow>
        <Kpi label="OKRs" value={op == null ? '—' : pct(op, 0)} sub={`Chu kỳ tháng ${new Date().getMonth() + 1}`} />
        <Kpi label="Công việc" value={ts.open} sub={`${tasks.filter((t) => !isOverdue(t) && Date.parse(t.due_at) < Date.now() + 3 * 864e5 && !['completed', 'cancelled'].includes(t.status)).length} gần hạn`} />
        <Kpi label="Dự án" value={projs.length} sub={`${projs.filter((p) => p.department_id !== d.id).length} cần phối hợp`} />
        <Kpi label="Ngân sách" value={canFin ? (budget!.actual + budget!.committed > budget!.approved ? 'Vượt ngân sách' : budget!.actual + budget!.committed > budget!.approved * 0.85 ? 'Cần rà soát' : money(budget!.approved - budget!.actual - budget!.committed)) : 'Không có quyền'} tone={canFin && budget!.actual + budget!.committed > budget!.approved * 0.85 ? 'amber' : 'default'} sub="Theo nguồn Tài chính" />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Kế hoạch và mục tiêu" pad={false}><Table rows={plans} onRow={(r) => nav(r.to)} empty="Chưa có kế hoạch/mục tiêu." cols={[{ key: 'title', label: 'Kết quả cần đạt' }, { key: 'owner', label: 'Owner' }, { key: 'due', label: 'Hạn', render: (r) => date(r.due).slice(0, 5) }, { key: 'p', label: 'Tiến độ', render: (r) => <BarCell v={r.p} /> }]} /></Card>
          <Card title="Yêu cầu liên phòng">{reqs.slice(0, 4).map((r) => <ListRow key={r.id} to="/planning/requests" icon={MessageSquare} tone={r.status === 'open' ? 'amber' : 'green'} title={`${r.code} · ${r.title}`} sub={`${deptName(r.receiver_department_id === d.id ? r.requester_department_id : r.receiver_department_id)} · ${date(r.due_at).slice(0, 5)}`} right={<StatusBadge s={r.status} />} />)}{!reqs.length && <p className="text-[12px] text-ink-500">Không có yêu cầu.</p>}</Card>
        </Col>
        <Col>
          <Card title="Khả dụng nguồn lực">{users.slice(0, 5).map((u) => { const cap = T('capacity').find((c) => c.user_id === u.id); const open = tasks.filter((t) => t.owner_id === u.id && !['completed', 'cancelled'].includes(t.status)).length; const v = cap ? (cap.planned_h / cap.capacity_h) * 100 : Math.min(100, open * 25); return <BarRow key={u.id} label={u.display_name.split(' ').slice(-2).join(' ')} value={v} tone={v > 85 ? 'amber' : 'green'} /> })}{!users.length && <p className="text-[12px] text-ink-500">Chưa có dữ liệu nhân sự.</p>}<p className="mt-2 text-[10.5px] text-ink-500">Không suy luận năng suất từ số lượng việc (CC06.05).</p></Card>
          <Card title="Vấn đề tồn đọng">{backlog.slice(0, 4).map((b) => <ListRow key={b.id} to={b.to} icon={b.icon} tone={b.tone} title={b.title} sub={b.sub} right={b.pill} />)}{!backlog.length && <p className="text-[12px] text-ink-500">Không có tồn đọng.</p>}</Card>
          <Card title="Chức năng nhiệm vụ & RACI"><p className="text-[12px] text-ink-600">{d.charter}</p><div className="mt-2 text-[11px] text-ink-500">RACI: {T('raci_assignments').filter((r) => [...r.R, ...r.C, ...r.I].includes(d.id)).map((r) => r.process).join(' · ') || '—'}</div>{canFin && <div className="mt-2 text-[11px] text-ink-500">Ngân sách: {money(budget!.approved)} · thực chi {money(budget!.actual)} · as-of {dt(budget!.as_of)}</div>}</Card>
        </Col>
      </Grid>
      <NewRequestModal req={req} setReq={setReq} />
    </div>
  )
}

export function NewRequestModal({ req, setReq }: { req: any; setReq: (v: any) => void }) {
  return (
    <Modal open={!!req} onClose={() => setReq(null)} title="Tạo yêu cầu phối hợp" sub="Deadline tự tính theo SLA của loại dịch vụ." footer={<><button className="btn-ghost" onClick={() => setReq(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
      if (!req.title || !req.receiver_department_id || !req.output) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, đơn vị nhận và output mong đợi.')
      if (req.receiver_department_id === req.requester_department_id) throw new ApiError(422, 'VALIDATION', 'Đơn vị nhận phải khác đơn vị yêu cầu.')
      const sla = T('sla_policies').find((s) => s.service_type === req.service_type)
      const due = new Date(Date.now() + (sla?.hours ?? 24) * 3600e3 * (sla?.business_hours === '24/7' ? 1 : 1.5))
      const r = insert('coordination_requests', { ...req, code: 'LH-' + String(T('coordination_requests').length + 1).padStart(3, '0'), status: 'open', due_at: due.toISOString(), sla_policy_id: sla?.id })
      emit('coordination.requested', 'coordination', r.id, { title: `Yêu cầu phối hợp: ${r.title}`, link: '/planning/requests', recipients: [find('departments', r.receiver_department_id)?.manager_user_id] }); persist(); setReq(null)
    }, 'Đã gửi yêu cầu phối hợp')}>Gửi</button></>}>
      {req && <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Field label="Tiêu đề *"><input className="input" value={req.title ?? ''} onChange={(e) => setReq({ ...req, title: e.target.value })} /></Field></div>
        <Field label="Đơn vị yêu cầu"><DeptSelect value={req.requester_department_id} onChange={(v) => setReq({ ...req, requester_department_id: v })} allowEmpty={false} /></Field>
        <Field label="Đơn vị nhận *"><DeptSelect value={req.receiver_department_id} onChange={(v) => setReq({ ...req, receiver_department_id: v })} /></Field>
        <Field label="Loại dịch vụ (SLA)"><select className="input" value={req.service_type} onChange={(e) => setReq({ ...req, service_type: e.target.value })}>{T('sla_policies').map((s) => <option key={s.id} value={s.service_type}>{s.name} ({s.hours}h)</option>)}</select></Field>
        <Field label="Ưu tiên"><select className="input" value={req.priority} onChange={(e) => setReq({ ...req, priority: e.target.value })}><option value="P0">Khẩn cấp</option><option value="P1">Cao</option><option value="P2">Vừa</option><option value="P3">Thấp</option></select></Field>
        <div className="col-span-2"><Field label="Kết quả cần bàn giao *"><textarea className="input" value={req.output ?? ''} onChange={(e) => setReq({ ...req, output: e.target.value })} /></Field></div>
      </div>}
    </Modal>
  )
}

// ---------------- UI-06-03 ----------------
export function DepartmentReview() {
  useDB()
  const { id } = useParams()
  const d = find('departments', id)
  const [fb, setFb] = useState<any>({ score: '4', note: '' })
  if (!d) return <Forbidden />
  if (!check('department', 'read', d).ok) return <Forbidden />
  const recv = T('coordination_requests').filter((r) => r.receiver_department_id === d.id || r.requester_department_id === d.id)
  const done = recv.filter((r) => r.status === 'completed')
  const ontime = done.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at))
  const reopen = recv.reduce((s, r) => s + (r.reopen_count ?? 0), 0)
  const fbs = recv.filter((r) => r.feedback)
  const MIN = 3
  const slaRows = T('departments').map((x) => { const rr = T('coordination_requests').filter((r) => r.receiver_department_id === x.id && r.status === 'completed'); return { id: x.id, name: x.name, n: rr.length, v: rr.length ? (rr.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / rr.length) * 100 : null } }).filter((r) => r.n > 0)
  return (
    <div>
      <PageHeader ui="UI-06-03" title="Đánh giá phối hợp phòng ban" subtitle={`Chất lượng phối hợp · ${d.name} · Kỳ tháng ${new Date().getMonth() + 1}`} actions={<button className="btn-primary" onClick={() => document.getElementById('fb-note')?.focus()}>Gửi phản hồi</button>} />
      <KpiRow>
        <Kpi label="Yêu cầu" value={recv.length} sub="Đã ghi nhận" />
        <Kpi label="Đúng SLA" value={done.length ? pct((ontime.length / done.length) * 100, 0) : '—'} sub="Theo kỳ" />
        <Kpi label="Mở lại" value={reopen} sub="Cần xử lý" />
        <Kpi label="Phản hồi" value={fbs.length ? `${(fbs.reduce((s, r) => s + r.feedback, 0) / fbs.length).toFixed(1).replace('.', ',')}/5` : '—'} sub={`${fbs.length} mẫu`} />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Yêu cầu phối hợp đã xử lý" pad={false}><Table rows={recv} cols={[{ key: 'title', label: 'Yêu cầu', render: (r) => `${r.code} · ${r.title}` }, { key: 'rc', label: 'Bên nhận', render: (r) => deptName(r.receiver_department_id) }, { key: 'sla', label: 'SLA', render: (r) => `${T('sla_policies').find((s) => s.service_type === r.service_type)?.hours ?? '—'}h` }, { key: 's', label: 'Trạng thái', render: (r) => <StatusBadge s={r.status} /> }]} /></Card>
          <Card title="SLA theo đơn vị">{slaRows.map((r) => <BarRow key={r.id} label={r.name} value={r.n < MIN ? null : r.v} />)}<p className="mt-2 text-[10.5px] text-ink-500">Đơn vị có dưới {MIN} yêu cầu hoàn thành hiển thị "—" (không xếp hạng).</p></Card>
        </Col>
        <Card title="Đánh giá phối hợp">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3"><Field label="Đơn vị"><input className="input" readOnly value={d.name} /></Field><Field label="Kỳ"><input className="input" readOnly value={`${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear()}`} /></Field></div>
            <Field label="Chất lượng phản hồi"><select className="input" value={fb.score} onChange={(e) => setFb({ ...fb, score: e.target.value })}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}/5</option>)}</select></Field>
            <Field label="Ghi chú"><textarea id="fb-note" className="input" value={fb.note} placeholder="Cần chốt thời gian cung cấp thông tin sớm hơn." onChange={(e) => setFb({ ...fb, note: e.target.value })} /></Field>
            <button className="btn-primary" onClick={() => run(() => { const r = done.find((x) => !x.feedback && x.requester_department_id === me().department_id) ?? done.find((x) => !x.feedback); if (!r) throw new ApiError(409, 'NONE', 'Không còn yêu cầu hoàn thành chưa phản hồi.'); r.feedback = Number(fb.score); r.feedback_note = fb.note; r.version++; audit('coordination.feedback', 'coordination_requests', r.id, null, { feedback: r.feedback }); persist() }, 'Đã gửi đánh giá')}>Gửi đánh giá</button>
            <InfoBanner>Không xếp hạng phòng ban khi mẫu quá ít.</InfoBanner>
          </div>
        </Card>
      </Grid>
    </div>
  )
}
