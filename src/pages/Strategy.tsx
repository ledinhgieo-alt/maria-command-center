import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, CheckSquare, Compass, Plus, Target } from 'lucide-react'
import { ApiError, audit, find, insert, persist, T, useDB, type Rec } from '../lib/db'
import { can, deptName, me, userName } from '../lib/rbac'
import { date, dt, objectiveProgress } from '../lib/format'
import { Card, Col, DeptSelect, Field, Filters, Grid, HeroBanner, InfoBanner, Kpi, KpiRow, Modal, PageHeader, Pill, SearchChip, FilterChip, run, StatusBadge, Steps, Table, Tabs, Timeline, UserSelect, ActionBar, Kv } from '../components/ui'
import { BarCell } from './Dashboard'

const HORIZON: Record<string, string> = { '1y': '1 năm', '3y': '3 năm', '10y': '10 năm' }
const goalProgress = (g: Rec) => { const objs = T('objectives').filter((o) => o.goal_id === g.id); const v = objs.map((o) => objectiveProgress(o.id).value).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : g.target !== g.baseline ? null : null }

function hasCycle(from: string, to: string) {
  const links = T('strategy_links'); const stack = [to]; const seen = new Set<string>()
  while (stack.length) { const n = stack.pop()!; if (n === from) return true; if (seen.has(n)) continue; seen.add(n); links.filter((l) => l.from_goal_id === n).forEach((l) => stack.push(l.to_goal_id)) }
  return false
}

