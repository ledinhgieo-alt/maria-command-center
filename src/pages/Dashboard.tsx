import type React from 'react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Area } from 'recharts'
import { AlertTriangle, ArrowDown, ArrowUp, GripVertical, Eye, EyeOff } from 'lucide-react'
import { find, insert, persist, T, useDB } from '../lib/db'
import { check, deptName, me, scoped, userName } from '../lib/rbac'
import { BRAND_LABEL, CHANNEL_LABEL, date, fmtValue, isOverdue, money, objectiveProgress, pct, variance } from '../lib/format'
import { comparePeriod, companyOkrProgress, currentPeriod, defOf, healthScore, periodOptions, periodRange, sampleOf, taskStats } from '../lib/metrics'
import { Card, Empty, exportCsv, Forbidden, InfoBanner, PageHeader, Progress, SevBadge, StaleBanner, Stat, StatusBadge, Table, toast } from '../components/ui'

const B = 1e9

function PeriodPicker({ period, setPeriod, cmp, setCmp }: { period: string; setPeriod: (p: string) => void; cmp?: 'prev' | 'yoy'; setCmp?: (c: 'prev' | 'yoy') => void }) {
  const r = periodRange(period)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input w-auto py-1" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Kỳ">
        {periodOptions().map((p) => <option key={p} value={p}>Tháng {p.slice(5)}/{p.slice(0, 4)}</option>)}
      </select>
      {setCmp && (
        <select className="input w-auto py-1" value={cmp} onChange={(e) => setCmp(e.target.value as any)} aria-label="So sánh với">
          <option value="prev">So với kỳ liền trước</option>
          <option value="yoy">So với cùng kỳ năm trước</option>
        </select>
      )}
      <span className="text-xs text-ink-400">{date(r.start)} → {date(r.end)}</span>
    </div>
  )
}

function MetricTile({ code, period, cmp, to, label }: { code: string; period: string; cmp?: 'prev' | 'yoy'; to?: string; label?: string }) {
  const def = defOf(code)
  const s = sampleOf(code, period)
  const prev = cmp ? sampleOf(code, comparePeriod(period, cmp)) : undefined
  const v = variance(s?.value, s?.target)
  const chg = s?.value != null && prev?.value ? ((s.value - prev.value) / Math.abs(prev.value)) * 100 : null
  return (
    <Stat label={label ?? def?.name_vi ?? code} to={to} quality={s?.quality ?? 'missing'} asOf={s?.as_of}
      value={fmtValue(s?.value, def?.unit)}
      tone={s?.quality === 'stale' ? 'amber' : undefined}
      sub={<>
        {s?.target != null ? <>Mục tiêu {fmtValue(s.target, def?.unit)} · <span className={v.abs! >= 0 ? 'text-emerald-700' : 'text-red-600'}>{v.pct != null ? `${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}%` : ''}</span></> : <span className="text-ink-400">Kỳ chưa thiết lập mục tiêu</span>}
        {chg != null && <span className="ml-2">{chg >= 0 ? '▲' : '▼'} {Math.abs(chg).toFixed(1)}% vs {cmp === 'yoy' ? 'cùng kỳ' : 'kỳ trước'}</span>}
        {s?.note && <div className="text-[11px] text-ink-400">{s.note}</div>}
      </>} />
  )
}

