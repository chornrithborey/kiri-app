# Functional Requirements

**Product:** Construction material sales and operations system (working name: Kiri Building Supply app)
**Version:** 1.1 · December 2026 (owner decisions on open questions applied, see §13)
**Prototype:** Clickable desktop and mobile prototype on the design canvas. Where this document and the prototype differ, this document wins.

---

## 1. Purpose

A business that buys and sells construction materials (cement, sand, gravel, rebar, bricks, and so on) needs one system to run daily operations and see whether it is making money. The system covers:

- Selling: invoices, customer payments, balances owed.
- Delivering: trucks carrying many orders per trip, with real trip costs.
- Buying: purchase orders to suppliers, receiving goods into stock.
- Stock: on-hand quantities, reorder levels, average cost.
- Money: expenses, cost of goods, revenue, profit, in US dollars and Khmer riel.

The main client is a **Progressive Web App (PWA)** used mostly on phones, with a desktop layout for office work.

## 2. Users and roles

| Role | Typical device | Main jobs |
|---|---|---|
| **Owner** | Phone + desktop | Everything. Sets the daily exchange rate, sees profit and reports, approves stock adjustments. |
| **Office / admin** | Desktop | Invoices, purchases, deliveries planning, customers, products. |
| **Sales** | Phone | Create invoices on site, record payments, search customers. **Can see costs and margins** (decision D6). |
| **Warehouse** | Phone | Receive goods against purchase orders, count stock, load trucks. |
| **Driver** | Phone | See assigned trips, start trip, mark stops dropped off, log trip expenses. |

Permissions are enforced on the server (Row Level Security), not only hidden in the UI. See `database.md` §8.

## 3. Global rules

### 3.1 Currencies
- **Base currency: US dollar (USD).** Dashboards, reports, profit, stock cost and average cost are always in USD.
- **Second currency: Khmer riel (KHR).**
- **One daily exchange rate**, set by the Owner (for example `1 USD = 4,100 KHR`). Everyone uses that day's rate.
- Every money document (invoice, payment, purchase order, supplier payment, expense) **stores its own currency and the rate in force when it was created**. Changing the rate later never changes past documents.
- Allowed in either currency:
  - Invoices (the whole invoice is priced in USD or KHR).
  - Customer payments, including **mixed payments** (part USD, part KHR) against one invoice.
  - Purchase orders and supplier payments.
  - Trip expenses and other expenses.
- Display: USD to 2 decimals (`$1,234.56`), KHR as whole riel (`៛5,061,700`). Documents in KHR show the USD equivalent underneath, and vice versa (`≈ $615.21`).
- **KHR rounding (decision D3):** KHR unit prices are entered in steps of ៛100. Invoice totals, payments and balances in KHR are **rounded to the nearest ៛100** (half up). Any difference is stored as a separate rounding amount on the invoice so totals always reconcile. USD amounts are not rounded beyond cents.

### 3.2 Language
- English and Khmer UI. All screens must render Khmer correctly (font, line height, printing).

### 3.3 Dates, numbering
- Business time zone: Asia/Phnom_Penh.
- **Document numbers are short and sequential per type (decision D8):** `INV-1048`, `DLV-212`, `PO-315`. No zero padding, no year prefix, never reset. Numbers are assigned by the server, never by the client.

### 3.4 Delivery charge
- **The business does not charge customers for delivery.** Invoices have no delivery charge line. Trip costs are an internal expense only.

### 3.5 Tax
- **No VAT in v1 (decision D4).** Invoices are plain sales invoices without tax lines.

---

## 4. Products and stock

### 4.1 Product catalogue
- FR-P1 Create, edit, deactivate products. Fields: name, code (SKU), category (Cement, Aggregates, Steel, Masonry, Roofing, Other), unit (bag, m³, ton, kg, pc, sheet, roll, lot), selling price (USD), last buying price (USD), reorder level, default supplier, **sell before stock** (FR-S6), **load weight per unit in kg** (required, used to share trip costs, e.g. cement bag 50, sand m³ 1,500, rebar 12 mm × 12 m 10.7), active flag.
- FR-P2 Product names must be unique (case-insensitive).
- FR-P3 Products used on any document cannot be deleted, only deactivated. Inactive products are hidden from pickers and low-stock alerts but remain in reports.
- FR-P4 New product can be created with opening stock.
- FR-P5 Product list: search by name or code, filter by category, show on hand, reorder level, average cost, selling price, margin %, status (In stock / Low / Inactive). Margin below 15% is highlighted.

