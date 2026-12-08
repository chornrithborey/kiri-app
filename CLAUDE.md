# CLAUDE.md

Guidance for Claude Code working in this repository.

## What this project is
A sales and operations system for a **construction materials business in Cambodia**: invoices, customer payments, deliveries (one truck trip carries many orders), trip expenses, purchasing, stock with average cost, expenses, and profit reports. Users work mostly on **phones**, so the client is a **mobile-first PWA** with a desktop layout for the office.

Read before making changes:
- `docs/requirements.md` – what to build (requirement IDs like `FR-I5`). Source of truth.
- `docs/architecture.md` – stack, offline sync, folder layout.
- `docs/database.md` – tables, RPCs, calculations, RLS.
- `docs/development-plan.md` – phases and definition of done.
The clickable prototype (design canvas) is the UI reference; the requirements doc wins if they differ.

## Stack
- React + TypeScript (strict) + Vite, vite-plugin-pwa (Workbox)
- Tailwind CSS + shadcn/ui, React Router, TanStack Query, React Hook Form + Zod
- Dexie (IndexedDB) for local cache and outbox; i18next (English / Khmer)
- Supabase: Postgres, Auth, RLS, RPC functions, Storage, Edge Functions (Deno), Realtime
- Tests: Vitest, Testing Library, Playwright, pgTAP

## Commands
```bash
npm install
npm run dev            # Vite dev server
npm run build          # production build (PWA)
npm run lint           # ESLint
npm run typecheck      # tsc --noEmit
npm run test           # Vitest
npm run test:e2e       # Playwright (mobile + desktop projects)

supabase start                                   # local Supabase (Docker)
supabase migration new <name>                    # new migration in supabase/migrations
supabase db reset                                # re-apply migrations + seed locally
supabase test db                                 # pgTAP tests
supabase gen types typescript --local > src/types/database.ts
supabase functions serve                         # Edge Functions locally
```
Run `lint`, `typecheck` and `test` before saying a task is done. After any migration, regenerate types.

## Repository layout
```
docs/                      requirements, architecture, database, development plan
supabase/
  migrations/              SQL migrations (never edit an applied one)
  functions/               Edge Functions (invite-user, invoice-pdf, …)
  tests/                   pgTAP tests
  seed.sql                 provinces + demo data (local/staging only)
src/
  app/                     providers, router, MobileShell, DesktopShell
  features/<feature>/      screens, components, hooks, schemas per feature
                           (invoices, deliveries, purchasing, products, customers, expenses, reports, settings)
  components/              shared UI (NumberPad, BottomSheet, Chips, SlideToConfirm, MoneyText, pickers)
  lib/money.ts             ALL money math and formatting
  lib/db/                  Dexie schema, sync engine, outbox, commands
  lib/supabase.ts          Supabase client
  lib/i18n/                en.json, km.json
  types/database.ts        generated – do not edit by hand
```

## Non-negotiable rules

### Money
- **Never use floating point for money.** Store integers in minor units: USD cents, KHR whole riel.
- Every money value travels as `{ amountMinor, currency }`. Every money row stores `currency`, `fx_rate` (KHR per 1 USD) and `base_cents` (USD).
- Base currency is **USD**. Reports, profit, stock cost, average cost are USD.
- Documents keep the **rate in force when created**; never recompute past documents with today's rate.
- Use only `src/lib/money.ts` (client) and the matching SQL helpers (`to_base_cents`, `from_base_cents`). Do not inline conversions.
- Display: USD `$1,234.56`; KHR `៛5,061,700`. Show the other-currency equivalent where the UI calls for it.
- **KHR totals, payments and balances round to the nearest ៛100** (half up); store the difference in `rounding_minor`. KHR unit prices step by ៛100.
- There is **no delivery charge** on invoices and **no VAT** in v1.

