import { createBrowserRouter, Navigate } from 'react-router'
import { LoginScreen } from '@/features/auth/LoginScreen'
import { CustomerScreen } from '@/features/customers/CustomerScreen'
import { CustomersLayout } from '@/features/customers/CustomersLayout'
import { DeliveriesLayout } from '@/features/deliveries/DeliveriesLayout'
import { PlanDeliveryScreen } from '@/features/deliveries/PlanDeliveryScreen'
import { TripDetailScreen } from '@/features/deliveries/TripDetailScreen'
import { HomeScreen } from '@/features/home/HomeScreen'
import { InvoiceDetailScreen } from '@/features/invoices/InvoiceDetailScreen'
import { InvoicesLayout } from '@/features/invoices/InvoicesLayout'
import { NewInvoiceScreen } from '@/features/invoices/NewInvoiceScreen'
import { ProductScreen } from '@/features/products/ProductScreen'
import { ProductsLayout } from '@/features/products/ProductsLayout'
import { SettingsScreen } from '@/features/settings/SettingsScreen'
import { SyncScreen } from '@/features/settings/SyncScreen'
import { AppShell, RouteLoading } from './AppShell'
import { PickerPlayground } from './PickerPlayground'

// Field screens (home, invoices, deliveries, stock, customers) ship in the first download.
// Office screens load when first opened, which keeps the start fast on slow phones; the
// service worker precaches every chunk, so they open offline too.
const purchasing = () => import('@/features/purchasing')
const settingsExtras = () => import('@/features/settings/extras')

// Same routes for phone and desktop; only the shell differs (docs/architecture.md §3.1).
export const router = createBrowserRouter([
  { path: '/login', element: <LoginScreen /> },
  {
    path: '/',
    element: <AppShell />,
    hydrateFallbackElement: <RouteLoading />,
    children: [
      { index: true, element: <HomeScreen /> },
      {
        path: 'stock',
        element: <ProductsLayout />,
        children: [
          { path: 'new', element: <ProductScreen /> },
          { path: ':id', element: <ProductScreen /> },
        ],
      },
      {
        path: 'customers',
        element: <CustomersLayout />,
        children: [
          { path: 'new', element: <CustomerScreen /> },
          { path: ':id', element: <CustomerScreen /> },
        ],
      },
      { path: 'settings', element: <SettingsScreen /> },
      // Eager, not lazy: it must open offline, which is when it is needed.
      { path: 'settings/sync', element: <SyncScreen /> },
      { path: 'settings/trucks', lazy: async () => ({ Component: (await settingsExtras()).TrucksScreen }) },
      { path: 'settings/users', lazy: async () => ({ Component: (await settingsExtras()).UsersScreen }) },
      { path: 'settings/activity', lazy: async () => ({ Component: (await settingsExtras()).AuditLogScreen }) },
      { path: 'settings/import', lazy: async () => ({ Component: (await settingsExtras()).ImportScreen }) },
      { path: 'invoices/new', element: <NewInvoiceScreen /> },
      {
        path: 'invoices/:id/print',
        lazy: async () => ({ Component: (await import('@/features/invoices/InvoicePrintScreen')).InvoicePrintScreen }),
      },
      {
        path: 'invoices',
        element: <InvoicesLayout />,
        children: [{ path: ':id', element: <InvoiceDetailScreen /> }],
      },
      { path: 'deliveries/new', element: <PlanDeliveryScreen /> },
      {
        path: 'deliveries',
        element: <DeliveriesLayout />,
        children: [{ path: ':id', element: <TripDetailScreen /> }],
      },
      {
        path: 'expenses',
        lazy: async () => ({ Component: (await import('@/features/expenses/ExpensesScreen')).ExpensesScreen }),
      },
      {
        path: 'reports',
        lazy: async () => ({ Component: (await import('@/features/reports/ReportsScreen')).ReportsScreen }),
      },
      { path: 'purchasing/new', lazy: async () => ({ Component: (await purchasing()).PurchaseOrderFormScreen }) },
      { path: 'purchasing/:id/edit', lazy: async () => ({ Component: (await purchasing()).PurchaseOrderFormScreen }) },
      { path: 'purchasing/:id/receive', lazy: async () => ({ Component: (await purchasing()).ReceiveGoodsScreen }) },
      {
        path: 'purchasing',
        lazy: async () => ({ Component: (await purchasing()).PurchasingLayout }),
        children: [
          { path: ':id', lazy: async () => ({ Component: (await purchasing()).PurchaseOrderDetailScreen }) },
        ],
      },
      { path: 'trips', element: <Navigate to="/deliveries" replace /> },
      ...(import.meta.env.DEV ? [{ path: 'dev/pickers', element: <PickerPlayground /> }] : []),
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
