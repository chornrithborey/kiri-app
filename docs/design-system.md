# UI Design System

The app must look and behave like the approved prototype (design canvas). This file records every visual rule from it, so the coded app can match it exactly. The prototype source is in `docs/ui/prototype/`:
- `Main.dc.html` is the desktop app.
- `Mobile.dc.html` is the phone app.

Read the markup there for exact structure and inline styles of any screen.

> The `.dc.html` files are design files, not app code. They use a design runtime (`<x-dc>`, `<sc-if>`, `<sc-for>`, `{{holes}}`), so don't copy that syntax. Rebuild each screen in React with the components and tokens below, keeping the same sizes, colours, spacing and order of elements.

---

## 1. Look and feel
- Clean, practical, high contrast. White cards on a light grey page, near-black text, one strong **burnt-orange** accent.
- Dark charcoal chrome: the desktop side menu and the mobile top header.
- Numbers matter. Money and quantities use **Archivo** with tabular figures, and amounts are right-aligned.
- Large touch targets everywhere: 44 px minimum, 48 px for main phone controls.
- No gradients, no emoji, no decorative illustrations, no left-border accent cards.

## 2. Colour tokens

| Token | Hex | Use |
|---|---|---|
| `--ink` | `#17191c` | Main text, headings, primary dark buttons (selected filter pill) |
| `--ink-2` | `#3f444a` | Secondary body text |
| `--muted` | `#5b6168` | Labels, captions, meta text, table headers |
| `--faint` | `#9aa0a6` | Placeholder values ("0", "Add"), unchecked radio |
| `--bg` | `#f3f4f6` | App/page background, segmented-control track (`#e5e7eb`) |
| `--surface` | `#ffffff` | Cards, inputs, sheets |
| `--surface-2` | `#f6f7f8` | Inset panels (internal cost box, stat tiles, route rows) |
| `--line` | `#e3e5e8` | Card borders, dividers, unselected chip borders |
| `--line-2` | `#eef0f2` | Row separators inside cards, progress-bar tracks |
| `--input-border` | `#cfd3d8` | Inputs, secondary buttons, stepper buttons |
| `--chrome` | `#16181b` | Desktop side menu, mobile header, avatars, Home profit card |
| `--chrome-2` | `#2a2d31` | Active menu item, tiles on dark card, header back button |
| `--chrome-text` | `#c4c8cd` | Inactive menu text, captions on dark |
| `--chrome-muted` | `#a3a8ae` | Small text on dark |
| `--accent` | `#c2410c` | **Primary buttons**, links, selected borders, FAB, slider knob, stop numbers |
| `--accent-hover` | `#9a3412` | Primary hover, orange text on light orange |
| `--accent-bright` | `#ea580c` | Logo tile, nav badges, fuel bars only (never as text on white) |
| `--accent-soft` | `#fff7ed` | Selected chip/row background, alert card background |
| `--accent-soft-border` | `#fed7aa` | Alert card border, slider fill (`#fed7aa`) |
| `--focus` | `#fb923c` | 3 px focus outline, offset 2 px |
| `--good` | `#15803d` | Profit numbers, done ticks, destination ★ |
| `--good-ink` | `#166534` | Text on green backgrounds |
| `--good-soft` | `#dcfce7` / `#f0fdf4` | Paid/Delivered pill / success panel background |
| `--good-border` | `#bbf7d0` | Success panel border |
| `--bad` | `#b91c1c` | Loss numbers, below-cost warnings |
| `--bad-ink` | `#991b1b` | Error text, Unpaid pill text |
| `--bad-soft` | `#fee2e2` / `#fef2f2` | Unpaid pill / error panel background |
| `--bad-border` | `#fecaca` | Error panel border |
| `--warn-ink` | `#92400e` | Partial / Partially received pill text |
| `--warn-soft` | `#fef3c7` | Partial pill background |
| `--info-ink` | `#1e40af` | On the road / Ordered pill text |
| `--info-soft` | `#dbeafe` | On the road / Ordered pill background |

### Status pills (exact pairs: background / text)
| Status | Background | Text |
|---|---|---|
| Paid, Delivered, Received, In stock | `#dcfce7` | `#166534` |
| Partial, Partially received | `#fef3c7` | `#92400e` |
| Unpaid, Low · reorder | `#fee2e2` | `#991b1b` |
| On the road, Ordered | `#dbeafe` | `#1e40af` |
| Scheduled, Draft, Inactive | `#eef0f2` | `#334155` |
| Closed short | `#e5e7eb` | `#374151` |

Pill style: `font-size 12px; font-weight 600; padding 3px 9px; border-radius 999px; white-space nowrap`.

