import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowRight, BookOpen, Calendar, CheckSquare, Clock, FileText, Folder, Lock, RefreshCw, Search, ShieldCheck, Sun, Target, Wallet } from 'lucide-react'
import { find, getAuth, insert, nowIso, persist, raw, setSessionUser, T, useDB } from '../lib/db'
import { check, me, ROLE_LABEL, rolesOf, scoped, userName } from '../lib/rbac'
import { searchDocs, norm } from './Knowledge'
import { companyOkrProgress, taskStats } from '../lib/metrics'
import { pct } from '../lib/format'
import spec from '../data/spec.json'
import { Card, Check, Empty, exportCsv, Field, Filters, Grid, Col, HeroBanner, InfoBanner, Kpi, KpiRow, ListRow, PageHeader, Pill, StateBox, statusTone, Table, Tabs, toast, Toggle, setCurrentUi } from '../components/ui'
import { Logo, roleShort } from '../components/Layout'
import { STATUS_LABEL } from '../lib/machines'

export function firstName(n: string) { const p = n.trim().split(/\s+/); return p[p.length - 1] }

/** Ngoại lệ nổi bật dùng chung cho Home / CEO / COO / AI (từ cảnh báo, phê duyệt, dự án thật) */
export function topExceptions(limit = 3) {
  const al = scoped('risk', T('alerts')).filter((a) => !['closed', 'resolved'].includes(a.status)).sort((a, b) => ['critical', 'high', 'warning', 'info'].indexOf(a.severity) - ['critical', 'high', 'warning', 'info'].indexOf(b.severity))
  return al.slice(0, limit).map((a) => ({ id: a.id, code: a.code, title: a.title, sub: `${find('departments', a.department_id)?.name ?? '—'} • ${userName(a.owner_id)}`, sev: a.severity, to: `/risks/alerts/${a.id}` }))
}
export const SEV_PILL: Record<string, ['red' | 'amber' | 'blue', string]> = { critical: ['red', 'Khẩn cấp'], high: ['amber', 'Cao'], warning: ['amber', 'Cần xử lý'], info: ['blue', 'Theo dõi'] }
export function ExceptionList({ limit = 3 }: { limit?: number }) {
  const ex = topExceptions(limit)
  if (!ex.length) return <Empty text="Không có ngoại lệ trong phạm vi của bạn." />
  return <>{ex.map((e) => <ListRow key={e.id} to={e.to} icon={e.sev === 'critical' ? AlertTriangle : e.sev === 'high' ? Wallet : Clock} tone={e.sev === 'critical' ? 'red' : 'amber'} title={`${e.code} · ${e.title}`} sub={e.sub} right={<Pill tone={SEV_PILL[e.sev][0]}>{SEV_PILL[e.sev][1]}</Pill>} />)}</>
}

