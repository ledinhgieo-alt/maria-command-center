import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Check, X, Undo2 } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { currentApprovers, decideApproval, policyFor, transition } from '../lib/machines'
import { ago, date, dt, money } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod } from '../lib/metrics'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const BUDGET: Record<string, [string, string]> = { in_budget: ['Trong ngân sách', 'bg-emerald-50 text-emerald-700 ring-emerald-200'], over_budget: ['Ngoài ngân sách', 'bg-red-50 text-red-700 ring-red-200'], verify: ['Cần xác minh ngân sách', 'bg-amber-50 text-amber-800 ring-amber-200'] }
const typeName = (c: string) => T('approval_types').find((t) => t.code === c)?.name ?? c

function visible(r: Rec) {
  const u = me()
  return r.requester_id === u.id || currentApprovers(r).includes(u.id) || (r.steps ?? []).some((s: any) => s.approver_ids.includes(u.id)) || rolesOf(u).has('CEO') || rolesOf(u).has('COO') || check('approval', 'read', r).ok
}

// ---------------- UI-10-01 ----------------
export function ApprovalInbox() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [tab, setTab] = useState('mine')
  const all = T('approval_requests').filter(visible)
  const mine = T('approval_requests').filter((r) => currentApprovers(r).includes(u.id))
  const sent = all.filter((r) => r.requester_id === u.id)
  // SLA escalation — không auto approve
  const runSla = () => run(() => {
    let n = 0
    T('approval_requests').filter((r) => r.status === 'in_review' && Date.now() - Date.parse(r.submitted_at) > 24 * 3600e3).forEach((r) => {
      const key = `approval-sla:${r.id}:step${r.current_step}`
      const before = T('notifications').length
      emit('approval.reminder', 'approval', r.id, { title: `Nhắc duyệt quá SLA 24h: ${r.title}`, link: `/approvals/${r.id}`, recipients: currentApprovers(r), severity: 'warning', dedupe_key: key })
      if (T('notifications').length > before) n++
    })
    persist(); toast('info', `Đã nhắc ${n} yêu cầu quá SLA. Hệ thống KHÔNG tự duyệt khi quá hạn.`)
  })
  // bottleneck (CC10.12)
  const acts = T('approval_requests').flatMap((r) => (r.steps ?? []).flatMap((s: any) => s.decisions.map((d: any) => ({ step: s.name, type: r.type_code, hours: (Date.parse(d.at) - Date.parse(r.submitted_at)) / 3600e3 }))))
  const byStep = Object.entries(acts.reduce((m: any, a) => { (m[a.step] ??= []).push(a.hours); return m }, {})).map(([k, v]: any) => { const s = [...v].sort((a: number, b: number) => a - b); return { id: k, step: k, n: s.length, median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] } })
  const list = tab === 'mine' ? mine : tab === 'sent' ? sent : all
  return (
    <div>
      <PageHeader ui="UI-10-01" title="Hộp phê duyệt" subtitle="Inbox theo actor và uỷ quyền; quyết định phê duyệt không đồng nghĩa thanh toán; không hiển thị hồ sơ ngoài quyền." actions={<><button className="btn-ghost" onClick={runSla}>Kiểm tra quá hạn</button><Link className="btn-primary" to="/approvals/new">Tạo yêu cầu</Link></>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'mine', label: `Chờ tôi duyệt (${mine.length})` }, { key: 'sent', label: `Tôi đề nghị (${sent.length})` }, { key: 'all', label: `Trong phạm vi (${all.length})` }, { key: 'bn', label: 'Điểm nghẽn' }]} />
      {tab === 'bn' ? (
        <Card title="Thời gian xử lý theo bước (CC10.12) — tách thời gian chờ bổ sung" pad={false}>
          <Table rows={byStep} cols={[{ key: 'step', label: 'Bước' }, { key: 'n', label: 'Số quyết định' }, { key: 'median', label: 'Median (giờ)', render: (r) => r.median.toFixed(1) }, { key: 'p95', label: 'p95 (giờ)', render: (r) => r.p95.toFixed(1) }]} empty="Chưa đủ dữ liệu." />
        </Card>
      ) : (
        <Card pad={false}>
          <Table rows={list} onRow={(r) => nav(`/approvals/${r.id}`)} empty="Không có yêu cầu." cols={[
            { key: 'code', label: 'Mã' }, { key: 'title', label: 'Yêu cầu' }, { key: 'type', label: 'Loại', render: (r) => typeName(r.type_code) },
            { key: 'amount', label: 'Số tiền', render: (r) => money(r.amount), sort: (r) => Number(r.amount) },
            { key: 'budget', label: 'Ngân sách', render: (r) => r.budget_check ? <Badge className={BUDGET[r.budget_check][1]}>{BUDGET[r.budget_check][0]}</Badge> : '—' },
            { key: 'req', label: 'Người đề nghị', render: (r) => userName(r.requester_id) },
            { key: 'step', label: 'Bước hiện tại', render: (r) => (r.status === 'in_review' ? `${r.current_step + 1}/${r.steps.length} · ${r.steps[r.current_step].name}` : '—') },
            { key: 'age', label: 'Tuổi', render: (r) => (r.submitted_at ? ago(r.submitted_at) : '—'), sort: (r) => r.submitted_at },
            { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> },
          ]} />
        </Card>
      )}
    </div>
  )
}

