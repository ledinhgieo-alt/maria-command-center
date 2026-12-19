import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check, CheckCheck } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB } from '../lib/db'
import { me } from '../lib/rbac'
import { ago, dt } from '../lib/format'
import { emit } from '../lib/events'
import { Badge, Card, Empty, Field, InfoBanner, PageHeader, run, SevBadge, Table, Tabs, toast } from '../components/ui'

// ---------------- UI-17-01 ----------------
export function NotificationInbox() {
  useDB()
  const u = me()
  const [tab, setTab] = useState('unread')
  const [sev, setSev] = useState('')
  const all = T('notifications').filter((n) => n.user_id === u.id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  const list = all.filter((n) => (tab === 'unread' ? !n.read_at : tab === 'unack' ? n.severity === 'critical' && !n.ack_at : tab === 'digest' ? n.held_for_digest : true) && (!sev || n.severity === sev))
  const markRead = (n: any) => { if (!n.read_at) { n.read_at = nowIso(); persist() } }
  const ack = (n: any) => run(() => { n.ack_at = nowIso(); n.read_at ??= nowIso(); insert('notification_acks', { notification_id: n.id, user_id: u.id, event_type: n.event_type, at: n.ack_at }); audit('notification.ack', 'notifications', n.id, null, { ack_at: n.ack_at }); persist() }, 'Đã xác nhận tiếp nhận (khác "đã đọc" và "đã xử lý").')
  const simulateRetry = () => {
    const before = T('notifications').filter((n) => n.user_id === u.id).length
    const key = `demo-retry:${new Date().toISOString().slice(0, 13)}`
    for (let i = 0; i < 3; i++) emit('task.assigned', 'task', 'demo', { title: 'Demo: sự kiện task.assigned được worker gửi lại 3 lần (retry)', link: '/tasks/my', recipients: [u.id], dedupe_key: key })
    persist()
    toast('info', `Worker xử lý 3 lần → inbox thêm ${T('notifications').filter((n) => n.user_id === u.id).length - before} thông báo (dedupe theo event/user/channel).`)
  }
  return (
    <div>
      <PageHeader ui="UI-17-01" title="Hộp thông báo" subtitle="Thông báo không đồng nghĩa đã xử lý. Đã đọc ≠ đã xác nhận tiếp nhận ≠ đã xử lý. Critical không bị âm thầm tắt." actions={<><button className="btn-ghost" onClick={simulateRetry}>Mô phỏng retry ×3</button><button className="btn-ghost" onClick={() => { all.forEach((n) => (n.read_at ??= nowIso())); persist() }}><CheckCheck size={14} />Đánh dấu đã đọc</button></>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'unread', label: `Chưa đọc (${all.filter((n) => !n.read_at).length})` }, { key: 'unack', label: `Critical chưa xác nhận (${all.filter((n) => n.severity === 'critical' && !n.ack_at).length})` }, { key: 'digest', label: `Giữ cho digest (${all.filter((n) => n.held_for_digest).length})` }, { key: 'all', label: `Tất cả (${all.length})` }]} />
      <div className="mb-3"><select className="input w-auto" value={sev} onChange={(e) => setSev(e.target.value)}><option value="">Mọi mức</option><option value="critical">Nghiêm trọng</option><option value="high">Cao</option><option value="warning">Cảnh báo</option><option value="info">Thông tin</option></select></div>
      <div className="space-y-2">
        {list.map((n) => (
          <div key={n.id} className={`card flex flex-wrap items-start gap-3 p-3 ${!n.read_at ? 'border-brand-300 bg-brand-50/30' : ''} ${n.severity === 'critical' && !n.ack_at ? 'border-red-300 bg-red-50/40' : ''}`}>
            <div className="mt-0.5">{n.severity === 'critical' ? <AlertTriangle className="text-red-600" size={18} /> : <span className={`mt-1.5 block h-2 w-2 rounded-full ${n.read_at ? 'bg-ink-300' : 'bg-brand-500'}`} />}</div>
            <div className="min-w-0 flex-1">
              <Link to={n.link ?? '#'} onClick={() => markRead(n)} className="font-medium hover:text-brand-700">{n.title}</Link>
              {n.body && <div className="text-sm text-ink-600">{n.body}</div>}
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-400"><SevBadge s={n.severity} /><span className="font-mono">{n.event_type}</span><span>{ago(n.created_at)}</span>{n.read_at && <span>· đã đọc</span>}{n.ack_at && <span className="text-emerald-700">· đã xác nhận {dt(n.ack_at)}</span>}{n.held_for_digest && <Badge className="bg-ink-100 ring-ink-200">Giờ yên lặng → digest</Badge>}</div>
            </div>
            <div className="flex gap-1">
              {!n.read_at && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => markRead(n)}><Check size={12} />Đã đọc</button>}
              {!n.ack_at && (n.severity === 'critical' || n.severity === 'high') && <button className="btn-primary px-2 py-1 text-xs" onClick={() => ack(n)}>Xác nhận tiếp nhận</button>}
            </div>
          </div>
        ))}
        {!list.length && <Card><Empty text="Không có thông báo." /></Card>}
      </div>
    </div>
  )
}