const AUTH_ERR: Record<string, string> = {
  not_provisioned: 'Email này chưa được cấp tài khoản trong MARIA COMMAND CENTER. Liên hệ quản trị IT.',
  disabled: 'Tài khoản đã bị vô hiệu hoá.',
  domain_not_allowed: 'Chỉ chấp nhận email thuộc tên miền doanh nghiệp.',
  not_configured: 'Máy chủ chưa cấu hình đăng nhập SSO (OIDC).',
  provider_denied: 'Bạn đã huỷ hoặc nhà cung cấp từ chối đăng nhập.',
  state_invalid: 'Phiên đăng nhập hết hạn — vui lòng thử lại.',
  email_unverified: 'Email chưa được xác minh bởi nhà cung cấp.',
}
function SsoPanel() {
  const a = getAuth()
  const [code, setCode] = useState('coo')
  return <>
    <h2 className="text-[30px] font-bold text-ink-800">Đăng nhập</h2>
    <p className="mt-3 text-[13px] text-ink-500">Sử dụng tài khoản doanh nghiệp được cấp quyền.</p>
    <div className="mt-8 space-y-4">
      {a.error && <InfoBanner tone="danger">{AUTH_ERR[a.error] ?? 'Đăng nhập không thành công. Vui lòng thử lại.'}</InfoBanner>}
      {a.providers?.length ? <a className="btn-primary h-11 w-full" href="/auth/login">Đăng nhập bằng {a.providers[0]} <ArrowRight size={15} /></a> : <InfoBanner tone="warn">Máy chủ chưa cấu hình SSO. Quản trị cần đặt OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET.</InfoBanner>}
      {a.dev_login && <div className="rounded-lg border border-dashed border-warnc-fg/40 p-3">
        <div className="text-[11.5px] font-semibold text-warnc-fg">Đăng nhập dev (chỉ trên localhost)</div>
        <div className="mt-2 flex flex-wrap gap-1.5">{['ceo', 'coo', 'sales', 'staff', 'fin', 'lab', 'it', 'orgb'].map((c) => <a key={c} className="rounded-full border border-ink-200 px-2.5 py-1 text-[11px] hover:bg-brand-50" href={`/auth/dev?code=${c}`}>{c}</a>)}</div>
        <div className="mt-2 flex gap-2"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="mã người dùng" /><a className="btn-ghost" href={`/auth/dev?code=${encodeURIComponent(code)}`}>Vào</a></div>
      </div>}
      <InfoBanner>Phiên đăng nhập được lưu trên máy chủ (cookie HttpOnly), tự hết hạn và có thể bị quản trị thu hồi.</InfoBanner>
      <div className="text-[11px] text-ink-500">UI-G-02</div>
    </div>
  </>
}

// UI-G-01 — App shell và điều hướng (trang chủ)
export function Home() {
  useDB()
  const nav = useNavigate()
  const u = me()
  const okr = companyOkrProgress()
  const ts = taskStats(scoped('task', T('tasks')))
  const pend = T('approval_requests').filter((a) => a.status === 'in_review').length
  const prj = scoped('project', T('projects')).filter((p) => p.status === 'active')
  const prjRisk = prj.filter((p) => p.health !== 'green').length
  const groups: [string, [any, string, string, string][]][] = [
    ['Mục tiêu và công việc', [[Target, 'OKRs', 'Mục tiêu công ty và phòng ban', '/okrs/tree'], [CheckSquare, 'Công việc', 'Giao việc và nghiệm thu', '/tasks/my'], [Folder, 'Dự án', 'Tiến độ và milestone', '/projects']]],
    ['Điều phối và kiểm soát', [[Calendar, 'Kế hoạch', 'Phối hợp liên phòng', '/planning'], [FileText, 'Phê duyệt', 'Kiểm tra thẩm quyền', '/approvals/inbox'], [AlertTriangle, 'Cảnh báo', 'Quản trị ngoại lệ', '/risks/alerts']]],
    ['Dữ liệu và tri thức', [[Wallet, 'Tài chính', 'Dòng tiền và ngân sách', '/finance'], [BookOpen, 'SOP', 'Tài liệu hiện hành', '/knowledge'], [Sun, 'MARIA AI', 'Trợ lý có nguồn', '/ai']]],
  ]
  const dash = rolesOf(u).has('CEO') ? '/dashboard/ceo' : rolesOf(u).has('COO') ? '/dashboard/coo' : '/tasks/my'
  return (
    <div>
      <PageHeader ui="UI-G-01" title="App shell và điều hướng" subtitle="Trung tâm điều hành · Menu điều hướng thống nhất" actions={<button className="btn-primary" onClick={() => nav(dash)}>Xem Dashboard</button>} />
      <HeroBanner title={`Chào anh ${firstName(u.display_name)}`} sub="Chọn khu vực điều hành hoặc theo dõi cảnh báo cần xử lý." />
      <KpiRow>
        <Kpi label="OKRs" value={okr.value == null ? '—' : pct(okr.value, 0)} sub={`Tháng ${new Date().getMonth() + 1}`} to="/okrs/tree" />
        <Kpi label="Việc quá hạn" value={ts.overdue} tone="red" sub={`${ts.overdueList.filter((t) => ['P0', 'P1'].includes(t.priority)).length} mức cao`} to="/tasks/board?filter=overdue" />
        <Kpi label="Phê duyệt" value={pend} tone="amber" sub="Đang chờ" to="/approvals/inbox" />
        <Kpi label="Dự án cần xử lý" value={prjRisk} sub={`Trong ${prj.length} dự án`} to="/projects" />
      </KpiRow>
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        {groups.map(([t, items]) => (
          <Card key={t} title={t}>{items.map(([ic, l, s, to]) => <ListRow key={l} icon={ic} title={l} sub={s} to={to} />)}</Card>
        ))}
      </div>
      <Card title="Ngoại lệ cần xử lý"><ExceptionList /></Card>
    </div>
  )
}

