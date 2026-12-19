import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, money, pct } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, Progress, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const HEALTH = { green: 'bg-emerald-500', amber: 'bg-amber-400', red: 'bg-red-500' } as Record<string, string>

function computeHealth(p: Rec) {
  const wbs = T('wbs_items').filter((w) => w.project_id === p.id)
  const lateWbs = wbs.filter((w) => w.end > w.baseline_end && w.progress < 100)
  const lateMs = T('project_milestones').filter((m) => m.project_id === p.id && m.status === 'late')
  const highRaid = T('project_raid').filter((r) => r.project_id === p.id && r.status === 'open' && r.severity === 'high')
  const costVar = p.budget_baseline ? ((p.budget_actual + p.budget_committed) / p.budget_baseline) * 100 : 0
  const dims = {
    schedule: lateMs.length || lateWbs.length > 1 ? 'red' : lateWbs.length ? 'amber' : 'green',
    scope: T('project_changes').some((c) => c.project_id === p.id && c.status === 'submitted') ? 'amber' : 'green',
    cost: costVar > 100 ? 'red' : costVar > 85 ? 'amber' : 'green',
    risk: highRaid.length ? 'red' : 'green',
  }
  const overall = Object.values(dims).includes('red') ? 'red' : Object.values(dims).includes('amber') ? 'amber' : 'green'
  return { dims, overall, lateWbs, lateMs, highRaid }
}
function wbsProgress(pid: string) {
  const w = T('wbs_items').filter((x) => x.project_id === pid)
  const tw = w.reduce((s, x) => s + Number(x.weight), 0)
  return tw ? w.reduce((s, x) => s + x.progress * x.weight, 0) / tw : null
}

// ---------------- UI-05-01 ----------------
export function ProjectList() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState<any>(null)
  const rows = scoped('project', T('projects'))
  return (
    <div>
      <PageHeader ui="UI-05-01" title="Danh mục dự án" subtitle="Dự án có sponsor, PM, baseline; điều chỉnh phạm vi hoặc chi phí phải được duyệt." actions={<button className="btn-primary" onClick={() => setF({ start_date: new Date().toISOString().slice(0, 10) })}>Khởi tạo dự án</button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(['active', 'draft', 'on_hold', 'closed'] as const).map((s) => <div key={s} className="card p-3"><div className="text-xs text-ink-500"><StatusBadge s={s} /></div><div className="mt-1 text-2xl font-semibold">{rows.filter((p) => p.status === s).length}</div></div>)}
      </div>
      <Card pad={false}>
        <Table rows={rows} onRow={(p) => nav(`/projects/${p.id}`)} cols={[
          { key: 'code', label: 'Mã' }, { key: 'name', label: 'Dự án' },
          { key: 'pm', label: 'PM / Sponsor', render: (p) => <>{userName(p.pm_id)}<div className="text-xs text-ink-400">{userName(p.sponsor_id)}</div></> },
          { key: 'dept', label: 'Đơn vị', render: (p) => deptName(p.department_id) },
          { key: 'prog', label: 'Tiến độ WBS', render: (p) => <Progress value={wbsProgress(p.id)} /> },
          { key: 'budget', label: 'Thực chi / NS', render: (p) => `${money(p.budget_actual)} / ${money(p.budget_baseline)}` },
          { key: 'health', label: 'Sức khoẻ', render: (p) => { const h = computeHealth(p); return <span className={`inline-block h-3 w-3 rounded-full ${HEALTH[h.overall]}`} title={h.overall} /> } },
          { key: 'status', label: 'TT', render: (p) => <StatusBadge s={p.status} /> },
        ]} />
      </Card>
      <Modal open={!!f} onClose={() => setF(null)} title="Khởi tạo dự án — charter (CC05.01)" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        const e: string[] = []
        if (!f.name) e.push('tên'); if (!f.sponsor_id) e.push('sponsor'); if (!f.pm_id) e.push('PM'); if (!f.end_date) e.push('ngày kết thúc')
        if (e.length) throw new ApiError(422, 'VALIDATION', 'Thiếu: ' + e.join(', '))
        if (f.sponsor_id === f.pm_id) throw new ApiError(422, 'SOD', 'Sponsor và PM nên là hai người khác nhau.')
        const p = insert('projects', { ...f, code: 'PRJ-' + (100 + T('projects').length + 1), status: 'draft', budget_baseline: Number(f.budget_baseline || 0), budget_committed: 0, budget_actual: 0, health: 'green', members: [{ user_id: f.pm_id, role: 'PM' }], baseline_end: f.end_date, finance_confirmed: false })
        audit('project.create', 'projects', p.id, null, p); persist(); setF(null); nav(`/projects/${p.id}`)
      }, 'Đã tạo charter nháp.')}>Tạo nháp</button></>}>
        {f && <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Field label="Tên dự án *"><input className="input" value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div>
          <Field label="Sponsor *"><UserSelect value={f.sponsor_id} onChange={(v) => setF({ ...f, sponsor_id: v })} /></Field>
          <Field label="PM *"><UserSelect value={f.pm_id} onChange={(v) => setF({ ...f, pm_id: v })} /></Field>
          <Field label="Đơn vị"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field>
          <Field label="Mục tiêu chiến lược"><select className="input" value={f.goal_id ?? ''} onChange={(e) => setF({ ...f, goal_id: e.target.value })}><option value="">—</option>{T('strategic_goals').map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field>
          <Field label="Bắt đầu"><input className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
          <Field label="Kết thúc *"><input className="input" type="date" value={f.end_date ?? ''} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
          <Field label="Ngân sách baseline (VND)"><input className="input" type="number" value={f.budget_baseline ?? ''} onChange={(e) => setF({ ...f, budget_baseline: e.target.value })} /></Field>
          <Field label="Nguồn"><input className="input" value={f.source ?? ''} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
          <div className="col-span-2"><Field label="Mục tiêu / phạm vi"><textarea className="input" value={f.objective ?? ''} onChange={(e) => setF({ ...f, objective: e.target.value })} /></Field></div>
        </div>}
      </Modal>
    </div>
  )
}

