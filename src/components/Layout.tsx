import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Bell, ChevronDown, ChevronRight, LayoutGrid, Menu, RotateCcw, Search, X, Compass, Target, CheckSquare, Folder, Building2, CalendarDays, MessageSquare, BarChart3, FileText, AlertTriangle, RefreshCw, Wallet, Users, BookOpen, Sun, ShieldCheck, ListTree, HelpCircle, UserCircle, LogOut } from 'lucide-react'
import { find, getMode, getSessionUserId, logout, raw, resetDemo, setSessionUser, T, useDB } from '../lib/db'
import { me, ROLE_LABEL, rolesOf } from '../lib/rbac'
import { toast, useCurrentUi } from './ui'
import spec from '../data/spec.json'

type Item = { label: string; icon: any; to: string; match: string; dot?: () => boolean; subs: [string, string][] }
const SECTIONS: { title: string; items: Item[] }[] = [
  { title: 'ĐIỀU HÀNH', items: [
    { label: 'Tổng quan', icon: LayoutGrid, to: '/', match: '/dashboard', subs: [['/dashboard/ceo', 'Tổng quan CEO'], ['/dashboard/coo', 'Trung tâm COO'], ['/dashboard/commercial', 'Kênh & thương hiệu'], ['/dashboard/settings', 'Tùy chỉnh & sức khỏe']] },
    { label: 'Chiến lược', icon: Compass, to: '/strategy/map', match: '/strategy', subs: [['/strategy/map', 'Bản đồ chiến lược'], ['/strategy/goals', 'Mục tiêu & sáng kiến'], ['/strategy/reviews', 'Phiên bản & review']] },
    { label: 'OKRs', icon: Target, to: '/okrs/tree', match: '/okrs', subs: [['/okrs/tree', 'Cây mục tiêu'], ['/okrs/new', 'Đăng ký OKRs'], ['/okrs/review', 'Review & kết thúc kỳ']] },
    { label: 'Công việc', icon: CheckSquare, to: '/tasks/my', match: '/tasks', subs: [['/tasks/my', 'Công việc của tôi'], ['/tasks/board', 'Kanban'], ['/tasks/calendar', 'Lịch công việc'], ['/tasks/new', 'Tạo việc định kỳ']] },
    { label: 'Dự án', icon: Folder, to: '/projects', match: '/projects', subs: [] },
    { label: 'Phòng ban', icon: Building2, to: '/departments', match: '/departments', subs: [] },
    { label: 'Kế hoạch', icon: CalendarDays, to: '/planning', match: '/planning', subs: [['/planning', 'Lịch kế hoạch'], ['/planning/requests', 'Yêu cầu liên phòng & SLA']] },
    { label: 'Họp & quyết định', icon: MessageSquare, to: '/meetings', match: '/meetings', subs: [['/meetings', 'Lịch cuộc họp'], ['/meetings/decisions', 'Sổ quyết định']] },
    { label: 'Báo cáo', icon: BarChart3, to: '/reports', match: '/reports', subs: [['/reports', 'Thư viện báo cáo'], ['/reports/templates', 'Thiết kế mẫu & gửi']] },
  ] },
  { title: 'KIỂM SOÁT', items: [
    { label: 'Phê duyệt', icon: FileText, to: '/approvals/inbox', match: '/approvals', dot: () => T('approval_requests').some((a) => a.status === 'in_review'), subs: [['/approvals/inbox', 'Hộp phê duyệt'], ['/approvals/new', 'Tạo yêu cầu'], ['/approvals/policies', 'Luồng & ủy quyền']] },
    { label: 'Rủi ro & cảnh báo', icon: AlertTriangle, to: '/risks/alerts', match: '/risks', dot: () => T('alerts').some((a) => a.status === 'open'), subs: [['/risks/alerts', 'Trung tâm cảnh báo'], ['/risks/register', 'Sổ rủi ro & ma trận'], ['/risks/rules', 'Quy tắc cảnh báo']] },
    { label: 'Sự cố & cải tiến', icon: RefreshCw, to: '/incidents', match: '/incidents', subs: [['/incidents', 'Sổ sự cố'], ['/incidents/improvements', 'Không gian cải tiến']] },
    { label: 'Tài chính', icon: Wallet, to: '/finance', match: '/finance', subs: [['/finance', 'Tổng quan tài chính'], ['/finance/cash', 'Dòng tiền & công nợ'], ['/finance/budgets', 'Ngân sách & chi phí'], ['/finance/profitability', 'Lợi nhuận kênh SKU']] },
    { label: 'Hiệu suất', icon: Users, to: '/performance', match: '/performance', subs: [['/performance', 'Danh mục hiệu quả'], ['/performance/reviews', 'Kỳ đánh giá']] },
    { label: 'Tri thức & SOP', icon: BookOpen, to: '/knowledge', match: '/knowledge', subs: [['/knowledge', 'Thư viện DNA & SOP'], ['/knowledge/editor', 'Soạn thảo & duyệt'], ['/knowledge/ask', 'Hỏi đáp SOP']] },
  ] },
  { title: 'HỆ THỐNG', items: [
    { label: 'MARIA AI', icon: Sun, to: '/ai', match: '/ai', subs: [['/ai', 'AI Chief of Staff'], ['/ai/briefing', 'Bản tin điều hành'], ['/ai/drafts', 'AI soạn nháp'], ['/ai/scenarios', 'Dự báo & mô phỏng']] },
    { label: 'Thông báo', icon: Bell, to: '/notifications', match: '/notifications', subs: [['/notifications', 'Hộp thông báo'], ['/notifications/settings', 'Cài đặt thông báo']] },
    { label: 'Quản trị', icon: ShieldCheck, to: '/admin/users', match: '/admin', subs: [['/admin/users', 'Người dùng & phân quyền'], ['/admin/config', 'Danh mục & cấu hình'], ['/admin/integrations', 'Tích hợp & đối soát'], ['/admin/operations', 'Nhật ký & sức khỏe'], ['/admin/ai', 'Quyền AI']] },
  ] },
]
const MODULE_OF: Record<string, string> = Object.fromEntries((spec.modules as any[]).map((m) => [m.code, m.name]))

