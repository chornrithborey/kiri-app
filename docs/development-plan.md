# Development Plan

Version 1.1 · December 2026 (owner decisions D1–D8 applied) · Related: `requirements.md`, `architecture.md`, `database.md`.

Estimates assume a small team (1–2 full-stack developers with Claude Code assistance, part-time designer/owner for review). They are planning estimates, not commitments.

---

## 1. Principles
- **Ship by vertical slice**: each phase delivers working screens on phone and desktop, backed by real tables, RLS and tests.
- **Money and stock correctness first**: integer money, server-side RPCs, tests for every calculation.
- **Offline from the start** for field flows (invoice, trip expenses, drop-offs, receiving); not bolted on at the end.
- **Prototype is the UI reference** (design canvas), requirements doc is the source of truth.
- Owner reviews each phase on staging with real data before the next starts.

## 2. Phases

### Phase 0 — Foundations (≈ 1–2 weeks)
- Repo, Vite + React + TS, Tailwind, shadcn/ui, i18next (EN/KM), ESLint/Prettier, Vitest, Playwright.
- Supabase projects: local, staging, production (Singapore). CI: lint, typecheck, test, `supabase db push` to staging.
- `0001_core.sql`: enums, profiles, roles helpers, app_settings, exchange_rates, provinces, doc_sequences, audit triggers, client_mutations.
- Auth: email (owner/office), phone OTP (field). `invite-user` Edge Function. Role-based routing.
- App shells: MobileShell (bottom tabs) and DesktopShell (side menu). PWA manifest, icons, service worker, install prompt.
- `money.ts` with tests. Exchange rate screen (owner).
- Shared components: NumberPad, BottomSheet, Chips/Segmented, MoneyText.

**Done when:** owner can log in, invite a driver, set today's rate; app installs on Android and iPhone.

### Phase 1 — Catalogue, customers, stock basics (≈ 2 weeks)
- `0002_catalog.sql`: products (with `weight_kg`), suppliers, trucks, customers (with credit limit), stock_movements, stock_reservations, product_stock view (on hand / reserved / available).
- Products & stock screen (list, search, filters, editor, opening stock, adjust stock with reason, active flag).
- Customers: list, CustomerPicker (search name/phone, add inline), province, credit limit and "allow over limit".
- ProductPicker (search → quantity sheet with number pad).
- Local cache (Dexie) + pull sync for products and customers.

**Done when:** catalogue and customers can be managed; pickers work offline from cached data.

### Phase 2 — Sales invoices and payments (≈ 3 weeks)
- `0003_sales.sql`: invoices, invoice_lines, payments, invoice_balances; `create_invoice` (KHR ៛100 rounding, credit check, stock reservations, short numbers), `record_payment`, `void_invoice`.
- New invoice (desktop form; mobile flow with product sheet, inline −/+, currency USD/KHR, mixed payment, method chips, review sheet, slide-to-confirm).
- Invoice list and detail; record payment; status logic.
- **Outbox + push sync** for create_invoice and record_payment, idempotency keys, sync badge.
- Invoice PDF (Edge Function, Khmer font) – share link.

**Done when:** sales staff can create a riel invoice with mixed payment offline, it syncs, gets a number, and the PDF prints correctly in Khmer.

### Phase 3 — Deliveries and trip expenses (≈ 3 weeks)
- `0004_deliveries.sql`: deliveries, delivery_invoices, delivery_stops, expenses, delivery_profit, invoice_trip_allocation; RPCs.
- Plan delivery (truck/driver/date chips, order selection, load summary, province picker, stop order, trip cost estimates, live profit).
- Trip detail for drivers: start trip, mark stops dropped off, log expenses (USD/KHR), mark delivered. Offline.
- Desktop deliveries board with Realtime updates.
- Stock-out on **Delivered** with release of reservations (D1); trip cost allocation **by load weight** with revenue fallback (D2); trip load weight shown when planning.

**Done when:** a driver completes a 3-stop trip offline, logs riel fuel, and the office sees profit per trip and per invoice.

### Phase 4 — Purchasing and stock valuation (≈ 2–3 weeks)
- `0005_purchasing.sql`: purchase_orders, po_lines, po_landed_costs, goods_receipts, receipt_lines, supplier_payments; RPCs incl. `receive_goods` (landed cost, average cost).
- New PO (currency, low-stock add, price-change warnings, landed vs selling check), PO list/detail, reorder from product.
- Receive goods (mobile, short/extra) with **back-order or close short** choice (D5 default: back-order), pay supplier.

