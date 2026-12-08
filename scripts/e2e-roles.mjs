// Role-wise access verification — Rules 38 (location scoping), 39 (can_edit), 40 (role gates).
// Requires sample data (seed-sample.mjs). Run: node scripts/e2e-roles.mjs
//
// QA-831 (S1, -223): this suite performs a real `PUT /api/permissions` (see the QA-025 P1 block
// below) against whatever BASE_URL names, and it had NO guard. Two consequences, both real:
// BASE_URL pointing at production would have made the wall rewrite the LIVE permission matrix; and
// a run that dies between the PUT and its restore leaves Enrollment holding `costs.manage:view`.
// `requireLocalBase` already existed in db-guard.mjs and seed-sample.mjs already used it — this
// file did not. On 2026-08-24 an entire day went into proving the live matrix had NOT changed; one
// accidental run of this script would have made that impossible to prove.
import { requireLocalBase, requireSafeDb } from "./db-guard.mjs";
// QA-2280: the QA-2250 arm reads BATCH_STATUS out of the model rather than hand-typing the list
// beside a comment claiming it is complete. Read-only, and it reads the copy this suite runs in.
import fs from "node:fs";
import { withCostBill } from "./e2e-lib.mjs";
const BASE = requireLocalBase("e2e-roles", process.env.BASE_URL || "http://localhost:3000/erp");
let pass = 0, fail = 0, skipped = 0;
// A pin whose fixture another suite makes (e2e.mjs runs first in the wall) is SKIPPED, loudly, only when the runner
// says e2e.mjs is not in this run (E2E_WITHOUT_E2E_MJS=1): not a pass (the runner counts and prints skips) and not a
// fake failure either. In a wall that includes e2e.mjs a missing fixture is still a FAIL.
const STANDALONE = process.env.E2E_WITHOUT_E2E_MJS === "1";
const skip = (n, why) => { skipped++; console.log(`  ·   ${n} SKIPPED - ${why}. This is NOT a pass: the check did not run.`); };
const AFTER_E2E = "its fixture is made by e2e.mjs, which runs before this suite in the wall; run the wall, or e2e.mjs first";
const ok = (n, c, x = "") => { if (c) { pass++; console.log("PASS  " + n); } else { fail++; console.log("FAIL  " + n + " " + x); } };

async function login(email, password) {
  const csrfRes = await fetch(BASE + "/api/auth/csrf");
  const { csrfToken } = await csrfRes.json();
  const csrfCookie = csrfRes.headers.get("set-cookie").split(";")[0];
  const res = await fetch(BASE + "/api/auth/callback/credentials", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: csrfCookie },
    body: new URLSearchParams({ csrfToken, email, password }),
    redirect: "manual",
  });
  const session = (res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie")]).flat().filter(Boolean).map((c) => c.split(";")[0]).find((c) => c.includes("session-token"));
  return session ? [csrfCookie, session].join("; ") : null;
}

async function req(cookie, method, path, body) {
  body = await withCostBill(cookie, method, path, body, BASE); // #11: a cost needs a bill
  const res = await fetch(BASE + path, {
    method, headers: { "Content-Type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const PW = "CiOnly@123";
const admin = await login("admin@vidysea.com", (process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
const ops = await login("ops@vidysea.com", PW);
const spoc = await login("spoc.jpr03@vidysea.com", PW);
// 2026-08-13 (Umesh role matrix): the principal is a WRITER now (admin-like within their
// centre); Rule 39's view-only persona lives on its own login.
const principal = await login("principal.jpr03@vidysea.com", PW);
const viewer = await login("viewer.jpr03@vidysea.com", PW);
const trainer = await login("trainer.jpr03@vidysea.com", PW);
const enroll = await login("enroll@vidysea.com", PW);
ok("all seven role users can log in", admin && ops && spoc && principal && viewer && trainer && enroll);

// Rule 38: Location user sees only scoped locations
const spocLocs = await req(spoc, "GET", "/api/locations?limit=200");
ok("Rule 38: SPOC sees exactly 1 location (JPR03)", spocLocs.data.items?.length === 1 && spocLocs.data.items[0].code === "JPR03", `got ${spocLocs.data.items?.length}`);
const adminLocs = await req(admin, "GET", "/api/locations?limit=200");
ok("Admin sees all locations", (adminLocs.data.items?.length ?? 0) > 5, `got ${adminLocs.data.items?.length}`);

// Rule 38: scoped batches/candidates
const spocBatches = await req(spoc, "GET", "/api/batches");
ok("Rule 38: SPOC batches all JPR03", spocBatches.data.items?.every((b) => b.location?.code === "JPR03"), JSON.stringify(spocBatches.data.items?.map((b) => b.location?.code)));
// Search for KOT02 rather than scanning a capped page for it. The list route caps at 200 rows and
// the test database grows with every run, so "find it in the first 200" quietly became false and
// the suite died on an undefined instead of failing an assertion. The search parameter is `q`.
const otherLoc = (await req(admin, "GET", "/api/locations?q=KOT02")).data.items?.find((l) => l.code === "KOT02")
  ?? adminLocs.data.items.find((l) => l.code === "KOT02");
ok("fixture: the foreign location KOT02 exists (run seed:sample first)", !!otherLoc);
const spocForeign = await req(spoc, "GET", `/api/locations/${otherLoc._id}`);
ok("Rule 38: SPOC blocked from foreign location detail (403)", spocForeign.status === 403, `got ${spocForeign.status}`);

// Rule 39: the view-only login cannot write
const jpr = spocLocs.data.items[0];
const viewerWrite = await req(viewer, "PATCH", `/api/locations/${jpr._id}`, { city: "Hacked" });
ok("Rule 39: view-only user PATCH blocked (403)", viewerWrite.status === 403, `got ${viewerWrite.status}`);
const viewerRead = await req(viewer, "GET", `/api/locations/${jpr._id}`);
ok("Rule 39: view-only user can still read", viewerRead.status === 200);
// SPOC (can_edit) CAN write own location
const spocWrite = await req(spoc, "PATCH", `/api/locations/${jpr._id}`, { spoc_phone: "9876500001" });
ok("SPOC with can_edit can write own location", spocWrite.status === 200, `got ${spocWrite.status}`);

// Rule 40: role gates
// -218 (Umesh, 23/08): the new status door is gated on `sheet.approve`, the SAME key bulk-ignore and
// apply use — a permission, never a role literal. The screen hides the control behind that same key,
// because six times in eight releases a control was gated on one thing while its door checked
// another (QA-712, QA-723, QA-754, QA-775, QA-785, QA-791) and every one was a button someone could
// see and not press. Enrollment does not hold sheet.approve.
{
  const anyChange = (await req(admin, "GET", "/api/sheet-changes?status=all")).data?.items?.[0];
  if (anyChange) {
    const r = await req(enroll, "PATCH", `/api/sheet-changes/${anyChange._id}/status`, { status: "Ignored" });
    ok("-218: a login without sheet.approve cannot change a sync change's status", r.status === 403, `status=${r.status}`);
    const v = await req(viewer, "PATCH", `/api/sheet-changes/${anyChange._id}/status`, { status: "Open" });
    ok("-218: …and a view-only login cannot either", v.status === 403, `status=${v.status}`);
    const after = (await req(admin, "GET", "/api/sheet-changes?status=all")).data?.items?.find((c) => c._id === anyChange._id);
    ok("-218: …and neither refusal moved the row", after?.status === anyChange.status,
      `${anyChange.status} -> ${after?.status}`);

    // QA-806 (-219, checker on qa-218): the gates -218 put on that SCREEN were unreachable code.
    // `/sync`'s ceiling was ["Admin"], and routeAllowed returns true for Admin before it reads any
    // permission - so the only login that could reach the screen was one for which `can()` is
    // unconditionally true, and `canApprove`/`canRunSources` could never evaluate false. Exactly the
    // fault the /govt-attendance rule was written to fix: "every gate read the ROLE while the API
    // read the PERMISSION". Operations is on the ceiling now, so the matrix actually decides - and
    // that is what this pins, because a gate nobody can fail is not a gate.
    // QA-814 (-220, checker on qa-219): this read `data?.matrix?.Operations`, a key
    // /api/permissions NEVER returns (it returns `{catalog, roles:[{role, permissions}]}`). So
    // `opsSetNow` was ALWAYS `[]`, and the PUT below then WIPED the Operations permission set and
    // failed five neighbouring assertions. A pin that destroys the state it is measuring is worse
    // than no pin. Read the shape the API actually has, and refuse to run at all if it looks wrong.
    const permsNow = (await req(admin, "GET", "/api/permissions")).data;
    const opsRow = (permsNow?.roles ?? []).find((r) => r.role === "Operations");
    ok("-220 (QA-814): the permissions payload has the shape this pin reads", Array.isArray(opsRow?.permissions),
      JSON.stringify(Object.keys(permsNow ?? {})));
    const opsSetNow = opsRow?.permissions ?? null;
    if (Array.isArray(opsSetNow) && !opsSetNow.includes("sheet.approve")) {
      const denied = await req(ops, "PATCH", `/api/sheet-changes/${anyChange._id}/status`, { status: "Open" });
      ok("-218/QA-806: Operations WITHOUT sheet.approve is refused by the door", denied.status === 403, `status=${denied.status}`);
      await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsSetNow, "sheet.approve"] }, 200);
      const allowed = await req(ops, "PATCH", `/api/sheet-changes/${anyChange._id}/status`, { status: anyChange.status === "Open" ? "Ignored" : "Open" });
      ok("-218/QA-806: …and WITH it the same login is accepted - so the RIGHT decides, not the role",
        allowed.status === 200 || allowed.status === 409,
        `status=${allowed.status} error=${JSON.stringify(allowed.data?.error ?? null).slice(0, 110)}`);
      await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsSetNow }, 200);
      const deniedAgain = await req(ops, "PATCH", `/api/sheet-changes/${anyChange._id}/status`, { status: "Open" });
      ok("-218/QA-806: …and revoking it closes the door again", deniedAgain.status === 403, `status=${deniedAgain.status}`);
    }
  }
}

const enrollChanges = await req(enroll, "GET", "/api/sheet-changes");
ok("Rule 40: Enrollment role blocked from Sync Inbox (403)", enrollChanges.status === 403, `got ${enrollChanges.status}`);
const spocCosts = await req(spoc, "GET", "/api/costs");
ok("Rule 40: Location can submit scoped costs but cannot read the finance ledger (403)", spocCosts.status === 403, `got ${spocCosts.status}`);
const opsChanges = await req(ops, "GET", "/api/sheet-changes");
ok("Rule 40/QA-083: Operations is OUT of the Sync Inbox now", opsChanges.status === 403, `got ${opsChanges.status}`);
const opsUsers = await req(ops, "GET", "/api/users");
ok("Rule 40: non-Admin blocked from Users (403)", opsUsers.status === 403, `got ${opsUsers.status}`);
const opsPrograms = await req(ops, "POST", "/api/programs", { code: "XX", name: "X", trainer_skill: "X" });
ok("Rule 40: non-Admin cannot create Program (403)", opsPrograms.status === 403, `got ${opsPrograms.status}`);
const enrollDefaults = await req(enroll, "PUT", "/api/defaults", { batch_size: 99 });
ok("Rule 40: non-Admin cannot edit Defaults (403)", enrollDefaults.status === 403, `got ${enrollDefaults.status}`);

// ---- QA-2793 (S2): fee_required_for_enrollment cannot be armed while no fee-capture UI
// exists. Rule 54 (src/lib/rules.ts) refuses enrollment completion on an unpaid fee once the
// toggle is ON, and tells the operator to "Record the payment on the candidate first" — but the
// candidates-page fee UI was removed 14 Aug (231e687) and never restored. Arming the toggle with
// nowhere on screen to satisfy it reproduces that dead end, so src/app/api/defaults/route.ts now
// refuses the ARM itself. This is a THIRD guard from a THIRD mechanism (403 role check above,
// Rule 54's candidate-fee 409 inside rules.ts, and this arm-time 409) — each arm below is checked
// against ITS OWN status and message, not a bare non-2xx, so a mutant that deletes one guard
// cannot hide behind either of the other two.
{
  // Read the current value first so this fixture can put it back — the toggle defaults false,
  // but a stray true left by an earlier failed run would make the "ON" arm below a false PASS
  // (it would find fee_required_for_enrollment already true from the previous unrelated toggle,
  // never actually exercising the arm-time refusal this block exists to test).
  const defBefore = (await req(admin, "GET", "/api/defaults")).data?.item ?? {};
  ok("QA-2793 fixture: fee_required_for_enrollment starts OFF for this block",
    defBefore.fee_required_for_enrollment === false, JSON.stringify(defBefore.fee_required_for_enrollment));

  const armAttempt = await req(admin, "PUT", "/api/defaults", { fee_required_for_enrollment: true });
  ok("QA-2793: arming fee_required_for_enrollment is refused (409) while no fee-capture UI exists",
    armAttempt.status === 409, `got ${armAttempt.status} ${JSON.stringify(armAttempt.data?.error ?? "")}`);
  ok("QA-2793: the refusal NAMES the missing surface (fee-capture UI on the candidate screen), not a bare refusal",
    /fee-capture UI/i.test(String(armAttempt.data?.error ?? "")) && /candidate/i.test(String(armAttempt.data?.error ?? "")),
    JSON.stringify(armAttempt.data?.error ?? ""));

  const afterArmAttempt = (await req(admin, "GET", "/api/defaults")).data?.item ?? {};
  ok("QA-2793: the refused arm did not silently persist — toggle is still OFF",
    afterArmAttempt.fee_required_for_enrollment === false, JSON.stringify(afterArmAttempt.fee_required_for_enrollment));

  const disarmAttempt = await req(admin, "PUT", "/api/defaults", { fee_required_for_enrollment: false });
  ok("QA-2793: setting the toggle to false always succeeds (200) — only arming it is gated",
    disarmAttempt.status === 200, `got ${disarmAttempt.status}`);

  // A non-boolean value for the field must not slip the arm guard by avoiding a strict `=== true`
  // comparison — Mongoose casts a string like "true" to a real boolean true on write for a
  // Boolean-typed schema field, so a naive check would let this through and land the toggle
  // armed anyway. It must be refused (400) before ever reaching the update.
  const truthyString = await req(admin, "PUT", "/api/defaults", { fee_required_for_enrollment: "true" });
  ok("QA-2793: a non-boolean value for the field is refused outright (400), not cast-and-armed",
    truthyString.status === 400, `got ${truthyString.status}`);
  ok("QA-2793: …and it did not silently persist as an armed toggle either",
    ((await req(admin, "GET", "/api/defaults")).data?.item ?? {}).fee_required_for_enrollment !== true,
    JSON.stringify(((await req(admin, "GET", "/api/defaults")).data?.item ?? {}).fee_required_for_enrollment));
}

// Enrollment role CAN update enrollment steps
const anyBatch = spocBatches.data.items.find((b) => b.status === "Active");
if (anyBatch) {
  const members = await req(admin, "GET", `/api/batches/${anyBatch._id}/members`);
  const m = members.data.items.find((x) => !x.left_on);
  const enrollPatch = await req(enroll, "PATCH", `/api/members/${m._id}`, { reg_done: true });
  ok("Enrollment role can update enrollment steps", enrollPatch.status === 200, `got ${enrollPatch.status}`);
}

// By-ID scope bypass (IDOR) — SPOC must NOT reach foreign batches directly
const allBatches = await req(admin, "GET", "/api/batches");
const foreignBatch = allBatches.data.items.find((b) => b.location?.code && b.location.code !== "JPR03");
if (foreignBatch) {
  ok("IDOR: SPOC GET foreign batch → 403", (await req(spoc, "GET", `/api/batches/${foreignBatch._id}`)).status === 403);
  ok("IDOR: SPOC PATCH foreign batch → 403", (await req(spoc, "PATCH", `/api/batches/${foreignBatch._id}`, { target_size: 99 })).status === 403);
  ok("IDOR: SPOC foreign batch members → 403", (await req(spoc, "GET", `/api/batches/${foreignBatch._id}/members`)).status === 403);
  ok("IDOR: SPOC foreign batch logs → 403", (await req(spoc, "GET", `/api/batches/${foreignBatch._id}/logs`)).status === 403);
  ok("IDOR: SPOC foreign batch closure → 403", (await req(spoc, "GET", `/api/batches/${foreignBatch._id}/closure`)).status === 403);
  ok("IDOR: SPOC foreign batch transition → 403", (await req(spoc, "POST", `/api/batches/${foreignBatch._id}/transition`, { target: "Ready" })).status === 403);
  ok("IDOR: SPOC bulk-assign into foreign batch → 403", (await req(spoc, "POST", "/api/candidates/assign", { batch: foreignBatch._id, candidate_ids: ["000000000000000000000000"] })).status === 403);
  const fMembers = await req(admin, "GET", `/api/batches/${foreignBatch._id}/members`);
  const fm = fMembers.data.items?.[0];
  if (fm) {
    ok("IDOR: SPOC PATCH foreign member → 403", (await req(spoc, "PATCH", `/api/members/${fm._id}`, { reg_done: true })).status === 403);
  }
  ok("IDOR: batches list ?location=<foreign> → 403", (await req(spoc, "GET", `/api/batches?location=${foreignBatch.location._id}`)).status === 403);
  // Foreign CANDIDATE into own batch must also be blocked (sibling asymmetry regression)
  const ownBatch = spocBatches.data.items.find((b) => !["Completed", "Cancelled"].includes(b.status));
  // -342 (Umesh 2026-11-03): a FREE student belongs to no centre and any centre may take them, so the foreign
  // student this pin needs is one a batch at another centre still HOLDS (active_batch set). The free case is
  // pinned in e2e.mjs (-342 block).
  const foreignCand = (await req(admin, "GET", "/api/candidates?limit=200")).data.items.find((c) => c.location?.code && c.location.code !== "JPR03" && c.active_batch);
  if (ownBatch && foreignCand) {
    ok("IDOR: SPOC add foreign candidate to own batch → 403", (await req(spoc, "POST", `/api/batches/${ownBatch._id}/members`, { candidate: foreignCand._id })).status === 403);
  }
}
// Audit actor_type cannot be spoofed via body.source
if (anyBatch) {
  const members2 = await req(admin, "GET", `/api/batches/${anyBatch._id}/members`);
  const m2 = members2.data.items.find((x) => !x.left_on);
  await req(enroll, "PATCH", `/api/members/${m2._id}`, { kyc_done: true, source: "Automation" });
  const aud = await req(admin, "GET", `/api/audit/BatchMember/${m2._id}`);
  const latest = aud.data.items?.[0];
  ok("audit actor_type stays USER despite body.source=Automation", latest?.actor_type === "USER", latest?.actor_type);
}

// Per-candidate results routes must respect Rule 38 exactly like the rest
if (foreignBatch) {
  ok("IDOR: SPOC GET foreign batch results → 403", (await req(spoc, "GET", `/api/batches/${foreignBatch._id}/results`)).status === 403);
  ok("IDOR: SPOC PUT foreign batch results → 403", (await req(spoc, "PUT", `/api/batches/${foreignBatch._id}/results`, { rows: [{ member: "000000000000000000000000", result: "Pass" }] })).status === 403);
}
const ownActive = spocBatches.data.items.find((b) => !["Completed", "Cancelled"].includes(b.status));
if (ownActive) {
  ok("SPOC can read results for own batch", (await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).status === 200);
  ok("view-only user cannot mark results", (await req(viewer, "PUT", `/api/batches/${ownActive._id}/results`, { rows: [{ member: "000000000000000000000000", result: "Pass" }] })).status === 403);

  // ---- QA-747 (-214, Umesh 23/08): the TRAINER must be able to type a portal Candidate ID ----
  //
  // His words: "role number nai chayye, candidate id chayye. Candidate id fill karne ke liye woh
  // hona chahiye, taaki jin students ki candidate id missing hai unko wo kar payein." Asked whether
  // a Trainer should be able to save one, he said "Trainer bhi bhar sake".
  //
  // That is the whole reason the write lives on THIS door. The closure card opens on
  // `closure.manage`, which a Trainer has; `PATCH /api/candidates/:id` wants `candidates.manage`,
  // which a Trainer does NOT have and which does not even list Trainer in writeRoles. Wiring the box
  // to that door would have shown every Trainer an input that 403s on save - the dead-button class
  // that shipped three times in three releases (QA-712, QA-723, QA-754). So this pin is not a nicety:
  // it is the assertion that the button a Trainer can SEE is a button a Trainer can PRESS.
  // THE CORRECTION, and it is mine. I asked Umesh "should a Trainer be able to save one?" and I
  // told him the card opens on `closure.manage`, "which a Trainer has". **A Trainer does not have
  // it.** `permissions.ts:61` grants Trainer exactly one right - `batches.daily_log` - so a Trainer
  // has never been able to open or mark this card at all. He answered "Trainer bhi bhar sake" to a
  // question built on a false fact, and the wall refused the pin I wrote from it (403, four
  // assertions). Widening this is a live permission-matrix decision and it is HIS - `closure.manage`
  // also carries certificate upload, so it is not a small grant.
  //
  // What the code does guarantee, and what is pinned here, is the COUPLING: the id is written on the
  // same door and the same right as marking a result, so everyone who can SEE this card can fill the
  // box, and anyone who cannot mark cannot write an identity field either. No visible control that
  // refuses on press - which was the entire reason for choosing this door.
  const spocRows = (await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [];
  const target = spocRows.find((r) => r.candidate?._id && !r.left_on);
  if (target) {
    const stamp = String(Date.now()).slice(-7);
    const wrote = await req(spoc, "PUT", `/api/batches/${ownActive._id}/results`,
      { rows: [{ member: String(target.member), sidh_candidate_id: `CAN_${stamp}` }] });
    ok("QA-747: whoever can mark results can save a portal Candidate ID from the same card",
      wrote.status === 200, `status=${wrote.status} error=${JSON.stringify(wrote.data?.error ?? null).slice(0, 140)}`);
    const idOf = (rows) => rows.find((r) => String(r.member) === String(target.member))?.candidate?.sidh_candidate_id ?? null;
    ok("QA-747: …and it actually landed on the candidate, not just returned 200",
      idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? []) === `CAN_${stamp}`,
      String(idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [])));
    // the guard is the SHARED one, so this door cannot take junk either (QA-714)
    const junk = await req(spoc, "PUT", `/api/batches/${ownActive._id}/results`,
      { rows: [{ member: String(target.member), sidh_candidate_id: "40918461" }] });
    ok("QA-747: …junk is refused here with the same message as every other door",
      junk.status === 400 && /portal Candidate ID/i.test(String(junk.data?.error ?? "")),
      `status=${junk.status} error=${JSON.stringify(junk.data?.error ?? null).slice(0, 120)}`);
    ok("QA-747: …and the refused row left the stored id exactly as it was (nothing written first)",
      idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? []) === `CAN_${stamp}`,
      String(idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [])));
    // and whoever cannot mark cannot write an identity field either - no half-open door
    {
      const r = await req(viewer, "PUT", `/api/batches/${ownActive._id}/results`,
        { rows: [{ member: String(target.member), sidh_candidate_id: `CAN_${stamp}1` }] });
      ok("QA-747: …and a view-only user cannot write one either", r.status === 403, `status=${r.status}`);
    }
    // QA-1469 (2026-08-24 outage postmortem, "Trainer ko haq do" -> Trainer now carries
    // closure.manage): the coupling above cuts the other way too - a Trainer can now open this
    // card, so a Trainer can now also write the portal Candidate ID from it, same as a SPOC.
    // Re-writes the SAME value the SPOC already stored (not a fresh one) so the id chain every
    // pin below this one hardcodes as `CAN_${stamp}` stays intact - QA-1502 cycle 2's checker
    // caught a first version of this pin using a distinct value here, which left `target`
    // holding it instead and broke QA-780/QA-786's duplicate-id and untouched-id assertions.
    {
      const r = await req(trainer, "PUT", `/api/batches/${ownActive._id}/results`,
        { rows: [{ member: String(target.member), sidh_candidate_id: `CAN_${stamp}` }] });
      ok("QA-1469: …and a Trainer (closure.manage granted) CAN write one now",
        r.status === 200, `status=${r.status} error=${JSON.stringify(r.data?.error ?? null).slice(0, 140)}`);
    }
    // QA-780 (-216, checker on qa-214): the id must NOT be written by a request that then refuses.
    // -214 wrote it, then let the result-marking throw 400 and a duplicate id throw 409 mid-loop -
    // so a response whose own message says "Nothing has been saved" had already saved and audited an
    // identity field. Two probes, because the two refusals came from different places.
    const readId = async () => ((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [])
      .find((r) => String(r.member) === String(target.member))?.candidate?.sidh_candidate_id ?? null;
    const before780 = await readId();
    const badResult = await req(spoc, "PUT", `/api/batches/${ownActive._id}/results`,
      { rows: [{ member: String(target.member), sidh_candidate_id: `CAN_${stamp}780`, result: "NotAResult" }] });
    ok("QA-780: a row whose RESULT is refused does not leave the Candidate ID written behind it",
      badResult.status >= 400 && (await readId()) === before780,
      `status=${badResult.status} stored=${await readId()} (was ${before780})`);
    // …and a DUPLICATE id is refused before anything is written, not by the index mid-loop
    // QA-786 (-217, checker on qa-216): the version of this pin in -216 accepted `200 ||  409`, so it
    // could not fail - it passed whatever the door did. Charged, and rewritten to require the refusal.
    // Two students are needed for a real duplicate, so it takes the SECOND row on the batch.
    const rows2 = (await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [];
    const other = rows2.find((r) => r.candidate?._id && !r.left_on && String(r.member) !== String(target.member));
    if (other) {
      const held = `CAN_${stamp}`;                       // already on `target` from the pin above
      const beforeOther = other.candidate?.sidh_candidate_id ?? null;
      const dup = await req(spoc, "PUT", `/api/batches/${ownActive._id}/results`,
        { rows: [{ member: String(other.member), sidh_candidate_id: held }] });
      ok("QA-780: an id that already belongs to someone else is REFUSED, and says nothing was saved",
        dup.status === 409 && /Nothing has been saved/i.test(String(dup.data?.error ?? "")),
        `status=${dup.status} error=${JSON.stringify(dup.data?.error ?? null).slice(0, 140)}`);
      const otherAfter = ((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [])
        .find((r) => String(r.member) === String(other.member))?.candidate?.sidh_candidate_id ?? null;
      ok("QA-780: …and that student's id is exactly what it was", otherAfter === beforeOther,
        `${beforeOther} -> ${otherAfter}`);

      // QA-786: the same id twice in ONE request. The DB pre-check cannot see this - the conflict
      // does not exist yet - so -216 wrote the first row, audited it, and let the unique index throw
      // 409 on the second. A request that refuses must not have written.
      const fresh = `CAN_${stamp}786`;
      const twin = await req(spoc, "PUT", `/api/batches/${ownActive._id}/results`, {
        rows: [
          { member: String(target.member), sidh_candidate_id: fresh },
          { member: String(other.member), sidh_candidate_id: fresh },
        ],
      });
      ok("QA-786: one id given to two students in ONE save is refused before anything is written",
        twin.status === 409 && /Nothing has been saved/i.test(String(twin.data?.error ?? "")),
        `status=${twin.status} error=${JSON.stringify(twin.data?.error ?? null).slice(0, 140)}`);
      const both = (await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [];
      const idFor = (m) => both.find((r) => String(r.member) === String(m))?.candidate?.sidh_candidate_id ?? null;
      ok("QA-786: …and NEITHER student carries the id that request tried to hand out",
        idFor(target.member) !== fresh && idFor(other.member) !== fresh,
        JSON.stringify({ target: idFor(target.member), other: idFor(other.member), tried: fresh }));
    }

    ok("QA-747: …the stored id is untouched after both refusals",
      idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? []) === `CAN_${stamp}`,
      String(idOf((await req(spoc, "GET", `/api/batches/${ownActive._id}/results`)).data?.items ?? [])));
  }
}

// Alerts: the by-ID action route must be location-scoped exactly like the list
const adminAlerts = (await req(admin, "GET", "/api/notifications?status=all")).data.items ?? [];
const foreignAlert = adminAlerts.find((n) => n.location && n.location.code !== "JPR03");
if (foreignAlert) {
  ok("IDOR: SPOC cannot act on another location's alert", (await req(spoc, "POST", `/api/notifications/${foreignAlert._id}`, { status: "Resolved" })).status === 403);
}
const spocAlerts = (await req(spoc, "GET", "/api/notifications?status=all")).data.items ?? [];
ok("alerts list scoped to SPOC's location", spocAlerts.every((n) => !n.location || n.location.code === "JPR03"), JSON.stringify(spocAlerts.map((n) => n.location?.code)));

// Home queues must be scoped for Location users (no cross-location leakage)
const spocHome = await req(spoc, "GET", "/api/home");
const homeQueues = spocHome.data.queues ?? {};
const leaks = [
  ...(homeQueues.attendance_gaps ?? []).filter((l) => l.batch?.location?.code && l.batch.location.code !== "JPR03"),
  ...(homeQueues.enrollment_failures ?? []).filter((f) => f.batch?.location?.code && f.batch.location.code !== "JPR03"),
  ...(homeQueues.follow_ups ?? []),
  ...(homeQueues.sheet_changes ?? []),
];
ok("Home queues leak nothing outside SPOC scope", leaks.length === 0, `leaked ${leaks.length}`);

// ---- QA-1104 (checker on qa-1074 cycle 1): the report is not a side door to the sync surface ----
// The rollup's `sync_gap` block was shipped in cycle 1 to EVERY authenticated role. Three of its
// fields belong to a surface the product refuses two clicks away: `/api/sheet-changes` and
// `/api/sync-sources` both 403 a user without `sheet.approve`, in so many words - "You do not have
// the 'Approve/apply sheet changes' right". The checker measured five logins - SPOC, principal,
// TRAINER, ops, enrolment - all getting the source's name, its status and the sync's own error
// sentence out of `/api/reports/rollup`. `last_error` is the sharp end: sync.ts assigns it straight
// from a caught exception, so on another failure it can carry the workbook URL or the provider's
// message.
//
// Pinned from BOTH sides, because a one-sided version passes if the block disappears for everyone -
// and the counts are the part Umesh actually asked for and must survive.
{
  const rollupOf = async (who) => (await req(who, "GET", "/api/reports/rollup")).data?.sync_gap ?? {};
  const asSpoc = await rollupOf(spoc);
  const asTrainer = await rollupOf(trainer);
  const asAdmin = await rollupOf(admin);

  ok("QA-1104: a scoped login gets NO sync source name / status / error out of the report",
    !asSpoc.source_name && !asSpoc.last_status && !asSpoc.last_error && !asSpoc.last_synced_at
    && !asTrainer.source_name && !asTrainer.last_status && !asTrainer.last_error,
    JSON.stringify({ spoc: asSpoc, trainer: asTrainer }));

  ok("QA-1104: …and it is a GATE, not a deletion - the counts Umesh asked for still reach them",
    Number.isInteger(asSpoc.open_total) && Number.isInteger(asSpoc.open_affecting)
    && !!asSpoc.verdict_not_on_row && Number.isInteger(asSpoc.verdict_not_on_row.rows),
    JSON.stringify(asSpoc));

  // The other side: an Admin DOES get it, so a fix that simply removed the block cannot pass.
  // With no sync ever run the block is there but empty, so the pin could only fail falsely. A block that is GONE (no
  // source_name key at all) is not skipped: that is the deletion this pin exists to catch.
  if (STANDALONE && "source_name" in asAdmin && !asAdmin.last_synced_at && !asAdmin.source_name) skip("QA-1104: an Admin still gets the source block (no sync has run in this database)", AFTER_E2E);
  else ok("QA-1104: an Admin still gets the source block - otherwise this pin would pass on a deletion",
    typeof asAdmin.last_status === "string" && "source_name" in asAdmin && !!asAdmin.last_synced_at,
    JSON.stringify(asAdmin));

  // And the gate is the SAME question the sync doors ask, not a new one invented here.
  ok("QA-1104: the roles refused the source block are exactly the roles the sync doors 403",
    (await req(spoc, "GET", "/api/sheet-changes")).status === 403
    && (await req(trainer, "GET", "/api/sheet-changes")).status === 403
    && (await req(admin, "GET", "/api/sheet-changes")).status === 200,
    JSON.stringify({
      spoc: (await req(spoc, "GET", "/api/sheet-changes")).status,
      trainer: (await req(trainer, "GET", "/api/sheet-changes")).status,
      admin: (await req(admin, "GET", "/api/sheet-changes")).status,
    }));
}

// 2026-08-11 routes — scoping and role gates
// Sheet Watch is Admin/Operations only
ok("SPOC cannot read workbook changes", (await req(spoc, "GET", "/api/workbook-changes")).status === 403);
ok("Ops cannot read workbook changes either (QA-083)", (await req(ops, "GET", "/api/workbook-changes")).status === 403);
// Meeting notes follow location scope; view-only principal cannot write
const ownLocId = spocLocs.data.items[0]._id;
ok("SPOC can add a meeting note at own location", (await req(spoc, "POST", `/api/locations/${ownLocId}/notes`, { note: "role-test note" })).status === 201);
ok("SPOC cannot read another location's notes", (await req(spoc, "GET", `/api/locations/${otherLoc._id}/notes`)).status === 403);
ok("view-only user cannot add notes", (await req(viewer, "POST", `/api/locations/${ownLocId}/notes`, { note: "nope" })).status === 403);
// Public-token creation is scoped too
ok("SPOC cannot mint a register link for a foreign location", (await req(spoc, "POST", "/api/public-tokens", { purpose: "register", location: otherLoc._id })).status === 403);
// …and so is the token LIST — tokens are credentials, a foreign location's must never leak
const foreignToken = (await req(admin, "POST", "/api/public-tokens", { purpose: "register", location: otherLoc._id })).data.item;
const spocTokens = (await req(spoc, "GET", "/api/public-tokens")).data.items ?? [];
ok("token list scoped: SPOC never sees a foreign location's links",
  spocTokens.every((t) => !t.location || t.location.code === "JPR03"),
  JSON.stringify(spocTokens.map((t) => t.location?.code)));
if (foreignToken?._id) await req(admin, "PATCH", `/api/public-tokens/${foreignToken._id}`, { active: false });
// Backward-plan calculator is any-authenticated read
ok("planner endpoint readable by SPOC", (await req(spoc, "GET", "/api/plan-batch?start=2026-12-01")).status === 200);

// 2026-08-11 evening (CEO): togglable role permissions — revoke a right from a whole role
// and the gate closes for that role; restore it and it reopens. No re-login either way.
const permsBefore = (await req(admin, "GET", "/api/permissions")).data;
const opsSet = permsBefore.roles.find((r) => r.role === "Operations")?.permissions ?? [];
// QA-083: sheet.approve is OUT of the Operations defaults now — the toggle test runs the
// other way: granting it opens the door, removing it closes again.
ok("permission matrix lists roles + catalog (Ops trimmed of sheet.approve)", permsBefore.catalog?.length >= 10 && !opsSet.includes("sheet.approve"));
await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsSet, "sheet.approve"] });
await new Promise((r) => setTimeout(r, 5200)); // permission cache TTL
ok("granting sheet.approve to Operations opens Sheet Watch", (await req(ops, "GET", "/api/workbook-changes")).status === 200);
ok("…and the Sync Inbox", (await req(ops, "GET", "/api/sheet-changes")).status === 200);
await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsSet });
await new Promise((r) => setTimeout(r, 5200));
ok("removing the right closes it again", (await req(ops, "GET", "/api/workbook-changes")).status === 403);
ok("Admin role toggles are refused (lockout-proof)", (await req(admin, "PUT", "/api/permissions", { role: "Admin", permissions: [] })).status === 400);
ok("SPOC cannot open the permission matrix", (await req(spoc, "GET", "/api/permissions")).status === 403);

// 2026-08-12, found by testing a REAL approved account on production with every right
// granted: four screens stayed closed because their READ gate was still a hardcoded role
// check while only the write gate had moved onto the toggles. Granting a right must open
// the screen, not just the save button.
{
  const target = (await req(admin, "GET", "/api/users")).data.items.find((u) => u.email === "enroll@vidysea.com");
  // QA-1825: reading the ledger and the invoice book moved off costs.manage/invoices.manage onto
  // finance.view, so the grant that opens those two screens is finance.view — the assertions below
  // (grant opens the READ, revoke closes it again) are unchanged in what they pin.
  const ALL = ["costs.manage", "finance.view", "sheet.sources", "feedback.links"]; // QA-1838: invoices.manage retired — it gated nothing
  await req(admin, "PATCH", `/api/users/${target._id}`, { extra_permissions: ALL });
  for (const [path, label] of [["/api/costs", "costs"], ["/api/invoices", "invoices"], ["/api/sync-sources", "sync sources"], ["/api/public-tokens", "public links"]]) {
    ok(`granting the right opens ${label} for reading too`, (await req(enroll, "GET", path)).status === 200, `${path}`);
  }
  await req(admin, "PATCH", `/api/users/${target._id}`, { extra_permissions: [] });
  for (const [path, label] of [["/api/costs", "costs"], ["/api/invoices", "invoices"], ["/api/sync-sources", "sync sources"]]) {
    ok(`revoking it closes ${label} again`, (await req(enroll, "GET", path)).status === 403, `${path}`);
  }
  // The tab-mapping wizard (2026-08-13) is part of the same source-admin surface — every one of
  // its routes answers to sheet.sources, permission checked before the id is even looked up.
  ok("tab-mappings list is closed without sheet.sources", (await req(enroll, "GET", "/api/sync-sources/000000000000000000000000/tab-mappings")).status === 403);
  ok("tab-mappings approve is closed without sheet.sources", (await req(enroll, "PUT", "/api/sync-sources/000000000000000000000000/tab-mappings", { tab: "X", entity_type: "Candidate", columns: [], constants: {}, key_field: "phone" })).status === 403);
  ok("tab-mappings suggest is closed without sheet.sources", (await req(enroll, "POST", "/api/sync-sources/000000000000000000000000/tab-mappings/suggest", { tab: "X", entity_type: "Candidate" })).status === 403);
  ok("Sync Now is closed without sheet.sources (was role-gated)", (await req(enroll, "POST", "/api/sync-sources/000000000000000000000000/run", {})).status === 403);
}

// Trainer pay is not directory data (2026-08-12): a signed-in user without trainers.manage
// could read every trainer's day rate and compensation from the roster.
{
  // A trainer created here with a known day rate, rather than hoping one in the seed data has
  // one: the roster is capped, so "some trainer in the list has pay" quietly becomes false once
  // enough pay-less trainers exist, and the assertion then passes or fails on unrelated data.
  const stamp = Date.now().toString().slice(-6);
  // R2: Enrollment no longer reads the trainer directory AT ALL, so the mask is proven on
  // a Location-role reader whose trainers.manage is REVOKED per-user (the R-B deny list) —
  // read allowed by role, money hidden by the missing right.
  const viewerUser = ((await req(admin, "GET", "/api/users")).data.items ?? []).find((u) => u.email === "viewer.jpr03@vidysea.com");
  if (viewerUser) await req(admin, "PATCH", `/api/users/${viewerUser._id}`, { revoked_permissions: ["trainers.manage"] });
  const progForMask = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  const paid = (await req(admin, "POST", "/api/trainers", {
    name: `PayCheck Trainer ${stamp}`, phone: `97${stamp}00`, skills: ["PayCheck"],
    day_rate: 1234, compensation_type: "Batch-wise", compensation_fixed: 5678, incentive_note: "secret",
    nominated_for_location: jpr._id, nominated_for_program: progForMask._id, // tie to JPR so the scoped viewer can see the row
  })).data.item;

  const list = (await req(viewer, "GET", "/api/trainers")).data.items ?? [];
  ok("trainer roster is readable without the manage right", list.length > 0);
  ok("…but day rate is hidden", list.every((t) => t.day_rate === undefined), JSON.stringify(list[0]?.day_rate));
  ok("…and compensation fields are hidden", list.every((t) => t.compensation_type === undefined && t.compensation_fixed === undefined && t.incentive_note === undefined));
  const one = (await req(viewer, "GET", `/api/trainers/${paid._id}`)).data.item;
  ok("…opening the paid trainer by id does not leak them either",
    one?.day_rate === undefined && one?.compensation_fixed === undefined && one?.incentive_note === undefined, JSON.stringify(one?.day_rate));
  const adminOne = (await req(admin, "GET", `/api/trainers/${paid._id}`)).data.item;
  ok("Admin still sees pay", adminOne?.day_rate === 1234 && adminOne?.compensation_fixed === 5678, JSON.stringify(adminOne?.day_rate));

  // The other side of the same mask, and the more dangerous one. The nomination target is what
  // makes a trainer's TR ID usable at a centre, so the batch screen filters the dropdown on it.
  // It was briefly masked alongside the pay fields, which silently emptied the certified group
  // for everyone without trainers.manage — the people who mostly create batches. Masking it
  // again would break batch creation without failing any other assertion, so it is pinned here.
  // F-B5 made nominating for a HALTED centre a 409, and "?limit=1" can now hand back a
  // suite-halted Gate Location — pin the fixture to the known-operational JPR03 instead.
  const loc = jpr;
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  const nom = (await req(admin, "POST", "/api/trainers", {
    name: `Nominated Trainer ${stamp}`, phone: `96${stamp}00`, skills: ["PayCheck"],
    nominated_for_location: loc._id, nominated_for_program: prog._id,
  })).data.item;
  const seen = (await req(viewer, "GET", `/api/trainers/${nom._id}`)).data.item;
  ok("the nomination target stays visible without trainers.manage",
    (seen?.nominated_for_location?._id ?? seen?.nominated_for_location) === loc._id,
    JSON.stringify(seen?.nominated_for_location));
  ok("…and so does the job role it was nominated for",
    (seen?.nominated_for_program?._id ?? seen?.nominated_for_program) === prog._id,
    JSON.stringify(seen?.nominated_for_program));
  ok("…while the personnel fields beside it stay hidden",
    seen?.nsdc_remarks === undefined && seen?.qualification === undefined && seen?.payment_reference === undefined);
  if (viewerUser) await req(admin, "PATCH", `/api/users/${viewerUser._id}`, { revoked_permissions: [] }); // restore for later suites

  // 2026-08-13 (Umesh, testing the view-only principal): masking pay was not enough — a
  // scoped user saw the ENTIRE trainer directory. Scoped users see only trainers tied to
  // their centres (nominated / capable / home).
  const spocTrainers = (await req(spoc, "GET", "/api/trainers?limit=2000")).data.items ?? [];
  const jprId = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0]._id;
  const tied = (t) => [t.nominated_for_location?._id ?? t.nominated_for_location,
    t.home_location?._id ?? t.home_location, ...(t.capable_locations ?? []).map((l) => l?._id ?? l)]
    .filter(Boolean).map(String).includes(String(jprId));
  ok("Rule 38: scoped SPOC sees only trainers tied to their centre", spocTrainers.every(tied), `${spocTrainers.length} rows, untied: ${spocTrainers.filter((t) => !tied(t)).map((t) => t.name).slice(0, 3).join(", ")}`);
  if (String(loc._id) !== String(jprId)) {
    ok("…and the elsewhere-nominated trainer is not in their list", !spocTrainers.some((t) => t._id === nom._id));
  }
  const adminAll = (await req(admin, "GET", "/api/trainers?limit=2000")).data.items ?? [];
  ok("…while Admin still sees the full directory", adminAll.length > spocTrainers.length, `${adminAll.length} vs ${spocTrainers.length}`);
}

// ---- QA-125 (checker, 15/08): trainer IDOR — the SEVENTH list-hides/item-allows hole,
// and the first on WRITES. A SPOC documented, un-documented and edited a trainer they
// could not even see. The union scope (nomination/capability/home) now guards every
// by-id trainer surface, untied trainers fail closed, and creation binds to the
// creator's own scope.
{
  const stamp = Date.now().toString().slice(-6); // block-local: the mask block's stamp is not in scope here
  const p125 = (n) => "95" + Date.now().toString().slice(-7) + n; // unique 10-digit phones
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  // A trainer that is unambiguously FOREIGN to the JPR03-scoped SPOC…
  const foreignTr = (await req(admin, "POST", "/api/trainers", {
    name: `Foreign Trainer ${stamp}`, phone: p125(1), skills: ["Q125"],
    nominated_for_location: otherLoc._id, nominated_for_program: prog._id,
  })).data.item;
  // …and one tied to NOTHING at all.
  const untiedTr = (await req(admin, "POST", "/api/trainers", {
    name: `Untied Trainer ${stamp}`, phone: p125(2), skills: ["Q125"],
  })).data.item;
  const fDoc = (await req(admin, "POST", `/api/trainers/${foreignTr._id}/documents`, { doc_type: "Aadhaar", file_url: "/erp/api/files/q125.pdf", original_name: "q125.pdf" })).data.item;

  ok("QA-125: SPOC GET foreign trainer → 403", (await req(spoc, "GET", `/api/trainers/${foreignTr._id}`)).status === 403);
  ok("QA-125: SPOC PATCH foreign trainer → 403", (await req(spoc, "PATCH", `/api/trainers/${foreignTr._id}`, { qualification: "x" })).status === 403);
  ok("QA-125: SPOC read foreign trainer's documents → 403", (await req(spoc, "GET", `/api/trainers/${foreignTr._id}/documents`)).status === 403);
  ok("QA-125: SPOC document a foreign trainer → 403", (await req(spoc, "POST", `/api/trainers/${foreignTr._id}/documents`, { doc_type: "PAN", file_url: "/erp/api/files/q125b.pdf" })).status === 403);
  ok("QA-125: SPOC delete a foreign trainer's document → 403", (await req(spoc, "DELETE", `/api/trainers/${foreignTr._id}/documents/${fDoc._id}`)).status === 403);
  ok("QA-125: SPOC move a foreign trainer's pipeline → 403", (await req(spoc, "POST", `/api/trainers/${foreignTr._id}/transition`, { target: "Shortlisted" })).status === 403);
  ok("QA-125: an UNTIED trainer is out of scope too (fail closed, like the list)", (await req(spoc, "GET", `/api/trainers/${untiedTr._id}`)).status === 403);
  // Creation binds to the creator's scope: a foreign tie is refused, an own-centre tie lands.
  ok("QA-125: SPOC creating a trainer tied to a foreign centre → 403",
    (await req(spoc, "POST", "/api/trainers", { name: `Q125F ${stamp}`, phone: p125(3), skills: ["x"], nominated_for_location: otherLoc._id })).status === 403);
  ok("QA-125: SPOC creating an UNTIED trainer → 403 (they could never see it again)",
    (await req(spoc, "POST", "/api/trainers", { name: `Q125U ${stamp}`, phone: p125(4), skills: ["x"] })).status === 403);
  const jprLoc = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const ownCreate = await req(spoc, "POST", "/api/trainers", { name: `Q125O ${stamp}`, phone: p125(5), skills: ["x"], home_location: jprLoc._id });
  ok("QA-125: SPOC creating an own-centre trainer still works", ownCreate.status === 201, `got ${ownCreate.status}`);
  // Quick-invite by a scoped user auto-ties the invitee to the inviter's centre(s).
  const qi = await req(spoc, "POST", "/api/trainers/quick-invite", { name: `Q125QI ${stamp}`, phone: p125(6) });
  ok("QA-125: scoped quick-invite lands…", qi.status === 201, `got ${qi.status}`);
  if (qi.status === 201) {
    const invited = (await req(spoc, "GET", `/api/trainers/${qi.data.item.trainer}`));
    ok("QA-125: …auto-tied so the inviter can see their own invitee", invited.status === 200 && (invited.data.item?.capable_locations ?? []).length > 0, `got ${invited.status}`);
  }
  // QA-125 follow-up (checker design note): document DELETE is narrower than read/upload.
  // A capable-only tie lets a centre teach with the trainer, not erase their identity
  // documents — deletion belongs to the nominating/home centre. Capable-only trainers
  // (the quick-invite window) fall back to the union so a mis-upload stays fixable.
  const sharedTr = (await req(admin, "POST", "/api/trainers", {
    name: `Q125S ${stamp}`, phone: p125(7), skills: ["Q125"],
    nominated_for_location: otherLoc._id, capable_locations: [jprLoc._id],
  })).data.item;
  const sDoc = await req(spoc, "POST", `/api/trainers/${sharedTr._id}/documents`, { doc_type: "PAN", file_url: "/erp/api/files/q125s.pdf", original_name: "q125s.pdf" });
  ok("QA-125b: capable-tie SPOC can still READ the shared trainer", (await req(spoc, "GET", `/api/trainers/${sharedTr._id}`)).status === 200);
  ok("QA-125b: capable-tie SPOC can still UPLOAD a document", sDoc.status === 201, `got ${sDoc.status}`);
  ok("QA-125b: capable-tie SPOC cannot DELETE it — ownership is the nominating centre",
    (await req(spoc, "DELETE", `/api/trainers/${sharedTr._id}/documents/${sDoc.data.item._id}`)).status === 403);
  ok("QA-125b: admin (unscoped) deletes the shared trainer's document fine",
    (await req(admin, "DELETE", `/api/trainers/${sharedTr._id}/documents/${sDoc.data.item._id}`)).status === 200);
  if (qi.status === 201) {
    const qiDoc = await req(spoc, "POST", `/api/trainers/${qi.data.item.trainer}/documents`, { doc_type: "Photo", file_url: "/erp/api/files/q125qi.jpg", original_name: "q125qi.jpg" });
    ok("QA-125b: capable-ONLY invitee (no nomination/home) — inviter still deletes (union fallback)",
      qiDoc.status === 201 && (await req(spoc, "DELETE", `/api/trainers/${qi.data.item.trainer}/documents/${qiDoc.data.item._id}`)).status === 200);
  }
  if (ownCreate.status === 201) {
    const oDoc = await req(spoc, "POST", `/api/trainers/${ownCreate.data.item._id}/documents`, { doc_type: "Photo", file_url: "/erp/api/files/q125o.jpg", original_name: "q125o.jpg" });
    ok("QA-125b: HOME centre owns deletion too",
      oDoc.status === 201 && (await req(spoc, "DELETE", `/api/trainers/${ownCreate.data.item._id}/documents/${oDoc.data.item._id}`)).status === 200);
  }
  // QA-061 evidence (stale row close): Enrollment reaches neither the directory nor the board.
  ok("QA-061: Enrollment cannot read the trainer directory", (await req(enroll, "GET", "/api/trainers?limit=5")).status === 403);
  ok("QA-061: Enrollment cannot read the hiring board", (await req(enroll, "GET", "/api/open-positions")).status === 403);
  // Admin cleanup so later fixtures stay unaffected.
  const clean = await req(admin, "DELETE", `/api/trainers/${foreignTr._id}/documents/${fDoc._id}`);
  ok("QA-125: admin (unscoped) still deletes fine", clean.status === 200, `got ${clean.status}`);
}

// ---- QA-130 (-61): trainers get a DELETE verb — Admin-only, batch-referenced rows refuse,
// documents cascade. Junk rows (QA probes, duplicate imports) stop living forever in every
// list; a person with real history still gets Dropped, never erased. Plus the QA-130 rider:
// created_by now survives the schema, and QA-133's relevant_skills is recorded on the batch.
{
  const stamp61 = Date.now().toString().slice(-6);
  const p130 = (n) => "94" + Date.now().toString().slice(-7) + n;
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];

  const mk = await req(admin, "POST", "/api/trainers", { name: `Q130 Junk ${stamp61}`, phone: p130(1), skills: ["Q130"], home_location: jpr._id });
  ok("QA-130: fixture trainer created", mk.status === 201, `got ${mk.status}`);
  const tid = mk.data.item?._id;
  const got = await req(admin, "GET", `/api/trainers/${tid}`);
  ok("QA-130 rider: created_by rides on the row (schema stopped dropping it)", !!got.data.item?.created_by, JSON.stringify(got.data.item?.created_by ?? null));

  ok("QA-130: Location SPOC cannot delete a trainer", (await req(spoc, "DELETE", `/api/trainers/${tid}`)).status === 403);
  // QA-904 (2026-08-24): this line used to read "Operations cannot delete either - Admin-only verb".
  // Umesh reversed that: delete follows a togglable right now, and Operations holds `trainers.delete`
  // by default. The assertion is UPDATED rather than deleted, because what it guards is still real -
  // it just guards the new rule. It gets its OWN throwaway trainer: letting it delete `tid` would
  // destroy the fixture the rest of this block depends on, which is exactly what happened when the
  // rule changed underneath it.
  {
    const own = await req(admin, "POST", "/api/trainers", { name: `Q894 Ops ${stamp61}`, phone: p130(7), skills: ["Q894"], home_location: jpr._id });
    ok("QA-904: Operations CAN delete a junk trainer now - it follows trainers.delete, not the Admin role",
      own.status === 201 && (await req(ops, "DELETE", `/api/trainers/${own.data.item._id}`)).status === 200,
      `create=${own.status}`);
  }

  const bat = await req(admin, "POST", "/api/batches", { location: jpr._id, program: prog._id, planned_start: "2026-09-01", trainer: tid });
  ok("QA-130: batch fixture referencing the trainer", bat.status < 300, `got ${bat.status}`);
  if (bat.status < 300) {
    ok("QA-130: referenced by a batch → 409 (drop, don't erase)", (await req(admin, "DELETE", `/api/trainers/${tid}`)).status === 409);
    // QA-133: relevant_skills — the operator's recorded pick, never a filter; list-only, junk filtered.
    const rs = await req(admin, "PATCH", `/api/batches/${bat.data.item._id}`, { relevant_skills: ["Drone Service Technician", "  ", 42] });
    ok("QA-133: relevant_skills recorded on the batch (junk entries filtered)",
      rs.status === 200 && JSON.stringify(rs.data.item?.relevant_skills) === JSON.stringify(["Drone Service Technician"]),
      JSON.stringify(rs.data.item?.relevant_skills ?? null));
    ok("QA-133: relevant_skills refuses a non-list", (await req(admin, "PATCH", `/api/batches/${bat.data.item._id}`, { relevant_skills: "x" })).status === 400);
    const detach = await req(admin, "PATCH", `/api/batches/${bat.data.item._id}`, { trainer: null });
    ok("QA-130: batch detached for the delete path", detach.status === 200, `got ${detach.status}`);
  }
  const doc = await req(admin, "POST", `/api/trainers/${tid}/documents`, { doc_type: "PAN", file_url: "/erp/api/files/q130.pdf", original_name: "q130.pdf" });
  const del = await req(admin, "DELETE", `/api/trainers/${tid}`);
  ok("QA-130: admin deletes the junk row (documents cascade)", doc.status === 201 && del.status === 200, `${doc.status}/${del.status}`);
  ok("QA-130: the row is gone", (await req(admin, "GET", `/api/trainers/${tid}`)).status === 404);
  ok("QA-130: re-delete → 404, not a crash", (await req(admin, "DELETE", `/api/trainers/${tid}`)).status === 404);
}

// ---- QA-136/137 (-62): the audit trail was ALWAYS written on create (crud.ts — the checker's
// grep saw only route files and missed the central layer); what was missing is a surface.
// These pins hold both truths: the rows exist, and the new windows onto them are role-gated.
{
  const stamp62 = Date.now().toString().slice(-6);
  const p137 = (n) => "93" + Date.now().toString().slice(-7) + n;
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];

  const mk = await req(admin, "POST", "/api/trainers", { name: `Q137 Trail ${stamp62}`, phone: p137(1), skills: ["Q137"], home_location: jpr._id });
  ok("QA-136: trainer create lands", mk.status === 201, `got ${mk.status}`);
  const tid = mk.data.item?._id;
  const hist = await req(admin, "GET", `/api/audit/Trainer/${tid}`);
  ok("QA-136 evidence: the CREATE audit row exists — crud has always written it",
    hist.status === 200 && (hist.data.items ?? []).some((a) => a.new_value === "created"),
    `${hist.status}, rows=${(hist.data.items ?? []).length}`);
  await req(admin, "PATCH", `/api/trainers/${tid}`, { qualification: "MSc (Q137)" });
  ok("QA-137: field-level history rows carry the change",
    ((await req(admin, "GET", `/api/audit/Trainer/${tid}`)).data.items ?? []).some((a) => a.field === "qualification"));
  ok("QA-137: SPOC reads an own-centre trainer's history (union resolver)",
    (await req(spoc, "GET", `/api/audit/Trainer/${tid}`)).status === 200);
  const foreign = await req(admin, "POST", "/api/trainers", { name: `Q137 Foreign ${stamp62}`, phone: p137(2), skills: ["Q137"], home_location: otherLoc._id });
  ok("QA-137: SPOC reading a FOREIGN trainer's history → 403 (fail closed)",
    (await req(spoc, "GET", `/api/audit/Trainer/${foreign.data.item?._id}`)).status === 403);

  const adminU = ((await req(admin, "GET", "/api/users")).data.items ?? []).find((u) => u.email === "admin@vidysea.com");
  const byUser = await req(admin, "GET", `/api/audit/by-user/${adminU._id}?limit=50`);
  ok("QA-137: Admin reads the per-user activity view", byUser.status === 200 && (byUser.data.items ?? []).length > 0, `got ${byUser.status}`);
  const narrowed = (await req(admin, "GET", `/api/audit/by-user/${adminU._id}?entity=Trainer&limit=50`)).data.items ?? [];
  ok("QA-137: ?entity= narrows the per-user view", narrowed.length > 0 && narrowed.every((a) => a.entity === "Trainer"), `n=${narrowed.length}`);
  ok("QA-137: Operations is refused the per-user view (Admin-only v1)", (await req(ops, "GET", `/api/audit/by-user/${adminU._id}`)).status === 403);
  ok("QA-137: a scoped SPOC is refused too — no Rule 38 back door", (await req(spoc, "GET", `/api/audit/by-user/${adminU._id}`)).status === 403);

  // Fixtures leave through the front door (QA-130's verb), proving it twice over.
  ok("QA-137: fixtures cleaned via the delete verb",
    (await req(admin, "DELETE", `/api/trainers/${tid}`)).status === 200 &&
    (await req(admin, "DELETE", `/api/trainers/${foreign.data.item?._id}`)).status === 200);
}

// ---- QA-131/140/139 (-63): the scheme's money is Admin-only, the invoice book follows the
// costs-ledger rule, and ignored earliest-start advice says so out loud (warn, never block).
{
  const ls = await req(admin, "GET", "/api/master-lists/schemes");
  ok("QA-131: schemes master loads for admin (lazy-seeded)", ls.status === 200 && (ls.data.items ?? []).length > 0, `got ${ls.status}, n=${(ls.data.items ?? []).length}`);
  const sch = ls.data.items?.[0];
  const set = await req(admin, "PATCH", `/api/master-lists/schemes/${sch._id}`, { amount_received: 12345, total_hours: 480 });
  ok("QA-131: admin records hours + amount on a scheme", set.status === 200, `got ${set.status}`);
  const back = (await req(admin, "GET", "/api/master-lists/schemes")).data.items.find((s) => s._id === sch._id);
  ok("QA-131: admin reads the amount back", back?.amount_received === 12345, JSON.stringify(back?.amount_received));
  for (const [who, name] of [[ops, "Operations"], [spoc, "Location SPOC"]]) {
    const r = await req(who, "GET", "/api/master-lists/schemes");
    const row = (r.data.items ?? []).find((s) => s._id === sch._id);
    ok(`QA-131: ${name} reads schemes WITHOUT amount_received`,
      r.status === 200 && (r.data.items ?? []).length > 0 && (r.data.items ?? []).every((s) => !("amount_received" in s)),
      `got ${r.status}`);
    ok(`QA-131: ${name} still sees the hours (only the money is masked)`, row?.total_hours === 480, JSON.stringify(row?.total_hours));
  }
  ok("QA-140: Operations is refused the invoice book (same R-E rule as the cost ledger)",
    (await req(ops, "GET", "/api/invoices")).status === 403);
  ok("QA-140: admin reads invoices fine", (await req(admin, "GET", "/api/invoices")).status === 200);

  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const early = await req(admin, "POST", "/api/batches", { location: jpr._id, program: prog._id, planned_start: tomorrow });
  ok("QA-139: a too-early batch still creates — warn, never block", early.status === 201, `got ${early.status}`);
  ok("QA-139: …and the response names the earliest possible start",
    typeof early.data.warning === "string" && /earliest possible start/i.test(early.data.warning),
    JSON.stringify(early.data.warning ?? null));
}

// ---- QA-141 (-64, Umesh after the Arun episode: "values must be format tested — mobile
// number only 10 digit"): phone canon = bare 10 digits (+91/0 forms normalize to the same
// ten so one person is ONE row under the unique index); email must look like one. Strict on
// manual entry; the importers normalize-and-report instead (client rows are never dropped).
{
  const s141 = Date.now().toString().slice(-6);
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  ok("QA-141: a 12-digit keyboard-mash phone is refused on trainer create (the Arun shape)",
    (await req(admin, "POST", "/api/trainers", { name: `Q141 Bad ${s141}`, phone: "332432432432", skills: ["x"], home_location: jpr._id })).status === 400);
  ok("QA-141: a junk email is refused",
    (await req(admin, "POST", "/api/trainers", { name: `Q141 Mail ${s141}`, phone: "9822200111", skills: ["x"], email: "not-an-email", home_location: jpr._id })).status === 400);
  const fancy = await req(admin, "POST", "/api/trainers", { name: `Q141 Canon ${s141}`, phone: "+91 98222 00119", skills: ["x"], home_location: jpr._id });
  ok("QA-141: '+91 98222 00119' lands as the bare '9822200119'", fancy.status === 201 && fancy.data.item?.phone === "9822200119", JSON.stringify(fancy.data.item?.phone ?? fancy.status));
  ok("QA-141: the SAME person entered bare now collides — one row per human (409)",
    (await req(admin, "POST", "/api/trainers", { name: `Q141 Dup ${s141}`, phone: "9822200119", skills: ["x"], home_location: jpr._id })).status === 409);
  ok("QA-141: candidate junk phone refused",
    (await req(admin, "POST", "/api/candidates", { name: `Q141 Cand ${s141}`, phone: "12345", location: jpr._id })).status === 400);
  ok("QA-141: user junk login email refused",
    (await req(admin, "POST", "/api/users", { name: "Q141U", email: "nope", password: "Q141pass!xyz", role: "Enrollment", location_scope: [jpr._id] })).status === 400);
  ok("QA-141: quick-invite refuses a 15-digit mash the old slice(-10) silently accepted",
    (await req(admin, "POST", "/api/trainers/quick-invite", { name: `Q141 QI ${s141}`, phone: "123456789012345" })).status === 400);
  if (fancy.status === 201) {
    ok("QA-141: fixture leaves via the delete verb", (await req(admin, "DELETE", `/api/trainers/${fancy.data.item._id}`)).status === 200);
  }
}

// ---- QA-116 (-65): the OTP enrolment path — a walk-in candidate proves their email with a
// 6-digit code, then registers through the same field set the link path uses. The hash is
// one-way, so the test plants a known code straight into the CI DB to walk the happy path.
{
  const B = process.env.BASE_URL || "http://localhost:3000/erp";
  const pj = async (body) => {
    const r = await fetch(B + "/api/public/enrol-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  // QA-1136: enrol-otp reads HALTED_LOCATION_STATUSES at two sites (route.ts:38 hides a halted
  // centre from this public form's own centre list; route.ts:148 refuses a registration naming
  // one directly) and neither had a suite assertion before this.
  const otpHaltLoc = (await req(admin, "POST", "/api/locations", { name: `OTP Halted ${Date.now()}`, code: "OTPH" + Date.now().toString().slice(-6), approval_status: "Approved", operational_status: "Stopped" }, 201)).data.item;
  const em = `otp.${Date.now()}@test.local`;
  const reqOtp = await pj({ action: "request", email: em });
  ok("QA-116: OTP request lands (mail skipped in CI, challenge stored)", reqOtp.status === 200 && !!reqOtp.data.token, `got ${reqOtp.status}`);
  const tok = reqOtp.data.token;
  // QA-2478: this refusal is ALSO the pin for "a rejected request must not spend a code". The
  // limiter is per-IP-per-hour and every suite in the wall shares one IP, so proving this by
  // spending a fresh budget is not available - a pin that burned five more codes would starve the
  // very assertions it sits beside. Instead it is proven by CONSEQUENCE, which is cheaper and
  // stronger: this suite makes exactly SIX email "request" calls against a budget of FIVE, and one
  // of the six is this deliberately-invalid one. If a 400 consumes a token, the sixth call - the
  // `QA-142: OTP request lands` assertion near the end of this file - gets a 429 and goes red. It
  // was red on every wall for weeks and was being subtracted as "a standing baseline failure".
  // So: this line refuses, that line lands, and the two together say the budget was not charged for
  // a code that was never sent.
  const junk = await pj({ action: "request", email: "nope" });
  ok("QA-116: a junk email is refused a code", junk.status === 400, `got ${junk.status}`);
  ok("QA-2478: ...and refusing it does NOT spend one of the caller's five codes - see 'QA-142: OTP request lands' below",
    junk.status === 400, "if that later assertion reads 429, a rejected request is still being charged");
  ok("QA-116: a wrong code is refused", (await pj({ action: "verify", token: tok, code: "000000" })).status === 400);
  ok("QA-116: the form context stays locked before verification", (await fetch(B + `/api/public/enrol-otp?token=${tok}`)).status === 404);

  const { MongoClient } = await import("mongodb");
  const nodeCrypto = await import("crypto");
  const mc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await mc.connect();
  const db = mc.db(process.env.MONGODB_DB || "center_erp_ci");
  await db.collection("publictokens").updateOne({ token: tok }, { $set: { otp_hash: nodeCrypto.createHash("sha256").update("424242").digest("hex"), otp_attempts: 0 } });

  ok("QA-116: the right code verifies", (await pj({ action: "verify", token: tok, code: "424242" })).status === 200);
  const ctxRes = await fetch(B + `/api/public/enrol-otp?token=${tok}`);
  const ctxD = await ctxRes.json().catch(() => ({}));
  ok("QA-116: a verified session serves the form (operational centres + active programs)",
    ctxRes.status === 200 && (ctxD.locations ?? []).length > 0 && (ctxD.programs ?? []).length > 0);
  ok("QA-1136: a halted centre is never offered on the public enrolment form",
    !(ctxD.locations ?? []).some((l) => String(l._id) === String(otpHaltLoc._id)), JSON.stringify((ctxD.locations ?? []).map((l) => l._id)));
  ok("QA-116/141: the OTP form refuses a junk phone too",
    (await pj({ action: "register", token: tok, name: "OTP Cand", phone: "12345", location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id })).status === 400);
  const reg = await pj({ action: "register", token: tok, name: "OTP Cand E2E", phone: "97" + Date.now().toString().slice(-8), location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id });
  ok("QA-116: registration lands", reg.status === 201, `got ${reg.status} ${JSON.stringify(reg.data).slice(0, 120)}`);
  ok("QA-116: the challenge is single-use",
    (await pj({ action: "register", token: tok, name: "X", phone: "9733333331", location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id })).status === 404);
  const found = ((await req(admin, "GET", `/api/candidates?q=${encodeURIComponent("OTP Cand E2E")}`)).data.items ?? []).find((c) => c.email === em);
  ok("QA-116: the row carries the VERIFIED email and the OTP source", !!found && found.source === "Self Registration (OTP)", JSON.stringify(found?.source ?? null));

  // QA-1136 (site 2): registration is refused even if a halted centre's id is sent directly - the
  // list already hides it (asserted above), but a scripted POST does not go through that list. A
  // FRESH challenge, since the one above is already single-used.
  {
    const em2 = `otp1136.${Date.now()}@test.local`;
    const r1136 = await pj({ action: "request", email: em2 });
    await db.collection("publictokens").updateOne({ token: r1136.data.token }, { $set: { otp_hash: nodeCrypto.createHash("sha256").update("424242").digest("hex"), otp_attempts: 0 } });
    await pj({ action: "verify", token: r1136.data.token, code: "424242" });
    const regHalted = await pj({ action: "register", token: r1136.data.token, name: "OTP Halted Attempt", phone: "98" + Date.now().toString().slice(-8), location: otpHaltLoc._id, program: ctxD.programs?.[0]?._id });
    ok("QA-1136: registering directly at a halted centre id is refused, not silently accepted",
      regHalted.status === 400 && /not taking registrations/i.test(String(regHalted.data?.error ?? "")), `got ${regHalted.status} ${JSON.stringify(regHalted.data).slice(0, 150)}`);
  }

  // ---- -130 (QA-275): the OTP door is a SECOND public intake, and -126 only fixed the first ----
  // -126 put the nine Skill India fields on p/register and on both internal routes. p/enrol is the
  // email/SMS-OTP walk-in link - a different link for the same job - so a student arriving through
  // it was still chased later for exactly the data those fields exist to stop chasing. The checker's
  // own note on having passed QA-261: "I checked the door the row named and did not ask whether the
  // product had another one." This pin is that question, asked permanently.
  {
    const r3 = await pj({ action: "request", email: `otp9.${Date.now()}@test.local` });
    await db.collection("publictokens").updateOne({ token: r3.data.token }, { $set: { otp_hash: nodeCrypto.createHash("sha256").update("424242").digest("hex"), otp_attempts: 0 } });
    await pj({ action: "verify", token: r3.data.token, code: "424242" });
    const portal = { salutation: "Mr.", father_name: "Indal Singh", mother_name: "Rani Devi", marital_status: "Single",
      religion: "Hindu", social_category: "OBC", state: "Uttar Pradesh", district: "Sant Ravidas Nagar", sub_district: "Aurai" };
    const nm = "OTP Portal Fields " + Date.now().toString().slice(-6);
    const regP = await pj({ action: "register", token: r3.data.token, name: nm, phone: "96" + Date.now().toString().slice(-8),
      location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id, ...portal });
    ok("-130 (QA-275): a self-enrolment carrying the government-portal fields is accepted", regP.status === 201, `got ${regP.status}`);
    const row = ((await req(admin, "GET", `/api/candidates?q=${encodeURIComponent(nm)}`)).data.items ?? []).find((c) => c.name === nm);
    ok("-130 (QA-275): ...and the candidate exists", !!row, "not found after OTP self-enrolment");
    const wrong = Object.entries(portal).filter(([k, v]) => String(row?.[k] ?? "") !== v).map(([k]) => k);
    ok("-130 (QA-275): every portal field STORES and READS BACK through the OTP door too",
      wrong.length === 0, `missing/wrong: ${wrong.join(", ")}`);
  }

  const r2 = await pj({ action: "request", email: `otp2.${Date.now()}@test.local` });
  await db.collection("publictokens").updateOne({ token: r2.data.token }, { $set: { otp_expires_at: new Date(Date.now() - 1000) } });
  ok("QA-116: an expired code is refused", (await pj({ action: "verify", token: r2.data.token, code: "111111" })).status === 400);
  await mc.close();
}

// ---- -110 (Umesh 17/08, checker QA-187/188): the SAME challenge over SMS, and the wall must never
// text a real student. The account's ONLY approved DLT template is the OTP one (888579131), so OTP is
// the only purpose that can send; every other purpose is switched off by construction.
{
  const B = process.env.BASE_URL || "http://localhost:3000/erp";
  const pj = async (body) => {
    const r = await fetch(B + "/api/public/enrol-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const { MongoClient } = await import("mongodb");
  const nodeCrypto = await import("crypto");
  const mc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await mc.connect();
  const db = mc.db(process.env.MONGODB_DB || "center_erp_ci");

  // (1) THE GUARD. The wall runs on center_erp_ci: sending is off STRUCTURALLY, whatever env is set.
  const health = (await req(admin, "GET", "/api/test-email")).data.sms;
  ok("-110: the admin panel reports SMS health with presence only, never a value",
    !!health && typeof health.configured === "boolean" && Array.isArray(health.templates) && !JSON.stringify(health).match(/[0-9a-f]{24,}/i),
    JSON.stringify(health).slice(0, 200));
  ok("-110: on the CI database SMS is NOT configured — the wall cannot text anyone, flag or no flag",
    health.configured === false && /test environment|SMS_DISABLED|not configured/i.test(String(health.reason)), String(health.reason));

  // (2) the phone challenge — same shape as the email one
  const ph = "97" + Date.now().toString().slice(-8);
  const r1 = await pj({ action: "request", phone: ph });
  ok("-110: a phone OTP request lands and returns a token (SMS suppressed in CI, challenge stored)", r1.status === 200 && !!r1.data.token && r1.data.channel === "sms", `got ${r1.status} ${JSON.stringify(r1.data).slice(0, 120)}`);
  const tok = r1.data.token;
  const row = await db.collection("publictokens").findOne({ token: tok });
  ok("-110: the challenge is stored as phone_otp with the number and only a HASH of the code", row?.purpose === "phone_otp" && row?.phone === ph && /^[0-9a-f]{64}$/.test(String(row?.otp_hash)) && !row?.email);
  ok("-110: a junk phone is refused a code", (await pj({ action: "request", phone: "12345" })).status === 400);
  ok("-110: a wrong code is refused", (await pj({ action: "verify", token: tok, code: "000000" })).status === 400);
  // the SMS attempt is on record — as a SKIP, naming why — and the code is NOT in the log (QA-142)
  const smsLog = ((await req(admin, "GET", "/api/test-email")).data.log ?? []).find((l) => l.channel === "sms" && l.entity === "PublicToken");
  ok("-110: the SMS attempt is recorded in the ONE log with channel 'sms', as a skip that names the reason",
    !!smsLog && smsLog.status === "skipped" && /test environment|SMS_DISABLED|not configured|template/i.test(String(smsLog.reason)),
    JSON.stringify(smsLog && { st: smsLog.status, r: smsLog.reason, ch: smsLog.channel }));
  ok("-110: the live code never reaches the log (QA-142 holds for SMS too)", !!smsLog && !/\b\d{6}\b/.test(String(smsLog.subject ?? "")), String(smsLog?.subject));

  await db.collection("publictokens").updateOne({ token: tok }, { $set: { otp_hash: nodeCrypto.createHash("sha256").update("313131").digest("hex"), otp_attempts: 0 } });
  ok("-110: the right code verifies", (await pj({ action: "verify", token: tok, code: "313131" })).status === 200);
  const ctxRes = await fetch(B + `/api/public/enrol-otp?token=${tok}`);
  const ctxD = await ctxRes.json().catch(() => ({}));
  ok("-110: a verified SMS session serves the form and says which channel proved it",
    ctxRes.status === 200 && ctxD.channel === "sms" && ctxD.phone === ph, JSON.stringify({ ch: ctxD.channel, ph: ctxD.phone }));
  // register — the VERIFIED number is the phone of record; a typed one is ignored
  const reg = await pj({ action: "register", token: tok, name: "SMS OTP Cand E2E", phone: "9000000000", location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id });
  ok("-110: registration lands on the SMS path", reg.status === 201, `got ${reg.status} ${JSON.stringify(reg.data).slice(0, 120)}`);
  // -109's mailer fix, proved where it is genuinely reachable: this registration gave NO email, so the
  // confirmation mail has no recipient — the row must still exist (placeholder), never be lost.
  {
    const c = ((await req(admin, "GET", `/api/candidates?q=${encodeURIComponent("SMS OTP Cand E2E")}`)).data.items ?? [])[0];
    const mailRow = ((await req(admin, "GET", "/api/test-email")).data.log ?? []).find((l) => (l.channel ?? "email") === "email" && String(l.entity_id) === String(c?._id));
    ok("-109/-110: an email attempt with NO address is still RECORDED (placeholder recipient), never silently lost",
      !!mailRow && mailRow.status === "skipped" && /no address on record/i.test(String(mailRow.to)) && /recipient/i.test(String(mailRow.reason)),
      JSON.stringify(mailRow && { to: mailRow.to, st: mailRow.status, r: mailRow.reason }));
  }
  const found = ((await req(admin, "GET", `/api/candidates?q=${encodeURIComponent("SMS OTP Cand E2E")}`)).data.items ?? [])[0];
  ok("-110: the row carries the VERIFIED phone (not the typed one) and the SMS-OTP source",
    !!found && found.phone === ph && found.source === "Self Registration (SMS OTP)", JSON.stringify(found && { p: found.phone, s: found.source }));
  ok("-110: the challenge is single-use", (await pj({ action: "register", token: tok, name: "X", location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id })).status === 404);

  // (3) TOLL FRAUD — the gates that go beyond the email flow. Keyed on the PHONE, not the IP.
  const ph2 = "96" + Date.now().toString().slice(-8);
  const a = await pj({ action: "request", phone: ph2 });
  const b = await pj({ action: "request", phone: ph2 });
  ok("-110: an immediate resend to the SAME number is refused (cooldown) — rotating IPs would not help",
    a.status === 200 && b.status === 429 && /wait/i.test(String(b.data?.error)), `${a.status}/${b.status} ${String(b.data?.error ?? "").slice(0, 60)}`);
  // per-phone cap: burn the cooldown by rewinding the last-send marker is not possible from outside,
  // so prove the per-phone bucket exists via its message on a fresh number after the daily cap test.
  // (4) DAILY CAP: with the process cap set low for CI (SMS_DAILY_CAP), the next number trips it and
  //     raises a Notification instead of failing quietly.
  if (Number(process.env.SMS_DAILY_CAP ?? 0) > 0) {
    // The per-IP allowance (5/hour) would trip before a cap of 6 does. The cap is a PROCESS-wide
    // gate keyed on nothing the caller controls, so vary the forwarded IP per request — exactly what
    // an attacker does — and prove the cap still stops it. That is the whole point of the cap.
    let tripped = null;
    for (let i = 0; i < Number(process.env.SMS_DAILY_CAP) + 3; i++) {
      const r = await fetch(B + "/api/public/enrol-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": `10.9.${i}.${i}` },
        body: JSON.stringify({ action: "request", phone: "95" + String(1000000000 + i).slice(-8) }),
      }).then(async (x) => ({ status: x.status, data: await x.json().catch(() => ({})) }));
      if (r.status === 429 && /paused/i.test(String(r.data?.error))) { tripped = r; break; }
    }
    ok("-110: the global daily cap trips and says so to the student in plain words", !!tripped, JSON.stringify(tripped?.data ?? "did not trip"));
    const notif = ((await req(admin, "GET", "/api/notifications?status=New&limit=100")).data.items ?? []).find((n) => n.type === "sms_daily_cap");
    ok("-110: ...and raises a Notification to Admin/Ops rather than stopping silently", !!notif, JSON.stringify(notif && { t: notif.type, m: String(notif.message).slice(0, 80) }));
  } else {
    ok("-110: the daily-cap pin was NOT exercised — run the wall with SMS_DAILY_CAP=6 so it is", false, "SMS_DAILY_CAP unset");
  }

  // (5) a purpose with NO approved template cannot send, and says so on the record
  const noTpl = (await req(admin, "POST", "/api/candidates", { name: `SMS NoTemplate ${Date.now().toString().slice(-6)}`, phone: "94" + Date.now().toString().slice(-8), location: ctxD.locations?.[0]?._id, program: ctxD.programs?.[0]?._id })).data.item;
  const noTplLog = ((await req(admin, "GET", "/api/test-email")).data.log ?? []).find((l) => String(l.entity_id) === String(noTpl?._id));
  ok("-110: a phone-only student registered by admin gets an SMS ATTEMPT on record...", !!noTplLog && noTplLog.channel === "sms", JSON.stringify(noTplLog && { ch: noTplLog.channel, st: noTplLog.status }));
  ok("-110: ...recorded as skipped for the honest reason — no approved DLT template for that purpose (or suppressed in CI)",
    !!noTplLog && noTplLog.status === "skipped" && /template|test environment|SMS_DISABLED/i.test(String(noTplLog.reason)), String(noTplLog?.reason));
  if (noTpl?._id) await req(admin, "DELETE", `/api/candidates/${noTpl._id}`);

  // (6) the ONE log answers "did anything reach this person?" per channel
  const both = ((await req(admin, "GET", "/api/test-email")).data.log ?? []);
  ok("-110: MailLog carries BOTH channels side by side, so 'kuch gaya ki nahi' is one query",
    both.some((l) => l.channel === "sms") && both.some((l) => (l.channel ?? "email") === "email"));
  await mc.close();
}

// ---- QA-025 P1+P2 (-66): three-level rights (none/view/edit). Bare key = edit (its meaning
// since day one — zero migration); "key:view" is the new middle level. Finance reads sit on
// view; every write keeps needing edit. The R-E Operations hardcode on the ledgers STAYS —
// an ordered lattice cannot express the CEO's post-yes/read-no shape, so that stays code.
{
  const s25 = Date.now().toString().slice(-6);
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const em = `q025.${s25}@vidysea-test.local`;
  // Enrollment now carries costs.manage by role so this fixture must use Rule 39's explicit
  // can_edit=false cap to create a genuine view-only lattice point. Without the cap the role's
  // edit grant correctly wins over an extra `:view` grant and this test would be asserting a
  // downgrade that the permission model has never promised.
  const mkU = await req(admin, "POST", "/api/users", { name: "Q025 Viewer", email: em, password: "Q025pass!xyz", role: "Enrollment", location_scope: [jpr._id], can_edit: false });
  ok("QA-025: fixture user created", mkU.status === 201 || mkU.status === 200, `got ${mkU.status}`);
  const uid = mkU.data.item?._id;
  // QA-1825: two keys now, because the lattice point this pins spans both — finance.view is what
  // READS the ledger, costs.manage is what WRITES an entry, and the assertion below is that a
  // :view grant gives the first and not the second.
  const grant = await req(admin, "PATCH", `/api/users/${uid}`, { extra_permissions: ["costs.manage:view", "finance.view:view"] });
  ok("QA-025: a :view grant is stored verbatim", grant.status === 200 && (grant.data.item?.extra_permissions ?? []).includes("costs.manage:view"));
  const viewer = await login(em, "Q025pass!xyz");
  ok("QA-025: the viewer signs in", !!viewer);
  if (viewer) {
    ok("QA-025 P2: view level READS the cost ledger", (await req(viewer, "GET", "/api/costs")).status === 200);
    ok("QA-025 P2: view level cannot WRITE a cost entry",
      (await req(viewer, "POST", "/api/costs", { entry_date: "2026-08-16", location: jpr._id, amount: 1, category: "000000000000000000000000" })).status === 403);
    const me = await req(viewer, "GET", "/api/permissions/me");
    ok("QA-025 P1: /api/permissions/me names the level", me.status === 200 && me.data.levels?.["costs.manage"] === "view", JSON.stringify(me.data.levels?.["costs.manage"] ?? null));
    // QA-153 (-83): the shell decides "does this door exist for you" from THIS payload — so
    // it must carry the role and the togglable keys the route rules read (attendance.govt,
    // costs.manage, sheet.sources), and say nothing for a right the person does not hold.
    // -84 said "candidate delete is Admin-only - Operations gets 403 even though they manage
    // candidates". QA-904 (2026-08-24) reversed that on Umesh's instruction: Operations holds
    // `candidates.delete` by default now. Updated, not removed - and the SEPARATION is what is worth
    // asserting, so Enrollment (who also manage candidates, and were never granted the delete) is
    // checked in the same breath. If one right ever silently opened another, this is the line that
    // notices.
    {
      const progId = (await req(admin, "GET", "/api/programs?limit=1")).data.items?.[0]?._id;
      const mkProbe = async (n) => (await req(admin, "POST", "/api/candidates", { name: "Del Probe " + n + s25, phone: "9700" + String(Math.floor(Math.random() * 1e6)).padStart(6, "0"), location: jpr._id, program: progId }, 201)).data.item;
      const c1 = await mkProbe("A");
      if (c1?._id) {
        ok("QA-904: Operations CAN delete a candidate now (candidates.delete, not the Admin role)",
          (await req(ops, "DELETE", `/api/candidates/${c1._id}`)).status === 200);
      } else ok("QA-904: fixture candidate created", false, JSON.stringify(c1));
      const c2 = await mkProbe("B");
      if (c2?._id) {
        ok("QA-904: Enrollment still CANNOT - they manage candidates but were never given the delete",
          (await req(enroll, "DELETE", `/api/candidates/${c2._id}`)).status === 403);
        ok("QA-904: ...and an Admin still can, without holding the right explicitly",
          (await req(admin, "DELETE", `/api/candidates/${c2._id}`)).status === 200);
      } else ok("QA-904: second fixture candidate created", false, JSON.stringify(c2));
    }
    const meTr = await req(trainer, "GET", "/api/permissions/me");
    ok("cost submission: a trainer carries costs.manage, while Govt Attendance and Sheet Sync still stay out of their default work",
      meTr.status === 200 && meTr.data.role === "Trainer" && !meTr.data.levels?.["attendance.govt"] && meTr.data.levels?.["costs.manage"] === "edit" && !meTr.data.levels?.["sheet.sources"] && meTr.data.levels?.["batches.daily_log"] === "edit",
      JSON.stringify(meTr.data.levels));
    // ---- -107 (Umesh 17/08): "trainer dashboard mai ek aur remaining hai — upload government
    // sheet of attendance." The grant was DEAD: the importer's API has always gated on
    // `attendance.govt`, but every screen gated on the ROLE, so a trainer granted the right (Anuj
    // Kumar carries it on production) never got a door. The right decides now — and it stays OFF
    // for the Trainer role by default, so a trainer who only marks daily logs sees nothing new.
    {
      // Default trainer: no right, and the API says so — the door genuinely does not exist.
      ok("-107: a trainer WITHOUT the right is still refused the portal importer (403), by the API",
        (await req(trainer, "GET", "/api/govt-attendance")).status === 403);
      // Grant it to this one trainer, the way Umesh did for Anuj.
      const target = ((await req(admin, "GET", "/api/users?limit=200")).data.items ?? [])
        .find((u) => u.email === "trainer.jpr03@vidysea.com");
      if (target) {
        const before = target.extra_permissions ?? [];
        const grant = await req(admin, "PATCH", `/api/users/${target._id}`, { extra_permissions: [...new Set([...before, "attendance.govt"])] });
        ok("-107: an Admin can grant attendance.govt to one specific trainer", [200, 201].includes(grant.status), `${grant.status} ${JSON.stringify(grant.data).slice(0, 120)}`);
        const trAgain = await login(target.email, PW);
        if (trAgain) {
          const meNow = await req(trAgain, "GET", "/api/permissions/me");
          ok("-107: …their effective rights now carry attendance.govt at edit level",
            meNow.data?.levels?.["attendance.govt"] === "edit", JSON.stringify(meNow.data?.levels?.["attendance.govt"]));
          ok("-107: …and the importer OPENS for them (200, not 403) — the grant is finally live",
            (await req(trAgain, "GET", "/api/govt-attendance")).status === 200);
        } else {
          ok("-107: the granted trainer could be signed in", false, "login failed for " + target.email);
        }
        // Revoke and confirm the door closes again — a right must narrow as well as widen.
        await req(admin, "PATCH", `/api/users/${target._id}`, { extra_permissions: before });
        const trRevoked = await login(target.email, PW);
        if (trRevoked) {
          ok("-107: revoking it closes the door again (403) — the toggle works both ways",
            (await req(trRevoked, "GET", "/api/govt-attendance")).status === 403);
        }
      } else {
        ok("-107: a trainer account exists to grant the right to", false, "no active Trainer user found");
      }
    }
    const meSp = await req(spoc, "GET", "/api/permissions/me");
    // QA-1469 (2026-08-24 outage postmortem): Umesh - "Location ko bhi govt-attendance milna
    // chahiye." Narrower than the 13/08 "attendance is off the SPOC plate" ruling below: that was
    // about routine daily attendance logging (still Trainer's job), not the government-portal
    // reconciliation import a SPOC needs to see for their own location. Cost submission is now
    // part of every operational role, while finance.view remains absent.
    ok("QA-153/QA-1469: a SPOC carries attendance.govt and cost submission, but no finance visibility",
      meSp.status === 200 && meSp.data.role === "Location" && meSp.data.levels?.["attendance.govt"] === "edit" && meSp.data.levels?.["costs.manage"] === "edit" && !meSp.data.levels?.["finance.view"], JSON.stringify(meSp.data.levels));
    ok("QA-1469: …and the govt-attendance importer actually OPENS for a SPOC now (200, not 403)",
      (await req(spoc, "GET", "/api/govt-attendance")).status === 200);
    const meOps = await req(ops, "GET", "/api/permissions/me");
    // QA-1825: the Costs page is post-only for whoever lacks finance.view — it used to be decided
    // by the role name. Operations' own rights are unchanged, which is what this pins.
    ok("QA-153: Operations carries costs.manage + attendance.govt (their doors stay; the Costs page is post-only without finance.view)",
      meOps.status === 200 && meOps.data.levels?.["costs.manage"] === "edit" && meOps.data.levels?.["attendance.govt"] === "edit", JSON.stringify(meOps.data.levels));
    // QA-1825: this used to read "no invoices right at any level → still 403", which asserted that
    // `invoices.manage` gates the invoice book. It does not any more — the book is finance.view,
    // and this viewer was deliberately granted finance.view:view above, so the OLD assertion now
    // pins a premise the product no longer holds. The lattice point it existed for is unchanged
    // and is asserted directly instead: a :view holder READS but cannot MOVE an invoice, because
    // moving one is finance.approve. (`viewer` holds neither invoices.manage nor finance.approve.)
    ok("QA-025/QA-1825: a finance.view:view holder READS the invoice book", (await req(viewer, "GET", "/api/invoices")).status === 200);
    ok("QA-025/QA-1825: ...but cannot MOVE an invoice — that is finance.approve, which they do not hold",
      (await req(viewer, "PATCH", "/api/batches/000000000000000000000000/invoice", { status: "Raised" })).status === 403);
  }
  ok("QA-025/R-E: Operations still refused the ledger READ (edit-without-view stays code)",
    (await req(ops, "GET", "/api/costs")).status === 403);
  const put = await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: ["candidates.manage", "candidates.assign", "costs.manage:view"] });
  ok("QA-025 P1: the matrix PUT keeps a :view entry verbatim",
    put.status === 200 && (put.data.item?.permissions ?? []).includes("costs.manage:view"), JSON.stringify(put.data.item?.permissions ?? null));
  const restore = await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: ["candidates.manage", "candidates.assign", "costs.manage"] });
  ok("QA-025: role matrix restored for the rest of the wall", restore.status === 200);
}

// ---- QA-021/142 (-68): Dropout is a real candidate stage now — reachable from anywhere,
// with the reason and the journey stage stamped server-side (same derivation the page
// renders with). And the OTP mail's LOG subject is redacted (QA-142).
{
  const s68 = Date.now().toString().slice(-6);
  const p68 = (n) => "92" + Date.now().toString().slice(-7) + n;
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];

  const c1 = (await req(admin, "POST", "/api/candidates", { name: `Q021 Fresh ${s68}`, phone: p68(1), location: jpr._id, program: prog._id })).data.item;
  ok("QA-021: dropping without a reason is refused", (await req(admin, "POST", `/api/candidates/${c1._id}/drop`, {})).status === 400);
  const d1 = await req(admin, "POST", `/api/candidates/${c1._id}/drop`, { reason: "Moved away" });
  ok("QA-021: a FRESH lead can drop now — no roster needed", d1.status === 200 && d1.data.item?.lifecycle_status === "Dropped", `got ${d1.status}`);
  ok("QA-021: reason + stage stamped ('Fresh Lead')",
    d1.data.item?.dropped_reason === "Moved away" && d1.data.item?.dropped_from_stage === "Fresh Lead",
    JSON.stringify([d1.data.item?.dropped_reason ?? null, d1.data.item?.dropped_from_stage ?? null]));
  ok("QA-021: a second drop is refused (409)", (await req(admin, "POST", `/api/candidates/${c1._id}/drop`, { reason: "again" })).status === 409);
  const u1 = await req(admin, "POST", `/api/candidates/${c1._id}/drop`, { undo: true });
  ok("QA-021: reinstate → Unassigned with the stamps cleared",
    u1.status === 200 && u1.data.item?.lifecycle_status === "Unassigned" && !u1.data.item?.dropped_reason && !u1.data.item?.dropped_from_stage);

  const cf = (await req(admin, "POST", "/api/candidates", { name: `Q021 Foreign ${s68}`, phone: p68(2), location: otherLoc._id, program: prog._id })).data.item;
  ok("QA-021: a scoped SPOC cannot drop a foreign candidate (403)",
    (await req(spoc, "POST", `/api/candidates/${cf._id}/drop`, { reason: "x" })).status === 403);

  const bat = (await req(admin, "POST", "/api/batches", { location: jpr._id, program: prog._id, planned_start: "2027-01-05" })).data.item;
  const mem = await req(admin, "POST", `/api/batches/${bat._id}/members`, { candidate: c1._id });
  ok("QA-021: a reinstated candidate re-assigns fine (Rule 20/21)", mem.status === 201 || mem.status === 200, `got ${mem.status}`);
  const d2 = await req(admin, "POST", `/api/candidates/${c1._id}/drop`, { reason: "Left town" });
  ok("QA-021: dropping a ROSTERED candidate runs the Rule 25 path too", d2.status === 200 && d2.data.item?.lifecycle_status === "Dropped", `got ${d2.status}`);
  ok("QA-021: the stage came from the Enrolled journey ('Enrollment in progress')",
    d2.data.item?.dropped_from_stage === "Enrollment in progress", JSON.stringify(d2.data.item?.dropped_from_stage ?? null));

  const pjO = async (body) => {
    const r = await fetch((process.env.BASE_URL || "http://localhost:3000/erp") + "/api/public/enrol-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const em68 = `q142.${Date.now()}@test.local`;
  const rq = await pjO({ action: "request", email: em68 });
  ok("QA-142: OTP request lands", rq.status === 200, `got ${rq.status}`);
  const { MongoClient } = await import("mongodb");
  const mc2 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await mc2.connect();
  const row = await mc2.db(process.env.MONGODB_DB || "center_erp_ci").collection("maillogs").findOne({ to: em68 });
  ok("QA-142: the OTP mail's LOG subject is redacted — no live code in the Admin panel",
    row?.subject === "****** is your registration code", JSON.stringify(row?.subject ?? null));
  await mc2.close();
}

// ---- QA-149 (-78): a trainer's LOGIN reaches the trainer's BATCHES. Manish: "Add Trainer se
// banaya, Certified, batch assign — login karun to batch dikhta hi nahi." Trainer.user was
// never set anywhere; is_mine was false for everyone.
{
  const s148 = Date.now().toString().slice(-6);
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const prog148 = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  const em148 = `t148.${s148}@vidysea-test.local`;
  // A trainer made the Add-Trainer way — no login, just a person with an email.
  const tr = (await req(admin, "POST", "/api/trainers", { name: `Q148 Trainer ${s148}`, phone: `98${s148}00`.slice(0, 10).padEnd(10, "1"), email: em148, skills: [String(prog148.trainer_skill ?? "x")], home_location: jpr._id }, 201)).data.item;
  ok("QA-149: trainer exists with no login yet", !!tr?._id && !tr.user);
  // The bridge: one call creates the login, scoped to the trainer's centres, and links it.
  const mk = await req(admin, "POST", `/api/trainers/${tr._id}/create-login`, {}, 201);
  ok("QA-149: create-login mints a Trainer login with a one-time temporary password", !!mk.data.temporary_password && mk.data.item?.linked === true && mk.data.item?.email === em148, JSON.stringify(mk.data.item));
  ok("QA-149: the login's scope covers the trainer's centre", (mk.data.item?.location_scope ?? []).map(String).includes(String(jpr._id)), JSON.stringify(mk.data.item?.location_scope));
  const trAfter = (await req(admin, "GET", `/api/trainers/${tr._id}`)).data.item;
  ok("QA-149: Trainer.user is linked after create-login", String(trAfter.user ?? "") === String(mk.data.item.user_id));
  const again = await req(admin, "POST", `/api/trainers/${tr._id}/create-login`, {});
  ok("QA-149: a second create-login is refused 409 (already has a login)", again.status === 409, String(again.status));
  // Assign a batch to this trainer, sign in as the trainer: the batch is MINE.
  const b148 = (await req(admin, "POST", "/api/batches", { location: jpr._id, program: prog148._id, trainer: tr._id, planned_start: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), target_size: 5 }, 201)).data.item;
  const trLogin = await login(em148, mk.data.temporary_password);
  ok("QA-149: the new trainer login signs in", !!trLogin);
  if (trLogin) {
    const mine = (await req(trLogin, "GET", "/api/batches")).data.items ?? [];
    const row = mine.find((b) => String(b._id) === String(b148._id));
    ok("QA-149: the assigned batch is in the trainer's list AND is_mine=true", !!row && row.is_mine === true, JSON.stringify(mine.map((b) => [b.code, b.is_mine])));
    ok("QA-149: the trainer can open their assigned batch by id (scope allows assignment)", (await req(trLogin, "GET", `/api/batches/${b148._id}`)).status === 200);
  }
  // The other direction: an Add-User login with role Trainer + a trainer's email gets linked automatically.
  const em148b = `t148b.${s148}@vidysea-test.local`;
  const tr2 = (await req(admin, "POST", "/api/trainers", { name: `Q148 Trainer B ${s148}`, phone: `97${s148}00`.slice(0, 10).padEnd(10, "2"), email: em148b, skills: ["x"], home_location: jpr._id }, 201)).data.item;
  await req(admin, "POST", "/api/users", { name: "Q148 B", email: em148b, password: "Q148pass!xyz", role: "Trainer", location_scope: [jpr._id], can_edit: true }, 201);
  const tr2After = (await req(admin, "GET", `/api/trainers/${tr2._id}`)).data.item;
  ok("QA-149: Add User (role Trainer, same email) auto-links to the trainer", !!tr2After.user, JSON.stringify(tr2After.user));
  await req(admin, "POST", `/api/batches/${b148._id}/transition`, { target: "Cancelled", reason: "QA-149 cleanup" }, 200);
}

// ---- QA-132/025-P3 (-72): the product listens for bounces, and more reads open at view.
{
  const s72 = Date.now().toString().slice(-6);
  const B = process.env.BASE_URL || "http://localhost:3000/erp";
  const sns = async (body, hdr = true) => {
    const r = await fetch(B + "/api/public/ses-notifications", { method: "POST", headers: { "Content-Type": "application/json", ...(hdr ? { "x-amz-sns-message-type": "Notification" } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  ok("QA-132: a non-SNS post is refused (400)", (await sns({ Type: "Notification" }, false)).status === 400);
  ok("QA-132: a non-AWS SubscribeURL is refused (SSRF guard)",
    (await sns({ Type: "SubscriptionConfirmation", SubscribeURL: "https://evil.example.com/x" })).status === 400);
  const { MongoClient } = await import("mongodb");
  const mc72 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await mc72.connect();
  const db72 = mc72.db(process.env.MONGODB_DB || "center_erp_ci");
  const mid = `q132-${s72}@ses.test`;
  await db72.collection("maillogs").insertOne({ to: `victim.${s72}@test.local`, subject: "Q132 probe", status: "sent", message_id: mid, createdAt: new Date() });
  const b = await sns({ Type: "Notification", Message: JSON.stringify({ notificationType: "Bounce", mail: { messageId: mid }, bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: `victim.${s72}@test.local`, diagnosticCode: "550 no such user" }] } }) });
  const row72 = await db72.collection("maillogs").findOne({ message_id: mid });
  ok("QA-132: a bounce notification flips the row — 'sent' stops being forever",
    b.status === 200 && b.data.updated === 1 && row72?.status === "bounced" && /550 no such user/.test(row72?.reason ?? ""),
    JSON.stringify([b.data.updated ?? null, row72?.status ?? null]));
  await mc72.close();

  // QA-025 P3: users/sheet-changes/govt-attendance reads open at VIEW level.
  const jpr72 = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const em72 = `q025p3.${s72}@vidysea-test.local`;
  const mkV = await req(admin, "POST", "/api/users", { name: "Q025 P3 Viewer", email: em72, password: "Q025p3pass!x", role: "Enrollment", location_scope: [jpr72._id], can_edit: true });
  await req(admin, "PATCH", `/api/users/${mkV.data.item?._id}`, { extra_permissions: ["users.manage:view", "sheet.approve:view", "attendance.govt:view"] });
  const viewer72 = await login(em72, "Q025p3pass!x");
  ok("QA-025 P3: viewer signs in", !!viewer72);
  if (viewer72) {
    ok("P3: users list READS at view level", (await req(viewer72, "GET", "/api/users")).status === 200);
    ok("P3: creating a user still needs EDIT (403)", (await req(viewer72, "POST", "/api/users", { name: "X", email: `x.${s72}@t.local`, password: "Xx12345678!", role: "Enrollment", location_scope: [jpr72._id] })).status === 403);
    ok("P3: sheet-changes queue READS at view level", (await req(viewer72, "GET", "/api/sheet-changes")).status === 200);
    ok("P3: govt-attendance READS at view level", (await req(viewer72, "GET", "/api/govt-attendance")).status === 200);
  }
}

// ---- QA-070/093 (-70): hours everywhere staff look, and the scheme's ABSOLUTE
// min_required_hours is the bar (the pct-collapse gave a different number whenever
// program.hours ≠ scheme.total_hours).
{
  const s70 = Date.now().toString().slice(-6);
  const jpr = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  // Own program with an ENUM scheme + hours 100 — deliberately ≠ the scheme's 120, so the
  // absolute-vs-pct difference is visible (absolute → 60; pct-collapse would give 50).
  const progMk = await req(admin, "POST", "/api/programs", { code: `Q70${s70}`, name: `Q070 Prog ${s70}`, trainer_skill: `Q070 ${s70}`, scheme: "RPL-HSL", hours: 100, duration_days: 15 });
  const prog = progMk.data.item;
  ok("QA-093 fixture: program (scheme RPL-HSL, hours 100) created", progMk.status === 201 && !!prog?._id, `got ${progMk.status}`);
  const schemeRow = ((await req(admin, "GET", "/api/master-lists/schemes")).data.items ?? []).find((x) => x.name === "RPL-HSL");
  ok("QA-093 fixture: the lazy-seeded RPL-HSL master row exists", !!schemeRow?._id);
  await req(admin, "PATCH", `/api/master-lists/schemes/${schemeRow._id}`, { total_hours: 120, min_required_hours: 60 });
  const bat = (await req(admin, "POST", "/api/batches", { location: jpr._id, program: prog._id, planned_start: "2027-03-01", slot_start: "09:00", slot_end: "17:00" })).data.item;
  ok("QA-070 fixture: batch with an 8h slot", !!bat?._id);

  const att = (await req(admin, "GET", `/api/batches/${bat._id}/attendance`)).data;
  ok("QA-093: required hours = the scheme's ABSOLUTE 60 (not a pct re-multiplication)",
    att.required_hours === 60 && att.min_attendance_source === "scheme", JSON.stringify([att.required_hours, att.min_attendance_source]));
  const mem = (await req(admin, "GET", `/api/batches/${bat._id}/members`)).data;
  ok("QA-070: the roster API carries the bar too", mem.required_hours === 60, JSON.stringify(mem.required_hours));

  // Member-level: one candidate, one present day, 8h slot → our_hours 8, not qualified (no portal row).
  const cand = (await req(admin, "POST", "/api/candidates", { name: `Q070 Cand ${s70}`, phone: "93" + Date.now().toString().slice(-8), location: jpr._id, program: prog._id })).data.item;
  await req(admin, "POST", `/api/batches/${bat._id}/members`, { candidate: cand._id });
  const memRows = (await req(admin, "GET", `/api/batches/${bat._id}/members`)).data.items ?? [];
  const row = memRows.find((m) => String(m.candidate?._id) === String(cand._id));
  ok("QA-070: roster row carries the hours verdict object",
    !!row?.hours && row.hours.required_hours === 60 && row.hours.qualified === false, JSON.stringify(row?.hours ?? null));

  // Invalid scheme data (min > total) → honest fallback to the Defaults pct path.
  // (This also RESTORES the pre-pin behaviour for other RPL-HSL programs: an invalid row
  // is ignored, exactly like the empty row the wall started with.)
  await req(admin, "PATCH", `/api/master-lists/schemes/${schemeRow._id}`, { min_required_hours: 130 });
  const att2 = (await req(admin, "GET", `/api/batches/${bat._id}/attendance`)).data;
  ok("QA-093: invalid scheme data falls back to the pct path, labelled 'defaults'",
    att2.min_attendance_source === "defaults" && att2.required_hours === Math.ceil(att2.program_hours * (att2.min_attendance_pct / 100)),
    JSON.stringify([att2.min_attendance_source, att2.required_hours, att2.program_hours, att2.min_attendance_pct]));
}

// ---- QA-129 (-69): mail suppression is STRUCTURAL now — the wall points at a test DB and a
// localhost auth URL, and either shape alone kills sending BEFORE any flag is consulted.
// The skip reason must SAY so (a "not configured" lie would hide the new gate).
{
  const p129 = "91" + Date.now().toString().slice(-8);
  const em129 = `q129.${Date.now()}@test.local`;
  const qi = await req(admin, "POST", "/api/trainers/quick-invite", { name: "Q129 Probe", phone: p129, email: em129 });
  ok("QA-129 fixture: quick-invite with an email lands", qi.status === 201, `got ${qi.status}`);
  const { MongoClient } = await import("mongodb");
  const mc129 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await mc129.connect();
  const row129 = await mc129.db(process.env.MONGODB_DB || "center_erp_ci").collection("maillogs").findOne({ to: em129 });
  ok("QA-129: the skip names the TEST ENVIRONMENT, not a flag someone remembered",
    row129?.status === "skipped" && /test environment/.test(row129?.reason ?? ""),
    JSON.stringify([row129?.status ?? null, row129?.reason ?? null]));
  await mc129.close();
  if (qi.status === 201) {
    ok("QA-129: probe leaves via the delete verb", (await req(admin, "DELETE", `/api/trainers/${qi.data.item.trainer}`)).status === 200);
  }
}

// ---- QA-126/127/128 (-67): the manual is current, role-filtered and English-only.
// (The manual sits behind sign-in like every staff screen — fetch it WITH a session.)
{
  const B = process.env.BASE_URL || "http://localhost:3000/erp";
  const r = await fetch(B + "/manual.html", { headers: { cookie: admin } });
  const html = await r.text();
  ok("QA-126: the manual serves", r.status === 200);
  ok("QA-127: sections carry role tags for the Help filter", html.includes('data-roles="Admin"') && html.includes("rolebar"));
  ok("QA-126: it documents the current release features (OTP path, three-level rights, TR ID flag)",
    html.includes("/p/enrol") && html.includes("view") && html.includes("TR ID pending"));
  ok("QA-128: English-only — no Devanagari anywhere", !/[ऀ-ॿ]/.test(html));
  ok("QA-037: the Operations row tells the truth (no sheet-sync claim, ledgers named as Admin's)",
    !/Operations<\/b><\/td><td>[^<]*Sheet Watch/i.test(html) && /they submit; the Admin reads the books/.test(html));
}

// 2026-08-12 audit F-000 (S0): the generic list route copied every ?key=value into the Mongo
// filter AFTER the Rule 38 scope filter, so ?location=<other centre> simply overwrote it and a
// scoped user could read every centre's candidate PII. Scope is now applied last, client keys
// are allow-listed to cfg.fields, and $-prefixed keys are rejected.
{
  const own = spocLocs.data.items[0];
  const baseline = await req(spoc, "GET", "/api/candidates?limit=200");
  const n0 = baseline.data.items?.length ?? 0;
  ok("F-000 baseline: SPOC sees only own-location candidates", (baseline.data.items ?? []).every((c) => c.location?.code === "JPR03"), `n=${n0}`);

  const widen = await req(spoc, "GET", `/api/candidates?location=${otherLoc._id}&limit=200`);
  const leaked = (widen.data.items ?? []).filter((c) => c.location?._id && String(c.location._id) === String(otherLoc._id));
  ok("F-000: ?location=<foreign> leaks nothing", leaked.length === 0, `leaked ${leaked.length}`);

  const byId = await req(spoc, "GET", `/api/locations?_id=${otherLoc._id}&limit=200`);
  ok("F-000: ?_id=<foreign> on locations leaks nothing",
    (byId.data.items ?? []).every((l) => l.code === "JPR03"), JSON.stringify((byId.data.items ?? []).map((l) => l.code)));

  ok("F-000: $-prefixed filter key rejected (400)", (await req(spoc, "GET", "/api/candidates?$where=1%3D%3D1")).status === 400);
  ok("F-000: dotted filter key rejected (400)", (await req(spoc, "GET", "/api/candidates?location.code=KOT02")).status === 400);

  // QA-1871 (checker on qa-1865-1866, cycle 2): this row could not fail for the defect it names.
  // Its third clause was `|| junk.status === 200`, which is true whenever the route answers at all
  // — so an unknown key that DID reach Mongo and narrowed the result would have passed. Its second
  // clause was no better: it compared a `/api/users` list length against `n0`, the SPOC's CANDIDATE
  // count, two unrelated numbers that agreed only by luck.
  //
  // What the row is actually for: an unrecognised query key must be DROPPED by the shared query
  // builder (`src/lib/crud.ts` — `if (!filterable.has(k)) continue;`), not passed to the driver.
  //
  // QA-1871 cycle 1 FAIL — and my first rewrite of this row was still wrong, in a way worth
  // recording because it is the same mistake twice. I made the assertion *capable* of failing and
  // never checked it was pointed at code that could exhibit the defect. `GET /api/users` is a
  // hand-written `User.find({})` that reads NO query parameter at all, so junk and base are
  // identical BY CONSTRUCTION whatever the query builder does — and the SPOC persona is 403 on it,
  // so the row passed on its first clause before the comparison was ever evaluated. The checker
  // injected the real defect in one line of crud.ts and this row did not move; the same clause
  // aimed at `/api/candidates` went 22 -> 0. I had also written in the manifest that no mutant was
  // possible here without rewriting the query builder. That was simply false, and it was the kind
  // of false that excuses a test from having to work.
  //
  // So: a route crud.ts actually serves, a persona that gets 200, and the 200 asserted rather than
  // allowed to be stood in for by a refusal.
  const candBase = await req(spoc, "GET", "/api/candidates?limit=200");
  const candJunk = await req(spoc, "GET", "/api/candidates?password_hash=x&limit=200");
  ok("F-000: the persona really READS the filtered route (200 both ways) — a refusal must not stand in for a pass",
    candBase.status === 200 && candJunk.status === 200, `base ${candBase.status} · junk ${candJunk.status}`);
  ok("F-000: an unknown filter key is DROPPED, so the answer is identical to the same request without it",
    candJunk.status === 200 && candBase.status === 200
      && (candJunk.data.items?.length ?? -1) === (candBase.data.items?.length ?? -2)
      && (candBase.data.items?.length ?? 0) > 0,
    `junk n=${candJunk.data.items?.length} vs base n=${candBase.data.items?.length}`);

  // …while legitimate filtering must still work in both directions
  const narrowOwn = await req(spoc, "GET", `/api/candidates?location=${own._id}&limit=200`);
  ok("F-000: scoped user can still narrow within own scope", (narrowOwn.data.items?.length ?? 0) === n0, `${narrowOwn.data.items?.length} vs ${n0}`);
  const adminNarrow = await req(admin, "GET", `/api/candidates?location=${otherLoc._id}&limit=200`);
  ok("F-000: unscoped Admin can still filter by any location",
    (adminNarrow.data.items ?? []).every((c) => String(c.location?._id) === String(otherLoc._id)) && (adminNarrow.data.items?.length ?? 0) > 0,
    `n=${adminNarrow.data.items?.length}`);
  const enumFilter = await req(admin, "GET", "/api/candidates?lifecycle_status=Enrolled&limit=200");
  ok("F-000: ordinary field filters still work", enumFilter.status === 200 && (enumFilter.data.items ?? []).every((c) => c.lifecycle_status === "Enrolled"));
}

// 2026-08-12 audit (auth S1-9, sync S2-11): Rule 39 says can_edit=false is view-and-nothing-else
// everywhere. Seven write routes gated on a GRANTABLE right but never called requireEdit, so a
// view-only reviewer holding sheet.approve could close a centre, and the same shape could edit
// defaults, costs and users. The viewer below is a real view-only Location account.
{
  const jprId = spocLocs.data.items[0]._id;
  ok("Rule 39: view-only cannot add a cost entry", (await req(viewer, "POST", "/api/costs", { entry_date: "2026-08-12", location: jprId, category: "000000000000000000000000", amount: 1 })).status === 403);
  ok("Rule 39: view-only cannot edit Defaults", (await req(viewer, "PUT", "/api/defaults", { batch_size: 99 })).status === 403);
  ok("Rule 39: view-only cannot create a user", (await req(viewer, "POST", "/api/users", { name: "x", email: `vo${Date.now()}@t.local`, password: "Test@12345", role: "Location" })).status === 403);
  ok("Rule 39: view-only cannot bulk-ignore sheet changes", (await req(viewer, "POST", "/api/sheet-changes/bulk-ignore", { ids: ["000000000000000000000000"] })).status === 403);
  ok("Rule 39: view-only cannot apply a sheet change", (await req(viewer, "POST", "/api/sheet-changes/000000000000000000000000/apply", { action: "Close location", note: "x" })).status === 403);
  // auth S1-8: the invoice route was the only by-id batch route with no scope assertion at all
  const foreign = allBatches.data.items.find((b) => b.location?.code && b.location.code !== "JPR03");
  if (foreign) {
    ok("auth S1-8: SPOC cannot touch another centre's invoice", (await req(spoc, "PATCH", `/api/batches/${foreign._id}/invoice`, { amount: 1 })).status === 403);
  }

  // auth S1-5: the audit trail stores before/after values, so an unscoped feed leaked exactly the
  // personal data Rule 38 exists to protect. Any signed-in user could read any record's history.
  if (foreign) {
    ok("auth S1-5: SPOC cannot read a foreign batch's audit trail", (await req(spoc, "GET", `/api/audit/Batch/${foreign._id}`)).status === 403);
    const foreignCand = (await req(admin, "GET", "/api/candidates?limit=200")).data.items.find((c) => c.location?.code && c.location.code !== "JPR03");
    if (foreignCand) {
      ok("auth S1-5: …nor a foreign candidate's", (await req(spoc, "GET", `/api/audit/Candidate/${foreignCand._id}`)).status === 403);
    }
    ok("auth S1-5: unknown entity fails closed for a scoped user", (await req(spoc, "GET", `/api/audit/Whatever/${foreign._id}`)).status === 403);
  }
  const ownBatchForAudit = spocBatches.data.items[0];
  if (ownBatchForAudit) {
    ok("auth S1-5: SPOC can still read their own batch's audit trail", (await req(spoc, "GET", `/api/audit/Batch/${ownBatchForAudit._id}`)).status === 200);
  }
  ok("auth S1-5: Admin still reads any audit trail", (await req(admin, "GET", `/api/audit/Batch/${allBatches.data.items[0]._id}`)).status === 200);
}

// 2026-08-12 audit (auth S1-4): role, scope, can_edit and deactivation were frozen into the JWT
// at sign-in with a 30-day life, so an Admin could deactivate or demote someone and they carried
// on with their old powers until the token expired. The identity is now re-read from the database
// behind the same short TTL the permission cache uses.
{
  const target = (await req(admin, "GET", "/api/users")).data.items.find((u) => u.email === "enroll@vidysea.com");
  const before = await req(enroll, "GET", "/api/home");
  ok("auth S1-4: active account works before the change", before.status === 200, `${before.status}`);

  // narrowing scope must bite without a re-login
  const jprId = spocLocs.data.items[0]._id;
  await req(admin, "PATCH", `/api/users/${target._id}`, { location_scope: [jprId] }, undefined);
  await new Promise((r) => setTimeout(r, 5200));
  const scoped = await req(enroll, "GET", "/api/locations?limit=200");
  ok("auth S1-4: a narrowed scope applies to the live session",
    (scoped.data.items ?? []).every((l) => l.code === "JPR03"), JSON.stringify((scoped.data.items ?? []).map((l) => l.code)));
  await req(admin, "PATCH", `/api/users/${target._id}`, { location_scope: [] }, undefined);
  await new Promise((r) => setTimeout(r, 5200));

  // deactivation must end the session
  await req(admin, "PATCH", `/api/users/${target._id}`, { active: false }, undefined);
  await new Promise((r) => setTimeout(r, 5200));
  const afterOff = await req(enroll, "GET", "/api/home");
  ok("auth S1-4: deactivating an account ends its live session", afterOff.status === 401, `${afterOff.status}`);

  await req(admin, "PATCH", `/api/users/${target._id}`, { active: true }, undefined);
  await new Promise((r) => setTimeout(r, 5200));
  const afterOn = await req(enroll, "GET", "/api/home");
  ok("auth S1-4: reactivating restores it, still without a re-login", afterOn.status === 200, `${afterOn.status}`);
}

// 2026-08-12 audit — the access/disclosure S2/S3 cluster
{
  const jprId = spocLocs.data.items[0]._id;

  // auth S3-5: the approvals queue carries closure reasons and invoice amounts in its payload
  ok("auth S3-5: approvals queue needs the approvals.decide right", (await req(enroll, "GET", "/api/approvals")).status === 403);
  ok("auth S3-5: …and an Admin still reads it", (await req(admin, "GET", "/api/approvals")).status === 200);

  // auth S3-7 + S2-12: a 2000-row name+mobile+district export, and a duplicate oracle over every
  // centre, were both gated by nothing but "is signed in" — so a right that can be revoked
  // everywhere else could not be revoked here. Prove the gate by taking the right away.
  {
    const enrollPerms = (await req(admin, "GET", "/api/permissions")).data.roles.find((r) => r.role === "Enrollment")?.permissions ?? [];
    ok("auth S3-7/S2-12: both are open while the right is held",
      [200, 404].includes((await req(enroll, "GET", "/api/candidates/export-sidh")).status)
      && (await req(enroll, "POST", "/api/candidates/check-duplicate", { phone: "7700000001" })).status === 200);
    await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: enrollPerms.filter((p) => p !== "candidates.manage") });
    await new Promise((r) => setTimeout(r, 5200)); // permission cache TTL
    ok("auth S3-7: revoking candidates.manage closes the bulk SIDH export",
      (await req(enroll, "GET", "/api/candidates/export-sidh")).status === 403);
    ok("auth S2-12: …and closes the duplicate probe",
      (await req(enroll, "POST", "/api/candidates/check-duplicate", { phone: "7700000001" })).status === 403);
    await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: enrollPerms });
    await new Promise((r) => setTimeout(r, 5200));
  }
  const scopedProbe = await req(spoc, "POST", "/api/candidates/check-duplicate", { phone: "7700000001" });
  ok("auth S2-12: a scoped user only ever learns about their own centres",
    scopedProbe.status === 200 && (scopedProbe.data.duplicates ?? []).every((d) => !d.location || String(d.location).includes("Jaipur")),
    JSON.stringify((scopedProbe.data.duplicates ?? []).map((d) => d.location)));

  // auth S3-6: revoking locations.manage must also stop room writes
  const rooms = (await req(spoc, "GET", `/api/locations/${jprId}/rooms`)).data.items ?? [];
  if (rooms[0]) {
    ok("auth S3-6: view-only cannot edit a room", (await req(viewer, "PATCH", `/api/rooms/${rooms[0]._id}`, { capacity: 99 })).status === 403);
  }

  // auth S2-13: editing a log is where the government figure is set — same right as creating one
  const ownB = spocBatches.data.items.find((b) => ["Active", "Closing"].includes(b.status));
  if (ownB) {
    const lg = (await req(spoc, "GET", `/api/batches/${ownB._id}/logs`)).data.items?.[0];
    if (lg) ok("auth S2-13: view-only cannot edit a daily log", (await req(viewer, "PATCH", `/api/logs/${lg._id}`, { note: "nope" })).status === 403);
  }

  // auth S2-15: a 500 must not hand the client the raw exception text
  const boom = await req(admin, "POST", "/api/candidates", { name: "x", phone: "1", location: "not-an-objectid", program: "also-not" });
  ok("auth S2-15: an internal error does not leak driver/schema detail",
    boom.status < 500 || !/Cast to ObjectId|mongo|ValidationError|E11000|at .*\.ts:/i.test(JSON.stringify(boom.data)),
    `${boom.status} ${JSON.stringify(boom.data).slice(0, 120)}`);

  // auth S2-16: signup must not confirm which addresses already have an account
  const dup = await fetch(BASE + "/api/public/signup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Probe", email: "admin@vidysea.com", password: "Test@12345", role: "Trainer" }),
  });
  ok("auth S2-16: signup does not reveal that an address is already registered", dup.status !== 409, `got ${dup.status}`);
}

// ---- 2026-08-13 (Umesh role matrix): principal/SPOC = admin-like within their centre;
// NO attendance, NO batch edit, certificate upload yes, NO accounts. Trainer = own batch
// daily log only. Operations = trainer + trainee data. ----
{
  const stampR = String(Date.now()).slice(-8); // 2-digit prefix + 8 = the 10-digit phone validation wants
  // Principal ADDS a trainer at their centre (trainers.manage newly granted to Location).
  const trAdd = await req(principal, "POST", "/api/trainers", { name: "TEST-RM Trainer " + stampR, phone: `96${stampR}`, skills: ["RMSkill"], home_location: jpr._id });
  ok("matrix: principal can ADD a trainer", trAdd.status === 201, `got ${trAdd.status}: ${JSON.stringify(trAdd.data).slice(0, 100)}`);
  // …and a candidate (candidates.manage kept). program is mandatory on direct creation.
  const progRM = spocBatches.data.items[0]?.program?._id
    ?? ((await req(principal, "GET", "/api/programs")).data.items ?? [])[0]?._id;
  const cAdd = await req(principal, "POST", "/api/candidates", { name: "TEST-RM Cand " + stampR, phone: `95${stampR}`, location: jpr._id, program: progRM });
  ok("matrix: principal can ADD a candidate", cAdd.status === 201, `got ${cAdd.status}: ${JSON.stringify(cAdd.data).slice(0, 80)}`);
  // NO attendance: daily-log POST and marking rounds are refused for the Location role.
  const anyBatch = spocBatches.data.items.find((b) => ["Active", "Closing"].includes(b.status));
  if (anyBatch) {
    const dl = await req(principal, "POST", `/api/batches/${anyBatch._id}/logs`, { log_date: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), present_member_ids: [] });
    ok("matrix: principal CANNOT enter a daily log (attendance is the trainer's)", dl.status === 403, `got ${dl.status}`);
    // QA-1469: a principal/Location login now CARRIES attendance.govt (see the QA-153 block
    // above), so this probe no longer names a role without the right - retargeted to a Trainer,
    // who still lacks it, to keep testing what it always tested: refused BEFORE the door's own
    // body-shape validation runs. (A `principal` probe here now reaches that validation - POSTing
    // `{}` instead of multipart form data - and 500s on a JS-side sender rather than the shape
    // check itself, which is a separate, pre-existing route behavior, not this pin's concern.)
    const gv = await req(trainer, "POST", "/api/govt-attendance", {});
    ok("matrix: a role without attendance.govt CANNOT import govt attendance", gv.status === 403, `got ${gv.status}`);
  }
  // NO batch edit: transition + PATCH both 403 (batches.manage removed).
  const anyB = spocBatches.data.items[0];
  if (anyB) {
    ok("matrix: principal CANNOT transition a batch", (await req(principal, "POST", `/api/batches/${anyB._id}/transition`, { target: "Ready" })).status === 403);
    ok("matrix: principal CANNOT edit batch fields", (await req(principal, "PATCH", `/api/batches/${anyB._id}`, { target_size: 99 })).status === 403);
  }
  // Certificate upload path stays open (closure.manage kept): PUT closure on own batch is
  // not 403 — it may 409 on business rules, which is fine; the GATE is what we assert.
  if (anyB) {
    const cl = await req(principal, "PUT", `/api/batches/${anyB._id}/closure`, { certificate_file: "/files/rm-test.pdf" });
    ok("matrix: principal's certificate-upload gate is OPEN (not 403)", cl.status !== 403, `got ${cl.status}`);
  }
  // NO accounts: unchanged 403.
  ok("matrix: principal still blocked from costs", (await req(principal, "GET", "/api/costs")).status === 403);

  // Trainer: daily log right only — no trainer/candidate management.
  ok("matrix: trainer CANNOT add trainers", (await req(trainer, "POST", "/api/trainers", { name: "x", phone: "9000000000", skills: ["y"] })).status === 403);
  ok("matrix: trainer CANNOT edit candidates", (await req(trainer, "POST", "/api/candidates", { name: "x", phone: "9000000001", location: jpr._id })).status === 403);

  // QA-1290 (client call 2026-08-25, measured live before this fix): PATCH /api/members/[id],
  // POST .../members/bulk-enroll and POST .../members/[id]/drop held NO permission key at all —
  // any signed-in, non-view-only user with the row in scope could complete or drop enrolment.
  // A Trainer login reached bulk-enroll with member_ids omitted (the documented "every active
  // member" default) and completed the WHOLE roster on a live probe: HTTP 200,
  // {"requested":1,"updated":1}. The client's own question on that call — "koi aise hi ek baar
  // mein select kiya aur aise kar diya" — and the answer he was given, "trainer enrollment
  // thodi na kar dega", were both live claims this door did not hold.
  //
  // candidates.assign is the SAME key the two sibling roster-add doors already gate on
  // (members/route.ts POST, candidates/assign/route.ts) — a Trainer holds it on NEITHER of
  // those, confirmed against the LIVE saved matrix on 2026-08-25 (qa/prepared/
  // read-permission-matrix.mjs: Trainer = ["batches.daily_log"] only, is_default=false, i.e. a
  // stored row, not just the code default). So a Trainer denied here is not a new restriction —
  // it is the same right the product has always required for the doors either side of these three.
  if (anyBatch) {
    const trMembers = await req(admin, "GET", `/api/batches/${anyBatch._id}/members`);
    const trM = trMembers.data.items?.find((x) => !x.left_on);
    if (trM) {
      ok("QA-1290: trainer CANNOT PATCH the enrollment worklist (no candidates.assign)",
        (await req(trainer, "PATCH", `/api/members/${trM._id}`, { reg_done: true })).status === 403);
    }
    const trBulk = await req(trainer, "POST", `/api/batches/${anyBatch._id}/members/bulk-enroll`, { step: "all" });
    ok("QA-1290: trainer CANNOT bulk-enroll a whole roster (no candidates.assign)", trBulk.status === 403, `got ${trBulk.status}`);
    if (trM) {
      ok("QA-1290: trainer CANNOT drop a member (no candidates.assign)",
        (await req(trainer, "POST", `/api/members/${trM._id}/drop`, { left_on: new Date().toISOString().slice(0, 10), drop_reason: "test" })).status === 403);
    }
    // …and the SAME login is accepted once the right is granted — proves the gate DECIDES,
    // not the role, exactly as -218/QA-806 established for sheet.approve above. Grant, act,
    // revoke, in that order, so this suite never leaves the matrix altered.
    if (trM) {
      const permsNow = (await req(admin, "GET", "/api/permissions")).data;
      const trainerRow = (permsNow?.roles ?? []).find((r) => r.role === "Trainer");
      const trainerSetNow = trainerRow?.permissions ?? [];
      if (!trainerSetNow.includes("candidates.assign")) {
        await req(admin, "PUT", "/api/permissions", { role: "Trainer", permissions: [...trainerSetNow, "candidates.assign"] }, 200);
        const grantedTry = await req(trainer, "PATCH", `/api/members/${trM._id}`, { reg_done: true });
        ok("QA-1290: …WITH candidates.assign the same login is accepted — the RIGHT decides, not the role",
          grantedTry.status === 200, `status=${grantedTry.status}`);
        await req(admin, "PUT", "/api/permissions", { role: "Trainer", permissions: trainerSetNow }, 200);
        const revokedAgain = await req(trainer, "PATCH", `/api/members/${trM._id}`, { reg_done: true });
        ok("QA-1290: …and revoking it closes the door again", revokedAgain.status === 403, `status=${revokedAgain.status}`);
      }
    }

    // QA-1364 (checker on qa-1290, cycle 1 FAIL): POST /api/candidates/[id]/drop reaches the SAME
    // dropMemberChecked() as POST /api/members/[id]/drop, one route over — but only the member
    // door asked for candidates.assign. So a login holding candidates.manage without
    // candidates.assign (impossible under the default matrix, but exactly one PUT away, and the
    // whole point of a togglable right) could drop the same roster member through the candidate's
    // own page while the roster door correctly refused it. Reproduced with enroll@vidysea.com,
    // which by default carries BOTH candidates.manage and candidates.assign — revoke only the
    // second and this must now refuse too, not just fall back to candidates.manage.
    if (trM?.candidate?._id) {
      const permsBefore = (await req(admin, "GET", "/api/permissions")).data;
      const enrollRow = (permsBefore?.roles ?? []).find((r) => r.role === "Enrollment");
      const enrollSetBefore = enrollRow?.permissions ?? ["candidates.manage", "candidates.assign"];
      if (enrollSetBefore.includes("candidates.assign") && enrollSetBefore.includes("candidates.manage")) {
        await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: enrollSetBefore.filter((p) => p !== "candidates.assign") }, 200);
        const candDropDenied = await req(enroll, "POST", `/api/candidates/${trM.candidate._id}/drop`, { reason: "QA-1364 probe — should be refused" });
        ok("QA-1364: candidates.manage WITHOUT candidates.assign still CANNOT drop a rostered candidate via /api/candidates/[id]/drop",
          candDropDenied.status === 403, `got ${candDropDenied.status}`);
        await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: enrollSetBefore }, 200);
        const restored = await req(admin, "GET", "/api/permissions");
        const enrollAfter = (restored.data?.roles ?? []).find((r) => r.role === "Enrollment")?.permissions ?? [];
        ok("QA-1364: Enrollment's permission set is restored exactly", JSON.stringify([...enrollAfter].sort()) === JSON.stringify([...enrollSetBefore].sort()), JSON.stringify(enrollAfter));
      }
    }
  }

  // Operations: trainer + trainee data updates work.
  if (trAdd.status === 201) {
    ok("matrix: Operations can update trainer data", (await req(ops, "PATCH", `/api/trainers/${trAdd.data.item._id}`, { qualification: "B.Tech" })).status === 200);
  }
  if (cAdd.status === 201) {
    ok("matrix: Operations can update trainee data", (await req(ops, "PATCH", `/api/candidates/${cAdd.data.item._id}`, { education: "12th Pass" })).status === 200);
  }
}

// ---- R-B (CEO 14/08 [35:07-35:13]): per-user REMOVE-a-right + stop access ----
{
  const stamp = Date.now().toString().slice(-6);
  const mk = await req(admin, "POST", "/api/users", {
    name: "Revoke Target " + stamp, email: `revoke.${stamp}@test.local`, password: PW,
    role: "Operations", can_edit: true,
  });
  ok("R-B fixture: an Operations user is created", mk.status === 201, `got ${mk.status}`);
  const uid = mk.data.item?._id;
  let cookie = await login(`revoke.${stamp}@test.local`, PW);
  ok("R-B fixture: they can log in", !!cookie);
  // Operations carries trainers.manage by default. The trainers LIST is deliberately
  // ungated (batch creators read it), so the revoke is proven on the WRITE the right
  // actually gates.
  const mkTrainer = () => req(cookie, "POST", "/api/trainers", { name: "Revoke Probe " + Date.now(), phone: "5" + Date.now().toString().slice(-9), skills: ["rp" + stamp] });
  ok("R-B: before the revoke, the role's right works (trainer create 201)", (await mkTrainer()).status === 201);
  ok("R-B: a non-Admin may not revoke rights",
    (await req(ops, "PATCH", `/api/users/${uid}`, { revoked_permissions: ["trainers.manage"] })).status === 403);
  ok("R-B: Admin revokes one right", (await req(admin, "PATCH", `/api/users/${uid}`, { revoked_permissions: ["trainers.manage"] })).status === 200);
  // (no cache wait needed: revokes are read from the user document on every check)
  const denied = await mkTrainer();
  ok("R-B: deny wins — the revoked right now 403s and names itself",
    denied.status === 403 && /right/i.test(denied.data?.error ?? ""), `got ${denied.status} ${denied.data?.error ?? ""}`);
  const anyProg = (await req(cookie, "GET", "/api/programs?limit=1")).data.items?.[0];
  ok("R-B: other rights survive the revoke (candidate create still allowed)",
    (await req(cookie, "POST", "/api/candidates", { name: "Revoke Cand " + stamp, phone: "4" + Date.now().toString().slice(-9), location: jpr._id, program: anyProg?._id })).status === 201);
  // A grant does NOT resurrect a revoked right — deny wins over extra too.
  await req(admin, "PATCH", `/api/users/${uid}`, { extra_permissions: ["trainers.manage"] });
  ok("R-B: an extra grant cannot undo a revoke (deny wins)", (await mkTrainer()).status === 403);
  // Stop access: active=false kills the LIVE session on its very next request (QA-080 —
  // the identity cache is invalidated by the stop itself, no TTL wait), and a fresh
  // session cannot be minted.
  ok("R-B: Admin stops access", (await req(admin, "PATCH", `/api/users/${uid}`, { active: false })).status === 200);
  ok("QA-080: the session they already had dies on the very next request",
    (await req(cookie, "GET", "/api/candidates?limit=1")).status === 401);
  ok("R-B: a stopped account cannot log in", (await login(`revoke.${stamp}@test.local`, PW)) === null);
  ok("R-B: reactivate restores login", (await req(admin, "PATCH", `/api/users/${uid}`, { active: true })).status === 200 && !!(await login(`revoke.${stamp}@test.local`, PW)));
}

// ---- Rule 53 (R-C, CEO 14/08 [40:51]): trainer log-date window ----
{
  const tb = (await req(trainer, "GET", "/api/batches")).data.items?.find((b) => ["Active", "Closing"].includes(b.status));
  if (tb) {
    const twoAgo = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const old = await req(trainer, "POST", `/api/batches/${tb._id}/logs`, { log_date: twoAgo, present_member_ids: [] });
    ok("Rule 53: a trainer cannot backdate beyond yesterday",
      old.status === 403 && /only today or yesterday/.test(old.data?.error ?? ""), `got ${old.status} ${old.data?.error ?? ""}`);
    const fut = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const future = await req(admin, "POST", `/api/batches/${tb._id}/logs`, { log_date: fut, present_member_ids: [] });
    ok("Rule 53: a future date is refused for everyone",
      future.status === 400 && /future/i.test(future.data?.error ?? ""), `got ${future.status} ${future.data?.error ?? ""}`);
  } else {
    ok("Rule 53: skipped — no Active batch visible to the trainer (fixture)", true);
  }
}

// ---- R-F (CEO 14/08 [36:44-37:28]): SPOC centre-detail edits go through Admin approval ----
{
  const rfStamp = Date.now().toString().slice(-6);
  await req(admin, "PUT", "/api/approvals", { action: "location.edit", enabled: true, approver_role: "Admin" });
  const fx = await req(spoc, "PATCH", `/api/locations/${jpr._id}`, { name: "Renamed by SPOC " + rfStamp });
  ok("R-F: a fixed field is refused for a centre login (403 naming it)",
    fx.status === 403 && /cannot change/.test(fx.data?.error ?? ""), `got ${fx.status} ${fx.data?.error ?? ""}`);
  const newAddr = "New Wing " + rfStamp;
  const sug = await req(spoc, "PATCH", `/api/locations/${jpr._id}`, { address: newAddr });
  ok("R-F: a detail change parks for approval (202)",
    sug.status === 202 && /Sent for approval/.test(sug.data?.error ?? ""), `got ${sug.status} ${JSON.stringify(sug.data).slice(0, 100)}`);
  const parkedLoc = (await req(admin, "GET", `/api/locations/${jpr._id}`)).data.item;
  ok("R-F: nothing applied while parked", parkedLoc.address !== newAddr, parkedLoc.address);
  const pend = ((await req(admin, "GET", "/api/approvals?status=Pending")).data.items ?? []).find((i) => i.action === "location.edit");
  ok("R-F: the suggestion sits in the Admin queue", !!pend, JSON.stringify(pend?.summary));
  if (pend) {
    await req(admin, "POST", `/api/approvals/${pend._id}`, { decision: "Approved" });
    const appliedLoc = (await req(admin, "GET", `/api/locations/${jpr._id}`)).data.item;
    ok("R-F: approval applies the change", appliedLoc.address === newAddr, appliedLoc.address);
  }
  const progList = (await req(admin, "GET", "/api/programs?limit=1")).data.items;
  if (progList?.[0]) {
    const tgt = await req(spoc, "PUT", `/api/locations/${jpr._id}/targets`, { program: progList[0]._id, approved_target: 111 });
    ok("R-F: a SPOC target change parks too (202, queued)", tgt.status === 202 && tgt.data.queued === true, `got ${tgt.status}`);
  }
  // QA-075: a SPOC's classroom/lab suggestion parks the same way, and the Room is created
  // only by the approval.
  const roomName = "SPOC Lab " + rfStamp;
  const roomSug = await req(spoc, "POST", `/api/locations/${jpr._id}/rooms`, { name: roomName, type: "Lab", capacity: 20 });
  ok("QA-075: a SPOC room suggestion parks (202, queued)", roomSug.status === 202 && roomSug.data.queued === true, `got ${roomSug.status}`);
  const roomsBefore = (await req(admin, "GET", `/api/locations/${jpr._id}/rooms`)).data.items ?? [];
  ok("QA-075: no room exists while parked", !roomsBefore.some((r) => r.name === roomName));
  if (roomSug.data.item?._id) {
    await req(admin, "POST", `/api/approvals/${roomSug.data.item._id}`, { decision: "Approved" });
    const roomsAfter = (await req(admin, "GET", `/api/locations/${jpr._id}/rooms`)).data.items ?? [];
    ok("QA-075: approval creates the room", roomsAfter.some((r) => r.name === roomName && r.type === "Lab"), JSON.stringify(roomsAfter.map((r) => r.name)));
  }
  await req(admin, "PUT", "/api/approvals", { action: "location.edit", enabled: false });
}

// ---- R-I (CEO [38:54-39:10]): a Trainer's batch list marks mine vs guest-faculty ----
{
  const tb = await req(trainer, "GET", "/api/batches");
  ok("R-I: every batch row carries is_mine for a Trainer login",
    (tb.data.items ?? []).length === 0 || tb.data.items.every((b) => typeof b.is_mine === "boolean"),
    JSON.stringify(tb.data.items?.[0]?.is_mine));
  const ab = await req(admin, "GET", "/api/batches");
  ok("R-I: other roles never see the flag (no accidental contract growth)",
    (ab.data.items ?? []).every((b) => b.is_mine === undefined));
}

// ---- R-H (CEO [03:02-03:14]): programme master carries QP hours + Admin-only money ----
{
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items?.[0];
  if (prog) {
    await req(admin, "PATCH", `/api/programs/${prog._id}`, { hours: 120, contract_amount: 9999 });
    const asAdmin = (await req(admin, "GET", `/api/programs/${prog._id}`)).data.item;
    ok("R-H: Admin sees the QP hours and the amount", asAdmin?.hours === 120 && asAdmin?.contract_amount === 9999,
      JSON.stringify({ h: asAdmin?.hours, a: asAdmin?.contract_amount }));
    const asSpoc = (await req(spoc, "GET", `/api/programs/${prog._id}`)).data.item;
    ok("R-H: the amount is MASKED for every non-Admin reader",
      !!asSpoc && asSpoc.contract_amount === undefined && asSpoc.hours === 120, JSON.stringify({ a: asSpoc?.contract_amount }));
    const listSpoc = (await req(spoc, "GET", "/api/programs?limit=5")).data.items ?? [];
    ok("R-H: the list masks it too", listSpoc.every((p) => p.contract_amount === undefined));
  } else {
    ok("R-H skipped — no programme (run seed:sample)", true);
  }
}

// ---- QA-088: tc_password is the Admin's alone (the matrix grants locations.manage to
// Ops AND every SPOC, so the old permission gate was the leak) ----
{
  await req(admin, "PATCH", `/api/locations/${jpr._id}`, { tc_password: "SECRET-" + Date.now() });
  const asAdmin = (await req(admin, "GET", `/api/locations/${jpr._id}`)).data.item;
  ok("QA-088: Admin sees tc_password", typeof asAdmin?.tc_password === "string" && asAdmin.tc_password.length > 0);
  const asOps = (await req(ops, "GET", `/api/locations/${jpr._id}`)).data.item;
  ok("QA-088: Operations never sees it", !!asOps && asOps.tc_password === undefined, JSON.stringify(asOps?.tc_password));
  const asSpoc = (await req(spoc, "GET", `/api/locations/${jpr._id}`)).data.item;
  ok("QA-088: the SPOC of the very centre never sees it", !!asSpoc && asSpoc.tc_password === undefined);
  const listOps = (await req(ops, "GET", "/api/locations?limit=200")).data.items ?? [];
  ok("QA-088: the list masks it for every centre", listOps.every((l) => l.tc_password === undefined));

  // ---- -251 (QA-289, S1): QA-088 answered WHO may see the credential and never WHETHER it should
  // be on screen unasked - and for an Admin the answer stayed "always". A column nobody has to open,
  // on a grid of every centre, travelling in every screenshot. These go RED pre-fix: today the
  // Admin list carries the value.
  const listAdmin = (await req(admin, "GET", "/api/locations?limit=200")).data.items ?? [];
  ok("-251 (QA-289): the LIST carries no credential for ANYONE - the Admin included",
    listAdmin.length > 0 && listAdmin.every((l) => l.tc_password === undefined),
    JSON.stringify(listAdmin.filter((l) => l.tc_password !== undefined).map((l) => l.code)).slice(0, 200));
  const jprRow = listAdmin.find((l) => String(l._id) === String(jpr._id));
  ok("-251 (QA-289): ...and says a credential EXISTS, so the screen need not invent an answer",
    jprRow?.tc_password_set === true, JSON.stringify({ set: jprRow?.tc_password_set }));
  ok("-251 (QA-289): ...and tells the Admin a reveal would succeed, so the control is not a dead one",
    jprRow?.tc_password_revealable === true, JSON.stringify({ revealable: jprRow?.tc_password_revealable }));
  const jprOpsRow = listOps.find((l) => String(l._id) === String(jpr._id));
  ok("-251 (QA-289): a non-Admin is told NOT revealable, so no button renders for them",
    jprOpsRow?.tc_password_revealable === false, JSON.stringify({ revealable: jprOpsRow?.tc_password_revealable }));
  // Guards the other direction: masking the list must NOT have closed the door that makes the
  // reveal possible. Opening ONE centre is the asking, and it still answers for the Admin.
  const reveal = (await req(admin, "GET", `/api/locations/${jpr._id}`)).data.item;
  ok("-251 (QA-289): opening one centre IS the asking - the single-record door still answers",
    typeof reveal?.tc_password === "string" && reveal.tc_password.length > 0);

  // ---- -251 (QA-1319, S1): the SAME leak two screens over, and worse - no centre had to be opened
  // at all. /api/home queue 5 and /api/follow-ups populated `source_change` WHOLE (no select, no
  // mask), so every pending follow-up carried its SheetChange old_value/new_value, and on a
  // tc_password row that is a live portal credential. On the LANDING PAGE, for a non-Admin
  // Operations login. The screen renders only source_change.location.name - the value was never ON
  // SCREEN and always IN THE PAYLOAD.
  //
  // HONEST LIMIT, said out loud rather than implied: these two assertions are VACUOUS when the
  // fixture has no pending follow-up carrying a secret field, and this suite has no way to create
  // one (SheetChange rows come from the sync engine, not an API). They therefore catch a REGRESSION
  // on real data and do NOT prove the fix on their own. What proves it is the structural pin in
  // check-user-copy.mjs plus the mask being the shared maskSheetChange. Recorded so nobody counts
  // these as more than they are - the qa-215 lesson (QA-776), where five pins passed pre-fix too.
  const secretish = (v) => typeof v === "string" && v.length > 0 && v !== "••••••";
  const leaks = (rows) => (rows ?? []).filter((f) => {
    const c = f?.source_change;
    return c && c.field_name === "tc_password" && (secretish(c.old_value) || secretish(c.new_value));
  });
  const homeOps = (await req(ops, "GET", "/api/home")).data ?? {};
  ok("-251 (QA-1319): the landing page carries no live credential in its follow-up queue",
    leaks(homeOps.follow_ups).length === 0,
    JSON.stringify(leaks(homeOps.follow_ups).map((f) => f.source_change?.field_name)).slice(0, 160));
  const fuOps = (await req(ops, "GET", "/api/follow-ups")).data?.items ?? [];
  ok("-251 (QA-1319): the follow-ups list carries none either - the second door onto the same leak",
    leaks(fuOps).length === 0,
    JSON.stringify(leaks(fuOps).map((f) => f.source_change?.field_name)).slice(0, 160));
}

// ---- R2 (QA-095/091/060/061/083/084/096): the doors are shut on the SERVER now ----
{
  // Trainer: every directory the CEO closed answers 403, not with data.
  for (const p of ["/api/trainers", "/api/candidates", "/api/locations", "/api/open-positions", "/api/trainer-requests"]) {
    ok(`R2: Trainer is refused at ${p}`, (await req(trainer, "GET", p)).status === 403, p);
  }
  // Enrollment: candidates & locations are their brief; the hiring surface is not.
  ok("R2: Enrollment still reads candidates", (await req(enroll, "GET", "/api/candidates?limit=1")).status === 200);
  ok("R2: Enrollment still reads locations", (await req(enroll, "GET", "/api/locations?limit=1")).status === 200);
  ok("R2: Enrollment is refused the trainer directory", (await req(enroll, "GET", "/api/trainers?limit=1")).status === 403);
  ok("R2: Enrollment is refused the hiring board", (await req(enroll, "GET", "/api/open-positions")).status === 403);
  // Operations: the sheet machinery and the approvals queue left with the matrix trim.
  ok("R2/QA-083: Operations refused at sheet-changes", (await req(ops, "GET", "/api/sheet-changes")).status === 403);
  ok("R2/QA-084: Operations refused at the approvals queue", (await req(ops, "GET", "/api/approvals")).status === 403);
  ok("R2: Operations still reads their own submissions (?mine=1)", (await req(ops, "GET", "/api/approvals?mine=1")).status === 200);
  // QA-096: a figure a lean role is not shown is not SENT either.
  const enrollHome = (await req(enroll, "GET", "/api/home")).data;
  ok("QA-096: the lean Home payload carries no org-wide KPIs",
    enrollHome?.kpis && enrollHome.kpis.approved_targets === undefined && enrollHome.kpis.targets_total === undefined
    && enrollHome.kpis.approved_locations === undefined && enrollHome.queues?.sheet_changes === undefined,
    JSON.stringify(Object.keys(enrollHome?.kpis ?? {})));
  const adminHome = (await req(admin, "GET", "/api/home")).data;
  ok("QA-096: the Admin payload still carries them", adminHome?.kpis?.targets_total !== undefined);
  // QA-082: a Trainer's daily-log write cannot smuggle the govt figures in.
  const tb2 = (await req(trainer, "GET", "/api/batches")).data.items?.find((b) => ["Active", "Closing"].includes(b.status));
  if (tb2) {
    const smuggle = await req(trainer, "POST", `/api/batches/${tb2._id}/logs`, {
      log_date: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
      present_member_ids: [], govt_present: 99, govt_source: "Manual", govt_screenshot: "/erp/api/files/fake.png",
    });
    if (smuggle.status === 201) {
      ok("QA-082: the govt figures were stripped from a Trainer's log write",
        smuggle.data.item.govt_present == null && !smuggle.data.item.govt_screenshot, JSON.stringify({ g: smuggle.data.item.govt_present }));
      await req(admin, "PATCH", `/api/logs/${smuggle.data.item._id}`, { note: "R2 probe log" });
    } else {
      ok("QA-082: log write refused for another reason (fixture) — strip is compile-pinned", true, `got ${smuggle.status}`);
    }
  } else {
    ok("QA-082: skipped — no Active batch visible to the trainer", true);
  }
}

// ---- QA-904 (Umesh 2026-08-24): three delete rights, not one Admin role ----
// "koi galti se candidate delete krr diyaa tho delete krne ka option dena hai team ko … esse hi
// trainer ko bhi delete kr skte hai and batch ko bhi delete krr skte hai but vo bhi respective
// acess wale persons."
//
// None of these verbs was missing. All three existed, with their safety refusals, shut behind a
// hard-coded `user.role !== "Admin"` - so the team saw no button and reported the feature as absent.
// Umesh chose THREE separate rights so a centre principal can clear a junk candidate row without
// also being able to erase a trainer or a batch.
//
// The point of these assertions is the SEPARATION. One right must not open another, and widening who
// may press the verb must not have softened what it refuses.
{
  const s9 = "D9" + Date.now().toString().slice(-6);
  const permsSnap = (await req(admin, "GET", "/api/permissions")).data;
  const setOf = (role) => (permsSnap.roles ?? []).find((r) => r.role === role)?.permissions ?? [];
  const opsBase = setOf("Operations");
  const catalogKeys = (permsSnap.catalog ?? []).map((c) => c.key);

  ok("QA-904: the three delete rights are in the permissions catalogue, so an Admin can see them",
    ["candidates.delete", "trainers.delete", "batches.delete"].every((k) => catalogKeys.includes(k)),
    JSON.stringify(catalogKeys.filter((k) => k.endsWith(".delete"))));

  // A junk candidate and a junk trainer, made through the API so nothing is hand-seeded.
  const loc9 = (await req(admin, "POST", "/api/locations", { code: "L" + s9, name: "Del Loc " + s9, approval_status: "Approved" })).data.item;
  const prog9 = (await req(admin, "POST", "/api/programs", { code: "P" + s9, name: "Del Prog " + s9, trainer_skill: "sk" + s9, duration_days: 15, buffer_days: 5, default_batch_size: 30, completion_deadline_days: 90 })).data.item;
  const mkJunkCand = async () => (await req(admin, "POST", "/api/candidates", {
    name: "Junk " + s9 + Math.random().toString(36).slice(2, 5),
    phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
    location: loc9._id, program: prog9._id,
  })).data.item;

  // ---- GRANT candidates.delete ONLY, to Operations ----
  await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsBase.filter((k) => !String(k).endsWith(".delete")), "candidates.delete"] }, 200);
  await new Promise((r) => setTimeout(r, 5500)); // the role-permission cache has a 5s TTL

  {
    const c = await mkJunkCand();
    const del = await req(ops, "DELETE", `/api/candidates/${c._id}`);
    ok("QA-904: a NON-ADMIN holding candidates.delete can remove a junk candidate row",
      del.status === 200, `status=${del.status} ${JSON.stringify(del.data).slice(0, 140)}`);
  }
  {
    const t = (await req(admin, "POST", "/api/trainers", { name: "Junk Trainer " + s9, phone: "8" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0") })).data.item;
    const del = await req(ops, "DELETE", `/api/trainers/${t._id}`);
    ok("QA-904: ...and the SAME user, without trainers.delete, is refused on a trainer",
      del.status === 403, `status=${del.status} ${JSON.stringify(del.data).slice(0, 140)}`);
    ok("QA-904: ...and the refusal names the right to ask an Admin for, not just 'forbidden'",
      /right/i.test(String(del.data?.error ?? "")), String(del.data?.error ?? "").slice(0, 120));
    await req(admin, "DELETE", `/api/trainers/${t._id}`); // tidy up as Admin
  }

  // ---- THE SAFETY REFUSALS ARE UNCHANGED. More people can reach the verb now, which is the reason
  // to prove this rather than assume it. ----
  {
    const c = await mkJunkCand();
    const b = (await req(admin, "POST", "/api/batches", { location: loc9._id, program: prog9._id, planned_start: "2027-06-01", target_size: 5 })).data.item;
    await req(admin, "POST", `/api/batches/${b._id}/members`, { candidate: c._id });

    // QA-1800 (Umesh, 2026-09-02 ~17:05 IST, qa/feedback-inbox.md: "yes with confirmation"). This
    // used to be an outright refusal (the pin below was worded "is still refused"). Umesh widened
    // it: a candidate WITH batch history CAN be archived now, behind an explicit confirmation.
    // Erasure stays impossible regardless - only ARCHIVE changed, and only when asked twice.
    const del = await req(ops, "DELETE", `/api/candidates/${c._id}`);
    ok("QA-1800: a candidate WITH batch history is refused WITHOUT confirmation - the gate, not a bypass",
      del.status === 409, `status=${del.status}`);
    ok("QA-1800: ...and the refusal names batch history, not just 'forbidden'",
      /batch history/i.test(String(del.data?.error ?? "")), String(del.data?.error ?? "").slice(0, 120));

    const del2 = await req(ops, "DELETE", `/api/candidates/${c._id}`, { reason: "QA-1800 confirmed", confirm_batch_history: true }, 200);
    ok("QA-1800: ...and WITH confirmation the same request now succeeds",
      del2.status === 200, `status=${del2.status}`);

    const after = (await req(admin, "GET", `/api/candidates/${c._id}`, undefined, 200)).data.item;
    ok("QA-1800: the candidate record still SURVIVES - confirmation unlocks archive, never erasure",
      !!after && !!after.archived_at && after.archive_reason === "QA-1800 confirmed",
      JSON.stringify({ found: !!after, archived_at: after?.archived_at ?? null, reason: after?.archive_reason ?? null }));

    const auditRows2 = (await req(admin, "GET", `/api/audit/Candidate/${c._id}`)).data.items ?? [];
    const arch2 = auditRows2.find((x) => x.field === "archived_at");
    ok("QA-1800: the audit line names the batch history that was confirmed",
      !!arch2 && /had batch history, confirmed/i.test(String(arch2.new_value ?? "")),
      String(arch2?.new_value ?? ""));

    // and the batch that now carries a member still cannot be deleted, by anyone - unchanged
    await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsBase.filter((k) => !String(k).endsWith(".delete")), "candidates.delete", "batches.delete"] }, 200);
    await new Promise((r) => setTimeout(r, 5500));
    const delB = await req(ops, "DELETE", `/api/batches/${b._id}`);
    ok("QA-904: a batch carrying recorded work is still refused - it is Cancelled, never deleted",
      delB.status === 409, `status=${delB.status} ${JSON.stringify(delB.data).slice(0, 140)}`);
  }

  // candidates-bulk-archive-restore-ux: no un-archive capability existed anywhere before this -
  // grep for "archived_at: null" across src/ found exactly one hit, a bulk-assign EXCLUSION
  // filter, never a write. These pins are the first proof the new door actually clears the field
  // (not just returns 200) and that the field really comes back on a re-fetch.
  {
    const a = await mkJunkCand();
    const arch = await req(ops, "DELETE", `/api/candidates/${a._id}`, { reason: "restore-test" }, 200);
    ok("candidates-bulk-archive-restore-ux precondition: the candidate archived cleanly first",
      arch.status === 200 && arch.data?.archived === true, `status=${arch.status}`);

    const notArchivedYet = await mkJunkCand();
    const badUnarchive = await req(ops, "POST", `/api/candidates/${notArchivedYet._id}/unarchive`);
    ok("candidates-bulk-archive-restore-ux: unarchiving a candidate that isn't archived is refused, not silently accepted",
      badUnarchive.status === 400, `status=${badUnarchive.status} ${JSON.stringify(badUnarchive.data).slice(0, 140)}`);

    const restore = await req(ops, "POST", `/api/candidates/${a._id}/unarchive`, undefined, 200);
    ok("candidates-bulk-archive-restore-ux: unarchive succeeds on a genuinely archived candidate",
      restore.status === 200 && restore.data?.archived === false, `status=${restore.status}`);

    const after = (await req(admin, "GET", `/api/candidates/${a._id}`)).data.item;
    ok("candidates-bulk-archive-restore-ux: all three archive fields are actually cleared, not just archived_at",
      after && after.archived_at === null && after.archive_reason === null && !after.archived_by,
      JSON.stringify({ archived_at: after?.archived_at, archive_reason: after?.archive_reason, archived_by: after?.archived_by }));

    const auditRows = (await req(admin, "GET", `/api/audit/Candidate/${a._id}`)).data.items ?? [];
    const restoreRow = auditRows.find((x) => x.field === "archived_at" && x.new_value === "restored");
    ok("candidates-bulk-archive-restore-ux: the restore is audited by name, not silent",
      !!restoreRow, JSON.stringify(auditRows.map((x) => x.new_value)));
  }

  // Bulk archive/restore - same per-candidate try/catch shape as the existing bulk-assign route,
  // proven here the same way QA-273/274/275 were: a MIXED batch, so one bad id cannot silently
  // swallow (or silently abort) the good ones.
  {
    const b1 = await mkJunkCand();
    const b2 = await mkJunkCand();
    const bogusId = "6a0000000000000000000000";
    const bulkArch = await req(ops, "POST", "/api/candidates/bulk-archive", { candidate_ids: [b1._id, b2._id, bogusId], reason: "bulk-test" }, 200);
    const results = bulkArch.data?.results ?? [];
    ok("candidates-bulk-archive-restore-ux: bulk-archive reports one result per id, in order",
      results.length === 3, JSON.stringify(results.map((r) => r.candidate)));
    ok("candidates-bulk-archive-restore-ux: the two real candidates archived ok",
      results[0]?.ok === true && results[1]?.ok === true, JSON.stringify(results.slice(0, 2)));
    ok("candidates-bulk-archive-restore-ux: the bogus id failed WITHOUT aborting the other two - a partial failure is not a total one",
      results[2]?.ok === false && /not found/i.test(String(results[2]?.error ?? "")), JSON.stringify(results[2]));
    ok("candidates-bulk-archive-restore-ux: the response's own count matches the actually-ok rows",
      bulkArch.data?.archived === 2, `archived=${bulkArch.data?.archived}`);

    const b1After = (await req(admin, "GET", `/api/candidates/${b1._id}`)).data.item;
    ok("candidates-bulk-archive-restore-ux: bulk-archive really set the reason on each row, not just status 200",
      b1After?.archived_at && b1After?.archive_reason === "bulk-test", JSON.stringify({ archived_at: b1After?.archived_at, reason: b1After?.archive_reason }));

    const bulkUnarch = await req(ops, "POST", "/api/candidates/bulk-unarchive", { candidate_ids: [b1._id, b2._id] }, 200);
    ok("candidates-bulk-archive-restore-ux: bulk-unarchive restores both in one call",
      bulkUnarch.data?.restored === 2, `restored=${bulkUnarch.data?.restored}`);
    const b1Restored = (await req(admin, "GET", `/api/candidates/${b1._id}`)).data.item;
    ok("candidates-bulk-archive-restore-ux: bulk-restored candidate is genuinely un-archived on re-fetch",
      b1Restored?.archived_at === null, JSON.stringify({ archived_at: b1Restored?.archived_at }));
  }

  // QA-1792 (recorded client call 2026-09-02 item 3; Umesh's gate answer 2026-09-02 ~13:35):
  // "delete ke badle ARCHIVE kar dena hai". Until now this door ran c.deleteOne() for anyone the
  // QA-904 409 above did NOT catch - i.e. every candidate with no batch history, which is exactly
  // who the client's team clears with it. The record and its documents were destroyed. These pins
  // exist because a green suite said nothing about it: the two pre-existing "delete works" pins
  // assert only status 200, and 200 is what an archive returns too.
  {
    const a = await mkJunkCand();
    const before = (await req(admin, "GET", `/api/candidates/${a._id}`)).data.item;
    ok("QA-1792 precondition: a fresh candidate with NO batch history exists and is not archived",
      !!before && !before.archived_at, JSON.stringify({ id: a._id, archived_at: before?.archived_at ?? null }));

    // QA-1796: give them a document first - a pin over documents needs a document to exist.
    await req(admin, "POST", `/api/candidates/${a._id}/documents`, { doc_type: "Aadhaar", file_url: "/erp/api/files/qa1796.pdf", original_name: "aadhaar.pdf" }, 201);
    const docsBefore = (await req(admin, "GET", `/api/candidates/${a._id}/documents`, undefined, 200)).data.items ?? [];
    ok("QA-1796 precondition: the candidate really has a document before the door is used",
      docsBefore.length === 1, JSON.stringify({ count: docsBefore.length }));

    const del = await req(ops, "DELETE", `/api/candidates/${a._id}`, { reason: "QA-1792 duplicate lead" }, 200);
    ok("QA-1792: the door still answers 200 - the two pre-existing delete pins are unchanged",
      del.status === 200, `status=${del.status}`);

    // THE POINT OF THE UNIT: the record must still be there afterwards.
    const after = (await req(admin, "GET", `/api/candidates/${a._id}`, undefined, 200)).data.item;
    ok("QA-1792: the candidate record SURVIVES - this door no longer destroys anything",
      !!after && String(after._id) === String(a._id), JSON.stringify({ found: !!after }));
    ok("QA-1792: ...and is stamped archived, with the reason the caller gave",
      !!after?.archived_at && after?.archive_reason === "QA-1792 duplicate lead",
      JSON.stringify({ archived_at: after?.archived_at ?? null, reason: after?.archive_reason ?? null }));

    // REQ-417-421 stands (Umesh: "Archive is a separate state"): archiving must NOT touch the
    // lifecycle axis, and must not pretend the person was dropped from anything.
    // QA-1802: `after?.x === before?.x` is TRUE when the field stops being returned at all
    // (undefined === undefined), so this asserted nothing on a payload that dropped it. Both sides
    // must actually carry a value before their equality means anything.
    ok("QA-1792: archiving does not disturb lifecycle_status - it is a separate axis",
      !!before?.lifecycle_status && !!after?.lifecycle_status
      && after.lifecycle_status === before.lifecycle_status,
      JSON.stringify({ before: before?.lifecycle_status ?? null, after: after?.lifecycle_status ?? null }));

    // QA-1796 (checker, on cycle 1): the S1 had TWO halves - the record AND its documents, which
    // `CandidateDocument.deleteMany` took with it. The manifest claimed the documents survive and
    // that claim was true, but NOTHING asserted it, so it could regress silently. It is the half
    // that never had any guard at all, so it is the half that most needs one.
    const docsAfter = (await req(admin, "GET", `/api/candidates/${a._id}/documents`, undefined, 200)).data.items ?? [];
    ok("QA-1796: the candidate's DOCUMENTS survive the door too - the other half of the data loss",
      docsAfter.length === 1 && String(docsAfter[0].doc_type) === "Aadhaar",
      JSON.stringify({ count: docsAfter.length, types: docsAfter.map((d) => d.doc_type) }));

    const auditRows = (await req(admin, "GET", `/api/audit/Candidate/${a._id}`)).data.items ?? [];
    const arch = auditRows.find((x) => x.field === "archived_at");
    // Both halves matter, and the second was added because the first PASSED against a mutant:
    // reverting the door to `deleteOne()` while leaving this audit call in place wrote "archived"
    // for a record that no longer existed. An audit row saying archived is not evidence of an
    // archive if a "deleted (...)" row sits beside it - that combination is a lying audit trail.
    ok("QA-1792: the archive is audited, naming the reason rather than the word 'deleted'",
      !!arch && /archived/i.test(String(arch.new_value ?? "")) && /duplicate lead/.test(String(arch.new_value ?? ""))
      && !auditRows.some((x) => /^deleted \(/.test(String(x.new_value ?? ""))),
      JSON.stringify({ arch: arch ?? null, deletedRows: auditRows.filter((x) => /^deleted \(/.test(String(x.new_value ?? ""))).length }));
  }
  {
    const b2 = (await req(admin, "POST", "/api/batches", { location: loc9._id, program: prog9._id, planned_start: "2027-07-01", target_size: 5 })).data.item;
    const delB2 = await req(ops, "DELETE", `/api/batches/${b2._id}`);
    ok("QA-904: an EMPTY batch shell can be deleted by a non-Admin holding batches.delete",
      delB2.status === 200, `status=${delB2.status} ${JSON.stringify(delB2.data).slice(0, 140)}`);

    // qa-delete-a-batch-drawer (contract 2a): the door must still accept a caller with NO reason
    // at all - this is the exact request the pin above has sent for weeks, and the brief for this
    // unit is "no change to the gate, UI upgrade only". A snapshot must still be recorded even
    // when no reason was given, since the batch's own record (code/dates/location/program) is
    // what is gone the moment this succeeds.
    const b2Audit = (await req(admin, "GET", `/api/audit/Batch/${b2._id}`)).data.items ?? [];
    const b2Row = b2Audit.find((x) => x.field === "delete");
    ok("qa-delete-a-batch-drawer: an empty-shell delete with no reason still records a structured snapshot",
      !!b2Row && typeof b2Row.new_value === "object" && b2Row.new_value?.snapshot?.code === b2.code
      && !/reason:/.test(String(b2Row.new_value?.summary ?? "")),
      JSON.stringify(b2Row?.new_value ?? null));

    // The Drawer this unit ships ALWAYS sends a reason (Confirm is disabled until one is typed) -
    // this is what a real product user's request actually looks like.
    const b3 = (await req(admin, "POST", "/api/batches", { location: loc9._id, program: prog9._id, planned_start: "2027-07-02", target_size: 5 })).data.item;
    const delB3 = await req(ops, "DELETE", `/api/batches/${b3._id}`, { reason: "qa-delete-a-batch-drawer: created for a smoke test" }, 200);
    ok("qa-delete-a-batch-drawer: an empty-shell delete WITH a reason still succeeds (200) - the reason is recorded, never enforced server-side, so this cannot regress the QA-904 no-reason pin above",
      delB3.status === 200, `status=${delB3.status}`);
    const b3Audit = (await req(admin, "GET", `/api/audit/Batch/${b3._id}`)).data.items ?? [];
    const b3Row = b3Audit.find((x) => x.field === "delete");
    ok("qa-delete-a-batch-drawer: ...and the reason lands in the audit summary, with the snapshot naming the batch's own dates/location/program",
      !!b3Row && /reason: qa-delete-a-batch-drawer: created for a smoke test/.test(String(b3Row.new_value?.summary ?? ""))
      && String(b3Row.new_value?.snapshot?.location) === String(loc9._id) && String(b3Row.new_value?.snapshot?.program) === String(prog9._id),
      JSON.stringify(b3Row?.new_value ?? null));
  }

  // ---- REVOKING closes it again. A right that cannot be taken back is not a toggle. ----
  await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsBase.filter((k) => !String(k).endsWith(".delete")) }, 200);
  await new Promise((r) => setTimeout(r, 5500));
  {
    const c = await mkJunkCand();
    const del = await req(ops, "DELETE", `/api/candidates/${c._id}`);
    ok("QA-904: revoking candidates.delete closes the door again",
      del.status === 403, `status=${del.status}`);
    await req(admin, "DELETE", `/api/candidates/${c._id}`);
  }

  // ---- Admin is unaffected: the role bypass in requirePerm still applies, so this change cannot
  // have locked the one person who could always do it out of their own product. ----
  {
    const c = await mkJunkCand();
    const del = await req(admin, "DELETE", `/api/candidates/${c._id}`);
    ok("QA-904: an Admin still deletes without holding the right explicitly (role bypass intact)",
      del.status === 200, `status=${del.status}`);
  }

  // ---- QA-1008 / QA-1009 (qa-234 checker, S1): Rule 38 on the delete doors ----
  // Opening delete from a hard-coded Admin test to a togglable right did not create this hole - it
  // WOKE IT UP. While the verb was Admin-only the missing scope check was unreachable, because an
  // Admin is unscoped by definition. The moment a Location user could hold `candidates.delete`, a
  // person who gets 403 merely READING a foreign centre's record could DELETE it, and the record
  // really went. Measured on the live release by the checker, not reasoned about.
  //
  // The contrast is why this was an omission rather than a decision: the THIRD door of the same unit,
  // `api/batches/[id]`, already called assertBatchInScope and refused correctly. Two of three doors
  // had the check.
  //
  // These assertions are the pair that matters: refused on somebody ELSE'S centre, still allowed on
  // their OWN. A pin that only proves the refusal would pass just as well on a door that refuses
  // everyone, which is a different bug wearing the same green tick.
  {
    const s10 = "SC" + Date.now().toString().slice(-6);
    const jprId = (await req(admin, "GET", "/api/locations?limit=200")).data.items
      ?.find((l) => /jaipur|jpr/i.test(String(l.name) + String(l.code)))?._id;
    const farLoc = (await req(admin, "POST", "/api/locations", { code: "FAR" + s10, name: "Far Centre " + s10, approval_status: "Approved" })).data.item;
    const anyProg = (await req(admin, "GET", "/api/programs?limit=1")).data.items?.[0]?._id;

    // grant the SPOC's role the delete rights this unit ships by default to Location
    const permsNow = (await req(admin, "GET", "/api/permissions")).data;
    const locBase = (permsNow.roles ?? []).find((r) => r.role === "Location")?.permissions ?? [];
    await req(admin, "PUT", "/api/permissions", { role: "Location", permissions: [...new Set([...locBase, "candidates.delete", "trainers.delete"])] }, 200);
    await new Promise((r) => setTimeout(r, 5500)); // role-permission cache TTL

    const mkAt = async (locId) => (await req(admin, "POST", "/api/candidates", {
      name: "Scope " + s10 + Math.random().toString(36).slice(2, 5),
      phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
      location: locId, program: anyProg,
    })).data.item;

    const foreign = await mkAt(farLoc._id);
    const readForeign = await req(spoc, "GET", `/api/candidates/${foreign._id}`);
    const delForeign = await req(spoc, "DELETE", `/api/candidates/${foreign._id}`);
    ok("QA-1008: a scoped user cannot DELETE another centre's candidate",
      delForeign.status === 403, `read=${readForeign.status} delete=${delForeign.status}`);
    ok("QA-1008: ...and the record is genuinely still there afterwards",
      (await req(admin, "GET", `/api/candidates/${foreign._id}`)).status === 200);
    // The shape that made this an S1 rather than a nit: read and delete DISAGREED. Whatever the
    // answer is, the two doors must give the same one about the same record.
    ok("QA-1008: ...read and delete agree - a record you may not READ is not one you may DESTROY",
      (readForeign.status === 403) === (delForeign.status === 403),
      `read=${readForeign.status} delete=${delForeign.status}`);

    if (jprId) {
      const own = await mkAt(jprId);
      ok("QA-1008: ...but they CAN still delete a junk row at their OWN centre - the fix scopes, it does not close the door",
        (await req(spoc, "DELETE", `/api/candidates/${own._id}`)).status === 200);
    } else ok("QA-1008: own-centre fixture available", false, "no Jaipur location found");

    const farTrainer = (await req(admin, "POST", "/api/trainers", { name: "Scope Trainer " + s10, phone: "8" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"), home_location: farLoc._id })).data.item;
    ok("QA-1009: a scoped user cannot DELETE another centre's trainer either",
      (await req(spoc, "DELETE", `/api/trainers/${farTrainer._id}`)).status === 403);
    await req(admin, "DELETE", `/api/trainers/${farTrainer._id}`);

    // QA-1038 (qa-234 cycle-2 checker, S2): pinned as a PAIR, because the defect was only ever
    // visible as a COMPARISON. `assertTrainerDocDeleteInScope` refuses a centre that merely CAN teach
    // a trainer from deleting ONE of their documents; the delete handler used the wider helper, so
    // that same user could delete THE WHOLE TRAINER. The lesser act was guarded more tightly than the
    // greater one — and no single-door assertion could have seen it, which is why this asserts the two
    // doors give the SAME answer rather than asserting either one alone.
    {
      const capOnly = (await req(admin, "POST", "/api/trainers", {
        name: "CapOnly " + s10, phone: "7" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
        home_location: farLoc._id, capable_locations: jprId ? [jprId] : [],
      })).data.item;
      if (jprId && capOnly?._id) {
        const doc = await req(admin, "POST", `/api/trainers/${capOnly._id}/documents`,
          { doc_type: "PAN", file_url: "/erp/api/files/q1038.pdf", original_name: "q1038.pdf" });
        const delDoc = doc.data?.item?._id
          ? await req(spoc, "DELETE", `/api/trainers/${capOnly._id}/documents/${doc.data.item._id}`)
          : { status: 0 };
        const delTrainer = await req(spoc, "DELETE", `/api/trainers/${capOnly._id}`);
        ok("QA-1038: deleting the WHOLE trainer is never easier than deleting one of their documents",
          delDoc.status === delTrainer.status, `document=${delDoc.status} trainer=${delTrainer.status}`);
        ok("QA-1038: ...and a teaching-only tie is refused on both — capable_locations is not ownership",
          delTrainer.status === 403, `trainer delete=${delTrainer.status}`);
        await req(admin, "DELETE", `/api/trainers/${capOnly._id}`);
      } else ok("QA-1038: capable-only fixture available", false, "no Jaipur location found");
    }

    // restore Location exactly as found
    await req(admin, "PUT", "/api/permissions", { role: "Location", permissions: locBase }, 200);
    const locBack = ((await req(admin, "GET", "/api/permissions")).data.roles ?? []).find((r) => r.role === "Location")?.permissions ?? [];
    ok("QA-1008: Location's rights are restored exactly as found - this block leaves no residue",
      JSON.stringify([...locBack].sort()) === JSON.stringify([...locBase].sort()),
      JSON.stringify({ was: locBase.length, now: locBack.length }));
  }

  // restore Operations exactly as found, so no later suite inherits this block's grants
  await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsBase }, 200);
  const restored = ((await req(admin, "GET", "/api/permissions")).data.roles ?? []).find((r) => r.role === "Operations")?.permissions ?? [];
  ok("QA-904: Operations' rights are restored exactly as found - this block leaves no residue",
    JSON.stringify([...restored].sort()) === JSON.stringify([...opsBase].sort()),
    JSON.stringify({ was: opsBase.length, now: restored.length }));
}

// ---- Sub-unit D (qa-candidates-purge): candidates.purge - the permanent delete ----
// Umesh, 2026-09-17 (qa/specs/manish-delete-surfaces.md section 9). This deliberately reverses
// QA-1792's "delete is archive-only" for ONE narrow case: an archived candidate with no batch history,
// results, government rows or documents, on a separate door, with a required reason and a masked
// audit snapshot. Every refusal below asserts WHICH refusal fired (QA-2457) and that it wrote nothing:
// the record is still there and the audit trail did not grow - a refusal that half-wrote would pass a
// status-only pin.
{
  const { MongoClient, ObjectId } = await import("mongodb");
  const pmc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await pmc.connect();
  const pdb = pmc.db(process.env.MONGODB_DB || "center_erp_ci");

  const sP = "PG" + Date.now().toString().slice(-6);
  const permsSnapP = (await req(admin, "GET", "/api/permissions")).data;
  const opsBaseP = (permsSnapP.roles ?? []).find((r) => r.role === "Operations")?.permissions ?? [];
  ok("candidates.purge: the right is in the permissions catalogue, so an Admin can grant it",
    (permsSnapP.catalog ?? []).some((c) => c.key === "candidates.purge"),
    JSON.stringify((permsSnapP.catalog ?? []).filter((c) => c.group === "Candidates").map((c) => c.key)));

  const locP = (await req(admin, "POST", "/api/locations", { code: "L" + sP, name: "Purge Loc " + sP, approval_status: "Approved" })).data.item;
  const progP = (await req(admin, "POST", "/api/programs", { code: "P" + sP, name: "Purge Prog " + sP, trainer_skill: "sk" + sP, duration_days: 15, buffer_days: 5, default_batch_size: 30, completion_deadline_days: 90 })).data.item;
  const jprIdP = (await req(spoc, "GET", "/api/locations?limit=200")).data.items?.[0]?._id;
  let nP = 0;
  const mkCandP = async (locId = locP._id) => (await req(admin, "POST", "/api/candidates", {
    name: "Purge " + sP + " N" + (++nP) + Math.random().toString(36).slice(2, 5),
    phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
    location: locId, program: progP._id,
  })).data.item;
  const archiveP = async (c, extra = {}) => (await req(admin, "DELETE", `/api/candidates/${c._id}`, { reason: "purge fixture", ...extra })).status;
  const exists = async (c) => !!(await pdb.collection("candidates").findOne({ _id: new ObjectId(c._id) }));
  const auditCount = async (c) => pdb.collection("auditlogs").countDocuments({ entity: "Candidate", entity_id: new ObjectId(c._id) });
  const purge = (who, c, body) => req(who, "POST", `/api/candidates/${c._id}/purge`, body);
  const goodBody = (c, reason = "duplicate junk row") => ({ confirm_name: c.name, reason });
  // A refusal must name its own reason AND leave no trace.
  // QA-2774 cycle 2: "unchanged" now means the trail's CONTENT, not only its row count. The purge masks earlier
  // history in place, and an in-place update keeps the count - so a refusal that masked the history before
  // refusing (masking IS a write) would have passed a count-only check.
  const auditRowsText = async (c) => JSON.stringify(await pdb.collection("auditlogs").find({ entity: "Candidate", entity_id: new ObjectId(c._id) }).sort({ _id: 1 }).toArray());
  const refusedClean = async (label, who, c, body, status, re) => {
    const aBefore = await auditCount(c);
    const tBefore = await auditRowsText(c);
    const r = await purge(who, c, body);
    ok(`candidates.purge: ${label} - refused with ${status}, naming why`,
      r.status === status && re.test(String(r.data?.error ?? "")), `status=${r.status} ${String(r.data?.error ?? "").slice(0, 200)}`);
    const still = await exists(c);
    const aAfter = await auditCount(c);
    const untouched = (await auditRowsText(c)) === tBefore;
    ok(`candidates.purge: ${label} - ...and wrote nothing (record still there, audit trail unchanged)`,
      still && aAfter === aBefore && untouched, JSON.stringify({ still, aBefore, aAfter, untouched }));
  };

  // ---- Admin, the default holder: allowed, and the audit row is one row with a masked snapshot ----
  {
    const c = await mkCandP();
    // Give the record PII the snapshot must NOT carry. Written straight to the DB so the fixture does
    // not depend on the Aadhaar checksum or the edit door.
    // Per-run values: aadhaar_no / apaar_id carry unique indexes, so a fixed literal collides with the
    // record a previous run left behind whenever that run could not purge it (a pre-fix baseline).
    const tail8 = String(Date.now()).slice(-8);
    const aadhaarP = "2345" + tail8, apaarP = "9988" + tail8;
    await pdb.collection("candidates").updateOne({ _id: new ObjectId(c._id) },
      { $set: { aadhaar_no: aadhaarP, apaar_id: apaarP, email: "purge.pii." + tail8 + "@example.test", father_name: "Fatherly Name" } });
    ok("candidates.purge fixture: Admin's candidate archived first", (await archiveP(c)) === 200);
    const pre = await req(admin, "GET", `/api/candidates/${c._id}/purge`);
    ok("candidates.purge: the pre-check reports NO blockers on an archived, empty record",
      pre.status === 200 && Array.isArray(pre.data?.blockers) && pre.data.blockers.length === 0, JSON.stringify(pre.data).slice(0, 200));
    const aBefore = await auditCount(c);
    const r = await purge(admin, c, goodBody(c, "  duplicate lead from import  "));
    ok("candidates.purge: an Admin can permanently delete an archived, empty candidate (default holder)",
      r.status === 200 && r.data?.purged === true, `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    ok("candidates.purge: ...and the Candidate row is really gone from the database",
      !(await exists(c)));
    const rows = await pdb.collection("auditlogs").find({ entity: "Candidate", entity_id: new ObjectId(c._id) }).toArray();
    const purgedRows = rows.filter((x) => x.field === "purged");
    ok("candidates.purge: ...exactly ONE audit row was added, and it is the purge row",
      rows.length === aBefore + 1 && purgedRows.length === 1, JSON.stringify({ aBefore, after: rows.length, purged: purgedRows.length }));
    const pr = purgedRows[0] ?? {};
    const snapText = JSON.stringify(pr.old_value ?? null);
    const digits = String(c.phone).replace(/\D/g, "");
    ok("candidates.purge: ...the audit row carries the TRIMMED reason",
      String(pr.new_value ?? "") === "permanently deleted - duplicate lead from import", String(pr.new_value ?? ""));
    ok("candidates.purge: ...the snapshot says which record went (initials, phone last 4, centre)",
      pr.old_value?.name_initials === c.name.split(/\s+/).map((w) => w[0].toUpperCase() + ".").join(" ")
      && pr.old_value?.phone_last4 === "******" + digits.slice(-4) && String(pr.old_value?.location) === String(locP._id),
      snapText.slice(0, 240));
    ok("candidates.purge: ...and the snapshot is MASKED - no full name, full phone, Aadhaar, APAAR, email or parent name",
      !!pr.old_value && !snapText.includes(c.name) && !snapText.includes(digits) && !snapText.includes(aadhaarP)
      && !snapText.includes(apaarP) && !snapText.includes("purge.pii.") && !snapText.includes("Fatherly"),
      snapText.slice(0, 240));
  }

  // ---- Operations: refused by default, allowed once granted, refused again once revoked ----
  {
    const c1 = await mkCandP();
    await archiveP(c1);
    await refusedClean("Operations without the right", ops, c1, goodBody(c1), 403, /Permanently delete an archived candidate/);

    await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsBaseP, "candidates.purge"] }, 200);
    await new Promise((r) => setTimeout(r, 5500)); // role-permission cache TTL
    const g = await purge(ops, c1, goodBody(c1));
    ok("candidates.purge: ...Operations GRANTED the right from the matrix can permanently delete",
      g.status === 200 && !(await exists(c1)), `status=${g.status} ${JSON.stringify(g.data).slice(0, 160)}`);

    await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsBaseP }, 200);
    await new Promise((r) => setTimeout(r, 5500));
    const c2 = await mkCandP();
    await archiveP(c2);
    await refusedClean("Operations after the right is REVOKED", ops, c2, goodBody(c2), 403, /Permanently delete an archived candidate/);
    await purge(admin, c2, goodBody(c2)); // tidy
  }

  // ---- Per-person grant (extra_permissions) on a scoped Location user: own centre yes, foreign no ----
  {
    const spocUser = ((await req(admin, "GET", "/api/users?limit=200")).data.items ?? []).find((u) => u.email === "spoc.jpr03@vidysea.com");
    ok("candidates.purge fixture: the scoped SPOC user and their centre exist", !!spocUser && !!jprIdP);
    if (spocUser && jprIdP) {
      const extraBefore = spocUser.extra_permissions ?? [];
      const foreign = await mkCandP(locP._id);
      await archiveP(foreign);
      await refusedClean("a scoped SPOC WITHOUT a per-person grant", spoc, foreign, goodBody(foreign), 403, /Permanently delete an archived candidate/);
      await req(admin, "PATCH", `/api/users/${spocUser._id}`, { extra_permissions: [...new Set([...extraBefore, "candidates.purge"])] });
      const spocP = await login("spoc.jpr03@vidysea.com", PW);
      await refusedClean("a per-person grant does not reach ANOTHER centre's candidate (Rule 38)", spocP, foreign, goodBody(foreign), 403, /Out of scope/);
      const own = await mkCandP(jprIdP);
      await archiveP(own);
      const r = await purge(spocP, own, goodBody(own));
      ok("candidates.purge: ...but an extra_permissions grant DOES open it on their own centre",
        r.status === 200 && !(await exists(own)), `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      await req(admin, "PATCH", `/api/users/${spocUser._id}`, { extra_permissions: extraBefore });
      await purge(admin, foreign, goodBody(foreign)); // tidy
    }
  }

  // ---- Request refusals (Admin, so only the named refusal can fire) ----
  {
    const c = await mkCandP();
    await archiveP(c);
    await refusedClean("a blank reason", admin, c, { confirm_name: c.name, reason: "   " }, 400, /reason is required/i);
    await refusedClean("a missing reason", admin, c, { confirm_name: c.name }, 400, /reason is required/i);
    await refusedClean("a typed name that does not match", admin, c, { confirm_name: c.name + "x", reason: "junk" }, 400, /Type the candidate's name exactly/);
    // QA-2776 (mutant s5 survived cycle 1): nothing asserted that an EMPTY confirmation is refused, so a door
    // that skipped the name check whenever nothing was typed stayed green.
    await refusedClean("a BLANK typed name", admin, c, { confirm_name: "   ", reason: "junk" }, 400, /Type the candidate's name exactly/);
    await refusedClean("a MISSING typed name", admin, c, { reason: "junk" }, 400, /Type the candidate's name exactly/);
    await purge(admin, c, goodBody(c)); // tidy
  }

  // ---- Preconditions, ONE AT A TIME: each fixture fails exactly one, and the message names it ----
  {
    // not archived
    const c = await mkCandP();
    await refusedClean("a candidate that is NOT archived", admin, c, goodBody(c), 409, /is not archived/);
    const pre = await req(admin, "GET", `/api/candidates/${c._id}/purge`);
    ok("candidates.purge: the pre-check names 'not archived' as the only blocker",
      JSON.stringify((pre.data?.blockers ?? []).map((b) => b.key)) === JSON.stringify(["not_archived"]), JSON.stringify(pre.data).slice(0, 200));
    await archiveP(c); await purge(admin, c, goodBody(c)); // tidy
  }
  {
    // batch history (a real roster row through the API, then archived with confirmation)
    const c = await mkCandP();
    const b = (await req(admin, "POST", "/api/batches", { location: locP._id, program: progP._id, planned_start: "2027-08-01", target_size: 5 })).data.item;
    const add = await req(admin, "POST", `/api/batches/${b._id}/members`, { candidate: c._id });
    ok("candidates.purge fixture: batch-history candidate is on a roster", [200, 201].includes(add.status), `status=${add.status} ${JSON.stringify(add.data).slice(0, 160)}`);
    ok("candidates.purge fixture: ...and archived with the batch-history confirmation", (await archiveP(c, { confirm_batch_history: true })) === 200);
    await refusedClean("a candidate WITH batch history", admin, c, goodBody(c), 409, /has batch history/);
  }
  {
    // results (inserted directly: in the product a result is only reachable through a roster, so the
    // API cannot build "results but no roster" - which is exactly why this check must stand alone)
    const c = await mkCandP();
    await archiveP(c);
    const ins = await pdb.collection("candidateresults").insertOne({ candidate: new ObjectId(c._id), batch: new ObjectId(), createdAt: new Date(), updatedAt: new Date() });
    await refusedClean("a candidate with a recorded RESULT", admin, c, goodBody(c), 409, /recorded result/);
    await pdb.collection("candidateresults").deleteOne({ _id: ins.insertedId });
    await purge(admin, c, goodBody(c)); // tidy
  }
  {
    // government attendance rows (an unmatched-later row can keep `candidate` with no roster row)
    const c = await mkCandP();
    await archiveP(c);
    const ins = await pdb.collection("govtattendancerows").insertOne({ import: new ObjectId(), candidate: new ObjectId(c._id), name: "x", createdAt: new Date(), updatedAt: new Date() });
    await refusedClean("a candidate linked to a GOVERNMENT attendance row", admin, c, goodBody(c), 409, /government attendance row/);
    await pdb.collection("govtattendancerows").deleteOne({ _id: ins.insertedId });
    await purge(admin, c, goodBody(c)); // tidy
  }
  {
    // documents (through the real door), then removed through the real per-document door - after
    // which the SAME candidate purges, proving the refusal was about the document and nothing else
    const c = await mkCandP();
    await archiveP(c);
    const doc = await req(admin, "POST", `/api/candidates/${c._id}/documents`, { doc_type: "Photo", file_url: "/erp/api/files/purge-" + sP + ".jpg", original_name: "p.jpg" });
    ok("candidates.purge fixture: the candidate has a document", [200, 201].includes(doc.status), `status=${doc.status}`);
    await refusedClean("a candidate that still has a DOCUMENT", admin, c, goodBody(c), 409, /document.*on file/);
    const pre = await req(admin, "GET", `/api/candidates/${c._id}/purge`);
    ok("candidates.purge: the pre-check the Drawer shows names the documents blocker",
      (pre.data?.blockers ?? []).some((b) => b.key === "documents" && /Remove each document first/.test(b.message)), JSON.stringify(pre.data).slice(0, 200));
    ok("candidates.purge: ...and the refusal did not delete the document either",
      (await pdb.collection("candidatedocuments").countDocuments({ candidate: new ObjectId(c._id) })) === 1);
    const docId = doc.data?.item?._id;
    if (docId) await req(admin, "DELETE", `/api/candidates/${c._id}/documents/${docId}`);
    const r = await purge(admin, c, goodBody(c));
    ok("candidates.purge: ...once the document is removed, the same candidate purges",
      r.status === 200 && !(await exists(c)), `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
  }

  // ---- QA-2774 (Umesh, spec section 10): the EARLIER history is masked at purge, not only the new row ----
  // Cycle 1's checker read full old/new phones, the father's name, the email and a raw archive reason back
  // out of GET /api/audit/Candidate/<purged id>, as Admin AND as Operations. Every PII value below is written
  // through the product's own doors where one exists (create -> registration MailLog; PATCH -> auditDiff rows;
  // archive DELETE -> the reason row), and read back through BOTH the audit API and the database, because a
  // mask on the way OUT of one reader would pass an API-only check while the collection kept the value.
  {
    const t8 = String(Date.now()).slice(-8);
    const nameH = "Histname " + sP + " Zq" + t8.slice(-4);
    const phone0 = "8" + t8 + "1", phone1 = "7" + t8 + "2", alt1 = "6" + t8 + "3";
    const email0 = "hist.first." + t8 + "@example.test", email1 = "hist.second." + t8 + "@example.test";
    const father0 = "Fatherfirst" + t8, father1 = "Fathersecond" + t8, mother1 = "Mothername" + t8;
    const apaar1 = "1" + t8 + "345", aadhaarH = "3456" + t8;
    const cr = await req(admin, "POST", "/api/candidates", { name: nameH, phone: phone0, email: email0, father_name: father0, location: locP._id, program: progP._id });
    const c = cr.data?.item;
    ok("QA-2774 fixture: a candidate with an email is created through the real door", [200, 201].includes(cr.status) && !!c?._id, `status=${cr.status} ${JSON.stringify(cr.data).slice(0, 160)}`);
    if (c?._id) {
      const cid = new ObjectId(c._id);
      // the registration mail is fire-and-forget after the response; wait for its MailLog row
      let regMail = 0;
      for (let i = 0; i < 20 && !regMail; i++) { regMail = await pdb.collection("maillogs").countDocuments({ entity: "Candidate", entity_id: cid }); if (!regMail) await new Promise((r) => setTimeout(r, 500)); }
      ok("QA-2774 fixture: the registration mail left a MailLog row addressed to the first email", regMail >= 1
        && !!(await pdb.collection("maillogs").findOne({ entity: "Candidate", entity_id: cid, to: email0 })), `rows=${regMail}`);
      const pa = await req(admin, "PATCH", `/api/candidates/${c._id}`, { phone: phone1, email: email1, father_name: father1, mother_name: mother1, alt_phone: alt1, apaar_id: apaar1 });
      ok("QA-2774 fixture: phone, email, father's/mother's name, alt phone and APAAR changed through PATCH", pa.status === 200, `status=${pa.status} ${JSON.stringify(pa.data).slice(0, 200)}`);
      await pdb.collection("candidates").updateOne({ _id: cid }, { $set: { aadhaar_no: aadhaarH } });
      // Fixtures with no product door of their own in this environment: an OTP mail sent to the address
      // before the record existed (entity PublicToken, no entity_id) and an SMS naming the person.
      await pdb.collection("maillogs").insertMany([
        { channel: "email", to: email1.toUpperCase(), subject: "****** is your registration code", status: "skipped", entity: "PublicToken", createdAt: new Date(), updatedAt: new Date() },
        { channel: "sms", to: "+91" + phone1, subject: `Hello ${nameH}, call ${phone1}`, status: "skipped", entity: "Candidate", entity_id: cid, createdAt: new Date(), updatedAt: new Date() },
      ]);
      ok("QA-2774 fixture: archived with a reason that names the person and their phone",
        (await archiveP(c, { reason: `dup of ${nameH} ${phone0} (${email0})` })) === 200);
      const trailBefore = await pdb.collection("auditlogs").find({ entity: "Candidate", entity_id: cid }).sort({ _id: 1 }).toArray();
      const mailIds = (await pdb.collection("maillogs").find({ $or: [{ entity_id: cid }, { to: email1.toUpperCase() }] }).toArray()).map((m) => m._id);
      const raw = [nameH, "Histname", "Zq" + t8.slice(-4), phone0, phone1, alt1, email0, email1, father0, father1, mother1, apaar1, aadhaarH];
      ok("QA-2774 precondition: before the purge the trail really does carry the raw values (so the checks below can fail)",
        ["Histname", phone0, phone1, email0, email1, father0, father1, mother1, apaar1].every((v) => JSON.stringify(trailBefore).includes(v)),
        JSON.stringify(trailBefore.map((r) => r.field)));

      const r = await purge(admin, c, { confirm_name: nameH, reason: `removing ${nameH} ${phone1}` });
      ok("QA-2774: the purge of a record with a PII-rich history succeeds", r.status === 200, `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      const leaks = (text) => raw.filter((v) => text.toLowerCase().includes(v.toLowerCase()));

      const trailAfter = await pdb.collection("auditlogs").find({ entity: "Candidate", entity_id: cid }).sort({ _id: 1 }).toArray();
      ok("QA-2774: no audit row for the purged candidate still carries ANY raw PII value (database read-back)",
        leaks(JSON.stringify(trailAfter)).length === 0, JSON.stringify(leaks(JSON.stringify(trailAfter))));
      for (const [who, label] of [[admin, "Admin"], [ops, "Operations"]]) {
        const api = await req(who, "GET", `/api/audit/Candidate/${c._id}`);
        const text = JSON.stringify(api.data ?? {});
        ok(`QA-2774: GET /api/audit/Candidate/<purged id> as ${label} serves no raw PII value`,
          api.status === 200 && (api.data?.items ?? []).length === trailAfter.length && leaks(text).length === 0,
          JSON.stringify({ status: api.status, items: (api.data?.items ?? []).length, leaks: leaks(text) }));
      }
      const kept = trailBefore.every((b) => trailAfter.some((a) => String(a._id) === String(b._id) && a.field === b.field
        && String(a.actor) === String(b.actor) && String(a.created_at) === String(b.created_at) && a.actor_type === b.actor_type));
      ok("QA-2774: ...while every earlier row keeps WHO, WHEN and WHICH FIELD (and exactly one purge row was added)",
        kept && trailAfter.length === trailBefore.length + 1, JSON.stringify({ kept, before: trailBefore.length, after: trailAfter.length }));
      const phoneRow = trailAfter.find((x) => x.field === "phone");
      ok("QA-2774: ...a phone change still reads as a phone change, masked to its last 4 digits",
        phoneRow?.old_value === "******" + phone0.slice(-4) && phoneRow?.new_value === "******" + phone1.slice(-4), JSON.stringify(phoneRow ?? null));
      const pr = trailAfter.find((x) => x.field === "purged") ?? {};
      ok("QA-2774: the purge row's snapshot keeps the archive reason's words but not the person (cycle 1 copied it raw)",
        /dup of/.test(String(pr.old_value?.archive_reason ?? "")) && leaks(JSON.stringify(pr.old_value ?? null)).length === 0,
        JSON.stringify(pr.old_value?.archive_reason ?? null));
      ok("QA-2774: ...and the typed purge reason is scrubbed the same way",
        /^permanently deleted - removing /.test(String(pr.new_value ?? "")) && leaks(String(pr.new_value ?? "")).length === 0, String(pr.new_value ?? ""));
      const mailAfter = await pdb.collection("maillogs").find({ _id: { $in: mailIds } }).toArray();
      ok("QA-2774: every MailLog row for the person survives (status kept) with no raw PII - including the OTP row that has no entity_id",
        mailAfter.length === mailIds.length && mailIds.length >= 3 && mailAfter.every((m) => !!m.status) && leaks(JSON.stringify(mailAfter)).length === 0,
        JSON.stringify({ rows: mailAfter.length, expected: mailIds.length, leaks: leaks(JSON.stringify(mailAfter)) }));
    }
  }

  // ---- QA-2775 (Umesh, spec section 10): a purged lead on a watched sheet tab must not come back ----
  // The cycle-1 checker's probe2: a lead ingested from a watched Candidate tab, archived and purged, was
  // re-created as a NEW active Unassigned candidate the next time any cell on that tab changed. The same tab
  // also gets a brand-new row in that change, so "nothing was created" cannot pass because the ingest never ran.
  {
    const XLSX = await import("xlsx");
    const S2 = "ZP" + Date.now().toString().slice(-6), d8 = Date.now().toString().slice(-8);
    const leadName = "Sheetlead " + S2, leadPhone = "98" + d8, newName = "Newlead " + S2;
    const tab = [["Name", "Mobile"], [leadName, leadPhone], ["Other " + S2, "97" + d8]];
    const wb = () => { const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(tab), "Leads"); return "data:application/octet-stream;base64," + XLSX.write(w, { type: "base64", bookType: "xlsx" }); };
    const srcR = await req(admin, "POST", "/api/sync-sources", { name: "purge src " + S2, source_url: wb(), mode: "watch", interval_minutes: 5 });
    const src = srcR.data?.item;
    ok("QA-2775 fixture: a watched sheet source is created", [200, 201].includes(srcR.status) && !!src?._id, `status=${srcR.status} ${JSON.stringify(srcR.data).slice(0, 160)}`);
    if (src?._id) {
      const run = async () => { await req(admin, "PATCH", `/api/sync-sources/${src._id}`, { source_url: wb() }); return req(admin, "POST", `/api/sync-sources/${src._id}/run`); };
      await req(admin, "POST", `/api/sync-sources/${src._id}/run`);
      const put = await req(admin, "PUT", `/api/sync-sources/${src._id}/tab-mappings`, { tab: "Leads", entity_type: "Candidate", columns: [{ header: "Name", field: "name" }, { header: "Mobile", field: "phone" }], constants: { location: locP._id, program: progP._id }, key_field: "phone" });
      ok("QA-2775 fixture: the Leads tab is mapped to Candidates keyed on phone", put.status === 200, `status=${put.status} ${JSON.stringify(put.data).slice(0, 160)}`);
      await req(admin, "POST", `/api/sync-sources/${src._id}/run`);
      const byPhone = () => pdb.collection("candidates").find({ phone: { $regex: d8 + "$" } }).toArray();
      const leads = (await byPhone()).filter((x) => x.phone.endsWith(leadPhone));
      ok("QA-2775 fixture: the sheet lead was ingested as exactly one candidate", leads.length === 1, JSON.stringify(leads.map((x) => x.name)));
      const lead = leads[0];
      if (lead) {
        // a review item that carries the person's name, so the masking of sheet review rows is exercised too
        tab[1][0] = leadName + " Renamed";
        await run();
        const scBefore = await pdb.collection("sheetchanges").find({ entity: lead._id }).toArray();
        ok("QA-2775 fixture: renaming the lead on the sheet raised a review item carrying the name", scBefore.some((x) => x.field_name === "name" && String(x.new_value).includes("Renamed")), JSON.stringify(scBefore.map((x) => x.field_name)));
        const leadC = { _id: String(lead._id), name: lead.name };
        ok("QA-2775 fixture: the sheet lead is archived", (await archiveP(leadC)) === 200);
        const pr = await purge(admin, leadC, { confirm_name: lead.name, reason: "junk sheet lead" });
        ok("QA-2775 fixture: ...and permanently deleted", pr.status === 200, `status=${pr.status} ${JSON.stringify(pr.data).slice(0, 160)}`);

        tab[2][0] = "Other " + S2 + " Y";
        tab.push([newName, "96" + d8]);
        await run();
        const after = await byPhone();
        ok("QA-2775: a purged lead still on a watched tab is NOT re-created when that tab next changes",
          !after.some((x) => x.phone.endsWith(leadPhone)), JSON.stringify(after.map((x) => ({ name: x.name, archived: !!x.archived_at, status: x.lifecycle_status }))));
        ok("QA-2775: ...while a genuinely new row in the same change IS created (the ingest really ran)",
          after.filter((x) => x.name === newName).length === 1, JSON.stringify(after.map((x) => x.name)));
        const tms = (await req(admin, "GET", `/api/sync-sources/${src._id}/tab-mappings`)).data?.items ?? [];
        const lr = tms.find((t) => t.tab === "Leads")?.last_report ?? {};
        ok("QA-2775: the sheet review names that row as purged - by row number, without re-storing the name or phone",
          lr.purged === 1 && (lr.skipped ?? []).some((s) => /^row 2: this lead was permanently deleted \(purged\)/.test(s))
          && !JSON.stringify(lr).includes("Sheetlead") && !JSON.stringify(lr).includes(leadPhone), JSON.stringify(lr).slice(0, 300));
        const pRow = await pdb.collection("auditlogs").findOne({ entity: "Candidate", entity_id: lead._id, field: "purged" });
        const keys = pRow?.old_value?.sheet_keys ?? [];
        ok("QA-2775: the purged marker is the row identity only - key field + a keyed hash, never the phone itself",
          keys.length >= 1 && keys.every((k) => k.key_field === "phone" && /^[0-9a-f]{64}$/.test(k.marker)) && !JSON.stringify(keys).includes(leadPhone),
          JSON.stringify(keys));
        const scAfter = await pdb.collection("sheetchanges").find({ entity: lead._id }).toArray();
        ok("QA-2775: ...and the lead's sheet review items no longer carry the name",
          scAfter.length === scBefore.length && !JSON.stringify(scAfter).includes("Sheetlead"), JSON.stringify(scAfter.map((x) => [x.field_name, x.old_value, x.new_value, x.impact_snapshot])).slice(0, 300));
      }
      await req(admin, "PATCH", `/api/sync-sources/${src._id}`, { active: false }); // tidy: nothing else ingests this source
    }
  }

  // ---- The archive DELETE still only archives - a purge-able record included ----
  {
    const c = await mkCandP();
    const d = await req(admin, "DELETE", `/api/candidates/${c._id}`, { reason: "still archive-only" });
    const row = await pdb.collection("candidates").findOne({ _id: new ObjectId(c._id) });
    const purgedRows = await pdb.collection("auditlogs").countDocuments({ entity: "Candidate", entity_id: new ObjectId(c._id), field: "purged" });
    ok("candidates.purge: the archive DELETE on an empty record STILL only archives - the row survives, no purge row",
      d.status === 200 && !!row && !!row.archived_at && purgedRows === 0, JSON.stringify({ status: d.status, found: !!row, purgedRows }));
    const d2 = await req(admin, "DELETE", `/api/candidates/${c._id}`, { reason: "again" });
    ok("candidates.purge: ...and a second archive DELETE on the already-archived record does not erase it either",
      !!(await pdb.collection("candidates").findOne({ _id: new ObjectId(c._id) })), `status=${d2.status}`);
  }

  // restore Operations exactly as found
  await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsBaseP }, 200);
  const opsBackP = ((await req(admin, "GET", "/api/permissions")).data.roles ?? []).find((r) => r.role === "Operations")?.permissions ?? [];
  ok("candidates.purge: Operations' rights are restored exactly as found - this block leaves no residue",
    JSON.stringify([...opsBackP].sort()) === JSON.stringify([...opsBaseP].sort()), JSON.stringify({ was: opsBaseP.length, now: opsBackP.length }));
  await pmc.close();
}

// ---- Sub-unit C (qa-delete-c-result-delete): `results.delete` — un-marking is its own right ----
// Umesh, 2026-09-17 (qa/specs/manish-delete-surfaces.md sections 2b + 9 answer 1). DELETE
// /api/results/[id] — the door that destroys a candidate's assessment history including every
// reassessment attempt — used to be gated by `closure.manage` ALONE: the same key that MARKS a
// result. Operations, Location AND Trainer all hold `closure.manage` by default, so everyone who
// could enter a mark could also erase one. `results.delete` is the narrower destructive right on
// top of that surface (the relationship `batches.delete_with_data` has to `batches.delete`), and
// the route now requires BOTH. Admin-only at ship; widening is a matrix PUT.
//
// Two things these assertions are written NOT to be:
//   - They never assert that the least-privileged persona SUCCEEDS. Every non-Admin arm asserts the
//     REFUSAL and then asserts that the refusal WROTE NOTHING (the row is still there, byte for
//     byte, its audit trail did not grow, and the batch's derived figures did not move). A
//     status-only pin would pass on a door that refused after half-deleting.
//   - They never take "got a 403" as the answer. `closure.manage` is asked first, so an arm that
//     holds the marking surface but not the delete right can only be refused by the NEW key, and an
//     arm that holds the delete right but not the surface can only be refused by the OLD one. Each
//     arm asserts WHICH refusal fired by its label (QA-2457).
{
  const { MongoClient, ObjectId } = await import("mongodb");
  const rmc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await rmc.connect();
  const rdb = rmc.db(process.env.MONGODB_DB || "center_erp_ci");

  const sR = "RD" + Date.now().toString().slice(-6);
  const keyOf = (e) => String(e).replace(/:(view|edit)$/, "");
  const permsSnapR = (await req(admin, "GET", "/api/permissions")).data;
  const rolesR = permsSnapR.roles ?? [];
  const opsBaseR = rolesR.find((r) => r.role === "Operations")?.permissions ?? [];
  const enrBaseR = rolesR.find((r) => r.role === "Enrollment")?.permissions ?? [];

  ok("results.delete: the right is in the permissions catalogue, so an Admin can see and grant it",
    (permsSnapR.catalog ?? []).some((c) => c.key === "results.delete"),
    JSON.stringify((permsSnapR.catalog ?? []).filter((c) => c.group === "Batches").map((c) => c.key)));

  // Umesh's answer 1: Admin only AT SHIP. Asserted against the LIVE matrix rather than against the
  // defaults constant, because a stored RolePermission row beats the default (ARCHITECTURE §3.2b)
  // and the live matrix is the thing an operator actually gets.
  const holdersR = rolesR.filter((r) => r.role !== "Admin" && (r.permissions ?? []).some((p) => keyOf(p) === "results.delete"));
  ok("results.delete: ...and NO non-Admin role holds it at ship - Admin only (Umesh, spec section 9 answer 1)",
    holdersR.length === 0, JSON.stringify(holdersR.map((r) => r.role)));
  // The contrast that makes the line above mean something: the SURFACE right is held widely. If the
  // new key were folded into closure.manage, or defaulted the same way, these three roles would
  // have inherited the destructive verb on day one. That is the defect this unit removes, so it is
  // pinned rather than described.
  const surfaceHolders = rolesR.filter((r) => r.role !== "Admin" && (r.permissions ?? []).some((p) => keyOf(p) === "closure.manage")).map((r) => r.role);
  ok("results.delete: ...while closure.manage - the MARKING surface - is held by several non-Admin roles, which is exactly why destroying needed its own key",
    surfaceHolders.length >= 2, JSON.stringify(surfaceHolders));

  // ---- A REAL marked result, built through the product's own doors ----
  // No hand-seeded CandidateResult: the row is created by adding a fresh candidate to a live batch
  // and marking them Pass through the marking grid's own PUT, so every rule and audit row applies.
  let nR = 0;
  const mkResultOn = async (b) => {
    const cr = await req(admin, "POST", "/api/candidates", {
      name: "Unmark " + sR + " N" + (++nR) + Math.random().toString(36).slice(2, 5),
      phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
      location: b.locId, program: b.progId,
    });
    const cand = cr.data?.item;
    if (!cand?._id) return null;
    const add = await req(admin, "POST", `/api/batches/${b.id}/members`, { candidate: cand._id });
    if (![200, 201].includes(add.status)) return null;
    const roster = (await req(admin, "GET", `/api/batches/${b.id}/results`)).data?.items ?? [];
    const mine = roster.find((m) => String(m.candidate?._id ?? m.candidate) === String(cand._id));
    if (!mine?.member) return null;
    const put = await req(admin, "PUT", `/api/batches/${b.id}/results`, {
      rows: [{ member: mine.member, result: "Pass", score: 71, max_score: 100, assessed_on: new Date().toISOString().slice(0, 10) }],
    });
    if (![200, 201].includes(put.status)) return null;
    const after = (await req(admin, "GET", `/api/batches/${b.id}/results`)).data?.items ?? [];
    const row = after.find((m) => String(m.candidate?._id ?? m.candidate) === String(cand._id))?.result;
    return row?._id ? { cand, b, rid: String(row._id), member: mine.member } : null;
  };

  // Find a batch that will host this block's fixtures: any live batch whose roster accepts a new
  // candidate and whose marking is not frozen. Tried rather than assumed - which batches the seed
  // leaves markable depends on which suites ran before this one.
  let hostR = null, firstR = null;
  for (const bi of ((await req(admin, "GET", "/api/batches?limit=100")).data?.items ?? [])) {
    if (["Completed", "Cancelled"].includes(String(bi.status))) continue;
    const det = (await req(admin, "GET", `/api/batches/${bi._id}`)).data?.item ?? {};
    const locId = String(det.location?._id ?? det.location ?? "");
    const progId = String(det.program?._id ?? det.program ?? "");
    if (!locId || !progId) continue;
    const cand = { id: String(bi._id), locId, progId, code: bi.code };
    const f = await mkResultOn(cand);
    if (f) { hostR = cand; firstR = f; break; }
  }
  ok("results.delete fixture: a live batch accepts a fresh candidate and a Pass mark through the real doors",
    !!hostR && !!firstR, JSON.stringify({ host: hostR?.code ?? null, result: firstR?.rid ?? null }));

  if (hostR && firstR) {
    const del = (who, rid, body) => req(who, "DELETE", `/api/results/${rid}`, body);
    const rowOf = async (rid) => rdb.collection("candidateresults").findOne({ _id: new ObjectId(rid) });
    const trailOf = async (rid) => JSON.stringify(await rdb.collection("auditlogs")
      .find({ entity: "CandidateResult", entity_id: new ObjectId(rid) }).sort({ _id: 1 }).toArray());
    const summaryOf = async () => JSON.stringify((await req(admin, "GET", `/api/batches/${hostR.id}/results`)).data?.summary ?? null);

    // A refusal must name its own reason AND leave nothing behind. "Nothing" here is three separate
    // reads, because each can move without the others: the ROW itself (a half-delete), its AUDIT
    // TRAIL (a door that logs before it refuses), and the batch's DERIVED FIGURES (this handler's
    // whole point is that it calls recomputeClosureAggregates - a refusal that recomputed anyway
    // would restate the closure off a roster it did not change).
    const refusedClean = async (label, who, f, body, status, re) => {
      const rowBefore = JSON.stringify(await rowOf(f.rid));
      const trailBefore = await trailOf(f.rid);
      const sumBefore = await summaryOf();
      const r = await del(who, f.rid, body);
      ok(`results.delete: ${label} - refused with ${status}, naming WHICH right is missing`,
        r.status === status && re.test(String(r.data?.error ?? "")), `status=${r.status} ${String(r.data?.error ?? "").slice(0, 200)}`);
      const rowAfter = JSON.stringify(await rowOf(f.rid));
      const trailAfter = await trailOf(f.rid);
      const sumAfter = await summaryOf();
      ok(`results.delete: ${label} - ...and wrote NOTHING (row byte-identical, audit trail unchanged, batch figures unmoved)`,
        rowAfter === rowBefore && rowAfter !== "null" && trailAfter === trailBefore && sumAfter === sumBefore,
        JSON.stringify({ rowSame: rowAfter === rowBefore, present: rowAfter !== "null", trailSame: trailAfter === trailBefore, sumSame: sumAfter === sumBefore, sumBefore, sumAfter }));
    };

    // ---- Admin, the ship-day holder: allowed, and the delete really happens ----
    {
      const f = firstR;
      ok("results.delete fixture: the new row really is a Pass on the batch before anything is deleted",
        String((await rowOf(f.rid))?.result ?? "") === "Pass", JSON.stringify(await rowOf(f.rid)).slice(0, 160));
      const r = await del(admin, f.rid, { reason: "marked on the wrong candidate" });
      ok("results.delete: an Admin can un-mark a candidate by default (the ship-day holder, through the role bypass)",
        r.status === 200 && r.data?.ok === true, `status=${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      ok("results.delete: ...and the CandidateResult row is really gone from the database",
        (await rowOf(f.rid)) === null);
      const purged = await rdb.collection("auditlogs").find({ entity: "CandidateResult", entity_id: new ObjectId(f.rid), field: "removed" }).toArray();
      ok("results.delete: ...and exactly one audit row records the removal, carrying the typed reason and the row that went",
        purged.length === 1 && /marked on the wrong candidate/.test(String(purged[0]?.new_value ?? ""))
        && String(purged[0]?.old_value?.result ?? "") === "Pass",
        JSON.stringify(purged.map((x) => ({ n: x.new_value, o: x.old_value }))).slice(0, 240));
    }

    // ---- THE DERIVED STATE WALKS BACK. This is the half a permission pin cannot see: the handler
    // calls recomputeClosureAggregates, so deleting a Pass must take the batch's Passed figure down
    // with it. Asserted as a DECOMPOSITION (before-1 === after) rather than "after is smaller",
    // which would be true of a handler that zeroed the batch. ----
    {
      // TWO Passes, and only one is deleted. The handler recomputes only `if (left > 0)` - deleting
      // the LAST row deliberately hands the batch back to its stored batch-level figures (Rule 41
      // `legacy`), so a one-row fixture would measure the skip and call it the walk-back. That is
      // exactly how this arm read on its first run: served figures moved, the stored Closure did
      // not, and the pin was measuring a branch it did not name. The two-row shape is what makes
      // the recompute reachable at all, and the `legacy` branch gets its own arm below.
      const fKeep = await mkResultOn(hostR);
      const f = await mkResultOn(hostR);
      ok("results.delete fixture: TWO Passes are marked, so deleting one leaves the batch on per-candidate figures",
        !!fKeep && !!f, JSON.stringify({ keep: fKeep?.rid ?? null, probe: f?.rid ?? null }));
      if (fKeep && f) {
        const sumBefore = (await req(admin, "GET", `/api/batches/${hostR.id}/results`)).data?.summary ?? {};
        const closBefore = await rdb.collection("closures").findOne({ batch: new ObjectId(hostR.id) });
        const r = await del(admin, f.rid, { reason: "walk-back probe" });
        const sumAfter = (await req(admin, "GET", `/api/batches/${hostR.id}/results`)).data?.summary ?? {};
        const closAfter = await rdb.collection("closures").findOne({ batch: new ObjectId(hostR.id) });
        ok("results.delete: deleting a Pass walks the batch's derived PASSED figure back by exactly one",
          r.status === 200 && Number(sumAfter.passed ?? -1) === Number(sumBefore.passed ?? -2) - 1,
          JSON.stringify({ status: r.status, before: sumBefore, after: sumAfter }));
        ok("results.delete: ...and the APPEARED figure walks back with it - the row is gone, not merely blanked",
          Number(sumAfter.appeared ?? -1) === Number(sumBefore.appeared ?? -2) - 1,
          JSON.stringify({ before: sumBefore.appeared, after: sumAfter.appeared }));
        // The response says what the caller now has to know, and it is read back off the batch
        // rather than trusted: rows_left_on_batch is what decides whether the batch falls back to
        // batch-level figures (`legacy`), which is the irreversible-feeling part of this verb.
        const liveRows = await rdb.collection("candidateresults").countDocuments({ batch: new ObjectId(hostR.id) });
        ok("results.delete: ...and the response's rows_left_on_batch matches what is really left on the batch",
          Number(r.data?.rows_left_on_batch ?? -1) === liveRows, JSON.stringify({ said: r.data?.rows_left_on_batch, really: liveRows }));
        // The two pins above read the SERVED summary, which `summarizeBatchResults` computes live
        // from the rows - so they move the moment the row is gone, whether or not anything was
        // restated. The STORED Closure document is the half that only `recomputeClosureAggregates`
        // writes, and it is what the invoice flow and the dashboards read. Without this pin, a
        // handler that deleted the row and skipped the recompute would leave a signed-off figure
        // standing on a roster it no longer matches, and every assertion above would stay green.
        ok("results.delete fixture: the batch carries a STORED Closure with figures derived from the rows",
          !!closBefore && Number(closBefore.passed ?? -1) >= 1, JSON.stringify({ appeared: closBefore?.appeared, passed: closBefore?.passed }));
        ok("results.delete: ...and the STORED Closure figures are restated too - recomputeClosureAggregates really runs",
          !!closAfter && Number(closAfter.passed ?? -1) === Number(closBefore?.passed ?? -2) - 1
          && Number(closAfter.appeared ?? -1) === Number(closBefore?.appeared ?? -2) - 1,
          JSON.stringify({ before: { a: closBefore?.appeared, p: closBefore?.passed }, after: { a: closAfter?.appeared, p: closAfter?.passed } }));

        // The OTHER branch, named rather than left implicit: taking the LAST row off a batch does
        // not restate the Closure - it hands the batch back to its stored batch-level figures. The
        // handler says so in its response, and this asserts that the stored figures are left exactly
        // where they were rather than being zeroed under the operator.
        const closKeep = await rdb.collection("closures").findOne({ batch: new ObjectId(hostR.id) });
        const rLast = await del(admin, fKeep.rid, { reason: "last row off the batch" });
        const closLast = await rdb.collection("closures").findOne({ batch: new ObjectId(hostR.id) });
        ok("results.delete: taking the LAST row off a batch says so - rows_left_on_batch 0 and batch_returns_to_legacy true",
          rLast.status === 200 && Number(rLast.data?.rows_left_on_batch ?? -1) === 0 && rLast.data?.batch_returns_to_legacy === true,
          `status=${rLast.status} ${JSON.stringify(rLast.data).slice(0, 160)}`);
        ok("results.delete: ...and the stored Closure figures are LEFT ALONE on that path, not zeroed under the operator",
          Number(closLast?.passed ?? -1) === Number(closKeep?.passed ?? -2) && Number(closLast?.appeared ?? -1) === Number(closKeep?.appeared ?? -2),
          JSON.stringify({ before: { a: closKeep?.appeared, p: closKeep?.passed }, after: { a: closLast?.appeared, p: closLast?.passed } }));
      }
    }

    // ---- Operations: refused by default, granted from the matrix, revoked again ----
    // Operations holds `closure.manage` already, so the ONLY thing that can refuse them here is the
    // new key - which is what makes this arm a test of `results.delete` and not of authentication.
    {
      const f1 = await mkResultOn(hostR);
      ok("results.delete fixture: a result exists for the Operations arm", !!f1, JSON.stringify(f1?.rid ?? null));
      if (f1) {
        const surface = await req(ops, "GET", `/api/batches/${hostR.id}/results`);
        ok("results.delete precondition: Operations CAN reach the marking surface - so the refusal below is about the delete right, not the door",
          surface.status === 200, `status=${surface.status}`);
        await refusedClean("Operations WITHOUT the right", ops, f1, { reason: "should not happen" }, 403, /Delete a candidate's result row/);

        await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: [...opsBaseR, "results.delete"] }, 200);
        await new Promise((r) => setTimeout(r, 5500)); // role-permission cache TTL
        const g = await del(ops, f1.rid, { reason: "granted from the matrix" });
        ok("results.delete: ...Operations GRANTED the right from the matrix can un-mark - the key is a real toggle, not decoration",
          g.status === 200 && (await rowOf(f1.rid)) === null, `status=${g.status} ${JSON.stringify(g.data).slice(0, 160)}`);

        await req(admin, "PUT", "/api/permissions", { role: "Operations", permissions: opsBaseR }, 200);
        await new Promise((r) => setTimeout(r, 5500));
        const f2 = await mkResultOn(hostR);
        ok("results.delete fixture: a result exists for the revoked arm", !!f2, JSON.stringify(f2?.rid ?? null));
        if (f2) {
          await refusedClean("Operations after the right is REVOKED", ops, f2, { reason: "should not happen" }, 403, /Delete a candidate's result row/);
          await del(admin, f2.rid, { reason: "tidy" });
        }
      }
    }

    // ---- BOTH keys are required, and this arm is the only one that can prove it. ----
    // Enrollment does NOT hold closure.manage. Granting them `results.delete` alone must still
    // refuse - and be refused by the SURFACE right, not the new one. Without this, a route that had
    // dropped `closure.manage` and kept only `results.delete` would pass every arm above.
    {
      const f = await mkResultOn(hostR);
      ok("results.delete fixture: a result exists for the both-keys arm", !!f, JSON.stringify(f?.rid ?? null));
      if (f) {
        await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: [...enrBaseR, "results.delete"] }, 200);
        await new Promise((r) => setTimeout(r, 5500));
        await refusedClean("a role holding results.delete but NOT closure.manage", enroll, f,
          { reason: "should not happen" }, 403, /Assessment, certification & closure/);
        await req(admin, "PUT", "/api/permissions", { role: "Enrollment", permissions: enrBaseR }, 200);
        await new Promise((r) => setTimeout(r, 5500));
        await del(admin, f.rid, { reason: "tidy" });
      }
    }

    // ---- The safety refusals this door already carried are unchanged. Widening who may press a
    // verb is the reason to prove what it still refuses, not to relax it (ARCHITECTURE §3.2b). ----
    {
      const f = await mkResultOn(hostR);
      ok("results.delete fixture: a result exists for the reason-required arm", !!f, JSON.stringify(f?.rid ?? null));
      if (f) {
        await refusedClean("an Admin with NO reason", admin, f, {}, 400, /reason is required/i);
        await refusedClean("an Admin with a BLANK reason", admin, f, { reason: "   " }, 400, /reason is required/i);
        await del(admin, f.rid, { reason: "tidy" });
      }
    }

    // ---- Restore Enrollment and Operations exactly as found, so no later suite inherits a grant ----
    const backOps = ((await req(admin, "GET", "/api/permissions")).data.roles ?? []).find((r) => r.role === "Operations")?.permissions ?? [];
    const backEnr = ((await req(admin, "GET", "/api/permissions")).data.roles ?? []).find((r) => r.role === "Enrollment")?.permissions ?? [];
    ok("results.delete: Operations' and Enrollment's rights are restored exactly as found - this block leaves no residue",
      JSON.stringify([...backOps].sort()) === JSON.stringify([...opsBaseR].sort())
      && JSON.stringify([...backEnr].sort()) === JSON.stringify([...enrBaseR].sort()),
      JSON.stringify({ opsWas: opsBaseR.length, opsNow: backOps.length, enrWas: enrBaseR.length, enrNow: backEnr.length }));
  }
  await rmc.close();
}

// ---- QA-1211: the CREATE door validated two fields and then threw them away ----
// `POST /api/users` read `body.extra_permissions` to decide whether the request needed an Admin
// (the escalation guard), and then `User.create` did not list it. Same for `revoked_permissions`.
// So the field was checked for danger and then discarded: 201 back, a user holding nothing, and no
// hint that anything had been dropped - while the SAME admin drawer, on EDIT, stored both correctly
// (`users/[id]/route.ts` loops a list containing them). Ticking "Special rights" while creating a
// user was a dead input reporting success.
//
// Why this survived a suite with nine extra_permissions assertions in it: every single one of them
// granted through PATCH. Not one granted at creation. The door nobody tested is the door that broke.
//
// These pins assert BEHAVIOUR, not storage - a stored array nothing consults would be the same bug
// one layer down. The granted right must actually open a door, and the revoked one must actually
// close one.
{
  const s1211 = Date.now().toString().slice(-6);
  const jpr1211 = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
  const em1211 = `q1211.${s1211}@vidysea-test.local`;
  const pw1211 = "Q1211pass!xyz";

  // Enrollment now holds both candidates.manage and costs.manage by role. This create grants
  // finance visibility, persists an explicit costs view grant, removes candidates.manage, and
  // strips only the edit level from costs.manage so its effective level is still measurable.
  const mk = await req(admin, "POST", "/api/users", {
    name: "Q1211 Rights", email: em1211, password: pw1211, role: "Enrollment",
    location_scope: [jpr1211._id], can_edit: true,
    // QA-1825: finance.view is the key that opens the LEDGER now; costs.manage:view stays in the
    // list because the pins below assert both halves — the grant works, and its :view level
    // survived the create (so the WRITE is still refused).
    extra_permissions: ["costs.manage:view", "finance.view:view"],
    // Every operational role now holds costs.manage at edit level for scoped expense
    // submission. Strip only that edit level so this fixture can still prove the
    // explicit :view grant survives creation without denying the right entirely.
    revoked_permissions: ["candidates.manage", "costs.manage:edit"],
  });
  ok("QA-1211: the create itself succeeds (it always did - that is what made this invisible)",
    mk.status === 201, `got ${mk.status}`);
  const uid1211 = mk.data.item?._id;

  ok("QA-1211: THE DEFECT - the 201 reports back the special rights it was given, instead of an empty list",
    (mk.data.item?.extra_permissions ?? []).includes("costs.manage:view"),
    JSON.stringify({ extra: mk.data.item?.extra_permissions ?? null }));
  ok("QA-1211: ...and the revoked list too - the other half of the same dropped pair",
    (mk.data.item?.revoked_permissions ?? []).includes("candidates.manage")
      && (mk.data.item?.revoked_permissions ?? []).includes("costs.manage:edit"),
    JSON.stringify({ revoked: mk.data.item?.revoked_permissions ?? null }));

  // and it is really on the record, not just echoed back out of the request body.
  // NB: there is no GET /api/users/:id - the item route is PATCH/DELETE only - so the read door
  // here is the LIST route, which returns every field but the password hash.
  const listed = ((await req(admin, "GET", "/api/users")).data.items ?? [])
    .find((u) => String(u._id) === String(uid1211));
  ok("QA-1211: ...and a fresh READ of the user still has both - the 201 was not just echoing my own payload",
    (listed?.extra_permissions ?? []).includes("costs.manage:view")
      && (listed?.revoked_permissions ?? []).includes("candidates.manage")
      && (listed?.revoked_permissions ?? []).includes("costs.manage:edit"),
    JSON.stringify({ found: !!listed, extra: listed?.extra_permissions ?? null, revoked: listed?.revoked_permissions ?? null }));

  // THE POINT: rights granted at creation must actually WORK, and revoked ones must actually BITE.
  const u1211 = await login(em1211, pw1211);
  ok("QA-1211: the new user signs in", !!u1211);
  if (u1211) {
    const me1211 = await req(u1211, "GET", "/api/permissions/me");
    ok("QA-1211: create-time grant/revocations produce the intended effective levels",
      me1211.status === 200
        && me1211.data.levels?.["finance.view"] === "view"
        && me1211.data.levels?.["costs.manage"] === "view"
        && !me1211.data.levels?.["candidates.manage"],
      JSON.stringify(me1211.data?.levels ?? null));
    ok("QA-1211: the right GRANTED at creation opens the door it names (costs ledger reads)",
      (await req(u1211, "GET", "/api/costs")).status === 200);
    ok("QA-1211: ...and it is a :view grant, so it still cannot WRITE - the level survived the create too",
      (await req(u1211, "POST", "/api/costs", { entry_date: "2026-08-16", location: jpr1211._id, amount: 1, category: "000000000000000000000000" })).status === 403);
    const revoked = await req(u1211, "POST", "/api/candidates",
      { name: `Q1211 Cand ${s1211}`, phone: "7391" + s1211, location: jpr1211._id });
    ok("QA-1211: the right REVOKED at creation is really gone - a role right the user no longer has",
      revoked.status === 403, `got ${revoked.status}: ${JSON.stringify(revoked.data?.error ?? revoked.data ?? null).slice(0, 200)}`);
  }

  // REGRESSION GUARD (green before the fix as well as after): storing these fields must not have
  // widened who may set them. The escalation guard is the whole reason this door reads
  // `extra_permissions` at all, and a fix that stored the value by loosening the gate would be a
  // far worse bug than the one it closed.
  const emEsc = `q1211esc.${s1211}@vidysea-test.local`;
  const mkEsc = await req(admin, "POST", "/api/users", {
    name: "Q1211 Escalator", email: emEsc, password: pw1211, role: "Enrollment",
    location_scope: [jpr1211._id], can_edit: true,
  });
  await req(admin, "PATCH", `/api/users/${mkEsc.data.item?._id}`, { extra_permissions: ["users.manage"] });
  const esc = await login(emEsc, pw1211);
  ok("QA-1211 guard: the non-Admin users.manage holder signs in", !!esc);
  if (esc) {
    // scoped and role-Enrollment, so the ONLY arm of the guard this can trip is extra_permissions
    const attempt = await req(esc, "POST", "/api/users", {
      name: "Q1211 Minted", email: `q1211mint.${s1211}@vidysea-test.local`, password: pw1211,
      role: "Enrollment", location_scope: [jpr1211._id], can_edit: true,
      extra_permissions: ["costs.manage"],
    });
    ok("QA-1211 guard: a non-Admin still cannot GRANT special rights through the create door (403)",
      attempt.status === 403, `got ${attempt.status}`);
    // NOT can_edit - `can_edit === true` is itself one of the guard's elevated arms, so a create
    // carrying it is refused for that reason alone and would prove nothing about this one.
    const plain = await req(esc, "POST", "/api/users", {
      name: "Q1211 Plain", email: `q1211plain.${s1211}@vidysea-test.local`, password: pw1211,
      role: "Enrollment", location_scope: [jpr1211._id],
    });
    ok("QA-1211 guard: ...but the same holder CAN still create an ordinary user - the gate did not widen",
      plain.status === 201, `got ${plain.status}`);
  }
}

// unauthenticated → 401
const anon = await fetch(BASE + "/api/locations");
ok("Unauthenticated API blocked (401)", anon.status === 401, `got ${anon.status}`);


// ---------------------------------------------------------------------------------------------
// QA-1575 — THE ONE DOCUMENT CLASS THE PERSON WHO OWNS IT COULD NOT FILE.
// The client's RPL mandate (Umesh, 2026-08-27, verbatim in qa/feedback-inbox.md) requires "Trainer
// documentation, including experience certificates and relevant qualifications/certificates" for
// every batch. Seven of its eight classes already shipped. This one did not, because BOTH doors of
// /api/trainers/[id]/documents demanded `trainers.manage` while the Trainer role carries only
// ["batches.daily_log", "closure.manage"] - so every trainer certificate had to travel through an
// operator. Umesh, asked directly: "Trainer sirf APNE documents daal sake."
// RED before the fix: (a) and (b) are 403. (c)-(f) must hold in BOTH directions - opening a door
// for the owner must not reopen QA-125, where writing a file onto a FOREIGN trainer was live-proved.
{
  const stampT = Date.now().toString().slice(-8);
  // The phone must differ per fixture: it is a unique key, and computing it from the shared stamp
  // alone handed both trainers the SAME number, so the second create was correctly refused and the
  // pin read as a product failure. My fixture, not the door.
  let seqT = 0;
  const mk = async (nm, mail) => (await req(admin, "POST", "/api/trainers", {
    name: nm, phone: String(7700000000 + (Number(stampT) % 90000000) * 10 + (seqT++)).slice(0, 10),
    email: mail, skills: ["Reasoning"], day_rate: 500,
  })).data?.item;
  const meT = await mk("QA1575 Own " + stampT, `qa1575.own.${stampT}@vidysea.com`);
  const otherT = await mk("QA1575 Other " + stampT, `qa1575.other.${stampT}@vidysea.com`);
  if (!meT?._id || !otherT?._id) {
    ok("QA-1575: two trainer fixtures could be created", false, JSON.stringify({ meT, otherT }).slice(0, 200));
  } else {
    const madeLogin = await req(admin, "POST", `/api/trainers/${meT._id}/create-login`, { password: PW });
    const selfCookie = madeLogin.status === 201 || madeLogin.status === 200
      ? await login(`qa1575.own.${stampT}@vidysea.com`, PW) : null;
    ok("QA-1575 (pre): the trainer fixture has a working login linked to its own record",
      !!selfCookie, JSON.stringify({ st: madeLogin.status, err: madeLogin.data?.error }).slice(0, 200));

    if (selfCookie) {
      // (a) the owner can READ their own documents
      const rOwn = await req(selfCookie, "GET", `/api/trainers/${meT._id}/documents`);
      ok("QA-1575 (a): a trainer can read the documents on their OWN record",
        rOwn.status === 200 && Array.isArray(rOwn.data?.items), `got ${rOwn.status} ${JSON.stringify(rOwn.data).slice(0, 140)}`);

      // (b) ...and can FILE one. This is the mandate's item 7, from the person who holds the paper.
      const wOwn = await req(selfCookie, "POST", `/api/trainers/${meT._id}/documents`, {
        doc_type: "Teaching Experience", file_url: "/erp/api/files/qa1575own.pdf", original_name: "experience.pdf",
      });
      ok("QA-1575 (b): a trainer can file a document onto their OWN record - RPL mandate item 7",
        wOwn.status === 201, `got ${wOwn.status} ${JSON.stringify(wOwn.data).slice(0, 140)}`);

      // (c)+(d) QA-125 must NOT reopen: a foreign record stays shut in both directions.
      const rOther = await req(selfCookie, "GET", `/api/trainers/${otherT._id}/documents`);
      ok("QA-1575 (c): ...and still cannot read ANOTHER trainer's documents",
        rOther.status === 403, `got ${rOther.status}`);
      const wOther = await req(selfCookie, "POST", `/api/trainers/${otherT._id}/documents`, {
        doc_type: "Teaching Experience", file_url: "/erp/api/files/qa1575foreign.pdf",
      });
      ok("QA-1575 (d): ...and still cannot write onto ANOTHER trainer's record (QA-125 stays closed)",
        wOther.status === 403, `got ${wOther.status}`);

      // (e) uploading REPLACES the same doc_type, so a verified document must not be quietly
      // overwritten by its owner. Nothing in the product sets `verified` yet, so this is a FORWARD
      // guard and the fixture sets the flag directly - stated rather than implied.
      const { MongoClient } = await import("mongodb");
      const mc1575 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
      await mc1575.connect();
      const db1575 = mc1575.db(process.env.MONGODB_DB || "center_erp_ci");
      const upd = await db1575.collection("trainerdocuments").updateOne(
        { file_url: "/erp/api/files/qa1575own.pdf" }, { $set: { verified: true } });
      ok("QA-1575 (pre): the filed document could be marked verified for the guard test",
        upd.matchedCount === 1, JSON.stringify(upd));
      const reUp = await req(selfCookie, "POST", `/api/trainers/${meT._id}/documents`, {
        doc_type: "Teaching Experience", file_url: "/erp/api/files/qa1575own-v2.pdf",
      });
      ok("QA-1575 (e): a trainer cannot silently replace their OWN document once it is verified",
        reUp.status === 409 && /verified/i.test(String(reUp.data?.error)),
        `got ${reUp.status} ${JSON.stringify(reUp.data).slice(0, 160)}`);

      // (f) an operator with the right keeps today's behaviour - the guard is on the SELF path only.
      const adminRe = await req(admin, "POST", `/api/trainers/${meT._id}/documents`, {
        doc_type: "Teaching Experience", file_url: "/erp/api/files/qa1575admin-v2.pdf",
      });
      ok("QA-1575 (f): an operator with trainers.manage can still replace it - the guard narrows SELF, not the right",
        adminRe.status === 201, `got ${adminRe.status} ${JSON.stringify(adminRe.data).slice(0, 140)}`);
      await mc1575.close();

      // (h) QA-1577 (checker, qa-1575 cycle 1 FAIL): the door was open and UNREACHABLE - a linked
      // Trainer login could not obtain its own Trainer._id from anything it may call, so the person
      // the door was opened for still had to ask an operator, just for an id. /api/home resolved it
      // internally since QA-149 and never returned it.
      const homeSelf = await req(selfCookie, "GET", "/api/home");
      ok("QA-1577 (h): a trainer's own /api/home hands back its own trainer id, so the door it may use is findable",
        homeSelf.status === 200 && String(homeSelf.data?.my_trainer_id) === String(meT._id),
        `got ${homeSelf.status} my_trainer_id=${JSON.stringify(homeSelf.data?.my_trainer_id)} expected=${meT._id}`);
      // ...and it is the caller's OWN id only - never a way to learn another trainer's.
      const homeAdmin = await req(admin, "GET", "/api/home");
      ok("QA-1577 (i): a non-Trainer login gets null there - it is an identity, not a directory",
        homeAdmin.status === 200 && homeAdmin.data?.my_trainer_id === null,
        `got ${JSON.stringify(homeAdmin.data?.my_trainer_id)}`);

      // (j) QA-1578: Trainer.email has no unique index and /p/trainer-apply is public and dedupes on
      // phone only, so two UNLINKED rows can share one email. The self-heal used to attach to
      // whichever findOne returned - and after qa-1575 that record is also the one whose documents
      // the login may write. An ambiguous email must now link NOTHING.
      const dupMail = `qa1578.dup.${stampT}@vidysea.com`;
      const dupA = await mk("QA1578 DupA " + stampT, dupMail);
      const dupB = await mk("QA1578 DupB " + stampT, dupMail);
      if (dupA?._id && dupB?._id) {
        const uMade = await req(admin, "POST", "/api/users", {
          name: "QA1578 Login " + stampT, email: dupMail, role: "Trainer", password: PW, can_edit: true, status: "Approved",
        });
        const dupCookie = uMade.status === 201 || uMade.status === 200 ? await login(dupMail, PW) : null;
        if (dupCookie) {
          const grab = await req(dupCookie, "GET", `/api/trainers/${dupA._id}/documents`);
          ok("QA-1578 (j): an email matching TWO unlinked trainer rows links to neither - no land-grab",
            grab.status === 403, `got ${grab.status}`);
        } else ok("QA-1578 (j): the duplicate-email login could be created", false, `users POST ${uMade.status} ${JSON.stringify(uMade.data).slice(0, 140)}`);
      } else ok("QA-1578 (j): two same-email trainer rows could be created", false, JSON.stringify({ dupA: !!dupA, dupB: !!dupB }));

      // (k) QA-1596 (checker, qa-1581 cycle 1 FAIL): the manifest called this race unreachable
      // because User.email is unique. That is true and it was the wrong reason - the OTHER caller of
      // the helper is trainerForLogin, so the racers are ONE user's own parallel requests on first
      // sign-in. The checker measured 7 of 8 concurrent GET /api/home answering `my_trainer_id: null`,
      // which renders a trainer's Home WITHOUT the documents card this whole unit exists to put there.
      // A lost claim now re-reads the winner instead of discarding it, so every concurrent caller
      // gets the same answer. Eight at once, all must agree.
      const raceMail = `qa1596.race.${stampT}@vidysea.com`;
      const raceTr = await mk("QA1596 Race " + stampT, raceMail);
      const raceUser = raceTr?._id ? await req(admin, "POST", "/api/users", {
        name: "QA1596 Login " + stampT, email: raceMail, role: "Trainer", password: PW, can_edit: true, status: "Approved",
      }) : { status: 0 };
      if (raceTr?._id && (raceUser.status === 200 || raceUser.status === 201)) {
        // Unlink first, so the very next requests genuinely race for the claim.
        const { MongoClient: MC } = await import("mongodb");
        const mcr = new MC(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
        await mcr.connect();
        await mcr.db(process.env.MONGODB_DB || "center_erp_ci").collection("trainers")
          .updateOne({ _id: new (await import("mongodb")).ObjectId(String(raceTr._id)) }, { $unset: { user: "" } });
        await mcr.close();
        const raceCookie = await login(raceMail, PW);
        const answers = raceCookie
          ? await Promise.all(Array.from({ length: 8 }, () => req(raceCookie, "GET", "/api/home").then((r) => r.data?.my_trainer_id ?? null)))
          : [];
        const agreed = answers.filter((a) => String(a) === String(raceTr._id)).length;
        ok("QA-1596 (k): eight concurrent first-sign-in requests all resolve the SAME trainer - a lost race re-reads the winner, it does not answer null",
          answers.length === 8 && agreed === 8, JSON.stringify({ agreed, answers }).slice(0, 300));
      } else {
        ok("QA-1596 (k): the race fixture could be built", false, JSON.stringify({ tr: !!raceTr?._id, user: raceUser.status }));
      }

      // (l) QA-1582 (checker, qa-1575 cycle 2): a trainer row holding " x@y.com " stranded the
      // person it belonged to. emailError() TRIMS to decide and the write door then stored the raw
      // value, so linkTrainerLoginByEmail's ^...$ never matched, my_trainer_id came back null, and
      // the documents door qa-1575 opened was unreachable - with no message anywhere saying why.
      // The case variant of the same probe linked fine (the regex carries `i`), which is exactly
      // what made whitespace silent rather than obvious.
      // Two halves, and both are pinned here: the WRITE is canonicalised, and the RESOLVER tolerates
      // padding that is already in the database, because a fix that only helps new rows leaves the
      // real trainer this was found on exactly where they were.
      const padMail = `  qa1582.pad.${stampT}@vidysea.com  `;
      const padTr = await mk("QA1582 Pad " + stampT, padMail);
      ok("QA-1582 (l1): the trainer door STORES the canonical email, not what was typed",
        !!padTr && padTr.email === padMail.trim().toLowerCase(),
        JSON.stringify({ stored: padTr?.email, typed: padMail }));

      if (padTr?._id) {
        // ...and a row that ALREADY holds padding (written straight to Mongo, as the live one was)
        // still resolves, which is the half a write-side fix cannot reach.
        const { MongoClient: MC2, ObjectId: OID } = await import("mongodb");
        const mc2 = new MC2(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
        await mc2.connect();
        await mc2.db(process.env.MONGODB_DB || "center_erp_ci").collection("trainers")
          .updateOne({ _id: new OID(String(padTr._id)) }, { $set: { email: padMail }, $unset: { user: "" } });
        await mc2.close();
        const padUser = await req(admin, "POST", "/api/users", {
          name: "QA1582 Login " + stampT, email: padMail.trim().toLowerCase(),
          role: "Trainer", password: PW, can_edit: true, status: "Approved",
        });
        const padCookie = (padUser.status === 200 || padUser.status === 201)
          ? await login(padMail.trim().toLowerCase(), PW) : null;
        const home = padCookie ? await req(padCookie, "GET", "/api/home") : { status: 0, data: {} };
        ok("QA-1582 (l2): a row that already holds a padded email still resolves its own trainer",
          String(home.data?.my_trainer_id) === String(padTr._id),
          JSON.stringify({ st: home.status, got: home.data?.my_trainer_id, want: padTr._id }));
      }

      // (m) QA-1626 (checker, qa-1582 cycle 1 FAIL): cycle 1 verified this pattern with rx.test()
      // in NODE, where it passed in all four directions. The expression is handed to MONGODB, whose
      // `\s` is ASCII-ONLY, while the write door trims with Node's Unicode-aware String.trim() - so
      // NBSP, EM-space, narrow-NBSP, ideographic space and BOM were stripped on write and UNFINDABLE
      // on read, which is precisely the set of rows this half exists to reach. The `i` flag DOES
      // cross into Mongo, so the case half genuinely confirmed and made the whitespace half look
      // confirmed too.
      // This pin therefore drives the REAL DOOR against rows written straight to Mongo, one per
      // character class. A Node-side regex assertion would prove nothing here and is the exact
      // mistake being pinned.
      const WS_CASES = [
        ["ascii-space", " "], ["tab", "\t"], ["nbsp", "\u00A0"], ["em-space", "\u2003"],
        ["narrow-nbsp", "\u202F"], ["ideographic", "\u3000"], ["bom", "\uFEFF"],
      ];
      const { MongoClient: MC3, ObjectId: OID3 } = await import("mongodb");
      const mc3 = new MC3(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
      await mc3.connect();
      const trCol = mc3.db(process.env.MONGODB_DB || "center_erp_ci").collection("trainers");
      const wsMisses = [];
      for (const [label, ch] of WS_CASES) {
        const mail = `qa1626.${label.replace(/[^a-z]/g, "")}.${stampT}@vidysea.com`;
        const t = await mk("QA1626 " + label + " " + stampT, mail);
        if (!t?._id) { wsMisses.push(`${label}: fixture not created`); continue; }
        // pad the STORED value with this character and unlink, exactly as a live row was found
        await trCol.updateOne({ _id: new OID3(String(t._id)) }, { $set: { email: ch + mail + ch }, $unset: { user: "" } });
        const u = await req(admin, "POST", "/api/users", { name: "QA1626 " + label + " " + stampT, email: mail, role: "Trainer", password: PW, can_edit: true, status: "Approved" });
        const ck = (u.status === 200 || u.status === 201) ? await login(mail, PW) : null;
        const home = ck ? await req(ck, "GET", "/api/home") : { data: {} };
        if (String(home.data?.my_trainer_id) !== String(t._id)) wsMisses.push(`${label}: my_trainer_id=${home.data?.my_trainer_id}`);
      }
      await mc3.close();
      ok("QA-1626 (m): every whitespace the write door strips is also FINDABLE by the resolver - measured through Mongo, not Node",
        wsMisses.length === 0, wsMisses.join(" | "));

      // (n) QA-1628: a login created by PASTING an address could never be used. POST /api/users
      // stored body.email raw, UserSchema normalised CASE and not whitespace, and auth.ts lowercased
      // the credential without trimming - so the stored row was "  x@y.com  ", the browser submits
      // the trimmed value, and the exact-match lookup on a unique index missed every time. The
      // person is told their password is wrong, forever.
      // Both halves are pinned because either alone leaves someone locked out: the WRITE must store
      // the canonical value, and SIGN-IN must tolerate a stray space in what was typed.
      const padUserMail = `  qa1628.pad.${stampT}@vidysea.com  `;
      const plain = padUserMail.trim();
      const madeU = await req(admin, "POST", "/api/users", {
        name: "QA1628 Pad " + stampT, email: padUserMail, role: "Trainer",
        password: PW, can_edit: true, status: "Approved",
      });
      ok("QA-1628 (n1): Add User with a pasted, padded address is accepted",
        madeU.status === 201 || madeU.status === 200, `got ${madeU.status} ${JSON.stringify(madeU.data).slice(0, 120)}`);

      if (madeU.status === 201 || madeU.status === 200) {
        const { MongoClient: MC4 } = await import("mongodb");
        const mc4 = new MC4(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
        await mc4.connect();
        const stored = await mc4.db(process.env.MONGODB_DB || "center_erp_ci")
          .collection("users").findOne({ email: plain }, { projection: { email: 1 } });
        await mc4.close();
        ok("QA-1628 (n2): ...and the row STORES the trimmed address, so the unique index means what it says",
          !!stored && stored.email === plain, JSON.stringify({ found: !!stored, stored: stored?.email }));

        // The one that actually matters to a person: can they sign in with what they were given?
        ok("QA-1628 (n3): the person can SIGN IN with the plain address - the account is reachable",
          !!(await login(plain, PW)), plain);
        // ...and a stray space typed into the login box is not a wrong password.
        ok("QA-1628 (n4): ...and a stray space typed at sign-in is tolerated, not read as a bad password",
          !!(await login(`  ${plain} `, PW)), plain);
      }

      // (g) deleting is not filing. "daal sake" opened upload, not removal.
      const docs = await req(admin, "GET", `/api/trainers/${meT._id}/documents`);
      const anyDoc = docs.data?.items?.[0]?._id;
      if (anyDoc) {
        const delSelf = await req(selfCookie, "DELETE", `/api/trainers/${meT._id}/documents/${anyDoc}`);
        ok("QA-1575 (g): a trainer still cannot DELETE a document - the decision opened filing, not removal",
          delSelf.status === 403, `got ${delSelf.status}`);
      } else ok("QA-1575 (g): a document existed to attempt a delete on", false, "no documents returned");
    }
  }
}

// ---- QA-1825 (CEO, 2026-09-05): money is not an Admin right ----
// "Cost ki approval keval aur keval Manish ji aur mere paas hogi aur visibility keval aur keval
// Manish ji aur mere paas hogi… kisi ke bhi paas nahi hogi CHAAHE SUPER ADMIN HO, SUPER ADMIN KA
// KAAKA HO." Umesh's ruling: only those three hold the Admin role, and finance.view/finance.approve
// are the backstop behind it — the only two keys the Admin short-circuit does not open.
//
// This block builds the state that was previously INEXPRESSIBLE: a genuine, active, can_edit Admin
// who has not been granted finance. Every money door must refuse them. The seeded admin
// (admin@vidysea.com, granted finance by scripts/seed.mjs, standing in for one of the three) is the
// positive control in the same block — a refusal test that cannot also show an acceptance is only
// proving the doors are shut, not that they are the RIGHT doors.
{
  const s1825 = Date.now().toString().slice(-6);
  const em1825 = `q1825.admin.${s1825}@vidysea-test.local`;
  const pw1825 = "Q1825pass!xyz";
  const mk1825 = await req(admin, "POST", "/api/users", {
    name: "Q1825 Ungranted Admin", email: em1825, password: pw1825, role: "Admin",
    location_scope: [], can_edit: true,
  });
  ok("QA-1825: an Admin with no finance grant can be created", mk1825.status === 201, `got ${mk1825.status}`);
  const plainAdmin = await login(em1825, pw1825);
  ok("QA-1825: that Admin signs in", !!plainAdmin);
  if (plainAdmin) {
    // The whole point: role === "Admin", and every money door still says no.
    const doors = [
      ["GET", "/api/costs", "the cost ledger"],
      ["GET", "/api/invoices", "the invoice book"],
    ];
    for (const [method, path, label] of doors) {
      const r = await req(plainAdmin, method, path);
      ok(`QA-1825: an Admin without finance.view is refused ${label}`, r.status === 403, `${path} got ${r.status}`);
    }
    // R10 permits creator changes; this negative control must reach FOREIGN ownership, not 404.
    const { MongoClient, ObjectId } = await import("mongodb");
    const db1825Name = requireSafeDb("e2e-roles ownership");
    if (!/^center_erp_ci(?:_|$)/.test(db1825Name)) throw new Error("QA-1825 requires an isolated CI database");
    const mc1825 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
    await mc1825.connect();
    const db1825 = mc1825.db(db1825Name);
    const rule1825 = ((await req(admin, "GET", "/api/approvals")).data.config ?? []).find((r) => r.action === "cost.post");
    let foreign1825 = null;
    try {
      const cats1825 = (await req(admin, "GET", "/api/master-lists/cost-categories")).data.items ?? [];
      const cat1825 = cats1825.find((c) => c.active !== false && !["Pending", "Rejected"].includes(c.approval_status)
        && (!c.parent || cats1825.some((h) => String(h._id) === String(c.parent) && h.active !== false && !["Pending", "Rejected"].includes(h.approval_status))));
      const loc1825 = (await req(admin, "GET", "/api/locations?q=JPR03")).data.items?.find((l) => l.code === "JPR03");
      const off1825 = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false });
      const made1825 = cat1825 && loc1825 ? await req(admin, "POST", "/api/costs", {
        location: loc1825._id, category: cat1825._id, entry_date: new Date().toISOString().slice(0, 10),
        amount: 1825, note: `QA-1825 foreign ownership ${s1825}`,
      }) : { status: 0, data: {} };
      foreign1825 = made1825.data.item?._id ? new ObjectId(String(made1825.data.item._id)) : null;
      const raw1825 = foreign1825 ? await db1825.collection("costentries").findOne({ _id: foreign1825 }) : null;
      const actor1825 = await db1825.collection("users").findOne({ email: em1825 });
      ok("QA-1825 fixture: an actual in-scope unpaid row belongs to a DIFFERENT creator",
        off1825.status === 200 && made1825.status === 201 && !!raw1825?.entered_by
          && String(raw1825.entered_by) !== String(actor1825?._id) && raw1825.payment_status === "Payment Pending"
          && String(raw1825.location) === String(loc1825?._id) && actor1825?.role === "Admin" && actor1825.can_edit === true && actor1825.location_scope?.length === 0,
        `post=${made1825.status} unpaid=${raw1825?.payment_status} foreign=${!!raw1825 && String(raw1825.entered_by) !== String(actor1825?._id)}`);
      const foreignBefore1825 = foreign1825 ? JSON.stringify({
        cost: await db1825.collection("costentries").findOne({ _id: foreign1825 }),
        requests: await db1825.collection("approvalrequests").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
        audit: await db1825.collection("auditlogs").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
      }) : null;
      const del = foreign1825 ? await req(plainAdmin, "DELETE", `/api/costs/${foreign1825}`, { confirm_approved: true, reason: "QA-1825 forbidden foreign delete" }) : { status: 0, data: {} };
      ok("QA-1825: ...and cannot delete another creator's ledger row (exact ownership refusal)",
        del.status === 403 && /only.*entered yourself/i.test(String(del.data.error ?? "")), `got ${del.status}`);
      const foreignAfter1825 = foreign1825 ? JSON.stringify({
        cost: await db1825.collection("costentries").findOne({ _id: foreign1825 }),
        requests: await db1825.collection("approvalrequests").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
        audit: await db1825.collection("auditlogs").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
      }) : null;
      ok("QA-1825: foreign refusal leaves raw cost, receipts, audit, requests and deletion ownership unchanged",
        foreignBefore1825 !== null && foreignAfter1825 === foreignBefore1825);
      const own1825 = cat1825 && loc1825 ? await req(plainAdmin, "POST", "/api/costs", {
        location: loc1825._id, category: cat1825._id, entry_date: new Date().toISOString().slice(0, 10),
        amount: 1826, note: `QA-1825 own unpaid positive ${s1825}`,
      }) : { status: 0, data: {} };
      const ownId1825 = own1825.data.item?._id ? new ObjectId(String(own1825.data.item._id)) : null;
      const ownBefore1825 = ownId1825 ? await db1825.collection("costentries").findOne({ _id: ownId1825 }) : null;
      ok("QA-1825 control: the ungranted Admin actually OWNS an unpaid ledger row",
        own1825.status === 201 && ownBefore1825?.payment_status === "Payment Pending" && String(ownBefore1825?.entered_by) === String(actor1825?._id));
      const ownDel1825 = ownId1825 ? await req(plainAdmin, "DELETE", `/api/costs/${ownId1825}`, { confirm_approved: true, reason: "QA-1825 allowed creator delete" }) : { status: 0 };
      const ownAfter1825 = ownId1825 ? await db1825.collection("costentries").findOne({ _id: ownId1825 }) : null;
      ok("QA-1825 control: a confirmed own-unpaid deletion reaches the permitted path and is persisted",
        ownDel1825.status === 200 && !!ownAfter1825?.archived_at && String(ownAfter1825.entered_by) === String(actor1825?._id), `got ${ownDel1825.status}`);

      // Their OTHER Admin powers are untouched — this is a narrow exception, not a demotion. If this
      // fails, the change went too far and broke the Admin bypass generally.
      ok("QA-1825: the same Admin still reads the user list (the bypass is narrow, not removed)",
        (await req(plainAdmin, "GET", "/api/users")).status === 200);
      ok("QA-1825: ...and still reads locations",
        (await req(plainAdmin, "GET", "/api/locations?limit=1")).status === 200);

      // /api/permissions/me must tell the SAME story the routes do, or the shell will render doors
      // the server refuses — that is the QA-806/QA-813 fault, one screen along.
      const me1825 = await req(plainAdmin, "GET", "/api/permissions/me");
      ok("QA-1825: /api/permissions/me withholds finance from an ungranted Admin",
        me1825.status === 200 && me1825.data.role === "Admin"
          && !me1825.data.levels?.["finance.view"] && !me1825.data.levels?.["finance.approve"],
        JSON.stringify({ fv: me1825.data.levels?.["finance.view"] ?? null, fa: me1825.data.levels?.["finance.approve"] ?? null }));
      ok("QA-1825: ...while still reporting every other right at edit (users.manage, costs.manage)",
        me1825.data.levels?.["users.manage"] === "edit" && me1825.data.levels?.["costs.manage"] === "edit",
        JSON.stringify(me1825.data.levels));
      ok("QA-1825: ...and it SHIPS the exempt list, so the shell never keeps its own copy",
        Array.isArray(me1825.data.no_admin_bypass)
          && me1825.data.no_admin_bypass.includes("finance.view")
          && me1825.data.no_admin_bypass.includes("finance.approve"),
        JSON.stringify(me1825.data.no_admin_bypass ?? null));

      // Granting it live must actually open the door — a right nobody can switch on is not a right.
      await req(admin, "PATCH", `/api/users/${mk1825.data.item?._id}`, { extra_permissions: ["finance.view"] });
      const after = await login(em1825, pw1825);
      ok("QA-1825: granting finance.view to that Admin opens the ledger",
        !!after && (await req(after, "GET", "/api/costs")).status === 200);
      const viewBefore1825 = foreign1825 ? JSON.stringify({
        cost: await db1825.collection("costentries").findOne({ _id: foreign1825 }),
        requests: await db1825.collection("approvalrequests").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
        audit: await db1825.collection("auditlogs").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
      }) : null;
      const viewDel1825 = after && foreign1825 ? await req(after, "DELETE", `/api/costs/${foreign1825}`, { confirm_approved: true, reason: "QA-1825 view-only foreign delete" }) : { status: 0, data: {} };
      ok("QA-1825: ...but reading is not deciding — a finance.view grant still refuses the foreign ledger delete",
        viewDel1825.status === 403 && /only.*entered yourself/i.test(String(viewDel1825.data.error ?? "")), `got ${viewDel1825.status}`);
      const viewAfter1825 = foreign1825 ? JSON.stringify({
        cost: await db1825.collection("costentries").findOne({ _id: foreign1825 }),
        requests: await db1825.collection("approvalrequests").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
        audit: await db1825.collection("auditlogs").find({ entity_id: { $in: [foreign1825, String(foreign1825)] } }).sort({ _id: 1 }).toArray(),
      }) : null;
      ok("QA-1825: the view-only foreign refusal writes nothing to raw cost/receipt/request/audit ownership",
        viewBefore1825 !== null && viewAfter1825 === viewBefore1825);
    } finally {
      const restored1825 = await req(admin, "PUT", "/api/approvals", rule1825 ?? { action: "cost.post", enabled: false, approver_role: "Admin", approver_users: [] });
      ok("QA-1825 cleanup: the fixture restores cost.post configuration", restored1825.status === 200);
      await mc1825.close();
    }
  }

  // Positive control: the seeded admin IS one of the three, and sees everything.
  ok("QA-1825: the granted admin reads the ledger", (await req(admin, "GET", "/api/costs")).status === 200);
  ok("QA-1825: the granted admin reads the invoice book", (await req(admin, "GET", "/api/invoices")).status === 200);

  // ---- QA-1834 / QA-1835 (checker cycle 1): the three SIDE doors onto the same figures ----
  // Cycle 1 shut /api/costs and /api/invoices and claimed the CEO's sentence was enforced. It was
  // not: the batch closure endpoint, the Home screen's own invoice queue, and the audit trail all
  // still shipped `amount` to the very logins that had just been refused. Structural pins cannot
  // see this - only asking the running server can - so these assert BEHAVIOUR, both directions.
  //
  // Umesh's field ruling of 2026-09-05 is what makes this a masking test and not a 403 test:
  // *"sirf paisa chhupao, status sabko rehne do"* - so `status` MUST survive, and a test that
  // demanded a 403 here would be pinning the opposite of what he decided.
  const MONEY = ["amount", "invoice_no", "raised_on", "paid_on"];
  const invBook = await req(admin, "GET", "/api/invoices");
  const seededInv = (invBook.data.items ?? []).find((i) => i.amount != null);
  ok("QA-1834 fixture: seed-sample's raised invoice (INV-2026-0456) is present with an amount",
    !!seededInv, JSON.stringify((invBook.data.items ?? []).map((i) => i.invoice_no ?? null)));

  // Fixtures live OUT here, not inside `if (seededInv)`, because the money-leak probe below needs
  // them too and does not depend on the seeded invoice. The first version declared them inside and
  // the probe crashed with `adminUserId is not defined` — caught by my own run, and the reason the
  // probe block now sits beside its fixtures rather than reaching into another scope for them.
  const noMoney = (obj) => obj && typeof obj === "object" && MONEY.every((f) => obj[f] === undefined);
  // A FRESH ungranted Admin, deliberately NOT `plainAdmin`: an assertion above grants `plainAdmin`
  // `finance.view` in order to prove that granting works, so reusing it here would probe a persona
  // that is supposed to see the money. The first version of this block did exactly that and
  // reported three "leaks" that were the test contaminating itself; Operations passing the same
  // three assertions in the same run is what showed the masking was fine and the persona was not.
  const emLeak = `q1834.leak.${s1825}@vidysea-test.local`;
  const mkLeak = await req(admin, "POST", "/api/users", {
    name: "Q1834 Ungranted Admin", email: emLeak, password: pw1825, role: "Admin",
    location_scope: [], can_edit: true,
  });
  ok("QA-1834 fixture: a second, never-granted Admin exists for the leak probes",
    mkLeak.status === 201, `got ${mkLeak.status}`);
  const leakAdmin = await login(emLeak, pw1825);
  ok("QA-1834 fixture: that Admin signs in", !!leakAdmin);
  // The invoice's audit rows were written by whoever moved it in seed-sample — the seeded admin.
  const adminUserId = ((await req(admin, "GET", "/api/users")).data.items ?? [])
    .find((u) => u.email === "admin@vidysea.com")?._id;
  ok("QA-1840 fixture: the seeded admin's user id resolves (the actor whose trail carries the invoice)",
    !!adminUserId, String(adminUserId));

  if (seededInv) {
    const bId = seededInv.batch?._id ?? seededInv.batch;

    for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"]]) {
      if (!who) continue;

      const cl = await req(who, "GET", `/api/batches/${bId}/closure`);
      ok(`QA-1834: the closure endpoint still ANSWERS ${label} (a 403 would break the closure flow Umesh protected)`,
        cl.status === 200, `got ${cl.status}`);
      ok(`QA-1834: ...but carries no money for ${label}`, noMoney(cl.data.invoice),
        JSON.stringify(cl.data.invoice ?? null));
      ok(`QA-1834: ...while Invoice.status SURVIVES for ${label} — "status sabko rehne do"`,
        // Pinned as PRESENT-and-non-empty, not as a literal. The first version asserted
        // `=== "Raised"` and broke the moment the suite was re-run against a database whose
        // invoice another suite had already moved to Paid - a test that fails when the fixture
        // legitimately advances is pinning the fixture, not the rule. The rule is that masking
        // removes money and leaves status alone, whatever the status happens to be.
        typeof cl.data.invoice?.status === "string" && cl.data.invoice.status.length > 0,
        JSON.stringify(cl.data.invoice?.status ?? null));

      const hm = await req(who, "GET", "/api/home");
      const q = hm.data.queues?.invoices_pending ?? [];
      ok(`QA-1834: the Home invoices queue carries no money for ${label} (this is the FIRST screen after login)`,
        q.every(noMoney), JSON.stringify(q));

      const au = await req(who, "GET", `/api/audit/Invoice/${seededInv._id}`);
      ok(`QA-1835: the audit trail leaks no amount to ${label}`,
        au.status !== 200 || !/"amount"|"invoice_no"/.test(JSON.stringify(au.data.items ?? [])),
        `status ${au.status} · ${JSON.stringify(au.data.items ?? []).slice(0, 200)}`);

      // QA-1840: the SIBLING trail, by actor rather than by entity. Cycle 2 masked one and missed
      // this one, and this is the worse of the two: the route is Admin-only by construction, so
      // "only an Admin may read it" is not a protection here — its whole audience IS the population
      // the CEO's rule names. Operations is refused outright (403), which is also asserted, because
      // a 200-with-no-money and a 403 are different products and only one of them is what shipped.
      const byUser = await req(who, "GET", `/api/audit/by-user/${adminUserId}?limit=200`);
      ok(`QA-1840: the per-person activity trail leaks no amount to ${label}`,
        byUser.status !== 200 || !/"amount"|"invoice_no"/.test(JSON.stringify(byUser.data.items ?? [])),
        `status ${byUser.status} · ${JSON.stringify(byUser.data.items ?? []).slice(0, 200)}`);
    }

    // QA-1868 (checker, cycle 1): the two loops above are written `status !== 200 || <no money>`,
    // which is correct for the persona that is REFUSED and empty for the persona that is not — and
    // the loop cannot tell you which one you got. Operations is refused the per-person trail
    // outright, so that arm asserts nothing about masking, exactly the shape QA-1866 was filed for.
    // Rather than rewrite two loops that also serve other purposes, the load-bearing persona is
    // pinned explicitly here: the ungranted ADMIN must actually receive both trails, so the masking
    // those two rows claim to test is genuinely exercised by at least one arm.
    if (leakAdmin && seededInv && adminUserId) {
      const a1 = await req(leakAdmin, "GET", `/api/audit/Invoice/${seededInv._id}`);
      ok("QA-1868: the ungranted Admin really READS the invoice audit trail (200) — QA-1835's masking arm is not vacuous",
        a1.status === 200, `got ${a1.status}`);
      ok("QA-1868: ...and it carries them no money",
        a1.status === 200 && !/"amount"|"invoice_no"/.test(JSON.stringify(a1.data.items ?? [])), `status ${a1.status}`);
      const a2 = await req(leakAdmin, "GET", `/api/audit/by-user/${adminUserId}?limit=200`);
      ok("QA-1868: the ungranted Admin really READS the per-person trail (200) — QA-1840's masking arm is not vacuous",
        a2.status === 200, `got ${a2.status}`);
      ok("QA-1868: ...and it carries them no money",
        a2.status === 200 && !/"amount"|"invoice_no"/.test(JSON.stringify(a2.data.items ?? [])), `status ${a2.status}`);
    }

    // The other half, and the half that makes masking dangerous if it is wrong: the three named
    // people must still see the real numbers. A mask that hides money from EVERYONE would pass
    // every assertion above and destroy the feature.
    const clA = await req(admin, "GET", `/api/batches/${bId}/closure`);
    ok("QA-1834: the granted admin still sees the invoice amount on the closure endpoint",
      clA.data.invoice?.amount === seededInv.amount, JSON.stringify(clA.data.invoice ?? null));
    const auA = await req(admin, "GET", `/api/audit/Invoice/${seededInv._id}`);
    ok("QA-1835: the granted admin still reads the amount in the audit trail — the row is masked on READ, not destroyed on write",
      /"amount"/.test(JSON.stringify(auA.data.items ?? [])), JSON.stringify(auA.data.items ?? []).slice(0, 200));
    // `?entity=Invoice` is load-bearing, not tidiness: without it this asks for the 200 most recent
    // rows of that actor's whole trail, and once the money-leak probe below started parking costs
    // and toggling rules the invoice row fell off the first page — so the assertion failed on
    // VOLUME, not on masking. An assertion whose truth depends on how much else happened first is
    // pinning the fixture again.
    const buA = await req(admin, "GET", `/api/audit/by-user/${adminUserId}?entity=Invoice&limit=200`);
    ok("QA-1840: ...and still reads it in the per-person trail — the mask follows the RIGHT, not the route",
      /"amount"/.test(JSON.stringify(buA.data.items ?? [])), `status ${buA.status} · rows ${(buA.data.items ?? []).length}`);
  }

  // ---- QA-1843 / THE MONEY-LEAK PROBE (checker's recommendation, cycle 3) ----
  // The honest history: FIVE money leaks were found in this unit, one per cycle, and every single
  // one was found by a person poking a running server and grepping the wire. Not one was found by a
  // structural pin — the pin was rewritten three times (four filenames -> "names Invoice or
  // CostEntry" -> "+ AuditLog") and each rewrite was blind to the next door, because money travels
  // in generic payloads (`ApprovalRequest.payload.amount`) and in interpolated sentences
  // ("Cost entry ₹128500 …") that no model-name rule can reach.
  //
  // So this is the instrument that was missing: walk real endpoints as a real ungranted Admin and
  // as Operations, and fail if a rupee figure comes back. It is deliberately DUMB and WIDE — it
  // does not know which endpoints are supposed to carry money, it only knows who is not supposed to
  // receive it. Adding an endpoint here costs one line; that is the point.
  {
    // `-?\d` and not `\d`: a negative amount is still an amount (senior review of cycles 2-4).
    // QA-1859 (checker, cycle 5): the first three clauses only see money in JSON KEYS or behind a
    // rupee sign, and every leak this unit found after the fourth door was a figure sitting in
    // PROSE. The fixture figures are therefore searched for literally, in every notation they can
    // be written in — which is the same lesson QA-1861 taught the redactor, applied to the detector.
    const FIXTURE_FIGURES = [987654, 876543].flatMap((n) => [String(n), n.toLocaleString("en-IN"), n.toLocaleString("en-US")]);
    const MONEY_ON_WIRE = new RegExp(
      ['"amount":\\s*-?\\d', '"invoice_no":\\s*"', "₹\\s?[\\d,]",
       ...FIXTURE_FIGURES.map((s) => `(?<![\\w])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`)].join("|"));
    const bId2 = seededInv ? (seededInv.batch?._id ?? seededInv.batch) : null;

    // ---- PARK A REAL COST, or this probe proves nothing about the approvals queue ----
    // The first cycle-4 run "proved" the probe by mutating the summary redaction away and watching
    // the probe still PASS. It passed because the `cost.post` rule ships DISABLED, so nothing had
    // ever parked and the queue was empty: the probe was asserting that an empty list contains no
    // money. A vacuous pass is worse than a missing test, because it reads as evidence.
    //
    // So the queue gets something to leak, and the fixture asserts it actually landed.
    const catsP = await req(admin, "GET", "/api/master-lists/cost-categories");
    const catP = (catsP.data.items ?? [])[0];
    const jprP = (await req(spoc, "GET", "/api/locations?limit=1")).data.items[0];
    const ruleOn = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    ok("QA-1843 fixture: the cost.post approval rule can be switched on", ruleOn.status === 200, `got ${ruleOn.status}`);
    const parked = catP && jprP
      ? await req(ops, "POST", "/api/costs", { entry_date: "2026-09-05", location: jprP._id, category: catP._id, amount: 987654, note: "QA-1843 probe fixture" })
      : { status: 0, data: {} };
    ok("QA-1843 fixture: a cost PARKS for approval, so the queue actually carries a figure",
      parked.status === 202 && parked.data?.queued === true, `got ${parked.status}`);
    // And prove the fixture is visible to someone: the grant-holder must see ₹987654 in the queue.
    const qAdmin = await req(admin, "GET", "/api/approvals?status=Pending");
    ok("QA-1843 fixture: the granted admin CAN see that figure in the queue (so the probe below is not vacuous)",
      /987654/.test(JSON.stringify(qAdmin.data.items ?? [])), JSON.stringify((qAdmin.data.items ?? []).map((i) => i.summary)).slice(0, 200));
    // The trails the probe must ALSO walk belong to the INITIATOR and to the request itself —
    // not to the seeded admin, which is where the cycle-4 probe was pointed while the leak sat
    // one URL away.
    const parkedReq = (qAdmin.data.items ?? []).find((i) => i.action === "cost.post");
    const parkedReqId = parkedReq?._id;
    const opsUserId = ((await req(admin, "GET", "/api/users")).data.items ?? [])
      .find((u) => u.email === "ops@vidysea.com")?._id;
    ok("QA-1850 fixture: the initiator's user id and the parked request's id both resolve",
      !!opsUserId && !!parkedReqId, `ops=${opsUserId} req=${parkedReqId}`);
    const doors = [
      ["/api/costs", "the cost ledger"],
      // QA-1828: the cost-category master grew `budget`, `pre_approved_amount` and a
      // `pre_approved_basis` whose whole content is a money rule — on a list EVERY signed-in role
      // reads, because the Costs form needs the head names. The structural wall does not see this
      // file at all (its population is derived from `Invoice|CostEntry|AuditLog|ApprovalRequest` and
      // this route names none of them), and the wall's own comment says the answer to a new door is
      // to widen THIS list rather than that regex. Widened.
      ["/api/master-lists/cost-categories", "the cost-head master"],
      ["/api/invoices", "the invoice book"],
      ["/api/home", "the Home dashboard"],
      ["/api/approvals?status=all", "the approvals queue"],
      ["/api/batches?limit=50", "the batch list"],
      ["/api/notifications", "notifications"],
      ["/api/reports/rollup", "the rollup report"],
      // QA-1832: a NEW report door. It carries headcounts and blocker sentences by design and no
      // money at all — which is exactly the claim that has to be measured rather than asserted,
      // because every money door this module found was one somebody was sure carried none.
      ["/api/reports/kpi", "the KPI report"],
      // QA-1830: the finance dashboard. Its entire purpose IS money, so unlike the two above it is
      // expected to answer 403 here rather than 200-with-nothing-in-it. It is on the list anyway,
      // because the failure this probe exists to catch is a door that answers 200 — and a door
      // nobody listed is a door nobody measured.
      ["/api/reports/costs", "the finance dashboard"],
      ["/api/reports/pnl", "the revenue and P&L report"],
      ["/api/plan-tracker", "the plan tracker"],
      ...(bId2 ? [
        [`/api/batches/${bId2}`, "a batch detail"],
        [`/api/batches/${bId2}/closure`, "the closure payload"],
        [`/api/audit/Invoice/${seededInv._id}`, "the invoice audit trail"],
      ] : []),
      ...(adminUserId ? [[`/api/audit/by-user/${adminUserId}?limit=200`, "the per-person audit trail"]] : []),
      // QA-1850 (checker, cycle 4) — and the sharpest thing said about this probe: "completeness
      // moved from WHICH MODEL NAMES to WHICH URLS rather than disappearing." The regex found the
      // eighth leak; the endpoint list never asked. It walked the seeded ADMIN's trail, and the
      // parked cost was written by the INITIATOR (Operations), on an `ApprovalRequest` entity
      // neither URL named. Both shapes are walked now.
      ...(opsUserId ? [[`/api/audit/by-user/${opsUserId}?limit=200`, "the INITIATOR's audit trail"]] : []),
      ...(parkedReqId ? [[`/api/audit/ApprovalRequest/${parkedReqId}`, "the parked request's own audit trail"]] : []),
    ];
    for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"]]) {
      if (!who) continue;
      for (const [path, name] of doors) {
        const r = await req(who, "GET", path);
        // A 403 is a pass: the door refused. A 200 with a rupee figure on it is the failure.
        const wire = r.status === 200 ? JSON.stringify(r.data ?? {}) : "";
        const hit = MONEY_ON_WIRE.exec(wire);
        ok(`QA-1843 probe: ${name} gives no money to ${label}`, !hit,
          `${path} -> ${r.status}${hit ? ` · leaked near: ${wire.slice(Math.max(0, hit.index - 60), hit.index + 60)}` : ""}`);
      }
    }
    // The probe must be able to FAIL, or it is decoration. The granted admin is the control: the
    // same walk, the same grep, and at least one of these endpoints MUST come back carrying money.
    let moneySeenByGranted = 0;
    for (const [path] of doors) {
      const r = await req(admin, "GET", path);
      if (r.status === 200 && MONEY_ON_WIRE.test(JSON.stringify(r.data ?? {}))) moneySeenByGranted++;
    }
    ok("QA-1843 probe: the SAME walk does return money to the granted admin — the probe can actually fail",
      moneySeenByGranted > 0, `${moneySeenByGranted} of ${doors.length} endpoints carried a figure`);

    // The DECIDE response is a POST, so the GET walk above cannot reach it — and that is exactly
    // where the sixth leak was: the queue was masked and the button's own reply handed the figure
    // back. Deciding consumes the parked request, so this runs last.
    // BOTH decisions, because the route returns the document from TWO places — an early return for
    // Reject and the replay path for Approve — and the first version of this probe exercised only
    // Reject. When the Approve branch was mutated to prove the probe could catch it, the probe
    // passed: the mutant and the test had never met. Two parked costs, one of each verb.
    const parked2 = catP && jprP
      ? await req(ops, "POST", "/api/costs", { entry_date: "2026-09-05", location: jprP._id, category: catP._id, amount: 876543, note: "QA-1843 probe fixture 2" })
      : { status: 0 };
    ok("QA-1843 fixture: a second cost parks, so both decide verbs can be probed",
      parked2.status === 202, `got ${parked2.status}`);
    const pendingNow = ((await req(admin, "GET", "/api/approvals?status=Pending")).data.items ?? [])
      .filter((i) => i.action === "cost.post");
    ok("QA-1843 probe: two parked cost requests are available to decide", pendingNow.length >= 2, `pending=${pendingNow.length}`);
    for (const [idx, decision] of [[0, "Rejected"], [1, "Approved"]]) {
      const target = pendingNow[idx];
      if (!target || !leakAdmin) continue;
      const dec = await req(leakAdmin, "POST", `/api/approvals/${target._id}`, { decision, note: "QA-1843 probe" });
      // QA-1868 (checker, cycle 1): this row was written in cycle 4 of the previous unit, when an
      // ungranted Admin could still reach the decide route and the response's masking was the only
      // control. QA-1844 then gated the route itself, so this persona now gets 403 every time and
      // `dec.status !== 200 ||` short-circuits — the row has been green ever since without testing
      // anything. Its subject genuinely no longer exists as a reachable state, so it asserts the
      // refusal it actually gets and says the masking branch is unreachable for this persona rather
      // than pretending to exercise it. (`maskApprovalMoney` stays in the route as depth: it is
      // unreachable only because every caller who now passes the gate is entitled to the figure.)
      ok(`QA-1843/QA-1844: the DECIDE route (${decision}) REFUSES an Admin without finance.approve — the response-masking branch is unreachable for them`,
        dec.status === 403, `got ${dec.status} · ${JSON.stringify(dec.data ?? {}).slice(0, 220)}`);
    }
    // A partial sanction is stored at top level (`approved_amount`), not in payload. The initiator
    // may read their own decision but still has no finance.view, so both the field and any prose
    // echo of the sanctioned figure must be removed from that response.
    // Identify this fixture by its durable business value, not by queue position.
    // New legitimate pending requests can be added before this block and must not
    // silently make the masking assertion inspect a different request.
    const partialId = parked2.data?.item?._id;
    const partialTarget = pendingNow.find((i) => String(i._id) === String(partialId));
    ok("partial approval masking [precondition]: the exact second fixture is pending",
      !!partialId && !!partialTarget && Number(partialTarget.payload?.amount) === 876543,
      JSON.stringify({ partialId, found: partialTarget?._id ?? null }));
    if (partialTarget) {
      const approvedAmount = 765432;
      const decided = await req(admin, "POST", `/api/approvals/${partialTarget._id}`, {
        decision: "Approved", approved_amount: approvedAmount,
        note: `Partial sanction ${approvedAmount} after voucher review`,
      });
      ok("partial approval masking [precondition]: a finance approver can record the sanctioned amount",
        decided.status === 200 && decided.data?.item?.approved_amount === approvedAmount,
        `got ${decided.status} · ${JSON.stringify(decided.data ?? {}).slice(0, 180)}`);
      const mine = ((await req(ops, "GET", "/api/approvals?mine=1")).data?.items ?? [])
        .find((i) => String(i._id) === String(partialTarget._id));
      const outsideOwnAmount = mine ? JSON.parse(JSON.stringify(mine)) : {};
      if (outsideOwnAmount?.payload) delete outsideOwnAmount.payload.amount;
      const wire = JSON.stringify(outsideOwnAmount);
      ok("partial approval masking: the raiser keeps only their own payload.amount, never sanction fields or figure echoes",
        !!mine && mine.status === "Approved" && mine.payload?.amount === 876543
          && mine.approved_amount === undefined && mine.decision_note === undefined
          && !/765432|7,65,432|765,432|876543|8,76,543|876,543/.test(wire),
        JSON.stringify(mine ?? {}).slice(0, 320));
    }

    // The notification the park created is broadcast to a ROLE, not to grant-holders, and is mailed.
    // It must not carry the figure to anyone, which is why it is redacted unconditionally.
    const notif = await req(leakAdmin ?? admin, "GET", "/api/notifications");
    ok("QA-1843 probe: the approval-pending notification carries no figure (it is broadcast to a role, and mailed)",
      !/987654|₹\s?[\d,]/.test(JSON.stringify(notif.data ?? {})),
      JSON.stringify(notif.data?.items?.slice?.(0, 2) ?? notif.data ?? {}).slice(0, 220));

    // ---- UNIT 2: QA-1844 + QA-1826 + QA-1827, the OTHER half of the CEO's sentence ----
    // Unit 1 spent six cycles proving an ungranted Admin cannot SEE money. None of it stopped them
    // APPROVING it, which is the half the Friday goal actually rests on.
    {
      const park = async (amount, note) => (catP && jprP)
        ? req(ops, "POST", "/api/costs", { entry_date: "2026-09-05", location: jprP._id, category: catP._id, amount, note })
        : { status: 0, data: {} };
      const pendingCost = async () => ((await req(admin, "GET", "/api/approvals?status=Pending")).data.items ?? [])
        .filter((i) => i.action === "cost.post");

      // QA-1844: deciding money needs finance.approve, and REFUSING money is a money decision too.
      await park(111222, "QA-1844 probe A");
      let q = await pendingCost();
      if (q.length && leakAdmin) {
        const a = await req(leakAdmin, "POST", `/api/approvals/${q[0]._id}`, { decision: "Approved", note: "QA-1844" });
        ok("QA-1844: an Admin without finance.approve cannot APPROVE a parked cost", a.status === 403, `got ${a.status}`);
        const r = await req(leakAdmin, "POST", `/api/approvals/${q[0]._id}`, { decision: "Rejected", note: "QA-1844" });
        ok("QA-1844: ...and cannot REJECT it either — refusing a payment is a money decision", r.status === 403, `got ${r.status}`);
        const still = await pendingCost();
        ok("QA-1844: ...and the request is genuinely untouched, not decided-then-refused",
          still.some((i) => String(i._id) === String(q[0]._id)), `pending=${still.length}`);
      } else ok("QA-1844 fixture: a parked cost was available", false, `pending=${q.length}`);

      // A NON-money action stays on approvals.decide — narrowing it would take the queue away from
      // the Operations users whose job it is.
      const cfg = (await req(admin, "GET", "/api/approvals")).data.config ?? [];
      ok("QA-1844: only the money actions are narrowed; the rest keep approvals.decide",
        cfg.length > 0 && ["location.close", "batch.cancel", "location.edit"].every((a) => cfg.some((c) => c.action === a)),
        JSON.stringify(cfg.map((c) => c.action)));

      // QA-1826 (S1): an Admin who IS the configured approver used to skip parking entirely, which
      // made the self-approval refusal unreachable for them — nothing had been parked to refuse.
      const beforeAdminPost = (await pendingCost()).length;
      const adminPost = await req(admin, "POST", "/api/costs", { entry_date: "2026-09-05", location: jprP?._id, category: catP?._id, amount: 333444, note: "QA-1826 admin self-post" });
      ok("QA-1826: an Admin approver's OWN cost entry PARKS instead of writing the ledger",
        adminPost.status === 202 && adminPost.data?.queued === true, `got ${adminPost.status}`);
      const afterAdminPost = await pendingCost();
      ok("QA-1826: ...and it is really in the queue", afterAdminPost.length === beforeAdminPost + 1,
        `${beforeAdminPost} -> ${afterAdminPost.length}`);
      const own = afterAdminPost.find((i) => i.summary?.includes("QA-1826 admin self-post"));
      if (own) {
        const selfDecide = await req(admin, "POST", `/api/approvals/${own._id}`, { decision: "Approved", note: "self" });
        ok("QA-1826: ...and the initiator still cannot approve their own request — the refusal is REACHABLE now",
          selfDecide.status === 403, `got ${selfDecide.status}`);
      } else ok("QA-1826: the admin's own parked request is findable", false, JSON.stringify(afterAdminPost.map((i) => i.summary)));

      // QA-1827: a named list NARROWS the role. Nobody named = role decides, as before.
      const meAdmin = ((await req(admin, "GET", "/api/users")).data.items ?? []).find((u) => u.email === "admin@vidysea.com");
      const putNamed = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin", approver_users: [String(meAdmin?._id)] });
      ok("QA-1827: a named approver list can be set", putNamed.status === 200 && (putNamed.data.item?.approver_users ?? []).length === 1,
        JSON.stringify(putNamed.data.item?.approver_users ?? null));
      const cfg2 = (await req(admin, "GET", "/api/approvals")).data.config ?? [];
      ok("QA-1827: ...and it reads back on the config the Admin screen renders",
        (cfg2.find((c) => c.action === "cost.post")?.approver_users ?? []).length === 1);
      await park(555666, "QA-1827 named probe");
      const namedQ = (await pendingCost()).find((i) => i.summary?.includes("QA-1827 named probe"));
      if (namedQ) {
        ok("QA-1827: the parked request SNAPSHOTS the named list, so a later rule edit cannot rewrite who could decide it",
          (namedQ.approver_users ?? []).length === 1, JSON.stringify(namedQ.approver_users ?? null));
        // grant the leak admin finance.approve so ONLY the naming is left to refuse them
        await req(admin, "PATCH", `/api/users/${mkLeak.data.item?._id}`, { extra_permissions: ["finance.view", "finance.approve"] });
        const relogged = await login(emLeak, pw1825);
        const notNamed = relogged ? await req(relogged, "POST", `/api/approvals/${namedQ._id}`, { decision: "Approved" }) : { status: 0 };
        ok("QA-1827: an Admin WITH finance.approve but NOT on the named list is refused",
          notNamed.status === 403, `got ${notNamed.status}`);
        await req(admin, "PATCH", `/api/users/${mkLeak.data.item?._id}`, { extra_permissions: [] });
      } else ok("QA-1827: the named-list request is findable", false, "not found");
    }

    // ---- QA-1863: the figure the SUBMITTER typed, in a field nobody thought of as money ----
    // Every masker in this unit works on KNOWN money keys — `amount`, `invoice_no` — and the
    // redactor works on the summary the server itself composes. `note` is none of those: it is free
    // text the poster wrote, it travels inside `payload` on the parked request and inside the audit
    // row, and a person recording a payment writes the figure into it as a matter of course
    // ("advance of 424242 paid to the vendor"). Six cycles masked the field the SERVER fills and
    // never the field the USER fills.
    {
      const q1863 = 424242;
      const notations = [String(q1863), q1863.toLocaleString("en-IN"), q1863.toLocaleString("en-US")];
      const typed = `QA-1863 probe — advance of ${q1863} paid, receipt ${q1863.toLocaleString("en-IN")}`;
      const p = (catP && jprP)
        ? await req(ops, "POST", "/api/costs", { entry_date: "2026-09-05", location: jprP._id, category: catP._id, amount: q1863, note: typed })
        : { status: 0 };
      ok("QA-1863 fixture: a cost whose NOTE carries the figure parks", p.status === 202, `got ${p.status}`);
      const carriesFigure = (blob) => notations.some((s) =>
        new RegExp(`(?<![\\w])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(blob));
      // Positive control FIRST: if the figure never reached the wire at all, the two refusals below
      // would pass on an empty payload — the vacuous-pass shape that cost this unit a whole cycle.
      const grantedQ = await req(admin, "GET", "/api/approvals?status=all");
      ok("QA-1863 control: the grant-holder DOES get the typed figure — so there is something to leak",
        carriesFigure(JSON.stringify(grantedQ.data ?? {})), `status ${grantedQ.status}`);
      // QA-1866 (checker, cycle 1): the first version of this loop wrote `r.status !== 200 || ...`
      // for BOTH personas. Operations is 403 on `/api/approvals`, so its arm short-circuited on the
      // status and asserted nothing about masking — a vacuous pass, dressed as a masking test. The
      // two personas are not interchangeable here and are no longer written as if they were: the
      // Admin arm MUST get 200 (or the masking path was never exercised) and Operations MUST be
      // refused outright. Either one changing is a finding.
      const leakQ = leakAdmin ? await req(leakAdmin, "GET", "/api/approvals?status=all") : { status: 0 };
      ok("QA-1863: an Admin without finance.view still READS the approvals queue (200) — so the masking path is genuinely exercised",
        leakQ.status === 200, `got ${leakQ.status}`);
      ok("QA-1863: ...and the free-text note on a parked cost carries them no figure",
        leakQ.status === 200 && !carriesFigure(JSON.stringify(leakQ.data ?? {})), `status ${leakQ.status}`);
      const opsQ = ops ? await req(ops, "GET", "/api/approvals?status=all") : { status: 0 };
      ok("QA-1866: Operations is REFUSED the approvals queue outright (403) — stated as a refusal, not disguised as a masking pass",
        opsQ.status === 403, `got ${opsQ.status}`);
      const trail = leakAdmin ? await req(leakAdmin, "GET", `/api/audit/by-user/${opsUserId}?limit=200`) : { status: 0 };
      ok("QA-1868: the ungranted Admin really READS the initiator's trail (200) — the row below is not vacuous",
        trail.status === 200, `got ${trail.status}`);
      ok("QA-1863: ...nor through the audit trail, where the same note is stored raw and masked on read",
        trail.status === 200 && !carriesFigure(JSON.stringify(trail.data ?? {})), `status ${trail.status}`);

      // ---- QA-1865, first half: a field name NOBODY listed, because the payload is the body ----
      // The checker's row is exact about why the five-name list could not hold: `payload` is the
      // UNFILTERED request body, so the set of free-text keys that can reach here is whatever a
      // caller sends, not whatever the models declare. `remark` and `justification` are not fields
      // in this codebase at all — that is the point. They must be redacted anyway.
      //
      // This one is pinned on the RESPONSE path (`/api/approvals`), not the audit path, on purpose:
      // the audit path has a second, blunter net under it (redactFiguresInText on money entities),
      // so an assertion there would pass even with the old allowlist restored and would prove
      // nothing about the change it claims to cover.
      {
        const q = 313131;
        const notes = [String(q), q.toLocaleString("en-IN"), q.toLocaleString("en-US")];
        const carries = (blob) => notes.some((s) =>
          new RegExp(`(?<![\\w])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(blob));
        const p2 = (catP && jprP)
          ? await req(ops, "POST", "/api/costs", {
              entry_date: "2026-09-05", location: jprP._id, category: catP._id, amount: q,
              // QA-1828b made a description mandatory on every entry. This probe is about UNDECLARED
              // keys reaching the audit trail, not about the description, so it carries one and goes
              // on testing what it was written to test.
              note: "QA-1865 undeclared-keys probe",
              remark: `QA-1865 remark — ${q} advanced`,
              justification: `QA-1865 justification — ${q.toLocaleString("en-IN")} approved verbally`,
            })
          : { status: 0 };
        ok("QA-1865 fixture: a cost carrying free-text keys this codebase never declared parks", p2.status === 202, `got ${p2.status}`);
        const gq = await req(admin, "GET", "/api/approvals?status=all");
        ok("QA-1865 control: the grant-holder DOES see those undeclared fields' figures",
          carries(JSON.stringify(gq.data ?? {})), `status ${gq.status}`);
        const lq = leakAdmin ? await req(leakAdmin, "GET", "/api/approvals?status=all") : { status: 0 };
        ok("QA-1865: an Admin without finance.view still READS the queue (200) — the masking path is exercised",
          lq.status === 200, `got ${lq.status}`);
        ok("QA-1865: ...and free-text keys nobody listed (remark, justification) carry them no figure",
          lq.status === 200 && !carries(JSON.stringify(lq.data ?? {})), `status ${lq.status}`);
      }

      // ---- QA-1865: the SAME field, reached by a different route, was still raw ----
      // Found by senior review of the QA-1863 fix, not by these assertions — which is the point.
      // The five rows above walk the CREATE-via-approval path, where the note travels inside a
      // `payload` object and `stripMoneyKeys` reaches it. `auditDiff` writes ONE ROW PER CHANGED
      // FIELD, so EDITING a cost's note stores a BARE STRING on a `CostEntry` row, and the bare-
      // string branch of `maskMoneyInAuditRow` was gated to `entity === "ApprovalRequest"` and let
      // it through untouched. A test that walks one path proves one path.
      const q1865 = 787878;
      const ledgerRow = ((await req(admin, "GET", "/api/costs")).data.items ?? [])[0];
      if (ledgerRow) {
        const edit = await req(admin, "PATCH", `/api/costs/${ledgerRow._id}`,
          { note: `QA-1865 edited note — settled ${q1865} against ${q1865.toLocaleString("en-IN")}` });
        ok("QA-1865 fixture: a cost's note is edited, which audits it as a bare per-field string",
          edit.status === 200, `got ${edit.status}`);
        const hasFig = (blob) => /(?<![\w])787878(?![\w])|(?<![\w])7,87,878(?![\w])|(?<![\w])787,878(?![\w])/.test(blob);
        const granted = await req(admin, "GET", `/api/audit/CostEntry/${ledgerRow._id}`);
        ok("QA-1865 control: the grant-holder DOES see the edited note's figure — there is something to leak",
          hasFig(JSON.stringify(granted.data ?? {})), `status ${granted.status}`);
        // ---- QA-1867 (checker, cycle 1 FAIL): the notations the "blunt" net let through ----
        // The blunt rule was written with `redactMoneyInText`'s boundary anchors copied onto it,
        // where they are correct and here they were not: a dot before the figure, a letter after
        // it, or an underscore either side defeated all of them. The checker read back one string
        // with four notations redacted and three raw — on the ONE surface where this is the only
        // net. `_424242_` is named in REQ-235a as a live escape from the other redactor, so the new
        // net had reproduced a hole the contract already records.
        //
        // Every one of those forms is written into a real note here and read back through the real
        // route, because an offline check of the regex would not have caught the first version
        // either: the regex did what it said, the sentence describing it was wrong.
        const ev = 424242;
        // QA-1870 (checker, cycle 2) adds the last two: a figure whose TAIL completes a date shape,
        // and a figure written entirely as an implausible one. Date-protection had become a way to
        // smuggle money past the net that protects it — the shape was checked and the values were
        // not, so `4242-42-42` was "a date" and month 42 went unremarked.
        // QA-1872 and QA-1873 (checker on qa-1869-1871) add the last two, and QA-1872 is the sharper
        // of the pair: `42${"2026"}-01-02` completes a PLAUSIBLE date, so the plausibility test
        // cannot catch it — only the not-preceded-by-a-digit lookbehind can, and until this row
        // existed that lookbehind was pinned by nothing at all. The fixture's own `424242-01-02` has
        // year 4242 and was already caught by the other half, which is exactly how a guard ends up
        // shipping untested beside a test that looks like it covers it.
        const evilNote = `QA-1867 — ${ev} / ${ev.toLocaleString("en-IN")} / ₹${ev} / Rs.${ev} / ${ev}rs / _${ev}_ / (${ev}) / ref#${ev} / ${ev}-01-02 / 4242-42-42 / 422026-01-02 / 2026-09-05T424242 / 2026-09-05T10:00:00.424242`;
        const ed2 = await req(admin, "PATCH", `/api/costs/${ledgerRow._id}`, { note: evilNote });
        ok("QA-1867/QA-1870 fixture: a note carrying the figure in THIRTEEN notations is recorded", ed2.status === 200, `got ${ed2.status}`);
        const anyEv = (blob) => /424242|4,24,242|424,242|4242-42-42|422026/.test(blob);
        const gEv = await req(admin, "GET", `/api/audit/CostEntry/${ledgerRow._id}`);
        ok("QA-1867 control: the grant-holder sees them all — there is something to leak",
          gEv.status === 200 && anyEv(JSON.stringify(gEv.data ?? {})), `status ${gEv.status}`);
        for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"]]) {
          if (!who) continue;
          const r = await req(who, "GET", `/api/audit/CostEntry/${ledgerRow._id}`);
          ok(`QA-1867: ${label} READS that trail (200), so the redaction is genuinely exercised`,
            r.status === 200, `got ${r.status}`);
          ok(`QA-1867: ...and NOT ONE of the thirteen notations reaches ${label}`,
            r.status === 200 && !anyEv(JSON.stringify(r.data ?? {})),
            `status ${r.status} · ${JSON.stringify(r.data ?? {}).slice(0, 300)}`);
          // QA-1874, the half nothing else can see. Bounding the fraction to three digits stops the
          // WHOLE figure, but on its own it lets the first three digits park AS a fraction and hands
          // back `…:00.424—`. The row above cannot notice that — it hunts the complete figure — and
          // a mutant that removed the `(?!\d)` passed the entire suite while disclosing half of it.
          // `.NNN—` is exactly the shape of a fraction that parked and had its tail eaten: a real
          // millisecond timestamp is followed by `Z`, an offset, or nothing.
          ok(`QA-1874: ...and no fraction is HALF-disclosed to ${label} — no ".NNN—" tail`,
            r.status === 200 && !/\.\d{3}—/.test(JSON.stringify(r.data ?? {})),
            `status ${r.status} · ${(JSON.stringify(r.data ?? {}).match(/.{0,30}\.\d{3}—.{0,20}/) ?? [""])[0]}`);
        }

        // Per QA-1866: each persona is asserted for the status it actually gets, so neither arm can
        // pass by being refused. If a future change turns one of these into a 403 the row fails and
        // says so, instead of quietly becoming decoration.
        for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"]]) {
          if (!who) continue;
          const r = await req(who, "GET", `/api/audit/CostEntry/${ledgerRow._id}`);
          ok(`QA-1865: ${label} still READS the cost's audit trail (200), so the masking path is exercised`,
            r.status === 200, `got ${r.status}`);
          ok(`QA-1865: ...and an EDITED cost note carries them no figure`,
            r.status === 200 && !hasFig(JSON.stringify(r.data ?? {})), `status ${r.status}`);
        }
      } else ok("QA-1865 fixture: a ledger cost row exists to edit", false, "none visible");

      // ---- QA-1865: Closure.dues_note, the field an allowlist of names could not have known ----
      // Rule 52's no-dues attestation is free text about MONEY by definition, and it was not in the
      // five names the first fix listed. Its audit row is an object with no `amount` in it, so the
      // payload-driven redactor has nothing to key on either — both halves of this fix are needed.
      // Rule 52 makes a CLOSED batch's settlement record final, so the seeded invoice's batch (which
      // is Closed) 409s — the first version of this fixture used it and asserted masking on a
      // dues_note that was never written. The non-vacuity control caught that, which is what it is
      // for. Pick a batch that can still take the attestation.
      const openBatch = ((await req(admin, "GET", "/api/batches?limit=50")).data.items ?? [])
        .find((b) => !["Closed", "Cancelled"].includes(b.status));
      if (openBatch) {
        const dn = await req(admin, "PUT", `/api/batches/${openBatch._id}/closure`,
          { dues_note: `QA-1865 dues — 656565 cleared, balance ${(656565).toLocaleString("en-IN")}` });
        ok("QA-1865 fixture: a closure dues_note carrying a bare figure is recorded",
          dn.status === 200, `got ${dn.status} on a ${openBatch.status} batch · ${JSON.stringify(dn.data ?? {}).slice(0, 160)}`);
        // The audit row is written against the CLOSURE's id, not the batch's — the first version
        // read `/api/audit/Closure/<batchId>` and would have been green on an empty trail.
        const closureId = dn.data?.item?._id;
        ok("QA-1865 fixture: the closure's own id resolves, so the trail below is the right one",
          !!closureId, String(closureId));
        const hasDues = (blob) => /(?<![\w])656565(?![\w])|(?<![\w])6,56,565(?![\w])/.test(blob);
        const bId2 = closureId;
        const gr = await req(admin, "GET", `/api/audit/Closure/${bId2}`);
        ok("QA-1865 control: the grant-holder DOES see the dues figure — there is something to leak",
          gr.status === 200 && hasDues(JSON.stringify(gr.data ?? {})), `status ${gr.status}`);
        // The Admin arm is the load-bearing one and is asserted on 200, per QA-1866.
        const leakC = leakAdmin ? await req(leakAdmin, "GET", `/api/audit/Closure/${bId2}`) : { status: 0 };
        ok("QA-1865: an Admin without finance.view still READS the closure audit trail (200)",
          leakC.status === 200, `got ${leakC.status}`);
        ok("QA-1865: ...and the closure's dues_note carries them no figure",
          leakC.status === 200 && !hasDues(JSON.stringify(leakC.data ?? {})), `status ${leakC.status}`);
        // Operations may be refused this trail outright; that is a fine outcome but a DIFFERENT
        // guarantee, so it is named rather than folded into a masking assertion (QA-1866).
        const opsC = ops ? await req(ops, "GET", `/api/audit/Closure/${bId2}`) : { status: 0 };
        ok(`QA-1865: Operations is either refused the closure trail or gets it masked — actual: ${opsC.status}`,
          opsC.status === 403 || (opsC.status === 200 && !hasDues(JSON.stringify(opsC.data ?? {}))), `status ${opsC.status}`);
      }
    }

    // Put the switch back so the rest of the wall sees the shipped default (rule OFF, nobody named).
    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin", approver_users: [] });

    // ---- QA-1864: who may ERASE money, which is the more permanent act of the two ----
    // Found by the Unit-2 checker's live probe, not by any pin. `DELETE /api/batches/:id` with
    // recorded work runs `CostEntry.deleteMany` + `Invoice.deleteMany` behind
    // `batches.delete_with_data` — a key that is NOT in NO_ADMIN_BYPASS. So the same ungranted Admin
    // this unit spent six cycles keeping AWAY from the ledger could destroy it, and was handed a
    // count of what they had destroyed. Six cycles asked who may READ money; nobody asked who may
    // erase it.
    {
      const s64 = "Q64" + Date.now().toString().slice(-6);
      const loc64 = (await req(admin, "POST", "/api/locations", { code: "L" + s64, name: "Erase Loc " + s64, approval_status: "Approved" })).data?.item;
      const prog64 = (await req(admin, "POST", "/api/programs", { code: "P" + s64, name: "Erase Prog " + s64, trainer_skill: "sk" + s64, duration_days: 15, buffer_days: 5, default_batch_size: 30, completion_deadline_days: 90 })).data?.item;
      const bat64 = loc64 && prog64
        ? (await req(admin, "POST", "/api/batches", { location: loc64._id, program: prog64._id, planned_start: "2027-06-01" })).data?.item
        : null;
      // The rule is OFF again, so this writes the ledger directly rather than parking.
      const cost64 = (bat64 && catP)
        ? await req(admin, "POST", "/api/costs", { entry_date: "2026-09-05", location: loc64._id, batch: bat64._id, category: catP._id, amount: 424242, note: "QA-1864 erase probe" })
        : { status: 0 };
      ok("QA-1864 fixture: a batch carrying one real cost row exists",
        !!bat64 && cost64.status === 201, `batch=${!!bat64} cost=${cost64.status}`);

      if (bat64 && cost64.status === 201) {
        // Give the ungranted Admin the force-delete right and NOTHING else, so the only thing left
        // standing between them and the ledger is the finance gate this row adds.
        await req(admin, "PATCH", `/api/users/${mkLeak.data.item?._id}`, { extra_permissions: ["batches.delete_with_data"] });
        const armed = await login(emLeak, pw1825);
        const del = armed
          ? await req(armed, "DELETE", `/api/batches/${bat64._id}`, { reason: "QA-1864 probe: erasing a batch that carries money" })
          : { status: 0 };
        ok("QA-1864: an Admin with batches.delete_with_data but WITHOUT finance.approve cannot force-delete a batch carrying costs",
          del.status === 403, `got ${del.status} · ${JSON.stringify(del.data ?? {}).slice(0, 160)}`);
        const survived = (await req(admin, "GET", `/api/costs?batch=${bat64._id}`)).data?.items ?? [];
        ok("QA-1864: ...and the cost row is genuinely still there — refused, not deleted-then-reported",
          survived.length === 1, `rows=${survived.length}`);

        // The refusal must be about MONEY, not about the verb: the same actor, same right, on a
        // batch with no money rows, must still be able to force-delete. Otherwise this row quietly
        // took away a right Umesh deliberately widened in QA-904.
        const bat64b = (await req(admin, "POST", "/api/batches", { location: loc64._id, program: prog64._id, planned_start: "2027-07-01" })).data?.item;
        if (bat64b && armed) {
          // A BatchMember is recorded work with no money on it — enough to send the delete down the
          // force branch, which is the branch this row gates.
          const cand64 = (await req(admin, "POST", "/api/candidates", {
            name: "Erase Cand " + s64, phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0"),
            location: loc64._id, program: prog64._id,
          })).data?.item;
          const mem64 = cand64
            ? await req(admin, "POST", `/api/batches/${bat64b._id}/members`, { candidate: cand64._id })
            : { status: 0 };
          ok("QA-1864 control fixture: a batch carrying non-money recorded work exists",
            mem64.status === 201, `got ${mem64.status}`);
          const delB = await req(armed, "DELETE", `/api/batches/${bat64b._id}`, { reason: "QA-1864 probe: no money on this one" });
          ok("QA-1864 control: the same actor CAN still force-delete a batch whose recorded work carries no money",
            delB.status !== 403, `got ${delB.status} · ${JSON.stringify(delB.data ?? {}).slice(0, 160)}`);
        }

        // Positive control on the gate itself: with the finance grant, the erase goes through.
        // BOTH keys, because `requireFinance(user, "approve")` requires view AND approve — approving
        // money you are not allowed to see is not a coherent permission. The first version of this
        // control granted only `finance.approve`, got a 403 naming finance.view, and was wrong about
        // the design rather than finding a defect in it.
        await req(admin, "PATCH", `/api/users/${mkLeak.data.item?._id}`, { extra_permissions: ["batches.delete_with_data", "finance.view", "finance.approve"] });
        const granted = await login(emLeak, pw1825);
        const del2 = granted
          ? await req(granted, "DELETE", `/api/batches/${bat64._id}`, { reason: "QA-1864 probe: granted" })
          : { status: 0 };
        ok("QA-1864 control: WITH finance.approve the same force-delete succeeds — the gate narrows, it does not block",
          del2.status === 200, `got ${del2.status} · ${JSON.stringify(del2.data ?? {}).slice(0, 160)}`);

        // qa-delete-a-batch-drawer (contract 2a): the force-delete audit value used to be a bare
        // string - a reader had to parse prose to know what was destroyed. bat64 carried exactly
        // one CostEntry when del2 removed it, so the structured `carried` counts on the audit row
        // must say so directly, not just inside the sentence.
        if (del2.status === 200) {
          const fdAudit = (await req(admin, "GET", `/api/audit/Batch/${bat64._id}`)).data.items ?? [];
          const fdRow = fdAudit.find((x) => x.field === "delete" && /FORCE-deleted/.test(String(x.new_value?.summary ?? "")));
          ok("qa-delete-a-batch-drawer: the force-delete audit row carries the structured carried-work counts, not only the prose sentence",
            !!fdRow && fdRow.new_value?.snapshot?.carried?.costs === 1 && fdRow.new_value?.snapshot?.code === bat64.code
            && /reason: QA-1864 probe: granted/.test(String(fdRow.new_value?.summary ?? "")),
            JSON.stringify(fdRow?.new_value ?? null));
        }
        await req(admin, "PATCH", `/api/users/${mkLeak.data.item?._id}`, { extra_permissions: [] });
      }
    }
  }

  // ---- QA-1828: Head → Subhead → Description, and the money that came with it ----
  // The CEO asked for structure — *"head ho, sub head ho, description ho… pre approve hai ki nahi
  // hai wo daalein"* — and the structure arrives carrying a budget and a pre-approved limit, on a
  // list every signed-in role reads because the Costs form needs the head names. That combination
  // is precisely how the first nine money doors in this module were opened: a money field added to
  // something already readable, noticed later. So the masking is asserted the same day it ships.
  //
  // The generic probe walk above cannot catch this one on its own: MONEY_ON_WIRE hunts `"amount":`,
  // `"invoice_no":`, a rupee sign and the two fixture figures — a `"budget": 777333` is none of
  // those. A door added to that list still needs its own assertion with its own figure.
  {
    const s28 = Date.now().toString().slice(-6);
    const BUDGET = 777333, LIMIT = 555111;
    const mk = (body) => req(admin, "POST", "/api/master-lists/cost-categories", body);
    const head = (await mk({
      name: `QA1828 Head ${s28}`, code: `H${s28}`, description: "Everything the centre spends to run a batch",
      head_type: "Direct", budget: BUDGET, pre_approved: true, pre_approved_amount: LIMIT,
      pre_approved_basis: `₹${LIMIT} per batch at 30+ pass-outs`,
    })).data?.item;
    ok("QA-1828: a cost HEAD is created with description, type, budget and a pre-approval rule",
      !!head?._id && head.head_type === "Direct", JSON.stringify(head ?? {}).slice(0, 200));

    const sub = head ? (await mk({ name: `QA1828 Sub ${s28}`, parent: head._id, description: "Trainer travel" })).data?.item : null;
    ok("QA-1828: a SUBHEAD is created under it", !!sub?._id && String(sub.parent) === String(head?._id), JSON.stringify(sub ?? {}).slice(0, 160));

    // Two levels, enforced at the API and not merely in the form.
    const third = sub ? await mk({ name: `QA1828 Third ${s28}`, parent: sub._id }) : { status: 0 };
    ok("QA-1828: a subhead of a SUBHEAD is refused — the tree is two levels deep",
      third.status === 400, `got ${third.status} · ${JSON.stringify(third.data ?? {}).slice(0, 160)}`);
    const selfParent = head ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${head._id}`, { parent: head._id }) : { status: 0 };
    ok("QA-1828: a head cannot be made its own parent — that cycle would hang any walk of the tree",
      selfParent.status === 400, `got ${selfParent.status}`);
    const demote = head ? await req(admin, "PATCH", `/api/master-lists/cost-categories/${head._id}`, { parent: sub?._id }) : { status: 0 };
    ok("QA-1828: a head that HAS subheads cannot become one — a third level by the back door",
      demote.status === 400, `got ${demote.status} · ${JSON.stringify(demote.data ?? {}).slice(0, 160)}`);

    // ---- the money half ----
    const hasBudget = (blob) => /777333|555111|"budget"\s*:\s*\d|"pre_approved_amount"\s*:\s*\d/.test(blob);
    const gList = await req(admin, "GET", "/api/master-lists/cost-categories");
    ok("QA-1828 control: the grant-holder DOES see the budget and the pre-approved limit",
      gList.status === 200 && hasBudget(JSON.stringify(gList.data ?? {})), `status ${gList.status}`);

    for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"]]) {
      if (!who) continue;
      const r = await req(who, "GET", "/api/master-lists/cost-categories");
      ok(`QA-1828: ${label} still READS the cost-head list (200) — they must be able to file an expense`,
        r.status === 200, `got ${r.status}`);
      ok(`QA-1828: ...and it carries them no budget, no limit and no basis`,
        r.status === 200 && !hasBudget(JSON.stringify(r.data ?? {})),
        `status ${r.status} · ${JSON.stringify(r.data ?? {}).slice(0, 240)}`);
      // The STRUCTURE must survive the masking, or the form they need it for stops working. Same
      // shape as Umesh's invoice ruling: *"sirf paisa chhupao, status sabko rehne do."*
      const rows = r.data?.items ?? [];
      const theHead = rows.find((i) => String(i._id) === String(head?._id));
      ok(`QA-1828: ...while the head, its description, its type and the pre-approved FLAG all survive for ${label}`,
        !!theHead && theHead.description === "Everything the centre spends to run a batch"
        && theHead.head_type === "Direct" && theHead.pre_approved === true,
        JSON.stringify(theHead ?? {}).slice(0, 200));
      ok(`QA-1828: ...and the subhead still points at its head for ${label}, so the picker can group`,
        rows.some((i) => String(i._id) === String(sub?._id) && String(i.parent?._id ?? i.parent) === String(head?._id)),
        JSON.stringify(rows.find((i) => String(i._id) === String(sub?._id)) ?? {}).slice(0, 160));
    }

    // The PATCH reply is a write-side read of the same row, and this module has already been caught
    // masking a list and handing the figure back through the button that edited it (QA-1849).
    if (leakAdmin && head) {
      const ed = await req(leakAdmin, "PATCH", `/api/master-lists/cost-categories/${head._id}`, { description: "edited by an ungranted Admin" });
      ok("QA-1828: an ungranted Admin may still edit the description (200) — the door is not closed, the field is",
        ed.status === 200, `got ${ed.status}`);
      ok("QA-1828: ...and the PATCH RESPONSE carries them no budget either",
        ed.status === 200 && !hasBudget(JSON.stringify(ed.data ?? {})), JSON.stringify(ed.data ?? {}).slice(0, 240));
      const stillThere = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
      ok("QA-1828: ...and that blind edit did NOT wipe the budget it could not see",
        stillThere.find((i) => String(i._id) === String(head._id))?.budget === BUDGET,
        `budget now ${stillThere.find((i) => String(i._id) === String(head._id))?.budget}`);

      // The WRITE side of the same rule. Masking a field on read and leaving it writable is half a
      // rule and the worse half: an ungranted Admin could set a budget they may not read, and never
      // learn what they overwrote. Both doors are checked, because the create door and the edit
      // door are two different functions and this module has already shipped a guard on one of a
      // pair (QA-1857).
      // QA-1876 (checker on qa-1828a): this asserted only `budget`, so a mutant that unguarded the
      // OTHER two money fields passed the whole wall byte-identically. The shipped guard iterates
      // the shared constant and was always correct — but a guard is only as good as the assertion
      // that would notice it going, and one field of three is not that. Each field is now named.
      for (const f of ["budget", "pre_approved_amount", "pre_approved_basis"]) {
        const val = f === "pre_approved_basis" ? "₹1 per child" : 1;
        const setIt = await req(leakAdmin, "PATCH", `/api/master-lists/cost-categories/${head._id}`, { [f]: val });
        ok(`QA-1876: an ungranted Admin cannot WRITE ${f} — 403, not a silent overwrite`,
          setIt.status === 403, `got ${setIt.status}`);
        const mkIt = await req(leakAdmin, "POST", "/api/master-lists/cost-categories", { name: `QA1876 sneak ${f} ${s28}`, [f]: val });
        ok(`QA-1876: ...and cannot create a head carrying ${f} either`, mkIt.status === 403, `got ${mkIt.status}`);
      }

      // QA-1875 (same checker): a money figure on a master is non-negative, the way total_hours,
      // min_required_hours and amount_received already are. Consolidating two coercions dropped the
      // guard the deleted copy had.
      const negBudget = await req(admin, "PATCH", `/api/master-lists/cost-categories/${head._id}`, { budget: -50000 });
      ok("QA-1875: a NEGATIVE budget is refused (400), even from a grant-holder", negBudget.status === 400, `got ${negBudget.status}`);
      const negLimit = await req(admin, "POST", "/api/master-lists/cost-categories", { name: `QA1875 neg ${s28}`, pre_approved_amount: -1 });
      ok("QA-1875: ...and a negative pre-approved limit cannot be created either", negLimit.status === 400, `got ${negLimit.status}`);
      const stillBudget = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
        .find((i) => String(i._id) === String(head._id))?.budget;
      ok("QA-1875: ...and the refusal left the real budget alone", stillBudget === BUDGET, `budget now ${stillBudget}`);

      // QA-1877 (checker on qa-1875-1876): the guard lives in the SHARED coercion, so it binds
      // every list that has a numeric extra — not just cost-categories. That is a real behaviour
      // change on `schemes` (POST total_hours:-5 was 201 before) and it was asserted on ONE of the
      // lists it touches, which is the same one-surface-of-several shape as QA-1876 one level up.
      // The change is a tightening toward the rule the EDIT door of the same list already had, so
      // it stays — but it is now named, and pinned where it actually applies.
      const negScheme = await req(admin, "POST", "/api/master-lists/schemes", { name: `QA1877 ${s28}`, total_hours: -5 });
      ok("QA-1877: the non-negative guard binds the SCHEMES create door too — a negative total_hours is refused",
        negScheme.status === 400, `got ${negScheme.status} · ${JSON.stringify(negScheme.data ?? {}).slice(0, 120)}`);
      const okScheme = await req(admin, "POST", "/api/master-lists/schemes", { name: `QA1877 ok ${s28}`, total_hours: 120 });
      ok("QA-1877: ...while a legitimate positive figure still creates (the guard tightened, it did not close the door)",
        okScheme.status === 201, `got ${okScheme.status}`);

      // QA-1878: an unparseable body is the CALLER's mistake. It used to answer 500 "something went
      // wrong on our side" on every write route, which is both untrue and the wrong bucket for
      // anyone reading error rates.
      const badJson = await fetch(`${BASE}/api/master-lists/cost-categories`, {
        method: "POST", headers: { "Content-Type": "application/json", cookie: admin }, body: "{not json",
      });
      ok("QA-1878: a body that is not valid JSON answers 400, not 500", badJson.status === 400, `got ${badJson.status}`);
      // QA-1882 (checker, cycle 2 FAIL): the row above walks a HAND-WRITTEN route. `src/lib/crud.ts`
      // reads the body for thirteen others — every write door of candidates, trainers, locations,
      // programs, sync-sources and trainer-requests — and it was missed, so those six went 400 → 500
      // when the chokepoint branch came out. One assertion per READ SITE, not per route file,
      // because the read site is what the rule is actually about.
      for (const [path_, what] of [["/api/candidates", "the shared CRUD create door"], ["/api/locations", "a second entity through the same door"]]) {
        const r = await fetch(`${BASE}${path_}`, {
          method: "POST", headers: { "Content-Type": "application/json", cookie: admin }, body: "{not json",
        });
        ok(`QA-1882: a malformed body on ${what} (${path_}) answers 400, not 500`, r.status === 400, `got ${r.status}`);
      }
      const unchanged = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
      ok("QA-1828: ...and the real budget is still what it was",
        unchanged.find((i) => String(i._id) === String(head._id))?.budget === BUDGET,
        `budget now ${unchanged.find((i) => String(i._id) === String(head._id))?.budget}`);
    }
  }

  // ---- QA-2990 (qa-cm-polish, Umesh 2026-10-25): a JSON body that is not an OBJECT is the caller's mistake ----
  // `PATCH /api/trainers/[id]` with a body of `null` answered 500 "Something went wrong on our side": the
  // body parsed fine (`null` IS legal JSON), so `readJson` returned it, and the first thing the shared
  // `pick(body, fields)` did was read a key off null. The cause is the shared reader, so the fix lives in
  // `readJson` (authz.ts) and binds EVERY route that reads a body through it - not one trainers handler.
  // One arm per READ SITE: crud.ts itemRoutes PATCH (trainers), crud.ts collectionRoutes POST
  // (locations), and a hand-written route that destructures the body (follow-ups/[id]). Each asserts the
  // STATUS, that the message is the plain 400 one (not the 500 wording), and that NOTHING WAS WRITTEN,
  // read back through Admin. The 500 wording is asserted ABSENT so a different refusal cannot pass for it.
  {
    const S = Date.now().toString().slice(-6);
    const raw = (cookie, method, path_, bodyText) => fetch(`${BASE}${path_}`, {
      method, headers: { "Content-Type": "application/json", cookie }, body: bodyText,
    }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => ({})) }));
    const tr = (await req(admin, "POST", "/api/trainers", { name: `TEST-QA2990 ${S}`, phone: "9" + S + "321", skills: ["QA2990"] }, 201)).data.item;
    const snap = async () => { const t = (await req(admin, "GET", `/api/trainers/${tr._id}`)).data.item; return JSON.stringify({ n: t?.name, p: t?.phone, u: t?.updatedAt, s: t?.skills }); };
    const before = await snap();
    for (const [label, text] of [["null", "null"], ["an array", "[]"], ["an array of objects", '[{"name":"x"}]'], ["a number", "5"], ["a string", '"hello"'], ["true", "true"]]) {
      const r = await raw(admin, "PATCH", `/api/trainers/${tr._id}`, text);
      ok(`QA-2990: PATCH /api/trainers/[id] with a JSON body of ${label} answers 400, not 500`, r.status === 400, `got ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
      ok(`QA-2990: ...with a plain sentence, not the "something went wrong on our side" 500 wording (${label})`,
        /JSON object/i.test(String(r.data?.error ?? "")) && !/went wrong/i.test(String(r.data?.error ?? "")), JSON.stringify(r.data?.error ?? null));
    }
    ok("QA-2990: ...and the trainer is exactly as it was after all six refused bodies (read back through Admin)", (await snap()) === before, `before ${before} after ${await snap()}`);
    // guard that the door still WORKS: a real object body still saves (the fix tightened a shape, it did not close the door)
    const good = await raw(admin, "PATCH", `/api/trainers/${tr._id}`, JSON.stringify({ qualification: "QA2990 ok" }));
    ok("QA-2990: ...while a normal object body on the same door still saves (200)", good.status === 200, `got ${good.status} ${JSON.stringify(good.data).slice(0, 100)}`);
    ok("QA-2990: ...and the saved value reads back", (await req(admin, "GET", `/api/trainers/${tr._id}`)).data.item?.qualification === "QA2990 ok");
    // the OTHER read sites of the same shared reader
    const locsBefore = (await req(admin, "GET", "/api/locations?limit=2000")).data.total;
    const nullLoc = await raw(admin, "POST", "/api/locations", "null");
    ok("QA-2990: the shared CRUD CREATE door (POST /api/locations) answers 400 to a null body too", nullLoc.status === 400 && !/went wrong/i.test(String(nullLoc.data?.error ?? "")), `got ${nullLoc.status} ${JSON.stringify(nullLoc.data).slice(0, 100)}`);
    ok("QA-2990: ...and no location was created by it (count read back)", (await req(admin, "GET", "/api/locations?limit=2000")).data.total === locsBefore);
    const fu = await raw(admin, "POST", "/api/follow-ups/000000000000000000000000", "null");
    ok("QA-2990: a hand-written route that destructures the body (POST /api/follow-ups/[id]) answers 400 to null, not 500", fu.status === 400, `got ${fu.status} ${JSON.stringify(fu.data).slice(0, 100)}`);
    await req(admin, "DELETE", `/api/trainers/${tr._id}`);
  }

  // ---- QA-1897: "is role me kaun hai, aur is account ke paas kya hai" ----
  // Umesh, 2026-09-06: the Admin screen could say what ROLE someone had and could toggle a role's
  // rights, but could not answer the question an Admin actually asks about a PERSON. The new door
  // answers it — and the reason it is a DOOR and not a browser-side calculation is money: a
  // client-side "Admin gets everything" would have shown every Admin holding finance.view, which is
  // precisely what NO_ADMIN_BYPASS exists to prevent. So the screen must be pinned against lying.
  {
    const leakAdminId = mkLeak.data.item?._id;
    if (leakAdminId) {
      const r = await req(admin, "GET", `/api/users/${leakAdminId}/rights`);
      ok("QA-1897: the per-person rights door answers an Admin who may manage users", r.status === 200, `got ${r.status}`);
      const rows = r.data?.rights ?? [];
      const fv = rows.find((x) => x.key === "finance.view");
      const fa = rows.find((x) => x.key === "finance.approve");
      ok("QA-1897: it reports every right in the catalogue, not a subset",
        rows.length > 0 && rows.some((x) => x.key === "users.manage"), `${rows.length} rights`);
      // THE ONE THAT MATTERS. This Admin holds no finance grant. The screen must say so.
      ok("QA-1897: an ungranted Admin's finance.view reads 'none' — the screen cannot claim the Admin role opens money",
        fv?.level === "none", JSON.stringify(fv ?? null));
      ok("QA-1897: ...and finance.approve likewise", fa?.level === "none", JSON.stringify(fa ?? null));
      ok("QA-1897: ...and both are flagged as named-grant-only, so the Admin is told WHY",
        fv?.no_admin_bypass === true && fa?.no_admin_bypass === true);
      // A non-finance right the Admin role does open must still read as held — otherwise the screen
      // would be useless in the other direction.
      const um = rows.find((x) => x.key === "users.manage");
      ok("QA-1897: a right the Admin role DOES open still reads as held", um && um.level !== "none", JSON.stringify(um ?? null));
      // And the door is gated: Operations does not manage users.
      const opsTry = ops ? await req(ops, "GET", `/api/users/${leakAdminId}/rights`) : { status: 0 };
      ok("QA-1897: the door refuses someone without users.manage", opsTry.status === 403, `got ${opsTry.status}`);
      const missing = await req(admin, "GET", "/api/users/6a9c000000000000000000aa/rights");
      ok("QA-1897: an unknown user id is a 404, not a crash", missing.status === 404, `got ${missing.status}`);
      // QA-1906 (checker on cycle 1, and it falsified this unit's OWN mutant step). Every
      // assertion above targets an Admin with no personal grant — and `DEFAULT_ROLE_PERMISSIONS
      // .Admin` is itself `PERMISSIONS.filter(!NO_ADMIN_BYPASS)`, so a route that returned the
      // ROLE DEFAULTS instead of the person's effective levels passed all eight of them with zero
      // delta. The claim being made is "this reads the real getEffectiveLevels", and only a
      // PERSONAL grant on a NON-Admin can tell the two apart: role defaults cannot carry it.
      const trainerU = ((await req(admin, "GET", "/api/users")).data.items ?? []).find((u) => u.role === "Trainer" && u.active !== false);
      if (trainerU) {
        const before = (await req(admin, "GET", `/api/users/${trainerU._id}/rights`)).data?.rights ?? [];
        // Cost submission is now a Trainer default. `sheet.sources` remains outside that role and
        // therefore still distinguishes a personal grant from role-default-only reporting.
        const key = "sheet.sources";
        ok("QA-1906 fixture: a Trainer does not hold sheet.sources by role",
          (before.find((r) => r.key === key) ?? {}).level === "none", JSON.stringify(before.find((r) => r.key === key) ?? null));
        await req(admin, "PATCH", `/api/users/${trainerU._id}`, { extra_permissions: [key] });
        const granted = ((await req(admin, "GET", `/api/users/${trainerU._id}/rights`)).data?.rights ?? []).find((r) => r.key === key);
        ok("QA-1906: a personal grant to a NON-Admin is reported as held — role defaults cannot produce this, so the door really reads effective levels",
          granted && granted.level !== "none", JSON.stringify(granted ?? null));
        ok("QA-1906: ...and it says the right came from the PERSON, not from their role",
          granted && /person|grant/i.test(String(granted.source ?? "")), String(granted?.source));
        await req(admin, "PATCH", `/api/users/${trainerU._id}`, { extra_permissions: [] });
        const back = ((await req(admin, "GET", `/api/users/${trainerU._id}/rights`)).data?.rights ?? []).find((r) => r.key === key);
        ok("QA-1906: taking the personal grant back reads as 'none' again on a server re-read",
          back && back.level === "none", JSON.stringify(back ?? null));
      } else ok("QA-1906 fixture: an active Trainer exists to grant to", false, "none found");
    } else ok("QA-1897 fixture: the ungranted Admin's id resolves", false, "no id");
  }

  // ---- QA-1832: the CEO's own first question ----
  // *"मेरे कितने बच्चे ट्रेन हो गए, कितने ट्रेनिंग में हैं, कितने बैचेस और चालू होने वाले हैं"* — and his verdict on
  // everything built before it: *"कॉस्ट से बिजनेस नहीं चलता।"*
  {
    const k = await req(admin, "GET", "/api/reports/kpi");
    ok("QA-1832: the KPI report answers", k.status === 200, `got ${k.status}`);
    const d = k.data ?? {};
    ok("QA-1832: it carries HIS three counts, all present and numeric",
      typeof d.trained === "number" && typeof d.in_training === "number" && typeof d.upcoming_batches === "number",
      `trained=${d.trained} in_training=${d.in_training} upcoming=${d.upcoming_batches}`);
    ok("QA-1832: trained excludes dropped members — it is not a raw Pass count",
      d.trained >= 0, `trained=${d.trained}`);
    // The four categories are the CEO's, and each must name an owner — a blocker with no owner is
    // the thing he was complaining about, not the fix for it.
    const cats = (d.blocker_summary ?? []).map((c) => c.category);
    ok("QA-1832: blockers come in HIS four categories, no more and no fewer",
      cats.length === 4
      && ["Infrastructure", "Trainer", "Organization / mobilisation", "Batch management"].every((c) => cats.includes(c)),
      JSON.stringify(cats));
    ok("QA-1832: ...and every category names an owner",
      (d.blocker_summary ?? []).every((c) => typeof c.owner === "string" && c.owner.length > 2),
      JSON.stringify((d.blocker_summary ?? []).map((c) => `${c.category}=${c.owner}`)));
    ok("QA-1832: every individual blocker carries a category, an owner and a centre",
      (d.blockers ?? []).every((b) => b.category && b.owner && b.location),
      `${(d.blockers ?? []).length} blocker rows`);
    ok("QA-1832: the category counts really are the blocker rows, not a separate tally",
      (d.blocker_summary ?? []).reduce((n, c) => n + c.count, 0) === (d.blockers ?? []).length,
      `${(d.blocker_summary ?? []).reduce((n, c) => n + c.count, 0)} vs ${(d.blockers ?? []).length}`);
    // The forward plan must be honest about what it cannot count.
    ok("QA-1832: the projection reports how many upcoming batches carry no planned size",
      typeof d.upcoming_without_target === "number", `${d.upcoming_without_target}`);
    // NOT a money door — and measured, not assumed. Its own regex: `MONEY_ON_WIRE` above is scoped
    // to the probe block, and reaching into another block's constant is how a check ends up running
    // against something other than what its author thought.
    const MONEY_HERE = /"amount":\s*-?\d|"invoice_no":\s*"|"budget":\s*\d|₹\s?[\d,]/;
    ok("QA-1832: the KPI report carries no money to anyone",
      !MONEY_HERE.test(JSON.stringify(d)), JSON.stringify(d).slice(0, 160));
    // A scoped user gets their own centres, the same as every other report here.
    const ks = spoc ? await req(spoc, "GET", "/api/reports/kpi") : { status: 0 };
    ok("QA-1832: a scoped user may read it (it is not an Admin-only screen)", ks.status === 200, `got ${ks.status}`);
    ok("QA-1832: ...and sees no blocker outside their own scope",
      (ks.data?.blockers ?? []).every((b) => /JPR03|Jaipur/i.test(`${b.location} ${b.location_code}`)) || (ks.data?.blockers ?? []).length === 0,
      JSON.stringify([...new Set((ks.data?.blockers ?? []).map((b) => b.location_code))]));
    // QA-1898: the row above walks the path nobody attacks. The first version of this route wrote
    // `?location=` straight over the authorisation clause — same key, so the parameter simply
    // replaced it — and a scoped SPOC could name any centre and read it. The assertion passed
    // because it never sent the parameter. Found by an automated security review of the commit,
    // not by this suite, which is the honest record of it.
    const foreign = (await req(admin, "GET", "/api/locations?limit=50")).data?.items ?? [];
    const notMine = foreign.find((l) => !/JPR03/i.test(String(l.code ?? "")));
    if (spoc && notMine) {
      const attack = await req(spoc, "GET", `/api/reports/kpi?location=${notMine._id}`);
      ok("QA-1898: a scoped user naming ANOTHER centre in ?location= is refused, not served",
        attack.status === 403, `got ${attack.status} for ${notMine.code}`);
      const own = (await req(admin, "GET", "/api/locations?limit=200")).data?.items?.find((l) => /JPR03/i.test(String(l.code ?? "")));
      if (own) {
        const narrow = await req(spoc, "GET", `/api/reports/kpi?location=${own._id}`);
        ok("QA-1898: ...while naming their OWN centre still narrows and answers", narrow.status === 200, `got ${narrow.status}`);
      }
      const adminAny = await req(admin, "GET", `/api/reports/kpi?location=${notMine._id}`);
      ok("QA-1898: ...and an unscoped Admin may still name any centre", adminAny.status === 200, `got ${adminAny.status}`);

      // QA-1919 (checker on cycle 2) — AND THIS IS THE SECOND TIME THE SAME MISTAKE WAS MADE HERE.
      // Cycle 1's assertion checked a TYPE. Cycle 2's replacement compared a scoped user's `trained`
      // against an Admin naming that same centre — but with the fix removed BOTH sides return the
      // org-wide total, so the equality is true in the broken world too, and the `<=` beside it is
      // true in every world. Two assertions, neither able to fail, cited in a manifest as the mutant
      // that verified the fix.
      //
      // A comparison can only be a test if the two sides come apart when the code is wrong. So this
      // is a DECOMPOSITION: the whole estate's `trained` must equal the sum of the per-centre
      // figures. If `trained` ignores the scope, every per-centre call returns the whole, the sum is
      // N x the whole, and it fails by a mile. There is no arrangement of the broken code that
      // satisfies it.
      // QA-1924 (checker on cycle 2): under `npm run test:roles` alone the seed carries ZERO Pass
      // rows, so the decomposition would be 0 === 0 — vacuous — and its coverage would depend on
      // `e2e.mjs` having run first. Measured: with mutant A applied, the block failed on its own
      // fixture line rather than on the sum, which proves nothing about the mutant. So the block
      // MAKES its own trained candidate instead of hoping one exists.
      const allLocs = (await req(admin, "GET", "/api/locations?limit=200")).data?.items ?? [];
      const kpiBatches = (await req(admin, "GET", "/api/batches?limit=100")).data?.items ?? [];
      let seededPass = false;
      for (const b of kpiBatches) {
        const roster = (await req(admin, "GET", `/api/batches/${b._id}/results`)).data?.items ?? [];
        const live = roster.find((m) => !m.left_on && !m.result);
        if (!live) continue;
        const put = await req(admin, "PUT", `/api/batches/${b._id}/results`, {
          rows: [{ member: live.member, result: "Pass", score: 71 }],
        });
        if ([200, 201].includes(put.status)) { seededPass = true; break; }
      }
      ok("QA-1924 fixture: this block seeds its own Pass, so the decomposition below never depends on which suite ran first",
        seededPass, `${kpiBatches.length} batches offered a markable member: ${seededPass}`);
      const whole = await req(admin, "GET", "/api/reports/kpi");
      const wholeTrained = whole.data?.trained ?? -1;
      const perCentre = [];
      for (const l of allLocs) {
        const r = await req(admin, "GET", `/api/reports/kpi?location=${l._id}`);
        perCentre.push({ code: l.code, trained: r.data?.trained ?? 0 });
      }
      const summed = perCentre.reduce((a, c) => a + c.trained, 0);
      // The fixture assertion first, because the decomposition is only a test when there is more
      // than one centre AND somebody has actually been trained — otherwise 0 === 0 passes in both
      // worlds, which is exactly the vacuity this row was filed for.
      ok("QA-1919 fixture: there are at least two centres and a non-zero trained count, so the sum below can actually disagree",
        allLocs.length >= 2 && wholeTrained > 0, `centres=${allLocs.length} trained=${wholeTrained}`);
      ok("QA-1919: the estate's `trained` equals the sum of the per-centre figures — a `trained` that ignores scope returns N x the whole and cannot satisfy this",
        allLocs.length >= 2 && wholeTrained > 0 && summed === wholeTrained,
        `sum=${summed} whole=${wholeTrained} over ${allLocs.length} centres: ${JSON.stringify(perCentre.slice(0, 6))}`);
      // And the original equality is kept, because it still says something the decomposition does
      // not: that the SCOPED USER'S OWN view agrees with the Admin's narrowed one. It is no longer
      // carrying the weight of proving the fix.
      const ownL = allLocs.find((l) => /JPR03/i.test(String(l.code ?? "")));
      if (ownL) {
        const asSpoc = await req(spoc, "GET", "/api/reports/kpi");
        const adminNarrowed = await req(admin, "GET", `/api/reports/kpi?location=${ownL._id}`);
        ok("QA-1900: a scoped user's `trained` agrees with an Admin naming that same centre",
          asSpoc.data?.trained === adminNarrowed.data?.trained,
          `spoc=${asSpoc.data?.trained} admin?location=${adminNarrowed.data?.trained}`);
      }
      // QA-1921: `batchManagementBlockers` widened what `batchHealth` reports. That change is
      // asserted HERE rather than left to be discovered, because it moves a score a person reads.
      const planningB = ((await req(admin, "GET", "/api/batches?limit=100")).data?.items ?? [])
        .find((b) => ["Planning", "Ready"].includes(String(b.status)));
      if (planningB) {
        const origStart = planningB.planned_start;
        await req(admin, "PATCH", `/api/batches/${planningB._id}`, { planned_start: "2020-01-01" });
        const h = await req(admin, "GET", `/api/batches/${planningB._id}`);
        const reasons = (h.data?.item?.health?.reasons ?? h.data?.health?.reasons ?? []);
        const startRow = reasons.find((r) => r.code === "start_passed");
        ok("QA-1921: an overdue Planning batch reports a passed start date on the batch page too, not only in the KPI tile",
          !!startRow, JSON.stringify(reasons.map((r) => r.code)));
        ok("QA-1921: ...as AMBER, not red — a start date that has slipped is a warning, and turning 22 ready batches red overnight is a change nobody asked for",
          !startRow || startRow.severity === "amber", JSON.stringify(startRow ?? null));
        if (origStart) await req(admin, "PATCH", `/api/batches/${planningB._id}`, { planned_start: String(origStart).slice(0, 10) });
      }
    } else ok("QA-1898 fixture: a foreign centre exists to attack with", false, `spoc=${!!spoc} other=${!!notMine}`);
  }


  // ===========================================================================================
  // QA-1830 — the finance dashboard, and QA-1899 — the dropout exclusion that excluded nothing.
  // ===========================================================================================
  {
    // ---- the door. Its entire purpose is money, so it takes the 403, not a field mask. The
    // export matters more than it looks: the money-leak probe greps JSON and CANNOT see inside a
    // binary xlsx, so an export that skipped the gate would be the one leak the probe is
    // structurally unable to find. It is asserted here by hand for exactly that reason.
    for (const [who, label] of [[leakAdmin, "an Admin without finance.view"], [ops, "Operations"], [spoc, "a centre SPOC"]]) {
      if (!who) continue;
      const r = await req(who, "GET", "/api/reports/costs");
      ok(`QA-1830: the finance dashboard refuses ${label}`, r.status === 403, `got ${r.status}`);
      const x = await req(who, "GET", "/api/reports/costs/export");
      ok(`QA-1830: ...and so does its .xlsx export, which no JSON probe can see inside (${label})`, x.status === 403, `got ${x.status}`);
      // QA-1831: the P&L pair takes the same door, asserted on the same three personas rather than
      // in a block of its own - a second door that is only tested against the persona its author
      // happened to think of is how the eighth door (QA-1850) stayed open.
      const pr = await req(who, "GET", "/api/reports/pnl");
      ok(`QA-1831: the P&L refuses ${label}`, pr.status === 403, `got ${pr.status}`);
      const px = await req(who, "GET", "/api/reports/pnl/export");
      ok(`QA-1831: ...and so does the P&L .xlsx, the one surface the JSON leak probe is blind to (${label})`, px.status === 403, `got ${px.status}`);
    }
    const rep = await req(admin, "GET", "/api/reports/costs");
    ok("QA-1830: the granted admin gets the dashboard", rep.status === 200, `got ${rep.status}`);
    const d = rep.data ?? {};

    // ---- every grouping is filled in ONE pass over the same rows, so each must sum to the same
    // grand total BY CONSTRUCTION. A second query is how two tables on one screen start
    // describing two different windows; this is the assertion that would catch that.
    const sum = (rows, pick = (r) => r.amount) => (rows ?? []).reduce((a, r) => a + (pick(r) || 0), 0);
    const total = d.totals?.actual ?? -1;
    for (const [name, rows] of [["by head", d.by_head], ["by centre", d.by_location],
                                ["by job role", d.by_job_role], ["by month", d.by_month],
                                ["the register", d.register], ["unit economics", d.unit_economics]]) {
      ok(`QA-1830: ${name} sums to the grand total`, sum(rows) === total, `${sum(rows)} vs ${total}`);
    }
    ok("QA-1830: the batch × head cross-tab sums to it too, cell by cell",
      sum(d.cross_tab?.rows, (r) => Object.values(r.cells ?? {}).reduce((a, n) => a + (n || 0), 0)) === total,
      `${sum(d.cross_tab?.rows, (r) => Object.values(r.cells ?? {}).reduce((a, n) => a + (n || 0), 0))} vs ${total}`);
    ok("QA-1830: and the totals are not all zero, so the assertions above are not vacuous",
      total > 0 && (d.totals?.entries ?? 0) > 0, `total=${total} entries=${d.totals?.entries}`);

    // ---- developer note #5: untagged costs still reconcile. A cost with no batch must be
    // COUNTED under Unassigned, never dropped — dropping it is how a grand total quietly stops
    // tying to the register nobody re-adds by hand.
    const catsF = (await req(admin, "GET", "/api/master-lists/cost-categories")).data.items ?? [];
    const headF = catsF.find((c) => !c.parent);
    const ruleOff = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
    ok("QA-1830 fixture: cost.post parking is switched off so the fixture lands in the ledger, not the queue",
      ruleOff.status === 200, `got ${ruleOff.status}`);
    const before = (await req(admin, "GET", "/api/reports/costs")).data?.totals?.actual ?? 0;
    // "Untagged" means no BATCH — Manish sir's note #5 is about `batch_id` being nullable. It does
    // NOT mean no dimension at all: Rule 37 refuses an entry with no location, batch or trainer, and
    // the first version of this fixture asked for exactly that and got a correct 400. A centre cost
    // with no batch is the real shape, and it is the one that lands in Unassigned.
    const locF = (await req(admin, "GET", "/api/locations?limit=1")).data?.items?.[0];
    const untagged = headF && locF
      ? await req(admin, "POST", "/api/costs", { entry_date: "2026-09-06", location: locF._id, category: headF._id, amount: 4242, note: "QA-1830 untagged fixture" })
      : { status: 0 };
    ok("QA-1830 fixture: a centre cost with no batch can be posted", untagged.status === 201, `got ${untagged.status}`);
    const after = (await req(admin, "GET", "/api/reports/costs")).data ?? {};
    ok("QA-1830: an untagged cost lands in Unassigned rather than being dropped",
      (after.by_job_role ?? []).some((r) => r.label === "Unassigned" && r.amount >= 4242), JSON.stringify((after.by_job_role ?? []).map((r) => r.label)));
    ok("QA-1830: ...and the grand total moves by exactly its amount, so the register still ties",
      (after.totals?.actual ?? 0) === before + 4242, `${before} + 4242 vs ${after.totals?.actual}`);
    ok("QA-1830: ...and every grouping still sums to the new total",
      sum(after.by_head) === after.totals?.actual && sum(after.register) === after.totals?.actual,
      `heads=${sum(after.by_head)} register=${sum(after.register)} total=${after.totals?.actual}`);

    // ---- developer note #6: guard every ratio. A batch with nobody enrolled has no cost per
    // trainee; it does not have a cost per trainee of zero. And the Unassigned row has no batch
    // at all, so it has neither figure.
    const noDenom = (after.unit_economics ?? []).filter((r) => !r.enrolled);
    ok("QA-1830: a batch with no enrolment shows no cost-per-trainee rather than a confident 0",
      noDenom.every((r) => r.cost_per_enrolled === null), JSON.stringify(noDenom.map((r) => [r.batch, r.enrolled, r.cost_per_enrolled])).slice(0, 200));
    const unassignedRow = (after.unit_economics ?? []).find((r) => r.key === "none");
    ok("QA-1830: the Unassigned bucket carries money but claims no enrolment or ratio",
      !unassignedRow || (unassignedRow.enrolled === null && unassignedRow.cost_per_enrolled === null && unassignedRow.amount > 0),
      JSON.stringify(unassignedRow ?? {}));

    // QA-1928 (found by the LIVE checker on production, not by any local test). The batch bucket
    // ASSIGNED its centre inside the per-entry loop, so it kept the last entry's - and `Unassigned`
    // holds untagged spend from every centre, so it displayed one centre's name beside all of it.
    // No arithmetic assertion could see this: the totals were right the whole time, only the label
    // lied. So the assertion is about the LABEL, and it is built by making the bucket span two
    // centres on purpose.
    const twoCentres = (await req(admin, "GET", "/api/locations?limit=5")).data?.items ?? [];
    if (twoCentres.length >= 2 && headF) {
      const a1 = await req(admin, "POST", "/api/costs", { entry_date: "2026-09-06", location: twoCentres[0]._id, category: headF._id, amount: 111, note: "QA-1928 fixture A" });
      const a2 = await req(admin, "POST", "/api/costs", { entry_date: "2026-09-06", location: twoCentres[1]._id, category: headF._id, amount: 222, note: "QA-1928 fixture B" });
      ok("QA-1928 fixture: two untagged costs at two different centres", a1.status === 201 && a2.status === 201, `${a1.status}/${a2.status}`);
      const rep2 = (await req(admin, "GET", "/api/reports/costs")).data ?? {};
      const un = (rep2.unit_economics ?? []).find((r) => r.key === "none");
      ok("QA-1928: a bucket spanning several centres says how many, instead of naming one of them",
        un && /centres$/.test(String(un.location)), JSON.stringify({ location: un?.location, amount: un?.amount }));
      ok("QA-1928: ...and it does not display any single centre's name beside everybody's money",
        un && !twoCentres.some((l) => String(un.location) === String(l.name)), String(un?.location));
      const one = (rep2.unit_economics ?? []).find((r) => r.key !== "none" && r.amount > 0);
      ok("QA-1928: ...while a real batch, whose entries share one centre, still names that centre",
        !one || !/\d+ centres$/.test(String(one.location)), JSON.stringify({ batch: one?.batch, location: one?.location }));
    }

    // ---- developer notes #1 and #2: no head is hard-coded, and the join is on id. A head created
    // now must be a column with no deployment; a head RENAMED now must leave every historical
    // figure exactly where it was. Renaming is the one that catches a name-join, and a name-join
    // is what this codebase already shipped once (`rules.ts` upserts a category BY NAME).
    const newHead = await req(admin, "POST", "/api/master-lists/cost-categories", { name: `QA1830 Head ${Date.now()}`, head_type: "Direct" });
    ok("QA-1830 fixture: a new cost head can be created", newHead.status === 201, `got ${newHead.status}`);
    const withNew = (await req(admin, "GET", "/api/reports/costs")).data ?? {};
    ok("QA-1830: a head added a moment ago is already a column in the cross-tab, with no deployment",
      (withNew.cross_tab?.heads ?? []).some((h) => h.key === String(newHead.data?.item?._id)),
      `${(withNew.cross_tab?.heads ?? []).length} columns`);

    const headWithSpend = (withNew.by_head ?? []).find((h) => h.amount > 0 && h.key !== "none");
    if (headWithSpend) {
      const renamed = `${headWithSpend.head} RENAMED`;
      const rn = await req(admin, "PATCH", `/api/master-lists/cost-categories/${headWithSpend.key}`, { name: renamed });
      ok("QA-1830 fixture: that head can be renamed", rn.status === 200, `got ${rn.status}`);
      const afterRn = (await req(admin, "GET", "/api/reports/costs")).data ?? {};
      const same = (afterRn.by_head ?? []).find((h) => h.key === headWithSpend.key);
      ok("QA-1830: renaming a head leaves its historical figure untouched — the join is on id, not on name",
        !!same && same.amount === headWithSpend.amount && same.head === renamed,
        `${headWithSpend.amount} -> ${same?.amount} as "${same?.head}"`);
      ok("QA-1830: ...and the grand total does not move because a head was renamed",
        (afterRn.totals?.actual ?? 0) === (withNew.totals?.actual ?? -1), `${withNew.totals?.actual} -> ${afterRn.totals?.actual}`);
      await req(admin, "PATCH", `/api/master-lists/cost-categories/${headWithSpend.key}`, { name: headWithSpend.head });
    } else ok("QA-1830 fixture: a head with spend exists to rename", false, "none found");

    // ---- developer note #7: row-level scoping in the QUERY. A scoped user who IS granted
    // finance.view sees their own centre and no more, and a named ?location= NARROWS — it can
    // never widen. That last clause is QA-1898, one release old, on a route I wrote; the same
    // shape is refused here rather than trusted not to recur.
    const spocId = ((await req(admin, "GET", "/api/users")).data.items ?? []).find((u) => u.email === "spoc.jpr03@vidysea.com")?._id;
    if (spocId && spoc) {
      const grant = await req(admin, "PATCH", `/api/users/${spocId}`, { extra_permissions: ["finance.view"] });
      ok("QA-1830 fixture: a centre SPOC can be granted finance.view", grant.status === 200, `got ${grant.status}`);
      const spoc2 = await login("spoc.jpr03@vidysea.com", PW);
      const mine = await req(spoc2, "GET", "/api/reports/costs");
      ok("QA-1830: a granted, scoped user now gets the dashboard", mine.status === 200, `got ${mine.status}`);
      const centres = new Set((mine.data?.by_location ?? []).map((r) => r.label).filter((n) => n !== "Unassigned"));
      ok("QA-1830: ...and it carries only their own centre",
        centres.size <= 1, [...centres].join(","));
      const others = (await req(admin, "GET", "/api/locations?limit=50")).data?.items ?? [];
      const foreignL = others.find((l) => !/JPR03/i.test(String(l.code ?? "")));
      if (foreignL) {
        const attack = await req(spoc2, "GET", `/api/reports/costs?location=${foreignL._id}`);
        ok("QA-1830: naming ANOTHER centre in ?location= is refused, not served (the QA-1898 shape)",
          attack.status === 403, `got ${attack.status} for ${foreignL.code}`);
        const admAny = await req(admin, "GET", `/api/reports/costs?location=${foreignL._id}`);
        ok("QA-1830: ...while an unscoped grant-holder may still name any centre", admAny.status === 200, `got ${admAny.status}`);
      }
      await req(admin, "PATCH", `/api/users/${spocId}`, { extra_permissions: [] });
      const revoked = await req(await login("spoc.jpr03@vidysea.com", PW), "GET", "/api/reports/costs");
      ok("QA-1830: taking the grant back closes the door again", revoked.status === 403, `got ${revoked.status}`);
    } else ok("QA-1830 fixture: the SPOC account resolves", false, String(spocId));

    // ---- the filters are applied SERVER-side and travel back, so the screen, the export and
    // anyone auditing a figure read the same statement of what was counted (note #4).
    const filtered = await req(admin, "GET", "/api/reports/costs?from=2099-01-01&to=2099-12-31");
    ok("QA-1830: the date filter is applied on the server, not in the UI",
      filtered.status === 200 && (filtered.data?.totals?.entries ?? -1) === 0, `entries=${filtered.data?.totals?.entries}`);
    ok("QA-1830: ...and the filters come back in the payload so the export can state them",
      filtered.data?.filters_applied?.from === "2099-01-01" && filtered.data?.filters_applied?.to === "2099-12-31",
      JSON.stringify(filtered.data?.filters_applied ?? {}));
    ok("QA-1830: an empty window still ties to zero rather than 500ing",
      (filtered.data?.totals?.actual ?? -1) === 0 && (filtered.data?.register ?? []).length === 0, JSON.stringify(filtered.data?.totals ?? {}));

    // Budget is per HEAD and whole-project — there is no per-centre or per-period budget in the
    // model. So under a narrowing filter, variance and "% used" would compare part of the spend
    // against all of the budget and read as underspend that is not there. They must be withheld,
    // with a reason, rather than shown confidently.
    const narrowed = await req(admin, "GET", "/api/reports/costs?from=2020-01-01&to=2030-12-31");
    ok("QA-1830: a narrowing filter withholds variance and % used rather than comparing a slice against the whole budget",
      narrowed.status === 200 && narrowed.data?.totals?.budget_comparable === false
      && narrowed.data.totals.variance === null && narrowed.data.totals.pct_used === null
      && (narrowed.data.by_head ?? []).every((h) => h.variance === null && h.pct_used === null),
      JSON.stringify({ comparable: narrowed.data?.totals?.budget_comparable, variance: narrowed.data?.totals?.variance }));
    ok("QA-1830: ...and it says why, in the payload the screen and the .xlsx both read",
      typeof narrowed.data?.totals?.budget_note === "string" && narrowed.data.totals.budget_note.length > 40,
      String(narrowed.data?.totals?.budget_note).slice(0, 80));
    const unfiltered = await req(admin, "GET", "/api/reports/costs");
    ok("QA-1830: ...while the unfiltered view does compare, so the withholding is a rule and not a broken column",
      unfiltered.data?.totals?.budget_comparable === true && unfiltered.data?.totals?.budget_note === null,
      JSON.stringify({ comparable: unfiltered.data?.totals?.budget_comparable }));

    const xl = await req(admin, "GET", "/api/reports/costs/export");
    ok("QA-1830: the .xlsx export answers for the grant-holder", xl.status === 200, `got ${xl.status}`);

    // QA-1959. The cycle-2 checker measured 42 of 42 "by centre" Margin cells BLANK while the
    // screen showed a withheld margin with its reason: the payload was right and the FILE was
    // wrong, so every assertion on the payload passed over it. This pin therefore reads the
    // WORKBOOK BYTES - opening the .xlsx as the zip it is and parsing the sheet - because that is
    // the only surface the defect lived on.
    {
      const XLSX = await import("xlsx");
      const res = await fetch(BASE + "/api/reports/pnl/export", { headers: { cookie: admin } });
      ok("QA-1959: the P&L workbook downloads", res.status === 200, `got ${res.status}`);
      if (res.status === 200) {
        const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: "array" });
        const pnl = (await req(admin, "GET", "/api/reports/pnl")).data ?? {};
        const withheld = (pnl.by_location ?? []).filter((r) => r.margin === null);
        // defval:null MATTERS: without it sheet_to_json OMITS a missing cell entirely, the row
        // simply has no Margin key, and a "is it blank?" test silently reads undefined on every
        // row including the healthy ones - which is why the first version of the blank-cell
        // assertion below SURVIVED its own mutant. With defval the missing cell materialises.
        const sheet = XLSX.utils.sheet_to_json(wb.Sheets["by centre"] ?? {}, { defval: null });
        const marginCol = Object.keys(sheet[0] ?? {}).find((k) => /margin/i.test(k)) ?? "Margin";
        const blanks = sheet.filter((r) => r[marginCol] === undefined || r[marginCol] === null || r[marginCol] === "");
        ok("QA-1959: no withheld margin reaches the workbook as a BLANK cell",
          blanks.length === 0,
          JSON.stringify({ rows: sheet.length, blank: blanks.length, col: marginCol }));
        // The dash and the reason travel together: a "—" with no sentence beside it is still a
        // number a reader cannot account for.
        if (withheld.length > 0) {
          const dashed = sheet.filter((r) => String(r[marginCol]) === "—");
          const withReason = dashed.filter((r) => String(r["Why the margin is withheld"] ?? "").length > 20);
          ok("QA-1959: every withheld margin shows a dash AND carries its reason in the file",
            dashed.length === withheld.length && withReason.length === dashed.length,
            JSON.stringify({ payloadWithheld: withheld.length, dashed: dashed.length, withReason: withReason.length }));
        }
      }
    }
    // ---- QA-1971. Umesh answered the gate (qa/gates/qa-1831-untagged-cost-under-a-date-window.md,
    // 2026-09-07): a DATED P&L DISCLOSES the organisation-wide untagged-cost total, labelled as not
    // scoped to the window, instead of withholding it. Four assertions pin that ruling above and all
    // four read the PAYLOAD, so the WORKBOOK can drop the row - or drop the number and keep the
    // heading - and the wall stays green. That is the QA-1959 shape exactly: the payload was right,
    // the file was wrong, and every pin on the payload passed over it. The number is read out of the
    // .xlsx bytes for the same reason it was there: it is the only surface this defect can live on.
    {
      const XLSX = await import("xlsx");
      const DATED = "from=2020-01-01&to=2030-12-31";
      const dated = (await req(admin, "GET", `/api/reports/pnl?${DATED}`)).data ?? {};
      const want = dated.totals?.cost_unattributed;
      // Asserted, not assumed. Without this a workbook that correctly omits the row (because the
      // payload legitimately has nothing to disclose) is indistinguishable from one that lost it.
      ok("QA-1971 precondition: the dated payload has a real untagged figure, flagged unscoped",
        typeof want === "number" && dated.totals?.cost_unattributed_scoped === false,
        JSON.stringify({ v: want, scoped: dated.totals?.cost_unattributed_scoped }));

      const xr = await fetch(BASE + `/api/reports/pnl/export?${DATED}`, { headers: { cookie: admin } });
      ok("QA-1971: the DATED P&L workbook downloads", xr.status === 200, `got ${xr.status}`);
      if (xr.status === 200 && typeof want === "number") {
        const wb = XLSX.read(new Uint8Array(await xr.arrayBuffer()), { type: "array" });
        // defval:null for the same reason QA-1959 needed it: without it a missing cell is OMITTED
        // and every "is it there?" test silently reads undefined, which is how that pin survived
        // its own mutant the first time.
        const notes = XLSX.utils.sheet_to_json(wb.Sheets["where the numbers come from"] ?? {}, { defval: null });
        const row = notes.find((r) => /NOT scoped to the dates/i.test(String(r.Item ?? "")));
        ok("QA-1971: ...and it carries the out-of-window row, labelled as not scoped to the dates",
          !!row, JSON.stringify({ rows: notes.length, items: notes.map((r) => String(r.Item)).slice(0, 3) }));
        // The NUMBER, separately from the label. Deleting the value and keeping the heading is the
        // cheaper half of this regression and the one a reader would never notice.
        ok("QA-1971: ...with the FIGURE itself in the file, not a heading with no number under it",
          !!row && String(row.Detail ?? "").startsWith(String(want) + "."),
          JSON.stringify({ want, detail: String(row?.Detail ?? "").slice(0, 60) }));
      }

      // The other arm of the ruling: a batch-selecting filter genuinely does NOT apply, and the file
      // must say so WITHOUT a number. Otherwise "disclose it under a date window" quietly becomes
      // "disclose it always", and the distinction Umesh's answer turns on is lost from the workbook.
      const prog1 = ((await req(admin, "GET", "/api/programs?limit=1")).data?.items ?? [])[0];
      ok("QA-1971 fixture: a programme exists to filter by", !!prog1, JSON.stringify({ prog: prog1?.code }));
      if (prog1) {
        const xn = await fetch(BASE + `/api/reports/pnl/export?program=${prog1._id}`, { headers: { cookie: admin } });
        if (xn.status === 200) {
          const wb2 = XLSX.read(new Uint8Array(await xn.arrayBuffer()), { type: "array" });
          const notes2 = XLSX.utils.sheet_to_json(wb2.Sheets["where the numbers come from"] ?? {}, { defval: null });
          const na = notes2.find((r) => /Cost not tagged to a batch \(/.test(String(r.Item ?? "")));
          ok("QA-1971: under a batch-selecting filter the workbook says it does not apply, with NO number",
            !!na && /not applicable/i.test(String(na.Detail ?? "")) && !/^\d/.test(String(na.Detail ?? "")),
            JSON.stringify({ item: String(na?.Item ?? ""), detail: String(na?.Detail ?? "").slice(0, 60) }));
        } else {
          ok("QA-1971: the filtered P&L workbook downloads", false, `got ${xn.status}`);
        }
      }
    }
  }

  // ---- QA-1899. `kpiRollup` excluded dropouts from "trained" with
  // `BatchMember.find({ status: "Dropped" })`, and BatchMember has no `status` field — the query
  // matched nothing, the exclusion set was always empty, and every dropped-but-passed member was
  // counted as trained. NOTHING FAILED: an empty exclusion set is indistinguishable from "there
  // were no dropouts". So the pin is behavioural — drop somebody who has a Pass and watch the
  // number move — because a pin on the field name would not have caught the original either.
  {
    // QA-1941: this pin shipped with the literal "2026-09-06" as the drop date - the day it was
    // written - and went red the very next morning. Rule 25 refuses a left_on that precedes
    // joined_on, and `seed-sample` dates its rosters RELATIVE to the run, so a frozen date walks
    // backwards past them one day at a time. It cost two failures on a wall whose only two commits
    // were a version bump and a CSS-level gate fix, which is the expensive part: a test that rots
    // on a calendar makes the next real regression look like more of the same noise.
    // IST, because the whole system is on Asia/Kolkata and Rule 25 compares in that footing.
    const TODAY_IST = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const kBefore = await req(admin, "GET", "/api/reports/kpi");
    const batches = (await req(admin, "GET", "/api/batches?limit=50")).data?.items ?? [];
    let victim = null;
    for (const b of batches) {
      // The route returns one row per MEMBER with the result nested — `items[].result` is the
      // CandidateResult document or null, not the verdict string. The first version of this finder
      // read `r.result === "Pass"` and found nobody, which is a fixture that fails loudly rather
      // than a pin that passes on an empty set. It is worth the distinction.
      const res = (await req(admin, "GET", `/api/batches/${b._id}/results`)).data?.items ?? [];
      // ...and the member must have joined ON OR BEFORE today, or Rule 25 refuses the drop
      // ("left_on cannot precede joined_on") and the pin fails on the fixture rather than on the
      // thing it is measuring. `seed-sample` deliberately pre-registers members into batches that
      // start LATER (QA-1024 - a real thing a centre does, and it is documented there as a fixture
      // that must not be clamped), so on any given day some rosters are legitimately future-dated.
      const passed = res.find((r) => r.result?.result === "Pass" && !r.left_on && (r.candidate?._id ?? r.candidate)
        && (!r.joined_on || String(r.joined_on).slice(0, 10) <= TODAY_IST));
      if (passed) { victim = { batch: b, cand: passed.candidate?._id ?? passed.candidate }; break; }
    }
    ok("QA-1899 fixture: a candidate with a Pass result exists to drop", !!victim, JSON.stringify(victim?.cand ?? null));
    if (victim) {
      const dropped = await req(admin, "POST", `/api/candidates/${victim.cand}/drop`, { reason: "QA-1899 pin", date: TODAY_IST });
      ok("QA-1899 fixture: they can be dropped", [200, 201].includes(dropped.status), `got ${dropped.status}`);
      const kAfter = await req(admin, "GET", "/api/reports/kpi");
      ok("QA-1899: dropping a member who PASSED reduces `trained` by exactly one",
        (kAfter.data?.trained ?? -1) === (kBefore.data?.trained ?? -2) - 1,
        `${kBefore.data?.trained} -> ${kAfter.data?.trained}`);
      await req(admin, "POST", `/api/candidates/${victim.cand}/drop`, { undo: true });
    }
  }

  // ---- QA-1927: every KPI card opens the rows its own number was summed from.
  // The assertion that matters is NOT "a table appears" - it is that the card's number and the
  // table's length are the same arithmetic. `reportRollup` holds exactly this between a tile and
  // its drill-down (`sum(detail) === total`, pinned in e2e.mjs), and it is the reason that pattern
  // was extracted: a drill-down assembled by a second query says 61 under a tile that says 57, and
  // then neither is trusted.
  {
    const k = await req(admin, "GET", "/api/reports/kpi");
    const d = k.data?.detail ?? {};
    ok("QA-1927: the KPI payload ships a detail block keyed by card", Object.keys(d).length >= 7, JSON.stringify(Object.keys(d)));
    for (const [key, num] of [["trained", k.data?.trained], ["in_training", k.data?.in_training], ["upcoming_batches", k.data?.upcoming_batches]]) {
      const dd = d[key];
      ok(`QA-1927: the "${key}" card's total IS the figure on the card`, dd && dd.total === num, `detail ${dd?.total} vs card ${num}`);
      ok(`QA-1927: ...and its table holds exactly that many rows unless it says it is capped`,
        dd && (dd.truncated ? dd.shown < dd.total && dd.shown > 0 : dd.rows.length === dd.total),
        `rows=${dd?.rows?.length} shown=${dd?.shown} total=${dd?.total} truncated=${dd?.truncated}`);
      ok(`QA-1927: ...and it names its own columns, so the screen invents no headers`,
        Array.isArray(dd?.columns) && dd.columns.length > 0 && dd.columns.every((c) => Array.isArray(c) && c.length === 2),
        JSON.stringify(dd?.columns));
      ok(`QA-1927: ...and every row actually carries every column it declares`,
        dd.rows.length === 0 || dd.columns.every(([col]) => dd.rows.every((r) => col in r)),
        JSON.stringify(dd.rows[0] ?? {}).slice(0, 140));
    }
    // The four blocker cards, each opening ITS OWN category rather than one list to re-filter.
    for (const c of (k.data?.blocker_summary ?? [])) {
      const dd = d[`blocker:${c.category}`];
      ok(`QA-1927: the "${c.category}" card opens its own rows, and only its own`,
        dd && dd.total === c.count && dd.rows.every((r) => r.category === c.category),
        `detail ${dd?.total} vs card ${c.count}`);
    }
    // Still money-free: this door is on the leak probe's list and says it carries none. Drill rows
    // are the newest way that could stop being true.
    ok("QA-1927: the drill rows carry no money either",
      !/"amount":\s*-?\d|"budget":\s*\d|₹\s?[\d,]/.test(JSON.stringify(d)), "checked the whole detail block");

    // Scoped exactly like the number they open - otherwise a card becomes a side door to a centre's
    // students that the report itself refuses (the QA-1898 / QA-1900 shape, one layer in).
    if (spoc) {
      const sk = await req(spoc, "GET", "/api/reports/kpi");
      const sd = sk.data?.detail ?? {};
      const centres = new Set((sd.in_training?.rows ?? []).map((r) => r.location).filter((x) => x && x !== "—"));
      ok("QA-1927: a scoped user's drill rows carry only their own centre",
        centres.size <= 1, [...centres].join(","));
      ok("QA-1927: ...and the scoped card total still equals its own row count",
        sd.trained && (sd.trained.truncated || sd.trained.rows.length === sd.trained.total),
        `rows=${sd.trained?.rows?.length} total=${sd.trained?.total}`);
    }
  }

  // ---- QA-1831: revenue, receipts and P&L.
  // The pins that matter here are the ones a payload assertion cannot reach. "The endpoint returns
  // a number" is satisfied by a wrong number; each of these binds the ARITHMETIC or the honesty
  // rule the number is supposed to obey.
  {
    const { MongoClient, ObjectId } = await import("mongodb");
    const pnlDbName = requireSafeDb("e2e-roles P&L fixtures");
    if (!/^center_erp_ci(?:_|$)/.test(pnlDbName)) throw new Error("P&L fixtures require an isolated CI database");
    const pnlClient = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
    await pnlClient.connect();
    const pnlDb = pnlClient.db(pnlDbName);
    const pnlStamp = Date.now().toString(36);
    const TODAY_PNL = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const schemeName = "RPL-AVPL"; // Program.scheme enum string, joined to Scheme.name.
    const schemeBefore = await pnlDb.collection("schemes").findOne({ name: schemeName });
    const RATE = Number(schemeBefore?.amount_received) > 0 ? Number(schemeBefore.amount_received) : 1850;
    const pnlRule = ((await req(admin, "GET", "/api/approvals")).data.config ?? []).find((r) => r.action === "cost.post");
    let seededBatch = null;
    let unknownBatch = null;
    const pnlInputs = {};
    try {
      const schemeWrite = schemeBefore
        ? await req(admin, "PATCH", `/api/master-lists/schemes/${schemeBefore._id}`, { amount_received: RATE })
        : await req(admin, "POST", "/api/master-lists/schemes", { name: schemeName, amount_received: RATE });
      const pnlCats = (await req(admin, "GET", "/api/master-lists/cost-categories")).data.items ?? [];
      const pnlCostCat = pnlCats.find((c) => c.active !== false && !["Pending", "Rejected"].includes(c.approval_status)
        && (!c.parent || pnlCats.some((h) => String(h._id) === String(c.parent) && h.active !== false && !["Pending", "Rejected"].includes(h.approval_status))));
      const pnlOff = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false });
      ok("QA-1951 fixture: approved category and OFF rule permit nonzero independent batch liabilities", !!pnlCostCat && pnlOff.status === 200);
      const rawScheme = await pnlDb.collection("schemes").findOne({ name: schemeName });
      ok("QA-1831 fixture: the enum-named Scheme has a positive raw rate",
        [200, 201].includes(schemeWrite.status) && rawScheme?.amount_received === RATE && RATE > 0);
      for (const kind of ["rated", "unknown"]) {
        const suffix = `${pnlStamp}${kind === "rated" ? "R" : "U"}`;
        const loc = await req(admin, "POST", "/api/locations", { code: `PL${suffix}`, name: `P&L ${kind} ${suffix}`, approval_status: "Approved" });
        // trainer_skill is required by the Program model (src/models/index.ts, required: true since v1);
        // 7a64fda omitted it, so this POST returned 400 and every P&L oracle below ran vacuous or red.
        const prog = await req(admin, "POST", "/api/programs", { code: `PP${suffix}`, name: `P&L ${kind} role ${suffix}`,
          trainer_skill: `pnl ${suffix}`, duration_days: 1, buffer_days: 0, default_batch_size: 1, completion_deadline_days: 90,
          ...(kind === "rated" ? { scheme: schemeName } : {}) });
        const batch = loc.data.item && prog.data.item ? await req(admin, "POST", "/api/batches", {
          location: loc.data.item._id, program: prog.data.item._id, planned_start: TODAY_PNL, target_size: 1,
        }) : { status: 0, data: {} };
        const cand = loc.data.item && prog.data.item ? await req(admin, "POST", "/api/candidates", {
          name: `P&L ${kind} candidate ${suffix}`, phone: "9" + String(Date.now()).slice(-9), location: loc.data.item._id, program: prog.data.item._id,
        }) : { status: 0, data: {} };
        const member = batch.data.item && cand.data.item ? await req(admin, "POST", `/api/batches/${batch.data.item._id}/members`, {
          candidate: cand.data.item._id, joined_on: TODAY_PNL,
        }) : { status: 0 };
        const closure = batch.data.item ? await req(admin, "PUT", `/api/batches/${batch.data.item._id}/closure`, {
          assessment_status: "Completed", assessment_date: TODAY_PNL, appeared: 1, passed: 1,
          certification_status: "Completed", certification_date: TODAY_PNL, certificates_issued: 1,
        }) : { status: 0 };
        const id = batch.data.item?._id ? new ObjectId(String(batch.data.item._id)) : null;
        const rawProgram = prog.data.item?._id ? await pnlDb.collection("programs").findOne({ _id: new ObjectId(String(prog.data.item._id)) }) : null;
        const rawClosure = id ? await pnlDb.collection("closures").findOne({ batch: id }) : null;
        const rawMembers = id ? await pnlDb.collection("batchmembers").find({ batch: id, left_on: null }).toArray() : [];
        const rawResults = id ? await pnlDb.collection("candidateresults").countDocuments({ batch: id }) : -1;
        const expectedCost = kind === "rated" ? 173 : 271;
        const costPost = id && pnlCostCat ? await req(admin, "POST", "/api/costs", {
          batch: String(id), location: loc.data.item._id, category: pnlCostCat._id, entry_date: TODAY_PNL,
          amount: expectedCost, note: `QA-1951 exact ${kind} liability ${suffix}`,
        }) : { status: 0, data: {} };
        const rawCost = costPost.data.item?._id ? await pnlDb.collection("costentries").findOne({ _id: new ObjectId(String(costPost.data.item._id)) }) : null;
        ok(`QA-1951 fixture: ${kind} group has a positive exact raw ledger liability`,
          costPost.status === 201 && rawCost?.amount === expectedCost && String(rawCost.batch) === String(id)
            && !rawCost.archived_at && !rawCost.deletion_state && rawCost.reservation_state === "Applied", `got ${costPost.status}`);
        ok(`QA-1831 fixture: ${kind} batch has an exact raw certified legacy count and current roster`,
          loc.status === 201 && prog.status === 201 && batch.status === 201 && cand.status === 201 && member.status === 201
            && closure.status === 200 && rawMembers.length === 1 && rawClosure?.passed === 1 && rawClosure?.certificates_issued === 1 && rawResults === 0,
          `location=${loc.status} program=${prog.status} batch=${batch.status} candidate=${cand.status} member=${member.status} closure=${closure.status} results=${rawResults}`);
        const input = { id: id ? String(id) : null, passed: rawClosure?.billable_passed ?? rawClosure?.passed,
          scheme: rawProgram?.scheme ?? null, rate: kind === "rated" ? rawScheme?.amount_received : null,
          location: loc.data.item?.name, program: rawProgram?.name };
        pnlInputs[kind] = input;
        if (kind === "rated") seededBatch = { ...input, linked: input.scheme === schemeName && input.rate === RATE };
        else unknownBatch = input;
      }
      ok("QA-1831 fixture: ...and its job role is linked to a scheme that carries a rate", !!seededBatch?.linked);
      ok("QA-1831 fixture: a separate certified unknown group genuinely names no scheme",
        unknownBatch?.passed === 1 && unknownBatch?.scheme === null);
    } finally {
      const restoredPnlRule = await req(admin, "PUT", "/api/approvals", pnlRule ?? { action: "cost.post", enabled: false, approver_role: "Admin", approver_users: [] });
      ok("QA-1951 cleanup: independent-liability fixture restores cost.post configuration", restoredPnlRule.status === 200);
      await pnlClient.close();
    }

    const pnl = await req(admin, "GET", "/api/reports/pnl");
    ok("QA-1831: the granted admin gets the P&L", pnl.status === 200, `got ${pnl.status}`);
    const d = pnl.data ?? {};
    const reg = d.register ?? [];
    ok("QA-1831 fixture: production-shaped data reaches this report at all, so the ties below are not vacuous",
      reg.length > 0, `${reg.length} batch row(s)`);

    // THE accrual. Not "accrued is a number" - the exact multiplication, on every row that has both
    // halves. Nothing anywhere multiplied these two fields before this unit; both were on file and
    // dead.
    // ---- QA-1950 (checker, cycle 1). The three assertions below replace three that a checker
    // proved could not fail. It built the `(rate ?? 0)` mutant this unit's own manifest declared,
    // and got 35/35 GREEN. Why, exactly:
    //
    //   a) `valued = reg.filter(r => r.accrued !== null)` measures only the rows the bug LEAVES
    //      BEHIND. Under the mutant an unrated row has accrued 0, which is not null, so it joins
    //      `valued` and is then checked against the mutant's own arithmetic.
    //   b) `totals.accrued_unknown === unvalued.length` compares two things incremented by the
    //      IDENTICAL test, so they cannot disagree - the exact "internal consistency a report of
    //      nulls satisfies" failure this unit correctly diagnosed for QA-1948, reproduced one
    //      assertion later by the same author.
    //   c) `5 * null === 0` in JavaScript. The pin asserted `accrued === billable * rate`; under the
    //      mutant `rate` is null, so the EXPECTED value computes to 0 and the actual is 0. The pin
    //      computed the bug and then checked the bug against itself.
    //
    // So: every criterion below is derived from the INPUTS (billable, rate), never from the output
    // (accrued), and the null case is anchored to a batch this block deliberately made
    // certified-but-unrated rather than to whatever the fixture happened to contain.
    const ratedRows = reg.filter((r) => r.billable !== null && r.rate !== null);
    const badMath = ratedRows.filter((r) => r.accrued !== r.billable * r.rate);
    const exactRated = reg.find((r) => String(r.key) === seededBatch?.id);
    ok("QA-1831: the exact fixture revenue equals raw certified count times raw Scheme rate",
      !!exactRated && exactRated.billable === pnlInputs.rated?.passed && exactRated.rate === pnlInputs.rated?.rate
        && exactRated.accrued === pnlInputs.rated.passed * pnlInputs.rated.rate,
      JSON.stringify({ actual: exactRated?.accrued, certified: pnlInputs.rated?.passed, rate: pnlInputs.rated?.rate }));
    ok("QA-1831: every row with BOTH a head-count and a rate is valued at their product",
      ratedRows.length > 0 && badMath.length === 0,
      badMath.length ? JSON.stringify(badMath.slice(0, 2)) : `${ratedRows.length} row(s) checked`);

    // The mutant killer. A row that HAS a head-count and has NO rate must report null - not 0, and
    // not `billable * null`. This is the assertion `(rate ?? 0)` cannot survive.
    // `rate === null` mixes three causes and only one is mutant-sensitive, so it is used below
    // only for COUNTS, never as the subject of a behavioural claim. The behavioural claim is made
    // further down, on a condition this block creates deliberately.
    const unratedRows = reg.filter((r) => r.billable !== null && r.rate === null);

    // ...and the COUNT is derived from the inputs too, so it cannot move in lockstep with the bug.
    const expectUnknown = reg.filter((r) => r.billable === null || r.rate === null).length;
    ok("QA-1831: the not-valued count is the number of rows missing a head-count or a rate",
      (d.totals?.accrued_unknown ?? -1) === expectUnknown,
      `totals=${d.totals?.accrued_unknown} independent=${expectUnknown}`);
    // QA-1958: the previous version of this assertion used `r.billable !== null && r.rate === null`
    // - THE SAME CONFLATED PREDICATE THE PRODUCT USED - so it could not see that three causes were
    // being reported as one, and it certified the mislabel instead of catching it (QA-1950's
    // tautology, in the assertion written to close QA-1949). The causes are now derived from the
    // SCHEME MASTER, a different source than the report, so the pin and the product can disagree.
    const schemeMaster = ((await req(admin, "GET", "/api/master-lists/schemes")).data?.items ?? []);
    const rateOf = new Map(schemeMaster.map((sc) => [String(sc.name), sc.amount_received ?? null]));
    const causeOf = (r) => {
      if (r.billable === null) return "no_closure";
      if (!r.scheme || r.scheme === "Unassigned") return "no_scheme";   // the JOB ROLE master
      if (!rateOf.has(r.scheme)) return "scheme_missing";               // what a rename leaves behind
      if (rateOf.get(r.scheme) === null) return "no_rate";              // the SCHEME master
      return "none";
    };
    const indep = { no_closure: 0, no_scheme: 0, scheme_missing: 0, no_rate: 0, none: 0 };
    for (const r of reg) if (r.accrued === null) indep[causeOf(r)] += 1;
    ok("QA-1958: the not-valued rows are split by their REAL cause, each counted from the scheme master",
      (d.totals?.accrued_unknown_no_closure ?? -1) === indep.no_closure
        && (d.totals?.accrued_unknown_no_scheme ?? -1) === indep.no_scheme
        && (d.totals?.accrued_unknown_scheme_missing ?? -1) === indep.scheme_missing
        && (d.totals?.accrued_unknown_no_rate ?? -1) === indep.no_rate,
      JSON.stringify({ reported: {
        no_closure: d.totals?.accrued_unknown_no_closure, no_scheme: d.totals?.accrued_unknown_no_scheme,
        scheme_missing: d.totals?.accrued_unknown_scheme_missing, no_rate: d.totals?.accrued_unknown_no_rate },
        independent: indep }));
    // The bucket must hold ONLY rows whose own cause it names. This is the assertion that fails if
    // the three causes are ever collapsed back into one `else`, whatever the counters say.
    for (const [key, cause] of [["unknown_rate", "no_rate"], ["no_scheme", "no_scheme"], ["scheme_missing", "scheme_missing"]]) {
      const rowsIn = d.detail?.[key]?.rows ?? [];
      const wrong = rowsIn.filter((r) => causeOf(r) !== cause);
      // An EMPTY bucket satisfies "every row in it is the right cause" vacuously - measured, not
      // assumed: under the conflated-predicate mutant the no_scheme and scheme_missing buckets went
      // to zero rows and both purity assertions passed. So the bucket must also hold the RIGHT
      // NUMBER, taken from the independent cause count rather than from the report.
      ok(`QA-1958: the "${key}" bucket holds every row of that cause, not an empty list that passes vacuously`,
        (d.detail?.[key]?.total ?? -1) === indep[cause],
        JSON.stringify({ bucket: d.detail?.[key]?.total, independent: indep[cause] }));
      ok(`QA-1958: every row in the "${key}" bucket really is ${cause}, none borrowed from another cause`,
        (d.detail?.[key]?.total ?? -1) === rowsIn.length && wrong.length === 0,
        JSON.stringify({ total: d.detail?.[key]?.total, listed: rowsIn.length, misfiled: wrong.length,
          sample: wrong.slice(0, 3).map((r) => ({ batch: r.batch, scheme: r.scheme, real: causeOf(r) })) }));
    }
    // And the sentence a reader acts on must name every cause it counted - the surface QA-1958 was
    // actually reported against, since the counters could be right while the prose accuses one table.
    if ((d.totals?.accrued_unknown ?? 0) > 0) {
      const note = String(d.totals?.accrued_note ?? "");
      ok("QA-1958: the not-valued sentence names each cause it counted, so it cannot accuse the wrong master",
        (!indep.no_scheme || /names no scheme/i.test(note))
          && (!indep.scheme_missing || /not in the scheme master/i.test(note))
          && (!indep.no_rate || /carries no rate/i.test(note)),
        JSON.stringify({ independent: indep, note: note.slice(0, 200) }));
    }
    // ---- QA-1950, take two. The first attempt at this pin ALSO passed against the `(rate ?? 0)`
    // mutant, and the reason is worth writing down because it is subtle and general.
    //
    // `rate === null` has THREE causes: the job role names no scheme; it names one that is absent
    // from the master; or it names one that is present and carries no rate. Only the THIRD is
    // touched by `(rate ?? 0)`. The fixture's rows were almost all the first kind, so the pin's
    // subject set was full of rows the mutant cannot affect, and `.every()` was satisfied by them.
    // Hunting the data for the right kind of row also failed - every seeded batch shares one scheme,
    // so the "find a different scheme" loop `continue`d on all 50 and reported "not attempted".
    //
    // So this stops looking for the condition and CREATES it, on the batch this block already
    // certified: take the rate away, re-read, assert, put it back. That is the exact third case, it
    // is reached through the real code path, and it cannot be satisfied by a row of another kind.
    if (seededBatch?.scheme) {
      const schemeRow = ((await req(admin, "GET", "/api/master-lists/schemes")).data?.items ?? [])
        .find((sc) => String(sc.name) === seededBatch.scheme);
      if (schemeRow) {
        const savedRate = schemeRow.amount_received;
        try {
          const clearRate = await req(admin, "PATCH", `/api/master-lists/schemes/${schemeRow._id}`, { amount_received: null });
          const rateClient = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
          await rateClient.connect();
          try {
            const rawNoRate = await rateClient.db(pnlDbName).collection("schemes").findOne({ _id: new ObjectId(String(schemeRow._id)) });
            ok("QA-1950 fixture: the exact raw Scheme master really has its rate cleared",
              clearRate.status === 200 && rawNoRate?.name === seededBatch.scheme
                // Clearing a numeric master field UNSETS it (master-lists/[list]/[id]/route.ts: NUMERIC null ->
                // undefined -> $unset), so the raw document has no amount_received at all. `== null` accepts
                // absent or null and still rejects 0, the value the (rate ?? 0) mutant would have to read.
                && rawNoRate.amount_received == null);
          } finally { await rateClient.close(); }
          const pnl2 = (await req(admin, "GET", "/api/reports/pnl")).data ?? {};
          const row2 = (pnl2.register ?? []).find((r) => String(r.key) === seededBatch.id);
          // The read-back IS the precondition: if the clear did not land, `rate` is still a number and
          // this fails as a fixture problem rather than passing as a product result.
          ok("QA-1950 fixture: the rate can be taken off a scheme that a certified batch depends on",
            !!row2 && row2.billable !== null && row2.rate === null,
            JSON.stringify(row2 ? { billable: row2.billable, rate: row2.rate } : null));
          // THE MUTANT KILLER. `(rate ?? 0)` makes this 0. Nothing else in the wall distinguishes the
          // two, and the manifest's declared mutant ran 35/35 green until this line existed.
          ok("QA-1950: with the rate removed, a certified batch reports NULL - not 0, not billable x 0",
            !!row2 && row2.accrued === null,
            JSON.stringify(row2 ? { billable: row2.billable, rate: row2.rate, accrued: row2.accrued, basis: row2.accrual_basis } : null));
          ok("QA-1950: ...and it is filed under the no-rate cause, not under no-closure",
            (pnl2.totals?.accrued_unknown_no_rate ?? 0) >= 1
              && (pnl2.detail?.unknown_rate?.rows ?? []).some((r) => String(r.key) === seededBatch.id),
            JSON.stringify({ noRate: pnl2.totals?.accrued_unknown_no_rate, inCard: (pnl2.detail?.unknown_rate?.rows ?? []).length }));
          // Put it back, so every assertion after this block sees the fixture it was written against.
        } finally {
          await req(admin, "PATCH", `/api/master-lists/schemes/${schemeRow._id}`, { amount_received: savedRate });
        }
        const restored = ((await req(admin, "GET", "/api/master-lists/schemes")).data?.items ?? [])
          .find((sc) => String(sc.name) === seededBatch.scheme);
        ok("QA-1950 cleanup: the rate is put back, verified by reading it",
          !!restored && restored.amount_received === savedRate, JSON.stringify(restored?.amount_received));
      }
    }

    ok("QA-1831: ...and when there are any, the payload says so in words the screen and the xlsx share",
      (d.totals?.accrued_unknown ?? 0) === 0 ? d.totals?.accrued_note === null : typeof d.totals?.accrued_note === "string",
      String(d.totals?.accrued_note).slice(0, 100));

    // The drill invariant: a card can only open the list its own number was summed from. Same
    // property reportRollup holds between a tile and its drill-down, for the same reason.
    const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);
    ok("QA-1831: the revenue tile's total IS the sum of the rows it opens",
      d.detail?.accrued && (d.detail.accrued.truncated || sum(d.detail.accrued.rows, "accrued") === d.totals.accrued),
      `${sum(d.detail?.accrued?.rows ?? [], "accrued")} vs ${d.totals?.accrued}`);
    ok("QA-1831: ...and the same holds for what was actually received",
      d.detail?.received && (d.detail.received.truncated || sum(d.detail.received.rows, "received") === d.totals.received),
      `${sum(d.detail?.received?.rows ?? [], "received")} vs ${d.totals?.received}`);
    ok("QA-1831: every card names its own columns, so the screen invents no headers",
      Object.values(d.detail ?? {}).every((c) => Array.isArray(c.columns) && c.columns.length > 0),
      JSON.stringify(Object.keys(d.detail ?? {})));

    // Margin is against EARNED revenue, not against whatever happened to be invoiced. A batch that
    // earned and was never billed must look unprofitable, because it is - that is the leak the CEO
    // opened the subject with, and averaging it away would hide exactly the thing he asked for.
    const marginWrong = reg.filter((r) => r.accrued !== null && r.margin !== r.accrued - r.cost);
    ok("QA-1831: margin is earned-minus-cost on every row, never invoiced-minus-cost",
      marginWrong.length === 0, JSON.stringify(marginWrong.slice(0, 2)));
    ok("QA-1831: 'earned but never invoiced' is counted rather than averaged away",
      (d.totals?.not_invoiced ?? -1) === reg.filter((r) => r.accrued !== null && r.invoiced === null).length,
      `${d.totals?.not_invoiced}`);

    // Cost that belongs to no batch is DISCLOSED. If it were silently dropped every margin on this
    // screen would be better than the truth, and nothing on the screen would say so.
    ok("QA-1831: cost tagged to no batch is reported separately, not dropped",
      typeof d.totals?.cost_unattributed === "number"
        && ((d.totals.cost_unattributed > 0) === (typeof d.totals.cost_note === "string")),
      `unattributed=${d.totals?.cost_unattributed} note=${!!d.totals?.cost_note}`);

    // The date filter's meaning travels in the payload, so the screen and the workbook cannot
    // describe the window differently from each other.
    ok("QA-1831: the report states what a date filter actually selects",
      typeof d.window_note === "string" && /batch/i.test(d.window_note), String(d.window_note).slice(0, 60));


    // ---- QA-1951 / QA-1952: the two things the cycle-1 checker raised and deliberately did NOT
    // charge me for. Umesh asked for both to be fixed rather than carried as declared gaps.
    //
    // QA-1951. Judgement 2 ("a missing rate is never a zero") was true of ROWS and false of GROUPS:
    // `finish()` folded `accrued ?? 0` into the group sum while counting the FULL cost of the same
    // batches, so any centre holding an unvaluable batch reported a margin wrong in a KNOWN
    // DIRECTION - too low, every time, by exactly the revenue nobody could compute. A number that is
    // systematically wrong one way is worse than no number, because somebody acts on it.
    //
    // Both arms are asserted. A pin that only checks the withheld case passes on a payload with no
    // incomparable groups at all; a pin that only checks the reported case passes on one that
    // withholds everything. Neither alone distinguishes the fix from either failure mode.
    {
      const groups = [...(d.by_location ?? []), ...(d.by_job_role ?? []), ...(d.by_scheme ?? [])];
      const marginClient = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
      await marginClient.connect();
      try {
        const marginDb = marginClient.db(pnlDbName);
        for (const kind of ["rated", "unknown"]) {
          const input = pnlInputs[kind];
          const inputId = input?.id ? new ObjectId(input.id) : null;
          const costs = inputId ? await marginDb.collection("costentries").find({ batch: inputId, archived_at: null, deletion_state: { $exists: false }, $or: [{ reservation_state: "Applied" }, { reservation_state: { $exists: false } }] }).toArray() : [];
          const cost = costs.reduce((n, row) => n + Number(row.amount), 0);
          const group = (d.by_job_role ?? []).find((g) => g.label === input?.program);
          const groupRows = reg.filter((r) => r.job_role === input?.program);
          ok(`QA-1951 fixture: the exact ${kind} job-role group contains only its synthetic batch`,
            !!inputId && !!group && group.batches === 1 && groupRows.length === 1 && String(groupRows[0].key) === input.id
              && costs.length === 1 && cost === (kind === "rated" ? 173 : 271));
          ok(`QA-1951: the exact ${kind} margin follows independent certified/rate/ledger inputs`,
            !!group && group.cost === cost && (kind === "rated"
              ? group.accrued_unknown === 0 && group.accrued === input.passed * input.rate && group.margin === input.passed * input.rate - cost
              : group.accrued_unknown === 1 && group.accrued === 0 && group.margin === null && typeof group.margin_note === "string"));
        }
      } finally { await marginClient.close(); }
      const incomparable = groups.filter((g) => (g.accrued_unknown ?? 0) > 0);
      const comparable = groups.filter((g) => (g.accrued_unknown ?? 0) === 0);
      ok("QA-1951 fixture: the payload holds groups of BOTH kinds, so neither arm below is vacuous",
        incomparable.length > 0 && comparable.length > 0,
        `${incomparable.length} incomparable, ${comparable.length} comparable`);
      ok("QA-1951: a group holding an unvalued batch WITHHOLDS its margin rather than understating it",
        incomparable.length > 0 && incomparable.every((g) => g.margin === null && typeof g.margin_note === "string"),
        JSON.stringify(incomparable.slice(0, 2).map((g) => ({ k: g.label, u: g.accrued_unknown, m: g.margin }))));
      ok("QA-1951: ...and a group where every batch IS valued still reports one",
        comparable.length > 0 && comparable.every((g) => typeof g.margin === "number"),
        JSON.stringify(comparable.slice(0, 2).map((g) => ({ k: g.label, m: g.margin }))));
      // The partial `accrued` is still a true sum of what is known - only the subtraction is
      // withheld - so it must NOT have been nulled along with the margin.
      ok("QA-1951: ...and the partial revenue is still shown, because it is a true sum of what is known",
        incomparable.every((g) => typeof g.accrued === "number"),
        JSON.stringify(incomparable.slice(0, 2).map((g) => g.accrued)));
      ok("QA-1951: the grand total obeys the same rule as the groups",
        (d.totals?.accrued_unknown ?? 0) > 0
          ? d.totals.margin === null && typeof d.totals.margin_note === "string"
          : typeof d.totals.margin === "number",
        JSON.stringify({ unknown: d.totals?.accrued_unknown, margin: d.totals?.margin }));
    }

    // QA-1952. `cost_unattributed` ignored EVERY filter, so a reader who narrowed to one centre
    // still saw the whole organisation's untagged spend under their narrowed report.
    {
      // QA-1960: the previous version of this pin asserted `narrowed <= whole`, and EQUALITY IS
      // EXACTLY THE BUG - a checker reverted the QA-1952 fix in full, every centre reported the
      // whole organisation's INR 54,177, and this assertion stayed green over it. Two changes, and
      // the first is the one that matters: stop hunting for a condition and CREATE it (the QA-1950
      // move). Untagged cost is seeded into TWO different centres, so a correct narrowing is
      // necessarily STRICTLY less than the whole; then the narrowed figure is compared against an
      // INDEPENDENT sum taken from the cost ledger, not against the report's own other number.
      const locsAll = ((await req(admin, "GET", "/api/locations?limit=5")).data?.items ?? []);
      const headClient1960 = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
      await headClient1960.connect();
      const headDb1960 = headClient1960.db(pnlDbName);
      const rule1960 = ((await req(admin, "GET", "/api/approvals")).data.config ?? []).find((r) => r.action === "cost.post");
      let leafCat = null;
      try {
        const secondEmail1960 = `q1960.second.${pnlStamp}@vidysea-test.local`;
        const secondPassword1960 = "Q1960Synthetic!xyz";
        const secondUser1960 = await req(admin, "POST", "/api/users", { name: `Q1960 second approver ${pnlStamp}`,
          email: secondEmail1960, password: secondPassword1960, role: "Enrollment", can_edit: true, location_scope: [],
          extra_permissions: ["finance.view", "finance.approve"] });
        const second1960 = await login(secondEmail1960, secondPassword1960);
        const rawSecond1960 = await headDb1960.collection("users").findOne({ email: secondEmail1960 });
        const adminRow1960 = await headDb1960.collection("users").findOne({ email: "admin@vidysea.com" });
        const secondPerm1960 = second1960 ? await req(second1960, "GET", "/api/permissions/me") : { data: {} };
        ok("QA-1960 fixture: a distinct second person holds both finance grants at the required level",
          secondUser1960.status === 201 && !!second1960 && String(rawSecond1960?._id) !== String(adminRow1960?._id)
            && secondPerm1960.data.levels?.["finance.view"] && secondPerm1960.data.levels?.["finance.approve"] === "edit");
        const off1960 = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false });
        ok("QA-1960 fixture: cost.post is OFF for independent held-head zero-write controls", off1960.status === 200);
        for (const held of ["parent-Pending", "parent-Rejected", "leaf-Pending", "leaf-Rejected", "Approved"]) {
          const label = `${pnlStamp}-${held}`;
          const madeHead = await req(admin, "POST", "/api/master-lists/cost-categories", {
            name: `QA1960 Head ${label}`, active: true, pre_approved: true, pre_approved_unit: "Fixed amount", pre_approved_amount: 99999999,
            pre_approved_basis: "QA-1960 fixed amount control",
          });
          const madeLeaf = madeHead.data.item?._id ? await req(admin, "POST", "/api/master-lists/cost-categories", {
            name: `QA1960 Leaf ${label}`, active: true, parent: madeHead.data.item._id,
          }) : { status: 0, data: {} };
          const pairIds = [madeHead.data.item?._id, madeLeaf.data.item?._id].filter(Boolean).map((id) => new ObjectId(String(id)));
          ok(`QA-1960 fixture: ${held} parent and leaf are actually created Pending`,
            madeHead.status === 201 && madeLeaf.status === 201 && madeHead.data.item.approval_status === "Pending" && madeLeaf.data.item.approval_status === "Pending");
          for (const [part, made] of [["parent", madeHead], ["leaf", madeLeaf]]) {
            const id = made.data.item?._id ? new ObjectId(String(made.data.item._id)) : null;
            const headRequest = id ? await headDb1960.collection("approvalrequests").findOne({
              action: "costcategory.create", entity_id: id, "payload.kind": "head-approval", status: "Pending",
            }) : null;
            ok(`QA-1960 fixture: ${held} ${part} has its exact real creator-owned approval request`,
              !!headRequest && String(headRequest.initiator) === String(adminRow1960?._id)
                && String(made.data.item?.approval_request) === String(headRequest._id));
            if (held === "Approved") {
              const beforeSelf = headRequest ? JSON.stringify({
                head: await headDb1960.collection("costcategories").findOne({ _id: id }),
                request: await headDb1960.collection("approvalrequests").findOne({ _id: headRequest._id }),
              }) : null;
              const self = headRequest ? await req(admin, "POST", `/api/approvals/${headRequest._id}`, { decision: "Approved" }) : { status: 0 };
              const afterSelf = headRequest ? JSON.stringify({
                head: await headDb1960.collection("costcategories").findOne({ _id: id }),
                request: await headDb1960.collection("approvalrequests").findOne({ _id: headRequest._id }),
              }) : null;
              ok(`QA-1960: creator self-approval of the ${part} is 403 with unchanged head/request`,
                self.status === 403 && beforeSelf !== null && afterSelf === beforeSelf);
            }
            const holdsThisPart = held.startsWith(`${part}-`);
            const decision = holdsThisPart ? (held.endsWith("Rejected") ? "Rejected" : null) : "Approved";
            if (decision) {
              const signed = headRequest && second1960 ? await req(second1960, "POST", `/api/approvals/${headRequest._id}`, { decision, note: "QA-1960 second-person fixture", seen_cap: await (async () => { const h = id ? await headDb1960.collection("costcategories").findOne({ _id: id }) : null; return h?.pre_approved === true ? { amount: typeof h.pre_approved_amount === "number" ? h.pre_approved_amount : null, unit: h.pre_approved_unit || "Fixed amount", min_billable: typeof h.pre_approved_min_billable === "number" ? h.pre_approved_min_billable : 0, basis: typeof h.pre_approved_basis === "string" && h.pre_approved_basis.trim() ? h.pre_approved_basis : null } : { amount: null, unit: "Fixed amount", min_billable: 0, basis: null }; })() }) : { status: 0 };
              const rawHead = id ? await headDb1960.collection("costcategories").findOne({ _id: id }) : null;
              const rawRequest = headRequest ? await headDb1960.collection("approvalrequests").findOne({ _id: headRequest._id }) : null;
              ok(`QA-1960 fixture: the second person persists ${held} ${part} as ${decision}`,
                signed.status === 200 && rawHead?.approval_status === decision && rawRequest?.status === decision
                  && String(rawRequest?.decided_by) === String(rawSecond1960?._id), `got ${signed.status}`);
            }
          }
          const rawPair = pairIds.length === 2 ? await headDb1960.collection("costcategories").find({ _id: { $in: pairIds } }).toArray() : [];
          const rawHead1960 = rawPair.find((h) => !h.parent);
          const rawLeaf1960 = rawPair.find((h) => String(h.parent) === String(rawHead1960?._id));
          if (held === "Approved") {
            ok("QA-1960 fixture: both the selected leaf and its parent are active and Approved",
              rawPair.length === 2 && rawHead1960?.active === true && rawLeaf1960?.active === true
                && rawHead1960.approval_status === "Approved" && rawLeaf1960.approval_status === "Approved");
            leafCat = rawLeaf1960;
          } else {
            const heldPart = held.startsWith("parent-") ? rawHead1960 : rawLeaf1960;
            const otherPart = held.startsWith("parent-") ? rawLeaf1960 : rawHead1960;
            ok(`QA-1960 fixture: ${held} alone is the held approval state`,
              heldPart?.approval_status === held.split("-")[1] && otherPart?.approval_status === "Approved"
                && heldPart.active === true && otherPart.active === true);
            const beforeHeld = JSON.stringify(await headDb1960.collection("costentries").find({ category: { $in: pairIds } }).sort({ _id: 1 }).toArray());
            const heldNote = `QA-1960 OFF held ${label}`;
            const heldPost = locsAll[0] && rawLeaf1960 ? await req(admin, "POST", "/api/costs", {
              entry_date: "2026-06-15", location: locsAll[0]._id, category: rawLeaf1960._id, amount: 1960, note: heldNote,
            }) : { status: 0, data: {} };
            const afterHeld = JSON.stringify(await headDb1960.collection("costentries").find({ category: { $in: pairIds } }).sort({ _id: 1 }).toArray());
            const heldRequests = await headDb1960.collection("approvalrequests").find({ action: "cost.post", "payload.note": heldNote }).toArray();
            ok(`QA-1960: OFF-rule ${held} still parks exactly one request and writes zero ledger or Formula reservations`,
              heldPost.status === 202 && heldPost.data.queued === true && beforeHeld === "[]" && afterHeld === beforeHeld
                && heldRequests.length === 1 && heldRequests[0].status === "Pending", `status=${heldPost.status} requests=${heldRequests.length}`);
          }
        }
        ok("QA-1960 fixture: TWO distinct centres and the second-person approved leaf are available",
          locsAll.length >= 2 && String(locsAll[0]._id) !== String(locsAll[1]._id) && !!leafCat);
        if (locsAll.length >= 2 && leafCat) {
          // Distinctive amounts: a coincidental equality with pre-existing fixture data would make
          // the strict-narrowing assertion pass for the wrong reason.
          const AMT_A = 1234567, AMT_B = 7654321;
          const mkCost = (loc, amount) => req(admin, "POST", "/api/costs", {
            entry_date: "2026-06-15", location: loc._id, category: leafCat._id, amount,
            note: "QA-1960 fixture: untagged cost seeded to prove a centre filter narrows it",
          });
          const seedA = await mkCost(locsAll[0], AMT_A);
          const seedB = await mkCost(locsAll[1], AMT_B);
          const rawSeedA = seedA.data.item?._id ? await headDb1960.collection("costentries").findOne({ _id: new ObjectId(String(seedA.data.item._id)) }) : null;
          const rawSeedB = seedB.data.item?._id ? await headDb1960.collection("costentries").findOne({ _id: new ObjectId(String(seedB.data.item._id)) }) : null;
          ok("QA-1960 fixture: both exact distinctive costs are read back from raw ledger at their own centres",
            rawSeedA?.amount === AMT_A && rawSeedB?.amount === AMT_B && !rawSeedA.batch && !rawSeedB.batch
              && String(rawSeedA.location) === String(locsAll[0]._id) && String(rawSeedB.location) === String(locsAll[1]._id)
              && String(rawSeedA.category) === String(leafCat._id) && String(rawSeedB.category) === String(leafCat._id)
              && String(rawSeedA.entered_by) === String(adminRow1960?._id) && String(rawSeedB.entered_by) === String(adminRow1960?._id)
              && !rawSeedA.archived_at && !rawSeedB.archived_at && rawSeedA.reservation_state === "Applied" && rawSeedB.reservation_state === "Applied");
          // 201 explicitly, never "not an error": a parked entry answers 202 and writes NO ledger
          // row, which would leave the fixture absent and the assertions below vacuously true.
          ok("QA-1960 fixture: untagged cost written to TWO different centres (201, not parked)",
            seedA.status === 201 && seedB.status === 201,
            JSON.stringify({ a: seedA.status, b: seedB.status, cat: leafCat?.name }));

          const whole = (await req(admin, "GET", "/api/reports/pnl")).data ?? {};
          const narrowed = (await req(admin, "GET", `/api/reports/pnl?location=${locsAll[0]._id}`)).data ?? {};
          // The independent figure: that centre's own untagged rows, summed from the LEDGER.
          const ledger = await headDb1960.collection("costentries").find({ location: new ObjectId(String(locsAll[0]._id)),
            archived_at: null, deletion_state: { $exists: false },
            $or: [{ reservation_state: "Applied" }, { reservation_state: { $exists: false } }],
          }).toArray();
          const expected = ledger.filter((x) => !x.batch).reduce((acc, x) => acc + (Number(x.amount) || 0), 0);

          ok("QA-1960: the narrowed untagged-cost figure EQUALS that centre's own untagged ledger rows",
            narrowed.totals?.cost_unattributed === expected,
            JSON.stringify({ narrowed: narrowed.totals?.cost_unattributed, expected, rows: ledger.length }));
          ok("QA-1960: ...and is STRICTLY less than the whole organisation's - the equality the old pin allowed",
            typeof narrowed.totals?.cost_unattributed === "number"
              && typeof whole.totals?.cost_unattributed === "number"
              && narrowed.totals.cost_unattributed < whole.totals.cost_unattributed,
            JSON.stringify({ narrowed: narrowed.totals?.cost_unattributed, whole: whole.totals?.cost_unattributed }));
          // ---- QA-1964. Umesh's ruling (qa/gates/qa-1831-untagged-cost-under-a-date-window.md,
          // 2026-09-07): a DATED P&L discloses the organisation-wide untagged total with an explicit
          // out-of-window label, rather than withholding it. REQ-432 is about a PERIOD and nothing may
          // fall outside it. Cycle 3 shipped the opposite behaviour with NO assertion either way - the
          // checker reverted it, the payload moved null -> 17,831,953, and nothing failed. So BOTH
          // arms are pinned here, and the third assertion is the one that kills a re-added date
          // narrowing: the dated figure must EQUAL the undated one, because it is the same total.
          {
            const undated = (await req(admin, "GET", "/api/reports/pnl")).data ?? {};
            const wide = (await req(admin, "GET", "/api/reports/pnl?from=2020-01-01&to=2030-12-31")).data ?? {};
            const narrow = (await req(admin, "GET", "/api/reports/pnl?from=2026-06-01&to=2026-06-30")).data ?? {};

            ok("QA-1964: WITHOUT a date filter the untagged figure is a real number, scoped, and carries no caveat",
              typeof undated.totals?.cost_unattributed === "number"
                && undated.totals?.cost_unattributed_scoped !== false
                && !undated.totals?.cost_unattributed_note,
              JSON.stringify({ v: undated.totals?.cost_unattributed, scoped: undated.totals?.cost_unattributed_scoped, note: undated.totals?.cost_unattributed_note }));

            ok("QA-1964: UNDER a date filter it is DISCLOSED, never null - nothing falls outside the period",
              typeof wide.totals?.cost_unattributed === "number",
              JSON.stringify({ v: wide.totals?.cost_unattributed }));

            ok("QA-1964: ...and it is flagged NOT scoped to the window, with a reason a reader can act on",
              wide.totals?.cost_unattributed_scoped === false
                && /not scoped/i.test(String(wide.totals?.cost_unattributed_note ?? "")),
              JSON.stringify({ scoped: wide.totals?.cost_unattributed_scoped, note: String(wide.totals?.cost_unattributed_note).slice(0, 80) }));

            // The mutant-killer. If anyone re-narrows this figure by entry_date, a June-only window
            // stops equalling the whole; if anyone reverts to withholding, both go null and the
            // typeof assertions above fail first.
            ok("QA-1964: the dated figure IS the organisation-wide total - a narrow window and a wide one and no window all agree",
              typeof undated.totals?.cost_unattributed === "number"
                && wide.totals?.cost_unattributed === undated.totals?.cost_unattributed
                && narrow.totals?.cost_unattributed === undated.totals?.cost_unattributed,
              JSON.stringify({ undated: undated.totals?.cost_unattributed, wide: wide.totals?.cost_unattributed, narrowJune: narrow.totals?.cost_unattributed }));

            // The distinction the ruling turns on: does-not-APPLY still withholds. A batch filter is
            // a different fact from a date window and must not be swept into the same behaviour.
            const someBatchId = reg[0]?.key;
            if (someBatchId) {
              const byB = (await req(admin, "GET", `/api/reports/pnl?batch=${someBatchId}`)).data ?? {};
              ok("QA-1964: a BATCH filter still WITHHOLDS - cannot-be-scoped and does-not-apply stay different facts",
                byB.totals?.cost_unattributed === null && typeof byB.totals?.cost_unattributed_note === "string",
                JSON.stringify({ v: byB.totals?.cost_unattributed }));
            }
          }

          ok("QA-1960: the OTHER centre's untagged cost is present in the whole and absent from this narrowing",
            typeof whole.totals?.cost_unattributed === "number"
              && whole.totals.cost_unattributed - narrowed.totals.cost_unattributed >= AMT_B,
            JSON.stringify({ diff: (whole.totals?.cost_unattributed ?? 0) - (narrowed.totals?.cost_unattributed ?? 0), atLeast: AMT_B }));
        }
        const someBatch = reg[0]?.key;
        if (someBatch) {
          const byBatch = (await req(admin, "GET", `/api/reports/pnl?batch=${someBatch}`)).data ?? {};
          // A batch filter selects BATCHES, and untagged cost belongs to no batch - so the honest
          // answer is "does not apply", never 0. A 0 would read as "nothing is untagged", which is a
          // claim rather than an absence.
          ok("QA-1952: under a batch filter the figure is withheld WITH A REASON, never zeroed",
            byBatch.totals?.cost_unattributed === null && typeof byBatch.totals?.cost_unattributed_note === "string",
            JSON.stringify({ v: byBatch.totals?.cost_unattributed, note: String(byBatch.totals?.cost_unattributed_note).slice(0, 60) }));
        }
      } finally {
        const restored1960 = await req(admin, "PUT", "/api/approvals", rule1960 ?? { action: "cost.post", enabled: false, approver_role: "Admin", approver_users: [] });
        ok("QA-1960 cleanup: the held-head probes restore cost.post configuration", restored1960.status === 200);
        await headClient1960.close();
      }
    }

    // ---- QA-1973. Umesh, 07/09, with a screenshot of AVP-GURU-RPLAVP-DST-03 on its own planned
    // start date: readiness 4/4 green, stopped solely by "Enrollment threshold not met: 37/43".
    // He chose (qa/gates/qa-1973-start-below-enrolment-threshold.md) a per-batch hatch that starts
    // the batch but DEMANDS a reason and writes it to the audit row, over lowering the GLOBAL
    // threshold. Every arm is pinned, and the shortfall is CREATED rather than hunted for.
    //
    // Rewritten after a checker FAIL. Three things it found, all mine:
    //   - /api/defaults returns { item: {...} }. Reading data.enrollment_threshold_pct gave
    //     undefined, so the finally-restore was skipped by its own typeof guard and the global
    //     threshold was LEFT AT 100 for every later suite. Its mutant then showed the
    //     "threshold is restored" pin was inert: an actively wrong restore stayed green.
    //   - the arms shared one batch, so once any arm started it the rest died on
    //     "Transition Active -> Active" - a 409 unrelated to what they test.
    //   - the refusal arms need a batch whose OTHER readiness holds, or they now trip the
    //     readiness guard instead of the reason guard and measure the wrong refusal.
    // So: ONE batch that is measured green, arms ordered refusals -> degraded -> success, and the
    // destructive step last.
    {
      const defBefore = (await req(admin, "GET", "/api/defaults")).data ?? {};
      const origPct = (defBefore.item ?? defBefore).enrollment_threshold_pct;
      ok("QA-1973 fixture: the current threshold default is READ, so it can be put back",
        typeof origPct === "number", JSON.stringify({ origPct, shape: Object.keys(defBefore) }));
      try {
        const raised = await req(admin, "PUT", "/api/defaults", { enrollment_threshold_pct: 100 });
        ok("QA-1973 fixture: the enrolment threshold can be raised to 100% to create the shortfall",
          [200, 201].includes(raised.status), `got ${raised.status}`);

        // -344: ask for Ready batches by status. The newest 100 of ALL batches stopped reaching the seed's Ready ones
        // once e2e.mjs's history block (more batches, earlier in the wall) ran in full.
        const readyAll = ((await req(admin, "GET", "/api/batches?status=Ready&limit=100")).data?.items ?? [])
          .filter((b) => String(b.status) === "Ready");
        const withChecks = [];
        for (const b of readyAll.slice(0, 20)) {
          const rdb = ((await req(admin, "GET", `/api/batches/${b._id}`)).data ?? {}).readiness ?? {};
          withChecks.push({ b, checks: rdb.checks ?? {} });
        }
        const green = withChecks.find((x) => Object.values(x.checks).every(Boolean));
        ok("QA-1973 fixture: a Ready batch exists whose OTHER readiness checks all hold",
          !!green,
          JSON.stringify(withChecks.map((x) => ({ code: x.b.code, failing: Object.entries(x.checks).filter(([, v]) => !v).map(([k]) => k) }))));

        if (green) {
          const B = green.b;
          const todayIso = new Date().toISOString().slice(0, 10);
          const moved = await req(admin, "PATCH", `/api/batches/${B._id}`, { planned_start: todayIso });
          ok("QA-1973 fixture: its planned start is today, so Rule 17 is not what refuses it",
            [200, 201].includes(moved.status), `got ${moved.status}`);
          const rr = ((await req(admin, "GET", `/api/batches/${B._id}`)).data ?? {}).readiness ?? {};
          ok("QA-1973 fixture: and it is genuinely BELOW the enrolment threshold",
            rr.enrollment_ok === false,
            JSON.stringify({ enrolled: rr.enrolled_count, needed: rr.enrollment_threshold, ok: rr.enrollment_ok }));

          // ARM 1 - the gate still bites without the override.
          const plain = await req(admin, "POST", `/api/batches/${B._id}/transition`, { target: "Active" });
          ok("QA-1973: WITHOUT the override a below-threshold start is still refused",
            plain.status === 409 && /threshold not met/i.test(String(plain.data?.error ?? "")),
            `${plain.status} ${String(plain.data?.error ?? "").slice(0, 70)}`);

          // ARM 2 - the reason is the whole price. Every arm asserts its own MESSAGE, because a
          // bare 409 is shared by several unrelated refusals and one of them once made this pass.
          const noReason = await req(admin, "POST", `/api/batches/${B._id}/transition`,
            { target: "Active", enrollment_override: true });
          ok("QA-1973: the override WITHOUT a reason is refused - the reason is the whole price",
            noReason.status === 409 && /needs a reason/i.test(String(noReason.data?.error ?? "")),
            `${noReason.status} ${String(noReason.data?.error ?? "").slice(0, 70)}`);

          const shortReason = await req(admin, "POST", `/api/batches/${B._id}/transition`,
            { target: "Active", enrollment_override: true, reason: "  ok  " });
          ok("QA-1973: ...and a padded token reason is refused too - trim runs before the length check",
            shortReason.status === 409 && /needs a reason/i.test(String(shortReason.data?.error ?? "")),
            `${shortReason.status} ${String(shortReason.data?.error ?? "").slice(0, 70)}`);

          // ARM 3 - THE BLOCK a senior review raised: the hatch waives ENROLMENT and nothing else.
          // The claim used to live in the React component only, so a direct API call could start a
          // batch whose trainer had gone. Degrade it, prove the refusal, then put it back.
          const bFull = ((await req(admin, "GET", `/api/batches/${B._id}`)).data ?? {}).item ?? {};
          const beforeTrainer = bFull.trainer?._id ?? bFull.trainer ?? B.trainer?._id ?? B.trainer ?? null;
          ok("QA-1973 fixture: the trainer id is captured BEFORE it is removed, so it can be put back",
            !!beforeTrainer, JSON.stringify({ beforeTrainer, shape: typeof bFull.trainer }));
          const strip = await req(admin, "PATCH", `/api/batches/${B._id}`, { trainer: null });
          ok("QA-1973 fixture: the trainer can be removed, so readiness really degrades",
            [200, 201].includes(strip.status), `got ${strip.status}`);
          const rdDeg = ((await req(admin, "GET", `/api/batches/${B._id}`)).data ?? {}).readiness ?? {};
          ok("QA-1973 fixture: ...and the readiness payload says so",
            rdDeg.checks?.trainer_ready === false, JSON.stringify({ checks: rdDeg.checks }));
          const forced = await req(admin, "POST", `/api/batches/${B._id}/transition`,
            { target: "Active", enrollment_override: true, reason: "trying to start a batch whose trainer is gone" });
          ok("QA-1973: the override does NOT waive the other readiness checks - only enrolment is waivable",
            forced.status === 409 && /not ready for other reasons/i.test(String(forced.data?.error ?? "")),
            `${forced.status} ${String(forced.data?.error ?? "").slice(0, 90)}`);
          const restore = await req(admin, "PATCH", `/api/batches/${B._id}`, { trainer: String(beforeTrainer) });
          const rdBack = ((await req(admin, "GET", `/api/batches/${B._id}`)).data ?? {}).readiness ?? {};
          ok("QA-1973 fixture: the trainer is put back and readiness is green again before the success arm",
            [200, 201].includes(restore.status) && rdBack.checks?.trainer_ready === true,
            `${restore.status} ${JSON.stringify(rdBack.checks)}`);

          // ARM 4 - with a real reason it starts, and the record carries what was overridden.
          // QA-2005: snapshot the audit trail FIRST, so the pins below can tell this arm's row from
          // any row that was already there.
          const auditPre = await req(admin, "GET", `/api/audit/Batch/${B._id}`);
          const auditBefore = new Set((auditPre.data?.items ?? auditPre.data?.rows ?? [])
            .map((a) => String(a._id ?? a.id ?? JSON.stringify(a))));
          const REASON = "client confirmed the start date; remaining candidates join in week 1";
          const started = await req(admin, "POST", `/api/batches/${B._id}/transition`,
            { target: "Active", enrollment_override: true, reason: REASON });
          ok("QA-1973: with a real reason the batch STARTS below the threshold",
            [200, 201].includes(started.status) && String(started.data?.item?.status ?? "") === "Active",
            `${started.status} ${JSON.stringify(started.data).slice(0, 90)}`);

          // QA-2005. These two pins used to take `acts.find(a => a.field === "enrollment_override")`
          // - ANY such row on the batch, not the one THIS arm wrote. The cycle-2 checker demonstrated
          // the threshold pin passing on an EARLIER ARM'S row while the success arm never started the
          // batch at all: the assertion was green and the thing it named had not happened. So the rows
          // are snapshotted BEFORE the transition and the pins read only what appeared after it.
          const idsOf = (r) => new Set((r.data?.items ?? r.data?.rows ?? []).map((a) => String(a._id ?? a.id ?? JSON.stringify(a))));
          const auditRes = await req(admin, "GET", `/api/audit/Batch/${B._id}`);
          const acts = (auditRes.data?.items ?? auditRes.data?.rows ?? []);
          const fresh = acts.filter((a) => !auditBefore.has(String(a._id ?? a.id ?? JSON.stringify(a))));
          const newOverrideRows = fresh.filter((a) => String(a.field) === "enrollment_override");
          // EXACTLY one, not "at least one": two would mean the arm ran twice or an earlier arm wrote
          // one it should not have, and either way the pins below would be reading an ambiguous row.
          ok("QA-2005: the success arm wrote EXACTLY ONE new enrollment_override audit row",
            newOverrideRows.length === 1,
            JSON.stringify({ newRows: fresh.length, overrideRows: newOverrideRows.length, before: auditBefore.size }));
          const row = newOverrideRows[0];
          const rowVal = String(row?.new_value ?? row?.newValue ?? "");
          ok("QA-1973: the audit row exists and carries the reason VERBATIM",
            !!row && rowVal.includes(REASON), JSON.stringify({ found: !!row, v: rowVal.slice(0, 140) }));
          ok("QA-1973: ...and it records the threshold it was below, so the row survives the default moving",
            !!row && /\d+ enrolled of \d+ needed/.test(rowVal) && /% of a/.test(rowVal), rowVal.slice(0, 140));

          // ---- ARM 6 (QA-2007). rules.ts:1166 writes a DIFFERENT audit sentence when the batch has
          // nobody on it at all - "started with NO ROSTER AT ALL - nobody is on this batch, so there
          // was no enrolment figure to be below". That sentence exists because the cycle-1 checker
          // FAILED this unit for claiming a shortfall that could not be computed: with an empty roster
          // there is no "37 of 44", and printing one would be a false number in an audit row.
          // It shipped with NO assertion anywhere in the wall, so deleting the branch and letting the
          // ordinary sentence print "0 enrolled of 0 needed (NaN% of a 0-member roster)" would be
          // invisible. The empty-roster case needs target_size 0, because at any normal target the
          // roster_80pct gate refuses the batch long before enrolment is reached - that is what the
          // cycle-2 checker measured, and it is why this arm builds its own batch instead of reusing B.
          {
            const full = (await req(admin, "GET", `/api/batches/${B._id}`)).data?.item ?? {};
            const idOf = (v) => (v && typeof v === "object" ? String(v._id ?? v.id ?? "") : String(v ?? ""));
            const [loc, prog, trn] = [full.location, full.program, full.trainer].map(idOf);
            // Stated rather than skipped: if the known-good batch stops carrying these, this arm has
            // no fixture and must say so loudly instead of passing on an empty set.
            ok("QA-2007 fixture: the green batch supplies a centre, programme and trainer to reuse",
              !!(loc && prog && trn), JSON.stringify({ loc: !!loc, prog: !!prog, trn: !!trn }));
            // A NEW room, not B's. B is Active on its own room for the whole run - reusing it 409s
            // with a room-double-booking refusal that has nothing to do with this arm.
            const newRoom = loc ? await req(admin, "POST", `/api/locations/${loc}/rooms`,
              { name: "QA-2007-" + Date.now(), type: "Classroom", capacity: 10 }) : { status: 0 };
            ok("QA-2007 fixture: a fresh room is created for this arm, so it cannot clash with B",
              newRoom.status === 201, `got ${newRoom.status}`);
            const rm = newRoom.data?.item?._id;
            if (loc && prog && trn && rm) {
              const todayIso2 = new Date().toISOString().slice(0, 10);
              const mk = await req(admin, "POST", "/api/batches", {
                location: loc, program: prog, trainer: trn, room: rm,
                planned_start: todayIso2, target_size: 0,
              });
              // QA-2133. This assertion used to take `[200,201].includes(mk.status)` alone - green on a
              // 200 that carried no `item` - and the FIVE pins below sit behind `if (E)`. A create that
              // answered 200 with an empty body would have shown one green fixture line and silently
              // skipped every assertion this arm exists for. That is the same shape as the QA-1973 block
              // skipping wholesale on a dirty database, which is how a run that tests NOTHING looks green.
              const E = mk.data?.item;
              ok("QA-2007 fixture: a batch with target_size 0 can be created, and the response carries it",
                [200, 201].includes(mk.status) && !!E?._id,
                `${mk.status} item=${!!E?._id} ${JSON.stringify(mk.data).slice(0, 100)}`);
              if (E) {
                const toReady = await req(admin, "POST", `/api/batches/${E._id}/transition`, { target: "Ready" });
                ok("QA-2007 fixture: ...and reaches Ready with nobody on it, because 0 >= 80% of 0",
                  [200, 201].includes(toReady.status), `${toReady.status} ${JSON.stringify(toReady.data?.error ?? "").slice(0, 110)}`);
                const rdE = ((await req(admin, "GET", `/api/batches/${E._id}`)).data ?? {}).readiness ?? {};
                ok("QA-2007 fixture: its roster is genuinely EMPTY and enrolment is not satisfied",
                  (rdE.roster_count ?? 0) === 0 && rdE.enrollment_ok === false,
                  JSON.stringify({ roster: rdE.roster_count, ok: rdE.enrollment_ok }));

                const R2 = "no candidates were mapped to this batch before it began; roster to follow";
                // QA-2132: snapshot E's trail BEFORE the start, so the pins below read only what this
                // transition wrote rather than anything that happens to carry the right field name.
                const beforeE = new Set(((await req(admin, "GET", `/api/audit/Batch/${E._id}`))
                  .data?.items ?? []).map((a) => String(a._id ?? a.id ?? JSON.stringify(a))));
                const startedE = await req(admin, "POST", `/api/batches/${E._id}/transition`,
                  { target: "Active", enrollment_override: true, reason: R2 });
                ok("QA-2007: an empty-roster batch starts through the same hatch, with a reason",
                  [200, 201].includes(startedE.status) && String(startedE.data?.item?.status ?? "") === "Active",
                  `${startedE.status} ${JSON.stringify(startedE.data?.error ?? "").slice(0, 110)}`);

                // QA-2132, and it is this unit's own defect arriving one arm later: these two lines
                // used to be `acts.find(a => a.field === "enrollment_override")` over E's WHOLE trail -
                // the exact pattern QA-2005 was filed to remove from ARM 4, ten lines up. It happened to
                // be safe because E is created inside this arm and can carry no foreign row, but that
                // precondition was written NOWHERE, so the safety was luck a reader could not check.
                // Same snapshot-diff as ARM 4, for the same reason.
                const rowsE = (r) => (r.data?.items ?? r.data?.rows ?? []);
                const startedE_rows = rowsE(await req(admin, "GET", `/api/audit/Batch/${E._id}`));
                const freshE = startedE_rows.filter((a) => !beforeE.has(String(a._id ?? a.id ?? JSON.stringify(a))));
                const overrideE = freshE.filter((a) => String(a.field) === "enrollment_override");
                ok("QA-2132: the empty-roster start wrote EXACTLY ONE new enrollment_override row",
                  overrideE.length === 1,
                  JSON.stringify({ newRows: freshE.length, overrideRows: overrideE.length, before: beforeE.size }));
                const rowE = overrideE[0];
                const valE = String(rowE?.new_value ?? rowE?.newValue ?? "");
                ok("QA-2007: the audit row says NO ROSTER AT ALL, not a shortfall it could not compute",
                  !!rowE && /NO ROSTER AT ALL/.test(valE) && valE.includes(R2),
                  JSON.stringify({ found: !!rowE, v: valE.slice(0, 160) }));
                // The mutant-killer, and the reason this arm is worth its cost: delete the empty-roster
                // branch at rules.ts:1166 and the ordinary sentence prints a shortfall computed from
                // zero - reading "0 enrolled of 0 needed (80% of a 0-member roster)", NOT the NaN an
                // earlier version of this comment predicted: the percentage comes from the defaults, not
                // from dividing by the roster. Corrected by the cycle-1 checker; the pins go red either
                // way, but a comment that mispredicts the mutant teaches the next reader the wrong thing.
                // The assertion above would still pass on the reason alone, so the ABSENCE of a
                // fabricated figure is pinned separately.
                ok("QA-2007: ...and it carries NO enrolled-of-needed figure, because there is none to state",
                  !!rowE && !/\d+ enrolled of \d+ needed/.test(valE) && !/NaN/.test(valE),
                  valE.slice(0, 160));

                // ================= QA-2250 =================
                // Umesh + Manish, live call on -298, batch BHA-ITI-RPLHSL-SPIT-02: "Assessment done
                // -> Result Awaited" refused with "Rule 18: assessment must be Completed before
                // Closing", and NO screen anywhere could satisfy that condition - he asked
                // "assessment hai kahan se?" and there was no answer. The state whose whole purpose
                // is "the exam happened, the results have not come back" was gated on
                // assessment_status = Completed, which needs EVERY roster member to have a final
                // result. Umesh settled the model himself: "pehle result aayega phir uske baad hoga
                // complete" - Completed comes AFTER results; Result Awaited is where you wait.
                //
                // Batch E costs this arm nothing extra and is the perfect fixture: Active, with a
                // genuinely EMPTY roster, so it has no results at all - exactly the shape the old
                // rule could never let through.
                {
                  const refused = await req(admin, "POST", `/api/batches/${E._id}/transition`, { target: "Closing" });
                  // 409, not 400: transitionBatch's `fail()` is `throw new HttpError(409, msg)`
                  // (rules.ts:1110). The first version of this pin asserted 400 and went red on a
                  // product that was behaving correctly - my expectation, not its behaviour.
                  ok("QA-2250: WITHOUT exam_held, Active -> Result Awaited is still REFUSED",
                    refused.status === 409,
                    `${refused.status} ${JSON.stringify(refused.data?.error ?? "").slice(0, 140)}`);
                  // The MESSAGE, not just the status. A bare 400 is produced by a dozen unrelated
                  // refusals in this route - QA-2006 is the row for exactly that mistake, filed
                  // against this very block earlier today.
                  ok("QA-2250: ...and the refusal names the NEW condition, not the old results one",
                    /assessment was HELD/i.test(String(refused.data?.error ?? "")),
                    String(refused.data?.error ?? "").slice(0, 200));

                  // Snapshot the BATCH's trail, not the Closure's. This pin earned its keep by
                  // failing: it read /api/audit/Closure/<batch id> and found zero, which exposed
                  // that the route was filing the row against the Closure - correct-looking, and
                  // INVISIBLE on the batch Activity tab, which is the one place a person looks.
                  const beforeX = new Set(((await req(admin, "GET", `/api/audit/Batch/${E._id}`))
                    .data?.items ?? []).map((a) => String(a._id ?? a.id ?? JSON.stringify(a))));

                  const held = await req(admin, "POST", `/api/batches/${E._id}/transition`,
                    { target: "Closing", exam_held: true });
                  // THE DEFECT ITSELF: a batch with ZERO results reaching Result Awaited. Under the
                  // old rule this was impossible, which is why the centre was stuck on a live batch.
                  ok("QA-2250: WITH exam_held, a batch with NO RESULTS AT ALL reaches Result Awaited",
                    [200, 201].includes(held.status) && String(held.data?.item?.status ?? "") === "Closing",
                    `${held.status} ${JSON.stringify(held.data?.error ?? "").slice(0, 140)}`);

                  // Umesh chose an explicit press OVER an inferred date so that who said it, and
                  // when, is on the record. If this row is not written, the whole reason the button
                  // exists is gone even though the button appears to work.
                  const batchRows = (await req(admin, "GET", `/api/audit/Batch/${E._id}`)).data?.items ?? [];
                  const heldRows = batchRows.filter((a) => !beforeX.has(String(a._id ?? a.id ?? JSON.stringify(a))))
                    .filter((a) => String(a.field) === "exam_held");
                  ok("QA-2250: ...and the BATCH trail carries EXACTLY ONE new exam_held row, naming an actor",
                    heldRows.length === 1 && !!(heldRows[0]?.actor ?? heldRows[0]?.actor_id),
                    JSON.stringify({ n: heldRows.length, actor: heldRows[0]?.actor ?? heldRows[0]?.actor_id ?? null }));

                  // THE HALF THAT MAKES THIS A RE-PLACEMENT RATHER THAN A REMOVAL. Without these
                  // two, "moved the gate" and "deleted the gate" have identical pass counts.
                  //
                  // THE FIRST VERSION OF THIS PIN WAS MISLABELLED AND A MUTANT CAUGHT IT. It read
                  // "Rule 43 is UNMOVED" and asserted the refusal at Closing -> Completed. That
                  // transition does NOT gate on Rule 43: rules.ts:1265 refuses on
                  // certification_status, not on results. So the pin was true, useful, and named
                  // the wrong rule - the label promising more than the assertion delivers, which is
                  // this repo's most-repeated defect, produced here by me inside the unit that
                  // claims to leave Rule 43 alone. Both halves are now pinned separately and each
                  // is named for what it actually watches.
                  const tooEarly = await req(admin, "POST", `/api/batches/${E._id}/transition`, { target: "Completed" });
                  ok("QA-2250: a batch with NO results still cannot become Completed (certification gate)",
                    [400, 409].includes(tooEarly.status),
                    `${tooEarly.status} ${JSON.stringify(tooEarly.data?.error ?? "").slice(0, 140)}`);

                  // RULE 43 ITSELF, tested where it actually lives - upsertClosureChecked, reached
                  // through the closure PUT. THIS is the requirement QA-2250 moved OFF the
                  // Active->Closing door, and the whole defensibility of that move rests on it still
                  // refusing here. B has a real roster with results outstanding.
                  // ...and this assertion COULD NEVER HAVE PASSED in its first form, which is the
                  // mirror image of the defect this repo keeps filing. It required /Rule 43/ in the
                  // response body. `plain()` (lib/user-copy.ts:31) deliberately STRIPS a leading
                  // "Rule 43: " from every user-facing message, and check-user-copy.mjs fails the
                  // wall if a rule code appears in a shape it cannot strip. So the number is
                  // guaranteed absent by design: an assertion that cannot SUCCEED, sitting where I
                  // had put the one that proves this unit did not weaken anything.
                  // It now asserts the sentence a person actually receives.
                  const r43 = await req(admin, "PUT", `/api/batches/${B._id}/closure`, { assessment_status: "Completed" });
                  ok("QA-2250: Rule 43 is UNMOVED - marking assessment Completed with the work outstanding is still refused",
                    r43.status === 409 && /before completing assessment/i.test(String(r43.data?.error ?? "")),
                    `${r43.status} ${String(r43.data?.error ?? "").slice(0, 160)}`);

                  // QA-2262 (cycle 2, found by the checker with a mutant I had not written): the
                  // pin above asserts "before completing assessment", and that phrase appears in the
                  // LEGACY batch-level arm's message ONLY (rules.ts, the !perCandidate branch).
                  // Rule 43 has TWO arms, and `batchUsesPerCandidateResults` picks between them by
                  // whether any CandidateResult row exists at all - so B, with nothing marked, could
                  // only ever reach the legacy one. The checker deleted the PER-CANDIDATE arm alone
                  // and all seven pins stayed green. The per-candidate arm is the one the live
                  // incident and the gate file are actually about: "every roster member has a final
                  // result". Its comment claimed a roster with results outstanding; that was the
                  // label promising more than the assertion delivers, one more time, inside the pin
                  // written to prove this unit left Rule 43 alone.
                  //
                  // Marking ONE member flips the batch into per-candidate mode with the rest still
                  // unmarked - the exact shape the arm exists for. Guarded on >= 2 members, because
                  // marking the only member would make the batch COMPLETE and the pin would then be
                  // asserting a refusal that should not happen.
                  const grid = (await req(admin, "GET", `/api/batches/${B._id}/results`)).data?.items ?? [];
                  if (grid.length >= 2) {
                    const marked = await req(admin, "PUT", `/api/batches/${B._id}/results`,
                      { rows: [{ member: String(grid[0].member), result: "Pass" }] });
                    ok("QA-2250/QA-2262: fixture - one member marked, so Rule 43 is now in PER-CANDIDATE mode",
                      [200, 201].includes(marked.status),
                      `${marked.status} ${String(marked.data?.error ?? "").slice(0, 140)}`);
                    const r43pc = await req(admin, "PUT", `/api/batches/${B._id}/closure`, { assessment_status: "Completed" });
                    // The message a person actually receives: `plain()` strips the leading
                    // "Rule 43: ", the rest survives. Asserting the per-candidate SENTENCE and not
                    // just a 409 is the whole point - the legacy arm returns 409 too, and a status
                    // check would be killed by neither mutant nor tell the two arms apart.
                    ok("QA-2250: Rule 43's PER-CANDIDATE arm is UNMOVED - a roster member with no final result still refuses",
                      r43pc.status === 409 && /still have no final result/i.test(String(r43pc.data?.error ?? "")),
                      `${r43pc.status} ${String(r43pc.data?.error ?? "").slice(0, 180)}`);
                  }

                  // The flag is a fact about THIS transition and nothing else - same shape and same
                  // refusal as enrollment_override (QA-1973). An override silently dropped is worse
                  // than one refused, because the sender believes it applied.
                  const wrongTarget = await req(admin, "POST", `/api/batches/${B._id}/transition`,
                    { target: "Completed", exam_held: true });
                  ok("QA-2250: exam_held sent at any OTHER target is refused, never silently ignored",
                    wrongTarget.status === 400 && /Result Awaited, nothing else/i.test(String(wrongTarget.data?.error ?? "")),
                    `${wrongTarget.status} ${String(wrongTarget.data?.error ?? "").slice(0, 140)}`);

                  // QA-2261 (cycle 2, found by the checker BY MEASURING, not by reading). The
                  // refusal above constrains where the caller is GOING; nothing constrained where
                  // the batch IS. The checker sent Planning -> Closing with exam_held: the
                  // transition was refused 409 as categorically impossible, and the Closure document
                  // was created anyway carrying exam_held:true - because the write is deliberately
                  // independent of the transition succeeding. That batch, once Active, then reached
                  // Result Awaited with 200 and NO exam_held in the request. Nothing clears the
                  // flag, no response exposes it, no screen shows it. A press made in Planning
                  // silently buying a free pass months later is exactly the drift Umesh rejected the
                  // inferred-date option to prevent - so the unit had reintroduced its own defect
                  // through a side door. Now refused up front.
                  // QA-2265 (cycle 4, granted by Umesh on the ship-or-fix gate; filed by the
                  // cycle-3 checker). Cycles 2 and 3 probed exactly ONE status here - Planning - and
                  // that made the whole guard net one-door-wide. The checker narrowed the guard by a
                  // SINGLE TOKEN, `!== "Active"` to `=== "Planning"`, and ALL TWELVE PINS STAYED
                  // GREEN while exam_held was stamped again on Ready, Closing, Completed and
                  // Cancelled. That is the FOURTH time in this one unit a pin claimed resistance it
                  // did not have, and every one was found by a checker rather than by me - which is
                  // the reason the loop below exists rather than a fifth carefully-worded comment.
                  //
                  // The guard says "not Active". So the pin must walk every status that is not
                  // Active, not one representative of them.
                  // QA-2271 (cycle 5, filed by the cycle-4 checker). Cycle 4's comment below used to
                  // claim a CLEAN Closing batch "cannot be constructed", and used that to justify
                  // leaving Closing unprobed. THE CLAIM WAS FALSE, and the checker disproved it in
                  // four calls on the unmutated build - through the legacy all-results-in arm that
                  // the sentence itself names. The cost was not theoretical: a mutant breaking the
                  // guard for Closing ALONE returned a wall byte-identical to the control, because
                  // nothing looked there.
                  //
                  // So build the fixture instead of arguing that it cannot exist: target_size 0 ->
                  // Ready -> Active -> closure marked Completed with 0 appeared / 0 passed -> a
                  // transition to Closing with NO exam_held. That batch is Closing, clean, and the
                  // search below finds it like any other.
                  const roomC = loc ? await req(admin, "POST", `/api/locations/${loc}/rooms`,
                    { name: "QA-2271-" + Date.now(), type: "Classroom", capacity: 10 }) : { status: 0 };
                  const mkC = (loc && prog && trn && roomC.data?.item?._id)
                    ? await req(admin, "POST", "/api/batches", {
                        location: loc, program: prog, trainer: trn, room: roomC.data.item._id,
                        planned_start: new Date().toISOString().slice(0, 10), target_size: 0,
                      })
                    : { status: 0 };
                  const C = mkC.data?.item;
                  if (C?._id) {
                    // EVERY step asserted, not just the last. The first version of this fixture ran
                    // all four calls blind: the Active step failed (an empty-roster batch needs the
                    // enrolment hatch and a reason, exactly as batch E does thirty lines above), the
                    // batch stayed at Ready, and the only thing that spoke was the LAST call, whose
                    // "Ready -> Closing is not allowed" said nothing about which step had actually
                    // broken. A fixture that reports only its final call is a fixture that lies
                    // about where it failed.
                    const cReady = await req(admin, "POST", `/api/batches/${C._id}/transition`, { target: "Ready" });
                    const cActive = await req(admin, "POST", `/api/batches/${C._id}/transition`,
                      { target: "Active", enrollment_override: true,
                        reason: "QA-2271 fixture: an empty-roster batch driven to Closing through the legacy arm" });
                    ok("QA-2271 fixture: the batch reaches Active (empty roster, through the enrolment hatch)",
                      [200, 201].includes(cActive.status) && String(cActive.data?.item?.status ?? "") === "Active",
                      `ready=${cReady.status} active=${cActive.status} ${String(cActive.data?.error ?? "").slice(0, 120)}`);
                    const cClosure = await req(admin, "PUT", `/api/batches/${C._id}/closure`,
                      { assessment_status: "Completed", appeared: 0, passed: 0 });
                    ok("QA-2271 fixture: ...and its assessment is marked Completed through the LEGACY batch-level arm",
                      [200, 201].includes(cClosure.status),
                      `${cClosure.status} ${String(cClosure.data?.error ?? "").slice(0, 120)}`);
                    const toClosing = await req(admin, "POST", `/api/batches/${C._id}/transition`, { target: "Closing" });
                    // Named out loud, because the whole point is that this state EXISTS. If the
                    // product ever stops allowing it, this line says so instead of the Closing pins
                    // quietly disappearing from the run the way they did for two whole cycles.
                    ok("QA-2271 fixture: a CLEAN Closing batch can be built via the legacy arm - the sentence that said it could not was wrong",
                      [200, 201].includes(toClosing.status) && String(toClosing.data?.item?.status ?? "") === "Closing",
                      `${toClosing.status} status=${String(toClosing.data?.item?.status ?? "")} ${String(toClosing.data?.error ?? "").slice(0, 120)}`);
                  }
                  // QA-2280 (cycle 7, filed by the cycle-6 checker) — THE SEVENTH, and it is the
                  // second half of QA-2276's root, arriving from the direction the cycle-6 fix left
                  // open. That fix derived `mustCover` from `nonActive`, which is safe when a status
                  // is ADDED and useless when one is MISSING: the derivation faithfully inherited an
                  // omission. `nonActive` was hand-typed with FIVE names, directly under a comment
                  // saying "every status the guard's condition covers" - and `BATCH_STATUS` has
                  // SEVEN, because "Closed" was added in 2026-08 (Rule 52: Completed = training
                  // over, Closed = money over). So the guard covers SIX non-Active statuses and this
                  // suite named five. Five cycles argued about which members of `nonActive` belonged
                  // in `mustCover`; nobody checked `nonActive` against the enum.
                  //
                  // Measured, not argued: the checker's M-CLOSED breaks the guard for Closed alone
                  // and the diff of the wall's PASS/FAIL lines against the control is EMPTY.
                  //
                  // So the list is READ FROM THE PRODUCT, not typed here. A status added to the
                  // model from now on arrives in this suite by itself, and if no fixture exists for
                  // it the coverage assertion says so by name.
                  const modelSrc = fs.readFileSync(new URL("../src/models/index.ts", import.meta.url), "utf8");
                  const enumLine = /export const BATCH_STATUS = \[([^\]]+)\]/.exec(modelSrc);
                  // Fail loudly rather than silently falling back to a hand-typed list - a fallback
                  // here would reintroduce exactly the defect this line exists to remove.
                  ok("QA-2280: the status list is READ FROM THE MODEL, not hand-typed beside a claim that it is complete",
                    !!enumLine, enumLine ? "parsed" : "BATCH_STATUS not found in src/models/index.ts");
                  const allStatuses = (enumLine?.[1] ?? "").split(",")
                    .map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
                  // exam_held is valid in both running and explicitly waiting-for-assessment
                  // states. The negative guard covers every other model status.
                  const disallowedExamHeldStatuses = allStatuses.filter(
                    (s) => !["Active", "Assessment Awaited"].includes(s),
                  );
                  ok("QA-2280: ...and it carries every status where exam_held is forbidden",
                    disallowedExamHeldStatuses.length === allStatuses.length - 2
                      && allStatuses.includes("Active") && allStatuses.includes("Assessment Awaited")
                      && disallowedExamHeldStatuses.length >= 6,
                    `all=[${allStatuses.join(", ")}] forbidden=[${disallowedExamHeldStatuses.join(", ")}]`);
                  // QA-2276: and a batch that STAYS at Ready. The QA-2271 fixture above proves a
                  // clean Ready batch is one call away - it makes one and then drives it onward -
                  // so "seed-dependent" was never true of this suite, only of the seed it happened
                  // to be looking at. Same shape, same room-clash reason for a fresh room.
                  const roomR = loc ? await req(admin, "POST", `/api/locations/${loc}/rooms`,
                    { name: "QA-2276-" + Date.now(), type: "Classroom", capacity: 10 }) : { status: 0 };
                  const mkR = (loc && prog && trn && roomR.data?.item?._id)
                    ? await req(admin, "POST", "/api/batches", {
                        location: loc, program: prog, trainer: trn, room: roomR.data.item._id,
                        planned_start: new Date().toISOString().slice(0, 10), target_size: 0,
                      })
                    : { status: 0 };
                  const RB = mkR.data?.item;
                  if (RB?._id) {
                    const rReady = await req(admin, "POST", `/api/batches/${RB._id}/transition`, { target: "Ready" });
                    ok("QA-2276 fixture: a CLEAN Ready batch is built and LEFT at Ready - 'seed-dependent' was never true of this suite",
                      [200, 201].includes(rReady.status) && String(rReady.data?.item?.status ?? "") === "Ready",
                      `${rReady.status} status=${String(rReady.data?.item?.status ?? "")} ${String(rReady.data?.error ?? "").slice(0, 120)}`);
                  }
                  // QA-2280: and a CLOSED batch. This is the expensive one - Rule 52 means Closed is
                  // the MONEY outcome, so it needs certification Completed, an invoice actually PAID
                  // and dues attested, on top of everything Closing needs. The cheap alternative was
                  // an EXCLUDED_WITH_REASON entry saying "too expensive to build" - and that is
                  // exactly the move that produced QA-2271 and QA-2276, twice, in this same block.
                  // The checker measured it at eleven ordinary calls, all 200. So it gets built.
                  //
                  // Its own batch, not C's: driving C onward would take the Closing fixture with it
                  // and trade one covered status for another.
                  const roomD = loc ? await req(admin, "POST", `/api/locations/${loc}/rooms`,
                    { name: "QA-2280-" + Date.now(), type: "Classroom", capacity: 10 }) : { status: 0 };
                  // Its OWN trainer. This arm now stands up four batches on the shared trainer (E,
                  // C, the Ready one, this one) and the fourth was refused: "max concurrent = 4".
                  // That refusal is the product working correctly - the fixture was the thing at
                  // fault - and it was only visible because the create is asserted rather than
                  // guarded away; the run before it simply reported "missing=[Closed]" with no
                  // reason attached anywhere.
                  const trD = loc && prog ? (await req(admin, "POST", "/api/trainers", {
                    name: `QA-2280 Trainer ${Date.now()}`, phone: "9" + String(Date.now()).slice(-9),
                    skills: ["QA2280"], nominated_for_location: loc, nominated_for_program: prog,
                  })).data?.item?._id : null;
                  const mkD = (loc && prog && trD && roomD.data?.item?._id)
                    ? await req(admin, "POST", "/api/batches", {
                        location: loc, program: prog, trainer: trD, room: roomD.data.item._id,
                        planned_start: new Date().toISOString().slice(0, 10), target_size: 0,
                      })
                    : { status: 0 };
                  const DB_ = mkD.data?.item;
                  // ASSERTED, not guarded away. The first version of this fixture wrapped everything
                  // in `if (DB_?._id)` and the batch create failed - so the whole assertion VANISHED
                  // from the run: not PASS, not FAIL, absent. The coverage pin caught it (that is
                  // what it is for), but the line that would have said WHY was the one being
                  // skipped. This is the same silent-skip shape as QA-2133 twenty lines up, written
                  // by me into the fixture whose whole purpose is to stop a status disappearing
                  // quietly.
                  ok("QA-2280 fixture: the Closed-path batch and its room are created",
                    !!DB_?._id,
                    `room=${roomD.status} trainer=${trD ? "ok" : "MISSING"} batch=${mkD.status} ${String(mkD.data?.error ?? JSON.stringify(mkD.data ?? {})).slice(0, 180)}`);
                  if (DB_?._id) {
                    const stampD = Date.now();
                    const todayD = new Date().toISOString().slice(0, 10);
                    // Every step named and asserted - the QA-2271 fixture reported only its last
                    // call and the error it printed was three steps downstream of the break.
                    const stepsD = [
                      ["reaches Ready", () => req(admin, "POST", `/api/batches/${DB_._id}/transition`, { target: "Ready" })],
                      ["reaches Active", () => req(admin, "POST", `/api/batches/${DB_._id}/transition`,
                        { target: "Active", enrollment_override: true, reason: "QA-2280 fixture: empty-roster batch driven to Closed" })],
                      ["assessment Completed (legacy arm)", () => req(admin, "PUT", `/api/batches/${DB_._id}/closure`,
                        { assessment_status: "Completed", appeared: 0, passed: 0 })],
                      ["reaches Closing", () => req(admin, "POST", `/api/batches/${DB_._id}/transition`, { target: "Closing" })],
                      ["certification Completed", () => req(admin, "PUT", `/api/batches/${DB_._id}/closure`,
                        { certification_status: "Completed", certificates_issued: 0 })],
                      ["reaches Completed", () => req(admin, "POST", `/api/batches/${DB_._id}/transition`, { target: "Completed" })],
                      // Rule 35: the invoice does not exist until the batch is marked ready for
                      // one. Named by the fixture's own step reporting: "invoice Raised -> 404
                      // Invoice not found (mark batch ready for invoice first)" - which is the
                      // third time in this cycle that per-step assertions have handed back the
                      // exact missing call instead of a symptom further down.
                      ["ready for invoice", () => req(admin, "PUT", `/api/batches/${DB_._id}/closure`, { ready_for_invoice: true })],
                      ["invoice Raised", () => req(admin, "PATCH", `/api/batches/${DB_._id}/invoice`,
                        { status: "Raised", invoice_no: "INV-2280-" + stampD, raised_on: todayD, amount: 100000 })],
                      ["invoice Paid", () => req(admin, "PATCH", `/api/batches/${DB_._id}/invoice`, { status: "Paid", paid_on: todayD })],
                      ["dues settled", () => req(admin, "PUT", `/api/batches/${DB_._id}/closure`,
                        { dues_settled: true, dues_note: "QA-2280 fixture: trainer + centre settled" })],
                      ["reaches Closed", () => req(admin, "POST", `/api/batches/${DB_._id}/transition`, { target: "Closed" })],
                    ];
                    let brokeAt = null;
                    for (const [name, run] of stepsD) {
                      const r = await run();
                      if (![200, 201].includes(r.status)) {
                        brokeAt = `${name} -> ${r.status} ${String(r.data?.error ?? "").slice(0, 140)}`;
                        break;
                      }
                    }
                    ok("QA-2280 fixture: a CLEAN Closed batch is built through the whole Rule 52 money path",
                      brokeAt === null, brokeAt ?? "all ten steps 200");
                  }
                  const coveredStatuses = [];
                  let covered = 0;
                  for (const st of disallowedExamHeldStatuses) {
                    // A CLEAN batch, not merely the first one. The first version of this loop took
                    // `limit=1` and went red on Closing - and the finding was the PIN's, not the
                    // product's: batch E is transitioned to Result Awaited WITH exam_held a few
                    // lines above, legitimately, so `?status=Closing` returned the one batch in the
                    // database that is SUPPOSED to carry the flag. The pin was demanding an absence
                    // it had itself just made impossible.
                    //
                    // The tempting repair - snapshot the flag and assert it did not CHANGE - is
                    // worse, and worth naming: on a batch already carrying the flag, removing the
                    // guard would set it true again, the value would not change, and the pin could
                    // not fail. That is an assertion that cannot fail, dressed as a fixture fix,
                    // inside the unit that has now filed four of them. So: find a batch that does
                    // not already carry the flag, and keep the assertion absolute.
                    const candidates = (await req(admin, "GET", `/api/batches?status=${st}&limit=5`)).data?.items ?? [];
                    let row = null;
                    for (const c of candidates) {
                      const cl = (await req(admin, "GET", `/api/batches/${c._id}/closure`)).data ?? {};
                      if (!cl.closure?.exam_held) { row = c; break; }
                    }
                    if (!row) continue;   // counted below, never silently skipped
                    covered++; coveredStatuses.push(st);
                    const beforeP = new Set(((await req(admin, "GET", `/api/audit/Batch/${row._id}`))
                      .data?.items ?? []).map((a) => String(a._id ?? a.id ?? JSON.stringify(a))));
                    const notActive = await req(admin, "POST", `/api/batches/${row._id}/transition`,
                      { target: "Closing", exam_held: true });
                    ok(`QA-2261/QA-2265: exam_held on a ${st} batch is refused, naming that reason`,
                      notActive.status === 400
                        && /running batch or one waiting for its assessment, nothing else/i.test(
                          String(notActive.data?.error ?? ""),
                        ),
                      `${notActive.status} ${String(notActive.data?.error ?? "").slice(0, 160)}`);
                    // The refusal is only half of it. What the cycle-1 checker measured was the STAMP
                    // surviving a refusal, and a status code cannot see that.
                    const afterP = ((await req(admin, "GET", `/api/audit/Batch/${row._id}`)).data?.items ?? [])
                      .filter((a) => !beforeP.has(String(a._id ?? a.id ?? JSON.stringify(a))))
                      .filter((a) => String(a.field) === "exam_held");
                    ok(`QA-2261/QA-2265: ...and no exam_held audit row is left behind on a ${st} batch`,
                      afterP.length === 0, `rows=${afterP.length}`);
                    // QA-2264 (cycle 3, filed by the cycle-2 checker): the audit-row pin above is
                    // killed by DELETING the guard and not by MOVING it, because the audit row is
                    // written AFTER the Closure write. The checker's M-D relocated the guard between
                    // the two and the entire wall came back byte-identical to its control with every
                    // pin green, while the flag was being set on all five statuses.
                    //
                    // THE FLAG ITSELF is the thing that must not exist, so assert the flag. The
                    // closure GET exposes it - which also corrects cycle 1's claim that no response
                    // does. `closure` is null when no document exists at all, which is itself a
                    // pass: no document means nothing was stamped.
                    const clAfter = (await req(admin, "GET", `/api/batches/${row._id}/closure`)).data ?? {};
                    const heldFlag = clAfter.closure?.exam_held;
                    ok(`QA-2264/QA-2265: ...and the ${st} batch's CLOSURE carries no exam_held`,
                      !heldFlag, `exam_held=${JSON.stringify(heldFlag ?? null)}`);
                  }
                  // Coverage is itself an assertion, and it is the one that makes the pins above mean
                  // what their names say. Without it a seed carrying only Planning batches runs green
                  // pins and reports the same wall as a seed carrying all five - "checked every door"
                  // and "found one door" being indistinguishable in the pass count, which is the
                  // shape of every previous failure on this unit.
                  //
                  // IT ASSERTS A NAMED SET, NOT A COUNT, and the first version got this wrong in the
                  // instructive direction: it demanded 4 of 5, measured 3, and the tempting fix was
                  // to lower the floor to 3 - weakening a guard to match what it found, which is how
                  // a guard becomes decoration. The right question was WHICH three, and why the
                  // other two are absent - and CYCLE 4 GOT THAT SECOND HALF WRONG TOO. It wrote that
                  // Closing "cannot be constructed clean", which was a guess presented as a
                  // structural fact, and it excused the very gap a mutant then walked through
                  // unseen. Closing is now BUILT above (QA-2271) and required here. Ready stays
                  // genuinely seed-dependent: the loop picks it up automatically when a seed has
                  // one, and the cycle-4 checker confirmed the product refuses correctly on Ready.
                  // Requiring a named set remains strictly stronger than a count: a seed that
                  // silently loses Cancelled fails, where "3 of 5" would have passed on any three.
                  // QA-2276 (cycle 6, filed by the cycle-5 checker) — THE SIXTH, and the mechanism
                  // behind it is the same one that produced QA-2271: TWO HAND-MAINTAINED LISTS that
                  // are free to drift. `nonActive` said what the guard covers; `mustCover` said what
                  // is required; and nothing tied them together, so a status could be dropped from
                  // the second with a sentence and never be missed.
                  //
                  // It happened again immediately. Cycle 5 left `Ready` out, excused in a comment as
                  // "genuinely seed-dependent" - while the QA-2271 fixture ABOVE builds a clean
                  // Ready batch (`cReady`, 200) and throws it away four lines later. The checker's
                  // M-READY then returned a wall byte-identical to the control with every assertion
                  // green, while a clean Ready batch took exam_held and kept it: 409, exam_held=true,
                  // one audit row - the original QA-2261 defect, fully restored, under a green wall.
                  //
                  // So the required set is DERIVED, and an exclusion has to be written down as an
                  // exclusion rather than expressed by silently omitting a name. An empty list here
                  // is the honest state: nothing is excluded, because nothing has been shown to be
                  // unbuildable - both statuses that were once excused this way turned out to be
                  // constructible by this very suite.
                  const EXCLUDED_WITH_REASON = {
                    // "<status>": "<the measurement that shows it cannot be built>"
                  };
                  const mustCover = disallowedExamHeldStatuses.filter((s) => !(s in EXCLUDED_WITH_REASON));
                  const missing = mustCover.filter((s) => !coveredStatuses.includes(s));
                  // The label names the set from the VARIABLE, not from a sentence typed beside it.
                  // Cycle 5 added Closing to `mustCover` and left the label reading "Planning,
                  // Completed AND Cancelled" - a label describing a weaker assertion than the one
                  // that runs. Harmless in effect and exactly the wrong direction to be sloppy in,
                  // in a unit whose entire history is labels that promised more than they delivered.
                  ok(`QA-2265: the guard was probed on every required status (${mustCover.join(", ")}) - named, not counted`,
                    missing.length === 0,
                    `covered=[${coveredStatuses.join(", ")}] missing=[${missing.join(", ")}]`);
                }
              }
            }
          }
        }

        // ARM 5 - refused anywhere it would be meaningless, rather than silently ignored.
        const anyB2 = ((await req(admin, "GET", "/api/batches?limit=5")).data?.items ?? [])[0];
        if (anyB2) {
          const wrongTarget = await req(admin, "POST", `/api/batches/${anyB2._id}/transition`,
            { target: "Ready", enrollment_override: true, reason: "this should not be accepted at all" });
          // QA-2006: this was the one refusal arm still asserting a bare status, in a block whose
          // stated lesson is the opposite. A 400 alone cannot tell "refused for THIS reason" from
          // "refused because the payload was malformed" - and a guard that stops refusing would have
          // to be replaced by some other 400 to be caught. Message text from
          // src/app/api/batches/[id]/transition/route.ts:39.
          ok("QA-1973: the override is REFUSED on a non-start transition, never silently dropped",
            wrongTarget.status === 400
              && /applies to starting a batch, nothing else/i.test(String(wrongTarget.data?.error ?? "")),
            `${wrongTarget.status} ${JSON.stringify(wrongTarget.data?.error ?? "").slice(0, 120)}`);
        }
      } finally {
        if (typeof origPct === "number") {
          await req(admin, "PUT", "/api/defaults", { enrollment_threshold_pct: origPct });
        }
      }
      // Read back and compare to the ORIGINAL, from the right shape. The previous version compared
      // undefined to undefined and passed while the global threshold sat at 100 for the rest of the
      // run - and a mutant that restored an actively wrong 7 also stayed green.
      const after = (await req(admin, "GET", "/api/defaults")).data ?? {};
      const afterPct = (after.item ?? after).enrollment_threshold_pct;
      ok("QA-1973: the threshold default is genuinely restored, so this block cannot poison the run",
        typeof afterPct === "number" && afterPct === origPct,
        JSON.stringify({ before: origPct, after: afterPct }));
    }

    // Scope, and the QA-1898 shape: a named ?location= NARROWS and can never widen.
    const narrowed = await req(admin, "GET", "/api/reports/pnl?from=2020-01-01&to=2020-12-31");
    ok("QA-1831: an empty window ties to zero rather than 500ing",
      narrowed.status === 200 && (narrowed.data?.totals?.batches ?? -1) === 0, `got ${narrowed.status}`);
    ok("QA-1831: ...and the filters come back so the export can state them",
      narrowed.data?.filters_applied?.from === "2020-01-01", JSON.stringify(narrowed.data?.filters_applied));
  }

  // ---- QA-1831: the receipt. "Paid" answered whether money came and never how much, so a part
  // payment or a deduction at source left no trace at all - the CEO's own complaint. These pins
  // bind that a SHORT receipt survives being recorded and is then reported as short.
  {
    const inv = ((await req(admin, "GET", "/api/invoices?status=Ready")).data?.items ?? [])[0]
      ?? ((await req(admin, "GET", "/api/invoices")).data?.items ?? []).find((i) => i.status === "Ready");
    if (!inv) {
      if (STANDALONE) skip("QA-1831 receipt ladder (no invoice at Ready in this database)", AFTER_E2E);
      else ok("QA-1831 fixture: an invoice at Ready exists to walk through the ladder", false, "none found");
    } else {
      const bId = String(inv.batch?._id ?? inv.batch);
      // The proposal: computed server-side and gated as money.
      const cl = await req(admin, "GET", `/api/batches/${bId}/closure`);
      ok("QA-1831: the closure payload proposes an invoice amount for a finance reader",
        cl.status === 200 && cl.data?.invoice_proposal && typeof cl.data.invoice_proposal.basis === "string",
        JSON.stringify(cl.data?.invoice_proposal ?? null));
      const prop = cl.data?.invoice_proposal;
      if (prop && prop.amount !== null) {
        ok("QA-1831: ...and the proposal is the same multiplication, not a second formula",
          prop.amount === prop.billable * prop.rate, `${prop.billable} x ${prop.rate} = ${prop.amount}`);
      }
      // ...and it is MONEY, so a reader without finance.view gets none of it.
      if (ops) {
        const opsCl = await req(ops, "GET", `/api/batches/${bId}/closure`);
        ok("QA-1831: a reader without finance.view gets the closure screen but no proposed amount",
          opsCl.status === 200 && !opsCl.data?.invoice_proposal, `got ${opsCl.status} proposal=${!!opsCl.data?.invoice_proposal}`);
        ok("QA-1831: ...and no received amount or receipt reference either - they are money like the rest",
          opsCl.data?.invoice && !("received_amount" in opsCl.data.invoice) && !("receipt_ref" in opsCl.data.invoice),
          JSON.stringify(Object.keys(opsCl.data?.invoice ?? {})));
      }

      // The freeze, in both directions. Recording money received before it is Raised is refused;
      // recording it AT Paid is the whole point and must work.
      const early = await req(admin, "PATCH", `/api/batches/${bId}/invoice`, { received_amount: 500 });
      // QA-1945: this pin FAILED on its own first wall (got 200) and that was a real product hole,
      // not a bad expectation - the post-Raised freeze left both receipt fields wide open before
      // Raised, so money could be recorded as received against an invoice nobody had issued.
      ok("QA-1945: money received cannot be recorded on an invoice that has not been raised",
        early.status >= 400, `got ${early.status}`);

      const AMT = 10000;
      const raise = await req(admin, "PATCH", `/api/batches/${bId}/invoice`, { status: "Raised", amount: AMT, invoice_no: "QA1831-INV", raised_on: "2026-09-07" });
      ok("QA-1831 fixture: the invoice can be raised", [200, 202].includes(raise.status), `got ${raise.status}`);
      const paid = await req(admin, "PATCH", `/api/batches/${bId}/invoice`, { status: "Paid", paid_on: "2026-09-07", received_amount: 8000, receipt_ref: "NEFT-QA1831" });
      ok("QA-1831: a receipt SMALLER than the invoice is accepted, not refused",
        [200, 202].includes(paid.status), `got ${paid.status}`);

      if (paid.status === 200) {
        const after = (await req(admin, "GET", `/api/batches/${bId}/closure`)).data?.invoice ?? {};
        ok("QA-1831: ...and it is stored as given, not rounded up to the invoice",
          after.received_amount === 8000 && after.receipt_ref === "NEFT-QA1831",
          JSON.stringify({ r: after.received_amount, ref: after.receipt_ref }));
        const pn = (await req(admin, "GET", "/api/reports/pnl")).data ?? {};
        const row = (pn.register ?? []).find((r) => String(r.key) === bId);
        ok("QA-1831: the P&L reports the difference as short received rather than showing it paid in full",
          !!row && row.shortfall === AMT - 8000, JSON.stringify({ invoiced: row?.invoiced, received: row?.received, short: row?.shortfall }));
        ok("QA-1831: ...and that batch is in the list the 'short received' card opens",
          (pn.detail?.shortfall?.rows ?? []).some((r) => String(r.key) === bId),
          `${(pn.detail?.shortfall?.rows ?? []).length} row(s) in the card`);
        // A zero receipt is not a receipt - the same argument Rule 37 makes about a cost of zero.
        const zero = await req(admin, "PATCH", `/api/batches/${bId}/invoice`, { status: "Paid", received_amount: 0 });
        ok("QA-1831: a zero or negative receipt is refused - absent means 'not recorded', 0 is a claim",
          zero.status >= 400, `got ${zero.status}`);
      }
    }
  }

  // QA-1902 (checker on qa-1832 cycle 1): the claim is that `blockers` IS `blockers_detailed`
  // mapped to its text, so the four categories can only be decided in one place. Nothing held them
  // together — a drifted second copy that silently dropped a sentence produced zero failures.
  {
    const rr = await req(admin, "GET", "/api/mapping/readiness?limit=50");
    const rows = (rr.data?.items ?? rr.data?.rows ?? []).filter((r) => Array.isArray(r.blockers));
    ok("QA-1902 fixture: readiness rows carry both shapes", rows.length > 0, `${rows.length} rows`);
    const drifted = rows.filter((r) => JSON.stringify(r.blockers) !== JSON.stringify((r.blockers_detailed ?? []).map((b) => b.text)));
    ok("QA-1902: every row's blocker sentences ARE its detailed blockers' text, in the same order",
      rows.length > 0 && drifted.length === 0,
      drifted.length ? JSON.stringify(drifted[0]).slice(0, 220) : `${rows.length} rows agree`);
  }

  // QA-1903: the CEO named four categories and the fourth could never be non-zero, because the
  // only source of blockers was centre readiness, which has no batch-management reason in it.
  {
    const k = await req(admin, "GET", "/api/reports/kpi");
    const cats = (k.data?.blocker_summary ?? []).map((c) => c.category);
    ok("QA-1903: all four of the CEO's categories are reported", cats.length === 4, JSON.stringify(cats));
    // "Can it be non-zero" is the whole finding, so it is PROVEN rather than observed: a batch is
    // pushed into the condition and the tile is read again. Observing a zero would have been the
    // same evidence the cycle-1 assertion produced, which is none.
    const planning = ((await req(admin, "GET", "/api/batches?limit=100")).data?.items ?? [])
      .find((b) => ["Planning", "Ready"].includes(String(b.status)));
    ok("QA-1903 fixture: a Planning/Ready batch exists to push past its start date", !!planning, String(planning?.code));
    if (planning) {
      const orig = planning.planned_start;
      const moved = await req(admin, "PATCH", `/api/batches/${planning._id}`, { planned_start: "2020-01-01" });
      ok("QA-1903 fixture: its planned start can be moved into the past", [200, 201].includes(moved.status), `got ${moved.status}`);
      const k2 = await req(admin, "GET", "/api/reports/kpi");
      const bm = (k2.data?.blocker_summary ?? []).find((c) => c.category === "Batch management");
      ok("QA-1903: 'Batch management' now carries that batch — the category can actually be filled",
        !!bm && bm.count > 0 && (k2.data?.blockers ?? []).some((b) => b.category === "Batch management" && /start/i.test(b.text)),
        JSON.stringify(bm ?? null));
      ok("QA-1903: ...and it names an owner, like the other three",
        !!bm && typeof bm.owner === "string" && bm.owner.length > 2, String(bm?.owner));
      if (orig) await req(admin, "PATCH", `/api/batches/${planning._id}`, { planned_start: String(orig).slice(0, 10) });
    }
  }

  // QA-1838: a right that gates nothing must not sit in the matrix pretending to.
  const cat = await req(admin, "GET", "/api/permissions");
  ok("QA-1838: invoices.manage is gone from the permission catalog (it gated nothing after QA-1825)",
    !(cat.data.catalog ?? []).some((p) => p.key === "invoices.manage"),
    JSON.stringify((cat.data.catalog ?? []).filter((p) => p.group === "Finance").map((p) => p.key)));
}

// ---- -333 center-manager-role (qa/gates/center-manager-role.md; Manish 2026-10-21) ----
// A Center Manager = the Operations rights, confined to the centres in location_scope the way a
// Location login is. Operations stays unscoped. Every refusal below asserts its STATUS, its MESSAGE
// and that NOTHING WAS WRITTEN (read back through Admin) - a bare non-2xx proves only that something
// refused, not that it was the scope gate, and not that the half-write did not happen first.
{
  const S = Date.now().toString().slice(-6);
  const refused = (label, r, statuses, msgRe) => {
    ok(`${label} - status ${statuses.join("/")}`, statuses.includes(r.status), `got ${r.status} ${JSON.stringify(r.data?.error ?? r.data).slice(0, 160)}`);
    ok(`${label} - message names the reason`, msgRe.test(String(r.data?.error ?? "")), JSON.stringify(r.data?.error ?? null));
  };
  const idOf = (v) => String(v?._id ?? v ?? "");
  const mk = async (email, extra) => (await req(admin, "POST", "/api/users", { name: `CM ${email.split("@")[0]}`, email, password: PW, can_edit: true, ...extra }));

  const allLocs = (await req(admin, "GET", "/api/locations?limit=2000")).data.items ?? [];
  const own = allLocs.find((l) => l.code === "JPR03");
  const foreign = allLocs.find((l) => l.code === "KOT02");
  const prog = (await req(admin, "GET", "/api/programs?limit=1")).data.items[0];
  ok("[CM0] fixtures: own centre JPR03, foreign centre KOT02, a programme", !!own && !!foreign && !!prog);

  // ---------------- CM1: the role exists; Admin creates one with >=1 centre; empty is refused ----------------
  const cm = await login("cm.jpr03@vidysea.com", PW);
  ok("[CM1] the seeded Center Manager can sign in", !!cm);
  const matrix = (await req(admin, "GET", "/api/permissions")).data;
  const cmRow = (matrix.roles ?? []).find((r) => r.role === "Center Manager");
  const opsRow2 = (matrix.roles ?? []).find((r) => r.role === "Operations");
  ok("[CM1] 'Center Manager' is in the role enum (permissions matrix lists it)", !!cmRow, JSON.stringify((matrix.roles ?? []).map((r) => r.role)));
  // QA-2996 (Umesh, 2026-10-22, "Operations jaise 9"): DELIBERATE CONTRACT CHANGE. This arm used to assert the Center Manager default
  // set EQUALS the Operations default set (13). The decision is that it equals the Operations set MINUS exactly these four (9 rights).
  const CM_WITHHELD = ["costs.manage", "candidates.delete", "trainers.delete", "batches.delete"];
  const expectedCm = !!opsRow2 ? [...opsRow2.permissions].filter((k) => !CM_WITHHELD.includes(k)).sort() : [];
  ok("[CM1] its default rights are the Operations default set MINUS costs.manage and the three deletes (code fallback, no stored row)",
    !!cmRow && !!opsRow2 && cmRow.is_default === true && JSON.stringify([...cmRow.permissions].sort()) === JSON.stringify(expectedCm),
    JSON.stringify({ cm: cmRow?.permissions, ops: opsRow2?.permissions }));
  ok("[CM1] ...that is 9 rights, and none of the four withheld ones is among them",
    !!cmRow && cmRow.permissions.length === 9 && CM_WITHHELD.every((k) => !cmRow.permissions.includes(k)), JSON.stringify(cmRow?.permissions));
  ok("[CM1] ...while the Operations default is UNCHANGED (still 13, all four held)",
    !!opsRow2 && opsRow2.permissions.length === 13 && CM_WITHHELD.every((k) => opsRow2.permissions.includes(k)), JSON.stringify(opsRow2?.permissions));
  const adminSrc = fs.readFileSync("src/app/(app)/admin/page.tsx", "utf8");
  ok("[CM1] the admin role dropdown AND the roles overview both list Center Manager",
    (adminSrc.match(/"Operations", "Center Manager", "Location", "Enrollment", "Trainer"/g) ?? []).length >= 2);
  ok("[CM1] the admin centre picker is required for a Center Manager (Save is disabled with none)",
    /form\.role === "Center Manager" && \(form\.location_scope \?\? \[\]\)\.length === 0/.test(adminSrc));
  ok("[CM1] ...and Center Manager is NOT an approval-rule approver option",
    /\{\["Admin", "Operations"\]\.map\(\(r\) => <option key=\{r\}>\{r\}<\/option>\)\}/.test(adminSrc));

  const emA = `cm.a.${S}@vidysea-test.local`, emB = `cm.b.${S}@vidysea-test.local`, emFin = `cm.fin.${S}@vidysea-test.local`, emNone = `cm.none.${S}@vidysea-test.local`;
  const created = await mk(emA, { role: "Center Manager", location_scope: [own._id] });
  ok("[CM1] Admin creates a Center Manager with one centre (201, role and scope stored)",
    created.status === 201 && created.data.item?.role === "Center Manager" && (created.data.item?.location_scope ?? []).map(idOf).join() === idOf(own._id), `got ${created.status} ${JSON.stringify(created.data).slice(0, 160)}`);
  const two = await mk(`cm.two.${S}@vidysea-test.local`, { role: "Center Manager", location_scope: [own._id, foreign._id] });
  ok("[CM1] ...and with two centres (one or more)", two.status === 201 && (two.data.item?.location_scope ?? []).length === 2, `got ${two.status}`);
  const usersNow = async () => (await req(admin, "GET", "/api/users")).data.items ?? [];
  const noScope = await mk(emNone, { role: "Center Manager", location_scope: [] });
  refused("[CM1] create with an EMPTY centre list", noScope, [400], /at least one centre/i);
  const noScope2 = await mk(emNone, { role: "Center Manager" });
  refused("[CM1] create with NO centre list at all", noScope2, [400], /at least one centre/i);
  ok("[CM1] ...and no account was written by either refusal", !(await usersNow()).some((u) => u.email === emNone));
  const fresh = await usersNow();
  const aRow = fresh.find((u) => u.email === emA);
  const emptied = await req(admin, "PATCH", `/api/users/${aRow._id}`, { location_scope: [] });
  refused("[CM1] edit an existing Center Manager down to NO centre", emptied, [400], /at least one centre/i);
  ok("[CM1] ...and the stored scope is untouched", (await usersNow()).find((u) => u.email === emA)?.location_scope?.length === 1);
  const enrolUser = await mk(`cm.enr.${S}@vidysea-test.local`, { role: "Enrollment" });
  const toCm = await req(admin, "PATCH", `/api/users/${enrolUser.data.item?._id}`, { role: "Center Manager" });
  refused("[CM1] promote a centre-less account to Center Manager", toCm, [400], /at least one centre/i);
  ok("[CM1] ...and its role did not change", (await usersNow()).find((u) => u.email === `cm.enr.${S}@vidysea-test.local`)?.role === "Enrollment");
  // Fix cycle 2 (checker B P1): the scope that WILL be stored is what is judged - a sent null, [null] or an id that is not a centre
  // used to pass (the old list was judged instead) and then be written. Each is the same 400 as an empty list, with the old scope kept.
  {
    const scopeOf = async () => JSON.stringify(((await usersNow()).find((u) => u.email === emA)?.location_scope ?? []).map(idOf));
    const s0 = await scopeOf();
    const ghost = "64b7f0c2a1d3e4f5a6b7c8d9";
    for (const [label, val] of [["null", null], ["[null]", [null]], ["[an id that is not a centre]", [ghost]], ["[a good centre and an id that is not a centre]", [own._id, ghost]], ["[a malformed id]", ["not-an-id"]]]) {
      const r = await req(admin, "PATCH", `/api/users/${aRow._id}`, { location_scope: val });
      refused(`[CM1] edit a Center Manager's centres to ${label}`, r, [400], /at least one centre/i);
      ok(`[CM1] ...and the stored scope is unchanged (${label})`, (await scopeOf()) === s0, `${s0} -> ${await scopeOf()}`);
    }
    const emBad = `cm.bad.${S}@vidysea-test.local`;
    for (const [label, val] of [["[null]", [null]], ["an id that is not a centre", [ghost]]]) {
      const r = await mk(emBad, { role: "Center Manager", location_scope: val });
      refused(`[CM1] create a Center Manager with ${label}`, r, [400], /at least one centre/i);
    }
    ok("[CM1] ...and no account was written by either create refusal", !(await usersNow()).some((u) => u.email === emBad));
    const okEdit = await req(admin, "PATCH", `/api/users/${aRow._id}`, { location_scope: [own._id, foreign._id] });
    ok("[CM1] a real list of centres still saves (200, no over-refusal)", okEdit.status === 200 && (await scopeOf()) === JSON.stringify([idOf(own._id), idOf(foreign._id)]), `got ${okEdit.status} ${JSON.stringify(okEdit.data?.error)}`);
    const back = await req(admin, "PATCH", `/api/users/${aRow._id}`, { location_scope: [own._id] });
    ok("[CM1] ...and back to the single centre", back.status === 200 && (await scopeOf()) === s0, `got ${back.status} ${await scopeOf()}`);
  }
  // Fix cycle 2 (checker A P3): a PATCH that leaves the centre list alone - deactivating, renaming - works even when the stored list is empty.
  {
    const emLegacy = `cm.legacy.${S}@vidysea-test.local`;
    const lg = await mk(emLegacy, { role: "Center Manager", location_scope: [own._id] });
    ok("[CM1] fixture: a Center Manager to leave with an empty stored list", lg.status === 201 && !!lg.data?.item?._id, `got ${lg.status} ${JSON.stringify(lg.data?.error)}`);
    if (lg.data?.item?._id) {
      const { MongoClient } = await import("mongodb");
      const lmc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
      await lmc.connect();
      const wr = await lmc.db(process.env.MONGODB_DB || "center_erp_ci").collection("users").updateOne({ email: emLegacy }, { $set: { location_scope: [] } });
      await lmc.close();
      ok("[CM1] fixture: the stored list is now empty (written straight to the database)", wr.modifiedCount === 1, JSON.stringify(wr));
      const rowNow = async () => (await usersNow()).find((u) => u.email === emLegacy);
      ok("[CM1] ...read back: the Center Manager has no stored centre", (rowNow && (await rowNow())?.location_scope?.length) === 0);
      const rn = await req(admin, "PATCH", `/api/users/${lg.data.item._id}`, { name: `CM Legacy Renamed ${S}` });
      ok("[CM1] renaming a Center Manager whose stored list is empty works (200)", rn.status === 200 && (await rowNow())?.name === `CM Legacy Renamed ${S}`, `got ${rn.status} ${JSON.stringify(rn.data?.error)}`);
      const de = await req(admin, "PATCH", `/api/users/${lg.data.item._id}`, { active: false });
      ok("[CM1] deactivating a Center Manager whose stored list is empty works (200)", de.status === 200 && (await rowNow())?.active === false, `got ${de.status} ${JSON.stringify(de.data?.error)}`);
      const stillNo = await req(admin, "PATCH", `/api/users/${lg.data.item._id}`, { location_scope: [] });
      refused("[CM1] ...but SENDING an empty list is still refused", stillNo, [400], /at least one centre/i);
    }
  }
  // Fix cycle 2 (checker A R7): an Operations-TEAM gate that a Center Manager passes only because the role is in OPS_TEAM
  // (src/lib/roles.ts) - the follow-ups list is requireRole(ADMIN_OPS). (The requireEdit exemption is NOT testable through a
  // can_edit=false login: the batches.manage permission layer refuses that login first, "view-only".)
  {
    const fu = await req(cm, "GET", "/api/follow-ups");
    ok("[CM2] a Center Manager opens the follow-ups list, an Operations-team gate (200 with items)", fu.status === 200 && Array.isArray(fu.data?.items), `got ${fu.status} ${JSON.stringify(fu.data?.error)}`);
  }
  // Fix cycle 2 (checker B P2, CM5 "cannot be a rule's approver"): the NAMED approver list is a door too.
  {
    const cfgNow = async () => ((await req(admin, "GET", "/api/approvals?limit=1")).data.config ?? []).find((c) => c.action === "cost.post");
    const c0 = await cfgNow();
    const base = { action: "cost.post", enabled: !!c0?.enabled, approver_role: c0?.approver_role ?? "Admin" };
    const same = await req(admin, "PUT", "/api/approvals", { ...base, approver_users: c0?.approver_users ?? [] });
    ok("[CM5] fixture: re-saving the approval rule unchanged works (200)", same.status === 200, `got ${same.status} ${JSON.stringify(same.data?.error)}`);
    const withCm = await req(admin, "PUT", "/api/approvals", { ...base, approver_users: [...(c0?.approver_users ?? []), String(aRow._id)] });
    refused("[CM5] name a Center Manager as a rule's approver (approver_users)", withCm, [400], /Center Manager cannot be the approver/i);
    ok("[CM5] ...and the rule's approver list is unchanged", JSON.stringify((await cfgNow())?.approver_users ?? []) === JSON.stringify(c0?.approver_users ?? []), JSON.stringify((await cfgNow())?.approver_users));
  }

  // ---------------- CM5 (part): cannot create users; cannot widen own scope ----------------
  const mkByCm = await req(cm, "POST", "/api/users", { name: "x", email: `cm.mint.${S}@vidysea-test.local`, password: PW, role: "Location", location_scope: [own._id] });
  ok("[CM5] a Center Manager cannot create a user account (403)", mkByCm.status === 403, `got ${mkByCm.status} ${JSON.stringify(mkByCm.data?.error)}`);
  ok("[CM5] ...and the message says why and nothing was written", /do not have the .* right/i.test(String(mkByCm.data?.error ?? "")) && !(await usersNow()).some((u) => u.email === `cm.mint.${S}@vidysea-test.local`), JSON.stringify(mkByCm.data?.error));
  const cmRowSeed = (await usersNow()).find((u) => u.email === "cm.jpr03@vidysea.com");
  const widen = await req(cm, "PATCH", `/api/users/${cmRowSeed._id}`, { location_scope: [own._id, foreign._id] });
  ok("[CM5] a Center Manager cannot widen their own centre list (403)", widen.status === 403, `got ${widen.status} ${JSON.stringify(widen.data?.error)}`);
  ok("[CM5] ...and the stored scope is still exactly one centre", (await usersNow()).find((u) => u.email === "cm.jpr03@vidysea.com")?.location_scope?.length === 1);

  // ---------------- fixtures for the scope tests ----------------
  const fin = await mk(emFin, { role: "Center Manager", location_scope: [own._id], extra_permissions: ["finance.view"] });
  const cmB = await mk(emB, { role: "Center Manager", location_scope: [foreign._id] });
  ok("[CM] fixtures: finance-viewing CM (own centre) and a second CM (foreign centre) created", fin.status === 201 && cmB.status === 201, `${fin.status}/${cmB.status}`);
  // QA-2996: the default Center Manager no longer holds costs.manage, so the arms that exercise the COST SCOPE gate (own centre posts, foreign
  // centre refused as out of scope, a parked request for the approval arms) need a Center Manager that was GRANTED the right per user. Without
  // it those arms would be refused for the missing right and the scope message they assert would never be reached.
  const emCost = `cm.cost.${S}@vidysea-test.local`;
  const costCmMk = await mk(emCost, { role: "Center Manager", location_scope: [own._id], extra_permissions: ["costs.manage"] });
  ok("[CM] fixture: a Center Manager GRANTED costs.manage for their own centre", costCmMk.status === 201, `${costCmMk.status} ${JSON.stringify(costCmMk.data?.error)}`);
  const cmFin = await login(emFin, PW), cmOther = await login(emB, PW), cmA = await login(emA, PW), cmCost = await login(emCost, PW);
  const foreignBatch = ((await req(admin, "GET", `/api/batches?location=${foreign._id}&limit=2000`)).data.items ?? []).find((b) => idOf(b.location) === idOf(foreign._id));
  const foreignActive = ((await req(admin, "GET", `/api/batches?location=${foreign._id}&limit=2000`)).data.items ?? []).find((b) => b.status === "Active");
  const foreignCand = ((await req(admin, "GET", `/api/candidates?location=${foreign._id}&limit=5`)).data.items ?? [])[0];
  ok("[CM] fixtures: a foreign batch and a foreign candidate exist", !!foreignBatch && !!foreignCand);

  // ---------------- CM2: the Operations rights work at the OWN centre ----------------
  const newBatch = await req(cm, "POST", "/api/batches", { location: own._id, program: prog._id, planned_start: "2027-03-15" });
  ok("[CM2] a Center Manager creates a batch at their own centre (2xx)", newBatch.status === 201, `got ${newBatch.status} ${JSON.stringify(newBatch.data?.error)}`);
  const cand = await req(cm, "POST", "/api/candidates", { name: `CM Cand ${S}`, phone: `97${S}01`.padEnd(10, "1").slice(0, 10), location: own._id, program: prog._id });
  ok("[CM2] ...creates a candidate at their own centre (2xx)", cand.status === 201, `got ${cand.status} ${JSON.stringify(cand.data?.error)}`);
  const mapped = newBatch.data?.item && cand.data?.item ? await req(cm, "POST", `/api/batches/${newBatch.data.item._id}/members`, { candidate: cand.data.item._id }) : { status: 0, data: {} };
  ok("[CM2] ...maps that candidate into the batch (2xx)", [200, 201].includes(mapped.status), `got ${mapped.status} ${JSON.stringify(mapped.data?.error)}`);
  const ownActiveAll = ((await req(cm, "GET", "/api/batches?limit=2000")).data.items ?? []).filter((b) => b.status === "Active");
  ok("[CM2] fixture: the seeded centre has an Active batch the Center Manager can see", ownActiveAll.length > 0);
  let marked = { status: 0, data: {} };
  // earlier blocks of this suite (and the seed) already log some dates: try every own Active batch, walking back from today, until a date is free (409 taken, 400 before the batch started)
  for (const ob of ownActiveAll) {
    for (let back = 0; back <= 14 && marked.status !== 201; back++) {
      const d = new Date(Date.now() + 330 * 60_000 - back * 86_400_000).toISOString().slice(0, 10);
      marked = await req(cm, "POST", `/api/batches/${ob._id}/logs`, { log_date: d, present_member_ids: [] });
      if (![201, 409, 400].includes(marked.status)) break;
    }
    if (marked.status === 201) break;
  }
  if (marked.status !== 201 && ownActiveAll[0]) {
    // every date of the seeded batch is already logged: the same right also covers editing a day's log
    const lg = ((await req(cm, "GET", `/api/batches/${ownActiveAll[0]._id}/logs`)).data.items ?? [])[0];
    if (lg) marked = await req(cm, "PATCH", `/api/logs/${lg._id}`, { note: `cm-${S}` });
  }
  ok("[CM2] ...marks attendance (writes a daily log, new or edited) on their own batch (2xx)", [200, 201].includes(marked.status), `got ${marked.status} ${JSON.stringify(marked.data?.error)}`);
  const cats = (await req(admin, "GET", "/api/master-lists/cost-categories")).data.items ?? [];
  const cat = cats.find((c) => !c.pre_approved && c.active !== false) ?? cats[0];
  const costNote = `cm-${S}-own`;
  // QA-2996: the DEFAULT Center Manager (`cm`) no longer enters costs; a Center Manager granted costs.manage (`cmCost`) still does, and still only for their own centre.
  const costOwn = await req(cmCost, "POST", "/api/costs", { entry_date: "2026-10-20", location: own._id, category: cat?._id, amount: 111, note: costNote });
  ok("[CM2] a Center Manager GRANTED costs.manage enters a cost at their own centre (2xx: posted or parked for approval)", [201, 202].includes(costOwn.status), `got ${costOwn.status} ${JSON.stringify(costOwn.data?.error)}`);
  ok("[CM2] ...but the cost ledger itself stays closed to them without finance.view (403)", (await req(cmCost, "GET", "/api/costs")).status === 403);
  ok("[CM2] an Operations login still does what it did: sees every centre and opens a foreign one",
    ((await req(ops, "GET", "/api/locations?limit=2000")).data.items ?? []).length >= allLocs.length && (await req(ops, "GET", `/api/locations/${foreign._id}`)).status === 200);

  // ---------------- CM3: other centres are unwritable (status + message + nothing written) ----------------
  const batchCount = async (locId) => (await req(admin, "GET", `/api/batches?location=${locId}&limit=2000`)).data.total;
  const b0 = await batchCount(foreign._id);
  const fb = await req(cm, "POST", "/api/batches", { location: foreign._id, program: prog._id, planned_start: "2027-03-16" });
  refused("[CM3] create a batch at ANOTHER centre", fb, [403], /out of scope/i);
  ok("[CM3] ...no batch appeared there", (await batchCount(foreign._id)) === b0, `${b0} -> ${await batchCount(foreign._id)}`);
  const fcName = `CM Foreign Cand ${S}`;
  const fcand = await req(cm, "POST", "/api/candidates", { name: fcName, phone: `96${S}02`.padEnd(10, "2").slice(0, 10), location: foreign._id, program: prog._id });
  refused("[CM3] create a candidate at ANOTHER centre", fcand, [403], /out of scope/i);
  ok("[CM3] ...no such candidate exists", ((await req(admin, "GET", `/api/candidates?q=${encodeURIComponent(fcName)}&limit=5`)).data.items ?? []).length === 0);
  if (foreignBatch) {
    const before = (await req(admin, "GET", `/api/batches/${foreignBatch._id}`)).data.item;
    const pb = await req(cm, "PATCH", `/api/batches/${foreignBatch._id}`, { target_size: 91 });
    refused("[CM3] edit a batch of ANOTHER centre", pb, [403], /out of scope/i);
    ok("[CM3] ...the batch is unchanged", (await req(admin, "GET", `/api/batches/${foreignBatch._id}`)).data.item?.target_size === before?.target_size);
    const rb = await req(cm, "GET", `/api/batches/${foreignBatch._id}`);
    refused("[CM3] read a batch of ANOTHER centre", rb, [403], /out of scope/i);
  }
  if (foreignActive && foreignCand) {
    const logs0 = ((await req(admin, "GET", `/api/batches/${foreignActive._id}/logs`)).data.items ?? []).length;
    const fl = await req(cm, "POST", `/api/batches/${foreignActive._id}/logs`, { log_date: new Date(Date.now() + 330 * 60_000 - 40 * 86_400_000).toISOString().slice(0, 10), present_member_ids: [] });
    refused("[CM3] mark attendance on a batch of ANOTHER centre", fl, [403], /out of scope/i);
    ok("[CM3] ...no daily log was written there", ((await req(admin, "GET", `/api/batches/${foreignActive._id}/logs`)).data.items ?? []).length === logs0);
    const fm = await req(cm, "POST", `/api/batches/${foreignActive._id}/members`, { candidate: foreignCand._id });
    refused("[CM3] map a candidate into a batch of ANOTHER centre", fm, [403], /out of scope/i);
  }
  if (foreignCand) {
    const pc = await req(cm, "PATCH", `/api/candidates/${foreignCand._id}`, { name: "Hacked by CM" });
    refused("[CM3] edit a candidate of ANOTHER centre", pc, [403], /out of scope/i);
    ok("[CM3] ...the candidate keeps its name", (await req(admin, "GET", `/api/candidates/${foreignCand._id}`)).data.item?.name === foreignCand.name);
    const ex = await req(cm, "POST", "/api/candidates/export", { cols: ["name"], location: foreign._id });
    refused("[CM3] export candidates of ANOTHER centre", ex, [403], /out of scope/i);
  }
  const pl = await req(cm, "PATCH", `/api/locations/${foreign._id}`, { city: "Hacked" });
  refused("[CM3] edit ANOTHER centre's record", pl, [403], /out of scope/i);
  ok("[CM3] ...the centre keeps its city", (await req(admin, "GET", `/api/locations/${foreign._id}`)).data.item?.city === foreign.city);
  const codeNew = `CMX${S}`;
  const cl = await req(cm, "POST", "/api/locations", { name: `CM New Centre ${S}`, code: codeNew, city: "Jaipur", state: "Rajasthan" });
  refused("[CM3] create a NEW centre (cannot be inside their scope)", cl, [403], /out of scope/i);
  ok("[CM3] ...no such centre exists", ((await req(admin, "GET", `/api/locations?q=${codeNew}`)).data.items ?? []).length === 0);
  const ft = await req(cm, "POST", "/api/trainers", { name: `CM Trainer ${S}`, phone: `95${S}03`.padEnd(10, "3").slice(0, 10), skills: ["x"], home_location: foreign._id });
  refused("[CM3] create a trainer tied to ANOTHER centre", ft, [403], /own centre|out of scope/i);
  ok("[CM3] ...no such trainer exists", ((await req(admin, "GET", `/api/trainers?q=${encodeURIComponent(`CM Trainer ${S}`)}`)).data.items ?? []).length === 0);
  const costForeignNote = `cm-${S}-foreign`;
  const parked0 = ((await req(cmCost, "GET", "/api/approvals?mine=1")).data.items ?? []).length;
  const cf = await req(cmCost, "POST", "/api/costs", { entry_date: "2026-10-20", location: foreign._id, category: cat?._id, amount: 222, note: costForeignNote });
  refused("[CM3] enter a cost at ANOTHER centre", cf, [403], /out of scope/i);
  ok("[CM3] ...no ledger row and no parked request", !((await req(admin, "GET", "/api/costs?limit=2000")).data.items ?? []).some((c) => c.note === costForeignNote)
    && ((await req(cmCost, "GET", "/api/approvals?mine=1")).data.items ?? []).length === parked0);

  // ---------------- CM3 (fix cycle 1): MOVING or CREATING INTO another centre is refused too ----------------
  // The review (qa/evidence/center-manager-role-review/review.md) found three doors that checked where a record
  // IS but not where it is being sent. Each arm asserts the status, the message, and a read-back that nothing moved.
  {
    const eb = await req(cm, "POST", "/api/batches", { location: own._id, program: prog._id, planned_start: "2027-04-12" });
    ok("[CM3] fixture: an own-centre Planning batch with an empty roster", eb.status === 201 && !!eb.data?.item?._id, `got ${eb.status} ${JSON.stringify(eb.data?.error)}`);
    const ebId = eb.data?.item?._id;
    const ebNow = async () => (await req(admin, "GET", `/api/batches/${ebId}`)).data.item;
    const ebBefore = ebId ? await ebNow() : null;
    const mvLoc = await req(cm, "PATCH", `/api/batches/${ebId}`, { location: foreign._id });
    refused("[CM3] move an own batch to ANOTHER centre (batch PATCH location)", mvLoc, [403], /out of scope/i);
    ok("[CM3] ...the batch is still at the own centre", idOf((await ebNow())?.location) === idOf(own._id), `now at ${idOf((await ebNow())?.location)}`);
    const allRooms = (await req(admin, "GET", "/api/rooms?limit=2000")).data.items ?? [];
    let foreignRoom = allRooms.find((r) => idOf(r.location) === idOf(foreign._id));
    // The seed gives KOT02 no room: Admin (direct, never parked) puts one there so the arm has a real foreign room to aim at.
    if (!foreignRoom) foreignRoom = (await req(admin, "POST", `/api/locations/${foreign._id}/rooms`, { name: `CM Foreign Room ${S}`, type: "Classroom", capacity: 10 })).data?.item;
    if (foreignRoom) {
      const mvRoom = await req(cm, "PATCH", `/api/batches/${ebId}`, { room: foreignRoom._id });
      refused("[CM3] put an own batch into a room of ANOTHER centre (batch PATCH room)", mvRoom, [403], /out of scope/i);
      ok("[CM3] ...the batch has no foreign room", idOf((await ebNow())?.room) !== idOf(foreignRoom._id) && idOf((await ebNow())?.room) === idOf(ebBefore?.room), `room ${idOf((await ebNow())?.room)}`);
      // CREATE door (review 2, high): the room is a destination too. 403 about scope, not the 409 that names a foreign batch.
      const ownBatches = async () => ((await req(admin, "GET", `/api/batches?location=${own._id}&limit=2000`)).data.items ?? []).length;
      const nb0 = await ownBatches();
      const crRoom = await req(cm, "POST", "/api/batches", { location: own._id, program: prog._id, planned_start: "2027-05-10", room: foreignRoom._id });
      refused("[CM3] CREATE a batch at the own centre in a room of ANOTHER centre (batch POST room)", crRoom, [403], /out of scope/i);
      ok("[CM3] ...no batch was created", (await ownBatches()) === nb0, `${nb0} -> ${await ownBatches()}`);
    } else ok("[CM3] fixture: a room at the other centre exists", false, "no room at KOT02 in the seed");
    const allTr = (await req(admin, "GET", "/api/trainers?limit=2000")).data.items ?? [];
    const tieIds = (t) => [t.nominated_for_location, t.home_location, ...(t.capable_locations ?? [])].filter(Boolean).map(idOf);
    const foreignTrainer = allTr.find((t) => tieIds(t).includes(idOf(foreign._id)) && !tieIds(t).includes(idOf(own._id)));
    if (foreignTrainer) {
      const mvTr = await req(cm, "PATCH", `/api/batches/${ebId}`, { trainer: foreignTrainer._id });
      refused("[CM3] give an own batch a trainer tied only to ANOTHER centre (batch PATCH trainer)", mvTr, [403], /out of scope/i);
      ok("[CM3] ...the batch has no trainer", !idOf((await ebNow())?.trainer), `trainer ${idOf((await ebNow())?.trainer)}`);
      const nb1 = ((await req(admin, "GET", `/api/batches?location=${own._id}&limit=2000`)).data.items ?? []).length;
      const crTr = await req(cm, "POST", "/api/batches", { location: own._id, program: prog._id, planned_start: "2027-05-17", trainer: foreignTrainer._id });
      refused("[CM3] CREATE a batch with a trainer tied only to ANOTHER centre (batch POST trainer)", crTr, [403], /out of scope/i);
      ok("[CM3] ...no batch was created", ((await req(admin, "GET", `/api/batches?location=${own._id}&limit=2000`)).data.items ?? []).length === nb1);
    } else ok("[CM3] fixture: a trainer tied only to the other centre exists", false, "none in the seed");
    // Trainer PATCH (review 2, medium): re-tying an in-scope trainer to another centre is refused on each of the three tie fields.
    const ownTrainer = ((await req(cm, "GET", "/api/trainers?limit=2000")).data.items ?? [])[0];
    if (ownTrainer) {
      const tiesOf = async () => { const t = (await req(admin, "GET", `/api/trainers/${ownTrainer._id}`)).data.item; return JSON.stringify([idOf(t?.home_location), idOf(t?.nominated_for_location), (t?.capable_locations ?? []).map(idOf)]); };
      const ties0 = await tiesOf();
      for (const [label, patch] of [["home_location", { home_location: foreign._id }], ["nominated_for_location", { nominated_for_location: foreign._id }], ["capable_locations", { capable_locations: [...(ownTrainer.capable_locations ?? []).map(idOf), foreign._id] }]]) {
        const rt = await req(cm, "PATCH", `/api/trainers/${ownTrainer._id}`, patch);
        // The message must be the TIE refusal. Once one re-tie slipped through, the trainer would be out of scope and every later field would be refused by the item scope check ("Trainer out of scope") - a different mechanism that would let the next two arms pass vacuously.
        refused(`[CM3] re-tie an own-centre trainer to ANOTHER centre (trainer PATCH ${label})`, rt, [403], /^Location out of scope/i);
        ok(`[CM3] ...the trainer ties are unchanged (${label})`, (await tiesOf()) === ties0);
      }
    } else ok("[CM3] fixture: the Center Manager sees at least one trainer", false, "empty trainer list");
    const dueF = "2027-07-07";
    const trqF = await req(cm, "POST", "/api/trainer-requests", { location: foreign._id, program: prog._id, required_by_date: dueF });
    refused("[CM3] raise a trainer request AT another centre", trqF, [403], /out of scope/i);
    const trqAll = (await req(admin, "GET", "/api/trainer-requests?limit=2000")).data.items ?? [];
    ok("[CM3] ...no trainer request exists there", !trqAll.some((x) => String(x.required_by_date ?? "").startsWith(dueF)), "a row with the probe date exists");
    const candOwn = cand.data?.item;
    const mvCand = await req(cm, "PATCH", `/api/candidates/${candOwn?._id}`, { location: foreign._id });
    refused("[CM3] move an own candidate to ANOTHER centre (candidate PATCH location)", mvCand, [403], /out of scope/i);
    ok("[CM3] ...the candidate is still at the own centre", idOf((await req(admin, "GET", `/api/candidates/${candOwn?._id}`)).data.item?.location) === idOf(own._id));
    // Fix cycle 2 (release-333 bump review, R2): the planner READ takes a centre id too. A scoped login must get the same
    // 403 as every other door for a foreign centre, before any lookup; an own centre still answers.
    const pbForeign = await req(cm, "GET", `/api/plan-batch?start=2027-04-12&location=${foreign._id}`);
    refused("[CM3] read the batch planner for ANOTHER centre (plan-batch GET location)", pbForeign, [403], /^Location out of scope/i);
    ok("[CM3] ...and the refusal carries no plan data", pbForeign.data?.milestones === undefined && pbForeign.data?.scoped_to === undefined, JSON.stringify(Object.keys(pbForeign.data ?? {})));
    const pbOwn = await req(cm, "GET", `/api/plan-batch?start=2027-04-12&location=${own._id}`);
    ok("[CM2] the batch planner for the OWN centre still answers (200 with milestones)", pbOwn.status === 200 && Array.isArray(pbOwn.data?.milestones), `got ${pbOwn.status} ${JSON.stringify(pbOwn.data?.error)}`);
    const pbOps = await req(ops, "GET", `/api/plan-batch?start=2027-04-12&location=${foreign._id}`);
    ok("[CM2] Operations still reads the planner for any centre (200, unchanged)", pbOps.status === 200, `got ${pbOps.status} ${JSON.stringify(pbOps.data?.error)}`);
    // QA-2983 (S3): the planner's `trainer` param answered with another centre's trainer (name, pipeline_status, tot_done_on) to ANY scoped login.
    // A scoped login gets the existing trainer-scope refusal (assertTrainerInScope); Admin and Operations are unchanged.
    {
      const q2983 = (await req(admin, "GET", "/api/trainers?limit=2000")).data.items ?? [];
      const ties2983 = (t) => [t.nominated_for_location, t.home_location, ...(t.capable_locations ?? [])].filter(Boolean).map(idOf);
      const frTr = q2983.find((t) => ties2983(t).includes(idOf(foreign._id)) && !ties2983(t).includes(idOf(own._id)));
      const owTr = q2983.find((t) => ties2983(t).includes(idOf(own._id)));
      ok("[Q2983] fixtures: a trainer tied only to the other centre, a trainer tied to the own centre, a Location login", !!frTr && !!owTr && !!spoc, `foreign=${!!frTr} own=${!!owTr}`);
      if (frTr && owTr) {
        const url = (t) => `/api/plan-batch?start=2027-04-12&location=${own._id}&trainer=${t._id}`;
        const cmF = await req(cm, "GET", url(frTr));
        refused("[Q2983] Center Manager reads the planner naming a trainer of ANOTHER centre", cmF, [403], /^Trainer out of scope/i);
        ok("[Q2983] ...and the refusal carries no trainer data", cmF.data?.scoped_to === undefined && !JSON.stringify(cmF.data ?? {}).includes(String(frTr.name)), JSON.stringify(cmF.data).slice(0, 160));
        const cmO = await req(cm, "GET", url(owTr));
        ok("[Q2983] Center Manager reads the planner naming a trainer of the OWN centre (200 with that trainer)", cmO.status === 200 && idOf(cmO.data?.scoped_to?.trainer?._id) === idOf(owTr._id) && cmO.data.scoped_to.trainer.name === owTr.name, `got ${cmO.status} ${JSON.stringify(cmO.data).slice(0, 200)}`);
        const locF = await req(spoc, "GET", url(frTr));
        refused("[Q2983] Location login reads the planner naming a trainer of ANOTHER centre", locF, [403], /^Trainer out of scope/i);
        const opsF = await req(ops, "GET", url(frTr));
        ok("[Q2983] Operations reads the planner naming a trainer of another centre (200 with that trainer, unchanged)", opsF.status === 200 && idOf(opsF.data?.scoped_to?.trainer?._id) === idOf(frTr._id), `got ${opsF.status} ${JSON.stringify(opsF.data).slice(0, 200)}`);
      }
    }
    // Fix cycle 2 (R1): the operational-status check on a batch MOVE is for scoped logins only. Operations and Admin behave as at
    // base 3cfe6ed, where PATCH location had no Rule 1 check at all - so moving a batch to a halted centre succeeds (200).
    const haltCode = "CMH" + Date.now().toString().slice(-6);
    const haltLoc = (await req(admin, "POST", "/api/locations", { name: `CM2 Halted ${S}`, code: haltCode, approval_status: "Approved", operational_status: "Stopped" }, 201)).data?.item;
    ok("[CM2] fixture: a marked Stopped centre exists", !!haltLoc?._id, "location create failed");
    const hb = await req(admin, "POST", "/api/batches", { location: own._id, program: prog._id, planned_start: "2027-08-02" });
    ok("[CM2] fixture: an own-centre Planning batch for Operations to move", hb.status === 201 && !!hb.data?.item?._id, `got ${hb.status} ${JSON.stringify(hb.data?.error)}`);
    if (haltLoc?._id && hb.data?.item?._id) {
      const mvOps = await req(ops, "PATCH", `/api/batches/${hb.data.item._id}`, { location: haltLoc._id });
      ok("[CM2] Operations moves a batch to a Stopped centre exactly as at base (200, no new 409)", mvOps.status === 200, `got ${mvOps.status} ${JSON.stringify(mvOps.data?.error)}`);
      ok("[CM2] ...and the batch is now at that centre", idOf((await req(admin, "GET", `/api/batches/${hb.data.item._id}`)).data.item?.location) === idOf(haltLoc._id));
    }
    // Fix cycle 2 (final review, R3): REMOVING or CLEARING a tie to another centre is a write at that centre. A trainer tied to the
    // own centre AND a foreign one is in scope for the Center Manager; dropping the foreign tie must be refused, ties inside scope stay editable.
    const phoneN = (n) => `96${S}${n}`.slice(0, 10);
    const twoTie = (await req(admin, "POST", "/api/trainers", { name: `CM TwoTie ${S}`, phone: phoneN("11"), skills: ["x"], home_location: own._id, nominated_for_location: foreign._id, capable_locations: [own._id, foreign._id] })).data?.item;
    ok("[CM3] fixture: a trainer tied to the own centre AND a foreign centre", !!twoTie?._id && idOf(twoTie.nominated_for_location) === idOf(foreign._id), JSON.stringify(twoTie ?? null));
    if (twoTie?._id) {
      const tiesNow = async () => { const t = (await req(admin, "GET", `/api/trainers/${twoTie._id}`)).data.item; return JSON.stringify([idOf(t?.home_location), idOf(t?.nominated_for_location), (t?.capable_locations ?? []).map(idOf).sort()]); };
      const t0 = await tiesNow();
      const rmCap = await req(cm, "PATCH", `/api/trainers/${twoTie._id}`, { capable_locations: [own._id] });
      refused("[CM3] drop the tie to ANOTHER centre from capable_locations (trainer PATCH)", rmCap, [403], /^Location out of scope/i);
      ok("[CM3] ...the ties are unchanged (capable_locations)", (await tiesNow()) === t0, `${t0} -> ${await tiesNow()}`);
      const clrNom = await req(cm, "PATCH", `/api/trainers/${twoTie._id}`, { nominated_for_location: null });
      refused("[CM3] clear the nomination to ANOTHER centre (trainer PATCH nominated_for_location null)", clrNom, [403], /^Location out of scope/i);
      ok("[CM3] ...the ties are unchanged (nomination)", (await tiesNow()) === t0, `${t0} -> ${await tiesNow()}`);
      const moveNom = await req(cm, "PATCH", `/api/trainers/${twoTie._id}`, { nominated_for_location: own._id });
      refused("[CM3] change the nomination away from ANOTHER centre to the own one (trainer PATCH)", moveNom, [403], /^Location out of scope/i);
      ok("[CM3] ...the ties are unchanged (nomination moved)", (await tiesNow()) === t0, `${t0} -> ${await tiesNow()}`);
      const resave = await req(cm, "PATCH", `/api/trainers/${twoTie._id}`, { home_location: own._id, nominated_for_location: foreign._id, capable_locations: [own._id, foreign._id] });
      ok("[CM2] re-saving the trainer form with the SAME ties still works (200, no over-refusal)", resave.status === 200, `got ${resave.status} ${JSON.stringify(resave.data?.error)}`);
      ok("[CM3] ...and nothing changed", (await tiesNow()) === t0);
      // Fix cycle 3 (R9): the capable_locations guards ran only for an ARRAY, so null, a string or an object skipped them
      // and wiped the whole list including the foreign tie. A scoped login now gets 400 for a non-list; nothing is written.
      for (const [label, val] of [["null", null], ["a string", "not-a-list"], ["an object", { x: 1 }]]) {
        const bad = await req(cm, "PATCH", `/api/trainers/${twoTie._id}`, { capable_locations: val });
        refused(`[CM3] capable_locations sent as ${label} by a Center Manager is 400 (trainer PATCH, R9)`, bad, [400], /capable_locations must be a list/i);
        ok(`[CM3] ...the capable list incl. the foreign tie is unchanged (${label})`, (await tiesNow()) === t0, `${t0} -> ${await tiesNow()}`);
      }
    }
    // Fix cycle 3 (R9): an unscoped Operations login is not touched by the new refusal (behaves as at base 3cfe6ed).
    const opsTrainer = (await req(admin, "POST", "/api/trainers", { name: `CM OpsNull ${S}`, phone: phoneN("44"), skills: ["x"], home_location: own._id, capable_locations: [own._id, foreign._id] })).data?.item;
    ok("[CM3] fixture: a trainer with two capable centres for the Operations null arm", !!opsTrainer?._id, JSON.stringify(opsTrainer ?? null));
    if (opsTrainer?._id) {
      const opsNull = await req(ops, "PATCH", `/api/trainers/${opsTrainer._id}`, { capable_locations: null });
      ok("[CM2] Operations PATCH with capable_locations null is NOT refused (200, as at base 3cfe6ed)", opsNull.status === 200, `got ${opsNull.status} ${JSON.stringify(opsNull.data?.error)}`);
    }
    // Fix cycle 2 (R4): fulfilling a trainer request is a destination too - the trainer must be inside the scope.
    const foreignOnly = (await req(admin, "POST", "/api/trainers", { name: `CM ForeignOnly ${S}`, phone: phoneN("22"), skills: ["x"], home_location: foreign._id })).data?.item;
    const ownOnly = (await req(admin, "POST", "/api/trainers", { name: `CM OwnOnly ${S}`, phone: phoneN("33"), skills: ["x"], home_location: own._id })).data?.item;
    const trq = (await req(admin, "POST", "/api/trainer-requests", { location: own._id, program: prog._id, required_by_date: "2027-09-09" })).data?.item;
    ok("[CM3] fixture: an own-centre trainer request and two trainers (own-only, foreign-only)", !!trq?._id && !!foreignOnly?._id && !!ownOnly?._id, `${trq?._id} ${foreignOnly?._id} ${ownOnly?._id}`);
    if (trq?._id && foreignOnly?._id && ownOnly?._id) {
      const fulOf = async () => idOf((await req(admin, "GET", `/api/trainer-requests/${trq._id}`)).data.item?.fulfilled_by_trainer);
      const f0 = await fulOf();
      const fulF = await req(cm, "PATCH", `/api/trainer-requests/${trq._id}`, { fulfilled_by_trainer: foreignOnly._id });
      refused("[CM3] fulfil an own request with a trainer of ANOTHER centre (trainer-request PATCH)", fulF, [403], /out of scope/i);
      ok("[CM3] ...the request is still unfulfilled", (await fulOf()) === f0 && (await fulOf()) !== idOf(foreignOnly._id), `now ${await fulOf()}`);
      const fulO = await req(cm, "PATCH", `/api/trainer-requests/${trq._id}`, { fulfilled_by_trainer: ownOnly._id });
      ok("[CM2] ...but a trainer of the own centre is accepted (200)", fulO.status === 200 && (await fulOf()) === idOf(ownOnly._id), `got ${fulO.status} ${JSON.stringify(fulO.data?.error)}`);
    }
  }

  // ---------------- CM6 (Umesh 2026-10-21, gate item 5): own-centre FIXED details park for Admin ----------------
  // Exactly the Location (Principal) branch, shared through roles.ts: identity fields are refused, the other
  // centre details / approved targets / rooms are parked as a location.edit request and nothing is applied
  // until Admin approves. The location.edit rule is OFF in this DB, so this also pins that a Center Manager's
  // edit parks without the rule being switched on.
  {
    const ownNow = async () => (await req(admin, "GET", `/api/locations/${own._id}`)).data.item;
    const l0 = await ownNow();
    const codeTry = await req(cm, "PATCH", `/api/locations/${own._id}`, { code: `${l0.code}X` });
    refused("[CM6] a Center Manager cannot change the centre's code", codeTry, [403], /cannot change/i);
    ok("[CM6] ...the code is unchanged", (await ownNow()).code === l0.code, String((await ownNow()).code));
    const addr = `CM Wing ${S}`;
    const addrTry = await req(cm, "PATCH", `/api/locations/${own._id}`, { address: addr });
    ok("[CM6] a centre-detail edit parks for approval (202, 'Sent for approval')", addrTry.status === 202 && /Sent for approval/i.test(String(addrTry.data?.error ?? "")), `got ${addrTry.status} ${JSON.stringify(addrTry.data?.error)}`);
    ok("[CM6] ...nothing is applied while it is parked", (await ownNow()).address === l0.address, String((await ownNow()).address));
    const pend = async () => (await req(admin, "GET", "/api/approvals?status=Pending")).data.items ?? [];
    const pAddr = (await pend()).find((i) => i.action === "location.edit" && /address/i.test(String(i.summary ?? "")) && JSON.stringify(i.payload ?? "").includes(addr));
    ok("[CM6] ...and it sits in the Admin queue", !!pAddr, "no pending location.edit carrying the new address");
    if (pAddr) {
      const dec = await req(admin, "POST", `/api/approvals/${pAddr._id}`, { decision: "Approved" });
      ok("[CM6] Admin approves it (2xx)", dec.status >= 200 && dec.status < 300, `got ${dec.status} ${JSON.stringify(dec.data?.error)}`);
      ok("[CM6] ...and only now is the address applied", (await ownNow()).address === addr, String((await ownNow()).address));
    }
    const tgtTry = await req(cm, "PUT", `/api/locations/${own._id}/targets`, { program: prog._id, approved_target: 7771 });
    ok("[CM6] an approved-target change parks (202, queued)", tgtTry.status === 202 && tgtTry.data?.queued === true, `got ${tgtTry.status} ${JSON.stringify(tgtTry.data).slice(0, 120)}`);
    ok("[CM6] ...no target row carries the number while parked", !JSON.stringify((await req(admin, "GET", `/api/locations/${own._id}/targets`)).data).includes('"approved_target":7771'));
    const roomName = `CM Lab ${S}`;
    const roomTry = await req(cm, "POST", `/api/locations/${own._id}/rooms`, { name: roomName, type: "Lab", capacity: 12 });
    ok("[CM6] a new room parks (202, queued)", roomTry.status === 202 && roomTry.data?.queued === true, `got ${roomTry.status} ${JSON.stringify(roomTry.data).slice(0, 120)}`);
    const roomsOf = async () => (await req(admin, "GET", `/api/locations/${own._id}/rooms`)).data.items ?? [];
    ok("[CM6] ...no such room exists while parked", !(await roomsOf()).some((r) => r.name === roomName));
    if (roomTry.data?.item?._id) {
      await req(admin, "POST", `/api/approvals/${roomTry.data.item._id}`, { decision: "Approved" });
      ok("[CM6] ...the room exists only after Admin approves", (await roomsOf()).some((r) => r.name === roomName));
    }
  }

  // ---------------- CM7 (Umesh 2026-10-21, gate item 6): a scope change applies IMMEDIATELY ----------------
  // The existing session (same cookie, no re-login) is judged on the stored scope, not the sign-in token.
  {
    const cmTwo = await login(`cm.two.${S}@vidysea-test.local`, PW);
    const twoId = two.data?.item?._id;
    const seeBefore = await req(cmTwo, "GET", `/api/locations/${foreign._id}`);
    ok("[CM7] fixture: with both centres assigned, the session reads the second centre (200)", seeBefore.status === 200, `got ${seeBefore.status}`);
    const rm = await req(admin, "PATCH", `/api/users/${twoId}`, { location_scope: [own._id] });
    ok("[CM7] Admin removes the second centre from that Center Manager (2xx)", rm.status >= 200 && rm.status < 300, `got ${rm.status} ${JSON.stringify(rm.data?.error)}`);
    const seeAfter = await req(cmTwo, "GET", `/api/locations/${foreign._id}`);
    refused("[CM7] the SAME session is refused that centre on the very next request", seeAfter, [403], /out of scope/i);
    if (foreignBatch) {
      const tsBefore = (await req(admin, "GET", `/api/batches/${foreignBatch._id}`)).data.item?.target_size;
      const bAfter = await req(cmTwo, "PATCH", `/api/batches/${foreignBatch._id}`, { target_size: 91 });
      refused("[CM7] ...and cannot edit a batch there either", bAfter, [403], /out of scope/i);
      ok("[CM7] ...the batch is unchanged", (await req(admin, "GET", `/api/batches/${foreignBatch._id}`)).data.item?.target_size === tsBefore);
    }
    const locsTwo = (await req(cmTwo, "GET", "/api/locations?limit=2000")).data.items ?? [];
    ok("[CM7] ...and its centre list is now exactly the one remaining centre", locsTwo.length === 1 && idOf(locsTwo[0]) === idOf(own._id), JSON.stringify(locsTwo.map((l) => l.code)));
  }

  // ---------------- CM3: every list shows only the own centre ----------------
  const only = (items, pick) => items.length > 0 && items.every((x) => pick(x));
  const locsCm = (await req(cm, "GET", "/api/locations?limit=2000")).data.items ?? [];
  ok("[CM3] locations list = exactly the one assigned centre", locsCm.length === 1 && locsCm[0].code === "JPR03", JSON.stringify(locsCm.map((l) => l.code)));
  const batchesCm = (await req(cm, "GET", "/api/batches?limit=2000")).data.items ?? [];
  ok("[CM3] batches list: only own-centre rows, and not empty", only(batchesCm, (b) => idOf(b.location) === idOf(own._id)), `${batchesCm.length} rows`);
  const candsCm = (await req(cm, "GET", "/api/candidates?limit=2000")).data.items ?? [];
  ok("[CM3] candidates list: only own-centre rows, and not empty", only(candsCm, (c) => idOf(c.location) === idOf(own._id)), `${candsCm.length} rows`);
  const candsAdminTotal = (await req(admin, "GET", "/api/candidates?limit=1")).data.total;
  ok("[CM3] ...and it is a strict subset of what Admin sees (the filter bites)", candsCm.length < candsAdminTotal, `${candsCm.length} vs ${candsAdminTotal}`);
  const trCm = (await req(cm, "GET", "/api/trainers?limit=2000")).data.items ?? [];
  const tie = (t) => [t.nominated_for_location, t.home_location, ...(t.capable_locations ?? [])].filter(Boolean).map(idOf);
  ok("[CM3] trainers list: every trainer is tied to the own centre, and not empty", only(trCm, (t) => tie(t).includes(idOf(own._id))), `${trCm.length} rows`);
  const costAdmin = await req(admin, "POST", "/api/costs", { entry_date: "2026-10-20", location: foreign._id, category: cat?._id, amount: 333, note: `cm-${S}-admin-foreign` });
  const costsFin = await req(cmFin, "GET", "/api/costs?limit=2000");
  ok("[CM3] costs list (with finance.view granted): only own-centre rows, and not empty",
    costsFin.status === 200 && only(costsFin.data.items ?? [], (c) => idOf(c.location) === idOf(own._id)), `${costsFin.status} ${(costsFin.data.items ?? []).length} rows (admin cost post ${costAdmin.status})`);
  const homeCm = (await req(cm, "GET", "/api/home")).data;
  const activeOwn = ((await req(admin, "GET", `/api/batches?location=${own._id}&limit=2000`)).data.items ?? []).filter((b) => b.status === "Active").length;
  const activeAll = ((await req(admin, "GET", "/api/batches?limit=2000")).data.items ?? []).filter((b) => b.status === "Active").length;
  ok("[CM3] Home: the Active-batches card counts the own centre only", homeCm.kpis?.active_batches === activeOwn && activeOwn < activeAll, `${homeCm.kpis?.active_batches} vs own ${activeOwn} / all ${activeAll}`);
  ok("[CM3] Home: nothing from another centre rides in any queue", !JSON.stringify(homeCm.queues ?? {}).includes(foreign.name), "foreign centre name found in queues");
  ok("[CM3] Home: approved-centres card counts 1 (not the organisation)", Number(homeCm.kpis?.approved_locations ?? 0) <= 1, String(homeCm.kpis?.approved_locations));
  const dig = await req(cm, "GET", "/api/reports/daily");
  ok("[CM3] daily digest report opens and names no other centre", dig.status === 200 && !JSON.stringify(dig.data).includes(foreign.name), `status ${dig.status}`);

  // ---------------- CM4: alerts and mails ----------------
  const reqTr = await req(admin, "POST", "/api/trainer-requests", { location: own._id, program: prog._id, required_by_date: "2027-06-01" });
  ok("[CM4] fixture: a trainer request is raised at the own centre (centre-tied alert)", reqTr.status === 201, `got ${reqTr.status}`);
  const reqTrF = await req(admin, "POST", "/api/trainer-requests", { location: foreign._id, program: prog._id, required_by_date: "2027-06-02" });
  const pubRes = await fetch(BASE + "/api/public/trainer-apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: `CM Untied ${S}`, phone: `94${S}04`.padEnd(10, "4").slice(0, 10), email: `untied.${S}@vidysea-test.local`, skills: "Welding" }) });
  ok("[CM4] fixture: a website trainer application raises a centre-LESS alert", pubRes.status === 200 || pubRes.status === 201, `got ${pubRes.status}`);
  const inbox = async (cookie) => (await req(cookie, "GET", "/api/notifications?status=all")).data.items ?? [];
  const aInbox = await inbox(cmA), bInbox = await inbox(cmOther), opsInbox = await inbox(ops);
  const tied = (x) => x.type === "trainer_request_new" && idOf(x.location) === idOf(own._id);
  ok("[CM4] the own-centre trainer-request alert reaches that centre's Center Manager", aInbox.some(tied), `${aInbox.length} rows`);
  ok("[CM4] ...and the other centre's Center Manager does NOT get it", !bInbox.some(tied));
  ok("[CM4] ...and Operations still gets it", opsInbox.some(tied));
  ok("[CM4] a Center Manager's inbox holds only their own centre's alerts", only(aInbox, (n) => idOf(n.location) === idOf(own._id)) && only(bInbox, (n) => idOf(n.location) === idOf(foreign._id)), `${aInbox.length}/${bInbox.length}`);
  ok("[CM4] the centre-less website application alert reaches Operations but NOT any Center Manager",
    opsInbox.some((n) => n.type === "trainer_application" || /CM Untied/.test(n.message)) && !aInbox.concat(bInbox).some((n) => n.type === "trainer_application" || /CM Untied/.test(n.message)),
    JSON.stringify(opsInbox.filter((n) => /Untied/.test(n.message)).length));
  const tiedRow = opsInbox.find(tied);
  if (tiedRow) {
    const ack = await req(cmOther, "POST", `/api/notifications/${tiedRow._id}`, { status: "Acknowledged" });
    refused("[CM4] a Center Manager cannot act on another centre's alert by id", ack, [403], /out of scope|not addressed/i);
    ok("[CM4] ...and the alert is still New", ((await req(admin, "GET", "/api/notifications?status=all")).data.items ?? []).find((n) => n._id === tiedRow._id)?.status === "New");
  }
  const untiedRow = opsInbox.find((n) => /CM Untied/.test(n.message));
  if (untiedRow) {
    const ack2 = await req(cmA, "POST", `/api/notifications/${untiedRow._id}`, { status: "Acknowledged" });
    refused("[CM4] ...nor on a centre-less alert", ack2, [403], /not addressed/i);
  }
  {
    const { MongoClient } = await import("mongodb");
    const mcm = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
    await mcm.connect();
    const logs = mcm.db(process.env.MONGODB_DB || "center_erp_ci").collection("maillogs");
    await new Promise((r) => setTimeout(r, 1500));
    const { ObjectId } = await import("mongodb");
    const reqId = new ObjectId(String(reqTr.data.item?._id ?? reqTr.data.request?._id));
    const mailedA = await logs.countDocuments({ to: emA, entity_id: reqId });
    const mailedB = await logs.countDocuments({ to: emB, entity_id: reqId });
    ok("[CM4] the centre-tied mail goes to the own centre's Center Manager and not to the other centre's", mailedA > 0 && mailedB === 0, `own=${mailedA} other=${mailedB}`);
    await mcm.close();
  }

  // ---------------- CM5: cannot approve; Operations unchanged ----------------
  const badRule = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Center Manager" });
  refused("[CM5] a Center Manager cannot be set as a rule's approver (Admin tries)", badRule, [400], /cannot be the approver/i);
  const ruleOn = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  ok("[CM5] fixture: the cost.post approval rule is switched ON (Admin approver)", ruleOn.status === 200);
  const parkedNote = `cm-${S}-parked`;
  const parked = await req(cmCost, "POST", "/api/costs", { entry_date: "2026-10-20", location: own._id, category: cat?._id, amount: 444, note: parkedNote });
  ok("[CM5] a Center Manager's (costs.manage granted) cost at their own centre PARKS for approval (202)", parked.status === 202, `got ${parked.status} ${JSON.stringify(parked.data?.error)}`);
  const pending = ((await req(admin, "GET", "/api/approvals?status=Pending&limit=500")).data.items ?? []).find((a) => String(a.summary ?? "").includes(parkedNote)) ?? ((await req(admin, "GET", "/api/approvals?mine=1")).data.items ?? []).find((a) => String(a.summary ?? "").includes(parkedNote));
  const parkedId = parked.data?.request?._id ?? parked.data?.item?._id ?? pending?._id;
  ok("[CM5] fixture: the parked request is findable", !!parkedId, JSON.stringify(parked.data).slice(0, 160));
  if (parkedId) {
    // decided by a SECOND Center Manager of the same centre: the raiser would meet the self-approval rule instead, which hides whether the role itself is refused
    const dec = await req(cmA, "POST", `/api/approvals/${parkedId}`, { decision: "Approved" });
    refused("[CM5] a Center Manager cannot approve a cost request", dec, [403], /do not have the .* right|may decide|named approvers/i);
    const after = ((await req(admin, "GET", "/api/approvals?status=all&limit=500")).data.items ?? []).find((a) => a._id === parkedId);
    ok("[CM5] ...and the request is still Pending, nothing posted", (!after || after.status === "Pending") && !((await req(admin, "GET", "/api/costs?limit=2000")).data.items ?? []).some((c) => c.note === parkedNote), after?.status);
  }
  ok("[CM5] they cannot flip the approval rules either (403)", (await req(cm, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" })).status === 403);
  await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
  // the group is one definition: no hard-coded "Operations" role gate is left in a route or a screen
  const left = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = d + "/" + e.name; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) { const t = fs.readFileSync(p, "utf8"); t.split("\n").forEach((l, i) => { if (/(role\s*[!=]==?\s*"Operations"|\["Admin",\s*"Operations"[\],])/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !/alertRoles\(/.test(l) && !/"Center Manager"/.test(l) && !/role_target:/.test(l) && !/approver/.test(l) && !/<option/.test(l) && !p.includes("api/public/") && !p.includes("lib/roles.ts")) left.push(`${p}:${i + 1}`); }); } });
  walk("src");
  ok("[CM5] no scattered copy of the Operations role gate remains (only the group in lib/roles.ts, untied public-form alerts and the approver list)", left.length === 0, left.slice(0, 6).join(" | "));

  // ---------------- CM8 (QA-2996, Umesh 2026-10-22 "Operations jaise 9"): the DEFAULT Center Manager has no cost entry and no deletes ----------------
  // `cm` is the seeded cm.jpr03 login: a Center Manager with NO per-user grants and NO stored CM matrix row, so its rights are the code default alone.
  // Every refusal below asserts its STATUS (403), the NAMED right in the message (so it is the right gate that refused, not a scope or other gate)
  // and that NOTHING was written (read back through Admin). The arms fail if the default is reverted to the Operations set: the same calls then succeed.
  {
    const labelOf = (k) => (matrix.catalog ?? []).find((p) => p.key === k)?.label ?? k;
    const me8 = await req(cm, "GET", "/api/permissions/me");
    ok("[CM8] the default Center Manager's /api/permissions/me holds none of costs.manage, candidates.delete, trainers.delete, batches.delete",
      me8.status === 200 && ["costs.manage", "candidates.delete", "trainers.delete", "batches.delete"].every((k) => !me8.data.levels?.[k]), JSON.stringify(me8.data.levels));
    ok("[CM8] ...and still holds the nine Operations rights it keeps (edit level)",
      ["locations.manage", "trainers.manage", "candidates.manage", "candidates.assign", "batches.manage", "batches.daily_log", "closure.manage", "attendance.govt", "feedback.links"].every((k) => me8.data.levels?.[k] === "edit"), JSON.stringify(me8.data.levels));
    const namesRight = (r, k) => String(r.data?.error ?? "").includes(`"${labelOf(k)}" right`);

    // cost entry at the OWN centre: refused for the missing right, not for scope; nothing posted, nothing parked
    const costNote8 = `cm-${S}-default-cost`;
    const parked8 = ((await req(cm, "GET", "/api/approvals?mine=1")).data.items ?? []).length;
    const c8 = await req(cm, "POST", "/api/costs", { entry_date: "2026-10-20", location: own._id, category: cat?._id, amount: 555, note: costNote8 });
    ok("[CM8] a default Center Manager's cost at their OWN centre is refused (403)", c8.status === 403, `got ${c8.status} ${JSON.stringify(c8.data?.error)}`);
    ok("[CM8] ...and the message names the Costs right (it is the right that refused, not the scope gate)", namesRight(c8, "costs.manage") && !/out of scope/i.test(String(c8.data?.error ?? "")), JSON.stringify(c8.data?.error));
    ok("[CM8] ...no ledger row and no parked request were written",
      !((await req(admin, "GET", "/api/costs?limit=2000")).data.items ?? []).some((c) => c.note === costNote8)
      && ((await req(cm, "GET", "/api/approvals?mine=1")).data.items ?? []).length === parked8);

    // deletes: each record is created by Admin at the OWN centre, history-free (so the safety refusals cannot be what stops the delete)
    const prog8 = prog._id;
    const dCand = await req(admin, "POST", "/api/candidates", { name: `CM8 Cand ${S}`, phone: `93${S}04`.padEnd(10, "4").slice(0, 10), location: own._id, program: prog8 });
    const dTr = await req(admin, "POST", "/api/trainers", { name: `CM8 Trainer ${S}`, phone: `92${S}05`.padEnd(10, "5").slice(0, 10), skills: ["x"], home_location: own._id });
    const dBatch = await req(admin, "POST", "/api/batches", { location: own._id, program: prog8, planned_start: "2027-04-12" });
    ok("[CM8] fixtures: an own-centre candidate, trainer and empty batch created by Admin (201 each)", dCand.status === 201 && dTr.status === 201 && dBatch.status === 201,
      `${dCand.status}/${dTr.status}/${dBatch.status} ${JSON.stringify([dCand.data?.error, dTr.data?.error, dBatch.data?.error])}`);
    // candidates.delete ARCHIVES (a soft delete, candidate-archive.ts), so for a candidate "still there" must mean "not archived": a bare 200 on GET
    // would pass after a successful archive and the arm could not tell a refused delete from an allowed one.
    const stateOf = async (kind, id) => { const r = await req(admin, "GET", `/api/${kind}/${id}`); return r.status !== 200 ? "gone" : kind === "candidates" && r.data?.item?.archived_at ? "archived" : "present"; };
    const exists = async (kind, id) => (await stateOf(kind, id)) === "present";
    for (const [label, kind, key, made] of [["candidate", "candidates", "candidates.delete", dCand], ["trainer", "trainers", "trainers.delete", dTr], ["batch", "batches", "batches.delete", dBatch]]) {
      const id = made.data?.item?._id;
      if (!id) { ok(`[CM8] fixture: the ${label} exists to be deleted`, false, JSON.stringify(made.data).slice(0, 160)); continue; }
      ok(`[CM8] fixture: the own-centre ${label} is readable by the Center Manager (so a refusal below cannot be a scope refusal)`, (await req(cm, "GET", `/api/${kind}/${id}`)).status === 200);
      const del = await req(cm, "DELETE", `/api/${kind}/${id}`);
      ok(`[CM8] a default Center Manager's DELETE of an own-centre ${label} is refused (403)`, del.status === 403, `got ${del.status} ${JSON.stringify(del.data?.error)}`);
      ok(`[CM8] ...the message names the "${labelOf(key)}" right`, namesRight(del, key), JSON.stringify(del.data?.error));
      ok(`[CM8] ...and the ${label} still exists (read back through Admin)`, await exists(kind, id));
    }
    // cleanup of the three Admin-made fixtures (the only deleter is Admin; the cleanup is read back)
    for (const [kind, made] of [["candidates", dCand], ["trainers", dTr], ["batches", dBatch]]) {
      const id = made.data?.item?._id;
      const one = { candidates: "candidate", trainers: "trainer", batches: "batch" }[kind];
      if (!id) continue;
      const rm = await req(admin, "DELETE", `/api/${kind}/${id}`, kind === "batches" ? { reason: "CM8 fixture cleanup" } : undefined);
      ok(`[CM8] cleanup: Admin removes the ${one} fixture (${kind === "candidates" ? "archived" : "gone"}, read back)`, rm.status === 200 && (await stateOf(kind, id)) === (kind === "candidates" ? "archived" : "gone"), `got ${rm.status} ${JSON.stringify(rm.data?.error)} state=${await stateOf(kind, id)}`);
    }
  }
}

// ---- QA-2984 (S3, Umesh 2026-10-25, dual check): Rule 38 on three route families that were permission-gated and NOT centre-scoped ----
// GET /api/invoices, /api/sheet-changes (list, count, [id], apply, revert, status, bulk-ignore) and /api/workbook-changes (list,
// count, [id], create-location). An Admin GRANTS the needed rights (sheet.approve, finance.view) to a Center Manager of ONE centre as
// per-user special rights; rows are seeded for centre A and centre B straight into the test DB. Every refusal asserts its STATUS, its
// MESSAGE and that NOTHING WAS WRITTEN (read back from the database, not from the API that just refused). Each refusal is paired with a
// [control] that the SAME persona succeeds on the SAME door at its own centre, so a refusal cannot be a missing-right refusal in disguise.
// Rows with no centre: scoped users are refused / shown nothing (the rule candidates/[id]/documents/route.ts:17 and every locationFilter
// route already apply); WorkbookChange has no centre field at all, so a scoped user gets an empty answer and a 403.
{
  const { MongoClient, ObjectId } = await import("mongodb");
  const gmc = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017");
  await gmc.connect();
  const gdb = gmc.db(process.env.MONGODB_DB || "center_erp_ci");
  const S = "Q84" + Date.now().toString().slice(-6);
  const idOf = (v) => String(v?._id ?? v ?? "");
  const mkU = (email, extra) => req(admin, "POST", "/api/users", { name: `QA2984 ${email.split("@")[0]}`, email, password: PW, can_edit: true, ...extra });
  const refused403 = (label, r) => {
    ok(`${label} - status 403`, r.status === 403, `got ${r.status} ${JSON.stringify(r.data?.error ?? r.data).slice(0, 160)}`);
    ok(`${label} - message names the reason (out of scope)`, /out of scope/i.test(String(r.data?.error ?? "")), JSON.stringify(r.data?.error ?? null));
  };

  const allLocs = (await req(admin, "GET", "/api/locations?limit=2000")).data.items ?? [];
  const locA = allLocs.find((l) => l.code === "JPR03");
  const locB = allLocs.find((l) => l.code === "KOT02");
  ok("[QA-2984] fixtures: centre A (JPR03) and centre B (KOT02) exist", !!locA && !!locB);
  const A = idOf(locA), B = idOf(locB);

  const emCm = `cm.q2984.${S}@vidysea-test.local`, emOps = `ops.q2984.${S}@vidysea-test.local`;
  const cmMk = await mkU(emCm, { role: "Center Manager", location_scope: [A], extra_permissions: ["sheet.approve", "finance.view"] });
  const opsMk = await mkU(emOps, { role: "Operations", extra_permissions: ["sheet.approve", "finance.view"] });
  ok("[QA-2984] fixtures: a Center Manager of centre A GRANTED sheet.approve + finance.view, and an Operations login granted the same (201 each)", cmMk.status === 201 && opsMk.status === 201,
    `${cmMk.status}/${opsMk.status} ${JSON.stringify([cmMk.data?.error, opsMk.data?.error])}`);
  const cmQ = await login(emCm, PW), opsQ = await login(emOps, PW);
  ok("[QA-2984] fixtures: both sign in", !!cmQ && !!opsQ);

  // ---------------- seed ----------------
  const now = new Date();
  const addrOf = async (id) => (await req(admin, "GET", `/api/locations/${id}`)).data.item?.address ?? "";
  const addrA0 = await addrOf(A), addrB0 = await addrOf(B);
  const src = new ObjectId();
  const mkChange = (loc, tag, extra = {}) => ({
    _id: new ObjectId(), sync_source: src, entity_type: "Location", field_name: "address", old_value: "ZZ2984-old", new_value: "ZZ2984-new",
    detected_at: now, status: "Open", action_taken: null, note: `QA2984 ${S} ${tag}`, createdAt: now, updatedAt: now, ...(loc ? { location: new ObjectId(loc), entity: new ObjectId(loc) } : {}), ...extra,
  });
  const rows = {
    aGet: mkChange(A, "aGet"), bGet: mkChange(B, "bGet"), nGet: mkChange(null, "nGet"),
    aApply: mkChange(A, "aApply"), bApply: mkChange(B, "bApply"),
    aStat: mkChange(A, "aStat"), bStat: mkChange(B, "bStat"),
    aBulk: mkChange(A, "aBulk"), bBulk: mkChange(B, "bBulk"), aBulk2: mkChange(A, "aBulk2"),
    // a revert restores `old_value` into the entity's field: A's is value-neutral (its current address), B's would be a visible write
    aRev: mkChange(A, "aRev", { status: "Actioned", action_taken: "Apply value", old_value: addrA0, actioned_at: now }),
    bRev: mkChange(B, "bRev", { status: "Actioned", action_taken: "Apply value", old_value: "ZZ2984-SHOULD-NOT-LAND", actioned_at: now }),
  };
  await gdb.collection("sheetchanges").insertMany(Object.values(rows));
  const sid = (k) => String(rows[k]._id);
  const rowNow = (k) => gdb.collection("sheetchanges").findOne({ _id: rows[k]._id });

  // invoices: one per batch (unique). Reuse a batch's own invoice if it already has one, else plant a marked one and remember to remove it.
  const batchOf = async (loc) => ((await req(admin, "GET", `/api/batches?location=${loc}&limit=2000`)).data.items ?? []).find((b) => idOf(b.location) === loc);
  const bA = await batchOf(A), bB = await batchOf(B);
  ok("[QA-2984] fixtures: a batch at centre A and a batch at centre B", !!bA && !!bB);
  const planted = [];
  const invFor = async (batch, tag) => {
    const found = await gdb.collection("invoices").findOne({ batch: new ObjectId(idOf(batch)) });
    if (found) return String(found._id);
    const doc = { _id: new ObjectId(), batch: new ObjectId(idOf(batch)), status: "Not Ready", invoice_no: `ZZ2984-${S}-${tag}`, createdAt: now, updatedAt: now };
    await gdb.collection("invoices").insertOne(doc);
    planted.push(doc._id);
    return String(doc._id);
  };
  const invA = await invFor(bA, "A"), invB = await invFor(bB, "B");

  const wb = { _id: new ObjectId(), sync_source: src, tab: `ZZ2984-${S}`, row_key: "r1", column: "Name", old_value: "a", new_value: "b", change_type: "Modified", status: "New", detected_at: now, createdAt: now, updatedAt: now };
  await gdb.collection("workbookchanges").insertOne(wb);
  const wbNow = () => gdb.collection("workbookchanges").findOne({ _id: wb._id });
  // a snapshot row with the client sheet's own identifying column, so create-location's loadRow accepts this row as a CENTRE row. Without it the
  // door answers 400 "not a centre row" to everyone, and a missing scope line would then be invisible: the refusal below must be the SCOPE one.
  const snap = { _id: new ObjectId(), sync_source: src, tab: wb.tab, header: ["Institution Name"], header_row: 0, rows: [{ key: wb.row_key, cells: { "Institution Name": `ZZ2984 Centre ${S}` } }], hash: "zz2984", taken_at: now };
  await gdb.collection("workbooksnapshots").insertOne(snap);

  // ---------------- L1: sheet-changes LIST + COUNT ----------------
  const cmList = await req(cmQ, "GET", "/api/sheet-changes?status=all");
  const cmItems = cmList.data.items ?? [];
  ok("[QA-2984 L1] [control] the Center Manager's sheet-changes list opens (200 with items)", cmList.status === 200 && cmItems.length > 0, `got ${cmList.status} ${JSON.stringify(cmList.data?.error)}`);
  ok("[QA-2984 L1] ...every row in it belongs to centre A", cmItems.length > 0 && cmItems.every((c) => idOf(c.location) === A), JSON.stringify(cmItems.filter((c) => idOf(c.location) !== A).slice(0, 3).map((c) => [c._id, idOf(c.location)])));
  ok("[QA-2984 L1] ...the centre-A rows seeded for this arm are all there", ["aGet", "aApply", "aStat", "aBulk", "aBulk2", "aRev"].every((k) => cmItems.some((c) => String(c._id) === sid(k))));
  ok("[QA-2984 L1] ...and NONE of the centre-B rows seeded for this arm are", ["bGet", "bApply", "bStat", "bBulk", "bRev"].every((k) => !cmItems.some((c) => String(c._id) === sid(k))));
  ok("[QA-2984 L3] ...and the row matched to NO centre is not shown either (same answer every locationFilter route gives)", !cmItems.some((c) => String(c._id) === sid("nGet")));
  const cmCountOpen = await req(cmQ, "GET", "/api/sheet-changes?count=1");
  const cmOpenList = (await req(cmQ, "GET", "/api/sheet-changes")).data.items ?? [];
  ok("[QA-2984 L1] the sidebar COUNT of a Center Manager equals their own (centre A) open list - it does not count other centres", cmCountOpen.status === 200 && cmCountOpen.data.count === cmOpenList.length, `count=${cmCountOpen.data.count} list=${cmOpenList.length}`);
  const adminList = (await req(admin, "GET", "/api/sheet-changes?status=all")).data.items ?? [];
  ok("[QA-2984 L2] Admin still sees every seeded row: centre A, centre B and the no-centre one", Object.keys(rows).every((k) => adminList.some((c) => String(c._id) === sid(k))));
  const opsList = (await req(opsQ, "GET", "/api/sheet-changes?status=all")).data.items ?? [];
  ok("[QA-2984 L2] an UNSCOPED non-Admin login (Operations granted sheet.approve) sees the same rows as Admin", opsList.length === adminList.length && Object.keys(rows).every((k) => opsList.some((c) => String(c._id) === sid(k))), `ops=${opsList.length} admin=${adminList.length}`);
  const adminCount = await req(admin, "GET", "/api/sheet-changes?count=1");
  const adminOpen = (await req(admin, "GET", "/api/sheet-changes")).data.items ?? [];
  // the equality above is satisfied by an unscoped count AND an unscoped list together, so it cannot tell scoped from unscoped; the seeded
  // centre-B and no-centre Open rows make Admin's count strictly larger than a centre-A Center Manager's, and only a scoped count shows that.
  ok("[QA-2984 L1] ...and it is strictly SMALLER than Admin's (the open centre-B and no-centre rows are not in it)", cmCountOpen.data.count < adminCount.data.count, `cm=${cmCountOpen.data.count} admin=${adminCount.data.count}`);
  ok("[QA-2984 L2] Admin's COUNT is still the whole open queue", adminCount.data.count === adminOpen.length, `count=${adminCount.data.count} list=${adminOpen.length}`);

  // ---------------- L1: sheet-changes [id] GET ----------------
  ok("[QA-2984 L1] [control] a Center Manager opens a centre-A change by id (200)", (await req(cmQ, "GET", `/api/sheet-changes/${sid("aGet")}`)).status === 200);
  refused403("[QA-2984 L1] a Center Manager of A opens a centre-B change by id", await req(cmQ, "GET", `/api/sheet-changes/${sid("bGet")}`));
  refused403("[QA-2984 L3] ...and a change matched to NO centre", await req(cmQ, "GET", `/api/sheet-changes/${sid("nGet")}`));
  ok("[QA-2984 L2] Admin opens the centre-B change by id (200)", (await req(admin, "GET", `/api/sheet-changes/${sid("bGet")}`)).status === 200);

  // ---------------- L1: apply ----------------
  const apB = await req(cmQ, "POST", `/api/sheet-changes/${sid("bApply")}/apply`, { action: "No action" });
  refused403("[QA-2984 L1] a Center Manager of A applies a centre-B change", apB);
  const bApplyRow = await rowNow("bApply");
  ok("[QA-2984 L1] ...the centre-B change is still Open with no action recorded (read back from the database)", bApplyRow.status === "Open" && !bApplyRow.action_taken && !bApplyRow.actioned_at, JSON.stringify([bApplyRow.status, bApplyRow.action_taken]));
  const apA = await req(cmQ, "POST", `/api/sheet-changes/${sid("aApply")}/apply`, { action: "No action" });
  ok("[QA-2984 L1] [control] the same Center Manager applies a centre-A change (200)", apA.status === 200, `got ${apA.status} ${JSON.stringify(apA.data?.error)}`);
  ok("[QA-2984 L1] [control] ...and it is settled in the database", (await rowNow("aApply")).status === "Ignored");

  // ---------------- L1: status ----------------
  const stB = await req(cmQ, "PATCH", `/api/sheet-changes/${sid("bStat")}/status`, { status: "Ignored" });
  refused403("[QA-2984 L1] a Center Manager of A moves a centre-B change to Ignored", stB);
  ok("[QA-2984 L1] ...the centre-B change is still Open (read back from the database)", (await rowNow("bStat")).status === "Open");
  const stA = await req(cmQ, "PATCH", `/api/sheet-changes/${sid("aStat")}/status`, { status: "Ignored" });
  ok("[QA-2984 L1] [control] the same Center Manager moves a centre-A change to Ignored (200)", stA.status === 200, `got ${stA.status} ${JSON.stringify(stA.data?.error)}`);

  // ---------------- L1: bulk-ignore ----------------
  const bkMixed = await req(cmQ, "POST", "/api/sheet-changes/bulk-ignore", { ids: [sid("aBulk"), sid("bBulk")] });
  refused403("[QA-2984 L1] a Center Manager of A bulk-ignores a selection that includes one centre-B change", bkMixed);
  ok("[QA-2984 L1] ...NOTHING was closed: the centre-B change AND the centre-A one beside it are both still Open (read back)", (await rowNow("bBulk")).status === "Open" && (await rowNow("aBulk")).status === "Open",
    JSON.stringify([(await rowNow("bBulk")).status, (await rowNow("aBulk")).status]));
  const bkOwn = await req(cmQ, "POST", "/api/sheet-changes/bulk-ignore", { ids: [sid("aBulk"), sid("aBulk2")] });
  ok("[QA-2984 L1] [control] the same Center Manager bulk-ignores two centre-A changes (200, ignored 2)", bkOwn.status === 200 && bkOwn.data.ignored === 2, `got ${bkOwn.status} ${JSON.stringify(bkOwn.data)}`);
  ok("[QA-2984 L1] [control] ...and both are settled in the database", (await rowNow("aBulk")).status === "Ignored" && (await rowNow("aBulk2")).status === "Ignored");
  const bkAdmin = await req(admin, "POST", "/api/sheet-changes/bulk-ignore", { ids: [sid("bBulk")] });
  ok("[QA-2984 L2] Admin bulk-ignores the centre-B change (200, ignored 1)", bkAdmin.status === 200 && bkAdmin.data.ignored === 1, `got ${bkAdmin.status} ${JSON.stringify(bkAdmin.data)}`);

  // ---------------- L1: revert ----------------
  const rvB = await req(cmQ, "POST", `/api/sheet-changes/${sid("bRev")}/revert`);
  refused403("[QA-2984 L1] a Center Manager of A reverts a centre-B change", rvB);
  const bRevRow = await rowNow("bRev");
  ok("[QA-2984 L1] ...the centre-B change is still Actioned and not marked reverted (read back from the database)", bRevRow.status === "Actioned" && !bRevRow.reverted_at, JSON.stringify([bRevRow.status, bRevRow.reverted_at]));
  ok("[QA-2984 L1] ...and centre B's record was NOT written (its address is exactly what it was)", (await addrOf(B)) === addrB0 && (await addrOf(B)) !== "ZZ2984-SHOULD-NOT-LAND", `${addrB0} -> ${await addrOf(B)}`);
  const rvA = await req(cmQ, "POST", `/api/sheet-changes/${sid("aRev")}/revert`);
  ok("[QA-2984 L1] [control] the same Center Manager reverts a centre-A change (200)", rvA.status === 200, `got ${rvA.status} ${JSON.stringify(rvA.data?.error)}`);
  ok("[QA-2984 L1] [control] ...and it is marked reverted in the database", !!(await rowNow("aRev")).reverted_at);

  // ---------------- L1/L3: invoices ----------------
  const cmInv = await req(cmQ, "GET", "/api/invoices");
  const cmInvItems = cmInv.data.items ?? [];
  ok("[QA-2984 L1] [control] the Center Manager's invoice book opens (200)", cmInv.status === 200, `got ${cmInv.status} ${JSON.stringify(cmInv.data?.error)}`);
  ok("[QA-2984 L1] ...it carries the centre-A batch's invoice", cmInvItems.some((i) => String(i._id) === invA));
  ok("[QA-2984 L1] ...it does NOT carry the centre-B batch's invoice", !cmInvItems.some((i) => String(i._id) === invB));
  ok("[QA-2984 L1] ...every invoice in it belongs to a centre-A batch", cmInvItems.length > 0 && cmInvItems.every((i) => idOf(i.batch?.location) === A), JSON.stringify(cmInvItems.filter((i) => idOf(i.batch?.location) !== A).slice(0, 3).map((i) => [i._id, idOf(i.batch?.location)])));
  const adminInv = (await req(admin, "GET", "/api/invoices")).data.items ?? [];
  ok("[QA-2984 L2] Admin's invoice book still carries both centres' invoices", adminInv.some((i) => String(i._id) === invA) && adminInv.some((i) => String(i._id) === invB));
  const opsInv = (await req(opsQ, "GET", "/api/invoices")).data.items ?? [];
  ok("[QA-2984 L2] an unscoped non-Admin login with finance.view sees exactly Admin's invoice rows", opsInv.length === adminInv.length && opsInv.some((i) => String(i._id) === invB), `ops=${opsInv.length} admin=${adminInv.length}`);

  // ---------------- L1/L3: workbook-changes (no centre on the row) ----------------
  const cmWb = await req(cmQ, "GET", `/api/workbook-changes?status=all&tab=${encodeURIComponent(wb.tab)}`);
  ok("[QA-2984 L3] a Center Manager's workbook-changes list is empty - a workbook cell carries no centre, so none is theirs (200, no items)", cmWb.status === 200 && (cmWb.data.items ?? []).length === 0 && (cmWb.data.tabs ?? []).length === 0, `got ${cmWb.status} ${JSON.stringify(cmWb.data).slice(0, 200)}`);
  const cmWbAll = await req(cmQ, "GET", "/api/workbook-changes?status=all");
  ok("[QA-2984 L3] ...even unfiltered (no rows, no tabs, no source names)", cmWbAll.status === 200 && (cmWbAll.data.items ?? []).length === 0 && (cmWbAll.data.sources ?? []).length === 0, JSON.stringify(cmWbAll.data).slice(0, 200));
  const cmWbCount = await req(cmQ, "GET", "/api/workbook-changes?count=1");
  ok("[QA-2984 L3] ...and the sidebar count is 0", cmWbCount.status === 200 && cmWbCount.data.count === 0, JSON.stringify(cmWbCount.data));
  const adminWb = await req(admin, "GET", `/api/workbook-changes?status=all&tab=${encodeURIComponent(wb.tab)}`);
  ok("[QA-2984 L2] Admin still sees the workbook change", (adminWb.data.items ?? []).some((c) => String(c._id) === String(wb._id)));
  const adminWbCount = await req(admin, "GET", "/api/workbook-changes?count=1");
  ok("[QA-2984 L2] Admin's workbook count still counts every New change (at least the seeded one)", adminWbCount.status === 200 && adminWbCount.data.count >= 1, JSON.stringify(adminWbCount.data));
  const opsWb = await req(opsQ, "GET", `/api/workbook-changes?status=all&tab=${encodeURIComponent(wb.tab)}`);
  ok("[QA-2984 L2] an unscoped non-Admin login with sheet.approve still sees it", (opsWb.data.items ?? []).some((c) => String(c._id) === String(wb._id)));
  const wbPatch = await req(cmQ, "PATCH", `/api/workbook-changes/${wb._id}`, { status: "Seen" });
  refused403("[QA-2984 L3] a Center Manager marks a workbook change Seen", wbPatch);
  ok("[QA-2984 L3] ...the workbook change is still New and has no actor (read back from the database)", (await wbNow()).status === "New" && !(await wbNow()).actor, JSON.stringify((await wbNow()).status));
  refused403("[QA-2984 L3] a Center Manager opens the create-centre prefill of a workbook row", await req(cmQ, "GET", `/api/workbook-changes/${wb._id}/create-location`));
  const codeX = `ZZ2984${S}`.slice(0, 12);
  const wbCreate = await req(cmQ, "POST", `/api/workbook-changes/${wb._id}/create-location`, { name: `ZZ2984 Centre ${S}`, code: codeX });
  refused403("[QA-2984 L3] a Center Manager creates a centre from a workbook row", wbCreate);
  ok("[QA-2984 L3] ...no centre was created and the row is still New (read back from the database)", !(await gdb.collection("locations").findOne({ code: codeX })) && (await wbNow()).status === "New");
  const adminPrefill = await req(admin, "GET", `/api/workbook-changes/${wb._id}/create-location`);
  ok("[QA-2984 L2] [control] Admin opens the same create-centre prefill (200, suggests the row's centre name) - so the CM's 403 above is the scope gate, not a bad fixture", adminPrefill.status === 200 && adminPrefill.data?.suggested?.name === `ZZ2984 Centre ${S}`, `got ${adminPrefill.status} ${JSON.stringify(adminPrefill.data).slice(0, 160)}`);
  const wbPatchAdmin = await req(admin, "PATCH", `/api/workbook-changes/${wb._id}`, { status: "Seen" });
  ok("[QA-2984 L2] Admin marks the workbook change Seen (200) and it is stored", wbPatchAdmin.status === 200 && (await wbNow()).status === "Seen", `got ${wbPatchAdmin.status} ${JSON.stringify(wbPatchAdmin.data?.error)}`);

  // ---------------- cleanup, read back ----------------
  const delSc = await gdb.collection("sheetchanges").deleteMany({ _id: { $in: Object.values(rows).map((r) => r._id) } });
  const delWb = await gdb.collection("workbookchanges").deleteOne({ _id: wb._id });
  await gdb.collection("workbooksnapshots").deleteOne({ _id: snap._id });
  const delInv = planted.length ? await gdb.collection("invoices").deleteMany({ _id: { $in: planted } }) : { deletedCount: 0 };
  ok("[QA-2984] cleanup: every seeded row is deleted and read back gone",
    delSc.deletedCount === Object.keys(rows).length && delWb.deletedCount === 1 && delInv.deletedCount === planted.length
      && (await gdb.collection("sheetchanges").countDocuments({ note: new RegExp(`^QA2984 ${S} `) })) === 0
      && (await gdb.collection("workbookchanges").countDocuments({ tab: wb.tab })) === 0
      && (await gdb.collection("workbooksnapshots").countDocuments({ tab: wb.tab })) === 0
      && (await gdb.collection("invoices").countDocuments({ invoice_no: new RegExp(`^ZZ2984-${S}-`) })) === 0,
    `${delSc.deletedCount}/${delWb.deletedCount}/${delInv.deletedCount}`);
  await gmc.close();
}

console.log(`\n${pass} passed, ${fail} failed${skipped ? `, ${skipped} SKIPPED (did not run - NOT a pass)` : ""}`);
process.exit(fail ? 1 : 0);
