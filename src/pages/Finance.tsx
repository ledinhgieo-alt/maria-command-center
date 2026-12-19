import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ApiError, insert, nowIso, persist, T, useDB } from '../lib/db'
import { can, check, deptName } from '../lib/rbac'
import { BRAND_LABEL, CHANNEL_LABEL, date, dt, money, pct } from '../lib/format'
import { currentPeriod, periodOptions, sampleOf } from '../lib/metrics'
import { Card, Empty, exportCsv, Field, Forbidden, InfoBanner, PageHeader, QualityBadge, run, StaleBanner, Stat, Table, Tabs, toast } from '../components/ui'

const B = 1e9
function guard() {
  if (!check('finance', 'list').ok) return <Forbidden reason="Dữ liệu tài chính chỉ dành cho CEO/COO/Tài chính và người được cấp quyền theo cost center." />
  return null
}
const fullFinance = () => can('finance', 'read', { cost_center_department_id: '__all__' } as any)
const ReadOnlyNote = () => <p className="mt-3 text-[11px] text-ink-400">Chỉ đọc/tổng hợp từ hệ thống kế toán — MCC không tạo bút toán, không chuyển tiền. Tiền VND dạng decimal.</p>

// ---------------- UI-13-01 ----------------
export function FinanceOverview() {
  useDB()
  return guard() ?? (!fullFinance() ? <Forbidden reason="Tổng quan tài chính toàn công ty chỉ dành cho CEO/COO/Tài chính. Trưởng phòng xem ngân sách cost center của mình tại Ngân sách." /> : <FinanceOverviewInner />)
}
function FinanceOverviewInner() {
  useDB()
  const [period, setPeriod] = useState(currentPeriod())
  const rev = sampleOf('net_revenue', period), gp = sampleOf('gross_profit', period), gm = sampleOf('gross_margin', period)
  const cash = sampleOf('cash_available', period), inv = sampleOf('inventory_value', period), ar = sampleOf('ar_overdue', period)
  const wc = T('working_capital').find((w) => w.period === period)
  const trend = periodOptions(13).reverse().map((p) => { const r = sampleOf('net_revenue', p), g2 = sampleOf('gross_profit', p); return { p: p.slice(5) + '/' + p.slice(2, 4), rev: r?.value ? +(r.value / B).toFixed(2) : null, cogs: r?.value && g2?.value ? +((r.value - g2.value) / B).toFixed(2) : null, gp: g2?.value ? +(g2.value / B).toFixed(2) : null } })
  return (
    <div>
      <PageHeader ui="UI-13-01" title="Tổng quan tài chính" subtitle="Doanh thu thuần = doanh thu ghi nhận − giảm trừ (mapping Tài chính); LN gộp = DT thuần − COGS; biên = LN gộp / DT thuần khi đủ COGS." actions={<select className="input w-auto py-1" value={period} onChange={(e) => setPeriod(e.target.value)}>{periodOptions().map((p) => <option key={p} value={p}>Tháng {p.slice(5)}/{p.slice(0, 4)}</option>)}</select>} />
      {inv?.quality === 'stale' && <StaleBanner text="Giá trị tồn kho từ WMS đang stale — vốn lưu động hiển thị cảnh báo, không thay bằng 0." />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Doanh thu thuần (CC13.01)" value={money(rev?.value)} quality={rev?.quality ?? 'missing'} asOf={rev?.as_of} sub={rev?.target ? `Kế hoạch ${money(rev.target)}` : undefined} />
        <Stat label="Giá vốn (COGS)" value={rev?.value && gp?.value ? money(rev.value - gp.value) : '—'} quality={gp?.quality ?? 'missing'} asOf={gp?.as_of} />
        <Stat label="Lợi nhuận gộp" value={money(gp?.value)} quality={gp?.quality ?? 'missing'} asOf={gp?.as_of} />
        <Stat label="Biên lợi nhuận gộp" value={pct(gm?.value)} quality={gm?.quality ?? 'missing'} asOf={gm?.as_of} sub={gm?.numerator ? `= ${money(gm.numerator)} / ${money(gm.denominator)}` : undefined} />
        <Stat label="Tiền khả dụng (CC13.02)" value={money(cash?.value)} quality={cash?.quality ?? 'missing'} asOf={cash?.as_of} sub="Số dư hợp lệ trừ khoản hạn chế theo định nghĩa Tài chính" to="/finance/cash" />
        <Stat label="Công nợ quá hạn" value={money(ar?.value)} quality={ar?.quality ?? 'missing'} asOf={ar?.as_of} to="/finance/cash" />
        <Stat label="Giá trị tồn kho" value={money(inv?.value)} quality={inv?.quality ?? 'missing'} asOf={inv?.as_of} tone={inv?.quality === 'stale' ? 'amber' : undefined} />
        <Stat label="Vốn lưu động (CC13.09)" value={wc ? money(wc.inventory_rm + wc.inventory_fg + wc.ar - wc.ap) : '—'} quality={wc ? (wc.inventory_stale ? 'stale' : 'valid') : 'missing'} asOf={wc?.as_of} sub={wc ? `NL ${money(wc.inventory_rm)} + TP ${money(wc.inventory_fg)} + AR ${money(wc.ar)} − AP ${money(wc.ap)}` : undefined} />
      </div>
      <Card className="mt-4" title="Doanh thu, giá vốn, lợi nhuận gộp (tỷ VND)">
        <div className="h-64"><ResponsiveContainer><ComposedChart data={trend}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="p" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="cogs" name="Giá vốn" stackId="a" fill="#c2c8cf" /><Bar dataKey="gp" name="LN gộp" stackId="a" fill="#2b8464" /><Line dataKey="rev" name="DT thuần" stroke="#1a5542" strokeWidth={2} /></ComposedChart></ResponsiveContainer></div>
        <ReadOnlyNote />
      </Card>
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
  const [scenario, setScenario] = useState<'base' | 'conservative'>('base')
  const [drill, setDrill] = useState<string | null>(null)
  const cf = T('cash_forecasts').sort((a, b) => a.week_no - b.week_no)
  const factor = scenario === 'base' ? 1 : 0.85
  let opening = cf[0]?.opening ?? 0
  const rows = cf.map((w: any) => {
    const inflow = w.inflow_certain + w.inflow_estimate * factor
    const closing = opening + inflow - w.outflow
    const r = { ...w, opening, inflow, closing, ok: Math.abs(opening + inflow - w.outflow - closing) < 1 }
    opening = closing
    return r
  })
  const below = rows.filter((r) => r.closing < r.buffer)
  const ar = T('receivable_snapshots')
  return (
    <div>
      <PageHeader ui="UI-13-02" title="Dòng tiền và công nợ" subtitle="Dự báo = số dư đầu kỳ + thu dự kiến − chi dự kiến; tách thu chắc chắn / ước tính." actions={<select className="input w-auto py-1" value={scenario} onChange={(e) => setScenario(e.target.value as any)}><option value="base">Kịch bản cơ sở</option><option value="conservative">Thận trọng (thu ước tính −15%)</option></select>} />
      {below.length > 0 && <InfoBanner tone="danger">Dự báo dưới ngưỡng đệm {money(below[0].buffer)} (giả lập) tại: {below.map((b) => `${b.week_label} (${money(b.closing)})`).join(', ')} → rule R11-CASH đã cảnh báo Tài chính/BGĐ.</InfoBanner>}
      <Card title="Dự báo dòng tiền 8 tuần (CC13.03)">
        <div className="h-64"><ResponsiveContainer><ComposedChart data={rows.map((r) => ({ w: r.week_label, close: +(r.closing / B).toFixed(2), in_c: +(r.inflow_certain / B).toFixed(2), in_e: +((r.inflow_estimate * factor) / B).toFixed(2), out: -(r.outflow / B).toFixed(2) }))}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="w" fontSize={11} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="in_c" name="Thu chắc chắn" stackId="i" fill="#2b8464" /><Bar dataKey="in_e" name="Thu ước tính" stackId="i" fill="#aad9c5" /><Bar dataKey="out" name="Chi" fill="#f87171" /><Line dataKey="close" name="Số dư cuối" stroke="#1e293b" strokeWidth={2} /><ReferenceLine y={5} stroke="#f59e0b" strokeDasharray="4 3" label={{ value: 'Ngưỡng đệm', fontSize: 10, fill: '#b45309' }} /></ComposedChart></ResponsiveContainer></div>
        <Table rows={rows} cols={[{ key: 'week_label', label: 'Tuần' }, { key: 'week_start', label: 'Từ', render: (r) => date(r.week_start) }, { key: 'opening', label: 'Đầu kỳ', render: (r) => money(r.opening) }, { key: 'inflow', label: 'Thu', render: (r) => money(r.inflow) }, { key: 'outflow', label: 'Chi', render: (r) => money(r.outflow) }, { key: 'closing', label: 'Cuối kỳ', render: (r) => <span className={r.closing < r.buffer ? 'font-semibold text-red-600' : ''}>{money(r.closing)}</span> }, { key: 'ok', label: 'Khớp', render: (r) => (r.ok ? '✓' : '✗') }]} />
      </Card>
      <Card className="mt-4" title="Tuổi nợ AR/AP (CC13.06) — click dòng để drill-down" actions={<button className="btn-ghost px-2 py-1 text-xs" onClick={() => exportCsv('cong-no', ar.map((r) => ({ loai: r.kind, doi_tac: r.counterparty, trong_han: r.current, d1_30: r.d1_30, d31_60: r.d31_60, tren_60: r.d60p })))}>Xuất</button>} pad={false}>
        <Table rows={ar} onRow={(r) => setDrill(r.id)} cols={[{ key: 'kind', label: 'Loại' }, { key: 'counterparty', label: 'Đối tác' }, { key: 'current', label: 'Trong hạn', render: (r) => money(r.current) }, { key: 'd1_30', label: '1–30 ngày', render: (r) => money(r.d1_30) }, { key: 'd31_60', label: '31–60', render: (r) => money(r.d31_60) }, { key: 'd60p', label: '> 60', render: (r) => <span className={r.d60p > 0 ? 'font-semibold text-red-600' : ''}>{money(r.d60p)}</span> }, { key: 'as_of', label: 'As-of', render: (r) => dt(r.as_of) }]} />
        {drill && (() => { const r = ar.find((x) => x.id === drill)!; return <div className="border-t border-ink-100 p-3 text-sm"><b>{r.counterparty}</b> — tổng {money(r.current + r.d1_30 + r.d31_60 + r.d60p)}; quá hạn {money(r.d1_30 + r.d31_60 + r.d60p)}. Chi tiết chứng từ nằm ở hệ thống kế toán (deep-link khi có connector). <button className="link" onClick={() => setDrill(null)}>Đóng</button></div> })()}
      </Card>
      <ReadOnlyNote />
    </div>
  )
}

// ---------------- UI-13-03 ----------------
export function FinanceBudgets() {
  useDB()
  return guard() ?? <FinanceBudgetsInner />
}
function FinanceBudgetsInner() {
  useDB()
  const rows = T('budget_snapshots').filter((b) => check('finance', 'read', b).ok)
  const tot = rows.reduce((s, b) => ({ a: s.a + b.approved, ac: s.ac + b.actual, c: s.c + b.committed }), { a: 0, ac: 0, c: 0 })
  return (
    <div>
      <PageHeader ui="UI-13-03" title="Ngân sách và chi phí" subtitle="Khả dụng = được duyệt − thực chi − cam kết (không double-count). MCC không tự cấp ngân sách." />
      {!fullFinance() && <InfoBanner>Bạn chỉ thấy cost center được cấp quyền.</InfoBanner>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Ngân sách được duyệt (CC13.04)" value={money(tot.a)} sub={rows[0]?.budget_version} />
        <Stat label="Thực chi (CC13.05)" value={money(tot.ac)} />
        <Stat label="Đã cam kết" value={money(tot.c)} />
        <Stat label="Còn khả dụng" value={money(tot.a - tot.ac - tot.c)} tone={tot.a - tot.ac - tot.c < 0 ? 'red' : undefined} />
      </div>
      <Card pad={false}>
        <div className="h-64 p-3"><ResponsiveContainer><BarChart data={rows.map((b) => ({ cc: deptName(b.cost_center_department_id), 'Thực chi': +(b.actual / B).toFixed(2), 'Cam kết': +(b.committed / B).toFixed(2), 'Được duyệt': +(b.approved / B).toFixed(2) }))}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="cc" fontSize={10} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="Thực chi" stackId="u" fill="#2b8464" /><Bar dataKey="Cam kết" stackId="u" fill="#aad9c5" /><Bar dataKey="Được duyệt" fill="#e5e7eb" /></BarChart></ResponsiveContainer></div>
        <Table rows={rows} cols={[{ key: 'cc', label: 'Cost center', render: (b) => deptName(b.cost_center_department_id) }, { key: 'approved', label: 'Được duyệt', render: (b) => money(b.approved) }, { key: 'actual', label: 'Thực chi', render: (b) => money(b.actual) }, { key: 'committed', label: 'Cam kết', render: (b) => money(b.committed) }, { key: 'avail', label: 'Khả dụng', render: (b) => { const v = b.approved - b.actual - b.committed; return <span className={v < 0 ? 'font-semibold text-red-600' : ''}>{money(v)}</span> }, sort: (b) => b.approved - b.actual - b.committed }, { key: 'var', label: 'Variance %', render: (b) => pct(((b.actual + b.committed) / b.approved) * 100 - 100) }, { key: 'as_of', label: 'Freshness', render: (b) => <QualityBadge q={b.stale ? 'stale' : 'valid'} asOf={b.as_of} /> }]} />
      </Card>
      <ReadOnlyNote />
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
  const [sc, setSc] = useState({ rev: 0, cost: 0, collect: 0 })
  const facts = T('profitability_facts').filter((f) => f.dim === tab)
  const total = (k: string) => facts.reduce((s, f) => s + (f[k] ?? 0), 0)
  const rev = sampleOf('net_revenue', currentPeriod())
  const chTotal = T('profitability_facts').filter((f) => f.dim === 'channel').reduce((s, f) => s + f.revenue, 0)
  const base = { rev: rev?.value ?? 0, gp: sampleOf('gross_profit', currentPeriod())?.value ?? 0, cash: 8.4 * B }
  const scen = { rev: base.rev * (1 + sc.rev / 100), cogs: (base.rev - base.gp) * (1 + sc.rev / 100) * (1 + sc.cost / 100) }
  const scenGp = scen.rev - scen.cogs
  return (
    <div>
      <PageHeader ui="UI-13-04" title="Lợi nhuận theo kênh và SKU" subtitle="Không trộn biên gộp và biên ròng; thiếu COGS thì không tính margin; phí sàn & chiết khấu theo định nghĩa Tài chính." />
      <InfoBanner tone={Math.abs(chTotal - (rev?.value ?? 0)) < 1e6 ? 'info' : 'warn'}>Đối soát doanh thu: Σ kênh {money(chTotal)} vs tổng DT thuần {money(rev?.value)} — {Math.abs(chTotal - (rev?.value ?? 0)) < 1e6 ? 'khớp' : 'lệch, cần kiểm tra'}.</InfoBanner>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'channel', label: 'Kênh (CC13.08)' }, { key: 'brand', label: 'Thương hiệu (CC13.07)' }, { key: 'sku', label: 'SKU tiêu biểu' }, { key: 'scenario', label: 'Kịch bản (CC13.10)' }]} />
      {tab !== 'scenario' ? (
        <Card pad={false}>
          <Table rows={facts} cols={[{ key: 'key', label: tab === 'sku' ? 'SKU' : 'Mã', render: (f) => (tab === 'channel' ? CHANNEL_LABEL[f.key] : tab === 'brand' ? BRAND_LABEL[f.key] : <>{f.key}<div className="text-xs text-ink-400">{f.name}</div></>) }, { key: 'revenue', label: 'DT thuần', render: (f) => money(f.revenue), sort: (f) => f.revenue }, { key: 'cogs', label: 'COGS', render: (f) => (f.cogs == null ? <span className="text-ink-400">Thiếu</span> : money(f.cogs)) }, { key: 'fees', label: 'Phí sàn/CK', render: (f) => money(f.fees) }, { key: 'gp', label: 'LN gộp', render: (f) => (f.cogs == null ? '—' : money(f.revenue - f.cogs)) }, { key: 'gm', label: 'Biên gộp', render: (f) => (f.cogs == null ? <span className="text-xs text-ink-400">Không tính — thiếu COGS</span> : pct(((f.revenue - f.cogs) / f.revenue) * 100)) }, { key: 'cm', label: 'Biên sau phí kênh', render: (f) => (f.cogs == null ? '—' : pct(((f.revenue - f.cogs - f.fees) / f.revenue) * 100)) }]} />
          <div className="border-t border-ink-100 px-3 py-2 text-xs text-ink-500">Tổng DT {money(total('revenue'))}{tab === 'sku' && ' (chỉ SKU tiêu biểu)'} · Biên sau phí kênh ≠ biên ròng (chưa phân bổ chi phí chung — chờ policy phân bổ).</div>
        </Card>
      ) : (
        <Card title="Mô phỏng giả định — lưu tách khỏi actual">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {([['rev', 'Doanh thu thay đổi (%)'], ['cost', 'Giá vốn/đơn vị thay đổi (%)'], ['collect', 'Thu tiền chậm thêm (ngày)']] as const).map(([k, l]) => <Field key={k} label={l}><input type="range" min={k === 'collect' ? 0 : -20} max={k === 'collect' ? 30 : 20} value={(sc as any)[k]} onChange={(e) => setSc({ ...sc, [k]: Number(e.target.value) })} className="w-full" /><span className="text-sm font-semibold">{(sc as any)[k]}</span></Field>)}
          </div>
          <table className="mt-4 w-full text-sm"><thead><tr><th className="th">Chỉ tiêu</th><th className="th">Actual</th><th className="th">Kịch bản</th><th className="th">Chênh lệch</th></tr></thead><tbody>
            <tr><td className="td">Doanh thu thuần</td><td className="td">{money(base.rev)}</td><td className="td">{money(scen.rev)}</td><td className="td">{money(scen.rev - base.rev)}</td></tr>
            <tr><td className="td">LN gộp</td><td className="td">{money(base.gp)}</td><td className="td">{money(scenGp)}</td><td className="td">{money(scenGp - base.gp)}</td></tr>
            <tr><td className="td">Biên gộp</td><td className="td">{pct((base.gp / base.rev) * 100)}</td><td className="td">{pct((scenGp / scen.rev) * 100)}</td><td className="td">{(((scenGp / scen.rev) - base.gp / base.rev) * 100).toFixed(2)} điểm</td></tr>
            <tr><td className="td">Tiền bị giữ thêm do thu chậm</td><td className="td">—</td><td className="td">{money((base.rev / 30) * sc.collect)}</td><td className="td">—</td></tr>
          </tbody></table>
          <p className="mt-2 text-xs text-ink-500">Sensitivity: mỗi 1% doanh thu ≈ {money(base.gp / 100)} LN gộp. Nguồn: snapshot Kế toán kỳ {currentPeriod()}. Giới hạn: mô hình tuyến tính, chưa gồm chi phí cố định.</p>
          <button className="btn-ghost mt-3" onClick={() => run(() => { const name = prompt('Tên kịch bản:'); if (!name) throw new ApiError(422, 'VALIDATION', 'Cần tên.'); insert('finance_scenarios', { name, assumptions: sc, result: { rev: scen.rev, gp: scenGp }, base_period: currentPeriod(), saved_at: nowIso() }); persist() }, 'Đã lưu kịch bản (tách biệt actual).')}>Lưu kịch bản</button>
          {T('finance_scenarios').length > 0 && <div className="mt-3"><Table rows={T('finance_scenarios')} cols={[{ key: 'name', label: 'Kịch bản' }, { key: 'a', label: 'Giả định', render: (s) => `DT ${s.assumptions.rev}%, COGS ${s.assumptions.cost}%, thu chậm ${s.assumptions.collect} ngày` }, { key: 'gp', label: 'LN gộp', render: (s) => money(s.result.gp) }, { key: 'at', label: 'Lưu lúc', render: (s) => dt(s.saved_at) }]} /></div>}
        </Card>
      )}
      <ReadOnlyNote />
    </div>
  )
}
