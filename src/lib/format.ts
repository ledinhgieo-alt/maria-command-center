import { T, type Rec } from './db'

const B = 1_000_000_000
export function money(v: number | null | undefined, opts: { short?: boolean } = { short: true }) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  if (opts.short !== false) {
    const a = Math.abs(v)
    if (a >= B) return `${(v / B).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ`
    if (a >= 1_000_000) return `${(v / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu`
  }
  return `${Math.round(v).toLocaleString('vi-VN')} ₫`
}
export function num(v: number | null | undefined, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return v.toLocaleString('vi-VN', { maximumFractionDigits: digits })
}
export function pct(v: number | null | undefined, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return `${v.toLocaleString('vi-VN', { maximumFractionDigits: digits })}%`
}
export function fmtValue(v: number | null | undefined, unit?: string) {
  if (v === null || v === undefined) return '—'
  if (unit === 'VND') return money(v)
  if (unit === '%') return pct(v)
  return `${num(v, 2)}${unit ? ' ' + unit : ''}`
}
const TZ = 'Asia/Ho_Chi_Minh'
export function dt(iso?: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('vi-VN', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
export function time(iso?: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('vi-VN', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
}
export function date(iso?: string | null) {
  if (!iso) return '—'
  return new Date(iso.length === 10 ? iso + 'T05:00:00Z' : iso).toLocaleDateString('vi-VN', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' })
}
export function ago(iso?: string | null) {
  if (!iso) return '—'
  const diff = (Date.now() - Date.parse(iso)) / 1000
  const f = Math.abs(diff)
  const s = f < 60 ? 'vừa xong' : f < 3600 ? `${Math.round(f / 60)} phút` : f < 86400 ? `${Math.round(f / 3600)} giờ` : `${Math.round(f / 86400)} ngày`
  if (s === 'vừa xong') return s
  return diff >= 0 ? `${s} trước` : `còn ${s}`
}
export function isOverdue(t: Rec) {
  return !['completed', 'cancelled', 'closed'].includes(t.status) && !!t.due_at && Date.parse(t.due_at) < Date.now()
}

/** OKR raw progress — tăng: (actual-baseline)/(target-baseline); giảm: ngược hướng. Unknown → null (không quy 0) */
export function krProgress(k: Rec): number | null {
  if (k.metric_mode === 'milestone') return k.milestone_score == null ? null : k.milestone_score * 100
  const cur = k.current
  if (cur === null || cur === undefined || k.baseline === null || k.target === null) return null
  const b = Number(k.baseline), tg = Number(k.target), a = Number(cur)
  if (b === tg) return null // cần rubric
  return k.direction === 'decrease' ? ((b - a) / (b - tg)) * 100 : ((a - b) / (tg - b)) * 100
}
export function objectiveProgress(objectiveId: string): { value: number | null; coverage: number } {
  const krs = T('key_results').filter((k) => k.objective_id === objectiveId)
  if (!krs.length) return { value: null, coverage: 0 }
  let w = 0, s = 0, known = 0
  krs.forEach((k) => {
    const p = krProgress(k)
    if (p !== null) { const kw = Number(k.weight ?? 1); w += kw; s += Math.max(0, Math.min(100, p)) * kw; known++ }
  })
  return { value: w ? s / w : null, coverage: Math.round((known / krs.length) * 100) }
}

export function variance(actual: number | null | undefined, target: number | null | undefined) {
  if (actual == null || target == null) return { abs: null, pct: null }
  return { abs: actual - target, pct: target !== 0 ? ((actual - target) / Math.abs(target)) * 100 : null }
}

export function riskScore(l: number, i: number) { return l * i }
export function riskColor(score: number) {
  return score >= 15 ? 'bg-red-500' : score >= 10 ? 'bg-orange-400' : score >= 5 ? 'bg-amber-300' : 'bg-emerald-300'
}

export const SEV_STYLE: Record<string, string> = {
  info: 'bg-sky-50 text-sky-700 ring-sky-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  high: 'bg-orange-50 text-orange-700 ring-orange-200',
  critical: 'bg-red-50 text-red-700 ring-red-200',
}
export const SEV_LABEL: Record<string, string> = { info: 'Thông tin', warning: 'Cảnh báo', high: 'Cao', critical: 'Nghiêm trọng' }
export const PRIO_STYLE: Record<string, string> = { P0: 'bg-red-600 text-white', P1: 'bg-orange-100 text-orange-800', P2: 'bg-sky-100 text-sky-800', P3: 'bg-ink-100 text-ink-600' }
export const CHANNEL_LABEL: Record<string, string> = { GT: 'GT', MT: 'MT', ECOM: 'E-commerce', OEM: 'OEM/ODM', D2C: 'D2C' }
export const BRAND_LABEL: Record<string, string> = { HINICE: 'HINICE', KAHLA: 'KAHLA', NICE: 'NICE', UNASSIGNED: 'Chưa gán' }