### Expense category colours (pill bg / text / bar)
| Category | Background | Text | Bar |
|---|---|---|---|
| Fuel | `#ffedd5` | `#9a3412` | `#ea580c` |
| Loading | `#dbeafe` | `#1e40af` | `#2563eb` |
| Unloading | `#e0e7ff` | `#3730a3` | `#6366f1` |
| Other | `#eef0f2` | `#334155` | `#64748b` |
| Overhead | `#f3e8ff` | `#6b21a8` | `#9333ea` |

Materials bars use `#94a3b8`, and net profit bars use `#15803d`.

## 3. Typography
- **Inter** (400, 500, 600): body, labels, buttons, inputs.
- **Archivo** (600, 700, 800): headings, all big numbers and money, logo letter, number-pad keys.
- **Khmer:** Noto Sans Khmer or Kantumruy Pro after Inter in the font stack. Increase line-height for Khmer text.
- Load from Google Fonts: `Archivo:wght@600;700;800` and `Inter:wght@400;500;600`.
- All numbers: `font-variant-numeric: tabular-nums; white-space: nowrap`. Money is right-aligned in tables.

| Role | Font | Size / weight | Example |
|---|---|---|---|
| Page title (desktop) | Archivo | 32px / 700, line-height 1.1 | "Dashboard" |
| Page title (mobile header) | Archivo | 21px / 700, white | "Today" |
| Breadcrumb above title | Inter | 13px / 500 desktop, 12px mobile, muted | "Sales · Invoices" |
| Section heading | Archivo | 17px / 700 desktop, 16px mobile | "Recent deliveries" |
| Sub-heading in card | Archivo | 15px / 700 | "Trip expenses" |
| KPI value | Archivo | 30px / 700 desktop; mobile profit 38px / 800 | "$707.00" |
| Stat tile value | Archivo | 22px / 700 (mobile 20px) | |
| Big total | Archivo | 28px / 700 desktop sidebar; 22px mobile bottom bar; 26px review | |
| Body | Inter | 14px desktop, 15px mobile, line-height 1.55 | |
| Label | Inter | 12px (desktop) / 13px (mobile) / 600, muted | "Unit price ($)" |
| Caption / meta | Inter | 12–13px / 400–500, muted | |
| Table header | Inter | 12px / 600, muted | |
| Button | Inter | 14px desktop, 15px mobile / 600 | |
| Input text | Inter | 16px (prevents iOS zoom) | |

## 4. Spacing, radius, elevation
- Spacing scale: 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32 px. Card padding is 16–22 px, page gaps 14–20 px, form field gaps 12 px.
- Desktop content padding: `28px clamp(16px, 3vw, 40px) 56px`. Mobile content padding: `16px`, gap `14px`.
- Radius: inputs/buttons **8px** desktop, **10px** mobile. Cards **12px** desktop, **14px** mobile. Chips/stepper buttons 10–12px, pills and filter chips **999px**, bottom sheet top corners **20px**, number-pad keys 10px.
- Borders: 1px `--line` on cards. Selected state is **2px** `--accent` border with `--accent-soft` background.
- Shadows (sparing):
  - Bottom bars `0 -6px 16px rgba(0,0,0,.06)`
  - Dropdown/list popovers `0 12px 32px rgba(0,0,0,.14)`
  - Map pins and slider knob `0 2px 6–8px rgba(0,0,0,.25–.3)`
  - FAB `0 4px 12px rgba(194,65,12,.35)`
  - Segmented selected `0 1px 3px rgba(0,0,0,.15)`
  - Number keys `0 1px 0 rgba(0,0,0,.12)`

## 5. Layouts

### 5.1 Desktop (> 768 px) — see `Main.dc.html`
- Row with wrap: **side menu** (`flex: 1 1 220px`, background `--chrome`, padding `24px 14px`) + **content** (`flex: 999 1 560px`).
- **Side menu:**
  - **Logo block:** a 36px orange tile (`#ea580c`) with a dark "K" in Archivo 800, plus the business name (Archivo 15/700, white) and the tagline (12px `#a3a8ae`).
  - **Menu items:** 44px high, radius 8, Inter 14/600. Inactive: transparent background, `#c4c8cd` text. Active: `#2a2d31` background, white text.
  - **Count badges:** orange `#ea580c` pill with dark text.
  - **Footer:** "Prototype · sample data" caption at the bottom.
- **Header in content:** breadcrumb + title on the left. On the right are the exchange-rate button (green `#f0fdf4` / `#bbf7d0` / `#166534`), "+ New purchase", "+ New invoice" and **primary** "+ New delivery".
- List + detail pattern: list card (`flex: 999 1 520px`) beside detail card (`flex: 1 1 360px`). It stacks on narrow screens.
- Tables are CSS grid rows inside an `overflow-x: auto` box with a min-width. Header row 12px/600 muted, `padding 10px 16px`, bottom border `--line`. Rows `padding 12px 16px`, separator `--line-2`, hover `#fafafa`, selected row `--accent-soft`.

