import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, userName } from '../lib/rbac'
import { date, dt, isOverdue, objectiveProgress, pct } from '../lib/format'
import { taskStats } from '../lib/metrics'
import { ActionBar, Card, Empty, Field, Forbidden, InfoBanner, KV, Modal, PageHeader, Progress, run, StatusBadge, Table, Tabs, UserSelect } from '../components/ui'

const rubric = () => T('evaluation_rubrics')[0]
function weighted(a: Rec) {
  const groups = rubric().groups
  const known = groups.filter((g: any) => a.scores?.[g.code] != null)
  const w = known.reduce((s: number, g: any) => s + g.weight, 0)
  const coverage = (w / groups.reduce((s: number, g: any) => s + g.weight, 0)) * 100
  return { score: w ? known.reduce((s: number, g: any) => s + a.scores[g.code] * g.weight, 0) / w : null, coverage, missing: groups.filter((g: any) => a.scores?.[g.code] == null).map((g: any) => g.name) }
}

function objective(uid: string) {
  const tasks = T('tasks').filter((t) => t.owner_id === uid)
  const ts = taskStats(tasks)
  const okrs = T('objectives').filter((o) => o.owner_id === uid && ['active', 'reviewed', 'closed'].includes(o.status))
  const reqs = T('coordination_requests').filter((r) => r.receiver_department_id === find('users', uid)?.department_id && r.status === 'completed')
  return {
    ontime: ts.rate, reopen: tasks.reduce((s, t) => s + (t.reopen_count ?? 0) + (t.return_count ?? 0), 0), workload: ts.open,
    okr: okrs.length ? okrs.map((o) => objectiveProgress(o.id).value ?? 0).reduce((a, b) => a + b, 0) / okrs.length : null, okrs,
    sla: reqs.length >= 3 ? (reqs.filter((r) => Date.parse(r.completed_at) <= Date.parse(r.due_at)).length / reqs.length) * 100 : null, slaN: reqs.length,
  }
}

// ---------------- UI-14-01 ----------------
export function PerformanceList() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const all = T('manager_profiles')
  const rows = all.filter((p) => check('performance', 'read', p).ok)
  if (!rows.length) return <Forbidden reason="Hồ sơ hiệu suất chỉ dành cho BGĐ, HR và chính người được đánh giá." />
  const cyc = T('evaluation_cycles')[0]
  return (
    <div>
      <PageHeader ui="UI-14-01" title="Danh mục hiệu quả quản lý" subtitle="Không quyết định lương hoặc nhân sự tự động. Rubric, trọng số, quyền phản hồi và review của con người là bắt buộc." />
      <InfoBanner>Kỳ {cyc.name}: {date(cyc.start_date)} → {date(cyc.end_date)} · rubric {cyc.rubric_version}. Chỉ số khách quan chỉ là dữ kiện tham khảo cho reviewer.</InfoBanner>
      <Card pad={false}>
        <Table rows={rows} onRow={(p) => nav(`/performance/${p.id}`)} cols={[
          { key: 'u', label: 'Quản lý', render: (p) => <>{userName(p.user_id)}<div className="text-xs text-ink-400">{p.role_title}</div></> },
          { key: 'd', label: 'Đơn vị', render: (p) => deptName(p.department_id) },
          { key: 'okr', label: 'OKR (CC14.02)', render: (p) => <Progress value={objective(p.user_id).okr} /> },
          { key: 'ontime', label: 'Việc đúng hạn (CC14.04)', render: (p) => pct(objective(p.user_id).ontime, 0) },
          { key: 'score', label: 'Điểm rubric', render: (p) => { const a = T('assessments').find((x) => x.manager_profile_id === p.id); const w = a ? weighted(a) : null; return w?.score == null ? '—' : w.coverage < 100 ? <span className="text-amber-700">Chưa đủ dữ liệu</span> : w.score.toFixed(2) } },
          { key: 'st', label: 'Trạng thái', render: (p) => { const a = T('assessments').find((x) => x.manager_profile_id === p.id); return a ? <StatusBadge s={a.status} /> : '—' } },
        ]} />
      </Card>
    </div>
  )
}

