// RENDERED-STATE suite (QA-573). The first suite in this wall that asserts what the SCREEN does
// rather than what a source file spells.
//
// WHY IT EXISTS. QA-1145 shipped live: a summary card opened a list that announced a count and
// rendered zero rows under "No candidates - add or import." - advice to re-create people the centre
// already had. It was found by a person opening the app, never by this wall. Five static pins in
// scripts/check-user-copy.mjs then failed to guard it (QA-1091 -> QA-1127 -> QA-1141 -> QA-1184 ->
// QA-1214), each tightening buying exactly one new hole and one new false red.
//
// CYCLE 2 - the cycle-1 checker broke this suite in two places and both fixes are here:
//   QA-1245  an EMPTY database scored 47/0, the same scoreboard as a seeded run, because the
//            "at least one URL announced > 0" precondition was GLOBAL: the Fresh side satisfied it
//            while the ENROLLED arm - the bucket QA-1145 actually lived in - tested nothing. With
//            the bug reverted on that empty DB it caught 2 failures instead of 8. Fixed two ways:
//            the fixture now builds its own ENROLLED candidate instead of leaning on seed:sample,
//            and the preconditions are PER BUCKET.
//   QA-1243  the active-tab and active-pill detectors keyed on Tailwind classes. A pure restyle of
//            src/components/ui.tsx made the tab detector dead on 17 of 17 URLs and the suite stayed
//            GREEN, noticing nothing. Fixed in the PRODUCT, where it belonged: Tabs() now sets
//            `aria-current` and FilterPills() sets `aria-pressed`, so the selected state is a fact
//            a test, a screen reader and the next restyle all read from the same place. This suite
//            now reads those, and asserts the detector actually detected something.
//   QA-1248  seventeen fixed 6-second sleeps meant a slow runner produced `announced>0, rows=0` -
//            the live defect's own signature - which is how a suite gets called flaky and disabled.
//            Replaced with waitForFunction on the list having actually settled.
//
// SCOPE, stated honestly. QA-573's own `expected` asks for a test that can "open a <details>, close
// it, and read what is visible". That is the /reports block below. REQ-367b - "the warnings stay
// outside the card" - is HALF pinned here: the caveat is always rendered (rules.ts:3748 always sets
// it) so it is asserted hard; the QA-552 "unrecognised status" line only appears when sheet data
// carries an unknown status and needs a fixture this unit does not build. That gap is named in the
// manifest rather than papered over.
import { chromium } from "playwright";
import * as XLSX from "xlsx";
import { writeFileSync as wfs } from "node:fs";
import { tmpdir } from "node:os";
import { join as pjoin } from "node:path";
import { MongoClient, ObjectId } from "mongodb";
import { requireSafeDb } from "./db-guard.mjs";
import { ok, req, login, adminLogin, finish, stamp, phone, today, BASE, ADMIN_PASSWORD } from "./e2e-lib.mjs";

// QA-2441, THIRD instance in this one file, and the reason this is a FILE-level guard rather than a
// fourth patched await. QA-2423 guarded a vanished-row read at :345; QA-2441 guarded a router-hop
// chain at :586; this crash was a `Fail` control click at :696 - the SAME control a peer had
// already guarded through its other use at :565. Guarding them one at a time is losing a race with
// whoever writes the next await.
//
// What a crash costs is not the arm, it is the WALL. The harness says it outright: "1 SUITE(S)
// CRASHED and contributed NO counts, so the numbers above are NOT a pass" - about 5,700 assertions
// report nothing. So an uncaught throw becomes a failed assertion and the suite still reports its
// count: the run stays readable and the failure keeps its own message.
//
// Copied from e2e-password.mjs:374, which already does this - the nearest existing pattern rather
// than a new one. The browser is closed on the way out so a crashed run leaves no chromium holding
// the isolated copy open.
let crashGuardBrowser = null;
let rawClient = null;
const onFatal = async (e) => {
  ok("QA-2441: the rendered-candidates journey ran to its end without an uncaught error", false,
    `ABORTED: ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 240)} - every arm after this point did not run`);
  try { if (crashGuardBrowser) await crashGuardBrowser.close(); } catch { /* nothing left to close */ }
  try { if (rawClient) await rawClient.close(); } catch { /* retain the original failure */ }
  finish();
};
process.on("uncaughtException", onFatal);
process.on("unhandledRejection", onFatal);

const JOURNEY_TAGS = ["Enrollment in progress", "Training Ongoing", "Training Completed", "Result Awaited",
  "Certified", "Dropout", "Failed", "Absent at Assessment"];
const STORED = ["Assigned", "Enrolled", "Completed", "Failed"];
const CONTROLS = ["Dropped", "Fresh Lead", "NotARealValue"];

const s = stamp("RC");
const rawDbName = requireSafeDb("e2e-rendered-candidates");
const rawMongoUrl = process.env.MONGODB_URL || "mongodb://127.0.0.1:27017";
if (!/^center_erp_ci(?:_|$)/.test(rawDbName) || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(rawMongoUrl).hostname)) {
  throw new Error("Rendered fixture read-back requires an explicit local center_erp_ci database");
}
rawClient = new MongoClient(rawMongoUrl, { serverSelectionTimeoutMS: 8000 });
await rawClient.connect();
const rawDb = rawClient.db(rawDbName);
const rawCategories = rawDb.collection("costcategories");
// pending-head-cap-bind: signing off a Pending head carries the limit the approver saw (the whole limit: amount, unit, min_billable, basis).
const seenCapOf = async (headId) => { const h = await rawCategories.findOne({ _id: new ObjectId(String(headId)) }); return h?.pre_approved === true ? { amount: typeof h.pre_approved_amount === "number" ? h.pre_approved_amount : null, unit: h.pre_approved_unit || "Fixed amount", min_billable: typeof h.pre_approved_min_billable === "number" ? h.pre_approved_min_billable : 0, basis: typeof h.pre_approved_basis === "string" && h.pre_approved_basis.trim() ? h.pre_approved_basis : null } : { amount: null, unit: "Fixed amount", min_billable: 0, basis: null }; };
const rawResults = rawDb.collection("candidateresults");
const rawCosts = rawDb.collection("costentries");
const rawApprovals = rawDb.collection("approvalrequests");
const rawClosures = rawDb.collection("closures");
const admin = await adminLogin();

// ---- fixture: this suite owns BOTH buckets. QA-1245: leaning on seed:sample for the Enrolled side
// ---- is what let an empty database score a clean green.
const prog = (await req(admin, "POST", "/api/programs", { code: s, name: "RenderedCand Prog " + s, trainer_skill: "RCSkill" + s }, 201)).data.item;
const loc = (await req(admin, "POST", "/api/locations", { code: "L" + s, name: "TEST-Rendered Loc " + s, approval_status: "Approved", operational_status: "Active", city: "Jaipur" }, 201)).data.item;
const room = (await req(admin, "POST", `/api/locations/${loc._id}/rooms`, { name: "CR1", type: "Classroom" }, 201)).data.item;
const trainer = (await req(admin, "POST", "/api/trainers", { name: "TEST-RC Trainer " + s, phone: phone("9"), skills: ["RCSkill" + s] }, 201)).data.item;

const fresh = [];
for (let i = 0; i < 3; i++) {
  fresh.push((await req(admin, "POST", "/api/candidates", { name: `TEST-RC Fresh ${i} ${s}`, phone: phone("7" + i), location: loc._id, program: prog._id }, 201)).data.item);
}
// ...and one walked all the way onto an ACTIVE batch, so the Enrolled bucket has this suite's own row.
const batch = (await req(admin, "POST", "/api/batches", { location: loc._id, program: prog._id, trainer: trainer._id, room: room._id, planned_start: today(), target_size: 2 }, 201)).data.item;  // The QA-2420 recovery fault needs two completed roster members: the ordinary typed-ID row and a distinct CAN-in-id_reference row. Keep capacity equal to that actual fixture population so its readiness gate is a real precondition, not a hidden rejection.
const enrolledCand = (await req(admin, "POST", "/api/candidates", { name: `TEST-RC Enrolled ${s}`, phone: phone("88"), location: loc._id, program: prog._id }, 201)).data.item;
const mem = (await req(admin, "POST", `/api/batches/${batch._id}/members`, { candidate: enrolledCand._id }, 201)).data.item;
// QA-2420 cycle 6: this is a real batch member whose otherwise valid portal Candidate ID was
// deliberately filed in id_reference. The rendered recovery POST must surface its own failure;
// an arbitrary health-only candidate would never mount the recovery control on this batch.
const misfiledCan = "CAN_2420" + String(Date.now()).slice(-6);
const misfiledCand = (await req(admin, "POST", "/api/candidates", {
  name: "TEST-QA2420 Misfiled Recovery " + Date.now(), phone: phone("67"), location: loc._id, program: prog._id,
  id_reference: misfiledCan,
}, 201)).data.item;
const misfiledMem = (await req(admin, "POST", `/api/batches/${batch._id}/members`, { candidate: misfiledCand._id }, 201)).data.item;
await req(admin, "PATCH", `/api/members/${mem._id}`, { reg_done: true, kyc_done: true, enroll_done: true, accept_done: true }, 200);
await req(admin, "PATCH", `/api/members/${misfiledMem._id}`, { reg_done: true, kyc_done: true, enroll_done: true, accept_done: true }, 200);
await req(admin, "POST", `/api/batches/${batch._id}/transition`, { target: "Ready" }, 200);
await req(admin, "POST", `/api/batches/${batch._id}/transition`, { target: "Active" }, 200);
// QA-2420 needs a second real batch for the browser's A -> B navigation attack. It shares the
// fixture's approved location/program/trainer/room but owns no member or closure state.
const switchStart = new Date();
switchStart.setDate(switchStart.getDate() + 45);
const closureSwitchBatch = (await req(admin, "POST", "/api/batches", {
  location: loc._id, program: prog._id, trainer: trainer._id, room: room._id,
  planned_start: switchStart.toISOString().slice(0, 10), target_size: 1,
}, 201)).data.item;
// QA-2420 cycle 4 needs an ordinary (not Admin-force) certification completion path with a
// candidate grid still mounted. Keep its candidate name independent of `s`: the candidate-list
// fixture below intentionally counts only the three Fresh + one Enrolled names carrying that stamp.
const certCompletionRoomRes = await req(admin, "POST", `/api/locations/${loc._id}/rooms`, { name: "CR2-QA2420-" + s, type: "Classroom" }, 201);
const certCompletionRoom = certCompletionRoomRes.data.item;
ok("QA-2420 [precondition]: ordinary-completion fixture owns a distinct room", certCompletionRoomRes.status === 201 && !!certCompletionRoom?._id,
  JSON.stringify({ status: certCompletionRoomRes.status, room: certCompletionRoom?._id ?? null }));
if (!certCompletionRoom?._id) throw new Error("QA-2420 ordinary-completion fixture room was not created; refusing to reuse another fixture's room");
const certCompletionStart = new Date();
const certCompletionBatchRes = await req(admin, "POST", "/api/batches", {
  location: loc._id, program: prog._id, trainer: trainer._id, room: certCompletionRoom._id,
  planned_start: today(), target_size: 1,
}, 201);
const certCompletionBatch = certCompletionBatchRes.data.item;
ok("QA-2420 [precondition]: ordinary-completion batch POST succeeds with its own _id before use", certCompletionBatchRes.status === 201 && !!certCompletionBatch?._id,
  JSON.stringify({ status: certCompletionBatchRes.status, batch: certCompletionBatch?._id ?? null, room: certCompletionRoom._id, planned_start: today() }));
if (!certCompletionBatch?._id) throw new Error("QA-2420 ordinary-completion batch was not created; refusing to run the completion assertions on an overlapping fixture");
const certCompletionCandidate = (await req(admin, "POST", "/api/candidates", {
  name: "TEST-QA2420 Ordinary Completion " + Date.now(), phone: phone("65"), location: loc._id, program: prog._id,
}, 201)).data.item;
const certCompletionMember = (await req(admin, "POST", `/api/batches/${certCompletionBatch._id}/members`, { candidate: certCompletionCandidate._id }, 201)).data.item;
await req(admin, "PATCH", `/api/members/${certCompletionMember._id}`, { reg_done: true, kyc_done: true, enroll_done: true, accept_done: true }, 200);
await req(admin, "PATCH", `/api/candidates/${certCompletionCandidate._id}`, { sidh_candidate_id: "CAN_" + String(Date.now()).slice(-8) }, 200);
await req(admin, "POST", `/api/batches/${certCompletionBatch._id}/transition`, { target: "Ready" }, 200);
await req(admin, "POST", `/api/batches/${certCompletionBatch._id}/transition`, { target: "Active" }, 200);

let browser;
try {
  browser = await chromium.launch({ headless: true });
  crashGuardBrowser = browser;   // QA-2441: so a fatal path can still tear the browser down
} catch (e) {
  // Not a skip. A missing browser means this suite verified NOTHING, and it says so in red.
  ok("[precondition] chromium launches from the `playwright` devDependency", false,
    String(e.message).slice(0, 200) + " -- run `npx playwright install chromium` (CI does this in its own step)");
  finish();
}
const ctx = await browser.newContext({ viewport: { width: 1536, height: 900 } });
let page = await ctx.newPage();

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const emailBox = page.locator('input[type="email"], input[name="email"], input[id="email"]').first();
if (await emailBox.count()) {
  await emailBox.fill("admin@vidysea.com");
  await page.locator('input[type="password"]').first().fill(ADMIN_PASSWORD);
  await page.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
  await page.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
}
ok("[precondition] the browser is logged in (not sitting on the login screen)", !/login/i.test(page.url()), page.url());