### 5.2 Mobile (≤ 768 px) — see `Mobile.dc.html`
- Full-height column: **header** (background `--chrome`, padding `18px 16px 14px`), **scroll area** (background `--bg`, padding 16, gap 14; its children must not shrink), **bottom tab bar** (72px, white, top border).
- **Header:** the logo tile (36px) or a back button (44px, `#2a2d31`, white chevron), then the breadcrumb (12px `#a3a8ae`) and the title (Archivo 21/700 white).
- **Tab bar:**
  - **Tabs:** 5 equal tabs (Home, Invoices, **+**, Trips, Stock). Each is a 24px line icon over an 11px/600 label, `--accent` when active and `--muted` otherwise.
  - **Centre +:** a 48px round `--accent` button with a white "+", raised 14px above the bar.
- **Fixed action bar** above the tab bar (New invoice, New PO, Plan delivery): white, top border, shadow. It shows a total on the left (Archivo 20–22) and a primary button on the right. Add a 64px spacer at the end of the scroll content.
- **Bottom sheets:** full-screen dim `rgba(15,17,20,.45)`. Sheet is white with 20px top radius, padding `8px 16px 22px`, max-height ~720px, scrollable. There's a 40×5px grey handle, a 19px Archivo title and a 44px close (×) button. Tapping the dim area closes the sheet.

## 6. Components (build once in `src/components/`)

| Component | Spec (from prototype) |
|---|---|
| **Button** | Primary: bg `--accent`, white, hover `--accent-hover`, radius 8/10, min-height 44 desktop / 48 mobile, padding 0 16, Inter 600. Secondary: white, 1px `--input-border`, ink text. Destructive secondary: red text `#b91c1c`, border `#fecaca`. Text link: `--accent`, 600, underline. |
| **Input / Select** | Height 44 (desktop) / 48 (mobile), 1px `--input-border`, radius 8/10, padding 0 10–12, 16px text. Label above, 12–13px/600 muted, gap 6. |
| **Card** | White, 1px `--line`, radius 12/14. |
| **StatusPill** | See §2 table. |
| **KPI card** | Card padding 18×20, label 13/500 muted, value Archivo 30/700, sub 13px muted. Grid `repeat(auto-fit, minmax(210px, 1fr))`, gap 14. |
| **Alert card** | Card with a title (600) and a 13px sub-line on the left, a button on the right. Orange variant: bg `#fff7ed`, border `#fed7aa`, sub text `#6b4a2e`. Rate variant: green. |
| **Progress bar row** | Label + value line 13px, track 10px `--line-2` radius 5, fill colour by category. |
| **Filter pills** | min-height 36 (desktop) / 40 (mobile), radius 999, 13–14px/600. Selected: bg `--ink`, white text. Unselected: white bg, `--input-border` border. Show counts or amounts in the label. |
| **Segmented control** | Track `#e5e7eb` padding 4 radius 12. Options are 44px high, radius 9, 14px/600. Selected: white with a small shadow. Used for currency ($ Dollar / ៛ Riel) and Purchases/Stock levels. |
| **Choice chips (radio)** | 2-column grid, min-height 48, radius 12, 2px border, 14px/600, radio dot (18px ring, 8px fill). Selected: `--accent` border + `--accent-soft` bg. Used for payment method, truck, driver, date, expense category, short-delivery action. |
| **NumberPad** | Grid 3 cols, gap 6, padding 6, track `#f3f4f6`, radius 14. Keys are 50–52px high, radius 10, Archivo 22/600, shadow `0 1px 0 rgba(0,0,0,.12)`. Digits on white, `.` and ⌫ on `#e5e7eb`. "Fresh" mode: the first key replaces the value. Max 2 decimals, max 7 digits. |
| **Amount display** | Large value field (64px high, radius 14) with 2px border. Active: `--accent` border on `--accent-soft`, with an orange caret bar (2px). Placeholder value in `--faint`. |
| **Quick amounts** | 4-column grid of 40–44px buttons, e.g. 50/100/200/500 bags, 2/5/10/20 m³, $10/25/50/100, ៛20,000/50,000/100,000/200,000. Selected one is dark (`--ink`). |
| **Stepper** | Two buttons (48px square, radius 12, 1px border; + can be orange filled 56–60px in sheets) with the value between them (Archivo 17–30/700). At the minimum the − button becomes × (remove). |
| **ProductPicker sheet** | Step 1: search input + rows (64px, 40px coloured initials tile, name 600, "price per unit · available" 13px muted, "On invoice" green pill). Step 2: back button, name + "Sold per bag · cost", stepper, quick amounts, price field, margin line (red if below cost), number pad, primary "Add to invoice · $X", "Remove from invoice" in edit mode. |
| **Product initials tiles** | Cement `#e5e7eb`/`#374151` "CE", Sand `#fef3c7`/`#92400e` "SA", Gravel `#e7e5e4`/`#44403c` "GR", Rebar `#dbeafe`/`#1e40af` "RB", Bricks `#fee2e2`/`#991b1b` "BR". New products: default grey. |
| **CustomerPicker** | Mobile: card button (40px round dark avatar with initials, name 15/700, "phone · Owes $X of $Y limit" in orange if owing, "Change" link). Sheet: search with a magnifier icon inside the input (padding-left 38), dashed orange "+ New customer" row, list rows with avatar, name, phone · site, amount owed. Desktop: combobox input with a popover list (shadow, max-height 320) and "+ Add "…" as a new customer" + Close footer. |
| **Credit notice** | Panel radius 10–12, padding 10×12, 13px. Within limit: green (`#f0fdf4`/`#bbf7d0`/`#166534`). Over limit: red (`#fef2f2`/`#fecaca`/`#991b1b`), role alert, bold title "Over credit limit by $X". |
| **SlideToConfirm** | Track 64px, radius 32, bg `#fff7ed`. Fill `#fed7aa` grows behind the knob. Centered label "Slide to confirm →" (600 15px `#9a3412`) fades as you drag. Knob 56px circle `--accent` with a white arrow, 4px inset. Release under 90% snaps back (transition .25s). At the end the track turns `#dcfce7`, the knob `#15803d` with a ✓, and the label reads "Saving invoice…". Enter / Space / → confirm from the keyboard. |
| **Review sheet** | Title "Review invoice", "slide to save as INV-xxxx" caption, customer block on `--surface-2`, lines box (1px border, radius 12), totals (Total Archivo 26/800), paid with mix, balance in orange if owing, rate line, credit notice, "Edit invoice" secondary, slider. |
| **Route list** | Rows with a 28px numbered circle (`--accent`; green ✓ when dropped), customer 600, site 13px muted, orders 12px. Warehouse start row has a dark "W" circle. "Mark dropped" button turns into "Dropped ✓" green. |
| **Stock card (mobile)** | Initials tile, name, sub "on hand · reserved · reorder at · avg". The big available number is red when low. 8px bar of available vs max, with a 2px black marker at the reorder level. "Reorder N" orange secondary button when low. |
| **Number formats** | USD `$1,234.56`. KHR `៛5,061,700`. Negative `−$12.00` (true minus). Weight `840 kg` / `27.8 t`. Show the other currency as `≈ $615.21`. |

