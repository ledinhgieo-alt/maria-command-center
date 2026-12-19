import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { can, check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, dt, krProgress, objectiveProgress, pct } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod, sampleOf } from '../lib/metrics'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, Progress, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const CONF: Record<string, string> = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' }
const CONF_TONE: Record<string, string> = { high: 'bg-emerald-50 text-emerald-700 ring-emerald-200', medium: 'bg-amber-50 text-amber-800 ring-amber-200', low: 'bg-red-50 text-red-700 ring-red-200' }

function cycleOf(o: Rec) { return find('okr_cycles', o.cycle_id) }
/** đường kế hoạch tuyến tính theo thời gian chu kỳ */
function plannedProgress(o: Rec) {
  const c = cycleOf(o)
  if (!c) return null
  const s = Date.parse(c.start_date), e = Date.parse(c.end_date)
  return Math.max(0, Math.min(100, ((Date.now() - s) / (e - s)) * 100))
}

function isCycle(parentId: string, childId: string) {
  let cur: string | null = parentId
  const seen = new Set<string>()
  while (cur) {
    if (cur === childId) return true
    if (seen.has(cur)) return true
    seen.add(cur)
    cur = find('objectives', cur)?.parent_id ?? null
  }
  return false
}

function ONode({ o, depth }: { o: Rec; depth: number }) {
  const kids = scoped('okr', T('objectives')).filter((x) => x.parent_id === o.id)
  const krs = T('key_results').filter((k) => k.objective_id === o.id)
  const p = objectiveProgress(o.id)
  const [open, setOpen] = useState(depth < 2)
  return (
    <div className={depth ? 'ml-4 border-l border-ink-200 pl-3 sm:ml-6' : ''}>
      <div className="my-2 rounded-xl border border-ink-200 bg-white p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge className="bg-brand-50 text-brand-700 ring-brand-200">{o.scope_type === 'company' ? 'Công ty' : o.scope_type === 'department' ? 'Phòng ban' : 'Cá nhân'}</Badge>
              <StatusBadge s={o.status} />
              {kids.length > 0 && <button className="text-xs text-ink-500 underline" onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : `Mở ${kids.length} OKR con`}</button>}
            </div>
            <Link to={`/okrs/objectives/${o.id}`} className="mt-1 block font-medium hover:text-brand-700">{o.code} · {o.title}</Link>
            <div className="text-xs text-ink-500">{deptName(o.department_id)} · {userName(o.owner_id)}</div>
          </div>
          <div className="text-right"><Progress value={p.value} /><div className="text-[10px] text-ink-400">coverage KR {p.coverage}%</div></div>
        </div>
        <ul className="mt-2 space-y-1">
          {krs.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="min-w-0 flex-1 text-ink-600">• {k.title}</span>
              <Badge className={CONF_TONE[k.confidence] ?? ''}>Tự tin: {CONF[k.confidence] ?? '—'}</Badge>
              <Progress value={krProgress(k)} />
            </li>
          ))}
        </ul>
      </div>
      {open && kids.map((k) => <ONode key={k.id} o={k} depth={depth + 1} />)}
    </div>
  )
}

