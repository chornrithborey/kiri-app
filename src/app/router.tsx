import { createBrowserRouter, Navigate } from 'react-router'
import { LoginScreen } from '@/features/auth/LoginScreen'
import { CustomerScreen } from '@/features/customers/CustomerScreen'
import { CustomersLayout } from '@/features/customers/CustomersLayout'
import { DeliveriesLayout } from '@/features/deliveries/DeliveriesLayout'
import { PlanDeliveryScreen } from '@/features/deliveries/PlanDeliveryScreen'
import { TripDetailScreen } from '@/features/deliveries/TripDetailScreen'
import { ExpensesScreen } from '@/features/expenses/ExpensesScreen'
import { HomeScreen } from '@/features/home/HomeScreen'
import { InvoiceDetailScreen } from '@/features/invoices/InvoiceDetailScreen'
import { InvoicePrintScreen } from '@/features/invoices/InvoicePrintScreen'
import { InvoicesLayout } from '@/features/invoices/InvoicesLayout'
import { NewInvoiceScreen } from '@/features/invoices/NewInvoiceScreen'
import { ProductScreen } from '@/features/products/ProductScreen'
import { ProductsLayout } from '@/features/products/ProductsLayout'
import { PurchaseOrderDetailScreen } from '@/features/purchasing/PurchaseOrderDetailScreen'
import { PurchaseOrderFormScreen } from '@/features/purchasing/PurchaseOrderFormScreen'
import { PurchasingLayout } from '@/features/purchasing/PurchasingLayout'
import { ReceiveGoodsScreen } from '@/features/purchasing/ReceiveGoodsScreen'
import { ReportsScreen } from '@/features/reports/ReportsScreen'
import { SettingsScreen } from '@/features/settings/SettingsScreen'
import { TrucksScreen } from '@/features/settings/TrucksScreen'
import { UsersScreen } from '@/features/settings/UsersScreen'
import { AppShell } from './AppShell'
import { PickerPlayground } from './PickerPlayground'

// Same routes for phone and desktop; only the shell differs (docs/architecture.md §3.1).
export const router = createBrowserRouter([
  { path: '/login', element: <LoginScreen /> },
  {
    path: '/',
    element: <AppShell />,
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
      { path: 'settings/trucks', element: <TrucksScreen /> },
      { path: 'settings/users', element: <UsersScreen /> },
      { path: 'invoices/new', element: <NewInvoiceScreen /> },
      { path: 'invoices/:id/print', element: <InvoicePrintScreen /> },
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
      { path: 'expenses', element: <ExpensesScreen /> },
      { path: 'reports', element: <ReportsScreen /> },
      { path: 'purchasing/new', element: <PurchaseOrderFormScreen /> },
      { path: 'purchasing/:id/edit', element: <PurchaseOrderFormScreen /> },
      { path: 'purchasing/:id/receive', element: <ReceiveGoodsScreen /> },
      {
        path: 'purchasing',
        element: <PurchasingLayout />,
        children: [{ path: ':id', element: <PurchaseOrderDetailScreen /> }],
      },
      { path: 'trips', element: <Navigate to="/deliveries" replace /> },
      ...(import.meta.env.DEV ? [{ path: 'dev/pickers', element: <PickerPlayground /> }] : []),
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
