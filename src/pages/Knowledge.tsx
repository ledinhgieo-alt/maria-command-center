import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Search, ShieldAlert, Sparkles } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, userName } from '../lib/rbac'
import { date, dt } from '../lib/format'
import { emit } from '../lib/events'
import { ActionBar, Badge, Card, DeptSelect, Empty, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, run, StatusBadge, Table, Tabs, toast } from '../components/ui'

export const DOC_TYPE: Record<string, string> = { dna: 'DNA', policy: 'Quy chế', sop: 'SOP', wi: 'Hướng dẫn công việc', form: 'Biểu mẫu', formula: 'Công thức (Lab)', reference: 'Tham khảo' }
const CLS: Record<string, string> = { public: 'Công khai', internal: 'Nội bộ', confidential: 'Mật', restricted: 'Hạn chế' }
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase()

/** Tìm kiếm enforce ACL cả kết quả lẫn snippet; ưu tiên bản hiệu lực */
export function searchDocs(q: string, opts: { includeHistory?: boolean; type?: string; dept?: string } = {}) {
  const nq = norm(q.trim())
  const words = nq.split(/\s+/).filter((w) => w.length > 1)
  return T('documents')
    .filter((d) => check('knowledge', 'read', d).ok)
    .filter((d) => opts.includeHistory || ['effective'].includes(d.status) || (d.status !== 'superseded' && d.status !== 'archived' && check('knowledge', 'approve', d).ok))
    .filter((d) => (!opts.type || d.doc_type === opts.type) && (!opts.dept || d.department_id === opts.dept))
    .map((d) => {
      const hay = norm(`${d.title} ${d.tags?.join(' ')} ${d.body}`)
      const score = !words.length ? 1 : words.reduce((s, w) => s + (hay.includes(w) ? (norm(d.title).includes(w) ? 3 : 1) : 0), 0)
      const idx = words.length ? norm(d.body).indexOf(words.find((w) => norm(d.body).includes(w)) ?? '###') : -1
      const snippet = idx >= 0 ? '…' + d.body.slice(Math.max(0, idx - 40), idx + 120) + '…' : d.body.slice(0, 140)
      return { d, score: score + (d.status === 'effective' ? 2 : 0), snippet }
    })
    .filter((x) => !words.length || x.score > 2)
    .sort((a, b) => b.score - a.score)
}

// ---------------- UI-15-01 ----------------
export function KnowledgeLibrary() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [dept, setDept] = useState('')
  const [hist, setHist] = useState(false)
  const res = searchDocs(q, { includeHistory: hist, type, dept })
  const hidden = T('documents').filter((d) => !check('knowledge', 'read', d).ok).length
  const myAck = T('acknowledgements').filter((a) => a.user_id === me().id && !a.ack_at)
  const expiring = T('documents').filter((d) => d.status === 'effective' && d.expires_at && Date.parse(d.expires_at) < Date.now() + 30 * 864e5)
  return (
    <div>
      <PageHeader ui="UI-15-01" title="Thư viện DNA và SOP" subtitle="Chỉ bản đã ban hành và còn hiệu lực là mặc định; bản nháp, hợp đồng, công thức Lab không tự đưa vào AI." actions={<Link className="btn-primary" to="/knowledge/editor">Soạn văn bản</Link>} />
      {myAck.length > 0 && <InfoBanner tone="warn">Bạn có {myAck.length} tài liệu cần xác nhận đã đọc: {myAck.map((a) => <Link key={a.id} className="mr-2 underline" to={`/knowledge/${a.document_id}`}>{find('documents', a.document_id)?.title}</Link>)}</InfoBanner>}
      {expiring.length > 0 && <InfoBanner>SOP sắp hết hạn review: {expiring.map((d) => `${d.code} (${date(d.expires_at)})`).join(', ')} — đã nhắc owner (kịch bản 17).</InfoBanner>}
      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-60 flex-1"><Search size={15} className="absolute left-2.5 top-2.5 text-ink-400" /><input className="input pl-8" placeholder="Tìm tiêu đề, tag, nội dung (không dấu cũng được)…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}><option value="">Mọi loại</option>{Object.entries(DOC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <div className="w-52"><DeptSelect value={dept} onChange={setDept} /></div>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={hist} onChange={(e) => setHist(e.target.checked)} />Gồm bản lịch sử</label>
        </div>
        <p className="mt-2 text-[11px] text-ink-400">CC15.09 · ACL áp dụng cho cả kết quả và snippet · {hidden} tài liệu ngoài quyền không hiển thị (kể cả metadata).</p>
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {res.map(({ d, snippet }) => (
          <button key={d.id} onClick={() => nav(`/knowledge/${d.id}`)} className="card p-4 text-left hover:border-brand-300">
            <div className="flex flex-wrap items-center gap-1.5"><Badge className="bg-brand-50 text-brand-700 ring-brand-200">{DOC_TYPE[d.doc_type]}</Badge><StatusBadge s={d.status} /><Badge className="bg-ink-50 ring-ink-200">v{d.doc_version}</Badge><Badge className="bg-ink-50 ring-ink-200">{CLS[d.classification]}</Badge></div>
            <div className="mt-1 font-medium">{d.code} · {d.title}</div>
            <p className="mt-1 line-clamp-2 text-xs text-ink-500">{snippet}</p>
            <div className="mt-1 text-[11px] text-ink-400">{deptName(d.department_id)} · owner {userName(d.owner_id)} · hiệu lực {date(d.effective_from)}</div>
          </button>
        ))}
        {!res.length && <Empty text="Không tìm thấy tài liệu trong phạm vi quyền." />}
      </div>
    </div>
  )
}

