import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Calendar, CheckSquare, FileText, Plus, Sparkles } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, withIdempotency, type Rec } from '../lib/db'
import { check, me, rolesOf, scoped, userName, activeUsers, deptName } from '../lib/rbac'
import { date, dt, time } from '../lib/format'
import { emit } from '../lib/events'
import * as M from '../lib/machines'
import { ActionBar, Card, Col, Field, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, StatusBadge, Table, Tabs, Timeline, toast, UserSelect, Kv, Filters, SearchChip, FilterChip } from '../components/ui'
import { BarCell } from './Dashboard'

function overlaps(a: Rec, b: Rec) { return Date.parse(a.start_at) < Date.parse(b.end_at) && Date.parse(b.start_at) < Date.parse(a.end_at) }
const keyOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
const agendaTimes = (m: Rec) => { let t = Date.parse(m.start_at); return (m.agenda ?? []).map((a: any) => { const s = t; t += (a.minutes ?? 15) * 60000; return { ...a, at: new Date(s).toISOString() } }) }
const decisionTasks = (d: Rec) => T('tasks').filter((t) => t.source?.id === d.id || (t.source?.meeting_id && t.source.meeting_id === d.meeting_id))
const execPct = (d: Rec) => { const ts = decisionTasks(d); if (!ts.length) return d.status === 'implemented' ? 100 : null; return ts.reduce((s, t) => s + (t.status === 'completed' ? 100 : t.progress ?? 0), 0) / ts.length }