// ---------------- UI-03-01 ----------------
export function OkrTree() {
  useDB()
  const cycles = T('okr_cycles')
  const [cyc, setCyc] = useState(cycles.find((c) => c.status === 'active')?.id ?? cycles[0]?.id)
  const objs = scoped('okr', T('objectives')).filter((o) => o.cycle_id === cyc)
  const visibleIds = new Set(objs.map((o) => o.id))
  const roots = objs.filter((o) => !o.parent_id || !visibleIds.has(o.parent_id))
  const [link, setLink] = useState({ parent: '', child: '' })
  const doLink = () => run(() => {
    const child = find('objectives', link.child)
    if (!child || !link.parent) throw new ApiError(422, 'VALIDATION', 'Chọn O cha và O con.')
    if (!check('okr', 'update', child).ok) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền sửa OKR này.')
    if (isCycle(link.parent, link.child)) throw new ApiError(422, 'CYCLE', 'Liên kết tạo chu trình mục tiêu — bị chặn.')
    child.parent_id = link.parent; child.version++
    insert('okr_links', { parent_id: link.parent, child_id: link.child, relation: 'aligns' })
    audit('okr.link', 'objectives', child.id, null, { parent_id: link.parent }); persist()
  }, 'Đã liên kết mục tiêu (liên kết ≠ cộng dồn số liệu).')
  return (
    <div>
      <PageHeader ui="UI-03-01" title="Cây mục tiêu toàn công ty" subtitle="Tiến độ raw có thể >100% (thanh hiển thị giới hạn); KR chưa đo không quy về 0. OKRs không tự quy đổi thành lương." actions={<><select className="input w-auto py-1" value={cyc} onChange={(e) => setCyc(e.target.value)}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.status}</option>)}</select><Link to="/okrs/new" className="btn-primary">Đăng ký OKR</Link></>} />
      {roots.length ? roots.map((o) => <ONode key={o.id} o={o} depth={0} />) : <Empty text="Chu kỳ này chưa có OKR trong phạm vi của bạn." />}
      <Card className="mt-4" title="Liên kết mục tiêu (CC03.06)">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="O con"><select className="input" value={link.child} onChange={(e) => setLink({ ...link, child: e.target.value })}><option value="">—</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></Field>
          <Field label="liên kết tới O cha"><select className="input" value={link.parent} onChange={(e) => setLink({ ...link, parent: e.target.value })}><option value="">—</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></Field>
          <button className="btn-primary" onClick={doLink}>Liên kết</button>
          <span className="text-[11px] text-ink-400">Thử chọn O con = O1, O cha = O3 → hệ thống phát hiện chu trình.</span>
        </div>
      </Card>
    </div>
  )
}

