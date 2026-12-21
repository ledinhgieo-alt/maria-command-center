import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, BarChart3, CheckSquare, FileText, Plus, Wallet } from 'lucide-react'
import { ApiError, audit, find, insert, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, userName } from '../lib/rbac'
import { currentApprovers, decideApproval, policyFor, transition } from '../lib/machines'
import { date, dt, money } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod } from '../lib/metrics'
import { ActionBar, Card, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, SearchChip, StatusBadge, Steps, Table, Tabs, Timeline, toast, UserSelect, Kv, type Tone } from '../components/ui'

const typeName = (c: string) => T('approval_types').find((t) => t.code === c)?.name ?? c
const BUD: Record<string, [Tone, string]> = { in_budget: ['green', 'Trong ngân sách'], over_budget: ['amber', 'Ngoài ngân sách'], verify: ['blue', 'Cần xác minh'] }
const budPill = (r: Rec) => r.budget_check ? <Pill tone={BUD[r.budget_check][0]}>{BUD[r.budget_check][1]}</Pill> : r.type_code === 'contract' ? <Pill tone="blue">Nghiệp vụ</Pill> : <Pill tone="gray">Chưa kiểm tra</Pill>
const stPill = (r: Rec) => r.status === 'in_review' ? <Pill tone="amber">Chờ duyệt</Pill> : r.status === 'returned' ? <Pill tone="amber">Chờ bổ sung</Pill> : <StatusBadge s={r.status} />
const dueOf = (r: Rec) => r.submitted_at ? new Date(Date.parse(r.submitted_at) + 3 * 864e5).toISOString() : null
function visible(r: Rec) { const u = me(); return r.requester_id === u.id || currentApprovers(r).includes(u.id) || (r.steps ?? []).some((s: any) => s.approver_ids.includes(u.id)) || rolesOf(u).has('CEO') || rolesOf(u).has('COO') || check('approval', 'read', r).ok }