// ---------------- UI-08-01 ----------------
export function MeetingList() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('cal')
  const [offset, setOffset] = useState(0)
  const [f, setF] = useState<any>(null)
  const rows = scoped('meeting', T('meetings')).sort((a, b) => (a.start_at < b.start_at ? -1 : 1))
  const upcoming = rows.filter((m) => Date.parse(m.end_at) > Date.now() - 3 * 3600e3).slice(0, 3)
  const next = upcoming[0] ?? rows[rows.length - 1]
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + offset)
  const y = base.getFullYear(), mo = base.getMonth()
  const first = (new Date(y, mo, 1).getDay() + 6) % 7, days = new Date(y, mo + 1, 0).getDate()
  const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => i - first + 1)
  const today = keyOf(new Date().toISOString())
  const create = () => run(() => {
    if (!f.title || !f.start || !f.end || !f.chair_id) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, giờ bắt đầu/kết thúc và chủ trì.')
    if (f.end <= f.start) throw new ApiError(422, 'VALIDATION', 'Giờ kết thúc phải sau giờ bắt đầu.')
    const start_at = new Date(f.start).toISOString(), end_at = new Date(f.end).toISOString()
    const clash = T('meetings').filter((m) => m.status !== 'cancelled' && overlaps(m, { start_at, end_at }) && m.attendees.some((a: any) => [...(f.attendees ?? []), f.chair_id].includes(a.user_id)))
    if (clash.length && !f.force) { setF({ ...f, clash: clash.map((c) => c.title) }); throw new ApiError(409, 'SCHEDULE_CONFLICT', `Trùng lịch với: ${clash.map((c) => c.title).join(', ')}. Bấm lại để vẫn tạo.`) }
    const m = insert('meetings', { code: 'MT-' + String(T('meetings').length).padStart(3, '0'), title: f.title, start_at, end_at, location: f.location, chair_id: f.chair_id, status: 'scheduled', attendees: (f.attendees ?? []).map((u: string) => ({ user_id: u, rsvp: 'pending' })), agenda: [], documents: [], minutes: { status: 'draft', content: '' }, actions: [], timezone: 'Asia/Ho_Chi_Minh' })
    emit('meeting.invited', 'meeting', m.id, { title: `Mời họp: ${m.title} (${dt(start_at)})`, link: `/meetings/${m.id}`, recipients: f.attendees }); persist(); setF(null); nav(`/meetings/${m.id}`)
  }, 'Đã tạo cuộc họp và gửi lời mời')
  const genRecurring = (tpl: Rec) => run(() => {
    const nx = new Date(); nx.setDate(nx.getDate() + ((8 - nx.getDay()) % 7 || 7)); nx.setHours(8, 0, 0, 0)
    const key = `${tpl.code}:${nx.toISOString().slice(0, 10)}`
    if (T('meetings').some((m) => m.instance_key === key)) throw new ApiError(409, 'DUPLICATE_INSTANCE', 'Instance cho ngày này đã tồn tại.')
    insert('meetings', { code: 'MT-' + String(T('meetings').length).padStart(3, '0'), title: `${tpl.title} — ${date(nx.toISOString())}`, start_at: nx.toISOString(), end_at: new Date(nx.getTime() + 2 * 3600e3).toISOString(), location: 'Phòng họp tầng 3', chair_id: T('users').find((u) => u.code === 'coo')!.id, status: 'scheduled', recurrence_key: tpl.code, instance_key: key, attendees: tpl.members.map((u: string) => ({ user_id: u, rsvp: 'pending' })), agenda: [], documents: [], minutes: { status: 'draft', content: '' }, actions: [] }); persist()
  }, 'Đã sinh cuộc họp định kỳ tiếp theo (instance duy nhất)')
  return (
    <div>
      <PageHeader ui="UI-08-01" title="Lịch và danh sách cuộc họp" subtitle={`Lịch họp · Tháng ${mo + 1}/${y}`} actions={<button className="btn-primary" onClick={() => setF({ attendees: [], chair_id: me().id })}><Plus size={14} />Tạo cuộc họp</button>} />
      <Grid>
        <Card title={`Tháng ${mo + 1}, ${y}`} meta={<span className="flex gap-1"><button onClick={() => setOffset(offset - 1)} aria-label="Tháng trước">‹</button><button onClick={() => setOffset(0)}>Hôm nay</button><button onClick={() => setOffset(offset + 1)} aria-label="Tháng sau">›</button></span>}>
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'cal', label: 'Lịch' }, { key: 'list', label: 'Danh sách' }, { key: 'rec', label: 'Định kỳ' }]} />
          {tab === 'cal' && <div className="overflow-x-auto"><div className="grid min-w-[620px] grid-cols-7 border-l border-t border-ink-200">
            {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} className="border-b border-r border-ink-200 bg-[#f4f6f4] py-2 text-center text-[11px] font-semibold text-ink-600">{d}</div>)}
            {cells.map((d, i) => { const k = d > 0 && d <= days ? `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''; const ms = k ? rows.filter((m) => keyOf(m.start_at) === k) : []; return (
              <div key={i} className={`min-h-[86px] border-b border-r border-ink-200 p-1.5 ${k === today ? 'bg-[#e8f1ea]' : 'bg-white'}`}>{k && <div className="text-[11.5px] font-semibold">{d}</div>}{ms.map((m) => <Link key={m.id} to={`/meetings/${m.id}`} className={`mt-1 block truncate rounded px-1 py-0.5 text-[9.5px] ${k === today ? 'bg-warnc-bg text-warnc-fg' : 'bg-[#e4efe6] text-brand-700'}`}>{m.title}</Link>)}</div>) })}
          </div></div>}
          {tab === 'list' && <div className="-mx-[18px]"><Table rows={[...rows].reverse()} onRow={(m) => nav(`/meetings/${m.id}`)} cols={[{ key: 't', label: 'Cuộc họp', render: (m) => `${m.code} · ${m.title}` }, { key: 's', label: 'Thời gian', render: (m) => dt(m.start_at), sort: (m) => m.start_at }, { key: 'c', label: 'Chủ trì', render: (m) => userName(m.chair_id) }, { key: 'min', label: 'Biên bản', render: (m) => (m.minutes?.status === 'confirmed' ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Bản nháp</Pill>) }]} /></div>}
          {tab === 'rec' && T('meeting_templates').map((t) => <div key={t.id} className="rounded-lg border border-ink-200 p-4"><b className="text-[13px]">{t.title}</b><div className="mt-1 text-[11.5px] text-ink-500">{t.rrule} · Ngoại lệ: {t.exceptions.join(', ')}</div><button className="btn-ghost mt-3" onClick={() => genRecurring(t)}>Sinh cuộc họp tuần tới</button></div>)}
        </Card>
        <Col>
          <Card title="Cuộc họp sắp tới">{upcoming.map((m) => <ListRow key={m.id} to={`/meetings/${m.id}`} icon={Calendar} tone={m.attendees.every((a: any) => a.rsvp === 'yes') ? 'green' : 'amber'} title={m.title} sub={`${date(m.start_at).slice(0, 5)} · ${time(m.start_at)}–${time(m.end_at)}`} right={m.recurrence_key ? <Pill tone="blue">Định kỳ</Pill> : m.attendees.every((a: any) => a.rsvp === 'yes') ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Chờ xác nhận</Pill>} />)}{!upcoming.length && <p className="text-[12px] text-ink-500">Không có cuộc họp sắp tới.</p>}</Card>
          {next && <Card title={`Agenda · ${next.title.split(' — ')[0]}`}>
            {next.agenda?.length ? <Timeline items={agendaTimes(next).map((a: any) => ({ title: `${time(a.at)} · ${a.title}`, sub: `${userName(a.owner_id).split(' ').slice(-2).join(' ')} · ${a.minutes} phút` }))} /> : <p className="text-[12px] text-ink-500">Chưa có chương trình.</p>}
            <Link to={`/meetings/${next.id}`} className="btn-primary mt-4">Mở cuộc họp</Link>
          </Card>}
        </Col>
      </Grid>
      <Modal open={!!f} onClose={() => setF(null)} title="Tạo cuộc họp" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => { if (f.clash) f.force = true; create() }}>{f?.clash ? 'Vẫn tạo dù trùng lịch' : 'Tạo'}</button></>}>
        {f && <div className="grid grid-cols-2 gap-3">
          {f.clash && <div className="col-span-2"><InfoBanner tone="warn">Trùng lịch: {f.clash.join(', ')}</InfoBanner></div>}
          <div className="col-span-2"><Field label="Tiêu đề *"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value, clash: null, force: false })} /></Field></div>
          <Field label="Bắt đầu (giờ VN) *"><input className="input" type="datetime-local" value={f.start ?? ''} onChange={(e) => setF({ ...f, start: e.target.value, clash: null, force: false })} /></Field>
          <Field label="Kết thúc *"><input className="input" type="datetime-local" value={f.end ?? ''} onChange={(e) => setF({ ...f, end: e.target.value, clash: null, force: false })} /></Field>
          <Field label="Phòng / link"><input className="input" value={f.location ?? ''} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
          <Field label="Chủ trì *"><UserSelect value={f.chair_id} onChange={(v) => setF({ ...f, chair_id: v })} /></Field>
          <div className="col-span-2"><Field label="Thành phần"><select multiple className="input h-28" value={f.attendees} onChange={(e) => setF({ ...f, attendees: Array.from(e.target.selectedOptions).map((o) => o.value), clash: null, force: false })}>{activeUsers().map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></Field></div>
        </div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-08-02 ----------------
export function MeetingWorkspace() {
  useDB()
  const { id } = useParams()
  const m = find('meetings', id)
  const [tab, setTab] = useState('min')
  const [preview, setPreview] = useState<any[] | null>(null)
  const [ai, setAi] = useState<any>(null)
  if (!m) return <Forbidden reason="Không tìm thấy cuộc họp." />
  const c = check('meeting', 'read', m)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const u = me()
  const isChair = u.id === m.chair_id || u.id === m.secretary_id || rolesOf(u).has('COO')
  const locked = m.minutes?.status === 'confirmed'
  const carried = T('tasks').filter((t) => t.source?.meeting_id && t.source.meeting_id !== m.id && m.recurrence_key && T('meetings').find((x) => x.id === t.source.meeting_id)?.recurrence_key === m.recurrence_key && !['completed', 'cancelled'].includes(t.status))
  const decisions = T('decisions').filter((d) => d.meeting_id === m.id)
  const confirmMinutes = () => run(() => {
    if (u.id !== m.minutes.confirmer_id && u.id !== m.chair_id) throw new ApiError(403, 'FORBIDDEN', 'Chỉ người xác nhận/chủ trì xác nhận biên bản.')
    if (!m.minutes.content?.trim()) throw new ApiError(422, 'VALIDATION', 'Biên bản cần nội dung.')
    m.minutes = { ...m.minutes, status: 'confirmed', confirmed_at: nowIso(), confirmed_by: u.id }; m.version++
    audit('meeting.minutes.confirm', 'meetings', m.id, { status: 'draft' }, { status: 'confirmed' })
    emit('meeting.confirmed', 'meeting', m.id, { title: `Biên bản "${m.title}" đã xác nhận — ${m.actions.length} kết luận chờ tạo việc`, link: `/meetings/${m.id}`, recipients: [m.chair_id, m.secretary_id] }); persist()
  }, 'Biên bản đã khoá — có thể chuyển kết luận thành việc')
  const buildPreview = () => { if (!locked) return toast('err', 'Biên bản draft không được giao việc — cần xác nhận trước.', '422 MINUTES_NOT_CONFIRMED'); setPreview(m.actions.map((a: any) => ({ ...a, exists: T('tasks').find((t) => t.source?.action_key === `${m.id}:${a.key}`) }))) }
  const createTasks = () => run(() => {
    let created = 0
    preview!.forEach((a) => withIdempotency(`meeting:${m.id}:action:${a.key}`, '/meetings/actions/convert', { key: a.key }, () => {
      if (T('tasks').some((t) => t.source?.action_key === `${m.id}:${a.key}`)) return { skipped: true }
      if (!a.owner_id || !a.due_at) throw new ApiError(422, 'VALIDATION', `Kết luận "${a.title}" thiếu owner/deadline.`)
      const t = insert('tasks', { code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), title: a.title, department_id: a.department_id ?? find('users', a.owner_id)?.department_id, owner_id: a.owner_id, reviewer_id: a.reviewer_id, status: 'draft', priority: 'P1', due_at: a.due_at, original_due_at: a.due_at, acceptance: [{ text: a.acceptance, required: true, evidence: null }], contributors: [], progress: 0, source: { type: 'meeting', id: m.id, meeting_id: m.id, action_key: `${m.id}:${a.key}`, label: m.code } })
      M.transition('task', t.id, 'assign', { expected_version: t.version }); created++; return { id: t.id }
    }))
    persist(); setPreview(null); toast('ok', created ? `Đã tạo ${created} việc từ kết luận` : 'Không tạo thêm — các kết luận đã có việc (idempotent)')
  })
  return (
    <div>
      <PageHeader ui="UI-08-02" title="Workspace cuộc họp" subtitle={`Meeting ${m.code} · ${m.title} · ${date(m.start_at)}`} actions={locked ? <button className="btn-primary" onClick={buildPreview}>Tạo công việc từ kết luận</button> : <button className="btn-primary" disabled={!isChair} onClick={confirmMinutes}>Xác nhận biên bản</button>} />
      {carried.length > 0 && <InfoBanner tone="warn">Tồn đọng cuộc họp trước: {carried.map((t) => <Link key={t.id} className="mr-2 underline" to={`/tasks/${t.id}`}>{t.code} {t.title}</Link>)} — mang theo nguồn gốc, không nhân bản việc.</InfoBanner>}
      <Grid cols="1-2">
        <Card title="Chương trình họp">
          {m.agenda?.length ? <Timeline items={agendaTimes(m).map((a: any) => ({ title: `${time(a.at)} · ${a.title}`, sub: `${a.minutes} phút · ${userName(a.owner_id).split(' ').slice(-2).join(' ')}${a.decision_needed ? ' · cần quyết định' : ''}` }))} /> : <p className="text-[12px] text-ink-500">Chưa có chương trình.</p>}
          {isChair && !locked && <button className="btn-ghost mt-3 h-8" onClick={() => run(() => { const t = prompt('Mục chương trình:'); if (!t) return; m.agenda.push({ title: t, owner_id: u.id, minutes: 15, decision_needed: false }); m.version++; persist() })}><Plus size={13} />Mục</button>}
          <div className="kicker mb-1 mt-5">Thành phần</div>
          {m.attendees.map((a: any) => <ListRow key={a.user_id} icon={FileText} title={userName(a.user_id)} sub={a.user_id === m.chair_id ? 'Chủ trì' : 'Tham dự'} right={<button onClick={() => { if (!isChair) return; a.attended = a.attended === false ? true : a.attended === true ? false : true; if (a.attended === false) a.absence_reason = prompt('Lý do vắng:') ?? ''; persist() }}>{a.attended === false ? <Pill tone="gray">Vắng</Pill> : a.attended ? <Pill tone="blue">Có mặt</Pill> : a.rsvp === 'yes' ? <Pill tone="blue">Xác nhận</Pill> : <Pill tone="amber">Chờ RSVP</Pill>}</button>} />)}
        </Card>
        <Col>
          <Card title="Biên bản cuộc họp">
            <Tabs value={tab} onChange={setTab} tabs={[{ key: 'min', label: 'Biên bản' }, { key: 'doc', label: 'Tài liệu' }, { key: 'ai', label: 'AI tóm tắt' }, { key: 'dec', label: `Quyết định (${decisions.length})` }]} />
            {tab === 'min' && <>
              {locked && <InfoBanner>Đã xác nhận bởi {userName(m.minutes.confirmed_by ?? m.minutes.confirmer_id)} lúc {dt(m.minutes.confirmed_at)} — bản đã khoá.</InfoBanner>}
              <Field label="Nội dung"><textarea className="input" readOnly={locked || !isChair} value={m.minutes.content ?? ''} onChange={(e) => { m.minutes.content = e.target.value; persist() }} /></Field>
              <div className="kicker mb-2 mt-4">Kết luận cần xử lý</div>
              <div className="-mx-[18px]"><Table footer={false} rows={m.actions.map((a: any) => ({ ...a, id: a.key }))} empty="Chưa có kết luận." cols={[{ key: 'title', label: 'Kết luận' }, { key: 'o', label: 'Owner', render: (a) => deptName(a.department_id ?? find('users', a.owner_id)?.department_id) }, { key: 'd', label: 'Hạn', render: (a) => date(a.due_at).slice(0, 5) }, { key: 't', label: 'Việc', render: (a) => { const t = T('tasks').find((x) => x.source?.action_key === `${m.id}:${a.key}`); return t ? <Link className="text-brand-600 hover:underline" to={`/tasks/${t.id}`}>{t.code}</Link> : '—' } }]} /></div>
              <div className="mt-3"><InfoBanner>{locked ? 'Biên bản đã xác nhận — tạo việc một lần theo kết luận (retry không nhân bản).' : 'Biên bản nháp chưa tạo công việc. Xác nhận kết luận trước khi giao.'}</InfoBanner></div>
              <div className="flex flex-wrap gap-2">
                {!locked && isChair && <button className="btn-ghost" onClick={() => run(() => { const t = prompt('Kết luận:'); if (!t) return; m.actions.push({ key: 'a' + Date.now().toString(36), title: t, owner_id: u.id, reviewer_id: m.chair_id === u.id ? T('users').find((x) => x.code === 'ceo')!.id : m.chair_id, due_at: new Date(Date.now() + 7 * 864e5).toISOString(), acceptance: 'Hoàn thành theo kết luận' }); persist() })}><Plus size={13} />Kết luận</button>}
                {!locked && <button className="btn-ghost" onClick={() => { persist(); toast('ok', 'Đã lưu nháp') }}>Lưu nháp</button>}
                {!locked ? <button className="btn-primary" disabled={!isChair} onClick={confirmMinutes}>Xác nhận</button> : <button className="btn-primary" onClick={buildPreview}>Preview tạo việc</button>}
              </div>
            </>}
            {tab === 'doc' && <>{m.documents.map((d: any) => <ListRow key={d.name} icon={FileText} title={d.name} sub={`Phiên bản ${d.version}`} right={<Pill tone="blue">Đính kèm</Pill>} />)}{!m.documents.length && <p className="text-[12px] text-ink-500">Chưa có tài liệu.</p>}{isChair && <button className="btn-ghost mt-3" onClick={() => run(() => { const n = prompt('Tên tài liệu:'); if (!n) return; const ex = m.documents.find((d: any) => d.name === n); if (ex) ex.version++; else m.documents.push({ name: n, version: 1 }); m.version++; emit('meeting.document', 'meeting', m.id, { title: `Tài liệu họp mới: ${n}`, link: `/meetings/${m.id}`, recipients: m.attendees.map((a: any) => a.user_id) }); persist() }, 'Đã tải lên — thông báo thành phần họp')}><Plus size={13} />Tải lên</button>}</>}
            {tab === 'ai' && <>{!ai ? <button className="btn-ghost" onClick={() => (m.transcript_allowed ? setAi({ facts: [m.minutes.content?.split('. ')[0], ...m.actions.map((a: any) => `Kết luận: ${a.title}`)].filter(Boolean), inferences: ['Có thể cần điều chỉnh kế hoạch liên quan (suy luận — cần xác minh).'] }) : toast('err', 'Không có transcript được phép cho cuộc họp này.', '403 TRANSCRIPT_NOT_ALLOWED'))}><Sparkles size={13} />Tạo tóm tắt AI (mô phỏng)</button> : <div className="text-[12.5px]"><div className="font-semibold">Ghi nhận (fact, có nguồn):</div><ul className="ml-5 list-disc">{ai.facts.map((x: string) => <li key={x}>{x}</li>)}</ul><div className="mt-2 font-semibold">Suy luận (cần xác minh):</div><ul className="ml-5 list-disc italic">{ai.inferences.map((x: string) => <li key={x}>{x}</li>)}</ul>{isChair && !locked && <button className="btn-ghost mt-2" onClick={() => { m.minutes.content = (m.minutes.content ? m.minutes.content + '\n' : '') + ai.facts.join('\n'); setAi(null); persist(); toast('ok', 'Chủ trì đã chấp nhận phần ghi nhận') }}>Chấp nhận phần ghi nhận</button>}</div>}</>}
            {tab === 'dec' && <>{decisions.map((d) => <div key={d.id} className="mb-3 rounded-lg border border-ink-200 p-3"><div className="flex justify-between text-[12.5px]"><b>{d.code} · {d.title}</b><StatusBadge s={d.status} /></div><div className="mt-2"><ActionBar entity="decision" rec={d} /></div></div>)}{isChair && <button className="btn-ghost" onClick={() => run(() => { const t = prompt('Nội dung quyết định:'); if (!t) return; insert('decisions', { code: 'QD-' + String(T('decisions').length + 1).padStart(3, '0'), meeting_id: m.id, title: t, content: t, basis: m.title, status: 'draft', scope: '' }); persist() }, 'Đã tạo quyết định nháp')}><Plus size={13} />Quyết định</button>}</>}
          </Card>
          <Card title="Tài liệu">{m.documents.slice(0, 2).map((d: any) => <ListRow key={d.name} icon={FileText} title={d.name} sub={`Bản báo cáo ngày ${date(m.start_at).slice(0, 5)}`} right={<Pill tone="blue">Đính kèm</Pill>} />)}{!m.documents.length && <p className="text-[12px] text-ink-500">Chưa có tài liệu.</p>}</Card>
        </Col>
      </Grid>
      <Modal open={!!preview} onClose={() => setPreview(null)} wide title="Preview công việc sẽ tạo" sub="Mỗi kết luận tạo đúng một công việc; kết luận đã có việc sẽ bỏ qua." footer={<><button className="btn-ghost" onClick={() => setPreview(null)}>Hủy</button><button className="btn-primary" onClick={createTasks}>Xác nhận tạo</button></>}>
        {preview?.map((a) => <div key={a.key} className={`mb-2 rounded-lg border p-3 text-[12.5px] ${a.exists ? 'border-ink-200 bg-ink-50 text-ink-500' : 'border-brand-200'}`}><b>{a.title}</b><div className="text-[11.5px]">Owner {userName(a.owner_id)} · reviewer {userName(a.reviewer_id)} · hạn {dt(a.due_at)} · nghiệm thu: {a.acceptance}</div>{a.exists && <div className="text-[11.5px]">Đã có {a.exists.code} — bỏ qua.</div>}</div>)}
      </Modal>
    </div>
  )
}

// ---------------- UI-08-03 ----------------
export function DecisionRegister() {
  useDB()
  const [q, setQ] = useState('')
  const [selId, setSelId] = useState<string | null>(null)
  const all = T('decisions').sort((a, b) => (a.code > b.code ? 1 : -1))
  const rows = all.filter((d) => !q || `${d.code} ${d.title}`.toLowerCase().includes(q.toLowerCase()))
  const sel = find('decisions', selId) ?? rows[0]
  const canIssue = rolesOf(me()).has('CEO') || rolesOf(me()).has('COO')
  return (
    <div>
      <PageHeader ui="UI-08-03" title="Sổ quyết định" subtitle="Sổ quyết định và theo dõi thực thi" actions={canIssue && <button className="btn-primary" onClick={() => run(() => { const t = prompt('Nội dung quyết định:'); if (!t) return; insert('decisions', { code: 'QD-' + String(all.length + 1).padStart(3, '0'), title: t, content: t, basis: 'Chỉ đạo BGĐ', status: 'draft', scope: '' }); persist() }, 'Đã tạo quyết định nháp')}><Plus size={14} />Tạo quyết định</button>} />
      <KpiRow>
        <Kpi label="Quyết định" value={all.length} sub={`Tháng ${new Date().getMonth() + 1}`} />
        <Kpi label="Đang thực thi" value={all.filter((d) => d.status === 'issued').length} sub="Theo owner" />
        <Kpi label="Đã hoàn thành" value={all.filter((d) => d.status === 'implemented').length} sub="Có bằng chứng" />
        <Kpi label="Tồn đọng" value={all.filter((d) => d.status === 'issued' && Date.now() - Date.parse(d.issued_at ?? d.created_at) > 7 * 864e5).length} tone="amber" sub="Cần theo dõi" />
      </KpiRow>
      <Grid>
        <Card title="Danh mục quyết định" pad={false}>
          <div className="px-[18px]"><Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm quyết định" /><FilterChip>Tất cả trạng thái</FilterChip><FilterChip>Tháng {new Date().getMonth() + 1}</FilterChip></Filters></div>
          <Table rows={rows} onRow={(d) => setSelId(d.id)} cols={[{ key: 'code', label: 'Mã quyết định' }, { key: 'title', label: 'Kết luận' }, { key: 'o', label: 'Owner', render: (d) => { const t = decisionTasks(d)[0]; return t ? deptName(t.department_id) : '—' } }, { key: 'e', label: 'Thực thi', render: (d) => <BarCell v={execPct(d)} /> }]} />
        </Card>
        {sel && <Card title={`${sel.code} · Hồ sơ quyết định`}>
          <div className="grid grid-cols-2 gap-4"><Kv label="Ban hành">{sel.issued_at ? date(sel.issued_at).slice(0, 5) : '—'}</Kv><Kv label="Người ban hành">{userName(sel.signer_id)}</Kv><Kv label="Hiệu lực">{date(sel.effective_from ?? sel.issued_at)}</Kv><Kv label="Trạng thái">{sel.status === 'issued' ? <Pill tone="blue">Đang thực thi</Pill> : <StatusBadge s={sel.status} />}</Kv></div>
          <div className="mt-3"><Field label="Nội dung"><textarea className="input" readOnly value={`${sel.content}${sel.basis ? `\nCăn cứ: ${sel.basis}` : ''}`} /></Field></div>
          <div className="kicker mb-1 mt-4">Công việc liên kết</div>
          {decisionTasks(sel).map((t) => <ListRow key={t.id} to={`/tasks/${t.id}`} icon={CheckSquare} title={t.code} sub={`${deptName(t.department_id)} · ${t.progress ?? 0}%`} right={<StatusBadge s={t.status} />} />)}
          {!decisionTasks(sel).length && <p className="text-[12px] text-ink-500">Chưa có việc thực thi.</p>}
          <div className="mt-3"><ActionBar entity="decision" rec={sel} /></div>
          <details className="mt-3 text-[12px]"><summary className="btn-ghost inline-flex cursor-pointer">Xem lịch sử</summary><div className="mt-3"><History rec={sel} /></div></details>
        </Card>}
      </Grid>
    </div>
  )
}
