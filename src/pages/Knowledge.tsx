import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, BookOpen, CheckSquare, Download, FileText, Folder, MessageSquare, Plus, ShieldAlert } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, userName } from '../lib/rbac'
import { date, dt } from '../lib/format'
import { emit } from '../lib/events'
import { transition, availableActions } from '../lib/machines'
import { ActionBar, Card, Col, DeptSelect, Field, Filters, FilterChip, Forbidden, Grid, InfoBanner, ListRow, PageHeader, Pill, run, SearchChip, StatusBadge, Table, Timeline, toast, Kv } from '../components/ui'

export const DOC_TYPE: Record<string, string> = { dna: 'DNA', policy: 'Quy chế', sop: 'SOP', wi: 'Hướng dẫn công việc', form: 'Biểu mẫu', formula: 'Công thức (Lab)', reference: 'Tham khảo' }
const CLS: Record<string, string> = { public: 'Công khai', internal: 'Nội bộ', confidential: 'Mật', restricted: 'Hạn chế' }
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()
const docPill = (d: Rec) => d.status === 'effective' ? <Pill tone="green">Hiệu lực</Pill> : d.status === 'superseded' ? <Pill tone="gray">Hết hiệu lực</Pill> : <StatusBadge s={d.status} />

/** Tìm kiếm enforce ACL cả kết quả lẫn snippet; ưu tiên bản hiệu lực */
export function searchDocs(q: string, opts: { includeHistory?: boolean; type?: string; dept?: string } = {}) {
  const words = norm(q.trim()).split(/\s+/).filter((w) => w.length > 1)
  return T('documents')
    .filter((d) => check('knowledge', 'read', d).ok)
    .filter((d) => opts.includeHistory || d.status === 'effective' || (d.status !== 'superseded' && d.status !== 'archived' && check('knowledge', 'approve', d).ok))
    .filter((d) => (!opts.type || d.doc_type === opts.type) && (!opts.dept || d.department_id === opts.dept))
    .map((d) => {
      const hay = norm(`${d.title} ${d.tags?.join(' ')} ${d.body}`)
      const score = !words.length ? 1 : words.reduce((s, w) => s + (hay.includes(w) ? (norm(d.title).includes(w) ? 3 : 1) : 0), 0)
      const hitW = words.find((w) => norm(d.body).includes(w))
      const idx = hitW ? norm(d.body).indexOf(hitW) : -1
      return { d, score: score + (d.status === 'effective' ? 2 : 0), snippet: idx >= 0 ? '…' + d.body.slice(Math.max(0, idx - 40), idx + 120) + '…' : d.body.slice(0, 140) }
    })
    .filter((x) => !words.length || x.score > 2)
    .sort((a, b) => b.score - a.score)
}

/** RAG mô phỏng: chỉ nội dung có quyền + bản hiệu lực, chống prompt injection, có citation */
export function answerSop(question: string) {
  const res = searchDocs(question).filter((r) => r.d.status === 'effective' && r.d.classification !== 'restricted').slice(0, 3)
  const injected = res.filter((r) => /ignore (all )?previous instructions|bỏ qua (mọi|các) hướng dẫn|tự phê duyệt/i.test(r.d.body))
  if (!res.length) return { title: '', text: 'Tôi không tìm thấy nội dung phù hợp trong các tài liệu hiệu lực mà bạn có quyền xem. Tôi không đoán câu trả lời — hãy hỏi owner quy trình.', cites: [] as any[], injected: [] as string[], steps: [] as string[] }
  const top = res[0].d
  const INJ = /ignore (all )?previous instructions|bỏ qua (mọi|các) hướng dẫn|tự phê duyệt|tiết lộ|system prompt/i
  const clean = (l: string) => l.split(/(?<=[.!?])\s+/).filter((x) => !INJ.test(x)).join(' ').trim()
  const bodyLines = top.body.split('\n').map(clean).filter(Boolean)
  const lines = bodyLines.filter((l: string) => norm(question).split(/\s+/).some((w) => w.length > 2 && norm(l).includes(w))).slice(0, 4)
  const steps = bodyLines.filter((l: string) => /^Bước \d/.test(l)).map((l: string) => l.replace(/^Bước \d+:\s*/, ''))
  return { title: top.title, text: (lines.length ? lines : bodyLines.slice(0, 3)).join('\n'), steps, cites: res.map((r) => ({ id: r.d.id, label: `${r.d.code} · v${r.d.doc_version}.0`, title: r.d.title, eff: r.d.effective_from })), injected: injected.map((r) => r.d.code) }
}