// Moved to run right after login, BEFORE the QA-2420/QA-2441 crash-prone browser journey
// (the suite's known pre-existing crash point, unrelated to this unit) — see this unit's
// manifest for why: a fatal uncaught exception later in this file calls process.exit via
// e2e-lib.mjs finish(), which would silently prevent this block from ever running if it sat
// after that point, as it originally did.
// ---- QA-2792 (S3) — a batch's force/empty-delete audit row went from a plain string to a
// `{ summary, snapshot }` object (QA-2736), and both activity renderers used to JSON.stringify
// the whole value. That is a RENDERED-STATE bug — the fix lives in what a screen shows, not in
// what gets written — so this belongs in this suite rather than in a static assertion on
// `fmtAuditValue`'s source. It reads the line the SAME two components a person actually looks at
// produce: `components/activity.tsx` (the batch/location/trainer Activity tab) and
// `admin/page.tsx`'s per-user Activity drawer both call the same `fmtAuditValue` (client.ts), and
// only the second is reachable here without navigating to a batch that the delete itself removed
// (batches/[id]/page.tsx never resolves past "Loading…" once its own GET 404s) — so this exercises
// the admin/page.tsx renderer directly and relies on both call sites sharing one function, which
// the next assertion (QA-2792/shared) also checks structurally.
//
// admin/page.tsx (:566-568) deliberately does not render the Activity button on the SIGNED-IN
// admin's own row (`myId` check, QA-2110's "your own row is refused for being yours" comment) — so
// the delete must be performed by a SECOND Admin account, not by admin@vidysea.com, or there is no
// row in the UI to click at all.
{
  const q2792s = stamp("Q2792");
  const q2792Loc = (await req(admin, "POST", "/api/locations", { code: "L" + q2792s, name: "TEST-QA2792 Loc " + q2792s, approval_status: "Approved", operational_status: "Active", city: "Jaipur" }, 201)).data.item;
  const q2792Prog = (await req(admin, "POST", "/api/programs", { code: q2792s, name: "QA2792 Prog " + q2792s, trainer_skill: "Q2792Skill" + q2792s }, 201)).data.item;
  const q2792Room = (await req(admin, "POST", `/api/locations/${q2792Loc._id}/rooms`, { name: "CR-" + q2792s, type: "Classroom" }, 201)).data.item;
  const q2792Trainer = (await req(admin, "POST", "/api/trainers", { name: "TEST-QA2792 Trainer " + q2792s, phone: phone("6"), skills: ["Q2792Skill" + q2792s] }, 201)).data.item;
  const q2792Batch = (await req(admin, "POST", "/api/batches", { location: q2792Loc._id, program: q2792Prog._id, trainer: q2792Trainer._id, room: q2792Room._id, planned_start: today(), target_size: 2 }, 201)).data.item;
  ok("QA-2792 [precondition]: the empty-shell batch fixture (its snapshot carries raw ObjectIds + ISO dates) was created",
    !!q2792Batch?._id && !!q2792Loc?._id && !!q2792Prog?._id, JSON.stringify({ batch: q2792Batch?._id, loc: q2792Loc?._id, prog: q2792Prog?._id }));

  const actorEmail = `zzcheck.qa2792.${q2792s}@vidysea-test.local`;
  const actorPw = "Q2792Only@123";
  const madeActor = await req(admin, "POST", "/api/users", { name: `ZZ QA2792 Actor ${q2792s}`, email: actorEmail, password: actorPw, role: "Admin", can_edit: true, location_scope: [] }, 201);
  const actorId = madeActor.data?.item?._id;
  const actorCookie = actorId ? await login(actorEmail, actorPw) : "";
  ok("QA-2792 [precondition]: a second Admin actor exists and signs in (so its own delete is not filtered off admin@vidysea.com's own Activity row)",
    madeActor.status === 201 && !!actorId && !!actorCookie, JSON.stringify({ user: madeActor.status, actorId: !!actorId, cookie: !!actorCookie }));

  const delRes = actorCookie ? await req(actorCookie, "DELETE", `/api/batches/${q2792Batch._id}`, { reason: "QA-2792 rendered-activity fixture" }, 200) : { status: 0 };
  ok("QA-2792 [precondition]: the empty-shell batch was deleted by the second Admin actor (writes the { summary, snapshot } AuditLog row under test)",
    delRes.status === 200, JSON.stringify(delRes.data));

  if (delRes.status === 200 && actorId) {
    await page.goto(`${BASE}/admin?tab=Users`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);
    // QA-2804: this precondition read `found=false` on the -317 release wall AND on a quiet
    // re-run against the same server, so it is neither load-dependent timing nor a product
    // defect — it is this assertion assuming a flat list. `DataTable` (components/ui.tsx,
    // `const slice = view.slice((cur - 1) * pageSize, cur * pageSize)`) defaults to
    // `pageSize = 25`, and the Users table passes no override, so only 25 rows are ever in the
    // DOM. Measured on the wall's own database: 80 users, 69 in the rendered set, 3 pages, and
    // the actor — named "ZZ QA2792 Actor <stamp>", sorted by name ascending — at index 64, i.e.
    // page 3. The row could never be on page 1 on any database with 25+ users sorting before
    // "ZZ", which is every seeded one. That mattered because the four assertions this unit
    // actually exists for sit behind `if (rowVisible)`: they did not fail, they never RAN
    // (QA-2805). Admin > Users & Access has no search box, so paging is the only route to it.
    const actorRow = page.locator("tr", { hasText: actorEmail }).first();
    let rowVisible = await actorRow.count().then((c) => c > 0).catch(() => false);
    let landedOnPage = 1;
    for (let hop = 0; !rowVisible && hop < 20; hop++) {
      // `:visible` because DataTable renders a desktop table AND a mobile card list, each with
      // its own pager — an unqualified locator resolves to the hidden one and the click hangs
      // for the full 30 s timeout instead of failing (measured, first attempt at this fix).
      const next = page.locator('button:has-text("›"):visible').first();
      if (!(await next.count().then((c) => c > 0).catch(() => false))) break;
      if (await next.isDisabled().catch(() => true)) break;
      await next.click();
      await page.waitForTimeout(250);
      landedOnPage++;
      rowVisible = await actorRow.count().then((c) => c > 0).catch(() => false);
    }
    ok("QA-2792 [precondition]: the second Admin actor's row is visible in Admin > Users & Access",
      rowVisible, `row for ${actorEmail} found=${rowVisible} on page ${landedOnPage}`);
    if (rowVisible) {
      await actorRow.locator('button:has-text("Activity")').click();
      await page.getByText(new RegExp("Activity . ZZ QA2792 Actor " + q2792s)).waitFor({ timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(500);
      const deleteLi = page.locator("li", { hasText: "delete:" }).first();
      const hasDeleteLine = await deleteLi.count().then((c) => c > 0).catch(() => false);
      const lineText = hasDeleteLine ? await deleteLi.innerText() : "";
      ok("QA-2792 [precondition]: the actor's Activity drawer shows the batch-delete row (field \"delete\")",
        hasDeleteLine, lineText.slice(0, 300));

      // THE ASSERTIONS THAT MATTER. A weaker "some readable text appeared" check stays green over
      // the raw blob too (the summary's own words sit inside the JSON string) — the QA-2470 trap
      // named in this unit's brief. So the positive check (readable sentence, no surrounding
      // quotes) and the negative checks (no blob markers) are BOTH required, and it is the negative
      // ones that actually go red under the pre-fix code.
      ok("QA-2792: the rendered delete line carries no raw ObjectId (24 hex chars, from snapshot.location/snapshot.program)",
        hasDeleteLine && !/\b[0-9a-f]{24}\b/i.test(lineText), lineText.slice(0, 300));
      ok("QA-2792: the rendered delete line carries no raw ISO timestamp (from snapshot.planned_start/planned_end)",
        hasDeleteLine && !/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(lineText), lineText.slice(0, 300));
      ok("QA-2792: the rendered delete line carries no JSON object markers (\"summary\":, \"snapshot\":, or a leading brace)",
        hasDeleteLine && !/"summary"\s*:|"snapshot"\s*:|:\s*\{/.test(lineText), lineText.slice(0, 300));
      ok("QA-2792: the rendered delete line reads as the plain sentence (batch code + \"deleted\" + \"empty shell\"), not a quoted JSON string",
        hasDeleteLine && lineText.includes(q2792Batch.code) && /deleted/i.test(lineText) && /empty shell/i.test(lineText)
          && !lineText.includes('"' + q2792Batch.code),
        lineText.slice(0, 300));
      // old_value for a delete row is `null` (audit.ts: `maskSensitive(...) ?? null`) — fmtAuditValue
      // does not touch this shape (no `.summary` on a scalar/null), so it renders exactly as it did
      // before this unit: unchanged behaviour for the half of every row this fix does not own.
      ok("QA-2792: old_value (always null for a delete row) still renders as the literal word \"null\" — unchanged by this fix",
        hasDeleteLine && /\bnull\s*→/.test(lineText), lineText.slice(0, 300));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// QA-2420 — Closure Save is an EDIT, not a lifecycle transition. These are browser assertions
// because the bug was what an operator could press/observe while React and the network raced; an
// API-only test cannot prove any of the disabled state, local error, or stale-navigation contract.
//
// QA-2509 (S2) — CONTAINED IN ITS OWN try/catch, AND THIS IS THE MOST IMPORTANT LINE IN THE FILE.
// This block drives a real browser through a long journey and it has thrown on EVERY recent wall
// (_w310 through _w314, five for five: `locator.isDisabled: Timeout 30000ms`). The file-level
// QA-2441 guard caught each throw, recorded ONE failed assertion, and called finish() — which ends
// the SUITE. So everything below this block stopped running, and nobody noticed, because a suite
// that reports a count does not register as a crashed suite.
//
// WHAT THAT COST, measured rather than feared: `grep -c "renders rows for the"` over the wall logs
// of _w310/_w311/_w312/_w313/_w314 returns **0, on all five**. That string is THE INVARIANT at
// :801 — "the screen renders rows for the N it announces" — the assertion QA-1145 exists for and
// the reason this entire suite was written. It has not executed once. Its sibling at :803, the
// "does not tell a centre with candidates to add or import" arm, likewise: 0 of 5.
//
// So for at least five releases the suite named after that defect has been reporting 59 green
// while the defect it guards was unguarded. A red arm says "this broke". A skipped arm says
// nothing at all, and is indistinguishable from a green one in a TOTAL — which is this project's
// oldest lesson (an assertion that cannot fail) arriving from the other side: an assertion that
// cannot RUN.
//
// The containment is the fix, not the cure. QA-2420 is a STALLED, human-owned unit and the throw
// itself is still real and still reported as a failure below — nothing is swallowed, nothing is
// made green. What changes is only the BLAST RADIUS: one fragile browser journey can no longer
// take 34 unrelated assertions down with it.
let qa2420Fatal = null;
try {
  const batchPath = (id) => `${BASE}/batches/${id}`;
  const closurePath = (id) => `/api/batches/${id}/closure`;
  const parentPath = (id) => `/api/batches/${id}`;
  const attendancePath = (id) => `/api/batches/${id}/attendance`;
  const portalHealthPath = "/api/candidates/portal-id-health";
  const isPortalHealthPath = (url) => new URL(url).pathname.endsWith(portalHealthPath);
  const isPath = (id, suffix) => (url) => {
    const p = new URL(url).pathname;
    return p.endsWith(`/erp${suffix(id)}`) || p.endsWith(suffix(id));
  };
  const routeCleanupProbe = "__qa2420_route_cleanup";
  const installFaultRoute = async (matcher, handler) => {
    const guardedHandler = async (route) => {
      if (new URL(route.request().url()).searchParams.has(routeCleanupProbe)) {
        return route.fulfill({ status: 599, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 leaked route interceptor" }) });
      }
      return handler(route);
    };
    await page.route(matcher, guardedHandler);
    return { matcher, handler: guardedHandler };
  };
  const removeFaultRoute = async (binding, path, label) => {
    // Playwright matches function predicates by identity. Reconstructing `isPath(...)` here leaves
    // the old handler installed and poisons every later fixture that reuses this endpoint.
    await page.unroute(binding.matcher, binding.handler);
    const probeUrl = `${BASE}${path}${path.includes("?") ? "&" : "?"}${routeCleanupProbe}=1`;
    const restored = await page.evaluate(async (url) => {
      const response = await fetch(url, { cache: "no-store" });
      return { status: response.status, body: (await response.text()).slice(0, 180) };
    }, probeUrl);
    ok(`QA-2420 [route cleanup]: ${label} restores the real response`, restored.status === 200, JSON.stringify(restored));
  };
  const openClosure = async (id) => {
    await page.goto(batchPath(id), { waitUntil: "domcontentloaded" });
    const closureTab = page.getByRole("button", { name: "Closure", exact: true });
    await closureTab.waitFor({ timeout: 30000 });
    await closureTab.click();
    await page.getByLabel("Mock test date").waitFor({ timeout: 30000 });
  };
  // Portal-ID rows also have a button named Save. Scope these controls to their actual cards so
  // opening the portal list cannot silently turn a Closure assertion into a portal-ID assertion.
  const closureCard = (title) => page.getByRole("heading", { name: title }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
  const assessmentSave = () => closureCard(/^Assessment —/).getByRole("button", { name: "Save", exact: true });
  const certificationSave = () => closureCard(/^Certification —/).getByRole("button", { name: "Save", exact: true });
  const portalRow = (candidateName) => page.getByText(candidateName, { exact: true })
    .locator("xpath=ancestor::div[.//input[@placeholder='CAN_…']][1]");
  // `onChanged()` resolves after it schedules the parent batch update; wait for React to commit
  // that new prop rather than sampling the still-mounted Closure form in that same paint.
  // This remains a bounded assertion: a permanently writable frozen date returns false.
  const eventuallyDisabled = async (locator) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await locator.isDisabled()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const eventuallyHasValue = async (locator, expected) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await locator.inputValue() === expected) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const eventuallyVisible = async (locator) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (await locator.isVisible()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const putA = isPath(batch._id, closurePath);

  await openClosure(batch._id);
  // The Attendance mount itself is a child read. Its old promise swallowed a failed GET into
  // undefined, making this failure invisible to any future caller awaiting the mount's outcome.
  const attendanceFaultMatcher = isPath(batch._id, attendancePath);
  const attendanceFault = await installFaultRoute(attendanceFaultMatcher, async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 attendance mount failure" }) });
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Attendance", exact: true }).click();
  await page.getByText(/QA-2420 attendance mount failure/i).waitFor({ timeout: 30000 }).catch(() => {});
  const attendanceMountFailure = await page.locator("body").innerText();
  ok("QA-2420: an Attendance mount GET failure is operator-visible instead of resolving as an empty successful load",
    /QA-2420 attendance mount failure/i.test(attendanceMountFailure), attendanceMountFailure.slice(0, 500));
  await removeFaultRoute(attendanceFault, attendancePath(batch._id), "Attendance mount fault");
  await openClosure(batch._id);
  const markButtons = page.getByRole("button", { name: "Mark Completed", exact: true });
  // Blockers are fetched independently of the closure form. Waiting for its actual refusal text
  // proves this fixture has reached the deliberate lifecycle gate before testing that Save stays
  // independent of it; without this, a quick browser can score a pre-fetch enabled button green.
  await page.getByText(/student\(s\) have no result yet/i).waitFor({ timeout: 30000 }).catch(() => {});
  ok("QA-2420 [precondition]: this fixture has an enabled Assessment Save and a separately blocked Mark Completed",
    await assessmentSave().isEnabled() && await markButtons.first().isDisabled(),
    JSON.stringify({ saveEnabled: await assessmentSave().isEnabled(), markDisabled: await markButtons.first().isDisabled() }));

  // PortalIdGaps shares Closure's coordinator. Its PATCH may persist while either child plan/health
  // read-back or the parent batch refresh fails; in both cases the typed CAN must not be cleared
  // into a false success. This fixture's enrolled candidate deliberately starts without a CAN.
  const portalPlanPath = (id) => `/api/batches/${id}/link-portal-ids`;
  const portalCan = "CAN_2420" + String(Date.now()).slice(-6);
  const portalParentCan = "CAN_2420" + String(Date.now() + 1).slice(-6);
  const recoverMisfiled = page.getByRole("button", { name: /Move \d+ into the portal ID field/i }).first();
  await recoverMisfiled.waitFor({ timeout: 30000 });
  const misfiledRecoveryFault = await installFaultRoute(isPortalHealthPath, async (route) => {
    if (route.request().method() === "POST") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 misfiled recovery POST failure" }) });
    }
    return route.continue();
  });
  await recoverMisfiled.click();
  await page.getByText(/QA-2420 misfiled recovery POST failure/i).waitFor({ timeout: 30000 }).catch(() => {});
  const misfiledRecoveryFailure = {
    errorVisible: /QA-2420 misfiled recovery POST failure/i.test(await page.locator("body").innerText()),
    recoveryReenabled: await recoverMisfiled.isEnabled(),
    stillOffered: await recoverMisfiled.count() === 1,
  };
  ok("QA-2420: a misfiled-ID recovery POST failure stays visible and leaves recovery retryable without false success",
    misfiledRecoveryFailure.errorVisible && misfiledRecoveryFailure.recoveryReenabled && misfiledRecoveryFailure.stillOffered,
    JSON.stringify(misfiledRecoveryFailure));
  await removeFaultRoute(misfiledRecoveryFault, `${portalHealthPath}?batch=${batch._id}`, "misfiled recovery fault");
  const showPortalGaps = page.getByRole("button", { name: /show which/i }).first();
  await showPortalGaps.waitFor({ timeout: 30000 });
  await showPortalGaps.click();
  const portalDraft = portalRow(enrolledCand.name).getByPlaceholder("CAN_…");
  await portalDraft.waitFor({ timeout: 30000 });
  const portalSave = portalDraft.locator("xpath=following-sibling::button");
  await portalDraft.fill(portalCan);
  const portalChildFaultMatcher = isPath(batch._id, portalPlanPath);
  const portalChildFault = await installFaultRoute(portalChildFaultMatcher, async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 portal child read-back failure" }) });
    }
    return route.continue();
  });
  await portalSave.click();
  await page.getByText(/portal ID status could not be refreshed/i).waitFor({ timeout: 30000 }).catch(() => {});
  const portalChildFailure = {
    errorVisible: /portal ID status could not be refreshed/i.test(await page.locator("body").innerText()),
    draftRetained: await portalDraft.inputValue(),
    saveReenabled: await portalSave.isEnabled(),
  };
  ok("QA-2420: failed PortalIdGaps child read-back retains the typed ID and does not strand its shared coordinator",
    portalChildFailure.errorVisible && portalChildFailure.draftRetained === portalCan && portalChildFailure.saveReenabled,
    JSON.stringify(portalChildFailure));
  await removeFaultRoute(portalChildFault, portalPlanPath(batch._id), "portal child read-back fault");

  // The child-failure attempt reached its PATCH before its read-back was faulted. Before driving
  // the parent-refresh arm, prove by the two real child payloads that the independent fixture row
  // is still eligible. Otherwise a later missing "show which" control is an unhelpful timeout,
  // not a statement about the parent-refresh contract.
  const [misfiledPlanPreflight, misfiledHealthPreflight] = await Promise.all([
    req(admin, "GET", portalPlanPath(batch._id)),
    req(admin, "GET", `${portalHealthPath}?batch=${batch._id}`),
  ]);
  const plannedMisfiled = (misfiledPlanPreflight.data?.missing ?? [])
    .filter((row) => String(row?.candidate) === String(misfiledCand._id));
  const healthMisfiled = (misfiledHealthPreflight.data?.misfiled ?? [])
    .filter((row) => String(row?.candidate) === String(misfiledCand._id));
  const parentRefreshFixtureReady = misfiledPlanPreflight.status === 200 && misfiledHealthPreflight.status === 200
    && plannedMisfiled.length === 1 && healthMisfiled.length === 1
    && healthMisfiled[0]?.can === misfiledCan;
  ok("QA-2420 [precondition]: direct portal plan and scoped health both name the exact misfiled roster candidate before the parent-refresh UI control",
    parentRefreshFixtureReady,
    JSON.stringify({
      planStatus: misfiledPlanPreflight.status,
      healthStatus: misfiledHealthPreflight.status,
      candidate: String(misfiledCand._id),
      planned: plannedMisfiled.map((row) => row.candidate),
      misfiled: healthMisfiled.map((row) => ({ candidate: row.candidate, can: row.can })),
    }));

  // Only exercise the UI arm when its API-derived fixture precondition is true. A failed named
  // precondition remains a normal suite assertion and lets the rest of the browser evidence finish.
  if (parentRefreshFixtureReady) {
    await openClosure(batch._id);
    const showPortalGapsAfterRemount = page.getByRole("button", { name: /show which/i }).first();
    const parentRefreshControlVisible = await eventuallyVisible(showPortalGapsAfterRemount);
    ok("QA-2420 [precondition]: remounted Closure displays the preflighted portal-ID list control",
      parentRefreshControlVisible,
      JSON.stringify({ candidate: misfiledCand.name, body: (await page.locator("body").innerText()).slice(0, 500) }));
    if (parentRefreshControlVisible) {
      await showPortalGapsAfterRemount.click();
      const portalParentDraft = portalRow(misfiledCand.name).getByPlaceholder("CAN_…");
      const parentRowVisible = await eventuallyVisible(portalParentDraft);
      const parentRowIsIndependent = parentRowVisible && await portalParentDraft.count() === 1;
      ok("QA-2420 [precondition]: remounted portal list exposes exactly the preflighted misfiled roster row",
        parentRowIsIndependent, JSON.stringify({ candidate: misfiledCand.name, visible: parentRowVisible, rows: await portalParentDraft.count() }));
      if (parentRowIsIndependent) {
        const portalParentSave = portalParentDraft.locator("xpath=following-sibling::button");
        await portalParentDraft.fill(portalParentCan);
        let portalParentGetObserved = false;
        const portalParentFaultMatcher = isPath(batch._id, parentPath);
        const portalParentFault = await installFaultRoute(portalParentFaultMatcher, async (route) => {
          if (route.request().method() === "GET") {
            portalParentGetObserved = true;
            return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 portal parent refresh failure" }) });
          }
          return route.continue();
        });
        await portalParentSave.click();
        await page.getByText(/portal ID status, but the batch summary could not be refreshed/i).waitFor({ timeout: 30000 }).catch(() => {});
        // QA-2423 (checker, cycle 7) and the crash it became. This arm demanded a RETAINED DRAFT on
        // the misfiled row - but the child write SUCCEEDED here; only the parent summary refresh was
        // faulted. A saved ID is no longer a gap, so the row correctly leaves the list, and
        // `inputValue()` on a locator that no longer resolves does not return "" - it THROWS after
        // 30s, uncaught, and takes all ~5,800 wall assertions with it. Two separate defects in one
        // line: the wrong expectation, and a DOM read that can kill the suite.
        //
        // What the contract actually promises when a parent refresh fails is that NOTHING IS LOST
        // and the operator is told. So persistence is asserted where it truly lives - the server -
        // and the DOM is only asked what it can safely answer.
        const domSafe = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
        const rowStillPresent = await domSafe(() => portalParentDraft.count(), 0) === 1;
        const storedAfter = await req(admin, "GET", `${portalHealthPath}?batch=${batch._id}`);
        const stillMisfiled = (storedAfter.data?.misfiled ?? [])
          .filter((row) => String(row?.candidate) === String(misfiledCand._id)).length;
        const portalParentFailure = {
          parentGetObserved: portalParentGetObserved,
          errorVisible: /portal ID status, but the batch summary could not be refreshed/i.test(await page.locator("body").innerText()),
          rowStillPresent,
          draftRetained: rowStillPresent ? await domSafe(() => portalParentDraft.inputValue(), null) : null,
          saveReenabled: rowStillPresent ? await domSafe(() => portalParentSave.isEnabled(), false) : null,
          stillMisfiledOnServer: stillMisfiled,
        };
        // The ID must have PERSISTED (the child write was never faulted), and the operator must have
        // been told the summary is stale. If the row is still on screen it must still hold the typed
        // value and be retryable - a row that stayed but went blank is the real data loss, and that
        // is the case the old assertion could never distinguish from a row that correctly left.
        const nothingLost = portalParentFailure.stillMisfiledOnServer === 0
          && (!rowStillPresent || (portalParentFailure.draftRetained === portalParentCan && portalParentFailure.saveReenabled === true));
        ok("QA-2420/QA-2423: a failed parent refresh loses nothing - the ID persisted, the operator is told, and any row left on screen is still retryable",
          portalParentFailure.parentGetObserved && portalParentFailure.errorVisible && nothingLost,
          JSON.stringify(portalParentFailure));
        await removeFaultRoute(portalParentFault, parentPath(batch._id), "portal parent-refresh fault");
      }
    }
  }

  // Two DOM clicks in the SAME JS turn, while the PUT is deliberately held: this specifically
  // exercises the ref mutex rather than relying on Playwright's actionability retry after disabled
  // has painted. The control surface must visibly freeze before the request is released.
  let heldPutCount = 0;
  let releaseHeldPut;
  const heldPut = new Promise((resolve) => { releaseHeldPut = resolve; });
  const heldPutFault = await installFaultRoute(putA, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    heldPutCount++;
    await heldPut;
    await route.continue().catch(() => {});
  });
  await page.getByLabel("Mock test date").fill("2026-09-18");
  await assessmentSave().evaluate((el) => { el.click(); el.click(); });
  await page.waitForFunction(() => /Saving closure information/i.test(document.body.innerText), undefined, { timeout: 15000 }).catch(() => {});
  const busyState = {
    count: heldPutCount,
    assessmentInput: await page.getByLabel("Mock test date").isDisabled(),
    certificationInput: await page.getByLabel("Certificate distribution date").isDisabled(),
    save: await assessmentSave().isDisabled(),
    busySurface: await page.locator("[data-closure-busy-surface]").getAttribute("aria-busy"),
  };
  ok("QA-2420: same-tick double click makes one PUT and freezes Assessment + Certification editors while it is pending",
    busyState.count === 1 && busyState.assessmentInput && busyState.certificationInput && busyState.save && busyState.busySurface === "true",
    JSON.stringify(busyState));
  releaseHeldPut();
  await page.getByRole("status").filter({ hasText: "Assessment information saved." }).waitFor({ timeout: 30000 }).catch(() => {});
  ok("QA-2420: the delayed Assessment Save reports success only after its write/read-back/parent refresh chain",
    /Assessment information saved\./i.test(await page.locator("body").innerText()), await page.locator("body").innerText().then((t) => t.slice(0, 300)));
  await removeFaultRoute(heldPutFault, closurePath(batch._id), "held Closure PUT");

  // A child result write starts first. It must acquire the SAME ref as Closure Save, so the Save
  // cannot begin a competing forced closure GET or strand the child's operation mid-refresh.
  await page.getByRole("button", { name: "Start per-candidate marking", exact: true }).click();
  const failResult = page.getByRole("button", { name: "Fail", exact: true }).first();
  await failResult.waitFor({ timeout: 30000 });
  const resultPath = (id) => `/api/batches/${id}/results`;
  let heldResultPutCount = 0;
  let releaseHeldResultPut;
  const heldResultPut = new Promise((resolve) => { releaseHeldResultPut = resolve; });
  const heldResultFaultMatcher = isPath(batch._id, resultPath);
  const heldResultFault = await installFaultRoute(heldResultFaultMatcher, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    heldResultPutCount++;
    await heldResultPut;
    await route.continue().catch(() => {});
  });
  await failResult.evaluate((el) => el.click());
  await page.waitForFunction(() => /Saving closure information/i.test(document.body.innerText), undefined, { timeout: 15000 }).catch(() => {});
  await assessmentSave().evaluate((el) => el.click());
  const childFirstLock = {
    childPuts: heldResultPutCount,
    closureSaveDisabled: await assessmentSave().isDisabled(),
    closurePuts: heldPutCount,
  };
  releaseHeldResultPut();
  await page.waitForFunction(() => !/Saving closure information/i.test(document.body.innerText), undefined, { timeout: 30000 }).catch(() => {});
  const childFirstResult = await req(admin, "GET", resultPath(batch._id));
  const childFirstSettled = {
    coordinatorCleared: await assessmentSave().isEnabled(),
    childResult: childFirstResult.data?.items?.find((i) => String(i.member) === String(mem._id))?.result?.result,
    closurePuts: heldPutCount,
  };
  ok("QA-2420: a child result mutation first holds the shared coordinator, then clears it so Closure Save re-enables with the child result persisted",
    childFirstLock.childPuts === 1 && childFirstLock.closureSaveDisabled
      && childFirstSettled.coordinatorCleared && childFirstSettled.childResult === "Fail"
      && childFirstSettled.closurePuts === 1,
    JSON.stringify({ ...childFirstLock, ...childFirstSettled }));
  await removeFaultRoute(heldResultFault, resultPath(batch._id), "held candidate-result PUT");

  // A failed write must leave the typed value available for retry and must never announce success.
  const putFailureFault = await installFaultRoute(putA, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 simulated PUT failure" }) });
  });
  await page.getByLabel("Mock test date").fill("2026-09-19");
  await assessmentSave().click();
  await page.getByRole("alert").filter({ hasText: "simulated PUT failure" }).waitFor({ timeout: 15000 }).catch(() => {});
  const putFailureText = await page.locator("body").innerText();
  ok("QA-2420: a failed PUT gives a local error, retains the value, and does not claim saved",
    /simulated PUT failure/i.test(putFailureText)
      && await page.getByLabel("Mock test date").inputValue() === "2026-09-19"
      && !/Assessment information saved\./i.test(putFailureText),
    putFailureText.slice(0, 500));
  await removeFaultRoute(putFailureFault, closurePath(batch._id), "Closure PUT failure");

  // A successful PUT whose forced closure GET fails is not a successful save from the operator's
  // perspective. The date remains in the editor for an explicit reload/retry decision.
  let failReadback = true;
  const readbackFailureFault = await installFaultRoute(putA, async (route) => {
    if (route.request().method() === "GET" && failReadback) {
      failReadback = false;
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 simulated read-back failure" }) });
    }
    return route.continue();
  });
  await assessmentSave().click();
  await page.getByRole("alert").filter({ hasText: "refreshed values could not be loaded" }).waitFor({ timeout: 15000 }).catch(() => {});
  const readbackFailureText = await page.locator("body").innerText();
  ok("QA-2420: a failed forced GET turns a successful PUT into local retryable failure, not success",
    /Saved, but the refreshed values could not be loaded/i.test(readbackFailureText)
      && await page.getByLabel("Mock test date").inputValue() === "2026-09-19"
      && !/Assessment information saved\./i.test(readbackFailureText),
    readbackFailureText.slice(0, 500));
  await removeFaultRoute(readbackFailureFault, closurePath(batch._id), "Closure read-back failure");

  // The child must observe a failed parent load too. This route is installed only after the page
  // settled, so it cannot be satisfied by the initial detail GET.
  const putParentFailureDate = "2026-09-20";
  await page.getByLabel("Mock test date").fill(putParentFailureDate);
  const assessmentParentFaultMatcher = isPath(batch._id, parentPath);
  const assessmentParentFault = await installFaultRoute(assessmentParentFaultMatcher, async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 simulated parent refresh failure" }) });
    }
    return route.continue();
  });
  await assessmentSave().click();
  await page.getByRole("alert").filter({ hasText: "batch summary could not be refreshed" }).waitFor({ timeout: 15000 }).catch(() => {});
  const parentFailureText = await page.locator("body").innerText();
  ok("QA-2420: parent-refresh failure is observable and suppresses the Assessment saved notice",
    /batch summary could not be refreshed/i.test(parentFailureText) && !/Assessment information saved\./i.test(parentFailureText),
    parentFailureText.slice(0, 500));
  await removeFaultRoute(assessmentParentFault, parentPath(batch._id), "Assessment parent-refresh fault");

  // Certification's ordinary Save is independently usable too; it is not the neighbouring
  // certification completion transition and carries the same read-back contract.
  await page.getByLabel("Certificate distribution date").fill("2026-09-21");
  await certificationSave().click();
  await page.getByRole("status").filter({ hasText: "Certification information saved." }).waitFor({ timeout: 30000 }).catch(() => {});
  const afterCertification = await req(admin, "GET", closurePath(batch._id));
  ok("QA-2420: Certification Save persists its date while certification Mark Completed stays separately gated",
    !!afterCertification.data?.closure?.certificate_distribution_date
      && await markButtons.nth(1).isDisabled(),
    JSON.stringify({ date: afterCertification.data?.closure?.certificate_distribution_date, certificationMarkDisabled: await markButtons.nth(1).isDisabled() }));

  // Complete through the Closure tab's own Admin force control. Apart from exercising the same
  // shared busy operation, this preserves this browser context; an out-of-band API completion
  // would make the next full navigation a test of the auth harness rather than of Closure dates.
  await page.evaluate(() => { window.prompt = () => "QA-2420 completed-date browser fixture"; });
  const adminComplete = page.getByRole("button", { name: "Mark Completed (Admin)", exact: true });
  await adminComplete.click();
  await page.getByRole("status").filter({ hasText: "Batch completed and refreshed." }).waitFor({ timeout: 30000 }).catch(() => {});
  const forced = await req(admin, "GET", `/api/batches/${batch._id}`);
  // Open the persisted completed record, rather than sampling the parent prop in the same React
  // paint as the transition. A new page shares this authenticated context but does not inherit
  // the transition page's pending client navigation state.
  page = await ctx.newPage();
  await openClosure(batch._id);
  const hydratedCompletedForm = await eventuallyHasValue(page.getByLabel("Certificate distribution date"), "2026-09-21");
  const completedDates = {
    certificationFrozen: await eventuallyDisabled(page.getByLabel("Certification date")),
    distributionWritable: await page.getByLabel("Certificate distribution date").isEnabled(),
    sidhWritable: await page.getByLabel("Uploaded to SIDH portal on").isEnabled(),
  };
  ok("QA-2420 [precondition]: the fixture is Completed and only its post-completion Closure dates remain writable",
    forced.data?.item?.status === "Completed" && hydratedCompletedForm && completedDates.certificationFrozen && completedDates.distributionWritable && completedDates.sidhWritable,
    JSON.stringify({ status: forced.data?.item?.status, hydratedCompletedForm, ...completedDates }));

  // Saving a non-date field must refresh its own persisted key only. The typed SIDH date stays a
  // draft until the Certification Save explicitly sends it; this is the regression that a single
  // boolean dirty flag could not express.
  await page.getByLabel("Uploaded to SIDH portal on").fill("2026-09-22");
  await page.getByPlaceholder("Dues note (optional — what was settled, references)").fill("QA-2420 per-field draft");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Dues note saved." }).waitFor({ timeout: 30000 }).catch(() => {});
  ok("QA-2420: a non-date action read-back keeps an unrelated typed date draft until that date is persisted",
    await page.getByLabel("Uploaded to SIDH portal on").inputValue() === "2026-09-22",
    JSON.stringify({ sidhDraft: await page.getByLabel("Uploaded to SIDH portal on").inputValue() }));
  await page.getByLabel("Uploaded to SIDH portal on").fill("2026-09-22");
  // The React controlled input's change handler must commit before this separate click consumes
  // `form`; otherwise a synthetic same-tick test can submit the pre-fill snapshot.
  await page.waitForTimeout(100);
  await certificationSave().click();
  await page.getByRole("status").filter({ hasText: "Certification information saved." }).waitFor({ timeout: 30000 });
  const completedClosure = await req(admin, "GET", closurePath(batch._id));
  ok("QA-2420: Completed batches persist certificate-distribution/SIDH dates through Certification Save",
    !!completedClosure.data?.closure?.certificate_distribution_date && !!completedClosure.data?.closure?.sidh_uploaded_on,
    JSON.stringify({ distribution: completedClosure.data?.closure?.certificate_distribution_date, sidh: completedClosure.data?.closure?.sidh_uploaded_on }));

  // Start a delayed PUT on A, navigate to B, then release it. A's late response must not paint B,
  // announce A success, or call A's parent reload after the route switch.
  let heldOldPut;
  const oldPut = new Promise((resolve) => { heldOldPut = resolve; });
  let oldParentLoads = 0;
  const oldPutFault = await installFaultRoute(putA, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    await oldPut;
    await route.continue().catch(() => {});
  });
  const oldParentFaultMatcher = isPath(batch._id, parentPath);
  const oldParentFault = await installFaultRoute(oldParentFaultMatcher, async (route) => {
    if (route.request().method() === "GET") oldParentLoads++;
    return route.continue();
  });
  await page.getByLabel("Certificate distribution date").fill("2026-09-23");
  await certificationSave().evaluate((el) => el.click());
  await page.waitForFunction(() => /Saving closure information/i.test(document.body.innerText), undefined, { timeout: 15000 }).catch(() => {});
  // This is an actual Next client-router transition, not page.goto() (which destroys the old
  // component and aborts the held fetch before its stale-response guards can be exercised).
  // CRASH CLASS, second instance. QA-2423 fixed one unguarded Playwright wait at line ~345; this
  // arm is a chain of a dozen more - click, waitForURL, waitFor, click, waitFor - and any one of
  // them throws uncaught on a timeout. When the batches list did not show the row (`waitFor` on
  // `getByRole("row", ...)`), the TimeoutError killed the process and all ~5,700 assertions in the
  // run reported nothing. The harness says it plainly: "1 SUITE CRASHED and contributed NO counts,
  // so the numbers above are NOT a pass."
  //
  // A test that cannot reach its own precondition must SAY SO and let the rest of the wall count.
  // Losing one arm is a finding; losing the wall is losing the ability to see any finding at all.
  let routerHopReached = true;
  let routerHopError = null;
  try {    await page.getByRole("link", { name: "Batches", exact: true }).click();
    await page.waitForURL((u) => u.pathname.endsWith("/batches"), { timeout: 30000 });
    const listTransition = {
      url: page.url(),
      oldClosureUnmounted: await page.getByLabel("Certificate distribution date").count() === 0,
    };
    const batchSearch = page.locator("main").getByPlaceholder("Search all columns…", { exact: true });
    await batchSearch.waitFor({ state: "visible", timeout: 30000 });
    await batchSearch.fill(closureSwitchBatch.code);
    const switchRow = page.locator("main").getByRole("row").filter({ has: page.getByRole("cell", { name: closureSwitchBatch.code, exact: true }) });
    await switchRow.waitFor({ timeout: 30000 });
    if (await switchRow.count() !== 1) throw new Error("A-to-B search did not identify exactly one fixture batch row");
    await switchRow.click();
    await page.waitForURL((u) => u.pathname.endsWith(`/batches/${closureSwitchBatch._id}`), { timeout: 30000 });
    const closureTabB = page.getByRole("button", { name: "Closure", exact: true });
    await closureTabB.click();
    await page.getByLabel("Mock test date").waitFor({ timeout: 30000 });
    heldOldPut();
    await page.waitForTimeout(600);
    const completedOldWrite = await req(admin, "GET", closurePath(batch._id));
    const bClosure = await req(admin, "GET", closurePath(closureSwitchBatch._id));
    const switchedText = await page.locator("body").innerText();
    ok("QA-2420: a held A PUT completes after real client navigation, while B stays unchanged and A cannot repaint it",
      page.url().includes(String(closureSwitchBatch._id))
        && listTransition.oldClosureUnmounted
        && String(completedOldWrite.data?.closure?.certificate_distribution_date ?? "").includes("2026-09-23")
        && !bClosure.data?.closure?.certificate_distribution_date
        && !/Certification information saved\./i.test(switchedText)
        && oldParentLoads === 0,
      JSON.stringify({ url: page.url(), listTransition, oldParentLoads, aDate: completedOldWrite.data?.closure?.certificate_distribution_date, bDate: bClosure.data?.closure?.certificate_distribution_date, text: switchedText.slice(0, 350) }));
  } catch (e) {
    routerHopReached = false;
    routerHopError = String((e && e.message) || e).replace(/\s+/g, " ").slice(0, 200);
  } finally {
    heldOldPut(); // release the owned request even when navigation failed; that failure stays red
  }
  ok("QA-2420 [precondition] the A->B client-router hop could be driven at all",
    routerHopReached,
    `the navigation chain did not complete: ${routerHopError} - this arm proves nothing, and it must not take the rest of the wall with it`);
  await removeFaultRoute(oldPutFault, closurePath(batch._id), "A-to-B held Closure PUT");
  await removeFaultRoute(oldParentFault, parentPath(batch._id), "A-to-B stale parent observer");

  // Ordinary certification completion (not the Admin force escape hatch) writes its own closure
  // read-back before asking the parent to refresh. Make that final parent fetch fail: the local
  // completion projection must still freeze the mounted candidate result and certificate controls
  // immediately, rather than letting a stale Active parent prop reopen one writable paint.
  await openClosure(certCompletionBatch._id);
  const ordinaryResultPath = resultPath(certCompletionBatch._id);
  const ordinaryResultResponsePromise = page.waitForResponse((response) =>
    isPath(certCompletionBatch._id, resultPath)(response.url()) && response.request().method() === "GET", { timeout: 30000 }).catch(() => null);
  await page.getByRole("button", { name: "Start per-candidate marking", exact: true }).click();
  const ordinaryResultResponse = await ordinaryResultResponsePromise;
  const ordinaryCard = page.getByText(certCompletionCandidate.name, { exact: true })
    .locator('xpath=ancestor::div[.//input[@placeholder="Candidate ID"]][1]')
    .and(page.locator("div:visible"));
  const ordinaryFailControls = ordinaryCard.getByRole("button", { name: "Fail", exact: true });
  await ordinaryFailControls.waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
  await page.waitForFunction((name) => [...document.querySelectorAll('input[placeholder="Candidate ID"]')]
    .some((input) => input.getClientRects().length && input.closest(".rounded-xl")?.textContent?.includes(name)
      && [...input.closest(".rounded-xl").querySelectorAll("button")].some((button) => button.textContent?.trim() === "Fail" && !button.disabled)),
  certCompletionCandidate.name, { timeout: 30000 }).catch(() => {});
  const ordinaryInitialResults = await req(admin, "GET", ordinaryResultPath);
  const ordinaryStart = {
    responseStatus: ordinaryResultResponse?.status() ?? null,
    apiStatus: ordinaryInitialResults.status,
    apiItems: ordinaryInitialResults.data?.items?.length ?? null,
    fixtureMember: ordinaryInitialResults.data?.items?.[0]?.member ?? null,
    visibleCards: await ordinaryCard.count(),
    failControls: await ordinaryFailControls.count(),
    candidateIdControls: await ordinaryCard.getByPlaceholder("Candidate ID", { exact: true }).count(),
    failEnabled: await ordinaryFailControls.isEnabled().catch(() => false),
  };
  const ordinaryResultControlReady = ordinaryStart.responseStatus === 200 && ordinaryStart.apiStatus === 200
    && ordinaryStart.apiItems === 1 && String(ordinaryStart.fixtureMember) === String(certCompletionMember._id)
    && ordinaryStart.visibleCards === 1 && ordinaryStart.failControls === 1
    && ordinaryStart.candidateIdControls === 1 && ordinaryStart.failEnabled;
  ok("QA-2420 [precondition]: ordinary-completion result GET, item count, and Fail control agree before marking",
    ordinaryResultControlReady, JSON.stringify(ordinaryStart));
  let ordinaryPutStatus = null;
  let ordinaryReadBackStatus = null;
  if (ordinaryResultControlReady) {
    const resultPut = page.waitForResponse((response) => isPath(certCompletionBatch._id, resultPath)(response.url())
      && response.request().method() === "PUT", { timeout: 30000 }).catch(() => null);
    const resultReadBack = page.waitForResponse((response) => isPath(certCompletionBatch._id, resultPath)(response.url())
      && response.request().method() === "GET", { timeout: 30000 }).catch(() => null);
    await ordinaryFailControls.click();
    const putResponse = await resultPut;
    if (putResponse) await putResponse.finished();
    ordinaryPutStatus = putResponse?.status() ?? null;
    const readBackResponse = await resultReadBack;
    if (readBackResponse) await readBackResponse.finished();
    ordinaryReadBackStatus = readBackResponse?.status() ?? null;
    await ordinaryCard.getByRole("button", { name: "✓ Fail", exact: true }).waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
  }
  // A sole Fail derives Assessment completion. With no Pass, Certification stays Pending;
  // its ordinary sign-off is the real control that exercises the local freeze projection.
  // Remount after the child write to derive fresh blockers and retain the candidate grid.
  if (ordinaryResultControlReady) await openClosure(certCompletionBatch._id);
  const ordinaryPersistedResults = await req(admin, "GET", ordinaryResultPath);
  const ordinaryPersistedFailCount = (ordinaryPersistedResults.data?.items ?? [])
    .filter((item) => String(item.member) === String(certCompletionMember._id) && item?.result?.result === "Fail").length;
  const ordinaryRawResults = await rawResults.find({ batch: new ObjectId(String(certCompletionBatch._id)), batch_member: new ObjectId(String(certCompletionMember._id)) },
    { projection: { result: 1 }, maxTimeMS: 5000 }).toArray();
  const ordinaryMarks = page.getByRole("button", { name: "Mark Completed", exact: true });
  if (ordinaryResultControlReady) await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Mark Completed");
    return buttons.length === 2 && buttons[0].disabled && !buttons[1].disabled;
  }, undefined, { timeout: 30000 }).catch(() => {});
  const ordinaryBeforeClosure = await req(admin, "GET", closurePath(certCompletionBatch._id));
  const ordinaryRawClosure = await rawClosures.findOne({ batch: new ObjectId(String(certCompletionBatch._id)) }, { maxTimeMS: 5000 });
  const ordinaryAssessmentControls = {
    resultStatus: ordinaryPersistedResults.status,
    persistedFailCount: ordinaryPersistedFailCount,
    putStatus: ordinaryPutStatus,
    readBackStatus: ordinaryReadBackStatus,
    rawFailCount: ordinaryRawResults.filter((row) => row.result === "Fail").length,
    markControls: await ordinaryMarks.count(),
    assessmentEnabled: await ordinaryMarks.first().isEnabled().catch(() => false),
    assessmentDisabled: await ordinaryMarks.first().isDisabled().catch(() => false),
    certificationEnabled: await ordinaryMarks.nth(1).isEnabled().catch(() => false),
    closureStatus: ordinaryBeforeClosure.status,
    assessmentStatus: ordinaryBeforeClosure.data?.closure?.assessment_status,
    certificationStatus: ordinaryBeforeClosure.data?.closure?.certification_status,
    rawAssessmentStatus: ordinaryRawClosure?.assessment_status,
    rawCertificationStatus: ordinaryRawClosure?.certification_status,
  };
  const ordinaryAssessmentReady = ordinaryResultControlReady && ordinaryAssessmentControls.resultStatus === 200
    && ordinaryAssessmentControls.persistedFailCount === 1 && ordinaryAssessmentControls.markControls === 2
    && ordinaryPutStatus === 200 && ordinaryReadBackStatus === 200 && ordinaryRawResults.length === 1
    && ordinaryAssessmentControls.rawFailCount === 1
    && ordinaryAssessmentControls.assessmentDisabled && ordinaryAssessmentControls.certificationEnabled
    && ordinaryAssessmentControls.closureStatus === 200
    && ordinaryAssessmentControls.assessmentStatus === "Completed" && ordinaryAssessmentControls.certificationStatus === "Pending"
    && ordinaryAssessmentControls.rawAssessmentStatus === "Completed" && ordinaryAssessmentControls.rawCertificationStatus === "Pending";
  ok("QA-2420 [precondition]: ordinary-completion persisted Fail count and both transition controls agree",
    ordinaryAssessmentReady, JSON.stringify(ordinaryAssessmentControls));
  const ordinaryParentFaultMatcher = isPath(certCompletionBatch._id, parentPath);
  const ordinaryParentFault = ordinaryAssessmentReady ? await installFaultRoute(ordinaryParentFaultMatcher, async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "QA-2420 ordinary certification parent refresh failure" }) });
    }
    return route.continue();
  }) : null;
  const ordinaryCertificationEnabled = ordinaryAssessmentReady
    && await ordinaryMarks.nth(1).isEnabled().catch(() => false);
  ok("QA-2420 [precondition]: ordinary Certification control is enabled after persisted Assessment completion",
    ordinaryCertificationEnabled, JSON.stringify({ ordinaryAssessmentReady, markControls: await ordinaryMarks.count(), certificationEnabled: ordinaryCertificationEnabled }));
  const ordinaryCertificationPutPromise = ordinaryCertificationEnabled
    ? page.waitForResponse((response) => isPath(certCompletionBatch._id, closurePath)(response.url())
      && response.request().method() === "PUT", { timeout: 30000 }).catch(() => null)
    : Promise.resolve(null);
  if (ordinaryCertificationEnabled) await ordinaryMarks.nth(1).click();
  const ordinaryCertificationPut = await ordinaryCertificationPutPromise;
  if (ordinaryCertificationPut) await ordinaryCertificationPut.finished();
  if (ordinaryCertificationEnabled) await page.getByRole("alert").filter({ hasText: "batch summary could not be refreshed" }).waitFor({ timeout: 30000 }).catch(() => {});
  const ordinaryClosure = await req(admin, "GET", closurePath(certCompletionBatch._id));
  const ordinaryCompletedRawClosure = await rawClosures.findOne({ batch: new ObjectId(String(certCompletionBatch._id)) }, { maxTimeMS: 5000 });
  const ordinaryFreeze = {
    ordinaryCertificationPersisted: ordinaryClosure.data?.closure?.certification_status,
    certificationPutStatus: ordinaryCertificationPut?.status() ?? null,
    rawCertificationPersisted: ordinaryCompletedRawClosure?.certification_status,
    parentRefreshFailureVisible: /batch summary could not be refreshed/i.test(await page.locator("body").innerText()),
    visibleCards: await ordinaryCard.count(),
    candidateIdControls: await ordinaryCard.getByPlaceholder("Candidate ID", { exact: true }).count(),
    resultButtonDisabled: await ordinaryCard.getByRole("button", { name: /^(?:✓ )?Fail$/ }).isDisabled().catch(() => false),
    candidateIdDisabled: await ordinaryCard.getByPlaceholder("Candidate ID", { exact: true }).isDisabled().catch(() => false),
    bulkCertificateInputDisabled: await page.locator('input[type="file"][multiple]').isDisabled(),
  };
  ok("QA-2420: ordinary certification completion freezes candidate result/certificate controls immediately even when the parent refresh fails",
    ordinaryCertificationEnabled && ordinaryFreeze.ordinaryCertificationPersisted === "Completed"
      && ordinaryClosure.status === 200 && ordinaryFreeze.rawCertificationPersisted === "Completed"
      && ordinaryFreeze.certificationPutStatus === 200
      && ordinaryFreeze.parentRefreshFailureVisible
      && ordinaryFreeze.visibleCards === 1 && ordinaryFreeze.candidateIdControls === 1
      && ordinaryFreeze.resultButtonDisabled && ordinaryFreeze.candidateIdDisabled
      && ordinaryFreeze.bulkCertificateInputDisabled,
    JSON.stringify(ordinaryFreeze));
  if (ordinaryParentFault) await removeFaultRoute(ordinaryParentFault, parentPath(certCompletionBatch._id), "ordinary completion parent-refresh fault");
} catch (e) {
  // Recorded as a real FAILURE, never swallowed — the throw is still this suite's problem and still
  // shows up red. The only thing that changed is that it stops here instead of ending the run.
  qa2420Fatal = e;
}
ok("QA-2509: the QA-2420 browser journey completed without an uncaught error",
  qa2420Fatal === null,
  qa2420Fatal
    ? `ABORTED: ${String(qa2420Fatal?.message ?? qa2420Fatal).replace(/\s+/g, " ").slice(0, 220)} — CONTAINED: every assertion after this point still ran (before QA-2509 they did not)`
    : "");

