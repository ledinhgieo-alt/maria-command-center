import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Clock, Info, Lock, ShieldAlert, X, DatabaseZap, CircleSlash } from 'lucide-react'
import { ApiError, T, type Rec, uuid } from '../lib/db'
import { availableActions, STATUS_LABEL, transition } from '../lib/machines'
import { ago, dt, SEV_LABEL, SEV_STYLE } from '../lib/format'
import { activeUsers, userName } from '../lib/rbac'
import spec from '../data/spec.json'

// ---------------- toast ----------------
type Toast = { id: string; kind: 'ok' | 'err' | 'info'; text: string; code?: string }
let toasts: Toast[] = []
const tl = new Set<() => void>()
export function toast(kind: Toast['kind'], text: string, code?: string) {
  const t = { id: uuid(), kind, text, code }
  toasts = [...toasts, t]
  tl.forEach((l) => l())
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); tl.forEach((l) => l()) }, kind === 'err' ? 7000 : 3500)
}
export function Toasts() {
  const list = useSyncExternalStore((l) => { tl.add(l); return () => tl.delete(l) }, () => toasts)
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex w-[min(420px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm shadow-lg ${t.kind === 'err' ? 'border-red-200 bg-red-50 text-red-800' : t.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-ink-200 bg-white text-ink-700'}`}>
          {t.kind === 'err' ? <ShieldAlert size={16} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
          <div>
            {t.text}
            {t.code && <div className="mt-0.5 font-mono text-[11px] opacity-70">{t.code}</div>}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Chạy một thao tác "API" — bắt lỗi chuẩn {error:{code,message}} */
export function run<R>(fn: () => R, okText?: string): R | undefined {
  try {
    const r = fn()
    if (okText) toast('ok', okText)
    return r
  } catch (e) {
    if (e instanceof ApiError) toast('err', e.message, `${e.status} ${e.code} · ${e.request_id}`)
    else { console.error(e); toast('err', 'Lỗi hệ thống. Vui lòng thử lại.', '500 INTERNAL') }
  }
}

// ---------------- primitives ----------------
export function Badge({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${className}`}>{children}</span>
}
const STATUS_TONE: Record<string, string> = {
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200', approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200', effective: 'bg-emerald-50 text-emerald-700 ring-emerald-200', published: 'bg-emerald-50 text-emerald-700 ring-emerald-200', closed: 'bg-ink-100 text-ink-600 ring-ink-200', verified: 'bg-emerald-50 text-emerald-700 ring-emerald-200', implemented: 'bg-emerald-50 text-emerald-700 ring-emerald-200', achieved: 'bg-emerald-50 text-emerald-700 ring-emerald-200', issued: 'bg-emerald-50 text-emerald-700 ring-emerald-200', confirmed: 'bg-emerald-50 text-emerald-700 ring-emerald-200', finalized: 'bg-emerald-50 text-emerald-700 ring-emerald-200', on_track: 'bg-emerald-50 text-emerald-700 ring-emerald-200', healthy: 'bg-emerald-50 text-emerald-700 ring-emerald-200', success: 'bg-emerald-50 text-emerald-700 ring-emerald-200', done: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  in_progress: 'bg-sky-50 text-sky-700 ring-sky-200', active: 'bg-sky-50 text-sky-700 ring-sky-200', in_review: 'bg-violet-50 text-violet-700 ring-violet-200', submitted: 'bg-violet-50 text-violet-700 ring-violet-200', review: 'bg-violet-50 text-violet-700 ring-violet-200', generated: 'bg-violet-50 text-violet-700 ring-violet-200', reviewed: 'bg-violet-50 text-violet-700 ring-violet-200', investigating: 'bg-violet-50 text-violet-700 ring-violet-200', acknowledged: 'bg-sky-50 text-sky-700 ring-sky-200', accepted: 'bg-sky-50 text-sky-700 ring-sky-200', assigned: 'bg-sky-50 text-sky-700 ring-sky-200', contained: 'bg-sky-50 text-sky-700 ring-sky-200', action: 'bg-sky-50 text-sky-700 ring-sky-200', pilot: 'bg-sky-50 text-sky-700 ring-sky-200', registration: 'bg-sky-50 text-sky-700 ring-sky-200', scheduled: 'bg-sky-50 text-sky-700 ring-sky-200', self_submitted: 'bg-sky-50 text-sky-700 ring-sky-200', manager_reviewed: 'bg-violet-50 text-violet-700 ring-violet-200',
  returned: 'bg-amber-50 text-amber-800 ring-amber-200', on_hold: 'bg-amber-50 text-amber-800 ring-amber-200', at_risk: 'bg-amber-50 text-amber-800 ring-amber-200', reopened: 'bg-amber-50 text-amber-800 ring-amber-200', pending: 'bg-amber-50 text-amber-800 ring-amber-200', resolved: 'bg-teal-50 text-teal-700 ring-teal-200', open: 'bg-orange-50 text-orange-700 ring-orange-200', late: 'bg-red-50 text-red-700 ring-red-200', failed: 'bg-red-50 text-red-700 ring-red-200',
  rejected: 'bg-red-50 text-red-700 ring-red-200', cancelled: 'bg-ink-100 text-ink-500 ring-ink-200', revoked: 'bg-ink-100 text-ink-500 ring-ink-200', superseded: 'bg-ink-100 text-ink-500 ring-ink-200', archived: 'bg-ink-100 text-ink-500 ring-ink-200', draft: 'bg-ink-100 text-ink-600 ring-ink-200', proposed: 'bg-ink-100 text-ink-600 ring-ink-200', planned: 'bg-ink-100 text-ink-600 ring-ink-200', converted: 'bg-emerald-50 text-emerald-700 ring-emerald-200', disabled: 'bg-red-50 text-red-700 ring-red-200',
}
export function StatusBadge({ s }: { s: string }) {
  return <Badge className={STATUS_TONE[s] ?? 'bg-ink-100 text-ink-600 ring-ink-200'}>{STATUS_LABEL[s] ?? s}</Badge>
}
export function SevBadge({ s }: { s: string }) {
  return <Badge className={SEV_STYLE[s] ?? ''}>{s === 'critical' && <AlertTriangle size={12} />}{SEV_LABEL[s] ?? s}</Badge>
}
export function QualityBadge({ q, asOf }: { q?: string; asOf?: string | null }) {
  if (q === 'valid') return <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200" ><CheckCircle2 size={12} />Đã xác minh · {ago(asOf)}</Badge>
  if (q === 'stale') return <Badge className="bg-amber-50 text-amber-800 ring-amber-300"><Clock size={12} />Dữ liệu cũ (stale) · {ago(asOf)}</Badge>
  if (q === 'unverified') return <Badge className="bg-sky-50 text-sky-700 ring-sky-200"><Info size={12} />Chưa xác minh</Badge>
  return <Badge className="bg-ink-100 text-ink-600 ring-ink-300"><CircleSlash size={12} />Chưa có dữ liệu</Badge>
}

export function Card({ title, actions, children, className = '', pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 px-4 py-2.5">
          <h3 className="text-sm font-semibold text-ink-800">{title}</h3>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

export function PageHeader({ ui, title, subtitle, actions }: { ui: string; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const screen = (spec.screens as any[]).find((s) => s.id === ui)
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <span className="rounded bg-brand-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700">{ui}</span>
          {screen?.cc.slice(0, 8).map((c: string) => (
            <Link key={c} to={`/trace?q=${c}`} className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 hover:bg-ink-200">{c}</Link>
          ))}
        </div>
        <h1 className="text-xl font-semibold text-ink-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-ink-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, quality, asOf, to, tone }: { label: string; value: ReactNode; sub?: ReactNode; quality?: string; asOf?: string | null; to?: string; tone?: 'red' | 'amber' | 'green' }) {
  const body = (
    <div className={`card h-full p-4 transition ${to ? 'hover:border-brand-300 hover:shadow-sm' : ''} ${tone === 'red' ? 'border-red-200 bg-red-50/40' : tone === 'amber' ? 'border-amber-200 bg-amber-50/40' : ''}`}>
      <div className="text-xs font-medium text-ink-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${quality === 'missing' ? 'text-ink-400' : 'text-ink-900'}`}>{quality === 'missing' ? 'Chưa có dữ liệu' : value}</div>
      {sub && <div className="mt-1 text-xs text-ink-500">{sub}</div>}
      {quality && <div className="mt-2"><QualityBadge q={quality} asOf={asOf} /></div>}
    </div>
  )
  return to ? <Link to={to} className="block">{body}</Link> : body
}

export function Empty({ text = 'Chưa có dữ liệu trong phạm vi của bạn.', icon }: { text?: string; icon?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sm text-ink-400">{icon ?? <DatabaseZap size={28} />}{text}</div>
}

export function Forbidden({ reason }: { reason?: string }) {
  return (
    <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
      <Lock className="mx-auto mb-3 text-ink-400" size={36} />
      <h2 className="text-lg font-semibold">403 — Không có quyền truy cập</h2>
      <p className="mt-1 text-sm text-ink-500">{reason ?? 'Màn hình này nằm ngoài phạm vi quyền của vai trò hiện tại.'}</p>
      <p className="mt-3 text-xs text-ink-400">Mã UI-G-03 · Đổi vai trò demo ở góc trên để thử quyền khác.</p>
    </div>
  )
}

export function StaleBanner({ text }: { text: string }) {
  return <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><Clock size={16} className="mt-0.5 shrink-0" />{text}</div>
}
export function InfoBanner({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'danger' }) {
  const cls = tone === 'danger' ? 'border-red-200 bg-red-50 text-red-800' : tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'
  return <div className={`mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${cls}`}><Info size={16} className="mt-0.5 shrink-0" /><div>{children}</div></div>
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink-900/40 p-0 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`max-h-[92vh] w-full overflow-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink-100 bg-white px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button className="rounded p-1 hover:bg-ink-100" onClick={onClose} aria-label="Đóng"><X size={18} /></button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="sticky bottom-0 flex justify-end gap-2 border-t border-ink-100 bg-white px-4 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-ink-400">{hint}</span>}
      {error && <span className="mt-0.5 block text-xs text-red-600">{error}</span>}
    </label>
  )
}

export function UserSelect({ value, onChange, allowEmpty = true, filter }: { value?: string; onChange: (v: string) => void; allowEmpty?: boolean; filter?: (u: Rec) => boolean }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">— Chọn —</option>}
      {activeUsers().filter(filter ?? (() => true)).map((u) => <option key={u.id} value={u.id}>{u.display_name} · {u.title}</option>)}
    </select>
  )
}
export function DeptSelect({ value, onChange, allowEmpty = true }: { value?: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">— Tất cả / chọn đơn vị —</option>}
      {T('departments').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  )
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="mb-3 flex gap-1 overflow-x-auto border-b border-ink-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${value === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-800'}`}>{t.label}</button>
      ))}
    </div>
  )
}

