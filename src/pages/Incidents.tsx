import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, CheckSquare, FileText, Plus, Search, ShieldCheck, Target } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, userName } from '../lib/rbac'
import { availableActions, transition } from '../lib/machines'
import { date, dt, money } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, BarRow, Card, Check, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, run, SearchChip, StatusBadge, Steps, Table, Timeline, UserSelect, Kv } from '../components/ui'
import { initials } from '../components/Layout'

const CAT: Record<string, string> = { quality: 'Chất lượng', operations: 'Vận hành', safety: 'An toàn', it: 'IT', customer: 'Khách hàng' }
const sevPill = (s: string) => s === 'critical' ? <Pill tone="red">Nghiêm trọng</Pill> : s === 'high' ? <Pill tone="amber">Cao</Pill> : <Pill tone="amber">Cần chú ý</Pill>
const incPill = (i: Rec) => i.status === 'investigating' ? <Pill tone="blue">Đang điều tra</Pill> : i.status === 'action' ? <Pill tone="blue">Đang CAPA</Pill> : i.status === 'contained' ? <Pill tone="blue">Đã khoanh vùng</Pill> : i.status === 'verified' || i.status === 'closed' ? <Pill tone="blue">Đã xác minh</Pill> : <Pill tone="amber">Mở</Pill>

