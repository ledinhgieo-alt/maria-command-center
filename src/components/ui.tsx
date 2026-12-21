import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, BarChart3, CalendarDays, CheckSquare, ChevronDown, Lock, Search, ShieldCheck, X, RefreshCw, FileText, Clock } from 'lucide-react'
import { ApiError, T, type Rec, uuid } from '../lib/db'
import { availableActions, STATUS_LABEL, transition } from '../lib/machines'
import { ago, dt, SEV_LABEL } from '../lib/format'
import { activeUsers, userName } from '../lib/rbac'

// ---------------- UI code hiện hành (hiển thị ở chân trang như mockup) ----------------
let currentUi = 'UI-G-01'
const uil = new Set<() => void>()
export function setCurrentUi(id: string) { if (currentUi !== id) { currentUi = id; uil.forEach((l) => l()) } }
export function useCurrentUi() { return useSyncExternalStore((l) => { uil.add(l); return () => uil.delete(l) }, () => currentUi) }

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
    <div className="fixed bottom-6 right-6 z-[60] flex w-[min(440px,calc(100vw-32px))] flex-col items-end gap-2" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`flex items-start gap-2.5 rounded-lg px-4 py-3 text-[13px] font-medium shadow-lg ${t.kind === 'err' ? 'border border-[#f0c9c6] bg-errc-bg text-errc-fg' : t.kind === 'ok' ? 'bg-brand-800 text-white' : 'border border-ink-200 bg-white text-ink-800'}`}>
          {t.kind === 'err' ? <AlertTriangle size={16} className="mt-0.5 shrink-0" /> : <CheckSquare size={16} className="mt-0.5 shrink-0" />}
          <div>{t.text}{t.kind === 'ok' && ' · Nhật ký đã cập nhật'}{t.code && <div className="mt-0.5 font-mono text-[11px] opacity-75">{t.code}</div>}</div>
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

// ---------------- pills ----------------
export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'gray'
const TONE_PILL: Record<Tone, string> = {
  green: 'bg-okc-bg text-okc-fg', amber: 'bg-warnc-bg text-warnc-fg', red: 'bg-errc-bg text-errc-fg', blue: 'bg-infoc-bg text-infoc-fg', gray: 'bg-ink-100 text-ink-600',
}
export function Pill({ tone = 'gray', children, dot = true }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-[3px] text-[11px] font-semibold leading-none ${TONE_PILL[tone]}`}>{dot && <span className="text-[9px]">●</span>}{children}</span>
}
/** Tương thích cũ: Badge nhận className */
export function Badge({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-[3px] text-[11px] font-semibold leading-none ring-0 ${className}`}>{children}</span>
}
const STATUS_TONE: Record<string, Tone> = {
  completed: 'green', approved: 'green', effective: 'green', published: 'green', verified: 'green', implemented: 'green', achieved: 'green', issued: 'green', confirmed: 'green', finalized: 'green', on_track: 'green', healthy: 'green', success: 'green', done: 'green', converted: 'green', resolved: 'green', ok: 'green',
  in_progress: 'blue', active: 'blue', assigned: 'blue', accepted: 'blue', contained: 'blue', action: 'blue', pilot: 'blue', scheduled: 'blue', self_submitted: 'blue', investigating: 'blue', acknowledged: 'blue', registration: 'blue',
  submitted: 'amber', in_review: 'amber', review: 'amber', generated: 'amber', reviewed: 'amber', returned: 'amber', on_hold: 'amber', at_risk: 'amber', reopened: 'amber', pending: 'amber', open: 'amber', draft: 'amber', proposed: 'amber', manager_reviewed: 'amber', planned: 'gray',
  late: 'red', failed: 'red', rejected: 'red', disabled: 'red',
  cancelled: 'gray', revoked: 'gray', superseded: 'gray', archived: 'gray', closed: 'gray', waiting: 'gray',
}
export function statusTone(s: string): Tone { return STATUS_TONE[s] ?? 'gray' }
export function StatusBadge({ s }: { s: string }) {
  return <Pill tone={statusTone(s)}>{STATUS_LABEL[s] ?? s}</Pill>
}
const SEV_TONE: Record<string, Tone> = { info: 'blue', warning: 'amber', high: 'amber', critical: 'red' }
export function SevBadge({ s }: { s: string }) {
  return <Pill tone={SEV_TONE[s] ?? 'gray'}>{SEV_LABEL[s] ?? s}</Pill>
}
export function PrioPill({ p }: { p: string }) {
  const m: Record<string, [Tone, string]> = { P0: ['red', 'Khẩn cấp'], P1: ['amber', 'Cao'], P2: ['blue', 'Vừa'], P3: ['gray', 'Thấp'] }
  const [t, l] = m[p] ?? ['gray', p]
  return <Pill tone={t}>{l}</Pill>
}
export function QualityBadge({ q, asOf }: { q?: string; asOf?: string | null }) {
  if (q === 'valid') return <Pill tone="green">Đã xác nhận · {ago(asOf)}</Pill>
  if (q === 'stale') return <Pill tone="amber">Stale · {ago(asOf)}</Pill>
  if (q === 'unverified') return <Pill tone="blue">Chưa xác minh</Pill>
  return <Pill tone="gray">Chưa có dữ liệu</Pill>
}

