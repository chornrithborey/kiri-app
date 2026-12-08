import { createContext, useContext } from 'react'
import type { AppRole } from '@/lib/db/schema'

export interface Profile {
  id: string
  full_name: string
  role: AppRole
  can_see_costs: boolean
  active: boolean
}

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn' | 'inactive'

export interface AuthContextValue {
  status: AuthStatus
  profile: Profile | null
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}

export interface Permissions {
  role: AppRole | null
  canSeeCosts: boolean
  /** Create/edit products (upsert_product). */
  canEditProducts: boolean
  /** Create/edit customers (upsert_customer). */
  canEditCustomers: boolean
  /** Set credit limits (decision D7). */
  canSetCredit: boolean
  canViewCustomers: boolean
  /** Create invoices and record payments (create_invoice, record_payment). */
  canUseInvoices: boolean
  /** Void an invoice (owner only). */
  canVoidInvoices: boolean
  /** Set the daily exchange rate (owner only). */
  canSetRate: boolean
  /** Plan and cancel deliveries (create_delivery, cancel_delivery). */
  canPlanDeliveries: boolean
  /** See revenue, cost of materials and profit of a trip. */
  canSeeTripMoney: boolean
  /** See trip expenses (owner, office; drivers on their own trips). */
  canSeeTripExpenses: boolean
  /** Create, send, cancel and pay purchase orders (owner, office). */
  canManagePurchasing: boolean
  /** See purchase orders and receive goods (owner, office, warehouse). */
  canReceiveGoods: boolean
  /** See and record expenses, trip and overhead (owner, office). */
  canManageExpenses: boolean
  /** See the dashboard figures and profit reports (owner, office, unless costs are hidden). */
  canSeeReports: boolean
}

/**
 * What the UI offers each role. This only hides controls; the server enforces the same
 * rules through RLS and the RPC role checks.
 */
export function usePermissions(): Permissions {
  const { profile } = useAuth()
  const role = profile?.role ?? null
  const isOffice = role === 'owner' || role === 'office'
  return {
    role,
    canSeeCosts: profile?.can_see_costs ?? false,
    canEditProducts: isOffice,
    canEditCustomers: isOffice || role === 'sales',
    canSetCredit: isOffice,
    canViewCustomers: isOffice || role === 'sales' || role === 'warehouse',
    canUseInvoices: isOffice || role === 'sales',
    canVoidInvoices: role === 'owner',
    canSetRate: role === 'owner',
    canPlanDeliveries: isOffice,
    canSeeTripMoney: isOffice && (profile?.can_see_costs ?? false),
    canSeeTripExpenses: isOffice || role === 'driver',
    canManagePurchasing: isOffice,
    canReceiveGoods: isOffice || role === 'warehouse',
    canManageExpenses: isOffice,
    canSeeReports: isOffice && (profile?.can_see_costs ?? false),
  }
}
