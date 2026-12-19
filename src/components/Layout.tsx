import { useState, type ReactNode } from 'react'
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom'
import { Bell, Menu, RotateCcw, Search, X, LayoutDashboard, Compass, Target, ListChecks, FolderKanban, Building2, CalendarRange, Users, FileBarChart, Stamp, Siren, Wrench, Wallet, Award, BookOpen, Bot, BellRing, Settings, ListTree, HelpCircle } from 'lucide-react'
import { find, getSessionUserId, raw, resetDemo, setSessionUser, T, useDB } from '../lib/db'
import { me, ROLE_LABEL, rolesOf } from '../lib/rbac'
import { toast } from './ui'

const NAV: { code: string; label: string; icon: any; items: [string, string][] }[] = [
  { code: '01', label: 'Tổng quan điều hành', icon: LayoutDashboard, items: [['/dashboard/ceo', 'Tổng quan CEO'], ['/dashboard/coo', 'Trung tâm COO'], ['/dashboard/commercial', 'Kênh & thương hiệu'], ['/dashboard/settings', 'Tuỳ chỉnh & sức khoẻ']] },
  { code: '02', label: 'Chiến lược', icon: Compass, items: [['/strategy/map', 'Bản đồ chiến lược'], ['/strategy/goals', 'Mục tiêu & sáng kiến'], ['/strategy/reviews', 'Phiên bản & review']] },
  { code: '03', label: 'OKRs', icon: Target, items: [['/okrs/tree', 'Cây mục tiêu'], ['/okrs/new', 'Đăng ký OKRs'], ['/okrs/review', 'Review & đóng kỳ']] },
  { code: '04', label: 'Công việc', icon: ListChecks, items: [['/tasks/my', 'Việc của tôi'], ['/tasks/board', 'Kanban'], ['/tasks/calendar', 'Lịch công việc'], ['/tasks/new', 'Tạo việc / định kỳ']] },
  { code: '05', label: 'Dự án', icon: FolderKanban, items: [['/projects', 'Danh mục dự án']] },
  { code: '06', label: 'Phòng ban', icon: Building2, items: [['/departments', 'Sơ đồ tổ chức']] },
  { code: '07', label: 'Kế hoạch liên phòng', icon: CalendarRange, items: [['/planning', 'Lịch kế hoạch'], ['/planning/requests', 'Yêu cầu & SLA']] },
  { code: '08', label: 'Họp & quyết định', icon: Users, items: [['/meetings', 'Lịch họp'], ['/meetings/decisions', 'Sổ quyết định']] },
  { code: '09', label: 'Báo cáo', icon: FileBarChart, items: [['/reports', 'Thư viện báo cáo'], ['/reports/templates', 'Mẫu & gửi báo cáo']] },
  { code: '10', label: 'Phê duyệt', icon: Stamp, items: [['/approvals/inbox', 'Hộp phê duyệt'], ['/approvals/new', 'Tạo yêu cầu'], ['/approvals/policies', 'Luồng & uỷ quyền']] },
  { code: '11', label: 'Rủi ro cảnh báo', icon: Siren, items: [['/risks/alerts', 'Trung tâm cảnh báo'], ['/risks/register', 'Sổ rủi ro'], ['/risks/rules', 'Quy tắc cảnh báo']] },
  { code: '12', label: 'Sự cố & cải tiến', icon: Wrench, items: [['/incidents', 'Sổ sự cố'], ['/incidents/improvements', 'Cải tiến']] },
  { code: '13', label: 'Tài chính quản trị', icon: Wallet, items: [['/finance', 'Tổng quan'], ['/finance/cash', 'Dòng tiền & công nợ'], ['/finance/budgets', 'Ngân sách'], ['/finance/profitability', 'Lợi nhuận kênh/SKU']] },
  { code: '14', label: 'Hiệu suất quản lý', icon: Award, items: [['/performance', 'Danh mục'], ['/performance/reviews', 'Kỳ đánh giá']] },
  { code: '15', label: 'Quy trình tri thức', icon: BookOpen, items: [['/knowledge', 'Thư viện DNA & SOP'], ['/knowledge/editor', 'Soạn & duyệt'], ['/knowledge/ask', 'Hỏi đáp SOP']] },
  { code: '16', label: 'Trợ lý AI', icon: Bot, items: [['/ai', 'AI Chief of Staff'], ['/ai/briefing', 'Bản tin điều hành'], ['/ai/drafts', 'AI soạn nháp'], ['/ai/scenarios', 'Dự báo & mô phỏng']] },
  { code: '17', label: 'Thông báo', icon: BellRing, items: [['/notifications', 'Hộp thông báo'], ['/notifications/settings', 'Cài đặt']] },
  { code: '18', label: 'Quản trị hệ thống', icon: Settings, items: [['/admin/users', 'Người dùng & quyền'], ['/admin/config', 'Danh mục & cấu hình'], ['/admin/integrations', 'Tích hợp & đối soát'], ['/admin/operations', 'Nhật ký & sức khoẻ'], ['/admin/ai', 'Quyền AI']] },
]

