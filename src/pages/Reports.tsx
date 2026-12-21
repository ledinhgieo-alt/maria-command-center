import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, BarChart3, Clock, Download, Plus, Sparkles, Wallet } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, dt, fmtValue, variance } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod } from '../lib/metrics'
import { ActionBar, Card, Col, exportCsv, Field, Filters, FilterChip, Forbidden, Grid, HeroBanner, History, InfoBanner, Kpi, KpiRow, ListRow, Modal, PageHeader, Pill, QualityBadge, run, SearchChip, StatusBadge, Table, Tabs, toast, Toggle, UserSelect, Kv } from '../components/ui'
import { ExceptionList } from './Misc'

const CAD: Record<string, string> = { daily: 'Hàng ngày', weekly: 'Hàng tuần', monthly: 'Hàng tháng' }
const runPill = (r: Rec) => r.status === 'published' ? <Pill tone="green">Đã công bố</Pill> : r.status === 'reviewed' ? <Pill tone="green">Đã xác nhận</Pill> : r.status === 'generated' ? <Pill tone="amber">Chờ xác nhận</Pill> : r.status === 'failed' ? <Pill tone="red">Lỗi dữ liệu</Pill> : <Pill tone="amber">Bản nháp</Pill>

// ---------------- UI-09-01 ----------------
export function ReportLibrary() {
  useDB()
  const nav = useNavigate()
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const [f, setF] = useState<any>(null)
  const runs = scoped('report', T('report_runs')).sort((a, b) => (a.code > b.code ? 1 : -1))
  const templates = T('report_templates').filter((t) => !t.archived_at)
  const err = runs.filter((r) => (r.sections ?? []).some((s: any) => s.required && s.quality !== 'valid'))
  const lists: Record<string, Rec[]> = { all: runs, due: runs.filter((r) => r.status === 'draft'), pending: runs.filter((r) => ['generated', 'reviewed'].includes(r.status)), pub: runs.filter((r) => r.status === 'published') }
  const rows = lists[tab].filter((r) => !q || `${r.code} ${r.title}`.toLowerCase().includes(q.toLowerCase()))
  const remind = () => { const pend = T('report_runs').filter((r) => ['draft', 'generated'].includes(r.status)); pend.forEach((r) => emit('report.due', 'report', r.id, { title: `Nhắc: báo cáo "${r.title}" chưa hoàn tất`, link: `/reports/${r.id}`, recipients: [r.preparer_id], dedupe_key: `report-due:${r.id}:${new Date().toISOString().slice(0, 10)}` })); persist(); toast('info', `Đã nhắc ${pend.length} báo cáo (dedupe theo ngày).`) }
  return (
    <div>
      <PageHeader ui="UI-09-01" title="Thư viện và lịch báo cáo" subtitle="Thư viện báo cáo và lịch gửi định kỳ" actions={<><button className="btn-ghost" onClick={remind}>Nhắc thiếu dữ liệu</button><button className="btn-primary" onClick={() => setF({ period: currentPeriod(), template_id: templates[0]?.id })}><Plus size={14} />Tạo báo cáo</button></>} />
      <KpiRow>
        <Kpi label="Mẫu báo cáo" value={templates.length} sub="Theo danh mục" />
        <Kpi label="Đã công bố" value={lists.pub.length} sub={`Tháng ${new Date().getMonth() + 1}`} />
        <Kpi label="Chờ xác nhận" value={lists.pending.length} sub="Cần kiểm tra" />
        <Kpi label="Lỗi dữ liệu" value={err.length} tone="red" sub="Nguồn chưa cập nhật" />
      </KpiRow>
      <Card title="Danh mục báo cáo" pad={false} className="mb-4">
        <div className="px-[18px]"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'Tất cả' }, { key: 'due', label: 'Đến hạn' }, { key: 'pending', label: 'Chờ xác nhận' }, { key: 'pub', label: 'Đã công bố' }]} />
          <Filters><SearchChip value={q} onChange={setQ} placeholder="Tìm báo cáo" /><FilterChip>Định kỳ</FilterChip><FilterChip>Người nhận</FilterChip></Filters></div>
        <Table rows={rows} onRow={(r) => nav(`/reports/${r.id}`)} cols={[{ key: 'title', label: 'Mã / Báo cáo', render: (r) => `${r.code} · ${r.title}` }, { key: 'cad', label: 'Tần suất', render: (r) => CAD[find('report_templates', r.template_id)?.cadence] ?? '—' }, { key: 'o', label: 'Chủ trì', render: (r) => userName(r.preparer_id) }, { key: 'd', label: 'Đến hạn', render: (r) => T('report_schedules').find((s) => s.template_id === r.template_id)?.deadline ?? '—' }, { key: 's', label: 'Trạng thái', render: runPill }]} />
      </Card>
      <InfoBanner>Báo cáo luôn giữ snapshot nguồn, kỳ dữ liệu và thời điểm cập nhật.</InfoBanner>
      <Modal open={!!f} onClose={() => setF(null)} title="Tạo kỳ báo cáo" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => {
        const t = find('report_templates', f.template_id)!
        if (T('report_runs').some((r) => r.template_id === t.id && r.period === f.period && r.status !== 'failed')) throw new ApiError(409, 'DUPLICATE', 'Đã có báo cáo cho mẫu và kỳ này.')
        const s = T('report_schedules').find((x) => x.template_id === t.id)
        const r = insert('report_runs', { code: 'BC-' + String(T('report_runs').length + 4).padStart(3, '0'), template_id: t.id, title: `${t.name} – kỳ ${f.period}`, period: f.period, status: 'draft', preparer_id: s?.preparer_id ?? me().id, reviewer_id: s?.reviewer_id, department_id: t.department_id, sections: [], causes: [] })
        persist(); setF(null); nav(`/reports/${r.id}`)
      }, 'Đã tạo kỳ báo cáo')}>Tạo</button></>}>
        {f && <div className="space-y-3"><Field label="Mẫu"><select className="input" value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })}>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field><Field label="Kỳ (YYYY-MM)"><input className="input" value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-09-02 ----------------