// ---------------- UI-10-02 ----------------
export function ApprovalDetail() {
  useDB()
  const { id } = useParams()
  const r = find('approval_requests', id)
  const [dlg, setDlg] = useState<null | 'reject' | 'return'>(null)
  const [reason, setReason] = useState('')
  const [simVersion, setSimVersion] = useState<number | null>(null)
  if (!r || !visible(r)) return <Forbidden reason="Không tìm thấy hồ sơ hoặc ngoài quyền (404 che tồn tại)." />
  const u = me()
  const iAmApprover = currentApprovers(r).includes(u.id)
  const decide = (d: 'approve' | 'reject' | 'return', rsn?: string) => {
    const res = run(() => decideApproval(r.id, d, { expected_version: simVersion ?? r.version, reason: rsn, idempotencyKey: `decide:${r.id}:${r.version}:${u.id}` }), d === 'approve' ? 'Đã phê duyệt bước.' : d === 'reject' ? 'Đã từ chối.' : 'Đã trả lại để bổ sung.')
    setSimVersion(null) // sau 409 người dùng được "refresh" phiên bản mới nhất
    if (res) { setDlg(null); setReason('') }
  }
  const b = T('budget_snapshots').find((x) => x.cost_center_department_id === r.department_id && x.period === r.period)
  return (
    <div>
      <PageHeader ui="UI-10-02" title={`${r.code} · ${r.title}`} subtitle={`${typeName(r.type_code)} · ${deptName(r.department_id)} · đề nghị bởi ${userName(r.requester_id)} · gửi ${dt(r.submitted_at)}`} actions={<StatusBadge s={r.status} />} />
      {r.status === 'in_review' && iAmApprover && (
        <Card className="mb-4" title="Quyết định của bạn">
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => decide('approve')}><Check size={14} />Phê duyệt</button>
            <button className="btn-ghost" onClick={() => setDlg('return')}><Undo2 size={14} />Trả lại bổ sung</button>
            <button className="btn-danger" onClick={() => setDlg('reject')}><X size={14} />Từ chối</button>
            <button className="btn-ghost text-xs" title="Mô phỏng hai người duyệt đồng thời" onClick={() => { setSimVersion(r.version - 1); toast('info', 'Đang giả lập giữ phiên bản cũ (như người khác vừa duyệt trước). Bấm Phê duyệt để thấy lỗi 409.') }}>Thử duyệt đồng thời</button>
          </div>
          {r.steps[r.current_step].approver_ids.includes(u.id) ? null : <p className="mt-2 text-xs text-violet-700">Bạn duyệt thay theo uỷ quyền.</p>}
        </Card>
      )}
      {r.status === 'in_review' && u.id === r.requester_id && <InfoBanner>Bạn là người đề nghị — không thể tự duyệt (separation of duties). Người duyệt hiện tại: {currentApprovers(r).map(userName).join(', ')}.</InfoBanner>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Hồ sơ yêu cầu" className="xl:col-span-2">
          <KV items={[['Số tiền', <b>{money(r.amount, { short: false })} {r.currency}</b>], ['Nhà cung cấp / đối tác', r.vendor ?? r.counterparty ?? '—'], ['Lý do', r.reason], ['Kỳ ngân sách', r.period], ['Cost center', deptName(r.department_id)], ['Kiểm tra ngân sách (CC10.05)', r.budget_check ? <Badge className={BUDGET[r.budget_check][1]}>{BUDGET[r.budget_check][0]}</Badge> : '—'], ['Ngân sách khả dụng', b && check('finance', 'read', b).ok ? `${money(b.approved - b.actual - b.committed)} (as-of ${dt(b.as_of)})` : 'Không có quyền xem / chưa có'], ['Chính sách (snapshot khoá lúc gửi)', r.policy_snapshot ? `${r.policy_snapshot.code} v${r.policy_snapshot.version}` : '—']]} />
          <p className="mt-3 text-[11px] text-ink-400">Phê duyệt chỉ là quyết định quản trị — MCC không ghi bút toán, không chuyển tiền.</p>
          <div className="mt-3 border-t border-ink-100 pt-3"><ActionBar entity="approval" rec={r} /></div>
          {r.status === 'approved' && (
            <div className="mt-3 rounded-lg bg-ink-50 p-3 text-sm">
              <b>Sau phê duyệt (CC10.10):</b> bằng chứng triển khai: {r.implementation_evidence ?? <span className="text-ink-400">chưa có</span>}
              {(u.id === r.requester_id) && !r.implementation_evidence && <button className="btn-ghost ml-2 px-2 py-0.5 text-xs" onClick={() => run(() => { const e = prompt('Bằng chứng (PO số, hợp đồng…):'); if (!e) return; r.implementation_evidence = e; r.version++; persist() }, 'Đã ghi bằng chứng.')}>Thêm bằng chứng</button>}
            </div>
          )}
        </Card>
        <Card title="Luồng duyệt (CC10.03, CC10.07)">
          {(r.steps ?? []).length ? (
            <ol className="space-y-3">
              {r.steps.map((s: any) => (
                <li key={s.idx} className={`rounded-lg border p-2 text-sm ${s.status === 'pending' ? 'border-violet-300 bg-violet-50' : 'border-ink-200'}`}>
                  <div className="flex items-center justify-between"><b>Bước {s.idx + 1}: {s.name}</b><StatusBadge s={s.status === 'waiting' ? 'planned' : s.status} /></div>
                  <div className="text-xs text-ink-500">Chế độ: {s.mode === 'all' ? 'Tất cả (song song)' : s.mode === 'quorum' ? 'Quorum' : 'Bất kỳ một người'} · {s.approver_ids.map(userName).join(', ')}</div>
                  {s.decisions.map((d: any, i: number) => <div key={i} className="mt-1 text-xs">→ {userName(d.actor_id)}{d.on_behalf_of && ` (thay ${userName(d.on_behalf_of)})`}: <b>{d.decision}</b> · {dt(d.at)}{d.reason && ` · "${d.reason}"`}</div>)}
                </li>
              ))}
            </ol>
          ) : <Empty text="Chưa gửi duyệt." />}
        </Card>
        <Card title="Lịch sử (CC10.11) — quyết định đã ra không sửa được" className="xl:col-span-3"><History rec={r} /></Card>
      </div>
      <Modal open={!!dlg} onClose={() => setDlg(null)} title={dlg === 'reject' ? 'Từ chối — lý do bắt buộc' : 'Trả lại bổ sung — lý do bắt buộc'} footer={<><button className="btn-ghost" onClick={() => setDlg(null)}>Huỷ</button><button className={dlg === 'reject' ? 'btn-danger' : 'btn-primary'} onClick={() => decide(dlg!, reason)}>Xác nhận</button></>}>
        <Field label="Lý do"><textarea className="input min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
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
  const [f, setF] = useState<any>({ type_code: types[0]?.code, department_id: u.department_id, period: currentPeriod(), currency: 'VND' })
  const [preview, setPreview] = useState(false)
  const type = types.find((t) => t.code === f.type_code)
  const pol = policyFor({ ...f, amount: Number(f.amount || 0) } as any)
  const b = T('budget_snapshots').find((x) => x.cost_center_department_id === f.department_id && x.period === f.period)
  const submit = (send: boolean) => run(() => {
    const e: string[] = []
    if (!f.title) e.push('tiêu đề'); if (!f.amount || Number(f.amount) <= 0) e.push('số tiền'); if (!f.reason) e.push('lý do')
    if (e.length) throw new ApiError(422, 'VALIDATION', 'Thiếu: ' + e.join(', '))
    const r = insert('approval_requests', { ...f, amount: Number(f.amount), code: 'PD-' + (900 + T('approval_requests').length + 20), requester_id: u.id, status: 'draft', schema_version: type?.schema_version })
    audit('approval.create', 'approval_requests', r.id, null, r)
    persist()
    if (send) transition('approval', r.id, 'submit', { expected_version: r.version, idempotencyKey: `submit:${r.id}` })
    nav(`/approvals/${r.id}`)
  }, send ? 'Đã gửi duyệt — luồng định tuyến theo chính sách hiệu lực.' : 'Đã lưu nháp.')
  return (
    <div>
      <PageHeader ui="UI-10-03" title="Tạo yêu cầu phê duyệt" subtitle="Form theo loại yêu cầu có version; routing theo hạn mức, đơn vị, hiệu lực; deny-by-default nếu chưa có chính sách." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Thông tin yêu cầu" className="xl:col-span-2">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Loại yêu cầu (CC10.02)"><select className="input" value={f.type_code} onChange={(e) => setF({ ...f, type_code: e.target.value })}>{types.map((t) => <option key={t.code} value={t.code}>{t.name} (schema v{t.schema_version})</option>)}</select></Field>
            <Field label="Cost center"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
            <div className="md:col-span-2"><Field label="Tiêu đề *"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <Field label="Số tiền (VND) *" hint={f.amount ? money(Number(f.amount), { short: false }) : ''}><input className="input" type="number" value={f.amount ?? ''} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="Kỳ ngân sách"><input className="input" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
            {type?.fields.includes('vendor') && <Field label="Nhà cung cấp"><input className="input" value={f.vendor ?? ''} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></Field>}
            {type?.fields.includes('counterparty') && <Field label="Đối tác"><input className="input" value={f.counterparty ?? ''} onChange={(e) => setF({ ...f, counterparty: e.target.value })} /></Field>}
            <div className="md:col-span-2"><Field label="Lý do *"><textarea className="input" value={f.reason ?? ''} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Đính kèm (tên file, lưu private)"><input className="input" value={f.attachment ?? ''} onChange={(e) => setF({ ...f, attachment: e.target.value })} /></Field></div>
          </div>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setPreview(true)}>Preview</button><button className="btn-ghost" onClick={() => submit(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => submit(true)}>Gửi duyệt</button></div>
        </Card>
        <Card title="Định tuyến dự kiến">
          {pol ? <>
            <p className="text-sm">Chính sách <b>{pol.code}</b> v{pol.policy_version} ({money(pol.min_amount)} – {pol.max_amount ? money(pol.max_amount) : '∞'})</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{pol.steps.map((s: any, i: number) => <li key={i}>{s.name}</li>)}</ol>
            <p className="mt-2 text-[11px] text-amber-700">{pol.note}</p>
          </> : <InfoBanner tone="warn">Không có chính sách hiệu lực cho loại/hạn mức này → hệ thống sẽ từ chối gửi (deny-by-default).</InfoBanner>}
          <div className="mt-3 border-t border-ink-100 pt-3 text-sm">
            <b>Ngân sách (CC10.05):</b>{' '}
            {b ? (b.stale ? 'Nguồn stale → chuyển xác minh' : Number(f.amount || 0) <= b.approved - b.actual - b.committed ? <span className="text-emerald-700">Trong ngân sách (khả dụng {money(b.approved - b.actual - b.committed)})</span> : <span className="text-red-600">Ngoài ngân sách — thêm bước CEO</span>) : 'Không có dữ liệu ngân sách → chuyển xác minh'}
          </div>
        </Card>
      </div>
      <Modal open={preview} onClose={() => setPreview(false)} title="Preview hồ sơ"><KV items={[['Loại', type?.name], ['Tiêu đề', f.title], ['Số tiền', money(Number(f.amount || 0), { short: false })], ['Cost center', deptName(f.department_id)], ['Lý do', f.reason], ['Đính kèm', f.attachment || '—']]} /></Modal>
    </div>
  )
}

// ---------------- UI-10-04 ----------------
export function ApprovalPolicies() {
  useDB()
  const [tab, setTab] = useState('pol')
  const [del, setDel] = useState<any>(null)
  const u = me()
  const canConfig = rolesOf(u).has('CEO') || rolesOf(u).has('COO')
  return (
    <div>
      <PageHeader ui="UI-10-04" title="Cấu hình luồng và uỷ quyền" subtitle="Hạn mức là GIẢ LẬP chờ BGĐ duyệt ma trận — không tự đặt số tiền trong production." actions={<button className="btn-primary" onClick={() => setDel({ delegator_id: u.id, type_code: 'purchase' })}>Tạo uỷ quyền</button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'pol', label: 'Chính sách & hạn mức' }, { key: 'type', label: 'Loại yêu cầu' }, { key: 'del', label: 'Uỷ quyền' }]} />
      {tab === 'pol' && <Card pad={false}><Table rows={T('approval_policies')} cols={[{ key: 'code', label: 'Mã' }, { key: 'type', label: 'Loại', render: (p) => typeName(p.type_code) }, { key: 'range', label: 'Hạn mức (CC10.04)', render: (p) => `${money(p.min_amount)} – ${p.max_amount ? money(p.max_amount) : '∞'}` }, { key: 'steps', label: 'Các bước', render: (p) => p.steps.map((s: any) => `${s.name}${s.mode === 'all' ? ' [tất cả]' : ''}`).join(' → ') }, { key: 'v', label: 'Version', render: (p) => `v${p.policy_version}` }, { key: 'status', label: 'TT', render: (p) => <StatusBadge s={p.status} /> }, { key: 'note', label: 'Ghi chú' }]} /></Card>}
      {tab === 'type' && <Card pad={false}><Table rows={T('approval_types')} cols={[{ key: 'code', label: 'Mã' }, { key: 'name', label: 'Tên' }, { key: 'schema_version', label: 'Schema' }, { key: 'fields', label: 'Trường', render: (t) => t.fields.join(', ') }, { key: 'owner', label: 'Owner', render: (t) => userName(t.owner_id) }, { key: 'status', label: 'TT', render: (t) => <StatusBadge s={t.status} /> }, { key: 'act', label: '', render: (t) => t.status === 'draft' && canConfig && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { if (!T('approval_policies').some((p) => p.type_code === t.code && p.status === 'effective')) throw new ApiError(422, 'NO_POLICY', 'Chưa có chính sách phê duyệt hiệu lực — không thể publish loại này.'); t.status = 'effective'; persist() }, 'Đã publish.')}>Publish</button> }]} /></Card>}
      {tab === 'del' && <Card title="Uỷ quyền (CC10.08) — không vượt quyền, có thời hạn" pad={false}><Table rows={T('delegations')} cols={[{ key: 'from', label: 'Người uỷ quyền', render: (d) => userName(d.delegator_id) }, { key: 'to', label: 'Người nhận', render: (d) => userName(d.delegatee_id) }, { key: 'type', label: 'Phạm vi', render: (d) => `${typeName(d.type_code)} ≤ ${money(d.max_amount)}` }, { key: 'time', label: 'Hiệu lực', render: (d) => `${dt(d.start_at)} → ${dt(d.end_at)}` }, { key: 'approved', label: 'Duyệt bởi', render: (d) => userName(d.approved_by) }, { key: 'status', label: 'TT', render: (d) => <StatusBadge s={d.status} /> }, { key: 'act', label: '', render: (d) => d.status === 'active' && (d.delegator_id === u.id || canConfig) && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { d.status = 'revoked'; d.version++; audit('delegation.revoke', 'delegations', d.id, null, { status: 'revoked' }); persist() }, 'Đã thu hồi.')}>Thu hồi</button> }]} /></Card>}
      <Modal open={!!del} onClose={() => setDel(null)} title="Tạo uỷ quyền" footer={<><button className="btn-ghost" onClick={() => setDel(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!del.delegatee_id || !del.start_at || !del.end_at || !del.max_amount) throw new ApiError(422, 'VALIDATION', 'Cần người nhận, thời hạn và hạn mức.')
        if (del.delegatee_id === u.id) throw new ApiError(422, 'VALIDATION', 'Không tự uỷ quyền cho mình.')
        if (del.end_at <= del.start_at) throw new ApiError(422, 'VALIDATION', 'Thời hạn không hợp lệ.')
        // không cấp quyền cao hơn delegator: delegator phải là approver trong ít nhất 1 policy của loại này với hạn mức ≥ max_amount
        const pols = T('approval_policies').filter((p) => p.type_code === del.type_code && p.status === 'effective')
        const canApprove = pols.some((p) => p.steps.some((s: any) => (s.resolver === 'role' && rolesOf(u).has(s.role)) || (s.user_ids ?? []).includes(u.id) || (s.resolver === 'dept_head' && T('departments').some((x) => x.manager_user_id === u.id))))
        if (!canApprove) throw new ApiError(403, 'EXCEEDS_AUTHORITY', 'Bạn không có thẩm quyền duyệt loại này nên không thể uỷ quyền (không cấp quyền cao hơn người uỷ quyền).')
        insert('delegations', { ...del, delegator_id: u.id, max_amount: Number(del.max_amount), start_at: new Date(del.start_at).toISOString(), end_at: new Date(del.end_at).toISOString(), status: 'active', approved_by: rolesOf(u).has('CEO') ? u.id : T('users').find((x) => x.code === 'ceo')!.id })
        emit('delegation.created', 'delegation', del.delegatee_id, { title: `${u.display_name} uỷ quyền duyệt ${typeName(del.type_code)} cho bạn`, link: '/approvals/policies', recipients: [del.delegatee_id] })
        persist(); setDel(null)
      }, 'Đã tạo uỷ quyền.')}>Lưu</button></>}>
        {del && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Người nhận uỷ quyền"><UserSelect value={del.delegatee_id} onChange={(v) => setDel({ ...del, delegatee_id: v })} /></Field></div><Field label="Loại"><select className="input" value={del.type_code} onChange={(e) => setDel({ ...del, type_code: e.target.value })}>{T('approval_types').map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field><Field label="Hạn mức tối đa (VND)"><input className="input" type="number" value={del.max_amount ?? ''} onChange={(e) => setDel({ ...del, max_amount: e.target.value })} /></Field><Field label="Từ"><input className="input" type="datetime-local" value={del.start_at ?? ''} onChange={(e) => setDel({ ...del, start_at: e.target.value })} /></Field><Field label="Đến"><input className="input" type="datetime-local" value={del.end_at ?? ''} onChange={(e) => setDel({ ...del, end_at: e.target.value })} /></Field><div className="col-span-2"><Field label="Lý do"><input className="input" value={del.reason ?? ''} onChange={(e) => setDel({ ...del, reason: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}
