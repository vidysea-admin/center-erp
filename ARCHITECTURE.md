# Center Management ERP — Architecture Map

> **Anti-drift map. Read this BEFORE editing to locate existing code and edit it in place.**
> Next.js 16 App Router · Mongoose 9 · Auth.js v5 · `basePath: /erp` · live at https://www.vidysea.com/erp
> 189 `.ts/.tsx` files, ~30,000 lines under `src/`. Release marker: `src/lib/version.ts`.
>
> **The one rule this document exists to enforce:** before you add a file, a constant, or a helper,
> search this map for the concept. It almost certainly already exists, and this codebase's bug history
> is overwhelmingly *"the second copy did not get the fix."* §3 is the list of second copies.
>
> Created 2026-08-18 by `/anti-drift` (checker). Keep it current — a stale map is worse than none.

---

## 1. Modules → responsibilities

### 1.1 `src/lib/rules.ts` — the business-rule engine (~2,300 lines)

The single server-side home of every numbered rule. **Never re-implement any of these in a route or a
page.** It imports models, so client components can't import it — client-safe extracts live in
`slot-rules.ts`, `candidate-journey.ts`, `validate.ts`, `trainer-select.ts`.

| Area | Key exports (line) | Governs / throws |
|---|---|---|
| Location gate | `assertLocationOperational` (21) | **Rule 1** — blocks activity at On Hold/Stopped/Closed centres. `HALTED_LOCATION_STATUSES` private at :19 |
| Scope (Rule 38) | `assertBatchInScope` (52) · `assertMemberInScope` (65) · `assertTrainerInScope` (93) · `assertTrainerDocInScope` (85) · `assertTrainerDocDeleteInScope` (104) · `assertResultInScope` (1408) | 403 out-of-scope. Doc **delete** is deliberately narrower than doc read/upload |
| Trainer identity | `trainerForLogin` (35) | The ONE place a login becomes a Trainer (link → email → self-heal) |
| Scheme hours | `minAttendancePctForScheme` (121) · `assessmentHoursBar` (2000) · `requiredAssessmentHours` (1983) | QA-093/119 — scheme master's absolute hours win |
| Dates | `addDays` · `dayStart` · `parseSheetDate` (166) · `istToday` · `dayKey` · `dayRange` | **Rule 53** · `istToday()` is THE definition of "today" · §3.4: a SECOND `parseSheetDate` lives in `field-catalog.ts`, wires pinned (QA-1103) |
| Planning | `computePlannedEnd` · `capacitySummary` · `planBatchBackward` · `planArtifact` · `nextBatchCode` · `createBatchWithCode` | **Rule 15**; codes `CENTRE-PROGRAMCODE-NN`, the number **derived from the batches on record** (`counters` no longer governs them, -225). `createBatchWithCode` is the ONLY place a batch is written — the code is minted after validation |
| Trainer booking | `assertSlotWithinGuidelines` · `assertTrainerAvailableForBatch` · `trainerBookingWarnings` · `deriveTrainerStatus` · `assertRoomFreeForBatch` | **Rules 10–14** · QA-144 `max_daily_hours` |
| Roster | `rosterOnDate` · `activeRoster` · `addMemberChecked` (400) · **`joinRefusalFor` · `assertBatchJoinable` · `assignCandidateToBatch`** (the shared join rule of all three staff doors, -325, §3.1) · `updateEnrollment` · `dropMemberChecked` | **Rules 20–26, 48, 54** |
| Batch lifecycle | `batchReadiness` (543) · `activateFromEvidence` (605) · `transitionBatch` (639, edge `switch` at :650) | **Rules 16–19, 47, 52** |
| Daily log | `validateDailyLog` · `createDailyLogChecked` · `canEditDailyLog` | **Rules 27–32, 51, 53** |
| Health | `attendanceGap` · `missingLogStreak` · `batchHealth` · `settlementStage` · `missingLogQueue` | **Rules 31, 33** |
| Results | `summarizeResults` · `recomputeClosureAggregates` (1067) · `settleCertificatesFromFiles` · `deriveCompletion` (1138) · `upsertCandidateResult` · `upsertCandidateCertificate` (1301) · `bulkMarkResults` | **Rules 41–47** + **DEC-4** + **DEC-6**. `CERT_FLOW` at :1240 |
| Closure / money | `upsertClosureChecked` · `updateInvoiceChecked` · `assertCostEntryValid` · **`validateCostEntryInput` · `assertFilableCostHead`** (the new-cost-entry checks, shared by POST /api/costs and the raiser's edit of a Pending request, -352, §3.0i) | **Rules 34–37, 43, 46, 52** |
| Trainer pipeline | `MANDATORY_TRAINER_DOCS` (1788) · `TRAINER_FLOW` (1792) · `trainerDocSummary` · `transitionTrainer` (1833) | **Rules T2–T8** — T2 docs (:1882) · T3 vacancy (:1885) · T4 remarks (:1899) · T5 TR ID (:1938) · T6 drop reason · T7 assigned-batch · T8 bypass (:1847) |
| Attendance hours | `memberAttendedHours` · `eligibilityVerdict` (2069) · `courseIsFinished` | Six states incl. `"trainer"`, which it never returns — the grid constructs it |
| Readiness rollup | `NOMINATED_STATES` · `trainerCountsFor` · `mappingReadinessBulk` · `mappingReadiness` | Counts are DERIVED, never stored |

### 1.2 `src/models/index.ts` — schemas + the enum catalogue (~1,170 lines)

**Every exported const list here is a source of truth.** Where a UI hardcodes the same strings, that
pairing is listed in §3.

**This file also carries BEHAVIOUR, and only in one place** (QA-1502, 2026-08-27). `LocationSchema`
has two pieces of middleware beside it — a `pre("save")` and a `pre([...update])` — that (a) advance
the `spoc_gen` / `principal_gen` / `cluster_head_gen` counters whenever the matching `*_name` field
is set to a different value, (b) advance each `contacts[].gen` (QA-1516, 2026-08-27) whenever THAT
row's own `name` changes — read by re-fetching the document's pre-write `contacts` by `_id`, because
a whole-array reassignment (`Object.assign(existing, {contacts:[...]})`, what `crud.ts`'s PATCH
always does) recasts every element into a brand-new subdocument and destroys the `isModified`/`isNew`
trail `isModified` normally relies on — and (c) refuse a `contacts[]` array with two entries sharing
one `_id`. All three exist because a plan link's identity (`recipientKey()` in `lib/rules.ts`) is
built from a ref (a named slot OR a `contact:<id>`) + that ref's generation + an occupant snapshot +
the centre, and for five releases the counter was maintained by every write path *remembering* to
call a helper — two shipped routes did not (`sync.ts` "Apply value", `sheet-changes/[id]/revert`),
and a real person's live link died each time; QA-1516 found the same disease one ref-kind lower:
`contact:<id>` refs had no generation at all; `slotGeneration()` in `rules.ts` returned a hardcoded
`0` for every one of them, so a retyped contact row (same `_id`, a different human) collapsed the
two-signal scheme to one signal for exactly the part of the recipient audience an Admin can freely
add to. `SLOT_OCCUPANT_FIELDS` and `slotGenerationBumps()` therefore live HERE, not in `rules.ts`
(which imports this module and so cannot be imported by it); `rules.ts` re-exports both names, so
there is one definition and every caller is unchanged. The **one** remaining explicit caller is
`admin/avpl-rebase/route.ts`, whose upsert goes through the raw driver collection and can never
reach Mongoose middleware — it says so at the call site. (`scripts/seed-rpl.mjs` is a second such
raw-driver writer of `spoc_name`/`cluster_head_name`, not this fix's concern — QA-1515.)

Key enums: `TRAINER_PIPELINE` (:26) · `TRAINER_DOC_TYPE` (:42) · `SCHEME` · `LIFECYCLE_STATUS` ·
`ASSESSMENT_RESULT` · `CERTIFICATE_STATUS` (:65) · `BATCH_STATUS` (:68) · `ENROLLMENT_ISSUE` (:70) ·
`CANDIDATE_DOC_TYPE` (:310) · `EDUCATION_LEVEL` (:340) · `SIDH_STATUS` · `GOVT_MATCH_STATUS` ·
`USER_ROLE` · `MAIL_STATUS` · `PUBLIC_TOKEN_PURPOSE`.

Models exported ~:1110–1167: `Program, Location, Room, Trainer, TrainerDocument, TrainerRequest,
Candidate, Batch, BatchMember, DailyLog, GovtAttendanceImport, GovtAttendanceRow, Closure,
CandidateResult, Invoice, CostEntry, SyncSource, SheetChange, TabMapping, WorkbookSnapshot,
WorkbookChange, PublicToken, Feedback, FollowUpAction, User, RolePermission, Notification, MailLog,
StoredFile, ApprovalRule, ApprovalRequest, AuditLog, Scheme, JobRole, CandidateDocument, Defaults` …

**`DefaultsSchema` (:1030) is strict and silent** — a knob added to the PUT whitelist and to
`DEFAULT_VALUES` but not to this schema is dropped by `$set` with no error. Shipped twice.

### 1.3 `src/lib/` — one line each

| File | What it is |
|---|---|
| `authz.ts` | `HttpError` · `requireUser` · `requireRole` · `requireEdit` · `locationFilter` · **`apiHandler`** — the server error chokepoint (HttpError→`plain()`, E11000→409, Cast→404, Validation→400) |
| `roles.ts` | **The one definition of "the Operations team" and of "always scoped"** (`OPS_TEAM`, `ADMIN_OPS`, `isOpsTeam`, `isAdminOrOps`, `ALWAYS_SCOPED_ROLES`) plus `alertRoles` (centre-tied alerts also reach that centre's Center Managers) and `centerManagerScopeError` (a Center Manager needs >= 1 centre). Dependency-free so server routes, client screens and `authz.ts` all import it. |
| `permissions.ts` | `PERMISSIONS` (**21 keys** — QA-904 added `candidates.delete` / `trainers.delete` / `batches.delete`; QA-1825 added `finance.view` / `finance.approve`; QA-1838 **retired `invoices.manage`**, which gated nothing once the invoice book moved to `finance.view`) · `DEFAULT_ROLE_PERMISSIONS` · `hasPermission` · `requireView` · `requirePerm` · **`requireFinance`** (the door rule) · **`NO_ADMIN_BYPASS`** (the key rule) · **`INVOICE_MONEY_FIELDS` + `maskInvoiceMoney` / `maskInvoiceMoneyList` / `maskMoneyInAuditRow`** (the field rule). Deny wins; Admin bypasses **every key except `NO_ADMIN_BYPASS`** (§3.2d) |
| `crud.ts` | `collectionRoutes` / `itemRoutes` / `pick` — the REST factory. **`CrudConfig.fields` IS the write whitelist** |
| `validate.ts` | **`canonicalPhone` · `phoneError` · `emailError` · `canonicalAadhaar` · `aadhaarError`** — THE write-time canon for phone/email/Aadhaar. Client-safe (imports nothing — §3.0) |
| `duplicates.ts` | `normalizePhone` (deliberately LOOSE compare key — a different job) · `findDuplicateCandidates` (Rule 7, advisory) |
| `user-copy.ts` | **`plain(msg)`** — strips `Rule 45` / `DEC-6` / `QA-142` / `Rule T3` from anything a user reads |
| `version.ts` | `RELEASE` · `RELEASE_NOTE_CURRENT` · private `RELEASE_NOTE_ARCHIVE`. **Must stay ASCII** |
| `base-path.ts` | `BASE_PATH = "/erp"` — must match `next.config.ts` |
| `client.ts` | `api()` fetch wrapper (prefixes BASE_PATH) · `fmtDate` · `fmtDT` (IST) · `pipelineLabel` |
| `mailer.ts` / `sms.ts` | `sendMail` / `sendSms` — never throw, ALWAYS write a MailLog row (channel email/sms) |
| `messaging.ts` | Pure link builders: `tenDigits` · `waLink` · `smsLink` · `bulkSmsCsv` |
| `storage.ts` | Evidence adapter (GCS → Drive → local) · `putFile` · `getFileStream` · `ALLOWED_UPLOAD_EXT` · `storageHealth` |
| `upload.ts` | Client side: `compressImage/Video` · `uploadResumable` · `uploadWithRetry` · offline queue |
| `govt-attendance.ts` | `parseGovtAttendance` · `isTrainerRow` · `matchGovtRows` · `reconcileAgainstLogs` · `hhmmssToMinutes` |
| `sync.ts` / `workbook.ts` / `tab-mapping.ts` / `field-catalog.ts` | The sheet ingest stack. **`sourceAllowed()` in `workbook.ts` is the single-truth OneDrive policy — in code, not prose.** **`classifyChange()` in `sync.ts` is the single truth for which Sync-Inbox action fits which row** — the apply switch refuses THROUGH it (`verdictFor`) and `GET /api/sheet-changes` ships its verdicts to the drawer, so an offered option and a refusal cannot disagree (QA-946). 2026-08-31: the client added a SECOND govt-portal login to the same workbook (AEBAS biometric attendance — `mobile_otp`/`aebas_link`/`aebas_id`/`aebas_password`), captured at both `Location` and `LocationTarget` level like `tc_id` (unlike `tc_password`, which stays centre-only). `aebas_password` is masked the SAME way `tc_password` is, in all three places at once: `SECRET_FIELDS` (`api/locations/route.ts`), `AUDIT_SECRET_FIELDS` (`lib/audit.ts`), `SHEET_CHANGE_SECRET_FIELDS` (`lib/sync.ts`) — plus a fourth: `api/locations/[id]/targets/route.ts`'s GET now reuses `maskLocationSecrets` too, since that door has no role gate of its own and would otherwise leak the per-job-role password to every reader with location scope. A field belonging to this secret class that is added in only some of these four places is exactly the ARCHITECTURE section 3 disease. |
| `alerts.ts` | `evaluateAlerts()` — 10 dedup'd notification rules |
| `rate-limit.ts` | `clientKey` · `rateLimit` · `phoneChallengeGate` (SMS toll-fraud) |
| `safe-fetch.ts` | SSRF guard: `assertPublicUrl` · `safeFetch` · `internalFileToken` |
| `slot-rules.ts` · `candidate-journey.ts` · `trainer-select.ts` | Client-safe extracts of rules the UI also needs |

### 1.4 `src/app/api/**` — route families

- **CRUD-factory:** `candidates`, `locations`, `programs`, `rooms`, `sync-sources`, `trainer-requests`, `trainers` (+ their `[id]`) — all via `crud.ts`, which supplies authz + permissions + audit for free.
- **Batches:** `transition`, `complete`, `members`(+`bulk-enroll`), `logs`, `attendance`, `results`, `closure`, `certificates`, `invoice`, `milestones`, `plan`, `feedback`, `link-portal-ids`.
- **Candidates:** `assign`, `check-duplicate`, `import`, `template`, `export-sidh`, `[id]/drop`, `[id]/results`, `[id]/documents`.
- **Trainers:** `import`, `quick-invite`, `[id]/transition`, `[id]/documents`, `[id]/create-login`, `open-positions`.
- **Govt attendance:** `govt-attendance`, `[id]`, `[id]/rows/[rowId]/match`.
- **Sheet/sync:** `sheet-changes`, `sync-sources/[id]/{run,snapshots,tab-mappings}`, `workbook-changes`, `mapping/readiness`.
- **Files:** `upload`, `upload/{intent,complete,abort}`, `files/[name]`.
- **Admin/system:** `defaults`, `users`, `permissions`, `master-lists/[list]`, `approvals`, `notifications`, `audit/*`, `home`, `invoices`, `costs`, `test-email`, `test-storage`.
- **Reporting (Karunn sir's two, -170/-171/-174):** `reports/rollup` + `reports/rollup/export` (QA-398/QA-441) · `plan-tracker` + `plan-tracker/export` (QA-399/QA-526) · `plan-batch` (the standalone backward planner, `?start=&location=&program=&trainer=`).
  **Each screen and its export MUST read the same function** — `reportRollup` and `planTrackerRows` in `rules.ts`. An export that recomputes is an export that eventually disagrees, and then nobody can say which one is the report. If you change either function, both doors move together; there is no second copy to update, and there must never be one.
  **`reportRollup` ships four things beyond the rollup itself (QA-1074, -245):** `detail[]` — one entry per `LocationTarget` row, pushed inside the SAME loop that sums the cells, so `sum(detail[k]) === total[k]` holds by construction and the drill-down panel cannot disagree with the tile that opened it (pinned in `scripts/e2e.mjs`); `measured_at`, because the screen is a snapshot and used to render exactly like a live figure; `sync_gap`, which counts pending sheet changes **through `targetRowField()` imported from `lib/sync.ts`** — never a local list — so it reports what can actually move a figure rather than how full the inbox is; and `labels: REPORT_LABELS`. **`REPORT_LABELS` is the ONE place the seven measures are named** (`Total Target` · `Approved Target` · `Pending Target` · …). It travels in the payload because the report page is `"use client"` and cannot import `rules.ts`, and it is read by three surfaces: the tiles, the table's Grand Total headers, and the Excel workbook's info tab. **The Excel DATA sheet's headings are frozen** on Umesh's explicit instruction (the workbook is treated as a duplicate of the client's own sheet) — a `check-user-copy.mjs` pin fails if any of them is renamed, and the new vocabulary lives on the "where the numbers come from" tab instead. `centreVerdict()`'s words are untouched by that renaming, because they are written straight into that sheet's `Status` column.
  **Planning-tab figures and the "Recently approved" strip (mtg-b1, R3 + R1a, QA-2864/2865).** One `rules.ts` function each, read by the API and the screen (and the plan-tracker Excel): `planGap()` is the one definition of a batch's shortfall (`max(0, target - mobilised)`, so an over-filled batch cannot cancel another's gap); `planTrackerRows` rows now carry `target` (= `Batch.target_size`), `mobilised` (= `mobilization.count`, one map, never counted twice) and `gap`; `planTrackerSummary()` + `istWeekRange()` build the tiles above the Planning tab (`GET /api/plan-tracker` returns `{rows, summary}`; the batches page computes nothing; its own `NOT_STARTED` literal is pinned by `check-user-copy.mjs` and must equal `PLANNING_TAB_STATUSES`, which the suite pins through `summary.statuses`); "this week" is Monday 00:00 IST to next Monday 00:00 IST compared as instants, never through the process zone. `recentlyApprovedTargets()` serves `GET /api/reports/recently-approved?days=N` (default 7, cap 90) with `locationFilter(user)` as its scope exactly as `reportRollup`; "approved" is `tcVerdict()`. **`LocationTarget.tc_status_changed_at` is written in ONE place - the `LocationTargetSchema` `findOneAndUpdate`/`updateOne` middleware in `models/index.ts` - and only when the normalised `tc_status` really changes**, so no writer has its own copy of the stamp and a sync re-writing "Approved" with "Approved" does not make an old approval look new. Not covered, by design and disclosed: rows approved before the stamp existed (counted as `undated_approved`, never guessed), centre-level `Location.tc_status` approvals (no per-row date), `updateMany`/`replaceOne`. The one native-driver writer, the admin AVPL rebase, cannot be seen by a Mongoose middleware, so it calls `upsertLocationTargetNative()` in the same file, which applies the same rule (`tcStatusChanged()`, shared with the middleware) by hand: a row it flips gets its stamp moved too, and a row whose status did not change keeps its date (QA-2866).
- **Finance reporting (QA-1830, the CEO's 2026-09-05 call + Manish sir's workbook):** `reports/costs` +
  `reports/costs/export`, both thin doors on **`costRollup`** in `rules.ts` — the same screen-and-export
  rule the rollup follows, for the same reason. Both call `requireFinance(user, "view")` (the DOOR rule:
  this endpoint's entire purpose is money, so it 403s rather than masking fields) **and**
  `locationFilter(user)` (whether vs whose). A THIRD reader of the same door, not a third sum: the
  **Expenses section on /reports** (#12, `ExpensesSection` in `reports/page.tsx`) shows `by_head` and
  `unit_economics` from `GET /api/reports/costs` with the register's own filter keys (from, to, location,
  batch, category, spent_by) and links to `/finance?<same keys>`; it renders, and fetches, only with
  `finance.view`. `costRollup` fills every grouping — by head/subhead, by
  centre, by job role, by month, batch × head, unit economics and the register — in ONE pass over one
  `find().populate().lean()`, so they sum to the same grand total by construction; its only pipelines
  take ObjectId `$in` lists lifted off documents already loaded (QA-302/347/350/395). Columns come from
  the live `CostCategory` master and join on id, so a head renamed today leaves every historical figure
  where it was. Untagged costs land in `Unassigned` rather than being dropped, and every ratio with a
  zero denominator is `null` (rendered "—"), never 0. Pinned in `check-user-copy.mjs` (the gate on both
  doors, the export not recomputing, no pipeline over a scope filter) and in `e2e-roles.mjs` (the money
  probe's door list, the totals tying, the rename, the scope narrowing).
- **KPI reporting (QA-1832):** `reports/kpi` — `kpiRollup` in `rules.ts`, no finance gate by design (it
  carries headcounts and blocker sentences, no money) and on the money probe's door list precisely so
  that claim is measured. `?location=` NARROWS and never widens (QA-1898).
- **PUBLIC (no session — a token IS the credential):** `public/register/[token]` · `public/enrol-otp` · `public/trainer-apply` · `public/attendance/[token]` · `public/feedback/[token]` · `public/plan/[token]` · `public/portal-lookup` · `public/geography` (LGD state/district/sub-district lists, bundled at `src/data/lgd-geography.json`) · `public/ses-notifications` · `public/version`.

### 1.5 `src/app/(app)/**` — authenticated screens

| Path | Lines | Notes |
|---|---|---|
| `page.tsx` | 343 | Home / Action Center. **Structure pinned by `scripts/check-home-structure.mjs`** |
| `batches/[id]/page.tsx` | **6,459** | The monster. Tab components: `Overview`(249) `EditDetails`(1206) `Roster`(1417) `Enrollment`(1983) `AttendanceTab`(2526) `DailyExecution`(3198) `ClosureTab`(3870) `CandidateResults`(4758) `FeedbackTab`(6030) `CostsTab`(6105) |
| `batches/page.tsx` | ~830 | List + create drawer + CSV import + **`PlanningTable`** (the Planning tab, QA-399) + the **"Plan a batch" drawer** (QA-501: it takes centre + job role and renders `earliest_possible_start`) |
| `finance/page.tsx` | ~280 | QA-1830. Manish sir's dashboard: one URL-borne filter object applied server-side to every table and to the .xlsx. Gated on `finance.view`, which `NO_ADMIN_BYPASS` keeps closed to an ungranted Admin. Deliberately NOT a tab on `/costs` — Operations posts costs there and must never read totals here. |
| `reports/page.tsx` | ~200 | Karunn sir's five-column report (QA-398). ONE table, `Approved` is a COLUMN — both readings sit together, decided by Umesh 2026-08-21 |
| `candidates/page.tsx` | 878 | Pool, buckets, drawer (incl. the 9 government-portal fields), SIDH walk, docs, import |
| `trainers/page.tsx` | 769 | Directory · availability tags (`availabilityTag` :22) · stage strip · Requests · Open Positions · quick-invite |
| `trainers/[id]/page.tsx` | 476 | Pipeline rail · **Move drawer (`doMove` :91)** · Documents · Profile · Assignments |
| `locations/page.tsx` · `locations/[id]/page.tsx` | 283 · 524 | Centres, targets, rooms, contacts, trainer rollups |
| `govt-attendance/page.tsx` | 468 | Import preview/commit · variance · qualification grid |
| `admin/page.tsx` | 1,190 | `Programs` `Users` `Permissions` `SyncSources` `Approvals` `MasterLists` `Defaults` `Files` `Mail` |
| `sheet-watch/` · `sync/` · `costs/` · `notifications/` | | Inboxes and ledgers |

### 1.6 `src/app/p/**` — PUBLIC pages

`p/register/[token]` (176) · `p/enrol` (165) · `p/trainer-apply` (115) · `p/attendance/[token]` ·
`p/feedback/[token]` · `p/plan/[token]` · `p/me`.

**There are TWO public candidate-intake doors** — `p/register/[token]` and `p/enrol`. Any change to
what a self-registering student supplies must be applied to **both**. See §3.2.

### 1.7 `src/components/ui.tsx` — shared primitives (840 lines)

`BackLink` `RouteTabs` `HealthChip` `Chip`(147, colours at :40) `Btn` `Field` `inputCls` **`Drawer`**(192)
`Tabs` `FilterPills` **`DataTable`**(259 — owns sort, search, funnel filters, column resize/hide,
pagination, mobile cards, skeletons) `CopyBtn` `ShareLinkPanel` `Notice` **`ErrorBanner`**(764) `KPI`
`Section`.

**`ErrorBanner`/`Notice` at :766 is the client-side `plain()` chokepoint.** `Drawer` takes an `error`
prop — use it, so a rejection renders where the user is looking rather than on the page behind.

Siblings: `shell.tsx` (`AppShell`, `usePerms`, `NAV` :67), `icons.tsx`, `providers.tsx`,
`activity.tsx`, `sheet-sources.tsx`, `tab-mapping-wizard.tsx`.

### 1.8 `scripts/` — the wall and the pins

`npm test` → **`scripts/run-e2e.mjs`** (suite list at :11–33 — the ONLY place it lives), ~1,100
assertions across 17 suites, no fail-fast, per-suite table, exit 1 on any failure.
Pre-push scoping (ISS-39): the same file takes `--suites a,b`, `--files @list`, `--affected BASE..HEAD` (changed paths ->
reachable suites by textual/import reachability; shared infra, config or an unmapped path falls back to the FULL wall and
prints why), `--list` (dry run), `--concurrency N` (only the no-server static checks pool; server/DB suites stay serial), and
reruns a red suite once alone. Last line: `prepush_wall_min=<n> tests=<n> mode=scoped|full shards=<n>`. Pinned by
`check-run-e2e-select.mjs`.

Structural pins that exist because a fix regressed while the wall stayed green:
`check-user-copy.mjs` (no ledger code may reach a user-facing string) and
`check-home-structure.mjs` (the trainer attendance strip's exact position in `(app)/page.tsx`).

Suites: `e2e` · `e2e-roles` · `e2e-sync` · `e2e-blindspot` · `e2e-govt` · `e2e-trainer-pipeline` ·
`e2e-rpl-blindspot` · `e2e-flows-blindspot` · `e2e-eval-{home,notifications,trainers-ui,candidates,enrollment,locations-admin,data}`.

**THREE local databases, and they are not interchangeable** (`-175`, QA-530):

| Database | Whose | Never |
|---|---|---|
| `center_erp_ci` | the wall. Fixtures, dropped and rebuilt every run — CI parity depends on it holding exactly those | never point the mirror here |
| `center_erp_local` | **`scripts/mirror-prod.mjs`** — a copy of production for LOOKING at real screens, with one local-only login password | never the wall's |
| `center_erp` | production | read here, written never |

`mirror-prod.mjs` takes **two Mongo clients** and refuses when the target host equals the source
host. That guard exists because the first draft used one client, so `client.db("center_erp_local")`
was created ON THE PRODUCTION HOST — a database is not local because its NAME says local, it is
local because of the URL it was opened on. It also **redacts by field name** (`locations.tc_password`
— ten live government-portal logins — and `users.password_hash`) and prints how many it removed;
skipping whole collections was not enough, because the worst secret here is a field (QA-536).

---

## 2. Data flow

**(a) Candidate intake — three doors, and they do not agree**
```
INTERNAL  candidates drawer → POST /api/candidates  [crud fields whitelist]
          beforeCreate: phoneError/canonicalPhone/emailError, scope, centre-required-if-scoped
PUBLIC-1  p/register/[token] → POST /api/public/register/[token]
          token → rateLimit → honeypot → phoneError + emailError → Candidate.create
          + the 9 government fields (explicit allowlist)
PUBLIC-2  p/enrol → POST /api/public/enrol-otp {request|verify|register}
          OTP by email or SMS (phoneChallengeGate) → Candidate.create
          NO government fields  ← see §3.2
BULK      POST /api/candidates/import — upload → map → preview → confirm
```

**(b) Trainer hiring** — entry via Add Trainer / quick-invite / public apply / bulk import; movement
ONLY via `POST /api/trainers/[id]/transition` → `transitionTrainer` → `TRAINER_FLOW` edge check →
per-target gate (T2 docs, T3 nomination, T4 remarks, T5 TR ID, T6 reason, T7 no live batch), or the
T8 bypass branch. `GET /api/trainers/[id]` returns `allowed_next` so the UI offers only legal moves.
-366: **Awaiting TOT** is an optional stage between NSDC Approved and TOT Payment Done (Manish's 8 Dec sheet, "Awaiting
for ToT"). It books no fee and stamps no date; it sits in the `approved` bucket, so the digest lists it as its own
"of which at stage" row. Import and the seed script read "awaiting for tot" / "awaiting tot". Existing rows are not moved.

**(c) Batch lifecycle** — `Planning →Ready` (Rule 16 readiness) `→Active` (Rule 17, or
`activateFromEvidence` from a portal row / daily log) `→Closing` (assessment Completed) `→Completed`
(certification Completed; Rule 47 stamps candidate lifecycle) `→Closed` (Rule 52: cert + invoice Paid
+ dues). After **every** result/certificate save: `recomputeClosureAggregates` →
`settleCertificatesFromFiles` → `summarizeBatchResults` → `deriveCompletion`.

`Cancelled` is reachable from `Planning`/`Ready`/`Active` (Rule 19) and, since -240, is no longer
terminal: **`Cancelled →Planning|Ready|Active`** is one fall-through arm in `transitionBatch`,
Admin-only, reason required, audited as `restored_from_cancelled`. It RESTORES a status and does
nothing else — it clears `cancel_reason`, refuses any `actual_start`/`backdate_override` sent with
it, re-runs Rule 16 when the target is `Ready`, and refuses `→Active` unless `actual_start` is
already stamped. That last guard is what stops restore becoming a second, ungated Start: a batch
that never ran has no Active state to be put back into, and jumping there would pass Rule 17 AND
-226's `backdate_override` in one step. `Closed` and `Completed` remain unreachable from
`Cancelled`; the only other backwards edge is Admin `Completed →Closing` (DEC-6 escape).

**(d) Government attendance** — `parseGovtAttendance` → `resolveLocationFromFile` → `matchGovtRows`
(`isTrainerRow` first) → `reconcileAgainstLogs` → preview → confirm writes rows + stamps
`sidh_candidate_id` → `activateFromEvidence`. Verdicts via `assessmentHoursBar` →
`memberAttendedHours` → `eligibilityVerdict`.

**(e) Upload** — small: `uploadWithRetry` → `POST /api/upload` → `putFile` → GCS/Drive/local →
`StoredFile` → `/erp/api/files/<hash>.<ext>`. Large: `upload/intent` → browser PUTs 8 MiB chunks
direct to Google → `upload/complete`. Reads require a login (or the HMAC internal header).

**(f) Mail/SMS** — `sendMail`/`sendSms` suppress structurally (test env → disabled → unconfigured →
invalid recipient) and **always** write a MailLog row. Bounces: SNS → `public/ses-notifications`.

---

## 3. THE DUPLICATION MAP — read this before changing any shared concept

### 3.0 Collapsed in -155 (2026-08-20) — one definition each, do not re-grow the copies

- **"how many of OUR trainers are tied to this centre × job role" (QA-1262, 2026-08-25):**
  was THREE copies — `rules.ts trainerCountsFor` (single pair), the readiness rollup's own
  `Trainer.aggregate` in the same file, and a third `Trainer.aggregate` in
  `api/locations/route.ts`. All three read exactly ONE of the ties (`nominated_for_location`),
  so the Locations grid showed **0 trainers for a centre that had trainers working in it** — the
  client's own call: *"maine ek batch banaya, usme trainer dala hua hai… Zero zero dikh raha hai.
  Aur nomination ja chuka tha iska."* Putting a trainer on a batch never writes that field
  (`grep nominated_for_location src/app/api/batches/**` = 0 hits) and `trainer-select.ts:32-41`
  deliberately offers un-nominated trainers, so the ordinary path CREATED the invisible state.
  **`trainerTiesFor(locIds, progIds?)` in `rules.ts` is now the only definition**; it unions the
  nomination tie with the BATCH tie (`Batch.location` + `Batch.program`, both required, so the
  key is exact; Cancelled excluded) and de-duplicates per trainer. `trainerCountsFor` is a thin
  wrapper over it and both bulk callers call it directly. `home_location` / `capable_locations`
  stay OUT by decision — QA-125 already ruled `capable_locations` a *teaching* tie, and
  `home_location` is where the trainer lives. Umesh also refused auto-writing
  `nominated_for_location` on batch assign: this is a count derivation, not a data migration,
  and Rule T3 stays intact. Guarded behaviourally in `e2e-eval-locations-admin.mjs` (the count
  MOVES when a trainer joins a batch, counts ONCE when both ties apply, and a precondition
  refuses to let those pass while the number is zero) — not by a source-text pin, because five
  of those in a row failed to hold this defect class (QA-1091 → QA-1214).
- **"the fields a Candidate has" (import surface):** was FIVE hand-typed copies (FIELD_CATALOG,
  the candidates-page mapping dropdown, the import writer, both drawer routes). The dropdown and
  the writer now BOTH read `CANDIDATE_IMPORT_FIELDS` (`field-catalog.ts`) — cost of the drift was
  55 live portal IDs landing in `id_reference` (QA-414 S1). `trainers/import` `TEXT_FIELDS` is the
  same disease waiting to repeat (QA-424 residue — still hand-typed).
- **"which columns the Candidates table shows and the Excel download writes" (QA-2845/2846/2847, 2026-10-06):** `lib/candidate-columns.ts` is the ONE shared column list (key, label, default-visible, optional) read by the Candidates screen (page + column picker + hidden-columns chip) AND by `api/candidates/export`; never hand-type a second list. Aadhaar and APAAR are deliberately absent from it, and the export refuses them by name.
- **shifted-column signature:** `shiftSignature()` in `lib/govt-attendance.ts` is the ONLY
  definition; readers = the -154 import guard, the portal-id-health screen, the ID-re-match.
- **CAN normalisation:** `normalizeCan()` is DEFINED in `lib/validate.ts`; `lib/govt-attendance.ts`
  RE-EXPORTS it (`export { normalizeCan, looksLikeCan, storedCanIsUnreadable } from "@/lib/validate"`),
  so live callers import it from both — `certificates/route.ts` from `validate`, `link-portal-ids`
  and `candidates/import` from `govt-attendance`. `link-portal-ids` aliases its old local `canOf` to
  it. Never write a near-copy of that regex.
  <!-- QA-756 (-234): this bullet used to say the function lived in `lib/govt-attendance.ts`, which
       contradicted the paragraph FOUR LINES BELOW IT saying its home is the pure module. A map that
       disagrees with itself inside one bullet is worse than one that is merely out of date: both
       statements look authoritative and the reader cannot tell which to trust. The paragraph was
       right; the lead sentence was stale from before the move. -->

  **THREE named tests on this one concept. Their home is `lib/validate.ts` — the PURE module, which
  imports nothing, because the CLIENT screens need them too and `lib/govt-attendance.ts` imports the
  mongoose models. `govt-attendance` re-exports all three, so server callers may import from either.
  Keeping `lib/validate.ts` import-free is load-bearing: one added import there breaks every client
  screen that now depends on it. They are not interchangeable — importing the wrong one is a shipped
  bug both ways:**
  - `normalizeCan(s)` — the **matcher**. Reads only the DIGITS after CAN, returns `CAN<digits>` or
    null. Everything that decides *who matches whom* uses this: the certification gate
    (`enrolledWithoutCan`), the certificate matcher, the health screen, `link-portal-ids`, and
    **since -248 (QA-1217) the government-attendance importer and its row-resolve drawer** — which
    had been the one set of deciders that did NOT, keying instead on `String(x).trim().toUpperCase()`.
    That near-copy read `CAN_41088877` and `CAN41088877` as two different people (both spellings pass
    the partial-unique index, being different strings), so a candidate stored in one spelling was
    invisible to a file written in the other and the row silently fell through to the NAME branch.
    This bullet says "never write a near-copy of that regex"; the importer had one for six months.
  - `looksLikeCan(s)` — the **shape test** for a hand-typed value (begins with CAN, has a digit).
    Used only by the two candidate write doors. Using `normalizeCan` here instead refused
    `CAN_ED0711202`, a shape this product stores — eleven wall assertions, -210 run 1.
  - `storedCanIsUnreadable(s)` — "there is a value on record and the matcher cannot read it". The
    honest gap between the two above, which is what the batch screen prints on a blocked row.
  **They disagree by design** (`looksLikeCan("CAN_CHK208A")` is true, `normalizeCan` of it is null)
  and that disagreement is **QA-719, an open decision of Umesh's** — widening the matcher changes
  who matches whom across imports, health and certificates. Do not close it in passing.
  **Collapsed in `-213` after the qa-212 checker found them (QA-755):** `canOf` in
  `api/batches/[id]/certificates/route.ts` was a byte-copy of the matcher, **inside the certificate
  matcher this very entry claimed used the shared one** — the sixth spelling, found in the release
  that rewrote this section to say there were three. It now aliases `normalizeCan`, as
  `link-portal-ids` already did.
  A remaining spelling is NOT collapsed and is deliberately listed: `CAN_SHAPE` (`/CAN/i`) in
  `api/candidates/portal-id-health/route.ts:33`. **Before adding any new test of "does this look
  like a CAN", grep this entry — six copies of it have been written by people who had read this
  file.**
- **TWO 12-DIGIT VALIDATORS IN `lib/validate.ts`, AND THEY DISAGREE ON PURPOSE (QA-902, 2026-08-24).**
  `aadhaarError` / `canonicalAadhaar` and `apaarError` / `canonicalApaar` both take a 12-digit
  government number, and the temptation to collapse them into one "12-digit id" helper is obvious and
  **wrong**. The Aadhaar pair refuses any number beginning `0` or `1` and runs a **Verhoeff** check
  digit; the APAAR pair does neither, because **APAAR has no published check digit and a real live
  APAAR begins with 1** — Umesh's own screenshot, `190305516076`. Routing APAAR through `aadhaarError`
  would refuse a correct id read straight off the government's screen, and inventing a checksum this
  product cannot verify would be worse than accepting a typo. **Do not "harmonise" them.** The comment
  above each in `lib/validate.ts` says the same thing; this row exists because the third person to
  read that file is the one who usually writes the seventh copy.
  APAAR has **two** named tests, on the CAN pattern above and for the same reason — they answer
  different questions:
  - `apaarError(s, {optional})` — the **hand-typed shape test**, and the words a person is shown.
    Used by the two candidate write doors, the Closure card's `crossCheck` table, and the drawer's
    live hint. One rule, one sentence, whether the refusal comes from the form or from the API.
  - `storedApaarIsUnreadable(s)` — "there **is** a value on record and this system cannot read it."
  - `sameGovtNumber(a, b)` — **the FIFTH export, and the one that exists because the other four are
    the wrong tool for one question** (QA-977, QA-1025). It asks *"are these two government numbers
    THE SAME NUMBER"* as a **digits** comparison, and all four write doors ask it through this and
    nothing else. Every door used to ask it through `canonicalAadhaar()` — a **validity** test — so
    the guard could not fire whenever the Aadhaar side was not a *valid* Aadhaar, and the headline
    instance is the first live APAAR this product was ever given: `190305516076`, which begins with
    1, which `canonicalAadhaar` rejects. The edit door returned 200 and stored both government-ID
    fields holding the same digits. **Equality is not validity.** Proved by mutation: reverting this
    helper to the validity form reproduces that exact 200, and restoring it returns the suite to
    green.
    Not the same question: the bulk importer REPORTS a malformed APAAR and stores it anyway (QA-141 —
    a client's sheet is never dropped over format), so this state really occurs, and a screen showing
    a blank box on such a record would be lying about what is stored. `apaarIdState()` in the batch
    page is the single caller that turns it into a colour.
- **New door:** `api/candidates/portal-id-health` (GET plan / POST selected fixes, audited,
  never overwrites) — the link-portal-ids contract one level up. UI: the Candidates page
  "Portal ID health" drawer.

### 3.0d A trainer or room BOOKING clash — one rule, two doors (mtg-a2, meeting 2026-10-06)

`assertTrainerAvailableForBatch` and `assertRoomFreeForBatch` in `lib/rules.ts` are the only code that
refuses a double booking, and exactly two doors call them: `POST /api/batches` and `PATCH /api/batches/[id]`
(each guards with `if (trainer)` / `if (room)`, so a resource left on "Assign later" is never checked, and
assigning it later runs the identical rule). Every refusal is worded through `bookedUntil()` and
`assignLaterHint()` in the same file: the holding batch's code, the date it runs until, and "Choose
Assign later". There is **no override** (Umesh, 2026-10-06: double booking is not allowed). A third door
that sets `Batch.trainer` or `Batch.room` must call these two functions, not re-derive the check; the
suite `scripts/e2e-batch-assign-later.mjs` drives both doors. The two UI selects that offer "assign
later" are the create drawer (`batches/page.tsx`) and the detail edit form (`batches/[id]/page.tsx`).

### 3.0e The daily digest — one function, three readers (mtg-c1, meeting 2026-10-06, "Screen + 1 mail")

`dailyDigest(dayIST, viewer, opts?)` in `lib/rules.ts` is the only code that computes the day's numbers. Three
things read it and none re-derives a count: the screen `/reports/daily` (`GET /api/reports/daily`), the
"Publish now" button (`POST /api/reports/daily/publish`, gated by `defaults.manage`) and the 22:00 IST mail (Monday to Saturday)
(`digestTick` in `lib/daily-digest.ts`, the 4th interval in `instrumentation.ts`). It reuses, rather than
copies: `trainerAvailabilityTag` (now in `lib/person.ts`, was inline in `trainers/page.tsx`),
`STAGE_BUCKETS`/`BUCKET_KEYS` (now exported from `rules.ts`, were inline in `api/open-positions`),
`trainerLocationFilter` (was inline in `api/trainers`), `costRollup` and `planTrackerRows`. The Costs section
is built only for a viewer holding `finance.view` (no Admin bypass), so a mail rendered for a recipient
without it contains no cost word or figure. Once per IST day: `takeJobLock("daily-digest")` (the one lock
implementation, now `takeJobLock` in `lib/db.ts`, which the three older ticks also call; it is an efficiency
guard only) plus a durable per-recipient claim, a `job_locks` document with `_id` `digest-sent:<day>:<email>`
that CARRIES the exactly-once and records the outcome: `sent` is final, a failed or skipped send is `retry`
(re-taken atomically, at least 10 minutes after the last attempt, up to 3 attempts, same IST day only), then
`exhausted`; an ineligible or silenced recipient is `closed`. A claim left `sending` by a crashed process is
re-taken by that same atomic step after `DIGEST_SENDING_STALE_MS` (15 minutes) and counts as an attempt inside
the cap (trade-off, stated: a send that was only slow, not dead, and finishes after 15 minutes can mail twice;
the alternative is a crash losing the whole day). The claim key is the NORMALISED LOWERCASE EMAIL, so a person
listed as an ERP user and as a typed address with the same email is one claim and one mail.

**Schedule (-355, 23 Nov): 22:00 IST, Monday to Saturday.** `DIGEST_HOUR_IST = 22`; `digestTick` returns before any lock
or claim when the IST day (read from the day string, `istWeekday`, never the process clock) is a Sunday, so a Sunday leaves
no claim and no MailLog row. Fixed in code by decision, not an Admin setting. Publish now is not limited by the day.

**On/off switch (-357, Umesh 3 Dec).** `Defaults.digest_enabled` (default true; a missing field counts as ON) is the
Admin, Defaults switch "Send the daily digest at 22:00 IST" (-358: an On/Off switch that saves only this field on click,
not with the section Save; a refusal leaves it where it was and shows the reason beside it). OFF makes `digestTick` return `fired:false` with
`DIGEST_SWITCHED_OFF` before any lock or claim, so an OFF day leaves no trace; the list and Publish now are untouched.
`PUT /api/defaults` refuses (400) the digest OFF while "Digest only" is ON and the reverse, since the approval mails
would reach nobody; `digest_enabled` is part of the same compare-and-set as the other two digest fields. Should the
DB still hold both (a restore, a script), `perEventSuppress` in `mailer.ts` does not fold the approval mails: they go
out on their own.

**Fortnight digest (-367, Umesh 9 Dec; built before Karunn's approval, so it ships OFF).** `digestTick({kind:"fortnight"})`
is a second call in the same `instrumentation.ts` interval. It is the daily digest unchanged (same `dailyDigest`, same
recipients, same Admin grouping, same tables and mail), with `from` = the fortnight's first day: on the 15th it covers
the 1st to the 15th, on the month's last day the 16th to that day (`fortnightOf`; any other day returns "not a
fortnight end"). Same 22:00 IST hour, no Sunday rule. Its own switch `Defaults.fortnight_digest_enabled` (default false;
missing = OFF; independent of `digest_enabled` and of "Digest only"), its own lock `fortnight-digest`, its own claims
`fortnight-sent:<day>:<email>`, and its own mail-log entity `FortnightDigest`, so it never shares exactly-once state with
the daily one. Subject "Fortnight digest <from> to <day>". Admin, Defaults has the switch below the daily one; it saves
on click like that one. If Karunn wants a different layout later, it changes here; the numbers are the daily digest's.

**Admins share one mail (-354, Umesh 2026-11-13).** After each copy is rendered for its own viewer, `groupAdmins`
(`lib/daily-digest.ts`) puts the deliverable ACCOUNT recipients with role Admin whose html+text are byte-identical into
one mail: To = the first of them in the Defaults list, CC = the rest (`sendMail`'s `cc`, every address tested like the
To), with a "Sent together to:" line in the body. Byte-identical is the money rule: the Admin role does not carry
`finance.view` (NO_ADMIN_BYPASS), so an admin whose copy differs (no Costs table, a centre scope) gets a private mail and
no figure reaches anyone through a CC. Typed full-view addresses and every non-admin stay private. Claims stay per
person: the tick takes each claim first, groups only the winners, and settles every member with the group's one outcome
(a failed group retries together, regrouped from whoever is still owed). MailLog keeps one row per person, each with
`cc_group` (all addresses, To first). Publish now groups the same way and returns `groups`; its counts stay per person.

**Tables, periods, targets (Karunn sir's review, 2026-11-02: "tabular, stage-wise, against target +/−").**
`dailyDigest` also returns `tables` (`DigestTable[]`: every cell already worded) and the mail (`renderMail`'s
`tables` option in `lib/mailer.ts`: inline-styled HTML plus a fixed-width plain-text twin) and the screen
(`DigestTableView` in `reports/daily/page.tsx`, testid `digest-cell-<table>-<row>-<col>`) only draw them, so they
cannot disagree (e2e arms K6 and S1 hold mail = API = screen cell for cell). The tables are Trainers, Candidates,
Against target (unscoped viewers only: targets are organisation-wide, so a centre login gets `targets: null`) and
Costs (the `finance.view` rule above, unchanged). Columns are Now / On the day / This week / Cumulative. The mail carries the tables
WITHOUT their `note` descriptions (-356, Manish ji: `digestMailContent` strips them); the API and the screen keep them. The week is
Monday to Sunday IST (`istWeekOf` in `rules.ts`), and the cumulative column starts at the first `WeeklyTarget` week, or at all time
when there is none (always all time for a centre login). A trainer ENTERS a stage at its AuditLog row
`{entity:"Trainer", field:"pipeline_status" | "pipeline_bypass"}` (written by `api/trainers/[id]/transition`;
a bypass is `"BYPASS → <stage>"`), mapped through `STAGE_BUCKETS`. A candidate is certified by
`CandidateResult{certificate_status:"Issued", certificate_date}`. **In training** (Umesh, 2026-11-03) = an
enrolled, unarchived candidate whose held seat is in an `Active` batch with `actual_start` set; NOT the
journey tag "Training Ongoing", which also covers an enrolled person with no seat or a seat in a Planning batch.
**Under preparation** (-351) is its own Trainers row: `pipelineTotal`, every trainer `trainerAvailabilityTag` tags
Under preparation (any stage before Certified, not rejected or dropped), so it equals the Trainers tab's count (e2e arm K1
counts the tab's own list; arm S1 reads the tab's pill). The `approved` bucket row is only NSDC Approved + the TOT stages and
lists them (`APPROVED_STAGES`, read off `STAGE_BUCKETS`); -350 wrongly called that row the tab's group. Costs rows name the
report date and month (`dayName`, `monthName`), never "on the day" / "this month". The month figures run from the 1st to the
report date, so their labels carry that span (`costSpan`); the report day's figure is a sub-row of its month figure, in
Approved and in Pending approval alike (with nothing pending from the report month there is no month row: the day row
leads, named by its day alone, and can only read zero), and the Total row comes after the two figures it adds. A pending cost-edit request
is in Pending approval at its full new amount while the old amount is still approved, so the Total can hold it twice (said
in the note; not netted).
"Payment pending" cuts off at `istEnd(day)`, since `entry_date` can be an instant. **Trained, not available** = Certified-tag
trainers whose status is Unavailable, plus Dropped trainers with `dropped_from_stage: "Certified"`, split by
`Trainer.unavailable_reason`. The ONE list is `TRAINER_UNAVAILABLE_REASON` in `lib/person.ts` (client-safe,
re-exported by `models`). It is required when `status` becomes Unavailable (`applyTrainerUnavailableReason` in `rules.ts`,
called by both trainer write doors) and when a Certified trainer is dropped (`transitionTrainer`, bypass
included); rows from before 2026-11-02 count as "Reason not set". **Weekly targets** are the `WeeklyTarget` model
(`week_start` = a Monday, stored as a business date; four figures: `trainers_trained`, `candidates_in_training`,
`candidates_certified`, `candidates_enrolled`), written only through `PUT /api/targets/weekly`
(`defaults.manage` + `requireEdit`). That route validates the whole list before writing anything (Monday, no duplicate,
whole number 0–100000 or blank); an all-blank week is removed, every changed figure is audited, and a week the list
does not mention is left as it is. Entry is Admin → Targets: a grid, or a paste from Excel that the screen only parses (week, trainers, in training,
certified, enrolled; the running column adds up only the two flow figures).

**Stock vs flow (-356, Umesh 2026-11-24; the old rule summed every week's target, so two weeks of 10 trainers read as 20).**
Each Against target row is one of three kinds and `dailyDigest` treats it as that kind, never summing a stock:
- **Trainers = a STOCK (headcount).** The week row is the TOTAL of trained trainers we should have by that week (11 then 14 means
  three more needed, not 14 new). Target = the row of the current IST week (the range's end week with `from`); if that row is blank
  or missing, the latest earlier non-blank row (carried forward, and the note says from which week). Actual = the live headcount,
  the Trainers table's own `Assigned to a live batch` + `Free to assign` (same variables, not a second count). Both go in the
  WEEK columns and the +/− is actual minus target; the cumulative cells are dashes (a headcount has no running total). Because
  the screen's progress bar reads the week columns, it reads trained now / total needed.
- **Candidates in training = a LEVEL**, unchanged: this week's row against the number in training today, no cumulative.
- **Candidates certified and Candidates enrolled (new) = FLOWS.** Week target = this week's row, week actual = new this week;
  cumulative target = the weekly rows added up from the first target week (or, with `from`, only the weeks the range touches) up
  to the current week, cumulative actual = new since that first week. Certified counts `CandidateResult` certificates as before;
  Enrolled counts `Candidate.enrolled_at`, scoped like the Candidates table's Enrolled row (the two agree cell for cell, e2e K4).
  Each flow counts from ITS OWN first target week (`flowFrom` in `dailyDigest`; with `from`, the range start), so its cumulative actual
  covers exactly the weeks its cumulative target adds up. A measure whose targets begin later than the others (trainer totals from
  19 Oct, enrolment from 23 Nov) therefore shows no false surplus. The Candidates table's own Cumulative column still starts at the
  first target week of any measure (`cumFrom`), so the two agree cell for cell only when they start on the same day; the note says so.
  The trainers' actual is today's headcount even when an earlier date is picked, and the note says so.

**Activity tracker (same review).** A successful sign-in writes an AuditLog row `{entity:"User", field:"login"}`
and `User.last_login_at` (`authorize` in `src/auth.ts`; it can never fail a sign-in). `GET /api/users?activity=<day>`
(Admin only) groups that IST day's AuditLog by actor (sign-ins, changes, entities touched), and Admin → Users shows
it in `ActivityOverview`. "Log" opens `GET /api/audit/by-user/<id>?day=<day>`. Sign-ins are recorded from 2026-11-02 onwards.

**Range and dashboard (-342, Umesh 2026-11-03: "Monday, Monday+Tuesday, Monday..Thursday").** `dailyDigest` takes
an optional `opts.from`. The ONE check is `assertDigestFrom(from, day)` in `rules.ts`: a real day, not after `day`, and at
most 366 days back. Both routes call it before anything is read or mailed, and so does `dailyDigest`. With `from`, the
cumulative column becomes "Range (from to day)", and the target table's cumulative figure for the FLOW rows (certified, enrolled) sums only the WeeklyTarget weeks
from `istWeekOf(from)` (that week counted whole); the trainers' headcount row uses the range's end week and is never summed (-356). Without it, nothing changes. Publish now passes `{date, from}` through
`publishDigestNow` → `sendOne` → `dailyDigest`. The subject and the link name the range. The 22:00 tick never sends one.
The screen (`reports/daily/page.tsx`, `DigestTableView`) is presentation only over the same worded cells:
- a section dropdown, with `?section=` in the URL, as are `date` and `from`;
- per-column sort on the number a cell shows (`cellNumber`); sub rows move with their parent;
- a label filter, a per-column minimum, and Hide zero rows;
- a CSV of the rows as shown;
- a week progress bar in Against target.
The mail does not change. Batch-plan-derived targets were proposed and parked (Umesh: Manish ji keeps filling the grid).
-344 (after an independent read-only audit found every live figure matched the raw collections): Show also hides the
candidate lists under the tables unless it is All or Candidates. The screen's URL state keeps a `pending` list of queries
asked for, so any number of quick changes build on each other. `live_note` carries the costs sentence only when the Costs
table exists. The mail names at most `JOINED_LINE_MAX` (10) batches in the by-batch line. The table notes spell out
the definitions a reader trips on: Enrolled now, seats, cancelled batches, the expense date, and the memo row.
-347 (Umesh): Enrolled now carries "of which <journey tag>" sub-rows from `journeyOf` (the Candidates screen's tag, in
`JOURNEY_TAGS` order) that add up to it. Costs splits pending approval by IST month raised and payment pending by the
month of `entry_date`, newest first. Admin, Defaults links to the digest screen (no second Publish button).

**Recipients are a custom list (cycle 2, Umesh 2026-10-07: "select it or add custom mail").** They are still
the one Defaults string `digest_recipients`, but each entry is tagged: `u:<24-hex ERP user id>` is a picked
account (so a renamed or re-emailed user keeps receiving it) and anything else is a typed address; a legacy
plain-email string reads as typed entries, nothing migrated. It is written canonically (lowercase, `, `
separated) by `validateRecipientList` in `lib/daily-digest.ts` and judged by `resolveRecipients` there;
`parseEntries` is the lenient reader, `validateRecipientList` the strict writer (invalid or duplicate entry, a
separator-only list, more than 50 entries, any control character such as CR/LF/NUL/tab, or a `u:` id that does
not exist is a 400). Only a holder of `defaults.manage` with `can_edit` writes it (Admin by default; the right is grantable, Rule 40). QA-2923 (Umesh 2026-10-17): ONLY an Admin may ADD a typed address, because it receives the cost report; a non-Admin grantee may pick ERP users and keep or remove what is stored, and a write by one that adds a typed entry is a 403 with nothing written (`newTypedAddresses` in `lib/daily-digest.ts`, tested in the `PUT /api/defaults` list branch; the Defaults screen hides the typed box unless the session role is Admin), and `GET /api/defaults` returns it
as "" to everyone without `defaults.manage`. Format is judged only when the list CHANGES, so an old value
re-sent by a whole-form save is not refused. The Defaults write is a compare-and-set on the three digest fields
(`findOneAndUpdate` filtered on the values that were validated, `digest_enabled` since -357), so two concurrent saves
cannot leave digest-only ON with an empty list, or digest-only ON with the digest switched off (409). The picker is `GET /api/reports/daily/recipients` (`defaults.manage`
only): active, non-Trainer ERP users by name and email, plus `health`.

**Who sees what (3.0e typed-address rendering).** An ERP account always gets ITS OWN view: its centre scope, and
money only with `finance.view`. A typed address that equals an ERP account's email is that account (ACCOUNT
WINS): a Trainer, deactivated, dropped or pending account is refused (recorded `closed`), never "upgraded" by
typing its email. A typed address that matches NO account is given the FULL report, money included (Umesh's
choice, 2026-10-07; the Defaults screen warns "This address will receive cost figures"): `dailyDigest(day,
viewer, { fullView: true })`, an Admin-shaped unscoped viewer. `fullView` exists in `lib/rules.ts` and is passed
from exactly one line of `lib/daily-digest.ts` (pinned by e2e arm U12); `finance.view` itself is still outside
the Admin bypass. A deliverable recipient is an eligible ERP user (active, non-Trainer, mail switch on) or a
valid typed address; `digest_only_approval_mails` is refused ON, or saved while ON, with none. If it is ON and
the last deliverable recipient later goes, `digestHealth()` says so (`meta.digest_only_nobody`, a red warning on
Defaults and on `/reports/daily`) and the 22:00 tick writes one `DailyDigestWarning` MailLog row per day (a
`digest-warn:<day>` claim). "Publish now" returns up to three reasons per category (`not_sent_reasons`) and
`typed_addresses`.

`digest_only_approval_mails` (default OFF) makes the five approval-mail call sites in
`lib/approvals.ts` (tagged `perEvent: true`) skip and record a skipped row; the bell is untouched. The mail
goes out through `sendMail`, so `email_enabled` still decides whether anything leaves the building. Suite:
`scripts/e2e-daily-digest.mjs` (clock driven through the test-only `POST /api/test/digest-tick`).

### 3.0f "Who approved this cost, and did the same POST land twice?" — one function each (mtg-a3, meeting 2026-10-06, R5/R7/R9)

**Approval / Approval date** (screen and Excel headers; renamed from "Approved by / Approved on" in the 7 Dec 2026 meeting) is `stampCostApprovals(entries)` in `lib/rules.ts` and nothing else. The Finance
register (`costRollup`), the Costs ledger (`GET /api/costs`) and the Excel export (which reads `costRollup`) all
carry the stamp it writes (`approved_by`, `approved_by_id`, `approved_by_kind`, `approved_on`, `approved_basis`):
the entry's `approval_request` -> that request's `decided_by` / `decided_at`; else `pre_approved_applied` ->
"Pre-approved" (dated by the entry's `createdAt`); else "No approval taken" with no date (until 7 Dec 2026 it said "Direct (<poster's role>)", which read as an approval). **Payment status words**: the stored value stays "Payment Pending" / "Paid" (`COST_PAYMENT_STATUS`), but every screen and the Excel show it through `paymentStatusLabel` in `lib/user-copy.ts` ("Not paid" since 7 Dec 2026); never render `payment_status` raw. **Who and how much** (7 Dec 2026): `entered_by` is headed "Requested by" and sits just before "Approval" on Costs, on the Finance register and in the Excel; `requested_amount` is headed "Requested amount". The three places change together. The filters
(`approved_by`, `approved_from`, `approved_to`, `payment_status`) are read by `parseCostFilters` and applied by
`costRollup` / `filterCostsByApproval`; do not re-read them per route. **Idempotency**: a cost POST's
`Idempotency-Key` header is scoped to the caller (`scopedIdempotencyKey` -> `"<user id>:<key>"`) and stored on the
`CostEntry` it creates (direct, pre-approved, finished-batch recording) or on the `ApprovalRequest` it parks, each
under a unique sparse index; a repeat returns the first result (`findPriorCostPost`), and a concurrent duplicate
that loses the index race (E11000) waits for the winner (`awaitPriorCostPost`). A cancelled Formula reservation
`$unset`s the key (`cancelFormulaReservation` and the expiry sweep) or the entry that follows could never be
written. Client side the key lives in `postCost` / `costIdempotencyKey` (`lib/client.ts`); the Costs page and the
batch Costs tab both post through it. Suite: `scripts/e2e-cost-approver-idem.mjs`.

**Known limits (by design, stated so nobody over-claims them).** (1) A repeat with the SAME key but a DIFFERENT
payload returns the FIRST result; it does not error - the client mints a fresh key whenever the payload is edited,
so this only arises from a hand-built request. (2) A replayed 202 returns `pre_approval: null` and does not
re-notify the approver. (3) The key lives in `sessionStorage`, which is per tab: two tabs hold two keys and the
protection is for a double click or a retry in the same tab, not for two tabs. (4) Rows posted BEFORE this unit
carry no key, so existing duplicates are not collapsed (Manish's cleanup is a separate, human-gated job).

### 3.0g "May this person edit or delete this cost?" — one door, one rule (mtg-b3, Umesh 2026-10-07, QA-2898/2899)

The creator (`CostEntry.entered_by`) edits or deletes their OWN entry through `patchOwnCost` / `deleteOwnCost` in
`api/costs/[id]/route.ts`; a `finance.approve` holder still takes the unchanged finance path above them (the route
branches on `hasFinanceApprove`). Rules: Payment Pending = free; Paid = locked (409); someone else's entry = 403;
location scope is checked on the entry and on any centre / batch / trainer it moves to. An entry a person (or a cap)
already approved needs `confirm_approved` (409 with `approvedCostSentence` from `lib/validate.ts` otherwise - the
dialog, `ConfirmModal` in `components/ui.tsx`, shows the same sentence; the server does not trust the dialog).
**"Back for approval" is the EXISTING `cost.post` queue**, not a new one: an approved entry whose amount, head, batch
or centre changes parks an `ApprovalRequest` with `payload.kind = "cost-edit"`; the row is untouched until
`applyApprovedCostEdit` (`lib/approvals.ts`, called from the replay switch in `approvals/[id]/route.ts`) updates
the SAME row. The payload carries `base_updated_at` as a fence (no nested money keys: the approvals masker strips
only top-level ones); if the row moved since, the approval refuses and the request stays open. An edit is never an
easier door than a post: `evaluateCostEditPreApproval` (`lib/rules.ts`) reuses `evaluatePreApproval`, so QA-1977 (no
auto-apply under a Pending / Rejected head) and the per-entry cap apply, a per-billable Formula head always goes to a
person, and an approved entry reaches a person even when the `cost.post` rule is switched off (`fallbackApproverRole`
Admin). One edit may wait at a time (`pendingCostEditRequest`); a delete is refused while one waits.
**Delete by the creator is SOFT**: `archived_at` / `archived_by` / `archive_reason` on `CostEntry`; `VISIBLE_COST_ENTRY`
(`models/index.ts`) filters `archived_at: null`, so the ledger, the register, rollups and the export drop it with no
per-route code; the only way back is `.setOptions({ archivedOnly: true })` (the `?deleted=1` listing and
`POST /api/costs/[id]/restore`). Finance's DELETE stays the HARD delete. Creators without `finance.view` read
`GET /api/costs?mine=1` (their own rows, `is_mine`, `edit_pending`); the register rows carry `is_mine` and never
the enterer's id. Every edit / delete / restore writes a `financeAuditEvent` through the durable outbox. Suite:
`scripts/e2e-cost-own-edit-delete.mjs`.

### 3.0h "Who is the Operations team?" - one group, now with a second member (center-manager-role, Manish 2026-10-21)

Before: ~70 hand-typed `role === "Operations"` / `["Admin","Operations"]` copies in ~40 files. "Center Manager" is the Operations
rights (default set minus `costs.manage` and the three `*.delete`, 9 of 13 - QA-2996, 2026-10-22, `permissions.ts` `CENTER_MANAGER_WITHHELD`)
confined to the centres in `location_scope`, so the copies became `isOpsTeam` / `isAdminOrOps` / `ADMIN_OPS` from
`src/lib/roles.ts`; the next such role is one line there. Three things deliberately did NOT join the group: account creation
(`api/users/route.ts`, Admin only), the approver pickers (a Center Manager can never approve - `api/approvals` PUT refuses
it, the Admin dropdown omits it), and centre-LESS alerts (public trainer-apply, enrol-otp, portal-lookup stay Operations/Admin).
The scope is `authz.isScoped` reading `ALWAYS_SCOPED_ROLES`; an empty `location_scope` is refused on create/edit and sees
nothing (fail closed). Pinned by the `[CM1]..[CM7]` block at the end of `scripts/e2e-roles.mjs`.

Fix cycle 1 (review Block + Umesh gate items 5 and 6): (a) Rule 38 has a DESTINATION half - `batches/[id]` PATCH (location, room,
trainer), `trainer-requests` POST and `candidates/[id]` PATCH now check where a record is being SENT, not only where it is;
(b) a Center Manager's own-centre FIXED details are bound exactly like a Location login's through ONE group,
`FIXED_EDIT_PARKING_ROLES` / `parksFixedEdits` / `fixedEditApprovalOpts` in `roles.ts`, read by the three doors that carry the
branch (`locations/[id]`, `locations/[id]/rooms`, `locations/[id]/targets`): identity fields refuse, the rest parks as a
`location.edit` request that always reaches Admin for a Center Manager (no dependence on the rule switch); (c) a scope change
applies immediately because `authz.requireUser` already re-reads role and `location_scope` from the User row (5 s cache, dropped
on every users PATCH) - no new mechanism was needed, `[CM7]` pins it.

### 3.0j "Who brought this student in?" - the Mobiliser list, one pick per seat (#7/#8/#9, Umesh 8 Dec, -364)

`Mobiliser` (models/index.ts) is an Admin master list: name, phone, `locations[]`, `rate` per candidate,
`rate_confirmed`, `active`. A blank rate saves `MOBILISER_PLACEHOLDER_RATE` with `rate_confirmed:false`; the
rate is money and is masked without finance.view (`maskMobiliserRate`, master-lists route). Each `BatchMember`
holds one of three states: `mobiliser` (an id), `no_mobiliser:true` ("No mobilisation"), or neither ("Not set").

| Concern | The one place |
|---|---|
| Is this pick allowed for this batch (active, serves its centre)? | `resolveMobiliserPick` (lib/rules.ts) |
| Write the pick to seats (single or bulk, all-or-nothing, audited) | `setMobilisation` (lib/rules.ts) |
| Pick at join | `addMemberChecked` / `assignCandidateToBatch` `mobilisation` arg - every door: roster POST, candidates assign, candidates import |
| The dropdown and the label | `MobiliserPicker`, `useCentreMobilisers`, `mobilisationLabel` (components/ui.tsx) |
| Count x rate cost suggestion | `CostsTab` `mobLines` (batches/[id]/page.tsx); note tag `[mob:<id>]` hides a line once its cost exists |

Not the same concept: `Candidate.source` (free text, older, filled from a sheet's "mobiliser" column) and
`BatchMember.source` (how the seat was created). Both are kept as they are; neither feeds the list above.

### 3.0k "Are we on Manish's certified line?" - Target vs actual certified, per centre (erp06, goal-00 8 Dec)

`Batch.target_certified` is optional; absent means "no target yet", which is not a target of 0. The checkpoint
dates live in `Defaults.report_checkpoints` (a "YYYY-MM-DD,..." string an Admin types). No sheet rows are
loaded from code. Certified means a `CandidateResult` with `result: "Pass"`, as in the rollup.

| Concern | The one place |
|---|---|
| Read or refuse a batch's target (create and PATCH doors) | `targetCertifiedOf` (lib/rules.ts) |
| Read or refuse the checkpoint list | `parseCheckpoints` (lib/defaults.ts) |
| Planned vs actual per centre per IST day, undated Passes, batches with no target | `certificationTrack` (lib/rules.ts), via `/api/reports/certification-track` |
| The table | `CertTrackPanel` (reports/page.tsx) |

Planned at date D is the sum of the targets of non-cancelled batches ASSESSED on or before D, where the assessment
day is `planned_end` + `Defaults.cert_track_assessment_days` (default 6, as Manish's batch plan of 4 Dec: one week of
assessment after training; 0 = the planned end). Actual is the Passes with `assessed_on` on or before D on batches
that HAVE a target - like with like, as the plan's per-centre column; Passes on a batch with no target are counted
apart (`passes_outside_plan`). A centre with no target on any batch is not a row (9 Dec, Umesh: only the running
centres - Basti, Muzaffarnagar, Gurugram - are on the plan; the older centres' finish-only batches stay off the line
until someone gives them a target). A target-only save is allowed on a closed batch, the same carve-out the budget has.

### 3.0o "Who follows up?" - certificate pending and invoice unpaid alerts (alerts, goal-00 9 Dec)

Two rules in the alert engine (`evaluateAlerts`, lib/alerts.ts, rule 8), behind ONE switch
`Defaults.followup_alerts_enabled`, OFF by default (Umesh 9 Dec: "Ship OFF, fill later").

| Concern | The one place |
|---|---|
| Certificate pending: Passes whose `certificate_status` is still Pending (or unset) `cert_pending_alert_days` after `assessed_on`, one alert per non-cancelled batch | rule 8a, lib/alerts.ts |
| Invoice unpaid: `status: "Raised"`, `raised_on` older than `invoice_unpaid_alert_days`, no `paid_on`, one alert per invoice | rule 8b, lib/alerts.ts |
| Who is mailed: typed addresses in `Defaults.followup_alert_emails`, at most 20, one mail per address per tick covering every open alert not yet mailed (`Notification.mailed_at`). An alert raised while nobody is listed goes once the list is filled; a re-raise within 7 days of a mail for the same type+entity (after a manual Resolve) is not re-mailed; a tick where every send failed retries next tick | `parseFollowupEmails` (lib/defaults.ts), rule 8c |
| Settings, validation (days 1..365, real addresses), hidden list for non-managers | Admin, Defaults "Follow-up alerts"; `/api/defaults` |

While OFF: nothing is raised, standing ones resolve, nobody is mailed. In-app alerts go to Admin and Operations plus
the centre's Center Managers (`alertRoles`). Raised alerts dedupe and auto-resolve like every other rule.
[ASSUMPTION] 30 and 45 days and the empty recipient list are placeholders until Umesh names the real ones.
Tests reach the engine through the test-only `/api/test/alerts-tick` (404 outside a `center_erp_ci*` DB, Admin
only); mail runs with MAIL_DISABLED, so an attempted mail is a MailLog row with status "skipped".

### 3.0l "Where is this invoice stuck?" - the party billed and NSDC's verdict (invoice-chain #1-#4, goal-00 9 Dec)

From the Shubhi + Manish call: an invoice is raised to a party, NSDC says Yes, No or Pending (a No has a
reason), a Yes has an approval date, and the money has an expected date. The batch closes on payment
(Rule 52, unchanged). Built from the draft spec before Shubhi's sign-off; each guess is marked
[ASSUMPTION] in the code and the commit.

| Concern | The one place |
|---|---|
| The billed party list (name, GSTIN, address; Admin-only writes, no delete) | `Party` (models) via `master-lists/parties` |
| Refuse a verdict before Raised, a No with no reason, a Yes with no date | `assertInvoiceChainPatch` (lib/rules.ts), called by `updateInvoiceChecked` |
| The four home counts: to raise, waiting for NSDC, NSDC said No, approved and payment awaited | `invoiceChainCounts` (lib/rules.ts), read by `/api/home` as `queues.invoice_chain` |

`Invoice.nsdc_status` has no default: a missing value (every invoice from before this) reads as Pending.
None of the new fields is money, so they are outside `INVOICE_MONEY_FIELDS`, unmasked, and not frozen after
Raised. Paid is not gated on a Yes. The eligible, passed and certified counts were already on the batch
Overview (QA-750 keeps them as separate rows on purpose), so this work adds no fourth copy.

### 3.0m "May a cost form add a new head?" - one switch, one door, one picker (fixed-heads, goal-00 9 Dec)

`Defaults.cost_head_typing` (default true; a missing field counts as ON = the QA-1977 / Q-1006a behaviour). It is read
in exactly two places: the SERVER door, `POST /api/costs` (`new_subhead` with the switch OFF is a 400 that names
Admin > Master Lists > Cost Categories, checked before the name rules), and the ONE picker both cost forms share,
`CostHeadPicker` via `useCostHeadTyping()` (`components/ui.tsx`): OFF hides "Others (add a new head)" and any bare
Others/Misc head (the selected row stays, so an old entry still shows where it sits). Do not add a per-form copy.
A pending-request edit already refuses `new_subhead` (`lib/approvals.ts`), and a request parked before the switch
went OFF still replays as before (a deliberate door: it already needs a second approver). Admin-only through
`defaults.manage`; the checkbox sits in Admin > Defaults > Client contract & uploads and SAVES ITSELF, sending only this
field - the section Saves strip it (as `digest_enabled`, -358), or a page loaded earlier would silently turn it back ON.
While the picker has not read the switch yet it offers no new-head route. Turning it OFF on live is Umesh's decision. Suite: `scripts/e2e-cost-head-dropdown.mjs` FH0-FH6, U-FH.

### 3.0n "What has this trainer been paid?" - a record on the trainer, not a cost (trainer-pay #5/#6, goal-00 9 Dec)

Two things, both stored on `Trainer`, neither a CostEntry: (1) the TOT eligibility payment - the "TOT Payment Done"
move takes `tot_paid_amount` / `tot_paid_by` / `tot_paid_mode` in its payload (`totPaymentFromPayload`, `lib/rules.ts`;
junk is a 400 and the stage does not move, on the bypass path too; the values also get a `tot_payment` audit row), and the ONE cost entry that move already wrote now carries
`tot_paid_amount ?? eligibility_payment_amount ?? 3250`; (2) `Trainer.payments[]` - other payments, each of one of
THREE configurable types in `Defaults.trainer_pay_types` (comma-separated; `parsePayTypes` in `lib/defaults.ts` demands
exactly three distinct names, ≤60 chars; the default names are placeholders "to confirm (Shubhi)"). Confirmed by
Umesh (relayed by goal-00, 9 Dec): they are a record, not CostEntries, so nothing is counted twice against the existing ₹3250 TOT cost line and no approval
is raised; if Finance must see them, that is a new decision. One check for a payment (`validateTrainerPayment`) and
one duplicate key (`trainerPaymentKey`: type|amount|paid_on day as stored, UTC midnight|reference; two real payments that share all four need a reference to differ) serve both doors: `POST/DELETE
/api/trainers/[id]/payments[/pid]` (one at a time, audit `payment_added` / `payment_removed`) and
`/api/trainers/payments/import` (GET = a sample CSV of FAKE rows; POST = preview, `confirm=1` writes only ready rows,
re-checking duplicates against the trainer re-read at write time, `source:"import"`, audit `payments_imported`).
Totals come from `trainerPaymentTotals` (a payment filed under a since-renamed type keeps its own row, so the rows
always add up). All of it needs `trainers.manage` plus the trainer in scope (a Center Manager holds it by default and so sees pay -
confirmed by Umesh, relayed by goal-00, 9 Dec); every pay field is in the list route's
`SENSITIVE_FIELDS` and the detail route only adds totals for a holder. THE MASK COVERS FOUR DOORS WITH ONE LIST (-368): the
trainer list and item routes, `GET /api/batches/[id]` (`batchReadiness` populates the whole trainer, so the route runs
`maskTrainerSecrets` on `readiness.batch.trainer` - `item` is the same object), and `GET /api/audit/Trainer/[id]`
(`trainerSecretAuditFields`, beside the list in `api/trainers/route.ts`, applied in the query as `field: { $nin }`:
drops rows whose field is in `SENSITIVE_FIELDS` or is one of the four audit-only pay fields). `audit/by-user` needs no
filter: it is Admin-only and `trainers.manage` has the Admin bypass. KNOWN, NOT MASKED (open decision, Umesh):
`planTrackerRows` puts `nsdc_remarks` (in the list) on the plan tracker and its export for any signed-in user, by
design since 4578eea; and the TOT cost entry's note carries the payment reference behind `finance.view`. A new place
that returns a trainer document or its trail must go through one of those two helpers; a new pay field goes in the list, a new pay audit field in
`TRAINER_PAY_AUDIT_FIELDS`. The import reads its file with `readUploadedWorkbook` (`lib/workbook.ts`, QA-1023), never
`XLSX.read` directly - a CSV date read without `raw` swaps day and month - and the preview shows each row's `paid_on`
as it will be stored. Screens: Payments section on the trainer page,
"Import past payments" on the trainers list, the three names in Admin > Defaults (own Save button, stripped from the
section Saves). Not built: correcting a wrong `tot_paid_*` after the move (not in the PATCH whitelist). Real trainers
(Manish's 63-row sheet) are imported later, not by this change. Suites: `e2e-trainer-pipeline.mjs` TP1-TP3, PY0-PY17b
(PY14 the CSV day, PY15-PY17b the mask doors, each with an Admin control); `e2e-eval-trainers-ui.mjs` TPU0-TPU6 (TPU4b the preview day).

### 3.0i "Is this a valid new cost entry?" — one check, two doors (-352, Umesh 12 Nov: Edit beside Withdraw)

A new cost entry reaches the server through two doors, and they must accept exactly the same entries:

| Door | Where | Calls |
|---|---|---|
| Post a cost | `POST /api/costs` → `postCostEntry` (`src/app/api/costs/route.ts`) | `validateCostEntryInput(user, body)` then `assertFilableCostHead(body.category)` |
| Correct one's own WAITING cost | `PATCH /api/approvals/[id] {action:"edit"}` → `editPendingCostRequest` (`src/lib/approvals.ts`) | the same two, plus "no new head" and "batch not being deleted" |

Both live in `src/lib/rules.ts`; the code was MOVED out of `postCostEntry`, not copied. A new rule for what a
cost entry may hold goes into `validateCostEntryInput` and so reaches both doors. The approver's twin of the
edit is `decideApproval`'s `seenRevision`: a decision is pinned to the request `revision` the approver saw (bumped only by the raiser's edit; not `updatedAt`, which background audit writes also move) (the
route pins it to the version its own pre-checks read even when the screen sends nothing), so a raiser's edit
and an approval can never both win. The approvers' bell + mail after an edit go through `alertApprovers`, the
same function `requireApproval` uses when the request is raised (pulled out of it, not copied), so the
audience and the masking cannot drift between "raised" and "updated". A cost-EDIT request (`payload.kind`)
is not editable here: it is withdrawn and the ledger row edited again.

**Bills (-353, Umesh 12 Nov: only before approval; #11, Shubhi ma'am 7 Dec + Umesh 8 Dec: REQUIRED, every role).**
`CostEntry.bill_files` is a list of `/erp/api/files/<32hex>.<ext>` URLs. `validateBillFiles` (inside
`validateCostEntryInput`, so both doors: `POST /api/costs` and the raiser's edit of a waiting entry) refuses an entry
with no bill (400, `COST_BILL_REQUIRED`) and takes at most `COST_BILL_MAX` = 3 (was 5). Both constants live ONCE in
`lib/validate.ts`, shared by the server and the form. System-made rows (auto TOT cost, the approval replay) do not pass
through the validator and need no bill; entries already waiting without one can still be decided. The form field is ONE
component, `BillField` (`components/ui.tsx`), used by BOTH cost forms (`/costs` and the batch Costs tab; pinned by
QA-1828b in `check-user-copy.mjs`); each disables Add/Save until a bill is attached. The batch tab's trainer-fee
suggestion ("Add as cost entry") now FILLS that form instead of posting, so the bill is attached the same way.
Each bill must be a ready `StoredFile` uploaded by the same user and not already on a ledger row or another
waiting request. The field travels on: `postCostEntry`; both ledger-create sites of the approval replay
(`approvals/[id]/route.ts`); `PENDING_COST_EDIT_FIELDS`; `COST_ENTRY_IMMUTABLE_FIELDS`; the register row. It is kept
OUT of the paths that change an approved entry, on purpose: the finance PATCH whitelist (`costs/[id]/route.ts`),
`COST_EDIT_FIELDS` and `COST_OWN_FIELDS`. `DELETE /api/files/[name]` refuses (409) a file on a ledger row or on a
Pending/Applying request's `payload.bill_files`. `maskApprovalMoney` swaps the links for `bill_count` for a reader
without `finance.view` (a bill shows the amount); the raiser's own views put the links back. The delete snapshot
(`costDeletionSnapshot`) is unchanged and does not carry the bills.

**Spent by (#10, Shubhi ma'am 7 Dec + Umesh 8 Dec), apart from "Requested by" (`entered_by`).**
`CostEntry.spent_by` (a User id) + `spent_by_name` (the name, always stored; for "Other" it is the only value). A new
entry must say who spent it: `normaliseSpentBy` (end of `validateCostEntryInput`, so both doors) takes EITHER
`spent_by` = an active user's id OR `spent_by_other` = a typed name (2 to `COST_SPENT_BY_NAME_MAX` = 80 characters,
spaces tidied), never both, else 400 `COST_SPENT_BY_REQUIRED`; it writes `spent_by_name` itself (a client cannot
set it). The form field is ONE component, `SpentByField` (+ `useSpenderNames`, `blankSpentBy`, `spentByReady`, in
`components/ui.tsx`), on BOTH cost forms (pinned by QA-1828b), pre-filled with the person entering; its list is
`GET /api/users?names=1` (costs.manage; names and ids of active users only). The field travels exactly as
`bill_files` does (postCostEntry, both replay sites, `PENDING_COST_EDIT_FIELDS` + `spent_by_other`,
`COST_ENTRY_IMMUTABLE_FIELDS`) and is likewise kept OUT of every post-approval edit path. Old entries have neither:
they show "—" and filter as "Not recorded" (`COST_SPENT_BY_NONE`). Filter `spent_by` = `u:<id>` / `n:<name>` /
`none` (`parseCostFilters`; options from `costSpenderOptions`, applied by `filterCostsBySpender`) on `GET /api/costs`
and the Finance register (`costRollup`, which also gives each register row `spent_by`); the Excel export has the column.

### 3.0c "The earliest a centre could start" — collapsed in -168 (QA-509)

**FOUR implementations, and the concept was not on this map at all** — which is how it reached four.
A checker found it while checking the unit that added the fourth.

**Read the next sentence carefully, because it is the whole method:** the row QA-461 was written from
said *"the identifier appears NOWHERE in `src/`"*. Measured (QA-521): the **identifier appeared
ONCE** — in a comment, on the line directly above one of the implementations, spelling out the
formula and its weakness — while the **concept had THREE implementations**. A grep for the name found
one hit; a census of the behaviour found three. **Searching for a name is not a census**, and this
row exists because the difference between those two numbers is where the other three copies lived.

| Was | Formula |
|---|---|
| `batches/page.tsx` — computed IN THE BROWSER | `max(mobilisation lead, trainer.available_from)` |
| `api/batches/route.ts` — the create door | the same thing, written again |
| `api/batches/[id]/route.ts` — the reschedule door | the same thing, a third time |
| `rules.ts earliestPossibleStart` — added by -164 | `max(mobilisation, trainer availability AND cap, first free room)` |

The first three knew nothing about **rooms**. Measured on a centre whose only room was held until
22 June 2029: a create with a start of 15 January 2029 produced **`warning: ""`** — not a different
date, **no warning at all**. Silence about a date that cannot work is worse than a wrong date,
because there is nothing there to doubt.

**Now:** `earliestPossibleStart(location, { trainerId })` in `rules.ts` is the ONLY definition, and
`earliestStartNote(res)` beside it is the ONLY sentence — built from the same `basis` the
calculation returns, so the words cannot drift from the number they explain. Readers: the create
door, the reschedule door, and `GET /api/plan-batch` (which the batch form now asks instead of
computing). `mobilisation_lead_days` is READ in exactly one place in `src/`.

**Do not re-grow this.** A screen that wants the figure asks `/api/plan-batch?location=…&trainer=…`;
it does not recompute. Pinned by the QA-509 block in `scripts/e2e.mjs`, which asserts the three
doors name the SAME date on a room-constrained centre — a disagreement test, not a presence test.

### 3.0b "How a person is named" — collapsed over -160/-161, and a warning about this row's own history

**The rule (REQ-389):** wherever a list can contain two people with the same name, each row shows
something that tells them apart — **the portal ID when present, otherwise the phone**. A name alone
is never sufficient identification on a screen a person acts on.

**Where it lives:** `lib/person.ts` — `personLabel` (name + separator), `personSeparator` (the
separator alone, for surfaces that render the name themselves), `personList` (a joined list).
It sits in a **neutral** module, not `lib/client.ts`, because that file opens with `"use client"`
and no API route could import it — which is *why* seven server-side copies existed.

**Readers, measured at `-161` rather than asserted:** `batches/[id]/page.tsx` (the Closure blockers,
the portal-ID line, the complete-batch plan, the Attendance name column, the tap-present grid),
`candidates/page.tsx`, `trainers/page.tsx`, `api/candidates/import`, `api/trainers/import`,
`lib/duplicates.ts`.

**Read this part before trusting the row above it.** Three consecutive releases claimed this
concept was collapsed and each claim was false when measured:

| Release | Claimed | Measured by the check |
|---|---|---|
| `-158` | one tooltip fixed, "a class" | the sibling one line above still bare |
| `-159` | four surfaces, "the class" | **seven**, one printing three identical names in visible copy |
| `-160` | *"the ONLY definition"* | **seven more** hand-written copies elsewhere in `src/`, one of them inside `lib/duplicates.ts` — the duplicate-**candidate** detector's own message |

The surface that hid longest was `batches/[id]/page.tsx`'s Attendance name column
(`sub={r.sidh_candidate_id ?? undefined}`) — **the line REQ-389 was written from**, and an open S2
(QA-430) on this project's own ledger the whole time. It survived three censuses because every one
of them searched for `.map(…).name` joins, and that line has no join and no `.name` in it.

**What guards it, and what the guard cannot do** (`scripts/check-user-copy.mjs`):

- **Check A — whole-app, precise.** No file outside `lib/person.ts` may write the
  `name (separator)` template by hand. This caught a seventh copy the maker had missed.
- **Check B — scoped, and the scope is a confession.** It flags a `.map(…)` that reaches a bare
  name and joins it, on the three screens this concept was measured against. Run app-wide the same
  shape reported 11 sites of which four were centres, a generic array renderer, and a
  certificate-filename list whose file column *is* the separator. **Asking "is this list people?"
  is a semantic question and a regex cannot answer it.** A check that fails on non-defects gets
  narrowed by the next person until it is green — which is how three previous versions of this
  check came to exist.
- **Known blind spots**, listed so nobody rediscovers them: a person list on a screen outside the
  scoped set (filed as **QA-487**); a name rendered with no join and no `.name` token, which is how
  QA-430 hid; string concatenation instead of a template literal in check A.

**The transferable lesson, which is why this row is this long:** the failure was never the tooltips.
It was asserting closure — on this map, which is the first thing every session reads. Three times a
wrong row here would have told the next reader the concept was safe. Say what was measured, and
name what was not.

### 3.1 The roster-add doors — the QA-273 drift is CLOSED (qa-import-into-batch, release -325)
| Door | Where | How it joins |
|---|---|---|
| Single add | `api/batches/[id]/members/route.ts` (POST) | `assertBatchJoinable` + `assignCandidateToBatch` |
| Bulk assign | `api/candidates/assign/route.ts` | `assertBatchJoinable` + `assignCandidateToBatch` per candidate |
| **Excel importer, "Add to batch"** | `api/candidates/import/route.ts` (optional `batch` field) | `assertBatchJoinable` + `assignCandidateToBatch` per row, after the insert |
| Public batch-registration link | `api/public/register/[token]/route.ts` (A-03, `qa-247`) | calls `addMemberChecked` only, so it inherits Rule 20, the QA-945 future-interest gate and the joined-on rule |

**SoT (done at -325):** the join-eligibility + adoption block is in `rules.ts` beside `addMemberChecked`:
`joinRefusalFor` (other centre with the walk-in exemption, other job role, archived, Upcoming-batch
interest), `assertBatchJoinable` (404, Rule 38 scope, closed, Rule 1), `assignCandidateToBatch`
(`joinRefusalFor` -> `addMemberChecked` -> programme adoption -> centre adoption + its audit -> the
BatchMember "assigned" audit) and the two sentence builders `rule20Sentence` / `upcomingInterestRefusal`.
The members and assign routes used to be two verbatim copies (QA-273); they are callers now, and
`scripts/e2e-import-into-batch.mjs` pins that one place spells each refusal sentence. Behaviour deltas of
the move, said out loud: the bulk-assign door gained Rule 1 (a halted centre refuses joins - the single
door already did), and the single door's audit text now names the batch code instead of its id.

**The importer's batch mode (-325) is an *add*, never a second candidate.** With a batch chosen, a row
whose APAAR / portal Candidate ID an existing candidate already holds is NOT inserted (that was the
QA-991 duplicate-creation path); the preview lists the holder (name + link only inside the user's
Rule 38 scope - outside it the holder is described by nothing identifying) with a checkbox, and only
ticked holders are joined to the batch (a tick counts only if the id is one this sheet resolved to).
Without a batch the importer is byte-for-byte what it was (QA-991 still drops the held ID and imports the
row). Both `candidates.manage` AND `candidates.assign` are required when a batch is named, enforced on the
server. There is no database transaction on the standalone mongod, so truthfulness comes from re-deriving
every fact at commit, per-row try/catch, and reading back what landed after a failed insert:
`batch_result.created = assigned_new + created_not_assigned.length`.

**QA-1189 — why the heading changed.** This section said "Two" for a release after a third caller
existed, and the unit that added it (`qa-247`) cited this very section three times as its
justification for routing through `addMemberChecked`. A map that is cited as a reason and is wrong
about its own subject is worse than one nobody reads. **Capacity, since QA-1187:** "is there room on this
roster" now has ONE answer and all three doors give it. Joining WARNS and admits
(`addMemberChecked` :614, `Roster is now N of target M`); only **Rule 48** in `updateEnrollment`
(:665) REFUSES, and only when somebody tries to *complete* enrolment past the target. Joining and
enrolling are two events with two rules, deliberately. The public link briefly carried a third
answer — it refused the join outright — which turned an anonymous registrant away from a roster a
staff member could have added them to; that is gone. What replaced it is the warning **reaching
somebody**: the operator is told when a link is minted for a batch already at target, and the form
stops promising a seat it cannot promise.

### 3.2 The candidate intake doors — **live gap, QA-275**, and it has now bitten twice more

`public/register/[token]` writes the 9 government fields; `public/enrol-otp` (:150) writes **none**.
S18-02/QA-261 fixed one door. **SoT:** one shared `publicCandidatePayload()` both routes call.

**Count the doors before adding a field: there are FOUR, not two.** The staff create route, the staff
edit route, and the two public ones — and a field is only real when every one of them accepts it. The
recorded failure mode is not a 500, it is silence: a door that does not accept a field returns 200 and
drops it, so the value looks saved and is gone on the next read (the -116 lesson, which cost a whole
release when the government fields were creatable but not editable).

Two fields added 2026-08-24 are the current test of whether this row is being read:

| Field | Staff create | Staff edit | `public/register` | `public/enrol-otp` | Import catalog |
|---|---|---|---|---|---|
| `aadhaar_no` (QA-903) | yes | yes | yes | yes | yes |
| `apaar_id` (QA-902) | yes | yes | **no, deliberately** | **no, deliberately** | yes |
| `batch_interest` (QA-945) | yes | yes | yes | yes | yes |

**And `batch_interest` says “Upcoming batch” on screen while it stores `"Future"`.** The client
renamed the two choices on 2026-08-25 (QA-1190) and Umesh confirmed it as a wording change only:
the enum values are live data on real candidate records, so renaming one is the add→migrate→remove
dance of LANDMINE 1, not an edit. The one place the two vocabularies meet is `FUTURE_INTEREST_TAG`
in `src/lib/candidate-journey.ts` — import it, never re-spell it. `scripts/e2e-blindspot.mjs` pins
that no file under `src/` still uses the old words (“future batch”, “current intake”), with
`src/lib/version.ts` excluded because its release notes must keep saying what each release shipped.

**Read `apaar_id`'s two "no"s as a decision, not as this row biting a third time.** Asked directly on
2026-08-24, Umesh chose the staff doors, the drawer, the Excel import and the batch roster, and did
**not** choose the public self-registration forms — the same posture `sidh_candidate_id` has always
had, and for the same reason: a portal-issued id is read off the government portal by a centre, not
recalled by a student filling in a form. If a later cycle adds it to the public doors, that is a new
decision of Umesh's and this line is the evidence that its absence was never an oversight. It also has
a **FIFTH** write door the other rows do not have — `PUT /api/batches/[id]/results`, the Closure card,
on `closure.manage` so a Trainer can fill one in (QA-747's ruling, now serving two fields).

**`aadhaar_no` also reversed a standing decision, so do not trust older comments about it.** Until
2026-08-24 this product deliberately held no Aadhaar number: `models/index.ts` said `id_reference` is
"NOT the Aadhaar number itself" and `export-sidh` shipped its `aadhaar_or_vid` column blank on purpose.
Umesh reversed both. THREE consequences ride with it and are not optional — `scripts/mirror-prod.mjs`
REDACT (QA-536: no local mirror may carry live Aadhaar), `lib/audit.ts` `AUDIT_MASK_FIELDS` (the audit
trail must not become the leak), and its deliberate absence from `searchFields` and every table column.

**There are now FOUR government-ID fields on a Candidate and they are not interchangeable** —
`aadhaar_no` (the Aadhaar), `apaar_id` (the APAAR academic account), `sidh_candidate_id` (the portal
CAN id), `id_reference` (anything else). QA-414 measured 55 live candidates whose portal id landed in
`id_reference` because it was the closest-looking option on a screen that did not offer the right one.
Four such boxes side by side is that same trap, widened again — and **two of the four are 12-digit
numbers**, which is the closest resemblance any pair on this schema has ever had.

That pair has one guard, and **it is NOT uniform across the doors — say it exactly, because the
first version of this paragraph said "every door … refuses" and that was a false universal in the
anti-drift map itself** (QA-949, found by the qa-232 checker). The truth, per door:

| Door | On an APAAR equal to that candidate's Aadhaar |
|---|---|
| `api/candidates/route.ts` (create) | **refuses**, 400, naming which box it is |
| `api/candidates/[id]/route.ts` (edit) | **refuses**, 400 — and in BOTH directions since QA-950, because asking only "is this APAAR the Aadhaar?" let the operator set the APAAR first and the Aadhaar second and walk straight past it |
| `api/batches/[id]/results/route.ts` (Closure card) | **refuses**, 400, via the `crossCheck` hook |
| `api/candidates/import/route.ts` (Excel) | **REPORTS, never refuses** — `apaar_same_as_aadhaar` on the preview and the confirm |

The importer differs on purpose and the difference is the QA-141 ruling, not an oversight: a client's
sheet is client data and a row is never dropped over format. What is unacceptable there is silence —
and silence is what it did until QA-949, on the one door where QA-414's 55 records actually arrived.
This is the only one of the four confusions that is knowable at the door at all; the rest are
discoverable only when the government portal rejects that student. `apaar_id` also rides `scripts/mirror-prod.mjs`
REDACT with `aadhaar_no`, but is **NOT** in `AUDIT_MASK_FIELDS` and **is** in `searchFields` — it is a
number a centre quotes back to the government and searches on, which Aadhaar is not. That split is a
decision; if it is wrong, it is Umesh's to flip.

### 3.2b Delete is a RIGHT now, not a role — QA-904 (2026-08-24)

All three delete verbs already existed with their safety refusals and were shut behind a hard-coded
`user.role !== "Admin"`. The team saw no button and reported the feature as absent, which is worth
remembering: **a capability nobody can reach is indistinguishable from one that was never built.**

`candidates.delete` · `trainers.delete` · `batches.delete` — three separate keys (Umesh's call), so a
centre principal can clear a junk candidate row without also being able to erase a trainer or a batch.
Defaults: Operations all three, Location only `candidates.delete`, Enrollment and Trainer none.

**Delete is deliberately NOT folded into `.manage`.** Editing a record and destroying it are different
powers — `assertTrainerDocDeleteInScope` exists in `rules.ts` for exactly this reason, because document
DELETE had to be narrower than document read/upload.

**The safety refusals are unchanged and must stay that way**: a candidate with batch history is Dropped
(409), a trainer referenced by a batch is Dropped (409), a batch carrying any recorded work is Cancelled
(409). Widening who may press a verb is the reason to keep what it refuses strict, not to relax it.

**Readers to keep in step (four UI gates + three routes):** `api/candidates/[id]`, `api/trainers/[id]`,
`api/batches/[id]`, and the buttons in `trainers/page.tsx`, `batches/page.tsx` (Planning row, Edit mode
only — pinned in `check-user-copy.mjs`), `batches/[id]/page.tsx`, and `candidates/page.tsx`.

**Live-behaviour warning (QA-036 pattern, and it has caught people here before):** changing
`DEFAULT_ROLE_PERMISSIONS` changes NOTHING on production. `getRolePermissions` (`permissions.ts:98`)
returns a role's STORED `RolePermission` row when one exists and only falls back to the defaults when it
does not — and every role on production already has a stored row. The three new toggles must be ticked
in the matrix (`PUT /api/permissions`) and read back, or Operations and Location see exactly the missing
buttons they see today.

### 3.2d Money is the one thing an Admin does not get for free — QA-1825 (2026-09-05)

Karunn, on the finance call: *"cost ki approval keval aur keval Manish ji aur mere paas hogi aur
visibility keval aur keval Manish ji aur mere paas hogi… kisi ke bhi paas nahi hogi **chaahe super
admin ho, super admin ka kaaka ho**."* Until this change that sentence was **inexpressible**: the
Admin role short-circuited to `true` in five places (`permissions.ts` ×3, `components/shell.tsx` ×2),
`User.revoked_permissions` is documented as *"Meaningless on an Admin"*, and `PUT /api/permissions`
refuses to edit the Admin row at all.

**Two mechanisms, deliberately layered.** Umesh's primary control is identity — **only Karunn, Manish
and Shubhi hold the `Admin` role**; every other account is a non-Admin role. The code half is the
backstop for the day a fourth Admin exists anyway:

- **`NO_ADMIN_BYPASS`** (`permissions.ts`) is the ONE list of keys the Admin short-circuit does not
  open. Today: `finance.view`, `finance.approve`. All five short-circuits read it; none restates it.
- The client two cannot import `permissions.ts` (mongoose), so **`GET /api/permissions/me` ships the
  list as `no_admin_bypass`** and `shell.tsx` reads it from the payload — the same device, for the
  same reason, as `REPORT_LABELS` travelling to the report page (§1.4).
- **`DEFAULT_ROLE_PERMISSIONS.Admin` is `PERMISSIONS` MINUS those keys.** Not belt-and-braces: the
  defaults are what a role with no stored `RolePermission` row falls back to (every fresh install and
  every test DB), and `PUT /api/permissions` cannot edit the Admin row, so a default of "every key"
  would leave no way to take finance back off.
- The three named people receive them through **`User.extra_permissions`** — per-user, auditable, and
  exactly the "named list" Umesh asked for.

**`requireFinance(user, "view" | "approve")` is THE money door.** Every finance surface asks it rather
than naming a key: `api/costs` (GET), `api/costs/[id]` (PATCH/DELETE), `api/invoices` (GET),
`api/batches/[id]/invoice` (PATCH). `"approve"` asserts both — an approver must be able to see what
they are deciding.

**What did NOT move:** `costs.manage` still governs POSTING a cost, and stays open to whoever the
Admin grants it to (*"cost ki entry apne-apne level ki koi bhi karta hai"*). Splitting the right is
what finally removed the `user.role === "Operations"` hardcodes in `api/costs/route.ts` and
`api/invoices/route.ts` — they existed because *"an ordered none<view<edit lattice cannot express
edit-without-view"*, and two rights express it directly. `"Mark Ready for Invoice"` is a **closure**
act (`closure.manage`), not a money act, and stays outside the gate.

**Readers to keep in step:** the four routes above, plus the UI gates in `(app)/costs/page.tsx`
(`postOnly` now asks `finance.view`, not `role === "Operations"`) and `(app)/batches/[id]/page.tsx`
(the Costs TAB and the Closure tab's invoice controls).

### There are TWO rules here, and cycle 1 shipped only one - QA-1834 / QA-1835 / QA-1836

`requireFinance` is a **door** rule: refuse the request. Cycle 1 applied it to the four endpoints
whose entire purpose is money and declared the CEO's sentence enforced. A checker then created an
Admin with no finance grant and read `amount=128500` off **three other endpoints**:
`batches/[id]/closure` (Rule 38 scope only), `/api/home` Queue 6 (a bare `["Admin","Operations"]`
role check, on the first screen after login), and `audit/[entity]/[id]` (the invoice PATCH audits the
whole patch, and `"invoice"` is in neither `AUDIT_MASK_FIELDS` nor `AUDIT_SECRET_FIELDS`).

A door rule is the wrong instrument for those three, because **they legitimately serve non-finance
callers**: Operations needs the closure screen, everyone needs Home, and a 403 would break the very
closure flow the ruling protects. Umesh, asked directly, ruled ***"sirf paisa chhupao, status sabko
rehne do"*** - which is not a door rule at all but a **field** rule. Hence:

- **`INVOICE_MONEY_FIELDS`** (`permissions.ts`) - `amount`, `invoice_no`, `raised_on`, `paid_on`. The
  single statement of what counts as money, exactly as `NO_ADMIN_BYPASS` is for keys. `status` and
  everything derived from it (`settlementStage`, the batch-list column, the Closure heading) is
  deliberately **not** in it.
- A masked field is **omitted, never zeroed** - a client rendering `amount ?? 0` would print a
  confident 0, which is worse than nothing because it looks like an answer.
- **The audit trail is masked on READ, never on write.** Write-time masking would destroy the number
  permanently for the three people who are supposed to see it, and a log that has forgotten the
  amount cannot answer "kaunsa admin, kya kiya" - the whole point of the named-approver history.

**`check-user-copy.mjs` pins all of it, and its own shape is the lesson of this unit — it took three
cycles to get right, and each miss is worth remembering because they are different mistakes.**

- **Cycle 1** listed four route paths by hand. A fifth door could not trip it, and three did, behind
  a green wall.
- **Cycle 2** derived the population instead — but from *"names `Invoice` or `CostEntry`"*, which
  missed **`audit/by-user/[id]`** (it names `AuditLog`). Its sibling `audit/[entity]/[id]` had only
  entered the population **by accident**, importing `Invoice` for an unrelated scope map. Money
  reaches a reader through the **trail** as readily as through the document, so `AuditLog` is part
  of the population now, not a special case. The third `AuditLog` reader, `batches/route.ts`, does
  `.select("entity_id")` — ids, never values — and that is written into its exemption.
- **Cycle 2's pin could also be satisfied by a constant:** it asserted a masker was *called*, not
  that it was called with a real decision, so `maskInvoiceMoneyList(docs, true)` restored the
  `/api/home` leak with the wall still green. The flag is now read by **balancing parentheses** —
  a regex cannot reach it, because that call wraps a ternary containing
  `Invoice.find(...).populate(...)`, so `[^)]*` stops at the first inner paren.

- **Cycle 3** added `AuditLog` and was blind to `ApprovalRequest` — which names **no money model at
  all**. A parked cost carries its figure twice: in a generic `payload.amount`, and interpolated
  into a human sentence (`Cost entry ₹128500 (…)`) built at `api/costs/route.ts`. **No population
  derived from model names can ever reach that.**

So the current rule is: every `route.ts` under `src/app/api` naming `Invoice`, `CostEntry`,
`AuditLog` or `ApprovalRequest` must call `requireFinance`, **or** mask with a flag that is a named
identifier assigned only from `hasPermission(user, FINANCE_VIEW)`, **or** sit in a commented
`EXEMPT` map with a written reason. `INVOICE_MONEY_FIELDS` is also pinned as genuinely single: no
other file may declare a string-array whose element set is exactly those four (that claim was
asserted here and was FALSE when written — `rules.ts` held its own copy).

### The pin is a floor. The PROBE is the guarantee.

**Five money leaks were found in this unit, one per cycle, and every one was found by poking a
running server and grepping the wire. Not one was found by a structural pin.** Four cycles each
bolted another noun onto the population after a leak, and each was blind to the next.

So `scripts/e2e-roles.mjs` carries a **runtime money-leak probe**: a list of endpoints, walked as a
genuine ungranted Admin and as Operations, failing if `"amount":`, `"invoice_no":` or a `₹` figure
comes back. It is deliberately dumb and wide — it does not know which endpoints are supposed to carry
money, only who must not receive it — and it has a positive control asserting the same walk *does*
return money to a grant-holder, so it can actually fail. **Adding an endpoint to it is one line. If
another door appears, widen the probe, not the regex.**

**The probe has its own completeness problem, and pretending otherwise would repeat the mistake it
was built to end.** The eighth door (`ApprovalRequest`'s audit row, QA-1850) was missed by the probe
even though its regex would have matched the payload — because the **endpoint list** walked the
seeded admin's trail while the leak sat on the *initiator's* trail and on an entity URL neither
entry named. As the cycle-4 checker put it: *completeness moved from "which model names" to "which
URLs" rather than disappearing.* Two things follow, and both are cheap:

- **A probe entry is not one URL, it is a shape.** When a route takes an id, walk it for every actor
  that can appear in it — the initiator as well as the approver, the entity as well as the person.
- **A green probe still needs its fixture asserted.** It has passed vacuously twice: once on an
  empty approvals queue (`cost.post` ships disabled, so nothing had parked), once because the mutant
  hit a branch the test never exercised. It now parks a real cost, asserts a grant-holder can see the
  figure, and exercises both decide verbs.

**Four instrument failures came out of this unit and they are all the same shape — a green line that
means nothing** (a `perl` mutation that silently matched nothing; a vacuous probe; a mutant and a
test that never met; an assertion that pinned page volume rather than the rule). In this codebase,
that is the first thing to check about a passing test, not the last.

Known limit of the pin, stated rather than papered over: a route obtaining money indirectly through
`lib/` is not caught (`rules.ts` and `alerts.ts` are the lib readers; both emit a status or a label,
never a figure). The probe does not share that blind spot — it reads what actually goes over the
wire, whatever produced it.

### 3.2e The approval half — QA-1826 / QA-1827 / QA-1844 (2026-09-05)

§3.2d is about who may **see** money. This is the other half of the same CEO sentence — *"कॉस्ट की
**अप्रूवल** … और **विजिबिलिटी** …"* — and it went untouched through six cycles of the first half.

- **Deciding money needs `finance.approve`.** `POST /api/approvals/[id]` gated on `approvals.decide`
  alone, so an Admin with `finance.view: null` approved a parked cost — 200, persisted, their name
  on it. Which actions count is derived from the payload's **effect** (`cost.post`,
  `invoice.raise`, `invoice.paid` — the replays that write or move money), not a hand-kept list; the
  rest stay on `approvals.decide` so the queue does not leave the Operations users whose job it is.
  **The gate runs BEFORE `decideApproval`** — gating after it would refuse the caller *after*
  persisting their decision. A **Rejected is gated too**: refusing a payment is a money decision.
- **Everyone parks.** `requireApproval` had `if (user.role === rule.approver_role && user.role ===
  "Admin") return null;` — which made the self-approval refusal in `decideApproval` **unreachable**
  for the one role that most needed it: nothing had been parked to refuse. Gone. The
  ships-switched-off guarantee is untouched — a *disabled* action still returns `null`.
- **`ApprovalRule.approver_users[]` narrows the role, never widens it.** Empty list ⇒ the role
  decides exactly as before, so every existing rule is unchanged. `ApprovalRequest` **snapshots**
  the list at park time: who was entitled to decide a request is a fact about the moment it was
  raised, and reading it live would let a later rule edit rewrite who *could have* approved
  something already in the queue — which is the question an audit asks.
- **`Notification.user_target[]` and `mailUsers()`** exist because an alert could only be addressed
  to a **role**, so a money approval rang for every Admin. The inbox rule: if `user_target` is set
  you must be in it; absent or empty, the role decides as before.

### 3.2c A comment does not enforce the rule it states — and the author is the least protected

**Four times on 2026-08-24, in three different sessions, someone wrote a true sentence beside code
that contradicted it — and in every case the person who wrote the sentence was the one who broke it.**
This is not a documentation problem. Every one of these shipped or nearly shipped, and none was caught
by a type checker, a lint rule, or a wall, because nothing in the toolchain compares prose to code.

| What the words said | What the code did | Found by |
|---|---|---|
| `validate.ts`: "bulk import keeps the normalize-and-report lane" | there was **no such lane** for that field; a checksum failure and the literal `NOT-AN-AADHAAR` both imported silently | checker, QA-941 |
| Import warning: "the SIDH export will carry it as-is" | the **same commit** made the export carry nothing (QA-942) | checker, QA-971 |
| `validate.ts`, in capitals: APAAR must NOT go through the Aadhaar rules, because a real APAAR begins with 1 | the comparison was routed through `canonicalAadhaar()`, which refuses leading 0/1 — so the guard **could not fire on the live sample number** | checker |
| A commit message: "placed above the optional government block" | it was **inside** that block, under a heading reading *"All optional"* — on the one question that decides whether a candidate joins the batch | **a live screenshot**, not a diff |

**Why the author is the worst-placed person to catch it:** they read their own intent. The sentence
describes what they meant to build; the code is what they built; and re-reading the pair confirms the
intent both times. QA-727 is the earliest instance on this ledger — an excuse that named a safeguard
which did not exist — and it was repeated one release later **by someone who had read QA-727 and
quoted it in the commit message**.

**What actually catches it, in the order they proved effective:**

1. **A pin on the SENTENCE.** Where a message states what another part of the system will do, assert
   the string. `e2e-blindspot.mjs` now asserts the import warning does not say `carry it as-is` and
   does say `blank` — a string assertion, because no behaviour changed and only a string was wrong.
2. **Reading the published page, not the diff.** The placement fault was invisible in review and
   obvious in one screenshot. A rendered page answers "where is this, and what is it next to"; a diff
   cannot.
3. **A fresh reader who has no access to the intent.** Three of the four were found by a checker.
4. **Writing the history rather than a clean sentence.** When one of these is corrected, leave the
   correction visible — `validate.ts` keeps *why* its claim was once false. The failure was never the
   missing code; it was asserting the code existed, and a tidied comment erases the only evidence of
   that.

**A pin on prose has its own trap, and it bit within the hour.** The first placement pin searched for
the bare phrase `Government registration details` — and matched the fix's own COMMENT, which names
that block while explaining the mistake. The pin failed while the code was right. **Match the rendered
markup (`? *`, `>...<`), never the bare words:** a check that cannot tell code from a comment about the
code is not a check.

### 3.3 `public/trainer-apply` never adopted `lib/validate` — **live hole, QA-274**
`:26` `S(body.phone).replace(/\D/g,"").slice(-10)` + `:56` `length !== 10` + `:58` its own email regex.
`99999999999999` → last ten → passes. This is exactly what -126 fixed on `p/register`, whose comment
says *"every other path in the product uses lib/validate."* It did not. **SoT:** `validate.ts`.

### 3.4 Two `parseSheetDate`, same name, different semantics — wires PINNED 2026-08-25 (QA-1103), and this row's own fix prescription was UNSHIPPABLE
`rules.ts:166` (Excel serials, ISO, day-first, range-validated, null on failure — "never guess,
never drop silently") vs `field-catalog.ts:29` (no serials, parses "6th July", **defaults the year
to the current one**). Callers: the two importers (`candidates/import`, `batches/import` → rules)
vs the automated watch ingest (`tab-mapping` → field-catalog). Same signature — a crossed import
compiles silently and changes which YEAR a dob or planned_start lands in.
**This row used to prescribe:** *"SoT: `rules.ts`; `field-catalog` should delegate and keep only
its extension."* **That instruction cannot be followed and never could:** `field-catalog.ts` is the
SECOND import-free pure module — `candidates/page.tsx:8` (a client component) imports it, and
`rules.ts` pulls the mongoose models, so delegating would drag mongoose into a client page. Kept
here corrected rather than deleted (§3.2c: the history is the evidence). The real merge is roadmap
unit **D12** — parser moves DOWN into a pure module, `rules.ts` re-exports (the `normalizeCan`
shape from §3.0) — and is **gated on two open Umesh decisions**: D-1 (the "6th July" year rule:
keep the guess, report-by-row, or sheet-anchored) and D-2 (bless `lib/dates.ts` or widen a pure
module's charter). Until then `check-user-copy.mjs` pins the freeze: exactly TWO declarations
(rules + field-catalog), each caller wired to its own parser, and `field-catalog.ts` import-free.

### 3.5 Five phone normalizers — and the SIXTH this row never listed, which was the worst one
`validate.ts:14` `canonicalPhone` (STRICT — the canon) · `duplicates.ts:7` `normalizePhone` (LOOSE
compare key, deliberately different) · `field-catalog.ts:25` `phone10` · `messaging.ts:16` `tenDigits`
(byte-identical to `phone10`) · `locations/page.tsx:52` `normPhone` (inline 5th).
**A sixth existed and this row did not know it (deleted 2026-08-25, QA-1087):** `lib/rules.ts`
exported a SECOND `canonicalPhone` — same name as the canon, INVERTED contract (`"12345"` came back
`"12345"`; the canon returns null and the caller refuses). Residue of the `-191` plan-share key that
`-195`/QA-618 removed; measured at zero callers before deletion. The hazard was the name, not the
dead code: every call site writes `canonicalPhone(x)!`, which compiles unchanged against either copy,
so one auto-import stored an unvalidated fragment as a phone of record. Now pinned in
`check-user-copy.mjs`: exactly ONE `canonicalPhone` declaration in `src/`, at `lib/validate.ts`,
declaration-matched (the identifier appears in ~8 comments and a release-note string).

### 3.6 `TRAINER_PIPELINE` — 8 copies of one 12-value list (-366 added Awaiting TOT)
`models/index.ts:26` (**SoT**) · `rules.ts:1792` `TRAINER_FLOW` (edges — keys must match) ·
`rules.ts:2137` `NOMINATED_STATES` · `trainers/[id]/page.tsx:19` `JOURNEY` (10) ·
`trainers/page.tsx:121` `STAGES` (11) · `ui.tsx:74` `CHIP_COLORS` (a missing key silently greys) ·
`open-positions/route.ts:23` `STAGE_BUCKETS` · `trainers/import/route.ts:19` `STAGE_ALIASES` ·
`trainers/page.tsx:278` `FULL`. **Adding a stage today needs eight coordinated edits.**

### 3.7 `TRAINER_DOC_TYPE` — 3 copies + a subset
`models/index.ts:42` (**SoT**, 9 values) · `trainers/[id]/page.tsx:25` (verbatim re-declaration feeding
the upload select) · `admin/page.tsx:161` (the "extra 4" hardcoded as programme checkboxes) ·
`rules.ts:1788` `MANDATORY_TRAINER_DOCS` (the standard-5 floor).
Also **two filename→doc-type guessers** that differ: `trainers/[id]/page.tsx:121` (7 rules) vs
`candidates/page.tsx:256` (5 rules) — they disagree on `aadhar`/`adhar` and `pic`.

### 3.8 Other enum re-declarations
`EDUCATION_LEVEL` ×4 (models · `candidates/page.tsx:610` · again at `:860` · `coerceEducation`) —
note the **public** pages get this right by rendering `meta.education_levels` from the API; the
internal page is the one that hardcodes. `HALTED_LOCATION_STATUSES` — 6 inline copies (`rules.ts:19`
is private; export it). `ACTIVE_BATCH_STATUSES` (`rules.ts:14` vs `sync.ts:13`) - **QA-3001: they now differ on purpose**: `rules.ts` no longer lists `Closing` (Result Awaited books no trainer or room, like Assessment Awaited), `sync.ts`'s copy (centre-closing impact) still does. **QA-3025: `LIVE_BATCH_STATUSES` (`rules.ts`, exported, next to `ACTIVE_BATCH_STATUSES`) is the four-status "still on a centre's books" list** (Planning, Ready, Active, Closing) - read by `planTrackerRows` (plan tracker, its export, the rollup) and by the centre "Trainers (ours, live)" column (QA-1307, was an inline copy). Anything that decides a *booking* reads `ACTIVE_BATCH_STATUSES`; anything that lists *work on the books* reads `LIVE_BATCH_STATUSES`. `BATCH_STATUS`
(models vs `batches/page.tsx:99`). `ENROLLMENT_ISSUE` (models vs `batches/[id]/page.tsx:908`).
`["Issued","Not Issued"]` — the settled-certificate predicate, **3 copies** (`rules.ts:1230`,
`certificates/route.ts:254`, `complete/route.ts:38`) — should be `isCertificateSettled()`.
`CANDIDATE_DOC_TYPE` (models :310) never reaches its own UI at all — only a `guess()` infers it.
**`SHEET_CHANGE_ACTION` — COLLAPSED 2026-08-24 (QA-946), and worth reading as the worked example.**
It had **six** copies: `models/index.ts:87`, `sync/page.tsx:7` (all seven), `:10` (the entity two),
`:326` (the reason-needing three), `:329` (the follow-up two), `:275` (the revertable two). The cost
was not cosmetic: the page's copy could not see `field_name`, while the apply door accepts at most
one of `Update target` / `Apply value` per row and those two conditions are exact complements — so
**every row's dropdown carried a guaranteed-400 option at the top and nothing said which one**.
Now: `classifyChange()` in `lib/sync.ts` derives from `LOCATION_FIELDS` + `TARGET_ROW_FIELDS`, emits
in `SHEET_CHANGE_ACTION` order, the door refuses through it, the screen renders it, and
`check-user-copy.mjs` pins both that the page names no lifecycle action of its own and that every
enum member has a verdict. **One copy survives on purpose:** `page.tsx:275` still names
`["Update target","Apply value"]` for the **revert** button — a different question (what can be
undone, owned by `revert/route.ts:21`), deliberately excluded from the pin rather than half-covered.

### 3.9 Field whitelists — create vs edit
Byte-identical duplicated lists in `locations`, `programs`, `sync-sources`. Deliberate differences in
`candidates` (create carries `lifecycle_status`) and `trainers` (create carries `pipeline_status`;
stages otherwise move only through `/transition`). **Divergent by omission:** `batches` PATCH accepts
`govt_batch_id`, `drive_folder_url`, `planned_end`; POST accepts **`govt_batch_id` only** (QA-1287,
2026-08-25) — `drive_folder_url` and `planned_end` are still PATCH-only.

**QA-1287 is the row that shows what this section is FOR, and what it cannot do on its own.** The
`govt_batch_id` half of this line sat here as a *documented fact* while a client could not do the
thing it describes: record the portal's batch id at the moment the batch is created. Nobody read it
as a defect, and no search would have raised it — the field name is in the model, in two routes, on
two screens and in this file, so every grep for it succeeds. The hole was only visible by driving the
create door and reading the value back, which is now pinned by `scripts/e2e-govt-batch-id.mjs`.
**A concept listed here as "divergent" is a defect waiting for someone to ask for it.** The remaining
two are named above so the next reader knows they are still open, not resolved by association.
**The one place this is done right:** `trainers/route.ts:21` exports `SENSITIVE_FIELDS` +
`maskTrainerSecrets` and `[id]/route.ts:10` imports them, with a comment saying they had drifted before.

**`govt_batch_id` gained a THIRD write path (-253, 2026-08-26): the Reports drill drawer.** A
per-batch row in the drill-down (`reportRollup`'s `detail`, see 3.9c below) carries an inline,
editable Batch ID cell (`reports/page.tsx`, `BatchIdCell`). It does not add a fourth field-write
door — it calls the **same** `PATCH /api/batches/[id]` this section already tracks, with the same
normalization (`canonicalGovtBatchId`) and the same warn-never-block duplicate check
(`govtBatchIdConflict`). A future editor adding a fourth surface for this field should be pointed
at that existing door, not tempted to write a bespoke one.

### 3.9b `CORRECTABLE_TRAINER_DATES` — 2 copies, one of them guarded (added -202)
`rules.ts` (**SoT**, exported) · `trainers/[id]/page.tsx` `PIPELINE_DATES` (labels + order for the
card's Edit mode). The screen cannot import the SoT — `rules.ts` pulls mongoose and that page is a
client component, the same wall `DOC_TYPES` hits in 3.7. **The copy is pinned**:
`check-user-copy.mjs` fails if the two lists differ in members or order, and separately if any of
the six ever reaches the plain `PATCH /api/trainers/[id]` allow-list (3.9), which is what qa-196's
ratified invariant I2 rests on. These six are written **only** through
`/api/trainers/[id]/transition` — `POST` stamps them on a stage move, `PATCH` corrects them after.

### 3.9c `reportRollup`'s `detail` array carries TWO row shapes (added -253)
`detail` (`rules.ts`, `reportRollup`) used to be one row per `(location, role)` `LocationTarget`.
It now mixes that centre row with, for centres that have batches, one row per `Batch` — told apart
by the `batch: null | {...}` field on `ReportDetailRow`. Centre rows carry `target/approved/
not_approved/unknown` (a target belongs to a centre × job-role, never to one batch under it) and
zero the other three; batch rows do the opposite, splitting `mobilised/in_training/certified` per
batch (`REPORT_LABELS[k].batch_scoped === true` names exactly these three, in one place, so the
server and the client cannot end up with two different lists of which measures are batch-wise).

**This is why `sum(detail[k]) === total[k]` (pinned in `scripts/e2e.mjs`) still holds without
double-counting anything** — every measure's full value lives on exactly one kind of row, by
construction, not by a rule someone has to remember to keep true.

**The client dashes, never zeroes, a measure that does not apply to the row it is on**
(`reports/page.tsx`'s `drillNum`): a batch row's `target/approved/not_approved/unknown` are real
numeric `0`s on the wire (needed for the sum invariant above), but printing that `0` reads as "this
batch has zero target" — a false measurement, the exact class QA-1288's own maker_note calls out
by name (QA-246 "chaar jhoothi ginti"). `drillNum` checks `r.batch && !L[k]?.batch_scoped` and
renders `—` with an explanatory title instead. A centre row is never at risk of the same failure
on the other three measures, because since -256 it is not on a batch-scoped drill at all (next
paragraph). **This sentence used to read "`hasBatchFor` already drops a centre's own placeholder
row…", describing a helper -256 deleted — left standing four lines above the paragraph that says it
was deleted, so this section contradicted itself. Filed as QA-1423 by the checker on
qa-1408-band-batch-ka-id, whose manifest had claimed this paragraph was *rewritten* when it had only
been appended to. A map that disagrees with itself is worse than a map that is merely out of date:
a reader has no way to tell which half is current.**

**-256 (QA-1410) removed `hasBatchFor` entirely: a batch-scoped drill now lists rows carrying a
`batch` and nothing else.** Umesh, on his own screenshot: *"agar batch bnn hi nhi skta tho vo batch
successfull wali report mai aayega bhi nhi naa. report mai location wise batch wise aana chaiyee
data."* -253's placeholder-for-a-centre-with-no-batches was keeping a row in a BATCH report with no
batch on it — nothing to identify it by, nothing to type a Batch ID into (it rendered a bare `·`,
which is what he asked about), and a hardcoded zero for the very measure being drilled. **The
arithmetic is unaffected and that is the reason it was safe:** those rows are built with
`mobilised/in_training/certified` hardcoded to `0`, so the footer and the tile are still the same
number, and `sum(detail[k]) === total[k]` is a SERVER invariant this never touched. The rows are
still in the payload with their targets — the table BEHIND the drawer is centre × job role by
construction, and that is where a centre holding a target and no batches is meant to be read. The
drill's footnote names how many were left out, so the exclusion is visible rather than silent.
`scripts/e2e.mjs` pins the fact that makes it free: every `batch_scoped` measure sums, over batch
rows ALONE, to `total[k]`, and no centre row carries a non-zero value for any of the three. **One
consequence to keep in view:** the four centre-only measures now render `—` in every cell of a
batch drill, so their column FOOTER dashes too — summing a column of dashes to a bold `0` would be
the same false measurement one level down.

**`Mobilised`/`In training` attribute to a candidate's MOST RECENT `BatchMember` row, not every
historical one** (Umesh, 2026-08-26: "sirf uske aakhri batch me ginno"). A candidate who dropped
Batch A and re-enrolled into Batch B at the same centre × role is counted once, under B — not once
under each. Without this, the batch-rows' own sum could read higher than the centre tile above
them, the "footer disagrees with the tile" failure this report has already been fixed for twice
(QA-1074, QA-762). `Certified` needs no such rule: `CandidateResult.batch` is set directly on the
result row, so regrouping by batch instead of centre × role cannot change which rows are summed.

### 3.11 How the batch-code PREFIX is spelled — 3 writers, 2 of them byte-identical (added -225)
`nextBatchCode` builds `${Location.code}-${Program.code}-NN`, and **both of those codes are minted
upstream by the same three pieces of logic, written out twice**:

| Concept | App copy | Script copy |
|---|---|---|
| `slug()` — institution → centre code (`"Govt. ITI Charthwal, Muzaffarnagar"` → `MUZ-CHAR`) | `api/admin/avpl-rebase/route.ts:38-43` | `scripts/seed-rpl.mjs:46-51` |
| `JOB_ROLE_CODES` (DST · BSRT · SPIT · DSWT) | `avpl-rebase/route.ts:28-33` | `seed-rpl.mjs:36-41` |
| programme-code formula (scheme letters, first 6, + job-role code) | `avpl-rebase/route.ts:139` | `seed-rpl.mjs:182` |

They are byte-identical apart from TypeScript annotation, and the route's own header admits the
arrangement: *"the parsing rules are kept in lockstep with that script."* Kept in lockstep **by
hand** is what this whole section is a list of. **They cannot be collapsed** — a Next route cannot
import from `scripts/`, and the script cannot import the route — so they are **pinned** by
`check-user-copy.mjs` (all three branches proved to go red under mutation before the pin shipped),
the same answer `reparse-govt-hours`' `hhmmssToMinutes` copy got.

**Why a drift here is expensive and silent:** it re-partitions every prefix in the product. The same
institution begins minting under a different centre code, its existing batches keep the old prefix,
and the numbering restarts at `-01` — with nothing on any screen saying why. Note the same hazard
without any drift at all: `Location.code` and `Program.code` are **PATCHable**
(`api/locations/[id]/route.ts`, `api/programs/[id]/route.ts`), so editing either has exactly this
effect deliberately.

**A THIRD writer bypasses both:** `scripts/seed-avpl-master.mjs:244,426` takes the batch code
**verbatim from the client's workbook column** and upserts **by code** — so it can create a batch
under a code our own minter would never issue (the legacy three-part `GGM-DST-01` shape), and it is
the reason a rename in Mongo alone is dangerous: re-running that seeder afterwards creates a SECOND
batch under the old code.

### 3.12 The batch-status gate has a SECOND copy on the client, and this file never said so (added -240)

`transitionBatch` (`lib/rules.ts`) decides which status moves are legal. `batches/[id]/page.tsx`
decides which ones to OFFER — `canTransition` (:177, a role literal), `isAdmin` (:191), `running`
(:170, a status literal), and the per-control conditions inside `statusActions` (:324-386). That is a
second implementation of the same question, and until this row it appeared nowhere in section 3
because a grep for a shared NAME finds nothing: the two copies share no identifier. Section 3.0c's
standard applies — *searching for a name is not a census*.

Its bug history is the argument for the row: **QA-693 (S1)** — every status control unreachable for
92 releases; **QA-696** — the pin that could not fail for the defect it named; **QA-733** — the
widened pin defeated by one renamed local; **QA-478** — an opener and its panel gated on different
expressions, so the panel was dead UI; **QA-798** — a class sweep finding ~25 further controls that
decide from a role or status literal where the server decides from a permission; **QA-828/825/785** —
`closed = ["Completed","Cancelled"].includes(status)` conflating permission with status on the
Closure tab.

**SoT:** the server. The client's job is to EXPLAIN, never to decide — and where it cannot act, it
must say why rather than render nothing. -240's restore drawer follows that: it offers all three
targets and greys the impossible ones **with the reason** (`restoreBlocked`, derived from `r.ready`
and `b.actual_start`), because a picker that silently omits a choice cannot tell you why it is
missing. The standing risk is that those two strings drift from the server's two refusals; both are
pinned in `e2e-flows-blindspot.mjs` FL19.

**-256 (QA-1408/QA-1409): the Completed/Cancelled FREEZE now has exactly one exception, and it is
named here so nobody has to rediscover it.** `PATCH /api/batches/[id]` used to throw 409 *"Batch is
closed."* for every field before it had even read the body. SIDH issues the batch ID at or after
completion, so the one status in which that id arrives was the one status that would not take it —
and `batches/[id]/page.tsx` had been NAGGING for it on Completed batches over a form whose Save the
door then refused. The door now accepts a body whose asked-for fields are exactly `[govt_batch_id]`
**and only from an Admin** (Umesh's decision, asked directly with both options on the table). Three
things about that carve-out belong in this row:

- **The test is on the REQUEST, from ONE list.** `PATCHABLE` is hoisted to module scope so the
  assignment loop and the freeze test read the same names, and `location`/`program` are added to the
  test even though they are handled in their own block further down — without them a body carrying
  `{govt_batch_id, location}` reads as id-only and walks a centre change through the freeze. An
  empty body still 409s rather than answering a silent 200.
- **The three scheduling assertions are SKIPPED on that path** (slot guidelines, trainer
  availability, room availability). They are refusals about a request that MOVES the schedule;
  leaving them in fails the id edit for reasons it has nothing to do with — a legacy slot that is
  not exactly 4h or 8h answers 400, and a trainer since given a LIVE batch in the same hour answers
  409. Both are pinned in `scripts/e2e-govt-batch-id.mjs` section 6.
- **The client half must send the SAME shape or the carve-out is useless.** `EditDetails.save()`
  sends `{ govt_batch_id }` alone when the batch is closed; everything else on that form is frozen
  by ONE `<fieldset disabled>` rather than eleven hand-added `disabled=` props, because a twelfth
  control added later would be a twelfth chance to forget.

**And this row's own warning applies to the fix:** `["Completed","Cancelled"].includes(status)` now
has a **third and fourth** client copy — `closedBatch` in `batches/[id]/page.tsx` (Overview) and
`closed` in `BatchIdCell` in `reports/page.tsx` — beside the server's. That is the QA-828/825/785
shape, listed here deliberately rather than discovered later. What keeps them honest for now is that
both are pinned to the SERVER's answer by behavioural assertions, not by a shared constant; the
collapse is worth doing and is not this unit's.

**Note the render sites, because -204/-205/-677 were all about this:** `statusActions` is ONE value
rendered in TWO places (:479 inside the "Right now" card while a batch runs, :537 inside the
readiness Section before it starts). `Cancelled` is NOT in `running` (:170), so a cancelled batch
takes the readiness branch — which is why the Restore control lands there.

**QA-607 (2026-08-27) adds a THIRD instance of this exact shape — WHICH STATUSES MAY CREATE A
BACKWARD PLAN — and it is listed here on the way in rather than found later.** The server's answer is
`PLAN_CREATE_STATUSES` in `lib/rules.ts` (`["Planning", "Active"]`), enforced by
`api/batches/[id]/milestones/route.ts`. Two client screens restate the same list inline —
`batches/[id]/page.tsx` (the Overview "Backward plan" section) and `batches/[id]/plan/page.tsx` (the
plan screen's empty state) — because a `"use client"` file cannot import `rules.ts` (mongoose). That
is the same structural bar §3.0's `lib/validate`, `lib/slot-rules` and `lib/candidate-journey`
extractions exist to clear, and the collapse (a pure module, or a `may_create_plan` flag on
`GET /api/batches/[id]/plan` the way QA-617 collapsed `may_share`) is worth doing and is not that
unit's. Until then: **all three change together**, and the client is a VIEW of the server's refusal,
never a second gate.

Two things about that list are load-bearing rather than arbitrary, and both are written into the
constant's own comment:
- **`"Ready"` is absent on purpose.** `alerts.ts`'s `milestone_overdue` rule selects exactly
  `status: { $in: ["Planning", "Ready"] }`, so a backward plan minted on a Ready batch whose earlier
  milestone dates have already passed raises an overdue alert on the very next 10-minute tick. That
  is the noise QA-607's own checker named when it flagged the (declined) backfill option. `Active`
  sits OUTSIDE that query, which is why widening to Active is alert-neutral — measured, not argued,
  in `qa/manifests/qa-607-plan-on-active-batches.md`.
- **Regeneration was NOT widened, and the refusal is about the RECUT, not about the word.**
  `{ create: true }` accepts Planning or Active *for a batch that has no plan yet*; regenerating an
  existing plan is Planning-only, because regenerating recuts every due date from `planned_start`
  and a running batch's plan is a record of what happened, not a schedule. Consequently the
  "Regenerate" buttons on both client screens keep their `status === "Planning"` test — a rare case
  where the two conditions on one screen are DELIBERATELY different, so do not "tidy" them into one.
  **QA-1529 (checker on qa-607 cycle 1) is why that sentence now says "an existing plan" instead of
  "`{ regenerate: true }`".** Cycle 1 enforced it as `body.regenerate && status !== "Planning"` — a
  test of what the CALLER CALLED the operation. A second `{ create: true }` on an Active batch that
  already had a plan therefore returned 200 and recut every due date and label, discarding a
  planner's hand-edits, through the very door this unit opened. The guard now reads SERVER state
  (`!batch.plan_enabled` decides "creating"), which is the same fact the route's own audit line
  always used (`creating ? "plan created" : "plan regenerated"`). **A gate on a request's own
  self-description is not a gate** — same class as QA-660 on this file and QA-616's "two readers of
  one fact". Pinned in `scripts/e2e.mjs` by editing a due date on an Active batch's plan, re-sending
  `{ create: true }`, and asserting the edit survived.

**QA-2736 (2026-09-17) - two additions to this row, named on the way in.**
- **A new server arm, `Closing->Active`** (Admin only, trimmed reason, `reopened_from_closing` audit row
  beside the central status row, no closure field touched). Its client copy is the "Reopen to Active
  (Admin)" control + Drawer in `batches/[id]/page.tsx` `statusActions`, offered only on `Closing` and only
  to `isAdmin` (the same `role === "Admin"` the transition route forwards); non-Admins get the sentence,
  the -235 Cancelled precedent. Both change together.
- **The batch status WORD now has one server-reachable source.** `BATCH_STATUS_LABEL` /
  `batchStatusLabel(status, closure)` live in the import-free `lib/candidate-journey.ts`;
  `components/ui.tsx` re-exports `STATUS_LABEL`/`statusLabel` from it. A Closing batch whose closure has
  `assessment_status !== "Completed"` AND no `exam_held` reads "Assessment sign-off pending". The server
  derives `status_label` on `GET /api/batches` and `GET /api/batches/[id]`; `settlementStage` uses the same
  predicate. Screens render `status_label`, they do not re-decide it. The batches-list filter PILL stays
  per-status ("Result Awaited" = Closing) because a pill is a stored value, not a batch.
  **Every screen that renders one batch's status passes `label={status_label}`** (QA-2764, cycle 2):
  `batches/page.tsx` (row + mobile card), `batches/[id]/page.tsx` (header, banner, empty-roster sentence),
  `batches/[id]/plan/page.tsx` (from `GET /api/batches/[id]/plan`), `programs/[id]`, `locations/[id]` Batches
  tab, `trainers/[id]` Assignments tab (all three from `GET /api/batches`). `candidates/page.tsx`'s
  assign drawer is deliberately bare: it lists only Planning/Ready/Active, where the label cannot differ.
  A new batch-status Chip without `label` is this row's drift.

### 3.13 "Was this batch recorded AFTER it ran?" — COLLAPSED (QA-957/958/965), do not re-grow it

**This row was first written, in this very file, saying the opposite — that the gate reads only one of
two markers. That was false when it was written, and it was written without checking.** The claim came
from a reading of QA-958/965 while those rows were still Open; they had since been fixed, and one look
at the function would have said so. A wrong map row is worse than a missing one, because the next
person spends their budget on a defect that is not there. Corrected here rather than deleted, so the
correction is part of the record.

What is actually true:

```ts
// lib/rules.ts
export async function startWasRecordedAfterTheFact(batchId: unknown): Promise<boolean> {
  return !!(await AuditLog.exists({
    entity: "Batch", entity_id: batchId,
    field: { $in: ["backdated_start", "auto_activated"] },   // BOTH markers
  }));
}
```

Two markers exist because two paths reach the same state: `transitionBatch` writes `backdated_start`
when an operator records a batch after it ran (-226), and `activateFromEvidence` writes
`auto_activated` when a portal row or daily log activates one (-88). The predicate asks for both, and
the screens do not re-derive it — `candidates/page.tsx` reads the server's own
`start_recorded_after_the_fact` off the batch row rather than guessing from `actual_start < today`,
which is the mistake -231 cycle 2 shipped and cycle 3 removed.

**Do not re-grow it.** The failure mode this row guards is a THIRD spelling: any new caller that asks
"did this batch run before it was entered?" by comparing dates instead of calling this predicate. A
date comparison is true of nearly every running batch, which is why the last one leaked.

**The live consequence, so nobody re-derives it either:** `addMemberChecked` uses this predicate to
choose a late joiner's default `joined_on`. Get it wrong in the permissive direction and a walk-in
enrolled today is written weeks early (QA-907); get it wrong in the strict direction and a real July
batch cannot have its attendance entered at all (QA-892). Both have happened.

### 3.14 "Has this member LEFT?" — and WHERE a departed member is allowed to appear (added -250)

`BatchMember.left_on` (`models/index.ts`) is the only marker and `dropMemberChecked` (`rules.ts`) the
only writer. Two server helpers — `rosterOnDate` (Rule 26) and `activeRoster` — plus **~20 inline
`left_on: null` query literals** across `rules.ts` and nine routes. Those literals are Mongo query
fragments, not a predicate, and are deliberately NOT collapsed here; that is its own unit.

**"Has left THIS batch" vs "is held by a batch NOW": two questions since re-enrolment (Umesh 2026-11-02).**
A seat stops holding the person two ways: `left_on` (a dropout; ~30 reports and billing read it as exactly
that) and `released_on` (the batch reached Completed/Closed/Cancelled; written ONLY by `transitionBatch`
after its save, and cleared again on a reopen/restore). Batch-keyed roster reads stay
`{ batch, left_on: null }`: a completed batch still lists its students. Person-keyed reads ("where is this
candidate now") spread **`HOLDS_PERSON`** (`lib/candidate-journey.ts`) beside `candidate`: Rule 20 in
`addMemberChecked`, `enrichCandidateRows` (`active_batch`), the candidate drop route, the importer's
holder probe and `public/portal-lookup` (held seat first, then the latest released one). **A new
person-keyed read that writes `left_on: null` alone brings back the bug where a pass-out could never
join another batch.** Deliberately NOT changed: `candidates/portal-id-health` counts every `left_on: null`
seat, because a finished batch's seat still receives government attendance rows, and two seats is the
"ambiguous, do not choose" answer it wants. Where one seat must still be PICKED (its re-match fallback,
`govt-attendance.ts matchGovtRows` on the location path) the holding seat wins, else the latest joined.
**A free student belongs to no centre (-343, Umesh 2026-11-03: "today MP, tomorrow UP is their choice").**
Free = no `HOLDS_PERSON` seat, fresh leads included (`hasBatchHistory` is gone). Every free student skips
`joinRefusalFor`'s centre/job-role refusal and adopts the new batch's centre and course, audited old->new;
`isFreeToJoin(c)` is the picker's twin. Scope is checked on the **new batch** (`assertBatchJoinable`, Rule 38);
`assertCandidateJoinScope` (rules.ts) applies the old-centre test only while a running batch holds the person.
All three join doors (members POST, `candidates/assign`, the importer) call it. Ways to reach another centre's
free student: the batch drawer's pool (`GET /api/candidates?pool=1`, crud `listFilter`; the user's scope
still clamps it, so Admin/Ops see every centre and a scoped user their own), and for a scoped user
`api/candidates/free-lookup` (exact 10-digit mobile or CAN only, `candidates.assign`, 30/10 min per user,
every hit and miss audited, minimal fields, CAN echoed only for a CAN search). The importer attaches an
existing CAN/APAAR holder from another centre who is free, but its preview shows that holder's name,
phone and link **only** inside the user's own scope (`ownScope`); outside it the row carries only
`holder_id`. A phone-only match is never auto-attached (families share phones).

**History of a person = their seats (-343).** `memberTrainingSummary(memberIds)` (rules.ts) is the one
per-seat computation (days, hours, eligibility, result, certificate, state) behind the public attendance
token page, the portal's "My courses" (`portal-lookup` returns `courses[]`, one token per seat, behind the
same DOB/OTP factor; the `attendance_otp` token stores the matched `candidate` id so step 2 opens exactly
that record) and `GET /api/candidates/[id]/results` (driven by BatchMember, explicit fields,
`CANDIDATE_READ_ROLES`). Government attendance rows are read per **seat** (`matchedGovtRowsByMember`: the
row of that batch; a batch-null row only when the person has a single seat), so a finished batch's figure
never shows beside the next batch's seat. "Certified" reads only the person's **latest seat**
(`latestSeatByCandidate` / `latestSeatResultByCandidate`), and a person held by no batch carries
`last_batch_status` so `journeyOf` says "Training Completed" for a finished batch with no result.
Reopen and restore refuse up front if a released student now sits in another
batch (`assertReleasedRosterFree`); `dropMemberChecked` refuses a released seat while the person sits
elsewhere; `assertBatchJoinable` refuses Closed as well (a seat there would never be released).
Existing databases need `scripts/backfill-released-on.mjs`.

**What WAS collapsed in -250: the CLIENT side, which had zero shared definitions and SIX
hand-written copies**, all inside `batches/[id]/page.tsx` (roster, enrollment, daily execution,
attendance, and the closure `active`/`left` pair). A grep for a shared name found nothing, because
the six copies shared no identifier — **section 3.0c's census lesson landing a third time: searching
for a NAME is not a census.** SoT is now `lib/candidate-journey.ts` — `hasLeft` · `activeOnly` ·
`hasRecordedResult` · `showsAfterLeaving` — the same pure module `isCertificateSettled` lives in and
for the same reason (`rules.ts` pulls mongoose; every one of these screens is `"use client"`).

**`showsAfterLeaving` is a RULE, not a helper.** Umesh, 2026-08-25, on candidate Ashish Rana /
AVP-GURU-RPLAVP-DST-03: *"log rakho candidate wale mai but baaki jagah se tho data naa dikhee"* —
**a left member appears only where they have a record of their own; where they are just a name, they
are gone.** Per surface, because the answer differs and each difference is a decision:

| Surface | Departed member | Why |
|---|---|---|
| Batch → Candidates roster | **always**, with date + reason | it IS the log |
| Batch → Attendance table | **never** | no record of their own there |
| Batch → Closure cards | **only** with a decided result — labelled, assessment controls read-only | Rule 42 keeps the result |
| Certificates mapping picker | same test as Closure | one rule, not two |
| Feedback tab | **always** (the row that exists) | a submitted feedback row IS their record |
| Govt-attendance match dropdown | **always**, labelled | the portal export carries their pre-departure days; hiding them strands those rows forever (QA-1041, QA-1067) — **do not harmonise this one** |

**The certificate controls are deliberately NOT gated on `left_on`.** `certPatch` → `PATCH
/api/results/[id]` → `CERT_FIELDS` → `upsertCandidateCertificate`, a different function the new
`upsertCandidateResult` refusal never touches. Somebody who passed and then left keeps their card
precisely so the certificate they earned can still be attached. `passes` on that tab therefore stays
over `items`, not `active` — narrowing it would take the certificate door away with them.

**The PAYLOADS did NOT shrink, and that is enforced.** `GET /attendance` and `GET /results` still
ship every member with `left_on`. Three things need them there: the batch screen reads
`att.members.some(m => m.govt)` as evidence a batch actually ran, and a departed student's matched
portal row is exactly that evidence; the A-04 partition is
`sum(verdict_counts) + left_count === roster_count`, which cannot be checked over members the payload
omits; and the closure card keeps a departed member who has a result and reads their hours from
there. **The server states the whole roster; the client decides what to render.** A pin in
`e2e-govt.mjs` goes red if that ever drifts into a server-side filter.

**Two doors, not one.** `upsertCandidateResult` refuses a departed member (409, naming them and the
date) — that is the door the card, the bulk button, the per-result PATCH and force-complete all pass
through. But `results/route.ts` writes `sidh_candidate_id`/`apaar_id` in a **separate loop**, and on
a multi-row save `updated > 0` means the refusal never fires. Measured with both guards removed: the
dropped candidate was marked Absent (**200**) and their APAAR ID was rewritten
(`before=null after=123456789012`). A UI-only fix would have closed neither.

### 3.10 Other predicates with more than one copy
**`totNeeded` — 4 copies of "does this trainer still need a TOT"**: `rules.ts:1865`
(`planBatchBackward`) · `rules.ts:2587` (`planTrackerRows`, flips six of the 18 columns to
"Not needed") · `api/plan-batch/route.ts:69` (`tot_skipped`) · `batches/page.tsx:953` (the planner's
"TOT skipped" note). All four read `pipeline_status === "Certified" || tot_done_on` — **either
signal alone is enough**, which is why writing `tot_done_on` on a non-Certified trainer silently
removes three milestones from every future plan.
**`tot_lead_ok` — 2 copies**: `rules.ts:567` (`batchReadiness.plan_flags`) · `rules.ts:1806`
(`planArtifact`). Neither consults `pipeline_status`, so this one moves for **any** trainer — and
`planArtifact` is served through the **public plan-token door**, so a correction changes the payload
of a link already sent outside the company.

`nameKey` for match normalisation (**×3 since -248**: defined in `lib/govt-attendance.ts`, exported
beside `portalIdKey` — deliberately named by SYMBOL and not by line. This census said `:207`; -248
cycle 1 "corrected" it to `:214` and its own ~23 inserted lines moved the function to `:237` in the
same change, so the correction was stale before it was committed (QA-1227, found by the checker).
A line number in this file is a fact with a half-life measured in commits; a symbol name is not; readers are `locations/page.tsx:53` (`normName`, a different question — SPOC names)
and inline in `trainers/page.tsx:140`. **The row-match route's copy is GONE** (QA-1217): it was a
hand-typed twin sitting in the one screen whose whole job is adjudicating same-name collisions, so a
drift there would have made the drawer and the importer disagree about one student while both looked
right. It imports the shared one now.) · `offerable()` retired-programme filter declared **three times**
(`batches/page.tsx:16`, `candidates/page.tsx:18`, `locations/[id]/page.tsx:12`) · the ledger-code
stripping regex (`user-copy.ts` + copy-pasted into three scripts) · hardcoded
`https://www.vidysea.com/erp…` in five places that bypass `BASE_PATH`.

### 3.15 The candidate Edit shutter — COLLAPSED to one copy (QA-1436, 2026-08-26)

Was inlined ~250 lines deep in `candidates/page.tsx`'s `CandidatesInner` (form state, government-ID
save semantics, the document sub-block) with no way to reach it from anywhere else. Extracted to
`src/components/candidate-edit-drawer.tsx` — exports `CandidateEditDrawer` (add + edit) and
`CandidateDocs` — and now shared by `candidates/page.tsx` and the batch detail page's Enrollment tab
(`batches/[id]/page.tsx`'s `EnrolCard`/`Enrollment`, new "Edit" button per candidate). Do not
re-inline a second copy for a third caller; import this one.

**A read-gate landmine sits under this component, disclosed in its own comments** (do not "fix" it
by widening `GET /api/candidates/[id]`'s `readRoles` — that door is deliberately closed to Trainer,
QA-060/095, CEO: "I shouldn't see all the candidates… just my batch-wise details", and is a tested
invariant in `e2e-roles.mjs`). The component's self-fetch fallback (used when a caller does not pass
`candidate`/`locations` pre-loaded) hits that same-gated `/api/candidates/[id]` door and the
similarly Trainer-closed `/api/locations` (QA-095). A Trainer-reachable caller MUST pass a
pre-loaded `candidate` and a scoped `locations` list instead of relying on the fallback — the batch
Enrollment tab does this by widening `GET /api/batches/[id]/members`'s `.populate("candidate")` to
the full document (that route is already scoped by `assertBatchInScope`, so reading a candidate
behind a batch this user can see does not reopen the pool door) and passing just that batch's own
centre as `locations`. A future third caller that skips this and relies on the fallback will silently
403 for any Trainer — check the component's own effect comments before wiring a new caller.

### 3.16 The govt-portal row Resolve shutter — COLLAPSED to one copy (QA-1643, 2026-08-31)

Same move as §3.15, for the "which candidate is this?" drawer that resolves an Ambiguous/Unmatched
`GovtAttendanceRow`. Was inlined as `ResolveDrawer` in `govt-attendance/page.tsx`, single-caller.
Extracted to `src/components/govt-row-resolve-drawer.tsx` — exports `GovtRowResolveDrawer`, taking
`{importId, rowId}` (not a pre-loaded row; it self-fetches `GET /api/govt-attendance/[id]/rows/
[rowId]/match`, the same endpoint the picker's options come from, and reads display fields off
`data.row`) — and now shared by `govt-attendance/page.tsx` and the batch detail page's Roster and
Attendance tabs (`batches/[id]/page.tsx`), opened from the "portal hrs — match pending" /
"Portal hours waiting on a match" labels once `unresolvedPortalRowsByName` (govt-attendance.ts) has
threaded a `{rowId, importId}` ref through `awaitingMatchFor`/`batchAttendanceRows` (rules.ts) to
that row. A name with more than one unresolved ref opens a small picker first — never auto-picks.
Do not re-inline a second copy for a fourth caller; import this one.

### 3.17 The Drop-member dialog — COLLAPSED to one copy (QA-1740 DRY follow-up, 2026-09-02)

Same move as §3.15/§3.16. `Roster` (Candidates tab) and `Enrollment` (Enrollment tab), both in
`batches/[id]/page.tsx`, each had their own hand-copied Drop-member dialog: `dropTarget`/
`dropForm`/`dropReasons` state, a `drop()` handler (`POST /api/members/[id]/drop`), and identical
`<Drawer>` JSX (Left-on date, Drop-reason select, Confirm Drop). `Enrollment`'s copy was added by
QA-1740 (Delete-button fallback on the Enrollment tab), deliberately copied verbatim from
`Roster`'s pre-existing copy to match its already-trusted behaviour — making a real second copy.
Extracted to `src/components/drop-member.tsx` — exports `useDropMember(onDropped, onError)` (owns
the state, fetches drop-reasons on mount AND on every drawer-open — QA-1743, since drop-reasons is
an Admin-editable master list, not static data — and exposes `drop()`) and `DropMemberDrawer` (the
JSX, taking the hook's return values plus the caller's own `error` string) — now shared by both.
Do not re-inline a third copy for a new caller; import this one.

### 3.18 Two things called "budget" — a cost HEAD's and a BATCH's (QA-3034, 2026-11-02)

The word now names two different figures, stored in two places, and they are never added together or
compared with each other.

| | Head budget | Batch budget |
|---|---|---|
| Lives on | `CostCategory.budget` (`models/index.ts`, the cost-category master) | `Batch.budget` (`models/index.ts`, `BatchSchema`, optional, no default, `select: false`) |
| Means | whole-project allowance for one cost head (or the sum of its subheads) | the allowance for ONE batch |
| Written by | `PUT /api/master-lists/cost-categories` | `PATCH /api/batches/[id]`, only for callers that pass `requireFinance(user, "view")`; others get 403 before anything is read or written |
| Read in | `costRollup` `by_head` rows: `budget`, `variance`, `pct_used` | `costRollup` `unit_economics` rows: `budget`, `variance`, `pct_utilised` |
| Filters | variance and `% used` go to `null` once any filter narrows the spend (`budget_comparable`), because a slice of spend against a whole-project budget lies | per-batch variance is NOT hidden by filters: the batch budget is that batch's own whole figure, so it is compared with whatever slice of its spend is selected |

Rules that follow:
- `Batch.budget` is `select: false` so the many routes that emit a Batch to people without
  `finance.view` cannot leak it by accident (the `deletion_state` precedent). The only readers are the
  finance-gated batch GET / PATCH echo and `costRollup` (itself finance-gated). A new route that emits
  batches stays safe by doing nothing; a new route that wants the figure must name `+budget` AFTER a finance check.
- The audit trail stores `Batch` `budget` rows raw and masks them on read: `maskMoneyInAuditRow` withholds both
  values for a caller without `finance.view` (named by entity + field, not by widening `MONEY_ENTITIES`).
- The "Project Report" (finance screen table and the `Project Report` sheet of the costs export) is ONE
  definition: `PROJECT_REPORT_COLUMNS` in `lib/rules.ts`, shipped in the rollup payload as
  `project_report_columns`; both render from it and from the same `unit_economics` rows. Do not
  hand-write the 18 columns a second time.

---

## 4. Key entry points

```
npm run dev | build | start | lint
npm test                 → scripts/run-e2e.mjs   (17 suites, ~1,100 assertions)
npm run seed | seed:sample | seed:rpl | purge
```
**Release:** bump `RELEASE` in `src/lib/version.ts`, write `RELEASE_NOTE_CURRENT`, move the old text
into the private archive. `GET /erp/api/public/version` publishes `RELEASE` +
`RELEASE_NOTE_CURRENT` + `storageHealth()` **only** — the archive must never be published (QA-265).

**Deploy:** push to `master` → CodePipeline → ECR → ECS (3–10 min). GitHub Actions is verification
only. The **only** proof a deploy landed:
```
curl https://www.vidysea.com/erp/api/public/version
```

---

## 5. Landmines

1. **Mongoose enums with live data behind them.** `TRAINER_PIPELINE`, `LIFECYCLE_STATUS`,
   `CERTIFICATE_STATUS`, `BATCH_STATUS`, `SIDH_STATUS`, `TRAINER_DOC_TYPE`. Renaming a value makes
   every existing row fail validation on the next `save()`. **Add → migrate → remove, in that order.**
   Dropping a column cannot be undone — `address_type`/`differently_abled` are kept as dead columns
   for exactly this reason.
2. **`DefaultsSchema` is strict and silent** (§1.2).
3. **`basePath: "/erp"`.** `next.config.ts` and `lib/base-path.ts` must agree. `next/link` prefixes
   automatically; **raw `fetch`, `window.open` and every URL stored in Mongo do not.**
   `src/auth.ts:30` pins `basePath: "/api/auth"` deliberately — an `AUTH_URL` carrying a path makes
   **every login fail** while the rest of the app looks healthy.
4. **Every API route must be wrapped:** `apiHandler` → `requireUser` → `requireEdit` →
   `requirePerm`/`requireView` → the scope assertion. The recorded failure is *"the list hides it, the
   item route allows it"* — it happened seven times. `crud.ts` gives you all of this for free.
5. **`plain()` has exactly two chokepoints:** `authz.ts:108` (server) and `ui.tsx:766` (client).
   A rule code mid-sentence cannot be stripped and is forbidden outright.
6. **Storage backends fail differently.** `local` is the container's own disk and is **wiped on every
   deploy** while URLs stay in Mongo. There is deliberately **no silent fallback**; `storageHealth()`
   is the honest flag.
7. **Sheet-source policy lives in code** (`workbook.ts` `sourceAllowed()`), because a runbook sentence
   did not stop a script re-arming two Google sheets on every run. Do not add a bypass.
8. **`version.ts` must stay ASCII** — Devanagari broke the Turbopack build for every route importing it.
9. **DEC-6 freeze:** a `Completed` batch locks results, certificates and closure with no override. The
   single escape is Admin `Completed→Closing` with a reason.
10. **`deriveCompletion` is reversible on purpose** — it derives sign-offs from rows, never the batch
    transition, because the batch ladder is one-way.
11. **Unique indexes that will 409 you:** `Trainer.phone`, `Trainer.tr_id` (partial),
    `Location.institution_id` (sparse), `BatchMember{batch,candidate}` and the partial-unique
    `{candidate}` on `HOLDS_PERSON` = `left_on:null, released_on:null` (Rule 20, index
    `candidate_holds_person`; see 3.14), `CandidateResult{batch,candidate}` + partial-unique
    `certificate_no`, `Closure.batch`, `Invoice.batch`, `Feedback.batch_member`, `StoredFile.name`,
    `User.email`. `apiHandler` turns E11000 into a readable 409 — don't add your own.
12. **Timezone.** Business dates are stored at **UTC midnight** via `dayKey()`; "today" is `istToday()`
    — the server runs UTC on Fargate. A `new Date().setHours(0,0,0,0)` anywhere new re-opens this bug.

---

## 6. Two checkouts of this repo exist on this machine

`d:/erp/center-erp-audit` (branch `feat/cert-bulk-upload`, carries the live release) and
`d:/erp/center-erp` (branch `master`, stale). **All work happens in `center-erp-audit`.** Editing the
other one produces changes that look saved and never ship.
