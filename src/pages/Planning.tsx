import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, MessageSquare, Plus } from 'lucide-react'
import { ApiError, audit, find, insert, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, scoped, userName } from '../lib/rbac'
import { date, dt } from '../lib/format'
import { emit } from '../lib/events'
import * as M from '../lib/machines'
import { ActionBar, Card, Col, DeptSelect, Field, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, StatusBadge, Table, Tabs, Timeline, toast, Kv } from '../components/ui'
import { NewRequestModal } from './Departments'

const famVersions = (p: Rec) => T('plans').filter((x) => x.family_id === p.family_id).sort((a, b) => b.version_no - a.version_no)
const slaLeft = (r: Rec) => { const ms = Date.parse(r.due_at) - Date.now(); const h = Math.floor(Math.abs(ms) / 3600e3), mi = Math.floor((Math.abs(ms) % 3600e3) / 60000); return ms < 0 ? `Quá ${h}h${String(mi).padStart(2, '0')}m` : `${String(h).padStart(2, '0')}h ${String(mi).padStart(2, '0')}m` }

// ---------------- UI-07-01 ----------------
export function PlanningCalendar() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('all')
  const [np, setNp] = useState<any>(null)
  const plans = scoped('plan', T('plans'))
  const effective = plans.filter((p) => p.status !== 'superseded')
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + i); return d })
  const span = (p: Rec, i: number) => { const [y, m] = p.period.split('-').map(Number); const start = months.findIndex((d) => d.getFullYear() === y && d.getMonth() + 1 === m); const s = start < 0 ? i % 2 : start; const len = p.plan_type === 'master' ? 6 : 2 + (i % 3); return [s, Math.min(6 - s, len)] }
  const deps = T('plans').filter((p) => p.depends_on_plan_id && p.status === 'effective')
  const conflicts = [
    ...T('coordination_requests').filter((c) => c.service_type === 'plan_impact' && c.status !== 'completed').map((c) => ({ id: c.id, title: c.title, sub: `${deptName(c.receiver_department_id)} / ${deptName(c.requester_department_id)}`, pill: <Pill tone="amber">Chờ xác nhận</Pill> })),
    ...T('plans').filter((p) => p.status === 'submitted' && T('plans').some((x) => x.depends_on_plan_id === p.family_id)).map((p) => ({ id: p.id, title: `${p.title.split('(')[0]} thay đổi — downstream cần đánh giá`, sub: T('plans').filter((x) => x.depends_on_plan_id === p.family_id).map((x) => deptName(x.department_id)).join(' / '), pill: <Pill tone="amber">Cần chú ý</Pill> })),
  ]
  const operating = T('departments').filter((d) => !['BGD', 'CDS', 'LAB', 'NS'].includes(d.code))
  const period = effective.find((p) => p.plan_type === 'master')?.period ?? effective[0]?.period
  const missing = operating.filter((d) => !T('plans').some((p) => p.period === period && p.department_id === d.id && ['effective', 'approved', 'submitted'].includes(p.status)))
  const rows = tab === 'dept' ? effective.filter((p) => p.plan_type !== 'master') : tab === 'conflict' ? effective.filter((p) => p.depends_on_plan_id || T('plans').some((x) => x.depends_on_plan_id === p.family_id)) : effective
  return (
    <div>
      <PageHeader ui="UI-07-01" title="Lịch kế hoạch tổng thể" subtitle="Kế hoạch tổng thể · Liên kết bán hàng, sản xuất và cung ứng" actions={<button className="btn-primary" onClick={() => setNp({ period: period ?? '', plan_type: 'monthly', department_id: me().department_id })}><Plus size={14} />Tạo kế hoạch</button>} />
      <Card title={`Timeline kế hoạch ${months[0].getFullYear() + (months[0].getMonth() > 9 ? 1 : 0)}`} className="mb-4">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'Tổng thể' }, { key: 'dept', label: 'Phòng ban' }, { key: 'conflict', label: 'Xung đột' }]} />
        <div className="overflow-x-auto"><div className="min-w-[720px] rounded-lg border border-ink-200">
          <div className="flex border-b border-ink-200 bg-[#f4f6f4] text-[11px] font-semibold"><div className="w-[210px] shrink-0 border-r border-ink-200 px-2.5 py-2">Hạng mục / Owner</div>{months.map((m, i) => <div key={i} className="flex-1 border-r border-ink-200 px-2 py-2 last:border-0">T{m.getMonth() + 1}</div>)}</div>
          {rows.map((p, i) => { const [s, l] = span(p, i); return (
            <button key={p.id} onClick={() => nav(`/planning/${p.id}`)} className="flex w-full border-b border-ink-200 text-left last:border-0 hover:bg-brand-50/50">
              <div className="w-[210px] shrink-0 truncate border-r border-ink-200 px-2.5 py-2.5 text-[11.5px]">{p.title.replace(/ tháng.*$/, '').replace(/\(.*\)/, '')} / {find('departments', p.department_id)?.code}</div>
              <div className="relative flex-1"><div className={`absolute top-[7px] h-[14px] truncate rounded-sm px-1 text-[9px] leading-[14px] text-white ${p.status === 'submitted' || p.depends_on_plan_id && T('coordination_requests').some((c) => c.plan_id === p.id && c.status !== 'completed') ? 'bg-[#c98b2c]' : 'bg-brand-500'}`} style={{ left: `${(s / 6) * 100}%`, width: `${(l / 6) * 100}%` }}>{p.title.slice(0, 26)}</div><div className="absolute top-[25px] h-[4px] rounded-sm bg-[#c6d3c9]" style={{ left: `${(s / 6) * 100}%`, width: `${(Math.max(1, l - 1) / 6) * 100}%` }} /></div>
            </button>) })}
        </div></div>
        {missing.length > 0 && <div className="mt-3"><InfoBanner tone="warn">Thiếu kế hoạch kỳ {period}: {missing.map((m) => m.name).join(', ')} (CC07.03).</InfoBanner></div>}
      </Card>
      <Grid cols="1-1">
        <Card title="Kế hoạch chờ duyệt" pad={false}><Table rows={plans.filter((p) => ['draft', 'submitted', 'approved'].includes(p.status))} onRow={(p) => nav(`/planning/${p.id}`)} cols={[{ key: 'title', label: 'Kế hoạch', render: (p) => `${p.code} · ${p.title.replace('Kế hoạch ', '').split(' tháng')[0]}` }, { key: 'd', label: 'Đơn vị', render: (p) => deptName(p.department_id) }, { key: 'k', label: 'Kỳ', render: (p) => p.period }, { key: 's', label: 'Trạng thái', render: (p) => <StatusBadge s={p.status === 'submitted' ? 'in_review' : p.status} /> }]} /></Card>
        <Card title="Xung đột cần xử lý">
          {conflicts.map((c) => <ListRow key={c.id} to="/planning/requests" icon={c.title.includes('downstream') ? MessageSquare : AlertTriangle} tone="amber" title={c.title} sub={c.sub} right={c.pill} />)}
          {!conflicts.length && <p className="text-[12px] text-ink-500">Không có xung đột. {deps.length} kế hoạch có phụ thuộc upstream.</p>}
          <div className="mt-3"><InfoBanner>Không tự thay đổi kế hoạch downstream.</InfoBanner></div>
        </Card>
      </Grid>
      <Modal open={!!np} onClose={() => setNp(null)} title="Tạo kế hoạch phòng ban" footer={<><button className="btn-ghost" onClick={() => setNp(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!np.title || !np.target || !np.period) throw new ApiError(422, 'VALIDATION', 'Cần tên, kỳ và mục tiêu.')
        const p = insert('plans', { ...np, code: 'KH-' + String(T('plans').length + 1).padStart(3, '0'), family_id: 'fam-' + crypto.randomUUID().slice(0, 8), owner_id: me().id, status: 'draft', version_no: 1, items: (np.itemsText ?? '').split('\n').filter(Boolean).map((t: string) => ({ title: t, target: '' })) })
        persist(); setNp(null); nav(`/planning/${p.id}`)
      }, 'Đã tạo kế hoạch nháp')}>Tạo</button></>}>
        {np && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên *"><input className="input" value={np.title ?? ''} onChange={(e) => setNp({ ...np, title: e.target.value })} /></Field></div><Field label="Đơn vị"><DeptSelect value={np.department_id} onChange={(v) => setNp({ ...np, department_id: v })} allowEmpty={false} /></Field><Field label="Kỳ (YYYY-MM) *"><input className="input" value={np.period} onChange={(e) => setNp({ ...np, period: e.target.value })} /></Field><Field label="Mục tiêu / output *"><input className="input" value={np.target ?? ''} onChange={(e) => setNp({ ...np, target: e.target.value })} /></Field><Field label="Phụ thuộc kế hoạch"><select className="input" value={np.depends_on_plan_id ?? ''} onChange={(e) => setNp({ ...np, depends_on_plan_id: e.target.value || null })}><option value="">—</option>{T('plans').filter((x) => x.status === 'effective').map((x) => <option key={x.id} value={x.family_id}>{x.title}</option>)}</select></Field><div className="col-span-2"><Field label="Đầu ra (mỗi dòng một mục)"><textarea className="input" value={np.itemsText ?? ''} onChange={(e) => setNp({ ...np, itemsText: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-07-02 ----------------
export function PlanDetail() {
  useDB()
  const { id } = useParams()
  const nav = useNavigate()
  const p = find('plans', id)
  const [tab, setTab] = useState('out')
  if (!p) return <Forbidden reason="Không tìm thấy kế hoạch." />
  if (!check('plan', 'read', p).ok) return <Forbidden />
  const versions = famVersions(p)
  const other = versions.find((v) => v.id !== p.id)
  const [vA, vB] = other ? (p.version_no > other.version_no ? [other, p] : [p, other]) : [p, null]
  const downstream = T('plans').filter((x) => x.depends_on_plan_id === p.family_id && x.status === 'effective')
  const upstream = T('plans').find((x) => x.family_id === p.depends_on_plan_id && x.status === 'effective')
  const raci = T('raci_assignments')[0]
  const propose = () => run(() => {
    if (!check('plan', 'update', p).ok) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền.')
    const reason = prompt('Lý do thay đổi (change proposal):'); if (!reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do.')
    const { id: _i, version: _v, created_at: _c, created_by: _cb, history: _h, ...rest } = p
    const vn = Math.max(...versions.map((v) => v.version_no)) + 1
    const n = insert('plans', { ...rest, version_no: vn, status: 'draft', change_reason: reason, title: p.title.replace(/ \(v\d.*\)$/, '') + ` (v${vn})`, items: p.items.map((i: any) => ({ ...i })) })
    persist(); nav(`/planning/${n.id}`)
  }, 'Đã tạo phiên bản đề xuất')
  const outRows = p.items.map((it: any, i: number) => ({ id: String(i), title: it.title, owner: deptName(p.department_id), due: p.period, dep: i === 0 ? (upstream ? upstream.title.split(' tháng')[0] : '—') : p.items[i - 1].title, target: it.target }))
  return (
    <div>
      <PageHeader ui="UI-07-02" title="Kế hoạch chi tiết và phiên bản" subtitle={`${p.code} · ${p.title} và tác động liên phòng`} actions={p.status === 'effective' && <button className="btn-primary" onClick={propose}><Plus size={14} />Đề xuất phiên bản</button>} />
      {p.change_reason && <InfoBanner>Lý do thay đổi: {p.change_reason}</InfoBanner>}
      <Grid>
        <Col>
          <Card title={`Kế hoạch chi tiết v${p.version_no}.0`} pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'out', label: 'Đầu ra' }, { key: 'raci', label: 'RACI' }, { key: 'ver', label: 'Phiên bản' }, { key: 'log', label: 'Lịch sử' }]} /></div>
            {tab === 'out' && <Table rows={outRows} cols={[{ key: 'title', label: 'Đầu ra' }, { key: 'target', label: 'Mục tiêu' }, { key: 'owner', label: 'Owner' }, { key: 'dep', label: 'Phụ thuộc' }]} />}
            {tab === 'raci' && <Table rows={T('raci_assignments')} cols={[{ key: 'process', label: 'Quy trình' }, { key: 'R', label: 'R', render: (r) => r.R.map(deptName).join(', ') }, { key: 'A', label: 'A', render: (r) => userName(r.A_user_id) }, { key: 'C', label: 'C', render: (r) => r.C.map(deptName).join(', ') }, { key: 'I', label: 'I', render: (r) => r.I.map(deptName).join(', ') }]} />}
            {tab === 'ver' && <Table rows={versions} onRow={(v) => nav(`/planning/${v.id}`)} cols={[{ key: 'v', label: 'Phiên bản', render: (v) => `v${v.version_no}.0` }, { key: 'target', label: 'Mục tiêu' }, { key: 'r', label: 'Lý do', render: (v) => v.change_reason ?? '—' }, { key: 's', label: 'Trạng thái', render: (v) => <StatusBadge s={v.status} /> }]} />}
            {tab === 'log' && <div className="px-[18px] pb-[18px]"><History rec={p} /></div>}
          </Card>
          <Card title="So sánh thay đổi" pad={false}>
            {vB ? <Table footer={false} rows={[{ id: 'a', k: 'Mục tiêu', a: vA.target, b: vB.target }, ...vB.items.map((it: any, i: number) => ({ id: 'i' + i, k: it.title, a: vA.items.find((x: any) => x.title === it.title)?.target ?? '—', b: it.target })), { id: 'k', k: 'Kỳ', a: vA.period, b: vB.period }]} cols={[{ key: 'k', label: 'Chỉ tiêu' }, { key: 'a', label: `v${vA.version_no}.0` }, { key: 'b', label: `v${vB.version_no}.0 đề xuất`, render: (r) => <span className={r.a !== r.b ? 'font-semibold text-warnc-fg' : ''}>{r.b}</span> }]} /> : <p className="px-[18px] pb-[18px] text-[12px] text-ink-500">Chưa có phiên bản khác để so sánh.</p>}
          </Card>
        </Col>
        <Col>
          <Card title="Luồng phối hợp">
            <Timeline items={[{ title: `${deptName(p.department_id)} · ${p.version_no > 1 ? 'thay đổi' : 'lập kế hoạch'}`, sub: dt(p.created_at) }, ...downstream.map((d) => ({ title: `${deptName(d.department_id)} · đánh giá`, sub: T('coordination_requests').some((c) => c.plan_id === d.id && c.status === 'completed') ? 'Đã phản hồi' : 'Chờ phản hồi', done: false })), { title: 'COO · chốt', sub: 'Sau xác nhận', done: p.status === 'effective' }]} />
            <div className="mt-3"><InfoBanner>{other && other.status === 'effective' ? `v${other.version_no}.0 vẫn hiệu lực đến khi v${p.version_no}.0 được duyệt.` : 'Kế hoạch downstream không bị sửa tự động.'}</InfoBanner></div>
            <ActionBar entity="plan" rec={p} />
          </Card>
          <Card title="RACI">{raci && <div className="grid grid-cols-2 gap-4"><Kv label="R">{raci.R.map(deptName).join(', ')}</Kv><Kv label="A">{userName(raci.A_user_id)}</Kv><Kv label="C">{raci.C.map(deptName).join(', ')}</Kv><Kv label="I">{raci.I.map(deptName).join(', ')}</Kv></div>}</Card>
          <Card title="Đánh giá thực hiện"><div className="grid grid-cols-2 gap-3"><Kv label="Target">{p.target}</Kv><Kv label="Actual">{p.actual ?? 'Chờ dữ liệu đối soát'}</Kv><Kv label="Nguyên nhân">{p.cause ?? '—'}</Kv><Kv label="Hành động">{p.review_action ?? '—'}</Kv></div>{check('plan', 'update', p).ok && p.status === 'effective' && <button className="btn-ghost mt-3" onClick={() => run(() => { const a = prompt('Actual:'); if (!a) return; p.actual = a; p.cause = prompt('Nguyên nhân:') ?? ''; p.review_action = prompt('Hành động:') ?? ''; p.version++; audit('plan.review', 'plans', p.id, null, { actual: a }); persist() }, 'Đã ghi đánh giá')}>Ghi đánh giá</button>}</Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-07-03 ----------------
export function CoordinationRequests() {
  useDB()
  const [tab, setTab] = useState('in')
  const [req, setReq] = useState<any>(null)
  const [selId, setSelId] = useState<string | null>(null)
  const u = me()
  const all = T('coordination_requests')
  const visible = all.filter((r) => check('plan', 'read', { ...r, department_id: r.receiver_department_id }).ok || r.requester_department_id === u.department_id)
  const lists: Record<string, Rec[]> = { in: visible.filter((r) => r.receiver_department_id === u.department_id || !['completed'].includes(r.status)), out: visible.filter((r) => r.requester_department_id === u.department_id), late: visible.filter((r) => r.status !== 'completed' && Date.parse(r.due_at) < Date.now()) }
  const open = visible.filter((r) => !['completed', 'returned'].includes(r.status))
  const sel = find('coordination_requests', selId) ?? lists[tab][0]
  const raci = T('raci_assignments')[0]
  const escalate = () => run(() => {
    let n = 0
    all.filter((r) => !['completed', 'returned'].includes(r.status) && Date.parse(r.due_at) < Date.now()).forEach((r) => {
      const level = (r.escalation_level ?? 0) + 1; if (level > 2) return
      const to = level === 1 ? find('departments', r.receiver_department_id)?.manager_user_id : T('users').find((x) => x.code === 'coo')?.id
      const key = `sla:${r.id}:L${level}`; if (T('notifications').some((x) => x.dedupe_key?.startsWith(key))) return
      r.escalation_level = level; n++
      emit('coordination.sla_lapsed', 'coordination', r.id, { title: `Quá SLA (cấp ${level}): ${r.title}`, link: '/planning/requests', recipients: [to], severity: 'high', dedupe_key: key })
    })
    persist(); toast('info', n ? `Đã chuyển cấp ${n} yêu cầu (cấp 1: trưởng đơn vị nhận, cấp 2: COO).` : 'Không có yêu cầu mới cần chuyển cấp (đã dedupe).')
  })
  return (
    <div>
      <PageHeader ui="UI-07-03" title="Yêu cầu liên phòng và SLA" subtitle="Yêu cầu hỗ trợ và cam kết dịch vụ giữa các phòng" actions={<><button className="btn-ghost" onClick={escalate}>Chạy kiểm tra SLA</button><button className="btn-primary" onClick={() => setReq({ requester_department_id: u.department_id, priority: 'P2', service_type: 'data_request' })}><Plus size={14} />Tạo yêu cầu</button></>} />
      <KpiRow>
        <Kpi label="Yêu cầu mở" value={open.length} sub="Tất cả đơn vị" />
        <Kpi label="Sát SLA" value={open.filter((r) => Date.parse(r.due_at) > Date.now() && Date.parse(r.due_at) - Date.now() < 24 * 3600e3).length} tone="amber" sub="Cần phản hồi" />
        <Kpi label="Quá SLA" value={lists.late.length} tone="red" sub="Chuyển cấp" />
        <Kpi label="Đã xử lý" value={visible.filter((r) => r.status === 'completed').length} sub="Trong tháng" />
      </KpiRow>
      <Grid>
        <Card title="Hộp yêu cầu liên phòng" pad={false}>
          <div className="px-[18px]"><Tabs value={tab} onChange={(k) => { setTab(k); setSelId(null) }} tabs={[{ key: 'in', label: 'Đến tôi' }, { key: 'out', label: 'Tôi gửi' }, { key: 'late', label: 'Quá SLA' }]} /></div>
          <Table rows={lists[tab]} onRow={(r) => setSelId(r.id)} empty="Không có yêu cầu." cols={[{ key: 'title', label: 'Yêu cầu', render: (r) => `${r.code} · ${r.title}` }, { key: 'rc', label: 'Bên nhận', render: (r) => deptName(r.receiver_department_id) }, { key: 'sla', label: 'SLA còn lại', render: (r) => (r.status === 'completed' ? '—' : <span className={Date.parse(r.due_at) < Date.now() ? 'text-errc-fg' : ''}>{slaLeft(r)}</span>) }, { key: 's', label: 'Trạng thái', render: (r) => (r.status !== 'completed' && Date.parse(r.due_at) < Date.now() ? <Pill tone="red">Quá hạn</Pill> : r.status === 'open' ? <Pill tone="amber">Chờ nhận</Pill> : r.status === 'accepted' ? <Pill tone="blue">Đang xử lý</Pill> : <StatusBadge s={r.status} />) }]} />
        </Card>
        <Col>
          {sel && <Card title={`Chi tiết ${sel.code}`}>
            <div className="grid grid-cols-2 gap-4"><Kv label="Requester">{deptName(sel.requester_department_id)}</Kv><Kv label="Receiver">{deptName(sel.receiver_department_id)}</Kv><Kv label="SLA">{T('sla_policies').find((s) => s.service_type === sel.service_type)?.hours ?? '—'} giờ</Kv><Kv label="Cấp chuyển">{sel.escalation_level ? (sel.escalation_level === 1 ? 'Trưởng đơn vị nhận' : 'COO') : 'COO'}</Kv></div>
            <div className="mt-3"><Field label="Kết quả cần bàn giao"><textarea className="input" readOnly value={`${sel.output}${sel.evidence ? `\nBằng chứng: ${sel.evidence}` : ''}`} /></Field></div>
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionBar entity="coordination" rec={sel} />
              {sel.status === 'accepted' && !sel.evidence && <button className="btn-ghost" onClick={() => run(() => { const e = prompt('Bằng chứng output:'); if (!e) return; sel.evidence = e; sel.version++; persist() }, 'Đã đính kèm output')}>Đính kèm output</button>}
            </div>
          </Card>}
          <Card title="Trách nhiệm RACI">{raci && <div className="grid grid-cols-2 gap-4"><Kv label="R">{raci.R.map(deptName).join(', ')}</Kv><Kv label="A">{userName(raci.A_user_id)}</Kv><Kv label="C">{raci.C.map(deptName).join(', ')}</Kv><Kv label="I">{raci.I.map(deptName).join(', ')}</Kv></div>}<div className="mt-3 text-[11px] text-ink-500">SLA: {T('sla_policies').map((s) => `${s.name} ${s.hours}h`).join(' · ')}</div></Card>
        </Col>
      </Grid>
      <NewRequestModal req={req} setReq={setReq} />
    </div>
  )
}
