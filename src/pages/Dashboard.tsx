import type React from 'react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Area, ComposedChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, BarChart3, CalendarDays, CheckSquare, Clock, Download, FileText, Folder, MessageSquare, Target, Wallet, ShieldCheck } from 'lucide-react'
import { find, insert, persist, T, useDB } from '../lib/db'
import { check, deptName, me, userName } from '../lib/rbac'
import { BRAND_LABEL, CHANNEL_LABEL, date, isOverdue, money, num, objectiveProgress, pct, variance } from '../lib/format'
import { comparePeriod, companyOkrProgress, currentPeriod, healthScore, periodOptions, sampleOf, shiftPeriod, taskStats } from '../lib/metrics'
import { Card, Col, exportCsv, Forbidden, Grid, InfoBanner, Kpi, KpiRow, ListRow, PageHeader, Pill, StaleBanner, StatusBadge, Table, Tabs, Toggle, toast, BarRow, Field, Kv } from '../components/ui'
import { ExceptionList } from './Misc'

const B = 1e9
const tyStr = (v?: number | null) => (v == null ? '—' : `${(v / B).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`)
const PIE = ['#174d37', '#388053', '#8fb89a', '#d8b46e', '#8a9aa6']
const CH = ['GT', 'MT', 'ECOM', 'OEM', 'D2C']

export function PeriodSelect({ period, setPeriod }: { period: string; setPeriod: (p: string) => void }) {
  return (
    <label className="btn-ghost relative cursor-pointer">
      <CalendarDays size={14} />{period.slice(5)}/{period.slice(0, 4)}
      <select className="absolute inset-0 cursor-pointer opacity-0" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Chọn kỳ">
        {periodOptions().map((p) => <option key={p} value={p}>Tháng {p.slice(5)}/{p.slice(0, 4)}</option>)}
      </select>
    </label>
  )
}

/** Biểu đồ cột Kế hoạch (nhạt) vs Thực tế (đậm) 6 tháng như mockup */
export function PlanActualChart({ period }: { period: string }) {
  const data = [5, 4, 3, 2, 1, 0].map((i) => { const p = shiftPeriod(period, -i); const s = sampleOf('net_revenue', p); return { m: `T${Number(p.slice(5))}`, plan: s?.target ? +(s.target / B).toFixed(2) : null, actual: s?.value ? +(s.value / B).toFixed(2) : null } })
  return (
    <>
      <div className="h-[250px]">
        <ResponsiveContainer>
          <BarChart data={data} barGap={6} margin={{ left: -24, right: 4, top: 8 }}>
            <CartesianGrid vertical={false} stroke="#dbe4db" />
            <XAxis dataKey="m" fontSize={11} tickLine={false} axisLine={{ stroke: '#c3ccc5' }} />
            <YAxis fontSize={10} tickLine={false} axisLine={false} tick={false} />
            <Tooltip formatter={(v: any) => `${v} tỷ`} />
            <Bar dataKey="plan" name="Kế hoạch" fill="#c6dec7" radius={[3, 3, 0, 0]} maxBarSize={34} />
            <Bar dataKey="actual" name="Thực tế" fill="#388053" radius={[3, 3, 0, 0]} maxBarSize={34} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex gap-4 text-[11px] text-ink-600"><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#c6dec7]" />Kế hoạch</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-brand-500" />Thực tế</span></div>
    </>
  )
}

/** Donut cơ cấu doanh thu theo kênh */
export function RevenueDonut({ period }: { period: string }) {
  const total = sampleOf('net_revenue', period)?.value ?? 0
  const rows = CH.map((c) => ({ c, v: sampleOf('net_revenue', period, 'channel', c)?.value ?? 0 }))
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-[160px] w-[160px] shrink-0">
        <ResponsiveContainer><PieChart><Pie data={rows} dataKey="v" innerRadius={52} outerRadius={76} startAngle={90} endAngle={-270} stroke="none">{rows.map((_, i) => <Cell key={i} fill={PIE[i]} />)}</Pie></PieChart></ResponsiveContainer>
        <div className="absolute inset-0 flex flex-col items-center justify-center"><div className="text-[21px] font-bold">{tyStr(total).replace(' tỷ', '')} tỷ</div><div className="text-[9.5px] text-ink-500">Doanh thu thuần</div></div>
      </div>
      <div className="w-full flex-1">
        {rows.map((r, i) => <div key={r.c} className="flex items-center justify-between border-b border-ink-200 py-[7px] text-[11.5px] last:border-0"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: PIE[i] }} />{CHANNEL_LABEL[r.c]}</span><b>{total ? Math.round((r.v / total) * 100) : 0}%</b></div>)}
      </div>
    </div>
  )
}

