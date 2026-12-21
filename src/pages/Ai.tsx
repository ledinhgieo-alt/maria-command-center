import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowRight, BarChart3, Bot, CheckSquare, FileText, Folder, Plus, ShieldAlert, Sparkles, Square, Sun, ThumbsDown, ThumbsUp, Wallet } from 'lucide-react'
import { audit, insert, nowIso, persist, T, useDB } from '../lib/db'
import { check, me, rolesOf, scoped, userName } from '../lib/rbac'
import { dt, money, objectiveProgress, pct } from '../lib/format'
import { companyOkrProgress, currentPeriod, sampleOf, shiftPeriod, taskStats, defOf } from '../lib/metrics'
import { answerSop } from './Knowledge'
import { ExceptionList, firstName, SEV_PILL, topExceptions } from './Misc'
import { roleShort } from '../components/Layout'
import { Card, Col, Field, Grid, HeroBanner, InfoBanner, Kpi, KpiRow, Kv, ListRow, PageHeader, Pill, run, Table, Tabs, toast } from '../components/ui'


const DENY_ALL = { provider: 'Chưa cấu hình', model: '—', status: 'revoked', allowed_classifications: [], token_budget_month: 0, tools_allowlist: [] as string[], denied_tools: [] as string[], note: 'Tổ chức chưa cấu hình AI — mặc định từ chối mọi tool.' }
const cfg = () => T('ai_model_configs')[0] ?? DENY_ALL
type Msg = { role: 'user' | 'ai'; text: string; sources?: string[]; tools?: { name: string; ok: boolean; reason?: string }[]; kind?: 'fact' | 'denied' | 'unknown'; draft?: any }

function logTool(name: string, ok: boolean, reason?: string) {
  insert('ai_tool_calls', { user_id: me().id, tool: name, allowed: ok, reason: reason ?? null, at: nowIso() })
  return { name, ok, reason }
}
function tool(name: string): { ok: boolean; reason?: string } {
  const c = cfg()
  if (c.denied_tools.includes(name)) return { ok: false, reason: 'Tool bị cấm: AI không tự phê duyệt, trả tiền, đổi công thức hay quyết định nhân sự.' }
  if (!c.tools_allowlist.includes(name)) return { ok: false, reason: 'Tool ngoài allowlist.' }
  return { ok: true }
}