### 4.2 Stock
- FR-S1 Stock is tracked as a **ledger of movements**: opening, received (purchase), sold (delivery/invoice), adjustment (+/−), damaged, customer return, internal use.
- FR-S2 On-hand quantity = sum of movements. **Reserved** = quantities on saved invoices not yet delivered. **Available = on hand − reserved.** Pickers and low-stock checks use available; the product list shows all three.
- FR-S3 **Average cost (weighted)** per product in USD, updated on every receipt:
  `new_avg = (on_hand × old_avg + received_qty × landed_unit_cost) / (on_hand + received_qty)`.
- FR-S4 Stock adjustments require a reason. Only Owner (and roles the Owner allows) can adjust.
- FR-S5 Low stock = active product with **available** quantity below reorder level. Shown on dashboard, stock screens, and as a one-tap "add low-stock items" on new purchase orders. Suggested reorder quantity = `2 × reorder level − on hand`, rounded up to the unit step.
- FR-S6 **Selling reduces stock on delivery, with reservation on invoice save (decision D1).**
  - Saving an invoice **reserves** its quantities (available drops, on hand unchanged).
  - Marking the delivery **Delivered** posts the sale stock movements (on hand drops, reservation released). Cost of goods sold = average cost at that moment, stored on the movement.
  - Voiding an invoice, or removing it from a trip before delivery, releases its reservation.
  - Invoices not yet on a delivery stay reserved.
  - **Sell before stock** is set per product (owner/office, default off). On: an invoice may take available below zero, with a warning (back-to-back orders: sell first, buy and receive later). Off: an invoice that needs more than is available cannot be saved by any role, the owner included, until goods are received. `app_settings.allow_negative_available` still switches the check off for every product.

## 5. Customers
- FR-C1 Fields: name, phone, delivery site (text address), province/city, **credit limit** (optional, USD, set by owner/office; decision D7), notes.
- FR-C2 **Searchable customer picker** everywhere a customer is chosen: search by name or phone digits, most active customers first, each result shows phone, site and amount owed.
- FR-C3 "Add new customer" from inside the picker, pre-filled with what was typed (text → name, digits → phone).
- FR-C4 Customer balance = sum of unpaid invoice balances (in USD for totals; per invoice in its own currency).
- FR-C5 **Credit limit:** when a new invoice would push the customer's unpaid balance (USD) above their credit limit, the app warns before saving and shows balance, limit and the amount over. Sales can still save if the owner has allowed overrides for that customer; otherwise only owner/office can save it. Blank limit = no limit.

## 6. Sales invoices

### 6.1 Creating an invoice
- FR-I1 Fields: customer, invoice date, payment terms (due on receipt, 7, 15, 30 days), **invoice currency (USD or KHR)**, lines, discount, payment received now, payment method, note.
- FR-I2 Lines: product, quantity, unit price. Unit price defaults to the product selling price converted to the invoice currency (KHR rounded to ៛100). Price can be changed per line.
- FR-I3 Each line shows cost and margin (visible to all roles that create invoices, including sales). A line priced **below cost** is flagged in red (warning, not a block).
- FR-I4 Switching invoice currency converts prices already entered.
- FR-I5 Payment received now: **amount in USD and/or amount in KHR** (mixed allowed), and a method: Cash, Bank transfer, Mobile payment, Cheque (chips, not dropdown, on mobile).
- FR-I6 Live summary: subtotal, discount, rounding (KHR only), total, paid now, balance due, equivalent in the other currency, cost of materials and gross profit before trip costs, and the customer's credit position if a limit is set.
- FR-I7 Validation: a customer and at least one line with quantity > 0. Credit limit (FR-C5) and stock availability (FR-S6) produce warnings, not hard blocks, except where the role rules in FR-C5 say otherwise.