export function initials(name: string) { const p = name.trim().split(/\s+/); return ((p[p.length - 1]?.[0] ?? '') + (p[0]?.[0] ?? '')).toUpperCase() }
export function roleShort(u: any) {
  const r = rolesOf(u)
  return r.has('CEO') ? 'CEO' : r.has('COO') ? 'COO' : r.has('IT_ADMIN') ? 'IT' : r.has('HEAD') ? 'TP' : r.has('DEPUTY') ? 'PTGĐ' : 'NV'
}

export function Logo({ light = true }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-10 w-10 place-items-center rounded-[10px] bg-[#d8e9d9] text-[22px] font-extrabold text-brand-800">M</div>
      <div className="leading-none"><div className={`text-[21px] font-extrabold tracking-[0.06em] ${light ? 'text-white' : 'text-brand-800'}`}>MARIA</div><div className={`mt-1 text-[8.5px] font-bold tracking-[0.18em] ${light ? 'text-white/85' : 'text-brand-700'}`}>COMMAND CENTER</div></div>
    </div>
  )
}

function Sidebar({ onNav }: { onNav?: () => void }) {
  const loc = useLocation()
  const u = me()
  const active = (it: Item) => (it.match === '/dashboard' ? loc.pathname === '/' || loc.pathname.startsWith('/dashboard') : loc.pathname.startsWith(it.match))
  return (
    <nav className="flex h-full flex-col bg-brand-800 text-white" aria-label="Điều hướng chính">
      <Link to="/" onClick={onNav} className="px-[22px] pb-5 pt-6"><Logo /></Link>
      <div className="flex-1 overflow-y-auto px-[14px] pb-3">
        {SECTIONS.map((s) => (
          <div key={s.title} className="mb-1">
            <div className="px-3 pb-2 pt-3 text-[10.5px] font-bold tracking-[0.12em] text-[#97bba8]">{s.title}</div>
            {s.items.map((it) => {
              const on = active(it)
              const Icon = it.icon
              return (
                <div key={it.label}>
                  <Link to={it.to} onClick={onNav} className={`mb-0.5 flex h-[34px] items-center gap-2.5 rounded-lg px-3 text-[13.5px] ${on ? 'bg-brand-500 font-semibold text-white shadow-[inset_3px_0_0_#c6dec7]' : 'text-white/90 hover:bg-white/10'}`}>
                    <Icon size={15} strokeWidth={1.8} className="shrink-0" />
                    <span className="flex-1 truncate">{it.label}</span>
                    {it.dot?.() && <span className="h-[7px] w-[7px] rounded-full bg-[#f4b740]" />}
                  </Link>
                  {on && it.subs.length > 0 && (
                    <div className="mb-1 ml-[22px] border-l border-white/15 pl-3">
                      {it.subs.map(([p, l]) => <NavLink key={p} to={p} end onClick={onNav} className={({ isActive }) => `block rounded px-2 py-1 text-[12px] ${isActive ? 'font-semibold text-white' : 'text-white/65 hover:text-white'}`}>{l}</NavLink>)}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ))}
        <div className="mt-2 border-t border-white/15 pt-2">
          <NavLink to="/trace" onClick={onNav} className="flex h-[32px] items-center gap-2.5 rounded-lg px-3 text-[12.5px] text-white/75 hover:bg-white/10"><ListTree size={14} />Traceability 200 CC</NavLink>
          <NavLink to="/guide" onClick={onNav} className="flex h-[32px] items-center gap-2.5 rounded-lg px-3 text-[12.5px] text-white/75 hover:bg-white/10"><HelpCircle size={14} />Hướng dẫn dùng thử</NavLink>
        </div>
      </div>
      <Link to="/profile" onClick={onNav} className="mx-[14px] mb-3 flex items-center gap-2.5 border-t border-[#3c6d54] px-2 pb-1 pt-4">
        <span className="grid h-[34px] w-[34px] place-items-center rounded-full bg-[#e9f1ec] text-[11px] font-bold text-brand-800">{initials(u.display_name)}</span>
        <span className="min-w-0 leading-tight"><span className="block truncate text-[13px] font-semibold">{u.display_name}</span><span className="block truncate text-[11px] text-white/75">{roleShort(u)} · {find('departments', u.department_id)?.name ?? 'Tổ chức khác'}</span></span>
      </Link>
    </nav>
  )
}

function UserMenu() {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const u = me()
  useEffect(() => { const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h) }, [])
  const personas = raw('users')
  const server = getMode() === 'server'
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-ink-50" aria-haspopup="menu" aria-expanded={open} aria-label="Tài khoản">
        <span className="grid h-[34px] w-[34px] place-items-center rounded-full bg-[#e3efe6] text-[11px] font-bold text-brand-800">{roleShort(u)}</span>
        <span className="hidden text-left leading-tight md:block"><span className="block text-[12.5px] font-semibold text-ink-800">{u.display_name}</span><span className="block text-[10.5px] text-ink-500">{roleShort(u)} · {find('organizations', u.org_id)?.code}</span></span>
        <ChevronDown size={14} className="text-ink-500" />
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-[320px] rounded-xl border border-ink-200 bg-white p-2 shadow-xl" role="menu">
          {server ? <div className="px-2 pb-2 pt-1"><div className="text-[12.5px] font-semibold">{u.display_name}</div><div className="text-[11px] text-ink-500">{u.email} · {Array.from(rolesOf(u)).map((r) => ROLE_LABEL[r] ?? r).join(', ')}</div></div> : <>
          <div className="px-2 pb-2 pt-1 text-[10.5px] font-bold tracking-[0.1em] text-ink-500">ĐỔI VAI TRÒ DEMO (KHÔNG CẦN ĐĂNG NHẬP)</div>
          <div className="max-h-[360px] overflow-y-auto">
            {personas.map((p) => (
              <button key={p.id} role="menuitem" disabled={p.status !== 'active'} onClick={() => {
                setSessionUser(p.id); setOpen(false); toast('info', `Đang xem với vai trò: ${p.display_name}`); nav('/')
              }} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50 disabled:opacity-45 ${p.id === getSessionUserId() ? 'bg-brand-50' : ''}`}>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#e3efe6] text-[10px] font-bold text-brand-800">{roleShort(p)}</span>
                <span className="min-w-0 leading-tight"><span className="block truncate text-[12.5px] font-semibold">{p.display_name}{p.status !== 'active' ? ' (vô hiệu)' : ''}</span><span className="block truncate text-[10.5px] text-ink-500">{p.title} · {Array.from(rolesOf(p)).map((r) => ROLE_LABEL[r] ?? r).join(', ')}</span></span>
              </button>
            ))}
          </div>
          </>}
          <div className="mt-1 flex gap-2 border-t border-ink-200 px-1 pt-2">
            <Link to="/profile" onClick={() => setOpen(false)} className="btn-ghost h-8 flex-1"><UserCircle size={14} />Hồ sơ</Link>
            {server ? <button className="btn-ghost h-8 flex-1" onClick={() => logout()}><LogOut size={13} />Đăng xuất</button> : <button className="btn-ghost h-8 flex-1" onClick={() => { if (confirm('Khôi phục toàn bộ dữ liệu demo về trạng thái ban đầu?')) { resetDemo(); setOpen(false); toast('ok', 'Đã khôi phục dữ liệu demo') } }}><RotateCcw size={13} />Khôi phục demo</button>}
          </div>
        </div>
      )}
    </div>
  )
}

const G_NAMES: Record<string, string> = { 'UI-G-01': 'App shell và điều hướng', 'UI-G-02': 'Đăng nhập / MFA', 'UI-G-03': 'Tìm kiếm toàn hệ thống', 'UI-G-04': 'Hồ sơ và tùy chọn', 'UI-G-05': 'Trạng thái không dữ liệu và lỗi' }

function Header({ onMenu }: { onMenu: () => void }) {
  const nav = useNavigate()
  const ui = useCurrentUi()
  const [q, setQ] = useState('')
  const u = me()
  const unread = T('notifications').filter((n) => n.user_id === u.id && !n.read_at).length
  const screen = (spec.screens as any[]).find((s) => s.id === ui)
  const mod = ui.startsWith('UI-G') ? 'Nền tảng' : MODULE_OF[ui.slice(3, 5)] ?? ''
  const name = screen?.name ?? G_NAMES[ui] ?? ''
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.getElementById('global-search')?.focus() } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  return (
    <header className="sticky top-0 z-30 border-b border-ink-200 bg-white">
      <div className="hidden h-16 items-center gap-3 px-7 lg:flex">
        <nav className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-ink-500" aria-label="Breadcrumb">
          <LayoutGrid size={16} className="shrink-0" /><ChevronRight size={13} /><span className="truncate">{mod}</span><ChevronRight size={13} /><span className="truncate font-semibold text-ink-800">{name}</span>
        </nav>
        <form className="relative w-[244px]" onSubmit={(e) => { e.preventDefault(); nav(`/search?q=${encodeURIComponent(q)}`) }}>
          <Search size={14} className="absolute left-3 top-[11px] text-ink-500" />
          <input id="global-search" className="h-9 w-full rounded-lg border border-ink-200 bg-white pl-9 pr-12 text-[12.5px] placeholder:text-ink-500 focus:border-brand-400 focus:outline-none" placeholder="Tìm kiếm toàn hệ thống" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm kiếm toàn hệ thống" />
          <span className="absolute right-2 top-[8px] rounded border border-ink-200 px-1 text-[9.5px] text-ink-500">⌘ K</span>
        </form>
        <Link to="/notifications" className="relative rounded-lg p-2 hover:bg-ink-50" aria-label={`Thông báo, ${unread} chưa đọc`}><Bell size={18} className="text-ink-700" />{unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-errc-fg ring-2 ring-white" />}</Link>
        <UserMenu />
      </div>
      <div className="flex h-[60px] items-center justify-between px-4 lg:hidden">
        <button className="rounded p-1.5" onClick={onMenu} aria-label="Mở menu"><Menu size={22} /></button>
        <Link to="/" className="text-[18px] font-extrabold tracking-[0.08em] text-brand-800">MARIA</Link>
        <UserMenu />
      </div>
    </header>
  )
}

function Footer() {
  const ui = useCurrentUi()
  const d = new Date()
  const ts = `${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })} · ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
  return (
    <footer className="mx-4 mt-8 flex flex-wrap justify-between gap-2 border-t border-ink-200 py-4 text-[10.5px] text-ink-500 lg:mx-7">
      <span><span className="mr-1 text-brand-500">●</span>{getMode() === 'server' ? 'Dữ liệu vận hành' : 'Dữ liệu minh họa'} · {ts}</span>
      <span>{ui} · MARIA COMMAND CENTER · V2.0</span>
    </footer>
  )
}

function MobileTabs() {
  const loc = useLocation()
  const tabs: [string, string, any, string][] = [['/dashboard/coo', 'Tổng quan', LayoutGrid, '/dashboard'], ['/tasks/my', 'Công việc', CheckSquare, '/tasks'], ['/approvals/inbox', 'Phê duyệt', FileText, '/approvals'], ['/notifications', 'Thông báo', Bell, '/notifications']]
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Điều hướng nhanh">
      {tabs.map(([to, l, Icon, m]) => { const on = loc.pathname.startsWith(m) || (m === '/dashboard' && loc.pathname === '/'); return <Link key={to} to={to} className={`flex flex-col items-center gap-1 py-2.5 text-[10.5px] ${on ? 'font-bold text-brand-800' : 'text-ink-500'}`}><Icon size={18} />{l}</Link> })}
    </nav>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  useDB()
  const loc = useLocation()
  const [mobile, setMobile] = useState(false)
  if (loc.pathname === '/login') return <>{children}</>
  return (
    <div className="flex min-h-full">
      <aside className="fixed inset-y-0 left-0 hidden w-60 lg:block"><Sidebar /></aside>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/50" onClick={() => setMobile(false)} />
          <div className="absolute inset-y-0 left-0 w-72"><Sidebar onNav={() => setMobile(false)} /></div>
          <button className="absolute right-3 top-3 rounded bg-white p-1" onClick={() => setMobile(false)} aria-label="Đóng menu"><X size={18} /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <Header onMenu={() => setMobile(true)} />
        <main className="min-w-0 flex-1 px-4 pt-6 lg:px-7">{children}</main>
        <Footer />
        <div className="h-16 lg:hidden" />
        <MobileTabs />
      </div>
    </div>
  )
}