// ---------------- UI-03-02 ----------------
export function ObjectiveDetail() {
  useDB()
  const { id } = useParams()
  const o = find('objectives', id)
  const [ck, setCk] = useState<Rec | null>(null)
  const [form, setForm] = useState<any>({})
  const [tab, setTab] = useState('kr')
  const [taskLink, setTaskLink] = useState('')
  if (!o) return <Empty text="Không tìm thấy Objective." />
  const c = check('okr', 'read', o)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const krs = T('key_results').filter((k) => k.objective_id === o.id)
  const cyc = cycleOf(o)
  const locked = cyc?.status === 'closed' || o.status === 'closed'
  const plan = plannedProgress(o)
  const doCheckin = () => run(() => {
    const k = ck!
    if (locked) throw new ApiError(409, 'CYCLE_CLOSED', 'Chu kỳ đã đóng — không thể check-in.')
    if (me().id !== k.owner_id && !rolesOf(me()).has('COO') && !rolesOf(me()).has('CEO')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner KR check-in.')
    if (k.metric_mode !== 'milestone' && (form.actual === '' || form.actual === undefined || Number.isNaN(Number(form.actual)))) throw new ApiError(422, 'VALIDATION', 'Actual phải là số.', { actual: 'Bắt buộc' })
    if (!form.confidence) throw new ApiError(422, 'VALIDATION', 'Chọn mức độ tự tin.')
    insert('checkins', { kr_id: k.id, actual: k.metric_mode === 'milestone' ? null : Number(form.actual), milestone_score: form.milestone_score ? Number(form.milestone_score) : null, confidence: form.confidence, note: form.note ?? '', blocker: form.blocker ?? null, evidence: form.evidence ?? null, observed_at: nowIso(), actor_id: me().id })
    if (k.metric_mode === 'milestone') k.milestone_score = Number(form.milestone_score ?? k.milestone_score)
    else k.current = Number(form.actual)
    k.confidence = form.confidence; k.confidence_note = form.note; k.version++
    audit('okr.checkin', 'key_results', k.id, null, { current: k.current, confidence: k.confidence })
    emit('okr.checkin', 'okr', o.id, { title: `Check-in KR "${k.title}"`, link: `/okrs/objectives/${o.id}`, recipients: [o.owner_id] })
    // CC03.12 cảnh báo KR — một lần theo rule + kỳ
    const prog = krProgress(k)
    if (prog !== null && plan !== null && (prog < plan * 0.8 || form.confidence === 'low')) {
      const key = `R06-KR:${k.id}:${cyc?.name}`
      if (!T('alerts').some((a) => a.dedupe_key === key && !['closed'].includes(a.status))) {
        const rule = T('alert_rules').find((r) => r.code === 'R06-KR')
        const al = insert('alerts', { code: 'AL-' + Math.floor(Math.random() * 9000 + 1000), rule_id: rule?.id, title: `KR "${k.title}" thấp hơn đường kế hoạch (${prog.toFixed(1)}% < ${plan.toFixed(0)}%)`, severity: 'warning', status: 'open', owner_id: k.owner_id, department_id: o.department_id, dedupe_key: key, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 864e5).toISOString(), resolve_due_at: new Date(Date.now() + 5 * 864e5).toISOString(), escalations: [], data_quality: 'valid', category: 'operations' })
        emit('okr.at_risk', 'alert', al.id, { title: al.title, link: `/risks/alerts/${al.id}`, recipients: [k.owner_id, o.owner_id], severity: 'warning' })
        toast('info', 'Đã tạo cảnh báo KR (một lần theo rule và kỳ).')
      }
    }
    persist(); setCk(null); setForm({})
  }, 'Đã check-in (lịch sử append-only).')
  const autoUpdate = (k: Rec) => {
    const s = sampleOf(k.metric_code, currentPeriod())
    if (!s || s.quality !== 'valid') return toast('err', `Nguồn ${k.metric_code} ${s ? s.quality : 'không có dữ liệu'} — không ghi (không ghi 0).`, '422 SOURCE_INVALID')
    const val = k.unit === 'tỷ VND' ? +(s.value / 1e9).toFixed(2) : s.value
    if (!confirm(`Preview: KR "${k.title}" ← ${val} ${k.unit} từ ${k.metric_code} (as-of ${dt(s.as_of)}). Ghi nhận?`)) return
    run(() => { insert('checkins', { kr_id: k.id, actual: val, confidence: k.confidence, note: `Tự động từ metric ${k.metric_code}`, observed_at: nowIso(), actor_id: me().id, source_run_id: s.run_id }); k.current = val; k.version++; persist() }, 'Đã cập nhật KR từ nguồn hợp lệ.')
  }
  const linkedTasks = T('tasks').filter((t) => t.objective_id === o.id || krs.some((k) => k.id === t.kr_id))
  return (
    <div>
      <PageHeader ui="UI-03-02" title={`${o.code} · ${o.title}`} subtitle={<>Chu kỳ {cyc?.name} · {deptName(o.department_id)} · Owner {userName(o.owner_id)} · v{o.version_no ?? 1}</>} actions={<StatusBadge s={o.status} />} />
      {locked && <InfoBanner tone="warn">Chu kỳ đã đóng — dữ liệu bị khoá, không đổi target trái quyền.</InfoBanner>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-xs text-ink-500">Tiến độ (raw)</div><div className="mt-1"><Progress value={objectiveProgress(o.id).value} /></div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">Đường kế hoạch hôm nay</div><div className="mt-1 text-lg font-semibold">{plan === null ? '—' : pct(plan, 0)}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">O cha</div><div className="mt-1 text-sm">{o.parent_id ? <Link className="link" to={`/okrs/objectives/${o.parent_id}`}>{find('objectives', o.parent_id)?.title}</Link> : '—'}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">Mục tiêu chiến lược</div><div className="mt-1 text-sm">{find('strategic_goals', o.goal_id)?.title ?? '—'}</div></div>
      </div>
      <Card className="mb-4" title="Thao tác phê duyệt (CC03.07)"><ActionBar entity="objective" rec={o} /></Card>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'kr', label: `Key Results (${krs.length})` }, { key: 'hist', label: 'Lịch sử check-in' }, { key: 'ini', label: `Sáng kiến thực hiện (${linkedTasks.length})` }, { key: 'audit', label: 'Audit' }]} />
      {tab === 'kr' && (
        <div className="space-y-3">
          {krs.map((k) => {
            const p = krProgress(k)
            const hist = T('checkins').filter((x) => x.kr_id === k.id).sort((a, b) => (a.observed_at < b.observed_at ? -1 : 1))
            const last = hist[hist.length - 1]
            const stale = !last || Date.now() - Date.parse(last.observed_at) > 8 * 864e5
            return (
              <Card key={k.id} title={k.title} actions={<><Badge className={CONF_TONE[k.confidence] ?? ''}>Tự tin: {CONF[k.confidence]}</Badge>{!locked && <button className="btn-primary" onClick={() => { setCk(k); setForm({ confidence: k.confidence, actual: k.current ?? '' }) }}>Check-in</button>}{k.metric_code && !locked && <button className="btn-ghost" onClick={() => autoUpdate(k)}>Cập nhật từ metric</button>}</>}>
                <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-6">
                  <div><div className="text-xs text-ink-500">Loại</div>{k.metric_mode === 'milestone' ? 'Mốc (rubric)' : k.direction === 'decrease' ? 'Số — giảm' : 'Số — tăng'}</div>
                  <div><div className="text-xs text-ink-500">Baseline</div>{k.baseline ?? '—'} {k.baseline_locked && '🔒'}</div>
                  <div><div className="text-xs text-ink-500">Target</div>{k.target ?? '—'} {k.unit}</div>
                  <div><div className="text-xs text-ink-500">Hiện tại</div>{k.current ?? <span className="text-ink-400">Chưa đo</span>}</div>
                  <div><div className="text-xs text-ink-500">Trọng số</div>{k.weight}</div>
                  <div><div className="text-xs text-ink-500">Tiến độ raw</div><Progress value={p} /></div>
                </div>
                {k.rubric && <p className="mt-2 text-xs text-ink-500">Rubric: {k.rubric}</p>}
                {stale && !locked && <p className="mt-2 text-xs text-amber-700">⚠ Thiếu check-in trong 8 ngày gần nhất (CC03.08).</p>}
                {last?.blocker && <p className="mt-1 text-xs text-red-700">Blocker: {last.blocker}</p>}
                {hist.length > 1 && (
                  <div className="mt-2 h-32"><ResponsiveContainer><LineChart data={hist.map((h) => ({ d: date(h.observed_at).slice(0, 5), v: h.actual }))}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="d" fontSize={10} /><YAxis fontSize={10} domain={['auto', 'auto']} /><Tooltip /><Line dataKey="v" name="Actual" stroke="#2b8464" /></LineChart></ResponsiveContainer></div>
                )}
              </Card>
            )
          })}
          {!krs.length && <Empty text="Chưa có KR." />}
        </div>
      )}
      {tab === 'hist' && <Card pad={false}><Table rows={T('checkins').filter((x) => krs.some((k) => k.id === x.kr_id)).sort((a, b) => (a.observed_at < b.observed_at ? 1 : -1))} cols={[{ key: 'kr', label: 'KR', render: (r) => find('key_results', r.kr_id)?.title }, { key: 'actual', label: 'Actual', render: (r) => r.actual ?? r.milestone_score ?? '—' }, { key: 'confidence', label: 'Tự tin', render: (r) => CONF[r.confidence] }, { key: 'note', label: 'Ghi chú' }, { key: 'blocker', label: 'Blocker', render: (r) => r.blocker ?? '' }, { key: 'evidence', label: 'Bằng chứng', render: (r) => r.evidence ?? '' }, { key: 'observed_at', label: 'Lúc', render: (r) => dt(r.observed_at) }, { key: 'by', label: 'Bởi', render: (r) => userName(r.actor_id) }]} /></Card>}
      {tab === 'ini' && (
        <Card title="Việc/dự án liên kết — quản lý tiến độ nhưng KHÔNG tự suy ra actual từ số việc (CC03.13)">
          <ul className="mb-3 divide-y divide-ink-100">{linkedTasks.map((t) => <li key={t.id} className="flex justify-between py-2 text-sm"><Link className="link" to={`/tasks/${t.id}`}>{t.code} · {t.title}</Link><StatusBadge s={t.status} /></li>)}</ul>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Gắn việc có sẵn"><select className="input" value={taskLink} onChange={(e) => setTaskLink(e.target.value)}><option value="">—</option>{scoped('task', T('tasks')).filter((t) => !t.objective_id).map((t) => <option key={t.id} value={t.id}>{t.code} {t.title}</option>)}</select></Field>
            <button className="btn-ghost" onClick={() => run(() => { const t = find('tasks', taskLink); if (!t) throw new ApiError(422, 'VALIDATION', 'Chọn việc.'); t.objective_id = o.id; t.version++; persist() }, 'Đã liên kết.')}>Liên kết</button>
          </div>
        </Card>
      )}
      {tab === 'audit' && <Card><History rec={o} /></Card>}
      <Modal open={!!ck} onClose={() => setCk(null)} title={`Check-in: ${ck?.title ?? ''}`} footer={<><button className="btn-ghost" onClick={() => setCk(null)}>Huỷ</button><button className="btn-primary" onClick={doCheckin}>Lưu check-in</button></>}>
        <div className="space-y-3">
          {ck?.metric_mode === 'milestone'
            ? <Field label="Điểm mốc theo rubric (0–1)"><select className="input" value={form.milestone_score ?? ''} onChange={(e) => setForm({ ...form, milestone_score: e.target.value })}><option value="">—</option><option value="0">0</option><option value="0.5">0.5</option><option value="1">1</option></select></Field>
            : <Field label={`Actual (${ck?.unit})`} hint={`Baseline ${ck?.baseline} → target ${ck?.target} (${ck?.direction === 'decrease' ? 'giảm' : 'tăng'})`}><input className="input" type="number" value={form.actual ?? ''} onChange={(e) => setForm({ ...form, actual: e.target.value })} /></Field>}
          <Field label="Mức độ tự tin (CC03.11)"><select className="input" value={form.confidence ?? ''} onChange={(e) => setForm({ ...form, confidence: e.target.value })}><option value="">—</option><option value="high">Cao</option><option value="medium">Trung bình</option><option value="low">Thấp</option></select></Field>
          <Field label="Giải thích / ghi chú"><textarea className="input" value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <Field label="Blocker"><input className="input" value={form.blocker ?? ''} onChange={(e) => setForm({ ...form, blocker: e.target.value })} /></Field>
          <Field label="Bằng chứng (tên file / link nội bộ)"><input className="input" value={form.evidence ?? ''} onChange={(e) => setForm({ ...form, evidence: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  )
}

// ---------------- UI-03-03 ----------------
export function OkrNew() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const cycles = T('okr_cycles').filter((c) => c.status !== 'closed')
  const [o, setO] = useState<any>({ cycle_id: cycles.find((c) => c.status === 'registration')?.id ?? cycles[0]?.id, scope_type: 'individual', department_id: u.department_id, owner_id: u.id })
  const [krs, setKrs] = useState<any[]>([{ title: '', metric_mode: 'number', direction: 'increase', baseline: '', target: '', unit: '', weight: 1, owner_id: u.id }])
  const [errs, setErrs] = useState<Record<string, string>>({})
  const parents = scoped('okr', T('objectives')).filter((x) => x.scope_type !== 'individual' && x.status !== 'closed')
  const save = (submit: boolean) => run(() => {
    const f: Record<string, string> = {}
    if (!o.title?.trim()) f.title = 'Bắt buộc'
    if (o.scope_type === 'company' && !rolesOf(u).has('CEO') && !rolesOf(u).has('COO')) f.scope_type = 'Chỉ CEO/COO tạo OKR công ty'
    if (o.scope_type === 'department' && !(rolesOf(u).has('HEAD') || rolesOf(u).has('COO') || rolesOf(u).has('CEO'))) f.scope_type = 'Chỉ trưởng phòng đăng ký OKR phòng ban'
    if (o.scope_type === 'individual' && o.department_id !== u.department_id && !rolesOf(u).has('COO')) f.department_id = 'OKR cá nhân phải thuộc đơn vị của bạn'
    krs.forEach((k, i) => {
      if (!k.title.trim()) f[`kr${i}`] = 'KR cần tên'
      if (k.metric_mode === 'number' && (k.baseline === '' || k.target === '' || !k.unit)) f[`kr${i}`] = 'KR định lượng cần baseline/target/đơn vị'
      if (k.metric_mode === 'number' && k.baseline !== '' && Number(k.baseline) === Number(k.target) && !k.rubric) f[`kr${i}`] = 'target = baseline cần rubric'
      if (k.metric_mode === 'milestone' && !k.rubric) f[`kr${i}`] = 'KR mốc cần rubric'
    })
    setErrs(f)
    if (Object.keys(f).length) throw new ApiError(422, 'VALIDATION', 'Vui lòng sửa các trường được đánh dấu.', f)
    const code = (o.scope_type === 'company' ? 'O' : o.scope_type === 'department' ? 'OD' : 'OI') + (T('objectives').length + 1)
    const obj = insert('objectives', { ...o, code, status: 'draft', version_no: 1, parent_id: o.parent_id || null })
    krs.forEach((k) => insert('key_results', { ...k, objective_id: obj.id, baseline: k.metric_mode === 'number' ? Number(k.baseline) : null, target: k.metric_mode === 'number' ? Number(k.target) : null, current: null, weight: Number(k.weight || 1), confidence: 'medium' }))
    audit('objective.create', 'objectives', obj.id, null, obj)
    persist()
    if (submit) {
      const { transition } = require_machines()
      transition('objective', obj.id, 'submit', { expected_version: obj.version })
    }
    nav(`/okrs/objectives/${obj.id}`)
  }, submit ? 'Đã tạo và gửi duyệt OKR.' : 'Đã lưu nháp OKR.')
  return (
    <div>
      <PageHeader ui="UI-03-03" title="Đăng ký OKRs" subtitle="Draft → submitted → approved/returned. OKR công ty: CEO duyệt; phòng ban: COO review; cá nhân: quản lý xác nhận." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Objective" className="xl:col-span-1">
          <div className="space-y-3">
            <Field label="Chu kỳ"><select className="input" value={o.cycle_id} onChange={(e) => setO({ ...o, cycle_id: e.target.value })}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name} (hạn đăng ký {date(c.register_deadline)})</option>)}</select></Field>
            <Field label="Cấp" error={errs.scope_type}><select className="input" value={o.scope_type} onChange={(e) => setO({ ...o, scope_type: e.target.value })}><option value="company">Công ty</option><option value="department">Phòng ban</option><option value="individual">Cá nhân</option></select></Field>
            <Field label="Đơn vị" error={errs.department_id}><DeptSelect value={o.department_id} onChange={(v) => setO({ ...o, department_id: v })} allowEmpty={false} /></Field>
            <Field label="Kết quả mong muốn (Objective) *" error={errs.title}><textarea className="input" value={o.title ?? ''} onChange={(e) => setO({ ...o, title: e.target.value })} /></Field>
            <Field label="Liên kết O cấp trên"><select className="input" value={o.parent_id ?? ''} onChange={(e) => setO({ ...o, parent_id: e.target.value })}><option value="">—</option>{parents.map((p) => <option key={p.id} value={p.id}>{p.code} {p.title}</option>)}</select></Field>
            <Field label="Owner"><UserSelect value={o.owner_id} onChange={(v) => setO({ ...o, owner_id: v })} allowEmpty={false} /></Field>
          </div>
        </Card>
        <Card title="Key Results" className="xl:col-span-2" actions={<button className="btn-ghost" onClick={() => setKrs([...krs, { title: '', metric_mode: 'number', direction: 'increase', baseline: '', target: '', unit: '', weight: 1, owner_id: u.id }])}>+ Thêm KR</button>}>
          <div className="space-y-3">
            {krs.map((k, i) => {
              const upd = (p: any) => setKrs(krs.map((x, j) => (j === i ? { ...x, ...p } : x)))
              return (
                <div key={i} className={`rounded-lg border p-3 ${errs[`kr${i}`] ? 'border-red-300 bg-red-50/30' : 'border-ink-200'}`}>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
                    <div className="col-span-2 md:col-span-6"><Field label={`KR ${i + 1}`} error={errs[`kr${i}`]}><input className="input" value={k.title} onChange={(e) => upd({ title: e.target.value })} /></Field></div>
                    <Field label="Loại đo"><select className="input" value={k.metric_mode} onChange={(e) => upd({ metric_mode: e.target.value })}><option value="number">Định lượng</option><option value="milestone">Mốc (rubric)</option></select></Field>
                    {k.metric_mode === 'number' && <>
                      <Field label="Hướng"><select className="input" value={k.direction} onChange={(e) => upd({ direction: e.target.value })}><option value="increase">Tăng</option><option value="decrease">Giảm</option></select></Field>
                      <Field label="Baseline"><input className="input" type="number" value={k.baseline} onChange={(e) => upd({ baseline: e.target.value })} /></Field>
                      <Field label="Target"><input className="input" type="number" value={k.target} onChange={(e) => upd({ target: e.target.value })} /></Field>
                      <Field label="Đơn vị"><input className="input" value={k.unit} onChange={(e) => upd({ unit: e.target.value })} /></Field>
                    </>}
                    <Field label="Trọng số"><input className="input" type="number" value={k.weight} onChange={(e) => upd({ weight: e.target.value })} /></Field>
                    <div className="col-span-2 md:col-span-3"><Field label="Owner KR"><UserSelect value={k.owner_id} onChange={(v) => upd({ owner_id: v })} allowEmpty={false} /></Field></div>
                    <div className="col-span-2 md:col-span-3"><Field label="Rubric (bắt buộc với KR mốc)"><input className="input" value={k.rubric ?? ''} onChange={(e) => upd({ rubric: e.target.value })} /></Field></div>
                  </div>
                  {krs.length > 1 && <button className="mt-2 text-xs text-red-600" onClick={() => setKrs(krs.filter((_, j) => j !== i))}>Xoá KR</button>}
                </div>
              )
            })}
          </div>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => save(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => save(true)}>Lưu & gửi duyệt</button></div>
        </Card>
      </div>
    </div>
  )
}
import * as M from '../lib/machines'
function require_machines() { return M }