### Data and security
- **RLS is enabled on every table.** New table ⇒ policies + pgTAP tests for each role (owner, office, sales, warehouse, driver) in the same PR.
- **Multi-table writes go through Postgres RPC functions**, never several client inserts. RPCs check the caller's role, honour an `idempotency_key`, write `audit_log`.
- Document numbers are short and sequential (`INV-1048`, `DLV-212`, `PO-315`, no padding, never reset) and assigned **only by the server**.
- Cost and margin data must not reach roles without `can_see_costs` (owner, office, sales: yes; warehouse, driver: no).
- Never put the Supabase service role key in client code; Edge Functions only.

### Offline
- Field flows (create invoice, record payment, trip expenses, drop-offs, start/deliver trip, receive goods) must work offline.
- UI calls a **command** in `src/lib/db/commands` → optimistic Dexie write + outbox entry with client UUID and idempotency key → sync engine calls the RPC.
- Sync runs on app open, `online`, and visibility change. Do not rely on Background Sync (not available on iOS).
- Show pending/failed sync state to the user.

### Domain logic (keep consistent with docs/database.md §5)
- Trip expenses are allocated to invoices **by load weight** (`qty × product.weight_kg`), largest-remainder rounding; fall back to revenue share only if a weight is missing, and flag it.
- Landed costs (transport, unloading, other) are spread over PO lines **by value**.
- Average cost is **weighted**, updated on receipt.
- **Stock:** saving an invoice creates **reservations**; marking the delivery **Delivered** posts the sale movements at current average cost and releases them. Available = on hand − reserved.
- **Credit limits:** per customer (USD). Over-limit invoices warn; role `sales` cannot save them unless the customer allows it or owner/office overrides.
- **Supplier short delivery:** receiver chooses back-order (default) or close short.
- Delivery status: `scheduled → on_the_road → delivered`. PO status: `draft → ordered → partially_received → received`, or `closed_short`.
- Destination of a trip is a **province/city** only in v1 (no map pins).

### UI
- Mobile first. Touch targets ≥ 44 px. Inputs ≥ 16 px font.
- Use the shared components: **NumberPad** for quantities/prices/amounts on mobile (no system keyboard), **BottomSheet** for pickers, **Chips/Segmented** instead of dropdowns for short lists, **SlideToConfirm** before saving an invoice on mobile.
- All user-facing text through i18next (`en.json`, `km.json`). Test Khmer layout; Khmer needs more line height.
- Accessibility: labels on icon buttons, radio-group semantics for chips, keyboard fallback for gestures, WCAG AA contrast.

## Coding conventions
- TypeScript strict, no `any`; prefer generated DB types.
- Zod schema per form/command; reuse it for the RPC payload type.
- Feature code stays inside its feature folder; shared code only when used by 2+ features.
- SQL: snake_case, explicit column lists, `security definer` only with an explicit role check and `set search_path = public`.
- Small, focused PRs that reference requirement IDs (e.g. "FR-I5 mixed payments").
- Tests for every calculation in `money.ts`, allocation, landed cost, average cost, and for every RPC.

## Glossary
| Term | Meaning |
|---|---|
| Invoice / order | A sale to a customer; priced in USD or KHR |
| Mixed payment | One invoice paid partly in USD and partly in KHR (several payment rows) |
| Delivery / trip | One truck + driver + date carrying one or more invoices |
| Stop | One customer drop-off on a trip, in order |
| Trip expenses | Fuel, loading, unloading, other costs of a trip |
| Allocation | Share of trip expenses assigned to each invoice (by revenue) |
| PO | Purchase order to a supplier |
| Landed cost | Buy price + share of transport/unloading/other fees per unit |
| Average cost | Weighted average landed cost of stock on hand (USD) |
| Daily rate | KHR per 1 USD set by the owner each day |

## When unsure
Check `docs/requirements.md` §13 (decisions log). Only D5 (supplier short deliveries) is still open; it is implemented as a setting with the recommended default. For anything not covered, do not guess silently: implement behind a clear setting or ask.