### 6.2 Review and confirm (mobile)
- FR-I8 "Review & save" opens a review sheet: invoice number to be assigned, customer, lines, discount, total, paid now (with mix), balance due and terms.
- FR-I9 Saving requires **slide-to-confirm** (drag left→right past ~90%). Releasing early snaps back. Keyboard alternative: Enter on the focused slider.
- FR-I10 "Edit invoice" returns to the form without losing data.

### 6.3 After saving
- FR-I11 Invoice list: filter All / Unpaid / Partial / Paid, show number, date, customer, delivery, total and balance in the invoice currency.
- FR-I12 Invoice detail: lines, discount, total, paid (with mixed breakdown), balance, rate used, equivalent amount. Internal section (cost, share of trip costs, profit) for permitted roles.
- FR-I13 Record payment: partial or full, in USD and/or KHR, with method. Status becomes Paid / Partial / Unpaid automatically.
- FR-I14 Share / print invoice as PDF (Khmer and English). Later: send by Telegram (§12).
- FR-I15 Invoices on a delivery cannot have lines changed after the delivery starts; corrections are made by credit note (later) or by Owner override with audit log.
- FR-I16 Copy an invoice, purchase order or delivery for a chat, as text or as a receipt image, from the app bar. On phones the image can also be shared straight to another app (Telegram, Messenger). Works offline. Never shows cost or margin; a delivery shows no money.

## 7. Deliveries (trips)

### 7.1 Concept
One **delivery (trip)** = one truck + one driver + one date, carrying **one or more invoices (orders)**, dropping off at one or more **stops** (one stop per customer).

### 7.2 Planning a delivery
- FR-D1 Choose truck, driver, date (quick choices: yesterday, today, tomorrow, or any other date, past or future). A trip in the past dates its planned trip costs on the trip day, at that day's rate; otherwise they are dated today.
- FR-D2 Choose orders: list of invoices not yet on a truck, tick to add, "select all". Shows customer, items, value.
- FR-D3 "On this truck" summary: total load by product (e.g. `190 bags cement · 6 m³ sand`), **total load weight** (kg / tons), number of drop-offs, revenue.
- FR-D4 **Destination: province or city** (Phnom Penh + 24 provinces). Defaults to the province of the last stop's customer; can be changed. Searchable picker; provinces of the trip's customers shown first. *Exact map location is out of scope for v1 (§12).*
- FR-D5 **Stops**: generated from the chosen orders' customers, in a drop-off order that can be reordered (up/down).
- FR-D6 Trip costs (estimates allowed): Fuel, Loading, Unloading, Other (+ note), entered in USD or KHR on a number pad.
- FR-D7 Live estimate: orders, revenue, materials cost, trip cost, **estimated profit** and margin.

### 7.3 Running a delivery
- FR-D8 Status flow: **Scheduled → On the road → Delivered**. "Start trip" when the truck leaves, "Mark as delivered" at the end.
- FR-D16 Owner and office find **cancelled trips** in a closed section under the trip list; their orders stay readable, without revenue or profit.
- FR-D9 While On the road, the driver taps **Mark dropped off** per stop; progress shows "2 of 3 dropped off".
- FR-D14 **Not delivered:** while On the road, owner, office or the trip's driver takes an order off the trip with a reason (nobody there, could not get there, payment not ready, wrong or damaged goods, does not want it, other + note) and says what happens next: **Deliver later** (the order waits for a truck again, stock stays reserved) or **Customer cancelled**. Works offline; can be undone until the trip is delivered or the order is on another truck. Marking the trip delivered sells only the orders still on it, and they share the trip costs. Stops without goods left are hidden. No stock adjustment is made: goods leave stock only on delivery.
- FR-D15 A cancelled order asks the owner to void the invoice (Home and the invoice). An order with payments can be reported as cancelled but not voided until refunds exist.
- FR-D10 Drivers can add, edit and remove trip expenses at any time until the trip is closed, in USD or KHR (default KHR).
- FR-D11 Destination province can be changed until Delivered.