// ---------------- UI-14-02 ----------------
export function PerformanceProfile() {
  useDB()
  const { id } = useParams()
  const p = find('manager_profiles', id)
  const [tab, setTab] = useState('overview')
  const [idp, setIdp] = useState<any>(null)
  if (!p) return <Empty />
  if (!check('performance', 'read', p).ok) return <Forbidden reason="Chỉ BGĐ, HR và chính người được đánh giá xem hồ sơ này." />
  const a = T('assessments').find((x) => x.manager_profile_id === p.id)
  const o = objective(p.user_id)
  const w = a ? weighted(a) : null
  const idps = T('development_plans').filter((d) => d.user_id === p.user_id)
  const fb = T('feedback').filter((f) => f.subject_user_id === p.user_id)
  const canReview = rolesOf(me()).has('HR') || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  return (
    <div>
      <PageHeader ui="UI-14-02" title={`Hồ sơ quản lý — ${userName(p.user_id)}`} subtitle={`${p.role_title} · ${deptName(p.department_id)} · khung năng lực ${p.competency_version}`} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Hồ sơ tổng hợp' }, { key: 'evidence', label: 'Dữ kiện khách quan' }, { key: 'idp', label: `IDP (${idps.length})` }, { key: 'fb', label: `Phản hồi 360 (${fb.length})` }]} />
      {tab === 'overview' && a && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title="Điểm theo rubric (CC14.10)" className="xl:col-span-2" actions={<StatusBadge s={a.status} />}>
            <table className="w-full text-sm"><thead><tr><th className="th">Nhóm</th><th className="th">Trọng số</th><th className="th">Điểm (1–5)</th><th className="th">Bằng chứng</th></tr></thead><tbody>
              {rubric().groups.map((g: any) => <tr key={g.code}><td className="td">{g.name}</td><td className="td">{g.weight}</td><td className="td">{a.scores?.[g.code] ?? <span className="text-amber-700">Thiếu — không quy về 0</span>}</td><td className="td text-xs">{a.evidence?.[g.code] === null ? <span className="text-amber-700">Thiếu evidence</span> : 'Có'}</td></tr>)}
            </tbody></table>
            <div className="mt-3 rounded-lg bg-ink-50 p-3 text-sm">Điểm tổng hợp: <b>{w?.score == null ? '—' : w.score.toFixed(2)}</b> · coverage {w?.coverage.toFixed(0)}% {w && w.coverage < 100 && <span className="text-amber-700">→ CHƯA ĐỦ DỮ LIỆU ({w.missing.join(', ')})</span>}</div>
            <Field label="Nhận xét reviewer (bắt buộc ghi lý do)"><textarea className="input mt-1" disabled={!canReview || a.status === 'finalized'} value={a.reviewer_comment ?? ''} onChange={(e) => { a.reviewer_comment = e.target.value; persist() }} /></Field>
            <div className="mt-3"><ActionBar entity="assessment" rec={a} /></div>
            <p className="mt-2 text-[11px] text-ink-400">Kết quả không tự ảnh hưởng lương. Người được đánh giá có quyền phúc khảo (appeal).</p>
          </Card>
          <Card title="Năng lực (CC14.01)">
            <KV items={[['Khung', p.competency_version], ['Tự đánh giá', a.status === 'draft' ? 'Chưa gửi' : 'Đã gửi'], ['Quản lý đánh giá', userName(a.reviewer_id)]]} />
            {a.user_id === me().id && a.status === 'draft' && <InfoBanner>Bạn có thể tự đánh giá rồi gửi.</InfoBanner>}
          </Card>
        </div>
      )}
      {tab === 'evidence' && (
        <Card title="Dữ kiện khách quan — tham khảo, không tự chấm điểm">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-lg bg-ink-50 p-3"><div className="text-xs text-ink-500">OKR đã review (CC14.02)</div><Progress value={o.okr} /><div className="text-[11px] text-ink-400">{o.okrs.length} objective · rule OKR-SCORE-v1</div></div>
            <div className="rounded-lg bg-ink-50 p-3"><div className="text-xs text-ink-500">Đúng hạn (CC14.04)</div><div className="font-semibold">{pct(o.ontime, 0)}</div><div className="text-[11px] text-ink-400">reopen/return {o.reopen} · đang mở {o.workload}</div></div>
            <div className="rounded-lg bg-ink-50 p-3"><div className="text-xs text-ink-500">SLA phối hợp (CC14.06)</div><div className="font-semibold">{o.sla == null ? `Mẫu ít (${o.slaN})` : pct(o.sla, 0)}</div></div>
            <div className="rounded-lg bg-ink-50 p-3"><div className="text-xs text-ink-500">Sự cố xử lý (CC14.05)</div><div className="font-semibold">{T('incidents').filter((i) => i.owner_id === p.user_id).length}</div><div className="text-[11px] text-ink-400">tách theo mức độ nghiêm trọng</div></div>
          </div>
          <p className="mt-3 text-xs text-ink-500">Chất lượng kế hoạch (CC14.03) và phát triển đội ngũ (CC14.07) do reviewer chấm theo rubric kèm lý do — không suy từ dữ liệu nhạy cảm.</p>
        </Card>
      )}
      {tab === 'idp' && (
        <Card title="Kế hoạch phát triển cá nhân (CC14.08)" actions={<button className="btn-ghost px-2 py-1 text-xs" onClick={() => setIdp({})}>+ IDP</button>}>
          {idps.length ? idps.map((d) => <div key={d.id} className="mb-2 rounded-lg border border-ink-200 p-3 text-sm"><div className="flex justify-between"><b>{d.goal}</b><StatusBadge s={d.status} /></div><div>Hành động: {d.actions}</div><div className="text-xs text-ink-500">Mentor {userName(d.mentor_id)} · hạn {date(d.due_at)}</div>{(d.checkins ?? []).map((c: any, i: number) => <div key={i} className="text-xs">✓ {dt(c.at)}: {c.note}</div>)}<button className="link mt-1 text-xs" onClick={() => run(() => { const n = prompt('Check-in IDP:'); if (!n) return; d.checkins = [...(d.checkins ?? []), { at: nowIso(), note: n }]; persist() }, 'Đã check-in.')}>+ Check-in</button></div>) : <Empty />}
        </Card>
      )}
      {tab === 'fb' && (
        <Card title="Phản hồi 360 (CC14.09) — ngưỡng mẫu tối thiểu 3 trước khi hiển thị tổng hợp">
          {fb.length < 3 ? <InfoBanner tone="warn">Mới có {fb.length} phản hồi (&lt; 3) — chỉ hiển thị phản hồi không ẩn danh; tổng hợp ẩn danh chưa mở.</InfoBanner> : null}
          {fb.filter((f) => !f.anonymous || fb.length >= 3).map((f) => <div key={f.id} className="mb-2 rounded-lg bg-ink-50 p-2 text-sm">{f.content}<div className="text-xs text-ink-400">{f.anonymous ? 'Ẩn danh' : userName(f.from_user_id)} · {dt(f.at)}</div></div>)}
          <button className="btn-ghost mt-2" onClick={() => run(() => { if (me().id === p.user_id) throw new ApiError(403, 'FORBIDDEN', 'Không tự phản hồi cho mình.'); const c = prompt('Phản hồi (theo giá trị cốt lõi):'); if (!c) return; insert('feedback', { subject_user_id: p.user_id, from_user_id: me().id, anonymous: confirm('Ẩn danh?'), content: c, at: nowIso(), kind: '360' }); persist() }, 'Đã gửi phản hồi.')}>Gửi phản hồi</button>
        </Card>
      )}
      <Modal open={!!idp} onClose={() => setIdp(null)} title="Tạo IDP" footer={<><button className="btn-ghost" onClick={() => setIdp(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!idp.goal || !idp.actions || !idp.due_at) throw new ApiError(422, 'VALIDATION', 'Cần mục tiêu, hành động, hạn.'); insert('development_plans', { ...idp, user_id: p.user_id, status: 'in_progress', checkins: [] }); persist(); setIdp(null) }, 'Đã tạo IDP.')}>Lưu</button></>}>
        {idp && <div className="space-y-3"><Field label="Mục tiêu phát triển"><input className="input" value={idp.goal ?? ''} onChange={(e) => setIdp({ ...idp, goal: e.target.value })} /></Field><Field label="Hành động"><textarea className="input" value={idp.actions ?? ''} onChange={(e) => setIdp({ ...idp, actions: e.target.value })} /></Field><Field label="Mentor"><UserSelect value={idp.mentor_id} onChange={(v) => setIdp({ ...idp, mentor_id: v })} /></Field><Field label="Hạn"><input className="input" type="date" value={idp.due_at ?? ''} onChange={(e) => setIdp({ ...idp, due_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-14-03 ----------------
export function PerformanceReviews() {
  useDB()
  const nav = useNavigate()
  const canSee = rolesOf(me()).has('HR') || rolesOf(me()).has('COO') || rolesOf(me()).has('CEO')
  const rows = T('assessments').filter((a) => canSee || a.user_id === me().id)
  if (!rows.length) return <Forbidden />
  const cyc = T('evaluation_cycles')[0]
  return (
    <div>
      <PageHeader ui="UI-14-03" title="Kỳ đánh giá và phản hồi" subtitle={`${cyc.name} · rubric 6 nhóm · thiếu dữ liệu hiện "chưa đủ dữ liệu"; reviewer ghi lý do.`} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {['draft', 'self_submitted', 'manager_reviewed', 'finalized'].map((s) => <div key={s} className="card p-3"><StatusBadge s={s} /><div className="mt-1 text-2xl font-semibold">{rows.filter((a) => a.status === s).length}</div></div>)}
      </div>
      <Card pad={false}>
        <Table rows={rows} onRow={(a) => nav(`/performance/${a.manager_profile_id}`)} cols={[{ key: 'u', label: 'Người được đánh giá', render: (a) => userName(a.user_id) }, { key: 'r', label: 'Reviewer', render: (a) => userName(a.reviewer_id) }, { key: 'score', label: 'Điểm', render: (a) => { const w = weighted(a); return w.coverage < 100 ? <span className="text-amber-700">Chưa đủ dữ liệu ({w.missing.join(', ')})</span> : w.score!.toFixed(2) } }, { key: 'c', label: 'Nhận xét', render: (a) => a.reviewer_comment || <span className="text-ink-400">—</span> }, { key: 'status', label: 'TT', render: (a) => <StatusBadge s={a.status} /> }]} />
      </Card>
    </div>
  )
}
