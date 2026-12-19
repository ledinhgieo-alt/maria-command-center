import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Paperclip, MessageSquare, ChevronLeft, ChevronRight, AlertTriangle } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, withIdempotency, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName, activeUsers, headOf } from '../lib/rbac'
import { availableActions, STATUS_LABEL, transition } from '../lib/machines'
import { date, dt, isOverdue, PRIO_STYLE } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const COLS = ['draft', 'assigned', 'accepted', 'in_progress', 'submitted', 'completed']

function useFilters() {
  const [sp] = useSearchParams()
  const [f, setF] = useState({ q: '', dept: '', prio: '', overdue: sp.get('filter') === 'overdue', mine: false })
  const apply = (rows: Rec[]) => rows.filter((t) =>
    (!f.q || `${t.code} ${t.title}`.toLowerCase().includes(f.q.toLowerCase())) && (!f.dept || t.department_id === f.dept) && (!f.prio || t.priority === f.prio) && (!f.overdue || isOverdue(t)) && (!f.mine || t.owner_id === me().id))
  const bar = (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <input className="input w-48" placeholder="Tìm mã, tiêu đề…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <div className="w-52"><DeptSelect value={f.dept} onChange={(v) => setF({ ...f, dept: v })} /></div>
      <select className="input w-auto" value={f.prio} onChange={(e) => setF({ ...f, prio: e.target.value })}><option value="">Mọi ưu tiên</option>{['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p}>{p}</option>)}</select>
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={f.overdue} onChange={(e) => setF({ ...f, overdue: e.target.checked })} />Quá hạn</label>
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={f.mine} onChange={(e) => setF({ ...f, mine: e.target.checked })} />Tôi là owner</label>
    </div>
  )
  return { apply, bar }
}

function TaskTitle({ t }: { t: Rec }) {
  return (
    <div className="min-w-0">
      <Link to={`/tasks/${t.id}`} className="font-medium hover:text-brand-700">{t.title}</Link>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-400">
        <span className="font-mono">{t.code}</span>
        {t.source && <span>· từ {t.source.label ?? t.source.type}</span>}
        {t.blocked && <Badge className="bg-red-50 text-red-700 ring-red-200">Blocked</Badge>}
      </div>
    </div>
  )
}

// ---------------- UI-04-01 ----------------
export function MyTasks() {
  useDB()
  const u = me()
  const nav = useNavigate()
  const [tab, setTab] = useState('owner')
  const all = scoped('task', T('tasks'))
  const sets: Record<string, Rec[]> = {
    owner: all.filter((t) => t.owner_id === u.id && !['completed', 'cancelled'].includes(t.status)),
    review: all.filter((t) => t.reviewer_id === u.id && t.status === 'submitted'),
    contrib: all.filter((t) => (t.contributors ?? []).includes(u.id)),
    created: all.filter((t) => t.created_by === u.id),
    ext: [],
    done: all.filter((t) => t.owner_id === u.id && t.status === 'completed'),
  }
  const exts = T('extension_requests').filter((e) => e.approver_id === u.id && e.status === 'pending')
  return (
    <div>
      <PageHeader ui="UI-04-01" title="Công việc của tôi" subtitle="Mỗi việc có đúng một người chịu trách nhiệm; hoàn thành chỉ sau nghiệm thu." actions={<Link to="/tasks/new" className="btn-primary">Tạo việc</Link>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'owner', label: `Tôi chịu trách nhiệm (${sets.owner.length})` }, { key: 'review', label: `Chờ tôi nghiệm thu (${sets.review.length})` }, { key: 'contrib', label: `Tôi phối hợp (${sets.contrib.length})` }, { key: 'created', label: `Tôi giao (${sets.created.length})` }, { key: 'ext', label: `Xin gia hạn chờ duyệt (${exts.length})` }, { key: 'done', label: 'Đã xong' }]} />
      {tab === 'ext' ? (
        <Card pad={false}><Table rows={exts} empty="Không có yêu cầu gia hạn." cols={[
          { key: 'task', label: 'Việc', render: (e) => <Link className="link" to={`/tasks/${e.task_id}`}>{find('tasks', e.task_id)?.title}</Link> },
          { key: 'orig', label: 'Hạn hiện tại', render: (e) => date(find('tasks', e.task_id)?.due_at) },
          { key: 'proposed', label: 'Đề xuất', render: (e) => date(e.proposed_due_at) }, { key: 'reason', label: 'Lý do' },
          { key: 'act', label: '', render: (e) => <div className="flex gap-1"><button className="btn-primary px-2 py-1 text-xs" onClick={() => decideExt(e, true)}>Duyệt</button><button className="btn-danger px-2 py-1 text-xs" onClick={() => decideExt(e, false)}>Từ chối</button></div> },
        ]} /></Card>
      ) : (
        <Card pad={false}><Table rows={sets[tab]} onRow={(t) => nav(`/tasks/${t.id}`)} empty="Không có việc." cols={[
          { key: 'title', label: 'Việc', render: (t) => <TaskTitle t={t} /> },
          { key: 'priority', label: 'Ưu tiên', render: (t) => <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${PRIO_STYLE[t.priority]}`}>{t.priority}</span> },
          { key: 'dept', label: 'Đơn vị', render: (t) => deptName(t.department_id) },
          { key: 'owner', label: 'Owner', render: (t) => userName(t.owner_id) },
          { key: 'due', label: 'Hạn', sort: (t) => t.due_at, render: (t) => <span className={isOverdue(t) ? 'font-medium text-red-600' : ''}>{dt(t.due_at)}{isOverdue(t) && ' · quá hạn'}</span> },
          { key: 'status', label: 'Trạng thái', render: (t) => <StatusBadge s={t.status} /> },
          { key: 'progress', label: '%', render: (t) => `${t.progress ?? 0}%` },
        ]} /></Card>
      )}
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
    if (ok) { t.due_at = e.proposed_due_at; t.version++ } // original_due_at được bảo toàn
    audit(`task.extension.${ok ? 'approve' : 'reject'}`, 'tasks', t.id, null, { due_at: t.due_at }, reason ?? undefined)
    emit('task.extension', 'task', t.id, { title: `Gia hạn "${t.title}" ${ok ? 'được duyệt' : 'bị từ chối'}`, link: `/tasks/${t.id}`, recipients: [e.requester_id] })
    persist()
  }, ok ? 'Đã duyệt gia hạn (hạn gốc được bảo toàn).' : 'Đã từ chối gia hạn.')
}

// ---------------- UI-04-02 ----------------
export function TaskBoard() {
  useDB()
  const nav = useNavigate()
  const { apply, bar } = useFilters()
  const rows = apply(scoped('task', T('tasks')))
  const [drag, setDrag] = useState<Rec | null>(null)
  const drop = (status: string) => {
    if (!drag || drag.status === status) return
    const act = availableActions('task', drag).find((a) => a.to === status)
    if (!act) return toast('err', `Không có chuyển trạng thái hợp lệ ${STATUS_LABEL[drag.status]} → ${STATUS_LABEL[status]}.`, '409 INVALID_TRANSITION')
    if (act.disabledReason) return toast('err', act.disabledReason, '403 FORBIDDEN')
    let reason: string | undefined
    if (act.reason) { reason = prompt(`${act.label} — nhập lý do:`) ?? undefined; if (!reason) return }
    run(() => transition('task', drag.id, act.code, { expected_version: drag.version, reason, idempotencyKey: `kanban:${drag.id}:${act.code}:${drag.version}` }), `${act.label}: ${drag.title}`)
    setDrag(null)
  }
  return (
    <div>
      <PageHeader ui="UI-04-02" title="Kanban công việc" subtitle="Kéo thả gọi transition hợp lệ của state machine (không cập nhật status trực tiếp)." actions={<Link to="/tasks/new" className="btn-primary">Tạo việc</Link>} />
      {bar}
      <div className="flex gap-3 overflow-x-auto pb-3">
        {COLS.map((c) => {
          const items = rows.filter((t) => t.status === c)
          return (
            <div key={c} className="w-72 shrink-0 rounded-xl bg-ink-100/70 p-2" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(c)}>
              <div className="mb-2 flex items-center justify-between px-1 text-xs font-semibold text-ink-600"><span>{STATUS_LABEL[c]}</span><span>{items.length}</span></div>
              <div className="space-y-2">
                {items.map((t) => (
                  <div key={t.id} draggable onDragStart={() => setDrag(t)} onClick={() => nav(`/tasks/${t.id}`)} className={`cursor-grab rounded-lg border bg-white p-2.5 text-sm shadow-sm hover:border-brand-300 ${isOverdue(t) ? 'border-red-300' : 'border-ink-200'}`}>
                    <div className="mb-1 flex items-center justify-between gap-1"><span className="font-mono text-[10px] text-ink-400">{t.code}</span><span className={`rounded px-1.5 text-[10px] font-semibold ${PRIO_STYLE[t.priority]}`}>{t.priority}</span></div>
                    <div className="font-medium leading-snug">{t.title}</div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-500"><span>{userName(t.owner_id)}</span><span className={isOverdue(t) ? 'font-semibold text-red-600' : ''}>{date(t.due_at)}</span></div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <p className="text-[11px] text-ink-400">Đã huỷ: {rows.filter((t) => t.status === 'cancelled').length} việc (ẩn khỏi bảng).</p>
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
  const [dep, setDep] = useState('')
  const [tab, setTab] = useState('main')
  if (!t) return <Empty text="Không tìm thấy công việc hoặc bạn không có quyền xem." />
  const c = check('task', 'read', t)
  if (!c.ok) return <Forbidden reason="Công việc này nằm ngoài phạm vi của bạn (404 che tồn tại)." />
  const u = me()
  const isOwner = u.id === t.owner_id
  const isReviewer = u.id === t.reviewer_id
  const canEdit = check('task', 'update', t).ok && !['completed', 'cancelled'].includes(t.status)
  const subtasks = T('tasks').filter((x) => x.parent_id === t.id)
  const deps = T('task_dependencies').filter((d) => d.successor_id === t.id && d.successor_type === 'task')
  const blockers = deps.map((d) => find('tasks', d.predecessor_id)).filter((x) => x && x.status !== 'completed')
  const setEvidence = (i: number) => run(() => {
    if (!isOwner) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner cập nhật bằng chứng.')
    const v = prompt('Tên file / link bằng chứng (lưu private, kiểm quyền mỗi lần tải):')
    if (!v) return
    t.acceptance[i].evidence = v; t.version++
    insert('task_evidence', { task_id: t.id, criterion: i, object_key: `private/tasks/${t.id}/${v}`, mime: 'application/octet-stream', scan_state: 'clean' })
    audit('task.evidence.add', 'tasks', t.id, null, { criterion: t.acceptance[i].text }); persist()
  }, 'Đã đính kèm bằng chứng.')
  const addComment = () => run(() => {
    if (!comment.trim()) throw new ApiError(422, 'VALIDATION', 'Nội dung trống.')
    const mentions = activeUsers().filter((x) => comment.includes('@' + x.display_name.split(' ').pop()))
    const allowed = mentions.filter((m) => check('task', 'read', t, m).ok)
    const denied = mentions.filter((m) => !allowed.includes(m))
    ;(t.comments ??= []).push({ id: crypto.randomUUID(), by: u.id, text: comment, at: nowIso() }); t.version++
    if (allowed.length) emit('task.mention', 'task', t.id, { title: `${u.display_name} nhắc bạn trong "${t.title}"`, link: `/tasks/${t.id}`, recipients: allowed.map((m) => m.id) })
    if (denied.length) toast('info', `Không gửi thông báo cho ${denied.map((d) => d.display_name).join(', ')} (không có quyền xem việc).`)
    persist(); setComment('')
  }, 'Đã bình luận.')
  const updateProgress = (v: number) => run(() => { if (!isOwner) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner cập nhật tiến độ.'); t.progress = v; t.version++; audit('task.progress', 'tasks', t.id, null, { progress: v }); persist() })
  const reviewCriterion = (i: number, passed: boolean) => run(() => {
    if (!isReviewer) throw new ApiError(403, 'FORBIDDEN', 'Chỉ reviewer đánh giá tiêu chí.')
    t.acceptance[i].passed = passed; t.acceptance[i].review_note = passed ? '' : prompt('Lý do không đạt:') ?? ''; t.version++; persist()
  })
  return (
    <div>
      <PageHeader ui="UI-04-03" title={t.title} subtitle={<><span className="font-mono">{t.code}</span> · {deptName(t.department_id)} · tạo bởi {userName(t.created_by)} {t.source && <>· nguồn: {t.source.type === 'decision' ? <Link className="link" to="/meetings/decisions">{t.source.label}</Link> : t.source.label}</>}</>} actions={<><span className={`rounded px-2 py-0.5 text-xs font-semibold ${PRIO_STYLE[t.priority]}`}>{t.priority}</span><StatusBadge s={t.status} /></>} />
      {isOverdue(t) && <InfoBanner tone="danger">Quá hạn từ {dt(t.due_at)} (tính theo Asia/Ho_Chi_Minh, derived từ due_at — không phải trạng thái).</InfoBanner>}
      {blockers.length > 0 && <InfoBanner tone="warn">Bị chặn bởi việc phụ thuộc chưa xong: {blockers.map((b) => b!.code).join(', ')}. Hệ thống không tự dời deadline.</InfoBanner>}
      <Card className="mb-4" title="Thao tác"><ActionBar entity="task" rec={t} /></Card>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'main', label: 'Chi tiết & nghiệm thu' }, { key: 'sub', label: `Việc con & phụ thuộc (${subtasks.length + deps.length})` }, { key: 'cmt', label: `Bình luận (${t.comments?.length ?? 0})` }, { key: 'audit', label: 'Lịch sử' }]} />
      {tab === 'main' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title="Thông tin" className="xl:col-span-1" actions={canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setOwnerChg({ owner_id: t.owner_id })}>Đổi owner</button>}>
            <KV items={[['Owner (chịu trách nhiệm cuối)', userName(t.owner_id)], ['Người nghiệm thu', userName(t.reviewer_id)], ['Phối hợp', (t.contributors ?? []).map(userName).join(', ') || '—'], ['Hạn', dt(t.due_at)], ['Hạn gốc', dt(t.original_due_at ?? t.due_at)], ['Dự án', t.project_id ? <Link className="link" to={`/projects/${t.project_id}`}>{find('projects', t.project_id)?.code}</Link> : '—'], ['OKR', t.objective_id || t.kr_id ? <Link className="link" to={`/okrs/objectives/${t.objective_id ?? find('key_results', t.kr_id)?.objective_id}`}>Mở OKR</Link> : '—'], ['Mô tả', t.description || '—']]} />
            {isOwner && !['completed', 'cancelled'].includes(t.status) && <button className="btn-ghost mt-3 w-full justify-center" onClick={() => setExt({ proposed_due_at: '' })}>Xin gia hạn (CC04.12)</button>}
            {canEdit && <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!t.blocked} onChange={(e) => run(() => { t.blocked = e.target.checked; t.version++; persist() })} />Đánh dấu bị chặn (flag, không đổi state)</label>}
          </Card>
          <Card title="Tiến độ & tiêu chuẩn nghiệm thu (CC04.05, CC04.10, CC04.13)" className="xl:col-span-2">
            <div className="mb-3 flex items-center gap-3">
              <span className="text-sm text-ink-500">Tiến độ tự báo:</span>
              <input type="range" min={0} max={100} step={10} value={t.progress ?? 0} disabled={!isOwner || t.status !== 'in_progress'} onChange={(e) => updateProgress(Number(e.target.value))} aria-label="Tiến độ" />
              <b>{t.progress ?? 0}%</b>
              <span className="text-[11px] text-ink-400">(trạng thái nghiệm thu tách khỏi %)</span>
            </div>
            <ul className="space-y-2">
              {(t.acceptance ?? []).map((a: any, i: number) => (
                <li key={i} className="rounded-lg border border-ink-200 p-2.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{a.required && <b className="text-red-600">* </b>}{a.text}</span>
                    <span className="flex items-center gap-1">
                      {a.passed === true && <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Đạt</Badge>}
                      {a.passed === false && <Badge className="bg-red-50 text-red-700 ring-red-200">Không đạt</Badge>}
                      {isReviewer && t.status === 'submitted' && <><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => reviewCriterion(i, true)}>Đạt</button><button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => reviewCriterion(i, false)}>Không đạt</button></>}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-ink-500"><Paperclip size={12} />{a.evidence ?? <span className="text-amber-700">Chưa có bằng chứng</span>}{isOwner && ['in_progress', 'accepted'].includes(t.status) && <button className="link" onClick={() => setEvidence(i)}>Đính kèm</button>}</div>
                  {a.review_note && <div className="mt-1 text-xs text-red-700">Reviewer: {a.review_note}</div>}
                </li>
              ))}
            </ul>
            {(t.return_count ?? 0) > 0 && <p className="mt-2 text-xs text-ink-500">Đã trả lại {t.return_count} lần · mở lại {t.reopen_count ?? 0} lần.</p>}
          </Card>
        </div>
      )}
      {tab === 'sub' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Việc con (CC04.06)" actions={canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setSub({ owner_id: t.owner_id, due_at: '' })}>+ Việc con</button>}>
            {subtasks.length ? subtasks.map((s) => <Link key={s.id} to={`/tasks/${s.id}`} className="flex items-center justify-between border-b border-ink-100 py-2 text-sm last:border-0"><span>{s.code} · {s.title} <span className="text-xs text-ink-400">({userName(s.owner_id)}, {date(s.due_at)})</span></span><StatusBadge s={s.status} /></Link>) : <Empty text="Chưa có việc con." />}
          </Card>
          <Card title="Phụ thuộc finish-to-start (CC04.08)">
            {deps.map((d) => { const p = find('tasks', d.predecessor_id); return <div key={d.id} className="flex justify-between border-b border-ink-100 py-2 text-sm">{p?.code} · {p?.title}<StatusBadge s={p?.status ?? '—'} /></div> })}
            {canEdit && <div className="mt-2 flex gap-2"><select className="input" value={dep} onChange={(e) => setDep(e.target.value)}><option value="">— Việc phải xong trước —</option>{scoped('task', T('tasks')).filter((x) => x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}</select><button className="btn-ghost" onClick={() => run(() => {
              if (!dep) return
              // phát hiện chu trình
              const stack = [t.id]; const seen = new Set<string>()
              while (stack.length) { const n = stack.pop()!; if (n === dep) throw new ApiError(422, 'CYCLE', 'Phụ thuộc vòng — bị chặn.'); if (seen.has(n)) continue; seen.add(n); T('task_dependencies').filter((x) => x.predecessor_id === n).forEach((x) => stack.push(x.successor_id)) }
              insert('task_dependencies', { predecessor_type: 'task', predecessor_id: dep, successor_type: 'task', successor_id: t.id, kind: 'FS' }); persist(); setDep('')
            }, 'Đã thêm phụ thuộc.')}>Thêm</button></div>}
          </Card>
        </div>
      )}
      {tab === 'cmt' && (
        <Card title="Bình luận (CC04.11) — chỉ người có quyền xem việc thấy nội dung">
          <ul className="mb-3 space-y-2">{(t.comments ?? []).map((cm: any) => <li key={cm.id} className="rounded-lg bg-ink-50 p-2 text-sm"><b>{userName(cm.by)}</b> <span className="text-[11px] text-ink-400">{dt(cm.at)}</span><div>{cm.text}</div></li>)}</ul>
          <div className="flex gap-2"><input className="input" placeholder="Nhập bình luận, dùng @Tên để nhắc (vd: @Hà, @Hùng)…" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addComment()} /><button className="btn-primary" onClick={addComment}><MessageSquare size={14} />Gửi</button></div>
        </Card>
      )}
      {tab === 'audit' && <Card><History rec={t} /></Card>}

      <Modal open={!!ext} onClose={() => setExt(null)} title="Xin gia hạn" footer={<><button className="btn-ghost" onClick={() => setExt(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!ext.proposed_due_at || !ext.reason) throw new ApiError(422, 'VALIDATION', 'Cần deadline đề xuất và lý do.')
        const approver = t.reviewer_id ?? find('departments', t.department_id)?.manager_user_id
        withIdempotency(`ext:${t.id}:${ext.proposed_due_at}`, '/extension', ext, () => insert('extension_requests', { task_id: t.id, requester_id: u.id, proposed_due_at: new Date(ext.proposed_due_at + 'T10:00:00Z').toISOString(), reason: ext.reason, status: 'pending', approver_id: approver }))
        emit('task.extension_requested', 'task', t.id, { title: `${u.display_name} xin gia hạn "${t.title}"`, link: '/tasks/my', recipients: [approver] })
        persist(); setExt(null)
      }, 'Đã gửi yêu cầu gia hạn.')}>Gửi</button></>}>
        {ext && <div className="space-y-3"><Field label="Deadline đề xuất"><input className="input" type="date" value={ext.proposed_due_at} onChange={(e) => setExt({ ...ext, proposed_due_at: e.target.value })} /></Field><Field label="Lý do"><textarea className="input" value={ext.reason ?? ''} onChange={(e) => setExt({ ...ext, reason: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!ownerChg} onClose={() => setOwnerChg(null)} title="Đổi người chịu trách nhiệm (CC04.03)" footer={<><button className="btn-ghost" onClick={() => setOwnerChg(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!ownerChg.owner_id) throw new ApiError(422, 'VALIDATION', 'Không được để trống owner.')
        if (!ownerChg.reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do đổi owner.')
        if (ownerChg.owner_id === t.reviewer_id) throw new ApiError(422, 'SOD', 'Owner phải khác reviewer.')
        const old = t.owner_id
        t.owner_id = ownerChg.owner_id; t.version++
        audit('task.owner_change', 'tasks', t.id, { owner_id: old }, { owner_id: t.owner_id }, ownerChg.reason)
        emit('task.owner_changed', 'task', t.id, { title: `Đổi owner việc "${t.title}"`, body: ownerChg.reason, link: `/tasks/${t.id}`, recipients: [old, t.owner_id] })
        persist(); setOwnerChg(null)
      }, 'Đã đổi owner, thông báo người cũ và mới.')}>Lưu</button></>}>
        {ownerChg && <div className="space-y-3"><Field label="Owner mới"><UserSelect value={ownerChg.owner_id} onChange={(v) => setOwnerChg({ ...ownerChg, owner_id: v })} /></Field><Field label="Lý do"><input className="input" value={ownerChg.reason ?? ''} onChange={(e) => setOwnerChg({ ...ownerChg, reason: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!sub} onClose={() => setSub(null)} title="Tạo việc con" footer={<><button className="btn-ghost" onClick={() => setSub(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!sub.title || !sub.owner_id || !sub.due_at) throw new ApiError(422, 'VALIDATION', 'Việc con cần tiêu đề, owner và deadline.')
        insert('tasks', { code: 'T-' + Math.floor(Math.random() * 9000 + 1000), title: sub.title, parent_id: t.id, department_id: t.department_id, owner_id: sub.owner_id, reviewer_id: t.owner_id === sub.owner_id ? t.reviewer_id : t.owner_id, status: 'draft', priority: t.priority, due_at: new Date(sub.due_at + 'T10:00:00Z').toISOString(), acceptance: [{ text: 'Hoàn thành theo yêu cầu', required: true, evidence: null }], contributors: [], progress: 0 })
        persist(); setSub(null)
      }, 'Đã tạo việc con (nháp).')}>Tạo</button></>}>
        {sub && <div className="space-y-3"><Field label="Tiêu đề"><input className="input" value={sub.title ?? ''} onChange={(e) => setSub({ ...sub, title: e.target.value })} /></Field><Field label="Owner"><UserSelect value={sub.owner_id} onChange={(v) => setSub({ ...sub, owner_id: v })} /></Field><Field label="Deadline"><input className="input" type="date" value={sub.due_at} onChange={(e) => setSub({ ...sub, due_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-04-04 ----------------
export function TaskNew() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [tab, setTab] = useState('task')
  const [f, setF] = useState<any>({ priority: 'P2', department_id: u.department_id, acceptance: [{ text: '', required: true }], contributors: [] })
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [rec, setRec] = useState<any>({ rrule: 'weekly', weekday: 5, time: '16:00', timezone: 'Asia/Ho_Chi_Minh', priority: 'P2' })
  const [idem] = useState(() => crypto.randomUUID())
  const create = (assign: boolean) => run(() => {
    const e: Record<string, string> = {}
    if (!f.title?.trim()) e.title = 'Bắt buộc'
    if (assign && !f.owner_id) e.owner_id = 'Không được giao việc khi thiếu owner'
    if (assign && !f.due_at) e.due_at = 'Bắt buộc'
    if (f.reviewer_id && f.reviewer_id === f.owner_id) e.reviewer_id = 'Reviewer phải khác owner'
    if ((f.contributors ?? []).includes(f.owner_id)) e.contributors = 'Contributor khác owner'
    setErrs(e)
    if (Object.keys(e).length) throw new ApiError(422, 'VALIDATION', 'Vui lòng sửa các trường được đánh dấu.', e)
    const res = withIdempotency(idem, 'POST /tasks', f, () => {
      const t = insert('tasks', { ...f, code: 'T-' + (1000 + T('tasks').length + 1), status: 'draft', due_at: f.due_at ? new Date(f.due_at).toISOString() : null, original_due_at: f.due_at ? new Date(f.due_at).toISOString() : null, acceptance: f.acceptance.filter((a: any) => a.text.trim()).map((a: any) => ({ ...a, evidence: null })), progress: 0, comments: [], history: [] })
      audit('task.create', 'tasks', t.id, null, t)
      persist()
      return { id: t.id, version: t.version }
    })
    if (assign) transition('task', res.id, 'assign', { expected_version: find('tasks', res.id)!.version, idempotencyKey: idem + ':assign' })
    nav(`/tasks/${res.id}`)
  }, assign ? 'Đã tạo và giao việc.' : 'Đã lưu nháp.')
  const tpls = T('task_templates')
  const generate = (tpl: Rec) => run(() => {
    const d = new Date()
    const key = tpl.rrule === 'weekly' ? `${tpl.code}:${d.getFullYear()}-W${Math.ceil(((d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 864e5 + 1) / 7)}` : `${tpl.code}:${d.getFullYear()}-${d.getMonth() + 1}`
    if (T('tasks').some((t) => t.recurrence_key === key)) throw new ApiError(409, 'DUPLICATE_INSTANCE', `Instance ${key} đã tồn tại — không tạo trùng.`)
    const due = new Date(); due.setDate(due.getDate() + 3)
    insert('tasks', { code: 'T-' + (1000 + T('tasks').length + 1), title: `${tpl.title} (${key.split(':')[1]})`, department_id: tpl.department_id, owner_id: tpl.owner_id, reviewer_id: tpl.reviewer_id, status: 'assigned', priority: tpl.priority, due_at: due.toISOString(), original_due_at: due.toISOString(), recurrence_key: key, template_id: tpl.id, acceptance: [{ text: 'Nộp đúng mẫu', required: true, evidence: null }], contributors: [], progress: 0 })
    tpl.last_generated_key = key; persist()
  }, 'Đã tạo instance theo recurrence key duy nhất.')
  return (
    <div>
      <PageHeader ui="UI-04-04" title="Tạo công việc và việc định kỳ" subtitle="Không publish khi thiếu owner; deadline theo Asia/Ho_Chi_Minh; P0–P3." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'task', label: 'Việc mới' }, { key: 'rec', label: 'Việc định kỳ (template)' }]} />
      {tab === 'task' ? (
        <Card>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="md:col-span-2"><Field label="Tiêu đề *" error={errs.title}><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Mô tả"><textarea className="input" value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div>
            <Field label="Owner — một người chịu trách nhiệm *" error={errs.owner_id}><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} /></Field>
            <Field label="Người nghiệm thu (khác owner)" error={errs.reviewer_id}><UserSelect value={f.reviewer_id} onChange={(v) => setF({ ...f, reviewer_id: v })} /></Field>
            <Field label="Phòng ban"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
            <Field label="Deadline (giờ Việt Nam) *" error={errs.due_at}><input className="input" type="datetime-local" value={f.due_at ?? ''} onChange={(e) => setF({ ...f, due_at: e.target.value })} /></Field>
            <Field label="Ưu tiên"><select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p}>{p}</option>)}</select></Field>
            <Field label="Người phối hợp (contributors)" error={errs.contributors}><select multiple className="input h-24" value={f.contributors} onChange={(e) => setF({ ...f, contributors: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{activeUsers().map((x) => <option key={x.id} value={x.id}>{x.display_name}</option>)}</select></Field>
            <Field label="Liên kết dự án"><select className="input" value={f.project_id ?? ''} onChange={(e) => setF({ ...f, project_id: e.target.value || null })}><option value="">—</option>{scoped('project', T('projects')).map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}</select></Field>
            <Field label="Liên kết OKR"><select className="input" value={f.objective_id ?? ''} onChange={(e) => setF({ ...f, objective_id: e.target.value || null })}><option value="">—</option>{scoped('okr', T('objectives')).map((o) => <option key={o.id} value={o.id}>{o.code} {o.title}</option>)}</select></Field>
            <div className="md:col-span-2">
              <span className="label">Tiêu chuẩn nghiệm thu</span>
              {f.acceptance.map((a: any, i: number) => (
                <div key={i} className="mb-2 flex items-center gap-2">
                  <input className="input" placeholder={`Tiêu chí ${i + 1}`} value={a.text} onChange={(e) => setF({ ...f, acceptance: f.acceptance.map((x: any, j: number) => (j === i ? { ...x, text: e.target.value } : x)) })} />
                  <label className="flex items-center gap-1 whitespace-nowrap text-xs"><input type="checkbox" checked={a.required} onChange={(e) => setF({ ...f, acceptance: f.acceptance.map((x: any, j: number) => (j === i ? { ...x, required: e.target.checked } : x)) })} />Bắt buộc evidence</label>
                </div>
              ))}
              <button className="text-xs text-brand-700" onClick={() => setF({ ...f, acceptance: [...f.acceptance, { text: '', required: false }] })}>+ Thêm tiêu chí</button>
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => create(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => create(true)}>Tạo & giao việc</button></div>
          <p className="mt-2 text-right text-[11px] text-ink-400">Idempotency-Key: {idem.slice(0, 8)}… — bấm lại không tạo trùng.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Template định kỳ (CC04.07)" pad={false}>
            <Table rows={tpls} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Tên' }, { key: 'rrule', label: 'Lặp', render: (r) => (r.rrule === 'weekly' ? `Hằng tuần, thứ ${r.weekday + 1} ${r.time}` : `Ngày ${r.monthday} hằng tháng ${r.time}`) }, { key: 'end', label: 'Kết thúc', render: (r) => date(r.end_date) }, { key: 'last', label: 'Key gần nhất', render: (r) => <span className="font-mono text-[11px]">{r.last_generated_key ?? '—'}</span> }, { key: 'act', label: '', render: (r) => <button className="btn-ghost px-2 py-1 text-xs" onClick={() => generate(r)}>Sinh instance kỳ này</button> }]} />
          </Card>
          <Card title="Tạo template mới">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2"><Field label="Tên"><input className="input" value={rec.title ?? ''} onChange={(e) => setRec({ ...rec, title: e.target.value })} /></Field></div>
              <Field label="Owner"><UserSelect value={rec.owner_id} onChange={(v) => setRec({ ...rec, owner_id: v })} /></Field>
              <Field label="Reviewer"><UserSelect value={rec.reviewer_id} onChange={(v) => setRec({ ...rec, reviewer_id: v })} /></Field>
              <Field label="Lặp"><select className="input" value={rec.rrule} onChange={(e) => setRec({ ...rec, rrule: e.target.value })}><option value="weekly">Hằng tuần</option><option value="monthly">Hằng tháng</option></select></Field>
              <Field label="Giờ"><input className="input" type="time" value={rec.time} onChange={(e) => setRec({ ...rec, time: e.target.value })} /></Field>
              <Field label="Ngày kết thúc"><input className="input" type="date" value={rec.end_date ?? ''} onChange={(e) => setRec({ ...rec, end_date: e.target.value })} /></Field>
              <Field label="Múi giờ"><input className="input" value={rec.timezone} readOnly /></Field>
            </div>
            <button className="btn-primary mt-3" onClick={() => run(() => {
              if (!rec.title || !rec.owner_id || !rec.end_date) throw new ApiError(422, 'VALIDATION', 'Cần tên, owner và ngày kết thúc.')
              if (rec.owner_id === rec.reviewer_id) throw new ApiError(422, 'SOD', 'Reviewer khác owner.')
              insert('task_templates', { ...rec, code: 'REC-' + String(tpls.length + 1).padStart(2, '0'), department_id: find('users', rec.owner_id)?.department_id, status: 'active', weekday: 4, monthday: 28 }); persist()
            }, 'Đã tạo template.')}>Lưu template</button>
          </Card>
        </div>
      )}
    </div>
  )
}

// ---------------- UI-04-05 ----------------
export function TaskCalendar() {
  useDB()
  const [offset, setOffset] = useState(0)
  const { apply, bar } = useFilters()
  const rows = apply(scoped('task', T('tasks'))).filter((t) => t.status !== 'cancelled')
  const base = new Date(); base.setDate(1); base.setMonth(base.getMonth() + offset)
  const y = base.getFullYear(), m = base.getMonth()
  const first = (new Date(y, m, 1).getDay() + 6) % 7
  const days = new Date(y, m + 1, 0).getDate()
  const cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => i - first + 1)
  const keyOf = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
  const meetings = T('meetings').filter((mt) => check('meeting', 'read', mt).ok)
  return (
    <div>
      <PageHeader ui="UI-04-05" title="Lịch công việc" subtitle="Cùng bộ lọc với danh sách/Kanban; hiển thị ngày quá hạn và lịch trùng (nhiều việc cùng owner trong ngày)." actions={<div className="flex items-center gap-1"><button className="btn-ghost px-2" onClick={() => setOffset(offset - 1)} aria-label="Tháng trước"><ChevronLeft size={16} /></button><span className="w-32 text-center text-sm font-medium">Tháng {m + 1}/{y}</span><button className="btn-ghost px-2" onClick={() => setOffset(offset + 1)} aria-label="Tháng sau"><ChevronRight size={16} /></button></div>} />
      {bar}
      <div className="overflow-x-auto">
        <div className="grid min-w-[720px] grid-cols-7 gap-px overflow-hidden rounded-xl border border-ink-200 bg-ink-200">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => <div key={d} className="bg-ink-50 py-1.5 text-center text-xs font-semibold text-ink-500">{d}</div>)}
          {cells.map((d, i) => {
            const k = d > 0 && d <= days ? `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''
            const items = k ? rows.filter((t) => t.due_at && keyOf(t.due_at) === k) : []
            const mts = k ? meetings.filter((mt) => keyOf(mt.start_at) === k) : []
            const owners = items.map((t) => t.owner_id)
            const clash = owners.some((o, j) => owners.indexOf(o) !== j)
            const isToday = k === keyOf(new Date().toISOString())
            return (
              <div key={i} className={`min-h-24 bg-white p-1.5 ${!k ? 'bg-ink-50/50' : ''}`}>
                {k && <div className={`mb-1 flex items-center justify-between text-xs ${isToday ? 'font-bold text-brand-700' : 'text-ink-500'}`}>{d}{clash && <span title="Trùng lịch: một owner có nhiều việc đến hạn"><AlertTriangle size={12} className="text-amber-500" /></span>}</div>}
                {mts.map((mt) => <Link key={mt.id} to={`/meetings/${mt.id}`} className="mb-0.5 block truncate rounded bg-violet-50 px-1 text-[10px] text-violet-700">🗓 {mt.title}</Link>)}
                {items.map((t) => <Link key={t.id} to={`/tasks/${t.id}`} className={`mb-0.5 block truncate rounded px-1 text-[10px] ${isOverdue(t) ? 'bg-red-50 text-red-700' : t.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}>{t.title}</Link>)}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