### 7.4 Trip profit and allocation
- FR-D12 Trip profit = revenue of its invoices − cost of materials − trip expenses (USD).
- FR-D13 **Trip expenses are allocated to each invoice by load weight (decision D2):** `invoice share = invoice load kg / trip load kg`, where load kg = Σ line quantity × product weight per unit. Each invoice then shows its true profit. If a product has no weight, the trip falls back to revenue share and the trip shows a warning to fix the product.

## 8. Purchasing

### 8.1 Purchase orders
- FR-PO1 Fields: supplier, expected delivery date, payment terms (pay on delivery, pay in advance, credit 15/30 days), **currency (USD or KHR)**, lines (product, quantity, buy price), landed costs (transport, unloading, other fees/tax), amount paid now.
- FR-PO2 Buy price defaults to the product's last buying price converted to the PO currency. Each line shows current stock, reorder level, last price, and flags a price increase > 3%.
- FR-PO3 "Add low-stock items" adds all low products with suggested quantities.
- FR-PO4 Summary: materials, landed costs, total, amount owed, and **landed cost per unit vs selling price** with margin (red below 15%; warning if landed cost ≥ selling price).
- FR-PO5 Save as **Draft** or **Save & send** (status Ordered). "Reorder" from a product opens a new PO pre-filled with product, default supplier and suggested quantity.

### 8.2 Status and receiving
- FR-PO6 Status flow: **Draft → Ordered → Partially received → Received**, or **Closed short**.
- FR-PO7 **Receive goods**: per line, received quantity defaults to ordered; adjust with large −/+ for short, damaged or extra; label each line All arrived / Short n / Extra n. Confirm adds stock and updates average cost.
- FR-PO8 **Landed cost**: transport, unloading and other fees are spread over lines **by value**; landed unit cost (USD) feeds average cost.
- FR-PO9 **Short deliveries (recommended default for open decision D5):** when a receipt is short, the receiver chooses per PO: **Keep the rest as back-order** (default: PO becomes *Partially received*, the missing quantity stays expected and can be received later) or **Close short** (PO is closed; missing quantity is cancelled and the amount owed is reduced accordingly). The choice and the short quantities are recorded ("Rebar short 10 pc · back-ordered"). The default can be changed in settings once the owner decides.
- FR-PO10 Pay supplier: partial or full, in the PO currency. Purchases show amount owed to suppliers.

## 9. Expenses
- FR-E1 Two kinds: **trip expenses** (linked to a delivery) and **overhead** (rent, wages, utilities, maintenance; not linked to a delivery).
- FR-E2 Each expense: date, category, description, amount, currency, rate, USD value, linked delivery (optional), created by.
- FR-E3 Expense list filterable by category with totals. KHR expenses show the riel amount paid and the USD value.

## 10. Dashboard and reports (USD)
- FR-R1 Dashboard (period selectable: today, this week, last week, this month, last month or dates; default today): revenue, cost of materials (% of revenue), expenses (trips + overhead), net profit and margin; how revenue splits into materials / trip costs / overhead / profit; expenses by type; recent deliveries; alerts (orders waiting for a truck, money to collect, low stock, owed to suppliers, POs to receive). Note: "All figures in US dollars".
- FR-R2 **Profit & loss**: revenue, cost of materials, gross profit and margin, trip costs by type, profit after deliveries, overhead, net profit.
- FR-R3 Profit by product: quantity sold, revenue, gross profit, margin.
- FR-R4 Profit by customer: invoices, revenue, net profit (after allocated trip costs), amount owed.
- FR-R5 Export reports to CSV / Excel (later phase).
- FR-R6 **Insights** (first tab of Reports, same period): revenue, gross profit, net profit and net margin with the change against the period before (the same days of the previous week or month while a period is not over; otherwise the same number of days just before); revenue and net profit per day (per week beyond about two months; the last 14 days for a period under a week) with a table view; where the revenue goes and expenses by type as bars; the products that earn most (gross profit) and the biggest customers (revenue), top 8; findings in words: products sold below cost, products under 15% margin, the best product, how much the top customers buy, the largest expense, and what customers owe today.
- FR-R7 **Delivery insights** (in Insights, same period; trips counted on their delivery date): number of trips (delivered, not finished, cancelled), trip costs and their share of the sales carried, cost per trip and per tonne (trips with a product weight missing left out); trip costs by destination; the trips whose costs were the largest share of what they carried (top 8, each opens the trip); trips by truck and by driver; findings in words: delivered trips with no trip costs entered, trips costing more than 10% of the sales carried, orders that came back, costs still estimated, cancelled trips that still cost money, missing weights, and the destination that takes the most trip money.