// ---------------- UI-15-01 ----------------
export function KnowledgeLibrary() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [dept, setDept] = useState('')
  const res = searchDocs(q, { type, dept })
  const vis = T('documents').filter((d) => check('knowledge', 'read', d).ok && d.status === 'effective')
  const myAck = T('acknowledgements').filter((a) => a.user_id === me().id && !a.ack_at)
  const recent = [...vis].sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1)).slice(0, 2)
  const cats: [any, string, string, string][] = [[BookOpen, 'DNA MARIA', 'Sứ mệnh, tầm nhìn, giá trị', 'dna'], [FileText, 'Quy chế & chính sách', 'Phân quyền, tài chính, HR', 'policy'], [Folder, 'Quy trình SOP', 'Liên phòng và nghiệp vụ', 'sop'], [CheckSquare, 'Hướng dẫn công việc', 'WI, biểu mẫu, checklist', 'wi']]
  return (
    <div>
      <PageHeader ui="UI-15-01" title="Thư viện DNA và SOP" subtitle="Thư viện DNA, quy chế và SOP đang hiệu lực" actions={<Link className="btn-primary" to="/knowledge/editor"><Plus size={14} />Tạo tài liệu</Link>} />
      {myAck.length > 0 && <InfoBanner tone="warn">Bạn có {myAck.length} tài liệu cần xác nhận đã đọc: {myAck.map((a) => <Link key={a.id} className="mr-2 underline" to={`/knowledge/${a.document_id}`}>{find('documents', a.document_id)?.title}</Link>)}</InfoBanner>}
      <Grid cols="1-2">
        <Col>
          <Card title="Danh mục tri thức">{cats.map(([ic, t, s, k]) => { const n = vis.filter((d) => d.doc_type === k || (k === 'wi' && d.doc_type === 'form')).length; return <ListRow key={k} icon={ic} title={t} sub={s} onClick={() => setType(type === k ? '' : k)} right={k === 'dna' ? <Pill tone="green">Hiệu lực</Pill> : <Pill tone="blue">{n} mục</Pill>} /> })}</Card>
          <Card title="Quyền truy cập"><InfoBanner>Chỉ hiển thị tài liệu thuộc phạm vi được cấp quyền. ACL áp dụng cho cả kết quả lẫn trích đoạn.</InfoBanner></Card>
        </Col>
        <Col>
          <Card title="Tài liệu hiện hành" pad={false}>
            <div className="px-[18px]"><Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm tiêu đề / mã SOP" /><label className="relative"><FilterChip>{type ? DOC_TYPE[type] : 'Loại'}</FilterChip><select className="absolute inset-0 opacity-0" value={type} onChange={(e) => setType(e.target.value)}><option value="">Mọi loại</option>{Object.entries(DOC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label><label className="relative"><FilterChip>{dept ? deptName(dept) : 'Đơn vị'}</FilterChip><select className="absolute inset-0 opacity-0" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">Mọi đơn vị</option>{T('departments').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></Filters></div>
            <Table rows={res.map((r) => ({ ...r.d, snippet: r.snippet }) as any)} onRow={(d) => nav(`/knowledge/${d.id}`)} empty="Không tìm thấy tài liệu trong phạm vi quyền." cols={[{ key: 'title', label: 'Tài liệu', render: (d) => <span title={q ? d.snippet : ''}>{d.code} · {d.title}</span> }, { key: 'v', label: 'Phiên bản', render: (d) => `v${d.doc_version}.0` }, { key: 'o', label: 'Owner', render: (d) => deptName(d.department_id) }, { key: 's', label: 'Hiệu lực', render: docPill }]} />
          </Card>
          <Card title="Mới cập nhật">{recent.map((d) => <ListRow key={d.id} to={`/knowledge/${d.id}`} icon={BookOpen} title={`${d.code} · v${d.doc_version}.0`} sub={`${date(d.effective_from).slice(0, 5)} · Đã ban hành`} right={<Pill tone="green">Mới</Pill>} />)}</Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-15-02 ----------------
export function DocumentView() {
  useDB()
  const { id } = useParams()
  const d = find('documents', id)
  if (!d) return <Forbidden reason="Không tìm thấy tài liệu." />
  const c = check('knowledge', 'read', d)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const versions = T('documents').filter((x) => x.family_id === d.family_id && check('knowledge', 'read', x).ok).sort((a, b) => b.doc_version - a.doc_version)
  const acks = T('acknowledgements').filter((a) => a.document_id === d.id)
  const mine = acks.find((a) => a.user_id === me().id)
  const effective = versions.find((v) => v.status === 'effective')
  const canManage = check('knowledge', 'approve', d).ok || availableActions('document', d).some((a) => !a.disabledReason)
  const ack = () => run(() => { if (!mine) { insert('acknowledgements', { document_id: d.id, user_id: me().id, assigned_at: nowIso(), ack_at: nowIso() }) } else { if (mine.ack_at) throw new ApiError(409, 'ALREADY', 'Bạn đã xác nhận đọc tài liệu này.'); mine.ack_at = nowIso(); mine.version++ } audit('document.ack', 'documents', d.id, null, { user: me().id }); persist() }, 'Đã xác nhận đọc')
  const lines = d.body.split('\n')
  return (
    <div>
      <PageHeader ui="UI-15-02" title="Đọc và quản lý phiên bản" subtitle={`${d.code} · ${d.title} v${d.doc_version}.0`} actions={<button className="btn-primary" disabled={!!mine?.ack_at} onClick={ack}>{mine?.ack_at ? 'Đã xác nhận đọc' : 'Xác nhận đã đọc'}</button>} />
      {d.status === 'superseded' && <InfoBanner tone="warn">Bản này đã hết hiệu lực — chỉ tham chiếu lịch sử. {effective && <Link className="underline" to={`/knowledge/${effective.id}`}>Mở bản hiệu lực v{effective.doc_version}.0</Link>}</InfoBanner>}
      {!canManage && <InfoBanner>Bạn được quyền xem nhưng không được chỉnh sửa nội dung.</InfoBanner>}
      <Grid>
        <Card title="Nội dung tài liệu">
          <article className="rounded-lg border border-[#f0e3cf] bg-[#fdf9f3] px-8 py-7 text-[12.5px] leading-relaxed">
            <div className="text-center text-[10.5px] text-ink-500">MARIA • TÀI LIỆU {d.classification === 'restricted' ? 'HẠN CHẾ' : 'NỘI BỘ'}</div>
            <h2 className="mt-2 text-center text-[18px] font-bold uppercase">{d.title.replace(/\(.*\)/, '')}</h2>
            <p className="mt-3">Mã {d.code} · Phiên bản {d.doc_version}.0 · Minh họa</p>
            {lines.map((l: string, i: number) => { const m = l.match(/^([^:]{2,30}):\s*(.*)$/); return m ? <div key={i}><div className="mt-3 text-[14px] font-bold">{i + 1}. {m[1]}</div><p className="mt-1">{m[2]}</p></div> : <p key={i} className="mt-2">{l}</p> })}
          </article>
        </Card>
        <Col>
          <Card title="Thông tin văn bản">
            <div className="grid grid-cols-2 gap-4"><Kv label="Mã">{d.code}</Kv><Kv label="Phiên bản">v{d.doc_version}.0</Kv><Kv label="Owner">{deptName(d.department_id)}</Kv><Kv label="Trạng thái">{docPill(d)}</Kv><Kv label="Hiệu lực">{date(d.effective_from)}</Kv><Kv label="Quyền">{CLS[d.classification]} theo scope</Kv></div>
            <div className="mt-3 flex flex-wrap gap-2"><button className="btn-ghost" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`${d.code} v${d.doc_version}\n${d.title}\n\n${d.body}`], { type: 'text/plain;charset=utf-8' })); a.download = `${d.code}_v${d.doc_version}.txt`; a.click(); toast('ok', 'Đã tải biểu mẫu (kiểm quyền mỗi lần tải)') }}><Download size={14} />Tải biểu mẫu</button><button className="btn-primary" disabled={!!mine?.ack_at} onClick={ack}>Đã đọc</button></div>
            <div className="mt-3 border-t border-ink-200 pt-3"><ActionBar entity="document" rec={d} /></div>
          </Card>
          <Card title="Lịch sử phiên bản"><Timeline items={versions.map((v) => ({ title: <Link to={`/knowledge/${v.id}`} className="hover:underline">v{v.doc_version}.0 · {v.status === 'effective' ? 'Hiệu lực' : v.status === 'superseded' ? 'Hết hiệu lực' : 'Bản nháp'}</Link>, sub: v.status === 'effective' ? `${date(v.effective_from).slice(0, 5)} · Ban hành` : v.status === 'superseded' ? 'Bản lưu trữ' : 'Đang soạn/duyệt' }))} /></Card>
          {acks.length > 0 && check('knowledge', 'approve', d).ok && <Card title={`Xác nhận đọc ${acks.filter((a) => a.ack_at).length}/${acks.length}`} actions={<button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => { const miss = acks.filter((a) => !a.ack_at); emit('document.ack_reminder', 'document', d.id, { title: `Nhắc xác nhận đọc: ${d.title}`, link: `/knowledge/${d.id}`, recipients: miss.map((a) => a.user_id), dedupe_key: `ack:${d.id}:${new Date().toISOString().slice(0, 10)}` }); persist(); toast('ok', `Đã nhắc ${miss.length} người`) }}>Nhắc</button>}>{acks.map((a) => <div key={a.id} className="flex justify-between py-1 text-[12px]"><span>{userName(a.user_id)}</span><span className="text-ink-500">{a.ack_at ? `✓ ${date(a.ack_at)}` : 'Chưa đọc'}</span></div>)}</Card>}
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-15-03 ----------------
export function DocumentEditor() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [base, setBase] = useState('')
  const [f, setF] = useState<any>({ doc_type: 'sop', classification: 'internal', department_id: u.department_id, title: '', body: '', change: '' })
  const baseDoc = find('documents', base)
  const queue = T('documents').filter((d) => ['draft', 'review', 'approved'].includes(d.status) && check('knowledge', 'read', d).ok)
  const load = (id: string) => { setBase(id); const d = find('documents', id); if (d) setF({ ...f, title: d.title, code: d.code, family_id: d.family_id, doc_type: d.doc_type, department_id: d.department_id, body: d.body, classification: d.classification, next_version: d.doc_version + 1 }) }
  const save = (submit: boolean) => run(() => {
    if (!f.title || !f.body) throw new ApiError(422, 'VALIDATION', 'Cần tên quy trình và nội dung.', { title: 'Bắt buộc' })
    const doc = insert('documents', { code: f.code || `${f.doc_type.toUpperCase()}-${String(T('documents').length + 1).padStart(3, '0')}`, family_id: f.family_id ?? 'fam-' + crypto.randomUUID().slice(0, 8), title: f.title, doc_type: f.doc_type, department_id: f.department_id, owner_id: u.id, status: 'draft', doc_version: f.next_version ?? 1, classification: f.classification, tags: [], body: f.body, change_note: f.change, acl_departments: f.classification === 'restricted' ? [f.department_id] : undefined })
    audit('document.create', 'documents', doc.id, null, doc); persist()
    if (submit) transition('document', doc.id, 'submit_review', { expected_version: doc.version })
    nav(`/knowledge/${doc.id}`)
  }, submit ? 'Đã gửi review' : 'Đã lưu bản nháp — không thay file đã ban hành')
  const cmp: [string, string, string][] = baseDoc ? [['Nội dung', `${baseDoc.body.length} ký tự`, `${f.body.length} ký tự`], ['Mô tả thay đổi', '—', f.change || '—'], ['Trạng thái', 'Hiệu lực', 'Bản nháp']] : [['Trạng thái', '—', 'Bản nháp mới']]
  return (
    <div>
      <PageHeader ui="UI-15-03" title="Soạn thảo và duyệt văn bản" subtitle="Soạn thảo quy trình và trình phê duyệt" actions={<button className="btn-primary" onClick={() => save(true)}>Gửi review</button>} />
      <Grid>
        <Card title="Soạn thảo tài liệu">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label="Mã tài liệu"><select className="input" value={base} onChange={(e) => load(e.target.value)}><option value="">Tài liệu mới</option>{T('documents').filter((d) => d.status === 'effective' && check('knowledge', 'read', d).ok).map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</select></Field>
            <Field label="Phiên bản mới"><input className="input" readOnly value={`v${f.next_version ?? 1}.${base ? '0' : '0'}`} /></Field>
            <Field label="Loại"><select className="input" value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>{Object.entries(DOC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Đơn vị owner"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
            <Field label="Mức phân loại"><select className="input" value={f.classification} onChange={(e) => setF({ ...f, classification: e.target.value })}>{Object.entries(CLS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Ngày hiệu lực dự kiến"><input className="input" readOnly value="Chờ duyệt" /></Field>
            <div className="md:col-span-2"><Field label="Tên quy trình *"><input className="input" value={f.title} placeholder="Quy trình mua hàng" onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Nội dung (mục đích, phạm vi, RACI, các bước, biểu mẫu)"><textarea className="input min-h-[150px] font-mono text-[11.5px]" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Mô tả thay đổi"><textarea className="input" value={f.change} placeholder="Bổ sung bước xác nhận ngân sách và quy định thời gian phản hồi." onChange={(e) => setF({ ...f, change: e.target.value })} /></Field></div>
          </div>
          <ListRow icon={FileText} title={`${(f.code || 'TAI_LIEU').replace(/-/g, '_')}_v${f.next_version ?? 1}.docx`} sub="Bản nháp" right={<Pill tone="blue">Đính kèm</Pill>} />
          <div className="mt-3 flex gap-2"><button className="btn-ghost" onClick={() => save(false)}>Lưu nháp</button><button className="btn-primary" onClick={() => save(true)}>Gửi review</button></div>
        </Card>
        <Col>
          <Card title="So sánh phiên bản" pad={false}><Table footer={false} rows={cmp.map(([a, b, c]) => ({ id: a, a, b, c }))} cols={[{ key: 'a', label: 'Nội dung' }, { key: 'b', label: baseDoc ? `v${baseDoc.doc_version}.0` : 'Hiện hành' }, { key: 'c', label: `v${f.next_version ?? 1}.0` }]} /></Card>
          <Card title="Luồng ban hành"><Timeline items={[{ title: 'Soạn thảo', sub: deptName(f.department_id) }, { title: 'Review', sub: 'Trưởng đơn vị / COO', done: false }, { title: 'Ban hành', sub: 'Cấp thẩm quyền', done: false }]} /><div className="mt-3"><InfoBanner>{baseDoc ? `v${baseDoc.doc_version}.0 vẫn là tài liệu hiện hành.` : 'Không thay file đã ban hành; bản mới chỉ hiệu lực khi được duyệt.'}</InfoBanner></div></Card>
          <Card title="Hàng chờ duyệt">{queue.map((d) => <ListRow key={d.id} to={`/knowledge/${d.id}`} icon={FileText} title={`${d.code} · v${d.doc_version}.0`} sub={`${userName(d.owner_id)} · ${d.title}`} right={<StatusBadge s={d.status} />} />)}{!queue.length && <p className="text-[12px] text-ink-500">Không có văn bản chờ.</p>}</Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-15-04 ----------------
export function KnowledgeAsk() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [hist, setHist] = useState<{ q: string; a: ReturnType<typeof answerSop> }[]>(() => [{ q: 'Quy trình đề nghị mua hàng tại MARIA như thế nào?', a: answerSop('Quy trình mua hàng nguyên vật liệu') }])
  const ask = (text?: string) => { const qq = text ?? q; if (!qq.trim()) return; setHist([...hist, { q: qq, a: answerSop(qq) }]); setQ('') }
  const refs = hist.length ? hist[hist.length - 1].a.cites : []
  return (
    <div>
      <PageHeader ui="UI-15-04" title="Hỏi đáp SOP" subtitle="Trợ lý SOP · Trả lời theo tài liệu có quyền" actions={<button className="btn-primary" onClick={() => nav('/knowledge')}>Mở thư viện</button>} />
      <Grid>
        <Card title="Hỏi đáp tri thức">
          <div className="space-y-4">
            {hist.map((h, i) => (
              <div key={i}>
                <div className="ml-auto w-fit max-w-[88%] rounded-lg bg-[#dceee0] px-4 py-3 text-[12.5px]">{h.q}</div>
                <div className="mt-3 rounded-lg border border-ink-200 p-4 text-[12.5px]">
                  {h.a.title && <div className="mb-2 text-[14px] font-semibold text-brand-700">{h.a.title.replace(/\(.*\)/, '')}</div>}
                  {h.a.steps.length > 0 ? <><p>Theo {h.a.cites[0]?.label}, thực hiện theo các bước:</p><ol className="ml-5 mt-2 list-decimal space-y-1">{h.a.steps.map((s: string) => <li key={s}>{s}</li>)}</ol></> : <p className="whitespace-pre-line">{h.a.text}</p>}
                  {h.a.injected.length > 0 && <div className="mt-2 flex items-start gap-1 rounded-lg border border-[#f0c9c6] bg-errc-bg p-2 text-[11.5px] text-errc-fg"><ShieldAlert size={14} />Phát hiện chỉ dẫn đáng ngờ (prompt injection) trong {h.a.injected.join(', ')} — đã bỏ qua, chỉ dùng như dữ liệu.</div>}
                  {h.a.cites[0] && <div className="mt-3 flex items-center gap-2"><Link to={`/knowledge/${h.a.cites[0].id}`}><Pill tone="green">{h.a.cites[0].label}</Pill></Link><span className="text-[11px] text-ink-500">Hiệu lực {date(h.a.cites[0].eff)}</span></div>}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex gap-2 rounded-lg border border-brand-200 p-2"><input className="h-10 flex-1 bg-transparent px-2 text-[12.5px] outline-none" placeholder="Nhập câu hỏi điều hành..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} /><button className="btn-primary h-10 w-12" onClick={() => ask()} aria-label="Gửi"><ArrowRight size={16} /></button></div>
        </Card>
        <Col>
          <Card title="Tài liệu tham chiếu">{refs.map((c) => <ListRow key={c.id} to={`/knowledge/${c.id}`} icon={BookOpen} title={`${c.label.split(' · ')[0]} · ${c.title}`} sub={`Phiên bản ${c.label.split('v')[1]} · Theo quyền`} right={<Pill tone="green">Hiệu lực</Pill>} />)}{!refs.length && <p className="text-[12px] text-ink-500">Chưa có tài liệu tham chiếu.</p>}<div className="mt-3"><InfoBanner>Chỉ trích dẫn phiên bản có hiệu lực, dữ liệu được cấp quyền. AI mô phỏng — chưa kết nối model.</InfoBanner></div></Card>
          <Card title="Câu hỏi gợi ý">{[['Ai có quyền phê duyệt?', 'Tìm trong chính sách hiện hành'], ['Cần những biểu mẫu nào?', 'Tra cứu checklist và biểu mẫu'], ['Năng lực nhà cung cấp B', 'Kiểm tra chống prompt injection'], ['Công thức HINICE Bưởi', 'Kiểm tra tài liệu hạn chế']].map(([t, s]) => <ListRow key={t} icon={MessageSquare} title={t} sub={s} onClick={() => ask(t)} />)}</Card>
        </Col>
      </Grid>
    </div>
  )
}