// QA-1248: wait for the list to have SETTLED, not for a stopwatch. The page fetches limit=2000
// client-side; a fixed sleep on a slow runner produces "announced>0, rows=0" - which is the live
// defect's own signature, and the fastest way to get a real suite dismissed as flaky.
async function settled() {
  await page.waitForFunction(() => {
    const tabbed = /(Fresh|Enrolled) Candidates \(\d+\)/.test(document.body.innerText);
    const hasRow = !!document.querySelector("table tbody tr");
    const empty = /No candidates/i.test(document.body.innerText);
    return tabbed && (hasRow || empty);
  }, undefined, { timeout: 45000 });
}

async function probe(qs, kind) {
  await page.goto(`${BASE}/candidates${qs}`, { waitUntil: "domcontentloaded" });
  let timedOut = false;
  await settled().catch(() => { timedOut = true; });
  const r = await page.evaluate(() => {
    // QA-1243: read the product's OWN accessible state, not our guess at its colours.
    const activeTabEl = document.querySelector('button[aria-current="page"]');
    const pills = [...document.querySelectorAll('button[aria-pressed="true"]')]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim());
    const rows = [...document.querySelectorAll("table")].reduce((a, t) => a + t.querySelectorAll("tbody tr").length, 0);
    const txt = document.body.innerText;
    return {
      activeTab: activeTabEl ? activeTabEl.innerText.replace(/\s+/g, " ").trim() : "(none detected)",
      tabsSeen: [...txt.matchAll(/(Fresh|Enrolled) Candidates \(\d+\)/g)].length,
      activePills: pills,
      rows,
      emptyState: /No candidates/i.test(txt) ? (txt.match(/No candidates[^\n]*/) || [""])[0] : "",
    };
  });
  const pillCount = r.activePills.length ? Number((r.activePills[0].match(/(\d+)\s*$/) || [0, "0"])[1]) : null;
  const tabCount = Number((r.activeTab.match(/\((\d+)\)/) || [0, "0"])[1]);
  const bucket = /^Enrolled/.test(r.activeTab) ? "Enrolled" : /^Fresh/.test(r.activeTab) ? "Fresh" : "(unknown)";
  return { qs, kind, ...r, announced: pillCount === null ? tabCount : pillCount, bucket, timedOut };
}

const results = [];
for (const v of STORED) results.push(await probe(`?lifecycle_status=${encodeURIComponent(v)}`, "STORED"));
for (const v of JOURNEY_TAGS) results.push(await probe(`?lifecycle_status=${encodeURIComponent(v)}`, "JOURNEY_TAG"));
for (const v of CONTROLS) results.push(await probe(`?lifecycle_status=${encodeURIComponent(v)}`, "CONTROL"));
results.push(await probe("?program=null", "CONTROL"));
results.push(await probe("", "CONTROL"));

// ================= THE ANTI-VACUOUS PRECONDITIONS =================
// Each one of these, alone, can make every assertion below pass for the wrong reason. QA-1245 is
// the proof that this is not theoretical: an empty database scored the identical 47/0.
ok("[precondition] no probed URL timed out waiting for the list to settle (a timeout looks exactly like the defect)",
  results.every((r) => !r.timedOut), JSON.stringify(results.filter((r) => r.timedOut).map((r) => r.qs)));
ok("[precondition] the ACTIVE TAB was detected on every URL (QA-1243: a dead detector is silent, not red)",
  results.every((r) => r.activeTab !== "(none detected)"), JSON.stringify(results.filter((r) => r.activeTab === "(none detected)").map((r) => r.qs)));
for (const b of ["Fresh", "Enrolled"]) {
  const inBucket = results.filter((r) => r.bucket === b);
  ok(`[precondition] the ${b} bucket was actually reached by at least one URL`, inBucket.length > 0,
    JSON.stringify(results.map((r) => `${r.qs}->${r.bucket}`)));
  ok(`[precondition] the ${b} bucket ANNOUNCED a count above zero (QA-1245: a global check let the empty Enrolled arm pass)`,
    inBucket.some((r) => r.announced > 0), JSON.stringify(inBucket.map((r) => `${r.qs}=${r.announced}`)));
  ok(`[precondition] the ${b} bucket actually RENDERED rows`,
    inBucket.some((r) => r.rows > 0), JSON.stringify(inBucket.map((r) => `${r.qs}=${r.rows}`)));
}
const seen = (await req(admin, "GET", `/api/candidates?limit=2000`, undefined, 200)).data.items.filter((c) => String(c.name || "").includes(s));
ok("[precondition] this suite's own fixture candidates exist (3 Fresh + 1 Enrolled)", seen.length === fresh.length + 1, `found ${seen.length}`);

// ================= THE INVARIANT =================
// (...and the SAME invariant on /batches now lives in the QA-2493 block near the end of this file.
// Identical defect, identical wording, different screen - a pill announcing a count while the table
// renders nothing under an empty-SYSTEM message - and it shipped on live -304 because this block
// only ever probed /candidates. b39c38f said so in its own commit message before it was pinned.)
for (const r of results) {
  const value = decodeURIComponent((r.qs.split("=")[1] || "(no filter)"));
  const lies = r.announced > 0 && r.rows === 0;
  ok(`[${r.kind}] ${r.qs || "(no filter)"} -> the screen renders rows for the ${r.announced} it announces`,
    !lies, `announced=${r.announced} rows=${r.rows} bucket=${r.bucket} activeTab="${r.activeTab}" pill=${JSON.stringify(r.activePills[0] || null)} empty="${r.emptyState}"`);
  ok(`[${r.kind}] ${r.qs || "(no filter)"} -> does not tell a centre with candidates to "add or import"`,
    !(r.announced > 0 && /add or import/i.test(r.emptyState)), `announced=${r.announced} empty="${r.emptyState}" value="${value}"`);
  if (lies) await page.screenshot({ path: `D:/erp/evidence-24-08/qa-573/${s}${r.qs.replace(/[^a-z0-9]/gi, "-")}.png` }).catch(() => {});
}

// ================= QA-1817: archiving stops being invisible =================
// Umesh tested the shipped Archive feature live and reported it looked like nothing happened
// ("naa hi users archive ho rhe hai"). Root cause: an archived row fell back into whichever of
// Fresh/Enrolled it already belonged to and rendered identically - no badge, no exclusion, and the
// row action still read "Delete" even though QA-1792/QA-1800 made it archive, not erase. Prove the
// real fix from the real browser, on this suite's own fixture candidate, not just via the API.
await page.goto(`${BASE}/candidates`, { waitUntil: "domcontentloaded" });
await settled();
// QA-1245's own lesson, applied to this pin: seed-sample puts 180 Fresh rows ahead of this suite's
// own fixture, the table pages at 25, and default sort is alphabetical - this suite's own candidate
// is not guaranteed to be ON that first page. Use the table's own search box (DataTable, ui.tsx:594,
// "Search all columns...") to surface it, rather than trusting page 1 to contain it - a locator that
// silently finds nothing must not be allowed to make every assertion below vacuously true.
//
// QA-1817 cycle 2 (checker FAIL, cycle 1): the search box is itself conditional - DataTable only
// renders it above 10 rows (ui.tsx:588, `searchable ?? rows.length > 10`), which candidates/page.tsx
// never overrides. The Fresh/Enrolled tabs clear that bar easily; a freshly-archived Archived tab
// does not - it has exactly 1 row, the box never renders, and `.fill()` on a locator matching zero
// elements timed out and crashed the whole suite. Fixed by using the box ONLY when it is present;
// with 10 or fewer rows every row is already on the page, so no search is needed to find one.
async function findRow(name) {
  const box = page.locator('input[placeholder="Search all columns…"]').first();
  if (await box.count()) { await box.fill(name); await page.waitForTimeout(400); }
  return page.locator(`table tbody tr:has-text("${name}")`);
}
await findRow(fresh[0].name);
const preFreshCount = await page.evaluate(() => {
  const m = document.body.innerText.match(/Fresh Candidates \((\d+)\)/);
  return m ? Number(m[1]) : null;
});
const archiveBtn = page.locator(`table tbody tr:has-text("${fresh[0].name}") button:has-text("Archive")`).first();
// The row-action verbs are gated on usePerms().loaded (candidates/page.tsx: canDeleteCandidate = rightsLoaded && ...),
// and the rights arrive from a SEPARATE fetch in shell.tsx after the rows render, so settled() can return with the
// row present and the Archive button not yet drawn. Wait for the button itself (bounded); if it never appears the count
// below is still 0 and the assertion still fails - this removes the race, not the check.
await archiveBtn.waitFor({ state: "attached", timeout: 20000 }).catch(() => {});
const archiveBtnVisible = (await archiveBtn.count()) > 0;
ok("[QA-1817] the row action now reads Archive, not the stale Delete label", archiveBtnVisible, `found=${archiveBtnVisible}`);
if (archiveBtnVisible) {
  page.once("dialog", (d) => d.accept("QA-1817 rendered-suite archive"));
  await archiveBtn.click();
  await page.waitForTimeout(1500);
} else {
  await page.screenshot({ path: `D:/erp/evidence-24-08/qa-1817/${s}-search-not-found.png` }).catch(() => {});
}
await page.reload({ waitUntil: "domcontentloaded" });
await settled();
await findRow(fresh[0].name);
const postFreshCount = await page.evaluate(() => {
  const m = document.body.innerText.match(/Fresh Candidates \((\d+)\)/);
  return m ? Number(m[1]) : null;
});
const stillInFresh = await page.locator(`table tbody tr:has-text("${fresh[0].name}")`).count();
ok("[QA-1817] the archived candidate is no longer a row under Fresh (used to stay, indistinguishable from a no-op)",
  stillInFresh === 0, `stillInFresh=${stillInFresh} preFreshTotal=${preFreshCount} postFreshTotal=${postFreshCount}`);
const archivedTabBtn = page.locator('button:has-text("Archived Candidates")').first();
ok("[QA-1817] the Archived tab exists at all", (await archivedTabBtn.count()) > 0, "");
await archivedTabBtn.click();
await page.waitForTimeout(500);
await findRow(fresh[0].name);
const archivedRowVisible = await page.locator(`table tbody tr:has-text("${fresh[0].name}")`).count();
ok("[QA-1817] the archived candidate is actually visible under its own Archived tab, not just uncounted elsewhere",
  archivedRowVisible > 0, `rows=${archivedRowVisible}`);
const archivedRowReason = archivedRowVisible > 0
  ? await page.locator(`table tbody tr:has-text("${fresh[0].name}")`).first().innerText() : "";
ok("[QA-1817] the archived row shows the reason typed into the confirm dialog, not just a bare status",
  /QA-1817 rendered-suite archive/.test(archivedRowReason), archivedRowReason.slice(0, 200));

// ================= candidates-bulk-archive-restore-ux =================
// Umesh's next-round feedback after testing -288 himself: bulk archive/restore, frozen columns
// (lose track of WHICH candidate while scrolling sideways), and a highlight on selected rows.

// -- Restore (single row) --
if (archivedRowVisible > 0) {
  const restoreBtn = page.locator(`table tbody tr:has-text("${fresh[0].name}") button:has-text("Restore")`).first();
  // The row-action verbs are gated on usePerms().loaded (candidates/page.tsx: canDeleteCandidate = rightsLoaded && ...),
  // and the rights arrive from a SEPARATE fetch in shell.tsx after the rows render, so settled() can return with the
  // row present and the Restore button not yet drawn. Wait for the button itself (bounded); if it never appears the count
  // below is still 0 and the assertion still fails - this removes the race, not the check.
  await restoreBtn.waitFor({ state: "attached", timeout: 20000 }).catch(() => {});
  const restoreBtnVisible = (await restoreBtn.count()) > 0;
  ok("[bulk-archive-restore-ux] the archived row offers Restore, not a dead end",
    restoreBtnVisible, `found=${restoreBtnVisible}`);
  if (restoreBtnVisible) {
    await restoreBtn.click();
    await page.waitForTimeout(1000);
    // `bucket` is plain React state, not a URL param - a reload always lands back on the
    // page's default tab (Fresh), never wherever the user last clicked. So the Archived-tab
    // absence has to be checked by explicitly RETURNING to that tab, not assumed from a reload.
    await page.reload({ waitUntil: "domcontentloaded" });
    await settled();
    const archivedTabAgain = page.locator('button:has-text("Archived Candidates")').first();
    await archivedTabAgain.click();
    await page.waitForTimeout(500);
    await findRow(fresh[0].name);
    const backInFresh = await page.locator(`table tbody tr:has-text("${fresh[0].name}")`).count();
    ok("[bulk-archive-restore-ux] restoring moves the candidate back OFF the Archived tab",
      backInFresh === 0, `stillOnArchivedTab=${backInFresh}`);
    // switch to Fresh and confirm it actually reappears there, not just vanished from Archived
    const freshTabBtn = page.locator('button:has-text("Fresh Candidates")').first();
    await freshTabBtn.click();
    await page.waitForTimeout(500);
    await findRow(fresh[0].name);
    const backInFreshTab = await page.locator(`table tbody tr:has-text("${fresh[0].name}")`).count();
    ok("[bulk-archive-restore-ux] ...and it is genuinely back in Fresh, not merely gone from Archived",
      backInFreshTab > 0, `rows=${backInFreshTab}`);
  }
}

// -- Frozen columns: the Name cell's on-screen X position must not move when the body scrolls --
await page.goto(`${BASE}/candidates`, { waitUntil: "domcontentloaded" });
await settled();
const nameCellBefore = await page.evaluate(() => {
  const cell = document.querySelector("table tbody tr td:nth-child(2)");
  return cell ? cell.getBoundingClientRect().left : null;
});
const scrolled = await page.evaluate(() => {
  const scroller = [...document.querySelectorAll("div")].find((d) => d.scrollWidth > d.clientWidth + 20 && d.querySelector("table"));
  if (!scroller) return false;
  scroller.scrollLeft = 400;
  return scroller.scrollLeft > 0;
});
const nameCellAfter = await page.evaluate(() => {
  const cell = document.querySelector("table tbody tr td:nth-child(2)");
  return cell ? cell.getBoundingClientRect().left : null;
});
ok("[bulk-archive-restore-ux] [precondition] the table body actually scrolled sideways (else the freeze assertion below is vacuous)",
  scrolled === true, `scrolled=${scrolled}`);
ok("[bulk-archive-restore-ux] the Name column stays frozen in place while the table scrolls sideways",
  scrolled === true && nameCellBefore !== null && nameCellAfter === nameCellBefore,
  `before=${nameCellBefore} after=${nameCellAfter}`);

// -- Selected-row highlight: check a row, read its own AND its frozen cell's background --
await page.evaluate(() => { const s = [...document.querySelectorAll("div")].find((d) => d.scrollWidth > d.clientWidth + 20 && d.querySelector("table")); if (s) s.scrollLeft = 0; });
const rowCheckbox = page.locator('table tbody tr').first().locator('input[type="checkbox"]').first();
const rowBgBefore = await page.evaluate(() => {
  const row = document.querySelector("table tbody tr");
  return row ? getComputedStyle(row).backgroundColor : null;
});
await rowCheckbox.click();
await page.waitForTimeout(300);
const rowBgAfter = await page.evaluate(() => {
  const row = document.querySelector("table tbody tr");
  const cells = row ? [...row.querySelectorAll("td")] : [];
  // cell[1] = Name, the frozen column - must match the row's own tint, not stay white, or the
  // row visibly splits in two at the frozen boundary (the exact bug the ui.tsx hover comment
  // already names for the hover case).
  return {
    row: row ? getComputedStyle(row).backgroundColor : null,
    frozenNameCell: cells[1] ? getComputedStyle(cells[1]).backgroundColor : null,
  };
});
const isWhite = (c) => c === "rgb(255, 255, 255)" || c === "rgba(0, 0, 0, 0)";
ok("[bulk-archive-restore-ux] checking a row's box gives it a visible tint (not still plain white)",
  rowBgAfter.row !== null && rowBgAfter.row !== rowBgBefore && !isWhite(rowBgAfter.row),
  `before=${rowBgBefore} after=${JSON.stringify(rowBgAfter)}`);
// getComputedStyle can hand back the browser's native color space (this Chromium prints
// "lab(96.492 -1.146 -5.115)" for Tailwind's bg-blue-50, not "rgb(...)") - and a canvas's
// fillStyle READBACK preserves that same notation rather than normalizing it, so parsing the
// STRING is a dead end either way. Actually drawing one pixel and reading it with getImageData
// is not a string format at all - it is the browser's own rasteriser, which must resolve any
// input notation down to concrete sRGB bytes to put a pixel on screen.
const toRgbChannels = async (color) => page.evaluate((c) => {
  const canvas = document.createElement("canvas");
  canvas.width = 1; canvas.height = 1;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = c;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}, color);
const rowRgb = rowBgAfter.row ? await toRgbChannels(rowBgAfter.row) : null;
ok("[bulk-archive-restore-ux] ...and the tint is LIGHT, not \"very dark\" (Umesh's own words) - each RGB channel stays bright",
  !!rowRgb && rowRgb.every((v) => v > 180),
  `row=${rowBgAfter.row} rgb=${JSON.stringify(rowRgb)}`);
ok("[bulk-archive-restore-ux] the frozen Name column matches the row's tint - it does not stay white while the rest of the row highlights",
  rowBgAfter.frozenNameCell !== null && !isWhite(rowBgAfter.frozenNameCell),
  `frozenNameCell=${rowBgAfter.frozenNameCell}`);
await rowCheckbox.click(); // untick, leave the fixture in its normal state

// -- Bulk archive/restore via the real bulk bar, on a second fixture candidate --
await page.locator('input[placeholder="Search all columns…"]').first().fill(fresh[1].name);
await page.waitForTimeout(400);
const bulkRow = page.locator(`table tbody tr:has-text("${fresh[1].name}")`).first();
const bulkRowVisible = (await bulkRow.count()) > 0;
if (bulkRowVisible) {
  await bulkRow.locator('input[type="checkbox"]').first().click();
  await page.waitForTimeout(300);
  const barVisible = await page.locator('text=/1 selected/').count();
  ok("[bulk-archive-restore-ux] the bulk-action bar appears with the right count once a row is checked",
    barVisible > 0, `barVisible=${barVisible}`);
  const archiveSelectedBtn = page.locator('button:has-text("Archive Selected")').first();
  ok("[bulk-archive-restore-ux] Archive Selected is offered on the bulk bar", (await archiveSelectedBtn.count()) > 0, "");
  if (await archiveSelectedBtn.count()) {
    page.once("dialog", (d) => d.accept("QA bulk-archive-restore-ux rendered-suite bulk archive"));
    await archiveSelectedBtn.click();
    await page.waitForTimeout(1500);
    await page.reload({ waitUntil: "domcontentloaded" });
    await settled();
    const archivedTab2 = page.locator('button:has-text("Archived Candidates")').first();
    await archivedTab2.click();
    await page.waitForTimeout(500);
    await findRow(fresh[1].name);
    const bulkArchivedVisible = await page.locator(`table tbody tr:has-text("${fresh[1].name}")`).count();
    ok("[bulk-archive-restore-ux] Archive Selected genuinely archived the checked candidate",
      bulkArchivedVisible > 0, `rows=${bulkArchivedVisible}`);
    if (bulkArchivedVisible > 0) {
      // `bulkRow` was resolved on the pre-archive/pre-reload page; clicking it again here (on
      // the Archived tab, post-reload) toggled the SAME checkbox back off a moment after this
      // fresh `row2` click checked it, leaving nothing selected. `row2` alone is the row that
      // matters now.
      const row2 = page.locator(`table tbody tr:has-text("${fresh[1].name}")`).first();
      await row2.locator('input[type="checkbox"]').first().click();
      await page.waitForTimeout(300);
      const restoreSelectedBtn = page.locator('button:has-text("Restore Selected")').first();
      ok("[bulk-archive-restore-ux] the Archived tab's bulk bar offers Restore, never Assign to Batch",
        (await restoreSelectedBtn.count()) > 0 && (await page.locator('button:has-text("Assign to Batch")').count()) === 0,
        `restoreBtn=${await restoreSelectedBtn.count()} assignBtn=${await page.locator('button:has-text("Assign to Batch")').count()}`);
      if (await restoreSelectedBtn.count()) {
        await restoreSelectedBtn.click();
        await page.waitForTimeout(1500);
        await page.reload({ waitUntil: "domcontentloaded" });
        await settled();
        await archivedTab2.click().catch(() => {});
        await page.waitForTimeout(500);
        await findRow(fresh[1].name);
        const stillArchived = await page.locator(`table tbody tr:has-text("${fresh[1].name}")`).count();
        ok("[bulk-archive-restore-ux] Restore Selected genuinely un-archived the candidate",
          stillArchived === 0, `stillOnArchivedTab=${stillArchived}`);
      }
    }
  }
}

// ================= QA-1933: "clickable" had no guard =================
// The unit checker on qa-1927 proved it the only way that counts: it deleted `onClick` from BOTH
// card helpers and the whole wall stayed at 347/1 while the panel went dead. Every assertion this
// unit shipped was about the PAYLOAD — the rows exist, the totals match, the columns are named —
// and not one of them touched the one word in Umesh's sentence the unit is named after:
// *"all KPI cards must be CLICKABLE"*. `check-user-copy` only asks that the marker sits on a
// <button>; a <button> with no handler is still a <button>.
//
// So the guard lives HERE, in the only suite that drives a real browser: click the card, and
// require that a table appears carrying the number the card was showing. A payload assertion
// cannot reach this, and a structural pin cannot either.
{
  await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => /Training KPIs/i.test(document.body.innerText), undefined, { timeout: 45000 }).catch(() => {});
  const cards = page.locator("[data-kpi-card]");
  const n = await cards.count();
  ok("QA-1933: the Training KPI panel renders its cards", n >= 7, `${n} cards found`);

  let opened = 0, mismatched = [];
  for (let i = 0; i < n; i++) {
    const c = cards.nth(i);
    const key = await c.getAttribute("data-kpi-card");
    // The number the card is showing, read off the screen before the click — not from the API, so
    // this compares what a PERSON sees with what they get when they act on it.
    const shownNum = Number((await c.innerText()).trim().split(/\s+/)[0].replace(/,/g, ""));
    await c.click();
    // The card writes the open key into the URL and React re-renders on the navigation, so the
    // table is not in the DOM in the same tick. The first version of this block counted immediately
    // and reported "0 of 7 opened" while the reload assertion below PASSED on the same run - the
    // control that proved the finding was my instrument and not the panel. Wait for the element,
    // and let the timeout be the failure rather than a race.
    const table = page.locator(`[data-kpi-table="${key}"]`);
    const appeared = await table.waitFor({ state: "attached", timeout: 8000 }).then(() => true).catch(() => false);
    if (!appeared) { mismatched.push(`${key}: nothing opened`); continue; }
    opened++;
    // Rows, or an explicit empty/capped statement. A card reading 0 legitimately opens nothing.
    const rows = await table.locator("tbody tr").count();
    const header = (await table.locator("div").first().innerText()).replace(/\s+/g, " ");
    const capped = /showing the first/i.test(header);
    if (!Number.isNaN(shownNum) && shownNum > 0 && !capped && rows !== shownNum) {
      mismatched.push(`${key}: card says ${shownNum}, table has ${rows}`);
    }
    if (!Number.isNaN(shownNum) && shownNum === 0 && rows > 0) mismatched.push(`${key}: card says 0 but table has ${rows}`);
    await c.click(); // and it closes again — a card that only opens is a card nobody can put away
    const closed = await table.waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false);
    if (!closed) mismatched.push(`${key}: will not close`);
  }
  ok("QA-1933: EVERY KPI card actually responds to a click and opens its own table",
    opened === n && n > 0, `${opened} of ${n} opened`);
  ok("QA-1933: ...and the table it opens holds exactly the number the card is showing",
    mismatched.length === 0, mismatched.slice(0, 4).join(" · "));
  ok("QA-1933: ...and the open card survives a reload, so the link can be sent to somebody",
    await (async () => {
      const first = cards.first();
      const key = await first.getAttribute("data-kpi-card");
      await first.click();
      await page.waitForTimeout(300);
      const url = page.url();
      if (!url.includes("kpi=")) return false;
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => /Training KPIs/i.test(document.body.innerText), undefined, { timeout: 45000 }).catch(() => {});
      return await page.locator(`[data-kpi-table="${key}"]`).count() > 0;
    })(), page.url());
}

// ================= QA-1962: the SAME hole, one screen over =================
// The cycle-2 checker measured it rather than accepting the maker's reasoning: it deleted
// `onClick={() => setOpen(key)}` from the P&L `tile()` helper and re-ran the static suite -
// 350 passed / 1 failed, identical to the unmutated run. All six P&L tiles stop answering and
// nothing in 5,400+ assertions notices, because `e2e-roles` pins the PAYLOAD and this suite did
// not cover /finance/pnl at all. Given that QA-1949 was a tile defect and QA-1958 is another one,
// this was the coverage hole with the worst record in the unit. Same guard as QA-1933, same
// reasoning, different screen.
{
  await page.goto(`${BASE}/finance/pnl`, { waitUntil: "domcontentloaded" });
  // Wait for the THING BEING COUNTED, not for prose. The first version of this block waited on
  // body text and swallowed the timeout, so an unhydrated page was counted as zero tiles and this
  // guard reported "0 tiles found" against a screen a standalone probe measured at EIGHT. That is
  // the QA-1933 instrument bug again, one cycle later: a control that fails on correct code.
  const cards = page.locator("[data-pnl-card]");
  await cards.first().waitFor({ state: "attached", timeout: 45000 }).catch(() => {});
  const n = await cards.count();
  // The seeded admin carries FINANCE_GRANTS (scripts/seed.mjs:43), so a gated screen here is a
  // real failure and not an expected skip. Stated out loud because a suite that quietly skips
  // when it cannot see the screen is precisely the hole QA-1962 is about.
  ok("QA-1962: the P&L screen renders its tiles for a finance-granted admin", n >= 6, `${n} tiles found at ${page.url()}`);

  let opened = 0; const bad = [];
  for (let i = 0; i < n; i++) {
    const c = cards.nth(i);
    const key = await c.getAttribute("data-pnl-card");
    const shown = (await c.innerText()).replace(/s+/g, " ").trim();
    await c.click();
    const table = page.locator(`[data-pnl-table="${key}"]`);
    const appeared = await table.waitFor({ state: "attached", timeout: 8000 }).then(() => true).catch(() => false);
    if (!appeared) { bad.push(`${key}: nothing opened (shows "${shown.slice(0, 40)}")`); continue; }
    opened++;
    await c.click(); // and it closes again
    const closed = await table.waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false);
    if (!closed) bad.push(`${key}: will not close`);
  }
  ok("QA-1962: EVERY P&L tile responds to a click and opens its own list",
    opened === n && n > 0, `${opened} of ${n} opened${bad.length ? " · " + bad.slice(0, 4).join(" · ") : ""}`);
  // n > 0 or this passes vacuously on the very failure above - the same empty-set trap the
  // QA-1958 bucket pins needed a guard for.
  ok("QA-1962: ...and each one closes again, so a reader can put it away",
    n > 0 && bad.length === 0, `tiles=${n} ${bad.slice(0, 4).join(" · ")}`);
  // QA-1958 on the RENDERED screen: the three causes must be three separate tiles a reader can
  // tell apart, not one heading that names the wrong master table.
  const tileKeys = await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-pnl-card")));
  ok("QA-1958: the not-valued causes are three DISTINCT tiles on screen, not one conflated heading",
    ["unknown_rate", "no_scheme", "scheme_missing"].every((k) => tileKeys.includes(k)),
    JSON.stringify(tileKeys));
}

