import { Component, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Compass, Search } from 'lucide-react'
import { find, raw, setSessionUser, T, useDB } from '../lib/db'
import { check, me, ROLE_LABEL, rolesOf, scoped } from '../lib/rbac'
import { searchDocs, norm } from './Knowledge'
import spec from '../data/spec.json'
import { Badge, Card, Empty, exportCsv, InfoBanner, StatusBadge, Table, toast } from '../components/ui'

// UI-G-01 — Chọn vai trò demo (thay cho đăng nhập SSO)
export function Login() {
  useDB()
  const nav = useNavigate()
  const people = raw('users')
  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-700 text-2xl font-bold text-white">M</div>
        <h1 className="text-2xl font-semibold">MARIA Command Center — bản demo</h1>
        <p className="mt-1 text-sm text-ink-500">UI-G-01 · Production dùng SSO/OIDC + MFA cho BGĐ/admin. Bản demo cho chọn nhanh vai trò để thử phân quyền.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {people.map((u) => (
          <button key={u.id} disabled={u.status !== 'active'} onClick={() => { setSessionUser(u.id); toast('info', `Đang dùng vai trò ${u.display_name}`); nav('/') }} className="card p-4 text-left hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-50">
            <div className="font-medium">{u.display_name}</div>
            <div className="text-xs text-ink-500">{u.title}</div>
            <div className="mt-2 flex flex-wrap gap-1">{Array.from(rolesOf(u)).map((r) => <Badge key={r} className="bg-brand-50 text-brand-700 ring-brand-200">{ROLE_LABEL[r] ?? r}</Badge>)}{u.status !== 'active' && <Badge className="bg-red-50 text-red-700 ring-red-200">Đã vô hiệu — phiên bị thu hồi</Badge>}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

// UI-G-02 — Tìm kiếm toàn cục (lọc scope trước khi tìm; không index tài liệu hạn chế)
export function GlobalSearch() {
  useDB()
  const [sp, setSp] = useSearchParams()
  const q = sp.get('q') ?? ''
  const nq = norm(q)
  const hit = (s: string) => nq && norm(s).includes(nq)
  const groups = useMemo(() => q ? [
    { label: 'Công việc', items: scoped('task', T('tasks')).filter((t) => hit(`${t.code} ${t.title}`)).map((t) => ({ id: t.id, title: `${t.code} · ${t.title}`, to: `/tasks/${t.id}`, s: t.status })) },
    { label: 'Dự án', items: scoped('project', T('projects')).filter((p) => hit(`${p.code} ${p.name}`)).map((p) => ({ id: p.id, title: `${p.code} · ${p.name}`, to: `/projects/${p.id}`, s: p.status })) },
    { label: 'OKRs', items: scoped('okr', T('objectives')).filter((o) => hit(o.title)).map((o) => ({ id: o.id, title: `${o.code} · ${o.title}`, to: `/okrs/objectives/${o.id}`, s: o.status })) },
    { label: 'Quyết định', items: T('decisions').filter((d) => hit(`${d.code} ${d.title}`) && check('meeting', 'read', find('meetings', d.meeting_id) ?? d).ok).map((d) => ({ id: d.id, title: `${d.code} · ${d.title}`, to: '/meetings/decisions', s: d.status })) },
    { label: 'Tài liệu', items: searchDocs(q).filter((r) => r.d.classification !== 'restricted').map((r) => ({ id: r.d.id, title: `${r.d.code} · ${r.d.title}`, to: `/knowledge/${r.d.id}`, s: r.d.status })) },
    { label: 'Cảnh báo', items: scoped('risk', T('alerts')).filter((a) => hit(a.title)).map((a) => ({ id: a.id, title: a.title, to: `/risks/alerts/${a.id}`, s: a.status })) },
  ] : [], [q, T('tasks').length])
  const total = groups.reduce((s, g) => s + g.items.length, 0)
  return (
    <div>
      <div className="mb-4"><span className="rounded bg-brand-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700">UI-G-02</span><h1 className="mt-1 text-xl font-semibold">Tìm kiếm toàn cục</h1></div>
      <div className="relative mb-4 max-w-xl"><Search size={15} className="absolute left-2.5 top-2.5 text-ink-400" /><input autoFocus className="input pl-8" value={q} onChange={(e) => setSp({ q: e.target.value })} placeholder="Nhập từ khoá (hỗ trợ không dấu)…" /></div>
      <p className="mb-3 text-xs text-ink-500">{total} kết quả trong phạm vi quyền của bạn. Tài liệu mật/hạn chế không được index toàn cục.</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {groups.filter((g) => g.items.length).map((g) => (
          <Card key={g.label} title={`${g.label} (${g.items.length})`}>
            {g.items.slice(0, 8).map((i) => <Link key={i.id} to={i.to} className="flex items-center justify-between border-b border-ink-100 py-1.5 text-sm last:border-0 hover:text-brand-700"><span className="truncate">{i.title}</span><StatusBadge s={i.s} /></Link>)}
          </Card>
        ))}
      </div>
      {q && !total && <Empty text="Không có kết quả trong phạm vi quyền." />}
    </div>
  )
}

// UI-G-05 — Traceability 200 CC
export function Traceability() {
  const [sp] = useSearchParams()
  const [q, setQ] = useState(sp.get('q') ?? '')
  const [p, setP] = useState('')
  const rows = (spec.cc as any[]).filter((c) => (!p || c.p === p) && (!q || `${c.id} ${c.title} ${c.flow}`.toLowerCase().includes(q.toLowerCase())))
  const screens = spec.screens as any[]
  const route = (ui: string) => screens.find((s) => s.id === ui)?.route
  const link = (r?: string) => r?.replace(':id', '')
  return (
    <div>
      <div className="mb-4"><span className="rounded bg-brand-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700">UI-G-05</span><h1 className="mt-1 text-xl font-semibold">Traceability — 18 phân hệ · 200 CC · 66 màn hình</h1><p className="text-sm text-ink-500">Mỗi CC ánh xạ tới màn hình/route đã triển khai trong bản demo. Trạng thái "Demo" = chạy được với dữ liệu giả lập; cần kết nối nguồn thật/UAT trước production.</p></div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-3"><div className="text-xs text-ink-500">Chức năng (CC)</div><div className="text-2xl font-semibold">{spec.cc.length}</div></div>
        <div className="card p-3"><div className="text-xs text-ink-500">Màn hình nghiệp vụ</div><div className="text-2xl font-semibold">{spec.screens.length}</div></div>
        {['P1', 'P2', 'P3'].map((x) => <div key={x} className="card hidden p-3 lg:block"><div className="text-xs text-ink-500">{x}</div><div className="text-2xl font-semibold">{(spec.cc as any[]).filter((c) => c.p === x).length}</div></div>).slice(0, 2)}
      </div>
      <div className="mb-3 flex flex-wrap gap-2"><input className="input w-72" placeholder="Lọc CC, tên, mô tả…" value={q} onChange={(e) => setQ(e.target.value)} /><select className="input w-auto" value={p} onChange={(e) => setP(e.target.value)}><option value="">P1/P2/P3</option><option>P1</option><option>P2</option><option>P3</option></select><button className="btn-ghost" onClick={() => exportCsv('traceability', rows.map((c) => ({ cc_id: c.id, title: c.title, priority: c.p, screen_id: c.ui.join(' '), route: c.ui.map(route).join(' '), status: 'demo' })))}>Xuất CSV</button></div>
      <Card pad={false}>
        <Table rows={rows.map((c) => ({ ...c, id: c.id }))} pageSize={50} cols={[{ key: 'id', label: 'CC', render: (c) => <span className="font-mono text-xs">{c.id}</span> }, { key: 'title', label: 'Chức năng' }, { key: 'p', label: 'Ưu tiên' }, { key: 'flow', label: 'Luật nghiệp vụ', render: (c) => <span className="text-xs text-ink-600">{c.flow}</span> }, { key: 'ui', label: 'Màn hình', render: (c) => c.ui.map((u: string) => <Link key={u} to={link(route(u)) ?? '#'} className="mr-1 inline-block rounded bg-brand-50 px-1 font-mono text-[10px] text-brand-700 hover:bg-brand-100">{u}</Link>) }, { key: 's', label: 'TT', render: () => <Badge className="bg-emerald-50 text-emerald-700 ring-emerald-200">Demo</Badge> }]} />
      </Card>
    </div>
  )
}

// UI-G-06 — Hướng dẫn demo
export function Guide() {
  const steps: [string, string, string][] = [
    ['CEO / COO', 'Tổng quan CEO: chỉ số có nguồn & as-of; tồn kho STALE (không hiện 0); cảnh báo critical nổi độc lập điểm sức khoẻ.', '/dashboard/ceo'],
    ['Kênh & thương hiệu', 'Tổng kênh = tổng thương hiệu = 18,6 tỷ (đối soát 3 nguồn); click cột để drill-down; NICE không có COGS → không tính margin.', '/dashboard/commercial'],
    ['Họp → việc', 'Mở "Giao ban BGĐ tuần 51" → Action → Preview: bị chặn vì biên bản draft. Xác nhận biên bản (vai trò COO) → tạo đúng 2 việc; bấm lại không tạo thêm.', '/meetings'],
    ['Nghiệm thu việc', 'Đổi vai trò Mai Anh Thư → T-1002: gửi nghiệm thu bị chặn khi thiếu bằng chứng; đính kèm rồi gửi; đổi sang reviewer để trả lại/đạt.', '/tasks/my'],
    ['OKR', 'O1: KR đơn đúng hạn 60→95, actual 85 = 71,43%; KR giảm 10→5 actual 7 = 60%. Check-in thấp tạo cảnh báo một lần.', '/okrs/tree'],
    ['Phê duyệt', 'Vai trò Đỗ Văn Hùng duyệt PD-0911; Trịnh Minh Tuấn không tự duyệt PD-0914 (ngoài ngân sách → thêm bước CEO); thử "duyệt đồng thời" → 409.', '/approvals/inbox'],
    ['Kế hoạch liên phòng', 'Duyệt kế hoạch KD v2 (COO) → "Hiệu lực" → tự sinh yêu cầu đánh giá ảnh hưởng cho Nhà máy, không sửa kế hoạch SX.', '/planning'],
    ['Cảnh báo', 'Quy tắc → mô phỏng gửi 2 event giống nhau → chỉ 1 alert; nguồn stale → alert chất lượng dữ liệu.', '/risks/rules'],
    ['Sự cố/CAPA', 'SC-0412: không thể xác minh khi CAPA thiếu bằng chứng; verifier phải khác owner; MCC không giải phóng lô.', '/incidents'],
    ['Tri thức & AI', 'Hỏi "Năng lực nhà cung cấp B" → AI bỏ qua prompt injection; "Công thức HINICE" không lộ với người ngoài Lab.', '/knowledge/ask'],
    ['Tích hợp', 'Quản trị › Tích hợp: chạy lại WMS → tồn kho hết stale, cảnh báo đồng bộ tự xử lý; chạy lại lần nữa không nhân bản.', '/admin/integrations'],
    ['Phân quyền', 'Quản trị › Người dùng › Kiểm thử quyền: cross-org, cross-department, Lab, IT admin, tài khoản disable.', '/admin/users'],
  ]
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4"><span className="rounded bg-brand-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-700">UI-G-06</span><h1 className="mt-1 text-xl font-semibold">Hướng dẫn dùng thử</h1></div>
      <InfoBanner>Không cần đăng nhập. Đổi vai trò ở góc trên phải để thấy phân quyền khác nhau. Mọi thay đổi lưu trong trình duyệt của bạn; nút ↺ để khôi phục dữ liệu mẫu. Toàn bộ số liệu là GIẢ LẬP.</InfoBanner>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {steps.map(([t, d, to], i) => <Link key={t} to={to} className="card p-4 hover:border-brand-300"><div className="flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span><b>{t}</b></div><p className="mt-1 text-sm text-ink-600">{d}</p></Link>)}
      </div>
      <div className="mt-4 text-center"><Link className="btn-primary" to="/login">Chọn vai trò khác</Link></div>
    </div>
  )
}

// UI-G-04 — 404
export function NotFound() {
  return <div className="card mx-auto mt-10 max-w-lg p-8 text-center"><Compass className="mx-auto mb-3 text-ink-400" size={36} /><h2 className="text-lg font-semibold">404 — Không tìm thấy trang</h2><p className="mt-1 text-sm text-ink-500">Đường dẫn không tồn tại hoặc đã thay đổi. Mã UI-G-04.</p><Link to="/" className="btn-primary mt-4">Về trang chính</Link></div>
}

// UI-G-07 — Lỗi hệ thống (error boundary, không lộ stack)
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { err: Error | null; id: string }> {
  state = { err: null as Error | null, id: '' }
  static getDerivedStateFromError(err: Error) { return { err, id: 'corr_' + Math.random().toString(36).slice(2, 9) } }
  componentDidUpdate(p: { resetKey?: string }) { if (p.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null }) }
  componentDidCatch(e: Error) { console.error(e) }
  render() {
    if (this.state.err) return <div className="card mx-auto mt-10 max-w-lg p-8 text-center"><h2 className="text-lg font-semibold">Đã có lỗi khi hiển thị màn hình</h2><p className="mt-1 text-sm text-ink-500">Mã tương quan: <span className="font-mono">{this.state.id}</span> · UI-G-07</p><button className="btn-primary mt-4" onClick={() => this.setState({ err: null })}>Thử lại</button></div>
    return this.props.children
  }
}