**Done when:** receiving a riel PO with transport cost updates stock and average cost correctly (tests match the formulas in `database.md` §5).

### Phase 5 — Expenses, dashboard, reports (≈ 2 weeks)
- Overhead expenses screen; expense list with filters.
- `0006_reports.sql`: pnl_daily, profit_by_product, profit_by_customer, dashboard_alerts.
- Dashboard (desktop + mobile Home), P&L, profit by product/customer, period picker; CSV export.

**Done when:** owner can read weekly and monthly profit and reconcile it with sample data by hand.

### Phase 6 — Hardening and pilot (≈ 2 weeks)
- RLS test suite per role (pgTAP); security review; audit log viewer.
- Offline edge cases: app killed mid-sync, duplicate submission, rejected commands, storage eviction on iOS.
- Performance on low-end Android; accessibility pass (contrast, labels, keyboard fallback for slide-to-confirm).
- Khmer translation review with staff.
- Data import: existing products, customers, opening stock, open invoices.
- **Pilot**: 2 weeks with owner, 1 office user, 1 sales, 1 driver, 1 warehouse on staging → production cut-over.

**Done when:** pilot runs a full week without data fixes; owner signs off.

### Later (v1.1+)
- Telegram bot (send invoice PDF, daily summary, low-stock alerts).
- KHQR / Bakong payment QR on invoices.
- Exact delivery locations, map, navigation (reuse prototype design).
- Credit notes/returns, customer credit limits, VAT invoices (if required).
- Dedicated offline sync layer (e.g. PowerSync) if needed.

**Total v1 estimate:** roughly 15–19 weeks.

## 3. Decisions
All open questions are resolved except D5 (see `requirements.md` §13):
- D1 stock out on delivery, reserved on invoice save · D2 trip costs by load weight · D3 KHR rounded to ៛100 · D4 no VAT · D6 sales see costs · D7 per-customer credit limits · D8 short numbers.
- **D5 (supplier short deliveries)** is still open. Phase 4 builds the recommended default (receiver chooses back-order or close short, default back-order, configurable). Confirm during the pilot.
- Data needed before Phase 3: **load weight per unit for every product** (e.g. cement bag 50 kg, sand 1,500 kg/m³, gravel 1,600 kg/m³, rebar 12 mm × 12 m ≈ 10.7 kg).

## 4. Testing strategy
| Level | Tool | What |
|---|---|---|
| Unit | Vitest | money conversion, KHR ៛100 rounding, weight allocation (sums exactly), landed cost, average cost, reservations/available, credit check, reorder qty, form schemas |
| Database | pgTAP | RPC behaviour, status transitions, RLS per role, idempotency |
| Component | Vitest + Testing Library | NumberPad, SlideToConfirm, pickers |
| End-to-end | Playwright (mobile + desktop viewports) | invoice → delivery → payment; PO → receive; offline queue |
| Manual | Real devices | Android Chrome, iPhone Safari (installed PWA), Khmer text, printing |

## 5. Definition of done (every feature)
- Works on mobile and desktop layouts; Khmer and English strings.
- Writes go through an RPC with role check, audit, idempotency.
- RLS policies + pgTAP tests for every role.
- Money stored as integer minor units with currency/rate/base.
- Offline behaviour defined and tested (if a field flow).
- Types regenerated; no `any`; lint and tests pass in CI.
- Owner reviewed on staging.

## 6. Risks and mitigations
| Risk | Mitigation |
|---|---|
| iOS PWA limits (no background sync, storage eviction, manual install) | Sync on open/foreground; persist storage request; install guide; keep outbox small and visible |
| Khmer rendering in PDFs | Chromium-based HTML→PDF; test early in Phase 2 |
| Money rounding disputes (KHR) | ៛100 rule decided (D3); rounding shown as its own line; tests |
| Missing product weights | Weight required on products; trip falls back to revenue share with a visible warning |
| Offline conflicts | Append-only records, server-validated status changes, clear error UI |
| Scope creep | Out-of-scope list in requirements §12; changes go to v1.1 backlog |
| Data migration quality | Import scripts with validation report; pilot with real data |

## 7. Team rituals
- Weekly demo on staging to the owner.
- Backlog in GitHub Issues/Projects, one issue per requirement ID (FR-I1…).
- Every PR links requirement IDs and includes screenshots (mobile + desktop).