// ================= QA-1971: the DISCLOSURE, on the screen it was decided for =================
// Umesh answered the gate (qa/gates/qa-1831-untagged-cost-under-a-date-window.md, 2026-09-07):
// a DATED P&L shows the organisation-wide untagged-cost total WITH an explicit "not scoped to this
// window" label, rather than withholding it. That ruling is pinned four ways in e2e-roles - and all
// four read the PAYLOAD. Delete the `<b>{rupee(t.cost_unattributed)}</b>` branch from
// src/app/(app)/finance/pnl/page.tsx and the screen shows the label with no number, which is the
// half of the ruling that was actually contested, and nothing in the wall notices. Same defect
// class as QA-1959 (payload right, file wrong) arriving on the third surface.
{
  // Create the condition rather than hunt for it (the QA-1950 move): a distinctive amount, so a
  // coincidental match with pre-existing fixture data cannot make the comparison pass by accident.
  const UNTAGGED = 9182736;
  const signerEmail = `zzcheck.qa1971.${s}@vidysea-test.local`;
  const signerMade = await req(admin, "POST", "/api/users", { name: "ZZ QA1971 head signer " + s,
    email: signerEmail, password: "CiOnly@123", role: "Admin", can_edit: true, location_scope: [] });
  const signerId = signerMade.data?.item?._id;
  const signerGrant = signerId ? await req(admin, "PATCH", `/api/users/${signerId}`,
    { extra_permissions: ["finance.view", "finance.approve"] }) : { status: 0 };
  const signerCookie = signerGrant.status === 200 ? await login(signerEmail, "CiOnly@123") : null;
  const parentMade = await req(admin, "POST", "/api/master-lists/cost-categories", { name: "ZZ QA1971 Head " + s });
  const parentId = parentMade.data?.item?._id;
  const leafMade = parentId ? await req(admin, "POST", "/api/master-lists/cost-categories",
    { name: "ZZ QA1971 Leaf " + s, parent: parentId }) : { status: 0 };
  const leafId = leafMade.data?.item?._id;
  const signoffs = [];
  for (const id of [parentId, leafId]) {
    const pending = id ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: new ObjectId(String(id)),
      "payload.kind": "head-approval", status: "Pending" }, { maxTimeMS: 5000 }) : null;
    const signed = pending && signerCookie ? await req(signerCookie, "POST", `/api/approvals/${pending._id}`,
      { decision: "Approved", note: "QA1971 second-person fixture sign-off", seen_cap: await seenCapOf(pending.entity_id) }) : { status: 0 };
    signoffs.push({ id: id ?? null, pending: !!pending, status: signed.status });
  }
  const parentCat = parentId ? await rawCategories.findOne({ _id: new ObjectId(String(parentId)) }, { maxTimeMS: 5000 }) : null;
  const leafCat = leafId ? await rawCategories.findOne({ _id: new ObjectId(String(leafId)) }, { maxTimeMS: 5000 }) : null;
  const categoryReady = signerMade.status === 201 && signerGrant.status === 200 && !!signerCookie
    && parentMade.status === 201 && leafMade.status === 201 && signoffs.every((r) => r.pending && r.status === 200)
    && parentCat?.active === true && parentCat.approval_status === "Approved"
    && leafCat?.active === true && leafCat.approval_status === "Approved" && String(leafCat.parent) === String(parentCat._id);
  ok("QA-1971 [precondition]: own active parent and leaf were signed off by a second finance actor",
    categoryReady, JSON.stringify({ signoffs, parentStatus: parentCat?.approval_status, leafStatus: leafCat?.approval_status,
      parentActive: parentCat?.active, leafActive: leafCat?.active }));
  // 201 explicitly, never "not an error": a parked cost entry answers 202 and writes NO ledger row,
  // which would leave the figure at whatever it already was and the assertions below unearned.
  const seeded = categoryReady ? await req(signerCookie, "POST", "/api/costs", {
    entry_date: "2026-06-15", location: loc._id, category: leafCat._id, amount: UNTAGGED,
    note: "QA-1971 fixture: untagged cost, so the dated screen has a real number to disclose",
  }) : { status: 0 };
  ok("QA-1971 fixture: an untagged cost entry exists (201, not parked)",
    seeded.status === 201, JSON.stringify({ status: seeded.status, cat: leafCat?.name }));
  const seededId = seeded.data?.item?._id;
  const seededRaw = seededId ? await rawCosts.findOne({ _id: new ObjectId(String(seededId)) }, { maxTimeMS: 5000 }) : null;
  ok("QA-1971 [precondition]: the exact distinctive cost is on the ledger with no batch tag",
    seeded.status === 201 && seededRaw?.amount === UNTAGGED && !seededRaw.batch
      && String(seededRaw.category) === String(leafId) && String(seededRaw.location) === String(loc._id),
    JSON.stringify({ status: seeded.status, found: !!seededRaw, amount: seededRaw?.amount, batch: seededRaw?.batch ?? null }));

  const DATED = "from=2020-01-01&to=2030-12-31";
  const payload = (await req(admin, "GET", `/api/reports/pnl?${DATED}`)).data ?? {};
  const t = payload.totals ?? {};
  // The precondition is asserted, not assumed. If the payload ever stops flagging this, the screen
  // pin below would pass vacuously against an element that legitimately is not there.
  ok("QA-1971 precondition: the dated payload discloses a real untagged figure and flags it unscoped",
    typeof t.cost_unattributed === "number" && t.cost_unattributed >= UNTAGGED && t.cost_unattributed_scoped === false,
    JSON.stringify({ v: t.cost_unattributed, scoped: t.cost_unattributed_scoped }));

  await page.goto(`${BASE}/finance/pnl?${DATED}`, { waitUntil: "domcontentloaded" });
  const box = page.locator('[data-warning="cost-unattributed-out-of-window"]');
  // Wait on the THING BEING ASSERTED, never on prose - QA-1962's own instrument bug, one block up.
  const present = await box.waitFor({ state: "attached", timeout: 45000 }).then(() => true).catch(() => false);
  ok("QA-1971: a DATED P&L renders the out-of-window disclosure box on screen",
    present && await box.count() === 1, `count=${await box.count()} at ${page.url()}`);

  if (present) {
    const text = (await box.innerText()).replace(/\s+/g, " ").trim();
    // Digits, not the formatted string: en-IN grouping is the browser's ICU, not this runner's, and
    // a pin that fails on a locale difference is a pin people learn to skip.
    const shown = await box.locator("b").first().innerText().catch(() => "");
    const digits = String(shown).replace(/[^0-9]/g, "");
    ok("QA-1971: ...carrying the NUMBER, which is the half of Umesh's ruling that was contested",
      digits === String(t.cost_unattributed),
      JSON.stringify({ rendered: shown, digits, payload: t.cost_unattributed }));
    ok("QA-1971: ...and the LABEL beside it, so the number is never read as scoped to the window",
      /not scoped/i.test(text) && await box.isVisible(),
      JSON.stringify({ visible: await box.isVisible(), text: text.slice(0, 120) }));
  }

  // The other arm of the same ruling, on the same screen: a BATCH-selecting filter genuinely does
  // not apply, and must show the reason with NO number - otherwise "disclose it" quietly becomes
  // "disclose it always" and the distinction the ruling turns on is lost from the screen. The
  // filter is this suite's OWN programme, so this arm can never skip for want of a fixture.
  await page.goto(`${BASE}/finance/pnl?program=${prog._id}`, { waitUntil: "domcontentloaded" });
  const na = page.locator('[data-warning="cost-unattributed-na"]');
  const naThere = await na.waitFor({ state: "attached", timeout: 45000 }).then(() => true).catch(() => false);
  ok("QA-1971: under a batch-selecting filter the screen says the figure does not apply, and shows no number",
    naThere && await na.locator("b").count() === 0 && /not applicable/i.test((await na.innerText()).trim()),
    naThere ? JSON.stringify({ bolds: await na.locator("b").count(), text: (await na.innerText()).replace(/\s+/g, " ").slice(0, 100) }) : "box absent");
}

// ================= QA-573's LITERAL ASK, on /reports =================
// "open a <details>, close it, and read what is visible". REQ-367b: the warnings stay OUTSIDE the
// disclosure card and stay visible in BOTH states.
await page.goto(`${BASE}/reports`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => /Where these numbers come from/i.test(document.body.innerText)
  || /No data|nothing to report/i.test(document.body.innerText), undefined, { timeout: 45000 }).catch(() => {});
const card = page.locator("details", { hasText: "Where these numbers come from" }).first();
ok("[REQ-367b] /reports renders the disclosure card this criterion is about", await card.count() > 0);

if (await card.count() > 0) {
  // CYCLE 3 - QA-1280 (S2), and the checker proved it with a GREEN scoreboard on a live violation.
  // It moved the caveat <p>, UNCHANGED, into a SECOND collapsed <details> labelled "Important note",
  // leaving the named card untouched. That is a warning folded behind a click - exactly what
  // REQ-367b forbids ("outside ANY disclosure card and ALWAYS visible") - and all ten assertions
  // still passed, 69/0. Two independent causes, both wrong in the same direction, so neither backed
  // the other up:
  //   1. `caveatInsideCard` asked only about the ONE card matched by "Where these numbers come from".
  //   2. `vis()` was offsetWidth||offsetHeight||getClientRects().length, which CANNOT tell hidden
  //      content inside a closed <details> from visible content - Chromium hides it with
  //      content-visibility, which still yields a layout box. Measured on that build: vis()=TRUE
  //      (offsetWidth 1230) while element.checkVisibility()=FALSE.
  // A criterion held by a check that cannot fail is the QA-1214 disease, and this suite exists to
  // end it. All three fixes are here: a semantic hook instead of a colour, closest("details") instead
  // of one named card, and checkVisibility() instead of a layout-box guess.
  const read = () => page.evaluate(() => {
    const d = [...document.querySelectorAll("details")].find((x) => /Where these numbers come from/i.test(x.innerText));
    // QA-1280: `data-warning` says what this element IS. Keying on `text-amber-800` meant one class
    // rename turned this red with "the caveat is not rendered at all", sending the next reader into
    // rules.ts over a restyle - QA-1243's disease inside the block that guards REQ-367b.
    const caveat = document.querySelector('[data-warning="caveat"]');
    const unrec = document.querySelector('[data-warning="unrecognised-status"]');
    // QA-1280: ANY disclosure card, not just the named one. A second <details> is the third of the
    // three defeats QA-567 already recorded against the old static pin.
    const insideAnyCard = (el) => !!(el && el.closest("details"));
    // QA-1280: checkVisibility() is the API that answers correctly and was one word away.
    const vis = (el) => !!el && (typeof el.checkVisibility === "function"
      ? el.checkVisibility()
      : !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length));
    return {
      open: !!d?.open,
      definitionsVisible: /Mobilised|In training/i.test(d?.innerText || "") && !!d?.open,
      // If the browser lacks checkVisibility the guard silently weakens, so say which one answered.
      visApi: typeof document.body.checkVisibility === "function" ? "checkVisibility" : "layout-box-fallback",
      caveatFound: !!caveat, caveatVisible: vis(caveat), caveatInsideCard: insideAnyCard(caveat),
      unrecFound: !!unrec, unrecInsideCard: insideAnyCard(unrec),
    };
  });

  const closed1 = await read();
  // QA-1280: without this the whole REQ-367b block can quietly fall back to the layout-box guess that
  // just let a folded warning score 69/0. A guard that weakens itself in silence is the thing being fixed.
  ok("[precondition] the browser answers element.checkVisibility() (else the visibility half of REQ-367b is a guess)",
    closed1.visApi === "checkVisibility", JSON.stringify({ visApi: closed1.visApi }));
  ok("[REQ-367b] the card starts CLOSED (it is a disclosure, not a wall of text)", closed1.open === false, JSON.stringify(closed1));
  ok("[REQ-367b] the amber caveat is rendered at all (rules.ts always sets it - if this fails the assertions below are vacuous)", closed1.caveatFound);
  ok("[REQ-367b] with the card CLOSED the caveat is still visible", closed1.caveatVisible, JSON.stringify(closed1));
  ok("[REQ-367b] the caveat is outside EVERY disclosure card on the page, not merely visible by luck", closed1.caveatFound && !closed1.caveatInsideCard, JSON.stringify(closed1));

  await card.locator("summary").first().click();
  await page.waitForFunction(() => [...document.querySelectorAll("details")].some((x) => /Where these numbers come from/i.test(x.innerText) && x.open), undefined, { timeout: 10000 }).catch(() => {});
  const opened = await read();
  ok("[QA-573] the harness can OPEN a <details> and the DOM actually changed state", opened.open === true, JSON.stringify(opened));
  ok("[QA-573] opening it reveals the definitions that were hidden a moment ago", opened.definitionsVisible, JSON.stringify(opened));
  ok("[REQ-367b] with the card OPEN the caveat is STILL visible and still outside every card", opened.caveatVisible && !opened.caveatInsideCard, JSON.stringify(opened));

  await card.locator("summary").first().click();
  await page.waitForFunction(() => [...document.querySelectorAll("details")].some((x) => /Where these numbers come from/i.test(x.innerText) && !x.open), undefined, { timeout: 10000 }).catch(() => {});
  const closed2 = await read();
  ok("[QA-573] the harness can CLOSE it again and the DOM actually changed back", closed2.open === false, JSON.stringify(closed2));
  ok("[REQ-367b] after closing, the caveat is visible in that state too and still outside every card", closed2.caveatVisible && !closed2.caveatInsideCard, JSON.stringify(closed2));
  // Only asserted when the dataset produces it - and SAID so, rather than passing silently.
  if (closed2.unrecFound) {
    ok("[REQ-367b] the 'does not recognise' warning is outside every card as well", !closed2.unrecInsideCard, JSON.stringify(closed2));
  } else {
    console.log("NOTE  [REQ-367b] the QA-552 'does not recognise' line is NOT rendered on this dataset, so its half of the criterion was NOT exercised. It needs sheet data carrying an unknown status; named as an open gap in the manifest, not counted as a pass.");
  }
}

