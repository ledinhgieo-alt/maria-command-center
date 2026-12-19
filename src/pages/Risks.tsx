import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Sparkles, FlaskConical } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, raw, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { ago, dt, fmtValue, riskColor, SEV_LABEL } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, SevBadge, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const CAT: Record<string, string> = { finance: 'Tài chính', operations: 'Vận hành', quality: 'Chất lượng', people: 'Nhân sự', it: 'IT' }

/** Đánh giá rule — chỉ dữ liệu hợp lệ; dedupe theo rule/entity/window; missing/stale → data-quality alert riêng */
export function evaluateRule(rule: Rec, payload: { entity: string; value: number | null; quality: 'valid' | 'stale' | 'missing'; window?: string }) {
  if (!rule.enabled) return { result: 'disabled', msg: rule.pending_config ? 'Rule chờ cấu hình ngưỡng — đang tắt, không đánh giá.' : 'Rule đang tắt.' }
  const window = payload.window ?? new Date().toISOString().slice(0, 10)
  if (payload.quality !== 'valid' || payload.value === null) {
    const key = `DQ:${rule.code}:${payload.entity}:${window}`
    if (T('alerts').some((a) => a.dedupe_key === key)) return { result: 'duplicate', msg: 'Data-quality alert đã tồn tại (dedupe).' }
    const a = insert('alerts', { code: 'AL-' + Math.floor(Math.random() * 9000 + 1000), rule_id: rule.id, title: `Dữ liệu ${payload.quality === 'stale' ? 'stale' : 'thiếu'} cho rule ${rule.code} (${payload.entity}) — KHÔNG đánh giá ngưỡng`, severity: 'warning', status: 'open', owner_id: T('users').find((u) => u.code === 'dx')!.id, department_id: T('departments').find((d) => d.code === 'CDS')!.id, dedupe_key: key, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 4 * 3600e3).toISOString(), resolve_due_at: new Date(Date.now() + 24 * 3600e3).toISOString(), escalations: [], data_quality: 'data_quality', category: 'it' })
    emit('risk.triggered', 'alert', a.id, { title: a.title, link: `/risks/alerts/${a.id}`, recipients: [a.owner_id], severity: 'warning' })
    persist()
    return { result: 'data_quality', msg: 'Nguồn không hợp lệ → tạo cảnh báo chất lượng dữ liệu, không kích hoạt rule bằng giá trị stale.' }
  }
  if (rule.threshold === null || rule.threshold === undefined) return { result: 'disabled', msg: 'Thiếu ngưỡng — chờ cấu hình.' }
  const hit = rule.operator === '<' ? payload.value < rule.threshold : rule.operator === '>' ? payload.value > rule.threshold : payload.value === rule.threshold
  if (!hit) return { result: 'below', msg: `Giá trị ${fmtValue(payload.value, rule.unit === 'VND' ? 'VND' : undefined)} không vượt ngưỡng ${rule.operator} ${fmtValue(rule.threshold, rule.unit === 'VND' ? 'VND' : undefined)} — không tạo cảnh báo.` }
  const key = `${rule.code}:${payload.entity}:${window}`
  const existing = T('alerts').find((a) => a.dedupe_key === key && !['closed'].includes(a.status))
  if (existing) { raw('rule_events').push({ id: crypto.randomUUID(), rule_id: rule.id, key, at: nowIso(), deduped: true }); persist(); return { result: 'duplicate', msg: `Event trùng → gộp vào cảnh báo ${existing.code} (dedupe theo rule/entity/window).` } }
  const owner = rule.recipients[0] ?? T('users').find((u) => u.code === 'coo')!.id
  const a = insert('alerts', { code: 'AL-' + Math.floor(Math.random() * 9000 + 1000), rule_id: rule.id, title: `${rule.name}: ${payload.entity} = ${payload.value} ${rule.unit}`, severity: rule.severity, status: 'open', owner_id: owner, department_id: find('users', owner)?.department_id, dedupe_key: key, value: payload.value, threshold: rule.threshold, opened_at: nowIso(), ack_due_at: new Date(Date.now() + rule.ack_sla_h * 3600e3).toISOString(), resolve_due_at: new Date(Date.now() + rule.resolve_sla_h * 3600e3).toISOString(), escalations: [], data_quality: 'valid', category: find('risk_register', rule.risk_id)?.category ?? 'operations', risk_id: rule.risk_id })
  emit('risk.triggered', 'alert', a.id, { title: `${rule.severity === 'critical' ? 'CRITICAL: ' : ''}${a.title}`, link: `/risks/alerts/${a.id}`, recipients: rule.severity === 'critical' ? [...rule.recipients, rule.escalate_to] : rule.recipients, severity: rule.severity })
  persist()
  return { result: 'created', msg: `Đã tạo cảnh báo ${a.code} (${SEV_LABEL[rule.severity]}).`, id: a.id }
}

