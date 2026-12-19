import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, scoped, userName, activeUsers } from '../lib/rbac'
import { dt, money } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, SevBadge, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

const CAT: Record<string, string> = { quality: 'Chất lượng', operations: 'Vận hành', safety: 'An toàn', it: 'IT', customer: 'Khách hàng' }

// ---------------- UI-12-01 ----------------
export function IncidentList() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState<any>(null)
  const rows = T('incidents').filter((i) => check('incident', 'read', i).ok || i.reporter_id === me().id)
  return (
    <div>
      <PageHeader ui="UI-12-01" title="Sổ sự cố" subtitle="MCC không tự giải phóng lô hàng — nghiệp vụ QAQC ở hệ thống nguồn; MCC theo dõi trách nhiệm và bằng chứng." actions={<button className="btn-primary" onClick={() => setF({ category: 'quality', severity: 'high', occurred_at: new Date().toISOString().slice(0, 16), affected_units: [] })}>Báo sự cố</button>} />
      <Card pad={false}>
        <Table rows={rows} onRow={(i) => nav(`/incidents/${i.id}`)} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Sự cố' }, { key: 'cat', label: 'Nhóm', render: (i) => CAT[i.category] }, { key: 'severity', label: 'Mức', render: (i) => <SevBadge s={i.severity} /> }, { key: 'owner', label: 'Owner', render: (i) => userName(i.owner_id) }, { key: 'occurred_at', label: 'Xảy ra', render: (i) => dt(i.occurred_at), sort: (i) => i.occurred_at }, { key: 'capa', label: 'CAPA', render: (i) => { const c = T('capa_actions').filter((x) => x.incident_id === i.id); return c.length ? `${c.filter((x) => x.evidence).length}/${c.length} có bằng chứng` : '—' } }, { key: 'status', label: 'TT', render: (i) => <StatusBadge s={i.status} /> }]} />
      </Card>
      <Modal open={!!f} onClose={() => setF(null)} title="Đăng ký sự cố (CC12.01, CC12.02)" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        if (!f.title || !f.description || !f.department_id) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề, mô tả, đơn vị.')
        const mgr = find('departments', f.department_id)?.manager_user_id
        const i = insert('incidents', { ...f, code: 'SC-' + (400 + T('incidents').length + 13), occurred_at: new Date(f.occurred_at).toISOString(), reporter_id: me().id, owner_id: mgr, status: 'open', events: [{ at: nowIso(), text: 'Ghi nhận sự cố', by: me().id }], five_why: ['', '', '', '', ''], root_cause_verified: false, affected_units: f.affected_units.length ? f.affected_units : [f.department_id] })
        audit('incident.open', 'incidents', i.id, null, i)
        const coo = T('users').find((u) => u.code === 'coo')!.id, ceo = T('users').find((u) => u.code === 'ceo')!.id
        emit('incident.opened', 'incident', i.id, { title: `${f.severity === 'critical' ? 'CRITICAL: ' : ''}Sự cố mới: ${i.title}`, link: `/incidents/${i.id}`, recipients: f.severity === 'critical' ? [mgr, coo, ceo] : [mgr], severity: f.severity })
        persist(); setF(null); nav(`/incidents/${i.id}`)
      }, f?.severity === 'critical' ? 'Đã ghi nhận — thông báo trực tiếp ngay cho trưởng đơn vị, COO, CEO.' : 'Đã ghi nhận sự cố.')}>Gửi</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tiêu đề"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><Field label="Thời điểm"><input className="input" type="datetime-local" value={f.occurred_at} onChange={(e) => setF({ ...f, occurred_at: e.target.value })} /></Field><Field label="Nhóm"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="Mức độ"><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}><option value="info">Thông tin</option><option value="warning">Cảnh báo</option><option value="high">Cao</option><option value="critical">Nghiêm trọng</option></select></Field><Field label="Đơn vị chủ trì"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /></Field><div className="col-span-2"><Field label="Mô tả & phạm vi"><textarea className="input" value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field></div><div className="col-span-2"><Field label="Bằng chứng ban đầu"><input className="input" value={f.evidence ?? ''} onChange={(e) => setF({ ...f, evidence: e.target.value })} /></Field></div><Field label="Liên kết cảnh báo"><select className="input" value={f.alert_id ?? ''} onChange={(e) => setF({ ...f, alert_id: e.target.value || null })}><option value="">—</option>{T('alerts').map((a) => <option key={a.id} value={a.id}>{a.code} {a.title.slice(0, 40)}</option>)}</select></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-12-02 ----------------
