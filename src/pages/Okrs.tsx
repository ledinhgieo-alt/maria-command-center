import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BarChart3, CheckSquare, Folder, Plus, Target } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, dt, krProgress, objectiveProgress, pct } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod, sampleOf } from '../lib/metrics'
import * as M from '../lib/machines'
import { ActionBar, Card, Check, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, SearchChip, StatusBadge, Steps, Table, Tabs, Timeline, toast, UserSelect, Kv, Empty, type Tone } from '../components/ui'
import { BarCell } from './Dashboard'

const CONF: Record<string, string> = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' }
const krTone = (k: Rec): [Tone, string] => { const p = krProgress(k); if (p == null) return ['gray', 'Chưa đo']; if (p >= 100) return ['green', 'Đạt']; if (p < 60 || k.confidence === 'low') return ['red', 'Nguy cơ trễ']; return ['amber', 'Cần chú ý'] }
const oTone = (o: Rec): [Tone, string] => { const v = objectiveProgress(o.id).value; if (v == null) return ['gray', 'Chưa đo']; if (v >= 85) return ['green', 'Ổn định']; return ['amber', 'Cần chú ý'] }
function cycleOf(o: Rec) { return find('okr_cycles', o.cycle_id) }
function plannedProgress(o: Rec) { const c = cycleOf(o); if (!c) return null; const s = Date.parse(c.start_date), e = Date.parse(c.end_date); return Math.max(0, Math.min(100, ((Date.now() - s) / (e - s)) * 100)) }
function isCycle(parentId: string, childId: string) { let cur: string | null = parentId; const seen = new Set<string>(); while (cur) { if (cur === childId || seen.has(cur)) return true; seen.add(cur); cur = find('objectives', cur)?.parent_id ?? null } return false }
const lastCheckin = (oid: string) => T('checkins').filter((c) => T('key_results').some((k) => k.objective_id === oid && k.id === c.kr_id)).sort((a, b) => (a.observed_at < b.observed_at ? 1 : -1))[0]