// ---------------- UI-02-01 ----------------
export function StrategyMap() {
  useDB()
  const sv = T('strategy_versions').find((v) => v.status === 'effective')
  const pillars = T('strategic_pillars').filter((p) => p.version_id === sv?.id && !p.archived_at)
  const goals = T('strategic_goals')
  const [sel, setSel] = useState<Rec | null>(null)
  const [link, setLink] = useState({ from: '', to: '' })
  const [newGoal, setNewGoal] = useState<any>(null)
  const [dnaOpen, setDnaOpen] = useState(false)
  const [dna, setDna] = useState<any>(sv?.dna ?? {})
  const canEdit = can('strategy', 'update')
  const g3 = goals.filter((g) => g.horizon === '3y'), g10 = goals.filter((g) => g.horizon === '10y')
  const addLink = () => run(() => {
    if (!canEdit) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO biên tập bản đồ.')
    if (!link.from || !link.to || link.from === link.to) throw new ApiError(422, 'VALIDATION', 'Chọn hai mục tiêu khác nhau.')
    if (hasCycle(link.from, link.to)) throw new ApiError(422, 'CYCLE', 'Liên kết này tạo vòng phụ thuộc nhân quả — không cho phép.')
    const l = insert('strategy_links', { from_goal_id: link.from, to_goal_id: link.to, relation: 'drives' }); audit('strategy_link.create', 'strategy_links', l.id, null, l); persist()
  }, 'Đã thêm liên kết nhân quả')
  return (
    <div>
      <PageHeader ui="UI-02-01" title="Bản đồ chiến lược" subtitle="Tầm nhìn · Sứ mệnh · Trụ cột phát triển" actions={canEdit && <><button className="btn-ghost" onClick={() => setDnaOpen(true)}>Biên tập DNA</button><Link to="/strategy/goals" className="btn-primary"><Plus size={14} />Tạo mục tiêu</Link></>} />
      <HeroBanner title="Top 1 ngành sản phẩm chăm sóc tóc" sub={`Tầm nhìn dài hạn MARIA · ${sv?.title}`} value="8.500 tỷ" />
      <Card title="Bản đồ chiến lược" className="mb-4">
        <div className="mx-auto w-full max-w-[880px]">
          <div className="mx-auto w-[290px] rounded-lg bg-brand-800 px-4 py-4 text-center text-white"><div className="text-[17px] font-bold">Tầm nhìn MARIA</div><div className="mt-1 text-[11.5px] text-white/85">{sv?.dna?.mission?.slice(0, 52) ?? 'Mục tiêu phát triển bền vững'}</div></div>
          <div className="mx-auto h-4 w-px bg-ink-300" />
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {pillars.map((p) => <button key={p.id} onClick={() => setSel(goals.find((g) => g.pillar_id === p.id) ?? null)} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-4 text-center hover:border-brand-400"><div className="text-[13px] font-semibold">{p.name}</div><div className="mt-1 text-[10.5px] text-ink-500">{p.description}</div><div className="mt-2.5"><Pill tone="blue">Đang thực hiện</Pill></div></button>)}
          </div>
        </div>
        <div className="mt-6"><Steps items={[{ icon: Compass, title: 'Tầm nhìn', sub: '3–10 năm' }, { icon: Target, title: 'Mục tiêu', sub: 'Cấp công ty' }, { icon: BarChart3, title: 'OKRs', sub: 'Cấp phòng ban' }, { icon: CheckSquare, title: 'Thực thi', sub: 'Dự án / Công việc' }]} /></div>
        {canEdit && (
          <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-ink-200 pt-4">
            <Field label="Liên kết nhân quả: từ"><select className="input w-60" value={link.from} onChange={(e) => setLink({ ...link, from: e.target.value })}><option value="">—</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field>
            <Field label="thúc đẩy →"><select className="input w-60" value={link.to} onChange={(e) => setLink({ ...link, to: e.target.value })}><option value="">—</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field>
            <button className="btn-ghost" onClick={addLink}>Thêm liên kết</button>
            <span className="text-[11px] text-ink-500">Chặn liên kết tạo vòng (thử G1 → G3).</span>
          </div>
        )}
      </Card>
      <Grid cols="1-1">
        <Card title="Mốc 3 năm"><div className="grid grid-cols-2 gap-3"><Kv label="Ngành tóc">{g3[0] ? `Top 5 · ${g3[0].target.toLocaleString('vi-VN')} tỷ` : '—'}</Kv><Kv label="E-commerce">{g3.find((g) => g.code === 'G3') ? `Top 2 · ${g3.find((g) => g.code === 'G3')!.target.toLocaleString('vi-VN')} tỷ` : '—'}</Kv></div><div className="mt-3"><InfoBanner>Mục tiêu chiến lược, không phải doanh số thực tế.</InfoBanner></div></Card>
        <Card title="Mốc 10 năm"><div className="grid grid-cols-2 gap-3"><Kv label="Ngành tóc">{g10[0] ? `Top 1 · ${g10[0].target.toLocaleString('vi-VN')} tỷ` : '—'}</Kv><Kv label="E-commerce">Top 1 · 5.400 tỷ</Kv></div><div className="mt-3"><InfoBanner>Kỳ gốc và kế hoạch triển khai cần xác nhận.</InfoBanner></div></Card>
      </Grid>
      {sel && <Card className="mt-4" title={`${sel.code} — ${sel.title}`} actions={<button className="btn-ghost h-8" onClick={() => setSel(null)}>Đóng</button>}><div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Kv label="Kỳ">{HORIZON[sel.horizon]}</Kv><Kv label="Baseline → Target">{sel.baseline} → {sel.target} {sel.unit}</Kv><Kv label="Owner">{userName(sel.owner_id)}</Kv><Kv label="Nguồn">{sel.source}</Kv></div></Card>}
      <Modal open={dnaOpen} onClose={() => setDnaOpen(false)} title="Biên tập DNA — tạo phiên bản nháp" footer={<><button className="btn-ghost" onClick={() => setDnaOpen(false)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!canEdit) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền.')
        const d = insert('strategy_versions', { version_no: Math.max(...T('strategy_versions').map((v) => v.version_no)) + 1, title: `Chiến lược MARIA — bản nháp DNA`, status: 'draft', dna, reason: 'Cập nhật DNA', cloned_from: sv?.id }); audit('strategy_version.create', 'strategy_versions', d.id, null, d); persist(); setDnaOpen(false)
      }, 'Đã tạo phiên bản nháp — bản hiệu lực giữ nguyên')}>Lưu nháp</button></>}>
        <div className="space-y-3">
          <Field label="Sứ mệnh"><textarea className="input" value={dna.mission} onChange={(e) => setDna({ ...dna, mission: e.target.value })} /></Field>
          <Field label="Tầm nhìn"><textarea className="input" value={dna.vision} onChange={(e) => setDna({ ...dna, vision: e.target.value })} /></Field>
          <Field label="Giá trị (mỗi dòng một giá trị)"><textarea className="input" value={(dna.values ?? []).join('\n')} onChange={(e) => setDna({ ...dna, values: e.target.value.split('\n') })} /></Field>
        </div>
      </Modal>
    </div>
  )
}