// ---------------------------------------------------------------------------------------------
// QA-1268 (qa-1191 cycle-3 checker). THE IMPORT PREVIEW'S OWN WARNINGS, READ OFF THE SCREEN.
//
// This assertion used to live in scripts/e2e-blindspot.mjs as a SOURCE-TEXT search of
// candidates/page.tsx, and it was blind TWICE IN A ROW. Cycle 2's version matched the fix's own
// COMMENT and passed with the render deleted. Cycle 3 "fixed" that by stripping comments - but only
// LINE-START ones, and page.tsx carries 38 multi-line {/* ... */} blocks. The checker deleted the
// render, left the multi-line comment above it, and the pin still reported PASS 124/0; with a
// one-line comment as control it correctly went RED. The second pin was exactly as blind as the
// first, and its own comment claimed it was not.
//
// The lesson is NOT "strip comments better". A string search over source cannot answer "does this
// render" - it can only approximate it, and every tightening buys one new hole and one new false
// red. QA-1091 -> QA-1127 -> QA-1141 -> QA-1184 -> QA-1214 is that exact ladder, already walked
// once in this repo for a different pin.
//
// So the question moves to the instrument that answers it directly: the DOM. Deleting the render
// fails this. No comment, in any shape, can pass it.
{
  // QA-1701 (checker on qa-446): sidh added alongside interest/edu - same fixture, same round
  // trip, so the new field earns the same "on its own line, not crossed with a sibling" rigor
  // this block already pays for interest/education, at the cost of one extra column, not a
  // second browser flow ("ONE FLOW, CALLED TWICE" below is exactly the discipline this follows).
  const bad = { interest: "maybe later idk", edu: "not-a-level", onlyInterest: "sometime next year", sidh: "not-a-real-sidh-status" };
  const rows = [
    { Name: "TEST-IP " + s + " A", Phone: phone("77"), Interest: "The current batch", Edu: "10th Pass", Sidh: "Registered", AltPhone: "", Junk: "" },
    { Name: "TEST-IP " + s + " B", Phone: phone("77"), Interest: bad.interest, Edu: bad.edu, Sidh: bad.sidh, AltPhone: "", Junk: "" },
    // QA-1366 (checker, cycle 2): row B was the ONLY bad row and it was bad in BOTH columns, so
    // "the interest warning renders" and "it renders only when education's does" were the SAME
    // measurement - QA-1235 returning invisibly. Row C is bad in interest and VALID in education,
    // which is the only shape that can tell the two apart. Sidh stays clean on row C too, so it
    // never rides on interest's warning either.
    { Name: "TEST-IP " + s + " C", Phone: phone("77"), Interest: bad.onlyInterest, Edu: "Graduate", Sidh: "Link Sent", AltPhone: "", Junk: "" },
  ];
  // ONE FLOW, CALLED TWICE - not two copies, and the reason is this file's own history: every
  // guard in this block that went quietly wrong went wrong by drifting away from the thing beside
  // it. Two hand-maintained copies of a thirty-line Playwright flow is that same bet, taken on
  // purpose. The SHEET is the only thing that differs between the two calls, so the sheet is the
  // only thing that is a parameter.
  //
  // tmpdir, NOT the tree. The cycle-3 checker put a temporary path inside the checkout and Turbopack
  // failed the build on it - a self-inflicted error that reads exactly like broken code.
  const previewSheet = async (sheetRows, want, tag) => {
    const xlsx = pjoin(tmpdir(), "erp-import-" + s + "-" + tag + ".xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), "Sheet1");
    wfs(xlsx, XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
    await page.goto(BASE + "/candidates", { waitUntil: "domcontentloaded" });
    await settled();
    await page.getByRole("button", { name: "Import Excel" }).click();
    // ORDER MATTERS, and getting it wrong is what made this pin RED against a perfectly good
    // screen on its first run: candidates/page.tsx:1167 gates the file input on
    // importState.location && importState.program, so waiting for input[type=file] BEFORE
    // choosing those two waits for something that cannot exist yet. The pin reported the product
    // broken when the harness was. Doubt the instrument first - that is this repo's own rule and
    // I broke it inside the very pin written to stop a blind check.
    const dlg = page.locator("div.fixed").filter({ hasText: "Import candidates from Excel" }).last();
    await dlg.waitFor({ timeout: 15000 });
    // Scoped to the DRAWER, not the page: /candidates carries its own "All locations" filter
    // select, so page.locator("select").nth(0) picks THAT one - which would leave the drawer's
    // Location empty, the file input unrendered, and the failure pointing at the wrong thing.
    const drawerSel = dlg.locator("select");
    await drawerSel.nth(0).selectOption({ index: 1 });
    await drawerSel.nth(1).selectOption({ index: 1 });
    await page.waitForSelector('input[type="file"]', { timeout: 15000 });
    await page.locator('input[type="file"]').last().setInputFiles(xlsx);
    await page.waitForFunction(() => /Interest/.test(document.body.innerText), undefined, { timeout: 20000 });
    // BY INDEX, not by "the first empty one". The mapping selects render in the sheet's own column
    // order (page.tsx:1199 maps over importState.columns), so this is deterministic - and it lets
    // the LAST column be set to Ignore on purpose.
    // QA-1340 (checker, cycle 2): a column left at its DEFAULT is an *unknown* column that never
    // enters Object.entries(mapping) at all. Only ACTIVELY selecting Ignore writes the empty key -
    // and the empty key is the entire subject of the QA-1267 guard below. The old fixture left Junk
    // alone and therefore never created the state it was meant to be testing.
    const sels = page.locator('select:has(option[value="batch_interest"])');
    const nsel = await sels.count();
    for (let i = 0; i < Math.min(nsel, want.length); i++) {
      await sels.nth(i).selectOption(want[i]).catch(() => {});
    }
    await page.getByRole("button", { name: /^Preview/ }).click();
    // WAIT ON A NEUTRAL ANCHOR, not on one of the warnings. page.tsx:1342 always renders
    // "<n> valid, <n> skipped" once a preview exists, whatever the warnings say. Waiting on a
    // warning value instead - which is what cycle 2 did - means that a build where the warning
    // stops rendering produces a TIMEOUT rather than the assertion below firing with the screen
    // in its message. Both are red; only one of them tells you what happened.
    await page.waitForFunction(() => /\d+ valid, \d+ skipped/.test(document.body.innerText), undefined, { timeout: 25000 });
    return await page.locator("body").innerText();
  };

  let text = null;
  try {
    text = await previewSheet(rows, ["name", "phone", "batch_interest", "education", "sidh_status", "alt_phone", ""], "a");
  } catch (e) {
    // NOT a skip. A flow that never reached the preview verified nothing, and says so in red.
    ok("[QA-1268] the import preview was reachable in a browser", false, String((e && e.message) || e).slice(0, 200));
  }

  if (text) {
    // THE CONTROL, and it is what makes the next assertion mean anything. Cycle 1's real defect was
    // that education rendered and batch interest did not - so "the interest value appears" alone
    // would pass on a screen that renders everything, and prove nothing about the fix.
    // QA-1341 (checker, cycle 1). THE THREE ASSERTIONS BELOW USED TO BE INDEPENDENT WHOLE-BODY
    // SUBSTRING TESTS, and the checker showed what that costs: swap the two warning payloads - an
    // ordinary wrong-variable bug - and all four still passed 74/0 while the screen read
    //     "Education values not recognised: maybe later idk"
    //     "Batch interest not recognised: not-a-level"
    // The assertion whose own sentence promises the operator is told WHICH column is wrong was
    // green while the operator was being told the wrong column. Presence on a page is not the
    // claim; PAIRING is. So each value is now asserted on the SAME LINE as its own heading, and
    // the education mirror is asserted too - one line cannot satisfy both.
    const lineWith = (re) => (text.split(String.fromCharCode(10)).find((l) => re.test(l)) || "");
    const iLine = lineWith(/Batch interest not recognised/i);
    const eLine = lineWith(/Education values not recognised/i);
    ok("[QA-1268 control] the preview names an unreadable EDUCATION value ON ITS OWN LINE - proof the drawer renders warnings at all",
      eLine.includes(bad.edu), eLine || "(no education line rendered)");
    ok("[QA-1268] ...and the BATCH INTEREST heading carries the batch-interest value, not education's - read off the DOM, so no comment can fake it",
      iLine.includes(bad.interest) && !iLine.includes(bad.edu), iLine || "(no batch-interest line rendered)");
    ok("[QA-1341] ...and the two are NOT crossed - the education line must not carry the interest value either",
      !eLine.includes(bad.interest), JSON.stringify({ interestLine: iLine.slice(0, 90), eduLine: eLine.slice(0, 90) }));
    // QA-1366: row C is bad in interest and VALID in education. If the interest warning were
    // silently riding on the education one, this value would be missing while row B's still showed.
    ok("[QA-1366] the interest warning stands on its own - a row bad ONLY in interest is named, so this is not education's render wearing another heading",
      iLine.includes(bad.onlyInterest), iLine || "(no batch-interest line rendered)");
    // QA-1340 (same verdict): the guard below was green by ABSENCE - the old fixture rendered no
    // "mapped to" line at all, so "no warning names nothing" was true the way it is true of an
    // empty page. A guard that passes because its subject is missing measures nothing (QA-212).
    // The fixture now maps AltPhone to a REAL destination and leaves it EMPTY, so the lane must
    // speak; and it leaves Junk on Ignore and empty, which is the exact state QA-1267 was about.
    const mapped = text.split(String.fromCharCode(10)).filter((l) => /mapped to/.test(l));
    ok("[QA-1340] the blank-column lane actually SPEAKS on this fixture - otherwise the guard below is green by absence, not by behaviour",
      mapped.some((l) => /mapped to alt_phone/.test(l)), JSON.stringify(mapped.slice(0, 3)));
    // No regex here on purpose. The first version of this line was written through three layers of
    // shell quoting and arrived as /mapped tos*.(s|$)/ - every backslash eaten, so it matched
    // "mapped tos" and nothing it was meant to catch. A guard whose PATTERN is silently corrupt is
    // the same class as a guard that cannot fail, and it is the third escaping casualty in this
    // file today. Plain string arithmetic cannot be mangled that way.
    // QA-1340, cycle 3. My cycle-2 replacement COULD NOT FAIL AT ALL: columnNamed() sliced to the
    // end of the line, and the render always continues past the period ("mapped to alt_phone. Those
    // rows are imported without it..."), so it never returned "". The checker reverted the product
    // guard and this still read 75/0 on a screen literally showing "the column mapped to .".
    //
    // AND THE DIAGNOSIS THAT CAUSED IT WAS WRONG. I deleted a working regex believing three layers
    // of shell quoting had eaten it. They had eaten my EXPERIMENTS, never the regex on disk. I
    // replaced something that worked with something that could not, on a misreading.
    //
    // The template is `...the column mapped to {field}.` - so an empty field renders the literal
    // "mapped to ." and a real one renders "mapped to alt_phone.", which does not contain it. One
    // substring, line-anchored by construction, nothing to escape.
    ok("[QA-1267] ...and no blank-column warning names NOTHING - 'the column mapped to .' is a report lane lying about a column",
      !mapped.some((l) => l.indexOf("mapped to .") >= 0), JSON.stringify(mapped.slice(0, 3)) || "(no blank-column warning at all)");

    // QA-1701 (checker on qa-446): unhandled_fields + sidh_status_unmatched were computed by the
    // route since -154 (QA-426/REQ-379) and rendered nowhere - the same silent-drop shape QA-1268
    // above already caught once for batch_interest_unmatched. QA-446 added the render; this is its
    // first DOM-level coverage, same rigor as the education/interest pair above: on its own line,
    // not crossed with a sibling.
    const sLine = lineWith(/SIDH status values not recognised/i);
    ok("[QA-1701] the preview names an unrecognised SIDH STATUS value ON ITS OWN LINE - the render QA-446 added is not a comment or a dead branch",
      sLine.includes(bad.sidh), sLine || "(no SIDH status line rendered)");
    ok("[QA-1701] ...and it is NOT crossed with education or batch-interest's values - a coupling bug would put the wrong warning's value on this line",
      !sLine.includes(bad.edu) && !sLine.includes(bad.interest), sLine || "(no SIDH status line rendered)");
    ok("[QA-1701] ...and the education/batch-interest lines do not carry the SIDH value either - the crossing check runs both directions",
      !eLine.includes(bad.sidh) && !iLine.includes(bad.sidh), JSON.stringify({ eLine: eLine.slice(0, 90), iLine: iLine.slice(0, 90) }));
    // unhandled_fields has NO regression pin here, on purpose, not by oversight: the import
    // drawer's own mapping <select> only ever offers CANDIDATE_IMPORT_FIELDS options
    // (page.tsx:876), and every one of those is handled by some branch in
    // api/candidates/import/route.ts (TEXT_IMPORT_FIELDS / the explicit per-field ifs) - verified
    // directly, field by field, while building qa-446 and independently re-verified by two
    // separate checkers since. There is no sheet a real user can build, mapped through this real
    // dropdown, that reaches unhandledFields.push(field) at all - it is a defensive check for a
    // FUTURE catalog addition with no handler wired up yet. A DOM pin needs a live path to drive;
    // this one does not exist today. scripts/e2e-blindspot.mjs pins the JSON key directly (a
    // genuine, narrower substitute); qa/QA-ISSUES.jsonl QA-1701 and this comment are where that
    // gap is recorded, not silently skipped.
  }

  // ---------------------------------------------------------------------------------------------
  // QA-1366, CYCLE 3, AND THE THIRD ROW ABOVE DOES NOT CLOSE IT. Writing this down because I
  // believed it did.
  //
  // The checker's arm was one line in page.tsx:1386 - an ordinary wrong-condition bug that makes
  // the batch-interest block render only when the EDUCATION one also has something to say:
  //     {importState.preview?.education_unmatched?.length > 0 && importState.preview?.batch_interest_unmatched?.length > 0 && (
  // That build reads 75/0. On it, a sheet with an unreadable batch interest and a clean education
  // column renders no batch-interest warning at all - which is QA-1235 verbatim, the live defect
  // this entire guard exists for.
  //
  // Cycle 3's first answer was row C: bad in interest, VALID in education. That makes the two
  // COUNTS independent, and it is why row C stays. It does NOT make the two RENDERS independent -
  // row B is still bad in education, so `education_unmatched` is still non-empty on that preview,
  // the coupled condition is still satisfied, and the arm stays green. One sheet cannot answer
  // this, because the question is about what happens when education has NOTHING to say.
  //
  // So: a SECOND preview whose education column is entirely clean. On it, `education_unmatched`
  // is empty and the batch-interest warning has nothing to ride on. If it renders, it is its own.
  const cleanEduRows = [
    { Name: "TEST-IP " + s + " D", Phone: phone("77"), Interest: "The current batch", Edu: "10th Pass" },
    { Name: "TEST-IP " + s + " E", Phone: phone("77"), Interest: bad.onlyInterest, Edu: "Graduate" },
  ];
  let text2 = null;
  try {
    text2 = await previewSheet(cleanEduRows, ["name", "phone", "batch_interest", "education"], "b");
  } catch (e) {
    ok("[QA-1366] the second preview - clean education, bad interest - was reachable in a browser",
      false, String((e && e.message) || e).slice(0, 200));
  }

  if (text2) {
    const lineWith2 = (re) => (text2.split(String.fromCharCode(10)).find((l) => re.test(l)) || "");
    const iLine2 = lineWith2(/Batch interest not recognised/i);
    const eLine2 = lineWith2(/Education values not recognised/i);
    // THE CONTROL, and it runs FIRST because the assertion after it is worthless without it. If
    // this sheet's education column were not actually clean, the next line would be measuring the
    // same coupled state as sheet A all over again and would pass for the old reason.
    ok("[QA-1366 control] this second sheet's education column really is clean - NO education warning on it",
      eLine2 === "", eLine2 || "(no education line - correct)");
    // AND THE ARM. Green on the honest build; RED on the one-line coupling bug, because there
    // `education_unmatched` is empty and the interest block never renders.
    ok("[QA-1366] ...and the batch-interest warning still renders with NOTHING beside it - it is not the education block wearing another heading",
      iLine2.includes(bad.onlyInterest), iLine2 || "(no batch-interest line rendered - the warning is riding on education's)");
  }
}

// ---------------------------------------------------------------------------------------------
// QA-1363 (checker on qa-1290). THE SERVER CLOSED THREE DOORS AND LEFT THEIR BUTTONS ON THE SCREEN.
//
// -253 gated the enrolment doors on `candidates.assign`. Driven as a Trainer in a real browser, the
// batch page still rendered "Bulk (all N pending)" with four enabled buttons and 18 enabled Drop
// buttons - and pressing one printed the permission refusal back at the user. Before -253 those
// presses WORKED, so the fix turned a working control into a dead one. That is the -230 fault this
// project has already shipped once.
//
// TWO ARMS, AND THE ADMIN ARM IS WHY THIS MEANS ANYTHING. The checker's own first UI run scored a
// PASS because the bulk bar was absent - every member happened to be Completed and the bar sits
// behind `pending.length > 0`. That is an absence-based green, true the way it is true of a blank
// page. So this asserts the ADMIN does see the controls on the SAME batch in the SAME run.
{
  const asRole = async (email, pw) => {
    const c = await browser.newContext({ viewport: { width: 1536, height: 900 } });
    const pg = await c.newPage();
    await pg.goto(BASE, { waitUntil: "domcontentloaded" });
    await pg.waitForTimeout(800);
    const box = pg.locator('input[type="email"], input[name="email"]').first();
    if (await box.count()) {
      await box.fill(email);
      await pg.locator('input[type="password"]').first().fill(pw);
      await pg.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
      await pg.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
    }
    return { c, pg, ok: !/login/i.test(pg.url()) };
  };
  // THE CONTROLS ARE BEHIND TABS, and the page opens on Overview. The first two runs of this pin
  // read the Overview tab and reported that even an Admin saw no enrolment controls - measuring the
  // wrong screen and calling it a permission result. `page.tsx:141-143` mounts Roster under
  // "Candidates" and Enrollment under "Enrollment"; neither exists in the DOM until its tab is
  // selected. So this opens each tab and reads it, and says which tab each number came from.
  const openTab = async (pg, name) => {
    const tab = pg.getByRole("button", { name }).first();
    if (await tab.count()) { await tab.click().catch(() => {}); await pg.waitForTimeout(1200); }
  };
  const readBatch = async (pg, id) => {
    await pg.goto(BASE + "/batches/" + id, { waitUntil: "domcontentloaded" });
    await pg.waitForFunction(() => /Overview|Enrollment|Candidates/i.test(document.body.innerText), undefined, { timeout: 30000 }).catch(() => {});
    await pg.waitForTimeout(800);
    await openTab(pg, /^Enrollment$/);
    const et = await pg.locator("body").innerText();
    const bulk = et.indexOf("Bulk (") >= 0;
    const complete = await pg.getByRole("button", { name: /Complete enrollment/ }).count();
    await openTab(pg, /^Candidates$/);
    await pg.waitForTimeout(600);
    const drops = await pg.getByRole("button", { name: /^Drop$/ }).count();
    return { bulk, complete, drops };
  };

  const tr = await asRole("trainer.jpr03@vidysea.com", "CiOnly@123");
  if (!tr.ok) {
    ok("[QA-1363] the Trainer sample login works - without it this arm verifies nothing", false, tr.pg.url());
  } else {
    const list = await tr.pg.evaluate(async (b) => {
      const r = await fetch(b + "/api/batches?limit=50", { credentials: "include" });
      const j = await r.json().catch(() => ({}));
      return (j.items || []).map((x) => ({ id: x._id, code: x.code, status: x.status }));
    }, BASE);
    const target = list.find((b) => ["Active", "Ready", "Planning"].includes(b.status)) || list[0];
    if (!target) {
      ok("[QA-1363] the Trainer can reach at least one batch page - the fixture must get there", false, JSON.stringify(list).slice(0, 200));
    } else {
      // THE FIXTURE MUST CREATE WHAT IT MEASURES. First run of this pin: the control FAILED because
      // the Admin saw nothing either - JPR03-MATH-FND-01 had no pending member, so the bulk bar
      // (gated on `pending.length > 0`) and the Drop cells were absent for everyone. The control
      // did its job and refused to let the Trainer arm score a green on an empty screen. Picking
      // "some batch the Trainer can see" was never enough; the batch has to HAVE a pending member.
      const seeded = await (async () => {
        try {
          const b = (await req(admin, "GET", `/api/batches/${target.id}`)).data.item;
          const cand = (await req(admin, "POST", "/api/candidates", {
            name: `TEST-Perm ${s}`, phone: phone("76"), location: b.location?._id ?? b.location,
            program: b.program?._id ?? b.program,
          }, 201)).data.item;
          await req(admin, "POST", `/api/batches/${target.id}/members`, { candidate: cand._id }, 201);
          return true;
        } catch { return false; }
      })();
      ok("[QA-1363 fixture] a PENDING member exists on the batch under test - the controls are gated on pending.length > 0, so without one this whole arm is vacuous",
        seeded, `batch=${target.code}`);

      const t = await readBatch(tr.pg, target.id);
      const ad = await asRole("admin@vidysea.com", ADMIN_PASSWORD);
      const a = ad.ok ? await readBatch(ad.pg, target.id) : null;
      ok("[QA-1363 control] an ADMIN sees the enrolment controls on this same batch - otherwise the Trainer arm below is green by ABSENCE, not by permission",
        !!a && (a.bulk || a.drops > 0), JSON.stringify({ admin: a, batch: target.code }));
      if (a && (a.bulk || a.drops > 0)) {
        ok("[QA-1363] ...and the TRAINER is offered no bulk enrolment bar the server would refuse",
          !t.bulk && t.complete === 0, JSON.stringify({ trainer: t, batch: target.code }));
        ok("[QA-1363] ...and no Drop button either - a control that refuses on press is the -230 fault",
          t.drops === 0, JSON.stringify({ trainerDrops: t.drops, adminDrops: a.drops }));
      }
      await ad.c.close().catch(() => {});
    }
  }
  await tr.c.close().catch(() => {});
}

// ---------------------------------------------------------------------------------------------
// QA-2816 - the regression pin QA-2813 never got. Cycle 2.
//
// QA-2813: on a departed member's card the four enrolment step buttons said "You do not have the
// right to change enrolment on this batch." That sentence was FALSE for anyone holding
// candidates.assign - the buttons were disabled because the MEMBER had left, not because the
// reader lacked anything. Fixed in qa-2795 cycle 2 by threading `left` into EnrolStepToggle
// (page.tsx:1773). It shipped in -318 with no assertion anywhere in the tracked tree: the pin that
// caught it lived in a checker's isolated copy and died with the teardown.
//
// CYCLE 1 OF THIS PIN CLAIMED "THE PERSONA IS THE WHOLE TEST" AND THAT WAS WRONG (QA-2822, filed
// by the cycle-1 checker, which ran this pin's own logic as a rights-less Trainer and got the same
// four titles). The departed-member message is persona-INVARIANT by construction, and the
// construction is two lines in the caller:
//     page.tsx:1843   const left = hasLeft(m);
//     page.tsx:1844   const editable = canEdit && !left;      <- collapses once `left` is true
//     page.tsx:1876   <EnrolStepToggle canEdit={editable} left={left} />
// So on a departed member the `canEdit` PROP is false whatever the reader holds, and the title
// ternary then branches on `left` - making "you do not have the right" structurally unreachable
// there, for everyone. Cycle 1's control arm was real, but it exercised the LIVE-member path,
// which is persona-sensitive; that result never transferred to the departed-member assertions the
// pin actually names.
//
// So cycle 2 stops asserting a persona property on the departed path and instead ASSERTS THE
// INVARIANT ITSELF: a rights-less Trainer must read the same four titles as an Admin. A property
// that was accidental and undocumented becomes one a mutation would break. The persona-sensitive
// claim moves to where it is true - the LIVE member - and is stated as what it is.
//
// The batch is picked from the TRAINER'S OWN visible list, not the Admin's. The cycle-1 checker's
// first attempt used the Admin's list, got a false negative, and traced it to Rule 38 batch
// scoping rather than permissions - the same trap the QA-1363 block above documents.
//
// Own try/catch: an unguarded await here reaches the file-level onFatal and kills every later
// block (the QA-2509 pattern).
{
  try {
    const asRole2816 = async (email, pw) => {
      const c = await browser.newContext({ viewport: { width: 1536, height: 900 } });
      const pg = await c.newPage();
      await pg.goto(BASE, { waitUntil: "domcontentloaded" });
      await pg.waitForTimeout(800);
      const box = pg.locator('input[type="email"], input[name="email"]').first();
      if (await box.count()) {
        await box.fill(email);
        await pg.locator('input[type="password"]').first().fill(pw);
        await pg.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
        await pg.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
      }
      return { c, pg, ok: !/login/i.test(pg.url()) };
    };
    const openTab2816 = async (pg, name) => {
      const tab = pg.getByRole("button", { name }).first();
      if (await tab.count()) { await tab.click().catch(() => {}); await pg.waitForTimeout(1200); }
    };
    // Sorted by descendant count so the SMALLEST element that holds both the name and the buttons
    // wins. Cycle 1 took the LAST match, which is the innermost one - the name's own span, holding
    // no buttons - and reported found:true, buttons:[]. A ticked step also renders "✓ " + label
    // (page.tsx:1776), so the label match strips that prefix rather than dropping every done step.
    const readSteps2816 = async (pg, memberName) => pg.evaluate((nm) => {
      const LABELS = ["Registration", "e-KYC", "Enrollment", "Batch Accept"];
      const isStep = (b) => {
        const t = (b.textContent || "").replace(/^\s*✓\s*/, "").trim();
        return LABELS.some((l) => t === l || t.startsWith(l));
      };
      const named = Array.from(document.querySelectorAll("*"))
        .filter((el) => (el.textContent || "").includes(nm))
        .sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
      if (!named.length) return { found: false, buttons: [], cards: 0 };
      for (const card of named) {
        const buttons = Array.from(card.querySelectorAll("button")).filter(isStep);
        if (buttons.length) {
          return {
            found: true, cards: named.length,
            buttons: buttons.map((b) => ({
              label: (b.textContent || "").trim().slice(0, 24),
              disabled: b.disabled === true || b.getAttribute("aria-disabled") === "true",
              title: b.getAttribute("title") || "",
            })),
          };
        }
      }
      return { found: true, buttons: [], cards: named.length };
    }, memberName);

    // SPLIT IN TWO ON PURPOSE. Cycle 2's first run read the LIVE member AFTER clicking the
    // Dropped pill, and the pill filter is sticky - so the admin arm saw zero buttons and the
    // persona comparison came back {"admin":[]}. The live read has to happen on the default
    // filter, BEFORE the departed one. The arm caught it rather than passing on an empty list.
    const openEnrolTab2816 = async (pg, batchId) => {
      await pg.goto(BASE + "/batches/" + batchId, { waitUntil: "domcontentloaded" });
      await pg.waitForFunction(() => /Overview|Enrollment|Candidates/i.test(document.body.innerText),
        undefined, { timeout: 30000 }).catch(() => {});
      await pg.waitForTimeout(800);
      await openTab2816(pg, /^Enrollment$/);
    };
    const clickDroppedPill2816 = async (pg) => {
      const pill = pg.getByRole("button", { name: /^Dropped/ }).first();
      const seen = (await pill.count()) > 0;
      if (seen) { await pill.click().catch(() => {}); await pg.waitForTimeout(900); }
      return seen;
    };

    const tr2816 = await asRole2816("trainer.jpr03@vidysea.com", "CiOnly@123");
    if (!tr2816.ok) {
      ok("[QA-2816] the Trainer sample login works - both persona arms below depend on it", false, tr2816.pg.url());
    } else {
      // Rule 38 scoping, not permissions, decides which batches a Trainer can open at all - so the
      // fixture goes on a batch the TRAINER can see, chosen from the trainer's own list.
      const seen2816 = await tr2816.pg.evaluate(async (b) => {
        const r = await fetch(b + "/api/batches?limit=50", { credentials: "include" });
        const j = await r.json().catch(() => ({}));
        return (j.items || []).map((x) => ({ id: x._id, code: x.code, status: x.status }));
      }, BASE);
      const t2816 = seen2816.find((b) => ["Active", "Ready", "Planning"].includes(b.status)) || seen2816[0];
      ok("[QA-2816 fixture] the Trainer can reach at least one batch - picking from the ADMIN's list instead produced a false negative in cycle 1 that was really Rule 38 scoping",
        !!t2816, JSON.stringify(seen2816).slice(0, 200));

      if (t2816) {
        const full2816 = (await req(admin, "GET", `/api/batches/${t2816.id}`)).data.item;
        const mk2816 = async (tag) => {
          const c = (await req(admin, "POST", "/api/candidates", {
            name: `TEST-2816 ${tag} ${s}`, phone: phone("77"),
            location: full2816.location?._id ?? full2816.location,
            program: full2816.program?._id ?? full2816.program,
          }, 201)).data.item;
          return (await req(admin, "POST", `/api/batches/${t2816.id}/members`, { candidate: c._id }, 201)).data.item;
        };

        // ORDER MATTERS. The Dropped pill tests `hasLeft(m) && enrollment_status === "Failed"`
        // (page.tsx:1998), so mark Failed FIRST, then drop. Reversed, the card never renders and a
        // missing button reads as a passing absence.
        const gone2816 = await mk2816("gone");
        await req(admin, "PATCH", `/api/members/${gone2816._id}`, { failed: true, issue: "Portal error" }, 200);
        // IST-midnight fixture bug (QA-1065 class, found running the -321 wall at 01:54 IST): the
        // member's joined_on defaults to server "now" = the IST calendar day, but `new Date()
        // .toISOString().slice(0,10)` is the UTC date, which between 00:00 and 05:30 IST is
        // YESTERDAY. Rule 25 then correctly refused left_on < joined_on (a real product guard, not
        // a bug), and this fixture flaked only in that window. Compute the IST calendar date the
        // same way istToday()/rules.ts:379 does, so the drop is deterministic at any clock time.
        const istTodayStr2816 = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
        await req(admin, "POST", `/api/members/${gone2816._id}/drop`,
          { left_on: istTodayStr2816, drop_reason: "Other" }, 200);
        await mk2816("stay");

        const ad2816 = await asRole2816("admin@vidysea.com", ADMIN_PASSWORD);
        if (!ad2816.ok) {
          ok("[QA-2816] the Admin login works - without it every arm below is vacuous", false, ad2816.pg.url());
        } else {
          const trPage = tr2816.pg;

          // LIVE MEMBER FIRST, on the default filter. This is the only arm here that distinguishes
          // personas: on a member who has NOT left, `editable` still carries the reader's right
          // (page.tsx:1844), so an Admin's buttons are live and a Trainer's are not. Cycle 1 ran
          // this same check and then credited its result to the DEPARTED assertions, which is the
          // overclaim QA-2822 records.
          await openEnrolTab2816(ad2816.pg, t2816.id);
          const liveAdmin = await readSteps2816(ad2816.pg, `TEST-2816 stay ${s}`);
          await openEnrolTab2816(trPage, t2816.id);
          const liveTrainer = await readSteps2816(trPage, `TEST-2816 stay ${s}`);
          const adminLive = liveAdmin.buttons.length > 0 && liveAdmin.buttons.some((b) => !b.disabled);
          const trainerBlocked = liveTrainer.buttons.length > 0 && liveTrainer.buttons.every((b) => b.disabled);
          ok("[QA-2816] on a member who has NOT left, the reader's right still decides: an Admin's step buttons are live and a Trainer's are not - the only persona-sensitive arm in this block, and both sides must actually render buttons for it to mean anything",
            adminLive && trainerBlocked,
            JSON.stringify({ admin: liveAdmin.buttons.map((b) => b.disabled), trainer: liveTrainer.buttons.map((b) => b.disabled) }).slice(0, 300));

          // THEN the departed member, behind the Dropped pill. The pill filter is sticky, so this
          // has to come after the live read, not before it.
          const pillAdmin = await clickDroppedPill2816(ad2816.pg);
          ok("[QA-2816 fixture] the Dropped pill exists and the departed-Failed member is reachable behind it (QA-2795's surface)",
            pillAdmin, `pill=${pillAdmin}`);

          const departedAdmin = await readSteps2816(ad2816.pg, `TEST-2816 gone ${s}`);
          const haveButtons = departedAdmin.found && departedAdmin.buttons.length > 0;
          ok("[QA-2816 fixture] the departed member's four step buttons render - a missing button must not read as a passing absence",
            haveButtons, JSON.stringify(departedAdmin).slice(0, 300));

          if (haveButtons) {
            // QA-2824, filed by the cycle-2 checker AGAINST this block and it was right. The two
            // arms below read `!b.disabled || <title>`, so an ENABLED button passes them trivially
            // whatever its title says. That left the suite's only real defence against an Admin
            // being offered edit controls on a departed member BORROWED from the invariant arm
            // further down - an arm that exists for a different purpose and could be weakened
            // later, taking the borrowed coverage with it and nobody noticing.
            //
            // So the property gets its own assertion, standing on its own: a departed member's
            // step buttons are DISABLED, full stop. This is the arm that goes red on its own when
            // EnrolCard stops collapsing `editable` (page.tsx:1844), instead of that defect being
            // caught only as a side effect of a persona comparison.
            ok("[QA-2816/QA-2824] a departed member's four step buttons are DISABLED - asserted on its own rather than borrowed from the persona arm, because `!b.disabled || title` lets an enabled button pass trivially",
              departedAdmin.buttons.every((b) => b.disabled),
              JSON.stringify(departedAdmin.buttons.map((b) => ({ l: b.label, d: b.disabled }))).slice(0, 300));

            // THE PIN. Mutation-killing: collapsing the `left` ternary turns this and the next red.
            ok("[QA-2816] a departed member's disabled step buttons say the MEMBER has left - the sentence QA-2813 got wrong",
              departedAdmin.buttons.every((b) => !b.disabled || /has left the batch/i.test(b.title)),
              JSON.stringify(departedAdmin.buttons).slice(0, 300));

            // THE NEGATIVE. Without it, deleting the `left` branch outright would still pass the
            // arm above for any button that happened to be enabled - a fix and a removal would
            // score identically.
            ok("[QA-2816] ...and none of them blames the reader's permissions - the false sentence QA-2813 filed must not come back",
              !departedAdmin.buttons.some((b) => /do not have the right/i.test(b.title)),
              JSON.stringify(departedAdmin.buttons.map((b) => b.title)).slice(0, 300));

            // QA-2822: the invariant itself, asserted rather than assumed. A rights-less Trainer
            // must read the SAME four titles. This is what cycle 1 believed it was testing and was
            // not; stating it explicitly means a future change that puts a permission-shaped
            // message back on the departed path fails HERE, for the persona it would mislead.
            const pillTrainer = await clickDroppedPill2816(trPage);
            const departedTrainer = await readSteps2816(trPage, `TEST-2816 gone ${s}`);
            const same = pillTrainer && departedTrainer.buttons.length > 0 &&
              JSON.stringify(departedTrainer.buttons.map((b) => b.title)) ===
              JSON.stringify(departedAdmin.buttons.map((b) => b.title));
            ok("[QA-2816] a Trainer holding no candidates.assign reads the SAME departure message as an Admin - the departed-member text is persona-invariant by construction (page.tsx:1844 collapses editable once left is true), and that invariant is now asserted instead of assumed (QA-2822)",
              same,
              JSON.stringify({ admin: departedAdmin.buttons.map((b) => b.title), trainer: departedTrainer.buttons.map((b) => b.title) }).slice(0, 320));
          }
          await ad2816.c.close().catch(() => {});
        }
      }
      await tr2816.c.close().catch(() => {});
    }
  } catch (e) {
    ok("[QA-2816] the departed-member tooltip pin ran at all - a crash here is a failure, never a skip",
      false, String((e && e.message) || e).slice(0, 300));
  }
}


console.log(`\n--- rendered-state summary (${results.length} URLs) ---`);
for (const r of results) {
  console.log(`  ${(decodeURIComponent(r.qs.split("=")[1] || "(none)")).padEnd(24)} | ${r.kind.padEnd(11)} | ${r.bucket.padEnd(9)} | tab ${r.activeTab.padEnd(26)} | pill ${(r.activePills[0] || "-").padEnd(22)} | announced ${String(r.announced).padStart(4)} | rows ${String(r.rows).padStart(4)}`);
}

// ---------------------------------------------------------------------------------------------
// QA-1584 (checker, qa-1575 cycle 2) — THE CARD NOTHING COULD CATCH.
// qa-1575 put the trainer's own documents on Home, and the cycle-2 checker had to open a browser by
// hand to know it rendered. Nothing in this wall would have noticed if it stopped rendering
// tomorrow: the API pins (a)-(j) all pass against a screen that draws nothing at all. That is the
// same shape as QA-1145, the defect this whole suite exists because of — a count announced, no rows
// drawn, found by a person and never by the wall.
//
// So this asserts what the TRAINER sees, signed in as a trainer, using only what the product tells
// them: nothing is pasted in from the fixture beyond creating it.
{
  const ts = stamp("TD");
  const tEmail = `qa1584.${ts}@vidysea.com`;
  const tr = (await req(admin, "POST", "/api/trainers", {
    name: "QA1584 Trainer " + ts, phone: phone("76"), email: tEmail,
    skills: ["RCSkill" + s], day_rate: 500,
  }, 201)).data?.item;
  const TPW = "CiOnly@123";
  const made = tr?._id ? await req(admin, "POST", `/api/trainers/${tr._id}/create-login`, { password: TPW }) : { status: 0 };
  ok("QA-1584 [precondition] a trainer with a linked login exists to render the card for",
    !!tr?._id && (made.status === 200 || made.status === 201),
    JSON.stringify({ tr: !!tr?._id, login: made.status }));

  if (tr?._id && (made.status === 200 || made.status === 201)) {
    await req(admin, "POST", `/api/trainers/${tr._id}/documents`, {
      doc_type: "Teaching Experience", file_url: `/erp/api/files/qa1584-${ts}.pdf`, original_name: `experience-${ts}.pdf`,
    });

    const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const tpage = await tctx.newPage();
    await tpage.goto(BASE, { waitUntil: "domcontentloaded" });
    await tpage.waitForTimeout(1200);
    const box = tpage.locator('input[type="email"], input[name="email"], input[id="email"]').first();
    if (await box.count()) {
      await box.fill(tEmail);
      await tpage.locator('input[type="password"]').first().fill(TPW);
      await tpage.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
      await tpage.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
    }
    ok("QA-1584 [precondition] the trainer's own browser session is signed in",
      !/login/i.test(tpage.url()), tpage.url());

    const drew = await tpage.waitForFunction(
      () => /My documents/i.test(document.body.innerText) && /Teaching Experience/i.test(document.body.innerText),
      undefined, { timeout: 45000 }).then(() => true).catch(() => false);
    ok("QA-1584 (a): a trainer's Home actually RENDERS the My documents card with its doc types",
      drew, drew ? "" : `body did not settle; url=${tpage.url()}`);

    const body = await tpage.innerText("body").catch(() => "");
    ok("QA-1584 (b): ...and the document filed through the API is VISIBLE on it, not an empty card",
      new RegExp(`experience-${ts}`, "i").test(body), body.slice(0, 260));
    // QA-1595 (checker, cycle 1 FAIL): both of these used to read `innerText`, and the checker
    // defeated them on purpose - it built the card with an ICON-ONLY delete (aria-label + title + a
    // glyph) and a leaked other-trainer name in the same build, and the wall went 91 / 0. innerText
    // carries no aria-label, so (c) was blind to every delete control that is not literally the word
    // "Delete"; and (d)'s regex named two e2e-roles.mjs fixtures, so it tested "not these two", not
    // "no other trainer" - and would go vacuous the day that OTHER suite renames them.
    // Both now interrogate the DOM for the thing itself.
    // Two bugs of my own in the first version of this pin, both the very class it exists to catch:
    //   1. the glyph class used a plain 4-hex-digit escape, so it read as U+2715, U+2716, U+1F5D
    //      and the DIGIT 1 - and every Tailwind class carrying a 1 (gap-1.5) matched. The pin went
    //      red on the Help button. It needs the braced form with the u flag.
    //   2. Falling back to document.body when the card was not found turned a MISSING CARD into a
    //      scan of the whole page, nav included. An absent card is a failure, not a wider search.
    // QA-1608 (checker, qa-1581 cycle 3 FAIL): the cycle-2 widening above fixed the SELECTOR
    // half and left the AFFORDANCE half denylisted, so four injected delete controls rendered on a
    // trainer's card while the suite reported 93 passed, 0 failed. Two of them were plain <button>
    // elements the selector DID match: one labelled through aria-labelledby (never resolved) and one
    // whose icon was a CSS background-image (no text at all). Both extracted to the empty string,
    // and the old line FILTERED EMPTY OUT - so an unlabelled control was invisible by construction.
    // The other two were a <span onClick> and a <div role=link onClick>: [onclick] cannot match them
    // because React attaches synthetic handlers and emits no onclick ATTRIBUTE, making that selector
    // term inert in this codebase.
    //
    // A denylist of delete-ish WORDS can only ever catch the spellings someone thought of. This card
    // has a CLOSED control vocabulary - read straight off MyDocuments in src/app/(app)/page.tsx and
    // Section/Notice in src/components/ui.tsx - so the pin is inverted to an ALLOWLIST: enumerate
    // every control the card actually carries and require each one to be a known-safe shape. An
    // unknown control fails whether or not it says "delete", and a control with NO discernible
    // affordance is the loudest failure of all rather than a filtered-out blank.
    const audit = await tpage.evaluate((knownFile) => {
      const card = [...document.querySelectorAll("section,div")]
        .filter((n) => /My documents/i.test(n.textContent || "") && n.querySelector("input[type=file]"))
        .pop();
      if (!card) return { noCard: true, unknown: [], seen: 0 };

      // Only ACTIVATION handlers count. Notice's wrapper carries onMouseEnter/onMouseLeave for its
      // auto-hide pause and is not a control; counting those would red the pin on an error banner.
      const ACTIVATION = ["onClick", "onMouseDown", "onMouseUp", "onPointerDown", "onKeyDown", "onKeyPress", "onDoubleClick", "onTouchStart"];
      const handlers = (el) => {
        const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
        const props = k ? (el[k] || {}) : {};
        return ACTIVATION.filter((h) => typeof props[h] === "function");
      };
      const affordance = (el) => {
        const byId = (ids) => (ids || "").split(/\s+/).filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent || "").join(" ");
        const pseudo = ["::before", "::after"]
          .map((q) => { try { return getComputedStyle(el, q).content || ""; } catch { return ""; } })
          .filter((c) => c && c !== "none" && c !== "normal").join(" ");
        const svgTitle = [...el.querySelectorAll("title,desc")].map((n) => n.textContent || "").join(" ");
        return [el.getAttribute("aria-label"), byId(el.getAttribute("aria-labelledby")),
                el.getAttribute("title"), el.getAttribute("name"), el.textContent, svgTitle, pseudo]
          .filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      };

      // The closed vocabulary. Each rule is (element, affordance) -> is this exactly a control the
      // card is SUPPOSED to have? Shape is checked as well as text, so <a href="/x">Delete</a> is
      // not admitted by the link rule.
      const ALLOWED = [
        // the eight file pickers: a <label> wrapping the hidden input, reading Upload / Replace /
        // the busy ellipsis / an upload percentage
        (el, t) => el.tagName === "LABEL" && !!el.querySelector('input[type="file"]')
          && (/^(upload|replace|\u2026|\.\.\.)$/i.test(t) || /^\d{1,3}%$/.test(t) || /^.{1,40} \u2014 \d{1,3}%$/.test(t)),
        (el) => el.tagName === "INPUT" && el.getAttribute("type") === "file",
        // the one document link: a real href, and its text is the trainer's OWN file name (or "View")
        (el, t) => el.tagName === "A" && /^(https?:|\/)/.test(el.getAttribute("href") || "")
          && (t === "View" || (!!knownFile && t === knownFile)),
        // ErrorBanner's dismiss, only ever rendered on an error
        (el, t) => el.tagName === "BUTTON" && /^(dismiss|\u00d7|dismiss \u00d7)$/i.test(t),
      ];

      const INTERACTIVE_TAGS = ["BUTTON", "A", "LABEL", "SUMMARY", "INPUT", "SELECT", "TEXTAREA"];
      const isControl = (el) => {
        if (INTERACTIVE_TAGS.includes(el.tagName)) return true;
        if (/^(button|link|menuitem|tab|checkbox|switch|option)$/i.test(el.getAttribute("role") || "")) return true;
        if (el.hasAttribute("onclick") || el.hasAttribute("tabindex")) return true;
        if (handlers(el).length) return true;
        try { if (getComputedStyle(el).cursor === "pointer") return true; } catch { /* detached */ }
        return false;
      };

      const controls = [...card.querySelectorAll("*")].filter(isControl);
      const unknown = controls.map((el) => {
        const t = affordance(el);
        if (ALLOWED.some((rule) => rule(el, t))) return null;
        return { tag: el.tagName, text: t.slice(0, 60), role: el.getAttribute("role"),
                 aria: el.getAttribute("aria-label"), labelledby: el.getAttribute("aria-labelledby"),
                 title: el.getAttribute("title"), react: handlers(el),
                 cls: String(el.className || "").slice(0, 40) };
      }).filter(Boolean);
      return { noCard: false, unknown, seen: controls.length };
    }, `experience-${ts}.pdf`);

    ok("QA-1584 (c): the card offers the trainer NO delete control - its controls are an ALLOWLIST, so an UNKNOWN control fails even when it is unlabelled or spelled a way nobody predicted",
      !audit.noCard && audit.unknown.length === 0, JSON.stringify(audit).slice(0, 600));
    ok("QA-1608: ...and that allowlist is actually looking at controls, not at an empty card",
      !audit.noCard && audit.seen >= 9, JSON.stringify({ seen: audit.seen, noCard: audit.noCard }));

    // (d) — QA-1603 (checker, qa-1581 cycle 2 FAIL): the previous version of this pin only checked
    // that ONE dynamically-created trainer's name was absent. That closed the VACUOUS-REGEX hole (a
    // hardcoded fixture-name list that would silently stop testing anything if another suite renamed
    // its fixtures) but not the LEAKED-NAME hole it was dispatched to close - a static string that
    // reads as a person's name, sourced from nowhere this suite created, still passed silently. The
    // checker proved it with the exact mutation this test still runs below:
    // `<span>Also on file: Rajesh Kumar Sharma</span>` inside the card stayed GREEN.
    //
    // The robust form (checker's own recommendation): this card has a CLOSED vocabulary. Reading the
    // component directly (src/app/(app)/page.tsx MyDocuments) it renders, per row, only: one of the
    // eight fixed MY_DOC_TYPES labels, a fixed status word ("Verified ✓" / "On file" / "Not
    // uploaded"), a fixed control word ("Replace" / "Upload" / "View" / "…"), the fixed static
    // description line, and — the one piece of real data — the trainer's OWN uploaded file name.
    // Nothing else has any legitimate reason to appear in that subtree. So strip every one of those
    // known tokens plus anything shaped like this trainer's own uploaded file name, and assert
    // NOTHING is left — not "this one known name is absent", but "no unaccounted text survives at
    // all", which catches any leaked name (this suite's own, another suite's fixture, or a
    // hardcoded string that was never a fixture anywhere) without needing to enumerate it.
    const otherName = "QA1584 Other " + ts;
    const otherTr = (await req(admin, "POST", "/api/trainers", {
      name: otherName, phone: phone("75"), email: `qa1584.other.${ts}@vidysea.com`,
      skills: ["RCSkill" + s], day_rate: 500,
    }, 201)).data?.item;
    ok("QA-1584 [precondition] a SECOND trainer exists, so 'names no other trainer' has something to be wrong about",
      !!otherTr?._id, JSON.stringify(otherTr).slice(0, 120));
    await tpage.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
    // Wait for the card to actually FINISH loading (its upload inputs mounted), not just for the
    // section title to appear - the card renders "Loading…" with no file inputs until its own fetch
    // resolves, and evaluating against it too early is exactly the false-negative shape this whole
    // suite exists to avoid.
    await tpage.waitForFunction(
      () => [...document.querySelectorAll("section,div")]
        .some((n) => /My documents/i.test(n.textContent || "") && n.querySelector("input[type=file]")),
      undefined, { timeout: 45000 }).catch(() => {});

    const DOC_TYPES = ["Educational Qualification", "CITS Certificate", "Industry Experience",
      "Teaching Experience", "Aadhaar", "PAN", "Photo", "CV"];
    const KNOWN_WORDS = ["My documents",
      "Your certificates and IDs. Only you and the office can see these.",
      "Verified ✓", "On file", "Not uploaded", "Replace", "Upload", "View", "…"];
    const leftover = await tpage.evaluate(({ docTypes, knownWords }) => {
      const card = [...document.querySelectorAll("section,div")]
        .filter((n) => /My documents/i.test(n.textContent || "") && n.querySelector("input[type=file]"))
        .pop();
      if (!card) return "__NO_CARD__";
      let text = card.textContent || "";
      for (const t of [...docTypes, ...knownWords]) text = text.split(t).join("");
      // A document's own file name is the one piece of real, legitimate data on this card - strip
      // anything shaped like an uploaded file (any run of non-space characters ending in a known
      // document extension) before judging what's left.
      text = text.replace(/\S*\.(pdf|docx?|jpe?g|png|webp|heic|heif)\b/gi, "");
      return text.replace(/[\s ]+/g, " ").trim();
    }, { docTypes: DOC_TYPES, knownWords: KNOWN_WORDS });
    ok("QA-1584 (d): ...and names no OTHER trainer anywhere on that screen - the card's text is a CLOSED vocabulary, anything left over after stripping every known label/status/control/filename is a leak",
      leftover === "", JSON.stringify(leftover).slice(0, 300));

    await tctx.close();
  }

// ================= QA-1943: "never renders" needs an instrument faster than the event ==========
// QA-1940 claimed a user without `finance.view` never sees the finance screen. It shipped, and a
// live checker measured the screen PAINTED at 205ms - h1, all four tiles, the filter bar. Nothing
// in this repo could tell: check-user-copy pins structure, e2e-roles pins the payload, and the
// payload was right the whole time (the API 403s and always did). The defect existed only in
// pixels, on a clock.
//
// THE FIRST VERSION OF THIS PIN WAS ALSO WORTHLESS, and it took a mutant run to find that out.
// Built against the exact broken shell.tsx that was live on production, it PASSED. Two reasons,
// both instrument faults rather than product facts:
//   1. it navigated with history.pushState() + a popstate event, which the Next router does not
//      listen to - so the "client navigation" probe navigated nothing at all;
//   2. it polled from Node with page.content(), which costs ~50-100ms per round trip, to catch a
//      window the checker had already measured at 28-49ms. A stopwatch that ticks slower than the
//      event it times reports that nothing happened, every time.
// That is the QA-1919 lesson in its exact original shape - a pin that cannot fail - so the mutant
// run is part of this pin's contract, not a nicety.
//
// The instrument now runs INSIDE the page and is installed BEFORE any page script, via
// addInitScript: a MutationObserver plus a 5ms backstop interval, stamping every moment the finance
// markers are in the DOM. No round trips, and it is armed before the first byte executes.
//
// It also deliberately does NOT assert on [data-finance-table] or ?card=accrued. Both were in the
// brief that produced this pin and both are vacuous - the table exists only when a drill is open,
// and `accrued` is not one of that screen's card keys (actual, budget, variance, batches) - so
// either would go green against a fully rendering screen. The load-bearing markers are the section
// headings and the card tags.
{
  const DENIED = { email: "ops@vidysea.com", pw: "CiOnly@123" };
  const c = await browser.newContext({ viewport: { width: 1536, height: 900 } });
  const pg = await c.newPage();

  await pg.addInitScript(() => {
    window.__flash = { hits: [], t0: Date.now() };
    const MARK = /data-finance-card|Spend by cost head|Cost entry register|Spend by centre/i;
    const look = () => {
      try {
        const root = document.documentElement;
        if (!root) return;
        if (MARK.test(root.innerHTML)) window.__flash.hits.push(Date.now() - window.__flash.t0);
      } catch { /* mid-navigation DOM teardown */ }
    };
    const start = () => {
      look();
      try {
        const mo = new MutationObserver(look);
        mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        const iv = setInterval(look, 5);
        setTimeout(() => { mo.disconnect(); clearInterval(iv); }, 8000);
      } catch { /* documentElement not ready */ }
    };
    if (document.documentElement) start();
    else document.addEventListener("readystatechange", start, { once: true });
  });

  await pg.goto(BASE, { waitUntil: "domcontentloaded" });
  await pg.waitForTimeout(800);
  const box = pg.locator('input[type="email"], input[name="email"]').first();
  let signedIn = false;
  if (await box.count()) {
    await box.fill(DENIED.email);
    await pg.locator('input[type="password"]').first().fill(DENIED.pw);
    await pg.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
    await pg.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
    signedIn = !/login/i.test(pg.url());
  }
  ok("QA-1943 [precondition] a user WITHOUT finance.view is signed in", signedIn, pg.url());

  const lvl = await pg.evaluate(async (b) => {
    try { const r = await fetch(b + "/api/permissions/me", { credentials: "include" }); const j = await r.json(); return j?.levels?.["finance.view"] ?? null; } catch { return "ERR"; }
  }, BASE);
  ok("QA-1943 [precondition] ...and the server agrees they lack it, so the pin is not vacuous",
    signedIn && lvl !== "ERR" && (lvl === null || lvl === undefined), String(lvl));

  if (signedIn) {
    // A cold load of the URL - how a shared link actually arrives, and the case the live checker
    // reproduced. The observer is armed by addInitScript before anything on the page runs.
    await pg.goto(BASE + "/finance", { waitUntil: "load" });
    await pg.waitForTimeout(3500);
    const cold = await pg.evaluate(() => (window.__flash?.hits ?? []).slice(0, 400));
    ok("QA-1943: a denied user is never PAINTED the finance screen on a cold load of the URL",
      cold.length === 0,
      cold.length ? "visible from " + cold[0] + "ms for " + cold.length + " sample(s) up to " + cold[cold.length - 1] + "ms" : "never");

    // ...and again on a real in-app navigation, which is the OTHER way a person gets there. Driven
    // by a click on the app's own nav where one exists, never by pushState - the router does not
    // listen to that, and a probe that navigates nothing always passes.
    await pg.goto(BASE + "/batches", { waitUntil: "load" });
    await pg.evaluate(() => { if (window.__flash) { window.__flash.hits.length = 0; window.__flash.t0 = Date.now(); } });
    const navLink = pg.locator('a[href$="/finance"]').first();
    if (await navLink.count()) {
      await navLink.click({ timeout: 5000 }).catch(() => {});
    } else {
      // No nav entry is itself correct for this persona, so reach it the only other way a person
      // can: the URL. Recorded as its own observation rather than skipped silently.
      await pg.goto(BASE + "/finance", { waitUntil: "load" });
    }
    await pg.waitForTimeout(3000);
    const inApp = await pg.evaluate(() => (window.__flash?.hits ?? []).slice(0, 400));
    ok("QA-1943: ...and never on an in-app navigation to it either",
      inApp.length === 0,
      inApp.length ? "visible from " + inApp[0] + "ms for " + inApp.length + " sample(s)" : "never");

    const terminalDenial = pg.locator("main").getByText("This screen is not part of your role's work.", { exact: true });
    const denialVisible = await terminalDenial.waitFor({ state: "visible", timeout: 30000 }).then(() => true).catch(() => false);
    const finalPath = new URL(pg.url()).pathname;
    const financePath = new URL(BASE + "/finance").pathname;
    const finalText = await pg.locator("main").innerText().catch(() => "");
    ok("QA-1943: ...and what they DO get is the closed door, not a blank screen",
      finalPath === financePath && denialVisible && await terminalDenial.count() === 1
        && await terminalDenial.isVisible().catch(() => false),
      JSON.stringify({ pathname: finalPath, expectedPathname: financePath, denialVisible,
        financeView: lvl, mainText: finalText.replace(/\s+/g, " ").slice(0, 900), coldHits: cold.length, navigationHits: inApp.length }));
  }
  await c.close();
}


// ========= QA-2493 + QA-2494: the invariant this suite already owns, one screen over ==========
// Both shipped on live -304 and both were found by PEOPLE, not by this wall. Manish reported
// /batches as lost completed batches and Umesh reproduced it on his own screen; Umesh then found
// "Mark payment done" rendering outside the cost card with the sidebar clipped mid-word behind it.
// The fix commit (b39c38f) said the uncomfortable part itself rather than implying it:
//
//   "QA-2493's invariant is already implemented, at e2e-rendered-candidates.mjs:800 ... Identical
//    defect, identical wording, different page; the suite only ever probes /candidates."
//   "NOT PINNED YET, and stated plainly rather than implied: ... nothing here has been rendered."
//
// So this is not a new suite and deliberately not a new file. It is the SAME invariant as :800 - a
// count announced, rows rendered - carried to the screen that had none, plus the layout guarantee
// QA-120 already learned one level up (ui.tsx:1244, the Section header taught to wrap) and never
// carried into a form body. Both defects present to a person as DELETED DATA, which is why they
// belong in the suite whose whole subject is a screen that lies about what it holds.
{
  // ---------------------------------------------------------------------------------------------
  // QA-2493 - /batches has TWO pill rows and they AND together.
  //
  // The claim under test, in the fix's own words: EVERY PILL'S COUNT EQUALS THE NUMBER OF ROWS
  // CLICKING IT PRODUCES. Before the fix each row's counts were computed as if the other row did
  // not exist, so "Completed 4" + "Trainer required 3" both advertised rows and produced none -
  // a blocker is a Planning fact (blockCount hard-coded it), so that pair asks for a batch that is
  // Planning and Completed at once. DataTable then printed "No batches - plan the first one", the
  // EMPTY-SYSTEM message, on a system holding twenty batches.
  const BATCHES_URL = `${BASE}/batches`;
  // DataTable pages client-side at 25 (src/components/ui.tsx:395 `pageSize = 25`), so the honest
  // invariant is rendered === min(announced, 25), NOT rendered === announced. A maker's probe went
  // red three times against a correct product before this line was written down.
  const PAGE_SIZE = 25;
  // Mirrors src/app/(app)/batches/page.tsx:149 (ATTENDANCE_SCOPE) and ui.tsx:148 (STATUS_LABEL).
  // Copied rather than imported because this is a .mjs script and those are TSX modules - so the
  // two [instrument] assertions below exist to make that copy go RED when it drifts, instead of
  // quietly skipping every pairing and reporting a clean scoreboard.
  const ATTENDANCE_SCOPE = ["Ready", "Active", "Assessment Awaited", "Closing", "Completed"];
  const STATUS_VALUE = {
    "All": "", "Planning": "Planning", "Ready": "Ready", "Active": "Active",
    "Assessment Awaited": "Assessment Awaited", "Result Awaited": "Closing",
    "Completed": "Completed", "Closed": "Closed", "Cancelled": "Cancelled",
  };
  const BLOCKER_LABELS = ["Trainer required", "Candidate shortage", "Infrastructure pending", "No attendance yet"];
  // Which (blocker, status) pairs are a CONTRADICTION rather than a narrower search - the mirror of
  // blockAllows() at batches/page.tsx:181. These are the pairs that used to empty the table while
  // both pills promised rows, so they are the pairs worth driving.
  const contradicts = (blockerLabel, statusPillLabel) => {
    const v = STATUS_VALUE[statusPillLabel];
    if (!v) return false;
    return blockerLabel === "No attendance yet" ? !ATTENDANCE_SCOPE.includes(v) : v !== "Planning";
  };

  // QA-1243: `aria-pressed` is the product's OWN fact about which pill is selected. The two ROWS
  // are told apart by the buttons' shared parent, never by a Tailwind class - a restyle must not be
  // able to make this instrument dead-and-silent, which is exactly what it did to the tab detector.
  const readPills = () => page.evaluate(() => {
    const groups = [];
    const byParent = new Map();
    for (const b of document.querySelectorAll("button[aria-pressed]")) {
      if (!byParent.has(b.parentElement)) { const g = []; byParent.set(b.parentElement, g); groups.push(g); }
      const text = (b.innerText || "").replace(/\s+/g, " ").trim();
      const m = text.match(/^(.*?)\s+(\d+)$/);
      byParent.get(b.parentElement).push({
        text, label: m ? m[1] : text, count: m ? Number(m[2]) : null,
        pressed: b.getAttribute("aria-pressed") === "true",
      });
    }
    return groups;
  });
  const rowWith = (groups, pred) => groups.find((g) => g.some(pred)) ?? [];
  const statusRowOf = (groups) => rowWith(groups, (p) => p.label === "All");
  const blockerRowOf = (groups) => rowWith(groups, (p) => BLOCKER_LABELS.includes(p.label));
  const pillOf = (row, label) => row.find((p) => p.label === label) ?? null;

  const readGrid = () => page.evaluate(() => {
    const txt = document.body.innerText;
    // ui.tsx:995 renders ONE colSpan <tr> inside tbody when a search empties the view. Nothing here
    // types in the search box so it never fires; excluded anyway, so a reader who later adds a
    // search cannot turn "no rows rendered" into "one row rendered" without noticing.
    const rows = [...document.querySelectorAll("table tbody tr")].filter((tr) => !tr.querySelector("td[colspan]")).length;
    const showing = txt.match(/Showing\s+\d+\D+?\d+\s+of\s+(\d+)/);
    const empty = txt.match(/No batches[^\n]*/);
    const tab = document.querySelector('button[aria-current="page"]');
    return {
      rows, total: showing ? Number(showing[1]) : null, empty: empty ? empty[0] : "",
      tab: tab ? (tab.innerText || "").replace(/\s+/g, " ").trim() : "(none detected)",
    };
  });

  // QA-1248's rule, applied here: settle on the list having ACTUALLY settled, never on a stopwatch.
  // A slow runner that produced "announced>0, rows=0" would be handing this pin the live defect's
  // own signature and getting the suite dismissed as flaky.
  const settledBatches = async () => {
    let timedOut = false;
    await page.waitForFunction(() => {
      const pills = document.querySelectorAll("button[aria-pressed]").length > 0;
      const hasRow = !!document.querySelector("table tbody tr");
      const empty = /No batches/i.test(document.body.innerText);
      return pills && (hasRow || empty);
    }, undefined, { timeout: 45000 }).catch(() => { timedOut = true; });
    return timedOut;
  };
  const freshLoad = async () => {
    // fStatus/fBlock are plain useState, so a navigation IS the reset. Every arm below starts from
    // one, so no arm can inherit a filter another arm left standing and measure the wrong claim.
    await page.goto(BATCHES_URL, { waitUntil: "domcontentloaded" });
    return settledBatches();
  };

  // THE TRAP A CHECKER FOUND, and the reason this returns a boolean that every caller asserts on:
  // post-fix a blocker pill can legitimately DISAPPEAR under a status that zeroes it
  // (batches/page.tsx:434 keeps only `count > 0 || value === fBlock`). A clickPill() that quietly
  // returned false would leave the arm below measuring THE ABSENCE OF A CONTROL and reporting it as
  // a green invariant - an assertion that cannot fail, wearing a different coat.
  const clickPill = async (label) => {
    const clicked = await page.evaluate((wanted) => {
      const btn = [...document.querySelectorAll("button[aria-pressed]")]
        .find((b) => (b.innerText || "").replace(/\s+/g, " ").trim().replace(/\s+\d+$/, "") === wanted);
      if (!btn) return false;
      btn.click();
      return true;
    }, label);
    if (clicked) {
      // Settle on the PRODUCT's own fact that the click landed (aria-pressed flipping), never on
      // the row count - waiting for the number we are about to assert is how a pin stops being able
      // to fail at all.
      await page.waitForFunction((wanted) => {
        const btn = [...document.querySelectorAll("button[aria-pressed]")]
          .find((b) => (b.innerText || "").replace(/\s+/g, " ").trim().replace(/\s+\d+$/, "") === wanted);
        return !!btn && btn.getAttribute("aria-pressed") === "true";
      }, label, { timeout: 15000 }).catch(() => {});
    }
    return clicked;
  };

  // ---- the anti-vacuous preconditions (QA-1245: an EMPTY database once scored the same 47/0) ----
  // Every one of these, alone, makes every assertion below pass for the wrong reason. None of them
  // may skip: a precondition that cannot hold goes RED, because "this arm proved nothing" and "this
  // arm proved the product correct" must never look the same on the scoreboard.
  const bootTimedOut = await freshLoad();
  ok("QA-2493 [precondition] /batches settled - it did not time out waiting for the list (a timeout looks exactly like the defect)",
    !bootTimedOut, BATCHES_URL);
  const boot = await readGrid();
  ok("QA-2493 [precondition] the Batches tab is the one being measured, not Planning",
    /^Batches/.test(boot.tab), boot.tab);
  const bootPills = await readPills();
  const bootStatusRow = statusRowOf(bootPills);
  const bootBlockerRow = blockerRowOf(bootPills);
  ok("QA-2493 [precondition] the STATUS pill row rendered and every pill carries a count to be judged against",
    bootStatusRow.length >= 2 && bootStatusRow.every((p) => p.count !== null),
    JSON.stringify(bootStatusRow.map((p) => p.text)));
  const allPill = pillOf(bootStatusRow, "All");
  ok("QA-2493 [precondition] the system under test actually HOLDS batches - QA-1245: an empty database scores the identical green",
    !!allPill && allPill.count > 0, JSON.stringify(allPill));
  ok("QA-2493 [precondition] the BLOCKER pill row rendered at all - without it every pairing below measures nothing",
    bootBlockerRow.length > 0, JSON.stringify(bootPills.map((g) => g.map((p) => p.label))));
  ok("QA-2493 [precondition] a NON-Planning status announces rows, so a blocker has something to be paired against",
    bootStatusRow.some((p) => p.label !== "All" && STATUS_VALUE[p.label] && STATUS_VALUE[p.label] !== "Planning" && p.count > 0),
    JSON.stringify(bootStatusRow.map((p) => p.text)));
  ok("QA-2493 [instrument] every status pill label maps to a stored status value - ui.tsx:148 STATUS_LABEL drift goes RED here, not silent",
    bootStatusRow.every((p) => STATUS_VALUE[p.label] !== undefined),
    JSON.stringify(bootStatusRow.map((p) => p.label)));
  ok("QA-2493 [instrument] every blocker pill label is one this pin knows the status domain of - a new blocker goes RED rather than unpaired",
    bootBlockerRow.every((p) => BLOCKER_LABELS.includes(p.label)),
    JSON.stringify(bootBlockerRow.map((p) => p.label)));

  // ---- A. every STATUS pill, on its own ----
  // This arm is the /batches translation of :800 and it is a REGRESSION GUARD, not the QA-2493 pin:
  // with no blocker lit the old counts were already correct, so it would have been green on the
  // broken build too. It is here because the invariant is stated over EVERY pill, and because the
  // next person to touch these counts gets told immediately.
  for (const label of bootStatusRow.map((p) => p.label)) {
    const timedOut = await freshLoad();
    const announced = pillOf(statusRowOf(await readPills()), label)?.count ?? null;
    const clicked = announced === null ? false : await clickPill(label);
    ok(`QA-2493 [status] "${label}": the pill was on screen with a count and was actually clicked`,
      !timedOut && announced !== null && clicked, JSON.stringify({ timedOut, announced, clicked }));
    if (timedOut || announced === null || !clicked) continue;
    const g = await readGrid();
    ok(`QA-2493 [status] "${label}": the screen renders rows for the ${announced} it announces (client page cap ${PAGE_SIZE})`,
      g.rows === Math.min(announced, PAGE_SIZE),
      JSON.stringify({ announced, rendered: g.rows, cap: PAGE_SIZE, pagerTotal: g.total, empty: g.empty }));
    if (g.total !== null) {
      ok(`QA-2493 [status] "${label}": the pager's own total agrees with the pill (${announced})`,
        g.total === announced, JSON.stringify({ announced, pagerTotal: g.total, rendered: g.rows }));
    }
    if (label !== "All") {
      ok(`QA-2493 [status] "${label}": an emptied table never claims the system is empty`,
        !/plan the first one/i.test(g.empty), JSON.stringify({ rendered: g.rows, empty: g.empty }));
      if (g.rows === 0) {
        ok(`QA-2493 [status] "${label}": ...it names the filter that emptied it and says nothing was removed`,
          /No batches match/i.test(g.empty), JSON.stringify({ empty: g.empty }));
      }
    }
  }

  // ---- B. STATUS then BLOCKER - the ordering Manish and Umesh both reported ----
  let pairsStatusFirst = 0;
  for (const blocker of bootBlockerRow.map((p) => p.label)) {
    const timedOut = await freshLoad();
    const pills = await readPills();
    const pairable = statusRowOf(pills).filter((p) => p.label !== "All" && p.count > 0 && contradicts(blocker, p.label));
    ok(`QA-2493 [precondition] a contradicting status WITH ROWS exists to pair against "${blocker}"`,
      !timedOut && pairable.length > 0,
      JSON.stringify({ timedOut, blocker, statuses: statusRowOf(pills).map((p) => p.text) }));
    if (timedOut || !pairable.length) continue;
    const status = pairable[0].label;
    const clickedStatus = await clickPill(status);
    ok(`QA-2493 [status->blocker] "${status}" was actually clicked before reading "${blocker}"`,
      clickedStatus, JSON.stringify({ status, blocker }));
    if (!clickedStatus) continue;
    const bp = pillOf(blockerRowOf(await readPills()), blocker);
    // Not a skip: with the status lit, the blocker pill must still be reachable. If it is gone, the
    // arm cannot run, and saying so in red is the whole point - see clickPill's note above.
    ok(`QA-2493 [status->blocker] with "${status}" lit, "${blocker}" is still on screen to be clicked`,
      !!bp && bp.count !== null, JSON.stringify({ status, blocker, pill: bp }));
    if (!bp || bp.count === null) continue;
    const announced = bp.count;
    const clickedBlocker = await clickPill(blocker);
    ok(`QA-2493 [status->blocker] "${blocker}" was actually clicked - a pill that is not there measures the absence of a control, not the product`,
      clickedBlocker, JSON.stringify({ status, blocker, announced }));
    if (!clickedBlocker) continue;
    const g = await readGrid();
    ok(`QA-2493 [status->blocker] "${status}" then "${blocker}": the ${announced} that pill announced is the number of rows clicking it produced`,
      g.rows === Math.min(announced, PAGE_SIZE),
      JSON.stringify({ first: status, then: blocker, announced, rendered: g.rows, cap: PAGE_SIZE, pagerTotal: g.total, empty: g.empty }));
    ok(`QA-2493 [status->blocker] "${status}" then "${blocker}": an emptied table never says "plan the first one" while a filter is active`,
      !/plan the first one/i.test(g.empty), JSON.stringify({ rendered: g.rows, empty: g.empty }));
    if (g.rows === 0) {
      ok(`QA-2493 [status->blocker] "${status}" then "${blocker}": ...it names the filters and says nothing has been removed`,
        /No batches match/i.test(g.empty), JSON.stringify({ empty: g.empty }));
    }
    pairsStatusFirst++;
  }
  ok("QA-2493 [precondition] at least one status->blocker contradiction was actually exercised",
    pairsStatusFirst > 0, `pairs=${pairsStatusFirst}`);

  // ---- C. BLOCKER then STATUS - the direction QA-2503 proved the first fix got wrong ----
  // The cycle-2 checker measured it: with "Trainer required" lit the "Completed" pill read 0 and
  // clicking it rendered thirteen. Same misreading as QA-2493, surviving in the untested direction.
  let pairsBlockerFirst = 0;
  for (const blocker of bootBlockerRow.map((p) => p.label)) {
    const timedOut = await freshLoad();
    const bp0 = pillOf(blockerRowOf(await readPills()), blocker);
    ok(`QA-2493 [precondition] "${blocker}" is on screen from a clean load, to be clicked FIRST`,
      !timedOut && !!bp0, JSON.stringify({ timedOut, blocker, pill: bp0 }));
    if (timedOut || !bp0) continue;
    const clickedBlocker = await clickPill(blocker);
    ok(`QA-2493 [blocker->status] "${blocker}" was actually clicked first`, clickedBlocker, JSON.stringify({ blocker }));
    if (!clickedBlocker) continue;
    const pills = await readPills();
    const pairable = statusRowOf(pills).filter((p) => p.label !== "All" && p.count > 0 && contradicts(blocker, p.label));
    ok(`QA-2493 [precondition] with "${blocker}" lit, a contradicting status still ANNOUNCES rows to be judged`,
      pairable.length > 0, JSON.stringify({ blocker, statuses: statusRowOf(pills).map((p) => p.text) }));
    if (!pairable.length) continue;
    const status = pairable[0].label;
    const announced = pairable[0].count;
    const clickedStatus = await clickPill(status);
    ok(`QA-2493 [blocker->status] "${status}" was actually clicked`, clickedStatus, JSON.stringify({ blocker, status, announced }));
    if (!clickedStatus) continue;
    const g = await readGrid();
    ok(`QA-2493 [blocker->status] "${blocker}" then "${status}": the ${announced} that pill announced is the number of rows clicking it produced`,
      g.rows === Math.min(announced, PAGE_SIZE),
      JSON.stringify({ first: blocker, then: status, announced, rendered: g.rows, cap: PAGE_SIZE, pagerTotal: g.total, empty: g.empty }));
    ok(`QA-2493 [blocker->status] "${blocker}" then "${status}": an emptied table never says "plan the first one" while a filter is active`,
      !/plan the first one/i.test(g.empty), JSON.stringify({ rendered: g.rows, empty: g.empty }));
    if (g.rows === 0) {
      ok(`QA-2493 [blocker->status] "${blocker}" then "${status}": ...it names the filters and says nothing has been removed`,
        /No batches match/i.test(g.empty), JSON.stringify({ empty: g.empty }));
    }
    pairsBlockerFirst++;
  }
  ok("QA-2493 [precondition] at least one blocker->status contradiction was actually exercised (the QA-2503 direction)",
    pairsBlockerFirst > 0, `pairs=${pairsBlockerFirst}`);
}

{
  // ---------------------------------------------------------------------------------------------
  // QA-2494 - one form row dragged the whole page into horizontal scroll.
  //
  // The cost form is a `md:grid-cols-6` grid and every Field is one cell, so the action buttons
  // shared ONE cell (~250px). `Btn` is whitespace-nowrap (ui.tsx:174) and that row had no
  // flex-wrap, so in EDIT mode four buttons (~390px) overflowed by ~140px: "Mark payment done"
  // rendered outside the card, the sidebar clipped mid-word and a scrollbar crossed the window.
  const cs = stamp("CF");
  const CPW = "CiOnly@123";
  const financeEmail = `zzcheck.qa2494.${cs}@vidysea-test.local`;
  const madeUser = await req(admin, "POST", "/api/users", {
    name: `ZZ Finance Overflow ${cs}`, email: financeEmail, password: CPW, role: "Admin", can_edit: true, location_scope: [],
  });
  const financeUserId = madeUser.data?.item?._id;
  // THE CRITICAL PRECONDITION, and it is what made a maker's first probe pass on a DEFECTIVE build
  // (QA-2504): all four buttons are gated on `canApproveCosts` = can("finance.approve", "edit")
  // (costs/page.tsx:23), and finance.approve is one of the two keys in NO_ADMIN_BYPASS
  // (permissions.ts:100) - the Admin ROLE does not carry it and the role matrix cannot give it.
  // It has to be a per-user grant, or this whole block measures Add mode wearing an Edit title.
  const granted = financeUserId
    ? await req(admin, "PATCH", `/api/users/${financeUserId}`, { extra_permissions: ["finance.view", "finance.approve"] })
    : { status: 0 };
  const financeCookie = financeUserId ? await login(financeEmail, CPW) : "";
  ok("QA-2494 [precondition] an Admin holding finance.view + finance.approve exists and signs in",
    madeUser.status === 201 && granted.status === 200 && !!financeCookie,
    JSON.stringify({ user: madeUser.status, grant: granted.status, cookie: !!financeCookie }));
  const meLevels = financeCookie ? await req(financeCookie, "GET", "/api/permissions/me") : { status: 0, data: null };
  const approveLevel = meLevels.data?.levels?.["finance.approve"] ?? null;
  ok("QA-2494 [precondition] ...and the SERVER agrees they hold finance.approve at edit - a grant this test only assumed would put it on the three-button screen",
    approveLevel === "edit", JSON.stringify({ status: meLevels.status, level: approveLevel }));

  // A cost row to open. Prefer one this block created and marked; fall back to any NOT-Paid ledger
  // row, because under the -302 approval rule a posted cost can PARK instead of writing the ledger.
  const cats = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
  const cat = cats[0];
  const mkCost = async (cookie) => cat?._id ? req(cookie, "POST", "/api/costs", {
    entry_date: today(), category: cat._id, amount: 1234, location: loc._id,
    note: `ZZDEMO cost-form overflow fixture ${cs}`,
  }) : { status: 0 };
  const postA = await mkCost(admin);
  let ledger = financeCookie ? ((await req(financeCookie, "GET", "/api/costs")).data?.items ?? []) : [];
  let mineRow = ledger.find((c) => String(c.note ?? "").includes(cs));
  let postB = { status: 0 };
  if (!mineRow && financeCookie) {
    postB = await mkCost(financeCookie);
    ledger = (await req(financeCookie, "GET", "/api/costs")).data?.items ?? [];
    mineRow = ledger.find((c) => String(c.note ?? "").includes(cs));
  }
  const unpaid = ledger.filter((c) => c.payment_status !== "Paid");
  // ...and it must NOT be Paid. A Paid row hides "Mark payment done" (costs/page.tsx:235), so it
  // renders THREE buttons rather than four, ~250px instead of ~390px, and does not overflow at all.
  // A maker's probe passed green on the defective build for precisely this reason.
  const target = (mineRow && mineRow.payment_status !== "Paid") ? mineRow : unpaid[0];
  ok("QA-2494 [precondition] a NOT-Paid cost row exists to open in Edit mode (a Paid row renders three buttons and cannot overflow)",
    !!target && target.payment_status !== "Paid",
    JSON.stringify({ postAdmin: postA.status, postApprover: postB.status, ledger: ledger.length, unpaid: unpaid.length,
      picked: target ? { id: String(target._id), payment_status: target.payment_status ?? null, mine: target === mineRow } : null }));

  if (target?._id && financeCookie && approveLevel === "edit") {
    const fctx = await browser.newContext({ viewport: { width: 1536, height: 900 } });
    const fpage = await fctx.newPage();
    await fpage.goto(BASE, { waitUntil: "domcontentloaded" });
    await fpage.waitForTimeout(1200);
    const fbox = fpage.locator('input[type="email"], input[name="email"], input[id="email"]').first();
    let fSignedIn = false;
    if (await fbox.count()) {
      await fbox.fill(financeEmail);
      await fpage.locator('input[type="password"]').first().fill(CPW);
      await fpage.locator('button[type="submit"], button:has-text("Sign in"), button:has-text("Log in")').first().click();
      await fpage.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
      fSignedIn = !/login/i.test(fpage.url());
    }
    ok("QA-2494 [precondition] the finance.approve Admin is signed in to a real browser", fSignedIn, fpage.url());

    // The measurement itself is one line - and it is the line the fix commit said was missing.
    const overflow = () => fpage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOver: document.body.scrollWidth - document.documentElement.clientWidth,
    }));
    // ...and the SECOND measurement, because a checker found a build where the document stayed
    // exactly viewport-wide while Delete hung 11px outside its own card. A page that does not
    // scroll is not the same claim as a button that is inside the card it belongs to.
    const cardFit = (title) => fpage.evaluate((wantedTitle) => {
      const h3 = [...document.querySelectorAll("h3")].find((h) => (h.textContent || "").trim() === wantedTitle);
      if (!h3) return { card: false, reason: "no card title " + wantedTitle };
      // The Section root is the first ancestor of the title that ALSO contains the form's primary
      // button (ui.tsx:1241 puts the title in a header div and the body in a sibling). Walking to
      // it structurally rather than by class is QA-1243's rule applied to a layout assertion.
      let card = h3.parentElement;
      while (card && ![...card.querySelectorAll("button")].some((b) => /^(Save|Add|Add Cost)$/.test((b.textContent || "").trim()))) card = card.parentElement;
      if (!card) return { card: false, reason: "no ancestor of the title carries the form's primary button" };
      const btns = [...card.querySelectorAll("button")];
      const labels = btns.map((b) => (b.textContent || "").trim());
      const del = btns.find((b) => (b.textContent || "").trim() === "Delete");
      const c = card.getBoundingClientRect();
      const d = del ? del.getBoundingClientRect() : null;
      const r1 = (n) => Math.round(n * 10) / 10;
      return {
        card: true, labels,
        rightOverhang: d ? r1(d.right - c.right) : null,
        leftOverhang: d ? r1(c.left - d.left) : null,
        cardRect: { left: r1(c.left), right: r1(c.right) },
        deleteRect: d ? { left: r1(d.left), right: r1(d.right) } : null,
      };
    }, title);

    const openCosts = async (width, url, wantTitle) => {
      await fpage.setViewportSize({ width, height: 900 });
      await fpage.goto(url, { waitUntil: "domcontentloaded" });
      let timedOut = false;
      await fpage.waitForFunction((t) => [...document.querySelectorAll("h3")]
        .some((h) => (h.textContent || "").trim() === t), wantTitle, { timeout: 45000 })
        .catch(() => { timedOut = true; });
      // One frame for the wrapped row to lay out before anything is measured - the title appearing
      // is not the same event as the grid having its final width.
      await fpage.waitForTimeout(400);
      return timedOut;
    };

    const EDIT_URL = `${BASE}/costs?edit=${target._id}`;
    const ADD_URL = `${BASE}/costs`;
    const FOUR = ["Save", "Cancel", "Mark payment done", "Delete"];

    for (const width of [1536, 400]) {
      const timedOut = await openCosts(width, EDIT_URL, "Edit cost entry");
      const fit = await cardFit("Edit cost entry");
      // WITHOUT THIS, EVERY MEASUREMENT BELOW IS OF ADD MODE - one button, which fits, which is
      // exactly how the defective build was reported green. Assert the four-button row FIRST.
      ok(`QA-2494 [precondition] at ${width}px the cost form is in EDIT mode with all four action buttons rendered`,
        !timedOut && fit.card === true && FOUR.every((l) => (fit.labels ?? []).includes(l)),
        JSON.stringify({ width, timedOut, card: fit.card, reason: fit.reason ?? null, labels: fit.labels ?? null }));
      if (timedOut || fit.card !== true || !FOUR.every((l) => (fit.labels ?? []).includes(l))) continue;
      const o = await overflow();
      ok(`QA-2494: at ${width}px the Edit cost form does not widen the page past the viewport`,
        o.scrollWidth <= o.clientWidth, JSON.stringify({ width, ...o }));
      ok(`QA-2494: at ${width}px the Delete button sits INSIDE the card it belongs to (a page that does not scroll is not the same claim)`,
        fit.rightOverhang !== null && fit.rightOverhang <= 0.5 && fit.leftOverhang <= 0.5,
        JSON.stringify({ width, rightOverhang: fit.rightOverhang, leftOverhang: fit.leftOverhang, cardRect: fit.cardRect, deleteRect: fit.deleteRect }));
    }

    // ADD mode, both widths. STATED PLAINLY: these two are CONTROL arms, not pins. Three of the
    // four buttons are gated on `editId`, so Add mode has always fitted and would have been green
    // on the broken build too. They are here so that a red Edit arm can be attributed to this form
    // rather than to something the app shell does at that width - which is the difference between
    // a finding and a wild goose chase.
    for (const width of [1536, 400]) {
      const timedOut = await openCosts(width, ADD_URL, "Add cost entry");
      const fit = await cardFit("Add cost entry");
      ok(`QA-2494 [control] at ${width}px the cost form is in ADD mode (one action button, which has always fitted)`,
        !timedOut && fit.card === true && (fit.labels ?? []).includes("Add") && !(fit.labels ?? []).includes("Mark payment done"),
        JSON.stringify({ width, timedOut, card: fit.card, labels: fit.labels ?? null }));
      if (timedOut || fit.card !== true) continue;
      const o = await overflow();
      ok(`QA-2494 [control] at ${width}px the Add cost form does not widen the page - a red here means the SHELL, not this form`,
        o.scrollWidth <= o.clientWidth, JSON.stringify({ width, ...o }));
    }

    // The batch Costs tab - the SECOND cost form in the product (batches/[id]/page.tsx:5876, a
    // md:grid-cols-5 grid with the same shared-cell shape). STATED PLAINLY: it carries two buttons
    // today, it had NOT overflowed yet, and this arm would have been green on the broken build. It
    // is a forward guard for the third button somebody adds, which is the reason the fix commit
    // changed it in the same change rather than waiting.
    for (const width of [1536, 400]) {
      await fpage.setViewportSize({ width, height: 900 });
      await fpage.goto(`${BASE}/batches/${batch._id}`, { waitUntil: "domcontentloaded" });
      // The Costs tab is gated on the rights payload arriving (batches/[id]/page.tsx:51), so its
      // absence at first paint is "not yet", not "not allowed" - count() is immediate and would
      // read a still-loading tab bar as a missing permission, which is a red about the wrong thing.
      let tabThere = true;
      await fpage.waitForFunction(() => [...document.querySelectorAll("button")]
        .some((b) => (b.textContent || "").trim() === "Costs"), undefined, { timeout: 45000 })
        .catch(() => { tabThere = false; });
      const costsTab = fpage.getByRole("button", { name: "Costs", exact: true }).first();
      if (tabThere) await costsTab.click().catch(() => {});
      let timedOut = false;
      if (tabThere) {
        await fpage.waitForFunction(() => [...document.querySelectorAll("button")]
          .some((b) => (b.textContent || "").trim() === "Add Cost"), undefined, { timeout: 45000 })
          .catch(() => { timedOut = true; });
        await fpage.waitForTimeout(400);
      }
      ok(`QA-2494 [precondition] at ${width}px the batch Costs tab opened and its cost form rendered`,
        tabThere && !timedOut, JSON.stringify({ width, tabThere, timedOut, batch: String(batch._id) }));
      if (!tabThere || timedOut) continue;
      const o = await overflow();
      ok(`QA-2494 [forward guard] at ${width}px the batch Costs tab's cost form does not widen the page`,
        o.scrollWidth <= o.clientWidth, JSON.stringify({ width, ...o }));
    }

    // #11 (Shubhi ma'am's 7 Dec requirement; Umesh 8 Dec: every role): the batch Costs tab is the SECOND
    // cost form, so the mandatory bill has to be on it too. And the trainer-fee suggestion used to POST
    // in one click with no bill - it now FILLS the form, and the person attaches the bill and adds it.
    {
      const BILL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      const FEE = 4321;
      const setComp = await req(admin, "PATCH", `/api/trainers/${trainer._id}`, { compensation_type: "Fixed", compensation_fixed: FEE });
      const feeHead = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items?.find((c) => String(c.name).toLowerCase() === "trainer fee");
      const rowsBefore = (await req(admin, "GET", `/api/costs?batch=${batch._id}`)).data?.items ?? [];
      const feeRowsBefore = rowsBefore.filter((r) => String(r.category?.name ?? "").toLowerCase() === "trainer fee").length;
      ok("#11 [precondition] the batch's trainer has a fixed fee, a Trainer Fee head exists and no Trainer Fee cost is on the batch yet (else the suggestion is hidden)",
        setComp.status === 200 && !!feeHead && feeRowsBefore === 0, JSON.stringify({ setComp: setComp.status, feeHead: !!feeHead, feeRowsBefore }));
      await fpage.setViewportSize({ width: 1536, height: 900 });
      await fpage.goto(`${BASE}/batches/${batch._id}`, { waitUntil: "domcontentloaded" });
      await fpage.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "Costs"), undefined, { timeout: 45000 }).catch(() => {});
      await fpage.getByRole("button", { name: "Costs", exact: true }).first().click().catch(() => {});
      const addCost = fpage.getByRole("button", { name: "Add Cost", exact: true }).first();
      await addCost.waitFor({ state: "visible", timeout: 45000 }).catch(() => {});
      const suggestBtn = fpage.getByRole("button", { name: "Add as cost entry", exact: true }).first();
      await suggestBtn.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
      const approvalsBefore = await rawApprovals.countDocuments({ summary: { $regex: "Auto-suggested" } });
      await suggestBtn.click().catch(() => {});
      await fpage.waitForTimeout(1500);
      const amountVal = await fpage.locator('label:has-text("Amount") input[type="number"]').first().inputValue().catch(() => "");
      const noteVal = await fpage.locator('label:has-text("Description") input').first().inputValue().catch(() => "");
      const rowsAfterFill = (await req(admin, "GET", `/api/costs?batch=${batch._id}`)).data?.items ?? [];
      const approvalsAfterFill = await rawApprovals.countDocuments({ summary: { $regex: "Auto-suggested" } });
      ok("#11 'Add as cost entry' fills the batch cost form (the fee and the reason) and posts NOTHING by itself",
        amountVal === String(FEE) && /Auto-suggested/.test(noteVal) && rowsAfterFill.length === rowsBefore.length && approvalsAfterFill === approvalsBefore,
        JSON.stringify({ amountVal, noteVal, rows: [rowsBefore.length, rowsAfterFill.length], parked: [approvalsBefore, approvalsAfterFill] }));
      const billInput = fpage.locator('input[type="file"][data-testid="cost-bill-input"]');
      const hasBillInput = await billInput.count();
      const disabledNoBill = await addCost.isDisabled().catch(() => null);
      ok("#11 the batch Costs tab has the bill picker, and Add Cost stays disabled while no bill is attached",
        hasBillInput === 1 && disabledNoBill === true, JSON.stringify({ hasBillInput, disabledNoBill }));
      await billInput.setInputFiles({ name: "trainer-fee.png", mimeType: "image/png", buffer: BILL_PNG }).catch(() => {});
      await fpage.locator('[data-testid="cost-bill-list"] a[href*="/api/files/"]').first().waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
      const enabledWithBill = await addCost.isEnabled().catch(() => null);
      await addCost.click().catch(() => {});
      let sent = null;
      for (let i = 0; i < 40 && !sent; i++) {
        const led = await rawCosts.findOne({ batch: new ObjectId(String(batch._id)), amount: FEE, note: { $regex: "Auto-suggested" } });
        const parked = led ? null : await rawApprovals.findOne({ "payload.amount": FEE, "payload.note": { $regex: "Auto-suggested" } });
        if (led) sent = { where: "ledger", bills: led.bill_files, trainer: String(led.trainer ?? ""), spentBy: String(led.spent_by ?? ""), spentName: led.spent_by_name ?? "" };
        else if (parked) sent = { where: "waiting", bills: parked.payload?.bill_files, trainer: String(parked.payload?.trainer ?? ""), spentBy: String(parked.payload?.spent_by ?? ""), spentName: parked.payload?.spent_by_name ?? "" };
        else await new Promise((r) => setTimeout(r, 500));
      }
      ok("#11 with a bill attached Add Cost is enabled and sends the trainer fee WITH its bill and the trainer",
        enabledWithBill === true && Array.isArray(sent?.bills) && sent.bills.length === 1 && sent.trainer === String(trainer._id),
        JSON.stringify({ enabledWithBill, sent }));
      // #10 (Shubhi ma'am 7 Dec; Umesh 8 Dec): the batch tab is the second cost form, so it records Spent by too -
      // left as pre-filled, that is the signed-in person.
      const signedIn = sent?.spentBy ? await rawDb.collection("users").findOne({ _id: new ObjectId(sent.spentBy) }) : null;
      ok("#10 the batch Costs tab sends Spent by, pre-filled with the signed-in person (id and name)",
        !!signedIn && sent.spentName === signedIn.name, JSON.stringify({ spentBy: sent?.spentBy, spentName: sent?.spentName, user: signedIn?.name }));
    }

    // QA-2561: the two FINANCE screens had no narrow-width assertion at all. QA-2557 was a real
    // 400px overflow on exactly these filter rows (a <select> is sized by its widest OPTION, and a
    // batch option carries a code plus a centre name), it was found in a browser by hand, and the
    // wall could not have caught it because the wall never opened these two pages narrow. The
    // precondition below is load-bearing: /finance and /finance/pnl render their shell before the
    // lists arrive, so measuring on first paint would measure a page with EMPTY selects - which
    // fits at any width and would be green on the broken build. Assert the filter row is populated
    // first, then measure.
    // ROLE, per screen, and it is MEASURED rather than assumed (QA-2566 discrimination run,
    // 2026-09-13, on a rebuilt pre-QA-2560 mutant with a 65-character option injected):
    //   /finance     mutant doc 468 on real data alone, 563 after injection · fixed 400 -> PIN
    //   /finance/pnl mutant doc 400 before AND after injection      · fixed 400 -> CONTROL
    // QA-2569: the FIRST version of this table reached the same conclusion through a run that
    // could not support it - the injection was inert (QA-2568), so "pnl stayed 400" meant nothing.
    // Re-measured with appendChild, which moves /finance's selects 242/245/439/144 -> 534 each and
    // the document to 563, while pnl's stay 342 unmoved because its grid cell clamps them. Same
    // answer, and this time the instrument was shown to be capable of producing the other one.
    // The pnl grid constrains its cells on its own, so that screen was never vulnerable at this
    // spot and its width class is precautionary. Calling both of them pins would be the QA-2532
    // shape - a mutation that cannot discriminate, reported as if it had.
    for (const [label, path, needLabels, role] of [
      ["/finance", "/finance", ["Centre", "Job role", "Batch", "Cost head"], "pin"],
      ["/finance/pnl", "/finance/pnl", ["Centre", "Job role", "Batch", "Scheme"], "control"],
    ]) {
      for (const width of [1536, 400]) {
        await fpage.setViewportSize({ width, height: 900 });
        await fpage.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
        let ready = true;
        await fpage.waitForFunction((labels) => {
          const txt = document.body.innerText || "";
          if (!labels.every((l) => txt.includes(l))) return false;
          // populated, not merely present: at least two selects carrying real options beyond the
          // "All ..." placeholder. An empty select is narrow and proves nothing about width.
          return [...document.querySelectorAll("select")].filter((s) => s.options.length > 1).length >= 2;
        }, needLabels, { timeout: 45000 }).catch(() => { ready = false; });
        await fpage.waitForTimeout(400);
        const seen = await fpage.evaluate(() => [...document.querySelectorAll("select")].map((s) => s.options.length));
        ok(`QA-2561 [precondition] at ${width}px ${label} rendered its filter row with populated selects`,
          ready, JSON.stringify({ width, label, ready, optionCounts: seen }));
        if (!ready) continue;
        const o = await overflow();
        ok(`QA-2561: at ${width}px ${label} does not widen the page past the viewport`,
          o.scrollWidth <= o.clientWidth, JSON.stringify({ width, label, ...o }));

        // QA-2566: THE FOUR ARMS ABOVE WERE GREEN ON THE BROKEN BUILD, and a checker proved it by
        // building the pre-fix mutant. The reason is the whole mechanism this pin cites: a <select>
        // is sized by its widest OPTION, and the longest centre name the seed carries is ELEVEN
        // characters - so an uncapped select and a capped one are the same width on this data and
        // the arms cannot discriminate. "Populated" was never the property at risk; WIDE was.
        //
        // Asserting the seed contains a long name would make the pin depend on fixture data and go
        // red on every wall until somebody widened the seed - a guard that cries on correct work is
        // one people learn to skip. So CREATE the condition instead: widen one option in the live
        // DOM and re-measure. That tests the containment directly, is independent of what the seed
        // happens to hold, and goes red on the pre-fix build at every width it is run at.
        // QA-2568: the injection below used to set textContent on an EXISTING option. MEASURED on
        // an uncapped build: the selects read [242,245,439,144] BEFORE and the identical
        // [242,245,439,144] AFTER, while the old precondition happily reported longest=65 - it
        // asserted a STRING LENGTH where the property at risk is WIDTH. Chromium does not
        // re-compute a <select>'s intrinsic width when an existing option's text changes;
        // appendChild of a NEW option does ([534,534,534,534], document 563). So the arm was
        // measuring an unwidened page - the exact failure its own precondition claimed to prevent,
        // through a door that precondition did not watch.
        const LONG = "Z".repeat(65);
        const inj = await fpage.evaluate((text) => {
          const sels = [...document.querySelectorAll("select")].filter((s) => s.options.length > 1);
          for (const sel of sels) { const o = document.createElement("option"); o.textContent = text; sel.appendChild(o); }
          // THE INSTRUMENT CHECKS ITSELF. A capped select is SUPPOSED not to widen, so "the real
          // selects did not grow" cannot distinguish a working cap from an injection that does
          // nothing - that is precisely how QA-2566 shipped green on a broken build. Inject the
          // same option into an UNCONSTRAINED probe select parked outside the layout: if the probe
          // does not widen, the technique is broken and the measurement below is worthless.
          const probe = document.createElement("select");
          probe.style.cssText = "position:absolute;left:-9999px;top:0";
          for (const t of ["x", text]) { const o = document.createElement("option"); o.textContent = t; probe.appendChild(o); }
          document.body.appendChild(probe);
          void document.documentElement.offsetWidth;
          const probeWidth = Math.round(probe.getBoundingClientRect().width);
          probe.remove();
          return { count: sels.length, probeWidth };
        }, LONG);
        await fpage.waitForTimeout(200);
        ok(`QA-2561/QA-2566/QA-2568 [precondition] at ${width}px the injection technique can actually widen a select (unconstrained probe grew past 300px), and ${label} has filter selects to inject into`,
          inj.count > 0 && inj.probeWidth > 300,
          JSON.stringify({ width, label, ...inj, note: "probeWidth<=300 means the instrument is broken, NOT that the page is fine" }));
        if (!(inj.count > 0 && inj.probeWidth > 300)) continue;
        const ow = await overflow();
        ok(`QA-2566${role === "control" ? " [control]" : ""}: at ${width}px ${label} still does not widen the page when a filter option is ${LONG.length} characters long${role === "control" ? " - see the role comment above before reading anything into this arm" : ""}`,
          ow.scrollWidth <= ow.clientWidth, JSON.stringify({ width, label, role, optionChars: LONG.length, probeWidth: inj.probeWidth, ...ow }));
        // leave no injected text behind for the next iteration to measure
        await fpage.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
      }
    }

    // ---- QA-2747, cycle 2. THE RENDERED COST-HEAD FILTER.
    //
    // Cycle 1 asserted this feature's UI half against the SHIPPED SOURCE, and the checker beat that
    // guard by writing the heads-only control in this repo's OWN other idiom
    // (`!(c.parent?._id ?? c.parent)`, already shipped at costs/page.tsx:290): the suite stayed at
    // 243 passed / 0 failed while a browser on that same build offered 2 of 16 live subheads and
    // zero "All of <head>" options. A second hole: the guard's comment-stripper only dropped lines
    // that STARTED like a comment, so the JSX comment beside the control satisfied its own
    // `/optgroup/` test.
    //
    // Both holes are the same mistake - asserting the SOURCE, where any predicate has infinitely
    // many spellings. The DOM has one. So the guarantee moves here, to the thing a person actually
    // uses, and the source guard below is kept only as a cheap early signal.
    {
      const cs2 = stamp();
      const mkCat = async (name, parent) => (await req(admin, "POST", "/api/master-lists/cost-categories",
        parent ? { name, parent } : { name })).data?.item?._id;
      const rhead = await mkCat(`ZZ Rendered Head ${cs2}`, null);
      const rsub1 = rhead ? await mkCat(`ZZ Rendered Salary ${cs2}`, rhead) : null;
      const rsub2 = rhead ? await mkCat(`ZZ Rendered Food ${cs2}`, rhead) : null;
      const approvedLabelName = `ZZ Approved Label ${cs2}`;
      const rejectedLabelName = `ZZ Rejected Label ${cs2}`;
      const approvedLabelId = await mkCat(approvedLabelName, null);
      const rejectedLabelId = await mkCat(rejectedLabelName, null);
      const labelSignoffs = [];
      for (const [id, decision] of [[approvedLabelId, "Approved"], [rejectedLabelId, "Rejected"]]) {
        const pending = id ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: new ObjectId(String(id)),
          "payload.kind": "head-approval", status: "Pending" }, { maxTimeMS: 5000 }) : null;
        const before = id ? await rawCategories.findOne({ _id: new ObjectId(String(id)) }, { maxTimeMS: 5000 }) : null;
        const decided = pending && financeCookie && String(pending.initiator) !== String(financeUserId)
          ? await req(financeCookie, "POST", `/api/approvals/${pending._id}`, { decision, note: "Rendered label second-person fixture decision", seen_cap: await seenCapOf(id) })
          : { status: 0 };
        const after = id ? await rawCategories.findOne({ _id: new ObjectId(String(id)) }, { maxTimeMS: 5000 }) : null;
        labelSignoffs.push({ id, decision, before: before?.approval_status, active: after?.active,
          after: after?.approval_status, status: decided.status, secondPerson: !!pending && String(pending.initiator) !== String(financeUserId) });
      }
      ok("QA-2756 [precondition]: Approved and Rejected label controls start Pending and receive real second-person decisions",
        labelSignoffs.length === 2 && labelSignoffs.every((r) => r.id && r.before === "Pending" && r.secondPerson
          && r.status === 200 && r.after === r.decision && r.active === true), JSON.stringify(labelSignoffs));
      ok("QA-2747 [precondition]: a head with two subheads exists to be offered",
        !!(rhead && rsub1 && rsub2), JSON.stringify({ rhead: !!rhead, rsub1: !!rsub1, rsub2: !!rsub2 }));
      // QA-2768 (cycle-4 checker): with the `orphanSubs.length > 0 &&` guard removed, a database with ZERO
      // orphans (a live subhead under a retired head) renders an EMPTY "Subheads whose head has been
      // retired" optgroup - and every arm stayed green, because every arm read the select only AFTER
      // this block had created its own orphan (ohead/osub below), and earlier runs' orphans persist.
      // So the select is read HERE, before any orphan of this run exists, and only once the API says
      // the list holds zero orphans. Earlier runs of THIS block leave their "ZZ " orphans behind; those
      // (and only those) are retired first - a non-"ZZ " orphan is somebody else's record and is left
      // alone, which makes the precondition below fail out loud rather than pass on a state it did not reach.
      {
        const zpid = (c) => String(c?.parent?._id ?? c?.parent ?? "");
        const orphansOf = (items) => {
          const byId = new Map(items.map((c) => [String(c._id), c]));
          return items.filter((c) => c.active !== false && zpid(c) && byId.get(zpid(c))?.active === false);
        };
        const before = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
        const stale = orphansOf(before).filter((c) => /^ZZ /.test(String(c.name || "")));
        const staleRetire = [];
        for (const o of stale) staleRetire.push((await req(admin, "PATCH", `/api/master-lists/cost-categories/${o._id}`, { active: false })).status);
        const after = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
        const left = orphansOf(after);
        // "zero orphans" must be a state REACHED, not an empty list: the read-back has to contain this
        // run's own head and both subheads (so an API failure returning [] cannot pass), every retire
        // returned 200, and not one orphan remains.
        const reached = after.length > 0 && [rhead, rsub1, rsub2].every((id) => id && after.some((c) => String(c._id) === String(id)))
          && staleRetire.every((s) => s === 200) && left.length === 0;
        ok("QA-2768 [precondition]: the master list (read back, holding this run's head and both subheads) has ZERO live subheads under a retired head",
          reached, JSON.stringify({ items: after.length, staleRetired: stale.length, staleRetire, left: left.length, leftNames: left.slice(0, 5).map((c) => c.name) }));
        if (reached) {
          await fpage.goto(`${BASE}/finance`, { waitUntil: "domcontentloaded" });
          await fpage.waitForFunction((want) => {
            const lab = [...document.querySelectorAll("label")].find((l) => /Cost head/i.test(l.textContent || ""));
            const sel = lab?.querySelector("select");
            return !!sel && [...sel.options].some((o) => String(o.value) === want);
          }, String(rsub1), { timeout: 15000 }).catch(() => null);
          await fpage.waitForTimeout(500);
          const pre = await fpage.evaluate(() => {
            const lab = [...document.querySelectorAll("label")].find((l) => /Cost head/i.test(l.textContent || ""));
            const sel = lab?.querySelector("select");
            if (!sel) return { found: false, groups: [] };
            return { found: true, groups: [...sel.querySelectorAll("optgroup")].map((g) => ({
              label: g.label, values: [...g.querySelectorAll("option")].map((o) => String(o.value)) })) };
          });
          const groups = pre.groups ?? [];
          const empty = groups.filter((g) => g.values.length === 0);
          // Non-vacuous: the select must have rendered this run's head group (so "no empty group" is
          // measured over a loaded control, not over a select that has not received its list yet).
          const loaded = groups.some((g) => g.values.includes(String(rhead)) && g.values.includes(String(rsub1)));
          ok("QA-2768: with ZERO orphans, the rendered Cost head filter shows NO empty optgroup (no \"Subheads whose head has been retired\" header with nothing under it)",
            pre.found === true && loaded && empty.length === 0,
            JSON.stringify({ found: pre.found, loaded, groupCount: groups.length, emptyGroups: empty.map((g) => g.label) }));
        }
      }
      // QA-2754 (cycle-2 checker): the orphan group could be DELETED with every arm green, because no
      // fixture had a retired head and arm 2 counted only subheads whose head was active. So: a head that
      // is retired while its subhead stays live - the exact record the orphan group exists to offer.
      const ohead = await mkCat(`ZZ Retired Head ${cs2}`, null);
      const osub = ohead ? await mkCat(`ZZ Orphan Sub ${cs2}`, ohead) : null;
      // QA-2767 (d): created while ohead is still LIVE - the API refuses a subhead under an inactive head
      // (409, master-lists/[list]/route.ts:138) - and retired below, after its head.
      const oretsub = ohead ? await mkCat(`ZZ Orphan Retired Sub ${cs2}`, ohead) : null;
      const retire = ohead ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${ohead}`, { active: false }) : null;
      // QA-2756, cycle 4 (qa/debug/qa-cost-head-filter-no-subheads-cycle3.md §2.2). Three cycles each
      // found ONE more claimed behaviour no arm could fail on. This cycle lists every branch of the
      // finance/page.tsx hunk and gives each a fixture and an arm. Two more records:
      //  - rplain: a head with NO subheads (B5 - the branch that renders a plain <option>);
      //  - rretsub: a RETIRED subhead under the ACTIVE head rhead (B7 - offerable() on subheads).
      const RPLAIN_NAME = `ZZ Plain Head ${cs2}`;
      const rplain = await mkCat(RPLAIN_NAME, null);
      const rretsub = rhead ? await mkCat(`ZZ Retired Sub ${cs2}`, rhead) : null;
      const retireSub = rretsub ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${rretsub}`, { active: false }) : null;
      // QA-2767 (cycle-4 checker): catLabel()'s " (inactive)" on a SELECTED retired row was measured at 1
      // of its 5 call sites. Two more records give the other shapes a selected retired row can take:
      //  - rretplain: a RETIRED head with NO subheads (the plain <option> branch);
      //  - oretsub: a RETIRED subhead under the RETIRED head ohead (lands in the orphan group when linked).
      // (A retired head WITH a subhead is ohead itself; a retired subhead under a live head is rretsub.)
      const rretplain = await mkCat(`ZZ Retired Plain ${cs2}`, null);
      const retirePlain = rretplain ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${rretplain}`, { active: false }) : null;
      const retireOSub = oretsub ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${oretsub}`, { active: false }) : null;
      const readback = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
      const rawLabelFixtures = await rawCategories.find({ _id: { $in: [rhead, rsub1, rsub2, rplain, rretsub, ohead, osub, oretsub, rretplain]
        .filter(Boolean).map((id) => new ObjectId(String(id))) } },
      { projection: { name: 1, approval_status: 1, active: 1, parent: 1 }, maxTimeMS: 5000 }).toArray();
      ok("QA-2756 [precondition]: each original own label fixture is read back Pending, with its identity and active state",
        rawLabelFixtures.length === 9 && rawLabelFixtures.every((c) => c.approval_status === "Pending"
          && readback.some((api) => String(api._id) === String(c._id) && api.name === c.name && api.active === c.active
            && api.approval_status === c.approval_status)),
        JSON.stringify(rawLabelFixtures.map((c) => ({ id: String(c._id), name: c.name, approval: c.approval_status, active: c.active }))));
      const oheadRow = readback.find((c) => String(c._id) === String(ohead));
      const osubRow = readback.find((c) => String(c._id) === String(osub));
      ok("QA-2754 [precondition]: a RETIRED head (read back active:false) keeps a LIVE subhead",
        !!(retire?.status === 200 && oheadRow?.active === false && osubRow && osubRow.active !== false),
        JSON.stringify({ retire: retire?.status, headActive: oheadRow?.active, subActive: osubRow?.active }));
      const rpid = (c) => String(c?.parent?._id ?? c?.parent ?? "");
      const rplainRow = readback.find((c) => String(c._id) === String(rplain));
      const rretsubRow = readback.find((c) => String(c._id) === String(rretsub));
      ok("QA-2756 [precondition]: a LIVE head with NO subheads, and a RETIRED subhead under a live head, both read back",
        !!(rplainRow && rplainRow.active !== false && !rpid(rplainRow)
          && !readback.some((c) => rpid(c) === String(rplain))
          && retireSub?.status === 200 && rretsubRow?.active === false && rpid(rretsubRow) === String(rhead)),
        JSON.stringify({ rplain: !!rplainRow, plainActive: rplainRow?.active, plainChildren: readback.filter((c) => rpid(c) === String(rplain)).length,
          retireSub: retireSub?.status, retSubActive: rretsubRow?.active, retSubUnderRhead: rpid(rretsubRow) === String(rhead) }));
      const rretplainRow = readback.find((c) => String(c._id) === String(rretplain));
      const oretsubRow = readback.find((c) => String(c._id) === String(oretsub));
      ok("QA-2767 [precondition]: a RETIRED head with NO subheads, and a RETIRED subhead under the RETIRED head, both read back",
        !!(retirePlain?.status === 200 && rretplainRow?.active === false && !rpid(rretplainRow)
          && !readback.some((c) => rpid(c) === String(rretplain))
          && retireOSub?.status === 200 && oretsubRow?.active === false && rpid(oretsubRow) === String(ohead) && oheadRow?.active === false),
        JSON.stringify({ retirePlain: retirePlain?.status, plainActive: rretplainRow?.active, plainChildren: readback.filter((c) => rpid(c) === String(rretplain)).length,
          retireOSub: retireOSub?.status, oSubActive: oretsubRow?.active, oSubUnderOhead: rpid(oretsubRow) === String(ohead), headActive: oheadRow?.active }));

      if (rhead && rsub1 && rsub2) {
        // The select renders before the master list arrives, so a fixed sleep can read an empty control.
        // Wait for THIS run's plain head (rplain) or a timeout; the arms below still judge what was read.
        const readCostHeadSelect = () => fpage.evaluate(() => {
          const lab = [...document.querySelectorAll("label")].find((l) => /Cost head/i.test(l.textContent || ""));
          if (!lab) return { found: false };
          const sel = lab.querySelector("select");
          if (!sel) return { found: false };
          const selOpt = sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
          return {
            found: true,
            value: String(sel.value),
            selectedText: selOpt ? (selOpt.textContent || "").trim() : null,
            offeredValues: [...sel.options].map((o) => String(o.value)).filter(Boolean),
            // every option, with the element it sits in - so "plain, outside every optgroup" and
            // "offered exactly once" are measurable rather than inferred
            options: [...sel.options].map((o) => ({ value: String(o.value), text: (o.textContent || "").trim(),
              inGroup: o.parentElement?.tagName === "OPTGROUP", group: o.parentElement?.tagName === "OPTGROUP" ? o.parentElement.label : null })),
            groups: [...sel.querySelectorAll("optgroup")].map((g) => ({
              label: g.label,
              options: [...g.querySelectorAll("option")].map((o) => ({ value: String(o.value), text: (o.textContent || "").trim() })),
            })),
          };
        });
        const waitForCostHeadOptions = (id) => fpage.waitForFunction((want) => {
          const lab = [...document.querySelectorAll("label")].find((l) => /Cost head/i.test(l.textContent || ""));
          const sel = lab?.querySelector("select");
          return !!sel && [...sel.options].some((o) => String(o.value) === want);
        }, String(id), { timeout: 15000 }).catch(() => null);
        await fpage.goto(`${BASE}/finance`, { waitUntil: "domcontentloaded" });
        await waitForCostHeadOptions(rsub1);
        await fpage.waitForTimeout(500);
        const shape = await readCostHeadSelect();

        // 1. The group exists, and it carries BOTH the head-and-everything-under-it option and the
        //    two subheads. Matched on ID, never on label text - a CSS text-transform or a stray
        //    glyph in a label has produced false product failures on this project more than once.
        const grp = (shape.groups ?? []).find((g) => (g.options ?? []).some((o) => o.value === String(rhead)));
        const grpValues = grp ? grp.options.map((o) => o.value) : [];
        ok("QA-2747: the RENDERED Cost head filter groups a head with its subheads - the head's own id and both subhead ids are all offered inside one optgroup",
          !!grp && grpValues.includes(String(rhead)) && grpValues.includes(String(rsub1)) && grpValues.includes(String(rsub2)),
          JSON.stringify({ found: shape.found, group: grp ? grp.label : null, grpValues, want: [rhead, rsub1, rsub2].map(String) }));

        // 2. TOTAL COVERAGE, not a sample. Every LIVE subhead the master list knows about must be
        //    offered, whatever its head's state (QA-2754 - the orphan group serves the ones under a
        //    retired head). This is the arm the checker's probe effectively ran
        //    when it read "2 of 16 live subheads offered" - a sampled assertion would have missed it.
        const cats = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
        const pid = (c) => String(c?.parent?._id ?? c?.parent ?? "");
        // QA-2754: EVERY live subhead - whether its head is active or retired. The earlier
        // `activeById.has(parent)` condition excluded exactly the subheads the orphan group serves.
        const wantSubs = cats
          .filter((c) => c.active !== false && pid(c))
          .map((c) => String(c._id));
        const offered = new Set(shape.offeredValues ?? []);
        const missing = wantSubs.filter((id) => !offered.has(id));
        ok("QA-2747: EVERY live subhead the master list knows is offered by the rendered filter - counted, not sampled",
          wantSubs.length > 0 && missing.length === 0,
          JSON.stringify({ liveSubheads: wantSubs.length, offered: offered.size, missing: missing.length }));

        // 3. QA-2754: the retired head's live subhead is offered, and offered in a group of its own -
        //    never inside a group labelled with the retired head, which the control does not offer.
        const orphanGrp = (shape.groups ?? []).find((g) => (g.options ?? []).some((o) => o.value === String(osub)));
        const inRetiredHeadGrp = !!orphanGrp && (orphanGrp.options ?? []).some((o) => o.value === String(ohead));
        ok("QA-2754: a live subhead whose head is RETIRED is still offered by the rendered filter, in a group that does not offer the retired head",
          !!osub && offered.has(String(osub)) && !!orphanGrp && !inRetiredHeadGrp,
          JSON.stringify({ offered: offered.has(String(osub)), group: orphanGrp ? orphanGrp.label : null, inRetiredHeadGrp }));

        // ---- QA-2756, cycle 4: one arm per remaining behaviour of the finance/page.tsx hunk
        // (B-numbers are qa/debug/qa-cost-head-filter-no-subheads-cycle3.md §2.2; B13-B16 were added
        // by re-deriving the hunk in cycle 4). Every match is by id; the label arms compare text only
        // for the option already located by id.
        const RHEAD_NAME = `ZZ Rendered Head ${cs2}`;
        const RSUB1_NAME = `ZZ Rendered Salary ${cs2}`;
        const opts = shape.options ?? [];
        const optsOf = (id) => opts.filter((o) => o.value === String(id));

        // B2 (isolated): the head's group holds ONLY that head and its OWN subheads - `subsOfHead`
        // matches on the head id. Arm 1 only checks presence, so "every subhead under every head" passed it.
        const ownIds = new Set([String(rhead), ...cats.filter((c) => pid(c) === String(rhead)).map((c) => String(c._id))]);
        const strangers = grpValues.filter((v) => !ownIds.has(v));
        ok("QA-2756/B2: the head's optgroup offers ONLY that head and its own subheads - no subhead of another head rides in",
          !!grp && strangers.length === 0, JSON.stringify({ group: grp ? grp.label : null, size: grpValues.length, strangers: strangers.length }));

        // B5: a head with NO subheads is still offered - once, as a plain option outside every optgroup.
        const plainOpts = optsOf(rplain);
        const approvedLabelOpt = optsOf(approvedLabelId);
        const rejectedLabelOpt = optsOf(rejectedLabelId);
        ok("QA-2756: an Approved active head has its exact bare name and a Rejected active head has the exact rejected marker",
          labelSignoffs.every((r) => r.status === 200 && r.after === r.decision && r.active === true)
            && approvedLabelOpt.length === 1 && approvedLabelOpt[0].text === approvedLabelName
            && rejectedLabelOpt.length === 1 && rejectedLabelOpt[0].text === `${rejectedLabelName} (rejected)`,
          JSON.stringify({ approved: approvedLabelOpt.map((o) => o.text), rejected: rejectedLabelOpt.map((o) => o.text) }));
        ok("QA-2756/B5: a head with NO subheads is still offered by the rendered filter - exactly once, as a plain option outside every optgroup",
          !!rplain && plainOpts.length === 1 && plainOpts[0].inGroup === false,
          JSON.stringify({ count: plainOpts.length, inGroup: plainOpts.map((o) => o.inGroup), groups: plainOpts.map((o) => o.group) }));

        // B4: the head's own option inside its group reads "All of <head name>".
        const allOf = grp ? grp.options.find((o) => o.value === String(rhead)) : null;
        ok('QA-2756/B4: the head\'s own option inside its group reads "All of <head name>"',
          !!allOf && allOf.text === `All of ${RHEAD_NAME} (not approved)`, JSON.stringify({ text: allOf ? allOf.text : null, want: `All of ${RHEAD_NAME} (not approved)` }));

        // B15 (added in cycle 4): the optgroup is labelled with the head's name - it is how a reader
        // knows which head a subhead belongs to.
        ok("QA-2756/B15: the head's optgroup is labelled with the head's own name",
          !!grp && grp.label === `${RHEAD_NAME} (not approved)`, JSON.stringify({ label: grp ? grp.label : null, want: `${RHEAD_NAME} (not approved)` }));

        // B13: approval and operational state are independent. These LIVE Pending rows need
        // their complete not-approved labels and must not acquire an inactive marker.
        const sub1Opt = optsOf(rsub1)[0];
        ok('QA-2756/B13: a LIVE Pending head and subhead have exact not-approved labels without an inactive suffix',
          !!sub1Opt && sub1Opt.text === `${RSUB1_NAME} (not approved)` && plainOpts.length > 0 && plainOpts[0].text === `${RPLAIN_NAME} (not approved)`,
          JSON.stringify({ sub: sub1Opt ? sub1Opt.text : null, plain: plainOpts[0] ? plainOpts[0].text : null }));

        // B14 (added in cycle 4): a subhead under a LIVE head is offered exactly once - the orphan group
        // (`!costHeads.some(...)`) must not repeat it.
        const sub1Opts = optsOf(rsub1);
        ok("QA-2756/B14: a subhead under a LIVE head is offered exactly once - the orphan group does not repeat it",
          sub1Opts.length === 1,
          JSON.stringify({ count: sub1Opts.length, groups: sub1Opts.map((o) => o.group) }));

        // B16 (added in cycle 4): the orphan group says why it exists.
        ok('QA-2756/B16: the group holding a retired head\'s live subheads is labelled as such ("... head has been retired")',
          !!orphanGrp && /head has been retired/i.test(orphanGrp.label || ""), JSON.stringify({ label: orphanGrp ? orphanGrp.label : null }));

        // B6: a RETIRED head that is not the current selection is not offered anywhere.
        ok("QA-2756/B6: a RETIRED head is NOT offered by the rendered filter when it is not the selected value",
          !!ohead && optsOf(ohead).length === 0, JSON.stringify({ count: optsOf(ohead).length, groups: optsOf(ohead).map((o) => o.group) }));

        // B7: a RETIRED subhead under a LIVE head is not offered anywhere.
        ok("QA-2756/B7: a RETIRED subhead under a LIVE head is NOT offered by the rendered filter",
          !!rretsub && optsOf(rretsub).length === 0, JSON.stringify({ count: optsOf(rretsub).length, groups: optsOf(rretsub).map((o) => o.group) }));

        // B19 (cycle 5, found by re-enumerating the hunk): `orphanSubs` is drawn from offeredCats, so a
        // RETIRED subhead under a RETIRED head is not offered when it is not the selection. B7 covers the
        // retired subhead under a LIVE head (the subsOfHead path) and cannot see this one.
        ok("QA-2767/B19: a RETIRED subhead under a RETIRED head is NOT offered by the rendered filter when it is not the selected value",
          !!oretsub && optsOf(oretsub).length === 0, JSON.stringify({ count: optsOf(oretsub).length, groups: optsOf(oretsub).map((o) => o.group) }));

        // B12: choosing a subhead THROUGH THE CONTROL puts `category=<its id>` in the URL - the link
        // that gets sent to somebody carries the filter (QA-2552).
        const costSel = fpage.locator("label").filter({ hasText: /Cost head/i }).locator("select").first();
        let picked = null;
        try { picked = await costSel.selectOption(String(rsub1), { timeout: 10000 }); } catch (e) { picked = `ERR ${String(e?.message || e).slice(0, 120)}`; }
        await fpage.waitForURL((u) => new URL(String(u)).searchParams.get("category") === String(rsub1), { timeout: 10000 }).catch(() => null);
        const urlCat = new URL(fpage.url()).searchParams.get("category");
        ok("QA-2756/B12: choosing a subhead in the rendered Cost head filter puts category=<that subhead's id> in the URL",
          urlCat === String(rsub1), JSON.stringify({ picked, urlCat, want: String(rsub1) }));

        // B8 + B9 (QA-2756): a link to a RETIRED head still shows that head selected (QA-2518), and
        // the selected option says it is inactive.
        await fpage.goto(`${BASE}/finance?category=${ohead}`, { waitUntil: "domcontentloaded" });
        await waitForCostHeadOptions(rsub1);
        await fpage.waitForTimeout(500);
        const linked = await readCostHeadSelect();
        ok("QA-2756/B8: /finance?category=<RETIRED head> still shows that head as the select's value",
          linked.found === true && linked.value === String(ohead), JSON.stringify({ found: linked.found, value: linked.value, want: String(ohead) }));
        ok('QA-2756/B9: ...and the selected option for that retired head carries " (inactive)"',
          linked.found === true && linked.value === String(ohead) && /\(inactive\)$/.test(linked.selectedText || ""),
          JSON.stringify({ value: linked.value, selectedText: linked.selectedText }));

        // QA-2767 (cycle-4 checker): B9 reads the "All of" option only. catLabel() is called at four
        // more places, and each was replaceable by the bare name with every arm green. One arm per
        // call site, each on a link to a retired row of the shape that call site renders. The option
        // (or group) is always located by ID first; only its text/label is then compared.
        const selOpt = (read, id) => (read.options ?? []).find((o) => o.value === String(id)) ?? null;
        const endsInactive = (s) => typeof s === "string" && / \(inactive\)$/.test(s);

        // (a) the head OPTGROUP label - `label={catLabel(h)}` - for a selected retired head WITH a subhead (ohead/osub).
        const aOpt = selOpt(linked, ohead);
        ok('QA-2767/a: /finance?category=<RETIRED head WITH a subhead> labels that head\'s optgroup with " (inactive)"',
          linked.found === true && linked.value === String(ohead) && !!aOpt && aOpt.inGroup === true && endsInactive(aOpt.group)
            && aOpt.group === `ZZ Retired Head ${cs2} (not approved) (inactive)`
            && aOpt.text === `All of ZZ Retired Head ${cs2} (not approved) (inactive)`
            && (linked.groups ?? []).some((g) => g.label === aOpt.group && (g.options ?? []).some((o) => o.value === String(osub))),
          JSON.stringify({ value: linked.value === String(ohead), inGroup: aOpt ? aOpt.inGroup : null, group: aOpt ? aOpt.group : null }));

        // (b) the PLAIN option - `{catLabel(h)}` in the no-subheads branch - for a selected retired plain head.
        await fpage.goto(`${BASE}/finance?category=${rretplain}`, { waitUntil: "domcontentloaded" });
        await waitForCostHeadOptions(rsub1);
        await fpage.waitForTimeout(500);
        const linkedB = await readCostHeadSelect();
        const bOpt = selOpt(linkedB, rretplain);
        ok('QA-2767/b: /finance?category=<RETIRED head with NO subheads> selects it as a plain option whose text ends " (inactive)"',
          linkedB.found === true && linkedB.value === String(rretplain) && !!bOpt && bOpt.inGroup === false
            && endsInactive(linkedB.selectedText) && endsInactive(bOpt.text)
            && linkedB.selectedText === `ZZ Retired Plain ${cs2} (not approved) (inactive)`
            && bOpt.text === `ZZ Retired Plain ${cs2} (not approved) (inactive)`,
          JSON.stringify({ value: linkedB.value === String(rretplain), inGroup: bOpt ? bOpt.inGroup : null, selectedText: linkedB.selectedText }));

        // (c) the SUBHEAD option inside a head group - `{catLabel(s)}` - for a selected retired subhead under a live head.
        await fpage.goto(`${BASE}/finance?category=${rretsub}`, { waitUntil: "domcontentloaded" });
        await waitForCostHeadOptions(rsub1);
        await fpage.waitForTimeout(500);
        const linkedC = await readCostHeadSelect();
        const cOpt = selOpt(linkedC, rretsub);
        ok('QA-2767/c: /finance?category=<RETIRED subhead under a live head> selects it inside that head\'s group, text ending " (inactive)"',
          linkedC.found === true && linkedC.value === String(rretsub) && !!cOpt && cOpt.group === `${RHEAD_NAME} (not approved)`
            && endsInactive(linkedC.selectedText) && endsInactive(cOpt.text)
            && linkedC.selectedText === `ZZ Retired Sub ${cs2} (not approved) (inactive)`
            && cOpt.text === `ZZ Retired Sub ${cs2} (not approved) (inactive)`,
          JSON.stringify({ value: linkedC.value === String(rretsub), group: cOpt ? cOpt.group : null, selectedText: linkedC.selectedText }));

        // (d) the ORPHAN option - `{catLabel(s)}` in the retired-head group - for a selected retired subhead under a retired head.
        await fpage.goto(`${BASE}/finance?category=${oretsub}`, { waitUntil: "domcontentloaded" });
        await waitForCostHeadOptions(rsub1);
        await fpage.waitForTimeout(500);
        const linkedD = await readCostHeadSelect();
        const dOpt = selOpt(linkedD, oretsub);
        ok('QA-2767/d: /finance?category=<RETIRED subhead under a RETIRED head> selects it in the orphan group, text ending " (inactive)"',
          linkedD.found === true && linkedD.value === String(oretsub) && !!dOpt && /head has been retired/i.test(dOpt.group || "")
            && endsInactive(linkedD.selectedText) && endsInactive(dOpt.text)
            && linkedD.selectedText === `ZZ Orphan Retired Sub ${cs2} (not approved) (inactive)`
            && dOpt.text === `ZZ Orphan Retired Sub ${cs2} (not approved) (inactive)`,
          JSON.stringify({ value: linkedD.value === String(oretsub), group: dOpt ? dOpt.group : null, selectedText: linkedD.selectedText }));
        for (const [id, name, approval, expected] of [
          [approvedLabelId, approvedLabelName, "Approved", `${approvedLabelName} (inactive)`],
          [rejectedLabelId, rejectedLabelName, "Rejected", `${rejectedLabelName} (rejected) (inactive)`],
        ]) {
          const retired = id ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${id}`, { active: false }) : { status: 0 };
          const raw = id ? await rawCategories.findOne({ _id: new ObjectId(String(id)) }, { maxTimeMS: 5000 }) : null;
          await fpage.goto(`${BASE}/finance?category=${id}`, { waitUntil: "domcontentloaded" });
          await waitForCostHeadOptions(id);
          const retiredShape = await readCostHeadSelect();
          const option = selOpt(retiredShape, id);
          ok(`QA-2767: selected retired ${approval} head retains its complete approval/inactive label`,
            retired.status === 200 && raw?.name === name && raw.approval_status === approval && raw.active === false
              && retiredShape.found === true && retiredShape.value === String(id) && !!option && option.inGroup === false
              && option.text === expected && retiredShape.selectedText === expected,
            JSON.stringify({ approval: raw?.approval_status, active: raw?.active, value: retiredShape.value,
              text: retiredShape.selectedText, expected }));
        }
      }
    }

    await fctx.close();
  }
}



await browser.close();
}

// ---- QA-2796 (S2, Umesh's 2026-09-20 recording): neither the bulk-assign door nor the single
// roster-add door may show a user the raw Mongo E11000 driver text on a duplicate-key collision.
//
// Both doors' own preconditions (addMemberChecked's `existing` / `droppedHere` reads, rules.ts:669
// and :688) already refuse an ordinary duplicate with a friendly HttpError before Mongo is ever
// asked to write — so E11000 itself can only reach `BatchMember.create` (rules.ts:872) through the
// genuine TOCTOU race those preconditions cannot close: two requests whose precondition READ both
// land before either request's WRITE commits, same as two operators clicking Assign on the same
// candidate at once. This block reproduces that race for real, on both doors, by firing several
// concurrent identical requests rather than asserting on the translator function in isolation —
// the translator is only correct if the actual HTTP response it produces is clean.
{
  const raceStamp = stamp("q2796");
  const raceProg = (await req(admin, "POST", "/api/programs", { code: raceStamp, name: "QA2796 Prog " + raceStamp, trainer_skill: "Skill" + raceStamp }, 201)).data.item;
  const raceLoc = (await req(admin, "POST", "/api/locations", { code: "L" + raceStamp, name: "QA2796 Loc " + raceStamp, approval_status: "Approved", operational_status: "Active", city: "Jaipur" }, 201)).data.item;
  const raceRoom = (await req(admin, "POST", `/api/locations/${raceLoc._id}/rooms`, { name: "CR-" + raceStamp, type: "Classroom" }, 201)).data.item;
  const raceTrainer = (await req(admin, "POST", "/api/trainers", { name: "QA2796 Trainer " + raceStamp, phone: phone("9"), skills: ["Skill" + raceStamp] }, 201)).data.item;
  const raceBatch = (await req(admin, "POST", "/api/batches", { location: raceLoc._id, program: raceProg._id, trainer: raceTrainer._id, room: raceRoom._id, planned_start: today(), target_size: 10 }, 201)).data.item;

  const driverTextRx = /E11000|duplicate key error|collection:\s*\S|ndex:\s*\S|ObjectId\(/i;
  const dupKeyPhraseRx = /combination already exists|is already in use/i;
  // The loop below must recognise "the race actually hit BatchMember.create's unique-index collision"
  // WITHOUT assuming the translator did its job — otherwise a mutant that breaks the translator also
  // breaks the loop's own ability to notice the branch fired, and it burns all its retries reporting
  // "never observed the dup-key branch" instead of failing on the one assertion that matters. Raw
  // driver text is exactly as valid a "we hit it" signal as the translated phrase.
  const dupKeyOccurredRx = /combination already exists|is already in use|E11000|duplicate key error/i;
  const N = 20;

  // N concurrent identical requests for the SAME (batch, candidate) pair produce TWO legitimate
  // outcomes, not one: most lose the race and are refused by addMemberChecked's own precondition
  // ("Candidate already active in batch ...", rules.ts:671) before Mongo is ever asked to write; a
  // genuine minority reach BatchMember.create at the same instant and collide on the unique index —
  // the E11000 path this unit exists to fix. Which outcome a given attempt produces is real
  // scheduler timing, not something this script controls, so a single attempt at N=20 is not always
  // enough to observe the E11000 branch (measured live: one run raced 3-for-3 into the E11000
  // branch, the next raced 0-for-10 — all nine that run lost to the precondition instead). Retrying
  // with a FRESH candidate each attempt (so the precondition state resets) makes the observation
  // reliable without pretending the race itself is deterministic — the same shape CLAUDE.md's own
  // claim.mjs --selftest race documents ("a smoke test... its power is measured, not assumed").
  async function raceUntilDupKey(label, mkCand, fire, maxAttempts = 6) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const cand = await mkCand(attempt);
      const results = await Promise.all(Array.from({ length: N }, () => fire(cand)));
      const failMsgs = results
        .flatMap((r) => (r.data?.results ? r.data.results.filter((row) => !row.ok).map((row) => String(row.error ?? "")) : r.status >= 400 ? [String(r.data?.error ?? "")] : []));
      if (failMsgs.some((m) => dupKeyOccurredRx.test(m))) return { attempt, failMsgs };
      if (attempt === maxAttempts) {
        ok(`QA-2796/${label} setup: the E11000 race fired at least once in ${maxAttempts} attempts (${N} concurrent requests each)`,
          false, `never observed the dup-key branch — last attempt's messages: ${JSON.stringify(failMsgs.slice(0, 5))}`);
        return { attempt, failMsgs };
      }
    }
  }

  // ---- bulk door: POST /api/candidates/assign, per-candidate {ok:false, error} shape ----
  const bulkRace = await raceUntilDupKey("bulk",
    (attempt) => req(admin, "POST", "/api/candidates", { name: `QA2796 Bulk Race ${attempt} ${raceStamp}`, phone: phone("77" + attempt), location: raceLoc._id, program: raceProg._id }, 201).then((r) => r.data.item),
    (cand) => req(admin, "POST", "/api/candidates/assign", { batch: raceBatch._id, candidate_ids: [cand._id] }));
  if (bulkRace.failMsgs.some((m) => dupKeyOccurredRx.test(m))) {
    const bulkMsgs = bulkRace.failMsgs;
    ok("QA-2796/bulk: the bulk-assign door's duplicate-key failure carries no raw Mongo driver text",
      bulkMsgs.every((m) => !driverTextRx.test(m)), JSON.stringify(bulkMsgs.slice(0, 5)));
    // A weaker "non-empty, no bare code" check would stay green over the raw driver-text leak too
    // (that string is non-empty and carries no Rule/DEC/QA code) — the QA-2470 shape this manifest
    // must not repeat. This asserts the PRESENCE of the translated phrasing, not just the absence.
    ok("QA-2796/bulk: every failure — precondition refusal AND E11000 collision alike — reads as an actionable 'already ...' sentence",
      bulkMsgs.every((m) => /already (in use|exists|active)/i.test(m)),
      JSON.stringify(bulkMsgs.slice(0, 5)));
    // The two checks above are not enough on their own: a message garbled by the OLD index-name
    // regex ("That batch 1 candidate is already in use.", the pre-fix `batch_1_candidate_1` mis-
    // split) carries no driver text and still matches "already in use" — it would pass both checks
    // while still being unreadable, which is exactly the defect this unit fixes. Isolate the
    // dup-key-translated messages specifically (excluding the addMemberChecked precondition's own
    // "already active in batch ..." refusal, a different and already-correct message) and assert
    // they carry no stray digit — the tell-tale of an index-name split gone wrong, since a batch's
    // OWN code (e.g. "L...-01") never appears in this particular translated sentence — and that
    // they actually NAME the candidate, not a mangled fragment of the index name.
    const bulkDupKeyMsgs = bulkMsgs.filter((m) => dupKeyPhraseRx.test(m));
    ok("QA-2796/bulk setup: at least one raced failure is the dup-key TRANSLATED message (not only the precondition refusal or the raw leak)",
      bulkDupKeyMsgs.length > 0, JSON.stringify(bulkMsgs.slice(0, 5)));
    ok("QA-2796/bulk: the dup-key message names the field(s) correctly — no stray digit from a mis-split compound index name",
      bulkDupKeyMsgs.every((m) => !/\d/.test(m) && /candidate/i.test(m)),
      JSON.stringify(bulkDupKeyMsgs.slice(0, 5)));
  }

  // ---- single door: POST /api/batches/[id]/members, top-level apiHandler 409 shape ----
  const singleRace = await raceUntilDupKey("single",
    (attempt) => req(admin, "POST", "/api/candidates", { name: `QA2796 Single Race ${attempt} ${raceStamp}`, phone: phone("78" + attempt), location: raceLoc._id, program: raceProg._id }, 201).then((r) => r.data.item),
    (cand) => req(admin, "POST", `/api/batches/${raceBatch._id}/members`, { candidate: cand._id }));
  if (singleRace.failMsgs.some((m) => dupKeyOccurredRx.test(m))) {
    const singleMsgs = singleRace.failMsgs;
    ok("QA-2796/single: the single-add door's duplicate-key failure carries no raw Mongo driver text",
      singleMsgs.every((m) => !driverTextRx.test(m)), JSON.stringify(singleMsgs.slice(0, 5)));
    ok("QA-2796/single: every failure — precondition refusal AND E11000 collision alike — reads as an actionable 'already ...' sentence",
      singleMsgs.every((m) => /already (in use|exists|active)/i.test(m)),
      JSON.stringify(singleMsgs.slice(0, 5)));
    const singleDupKeyMsgs = singleMsgs.filter((m) => dupKeyPhraseRx.test(m));
    ok("QA-2796/single setup: at least one raced failure is the dup-key TRANSLATED message (not only the precondition refusal or the raw leak)",
      singleDupKeyMsgs.length > 0, JSON.stringify(singleMsgs.slice(0, 5)));
    ok("QA-2796/single: the dup-key message names the field(s) correctly — no stray digit from a mis-split compound index name",
      singleDupKeyMsgs.every((m) => !/\d/.test(m) && /candidate/i.test(m)),
      JSON.stringify(singleDupKeyMsgs.slice(0, 5)));
  }
}

await rawClient.close();
finish();