// ---------------- UI-11-01 ----------------
export function AlertCenter() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState({ sev: '', status: 'open', cat: '' })
  const rows = scoped('risk', T('alerts')).filter((a) => (!f.sev || a.severity === f.sev) && (!f.cat || a.category === f.cat) && (f.status === '' || (f.status === 'open' ? !['closed', 'resolved'].includes(a.status) : a.status === f.status)))
    .sort((a, b) => ['critical', 'high', 'warning', 'info'].indexOf(a.severity) - ['critical', 'high', 'warning', 'info'].indexOf(b.severity))
  const escalateOverdue = () => run(() => {
    let n = 0
    T('alerts').filter((a) => !['resolved', 'closed'].includes(a.status)).forEach((a) => {
      const rule = find('alert_rules', a.rule_id)
      const ackLate = !a.ack_at && Date.parse(a.ack_due_at) < Date.now()
      const resLate = Date.parse(a.resolve_due_at) < Date.now()
      if (!ackLate && !resLate) return
      const level = (a.escalations?.length ?? 0) + 1
      if (level > 2) return
      const to = level === 1 ? (rule?.escalate_to ?? T('users').find((u) => u.code === 'coo')!.id) : T('users').find((u) => u.code === 'ceo')!.id
      a.escalations = [...(a.escalations ?? []), { level, to, at: nowIso(), reason: ackLate ? 'Quá SLA tiếp nhận' : 'Quá SLA xử lý' }]
      emit('risk.escalated', 'alert', a.id, { title: `Chuyển cấp ${level}: ${a.title}`, link: `/risks/alerts/${a.id}`, recipients: a.severity === 'critical' ? [to, rule?.escalate_to] : [to], severity: a.severity, dedupe_key: `esc:${a.id}:${level}` })
      n++
    })
    persist(); toast('info', `Đã chuyển cấp ${n} cảnh báo quá SLA (mỗi cấp ghi log).`)
  })
  return (
    <div>
      <PageHeader ui="UI-11-01" title="Trung tâm cảnh báo" subtitle="Risk register là nguy cơ; alert là tín hiệu; incident là việc đã xảy ra. Alert critical không bị tắt bởi điểm tổng hợp." actions={<><button className="btn-ghost" onClick={escalateOverdue}>Chạy chuyển cấp SLA</button><Link className="btn-ghost" to="/risks/rules">Quy tắc</Link></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(['critical', 'high', 'warning', 'info'] as const).map((s) => <button key={s} onClick={() => setF({ ...f, sev: f.sev === s ? '' : s })} className={`card p-3 text-left ${f.sev === s ? 'ring-2 ring-brand-300' : ''}`}><SevBadge s={s} /><div className="mt-1 text-2xl font-semibold">{scoped('risk', T('alerts')).filter((a) => a.severity === s && !['closed', 'resolved'].includes(a.status)).length}</div></button>)}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <select className="input w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="open">Đang mở</option><option value="">Tất cả</option><option value="resolved">Đã xử lý</option><option value="closed">Đã đóng</option></select>
        <select className="input w-auto" value={f.cat} onChange={(e) => setF({ ...f, cat: e.target.value })}><option value="">Mọi nhóm</option>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      <Card pad={false}>
        <Table rows={rows} onRow={(a) => nav(`/risks/alerts/${a.id}`)} cols={[
          { key: 'severity', label: 'Mức', render: (a) => <SevBadge s={a.severity} /> },
          { key: 'title', label: 'Cảnh báo', render: (a) => <>{a.title}{a.data_quality === 'data_quality' && <Badge className="ml-1 bg-amber-50 text-amber-800 ring-amber-200">Chất lượng dữ liệu</Badge>}</> },
          { key: 'owner', label: 'Owner', render: (a) => userName(a.owner_id) },
          { key: 'ack', label: 'SLA tiếp nhận', render: (a) => (a.ack_at ? '✓' : <span className={Date.parse(a.ack_due_at) < Date.now() ? 'text-red-600' : ''}>{ago(a.ack_due_at)}</span>) },
          { key: 'res', label: 'SLA xử lý', render: (a) => <span className={Date.parse(a.resolve_due_at) < Date.now() && !['resolved', 'closed'].includes(a.status) ? 'text-red-600' : ''}>{dt(a.resolve_due_at)}</span> },
          { key: 'esc', label: 'Chuyển cấp', render: (a) => a.escalations?.length ? `Cấp ${a.escalations.length}` : '—' },
          { key: 'status', label: 'TT', render: (a) => <StatusBadge s={a.status} /> },
        ]} />
      </Card>
    </div>
  )
}

