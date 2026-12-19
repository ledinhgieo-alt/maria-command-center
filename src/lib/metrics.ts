import { T, type Rec } from './db'
import { isOverdue, objectiveProgress } from './format'
import { scoped } from './rbac'
import { currentPeriod, shiftPeriod } from './seed'

export { currentPeriod, shiftPeriod }

export function sampleOf(code: string, period: string, scope_type = 'company', scope_id: string | null = null): Rec | undefined {
  return T('metric_samples')
    .filter((s) => s.metric_code === code && s.period === period && s.scope_type === scope_type && (s.scope_id ?? null) === scope_id)
    .sort((a, b) => (a.as_of < b.as_of ? 1 : -1))[0]
}
export function defOf(code: string) {
  return T('metric_definitions').find((d) => d.code === code)
}
export function comparePeriod(p: string, mode: 'prev' | 'yoy') {
  return mode === 'prev' ? shiftPeriod(p, -1) : shiftPeriod(p, -12)
}
export function periodRange(p: string) {
  const [y, m] = p.split('-').map(Number)
  const start = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10)
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  return { start, end }
}
export function periodOptions(n = 13) {
  const p = currentPeriod()
  return Array.from({ length: n }, (_, i) => shiftPeriod(p, -i))
}

/** on-time = việc nghiệm thu hoàn thành đúng/ trước hạn ÷ việc hoàn thành trong kỳ; đồng thời báo overdue mở */
export function taskStats(rows?: Rec[]) {
  const tasks = rows ?? scoped('task', T('tasks'))
  const done = tasks.filter((t) => t.status === 'completed' && t.completed_at)
  const ontime = done.filter((t) => Date.parse(t.completed_at) <= Date.parse(t.due_at)).length
  const overdue = tasks.filter(isOverdue)
  return { total: tasks.length, done: done.length, ontime, rate: done.length ? (ontime / done.length) * 100 : null, overdue: overdue.length, overdueList: overdue, open: tasks.filter((t) => !['completed', 'cancelled'].includes(t.status)).length }
}

export function companyOkrProgress() {
  const objs = T('objectives').filter((o) => o.scope_type === 'company' && ['active', 'approved', 'reviewed'].includes(o.status))
  const vals = objs.map((o) => objectiveProgress(o.id).value).filter((v): v is number => v !== null)
  return { value: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, count: objs.length }
}

export function healthScore() {
  const pol = T('health_policies').find((p) => p.status === 'effective')
  const w = pol?.weights ?? { finance: 20, sales: 20, operations: 20, okr: 15, risk: 15, people: 10 }
  const p = currentPeriod()
  const rev = sampleOf('net_revenue', p)
  const gm = sampleOf('gross_margin', p)
  const ts = taskStats(T('tasks'))
  const okr = companyOkrProgress()
  const openAlerts = T('alerts').filter((a) => !['closed', 'resolved'].includes(a.status))
  const groups: { code: string; label: string; weight: number; score: number | null; note: string }[] = [
    { code: 'finance', label: 'Tài chính', weight: w.finance, score: gm?.quality === 'valid' && gm.target ? Math.min(100, (gm.value / gm.target) * 100) : null, note: 'Biên LN gộp / mục tiêu' },
    { code: 'sales', label: 'Kinh doanh', weight: w.sales, score: rev?.quality === 'valid' && rev.target ? Math.min(100, (rev.value / rev.target) * 100) : null, note: 'Doanh thu thuần / kế hoạch' },
    { code: 'operations', label: 'Vận hành', weight: w.operations, score: ts.rate, note: 'Tỷ lệ việc đúng hạn' },
    { code: 'okr', label: 'OKRs', weight: w.okr, score: okr.value, note: 'Tiến độ OKR công ty' },
    { code: 'risk', label: 'Rủi ro', weight: w.risk, score: Math.max(0, 100 - openAlerts.filter((a) => a.severity === 'critical').length * 30 - openAlerts.filter((a) => a.severity === 'high').length * 10), note: '100 − phạt theo cảnh báo mở' },
    { code: 'people', label: 'Con người', weight: w.people, score: null, note: 'Chưa có nguồn HR đã đối soát' },
  ]
  const valid = groups.filter((g) => g.score !== null)
  const coverage = (valid.reduce((s, g) => s + g.weight, 0) / groups.reduce((s, g) => s + g.weight, 0)) * 100
  const score = valid.length ? valid.reduce((s, g) => s + g.score! * g.weight, 0) / valid.reduce((s, g) => s + g.weight, 0) : null
  const criticalOpen = openAlerts.filter((a) => a.severity === 'critical')
  return { groups, coverage, score: coverage >= (pol?.min_coverage ?? 70) ? score : null, minCoverage: pol?.min_coverage ?? 70, criticalOpen, policy: pol }
}
