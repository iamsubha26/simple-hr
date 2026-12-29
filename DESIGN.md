# DESIGN.md — Executive Daylight Ledger Aesthetic

## Visual Philosophy
**Calm, high-trust financial ledger.** Payroll software handles people's livelihoods—every figure must feel exact, readable, and calm. Designed for long monthly reconciliation sessions without eye fatigue.

## Color System (WCAG 2.2 AA Compliant)
- **Canvas Background:** `#F7F8FA` (soft cool paper)
- **Surface / Card:** `#FFFFFF` with crisp `1px solid #E2E6EC` hairline border (no heavy drop shadows)
- **Primary Ink:** `#111827` (slate-900, contrast > 15:1 on white)
- **Secondary Ink:** `#4B5563` (slate-600, contrast > 7:1 on white)
- **Muted Label:** `#6B7280` (slate-500, used only for >= 12px secondary metadata)
- **Primary Accent:** `#0F5132` (deep forest ledger green — trust, payroll, accuracy)
- **Accent Hover:** `#0A3622`
- **Accent Tint:** `#E8F3EE` (active nav, subtle highlights)
- **Semantic Status:**
  - `PASS / Paid / Present`: `#0F5132` on `#E8F3EE`
  - `WARN / Late / Half-Day`: `#92400E` on `#FEF3C7`
  - `RISK / Absent / Hold / Reject`: `#991B1B` on `#FEE2E2`
  - `INFO / Leave / Sync`: `#1E40AF` on `#DBEAFE`

## Typography
- **UI Sans:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif` (zero external font CDN dependency — works 100% offline!)
- **Numeric / Ledger:** `font-variant-numeric: tabular-nums;` strictly applied to all rupee amounts (`₹`), employee counts, hours, dates, and QA scores.
- **Scale:** Page Title `24px / 700`, Section Heading `16px / 650`, KPI Value `28px / 700`, Body `14px / 400`, Table Header `12px / 600 uppercase`, Table Cell `13.5px / 400`.

## Layout & Spacing
- Left persistent navigation rail (`240px` fixed on desktop, collapsible on narrow screens).
- Single clean top status bar showing External Drive Isolation status (`External Only`), PostgreSQL status, and QA/QC Gate badge (`>= 95/100`).
- Grid spacing: `24px` outer page padding, `16px` card gutters, `18px–20px` internal card padding.
- Tables: sticky headers, subtle row hover `#F3F5F8`, right-aligned numeric columns, left-aligned text columns.

## Anti-Slop Prohibitions (Enforced by `pbakaus/impeccable`)
- No purple/violet/indigo AI gradients.
- No glowing dark-mode neon borders.
- No glassmorphism blur layers over critical financial tables.
- No nested cards inside cards inside cards.
- No emojis cluttering payroll tables (use crisp text badges and clean geometric indicators).
