import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { MessageSquare, Target, Users } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, userName } from '../lib/rbac'
import { date, objectiveProgress, pct } from '../lib/format'
import { taskStats } from '../lib/metrics'
import { transition, availableActions } from '../lib/machines'
import { ActionBar, BarRow, Card, Check, Col, Field, Filters, FilterChip, Forbidden, Grid, InfoBanner, Kpi, KpiRow, ListRow, PageHeader, Pill, run, SearchChip, StatusBadge, Table, Timeline, UserSelect, Kv } from '../components/ui'
import { BarCell } from './Dashboard'

const rubric = () => T('evaluation_rubrics')[0]
function weighted(a: Rec) {
  const g = rubric().groups; const known = g.filter((x: any) => a.scores?.[x.code] != null); const w = known.reduce((s: number, x: any) => s + x.weight, 0)
  return { score: w ? known.reduce((s: number, x: any) => s + a.scores[x.code] * x.weight, 0) / w : null, coverage: (w / g.reduce((s: number, x: any) => s + x.weight, 0)) * 100, missing: g.filter((x: any) => a.scores?.[x.code] == null).map((x: any) => x.name) }
}
function facts(uid: string) {
  const tasks = T('tasks').filter((t) => t.owner_id === uid); const ts = taskStats(tasks)
  const okrs = T('objectives').filter((o) => o.owner_id === uid && ['active', 'reviewed', 'closed', 'submitted'].includes(o.status))
  const reqs = T('coordination_requests').filter((r) => r.receiver_department_id === find('users', uid)?.department_id && r.status === 'completed')
  const fb = T('feedback').filter((f) => f.subject_user_id === uid)
  return { ontime: ts.rate, okr: okrs.length ? okrs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / okrs.length : null, okrs, sla: reqs.length ? (reqs.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / reqs.length) * 100 : null, slaN: reqs.length, fb, fbScore: reqs.filter((r) => r.feedback).length ? reqs.filter((r) => r.feedback).reduce((s, r) => s + r.feedback, 0) / reqs.filter((r) => r.feedback).length : null }
}
const aPill = (a?: Rec) => !a ? <Pill tone="gray">Chưa mở</Pill> : a.status === 'finalized' ? <Pill tone="green">Đã review</Pill> : a.status === 'manager_reviewed' ? <Pill tone="green">Đã review</Pill> : a.status === 'self_submitted' ? <Pill tone="blue">Đang review</Pill> : weighted(a).coverage < 100 ? <Pill tone="amber">Cần bổ sung</Pill> : <Pill tone="amber">Chờ review</Pill>

// ---------------- UI-14-01 ----------------
export function PerformanceList() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const rows = T('manager_profiles').filter((p) => check('performance', 'read', p).ok && (!q || `${p.role_title} ${userName(p.user_id)}`.toLowerCase().includes(q.toLowerCase())))
  if (!T('manager_profiles').some((p) => check('performance', 'read', p).ok)) return <Forbidden reason="Hồ sơ hiệu suất chỉ dành cho BGĐ, HR và chính người được đánh giá." />
  const asmt = (p: Rec) => T('assessments').find((x) => x.manager_profile_id === p.id)
  return (
    <div>
      <PageHeader ui="UI-14-01" title="Danh mục hiệu quả quản lý" subtitle="Hiệu quả đội ngũ quản lý · Không xếp hạng mặc định" actions={<button className="btn-primary" onClick={() => nav('/performance/reviews')}>Mở kỳ đánh giá</button>} />
      <KpiRow>
        <Kpi label="Hồ sơ quản lý" value={rows.length} sub="Theo cơ cấu" />
        <Kpi label="Đã review" value={rows.filter((p) => ['manager_reviewed', 'finalized'].includes(asmt(p)?.status)).length} sub={`Kỳ ${T('evaluation_cycles')[0]?.name}`} />
        <Kpi label="Thiếu bằng chứng" value={rows.filter((p) => asmt(p) && weighted(asmt(p)!).coverage < 100).length} tone="amber" sub="Cần bổ sung" />
        <Kpi label="Đang phản hồi" value={T('assessments').filter((a) => a.status === 'self_submitted').length} sub="Chờ xác nhận" />
      </KpiRow>
      <Card title="Danh mục hiệu quả quản lý" pad={false} className="mb-4">
        <div className="px-[18px]"><Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm người quản lý" /><FilterChip>{T('evaluation_cycles')[0]?.name}</FilterChip><FilterChip>Đơn vị</FilterChip></Filters></div>
        <Table rows={rows} onRow={(p) => nav(`/performance/${p.id}`)} cols={[{ key: 't', label: 'Chức danh', render: (p) => p.role_title }, { key: 'd', label: 'Đơn vị', render: (p) => deptName(p.department_id) }, { key: 'o', label: 'OKRs', render: (p) => <BarCell v={facts(p.user_id).okr} /> }, { key: 'c', label: 'Phối hợp', render: (p) => { const a = asmt(p); return a?.scores?.collab != null ? `${(a.scores.collab + 0.2).toFixed(1).replace('.', ',')}/5` : '—' } }, { key: 'e', label: 'Bằng chứng', render: (p) => (asmt(p) && weighted(asmt(p)!).coverage < 100 ? 'Thiếu' : 'Đủ') }, { key: 's', label: 'Trạng thái', render: (p) => aPill(asmt(p)) }]} />
      </Card>
      <InfoBanner>Chỉ số vận hành và OKRs là bằng chứng hỗ trợ đánh giá; không tự động tính lương hoặc quyết định nhân sự.</InfoBanner>
    </div>
  )
}

