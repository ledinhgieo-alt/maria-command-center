import type React from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Toasts } from './components/ui'
import { useDB } from './lib/db'
import { me, rolesOf } from './lib/rbac'
import * as D from './pages/Dashboard'
import * as S from './pages/Strategy'
import * as O from './pages/Okrs'
import * as TK from './pages/Tasks'
import * as PJ from './pages/Projects'
import * as DP from './pages/Departments'
import * as PL from './pages/Planning'
import * as MT from './pages/Meetings'
import * as RP from './pages/Reports'
import * as AP from './pages/Approvals'
import * as RK from './pages/Risks'
import * as IC from './pages/Incidents'
import * as FN from './pages/Finance'
import * as PF from './pages/Performance'
import * as KN from './pages/Knowledge'
import * as AI from './pages/Ai'
import * as NT from './pages/Notifications'
import * as AD from './pages/Admin'
import * as MS from './pages/Misc'

function Home() {
  useDB()
  const r = rolesOf(me())
  if (r.has('CEO')) return <Navigate to="/dashboard/ceo" replace />
  if (r.has('COO')) return <Navigate to="/dashboard/coo" replace />
  if (r.has('IT_ADMIN')) return <Navigate to="/admin/operations" replace />
  return <Navigate to="/tasks/my" replace />
}

const routes: [string, React.ReactElement][] = [
  ['/', <Home />], ['/login', <MS.Login />], ['/guide', <MS.Guide />], ['/search', <MS.GlobalSearch />], ['/trace', <MS.Traceability />],
  ['/dashboard/ceo', <D.CeoDashboard />], ['/dashboard/coo', <D.CooDashboard />], ['/dashboard/departments/:id', <D.DeptDashboard />], ['/dashboard/commercial', <D.CommercialDashboard />], ['/dashboard/settings', <D.DashboardSettings />],
  ['/strategy/map', <S.StrategyMap />], ['/strategy/goals', <S.StrategyGoals />], ['/strategy/reviews', <S.StrategyReviews />],
  ['/okrs/tree', <O.OkrTree />], ['/okrs/objectives/:id', <O.ObjectiveDetail />], ['/okrs/new', <O.OkrNew />], ['/okrs/review', <O.OkrReview />],
  ['/tasks/my', <TK.MyTasks />], ['/tasks/board', <TK.TaskBoard />], ['/tasks/new', <TK.TaskNew />], ['/tasks/calendar', <TK.TaskCalendar />], ['/tasks/:id', <TK.TaskDetail />],
  ['/projects', <PJ.ProjectList />], ['/projects/:id', <PJ.ProjectDetail />], ['/projects/:id/gantt', <PJ.ProjectGantt />], ['/projects/:id/review', <PJ.ProjectReview />],
  ['/departments', <DP.DepartmentList />], ['/departments/:id', <DP.DepartmentWorkspace />], ['/departments/:id/review', <DP.DepartmentReview />],
  ['/planning', <PL.PlanningCalendar />], ['/planning/requests', <PL.CoordinationRequests />], ['/planning/:id', <PL.PlanDetail />],
  ['/meetings', <MT.MeetingList />], ['/meetings/decisions', <MT.DecisionRegister />], ['/meetings/:id', <MT.MeetingWorkspace />],
  ['/reports', <RP.ReportLibrary />], ['/reports/templates', <RP.ReportTemplates />], ['/reports/:id', <RP.ReportDetail />],
  ['/approvals/inbox', <AP.ApprovalInbox />], ['/approvals/new', <AP.ApprovalNew />], ['/approvals/policies', <AP.ApprovalPolicies />], ['/approvals/:id', <AP.ApprovalDetail />],
  ['/risks/alerts', <RK.AlertCenter />], ['/risks/register', <RK.RiskRegister />], ['/risks/rules', <RK.AlertRules />], ['/risks/alerts/:id', <RK.AlertDetail />],
  ['/incidents', <IC.IncidentList />], ['/incidents/improvements', <IC.Improvements />], ['/incidents/:id', <IC.IncidentDetail />],
  ['/finance', <FN.FinanceOverview />], ['/finance/cash', <FN.FinanceCash />], ['/finance/budgets', <FN.FinanceBudgets />], ['/finance/profitability', <FN.FinanceProfitability />],
  ['/performance', <PF.PerformanceList />], ['/performance/reviews', <PF.PerformanceReviews />], ['/performance/:id', <PF.PerformanceProfile />],
  ['/knowledge', <KN.KnowledgeLibrary />], ['/knowledge/editor', <KN.DocumentEditor />], ['/knowledge/ask', <KN.KnowledgeAsk />], ['/knowledge/:id', <KN.DocumentView />],
  ['/ai', <AI.AiChief />], ['/ai/briefing', <AI.AiBriefing />], ['/ai/drafts', <AI.AiDrafts />], ['/ai/scenarios', <AI.AiScenarios />],
  ['/notifications', <NT.NotificationInbox />], ['/notifications/settings', <NT.NotificationSettings />],
  ['/admin/users', <AD.AdminUsers />], ['/admin/config', <AD.AdminConfig />], ['/admin/integrations', <AD.AdminIntegrations />], ['/admin/operations', <AD.AdminOperations />], ['/admin/ai', <AD.AdminAi />],
  ['*', <MS.NotFound />],
]

export default function App() {
  const loc = useLocation()
  return (
    <Layout>
      <MS.ErrorBoundary resetKey={loc.pathname}>
        <Routes>{routes.map(([p, el]) => <Route key={p} path={p} element={el} />)}</Routes>
      </MS.ErrorBoundary>
      <Toasts />
    </Layout>
  )
}
