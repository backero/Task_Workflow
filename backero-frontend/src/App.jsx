import React, { useEffect, useState, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import { useAuthStore } from './store/useAuthStore';
import { useSocketStore } from './store/useSocketStore';
import Layout from './components/layout/Layout';
import ProtectedRoute from './components/common/ProtectedRoute';
import PermissionRoute from './components/common/PermissionRoute';
import DevAutoLogin from './components/common/DevAutoLogin';
import PrivacyPolicy from './pages/legal/PrivacyPolicy';
import LoadingScreen from './components/common/LoadingScreen';
import { workflowTheme } from './theme/workflowTheme';

// Auth pages
import Login from './pages/auth/Login';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import Onboarding from './pages/auth/Onboarding';
import AuthCallback from './pages/auth/AuthCallback';

// Attendance Tracker pages
import AttEmployees from './pages/attendance/Employees';
import AttendanceBoard from './pages/attendance/AttendanceBoard';
import AttDevices from './pages/attendance/Devices';
import AttLocation from './pages/attendance/Location';
import AttPayroll from './pages/attendance/Payroll';
import MyAttendance from './pages/attendance/MyAttendance';
import MyPayroll from './pages/attendance/MyPayroll';
import LeaveManagement from './pages/attendance/LeaveManagement';
import MyLeave from './pages/attendance/MyLeave';
import CheckInPage from './pages/attendance/CheckInPage';
import AttendancePolicy from './pages/attendance/AttendancePolicy';
import AdvanceManagement from './pages/attendance/AdvanceManagement';
import MyAdvances from './pages/attendance/MyAdvances';
import Settlements from './pages/attendance/Settlements';
import RemainderPage from './pages/crm/RemainderPage';

// Dashboard pages
import FounderDashboard from './pages/dashboard/FounderDashboard';
import ManagerDashboard from './pages/dashboard/ManagerDashboard';
import EmployeeDashboard from './pages/dashboard/EmployeeDashboard';

// Task pages
import KanbanView from './pages/tasks/KanbanView';
import MyTasks from './pages/tasks/MyTasks';
import TeamTasks from './pages/tasks/TeamTasks';
import ApprovalQueue from './pages/tasks/ApprovalQueue';
import TaskAnalytics from './pages/tasks/TaskAnalytics';
import CalendarView from './pages/tasks/CalendarView';

// CRM pages
import LeadDetails from './pages/crm/LeadDetails';
import TechnicalQueries from './pages/crm/TechnicalQueries';
import WhatsAppChats from './pages/crm/WhatsAppChats';
import CallIntelligence from './pages/crm/CallIntelligence';
import SampleProduction from './pages/crm/SampleProduction';

// Inventory pages
import Products from './pages/inventory/Products';
import StockMovements from './pages/inventory/StockMovements';
import InventoryAlerts from './pages/inventory/InventoryAlerts';
import RawMaterials from './pages/inventory/RawMaterialsHTML';
import ProductCatalog from './pages/inventory/ProductCatalogHTML';

// Finance pages
import Ledger from './pages/finance/Ledger';
import Invoices from './pages/finance/Invoices';
import FinanceReports from './pages/finance/FinanceReports';

// Department pages
import MarketingDept from './pages/departments/Marketing';
import SocialApprovals from './pages/marketing/SocialApprovals';
import SocialAutomation from './pages/marketing/SocialAutomation';
const MarketplaceDept = lazy(() => import('./pages/departments/Marketplace'));
import SalesDept from './pages/departments/Sales';
import RnDDept from './pages/departments/RnD';
import OperationsDept from './pages/departments/Operations';
import HRDept from './pages/departments/HR';

// Management
import EmployeeMonitoring from './pages/management/EmployeeMonitoring';
import TeamManagement from './pages/management/TeamManagement';
import EmployeeDetails from './pages/management/EmployeeDetails';
import DepartmentAnalytics from './pages/management/DepartmentAnalytics';
import TeamRewards from './pages/management/TeamRewards';
import AutomationHealth from './pages/management/AutomationHealth';

// Production
import RecordUsage from './pages/production/RecordUsage';
import RecordUsageForm from './pages/production/RecordUsageForm';
import RDPriceCalculator from './pages/production/RDPriceCalculator';
import KitchenSchedule from './pages/production/KitchenSchedule';

// Settings
import Settings from './pages/settings/Settings';

// Documents
import DocumentWalletPage from './pages/documents/DocumentWalletPage';

// Workflow
import WorkflowView from './pages/workflow/WorkflowView';
import WorkflowLanding from './pages/workflow/WorkflowLanding';
import DeptWorkflow from './pages/workflow/DeptWorkflow';
import OperationsAgent from './pages/operations/OperationsAgent';
import WhatsAppOperationsCopilot from './pages/operations/WhatsAppOperationsCopilot';

// Marketplace Dashboard pages
const UnifiedDashboard = lazy(() => import('./pages/UnifiedDashboard'));
const FlipkartSellerHub = lazy(() => import('./pages/FlipkartSellerHub'));
const MeeshoSellerHub = lazy(() => import('./pages/MeeshoSellerHub'));
const SnapdealSellerHub = lazy(() => import('./pages/SnapdealSellerHub'));
const Alerts = lazy(() => import('./pages/Alerts'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Trends = lazy(() => import('./pages/Trends'));
const AccountReturns = lazy(() => import('./pages/AccountReturns'));
const MarketplaceActionCenter = lazy(() => import('./pages/MarketplaceActionCenter'));
const WeeklyMarketplaceReview = lazy(() => import('./pages/WeeklyMarketplaceReview'));

// Meesho/Snapdeal/Flipkart per-platform pages reuse the Marketplace Hub components
// (UnifiedDashboard/Alerts/Analytics/Trends/AccountReturns) scoped via the URL's first
// path segment (see hooks/platformScope.ts) — the old platforms/{meesho,snapdeal,flipkart}/*
// page components called standalone Flask/FastAPI apps this project retired long ago and
// always 404'd; removed rather than left as dead imports.

// Platform pages - Myntra
import MyntraAnalytics from './platforms/myntra/Analytics';
import MyntraInsights from './platforms/myntra/Insights';
import MyintraTrendAnalytics from './platforms/myntra/TrendAnalytics';
import MyntraAlerts from './platforms/myntra/Alerts';
import MyntraOverview from './platforms/myntra/Overview';

// Platform pages - JioMart
import JioMartAnalytics from './platforms/jiomart/Analytics';
import JioMartInsights from './platforms/jiomart/Insights';
import JioMartTrendAnalytics from './platforms/jiomart/TrendAnalytics';
import JioMartAlerts from './platforms/jiomart/Alerts';
import JioMartOverview from './platforms/jiomart/Overview';

// Platform pages - Amazon
const AmazonSellerHub = lazy(() => import('./pages/AmazonSellerHub'));

const SmartDashboard = () => {
  const { user } = useAuthStore();
  const role = user?.role;
  if (['founder', 'chairman', 'super_admin', 'admin'].includes(role)) return <FounderDashboard />;
  if (['manager', 'team_lead'].includes(role)) return <ManagerDashboard />;
  return <EmployeeDashboard />;
};

const LazyPage = ({ Component }) => (
  <Suspense fallback={<div className="min-h-[240px] grid place-items-center text-sm text-gray-500">Loading page…</div>}>
    <Component />
  </Suspense>
);

export default function App() {
  const { user, token } = useAuthStore();
  const { connect, disconnect } = useSocketStore();

  const [showSplash, setShowSplash] = useState(() => !sessionStorage.getItem('backero-booted'));
  const [splashFading, setSplashFading] = useState(false);

  useEffect(() => {
    if (!showSplash) return;
    sessionStorage.setItem('backero-booted', '1');
    const fadeTimer = setTimeout(() => setSplashFading(true), 900);
    const removeTimer = setTimeout(() => setShowSplash(false), 1400);
    return () => { clearTimeout(fadeTimer); clearTimeout(removeTimer); };
  }, [showSplash]);

  useEffect(() => {
    console.log('[Socket] auth effect:', { hasToken: !!token, hasUser: !!user });
    if (token && user) {
      connect(token);
    } else {
      disconnect();
    }
    return () => disconnect();
  }, [token]);

  if (showSplash) {
    return <LoadingScreen fadingOut={splashFading} />;
  }

  return (
    <ConfigProvider theme={workflowTheme}>
    <BrowserRouter>
      {/* {import.meta.env.DEV && <DevAutoLogin />} */}
      <Routes>
        {/* Public routes */}
        <Route path="/login" element={!user ? <Login /> : <Navigate to="/" replace />} />
        <Route path="/forgot-password" element={!user ? <ForgotPassword /> : <Navigate to="/" replace />} />
        <Route path="/reset-password" element={!user ? <ResetPassword /> : <Navigate to="/" replace />} />
        <Route path="/register" element={<Navigate to="/login" replace />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/privacy-policy" element={<PrivacyPolicy />} />

        {/* Protected routes */}
        <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
          <Route path="/" element={<SmartDashboard />} />
          <Route path="/dashboard/founder" element={<FounderDashboard />} />
          <Route path="/dashboard/manager" element={<ManagerDashboard />} />
          <Route path="/dashboard/employee" element={<EmployeeDashboard />} />
          <Route path="/onboarding" element={<Onboarding />} />

          {/* Tasks */}
          <Route path="/tasks/my" element={<MyTasks />} />
          <Route path="/tasks/kanban" element={<KanbanView />} />
          <Route path="/tasks/team" element={<PermissionRoute module="tasks.team"><TeamTasks /></PermissionRoute>} />
          <Route path="/tasks/approvals" element={<PermissionRoute module="tasks.approvals"><ApprovalQueue /></PermissionRoute>} />
          <Route path="/tasks/calendar" element={<PermissionRoute module="tasks.calendar"><CalendarView /></PermissionRoute>} />
          <Route path="/tasks/analytics" element={<PermissionRoute module="tasks.analytics"><TaskAnalytics /></PermissionRoute>} />

          {/* CRM */}
          <Route path="/crm/leads/:id" element={<PermissionRoute module="crm"><LeadDetails /></PermissionRoute>} />
          <Route path="/crm/queries" element={<TechnicalQueries />} />
          <Route path="/crm/whatsapp-chats" element={<WhatsAppChats />} />
          <Route path="/crm/call-intelligence" element={<CallIntelligence />} />
          <Route path="/samples" element={<PermissionRoute module={['crm', 'inventory']}><SampleProduction /></PermissionRoute>} />

          {/* Inventory */}
          <Route path="/inventory/products" element={<PermissionRoute module="inventory"><Products /></PermissionRoute>} />
          <Route path="/inventory/rawmaterials" element={<PermissionRoute module="inventory"><RawMaterials /></PermissionRoute>} />
          <Route path="/inventory/catalog" element={<PermissionRoute module="inventory"><ProductCatalog /></PermissionRoute>} />
          <Route path="/inventory/movements" element={<PermissionRoute module="inventory"><StockMovements /></PermissionRoute>} />
          <Route path="/inventory/alerts" element={<PermissionRoute module="inventory"><InventoryAlerts /></PermissionRoute>} />

          {/* Production */}
          <Route path="/production/usage" element={<RecordUsage />} />
          <Route path="/production/usage/:id" element={<RecordUsageForm />} />
          <Route path="/production/batch-tracker" element={<Navigate to="/samples" replace />} />
          <Route path="/production/rd-price-calculator" element={<RDPriceCalculator />} />
          <Route path="/production/kitchen" element={<KitchenSchedule />} />

          {/* Finance */}
          <Route path="/finance/ledger" element={<PermissionRoute module="finance"><Ledger /></PermissionRoute>} />
          <Route path="/finance/invoices" element={<PermissionRoute module="finance"><Invoices /></PermissionRoute>} />
          <Route path="/finance/reports" element={<PermissionRoute module="finance"><FinanceReports /></PermissionRoute>} />

          {/* Departments */}
          <Route path="/departments/marketing" element={<PermissionRoute module="dept.marketing"><MarketingDept /></PermissionRoute>} />
          <Route path="/marketing/social-approvals" element={<PermissionRoute module="dept.marketing"><SocialApprovals /></PermissionRoute>} />
          <Route path="/marketing/automation" element={<PermissionRoute module="dept.marketing"><SocialAutomation /></PermissionRoute>} />
          <Route path="/departments/marketplace" element={<PermissionRoute module="dept.marketplace"><LazyPage Component={MarketplaceDept} /></PermissionRoute>} />
          <Route path="/departments/sales" element={<PermissionRoute module="dept.sales"><SalesDept /></PermissionRoute>} />
          <Route path="/departments/rnd" element={<PermissionRoute module="dept.rnd"><RnDDept /></PermissionRoute>} />
          <Route path="/departments/operations" element={<PermissionRoute module="dept.operations"><OperationsDept /></PermissionRoute>} />
          <Route path="/departments/hr" element={<PermissionRoute module="dept.hr"><HRDept /></PermissionRoute>} />

          {/* Management */}
          <Route path="/management/employees" element={<PermissionRoute module="management"><EmployeeMonitoring /></PermissionRoute>} />
          <Route path="/management/team" element={<PermissionRoute module="management"><TeamManagement /></PermissionRoute>} />
          <Route path="/management/employee-details" element={<PermissionRoute module="management"><EmployeeDetails /></PermissionRoute>} />
          <Route path="/management/departments" element={<PermissionRoute module="management"><DepartmentAnalytics /></PermissionRoute>} />
          <Route path="/management/team-rewards" element={<PermissionRoute module="management"><TeamRewards /></PermissionRoute>} />
          <Route path="/management/automation-health" element={<PermissionRoute requiredRole="admin"><AutomationHealth /></PermissionRoute>} />

          {/* Workflow */}
          <Route path="/workflow" element={<WorkflowLanding />} />
          <Route path="/workflow/:taskId" element={<WorkflowView />} />
          <Route path="/dept-workflow" element={<DeptWorkflow />} />
          <Route path="/operations-agent" element={<OperationsAgent />} />
          <Route path="/operations-agent/whatsapp" element={<WhatsAppOperationsCopilot />} />

          {/* Settings */}
          <Route path="/settings" element={<Settings />} />

          {/* Documents */}
          <Route path="/documents" element={<PermissionRoute module="finance"><DocumentWalletPage /></PermissionRoute>} />

          {/* Attendance Tracker */}
          <Route path="/attendance/employees" element={<PermissionRoute permission={['employee:read', 'employee:manage']}><AttEmployees /></PermissionRoute>} />
          <Route path="/attendance/today" element={<PermissionRoute permission="attendance:read"><AttendanceBoard /></PermissionRoute>} />
          <Route path="/attendance/devices" element={<PermissionRoute permission={['device:read', 'device:manage']}><AttDevices /></PermissionRoute>} />
          <Route path="/attendance/location" element={<PermissionRoute permission={['location:view_live', 'location:view_history']}><AttLocation /></PermissionRoute>} />
          <Route path="/attendance/payroll" element={<PermissionRoute permission={['payroll:read', 'payroll:manage_config']}><AttPayroll /></PermissionRoute>} />
          <Route path="/attendance/leave" element={<PermissionRoute permission={['leave:read', 'leave:manage', 'leave:approve']}><LeaveManagement /></PermissionRoute>} />
          <Route path="/attendance/policy" element={<PermissionRoute permission="rules:configure"><AttendancePolicy /></PermissionRoute>} />
          <Route path="/attendance/advances" element={<PermissionRoute permission={['payroll:read', 'payroll:manage_config']}><AdvanceManagement /></PermissionRoute>} />
          <Route path="/attendance/settlements" element={<PermissionRoute permission={['payroll:read', 'payroll:manage_config']}><Settlements /></PermissionRoute>} />
          <Route path="/my-attendance" element={<MyAttendance />} />
          <Route path="/my-payroll" element={<MyPayroll />} />
          <Route path="/my-leave" element={<MyLeave />} />
          <Route path="/my-advances" element={<MyAdvances />} />
          <Route path="/remainder" element={<PermissionRoute requiredRole="admin"><RemainderPage /></PermissionRoute>} />
          <Route path="/check-in" element={<CheckInPage />} />

          {/* Marketplace Dashboard Hub */}
          <Route path="/marketplace/unified" element={<LazyPage Component={UnifiedDashboard} />} />
          <Route path="/marketplace/alerts" element={<LazyPage Component={Alerts} />} />
          <Route path="/marketplace/analytics" element={<LazyPage Component={Analytics} />} />
          <Route path="/marketplace/trends" element={<LazyPage Component={Trends} />} />
          <Route path="/marketplace/account-returns" element={<LazyPage Component={AccountReturns} />} />
          <Route path="/marketplace/action-center" element={<LazyPage Component={MarketplaceActionCenter} />} />
          <Route path="/marketplace/weekly-review" element={<LazyPage Component={WeeklyMarketplaceReview} />} />

          {/* Meesho — scoped views of the same Marketplace Hub pages (platformFromPath) */}
          <Route path="/meesho/overview" element={<LazyPage Component={MeeshoSellerHub} />} />
          <Route path="/meesho/account-returns" element={<LazyPage Component={AccountReturns} />} />
          <Route path="/meesho/analytics" element={<LazyPage Component={Analytics} />} />
          <Route path="/meesho/trends" element={<LazyPage Component={Trends} />} />
          <Route path="/meesho/alerts" element={<LazyPage Component={Alerts} />} />

          {/* Snapdeal */}
          <Route path="/snapdeal/overview" element={<LazyPage Component={SnapdealSellerHub} />} />
          <Route path="/snapdeal/account-returns" element={<LazyPage Component={AccountReturns} />} />
          <Route path="/snapdeal/analytics" element={<LazyPage Component={Analytics} />} />
          <Route path="/snapdeal/trends" element={<LazyPage Component={Trends} />} />
          <Route path="/snapdeal/alerts" element={<LazyPage Component={Alerts} />} />

          {/* Flipkart */}
          <Route path="/flipkart/overview" element={<LazyPage Component={FlipkartSellerHub} />} />
          <Route path="/flipkart/account-returns" element={<LazyPage Component={AccountReturns} />} />
          <Route path="/flipkart/analytics" element={<LazyPage Component={Analytics} />} />
          <Route path="/flipkart/trends" element={<LazyPage Component={Trends} />} />
          <Route path="/flipkart/alerts" element={<LazyPage Component={Alerts} />} />

          {/* Myntra */}
          <Route path="/myntra/overview" element={<MyntraOverview />} />
          <Route path="/myntra/analytics" element={<MyntraAnalytics />} />
          <Route path="/myntra/insights" element={<MyntraInsights />} />
          <Route path="/myntra/trends" element={<MyintraTrendAnalytics />} />
          <Route path="/myntra/alerts" element={<MyntraAlerts />} />

          {/* JioMart */}
          <Route path="/jiomart/overview" element={<JioMartOverview />} />
          <Route path="/jiomart/analytics" element={<JioMartAnalytics />} />
          <Route path="/jiomart/insights" element={<JioMartInsights />} />
          <Route path="/jiomart/trends" element={<JioMartTrendAnalytics />} />
          <Route path="/jiomart/alerts" element={<JioMartAlerts />} />

          {/* Amazon */}
          <Route path="/amazon/overview" element={<LazyPage Component={AmazonSellerHub} />} />
        </Route>

        {/* workflow-v2 retired and removed: its Tasks-board/my-tasks/approvals
            pages were built against the (now-abandoned) FastAPI backend and
            duplicated functionality that /tasks/kanban, /tasks/my, and
            /tasks/approvals already have — in Ant Design, already wired to
            this real Node backend, with strictly more features (timers,
            daily updates, dependency-aware completion, etc). */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
    </ConfigProvider>
  );
}
