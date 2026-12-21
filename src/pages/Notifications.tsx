import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Bell, Calendar, CheckSquare, FileText, MessageSquare, Target } from 'lucide-react'
import { audit, insert, nowIso, persist, T, useDB } from '../lib/db'
import { me } from '../lib/rbac'
import { date, dt, time } from '../lib/format'
import { emit } from '../lib/events'
import { Card, Check, Col, Empty, Field, Grid, InfoBanner, Kpi, KpiRow, Kv, ListRow, PageHeader, Pill, run, Tabs, Toggle, toast, type Tone } from '../components/ui'
import { BarChart3 } from 'lucide-react'

const SEV: Record<string, [Tone, string]> = { critical: ['red', 'Nghiêm trọng'], high: ['amber', 'Cao'], warning: ['amber', 'Cảnh báo'], info: ['blue', 'Thông tin'] }
function kindOf(n: any): { icon: any; tone: Tone; pill: [Tone, string] } {
  const e = n.event_type ?? ''
  if (n.severity === 'critical' && !n.ack_at) return { icon: AlertTriangle, tone: 'red', pill: ['red', 'Xác nhận tiếp nhận'] }
  if (n.read_at && !(n.severity === 'critical' && !n.ack_at)) return { icon: e.startsWith('approval') ? FileText : e.startsWith('task') ? CheckSquare : e.startsWith('meeting') ? Calendar : FileText, tone: 'gray', pill: ['gray', n.ack_at ? 'Đã tiếp nhận' : 'Đã đọc'] }
  if (e.startsWith('approval')) return { icon: FileText, tone: 'amber', pill: ['amber', 'Chờ duyệt'] }
  if (e.startsWith('task')) return { icon: CheckSquare, tone: 'green', pill: ['blue', 'Mở công việc'] }
  if (e.startsWith('meeting')) return { icon: Calendar, tone: 'green', pill: ['blue', 'Mở lịch'] }
  if (e.startsWith('okr') || e.includes('reminder')) return { icon: Target, tone: 'blue', pill: ['blue', 'Nhắc việc'] }
  if (e.startsWith('alert') || e.startsWith('risk')) return { icon: AlertTriangle, tone: 'amber', pill: SEV[n.severity] ?? ['amber', 'Cảnh báo'] }
  return { icon: Bell, tone: 'green', pill: ['blue', 'Thông tin'] }
}