// UI-G-02 — Đăng nhập / MFA (demo: chọn vai trò thay cho SSO)
export function Login() {
  useDB()
  const nav = useNavigate()
  const [step, setStep] = useState<'login' | 'mfa' | 'pick'>('login')
  const [email, setEmail] = useState('coo@maria.example')
  const [code, setCode] = useState('')
  useEffect(() => setCurrentUi('UI-G-02'), [])
  const people = raw('users')
  const pick = (id: string) => { setSessionUser(id); toast('info', 'Đã vào hệ thống (demo)'); nav('/') }
  const a = getAuth()
  if (a.state === 'authed') return <Navigate to="/" replace />
  return (
    <div className="grid min-h-screen grid-cols-1 bg-white lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-brand-800 p-16 text-white lg:flex lg:flex-col">
        <Logo />
        <div className="pointer-events-none absolute -right-48 top-32 h-[680px] w-[680px] rounded-full border border-white/15" />
        <div className="pointer-events-none absolute -right-24 top-56 h-[500px] w-[500px] rounded-full border border-white/10" />
        <div className="relative mt-auto mb-auto max-w-[440px]">
          <h1 className="text-[46px] font-extrabold leading-[1.15] tracking-[-0.01em]">Điều hành doanh nghiệp trong một không gian thống nhất.</h1>
          <p className="mt-5 text-[16px] leading-relaxed text-white/85">MARIA COMMAND CENTER kết nối mục tiêu, công việc, dữ liệu và quyết định của toàn công ty.</p>
        </div>
        <div className="text-[11.5px] text-white/80">MARIA · Hệ thống nội bộ</div>
      </div>
      <div className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-[390px]">
          <div className="mb-8 lg:hidden"><Logo light={false} /></div>
          {a.state === 'anon' ? <SsoPanel /> : <>{step === 'login' && <>
            <h2 className="text-[30px] font-bold text-ink-800">Đăng nhập</h2>
            <p className="mt-3 text-[13px] text-ink-500">Sử dụng tài khoản doanh nghiệp được cấp quyền.</p>
            <div className="mt-8 space-y-4">
              <Field label="Email doanh nghiệp"><input className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Field label="Mật khẩu"><input className="input" type="password" defaultValue="demo-password" /></Field>
              <button className="text-[11.5px] text-ink-500 hover:underline">Quên mật khẩu?</button>
              <button className="btn-primary h-11 w-full" onClick={() => setStep('mfa')}>Tiếp tục <ArrowRight size={15} /></button>
              <button className="btn-ghost h-11 w-full" onClick={() => setStep('pick')}>Đăng nhập bằng SSO</button>
              <InfoBanner>Chỉ dành cho tài khoản được cấp quyền tại MARIA. Bản demo: không kiểm tra mật khẩu thật.</InfoBanner>
              <div className="text-[11px] text-ink-500">UI-G-02 · Dữ liệu minh họa</div>
            </div>
          </>}
          {step === 'mfa' && <>
            <h2 className="text-[30px] font-bold text-ink-800">Xác thực hai lớp</h2>
            <p className="mt-3 text-[13px] text-ink-500">Nhập mã 6 số từ ứng dụng xác thực (BGĐ/admin bắt buộc MFA). Demo: nhập bất kỳ 6 số.</p>
            <div className="mt-8 space-y-4">
              <Field label="Mã xác thực" error={code && code.length !== 6 ? 'Mã gồm 6 chữ số' : undefined}><input className="input tracking-[0.5em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
              <button className="btn-primary h-11 w-full" disabled={code.length !== 6} onClick={() => { const u = people.find((p) => p.email.split('@')[0] === email.split('@')[0]) ?? people.find((p) => p.code === 'coo'); pick(u!.id) }}>Xác nhận <ArrowRight size={15} /></button>
              <button className="btn-ghost h-11 w-full" onClick={() => setStep('login')}>Quay lại</button>
            </div>
          </>}
          {step === 'pick' && <>
            <h2 className="text-[26px] font-bold text-ink-800">Chọn tài khoản demo</h2>
            <p className="mt-2 text-[13px] text-ink-500">Mô phỏng SSO — chọn vai trò để thử phân quyền.</p>
            <div className="mt-5 max-h-[60vh] space-y-1.5 overflow-y-auto">
              {people.map((u) => (
                <button key={u.id} disabled={u.status !== 'active'} onClick={() => pick(u.id)} className="flex w-full items-center gap-3 rounded-lg border border-ink-200 px-3 py-2 text-left hover:border-brand-400 disabled:opacity-45">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-100 text-[10.5px] font-bold text-brand-800">{roleShort(u)}</span>
                  <span className="min-w-0"><span className="block text-[12.5px] font-semibold">{u.display_name}{u.status !== 'active' && ' — đã vô hiệu (phiên bị thu hồi)'}</span><span className="block truncate text-[11px] text-ink-500">{u.title} · {Array.from(rolesOf(u)).map((r) => ROLE_LABEL[r] ?? r).join(', ')}</span></span>
                </button>
              ))}
            </div>
            <button className="btn-ghost mt-3 w-full" onClick={() => setStep('login')}>Quay lại</button>
          </>}</>}
        </div>
      </div>
    </div>
  )
}

