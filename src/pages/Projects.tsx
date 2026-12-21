import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, Clock, FileText, Folder, Plus } from 'lucide-react'
import { ApiError, audit, find, insert, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, money, pct } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, BarRow, Card, Check, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, SearchChip, StatusBadge, Table, Tabs, Timeline, UserSelect, Kv, type Tone } from '../components/ui'
import { BarCell } from './Dashboard'

export function computeHealth(p: Rec) {
  const wbs = T('wbs_items').filter((w) => w.project_id === p.id)
  const lateWbs = wbs.filter((w) => w.end > w.baseline_end && w.progress < 100)
  const lateMs = T('project_milestones').filter((m) => m.project_id === p.id && m.status === 'late')
  const highRaid = T('project_raid').filter((r) => r.project_id === p.id && r.status === 'open' && r.severity === 'high')
  const costVar = p.budget_baseline ? ((p.budget_actual + p.budget_committed) / p.budget_baseline) * 100 : 0
  const dims = { schedule: lateMs.length || lateWbs.length > 1 ? 'red' : lateWbs.length ? 'amber' : 'green', scope: T('project_changes').some((c) => c.project_id === p.id && c.status === 'submitted') ? 'amber' : 'green', cost: costVar > 100 ? 'red' : costVar > 85 ? 'amber' : 'green', risk: highRaid.length ? 'red' : 'green' }
  const overall = Object.values(dims).includes('red') ? 'red' : Object.values(dims).includes('amber') ? 'amber' : 'green'
  return { dims, overall, lateWbs, lateMs, highRaid }
}
export function wbsProgress(pid: string) { const w = T('wbs_items').filter((x) => x.project_id === pid); const tw = w.reduce((s, x) => s + Number(x.weight), 0); return tw ? w.reduce((s, x) => s + x.progress * x.weight, 0) / tw : null }
const healthPill = (p: Rec) => { const h = computeHealth(p).overall; if (p.status !== 'active') return <StatusBadge s={p.status} />; return h === 'red' ? <Pill tone="red">Nguy cơ trễ</Pill> : h === 'amber' ? <Pill tone="amber">Cần chú ý</Pill> : <Pill tone="green">Ổn định</Pill> }

