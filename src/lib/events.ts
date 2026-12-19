// Transactional outbox → worker (chạy ngay trong demo) → notifications có dedupe.
import { getSessionUserId, insert, nowIso, T, uuid, find } from './db'

export type Severity = 'info' | 'warning' | 'high' | 'critical'

export function emit(
  event_type: string,
  aggregate_type: string,
  aggregate_id: string,
  payload: { title: string; body?: string; link?: string; recipients: (string | undefined | null)[]; severity?: Severity; dedupe_key?: string },
) {
  const ev = insert('outbox_events', {
    event_id: uuid(),
    event_type,
    aggregate_type,
    aggregate_id,
    actor_id: getSessionUserId(),
    correlation_id: 'corr_' + Math.random().toString(36).slice(2, 9),
    payload: { title: payload.title, link: payload.link, severity: payload.severity ?? 'info' },
    occurred_at: nowIso(),
    processed_at: null,
    attempts: 0,
  })
  deliver(ev.id, payload)
  return ev
}

/** Worker: at-least-once, consumer dedupe theo event/user/channel hoặc dedupe_key nghiệp vụ */
function deliver(outboxId: string, payload: Parameters<typeof emit>[3]) {
  const ev = T('outbox_events').find((e) => e.id === outboxId)!
  const recipients = Array.from(new Set(payload.recipients.filter(Boolean) as string[]))
  for (const uid of recipients) {
    const user = find('users', uid)
    if (!user || user.status !== 'active') continue
    const key = payload.dedupe_key ? `${payload.dedupe_key}:${uid}:in_app` : `${ev.event_id}:${uid}:in_app`
    if (T('notifications').some((n) => n.dedupe_key === key)) continue
    const pref = T('notification_preferences').find((p) => p.user_id === uid)
    const sev = payload.severity ?? 'info'
    const quiet = pref?.quiet_hours && sev !== 'critical' && inQuietHours(pref.quiet_hours)
    insert('notifications', {
      user_id: uid,
      event_type: ev.event_type,
      entity_type: ev.aggregate_type,
      entity_id: ev.aggregate_id,
      title: payload.title,
      body: payload.body ?? '',
      link: payload.link ?? null,
      severity: sev,
      channel: 'in_app',
      dedupe_key: key,
      read_at: null,
      ack_at: null,
      held_for_digest: !!quiet,
    })
    insert('delivery_attempts', { notification_key: key, channel: 'in_app', status: 'delivered', attempt: 1, at: nowIso() })
  }
  ev.processed_at = nowIso()
  ev.attempts = 1
}

function inQuietHours(q: { from: string; to: string }) {
  const d = new Date()
  const hm = d.getHours() * 60 + d.getMinutes()
  const [fh, fm] = q.from.split(':').map(Number)
  const [th, tm] = q.to.split(':').map(Number)
  const f = fh * 60 + fm
  const t = th * 60 + tm
  return f <= t ? hm >= f && hm < t : hm >= f || hm < t
}
