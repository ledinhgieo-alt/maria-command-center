import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CartesianGrid, ComposedChart, Area, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Plus, Sparkles } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, raw, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { transition, availableActions } from '../lib/machines'
import { ago, dt, fmtValue, SEV_LABEL } from '../lib/format'
import { emit } from '../lib/events'
import { BarRow, Card, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, InfoBanner, Kpi, KpiRow, Modal, PageHeader, Pill, run, SearchChip, SevBadge, StaleBanner, StatusBadge, Table, Tabs, Timeline, toast, Toggle, UserSelect, Kv } from '../components/ui'

const CAT: Record<string, string> = { finance: 'Tài chính', operations: 'Vận hành', quality: 'Chất lượng', people: 'Nhân sự', it: 'IT' }
const slaStr = (a: Rec) => { const ms = Date.parse(a.resolve_due_at) - Date.now(); const h = Math.floor(Math.abs(ms) / 3600e3), m = Math.floor((Math.abs(ms) % 3600e3) / 60000); return ms < 0 ? `Quá ${h}h` : `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m` }
const aPill = (a: Rec) => a.status === 'open' ? <Pill tone="red">Chưa tiếp nhận</Pill> : a.status === 'acknowledged' || a.status === 'investigating' ? <Pill tone="blue">Đang xử lý</Pill> : a.status === 'reopened' ? <Pill tone="amber">Mở lại</Pill> : <StatusBadge s={a.status} />
const sevPill = (s: string) => s === 'critical' ? <Pill tone="red">Nghiêm trọng</Pill> : s === 'high' ? <Pill tone="amber">Cao</Pill> : <Pill tone="amber">Cần chú ý</Pill>

/** Đánh giá rule — chỉ dữ liệu hợp lệ; dedupe theo rule/entity/window; missing/stale → data-quality alert riêng */
export function evaluateRule(rule: Rec, payload: { entity: string; value: number | null; quality: 'valid' | 'stale' | 'missing'; window?: string }) {
  if (!rule.enabled) return { result: 'disabled', msg: rule.pending_config ? 'Rule chờ cấu hình ngưỡng — đang tắt, không đánh giá.' : 'Rule đang tắt.' }
  const window = payload.window ?? new Date().toISOString().slice(0, 10)
  const nextCode = () => 'CB-' + String(T('alerts').length + 1).padStart(3, '0')
  if (payload.quality !== 'valid' || payload.value === null) {
    const key = `DQ:${rule.code}:${payload.entity}:${window}`
    if (T('alerts').some((a) => a.dedupe_key === key)) return { result: 'duplicate', msg: 'Data-quality alert đã tồn tại (dedupe).' }
    const a = insert('alerts', { code: nextCode(), rule_id: rule.id, title: `Dữ liệu ${payload.quality === 'stale' ? 'stale' : 'thiếu'} cho rule ${rule.code} (${payload.entity}) — không đánh giá ngưỡng`, severity: 'warning', status: 'open', owner_id: T('users').find((u) => u.code === 'dx')!.id, department_id: T('departments').find((d) => d.code === 'CDS')!.id, dedupe_key: key, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 4 * 3600e3).toISOString(), resolve_due_at: new Date(Date.now() + 24 * 3600e3).toISOString(), escalations: [], data_quality: 'data_quality', category: 'it' })
    emit('risk.triggered', 'alert', a.id, { title: a.title, link: `/risks/alerts/${a.id}`, recipients: [a.owner_id], severity: 'warning' }); persist()
    return { result: 'data_quality', msg: 'Nguồn không hợp lệ → tạo cảnh báo chất lượng dữ liệu, không kích hoạt rule bằng giá trị stale.' }
  }
  if (rule.threshold === null || rule.threshold === undefined) return { result: 'disabled', msg: 'Thiếu ngưỡng — chờ cấu hình.' }
  const hit = rule.operator === '<' ? payload.value < rule.threshold : rule.operator === '>' ? payload.value > rule.threshold : payload.value === rule.threshold
  if (!hit) return { result: 'below', msg: `Giá trị ${payload.value} không vượt ngưỡng ${rule.operator} ${rule.threshold} — không tạo cảnh báo.` }
  const key = `${rule.code}:${payload.entity}:${window}`
  const ex = T('alerts').find((a) => a.dedupe_key === key && a.status !== 'closed')
  if (ex) { raw('rule_events').push({ id: crypto.randomUUID(), rule_id: rule.id, key, at: nowIso(), deduped: true }); persist(); return { result: 'duplicate', msg: `Event trùng → gộp vào cảnh báo ${ex.code} (dedupe theo rule/entity/window).` } }
  const owner = rule.recipients[0] ?? T('users').find((u) => u.code === 'coo')!.id
  const a = insert('alerts', { code: nextCode(), rule_id: rule.id, title: `${rule.name}: ${payload.entity} = ${payload.value} ${rule.unit}`, severity: rule.severity, status: 'open', owner_id: owner, department_id: find('users', owner)?.department_id, dedupe_key: key, value: payload.value, threshold: rule.threshold, opened_at: nowIso(), ack_due_at: new Date(Date.now() + rule.ack_sla_h * 3600e3).toISOString(), resolve_due_at: new Date(Date.now() + rule.resolve_sla_h * 3600e3).toISOString(), escalations: [], data_quality: 'valid', category: find('risk_register', rule.risk_id)?.category ?? 'operations', risk_id: rule.risk_id })
  emit('risk.triggered', 'alert', a.id, { title: `${rule.severity === 'critical' ? 'CRITICAL: ' : ''}${a.title}`, link: `/risks/alerts/${a.id}`, recipients: rule.severity === 'critical' ? [...rule.recipients, rule.escalate_to] : rule.recipients, severity: rule.severity }); persist()
  return { result: 'created', msg: `Đã tạo cảnh báo ${a.code} (${SEV_LABEL[rule.severity]}).`, id: a.id }
}