// ---------------- layout primitives ----------------
export function Card({ title, actions, children, className = '', pad = true, meta }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean; meta?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions || meta) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] pb-1 pt-[18px]">
          <h3 className="text-[15px] font-semibold text-ink-800">{title}</h3>
          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink-500">{meta}{actions}</div>
        </div>
      )}
      <div className={pad ? 'px-[18px] pb-[18px] pt-3' : 'pt-2'}>{children}</div>
    </section>
  )
}

/** Hai cột như mockup: chính (2/3) + phụ (1/3) */
export function Grid({ children, cols = '2-1' }: { children: ReactNode; cols?: '2-1' | '1-2' | '1-1' | '1-1-1' }) {
  const c = { '2-1': 'xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]', '1-2': 'xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]', '1-1': 'xl:grid-cols-2', '1-1-1': 'xl:grid-cols-3' }[cols]
  return <div className={`grid grid-cols-1 gap-4 ${c}`}>{children}</div>
}
export function Col({ children }: { children: ReactNode }) { return <div className="flex min-w-0 flex-col gap-4">{children}</div> }

export function PeriodPill({ label }: { label?: string }) {
  const d = new Date()
  return <span className="btn-ghost cursor-default"><CalendarDays size={14} />{label ?? `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`}</span>
}

export function PageHeader({ ui, title, subtitle, actions, period = true }: { ui: string; title: string; subtitle?: ReactNode; actions?: ReactNode; period?: boolean }) {
  useEffect(() => { setCurrentUi(ui); document.title = `${title} · MARIA Command Center` }, [ui, title])
  return (
    <div className="mb-[18px] flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[26px] font-bold leading-tight tracking-[-0.01em] text-ink-800 sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1.5 text-[13px] text-ink-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{period && <PeriodPill />}{actions}</div>
    </div>
  )
}