// ---------------- UI-05-01 ----------------
export function ProjectList() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [f, setF] = useState<any>(null)
  const all = scoped('project', T('projects'))
  const rows = all.filter((p) => !q || `${p.code} ${p.name}`.toLowerCase().includes(q.toLowerCase()))
  const active = all.filter((p) => p.status === 'active')
  const ms = T('project_milestones').filter((m) => all.some((p) => p.id === m.project_id) && m.status !== 'achieved').sort((a, b) => (a.due_at < b.due_at ? -1 : 1))
  const star = [...active].sort((a, b) => (wbsProgress(b.id) ?? 0) - (wbsProgress(a.id) ?? 0))[0]
  return (
    <div>
      <PageHeader ui="UI-05-01" title="Danh mục dự án" subtitle="Danh mục dự án chiến lược và vận hành" actions={<button className="btn-primary" onClick={() => setF({ start_date: new Date().toISOString().slice(0, 10) })}><Plus size={14} />Tạo dự án</button>} />
      <KpiRow>
        <Kpi label="Dự án đang mở" value={all.filter((p) => !['closed', 'cancelled'].includes(p.status)).length} sub="Danh mục chiến lược" />
        <Kpi label="Đúng tiến độ" value={active.filter((p) => computeHealth(p).overall === 'green').length} sub="Có kế hoạch baseline" />
        <Kpi label="Cần chú ý" value={active.filter((p) => computeHealth(p).overall !== 'green').length} tone="amber" sub="Milestone có nguy cơ" />
        <Kpi label="Milestone sắp đến" value={ms.filter((m) => Date.parse(m.due_at) < Date.now() + 30 * 864e5).length} sub="Trong 30 ngày" />
      </KpiRow>
      <Card title="Tất cả dự án" pad={false} className="mb-4">
        <div className="px-[18px]"><Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm dự án" /><FilterChip>Tất cả trạng thái</FilterChip><FilterChip>Sponsor</FilterChip><FilterChip>PM</FilterChip></Filters></div>
        <Table rows={rows} onRow={(p) => nav(`/projects/${p.id}`)} cols={[{ key: 'name', label: 'Dự án', render: (p) => `${p.code} · ${p.name}` }, { key: 's', label: 'Sponsor', render: (p) => userName(p.sponsor_id) }, { key: 'pm', label: 'Giám đốc dự án', render: (p) => userName(p.pm_id) }, { key: 'p', label: 'Tiến độ', render: (p) => <BarCell v={wbsProgress(p.id)} /> }, { key: 'e', label: 'Hạn hoàn thành', render: (p) => date(p.end_date) }, { key: 'h', label: 'Sức khỏe', render: healthPill }]} />
      </Card>
      <Grid cols="1-1">
        <Card title="Dự án nổi bật">{star ? <Link to={`/projects/${star.id}`} className="flex items-center justify-between rounded-card bg-brand-800 px-6 py-6 text-white"><div><div className="text-[20px] font-bold">{star.name}</div><div className="mt-2 text-[12.5px] text-white/85">{star.objective}</div></div><div className="text-[30px] font-bold">{Math.round(wbsProgress(star.id) ?? 0)}%</div></Link> : <p className="text-[12px] text-ink-500">Chưa có dự án đang chạy.</p>}</Card>
        <Card title="Mốc cần theo dõi">{ms.slice(0, 3).map((m) => { const p = find('projects', m.project_id); return <ListRow key={m.id} to={`/projects/${m.project_id}/gantt`} icon={m.status === 'late' ? Clock : Folder} tone={m.status === 'late' ? 'amber' : 'green'} title={`${p?.code} · ${m.title}`} sub={`${deptName(p?.department_id)} · ${date(m.due_at).slice(0, 5)}`} right={m.status === 'late' ? <Pill tone="amber">Cần chú ý</Pill> : <Pill tone="blue">Đang thực hiện</Pill>} /> })}</Card>
      </Grid>
      <Modal open={!!f} onClose={() => setF(null)} title="Khởi tạo dự án — charter" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        const e: string[] = []; if (!f.name) e.push('tên'); if (!f.sponsor_id) e.push('sponsor'); if (!f.pm_id) e.push('PM'); if (!f.end_date) e.push('ngày kết thúc')
        if (e.length) throw new ApiError(422, 'VALIDATION', 'Thiếu: ' + e.join(', '))
        if (f.sponsor_id === f.pm_id) throw new ApiError(422, 'SOD', 'Sponsor và PM nên là hai người khác nhau.')
        const p = insert('projects', { ...f, code: 'DA-' + String(T('projects').length + 1).padStart(3, '0'), status: 'draft', budget_baseline: Number(f.budget_baseline || 0), budget_committed: 0, budget_actual: 0, health: 'green', members: [{ user_id: f.pm_id, role: 'PM' }], baseline_end: f.end_date, finance_confirmed: false })
        audit('project.create', 'projects', p.id, null, p); persist(); setF(null); nav(`/projects/${p.id}`)
      }, 'Đã tạo charter nháp')}>Tạo nháp</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên dự án *"><input className="input" value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field></div><Field label="Sponsor *"><UserSelect value={f.sponsor_id} onChange={(v) => setF({ ...f, sponsor_id: v })} /></Field><Field label="PM *"><UserSelect value={f.pm_id} onChange={(v) => setF({ ...f, pm_id: v })} /></Field><Field label="Đơn vị"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field><Field label="Mục tiêu chiến lược"><select className="input" value={f.goal_id ?? ''} onChange={(e) => setF({ ...f, goal_id: e.target.value })}><option value="">—</option>{T('strategic_goals').map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field><Field label="Bắt đầu"><input className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field><Field label="Kết thúc *"><input className="input" type="date" value={f.end_date ?? ''} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field><Field label="Ngân sách baseline (VND)"><input className="input" type="number" value={f.budget_baseline ?? ''} onChange={(e) => setF({ ...f, budget_baseline: e.target.value })} /></Field><Field label="Nguồn"><input className="input" value={f.source ?? ''} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field><div className="col-span-2"><Field label="Mục tiêu / phạm vi"><textarea className="input" value={f.objective ?? ''} onChange={(e) => setF({ ...f, objective: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

const useProject = () => { const { id } = useParams(); return find('projects', id) }