// ---------------- UI-11-02 ----------------
export function RiskRegister() {
  useDB()
  const [mode, setMode] = useState<'inherent' | 'residual'>('inherent')
  const [f, setF] = useState<any>(null)
  const [sel, setSel] = useState<Rec | null>(null)
  const risks = scoped('risk', T('risk_register'))
  const L = (r: Rec) => (mode === 'inherent' ? r.likelihood : r.residual_likelihood)
  const I = (r: Rec) => (mode === 'inherent' ? r.impact_score : r.residual_impact)
  return (
    <div>
      <PageHeader ui="UI-11-02" title="Sổ rủi ro và ma trận" subtitle="Điểm 1–5 × 1–5 theo rubric RUB-5x5-v1; inherent và residual tách biệt." actions={<button className="btn-primary" onClick={() => setF({ category: 'operations', likelihood: 3, impact_score: 3, residual_likelihood: 2, residual_impact: 2 })}>Thêm rủi ro</button>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card title="Ma trận rủi ro (CC11.03)" className="xl:col-span-2" actions={<select className="input w-auto py-1 text-xs" value={mode} onChange={(e) => setMode(e.target.value as any)}><option value="inherent">Inherent</option><option value="residual">Residual</option></select>}>
          <div className="flex">
            <div className="flex w-6 items-center justify-center"><span className="-rotate-90 whitespace-nowrap text-[10px] text-ink-500">Xác suất →</span></div>
            <div className="grid flex-1 grid-cols-5 gap-1">
              {[5, 4, 3, 2, 1].flatMap((l) => [1, 2, 3, 4, 5].map((i) => {
                const here = risks.filter((r) => L(r) === l && I(r) === i)
                return <div key={`${l}${i}`} className={`flex aspect-square flex-wrap items-center justify-center gap-0.5 rounded ${riskColor(l * i)} p-0.5 text-[10px] font-semibold text-ink-900/80`} title={`L${l} × I${i} = ${l * i}`}>{here.map((r) => <button key={r.id} onClick={() => setSel(r)} className="rounded bg-white/80 px-1">{r.code.slice(-2)}</button>)}</div>
              }))}
            </div>
          </div>
          <div className="ml-6 mt-1 text-center text-[10px] text-ink-500">Ảnh hưởng →</div>
        </Card>
        <Card title="Danh mục rủi ro (CC11.01, CC11.02)" className="xl:col-span-3" pad={false}>
          <Table rows={risks} onRow={setSel} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Rủi ro' }, { key: 'category', label: 'Nhóm', render: (r) => CAT[r.category] }, { key: 'owner', label: 'Owner', render: (r) => userName(r.owner_id) }, { key: 'inh', label: 'Inherent', render: (r) => r.likelihood * r.impact_score, sort: (r) => r.likelihood * r.impact_score }, { key: 'res', label: 'Residual', render: (r) => r.residual_likelihood * r.residual_impact }, { key: 'review', label: 'Review', render: (r) => r.review_date }]} />
        </Card>
      </div>
      {sel && (
        <Card className="mt-4" title={`${sel.code} · ${sel.title}`} actions={<button className="btn-ghost" onClick={() => setSel(null)}>Đóng</button>}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <KV items={[['Nhóm', CAT[sel.category]], ['Đơn vị', deptName(sel.department_id)], ['Owner', userName(sel.owner_id)], ['Kiểm soát hiện có', sel.controls], ['Inherent', `L${sel.likelihood} × I${sel.impact_score} = ${sel.likelihood * sel.impact_score}`], ['Residual', `L${sel.residual_likelihood} × I${sel.residual_impact} = ${sel.residual_likelihood * sel.residual_impact}`], ['Rubric', sel.rubric_version], ['Ngày review', sel.review_date]]} />
            <div>
              <div className="mb-1 text-xs font-semibold text-ink-500">Biện pháp giảm thiểu (CC11.10)</div>
              {T('mitigations').filter((m) => m.risk_id === sel.id).map((m) => <div key={m.id} className="mb-1 flex justify-between rounded border border-ink-100 px-2 py-1 text-sm"><span>{m.title} <span className="text-xs text-ink-400">({userName(m.owner_id)}, {dt(m.due_at)})</span></span><StatusBadge s={m.status} /></div>)}
              <div className="mt-1 text-xs font-semibold text-ink-500">Cảnh báo liên quan</div>
              {T('alerts').filter((a) => a.risk_id === sel.id || find('alert_rules', a.rule_id)?.risk_id === sel.id).map((a) => <Link key={a.id} className="link block text-sm" to={`/risks/alerts/${a.id}`}>{a.code} {a.title}</Link>)}
              {check('risk', 'update', sel).ok && <button className="btn-ghost mt-2" onClick={() => run(() => { const l = Number(prompt('Residual likelihood (1–5):', sel.residual_likelihood)); const i = Number(prompt('Residual impact (1–5):', sel.residual_impact)); if (!(l >= 1 && l <= 5 && i >= 1 && i <= 5)) throw new ApiError(422, 'VALIDATION', 'Điểm 1–5.'); insert('risk_assessments', { risk_id: sel.id, before: [sel.residual_likelihood, sel.residual_impact], after: [l, i], rubric_version: sel.rubric_version, by: me().id }); sel.residual_likelihood = l; sel.residual_impact = i; sel.version++; persist() }, 'Đã đánh giá lại residual (lưu lịch sử).')}>Đánh giá lại residual</button>}
            </div>
          </div>
        </Card>
      )}
      <Modal open={!!f} onClose={() => setF(null)} title="Thêm rủi ro" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!f.title || !f.owner_id || !f.department_id) throw new ApiError(422, 'VALIDATION', 'Cần tên, owner, đơn vị.'); insert('risk_register', { ...f, code: 'RSK-' + String(T('risk_register').length + 1).padStart(2, '0'), rubric_version: 'RUB-5x5-v1', status: 'open', review_date: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), likelihood: +f.likelihood, impact_score: +f.impact_score, residual_likelihood: +f.residual_likelihood, residual_impact: +f.residual_impact }); persist(); setF(null) }, 'Đã thêm.')}>Lưu</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Rủi ro"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><Field label="Nguyên nhân"><input className="input" value={f.cause ?? ''} onChange={(e) => setF({ ...f, cause: e.target.value })} /></Field><Field label="Ảnh hưởng"><input className="input" value={f.impact ?? ''} onChange={(e) => setF({ ...f, impact: e.target.value })} /></Field><Field label="Nhóm"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Đơn vị"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field><Field label="Owner"><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} /></Field><Field label="Kiểm soát"><input className="input" value={f.controls ?? ''} onChange={(e) => setF({ ...f, controls: e.target.value })} /></Field>{(['likelihood', 'impact_score', 'residual_likelihood', 'residual_impact'] as const).map((k) => <Field key={k} label={{ likelihood: 'Xác suất (inherent)', impact_score: 'Ảnh hưởng (inherent)', residual_likelihood: 'Xác suất (residual)', residual_impact: 'Ảnh hưởng (residual)' }[k]}><input className="input" type="number" min={1} max={5} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>}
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
  if (!a) return <Empty />
  if (!check('risk', 'read', a).ok) return <Forbidden />
  const rule = find('alert_rules', a.rule_id)
  const canEdit = check('risk', 'update', a).ok
  return (
    <div>
      <PageHeader ui="UI-11-03" title={a.title} subtitle={<>{a.code} · rule {rule?.code} v{rule?.rule_version} · mở {dt(a.opened_at)}</>} actions={<><SevBadge s={a.severity} /><StatusBadge s={a.status} /></>} />
      {a.severity === 'critical' && a.status !== 'closed' && <InfoBanner tone="danger">Cảnh báo NGHIÊM TRỌNG — đã gửi song song cấp có quyền; đóng bắt buộc có bằng chứng. Mức độ do rule quyết định, không đổi màu thủ công.</InfoBanner>}
      <Card className="mb-4" title="Xử lý (CC11.11)"><ActionBar entity="alert" rec={a} /></Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Thông tin" className="xl:col-span-2">
          <KV items={[['Owner chịu trách nhiệm (CC11.07)', <>{userName(a.owner_id)} {canEdit && <button className="link ml-1 text-xs" onClick={() => run(() => { const n = prompt('Mã người dùng mới (ví dụ: purchase, wh, qa):'); const u = T('users').find((x) => x.code === n && x.status === 'active'); if (!u) throw new ApiError(422, 'VALIDATION', 'Không tìm thấy người dùng.'); audit('alert.assign', 'alerts', a.id, { owner_id: a.owner_id }, { owner_id: u.id }); a.owner_id = u.id; a.version++; emit('risk.assigned', 'alert', a.id, { title: `Bạn được giao cảnh báo ${a.code}`, link: `/risks/alerts/${a.id}`, recipients: [u.id], severity: a.severity }); persist() }, 'Đã phân công — người nhận cần tiếp nhận.')}>Đổi</button>}</>], ['Đơn vị', deptName(a.department_id)], ['Giá trị / ngưỡng', a.value != null ? `${fmtValue(a.value, rule?.unit === 'VND' ? 'VND' : undefined)} ${rule?.operator ?? ''} ${fmtValue(a.threshold, rule?.unit === 'VND' ? 'VND' : undefined)}` : '—'], ['Dedupe key', <span className="font-mono text-xs">{a.dedupe_key}</span>], ['SLA tiếp nhận (CC11.08)', `${dt(a.ack_due_at)} ${a.ack_at ? `· tiếp nhận ${dt(a.ack_at)}` : ''}`], ['SLA xử lý', dt(a.resolve_due_at)], ['Bằng chứng xử lý', a.evidence ?? <span className="text-ink-400">Chưa có</span>], ['Chất lượng dữ liệu', a.data_quality]]} />
          {canEdit && !a.evidence && <button className="btn-ghost mt-3" onClick={() => run(() => { const e = prompt('Bằng chứng xử lý:'); if (!e) return; a.evidence = e; a.version++; persist() }, 'Đã ghi bằng chứng.')}>Thêm bằng chứng</button>}
          {canEdit && ['acknowledged', 'investigating'].includes(a.status) && <button className="btn-ghost ml-2 mt-3" onClick={() => run(() => { const r = prompt('Lý do tạm dừng SLA:'); if (!r) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do pause.'); a.paused = { at: nowIso(), reason: r }; persist() }, 'Đã pause SLA có lý do.')}>Pause SLA</button>}
        </Card>
        <Card title="Chuyển cấp (CC11.09)">
          {a.escalations?.length ? a.escalations.map((e: any, i: number) => <div key={i} className="mb-2 rounded border border-ink-100 p-2 text-sm">Cấp {e.level} → <b>{userName(e.to)}</b><div className="text-xs text-ink-500">{dt(e.at)} · {e.reason}</div></div>) : <p className="text-sm text-ink-400">Chưa chuyển cấp.</p>}
        </Card>
        <Card title="Giảm thiểu & khắc phục (CC11.10)" className="xl:col-span-3" actions={canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setMit({})}>+ Hành động</button>} pad={false}>
          <Table rows={T('mitigations').filter((m) => m.alert_id === a.id || (a.risk_id && m.risk_id === a.risk_id))} empty="Chưa có hành động." cols={[{ key: 'title', label: 'Hành động' }, { key: 'owner', label: 'Owner', render: (m) => userName(m.owner_id) }, { key: 'due', label: 'Hạn', render: (m) => dt(m.due_at) }, { key: 'evidence', label: 'Bằng chứng', render: (m) => m.evidence ?? '—' }, { key: 'status', label: 'TT', render: (m) => <StatusBadge s={m.status} /> }]} />
        </Card>
        <Card title="Lịch sử" className="xl:col-span-3"><History rec={a} /></Card>
      </div>
      <Modal open={!!mit} onClose={() => setMit(null)} title="Hành động giảm thiểu" footer={<><button className="btn-ghost" onClick={() => setMit(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!mit.title || !mit.owner_id || !mit.due_at) throw new ApiError(422, 'VALIDATION', 'Cần nội dung, owner, hạn.'); insert('mitigations', { ...mit, alert_id: a.id, risk_id: a.risk_id, due_at: new Date(mit.due_at).toISOString(), status: 'planned', evidence: null }); persist(); setMit(null) }, 'Đã thêm.')}>Lưu</button></>}>
        {mit && <div className="space-y-3"><Field label="Hành động"><input className="input" value={mit.title ?? ''} onChange={(e) => setMit({ ...mit, title: e.target.value })} /></Field><Field label="Owner"><UserSelect value={mit.owner_id} onChange={(v) => setMit({ ...mit, owner_id: v })} /></Field><Field label="Hạn"><input className="input" type="date" value={mit.due_at ?? ''} onChange={(e) => setMit({ ...mit, due_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-11-04 ----------------
export function AlertRules() {
  useDB()
  const rules = T('alert_rules')
  const [sim, setSim] = useState<any>({ rule_id: rules[0]?.id, entity: 'NL-TINH-DAU-BUOI', value: 6, quality: 'valid' })
  const [log, setLog] = useState<{ at: string; msg: string; result: string }[]>([])
  const [ai, setAi] = useState<any>(null)
  const canConfig = rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  const simulate = (override?: any) => {
    const p = { ...sim, ...override }
    const rule = find('alert_rules', p.rule_id)!
    const res = evaluateRule(rule, { entity: p.entity, value: p.quality === 'missing' ? null : Number(p.value), quality: p.quality })
    setLog((l) => [{ at: new Date().toLocaleTimeString('vi-VN'), msg: `[${rule.code}] ${res.msg}`, result: res.result }, ...l].slice(0, 12))
  }
  return (
    <div>
      <PageHeader ui="UI-11-04" title="Thiết kế quy tắc cảnh báo" subtitle="Metric, operator, ngưỡng, cửa sổ, tần suất, scope, severity, người nhận, SLA, dedupe, escalation, version. Thiếu ngưỡng → rule tắt và hiện 'chờ cấu hình'." />
      <Card title="Quy tắc (CC11.04, CC11.06)" pad={false}>
        <Table rows={rules} cols={[{ key: 'code', label: 'Mã' }, { key: 'name', label: 'Tên' }, { key: 'cond', label: 'Điều kiện', render: (r) => r.threshold == null ? <span className="text-amber-700">Chờ cấu hình ngưỡng</span> : `${r.metric_code} ${r.operator} ${fmtValue(r.threshold, r.unit === 'VND' ? 'VND' : undefined)} ${r.unit === 'VND' ? '' : r.unit} / ${r.window}` }, { key: 'severity', label: 'Mức', render: (r) => <SevBadge s={r.severity} /> }, { key: 'sla', label: 'SLA ack/xử lý', render: (r) => `${r.ack_sla_h}h / ${r.resolve_sla_h}h` }, { key: 'rcpt', label: 'Người nhận', render: (r) => r.recipients.map(userName).join(', ') || 'Owner KR' }, { key: 'v', label: 'Version', render: (r) => `v${r.rule_version}` }, { key: 'enabled', label: 'Bật', render: (r) => <label className="inline-flex items-center gap-1"><input type="checkbox" checked={r.enabled} disabled={!canConfig} onChange={(e) => run(() => { if (e.target.checked && r.threshold == null) throw new ApiError(422, 'PENDING_CONFIG', 'Chưa có ngưỡng được duyệt — không thể bật.'); r.enabled = e.target.checked; r.rule_version++; r.effective_from = new Date().toISOString().slice(0, 10); audit('alert_rule.toggle', 'alert_rules', r.id, null, { enabled: r.enabled }); persist() }, 'Đã cập nhật rule (version mới).')} /></label> }]} />
      </Card>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title={<span className="flex items-center gap-1"><FlaskConical size={15} />Mô phỏng rule với payload giả lập (CC11.05)</span>}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Field label="Rule"><select className="input" value={sim.rule_id} onChange={(e) => setSim({ ...sim, rule_id: e.target.value })}>{rules.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}</select></Field></div>
            <Field label="Entity"><input className="input" value={sim.entity} onChange={(e) => setSim({ ...sim, entity: e.target.value })} /></Field>
            <Field label="Giá trị"><input className="input" type="number" value={sim.value} onChange={(e) => setSim({ ...sim, value: e.target.value })} /></Field>
            <Field label="Chất lượng nguồn"><select className="input" value={sim.quality} onChange={(e) => setSim({ ...sim, quality: e.target.value })}><option value="valid">Hợp lệ</option><option value="stale">Stale</option><option value="missing">Thiếu</option></select></Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => simulate()}>Gửi event</button>
            <button className="btn-ghost" onClick={() => { simulate(); setTimeout(() => simulate(), 50) }}>Gửi 2 event giống nhau</button>
            <button className="btn-ghost" onClick={() => simulate({ value: 25 })}>Dưới ngưỡng</button>
            <button className="btn-ghost" onClick={() => simulate({ quality: 'stale' })}>Nguồn stale</button>
            <button className="btn-ghost" onClick={() => simulate({ rule_id: rules.find((r) => r.pending_config)?.id })}>Rule chờ cấu hình</button>
          </div>
          <ul className="mt-3 space-y-1 font-mono text-[11px]">{log.map((l, i) => <li key={i} className={l.result === 'created' ? 'text-red-700' : l.result === 'duplicate' ? 'text-violet-700' : l.result === 'data_quality' ? 'text-amber-700' : 'text-ink-500'}>{l.at} · {l.result.toUpperCase()} · {l.msg}</li>)}</ul>
        </Card>
        <Card title={<span className="flex items-center gap-1"><Sparkles size={15} />AI dự báo rủi ro (CC11.12, mô phỏng)</span>} actions={<button className="btn-ghost px-2 py-1 text-xs" onClick={() => { const cf = T('cash_forecasts'); const min = cf.reduce((m, c) => (c.closing < m.closing ? c : m), cf[0]); setAi({ title: `Khả năng tiền ${min.week_label} xuống dưới ngưỡng`, confidence: 0.68, freshness: 'Kế toán (MISA) as-of hôm nay — hợp lệ; WMS stale (loại khỏi input)', model: 'risk-heuristic-demo-v0.1', note: 'Đây là ĐỀ XUẤT, không khẳng định chắc chắn. Người phụ trách quyết định tạo alert.' }) }}>Chạy dự báo</button>}>
          {ai ? <div className="space-y-1 text-sm"><b>{ai.title}</b><div>Độ tin cậy: {(ai.confidence * 100).toFixed(0)}% · Model {ai.model}</div><div className="text-xs text-ink-500">Input freshness: {ai.freshness}</div><p className="text-xs text-amber-700">{ai.note}</p><button className="btn-ghost mt-2" onClick={() => { insert('alerts', { code: 'AL-AI-' + Math.floor(Math.random() * 900 + 100), title: `[Đề xuất AI] ${ai.title}`, severity: 'warning', status: 'open', owner_id: T('users').find((u) => u.code === 'fin')!.id, department_id: T('departments').find((d) => d.code === 'KT')!.id, dedupe_key: 'AI:' + ai.title, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 864e5).toISOString(), resolve_due_at: new Date(Date.now() + 3 * 864e5).toISOString(), escalations: [], data_quality: 'valid', category: 'finance', ai_suggested: true }); persist(); setAi(null); toast('ok', 'Đã tạo alert từ đề xuất (người xác nhận).') }}>Xác nhận tạo alert</button></div> : <p className="text-sm text-ink-400">Chưa chạy.</p>}
        </Card>
      </div>
    </div>
  )
}
