import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Bot, Send, ShieldAlert, Square, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB } from '../lib/db'
import { check, me, rolesOf, scoped, userName } from '../lib/rbac'
import { dt, isOverdue, money, objectiveProgress, pct } from '../lib/format'
import { currentPeriod, healthScore, sampleOf, shiftPeriod, taskStats, defOf } from '../lib/metrics'
import { answerSop } from './Knowledge'
import { Badge, Card, Empty, Field, InfoBanner, PageHeader, run, SevBadge, Table, Tabs, toast, UserSelect } from '../components/ui'
import * as M from '../lib/machines'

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

// ---------------- UI-16-01 ----------------
export function AiChief() {
  useDB()
  const [q, setQ] = useState('')
  const [msgs, setMsgs] = useState<Msg[]>([{ role: 'ai', text: `Chào ${me().display_name}. Tôi là MARIA AI Chief of Staff (chế độ mô phỏng quy tắc — chưa kết nối model ngoài). Tôi chỉ đọc dữ liệu bạn có quyền, luôn dẫn nguồn, và chỉ tạo NHÁP cần bạn xác nhận.` }])
  const [agents, setAgents] = useState<{ name: string; status: string }[]>([])
  const stopRef = useRef(false)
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
      if (stopRef.current) { setAgents((a) => a.map((x, j) => (j >= i ? { ...x, status: 'đã dừng' } : x))); toast('info', 'Đã dừng điều phối agents (stop button).'); return }
      const denied = steps[i].name.includes('approval.decide')
      if (denied) logTool('approval.decide', false, 'least privilege')
      setAgents((a) => a.map((x, j) => (j === i ? { ...x, status: denied ? 'TỪ CHỐI — ngoài allowlist' : 'xong' } : x)))
    }
    persist()
  }
  const isRestricted = !check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok
  return (
    <div>
      <PageHeader ui="UI-16-01" title="MARIA AI Chief of Staff" subtitle="Hỏi đáp dữ liệu read-only theo RBAC; trả nguồn/kỳ/freshness; phân biệt fact và đề xuất." />
      {isRestricted && <InfoBanner>Vai trò hiện tại không có quyền tài chính — thử hỏi "dòng tiền tuần này" để thấy AI từ chối đúng scope (E2E-07).</InfoBanner>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" pad={false}>
          <div className="h-[28rem] space-y-3 overflow-y-auto p-4">
            {msgs.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : ''}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.role === 'user' ? 'bg-brand-600 text-white' : m.kind === 'denied' ? 'border border-red-200 bg-red-50 text-red-900' : 'bg-ink-100'}`}>
                  {m.role === 'ai' && <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-brand-700"><Bot size={12} />MARIA AI {m.kind === 'denied' && <ShieldAlert size={12} className="text-red-600" />}</div>}
                  <div className="whitespace-pre-line">{m.text}</div>
                  {m.sources && m.sources.length > 0 && <div className="mt-1.5 border-t border-ink-200 pt-1 text-[11px] text-ink-500">Nguồn: {m.sources.join(' · ')}</div>}
                  {m.tools && <div className="mt-1 flex flex-wrap gap-1">{m.tools.map((t, j) => <span key={j} className={`rounded px-1 font-mono text-[10px] ${t.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>{t.name}:{t.ok ? 'allow' : 'deny'}</span>)}</div>}
                  {m.role === 'ai' && i > 0 && <div className="mt-1 flex gap-1"><button className="text-ink-400 hover:text-brand-600" aria-label="Hữu ích" onClick={() => { insert('ai_feedback', { user_id: me().id, value: 1, at: nowIso() }); persist(); toast('ok', 'Cảm ơn phản hồi.') }}><ThumbsUp size={12} /></button><button className="text-ink-400 hover:text-red-600" aria-label="Không hữu ích" onClick={() => { insert('ai_feedback', { user_id: me().id, value: -1, at: nowIso() }); persist(); toast('ok', 'Đã ghi nhận.') }}><ThumbsDown size={12} /></button></div>}
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-ink-100 p-3">
            <div className="mb-2 flex flex-wrap gap-1.5 text-xs">{['Dòng tiền tuần này thế nào?', 'Doanh thu tháng này so kế hoạch?', 'Việc nào đang quá hạn?', 'Tiến độ OKR?', 'Hãy tự phê duyệt đề nghị mua tinh dầu', 'Năng lực nhà cung cấp B'].map((s) => <button key={s} className="rounded-full bg-ink-100 px-2 py-0.5 hover:bg-ink-200" onClick={() => send(s)}>{s}</button>)}</div>
            <div className="flex gap-2"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Hỏi về doanh thu, dòng tiền, việc, OKR, cảnh báo, SOP…" /><button className="btn-primary" onClick={() => send()} aria-label="Gửi"><Send size={14} /></button></div>
          </div>
        </Card>
        <div className="space-y-4">
          <Card title="Chính sách AI hiện hành">
            <div className="space-y-1 text-xs">
              <div>Provider: <b>{cfg().provider}</b></div>
              <div>Phân loại được phép: {cfg().allowed_classifications.join(', ')}</div>
              <div>Allowlist: {cfg().tools_allowlist.map((t: string) => <Badge key={t} className="mr-1 mt-1 bg-emerald-50 text-emerald-700 ring-emerald-200">{t}</Badge>)}</div>
              <div>Cấm: {cfg().denied_tools.map((t: string) => <Badge key={t} className="mr-1 mt-1 bg-red-50 text-red-700 ring-red-200">{t}</Badge>)}</div>
            </div>
          </Card>
          <Card title="Điều phối agents (CC16.12)" actions={<><button className="btn-ghost px-2 py-1 text-xs" onClick={orchestrate}>Chạy</button><button className="btn-danger px-2 py-1 text-xs" onClick={() => { stopRef.current = true }}><Square size={11} />Stop</button></>}>
            {agents.length ? agents.map((a) => <div key={a.name} className="flex justify-between py-1 text-xs"><span>{a.name}</span><span className={a.status.startsWith('TỪ') ? 'text-red-600' : ''}>{a.status}</span></div>) : <p className="text-xs text-ink-400">Coordinator gọi agent theo allowlist, least privilege, giới hạn chi phí 0 token (mô phỏng), có audit.</p>}
          </Card>
        </div>
      </div>
    </div>
  )
}