// ---------------- UI-10-01 ----------------
export function ApprovalInbox() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [tab, setTab] = useState('mine')
  const [q, setQ] = useState('')
  const all = T('approval_requests').filter(visible)
  const mine = T('approval_requests').filter((r) => currentApprovers(r).includes(u.id))
  const lists: Record<string, Rec[]> = { mine, sent: all.filter((r) => r.requester_id === u.id), done: all.filter((r) => ['approved', 'rejected', 'implemented'].includes(r.status)), del: all.filter((r) => (r.steps ?? []).some((s: any) => s.decisions?.some((d: any) => d.on_behalf_of))) }
  const rows = (lists[tab] ?? all).filter((r) => !q || `${r.code} ${r.title}`.toLowerCase().includes(q.toLowerCase()))
  const acts = T('approval_requests').flatMap((r) => (r.steps ?? []).flatMap((s: any) => s.decisions.map((d: any) => ({ step: s.name, hours: (Date.parse(d.at) - Date.parse(r.submitted_at)) / 3600e3 }))))
  const bn = Object.entries(acts.reduce((m: any, a) => { (m[a.step] ??= []).push(a.hours); return m }, {})).map(([k, v]: any) => { const s = [...v].sort((a: number, b: number) => a - b); return { id: k, step: k, n: s.length, median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] } })
  const runSla = () => run(() => {
    let n = 0
    T('approval_requests').filter((r) => r.status === 'in_review' && Date.now() - Date.parse(r.submitted_at) > 24 * 3600e3).forEach((r) => { const b = T('notifications').length; emit('approval.reminder', 'approval', r.id, { title: `Nhắc duyệt quá SLA 24h: ${r.title}`, link: `/approvals/${r.id}`, recipients: currentApprovers(r), severity: 'warning', dedupe_key: `approval-sla:${r.id}:step${r.current_step}` }); if (T('notifications').length > b) n++ })
    persist(); toast('info', `Đã nhắc ${n} yêu cầu quá SLA. Hệ thống KHÔNG tự duyệt khi quá hạn.`)
  })
  return (
    <div>
      <PageHeader ui="UI-10-01" title="Hộp phê duyệt" subtitle="Hộp phê duyệt · Các yêu cầu thuộc thẩm quyền" actions={<><button className="btn-ghost" onClick={runSla}>Kiểm tra quá hạn</button><Link className="btn-primary" to="/approvals/new"><Plus size={14} />Tạo yêu cầu</Link></>} />
      <KpiRow>
        <Kpi label="Chờ tôi duyệt" value={mine.length} tone="amber" sub={`${mine.filter((r) => r.budget_check === 'over_budget' || Number(r.amount) > 300e6).length} ưu tiên cao`} />
        <Kpi label="Cần bổ sung" value={all.filter((r) => r.status === 'returned').length} sub="Đợi người yêu cầu" />
        <Kpi label="Đã xử lý" value={lists.done.length} sub={`Tháng ${new Date().getMonth() + 1}`} />
        <Kpi label="Ngoài ngân sách" value={all.filter((r) => r.budget_check === 'over_budget' && r.status === 'in_review').length} tone="red" sub="Cần kiểm tra" />
      </KpiRow>
      <Card title="Danh sách phê duyệt" pad={false} className="mb-4">
        <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'mine', label: 'Chờ tôi duyệt' }, { key: 'sent', label: 'Tôi gửi' }, { key: 'done', label: 'Đã xử lý' }, { key: 'del', label: 'Ủy quyền' }, { key: 'all', label: 'Trong phạm vi' }, { key: 'bn', label: 'Điểm nghẽn' }]} />
          {tab !== 'bn' && <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm yêu cầu" /><FilterChip>Loại yêu cầu</FilterChip><FilterChip>Ngân sách</FilterChip><FilterChip>SLA</FilterChip></Filters>}</div>
        {tab === 'bn' ? <Table rows={bn} empty="Chưa đủ dữ liệu." cols={[{ key: 'step', label: 'Bước' }, { key: 'n', label: 'Số quyết định' }, { key: 'median', label: 'Median (giờ)', render: (r) => r.median.toFixed(1) }, { key: 'p95', label: 'p95 (giờ)', render: (r) => r.p95.toFixed(1) }]} />
          : <Table rows={rows} onRow={(r) => nav(`/approvals/${r.id}`)} empty="Không có yêu cầu." cols={[{ key: 'title', label: 'Yêu cầu', render: (r) => `${r.code} · ${r.title}` }, { key: 'd', label: 'Đơn vị', render: (r) => deptName(r.department_id) }, { key: 'a', label: 'Giá trị', render: (r) => (r.amount ? `${Math.round(r.amount / 1e6)} triệu đ` : '—'), sort: (r) => Number(r.amount) }, { key: 'b', label: 'Ngân sách', render: budPill }, { key: 'due', label: 'Hạn', render: (r) => (dueOf(r) ? date(dueOf(r)).slice(0, 5) : '—') }, { key: 's', label: 'Trạng thái', render: stPill }]} />}
      </Card>
      <Grid cols="1-1">
        <Card title="Ưu tiên xử lý">{mine.slice(0, 3).map((r) => <ListRow key={r.id} to={`/approvals/${r.id}`} icon={r.budget_check === 'over_budget' ? AlertTriangle : Wallet} tone={r.budget_check === 'over_budget' ? 'red' : 'amber'} title={`${r.code} · ${r.title.slice(0, 38)}`} sub={`${Math.round(Number(r.amount) / 1e6)} triệu · ${BUD[r.budget_check]?.[1] ?? '—'}`} right={r.budget_check === 'over_budget' ? <Pill tone="amber">Cần kiểm tra</Pill> : <Pill tone="amber">Chờ duyệt</Pill>} />)}{!mine.length && <p className="text-[12px] text-ink-500">Không có yêu cầu chờ bạn duyệt.</p>}</Card>
        <Card title="Quy tắc phê duyệt"><InfoBanner>Theo ma trận thẩm quyền đang có hiệu lực. Không tự duyệt vượt quyền.</InfoBanner><div className="grid grid-cols-2 gap-4"><Kv label="Luồng">Theo loại yêu cầu</Kv><Kv label="Nhật ký">Được lưu đầy đủ</Kv><Kv label="Thời hạn">Theo SLA</Kv><Kv label="Ủy quyền">Có thời hạn</Kv></div></Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-10-02 ----------------
export function ApprovalDetail() {
  useDB()
  const { id } = useParams()
  const r = find('approval_requests', id)
  const [note, setNote] = useState('')
  const [dlg, setDlg] = useState<null | 'reject' | 'return'>(null)
  const [reason, setReason] = useState('')
  const [simVersion, setSimVersion] = useState<number | null>(null)
  if (!r || !visible(r)) return <Forbidden reason="Không tìm thấy hồ sơ hoặc ngoài quyền (404 che tồn tại)." />
  const u = me()
  const iAm = currentApprovers(r).includes(u.id)
  const decide = (d: 'approve' | 'reject' | 'return', rsn?: string) => {
    const res = run(() => decideApproval(r.id, d, { expected_version: simVersion ?? r.version, reason: rsn, idempotencyKey: `decide:${r.id}:${r.version}:${u.id}` }), d === 'approve' ? 'Đã lưu thành công' : d === 'reject' ? 'Đã từ chối' : 'Đã trả lại để bổ sung')
    setSimVersion(null)
    if (res) { setDlg(null); setReason(''); setNote('') }
  }
  const due = dueOf(r)
  const left = due ? Math.max(0, Date.parse(due) - Date.now()) : 0
  const flow = [{ title: `${deptName(r.department_id)} · gửi`, sub: r.submitted_at ? dt(r.submitted_at) : 'Chưa gửi', done: !!r.submitted_at }, ...(r.steps ?? []).map((s: any) => ({ title: `${s.name} · ${s.status === 'approved' ? 'đã duyệt' : s.status === 'pending' ? 'chờ quyết định' : s.status === 'rejected' ? 'từ chối' : s.status === 'returned' ? 'trả lại' : 'chờ'}`, sub: s.decisions.length ? s.decisions.map((d: any) => `${userName(d.actor_id)}${d.on_behalf_of ? ` (thay ${userName(d.on_behalf_of)})` : ''} · ${dt(d.at)}`).join('; ') : s.approver_ids.map(userName).join(', '), done: s.status === 'approved' })), { title: 'Thực hiện', sub: r.status === 'implemented' ? 'Đã triển khai' : 'Sau khi được duyệt', done: r.status === 'implemented' }]
  return (
    <div>
      <PageHeader ui="UI-10-02" title="Hồ sơ yêu cầu" subtitle={`${r.code} · ${r.title}`} actions={<button className="btn-primary" disabled={!iAm || r.status !== 'in_review'} title={iAm ? '' : 'Bạn không phải người duyệt bước hiện tại'} onClick={() => decide('approve', note || undefined)}>Phê duyệt</button>} />
      {r.status === 'in_review' && u.id === r.requester_id && <InfoBanner>Bạn là người đề nghị — không thể tự duyệt. Người duyệt hiện tại: {currentApprovers(r).map(userName).join(', ')}.</InfoBanner>}
      <Grid>
        <Card title={`Hồ sơ yêu cầu ${r.code}`}>
          <div className="grid grid-cols-2 gap-4"><Kv label="Phòng ban">{deptName(r.department_id)}</Kv><Kv label="Người yêu cầu">{userName(r.requester_id)}</Kv><Kv label="Giá trị">{money(r.amount, { short: false })}</Kv><Kv label="Ngân sách">{budPill(r)}</Kv><Kv label="Ngày gửi">{date(r.submitted_at)}</Kv><Kv label="Hạn xử lý">{date(due)}</Kv></div>
          <div className="kicker mb-2 mt-5">Nội dung đề nghị</div>
          <Field label="Mục đích"><textarea className="input" readOnly value={`${r.reason}${r.vendor ? `\nNhà cung cấp: ${r.vendor}` : ''}`} /></Field>
          <div className="kicker mb-1 mt-5">Tài liệu đính kèm</div>
          {[r.attachment ?? 'Bao_gia.pdf', 'Ke_hoach_lien_quan.xlsx'].map((f) => <ListRow key={f} icon={FileText} title={f} sub={`Tài liệu giả lập · ${date(r.created_at).slice(0, 5)}`} right={<Pill tone="blue">Đính kèm</Pill>} />)}
          <div className="kicker mb-2 mt-5">Kết quả thẩm định</div>
          <InfoBanner>Nguồn ngân sách {r.budget_check === 'in_budget' ? 'đã được đối chiếu' : r.budget_check === 'over_budget' ? 'không đủ — thêm bước CEO' : 'cần xác minh'}; quyết định phê duyệt không phải thanh toán.</InfoBanner>
          {r.status === 'approved' && <div className="text-[12px]">Bằng chứng triển khai: {r.implementation_evidence ?? <span className="text-ink-500">chưa có</span>} {u.id === r.requester_id && !r.implementation_evidence && <button className="ml-2 text-brand-600 hover:underline" onClick={() => run(() => { const e = prompt('Bằng chứng (PO số, hợp đồng…):'); if (!e) return; r.implementation_evidence = e; r.version++; persist() }, 'Đã ghi bằng chứng')}>Thêm</button>}</div>}
          <div className="mt-3"><ActionBar entity="approval" rec={r} /></div>
        </Card>
        <Col>
          <Card title="Luồng phê duyệt">
            <Timeline items={flow} />
            <div className="mt-4"><Field label="Ghi chú quyết định"><textarea className="input" disabled={!iAm} placeholder="Nhập ý kiến phê duyệt…" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn-danger" disabled={!iAm || r.status !== 'in_review'} onClick={() => { setReason(note); setDlg('reject') }}>Từ chối</button>
              <button className="btn-ghost" disabled={!iAm || r.status !== 'in_review'} onClick={() => { setReason(note); setDlg('return') }}>Trả lại</button>
              <button className="btn-primary" disabled={!iAm || r.status !== 'in_review'} onClick={() => decide('approve', note || undefined)}>Duyệt</button>
              {iAm && r.status === 'in_review' && <button className="btn-ghost text-[11px]" onClick={() => { setSimVersion(r.version - 1); toast('info', 'Giả lập: người khác vừa duyệt trước — bấm Duyệt để thấy lỗi 409.') }}>Thử duyệt đồng thời</button>}
            </div>
          </Card>
          <Card title="Hạn xử lý"><div className="grid grid-cols-2 gap-4"><Kv label="SLA còn">{r.status === 'in_review' ? `${Math.floor(left / 864e5)} ngày ${Math.floor((left % 864e5) / 3600e3)} giờ` : '—'}</Kv><Kv label="Policy">{r.policy_snapshot ? `${r.policy_snapshot.code} v${r.policy_snapshot.version} (đã khóa)` : 'Theo phiên bản đã duyệt'}</Kv></div></Card>
          <Card title="Lịch sử"><History rec={r} /></Card>
        </Col>
      </Grid>
      <Modal open={!!dlg} onClose={() => setDlg(null)} title={dlg === 'reject' ? 'Từ chối yêu cầu' : 'Trả lại yêu cầu'} sub={dlg === 'reject' ? 'Yêu cầu sẽ kết thúc; người yêu cầu nhận lý do.' : 'Người yêu cầu sẽ nhận lý do và bổ sung hồ sơ.'} footer={<><button className="btn-ghost" onClick={() => setDlg(null)}>Hủy</button><button className="btn-danger" onClick={() => decide(dlg!, reason)}>{dlg === 'reject' ? 'Từ chối' : 'Trả lại'}</button></>}>
        <Field label="Lý do *"><textarea className="input" value={reason} placeholder="Cần bổ sung bằng chứng và đối chiếu ngân sách." onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </div>
  )
}

// ---------------- UI-10-03 ----------------
export function ApprovalNew() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const types = T('approval_types').filter((t) => t.status === 'effective')
  const [f, setF] = useState<any>({ type_code: types[0]?.code, department_id: u.department_id, period: currentPeriod(), currency: 'VND', amount: '', reason: '', title: '' })
  const [errs, setErrs] = useState<Record<string, string>>({})
  const type = types.find((t) => t.code === f.type_code)
  const pol = policyFor({ ...f, amount: Number(f.amount || 0) } as any)
  const b = T('budget_snapshots').find((x) => x.cost_center_department_id === f.department_id && x.period === f.period)
  const avail = b ? b.approved - b.actual - b.committed : null
  const budSt = !b || b.stale ? 'verify' : Number(f.amount || 0) <= (avail ?? 0) ? 'in_budget' : 'over_budget'
  const submit = (send: boolean) => run(() => {
    const e: Record<string, string> = {}
    if (!f.title) e.title = 'Bắt buộc'; if (!f.amount || Number(f.amount) <= 0) e.amount = 'Bắt buộc'; if (!f.reason) e.reason = 'Bắt buộc'
    setErrs(e); if (Object.keys(e).length) throw new ApiError(422, 'VALIDATION', 'Bổ sung các trường bắt buộc trước khi gửi.', e)
    const r = insert('approval_requests', { ...f, amount: Number(f.amount), code: 'PD-' + String(T('approval_requests').length + 1).padStart(3, '0'), requester_id: u.id, status: 'draft', schema_version: type?.schema_version })
    audit('approval.create', 'approval_requests', r.id, null, r); persist()
    if (send) transition('approval', r.id, 'submit', { expected_version: r.version, idempotencyKey: `submit:${r.id}` })
    nav(`/approvals/${r.id}`)
  }, send ? 'Đã gửi yêu cầu — định tuyến theo chính sách hiệu lực' : 'Đã lưu nháp')
  return (
    <div>
      <PageHeader ui="UI-10-03" title="Tạo yêu cầu phê duyệt" subtitle="Tạo yêu cầu · Xem trước luồng phê duyệt" actions={<button className="btn-primary" onClick={() => submit(true)}>Gửi yêu cầu</button>} />
      <Grid>
        <Card title="Thông tin yêu cầu">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Loại yêu cầu *"><select className="input" value={f.type_code} onChange={(e) => setF({ ...f, type_code: e.target.value })}>{types.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
            <Field label="Đơn vị *"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
            <div className="md:col-span-2"><Field label="Tiêu đề *" error={errs.title}><input className="input" value={f.title} placeholder="Đề nghị mua nguyên vật liệu" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <Field label="Giá trị *" error={errs.amount} hint={f.amount ? money(Number(f.amount), { short: false }) : undefined}><input className="input" type="number" value={f.amount} placeholder="85000000" onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="Cost center"><input className="input" readOnly value={deptName(f.department_id)} /></Field>
            <Field label="Kỳ ngân sách"><input className="input" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
            <Field label="Deadline"><input className="input" type="date" value={f.deadline ?? ''} onChange={(e) => setF({ ...f, deadline: e.target.value })} /></Field>
            {type?.fields.includes('vendor') && <div className="md:col-span-2"><Field label="Nhà cung cấp"><input className="input" value={f.vendor ?? ''} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field></div>}
            <div className="md:col-span-2"><Field label="Mục đích *" error={errs.reason}><textarea className="input" value={f.reason} placeholder="Bổ sung nguyên vật liệu cho kế hoạch sản xuất." onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field></div>
          </div>
          <div className="kicker mb-1 mt-4">Đính kèm bằng chứng</div>
          <ListRow icon={FileText} title={f.attachment || 'Báo giá và kế hoạch'} sub={f.attachment ? 'Đã đính kèm 1 tệp' : 'Chưa đính kèm'} right={f.attachment ? <Pill tone="green">Đủ hồ sơ</Pill> : <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => setF({ ...f, attachment: prompt('Tên tệp đính kèm:', 'Bao_gia_NVL.pdf') ?? '' })}>Đính kèm</button>} />
          <div className="mt-3 flex gap-2"><button className="btn-ghost" onClick={() => submit(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => submit(true)}>Gửi yêu cầu</button></div>
        </Card>
        <Col>
          <Card title="Kiểm tra ngân sách">
            <div className="grid grid-cols-2 gap-4"><Kv label="Trạng thái"><Pill tone={BUD[budSt][0]}>{BUD[budSt][1]}</Pill></Kv><Kv label="Nguồn">Tài chính</Kv><Kv label="Cập nhật">{b ? dt(b.as_of) : '—'}</Kv><Kv label="Khả dụng">{avail != null && check('finance', 'read', b!).ok ? money(avail) : 'Theo quyền'}</Kv></div>
            <div className="mt-3"><InfoBanner>Kiểm tra thẩm quyền khi gửi. Không tự đặt hạn mức.</InfoBanner></div>
          </Card>
          <Card title="Xem trước luồng">
            {pol ? <Timeline items={[{ title: deptName(f.department_id), sub: 'Người yêu cầu' }, ...pol.steps.map((s: any) => ({ title: s.name, sub: s.mode === 'all' ? 'Song song — tất cả' : 'Cấp duyệt theo chính sách', done: false })), ...(budSt === 'over_budget' ? [{ title: 'CEO (ngoài ngân sách)', sub: 'Bổ sung tự động', done: false }] : [])]} /> : <InfoBanner tone="warn">Chưa có chính sách hiệu lực cho loại/hạn mức này → sẽ bị từ chối gửi (deny-by-default).</InfoBanner>}
            {pol && <p className="mt-3 text-[11px] text-warnc-fg">{pol.code} v{pol.policy_version} · {pol.note}</p>}
          </Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-10-04 ----------------
export function ApprovalPolicies() {
  useDB()
  const [tab, setTab] = useState('flow')
  const [del, setDel] = useState<any>(null)
  const pols = T('approval_policies')
  const [selPol, setSelPol] = useState(pols[0]?.id)
  const pol = find('approval_policies', selPol) ?? pols[0]
  const [step, setStep] = useState<any>({ name: 'Kiểm tra ngân sách', actor: 'Tài chính', order: '2', sla: 'Theo quy định', cond: 'Chờ Ban Giám đốc cấu hình' })
  const u = me()
  const canConfig = rolesOf(u).has('CEO') || rolesOf(u).has('COO')
  return (
    <div>
      <PageHeader ui="UI-10-04" title="Cấu hình luồng và ủy quyền" subtitle="Quản trị policy phê duyệt và ủy quyền" actions={<><button className="btn-ghost" onClick={() => setDel({ delegator_id: u.id, type_code: 'purchase' })}>Tạo ủy quyền</button><button className="btn-primary" disabled={!canConfig} onClick={() => run(() => { insert('approval_policies', { code: 'POL-' + String(pols.length + 1).padStart(2, '0'), type_code: 'policy', policy_version: 0.1, min_amount: 0, max_amount: null, status: 'draft', note: 'Bản nháp — chờ BGĐ duyệt', steps: [{ name: 'COO', resolver: 'role', role: 'COO', mode: 'any' }] }); persist() }, 'Đã tạo chính sách nháp')}><Plus size={14} />Tạo chính sách</button></>} />
      <Grid>
        <Col>
          <Card title="Chính sách phê duyệt" pad={false}>
            <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'flow', label: 'Luồng' }, { key: 'type', label: 'Loại yêu cầu' }, { key: 'del', label: 'Ủy quyền' }, { key: 'test', label: 'Kiểm thử' }]} /></div>
            {tab === 'flow' && <><Table footer={false} rows={pols} onRow={(p) => setSelPol(p.id)} cols={[{ key: 'code', label: 'Policy' }, { key: 't', label: 'Loại yêu cầu', render: (p) => `${typeName(p.type_code)}${p.min_amount || p.max_amount ? ` (${money(p.min_amount)}–${p.max_amount ? money(p.max_amount) : '∞'})` : ''}` }, { key: 'v', label: 'Phiên bản', render: (p) => `v${p.policy_version}` }, { key: 's', label: 'Hiệu lực', render: (p) => (p.status === 'effective' ? <Pill tone="green">Hiệu lực</Pill> : <Pill tone="amber">Bản nháp</Pill>) }]} />
              <div className="px-[18px] pb-[18px]"><div className="kicker mb-3 mt-4">Sơ đồ luồng {pol?.code}</div><Steps items={[{ icon: FileText, title: 'Requester', sub: 'Người đề nghị' }, ...(pol?.steps ?? []).map((s: any) => ({ icon: s.role === 'FIN_APPROVER' ? Wallet : CheckSquare, title: s.name.split(' (')[0], sub: s.mode === 'all' ? 'Tất cả' : 'Theo quyền' })), { icon: BarChart3, title: 'Thực hiện', sub: 'Theo dõi' }]} /><div className="mt-4"><InfoBanner>Phiên bản policy được khóa khi yêu cầu được gửi. Không chỉnh lịch sử. {pol?.note}</InfoBanner></div></div></>}
            {tab === 'type' && <Table rows={T('approval_types')} cols={[{ key: 'code', label: 'Mã' }, { key: 'name', label: 'Tên' }, { key: 'sv', label: 'Schema', render: (t) => `v${t.schema_version}` }, { key: 'f', label: 'Trường', render: (t) => t.fields.join(', ') }, { key: 's', label: 'Trạng thái', render: (t) => <StatusBadge s={t.status} /> }, { key: 'a', label: '', render: (t) => t.status === 'draft' && canConfig && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { if (!pols.some((p) => p.type_code === t.code && p.status === 'effective')) throw new ApiError(422, 'NO_POLICY', 'Chưa có chính sách hiệu lực — không thể publish loại này.'); t.status = 'effective'; persist() }, 'Đã publish')}>Publish</button> }]} />}
            {tab === 'del' && <Table rows={T('delegations')} cols={[{ key: 'f', label: 'Người giao', render: (d) => userName(d.delegator_id) }, { key: 't', label: 'Người nhận', render: (d) => userName(d.delegatee_id) }, { key: 'h', label: 'Hiệu lực', render: (d) => `${date(d.start_at).slice(0, 5)}–${date(d.end_at).slice(0, 5)}` }, { key: 's', label: 'Scope', render: (d) => `${typeName(d.type_code)} ≤ ${money(d.max_amount)}` }, { key: 'st', label: '', render: (d) => d.status === 'active' && (d.delegator_id === u.id || canConfig) ? <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { d.status = 'revoked'; d.version++; audit('delegation.revoke', 'delegations', d.id, null, { status: 'revoked' }); persist() }, 'Đã thu hồi')}>Thu hồi</button> : <StatusBadge s={d.status} /> }]} />}
            {tab === 'test' && <div className="px-[18px] pb-[18px] text-[12.5px]">{[30e6, 96e6, 380e6, 900e6].map((a) => { const p = policyFor({ type_code: 'purchase', amount: a } as any); return <div key={a} className="flex justify-between border-b border-ink-200 py-2"><span>Mua hàng {money(a)}</span><span>{p ? `${p.code}: ${p.steps.map((s: any) => s.name.split(' (')[0]).join(' → ')}` : 'Không có policy → deny'}</span></div> })}</div>}
          </Card>
          <Card title="Ủy quyền tạm thời" pad={false}><Table footer={false} rows={T('delegations').filter((d) => d.status === 'active')} empty="Không có ủy quyền đang hiệu lực." cols={[{ key: 'f', label: 'Người giao', render: (d) => userName(d.delegator_id) }, { key: 't', label: 'Người nhận', render: (d) => userName(d.delegatee_id) }, { key: 'h', label: 'Hiệu lực', render: (d) => `${date(d.start_at).slice(0, 5)}–${date(d.end_at).slice(0, 5)}` }, { key: 's', label: 'Scope', render: () => 'Theo ủy quyền đã duyệt' }]} /></Card>
        </Col>
        <Card title="Cấu hình bước">
          <div className="grid grid-cols-2 gap-3"><Field label="Tên bước"><input className="input" value={step.name} onChange={(e) => setStep({ ...step, name: e.target.value })} /></Field><Field label="Actor"><input className="input" value={step.actor} onChange={(e) => setStep({ ...step, actor: e.target.value })} /></Field><Field label="Thứ tự"><input className="input" value={step.order} onChange={(e) => setStep({ ...step, order: e.target.value })} /></Field><Field label="SLA"><input className="input" value={step.sla} onChange={(e) => setStep({ ...step, sla: e.target.value })} /></Field></div>
          <div className="mt-3"><Field label="Hạn mức / điều kiện"><textarea className="input" value={step.cond} onChange={(e) => setStep({ ...step, cond: e.target.value })} /></Field></div>
          <div className="mt-3 flex gap-2"><button className="btn-ghost" onClick={() => toast('info', `Kiểm thử: bước "${step.name}" — actor ${step.actor}; hạn mức chưa duyệt nên bước ở trạng thái chờ cấu hình.`)}>Kiểm thử</button><button className="btn-primary" disabled={!canConfig || !pol || pol.status === 'effective'} title={pol?.status === 'effective' ? 'Policy hiệu lực không sửa trực tiếp — tạo phiên bản mới' : ''} onClick={() => run(() => { pol!.steps.push({ name: step.name, resolver: 'role', role: 'FIN_APPROVER', mode: 'any' }); pol!.version++; persist() }, 'Đã lưu nháp bước')}>Lưu nháp</button></div>
          <p className="mt-2 text-[10.5px] text-ink-500">Chọn policy ở bảng bên trái. Policy hiệu lực không sửa trực tiếp.</p>
        </Card>
      </Grid>
      <Modal open={!!del} onClose={() => setDel(null)} title="Tạo ủy quyền" footer={<><button className="btn-ghost" onClick={() => setDel(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!del.delegatee_id || !del.start_at || !del.end_at || !del.max_amount) throw new ApiError(422, 'VALIDATION', 'Cần người nhận, thời hạn và hạn mức.')
        if (del.delegatee_id === u.id) throw new ApiError(422, 'VALIDATION', 'Không tự ủy quyền cho mình.')
        if (del.end_at <= del.start_at) throw new ApiError(422, 'VALIDATION', 'Thời hạn không hợp lệ.')
        const ok = pols.filter((p) => p.type_code === del.type_code && p.status === 'effective').some((p) => p.steps.some((s: any) => (s.resolver === 'role' && rolesOf(u).has(s.role)) || (s.user_ids ?? []).includes(u.id) || (s.resolver === 'dept_head' && T('departments').some((x) => x.manager_user_id === u.id))))
        if (!ok) throw new ApiError(403, 'EXCEEDS_AUTHORITY', 'Bạn không có thẩm quyền duyệt loại này nên không thể ủy quyền.')
        insert('delegations', { ...del, delegator_id: u.id, max_amount: Number(del.max_amount), start_at: new Date(del.start_at).toISOString(), end_at: new Date(del.end_at).toISOString(), status: 'active', approved_by: T('users').find((x) => x.code === 'ceo')!.id })
        emit('delegation.created', 'delegation', del.delegatee_id, { title: `${u.display_name} ủy quyền duyệt ${typeName(del.type_code)} cho bạn`, link: '/approvals/policies', recipients: [del.delegatee_id] }); persist(); setDel(null)
      }, 'Đã tạo ủy quyền')}>Lưu</button></>}>
        {del && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Người nhận ủy quyền *"><UserSelect value={del.delegatee_id} onChange={(v) => setDel({ ...del, delegatee_id: v })} /></Field></div><Field label="Loại"><select className="input" value={del.type_code} onChange={(e) => setDel({ ...del, type_code: e.target.value })}>{T('approval_types').map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field><Field label="Hạn mức tối đa (VND) *"><input className="input" type="number" value={del.max_amount ?? ''} onChange={(e) => setDel({ ...del, max_amount: e.target.value })} /></Field><Field label="Từ *"><input className="input" type="datetime-local" value={del.start_at ?? ''} onChange={(e) => setDel({ ...del, start_at: e.target.value })} /></Field><Field label="Đến *"><input className="input" type="datetime-local" value={del.end_at ?? ''} onChange={(e) => setDel({ ...del, end_at: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}
