import { Suspense, useEffect } from 'react';
import {
  LandingPage,
  MerchantRegisterPage,
  MerchantPricingPage,
  StorefrontPage,
  ShopCartPage,
  ShopTrackingPage,
  PaymentSandboxPage,
  OnlineOrdersPage,
  OnlineOrderPage,
  RestaurantPage,
  TableQRPage,
  DiningTablesPage,
  HelpPage,
  FaqPage,
  SystemPage,
  ProductsPage,
  ProductDetailsPage,
  ProductEditorPage,
  TaxonomyPage,
  ReturnsPage,
  POSWorkspace,
  POSTerminalPage,
  OnlineOrderPOS,
  HeldCartsPage,
  CheckoutPage,
  POSRegisterPage,
  SalesPage,
  SaleDetailsPage,
  SetupPage,
  SettingsPage,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  EmailVerificationPage,
  ResetPasswordPage,
  MFASettingsPage,
} from './route-pages';
import { OrganizationGate } from '../features/organization/OrganizationGate';
import { GoogleReturn } from '../features/auth/GoogleReturn';
import { PublicAccountPage } from '../features/auth/PublicAccountPage';
import { PageError, RouteLoading } from '../components/feedback/PageError';
import {
  createBrowserRouter,
  Navigate,
  ScrollRestoration,
  useLocation,
  useParams,
  type RouteObject,
} from 'react-router-dom';
import { HelpRouteLayout } from '../layouts/HelpRouteLayout';
import { RoleWorkspaceLayout } from '../layouts/RoleWorkspaceLayout';
import { StorefrontLayout } from '../layouts/StorefrontLayout';
import {
  ManagementHomePage,
  WorkspaceEntryPage,
  OrganizationWorkspaceProvider,
} from '../features/workspace/WorkspacePages';
import { managementRoles } from './access';
import { paths } from './routes';
import { RequireSession } from './ProtectedRoute';
import { shopDirectorySearch } from '../features/storefront/shop-directory-search';
import { tableQRRoute } from '../features/restaurant/table-qr-link';

function LegacyAreaRedirect() {
  const { search } = useLocation();
  return (
    <Navigate
      to={{
        pathname: paths.shop,
        search: shopDirectorySearch(new URLSearchParams(search)),
      }}
      replace
    />
  );
}

function CustomerOrderRedirect() {
  const { slug = '', orderId = '' } = useParams();
  const { search, hash } = useLocation();
  return (
    <Navigate
      to={`/shop/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}${search}${hash}`}
      replace
    />
  );
}

function PaymentSandboxRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={`${paths.paymentSettings}${search}${hash}`} replace />;
}

function ScrollToPublicSection({ id }: { id: string }) {
  const { hash } = useLocation();

  useEffect(() => {
    // The browser can process the fragment before the lazy page has mounted.
    if (hash === `#${id}`) document.getElementById(id)?.scrollIntoView();
  }, [hash, id]);

  return null;
}

