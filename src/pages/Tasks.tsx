import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CheckSquare, Clock, FileText, Plus, ShieldCheck, Users } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, withIdempotency, type Rec } from '../lib/db'
import { check, deptName, me, scoped, userName, activeUsers } from '../lib/rbac'
import { availableActions, STATUS_LABEL, transition } from '../lib/machines'
import { date, dt, isOverdue } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Card, Check, Col, DeptSelect, Empty, Field, Filters, FilterChip, Forbidden, Grid, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, PrioPill, run, SearchChip, StatusBadge, Steps, Table, Tabs, Timeline, toast, UserSelect, Kv } from '../components/ui'
import { initials } from '../components/Layout'

const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
const keyOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
const statusPill = (t: Rec) => (isOverdue(t) ? <Pill tone="red">Quá hạn</Pill> : t.status === 'submitted' ? <Pill tone="amber">Chờ nghiệm thu</Pill> : t.status === 'completed' ? <Pill tone="green">Đã xác nhận</Pill> : <StatusBadge s={t.status} />)
const Avatar = ({ uid }: { uid?: string }) => <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-100 text-[9px] font-bold text-brand-800">{initials(userName(uid)).slice(0, 2)}</span>

// ---------------- UI-04-01 ----------------
export function MyTasks() {
  useDB()
  const u = me()
  const nav = useNavigate()
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const all = scoped('task', T('tasks')).filter((t) => t.owner_id === u.id || t.reviewer_id === u.id || (t.contributors ?? []).includes(u.id) || t.created_by === u.id || (scoped('task', T('tasks')).length > 0 && (u.roles ?? []).some((r: any) => ['CEO', 'COO'].includes(r.role))))
  const mine = all.filter((t) => t.status !== 'cancelled')
  const active = mine.filter((t) => !['completed', 'cancelled'].includes(t.status))
  const today = active.filter((t) => t.due_at && keyOf(t.due_at) === todayKey())
  const overdue = active.filter(isOverdue)
  const review = mine.filter((t) => t.status === 'submitted')
  const exts = T('extension_requests').filter((e) => e.approver_id === u.id && e.status === 'pending')
  const sets: Record<string, Rec[]> = { all: mine, today, overdue, review }
  const list = (sets[tab] ?? mine).filter((t) => (!q || `${t.code} ${t.title}`.toLowerCase().includes(q.toLowerCase())) && (!dept || t.department_id === dept))
  const soon = active.filter((t) => !isOverdue(t)).sort((a, b) => (a.due_at < b.due_at ? -1 : 1)).slice(0, 2)
  return (
    <div>
      <PageHeader ui="UI-04-01" title="Công việc của tôi" subtitle="Việc của tôi · Theo dõi tiến độ và nghiệm thu" actions={<Link to="/tasks/new" className="btn-primary"><Plus size={14} />Tạo công việc</Link>} />
      <KpiRow>
        <Kpi label="Đang thực hiện" value={active.length} sub="Trong phạm vi của tôi" />
        <Kpi label="Hôm nay" value={today.length} sub={`Hạn ${new Date().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`} />
        <Kpi label="Quá hạn" value={overdue.length} tone="red" sub="Cần xử lý" />
        <Kpi label="Chờ nghiệm thu" value={review.length} tone="amber" sub="Đợi reviewer" />
      </KpiRow>
      <Card title="Danh sách công việc" pad={false} className="mb-4">
        <div className="px-[18px]">
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'Tất cả' }, { key: 'today', label: 'Hôm nay' }, { key: 'overdue', label: 'Quá hạn' }, { key: 'review', label: 'Chờ nghiệm thu' }, ...(exts.length ? [{ key: 'ext', label: `Xin gia hạn (${exts.length})` }] : [])]} />
          {tab !== 'ext' && <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm công việc" /><label className="relative"><FilterChip>{dept ? deptName(dept) : 'Tất cả phòng ban'}</FilterChip><select className="absolute inset-0 opacity-0" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Tất cả phòng ban</option>{T('departments').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label><FilterChip>Ưu tiên</FilterChip><FilterChip>Nguồn</FilterChip></Filters>}
        </div>
        {tab === 'ext'
          ? <Table rows={exts} cols={[{ key: 't', label: 'Công việc', render: (e) => find('tasks', e.task_id)?.title }, { key: 'o', label: 'Hạn hiện tại', render: (e) => date(find('tasks', e.task_id)?.due_at) }, { key: 'p', label: 'Đề xuất', render: (e) => date(e.proposed_due_at) }, { key: 'reason', label: 'Lý do' }, { key: 'a', label: '', render: (e) => <div className="flex gap-1"><button className="btn-primary h-7 px-2 text-[11px]" onClick={() => decideExt(e, true)}>Duyệt</button><button className="btn-danger h-7 px-2 text-[11px]" onClick={() => decideExt(e, false)}>Từ chối</button></div> }]} />
          : list.length ? <Table rows={list} onRow={(t) => nav(`/tasks/${t.id}`)} cols={[{ key: 'title', label: 'Công việc', render: (t) => `${t.code} · ${t.title}` }, { key: 'd', label: 'Owner / phòng', render: (t) => deptName(t.department_id) }, { key: 'p', label: 'Ưu tiên', render: (t) => <PrioPill p={t.priority} /> }, { key: 'due', label: 'Deadline', render: (t) => date(t.due_at), sort: (t) => t.due_at }, { key: 's', label: 'Trạng thái', render: statusPill }]} />
          : <div className="px-[18px] pb-[18px]"><Empty text={q || dept ? 'Không có kết quả phù hợp bộ lọc.' : 'Chưa có công việc trong mục này.'} /></div>}
      </Card>
      <Grid cols="1-1">
        <Card title="Công việc sắp đến hạn">{soon.map((t) => <ListRow key={t.id} to={`/tasks/${t.id}`} icon={t === soon[0] ? Clock : FileText} tone={t === soon[0] ? 'amber' : 'green'} title={`${t.code} · ${t.title}`} sub={`${deptName(t.department_id)} · ${date(t.due_at).slice(0, 5)}`} right={<PrioPill p={t.priority} />} />)}{!soon.length && <Empty text="Không có việc sắp đến hạn." />}</Card>
        <Card title="Quy trình thực hiện"><Steps items={[{ icon: FileText, title: 'Giao việc', sub: 'Owner' }, { icon: CheckSquare, title: 'Thực hiện', sub: 'Cập nhật' }, { icon: ShieldCheck, title: 'Nghiệm thu', sub: 'Reviewer' }]} /></Card>
      </Grid>
    </div>
  )
}