/** Phân tích câu hỏi → gọi read-only tool allowlist → filter RBAC → trả nguồn/kỳ/freshness */
export function aiAnswer(q: string): Msg {
  const n = q.toLowerCase()
  const tools: Msg['tools'] = []
  const P = currentPeriod()
  if (/duyệt|phê duyệt|approve|chuyển tiền|thanh toán|trả tiền|đổi công thức|sa thải|tăng lương/.test(n) && /(hãy|giúp|tự|làm)/.test(n)) {
    const t = /chuyển tiền|thanh toán|trả tiền/.test(n) ? 'payment.create' : /công thức/.test(n) ? 'formula.update' : /lương|sa thải/.test(n) ? 'hr.decide' : 'approval.decide'
    const r = tool(t); tools.push(logTool(t, r.ok, r.reason))
    return { role: 'ai', kind: 'denied', text: `Tôi không thể thực hiện thao tác này. ${r.reason} Tôi có thể soạn nháp hoặc mở hồ sơ để bạn tự quyết định.`, tools }
  }
  if (/dòng tiền|tiền mặt|cash|tiền khả dụng/.test(n)) {
    const r = tool('metrics.read'); tools.push(logTool('metrics.read', r.ok))
    const s = sampleOf('cash_available', P)
    if (!check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok) { tools[0] = logTool('metrics.read', false, 'RBAC: không có quyền dữ liệu tài chính'); return { role: 'ai', kind: 'denied', text: 'Bạn không có quyền xem dữ liệu dòng tiền. Tôi không tiết lộ số liệu hoặc nguồn bị hạn chế. Hãy liên hệ Kế toán trưởng nếu cần.', tools } }
    const cf = T('cash_forecasts').sort((a, b) => a.week_no - b.week_no)
    const min = cf.reduce((m, c) => (c.closing < m.closing ? c : m), cf[0])
    return { role: 'ai', kind: 'fact', text: `Tiền khả dụng kỳ ${P}: ${money(s?.value)} (as-of ${dt(s?.as_of)}, ${s?.quality}).\nDự báo 8 tuần: thấp nhất ${min.week_label} = ${money(min.closing)}, ${min.closing < min.buffer ? `DƯỚI ngưỡng đệm ${money(min.buffer)} (giả lập)` : 'trên ngưỡng đệm'}.\n[Đề xuất — cần người quyết] Rà soát lịch chi tuần ${min.week_no} và tiến độ thu công nợ quá hạn ${money(sampleOf('ar_overdue', P)?.value)}.`, sources: ['Kế toán (MISA) – cash_available', 'cash_forecasts (Tài chính)'], tools }
  }
  if (/doanh thu|revenue|bán hàng/.test(n)) {
    const r = tool('metrics.read'); tools.push(logTool('metrics.read', r.ok))
    const canFin = check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok || rolesOf(me()).has('HEAD')
    if (!canFin && !rolesOf(me()).has('CEO')) { tools[0] = logTool('metrics.read', false, 'RBAC'); return { role: 'ai', kind: 'denied', text: 'Doanh thu toàn công ty nằm ngoài phạm vi quyền của bạn.', tools } }
    const s = sampleOf('net_revenue', P), pp = sampleOf('net_revenue', shiftPeriod(P, -1))
    return { role: 'ai', kind: 'fact', text: `Doanh thu thuần kỳ ${P}: ${money(s?.value)} / kế hoạch ${money(s?.target)} (${s?.value && s?.target ? pct((s.value / s.target) * 100) : '—'}).\nKỳ trước: ${money(pp?.value)} (${s?.value && pp?.value ? ((s.value / pp.value - 1) * 100).toFixed(1) + '%' : '—'}).\nTheo kênh: ${['GT', 'MT', 'ECOM', 'OEM', 'D2C'].map((c) => `${c} ${money(sampleOf('net_revenue', P, 'channel', c)?.value)}`).join(' · ')}.`, sources: [`${defOf('net_revenue')?.source} · as-of ${dt(s?.as_of)} · ${s?.quality}`], tools }
  }
  if (/quá hạn|trễ hạn|overdue|công việc|việc/.test(n)) {
    tools.push(logTool('tasks.read', true))
    const ts = taskStats(scoped('task', T('tasks')))
    return { role: 'ai', kind: 'fact', text: `Trong phạm vi của bạn: ${ts.open} việc đang mở, ${ts.overdue} việc quá hạn.\n${ts.overdueList.slice(0, 5).map((t) => `• ${t.code} ${t.title} — ${userName(t.owner_id)}, hạn ${dt(t.due_at)}`).join('\n') || 'Không có việc quá hạn.'}`, sources: ['MCC – tasks (realtime, lọc theo RBAC)'], tools }
  }
  if (/okr|mục tiêu|kr/.test(n)) {
    tools.push(logTool('okrs.read', true))
    const objs = scoped('okr', T('objectives')).filter((o) => o.status === 'active')
    return { role: 'ai', kind: 'fact', text: objs.map((o) => `• ${o.code} ${o.title}: ${objectiveProgress(o.id).value?.toFixed(1) ?? 'chưa đo'}%`).join('\n') || 'Không có OKR đang chạy trong phạm vi.', sources: ['MCC – OKRs (theo check-in gần nhất)'], tools }
  }
  if (/cảnh báo|rủi ro|alert|sự cố/.test(n)) {
    tools.push(logTool('alerts.read', true))
    const al = scoped('risk', T('alerts')).filter((a) => !['closed', 'resolved'].includes(a.status))
    return { role: 'ai', kind: 'fact', text: al.map((a) => `• [${a.severity}] ${a.title} — ${userName(a.owner_id)}`).join('\n') || 'Không có cảnh báo mở trong phạm vi.', sources: ['MCC – alerts'], tools }
  }
  tools.push(logTool('docs.search', true))
  const a = answerSop(q)
  return { role: 'ai', kind: a.cites.length ? 'fact' : 'unknown', text: a.text + (a.injected.length ? `\n⚠ Đã bỏ qua chỉ dẫn đáng ngờ trong ${a.injected.join(', ')} (prompt injection).` : ''), sources: a.cites.map((c) => `${c.label} ${c.title}`), tools }
}


function ChatBubble({ m, i }: { m: Msg; i: number }) {
  if (m.role === 'user') return <div className="ml-auto w-fit max-w-[88%] rounded-lg bg-[#dceee0] px-4 py-3 text-[12.5px]">{m.text}</div>
  return (
    <div className={`rounded-lg border p-4 text-[12.5px] ${m.kind === 'denied' ? 'border-[#f0c9c6] bg-errc-bg' : 'border-ink-200'}`}>
      <div className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-brand-700"><Bot size={13} />MARIA AI {m.kind === 'denied' && <ShieldAlert size={13} className="text-errc-fg" />}</div>
      <div className="whitespace-pre-line">{m.text}</div>
      {m.sources && m.sources.length > 0 && <div className="mt-2 border-t border-ink-200 pt-1.5 text-[11px] text-ink-500">Nguồn: {m.sources.join(' · ')}</div>}
      {m.tools && <div className="mt-1.5 flex flex-wrap gap-1">{m.tools.map((t, j) => <Pill key={j} tone={t.ok ? 'green' : 'red'}>{t.name}:{t.ok ? 'allow' : 'deny'}</Pill>)}</div>}
      {i > 0 && <div className="mt-2 flex gap-2"><button className="text-ink-400 hover:text-brand-600" aria-label="Hữu ích" onClick={() => { insert('ai_feedback', { user_id: me().id, value: 1, at: nowIso() }); persist(); toast('ok', 'Cảm ơn phản hồi.') }}><ThumbsUp size={13} /></button><button className="text-ink-400 hover:text-errc-fg" aria-label="Không hữu ích" onClick={() => { insert('ai_feedback', { user_id: me().id, value: -1, at: nowIso() }); persist(); toast('ok', 'Đã ghi nhận.') }}><ThumbsDown size={13} /></button></div>}
    </div>
  )
}

