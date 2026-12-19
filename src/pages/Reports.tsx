import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Download, Sparkles } from 'lucide-react'
import { ApiError, audit, find, insert, nowIso, persist, T, useDB, type Rec } from '../lib/db'
import { check, deptName, me, rolesOf, scoped, userName } from '../lib/rbac'
import { date, dt, fmtValue, variance } from '../lib/format'
import { emit } from '../lib/events'
import { currentPeriod } from '../lib/metrics'
import { ActionBar, Card, DeptSelect, Empty, exportCsv, Field, Forbidden, History, InfoBanner, KV, Modal, PageHeader, QualityBadge, run, StatusBadge, Table, Tabs, toast, UserSelect } from '../components/ui'

// ---------------- UI-09-01 ----------------
export function ReportLibrary() {
  useDB()
  const nav = useNavigate()
  const [f, setF] = useState<any>(null)
  const runs = scoped('report', T('report_runs')).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  const templates = T('report_templates').filter((t) => !t.archived_at)
  const missingReminder = () => {
    const pending = T('report_runs').filter((r) => ['draft', 'generated'].includes(r.status))
    pending.forEach((r) => emit('report.due', 'report', r.id, { title: `Nhắc: báo cáo "${r.title}" chưa hoàn tất`, link: `/reports/${r.id}`, recipients: [r.preparer_id], dedupe_key: `report-due:${r.id}:${new Date().toISOString().slice(0, 10)}` }))
    persist(); toast('info', `Đã nhắc ${pending.length} báo cáo (dedupe theo ngày).`)
  }
  return (
    <div>
      <PageHeader ui="UI-09-01" title="Thư viện và lịch báo cáo" subtitle="Mọi báo cáo giữ snapshot nguồn, định nghĩa, kỳ, freshness và người xác nhận; archive thay vì xoá." actions={<><button className="btn-ghost" onClick={missingReminder}>Nhắc thiếu dữ liệu</button><button className="btn-primary" onClick={() => setF({ period: currentPeriod(), template_id: templates[0]?.id })}>Tạo kỳ báo cáo</button></>} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Kỳ báo cáo (CC09.03)" className="xl:col-span-2" pad={false}>
          <Table rows={runs} onRow={(r) => nav(`/reports/${r.id}`)} cols={[{ key: 'code', label: 'Mã' }, { key: 'title', label: 'Báo cáo' }, { key: 'period', label: 'Kỳ' }, { key: 'prep', label: 'Người lập / review', render: (r) => <>{userName(r.preparer_id)}<div className="text-xs text-ink-400">{userName(r.reviewer_id)}</div></> }, { key: 'status', label: 'TT', render: (r) => <StatusBadge s={r.status} /> }]} />
        </Card>
        <Card title="Danh mục & lịch (CC09.01, CC09.04)" pad={false}>
          <ul className="divide-y divide-ink-100">
            {templates.map((t) => { const s = T('report_schedules').find((x) => x.template_id === t.id); return (
              <li key={t.id} className="p-3 text-sm">
                <div className="flex justify-between"><b>{t.code}</b><span className="text-xs text-ink-400">v{t.template_version}</span></div>
                <div>{t.name}</div>
                <div className="text-xs text-ink-500">Owner {userName(t.owner_id)} · {t.audience} · {s?.rrule} · hạn {s?.deadline}</div>
                {check('report', 'update', t).ok && rolesOf(me()).has('COO') && <button className="mt-1 text-[11px] text-ink-400 hover:text-red-600" onClick={() => run(() => { t.archived_at = nowIso(); persist() }, 'Đã archive (lịch sử giữ nguyên).')}>Archive</button>}
              </li>) })}
          </ul>
        </Card>
      </div>
      <Modal open={!!f} onClose={() => setF(null)} title="Tạo kỳ báo cáo" footer={<><button className="btn-ghost" onClick={() => setF(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => {
        const t = find('report_templates', f.template_id)!
        if (T('report_runs').some((r) => r.template_id === t.id && r.period === f.period && r.status !== 'failed')) throw new ApiError(409, 'DUPLICATE', 'Đã có báo cáo cho mẫu và kỳ này.')
        const s = T('report_schedules').find((x) => x.template_id === t.id)
        const r = insert('report_runs', { code: 'RUN-' + Math.floor(Math.random() * 9000 + 1000), template_id: t.id, title: `${t.name} – kỳ ${f.period}`, period: f.period, status: 'draft', preparer_id: s?.preparer_id ?? me().id, reviewer_id: s?.reviewer_id, department_id: t.department_id, sections: [], causes: [] })
        persist(); setF(null); nav(`/reports/${r.id}`)
      }, 'Đã tạo.')}>Tạo</button></>}>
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
  if (!r) return <Empty />
  if (!check('report', 'read', r).ok) return <Forbidden />
  const tpl = find('report_templates', r.template_id)
  const locked = r.status === 'published'
  const sections = r.sections ?? []
  const exp = () => exportCsv(`${r.code}-${r.snapshot_id ?? 'draft'}`, sections.map((s: any) => ({ muc: s.title, gia_tri: s.value ?? 'CHƯA CÓ DỮ LIỆU', muc_tieu: s.target ?? '', don_vi: s.unit, chat_luong: s.quality, as_of: s.as_of ?? '', nguon: s.source, snapshot: r.snapshot_id })))
  const printPdf = () => { toast('info', 'Mở hộp thoại in — chọn "Lưu dưới dạng PDF". Watermark NỘI BỘ được thêm.'); setTimeout(() => window.print(), 300) }
  return (
    <div>
      <PageHeader ui="UI-09-02" title={r.title} subtitle={<>Kỳ {r.period} · mẫu {tpl?.code} v{tpl?.template_version} · người lập {userName(r.preparer_id)} · reviewer {userName(r.reviewer_id)} {r.snapshot_id && <>· snapshot <span className="font-mono">{r.snapshot_id}</span> lúc {dt(r.generated_at)}</>}</>} actions={<><StatusBadge s={r.status} />{sections.length > 0 && <><button className="btn-ghost" onClick={exp}><Download size={14} />Excel (CSV)</button><button className="btn-ghost" onClick={printPdf}>PDF</button></>}</>} />
      {locked && <InfoBanner>Đã phát hành {dt(r.published_at)} — snapshot bất biến. Xuất file dùng đúng snapshot này.</InfoBanner>}
      <Card className="mb-4" title="Quy trình"><ActionBar entity="report" rec={r} /></Card>
      <div className="print-area">
        <div className="pointer-events-none fixed inset-0 z-0 hidden items-center justify-center text-7xl font-bold text-ink-200/60 print:flex">NỘI BỘ – MARIA</div>
        {sections.length === 0 ? <Card><Empty text="Chưa tổng hợp — bấm 'Tổng hợp snapshot' (chỉ lấy metric đã xác minh; missing/stale tách biệt)." /></Card> : (
          <Card title="Kế hoạch – thực tế (CC09.05, CC09.08)" pad={false}>
            <Table rows={sections.map((s: any, i: number) => ({ ...s, id: i }))} cols={[
              { key: 'title', label: 'Mục', render: (s) => <>{s.title}{s.required && <span className="text-red-600"> *</span>}</> },
              { key: 'value', label: 'Thực tế', render: (s) => (s.quality === 'missing' ? <span className="text-ink-400">Chưa có dữ liệu</span> : fmtValue(s.value, s.unit)) },
              { key: 'target', label: 'Kế hoạch', render: (s) => (s.target == null ? <span className="text-ink-400">Chưa thiết lập</span> : fmtValue(s.target, s.unit)) },
              { key: 'var', label: 'Chênh lệch', render: (s) => { const v = variance(s.value, s.target); return v.abs == null ? '—' : <span className={v.abs >= 0 ? 'text-emerald-700' : 'text-red-600'}>{fmtValue(v.abs, s.unit)}{v.pct != null && ` (${v.pct.toFixed(1)}%)`}</span> } },
              { key: 'q', label: 'Chất lượng', render: (s) => <QualityBadge q={s.quality} asOf={s.as_of} /> },
              { key: 'source', label: 'Nguồn' },
            ]} />
            {sections.some((s: any) => s.required && s.quality !== 'valid') && <div className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Có mục bắt buộc thiếu/stale → hệ thống chặn phát hành. Đồng bộ lại nguồn (Quản trị › Tích hợp) rồi "Tổng hợp lại".</div>}
          </Card>
        )}
        <Card className="mt-4" title="Nguyên nhân & đề xuất (CC09.09) — owner nhập, không tự khẳng định từ tương quan" actions={!locked && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setCause({})}>+ Nguyên nhân</button>}>
          {(r.causes ?? []).length ? <Table rows={r.causes.map((c: any, i: number) => ({ ...c, id: i }))} cols={[{ key: 'metric', label: 'Chỉ số' }, { key: 'reason', label: 'Nguyên nhân' }, { key: 'evidence', label: 'Bằng chứng' }, { key: 'action', label: 'Hành động khắc phục' }, { key: 'owner', label: 'Owner', render: (c) => userName(c.owner_id) }, { key: 'due', label: 'Hạn', render: (c) => date(c.due) }]} /> : <Empty text="Chưa có giải trình." />}
        </Card>
        <Card className="mt-4" title="AI tóm tắt nháp (CC09.12)" actions={!locked && sections.length > 0 && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setAi(sections.filter((s: any) => s.quality === 'valid').map((s: any) => { const v = variance(s.value, s.target); return `• ${s.title}: ${fmtValue(s.value, s.unit)}${v.pct != null ? ` (${v.pct > 0 ? '+' : ''}${v.pct.toFixed(1)}% so kế hoạch)` : ''} [nguồn: ${s.source}, as-of ${dt(s.as_of)}]` }).join('\n') + `\n• Không đưa vào tóm tắt: ${sections.filter((s: any) => s.quality !== 'valid').map((s: any) => `${s.title} (${s.quality})`).join(', ') || '—'}`)}><Sparkles size={13} />Tạo nháp</button>}>
          {ai ? <><pre className="whitespace-pre-wrap rounded-lg bg-violet-50 p-3 text-sm">{ai}</pre><p className="mt-1 text-xs text-ink-500">Nháp AI (mô phỏng) chỉ dùng số đã xác minh, có nguồn. Reviewer phải xác nhận trước khi đưa vào báo cáo.</p>{r.reviewer_id === me().id && <button className="btn-primary mt-2" onClick={() => { r.ai_summary = ai; r.ai_reviewed_by = me().id; persist(); setAi(null); toast('ok', 'Reviewer đã xác nhận tóm tắt.') }}>Reviewer xác nhận</button>}</> : r.ai_summary ? <pre className="whitespace-pre-wrap text-sm">{r.ai_summary}</pre> : <p className="text-sm text-ink-400">Chưa có.</p>}
        </Card>
      </div>
      <Card className="mt-4" title="Lịch sử"><History rec={r} /></Card>
      <Modal open={!!cause} onClose={() => setCause(null)} title="Nguyên nhân và đề xuất" footer={<><button className="btn-ghost" onClick={() => setCause(null)}>Huỷ</button><button className="btn-primary" onClick={() => run(() => { if (!cause.metric || !cause.reason || !cause.action) throw new ApiError(422, 'VALIDATION', 'Cần chỉ số, nguyên nhân, hành động.'); r.causes = [...(r.causes ?? []), { ...cause, owner_id: cause.owner_id ?? me().id }]; r.version++; persist(); setCause(null) }, 'Đã thêm.')}>Lưu</button></>}>
        {cause && <div className="space-y-3"><Field label="Chỉ số"><select className="input" value={cause.metric ?? ''} onChange={(e) => setCause({ ...cause, metric: e.target.value })}><option value="">—</option>{sections.map((s: any) => <option key={s.title}>{s.title}</option>)}</select></Field><Field label="Nguyên nhân"><textarea className="input" value={cause.reason ?? ''} onChange={(e) => setCause({ ...cause, reason: e.target.value })} /></Field><Field label="Bằng chứng"><input className="input" value={cause.evidence ?? ''} onChange={(e) => setCause({ ...cause, evidence: e.target.value })} /></Field><Field label="Hành động khắc phục"><input className="input" value={cause.action ?? ''} onChange={(e) => setCause({ ...cause, action: e.target.value })} /></Field><Field label="Hạn"><input className="input" type="date" value={cause.due ?? ''} onChange={(e) => setCause({ ...cause, due: e.target.value })} /></Field><Field label="Owner"><UserSelect value={cause.owner_id} onChange={(v) => setCause({ ...cause, owner_id: v })} /></Field></div>}
      </Modal>
    </div>
  )
}