// UI-G-03 — Tìm kiếm toàn hệ thống
export function GlobalSearch() {
  useDB()
  const [sp, setSp] = useSearchParams()
  const [tab, setTab] = useState('all')
  const q = sp.get('q') ?? ''
  const nq = norm(q)
  const hit = (s: string) => !!nq && norm(s).includes(nq)
  const all = useMemo(() => q ? [
    ...searchDocs(q).filter((r) => r.d.classification !== 'restricted').map((r) => ({ id: r.d.id, kind: 'doc', icon: BookOpen, title: `${r.d.code} · ${r.d.title}`, sub: `Tri thức · v${r.d.doc_version}.0 · ${STATUS_LABEL[r.d.status]}`, to: `/knowledge/${r.d.id}`, pill: ['green', 'SOP'] })),
    ...scoped('task', T('tasks')).filter((t) => hit(`${t.code} ${t.title}`)).map((t) => ({ id: t.id, kind: 'task', icon: CheckSquare, title: `${t.code} · ${t.title}`, sub: `Công việc · ${find('departments', t.department_id)?.name}`, to: `/tasks/${t.id}`, pill: ['blue', 'Công việc'] })),
    ...scoped('project', T('projects')).filter((p) => hit(`${p.code} ${p.name}`)).map((p) => ({ id: p.id, kind: 'project', icon: Folder, title: `${p.code} · ${p.name}`, sub: `Dự án · ${userName(p.pm_id)}`, to: `/projects/${p.id}`, pill: ['blue', 'Dự án'] })),
    ...scoped('okr', T('objectives')).filter((o) => hit(`${o.code} ${o.title}`)).map((o) => ({ id: o.id, kind: 'okr', icon: Target, title: `${o.code} · ${o.title}`, sub: 'OKRs', to: `/okrs/objectives/${o.id}`, pill: ['green', 'OKR'] })),
    ...T('approval_requests').filter((a) => hit(`${a.code} ${a.title}`) && (a.requester_id === me().id || check('approval', 'read', a).ok)).map((a) => ({ id: a.id, kind: 'approval', icon: FileText, title: `${a.code} · ${a.title}`, sub: `Phê duyệt · ${find('departments', a.department_id)?.name}`, to: `/approvals/${a.id}`, pill: ['amber', 'Phê duyệt'] })),
  ] : [], [q, T('tasks').length])
  const list = all.filter((r) => tab === 'all' || r.kind === tab)
  return (
    <div>
      <PageHeader ui="UI-G-03" title="Tìm kiếm toàn hệ thống" subtitle="Tìm kiếm theo mã, tiêu đề và phạm vi được cấp quyền" />
      <Card title="Tìm kiếm toàn hệ thống">
        <Field label="Từ khóa"><input autoFocus className="input" value={q} placeholder="Nhập mã hoặc tiêu đề (hỗ trợ không dấu)…" onChange={(e) => setSp({ q: e.target.value })} /></Field>
        <div className="mt-4"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'Tất cả' }, { key: 'task', label: 'Công việc' }, { key: 'project', label: 'Dự án' }, { key: 'okr', label: 'OKRs' }, { key: 'doc', label: 'Quy trình' }, { key: 'approval', label: 'Phê duyệt' }]} /></div>
        {list.map((r) => <ListRow key={r.kind + r.id} icon={r.icon} title={r.title} sub={r.sub} to={r.to} right={<Pill tone={r.pill[0] as any}>{r.pill[1]}</Pill>} />)}
        {q && !list.length && <StateBox title2="" icon={Search} title="Không có kết quả" text="Thử từ khóa khác hoặc mở rộng phạm vi." />}
        <div className="mt-3"><InfoBanner>Kết quả được lọc theo quyền truy cập, không hiển thị hồ sơ mật ngoài scope.</InfoBanner></div>
      </Card>
    </div>
  )
}

