import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, ComposedChart, Area, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CheckSquare, Clock, Download, Wallet } from 'lucide-react'
import { ApiError, insert, nowIso, persist, T, useDB } from '../lib/db'
import { can, check, deptName } from '../lib/rbac'
import { BRAND_LABEL, CHANNEL_LABEL, dt, money, pct } from '../lib/format'
import { currentPeriod, sampleOf } from '../lib/metrics'
import { BarRow, Card, Col, exportCsv, Field, Filters, FilterChip, Forbidden, Grid, InfoBanner, Kpi, KpiRow, ListRow, PageHeader, Pill, run, StateBox, Table, Tabs, toast, Kv } from '../components/ui'
import { PeriodSelect, PlanActualChart, RevenueDonut } from './Dashboard'
import { useNavigate } from 'react-router-dom'

const B = 1e9
const ty = (v?: number | null) => (v == null ? '—' : `${(v / B).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`)
const tr = (v?: number | null) => (v == null ? '—' : v >= B ? `${(v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} tr`.replace(/^(\d+)\.?/, '$1') : `${Math.round(v / 1e6)} tr`)
const fullFinance = () => can('finance', 'read', { cost_center_department_id: '__all__' } as any)
function guard() { if (!check('finance', 'list').ok) return <Forbidden reason="Dữ liệu tài chính chỉ dành cho CEO/COO/Tài chính và người được cấp quyền theo cost center." />; return null }
const ReadOnly = () => <InfoBanner>Không tạo bút toán hay thực hiện thanh toán. Dữ liệu chỉ đọc/tổng hợp từ hệ thống kế toán.</InfoBanner>

// ---------------- UI-13-01 ----------------
export function FinanceOverview() {
  useDB()
  return guard() ?? (!fullFinance() ? <Forbidden reason="Tổng quan tài chính toàn công ty chỉ dành cho CEO/COO/Tài chính. Trưởng phòng xem ngân sách cost center tại Ngân sách." /> : <FinanceOverviewInner />)
}
function FinanceOverviewInner() {
  useDB()
  const nav = useNavigate()
  const [period, setPeriod] = useState(currentPeriod())
  const rev = sampleOf('net_revenue', period), gm = sampleOf('gross_margin', period), cash = sampleOf('cash_available', period), inv = sampleOf('inventory_value', period)
  const ar = T('receivable_snapshots').filter((r) => r.kind === 'AR').reduce((s, r) => s + r.current + r.d1_30 + r.d31_60 + r.d60p, 0)
  const budgets = T('budget_snapshots').slice(0, 3)
  const stale = inv?.quality === 'stale'
  return (
    <div>
      <PageHeader ui="UI-13-01" title="Tổng quan tài chính" period={false} subtitle="Tài chính quản trị · Dữ liệu tổng hợp chỉ đọc" actions={<><PeriodSelect period={period} setPeriod={setPeriod} /><button className="btn-primary" onClick={() => exportCsv('tai-chinh', [{ ky: period, doanh_thu: rev?.value, bien_gop: gm?.value, tien: cash?.value, cong_no: ar }])}><Download size={14} />Xuất báo cáo</button></>} />
      <KpiRow>
        <Kpi label="Doanh thu thuần" tone="green" value={ty(rev?.value)} quality={rev?.quality ?? 'missing'} asOf={rev?.as_of} sub={rev?.target ? `Kế hoạch ${ty(rev.target)}` : undefined} />
        <Kpi label="Lợi nhuận gộp" icon={Wallet} tone="green" value={pct(gm?.value)} quality={gm?.quality ?? 'missing'} sub="Biên lợi nhuận gộp" />
        <Kpi label="Tiền khả dụng" icon={Wallet} value={ty(cash?.value)} quality={cash?.quality ?? 'missing'} sub="Số dư tại thời điểm cập nhật" />
        <Kpi label="Công nợ phải thu" icon={Clock} value={ty(ar)} sub="Theo dõi tuổi nợ" />
      </KpiRow>
      {stale && <StateBox icon={AlertTriangle} title="Nguồn dữ liệu chưa cập nhật" text="Giá trị tồn kho hiển thị snapshot cuối cùng đã xác nhận. Không coi là dữ liệu mới." banner={<div className="flex items-center gap-2 rounded-lg border border-[#f3dfb8] bg-warnc-bg px-4 py-3 text-[12.5px] text-warnc-fg"><AlertTriangle size={15} />Nguồn WMS cập nhật chậm — {dt(inv?.as_of)}.</div>} action={<button className="btn-primary" onClick={() => nav('/admin/integrations')}>Kiểm tra nguồn</button>} />}
      <div className={stale ? 'mt-4' : ''}><Grid>
        <Col>
          <Card title="Doanh thu kế hoạch và thực tế" meta="Tỷ VND"><PlanActualChart period={period} /></Card>
          <Card title="Ngân sách và chi phí" pad={false}><Table footer={false} rows={budgets} cols={[{ key: 'c', label: 'Cost center', render: (b) => deptName(b.cost_center_department_id) }, { key: 'a', label: 'Duyệt', render: (b) => ty(b.approved) }, { key: 'r', label: 'Thực tế', render: (b) => ty(b.actual) }, { key: 's', label: 'Trạng thái', render: (b) => (b.actual + b.committed <= b.approved ? <Pill tone="green">Trong ngân sách</Pill> : <Pill tone="amber">Ngoài ngân sách</Pill>) }]} /></Card>
        </Col>
        <Col>
          <Card title="Cơ cấu doanh thu"><RevenueDonut period={period} /></Card>
          <Card title="Đối soát nguồn"><div className="grid grid-cols-2 gap-4"><Kv label="Kế toán"><Pill tone="green">Đã xác nhận</Pill></Kv><Kv label="Dòng tiền">{dt(cash?.as_of)}</Kv><Kv label="Tồn kho">{stale ? <Pill tone="amber">Cần rà soát</Pill> : <Pill tone="green">Đã xác nhận</Pill>}</Kv><Kv label="Phạm vi">Chỉ đọc</Kv></div><div className="mt-3"><ReadOnly /></div></Card>
        </Col>
      </Grid></div>
    </div>
  )
}