// ---------------- UI-12-01 ----------------
export function IncidentList() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [f, setF] = useState<any>(null)
  const all = T('incidents').filter((i) => check('incident', 'read', i).ok || i.reporter_id === me().id)
  const rows = all.filter((i) => !q || `${i.code} ${i.title}`.toLowerCase().includes(q.toLowerCase()))
  const capa = T('capa_actions')
  const slaBy = Array.from(new Set(all.map((i) => i.department_id))).map((d) => { const xs = capa.filter((c) => all.find((i) => i.id === c.incident_id)?.department_id === d); return { id: d, name: deptName(d), v: xs.length ? (xs.filter((c) => c.evidence || Date.parse(c.due_at) > Date.now()).length / xs.length) * 100 : 100 } })
  return (
    <div>
      <PageHeader ui="UI-12-01" title="Sổ sự cố" subtitle="Sổ sự cố và hành động khắc phục" actions={<button className="btn-primary" onClick={() => setF({ category: 'quality', severity: 'high', occurred_at: new Date().toISOString().slice(0, 16) })}>Báo cáo sự cố</button>} />
      <KpiRow>
        <Kpi label="Sự cố mở" value={all.filter((i) => i.status !== 'closed').length} sub={`Tháng ${new Date().getMonth() + 1}`} />
        <Kpi label="Nghiêm trọng" value={all.filter((i) => i.severity === 'critical' && i.status !== 'closed').length} tone="red" sub="Ưu tiên" />
        <Kpi label="Đang CAPA" value={all.filter((i) => ['action', 'investigating'].includes(i.status)).length} sub="Cần theo dõi" />
        <Kpi label="Đã xác minh" value={all.filter((i) => ['verified', 'closed'].includes(i.status)).length} sub="Đã đóng" />
      </KpiRow>
      <Card title="Danh mục sự cố" pad={false} className="mb-4">
        <div className="px-[18px]"><Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm sự cố" /><FilterChip>Mức độ</FilterChip><FilterChip>Phòng ban</FilterChip><FilterChip>Trạng thái</FilterChip></Filters></div>
        <Table rows={rows} onRow={(i) => nav(`/incidents/${i.id}`)} cols={[{ key: 'title', label: 'Mã / Sự cố', render: (i) => `${i.code} · ${i.title.length > 44 ? i.title.slice(0, 44) + '…' : i.title}` }, { key: 's', label: 'Mức độ', render: (i) => sevPill(i.severity) }, { key: 'd', label: 'Đơn vị', render: (i) => deptName(i.department_id) }, { key: 'c', label: 'Containment', render: (i) => (i.containment ? (i.status === 'open' ? 'Đang xử lý' : 'Đã khoanh vùng') : 'Chưa có') }, { key: 'st', label: 'Trạng thái', render: incPill }]} />
      </Card>
      <Grid>
        <Card title="Quy trình sự cố"><Steps items={[{ icon: FileText, title: 'Tiếp nhận', sub: 'Reporter' }, { icon: ShieldCheck, title: 'Khoanh vùng', sub: 'Owner' }, { icon: Search, title: 'RCA', sub: 'Nguyên nhân' }, { icon: CheckSquare, title: 'CAPA', sub: 'Khắc phục' }, { icon: Target, title: 'Xác minh', sub: 'Verifier' }]} /></Card>
        <Card title="SLA theo dõi">{slaBy.map((s) => <BarRow key={s.id} label={s.name} value={s.v} />)}</Card>
      </Grid>
      <Modal open={!!f} onClose={() => setF(null)} title="Báo cáo sự cố" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        if (!f.title || !f.description || !f.department_id) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, mô tả, đơn vị.')
        const mgr = find('departments', f.department_id)?.manager_user_id
        const i = insert('incidents', { ...f, code: 'SC-' + String(T('incidents').length + 1).padStart(3, '0'), occurred_at: new Date(f.occurred_at).toISOString(), reporter_id: me().id, owner_id: mgr, status: 'open', events: [{ at: nowIso(), text: 'Ghi nhận sự cố', by: me().id }], five_why: ['', '', '', '', ''], root_cause_verified: false, affected_units: [f.department_id] })
        audit('incident.open', 'incidents', i.id, null, i)
        const coo = T('users').find((u) => u.code === 'coo')!.id, ceo = T('users').find((u) => u.code === 'ceo')!.id
        emit('incident.opened', 'incident', i.id, { title: `${f.severity === 'critical' ? 'CRITICAL: ' : ''}Sự cố mới: ${i.title}`, link: `/incidents/${i.id}`, recipients: f.severity === 'critical' ? [mgr, coo, ceo] : [mgr], severity: f.severity }); persist(); setF(null); nav(`/incidents/${i.id}`)
      }, 'Đã ghi nhận sự cố')}>Gửi</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tiêu đề *"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><Field label="Thời điểm"><input className="input" type="datetime-local" value={f.occurred_at} onChange={(e) => setF({ ...f, occurred_at: e.target.value })} /></Field><Field label="Nhóm"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Mức độ"><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}><option value="warning">Cảnh báo</option><option value="high">Cao</option><option value="critical">Nghiêm trọng</option></select></Field><Field label="Đơn vị chủ trì *"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field><div className="col-span-2"><Field label="Mô tả & phạm vi *"><textarea className="input" value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div><Field label="Bằng chứng ban đầu"><input className="input" value={f.evidence ?? ''} onChange={(e) => setF({ ...f, evidence: e.target.value })} /></Field><Field label="Liên kết cảnh báo"><select className="input" value={f.alert_id ?? ''} onChange={(e) => setF({ ...f, alert_id: e.target.value || null })}><option value="">—</option>{T('alerts').map((a) => <option key={a.id} value={a.id}>{a.code}</option>)}</select></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-12-02 ----------------