const routes: RouteObject[] = [
  {
    path: '/',
    element: (
      <>
        <LandingPage />
        <ScrollToPublicSection id="for-merchants" />
        <ScrollToPublicSection id="landing-categories" />
      </>
    ),
  },
  {
    path: paths.merchants,
    element: (
      <>
        <MerchantRegisterPage />
        <ScrollToPublicSection id="guide" />
        <ScrollToPublicSection id="pricing" />
      </>
    ),
  },
  { path: paths.merchantPricing, element: <MerchantPricingPage /> },
  { path: paths.faq, element: <FaqPage /> },
  { path: tableQRRoute, element: <TableQRPage /> },
  { path: '/areas', element: <LegacyAreaRedirect /> },
  { path: '/areas/:areaId', element: <LegacyAreaRedirect /> },
  {
    element: (
      <>
        <StorefrontLayout />
        <ScrollRestoration />
      </>
    ),
    children: [
      {
        path: paths.shop,
        children: [
          { index: true, element: <StorefrontPage /> },
          { path: ':slug', element: <StorefrontPage /> },
          { path: ':slug/cart', element: <ShopCartPage /> },
          { path: ':slug/checkout', element: <ShopCartPage /> },
          { path: ':slug/orders/:orderId', element: <ShopTrackingPage /> },
          { path: ':slug/track/:orderId', element: <CustomerOrderRedirect /> },
        ],
      },
    ],
  },
  { path: '/sales/voids', element: <SystemPage /> },
  { path: '/sales/voids/*', element: <SystemPage /> },
  { path: '/sales/refunds', element: <SystemPage /> },
  { path: '/sales/refunds/*', element: <SystemPage /> },
  {
    element: <OrganizationWorkspaceProvider />,
    children: [
      { path: paths.setup, element: <SetupPage /> },
      {
        element: <HelpRouteLayout />,
        children: [
          {
            path: paths.help,
            element: (
              <>
                <HelpPage />
                <ScrollToPublicSection id="help-support" />
              </>
            ),
          },
        ],
      },
      {
        element: <RoleWorkspaceLayout />,
        children: [
          {
            element: <RequireSession />,
            children: [
              { path: paths.workspace, element: <WorkspaceEntryPage /> },
              {
                element: <OrganizationGate />,
                children: [
                  { path: paths.dashboard, element: <ManagementHomePage /> },
                ],
              },
              {
                element: <OrganizationGate permission="online_orders.read" />,
                children: [
                  {
                    path: paths.kitchen,
                    element: <RestaurantPage view="queue" />,
                  },
                  { path: paths.orders, element: <OnlineOrdersPage /> },
                  {
                    path: paths.pos,
                    element: <Navigate to={paths.orders} replace />,
                  },
                  {
                    path: '/orders/:orderId',
                    element: <OnlineOrderPage />,
                  },
                ],
              },
              {
                element: (
                  <OrganizationGate
                    permission="storefront.manage"
                    roles={managementRoles}
                  />
                ),
                children: [
                  {
                    path: paths.paymentSettings,
                    element: <PaymentSandboxPage />,
                  },
                  {
                    path: '/manage/settings/storefront/payments',
                    element: <PaymentSandboxRedirect />,
                  },
                ],
              },
              {
                element: <OrganizationGate permission="refunds.read" />,
                children: [
                  {
                    path: paths.refunds,
                    element: <ReturnsPage refunds />,
                  },
                  {
                    path: '/refunds/:code',
                    element: <ReturnsPage refunds />,
                  },
                ],
              },
              {
                element: <OrganizationGate permission="sales.read" />,
                children: [
                  { path: paths.sales, element: <SalesPage /> },
                  { path: '/sales/:id', element: <SaleDetailsPage /> },
                ],
              },
              {
                element: <OrganizationGate permission="receipts.read" />,
                children: [
                  { path: paths.receipts, element: <SalesPage receipts /> },
                ],
              },
              {
                element: <OrganizationGate permission="catalog.read" />,
                children: [
                  { path: paths.menu, element: <ProductsPage /> },
                  { path: '/menu/:id', element: <ProductDetailsPage /> },
                  {
                    path: paths.menuCategories,
                    element: (
                      <TaxonomyPage key="categories" kind="categories" />
                    ),
                  },
                  {
                    path: paths.menuUnits,
                    element: <Navigate to={paths.menu} replace />,
                  },
                  {
                    path: '/menu/published',
                    element: <Navigate to={paths.menu} replace />,
                  },
                ],
              },
              {
                element: <OrganizationGate permission="catalog.create" />,
                children: [
                  { path: '/menu/new', element: <ProductEditorPage /> },
                ],
              },
              {
                element: <OrganizationGate permission="catalog.update" />,
                children: [
                  {
                    path: '/menu/:id/edit',
                    element: <ProductEditorPage edit />,
                  },
                ],
              },
              {
                element: <OrganizationGate roles={managementRoles} />,
                children: [
                  { path: paths.settings, element: <SettingsPage /> },
                  { path: paths.diningTables, element: <DiningTablesPage /> },
                  {
                    path: paths.storefrontSettings,
                    element: <Navigate to={paths.settings} replace />,
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        element: <RequireSession />,
        children: [
          {
            element: <OrganizationGate permission="pos.access" />,
            children: [
              {
                element: <POSWorkspace />,
                children: [
                  { path: paths.posRecovery, element: <POSTerminalPage /> },
                  {
                    path: `${paths.posRecovery}/online-order/:orderId`,
                    element: <OnlineOrderPOS />,
                  },
                  { path: '/pos/held-carts', element: <HeldCartsPage /> },
                  { path: '/pos/checkout', element: <CheckoutPage /> },
                  {
                    path: '/pos/shifts',
                    element: <POSRegisterPage key="shifts" section="shifts" />,
                  },
                  {
                    path: '/pos/shifts/open',
                    element: <POSRegisterPage key="open" section="open" />,
                  },
                  {
                    path: '/pos/shifts/close',
                    element: <POSRegisterPage key="close" section="close" />,
                  },
                  {
                    path: '/pos/shifts/history',
                    element: (
                      <POSRegisterPage key="history" section="history" />
                    ),
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  { path: paths.login, element: <LoginPage /> },
  {
    element: <RequireSession />,
    children: [
      { path: paths.account, element: <PublicAccountPage /> },
      { path: paths.security, element: <MFASettingsPage /> },
    ],
  },
  { path: paths.register, element: <RegisterPage /> },
  { path: paths.verifyEmail, element: <EmailVerificationPage /> },
  { path: paths.forgotPassword, element: <ForgotPasswordPage /> },
  { path: paths.resetPassword, element: <ResetPasswordPage /> },
  { path: paths.forbidden, element: <SystemPage forbidden /> },
  { path: paths.notFound, element: <SystemPage /> },
  { path: '*', element: <SystemPage /> },
];

export const router = createBrowserRouter([
  {
    element: (
      <Suspense fallback={<RouteLoading />}>
        <GoogleReturn />
      </Suspense>
    ),
    errorElement: <PageError />,
    children: routes,
  },
]);