// ---------------- UI-11-01 ----------------
export function AlertCenter() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('open')
  const [q, setQ] = useState('')
  const [selId, setSelId] = useState<string | null>(null)
  const all = scoped('risk', T('alerts')).sort((a, b) => ['critical', 'high', 'warning', 'info'].indexOf(a.severity) - ['critical', 'high', 'warning', 'info'].indexOf(b.severity))
  const lists: Record<string, Rec[]> = { open: all.filter((a) => ['open', 'reopened'].includes(a.status)), ack: all.filter((a) => ['acknowledged', 'investigating'].includes(a.status)), closed: all.filter((a) => ['resolved', 'closed'].includes(a.status)) }
  const rows = lists[tab].filter((a) => !q || `${a.code} ${a.title}`.toLowerCase().includes(q.toLowerCase()))
  const sel = find('alerts', selId) ?? rows[0] ?? all[0]
  const openAll = all.filter((a) => !['resolved', 'closed'].includes(a.status))
  const stale = all.filter((a) => a.data_quality === 'data_quality' && !['resolved', 'closed'].includes(a.status))
  const rule = sel ? find('alert_rules', sel.rule_id) : undefined
  const resolveRate = (sev: string) => { const xs = all.filter((a) => a.severity === sev || (sev === 'warning' && a.severity === 'info')); return xs.length ? (xs.filter((a) => a.ack_at && Date.parse(a.ack_at) <= Date.parse(a.ack_due_at) + 1).length / xs.length) * 100 : null }
  const escalate = () => run(() => {
    let n = 0
    T('alerts').filter((a) => !['resolved', 'closed'].includes(a.status)).forEach((a) => {
      const r = find('alert_rules', a.rule_id); const ackLate = !a.ack_at && Date.parse(a.ack_due_at) < Date.now(); const resLate = Date.parse(a.resolve_due_at) < Date.now()
      if (!ackLate && !resLate) return; const level = (a.escalations?.length ?? 0) + 1; if (level > 2) return
      const to = level === 1 ? (r?.escalate_to ?? T('users').find((u) => u.code === 'coo')!.id) : T('users').find((u) => u.code === 'ceo')!.id
      a.escalations = [...(a.escalations ?? []), { level, to, at: nowIso(), reason: ackLate ? 'Quá SLA tiếp nhận' : 'Quá SLA xử lý' }]
      emit('risk.escalated', 'alert', a.id, { title: `Chuyển cấp ${level}: ${a.title}`, link: `/risks/alerts/${a.id}`, recipients: a.severity === 'critical' ? [to, r?.escalate_to] : [to], severity: a.severity, dedupe_key: `esc:${a.id}:${level}` }); n++
    })
    persist(); toast('info', `Đã chuyển cấp ${n} cảnh báo quá SLA (mỗi cấp ghi log).`)
  })
  const ackAct = sel ? availableActions('alert', sel).find((x) => x.code === 'ack') : undefined
  return (
    <div>
      <PageHeader ui="UI-11-01" title="Trung tâm cảnh báo" subtitle="Trung tâm cảnh báo · Điều hành theo ngoại lệ" actions={<><button className="btn-ghost" onClick={escalate}>Chạy chuyển cấp SLA</button><Link className="btn-primary" to="/risks/rules"><Plus size={14} />Tạo quy tắc</Link></>} />
      {stale.length > 0 && <StaleBanner text={`${stale.length} nguồn dữ liệu chưa cập nhật — cảnh báo liên quan không được kích hoạt bằng giá trị stale. Hiển thị snapshot cuối cùng đã xác nhận.`} />}
      <KpiRow>
        <Kpi label="Cảnh báo mở" value={openAll.length} sub="Tất cả nguồn" />
        <Kpi label="Nghiêm trọng" value={openAll.filter((a) => a.severity === 'critical').length} tone="red" sub="Thông báo trực tiếp" />
        <Kpi label="Sát SLA" value={openAll.filter((a) => Date.parse(a.resolve_due_at) - Date.now() < 24 * 3600e3).length} tone="amber" sub="Cần tiếp nhận" />
        <Kpi label="Đã xử lý" value={lists.closed.length} sub={`Tháng ${new Date().getMonth() + 1}`} />
      </KpiRow>
      <Grid>
        <Card title="Priority inbox" pad={false}>
          <div className="px-[18px]"><Tabs value={tab} onChange={(k) => { setTab(k); setSelId(null) }} tabs={[{ key: 'open', label: 'Đang mở' }, { key: 'ack', label: 'Đã tiếp nhận' }, { key: 'closed', label: 'Đã đóng' }]} />
            <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm cảnh báo" /><FilterChip>Mức độ</FilterChip><FilterChip>Owner</FilterChip><FilterChip>Nguồn</FilterChip></Filters></div>
          <Table rows={rows} onRow={(a) => setSelId(a.id)} empty="Không có cảnh báo." cols={[{ key: 'title', label: 'Cảnh báo', render: (a) => <span title={a.title}>{a.code} · {a.title.length > 34 ? a.title.slice(0, 34) + '…' : a.title}</span> }, { key: 'sev', label: 'Mức độ', render: (a) => sevPill(a.severity) }, { key: 'o', label: 'Owner', render: (a) => deptName(a.department_id) }, { key: 'sla', label: 'SLA', render: (a) => (['resolved', 'closed'].includes(a.status) ? '—' : <span className={Date.parse(a.resolve_due_at) < Date.now() ? 'text-errc-fg' : ''}>{slaStr(a)}</span>) }, { key: 's', label: 'Trạng thái', render: aPill }]} />
        </Card>
        <Col>
          {sel && <Card title={`${sel.code} · Nguồn cảnh báo`}>
            <div className="grid grid-cols-2 gap-4"><Kv label="Nguồn">{rule?.source ?? '—'}</Kv><Kv label="Cập nhật">{dt(sel.opened_at)}</Kv><Kv label="Owner">{deptName(sel.department_id)}</Kv><Kv label="Chuyển cấp">{userName(rule?.escalate_to)}</Kv></div>
            <div className="mt-3"><InfoBanner tone={sel.severity === 'critical' ? 'danger' : 'warn'}>{sel.title}</InfoBanner></div>
            <div className="flex flex-wrap gap-2">{ackAct ? <button className="btn-primary" disabled={!!ackAct.disabledReason} title={ackAct.disabledReason ?? ''} onClick={() => run(() => transition('alert', sel.id, 'ack', { expected_version: sel.version }), 'Đã xác nhận tiếp nhận')}>Xác nhận tiếp nhận</button> : null}<Link className="btn-ghost" to={`/risks/alerts/${sel.id}`}>Mở chi tiết</Link></div>
          </Card>}
          <Card title="Thời gian xử lý"><BarRow label="Khẩn cấp" value={resolveRate('critical')} /><BarRow label="Cao" value={resolveRate('high')} /><BarRow label="Trung bình" value={resolveRate('warning')} /><p className="mt-2 text-[10.5px] text-ink-500">Tỷ lệ tiếp nhận đúng SLA theo mức độ.</p></Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-11-02 ----------------
export function RiskRegister() {
  useDB()
  const [f, setF] = useState<any>(null)
  const risks = scoped('risk', T('risk_register'))
  const mit = T('mitigations').filter((m) => risks.some((r) => r.id === m.risk_id))
  const cellColor = (s: number) => (s >= 15 ? 'bg-[#f6d9d7]' : s >= 8 ? 'bg-[#fbe7c4]' : s >= 5 ? 'bg-[#f6efc9]' : 'bg-[#dcebdf]')
  return (
    <div>
      <PageHeader ui="UI-11-02" title="Sổ rủi ro và ma trận" subtitle="Sổ rủi ro · Ma trận xác suất và ảnh hưởng" actions={<button className="btn-primary" onClick={() => setF({ category: 'operations', likelihood: 3, impact_score: 3, residual_likelihood: 2, residual_impact: 2 })}><Plus size={14} />Đăng ký rủi ro</button>} />
      <KpiRow>
        <Kpi label="Rủi ro theo dõi" value={risks.length} sub={`${new Set(risks.map((r) => r.category)).size} nhóm`} />
        <Kpi label="Mức cao" value={risks.filter((r) => r.likelihood * r.impact_score >= 12 && r.likelihood * r.impact_score < 20).length} tone="amber" sub="Cần giảm thiểu" />
        <Kpi label="Nghiêm trọng" value={risks.filter((r) => r.likelihood * r.impact_score >= 15).length} tone="red" sub="Ưu tiên" />
        <Kpi label="Đã review" value={T('risk_assessments').length + risks.filter((r) => Date.parse(r.review_date) > Date.now()).length} sub={`Kỳ ${new Date().getMonth() + 1}/${new Date().getFullYear()}`} />
      </KpiRow>
      <div className="mb-4"><Grid cols="1-2">
        <Card title="Ma trận rủi ro 5 × 5" meta="Điểm: xác suất × ảnh hưởng">
          <div className="text-[11px] text-ink-500">Ảnh hưởng ↑</div>
          <div className="mt-1 grid grid-cols-[16px_repeat(5,1fr)] gap-1">
            {[5, 4, 3, 2, 1].flatMap((im) => [<div key={'l' + im} className="grid place-items-center text-[10.5px] text-ink-500">{im}</div>, ...[1, 2, 3, 4, 5].map((li) => { const s = li * im; const has = risks.filter((r) => r.likelihood === li && r.impact_score === im); return <div key={`${im}${li}`} title={has.map((h) => h.title).join(', ')} className={`grid h-[46px] place-items-center rounded text-[11px] font-semibold ${cellColor(s)}`}>{s}{has.length ? ' · RK' : ''}</div> })])}
            <div />{[1, 2, 3, 4, 5].map((n) => <div key={n} className="text-center text-[10.5px] text-ink-500">{n}</div>)}
          </div>
          <div className="mt-1 text-center text-[11px] text-ink-500">Khả năng xảy ra →</div>
          <div className="mt-3 flex gap-2"><Pill tone="green">Thấp</Pill><Pill tone="amber">Trung bình</Pill><Pill tone="red">Nghiêm trọng</Pill></div>
        </Card>
        <Card title="Risk register" pad={false}>
          <Table footer={false} rows={risks} cols={[{ key: 'title', label: 'Rủi ro', render: (r) => `${r.code} · ${r.title}` }, { key: 'o', label: 'Owner', render: (r) => deptName(r.department_id) }, { key: 'i', label: 'Ban đầu', render: (r) => r.likelihood * r.impact_score, sort: (r) => r.likelihood * r.impact_score }, { key: 'r', label: 'Còn lại', render: (r) => r.residual_likelihood * r.residual_impact }, { key: 'a', label: '', render: (r) => check('risk', 'update', r).ok && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { const l = Number(prompt('Residual likelihood (1–5):', r.residual_likelihood)); const i = Number(prompt('Residual impact (1–5):', r.residual_impact)); if (!(l >= 1 && l <= 5 && i >= 1 && i <= 5)) throw new ApiError(422, 'VALIDATION', 'Điểm 1–5.'); insert('risk_assessments', { risk_id: r.id, before: [r.residual_likelihood, r.residual_impact], after: [l, i], rubric_version: r.rubric_version, by: me().id }); r.residual_likelihood = l; r.residual_impact = i; r.version++; persist() }, 'Đã đánh giá lại residual')}>Đánh giá lại</button> }]} />
          <div className="px-[18px] pb-[18px]"><InfoBanner>Risk, cảnh báo và sự cố là các đối tượng độc lập. Rubric RUB-5x5-v1; inherent và residual tách biệt.</InfoBanner></div>
        </Card>
      </Grid></div>
      <Card title="Hành động giảm thiểu" pad={false}><Table rows={mit} cols={[{ key: 'r', label: 'Rủi ro', render: (m) => find('risk_register', m.risk_id)?.code }, { key: 'title', label: 'Hành động' }, { key: 'o', label: 'Owner', render: (m) => deptName(find('users', m.owner_id)?.department_id) }, { key: 'd', label: 'Hạn', render: (m) => dt(m.due_at).slice(0, 5) }, { key: 's', label: 'Trạng thái', render: (m) => (m.status === 'in_progress' ? <Pill tone="blue">Đang xử lý</Pill> : m.status === 'planned' ? <Pill tone="amber">Chờ xác nhận</Pill> : <StatusBadge s={m.status} />) }]} /></Card>
      <Modal open={!!f} onClose={() => setF(null)} title="Đăng ký rủi ro" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!f.title || !f.owner_id || !f.department_id) throw new ApiError(422, 'VALIDATION', 'Cần tên, owner, đơn vị.'); insert('risk_register', { ...f, code: 'RK-' + String(T('risk_register').length + 1).padStart(2, '0'), rubric_version: 'RUB-5x5-v1', status: 'open', review_date: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), likelihood: +f.likelihood, impact_score: +f.impact_score, residual_likelihood: +f.residual_likelihood, residual_impact: +f.residual_impact }); persist(); setF(null) }, 'Đã đăng ký rủi ro')}>Lưu</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Rủi ro *"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><Field label="Nguyên nhân"><input className="input" value={f.cause ?? ''} onChange={(e) => setF({ ...f, cause: e.target.value })} /></Field><Field label="Ảnh hưởng"><input className="input" value={f.impact ?? ''} onChange={(e) => setF({ ...f, impact: e.target.value })} /></Field><Field label="Nhóm"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Đơn vị *"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field><Field label="Owner *"><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} /></Field><Field label="Kiểm soát"><input className="input" value={f.controls ?? ''} onChange={(e) => setF({ ...f, controls: e.target.value })} /></Field>{(['likelihood', 'impact_score', 'residual_likelihood', 'residual_impact'] as const).map((k) => <Field key={k} label={{ likelihood: 'Xác suất (inherent)', impact_score: 'Ảnh hưởng (inherent)', residual_likelihood: 'Xác suất (residual)', residual_impact: 'Ảnh hưởng (residual)' }[k]}><input className="input" type="number" min={1} max={5} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-11-03 ----------------
export function AlertDetail() {
  useDB()
  const { id } = useParams()
  const a = find('alerts', id)
  const [mit, setMit] = useState<any>(null)
  const [confirm, setConfirm] = useState(false)
  const [note, setNote] = useState('')
  const [result, setResult] = useState('')
  if (!a) return <Forbidden reason="Không tìm thấy cảnh báo." />
  if (!check('risk', 'read', a).ok) return <Forbidden />
  const rule = find('alert_rules', a.rule_id)
  const canEdit = check('risk', 'update', a).ok
  const acts = availableActions('alert', a)
  const next = acts.find((x) => ['ack', 'investigate', 'resolve'].includes(x.code))
  const close = acts.find((x) => x.code === 'close') ?? acts.find((x) => x.code === 'resolve')
  const reopen = acts.find((x) => x.code === 'reopen')
  const thr = typeof a.threshold === 'number' && a.threshold > 1e6 ? a.threshold / 1e9 : a.threshold ?? 70
  const v = typeof a.value === 'number' ? (a.value > 1e6 ? a.value / 1e9 : a.value) : 64
  const trend = [1.56, 1.42, 1.28, 1.09, 1].map((f2, i) => ({ t: `T${i + 2}`, v: +(v * f2).toFixed(1), thr }))
  const tl = [{ title: `${dt(a.opened_at).slice(0, 5)} · Cảnh báo mở`, sub: `Rule ${rule?.code ?? ''} kích hoạt` }, ...(a.ack_at ? [{ title: `${dt(a.ack_at).slice(0, 5)} · Xác nhận`, sub: userName(a.owner_id) }] : []), ...(a.escalations ?? []).map((e: any) => ({ title: `${dt(e.at).slice(0, 5)} · Chuyển cấp ${e.level}`, sub: `${userName(e.to)} · ${e.reason}` })), ...(['resolved', 'closed'].includes(a.status) ? [{ title: 'Đã xử lý', sub: a.evidence ?? '' }] : [{ title: 'Chờ giải quyết', sub: 'Cần bằng chứng', done: false }])]
  return (
    <div>
      <PageHeader ui="UI-11-03" title="Chi tiết cảnh báo và khắc phục" subtitle={`${a.code} · ${a.title}`} actions={<button className="btn-primary" disabled={!next || !!next.disabledReason} title={next?.disabledReason ?? ''} onClick={() => setConfirm(true)}>Xác nhận xử lý</button>} />
      <Grid>
        <Col>
          <Card title={`Chi tiết cảnh báo ${a.code}`}>
            <div className="grid grid-cols-2 gap-4"><Kv label="Mức độ"><SevBadge s={a.severity} /></Kv><Kv label="Owner">{deptName(a.department_id)} · {userName(a.owner_id)}</Kv><Kv label="Nguồn">{rule?.source ?? '—'}</Kv><Kv label="Kích hoạt">{dt(a.opened_at)}</Kv></div>
            <div className="kicker mb-2 mt-5">Bằng chứng và diễn biến</div>
            <div className="h-[200px]"><ResponsiveContainer><ComposedChart data={trend} margin={{ left: -16, right: 10, top: 10 }}><CartesianGrid vertical={false} stroke="#e8ece8" /><XAxis dataKey="t" fontSize={11} tickLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} /><Tooltip /><Area dataKey="v" name="Giá trị (chỉ số minh họa)" stroke="#388053" strokeWidth={2} fill="#e8f2ea" dot={{ r: 3, fill: '#388053' }} /><Line dataKey="thr" name="Ngưỡng / kế hoạch" stroke="#d8a54e" strokeDasharray="4 4" dot={false} /></ComposedChart></ResponsiveContainer></div>
            <div className="mt-3"><InfoBanner tone={a.severity === 'critical' ? 'danger' : 'warn'}>{a.title}. Cần xác minh dữ liệu trước khi điều phối.</InfoBanner></div>
            {canEdit && <div className="flex flex-wrap gap-2"><button className="btn-ghost h-8" onClick={() => run(() => { const n = prompt('Mã người dùng mới (vd: purchase, wh, qa):'); const u = T('users').find((x) => x.code === n && x.status === 'active'); if (!u) throw new ApiError(422, 'VALIDATION', 'Không tìm thấy người dùng.'); audit('alert.assign', 'alerts', a.id, { owner_id: a.owner_id }, { owner_id: u.id }); a.owner_id = u.id; a.department_id = u.department_id; a.version++; emit('risk.assigned', 'alert', a.id, { title: `Bạn được giao cảnh báo ${a.code}`, link: `/risks/alerts/${a.id}`, recipients: [u.id], severity: a.severity }); persist() }, 'Đã phân công lại')}>Đổi owner</button>{['acknowledged', 'investigating'].includes(a.status) && <button className="btn-ghost h-8" onClick={() => run(() => { const r = prompt('Lý do tạm dừng SLA:'); if (!r) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do pause.'); a.paused = { at: nowIso(), reason: r }; persist() }, 'Đã pause SLA có lý do')}>Pause SLA</button>}</div>}
          </Card>
          <Card title="Hành động khắc phục" pad={false} actions={canEdit && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => setMit({})}><Plus size={12} />Thêm</button>}>
            <Table footer={false} rows={[...T('mitigations').filter((m) => m.alert_id === a.id || (a.risk_id && m.risk_id === a.risk_id)), ...T('tasks').filter((t) => t.source?.id === a.id)]} empty="Chưa có hành động." cols={[{ key: 'title', label: 'Hành động', render: (m) => (m.code ? `${m.code} · ${m.title}` : m.title) }, { key: 'o', label: 'Owner', render: (m) => deptName(find('users', m.owner_id)?.department_id) }, { key: 'd', label: 'Hạn', render: (m) => dt(m.due_at).slice(0, 5) }, { key: 's', label: 'Trạng thái', render: (m) => (m.status === 'in_progress' ? <Pill tone="blue">Đang thực hiện</Pill> : m.status === 'planned' ? <Pill tone="amber">Chờ xác nhận</Pill> : <StatusBadge s={m.status} />) }]} />
          </Card>
        </Col>
        <Col>
          <Card title="Lịch sử xử lý"><Timeline items={tl} /></Card>
          <Card title="Đóng cảnh báo">
            <Field label="Kết quả xử lý"><textarea className="input" value={result} placeholder={a.evidence ?? 'Chưa có xác nhận xử lý'} onChange={(e) => setResult(e.target.value)} /></Field>
            <div className="mt-3 flex gap-2">
              <button className="btn-ghost" disabled={!close || !!close.disabledReason && !(close.code === 'resolve' && result)} onClick={() => run(() => { if (result) { a.evidence = result; a.version++; persist() } const act = availableActions('alert', a).find((x) => x.code === 'close') ?? availableActions('alert', a).find((x) => x.code === 'resolve'); if (!act) throw new ApiError(409, 'INVALID_STATE', 'Cảnh báo chưa ở trạng thái có thể đóng.'); transition('alert', a.id, act.code, { expected_version: find('alerts', a.id)!.version }) }, 'Đã cập nhật trạng thái cảnh báo')}>Đóng cảnh báo</button>
              <button className="btn-ghost" disabled={!reopen} onClick={() => run(() => { const r = prompt('Lý do mở lại:'); if (!r) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do.'); transition('alert', a.id, 'reopen', { expected_version: a.version, reason: r }) }, 'Đã mở lại')}>Mở lại</button>
            </div>
            {a.severity === 'critical' && <p className="mt-2 text-[10.5px] text-ink-500">Cảnh báo nghiêm trọng bắt buộc có bằng chứng trước khi đóng.</p>}
          </Card>
        </Col>
      </Grid>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Xác nhận thao tác" sub="Vui lòng xác minh thông tin, phạm vi thẩm quyền và ảnh hưởng trước khi thực hiện." footer={<><button className="btn-ghost" onClick={() => setConfirm(false)}>Hủy</button><button className="btn-primary" onClick={() => { const ok = run(() => { if (note && next?.code === 'resolve') { a.evidence = note; a.version++; persist() } return transition('alert', a.id, next!.code, { expected_version: find('alerts', a.id)!.version, reason: note || undefined }) }, `${next?.label}: thành công`); if (ok) { setConfirm(false); setNote('') } }}>Xác nhận</button></>}>
        <Field label={`Ghi chú (${next?.label ?? ''})`}><textarea className="input" placeholder="Nhập lý do / xác nhận" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </Modal>
      <Modal open={!!mit} onClose={() => setMit(null)} title="Hành động khắc phục" footer={<><button className="btn-ghost" onClick={() => setMit(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!mit.title || !mit.owner_id || !mit.due_at) throw new ApiError(422, 'VALIDATION', 'Cần nội dung, owner, hạn.'); insert('mitigations', { ...mit, alert_id: a.id, risk_id: a.risk_id, due_at: new Date(mit.due_at).toISOString(), status: 'planned', evidence: null }); persist(); setMit(null) }, 'Đã thêm hành động')}>Lưu</button></>}>
        {mit && <div className="space-y-3"><Field label="Hành động *"><input className="input" value={mit.title ?? ''} onChange={(e) => setMit({ ...mit, title: e.target.value })} /></Field><Field label="Owner *"><UserSelect value={mit.owner_id} onChange={(v) => setMit({ ...mit, owner_id: v })} /></Field><Field label="Hạn *"><input className="input" type="date" value={mit.due_at ?? ''} onChange={(e) => setMit({ ...mit, due_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-11-04 ----------------
export function AlertRules() {
  useDB()
  const rules = T('alert_rules')
  const [selId, setSelId] = useState(rules[0]?.id)
  const rule = find('alert_rules', selId) ?? rules[0]
  const [sim, setSim] = useState<any>({ entity: 'NL-TINH-DAU-BUOI', value: 6, quality: 'valid' })
  const [log, setLog] = useState<{ at: string; msg: string; result: string }[]>([])
  const [ai, setAi] = useState<any>(null)
  const canConfig = rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  if (!rule) return <Forbidden reason="Chưa có quy tắc." />
  const simulate = (o: any = {}) => { const p = { ...sim, ...o }; const r = find('alert_rules', p.rule_id ?? rule.id)!; const res = evaluateRule(r, { entity: p.entity, value: p.quality === 'missing' ? null : Number(p.value), quality: p.quality }); setLog((l) => [{ at: new Date().toLocaleTimeString('vi-VN'), msg: `[${r.code}] ${res.msg}`, result: res.result }, ...l].slice(0, 10)) }
  const upd = (patch: any) => { if (!canConfig) return; Object.assign(rule, patch); persist() }
  return (
    <div>
      <PageHeader ui="UI-11-04" title="Thiết kế quy tắc cảnh báo" subtitle="Thiết lập chỉ số cảnh báo sớm và chuyển cấp" actions={<button className="btn-primary" disabled={!canConfig} onClick={() => run(() => { if (rule.enabled && rule.threshold == null) throw new ApiError(422, 'PENDING_CONFIG', 'Thiếu ngưỡng được duyệt.'); rule.rule_version++; rule.version++; audit('alert_rule.save', 'alert_rules', rule.id, null, { version: rule.rule_version }); persist() }, 'Đã lưu quy tắc (version mới)')}>Lưu quy tắc</button>} />
      <Grid>
        <Col>
          <Card title={`Quy tắc ${rule.name.toLowerCase()}`} actions={<select className="input h-8 w-56 text-[11.5px]" value={rule.id} onChange={(e) => setSelId(e.target.value)}>{rules.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}</select>}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Tên quy tắc *"><input className="input" value={rule.name} readOnly={!canConfig} onChange={(e) => upd({ name: e.target.value })} /></Field>
              <Field label="Mã metric"><input className="input" readOnly value={rule.metric_code.toUpperCase()} /></Field>
              <Field label="Điều kiện"><select className="input" value={rule.operator} disabled={!canConfig} onChange={(e) => upd({ operator: e.target.value })}><option value="<">Nhỏ hơn ngưỡng</option><option value=">">Lớn hơn ngưỡng</option><option value="=">Bằng</option></select></Field>
              <Field label="Ngưỡng"><input className="input" value={rule.threshold ?? ''} placeholder="Cần cấu hình" readOnly={!canConfig} onChange={(e) => upd({ threshold: e.target.value === '' ? null : Number(e.target.value), pending_config: e.target.value === '' })} /></Field>
              <Field label="Đơn vị"><input className="input" readOnly value={rule.unit} /></Field>
              <Field label="Tần suất"><input className="input" readOnly value={rule.window} /></Field>
              <Field label="Severity"><select className="input" value={rule.severity} disabled={!canConfig} onChange={(e) => upd({ severity: e.target.value })}><option value="info">Thông tin</option><option value="warning">Cảnh báo</option><option value="high">Cao</option><option value="critical">Nghiêm trọng</option></select></Field>
              <Field label="Phạm vi"><input className="input" readOnly value={rule.scope} /></Field>
            </div>
            <div className="mt-3"><Field label="Điều kiện dữ liệu"><textarea className="input" readOnly value={`Chỉ chạy khi dữ liệu valid (freshness ${rule.freshness_required}); missing / stale tạo cảnh báo chất lượng dữ liệu.`} /></Field></div>
            <div className="kicker mb-2 mt-4">Chống gửi trùng</div>
            <div className="grid grid-cols-2 gap-3"><Field label="Dedupe key"><input className="input" readOnly value="Rule + entity + window" /></Field><Field label="Cửa sổ"><input className="input" readOnly value="24 giờ" /></Field></div>
            <div className="mt-3 flex items-center gap-3"><span className="text-[12px]">Bật quy tắc</span><Toggle on={!!rule.enabled} disabled={!canConfig} onChange={(v) => run(() => { if (v && rule.threshold == null) throw new ApiError(422, 'PENDING_CONFIG', 'Chưa có ngưỡng được duyệt — không thể bật.'); rule.enabled = v; rule.rule_version++; audit('alert_rule.toggle', 'alert_rules', rule.id, null, { enabled: v }); persist() }, 'Đã cập nhật quy tắc')} /><span className="text-[11px] text-ink-500">v{rule.rule_version}</span></div>
          </Card>
          <Card title="Danh sách quy tắc" pad={false}><Table footer={false} rows={rules} onRow={(r) => setSelId(r.id)} cols={[{ key: 'code', label: 'Mã' }, { key: 'name', label: 'Tên' }, { key: 'sev', label: 'Mức', render: (r) => <SevBadge s={r.severity} /> }, { key: 'e', label: 'Trạng thái', render: (r) => (r.enabled ? <Pill tone="green">Đang bật</Pill> : r.pending_config ? <Pill tone="amber">Chờ cấu hình</Pill> : <Pill tone="gray">Tắt</Pill>) }]} /></Card>
        </Col>
        <Col>
          <Card title="Cơ chế escalation">
            <Timeline items={[{ title: 'Cấp 1', sub: `${rule.recipients.map((x: string) => deptName(find('users', x)?.department_id)).join(', ') || 'Owner KR'} · xác nhận trong ${rule.ack_sla_h}h` }, { title: 'Cấp 2', sub: 'Trưởng phòng · SLA' }, { title: 'Cấp 3', sub: `${userName(rule.escalate_to)} · quá hạn ${rule.resolve_sla_h}h` }, { title: 'Cấp 4', sub: 'CEO · nếu vượt quyền' }]} />
            {rule.threshold == null && <div className="mt-3"><InfoBanner tone="warn">Ngưỡng chưa được duyệt. Quy tắc hiện tắt.</InfoBanner></div>}
          </Card>
          <Card title="Kết quả thử nghiệm">
            <div className="grid grid-cols-3 gap-2"><Field label="Entity"><input className="input h-8" value={sim.entity} onChange={(e) => setSim({ ...sim, entity: e.target.value })} /></Field><Field label="Giá trị"><input className="input h-8" type="number" value={sim.value} onChange={(e) => setSim({ ...sim, value: e.target.value })} /></Field><Field label="Nguồn"><select className="input h-8" value={sim.quality} onChange={(e) => setSim({ ...sim, quality: e.target.value })}><option value="valid">Hợp lệ</option><option value="stale">Stale</option><option value="missing">Thiếu</option></select></Field></div>
            <div className="mt-3 flex flex-wrap gap-2"><button className="btn-primary h-8" onClick={() => simulate()}>Kiểm thử mẫu</button><button className="btn-ghost h-8" onClick={() => { simulate(); setTimeout(() => simulate(), 30) }}>2 event giống nhau</button><button className="btn-ghost h-8" onClick={() => simulate({ quality: 'stale' })}>Nguồn stale</button></div>
            <div className="mt-3 grid grid-cols-2 gap-3"><Kv label="Payload">Giả lập</Kv><Kv label="Điều kiện">{log[0] ? log[0].result : 'Chưa chạy'}</Kv></div>
            <ul className="mt-3 space-y-1 font-mono text-[10.5px]">{log.map((l, i) => <li key={i} className={l.result === 'created' ? 'text-errc-fg' : l.result === 'duplicate' ? 'text-infoc-fg' : l.result === 'data_quality' ? 'text-warnc-fg' : 'text-ink-500'}>{l.at} · {l.result.toUpperCase()} · {l.msg}</li>)}</ul>
          </Card>
          <Card title="AI dự báo rủi ro (mô phỏng)" actions={<button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => { const cf = T('cash_forecasts'); const min = cf.reduce((m, c) => (c.closing < m.closing ? c : m), cf[0]); setAi({ title: `Khả năng tiền ${min.week_label} xuống dưới ngưỡng`, confidence: 0.68 }) }}><Sparkles size={12} />Chạy</button>}>
            {ai ? <><p className="text-[12.5px]"><b>{ai.title}</b> · độ tin cậy {(ai.confidence * 100).toFixed(0)}% · model risk-heuristic-demo-v0.1</p><p className="mt-1 text-[11px] text-warnc-fg">Đề xuất, không khẳng định chắc chắn — người phụ trách quyết định tạo alert.</p><button className="btn-ghost mt-2 h-8" onClick={() => { insert('alerts', { code: 'CB-' + String(T('alerts').length + 1).padStart(3, '0'), title: `[Đề xuất AI] ${ai.title}`, severity: 'warning', status: 'open', owner_id: T('users').find((u) => u.code === 'fin')!.id, department_id: T('departments').find((d) => d.code === 'KT')!.id, dedupe_key: 'AI:' + ai.title, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 864e5).toISOString(), resolve_due_at: new Date(Date.now() + 3 * 864e5).toISOString(), escalations: [], data_quality: 'valid', category: 'finance', ai_suggested: true }); persist(); setAi(null); toast('ok', 'Đã tạo alert từ đề xuất (người xác nhận)') }}>Xác nhận tạo alert</button></> : <p className="text-[12px] text-ink-500">Chưa chạy.</p>}
          </Card>
        </Col>
      </Grid>
    </div>
  )
}