const TONE_NUM: Record<string, string> = { green: 'text-brand-500', amber: 'text-warnc-num', red: 'text-errc-fg', default: 'text-ink-800' }
/** Ô KPI như mockup: nhãn + ô icon góc phải + số lớn + dòng phụ */
export function Kpi({ label, value, sub, tone = 'default', icon, to, quality, asOf }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'green' | 'amber' | 'red' | 'default'; icon?: any; to?: string; quality?: string; asOf?: string | null }) {
  const Icon = icon ?? BarChart3
  const missing = quality === 'missing'
  const body = (
    <div className={`card h-full px-4 py-[14px] transition ${to ? 'hover:border-brand-300 hover:shadow-sm' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[12.5px] text-ink-500">{label}</div>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-brand-100 text-brand-800"><Icon size={13} /></span>
      </div>
      <div className={`mt-1.5 text-[28px] font-bold leading-tight tracking-[-0.01em] ${missing ? 'text-ink-400 text-[20px]' : TONE_NUM[tone]}`}>{missing ? 'Chưa có dữ liệu' : value}</div>
      {sub && <div className="mt-1 text-[11.5px] text-ink-500">{sub}</div>}
      {quality && quality !== 'valid' && <div className="mt-1.5"><QualityBadge q={quality} asOf={asOf} /></div>}
    </div>
  )
  return to ? <Link to={to} className="block">{body}</Link> : body
}
export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>
}
/** Tương thích cũ — Stat = Kpi */
export function Stat({ label, value, sub, quality, asOf, to, tone }: { label: string; value: ReactNode; sub?: ReactNode; quality?: string; asOf?: string | null; to?: string; tone?: 'red' | 'amber' | 'green' }) {
  return <Kpi label={label} value={value} sub={sub} quality={quality} asOf={asOf} to={to} tone={tone ?? 'default'} />
}

/** Banner xanh đậm (Tầm nhìn, Daily briefing, Báo cáo…) */
export function HeroBanner({ title, sub, value, icon }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-4 rounded-card bg-brand-800 px-6 py-6 text-white">
      <div><div className="text-[20px] font-bold">{title}</div>{sub && <div className="mt-2 text-[12.5px] text-white/85">{sub}</div>}</div>
      {value && <div className="text-[30px] font-bold">{value}</div>}{icon}
    </div>
  )
}

const ICON_TONE: Record<Tone, string> = { green: 'bg-brand-100 text-brand-800', amber: 'bg-warnc-bg text-warnc-fg', red: 'bg-errc-bg text-errc-fg', blue: 'bg-infoc-bg text-infoc-fg', gray: 'bg-ink-100 text-ink-600' }
/** Dòng danh sách: ô icon + tiêu đề đậm + mô tả + pill phải */
export function ListRow({ icon, tone = 'green', title, sub, right, to, onClick }: { icon?: any; tone?: Tone; title: ReactNode; sub?: ReactNode; right?: ReactNode; to?: string; onClick?: () => void }) {
  const Icon = icon ?? FileText
  const inner = (
    <div className="flex items-start gap-3 border-b border-ink-200 py-3 last:border-0">
      <span className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg ${ICON_TONE[tone]}`}><Icon size={15} /></span>
      <div className="min-w-0 flex-1"><div className="text-[12.5px] font-semibold text-ink-800">{title}</div>{sub && <div className="mt-0.5 text-[11.5px] text-ink-500">{sub}</div>}</div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  )
  if (to) return <Link to={to} className="block hover:bg-ink-50/60">{inner}</Link>
  if (onClick) return <button onClick={onClick} className="block w-full text-left hover:bg-ink-50/60">{inner}</button>
  return inner
}

/** Timeline dọc với chấm xanh (đã xong) / nhạt (chờ) */
export function Timeline({ items }: { items: { title: ReactNode; sub?: ReactNode; done?: boolean }[] }) {
  return (
    <ol className="relative ml-1.5">
      {items.map((it, i) => (
        <li key={i} className="relative pb-5 pl-6 last:pb-0">
          {i < items.length - 1 && <span className="absolute left-[3.5px] top-3 h-full w-px bg-ink-200" />}
          <span className={`absolute left-0 top-1.5 h-2 w-2 rounded-full ${it.done === false ? 'bg-brand-200' : 'bg-brand-500'}`} />
          <div className="text-[12.5px] font-semibold text-ink-800">{it.title}</div>
          {it.sub && <div className="mt-0.5 text-[11.5px] text-ink-500">{it.sub}</div>}
        </li>
      ))}
    </ol>
  )
}

/** Thanh tiến độ ngang với nhãn trái + % phải */
export function BarRow({ label, value, tone }: { label: ReactNode; value: number | null; tone?: 'green' | 'amber' }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value))
  return (
    <div className="flex items-center gap-3 py-1.5 text-[12.5px]">
      <span className="w-28 shrink-0 truncate text-ink-800 sm:w-32">{label}</span>
      <div className="h-[7px] flex-1 overflow-hidden rounded-full bg-[#e7f2e8]"><div className={`h-full rounded-full ${tone === 'amber' ? 'bg-[#c98b2c]' : 'bg-brand-500'}`} style={{ width: `${v}%` }} /></div>
      <span className="w-11 text-right font-semibold tabular-nums">{value == null ? '—' : `${Math.round(value)}%`}</span>
    </div>
  )
}

/** Bước quy trình dạng ô xanh nhạt nối mũi tên */
export function Steps({ items }: { items: { icon?: any; title: string; sub?: string }[] }) {
  return (
    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
      {items.map((s, i) => {
        const Icon = s.icon ?? FileText
        return (
          <div key={i} className="flex flex-1 items-center gap-2">
            <div className="flex-1 rounded-lg border border-brand-200 bg-brand-50 px-3 py-4 text-center">
              <Icon size={17} className="mx-auto text-brand-800" />
              <div className="mt-1.5 text-[13px] font-semibold">{s.title}</div>
              {s.sub && <div className="mt-0.5 text-[11px] text-ink-500">{s.sub}</div>}
            </div>
            {i < items.length - 1 && <span className="hidden text-ink-400 sm:block">→</span>}
          </div>
        )
      })}
    </div>
  )
}

