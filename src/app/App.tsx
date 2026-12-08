import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router'
import { AuthProvider } from './AuthProvider'
import { router } from './router'
import { UpdatePrompt } from './UpdatePrompt'

// Screens read from the local Dexie cache (live queries). TanStack Query is for the
// server-only reads that arrive with reports and document detail in later phases.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
        <UpdatePrompt />
      </AuthProvider>
    </QueryClientProvider>
  )
}