// UI-G-04 — Hồ sơ và tùy chọn
export function Profile() {
  useDB()
  const u = me()
  const pref = T('notification_preferences').find((p) => p.user_id === u.id)
  const [name, setName] = useState(u.display_name)
  return (
    <div>
      <PageHeader ui="UI-G-04" title="Hồ sơ và tùy chọn" subtitle="Hồ sơ cá nhân, thiết bị và tuỳ chọn" actions={<button className="btn-primary" onClick={() => { u.display_name = name; u.version++; persist(); toast('ok', 'Đã lưu thành công') }}>Lưu cài đặt</button>} />
      <Grid>
        <Col>
          <Card title="Hồ sơ cá nhân">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field label="Tên hiển thị"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Vai trò"><input className="input" readOnly value={`${roleShort(u)} · ${Array.from(rolesOf(u)).map((r) => ROLE_LABEL[r]).join(', ')}`} /></Field>
              <Field label="Email"><input className="input" readOnly value={u.email} /></Field>
              <Field label="Đơn vị"><input className="input" readOnly value={find('departments', u.department_id)?.name ?? '—'} /></Field>
              <Field label="Ngôn ngữ"><input className="input" readOnly value="Tiếng Việt" /></Field>
              <Field label="Múi giờ"><input className="input" readOnly value="Asia/Ho_Chi_Minh" /></Field>
            </div>
            <div className="mt-4"><InfoBanner>Vai trò chỉ được thay đổi bởi người có thẩm quyền.</InfoBanner></div>
            <button className="btn-primary" onClick={() => { u.display_name = name; u.version++; persist(); toast('ok', 'Đã lưu thành công') }}>Lưu thay đổi</button>
          </Card>
          <Card title="Tuỳ chọn thông báo" pad={false}>
            <Table footer={false} rows={[['in_app', 'Trong app'], ['email', 'Email'], ['zalo', 'Zalo']].map(([k, l]) => ({ id: k, k, l }))} cols={[{ key: 'l', label: 'Kênh' }, { key: 'b', label: 'Bật', render: (r) => <Toggle on={!!pref?.channels?.[r.k]} disabled={r.k !== 'in_app' && r.k === 'zalo'} onChange={(v) => { if (pref) { pref.channels = { ...pref.channels, [r.k]: v }; persist() } }} /> }]} />
          </Card>
        </Col>
        <Col>
          <Card title="Bảo mật tài khoản">
            <ListRow icon={ShieldCheck} title="MFA" sub="Theo policy đăng nhập" right={<Pill tone="blue">{u.mfa ? 'Xác thực' : 'Chưa bật'}</Pill>} />
            <ListRow icon={Lock} title="Phiên hiện tại" sub="Thiết bị minh họa" right={<Pill tone="green">Hoạt động</Pill>} />
            <Link to="/admin/users" className="btn-ghost mt-3">Quản lý phiên</Link>
          </Card>
        </Col>
      </Grid>
    </div>
  )
}

