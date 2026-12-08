import { defineConfig, devices } from '@playwright/test'

// End-to-end tests run against the local Supabase stack, never a hosted project:
//   npx supabase start && npx supabase db reset      (demo users come from seed.sql)
//   npx supabase functions serve                     (users.spec.ts adds a user through invite-user)
// The dev server runs in Vite mode "e2e" on its own port, so .env.e2e.local (local API URL
// and anon key from `npx supabase status`) overrides whatever .env.local points at.
const PORT = 5174
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Set PW_CHANNEL=chrome to use the installed Chrome instead of Playwright's download.
    channel: process.env.PW_CHANNEL || undefined,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 800 } } },
  ],
  webServer: {
    command: `npm run dev -- --mode e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