// ---------------- UI-05-02 ----------------
export function ProjectDetail() {
  useDB()
  const p = useProject()
  const [tab, setTab] = useState('overview')
  const [w, setW] = useState<any>(null)
  const [raid, setRaid] = useState<any>(null)
  const [mem, setMem] = useState<any>(null)
  if (!p) return <Forbidden reason="Không tìm thấy dự án." />
  const c = check('project', 'read', p)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const canEdit = check('project', 'update', p).ok && !['closed', 'cancelled'].includes(p.status)
  const h = computeHealth(p)
  const wbs = [...T('wbs_items').filter((x) => x.project_id === p.id)].sort((a, b) => (a.code > b.code ? 1 : -1))
  const ms = T('project_milestones').filter((m) => m.project_id === p.id)
  const tasks = T('tasks').filter((t) => t.project_id === p.id)
  const raids = T('project_raid').filter((r) => r.project_id === p.id)
  return (
    <div>
      <PageHeader ui="UI-05-02" title="Chi tiết dự án và WBS" subtitle={`${p.code} · ${p.name} · Dự án ${p.goal_id ? 'chiến lược' : 'vận hành'}`} actions={<><Link className="btn-ghost" to={`/projects/${p.id}/gantt`}>Gantt</Link><Link className="btn-ghost" to={`/projects/${p.id}/review`}>Thay đổi & đóng</Link>{canEdit && <button className="btn-primary" onClick={() => setW({ weight: 10, parent_id: '' })}><Plus size={14} />Thêm hạng mục</button>}</>} />
      <KpiRow>
        <Kpi label="Tiến độ" value={pct(wbsProgress(p.id), 0)} sub="Theo WBS" />
        <Kpi label="Milestone" value={`${ms.filter((m) => m.status === 'achieved').length}/${ms.length}`} sub="Đã nghiệm thu" />
        <Kpi label="Công việc mở" value={tasks.filter((t) => !['completed', 'cancelled'].includes(t.status)).length} sub={`${h.lateWbs.length} có nguy cơ`} />
        <Kpi label="Sức khỏe" value={h.overall === 'red' ? 'Nguy cơ trễ' : h.overall === 'amber' ? 'Cần chú ý' : 'Ổn định'} tone={h.overall === 'red' ? 'red' : h.overall === 'amber' ? 'amber' : 'green'} sub="Theo baseline" />
      </KpiRow>
      {h.overall === 'red' && <InfoBanner tone="danger">Sức khỏe ĐỎ bắt buộc do: {[...h.lateMs.map((m) => `milestone trễ "${m.title}"`), ...h.highRaid.map((r) => `blocker "${r.title}"`)].join('; ') || 'tiến độ trễ'}. Giải thích của owner: {p.health_note || '— chưa ghi —'}</InfoBanner>}
      <Grid>
        <Col>
          <Card title="WBS và milestone" pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Tổng quan' }, { key: 'wbs', label: 'WBS' }, { key: 'budget', label: 'Ngân sách' }, { key: 'raid', label: 'RAID' }, { key: 'team', label: 'Đội dự án' }]} /></div>
            {(tab === 'overview' || tab === 'wbs') && <Table rows={wbs} cols={[{ key: 'title', label: 'Hạng mục', render: (x) => <span style={{ paddingLeft: (x.code.split('.').length - 1) * 12 }}>{x.code} · {x.title}</span> }, { key: 'o', label: 'Owner', render: (x) => userName(x.owner_id).split(' ').pop() }, { key: 'e', label: 'Hạn', render: (x) => date(x.end).slice(0, 5) }, { key: 'p', label: 'Tiến độ', render: (x) => <BarCell v={x.progress} /> }]} />}
            {tab === 'budget' && <div className="px-[18px] pb-[18px]"><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[['Baseline', p.budget_baseline], ['Đã cam kết', p.budget_committed], ['Thực chi', p.budget_actual], ['Còn lại', p.budget_baseline - p.budget_committed - p.budget_actual]].map(([k, v]) => <div key={k as string} className="rounded-lg bg-ink-50 p-3"><div className="text-[11px] text-ink-500">{k}</div><div className="mt-1 font-bold">{money(v as number)}</div></div>)}</div><p className="mt-3 text-[11.5px] text-ink-500">Dữ liệu từ Tài chính — MCC không tạo bút toán. Tài chính xác nhận cuối: {p.finance_confirmed ? '✓' : 'chưa'}</p>{rolesOf(me()).has('FIN_APPROVER') && !p.finance_confirmed && <button className="btn-primary mt-2" onClick={() => run(() => { p.finance_confirmed = true; p.version++; audit('project.finance_confirm', 'projects', p.id, null, { finance_confirmed: true }); persist() }, 'Tài chính đã xác nhận chi phí')}>Xác nhận chi phí</button>}</div>}
            {tab === 'raid' && <Table rows={raids} cols={[{ key: 'k', label: 'Loại', render: (r) => ({ risk: 'Rủi ro', assumption: 'Giả định', issue: 'Vấn đề', dependency: 'Phụ thuộc' } as any)[r.kind] }, { key: 'title', label: 'Nội dung' }, { key: 'o', label: 'Owner', render: (r) => userName(r.owner_id) }, { key: 's', label: 'Trạng thái', render: (r) => <StatusBadge s={r.status} /> }, { key: 'a', label: '', render: (r) => r.status === 'open' && canEdit && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { r.status = 'closed'; r.version++; persist() }, 'Đã đóng')}>Đóng</button> }]} />}
            {tab === 'team' && <div className="px-[18px] pb-[18px]">{(p.members ?? []).map((m: any, i: number) => <ListRow key={i} icon={FileText} title={userName(m.user_id)} sub={m.role} />)}{canEdit && <button className="btn-ghost mt-2" onClick={() => setMem({ role: 'Thành viên' })}><Plus size={13} />Thành viên</button>}</div>}
          </Card>
          <Card title="Milestone nghiệm thu">{ms.map((m) => <Check key={m.id} checked={m.status === 'achieved'} title={m.title} sub={m.status === 'achieved' ? 'Đã duyệt' : m.status === 'late' ? 'Trễ — chờ nghiệm thu' : 'Chờ nghiệm thu'} />)}{!ms.length && <p className="text-[12px] text-ink-500">Chưa có milestone.</p>}</Card>
        </Col>
        <Col>
          <Card title="Thông tin dự án">
            <div className="grid grid-cols-2 gap-4"><Kv label="Sponsor">{userName(p.sponsor_id)}</Kv><Kv label="PM">{userName(p.pm_id)}</Kv><Kv label="Khởi động">{date(p.start_date)}</Kv><Kv label="Đích">{date(p.end_date)}</Kv></div>
            <div className="kicker mb-2 mt-4">Ngân sách</div>
            <div className="grid grid-cols-2 gap-4"><Kv label="Được duyệt">{p.budget_baseline ? money(p.budget_baseline) : 'Chưa cấu hình'}</Kv><Kv label="Nguồn">Tài chính</Kv></div>
            <div className="mt-4 border-t border-ink-200 pt-3"><ActionBar entity="project" rec={p} /></div>
          </Card>
          <Card title="RAID log" actions={canEdit && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => setRaid({ kind: 'risk', severity: 'medium' })}><Plus size={12} />Thêm</button>}>
            {raids.filter((r) => r.status === 'open').map((r, i) => <ListRow key={r.id} icon={r.kind === 'risk' ? AlertTriangle : FileText} tone={r.kind === 'risk' ? 'amber' : 'green'} title={`${r.kind === 'risk' ? 'R' : r.kind === 'issue' ? 'I' : 'D'}-0${i + 1} · ${r.title}`} sub={`${userName(r.owner_id)} · ${r.severity === 'high' ? 'blocker' : 'theo dõi'}`} right={r.severity === 'high' ? <Pill tone="amber">Cần chú ý</Pill> : <Pill tone="blue">Đang xử lý</Pill>} />)}
          </Card>
          <Card title="Lịch sử"><History rec={p} /></Card>
        </Col>
      </Grid>
      <Modal open={!!w} onClose={() => setW(null)} title="Thêm hạng mục WBS" footer={<><button className="btn-ghost" onClick={() => setW(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!w.title || !w.owner_id || !w.end) throw new ApiError(422, 'VALIDATION', 'Cần tên, owner, hạn.')
        const siblings = wbs.filter((x) => (x.parent_id ?? '') === (w.parent_id ?? '')); const parent = find('wbs_items', w.parent_id)
        insert('wbs_items', { ...w, project_id: p.id, code: parent ? `${parent.code}.${siblings.length + 1}` : String(siblings.length + 1), weight: Number(w.weight), start: w.start ?? new Date().toISOString().slice(0, 10), baseline_start: w.start, baseline_end: w.end, progress: 0, parent_id: w.parent_id || null }); persist(); setW(null)
      }, 'Đã thêm hạng mục')}>Lưu</button></>}>
        {w && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên *"><input className="input" value={w.title ?? ''} onChange={(e) => setW({ ...w, title: e.target.value })} /></Field></div><Field label="Hạng mục cha"><select className="input" value={w.parent_id} onChange={(e) => setW({ ...w, parent_id: e.target.value })}><option value="">— Gốc —</option>{wbs.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}</select></Field><Field label="Owner *"><UserSelect value={w.owner_id} onChange={(v) => setW({ ...w, owner_id: v })} /></Field><Field label="Bắt đầu"><input className="input" type="date" value={w.start ?? ''} onChange={(e) => setW({ ...w, start: e.target.value })} /></Field><Field label="Hạn *"><input className="input" type="date" value={w.end ?? ''} onChange={(e) => setW({ ...w, end: e.target.value })} /></Field><Field label="Trọng số"><input className="input" type="number" value={w.weight} onChange={(e) => setW({ ...w, weight: e.target.value })} /></Field></div>}
      </Modal>
      <Modal open={!!raid} onClose={() => setRaid(null)} title="Thêm RAID" footer={<><button className="btn-ghost" onClick={() => setRaid(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!raid.title || !raid.owner_id) throw new ApiError(422, 'VALIDATION', 'Cần nội dung và owner.'); insert('project_raid', { ...raid, project_id: p.id, status: 'open' }); persist(); setRaid(null) }, 'Đã thêm')}>Lưu</button></>}>
        {raid && <div className="space-y-3"><Field label="Loại"><select className="input" value={raid.kind} onChange={(e) => setRaid({ ...raid, kind: e.target.value })}><option value="risk">Rủi ro</option><option value="assumption">Giả định</option><option value="issue">Vấn đề</option><option value="dependency">Phụ thuộc</option></select></Field><Field label="Nội dung"><input className="input" value={raid.title ?? ''} onChange={(e) => setRaid({ ...raid, title: e.target.value })} /></Field><Field label="Mức"><select className="input" value={raid.severity} onChange={(e) => setRaid({ ...raid, severity: e.target.value })}><option value="low">Thấp</option><option value="medium">Trung bình</option><option value="high">Cao (blocker)</option></select></Field><Field label="Owner"><UserSelect value={raid.owner_id} onChange={(v) => setRaid({ ...raid, owner_id: v })} /></Field></div>}
      </Modal>
      <Modal open={!!mem} onClose={() => setMem(null)} title="Thêm thành viên" footer={<><button className="btn-ghost" onClick={() => setMem(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!mem.user_id) throw new ApiError(422, 'VALIDATION', 'Chọn người.'); if ((p.members ?? []).some((m: any) => m.user_id === mem.user_id)) throw new ApiError(409, 'DUPLICATE', 'Đã là thành viên.'); p.members = [...(p.members ?? []), mem]; p.version++; persist(); setMem(null) }, 'Đã thêm thành viên')}>Lưu</button></>}>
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
  if (!p) return <Forbidden />
  if (!check('project', 'read', p).ok) return <Forbidden />
  const wbs = [...T('wbs_items').filter((x) => x.project_id === p.id)].sort((a, b) => (a.code > b.code ? 1 : -1))
  const ms = T('project_milestones').filter((m) => m.project_id === p.id)
  const allD = [...wbs.flatMap((w) => [w.start, w.end, w.baseline_start, w.baseline_end]), ...ms.map((m) => m.due_at)].filter(Boolean).map((d) => Date.parse(d))
  const min = Math.min(...allD), max = Math.max(...allD)
  const months: Date[] = []; { const d = new Date(min); d.setDate(1); while (d.getTime() <= max) { months.push(new Date(d)); d.setMonth(d.getMonth() + 1) } }
  const pos = (d: string) => ((Date.parse(d) - min) / (max - min || 1)) * 100
  const today = pos(new Date().toISOString())
  const members = Array.from(new Set([...(p.members ?? []).map((m: any) => m.user_id), ...wbs.map((w) => w.owner_id)]))
  const changes = T('project_changes').filter((c) => c.project_id === p.id)
  return (
    <div>
      <PageHeader ui="UI-05-03" title="Gantt và tài nguyên" subtitle={`${p.code} · Lịch tiến độ, baseline và khả dụng nguồn lực`} actions={<button className="btn-primary" onClick={() => setCr({ wbs_id: wbs[0]?.id })}><Plus size={14} />Đề xuất thay đổi</button>} />
      <Card title={`Gantt dự án ${p.name}`} className="mb-4">
        <Filters><FilterChip>Tất cả hạng mục</FilterChip><FilterChip>Hiển thị baseline</FilterChip><FilterChip>Tháng {new Date(min).getMonth() + 1}–{new Date(max).getMonth() + 1}/{new Date(max).getFullYear()}</FilterChip></Filters>
        <div className="overflow-x-auto"><div className="min-w-[760px] rounded-lg border border-ink-200">
          <div className="flex border-b border-ink-200 bg-[#f4f6f4] text-[11px] font-semibold"><div className="w-[210px] shrink-0 border-r border-ink-200 px-2.5 py-2">Hạng mục / Owner</div><div className="relative flex flex-1">{months.map((m, i) => <div key={i} className="flex-1 border-r border-ink-200 px-2 py-2 last:border-0">T{m.getMonth() + 1}</div>)}</div></div>
          {wbs.map((w) => { const late = w.end > w.baseline_end && w.progress < 100; return (
            <div key={w.id} className="flex border-b border-ink-200 last:border-0">
              <div className="w-[210px] shrink-0 truncate border-r border-ink-200 px-2.5 py-2.5 text-[11.5px]">{w.title} / {find('departments', find('users', w.owner_id)?.department_id)?.code}</div>
              <div className="relative flex-1">
                <div className="absolute bottom-0 top-0 w-[3px] bg-ink-300/60" style={{ left: `${today}%` }} title="Hôm nay" />
                <div className={`absolute top-[7px] h-[14px] rounded-sm px-1 text-[9px] leading-[14px] text-white ${late ? 'bg-[#c98b2c]' : 'bg-brand-500'}`} style={{ left: `${pos(w.start)}%`, width: `${Math.max(2, pos(w.end) - pos(w.start))}%` }}>{w.title.slice(0, 22)}</div>
                <div className="absolute top-[25px] h-[4px] rounded-sm bg-[#c6d3c9]" style={{ left: `${pos(w.baseline_start)}%`, width: `${Math.max(1, pos(w.baseline_end) - pos(w.baseline_start))}%` }} />
              </div>
            </div>) })}
          {ms.map((m) => <div key={m.id} className="flex border-b border-ink-200 last:border-0"><div className="w-[210px] shrink-0 truncate border-r border-ink-200 px-2.5 py-2 text-[11.5px]">◆ {m.title}</div><div className="relative h-8 flex-1"><div className={`absolute top-2.5 h-3 w-3 rotate-45 ${m.status === 'achieved' ? 'bg-brand-500' : m.status === 'late' ? 'bg-errc-fg' : 'bg-[#c98b2c]'}`} style={{ left: `calc(${pos(m.due_at)}% - 6px)` }} title={date(m.due_at)} /></div></div>)}
        </div></div>
        <div className="mt-2 flex gap-4 text-[11px] text-ink-600"><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-brand-500" />Kế hoạch hiện tại</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#c6d3c9]" />Baseline</span><span><span className="mr-1 inline-block h-2.5 w-2.5 bg-[#c98b2c]" />Nguy cơ trễ</span></div>
      </Card>
      <Grid cols="1-1">
        <Card title="Nguồn lực theo nhóm">{T('capacity').filter((c) => members.includes(c.user_id)).map((c) => <BarRow key={c.id} label={find('departments', find('users', c.user_id)?.department_id)?.name ?? userName(c.user_id)} value={(c.planned_h / c.capacity_h) * 100} tone={c.planned_h > c.capacity_h ? 'amber' : 'green'} />)}<p className="mt-2 text-[11px] text-ink-500">Tải &gt; 100% là quá tải — chỉ cảnh báo, không tự điều phối.</p></Card>
        <Card title="Yêu cầu điều chỉnh">
          {changes.map((c) => <ListRow key={c.id} to={`/projects/${p.id}/review`} icon={c.status === 'submitted' ? Clock : FileText} tone={c.status === 'submitted' ? 'amber' : 'green'} title={`${c.code} · ${c.title}`} sub={`Lịch ${c.impact_schedule} · ${userName(c.requester_id)}`} right={<StatusBadge s={c.status === 'submitted' ? 'in_review' : c.status} />} />)}
          {!changes.length && <p className="text-[12px] text-ink-500">Chưa có yêu cầu.</p>}
          <div className="mt-3"><InfoBanner>Baseline không tự thay đổi; yêu cầu điều chỉnh phải được duyệt.</InfoBanner></div>
        </Card>
      </Grid>
      <Modal open={!!cr} onClose={() => setCr(null)} title="Đề xuất thay đổi lịch" footer={<><button className="btn-ghost" onClick={() => setCr(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!cr.new_end || !cr.reason) throw new ApiError(422, 'VALIDATION', 'Cần ngày mới và lý do.')
        const w = find('wbs_items', cr.wbs_id)
        insert('project_changes', { project_id: p.id, code: 'CR-' + String(changes.length + 1).padStart(3, '0'), title: `Dời "${w?.title}": ${cr.reason}`, wbs_id: cr.wbs_id, new_end: cr.new_end, impact_schedule: `${Math.round((Date.parse(cr.new_end) - Date.parse(w?.end)) / 864e5)} ngày`, impact_cost: 0, impact_scope: 'Không đổi', status: 'submitted', requester_id: me().id })
        emit('project.change_requested', 'project', p.id, { title: `Change request dự án ${p.code}`, link: `/projects/${p.id}/review`, recipients: [p.sponsor_id] }); persist(); setCr(null)
      }, 'Đã gửi change request — baseline giữ nguyên')}>Gửi đề xuất</button></>}>
        {cr && <div className="space-y-3"><Field label="Hạng mục"><select className="input" value={cr.wbs_id} onChange={(e) => setCr({ ...cr, wbs_id: e.target.value })}>{wbs.map((w) => <option key={w.id} value={w.id}>{w.code} {w.title}</option>)}</select></Field><Field label="Hạn mới *"><input className="input" type="date" value={cr.new_end ?? ''} onChange={(e) => setCr({ ...cr, new_end: e.target.value })} /></Field><Field label="Lý do / impact *"><textarea className="input" value={cr.reason ?? ''} onChange={(e) => setCr({ ...cr, reason: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-05-04 ----------------
export function ProjectReview() {
  useDB()
  const p = useProject()
  const [cf, setCf] = useState<any>({ kind: 'Tiến độ', reason: '', impact: '' })
  const [lesson, setLesson] = useState('')
  if (!p) return <Forbidden />
  if (!check('project', 'read', p).ok) return <Forbidden />
  const changes = T('project_changes').filter((c) => c.project_id === p.id)
  const wbs = T('wbs_items').filter((x) => x.project_id === p.id)
  const ms = T('project_milestones').filter((m) => m.project_id === p.id)
  const openTasks = T('tasks').filter((t) => t.project_id === p.id && !['completed', 'cancelled'].includes(t.status))
  const msOpen = ms.filter((m) => m.status !== 'achieved')
  const pending = changes.find((c) => c.status === 'submitted')
  const decide = (c: Rec, ok: boolean) => run(() => {
    if (me().id !== p.sponsor_id && !rolesOf(me()).has('CEO') && !rolesOf(me()).has('COO')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ sponsor/BGĐ duyệt change request.')
    if (me().id === c.requester_id) throw new ApiError(403, 'SELF_APPROVAL', 'Người đề xuất không tự duyệt.')
    c.status = ok ? 'approved' : 'rejected'; c.decided_by = me().id; c.version++
    if (ok && c.wbs_id && c.new_end) { const w = find('wbs_items', c.wbs_id); if (w) { w.end = c.new_end; w.version++ } }
    audit(`project_change.${ok ? 'approve' : 'reject'}`, 'project_changes', c.id, { status: 'submitted' }, { status: c.status }); persist()
  }, ok ? 'Đã duyệt — áp dụng lịch mới, baseline giữ nguyên' : 'Đã từ chối')
  const submitCr = () => run(() => {
    if (!cf.reason || !cf.new_end) throw new ApiError(422, 'VALIDATION', 'Cần lý do và hạn đề xuất.', { reason: 'Bắt buộc' })
    const w = wbs.find((x) => x.id === cf.wbs_id) ?? wbs[0]
    insert('project_changes', { project_id: p.id, code: 'CR-' + String(changes.length + 1).padStart(3, '0'), title: cf.reason, kind: cf.kind, wbs_id: w?.id, new_end: cf.new_end, impact_schedule: w ? `${Math.round((Date.parse(cf.new_end) - Date.parse(w.end)) / 864e5)} ngày` : '—', impact_cost: 0, impact_scope: cf.impact || 'Không đổi', status: 'submitted', requester_id: me().id })
    emit('project.change_requested', 'project', p.id, { title: `Change request dự án ${p.code}`, link: `/projects/${p.id}/review`, recipients: [p.sponsor_id] }); persist(); setCf({ kind: 'Tiến độ', reason: '', impact: '' })
  }, 'Đã gửi đề xuất thay đổi')
  return (
    <div>
      <PageHeader ui="UI-05-04" title="Thay đổi và đóng dự án" subtitle={`${p.code} · Quản lý thay đổi, nghiệm thu và đóng dự án`} actions={<button className="btn-primary" onClick={submitCr}>Gửi thay đổi</button>} />
      <Grid>
        <Col>
          <Card title="Đề xuất thay đổi">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Mã yêu cầu"><input className="input" readOnly value={'CR-' + String(changes.length + 1).padStart(3, '0')} /></Field>
              <Field label="Loại"><select className="input" value={cf.kind} onChange={(e) => setCf({ ...cf, kind: e.target.value })}><option>Tiến độ</option><option>Phạm vi</option><option>Chi phí</option></select></Field>
              <Field label="Người đề xuất"><input className="input" readOnly value={`${me().display_name}`} /></Field>
              <Field label="Hạng mục / milestone"><select className="input" value={cf.wbs_id ?? ''} onChange={(e) => setCf({ ...cf, wbs_id: e.target.value })}>{wbs.map((w) => <option key={w.id} value={w.id}>{w.code} {w.title}</option>)}</select></Field>
            </div>
            <div className="mt-3 space-y-3">
              <Field label="Lý do thay đổi *"><textarea className="input" value={cf.reason} placeholder="Cần xác minh mapping dữ liệu kế toán trước tích hợp." onChange={(e) => setCf({ ...cf, reason: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-3"><Field label="Hạn baseline"><input className="input" readOnly value={date((wbs.find((x) => x.id === cf.wbs_id) ?? wbs[0])?.baseline_end)} /></Field><Field label="Hạn đề xuất *"><input className="input" type="date" value={cf.new_end ?? ''} onChange={(e) => setCf({ ...cf, new_end: e.target.value })} /></Field></div>
              <Field label="Ảnh hưởng"><textarea className="input" value={cf.impact} placeholder="Dời mốc tích hợp, không thay ngân sách nếu chưa duyệt." onChange={(e) => setCf({ ...cf, impact: e.target.value })} /></Field>
              <button className="btn-primary" onClick={submitCr}>Gửi duyệt</button>
            </div>
          </Card>
          <Card title="Bài học dự án">
            <Field label="Nhận định / đề xuất"><textarea className="input" value={lesson} placeholder="Chốt nguồn dữ liệu trước khi phát triển connector." onChange={(e) => setLesson(e.target.value)} /></Field>
            <button className="btn-ghost mt-3" onClick={() => run(() => { if (!lesson) throw new ApiError(422, 'VALIDATION', 'Cần nhận định.'); const doc = insert('documents', { code: 'LL-' + p.code, family_id: 'fam-ll-' + p.id, title: `Bài học dự án ${p.code} – ${p.name}`, doc_type: 'reference', department_id: p.department_id, owner_id: me().id, status: 'draft', doc_version: 1, classification: 'internal', tags: ['bài học'], body: lesson }); insert('project_reviews', { project_id: p.id, lesson, document_id: doc.id }); persist(); setLesson('') }, 'Đã lưu và chuyển vào tri thức (nháp)')}>Lưu bài học</button>
            {T('project_reviews').filter((r) => r.project_id === p.id).map((r) => <p key={r.id} className="mt-2 text-[12px] text-ink-600">• {r.lesson} {r.document_id && <Link className="text-brand-600 hover:underline" to={`/knowledge/${r.document_id}`}>(tri thức)</Link>}</p>)}
          </Card>
        </Col>
        <Col>
          <Card title="Luồng phê duyệt">
            <Timeline items={[{ title: 'PM gửi đề xuất', sub: pending ? `${date(pending.created_at).slice(0, 5)} · ${pending.code}` : 'Chưa có đề xuất' }, { title: 'Sponsor review', sub: `Chờ ${userName(p.sponsor_id)}`, done: false }, { title: 'Áp dụng thay đổi', sub: 'Sau phê duyệt', done: false }]} />
            {changes.map((c) => <div key={c.id} className="mt-3 flex items-center justify-between gap-2 border-t border-ink-200 pt-3 text-[12px]"><span><b>{c.code}</b> · {c.title}</span>{c.status === 'submitted' ? <span className="flex gap-1"><button className="btn-primary h-7 px-2 text-[11px]" onClick={() => decide(c, true)}>Duyệt</button><button className="btn-danger h-7 px-2 text-[11px]" onClick={() => decide(c, false)}>Từ chối</button></span> : <StatusBadge s={c.status} />}</div>)}
          </Card>
          <Card title="Checklist đóng dự án">
            <Check checked={msOpen.length === 0 && openTasks.length === 0} title="Bàn giao đúng phạm vi" sub={openTasks.length ? `${openTasks.length} việc còn mở` : 'Đã có tài liệu'} />
            <Check checked={msOpen.length === 0} title="Nghiệm thu milestone" sub={msOpen.length ? `Còn ${msOpen.length} mốc` : 'Đủ'} />
            <Check checked={!!p.finance_confirmed} title="Đối soát ngân sách" sub={p.finance_confirmed ? 'Tài chính đã xác nhận' : 'Chưa xác nhận'} />
            <Check checked={T('project_reviews').some((r) => r.project_id === p.id)} title="Nhật ký bài học" sub={T('project_reviews').some((r) => r.project_id === p.id) ? 'Đã ghi' : 'Chưa hoàn tất'} />
            <div className="mt-3"><ActionBar entity="project" rec={p} /></div>
          </Card>
        </Col>
      </Grid>
    </div>
  )
}