// ---------------- UI-13-02 ----------------
export function FinanceCash() {
  useDB()
  return guard() ?? (!fullFinance() ? <Forbidden reason="Dòng tiền & công nợ chỉ dành cho CEO/COO/Tài chính." /> : <FinanceCashInner />)
}
function FinanceCashInner() {
  useDB()
  const [assume, setAssume] = useState(90)
  const cf = T('cash_forecasts').sort((a, b) => a.week_no - b.week_no).slice(0, 4)
  const factor = assume / 100
  let opening = cf[0]?.opening ?? 0
  const rows = cf.map((w: any) => { const inflow = w.inflow_certain + w.inflow_estimate * (factor / 0.9 > 1 ? 1 : factor / 0.9); const closing = opening + inflow - w.outflow; const r = { ...w, id: w.id, opening, inflow, closing }; opening = closing; return r })
  const min = rows.reduce((m, r) => (r.closing < m.closing ? r : m), rows[0])
  const buffer = rows[0]?.buffer ?? 4 * B
  const ar = T('receivable_snapshots').filter((r) => r.kind === 'AR')
  const tot = ar.reduce((s, r) => s + r.current + r.d1_30 + r.d31_60 + r.d60p, 0)
  const bucket = (k: string) => (tot ? (ar.reduce((s, r) => s + r[k], 0) / tot) * 100 : 0)
  const chart = [{ w: 'Hiện tại', v: +((cf[0]?.opening ?? 0) / B).toFixed(1), thr: buffer / B }, ...rows.map((r, i) => ({ w: `Tuần ${i + 1}`, v: +(r.closing / B).toFixed(1), thr: buffer / B }))]
  return (
    <div>
      <PageHeader ui="UI-13-02" title="Dòng tiền và công nợ" subtitle="Dự báo dòng tiền 30 ngày và tuổi nợ" actions={<button className="btn-primary" onClick={() => document.getElementById('scn')?.scrollIntoView({ behavior: 'smooth' })}>Mô phỏng</button>} />
      <KpiRow>
        <Kpi label="Tiền khả dụng" tone="green" value={ty(cf[0]?.opening)} sub="Hiện tại" />
        <Kpi label="Thu dự kiến" value={ty(rows.reduce((s, r) => s + r.inflow, 0))} sub="30 ngày" />
        <Kpi label="Chi dự kiến" value={ty(rows.reduce((s, r) => s + r.outflow, 0))} sub="30 ngày" />
        <Kpi label="Tuần thấp nhất" tone={min && min.closing < buffer ? 'red' : 'default'} value={ty(min?.closing)} sub={`Dưới ngưỡng ${ty(buffer)}`} />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Dự báo số dư tiền cuối tuần" meta="Tỷ VND">
            <div className="h-[220px]"><ResponsiveContainer><ComposedChart data={chart} margin={{ left: -16, right: 10, top: 12 }}><CartesianGrid vertical={false} stroke="#e8ece8" /><XAxis dataKey="w" fontSize={11} tickLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} /><Tooltip formatter={(v: any) => `${v} tỷ`} /><Area dataKey="v" name="Giá trị (tỷ đ)" stroke="#388053" strokeWidth={2} fill="#e8f2ea" dot={{ r: 3, fill: '#388053' }} /><Line dataKey="thr" name="Ngưỡng" stroke="#d8a54e" strokeDasharray="4 4" dot={false} /></ComposedChart></ResponsiveContainer></div>
            <div className="flex gap-4 text-[11px] text-ink-600"><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-brand-500" />Giá trị (tỷ đ)</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#d8a54e]" />Ngưỡng / kế hoạch</span></div>
            {min && min.closing < buffer && <div className="mt-3"><InfoBanner tone="warn">{min.week_label} dự báo {ty(min.closing)}, thấp hơn ngưỡng minh họa {ty(buffer)}.</InfoBanner></div>}
          </Card>
          <Card title="Dòng tiền theo tuần" pad={false}><Table footer={false} rows={rows} cols={[{ key: 'week_label', label: 'Kỳ' }, { key: 'o', label: 'Opening', render: (r) => (r.opening / B).toFixed(1) }, { key: 'i', label: 'Thu', render: (r) => (r.inflow / B).toFixed(1) }, { key: 'x', label: 'Chi', render: (r) => (r.outflow / B).toFixed(1) }, { key: 'c', label: 'Closing', render: (r) => <span className={r.closing < buffer ? 'font-semibold text-errc-fg' : ''}>{(r.closing / B).toFixed(1)}</span> }]} /></Card>
        </Col>
        <Col>
          <Card title="Tuổi nợ phải thu">
            <BarRow label="Chưa đến hạn" value={bucket('current')} tone="amber" /><BarRow label="1–30 ngày" value={bucket('d1_30')} tone="amber" /><BarRow label="31–60 ngày" value={bucket('d31_60')} tone="amber" /><BarRow label="Trên 60 ngày" value={bucket('d60p')} tone="amber" />
            <div className="mt-3 grid grid-cols-2 gap-4"><Kv label="Tổng AR">{ty(tot)}</Kv><Kv label="Nguồn">Kế toán</Kv></div>
            <button className="btn-ghost mt-3 h-8" onClick={() => exportCsv('cong-no', T('receivable_snapshots').map((r) => ({ loai: r.kind, doi_tac: r.counterparty, trong_han: r.current, d1_30: r.d1_30, d31_60: r.d31_60, tren_60: r.d60p })))}>Xuất chi tiết</button>
          </Card>
          <div id="scn"><Card title="Kịch bản">
            <div className="grid grid-cols-2 gap-3"><Field label="Thu đúng hạn"><select className="input" value={assume} onChange={(e) => setAssume(Number(e.target.value))}>{[100, 90, 80, 70].map((n) => <option key={n} value={n}>Giả định {n}%</option>)}</select></Field><Field label="Chi dự kiến"><input className="input" readOnly value={ty(rows.reduce((s, r) => s + r.outflow, 0))} /></Field></div>
            <button className="btn-primary mt-3" onClick={() => run(() => { insert('finance_scenarios', { name: `Thu đúng hạn ${assume}%`, assumptions: { collect: assume }, result: { min: min?.closing }, base_period: currentPeriod(), saved_at: nowIso() }); persist() }, 'Đã lưu kịch bản (tách khỏi actual)')}>Lưu kịch bản</button>
          </Card></div>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-13-03 ----------------
export function FinanceBudgets() {
  useDB()
  const g = guard(); if (g) return g
  const rows = T('budget_snapshots').filter((b) => check('finance', 'read', b).ok)
  const tot = rows.reduce((s, b) => ({ a: s.a + b.approved, ac: s.ac + b.actual, c: s.c + b.committed }), { a: 0, ac: 0, c: 0 })
  const over = T('approval_requests').filter((a) => a.budget_check === 'over_budget' && rows.some((b) => b.cost_center_department_id === a.department_id))
  return (
    <div>
      <PageHeader ui="UI-13-03" title="Ngân sách và chi phí" subtitle="Kiểm soát ngân sách theo cost center" actions={<button className="btn-primary" onClick={() => exportCsv('ngan-sach', rows.map((b) => ({ cost_center: deptName(b.cost_center_department_id), approved: b.approved, actual: b.actual, committed: b.committed, available: b.approved - b.actual - b.committed })))}><Download size={14} />Xuất Excel</button>} />
      {!fullFinance() && <InfoBanner>Bạn chỉ thấy cost center được cấp quyền.</InfoBanner>}
      <KpiRow>
        <Kpi label="Ngân sách duyệt" value={ty(tot.a)} sub="Cost center minh họa" />
        <Kpi label="Thực tế" value={ty(tot.ac)} sub="Theo kỳ" />
        <Kpi label="Cam kết chưa chi" value={tr(tot.c).replace(' tr', ' triệu')} sub="Không đếm trùng" />
        <Kpi label="Còn khả dụng" value={ty(tot.a - tot.ac - tot.c)} tone={tot.a - tot.ac - tot.c < 0 ? 'red' : 'default'} sub="Theo công thức đã duyệt" />
      </KpiRow>
      <Card title="Ngân sách và chi phí" pad={false} className="mb-4">
        <div className="px-[18px]"><Filters><FilterChip>Tất cả cost center</FilterChip><FilterChip>{currentPeriod().slice(5)}/{currentPeriod().slice(0, 4)}</FilterChip><FilterChip>Trong / ngoài ngân sách</FilterChip></Filters></div>
        <Table rows={rows} cols={[{ key: 'c', label: 'Cost center', render: (b) => deptName(b.cost_center_department_id) }, { key: 'a', label: 'Approved', render: (b) => tr(b.approved) }, { key: 'r', label: 'Actual', render: (b) => tr(b.actual) }, { key: 'm', label: 'Committed', render: (b) => tr(b.committed) }, { key: 'v', label: 'Available', render: (b) => { const v = b.approved - b.actual - b.committed; return <span className={v < 0 ? 'text-errc-fg' : ''}>{tr(v)}</span> }, sort: (b) => b.approved - b.actual - b.committed }, { key: 'u', label: 'Sử dụng', render: (b) => { const u = ((b.actual + b.committed) / b.approved) * 100; return <div className="flex items-center gap-2"><div className="h-[6px] w-32 overflow-hidden rounded-full bg-[#e7f2e8]"><div className={`h-full rounded-full ${u > 100 ? 'bg-errc-fg' : 'bg-brand-500'}`} style={{ width: `${Math.min(100, u)}%` }} /></div><b>{Math.round(u)}%</b></div> } }]} />
      </Card>
      <Grid>
        <Card title="So sánh thực tế – ngân sách" meta="Tỷ VND">
          <div className="h-[230px]"><ResponsiveContainer><BarChart data={rows.slice(0, 5).map((b) => ({ c: deptName(b.cost_center_department_id), plan: +(b.approved / B).toFixed(2), actual: +(b.actual / B).toFixed(2) }))} margin={{ left: -24, top: 8 }}><CartesianGrid vertical={false} stroke="#dbe4db" /><XAxis dataKey="c" fontSize={10} tickLine={false} /><YAxis fontSize={10} tick={false} axisLine={false} /><Tooltip formatter={(v: any) => `${v} tỷ`} /><Bar dataKey="plan" name="Kế hoạch" fill="#c6dec7" radius={[3, 3, 0, 0]} maxBarSize={40} /><Bar dataKey="actual" name="Thực tế" fill="#388053" radius={[3, 3, 0, 0]} maxBarSize={40} /></BarChart></ResponsiveContainer></div>
          <div className="flex gap-4 text-[11px] text-ink-600"><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#c6dec7]" />Kế hoạch</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-brand-500" />Thực tế</span></div>
        </Card>
        <Card title="Yêu cầu ngoài ngân sách">{over.map((a) => <ListRow key={a.id} to={`/approvals/${a.id}`} icon={Wallet} tone="amber" title={`${a.code} · ${deptName(a.department_id)}`} sub={`${Math.round(a.amount / 1e6)} triệu · ${a.status === 'in_review' ? 'Chờ thẩm định' : a.status}`} right={<Pill tone="amber">Ngoài ngân sách</Pill>} />)}{!over.length && <p className="text-[12px] text-ink-500">Không có yêu cầu ngoài ngân sách.</p>}<div className="mt-3"><InfoBanner>Chi phí ngoài ngân sách phải chuyển cấp có thẩm quyền.</InfoBanner></div></Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-13-04 ----------------
export function FinanceProfitability() {
  useDB()
  return guard() ?? (!fullFinance() ? <Forbidden reason="Lợi nhuận kênh/SKU chỉ dành cho CEO/COO/Tài chính." /> : <FinanceProfitabilityInner />)
}
function FinanceProfitabilityInner() {
  useDB()
  const [tab, setTab] = useState('channel')
  const facts: any[] = T('profitability_facts').filter((f) => f.dim === tab)
  const P = currentPeriod()
  const rev = sampleOf('net_revenue', P), gm = sampleOf('gross_margin', P), gp = sampleOf('gross_profit', P)
  const brands = T('profitability_facts').filter((f) => f.dim === 'brand' && f.key !== 'UNASSIGNED')
  const missing = T('profitability_facts').filter((f) => f.dim === 'brand' && !f.cogs_complete)
  return (
    <div>
      <PageHeader ui="UI-13-04" title="Lợi nhuận theo kênh SKU" subtitle="Lợi nhuận quản trị theo kênh, thương hiệu và SKU" actions={<button className="btn-primary" onClick={() => exportCsv(`loi-nhuan-${tab}`, facts.map((f) => ({ ma: f.key, ten: f.name ?? f.key, doanh_thu: f.revenue, gia_von: f.cogs ?? 'thiếu', phi: f.fees })))}><Download size={14} />Xuất dữ liệu</button>} />
      <KpiRow>
        <Kpi label="Doanh thu" value={ty(rev?.value)} sub={`Tháng ${Number(P.slice(5))}`} />
        <Kpi label="Biên gộp" value={pct(gm?.value)} sub="Theo giá vốn" />
        <Kpi label="Lợi nhuận gộp" value={ty(gp?.value)} sub="Làm tròn" />
        <Kpi label="Thiếu giá vốn" value={`${missing.length} nhóm`} tone="amber" sub="Không tính margin" />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Phân tích lợi nhuận" pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'channel', label: 'Kênh' }, { key: 'brand', label: 'Thương hiệu' }, { key: 'sku', label: 'SKU' }]} /><Filters><FilterChip>Tất cả thương hiệu</FilterChip><FilterChip>{P.slice(5)}/{P.slice(0, 4)}</FilterChip><FilterChip>Giá vốn đã xác minh</FilterChip></Filters></div>
            <Table rows={facts} cols={[{ key: 'key', label: tab === 'channel' ? 'Kênh' : tab === 'brand' ? 'Thương hiệu' : 'SKU', render: (f) => (tab === 'channel' ? CHANNEL_LABEL[f.key] : tab === 'brand' ? BRAND_LABEL[f.key] : `${f.key} · ${f.name}`) }, { key: 'r', label: 'Doanh thu', render: (f) => ty(f.revenue), sort: (f) => f.revenue }, { key: 'c', label: 'Giá vốn', render: (f) => (f.cogs == null ? <span className="text-ink-500">Thiếu</span> : ty(f.cogs)) }, { key: 'g', label: 'Biên gộp', render: (f) => (f.cogs == null ? <span className="text-[11.5px] text-ink-500">Không tính</span> : pct(((f.revenue - f.cogs) / f.revenue) * 100)) }, { key: 'n', label: 'Sau phí kênh', render: (f) => (f.cogs == null ? '—' : pct(((f.revenue - f.cogs - f.fees) / f.revenue) * 100)) }]} />
          </Card>
          <InfoBanner>Biên gộp và doanh thu thuần được minh họa; phí sàn và chiết khấu theo mapping kế toán. Không trộn biên gộp với biên ròng.</InfoBanner>
        </Col>
        <Col>
          <Card title="Tỷ trọng doanh thu"><RevenueDonut period={P} /></Card>
          <Card title="Chất lượng giá vốn">{brands.map((b) => <ListRow key={b.id} icon={b.cogs_complete ? CheckSquare : AlertTriangle} tone={b.cogs_complete ? 'green' : 'amber'} title={BRAND_LABEL[b.key]} sub={b.cogs_complete ? 'Đã xác minh' : 'Một nhóm đang chờ đối soát'} right={b.cogs_complete ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Thiếu COGS</Pill>} />)}</Card>
        </Col>
      </Grid>
    </div>
  )
}
