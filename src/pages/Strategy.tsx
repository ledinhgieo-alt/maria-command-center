import { useState } from 'react'
import { Link } from 'react-router-dom'
import { audit, find, insert, persist, T, useDB, type Rec } from '../lib/db'
import { can, check, deptName, userName } from '../lib/rbac'
import { date, dt } from '../lib/format'
import { ActionBar, Card, DeptSelect, Empty, Field, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'
import { ApiError } from '../lib/db'

const HORIZON: Record<string, string> = { '1y': '1 năm', '3y': '3 năm', '10y': '10 năm' }

function hasCycle(from: string, to: string) {
  // thêm cạnh from→to tạo vòng nếu từ "to" đi tới được "from"
  const links = T('strategy_links')
  const stack = [to]
  const seen = new Set<string>()
  while (stack.length) {
    const n = stack.pop()!
    if (n === from) return true
    if (seen.has(n)) continue
    seen.add(n)
    links.filter((l) => l.from_goal_id === n).forEach((l) => stack.push(l.to_goal_id))
  }
  return false
}

// ---------------- UI-02-01 ----------------
export function StrategyMap() {
  useDB()
  const sv = T('strategy_versions').find((v) => v.status === 'effective')
  const pillars = T('strategic_pillars').filter((p) => p.version_id === sv?.id && !p.archived_at)
  const goals = T('strategic_goals')
  const links = T('strategy_links')
  const [sel, setSel] = useState<Rec | null>(null)
  const [link, setLink] = useState({ from: '', to: '' })
  const [dnaOpen, setDnaOpen] = useState(false)
  const [dna, setDna] = useState<any>(sv?.dna ?? {})
  const canEdit = can('strategy', 'update')
  const addLink = () => run(() => {
    if (!can('strategy', 'update')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO biên tập bản đồ.')
    if (!link.from || !link.to || link.from === link.to) throw new ApiError(422, 'VALIDATION', 'Chọn hai mục tiêu khác nhau.')
    if (hasCycle(link.from, link.to)) throw new ApiError(422, 'CYCLE', 'Liên kết này tạo vòng phụ thuộc nhân quả — không cho phép.')
    const l = insert('strategy_links', { from_goal_id: link.from, to_goal_id: link.to, relation: 'drives' })
    audit('strategy_link.create', 'strategy_links', l.id, null, l)
    persist()
  }, 'Đã thêm liên kết nhân quả.')
  const saveDnaDraft = () => run(() => {
    if (!can('strategy', 'update')) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền.')
    const draft = insert('strategy_versions', { version_no: Math.max(...T('strategy_versions').map((v) => v.version_no)) + 1, title: `Chiến lược MARIA — bản nháp DNA ${new Date().toLocaleDateString('vi-VN')}`, status: 'draft', dna, reason: 'Cập nhật DNA', cloned_from: sv?.id })
    audit('strategy_version.create', 'strategy_versions', draft.id, null, draft)
    persist(); setDnaOpen(false)
  }, 'Đã tạo phiên bản nháp — trình CEO duyệt ở tab Phiên bản & review. Bản hiệu lực không bị sửa.')
  const removeArchive = (p: Rec) => run(() => {
    const open = goals.filter((g) => g.pillar_id === p.id && !['achieved', 'closed'].includes(g.status))
    if (open.length) throw new ApiError(422, 'HAS_OPEN_LINKS', `Không archive được: còn ${open.length} mục tiêu đang mở liên kết.`)
    p.archived_at = new Date().toISOString(); persist()
  }, 'Đã lưu trữ trụ cột.')
  return (
    <div>
      <PageHeader ui="UI-02-01" title="Bản đồ chiến lược" subtitle={`Phiên bản hiệu lực: ${sv?.title} · từ ${date(sv?.effective_from)} · duyệt bởi ${userName(sv?.approved_by)}`} actions={canEdit && <button className="btn-ghost" onClick={() => setDnaOpen(true)}>Biên tập DNA (tạo bản nháp)</button>} />
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Sứ mệnh (CC02.01)"><p className="text-sm">{sv?.dna?.mission}</p></Card>
        <Card title="Tầm nhìn"><p className="text-sm">{sv?.dna?.vision}</p><p className="mt-1 text-[11px] text-ink-400">Là mục tiêu trong DNA, không phải doanh thu thực tế.</p></Card>
        <Card title="Giá trị cốt lõi"><ul className="list-disc pl-4 text-sm">{sv?.dna?.values?.map((v: string) => <li key={v}>{v}</li>)}</ul></Card>
      </div>
      <Card title="Trụ cột & mục tiêu — click node để mở chi tiết (CC02.03, CC02.04)">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {pillars.map((p) => (
            <div key={p.id} className="rounded-xl border border-brand-200 bg-brand-50/40 p-3">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div><div className="font-mono text-[11px] text-brand-700">{p.code}</div><div className="text-sm font-semibold">{p.name}</div><div className="text-[11px] text-ink-500">Bảo trợ: {userName(p.owner_id)}</div></div>
                {canEdit && <button className="text-[11px] text-ink-400 hover:text-red-600" onClick={() => removeArchive(p)}>Archive</button>}
              </div>
              <div className="space-y-2">
                {goals.filter((g) => g.pillar_id === p.id).map((g) => (
                  <button key={g.id} onClick={() => setSel(g)} className={`block w-full rounded-lg border bg-white p-2 text-left text-xs hover:border-brand-400 ${sel?.id === g.id ? 'border-brand-500 ring-2 ring-brand-100' : 'border-ink-200'}`}>
                    <div className="flex items-center justify-between gap-1"><b>{g.code}</b><StatusBadge s={g.status} /></div>
                    <div className="mt-0.5">{g.title}</div>
                    <div className="mt-1 text-ink-400">{HORIZON[g.horizon]} · {deptName(g.department_id)}</div>
                    {links.filter((l) => l.from_goal_id === g.id).map((l) => <div key={l.id} className="mt-0.5 text-[10px] text-brand-700">→ thúc đẩy {find('strategic_goals', l.to_goal_id)?.code}</div>)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        {canEdit && (
          <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-ink-100 pt-3">
            <Field label="Liên kết nhân quả: từ"><select className="input" value={link.from} onChange={(e) => setLink({ ...link, from: e.target.value })}><option value="">—</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field>
            <Field label="thúc đẩy →"><select className="input" value={link.to} onChange={(e) => setLink({ ...link, to: e.target.value })}><option value="">—</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.code} {g.title}</option>)}</select></Field>
            <button className="btn-primary" onClick={addLink}>Thêm liên kết</button>
            <span className="text-[11px] text-ink-400">Hệ thống chặn liên kết tạo vòng (thử G1 → G3).</span>
          </div>
        )}
      </Card>
      {sel && (
        <Card className="mt-4" title={`${sel.code} — ${sel.title}`} actions={<button className="btn-ghost" onClick={() => setSel(null)}>Đóng</button>}>
          <KV items={[['Kỳ', HORIZON[sel.horizon]], ['Baseline → Target', `${sel.baseline} → ${sel.target} ${sel.unit}`], ['Owner', userName(sel.owner_id)], ['Đơn vị', deptName(sel.department_id)], ['Nguồn', sel.source], ['Mốc kết thúc', date(sel.period_end)],
            ['OKR liên kết', T('objectives').filter((o) => o.goal_id === sel.id).map((o) => <Link key={o.id} className="link mr-2" to={`/okrs/objectives/${o.id}`}>{o.code}</Link>)],
            ['Dự án', T('projects').filter((p) => p.goal_id === sel.id).map((p) => <Link key={p.id} className="link mr-2" to={`/projects/${p.id}`}>{p.code}</Link>)]]} />
        </Card>
      )}
      <Modal open={dnaOpen} onClose={() => setDnaOpen(false)} title="Biên tập DNA — tạo phiên bản nháp" footer={<><button className="btn-ghost" onClick={() => setDnaOpen(false)}>Huỷ</button><button className="btn-primary" onClick={saveDnaDraft}>Lưu nháp</button></>}>
        <div className="space-y-3">
          <Field label="Sứ mệnh"><textarea className="input" value={dna.mission} onChange={(e) => setDna({ ...dna, mission: e.target.value })} /></Field>
          <Field label="Tầm nhìn"><textarea className="input" value={dna.vision} onChange={(e) => setDna({ ...dna, vision: e.target.value })} /></Field>
          <Field label="Giá trị (mỗi dòng một giá trị)"><textarea className="input min-h-24" value={(dna.values ?? []).join('\n')} onChange={(e) => setDna({ ...dna, values: e.target.value.split('\n') })} /></Field>
          <InfoBanner>Chiến lược đã phê duyệt là bất biến — thay đổi tạo phiên bản mới có lý do, người duyệt và hiệu lực.</InfoBanner>
        </div>
      </Modal>
    </div>
  )
}

// ---------------- UI-02-02 ----------------
export function StrategyGoals() {
  useDB()
  const [tab, setTab] = useState('goals')
  const [open, setOpen] = useState(false)
  const [g, setG] = useState<any>({ horizon: '1y', unit: '', baseline: '', target: '' })
  const [ini, setIni] = useState<any>(null)
  const goals = T('strategic_goals')
  const orphan = goals.filter((x) => !x.department_id || !x.owner_id || (!T('objectives').some((o) => o.goal_id === x.id) && !T('projects').some((p) => p.goal_id === x.id) && !T('strategy_links').some((l) => l.from_goal_id === x.id || l.to_goal_id === x.id)))
  const createGoal = () => run(() => {
    if (!can('strategy', 'create')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    const f: Record<string, string> = {}
    if (!g.title) f.title = 'Bắt buộc'; if (!g.owner_id) f.owner = 'Bắt buộc'; if (g.baseline === '' || g.target === '') f.target = 'Cần baseline và target'; if (!g.unit) f.unit = 'Bắt buộc'
    if (Object.keys(f).length) throw new ApiError(422, 'VALIDATION', 'Thiếu trường bắt buộc: ' + Object.keys(f).join(', '), f)
    const r = insert('strategic_goals', { ...g, baseline: Number(g.baseline), target: Number(g.target), code: 'G' + (goals.length + 1), status: 'on_track', pillar_id: g.pillar_id || T('strategic_pillars')[0].id })
    audit('strategic_goal.create', 'strategic_goals', r.id, null, r); persist(); setOpen(false)
  }, 'Đã tạo mục tiêu.')
  const saveIni = () => run(() => {
    if (!ini.title || !ini.goal_id) throw new ApiError(422, 'VALIDATION', 'Cần tên sáng kiến và mục tiêu.')
    insert('initiatives', { ...ini, budget: Number(ini.budget || 0), status: 'proposed' }); persist(); setIni(null)
  }, 'Đã gửi đề xuất sáng kiến — cần phê duyệt trước khi chuyển thành dự án.')
  return (
    <div>
      <PageHeader ui="UI-02-02" title="Danh mục mục tiêu và sáng kiến" subtitle="Mục tiêu 1–3–10 năm, phân rã xuống phòng ban, sáng kiến, dự án chiến lược và mốc phát triển." actions={can('strategy', 'create') && <><button className="btn-ghost" onClick={() => setIni({})}>Đề xuất sáng kiến</button><button className="btn-primary" onClick={() => setOpen(true)}>Thêm mục tiêu</button></>} />
      {orphan.length > 0 && <InfoBanner tone="warn">Kiểm tra mục tiêu mồ côi (CC02.05): {orphan.map((o) => o.code).join(', ')} chưa liên kết OKR/dự án/nhân quả.</InfoBanner>}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'goals', label: 'Mục tiêu' }, { key: 'ini', label: 'Sáng kiến' }, { key: 'prj', label: 'Dự án chiến lược' }, { key: 'ms', label: 'Mốc phát triển' }]} />
      {tab === 'goals' && <Card pad={false}><Table rows={goals} cols={[
        { key: 'code', label: 'Mã' }, { key: 'title', label: 'Mục tiêu' }, { key: 'horizon', label: 'Kỳ', render: (r) => HORIZON[r.horizon] },
        { key: 'bt', label: 'Baseline → Target', render: (r) => `${r.baseline} → ${r.target} ${r.unit}` },
        { key: 'dep', label: 'Đơn vị / owner', render: (r) => <>{deptName(r.department_id)}<div className="text-xs text-ink-400">{userName(r.owner_id)}</div></> },
        { key: 'okr', label: 'OKR', render: (r) => T('objectives').filter((o) => o.goal_id === r.id).map((o) => <Link key={o.id} to={`/okrs/objectives/${o.id}`} className="link mr-1">{o.code}</Link>) },
        { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> },
      ]} /></Card>}
      {tab === 'ini' && <Card pad={false}><Table rows={T('initiatives')} cols={[
        { key: 'title', label: 'Sáng kiến' }, { key: 'goal', label: 'Mục tiêu', render: (r) => find('strategic_goals', r.goal_id)?.code },
        { key: 'benefit', label: 'Lợi ích' }, { key: 'risk', label: 'Rủi ro' }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> },
        { key: 'act', label: 'Thao tác', render: (r) => <div className="min-w-48"><ActionBar entity="initiative" rec={r} />{r.project_id && <Link className="link text-xs" to={`/projects/${r.project_id}`}>Mở dự án</Link>}</div> },
      ]} /></Card>}
      {tab === 'prj' && <Card pad={false}><Table rows={T('projects').filter((p) => p.goal_id)} cols={[
        { key: 'code', label: 'Mã', render: (r) => <Link className="link" to={`/projects/${r.id}`}>{r.code}</Link> }, { key: 'name', label: 'Dự án' },
        { key: 'goal', label: 'Mục tiêu', render: (r) => find('strategic_goals', r.goal_id)?.code },
        { key: 'cost', label: 'Chi phí (thực/ngân sách)', render: (r) => `${(r.budget_actual / 1e9).toFixed(2)} / ${(r.budget_baseline / 1e9).toFixed(2)} tỷ` },
        { key: 'health', label: 'Sức khoẻ', render: (r) => <span className={`inline-block h-3 w-3 rounded-full ${r.health === 'red' ? 'bg-red-500' : r.health === 'amber' ? 'bg-amber-400' : 'bg-emerald-500'}`} /> },
        { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> },
      ]} /></Card>}
      {tab === 'ms' && <Card pad={false}><Table rows={T('strategy_milestones')} cols={[
        { key: 'title', label: 'Mốc' }, { key: 'goal', label: 'Mục tiêu', render: (r) => find('strategic_goals', r.goal_id)?.code }, { key: 'due_at', label: 'Ngày', render: (r) => date(r.due_at) },
        { key: 'criteria', label: 'Tiêu chí' }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> },
        { key: 'act', label: '', render: (r) => r.status !== 'achieved' && can('strategy', 'update') && <button className="btn-ghost text-xs" onClick={() => run(() => { const ev = prompt('Nhập bằng chứng hoàn thành (bắt buộc):'); if (!ev) throw new ApiError(422, 'EVIDENCE_REQUIRED', 'Cần evidence để xác nhận mốc.'); r.evidence = ev; r.status = 'achieved'; r.version++; audit('milestone.achieve', 'strategy_milestones', r.id, null, { status: 'achieved' }); persist() }, 'Đã xác nhận mốc.')}>Xác nhận đạt</button> },
      ]} /></Card>}
      <Modal open={open} onClose={() => setOpen(false)} title="Thêm mục tiêu chiến lược (CC02.02)" footer={<><button className="btn-ghost" onClick={() => setOpen(false)}>Huỷ</button><button className="btn-primary" onClick={createGoal}>Lưu</button></>}>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Field label="Tên mục tiêu *"><input className="input" value={g.title ?? ''} onChange={(e) => setG({ ...g, title: e.target.value })} /></Field></div>
          <Field label="Kỳ"><select className="input" value={g.horizon} onChange={(e) => setG({ ...g, horizon: e.target.value })}><option value="1y">1 năm</option><option value="3y">3 năm</option><option value="10y">10 năm</option></select></Field>
          <Field label="Trụ cột"><select className="input" value={g.pillar_id ?? ''} onChange={(e) => setG({ ...g, pillar_id: e.target.value })}>{T('strategic_pillars').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Baseline *"><input className="input" type="number" value={g.baseline} onChange={(e) => setG({ ...g, baseline: e.target.value })} /></Field>
          <Field label="Target *"><input className="input" type="number" value={g.target} onChange={(e) => setG({ ...g, target: e.target.value })} /></Field>
          <Field label="Đơn vị *"><input className="input" value={g.unit} onChange={(e) => setG({ ...g, unit: e.target.value })} /></Field>
          <Field label="Nguồn số liệu"><input className="input" value={g.source ?? ''} onChange={(e) => setG({ ...g, source: e.target.value })} /></Field>
          <Field label="Đơn vị phụ trách"><DeptSelect value={g.department_id} onChange={(v) => setG({ ...g, department_id: v })} /></Field>
          <Field label="Owner *"><UserSelect value={g.owner_id} onChange={(v) => setG({ ...g, owner_id: v })} /></Field>
        </div>
      </Modal>
      <Modal open={!!ini} onClose={() => setIni(null)} title="Đề xuất sáng kiến chiến lược (CC02.06)" footer={<><button className="btn-ghost" onClick={() => setIni(null)}>Huỷ</button><button className="btn-primary" onClick={saveIni}>Gửi đề xuất</button></>}>
        {ini && <div className="space-y-3">
          <Field label="Tên sáng kiến"><input className="input" value={ini.title ?? ''} onChange={(e) => setIni({ ...ini, title: e.target.value })} /></Field>
          <Field label="Mục tiêu"><select className="input" value={ini.goal_id ?? ''} onChange={(e) => setIni({ ...ini, goal_id: e.target.value })}><option value="">—</option>{goals.map((x) => <option key={x.id} value={x.id}>{x.code} {x.title}</option>)}</select></Field>
          <Field label="Lợi ích"><input className="input" value={ini.benefit ?? ''} onChange={(e) => setIni({ ...ini, benefit: e.target.value })} /></Field>
          <Field label="Nguồn lực"><input className="input" value={ini.resources ?? ''} onChange={(e) => setIni({ ...ini, resources: e.target.value })} /></Field>
          <Field label="Rủi ro"><input className="input" value={ini.risk ?? ''} onChange={(e) => setIni({ ...ini, risk: e.target.value })} /></Field>
          <Field label="Ngân sách dự kiến (VND)"><input className="input" type="number" value={ini.budget ?? ''} onChange={(e) => setIni({ ...ini, budget: e.target.value })} /></Field>
          <Field label="Owner"><UserSelect value={ini.owner_id} onChange={(v) => setIni({ ...ini, owner_id: v })} /></Field>
        </div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-02-03 ----------------
export function StrategyReviews() {
  useDB()
  const versions = [...T('strategy_versions')].sort((a, b) => b.version_no - a.version_no)
  const [a, setA] = useState(versions.find((v) => v.status === 'effective')?.id ?? '')
  const [b, setB] = useState(versions[0]?.id ?? '')
  const [rv, setRv] = useState<any>(null)
  const va = find('strategy_versions', a), vb = find('strategy_versions', b)
  const clone = () => run(() => {
    if (!can('strategy', 'create')) throw new ApiError(403, 'FORBIDDEN', 'Chỉ CEO/COO.')
    const src = versions.find((v) => v.status === 'effective')!
    const n = insert('strategy_versions', { version_no: versions[0].version_no + 1, title: `Chiến lược MARIA 2027–2029 (bản ${String.fromCharCode(65 + versions.length)})`, status: 'draft', dna: { ...src.dna, vision: src.dna.vision }, reason: 'Điều chỉnh theo review Q4', cloned_from: src.id })
    audit('strategy_version.clone', 'strategy_versions', n.id, null, n); persist(); setB(n.id)
  }, 'Đã clone phiên bản hiệu lực thành bản nháp mới.')
  const diff = (k: string) => {
    const x = va?.dna?.[k], y = vb?.dna?.[k]
    const sx = Array.isArray(x) ? x.join('; ') : x, sy = Array.isArray(y) ? y.join('; ') : y
    return { sx, sy, changed: sx !== sy }
  }
  return (
    <div>
      <PageHeader ui="UI-02-03" title="Phiên bản và review chiến lược" subtitle="Chỉ một bản hiệu lực theo phạm vi/kỳ; bản cũ giữ lịch sử." actions={can('strategy', 'create') && <><button className="btn-ghost" onClick={() => setRv({ decision: 'keep' })}>Ghi review kỳ</button><button className="btn-primary" onClick={clone}>Clone bản hiệu lực</button></>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Các phiên bản (CC02.09)" pad={false} className="xl:col-span-1">
          <ul className="divide-y divide-ink-100">
            {versions.map((v) => (
              <li key={v.id} className="p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><b>v{v.version_no}</b><StatusBadge s={v.status} /></div>
                <div>{v.title}</div>
                <div className="text-[11px] text-ink-400">Hiệu lực: {date(v.effective_from)} · Duyệt: {userName(v.approved_by)} · Lý do: {v.reason ?? '—'}</div>
                <div className="mt-2"><ActionBar entity="strategy_version" rec={v} /></div>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="So sánh khác biệt (diff)" className="xl:col-span-2" actions={<><select className="input w-auto py-1" value={a} onChange={(e) => setA(e.target.value)}>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version_no}</option>)}</select><span>↔</span><select className="input w-auto py-1" value={b} onChange={(e) => setB(e.target.value)}>{versions.map((v) => <option key={v.id} value={v.id}>v{v.version_no}</option>)}</select></>}>
          {['mission', 'vision', 'values', 'culture'].map((k) => { const d = diff(k); return (
            <div key={k} className={`mb-2 rounded-lg border p-2 text-sm ${d.changed ? 'border-amber-300 bg-amber-50' : 'border-ink-100'}`}>
              <div className="mb-1 text-xs font-semibold uppercase text-ink-500">{k} {d.changed && '· THAY ĐỔI'}</div>
              {d.changed ? <><div className="text-red-700 line-through">{d.sx}</div><div className="text-emerald-800">{d.sy}</div></> : <div>{d.sx}</div>}
            </div>) })}
          {vb?.status === 'draft' && can('strategy', 'update') && (
            <div className="mt-3"><Field label="Chỉnh tầm nhìn bản nháp"><textarea className="input" value={vb.dna?.vision ?? ''} onChange={(e) => { vb.dna = { ...vb.dna, vision: e.target.value }; persist() }} /></Field></div>
          )}
        </Card>
        <Card title="Đánh giá chiến lược theo kỳ (CC02.10)" className="xl:col-span-3" pad={false}>
          <Table rows={T('strategy_reviews')} cols={[{ key: 'period', label: 'Kỳ' }, { key: 'held_at', label: 'Ngày', render: (r) => date(r.held_at) }, { key: 'summary', label: 'Actual' }, { key: 'causes', label: 'Nguyên nhân' }, { key: 'decision', label: 'Quyết định', render: (r) => (r.decision === 'keep' ? 'Giữ' : 'Điều chỉnh') }, { key: 'actions', label: 'Hành động' }]} />
        </Card>
      </div>
      <Modal open={!!rv} onClose={() => setRv(null)} title="Ghi nhận review chiến lược" footer={<><button className="btn-ghost" onClick={() => setRv(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!rv.period || !rv.summary) throw new ApiError(422, 'VALIDATION', 'Cần kỳ và kết quả actual.')
        const r = insert('strategy_reviews', { ...rv, held_at: new Date().toISOString(), reviewer_id: find('users', T('users')[0].id)?.id })
        if (rv.create_task && rv.actions) insert('tasks', { code: 'T-' + Math.floor(Math.random() * 9000 + 1000), title: rv.actions, department_id: T('departments')[0].id, owner_id: T('users').find((u) => u.code === 'coo')!.id, status: 'draft', priority: 'P1', due_at: new Date(Date.now() + 14 * 864e5).toISOString(), acceptance: [], source: { type: 'strategy_review', id: r.id, label: 'Review ' + rv.period }, contributors: [] })
        persist(); setRv(null)
      }, 'Đã lưu review' + (rv?.create_task ? ' và tạo việc nháp.' : '.'))}>Lưu</button></>}>
        {rv && <div className="space-y-3">
          <Field label="Kỳ"><input className="input" placeholder="Q4-2026" value={rv.period ?? ''} onChange={(e) => setRv({ ...rv, period: e.target.value })} /></Field>
          <Field label="Actual"><textarea className="input" value={rv.summary ?? ''} onChange={(e) => setRv({ ...rv, summary: e.target.value })} /></Field>
          <Field label="Nguyên nhân"><textarea className="input" value={rv.causes ?? ''} onChange={(e) => setRv({ ...rv, causes: e.target.value })} /></Field>
          <Field label="Quyết định"><select className="input" value={rv.decision} onChange={(e) => setRv({ ...rv, decision: e.target.value })}><option value="keep">Giữ</option><option value="change">Điều chỉnh</option></select></Field>
          <Field label="Hành động"><input className="input" value={rv.actions ?? ''} onChange={(e) => setRv({ ...rv, actions: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!rv.create_task} onChange={(e) => setRv({ ...rv, create_task: e.target.checked })} /> Tạo việc nháp từ hành động</label>
        </div>}
      </Modal>
    </div>
  )
}