// ---------------- UI-03-01 ----------------
export function OkrTree() {
  useDB()
  const nav = useNavigate()
  const cycles = T('okr_cycles')
  const [cyc, setCyc] = useState(cycles.find((c) => c.status === 'active')?.id ?? cycles[0]?.id)
  const [q, setQ] = useState('')
  const [link, setLink] = useState({ parent: '', child: '' })
  const [rootId, setRootId] = useState<string | undefined>(undefined)
  const objs = scoped('okr', T('objectives')).filter((o) => o.cycle_id === cyc)
  const roots = objs.filter((o) => o.scope_type === 'company')
  const root = roots.find((r) => r.id === rootId) ?? roots[0]
  const kids = objs.filter((o) => o.parent_id === root?.id)
  const krs = T('key_results').filter((k) => objs.some((o) => o.id === k.objective_id))
  const ck = krs.filter((k) => T('checkins').some((c) => c.kr_id === k.id)).length
  const avg = objs.map((o) => objectiveProgress(o.id).value).filter((v): v is number => v != null)
  const table = objs.filter((o) => o.scope_type !== 'company' && (!q || o.title.toLowerCase().includes(q.toLowerCase())))
  const doLink = () => run(() => {
    const child = find('objectives', link.child)
    if (!child || !link.parent) throw new ApiError(422, 'VALIDATION', 'Chọn O cha và O con.')
    if (!check('okr', 'update', child).ok) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền sửa OKR này.')
    if (isCycle(link.parent, link.child)) throw new ApiError(422, 'CYCLE', 'Liên kết tạo chu trình mục tiêu — bị chặn.')
    child.parent_id = link.parent; child.version++; insert('okr_links', { parent_id: link.parent, child_id: link.child, relation: 'aligns' }); audit('okr.link', 'objectives', child.id, null, { parent_id: link.parent }); persist()
  }, 'Đã liên kết mục tiêu (liên kết ≠ cộng dồn số liệu)')
  return (
    <div>
      <PageHeader ui="UI-03-01" title="Cây mục tiêu toàn công ty" subtitle={`Chu kỳ ${find('okr_cycles', cyc)?.name ?? ''} · Mục tiêu liên kết từ công ty đến cá nhân`} actions={<Link className="btn-primary" to="/okrs/new"><Plus size={14} />Đăng ký OKRs</Link>} />
      <KpiRow>
        <Kpi label="Objective" value={objs.length} sub="Công ty và phòng ban" />
        <Kpi label="Key Result" value={krs.length} sub={`Chu kỳ ${find('okr_cycles', cyc)?.name}`} />
        <Kpi label="Tiến độ kỳ" value={avg.length ? pct(avg.reduce((a, b) => a + b, 0) / avg.length, 0) : '—'} sub="Kết quả đã xác nhận" />
        <Kpi label="Check-in" value={krs.length ? pct((ck / krs.length) * 100, 0) : '—'} sub="Tỷ lệ đúng hạn" />
      </KpiRow>
      <Card title="Cây mục tiêu toàn công ty" className="mb-4">
        <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm Objective" /><label className="relative"><FilterChip>{find('okr_cycles', cyc)?.name}</FilterChip><select className="absolute inset-0 opacity-0" value={cyc} onChange={(e) => setCyc(e.target.value)}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{roots.length > 1 && <label className="relative"><FilterChip>{root?.code}</FilterChip><select className="absolute inset-0 opacity-0" value={root?.id} onChange={(e) => setRootId(e.target.value)}>{roots.map((r) => <option key={r.id} value={r.id}>{r.code} {r.title}</option>)}</select></label>}<FilterChip>Tất cả owner</FilterChip></Filters>
        {root ? (
          <div className="mx-auto max-w-[880px] pt-3">
            <button onClick={() => nav(`/okrs/objectives/${root.id}`)} className="mx-auto block rounded-lg bg-brand-800 px-5 py-3 text-center text-white"><div className="text-[17px] font-bold">{root.code} · {root.title}</div><div className="mt-0.5 text-[11.5px] text-white/85">Cấp công ty · {userName(root.owner_id)} · {pct(objectiveProgress(root.id).value, 0)}</div></button>
            <div className="mx-auto h-4 w-px bg-ink-300" />
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {kids.map((k) => <button key={k.id} onClick={() => nav(`/okrs/objectives/${k.id}`)} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-4 text-center hover:border-brand-400"><div className="text-[13px] font-semibold">{deptName(k.department_id)}</div><div className="mt-1 text-[10.5px] text-ink-500">{k.code} · {k.title}</div><div className="mt-2.5"><Pill tone="blue">{pct(objectiveProgress(k.id).value, 0)}</Pill></div></button>)}
              {!kids.length && <p className="col-span-4 text-center text-[12px] text-ink-500">Chưa có OKR phòng ban liên kết.</p>}
            </div>
          </div>
        ) : <Empty text="Chu kỳ chưa có OKR công ty." />}
        <div className="mt-6"><Steps items={[{ icon: Target, title: 'Objective', sub: 'Công ty → phòng ban' }, { icon: BarChart3, title: 'Key Result', sub: 'Actual / target' }, { icon: CheckSquare, title: 'Check-in', sub: 'Theo chu kỳ' }]} /></div>
      </Card>
      <Card title="Mục tiêu theo đơn vị" pad={false}>
        <Table rows={table} onRow={(o) => nav(`/okrs/objectives/${o.id}`)} cols={[{ key: 'title', label: 'Objective', render: (o) => `${o.code} · ${o.title}` }, { key: 'd', label: 'Chủ sở hữu', render: (o) => deptName(o.department_id) }, { key: 'c', label: 'Cấp', render: (o) => (o.scope_type === 'department' ? 'Phòng ban' : 'Cá nhân') }, { key: 'p', label: 'Tiến độ', render: (o) => <BarCell v={objectiveProgress(o.id).value} /> }, { key: 'ck', label: 'Check-in', render: (o) => (lastCheckin(o.id) ? date(lastCheckin(o.id).observed_at).slice(0, 5) : '—') }]} />
        <div className="flex flex-wrap items-end gap-2 border-t border-ink-200 px-[18px] py-4">
          <Field label="Liên kết: O con"><select className="input w-56" value={link.child} onChange={(e) => setLink({ ...link, child: e.target.value })}><option value="">—</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></Field>
          <Field label="tới O cha"><select className="input w-56" value={link.parent} onChange={(e) => setLink({ ...link, parent: e.target.value })}><option value="">—</option>{objs.map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></Field>
          <button className="btn-ghost" onClick={doLink}>Liên kết</button><span className="text-[11px] text-ink-500">Thử O con = O1, O cha = O3 → phát hiện chu trình.</span>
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
  const formRef = useRef<HTMLDivElement>(null)
  const [krId, setKrId] = useState('')
  const [form, setForm] = useState<any>({ confidence: 'medium', date: new Date().toISOString().slice(0, 10) })
  const [linkTask, setLinkTask] = useState('')
  const [drawer, setDrawer] = useState(false)
  if (!o) return <Forbidden reason="Không tìm thấy Objective." />
  const c = check('okr', 'read', o)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const krs = T('key_results').filter((k) => k.objective_id === o.id)
  const k = krs.find((x) => x.id === krId) ?? krs[0]
  const cyc = cycleOf(o)
  const locked = cyc?.status === 'closed' || o.status === 'closed'
  const plan = plannedProgress(o)
  const hist = T('checkins').filter((x) => krs.some((kk) => kk.id === x.kr_id)).sort((a, b) => (a.observed_at < b.observed_at ? 1 : -1))
  const linked = T('tasks').filter((t) => t.objective_id === o.id || krs.some((kk) => kk.id === t.kr_id))
  const projects = T('projects').filter((p) => p.goal_id && p.goal_id === o.goal_id)
  const [ot, ol] = oTone(o)
  const doCheckin = () => run(() => {
    if (!k) throw new ApiError(422, 'VALIDATION', 'Chọn KR.')
    if (locked) throw new ApiError(409, 'CYCLE_CLOSED', 'Chu kỳ đã đóng — không thể check-in.')
    if (me().id !== k.owner_id && !rolesOf(me()).has('COO') && !rolesOf(me()).has('CEO')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner KR check-in.')
    if (k.metric_mode !== 'milestone' && (form.actual === '' || form.actual === undefined || Number.isNaN(Number(form.actual)))) throw new ApiError(422, 'VALIDATION', 'Actual phải là số.', { actual: 'Bắt buộc' })
    insert('checkins', { kr_id: k.id, actual: k.metric_mode === 'milestone' ? null : Number(form.actual), milestone_score: form.milestone_score ? Number(form.milestone_score) : null, confidence: form.confidence, note: form.note ?? '', blocker: form.note ?? null, evidence: form.evidence ?? null, observed_at: new Date(form.date + 'T10:00:00').toISOString(), actor_id: me().id })
    if (k.metric_mode === 'milestone') k.milestone_score = Number(form.milestone_score ?? k.milestone_score); else k.current = Number(form.actual)
    k.confidence = form.confidence; k.version++
    audit('okr.checkin', 'key_results', k.id, null, { current: k.current, confidence: k.confidence })
    emit('okr.checkin', 'okr', o.id, { title: `Check-in KR "${k.title}"`, link: `/okrs/objectives/${o.id}`, recipients: [o.owner_id] })
    const prog = krProgress(k)
    if (prog !== null && plan !== null && (prog < plan * 0.8 || form.confidence === 'low')) {
      const key = `R06-KR:${k.id}:${cyc?.name}`
      if (!T('alerts').some((a) => a.dedupe_key === key && a.status !== 'closed')) {
        const rule = T('alert_rules').find((r) => r.code === 'R06-KR')
        const al = insert('alerts', { code: 'CB-' + String(T('alerts').length + 1).padStart(3, '0'), rule_id: rule?.id, title: `KR "${k.title}" thấp hơn đường kế hoạch (${prog.toFixed(1)}% < ${plan.toFixed(0)}%)`, severity: 'warning', status: 'open', owner_id: k.owner_id, department_id: o.department_id, dedupe_key: key, opened_at: nowIso(), ack_due_at: new Date(Date.now() + 864e5).toISOString(), resolve_due_at: new Date(Date.now() + 5 * 864e5).toISOString(), escalations: [], data_quality: 'valid', category: 'operations' })
        emit('okr.at_risk', 'alert', al.id, { title: al.title, link: `/risks/alerts/${al.id}`, recipients: [k.owner_id, o.owner_id], severity: 'warning' })
        toast('info', 'Đã tạo cảnh báo KR (một lần theo rule và kỳ).')
      }
    }
    persist()
  }, 'Đã lưu check-in (lịch sử append-only)')
  const autoUpdate = () => {
    if (!k?.metric_code) return toast('info', 'KR này chưa map metric tự động.')
    const s = sampleOf(k.metric_code, currentPeriod())
    if (!s || s.quality !== 'valid') return toast('err', `Nguồn ${k.metric_code} ${s ? s.quality : 'không có dữ liệu'} — không ghi (không ghi 0).`, '422 SOURCE_INVALID')
    const val = k.unit === 'tỷ VND' ? +(s.value / 1e9).toFixed(2) : s.value
    if (!confirm(`Preview: KR "${k.title}" ← ${val} ${k.unit} từ ${k.metric_code}. Ghi nhận?`)) return
    run(() => { insert('checkins', { kr_id: k.id, actual: val, confidence: k.confidence, note: `Tự động từ metric ${k.metric_code}`, observed_at: nowIso(), actor_id: me().id }); k.current = val; k.version++; persist() }, 'Đã cập nhật KR từ nguồn hợp lệ')
  }
  return (
    <div>
      <PageHeader ui="UI-03-02" title="Chi tiết Objective và check-in" subtitle={`${o.code} · ${o.title}`} actions={<><button className="btn-ghost" onClick={() => setDrawer(true)}>Chi tiết hồ sơ</button><button className="btn-primary" onClick={() => formRef.current?.scrollIntoView({ behavior: 'smooth' })}>Check-in</button></>} />
      {locked && <InfoBanner tone="warn">Chu kỳ đã đóng — dữ liệu bị khoá, không đổi target trái quyền.</InfoBanner>}
      <Grid>
        <Col>
          <Card title={`Objective ${o.code}`}>
            <div className="grid grid-cols-2 gap-4">
              <Kv label="Owner">{userName(o.owner_id)}</Kv><Kv label="Chu kỳ">{cyc?.name}</Kv>
              <div><div className="text-[10.5px] text-ink-500">Tiến độ</div><div className="mt-1"><BarCell v={objectiveProgress(o.id).value} /></div></div>
              <div><div className="text-[10.5px] text-ink-500">Trạng thái</div><div className="mt-1"><Pill tone={ot}>{ol}</Pill></div></div>
            </div>
            <div className="kicker mb-2 mt-5">Key Results</div>
            <div className="-mx-[18px]"><Table footer={false} rows={krs} cols={[{ key: 'title', label: 'Key Result', render: (x) => `KR${krs.indexOf(x) + 1} · ${x.title}` }, { key: 'a', label: 'Actual', render: (x) => (x.metric_mode === 'milestone' ? x.milestone_score ?? '—' : x.current ?? '—') }, { key: 't', label: 'Target', render: (x) => `${x.target ?? '—'}${x.unit === '%' ? '%' : ''}` }, { key: 'p', label: 'Tiến độ', render: (x) => <BarCell v={krProgress(x)} /> }, { key: 's', label: 'Trạng thái', render: (x) => { const [t, l] = krTone(x); return <Pill tone={t}>{l}</Pill> } }]} /></div>
            <div className="mt-3 border-t border-ink-200 pt-3"><ActionBar entity="objective" rec={o} /></div>
          </Card>
          <Card title="Sáng kiến và công việc">
            {projects.map((p) => <ListRow key={p.id} to={`/projects/${p.id}`} icon={Folder} title={`${p.code} · ${p.name}`} sub={`${deptName(p.department_id)} · PM ${userName(p.pm_id)}`} right={<StatusBadge s={p.status} />} />)}
            {linked.map((t) => <ListRow key={t.id} to={`/tasks/${t.id}`} icon={CheckSquare} tone="amber" title={`${t.code} · ${t.title}`} sub={`${deptName(t.department_id)} · hạn ${date(t.due_at).slice(0, 5)}`} right={<StatusBadge s={t.status} />} />)}
            {!projects.length && !linked.length && <p className="text-[12px] text-ink-500">Chưa liên kết việc/dự án.</p>}
            <div className="mt-3 flex gap-2"><select className="input" value={linkTask} onChange={(e) => setLinkTask(e.target.value)}><option value="">Gắn công việc có sẵn…</option>{scoped('task', T('tasks')).filter((t) => !t.objective_id).map((t) => <option key={t.id} value={t.id}>{t.code} {t.title}</option>)}</select><button className="btn-ghost" onClick={() => run(() => { const t = find('tasks', linkTask); if (!t) throw new ApiError(422, 'VALIDATION', 'Chọn việc.'); t.objective_id = o.id; t.version++; persist() }, 'Đã liên kết')}>Liên kết</button></div>
            <p className="mt-2 text-[11px] text-ink-500">Quản lý tiến độ nhưng không tự suy ra actual từ số việc (CC03.13).</p>
          </Card>
        </Col>
        <Col>
          <div ref={formRef}><Card title="Cập nhật Key Result">
            <div className="space-y-3">
              <Field label="Key Result"><select className="input" value={k?.id ?? ''} onChange={(e) => setKrId(e.target.value)}>{krs.map((x, i) => <option key={x.id} value={x.id}>KR{i + 1} · {x.title}</option>)}</select></Field>
              <div className="grid grid-cols-2 gap-3">
                {k?.metric_mode === 'milestone'
                  ? <Field label="Điểm mốc (0–1) *"><select className="input" value={form.milestone_score ?? ''} onChange={(e) => setForm({ ...form, milestone_score: e.target.value })}><option value="">—</option><option>0</option><option>0.5</option><option>1</option></select></Field>
                  : <Field label="Actual *"><input className="input" type="number" placeholder={String(k?.current ?? '')} value={form.actual ?? ''} onChange={(e) => setForm({ ...form, actual: e.target.value })} /></Field>}
                <Field label="Target"><input className="input" readOnly value={`${k?.target ?? '—'} ${k?.unit ?? ''}`} /></Field>
                <Field label="Mức tự tin"><select className="input" value={form.confidence} onChange={(e) => setForm({ ...form, confidence: e.target.value })}><option value="high">Cao</option><option value="medium">Trung bình</option><option value="low">Thấp</option></select></Field>
                <Field label="Ngày check-in"><input className="input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
              </div>
              <Field label="Nguyên nhân / trở ngại"><textarea className="input" value={form.note ?? ''} placeholder="Đầu việc cần phối hợp liên phòng…" onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
              <div className="flex gap-2"><button className="btn-primary" disabled={locked} onClick={doCheckin}>Lưu check-in</button>{k?.metric_code && <button className="btn-ghost" onClick={autoUpdate}>Lấy từ metric</button>}</div>
            </div>
          </Card></div>
          <Card title="Lịch sử check-in">
            {hist.length ? <Timeline items={hist.slice(0, 6).map((h) => ({ title: `${date(h.observed_at).slice(0, 5)} · ${h.actual ?? h.milestone_score ?? '—'}${find('key_results', h.kr_id)?.unit === '%' ? '%' : ''}`, sub: `${userName(h.actor_id)} · ${CONF[h.confidence] ?? '—'} · ${find('key_results', h.kr_id)?.title ?? ''}` }))} /> : <p className="text-[12px] text-ink-500">Chưa có check-in.</p>}
          </Card>
        </Col>
      </Grid>
      {drawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#5f6f65]/45" onClick={() => setDrawer(false)}>
          <div className="h-full w-full max-w-[450px] overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between"><h2 className="text-[20px] font-bold">Chi tiết hồ sơ</h2><button className="text-ink-500" onClick={() => setDrawer(false)} aria-label="Đóng">✕</button></div>
            <div className="mt-4 grid grid-cols-2 gap-4"><Kv label="Nguồn">Chi tiết Objective và check-in</Kv><Kv label="Trạng thái"><Pill tone="blue">Đang xem</Pill></Kv><Kv label="Cập nhật">{dt(o.updated_at)}</Kv><Kv label="Phạm vi">Theo quyền</Kv></div>
            <div className="kicker mb-3 mt-6">Dữ liệu và lịch sử</div>
            <History rec={o} />
            <button className="btn-ghost mt-5" onClick={() => setDrawer(false)}>Đóng</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------- UI-03-03 ----------------
export function OkrNew() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const cycles = T('okr_cycles').filter((c) => c.status !== 'closed')
  const [o, setO] = useState<any>({ cycle_id: cycles.find((c) => c.status === 'registration')?.id ?? cycles[0]?.id, scope_type: rolesOf(u).has('HEAD') || rolesOf(u).has('COO') ? 'department' : 'individual', department_id: u.department_id, owner_id: u.id, title: '' })
  const [krs, setKrs] = useState<any[]>([{ title: '', metric_mode: 'number', direction: 'increase', baseline: '', target: '', unit: '%', weight: 40, owner_id: u.id }])
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [check2, setCheck2] = useState(false)
  const parents = scoped('okr', T('objectives')).filter((x) => x.scope_type !== 'individual' && x.status !== 'closed')
  const totalW = krs.reduce((s, k) => s + Number(k.weight || 0), 0)
  const validate = () => {
    const f: Record<string, string> = {}
    if (!o.title?.trim()) f.title = 'Bắt buộc'
    if (!o.owner_id) f.owner = 'Bắt buộc'
    if (o.scope_type === 'company' && !rolesOf(u).has('CEO') && !rolesOf(u).has('COO')) f.scope_type = 'Chỉ CEO/COO tạo OKR công ty'
    if (o.scope_type === 'department' && !(rolesOf(u).has('HEAD') || rolesOf(u).has('COO') || rolesOf(u).has('CEO'))) f.scope_type = 'Chỉ trưởng phòng đăng ký OKR phòng ban'
    if (o.scope_type === 'individual' && o.department_id !== u.department_id && !rolesOf(u).has('COO')) f.department_id = 'OKR cá nhân phải thuộc đơn vị của bạn'
    krs.forEach((k, i) => {
      if (!k.title.trim()) f[`kr${i}`] = 'KR cần tên'
      else if (k.metric_mode === 'number' && (k.baseline === '' || k.target === '' || !k.unit)) f[`kr${i}`] = 'KR định lượng cần baseline/target/đơn vị'
      else if (k.metric_mode === 'number' && Number(k.baseline) === Number(k.target) && !k.rubric) f[`kr${i}`] = 'target = baseline cần rubric'
    })
    setErrs(f); return f
  }
  const save = (submit: boolean) => {
    const f = validate()
    if (Object.keys(f).length) { if (submit) setCheck2(true); else toast('err', 'Vui lòng sửa các trường được đánh dấu.', '422 VALIDATION'); return }
    run(() => {
      const code = (o.scope_type === 'company' ? 'O' : o.scope_type === 'department' ? 'OD' : 'OI') + (T('objectives').length + 1)
      const obj = insert('objectives', { ...o, code, status: 'draft', version_no: 1, parent_id: o.parent_id || null })
      krs.forEach((k) => insert('key_results', { ...k, objective_id: obj.id, baseline: k.metric_mode === 'number' ? Number(k.baseline) : null, target: k.metric_mode === 'number' ? Number(k.target) : null, current: null, weight: Number(k.weight || 1), confidence: 'medium' }))
      audit('objective.create', 'objectives', obj.id, null, obj); persist()
      if (submit) M.transition('objective', obj.id, 'submit', { expected_version: obj.version })
      nav(`/okrs/objectives/${obj.id}`)
    }, submit ? 'Đã tạo và gửi duyệt OKR' : 'Đã lưu nháp OKR')
  }
  const upd = (i: number, p: any) => setKrs(krs.map((x, j) => (j === i ? { ...x, ...p } : x)))
  return (
    <div>
      <PageHeader ui="UI-03-03" title="Đăng ký OKRs" subtitle="Tạo Objective và Key Result liên kết" actions={<button className="btn-primary" onClick={() => save(true)}>Gửi duyệt</button>} />
      <Grid>
        <Card title="Thông tin Objective">
          <div className="space-y-3">
            <Field label="Objective *" error={errs.title}><input className="input" value={o.title} placeholder="Nâng cao hiệu quả vận hành toàn công ty" onChange={(e) => setO({ ...o, title: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cấp mục tiêu" error={errs.scope_type}><select className="input" value={o.scope_type} onChange={(e) => setO({ ...o, scope_type: e.target.value })}><option value="company">Công ty</option><option value="department">Phòng ban</option><option value="individual">Cá nhân</option></select></Field>
              <Field label="Chu kỳ"><select className="input" value={o.cycle_id} onChange={(e) => setO({ ...o, cycle_id: e.target.value })}>{cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
              <Field label="Owner *" error={errs.owner}><UserSelect value={o.owner_id} onChange={(v) => setO({ ...o, owner_id: v })} /></Field>
              <Field label="Liên kết mục tiêu"><select className="input" value={o.parent_id ?? ''} onChange={(e) => setO({ ...o, parent_id: e.target.value })}><option value="">—</option>{parents.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.scope_type === 'company' ? 'Cấp công ty' : deptName(p.department_id)}</option>)}</select></Field>
              <Field label="Đơn vị" error={errs.department_id}><DeptSelect value={o.department_id} onChange={(v) => setO({ ...o, department_id: v })} allowEmpty={false} /></Field>
            </div>
          </div>
          <div className="kicker mb-2 mt-5">Key Results</div>
          <div className="overflow-x-auto"><table className="min-w-full"><thead className="bg-[#f4f6f4]"><tr>{['Key Result', 'Baseline', 'Target', 'Đơn vị', 'Trọng số', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>
            {krs.map((k, i) => (
              <tr key={i} className={`border-b border-ink-200 ${errs[`kr${i}`] ? 'bg-errc-bg' : ''}`}>
                <td className="td"><input className="input h-8" value={k.title} onChange={(e) => upd(i, { title: e.target.value })} placeholder="Hoàn thành đúng hạn" />{errs[`kr${i}`] && <div className="mt-1 text-[11px] text-errc-fg">{errs[`kr${i}`]}</div>}</td>
                <td className="td w-24"><input className="input h-8" type="number" value={k.baseline} onChange={(e) => upd(i, { baseline: e.target.value })} /></td>
                <td className="td w-24"><input className="input h-8" type="number" value={k.target} onChange={(e) => upd(i, { target: e.target.value })} /></td>
                <td className="td w-20"><input className="input h-8" value={k.unit} onChange={(e) => upd(i, { unit: e.target.value })} /></td>
                <td className="td w-20"><input className="input h-8" type="number" value={k.weight} onChange={(e) => upd(i, { weight: e.target.value })} /></td>
                <td className="td w-24"><select className="input h-8 text-[11px]" value={k.direction} onChange={(e) => upd(i, { direction: e.target.value })}><option value="increase">Tăng</option><option value="decrease">Giảm</option></select>{krs.length > 1 && <button className="mt-1 text-[11px] text-errc-fg" onClick={() => setKrs(krs.filter((_, j) => j !== i))}>Xoá</button>}</td>
              </tr>
            ))}
          </tbody></table></div>
          <button className="btn-ghost mt-3" onClick={() => setKrs([...krs, { title: '', metric_mode: 'number', direction: 'increase', baseline: '', target: '', unit: '%', weight: 0, owner_id: u.id }])}><Plus size={14} />Thêm KR</button>
          <div className="mt-3"><InfoBanner tone={totalW === 100 ? 'info' : 'warn'}>Tổng trọng số {totalW}%. Không tự chuyển kết quả OKRs thành lương.</InfoBanner></div>
        </Card>
        <Card title="Xem trước">
          <div className="grid grid-cols-2 gap-4"><Kv label="Objective">{o.title || '—'}</Kv><Kv label="Trạng thái"><Pill tone="amber">Bản nháp</Pill></Kv><Kv label="KR">{krs.length}</Kv><Kv label="Owner">{userName(o.owner_id)}</Kv></div>
          <div className="mt-3 space-y-1">{krs.map((k, i) => <div key={i} className="flex items-center gap-3 text-[12px]"><span className="w-10">KR{i + 1}</span><div className="h-[7px] flex-1 overflow-hidden rounded-full bg-[#e7f2e8]"><div className="h-full rounded-full bg-[#c98b2c]" style={{ width: `${Math.min(100, Number(k.weight || 0))}%` }} /></div><b className="w-10 text-right">{k.weight || 0}%</b></div>)}</div>
          <div className="kicker mb-3 mt-5">Luồng duyệt</div>
          <Timeline items={[{ title: userName(o.owner_id), sub: 'Soạn thảo' }, { title: o.scope_type === 'company' ? 'CEO' : o.scope_type === 'department' ? 'COO' : 'Quản lý trực tiếp', sub: 'Chờ gửi', done: false }, { title: 'Công bố', sub: 'Sau duyệt', done: false }]} />
          <div className="mt-4 flex gap-2"><button className="btn-ghost" onClick={() => save(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => save(true)}>Gửi duyệt</button></div>
        </Card>
      </Grid>
      <Modal open={check2} onClose={() => setCheck2(false)} title="Kiểm tra thông tin" footer={<><button className="btn-ghost" onClick={() => setCheck2(false)}>Quay lại</button><button className="btn-ghost" disabled>Gửi</button></>}>
        <div className="space-y-3">
          <Field label="Objective *" error={errs.title}><input className="input" value={o.title} placeholder="Chưa nhập" onChange={(e) => setO({ ...o, title: e.target.value })} /></Field>
          <Field label="Người phụ trách *" error={errs.owner}><UserSelect value={o.owner_id} onChange={(v) => setO({ ...o, owner_id: v })} /></Field>
          {Object.entries(errs).filter(([k2]) => k2.startsWith('kr')).map(([k2, v]) => <div key={k2} className="text-[11.5px] text-errc-fg">KR{Number(k2.slice(2)) + 1}: {v}</div>)}
          <InfoBanner tone="danger">Bổ sung các trường bắt buộc trước khi gửi.</InfoBanner>
        </div>
      </Modal>
    </div>
  )
}

// ---------------- UI-03-04 ----------------
export function OkrReview() {
  useDB()
  const cycles = T('okr_cycles')
  const [cyc, setCyc] = useState(cycles.find((c) => c.status === 'active')?.id ?? cycles[0]?.id)
  const [tab, setTab] = useState('pending')
  const [note, setNote] = useState('')
  const [rub, setRub] = useState({ evidence: true, checkin: false, manager: false })
  const [newC, setNewC] = useState<any>(null)
  const objs = scoped('okr', T('objectives')).filter((o) => o.cycle_id === cyc)
  const c = find('okr_cycles', cyc)
  const canManage = rolesOf(me()).has('CEO') || rolesOf(me()).has('COO')
  const allKrs = T('key_results').filter((k) => objs.some((o) => o.id === k.objective_id))
  const withCk = allKrs.filter((k) => T('checkins').some((x) => x.kr_id === k.id))
  if (!c) return <Empty text="Tổ chức chưa có chu kỳ OKR." />
  const oScore = (o: Rec) => { const ks = allKrs.filter((k) => k.objective_id === o.id); const sc = ks.map((k) => T('kr_scores').find((s) => s.kr_id === k.id)?.final_score).filter((v): v is number => v != null); return sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null }
  const lists: Record<string, Rec[]> = { pending: objs.filter((o) => ['active', 'submitted'].includes(o.status)), approved: objs.filter((o) => ['approved', 'reviewed'].includes(o.status)), returned: objs.filter((o) => o.status === 'returned' || o.status === 'draft'), closed: objs.filter((o) => o.status === 'closed') }
  const scores = objs.map(oScore).filter((v): v is number => v != null)
  const scoreAll = () => run(() => {
    if (!canManage) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    allKrs.forEach((k) => { if (T('kr_scores').some((s) => s.kr_id === k.id)) return; const p = krProgress(k); const raw = p === null ? null : Math.max(0, Math.min(1, p / 100)); insert('kr_scores', { kr_id: k.id, rule_version: 'OKR-SCORE-v1', raw_score: raw, final_score: raw, reviewer_id: me().id, reason: raw === null ? 'Chưa đủ dữ liệu — cần review thủ công' : 'Theo quy tắc' }) })
    persist()
  }, 'Đã tính điểm theo quy tắc OKR-SCORE-v1 (KR chưa đo để trống)')
  const closeCycle = () => run(() => {
    if (!canManage) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO đóng chu kỳ.')
    const un = allKrs.filter((k) => !T('kr_scores').some((s) => s.kr_id === k.id))
    if (un.length) throw new ApiError(422, 'UNSCORED', `Còn ${un.length} KR chưa chấm điểm cuối kỳ — bấm "Tính điểm" trước.`)
    c.status = 'closed'; c.version++; c.closed_at = nowIso(); objs.forEach((o) => { if (o.status === 'active') o.status = 'reviewed' })
    audit('okr_cycle.close', 'okr_cycles', c.id, { status: 'active' }, { status: 'closed' }); persist()
  }, 'Đã đóng chu kỳ và xuất bản kết quả')
  return (
    <div>
      <PageHeader ui="UI-03-04" title="Review và kết thúc chu kỳ" subtitle="Review chất lượng, kết quả và đóng chu kỳ" actions={<>{canManage && <button className="btn-ghost" onClick={() => setNewC({ type: 'quarter' })}>Tạo chu kỳ</button>}{canManage && c.status !== 'closed' && <button className="btn-ghost" onClick={scoreAll}>Tính điểm</button>}<button className="btn-primary" disabled={!canManage || c.status === 'closed'} onClick={closeCycle}>Kết thúc chu kỳ</button></>} />
      <KpiRow>
        <Kpi label="Objective đã duyệt" value={objs.filter((o) => !['draft', 'returned', 'submitted'].includes(o.status)).length} sub={`Chu kỳ ${c.name}`} />
        <Kpi label="KR đã check-in" value={`${withCk.length}/${allKrs.length}`} sub={`${allKrs.length - withCk.length} chưa cập nhật`} />
        <Kpi label="Chờ review" value={lists.pending.length} sub="Chưa đóng kỳ" />
        <Kpi label="Điểm minh họa" value={scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2).replace('.', ',') : '—'} sub="Không dùng tính lương" />
      </KpiRow>
      <Card title="Danh sách review" pad={false} className="mb-4">
        <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'pending', label: 'Chờ review' }, { key: 'approved', label: 'Đã duyệt' }, { key: 'returned', label: 'Trả lại' }, { key: 'closed', label: 'Đóng kỳ' }]} />
          <Filters><FilterChip>Tất cả đơn vị</FilterChip><label className="relative"><FilterChip>{c.name}</FilterChip><select className="absolute inset-0 opacity-0" value={cyc} onChange={(e) => setCyc(e.target.value)}>{cycles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></Filters></div>
        <Table rows={lists[tab]} empty="Không có Objective." cols={[{ key: 'title', label: 'Objective', render: (o) => `${o.code} · ${o.title}` }, { key: 'owner', label: 'Owner', render: (o) => (o.scope_type === 'company' ? userName(o.owner_id) : deptName(o.department_id)) }, { key: 'p', label: 'Tiến độ', render: (o) => <BarCell v={objectiveProgress(o.id).value} /> }, { key: 'sc', label: 'Điểm', render: (o) => { const s = oScore(o); return s == null ? '—' : s.toFixed(2).replace('.', ',') } }, { key: 'st', label: 'Trạng thái', render: (o) => (objectiveProgress(o.id).coverage < 100 ? <Pill tone="amber">Cần bổ sung</Pill> : <StatusBadge s={o.status === 'active' ? 'pending' : o.status} />) }]} />
      </Card>
      <Grid cols="1-1">
        <Card title="Rubric review">
          <Check checked={rub.evidence} onChange={(v) => setRub({ ...rub, evidence: v })} title="Có bằng chứng kết quả" sub="Nguồn actual đã xác minh" />
          <Check checked={rub.checkin} onChange={(v) => setRub({ ...rub, checkin: v })} title="Đủ check-in và giải thích" sub={`${allKrs.length - withCk.length} KR cần bổ sung`} />
          <Check checked={rub.manager} onChange={(v) => setRub({ ...rub, manager: v })} title="Xác nhận của người quản lý" sub="Chưa hoàn thành" />
        </Card>
        <Card title="Nhận xét và hoàn tất">
          <Field label="Lý do trả lại / ghi chú"><textarea className="input" value={note} placeholder="Bổ sung nguồn dữ liệu và phương án hành động." onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="mt-3 flex gap-2">
            <button className="btn-danger" onClick={() => run(() => { if (!note.trim()) throw new ApiError(422, 'REASON_REQUIRED', 'Trả lại cần lý do.'); const o = lists.pending.find((x) => x.status === 'submitted'); if (!o) throw new ApiError(409, 'NONE', 'Không có Objective ở trạng thái chờ duyệt để trả lại.'); M.transition('objective', o.id, 'return', { expected_version: o.version, reason: note }) }, 'Đã trả lại Objective')}>Trả lại</button>
            <button className="btn-primary" onClick={() => run(() => { if (!rub.evidence || !rub.checkin || !rub.manager) throw new ApiError(422, 'RUBRIC', 'Rubric chưa đạt đủ 3 tiêu chí.'); const o = lists.pending.find((x) => x.status === 'active' && x.owner_id !== me().id); if (!o) throw new ApiError(409, 'NONE', 'Không có Objective đang chạy để chốt review.'); M.transition('objective', o.id, 'review', { expected_version: o.version }) }, 'Đã xác nhận review')}>Xác nhận review</button>
          </div>
        </Card>
      </Grid>
      <Modal open={!!newC} onClose={() => setNewC(null)} title="Tạo chu kỳ OKR" footer={<><button className="btn-ghost" onClick={() => setNewC(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!newC.name || !newC.start_date || !newC.end_date) throw new ApiError(422, 'VALIDATION', 'Cần tên, ngày bắt đầu, kết thúc.')
        if (newC.end_date <= newC.start_date) throw new ApiError(422, 'VALIDATION', 'Ngày kết thúc phải sau ngày bắt đầu.')
        const ov = T('okr_cycles').find((x) => x.type === newC.type && !(newC.end_date < x.start_date || newC.start_date > x.end_date))
        if (ov) throw new ApiError(422, 'OVERLAP', `Chồng lấn với chu kỳ ${ov.name} cùng phạm vi.`)
        insert('okr_cycles', { ...newC, scope: 'company', status: 'registration', checkin_cadence: 'weekly' }); persist(); setNewC(null)
      }, 'Đã tạo chu kỳ')}>Tạo</button></>}>
        {newC && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên"><input className="input" value={newC.name ?? ''} placeholder="Q2/2027" onChange={(e) => setNewC({ ...newC, name: e.target.value })} /></Field></div><Field label="Loại"><select className="input" value={newC.type} onChange={(e) => setNewC({ ...newC, type: e.target.value })}><option value="year">Năm</option><option value="quarter">Quý</option><option value="month">Tháng</option></select></Field><Field label="Hạn đăng ký"><input className="input" type="date" value={newC.register_deadline ?? ''} onChange={(e) => setNewC({ ...newC, register_deadline: e.target.value })} /></Field><Field label="Bắt đầu"><input className="input" type="date" value={newC.start_date ?? ''} onChange={(e) => setNewC({ ...newC, start_date: e.target.value })} /></Field><Field label="Kết thúc"><input className="input" type="date" value={newC.end_date ?? ''} onChange={(e) => setNewC({ ...newC, end_date: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}