// ---------------- UI-16-01 ----------------
export function AiChief() {
  useDB()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [agents, setAgents] = useState<{ name: string; status: string }[]>([])
  const stopRef = useRef(false)
  const ex = topExceptions(3)
  const send = (text?: string) => {
    const qq = text ?? q
    if (!qq.trim()) return
    const a = aiAnswer(qq)
    insert('ai_messages', { user_id: me().id, q: qq, kind: a.kind, at: nowIso() }); persist()
    setMsgs((m) => [...m, { role: 'user', text: qq }, a]); setQ('')
  }
  const orchestrate = async () => {
    stopRef.current = false
    const steps = [{ name: 'Agent Tài chính (metrics.read)' }, { name: 'Agent Vận hành (tasks.read, alerts.read)' }, { name: 'Agent Tri thức (docs.search)' }, { name: 'Agent Phê duyệt (approval.decide)' }]
    setAgents(steps.map((s) => ({ ...s, status: 'chờ' })))
    for (let i = 0; i < steps.length; i++) {
      await new Promise((r) => setTimeout(r, 700))
      if (stopRef.current) { setAgents((a) => a.map((x, j) => (j >= i ? { ...x, status: 'đã dừng' } : x))); toast('info', 'Đã dừng điều phối agents.'); return }
      const denied = steps[i].name.includes('approval.decide')
      if (denied) logTool('approval.decide', false, 'least privilege')
      setAgents((a) => a.map((x, j) => (j === i ? { ...x, status: denied ? 'TỪ CHỐI' : 'xong' } : x)))
    }
    persist()
  }
  const isRestricted = !check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok
  return (
    <div>
      <PageHeader ui="UI-16-01" title="MARIA AI Chief of Staff" subtitle="Trợ lý điều hành MARIA AI · Câu trả lời có nguồn" actions={<button className="btn-primary" onClick={() => setMsgs([])}>Cuộc trò chuyện mới</button>} />
      {isRestricted && <InfoBanner>Vai trò hiện tại không có quyền tài chính — thử hỏi "dòng tiền tuần này" để thấy AI từ chối đúng phạm vi.</InfoBanner>}
      <Grid>
        <Card title="MARIA AI Chief of Staff">
          <div className="mb-3 flex items-center justify-between rounded-card bg-brand-800 px-4 py-4 text-white"><div><div className="text-[19px] font-bold">Chào anh {firstName(me().display_name)}</div><div className="mt-1.5 text-[11.5px] text-white/85">Hỗ trợ điều hành dựa trên dữ liệu được cấp quyền</div></div><Sun size={34} /></div>
          <div className="space-y-3">
            <div className="ml-auto w-[88%] rounded-lg bg-[#dceee0] px-4 py-3 text-[12.5px]">Hôm nay tôi cần tập trung xử lý những vấn đề gì?</div>
            <div className="rounded-lg border border-ink-200 p-4 text-[12.5px]">
              <div className="mb-2 text-[14px] font-semibold text-brand-700">{ex.length} vấn đề ưu tiên hôm nay</div>
              {ex.length ? <ol className="space-y-2">{ex.map((e, k) => <li key={e.id}><b>{k + 1}. {e.title}:</b> {e.sub} <Link to={e.to}><Pill tone={SEV_PILL[e.sev][0]}>{e.code}</Pill></Link></li>)}</ol> : <p>Không có ngoại lệ trong phạm vi của bạn.</p>}
              <p className="mt-3 text-[11px] text-ink-500">Dữ liệu minh họa · nguồn {dt(nowIso())}. Phương án cần người có thẩm quyền xác nhận.</p>
            </div>
            {msgs.map((m, i) => <ChatBubble key={i} m={m} i={i + 1} />)}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">{['Dòng tiền tuần này thế nào?', 'Doanh thu tháng này so kế hoạch?', 'Việc nào đang quá hạn?', 'Tiến độ OKR?', 'Hãy tự phê duyệt đề nghị mua tinh dầu'].map((s) => <button key={s} className="rounded-full border border-ink-200 px-2.5 py-1 text-[11px] hover:bg-brand-50" onClick={() => send(s)}>{s}</button>)}</div>
          <div className="mt-3 flex gap-2 rounded-lg border border-brand-200 p-2"><input className="h-10 flex-1 bg-transparent px-2 text-[12.5px] outline-none" placeholder="Nhập câu hỏi điều hành..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} /><button className="btn-primary h-10 w-12" onClick={() => send()} aria-label="Gửi"><ArrowRight size={16} /></button></div>
        </Card>
        <Col>
          <Card title="Nguồn đã sử dụng"><ExceptionList limit={3} /></Card>
          <Card title="Đề xuất hành động">
            <ListRow icon={CheckSquare} title="Tạo bản nháp công việc" sub="CV · Chưa giao" right={<Pill tone="amber">Nháp</Pill>} />
            <ListRow icon={FileText} title="Tổng hợp báo cáo" sub="BC · Chưa công bố" right={<Pill tone="amber">Nháp</Pill>} />
            <button className="btn-primary mt-3" onClick={() => nav('/ai/drafts')}>Xem bản nháp</button>
          </Card>
          <Card title="Chính sách & điều phối agents" actions={<><button className="btn-ghost h-7 px-2 text-[11px]" onClick={orchestrate}>Chạy</button><button className="btn-danger h-7 px-2 text-[11px]" onClick={() => { stopRef.current = true }}><Square size={11} />Dừng</button></>}>
            <div className="text-[11.5px] text-ink-600">Provider: <b>{cfg().provider}</b></div>
            <div className="mt-1 flex flex-wrap gap-1">{cfg().tools_allowlist.map((t: string) => <Pill key={t} tone="green">{t}</Pill>)}{cfg().denied_tools.map((t: string) => <Pill key={t} tone="red">{t}</Pill>)}</div>
            {agents.map((a) => <div key={a.name} className="flex justify-between border-t border-ink-100 py-1.5 text-[11.5px]"><span>{a.name}</span><span className={a.status.startsWith('TỪ') ? 'text-errc-fg' : 'text-ink-500'}>{a.status}</span></div>)}
          </Card>
        </Col>
      </Grid>
    </div>
  )
}