/** Ô lọc dạng chip như mockup */
export function FilterChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 text-[11.5px] text-ink-600"><ChevronDown size={12} />{children}</span>
}
export function SearchChip({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative inline-flex h-8 items-center">
      <Search size={12} className="absolute left-2.5 text-ink-400" />
      <input className="h-8 w-40 rounded-lg border border-ink-200 bg-white pl-7 pr-2 text-[11.5px] text-ink-800 placeholder:text-ink-500 focus:border-brand-400 focus:outline-none" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}
export function Filters({ children }: { children: ReactNode }) { return <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div> }

export function Kv({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><div className="text-[10.5px] text-ink-500">{label}</div><div className="mt-1 break-words text-[12.5px] font-semibold text-ink-800">{children}</div></div>
}
export function KV({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{items.map(([k, v]) => <Kv key={k} label={k}>{v}</Kv>)}</dl>
}

/** Màn hình trạng thái (empty / stale / forbidden / error / conflict) như UI-G-05 */
export function StateBox({ icon, title, text, action, title2 = 'Trạng thái hệ thống', banner }: { icon?: any; title: string; text: string; action?: ReactNode; title2?: string; banner?: ReactNode }) {
  const Icon = icon ?? FileText
  return (
    <Card title={title2}>
      {banner}
      <div className="flex flex-col items-center justify-center gap-1.5 py-16 text-center">
        <span className="mb-1 grid h-16 w-16 place-items-center rounded-xl bg-brand-100 text-brand-800"><Icon size={26} /></span>
        <div className="text-[19px] font-bold text-ink-800">{title}</div>
        <div className="text-[12.5px] text-ink-500">{text}</div>
        {action && <div className="mt-1">{action}</div>}
      </div>
    </Card>
  )
}
export function Empty({ text = 'Chưa có dữ liệu trong phạm vi của bạn.', icon }: { text?: string; icon?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-[12.5px] text-ink-500">{icon ?? <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-100 text-brand-800"><FileText size={18} /></span>}{text}</div>
}
export function Forbidden({ reason }: { reason?: string }) {
  const nav = useNavigate()
  useEffect(() => setCurrentUi('UI-G-05'), [])
  return <div className="mt-2"><StateBox icon={ShieldCheck} title="Bạn không có quyền truy cập" text={reason ?? 'Liên hệ quản trị viên để yêu cầu quyền phù hợp.'} action={<button className="btn-primary" onClick={() => nav('/')}>Quay về tổng quan</button>} /></div>
}
export function StaleBanner({ text }: { text: string }) {
  return <div className="mb-4 flex items-start gap-2 rounded-lg border border-[#f3dfb8] bg-warnc-bg px-4 py-3 text-[12.5px] text-warnc-fg"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{text}</div>
}
export function InfoBanner({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'danger' }) {
  const cls = tone === 'danger' ? 'border-[#f0c9c6] bg-errc-bg text-errc-fg' : tone === 'warn' ? 'border-[#f3dfb8] bg-warnc-bg text-warnc-fg' : 'border-[#cfe2d5] bg-brand-100 text-brand-700'
  const Icon = tone === 'info' ? ShieldCheck : AlertTriangle
  return <div className={`mb-3 flex items-start gap-2 rounded-lg border px-4 py-3 text-[12.5px] ${cls}`}><Icon size={15} className="mt-0.5 shrink-0" /><div>{children}</div></div>
}

export function Modal({ open, onClose, title, children, footer, wide, sub }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; sub?: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#5f6f65]/45 p-0 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`max-h-[92vh] w-full overflow-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-[490px]'}`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-6 pt-6">
          <div><h2 className="text-[20px] font-bold text-ink-800">{title}</h2>{sub && <p className="mt-2 text-[12.5px] text-ink-500">{sub}</p>}</div>
          <button className="rounded p-1 text-ink-500 hover:bg-ink-100" onClick={onClose} aria-label="Đóng"><X size={18} /></button>
        </div>
        <div className="px-6 pb-2 pt-4">{children}</div>
        {footer && <div className="flex gap-2 px-6 pb-6 pt-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, error, hint }: { label: string; children: ReactNode; error?: string; hint?: string }) {
  return (
    <label className={`block ${error ? '[&_.input]:border-[#e7a5a1] [&_.input]:bg-errc-bg' : ''}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-500">{hint}</span>}
      {error && <span className="mt-1 block text-[11.5px] text-errc-fg">{error === 'Bắt buộc' ? 'Vui lòng bổ sung thông tin bắt buộc.' : error}</span>}
    </label>
  )
}

export function Toggle({ on, onChange, disabled }: { on: boolean; onChange?: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange?.(!on)} className={`relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full transition ${on ? 'bg-brand-600' : 'bg-brand-200'} disabled:opacity-60`}>
      <span className={`absolute h-[14px] w-[14px] rounded-full bg-white shadow transition ${on ? 'left-[17px]' : 'left-[3px]'}`} />
    </button>
  )
}
export function Check({ checked, title, sub, onChange }: { checked: boolean; title: ReactNode; sub?: ReactNode; onChange?: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 border-b border-ink-200 py-2.5 last:border-0">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#2b6c47]" checked={checked} onChange={(e) => onChange?.(e.target.checked)} readOnly={!onChange} />
      <span><span className="block text-[12.5px] font-semibold text-ink-800">{title}</span>{sub && <span className="block text-[11px] text-ink-500">{sub}</span>}</span>
    </label>
  )
}

export function UserSelect({ value, onChange, allowEmpty = true, filter }: { value?: string; onChange: (v: string) => void; allowEmpty?: boolean; filter?: (u: Rec) => boolean }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">Chưa chọn</option>}
      {activeUsers().filter(filter ?? (() => true)).map((u) => <option key={u.id} value={u.id}>{u.display_name} · {u.title}</option>)}
    </select>
  )
}
export function DeptSelect({ value, onChange, allowEmpty = true }: { value?: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  return (
    <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowEmpty && <option value="">Tất cả phòng ban</option>}
      {T('departments').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
  )
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: ReactNode }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="mb-4 flex gap-6 overflow-x-auto border-b border-ink-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[12.5px] ${value === t.key ? 'border-brand-700 font-semibold text-brand-800' : 'border-transparent text-ink-500 hover:text-ink-800'}`}>{t.label}</button>
      ))}
    </div>
  )
}

export type Col<R> = { key: string; label: string; render?: (r: R) => ReactNode; sort?: (r: R) => any; className?: string }
export function Table<R extends Record<string, any>>({ rows, cols, empty, onRow, pageSize = 10, footer = true }: { rows: R[]; cols: Col<R>[]; empty?: string; onRow?: (r: R) => void; pageSize?: number; footer?: boolean }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  let list = rows
  if (sort) {
    const c = cols.find((x) => x.key === sort.k)
    const get = c?.sort ?? ((r: R) => r[sort.k])
    list = [...rows].sort((a, b) => (get(a) > get(b) ? sort.dir : get(a) < get(b) ? -sort.dir : 0))
  }
  const pages = Math.max(1, Math.ceil(list.length / pageSize))
  const p = Math.min(page, pages - 1)
  const shown = list.slice(p * pageSize, p * pageSize + pageSize)
  if (!rows.length) return <Empty text={empty} />
  return (
    <div className="px-[18px] pb-3">
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead className="bg-[#f4f6f4]">
            <tr>
              {cols.map((c) => (
                <th key={c.key} className={`th cursor-pointer select-none first:rounded-l-md last:rounded-r-md ${c.className ?? ''}`} onClick={() => setSort((s) => ({ k: c.key, dir: s?.k === c.key && s.dir === 1 ? -1 : 1 }))}>
                  {c.label}{sort?.k === c.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={r.id ?? i} className={`border-b border-ink-200 ${onRow ? 'cursor-pointer hover:bg-brand-50/60' : ''}`} onClick={() => onRow?.(r)}>
                {cols.map((c, ci) => <td key={c.key} className={`td ${ci === 0 ? 'font-semibold' : ''} ${c.className ?? ''}`}>{c.render ? c.render(r) : String(r[c.key] ?? '—')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footer && (
        <div className="flex items-center justify-between pt-3 text-[10.5px] text-ink-500">
          <span>Hiển thị {p * pageSize + 1}–{Math.min(list.length, (p + 1) * pageSize)} / {list.length} kết quả</span>
          <span className="flex items-center gap-2">
            <button className="px-1 disabled:opacity-30" disabled={p === 0} onClick={() => setPage(p - 1)} aria-label="Trang trước">‹</button>
            <span>{p + 1}</span>
            <button className="px-1 disabled:opacity-30" disabled={p >= pages - 1} onClick={() => setPage(p + 1)} aria-label="Trang sau">›</button>
          </span>
        </div>
      )}
    </div>
  )
}

/** Thanh hành động theo state machine — disabled kèm lý do; hỏi lý do khi bắt buộc */
export function ActionBar({ entity, rec, onDone }: { entity: string; rec: Rec; onDone?: () => void }) {
  const [pending, setPending] = useState<{ code: string; label: string; tone?: string } | null>(null)
  const [reason, setReason] = useState('')
  const acts = availableActions(entity, rec)
  if (!acts.length) return <span className="text-[11.5px] text-ink-500">Không có thao tác ở trạng thái này.</span>
  const doIt = (code: string, rsn?: string) => {
    const res = run(() => transition(entity, rec.id, code, { expected_version: rec.version, reason: rsn, idempotencyKey: `${entity}:${rec.id}:${code}:v${rec.version}` }), 'Đã lưu thành công')
    if (res) { setPending(null); setReason(''); onDone?.() }
  }
  return (
    <div className="flex flex-wrap gap-2">
      {acts.map((a) => (
        <button key={a.code} title={a.disabledReason ?? ''} className={a.tone === 'danger' ? 'btn-danger' : a.tone === 'ghost' ? 'btn-ghost' : 'btn-primary'} disabled={!!a.disabledReason}
          onClick={() => (a.reason ? setPending({ code: a.code, label: a.label, tone: a.tone }) : doIt(a.code))}>
          {a.disabledReason && <Lock size={12} />}{a.label}
        </button>
      ))}
      {acts.some((a) => a.disabledReason) && <span className="w-full text-[11px] text-ink-500">Nút khoá: {acts.filter((a) => a.disabledReason).map((a) => `${a.label} — ${a.disabledReason}`).join(' · ')}</span>}
      <Modal open={!!pending} onClose={() => setPending(null)} title={pending?.label ?? ''} sub="Vui lòng xác minh thông tin, phạm vi thẩm quyền và ảnh hưởng trước khi thực hiện."
        footer={<><button className="btn-ghost" onClick={() => setPending(null)}>Hủy</button><button className={pending?.tone === 'danger' ? 'btn-danger' : 'btn-primary'} onClick={() => doIt(pending!.code, reason)}>{pending?.label}</button></>}>
        <Field label="Lý do *"><textarea className="input" placeholder="Nhập lý do / xác nhận" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      </Modal>
    </div>
  )
}

export function History({ rec, entityId }: { rec?: Rec; entityId?: string }) {
  const id = entityId ?? rec?.id
  const logs = T('audit_logs').filter((a) => a.entity_id === id).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))
  if (!logs.length) return <p className="text-[12.5px] text-ink-500">Chưa có lịch sử thay đổi.</p>
  return <Timeline items={logs.map((l) => ({ title: <>{dt(l.occurred_at).slice(0, 5)} · {userName(l.actor_id)}{l.after_redacted?.status ? <> → {STATUS_LABEL[l.after_redacted.status] ?? l.after_redacted.status}</> : ''}</>, sub: <>{l.action}{l.reason ? ` · ${l.reason}` : ''} · {l.request_id}</> }))} />
}

export function Progress({ value, tone }: { value: number | null; tone?: string }) {
  if (value === null) return <span className="text-[11.5px] text-ink-500">Chưa đo</span>
  const v = Math.max(0, Math.min(100, value))
  return (
    <div className="flex items-center gap-2" title={`Raw: ${value.toFixed(2)}%`}>
      <div className="h-[6px] w-28 overflow-hidden rounded-full bg-[#e7f2e8]"><div className={`h-full rounded-full ${tone ?? (value >= 40 ? 'bg-brand-500' : 'bg-[#c98b2c]')}`} style={{ width: `${v}%` }} /></div>
      <span className="text-[12px] font-semibold tabular-nums text-ink-800">{value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%</span>
    </div>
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
  toast('ok', `Đã xuất ${rows.length} dòng (đúng bộ lọc và quyền hiện tại)`)
}

export { RefreshCw, Clock }