// ---------------- UI-09-03 ----------------
export function ReportTemplates() {
  useDB()
  const [sel, setSel] = useState(T('report_templates')[0]?.id)
  const [tab, setTab] = useState('design')
  const t = find('report_templates', sel)
  const sched = T('report_schedules').find((s) => s.template_id === sel)
  const metrics = T('metric_definitions')
  const canEdit = rolesOf(me()).has('COO') || t?.owner_id === me().id
  const sendNow = () => run(() => {
    if (!sched?.enabled) throw new ApiError(422, 'DISABLED', 'Lịch gửi đang tắt.')
    const last = T('report_runs').filter((r) => r.template_id === sel && r.status === 'published').sort((a, b) => (a.published_at < b.published_at ? 1 : -1))[0]
    if (!last) throw new ApiError(422, 'NO_PUBLISHED', 'Chưa có snapshot đã phát hành để gửi.')
    const valid = sched.recipients.filter((uid: string) => check('report', 'read', last, find('users', uid)).ok)
    const expires = new Date(Date.now() + 72 * 3600e3).toISOString()
    valid.forEach((uid: string) => insert('report_deliveries', { run_id: last.id, user_id: uid, link_expires_at: expires, status: 'delivered', at: nowIso() }))
    emit('report.published', 'report', last.id, { title: `Báo cáo "${last.title}" (link hết hạn ${dt(expires)})`, link: `/reports/${last.id}`, recipients: valid })
    persist()
  }, 'Đã gửi snapshot gần nhất cho người nhận hợp lệ (link có hạn 72h).')
  return (
    <div>
      <PageHeader ui="UI-09-03" title="Thiết kế mẫu và gửi báo cáo" subtitle="Template có version và preview; lịch gửi tạo snapshot, người nhận đúng quyền, log delivery." actions={<select className="input w-auto py-1" value={sel} onChange={(e) => setSel(e.target.value)}>{T('report_templates').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>} />
      {t && <>
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'design', label: 'Biểu mẫu (CC09.02)' }, { key: 'send', label: 'Tự gửi (CC09.11)' }]} />
        {tab === 'design' && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title={`${t.code} · v${t.template_version}`} actions={canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(() => { const code = prompt(`Mã metric (${metrics.map((m) => m.code).join(', ')}):`); const m = metrics.find((x) => x.code === code); if (!m) throw new ApiError(422, 'MAPPING', 'Metric không tồn tại trong danh mục định nghĩa.'); t.sections.push({ title: m.name_vi, metric_code: m.code, required: confirm('Bắt buộc?') }); t.template_version++; t.version++; persist() }, 'Đã thêm section — tạo version mới.')}>+ Section</button>}>
              <ul className="space-y-1 text-sm">{t.sections.map((s: any, i: number) => <li key={i} className="flex items-center justify-between rounded border border-ink-100 px-2 py-1">{s.title} <span className="font-mono text-[11px] text-ink-400">{s.metric_code}{s.required ? ' · bắt buộc' : ''}</span></li>)}</ul>
            </Card>
            <Card title="Preview">
              {t.sections.map((s: any, i: number) => { const d = metrics.find((m) => m.code === s.metric_code); return <div key={i} className="mb-2 rounded-lg bg-ink-50 p-2 text-sm"><b>{s.title}</b><div className="text-xs text-ink-500">Đơn vị {d?.unit} · nguồn {d?.source} · freshness {d?.freshness_sla} · công thức {d?.formula_version}</div></div> })}
            </Card>
          </div>
        )}
        {tab === 'send' && (
          <Card title="Lịch gửi" actions={canEdit && <button className="btn-primary" onClick={sendNow}>Gửi ngay snapshot mới nhất</button>}>
            <KV items={[['Lịch', sched?.rrule], ['Hạn', sched?.deadline], ['Người chuẩn bị', userName(sched?.preparer_id)], ['Reviewer', userName(sched?.reviewer_id)], ['Người nhận', sched?.recipients.map(userName).join(', ')], ['Trạng thái', sched?.enabled ? 'Bật' : 'Tắt']]} />
            <div className="mt-3"><Table rows={T('report_deliveries').filter((d) => T('report_runs').find((r) => r.id === d.run_id)?.template_id === sel)} empty="Chưa có log gửi." cols={[{ key: 'u', label: 'Người nhận', render: (d) => userName(d.user_id) }, { key: 'at', label: 'Lúc', render: (d) => dt(d.at) }, { key: 'exp', label: 'Link hết hạn', render: (d) => dt(d.link_expires_at) }, { key: 'status', label: 'TT' }]} /></div>
          </Card>
        )}
      </>}
    </div>
  )
}