function decideExt(e: Rec, ok: boolean) {
  run(() => {
    const t = find('tasks', e.task_id)!
    if (e.approver_id !== me().id) throw new ApiError(403, 'FORBIDDEN', 'Chỉ người duyệt gia hạn.')
    const reason = ok ? undefined : prompt('Lý do từ chối (bắt buộc):')
    if (!ok && !reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do từ chối.')
    e.status = ok ? 'approved' : 'rejected'; e.decided_at = nowIso(); e.reason_decision = reason
    if (ok) { t.due_at = e.proposed_due_at; t.version++ }
    audit(`task.extension.${ok ? 'approve' : 'reject'}`, 'tasks', t.id, null, { due_at: t.due_at }, reason ?? undefined)
    emit('task.extension', 'task', t.id, { title: `Gia hạn "${t.title}" ${ok ? 'được duyệt' : 'bị từ chối'}`, link: `/tasks/${t.id}`, recipients: [e.requester_id] })
    persist()
  }, ok ? 'Đã duyệt gia hạn (hạn gốc được bảo toàn)' : 'Đã từ chối gia hạn')
}

// ---------------- UI-04-02 ----------------
const KCOLS: { key: string; label: string; match: (t: Rec) => boolean; to: string }[] = [
  { key: 'new', label: 'Mới', match: (t) => ['draft', 'assigned', 'accepted'].includes(t.status), to: 'accepted' },
  { key: 'doing', label: 'Đang thực hiện', match: (t) => t.status === 'in_progress' && !(t.return_count > 0), to: 'in_progress' },
  { key: 'review', label: 'Nghiệm thu', match: (t) => t.status === 'submitted', to: 'submitted' },
  { key: 'redo', label: 'Làm lại', match: (t) => t.status === 'in_progress' && t.return_count > 0, to: 'in_progress' },
  { key: 'done', label: 'Hoàn thành', match: (t) => t.status === 'completed', to: 'completed' },
]
export function TaskBoard() {
  useDB()
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const [q, setQ] = useState('')
  const [onlyOverdue] = useState(sp.get('filter') === 'overdue')
  const [drag, setDrag] = useState<Rec | null>(null)
  const rows = scoped('task', T('tasks')).filter((t) => (!q || `${t.code} ${t.title}`.toLowerCase().includes(q.toLowerCase())) && (!onlyOverdue || isOverdue(t)))
  const drop = (col: typeof KCOLS[0]) => {
    if (!drag || col.match(drag)) return
    const acts = availableActions('task', drag)
    const act = col.key === 'redo' ? acts.find((a) => a.code === 'return') : col.key === 'new' ? acts.find((a) => ['assign', 'accept'].includes(a.code)) : acts.find((a) => a.to === col.to && a.code !== 'return')
    if (!act) return toast('err', `Không có chuyển trạng thái hợp lệ ${STATUS_LABEL[drag.status]} → ${col.label}.`, '409 INVALID_TRANSITION')
    if (act.disabledReason) return toast('err', act.disabledReason, '403 FORBIDDEN')
    let reason: string | undefined
    if (act.reason) { reason = prompt(`${act.label} — nhập lý do:`) ?? undefined; if (!reason) return }
    run(() => transition('task', drag.id, act.code, { expected_version: drag.version, reason, idempotencyKey: `kanban:${drag.id}:${act.code}:${drag.version}` }), `${act.label}: ${drag.title}`)
    setDrag(null)
  }
  return (
    <div>
      <PageHeader ui="UI-04-02" title="Kanban công việc" subtitle="Bảng công việc liên phòng ban" actions={<Link to="/tasks/new" className="btn-primary"><Plus size={14} />Tạo thẻ</Link>} />
      <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm công việc" /><FilterChip>Tất cả owner</FilterChip><FilterChip>Dự án</FilterChip><FilterChip>{onlyOverdue ? 'Chỉ quá hạn' : 'Ưu tiên'}</FilterChip></Filters>
      <div className="flex gap-3 overflow-x-auto pb-3">
        {KCOLS.map((c) => {
          const items = rows.filter(c.match)
          return (
            <div key={c.key} className="min-h-[500px] w-[230px] shrink-0 rounded-card border border-brand-200 bg-[#e8f1ea] p-2.5 xl:flex-1" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(c)}>
              <div className="mb-2.5 flex items-center justify-between px-1 text-[12.5px] font-semibold"><span>{c.label}</span><span className="text-ink-500">{items.length}</span></div>
              <div className="space-y-2.5">
                {items.map((t) => (
                  <div key={t.id} draggable onDragStart={() => setDrag(t)} onClick={() => nav(`/tasks/${t.id}`)} className="cursor-grab rounded-lg border border-ink-200 bg-white p-3 hover:border-brand-400">
                    <div className="text-[10.5px] text-ink-500">{t.code}</div>
                    <div className="mt-1 text-[12.5px] font-semibold leading-snug">{t.title}</div>
                    <div className="mt-2.5">{isOverdue(t) ? <Pill tone="red">Quá hạn</Pill> : t.status === 'submitted' ? <Pill tone="amber">Chờ nghiệm thu</Pill> : t.status === 'completed' ? <Pill tone="green">Hoàn thành</Pill> : <PrioPill p={t.priority} />}</div>
                    <div className="mt-3 flex items-center justify-between text-[10.5px] text-ink-500"><Avatar uid={t.owner_id} /><span>{find('departments', t.department_id)?.code}</span><span>{date(t.due_at).slice(0, 5)}</span></div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <InfoBanner>Chỉ chuyển trạng thái theo luồng được phép; nghiệm thu cần bằng chứng và người có thẩm quyền.</InfoBanner>
    </div>
  )
}

// ---------------- UI-04-03 ----------------
export function TaskDetail() {
  useDB()
  const { id } = useParams()
  const t = find('tasks', id)
  const [comment, setComment] = useState('')
  const [ext, setExt] = useState<any>(null)
  const [ownerChg, setOwnerChg] = useState<any>(null)
  const [sub, setSub] = useState<any>(null)
  if (!t) return <Forbidden reason="Không tìm thấy công việc hoặc bạn không có quyền xem." />
  if (!check('task', 'read', t).ok) return <Forbidden reason="Công việc này nằm ngoài phạm vi của bạn (404 che tồn tại)." />
  const u = me()
  const isOwner = u.id === t.owner_id
  const isReviewer = u.id === t.reviewer_id
  const readonly = !check('task', 'update', t).ok || ['completed', 'cancelled'].includes(t.status)
  const subtasks = T('tasks').filter((x) => x.parent_id === t.id)
  const deps = T('task_dependencies').filter((d) => d.successor_id === t.id && d.successor_type === 'task')
  const evid = T('task_evidence').filter((e) => e.task_id === t.id)
  const submitAct = availableActions('task', t).find((a) => a.code === 'submit')
  const setEvidence = (i: number) => run(() => {
    if (!isOwner) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner cập nhật bằng chứng.')
    const v = prompt('Tên file / link bằng chứng (lưu private, kiểm quyền mỗi lần tải):', 'Ke_hoach_cung_ung.xlsx')
    if (!v) return
    t.acceptance[i].evidence = v; t.version++
    insert('task_evidence', { task_id: t.id, criterion: i, name: v, object_key: `private/tasks/${t.id}/${v}`, mime: 'application/octet-stream', scan_state: 'clean' })
    audit('task.evidence.add', 'tasks', t.id, null, { criterion: t.acceptance[i].text }); persist()
  }, 'Đã tải bằng chứng')
  const addComment = () => run(() => {
    if (!comment.trim()) throw new ApiError(422, 'VALIDATION', 'Nội dung trống.')
    const mentions = activeUsers().filter((x) => comment.includes('@' + x.display_name.split(' ').pop()))
    const allowed = mentions.filter((m) => check('task', 'read', t, m).ok)
    ;(t.comments ??= []).push({ id: crypto.randomUUID(), by: u.id, text: comment, at: nowIso() }); t.version++
    if (allowed.length) emit('task.mention', 'task', t.id, { title: `${u.display_name} nhắc bạn trong "${t.title}"`, link: `/tasks/${t.id}`, recipients: allowed.map((m) => m.id) })
    if (mentions.length > allowed.length) toast('info', 'Một số người được nhắc không có quyền xem việc — không gửi thông báo.')
    persist(); setComment('')
  }, 'Đã gửi trao đổi')
  const timeline = [
    ...(t.history ?? []).map((h: any) => ({ at: h.at, title: `${date(h.at).slice(0, 5)} · ${userName(h.actor_id)}`, sub: `${STATUS_LABEL[h.to] ?? h.to}${h.reason ? ' — ' + h.reason : ''}` })),
    ...(t.comments ?? []).map((c: any) => ({ at: c.at, title: `${date(c.at).slice(0, 5)} · ${userName(c.by)}`, sub: c.text })),
    { at: t.created_at, title: `${date(t.created_at).slice(0, 5)} · ${userName(t.created_by)}`, sub: t.source ? `Giao việc từ ${t.source.label ?? t.source.type}` : 'Tạo công việc' },
  ].sort((a, b) => (a.at < b.at ? 1 : -1))
  return (
    <div>
      <PageHeader ui="UI-04-03" title="Chi tiết và nghiệm thu" subtitle={`${t.code} · Chi tiết công việc và tiêu chuẩn nghiệm thu`} actions={<button className="btn-primary" disabled={!submitAct || !!submitAct.disabledReason} title={submitAct?.disabledReason ?? ''} onClick={() => run(() => transition('task', t.id, 'submit', { expected_version: t.version, idempotencyKey: `submit:${t.id}:${t.version}` }), 'Đã trình nghiệm thu')}>Trình nghiệm thu</button>} />
      {readonly && <InfoBanner>{['completed', 'cancelled'].includes(t.status) ? 'Công việc đã đóng — chỉ xem.' : 'Bạn được quyền xem nhưng không được chỉnh sửa nội dung.'}</InfoBanner>}
      {isOverdue(t) && <InfoBanner tone="danger">Quá hạn từ {dt(t.due_at)} (derived từ due_at — không phải trạng thái).</InfoBanner>}
      <Grid>
        <Card title={t.title}>
          <div className="grid grid-cols-2 gap-4">
            <Kv label="Mã công việc">{t.code}</Kv><Kv label="Trạng thái">{statusPill(t)}</Kv>
            <Kv label="Owner">{userName(t.owner_id)} {!readonly && <button className="ml-1 text-[11px] font-normal text-brand-600 hover:underline" onClick={() => setOwnerChg({ owner_id: t.owner_id })}>Đổi</button>}</Kv><Kv label="Reviewer">{userName(t.reviewer_id)}</Kv>
            <Kv label="Deadline">{dt(t.due_at)}{t.original_due_at && t.original_due_at !== t.due_at && <span className="block text-[10.5px] font-normal text-ink-500">Hạn gốc {dt(t.original_due_at)}</span>}</Kv><Kv label="Ưu tiên"><PrioPill p={t.priority} /></Kv>
          </div>
          <div className="kicker mb-2 mt-5">Kết quả cần bàn giao</div>
          <Field label="Mô tả"><textarea className="input" readOnly={readonly} value={t.description || ''} placeholder="Mô tả kết quả cần đạt…" onChange={(e) => { t.description = e.target.value; persist() }} /></Field>
          <div className="mt-3">
            {(t.acceptance ?? []).map((a: any, i: number) => (
              <div key={i} className="flex items-start justify-between gap-2">
                <div className="flex-1"><Check checked={!!a.evidence || a.passed === true} title={<>{a.text}{a.required && <span className="text-errc-fg"> *</span>}</>} sub={a.passed === false ? `Không đạt: ${a.review_note ?? ''}` : a.evidence ? `Bằng chứng: ${a.evidence}` : 'Chờ bằng chứng'} /></div>
                <div className="flex gap-1 pt-2">
                  {isOwner && ['in_progress', 'accepted'].includes(t.status) && !a.evidence && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => setEvidence(i)}>Đính kèm</button>}
                  {isReviewer && t.status === 'submitted' && <><button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { a.passed = true; t.version++; persist() })}>Đạt</button><button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { a.passed = false; a.review_note = prompt('Lý do không đạt:') ?? ''; t.version++; persist() })}>Không đạt</button></>}
                </div>
              </div>
            ))}
          </div>
          <div className="kicker mb-1 mt-5">Tài liệu và bằng chứng</div>
          {evid.map((e) => <ListRow key={e.id} icon={FileText} title={e.name ?? e.object_key.split('/').pop()} sub={`Bản nháp · ${date(e.created_at).slice(0, 5)}`} right={<Pill tone="blue">Đã tải lên</Pill>} />)}
          {!evid.length && <p className="py-2 text-[12px] text-ink-500">Chưa có bằng chứng.</p>}
          {isOwner && !readonly && <button className="btn-ghost mt-2" onClick={() => setEvidence(Math.max(0, (t.acceptance ?? []).findIndex((a: any) => !a.evidence)))}><Plus size={14} />Tải bằng chứng</button>}
          {(subtasks.length > 0 || deps.length > 0 || !readonly) && (
            <div className="mt-5 border-t border-ink-200 pt-3">
              <div className="kicker mb-1">Việc con & phụ thuộc</div>
              {subtasks.map((s) => <ListRow key={s.id} to={`/tasks/${s.id}`} icon={CheckSquare} title={`${s.code} · ${s.title}`} sub={`${userName(s.owner_id)} · ${date(s.due_at)}`} right={<StatusBadge s={s.status} />} />)}
              {deps.map((d) => { const p = find('tasks', d.predecessor_id); return <ListRow key={d.id} icon={Clock} tone="amber" title={`Phụ thuộc: ${p?.code} · ${p?.title}`} sub="Finish-to-start — không tự dời deadline" right={<StatusBadge s={p?.status ?? 'draft'} />} /> })}
              {!readonly && <button className="btn-ghost mt-2 h-8" onClick={() => setSub({ owner_id: t.owner_id, due_at: '' })}><Plus size={13} />Việc con</button>}
            </div>
          )}
        </Card>
        <Col>
          <Card title="Tiến độ">
            <div className="flex items-center gap-3"><input type="range" className="flex-1 accent-[#2b6c47]" min={0} max={100} step={5} value={t.progress ?? 0} disabled={!isOwner || t.status !== 'in_progress'} onChange={(e) => run(() => { t.progress = Number(e.target.value); t.version++; persist() })} aria-label="Tiến độ" /><b className="text-[13px]">{t.progress ?? 0}%</b></div>
            <div className="mt-3 grid grid-cols-2 gap-3"><Kv label="Nguồn">{t.source?.label ?? t.source?.type ?? 'Giao trực tiếp'}</Kv><Kv label="Phụ thuộc">{deps.length ? find('tasks', deps[0].predecessor_id)?.title : t.project_id ? find('projects', t.project_id)?.name : '—'}</Kv></div>
            <div className="mt-3 flex flex-wrap gap-2">{isOwner && !readonly && <button className="btn-ghost" onClick={() => setExt({ proposed_due_at: '' })}>Xin gia hạn</button>}</div>
            <div className="mt-3 border-t border-ink-200 pt-3"><ActionBar entity="task" rec={t} /></div>
          </Card>
          <Card title="Lịch sử và trao đổi">
            <Timeline items={timeline.map((x, i) => ({ title: x.title, sub: x.sub, done: i > 0 || t.status !== 'submitted' }))} />
            <div className="mt-4 flex gap-2"><input className="input" placeholder="Trao đổi, dùng @Tên để nhắc…" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addComment()} /><button className="btn-primary" onClick={addComment}>Gửi</button></div>
          </Card>
        </Col>
      </Grid>
      <Modal open={!!ext} onClose={() => setExt(null)} title="Xin gia hạn" sub="Người duyệt sẽ nhận yêu cầu; hạn gốc được bảo toàn." footer={<><button className="btn-ghost" onClick={() => setExt(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!ext.proposed_due_at || !ext.reason) throw new ApiError(422, 'VALIDATION', 'Cần deadline đề xuất và lý do.')
        const approver = t.reviewer_id ?? find('departments', t.department_id)?.manager_user_id
        withIdempotency(`ext:${t.id}:${ext.proposed_due_at}`, '/extension', ext, () => insert('extension_requests', { task_id: t.id, requester_id: u.id, proposed_due_at: new Date(ext.proposed_due_at + 'T10:00:00Z').toISOString(), reason: ext.reason, status: 'pending', approver_id: approver }))
        emit('task.extension_requested', 'task', t.id, { title: `${u.display_name} xin gia hạn "${t.title}"`, link: '/tasks/my', recipients: [approver] }); persist(); setExt(null)
      }, 'Đã gửi yêu cầu gia hạn')}>Gửi</button></>}>
        {ext && <div className="space-y-3"><Field label="Deadline đề xuất *"><input className="input" type="date" value={ext.proposed_due_at} onChange={(e) => setExt({ ...ext, proposed_due_at: e.target.value })} /></Field><Field label="Lý do *"><textarea className="input" value={ext.reason ?? ''} onChange={(e) => setExt({ ...ext, reason: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!ownerChg} onClose={() => setOwnerChg(null)} title="Đổi người chịu trách nhiệm" footer={<><button className="btn-ghost" onClick={() => setOwnerChg(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!ownerChg.owner_id) throw new ApiError(422, 'VALIDATION', 'Không được để trống owner.')
        if (!ownerChg.reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do đổi owner.')
        if (ownerChg.owner_id === t.reviewer_id) throw new ApiError(422, 'SOD', 'Owner phải khác reviewer.')
        const old = t.owner_id; t.owner_id = ownerChg.owner_id; t.version++
        audit('task.owner_change', 'tasks', t.id, { owner_id: old }, { owner_id: t.owner_id }, ownerChg.reason)
        emit('task.owner_changed', 'task', t.id, { title: `Đổi owner việc "${t.title}"`, body: ownerChg.reason, link: `/tasks/${t.id}`, recipients: [old, t.owner_id] }); persist(); setOwnerChg(null)
      }, 'Đã đổi owner, thông báo người cũ và mới')}>Lưu</button></>}>
        {ownerChg && <div className="space-y-3"><Field label="Owner mới"><UserSelect value={ownerChg.owner_id} onChange={(v) => setOwnerChg({ ...ownerChg, owner_id: v })} /></Field><Field label="Lý do *"><input className="input" value={ownerChg.reason ?? ''} onChange={(e) => setOwnerChg({ ...ownerChg, reason: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!sub} onClose={() => setSub(null)} title="Tạo việc con" footer={<><button className="btn-ghost" onClick={() => setSub(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!sub.title || !sub.owner_id || !sub.due_at) throw new ApiError(422, 'VALIDATION', 'Việc con cần tiêu đề, owner và deadline.')
        insert('tasks', { code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), title: sub.title, parent_id: t.id, department_id: t.department_id, owner_id: sub.owner_id, reviewer_id: t.owner_id === sub.owner_id ? t.reviewer_id : t.owner_id, status: 'draft', priority: t.priority, due_at: new Date(sub.due_at + 'T10:00:00Z').toISOString(), acceptance: [{ text: 'Hoàn thành theo yêu cầu', required: true, evidence: null }], contributors: [], progress: 0 }); persist(); setSub(null)
      }, 'Đã tạo việc con')}>Tạo</button></>}>
        {sub && <div className="space-y-3"><Field label="Tiêu đề *"><input className="input" value={sub.title ?? ''} onChange={(e) => setSub({ ...sub, title: e.target.value })} /></Field><Field label="Owner *"><UserSelect value={sub.owner_id} onChange={(v) => setSub({ ...sub, owner_id: v })} /></Field><Field label="Deadline *"><input className="input" type="date" value={sub.due_at} onChange={(e) => setSub({ ...sub, due_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-04-04 ----------------
const RR: Record<string, string> = { none: 'Không lặp (một lần)', weekly: 'Thứ Sáu hằng tuần', monthly: 'Ngày 28 hằng tháng' }
export function TaskNew() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [f, setF] = useState<any>({ title: '', priority: 'P1', department_id: u.department_id, rrule: 'weekly', due_at: '', end_date: '', acceptance: '', source: '' })
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [idem] = useState(() => crypto.randomUUID())
  const tpls = T('task_templates')
  const preview = (() => { if (!f.due_at) return []; const s = new Date(f.due_at); const end = f.end_date ? new Date(f.end_date + 'T23:59') : null; const out: Date[] = []; for (let i = 0; i < (f.rrule === 'none' ? 1 : 4); i++) { const d = new Date(s); if (f.rrule === 'weekly') d.setDate(d.getDate() + 7 * i); if (f.rrule === 'monthly') d.setMonth(d.getMonth() + i); if (end && d > end) break; out.push(d) } return out })()
  const create = (assign: boolean) => run(() => {
    const e: Record<string, string> = {}
    if (!f.title?.trim()) e.title = 'Bắt buộc'
    if (!f.owner_id) e.owner_id = 'Bắt buộc'
    if (!f.reviewer_id) e.reviewer_id = 'Bắt buộc'
    if (f.reviewer_id && f.reviewer_id === f.owner_id) e.reviewer_id = 'Reviewer phải khác owner'
    if (assign && !f.due_at) e.due_at = 'Bắt buộc'
    if (f.rrule !== 'none' && !f.end_date) e.end_date = 'Lịch lặp cần ngày kết thúc'
    setErrs(e)
    if (Object.keys(e).length) throw new ApiError(422, 'VALIDATION', 'Bổ sung các trường bắt buộc trước khi gửi.', e)
    const res = withIdempotency(idem, 'POST /tasks', f, () => {
      let tplId: string | null = null, key: string | null = null
      if (f.rrule !== 'none') { const tp = insert('task_templates', { code: 'REC-' + String(tpls.length + 1).padStart(2, '0'), title: f.title, department_id: f.department_id, owner_id: f.owner_id, reviewer_id: f.reviewer_id, rrule: f.rrule, weekday: 5, monthday: 28, time: f.due_at.slice(11, 16), timezone: 'Asia/Ho_Chi_Minh', end_date: f.end_date, priority: f.priority, status: 'active' }); tplId = tp.id; key = `${tp.code}:${f.due_at.slice(0, 10)}`; tp.last_generated_key = key }
      const tk = insert('tasks', { title: f.title, description: f.acceptance, department_id: f.department_id, owner_id: f.owner_id, reviewer_id: f.reviewer_id, priority: f.priority, code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), status: 'draft', due_at: f.due_at ? new Date(f.due_at).toISOString() : null, original_due_at: f.due_at ? new Date(f.due_at).toISOString() : null, acceptance: [{ text: f.acceptance || 'Hoàn thành theo yêu cầu', required: true, evidence: null }], progress: 0, comments: [], history: [], contributors: [], template_id: tplId, recurrence_key: key, source: f.source ? { type: 'manual', label: f.source } : null })
      audit('task.create', 'tasks', tk.id, null, tk); persist()
      return { id: tk.id }
    })
    if (assign) transition('task', res.id, 'assign', { expected_version: find('tasks', res.id)!.version, idempotencyKey: idem + ':assign' })
    nav(`/tasks/${res.id}`)
  }, assign ? 'Đã tạo và giao việc' : 'Đã lưu nháp')
  const generate = (tpl: Rec) => run(() => {
    const d = new Date()
    const key = tpl.rrule === 'weekly' ? `${tpl.code}:${d.getFullYear()}-W${Math.ceil(((d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 864e5 + 1) / 7)}` : `${tpl.code}:${d.getFullYear()}-${d.getMonth() + 1}`
    if (T('tasks').some((t) => t.recurrence_key === key)) throw new ApiError(409, 'DUPLICATE_INSTANCE', `Instance ${key} đã tồn tại — không tạo trùng.`)
    const due = new Date(); due.setDate(due.getDate() + 3)
    insert('tasks', { code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), title: `${tpl.title} (${key.split(':')[1]})`, department_id: tpl.department_id, owner_id: tpl.owner_id, reviewer_id: tpl.reviewer_id, status: 'assigned', priority: tpl.priority, due_at: due.toISOString(), original_due_at: due.toISOString(), recurrence_key: key, template_id: tpl.id, acceptance: [{ text: 'Nộp đúng mẫu', required: true, evidence: null }], contributors: [], progress: 0 })
    tpl.last_generated_key = key; persist()
  }, 'Đã tạo instance theo recurrence key duy nhất')
  return (
    <div>
      <PageHeader ui="UI-04-04" title="Tạo công việc định kỳ" subtitle="Khởi tạo nhiệm vụ, tiêu chuẩn và lịch lặp" actions={<button className="btn-primary" onClick={() => create(true)}>Giao việc</button>} />
      <Grid>
        <Col>
          <Card title="Tạo công việc định kỳ">
            <div className="space-y-3">
              <Field label="Tiêu đề *" error={errs.title}><input className="input" value={f.title} placeholder="Đối soát báo cáo tuần" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Field label="Người chịu trách nhiệm *" error={errs.owner_id}><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v, department_id: find('users', v)?.department_id ?? f.department_id })} /></Field>
                <Field label="Reviewer *" error={errs.reviewer_id}><UserSelect value={f.reviewer_id} onChange={(v) => setF({ ...f, reviewer_id: v })} /></Field>
                <Field label="Phòng ban"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
                <Field label="Ưu tiên"><select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="P0">Khẩn cấp</option><option value="P1">Cao</option><option value="P2">Vừa</option><option value="P3">Thấp</option></select></Field>
                <Field label="Deadline đầu tiên" error={errs.due_at}><input className="input" type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} /></Field>
                <Field label="Lịch lặp"><select className="input" value={f.rrule} onChange={(e) => setF({ ...f, rrule: e.target.value })}>{Object.entries(RR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                <Field label="Kết thúc lịch" error={errs.end_date}><input className="input" type="date" disabled={f.rrule === 'none'} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
                <Field label="Liên kết nguồn"><input className="input" value={f.source} placeholder="Báo cáo tuần" onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
              </div>
              <Field label="Tiêu chuẩn nghiệm thu"><textarea className="input" value={f.acceptance} placeholder="Báo cáo đã đối soát nguồn, chênh lệch có giải thích, bằng chứng kèm theo." onChange={(e) => setF({ ...f, acceptance: e.target.value })} /></Field>
              <div className="flex gap-2"><button className="btn-ghost" onClick={() => create(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => create(true)}>Giao việc</button></div>
              <p className="text-[10.5px] text-ink-500">Idempotency-Key {idem.slice(0, 8)}… — bấm lại không tạo trùng.</p>
            </div>
          </Card>
          <Card title="Template đang chạy" pad={false}>
            <Table rows={tpls} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Tên' }, { key: 'r', label: 'Lặp', render: (r) => RR[r.rrule] ?? r.rrule }, { key: 'k', label: 'Key gần nhất', render: (r) => <span className="font-mono text-[10.5px]">{r.last_generated_key ?? '—'}</span> }, { key: 'a', label: '', render: (r) => <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => generate(r)}>Sinh kỳ này</button> }]} />
          </Card>
        </Col>
        <Col>
          <Card title="Xem trước lịch lặp">
            {preview.length ? <Timeline items={preview.map((d) => ({ title: d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }), sub: `${d.toLocaleDateString('vi-VN', { weekday: 'long' })}, ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` }))} /> : <p className="text-[12px] text-ink-500">Chọn deadline đầu tiên để xem lịch.</p>}
            <div className="mt-4"><InfoBanner>Mỗi lần lặp tạo một công việc độc lập, không trùng khi thử lại.</InfoBanner></div>
          </Card>
          <Card title="Người nhận">
            <ListRow icon={Users} title={f.owner_id ? userName(f.owner_id) : 'Chưa chọn'} sub="Owner chịu trách nhiệm" right={<Pill tone="blue">Chủ trì</Pill>} />
            <ListRow icon={CheckSquare} title={f.reviewer_id ? userName(f.reviewer_id) : 'Chưa chọn'} sub="Nghiệm thu" right={<Pill tone="blue">Reviewer</Pill>} />
          </Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-04-05 ----------------
export function TaskCalendar() {
  useDB()
  const nav = useNavigate()
  const [offset, setOffset] = useState(0)
  const [view, setView] = useState('month')
  const [day, setDay] = useState(todayKey())
  const [selId, setSelId] = useState<string | null>(null)
  const rows = scoped('task', T('tasks')).filter((t) => t.status !== 'cancelled' && t.due_at)
  const meetings = T('meetings').filter((mt) => check('meeting', 'read', mt).ok)
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + offset)
  const y = base.getFullYear(), m = base.getMonth()
  const first = (new Date(y, m, 1).getDay() + 6) % 7
  const days = new Date(y, m + 1, 0).getDate()
  const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => i - first + 1)
  const dayItems = rows.filter((t) => keyOf(t.due_at) === day)
  const sel = find('tasks', selId) ?? dayItems[0]
  return (
    <div>
      <PageHeader ui="UI-04-05" title="Lịch công việc" subtitle={`Lịch công việc · Tháng ${m + 1}/${y}`} actions={<Link to="/tasks/new" className="btn-primary"><Plus size={14} />Tạo công việc</Link>} />
      <Grid>
        <Card title={`Tháng ${m + 1}, ${y}`} meta={<span className="flex items-center gap-1"><button onClick={() => setOffset(offset - 1)} aria-label="Tháng trước">‹</button><button onClick={() => { setOffset(0); setDay(todayKey()) }}>Hôm nay</button><button onClick={() => setOffset(offset + 1)} aria-label="Tháng sau">›</button></span>}>
          <Tabs value={view} onChange={setView} tabs={[{ key: 'month', label: 'Tháng' }, { key: 'list', label: 'Danh sách' }]} />
          {view === 'month' ? (
            <div className="overflow-x-auto"><div className="grid min-w-[640px] grid-cols-7 border-l border-t border-ink-200">
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} className="border-b border-r border-ink-200 bg-[#f4f6f4] py-2 text-center text-[11px] font-semibold text-ink-600">{d}</div>)}
              {cells.map((d, i) => {
                const k = d > 0 && d <= days ? `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''
                const its = k ? rows.filter((t) => keyOf(t.due_at) === k) : []
                const mts = k ? meetings.filter((mt) => keyOf(mt.start_at) === k) : []
                return (
                  <button key={i} disabled={!k} onClick={() => { setDay(k); setSelId(null) }} className={`min-h-[86px] border-b border-r border-ink-200 p-1.5 text-left align-top ${k === day ? 'bg-[#e8f1ea]' : 'bg-white'} ${!k ? 'cursor-default' : ''}`}>
                    {k && <div className="text-[11.5px] font-semibold">{d}</div>}
                    {mts.slice(0, 1).map((mt) => <div key={mt.id} className="mt-1 truncate rounded bg-[#e4efe6] px-1 py-0.5 text-[9.5px] text-brand-700">{mt.title}</div>)}
                    {its.slice(0, 2).map((t) => <div key={t.id} className={`mt-1 truncate rounded px-1 py-0.5 text-[9.5px] ${isOverdue(t) ? 'bg-warnc-bg text-warnc-fg' : 'bg-[#e4efe6] text-brand-700'}`}>{t.title}</div>)}
                    {its.length > 2 && <div className="text-[9.5px] text-ink-500">+{its.length - 2}</div>}
                  </button>
                )
              })}
            </div></div>
          ) : <Table rows={rows.filter((t) => keyOf(t.due_at).startsWith(`${y}-${String(m + 1).padStart(2, '0')}`))} onRow={(t) => nav(`/tasks/${t.id}`)} cols={[{ key: 'due', label: 'Ngày', render: (t) => date(t.due_at), sort: (t) => t.due_at }, { key: 'title', label: 'Công việc', render: (t) => `${t.code} · ${t.title}` }, { key: 's', label: 'Trạng thái', render: statusPill }]} />}
        </Card>
        <Col>
          <Card title={new Date(day + 'T05:00:00Z').toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit' })}>
            {dayItems.map((t) => <ListRow key={t.id} onClick={() => setSelId(t.id)} icon={t.status === 'completed' ? CheckSquare : Clock} tone={t.status === 'completed' ? 'green' : 'amber'} title={`${t.code} · ${t.title}`} sub={`${new Date(t.due_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} · ${deptName(t.department_id)}`} right={statusPill(t)} />)}
            {!dayItems.length && <p className="text-[12px] text-ink-500">Không có công việc đến hạn ngày này.</p>}
          </Card>
          {sel && <Card title="Sự kiện đã chọn">
            <div className="grid grid-cols-2 gap-3"><Kv label="Công việc">{sel.code}</Kv><Kv label="Deadline">{dt(sel.due_at)}</Kv><Kv label="Owner">{userName(sel.owner_id)}</Kv><Kv label="Trạng thái">{statusPill(sel)}</Kv></div>
            <Link to={`/tasks/${sel.id}`} className="btn-ghost mt-3">Xin gia hạn / mở chi tiết</Link>
          </Card>}
        </Col>
      </Grid>
    </div>
  )
}
