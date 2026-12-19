import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, dt } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast } from '../components/ui'
import { NewRequestModal } from './Departments'

// ---------------- UI-07-01 ----------------
export function PlanningCalendar() {
  useDB()
  const nav = useNavigate()
  const plans = scoped('plan', T('plans'))
  const periods = Array.from(new Set(T('plans').map((p) => p.period))).sort()
  const [period, setPeriod] = useState(periods[periods.length - 1])
  const [np, setNp] = useState<any>(null)
  const inPeriod = plans.filter((p) => p.period === period)
  const operating = T('departments').filter((d) => !['BGD', 'CDS', 'LAB', 'NS'].includes(d.code))
  const missing = operating.filter((d) => !T('plans').some((p) => p.period === period && p.department_id === d.id && ['effective', 'approved', 'submitted'].includes(p.status)))
  const brokenDeps = T('plans').filter((p) => p.period === period && p.depends_on_plan_id && !T('plans').some((u) => u.family_id === p.depends_on_plan_id && u.status === 'effective'))
  return (
    <div>
      <PageHeader ui="UI-07-01" title="Lịch kế hoạch tổng thể" subtitle="Một kế hoạch hiệu lực mỗi đơn vị/kỳ/loại. Thay đổi upstream tạo thông báo ảnh hưởng, không tự sửa downstream." actions={<><select className="input w-auto py-1" value={period} onChange={(e) => setPeriod(e.target.value)}>{periods.map((p) => <option key={p}>{p}</option>)}</select><button className="btn-primary" onClick={() => setNp({ period, plan_type: 'monthly', department_id: me().department_id, items: [] })}>Đăng ký kế hoạch</button></>} />
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Đồng bộ kế hoạch (CC07.03)">
          {missing.length ? <InfoBanner tone="warn">Thiếu kế hoạch kỳ {period}: {missing.map((m) => m.name).join(', ')}</InfoBanner> : <p className="text-sm text-emerald-700">✅ Đủ kế hoạch các đơn vị vận hành.</p>}
          {brokenDeps.length > 0 && <InfoBanner tone="danger">Phụ thuộc chưa có kế hoạch upstream hiệu lực: {brokenDeps.map((b) => b.title).join(', ')}</InfoBanner>}
        </Card>
        <Card title="Chuỗi phụ thuộc kế hoạch">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {['fam-kd-2701', 'fam-nm-2701', 'fam-mh-2701'].map((f, i) => { const p = T('plans').find((x) => x.family_id === f && x.status === 'effective'); return <span key={f} className="flex items-center gap-2">{i > 0 && <span className="text-ink-400">→</span>}<Link to={p ? `/planning/${p.id}` : '#'} className="rounded-lg border border-ink-200 px-2 py-1 hover:border-brand-400">{p?.title.replace('Kế hoạch ', '') ?? f}</Link></span> })}
          </div>
          <p className="mt-2 text-xs text-ink-400">Kinh doanh → Nhà máy → Mua hàng. Duyệt bản v2 của Kinh doanh để thấy yêu cầu đánh giá ảnh hưởng tự sinh.</p>
        </Card>
      </div>
      <Card title={`Kế hoạch kỳ ${period} (CC07.01, CC07.02)`} pad={false}>
        <Table rows={inPeriod} onRow={(p) => nav(`/planning/${p.id}`)} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Kế hoạch' }, { key: 'type', label: 'Loại', render: (p) => (p.plan_type === 'master' ? 'Tổng thể' : 'Phòng ban') }, { key: 'dept', label: 'Đơn vị', render: (p) => deptName(p.department_id) }, { key: 'v', label: 'Phiên bản', render: (p) => `v${p.version_no}` }, { key: 'target', label: 'Mục tiêu' }, { key: 'owner', label: 'Owner', render: (p) => userName(p.owner_id) }, { key: 'status', label: 'TT', render: (p) => <StatusBadge s={p.status} /> }]} />
      </Card>
      <Modal open={!!np} onClose={() => setNp(null)} title="Đăng ký kế hoạch phòng ban" footer={<><button className="btn-ghost" onClick={() => setNp(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!np.title || !np.target) throw new ApiError(422, 'VALIDATION', 'Cần tên và mục tiêu.')
        const fam = 'fam-' + crypto.randomUUID().slice(0, 8)
        const p = insert('plans', { ...np, code: 'PL-' + (find('departments', np.department_id)?.code ?? 'X') + '-' + np.period.replace('-', '').slice(2), family_id: fam, owner_id: me().id, status: 'draft', version_no: 1, items: (np.itemsText ?? '').split('\n').filter(Boolean).map((t: string) => ({ title: t, target: '' })) })
        persist(); setNp(null); nav(`/planning/${p.id}`)
      }, 'Đã tạo kế hoạch nháp.')}>Tạo</button></>}>
        {np && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên"><input className="input" value={np.title ?? ''} onChange={(e) => setNp({ ...np, title: e.target.value })} /></Field></div><Field label="Đơn vị"><DeptSelect value={np.department_id} onChange={(v) => setNp({ ...np, department_id: v })} allowEmpty={false} /></Field><Field label="Kỳ"><input className="input" value={np.period} onChange={(e) => setNp({ ...np, period: e.target.value })} /></Field><Field label="Mục tiêu / output"><input className="input" value={np.target ?? ''} onChange={(e) => setNp({ ...np, target: e.target.value })} /></Field><Field label="Phụ thuộc kế hoạch"><select className="input" value={np.depends_on_plan_id ?? ''} onChange={(e) => setNp({ ...np, depends_on_plan_id: e.target.value || null })}><option value="">—</option>{T('plans').filter((x) => x.status === 'effective').map((x) => <option key={x.id} value={x.family_id}>{x.title}</option>)}</select></Field><div className="col-span-2"><Field label="Đầu việc (mỗi dòng một mục)"><textarea className="input min-h-24" value={np.itemsText ?? ''} onChange={(e) => setNp({ ...np, itemsText: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-07-02 ----------------
export function PlanDetail() {
  useDB()
  const { id } = useParams()
  const p = find('plans', id)
  if (!p) return <Empty />
  if (!check('plan', 'read', p).ok) return <Forbidden />
  const versions = T('plans').filter((x) => x.family_id === p.family_id).sort((a, b) => b.version_no - a.version_no)
  const prev = versions.find((v) => v.version_no === p.version_no - 1) ?? versions.find((v) => v.id !== p.id)
  const downstream = T('plans').filter((x) => x.depends_on_plan_id === p.family_id)
  const upstream = T('plans').find((x) => x.family_id === p.depends_on_plan_id && x.status === 'effective')
  const impacts = T('coordination_requests').filter((c) => c.dedupe_key?.startsWith(`impact:${p.id}:`))
  const propose = () => run(() => {
    if (!check('plan', 'update', p).ok) throw new ApiError(403, 'FORBIDDEN', 'Không có quyền.')
    const reason = prompt('Lý do thay đổi (change proposal):')
    if (!reason) throw new ApiError(422, 'REASON_REQUIRED', 'Cần lý do.')
    const { id: _i, version: _v, created_at: _c, created_by: _cb, history: _h, ...rest } = p
    const n = insert('plans', { ...rest, version_no: Math.max(...versions.map((v) => v.version_no)) + 1, status: 'draft', change_reason: reason, title: p.title.replace(/ \(v\d.*\)$/, '') + ` (v${Math.max(...versions.map((v) => v.version_no)) + 1})`, items: p.items.map((i: any) => ({ ...i })) })
    persist(); location.assign(`/planning/${n.id}`)
  })
  return (
    <div>
      <PageHeader ui="UI-07-02" title={p.title} subtitle={`${deptName(p.department_id)} · kỳ ${p.period} · v${p.version_no} · owner ${userName(p.owner_id)}`} actions={<><StatusBadge s={p.status} />{p.status === 'effective' && <button className="btn-ghost" onClick={propose}>Đề xuất thay đổi (phiên bản mới)</button>}</>} />
      {p.change_reason && <InfoBanner>Lý do thay đổi: {p.change_reason}</InfoBanner>}
      <Card className="mb-4" title="Phê duyệt & hiệu lực (CC07.09)"><ActionBar entity="plan" rec={p} /></Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Đầu việc / output" className="xl:col-span-2" actions={p.status === 'draft' && check('plan', 'update', p).ok && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const t = prompt('Đầu việc:'); if (!t) return; const tg = prompt('Mục tiêu:') ?? ''; p.items.push({ title: t, target: tg }); p.version++; persist() })}>+ Đầu việc</button>}>
          <table className="w-full text-sm"><thead><tr><th className="th">Hạng mục</th><th className="th">Mục tiêu</th><th className="th">Bản trước</th></tr></thead><tbody>
            {p.items.map((it: any, i: number) => { const old = prev?.items?.find((x: any) => x.title === it.title); const changed = old && old.target !== it.target; return <tr key={i} className={changed ? 'bg-amber-50' : ''}><td className="td">{it.title}</td><td className="td font-medium">{it.target}</td><td className="td text-ink-400">{old ? old.target : <i>mới</i>}{changed && ' → thay đổi'}</td></tr> })}
          </tbody></table>
        </Card>
        <Card title="Phụ thuộc (CC07.08)">
          <KV items={[['Upstream', upstream ? <Link className="link" to={`/planning/${upstream.id}`}>{upstream.title}</Link> : '—'], ['Downstream', downstream.length ? downstream.map((x) => <Link key={x.id} className="link mr-2 block" to={`/planning/${x.id}`}>{x.title} (v{x.version_no}, {x.status})</Link>) : '—']]} />
          {impacts.length > 0 && <div className="mt-3"><div className="text-xs font-semibold text-ink-500">Yêu cầu đánh giá ảnh hưởng đã tạo:</div>{impacts.map((c) => <div key={c.id} className="mt-1 text-xs">• {c.title} → {deptName(c.receiver_department_id)} <StatusBadge s={c.status} /></div>)}<p className="mt-1 text-[11px] text-ink-400">Kế hoạch downstream KHÔNG bị sửa tự động.</p></div>}
        </Card>
        <Card title="Các phiên bản" className="xl:col-span-3" pad={false}>
          <Table rows={versions} cols={[{ key: 'v', label: 'Phiên bản', render: (v) => <Link className="link" to={`/planning/${v.id}`}>v{v.version_no}</Link> }, { key: 'title', label: 'Tên' }, { key: 'target', label: 'Mục tiêu' }, { key: 'reason', label: 'Lý do', render: (v) => v.change_reason ?? '—' }, { key: 'status', label: 'TT', render: (v) => <StatusBadge s={v.status} /> }]} />
        </Card>
        <Card title="Đánh giá thực hiện (CC07.10)" className="xl:col-span-3">
          <KV items={[['Target', p.target], ['Actual', p.actual ?? <span className="text-ink-400">Chưa chốt — chờ dữ liệu nguồn đối soát</span>], ['Nguyên nhân chênh lệch', p.cause ?? '—'], ['Hành động', p.review_action ?? '—']]} />
          {check('plan', 'update', p).ok && p.status === 'effective' && <button className="btn-ghost mt-3" onClick={() => run(() => { const a = prompt('Actual:'); if (!a) return; p.actual = a; p.cause = prompt('Nguyên nhân:') ?? ''; p.review_action = prompt('Hành động:') ?? ''; p.version++; audit('plan.review', 'plans', p.id, null, { actual: a }); persist() }, 'Đã ghi đánh giá.')}>Ghi đánh giá</button>}
        </Card>
        <Card title="Lịch sử" className="xl:col-span-3"><History rec={p} /></Card>
      </div>
    </div>
  )
}

// ---------------- UI-07-03 ----------------
export function CoordinationRequests() {
  useDB()
  const [tab, setTab] = useState('req')
  const [req, setReq] = useState<any>(null)
  const rows = scoped('plan', T('coordination_requests').map((r) => ({ ...r, department_id: r.receiver_department_id }))).map((r) => find('coordination_requests', r.id)!)
  const reqView = T('coordination_requests').filter((r) => rows.includes(r) || r.requester_department_id === me().department_id)
  const escalate = () => run(() => {
    let n = 0
    T('coordination_requests').filter((r) => !['completed', 'returned'].includes(r.status) && Date.parse(r.due_at) < Date.now()).forEach((r) => {
      const level = (r.escalation_level ?? 0) + 1
      if (level > 2) return
      const to = level === 1 ? find('departments', r.receiver_department_id)?.manager_user_id : T('users').find((u) => u.code === 'coo')?.id
      const key = `sla:${r.id}:L${level}`
      if (T('notifications').some((x) => x.dedupe_key?.startsWith(key))) return
      r.escalation_level = level; n++
      emit('coordination.sla_lapsed', 'coordination', r.id, { title: `Quá SLA (cấp ${level}): ${r.title}`, link: '/planning/requests', recipients: [to], severity: 'high', dedupe_key: key })
    })
    persist()
    toast('info', n ? `Đã chuyển cấp ${n} yêu cầu (cấp 1: trưởng đơn vị nhận, cấp 2: COO).` : 'Không có yêu cầu mới cần chuyển cấp (đã dedupe).')
  })
  const conflicts = T('capacity').filter((c) => c.planned_h > c.capacity_h)
  return (
    <div>
      <PageHeader ui="UI-07-03" title="Yêu cầu liên phòng và SLA" subtitle="Requester, receiver, service type, output, due, evidence; SLA chuyển cấp đơn vị nhận → COO." actions={<><button className="btn-ghost" onClick={escalate}>Chạy kiểm tra SLA</button><button className="btn-primary" onClick={() => setReq({ requester_department_id: me().department_id, priority: 'P2', service_type: 'data_request' })}>Tạo yêu cầu</button></>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'req', label: 'Yêu cầu phối hợp' }, { key: 'sla', label: 'Chính sách SLA' }, { key: 'raci', label: 'RACI' }, { key: 'res', label: `Xung đột nguồn lực (${conflicts.length})` }]} />
      {tab === 'req' && (
        <div className="space-y-3">
          {reqView.map((r) => {
            const late = !['completed', 'returned'].includes(r.status) && Date.parse(r.due_at) < Date.now()
            return (
              <Card key={r.id} title={<span>{r.code} · {r.title}</span>} actions={<><Badge className="bg-ink-100 ring-ink-200">{r.priority}</Badge><StatusBadge s={r.status} />{late && <Badge className="bg-red-50 text-red-700 ring-red-200">Quá SLA{r.escalation_level ? ` · đã chuyển cấp ${r.escalation_level}` : ''}</Badge>}</>}>
                <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
                  <div><div className="text-xs text-ink-500">Yêu cầu</div>{deptName(r.requester_department_id)}</div>
                  <div><div className="text-xs text-ink-500">Nhận</div>{deptName(r.receiver_department_id)}</div>
                  <div><div className="text-xs text-ink-500">Dịch vụ</div>{T('sla_policies').find((s) => s.service_type === r.service_type)?.name ?? r.service_type}</div>
                  <div><div className="text-xs text-ink-500">Hạn SLA</div><span className={late ? 'text-red-600' : ''}>{dt(r.due_at)}</span></div>
                  <div><div className="text-xs text-ink-500">Output / bằng chứng</div>{r.output}<div className="text-xs text-ink-400">{r.evidence ?? 'Chưa có'}</div></div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <ActionBar entity="coordination" rec={r} />
                  {r.status === 'accepted' && !r.evidence && <button className="btn-ghost" onClick={() => run(() => { const e = prompt('Bằng chứng output:'); if (!e) return; r.evidence = e; r.version++; persist() }, 'Đã đính kèm.')}>Đính kèm output</button>}
                  {r.status === 'completed' && !r.feedback && r.requester_department_id === me().department_id && <button className="btn-ghost" onClick={() => run(() => { const f = Number(prompt('Đánh giá 1–5:')); if (!(f >= 1 && f <= 5)) throw new ApiError(422, 'VALIDATION', '1–5'); r.feedback = f; persist() }, 'Cảm ơn phản hồi.')}>Phản hồi</button>}
                </div>
              </Card>
            )
          })}
          {!reqView.length && <Empty />}
        </div>
      )}
      {tab === 'sla' && <Card pad={false}><Table rows={T('sla_policies')} cols={[{ key: 'name', label: 'Dịch vụ' }, { key: 'priority', label: 'Ưu tiên' }, { key: 'hours', label: 'SLA (giờ làm)' }, { key: 'business_hours', label: 'Lịch làm việc' }, { key: 'escalate_to', label: 'Chuyển cấp' }]} /></Card>}
      {tab === 'raci' && <Card pad={false}><Table rows={T('raci_assignments')} cols={[{ key: 'process', label: 'Quy trình / deliverable' }, { key: 'R', label: 'R', render: (r) => r.R.map(deptName).join(', ') }, { key: 'A', label: 'A (duy nhất)', render: (r) => <b>{userName(r.A_user_id)}</b> }, { key: 'C', label: 'C', render: (r) => r.C.map(deptName).join(', ') }, { key: 'I', label: 'I', render: (r) => r.I.map(deptName).join(', ') }]} /></Card>}
      {tab === 'res' && <Card title="So effort với capacity — chỉ cảnh báo, không tự điều phối (CC07.07)" pad={false}><Table rows={conflicts} cols={[{ key: 'u', label: 'Người', render: (c) => userName(c.user_id) }, { key: 'week', label: 'Tuần' }, { key: 'capacity_h', label: 'Capacity' }, { key: 'planned_h', label: 'Dự kiến' }, { key: 'over', label: 'Vượt', render: (c) => <span className="text-red-600">+{c.planned_h - c.capacity_h}h</span> }]} /></Card>}
      <NewRequestModal req={req} setReq={setReq} />
    </div>
  )
}