// ---------------- UI-03-04 ----------------
export function OkrReview() {
  useDB()
  const cycles = T('okr_cycles')
  const [cyc, setCyc] = useState(cycles.find((c) => c.status === 'active')?.id ?? cycles[0]?.id)
  const [newC, setNewC] = useState<any>(null)
  const objs = scoped('okr', T('objectives')).filter((o) => o.cycle_id === cyc)
  const c = find('okr_cycles', cyc)
  if (!c) return <Empty text="Tổ chức chưa có chu kỳ OKR." />
  const canManage = rolesOf(me()).has('CEO') || rolesOf(me()).has('COO')
  const allKrs = T('key_results').filter((k) => objs.some((o) => o.id === k.objective_id))
  const withCk = allKrs.filter((k) => T('checkins').some((x) => x.kr_id === k.id))
  const quality = { checkinRate: allKrs.length ? (withCk.length / allKrs.length) * 100 : null, missingMeasure: allKrs.filter((k) => k.current == null && k.metric_mode !== 'milestone').length, unlinked: objs.filter((o) => o.scope_type !== 'company' && !o.parent_id).length }
  const score = (k: Rec) => {
    const p = krProgress(k)
    return p === null ? null : Math.max(0, Math.min(1, p / 100))
  }
  const closeCycle = () => run(() => {
    if (!canManage) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO đóng chu kỳ.')
    const unscored = allKrs.filter((k) => !T('kr_scores').some((s) => s.kr_id === k.id))
    if (unscored.length) throw new ApiError(422, 'UNSCORED', `Còn ${unscored.length} KR chưa chấm điểm cuối kỳ.`)
    c.status = 'closed'; c.version++; c.closed_at = nowIso()
    objs.forEach((o) => { if (o.status === 'active') o.status = 'reviewed' })
    audit('okr_cycle.close', 'okr_cycles', c.id, { status: 'active' }, { status: 'closed' }); persist()
  }, 'Đã đóng chu kỳ và xuất bản kết quả. Dữ liệu bị khoá.')
  const scoreAll = () => run(() => {
    if (!canManage) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    allKrs.forEach((k) => {
      if (T('kr_scores').some((s) => s.kr_id === k.id)) return
      const raw = score(k)
      insert('kr_scores', { kr_id: k.id, rule_version: 'OKR-SCORE-v1', raw_score: raw, final_score: raw, reviewer_id: me().id, reason: raw === null ? 'Chưa đủ dữ liệu — cần review thủ công' : 'Theo quy tắc' })
    })
    persist()
  }, 'Đã tính điểm theo quy tắc OKR-SCORE-v1 (KR chưa đo để trống, không quy 0).')
  return (
    <div>
      <PageHeader ui="UI-03-04" title="Review và kết thúc chu kỳ" subtitle="Tính điểm theo quy tắc có version; review thủ công có lý do; đóng kỳ và xuất bản. Điểm OKR không tự gắn lương." actions={<><select className="input w-auto py-1" value={cyc} onChange={(e) => setCyc(e.target.value)}>{cycles.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.status}</option>)}</select>{canManage && <button className="btn-ghost" onClick={() => setNewC({ type: 'quarter' })}>Tạo chu kỳ</button>}</>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-xs text-ink-500">Chu kỳ</div><div className="font-semibold">{c.name}</div><div className="text-xs text-ink-400">{date(c.start_date)} → {date(c.end_date)} · <StatusBadge s={c.status === 'registration' ? 'pending' : c.status} /></div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">Tỷ lệ KR có check-in (CC03.14)</div><div className="text-xl font-semibold">{pct(quality.checkinRate, 0)}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">KR thiếu số đo</div><div className="text-xl font-semibold">{quality.missingMeasure}</div></div>
        <div className="card p-4"><div className="text-xs text-ink-500">OKR chưa liên kết cấp trên</div><div className="text-xl font-semibold">{quality.unlinked}</div></div>
      </div>
      <Card title="Chấm điểm cuối kỳ (CC03.10)" actions={canManage && c.status !== 'closed' && <><button className="btn-ghost" onClick={scoreAll}>Tính điểm theo quy tắc</button><button className="btn-primary" onClick={closeCycle}>Đóng chu kỳ & xuất bản</button></>} pad={false}>
        <Table rows={allKrs} cols={[
          { key: 'o', label: 'Objective', render: (k) => find('objectives', k.objective_id)?.code },
          { key: 'title', label: 'KR' },
          { key: 'p', label: 'Tiến độ raw', render: (k) => <Progress value={krProgress(k)} /> },
          { key: 'raw', label: 'Điểm quy tắc', render: (k) => { const s = T('kr_scores').find((x) => x.kr_id === k.id); return s ? (s.raw_score === null ? <span className="text-ink-400">Chưa đủ dữ liệu</span> : s.raw_score.toFixed(2)) : '—' } },
          { key: 'final', label: 'Điểm cuối', render: (k) => { const s = T('kr_scores').find((x) => x.kr_id === k.id); return s ? <span title={s.reason}>{s.final_score === null ? '—' : s.final_score.toFixed(2)}{s.final_score !== s.raw_score && ' ✎'}</span> : '—' } },
          { key: 'act', label: '', render: (k) => { const s = T('kr_scores').find((x) => x.kr_id === k.id); return s && canManage && c.status !== 'closed' && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { const v = prompt('Điểm điều chỉnh (0–1):', String(s.final_score ?? '')); if (v === null) return; const r = prompt('Lý do điều chỉnh (bắt buộc):'); if (!r) throw new ApiError(422, 'REASON_REQUIRED', 'Review thủ công bắt buộc có lý do.'); s.final_score = Math.max(0, Math.min(1, Number(v))); s.reason = r; s.reviewer_id = me().id; s.version++; audit('kr_score.override', 'kr_scores', s.id, { final: s.raw_score }, { final: s.final_score }, r); persist() }, 'Đã điều chỉnh điểm có lý do.')}>Review</button> } },
        ]} />
      </Card>
      <Modal open={!!newC} onClose={() => setNewC(null)} title="Tạo chu kỳ OKR (CC03.01)" footer={<><button className="btn-ghost" onClick={() => setNewC(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!newC.name || !newC.start_date || !newC.end_date) throw new ApiError(422, 'VALIDATION', 'Cần tên, ngày bắt đầu, kết thúc.')
        if (newC.end_date <= newC.start_date) throw new ApiError(422, 'VALIDATION', 'Ngày kết thúc phải sau ngày bắt đầu.')
        const overlap = T('okr_cycles').find((x) => x.type === newC.type && x.scope === 'company' && !(newC.end_date < x.start_date || newC.start_date > x.end_date))
        if (overlap) throw new ApiError(422, 'OVERLAP', `Chồng lấn với chu kỳ ${overlap.name} cùng phạm vi.`)
        insert('okr_cycles', { ...newC, scope: 'company', status: 'registration', checkin_cadence: 'weekly' }); persist(); setNewC(null)
      }, 'Đã tạo chu kỳ.')}>Tạo</button></>}>
        {newC && <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Field label="Tên"><input className="input" value={newC.name ?? ''} onChange={(e) => setNewC({ ...newC, name: e.target.value })} placeholder="Q2/2027" /></Field></div>
          <Field label="Loại"><select className="input" value={newC.type} onChange={(e) => setNewC({ ...newC, type: e.target.value })}><option value="year">Năm</option><option value="quarter">Quý</option><option value="month">Tháng</option></select></Field>
          <Field label="Hạn đăng ký"><input className="input" type="date" value={newC.register_deadline ?? ''} onChange={(e) => setNewC({ ...newC, register_deadline: e.target.value })} /></Field>
          <Field label="Bắt đầu"><input className="input" type="date" value={newC.start_date ?? ''} onChange={(e) => setNewC({ ...newC, start_date: e.target.value })} /></Field>
          <Field label="Kết thúc"><input className="input" type="date" value={newC.end_date ?? ''} onChange={(e) => setNewC({ ...newC, end_date: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  )
}