// ---------------- UI-17-01 ----------------
export function NotificationInbox() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const [tab, setTab] = useState('unread')
  const [sel, setSel] = useState<string | null>(null)
  const all = T('notifications').filter((n) => n.user_id === u.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  const isImportant = (n: any) => n.severity === 'critical' || n.severity === 'high'
  const list = all.filter((n) => (tab === 'unread' ? !n.read_at : tab === 'important' ? isImportant(n) : tab === 'digest' ? n.held_for_digest : true))
  const cur = all.find((n) => n.id === sel) ?? list[0] ?? null
  const markRead = (n: any) => { if (!n.read_at) { n.read_at = nowIso(); persist() } }
  const ack = (n: any) => run(() => { n.ack_at = nowIso(); n.read_at ??= nowIso(); insert('notification_acks', { notification_id: n.id, user_id: u.id, event_type: n.event_type, at: n.ack_at }); audit('notification.ack', 'notifications', n.id, null, { ack_at: n.ack_at }); persist() }, 'Đã xác nhận tiếp nhận (khác "đã đọc" và "đã xử lý").')
  const simulateRetry = () => {
    const before = T('notifications').filter((n) => n.user_id === u.id).length
    const key = `demo-retry:${new Date().toISOString().slice(0, 13)}`
    for (let i = 0; i < 3; i++) emit('task.assigned', 'task', 'demo', { title: 'Demo: sự kiện task.assigned được worker gửi lại 3 lần (retry)', link: '/tasks/my', recipients: [u.id], dedupe_key: key })
    persist()
    toast('info', `Worker xử lý 3 lần → inbox thêm ${T('notifications').filter((n) => n.user_id === u.id).length - before} thông báo (dedupe theo event/user/channel).`)
  }
  const month = new Date().getMonth() + 1
  const dueSoon = T('tasks').filter((t) => t.owner_id === u.id && !['completed', 'cancelled'].includes(t.status) && Date.parse(t.due_at) < Date.now() + 72 * 3600e3).length
  const today = new Date().toISOString().slice(0, 10)
  const groups: [string, any[]][] = [[`HÔM NAY · ${date(nowIso())}`, list.filter((n) => n.created_at.slice(0, 10) === today)], ['TRƯỚC ĐÓ', list.filter((n) => n.created_at.slice(0, 10) !== today)]]
  return (
    <div>
      <PageHeader ui="UI-17-01" title="Hộp thông báo" subtitle="Thông báo và nhắc việc · Theo quyền" actions={<><button className="btn-ghost" onClick={simulateRetry}>Mô phỏng retry ×3</button><button className="btn-primary" onClick={() => { all.forEach((n) => (n.read_at ??= nowIso())); persist(); toast('ok', 'Đã đánh dấu đã đọc (critical vẫn cần xác nhận tiếp nhận)') }}>Đánh dấu đã đọc</button></>} />
      <KpiRow>
        <Kpi label="Chưa đọc" value={all.filter((n) => !n.read_at).length} sub="Trong hộp thư" icon={BarChart3} />
        <Kpi label="Quan trọng" value={all.filter((n) => isImportant(n) && !n.ack_at).length} tone="red" sub="Cần tiếp nhận" icon={BarChart3} />
        <Kpi label="Đã tiếp nhận" value={all.filter((n) => n.ack_at).length} sub={`Tháng ${month}`} icon={BarChart3} />
        <Kpi label="Nhắc việc" value={dueSoon} sub="Đến hạn" icon={BarChart3} />
      </KpiRow>
      <Grid>
        <Card title="Hộp thông báo">
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'unread', label: 'Chưa đọc' }, { key: 'all', label: 'Tất cả' }, { key: 'important', label: 'Quan trọng' }, { key: 'digest', label: 'Giữ cho digest' }]} />
          {groups.filter(([, xs]) => xs.length).map(([g, xs]) => (
            <div key={g}>
              <div className="kicker mt-2 py-2">{g}</div>
              {xs.map((n) => { const k = kindOf(n); return <ListRow key={n.id} icon={k.icon} tone={k.tone} title={n.title} sub={`${n.created_at.slice(0, 10) === today ? time(n.created_at) : date(n.created_at).slice(0, 5)} · ${n.event_type}${n.held_for_digest ? ' · giờ yên lặng → digest' : ''}`} right={<Pill tone={k.pill[0]}>{k.pill[1]}</Pill>} onClick={() => { setSel(n.id); markRead(n) }} /> })}
            </div>
          ))}
          {!list.length && <Empty text="Không có thông báo." />}
        </Card>
        <Card title="Thông báo đã chọn">
          {cur ? <>
            <div className="grid grid-cols-2 gap-4">
              <Kv label="Mã">{cur.title.match(/[A-Z]{2,4}-\d+/)?.[0] ?? cur.entity_type?.toUpperCase() ?? '—'}</Kv>
              <Kv label="Loại">{cur.event_type?.split('.')[0] === 'alert' ? 'Cảnh báo' : cur.event_type?.split('.')[0] === 'approval' ? 'Phê duyệt' : cur.event_type?.split('.')[0] === 'task' ? 'Công việc' : 'Thông báo'}</Kv>
              <Kv label="Độ nghiêm trọng"><Pill tone={(SEV[cur.severity] ?? SEV.info)[0]}>{(SEV[cur.severity] ?? SEV.info)[1]}</Pill></Kv>
              <Kv label="Đọc">{cur.ack_at ? `Đã tiếp nhận ${dt(cur.ack_at)}` : cur.read_at ? 'Đã đọc · chưa xác nhận' : 'Chưa xác nhận'}</Kv>
            </div>
            <div className="mt-3"><Field label="Nội dung"><div className="input min-h-[80px] whitespace-pre-line py-2">{cur.body || cur.title}</div></Field></div>
            <div className="mt-3 flex flex-wrap gap-2">
              {!cur.ack_at && isImportant(cur) && <button className="btn-primary" onClick={() => ack(cur)}>Tiếp nhận</button>}
              {cur.link && <button className="btn-ghost" onClick={() => { markRead(cur); nav(cur.link) }}>Mở hồ sơ</button>}
            </div>
            <div className="mt-3"><InfoBanner>Đã đọc khác với xác nhận tiếp nhận hoặc đã xử lý.</InfoBanner></div>
          </> : <Empty text="Chọn một thông báo để xem chi tiết." />}
        </Card>
      </Grid>
    </div>
  )
}

