import { lazy } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { RequireRole, RootRedirect } from '@/auth/guards';
import { AppShell } from '@/components/layout/AppShell';
import ForbiddenPage from '@/pages/ForbiddenPage';
import NotFoundPage from '@/pages/NotFoundPage';
import RouteErrorPage from '@/pages/RouteErrorPage';

// Pages are code-split per route; AppShell renders them inside <Suspense>.
const CustomerDashboardPage = lazy(() => import('@/pages/customer/DashboardPage'));
const SendMoneyPage = lazy(() => import('@/pages/customer/SendMoneyPage'));
const PaymentsPage = lazy(() => import('@/pages/customer/PaymentsPage'));
const CustomerPaymentDetailPage = lazy(() => import('@/pages/customer/PaymentDetailPage'));

const LiveMonitorPage = lazy(() => import('@/pages/analyst/LiveMonitorPage'));
const CasesPage = lazy(() => import('@/pages/analyst/CasesPage'));
const CaseDetailPage = lazy(() => import('@/pages/analyst/CaseDetailPage'));
const AccountsPage = lazy(() => import('@/pages/analyst/AccountsPage'));
const AccountDetailPage = lazy(() => import('@/pages/analyst/AccountDetailPage'));
const AnalystPaymentDetailPage = lazy(() => import('@/pages/analyst/PaymentDetailPage'));

const SystemHealthPage = lazy(() => import('@/pages/admin/SystemHealthPage'));
const DltPage = lazy(() => import('@/pages/admin/DltPage'));
const FraudRulesPage = lazy(() => import('@/pages/admin/FraudRulesPage'));
const ModelInsightsPage = lazy(() => import('@/pages/admin/ModelInsightsPage'));
const ScoringPlaygroundPage = lazy(() => import('@/pages/admin/ScoringPlaygroundPage'));

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <RootRedirect /> },
      {
        element: <RequireRole anyOf={['CUSTOMER']} />,
        children: [
          { path: 'app', element: <CustomerDashboardPage /> },
          { path: 'app/send', element: <SendMoneyPage /> },
          { path: 'app/payments', element: <PaymentsPage /> },
          { path: 'app/payments/:paymentId', element: <CustomerPaymentDetailPage /> },
        ],
      },
      {
        // Admins hold ANALYST too (contracts section 4), but accept ADMIN alone as well.
        element: <RequireRole anyOf={['ANALYST', 'ADMIN']} />,
        children: [
          { path: 'analyst', element: <RootRedirect /> },
          { path: 'analyst/live', element: <LiveMonitorPage /> },
          { path: 'analyst/cases', element: <CasesPage /> },
          { path: 'analyst/cases/:caseId', element: <CaseDetailPage /> },
          { path: 'analyst/accounts', element: <AccountsPage /> },
          { path: 'analyst/accounts/:accountId', element: <AccountDetailPage /> },
          { path: 'analyst/payments/:paymentId', element: <AnalystPaymentDetailPage /> },
        ],
      },
      {
        element: <RequireRole anyOf={['ADMIN']} />,
        children: [
          { path: 'admin', element: <RootRedirect /> },
          { path: 'admin/system', element: <SystemHealthPage /> },
          { path: 'admin/dlt', element: <DltPage /> },
          { path: 'admin/rules', element: <FraudRulesPage /> },
          { path: 'admin/model', element: <ModelInsightsPage /> },
          { path: 'admin/playground', element: <ScoringPlaygroundPage /> },
        ],
      },
      { path: 'forbidden', element: <ForbiddenPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

/**
 * Created after Keycloak has finished the login redirect (and removed the `#code=…` fragment from
 * the URL), so the router starts from the clean location.
 */
export function createAppRouter() {
  return createBrowserRouter(routes);
}

export type AppRouter = ReturnType<typeof createAppRouter>;