function useProject() {
  const { id } = useParams()
  const p = find('projects', id)
  return p
}

// ---------------- UI-05-02 ----------------
export function ProjectDetail() {
  useDB()
  const p = useProject()
  const [tab, setTab] = useState('overview')
  const [w, setW] = useState<any>(null)
  const [raid, setRaid] = useState<any>(null)
  const [mem, setMem] = useState<any>(null)
  if (!p) return <Empty text="Không tìm thấy dự án." />
  const c = check('project', 'read', p)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const canEdit = check('project', 'update', p).ok && !['closed', 'cancelled'].includes(p.status)
  const h = computeHealth(p)
  const wbs = T('wbs_items').filter((x) => x.project_id === p.id)
  const tasks = T('tasks').filter((t) => t.project_id === p.id)
  return (
    <div>
      <PageHeader ui="UI-05-02" title={`${p.code} · ${p.name}`} subtitle={`Sponsor ${userName(p.sponsor_id)} · PM ${userName(p.pm_id)} · ${date(p.start_date)} → ${date(p.end_date)}`} actions={<><Link className="btn-ghost" to={`/projects/${p.id}/gantt`}>Gantt</Link><Link className="btn-ghost" to={`/projects/${p.id}/review`}>Thay đổi & đóng</Link><StatusBadge s={p.status} /></>} />
      {h.overall === 'red' && <InfoBanner tone="danger">Sức khoẻ ĐỎ bắt buộc do: {[...h.lateMs.map((m) => `milestone trễ "${m.title}"`), ...h.highRaid.map((r) => `blocker "${r.title}"`)].join('; ') || 'tiến độ trễ'}. Giải thích của owner: {p.health_note || '— chưa ghi —'}</InfoBanner>}
      <Card className="mb-4" title="Vòng đời dự án"><ActionBar entity="project" rec={p} /></Card>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Charter & sức khoẻ' }, { key: 'wbs', label: `WBS (${wbs.length})` }, { key: 'team', label: 'Ban dự án' }, { key: 'budget', label: 'Ngân sách' }, { key: 'raid', label: 'RAID' }, { key: 'audit', label: 'Lịch sử' }]} />
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <Card title="Mục tiêu & phạm vi (CC05.02)" className="xl:col-span-2">
            <KV items={[['Mục tiêu', p.objective ?? '—'], ['Trong phạm vi', p.scope_in ?? '—'], ['Ngoài phạm vi', p.scope_out ?? '—'], ['Tiêu chí thành công', p.success_criteria ?? '—'], ['Mục tiêu chiến lược', find('strategic_goals', p.goal_id)?.title ?? '—'], ['Baseline khoá lúc', p.baseline_locked_at ? date(p.baseline_locked_at) : 'Chưa duyệt']]} />
            {canEdit && <button className="btn-ghost mt-3" onClick={() => run(() => { const s = prompt('Tiêu chí thành công (lưu version mới):', p.success_criteria ?? ''); if (s === null) return; audit('project.scope.update', 'projects', p.id, { success_criteria: p.success_criteria }, { success_criteria: s }); p.success_criteria = s; p.version++; persist() }, 'Đã lưu (có version).')}>Sửa tiêu chí thành công</button>}
          </Card>
          <Card title="Sức khoẻ dự án (CC05.10)">
            {Object.entries(h.dims).map(([k, v]) => <div key={k} className="flex items-center justify-between py-1 text-sm"><span>{{ schedule: 'Tiến độ', scope: 'Phạm vi', cost: 'Chi phí', risk: 'Rủi ro' }[k]}</span><span className={`inline-block h-3 w-3 rounded-full ${HEALTH[v]}`} /></div>)}
            <div className="mt-2 flex items-center justify-between border-t border-ink-100 pt-2 text-sm font-semibold"><span>Tổng</span><span className={`inline-block h-4 w-4 rounded-full ${HEALTH[h.overall]}`} /></div>
            {canEdit && <button className="btn-ghost mt-3 w-full justify-center" onClick={() => run(() => { const n = prompt('Giải thích của owner:', p.health_note ?? ''); if (n === null) return; p.health_note = n; p.health = h.overall; p.version++; persist() }, 'Đã ghi giải thích.')}>Ghi giải thích</button>}
          </Card>
          <Card title={`Công việc liên kết (${tasks.length})`} className="xl:col-span-3" pad={false}>
            <Table rows={tasks} cols={[{ key: 'code', label: 'Mã', render: (t) => <Link className="link" to={`/tasks/${t.id}`}>{t.code}</Link> }, { key: 'title', label: 'Việc' }, { key: 'owner', label: 'Owner', render: (t) => userName(t.owner_id) }, { key: 'due', label: 'Hạn', render: (t) => date(t.due_at) }, { key: 'status', label: 'TT', render: (t) => <StatusBadge s={t.status} /> }]} />
          </Card>
        </div>
      )}
      {tab === 'wbs' && (
        <Card title="Cây WBS (CC05.04)" actions={canEdit && <button className="btn-ghost" onClick={() => setW({ weight: 10, parent_id: '' })}>+ Work package</button>} pad={false}>
          <Table rows={[...wbs].sort((a, b) => (a.code > b.code ? 1 : -1))} cols={[
            { key: 'code', label: 'WBS', render: (x) => <span style={{ paddingLeft: (x.code.split('.').length - 1) * 16 }}>{x.code}</span> }, { key: 'title', label: 'Hạng mục' },
            { key: 'owner', label: 'Owner', render: (x) => userName(x.owner_id) }, { key: 'weight', label: 'Trọng số' },
            { key: 'end', label: 'Hạn (baseline)', render: (x) => <>{date(x.end)} <span className="text-xs text-ink-400">({date(x.baseline_end)})</span></> },
            { key: 'progress', label: '%', render: (x) => <Progress value={x.progress} /> },
            { key: 'task', label: 'Việc', render: (x) => T('tasks').filter((t) => t.wbs_id === x.id).map((t) => <Link key={t.id} className="link mr-1 text-xs" to={`/tasks/${t.id}`}>{t.code}</Link>) },
          ]} />
          <div className="border-t border-ink-100 px-3 py-2 text-xs text-ink-500">Tiến độ theo trọng số: {pct(wbsProgress(p.id))}</div>
        </Card>
      )}
      {tab === 'team' && (
        <Card title="Ban dự án (CC05.03)" actions={canEdit && <button className="btn-ghost" onClick={() => setMem({ role: 'Thành viên' })}>+ Thành viên</button>}>
          <ul className="divide-y divide-ink-100">{(p.members ?? []).map((m: any, i: number) => <li key={i} className="flex justify-between py-2 text-sm"><span>{userName(m.user_id)}</span><Badge className="bg-ink-100 ring-ink-200">{m.role}</Badge></li>)}</ul>
          <p className="mt-2 text-xs text-ink-400">Sponsor: {userName(p.sponsor_id)} · PM: {userName(p.pm_id)}</p>
        </Card>
      )}
      {tab === 'budget' && (
        <Card title="Ngân sách dự án (CC05.07) — dữ liệu từ Tài chính, MCC không tạo bút toán">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[['Baseline', p.budget_baseline], ['Đã cam kết', p.budget_committed], ['Thực chi', p.budget_actual], ['Còn lại', p.budget_baseline - p.budget_committed - p.budget_actual], ['Dự báo hoàn thành', p.budget_actual + p.budget_committed + (p.budget_baseline - p.budget_actual - p.budget_committed) * (1 - (wbsProgress(p.id) ?? 0) / 100)]].map(([k, v]) => <div key={k as string} className="rounded-lg bg-ink-50 p-3"><div className="text-xs text-ink-500">{k}</div><div className="font-semibold">{money(v as number)}</div></div>)}
          </div>
          <p className="mt-3 text-xs text-ink-500">Variance = baseline − (committed + actual) = {money(p.budget_baseline - p.budget_committed - p.budget_actual)} · Tài chính xác nhận cuối: {p.finance_confirmed ? '✅' : 'chưa'}</p>
          {rolesOf(me()).has('FIN_APPROVER') && !p.finance_confirmed && <button className="btn-primary mt-2" onClick={() => run(() => { p.finance_confirmed = true; p.version++; audit('project.finance_confirm', 'projects', p.id, null, { finance_confirmed: true }); persist() }, 'Tài chính đã xác nhận chi phí.')}>Tài chính xác nhận chi phí</button>}
        </Card>
      )}
      {tab === 'raid' && (
        <Card title="RAID log (CC05.09)" actions={canEdit && <button className="btn-ghost" onClick={() => setRaid({ kind: 'risk', severity: 'medium' })}>+ Thêm</button>} pad={false}>
          <Table rows={T('project_raid').filter((r) => r.project_id === p.id)} cols={[{ key: 'kind', label: 'Loại', render: (r) => ({ risk: 'Rủi ro', assumption: 'Giả định', issue: 'Vấn đề', dependency: 'Phụ thuộc' } as any)[r.kind] }, { key: 'title', label: 'Nội dung' }, { key: 'owner', label: 'Owner', render: (r) => userName(r.owner_id) }, { key: 'severity', label: 'Mức' }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> }, { key: 'act', label: '', render: (r) => r.status === 'open' && canEdit && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { r.status = 'closed'; r.version++; persist() }, 'Đã đóng.')}>Đóng</button> }]} />
        </Card>
      )}
      {tab === 'audit' && <Card><History rec={p} /></Card>}
      <Modal open={!!w} onClose={() => setW(null)} title="Thêm work package" footer={<><button className="btn-ghost" onClick={() => setW(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!w.title || !w.owner_id || !w.end) throw new ApiError(422, 'VALIDATION', 'Cần tên, owner, hạn.')
        const siblings = wbs.filter((x) => (x.parent_id ?? '') === (w.parent_id ?? ''))
        const parent = find('wbs_items', w.parent_id)
        const code = parent ? `${parent.code}.${siblings.length + 1}` : String(siblings.length + 1)
        insert('wbs_items', { ...w, project_id: p.id, code, weight: Number(w.weight), start: w.start ?? new Date().toISOString().slice(0, 10), baseline_start: w.start, baseline_end: w.end, progress: 0, parent_id: w.parent_id || null }); persist(); setW(null)
      }, 'Đã thêm.')}>Lưu</button></>}>
        {w && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên"><input className="input" value={w.title ?? ''} onChange={(e) => setW({ ...w, title: e.target.value })} /></Field></div><Field label="Hạng mục cha"><select className="input" value={w.parent_id} onChange={(e) => setW({ ...w, parent_id: e.target.value })}><option value="">— Gốc —</option>{wbs.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}</select></Field><Field label="Owner"><UserSelect value={w.owner_id} onChange={(v) => setW({ ...w, owner_id: v })} /></Field><Field label="Bắt đầu"><input className="input" type="date" value={w.start ?? ''} onChange={(e) => setW({ ...w, start: e.target.value })} /></Field><Field label="Hạn"><input className="input" type="date" value={w.end ?? ''} onChange={(e) => setW({ ...w, end: e.target.value })} /></Field><Field label="Trọng số"><input className="input" type="number" value={w.weight} onChange={(e) => setW({ ...w, weight: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!raid} onClose={() => setRaid(null)} title="Thêm RAID" footer={<><button className="btn-ghost" onClick={() => setRaid(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!raid.title || !raid.owner_id) throw new ApiError(422, 'VALIDATION', 'Cần nội dung và owner.'); insert('project_raid', { ...raid, project_id: p.id, status: 'open' }); persist(); setRaid(null) }, 'Đã thêm.')}>Lưu</button></>}>
        {raid && <div className="space-y-3"><Field label="Loại"><select className="input" value={raid.kind} onChange={(e) => setRaid({ ...raid, kind: e.target.value })}><option value="risk">Rủi ro</option><option value="assumption">Giả định</option><option value="issue">Vấn đề</option><option value="dependency">Phụ thuộc</option></select></Field><Field label="Nội dung"><input className="input" value={raid.title ?? ''} onChange={(e) => setRaid({ ...raid, title: e.target.value })} /></Field><Field label="Mức"><select className="input" value={raid.severity} onChange={(e) => setRaid({ ...raid, severity: e.target.value })}><option value="low">Thấp</option><option value="medium">Trung bình</option><option value="high">Cao (blocker)</option></select></Field><Field label="Owner"><UserSelect value={raid.owner_id} onChange={(v) => setRaid({ ...raid, owner_id: v })} /></Field></div>}
      </Modal>
      <Modal open={!!mem} onClose={() => setMem(null)} title="Thêm thành viên" footer={<><button className="btn-ghost" onClick={() => setMem(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!mem.user_id) throw new ApiError(422, 'VALIDATION', 'Chọn người.'); if ((p.members ?? []).some((m: any) => m.user_id === mem.user_id)) throw new ApiError(409, 'DUPLICATE', 'Đã là thành viên.'); p.members = [...(p.members ?? []), mem]; p.version++; persist(); setMem(null) }, 'Đã thêm thành viên.')}>Lưu</button></>}>
        {mem && <div className="space-y-3"><Field label="Người"><UserSelect value={mem.user_id} onChange={(v) => setMem({ ...mem, user_id: v })} /></Field><Field label="Vai trò / trách nhiệm"><input className="input" value={mem.role} onChange={(e) => setMem({ ...mem, role: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-05-03 ----------------
export function ProjectGantt() {
  useDB()
  const p = useProject()
  const [cr, setCr] = useState<any>(null)
  if (!p) return <Empty />
  if (!check('project', 'read', p).ok) return <Forbidden />
  const wbs = [...T('wbs_items').filter((x) => x.project_id === p.id)].sort((a, b) => (a.code > b.code ? 1 : -1))
  const ms = T('project_milestones').filter((m) => m.project_id === p.id)
  const all = [...wbs.flatMap((w) => [w.start, w.end, w.baseline_start, w.baseline_end]), ...ms.map((m) => m.due_at)].filter(Boolean).map((d) => Date.parse(d))
  const min = Math.min(...all), max = Math.max(...all)
  const pos = (d: string) => ((Date.parse(d) - min) / (max - min || 1)) * 100
  const today = pos(new Date().toISOString())
  const deps = T('task_dependencies').filter((d) => wbs.some((w) => w.id === d.successor_id))
  const members = Array.from(new Set([...(p.members ?? []).map((m: any) => m.user_id), ...wbs.map((w) => w.owner_id)]))
  return (
    <div>
      <PageHeader ui="UI-05-03" title={`Gantt và tài nguyên — ${p.code}`} subtitle="Thanh xám = baseline (giữ nguyên), thanh màu = kế hoạch hiện tại/actual. Thay đổi lịch phải gửi change request." actions={<><Link className="btn-ghost" to={`/projects/${p.id}`}>Về dự án</Link><button className="btn-primary" onClick={() => setCr({ wbs_id: wbs[0]?.id })}>Đề xuất đổi lịch</button></>} />
      <Card title="Gantt (CC05.05)">
        <div className="overflow-x-auto">
          <div className="relative min-w-[720px]">
            <div className="absolute bottom-0 top-0 w-px bg-red-400" style={{ left: `calc(14rem + (100% - 14rem) * ${today / 100})` }} title="Hôm nay" />
            {wbs.map((w) => {
              const late = w.end > w.baseline_end && w.progress < 100
              const dep = deps.find((d) => d.successor_id === w.id)
              const pred = dep ? find('wbs_items', dep.predecessor_id) : null
              return (
                <div key={w.id} className="flex items-center border-b border-ink-100 py-2">
                  <div className="w-56 shrink-0 pr-2 text-xs"><b>{w.code}</b> {w.title}<div className="text-[10px] text-ink-400">{userName(w.owner_id)}{pred && ` · sau ${pred.code}`}</div></div>
                  <div className="relative h-8 flex-1">
                    <div className="absolute top-0 h-2.5 rounded bg-ink-300" style={{ left: `${pos(w.baseline_start)}%`, width: `${Math.max(1, pos(w.baseline_end) - pos(w.baseline_start))}%` }} title={`Baseline ${date(w.baseline_start)}–${date(w.baseline_end)}`} />
                    <div className={`absolute top-3.5 h-3.5 overflow-hidden rounded ${late ? 'bg-red-200' : 'bg-brand-200'}`} style={{ left: `${pos(w.start)}%`, width: `${Math.max(1, pos(w.end) - pos(w.start))}%` }} title={`${date(w.start)}–${date(w.end)}`}>
                      <div className={`h-full ${late ? 'bg-red-500' : 'bg-brand-600'}`} style={{ width: `${w.progress}%` }} />
                    </div>
                  </div>
                </div>
              )
            })}
            {ms.map((m) => (
              <div key={m.id} className="flex items-center border-b border-ink-100 py-1.5">
                <div className="w-56 shrink-0 pr-2 text-xs">◆ {m.title} <StatusBadge s={m.status} /></div>
                <div className="relative h-5 flex-1"><div className={`absolute top-0.5 h-3 w-3 rotate-45 ${m.status === 'achieved' ? 'bg-emerald-500' : m.status === 'late' ? 'bg-red-500' : 'bg-amber-400'}`} style={{ left: `calc(${pos(m.due_at)}% - 6px)` }} title={date(m.due_at)} /></div>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-ink-500"><span>▬ xám: baseline</span><span className="text-brand-700">▬ xanh: hiện tại (% đậm)</span><span className="text-red-600">▬ đỏ: trễ so với baseline</span><span className="text-red-500">| hôm nay</span></div>
      </Card>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Milestone bàn giao (CC05.06) — chỉ đạt khi nghiệm thu" pad={false}>
          <Table rows={ms} cols={[{ key: 'title', label: 'Mốc' }, { key: 'due_at', label: 'Hạn', render: (m) => date(m.due_at) }, { key: 'criteria', label: 'Tiêu chuẩn' }, { key: 'approver', label: 'Người duyệt', render: (m) => userName(m.approver_id) }, { key: 'status', label: 'TT', render: (m) => <StatusBadge s={m.status} /> }, { key: 'act', label: '', render: (m) => m.status !== 'achieved' && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => {
            if (me().id !== m.approver_id && !rolesOf(me()).has('CEO')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ người duyệt milestone nghiệm thu.')
            const ev = m.evidence ?? prompt('Bằng chứng nghiệm thu (bắt buộc):')
            if (!ev) throw new ApiError(422, 'EVIDENCE_REQUIRED', 'Thiếu bằng chứng.')
            m.evidence = ev; m.status = 'achieved'; m.version++; audit('milestone.accept', 'project_milestones', m.id, null, { status: 'achieved' }); persist()
          }, 'Milestone đạt.')}>Nghiệm thu</button> }]} />
        </Card>
        <Card title="Nguồn lực tuần này (CC05.08)" pad={false}>
          <Table rows={T('capacity').filter((c) => members.includes(c.user_id))} cols={[{ key: 'u', label: 'Người', render: (c) => userName(c.user_id) }, { key: 'week', label: 'Tuần' }, { key: 'capacity_h', label: 'Capacity (h)' }, { key: 'planned_h', label: 'Dự kiến (h)' }, { key: 'load', label: 'Tải', render: (c) => <span className={c.planned_h > c.capacity_h ? 'font-semibold text-red-600' : ''}>{Math.round((c.planned_h / c.capacity_h) * 100)}%{c.planned_h > c.capacity_h && ' quá tải'}</span> }, { key: 'v', label: '', render: (c) => c.planned_h > c.capacity_h && (c.verified ? <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Đã xác minh</Badge> : <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { c.verified = true; persist() }, 'Đã xác minh cảnh báo quá tải.')}>Xác minh</button>) }]} />
        </Card>
      </div>
      <Modal open={!!cr} onClose={() => setCr(null)} title="Đề xuất thay đổi lịch (tạo change request)" footer={<><button className="btn-ghost" onClick={() => setCr(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!cr.new_end || !cr.reason) throw new ApiError(422, 'VALIDATION', 'Cần ngày mới và lý do.')
        const w = find('wbs_items', cr.wbs_id)
        insert('project_changes', { project_id: p.id, code: 'CR-' + String(T('project_changes').filter((x) => x.project_id === p.id).length + 1).padStart(2, '0'), title: `Dời "${w?.title}" đến ${date(cr.new_end)}: ${cr.reason}`, wbs_id: cr.wbs_id, new_end: cr.new_end, impact_schedule: `${Math.round((Date.parse(cr.new_end) - Date.parse(w?.end)) / 864e5)} ngày`, impact_cost: 0, impact_scope: 'Không đổi', status: 'submitted', requester_id: me().id })
        emit('project.change_requested', 'project', p.id, { title: `Change request dự án ${p.code}`, link: `/projects/${p.id}/review`, recipients: [p.sponsor_id] }); persist(); setCr(null)
      }, 'Đã gửi change request — lịch chỉ đổi sau khi sponsor duyệt; baseline giữ nguyên.')}>Gửi đề xuất</button></>}>
        {cr && <div className="space-y-3"><Field label="Hạng mục"><select className="input" value={cr.wbs_id} onChange={(e) => setCr({ ...cr, wbs_id: e.target.value })}>{wbs.map((w) => <option key={w.id} value={w.id}>{w.code} {w.title}</option>)}</select></Field><Field label="Hạn mới"><input className="input" type="date" value={cr.new_end ?? ''} onChange={(e) => setCr({ ...cr, new_end: e.target.value })} /></Field><Field label="Lý do / impact"><textarea className="input" value={cr.reason ?? ''} onChange={(e) => setCr({ ...cr, reason: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-05-04 ----------------
export function ProjectReview() {
  useDB()
  const p = useProject()
  const [les, setLes] = useState<any>(null)
  if (!p) return <Empty />
  if (!check('project', 'read', p).ok) return <Forbidden />
  const changes = T('project_changes').filter((c) => c.project_id === p.id)
  const openTasks = T('tasks').filter((t) => t.project_id === p.id && !['completed', 'cancelled'].includes(t.status))
  const msOpen = T('project_milestones').filter((m) => m.project_id === p.id && m.status !== 'achieved')
  const decide = (c: Rec, ok: boolean) => run(() => {
    if (me().id !== p.sponsor_id && !rolesOf(me()).has('CEO') && !rolesOf(me()).has('COO')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ sponsor/BGĐ duyệt change request.')
    if (me().id === c.requester_id) throw new ApiError(403, 'SELF_APPROVAL', 'Người đề xuất không tự duyệt.')
    c.status = ok ? 'approved' : 'rejected'; c.decided_by = me().id; c.version++
    if (ok && c.wbs_id && c.new_end) { const w = find('wbs_items', c.wbs_id); if (w) { w.end = c.new_end; w.version++ } }
    audit(`project_change.${ok ? 'approve' : 'reject'}`, 'project_changes', c.id, { status: 'submitted' }, { status: c.status }); persist()
  }, ok ? 'Đã duyệt — áp dụng lịch mới, baseline giữ nguyên.' : 'Đã từ chối.')
  const checklist = [
    ['Deliverables/milestone đã nghiệm thu', msOpen.length === 0, `${msOpen.length} mốc chưa đạt`],
    ['Không còn công việc mở', openTasks.length === 0, `${openTasks.length} việc mở`],
    ['Tài chính xác nhận chi phí', !!p.finance_confirmed, 'Chờ Kế toán'],
    ['Sponsor duyệt đóng', p.status === 'closed', 'Thực hiện ở nút Đóng dự án'],
  ] as [string, boolean, string][]
  return (
    <div>
      <PageHeader ui="UI-05-04" title={`Thay đổi và đóng dự án — ${p.code}`} subtitle="Change request có impact, duyệt trước áp dụng. Chỉ đóng khi nghiệm thu đủ." actions={<Link className="btn-ghost" to={`/projects/${p.id}`}>Về dự án</Link>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Change requests (CC05.09)" pad={false} className="xl:col-span-2">
          <Table rows={changes} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Nội dung' }, { key: 'impact_schedule', label: 'Lịch' }, { key: 'impact_cost', label: 'Chi phí', render: (c) => money(c.impact_cost) }, { key: 'impact_scope', label: 'Phạm vi' }, { key: 'req', label: 'Đề xuất', render: (c) => userName(c.requester_id) }, { key: 'status', label: 'TT', render: (c) => <StatusBadge s={c.status} /> }, { key: 'act', label: '', render: (c) => c.status === 'submitted' && <div className="flex gap-1"><button className="btn-primary px-2 py-0.5 text-xs" onClick={() => decide(c, true)}>Duyệt</button><button className="btn-danger px-2 py-0.5 text-xs" onClick={() => decide(c, false)}>Từ chối</button></div> }]} />
        </Card>
        <Card title="Checklist nghiệm thu đóng (CC05.11)">
          <ul className="space-y-2">{checklist.map(([k, ok, note]) => <li key={k} className="flex items-center justify-between gap-2 text-sm"><span>{ok ? '✅' : '⬜'} {k}</span>{!ok && <span className="text-xs text-ink-400">{note}</span>}</li>)}</ul>
          <div className="mt-3 border-t border-ink-100 pt-3"><ActionBar entity="project" rec={p} /></div>
        </Card>
        <Card title="Bài học sau dự án (CC05.12)" actions={<button className="btn-ghost" onClick={() => setLes({})}>Ghi retrospective</button>}>
          {T('project_reviews').filter((r) => r.project_id === p.id).map((r) => <div key={r.id} className="mb-2 rounded-lg bg-ink-50 p-2 text-sm"><b>Lợi ích thực tế:</b> {r.benefit}<br /><b>Bài học:</b> {r.lesson}<br /><b>Action:</b> {r.action} ({userName(r.action_owner_id)}) {r.document_id && <Link className="link" to={`/knowledge/${r.document_id}`}>→ đã chuyển vào tri thức</Link>}</div>)}
          {!T('project_reviews').some((r) => r.project_id === p.id) && <Empty text="Chưa có retrospective." />}
        </Card>
      </div>
      <Modal open={!!les} onClose={() => setLes(null)} title="Retrospective" footer={<><button className="btn-ghost" onClick={() => setLes(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!les.lesson) throw new ApiError(422, 'VALIDATION', 'Cần bài học.')
        const doc = insert('documents', { code: 'LL-' + p.code, family_id: 'fam-ll-' + p.id, title: `Bài học dự án ${p.code} – ${p.name}`, doc_type: 'reference', department_id: p.department_id, owner_id: me().id, status: 'draft', doc_version: 1, classification: 'internal', tags: ['bài học', 'dự án'], body: `Lợi ích thực tế: ${les.benefit ?? ''}\nBài học: ${les.lesson}\nHành động: ${les.action ?? ''}` })
        insert('project_reviews', { ...les, project_id: p.id, document_id: doc.id }); persist(); setLes(null)
      }, 'Đã lưu và tạo bản nháp tài liệu tri thức.')}>Lưu</button></>}>
        {les && <div className="space-y-3"><Field label="Lợi ích thực tế"><input className="input" value={les.benefit ?? ''} onChange={(e) => setLes({ ...les, benefit: e.target.value })} /></Field><Field label="Bài học"><textarea className="input" value={les.lesson ?? ''} onChange={(e) => setLes({ ...les, lesson: e.target.value })} /></Field><Field label="Hành động"><input className="input" value={les.action ?? ''} onChange={(e) => setLes({ ...les, action: e.target.value })} /></Field><Field label="Owner hành động"><UserSelect value={les.action_owner_id} onChange={(v) => setLes({ ...les, action_owner_id: v })} /></Field></div>}
      </Modal>
    </div>
  )
}