// ---------------- UI-17-02 ----------------
export function NotificationSettings() {
  useDB()
  const u = me()
  let pref = T('notification_preferences').find((p) => p.user_id === u.id)
  if (!pref) { pref = insert('notification_preferences', { user_id: u.id, channels: { in_app: true, email: false, zalo: false }, digest: 'none', quiet_hours: null }); persist() }
  const p = pref
  const connectors = T('integrations')
  const set = (patch: any) => run(() => { Object.assign(p, patch); p.version++; persist() }, 'Đã lưu cài đặt.')
  const matrix = [['critical', 'In-app + kênh ngoài theo policy, gửi song song cấp có quyền, BỎ QUA giờ yên lặng'], ['high', 'In-app ngay; nhắc lại theo SLA'], ['warning', 'In-app; có thể gom digest'], ['info', 'In-app; có thể gom digest']]
  return (
    <div>
      <PageHeader ui="UI-17-02" title="Cài đặt thông báo" subtitle="Kênh và tần suất; giờ yên lặng và digest không áp dụng cho critical. Không gửi kênh ngoài khi chưa có connector được duyệt." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Kênh nhận (CC17.06)">
          {([['in_app', 'Trong ứng dụng', true], ['email', 'Email', false], ['zalo', 'Zalo OA', false]] as const).map(([k, l, ok]) => (
            <label key={k} className="flex items-center justify-between border-b border-ink-100 py-2 text-sm last:border-0">
              <span>{l} {!ok && <span className="text-xs text-amber-700">— chưa có connector được duyệt</span>}</span>
              <input type="checkbox" checked={!!p.channels[k]} disabled={k === 'in_app' || !ok} onChange={(e) => set({ channels: { ...p.channels, [k]: e.target.checked } })} />
            </label>
          ))}
          <p className="mt-2 text-[11px] text-ink-400">Kênh ngoài không chứa dữ liệu nhạy cảm — chỉ tiêu đề + link vào MCC (CC17.04).</p>
        </Card>
        <Card title="Tần suất & giờ yên lặng">
          <Field label="Digest"><select className="input" value={p.digest} onChange={(e) => set({ digest: e.target.value })}><option value="none">Gửi ngay</option><option value="hourly">Gom theo giờ</option><option value="daily">Gom cuối ngày</option></select></Field>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="Giờ yên lặng từ"><input className="input" type="time" value={p.quiet_hours?.from ?? ''} onChange={(e) => set({ quiet_hours: { from: e.target.value, to: p.quiet_hours?.to ?? '07:00' } })} /></Field>
            <Field label="đến"><input className="input" type="time" value={p.quiet_hours?.to ?? ''} onChange={(e) => set({ quiet_hours: { from: p.quiet_hours?.from ?? '22:00', to: e.target.value } })} /></Field>
          </div>
          {p.quiet_hours && <button className="link mt-2 text-xs" onClick={() => set({ quiet_hours: null })}>Tắt giờ yên lặng</button>}
          <InfoBanner>Cảnh báo critical luôn được gửi kể cả trong giờ yên lặng (trừ policy đã duyệt).</InfoBanner>
        </Card>
        <Card title="Ma trận mức độ × kênh (CC17.05)" className="xl:col-span-2" pad={false}>
          <Table rows={matrix.map(([s, d]) => ({ id: s, s, d }))} cols={[{ key: 's', label: 'Mức', render: (r) => <SevBadge s={r.s} /> }, { key: 'd', label: 'Chính sách gửi' }]} />
        </Card>
        <Card title="Nhắc hạn & họp (CC17.02)" className="xl:col-span-2">
          <p className="text-sm">Nhắc trước hạn {T('config_items').find((c) => c.key === 'task_due_soon_hours')?.value}h theo múi giờ Asia/Ho_Chi_Minh; nhắc tự huỷ nếu việc đã đóng hoặc cuộc họp bị huỷ.</p>
          <button className="btn-ghost mt-2" onClick={() => {
            const soon = T('tasks').filter((t) => t.owner_id === u.id && !['completed', 'cancelled'].includes(t.status) && Date.parse(t.due_at) > Date.now() && Date.parse(t.due_at) < Date.now() + 48 * 3600e3)
            soon.forEach((t) => emit('task.due_soon', 'task', t.id, { title: `Sắp đến hạn: ${t.title} (${dt(t.due_at)})`, link: `/tasks/${t.id}`, recipients: [u.id], severity: 'warning', dedupe_key: `due:${t.id}:${t.due_at}` }))
            const mts = T('meetings').filter((m) => m.status === 'scheduled' && m.attendees.some((a: any) => a.user_id === u.id) && Date.parse(m.start_at) < Date.now() + 48 * 3600e3 && Date.parse(m.start_at) > Date.now())
            mts.forEach((m) => emit('meeting.reminder', 'meeting', m.id, { title: `Sắp họp: ${m.title} (${dt(m.start_at)})`, link: `/meetings/${m.id}`, recipients: [u.id], dedupe_key: `mt:${m.id}` }))
            persist(); toast('info', `Scheduler chạy: ${soon.length} nhắc việc, ${mts.length} nhắc họp (dedupe).`)
          }}>Chạy scheduler nhắc ngay</button>
        </Card>
      </div>
    </div>
  )
}