// ---------------- UI-02-02 ----------------
export function StrategyGoals() {
  useDB()
  const [q, setQ] = useState('')
  const [tab, setTab] = useState('goals')
  const [g, setG] = useState<any>({ horizon: '1y', unit: '%', baseline: '', target: '100', title: '', pillar_id: T('strategic_pillars')[0]?.id })
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [ini, setIni] = useState<any>(null)
  const goals = T('strategic_goals').filter((x) => !q || `${x.code} ${x.title}`.toLowerCase().includes(q.toLowerCase()))
  const allGoals = T('strategic_goals')
  const orphan = allGoals.filter((x) => !T('objectives').some((o) => o.goal_id === x.id) && !T('projects').some((p) => p.goal_id === x.id) && !T('strategy_links').some((l) => l.from_goal_id === x.id || l.to_goal_id === x.id))
  const canEdit = can('strategy', 'create')
  const save = (submit: boolean) => run(() => {
    if (!canEdit) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    const f: Record<string, string> = {}
    if (!g.title) f.title = 'Bắt buộc'; if (!g.owner_id) f.owner = 'Bắt buộc'; if (g.target === '') f.target = 'Bắt buộc'
    setErrs(f); if (Object.keys(f).length) throw new ApiError(422, 'VALIDATION', 'Bổ sung các trường bắt buộc trước khi gửi.', f)
    const r = insert('strategic_goals', { ...g, baseline: Number(g.baseline || 0), target: Number(g.target), code: 'G' + (allGoals.length + 1), status: submit ? 'pending' : 'planned' }); audit('strategic_goal.create', 'strategic_goals', r.id, null, r); persist()
    setG({ horizon: '1y', unit: '%', baseline: '', target: '100', title: '', pillar_id: T('strategic_pillars')[0]?.id })
  }, submit ? 'Đã gửi duyệt mục tiêu' : 'Đã lưu nháp')
  return (
    <div>
      <PageHeader ui="UI-02-02" title="Danh mục mục tiêu và sáng kiến" subtitle="Danh mục mục tiêu chiến lược và sáng kiến" actions={canEdit && <button className="btn-primary" onClick={() => setIni({})}><Plus size={14} />Tạo sáng kiến</button>} />
      <KpiRow>
        <Kpi label="Mục tiêu chiến lược" value={allGoals.length} sub={`${T('strategic_pillars').length} trụ cột`} />
        <Kpi label="Sáng kiến" value={T('initiatives').length} sub={`${T('initiatives').filter((i) => i.status === 'approved').length} đang thực hiện`} />
        <Kpi label="Dự án liên kết" value={T('projects').filter((p) => p.goal_id).length} sub={`${T('projects').filter((p) => p.goal_id && p.health !== 'green').length} cần lưu ý`} />
        <Kpi label="Mốc trong quý" value={T('strategy_milestones').length} sub={`${T('strategy_milestones').filter((m) => m.status === 'achieved').length} đã xác nhận`} />
      </KpiRow>
      {orphan.length > 0 && <InfoBanner tone="warn">Mục tiêu mồ côi (CC02.05): {orphan.map((o) => o.code).join(', ')} chưa liên kết OKR/dự án/nhân quả.</InfoBanner>}
      <Grid>
        <Card title="Danh mục mục tiêu" pad={false}>
          <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'goals', label: 'Mục tiêu' }, { key: 'ini', label: 'Sáng kiến' }, { key: 'prj', label: 'Dự án chiến lược' }, { key: 'ms', label: 'Mốc phát triển' }]} />
            {tab === 'goals' && <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm mục tiêu" /><FilterChip>Tất cả trụ cột</FilterChip><FilterChip>2026–2027</FilterChip></Filters>}</div>
          {tab === 'goals' && <Table rows={goals} cols={[{ key: 'title', label: 'Mục tiêu', render: (r) => `${r.code} · ${r.title}` }, { key: 'p', label: 'Trụ cột', render: (r) => find('strategic_pillars', r.pillar_id)?.name?.split(' ')[0] ?? '—' }, { key: 'o', label: 'Chủ sở hữu', render: (r) => deptName(r.department_id) }, { key: 'pr', label: 'Tiến độ', render: (r) => <BarCell v={goalProgress(r)} /> }]} />}
          {tab === 'ini' && <Table rows={T('initiatives')} cols={[{ key: 'title', label: 'Sáng kiến' }, { key: 'g', label: 'Mục tiêu', render: (r) => find('strategic_goals', r.goal_id)?.code }, { key: 'benefit', label: 'Lợi ích' }, { key: 'status', label: 'Trạng thái', render: (r) => <StatusBadge s={r.status} /> }, { key: 'a', label: '', render: (r) => <ActionBar entity="initiative" rec={r} /> }]} />}
          {tab === 'prj' && <Table rows={T('projects').filter((p) => p.goal_id)} cols={[{ key: 'name', label: 'Dự án', render: (r) => <Link className="hover:underline" to={`/projects/${r.id}`}>{r.code} · {r.name}</Link> }, { key: 'g', label: 'Mục tiêu', render: (r) => find('strategic_goals', r.goal_id)?.code }, { key: 'c', label: 'Chi phí', render: (r) => `${(r.budget_actual / 1e9).toFixed(2)} / ${(r.budget_baseline / 1e9).toFixed(2)} tỷ` }, { key: 'status', label: 'Trạng thái', render: (r) => <StatusBadge s={r.status} /> }]} />}
          {tab === 'ms' && <Table rows={T('strategy_milestones')} cols={[{ key: 'title', label: 'Mốc' }, { key: 'due', label: 'Ngày', render: (r) => date(r.due_at) }, { key: 'criteria', label: 'Tiêu chí' }, { key: 'status', label: 'Trạng thái', render: (r) => <StatusBadge s={r.status} /> }, { key: 'a', label: '', render: (r) => r.status !== 'achieved' && canEdit && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { const ev = prompt('Bằng chứng hoàn thành (bắt buộc):'); if (!ev) throw new ApiError(422, 'EVIDENCE_REQUIRED', 'Cần evidence để xác nhận mốc.'); r.evidence = ev; r.status = 'achieved'; r.version++; audit('milestone.achieve', 'strategy_milestones', r.id, null, { status: 'achieved' }); persist() }, 'Đã xác nhận mốc')}>Xác nhận đạt</button> }]} />}
        </Card>
        <Card title="Tạo mục tiêu chiến lược">
          <div className="space-y-3">
            <Field label="Tên mục tiêu *" error={errs.title}><input className="input" value={g.title} placeholder="Tăng năng lực quản trị" onChange={(e) => setG({ ...g, title: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Trụ cột"><select className="input" value={g.pillar_id} onChange={(e) => setG({ ...g, pillar_id: e.target.value })}>{T('strategic_pillars').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
              <Field label="Người phụ trách" error={errs.owner}><UserSelect value={g.owner_id} onChange={(v) => setG({ ...g, owner_id: v, department_id: find('users', v)?.department_id })} /></Field>
              <Field label="Kỳ"><select className="input" value={g.horizon} onChange={(e) => setG({ ...g, horizon: e.target.value })}><option value="1y">1 năm</option><option value="3y">3 năm</option><option value="10y">10 năm</option></select></Field>
              <Field label="Mục tiêu" error={errs.target}><input className="input" value={g.target} onChange={(e) => setG({ ...g, target: e.target.value })} /></Field>
            </div>
            <Field label="Mô tả kết quả"><textarea className="input" value={g.source ?? ''} placeholder="Chuẩn hóa và số hóa quy trình trọng yếu." onChange={(e) => setG({ ...g, source: e.target.value })} /></Field>
            <div className="flex gap-2"><button className="btn-ghost" onClick={() => save(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => save(true)}>Gửi duyệt</button></div>
          </div>
        </Card>
      </Grid>
      <Modal open={!!ini} onClose={() => setIni(null)} title="Tạo sáng kiến chiến lược" footer={<><button className="btn-ghost" onClick={() => setIni(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!ini.title || !ini.goal_id) throw new ApiError(422, 'VALIDATION', 'Cần tên sáng kiến và mục tiêu.'); insert('initiatives', { ...ini, budget: Number(ini.budget || 0), status: 'proposed', owner_id: ini.owner_id ?? me().id }); persist(); setIni(null) }, 'Đã gửi đề xuất sáng kiến')}>Gửi đề xuất</button></>}>
        {ini && <div className="space-y-3"><Field label="Tên sáng kiến *"><input className="input" value={ini.title ?? ''} onChange={(e) => setIni({ ...ini, title: e.target.value })} /></Field><Field label="Mục tiêu *"><select className="input" value={ini.goal_id ?? ''} onChange={(e) => setIni({ ...ini, goal_id: e.target.value })}><option value="">Chưa chọn</option>{allGoals.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}</select></Field><div className="grid grid-cols-2 gap-3"><Field label="Lợi ích"><input className="input" value={ini.benefit ?? ''} onChange={(e) => setIni({ ...ini, benefit: e.target.value })} /></Field><Field label="Rủi ro"><input className="input" value={ini.risk ?? ''} onChange={(e) => setIni({ ...ini, risk: e.target.value })} /></Field><Field label="Nguồn lực"><input className="input" value={ini.resources ?? ''} onChange={(e) => setIni({ ...ini, resources: e.target.value })} /></Field><Field label="Ngân sách (VND)"><input className="input" type="number" value={ini.budget ?? ''} onChange={(e) => setIni({ ...ini, budget: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-02-03 ----------------
export function StrategyReviews() {
  useDB()
  const versions = [...T('strategy_versions')].sort((a, b) => b.version_no - a.version_no)
  const eff = versions.find((v) => v.status === 'effective')
  const draft = versions.find((v) => v.status === 'draft' || v.status === 'submitted')
  const [tab, setTab] = useState('cmp')
  const [rv, setRv] = useState({ summary: 'Ưu tiên MARIA OS và chuẩn hóa quản trị liên phòng.', actions: 'Chốt lộ trình 90 ngày với COO.' })
  const canEdit = can('strategy', 'create')
  const clone = () => run(() => {
    if (!canEdit) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    const n = insert('strategy_versions', { version_no: versions[0].version_no + 1, title: `Chiến lược MARIA v${versions[0].version_no + 1}.0`, status: 'draft', dna: { ...eff?.dna }, reason: 'Điều chỉnh theo review', cloned_from: eff?.id }); audit('strategy_version.clone', 'strategy_versions', n.id, null, n); persist()
  }, 'Đã tạo phiên bản nháp mới')
  const rows: [string, string, string][] = eff ? [
    ['Trụ cột quản trị', 'Chuẩn hóa quy trình', draft ? 'Chuẩn hóa + AI điều hành' : '—'],
    ['Sứ mệnh', eff.dna?.mission ?? '—', draft?.dna?.mission === eff.dna?.mission ? 'Giữ nguyên' : draft?.dna?.mission ?? '—'],
    ['Tầm nhìn', eff.dna?.vision?.slice(0, 40) + '…', draft?.dna?.vision === eff.dna?.vision ? 'Giữ nguyên' : (draft?.dna?.vision?.slice(0, 40) ?? '—')],
    ['Người phụ trách', 'COO', 'COO'],
    ['Ngày hiệu lực', date(eff.effective_from), draft ? 'Chờ phê duyệt' : '—'],
  ] : []
  return (
    <div>
      <PageHeader ui="UI-02-03" title="Phiên bản và review chiến lược" subtitle="Review chiến lược và lịch sử phiên bản" actions={canEdit && <button className="btn-primary" onClick={clone}><Plus size={14} />Tạo phiên bản</button>} />
      <Grid>
        <Col>
          <Card title="So sánh phiên bản" pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'cmp', label: 'So sánh' }, { key: 'hist', label: 'Lịch sử' }, { key: 'rv', label: 'Biên bản review' }]} /></div>
            {tab === 'cmp' && <><Table footer={false} rows={rows.map(([a, b, c]) => ({ id: a, a, b, c }))} cols={[{ key: 'a', label: 'Nội dung' }, { key: 'b', label: `v${eff?.version_no ?? 1}.0 · Hiệu lực` }, { key: 'c', label: draft ? `v${draft.version_no}.0 · Nháp` : 'Chưa có bản nháp' }]} /><div className="px-[18px] pb-[18px]"><InfoBanner>Bản đã ban hành được giữ nguyên; phiên bản mới chỉ có hiệu lực sau khi phê duyệt.</InfoBanner></div></>}
            {tab === 'hist' && <Table rows={versions} cols={[{ key: 'v', label: 'Phiên bản', render: (v) => `v${v.version_no}.0` }, { key: 'title', label: 'Tên' }, { key: 'eff', label: 'Hiệu lực', render: (v) => date(v.effective_from) }, { key: 'status', label: 'Trạng thái', render: (v) => <StatusBadge s={v.status} /> }]} />}
            {tab === 'rv' && <Table rows={T('strategy_reviews')} cols={[{ key: 'period', label: 'Kỳ' }, { key: 'summary', label: 'Actual' }, { key: 'causes', label: 'Nguyên nhân' }, { key: 'decision', label: 'Quyết định', render: (r) => (r.decision === 'keep' ? 'Giữ' : 'Điều chỉnh') }]} />}
          </Card>
          <Card title="Biên bản review">
            <div className="space-y-3">
              <Field label="Nhận định"><textarea className="input" value={rv.summary} onChange={(e) => setRv({ ...rv, summary: e.target.value })} /></Field>
              <Field label="Hành động tiếp theo"><textarea className="input" value={rv.actions} onChange={(e) => setRv({ ...rv, actions: e.target.value })} /></Field>
              {canEdit && <button className="btn-ghost" onClick={() => run(() => { if (!rv.summary) throw new ApiError(422, 'VALIDATION', 'Cần nhận định.'); insert('strategy_reviews', { period: `Q${Math.ceil((new Date().getMonth() + 1) / 3)}-${new Date().getFullYear()}`, held_at: new Date().toISOString(), summary: rv.summary, actions: rv.actions, decision: 'change', causes: '—', reviewer_id: me().id }); persist() }, 'Đã lưu biên bản review')}>Lưu biên bản</button>}
            </div>
          </Card>
        </Col>
        <Card title="Lịch sử và phê duyệt">
          <Timeline items={versions.map((v) => ({ title: `v${v.version_no}.0 · ${v.status === 'effective' ? 'Đã ban hành' : v.status === 'superseded' ? 'Hết hiệu lực' : v.status === 'submitted' ? 'Chờ CEO duyệt' : 'Bản nháp'}`, sub: `${date(v.effective_from ?? v.created_at).slice(0, 5)} · ${v.reason ?? ''}`, done: v.status !== 'draft' }))} />
          {draft && <div className="mt-4"><ActionBar entity="strategy_version" rec={draft} /></div>}
        </Card>
      </Grid>
    </div>
  )
}