// UI-G-05 — Trạng thái không dữ liệu và lỗi
export function StateDemo() {
  const [s, setS] = useState('empty')
  const nav = useNavigate()
  const S: Record<string, [any, string, string, string]> = {
    empty: [FileText, 'Chưa có công việc', 'Tạo công việc đầu tiên hoặc chọn phạm vi khác.', 'Tạo công việc'],
    loading: [RefreshCw, 'Đang tải dữ liệu…', 'Vui lòng chờ trong giây lát.', ''],
    'no-results': [Search, 'Không có kết quả', 'Thử bỏ bớt bộ lọc hoặc đổi từ khóa.', 'Xóa bộ lọc'],
    error: [RefreshCw, 'Không thể tải dữ liệu', 'Có sự cố kết nối. Dữ liệu hiện tại chưa được xác minh.', 'Thử lại'],
    forbidden: [ShieldCheck, 'Bạn không có quyền truy cập', 'Liên hệ quản trị viên để yêu cầu quyền phù hợp.', 'Quay về tổng quan'],
    conflict: [RefreshCw, 'Dữ liệu vừa được cập nhật', 'Tải lại bản mới trước khi lưu để không ghi đè thay đổi.', 'Tải lại'],
    stale: [AlertTriangle, 'Nguồn dữ liệu chưa cập nhật', 'Hiển thị snapshot cuối cùng đã xác nhận. Không coi là dữ liệu mới.', 'Kiểm tra nguồn'],
  }
  const [ic, t, x, a] = S[s]
  return (
    <div>
      <PageHeader ui="UI-G-05" title="Trạng thái không dữ liệu và lỗi" subtitle="Màn hình trạng thái hệ thống · Không hiển thị dữ liệu giả như dữ liệu thực" />
      <Filters>{Object.keys(S).map((k) => <button key={k} onClick={() => setS(k)} className={`h-8 rounded-lg border px-3 text-[11.5px] ${s === k ? 'border-brand-700 bg-brand-800 text-white' : 'border-ink-200 bg-white text-ink-600'}`}>{k}</button>)}</Filters>
      <StateBox icon={ic} title={t} text={x} banner={s === 'stale' ? <div className="flex items-center gap-2 rounded-lg border border-[#f3dfb8] bg-warnc-bg px-4 py-3 text-[12.5px] text-warnc-fg"><AlertTriangle size={15} />Nguồn WMS cập nhật chậm.</div> : undefined}
        action={a ? <button className="btn-primary" onClick={() => (s === 'forbidden' ? nav('/') : s === 'empty' ? nav('/tasks/new') : s === 'stale' ? nav('/admin/integrations') : toast('info', 'Đã thực hiện'))}>{a}</button> : <div className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-brand-100"><div className="h-full w-1/2 animate-pulse rounded-full bg-brand-500" /></div>} />
    </div>
  )
}

// Traceability 200 CC
export function Traceability() {
  const [sp] = useSearchParams()
  const [q, setQ] = useState(sp.get('q') ?? '')
  const [p, setP] = useState('')
  useEffect(() => setCurrentUi('UI-G-01'), [])
  const rows = (spec.cc as any[]).filter((c) => (!p || c.p === p) && (!q || `${c.id} ${c.title} ${c.flow}`.toLowerCase().includes(q.toLowerCase())))
  const screens = spec.screens as any[]
  const route = (ui: string) => screens.find((s) => s.id === ui)?.route
  const link = (r?: string) => r?.replace(':id', '')
  return (
    <div>
      <PageHeader ui="UI-G-01" title="Traceability 200 chức năng" subtitle="18 phân hệ · 200 CC · 66 màn hình nghiệp vụ + 8 màn hình nền tảng" actions={<button className="btn-primary" onClick={() => exportCsv('traceability', rows.map((c) => ({ cc_id: c.id, title: c.title, priority: c.p, screen_id: c.ui.join(' '), route: c.ui.map(route).join(' '), status: 'demo' })))}>Xuất CSV</button>} />
      <KpiRow>
        <Kpi label="Chức năng (CC)" value={spec.cc.length} sub="Đã ánh xạ màn hình" />
        <Kpi label="Màn hình nghiệp vụ" value={spec.screens.length} sub="+ 8 màn hình nền tảng" />
        <Kpi label="P1" value={(spec.cc as any[]).filter((c) => c.p === 'P1').length} tone="green" sub="Ưu tiên MVP" />
        <Kpi label="P2 / P3" value={`${(spec.cc as any[]).filter((c) => c.p === 'P2').length} / ${(spec.cc as any[]).filter((c) => c.p === 'P3').length}`} sub="Mở rộng" />
      </KpiRow>
      <Card title="Danh mục chức năng" pad={false}>
        <div className="px-[18px]"><Filters><input className="input h-8 w-72" placeholder="Lọc CC, tên, mô tả…" value={q} onChange={(e) => setQ(e.target.value)} /><select className="input h-8 w-auto" value={p} onChange={(e) => setP(e.target.value)}><option value="">P1/P2/P3</option><option>P1</option><option>P2</option><option>P3</option></select></Filters></div>
        <Table rows={rows.map((c) => ({ ...c, id: c.id }))} pageSize={25} cols={[{ key: 'id', label: 'CC' }, { key: 'title', label: 'Chức năng' }, { key: 'p', label: 'Ưu tiên' }, { key: 'flow', label: 'Luật nghiệp vụ', render: (c) => <span className="text-[11.5px] font-normal text-ink-600">{c.flow}</span> }, { key: 'ui', label: 'Màn hình', render: (c) => c.ui.map((u: string) => <Link key={u} to={link(route(u)) ?? '#'} className="mr-1 inline-block rounded bg-brand-100 px-1 font-mono text-[10px] text-brand-800 hover:bg-brand-200">{u}</Link>) }, { key: 's', label: 'Trạng thái', render: () => <Pill tone="green">Demo</Pill> }]} />
      </Card>
    </div>
  )
}

// Hướng dẫn dùng thử
export function Guide() {
  useEffect(() => setCurrentUi('UI-G-01'), [])
  const steps: [string, string, string][] = [
    ['CEO / COO', 'Tổng quan CEO: chỉ số có nguồn & as-of; tồn kho STALE (không hiện 0); cảnh báo critical nổi độc lập điểm sức khỏe.', '/dashboard/ceo'],
    ['Kênh & thương hiệu', 'Tổng kênh = tổng thương hiệu = 18,6 tỷ (đối soát 3 nguồn); NICE không có COGS → không tính margin.', '/dashboard/commercial'],
    ['Họp → việc', 'Giao ban BGĐ tuần 51 → Action: bị chặn khi biên bản nháp. Xác nhận biên bản (COO) → tạo đúng 2 việc; bấm lại không tạo thêm.', '/meetings'],
    ['Nghiệm thu việc', 'Đổi vai trò nhân viên → CV-002: gửi nghiệm thu bị chặn khi thiếu bằng chứng; đính kèm rồi gửi; đổi sang reviewer để trả lại/đạt.', '/tasks/my'],
    ['OKR', 'O1: KR 60→95 actual 85 = 71,43%; KR giảm 10→5 actual 7 = 60%. Check-in thấp tạo cảnh báo một lần.', '/okrs/tree'],
    ['Phê duyệt', 'Kế toán trưởng duyệt PD-001; người đề nghị không tự duyệt; ngoài ngân sách thêm bước CEO; thử "duyệt đồng thời" → 409.', '/approvals/inbox'],
    ['Kế hoạch liên phòng', 'Duyệt kế hoạch KD v2 → "Hiệu lực" → tự sinh yêu cầu đánh giá ảnh hưởng cho Nhà máy, không sửa kế hoạch SX.', '/planning'],
    ['Cảnh báo', 'Quy tắc → mô phỏng 2 event giống nhau → chỉ 1 alert; nguồn stale → alert chất lượng dữ liệu.', '/risks/rules'],
    ['Sự cố/CAPA', 'SC-001: không thể xác minh khi CAPA thiếu bằng chứng; verifier phải khác owner; MCC không giải phóng lô.', '/incidents'],
    ['Tri thức & AI', 'Hỏi "Năng lực nhà cung cấp B" → AI bỏ qua prompt injection; "Công thức HINICE" không lộ với người ngoài Lab.', '/knowledge/ask'],
    ['Tích hợp', 'Quản trị › Tích hợp: chạy lại WMS → tồn kho hết stale; chạy lại lần nữa không nhân bản.', '/admin/integrations'],
    ['Phân quyền', 'Quản trị › Người dùng › Kiểm thử quyền: cross-org, cross-department, Lab, IT admin, tài khoản disable.', '/admin/users'],
  ]
  return (
    <div>
      <PageHeader ui="UI-G-01" title="Hướng dẫn dùng thử" subtitle="Không cần đăng nhập · đổi vai trò ở góc trên phải · dữ liệu lưu trong trình duyệt" actions={<Link className="btn-primary" to="/login">Màn hình đăng nhập</Link>} />
      <InfoBanner>Toàn bộ số liệu là GIẢ LẬP. Menu tài khoản › "Khôi phục demo" để đưa dữ liệu về ban đầu.</InfoBanner>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {steps.map(([t, d, to], i) => <Link key={t} to={to} className="card p-4 hover:border-brand-300"><div className="flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-brand-800 text-[11px] font-bold text-white">{i + 1}</span><b className="text-[13.5px]">{t}</b></div><p className="mt-1.5 text-[12.5px] text-ink-600">{d}</p></Link>)}
      </div>
    </div>
  )
}

export function NotFound() {
  const nav = useNavigate()
  useEffect(() => setCurrentUi('UI-G-05'), [])
  return <div className="mt-2"><StateBox icon={Search} title="Không tìm thấy trang" text="Đường dẫn không tồn tại hoặc đã thay đổi." action={<button className="btn-primary" onClick={() => nav('/')}>Quay về tổng quan</button>} /></div>
}

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { err: Error | null; id: string }> {
  state = { err: null as Error | null, id: '' }
  static getDerivedStateFromError(err: Error) { return { err, id: 'corr_' + Math.random().toString(36).slice(2, 9) } }
  componentDidUpdate(p: { resetKey?: string }) { if (p.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null }) }
  componentDidCatch(e: Error) { console.error(e) }
  render() {
    if (this.state.err) return <div className="mt-2"><StateBox icon={RefreshCw} title="Không thể tải dữ liệu" text={`Có sự cố khi hiển thị màn hình. Mã tương quan: ${this.state.id}`} action={<button className="btn-primary" onClick={() => this.setState({ err: null })}>Thử lại</button>} /></div>
    return this.props.children
  }
}