export function ReportDetail() {
  useDB()
  const { id } = useParams()
  const r = find('report_runs', id)
  const [cause, setCause] = useState<any>(null)
  const [ai, setAi] = useState<string | null>(null)
  if (!r) return <Forbidden reason="Không tìm thấy báo cáo." />
  if (!check('report', 'read', r).ok) return <Forbidden />
  const tpl = find('report_templates', r.template_id)
  const sections = r.sections ?? []
  const valid = sections.filter((s: any) => s.quality === 'valid')
  const score = sections.length ? Math.round((valid.length / sections.length) * 100) : 0
  const exp = () => exportCsv(`${r.code}-${r.snapshot_id ?? 'draft'}`, sections.map((s: any) => ({ muc: s.title, gia_tri: s.value ?? 'CHƯA CÓ DỮ LIỆU', muc_tieu: s.target ?? '', don_vi: s.unit, chat_luong: s.quality, as_of: s.as_of ?? '', nguon: s.source, snapshot: r.snapshot_id })))
  const srcs = Array.from(new Set(sections.map((s: any) => s.source))) as string[]
  return (
    <div>
      <PageHeader ui="UI-09-02" title="Báo cáo điều hành chi tiết" subtitle={`${r.code} · ${r.title}`} actions={<><button className="btn-ghost" disabled={!sections.length} onClick={exp}><Download size={14} />Excel</button><button className="btn-primary" disabled={!sections.length} onClick={() => { toast('info', 'Mở hộp thoại in — chọn "Lưu dưới dạng PDF"'); setTimeout(() => window.print(), 300) }}><Download size={14} />Xuất PDF</button></>} />
      <HeroBanner title={tpl?.name ?? r.title} sub={`${r.generated_at ? dt(r.generated_at) : 'Chưa tổng hợp'} · Snapshot ${r.snapshot_id ?? '—'} · ${r.status === 'published' ? 'Đã công bố' : 'Chờ xác nhận'}`} value={sections.length ? `${score}%` : undefined} />
      {r.conflict && <InfoBanner tone="warn">Dữ liệu vừa được cập nhật bởi người khác — tải lại bản mới trước khi lưu.</InfoBanner>}
      <Grid>
        <Col>
          <Card title="Tóm tắt điều hành">
            {sections.length ? sections.slice(0, 3).map((s: any) => { const v = variance(s.value, s.target); return <ListRow key={s.title} icon={s.quality !== 'valid' ? AlertTriangle : s.unit === 'VND' ? BarChart3 : Wallet} tone={s.quality !== 'valid' ? 'red' : v.pct != null && v.pct < 0 ? 'amber' : 'green'} title={s.quality === 'missing' ? `${s.title}: chưa có dữ liệu` : `${s.title} ${s.target ? `đạt ${((s.value / s.target) * 100).toFixed(1)}% kế hoạch` : fmtValue(s.value, s.unit)}`} sub={`${fmtValue(s.value, s.unit)}${s.target ? ` / ${fmtValue(s.target, s.unit)}` : ''} · ${s.source}`} right={s.quality !== 'valid' ? <Pill tone="red">{s.quality === 'stale' ? 'Stale' : 'Thiếu'}</Pill> : v.pct != null && v.pct < 0 ? <Pill tone="amber">Cần chú ý</Pill> : <Pill tone="blue">Theo dõi</Pill>} /> }) : <p className="text-[12px] text-ink-500">Chưa tổng hợp — bấm "Tổng hợp snapshot" ở mục quy trình.</p>}
          </Card>
          <Card title="Kế hoạch và kết quả" pad={false}>
            <Table footer={false} rows={sections.map((s: any, i: number) => ({ ...s, id: String(i) }))} empty="Chưa có snapshot." cols={[{ key: 'title', label: 'Chỉ tiêu', render: (s) => <>{s.title}{s.required && <span className="text-errc-fg"> *</span>}</> }, { key: 't', label: 'Kế hoạch', render: (s) => (s.target == null ? '—' : fmtValue(s.target, s.unit)) }, { key: 'v', label: 'Thực tế', render: (s) => (s.quality === 'missing' ? <span className="text-ink-500">Chưa có dữ liệu</span> : fmtValue(s.value, s.unit)) }, { key: 'd', label: 'Chênh lệch', render: (s) => { const v = variance(s.value, s.target); return v.abs == null ? '—' : <span className={v.abs < 0 ? 'text-errc-fg' : 'text-brand-600'}>{s.unit === '%' ? `${v.abs.toFixed(1)}đ%` : fmtValue(v.abs, s.unit)}</span> } }, { key: 'q', label: 'Chất lượng', render: (s) => <QualityBadge q={s.quality} asOf={s.as_of} /> }]} />
          </Card>
          <Card title="Nguyên nhân & đề xuất" actions={r.status !== 'published' && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={() => setCause({})}><Plus size={12} />Thêm</button>}>
            {(r.causes ?? []).map((c: any, i: number) => <ListRow key={i} icon={Clock} tone="amber" title={`${c.metric}: ${c.reason}`} sub={`Hành động: ${c.action} · ${userName(c.owner_id)} · hạn ${date(c.due)}`} />)}
            {!(r.causes ?? []).length && <p className="text-[12px] text-ink-500">Owner nhập nguyên nhân có bằng chứng — không tự khẳng định từ tương quan.</p>}
            <div className="mt-3 border-t border-ink-200 pt-3">
              {ai ? <><pre className="whitespace-pre-wrap rounded-lg bg-brand-50 p-3 font-sans text-[12px]">{ai}</pre>{r.reviewer_id === me().id && <button className="btn-primary mt-2" onClick={() => { r.ai_summary = ai; r.ai_reviewed_by = me().id; persist(); setAi(null); toast('ok', 'Reviewer đã xác nhận tóm tắt') }}>Reviewer xác nhận</button>}</> : r.ai_summary ? <pre className="whitespace-pre-wrap font-sans text-[12px]">{r.ai_summary}</pre> : sections.length > 0 && r.status !== 'published' && <button className="btn-ghost" onClick={() => setAi(valid.map((s: any) => { const v = variance(s.value, s.target); return `• ${s.title}: ${fmtValue(s.value, s.unit)}${v.pct != null ? ` (${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}% so kế hoạch)` : ''} [${s.source}]` }).join('\n') + `\n• Không đưa vào tóm tắt: ${sections.filter((s: any) => s.quality !== 'valid').map((s: any) => `${s.title} (${s.quality})`).join(', ') || '—'}`)}><Sparkles size={13} />AI tóm tắt nháp</button>}
            </div>
          </Card>
        </Col>
        <Col>
          <Card title="Hành động kiến nghị"><ExceptionList /></Card>
          <Card title="Đối soát nguồn">
            <div className="grid grid-cols-2 gap-4">{srcs.slice(0, 3).map((s) => { const ok = sections.filter((x: any) => x.source === s).every((x: any) => x.quality === 'valid'); return <Kv key={s} label={s}>{ok ? <Pill tone="green">Đã xác nhận</Pill> : <Pill tone="amber">Cần rà soát</Pill>}</Kv> })}<Kv label="Cập nhật">{r.generated_at ? dt(r.generated_at) : '—'}</Kv></div>
            {sections.some((s: any) => s.required && s.quality !== 'valid') && <div className="mt-3"><InfoBanner tone="warn">Mục bắt buộc thiếu/stale → chặn công bố. Đồng bộ lại nguồn rồi "Tổng hợp lại".</InfoBanner></div>}
            <div className="mt-3"><ActionBar entity="report" rec={r} /></div>
          </Card>
          <Card title="Lịch sử"><History rec={r} /></Card>
        </Col>
      </Grid>
      <Modal open={!!cause} onClose={() => setCause(null)} title="Nguyên nhân và đề xuất" footer={<><button className="btn-ghost" onClick={() => setCause(null)}>Hủy</button><button className="btn-primary" onClick={() => run(() => { if (!cause.metric || !cause.reason || !cause.action) throw new ApiError(422, 'VALIDATION', 'Cần chỉ số, nguyên nhân, hành động.'); r.causes = [...(r.causes ?? []), { ...cause, owner_id: cause.owner_id ?? me().id }]; r.version++; persist(); setCause(null) }, 'Đã thêm nguyên nhân')}>Lưu</button></>}>
        {cause && <div className="space-y-3"><Field label="Chỉ số *"><select className="input" value={cause.metric ?? ''} onChange={(e) => setCause({ ...cause, metric: e.target.value })}><option value="">—</option>{sections.map((s: any) => <option key={s.title}>{s.title}</option>)}</select></Field><Field label="Nguyên nhân *"><textarea className="input" value={cause.reason ?? ''} onChange={(e) => setCause({ ...cause, reason: e.target.value })} /></Field><Field label="Bằng chứng"><input className="input" value={cause.evidence ?? ''} onChange={(e) => setCause({ ...cause, evidence: e.target.value })} /></Field><Field label="Hành động khắc phục *"><input className="input" value={cause.action ?? ''} onChange={(e) => setCause({ ...cause, action: e.target.value })} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Hạn"><input className="input" type="date" value={cause.due ?? ''} onChange={(e) => setCause({ ...cause, due: e.target.value })} /></Field><Field label="Owner"><UserSelect value={cause.owner_id} onChange={(v) => setCause({ ...cause, owner_id: v })} /></Field></div></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-09-03 ----------------
export function ReportTemplates() {
  useDB()
  const [sel, setSel] = useState(T('report_templates')[0]?.id)
  const t = find('report_templates', sel)
  const sched = T('report_schedules').find((s) => s.template_id === sel)
  const metrics = T('metric_definitions')
  const canEdit = rolesOf(me()).has('COO') || t?.owner_id === me().id
  if (!t) return <Forbidden reason="Chưa có mẫu báo cáo." />
  const save = () => run(() => { if (!canEdit) throw new ApiError(403, 'FORBIDDEN', 'Chỉ owner mẫu/COO.'); t.template_version++; t.version++; audit('report_template.save', 'report_templates', t.id, null, { version: t.template_version }); persist() }, 'Đã lưu mẫu (version mới)')
  const sendNow = () => run(() => {
    if (!sched?.enabled) throw new ApiError(422, 'DISABLED', 'Lịch gửi đang tắt.')
    const last = T('report_runs').filter((r) => r.template_id === sel && r.status === 'published').sort((a, b) => (a.published_at < b.published_at ? 1 : -1))[0]
    if (!last) throw new ApiError(422, 'NO_PUBLISHED', 'Chưa có snapshot đã phát hành để gửi.')
    const valid = sched.recipients.filter((uid: string) => check('report', 'read', last, find('users', uid)).ok)
    const expires = new Date(Date.now() + 72 * 3600e3).toISOString()
    valid.forEach((uid: string) => insert('report_deliveries', { run_id: last.id, user_id: uid, link_expires_at: expires, status: 'delivered', at: nowIso() }))
    emit('report.published', 'report', last.id, { title: `Báo cáo "${last.title}" (link hết hạn ${dt(expires)})`, link: `/reports/${last.id}`, recipients: valid }); persist()
  }, 'Đã gửi snapshot gần nhất cho người nhận hợp lệ (link có hạn 72h)')
  return (
    <div>
      <PageHeader ui="UI-09-03" title="Thiết kế mẫu và gửi báo cáo" subtitle="Thiết kế mẫu báo cáo, nguồn chỉ số và người nhận" actions={<><select className="btn-ghost" value={sel} onChange={(e) => setSel(e.target.value)}>{T('report_templates').map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select><button className="btn-primary" onClick={save}>Lưu mẫu</button></>} />
      <Grid>
        <Card title="Trình thiết kế mẫu">
          <div className="grid grid-cols-2 gap-3"><Field label="Mã báo cáo"><input className="input" readOnly value={t.code} /></Field><Field label="Tên"><input className="input" value={t.name} readOnly={!canEdit} onChange={(e) => { t.name = e.target.value; persist() }} /></Field><Field label="Tần suất"><input className="input" readOnly value={sched?.rrule ?? CAD[t.cadence]} /></Field><Field label="Người phụ trách"><input className="input" readOnly value={userName(t.owner_id)} /></Field></div>
          <div className="kicker mb-2 mt-5">Các phần báo cáo</div>
          <div className="-mx-[18px]"><Table footer={false} rows={t.sections.map((s: any, i: number) => ({ ...s, id: String(i) }))} cols={[{ key: 'title', label: 'Phần' }, { key: 'metric_code', label: 'Nguồn chỉ số', render: (s) => s.metric_code.toUpperCase() }, { key: 'r', label: 'Bắt buộc', render: (s) => <Toggle on={!!s.required} disabled={!canEdit} onChange={(v) => { t.sections[Number(s.id)].required = v; persist() }} /> }]} /></div>
          {canEdit && <button className="btn-ghost mt-3" onClick={() => run(() => { const code = prompt(`Mã metric (${metrics.map((m) => m.code).join(', ')}):`); const m = metrics.find((x) => x.code === code); if (!m) throw new ApiError(422, 'MAPPING', 'Metric không tồn tại trong danh mục định nghĩa.'); t.sections.push({ title: m.name_vi, metric_code: m.code, required: false }); t.template_version++; persist() }, 'Đã thêm phần')}><Plus size={13} />Thêm phần</button>}
          <div className="kicker mb-2 mt-5">Người nhận</div>
          <Field label="Danh sách"><input className="input" readOnly value={sched?.recipients.map(userName).join(', ') ?? '—'} /></Field>
          <button className="btn-primary mt-4" onClick={save}>Lưu mẫu</button>
        </Card>
        <Col>
          <Card title="Xem trước báo cáo">
            <div className="rounded-lg border border-[#f0e3cf] bg-[#fdf9f3] px-6 py-6 text-[12.5px]">
              <div className="text-center text-[10.5px] text-ink-500">MARIA • TÀI LIỆU NỘI BỘ</div>
              <div className="mt-2 text-center text-[17px] font-bold uppercase">{t.name}</div>
              <p className="mt-3">Tháng {new Date().getMonth() + 1}/{new Date().getFullYear()} · Dữ liệu minh họa</p>
              {t.sections.map((s: any, i: number) => <div key={i}><div className="mt-3 text-[14px] font-bold">{i + 1}. {s.title}</div><p className="mt-1 text-ink-600">{metrics.find((m) => m.code === s.metric_code)?.source} · đơn vị {metrics.find((m) => m.code === s.metric_code)?.unit}</p></div>)}
            </div>
            <button className="btn-ghost mt-3" onClick={() => exportCsv(`mau-${t.code}`, t.sections.map((s: any) => ({ phan: s.title, nguon: s.metric_code, bat_buoc: s.required ? 'có' : 'không' })))}><Download size={13} />Xuất bản xem trước</button>
          </Card>
          <Card title="Lịch gửi tự động" actions={canEdit && <button className="btn-ghost h-7 px-2 text-[11px]" onClick={sendNow}>Gửi ngay</button>}>
            <div className="grid grid-cols-2 gap-3"><Kv label="Lịch">{sched?.rrule}</Kv><Kv label="Hạn">{sched?.deadline}</Kv></div>
            {T('report_deliveries').filter((d) => T('report_runs').find((r) => r.id === d.run_id)?.template_id === sel).slice(-3).map((d) => <div key={d.id} className="mt-2 text-[11.5px] text-ink-600">✓ {userName(d.user_id)} · {dt(d.at)} · hết hạn {dt(d.link_expires_at)}</div>)}
          </Card>
        </Col>
      </Grid>
    </div>
  )
}