function HealthCard() {
  const h = healthScore()
  return (
    <Card title="Điểm sức khoẻ doanh nghiệp (CC01.11)" actions={<Link className="link text-xs" to="/dashboard/settings">Chi tiết</Link>}>
      {h.criticalOpen.length > 0 && (
        <div className="mb-3 rounded-lg border border-red-300 bg-red-50 p-2 text-sm text-red-800">
          <div className="flex items-center gap-1 font-semibold"><AlertTriangle size={15} /> {h.criticalOpen.length} cảnh báo NGHIÊM TRỌNG đang mở — hiển thị độc lập với điểm tổng</div>
          {h.criticalOpen.map((a) => <Link key={a.id} to={`/risks/alerts/${a.id}`} className="block text-xs underline">{a.title}</Link>)}
        </div>
      )}
      <div className="flex items-end gap-3">
        <div className="text-4xl font-semibold">{h.score === null ? '—' : h.score.toFixed(0)}</div>
        <div className="pb-1 text-xs text-ink-500">{h.score === null ? `Chưa đủ dữ liệu (coverage ${h.coverage.toFixed(0)}% < ${h.minCoverage}%)` : `/100 · coverage ${h.coverage.toFixed(0)}%`}</div>
      </div>
      <div className="mt-3 space-y-1.5">
        {h.groups.map((g) => (
          <div key={g.code} className="flex items-center justify-between gap-2 text-xs">
            <span className="w-24 text-ink-600">{g.label} <span className="text-ink-400">({g.weight})</span></span>
            <Progress value={g.score} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-ink-400">{h.policy?.note}</p>
    </Card>
  )
}

function RevenueChart({ period }: { period: string }) {
  const data = periodOptions(13).reverse().map((p) => {
    const s = sampleOf('net_revenue', p)
    return { p: p.slice(5) + '/' + p.slice(2, 4), actual: s?.value ? +(s.value / B).toFixed(2) : null, target: s?.target ? +(s.target / B).toFixed(2) : null }
  })
  const fc = T('forecasts').find((f) => f.metric_code === 'net_revenue')
  if (fc) data.push({ p: fc.period.slice(5) + '/' + fc.period.slice(2, 4) + ' (DB)', actual: null, target: null, forecast: +(fc.value / B).toFixed(2), band: [+(fc.lower / B).toFixed(2), +(fc.upper / B).toFixed(2)] } as any)
  return (
    <Card title="Doanh thu thuần 13 tháng & dự báo cuối kỳ (CC01.08, CC01.12)" actions={<span className="text-[11px] text-ink-400">Đơn vị: tỷ VND · {fc?.model_version}</span>}>
      <div className="h-64">
        <ResponsiveContainer>
          <ComposedChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" />
            <XAxis dataKey="p" fontSize={11} />
            <YAxis fontSize={11} />
            <Tooltip formatter={(v: any) => (Array.isArray(v) ? `${v[0]}–${v[1]} tỷ` : `${v} tỷ`)} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Area dataKey="band" name="Khoảng bất định" fill="#d5ece2" stroke="none" />
            <Bar dataKey="actual" name="Thực tế" fill="#2b8464" radius={[3, 3, 0, 0]} />
            <Line dataKey="target" name="Kế hoạch" stroke="#f59e0b" dot={false} strokeWidth={2} />
            <Line dataKey="forecast" name="Dự báo (không ghi đè actual)" stroke="#6366f1" strokeDasharray="4 3" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 text-xs text-ink-500"><summary className="cursor-pointer">Bảng dữ liệu thay thế biểu đồ</summary>
        <table className="mt-1 w-full"><tbody>{data.map((d: any) => <tr key={d.p}><td>{d.p}</td><td>{d.actual ?? '—'}</td><td>{d.target ?? '—'}</td><td>{d.forecast ?? ''}</td></tr>)}</tbody></table>
      </details>
    </Card>
  )
}

// ---------------- UI-01-01 ----------------
export function CeoDashboard() {
  useDB()
  const [period, setPeriod] = useState(currentPeriod())
  const [cmp, setCmp] = useState<'prev' | 'yoy'>('prev')
  if (!check('dashboard', 'read', { kind: 'ceo' } as any).ok) return <Forbidden reason="Tổng quan CEO chỉ dành cho CEO/COO." />
  const layout = T('dashboard_widgets').find((w) => w.user_id === me().id && w.dashboard === 'ceo')
  const hidden: string[] = layout?.hidden ?? []
  const decisions = T('decisions').filter((d) => d.status === 'issued')
  const exceptions = T('approval_requests').filter((a) => a.status === 'in_review' && (a.budget_check === 'over_budget' || Number(a.amount) > 300_000_000))
  const goals = T('strategic_goals')
  const okr = companyOkrProgress()
  const ts = taskStats(T('tasks'))
  const cash = T('cash_forecasts').sort((a, b) => a.week_no - b.week_no)
  const minCash = cash.reduce((m, c) => (c.closing < m.closing ? c : m), cash[0])
  const widgets: Record<string, React.ReactElement> = {
    kpi: (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile code="net_revenue" period={period} cmp={cmp} to={`/finance?period=${period}`} />
        <MetricTile code="gross_margin" period={period} cmp={cmp} to="/finance/profitability" />
        <MetricTile code="cash_available" period={period} cmp={cmp} to="/finance/cash" />
        <Stat label="Tiến độ OKRs công ty" value={okr.value === null ? '—' : pct(okr.value)} sub={`${okr.count} Objective · raw, không quy đổi lương`} to="/okrs/tree" />
        <Stat label="Việc đúng hạn (kỳ)" value={ts.rate === null ? '—' : pct(ts.rate)} sub={`${ts.ontime}/${ts.done} hoàn thành đúng hạn · ${ts.overdue} việc quá hạn đang mở`} to="/tasks/board" tone={ts.overdue > 3 ? 'amber' : undefined} />
        <Stat label="Phê duyệt đang chờ" value={T('approval_requests').filter((a) => a.status === 'in_review').length} sub={`${exceptions.length} ngoại lệ vượt thẩm quyền/ngân sách`} to="/approvals/inbox" />
        <Stat label="Cảnh báo mở" value={T('alerts').filter((a) => !['closed', 'resolved'].includes(a.status)).length} sub={`${T('alerts').filter((a) => a.severity === 'critical' && a.status !== 'closed' && a.status !== 'resolved').length} nghiêm trọng`} to="/risks/alerts" tone="red" />
        <MetricTile code="inventory_value" period={period} cmp={cmp} to="/finance" />
      </div>
    ),
    chart: <RevenueChart period={period} />,
    health: <HealthCard />,
    strategy: (
      <Card title="Ưu tiên chiến lược (CC01.02)" actions={<Link to="/strategy/map" className="link text-xs">Bản đồ chiến lược</Link>}>
        <ul className="divide-y divide-ink-100">
          {goals.slice(0, 5).map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-2 py-2 text-sm"><span className="min-w-0 truncate">{g.code} · {g.title}</span><StatusBadge s={g.status} /></li>
          ))}
        </ul>
      </Card>
    ),
    exceptions: (
      <Card title="Ngoại lệ vượt thẩm quyền & quyết định chưa thực thi">
        <div className="space-y-2 text-sm">
          {exceptions.map((a) => <Link key={a.id} to={`/approvals/${a.id}`} className="flex justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 hover:bg-amber-100"><span>{a.code} · {a.title}</span><span className="whitespace-nowrap font-medium">{money(a.amount)}</span></Link>)}
          {decisions.map((d) => <Link key={d.id} to="/meetings/decisions" className="flex justify-between gap-2 rounded-lg border border-ink-200 p-2 hover:bg-ink-50"><span>{d.code} · {d.title}</span><StatusBadge s={d.status} /></Link>)}
          {!exceptions.length && !decisions.length && <Empty text="Không có ngoại lệ." />}
          {minCash && minCash.closing < minCash.buffer && <div className="rounded-lg border border-red-200 bg-red-50 p-2 text-red-800">Dự báo tiền {minCash.week_label} = {money(minCash.closing)} &lt; ngưỡng đệm {money(minCash.buffer)} (giả lập)</div>}
        </div>
      </Card>
    ),
  }
  const order: string[] = layout?.order ?? ['kpi', 'chart', 'health', 'strategy', 'exceptions']
  return (
    <div>
      <PageHeader ui="UI-01-01" title="Tổng quan CEO" subtitle="Dữ liệu đã xác minh; ô thiếu dữ liệu hiển thị khác 0; mỗi số có nguồn, kỳ và thời điểm cập nhật." actions={<PeriodPicker period={period} setPeriod={setPeriod} cmp={cmp} setCmp={setCmp} />} />
      {sampleOf('inventory_value', period)?.quality === 'stale' && <StaleBanner text="Nguồn WMS mất đồng bộ — giá trị tồn kho đang hiển thị trạng thái STALE (không thay bằng 0). Xem Quản trị › Tích hợp." />}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {order.filter((k) => !hidden.includes(k) && widgets[k]).map((k) => (
          <div key={k} className={k === 'kpi' || k === 'chart' ? 'xl:col-span-3' : ''}>{widgets[k]}</div>
        ))}
      </div>
    </div>
  )
}

// ---------------- UI-01-02 ----------------
export function CooDashboard() {
  useDB()
  const nav = useNavigate()
  if (!check('dashboard', 'read', { kind: 'coo' } as any).ok) return <Forbidden reason="Trung tâm COO dành cho CEO/COO." />
  const ts = taskStats(T('tasks'))
  const redProjects = T('projects').filter((p) => p.health === 'red' && ['active', 'on_hold'].includes(p.status))
  const slaLate = T('coordination_requests').filter((c) => !['completed', 'cancelled'].includes(c.status) && Date.parse(c.due_at) < Date.now())
  const alerts = T('alerts').filter((a) => !['closed', 'resolved'].includes(a.status)).sort((a, b) => ['critical', 'high', 'warning', 'info'].indexOf(a.severity) - ['critical', 'high', 'warning', 'info'].indexOf(b.severity) || (a.resolve_due_at < b.resolve_due_at ? -1 : 1))
  const byDept = T('departments').map((d) => {
    const tk = T('tasks').filter((t) => t.department_id === d.id)
    return { name: d.code, id: d.id, overdue: tk.filter(isOverdue).length, open: tk.filter((t) => !['completed', 'cancelled'].includes(t.status)).length }
  })
  return (
    <div>
      <PageHeader ui="UI-01-02" title="Trung tâm điều hành COO" subtitle="Ưu tiên việc quá hạn, dự án đỏ, SLA liên phòng, sản xuất và cảnh báo — xếp theo mức độ và hạn xử lý." />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Việc quá hạn" value={ts.overdue} to="/tasks/board?filter=overdue" tone={ts.overdue ? 'red' : undefined} />
        <Stat label="Dự án đỏ" value={redProjects.length} to="/projects" tone={redProjects.length ? 'red' : undefined} />
        <Stat label="SLA liên phòng trễ" value={slaLate.length} to="/planning/requests" tone={slaLate.length ? 'amber' : undefined} />
        <MetricTile code="production_output" period={currentPeriod()} label="Sản lượng SX (tháng)" />
        <MetricTile code="otif" period={currentPeriod()} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Cảnh báo theo mức độ & hạn" actions={<Link to="/risks/alerts" className="link text-xs">Tất cả</Link>} pad={false}>
          <Table rows={alerts} onRow={(a) => nav(`/risks/alerts/${a.id}`)} cols={[
            { key: 'severity', label: 'Mức', render: (a) => <SevBadge s={a.severity} /> },
            { key: 'title', label: 'Cảnh báo' },
            { key: 'owner', label: 'Owner', render: (a) => userName(a.owner_id) },
            { key: 'status', label: 'TT', render: (a) => <StatusBadge s={a.status} /> },
          ]} />
        </Card>
        <Card title="Việc mở / quá hạn theo phòng ban (click để drill-down)">
          <div className="h-64">
            <ResponsiveContainer>
              <BarChart data={byDept} onClick={(e: any) => { const d = byDept.find((x) => x.name === e?.activeLabel); if (d) nav(`/dashboard/departments/${d.id}`) }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" />
                <XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="open" name="Đang mở" fill="#75bfa1" /><Bar dataKey="overdue" name="Quá hạn" fill="#ef4444" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Việc quá hạn" pad={false}>
          <Table rows={ts.overdueList} onRow={(t) => nav(`/tasks/${t.id}`)} cols={[
            { key: 'code', label: 'Mã' }, { key: 'title', label: 'Việc' },
            { key: 'owner', label: 'Owner', render: (t) => userName(t.owner_id) },
            { key: 'due_at', label: 'Hạn', render: (t) => <span className="text-red-600">{date(t.due_at)}</span>, sort: (t) => t.due_at },
          ]} empty="Không có việc quá hạn." />
        </Card>
        <Card title="Dự án cần chú ý" pad={false}>
          <Table rows={T('projects').filter((p) => p.health !== 'green' && p.status === 'active')} onRow={(p) => nav(`/projects/${p.id}`)} cols={[
            { key: 'code', label: 'Mã' }, { key: 'name', label: 'Dự án' },
            { key: 'health', label: 'Sức khoẻ', render: (p) => <span className={`inline-block h-3 w-3 rounded-full ${p.health === 'red' ? 'bg-red-500' : 'bg-amber-400'}`} /> },
            { key: 'note', label: 'Giải thích', render: (p) => <span className="text-xs">{p.health_note}</span> },
          ]} />
        </Card>
      </div>
    </div>
  )
}

// ---------------- UI-01-03 ----------------
export function DeptDashboard() {
  useDB()
  const { id } = useParams()
  const nav = useNavigate()
  const dept = find('departments', id)
  if (!dept) return <Empty text="Không tìm thấy đơn vị." />
  if (!check('dashboard', 'read', { kind: 'department', id: dept.id } as any).ok) return <Forbidden reason="Chỉ trưởng đơn vị được phân quyền và BGĐ xem dashboard này." />
  const tasks = T('tasks').filter((t) => t.department_id === dept.id)
  const ts = taskStats(tasks)
  const objs = T('objectives').filter((o) => o.department_id === dept.id)
  const reqs = T('coordination_requests').filter((c) => c.receiver_department_id === dept.id || c.requester_department_id === dept.id)
  const risks = T('risk_register').filter((r) => r.department_id === dept.id)
  const plans = T('plans').filter((p) => p.department_id === dept.id && ['effective', 'approved', 'submitted'].includes(p.status))
  return (
    <div>
      <PageHeader ui="UI-01-03" title={`Dashboard phòng ban — ${dept.name}`} subtitle={`Trưởng đơn vị: ${userName(dept.manager_user_id)} · Báo cáo: ${userName(dept.report_to_user_id)}`} actions={<><select className="input w-auto py-1" value={dept.id} onChange={(e) => nav(`/dashboard/departments/${e.target.value}`)}>{T('departments').filter((d) => check('dashboard', 'read', { kind: 'department', id: d.id } as any).ok).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select><button className="btn-ghost" onClick={() => exportCsv(`viec-${dept.code}`, tasks.map((t) => ({ ma: t.code, viec: t.title, owner: userName(t.owner_id), trang_thai: t.status, han: t.due_at })))}>Xuất danh sách</button></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Việc đang mở" value={ts.open} />
        <Stat label="Quá hạn" value={ts.overdue} tone={ts.overdue ? 'red' : undefined} />
        <Stat label="Đúng hạn" value={ts.rate === null ? '—' : pct(ts.rate)} sub={`${ts.ontime}/${ts.done} việc hoàn thành`} />
        <Stat label="Yêu cầu phối hợp mở" value={reqs.filter((r) => !['completed'].includes(r.status)).length} to="/planning/requests" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Mục tiêu (OKRs)">{objs.length ? objs.map((o) => <Link key={o.id} to={`/okrs/objectives/${o.id}`} className="flex items-center justify-between gap-2 border-b border-ink-100 py-2 text-sm last:border-0"><span>{o.code} · {o.title}</span><Progress value={objectiveProgress(o.id).value} /></Link>) : <Empty />}</Card>
        <Card title="Kế hoạch">{plans.length ? plans.map((p) => <Link key={p.id} to={`/planning/${p.id}`} className="flex items-center justify-between gap-2 border-b border-ink-100 py-2 text-sm last:border-0"><span>{p.title}</span><StatusBadge s={p.status} /></Link>) : <Empty text="Chưa có kế hoạch hiệu lực." />}</Card>
        <Card title="Công việc" pad={false}><Table rows={tasks} onRow={(t) => nav(`/tasks/${t.id}`)} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Việc' }, { key: 'status', label: 'TT', render: (t) => <StatusBadge s={t.status} /> }, { key: 'due_at', label: 'Hạn', render: (t) => <span className={isOverdue(t) ? 'text-red-600' : ''}>{date(t.due_at)}</span> }]} /></Card>
        <Card title="Rủi ro đơn vị" pad={false}><Table rows={risks} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Rủi ro' }, { key: 's', label: 'Điểm', render: (r) => r.likelihood * r.impact_score }]} /></Card>
      </div>
    </div>
  )
}

// ---------------- UI-01-04 ----------------
export function CommercialDashboard() {
  useDB()
  const nav = useNavigate()
  const [period, setPeriod] = useState(currentPeriod())
  const [cmp, setCmp] = useState<'prev' | 'yoy'>('prev')
  const [drill, setDrill] = useState<{ dim: string; key: string } | null>(null)
  if (!check('dashboard', 'read', { kind: 'commercial' } as any).ok) return <Forbidden reason="Phân tích kênh & thương hiệu dành cho BGĐ, Kinh doanh, Marketing." />
  const rowsFor = (dim: 'channel' | 'brand', keys: string[]) => keys.map((k) => {
    const s = sampleOf('net_revenue', period, dim, k)
    const c = sampleOf('net_revenue', comparePeriod(period, cmp), dim, k)
    const gm = dim === 'brand' ? sampleOf('gross_margin', period, 'brand', k) : undefined
    return { key: k, label: dim === 'channel' ? CHANNEL_LABEL[k] : BRAND_LABEL[k], actual: s?.value ?? null, target: s?.target ?? null, cmp: c?.value ?? null, margin: gm?.value ?? null, marginNote: gm?.note, quality: s?.quality ?? 'missing' }
  })
  const ch = rowsFor('channel', ['GT', 'MT', 'ECOM', 'OEM', 'D2C'])
  const br = rowsFor('brand', ['HINICE', 'KAHLA', 'NICE', 'UNASSIGNED'])
  const total = sampleOf('net_revenue', period)
  const sumCh = ch.reduce((s, r) => s + (r.actual ?? 0), 0)
  const sumBr = br.reduce((s, r) => s + (r.actual ?? 0), 0)
  const recon = total?.value != null && Math.abs(sumCh - total.value) < 1e6 && Math.abs(sumBr - total.value) < 1e6
  const chart = (rows: any[]) => rows.map((r) => ({ name: r.label, key: r.key, 'Thực tế': r.actual ? +(r.actual / B).toFixed(2) : 0, 'Kế hoạch': r.target ? +(r.target / B).toFixed(2) : 0, [cmp === 'yoy' ? 'Cùng kỳ' : 'Kỳ trước']: r.cmp ? +(r.cmp / B).toFixed(2) : 0 }))
  const drillRows = drill ? T('profitability_facts').filter((f) => (drill.dim === 'brand' ? f.dim === 'sku' && f.brand === drill.key : f.dim === 'channel' && f.key === drill.key)) : []
  const tbl = (rows: any[], dim: string) => (
    <Table rows={rows.map((r) => ({ ...r, id: r.key }))} onRow={(r) => setDrill({ dim, key: r.key })} cols={[
      { key: 'label', label: dim === 'channel' ? 'Kênh' : 'Thương hiệu' },
      { key: 'actual', label: 'Doanh thu thuần', render: (r) => money(r.actual), sort: (r) => r.actual },
      { key: 'target', label: 'Kế hoạch', render: (r) => (r.target == null ? <span className="text-ink-400">Chưa thiết lập</span> : money(r.target)) },
      { key: 'var', label: 'Chênh lệch', render: (r) => { const v = variance(r.actual, r.target); return v.abs == null ? '—' : <span className={v.abs >= 0 ? 'text-emerald-700' : 'text-red-600'}>{money(v.abs)} ({v.pct?.toFixed(1)}%)</span> } },
      ...(dim === 'brand' ? [{ key: 'margin', label: 'Biên LN gộp', render: (r: any) => (r.margin == null ? <span className="text-xs text-ink-400" title={r.marginNote}>Không tính — thiếu COGS</span> : pct(r.margin)) }] : []),
    ]} />
  )
  return (
    <div>
      <PageHeader ui="UI-01-04" title="Phân tích kênh và thương hiệu" subtitle="Doanh thu thuần theo GT/MT/E-commerce/OEM/D2C và HINICE/KAHLA/NICE — tổng kênh và tổng thương hiệu phải khớp tổng công ty (không đếm đơn hai lần)." actions={<PeriodPicker period={period} setPeriod={setPeriod} cmp={cmp} setCmp={setCmp} />} />
      <InfoBanner tone={recon ? 'info' : 'warn'}>
        Tổng công ty {money(total?.value)} · Σ kênh {money(sumCh)} · Σ thương hiệu {money(sumBr)} — {recon ? 'ĐÃ ĐỐI SOÁT KHỚP (3 nguồn: Kế toán, OMS, DMS)' : 'Chưa đủ dữ liệu đối soát cho kỳ này'}
      </InfoBanner>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Theo kênh (CC01.05)">
          <div className="h-56"><ResponsiveContainer><BarChart data={chart(ch)} onClick={(e: any) => { const r = ch.find((x) => x.label === e?.activeLabel); if (r) setDrill({ dim: 'channel', key: r.key }) }}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="Thực tế" fill="#2b8464" /><Bar dataKey="Kế hoạch" fill="#f59e0b" /><Bar dataKey={cmp === 'yoy' ? 'Cùng kỳ' : 'Kỳ trước'} fill="#c2c8cf" /></BarChart></ResponsiveContainer></div>
          {tbl(ch, 'channel')}
        </Card>
        <Card title="Theo thương hiệu (CC01.06)">
          <div className="h-56"><ResponsiveContainer><BarChart data={chart(br)}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="Thực tế" fill="#1f6a50" /><Bar dataKey="Kế hoạch" fill="#f59e0b" /><Bar dataKey={cmp === 'yoy' ? 'Cùng kỳ' : 'Kỳ trước'} fill="#c2c8cf" /></BarChart></ResponsiveContainer></div>
          {tbl(br, 'brand')}
        </Card>
      </div>
      {drill && (
        <Card className="mt-4" title={`Drill-down nguồn: ${drill.dim === 'channel' ? CHANNEL_LABEL[drill.key] : BRAND_LABEL[drill.key]} (CC01.09)`} actions={<><button className="btn-ghost" onClick={() => exportCsv('drilldown', drillRows.map((r) => ({ ma: r.key, ten: r.name ?? r.key, doanh_thu: r.revenue, gia_von: r.cogs ?? 'thiếu', phi: r.fees })))}>Xuất danh sách được phép</button><button className="btn-ghost" onClick={() => setDrill(null)}>Đóng</button></>} pad={false}>
          {drillRows.length ? (
            <>
              <Table rows={drillRows} cols={[{ key: 'key', label: 'Mã' }, { key: 'name', label: 'Tên', render: (r) => r.name ?? r.key }, { key: 'revenue', label: 'Doanh thu', render: (r) => money(r.revenue) }, { key: 'cogs', label: 'Giá vốn', render: (r) => (r.cogs == null ? <span className="text-ink-400">Thiếu</span> : money(r.cogs)) }, { key: 'fees', label: 'Phí sàn/CK', render: (r) => money(r.fees) }]} />
              <div className="border-t border-ink-100 px-3 py-2 text-xs text-ink-500">Σ drill-down = {money(drillRows.reduce((s, r) => s + r.revenue, 0))} {drill.dim === 'brand' && '(SKU tiêu biểu; phần còn lại thuộc SKU khác chưa liệt kê trong mẫu giả lập)'}</div>
            </>
          ) : <Empty />}
        </Card>
      )}
    </div>
  )
}

// ---------------- UI-01-05 ----------------
export function DashboardSettings() {
  useDB()
  const u = me()
  if (!check('dashboard', 'read', { kind: 'ceo' } as any).ok) return <Forbidden />
  let layout = T('dashboard_widgets').find((w) => w.user_id === u.id && w.dashboard === 'ceo')
  const all = [['kpi', 'Ô chỉ số KPI'], ['chart', 'Biểu đồ doanh thu & dự báo'], ['health', 'Điểm sức khoẻ'], ['strategy', 'Ưu tiên chiến lược'], ['exceptions', 'Ngoại lệ & quyết định']]
  const order: string[] = layout?.order ?? all.map((a) => a[0])
  const hidden: string[] = layout?.hidden ?? []
  const save = (o: string[], h: string[]) => {
    if (!layout) layout = insert('dashboard_widgets', { user_id: u.id, dashboard: 'ceo', order: o, hidden: h })
    else Object.assign(layout, { order: o, hidden: h, version: layout.version + 1 })
    persist(); toast('ok', 'Đã lưu bố cục cá nhân (không mở rộng quyền dữ liệu).')
  }
  const move = (i: number, d: number) => { const o = [...order]; const [x] = o.splice(i, 1); o.splice(i + d, 0, x); save(o, hidden) }
  const h = healthScore()
  const fc = T('forecasts')
  return (
    <div>
      <PageHeader ui="UI-01-05" title="Tuỳ chỉnh dashboard và sức khoẻ" subtitle="Widget cá nhân lưu theo người dùng; chỉ đổi cách hiển thị, không đổi quyền dữ liệu." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Bố cục Tổng quan CEO (CC01.10)">
          <ul className="space-y-2">
            {order.map((k, i) => (
              <li key={k} className="flex items-center gap-2 rounded-lg border border-ink-200 p-2 text-sm">
                <GripVertical size={14} className="text-ink-300" />
                <span className={`flex-1 ${hidden.includes(k) ? 'text-ink-400 line-through' : ''}`}>{all.find((a) => a[0] === k)?.[1]}</span>
                <button className="rounded p-1 hover:bg-ink-100" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Lên"><ArrowUp size={14} /></button>
                <button className="rounded p-1 hover:bg-ink-100" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label="Xuống"><ArrowDown size={14} /></button>
                <button className="rounded p-1 hover:bg-ink-100" onClick={() => save(order, hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k])} aria-label="Ẩn/hiện">{hidden.includes(k) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Công thức điểm sức khoẻ (CC01.11)" className="xl:col-span-2">
          <p className="mb-2 text-sm text-ink-600">Weighted mean các nhóm có dữ liệu hợp lệ. Coverage hiện tại <b>{h.coverage.toFixed(0)}%</b> (ngưỡng {h.minCoverage}%). Cảnh báo critical luôn nổi bật độc lập điểm.</p>
          <Table rows={h.groups.map((g) => ({ ...g, id: g.code }))} cols={[{ key: 'label', label: 'Nhóm' }, { key: 'weight', label: 'Trọng số' }, { key: 'score', label: 'Điểm', render: (g) => <Progress value={g.score} /> }, { key: 'note', label: 'Nguồn/định nghĩa' }]} />
          <p className="mt-2 text-[11px] text-ink-400">{h.policy?.note}</p>
        </Card>
        <Card title="Dự báo cuối kỳ (CC01.12)" className="xl:col-span-3">
          <Table rows={fc} cols={[{ key: 'metric_code', label: 'Chỉ số' }, { key: 'period', label: 'Kỳ' }, { key: 'value', label: 'Dự báo', render: (f) => money(f.value) }, { key: 'band', label: 'Khoảng', render: (f) => `${money(f.lower)} – ${money(f.upper)}` }, { key: 'model_version', label: 'Model' }, { key: 'generated_at', label: 'Thời điểm', render: (f) => date(f.generated_at) }]} />
          <p className="mt-2 text-[11px] text-ink-400">Dự báo lưu riêng bảng forecasts, không ghi đè actual. Phòng ban: {T('departments').map((d) => <Link key={d.id} className="link mr-2" to={`/dashboard/departments/${d.id}`}>{d.code}</Link>)}</p>
        </Card>
      </div>
    </div>
  )
}
