import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Sparkles } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, withIdempotency, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName, activeUsers } from '../lib/rbac'
import { date, dt, time } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

function overlaps(a: Rec, b: Rec) { return Date.parse(a.start_at) < Date.parse(b.end_at) && Date.parse(b.start_at) < Date.parse(a.end_at) }

// ---------------- UI-08-01 ----------------
export function MeetingList() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState<any>(null)
  const rows = scoped('meeting', T('meetings')).sort((a, b) => (a.start_at < b.start_at ? 1 : -1))
  const create = () => run(() => {
    if (!f.title || !f.start || !f.end || !f.chair_id) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, giờ bắt đầu/kết thúc và chủ trì.')
    if (f.end <= f.start) throw new ApiError(422, 'VALIDATION', 'Giờ kết thúc phải sau giờ bắt đầu.')
    const start_at = new Date(f.start).toISOString(), end_at = new Date(f.end).toISOString()
    const attendees = (f.attendees ?? []).map((u: string) => ({ user_id: u, rsvp: 'pending' }))
    const clash = T('meetings').filter((m) => m.status !== 'cancelled' && overlaps(m, { start_at, end_at }) && m.attendees.some((a: any) => [...(f.attendees ?? []), f.chair_id].includes(a.user_id)))
    if (clash.length && !f.force) { setF({ ...f, clash: clash.map((c) => c.title) }); throw new ApiError(409, 'SCHEDULE_CONFLICT', `Trùng lịch với: ${clash.map((c) => c.title).join(', ')}. Bấm lại "Tạo" để vẫn tạo.`) }
    const m = insert('meetings', { code: 'MT-' + Math.floor(Math.random() * 9000 + 1000), title: f.title, start_at, end_at, location: f.location, chair_id: f.chair_id, status: 'scheduled', attendees, agenda: [], documents: [], minutes: { status: 'draft', content: '' }, actions: [], timezone: 'Asia/Ho_Chi_Minh' })
    emit('meeting.invited', 'meeting', m.id, { title: `Mời họp: ${m.title} (${dt(start_at)})`, link: `/meetings/${m.id}`, recipients: f.attendees })
    persist(); setF(null); nav(`/meetings/${m.id}`)
  }, 'Đã tạo cuộc họp và gửi lời mời.')
  const genRecurring = (tpl: Rec) => run(() => {
    const next = new Date(); next.setDate(next.getDate() + ((8 - next.getDay()) % 7 || 7)); next.setHours(8, 0, 0, 0)
    const key = `${tpl.code}:${next.toISOString().slice(0, 10)}`
    if (T('meetings').some((m) => m.instance_key === key)) throw new ApiError(409, 'DUPLICATE_INSTANCE', 'Instance cho ngày này đã tồn tại.')
    const end = new Date(next.getTime() + 2 * 3600e3)
    insert('meetings', { code: 'MT-' + Math.floor(Math.random() * 9000 + 1000), title: `${tpl.title} — ${date(next.toISOString())}`, start_at: next.toISOString(), end_at: end.toISOString(), location: 'Phòng họp tầng 3', chair_id: T('users').find((u) => u.code === 'coo')!.id, status: 'scheduled', recurrence_key: tpl.code, instance_key: key, attendees: tpl.members.map((u: string) => ({ user_id: u, rsvp: 'pending' })), agenda: [], documents: [], minutes: { status: 'draft', content: '' }, actions: [] })
    persist()
  }, 'Đã sinh cuộc họp định kỳ tiếp theo (instance duy nhất).')
  return (
    <div>
      <PageHeader ui="UI-08-01" title="Lịch và danh sách cuộc họp" subtitle="Phát hiện trùng lịch; họp định kỳ mỗi instance duy nhất; ngoại lệ ngày nghỉ." actions={<button className="btn-primary" onClick={() => setF({ attendees: [], chair_id: me().id })}>Tạo cuộc họp</button>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Cuộc họp" className="xl:col-span-2" pad={false}>
          <Table rows={rows} onRow={(m) => nav(`/meetings/${m.id}`)} cols={[{ key: 'start_at', label: 'Thời gian', render: (m) => dt(m.start_at), sort: (m) => m.start_at }, { key: 'title', label: 'Cuộc họp' }, { key: 'chair', label: 'Chủ trì', render: (m) => userName(m.chair_id) }, { key: 'n', label: 'Thành phần', render: (m) => m.attendees.length }, { key: 'min', label: 'Biên bản', render: (m) => <StatusBadge s={m.minutes?.status ?? 'draft'} /> }, { key: 'status', label: 'TT', render: (m) => <StatusBadge s={m.status} /> }]} />
        </Card>
        <Card title="Họp định kỳ (CC08.02)">
          {T('meeting_templates').map((t) => (
            <div key={t.id} className="rounded-lg border border-ink-200 p-3 text-sm">
              <b>{t.title}</b><div className="text-xs text-ink-500">{t.rrule}</div><div className="text-xs text-ink-400">Ngoại lệ: {t.exceptions.join(', ')}</div>
              <button className="btn-ghost mt-2" onClick={() => genRecurring(t)}>Sinh cuộc họp tuần tới</button>
            </div>
          ))}
        </Card>
      </div>
      <Modal open={!!f} onClose={() => setF(null)} title="Tạo cuộc họp (CC08.01)" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => { if (f.clash) f.force = true; create() }}>{f?.clash ? 'Vẫn tạo dù trùng lịch' : 'Tạo'}</button></>}>
        {f && <div className="grid grid-cols-2 gap-3">
          {f.clash && <div className="col-span-2"><InfoBanner tone="warn">Trùng lịch: {f.clash.join(', ')}</InfoBanner></div>}
          <div className="col-span-2"><Field label="Tiêu đề"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value, clash: null, force: false })} /></Field></div>
          <Field label="Bắt đầu (giờ VN)"><input className="input" type="datetime-local" value={f.start ?? ''} onChange={(e) => setF({ ...f, start: e.target.value, clash: null, force: false })} /></Field>
          <Field label="Kết thúc"><input className="input" type="datetime-local" value={f.end ?? ''} onChange={(e) => setF({ ...f, end: e.target.value, clash: null, force: false })} /></Field>
          <Field label="Phòng / link"><input className="input" value={f.location ?? ''} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
          <Field label="Chủ trì"><UserSelect value={f.chair_id} onChange={(v) => setF({ ...f, chair_id: v })} /></Field>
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
  const [tab, setTab] = useState('agenda')
  const [preview, setPreview] = useState<any[] | null>(null)
  const [ai, setAi] = useState<any>(null)
  if (!m) return <Empty />
  const c = check('meeting', 'read', m)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const u = me()
  const isChair = u.id === m.chair_id || u.id === m.secretary_id || rolesOf(u).has('COO')
  const locked = m.minutes?.status === 'confirmed'
  const prevMeeting = T('meetings').filter((x) => x.recurrence_key && x.recurrence_key === m.recurrence_key && x.start_at < m.start_at).sort((a, b) => (a.start_at < b.start_at ? 1 : -1))[0]
  const carried = T('tasks').filter((t) => t.source?.meeting_id && t.source.meeting_id !== m.id && (t.source.meeting_id === prevMeeting?.id || T('meetings').find((x) => x.id === t.source.meeting_id)?.recurrence_key === m.recurrence_key) && !['completed', 'cancelled'].includes(t.status))
  const decisions = T('decisions').filter((d) => d.meeting_id === m.id)
  const confirmMinutes = () => run(() => {
    if (u.id !== m.minutes.confirmer_id && u.id !== m.chair_id) throw new ApiError(403, 'FORBIDDEN', 'Chỉ người xác nhận/chủ trì xác nhận biên bản.')
    if (!m.minutes.content?.trim() || !m.minutes.conclusions?.trim()) throw new ApiError(422, 'VALIDATION', 'Biên bản cần nội dung và kết luận.')
    m.minutes = { ...m.minutes, status: 'confirmed', confirmed_at: nowIso(), confirmed_by: u.id }; m.version++
    audit('meeting.minutes.confirm', 'meetings', m.id, { status: 'draft' }, { status: 'confirmed' })
    emit('meeting.confirmed', 'meeting', m.id, { title: `Biên bản "${m.title}" đã xác nhận — ${m.actions.length} action chờ tạo việc`, link: `/meetings/${m.id}`, recipients: [m.chair_id, m.secretary_id] })
    persist()
  }, 'Biên bản đã khoá. Có thể chuyển kết luận thành việc.')
  const buildPreview = () => {
    if (!locked) return toast('err', 'Biên bản draft không được giao việc — cần xác nhận trước.', '422 MINUTES_NOT_CONFIRMED')
    setPreview(m.actions.map((a: any) => ({ ...a, exists: T('tasks').find((t) => t.source?.action_key === `${m.id}:${a.key}`) })))
  }
  const createTasks = () => run(() => {
    let created = 0
    preview!.forEach((a) => {
      withIdempotency(`meeting:${m.id}:action:${a.key}`, '/meetings/actions/convert', { key: a.key }, () => {
        if (T('tasks').some((t) => t.source?.action_key === `${m.id}:${a.key}`)) return { skipped: true }
        if (!a.owner_id || !a.due_at) throw new ApiError(422, 'VALIDATION', `Action "${a.title}" thiếu owner/deadline.`)
        const t = insert('tasks', { code: 'T-' + (1000 + T('tasks').length + 1), title: a.title, department_id: a.department_id ?? find('users', a.owner_id)?.department_id, owner_id: a.owner_id, reviewer_id: a.reviewer_id, status: 'draft', priority: 'P1', due_at: a.due_at, original_due_at: a.due_at, acceptance: [{ text: a.acceptance, required: true, evidence: null }], contributors: [], progress: 0, source: { type: 'meeting', id: m.id, meeting_id: m.id, action_key: `${m.id}:${a.key}`, label: m.code } })
        M.transition('task', t.id, 'assign', { expected_version: t.version })
        created++
        return { id: t.id }
      })
    })
    persist(); setPreview(null)
    toast('ok', created ? `Đã tạo ${created} việc từ kết luận.` : 'Không tạo thêm — các action đã có việc (idempotent).')
  })
  const runAi = () => {
    if (!m.transcript_allowed) return toast('err', 'Không có transcript được phép cho cuộc họp này.', '403 TRANSCRIPT_NOT_ALLOWED')
    setAi({
      facts: ['Doanh thu MTD đạt 93% kế hoạch (nguồn: báo cáo doanh thu tuần 51).', 'WMS trễ tích hợp OMS (báo cáo PM).', 'Thống nhất tăng dự trữ nguyên liệu cho Tết.'],
      inferences: ['Có thể cần điều chỉnh kế hoạch sản xuất tháng 1 (suy luận từ quyết định tăng dự trữ — cần xác minh).'],
      actions: m.actions.map((a: any) => a.title),
    })
  }
  return (
    <div>
      <PageHeader ui="UI-08-02" title={m.title} subtitle={`${dt(m.start_at)} – ${time(m.end_at)} · ${m.location ?? '—'} · chủ trì ${userName(m.chair_id)}`} actions={<StatusBadge s={m.status} />} />
      {carried.length > 0 && <InfoBanner tone="warn">Tồn đọng từ cuộc họp trước (CC08.11): {carried.map((t) => <Link key={t.id} className="mr-2 underline" to={`/tasks/${t.id}`}>{t.code} {t.title} ({t.status})</Link>)} — mang theo nguồn gốc, không nhân bản việc.</InfoBanner>}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'agenda', label: 'Chương trình & tài liệu' }, { key: 'att', label: `Thành phần (${m.attendees.length})` }, { key: 'min', label: 'Biên bản & kết luận' }, { key: 'act', label: `Action → việc (${m.actions.length})` }, { key: 'eff', label: 'Hiệu quả họp' }]} />
      {tab === 'agenda' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Chương trình họp (CC08.03)" actions={isChair && !locked && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const t = prompt('Mục chương trình:'); if (!t) return; m.agenda.push({ title: t, owner_id: u.id, minutes: 15, decision_needed: confirm('Cần ra quyết định?') }); m.version++; persist() })}>+ Mục</button>}>
            {m.agenda.length ? <ol className="list-decimal space-y-2 pl-5 text-sm">{m.agenda.map((a: any, i: number) => <li key={i}>{a.title} <span className="text-xs text-ink-400">· {userName(a.owner_id)} · {a.minutes}′</span>{a.decision_needed && <Badge className="ml-1 bg-violet-50 text-violet-700 ring-violet-200">Cần quyết định</Badge>}</li>)}</ol> : <Empty text="Chưa có chương trình." />}
          </Card>
          <Card title="Tài liệu trước họp (CC08.04) — private, chỉ thành phần họp" actions={isChair && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const n = prompt('Tên tài liệu:'); if (!n) return; const ex = m.documents.find((d: any) => d.name === n); if (ex) ex.version++; else m.documents.push({ name: n, version: 1 }); m.version++; emit('meeting.document', 'meeting', m.id, { title: `Tài liệu họp mới: ${n}`, link: `/meetings/${m.id}`, recipients: m.attendees.map((a: any) => a.user_id) }); persist() }, 'Đã tải lên và thông báo thành phần họp.')}>Tải lên</button>}>
            {m.documents.length ? m.documents.map((d: any) => <div key={d.name} className="flex justify-between border-b border-ink-100 py-1.5 text-sm">{d.name}<span className="text-xs text-ink-400">v{d.version}</span></div>) : <Empty text="Chưa có tài liệu." />}
          </Card>
        </div>
      )}
      {tab === 'att' && (
        <Card title="Thành phần tham dự (CC08.05)" pad={false}>
          <Table rows={m.attendees.map((a: any) => ({ ...a, id: a.user_id }))} cols={[{ key: 'u', label: 'Người', render: (a) => userName(a.user_id) }, { key: 'rsvp', label: 'RSVP', render: (a) => ({ yes: 'Tham dự', no: 'Từ chối', pending: 'Chưa trả lời' } as any)[a.rsvp] }, { key: 'att', label: 'Điểm danh', render: (a) => (a.attended === undefined ? '—' : a.attended ? 'Có mặt' : `Vắng${a.absence_reason ? ' — ' + a.absence_reason : ''}`) }, { key: 'act', label: '', render: (a) => <div className="flex gap-1">{a.user_id === u.id && <><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => { a.rsvp = 'yes'; persist() }}>Tham dự</button><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => { a.rsvp = 'no'; persist() }}>Từ chối</button></>}{isChair && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => { a.attended = !a.attended; if (!a.attended) a.absence_reason = prompt('Lý do vắng:') ?? ''; persist() }}>Điểm danh</button>}</div> }]} />
        </Card>
      )}
      {tab === 'min' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title="Biên bản (CC08.06)" className="xl:col-span-2" actions={<><StatusBadge s={m.minutes.status} />{!locked && <button className="btn-ghost px-2 py-1 text-xs" onClick={runAi}><Sparkles size={13} />AI tổng hợp</button>}{!locked && isChair && <button className="btn-primary px-2 py-1 text-xs" onClick={confirmMinutes}>Xác nhận & khoá</button>}</>}>
            {locked && <InfoBanner>Đã xác nhận bởi {userName(m.minutes.confirmed_by ?? m.minutes.confirmer_id)} lúc {dt(m.minutes.confirmed_at)} — bản đã khoá, không sửa.</InfoBanner>}
            <Field label="Nội dung"><textarea className="input min-h-28" disabled={locked || !isChair} value={m.minutes.content ?? ''} onChange={(e) => { m.minutes.content = e.target.value; persist() }} /></Field>
            <div className="mt-3"><Field label="Kết luận"><textarea className="input min-h-20" disabled={locked || !isChair} value={m.minutes.conclusions ?? ''} onChange={(e) => { m.minutes.conclusions = e.target.value; persist() }} /></Field></div>
            <p className="mt-2 text-xs text-ink-400">Người lập: {userName(m.minutes.author_id)} · Người xác nhận: {userName(m.minutes.confirmer_id ?? m.chair_id)}</p>
            {ai && (
              <div className="mt-3 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm">
                <div className="mb-1 font-semibold text-violet-800">Đề xuất AI (mô phỏng) — chủ trì duyệt trước khi dùng (CC08.07)</div>
                <div className="text-xs font-semibold">Ghi nhận (fact, có nguồn):</div><ul className="list-disc pl-5">{ai.facts.map((x: string) => <li key={x}>{x}</li>)}</ul>
                <div className="mt-1 text-xs font-semibold">Suy luận (cần xác minh):</div><ul className="list-disc pl-5 italic">{ai.inferences.map((x: string) => <li key={x}>{x}</li>)}</ul>
                {isChair && <button className="btn-ghost mt-2" onClick={() => { m.minutes.content = (m.minutes.content ? m.minutes.content + '\n' : '') + ai.facts.join('\n'); setAi(null); persist(); toast('ok', 'Chủ trì đã chấp nhận phần ghi nhận vào biên bản.') }}>Chấp nhận phần ghi nhận</button>}
              </div>
            )}
          </Card>
          <Card title="Quyết định từ cuộc họp (CC08.08)" actions={isChair && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const t = prompt('Nội dung quyết định:'); if (!t) return; insert('decisions', { code: 'QĐ-' + new Date().getFullYear() + '-' + (120 + T('decisions').length + 1), meeting_id: m.id, title: t, content: t, basis: m.title, status: 'draft', scope: '' }); persist() }, 'Đã tạo quyết định nháp.')}>+ Quyết định</button>}>
            {decisions.length ? decisions.map((d) => <div key={d.id} className="mb-2 rounded-lg border border-ink-200 p-2 text-sm"><div className="flex justify-between"><b>{d.code}</b><StatusBadge s={d.status} /></div>{d.title}<div className="mt-2"><ActionBar entity="decision" rec={d} /></div></div>) : <Empty text="Chưa có quyết định." />}
          </Card>
        </div>
      )}
      {tab === 'act' && (
        <Card title="Chuyển kết luận thành việc (CC08.09, CC16.09)" actions={<button className="btn-primary" onClick={buildPreview}>Preview tạo việc</button>}>
          {!locked && <InfoBanner tone="warn">Biên bản còn draft — không giao việc. Xác nhận biên bản trước.</InfoBanner>}
          <Table rows={m.actions.map((a: any) => ({ ...a, id: a.key }))} empty="Chưa có action." cols={[{ key: 'title', label: 'Action' }, { key: 'owner', label: 'Owner', render: (a) => userName(a.owner_id) }, { key: 'due', label: 'Hạn', render: (a) => dt(a.due_at) }, { key: 'acc', label: 'Nghiệm thu', render: (a) => a.acceptance }, { key: 'task', label: 'Việc đã tạo', render: (a) => { const t = T('tasks').find((x) => x.source?.action_key === `${m.id}:${a.key}`); return t ? <Link className="link" to={`/tasks/${t.id}`}>{t.code} <StatusBadge s={t.status} /></Link> : '—' } }]} />
          {isChair && !locked && <button className="btn-ghost mt-3" onClick={() => run(() => { const t = prompt('Action:'); if (!t) return; m.actions.push({ key: 'a' + (m.actions.length + 1) + Date.now().toString(36), title: t, owner_id: u.id, reviewer_id: m.chair_id === u.id ? T('users').find((x) => x.code === 'coo')!.id : m.chair_id, due_at: new Date(Date.now() + 7 * 864e5).toISOString(), acceptance: 'Hoàn thành theo kết luận' }); persist() })}>+ Action</button>}
        </Card>
      )}
      {tab === 'eff' && (
        <Card title="Hiệu quả họp (CC08.12) — không chấm điểm chỉ bằng số cuộc họp">
          <KV items={[['Thời lượng kế hoạch', `${Math.round((Date.parse(m.end_at) - Date.parse(m.start_at)) / 60000)} phút`], ['Thời lượng thực tế', m.actual_minutes ? `${m.actual_minutes} phút` : '—'], ['Số quyết định', decisions.length], ['Action / đã đóng', `${m.actions.length} / ${T('tasks').filter((t) => t.source?.meeting_id === m.id && t.status === 'completed').length}`], ['Tỷ lệ có mặt', m.attendees.some((a: any) => a.attended !== undefined) ? `${m.attendees.filter((a: any) => a.attended).length}/${m.attendees.length}` : '—']]} />
        </Card>
      )}
      <Modal open={!!preview} onClose={() => setPreview(null)} title="Preview việc sẽ tạo" wide footer={<><button className="btn-ghost" onClick={() => setPreview(null)}>Huỷ</button><button className="btn-primary" onClick={createTasks}>Xác nhận tạo</button></>}>
        {preview?.map((a) => <div key={a.key} className={`mb-2 rounded-lg border p-2 text-sm ${a.exists ? 'border-ink-200 bg-ink-50 text-ink-400' : 'border-brand-200'}`}><b>{a.title}</b><div className="text-xs">Owner {userName(a.owner_id)} · reviewer {userName(a.reviewer_id)} · hạn {dt(a.due_at)} · nghiệm thu: {a.acceptance}</div>{a.exists && <div className="text-xs">Đã có việc {a.exists.code} — sẽ bỏ qua (không tạo trùng).</div>}</div>)}
      </Modal>
    </div>
  )
}
import * as M from '../lib/machines'