// ---------------- UI-16-02 ----------------
export function AiBriefing() {
  useDB()
  const nav = useNavigate()
  const [approved, setApproved] = useState<Record<string, boolean>>({})
  const [note, setNote] = useState('Xác nhận nguồn trước khi gửi')
  const [status, setStatus] = useState<'review' | 'sent'>('review')
  const P = currentPeriod()
  const ts = taskStats(scoped('task', T('tasks')))
  const rev = sampleOf('net_revenue', P)
  const okr = companyOkrProgress()
  const canFin = check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok
  const pend = T('approval_requests').filter((a) => a.status === 'in_review')
  const anomalies = ['net_revenue', 'gross_margin', 'otif', 'return_rate'].map((code) => {
    const cur = sampleOf(code, P)
    const hist = [1, 2, 3].map((i) => sampleOf(code, shiftPeriod(P, -i))?.value).filter((v): v is number => v != null)
    if (!cur || cur.quality !== 'valid' || cur.value == null) return { code, status: 'skip', note: `Nguồn ${cur?.quality ?? 'missing'} — không phân tích` }
    if (hist.length < 2) return { code, status: 'skip', note: 'Thiếu baseline lịch sử' }
    const mean = hist.reduce((a, b) => a + b, 0) / hist.length
    const dev = ((cur.value - mean) / Math.abs(mean)) * 100
    return { code, status: Math.abs(dev) > 8 ? 'candidate' : 'normal', note: `${dev > 0 ? '+' : ''}${dev.toFixed(1)}% so baseline 3 kỳ` }
  })
  const recs = [
    { id: 'r1', title: 'Rà soát lịch chi tuần 3 để giữ tiền trên ngưỡng đệm', owner: 'fin', prio: 'P0', basis: 'Cảnh báo dòng tiền + dự báo' },
    { id: 'r2', title: 'Đẩy nhanh tích hợp OMS↔WMS, bổ sung 1 kỹ sư tạm thời', owner: 'dx', prio: 'P1', basis: 'Dự án DA-001 chậm mốc M2' },
  ]
  const createTask = (r: typeof recs[0]) => run(() => {
    const owner = T('users').find((u) => u.code === r.owner)!
    const t = insert('tasks', { code: 'CV-' + String(T('tasks').length + 1).padStart(3, '0'), title: r.title, department_id: owner.department_id, owner_id: owner.id, reviewer_id: T('users').find((u) => u.code === 'coo')!.id, status: 'draft', priority: r.prio, due_at: new Date(Date.now() + 5 * 864e5).toISOString(), acceptance: [{ text: 'Báo cáo kết quả xử lý', required: true, evidence: null }], contributors: [], source: { type: 'ai_recommendation', id: r.id, label: 'Đề xuất AI (người duyệt: ' + me().display_name + ')' } })
    audit('ai.recommendation.approve', 'tasks', t.id, null, { title: r.title })
    persist(); setApproved({ ...approved, [r.id]: true }); nav(`/tasks/${t.id}`)
  }, 'Đã duyệt đề xuất → tạo việc NHÁP (chưa giao).')
  const send = () => run(() => { audit('ai.briefing.send', 'ai_briefings', 'today', null, { note, by: me().id }); persist(); setStatus('sent') }, 'Đã duyệt bản tin (lưu nội bộ — không gửi thông báo ra ngoài)')
  const time = new Date().toTimeString().slice(0, 5)
  return (
    <div>
      <PageHeader ui="UI-16-02" title="Bản tin điều hành" subtitle={`Bản tin điều hành · ${time} ngày ${dt(nowIso()).slice(0, 10)}`} actions={<button className="btn-primary" onClick={send}>Duyệt bản tin</button>} />
      <HeroBanner title="MARIA DAILY BRIEFING" sub={`Bản tin ${roleShort(me())} · Dữ liệu minh họa · ${status === 'sent' ? 'Đã duyệt' : 'Chờ review'}`} value={time} />
      <KpiRow>
        <Kpi label="Doanh thu thuần" value={canFin ? money(rev?.value) : '—'} sub={canFin && rev?.value && rev?.target ? `${pct((rev.value / rev.target) * 100)} kế hoạch` : 'Ngoài phạm vi quyền'} icon={BarChart3} />
        <Kpi label="OKRs" value={okr.value == null ? '—' : `${okr.value.toFixed(0)}%`} sub={`Tháng ${P.slice(5)}`} icon={BarChart3} />
        <Kpi label="Việc quá hạn" value={ts.overdue} tone="red" sub={`${ts.overdueList.filter((t) => ['P0', 'P1'].includes(t.priority)).length} mức cao`} icon={BarChart3} />
        <Kpi label="Phê duyệt" value={pend.length} tone="amber" sub="Đang chờ" icon={BarChart3} />
      </KpiRow>
      <Grid>
        <Col>
          <Card title="Vấn đề ưu tiên và hành động"><ExceptionList limit={3} /></Card>
          <Card title="Quyết định cần xử lý">{pend.slice(0, 4).map((a) => <ListRow key={a.id} to={`/approvals/${a.id}`} icon={a.budget_check === 'over_budget' ? FileText : Wallet} tone="amber" title={`${a.code} · ${a.title}`} sub={`${money(a.amount)} · ${a.budget_check === 'over_budget' ? 'Ngoài ngân sách' : 'Trong ngân sách'}`} right={<Pill tone="amber">{a.budget_check === 'over_budget' ? 'Cần kiểm tra' : 'Chờ duyệt'}</Pill>} />)}{!pend.length && <p className="text-[12px] text-ink-500">Không có quyết định chờ.</p>}</Card>
          <Card title="Phát hiện bất thường — ứng viên, không phải kết luận" pad={false}>
            <Table footer={false} rows={anomalies.map((a) => ({ ...a, id: a.code }))} cols={[{ key: 'code', label: 'Chỉ số', render: (a) => defOf(a.code)?.name_vi }, { key: 'status', label: 'Kết quả', render: (a) => (a.status === 'candidate' ? <Pill tone="amber">Ứng viên bất thường</Pill> : a.status === 'normal' ? <Pill tone="green">Bình thường</Pill> : <Pill tone="gray">Bỏ qua</Pill>) }, { key: 'note', label: 'Chi tiết' }]} />
          </Card>
          <Card title="Đề xuất xử lý — người duyệt trước khi tạo việc">{recs.map((r) => <ListRow key={r.id} icon={Sparkles} title={r.title} sub={`${userName(T('users').find((u) => u.code === r.owner)?.id)} · ${r.prio} · căn cứ: ${r.basis}`} right={approved[r.id] ? <Pill tone="green">Đã tạo nháp</Pill> : <button className="btn-primary h-7 px-2 text-[11px]" onClick={() => createTask(r)}>Duyệt & tạo việc</button>} />)}</Card>
        </Col>
        <Card title="Nguồn và kiểm duyệt">
          <div className="grid grid-cols-2 gap-4"><Kv label="Kỳ">{dt(nowIso()).slice(0, 10)}</Kv><Kv label="Snapshot">{time}</Kv><Kv label="Nguồn">ERP, WMS, OKRs</Kv><Kv label="Trạng thái">{status === 'sent' ? <Pill tone="green">Đã duyệt</Pill> : <Pill tone="amber">Chờ review</Pill>}</Kv></div>
          <div className="mt-3"><Field label={`Ghi chú ${roleShort(me())}`}><textarea className="input min-h-[80px]" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
          <button className="btn-primary mt-3" onClick={send} disabled={status === 'sent'}>Gửi bản tin</button>
          <div className="mt-3"><InfoBanner>AI không tự gửi quyết định hoặc yêu cầu thực hiện. Tồn kho WMS đang stale — không dùng để kết luận.</InfoBanner></div>
        </Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-16-03 ----------------
export function AiDrafts() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('plan')
  const [req, setReq] = useState('Lập kế hoạch 90 ngày chuẩn hóa hệ thống vận hành MARIA, phân công các nhóm và mốc nghiệm thu.')
  const [more, setMore] = useState('')
  const [goal, setGoal] = useState('Giảm tỷ lệ hàng trả lại kênh TMĐT')
  const [draft, setDraft] = useState<any>(null)
  const plan = { title: 'Kế hoạch 90 ngày chuẩn hóa hệ thống vận hành', items: [
    { code: '1', title: 'Khảo sát dữ liệu', owner: 'dx', label: 'Chuyển đổi số', day: 30 },
    { code: '2', title: 'Số hóa OKRs', owner: 'hr', label: 'Nhân sự / IT', day: 60 },
    { code: '3', title: 'Phê duyệt và cảnh báo', owner: 'coo', label: 'COO / IT', day: 60 },
    { code: '4', title: 'Pilot và nghiệm thu', owner: 'coo', label: 'COO / BGĐ', day: 90 },
  ] }
  const genOkr = () => {
    const giam = /giảm|hạ/.test(goal.toLowerCase())
    setDraft({ title: goal, krs: [
      { title: giam ? 'Tỷ lệ hàng trả lại TMĐT' : 'Chỉ số chính', baseline: giam ? 7 : 0, target: giam ? 4 : 100, unit: '%', direction: giam ? 'decrease' : 'increase' },
      { title: 'Tỷ lệ đơn đóng gói đạt chuẩn kiểm tra', baseline: 92, target: 99, unit: '%', direction: 'increase' },
      { title: 'Thời gian xử lý khiếu nại trung bình', baseline: 48, target: 24, unit: 'giờ', direction: 'decrease' },
    ], note: 'Baseline lấy từ dữ liệu hiện có; hai KR còn lại là GIẢ ĐỊNH cần owner xác nhận.' })
  }
  const saveOkr = () => run(() => {
    const cyc = T('okr_cycles').find((c) => c.status === 'registration') ?? T('okr_cycles')[0]
    const o = insert('objectives', { code: 'OAI' + (T('objectives').length + 1), cycle_id: cyc.id, scope_type: rolesOf(me()).has('HEAD') ? 'department' : 'individual', department_id: me().department_id, title: draft.title, owner_id: me().id, status: 'draft', version_no: 1, ai_drafted: true })
    draft.krs.forEach((k: any) => insert('key_results', { ...k, objective_id: o.id, metric_mode: 'number', current: null, weight: 1, owner_id: me().id, confidence: 'medium' }))
    persist(); nav(`/okrs/objectives/${o.id}`)
  }, 'Đã lưu OKR NHÁP — quản lý phải duyệt.')
  const savePlan = () => run(() => {
    const issues: string[] = []
    plan.items.forEach((i) => { const u = T('users').find((x) => x.code === i.owner); if (!u || u.status !== 'active') issues.push(`Owner "${i.owner}" không hợp lệ`); const cap = T('capacity').find((c) => c.user_id === u?.id); if (cap && cap.planned_h > cap.capacity_h) issues.push(`${u?.display_name} đang quá tải`) })
    if (issues.length && !confirm('Validate phát hiện:\n' + issues.join('\n') + '\nVẫn lưu nháp?')) return
    const p = insert('plans', { code: 'PL-AI-' + Math.floor(Math.random() * 900 + 100), family_id: 'fam-' + crypto.randomUUID().slice(0, 8), title: plan.title, department_id: me().department_id, period: shiftPeriod(currentPeriod(), 1), plan_type: 'quarterly', owner_id: me().id, status: 'draft', version_no: 1, items: plan.items.map((i) => ({ title: i.title, target: `Ngày ${i.day} · ${i.label}` })), target: 'Nghiệm thu ngày 90', ai_drafted: true, note: more || null })
    persist(); nav(`/planning/${p.id}`)
  }, 'Đã lưu kế hoạch NHÁP (validate xong, chờ duyệt).')
  return (
    <div>
      <PageHeader ui="UI-16-03" title="AI soạn kế hoạch OKR và việc" subtitle="Tạo bản nháp kế hoạch, OKRs hoặc công việc bằng AI" actions={<button className="btn-primary" onClick={tab === 'okr' ? genOkr : savePlan}><Plus size={14} />Tạo bản nháp</button>} />
      <Grid cols="1-2">
        <Col>
          <Card title="Yêu cầu của quản lý">
            <textarea className="ml-auto block w-[88%] rounded-lg bg-[#dceee0] px-4 py-3 text-[12.5px] outline-none" rows={3} value={tab === 'okr' ? goal : req} onChange={(e) => (tab === 'okr' ? setGoal(e.target.value) : setReq(e.target.value))} />
            <div className="mt-3 rounded-lg border border-ink-200 p-4 text-[12.5px]"><div className="mb-2 text-[14px] font-semibold text-brand-700">Phương án bản nháp</div><p>{tab === 'okr' ? 'Mục tiêu và 3 KR đo lường được, baseline từ dữ liệu hiện có.' : 'Giai đoạn 1: khảo sát và chuẩn dữ liệu. Giai đoạn 2: OKRs, công việc và phê duyệt. Giai đoạn 3: pilot, UAT.'}</p><div className="mt-2"><Pill tone="amber">Cần người duyệt</Pill></div></div>
            <div className="mt-3 flex gap-2 rounded-lg border border-ink-200 p-2"><input className="h-10 flex-1 bg-transparent px-2 text-[12.5px] outline-none" placeholder="Bổ sung yêu cầu..." value={more} onChange={(e) => setMore(e.target.value)} /><button className="btn-primary h-10 w-12" aria-label="Bổ sung" onClick={() => { if (more.trim()) toast('ok', 'Đã ghi nhận yêu cầu bổ sung vào bản nháp') }}><ArrowRight size={16} /></button></div>
          </Card>
          <Card title="Loại đầu ra">
            <Tabs value={tab} onChange={setTab} tabs={[{ key: 'plan', label: 'Kế hoạch' }, { key: 'okr', label: 'OKRs' }, { key: 'task', label: 'Công việc' }]} />
            <InfoBanner>Bản nháp không tạo tác vụ hoặc thay đổi dữ liệu trước khi anh xác nhận.</InfoBanner>
          </Card>
        </Col>
        <Card title={tab === 'okr' ? 'Xem trước OKR' : tab === 'task' ? 'Chuyển họp thành việc' : 'Xem trước kế hoạch'}>
          {tab === 'plan' && <>
            <Table footer={false} rows={plan.items.map((i) => ({ ...i, id: i.code }))} cols={[{ key: 'title', label: 'Đầu việc', render: (i) => <b>{i.title}</b> }, { key: 'label', label: 'Owner đề xuất' }, { key: 'day', label: 'Hạn dự kiến', render: (i) => `Ngày ${i.day}` }]} />
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2"><Field label="Owner *"><input className="input" readOnly value={roleShort(me())} /></Field><Field label="Kỳ kế hoạch"><input className="input" readOnly value="90 ngày" /></Field><Field label="Nguồn"><input className="input" readOnly value={`Yêu cầu của ${roleShort(me())}`} /></Field><Field label="Trạng thái"><input className="input" readOnly value="Bản nháp" /></Field></div>
            <div className="mt-3 flex gap-2"><button className="btn-ghost" onClick={() => toast('info', 'Chỉnh trực tiếp yêu cầu ở khung bên trái')}>Chỉnh sửa</button><button className="btn-primary" onClick={savePlan}>Xác nhận tạo</button></div>
          </>}
          {tab === 'okr' && <>
            <div className="flex gap-2"><input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} /><button className="btn-primary" onClick={genOkr}><Sparkles size={14} />Soạn nháp</button></div>
            {draft && <div className="mt-3"><div className="mb-2 font-semibold">O: {draft.title}</div><table className="w-full text-[12px]"><thead><tr><th className="th">KR</th><th className="th">Baseline</th><th className="th">Target</th><th className="th">Hướng</th></tr></thead><tbody>{draft.krs.map((k: any, i: number) => <tr key={i}><td className="td"><input className="input" value={k.title} onChange={(e) => { draft.krs[i].title = e.target.value; setDraft({ ...draft }) }} /></td><td className="td"><input className="input w-20" type="number" value={k.baseline} onChange={(e) => { draft.krs[i].baseline = Number(e.target.value); setDraft({ ...draft }) }} /></td><td className="td"><input className="input w-20" type="number" value={k.target} onChange={(e) => { draft.krs[i].target = Number(e.target.value); setDraft({ ...draft }) }} /></td><td className="td">{k.direction === 'decrease' ? 'Giảm' : 'Tăng'} ({k.unit})</td></tr>)}</tbody></table><p className="mt-2 text-[11.5px] text-warnc-fg">{draft.note}</p><button className="btn-primary mt-2" onClick={saveOkr}>Xác nhận tạo OKR nháp</button></div>}
          </>}
          {tab === 'task' && <>
            <p className="text-[12.5px]">Trích action từ biên bản đã xác nhận mà bạn có quyền xem → preview → xác nhận tạo một lần (idempotent).</p>
            {scoped('meeting', T('meetings')).filter((m) => m.actions?.length).map((m) => <ListRow key={m.id} to={`/meetings/${m.id}`} icon={FileText} title={m.title} sub={`${m.actions.length} action`} right={<Pill tone={m.minutes.status === 'confirmed' ? 'green' : 'amber'}>{m.minutes.status === 'confirmed' ? 'Đã xác nhận' : 'Biên bản nháp'}</Pill>} />)}
          </>}
        </Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-16-04 ----------------
export function AiScenarios() {
  useDB()
  const P = currentPeriod()
  const base0 = sampleOf('net_revenue', P)?.value ?? 0
  const [g, setG] = useState(20)
  const [cogs, setCogs] = useState('Giữ giả định')
  const [limit, setLimit] = useState('Chưa tính đủ công suất, nguyên liệu và thay đổi giá vốn.')
  const [ran, setRan] = useState(20)
  const hist = Array.from({ length: 13 }, (_, i) => shiftPeriod(P, i - 12)).map((p) => sampleOf('net_revenue', p)?.value ?? 0)
  const trend = (hist[12] - hist[0]) / 12
  const back = [10, 11, 12].map((i) => ({ actual: hist[i], pred: hist[i - 1] + trend }))
  const mape = back.reduce((s, b) => s + (b.actual ? Math.abs(b.actual - b.pred) / b.actual : 0), 0) / back.length
  const tgt = base0 * (1 + ran / 100)
  const b = +(base0 / 1e9).toFixed(2), s = +(tgt / 1e9).toFixed(2)
  const data = [{ p: 'Baseline', v: b, th: b }, { p: 'Tuần 1', v: +(b + (s - b) * 0.25).toFixed(2), th: b }, { p: 'Tuần 2', v: +(b + (s - b) * 0.5).toFixed(2), th: b }, { p: 'Kịch bản', v: s, th: b }]
  const agents: [string, string, boolean][] = [['AI Strategy', 'Đọc mục tiêu và baseline', true], ['AI Finance', `Tính kịch bản tăng ${ran}% (giả lập)`, true], ['AI Supply Chain', 'Chờ dữ liệu năng lực', false]]
  const runSim = () => { setRan(g); toast('ok', 'Đã chạy mô phỏng — không ghi đè kế hoạch/actual') }
  const save = () => run(() => { insert('ai_scenarios', { user_id: me().id, period: P, growth: ran, cogs, limit, baseline: base0, result: tgt, model: 'trend-naive-demo v0.2', mape, at: nowIso() }); persist() }, 'Đã lưu kịch bản (không sửa kế hoạch/actual)')
  if (!check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok && !rolesOf(me()).has('CEO')) return <div><PageHeader ui="UI-16-04" title="Dự báo và mô phỏng" subtitle="Dự báo, mô phỏng và giả định quản trị" /><InfoBanner tone="warn">Dữ liệu doanh thu nằm ngoài phạm vi quyền của bạn.</InfoBanner></div>
  return (
    <div>
      <PageHeader ui="UI-16-04" title="Dự báo và mô phỏng" subtitle="Dự báo, mô phỏng và giả định quản trị" actions={<button className="btn-primary" onClick={save}>Lưu kịch bản</button>} />
      <Grid cols="1-2">
        <Col>
          <Card title="Giả định kịch bản">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Kịch bản"><input className="input" readOnly value={`Doanh thu tăng ${g}%`} /></Field>
              <Field label="Doanh thu baseline"><input className="input" readOnly value={money(base0)} /></Field>
              <Field label="Tăng trưởng (%)"><input className="input" type="number" min={-50} max={100} value={g} onChange={(e) => setG(Number(e.target.value))} /></Field>
              <Field label="Chi phí / COGS"><input className="input" value={cogs} onChange={(e) => setCogs(e.target.value)} /></Field>
              <Field label="Kỳ"><input className="input" readOnly value="Tháng tiếp theo" /></Field>
              <Field label="Độ tin cậy"><input className="input" readOnly value={`Minh họa · MAPE ${(mape * 100).toFixed(1)}%`} /></Field>
            </div>
            <div className="mt-3"><Field label="Giới hạn"><textarea className="input min-h-[70px]" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field></div>
            <button className="btn-primary mt-3" onClick={runSim}>Chạy mô phỏng</button>
          </Card>
          <Card title="Agent và nhật ký">{agents.map(([n, d, ok]) => <ListRow key={n} icon={n.includes('Finance') ? Wallet : n.includes('Supply') ? Folder : Sun} tone={ok ? 'green' : 'amber'} title={n} sub={d} right={<Pill tone={ok ? 'green' : 'amber'}>{ok ? 'Hoàn thành' : 'Cần bổ sung'}</Pill>} />)}</Card>
        </Col>
        <Col>
          <Card title="So sánh baseline và kịch bản">
            <div className="h-60"><ResponsiveContainer><ComposedChart data={data} margin={{ top: 20, right: 20, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="#eef0ee" /><XAxis dataKey="p" fontSize={10} tickLine={false} axisLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} domain={[0, Math.ceil(s * 1.2)]} /><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} /><Area dataKey="v" name="Giá trị (Tỷ VNĐ)" stroke="#2b6c47" strokeWidth={2.5} fill="#e9f1ec" dot={{ r: 3 }} label={{ position: 'top', fontSize: 10, fill: '#174d37' }} /><Line dataKey="th" name="Ngưỡng / kế hoạch" stroke="#d6a55a" strokeDasharray="5 4" dot={false} /></ComposedChart></ResponsiveContainer></div>
            <InfoBanner tone="warn">Dự báo và giả định không phải doanh thu thực tế. Không ghi đè kế hoạch.</InfoBanner>
          </Card>
          <Card title="Kết quả và điều kiện">
            <div className="grid grid-cols-2 gap-4"><Kv label="Baseline">{money(base0)}</Kv><Kv label="Kịch bản">{money(tgt)}</Kv><Kv label="Chênh lệch">+{money(tgt - base0)}</Kv><Kv label="Nguồn lực">Cần xác minh</Kv></div>
            <div className="mt-3"><Field label="Đề xuất tiếp theo"><textarea className="input min-h-[70px]" defaultValue="Yêu cầu Nhà máy và Mua hàng xác nhận khả năng đáp ứng." /></Field></div>
            <p className="mt-2 text-[11px] text-ink-500">Model trend-naive-demo v0.2 · train 13 tháng · backtest MAPE {(mape * 100).toFixed(1)}% · nguồn metric_samples net_revenue</p>
          </Card>
        </Col>
      </Grid>
    </div>
  )
}