// ---------------- UI-14-02 ----------------
export function PerformanceProfile() {
  useDB()
  const { id } = useParams()
  const p = find('manager_profiles', id)
  const [idp, setIdp] = useState<any>({})
  if (!p) return <Forbidden reason="Không tìm thấy hồ sơ." />
  if (!check('performance', 'read', p).ok) return <Forbidden reason="Chỉ BGĐ, HR và chính người được đánh giá xem hồ sơ này." />
  const a = T('assessments').find((x) => x.manager_profile_id === p.id)
  const f = facts(p.user_id)
  const w = a ? weighted(a) : null
  const dp = T('development_plans').find((d) => d.user_id === p.user_id)
  const canReview = rolesOf(me()).has('HR') || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  return (
    <div>
      <PageHeader ui="UI-14-02" title="Hồ sơ quản lý và IDP" subtitle={`Hồ sơ ${p.role_title} và kế hoạch phát triển cá nhân`} actions={<button className="btn-primary" onClick={() => document.getElementById('idp-goal')?.focus()}>Cập nhật IDP</button>} />
      <Grid>
        <Col>
          <Card title="Hồ sơ năng lực quản lý">
            <div className="grid grid-cols-2 gap-4"><Kv label="Chức danh">{p.role_title}</Kv><Kv label="Đơn vị">{deptName(p.department_id)}</Kv><Kv label="Kỳ review">{T('evaluation_cycles')[0]?.name}</Kv><Kv label="Trạng thái">{aPill(a)}</Kv></div>
            <div className="kicker mb-2 mt-5">Rubric theo nhóm</div>
            {rubric().groups.map((g: any) => <BarRow key={g.code} label={g.name} value={a?.scores?.[g.code] == null ? null : a.scores[g.code] * 20} tone={a?.scores?.[g.code] != null && a.scores[g.code] < 3.6 ? 'amber' : 'green'} />)}
            <div className="mt-3"><InfoBanner>{w && w.coverage < 100 ? `Chưa đủ dữ liệu (${w.missing.join(', ')}) — không quy về 0.` : 'Điểm minh họa.'} Tiêu chí và trọng số cần được xác nhận.</InfoBanner></div>
            {a && <><Field label="Nhận xét reviewer (bắt buộc ghi lý do)"><textarea className="input" disabled={!canReview || a.status === 'finalized'} value={a.reviewer_comment ?? ''} onChange={(e) => { a.reviewer_comment = e.target.value; persist() }} /></Field><div className="mt-3"><ActionBar entity="assessment" rec={a} /></div></>}
          </Card>
          <Card title="Bằng chứng và phản hồi">
            <ListRow icon={Target} title={`OKRs ${T('okr_cycles').find((c) => c.status === 'active')?.name ?? ''}`} sub={`Tiến độ ${pct(f.okr, 0)} · đã check-in`} right={f.okr != null ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Cần bổ sung</Pill>} />
            <ListRow icon={MessageSquare} title="SLA phối hợp" sub={`${f.sla == null ? 'Mẫu ít' : pct(f.sla, 0)} · theo yêu cầu liên phòng`} right={f.slaN >= 3 ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Mẫu ít</Pill>} />
            <ListRow icon={Users} tone="amber" title="Phát triển đội ngũ" sub={a?.scores?.team != null ? 'Có hồ sơ coaching' : 'Chưa đủ hồ sơ coaching'} right={a?.scores?.team != null ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Cần bổ sung</Pill>} />
            {f.fb.map((x) => <ListRow key={x.id} icon={MessageSquare} title={`Phản hồi ${x.anonymous ? 'ẩn danh' : userName(x.from_user_id)}`} sub={x.content} />)}
          </Card>
        </Col>
        <Card title="Kế hoạch IDP">
          <div className="space-y-3">
            <Field label="Mục tiêu phát triển"><textarea id="idp-goal" className="input" value={idp.goal ?? dp?.goal ?? ''} placeholder="Nâng năng lực lập kế hoạch liên phòng" onChange={(e) => setIdp({ ...idp, goal: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Mentor"><UserSelect value={idp.mentor_id ?? dp?.mentor_id} onChange={(v) => setIdp({ ...idp, mentor_id: v })} /></Field><Field label="Hạn"><input className="input" type="date" value={idp.due_at ?? dp?.due_at ?? ''} onChange={(e) => setIdp({ ...idp, due_at: e.target.value })} /></Field></div>
            <div>{(dp?.checkins ?? []).map((c: any, i: number) => <Check key={i} checked title={c.note} sub={`Đã check-in ${date(c.at)}`} />)}<Check checked={false} title="Thực hành kế hoạch quý" sub="Đang thực hiện" /><Check checked={false} title="Review cùng mentor" sub="Chưa đến hạn" /></div>
            <button className="btn-primary" onClick={() => run(() => {
              const goal = idp.goal ?? dp?.goal; if (!goal) throw new ApiError(422, 'VALIDATION', 'Cần mục tiêu phát triển.')
              if (dp) { Object.assign(dp, { goal, mentor_id: idp.mentor_id ?? dp.mentor_id, due_at: idp.due_at ?? dp.due_at, version: dp.version + 1 }); dp.checkins = [...(dp.checkins ?? []), { at: nowIso(), note: 'Cập nhật IDP' }] }
              else insert('development_plans', { user_id: p.user_id, goal, mentor_id: idp.mentor_id, due_at: idp.due_at, status: 'in_progress', checkins: [] })
              audit('idp.save', 'development_plans', p.user_id, null, { goal }); persist()
            }, 'Đã lưu IDP')}>Lưu IDP</button>
          </div>
        </Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-14-03 ----------------
export function PerformanceReviews() {
  useDB()
  const canSee = rolesOf(me()).has('HR') || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  const rows = T('assessments').filter((a) => canSee || a.user_id === me().id)
  const [selId, setSelId] = useState(rows[0]?.id)
  const sel = find('assessments', selId) ?? rows[0]
  const [note, setNote] = useState('')
  if (!rows.length) return <Forbidden />
  const cyc = T('evaluation_cycles')[0]
  const status = [['Đã xác nhận', rows.filter((a) => ['manager_reviewed', 'finalized'].includes(a.status)).length, <Pill tone="green">Đạt</Pill>], ['Chờ review', rows.filter((a) => a.status === 'self_submitted').length, <Pill tone="amber">Chờ review</Pill>], ['Đang phản hồi / nháp', rows.filter((a) => a.status === 'draft').length, <Pill tone="amber">Cần xem xét</Pill>]] as const
  const act = sel ? availableActions('assessment', sel).find((x) => ['manager_review', 'finalize', 'self_submit'].includes(x.code)) : undefined
  return (
    <div>
      <PageHeader ui="UI-14-03" title="Kỳ đánh giá và phản hồi" subtitle={`${cyc.name} · Rubric · Phản hồi`} actions={<button className="btn-primary" disabled={!canSee} onClick={() => run(() => { cyc.status = 'active'; cyc.version++; persist() }, 'Kỳ đánh giá đang mở')}>Mở đánh giá</button>} />
      <Grid>
        <Col>
          <Card title={`Rubric quản lý ${rubric().code.replace('RUB-MGR-', '')}`} pad={false}>
            <Table footer={false} rows={rubric().groups.map((g: any) => ({ ...g, id: g.code }))} cols={[{ key: 'name', label: 'Nhóm tiêu chí' }, { key: 'weight', label: 'Trọng số', render: (g) => `${g.weight}%` }, { key: 'e', label: 'Bằng chứng', render: (g) => ({ okr: 'OKRs + kết quả', plan: 'Việc và tiến độ', task: 'Đúng hạn / nghiệm thu', problem: 'Sự cố / CAPA', collab: 'SLA / phản hồi', team: 'Coaching / IDP' } as any)[g.code] }]} />
            <div className="px-[18px] pb-[18px]"><InfoBanner>{rubric().note}</InfoBanner></div>
          </Card>
          <Card title="Tình trạng kỳ đánh giá" pad={false}><Table footer={false} rows={status.map(([n, c, p]) => ({ id: n, n, c, p }))} cols={[{ key: 'n', label: 'Nhóm' }, { key: 'c', label: 'Số hồ sơ' }, { key: 'p', label: 'Trạng thái', render: (r) => r.p }]} /></Card>
        </Col>
        <Col>
          <Card title="Review hồ sơ">
            <div className="space-y-3">
              <Field label="Đối tượng"><select className="input" value={sel?.id} onChange={(e) => setSelId(e.target.value)}>{rows.map((a) => <option key={a.id} value={a.id}>{find('manager_profiles', a.manager_profile_id)?.role_title} · {userName(a.user_id)}</option>)}</select></Field>
              <Field label="Reviewer"><input className="input" readOnly value={`${userName(sel?.reviewer_id)} / HR`} /></Field>
              <Field label="Nhận xét"><textarea className="input" value={note || sel?.reviewer_comment || ''} placeholder="Cần bổ sung evidence phát triển đội ngũ." onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="text-[11.5px] text-ink-500">Điểm: {sel ? (weighted(sel).coverage < 100 ? `Chưa đủ dữ liệu (${weighted(sel).missing.join(', ')})` : weighted(sel).score!.toFixed(2)) : '—'} · <StatusBadge s={sel?.status ?? 'draft'} /></div>
              <div className="flex gap-2">
                <button className="btn-danger" disabled={!canSee} onClick={() => run(() => { if (!note.trim()) throw new ApiError(422, 'REASON_REQUIRED', 'Trả lại cần lý do.'); sel!.reviewer_comment = note; sel!.status = 'draft'; sel!.version++; audit('assessment.return', 'assessments', sel!.id, null, { status: 'draft' }, note); persist() }, 'Đã trả lại hồ sơ')}>Trả lại</button>
                <button className="btn-primary" disabled={!act || !!act.disabledReason} title={act?.disabledReason ?? ''} onClick={() => run(() => { if (note) { sel!.reviewer_comment = note; sel!.version++; persist() } transition('assessment', sel!.id, act!.code, { expected_version: find('assessments', sel!.id)!.version }) }, 'Đã xác nhận')}>Xác nhận</button>
              </div>
            </div>
          </Card>
          <Card title="Phản hồi và appeal"><Timeline items={[{ title: 'Nhân sự · gửi rubric', sub: date(cyc.start_date) }, { title: 'Quản lý · review', sub: sel && ['manager_reviewed', 'finalized'].includes(sel.status) ? 'Đã review' : 'Chờ bổ sung', done: !!sel && ['manager_reviewed', 'finalized'].includes(sel.status) }, { title: 'Xác nhận cuối kỳ', sub: sel?.status === 'finalized' ? 'Đã chốt — có quyền phúc khảo' : 'Chưa hoàn tất', done: sel?.status === 'finalized' }]} /></Card>
        </Col>
      </Grid>
    </div>
  )
}