// ---------------- UI-08-03 ----------------
export function DecisionRegister() {
  useDB()
  const rows = T('decisions').sort((a, b) => (a.code < b.code ? 1 : -1))
  return (
    <div>
      <PageHeader ui="UI-08-03" title="Sổ quyết định" subtitle="Decision ID, nội dung, căn cứ, người ký, hiệu lực, phạm vi; draft/issued/implemented/revoked." />
      <div className="space-y-3">
        {rows.map((d) => {
          const tasks = T('tasks').filter((t) => t.source?.id === d.id || (t.source?.meeting_id && t.source.meeting_id === d.meeting_id))
          const done = tasks.filter((t) => t.status === 'completed').length
          return (
            <Card key={d.id} title={<span>{d.code} · {d.title}</span>} actions={<StatusBadge s={d.status} />}>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <KV items={[['Nội dung', d.content], ['Căn cứ', d.basis], ['Người ký', userName(d.signer_id)], ['Hiệu lực', date(d.effective_from ?? d.issued_at)], ['Phạm vi', d.scope || '—'], ['Cuộc họp', d.meeting_id ? <Link className="link" to={`/meetings/${d.meeting_id}`}>{find('meetings', d.meeting_id)?.code}</Link> : '—']]} />
                <div className="lg:col-span-2">
                  <div className="mb-1 text-xs font-semibold text-ink-500">Thực thi (CC08.10): {done}/{tasks.length} việc hoàn thành</div>
                  {tasks.map((t) => <Link key={t.id} to={`/tasks/${t.id}`} className="flex justify-between border-b border-ink-100 py-1 text-sm"><span>{t.code} · {t.title} <span className="text-xs text-ink-400">({userName(t.owner_id)}, hạn {date(t.due_at)})</span></span><StatusBadge s={t.status} /></Link>)}
                  {!tasks.length && <p className="text-sm text-ink-400">Chưa có việc thực thi.</p>}
                  <div className="mt-2"><ActionBar entity="decision" rec={d} /></div>
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