export type Col<R> = { key: string; label: string; render?: (r: R) => ReactNode; sort?: (r: R) => any; className?: string }
export function Table<R extends Record<string, any>>({ rows, cols, empty, onRow, pageSize = 25 }: { rows: R[]; cols: Col<R>[]; empty?: string; onRow?: (r: R) => void; pageSize?: number }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  let list = rows
  if (sort) {
    const c = cols.find((x) => x.key === sort.k)
    const get = c?.sort ?? ((r: R) => r[sort.k])
    list = [...rows].sort((a, b) => (get(a) > get(b) ? sort.dir : get(a) < get(b) ? -sort.dir : 0))
  }
  const pages = Math.max(1, Math.ceil(list.length / pageSize))
  const shown = list.slice(page * pageSize, page * pageSize + pageSize)
  if (!rows.length) return <Empty text={empty} />
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-ink-100">
          <thead className="bg-ink-50/60">
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={`th cursor-pointer select-none ${c.className ?? ''}`} onClick={() => setSort((s) => ({ k: c.key, dir: s?.k === c.key && s.dir === 1 ? -1 : 1 }))}>
                  {c.label}{sort?.k === c.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {shown.map((r, i) => (
              <tr key={r.id ?? i} className={onRow ? 'cursor-pointer hover:bg-brand-50/40' : ''} onClick={() => onRow?.(r)}>
                {cols.map((c) => <td key={c.key} className={`td ${c.className ?? ''}`}>{c.render ? c.render(r) : String(r[c.key] ?? '—')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-ink-100 px-3 py-2 text-xs text-ink-500">
          <span>{list.length} bản ghi · trang {page + 1}/{pages}</span>
          <button className="btn-ghost px-2 py-1" disabled={page === 0} onClick={() => setPage(page - 1)}>Trước</button>
          <button className="btn-ghost px-2 py-1" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Sau</button>
        </div>
      )}
    </div>
  )
}

/** Thanh hành động theo state machine — disabled kèm lý do; hỏi lý do khi bắt buộc */
export function ActionBar({ entity, rec, onDone }: { entity: string; rec: Rec; onDone?: () => void }) {
  const [pending, setPending] = useState<{ code: string; label: string } | null>(null)
  const [reason, setReason] = useState('')
  const acts = availableActions(entity, rec)
  if (!acts.length) return <span className="text-xs text-ink-400">Không có thao tác ở trạng thái này.</span>
  const doIt = (code: string, rsn?: string) => {
    const res = run(() => transition(entity, rec.id, code, { expected_version: rec.version, reason: rsn, idempotencyKey: `${entity}:${rec.id}:${code}:v${rec.version}` }), 'Đã cập nhật trạng thái.')
    if (res) { setPending(null); setReason(''); onDone?.() }
  }
  return (
    <div className="flex flex-wrap gap-2">
      {acts.map((a) => (
        <button key={a.code} title={a.disabledReason ?? ''} className={a.tone === 'danger' ? 'btn-danger' : a.tone === 'ghost' ? 'btn-ghost' : 'btn-primary'} disabled={!!a.disabledReason}
          onClick={() => (a.reason ? setPending({ code: a.code, label: a.label }) : doIt(a.code))}>
          {a.disabledReason && <Lock size={13} />}{a.label}
        </button>
      ))}
      {acts.some((a) => a.disabledReason) && <span className="w-full text-[11px] text-ink-400">Nút khoá: {acts.filter((a) => a.disabledReason).map((a) => `${a.label} — ${a.disabledReason}`).join(' · ')}</span>}
      <Modal open={!!pending} onClose={() => setPending(null)} title={`${pending?.label ?? ''} — lý do bắt buộc`} footer={<><button className="btn-ghost" onClick={() => setPending(null)}>Huỷ</button><button className="btn-primary" onClick={() => doIt(pending!.code, reason)}>Xác nhận</button></>}>
        <Field label="Lý do (được ghi vào audit log)"><textarea className="input min-h-24" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      </Modal>
    </div>
  )
}

export function History({ rec, entityId }: { rec?: Rec; entityId?: string }) {
  const id = entityId ?? rec?.id
  const logs = T('audit_logs').filter((a) => a.entity_id === id).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))
  if (!logs.length) return <p className="text-sm text-ink-400">Chưa có lịch sử thay đổi.</p>
  return (
    <ol className="space-y-2">
      {logs.map((l) => (
        <li key={l.id} className="flex gap-2 text-sm">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-400" />
          <div>
            <span className="font-medium">{userName(l.actor_id)}</span> · <span className="font-mono text-xs">{l.action}</span>
            {l.after_redacted?.status && <> → <StatusBadge s={l.after_redacted.status} /></>}
            {l.reason && <div className="text-xs text-ink-500">Lý do: {l.reason}</div>}
            <div className="text-[11px] text-ink-400">{dt(l.occurred_at)} · {l.request_id}</div>
          </div>
        </li>
      ))}
    </ol>
  )
}

export function Progress({ value, tone }: { value: number | null; tone?: string }) {
  if (value === null) return <span className="text-xs text-ink-400">Chưa đo</span>
  const v = Math.max(0, Math.min(100, value))
  const c = tone ?? (value >= 70 ? 'bg-emerald-500' : value >= 40 ? 'bg-amber-400' : 'bg-red-500')
  return (
    <div className="flex items-center gap-2" title={`Raw: ${value.toFixed(2)}%`}>
      <div className="h-2 w-24 overflow-hidden rounded-full bg-ink-100"><div className={`h-full ${c}`} style={{ width: `${v}%` }} /></div>
      <span className="text-xs tabular-nums text-ink-600">{value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%</span>
    </div>
  )
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0"><dt className="text-xs text-ink-500">{k}</dt><dd className="break-words text-sm text-ink-800">{v}</dd></div>
      ))}
    </dl>
  )
}

export function exportCsv(name: string, rows: Record<string, any>[]) {
  if (!rows.length) return toast('info', 'Không có dòng nào để xuất.')
  const keys = Object.keys(rows[0])
  const esc = (v: any) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // chống CSV formula injection
    return `"${s.replace(/"/g, '""')}"`
  }
  const meta = `"MARIA Command Center — xuất lúc ${new Date().toLocaleString('vi-VN')} — NỘI BỘ / dữ liệu giả lập"`
  const csv = '﻿' + [meta, keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  toast('ok', `Đã xuất ${rows.length} dòng (đúng bộ lọc và quyền hiện tại).`)
}