function HealthCard() {
  const h = healthScore()
  return (
    <Card title="Sức khỏe doanh nghiệp" meta={h.score === null ? `Chưa đủ dữ liệu (coverage ${h.coverage.toFixed(0)}%)` : `Điểm minh họa: ${h.score.toFixed(0)}/100`}>
      {h.criticalOpen.length > 0 && <InfoBanner tone="danger">{h.criticalOpen.length} cảnh báo nghiêm trọng đang mở — luôn hiển thị độc lập với điểm tổng: {h.criticalOpen.map((a) => <Link key={a.id} to={`/risks/alerts/${a.id}`} className="ml-1 underline">{a.code}</Link>)}</InfoBanner>}
      {h.groups.map((g) => <BarRow key={g.code} label={g.label} value={g.score} />)}
    </Card>
  )
}

// ---------------- UI-01-01 ----------------
export function CeoDashboard() {
  useDB()
  const [period, setPeriod] = useState(currentPeriod())
  if (!check('dashboard', 'read', { kind: 'ceo' } as any).ok) return <Forbidden reason="Tổng quan CEO chỉ dành cho CEO/COO." />
  const layout = T('dashboard_widgets').find((w) => w.user_id === me().id && w.dashboard === 'ceo')
  const hidden: string[] = layout?.hidden ?? []
  const rev = sampleOf('net_revenue', period), gm = sampleOf('gross_margin', period), cash = sampleOf('cash_available', period)
  const okr = companyOkrProgress()
  const ts = taskStats(T('tasks'))
  const pend = T('approval_requests').filter((a) => a.status === 'in_review')
  const show = (k: string) => !hidden.includes(k)
  return (
    <div>
      <PageHeader ui="UI-01-01" title="Tổng quan CEO" period={false} subtitle={`Tháng ${period.slice(5)}/${period.slice(0, 4)} · Theo dõi chiến lược, tài chính và quyết định`} actions={<><PeriodSelect period={period} setPeriod={setPeriod} /><button className="btn-primary" onClick={() => exportCsv('tong-quan-ceo', [{ ky: period, doanh_thu: rev?.value, ke_hoach: rev?.target, bien_gop: gm?.value, tien: cash?.value, okr: okr.value, viec_qua_han: ts.overdue, cho_duyet: pend.length }])}><Download size={14} />Xuất báo cáo</button></>} />
      {sampleOf('inventory_value', period)?.quality === 'stale' && <StaleBanner text="Nguồn WMS mất đồng bộ — giá trị tồn kho hiển thị trạng thái stale (không thay bằng 0)." />}
      {show('kpi') && <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Kpi label="Doanh thu thuần" icon={BarChart3} tone="green" value={tyStr(rev?.value)} quality={rev?.quality ?? 'missing'} asOf={rev?.as_of} sub={rev?.target ? <><b className="text-brand-500">{pct((rev.value / rev.target) * 100)}</b> kế hoạch {tyStr(rev.target)}</> : 'Kỳ chưa thiết lập mục tiêu'} to="/finance" />
        <Kpi label="Biên lợi nhuận gộp" icon={Wallet} tone="amber" value={pct(gm?.value)} quality={gm?.quality ?? 'missing'} asOf={gm?.as_of} sub={gm?.target ? `Mục tiêu ${gm.target}%` : undefined} to="/finance/profitability" />
        <Kpi label="Tiền khả dụng" icon={Wallet} tone="green" value={tyStr(cash?.value)} quality={cash?.quality ?? 'missing'} asOf={cash?.as_of} sub={`Cập nhật ${cash ? new Date(cash.as_of).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '—'}`} to="/finance/cash" />
        <Kpi label="Tiến độ OKRs" icon={Target} tone="green" value={okr.value == null ? '—' : pct(okr.value, 0)} sub={`Chu kỳ tháng ${Number(period.slice(5))}`} to="/okrs/tree" />
        <Kpi label="Công việc quá hạn" icon={Clock} tone="red" value={ts.overdue} sub={`${ts.overdueList.filter((t) => ['P0', 'P1'].includes(t.priority)).length} mức ưu tiên cao`} to="/tasks/board?filter=overdue" />
        <Kpi label="Chờ phê duyệt" icon={CheckSquare} tone="amber" value={pend.length} sub="Trong phạm vi thẩm quyền" to="/approvals/inbox" />
      </div>}
      <Grid>
        <Col>
          {show('chart') && <Card title="Doanh thu so với kế hoạch" meta="Đơn vị: tỷ đồng"><PlanActualChart period={period} /></Card>}
          {show('exceptions') && <Card title="Ngoại lệ cần quyết định" meta="3 cảnh báo nổi bật"><ExceptionList /></Card>}
        </Col>
        <Col>
          {show('chart') && <Card title="Cơ cấu doanh thu" meta={`Tháng ${Number(period.slice(5))}`}><RevenueDonut period={period} /></Card>}
          {show('health') && <HealthCard />}
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-01-02 ----------------
export function CooDashboard() {
  useDB()
  const nav = useNavigate()
  if (!check('dashboard', 'read', { kind: 'coo' } as any).ok) return <Forbidden reason="Trung tâm COO dành cho CEO/COO." />
  const ts = taskStats(T('tasks'))
  const okr = companyOkrProgress()
  const reqOpen = T('coordination_requests').filter((c) => !['completed'].includes(c.status))
  const nearSla = reqOpen.filter((c) => Date.parse(c.due_at) - Date.now() < 24 * 3600e3)
  const prj = T('projects').filter((p) => p.status === 'active')
  const depts = T('departments').filter((d) => d.code !== 'BGD').map((d) => {
    const objs = T('objectives').filter((o) => o.department_id === d.id)
    const p = objs.length ? objs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / objs.length : null
    const rr = T('coordination_requests').filter((r) => r.receiver_department_id === d.id && r.status === 'completed')
    const sla = rr.length ? (rr.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / rr.length) * 100 : null
    const tk = T('tasks').filter((t) => t.department_id === d.id)
    const ok = !tk.some(isOverdue) && (p == null || p >= 80)
    return { id: d.id, name: d.name, p, sla, ok }
  })
  const pending = [
    ...T('tasks').filter((t) => t.status === 'submitted').map((t) => ({ id: t.id, to: `/tasks/${t.id}`, icon: CheckSquare, tone: 'green' as const, title: `${t.code} · ${t.title}`, sub: `${deptName(t.department_id)} • ${date(t.due_at).slice(0, 5)}`, pill: <Pill tone="blue">Nghiệm thu</Pill> })),
    ...T('tasks').filter(isOverdue).slice(0, 2).map((t) => ({ id: t.id + 'o', to: `/tasks/${t.id}`, icon: Clock, tone: 'red' as const, title: `${t.code} · ${t.title}`, sub: `${deptName(t.department_id)} • ${date(t.due_at).slice(0, 5)}`, pill: <Pill tone="red">Quá hạn</Pill> })),
    ...T('approval_requests').filter((a) => a.status === 'in_review').map((a) => ({ id: a.id, to: `/approvals/${a.id}`, icon: FileText, tone: 'amber' as const, title: `${a.code} · ${a.title}`, sub: `${money(a.amount)} • ${deptName(a.department_id)}`, pill: <Pill tone="amber">Chờ duyệt</Pill> })),
  ].slice(0, 4)
  return (
    <div>
      <PageHeader ui="UI-01-02" title="Trung tâm COO" subtitle={`Tháng ${new Date().getMonth() + 1}/${new Date().getFullYear()} · Theo dõi vận hành theo ngoại lệ`} actions={<button className="btn-primary" onClick={() => nav('/planning/requests')}>Điều phối</button>} />
      <KpiRow>
        <Kpi label="Tiến độ OKRs" icon={Target} tone="green" value={okr.value == null ? '—' : pct(okr.value, 0)} sub={`Chu kỳ tháng ${new Date().getMonth() + 1}`} to="/okrs/tree" />
        <Kpi label="Việc quá hạn" icon={Clock} tone="red" value={ts.overdue} sub={`${ts.overdueList.filter((t) => ['P0', 'P1'].includes(t.priority)).length} việc mức cao`} to="/tasks/board?filter=overdue" />
        <Kpi label="Yêu cầu liên phòng" icon={MessageSquare} tone="amber" value={reqOpen.length} sub={`${nearSla.length} đang sát SLA`} to="/planning/requests" />
        <Kpi label="Dự án cần xử lý" icon={Folder} value={prj.filter((p) => p.health !== 'green').length} sub={`Trong ${prj.length} dự án`} to="/projects" />
      </KpiRow>
      <Grid>
        <Card title="Tiến độ và điểm nghẽn theo đơn vị" meta={`${depts.length} đơn vị chuyên môn`} pad={false}>
          <Table rows={depts} pageSize={12} footer={false} onRow={(d) => nav(`/dashboard/departments/${d.id}`)} cols={[
            { key: 'name', label: 'Phòng ban' },
            { key: 'p', label: 'OKRs', render: (d) => <BarCell v={d.p} /> },
            { key: 'sla', label: 'SLA', render: (d) => (d.sla == null ? '—' : pct(d.sla, 0)) },
            { key: 'ok', label: 'Trạng thái', render: (d) => (d.ok ? <Pill tone="green">Ổn định</Pill> : <Pill tone="amber">Cần chú ý</Pill>) },
          ]} />
        </Card>
        <Col>
          <Card title="Cảnh báo cần điều phối" meta="Xếp theo mức độ"><ExceptionList /></Card>
          <Card title="Việc chờ xử lý">{pending.map((p) => <ListRow key={p.id} to={p.to} icon={p.icon} tone={p.tone} title={p.title} sub={p.sub} right={p.pill} />)}</Card>
        </Col>
      </Grid>
    </div>
  )
}
export function BarCell({ v }: { v: number | null }) {
  if (v == null) return <span className="text-ink-500">Chưa đo</span>
  return <div className="flex items-center gap-2"><div className="h-[6px] w-32 overflow-hidden rounded-full bg-[#e7f2e8]"><div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, v)}%` }} /></div><b className="tabular-nums">{Math.round(v)}%</b></div>
}

// ---------------- UI-01-03 ----------------
export function DeptDashboard() {
  useDB()
  const { id } = useParams()
  const nav = useNavigate()
  const dept = find('departments', id)
  if (!dept) return <Forbidden reason="Không tìm thấy đơn vị." />
  if (!check('dashboard', 'read', { kind: 'department', id: dept.id } as any).ok) return <Forbidden reason="Chỉ trưởng đơn vị được phân quyền và BGĐ xem dashboard này." />
  const tasks = T('tasks').filter((t) => t.department_id === dept.id)
  const ts = taskStats(tasks)
  const objs = T('objectives').filter((o) => o.department_id === dept.id)
  const krs = T('key_results').filter((k) => objs.some((o) => o.id === k.objective_id))
  const op = objs.length ? objs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / objs.length : null
  const reqs = T('coordination_requests').filter((c) => c.receiver_department_id === dept.id || c.requester_department_id === dept.id)
  const recvDone = T('coordination_requests').filter((c) => c.receiver_department_id === dept.id && c.status === 'completed')
  const sla = recvDone.length ? (recvDone.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / recvDone.length) * 100 : null
  const projs = T('projects').filter((p) => p.department_id === dept.id || (p.members ?? []).some((m: any) => find('users', m.user_id)?.department_id === dept.id))
  const rev = dept.code === 'KD' ? sampleOf('net_revenue', currentPeriod(), 'channel', 'GT') : undefined
  return (
    <div>
      <PageHeader ui="UI-01-03" title="Dashboard phòng ban" subtitle={<>Đơn vị: {dept.name} · Tháng {new Date().getMonth() + 1}/{new Date().getFullYear()} · <select className="ml-1 rounded border border-ink-200 bg-white px-1 text-[12px]" value={dept.id} onChange={(e) => nav(`/dashboard/departments/${e.target.value}`)}>{T('departments').filter((d) => check('dashboard', 'read', { kind: 'department', id: d.id } as any).ok).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></>} actions={<button className="btn-primary" onClick={() => nav('/planning')}>Xem kế hoạch</button>} />
      <KpiRow>
        <Kpi label="OKRs" value={op == null ? '—' : pct(op, 0)} sub={`${objs.length} Objective đang hoạt động`} />
        <Kpi label="Doanh thu" value={rev ? tyStr(rev.value) : '—'} quality={dept.code === 'KD' ? rev?.quality : undefined} sub={dept.code === 'KD' ? 'GT · Dữ liệu giả lập' : 'Không áp dụng cho đơn vị'} />
        <Kpi label="Việc đang mở" value={ts.open} sub={`${ts.overdue} có nguy cơ trễ`} tone={ts.overdue ? 'amber' : 'default'} />
        <Kpi label="SLA" value={sla == null ? '—' : pct(sla, 0)} sub="Yêu cầu liên phòng" />
      </KpiRow>
      <Grid>
        <Col>
          <Card title={`OKRs của phòng ${dept.name}`} pad={false}>
            <Table rows={krs} cols={[{ key: 'title', label: 'Mục tiêu / KR' }, { key: 'current', label: 'Kết quả', render: (k) => (k.current == null ? '—' : `${num(k.current)} ${k.unit}`) }, { key: 'target', label: 'Mục tiêu', render: (k) => `${k.target ?? '—'} ${k.unit}` }, { key: 'p', label: 'Tiến độ', render: (k) => <BarCell v={(() => { const o = objs.find((x) => x.id === k.objective_id); return o ? objectiveProgress(o.id).value : null })()} /> }]} empty="Đơn vị chưa có OKR." />
          </Card>
          <Card title="Danh sách công việc" pad={false}>
            <Table rows={tasks} onRow={(t) => nav(`/tasks/${t.id}`)} cols={[{ key: 'title', label: 'Công việc', render: (t) => `${t.code} · ${t.title}` }, { key: 'owner', label: 'Chủ trì', render: (t) => userName(t.owner_id) }, { key: 'due', label: 'Hạn', render: (t) => date(t.due_at) }, { key: 'status', label: 'Trạng thái', render: (t) => (isOverdue(t) ? <Pill tone="red">Quá hạn</Pill> : <StatusBadge s={t.status} />) }]} />
          </Card>
        </Col>
        <Col>
          <Card title="Yêu cầu phối hợp">{reqs.slice(0, 4).map((r) => <ListRow key={r.id} to="/planning/requests" icon={MessageSquare} tone="amber" title={`${r.code} · ${r.title}`} sub={`${deptName(r.receiver_department_id === dept.id ? r.requester_department_id : r.receiver_department_id)} • ${date(r.due_at).slice(0, 5)}`} right={<StatusBadge s={r.status} />} />)}{!reqs.length && <p className="text-[12.5px] text-ink-500">Không có yêu cầu.</p>}</Card>
          <Card title="Dự án liên quan">{projs.map((p) => <ListRow key={p.id} to={`/projects/${p.id}`} icon={Folder} title={`${p.code} · ${p.name}`} sub={`${deptName(p.department_id)} • PM ${userName(p.pm_id)}`} right={<Pill tone={p.health === 'red' ? 'red' : p.health === 'amber' ? 'amber' : 'blue'}>{Math.round(wbsP(p.id) ?? 0)}%</Pill>} />)}{!projs.length && <p className="text-[12.5px] text-ink-500">Không có dự án.</p>}</Card>
        </Col>
      </Grid>
    </div>
  )
}
function wbsP(pid: string) { const w = T('wbs_items').filter((x) => x.project_id === pid); const tw = w.reduce((s, x) => s + Number(x.weight), 0); return tw ? w.reduce((s, x) => s + x.progress * x.weight, 0) / tw : null }

// ---------------- UI-01-04 ----------------
export function CommercialDashboard() {
  useDB()
  const [period, setPeriod] = useState(currentPeriod())
  const [tab, setTab] = useState('channel')
  const [drill, setDrill] = useState<string | null>(null)
  if (!check('dashboard', 'read', { kind: 'commercial' } as any).ok) return <Forbidden reason="Phân tích kênh & thương hiệu dành cho BGĐ, Kinh doanh, Marketing." />
  const total = sampleOf('net_revenue', period)
  const gm = sampleOf('gross_margin', period)
  const rows = (tab === 'channel' ? CH : ['HINICE', 'KAHLA', 'NICE', 'UNASSIGNED']).map((k) => {
    const s = sampleOf('net_revenue', period, tab, k)
    return { id: k, k, label: tab === 'channel' ? CHANNEL_LABEL[k] : BRAND_LABEL[k], v: s?.value ?? null, t: s?.target ?? null }
  })
  const lead = [...CH].sort((a, b) => (sampleOf('net_revenue', period, 'channel', b)?.value ?? 0) - (sampleOf('net_revenue', period, 'channel', a)?.value ?? 0))[0]
  const sumCh = CH.reduce((s, c) => s + (sampleOf('net_revenue', period, 'channel', c)?.value ?? 0), 0)
  const recon = total?.value != null && Math.abs(sumCh - total.value) < 1e6
  const brandRows = ['HINICE', 'KAHLA', 'NICE'].map((b) => { const f = T('profitability_facts').find((x) => x.dim === 'brand' && x.key === b); return { id: b, b, cogs: f?.cogs_complete } })
  return (
    <div>
      <PageHeader ui="UI-01-04" title="Phân tích kênh và thương hiệu" period={false} subtitle="So sánh kênh bán hàng, thương hiệu và kế hoạch doanh thu" actions={<><PeriodSelect period={period} setPeriod={setPeriod} /><button className="btn-primary" onClick={() => exportCsv('kenh-thuong-hieu', rows.map((r) => ({ ma: r.k, doanh_thu: r.v, ke_hoach: r.t })))}><Download size={14} />Xuất dữ liệu</button></>} />
      <KpiRow>
        <Kpi label="Doanh thu thuần" value={tyStr(total?.value)} sub={`Tháng ${period.slice(5)}/${period.slice(0, 4)}`} quality={total?.quality} />
        <Kpi label="Kế hoạch" value={tyStr(total?.target)} sub={`Chênh lệch ${tyStr(variance(total?.value, total?.target).abs)}`} />
        <Kpi label="Kênh dẫn đầu" value={CHANNEL_LABEL[lead]} sub={`${total?.value ? Math.round(((sampleOf('net_revenue', period, 'channel', lead)?.value ?? 0) / total.value) * 100) : 0}% doanh thu`} />
        <Kpi label="Biên lợi nhuận" value={pct(gm?.value)} sub="Theo dữ liệu đối soát" />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Doanh thu theo kênh" pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'channel', label: 'Kênh bán hàng' }, { key: 'brand', label: 'Thương hiệu' }]} /></div>
            <Table rows={rows} onRow={(r) => setDrill(r.k)} cols={[
              { key: 'label', label: tab === 'channel' ? 'Kênh' : 'Thương hiệu' },
              { key: 'v', label: 'Doanh thu thuần', render: (r) => tyStr(r.v) },
              { key: 't', label: 'Kế hoạch', render: (r) => (r.t == null ? <span className="text-ink-500">Chưa thiết lập</span> : tyStr(r.t)) },
              { key: 'share', label: 'Tỷ trọng', render: (r) => <BarCell v={total?.value && r.v ? (r.v / total.value) * 100 : 0} /> },
              { key: 'st', label: 'Trạng thái', render: (r) => (r.t != null && r.v != null && r.v >= r.t ? <Pill tone="green">Đạt</Pill> : <Pill tone="amber">Cần chú ý</Pill>) },
            ]} />
          </Card>
          <Card title="Thương hiệu phân phối" pad={false}>
            <Table footer={false} rows={brandRows} cols={[{ key: 'b', label: 'Thương hiệu' }, { key: 'k', label: 'Kênh', render: () => 'Đa kênh' }, { key: 'c', label: 'Dữ liệu lợi nhuận', render: (r) => (r.cogs ? 'Có giá vốn' : 'Chờ đối soát') }, { key: 's', label: 'Trạng thái', render: (r) => (r.cogs ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Cần chú ý</Pill>) }]} />
          </Card>
        </Col>
        <Col>
          <Card title="Tỷ trọng kênh"><RevenueDonut period={period} /></Card>
          <Card title="Nguồn dữ liệu">
            <div className="grid grid-cols-2 gap-3"><Kv label="Nguồn">ERP / OMS</Kv><Kv label="Kỳ">{period.slice(5)}/{period.slice(0, 4)}</Kv><Kv label="Đối soát">{recon ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Chưa khớp</Pill>}</Kv><Kv label="Cập nhật">{total ? new Date(total.as_of).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}</Kv></div>
            <div className="mt-3"><InfoBanner>{drill ? <>Drill-down {tab === 'channel' ? CHANNEL_LABEL[drill] : BRAND_LABEL[drill]}: {T('profitability_facts').filter((f) => (tab === 'channel' ? f.dim === 'channel' && f.key === drill : f.dim === 'sku' && f.brand === drill)).map((f) => `${f.name ?? f.key} ${tyStr(f.revenue)}`).join(' · ') || 'chưa có chi tiết SKU'} <button className="ml-1 underline" onClick={() => exportCsv('drilldown', T('profitability_facts').filter((f) => f.key === drill || f.brand === drill).map((f) => ({ ma: f.key, ten: f.name ?? f.key, doanh_thu: f.revenue, gia_von: f.cogs ?? 'thiếu' })))}>Xuất</button></> : 'Chọn một kênh để xem chi tiết đơn hàng đã đối soát.'}</InfoBanner></div>
          </Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-01-05 ----------------
export function DashboardSettings() {
  useDB()
  const u = me()
  if (!check('dashboard', 'read', { kind: 'ceo' } as any).ok) return <Forbidden />
  let layout = T('dashboard_widgets').find((w) => w.user_id === u.id && w.dashboard === 'ceo')
  const hidden: string[] = layout?.hidden ?? []
  const save = (h: string[], msg = true) => {
    if (!layout) layout = insert('dashboard_widgets', { user_id: u.id, dashboard: 'ceo', order: [], hidden: h })
    else Object.assign(layout, { hidden: h, version: layout.version + 1 })
    persist(); if (msg) toast('ok', 'Đã lưu bố cục cá nhân')
  }
  const pol = healthScore().policy
  const w = pol?.weights ?? {}
  const rev = sampleOf('net_revenue', currentPeriod()), cash = sampleOf('cash_available', currentPeriod())
  const fc = T('forecasts')[0]
  const data = [5, 4, 3, 2, 1, 0].map((i) => { const p = shiftPeriod(currentPeriod(), -i); const s = sampleOf('net_revenue', p); return { m: `T${Number(p.slice(5))}`, v: s?.value ? +(s.value / B).toFixed(1) : null, t: s?.target ? +(s.target / B).toFixed(1) : null } })
  if (fc) data.push({ m: `T${Number(fc.period.slice(5))} (DB)`, v: +(fc.value / B).toFixed(1), t: null })
  const widgets: [string, string, React.ReactNode][] = [['kpi', 'Doanh thu', tyStr(rev?.value)], ['chart', 'OKRs', pct(companyOkrProgress().value, 0)], ['exceptions', 'Cảnh báo', T('alerts').filter((a) => !['closed', 'resolved'].includes(a.status)).length], ['health', 'Dòng tiền', tyStr(cash?.value)]]
  return (
    <div>
      <PageHeader ui="UI-01-05" title="Tùy chỉnh dashboard và sức khỏe" subtitle="Cá nhân hóa widget, trọng số sức khỏe và dự báo" actions={<button className="btn-primary" onClick={() => save(hidden)}>Lưu bố cục</button>} />
      <Grid>
        <Col>
          <Card title="Bố cục Dashboard">
            <InfoBanner>Kéo thả widget để thay đổi vị trí. Quyền dữ liệu không thay đổi.</InfoBanner>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {widgets.map(([k, l, v]) => <div key={k} className="rounded-card border border-ink-200 p-[18px]"><div className="text-[14px] font-semibold">{l}</div><div className="my-2 text-[26px] font-bold">{v}</div><Pill tone={hidden.includes(k) ? 'gray' : 'blue'}>{hidden.includes(k) ? 'Đang ẩn' : 'Hiển thị'}</Pill></div>)}
            </div>
          </Card>
          <Card title="Dự báo doanh thu cuối kỳ" meta={`Dự báo minh họa · ${fc?.model_version ?? ''}`}>
            <div className="h-[230px]"><ResponsiveContainer><ComposedChart data={data} margin={{ left: -16, right: 10, top: 14 }}><CartesianGrid vertical={false} stroke="#e8ece8" /><XAxis dataKey="m" fontSize={11} tickLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} /><Tooltip formatter={(v: any) => `${v} tỷ`} /><Area dataKey="v" name="Giá trị (tỷ đ)" stroke="#388053" strokeWidth={2} fill="#e8f2ea" dot={{ r: 3, fill: '#388053' }} /><Line dataKey="t" name="Ngưỡng / kế hoạch" stroke="#d8a54e" strokeDasharray="4 4" dot={false} /></ComposedChart></ResponsiveContainer></div>
            <div className="flex gap-4 text-[11px] text-ink-600"><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-brand-500" />Giá trị (tỷ đ)</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#d8a54e]" />Ngưỡng / kế hoạch</span></div>
            <p className="mt-1 text-[11px] text-ink-500">Dự báo lưu riêng, không ghi đè actual. Khoảng: {fc ? `${tyStr(fc.lower)} – ${tyStr(fc.upper)}` : '—'}.</p>
          </Card>
        </Col>
        <Col>
          <Card title="Trọng số sức khỏe">
            <div className="grid grid-cols-2 gap-3">
              {[['Tài chính', w.finance], ['Kinh doanh', w.sales], ['Vận hành', w.operations], ['Nhân sự', w.people], ['Chất lượng / OKR', w.okr], ['Rủi ro', w.risk]].map(([l, v]) => <Field key={l as string} label={l as string}><input className="input" readOnly value={`${v ?? 0}%`} /></Field>)}
            </div>
            <div className="mt-3"><InfoBanner>Tổng trọng số: {Object.values(w).reduce((a: number, b: any) => a + Number(b), 0)}%. Cảnh báo trọng yếu không bị ẩn. {pol?.note}</InfoBanner></div>
          </Card>
          <Card title="Cấu hình widget" pad={false}>
            <Table footer={false} rows={[['kpi', 'Doanh thu / KPI'], ['chart', 'Biểu đồ & cơ cấu'], ['exceptions', 'Cảnh báo'], ['health', 'Sức khỏe']].map(([k, l]) => ({ id: k, k, l }))} cols={[{ key: 'l', label: 'Widget' }, { key: 'h', label: 'Hiển thị', render: (r) => <Toggle on={!hidden.includes(r.k)} onChange={(v) => save(v ? hidden.filter((x) => x !== r.k) : [...hidden, r.k])} /> }]} />
          </Card>
          <Card title="Dashboard phòng ban">{T('departments').map((d) => <Link key={d.id} className="mr-2 inline-block py-0.5 text-[12px] text-brand-600 hover:underline" to={`/dashboard/departments/${d.id}`}>{d.name}</Link>)}</Card>
        </Col>
      </Grid>
    </div>
  )
}