export function IncidentDetail() {
  useDB()
  const { id } = useParams()
  const inc = find('incidents', id)
  const [tab, setTab] = useState('main')
  const [capa, setCapa] = useState<any>(null)
  if (!inc) return <Empty />
  if (!check('incident', 'read', inc).ok && inc.reporter_id !== me().id) return <Forbidden />
  const canEdit = check('incident', 'update', inc).ok && inc.status !== 'closed'
  const capas = T('capa_actions').filter((c) => c.incident_id === inc.id)
  const save = () => { inc.version++; persist() }
  return (
    <div>
      <PageHeader ui="UI-12-02" title={inc.title} subtitle={`${inc.code} · ${CAT[inc.category]} · báo bởi ${userName(inc.reporter_id)} · ${dt(inc.occurred_at)}`} actions={<><SevBadge s={inc.severity} /><StatusBadge s={inc.status} /></>} />
      {inc.category === 'quality' && <InfoBanner tone="warn">Trạng thái lô: <b>{inc.lot_release === 'blocked_in_source' ? 'Đang chặn tại hệ thống QMS/WMS (nguồn)' : 'Theo hệ thống nguồn'}</b>. MCC KHÔNG có chức năng giải phóng lô.</InfoBanner>}
      <Card className="mb-4" title="Trạng thái (CC12.04)"><ActionBar entity="incident" rec={inc} /></Card>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'main', label: 'Phân công & khoanh vùng' }, { key: 'rca', label: 'RCA 5 Why' }, { key: 'capa', label: `CAPA (${capas.length})` }, { key: 'log', label: 'Nhật ký' }]} />
      {tab === 'main' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Phân công (CC12.03)">
            <div className="space-y-3">
              <Field label="Owner"><UserSelect value={inc.owner_id} onChange={(v) => { if (!canEdit) return; audit('incident.assign', 'incidents', inc.id, { owner_id: inc.owner_id }, { owner_id: v }); inc.owner_id = v; save() }} /></Field>
              <Field label="Verifier (khác owner)"><UserSelect value={inc.verifier_id} onChange={(v) => { if (!canEdit) return; if (v === inc.owner_id) return toast('err', 'Verifier phải khác owner.', '422 SOD'); inc.verifier_id = v; save() }} /></Field>
              <Field label="Nhóm phản ứng"><div className="text-sm">{(inc.response_team ?? []).map(userName).join(', ') || '—'}</div></Field>
              <KV items={[['Đơn vị bị ảnh hưởng', (inc.affected_units ?? []).map(deptName).join(', ')], ['Cảnh báo liên kết', inc.alert_id ? <Link className="link" to={`/risks/alerts/${inc.alert_id}`}>{find('alerts', inc.alert_id)?.code}</Link> : '—']]} />
            </div>
          </Card>
          <Card title="Khoanh vùng">
            <Field label="Hành động khoanh vùng"><textarea className="input min-h-24" disabled={!canEdit} value={inc.containment ?? ''} onChange={(e) => { inc.containment = e.target.value; persist() }} /></Field>
            <p className="mt-2 text-sm text-ink-600">{inc.description}</p>
          </Card>
        </div>
      )}
      {tab === 'rca' && (
        <Card title="Phân tích nguyên nhân gốc — 5 Why (CC12.05)">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <Field label="Dữ kiện"><textarea className="input" disabled={!canEdit} value={inc.facts ?? ''} onChange={(e) => { inc.facts = e.target.value; persist() }} /></Field>
            <Field label="Giả thuyết"><textarea className="input" disabled={!canEdit} value={inc.hypotheses ?? ''} onChange={(e) => { inc.hypotheses = e.target.value; persist() }} /></Field>
          </div>
          <ol className="mt-3 space-y-2">{(inc.five_why ?? ['', '', '', '', '']).map((w: string, i: number) => <li key={i} className="flex items-center gap-2"><span className="w-16 text-xs font-semibold text-ink-500">Why {i + 1}</span><input className="input" disabled={!canEdit} value={w} onChange={(e) => { inc.five_why[i] = e.target.value; persist() }} /></li>)}</ol>
          <div className="mt-3 flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit} checked={!!inc.root_cause_verified} onChange={(e) => run(() => { if (e.target.checked && !inc.rca_evidence) { const ev = prompt('Bằng chứng xác minh nguyên nhân gốc:'); if (!ev) throw new ApiError(422, 'EVIDENCE_REQUIRED', 'Cần bằng chứng xác minh.'); inc.rca_evidence = ev } inc.root_cause_verified = e.target.checked; save() })} />Nguyên nhân gốc đã được xác minh</label>
            {inc.rca_evidence && <span className="text-xs text-ink-500">Bằng chứng: {inc.rca_evidence}</span>}
          </div>
        </Card>
      )}
      {tab === 'capa' && (
        <Card title="CAPA (CC12.06) — kiểm tra hiệu quả bởi verifier (CC12.07)" actions={canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setCapa({ kind: 'corrective' })}>+ CAPA</button>} pad={false}>
          <Table rows={capas} cols={[{ key: 'kind', label: 'Loại', render: (c) => (c.kind === 'corrective' ? 'Khắc phục' : 'Phòng ngừa') }, { key: 'title', label: 'Hành động' }, { key: 'owner', label: 'Owner', render: (c) => userName(c.owner_id) }, { key: 'due', label: 'Hạn', render: (c) => <span className={Date.parse(c.due_at) < Date.now() && !c.evidence ? 'text-red-600' : ''}>{dt(c.due_at)}{Date.parse(c.due_at) < Date.now() && !c.evidence && ' · trễ'}</span> }, { key: 'acceptance', label: 'Tiêu chí' }, { key: 'evidence', label: 'Bằng chứng', render: (c) => c.evidence ?? <span className="text-amber-700">Chưa có</span> }, { key: 'act', label: '', render: (c) => !c.evidence && (c.owner_id === me().id || canEdit) && <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => run(() => { const e = prompt('Bằng chứng hoàn thành:'); if (!e) return; c.evidence = e; c.status = 'done'; c.version++; audit('capa.evidence', 'capa_actions', c.id, null, { evidence: e }); persist() }, 'Đã ghi bằng chứng.')}>Thêm bằng chứng</button> }]} />
        </Card>
      )}
      {tab === 'log' && <Card><ul className="mb-4 space-y-1 text-sm">{(inc.events ?? []).map((e: any, i: number) => <li key={i}>{dt(e.at)} · {userName(e.by)} · {e.text}</li>)}</ul><History rec={inc} /></Card>}
      <Modal open={!!capa} onClose={() => setCapa(null)} title="Thêm CAPA" footer={<><button className="btn-ghost" onClick={() => setCapa(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!capa.title || !capa.owner_id || !capa.due_at || !capa.acceptance) throw new ApiError(422, 'VALIDATION', 'Cần nội dung, owner, hạn, tiêu chí.'); insert('capa_actions', { ...capa, incident_id: inc.id, due_at: new Date(capa.due_at).toISOString(), evidence: null, status: 'planned' }); persist(); setCapa(null) }, 'Đã thêm CAPA.')}>Lưu</button></>}>
        {capa && <div className="space-y-3"><Field label="Loại"><select className="input" value={capa.kind} onChange={(e) => setCapa({ ...capa, kind: e.target.value })}><option value="corrective">Khắc phục</option><option value="preventive">Phòng ngừa</option></select></Field><Field label="Hành động"><input className="input" value={capa.title ?? ''} onChange={(e) => setCapa({ ...capa, title: e.target.value })} /></Field><Field label="Owner"><UserSelect value={capa.owner_id} onChange={(v) => setCapa({ ...capa, owner_id: v })} /></Field><Field label="Hạn"><input className="input" type="date" value={capa.due_at ?? ''} onChange={(e) => setCapa({ ...capa, due_at: e.target.value })} /></Field><Field label="Tiêu chí nghiệm thu"><input className="input" value={capa.acceptance ?? ''} onChange={(e) => setCapa({ ...capa, acceptance: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-12-03 ----------------
export function Improvements() {
  useDB()
  const [f, setF] = useState<any>(null)
  const rows = T('improvements')
  return (
    <div>
      <PageHeader ui="UI-12-03" title="Không gian cải tiến" subtitle="Đề xuất → duyệt phạm vi → thí điểm → triển khai → xác nhận giá trị bằng số đo thực, không tự nhận lợi ích." actions={<button className="btn-primary" onClick={() => setF({ effort: 'S' })}>Đề xuất sáng kiến</button>} />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {rows.map((r) => (
          <Card key={r.id} title={<span>{r.code} · {r.title}</span>} actions={<StatusBadge s={r.status} />}>
            <KV items={[['Vấn đề', r.problem], ['Lợi ích kỳ vọng', r.benefit], ['Effort', r.effort], ['Người đề xuất', userName(r.created_by)], ['Owner triển khai', userName(r.owner_id)], ['Chi phí', money(r.cost)], ['Baseline → actual (CC12.10)', `${r.baseline_value ?? '—'} → ${r.actual_value ?? 'chưa đo'} ${r.unit ?? ''}`], ['Liên kết việc/dự án (CC12.09)', r.task_id ? <Link className="link" to={`/tasks/${r.task_id}`}>{find('tasks', r.task_id)?.code}</Link> : '—']]} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ActionBar entity="improvement" rec={r} />
              {r.status === 'implemented' && r.actual_value == null && <button className="btn-ghost" onClick={() => run(() => { const v = prompt(`Số đo thực tế (${r.unit}):`); if (v === null || v === '' || Number.isNaN(Number(v))) throw new ApiError(422, 'VALIDATION', 'Cần số đo.'); r.actual_value = Number(v); r.version++; persist() }, 'Đã ghi số đo.')}>Ghi số đo thực tế</button>}
              {r.status === 'approved' && !r.task_id && <button className="btn-ghost" onClick={() => run(() => { const t = insert('tasks', { code: 'T-' + (1000 + T('tasks').length + 1), title: `Thí điểm: ${r.title}`, department_id: find('users', r.owner_id)?.department_id, owner_id: r.owner_id, reviewer_id: T('users').find((u) => u.code === 'coo')!.id, status: 'draft', priority: 'P2', due_at: new Date(Date.now() + 21 * 864e5).toISOString(), acceptance: [{ text: 'Báo cáo kết quả thí điểm', required: true, evidence: null }], contributors: [], source: { type: 'improvement', id: r.id, label: r.code } }); r.task_id = t.id; persist() }, 'Đã tạo việc thí điểm.')}>Tạo việc thí điểm</button>}
            </div>
          </Card>
        ))}
      </div>
      <Modal open={!!f} onClose={() => setF(null)} title="Đề xuất sáng kiến (CC12.08)" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!f.title || !f.problem || !f.benefit) throw new ApiError(422, 'VALIDATION', 'Cần tên, vấn đề, lợi ích.'); insert('improvements', { ...f, code: 'CT-' + (21 + T('improvements').length), status: 'proposed', owner_id: f.owner_id ?? me().id, baseline_value: f.baseline_value ? Number(f.baseline_value) : null, actual_value: null, cost: Number(f.cost || 0) }); persist(); setF(null) }, 'Đã gửi đề xuất.')}>Gửi</button></>}>
        {f && <div className="grid grid-cols-2 gap-3"><div className="col-span-2"><Field label="Tên sáng kiến"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div><div className="col-span-2"><Field label="Vấn đề"><textarea className="input" value={f.problem ?? ''} onChange={(e) => setF({ ...f, problem: e.target.value })} /></Field></div><Field label="Lợi ích kỳ vọng"><input className="input" value={f.benefit ?? ''} onChange={(e) => setF({ ...f, benefit: e.target.value })} /></Field><Field label="Effort"><select className="input" value={f.effort} onChange={(e) => setF({ ...f, effort: e.target.value })}><option>S</option><option>M</option><option>L</option></select></Field><Field label="Baseline"><input className="input" type="number" value={f.baseline_value ?? ''} onChange={(e) => setF({ ...f, baseline_value: e.target.value })} /></Field><Field label="Đơn vị đo"><input className="input" value={f.unit ?? ''} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field><Field label="Chi phí dự kiến"><input className="input" type="number" value={f.cost ?? ''} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field><Field label="Owner đề xuất"><UserSelect value={f.owner_id} onChange={(v) => setF({ ...f, owner_id: v })} /></Field></div>}
      </Modal>
    </div>
  )
}