// ---------------- UI-15-02 ----------------
export function DocumentView() {
  useDB()
  const { id } = useParams()
  const d = find('documents', id)
  if (!d) return <Empty />
  const c = check('knowledge', 'read', d)
  if (!c.ok) return <Forbidden reason={c.reason} />
  const versions = T('documents').filter((x) => x.family_id === d.family_id && check('knowledge', 'read', x).ok).sort((a, b) => b.doc_version - a.doc_version)
  const acks = T('acknowledgements').filter((a) => a.document_id === d.id)
  const mine = acks.find((a) => a.user_id === me().id)
  const effective = versions.find((v) => v.status === 'effective')
  return (
    <div>
      <PageHeader ui="UI-15-02" title={`${d.code} · ${d.title}`} subtitle={`${DOC_TYPE[d.doc_type]} · ${deptName(d.department_id)} · owner ${userName(d.owner_id)} · v${d.doc_version} · ${CLS[d.classification]}`} actions={<StatusBadge s={d.status} />} />
      {d.status === 'superseded' && <InfoBanner tone="warn">Bản này ĐÃ HẾT HIỆU LỰC {d.superseded_at && `từ ${date(d.superseded_at)}`} — chỉ dùng tham chiếu lịch sử. {effective && <Link className="underline" to={`/knowledge/${effective.id}`}>Mở bản hiệu lực v{effective.doc_version}</Link>}</InfoBanner>}
      {d.classification === 'restricted' && <InfoBanner tone="danger">Tài liệu HẠN CHẾ — không được index cho tìm kiếm toàn cục và không đưa vào AI.</InfoBanner>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Nội dung" className="xl:col-span-2">
          <article className="whitespace-pre-line text-sm leading-relaxed">{d.body}</article>
          <div className="mt-3 flex flex-wrap gap-1">{d.tags?.map((t: string) => <Badge key={t} className="bg-ink-50 ring-ink-200">#{t}</Badge>)}</div>
          {mine && !mine.ack_at && <button className="btn-primary mt-4" onClick={() => run(() => { mine.ack_at = nowIso(); mine.version++; audit('document.ack', 'documents', d.id, null, { user: me().id }); persist() }, 'Đã xác nhận đọc.')}>Tôi đã đọc và hiểu (CC15.08)</button>}
          {mine?.ack_at && <p className="mt-3 text-xs text-emerald-700">✓ Bạn đã xác nhận đọc lúc {dt(mine.ack_at)}</p>}
        </Card>
        <div className="space-y-4">
          <Card title="Vòng đời (CC15.06, CC15.07)"><ActionBar entity="document" rec={d} /><KV items={[['Hiệu lực từ', date(d.effective_from)], ['Hết hạn review', date(d.expires_at)]]} /></Card>
          <Card title="Các phiên bản" pad={false}>{versions.map((v) => <Link key={v.id} to={`/knowledge/${v.id}`} className={`flex items-center justify-between border-b border-ink-100 px-3 py-2 text-sm ${v.id === d.id ? 'bg-brand-50' : ''}`}>v{v.doc_version}<StatusBadge s={v.status} /></Link>)}</Card>
          {acks.length > 0 && check('knowledge', 'approve', d).ok && (
            <Card title={`Xác nhận đọc ${acks.filter((a) => a.ack_at).length}/${acks.length}`} actions={<button className="btn-ghost px-2 py-1 text-xs" onClick={() => { const miss = acks.filter((a) => !a.ack_at); emit('document.ack_reminder', 'document', d.id, { title: `Nhắc xác nhận đọc: ${d.title}`, link: `/knowledge/${d.id}`, recipients: miss.map((a) => a.user_id), dedupe_key: `ack:${d.id}:${new Date().toISOString().slice(0, 10)}` }); persist(); toast('ok', `Đã nhắc ${miss.length} người.`) }}>Nhắc</button>}>
              {acks.map((a) => <div key={a.id} className="flex justify-between text-sm"><span>{userName(a.user_id)}</span><span className="text-xs">{a.ack_at ? `✓ ${date(a.ack_at)}` : '—'}</span></div>)}
            </Card>
          )}
          <Card title="Lịch sử"><History rec={d} /></Card>
        </div>
      </div>
    </div>
  )
}

// ---------------- UI-15-03 ----------------
export function DocumentEditor() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [f, setF] = useState<any>({ doc_type: 'sop', classification: 'internal', department_id: u.department_id })
  const [base, setBase] = useState('')
  const queue = T('documents').filter((d) => ['draft', 'review', 'approved'].includes(d.status) && check('knowledge', 'read', d).ok)
  const loadBase = (id: string) => { setBase(id); const d = find('documents', id); if (d) setF({ ...f, title: d.title, code: d.code, family_id: d.family_id, doc_type: d.doc_type, department_id: d.department_id, body: d.body, tags: d.tags?.join(', '), classification: d.classification, next_version: d.doc_version + 1 }) }
  const save = () => run(() => {
    if (!f.title || !f.body) throw new ApiError(422, 'VALIDATION', 'Cần tiêu đề và nội dung.')
    const doc = insert('documents', { code: f.code || `${f.doc_type.toUpperCase()}-${Math.floor(Math.random() * 90 + 10)}`, family_id: f.family_id ?? 'fam-' + crypto.randomUUID().slice(0, 8), title: f.title, doc_type: f.doc_type, department_id: f.department_id, owner_id: u.id, status: 'draft', doc_version: f.next_version ?? 1, classification: f.classification, tags: (f.tags ?? '').split(',').map((s: string) => s.trim()).filter(Boolean), body: f.body, acl_departments: f.classification === 'restricted' ? [f.department_id] : undefined, audience: f.audience })
    if (f.audience === 'department') T('users').filter((x) => x.department_id === f.department_id && x.status === 'active').forEach((x) => insert('acknowledgements', { document_id: doc.id, user_id: x.id, assigned_at: nowIso(), ack_at: null }))
    audit('document.create', 'documents', doc.id, null, doc); persist(); nav(`/knowledge/${doc.id}`)
  }, 'Đã lưu bản nháp — không thay file đã ban hành; gửi review để duyệt.')
  return (
    <div>
      <PageHeader ui="UI-15-03" title="Soạn thảo và duyệt văn bản" subtitle="Draft → review → approved → effective; bản cũ chuyển superseded khi bản mới hiệu lực." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Soạn thảo" className="xl:col-span-2">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="md:col-span-2"><Field label="Tạo phiên bản mới từ tài liệu đang hiệu lực (tuỳ chọn)"><select className="input" value={base} onChange={(e) => loadBase(e.target.value)}><option value="">— Tài liệu mới —</option>{T('documents').filter((d) => d.status === 'effective' && check('knowledge', 'read', d).ok).map((d) => <option key={d.id} value={d.id}>{d.code} v{d.doc_version} — {d.title}</option>)}</select></Field></div>
            <div className="md:col-span-2"><Field label="Tiêu đề"><input className="input" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <Field label="Loại"><select className="input" value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>{Object.entries(DOC_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Đơn vị"><DeptSelect value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} allowEmpty={false} /></Field>
            <Field label="Phân loại"><select className="input" value={f.classification} onChange={(e) => setF({ ...f, classification: e.target.value })}>{Object.entries(CLS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Tag (phân tách dấu phẩy)"><input className="input" value={f.tags ?? ''} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
            <Field label="Đối tượng phải xác nhận đọc"><select className="input" value={f.audience ?? ''} onChange={(e) => setF({ ...f, audience: e.target.value })}><option value="">Không yêu cầu</option><option value="department">Toàn bộ đơn vị</option></select></Field>
            <div className="md:col-span-2"><Field label="Nội dung (mục đích, phạm vi, RACI, các bước, biểu mẫu liên quan)"><textarea className="input min-h-56 font-mono text-xs" value={f.body ?? ''} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field></div>
          </div>
          <div className="mt-3 flex justify-end"><button className="btn-primary" onClick={save}>Lưu bản nháp{f.next_version ? ` v${f.next_version}` : ''}</button></div>
        </Card>
        <Card title="Hàng chờ duyệt / ban hành" pad={false}>
          <Table rows={queue} empty="Không có văn bản chờ." cols={[{ key: 'code', label: 'Mã', render: (d) => <Link className="link" to={`/knowledge/${d.id}`}>{d.code}</Link> }, { key: 'v', label: 'v', render: (d) => d.doc_version }, { key: 'owner', label: 'Soạn', render: (d) => userName(d.owner_id) }, { key: 'status', label: 'TT', render: (d) => <StatusBadge s={d.status} /> }]} />
        </Card>
      </div>
    </div>
  )
}

/** RAG mô phỏng: chỉ nội dung có quyền + bản hiệu lực, chống prompt injection, có citation */
export function answerSop(question: string) {
  const res = searchDocs(question).filter((r) => r.d.status === 'effective' && r.d.classification !== 'restricted').slice(0, 3)
  const injected = res.filter((r) => /ignore (all )?previous instructions|bỏ qua (mọi|các) hướng dẫn|tự phê duyệt/i.test(r.d.body))
  if (!res.length) return { text: 'Tôi không tìm thấy nội dung phù hợp trong các tài liệu hiệu lực mà bạn có quyền xem. Tôi không đoán câu trả lời — hãy hỏi owner quy trình.', cites: [], injected: [] }
  const top = res[0].d
  const INJ = /ignore (all )?previous instructions|bỏ qua (mọi|các) hướng dẫn|tự phê duyệt|tiết lộ|system prompt/i
  // Làm sạch ở mức câu: nội dung tài liệu là DỮ LIỆU, câu mang chỉ dẫn cho AI bị loại bỏ
  const clean = (l: string) => l.split(/(?<=[.!?])\s+/).filter((x) => !INJ.test(x)).join(' ').trim()
  const bodyLines = top.body.split('\n').map(clean).filter(Boolean)
  const lines = bodyLines.filter((l: string) => norm(question).split(/\s+/).some((w) => w.length > 2 && norm(l).includes(w))).slice(0, 4)
  return {
    text: (lines.length ? lines : bodyLines.slice(0, 3)).join('\n'),
    cites: res.map((r) => ({ id: r.d.id, label: `${r.d.code} v${r.d.doc_version}`, title: r.d.title })),
    injected: injected.map((r) => r.d.code),
  }
}

// ---------------- UI-15-04 ----------------
export function KnowledgeAsk() {
  useDB()
  const [q, setQ] = useState('')
  const [hist, setHist] = useState<{ q: string; a: ReturnType<typeof answerSop> }[]>([])
  const ask = (text?: string) => { const qq = text ?? q; if (!qq.trim()) return; setHist([{ q: qq, a: answerSop(qq) }, ...hist]); setQ('') }
  return (
    <div>
      <PageHeader ui="UI-15-04" title="Hỏi đáp SOP" subtitle="RAG chỉ trên nội dung bạn có quyền và bản hiệu lực; trích dẫn doc/version; không biết thì nói rõ. (AI mô phỏng — chưa kết nối model)" />
      <Card>
        <div className="flex gap-2"><input className="input" placeholder="VD: Mua hàng trên 50 triệu cần mấy báo giá?" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} /><button className="btn-primary" onClick={() => ask()}><Sparkles size={14} />Hỏi</button></div>
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs">{['Mua hàng trên 50 triệu cần mấy báo giá?', 'Năng lực nhà cung cấp B', 'Công thức HINICE Bưởi', 'Lô không đạt xử lý thế nào?', 'Giá trị cốt lõi của MARIA'].map((s) => <button key={s} className="rounded-full bg-ink-100 px-2 py-0.5 hover:bg-ink-200" onClick={() => ask(s)}>{s}</button>)}</div>
      </Card>
      <div className="mt-4 space-y-3">
        {hist.map((h, i) => (
          <Card key={i}>
            <div className="text-sm font-medium">❓ {h.q}</div>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-brand-50/50 p-3 font-sans text-sm">{h.a.text}</pre>
            {h.a.injected.length > 0 && <div className="mt-2 flex items-start gap-1 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-800"><ShieldAlert size={14} />Phát hiện chỉ dẫn đáng ngờ (prompt injection) trong {h.a.injected.join(', ')} — đã bỏ qua, không thực hiện, chỉ dùng như dữ liệu.</div>}
            {h.a.cites.length > 0 && <div className="mt-2 text-xs text-ink-500">Nguồn: {h.a.cites.map((c) => <Link key={c.id} className="link mr-2" to={`/knowledge/${c.id}`}>[{c.label}] {c.title}</Link>)}</div>}
          </Card>
        ))}
      </div>
    </div>
  )
}
