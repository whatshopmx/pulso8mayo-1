---
target: dashboard/labor
command: audit
total_score: 8
max_score: 20
rating: Poor (major overhaul)
p0_count: 2
p1_count: 8
p2_count: 9
p3_count: 5
timestamp: 2026-11-23T01-17-49Z
slug: app-dashboard-labor
detector_findings: 0
scope: >
  app/dashboard/labor/** (20 route files, 2,462 lines),
  components/labor/** (39 files, 18,131 lines),
  plus components/ui/{button,metric-card}, components/shared/{page-container,empty-state},
  app/globals.css, lib/utils.ts
---

# Audit — `dashboard/labor`

Technical quality audit (a11y, performance, responsive, theming, implementation
integrity). Not a design critique. Mode: **Operate**.

## Audit Health Score

| # | Dimension | Score | Key Finding |
|---|-----------|-------|-------------|
| 1 | Accessibility | 2 | Unlabeled date inputs, icon-only buttons without names, zero `aria-pressed`/`aria-current`, hover-only actions, 24–36px touch targets |
| 2 | Performance | 2 | Session refetched on every navigation per hook instance; 8 unbounded tables with no pagination; client-rendered pages where a server session already exists |
| 3 | Theming | 1 | 538 raw Tailwind palette utilities across 36 of 60 labor files; `statusBadgeClasses()` (the canonical helper) used 0 times; dark mode broken on 2 routes |
| 4 | Responsive Design | 2 | Weekly shift matrix is `grid-cols-[200px_repeat(7,1fr)]` inside `overflow-hidden` — unusable below ~900px; widespread `h-7`/`h-8` controls |
| 5 | Implementation Integrity | 1 | Fabricated approval requests rendered as real pending work; stats computed from a filtered list; dead props, dead ternary, duplicated branch scope |
| **Total** | | **8/20** | **Poor (major overhaul)** |

## Implementation Integrity Verdict

**FAIL.** The labor surface reads as coherent on the two screens that were
recently rebuilt (attendance, overtime) and as two or three different products
everywhere else. Verified evidence:

- **Fabricated data presented as live work** — `components/labor/labor-quick-action-drawer.tsx:163-231`.
  The drawer is titled "Panel de Aprobación Rápida" and, whenever a count is
  non-zero, renders exactly three hardcoded cards — "Turno adicional solicitado
  por supervisión de cocina para cubrir pico de fin de semana", "Intercambio
  entre Meseros", "Permiso Personal" — with no employee, no date, no approval
  action. It is the first interactive element on `/dashboard/labor`.
- **The canonical status helper is bypassed** — `statusBadgeClasses()` in
  `lib/utils.ts:41` is used by finance, sales, and dashboard KPI cards; it is
  used **0 times** in the entire labor surface, which instead hand-rolls
  `bg-emerald-500/15 text-emerald-700` etc.
- **Ten different page-title treatments** for the same role (`text-3xl
  font-bold tracking-tight` ×7, `text-2xl font-bold tracking-tight
  text-foreground` ×2, `text-xl …`, `text-2xl sm:text-3xl …`, `text-3xl
  font-bold`, …).
- **Branch scope is re-litigated per page** — a global `useBranch()` context and
  `components/shared/branch-scope-control.tsx` exist; 8 labor surfaces build
  their own `<Select>` instead, and only `payroll` and `weekly-shift-planner`
  read the global scope.
- Deterministic scan: `detect.mjs` returned **0 findings** on both the routes
  and `components/labor`. That is a false negative for the dominant defect here
  — raw Tailwind palette utilities are not a detector rule. Treat the detector
  result as "no banned patterns", not "clean".

## Detailed Findings

### P0 — Blocking

**[P0] Fabricated approval queue**
- **Location** `components/labor/labor-quick-action-drawer.tsx:163,195,223`
- **Category** Implementation Integrity
- **Impact** A manager with 12 pending approvals opens "Acción Rápida" (also
  bound to Alt+A / Cmd+A) and is shown invented requests with no employee, no
  timestamp, and no approve/reject control. It teaches the user that the queue
  is noise, and the only way out is a link to another page — so the "quick
  action" saves zero steps. On a compliance product this is a trust failure,
  not a cosmetic one.
- **Standard** Product principle 2 ("Nothing decorative. Every element serves a
  real operational purpose") and 4 ("One platform, one truth").
- **Recommendation** Either wire the drawer to `/api/approvals?status=PENDING`
  with real rows and inline approve/reject, or reduce it to the counts + a
  single link and delete the fake cards. Do not ship a middle state.
- **Suggested command** `$impeccable harden`

**[P0] Weekly shift matrix is unusable below ~900px**
- **Location** `components/labor/unified-shift-scheduler.tsx:1000-1041`
- **Category** Responsive Design
- **Impact** `grid-cols-[200px_repeat(7,1fr)]` sits inside `overflow-hidden`
  (the file has no `overflow-x-auto` at all). At 768px the seven day columns
  compress to ~50px each; at 390px the employee column alone consumes the
  viewport and the day grid is clipped with no scroll affordance. The page is
  `/dashboard/labor/schedule-builder`, and `ShiftCell` children are
  `truncate`d — so published shifts silently disappear from view. Owners on a
  tablet at the branch cannot read the week they are publishing.
- **Standard** WCAG 1.4.10 Reflow.
- **Recommendation** Wrap the grid in `overflow-x-auto` with `min-w-[860px]`,
  and offer a per-day stacked view under `md` (the existing `bulkMode` list is
  already close to that shape).
- **Suggested command** `$impeccable adapt`

### P1 — Major

**[P1] 538 raw palette utilities across 36 of 60 files**
- **Location** e.g. `unified-shift-scheduler.tsx` (53), `shift-assignment-bulk.tsx`
  (51), `weekly-shift-planner.tsx` (48), `shift-assignment.tsx` (45),
  `app/dashboard/labor/documents/page.tsx` (36), `aguinaldo-card.tsx` (31),
  `overtime-dashboard.tsx` (26), `approvals/page.tsx` (10)
- **Category** Theming
- **Impact** These colors ignore `--success/--warning/--info/--destructive`, so
  they do not follow brand, do not adapt to dark mode, and drift from the
  finance/sales modules that do use tokens.
- **Standard** DESIGN.md "The One Voice Rule", "Flat-By-Default Rule".
- **Recommendation** Replace with `statusBadgeClasses()` for badges and
  `bg-success/10 text-success-text`, `text-warning-text`, `text-info`,
  `text-destructive` for text. Highest-value single commit in this audit.
- **Suggested command** `$impeccable colorize`

**[P1] Dark mode broken on `/dashboard/labor/documents` and `/dashboard/labor/approvals`**
- **Location** `documents/page.tsx:97-250` (`bg-red-50`, `bg-orange-50`,
  `bg-blue-50`, `bg-green-50`, `text-*-900`), `approvals/page.tsx:51-96`
  (`bg-red-100`, `bg-blue-100`, `bg-green-100`, `bg-purple-100`,
  `bg-orange-100`)
- **Category** Theming
- **Impact** 0 occurrences of `dark:` in either file. In dark mode these become
  bright pastel slabs on a `oklch(0.18)` page — the two most "bureaucratic"
  screens in the module are also the two that look broken, exactly the
  anti-reference PRODUCT.md forbids.
- **Recommendation** Delete the palette blocks in favor of tonal layering
  (`bg-muted/40`, `bg-card`, `border-border`) + a single semantic accent per
  item.
- **Suggested command** `$impeccable colorize`

**[P1] `text-yellow-600` fails contrast at 2.94:1**
- **Location** `app/dashboard/labor/documents/page.tsx:121,124`
  ("Pendientes" KPI, `text-2xl font-bold`),
  `components/labor/approval-manager.tsx:250`,
  `components/labor/vacation-manager.tsx:298`,
  `components/labor/lft-conflict-validator.tsx:131`
- **Category** Accessibility
- **Impact** Measured `#ca8a04` on `#ffffff` = **2.94:1**. AA large text needs
  3:1, so this fails even at 24px bold. These are the counts a manager is told
  to act on.
- **Standard** WCAG 1.4.3.
- **Recommendation** Use `text-warning-text` (`oklch(0.48 0.13 80)`) = 6.61:1,
  already defined in `globals.css` for exactly this case.
- **Suggested command** `$impeccable colorize`

**[P1] Hover-only actions are unreachable on touch and keyboard**
- **Location** `components/labor/unified-shift-scheduler.tsx:1071,1084`
  (`opacity-0 group-hover/cell:opacity-100` on the "Añadir" button — no
  `focus:` variant), `components/labor/shifts/ShiftCell.tsx:110`
  (`{isHovered && <DropdownMenu>…}` — the actions menu is not in the DOM at all
  until `onMouseEnter` fires)
- **Category** Accessibility
- **Impact** On a tablet there is no hover: the per-cell "Añadir turno"
  affordance and the edit/duplicate/delete menu are permanently invisible. By
  keyboard the menu does not exist. The primary scheduling actions of the
  module are mouse-only.
- **Standard** WCAG 2.1.1 (Keyboard), 1.4.13 (Content on Hover).
- **Recommendation** Render the menu unconditionally, hide at rest with
  `opacity-0` + `group-hover:opacity-100 group-focus-within:opacity-100`, and
  add `focus-visible:opacity-100`. On touch (`@media (hover: none)`) show at
  full opacity.
- **Suggested command** `$impeccable harden`

**[P1] Cmd+A is hijacked globally**
- **Location** `components/labor/labor-quick-action-drawer.tsx:44-52`
- **Category** Accessibility / Interaction
- **Impact** `(e.metaKey || e.altKey) && key === 'a'` → `preventDefault()` on
  `window` with no target check. It fires while typing in any input on
  `/dashboard/labor`, so Cmd+A stops selecting text — a platform expectation
  broken on the page where managers type rejection reasons.
- **Standard** WCAG 2.1.4 (Character Key Shortcuts) is not violated (modifier
  used), but the browser/OS contract is.
- **Recommendation** Bail when `document.activeElement` is an input, textarea,
  select, or contenteditable, and drop the `metaKey` branch.
- **Suggested command** `$impeccable harden`

**[P1] Dark-mode contrast failures from raw `dark:` palette pairs**
- **Location** `text-blue-600` on `--card` dark = **3.14:1**, `text-red-600`
  = **3.36:1**, `text-purple-600` = **3.01:1**
  (`clock-in-map.tsx`, `overtime-dashboard.tsx` badges, ShiftCell danger menu)
- **Category** Theming / Accessibility
- **Impact** Icons and small text below 4.5:1 in the dark theme. `text-red-600`
  is the delete action in `ShiftCell`.
- **Recommendation** Same fix as the palette migration.
- **Suggested command** `$impeccable colorize`

**[P1] Branch scope is not one truth**
- **Location** local selectors in `attendance-dashboard.tsx:358`,
  `break-management-dashboard.tsx:57`, `propinas/page.tsx:66`,
  `geolocation-client.tsx:55`, `unified-shift-scheduler.tsx`,
  `employee-document-manager.tsx`, `recurring-shift-builder.tsx`
  vs `useBranch()` only in `payroll/page.tsx:81` and
  `weekly-shift-planner.tsx:109`
- **Category** Implementation Integrity
- **Impact** `/dashboard/labor` computes its four KPI cards from
  `tenant.branchId` server-side; the user then picks another branch on
  `/dashboard/labor/attendance` and every downstream number changes. Two
  sources of scope on one module is how an owner stops trusting the dashboard.
- **Recommendation** Adopt `BranchScopeControl` for every labor route; delete
  the local `<Select>`s.
- **Suggested command** `$impeccable distill`

**[P1] Touch targets below 44px throughout**
- **Location** `h-7` segmented presets `attendance-dashboard.tsx:381-441`;
  `h-6 w-6` / `h-7 w-7` icon buttons in `ShiftCell.tsx:111`,
  `unified-shift-scheduler.tsx:789,796,1187`, `holiday-calendar.tsx:206,215`;
  `Button size="sm"` = 32px, default = 36px
- **Category** Responsive / Accessibility
- **Impact** 24–28px targets on the shift grid and calendar navigation. Kitchen
  tablets are used standing, often gloved.
- **Standard** WCAG 2.5.8 (AA minimum 24px — met literally, but 2.5.5 /
  platform guidance is 44px).
- **Recommendation** Floor interactive controls at 40px on `md+`, 44px on
  touch; keep `h-7` only for inline text links.
- **Suggested command** `$impeccable adapt`

### P2 — Minor

**[P2] Unlabeled custom date inputs**
- **Location** `attendance-dashboard.tsx:443-461` — two `type="date"` inputs
  separated by a literal `<span>a</span>`, no `<Label>`, no `aria-label`.
- **Category** Accessibility · **Standard** WCAG 1.3.1, 3.3.2
- **Fix** `<Label className="sr-only">Fecha inicial / Fecha final</Label>` or
  `aria-label`.

**[P2] Selection state of hand-rolled segmented controls is invisible to AT**
- **Location** `attendance-dashboard.tsx:381-441` — active preset is indicated
  only by `bg-background text-foreground font-semibold`.
- **Category** Accessibility · **Standard** WCAG 4.1.2
- **Fix** `aria-pressed={datePreset === "hoy"}` on each button, or use the
  existing `Tabs`/`ToggleGroup` primitive. The whole labor surface contains **0**
  `aria-pressed` / `aria-current` / `aria-selected`.

**[P2] Icon-only buttons without accessible names**
- **Location** `holiday-calendar.tsx:206,215` (prev/next month),
  `attendance-report.tsx:599,608`, `leave-calendar.tsx:133,142`,
  `schedule-calendar.tsx:346,353`. 26 `size="icon"` buttons, 23 `aria-label`s
  in the whole surface — several `title` attributes are doing the job instead.
- **Category** Accessibility · **Standard** WCAG 4.1.2
- **Fix** `aria-label="Mes anterior"` etc.

**[P2] Correctness: pending KPI is computed from the filtered list**
- **Location** `components/labor/approval-manager.tsx:95-120,233-280`
- **Category** Implementation Integrity
- **Impact** On the default "Pendientes" tab, `fetchApprovals` requests
  `?status=PENDING`, then `fetchStats` derives `approved: 0`, `rejected: 0`
  from that same array. The panel reports "Aprobados 0 · Rechazados 0" even
  when history exists. Users read a zero as a fact.
- **Fix** Fetch counts from a stats endpoint (the code comment already admits
  it is missing), or label the block "En esta vista".

**[P2] `status` is always "Calculado"**
- **Location** `app/dashboard/labor/propinas/page.tsx:141-145` — the badge
  hardcodes `Calculado` and ignores `item.status: "CALCULATED" | "DISBURSED"`.
- **Category** Implementation Integrity
- **Impact** A disbursed tip pool is displayed as merely calculated — the exact
  distinction the auditable-tips feature exists to make (LFT Art. 346).

**[P2] Duplicate session fetches per navigation**
- **Location** `hooks/use-session.ts:46-63` — every `useRequireRole` instance
  refetches `/api/auth/get-session` on each pathname change and every 5 min.
  Nine labor routes each mount their own instance.
- **Category** Performance
- **Impact** Redundant auth round-trips on the critical navigation path; each
  cold navigation costs an extra blocking request before the page paints.

**[P2] Blank screen instead of a loading state**
- **Location** `return null` in `approvals`, `attendance`, `breaks`,
  `overtime`, `schedule-builder`, `shift-changes`, `shifts`, `vacations`
- **Category** Performance / UX
- **Impact** White page flash on every visit; `MetricCardSkeleton` and
  `components/shared/skeletons.tsx` already exist and are unused here.
  `vacations/page.tsx:18` also returns `null` when `companyId` is missing,
  where `/dashboard/labor` correctly renders an `EmptyState`.

**[P2] Eight tables render every row**
- **Location** `approval-manager`, `overtime-dashboard`, `overtime-approval-list`,
  `shift-change-request-list`, `vacation-manager`, `employee-document-manager`,
  `break-management-dashboard`, `aguinaldo-card`
- **Category** Performance
- **Impact** Only `attendance-report.tsx` has a page-size / pagination. A chain
  with 15 branches and 400 employees pulls the full invoice/history set into
  one DOM tree.
- **Fix** Reuse the `attendance-report` pagination pattern.

**[P2] Six-up KPI grid at `md`**
- **Location** `break-management-dashboard.tsx:200` — `grid-cols-2 md:grid-cols-6`
- **Category** Responsive Design
- **Impact** At 768px each card is ~105px wide carrying an
  `uppercase tracking-wider` label like "Advertencias" — wrapped to two lines
  next to a 24px number. Also hand-rolled `Card`s rather than `MetricGrid`.
- **Fix** `grid-cols-2 lg:grid-cols-3 xl:grid-cols-6`, or `MetricGrid columns={5}`.

### P3 — Polish

- **[P3] Dead props** `ApprovalManager({ companyId, userRole })` —
  `approval-manager.tsx:73`; both destructured, neither used, and the page
  passes `string | undefined` into `string` (silent under `strict: false`).
- **[P3] Dead ternary** `geolocation-client.tsx:76` —
  `status: x ? "ON_TIME" as const : "ON_TIME" as const`.
- **[P3] Two money formatters** `propinas/page.tsx:52` reimplements
  `formatMXN` locally while `formatCents` from `lib/utils` is the module
  standard used by `payroll`.
- **[P3] Non-operational info slabs** `documents/page.tsx` renders three
  static cards ("Documentos Obligatorios por Ley", "Documentos Adicionales
  Recomendados", "Importancia del Cumplimiento Documental") — ~120 lines of
  prose between the KPIs and the actual manager. Same pattern in
  `approvals/page.tsx` ("Tipos de Aprobación" legend), `holidays/page.tsx`
  ("Información Importante"), `shift-changes/page.tsx` (two "Para Empleados /
  Para Supervisores" cards). This is the bureaucratic register the brief
  forbids.
- **[P3] `<summary>` icon hugs its text** — `app/dashboard/labor/page.tsx:291`
  and `:330`: `<CheckSquare/>Revisar horas e incidencias` with no gap class.
- **[P3] Shadows** 9 uses of `shadow-sm`/`shadow-md` on resting surfaces
  (`shift-scheduler.tsx:156,177`, `unified-shift-scheduler.tsx:783`,
  `ShiftCell.tsx:87` hover) against "Flat-By-Default".

## Patterns & Systemic Issues

1. **Raw-palette theme layer** — 538 utilities / 36 files. Not one-off: it is
   the default idiom of the older half of `components/labor/`. It is also why
   the two contrast failures and the dark-mode break exist.
2. **Two generations of component code in one module.** `attendance-dashboard`
   + `attendance-report` + `overtime-dashboard` are the new generation (sr-only
   data tables, `aria-label`ed chart regions, quincena presets, `useMemo`,
   pagination, no gradients). `shift-scheduler`, `schedule-builder`,
   `shift-assignment*`, `weekly-shift-planner` are the old one (raw palette,
   hover-only affordances, no pagination, hand-rolled KPI cards). They are
   reachable from the same hub.
3. **Re-implemented instead of adopted.** `statusBadgeClasses()`,
   `MetricCard`/`MetricGrid`, `BranchScopeControl`, `EmptyState`,
   `PageContainer`, `formatCents`, `recordToCSV` all exist; the labor surface
   uses each of them inconsistently or not at all.
4. **Static prose standing in for product.** Five routes carry "how this works"
   explainer cards. Copy that explains a mechanism is a symptom of a mechanism
   that does not explain itself.

## Positive Findings

- **Chart accessibility in `attendance-dashboard.tsx` is genuinely good** —
  every Recharts block is `aria-hidden` with a `sr-only` `<table>` carrying a
  `<caption>` and `scope="col"` headers (lines 650-700+), and the region is
  `role="region"` + `aria-label` + `tabIndex={0}`. Rarer than it should be.
- **`prefers-reduced-motion` is handled with intent** — `app/globals.css:220`
  shortens everything to `0.01ms` *but explicitly preserves spinners and
  `[aria-busy="true"]` indicators* at 1.5s. That is the correct reading of the
  requirement, not the usual global kill-switch.
- **The token system is not the problem.** Measured contrast for the semantic
  tokens: `foreground/bg` 19.44, `muted-foreground` 6.00, `primary` 6.01,
  `success-text` 6.08, `warning-text` 6.61, `dark-muted-foreground` 5.37,
  `dark-success-text` 9.12 — all AA or better. Every contrast failure in this
  report comes from code that ignored the tokens.
- **No gradients, no glassmorphism, no blur, no `will-change`** anywhere in the
  60 labor files — the banned-pattern surface is clean, and `detect.mjs`
  agrees (0 findings).
- **`useMemo` discipline is solid** where it matters: `attendance-dashboard`
  memoizes all six derived datasets; `attendance-report` memoizes filtering and
  pagination.
- **`payroll` has real LFT/Mexico domain modeling** — quincena presets, a
  blocking pre-stamp audit gate that the button state enforces *and* a keyboard
  guard re-checks (`handleRunPayroll`), `text-warning-text` via semantic
  classes, `parseCivilDate` to dodge timezone drift. This is the module's
  quality ceiling and the pattern the rest should follow.

## Recommended Actions

1. **[P0] `$impeccable harden`** — kill the fabricated approval cards in
   `labor-quick-action-drawer.tsx` and fix the Cmd+A hijack (same file).
2. **[P0] `$impeccable adapt`** — make the weekly matrix scrollable
   (`overflow-x-auto` + `min-w`), stacked by day under `md`; raise touch
   targets to 44px on touch.
3. **[P1] `$impeccable colorize`** — migrate all 538 raw palette utilities to
   semantic tokens + `statusBadgeClasses()`; this simultaneously fixes
   `text-yellow-600` 2.94:1, the three dark-mode text failures, and the two
   dark-mode slabs.
4. **[P1] `$impeccable harden`** — unconditional rendering + `focus-within` for
   the shift menu and "Añadir" button; `aria-pressed` on segmented controls;
   `aria-label`/`<Label>` on the unlabeled date and icon controls.
5. **[P1] `$impeccable distill`** — one branch scope via `BranchScopeControl`,
   delete the eight local selectors.
6. **[P2] `$impeccable harden`** — honest stats in `approval-manager`, real
   `DISBURSED` state in `propinas`, skeletons instead of `return null`,
   pagination for the eight unbounded tables.
7. **[P2] `$impeccable layout`** — six-up KPI grid, ten title treatments, five
   static explainer slabs.
8. **[P3] `$impeccable polish`** — dead props/ternary, duplicate formatter,
   `<summary>` spacing, residual shadows.

> You can ask me to run these one at a time, all at once, or in any order you prefer.
> Re-run `$impeccable audit` after fixes to see the score improve.