export function IncidentDetail() {
  useDB()
  const { id } = useParams()
  const inc = find('incidents', id)
  const [capa, setCapa] = useState<any>(null)
  if (!inc) return <Forbidden reason="Không tìm thấy sự cố." />
  if (!check('incident', 'read', inc).ok && inc.reporter_id !== me().id) return <Forbidden />
  const canEdit = check('incident', 'update', inc).ok && inc.status !== 'closed'
  const capas = T('capa_actions').filter((c) => c.incident_id === inc.id)
  const why = (inc.five_why ?? []).filter((w: string) => w)
  const save = () => { inc.version++; persist() }
  const closeAct = availableActions('incident', inc).find((a) => ['verify', 'close'].includes(a.code))
  return (
    <div>
      <PageHeader ui="UI-12-02" title="Điều tra và CAPA" subtitle={`${inc.code} · Điều tra nguyên nhân và CAPA`} actions={canEdit && <button className="btn-primary" onClick={() => setCapa({ kind: 'corrective' })}><Plus size={14} />Thêm CAPA</button>} />
      <Grid>
        <Col>
          <Card title="Điều tra sự cố">
            <div className="grid grid-cols-2 gap-4"><Kv label="Mã sự cố">{inc.code}</Kv><Kv label="Mức độ">{sevPill(inc.severity)}</Kv><Kv label="Owner">{deptName(inc.department_id)} · {userName(inc.owner_id)}</Kv><Kv label="Trạng thái">{incPill(inc)}</Kv></div>
            <div className="kicker mb-3 mt-5">Phân tích 5 Why</div>
            <Timeline items={[{ title: `1 · Vấn đề`, sub: inc.five_why?.[0] || inc.title }, ...[1, 2].map((i) => ({ title: `${i + 1} · Vì sao?`, sub: inc.five_why?.[i] || 'Chưa nhập', done: !!inc.five_why?.[i] })), { title: '4–5 · Nguyên nhân gốc', sub: inc.root_cause_verified ? `${inc.five_why?.[3] ?? ''} (đã xác minh)` : 'Chưa đủ bằng chứng', done: !!inc.root_cause_verified }]} />
            {canEdit && <details className="mt-3"><summary className="btn-ghost inline-flex h-8 cursor-pointer">Cập nhật 5 Why & RCA</summary><div className="mt-3 space-y-2">{[0, 1, 2, 3, 4].map((i) => <input key={i} className="input h-8" placeholder={`Why ${i + 1}`} value={inc.five_why?.[i] ?? ''} onChange={(e) => { (inc.five_why ??= ['', '', '', '', ''])[i] = e.target.value; persist() }} />)}<Field label="Dữ kiện"><textarea className="input" value={inc.facts ?? ''} onChange={(e) => { inc.facts = e.target.value; persist() }} /></Field><Field label="Khoanh vùng"><textarea className="input" value={inc.containment ?? ''} onChange={(e) => { inc.containment = e.target.value; persist() }} /></Field><label className="flex items-center gap-2 text-[12px]"><input type="checkbox" className="accent-[#2b6c47]" checked={!!inc.root_cause_verified} onChange={(e) => run(() => { if (e.target.checked && !inc.rca_evidence) { const ev = prompt('Bằng chứng xác minh nguyên nhân gốc:'); if (!ev) throw new ApiError(422, 'EVIDENCE_REQUIRED', 'Cần bằng chứng xác minh.'); inc.rca_evidence = ev } inc.root_cause_verified = e.target.checked; save() })} />Nguyên nhân gốc đã được xác minh</label></div></details>}
            <div className="mt-4"><InfoBanner tone="warn">Không khẳng định nguyên nhân khi chưa xác minh; MCC không giải phóng lô.</InfoBanner></div>
            <ActionBar entity="incident" rec={inc} />
          </Card>
          <Card title="CAPA" pad={false}><Table footer={false} rows={capas} empty="Chưa có CAPA." cols={[{ key: 'title', label: 'Hành động' }, { key: 'k', label: 'Loại', render: (c) => (c.kind === 'corrective' ? 'Khắc phục' : 'Phòng ngừa') }, { key: 'o', label: 'Owner', render: (c) => deptName(find('users', c.owner_id)?.department_id) }, { key: 'd', label: 'Hạn', render: (c) => <span className={Date.parse(c.due_at) < Date.now() && !c.evidence ? 'text-errc-fg' : ''}>{date(c.due_at).slice(0, 5)}</span> }, { key: 'e', label: 'Bằng chứng', render: (c) => (c.evidence ? <Pill tone="green">Có</Pill> : (c.owner_id === me().id || canEdit) ? <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => run(() => { const e = prompt('Bằng chứng hoàn thành:'); if (!e) return; c.evidence = e; c.status = 'done'; c.version++; audit('capa.evidence', 'capa_actions', c.id, null, { evidence: e }); persist() }, 'Đã ghi bằng chứng')}>Thêm</button> : <Pill tone="amber">Chưa có</Pill>) }]} /></Card>
        </Col>
        <Col>
          <Card title="Bằng chứng">
            <ListRow icon={FileText} title="Hồ sơ lô hàng" sub={`Nguồn QMS · theo quyền${inc.evidence ? ` · ${inc.evidence}` : ''}`} right={<Pill tone="blue">Đính kèm</Pill>} />
            <ListRow icon={FileText} tone="amber" title="Biên bản kiểm tra" sub={inc.rca_evidence ?? 'Chờ xác minh'} right={inc.rca_evidence ? <Pill tone="green">Đủ</Pill> : <Pill tone="amber">Cần bổ sung</Pill>} />
          </Card>
          <Card title="Kiểm tra hiệu quả">
            <Check checked={capas.length > 0 && capas.every((c) => c.evidence)} title="Có hành động khắc phục" sub={capas.length ? `${capas.filter((c) => c.evidence).length}/${capas.length} có bằng chứng` : 'Chưa có CAPA'} />
            <Check checked={['verified', 'closed'].includes(inc.status)} title="Verifier xác nhận" sub={inc.verifier_id ? `${userName(inc.verifier_id)} · ${['verified', 'closed'].includes(inc.status) ? 'đã xác nhận' : 'chưa có bằng chứng'}` : 'Chưa chỉ định'} />
            <Check checked={inc.status === 'closed'} title="Không tái diễn" sub="Theo dõi sau xử lý" />
            <button className="btn-ghost mt-3" disabled={!closeAct || !!closeAct.disabledReason} title={closeAct?.disabledReason ?? ''} onClick={() => run(() => transition('incident', inc.id, closeAct!.code, { expected_version: inc.version }), closeAct?.label)}>{closeAct?.code === 'close' ? 'Đóng sự cố' : 'Xác minh hiệu quả'}</button>
            {canEdit && <div className="mt-3"><Field label="Verifier (khác owner)"><UserSelect value={inc.verifier_id} onChange={(v) => run(() => { if (v === inc.owner_id) throw new ApiError(422, 'SOD', 'Verifier phải khác owner.'); inc.verifier_id = v; save() })} /></Field></div>}
          </Card>
          <Card title="Nhật ký"><History rec={inc} /></Card>
        </Col>
      </Grid>
      <Modal open={!!capa} onClose={() => setCapa(null)} title="Thêm CAPA" footer={<><button className="btn-ghost" onClick={() => setCapa(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!capa.title || !capa.owner_id || !capa.due_at || !capa.acceptance) throw new ApiError(422, 'VALIDATION', 'Cần nội dung, owner, hạn, tiêu chí.'); insert('capa_actions', { ...capa, incident_id: inc.id, due_at: new Date(capa.due_at).toISOString(), evidence: null, status: 'planned' }); persist(); setCapa(null) }, 'Đã thêm CAPA')}>Lưu</button></>}>
        {capa && <div className="space-y-3"><Field label="Loại"><select className="input" value={capa.kind} onChange={(e) => setCapa({ ...capa, kind: e.target.value })}><option value="corrective">Khắc phục</option><option value="preventive">Phòng ngừa</option></select></Field><Field label="Hành động *"><input className="input" value={capa.title ?? ''} onChange={(e) => setCapa({ ...capa, title: e.target.value })} /></Field><Field label="Owner *"><UserSelect value={capa.owner_id} onChange={(v) => setCapa({ ...capa, owner_id: v })} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Hạn *"><input className="input" type="date" value={capa.due_at ?? ''} onChange={(e) => setCapa({ ...capa, due_at: e.target.value })} /></Field><Field label="Tiêu chí nghiệm thu *"><input className="input" value={capa.acceptance ?? ''} onChange={(e) => setCapa({ ...capa, acceptance: e.target.value })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-12-03 ----------------
const ICOLS: [string, string, string[]][] = [['idea', 'Ý tưởng', ['proposed']], ['review', 'Review', ['approved']], ['pilot', 'Pilot', ['pilot', 'implemented']], ['verify', 'Xác minh', ['verified']]]
export function Improvements() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState<any>(null)
  const [sel, setSel] = useState<Rec | null>(null)
  const rows = T('improvements')
  return (
    <div>
      <PageHeader ui="UI-12-03" title="Không gian cải tiến" subtitle="Tiếp nhận, thử nghiệm và xác nhận giá trị cải tiến" actions={<button className="btn-primary" onClick={() => setF({ effort: 'S' })}><Plus size={14} />Đề xuất sáng kiến</button>} />
      <KpiRow>
        <Kpi label="Sáng kiến" value={rows.length} sub="Tổng danh mục" />
        <Kpi label="Đang review" value={rows.filter((r) => ['proposed', 'approved'].includes(r.status)).length} sub="Chờ đánh giá" />
        <Kpi label="Pilot" value={rows.filter((r) => ['pilot', 'implemented'].includes(r.status)).length} sub="Đang thử nghiệm" />
        <Kpi label="Đã xác minh" value={rows.filter((r) => r.status === 'verified').length} sub="Có evidence" />
      </KpiRow>
      <div className="mb-4 flex gap-3 overflow-x-auto pb-2">
        {ICOLS.map(([k, l, st]) => { const items = rows.filter((r) => st.includes(r.status)); return (
          <div key={k} className="min-h-[440px] w-[260px] shrink-0 rounded-card border border-brand-200 bg-[#e8f1ea] p-2.5 xl:flex-1">
            <div className="mb-2.5 flex justify-between px-1 text-[12.5px] font-semibold"><span>{l}</span><span className="text-ink-500">{items.length}</span></div>
            <div className="space-y-2.5">{items.map((r) => (
              <button key={r.id} onClick={() => setSel(r)} className="block w-full rounded-lg border border-ink-200 bg-white p-3 text-left hover:border-brand-400">
                <div className="text-[10.5px] text-ink-500">{r.code}</div><div className="mt-1 text-[12.5px] font-semibold">{r.title}</div>
                <div className="mt-2.5">{r.status === 'proposed' ? <Pill tone="amber">Bản nháp</Pill> : r.status === 'approved' ? <Pill tone="amber">Chờ duyệt</Pill> : r.status === 'pilot' ? <Pill tone="blue">Đang thử nghiệm</Pill> : r.status === 'implemented' ? <Pill tone="blue">Đang thực hiện</Pill> : <Pill tone="green">Đã xác nhận</Pill>}</div>
                <div className="mt-3 flex items-center justify-between text-[10.5px] text-ink-500"><span className="grid h-6 w-6 place-items-center rounded-full bg-brand-100 text-[9px] font-bold text-brand-800">{initials(userName(r.owner_id)).slice(0, 2)}</span><span>{find('departments', find('users', r.owner_id)?.department_id)?.code}</span><span>{date(r.created_at).slice(0, 5)}</span></div>
              </button>))}</div>
          </div>) })}
      </div>
      <InfoBanner>Lợi ích được ghi nhận sau khi so với baseline và xác nhận bằng chứng.</InfoBanner>
      <Modal open={!!sel} onClose={() => setSel(null)} wide title={sel ? `${sel.code} · ${sel.title}` : ''} footer={<button className="btn-ghost" onClick={() => setSel(null)}>Đóng</button>}>
        {sel && (() => { const r = find('improvements', sel.id)!; return <div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3"><Kv label="Vấn đề">{r.problem}</Kv><Kv label="Lợi ích kỳ vọng">{r.benefit}</Kv><Kv label="Effort">{r.effort}</Kv><Kv label="Người đề xuất">{userName(r.created_by)}</Kv><Kv label="Owner">{userName(r.owner_id)}</Kv><Kv label="Chi phí">{money(r.cost)}</Kv><Kv label="Baseline → actual">{r.baseline_value ?? '—'} → {r.actual_value ?? 'chưa đo'} {r.unit}</Kv><Kv label="Việc thí điểm">{r.task_id ? <Link className="text-brand-600 hover:underline" to={`/tasks/${r.task_id}`}>{find('tasks', r.task_id)?.code}</Link> : '—'}</Kv></div>
          <div className="mt-4 flex flex-wrap gap-2"><ActionBar entity="improvement" rec={r} />{r.status === 'implemented' && r.actual_value == null && <button className="btn-ghost" onClick={() => run(() => { const v = prompt(`Số đo thực tế (${r.unit}):`); if (v === null || v === '' || Number.isNaN(Number(v))) throw new ApiError(422, 'VALIDATION', 'Cần số đo.'); r.actual_value = Number(v); r.version++; persist() }, 'Đã ghi số đo')}>Ghi số đo thực tế</button>}{r.status === 'approved' && !r.task_id && <button className="btn-ghost" onClick={() => run(() => { const t = insert('tasks', { code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), title: `Thí điểm: ${r.title}`, department_id: find('users', r.owner_id)?.department_id, owner_id: r.owner_id, reviewer_id: T('users').find((u) => u.code === 'coo')!.id, status: 'draft', priority: 'P2', due_at: new Date(Date.now() + 21 * 864e5).toISOString(), acceptance: [{ text: 'Báo cáo kết quả thí điểm', required: true, evidence: null }], contributors: [], source: { type: 'improvement', id: r.id, label: r.code } }); r.task_id = t.id; persist(); nav(`/tasks/${t.id}`) }, 'Đã tạo việc thí điểm')}>Tạo việc thí điểm</button>}</div>
        </div> })()}
      </Modal>
      <Modal open={!!f} onClose={() => setF(null)} title="Đề xuất sáng kiến" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!f.title || !f.problem || !f.benefit) throw new ApiError(422, 'VALIDATION', 'Cần tên, vấn đề, lợi ích.'); insert('improvements', { ...f, code: 'CT-' + String(T('improvements').length + 1).padStart(2, '0'), status: 'proposed', owner_id: f.owner_id ?? me().id, baseline_value: f.baseline_value ? Number(f.baseline_value) : null, actual_value: null, cost: Number(f.cost || 0) }); persist(); setF(null) }, 'Đã gửi đề xuất')}>Gửi</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên sáng kiến *"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><div className="col-span-2"><Field label="Vấn đề *"><textarea className="input" value={f.problem ?? ''} onChange={(e) => setF({ ...f, problem: e.target.value })} /></Field></div><Field label="Lợi ích kỳ vọng *"><input className="input" value={f.benefit ?? ''} onChange={(e) => setF({ ...f, benefit: e.target.value })} /></Field><Field label="Effort"><select className="input" value={f.effort} onChange={(e) => setF({ ...f, effort: e.target.value })}><option>S</option><option>M</option><option>L</option></select></Field><Field label="Baseline"><input className="input" type="number" value={f.baseline_value ?? ''} onChange={(e) => setF({ ...f, baseline_value: e.target.value })} /></Field><Field label="Đơn vị đo"><input className="input" value={f.unit ?? ''} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field><Field label="Chi phí dự kiến"><input className="input" type="number" value={f.cost ?? ''} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field><Field label="Owner"><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} /></Field></div>}
      </Modal>
    </div>
  )
}