function Sidebar({ onNav }: { onNav?: () => void }) {
  const loc = useLocation()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  return (
    <nav className="flex h-full flex-col overflow-y-auto bg-brand-900 text-brand-50" aria-label="Điều hướng chính">
      <Link to="/" onClick={onNav} className="flex items-center gap-2 px-4 py-4">
        <div className="grid h-9 w-9 place-items-center rounded-lg bg-white font-bold text-brand-800">M</div>
        <div>
          <div className="text-sm font-semibold leading-tight">MARIA</div>
          <div className="text-[11px] leading-tight text-brand-200">Command Center</div>
        </div>
      </Link>
      <div className="flex-1 space-y-0.5 px-2 pb-4">
        {NAV.map((g) => {
          const activeGroup = g.items.some(([p]) => loc.pathname.startsWith(p.split('/').slice(0, 2).join('/')))
          const isOpen = open[g.code] ?? activeGroup
          const Icon = g.icon
          return (
            <div key={g.code}>
              <button onClick={() => setOpen({ ...open, [g.code]: !isOpen })} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] ${activeGroup ? 'bg-brand-800 text-white' : 'text-brand-100 hover:bg-brand-800/60'}`} aria-expanded={isOpen}>
                <Icon size={15} className="shrink-0" />
                <span className="flex-1 truncate">{g.label}</span>
                <span className="font-mono text-[10px] text-brand-300">{g.code}</span>
              </button>
              {isOpen && (
                <div className="ml-6 mt-0.5 space-y-0.5 border-l border-brand-700 pl-2">
                  {g.items.map(([p, l]) => (
                    <NavLink key={p} to={p} end onClick={onNav} className={({ isActive }) => `block rounded px-2 py-1 text-[12.5px] ${isActive ? 'bg-white/15 text-white' : 'text-brand-200 hover:text-white'}`}>{l}</NavLink>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        <div className="mt-3 border-t border-brand-800 pt-3">
          <NavLink to="/trace" onClick={onNav} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-brand-100 hover:bg-brand-800/60"><ListTree size={15} />Traceability 200 CC</NavLink>
          <NavLink to="/guide" onClick={onNav} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-brand-100 hover:bg-brand-800/60"><HelpCircle size={15} />Hướng dẫn demo</NavLink>
        </div>
      </div>
    </nav>
  )
}

export function Layout({ children }: { children: ReactNode }) {
  useDB()
  const nav = useNavigate()
  const [mobile, setMobile] = useState(false)
  const [q, setQ] = useState('')
  const user = me()
  const unread = T('notifications').filter((n) => n.user_id === user.id && !n.read_at).length
  const critical = T('notifications').filter((n) => n.user_id === user.id && n.severity === 'critical' && !n.ack_at).length
  const personas = raw('users')
  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 lg:block"><Sidebar /></aside>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-900/50" onClick={() => setMobile(false)} />
          <div className="absolute inset-y-0 left-0 w-72"><Sidebar onNav={() => setMobile(false)} /></div>
          <button className="absolute right-3 top-3 rounded bg-white p-1" onClick={() => setMobile(false)} aria-label="Đóng menu"><X size={18} /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-ink-200 bg-white/95 backdrop-blur">
          <div className="flex items-center gap-2 px-4 py-2">
            <button className="rounded p-1.5 hover:bg-ink-100 lg:hidden" onClick={() => setMobile(true)} aria-label="Mở menu"><Menu size={20} /></button>
            <form className="relative hidden min-w-0 flex-1 sm:block sm:max-w-md" onSubmit={(e) => { e.preventDefault(); nav(`/search?q=${encodeURIComponent(q)}`) }}>
              <Search size={15} className="absolute left-2.5 top-2.5 text-ink-400" />
              <input className="input pl-8" placeholder="Tìm việc, dự án, SOP, quyết định…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm kiếm toàn cục" />
            </form>
            <div className="flex-1 sm:hidden" />
            <span className="hidden rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 md:inline">DEMO · dữ liệu giả lập</span>
            <Link to="/notifications" className="relative rounded p-1.5 hover:bg-ink-100" aria-label={`Thông báo, ${unread} chưa đọc`}>
              <Bell size={19} className={critical ? 'text-red-600' : ''} />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread}</span>}
            </Link>
            <button className="hidden rounded p-1.5 hover:bg-ink-100 sm:block" title="Khôi phục dữ liệu demo ban đầu" aria-label="Khôi phục dữ liệu demo" onClick={() => { if (confirm('Khôi phục toàn bộ dữ liệu demo về trạng thái ban đầu?')) { resetDemo(); toast('ok', 'Đã khôi phục dữ liệu demo.') } }}><RotateCcw size={17} /></button>
            <label className="flex items-center gap-2">
              <span className="hidden text-xs text-ink-500 md:inline">Vai trò demo</span>
              <select className="input max-w-[11rem] py-1 text-xs sm:max-w-[16rem]" value={getSessionUserId()} onChange={(e) => {
                const target = raw('users').find((x) => x.id === e.target.value)
                if (target?.status !== 'active') { toast('err', 'Tài khoản đã bị vô hiệu hoá — phiên bị thu hồi, không thể đăng nhập.', '401 SESSION_REVOKED'); return }
                setSessionUser(e.target.value); toast('info', `Đang xem với vai trò: ${target.display_name}`); nav('/')
              }} aria-label="Chọn vai trò demo">
                {personas.map((u) => <option key={u.id} value={u.id}>{u.display_name} — {u.title}{u.status !== 'active' ? ' (vô hiệu)' : ''}</option>)}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2 border-t border-ink-100 bg-ink-50 px-4 py-1 text-[11px] text-ink-500">
            <span className="truncate">{user.display_name} · {Array.from(rolesOf(user)).map((r) => ROLE_LABEL[r] ?? r).join(', ')} · {find('departments', user.department_id)?.name ?? find('organizations', user.org_id)?.name}</span>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 py-5 lg:px-6">{children}</main>
        <footer className="border-t border-ink-200 px-4 py-3 text-[11px] text-ink-400">MARIA Command Center · bản demo theo đặc tả V2.0 (18 phân hệ / 200 CC / 66 màn hình) · Dữ liệu giả lập lưu trong trình duyệt, không phải số liệu thật · AI ở chế độ mô phỏng.</footer>
      </div>
    </div>
  )
}