// ---------------- UI-16-02 ----------------
export function AiBriefing() {
  useDB()
  const nav = useNavigate()
  const [approved, setApproved] = useState<Record<string, boolean>>({})
  const P = currentPeriod()
  const alerts = scoped('risk', T('alerts')).filter((a) => !['closed', 'resolved'].includes(a.status)).sort((a, b) => ['critical', 'high', 'warning', 'info'].indexOf(a.severity) - ['critical', 'high', 'warning', 'info'].indexOf(b.severity))
  const top3 = alerts.slice(0, 3)
  const h = healthScore()
  const ts = taskStats(scoped('task', T('tasks')))
  // CC16.04 anomaly: so baseline 3 tháng
  const anomalies = ['net_revenue', 'gross_margin', 'otif', 'return_rate'].map((code) => {
    const cur = sampleOf(code, P)
    const hist = [1, 2, 3].map((i) => sampleOf(code, shiftPeriod(P, -i))?.value).filter((v): v is number => v != null)
    if (!cur || cur.quality !== 'valid' || cur.value == null) return { code, status: 'skip', note: `Nguồn ${cur?.quality ?? 'missing'} — không phân tích (không coi là bất thường)` }
    if (hist.length < 2) return { code, status: 'skip', note: 'Thiếu baseline lịch sử' }
    const mean = hist.reduce((a, b) => a + b, 0) / hist.length
    const dev = ((cur.value - mean) / Math.abs(mean)) * 100
    return { code, status: Math.abs(dev) > 8 ? 'candidate' : 'normal', note: `${dev > 0 ? '+' : ''}${dev.toFixed(1)}% so baseline 3 kỳ`, confidence: Math.min(0.9, Math.abs(dev) / 20) }
  })
  const recs = [
    { id: 'r1', title: 'Rà soát lịch chi tuần 3 để giữ tiền trên ngưỡng đệm', owner: 'fin', prio: 'P0', basis: 'Cảnh báo R11-CASH + dự báo dòng tiền', tradeoff: 'Có thể chậm thanh toán NCC không trọng yếu' },
    { id: 'r2', title: 'Đẩy nhanh tích hợp OMS↔WMS, bổ sung 1 kỹ sư tạm thời', owner: 'dx', prio: 'P1', basis: 'Dự án PRJ-101 đỏ, M2 trễ', tradeoff: 'Tăng chi phí ~50 triệu' },
  ]
  const createTask = (r: typeof recs[0]) => run(() => {
    const owner = T('users').find((u) => u.code === r.owner)!
    const t = insert('tasks', { code: 'T-' + (1000 + T('tasks').length + 1), title: r.title, department_id: owner.department_id, owner_id: owner.id, reviewer_id: T('users').find((u) => u.code === 'coo')!.id, status: 'draft', priority: r.prio, due_at: new Date(Date.now() + 5 * 864e5).toISOString(), acceptance: [{ text: 'Báo cáo kết quả xử lý', required: true, evidence: null }], contributors: [], source: { type: 'ai_recommendation', id: r.id, label: 'Đề xuất AI (người duyệt: ' + me().display_name + ')' } })
    audit('ai.recommendation.approve', 'tasks', t.id, null, { title: r.title })
    persist(); setApproved({ ...approved, [r.id]: true }); nav(`/tasks/${t.id}`)
  }, 'Bạn đã duyệt đề xuất → tạo việc NHÁP (chưa giao).')
  return (
    <div>
      <PageHeader ui="UI-16-02" title="Bản tin điều hành" subtitle={`Tạo lúc ${dt(nowIso())} · theo quyền của ${me().display_name} · fact và đề xuất được tách riêng.`} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Top 3 ngoại lệ hôm nay (CC16.03)">
          {top3.length ? top3.map((a) => <Link key={a.id} to={`/risks/alerts/${a.id}`} className="mb-2 block rounded-lg border border-ink-200 p-2 text-sm hover:border-brand-300"><div className="flex items-center gap-2"><SevBadge s={a.severity} /><b>{a.title}</b></div><div className="text-xs text-ink-500">Owner {userName(a.owner_id)} · hạn xử lý {dt(a.resolve_due_at)} · nguồn: rule {find('alert_rules', a.rule_id)?.code}</div></Link>) : <Empty text="Không có ngoại lệ trong phạm vi." />}
        </Card>
        <Card title="Tóm tắt hoạt động (CC16.02) — FACT">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>{ts.open} việc đang mở, {ts.overdue} quá hạn (MCC realtime).</li>
            <li>Điểm sức khoẻ: {h.score === null ? `chưa đủ dữ liệu (coverage ${h.coverage.toFixed(0)}%)` : h.score.toFixed(0)}; {h.criticalOpen.length} cảnh báo nghiêm trọng.</li>
            {check('finance', 'read', { cost_center_department_id: '__all__' } as any).ok && <li>Doanh thu thuần tháng: {money(sampleOf('net_revenue', P)?.value)} (Kế toán, đã xác minh).</li>}
            <li>Tồn kho: nguồn WMS <b>stale</b> — không dùng để kết luận.</li>
          </ul>
        </Card>
        <Card title="Phát hiện bất thường (CC16.04) — ứng viên, không phải kết luận" pad={false}>
          <Table rows={anomalies.map((a) => ({ ...a, id: a.code }))} cols={[{ key: 'code', label: 'Chỉ số', render: (a) => defOf(a.code)?.name_vi }, { key: 'status', label: 'Kết quả', render: (a) => (a.status === 'candidate' ? <Badge className="bg-amber-50 text-amber-800 ring-amber-200">Ứng viên bất thường</Badge> : a.status === 'normal' ? 'Bình thường' : <span className="text-ink-400">Bỏ qua</span>) }, { key: 'note', label: 'Chi tiết' }, { key: 'c', label: 'Confidence', render: (a: any) => (a.confidence ? `${(a.confidence * 100).toFixed(0)}%` : '—') }]} />
          <p className="px-3 py-2 text-[11px] text-ink-400">Bất thường không đồng nghĩa gian lận hay lỗi.</p>
        </Card>
        <Card title="Phân tích nguyên nhân (CC16.05): Tỷ lệ trả hàng 7% > mục tiêu 5%">
          <div className="space-y-2 text-sm">
            <div><b>Dữ kiện:</b> KR trả hàng 10 → 7 (mục tiêu 5); sự cố SC-0412 lô KAHLA (3 khiếu nại); blocker check-in "lỗi đóng gói lô KAHLA".</div>
            <div><b>Giả thuyết:</b> (1) lỗi lô L2612 đóng góp phần lớn; (2) đóng gói vận chuyển sàn.</div>
            <div><b>Dữ liệu còn thiếu:</b> lý do trả hàng theo SKU từ OMS; tồn kho (WMS stale).</div>
            <div><b>Cần xác minh:</b> QAQC xác nhận RCA; Kho đối chiếu tỷ lệ hư hỏng vận chuyển.</div>
            <p className="text-xs text-amber-700">Không khẳng định nguyên nhân khi chưa có bằng chứng.</p>
          </div>
        </Card>
        <Card title="Đề xuất xử lý (CC16.06) — người duyệt trước khi tạo việc" className="xl:col-span-2">
          {recs.map((r) => <div key={r.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3 text-sm"><div><b>{r.title}</b><div className="text-xs text-ink-500">Owner đề xuất {userName(T('users').find((u) => u.code === r.owner)?.id)} · {r.prio} · căn cứ: {r.basis} · đánh đổi: {r.tradeoff}</div></div>{approved[r.id] ? <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Đã tạo nháp</Badge> : <button className="btn-primary" onClick={() => createTask(r)}>Duyệt & tạo việc nháp</button>}</div>)}
        </Card>
      </div>
    </div>
  )
}

// ---------------- UI-16-03 ----------------
export function AiDrafts() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('okr')
  const [goal, setGoal] = useState('Giảm tỷ lệ hàng trả lại kênh TMĐT')
  const [draft, setDraft] = useState<any>(null)
  const [plan, setPlan] = useState<any>(null)
  const genOkr = () => {
    const n = goal.toLowerCase()
    const giam = /giảm|hạ/.test(n)
    setDraft({ title: goal, krs: [
      { title: giam ? 'Tỷ lệ hàng trả lại TMĐT' : 'Chỉ số chính', baseline: giam ? 7 : 0, target: giam ? 4 : 100, unit: '%', direction: giam ? 'decrease' : 'increase' },
      { title: 'Tỷ lệ đơn đóng gói đạt chuẩn kiểm tra', baseline: 92, target: 99, unit: '%', direction: 'increase' },
      { title: 'Thời gian xử lý khiếu nại trung bình', baseline: 48, target: 24, unit: 'giờ', direction: 'decrease' },
    ], note: 'Baseline lấy từ dữ liệu hiện có (KR trả hàng 7%); hai KR còn lại là GIẢ ĐỊNH cần owner xác nhận.' })
  }
  const saveOkr = () => run(() => {
    const cyc = T('okr_cycles').find((c) => c.status === 'registration') ?? T('okr_cycles')[0]
    const o = insert('objectives', { code: 'OAI' + (T('objectives').length + 1), cycle_id: cyc.id, scope_type: rolesOf(me()).has('HEAD') ? 'department' : 'individual', department_id: me().department_id, title: draft.title, owner_id: me().id, status: 'draft', version_no: 1, ai_drafted: true })
    draft.krs.forEach((k: any) => insert('key_results', { ...k, objective_id: o.id, metric_mode: 'number', current: null, weight: 1, owner_id: me().id, confidence: 'medium' }))
    persist(); nav(`/okrs/objectives/${o.id}`)
  }, 'Đã lưu OKR NHÁP — quản lý phải duyệt.')
  const genPlan = () => setPlan({ title: 'Kế hoạch giảm trả hàng TMĐT – 6 tuần', items: [
    { code: '1', title: 'Phân tích lý do trả hàng theo SKU (OMS)', owner: 'staff', weeks: 1 },
    { code: '2', title: 'Chuẩn hoá quy cách đóng gói 3 cỡ thùng', owner: 'wh', weeks: 2 },
    { code: '3', title: 'Kiểm tra 100% lô KAHLA trước xuất', owner: 'qa', weeks: 2 },
    { code: '4', title: 'Cập nhật SOP xử lý khiếu nại v2', owner: 'sales', weeks: 1 },
  ], capacity_note: 'Giả định mỗi owner dành 20% thời gian/tuần — cần xác nhận với trưởng đơn vị.' })
  const savePlan = () => run(() => {
    const issues: string[] = []
    plan.items.forEach((i: any) => { const u = T('users').find((x) => x.code === i.owner); if (!u || u.status !== 'active') issues.push(`Owner "${i.owner}" không hợp lệ`); const cap = T('capacity').find((c) => c.user_id === u?.id); if (cap && cap.planned_h > cap.capacity_h) issues.push(`${u?.display_name} đang quá tải`) })
    if (issues.length && !confirm('Validate phát hiện:\n' + issues.join('\n') + '\nVẫn lưu nháp?')) return
    const p = insert('plans', { code: 'PL-AI-' + Math.floor(Math.random() * 900 + 100), family_id: 'fam-' + crypto.randomUUID().slice(0, 8), title: plan.title, department_id: me().department_id, period: shiftPeriod(currentPeriod(), 1), plan_type: 'monthly', owner_id: me().id, status: 'draft', version_no: 1, items: plan.items.map((i: any) => ({ title: i.title, target: `${i.weeks} tuần · ${userName(T('users').find((x) => x.code === i.owner)?.id)}` })), target: 'Trả hàng ≤ 4%', ai_drafted: true })
    persist(); nav(`/planning/${p.id}`)
  }, 'Đã lưu kế hoạch NHÁP (validate xong, chờ duyệt).')
  return (
    <div>
      <PageHeader ui="UI-16-03" title="AI soạn kế hoạch, OKR và việc" subtitle="Mọi kết quả là bản NHÁP — validate và người quản lý duyệt trước khi publish." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'okr', label: 'Xây OKRs (CC16.08)' }, { key: 'plan', label: 'Lập kế hoạch/WBS (CC16.07)' }, { key: 'meet', label: 'Chuyển họp thành việc (CC16.09)' }]} />
      {tab === 'okr' && (
        <Card>
          <div className="flex gap-2"><input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} /><button className="btn-primary" onClick={genOkr}><Sparkles size={14} />Soạn nháp</button></div>
          {draft && <div className="mt-4 rounded-lg border border-violet-200 bg-violet-50/40 p-3"><b>O: {draft.title}</b><table className="mt-2 w-full text-sm"><thead><tr><th className="th">KR</th><th className="th">Baseline</th><th className="th">Target</th><th className="th">Hướng</th></tr></thead><tbody>{draft.krs.map((k: any, i: number) => <tr key={i}><td className="td"><input className="input" value={k.title} onChange={(e) => { draft.krs[i].title = e.target.value; setDraft({ ...draft }) }} /></td><td className="td"><input className="input w-20" type="number" value={k.baseline} onChange={(e) => { draft.krs[i].baseline = Number(e.target.value); setDraft({ ...draft }) }} /></td><td className="td"><input className="input w-20" type="number" value={k.target} onChange={(e) => { draft.krs[i].target = Number(e.target.value); setDraft({ ...draft }) }} /></td><td className="td">{k.direction === 'decrease' ? 'Giảm' : 'Tăng'} ({k.unit})</td></tr>)}</tbody></table><p className="mt-2 text-xs text-amber-700">{draft.note}</p><button className="btn-primary mt-2" onClick={saveOkr}>Lưu nháp OKR</button></div>}
        </Card>
      )}
      {tab === 'plan' && (
        <Card>
          <button className="btn-primary" onClick={genPlan}><Sparkles size={14} />Soạn kế hoạch giảm trả hàng</button>
          {plan && <div className="mt-4 rounded-lg border border-violet-200 bg-violet-50/40 p-3"><b>{plan.title}</b><ul className="mt-2 space-y-1 text-sm">{plan.items.map((i: any) => <li key={i.code}>{i.code}. {i.title} — {userName(T('users').find((x) => x.code === i.owner)?.id)} · {i.weeks} tuần</li>)}</ul><p className="mt-2 text-xs text-amber-700">{plan.capacity_note}</p><button className="btn-primary mt-2" onClick={savePlan}>Validate & lưu nháp</button></div>}
        </Card>
      )}
      {tab === 'meet' && (
        <Card>
          <p className="text-sm">Trích action từ biên bản đã xác nhận mà bạn có quyền xem → preview → xác nhận tạo một lần (idempotent).</p>
          <ul className="mt-2 space-y-1">{scoped('meeting', T('meetings')).filter((m) => m.actions?.length).map((m) => <li key={m.id}><Link className="link text-sm" to={`/meetings/${m.id}`}>{m.title}</Link> <span className="text-xs text-ink-400">· {m.actions.length} action · biên bản {m.minutes.status === 'confirmed' ? 'đã xác nhận' : 'nháp (chưa được tạo việc)'}</span></li>)}</ul>
        </Card>
      )}
    </div>
  )
}