## 11. Mobile PWA requirements
- FR-M1 Bottom tab bar: Home, Invoices, **+ New invoice**, Trips, Stock. P&L reached from Home.
- FR-M2 **Product picker** as a bottom sheet: searchable list with price and stock, then a quantity step with large −/+, quick amounts (e.g. 50/100/200/500 bags or 2/5/10/20 m³) and an **on-screen number pad** (no system keyboard) for quantity and price.
- FR-M3 Invoice lines have inline −/+; at the minimum quantity − becomes × (remove).
- FR-M4 Amount entry for trip costs and exchange rate uses the same number pad with quick amounts.
- FR-M5 Chips instead of dropdowns for short choice lists (payment method, currency, truck, driver, date, expense category).
- FR-M6 Touch targets ≥ 44 px; works one-handed; nothing hidden by the on-screen keyboard.
- FR-M7 Installable to home screen; works offline (see NFR-1).
- FR-M8 **Search on the invoice, purchase order and delivery lists**, offline: by document number (with or without `INV-`, Khmer digits too), customer or supplier name and phone, and product. Invoices are also found by trip number; trips by invoice number, truck, driver and destination. Starting a search looks through every status; trips include older and (owner, office) cancelled ones.

## 12. Out of scope for v1 (planned later)
- Exact delivery location / map pins, route map, navigation links (the prototype has an earlier design that can be reused).
- Telegram bot for sending invoices and notifications.
- KHQR / Bakong QR payments on invoices.
- Credit notes and returns workflow (beyond stock "customer return" adjustment).
- Multiple warehouses/branches.
- VAT / tax invoices (not needed, decision D4).
- Native app store apps.

## 13. Decisions log

Owner decisions, December 2026. Requirement text above already reflects them.

| # | Question | Decision |
|---|---|---|
| D1 | When does selling reduce stock? | **On delivery, with reservation on invoice save** (FR-S2, FR-S6) |
| D2 | How are trip costs shared across invoices? | **By load weight** (FR-P1 weight per unit, FR-D13) |
| D3 | Round KHR amounts? | **Yes, to the nearest ៛100** (§3.1) |
| D4 | VAT in v1? | **No** (§3.5) |
| D5 | Supplier short deliveries | **Not decided.** Recommended default implemented: receiver chooses back-order (default) or close short (FR-PO9). Revisit after pilot. |
| D6 | Can sales staff see costs and margins? | **Yes** (§2, FR-I3) |
| D7 | Credit limits per customer? | **Yes, set by owner/office per customer** (FR-C1, FR-C5) |
| D8 | Document number format | **Short sequential numbers:** `INV-1048`, `DLV-212`, `PO-315` (§3.3) |

## 14. Non-functional requirements
- **NFR-1 Offline:** drivers, warehouse and sales can create invoices, log trip expenses, tick drop-offs and receive goods without signal. Actions are queued and synced when online. Pending items are visible ("3 waiting to sync"). iOS does not run background sync, so syncing happens when the app is opened/foregrounded/online.
- **NFR-2 Performance:** main screens load in < 2 s on a mid-range Android phone over 4G; product/customer search responds in < 200 ms from local data.
- **NFR-3 Security:** login required; role-based access enforced by RLS; owner-only settings; HTTPS only.
- **NFR-4 Audit:** every create/update/delete on money, stock, prices and rates is logged with user and time.
- **NFR-5 Data integrity:** money stored as integers in minor units with currency and rate; multi-table changes are atomic.
- **NFR-6 Accessibility:** WCAG 2.1 AA contrast; screen-reader labels; keyboard alternatives for gestures (slide-to-confirm).
- **NFR-7 Backups:** daily automated backups with point-in-time recovery.
- **NFR-8 Localization:** Khmer and English; Khmer renders correctly on screen and in PDFs.