// ---------------- UI-17-02 ----------------
const TYPES: [string, string][] = [['task', 'Giao việc'], ['deadline', 'Nhắc deadline'], ['approval', 'Phê duyệt'], ['critical', 'Cảnh báo nghiêm trọng'], ['digest', 'Bản tin tổng hợp']]
export function NotificationSettings() {
  useDB()
  const u = me()
  let pref = T('notification_preferences').find((p) => p.user_id === u.id)
  if (!pref) { pref = insert('notification_preferences', { user_id: u.id, channels: { in_app: true, email: false, zalo: false }, digest: 'none', quiet_hours: null }); persist() }
  const p = pref
  const [matrix, setMatrix] = useState<Record<string, { in_app: boolean; email: boolean; zalo: boolean }>>(() => p.matrix ?? Object.fromEntries(TYPES.map(([k]) => [k, { in_app: true, email: true, zalo: false }])))
  const [f, setF] = useState({ briefing: p.briefing_at ?? '07:30', remind: p.remind_before ?? 'Trước 24 giờ', quiet: p.quiet_hours ? `${p.quiet_hours.from} – ${p.quiet_hours.to}` : '21:00 – 07:00', tz: 'Asia/Ho_Chi_Minh' })
  const [ackCritical, setAckCritical] = useState(true)
  const save = () => run(() => {
    const m = f.quiet.match(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/)
    Object.assign(p, { matrix, briefing_at: f.briefing, remind_before: f.remind, quiet_hours: m ? { from: m[1], to: m[2] } : null, channels: { in_app: true, email: Object.values(matrix).some((x) => x.email), zalo: false } })
    p.version++; audit('notification.preferences.update', 'notification_preferences', p.id, null, { matrix }); persist()
  }, 'Đã lưu cài đặt (critical vẫn tuân thủ policy chuyển cấp).')
  const scheduler = () => {
    const soon = T('tasks').filter((t) => t.owner_id === u.id && !['completed', 'cancelled'].includes(t.status) && Date.parse(t.due_at) > Date.now() && Date.parse(t.due_at) < Date.now() + 48 * 3600e3)
    soon.forEach((t) => emit('task.due_soon', 'task', t.id, { title: `Sắp đến hạn: ${t.title} (${dt(t.due_at)})`, link: `/tasks/${t.id}`, recipients: [u.id], severity: 'warning', dedupe_key: `due:${t.id}:${t.due_at}` }))
    const mts = T('meetings').filter((m) => m.status === 'scheduled' && m.attendees.some((a: any) => a.user_id === u.id) && Date.parse(m.start_at) < Date.now() + 48 * 3600e3 && Date.parse(m.start_at) > Date.now())
    mts.forEach((m) => emit('meeting.reminder', 'meeting', m.id, { title: `Sắp họp: ${m.title} (${dt(m.start_at)})`, link: `/meetings/${m.id}`, recipients: [u.id], dedupe_key: `mt:${m.id}` }))
    persist(); toast('info', `Scheduler chạy: ${soon.length} nhắc việc, ${mts.length} nhắc họp (dedupe).`)
  }
  const tog = (k: string, ch: 'in_app' | 'email' | 'zalo', v: boolean) => setMatrix({ ...matrix, [k]: { ...matrix[k], [ch]: v } })
  return (
    <div>
      <PageHeader ui="UI-17-02" title="Cài đặt thông báo" subtitle="Tùy chỉnh kênh, tần suất và khung giờ" actions={<button className="btn-primary" onClick={save}>Lưu cài đặt</button>} />
      <Grid>
        <Col>
          <Card title="Kênh thông báo">
            <div className="overflow-x-auto"><table className="w-full">
              <thead><tr><th className="th">Loại thông báo</th><th className="th">Trong app</th><th className="th">Email</th><th className="th">Zalo</th></tr></thead>
              <tbody>{TYPES.map(([k, l]) => <tr key={k}><td className="td font-semibold">{l}</td><td className="td"><Toggle on={matrix[k]?.in_app ?? true} disabled={k === 'critical'} onChange={(v) => tog(k, 'in_app', v)} /></td><td className="td"><Toggle on={matrix[k]?.email ?? false} disabled={k === 'critical'} onChange={(v) => tog(k, 'email', v)} /></td><td className="td"><Toggle on={false} disabled /></td></tr>)}</tbody>
            </table></div>
            <div className="mt-3"><InfoBanner>Cảnh báo nghiêm trọng tuân thủ policy chuyển cấp; không thể tắt tùy tiện. Kênh ngoài chỉ gửi tiêu đề + link (demo không gửi thật).</InfoBanner></div>
          </Card>
          <Card title="Tần suất bản tin">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Daily Briefing"><input className="input" value={f.briefing} onChange={(e) => setF({ ...f, briefing: e.target.value })} /></Field>
              <Field label="Nhắc công việc"><select className="input" value={f.remind} onChange={(e) => setF({ ...f, remind: e.target.value })}>{['Trước 4 giờ', 'Trước 24 giờ', 'Trước 48 giờ'].map((x) => <option key={x}>{x}</option>)}</select></Field>
              <Field label="Giờ yên lặng" hint="Không áp dụng cho critical"><input className="input" value={f.quiet} onChange={(e) => setF({ ...f, quiet: e.target.value })} /></Field>
              <Field label="Múi giờ"><input className="input" readOnly value={f.tz} /></Field>
            </div>
            <div className="mt-3 flex gap-2"><button className="btn-primary" onClick={save}>Lưu cài đặt</button><button className="btn-ghost" onClick={scheduler}>Chạy scheduler nhắc ngay</button></div>
          </Card>
        </Col>
        <Col>
          <Card title="Trạng thái kết nối">
            <ListRow icon={Bell} title="Thông báo trong app" sub="Đang hoạt động" right={<Pill tone="green">Hoạt động</Pill>} />
            <ListRow icon={MessageSquare} tone="amber" title="Email doanh nghiệp" sub="Cấu hình minh họa" right={<Pill tone="amber">Chờ xác minh</Pill>} />
            <ListRow icon={MessageSquare} title="Zalo" sub="Chưa kết nối" right={<Pill tone="gray">Chưa cấu hình</Pill>} />
          </Card>
          <Card title="Xác nhận tiếp nhận">
            <Check checked={ackCritical} title="Yêu cầu critical cần ACK" sub="Theo policy" onChange={() => { setAckCritical(true); toast('info', 'Critical luôn yêu cầu ACK theo policy — không tắt được.') }} />
            <Check checked title="Thông báo đã đọc" sub="Không đồng nghĩa giải quyết" />
          </Card>
        </Col>
      </Grid>
    </div>
  )
}