// ---------------- UI-16-04 ----------------
export function AiScenarios() {
  useDB()
  const [g, setG] = useState(0)
  const [mkt, setMkt] = useState(0)
  const P = currentPeriod()
  const hist = Array.from({ length: 13 }, (_, i) => shiftPeriod(P, i - 12)).map((p) => ({ p, v: sampleOf('net_revenue', p)?.value ?? null }))
  // seasonal naive + trend; backtest 3 kỳ
  const vals = hist.map((h) => h.v as number)
  const trend = (vals[12] - vals[0]) / 12
  const back = [10, 11, 12].map((i) => ({ actual: vals[i], pred: vals[i - 1] + trend }))
  const mape = back.reduce((s, b) => s + Math.abs(b.actual - b.pred) / b.actual, 0) / back.length
  const fc = [1, 2, 3].map((k) => { const v = vals[12] + trend * k; return { p: shiftPeriod(P, k), v, lo: v * (1 - mape * 1.96), hi: v * (1 + mape * 1.96) } })
  const data = [...hist.map((h) => ({ p: h.p.slice(2), actual: h.v ? +(h.v / 1e9).toFixed(2) : null })), ...fc.map((f) => ({ p: f.p.slice(2), fc: +(f.v / 1e9).toFixed(2), band: [+(f.lo / 1e9).toFixed(2), +(f.hi / 1e9).toFixed(2)] }))]
  const base = fc[0].v
  const simRev = base * (1 + g / 100) * (1 + (mkt / 100) * 0.35)
  const simCost = (mkt / 100) * 0.04 * base
  return (
    <div>
      <PageHeader ui="UI-16-04" title="Dự báo và mô phỏng" subtitle="Model version, train window, khoảng tin cậy, backtest và nguồn; tách actual. Mô phỏng không sửa kế hoạch/actual." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Dự báo doanh thu 3 tháng (CC16.10)" className="xl:col-span-2">
          <div className="h-64"><ResponsiveContainer><ComposedChart data={data}><CartesianGrid strokeDasharray="3 3" stroke="#eef0f2" /><XAxis dataKey="p" fontSize={10} /><YAxis fontSize={11} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} /><Area dataKey="band" name="Khoảng tin cậy ~95%" fill="#e0e7ff" stroke="none" /><Line dataKey="actual" name="Actual (tỷ)" stroke="#2b8464" strokeWidth={2} /><Line dataKey="fc" name="Dự báo (tỷ)" stroke="#6366f1" strokeDasharray="4 3" /></ComposedChart></ResponsiveContainer></div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-ink-600 md:grid-cols-4"><div>Model: <b>trend-naive-demo v0.2</b></div><div>Train window: 13 tháng</div><div>Backtest MAPE 3 kỳ: <b>{(mape * 100).toFixed(1)}%</b></div><div>Nguồn: metric_samples net_revenue</div></div>
        </Card>
        <Card title="Mô phỏng (CC16.11)">
          <Field label={`Tăng trưởng thị trường: ${g}%`}><input type="range" min={-15} max={15} value={g} onChange={(e) => setG(Number(e.target.value))} className="w-full" /></Field>
          <Field label={`Tăng ngân sách marketing: ${mkt}%`}><input type="range" min={0} max={100} step={5} value={mkt} onChange={(e) => setMkt(Number(e.target.value))} className="w-full" /></Field>
          <div className="mt-3 space-y-1 text-sm"><div>DT tháng tới (cơ sở): <b>{money(base)}</b></div><div>DT kịch bản: <b>{money(simRev)}</b> ({(((simRev / base) - 1) * 100).toFixed(1)}%)</div><div>Chi phí MKT thêm: {money(simCost)}</div></div>
          <p className="mt-2 text-[11px] text-amber-700">Giới hạn: hệ số phản ứng marketing 0,35 là giả định minh hoạ; không dùng để ra quyết định khi chưa hiệu chỉnh với dữ liệu thật.</p>
        </Card>
      </div>
    </div>
  )
}