## 7. Icons
Inline line icons, `stroke="currentColor"`, stroke-width 2–2.2, round caps/joins. Use Lucide React (closest match): `Home`, `FileText`, `Truck`, `Package`/`Box`, `BarChart3`, `ChevronLeft`, `ChevronRight`, `ChevronDown`, `Search`, `MapPin`, `ArrowRight`, `Check`, `X`, `Plus`, `Minus`, `Delete`.

## 8. Motion and accessibility
- Only short transitions (.25s ease) on the slider and sheets. Respect `prefers-reduced-motion`.
- Focus: `outline: 3px solid #fb923c; outline-offset: 2px` on every button, input and select.
- Chips and segmented controls use `role="radiogroup"` / `role="radio"` + `aria-checked`. Icon buttons get an `aria-label`.
- Text contrast meets WCAG AA. Orange `#ea580c` is never used for text on white; use `#c2410c`.

## 9. Screen inventory (prototype → routes)

| Prototype screen | Desktop | Mobile |
|---|---|---|
| Dashboard / Home | `/` | `/` (Home tab: profit card, rate card, alerts, recent trips) |
| Invoices list + detail | `/invoices`, `/invoices/:id` | Invoices tab → detail |
| New invoice | `/invoices/new` (form + summary aside) | + tab (form, product sheet, review + slide) |
| Deliveries | `/deliveries`, `/deliveries/:id` | Trips tab → trip detail |
| Plan delivery | `/deliveries/new` | Trips → Plan delivery |
| Purchases | `/purchases`, `/purchases/:id` | Stock tab → Purchases segment → detail → Receive goods |
| New purchase order | `/purchases/new` | Stock → New purchase order |
| Expenses | `/expenses` | — |
| Reports | `/reports` | Home → Profit & loss |
| Products & stock | `/products` (+ editor panel) | Stock tab → Stock levels segment |
| Exchange rate | header button | Home rate card → number pad sheet |

When building a screen, open the matching section in the prototype file, take a screenshot from the design canvas (Play mode), and compare side by side before calling it done.
