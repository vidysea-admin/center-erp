// QA-1828b / QA-1828c — what a cost entry records, when "pre-approved" means it, and what happens
// when the head you need is not in the list.
//
// WHY THESE PINS EXIST IN THIS SHAPE. Everything this unit ships stays green under `tsc`,
// `check-user-copy` and every structural pin in the wall even if the feature is completely wrong:
// a field that is never written, a pre-approval that waves everything through, a queue that posts
// straight to the ledger — none of those break a type or a string. This session has already shipped
// one report full of nulls that satisfied every structural assertion around it (QA-1948), and three
// pins of its own that could not fail (QA-1950). So every assertion below is behavioural, and each
// one is derived from the INPUTS rather than from the output it is checking.
//
// Its own file rather than e2e-roles.mjs: a concurrent session holds that file. One working tree,
// two sessions — see the QA-1942/QA-609 family.
import { requireLocalBase } from "./db-guard.mjs";
// QA-2449: the shared bare-digit leak detector, so this pin and every future live check hunt the
// same shape instead of each re-deriving a regex that a correct partial fix can blind.
import { bareFigures, withCostBill, attachCostBill } from "./e2e-lib.mjs";
import { MongoClient, ObjectId } from "mongodb";
import * as XLSX from "xlsx";
import { readFileSync } from "node:fs";

// This is deliberately a source-level runtime mutant, not a second Next build. The focused
// suite drives the compiled route, whereas this mode extracts the exact private helper below,
// replaces only its post-persist conditional fence, and executes both versions against the same
// in-memory collection. It therefore remains runnable when a disposable Next build cannot fetch
// Google Fonts or start a server. The expected mutant result is non-zero: a Pending Formula row
// survives after its simulated Batch confirmation rejects.
if (process.env.FORMULA_POST_PERSIST_MUTANT === "1") {
  const rulesSource = readFileSync(new URL("../src/lib/rules.ts", import.meta.url), "utf8");
  const helperStart = rulesSource.indexOf("async function persistFormulaReservation(");
  const helperEnd = rulesSource.indexOf("\nasync function cancelFormulaReservation(", helperStart);
  const helper = helperStart >= 0 && helperEnd > helperStart ? rulesSource.slice(helperStart, helperEnd) : "";
  const postPersistStart = helper.indexOf("  if (durableEntry.batch) {");
  const braceEnd = (text, opening) => {
    let depth = 0, quote = "", escaped = false;
    for (let i = opening; i < text.length; i++) {
      const char = text[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = "";
        continue;
      }
      if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
      if (char === "{") depth++;
      if (char === "}" && --depth === 0) return i;
    }
    return -1;
  };
  const postPersistEnd = postPersistStart < 0 ? -1 : braceEnd(helper, helper.indexOf("{", postPersistStart));
  const toExecutable = (candidate) => candidate
    .replace("entry: CostEntryDraft,", "entry,")
    .replace("options: { simulateAmbiguousAfterCreate?: boolean } = {},", "options = {},")
    .replace(") as CostEntryDraft;", ");");
  const execute = async (candidate) => {
    const rows = new Map();
    let confirmations = 0;
    function Entry() { this.validateSync = () => null; }
    Entry.collection = {
      insertOne: async (row) => { rows.set(String(row._id), row); },
      deleteOne: async (filter) => {
        const row = rows.get(String(filter._id));
        const matches = !!row && String(row.batch) === String(filter.batch)
          && row.reservation_kind === filter.reservation_kind;
        if (matches) rows.delete(String(filter._id));
        return { deletedCount: matches ? 1 : 0 };
      },
    };
    const Types = { ObjectId: class { constructor(value) { this.value = String(value); } toString() { return this.value; } } };
    const makePersist = new Function("CostEntry", "readBackCostEntry", "Types", "confirmBatchAcceptingFinanceWork",
      `${toExecutable(candidate)}\nreturn persistFormulaReservation;`);
    const persist = makePersist(Entry, async () => null, Types, async () => {
      confirmations++;
      throw new Error("simulated post-persist Batch deletion fence");
    });
    let thrown = null;
    try {
      await persist({ _id: "formula-post-persist-mutant", batch: "batch-being-deleted", reservation_kind: "Formula" });
    } catch (error) {
      thrown = error;
    }
    return { confirmations, thrown, stranded: rows.has("formula-post-persist-mutant") };
  };
  if (!helper || postPersistStart < 0 || postPersistEnd < 0
      || (helper.match(/await confirmBatchAcceptingFinanceWork\(durableEntry\.batch\);/g) ?? []).length !== 1) {
    console.error("FAIL formula post-persist mutant setup: the exact helper/fence could not be uniquely located");
    process.exit(2);
  }
  const normal = await execute(helper);
  const mutant = await execute(helper.slice(0, postPersistStart) + helper.slice(postPersistEnd + 1));
  const normalProtected = normal.confirmations === 1 && !!normal.thrown && !normal.stranded;
  const mutantFailsGuarantee = mutant.confirmations === 0 && !mutant.thrown && mutant.stranded;
  console.log(`formula post-persist normal: confirmation=${normal.confirmations} thrown=${!!normal.thrown} stranded=${normal.stranded}`);
  console.error(`formula post-persist mutant: confirmation=${mutant.confirmations} thrown=${!!mutant.thrown} stranded=${mutant.stranded}`);
  if (!normalProtected || !mutantFailsGuarantee) {
    console.error("FAIL formula post-persist mutant: harness did not distinguish the real confirmation from its removal");
    process.exit(2);
  }
  console.error("FAIL formula post-persist mutant: removed final conditional confirmation leaves a Formula reservation stranded");
  process.exit(1);
}
// QA-1966: never write through a BASE_URL nobody checked. This suite creates cost heads, posts
// money and decides approvals; run against a non-local address it would do all three on production.
const BASE = requireLocalBase("e2e-cost-entry", process.env.BASE_URL || "http://localhost:3000/erp");
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { if (c) { pass++; console.log("PASS  " + n); } else { fail++; console.log("FAIL  " + n + "   " + x); } };

async function login(email, password) {
  const csrfRes = await fetch(BASE + "/api/auth/csrf");
  const { csrfToken } = await csrfRes.json();
  const csrfCookie = csrfRes.headers.get("set-cookie").split(";")[0];
  const res = await fetch(BASE + "/api/auth/callback/credentials", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: csrfCookie },
    body: new URLSearchParams({ csrfToken, email, password }), redirect: "manual",
  });
  const session = (res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie")]).flat().filter(Boolean)
    .map((c) => c.split(";")[0]).find((c) => c.includes("session-token"));
  return session ? [csrfCookie, session].join("; ") : null;
}
async function req(cookie, method, p, body) {
  body = await withCostBill(cookie, method, p, body, BASE); // #11: a cost needs a bill
  const res = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function reqBuffer(cookie, p) {
  const res = await fetch(BASE + p, { headers: { cookie } });
  return { status: res.status, data: Buffer.from(await res.arrayBuffer()) };
}

const rawClient = new MongoClient(process.env.MONGODB_URL || "mongodb://127.0.0.1:27017", { serverSelectionTimeoutMS: 8000 });
await rawClient.connect();
const rawDb = rawClient.db((process.env.MONGODB_DB || "center_erp_ci").trim());
const rawCosts = rawDb.collection("costentries");
const rawCategories = rawDb.collection("costcategories");
const rawApprovals = rawDb.collection("approvalrequests");
const rawAudits = rawDb.collection("auditlogs");
// pending-head-cap-bind: signing off a Pending head carries the limit the approver saw (the whole limit: amount, unit, min_billable, basis).
const seenCap = async (hr) => { const h = await rawDb.collection("costcategories").findOne({ _id: new ObjectId(String(hr.entity_id)) }); return h?.pre_approved === true ? { amount: typeof h.pre_approved_amount === "number" ? h.pre_approved_amount : null, unit: h.pre_approved_unit || "Fixed amount", min_billable: typeof h.pre_approved_min_billable === "number" ? h.pre_approved_min_billable : 0, basis: typeof h.pre_approved_basis === "string" && h.pre_approved_basis.trim() ? h.pre_approved_basis : null } : { amount: null, unit: "Fixed amount", min_billable: 0, basis: null }; };

const rawUsers = rawDb.collection("users");
const rawBatches = rawDb.collection("batches");

const batchDeletionFields = [
  "deletion_state", "deletion_started_at", "deletion_actor", "deletion_reason",
  "deletion_recorded_work", "deletion_requires_finance", "deletion_audit_event_id",
];

const PW = "CiOnly@123";

// -305 (QA-2484) made a REASON mandatory on DELETE /api/costs/[id], and it is checked before every
// load, barrier and claim in that route. This suite has twelve delete call sites and -305 updated
// NONE of them - caught on the _w310 wall when the sibling suite e2e-eval-locations-admin went red
// with three stale-caller failures. The same change would have gone red here.
//
// THE HALF THAT IS NOT ABOUT GOING RED. Several of these sites deliberately provoke a refusal for
// some OTHER cause - a failed audit window, a duplicate delete, a concurrency barrier. Without a
// reason those sites still "pass", because they still get a 4xx: just a 400 from the reason gate
// instead of the refusal they were written to prove. That is QA-2457's exact shape - a guard
// refusing EARLIER than the thing under test, leaving an assertion that can no longer fail
// honestly - and unlike a red it announces nothing. So every site carries a reason, including the
// ones that expect to be refused, so each arm reaches the mechanism it names.
const DEL_REASON = "e2e-cost-entry: removing a fixture cost entry (-305 requires a reason)";

const admin = await login("admin@vidysea.com", (process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
const ops = await login("ops@vidysea.com", PW);
const spoc = await login("spoc.jpr03@vidysea.com", PW);
const trainerUser = await login("trainer.jpr03@vidysea.com", PW);
const enroll = await login("enroll@vidysea.com", PW);
const viewer = await login("viewer.jpr03@vidysea.com", PW);
ok("[precondition] cost-entry personas can sign in", !!admin && !!ops && !!spoc && !!trainerUser && !!enroll && !!viewer,
  `admin=${!!admin} ops=${!!ops} spoc=${!!spoc} trainer=${!!trainerUser} enroll=${!!enroll} viewer=${!!viewer}`);

const stamp = Date.now().toString(36);
const proposedHeadForMine = `ZZ Proposed ${stamp}`;
// QA-1977: filled by the API block, read by the browser block - a head left Pending and one with no flag at all.
const qa1977Ui = { pendingId: "", pendingName: `ZZ Pending Ui ${stamp}`, legacyId: "" };
// QA-1977 5B: a head request raised by Operations and left Pending, for the /finance browser arm.
const qa5bUi = { finEmail: "", headId: "", headName: "", reqId: "", ownReqId: "", ownName: "" };
const anyLoc = ((await req(admin, "GET", "/api/locations?limit=5")).data?.items ?? [])[0]?._id;
// Umesh, 2026-10-07 ("Pending head pe auto-approve band"): a pre-approved cap works only on a head
// that has been signed off (Approved, or no flag at all). Since 22:00 every new head starts Pending,
// so a fixture that tests the CAP - not head sign-off - creates its head and then has a second
// finance.approve holder sign it off through the real approvals door, exactly as production would.
// The Pending/Rejected arms that pin the rule itself are in the "owner 2026-10-07" block below.
let capSigner = null;
async function signOffHead(headId) {
  if (!capSigner) {
    const email = `zz.capsigner.${stamp}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", { name: `Cap signer ${stamp}`, email, password: PW, role: "Operations", can_edit: true, location_scope: [] });
    const id = made.data?.item?._id;
    if (id) await req(admin, "PATCH", `/api/users/${id}`, { extra_permissions: ["finance.view", "finance.approve"] });
    capSigner = await login(email, PW);
  }
  const hr = await rawApprovals.findOne({ action: "costcategory.create", entity_id: new ObjectId(String(headId)), status: "Pending" });
  if (!hr) return 0;
  return (await req(capSigner, "POST", `/api/approvals/${hr._id}`, { decision: "Approved", note: "fixture: sign off a capped head", seen_cap: await seenCap(hr) })).status;
}
async function mkSignedHead(body) {
  const r = await req(admin, "POST", "/api/master-lists/cost-categories", body);
  const id = r.data?.item?._id;
  if (id) r.signedOff = await signOffHead(id);
  // Without this a failed sign-off would leave the head Pending, and every pin below that expects a
  // PARK (threshold, basis-only) would pass for the wrong reason (senior review, 2026-10-07).
  ok(`[precondition] capped fixture head "${body.name}" was created and signed off by a second finance holder`,
    (r.status === 201 || r.status === 200) && r.signedOff === 200, `create=${r.status} signoff=${r.signedOff}`);
  return r;
}
ok("[precondition] a location exists to hang entries on", !!anyLoc, "none");

// Rule 37 needs one of location/batch/trainer; a location is the simplest.
const baseEntry = (extra = {}) => ({ entry_date: "2026-09-07", location: anyLoc, amount: 500, note: "pin: what this was for", ...extra });

// QA-1977 (Umesh, 2026-10-06): POST /api/costs no longer parks a WHOLE entry behind a new head. It
// creates the head at once, marked not approved, and the cost goes through cost.post like any other.
// Requests of the OLD shape (the entire entry parked under action costcategory.create) can still be
// Pending on production from before that release, so their replay is kept - and these pins keep it
// honest by parking an old-shape request directly, the way the c13 replay race below already does,
// rather than through a door that no longer produces one.
const opsUserRow = await rawUsers.findOne({ email: "ops@vidysea.com" });
async function parkLegacyHeadRequest(body) {
  const _id = new ObjectId();
  const name = String(body.new_subhead ?? "").trim();
  await rawApprovals.insertOne({
    _id, action: "costcategory.create", entity: "CostCategory",
    summary: `New cost head "${name}" for a ₹${body.amount} entry by Operations Lead — ${body.note ?? ""}`,
    payload: { ...body, new_subhead: name },
    ...(body.location ? { location: new ObjectId(String(body.location)) } : {}),
    initiator: opsUserRow?._id, approver_role: "Admin", approver_users: [], status: "Pending",
    createdAt: new Date(), updatedAt: new Date(),
  });
  return { status: 202, data: { queued: true, item: { _id: String(_id) } } };
}

// -------------------------------- every operational role may submit, but only inside its scope
{
  // Pin the rule OFF here so a successful scoped submission has one unambiguous outcome (201).
  // Later blocks turn it on and verify the parking path separately.
  const ruleOff = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
  ok("cost scope [precondition]: cost.post approval is OFF for direct-write assertions", ruleOff.status === 200, `got ${ruleOff.status}`);

  const allLocs = (await req(admin, "GET", "/api/locations?limit=2000")).data?.items ?? [];
  const ownLoc = allLocs.find((l) => l.code === "JPR03");
  const foreignLoc = allLocs.find((l) => l.code === "KOT02");
  const ownBatch = ((await req(spoc, "GET", "/api/batches?limit=2000")).data?.items ?? [])[0];
  const foreignBatch = ((await req(admin, "GET", `/api/batches?location=${foreignLoc?._id}&limit=2000`)).data?.items ?? [])
    .find((b) => String(b.location?._id ?? b.location) === String(foreignLoc?._id));
  const ownTrainer = ((await req(spoc, "GET", "/api/trainers?limit=2000")).data?.items ?? [])[0];
  const foreignTrainer = ((await req(admin, "GET", `/api/trainers?home_location=${foreignLoc?._id}&limit=2000`)).data?.items ?? [])[0];
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])[0];
  ok("cost scope [precondition]: own and foreign fixtures exist for all three dimensions",
    !!ownLoc && !!foreignLoc && !!ownBatch && !!foreignBatch && !!ownTrainer && !!foreignTrainer && !!cat,
    JSON.stringify({ ownLoc: ownLoc?.code, foreignLoc: foreignLoc?.code, ownBatch: ownBatch?.code, foreignBatch: foreignBatch?.code, ownTrainer: ownTrainer?.name, foreignTrainer: foreignTrainer?.name, cat: cat?.name }));

  const scopeStamp = `scope-${stamp}`;
  const post = (cookie, extra, note) => req(cookie, "POST", "/api/costs", {
    entry_date: "2026-09-07", category: cat?._id, amount: 111, note: `${scopeStamp}-${note}`, ...extra,
  });

  if (ownLoc && foreignLoc && ownBatch && foreignBatch && ownTrainer && foreignTrainer && cat) {
    const badLocation = await post(spoc, { location: foreignLoc._id }, "bad-location");
    const badBatch = await post(spoc, { batch: foreignBatch._id }, "bad-batch");
    const badTrainer = await post(spoc, { trainer: foreignTrainer._id }, "bad-trainer");
    ok("cost scope: a Location user cannot POST a foreign location", badLocation.status === 403, `got ${badLocation.status}`);
    ok("cost scope: a Location user cannot POST a foreign batch", badBatch.status === 403, `got ${badBatch.status}`);
    ok("cost scope: a Location user cannot POST a foreign trainer", badTrainer.status === 403, `got ${badTrainer.status}`);

    // A missing scope guard and a working one both return a response; prove the refusals happened
    // before any durable side effect, including the approval queue.
    const ledgerAfterRefusals = (await req(admin, "GET", "/api/costs")).data?.items ?? [];
    const mineAfterRefusals = (await req(spoc, "GET", "/api/approvals?mine=1")).data?.items ?? [];
    ok("cost scope: refused foreign dimensions create no ledger row and no parked request",
      !ledgerAfterRefusals.some((c) => String(c.note ?? "").startsWith(scopeStamp))
        && !mineAfterRefusals.some((a) => String(a.summary ?? "").includes(scopeStamp)),
      JSON.stringify({ ledger: ledgerAfterRefusals.filter((c) => String(c.note ?? "").startsWith(scopeStamp)).length, approvals: mineAfterRefusals.filter((a) => String(a.summary ?? "").includes(scopeStamp)).length }));

    const goodLocation = await post(spoc, { location: ownLoc._id }, "good-location");
    const goodBatch = await post(spoc, { batch: ownBatch._id }, "good-batch");
    const goodTrainer = await post(spoc, { trainer: ownTrainer._id }, "good-trainer");
    ok("cost scope: the same Location user can POST its own location", goodLocation.status === 201, `got ${goodLocation.status}`);
    ok("cost scope: the same Location user can POST its own batch", goodBatch.status === 201, `got ${goodBatch.status}`);
    ok("cost scope: the same Location user can POST an own-centre trainer", goodTrainer.status === 201, `got ${goodTrainer.status}`);

    const trainerOwnBatch = await post(trainerUser, { batch: ownBatch._id }, "trainer-own-batch");
    const enrollmentAnyLocation = await post(enroll, { location: foreignLoc._id }, "enrollment-location");
    ok("cost submission: Trainer can POST a cost against a batch in their scope", trainerOwnBatch.status === 201, `got ${trainerOwnBatch.status}`);
    ok("cost submission: central Enrollment can POST a location cost (empty scope means all locations)", enrollmentAnyLocation.status === 201, `got ${enrollmentAnyLocation.status}`);
    ok("cost submission: a view-only Location login still cannot POST", (await post(viewer, { location: ownLoc._id }, "viewer-refused")).status === 403);

    ok("finance boundary: cost submitters still cannot read the cost ledger",
      (await Promise.all([spoc, trainerUser, enroll].map((cookie) => req(cookie, "GET", "/api/costs")))).every((r) => r.status === 403));
  }
}

// ---------------------------------------------------------------- item 5: the fields
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  ok("[precondition] a normal cost head exists", !!cat, "none");

  // The description is the CEO's *"डिस्क्रिप्शन हो"* and it is REQUIRED on the server, not merely
  // on a disabled button. A client-side rule is a courtesy; this is the rule.
  const noDesc = await req(admin, "POST", "/api/costs", { ...baseEntry({ category: cat?._id }), note: "" });
  ok("QA-1828b: a cost entry with no description is refused by the SERVER, not just a greyed button",
    noDesc.status === 400, `got ${noDesc.status}`);

  const made = await req(admin, "POST", "/api/costs", baseEntry({
    category: cat?._id, vendor_payee: `Vendor ${stamp}`, voucher_no: `V-${stamp}`, payment_mode: "UPI",
  }));
  ok("QA-1828b: an entry carrying vendor / voucher / payment mode is accepted", made.status === 201, `got ${made.status}`);
  const madeId = made.data?.item?._id;

  // Written, not merely accepted. A route that takes a field and drops it returns 201 all the same.
  const back = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).find((c) => String(c._id) === String(madeId));
  ok("QA-1828b: ...and they are STORED, read back from the ledger",
    !!back && back.vendor_payee === `Vendor ${stamp}` && back.voucher_no === `V-${stamp}` && back.payment_mode === "UPI",
    JSON.stringify(back ? { v: back.vendor_payee, n: back.voucher_no, m: back.payment_mode } : null));

  // ...and they reach the REPORT, which is the only place anybody actually reads them. The screen
  // apologised for their absence on every load for a week; a field that exists but never reaches
  // the register would leave that apology true while looking fixed.
  const reg = ((await req(admin, "GET", "/api/reports/costs")).data?.register ?? []).find((r) => String(r.id) === String(madeId));
  ok("QA-1828b: ...and they reach the finance register, which is where they are actually read",
    !!reg && reg.vendor_payee === `Vendor ${stamp}` && reg.payment_mode === "UPI",
    JSON.stringify(reg ? { v: reg.vendor_payee, m: reg.payment_mode } : null));

  const badMode = await req(admin, "POST", "/api/costs", baseEntry({ category: cat?._id, payment_mode: "by hand" }));
  ok("QA-1828b: payment mode is a vocabulary, not free text - an unlisted value is refused",
    badMode.status >= 400, `got ${badMode.status}`);


  // Ordinary ledger corrections are still supported. The cap guard below is intentionally scoped
  // only to rows whose pre-approval commitment was applied at post time.
  if (madeId) {
    const corrected = await req(admin, "PATCH", `/api/costs/${madeId}`, { amount: 501, note: "ordinary correction remains editable" });
    ok("cost correction: a normal (not pre-approved) row remains mutable",
      corrected.status === 200 && corrected.data?.item?.amount === 501,
      `got ${corrected.status} ${JSON.stringify(corrected.data?.error ?? "")}`);
    const removed = await req(admin, "DELETE", `/api/costs/${madeId}`, { reason: DEL_REASON });
    const afterDelete = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
      .find((c) => String(c._id) === String(madeId));
    ok("cost correction: a normal (not pre-approved) row remains deletable",
      removed.status === 200 && !afterDelete, `delete=${removed.status} remains=${!!afterDelete}`);
  }
}

// A CostEntry is the money fact; a temporary audit transport failure after that fact must not turn
// a successful POST into a retriable 500. POST's success drain can already recover either requested
// failure window, so final row counts prove recovery, not that the injection hook executed.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  for (const window of ["before", "after"]) {
    const note = `audit-${window}-${stamp}`;
    const made = await req(admin, "POST", "/api/costs", baseEntry({
      category: cat?._id, amount: window === "before" ? 611 : 612, note,
      ...(window === "before" ? { _test_fail_audit_before_insert: true } : { _test_fail_audit_after_insert: true }),
    }));
    const costId = made.data?.item?._id;
    const raw = costId ? await rawCosts.findOne({ _id: new ObjectId(String(costId)) }) : null;
    const eventId = raw?._audit_events?.[0]?.event_id;
    const embeddedEvent = raw?._audit_events?.[0];
    const beforeCount = eventId ? await rawAudits.countDocuments({ _id: new ObjectId(String(eventId)) }) : -1;
    const postAudit = eventId ? await rawAudits.findOne({ _id: new ObjectId(String(eventId)) }) : null;
    ok(`durable audit ${window} [precondition]: business write returns 201 with one persisted audit marker`,
      made.status === 201 && !!raw && !!eventId,
      JSON.stringify({ status: made.status, cost: !!raw, eventId }));
    ok(`durable audit ${window}: successful POST recovery does not create a duplicate liability`,
      await rawCosts.countDocuments({ note }) === 1,
      `rows=${await rawCosts.countDocuments({ note })}`);
    ok(`durable audit ${window}: successful POST recovery delivers the exact immutable creation event and acknowledges it`,
      made.status === 201 && beforeCount === 1 && raw?._audit_events?.length === 1
        && embeddedEvent?.entity === "CostEntry" && String(embeddedEvent?.entity_id) === String(costId)
        && embeddedEvent?.new_value === "created" && embeddedEvent?.actor_type === "USER"
        && postAudit?.created_at instanceof Date
        && JSON.stringify(Object.keys(postAudit ?? {}).sort()) === JSON.stringify(["_id", "actor", "actor_type", "created_at", "entity", "entity_id", "field", "new_value", "old_value"])
        && ["entity", "entity_id", "field", "old_value", "new_value", "actor", "actor_type"]
          .every((field) => JSON.stringify(postAudit?.[field]) === JSON.stringify(embeddedEvent?.[field] ?? null))
        && (raw?._audit_delivered_event_ids ?? []).includes(String(eventId)),
      JSON.stringify({ status: made.status, auditRows: beforeCount, delivered: raw?._audit_delivered_event_ids }));

    const concurrentReads = await Promise.all(Array.from({ length: 8 }, () => req(admin, "GET", "/api/costs")));
    const recovered = eventId ? await rawAudits.countDocuments({ _id: new ObjectId(String(eventId)) }) : -1;
    const recoveredRow = eventId ? await rawAudits.findOne({ _id: new ObjectId(String(eventId)) }) : null;
    const ownerAfter = costId ? await rawCosts.findOne({ _id: new ObjectId(String(costId)) }) : null;
    await req(admin, "GET", "/api/costs");
    const afterSecondRead = eventId ? await rawAudits.countDocuments({ _id: new ObjectId(String(eventId)) }) : -1;
    ok(`durable audit ${window}: a subsequent ordinary ledger read delivers and acknowledges the pending event`,
      concurrentReads.every((r) => r.status === 200) && recovered === 1
        && (ownerAfter?._audit_delivered_event_ids ?? []).includes(String(eventId)),
      JSON.stringify({ reads: concurrentReads.map((r) => r.status), recovered, delivered: ownerAfter?._audit_delivered_event_ids }));
    ok(`durable audit ${window}: repeated recovery remains exactly one AuditLog row`,
      afterSecondRead === 1 && await rawCosts.countDocuments({ note }) === 1,
      `audit rows after second read=${afterSecondRead}`);
    const auditKeys = recoveredRow ? Object.keys(recoveredRow).sort() : [];
    ok(`durable audit ${window}: raw AuditLog uses the canonical contract exactly`,
      recoveredRow?.actor_type === "USER" && recoveredRow?.created_at instanceof Date
        && recoveredRow?.createdAt === undefined && recoveredRow?.updatedAt === undefined
        && JSON.stringify(auditKeys) === JSON.stringify(["_id", "actor", "actor_type", "created_at", "entity", "entity_id", "field", "new_value", "old_value"]),
      JSON.stringify({ actor_type: recoveredRow?.actor_type, keys: auditKeys }));
  }
}

// Deleting the business owner before its creation event is confirmed would erase recovery. A
// foreign deterministic AuditLog occupant must preserve the now-hidden tombstone. Once the
// occupant clears, an ordinary read must deliver both immutable owner events exactly once and
// garbage-collect the tombstone without ever returning a live row beside a final deleted audit.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const note = `audit-delete-${stamp}`;
  const made = await req(admin, "POST", "/api/costs", baseEntry({
    category: cat?._id, amount: 613, note, _test_fail_audit_before_insert: true,
  }));
  const costId = made.data?.item?._id;
  const owner = costId ? await rawCosts.findOne({ _id: new ObjectId(String(costId)) }) : null;
  const eventId = owner?._audit_events?.[0]?.event_id;
  if (costId && eventId) {
    const eventObjectId = new ObjectId(String(eventId));
    const embeddedEvent = owner._audit_events[0];
    const creationAudit = await rawAudits.findOne({ _id: eventObjectId });
    const fixtureReady = made.status === 201 && owner.note === note && owner._audit_events.length === 1
      && embeddedEvent.entity === "CostEntry" && String(embeddedEvent.entity_id) === String(costId)
      && embeddedEvent.new_value === "created" && embeddedEvent.actor_type === "USER"
      && creationAudit?.created_at instanceof Date
      && JSON.stringify(Object.keys(creationAudit ?? {}).sort()) === JSON.stringify(["_id", "actor", "actor_type", "created_at", "entity", "entity_id", "field", "new_value", "old_value"])
      && ["entity", "entity_id", "field", "old_value", "new_value", "actor", "actor_type"]
        .every((field) => JSON.stringify(creationAudit?.[field]) === JSON.stringify(embeddedEvent[field] ?? null))
      && (owner._audit_delivered_event_ids ?? []).includes(String(eventId))
      && await rawCosts.countDocuments({ note }) === 1;
    ok("audit-owner delete [precondition]: exact synthetic creation audit matches its immutable owner event", fixtureReady);
    if (!fixtureReady) throw new Error("audit-owner delete fixture reset refused: immutable creation identity did not match");
    const resetAudit = await rawAudits.deleteOne({ ...creationAudit });
    ok("audit-owner delete [precondition]: fixture reset removes exactly its canonical synthetic creation audit", resetAudit.deletedCount === 1);
    if (resetAudit.deletedCount !== 1) throw new Error("audit-owner delete fixture reset refused: exact creation audit was not removed");
    const resetMarker = await rawCosts.updateOne(
      { _id: new ObjectId(String(costId)), note, _audit_events: { $elemMatch: embeddedEvent }, _audit_delivered_event_ids: String(eventId) },
      { $pull: { _audit_delivered_event_ids: String(eventId) } },
    );
    ok("audit-owner delete [precondition]: fixture reset removes exactly its synthetic creation acknowledgement", resetMarker.modifiedCount === 1);
    if (resetMarker.modifiedCount !== 1) throw new Error("audit-owner delete fixture reset refused: exact owner acknowledgement was not removed");
    const foreign = {
      _id: eventObjectId,
      entity: "ForeignAuditOccupant", entity_id: new ObjectId(), field: null,
      old_value: null, new_value: null, actor: new ObjectId(), actor_type: "USER",
      created_at: new Date(),
    };
    await rawAudits.insertOne(foreign);
    const refused = await req(admin, "DELETE", `/api/costs/${costId}`, { reason: DEL_REASON });
    const preserved = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    const deletionEvent = (preserved?._audit_events ?? []).find((event) => event?.field === "deleted");
    const occupant = await rawAudits.findOne({ _id: eventObjectId });
    const hidden = (await req(admin, "GET", "/api/costs")).data?.items ?? [];
    ok("audit-owner delete: a foreign deterministic occupant preserves a hidden tombstone with both owner events",
      refused.status === 409 && preserved?.deletion_state === "Pending" && !!deletionEvent
        && occupant?.entity === foreign.entity && !hidden.some((c) => String(c._id) === String(costId))
        && !(preserved?._audit_delivered_event_ids ?? []).includes(String(eventId)),
      JSON.stringify({ status: refused.status, state: preserved?.deletion_state, deletionEvent: deletionEvent?.event_id, occupant: occupant?.entity, visible: hidden.some((c) => String(c._id) === String(costId)), delivered: preserved?._audit_delivered_event_ids }));

    const removedForeign = await rawAudits.deleteOne({ ...foreign });
    ok("audit-owner delete [precondition]: recovery removes exactly the full synthetic foreign occupant", removedForeign.deletedCount === 1);
    if (removedForeign.deletedCount !== 1) throw new Error("audit-owner delete recovery refused: full synthetic foreign identity did not match");
    const drain = await req(admin, "GET", "/api/costs");
    const deliveredCreation = await rawAudits.findOne({ _id: eventObjectId });
    const deliveredDeletion = deletionEvent?.event_id
      ? await rawAudits.findOne({ _id: new ObjectId(String(deletionEvent.event_id)) }) : null;
    const ownerAfterDrain = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    const visibleAfterDrain = (drain.data?.items ?? []).some((c) => String(c._id) === String(costId));
    ok("audit-owner delete: a later ordinary read delivers creation plus deletion exactly once and collects the tombstone",
      drain.status === 200 && deliveredCreation?.entity === "CostEntry" && deliveredDeletion?.field === "deleted"
        && await rawAudits.countDocuments({ _id: eventObjectId }) === 1
        && await rawAudits.countDocuments({ _id: new ObjectId(String(deletionEvent.event_id)) }) === 1
        && !ownerAfterDrain && !visibleAfterDrain,
      JSON.stringify({ drain: drain.status, creation: deliveredCreation?.entity, deletion: deliveredDeletion?.field, owner: !!ownerAfterDrain, visible: visibleAfterDrain }));
  } else {
    ok("audit-owner delete [precondition]: pending creation owner exists", false, JSON.stringify({ status: made.status, costId, eventId }));
  }
}

// One poison page must not monopolise every future drain. The valid owner is deliberately the
// 101st id, after one full page of missing/empty ids: the exact silent-success branch that used
// to consume all 100 delivery-budget slots without settling any owner.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const actor = await rawUsers.findOne({ email: "admin@vidysea.com" });
  const poisonIds = Array.from({ length: 100 }, () => new ObjectId());
  const validOwnerId = new ObjectId();
  const validEventId = new ObjectId();
  const ownerBase = (id, event) => ({
    _id: id, entry_date: new Date("2026-09-07"), location: new ObjectId(String(anyLoc)),
    category: new ObjectId(String(cat?._id)), amount: 1, note: `drain-page-${stamp}`,
    reservation_state: "Applied", entered_by: actor?._id,
    _audit_events: [event], createdAt: new Date(), updatedAt: new Date(),
  });
  if (cat?._id && actor?._id) {
    await rawCosts.insertMany(poisonIds.map((id, i) => ownerBase(id, i % 2 === 0 ? {} : { event_id: "" })));
    await rawCosts.insertOne(ownerBase(validOwnerId, {
      event_id: validEventId.toHexString(), entity: "CostEntry", entity_id: validOwnerId, field: null,
      old_value: null, new_value: "valid after poison page", actor: actor._id, actor_type: "USER",
    }));
    const drained = await req(admin, "GET", "/api/costs");
    const validAudit = await rawAudits.findOne({ _id: validEventId });
    const validOwner = await rawCosts.findOne({ _id: validOwnerId });
    ok("audit drain pagination: 100 missing/empty-id owners cannot consume the budget or starve the later valid owner",
      drained.status === 200 && validAudit?.new_value === "valid after poison page"
        && (validOwner?._audit_delivered_event_ids ?? []).includes(validEventId.toHexString()),
      JSON.stringify({ status: drained.status, validAudit: validAudit?.new_value, delivered: validOwner?._audit_delivered_event_ids }));
    await rawCosts.deleteMany({ _id: { $in: [...poisonIds, validOwnerId] } });
    await rawAudits.deleteOne({ _id: validEventId });
  } else {
    ok("audit drain pagination [precondition]: category and actor exist", false, JSON.stringify({ category: cat?._id, actor: actor?._id }));
  }
}

// A request may contain more poison than one hard attempt budget. The first read must stop at the
// bound instead of synchronously walking the whole collection, but it must still drain approvals
// independently. The rotating cursor lets the next read reach the valid cost instead of rescanning.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const actor = await rawUsers.findOne({ email: "admin@vidysea.com" });
  const poisonIds = Array.from({ length: 250 }, () => new ObjectId());
  const validOwnerId = new ObjectId();
  const validEventId = new ObjectId();
  const approvalId = new ObjectId();
  const approvalEventId = new ObjectId();
  const ownerBase = (id, event) => ({
    _id: id, entry_date: new Date("2026-09-07"), location: new ObjectId(String(anyLoc)),
    category: new ObjectId(String(cat?._id)), amount: 1, note: `bounded-drain-${stamp}`,
    reservation_state: "Applied", entered_by: actor?._id,
    _audit_events: [event], createdAt: new Date(), updatedAt: new Date(),
  });
  if (cat?._id && actor?._id) {
    await rawCosts.insertMany(poisonIds.map((id, i) => ownerBase(id, i % 2 === 0 ? {} : { event_id: "" })));
    await rawCosts.insertOne(ownerBase(validOwnerId, {
      event_id: validEventId.toHexString(), entity: "CostEntry", entity_id: validOwnerId, field: null,
      old_value: null, new_value: "valid beyond hard poison bound", actor: actor._id, actor_type: "USER",
    }));
    await rawApprovals.insertOne({
      _id: approvalId, action: "cost.post", summary: `approval drain independent ${stamp}`,
      payload: {}, initiator: actor._id, approver_role: "Admin", status: "Approved",
      _audit_events: [{
        event_id: approvalEventId.toHexString(), entity: "ApprovalRequest", entity_id: approvalId,
        field: "status", old_value: "Applying", new_value: "Approved", actor: actor._id, actor_type: "USER",
      }], createdAt: new Date(), updatedAt: new Date(),
    });
    const first = await req(admin, "GET", "/api/costs");
    const validAfterFirst = await rawAudits.countDocuments({ _id: validEventId });
    const approvalAfterFirst = await rawAudits.countDocuments({ _id: approvalEventId });
    ok("bounded audit drain: a read stops before a valid owner beyond 200 poison attempts",
      first.status === 200 && validAfterFirst === 0,
      JSON.stringify({ status: first.status, validAfterFirst }));
    ok("bounded audit drain: poisoned costs do not starve the independently bounded approval owner",
      approvalAfterFirst === 1,
      `approval audit rows after first read=${approvalAfterFirst}`);

    const second = await req(admin, "GET", "/api/costs");
    const validOwner = await rawCosts.findOne({ _id: validOwnerId });
    ok("bounded audit drain: the next read resumes after poison and delivers the later valid cost exactly once",
      second.status === 200 && await rawAudits.countDocuments({ _id: validEventId }) === 1
        && (validOwner?._audit_delivered_event_ids ?? []).includes(validEventId.toHexString()),
      JSON.stringify({ status: second.status, delivered: validOwner?._audit_delivered_event_ids }));
    await rawCosts.deleteMany({ _id: { $in: [...poisonIds, validOwnerId] } });
    await rawAudits.deleteMany({ _id: { $in: [validEventId, approvalEventId] } });
    await rawApprovals.deleteOne({ _id: approvalId });
  } else {
    ok("bounded audit drain [precondition]: category and actor exist", false, JSON.stringify({ category: cat?._id, actor: actor?._id }));
  }
}

// The logical deletion claim and immutable event are atomic. Both delivery failure windows must
// hide and freeze the row, retain the owner until acknowledgement, then recover exactly once and
// garbage-collect without requiring a second DELETE.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  for (const window of ["before", "after"]) {
    const original = { amount: window === "before" ? 614 : 615, note: `delete-audit-${window}-${stamp}` };
    const made = await req(admin, "POST", "/api/costs", baseEntry({ category: cat?._id, ...original }));
    const costId = made.data?.item?._id;
    if (!costId) {
      ok(`deletion audit ${window} [precondition]: an ordinary cost exists`, false, `status=${made.status}`);
      continue;
    }
    const refused = await req(admin, "DELETE", `/api/costs/${costId}?_test_fail_audit=${window}`, { reason: DEL_REASON });
    const ownerAfterRefusal = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    const deletionEvent = (ownerAfterRefusal?._audit_events ?? []).find((event) => event?.field === "deleted");
    const deletionEventId = deletionEvent?.event_id ? new ObjectId(String(deletionEvent.event_id)) : null;
    const auditBeforeRecovery = deletionEventId ? await rawAudits.countDocuments({ _id: deletionEventId }) : -1;
    ok(`deletion audit ${window}: failure preserves a hidden tombstone and immutable deletion snapshot`,
      refused.status === 409 && ownerAfterRefusal?.deletion_state === "Pending" && !!deletionEventId
        && deletionEvent?.old_value?.amount === original.amount && deletionEvent?.old_value?.note === original.note
        && auditBeforeRecovery === (window === "after" ? 1 : 0),
      JSON.stringify({ status: refused.status, state: ownerAfterRefusal?.deletion_state, event: deletionEvent, auditBeforeRecovery }));

    const patched = await req(admin, "PATCH", `/api/costs/${costId}`, {
      amount: original.amount + 1000, note: `must-not-change-${window}-${stamp}`,
    });
    const ownerAfterPatch = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    ok(`deletion audit ${window}: PATCH after the logical delete claim is refused and cannot mutate the snapshot`,
      patched.status === 409 && ownerAfterPatch?.amount === original.amount && ownerAfterPatch?.note === original.note
        && (ownerAfterPatch?._audit_events ?? []).filter((event) => event?.field === "deleted").length === 1,
      JSON.stringify({ status: patched.status, amount: ownerAfterPatch?.amount, note: ownerAfterPatch?.note }));

    const drain = await req(admin, "GET", "/api/costs");
    const deletionAudit = deletionEventId ? await rawAudits.findOne({ _id: deletionEventId }) : null;
    const remains = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    const visible = (drain.data?.items ?? []).some((c) => String(c._id) === String(costId));
    ok(`deletion audit ${window}: ordinary read publishes once, never returns the deleted row, and garbage-collects only after ack`,
      drain.status === 200 && deletionAudit?.field === "deleted"
        && deletionAudit?.old_value?.amount === original.amount && deletionAudit?.old_value?.note === original.note
        && await rawAudits.countDocuments({ _id: deletionEventId }) === 1 && !remains && !visible,
      JSON.stringify({ drain: drain.status, audit: deletionAudit, remains: !!remains, visible }));
    await req(admin, "GET", "/api/costs");
    const repeatDelete = await req(admin, "DELETE", `/api/costs/${costId}`, { reason: DEL_REASON });
    ok(`deletion audit ${window}: repeated recovery/delete cannot duplicate or resurrect the committed deletion`,
      repeatDelete.status === 404 && await rawAudits.countDocuments({ _id: deletionEventId }) === 1,
      `delete=${repeatDelete.status} auditCount=${await rawAudits.countDocuments({ _id: deletionEventId })}`);
  }
}

// The dangerous PATCH race starts before the delete claim. A delayed PATCH must not be able to
// save by `_id` after DELETE has atomically hidden and snapshotted the row.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const original = { amount: 616, note: `patch-delete-race-${stamp}` };
  const made = await req(admin, "POST", "/api/costs", baseEntry({ category: cat?._id, ...original }));
  const costId = made.data?.item?._id;
  if (costId) {
    const barrier = `patch-first-${stamp}`;
    const patchPromise = req(admin, "PATCH", `/api/costs/${costId}?_test_wait_after_patch_load=${barrier}`, {
      amount: 1616, note: `late-patch-${stamp}`,
    });
    let barrierSeen = false;
    for (let i = 0; i < 100 && !barrierSeen; i++) {
      const row = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
      barrierSeen = row?._test_patch_loaded_barrier === barrier;
      if (!barrierSeen) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const deleteResult = await req(admin, "DELETE", `/api/costs/${costId}?_test_fail_audit=before`, { reason: DEL_REASON });
    const tombstoneBeforePatch = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    await rawCosts.updateOne({ _id: new ObjectId(String(costId)) }, { $unset: { _test_patch_loaded_barrier: "" } });
    const patchResult = await patchPromise;
    const tombstoneAfterPatch = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    const deletionEvent = (tombstoneAfterPatch?._audit_events ?? []).find((event) => event?.field === "deleted");
    ok("PATCH/delete race [precondition]: the route barrier proves PATCH loaded before DELETE claimed the tombstone",
      barrierSeen && deleteResult.status === 409 && tombstoneBeforePatch?.deletion_state === "Pending",
      JSON.stringify({ barrierSeen, delete: deleteResult.status, state: tombstoneBeforePatch?.deletion_state }));
    ok("PATCH/delete race: the late PATCH loses the write CAS and cannot change the committed deletion snapshot",
      patchResult.status === 409 && tombstoneAfterPatch?.amount === original.amount && tombstoneAfterPatch?.note === original.note
        && deletionEvent?.old_value?.amount === original.amount && deletionEvent?.old_value?.note === original.note,
      JSON.stringify({ patch: patchResult.status, amount: tombstoneAfterPatch?.amount, note: tombstoneAfterPatch?.note, snapshot: deletionEvent?.old_value }));
    await req(admin, "GET", "/api/costs");
  } else {
    ok("PATCH/delete race [precondition]: an ordinary cost exists", false, `status=${made.status}`);
  }
}

// Reverse the interleaving: DELETE loads first, then a correction or Payment Done wins. updatedAt
// is part of the tombstone claim CAS, so neither kind of successful PATCH can be followed by a
// stale deletion snapshot; the loser is an explicit 409, not a generic handler 500.
for (const variant of ["ordinary", "mark_paid"]) {
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const original = { amount: variant === "ordinary" ? 616.1 : 616.2, note: `delete-loads-${variant}-${stamp}` };
  const made = await req(admin, "POST", "/api/costs", baseEntry({
    category: cat?._id, ...original, vendor_payee: `before-${variant}-${stamp}`, payment_mode: "Cash",
  }));
  const costId = made.data?.item?._id;
  if (!costId) {
    ok(`DELETE-loads/${variant} [precondition]: an ordinary cost exists`, false, `status=${made.status}`);
    continue;
  }
  const barrier = `delete-first-${variant}-${stamp}`;
  let deleteFinished = false;
  const deletePromise = req(admin, "DELETE", `/api/costs/${costId}?_test_wait_after_delete_load=${barrier}`, { reason: DEL_REASON })
    .finally(() => { deleteFinished = true; });
  const barrierDeadline = Date.now() + 5_000;
  let barrierSeen = false;
  while (Date.now() < barrierDeadline && !barrierSeen && !deleteFinished) {
    const row = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
    barrierSeen = row?._test_delete_loaded_barrier === barrier;
    if (!barrierSeen) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const markerHeld = barrierSeen && !deleteFinished && Date.now() < barrierDeadline;
  const patchBody = variant === "ordinary"
    ? { amount: original.amount + 100, note: `patch-won-${variant}-${stamp}` }
    : { mark_paid: true, paid_on: "2026-09-08", payment_ref: `RACE-${stamp}`, vendor_payee: `paid-${stamp}`, payment_mode: "UPI" };
  let patchResult = { status: -1 };
  let patchError = null;
  try {
    if (markerHeld) patchResult = await req(admin, "PATCH", `/api/costs/${costId}`, patchBody);
  } catch (error) {
    patchError = error;
  } finally {
    await rawCosts.updateOne({ _id: new ObjectId(String(costId)) }, { $unset: { _test_delete_loaded_barrier: "" } });
  }
  const deleteResult = await deletePromise;
  if (patchError) throw patchError;
  const after = await rawCosts.findOne({ _id: new ObjectId(String(costId)) });
  const deletionAudits = await rawAudits.countDocuments({
    entity: "CostEntry", entity_id: new ObjectId(String(costId)), field: "deleted",
  });
  ok(`DELETE-loads/${variant} [precondition]: route barrier proves DELETE loaded before the PATCH won`,
    markerHeld && patchResult.status === 200,
    JSON.stringify({ barrierSeen, markerHeld, patch: patchResult.status }));
  ok(`DELETE-loads/${variant}: stale tombstone claim loses with 409 and writes no deletion event/audit`,
    deleteResult.status === 409 && after?.deletion_state === undefined && deletionAudits === 0
      && (variant === "ordinary"
        ? after?.amount === patchBody.amount && after?.note === patchBody.note
        : after?.payment_status === "Paid" && after?.payment_ref === patchBody.payment_ref),
    JSON.stringify({ delete: deleteResult.status, state: after?.deletion_state, audits: deletionAudits, amount: after?.amount, note: after?.note, payment: after?.payment_status, ref: after?.payment_ref }));
  await req(admin, "DELETE", `/api/costs/${costId}`, { reason: DEL_REASON });
}

// The winning DELETE must stay successful if an ordinary recovery read acknowledges and collects
// its tombstone while the claimant is paused after the atomic claim.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const made = await req(admin, "POST", "/api/costs", baseEntry({
    category: cat?._id, amount: 617, note: `delete-get-race-${stamp}`,
  }));
  const costId = made.data?.item?._id;
  if (costId) {
    let deleteSettled = false;
    const deletePromise = req(admin, "DELETE", `/api/costs/${costId}?_test_pause_after_delete_claim_ms=700`, { reason: DEL_REASON })
      .finally(() => { deleteSettled = true; });
    let tombstone = null;
    for (let i = 0; i < 30 && !tombstone; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      tombstone = await rawCosts.findOne({ _id: new ObjectId(String(costId)), deletion_state: "Pending" });
    }
    const claimantStillPaused = !deleteSettled;
    const recovery = await req(admin, "GET", "/api/costs");
    const deleteResult = await deletePromise;
    const deletionAudits = await rawAudits.find({
      entity: "CostEntry", entity_id: new ObjectId(String(costId)), field: "deleted",
    }).toArray();
    ok("DELETE/GET race [precondition]: recovery observed the committed tombstone while its claimant was paused",
      !!tombstone && claimantStillPaused && recovery.status === 200,
      JSON.stringify({ tombstone: !!tombstone, claimantStillPaused, recovery: recovery.status }));
    ok("DELETE/GET race: recovery may acknowledge and collect first without turning the claimant into a false 500",
      deleteResult.status === 200 && deletionAudits.length === 1
        && !(await rawCosts.findOne({ _id: new ObjectId(String(costId)) })),
      JSON.stringify({ delete: deleteResult.status, audits: deletionAudits.length, remains: !!(await rawCosts.findOne({ _id: new ObjectId(String(costId)) })) }));
  } else {
    ok("DELETE/GET race [precondition]: an ordinary cost exists", false, `status=${made.status}`);
  }
}

// Batch force-delete is a second physical delete door. It may erase ordinary carried costs, but a
// hidden unacknowledged tombstone is still the audit outbox owner and must survive that cascade.
{
  const template = await rawBatches.findOne({});
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const batchId = new ObjectId();
  if (template?.location && template?.program && cat?._id) {
    await rawBatches.insertOne({
      _id: batchId, code: `ZZ-CASCADE-${stamp}`, status: "Planning",
      location: template.location, program: template.program, target_size: 1,
      planned_start: new Date("2026-09-01"), planned_end: new Date("2026-09-30"),
      createdAt: new Date(), updatedAt: new Date(),
    });
    const doomed = await req(admin, "POST", "/api/costs", baseEntry({
      category: cat._id, batch: batchId, amount: 618, note: `cascade-tombstone-${stamp}`,
    }));
    const ordinary = await req(admin, "POST", "/api/costs", baseEntry({
      category: cat._id, batch: batchId, amount: 619, note: `cascade-visible-${stamp}`,
    }));
    const doomedId = doomed.data?.item?._id;
    const ordinaryId = ordinary.data?.item?._id;
    if (doomedId && ordinaryId) {
      const formulaHead = await mkSignedHead({
        name: `ZZ Cascade Formula ${stamp}`, pre_approved: true,
        pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
        pre_approved_min_billable: 0, pre_approved_basis: "cycle 10 cascade race",
      });
      await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
      const formulaNote = `cascade-formula-pending-${stamp}`;
      const formulaPromise = req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: batchId, category: formulaHead.data?.item?._id,
        amount: 1, note: formulaNote, _test_formula_wait_for_batch_deletion_fence_ms: 3000,
      });
      let formulaPendingBeforeCascade = null;
      for (let i = 0; i < 100 && !formulaPendingBeforeCascade; i++) {
        formulaPendingBeforeCascade = await rawCosts.findOne({
          batch: batchId, note: formulaNote, reservation_state: "Pending",
        });
        if (!formulaPendingBeforeCascade) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      // Claim only after the formula POST has passed its initial recovery drain; otherwise that
      // POST would correctly acknowledge and collect the tombstone before the cascade attack.
      const claimed = await req(admin, "DELETE", `/api/costs/${doomedId}?_test_fail_audit=before`, { reason: DEL_REASON });
      // The formula has persisted and is waiting only for the force-delete's durable marker. The
      // deletion route pauses after claiming it, so this is an ordered race, not a sleep guess:
      // pre-fix code would cancel and queue a request during this window.
      const cascadePromise = req(admin, "DELETE", `/api/batches/${batchId}?_test_pause_after_deletion_fence_ms=2000`, { reason: "cycle 11 formula deletion-fence attack" });
      let sawDeletionFence = false;
      for (let i = 0; i < 100 && !sawDeletionFence; i++) {
        const fence = await rawBatches.findOne({ _id: batchId }, { projection: { deletion_state: 1 } });
        sawDeletionFence = fence?.deletion_state === "Deleting";
        if (!sawDeletionFence) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const formulaResult = await formulaPromise;
      const cascade = await cascadePromise;
      await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
      const tombstoneAfterCascade = await rawCosts.findOne({ _id: new ObjectId(String(doomedId)) });
      const ordinaryAfterCascade = await rawCosts.findOne({ _id: new ObjectId(String(ordinaryId)) });
      const formulaAfterCascade = await rawCosts.findOne({ batch: batchId, note: formulaNote });
      const formulaApprovalsAfterCascade = await rawApprovals.find({ batch: batchId, action: "cost.post" }).toArray();
      const deletionEvent = (tombstoneAfterCascade?._audit_events ?? []).find((event) => event?.field === "deleted");
      const auditBeforeRecovery = deletionEvent?.event_id
        ? await rawAudits.countDocuments({ _id: new ObjectId(String(deletionEvent.event_id)) }) : -1;
      ok("batch cascade [precondition]: force-delete ran while a tombstone and a live Formula Pending reservation both existed",
        claimed.status === 409 && !!formulaPendingBeforeCascade && sawDeletionFence && cascade.status === 200
          && tombstoneAfterCascade?.deletion_state === "Pending",
        JSON.stringify({ claimed: claimed.status, formulaPending: !!formulaPendingBeforeCascade, sawDeletionFence, cascade: cascade.status, state: tombstoneAfterCascade?.deletion_state }));
      ok("batch deletion fence: a Formula POST paused at its durable reservation returns 409 and leaves no cost or approval orphan",
        formulaResult.status === 409 && !ordinaryAfterCascade && !formulaAfterCascade
          && formulaApprovalsAfterCascade.length === 0 && !!tombstoneAfterCascade && auditBeforeRecovery === 0,
        JSON.stringify({ formulaResult: formulaResult.status, ordinary: !!ordinaryAfterCascade, formula: !!formulaAfterCascade, approvals: formulaApprovalsAfterCascade.length, tombstone: !!tombstoneAfterCascade, auditBeforeRecovery }));
      await req(admin, "GET", "/api/costs");
      ok("batch cascade: later audit acknowledgement collects the surviving tombstone exactly once",
        !!deletionEvent?.event_id && !(await rawCosts.findOne({ _id: new ObjectId(String(doomedId)) }))
          && await rawAudits.countDocuments({ _id: new ObjectId(String(deletionEvent?.event_id)) }) === 1,
        `remains=${!!(await rawCosts.findOne({ _id: new ObjectId(String(doomedId)) }))}`);
    } else {
      ok("batch cascade [precondition]: two carried costs exist", false,
        JSON.stringify({ doomed: doomed.status, ordinary: ordinary.status }));
    }
    await rawBatches.deleteOne({ _id: batchId });
    await rawCosts.deleteMany({ batch: batchId });
  } else {
    ok("batch cascade [precondition]: batch/category fixture exists", false,
      JSON.stringify({ batch: !!template, category: cat?._id }));
  }
}

// Cycle 12: every batch-backed finance materialisation has to lose cleanly even when the force
// delete already passed deleteMany. The direct-post arm independently proves that deletion was
// observed before its post-persist pause could end; raw reads then prove no late cost/request survives.
{
  const template = await rawBatches.findOne({});
  const materializationParent = await mkSignedHead({ name: `ZZ C12 Parent ${stamp}`, active: true });
  const materializationParentId = materializationParent.data?.item?._id;
  const materializationHead = materializationParentId
    ? await mkSignedHead({ name: `ZZ C12 Subhead ${stamp}`, parent: materializationParentId, active: true })
    : { data: {} };
  const materializationHeadId = materializationHead.data?.item?._id;
  const [materializationParentRow, cat] = await Promise.all([
    materializationParentId ? rawCategories.findOne({ _id: new ObjectId(String(materializationParentId)) }) : null,
    materializationHeadId ? rawCategories.findOne({ _id: new ObjectId(String(materializationHeadId)) }) : null,
  ]);
  const materializationHeadsApproved = materializationParentRow?.active === true
    && materializationParentRow.approval_status === "Approved"
    && cat?.active === true && cat.approval_status === "Approved" && cat.pre_approved !== true
    && String(cat.parent) === String(materializationParentRow._id);
  ok("batch materialization [precondition]: its own active parent and subhead were independently Approved",
    materializationHeadsApproved,
    JSON.stringify({ parent: materializationParentRow?.approval_status, parentActive: materializationParentRow?.active,
      category: cat?.approval_status, categoryActive: cat?.active, categoryParent: cat?.parent }));
  const makeBatch = async (suffix) => {
    const batchId = new ObjectId();
    await rawBatches.insertOne({
      _id: batchId, code: `ZZ-C12-${suffix}-${stamp}`, status: "Planning", location: template.location,
      program: template.program, target_size: 1, planned_start: new Date("2026-09-01"),
      planned_end: new Date("2026-09-30"), createdAt: new Date(), updatedAt: new Date(),
    });
    return batchId;
  };
  const waitFor = async (read) => {
    const until = Date.now() + 5_000;
    while (Date.now() < until) {
      const value = await read();
      if (value && Date.now() < until) return value;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return null;
  };
  if (template?.location && template?.program && cat?._id && materializationHeadsApproved) {
    const directBatch = await makeBatch("DIRECT");
    const directNote = `c12-direct-${stamp}`;
    const directPauseMs = 5_000;
    const directPromise = req(admin, "POST", "/api/costs", baseEntry({
      batch: directBatch, category: cat._id, amount: 701, note: directNote,
      _test_pause_after_cost_create_ms: directPauseMs,
    }));
    const directNewborn = await waitFor(() => rawCosts.findOne({ batch: directBatch, note: directNote }));
    const directDelete = await req(admin, "DELETE", `/api/batches/${directBatch}`, { reason: "cycle 12 direct post race" });
    const directBatchAfterDelete = await rawBatches.findOne({ _id: directBatch });
    const directDeletionObservedAt = Date.now();
    // Server and test run on this host. createBatchScopedCostEntryIdempotently awaits persistence
    // before starting this pause, so persisted createdAt + pause is a conservative earliest resume.
    // If the window is exceeded, this instrument precondition fails; 201 is never accepted instead.
    const directEarliestResumeAt = new Date(directNewborn?.createdAt ?? Number.NaN).getTime() + directPauseMs;
    const directResult = await directPromise;
    ok("batch materialization [instrument precondition]: deletion is committed before the fixed direct cost can resume its final batch fence",
      !!directNewborn && directDelete.status === 200 && !directBatchAfterDelete
        && Number.isFinite(directEarliestResumeAt) && directDeletionObservedAt < directEarliestResumeAt,
      JSON.stringify({ newborn: !!directNewborn, cascade: directDelete.status, batch: !!directBatchAfterDelete,
        deletionObservedAt: directDeletionObservedAt, earliestResumeAt: directEarliestResumeAt,
        remainingPauseMs: directEarliestResumeAt - directDeletionObservedAt }));
    ok("batch materialization: fixed direct post loses the post-cascade race with 409 and leaves no late cost",
      directResult.status === 409 && !(await rawCosts.findOne({ batch: directBatch, note: directNote }))
        && !(await rawBatches.findOne({ _id: directBatch })),
      JSON.stringify({ post: directResult.status, cost: !!(await rawCosts.findOne({ batch: directBatch, note: directNote })), batch: !!(await rawBatches.findOne({ _id: directBatch })) }));

    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    const queuedBatch = await makeBatch("QUEUE");
    const queuedNote = `c12-queued-${stamp}`;
    const queuePromise = req(admin, "POST", "/api/costs", baseEntry({
      batch: queuedBatch, category: cat._id, amount: 702, note: queuedNote,
      _test_pause_after_approval_request_create_ms: 2500,
    }));
    const queuedNewborn = await waitFor(() => rawApprovals.findOne({ batch: queuedBatch, action: "cost.post" }));
    const queueDelete = await req(admin, "DELETE", `/api/batches/${queuedBatch}`, { reason: "cycle 12 queue post-create race" });
    const queueResult = await queuePromise;
    ok("batch materialization [precondition]: queued cost paused after ApprovalRequest.create",
      !!queuedNewborn && queueDelete.status === 200,
      JSON.stringify({ newborn: !!queuedNewborn, cascade: queueDelete.status }));
    ok("batch materialization: post-create approval fence returns 409 and leaves no request or cost orphan",
      queueResult.status === 409 && !(await rawApprovals.findOne({ batch: queuedBatch }))
        && !(await rawCosts.findOne({ batch: queuedBatch })),
      JSON.stringify({ post: queueResult.status, request: !!(await rawApprovals.findOne({ batch: queuedBatch })), cost: !!(await rawCosts.findOne({ batch: queuedBatch })) }));

    const replayBatch = await makeBatch("REPLAY");
    const opsUser = await rawUsers.findOne({ email: "ops@vidysea.com" });
    const replayId = new ObjectId();
    await rawApprovals.insertOne({
      _id: replayId, action: "cost.post", entity: "CostEntry", entity_id: replayId,
      summary: `c12 applying replay ${stamp}`,
      payload: { entry_date: "2026-09-07", location: template.location, batch: replayBatch, category: cat._id,
        amount: 703, note: `c12-replay-${stamp}`, _test_pause_after_cost_create_ms: 5_000 },
      location: template.location, batch: replayBatch, initiator: opsUser?._id ?? new ObjectId(),
      approver_role: "Admin", approver_users: [], status: "Pending", createdAt: new Date(), updatedAt: new Date(),
    });
    const replayPromise = req(admin, "POST", `/api/approvals/${replayId}`, { decision: "Approved", note: "cycle 12 replay race" });
    const replayNewborn = await waitFor(() => rawCosts.findOne({ _id: replayId, batch: replayBatch }));
    const replayDelete = await req(admin, "DELETE", `/api/batches/${replayBatch}`, { reason: "cycle 12 applying replay race" });
    const replayBatchAfterDelete = await rawBatches.findOne({ _id: replayBatch });
    const replayDeletionObservedAt = Date.now();
    const replayEarliestResumeAt = new Date(replayNewborn?.createdAt ?? Number.NaN).getTime() + 5_000;
    const replayResult = await replayPromise;
    ok("batch materialization [precondition]: Applying replay created its deterministic cost before final fence",
      !!replayNewborn && replayDelete.status === 200 && !replayBatchAfterDelete
        && Number.isFinite(replayEarliestResumeAt) && replayDeletionObservedAt < replayEarliestResumeAt,
      JSON.stringify({ newborn: !!replayNewborn, cascade: replayDelete.status, batch: !!replayBatchAfterDelete,
        deletionObservedAt: replayDeletionObservedAt, earliestResumeAt: replayEarliestResumeAt,
        remainingPauseMs: replayEarliestResumeAt - replayDeletionObservedAt }));
    ok("batch materialization: Applying replay race returns 409 with neither request nor deterministic cost left behind",
      replayResult.status === 409 && !(await rawApprovals.findOne({ _id: replayId }))
        && !(await rawCosts.findOne({ _id: replayId })),
      JSON.stringify({ replay: replayResult.status, request: !!(await rawApprovals.findOne({ _id: replayId })), cost: !!(await rawCosts.findOne({ _id: replayId })) }));

    // The staged head belongs to the Applying replay, not to the Batch cascade. Observe it first,
    // then its deterministic newborn CostEntry, before deleting the Batch. This forces the replay
    // through the final batch fence rather than merely proving a request was removed before it ran.
    const headReplayBatch = await makeBatch("HEAD-REPLAY");
    const headReplayId = new ObjectId();
    const headReplayName = `ZZ C13 Deleted Batch Head ${stamp}`;
    await rawApprovals.insertOne({
      _id: headReplayId, action: "costcategory.create", entity: "CostCategory", entity_id: headReplayId,
      summary: `c13 staged-head applying replay ${stamp}`,
      payload: {
        entry_date: "2026-09-07", location: template.location, batch: headReplayBatch,
        amount: 703, new_subhead: headReplayName, note: `c13-head-replay-${stamp}`,
        _test_pause_after_cost_create_ms: 2500,
      },
      location: template.location, batch: headReplayBatch, initiator: opsUser?._id ?? new ObjectId(),
      approver_role: "Admin", approver_users: [], status: "Pending", createdAt: new Date(), updatedAt: new Date(),
    });
    const headReplayPromise = req(admin, "POST", `/api/approvals/${headReplayId}`, { decision: "Approved", note: "cycle 13 staged-head replay race" });
    const stagedHead = await waitFor(() => rawCategories.findOne({
      _id: headReplayId, active: false, staged_by_approval: headReplayId, name: headReplayName,
    }));
    const stagedHeadCost = await waitFor(() => rawCosts.findOne({
      _id: headReplayId, batch: headReplayBatch, category: headReplayId,
      approval_request: headReplayId, reservation_kind: "ApprovalHead", reservation_state: "Pending",
    }));
    const headReplayDelete = await req(admin, "DELETE", `/api/batches/${headReplayBatch}`, { reason: "cycle 13 staged head applying replay race" });
    const headReplayResult = await headReplayPromise;
    const [headReplayRequestAfter, headReplayCostAfter, headReplayCategoryAfter] = await Promise.all([
      rawApprovals.findOne({ _id: headReplayId }),
      rawCosts.findOne({ _id: headReplayId }),
      rawCategories.findOne({ _id: headReplayId }),
    ]);
    ok("batch materialization [precondition]: staged cost head and its Pending deterministic cost both existed before the cascade",
      !!stagedHead && !!stagedHeadCost && headReplayDelete.status === 200,
      JSON.stringify({ stagedHead: !!stagedHead, stagedCost: !!stagedHeadCost, cascade: headReplayDelete.status }));
    ok("batch materialization: deleted-batch staged-head replay returns 409 and compensates only its inactive head before removing request/cost",
      headReplayResult.status === 409 && !headReplayRequestAfter && !headReplayCostAfter && !headReplayCategoryAfter,
      JSON.stringify({ replay: headReplayResult.status, request: !!headReplayRequestAfter, cost: !!headReplayCostAfter, category: !!headReplayCategoryAfter }));
    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });

    for (const [label, crashParam] of [["before", "_test_crash_after_deletion_claim=1"], ["during", "_test_crash_during_deletion_cascade=1"]]) {
      const crashBatch = await makeBatch(`CRASH-${label}`);
      await rawCosts.insertOne({ _id: new ObjectId(), batch: crashBatch, location: template.location, category: cat._id,
        amount: 704, note: `c12-crash-${label}-${stamp}`, payment_status: "Payment Pending", reservation_state: "Applied", createdAt: new Date(), updatedAt: new Date() });
      const first = await req(admin, "DELETE", `/api/batches/${crashBatch}?${crashParam}`, { reason: `cycle 12 ${label} crash original reason` });
      const claim = await rawBatches.findOne({ _id: crashBatch });
      const retry = await req(admin, "DELETE", `/api/batches/${crashBatch}`, { reason: `different retry reason must not replace durable claim` });
      const auditCount = claim?.deletion_audit_event_id
        ? await rawAudits.countDocuments({ _id: new ObjectId(String(claim.deletion_audit_event_id)) }) : 0;
      ok(`batch deletion recovery [${label}]: crash leaves one durable original claim and retry completes it exactly once`,
        first.status === 500 && claim?.deletion_state === "Deleting" && retry.status === 200
          && !(await rawBatches.findOne({ _id: crashBatch })) && !(await rawCosts.findOne({ batch: crashBatch }))
          && auditCount === 1,
        JSON.stringify({ first: first.status, state: claim?.deletion_state, retry: retry.status, auditCount,
          batch: !!(await rawBatches.findOne({ _id: crashBatch })), cost: !!(await rawCosts.findOne({ batch: crashBatch })) }));
      const audit = claim?.deletion_audit_event_id ? await rawAudits.findOne({ _id: new ObjectId(String(claim.deletion_audit_event_id)) }) : null;
      // QA-2791: 736f7ca (qa-delete-a-batch-drawer) turned this row's new_value from a plain
      // string into {summary, snapshot} - String(audit.new_value) now stringifies the OBJECT
      // ("[object Object]") instead of reading the reason, so this pin compared a placeholder.
      // Read .summary (which still carries the reason text) and fall back to the bare string for
      // any row written before the shape change (production has both).
      const auditText = String(
        audit?.new_value && typeof audit.new_value === "object" ? (audit.new_value.summary ?? "") : (audit?.new_value ?? "")
      );
      ok(`batch deletion recovery [${label}]: retry preserves the original actor/reason audit input, not its new reason`,
        auditText.includes(`cycle 12 ${label} crash original reason`)
          && !auditText.includes("different retry reason"),
        auditText);
    }
  } else {
    ok("batch materialization [precondition]: batch/category fixture exists", false,
      JSON.stringify({ template: !!template, category: cat?._id }));
  }
}

// Cycle 13: force-delete recovery is Batch-owned, and its seven durable fields must never become
// accidental Candidate attributes or leak from an ordinary Batch list while a crash claim is live.
{
  const source = readFileSync(new URL("../src/models/index.ts", import.meta.url), "utf8");
  const candidateSchema = source.slice(source.indexOf("const CandidateSchema"), source.indexOf("// ---------- Batch ----------"));
  const batchSchema = source.slice(source.indexOf("const BatchSchema"), source.indexOf("// ---------- BatchMember"));
  ok("batch deletion schema ownership: all seven durable recovery fields belong only to BatchSchema and are select:false",
    batchDeletionFields.every((field) => new RegExp(`${field}:\\s*\\{[^}]*select:\\s*false`).test(batchSchema))
      && batchDeletionFields.every((field) => !candidateSchema.includes(field)),
    JSON.stringify({ candidateHas: batchDeletionFields.filter((field) => candidateSchema.includes(field)), batchHas: batchDeletionFields.filter((field) => batchSchema.includes(field)) }));

  const template = await rawBatches.findOne({});
  const crashActor = await rawUsers.findOne({ email: "admin@vidysea.com" });
  if (template?.location && template?.program && crashActor?._id) {
    const crashBatch = new ObjectId();
    await rawBatches.insertOne({
      _id: crashBatch, code: `ZZ-C13-PRIVATE-${stamp}`, status: "Planning", location: template.location,
      program: template.program, target_size: 1, planned_start: new Date("2026-09-01"),
      createdAt: new Date(), updatedAt: new Date(), deletion_state: "Deleting", deletion_started_at: new Date(),
      deletion_actor: crashActor._id, deletion_reason: `c13 privacy ${stamp}`,
      deletion_recorded_work: "0 members, 0 finance rows", deletion_requires_finance: false,
      deletion_audit_event_id: new ObjectId().toHexString(),
    });
    const ordinaryList = (await req(admin, "GET", "/api/batches?limit=2000")).data?.items ?? [];
    const stranded = ordinaryList.find((batch) => String(batch._id) === String(crashBatch));
    ok("batch deletion list privacy: an ordinary GET keeps a crash-stranded Batch listable without its seven private recovery fields",
      !!stranded && batchDeletionFields.every((field) => !(field in stranded)),
      JSON.stringify({ found: !!stranded, leaked: batchDeletionFields.filter((field) => field in (stranded ?? {})) }));
    await rawBatches.deleteOne({ _id: crashBatch });
  } else {
    ok("batch deletion list privacy [precondition]: Batch and Admin fixture exist", false,
      JSON.stringify({ batch: !!template, admin: !!crashActor }));
  }
}

// ------------------------------------------------- item 6: pre-approved is a CONDITION
{
  const capName = `ZZ Capped ${stamp}`;
  const cap = await mkSignedHead({
    name: capName, pre_approved: true, pre_approved_amount: 1000, pre_approved_basis: "Rs 50 per child, up to 1000",
  });
  ok("QA-1828b [precondition] a head with a machine-checkable pre-approved AMOUNT exists",
    cap.status === 201 || cap.status === 200, `got ${cap.status}`);
  const capId = cap.data?.item?._id;

  const ruleOn = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  ok("QA-1828b [precondition] the cost.post approval rule is ON, so 'skipped the queue' means something",
    ruleOn.status === 200, `got ${ruleOn.status}`);

  if (capId) {
    // WITHIN the cap: the commitment already covers it, so nobody is asked to re-derive arithmetic
    // somebody already agreed to. 201, not 202.
    const inside = await req(ops, "POST", "/api/costs", baseEntry({ category: capId, amount: 900 }));
    ok("QA-1828b: an entry WITHIN a pre-approved amount posts straight to the ledger",
      inside.status === 201, `got ${inside.status} ${JSON.stringify(inside.data).slice(0, 100)}`);
    const insideId = inside.data?.item?._id;
    const insideBack = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).find((c) => String(c._id) === String(insideId));
    ok("QA-1828b: ...and it records THAT it was pre-approved, and on what basis",
      !!insideBack && insideBack.pre_approved_applied === true && String(insideBack.pre_approved_basis ?? "").length > 3,
      JSON.stringify(insideBack ? { a: insideBack.pre_approved_applied, b: insideBack.pre_approved_basis } : null));
    if (insideId) {
      const correctedFixed = await req(admin, "PATCH", `/api/costs/${insideId}`, { amount: 800, note: "fixed-cap correction remains editable" });
      const removedFixed = await req(admin, "DELETE", `/api/costs/${insideId}`, { reason: DEL_REASON });
      const fixedAfterDelete = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
        .find((c) => String(c._id) === String(insideId));
      ok("fixed pre-approval: a non-cumulative row remains correctable",
        correctedFixed.status === 200 && correctedFixed.data?.item?.amount === 800,
        `got ${correctedFixed.status}`);
      ok("fixed pre-approval: a non-cumulative row remains deletable",
        removedFixed.status === 200 && !fixedAfterDelete,
        `delete=${removedFixed.status} remains=${!!fixedAfterDelete}`);
    }

    const fixedAmbiguousNote = `fixed ambiguous ${stamp}`;
    const fixedAmbiguous = await req(ops, "POST", "/api/costs", baseEntry({
      category: capId, amount: 400, note: fixedAmbiguousNote, _test_ambiguous_after_create: true,
    }));
    const fixedAmbiguousRows = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
      .filter((c) => c.note === fixedAmbiguousNote);
    ok("fixed pre-approval ambiguity: an error after create is confirmed by deterministic id and full payload",
      fixedAmbiguous.status === 201 && fixedAmbiguousRows.length === 1
        && String(fixedAmbiguousRows[0]._id) === String(fixedAmbiguous.data?.item?._id),
      JSON.stringify({ status: fixedAmbiguous.status, rows: fixedAmbiguousRows.map((c) => c._id) }));

    // ABOVE the cap: this is the CEO's own counter-example - *"अब अगर उसके 29 रह गए… तो वो एक बार
    // अप्रूव होनी चाहिए।"* A flag-shaped implementation waves this through, which is precisely the
    // case he named as needing approval.
    const above = await req(ops, "POST", "/api/costs", baseEntry({ category: capId, amount: 5000 }));
    ok("QA-1828b: an entry ABOVE the pre-approved amount PARKS - the flag is a condition, not a pass",
      above.status === 202, `got ${above.status}`);
  }

  // A head marked pre-approved with only a free-text basis cannot be checked by a machine at all.
  // It must park WITH the basis quoted, so the approver ticks rather than rediscovers.
  const textName = `ZZ Basis ${stamp}`;
  const textCat = await mkSignedHead({
    name: textName, pre_approved: true, pre_approved_basis: "per batch at 30+ pass-outs",
  });
  const textId = textCat.data?.item?._id;
  if (textId) {
    const parked = await req(ops, "POST", "/api/costs", baseEntry({ category: textId, amount: 700 }));
    ok("QA-1828b: a pre-approved head whose basis is a RULE the system cannot evaluate still parks",
      parked.status === 202, `got ${parked.status}`);
    const summary = String(parked.data?.item?.summary ?? "");
    ok("QA-1828b: ...and the basis travels in the summary, so the approver ticks instead of rediscovering it",
      /30\+ pass-outs/.test(summary), summary.slice(0, 120));
  }
}

// ---------------- structured per-pass commitment + partial sanction + outgoing payment
{
  const allBatches = (await req(admin, "GET", "/api/batches?limit=2000")).data?.items ?? [];
  let closedBatch = null;
  let billable = null;
  for (const b of allBatches.filter((x) => ["Completed", "Closed"].includes(x.status))) {
    const got = await req(admin, "GET", `/api/batches/${b._id}/closure`);
    const c = got.data?.item ?? got.data?.closure ?? got.data;
    const n = typeof c?.billable_passed === "number" ? c.billable_passed : c?.passed;
    if (typeof n === "number" && n > 0) { closedBatch = b; billable = n; break; }
  }
  ok("finance policy [precondition]: a batch has a recorded billable-pass result", !!closedBatch && billable > 0,
    JSON.stringify({ batch: closedBatch?.code, billable }));

  if (closedBatch && billable > 0) {
    const formula = await mkSignedHead({
      name: `ZZ PerPass ${stamp}`, pre_approved: true,
      pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
      pre_approved_min_billable: billable, pre_approved_basis: "Rs 50 per billable passed at the recorded threshold",
    });
    const formulaId = formula.data?.item?._id;
    ok("finance policy: structured per-pass commitment can be configured", formula.status === 201 && !!formulaId, `got ${formula.status}`);
    if (formulaId) {
      const within = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: formulaId,
        amount: 50 * billable, note: "structured formula pin",
      });
      ok("finance policy: Rs 50 x billable pass-outs is calculated and posts without re-approval",
        within.status === 201 && within.data?.item?.pre_approved_unit === "Per billable passed",
        `got ${within.status} unit=${within.data?.item?.pre_approved_unit} ${JSON.stringify(within.data).slice(0, 140)}`);
      const withinId = within.data?.item?._id;
      if (withinId) {
        const otherBatch = allBatches.find((b) => String(b._id) !== String(closedBatch._id));
        const otherCategory = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
          .find((c) => String(c._id) !== String(formulaId));
        const amountEdit = await req(admin, "PATCH", `/api/costs/${withinId}`, { amount: (50 * billable) - 1 });
        const batchEdit = await req(admin, "PATCH", `/api/costs/${withinId}`, { batch: otherBatch?._id ?? "000000000000000000000001" });
        const categoryEdit = await req(admin, "PATCH", `/api/costs/${withinId}`, { category: otherCategory?._id ?? "000000000000000000000002" });
        const deleted = await req(admin, "DELETE", `/api/costs/${withinId}`, { reason: DEL_REASON });
        ok("formula reservation: an applied amount cannot be resized to release capacity",
          amountEdit.status === 409, `got ${amountEdit.status}`);
        ok("formula reservation: an applied row cannot move its capacity to another batch",
          batchEdit.status === 409, `got ${batchEdit.status}`);
        ok("formula reservation: an applied row cannot move its capacity to another category",
          categoryEdit.status === 409, `got ${categoryEdit.status}`);
        ok("formula reservation: an applied row cannot be deleted to disguise or re-spend its capacity",
          deleted.status === 409, `got ${deleted.status}`);
        const unchanged = ((await req(admin, "GET", `/api/costs?batch=${closedBatch._id}&category=${formulaId}`)).data?.items ?? [])
          .find((c) => String(c._id) === String(withinId));
        ok("formula reservation: refused mutations leave the reserved ledger row unchanged",
          !!unchanged && unchanged.amount === 50 * billable
            && String(unchanged.batch?._id ?? unchanged.batch) === String(closedBatch._id)
            && String(unchanged.category?._id ?? unchanged.category) === String(formulaId),
          JSON.stringify(unchanged ? { amount: unchanged.amount, batch: unchanged.batch?._id ?? unchanged.batch, category: unchanged.category?._id ?? unchanged.category } : null));
      }
      const ownArchived = withinId
        ? await req(ops, "DELETE", `/api/costs/${withinId}`, { confirm_approved: true, reason: "formula archive capacity pin" })
        : { status: -1 };
      const archivedCommitment = withinId ? await rawCosts.findOne({ _id: new ObjectId(withinId) }) : null;
      ok("formula creator archive [precondition]: the sanctioned liability is hidden while its full cap commitment remains",
        ownArchived.status === 200 && !!archivedCommitment?.archived_at
          && archivedCommitment.amount === 50 * billable && archivedCommitment.pre_approved_applied === true
          && archivedCommitment.reservation_state === "Applied", `got ${ownArchived.status}`);
      const exhausted = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: formulaId,
        amount: 1, note: "cumulative cap pin",
      });
      const replacementCount = await rawCosts.countDocuments({ category: new ObjectId(formulaId), batch: new ObjectId(closedBatch._id), archived_at: null, pre_approved_applied: true });
      ok("finance policy: even after a creator soft-deletes the liability, its cap cannot be spent again; the second entry parks with no applied replacement",
        exhausted.status === 202 && replacementCount === 0, `got ${exhausted.status} applied replacements=${replacementCount}`);
      const ownRestored = withinId ? await req(ops, "POST", `/api/costs/${withinId}/restore`) : { status: -1 };
      const restoredCommitment = withinId ? await rawCosts.findOne({ _id: new ObjectId(withinId) }) : null;
      ok("formula creator restore: the original applied commitment returns without another cost or reservation",
        ownRestored.status === 200 && !restoredCommitment?.archived_at
          && restoredCommitment?.amount === 50 * billable && restoredCommitment?.reservation_state === "Applied"
          && (await rawCosts.countDocuments({ _id: new ObjectId(withinId) })) === 1, `got ${ownRestored.status}`);
    }

    const raceFormula = await mkSignedHead({
      name: `ZZ PerPass Race ${stamp}`, pre_approved: true,
      pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
      pre_approved_min_billable: billable, pre_approved_basis: "atomic cumulative cap pin",
    });
    const raceFormulaId = raceFormula.data?.item?._id;
    ok("formula race [precondition]: an unused per-pass commitment exists", raceFormula.status === 201 && !!raceFormulaId, `got ${raceFormula.status}`);
    if (raceFormulaId) {
      const totalCap = 50 * billable;
      const raced = await Promise.all(Array.from({ length: 8 }, (_, i) => req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: raceFormulaId,
        amount: totalCap, note: `atomic formula race ${i}`,
      })));
      const direct = raced.filter((r) => r.status === 201);
      const parked = raced.filter((r) => r.status === 202);
      ok("formula race: concurrent requests cannot spend the same remainder twice",
        direct.length === 1 && parked.length === 7,
        JSON.stringify(raced.map((r) => r.status)));
      const raceRows = ((await req(admin, "GET", `/api/costs?batch=${closedBatch._id}&category=${raceFormulaId}`)).data?.items ?? [])
        .filter((c) => String(c.category?._id ?? c.category) === String(raceFormulaId) && c.pre_approved_applied === true);
      ok("formula race: the durable pre-approved ledger never exceeds the calculated cap",
        raceRows.length === 1 && raceRows.reduce((n, c) => n + Number(c.amount || 0), 0) <= totalCap,
        JSON.stringify(raceRows.map((c) => c.amount)));
    }

    const recoveryFormula = await mkSignedHead({
      name: `ZZ PerPass Recovery ${stamp}`, pre_approved: true,
      pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
      pre_approved_min_billable: billable, pre_approved_basis: "crash and ambiguous-write recovery pin",
    });
    const recoveryId = recoveryFormula.data?.item?._id;
    ok("formula recovery [precondition]: a fresh per-pass commitment exists", recoveryFormula.status === 201 && !!recoveryId, `got ${recoveryFormula.status}`);
    if (recoveryId) {
      const totalCap = 50 * billable;
      const zombieNote = `expired zombie ${stamp}`;
      const winnerNote = `barrier winner ${stamp}`;
      const zombiePauseMs = 5_000;
      const zombiePromise = req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: recoveryId,
        amount: totalCap, note: zombieNote,
        _test_formula_ttl_ms: 100, _test_formula_pause_after_reserve_ms: zombiePauseMs,
      });
      const ownerDeadline = Date.now() + 5_000;
      let heldOwner = null;
      while (Date.now() < ownerDeadline && !heldOwner) {
        heldOwner = await rawCosts.findOne({
          category: new ObjectId(String(recoveryId)), batch: new ObjectId(String(closedBatch._id)),
          note: zombieNote, reservation_kind: "Formula", reservation_state: "Pending",
        });
        if (!heldOwner) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const ownerObservedAt = Date.now();
      const ownerExpiresAt = new Date(heldOwner?.reservation_expires_at ?? Number.NaN).getTime();
      const ownerEarliestResumeAt = new Date(heldOwner?.createdAt ?? Number.NaN).getTime() + zombiePauseMs;
      while (Date.now() <= ownerExpiresAt && Date.now() < ownerDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const winnerStartedAt = Date.now();
      const recovered = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: recoveryId,
        amount: totalCap, note: winnerNote, _test_ambiguous_after_create: true,
      });
      const [recoveredWinner, expiredOwner] = await Promise.all([
        rawCosts.findOne({ category: new ObjectId(String(recoveryId)), batch: new ObjectId(String(closedBatch._id)),
          note: winnerNote, reservation_kind: "Formula", reservation_state: "Applied" }),
        heldOwner ? rawCosts.findOne({ _id: heldOwner._id }) : null,
      ]);
      const winnerObservedAt = Date.now();
      ok("formula fencing [instrument precondition]: a persisted Pending owner expired and the recovered winner applied before that owner could resume",
        !!heldOwner && ownerObservedAt < ownerDeadline && Number.isFinite(ownerExpiresAt)
          && winnerStartedAt > ownerExpiresAt && Number.isFinite(ownerEarliestResumeAt)
          && !!recoveredWinner && expiredOwner?.reservation_state === "Cancelled"
          && expiredOwner.reservation_cancel_reason === "expired" && winnerObservedAt < ownerEarliestResumeAt,
        JSON.stringify({ owner: !!heldOwner, ownerObservedAt, ownerExpiresAt, winnerStartedAt,
          winnerApplied: !!recoveredWinner, ownerState: expiredOwner?.reservation_state,
          ownerReason: expiredOwner?.reservation_cancel_reason, winnerObservedAt, ownerEarliestResumeAt,
          remainingPauseMs: ownerEarliestResumeAt - winnerObservedAt }));
      const zombie = await zombiePromise;
      // The winner exhausts the cap before this owner resumes. The resumed request therefore
      // parks under REQ-426; the expired-owner CAS refusal is a different, still-available branch.
      ok("formula fencing: the recovered winner alone applies and the expired owner's resumed over-cap cost parks for approval",
        recovered.status === 201 && zombie.status === 202 && zombie.data?.queued === true
          && /above the remaining pre-approved amount 0/i.test(String(zombie.data?.pre_approval ?? "")),
        JSON.stringify({ winner: recovered.status, winnerBody: recovered.data, zombie: zombie.status, zombieBody: zombie.data }));

      const rawReservationRows = await rawCosts.find({
        category: new ObjectId(String(recoveryId)), batch: new ObjectId(String(closedBatch._id)),
        note: { $in: [zombieNote, winnerNote] },
      }).toArray();
      ok("formula fencing: the durable states prove one Applied winner and one Cancelled zombie",
        rawReservationRows.length === 2
          && rawReservationRows.filter((r) => r.reservation_state === "Applied" && r.note === winnerNote).length === 1
          && rawReservationRows.filter((r) => r.reservation_state === "Cancelled" && r.note === zombieNote).length === 1,
        JSON.stringify(rawReservationRows.map((r) => ({ note: r.note, state: r.reservation_state }))));
      const zombieLedgerCount = await rawCosts.countDocuments({
        note: zombieNote, reservation_state: { $nin: ["Pending", "Cancelled"] },
      });
      const zombieApprovals = await rawApprovals.find({ action: "cost.post", "payload.note": zombieNote,
        "payload.category": String(recoveryId), batch: new ObjectId(String(closedBatch._id)) }).toArray();
      ok("formula fencing: the resumed over-cap zombie creates one Pending human approval and no visible ledger liability",
        zombieLedgerCount === 0 && zombieApprovals.length === 1 && zombieApprovals[0].status === "Pending"
          && String(zombieApprovals[0]._id) === String(zombie.data?.item?._id)
          && Number(zombieApprovals[0].payload?.amount) === totalCap,
        JSON.stringify({ ledger: zombieLedgerCount, approvals: zombieApprovals.map((r) => ({ id: r._id, status: r.status })) }));

      const recoveryRows = ((await req(admin, "GET", `/api/costs?batch=${closedBatch._id}&category=${recoveryId}`)).data?.items ?? [])
        .filter((c) => String(c.category?._id ?? c.category) === String(recoveryId) && c.pre_approved_applied === true);
      const retryAboveCap = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: recoveryId,
        amount: 1, note: "ambiguous insert must not duplicate or free capacity",
      });
      ok("formula recovery: ambiguous confirmation produces exactly one deterministic-id liability and does not free its spent cap",
        recoveryRows.length === 1 && Number(recoveryRows[0].amount) === totalCap && retryAboveCap.status === 202,
        JSON.stringify({ rows: recoveryRows.map((c) => ({ id: c._id, amount: c.amount })), retry: retryAboveCap.status }));

      const report = await req(admin, "GET", `/api/reports/costs?batch=${closedBatch._id}&category=${recoveryId}`);
      const reportText = JSON.stringify(report.data ?? {});
      const exported = await reqBuffer(admin, `/api/reports/costs/export?batch=${closedBatch._id}&category=${recoveryId}`);
      let exportText = "";
      if (exported.status === 200) {
        const wb = XLSX.read(exported.data, { type: "buffer" });
        exportText = JSON.stringify(Object.fromEntries(wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json(wb.Sheets[n])])))
      }
      ok("hidden formula rows: Pending/Cancelled notes are absent from ledger GET, report aggregates/register and XLSX export",
        !JSON.stringify(recoveryRows).includes(zombieNote)
          && report.status === 200 && !reportText.includes(zombieNote)
          && exported.status === 200 && !exportText.includes(zombieNote),
        JSON.stringify({ report: report.status, export: exported.status, ledgerLeak: JSON.stringify(recoveryRows).includes(zombieNote), reportLeak: reportText.includes(zombieNote), exportLeak: exportText.includes(zombieNote) }));
    }

    const rollbackFormula = await mkSignedHead({
      name: `ZZ PerPass Rollback ${stamp}`, pre_approved: true,
      pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
      pre_approved_min_billable: billable, pre_approved_basis: "reservation rollback pin",
    });
    const rollbackId = rollbackFormula.data?.item?._id;
    if (rollbackId) {
      const totalCap = 50 * billable;
      const invalid = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: rollbackId,
        amount: totalCap, note: "reservation must roll back", payment_mode: "not-a-payment-mode",
      });
      const retry = await req(ops, "POST", "/api/costs", {
        entry_date: "2026-09-07", batch: closedBatch._id, category: rollbackId,
        amount: totalCap, note: "capacity survives failed create",
      });
      ok("formula reservation: a failed CostEntry create releases the reserved capacity",
        invalid.status === 400 && retry.status === 201,
        `invalid=${invalid.status} retry=${retry.status}`);
    } else ok("formula rollback [precondition]: a per-pass commitment exists", false, `got ${rollbackFormula.status}`);

    const threshold = await mkSignedHead({
      name: `ZZ Threshold ${stamp}`, pre_approved: true,
      pre_approved_unit: "Per billable passed", pre_approved_amount: 50,
      pre_approved_min_billable: billable + 1, pre_approved_basis: "minimum pass-outs pin",
    });
    const below = threshold.data?.item?._id ? await req(ops, "POST", "/api/costs", {
      entry_date: "2026-09-07", batch: closedBatch._id, category: threshold.data.item._id,
      amount: 50, note: "threshold miss pin",
    }) : { status: 0 };
    ok("finance policy: below the configured pass-out threshold parks for a human decision",
      below.status === 202, `got ${below.status}`);
  }

  // QA-2427: an Admin with NO finance grant at all. The audit routes are open to any signed-in
  // reader by design (the trail answers "kaunsa admin, kya kiya"); what must not travel with it
  // is the money. Built here rather than reused from the policy block below, because that one is
  // created after this pin runs.
  const makeAuditReader = async (tag) => {
    const email = `zz.audit.${tag}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", {
      name: `Audit reader ${tag}`, email, password: PW, role: "Admin", can_edit: true, location_scope: [],
    });
    return { made, cookie: await login(email, PW) };
  };
  const adminUserId = ((await req(admin, "GET", "/api/users")).data?.items ?? [])
    .find((u) => String(u.email) === "admin@vidysea.com")?._id;

  const normal = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved);
  ok("partial approval [precondition]: a normal cost head exists", !!normal, "none");
  if (normal) {
    const parked = await req(ops, "POST", "/api/costs", baseEntry({
      category: normal._id, amount: 1000, vendor_payee: `Partial vendor ${stamp}`, payment_mode: "UPI",
      note: "partial sanction pin",
    }));
    const requestId = parked.data?.item?._id;
    ok("partial approval [precondition]: requested Rs 1,000 is parked", parked.status === 202 && !!requestId, `got ${parked.status}`);
    if (requestId) {
      const noReason = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", approved_amount: 800 });
      ok("partial approval: reducing an amount without a reason is refused", noReason.status === 400, `got ${noReason.status}`);
      const increase = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", approved_amount: 1200, note: "invalid" });
      ok("partial approval: an approver cannot sanction more than requested", increase.status === 400, `got ${increase.status}`);
      const approved = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", approved_amount: 800, note: "Rs 200 unsupported" });
      ok("partial approval: one peer can sanction a lower amount with a remark", approved.status === 200, `got ${approved.status}`);
      const cost = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
        .find((c) => String(c.approval_request) === String(requestId));
      ok("partial approval: ledger uses Rs 800 and preserves the original Rs 1,000 request",
        !!cost && cost.amount === 800 && cost.requested_amount === 1000 && cost.payment_status === "Payment Pending",
        JSON.stringify(cost ? { amount: cost.amount, requested: cost.requested_amount, status: cost.payment_status } : null));

      // QA-2427 (checker, cycle 14): the sanctioned figure was masked on the QUEUE and published
      // in the AUDIT TRAIL of the same decision. GET /api/audit/ApprovalRequest/<id> and
      // /api/audit/by-user/<id> returned `new_value.approved_amount` raw to a reader with no
      // finance.view - an ungranted Admin, and ops/spoc/viewer for an in-scope request - on the
      // release whose whole purpose is that only three people see money. Masking one surface and
      // leaving the trail of the same act open is this module's tenth money door and its oldest
      // shape: a new money FIELD added to a record that was already readable.
      {
        const blind = await makeAuditReader(`audit.${stamp}`);
        ok("QA-2427 [precondition] a reader WITHOUT finance.view exists and can read the audit trail",
          !!blind.cookie, `made=${blind.made.status}`);
        const hunt = (rows) => {
          const flat = JSON.stringify(rows ?? []);
          return {
            key: /"(approved_amount|requested_amount)"/.test(flat),
            figure: /\b(800|1,?000|1000)\b/.test(flat),
          };
        };
        if (blind.cookie) {
          const byEntity = await req(blind.cookie, "GET", `/api/audit/ApprovalRequest/${requestId}`);
          const byUser = await req(blind.cookie, "GET", `/api/audit/by-user/${adminUserId}`);
          const e = hunt(byEntity.data?.items), u = hunt(byUser.data?.items);
          ok("QA-2427 [precondition] that reader really reaches the audit trail of this decision",
            byEntity.status === 200 && (byEntity.data?.items ?? []).length > 0,
            `status=${byEntity.status} rows=${(byEntity.data?.items ?? []).length} - if it reads nothing the pin below proves nothing`);
          ok("QA-2427: the audit trail does not hand the SANCTIONED amount to a reader without finance.view",
            !e.key && !e.figure,
            `GET /api/audit/ApprovalRequest/${requestId} still carries ${e.key ? "an amount KEY" : ""}${e.key && e.figure ? " and " : ""}${e.figure ? "the figure itself" : ""}`);
          ok("QA-2427: nor does the by-user trail of the approver who sanctioned it",
            byUser.status !== 200 || (!u.key && !u.figure),
            `GET /api/audit/by-user/${adminUserId} status=${byUser.status} key=${u.key} figure=${u.figure}`);
        }

        // QA-2442 (checker, cycle 15) - the MIRROR of QA-2427, one cycle later, on the surface this
        // release changed. The queue handed a reader with approvals.decide and no finance.view the
        // figures people TYPED into notes - `Cost entry ₹— ... cash advance 445599 paid to vendor` -
        // the masked figure sitting in the same sentence as the raw one, while the AUDIT TRAIL of
        // that same record masked both.
        //
        // THREE ARMS, NOT ONE, and that is the whole point. A mask repaired and a mask over-applied
        // show the blind reader exactly the same thing: no figures. One assertion cannot tell them
        // apart, so `redact everything for everyone` would pass a leak test forever. This asserts the
        // leak is gone, that the SENTENCE survives, and that the grant-holder still sees the number.
        // The third arm is what makes the first one mean anything.
        {
          const blindQ = await makeAuditReader(`queue.${stamp}`);
          const typed = `cash advance 445599 paid to vendor INV-2026-0456 on 07-09-2026 by Prashant Kumar`;
          const parked2 = await req(admin, "POST", "/api/costs", baseEntry({ category: normal._id, amount: 500, note: typed }));
          const rid2 = parked2.data?.item?._id;
          ok("QA-2442 [precondition] a second cost parks with a figure TYPED into its note",
            parked2.status === 202 && !!rid2 && !!blindQ.cookie,
            `parked=${parked2.status} reader=${!!blindQ.cookie} - without both, every arm below is vacuous`);
          if (rid2 && blindQ.cookie) {
            await req(admin, "POST", `/api/approvals/${rid2}`, { decision: "Rejected", note: `only 33221 is supported` });
            const row = ((await req(blindQ.cookie, "GET", "/api/approvals?status=all")).data?.items ?? [])
              .find((r) => String(r._id) === String(rid2));
            const flat = JSON.stringify(row ?? {});
            const has = (re) => re.test(flat);
            ok("QA-2442 [precondition] the blind reader actually reaches that row", !!row,
              `no row for ${rid2} - the arms below would all pass on an empty object`);

            ok("QA-2442: a reader without finance.view gets none of the figures the queue was asked to hide",
              !!row && !has(/445599/) && !has(/33221/) && !has(/\b500\b/),
              `still present -> typed:${has(/445599/)} decision:${has(/33221/)} amount:${has(/\b500\b/)}`);

            // The OPPOSITE failure. `redact everything` also passes the arm above, and it destroys the
            // sentence - QA-1851 measured an approver's mail turned into `chairs delivered on the —th,
            // —% advance`. A date and a person's name are not money and must survive. The VOUCHER
            // deliberately does not: `invoice_no` is money-class by this module's own
            // INVOICE_MONEY_FIELDS rule, so it is asserted as REDACTED rather than quietly ignored.
            ok("QA-2442: ...and the sentence survives - a date and a person's name are not money",
              !!row && has(/07-09-2026/) && has(/Prashant Kumar/),
              `over-redacted -> date:${has(/07-09-2026/)} name:${has(/Prashant Kumar/)} | ${String(row?.summary ?? "").slice(0, 120)}`);
            ok("QA-2442: ...while the voucher IS hidden, because invoice_no is money by this module's own rule",
              !!row && !has(/INV-2026-0456/),
              `the voucher survived for a reader without finance.view: ${String(row?.summary ?? "").slice(0, 120)}`);

            const richRow = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
              .find((r) => String(r._id) === String(rid2));
            ok("QA-2442: ...and the grant-holder still sees the figure, so this is a MASK and not a deletion",
              !!richRow && /445599/.test(JSON.stringify(richRow)),
              `a reader WITH finance.view lost it too - that is over-redaction wearing a fix's clothes`);

            // QA-2447 (checker, qa-2411 cycle 16; then reproduced ON PRODUCTION on -302) - THE
            // THIRD AND FOURTH HOUSE OF THIS ONE STRING. The queue was taught to mask a typed
            // figure and the BELL beside it was not: `src/lib/approvals.ts` built its notification
            // and its mail subject with the PAYLOAD-DRIVEN redactor alone, which can only hunt
            // figures the payload NAMES. A number a person types into a note is not a payload
            // value, so an Admin with no finance.view read this in their alert inbox on the live
            // system: `Cost entry Rs-- ... cash advance 445599 paid to vendor on 07-09-2026` - the
            // masked figure and the raw one in one sentence. QA-1850's recorded lesson, verbatim:
            // three consumers of a string fixed and the fourth missed.
            //
            // ASSERTED ON THE STORED STRING, not on one reader's copy, and that is deliberate. A
            // Notification row HAS NO READER - it is written once and read by whoever holds the
            // approver role - so the guarantee the product makes is about what was WRITTEN. Pinning
            // one reader's view would leave the guarantee untested the day the targeting changes.
            {
              const notifs = ((await req(admin, "GET", "/api/notifications?status=all")).data?.items ?? [])
                .filter((n) => String(n.entity_id) === String(rid2));
              const mailRows = ((await req(admin, "GET", "/api/test-email")).data?.log ?? [])
                .filter((m) => String(m.entity_id) === String(rid2));
              ok("QA-2447 [precondition] the bell and the mail both wrote a row for this request",
                notifs.length > 0 && mailRows.length > 0,
                `notifications=${notifs.length} mail=${mailRows.length} - with either at zero the arms below assert nothing`);

              // THE DETECTOR IS THE OTHER HALF OF THIS FINDING (QA-2449). The live probe that first
              // looked here asserted on a rupee sign followed by digits, found none because the
              // product had correctly masked THAT figure, and printed PASS while `445599` sat in the
              // payload it had just written to disk. A leak detector keyed to a currency symbol is
              // blind exactly where that symbol has been stripped. `bareFigures` hunts digit runs.
              const notifFigures = notifs.flatMap((n) => bareFigures(String(n.message ?? "")));
              const mailFigures = mailRows.flatMap((m) => bareFigures(String(m.subject ?? "")));
              ok("QA-2447: the approval notification carries no figure a person typed",
                notifFigures.length === 0,
                `leaked ${JSON.stringify(notifFigures)} in: ${notifs.map((n) => String(n.message ?? "")).join(" | ").slice(0, 200)}`);
              ok("QA-2447: ...and neither does the mail SUBJECT, which survives on a lock screen",
                mailFigures.length === 0,
                `leaked ${JSON.stringify(mailFigures)} in: ${mailRows.map((m) => String(m.subject ?? "")).join(" | ").slice(0, 200)}`);

              // The two arms that stop `redact it all` and `write nothing at all` from passing the
              // two above. Both of those show a reader zero figures, exactly like a correct fix.
              const notifText = notifs.map((n) => String(n.message ?? "")).join(" ");
              ok("QA-2447: ...and the sentence survives - the date and the person's name are not money",
                /07-09-2026/.test(notifText) && /Prashant Kumar/.test(notifText),
                `over-redacted -> date:${/07-09-2026/.test(notifText)} name:${/Prashant Kumar/.test(notifText)} | ${notifText.slice(0, 200)}`);
              ok("QA-2447: ...and the alert still says what is waiting, so this is a MASK and not a deleted bell",
                /Approval needed/.test(notifText) && notifText.length > 40,
                `the bell went quiet instead of going blind: ${JSON.stringify(notifText.slice(0, 120))}`);
            }
          }
        }

        // QA-2450 (live checker, measured on production -302), AND THE SECOND PLACE THIS PIN HAS
        // LIVED. The first version sat beside the QA-1828b payment-mode pin near the top of this
        // file, and a senior review proved it could not fail: `cost.post` is switched OFF at
        // line 167 for the direct-write assertions, so `requireApproval` returns null, the POST
        // takes the straight-to-ledger branch, and Mongoose's own schema enum throws a 400 with
        // the new door guard DELETED. It was the exact defect it was written to prevent - and
        // this file already carries that lesson two hundred lines away, at the QA-2010 comment.
        //
        // Here the rule is ON - the request above parked with 202 - so this is the real
        // production shape: a submitter whose cost PARKS. Asserted on the GUARANTEE and not on
        // the status code: the refusal must leave NOTHING behind, because the defect was never
        // the 400, it was the Pending request nobody could ever say yes to.
        const qa2450 = `qa2450-${stamp}`;
        const badModeParked = await req(ops, "POST", "/api/costs", baseEntry({
          category: normal._id, payment_mode: "Bank Transfer", note: qa2450,
        }));
        ok("QA-2450: with the approval rule ON, the parking door refuses an unlisted payment mode",
          badModeParked.status === 400,
          `got ${badModeParked.status} - 202 means it parked a request that can only ever be rejected`);
        const ledger2450 = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
          .filter((c) => String(c.note ?? "").includes(qa2450));
        const queued2450 = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
          .filter((a) => JSON.stringify(a).includes(qa2450));
        ok("QA-2450: ...and it left nothing behind - no ledger row, and no Pending request to strand an approver",
          ledger2450.length === 0 && queued2450.length === 0,
          JSON.stringify({ ledger: ledger2450.length, parked: queued2450.length }));
      }      if (cost) {
        const missingRef = await req(admin, "PATCH", `/api/costs/${cost._id}`, { mark_paid: true, payment_mode: "UPI", vendor_payee: `Partial vendor ${stamp}` });
        ok("outgoing payment: Payment Done cannot be recorded without a reference", missingRef.status === 400, `got ${missingRef.status}`);
        const paid = await req(admin, "PATCH", `/api/costs/${cost._id}`, {
          mark_paid: true, paid_on: "2026-09-08", payment_ref: `UTR-${stamp}`,
          payment_mode: "UPI", vendor_payee: `Partial vendor ${stamp}`,
        });
        ok("outgoing payment: Accounts records Payment Done with date, reference and payee", paid.status === 200, `got ${paid.status}`);
        const paidBack = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).find((c) => String(c._id) === String(cost._id));
        ok("outgoing payment: paid state and reference read back from the ledger",
          paidBack?.payment_status === "Paid" && paidBack?.payment_ref === `UTR-${stamp}` && String(paidBack?.paid_on ?? "").startsWith("2026-09-08"),
          JSON.stringify(paidBack ? { status: paidBack.payment_status, ref: paidBack.payment_ref, on: paidBack.paid_on } : null));

        const XLSX = await import("xlsx");
        const exported = await fetch(BASE + "/api/reports/costs/export", { headers: { cookie: admin } });
        ok("finance export parity [precondition]: the cost workbook downloads", exported.status === 200, `got ${exported.status}`);
        if (exported.status === 200) {
          const wb = XLSX.read(new Uint8Array(await exported.arrayBuffer()), { type: "array" });
          const rows = XLSX.utils.sheet_to_json(wb.Sheets["cost entry register"] ?? {}, { defval: null });
          const row = rows.find((r) => String(r["Payment reference"] ?? "") === `UTR-${stamp}`);
          ok("finance export parity: requested amount, payment status/date/reference reach the workbook together",
            !!row && Number(row["Requested amount"]) === 1000 && row["Payment status"] === "Paid"
              && String(row["Paid on"] ?? "").startsWith("2026-09-08") && row["Payment reference"] === `UTR-${stamp}`,
            JSON.stringify(row ?? null));
        }
      }
    }
  }
}

// A pre-approval policy can bypass a human decision, so finance.view is insufficient to author
// one. Exercise the same PATCH as an ungranted Admin, a view-only Admin, and an approver.
{
  const policyHead = await req(admin, "POST", "/api/master-lists/cost-categories", {
    name: `ZZ Policy Auth ${stamp}`, description: "policy authorization pin",
  });
  const policyId = policyHead.data?.item?._id;
  ok("pre-approval policy auth [precondition]: a neutral cost head exists", policyHead.status === 201 && !!policyId, `got ${policyHead.status}`);

  const makeAdmin = async (tag, grants) => {
    const email = `zz.policy.${tag}.${stamp}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", {
      name: `Policy ${tag} ${stamp}`, email, password: PW, role: "Admin", can_edit: true, location_scope: [],
    });
    if (made.data?.item?._id && grants.length) {
      await req(admin, "PATCH", `/api/users/${made.data.item._id}`, { extra_permissions: grants });
    }
    return { made, cookie: await login(email, PW) };
  };
  const ungranted = await makeAdmin("none", []);
  const viewOnly = await makeAdmin("view", ["finance.view"]);
  ok("pre-approval policy auth [precondition]: ungranted and finance.view-only Admins sign in",
    ungranted.made.status === 201 && !!ungranted.cookie && viewOnly.made.status === 201 && !!viewOnly.cookie);

  if (policyId && ungranted.cookie && viewOnly.cookie) {
    const fields = [
      ["pre_approved", true],
      ["pre_approved_amount", 50],
      ["pre_approved_unit", "Per billable passed"],
      ["pre_approved_min_billable", 30],
      ["pre_approved_basis", "Rs 50 per billable passed"],
    ];
    for (const [cookie, label] of [[ungranted.cookie, "ungranted Admin"], [viewOnly.cookie, "finance.view-only Admin"]]) {
      const attempts = await Promise.all(fields.map(([field, value]) =>
        req(cookie, "PATCH", `/api/master-lists/cost-categories/${policyId}`, { [field]: value })));
      ok(`pre-approval policy auth: ${label} cannot change any bypass-policy field`,
        attempts.every((r) => r.status === 403),
        JSON.stringify(attempts.map((r) => r.status)));
    }
    const allowed = await req(admin, "PATCH", `/api/master-lists/cost-categories/${policyId}`, {
      pre_approved: true, pre_approved_amount: 50, pre_approved_unit: "Per billable passed",
      pre_approved_min_billable: 30, pre_approved_basis: "Rs 50 per billable passed",
    });
    ok("pre-approval policy auth: finance.approve can author the full structured policy",
      allowed.status === 200 && allowed.data?.item?.pre_approved === true
        && allowed.data?.item?.pre_approved_amount === 50
        && allowed.data?.item?.pre_approved_unit === "Per billable passed"
        && allowed.data?.item?.pre_approved_min_billable === 30,
      `got ${allowed.status} ${JSON.stringify(allowed.data ?? {}).slice(0, 220)}`);
  }
}

// ------------------------------------------------ item 7: a missing head is a queue
{
  const proposed = proposedHeadForMine;
  const catsBefore = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []).length;
  const costsBefore = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).length;

  // QA-1977 (Umesh, 2026-10-06): *"admin bnaate wqt bnaa lee, approve baad mai koi aur krengee like
  // new add krr paay but approve nhi  add mens not appproved"*. This block used to switch the
  // costcategory.create rule ON first, because without one the route refused with 409 - and that
  // refusal is exactly what Manish hit. The contract now: the head is created AT ONCE, flagged not
  // approved; the entry goes through cost.post like any other entry; an approver signs the head off
  // later. So the rule is switched OFF here ON PURPOSE - the point is that no rule has to exist.
  const catRuleOff = await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: false, approver_role: "Admin" });
  const postRuleOn = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  ok("QA-1977 [precondition]: NO approval rule for new cost heads, cost.post approval ON",
    catRuleOff.status === 200 && postRuleOn.status === 200, `cat=${catRuleOff.status} post=${postRuleOn.status}`);

  const q = await req(ops, "POST", "/api/costs", { ...baseEntry(), new_subhead: proposed });
  ok("QA-1977: a non-Admin naming a head that does not exist is NOT refused (no 409) - the entry parks on cost.post",
    q.status === 202, `got ${q.status} ${JSON.stringify(q.data).slice(0, 160)}`);
  const rawHead = await rawCategories.findOne({ name: proposed });
  ok("QA-1977: ...the head EXISTS at once - active, selectable, NOT staged, flagged approval_status Pending",
    !!rawHead && rawHead.active === true && rawHead.approval_status === "Pending" && !rawHead.staged_by_approval,
    JSON.stringify(rawHead ? { active: rawHead.active, approval_status: rawHead.approval_status, staged: rawHead.staged_by_approval } : null));
  const parkedId = q.data?.item?._id && ObjectId.isValid(String(q.data.item._id)) ? new ObjectId(String(q.data.item._id)) : null;
  const costReq = parkedId ? await rawApprovals.findOne({ _id: parkedId }) : null;
  ok("QA-1977: ...the entry itself is an ordinary Pending cost.post request filed under that head",
    costReq?.action === "cost.post" && costReq?.status === "Pending" && !!rawHead && String(costReq?.payload?.category) === String(rawHead._id),
    JSON.stringify(costReq ? { action: costReq.action, status: costReq.status, category: costReq.payload?.category } : null));
  const costsMid = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).length;
  ok("QA-1977: ...and no ledger row is written before cost.post is decided",
    costsMid === costsBefore, `costs ${costsBefore}->${costsMid}`);
  const headReq = rawHead ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: rawHead._id }) : null;
  ok("QA-1977: ...a request to approve the HEAD always exists, even with no rule - Admin approves, Operations initiated",
    headReq?.status === "Pending" && headReq?.approver_role === "Admin" && headReq?.payload?.kind === "head-approval"
      && String(headReq?.initiator) === String(opsUserRow?._id) && String(rawHead?.approval_request) === String(headReq?._id),
    JSON.stringify(headReq ? { status: headReq.status, role: headReq.approver_role, kind: headReq.payload?.kind, initiator: String(headReq.initiator), link: String(rawHead?.approval_request) } : null));

  const ownUnknownHead = ((await req(ops, "GET", "/api/approvals?mine=1")).data?.items ?? [])
    .find((r) => String(r._id) === String(headReq?._id));
  // QA-2488: this required the summary to contain the proposed head name VERBATIM, and that name
  // embeds `Date.now().toString(36)`. Base 36 mixes letters and digits, so some clock values give it
  // a run of 3+ consecutive digits - and -303 deliberately redacts every such run on an approval for
  // a reader without finance.view, which `ops` is. So the pin passed or failed on the millisecond the
  // suite happened to start. Measured over 200,000 consecutive second-values: 10,901 carry such a
  // run, 5.5%. It went red on the cycle-18 wall and green on the one an hour earlier, with identical
  // product code; the only difference between the two runs was the clock.
  //
  // THE REPAIR IS NOT TO ASSERT LESS. The redaction is a DECIDED contract - -303's own public note
  // discloses that a number typed into the text is hidden along with the money - so it is asserted AS
  // the contract, keyed on the input. The un-redactable part of the name must always survive, and the
  // full name must survive exactly when there was no digit run to take. Both arms are now green on
  // every clock value and red if the masker's behaviour ever changes in either direction.
  const stampHasDigitRun = /\d{3,}/.test(proposed);
  const summaryText = String(ownUnknownHead?.summary ?? "");
  ok("My submissions: the new-head request is returned beside ordinary cost.post requests",
    ownUnknownHead?.action === "costcategory.create" && summaryText.includes("ZZ Proposed"),
    JSON.stringify(ownUnknownHead ? { action: ownUnknownHead.action, summary: ownUnknownHead.summary } : null));
  ok("QA-2488: ...and the masker treats that head name EXACTLY as -303 says - every 3+ digit run taken, nothing else",
    stampHasDigitRun ? !summaryText.includes(proposed) : summaryText.includes(proposed),
    `proposed=${proposed} hasDigitRun=${stampHasDigitRun} summary=${summaryText.slice(0, 130)}`);

  if (headReq && rawHead && costReq) {
    const selfDecide = await req(ops, "POST", `/api/approvals/${headReq._id}`, { decision: "Approved", note: "my own head" });
    ok("QA-1977: Operations, who named the head, cannot approve it (permission gates)", selfDecide.status === 403, `got ${selfDecide.status}`);
    const otherHead = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
      .find((c) => String(c._id) !== String(rawHead._id) && c.active !== false);
    const remap = otherHead
      ? await req(admin, "POST", `/api/approvals/${headReq._id}`, { decision: "Approved", note: "remap", map_to_category: otherHead._id })
      : { status: -1 };
    const afterRemap = await rawApprovals.findOne({ _id: headReq._id });
    ok("QA-1977: a head-approval cannot be remapped (entries already point at the head) - 400, still Pending",
      remap.status === 400 && afterRemap?.status === "Pending", `got ${remap.status}, request ${afterRemap?.status}`);
    const approvedHead = await req(admin, "POST", `/api/approvals/${headReq._id}`, { decision: "Approved", note: "pin", seen_cap: await seenCap(headReq) });
    const headAfter = await rawCategories.findOne({ _id: rawHead._id });
    ok("QA-1977: an Admin approving the head flips it to Approved",
      approvedHead.status === 200 && headAfter?.approval_status === "Approved",
      `got ${approvedHead.status} ${JSON.stringify(approvedHead.data ?? {}).slice(0, 160)} flag=${headAfter?.approval_status}`);
    const costReqAfter = await rawApprovals.findOne({ _id: costReq._id });
    const costsAfterHead = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).length;
    ok("QA-1977: ...and does NOT decide the cost entry - that stays with cost.post",
      costReqAfter?.status === "Pending" && costsAfterHead === costsBefore,
      `cost request ${costReqAfter?.status}, costs ${costsBefore}->${costsAfterHead}`);
    const decidedCost = await req(admin, "POST", `/api/approvals/${costReq._id}`, { decision: "Approved", note: "pin" });
    const costsAfter = ((await req(admin, "GET", "/api/costs")).data?.items ?? []);
    ok("QA-1977: approving the cost files it in the ledger under the new head, like any cost.post",
      decidedCost.status === 200 && costsAfter.some((c) => String(c.category?._id ?? c.category) === String(rawHead._id)),
      `got ${decidedCost.status}, ${costsAfter.length} entries`);
  }

  // The old whole-entry shape (one costcategory.create request carrying the full entry) can still be
  // sitting Pending in production - the rule has been ON there since 2026-09-14. Its replay must keep
  // working, so the "both writes in one decision" pins move onto a request of that OLD shape.
  // Explicit legacy requests in this isolated DB must not use mapping or new-parent staging to
  // bypass the selected head's or parent's current sign-off. Successful replay pins remain below.
  for (const status of ["Pending", "Rejected"]) {
    const blockedHead = new ObjectId();
    const approvedChild = new ObjectId();
    await rawCategories.insertMany([
      { _id: blockedHead, name: `ZZ Legacy Guard ${status} Head ${stamp}`, active: true, approval_status: status,
        createdAt: new Date(), updatedAt: new Date() },
      { _id: approvedChild, name: `ZZ Legacy Guard ${status} Child ${stamp}`, active: true,
        parent: blockedHead, approval_status: "Approved", createdAt: new Date(), updatedAt: new Date() },
    ]);
    for (const [path, mappedCategory, newParent] of [
      ["mapped selected head", blockedHead, null],
      ["mapped subhead with unapproved parent", approvedChild, null],
      ["new subhead with unapproved parent", null, blockedHead],
    ]) {
      const proposedName = `ZZ Legacy Refused ${status} ${path} ${stamp}`;
      const parked = await parkLegacyHeadRequest({ ...baseEntry({ amount: 503, note: `${stamp}-legacy-guard-${status}-${path}` }),
        new_subhead: proposedName, ...(newParent ? { new_head_parent: String(newParent) } : {}) });
      const requestId = new ObjectId(parked.data.item._id);
      const requestBefore = await rawApprovals.findOne({ _id: requestId });
      const targetBefore = await rawCategories.find({ _id: { $in: [blockedHead, approvedChild] } }).sort({ _id: 1 }).toArray();
      ok(`legacy guard [precondition]: ${status} ${path} has a whole-entry Pending request and explicit target sign-off states`,
        requestBefore?.action === "costcategory.create" && requestBefore?.status === "Pending"
          && !requestBefore?.payload?.kind && requestBefore?.payload?.amount === 503
          && targetBefore.find((head) => head._id.equals(blockedHead))?.approval_status === status
          && targetBefore.find((head) => head._id.equals(approvedChild))?.approval_status === "Approved");
      const [costCountBefore, categoryCountBefore, auditCountBefore] = await Promise.all([
        rawCosts.countDocuments({}), rawCategories.countDocuments({}), rawAudits.countDocuments({}),
      ]);
      const refused = await req(admin, "POST", `/api/approvals/${requestId}`,
        { decision: "Approved", note: "legacy guard must refuse before effects",
          ...(mappedCategory ? { map_to_category: String(mappedCategory) } : {}) });
      const [requestAfter, targetAfter, costCountAfter, categoryCountAfter, auditCountAfter, ownedCostCount, proposedHead] = await Promise.all([
        rawApprovals.findOne({ _id: requestId }),
        rawCategories.find({ _id: { $in: [blockedHead, approvedChild] } }).sort({ _id: 1 }).toArray(),
        rawCosts.countDocuments({}), rawCategories.countDocuments({}), rawAudits.countDocuments({}),
        rawCosts.countDocuments({ $or: [{ _id: requestId }, { approval_request: requestId }] }),
        rawCategories.findOne({ $or: [{ _id: requestId }, { name: proposedName }] }),
      ]);
      ok(`legacy guard: ${status} ${path} approval is refused (409), remains Pending, and writes no cost, category or audit effect`,
        refused.status === 409 && requestAfter?.status === "Pending"
          && JSON.stringify(requestAfter?.payload) === JSON.stringify(requestBefore?.payload)
          && JSON.stringify(targetAfter) === JSON.stringify(targetBefore)
          && costCountAfter === costCountBefore && categoryCountAfter === categoryCountBefore
          && auditCountAfter === auditCountBefore && ownedCostCount === 0 && !proposedHead,
        JSON.stringify({ status: refused.status, request: requestAfter?.status,
          costs: costCountAfter - costCountBefore, categories: categoryCountAfter - categoryCountBefore,
          audits: auditCountAfter - auditCountBefore, ownedCostCount, proposedHead: !!proposedHead }));
    }
  }
  const legacyName = `ZZ Legacy ${stamp}`;
  const lq = await parkLegacyHeadRequest({ ...baseEntry({ amount: 502 }), new_subhead: legacyName });
  const ld = await req(admin, "POST", `/api/approvals/${lq.data.item._id}`, { decision: "Approved", note: "pin" });
  ok("QA-1828c (old request shape): approving it still does BOTH writes in one decision", ld.status === 200, `got ${ld.status} ${JSON.stringify(ld.data ?? {}).slice(0, 160)}`);
  const legacyCats = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []);
  const legacyHead = legacyCats.find((x) => x.name === legacyName);
  ok("QA-1828c (old request shape): ...the head now exists", !!legacyHead, `${legacyCats.length} heads`);
  ok("QA-1828c (old request shape): ...and the cost entry is in the ledger, filed under it",
    !!legacyHead && ((await req(admin, "GET", "/api/costs")).data?.items ?? []).some((c) => String(c.category?._id ?? c.category) === String(legacyHead._id)),
    `head ${legacyHead?._id}`);

  // The CEO's OTHER option - *"एप्रोप्रियेट हेड सब हेड में डाल पाएं"*. Approving with a mapping
  // must file the cost under the existing head and create NOTHING.
  const mapTarget = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])[0];
  const q2 = await parkLegacyHeadRequest({ ...baseEntry({ amount: 321 }), new_subhead: `ZZ Never ${stamp}` });
  const catsBeforeMap = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []).length;
  if (q2.data?.item?._id && mapTarget) {
    const mapped = await req(admin, "POST", `/api/approvals/${q2.data.item._id}`, { decision: "Approved", note: "file it here", map_to_category: mapTarget._id });
    ok("QA-1828c: approving WITH a mapping is accepted", mapped.status === 200, `got ${mapped.status}`);
    const catsAfterMap = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []);
    ok("QA-1828c: ...and it creates NO new head - the proposed name never appears",
      catsAfterMap.length === catsBeforeMap && !catsAfterMap.some((c) => c.name === `ZZ Never ${stamp}`),
      `${catsBeforeMap} -> ${catsAfterMap.length}`);
    const filed = ((await req(admin, "GET", "/api/costs")).data?.items ?? []).find((c) => c.amount === 321);
    ok("QA-1828c: ...and the cost is filed under the head the approver chose",
      !!filed && String(filed.category?._id ?? filed.category) === String(mapTarget._id),
      JSON.stringify(filed ? { cat: filed.category?.name } : null));
  }

  // Umesh, 2026-10-06: Admin-created heads also start Pending and need a second approver.
  // Scope every cardinality to this head: the global status=all list is capped at 100.
  const inlineName = `ZZ Inline ${stamp}`;
  const inline = await req(admin, "POST", "/api/costs", { ...baseEntry({ amount: 654 }), new_subhead: inlineName });
  const inlineHead = await rawCategories.findOne({ name: inlineName });
  const inlineHeadId = inlineHead?._id ?? new ObjectId();
  const inlineAdmin = await rawUsers.findOne({ email: "admin@vidysea.com" }, { projection: { _id: 1 } });
  const inlineCostRequests = await rawApprovals.find({
    action: "cost.post", initiator: inlineAdmin?._id ?? new ObjectId(), "payload.category": String(inlineHeadId),
  }).toArray();
  const inlineLedgerCount = await rawCosts.countDocuments({ category: inlineHeadId });
  ok("QA-1828c: an Admin's cost still goes through the cost.post queue like everyone else's",
    inline.status === 202 && inline.data?.queued === true && inlineCostRequests.length === 1
      && inlineCostRequests[0].status === "Pending"
      && String(inlineCostRequests[0]._id) === String(inline.data?.item?._id)
      && Number(inlineCostRequests[0].payload?.amount) === 654 && inlineLedgerCount === 0,
    JSON.stringify({ status: inline.status, costs: inlineLedgerCount,
      requests: inlineCostRequests.map((r) => ({ id: r._id, status: r.status })) }));
  const inlineCats = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []);
  // DELIBERATE CONTRACT CHANGE (Umesh, 2026-10-06 ~22:00, "Admin heads also wait"): these two pins
  // used to assert that an Admin's head needed no approval because the Admin "is the evaluator". The
  // owner reversed that: whoever creates a head, a SECOND finance approver signs it off.
  ok("QA-1828c: ...the HEAD they named exists straight away (selectable) but marked not approved",
    inlineHead?.active === true && inlineHead.approval_status === "Pending"
      && inlineCats.some((c) => String(c._id) === String(inlineHeadId) && c.name === inlineName && c.approval_status === "Pending"),
    JSON.stringify(inlineCats.find((c) => c.name === inlineName) ?? null));
  const inlineHeadRequests = await rawApprovals.find({
    action: "costcategory.create", entity_id: inlineHeadId,
    "payload.kind": "head-approval", "payload.category": String(inlineHeadId),
  }).toArray();
  ok("QA-1828c: ...and exactly one head-approval request was raised for it - an Admin's head waits too",
    inlineHeadRequests.length === 1 && inlineHeadRequests[0].status === "Pending"
      && String(inlineHeadRequests[0].initiator) === String(inlineAdmin?._id)
      && String(inlineHeadRequests[0]._id) === String(inlineHead?.approval_request),
    JSON.stringify({ head: inlineHeadId, linkedRequest: inlineHead?.approval_request,
      requests: inlineHeadRequests.map((r) => ({ id: r._id, status: r.status, initiator: r.initiator })) }));
}


// ------------------------------------------------ QA-1977: the rest of the contract
{
  const n = `ZZ Unapproved ${stamp}`;
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // With the rule ON, the shape is the SAME - not the old whole-entry park.
  const onCat = await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: true, approver_role: "Admin" });
  const onPost = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  ok("QA-1977 [precondition]: costcategory.create rule ON, cost.post ON", onCat.status === 200 && onPost.status === 200, `cat=${onCat.status} post=${onPost.status}`);
  const a = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 211 }), new_subhead: n });
  const headA = await rawCategories.findOne({ name: n });
  const reqsA = headA ? await rawApprovals.find({ action: "costcategory.create", entity_id: headA._id }).toArray() : [];
  ok("QA-1977: with the costcategory.create rule ON the behaviour is the same - head created Pending, one head request, entry on cost.post",
    a.status === 202 && headA?.approval_status === "Pending" && reqsA.length === 1 && reqsA[0].payload?.kind === "head-approval",
    `got ${a.status} flag=${headA?.approval_status} headRequests=${reqsA.length} ${JSON.stringify(a.data ?? {}).slice(0, 120)}`);

  const b = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 212 }), new_subhead: n.toUpperCase() });
  const same = await rawCategories.find({ name: { $regex: `^${reEsc(n)}$`, $options: "i" } }).toArray();
  const reqsB = headA ? await rawApprovals.countDocuments({ action: "costcategory.create", entity_id: headA._id }) : -1;
  ok("QA-1977: naming the same unapproved head again (any case) reuses it - still one head, one head request",
    b.status === 202 && same.length === 1 && reqsB === 1, `got ${b.status} heads=${same.length} headRequests=${reqsB}`);

  const adminList = (await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
  const opsList = (await req(ops, "GET", "/api/master-lists/cost-categories")).data?.items ?? [];
  const inAdmin = adminList.find((c) => String(c._id) === String(headA?._id));
  const inOps = opsList.find((c) => String(c._id) === String(headA?._id));
  ok("QA-1977: the cost-head list returns it flagged Pending - to Admin AND to Operations (it stays selectable)",
    inAdmin?.approval_status === "Pending" && inOps?.approval_status === "Pending",
    `admin=${inAdmin?.approval_status} ops=${inOps?.approval_status}`);

  const legacyId = new ObjectId();
  await rawCategories.insertOne({ _id: legacyId, name: `ZZ Old Head ${stamp}`, active: true, createdAt: new Date(), updatedAt: new Date() });
  qa1977Ui.legacyId = String(legacyId);
  const legacyListed = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []).find((c) => String(c._id) === String(legacyId));
  ok("QA-1977: a head written before this change (no flag at all) reads as approved - no flag, no migration",
    !!legacyListed && legacyListed.approval_status === undefined, JSON.stringify(legacyListed ?? null));

  const adminName = `ZZ AdminMade ${stamp}`;
  const c = await req(admin, "POST", "/api/costs", { ...baseEntry({ amount: 213 }), new_subhead: adminName });
  const headC = await rawCategories.findOne({ name: adminName });
  const reqsC = headC ? await rawApprovals.countDocuments({ action: "costcategory.create", entity_id: headC._id }) : -1;
  // DELIBERATE CONTRACT CHANGE (Umesh, 2026-10-06 ~22:00): this pin asserted "an Admin's head is
  // approved at once". It now asserts the opposite - "Admin heads also wait".
  ok("QA-1977 (owner 22:00): a head an Admin names on the cost form starts NOT approved - flag Pending, one head request",
    [201, 202].includes(c.status) && !!headC && headC.approval_status === "Pending" && headC.active === true && reqsC === 1,
    `got ${c.status} head=${!!headC} flag=${headC?.approval_status} headRequests=${reqsC}`);

  // REJECT: the new API must refuse approval replay under this Pending head. Separately seed an
  // explicitly historical Approved liability in this isolated DB: rejecting the head must preserve it.
  if (headA && reqsA[0]) {
    const catIn = { $in: [String(headA._id), headA._id] };
    const costReqA = await rawApprovals.findOne({ action: "cost.post", status: "Pending", "payload.category": catIn });
    const replayAttempt = costReqA ? await req(admin, "POST", `/api/approvals/${costReqA._id}`, { decision: "Approved", note: "pin" }) : { status: -1 };
    const refusedLedgerCount = await rawCosts.countDocuments({ category: headA._id });
    const pendingCostAfterReplay = costReqA ? await rawApprovals.findOne({ _id: costReqA._id }) : null;
    ok("QA-1977: approval replay under a Pending head is refused (409), keeps its request Pending, and writes no ledger or reservation row",
      replayAttempt.status === 409 && pendingCostAfterReplay?.status === "Pending" && refusedLedgerCount === 0,
      JSON.stringify({ status: replayAttempt.status, request: pendingCostAfterReplay?.status, ledger: refusedLedgerCount }));
    const historicalCostId = new ObjectId();
    const historicalApprovalId = new ObjectId();
    const historicalWhen = new Date("2026-09-07T09:00:00.000Z");
    const historicalNote = `QA-1977 historical approved ledger fixture ${stamp}`;
    const historicalPayload = baseEntry({ category: String(headA._id), amount: 216, note: historicalNote });
    const historicalApprover = await rawUsers.findOne({ email: "admin@vidysea.com" });
    await rawApprovals.insertOne({
      _id: historicalApprovalId, action: "cost.post", entity: "CostEntry", entity_id: historicalCostId,
      summary: `Historical approved cost fixture under ${headA.name}`, payload: historicalPayload,
      location: new ObjectId(String(anyLoc)), initiator: opsUserRow?._id,
      approver_role: "Admin", approver_users: [], status: "Approved",
      decided_by: historicalApprover?._id, decided_at: historicalWhen, approved_amount: 216,
      decision_note: "Isolated legacy fixture: approval predates the head safeguard.",
      createdAt: historicalWhen, updatedAt: historicalWhen,
    });
    await rawCosts.insertOne({
      _id: historicalCostId, ...historicalPayload, entry_date: new Date("2026-09-07"),
      location: new ObjectId(String(anyLoc)), category: headA._id, entered_by: opsUserRow?._id,
      approval_request: historicalApprovalId, payment_status: "Payment Pending",
      reservation_state: "Applied", pre_approved_applied: false,
      createdAt: historicalWhen, updatedAt: historicalWhen,
    });
    const filedBefore = await rawCosts.countDocuments({ category: headA._id });
    const historicalApproval = await rawApprovals.findOne({ _id: historicalApprovalId });
    const headBeforeRejection = await rawCategories.findOne({ _id: headA._id });
    ok("QA-1977 [precondition]: one explicitly historical Approved liability exists while the head is Pending",
      filedBefore === 1 && !!opsUserRow?._id && !!historicalApprover?._id
        && historicalApproval?.status === "Approved" && headBeforeRejection?.approval_status === "Pending",
      JSON.stringify({ filed: filedBefore, approval: historicalApproval?.status, head: headBeforeRejection?.approval_status }));
    const rejected = await req(admin, "POST", `/api/approvals/${reqsA[0]._id}`, { decision: "Rejected", note: "not a real head" });
    const headAfter = await rawCategories.findOne({ _id: headA._id });
    const filedAfter = await rawCosts.countDocuments({ category: headA._id });
    ok("QA-1977: rejecting a head flags it Rejected and keeps it (active) - it does not delete it",
      rejected.status === 200 && headAfter?.approval_status === "Rejected" && headAfter?.active === true,
      `got ${rejected.status} ${JSON.stringify(rejected.data ?? {}).slice(0, 120)} flag=${headAfter?.approval_status} active=${headAfter?.active}`);
    const historicalAfter = await rawCosts.findOne({ _id: historicalCostId });
    ok("QA-1977: ...and NO cost entry filed under it is deleted or moved",
      filedAfter === filedBefore && String(historicalAfter?.category) === String(headA._id)
        && historicalAfter?.amount === 216 && String(historicalAfter?.approval_request) === String(historicalApprovalId),
      `filed ${filedBefore}->${filedAfter} preserved=${!!historicalAfter}`);
  } else {
    ok("QA-1977 [precondition]: the reject arms had a Pending head and its request to work on", false, `head=${!!headA} headRequests=${reqsA.length}`);
  }

  // Senior review: the Operations 403 above is earned by permission gates in FRONT of the
  // self-approval rule, so it cannot prove that rule. This arm reaches it: a head-only request whose
  // initiator is the Admin deciding it, left UNLINKED on the head (the shape a post that died before
  // writing the link leaves behind), so the same arm also proves an unlinked head can still be decided.
  {
    const adminRow = await rawUsers.findOne({ email: "admin@vidysea.com" });
    const selfHeadId = new ObjectId();
    const selfReqId = new ObjectId();
    const selfName = `ZZ SelfHead ${stamp}`;
    await rawCategories.insertOne({ _id: selfHeadId, name: selfName, active: true, approval_status: "Pending", createdAt: new Date(), updatedAt: new Date() });
    await rawApprovals.insertOne({
      _id: selfReqId, action: "costcategory.create", entity: "CostCategory", entity_id: selfHeadId,
      summary: `New cost head "${selfName}" added by Admin — not approved yet`,
      payload: { kind: "head-approval", category: String(selfHeadId), name: selfName },
      initiator: adminRow?._id, approver_role: "Admin", approver_users: [], status: "Pending",
      createdAt: new Date(), updatedAt: new Date(),
    });
    const own = await req(admin, "POST", `/api/approvals/${selfReqId}`, { decision: "Approved", note: "my own" });
    ok("QA-1977: whoever raised a head request cannot approve it - refused by the self-approval rule itself",
      own.status === 403 && /cannot approve your own request/i.test(String(own.data?.error ?? "")),
      `got ${own.status} ${JSON.stringify(own.data ?? {}).slice(0, 160)}`);
    const amt = await req(admin, "POST", `/api/approvals/${selfReqId}`, { decision: "Approved", note: "x", approved_amount: 5 });
    ok("QA-1977: a head-only request carries no amount, so a partial amount is refused (400)", amt.status === 400, `got ${amt.status}`);
    await rawApprovals.updateOne({ _id: selfReqId }, { $set: { initiator: opsUserRow?._id } });
    const ok2 = await req(admin, "POST", `/api/approvals/${selfReqId}`, { decision: "Approved", note: "pin", seen_cap: { amount: null, unit: "Fixed amount", min_billable: 0, basis: null } });
    const selfAfter = await rawCategories.findOne({ _id: selfHeadId });
    ok("QA-1977: a head the request never got linked to can still be approved by it (and is linked on the way)",
      ok2.status === 200 && selfAfter?.approval_status === "Approved" && String(selfAfter?.approval_request) === String(selfReqId),
      `got ${ok2.status} flag=${selfAfter?.approval_status} link=${selfAfter?.approval_request}`);
  }

  // Head sign-off is mandatory even with cost.post approval OFF: the proposed cost stays queued,
  // and neither a ledger write nor a formula reservation may bypass the Pending head.
  {
    const offName = `ZZ PostOff ${stamp}`;
    const offPost = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
    const r = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 215 }), new_subhead: offName });
    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    const h = await rawCategories.findOne({ name: offName });
    const hr = h ? await rawApprovals.countDocuments({ action: "costcategory.create", entity_id: h._id }) : -1;
    const filed = h ? await rawCosts.countDocuments({ category: h._id }) : -1;
    const parked = h ? await rawApprovals.countDocuments({ action: "cost.post", status: "Pending",
      "payload.category": { $in: [String(h._id), h._id] } }) : -1;
    ok("QA-1977: with cost.post approval OFF a new Pending head still queues one cost request (202) and writes no ledger or reservation row",
      offPost.status === 200 && r.status === 202 && r.data?.queued === true
        && h?.approval_status === "Pending" && hr === 1 && parked === 1 && filed === 0,
      `got ${r.status} flag=${h?.approval_status} headRequests=${hr} costRequests=${parked} filed=${filed} ${JSON.stringify(r.data ?? {}).slice(0, 120)}`);
  }

  // One head left Pending on purpose, for the browser block to look at.
  const ui = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 214 }), new_subhead: qa1977Ui.pendingName });
  const uiHead = await rawCategories.findOne({ name: qa1977Ui.pendingName });
  if (ui.status === 202 && uiHead?.approval_status === "Pending") qa1977Ui.pendingId = String(uiHead._id);
}

// ------------------------------------- the asymmetry this unit was most exposed to
// A CostEntry is built in two places - the direct write and the approval replay - and the inbound
// payload was never filtered, so a new field reaches the queue for free and is dropped on the way
// out unless it is named. That would make an entry's CONTENTS depend on whether the cost.post rule
// happened to be enabled, which is invisible to every other assertion here.
{
  const cat = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []).find((c) => !c.pre_approved);
  const payload = baseEntry({ category: cat?._id, amount: 111, vendor_payee: `Both ${stamp}`, voucher_no: `B-${stamp}`, payment_mode: "Cheque" });
  const parked = await req(ops, "POST", "/api/costs", payload);
  ok("QA-1828b [precondition] with the rule ON, an ordinary entry parks", parked.status === 202, `got ${parked.status}`);
  if (parked.data?.item?._id) {
    const decided = await req(admin, "POST", `/api/approvals/${parked.data.item._id}`, { decision: "Approved", note: "pin" });
    // The first run reported only "not found", which describes the SEARCH and not the world - the
    // approval could have been refused and the pin would have said the same thing. Assert the
    // decision landed, then look for what it should have written.
    ok("QA-1828b [precondition] the parked entry is approved, so there is a replay to inspect",
      decided.status === 200, `got ${decided.status} ${JSON.stringify(decided.data?.error ?? "").slice(0, 90)}`);
    const ledger = (await req(admin, "GET", "/api/costs")).data?.items ?? [];
    const viaQueue = ledger.find((c) => String(c.voucher_no ?? "") === `B-${stamp}`);
    ok("QA-1828b: an entry written by the APPROVAL REPLAY carries the same fields as a direct write",
      !!viaQueue && viaQueue.vendor_payee === `Both ${stamp}` && viaQueue.payment_mode === "Cheque",
      viaQueue ? JSON.stringify({ v: viaQueue.vendor_payee, m: viaQueue.payment_mode })
        : `no ledger row carries voucher B-${stamp}; ${ledger.length} rows, amounts ${ledger.slice(0, 5).map((c) => c.amount).join(",")}`);
  }
}

// Two authorized approvers can click together. The Pending compare-and-swap must make exactly
// one the winner, and the unique approval_request link must leave exactly one ledger effect.
{
  const email = `zz.approver.race.${stamp}@vidysea-test.local`;
  const made = await req(admin, "POST", "/api/users", {
    name: `Approval Race ${stamp}`, email, password: PW, role: "Admin", can_edit: true, location_scope: [],
  });
  if (made.data?.item?._id) {
    await req(admin, "PATCH", `/api/users/${made.data.item._id}`, { extra_permissions: ["finance.view", "finance.approve"] });
  }
  const peer = await login(email, PW);
  const normal = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  const parked = normal ? await req(ops, "POST", "/api/costs", baseEntry({
    category: normal._id, amount: 654, note: `approval race ${stamp}`,
  })) : { status: 0, data: {} };
  const requestId = parked.data?.item?._id;
  ok("approval race [precondition]: a second authorized approver and one pending cost exist",
    made.status === 201 && !!peer && parked.status === 202 && !!requestId,
    `made=${made.status} peer=${!!peer} parked=${parked.status}`);
  if (peer && requestId) {
    const decisions = await Promise.all([admin, peer].map((cookie, i) =>
      req(cookie, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: `race click ${i}` })));
    const statuses = decisions.map((r) => r.status).sort((a, b) => a - b);
    ok("approval race: exactly one approver wins and the loser receives 409",
      statuses.length === 2 && statuses[0] === 200 && statuses[1] === 409,
      JSON.stringify(statuses));
    const rows = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
      .filter((c) => String(c.approval_request) === String(requestId));
    ok("approval race: exactly one CostEntry exists for the approval request",
      rows.length === 1, JSON.stringify(rows.map((c) => c._id)));

    // Deletion has a separate race: the logical tombstone claim fixes both actor and snapshot.
    // Exactly one caller may own it; the other cannot republish a different actor even if both
    // loaded the visible row before either request reached the compare-and-swap.
    const ruleOff = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
    const deleteRace = normal ? await req(admin, "POST", "/api/costs", baseEntry({
      category: normal._id, amount: 655, note: `delete race ${stamp}`,
    })) : { status: 0, data: {} };
    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    const deleteCostId = deleteRace.data?.item?._id;
    if (ruleOff.status === 200 && deleteRace.status === 201 && deleteCostId) {
      const deleters = [
        { cookie: admin, actor: String((await rawUsers.findOne({ email: "admin@vidysea.com" }))?._id) },
        { cookie: peer, actor: String(made.data.item._id) },
      ];
      const deletions = await Promise.all(deleters.map((entry) => req(entry.cookie, "DELETE", `/api/costs/${deleteCostId}`, { reason: DEL_REASON })));
      const winner = deletions.findIndex((result) => result.status === 200);
      const loser = winner === 0 ? 1 : 0;
      const deletionAudits = await rawAudits.find({
        entity: "CostEntry", entity_id: new ObjectId(String(deleteCostId)), field: "deleted",
      }).toArray();
      ok("deletion race: exactly one authorized caller commits and the other cannot replace its claim",
        winner >= 0 && [404, 409].includes(deletions[loser]?.status) && deletionAudits.length === 1,
        JSON.stringify({ statuses: deletions.map((r) => r.status), audits: deletionAudits.length }));
      ok("deletion race: the durable audit actor is the caller whose logical deletion won",
        winner >= 0 && String(deletionAudits[0]?.actor) === deleters[winner].actor
          && !(await rawCosts.findOne({ _id: new ObjectId(String(deleteCostId)) })),
        JSON.stringify({ winner, expectedActor: winner >= 0 ? deleters[winner].actor : null, actualActor: deletionAudits[0]?.actor, remains: !!(await rawCosts.findOne({ _id: new ObjectId(String(deleteCostId)) })) }));
    } else {
      ok("deletion race [precondition]: a direct cost exists for two authorized deleters", false,
        JSON.stringify({ ruleOff: ruleOff.status, made: deleteRace.status, costId: deleteCostId }));
    }
  }
}

// ==========================================================================================
// QA-2010 (checker, cycle 2, S2) — THE THREE FIXES THAT NOTHING PROTECTED.
//
// Cycle 1 filed six findings and all six were fixed. The checker then reverted three of the
// fixes one at a time, rebuilt, and this suite stayed **30/0 every time** while its own probe
// reproduced each original defect verbatim. A fix nothing can see is a fix that survives until
// the next person tidies it away.
//
// Worse, and this is the part worth remembering: the cycle-2 manifest claimed the pin
// "NOTHING is written yet - no head, no ledger row" proved the QA-1975 guarantee had survived
// the QA-2013 repair. It does not. That pin tests the PARK path, and it passes identically with
// the pre-validation entirely disabled. The sentence a PASS would have rested on could not see
// the thing it was offered as evidence for.
//
// The three assertions below are the checker's own (Q1c/Q1d/Q1e, Q3a/Q3b, Q4a/Q4b/Q4c), brought
// into the wall so the mutants that killed the probe now kill the suite.
{
  const catList = async () => ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? []);

  // ---- QA-1975: a replay that cannot produce a valid entry must write NEITHER half, and must
  // leave the request decidable. Cycle 1 measured head-created + no-ledger-row + permanently
  // Approved: a cost head invented, no money recorded, and no way to decide it again.
  {
    const nm = `ZZ Half ${stamp}`;
    const before = (await catList()).length;
    // QA-2450 (-303) BROKE THIS FIXTURE, AND IT WAS RIGHT TO. It used to park with
    // `payment_mode: "by hand"`, which POST /api/costs now refuses at the door - so nothing parked
    // and this pin said so itself: "nothing parked (status 400) - this pin measured nothing". That
    // is the failure behaving correctly; the fixture was standing on the very hole QA-2450 closes.
    //
    // AND THE OLD FIXTURE WAS WEAKER THAN ITS NAME EVEN BEFORE THAT. An unusable payment_mode is
    // refused at approvals/[id]/route.ts:104 - BEFORE `decideApproval`, so nothing was ever written
    // and the three arms below were asserting "no half-write" on a path where no write could occur.
    // It could not have failed.
    //
    // `_test_fail_after_head` is the real shape: CI-db-gated, it throws AFTER the staged cost head
    // exists and before the ledger row - which is exactly the half-write QA-1975 was filed for
    // (a head invented, no money recorded, and the request left permanently Approved).
    const parked = await parkLegacyHeadRequest(baseEntry({
      amount: 777, new_subhead: nm, payment_mode: "Cash", _test_fail_after_head: true,
    }));
    if (parked.data?.item?._id) {
      await req(admin, "POST", `/api/approvals/${parked.data.item._id}`, { decision: "Approved", note: "pin" });
      const headMade = (await catList()).some((c) => c.name === nm);
      const ledger = (await req(admin, "GET", "/api/costs?limit=200")).data?.items ?? [];
      const entryMade = ledger.some((c) => c.amount === 777 && String(c.note ?? "").startsWith("pin:"));
      const reqNow = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
        .find((r) => String(r._id) === String(parked.data.item._id));
      ok("QA-1975: a refused replay is NOT a half-write - head and ledger row are both present or both absent",
        headMade === entryMade, `headCreated=${headMade} entryCreated=${entryMade}`);
      ok("QA-1975: ...and the request is left PENDING, still decidable, not Approved-but-unapplied",
        reqNow?.status === "Pending", `status=${reqNow?.status}`);
      ok("QA-1975: ...and the head count is unchanged by the refusal",
        (await catList()).length === before, `${before} -> ${(await catList()).length}`);
    } else {
      ok("QA-1975: the invalid-payload entry parked so there is a replay to refuse", false,
        `nothing parked (status ${parked.status}) - this pin measured nothing`);
    }
  }

  // A failure AFTER a new head exists exercises the compensation path rather than the earlier
  // payload-validation guard. The head must disappear BEFORE the request is reopened.
  {
    const nm = `ZZ Compensate ${stamp}`;
    const before = (await catList()).length;
    const parked = await parkLegacyHeadRequest(baseEntry({
      amount: 778, new_subhead: nm, payment_mode: "Cash", _test_fail_after_head: true,
    }));
    if (parked.data?.item?._id) {
      const applied = await req(admin, "POST", `/api/approvals/${parked.data.item._id}`, { decision: "Approved", note: "fault pin" });
      const requestNow = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
        .find((r) => String(r._id) === String(parked.data.item._id));
      const headsNow = await catList();
      const ledgerNow = (await req(admin, "GET", "/api/costs?limit=200")).data?.items ?? [];
      const rawHeadNow = await rawCategories.findOne({ name: nm });
      const rawCostNow = await rawCosts.findOne({ approval_request: new ObjectId(String(parked.data.item._id)) });
      ok("new-head compensation [precondition]: the injected post-head failure reached the replay catch",
        applied.status === 500, `got ${applied.status}`);
      ok("new-head compensation: the newly created still-unreferenced head is removed before replay can reopen",
        !rawHeadNow && !rawCostNow && !headsNow.some((c) => c.name === nm) && !ledgerNow.some((c) => Number(c.amount) === 778),
        JSON.stringify({ rawHead: !!rawHeadNow, rawCost: rawCostNow && rawCostNow.reservation_state, visibleHead: headsNow.some((c) => c.name === nm), visibleEntry: ledgerNow.some((c) => Number(c.amount) === 778) }));
      ok("new-head compensation: only after compensation is proven does the request return to Pending",
        requestNow?.status === "Pending" && headsNow.length === before,
        JSON.stringify({ status: requestNow?.status, heads: `${before}->${headsNow.length}` }));
    } else {
      ok("new-head compensation [precondition]: a valid request parked for the fault simulation", false,
        `nothing parked (status ${parked.status})`);
    }
  }

  {
    const nm = `ZZ Cost Compensate ${stamp}`;
    const note = `staged cost compensate ${stamp}`;
    const parked = await parkLegacyHeadRequest(baseEntry({
      amount: 778.5, note, new_subhead: nm, payment_mode: "Cash", _test_fail_after_cost_before_publish: true,
    }));
    if (parked.data?.item?._id) {
      const requestId = parked.data.item._id;
      const applied = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: "cost compensation pin" });
      const rawHead = await rawCategories.findOne({ _id: new ObjectId(String(requestId)) });
      const rawCost = await rawCosts.findOne({ _id: new ObjectId(String(requestId)) });
      const requestNow = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
        .find((r) => String(r._id) === String(requestId));
      const ledgerText = JSON.stringify((await req(admin, "GET", "/api/costs")).data ?? {});
      const reportText = JSON.stringify((await req(admin, "GET", "/api/reports/costs")).data ?? {});
      ok("staged cost compensation: failure before publish removes only its proven-cancelled deterministic cost and its own inactive head",
        applied.status === 500 && !rawHead && !rawCost,
        JSON.stringify({ status: applied.status, head: rawHead && { active: rawHead.active, owner: rawHead.staged_by_approval }, cost: rawCost && { state: rawCost.reservation_state, approval: rawCost.approval_request } }));
      ok("staged cost compensation: no internal cost leaks into ledger/report and only then request reopens",
        !ledgerText.includes(note) && !reportText.includes(note) && requestNow?.status === "Pending",
        JSON.stringify({ ledgerLeak: ledgerText.includes(note), reportLeak: reportText.includes(note), request: requestNow?.status }));

      // Remove the test-only fault from the parked payload and prove compensation did not poison
      // the request's deterministic category/cost id: the same request must now complete once.
      await rawApprovals.updateOne(
        { _id: new ObjectId(String(requestId)), status: "Pending" },
        { $unset: { "payload._test_fail_after_cost_before_publish": "" } },
      );
      const retried = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: "compensated retry pin" });
      const retriedHead = await rawCategories.findOne({ _id: new ObjectId(String(requestId)) });
      const retriedCost = await rawCosts.findOne({ _id: new ObjectId(String(requestId)) });
      ok("staged cost compensation: after proven cleanup the same approval can retry its deterministic ids exactly once",
        retried.status === 200 && retriedHead?.active === true && !retriedHead?.staged_by_approval
          && retriedCost?.reservation_state === "Applied" && String(retriedCost?.approval_request) === String(requestId),
        JSON.stringify({ status: retried.status, head: retriedHead && { active: retriedHead.active, owner: retriedHead.staged_by_approval }, cost: retriedCost && { state: retriedCost.reservation_state, approval: retriedCost.approval_request } }));
    } else {
      ok("staged cost compensation [precondition]: a valid unknown-head request parked", false, `got ${parked.status}`);
    }
  }

  // The proposed head exists durably while approval replay is paused, but it is inactive and
  // owned by that request. During this exact window no ordinary cost/head door may observe or use
  // it; after replay it is published once with its one deterministic associated cost.
  {
    const nm = `ZZ Staged Race ${stamp}`;
    const directNote = `must not use staged ${stamp}`;
    const sameNameNote = `must not reuse staged ${stamp}`;
    const childName = `ZZ Child Race ${stamp}`;
    const parked = await parkLegacyHeadRequest(baseEntry({
      amount: 779, new_subhead: nm, payment_mode: "Cash", _test_pause_after_head_ms: 5000,
    }));
    const requestId = parked.data?.item?._id;
    if (requestId) {
      const requestOid = new ObjectId(String(requestId));
      let approvalSettled = false;
      const approvalPromise = req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: "staged race pin" })
        .finally(() => { approvalSettled = true; });
      let stagedRaw = null;
      for (let i = 0; i < 20 && !stagedRaw; i++) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        stagedRaw = await rawCategories.findOne({ _id: requestOid });
      }
      // Raw creation precedes the server's pause, so this is a conservative earliest resume.
      const earliestResume = new Date(stagedRaw?.createdAt ?? "invalid").getTime() + 5000;
      let observedAt = Date.now();
      let stagedTiming = JSON.stringify({ active: stagedRaw?.active, owner: stagedRaw?.staged_by_approval, settled: approvalSettled,
        createdAt: stagedRaw?.createdAt, observedAt: new Date(observedAt), earliestResume: Number.isFinite(earliestResume) ? new Date(earliestResume) : null, remainingMs: earliestResume - observedAt });
      console.log("INFO staged head persisted", stagedTiming);
      ok("staged head [precondition]: replay persisted its own inactive head before the associated cost",
        stagedRaw?.active === false && String(stagedRaw?.staged_by_approval) === String(requestId)
          && !approvalSettled && Number.isFinite(earliestResume) && observedAt < earliestResume,
        stagedTiming);

      const visibleWhileStaged = (await catList()).some((c) => String(c._id) === String(requestId));
      let heldHead = await rawCategories.findOne({ _id: requestOid });
      observedAt = Date.now();
      stagedTiming = JSON.stringify({ active: heldHead?.active, owner: heldHead?.staged_by_approval, settled: approvalSettled,
        createdAt: heldHead?.createdAt, observedAt: new Date(observedAt), earliestResume: Number.isFinite(earliestResume) ? new Date(earliestResume) : null, remainingMs: earliestResume - observedAt });
      console.log("INFO staged head after hidden-list observation", stagedTiming);
      ok("staged head [precondition]: hidden-list observation completed inside the unpublished replay window",
        heldHead?.active === false && String(heldHead?.staged_by_approval) === String(requestId)
          && !approvalSettled && Number.isFinite(earliestResume) && observedAt < earliestResume,
        stagedTiming);
      const directCost = await req(admin, "POST", "/api/costs", baseEntry({ category: requestId, amount: 11, note: directNote }));
      heldHead = await rawCategories.findOne({ _id: requestOid });
      observedAt = Date.now();
      stagedTiming = JSON.stringify({ active: heldHead?.active, owner: heldHead?.staged_by_approval, settled: approvalSettled,
        createdAt: heldHead?.createdAt, observedAt: new Date(observedAt), earliestResume: Number.isFinite(earliestResume) ? new Date(earliestResume) : null, remainingMs: earliestResume - observedAt });
      console.log("INFO staged head after direct-cost attack", stagedTiming);
      ok("staged head [precondition]: direct-cost attack completed inside the unpublished replay window",
        heldHead?.active === false && String(heldHead?.staged_by_approval) === String(requestId)
          && !approvalSettled && Number.isFinite(earliestResume) && observedAt < earliestResume,
        stagedTiming);
      const child = await req(admin, "POST", "/api/master-lists/cost-categories", { name: childName, parent: requestId });
      heldHead = await rawCategories.findOne({ _id: requestOid });
      observedAt = Date.now();
      stagedTiming = JSON.stringify({ active: heldHead?.active, owner: heldHead?.staged_by_approval, settled: approvalSettled,
        createdAt: heldHead?.createdAt, observedAt: new Date(observedAt), earliestResume: Number.isFinite(earliestResume) ? new Date(earliestResume) : null, remainingMs: earliestResume - observedAt });
      console.log("INFO staged head after child-head attack", stagedTiming);
      ok("staged head [precondition]: child-head attack completed inside the unpublished replay window",
        heldHead?.active === false && String(heldHead?.staged_by_approval) === String(requestId)
          && !approvalSettled && Number.isFinite(earliestResume) && observedAt < earliestResume,
        stagedTiming);
      const sameName = await req(admin, "POST", "/api/costs", baseEntry({ new_subhead: nm, amount: 12, note: sameNameNote }));
      heldHead = await rawCategories.findOne({ _id: requestOid });
      observedAt = Date.now();
      stagedTiming = JSON.stringify({ active: heldHead?.active, owner: heldHead?.staged_by_approval, settled: approvalSettled,
        createdAt: heldHead?.createdAt, observedAt: new Date(observedAt), earliestResume: Number.isFinite(earliestResume) ? new Date(earliestResume) : null, remainingMs: earliestResume - observedAt });
      console.log("INFO staged head after same-name attack", stagedTiming);
      ok("staged head [precondition]: same-name attack completed inside the unpublished replay window",
        heldHead?.active === false && String(heldHead?.staged_by_approval) === String(requestId)
          && !approvalSettled && Number.isFinite(earliestResume) && observedAt < earliestResume,
        stagedTiming);
      ok("staged head race: the unpublished head is hidden and every normal cost/child/same-name write rejects it",
        !visibleWhileStaged && directCost.status === 409 && child.status === 409 && sameName.status === 409,
        JSON.stringify({ visibleWhileStaged, directCost: directCost.status, child: child.status, sameName: sameName.status }));

      const approved = await approvalPromise;
      const [attackCosts, attackApprovals, attackChildren, publishedHeads, publishedCosts] = await Promise.all([
        rawCosts.countDocuments({ note: { $in: [directNote, sameNameNote] } }),
        rawApprovals.countDocuments({ $or: [
          { "payload.note": { $in: [directNote, sameNameNote] } },
          { "payload.name": childName },
          { "payload.parent": String(requestId) },
        ] }),
        rawCategories.countDocuments({ $or: [{ name: childName }, { parent: requestOid }] }),
        rawCategories.find({ $or: [{ _id: requestOid }, { name: nm }] }).toArray(),
        rawCosts.find({ $or: [{ approval_request: requestOid }, { category: requestOid }] }).toArray(),
      ]);
      ok("staged head race: rejected attacks leave zero raw cost, approval or child-head rows",
        attackCosts === 0 && attackApprovals === 0 && attackChildren === 0,
        JSON.stringify({ costs: attackCosts, approvals: attackApprovals, children: attackChildren }));
      const afterHead = (await catList()).find((c) => String(c._id) === String(requestId));
      const afterCosts = ((await req(admin, "GET", "/api/costs")).data?.items ?? [])
        .filter((c) => String(c.approval_request) === String(requestId));
      ok("staged head publish: approval publishes exactly its own head and one associated cost",
        approved.status === 200 && afterHead?.active !== false && afterCosts.length === 1 && afterCosts[0].amount === 779
          && publishedHeads.length === 1 && String(publishedHeads[0]._id) === String(requestId)
          && publishedHeads[0].active === true && !publishedHeads[0].staged_by_approval
          && publishedCosts.length === 1 && String(publishedCosts[0]._id) === String(requestId)
          && String(publishedCosts[0].approval_request) === String(requestId)
          && publishedCosts[0].amount === 779 && publishedCosts[0].reservation_state === "Applied",
        JSON.stringify({ approval: approved.status, head: afterHead && { id: afterHead._id, active: afterHead.active }, costs: afterCosts.map((c) => ({ id: c._id, amount: c.amount })),
          rawHeads: publishedHeads.map((c) => ({ id: c._id, active: c.active, owner: c.staged_by_approval })), rawCosts: publishedCosts.map((c) => ({ id: c._id, amount: c.amount, state: c.reservation_state })) }));
    } else {
      ok("staged head [precondition]: a valid unknown-head request parked", false, `got ${parked.status}`);
    }
  }

  // A crash after publication cannot be compensated backwards: ordinary users may already have
  // observed the head. The request therefore stays Applying, remains in the default queue, and a
  // retry resumes the request-owned Pending cost instead of trying to recreate either row.
  {
    const nm = `ZZ Resume Published ${stamp}`;
    const note = `resume-published-${stamp}`;
    const parked = await parkLegacyHeadRequest(baseEntry({
      amount: 780, note, new_subhead: nm, payment_mode: "Cash",
      _test_fail_after_publish_before_cost_apply: true,
    }));
    const requestId = parked.data?.item?._id;
    if (requestId) {
      const interrupted = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: "publish interruption" });
      const rawHead = await rawCategories.findOne({ _id: new ObjectId(String(requestId)) });
      const rawCost = await rawCosts.findOne({ _id: new ObjectId(String(requestId)) });
      const rawRequest = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      const decisionSnapshot = (row) => JSON.stringify({
        approved_amount: { present: Object.prototype.hasOwnProperty.call(row ?? {}, "approved_amount"), value: row?.approved_amount },
        decision_note: { present: Object.prototype.hasOwnProperty.call(row ?? {}, "decision_note"), value: row?.decision_note },
        decision_map_to_category: {
          present: Object.prototype.hasOwnProperty.call(row ?? {}, "decision_map_to_category"),
          value: row?.decision_map_to_category === undefined ? undefined : String(row.decision_map_to_category),
        },
      });
      const immutableDecision = decisionSnapshot(rawRequest);
      const snapshotMutants = [
        { ...rawRequest, approved_amount: 1 },
        { ...rawRequest, decision_note: "changed note" },
        { ...rawRequest, decision_map_to_category: new ObjectId() },
      ].map(decisionSnapshot);
      ok("Applying saga immutability [instrument]: the raw snapshot distinguishes amount, note and category-map mutations independently",
        snapshotMutants.every((mutant) => mutant !== immutableDecision) && new Set(snapshotMutants).size === 3,
        JSON.stringify({ immutableDecision, snapshotMutants }));
      const opsUser = await rawUsers.findOne({ email: "ops@vidysea.com" });
      const fillerIds = Array.from({ length: 101 }, () => new ObjectId());
      if (opsUser?._id) {
        await rawApprovals.insertMany(fillerIds.map((id, i) => ({
          _id: id, action: "cost.post", summary: `newer pending filler ${i}`,
          payload: { amount: i + 1 }, initiator: opsUser._id, approver_role: "Admin",
          status: "Pending", createdAt: new Date(Date.now() + i + 1000), updatedAt: new Date(),
        })));
      }
      const defaultQueue = (await req(admin, "GET", "/api/approvals?status=Pending")).data?.items ?? [];
      const applyingOnly = (await req(admin, "GET", "/api/approvals?status=Applying")).data?.items ?? [];
      ok("Applying saga [precondition]: injected interruption landed after head publication and before cost visibility",
        interrupted.status === 500 && rawHead?.active === true && !rawHead?.staged_by_approval
          && rawCost?.reservation_state === "Pending" && rawRequest?.status === "Applying",
        JSON.stringify({ status: interrupted.status, head: rawHead && { active: rawHead.active, owner: rawHead.staged_by_approval }, cost: rawCost?.reservation_state, request: rawRequest?.status }));
      ok("Applying saga: the default Pending queue still returns an interrupted Applying request",
        defaultQueue[0]?.status === "Applying" && defaultQueue.some((r) => String(r._id) === String(requestId))
          && applyingOnly.some((r) => String(r._id) === String(requestId)),
        JSON.stringify({ first: defaultQueue[0]?.status, found: defaultQueue.filter((r) => String(r._id) === String(requestId)).map((r) => r.status), applyingOnly: applyingOnly.length }));

      let browser, context;
      try {
        const { chromium } = await import("playwright");
        browser = await chromium.launch({ headless: true });
        context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: "networkidle" });
        const email = page.locator('input[type="email"], input[name="email"]').first();
        if (await email.count()) {
          await email.fill("admin@vidysea.com");
          await page.locator('input[type="password"]').first().fill((process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
          await page.locator('button[type="submit"]').first().click();
          await page.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
        }
        await page.goto(`${BASE}/admin?tab=Approvals`, { waitUntil: "networkidle" });
        const exactRow = page.locator(`#approval-request-${requestId}`);
        await exactRow.waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
        const text = await exactRow.innerText().catch(() => "");
        ok("Applying saga UI: the approver sees the interrupted row and a Resume apply control",
          await exactRow.count() === 1 && text.includes(nm) && text.includes("Applying") && text.includes("Resume apply"),
          text.slice(0, 400));
      } finally {
        try { await context?.close(); } catch {}
        try { await browser?.close(); } catch {}
      }

      await rawApprovals.deleteMany({ _id: { $in: fillerIds } });

      const changedAmount = await req(admin, "POST", `/api/approvals/${requestId}`, {
        decision: "Approved", approved_amount: 1, note: "publish interruption",
      });
      const afterAmountAttack = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      ok("Applying saga: retry cannot change the already-claimed sanctioned amount",
        changedAmount.status === 409 && afterAmountAttack?.status === "Applying"
          && decisionSnapshot(afterAmountAttack) === immutableDecision,
        `got ${changedAmount.status} before=${immutableDecision} after=${decisionSnapshot(afterAmountAttack)}`);
      const changedNote = await req(admin, "POST", `/api/approvals/${requestId}`, {
        decision: "Approved", note: "changed note",
      });
      const afterNoteAttack = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      ok("Applying saga: retry cannot change the already-claimed decision note",
        changedNote.status === 409 && afterNoteAttack?.status === "Applying"
          && decisionSnapshot(afterNoteAttack) === immutableDecision,
        `got ${changedNote.status} before=${immutableDecision} after=${decisionSnapshot(afterNoteAttack)}`);
      const mapTarget = (await catList()).find((c) => c.active !== false && String(c._id) !== String(requestId));
      const changedMap = await req(admin, "POST", `/api/approvals/${requestId}`, {
        decision: "Approved", map_to_category: mapTarget?._id,
      });
      const afterMapAttack = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      ok("Applying saga: retry cannot change the already-claimed category mapping",
        !!mapTarget && changedMap.status === 409
          && afterMapAttack?.status === "Applying" && decisionSnapshot(afterMapAttack) === immutableDecision,
        `target=${mapTarget?._id} got ${changedMap.status} before=${immutableDecision} after=${decisionSnapshot(afterMapAttack)}`);
      await rawApprovals.updateOne(
        { _id: new ObjectId(String(requestId)), status: "Applying" },
        { $unset: { "payload._test_fail_after_publish_before_cost_apply": "" } },
      );
      const resumed = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved" });
      const afterHead = await rawCategories.findOne({ _id: new ObjectId(String(requestId)) });
      const afterCosts = await rawCosts.find({ approval_request: new ObjectId(String(requestId)) }).toArray();
      const afterRequest = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      ok("Applying saga: retry resumes published-head plus Pending-cost and finalizes only after visibility",
        resumed.status === 200 && afterHead?.active === true && afterCosts.length === 1
          && afterCosts[0].reservation_state === "Applied" && afterRequest?.status === "Approved",
        JSON.stringify({ status: resumed.status, head: afterHead?.active, costs: afterCosts.map((c) => c.reservation_state), request: afterRequest?.status }));
    } else {
      ok("Applying saga [precondition]: published-head interruption request parked", false, `got ${parked.status}`);
    }
  }

  // The other crash window is after the cost itself is visible. It must remain a single liability
  // and move forward from Applying on retry; returning it to Pending would let a fresh replay bill
  // the same approved request twice.
  {
    const cat = (await catList()).find((c) => !c.pre_approved && c.active !== false);
    const note = `resume-applied-${stamp}`;
    const parked = await req(ops, "POST", "/api/costs", baseEntry({
      category: cat?._id, amount: 781, note, _test_fail_after_cost_applied: true,
    }));
    const requestId = parked.data?.item?._id;
    if (requestId) {
      const interrupted = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved", note: "cost visible interruption" });
      const rawRequest = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      const rows = await rawCosts.find({ approval_request: new ObjectId(String(requestId)) }).toArray();
      ok("Applying cost saga: interruption after visible CostEntry leaves one liability and an Applying claim",
        interrupted.status === 500 && rawRequest?.status === "Applying" && rows.length === 1 && rows[0].reservation_state === "Applied",
        JSON.stringify({ status: interrupted.status, request: rawRequest?.status, rows: rows.map((c) => c.reservation_state) }));
      await rawApprovals.updateOne(
        { _id: new ObjectId(String(requestId)), status: "Applying" },
        { $unset: { "payload._test_fail_after_cost_applied": "" } },
      );
      const resumed = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved" });
      ok("Applying cost saga: retry confirms the existing deterministic cost and approves without duplication",
        resumed.status === 200
          && (await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) }))?.status === "Approved"
          && await rawCosts.countDocuments({ approval_request: new ObjectId(String(requestId)) }) === 1,
        `got ${resumed.status}`);
    } else {
      ok("Applying cost saga [precondition]: ordinary cost request parked", false, `got ${parked.status}`);
    }
  }

  // Negative ownership: a deterministic id occupied by somebody else's head is never adopted or
  // deleted. The claimed request fails closed in Applying for reconciliation.
  {
    const nm = `ZZ Foreign Owner ${stamp}`;
    const parked = await parkLegacyHeadRequest(baseEntry({ amount: 782, new_subhead: nm, payment_mode: "Cash" }));
    const requestId = parked.data?.item?._id;
    if (requestId) {
      const foreign = {
        _id: new ObjectId(String(requestId)), name: `ZZ Foreign Occupant ${stamp}`, active: true,
        createdAt: new Date(), updatedAt: new Date(),
      };
      await rawCategories.insertOne(foreign);
      const refused = await req(admin, "POST", `/api/approvals/${requestId}`, { decision: "Approved" });
      const occupant = await rawCategories.findOne({ _id: foreign._id });
      const afterRequest = await rawApprovals.findOne({ _id: new ObjectId(String(requestId)) });
      ok("Applying ownership: foreign deterministic-id head is preserved and request fails closed",
        refused.status >= 400 && occupant?.name === foreign.name && afterRequest?.status === "Applying",
        JSON.stringify({ status: refused.status, occupant: occupant?.name, request: afterRequest?.status }));
      await rawCategories.deleteOne({ _id: foreign._id, name: foreign.name });
    } else {
      ok("Applying ownership [precondition]: unknown-head request parked", false, `got ${parked.status}`);
    }
  }

  // ---- QA-1980: a DEACTIVATED head is not a place to file new money. `active` was selected and
  // never read, so the field was there and the check was not.
  {
    const dead = await req(admin, "POST", "/api/master-lists/cost-categories", { name: `ZZ Dead ${stamp}`, active: false });
    const deadId = dead.data?.item?._id;
    const parked = await parkLegacyHeadRequest(baseEntry({ amount: 999, new_subhead: `ZZ NeverMap ${stamp}`, payment_mode: "Cash" }));
    if (deadId && parked.data?.item?._id) {
      const d = await req(admin, "POST", `/api/approvals/${parked.data.item._id}`, { decision: "Approved", map_to_category: deadId });
      ok("QA-1980: filing a cost under a DEACTIVATED head is refused", d.status >= 400, `got ${d.status}`);
      const reqNow = ((await req(admin, "GET", "/api/approvals?status=all")).data?.items ?? [])
        .find((r) => String(r._id) === String(parked.data.item._id));
      ok("QA-1980: ...and that refusal leaves the request still Pending", reqNow?.status === "Pending", `status=${reqNow?.status}`);
    } else {
      ok("QA-1980: the fixture for the deactivated-head refusal built", false,
        `dead=${dead.status} parked=${parked.status} - this pin measured nothing`);
    }
  }

  // ---- QA-1976: pre-approval does NOT inherit. A subhead nobody marked could ride its parent's
  // cap and post 90,000 unapproved. Q4b/Q4c are here so the fix cannot be "disable the feature".
  {
    const h = await mkSignedHead({
      name: `ZZ BigHead ${stamp}`, pre_approved: true, pre_approved_amount: 100000, pre_approved_basis: "big commitment",
    });
    const hId = h.data?.item?._id;
    const sub = await req(admin, "POST", "/api/master-lists/cost-categories", { name: `ZZ CheapSub ${stamp}`, parent: hId });
    const sId = sub.data?.item?._id;
    if (hId && sId) {
      const r1 = await req(ops, "POST", "/api/costs", baseEntry({ category: sId, amount: 90000, payment_mode: "Cash" }));
      ok("QA-1976: a subhead that is not itself pre-approved does NOT ride its parent's cap - 90,000 PARKS",
        r1.status === 202, `got ${r1.status} - 201 means it posted straight to the ledger, unapproved`);
      const r2 = await req(ops, "POST", "/api/costs", baseEntry({ category: hId, amount: 50, payment_mode: "Cash" }));
      ok("QA-1976: ...while the head that IS marked still pre-approves within its cap (the fix did not just disable the feature)",
        r2.status === 201, `got ${r2.status}`);
      const r3 = await req(ops, "POST", "/api/costs", baseEntry({ category: hId, amount: 500000, payment_mode: "Cash" }));
      ok("QA-1976: ...and ABOVE that cap it parks - the marker is a condition, not a pass",
        r3.status === 202, `got ${r3.status}`);
    } else {
      ok("QA-1976: the parent/subhead fixture built", false, `head=${h.status} sub=${sub.status} - this pin measured nothing`);
    }
  }

  // ---- QA-2741: costRollup's SUBHEAD branch, exercised for the first time since it was written.
  // rules.ts:6105 states it in words - "Choosing a HEAD means the head and everything under it;
  // choosing a subhead means that one only" - and implements both halves at :6106-6110. Only the
  // HEAD half had ever been reachable: /finance offered top-level heads ONLY, so nothing in the
  // product could produce a subhead id for this filter and no assertion had ever sent one. A branch
  // no caller can reach and no test covers is indistinguishable from a branch that does not work -
  // so this pin does BOTH halves, because fixing the screen without testing the branch would just
  // move the unknown one layer down.
  //
  // Asserted on MEMBERSHIP of the register, never on a total: this database carries other people's
  // entries and a total would be measuring them too.
  {
    const offPost = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
    const offCat = await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: false, approver_role: "Admin" });
    ok("QA-2741 [precondition]: automatic cost.post routing is OFF; fixture heads still require independent sign-off",
      offPost.status === 200 && offCat.status === 200, `post=${offPost.status} cat=${offCat.status}`);
    const mkCat = async (name, parent) => {
      const made = await req(admin, "POST", "/api/master-lists/cost-categories", parent ? { name, parent } : { name });
      const id = made.data?.item?._id;
      const signedOff = id ? await signOffHead(id) : 0;
      const signedHead = id ? await rawCategories.findOne({ _id: new ObjectId(String(id)) }) : null;
      ok("QA-2741 [precondition]: independently approved filter category exists before its ledger fixture is posted",
        made.status === 201 && !!id && signedOff === 200 && signedHead?.approval_status === "Approved",
        JSON.stringify({ name, created: made.status, signedOff, flag: signedHead?.approval_status }));
      return id;
    };
    const cutHead = await mkCat(`ZZ Cut Head ${stamp}`, null);
    const cutSalary = cutHead ? await mkCat(`ZZ Cut Salary ${stamp}`, cutHead) : null;
    const cutFood = cutHead ? await mkCat(`ZZ Cut Food ${stamp}`, cutHead) : null;
    const postCost = async (category, amount) => {
      const r = await req(ops, "POST", "/api/costs", baseEntry({ category, amount, payment_mode: "Cash" }));
      return r.status === 201 ? String(r.data?.item?._id ?? "") : "";
    };
    const onHead = cutHead ? await postCost(cutHead, 1000) : "";
    const onSalary = cutSalary ? await postCost(cutSalary, 200) : "";
    const onFood = cutFood ? await postCost(cutFood, 30) : "";
    const built = !!(cutHead && cutSalary && cutFood && onHead && onSalary && onFood);
    ok("QA-2741 [precondition]: a head with two subheads under it, one ledger entry against each",
      built, JSON.stringify({ head: !!cutHead, salary: !!cutSalary, food: !!cutFood, eHead: !!onHead, eSalary: !!onSalary, eFood: !!onFood }));
    if (built) {
      const idsIn = async (qs) => new Set(((await req(admin, "GET", `/api/reports/costs?${qs}`)).data?.register ?? []).map((r) => String(r.id)));
      const bySub = await idsIn(`category=${cutSalary}`);
      ok("QA-2741: choosing a SUBHEAD narrows to that subhead ALONE - not its head's own entry, not its sibling's",
        bySub.has(onSalary) && !bySub.has(onHead) && !bySub.has(onFood),
        JSON.stringify({ salary: bySub.has(onSalary), head: bySub.has(onHead), food: bySub.has(onFood) }));
      const byHead = await idsIn(`category=${cutHead}`);
      ok("QA-2741: ...while choosing the HEAD still means the head AND everything under it - all three rows",
        byHead.has(onHead) && byHead.has(onSalary) && byHead.has(onFood),
        JSON.stringify({ head: byHead.has(onHead), salary: byHead.has(onSalary), food: byHead.has(onFood) }));
      // QA-2747, cycle 2. THE REAL GUARANTEE NOW LIVES IN THE BROWSER
      // (`e2e-rendered-candidates.mjs`, the QA-2747 arms), because this one was beaten exactly the
      // way a source guard always can be: the checker rewrote the heads-only control as
      // `!(c.parent?._id ?? c.parent)` - this repo's own other spelling, already shipped at
      // costs/page.tsx:290 - and the suite stayed at 243/0 while a browser offered 2 of 16 live
      // subheads. Its second half was satisfied by the JSX COMMENT beside the control, because the
      // stripper only dropped lines that STARTED like a comment.
      //
      // Kept as a cheap early signal, with both holes closed: whole `{/* … */}` blocks are removed
      // rather than comment-looking lines, and the test is now POSITIVE - the control must MAP the
      // derived head list into optgroups and the derived subhead list into options. A predicate has
      // infinitely many spellings; the thing it must DO has one description.
      const finSrcRaw = readFileSync(new URL("../src/app/(app)/finance/page.tsx", import.meta.url), "utf8");
      const finSrc = finSrcRaw
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")   // JSX comment blocks, however they are indented
        .replace(/\/\*[\s\S]*?\*\//g, " ")          // ordinary block comments
        .split(/\r?\n/).filter((ln) => !ln.trimStart().startsWith("//")).join("\n");
      const positives = {
        headsMapped: /costHeads\s*\.map\(/.test(finSrc),
        subsMapped: /subsOfHead\(/.test(finSrc),
        optgroupInCode: /<optgroup/.test(finSrc),
        orphansHandled: /orphanSubs/.test(finSrc),
        offerableUsed: /offerable\(\s*lists\.categories/.test(finSrc),
      };
      ok("QA-2747: the Cost head control MAPS its derived head list into optgroups and its derived subhead list into options - asserted positively, on source with comment BLOCKS removed",
        Object.values(positives).every(Boolean),
        JSON.stringify(positives));
    }
  }
}

// ------------------------------------------------ QA-1977 5B: who may approve a new head
// Umesh, 2026-10-06: *"2 person check hoga naa like jisne approve kra from shubhi, manish and karunn,
// jisne approve kra hai uske alawa remaining 2 mai se koi bhi approve krr lee"*. The finance grant is
// the rule, not the Admin role: ANY holder of finance.approve may decide a head-approval request,
// except whoever raised it. Nothing else widens - a whole-entry cost.post request keeps its approver
// rules exactly (pin d).
//
// The rule is switched ON here with a NAMED approver list that names only the Admin, because that is
// the strongest shape production can be in: a head-approval request is decided by the grant, so the
// list must not narrow it either ("ANY user holding the finance.approve grant").
{
  const adminRow5b = await rawUsers.findOne({ email: "admin@vidysea.com" });
  const catOn = await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: true, approver_role: "Admin", approver_users: [String(adminRow5b?._id ?? "")] });
  const postOn = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  const mk5b = async (tag, grants) => {
    const email = `zz.fin5b.${tag}.${stamp}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", { name: `Fin5B ${tag} ${stamp}`, email, password: PW, role: "Operations", can_edit: true, location_scope: [] });
    const id = made.data?.item?._id;
    const granted = id ? await req(admin, "PATCH", `/api/users/${id}`, { extra_permissions: grants }) : { status: -1 };
    return { id: String(id ?? ""), email, made: made.status, granted: granted.status, cookie: await login(email, PW) };
  };
  const finA = await mk5b("a", ["finance.view", "finance.approve"]);
  const finB = await mk5b("b", ["finance.view", "finance.approve"]);
  const finQ = await mk5b("q", ["finance.view", "finance.approve", "approvals.decide"]);
  qa5bUi.finEmail = finB.email;
  ok("QA-1977 5B [precondition]: head rule ON (named list = the Admin only), cost.post ON, and three NON-Admin finance.approve holders sign in",
    catOn.status === 200 && postOn.status === 200 && [finA, finB, finQ].every((u) => u.made === 201 && u.granted === 200 && !!u.cookie),
    JSON.stringify({ catOn: catOn.status, postOn: postOn.status, users: [finA, finB, finQ].map((u) => [u.made, u.granted, !!u.cookie]) }));

  const raiseHead = async (cookie, name) => {
    const r = await req(cookie, "POST", "/api/costs", { ...baseEntry({ amount: 231 }), new_subhead: name });
    const h = await rawCategories.findOne({ name });
    const hr = h ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: h._id }) : null;
    return { status: r.status, head: h, request: hr };
  };

  // (a) a head raised by somebody WITHOUT the grant, decided by a non-Admin holder.
  const h1 = await raiseHead(ops, `ZZ FiveB One ${stamp}`);
  ok("QA-1977 5B [precondition]: Operations raised a head; it is Pending with its head-approval request",
    h1.status === 202 && h1.head?.approval_status === "Pending" && h1.request?.status === "Pending" && h1.request?.payload?.kind === "head-approval",
    `got ${h1.status} flag=${h1.head?.approval_status} req=${h1.request?.status}`);
  const h2 = await raiseHead(ops, `ZZ FiveB Two ${stamp}`);

  // Visibility first, while both are Pending: the queue and the bell must reach a non-Admin holder.
  const qA = await req(finA.cookie, "GET", "/api/approvals?status=Pending");
  const qAItems = qA.data?.items ?? [];
  ok("QA-1977 5B: a non-Admin finance.approve holder can open the approvals queue and sees the pending head request",
    qA.status === 200 && qAItems.some((r) => String(r._id) === String(h2.request?._id)),
    `got ${qA.status} ${JSON.stringify(qA.data?.error ?? "").slice(0, 140)} items=${qAItems.length}`);
  ok("QA-1977 5B: ...and that queue shows them head requests ONLY - no parked cost, no other action",
    qA.status === 200 && qAItems.length > 0 && qAItems.every((r) => r.action === "costcategory.create" && r.payload?.kind === "head-approval"),
    JSON.stringify(qAItems.map((r) => [r.action, r.payload?.kind]).slice(0, 8)));
  ok("QA-1977 5B: ...and no approval-rule configuration is handed to a reader without the queue right",
    qA.status === 200 && Array.isArray(qA.data?.config) && qA.data.config.length === 0, JSON.stringify(qA.data?.config ?? null).slice(0, 160));
  const qAdminHeads = await req(admin, "GET", "/api/approvals?status=Pending&kind=head-approval");
  ok("QA-1977 5B: ?kind=head-approval narrows even a full queue reader to head sign-offs (what the /finance panel asks for)",
    qAdminHeads.status === 200 && (qAdminHeads.data?.items ?? []).length > 0
      && (qAdminHeads.data?.items ?? []).every((r) => r.action === "costcategory.create" && r.payload?.kind === "head-approval"),
    `got ${qAdminHeads.status} ${JSON.stringify((qAdminHeads.data?.items ?? []).map((r) => r.action).slice(0, 6))}`);
  const bellA = (await req(finA.cookie, "GET", "/api/notifications?status=all")).data?.items ?? [];
  ok("QA-1977 5B: ...and the 'approval needed' alert for that head reaches them",
    bellA.some((n) => n.type === "approval_pending" && String(n.entity_id) === String(h2.request?._id)),
    `${bellA.length} alerts, none for request ${h2.request?._id}`);
  const opsBell = (await req(ops, "GET", "/api/notifications?status=all")).data?.items ?? [];
  ok("QA-1977 5B: ...while the person who raised it (no grant) is not asked to approve it",
    !opsBell.some((n) => n.type === "approval_pending" && String(n.entity_id) === String(h2.request?._id)),
    `ops sees the approval alert for ${h2.request?._id}`);

  if (h1.request) {
    const decA = await req(finA.cookie, "POST", `/api/approvals/${h1.request._id}`, { decision: "Approved", note: "5B pin", seen_cap: await seenCap(h1.request) });
    const h1After = await rawCategories.findOne({ _id: h1.head._id });
    ok("QA-1977 5B (a): a NON-Admin finance.approve holder approves a head somebody else raised - 200, flag Approved",
      decA.status === 200 && h1After?.approval_status === "Approved",
      `got ${decA.status} ${JSON.stringify(decA.data?.error ?? "").slice(0, 160)} flag=${h1After?.approval_status}`);
  }

  // (c) nobody without the grant decides a head - neither the ungranted raiser nor an ungranted Admin.
  if (h2.request) {
    const decOps = await req(ops, "POST", `/api/approvals/${h2.request._id}`, { decision: "Approved", note: "no grant" });
    const decEnroll = await req(enroll, "POST", `/api/approvals/${h2.request._id}`, { decision: "Approved", note: "no grant" });
    const ungrantedEmail = `zz.fin5b.adm.${stamp}@vidysea-test.local`;
    await req(admin, "POST", "/api/users", { name: `Fin5B adm ${stamp}`, email: ungrantedEmail, password: PW, role: "Admin", can_edit: true, location_scope: [] });
    const ungrantedAdmin = await login(ungrantedEmail, PW);
    const decAdm = ungrantedAdmin ? await req(ungrantedAdmin, "POST", `/api/approvals/${h2.request._id}`, { decision: "Approved", note: "admin, no grant" }) : { status: -1, data: {} };
    const h2After = await rawCategories.findOne({ _id: h2.head._id });
    const r2After = await rawApprovals.findOne({ _id: h2.request._id });
    ok("QA-1977 5B (c): a user WITHOUT finance.approve cannot approve a head - Operations, Enrollment and an ungranted Admin all 403",
      decOps.status === 403 && decEnroll.status === 403 && decAdm.status === 403,
      `ops=${decOps.status} enroll=${decEnroll.status} admin=${decAdm.status} ${JSON.stringify(decOps.data?.error ?? "").slice(0, 100)}`);
    ok("QA-1977 5B (c): ...and the head and its request are untouched (still Pending)",
      h2After?.approval_status === "Pending" && r2After?.status === "Pending", `flag=${h2After?.approval_status} req=${r2After?.status}`);
    qa5bUi.headId = String(h2.head._id); qa5bUi.headName = h2.head.name; qa5bUi.reqId = String(h2.request._id);
  }

  // (b) the initiator holds the grant and still cannot sign off their own head; either other holder can.
  const h3 = await raiseHead(finA.cookie, `ZZ FiveB Three ${stamp}`);
  if (h3.request) {
    const self = await req(finA.cookie, "POST", `/api/approvals/${h3.request._id}`, { decision: "Approved", note: "my own head" });
    const h3Mid = await rawCategories.findOne({ _id: h3.head._id });
    ok("QA-1977 5B (b): a finance.approve holder cannot approve a head THEY raised - refused by the self-approval rule itself",
      self.status === 403 && /cannot approve your own request/i.test(String(self.data?.error ?? "")) && h3Mid?.approval_status === "Pending",
      `got ${self.status} ${JSON.stringify(self.data?.error ?? "").slice(0, 160)} flag=${h3Mid?.approval_status}`);
    const finABell = (await req(finA.cookie, "GET", "/api/notifications?status=all")).data?.items ?? [];
    ok("QA-1977 5B (b): ...and they are not sent the 'approval needed' alert for their own head",
      !finABell.some((n) => n.type === "approval_pending" && String(n.entity_id) === String(h3.request._id)),
      `initiator was alerted about ${h3.request._id}`);
    const other = await req(finB.cookie, "POST", `/api/approvals/${h3.request._id}`, { decision: "Approved", note: "second person", seen_cap: await seenCap(h3.request) });
    const h3After = await rawCategories.findOne({ _id: h3.head._id });
    ok("QA-1977 5B (b): ...while another holder approves it - 200, flag Approved",
      other.status === 200 && h3After?.approval_status === "Approved",
      `got ${other.status} ${JSON.stringify(other.data?.error ?? "").slice(0, 160)} flag=${h3After?.approval_status}`);
  } else {
    ok("QA-1977 5B (b) [precondition]: a finance holder could raise a head", false, `got ${h3.status}`);
  }
  // For the browser arm: a head finB raised and leaves Pending, so finB's own panel must offer no buttons.
  const h4 = await raiseHead(finB.cookie, `ZZ FiveB Own ${stamp}`);
  if (h4.request) { qa5bUi.ownReqId = String(h4.request._id); qa5bUi.ownName = h4.head.name; }

  // (e) Umesh, 2026-10-06 ~22:00 - "Admin heads also wait": an Admin's new head is not approved until
  // a SECOND finance.approve holder signs it off, on BOTH creation doors - the cost form and the Admin
  // master list. The Admin holds finance.approve here, so the refusal must come from the self-approval
  // rule itself, not from a missing grant.
  const h5 = await raiseHead(admin, `ZZ FiveB AdminForm ${stamp}`);
  ok("QA-1977 owner 22:00 (e): an Admin naming a head on the cost form - the head starts Pending with its head-approval request",
    [201, 202].includes(h5.status) && h5.head?.approval_status === "Pending" && h5.request?.status === "Pending" && h5.request?.payload?.kind === "head-approval",
    `got ${h5.status} flag=${h5.head?.approval_status} req=${h5.request?.status}/${h5.request?.payload?.kind}`);
  if (h5.request) {
    const selfAdm = await req(admin, "POST", `/api/approvals/${h5.request._id}`, { decision: "Approved", note: "my own head" });
    const h5Mid = await rawCategories.findOne({ _id: h5.head._id });
    ok("QA-1977 owner 22:00 (e): ...the Admin who created it cannot approve it - 403 by the self-approval rule, still Pending",
      selfAdm.status === 403 && /cannot approve your own request/i.test(String(selfAdm.data?.error ?? "")) && h5Mid?.approval_status === "Pending",
      `got ${selfAdm.status} ${JSON.stringify(selfAdm.data?.error ?? "").slice(0, 140)} flag=${h5Mid?.approval_status}`);
    const byA = await req(finA.cookie, "POST", `/api/approvals/${h5.request._id}`, { decision: "Approved", note: "second person", seen_cap: await seenCap(h5.request) });
    const h5After = await rawCategories.findOne({ _id: h5.head._id });
    ok("QA-1977 owner 22:00 (e): ...while a different finance.approve holder approves it - 200, flag Approved",
      byA.status === 200 && h5After?.approval_status === "Approved",
      `got ${byA.status} ${JSON.stringify(byA.data?.error ?? "").slice(0, 140)} flag=${h5After?.approval_status}`);
  }
  const mlName = `ZZ FiveB AdminList ${stamp}`;
  const ml = await req(admin, "POST", "/api/master-lists/cost-categories", { name: mlName });
  const mlHead = await rawCategories.findOne({ name: mlName });
  const mlReqs = mlHead ? await rawApprovals.find({ action: "costcategory.create", entity_id: mlHead._id }).toArray() : [];
  ok("QA-1977 owner 22:00 (f): an Admin adding a head on the master list - created (201) but Pending, linked to exactly one head-approval request",
    ml.status === 201 && mlHead?.approval_status === "Pending" && mlHead?.active !== false && mlReqs.length === 1
      && mlReqs[0].status === "Pending" && mlReqs[0].payload?.kind === "head-approval" && String(mlHead?.approval_request ?? "") === String(mlReqs[0]._id),
    `got ${ml.status} ${JSON.stringify(ml.data?.error ?? "").slice(0, 120)} flag=${mlHead?.approval_status} reqs=${mlReqs.length} linked=${String(mlHead?.approval_request ?? "")}`);
  if (mlReqs[0]) {
    const selfMl = await req(admin, "POST", `/api/approvals/${mlReqs[0]._id}`, { decision: "Approved", note: "my own head" });
    const byB = await req(finB.cookie, "POST", `/api/approvals/${mlReqs[0]._id}`, { decision: "Approved", note: "second person", seen_cap: await seenCap(mlReqs[0]) });
    const mlAfter = await rawCategories.findOne({ _id: mlHead._id });
    ok("QA-1977 owner 22:00 (f): ...the Admin creator gets 403 on approve, and another finance holder's approval flips it to Approved",
      selfMl.status === 403 && /cannot approve your own request/i.test(String(selfMl.data?.error ?? "")) && byB.status === 200 && mlAfter?.approval_status === "Approved",
      `self=${selfMl.status} other=${byB.status} ${JSON.stringify(byB.data?.error ?? "").slice(0, 120)} flag=${mlAfter?.approval_status}`);
  }

  // owner 2026-10-07 (Umesh, qa/feedback-inbox.md: "Pending head pe auto-approve band"): while a head
  // is Pending or Rejected its pre_approved_* cap does NOT auto-post - every cost under it goes to the
  // normal cost.post queue. Once the head is Approved, or carries no flag (a legacy head, which reads
  // as approved), the cap works exactly as before. Four capped heads, identical cap, identical entry:
  // only the head's sign-off state differs, so the status code is the rule and nothing else.
  {
    const capBody = (tag) => ({ name: `ZZ CapState ${tag} ${stamp}`, pre_approved: true, pre_approved_amount: 1000, pre_approved_basis: "owner 2026-10-07 cap pin" });
    const mkCap = async (tag) => {
      const r = await req(admin, "POST", "/api/master-lists/cost-categories", capBody(tag));
      const head = await rawCategories.findOne({ name: capBody(tag).name });
      const hr = head ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: head._id, status: "Pending" }) : null;
      return { status: r.status, head, hr };
    };
    const cP = await mkCap("Pending");
    const cR = await mkCap("Rejected");
    const cA = await mkCap("Approved");
    const cL = await mkCap("Legacy");
    const rej = cR.hr ? await req(finB.cookie, "POST", `/api/approvals/${cR.hr._id}`, { decision: "Rejected", note: "owner 2026-10-07 pin" }) : { status: -1 };
    const appr = cA.hr ? await req(finA.cookie, "POST", `/api/approvals/${cA.hr._id}`, { decision: "Approved", note: "owner 2026-10-07 pin", seen_cap: await seenCap(cA.hr) }) : { status: -1 };
    // A head written before 2026-10-06 has no flag and no head request at all - make one look exactly like that.
    if (cL.head) {
      await rawCategories.updateOne({ _id: cL.head._id }, { $unset: { approval_status: "", approval_request: "" } });
      await rawApprovals.deleteMany({ action: "costcategory.create", entity_id: cL.head._id });
    }
    const flags = {};
    for (const [k, c] of Object.entries({ P: cP, R: cR, A: cA, L: cL })) flags[k] = c.head ? (await rawCategories.findOne({ _id: c.head._id }))?.approval_status ?? null : "missing";
    const postOnAgain = await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    ok("owner 2026-10-07 [precondition]: four capped heads (cap 1000) in the four sign-off states - Pending, Rejected, Approved, no flag - and cost.post approval ON",
      [cP, cR, cA, cL].every((c) => c.status === 201 && !!c.head) && rej.status === 200 && appr.status === 200 && postOnAgain.status === 200
        && flags.P === "Pending" && flags.R === "Rejected" && flags.A === "Approved" && flags.L === null,
      JSON.stringify({ made: [cP, cR, cA, cL].map((c) => c.status), rej: rej.status, appr: appr.status, flags }));
    const postUnder = async (c, tag) => {
      const note = `owner 2026-10-07 cap ${tag} ${stamp}`;
      const r = await req(ops, "POST", "/api/costs", baseEntry({ category: String(c.head?._id ?? ""), amount: 300, note }));
      const ledger = await rawCosts.countDocuments({ note, deletion_state: { $exists: false }, reservation_state: { $ne: "Pending" } });
      const parked = await rawApprovals.countDocuments({ action: "cost.post", "payload.note": note, status: "Pending" });
      return { status: r.status, ledger, parked, reason: String(r.data?.pre_approval ?? ""), applied: r.data?.item?.pre_approved_applied, summary: String(r.data?.item?.summary ?? "") };
    };
    const pP = await postUnder(cP, "P");
    const pR = await postUnder(cR, "R");
    const pA = await postUnder(cA, "A");
    const pL = await postUnder(cL, "L");
    const rejectedHeadForUi = ((await req(ops, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
      .find((head) => String(head._id) === String(cR.head?._id));
    ok("owner 2026-10-07: a cost WITHIN the cap of a PENDING head does not auto-post - 202, one Pending cost.post request, no ledger row, and the reason names the head as not approved",
      pP.status === 202 && pP.parked === 1 && pP.ledger === 0 && /not approved/i.test(pP.reason), JSON.stringify(pP));
    ok("owner 2026-10-07: ...and the parked request does not advertise a 'pre-approved basis' for the cap it ignored",
      pP.status === 202 && !/pre-approved basis/i.test(pP.summary), pP.summary.slice(0, 160));
    ok("owner 2026-10-07: a cost WITHIN the cap of a REJECTED head does not auto-post either - 202, one Pending cost.post request, no ledger row",
      pR.status === 202 && pR.parked === 1 && pR.ledger === 0
        && rejectedHeadForUi?.approval_status === "Rejected" && /rejected|not approved/i.test(pR.reason),
      JSON.stringify({ ...pR, headStatus: rejectedHeadForUi?.approval_status }));
    ok("owner 2026-10-07 [regression guard]: the same cost under the same cap on an APPROVED head still auto-posts - 201, pre_approved_applied, nothing parked",
      pA.status === 201 && pA.applied === true && pA.ledger === 1 && pA.parked === 0, JSON.stringify(pA));
    ok("owner 2026-10-07 [regression guard]: ...and on a legacy head with NO flag (reads as approved) it auto-posts exactly as before - 201, pre_approved_applied, nothing parked",
      pL.status === 201 && pL.applied === true && pL.ledger === 1 && pL.parked === 0, JSON.stringify(pL));
  }

  // (d) NO WIDENING: a non-Admin holder still cannot decide a whole-entry cost.post request - with or
  // without approvals.decide - and the parked cost stays exactly where it was.
  const normal5b = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false && !c.approval_status);
  const parked5b = normal5b ? await req(ops, "POST", "/api/costs", baseEntry({ category: normal5b._id, amount: 777, note: `5B widen guard ${stamp}` })) : { status: -1, data: {} };
  const parkedId5b = parked5b.data?.item?._id;
  ok("QA-1977 5B (d) [precondition]: an ordinary cost parks on cost.post", parked5b.status === 202 && !!parkedId5b, `got ${parked5b.status}`);
  if (parkedId5b) {
    const ledgerBefore = await rawCosts.countDocuments({});
    const dA = await req(finA.cookie, "POST", `/api/approvals/${parkedId5b}`, { decision: "Approved", note: "not mine to decide" });
    const dQ = await req(finQ.cookie, "POST", `/api/approvals/${parkedId5b}`, { decision: "Approved", note: "not mine to decide" });
    const dR = await req(finA.cookie, "POST", `/api/approvals/${parkedId5b}`, { decision: "Rejected", note: "not mine to decide" });
    const after5b = await rawApprovals.findOne({ _id: new ObjectId(String(parkedId5b)) });
    const ledgerAfter = await rawCosts.countDocuments({});
    ok("QA-1977 5B (d): a NON-Admin finance holder still cannot decide a whole-entry cost.post request (approve or reject; with or without approvals.decide) - 403",
      dA.status === 403 && dQ.status === 403 && dR.status === 403,
      `approve=${dA.status} withDecide=${dQ.status} reject=${dR.status} ${JSON.stringify(dQ.data?.error ?? "").slice(0, 120)}`);
    ok("QA-1977 5B (d): ...the parked cost is still Pending and no ledger row was written",
      after5b?.status === "Pending" && ledgerAfter === ledgerBefore, `req=${after5b?.status} ledger ${ledgerBefore}->${ledgerAfter}`);
    const finAQueue = (await req(finA.cookie, "GET", "/api/approvals?status=Pending")).data?.items ?? [];
    ok("QA-1977 5B (d): ...and it is not shown to them in the queue either",
      !finAQueue.some((r) => String(r._id) === String(parkedId5b)), `cost.post ${parkedId5b} visible to a non-Admin holder`);
    const adminDec = await req(admin, "POST", `/api/approvals/${parkedId5b}`, { decision: "Approved", note: "5B cleanup" });
    ok("QA-1977 5B (d) [control]: the Admin approver still decides it as before", adminDec.status === 200, `got ${adminDec.status}`);
  }
  // Leave the rule as the next blocks expect it: ON for cost heads, role-only.
  await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: true, approver_role: "Admin", approver_users: [] });
}


// ---------------------------------------- Q-1006a: a new head is named THROUGH Others, with a proper label
// Umesh, 2026-10-06: *"drop down k sath new category add krenge tho vo others k though add hogi so that
// we have proper labels"*. The typed name becomes the head's label everywhere, so the one rule the
// server holds is that it IS a label: not "Others" again (a second unlabelled bucket), not two letters,
// and not three spellings of one name because of stray spaces. The same rule binds an Admin naming a
// head from the cost form; Admin master-list creation is not touched by it.
{
  const before = await rawCategories.countDocuments({});
  const asOthers = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 141, note: `Q-1006a others ${stamp}` }), new_subhead: "  Others " });
  const asMiscAdmin = await req(admin, "POST", "/api/costs", { ...baseEntry({ amount: 141, note: `Q-1006a misc ${stamp}` }), new_subhead: "misc" });
  const tooShort = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 141, note: `Q-1006a short ${stamp}` }), new_subhead: "ab" });
  const after = await rawCategories.countDocuments({});
  ok("Q-1006a: nobody can NAME a new head 'Others' / 'misc' from the cost form (Operations or Admin) - 400 with the reason, and no head is created",
    asOthers.status === 400 && asMiscAdmin.status === 400 && /not a label/i.test(String(asOthers.data?.error ?? "")) && /not a label/i.test(String(asMiscAdmin.data?.error ?? "")) && after === before,
    `ops=${asOthers.status} ${JSON.stringify(asOthers.data?.error ?? "").slice(0, 120)} admin=${asMiscAdmin.status} heads ${before}->${after}`);
  ok("Q-1006a: ...nor one too short to be a label",
    tooShort.status === 400 && /at least 3/i.test(String(tooShort.data?.error ?? "")),
    `got ${tooShort.status} ${JSON.stringify(tooShort.data?.error ?? "").slice(0, 120)}`);

  const want = `ZZ Labelled Head ${stamp}`;
  const spaced = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 142, note: `Q-1006a spaced ${stamp}` }), new_subhead: `  ZZ  Labelled   Head ${stamp} ` });
  const made = await rawCategories.findOne({ name: want });
  const madeReq = made ? await rawApprovals.findOne({ action: "costcategory.create", entity_id: made._id }) : null;
  ok("Q-1006a: a name typed with stray spaces becomes ONE clean label - created at once, not approved, with its head-approval request carrying that label",
    spaced.status === 202 && made?.approval_status === "Pending" && madeReq?.payload?.kind === "head-approval" && madeReq?.payload?.name === want,
    `got ${spaced.status} ${JSON.stringify(spaced.data?.error ?? "").slice(0, 120)} head=${made?.name ?? "none"} flag=${made?.approval_status} req=${madeReq?.payload?.name}`);
  const again = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 143, note: `Q-1006a again ${stamp}` }), new_subhead: `zz labelled head ${stamp}` });
  const sameNameCount = await rawCategories.countDocuments({ name: { $regex: `^zz labelled head ${stamp}$`, $options: "i" } });
  // Senior review: the count alone would stay 1 if the second cost were filed somewhere else entirely.
  const againReq = await rawApprovals.findOne({ action: "cost.post", "payload.note": `Q-1006a again ${stamp}` });
  ok("Q-1006a: ...and naming it again (any case) files under that same head - no second copy of the label",
    again.status === 202 && sameNameCount === 1 && !!made && String(againReq?.payload?.category ?? "") === String(made._id),
    `got ${again.status} copies=${sameNameCount} filedUnder=${againReq?.payload?.category} head=${made?._id}`);

  // The 80-character ceiling the form states, enforced by the server in the same words.
  const tooLong = await req(ops, "POST", "/api/costs", { ...baseEntry({ amount: 144, note: `Q-1006a long ${stamp}` }), new_subhead: "x".repeat(81) });
  const longMade = await rawCategories.countDocuments({ name: "x".repeat(81) });
  ok("Q-1006a: ...nor one longer than 80 characters - 400 with the reason, no head created",
    tooLong.status === 400 && /at most 80/i.test(String(tooLong.data?.error ?? "")) && longMade === 0,
    `got ${tooLong.status} ${JSON.stringify(tooLong.data?.error ?? "").slice(0, 120)} made=${longMade}`);

  // Umesh, 2026-10-06 ~22:00 - "Others needs a name": a cost cannot be filed under the bare
  // Other/Misc head itself; choosing Others means naming the new head. Server refuses in the words
  // the form shows (lib/validate.ts OTHER_HEAD_NEEDS_NAME). Both doors that set a category: POST, and
  // a PATCH that MOVES a cost onto Others. A PATCH that leaves an old Other row's category alone is
  // not a new filing and stays allowed (no migration of old rows).
  const bareOther = await rawCategories.findOne({ name: { $regex: "^(others?|miscellaneous|misc)$", $options: "i" }, active: { $ne: false } });
  const bareNote = `Q-1006a bare other ${stamp}`;
  const bare = bareOther ? await req(ops, "POST", "/api/costs", baseEntry({ category: String(bareOther._id), amount: 145, note: bareNote })) : { status: -1, data: {} };
  const bareAdmin = bareOther ? await req(admin, "POST", "/api/costs", baseEntry({ category: String(bareOther._id), amount: 145, note: `${bareNote} admin` })) : { status: -1, data: {} };
  const bareParked = await rawApprovals.countDocuments({ "payload.note": { $regex: `^${bareNote}` } });
  const bareFiled = await rawCosts.countDocuments({ note: { $regex: `^${bareNote}` } });
  ok("Q-1006a owner 22:00: filing a cost under the bare Others head with no new name is refused - 400 'name the new head', Operations AND Admin, nothing parked or filed",
    !!bareOther && bare.status === 400 && bareAdmin.status === 400
      && /name the new head/i.test(String(bare.data?.error ?? "")) && /cannot be filed under/i.test(String(bare.data?.error ?? ""))
      && bareParked === 0 && bareFiled === 0,
    `other=${bareOther?.name} ops=${bare.status} admin=${bareAdmin.status} ${JSON.stringify(bare.data?.error ?? "").slice(0, 140)} parked=${bareParked} filed=${bareFiled}`);
  const moveRow = bareOther ? await rawCosts.findOne({
    category: { $nin: [bareOther._id, String(bareOther._id)] }, pre_approved_applied: { $ne: true },
    deletion_state: { $exists: false }, reservation_state: { $ne: "Pending" }, note: { $type: "string" },
  }) : null;
  if (moveRow) {
    const moved = await req(admin, "PATCH", `/api/costs/${moveRow._id}`, { category: String(bareOther._id) });
    const rowAfter = await rawCosts.findOne({ _id: moveRow._id });
    ok("Q-1006a owner 22:00: ...and an edit cannot MOVE an existing cost onto the bare Others head - 400 with the same words, category unchanged",
      moved.status === 400 && /name the new head/i.test(String(moved.data?.error ?? "")) && String(rowAfter?.category) === String(moveRow.category),
      `got ${moved.status} ${JSON.stringify(moved.data?.error ?? "").slice(0, 140)} cat ${moveRow.category}->${rowAfter?.category}`);
    // An OLD row already under Others (simulated on the raw row) can still be edited with its
    // category sent back unchanged - which is exactly what the edit form posts. Restored in finally.
    try {
      await rawCosts.updateOne({ _id: moveRow._id }, { $set: { category: bareOther._id } });
      const keep = await req(admin, "PATCH", `/api/costs/${moveRow._id}`, { category: String(bareOther._id), note: `${moveRow.note} (edited)` });
      ok("Q-1006a owner 22:00 [control]: ...an old cost already under Others still saves when its category is sent back unchanged",
        keep.status === 200, `got ${keep.status} ${JSON.stringify(keep.data?.error ?? "").slice(0, 140)}`);
    } finally {
      await rawCosts.updateOne({ _id: moveRow._id }, { $set: { category: moveRow.category, note: moveRow.note } });
    }
  } else {
    ok("Q-1006a owner 22:00 [precondition]: a ledger cost exists to try moving onto Others", false, `other=${!!bareOther}`);
  }

  // The third door that sets a category: an OLD whole-entry head request (still Pending from before
  // QA-1977) approved WITH a mapping. Mapping it onto the bare Others head is refused the same way
  // (senior review), before the decision is saved.
  if (bareOther) {
    const legacy = await parkLegacyHeadRequest({ ...baseEntry({ amount: 146, note: `Q-1006a legacy map ${stamp}` }), new_subhead: `ZZ Legacy Map ${stamp}` });
    const mapOther = await req(admin, "POST", `/api/approvals/${legacy.data.item._id}`, { decision: "Approved", note: "file under Others", map_to_category: String(bareOther._id) });
    const legacyAfter = await rawApprovals.findOne({ _id: new ObjectId(legacy.data.item._id) });
    ok("Q-1006a owner 22:00: ...and an old parked entry cannot be approved INTO the bare Others head by mapping - 400 with the same words, request still Pending",
      mapOther.status === 400 && /name the new head/i.test(String(mapOther.data?.error ?? "")) && legacyAfter?.status === "Pending",
      `got ${mapOther.status} ${JSON.stringify(mapOther.data?.error ?? "").slice(0, 140)} req=${legacyAfter?.status}`);
    await req(admin, "POST", `/api/approvals/${legacy.data.item._id}`, { decision: "Rejected", note: "pin cleanup" });
  }
}


// ---------------- QA-2295 / QA-2296 — THE REJECTION REASON, ON A SCREEN ----------------
//
// Found by the live browser checker on -299, and it could not have been found any other way. The
// field was ALWAYS in the payload: `/api/approvals?mine=1` returned `decision_note` correctly, so
// every API assertion in this file would have passed over the defect. The only thing that never
// showed it was the screen.
//
// The mechanism is a permission irony. `costs/page.tsx` rendered "My submissions" - the one table
// carrying an "Admin's note" column - only when `postOnly` was true, and `postOnly` means
// `!can("finance.view")`. So the CEO, who HOLDS finance.view, got the whole ledger instead and
// never saw his own rejected entry. The grant that let him see more took away the reason his own
// cost was refused. On a system built for "koi bhi cheez system se chhutegi nahi", a rejection
// nobody can read is a cost that quietly never gets reposted.
//
// So this block drives a real browser. A structural pin would only prove the JSX exists somewhere;
// this proves a person holding finance.view can READ the reason.
{
  // QA-2590/QA-2592: this id must contain NO DIGITS, and the reason is not cosmetic.
  // `redactFiguresInText` (src/lib/permissions.ts) ends with a deliberately anchor-free
  // `/[\d,]{3,}/g` rule — per its own QA-1867 comment it "runs only on entities whose whole
  // subject is money, so every run of digits is fair game" — and ApprovalRequest is a money entity.
  // A base-36 timestamp carrying three consecutive digit characters therefore gets eaten INSIDE
  // the identifier, and the QA-2356 discrimination arm below (which asserts the non-figure text
  // survives redaction) goes red against behaviour the product documents as intended.
  //
  // That made the arm a guard that cries on correct work: ~10.8% of runs in the "mu0…" era, in
  // contiguous ~47-second blocks (36³ ms = 46,656), which is why several consecutive runs looked
  // like "every run" and an earlier note of mine wrote that universal from two observations.
  //
  // QA-2601: the first version of this comment said ~28%, inherited from QA-2592's reasoning that
  // TWO of the three digits come from the "mu0" prefix — only ONE does. The checker measured 10.81%
  // three independent ways (exhaustive scan of all 60,466,176 ms of the era, 5M random draws, and
  // exact enumeration, all agreeing). The rate does not change the fix, which takes it to zero
  // either way; it is corrected because a number in source is one nobody re-derives.
  //
  // The digits are MAPPED, not stripped, so uniqueness is preserved exactly: stripping them would
  // let two runs in the same era collide, and a fixture id that can collide is how a pin reads
  // somebody else's row.
  //
  // The map is to UPPERCASE G-P, and that detail is load-bearing. My first version mapped to
  // lowercase g-p and I wrote "is a bijection" in this comment — it is not: `g` is already base-36
  // digit 16, so "mu0" and "mug" both become "mug". Measured before it shipped rather than
  // reasoned about: 200,000 consecutive milliseconds produced only 80,018 distinct ids. Uppercase
  // never appears in `toString(36)` output, so the map is injective by construction — 200,000 of
  // 200,000, asserted below rather than claimed here.
  const stamp2 = Date.now().toString(36).replace(/[0-9]/g, (d) => "GHIJKLMNOP"[+d]);
  if (/\d/.test(stamp2)) throw new Error(`fixture id still contains a digit: ${stamp2} - QA-2590 would make the redaction arm flaky again`);
  const REASON = `ZZPIN-${stamp2} rejected because the voucher for ₹500 is missing`;
  let browser2, ctx2;
  try {
    const { chromium } = await import("playwright");

    // The raiser must hold finance.view - that is the CONDITION of the defect, not incidental to
    // it. A post-only raiser was always fine; this pin would be vacuous without the grant.
    const email2 = `zzfin.reason.${stamp2}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", {
      name: `ZZFIN REASON ${stamp2}`, email: email2, password: PW,
      role: "Admin", can_edit: true, location_scope: [],
    });
    ok("QA-2295 [precondition] a raiser account was created", made.status === 201 && !!made.data?.item?._id,
      `got ${made.status} ${JSON.stringify(made.data ?? {}).slice(0, 160)}`);
    const raiserId = made.data?.item?._id;
    if (raiserId) {
      await req(admin, "PATCH", `/api/users/${raiserId}`, { extra_permissions: ["finance.view"] });
      const back = ((await req(admin, "GET", "/api/users")).data?.items ?? []).find((u) => String(u._id) === String(raiserId));
      ok("QA-2295 [precondition] the raiser HOLDS finance.view - the condition of the defect",
        (back?.extra_permissions ?? []).includes("finance.view"),
        `extra=[${(back?.extra_permissions ?? []).join(", ")}] - without this grant the old code already showed the note and this pin proves nothing`);
    }

    // The rule must be ON, or the cost lands in the ledger and there is no decision to read.
    await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
    const raiser = await login(email2, PW);
    ok("QA-2295 [precondition] the raiser can sign in", !!raiser, "no session");

    const cat2 = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])[0];
    const posted = await req(raiser, "POST", "/api/costs", baseEntry({ category: cat2?._id, note: `ZZPIN ${stamp2} awaiting a decision` }));
    ok("QA-2295 [precondition] the raiser's cost PARKS rather than landing in the ledger",
      posted.status === 202 && posted.data?.queued === true,
      `got ${posted.status} ${JSON.stringify(posted.data ?? {}).slice(0, 160)}`);

    const pending = ((await req(admin, "GET", "/api/approvals?status=Pending")).data?.items ?? [])
      .find((r) => String(r.summary ?? "").includes(stamp2) || String(r.payload?.note ?? "").includes(stamp2));
    ok("QA-2295 [precondition] the request reached the approver's queue", !!pending, "not found");

    if (pending) {
      const rej = await req(admin, "POST", `/api/approvals/${pending._id}`, { decision: "Rejected", note: REASON });
      ok("QA-2295 [precondition] the approver rejects it WITH a reason", rej.status === 200, `got ${rej.status}`);

      // The API half, kept because it is the thing that was already true and hid the defect.
      const minePayload = ((await req(raiser, "GET", "/api/approvals?mine=1")).data?.items ?? [])
        .find((r) => String(r._id) === String(pending._id));
      ok("QA-2295: the reason is in the raiser's own PAYLOAD - it always was, which is why no API pin caught this",
        String(minePayload?.decision_note ?? "").includes(stamp2),
        `decision_note=${JSON.stringify(minePayload?.decision_note ?? null)}`);
      // QA-2356 (checker, cycle 1): rendering `decision_note` handed the approver's typed figure to
      // a reader the SAME route blinds one line earlier - it stripped the amount from the payload
      // and then published it inside the reason. The mask named `summary` and only `summary`, so
      // the moment a second free-text field appeared on the row the money walked back out.
      {
        const blindEmail = `zzfin.blind.${stamp2}@vidysea-test.local`;
        const mk = await req(admin, "POST", "/api/users", { name: `ZZFIN BLIND ${stamp2}`, email: blindEmail, password: PW, role: "Admin", can_edit: true, location_scope: [] });
        ok("QA-2356 [precondition] a reader WITHOUT finance.view exists", mk.status === 201, `got ${mk.status}`);
        const blind = await login(blindEmail, PW);
        // The list defaults to status=Pending and this row is Rejected, so a bare GET can never
        // contain it - the first version of this pin reported `null` three times and would have
        // been read as "no leak". Ask for the status the row actually has.
        const seen = ((await req(blind, "GET", "/api/approvals?status=Rejected")).data?.items ?? [])
          .find((r) => String(r._id) === String(pending._id));
        ok("QA-2356 [precondition] that reader really is blind to the money - the payload amount is stripped",
          !!seen && seen.payload?.amount === undefined,
          `payload.amount=${JSON.stringify(seen?.payload?.amount ?? null)} - if this is visible the pin below proves nothing`);
        ok("QA-2356: the rejection REASON does not leak the figure the same response just stripped",
          !!seen && !/₹\s?5/.test(String(seen.decision_note ?? "")),
          `decision_note=${JSON.stringify(seen?.decision_note ?? null)} - the amount is redacted from the payload and published in the reason`);
        ok("QA-2356 [discrimination] ...while the rest of the reason survives, so this is redaction and not deletion",
          !!seen && String(seen.decision_note ?? "").includes(`ZZPIN-${stamp2}`),
          `decision_note=${JSON.stringify(seen?.decision_note ?? null)} - over-redaction hides the reason as effectively as the leak did`);
      }
      ok("QA-2296: the decision TIME is stored, not only the request time",
        !!minePayload?.decided_at && String(minePayload.decided_at) !== String(minePayload.createdAt),
        `decided_at=${JSON.stringify(minePayload?.decided_at ?? null)} createdAt=${JSON.stringify(minePayload?.createdAt ?? null)}`);

      // ---- and now the half that only a browser can answer ----
      try {
        browser2 = await chromium.launch({ headless: true });
      } catch (e) {
        // Not a skip. A missing browser means this block verified NOTHING, and it says so in red.
        ok("QA-2295 [precondition] chromium launches from the `playwright` devDependency", false,
          String(e.message).slice(0, 200) + " -- run `npx playwright install chromium`");
        throw e;
      }
      ctx2 = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
      const page2 = await ctx2.newPage();

      await page2.goto(BASE, { waitUntil: "networkidle" });
      const box2 = page2.locator('input[type="email"], input[name="email"]').first();
      if (await box2.count()) {
        await box2.fill(email2);
        await page2.locator('input[type="password"]').first().fill(PW);
        await page2.locator('button[type="submit"]').first().click();
        await page2.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
      }
      ok("QA-2295 [precondition] the raiser's BROWSER is signed in, not sitting on the login screen",
        !/login/i.test(page2.url()), page2.url());

      await page2.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
      // The page fetches client-side; wait for its own content rather than a stopwatch. A fixed
      // sleep on a slow runner produces the defect's exact signature and gets a real pin dismissed
      // as flaky.
      await page2.waitForFunction(
        (s) => /My submissions|All cost entries|Costs/i.test(document.body.innerText),
        undefined, { timeout: 45000 },
      ).catch(() => {});
      const bodyText = await page2.locator("body").innerText();

      const ownRights = await req(raiser, "GET", "/api/permissions/me");
      ok("finance read-only UI [precondition]: this browser persona has finance.view but not finance.approve edit",
        ownRights.data?.levels?.["finance.view"] === "edit" && !ownRights.data?.levels?.["finance.approve"],
        JSON.stringify(ownRights.data?.levels ?? {}));
      const ledgerRows = page2.locator("tbody tr");
      ok("finance read-only UI [precondition]: the finance.view browser has a ledger row to try to open",
        await ledgerRows.count() > 0, `rows=${await ledgerRows.count()}`);
      if (await ledgerRows.count()) await ledgerRows.last().click();
      await page2.waitForTimeout(100);
      const afterReadOnlyClick = await page2.locator("body").innerText();
      ok("finance read-only UI: row click cannot open edit and delete/payment controls are absent without finance.approve:edit",
        !/Edit cost entry/i.test(afterReadOnlyClick)
          && !/Mark payment done/i.test(afterReadOnlyClick)
          && !/^Delete$/m.test(afterReadOnlyClick),
        afterReadOnlyClick.slice(0, 300));

      // THE MUTANT CAUGHT THIS ASSERTION, NOT THE CODE (2026-09-09). It used to test
      // `bodyText.includes(stamp2)`, and `stamp2` is in BOTH the rejection REASON and the cost's
      // own note - so on the pre-fix build, where "My submissions" is not rendered at all, the
      // stamp was still on the page via the entry itself and this pin passed over the exact defect
      // it is named for. A pin that is green on the broken build and green on the fixed one has
      // measured nothing. The reason string is the only text that exists SOLELY in
      // `decision_note`, so that is what has to appear.
      ok("QA-2295: a raiser WITH finance.view can READ the rejection reason on their own screen",
        bodyText.includes(REASON),
        `the /costs page does not contain the reason "${REASON}". This is the defect: the note is in the payload and on no screen the raiser can reach. body starts: ${bodyText.slice(0, 240)}`);
      ok("QA-2295 [discrimination] the reason is not merely the cost's own note echoed back",
        !bodyText.includes(`ZZPIN ${stamp2} awaiting a decision`) || bodyText.includes(REASON),
        `the page shows the entry's note but not the approver's reason - that is the defect wearing the pin's clothes`);
      ok("QA-2295: ...and the entry is shown as Rejected beside it, so the reason has something to explain",
        /Rejected/i.test(bodyText),
        `no "Rejected" anywhere on the raiser's costs page`);

      // QA-2357 (checker, cycle 1): the admin/page.tsx half of this unit was pinned by NOTHING -
      // delete either render and the suite stayed 50/0, which makes QA-2296's fix indistinguishable
      // from its absence. The one QA-2296 assertion tested STORAGE, which nothing disputed. So the
      // approver's own screen is driven too, in the same browser run.
      {
        const actx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const ap = await actx.newPage();
          await ap.goto(BASE, { waitUntil: "networkidle" });
          const ab = ap.locator('input[type="email"], input[name="email"]').first();
          if (await ab.count()) {
            await ab.fill("admin@vidysea.com");
            await ap.locator('input[type="password"]').first().fill((process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
            await ap.locator('button[type="submit"]').first().click();
            await ap.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          await ap.goto(`${BASE}/admin?tab=Approvals`, { waitUntil: "domcontentloaded" });
          // Find the status filter by its OPTIONS, never by position - a new <select> above it
          // would silently make this pin drive the wrong control.
          // FLAKY ONCE, FIXED HERE: the first version passed one run and failed the next on the
          // IDENTICAL build. It selected before the option list had rendered and swallowed the
          // error, so the page stayed on its default filter and the row was simply absent. A pin
          // that fails intermittently is worse than one that fails always - it gets dismissed as
          // noise, which is how a real defect gets waved through. It now waits for the control,
          // asserts the selection took, and re-tries once through the 'all' option.
          const pickStatus = async (want) => {
            const sels = ap.locator("select");
            await ap.waitForFunction((requested) => Array.from(document.querySelectorAll("select option"))
              .some((option) => option.textContent?.trim().toLowerCase() === requested.toLowerCase()),
            want, { timeout: 30000 }).catch(() => {});
            for (let n = 0; n < (await sels.count()); n++) {
              const opts = await sels.nth(n).locator("option").allTextContents();
              const hit = opts.find((o) => o.trim().toLowerCase() === want.toLowerCase());
              if (!hit) continue;
              await sels.nth(n).selectOption({ label: hit });
              return true;
            }
            return false;
          };
          const picked = await pickStatus("Rejected");
          ok("QA-2295 [precondition] the approvals screen has a status filter offering Rejected",
            picked, "no <select> on /admin?tab=Approvals carries a 'Rejected' option - the pin below cannot reach the row it judges");
          let seenIt = await ap.waitForFunction((s) => document.body.innerText.includes(s), REASON, { timeout: 30000 }).then(() => true).catch(() => false);
          if (!seenIt) {
            await pickStatus("All").catch(() => false);
            seenIt = await ap.waitForFunction((s) => document.body.innerText.includes(s), REASON, { timeout: 20000 }).then(() => true).catch(() => false);
          }
          const abody = await ap.locator("body").innerText();
          ok("QA-2295: the approver's own screen shows the reason that was typed",
            abody.includes(REASON),
            `/admin?tab=Approvals does not contain "${REASON}" - the render is unpinned and could be deleted unnoticed. body starts: ${abody.slice(0, 240)}`);
          // ANCHORED TO OUR OWN ROW, and that is the whole fix. The first version took
          // `indexOf("decided by")` - the FIRST decided row anywhere on the screen, which with 13
          // requests in the queue is usually somebody else's, seeded without a decision time. So
          // the pin passed or failed depending on what else happened to be in the list, which is
          // exactly the flakiness that gets a real red dismissed as noise.
          ok("QA-2296: the DECISION time is on that screen, not only the request time",
            (() => { const z = abody.indexOf(`ZZPIN-${stamp2}`); const anchor = z >= 0 ? z : abody.indexOf(`ZZPIN ${stamp2}`); if (anchor < 0) return false; const row = abody.slice(Math.max(0, anchor - 400), anchor + 200); const k = row.indexOf("decided by"); return k >= 0 && /·[^·]*\d/.test(row.slice(k, k + 200)); })(),
            `no 'decided by X · <time>' on OUR OWN row (${stamp2}) on the approvals screen - QA-2296 renders decided_at and nothing asserted it. body starts: ${abody.slice(0, 240)}`);
        } finally {
          try { await actx.close(); } catch {}
        }
      }

      // QA-2368 (checker, cycle 2): the empty-state fix was the smallest change in the commit and
      // the only one with no assertion - revert `(mine.length > 0 || postOnly)` to `mine.length > 0`
      // and the suite stayed byte-identical while a real browser took two assertions red. Precisely
      // as deletable as the two renders this cycle was called in to pin.
      {
        const pctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const pEmail = `zzfin.postonly.${stamp2}@vidysea-test.local`;
          const pm = await req(admin, "POST", "/api/users", { name: `ZZFIN POSTONLY ${stamp2}`, email: pEmail, password: PW, role: "Operations", can_edit: true, location_scope: [] });
          ok("QA-2368 [precondition] a POST-ONLY raiser exists with nothing submitted", pm.status === 201, `got ${pm.status}`);
          const pp = await pctx.newPage();
          await pp.goto(BASE, { waitUntil: "networkidle" });
          const pb = pp.locator('input[type="email"], input[name="email"]').first();
          if (await pb.count()) {
            await pb.fill(pEmail);
            await pp.locator('input[type="password"]').first().fill(PW);
            await pp.locator('button[type="submit"]').first().click();
            await pp.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          await pp.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
          await pp.waitForFunction(() => /My submissions|Post a cost|Costs/i.test(document.body.innerText), undefined, { timeout: 45000 }).catch(() => {});
          const pbody = await pp.locator("body").innerText();
          ok("QA-2368: a post-only raiser with NO submissions still sees the section and its empty state",
            /My submissions/i.test(pbody) && /Nothing submitted yet/i.test(pbody),
            `the /costs page shows no My-submissions empty state - the section vanishes entirely, which reads as a broken page rather than an empty one. body starts: ${pbody.slice(0, 240)}`);
        } finally {
          try { await pctx.close(); } catch {}
        }
      }

      // The new-head request uses a different action name (`costcategory.create`) from an
      // ordinary parked cost (`cost.post`). Drive the actual Operations screen so a filter that
      // accidentally keeps only the old action cannot pass on API evidence alone.
      {
        const uctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const up = await uctx.newPage();
          await up.goto(BASE, { waitUntil: "networkidle" });
          const ub = up.locator('input[type="email"], input[name="email"]').first();
          if (await ub.count()) {
            await ub.fill("ops@vidysea.com");
            await up.locator('input[type="password"]').first().fill(PW);
            await up.locator('button[type="submit"]').first().click();
            await up.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          await up.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
          const shown = await up.waitForFunction(
            (name) => document.body.innerText.includes(String(name)), proposedHeadForMine,
            { timeout: 45000 },
          ).then(() => true).catch(() => false);
          const ubody = await up.locator("body").innerText();
          ok("My submissions UI: the unknown-head request is visible to its raiser alongside ordinary cost requests",
            shown && /My submissions/i.test(ubody),
            `unknown head ${proposedHeadForMine} is absent from the Operations /costs screen. body starts: ${ubody.slice(0, 260)}`);
        } finally {
          try { await uctx.close(); } catch {}
        }
      }

      // ---- QA-1977: an unapproved head SAYS so wherever it is offered, and an old head does not ----
      // Driven in a browser because the defect class is rendered: the API can carry the flag while
      // the picker and the master list silently show the head as if it were approved.
      if (qa1977Ui.pendingId && qa1977Ui.legacyId) {
        const login = async (ctx, email, pw) => {
          const p = await ctx.newPage();
          await p.goto(BASE, { waitUntil: "networkidle" });
          const b = p.locator('input[type="email"], input[name="email"]').first();
          if (await b.count()) {
            await b.fill(email);
            await p.locator('input[type="password"]').first().fill(pw);
            await p.locator('button[type="submit"]').first().click();
            await p.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          return p;
        };
        const optionText = (p, id) => p.waitForFunction(
          (v) => [...document.querySelectorAll("option")].find((o) => o.value === v)?.textContent ?? null,
          id, { timeout: 45000 },
        ).then((h) => h.jsonValue()).catch(() => null);
        const octx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const op = await login(octx, "ops@vidysea.com", PW);
          await op.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
          const pendingText = await optionText(op, qa1977Ui.pendingId);
          const legacyText = await optionText(op, qa1977Ui.legacyId);
          ok("QA-1977 UI: on the Operations cost form the unapproved head is offered AND marked \"(not approved)\"",
            typeof pendingText === "string" && pendingText.includes(qa1977Ui.pendingName) && pendingText.includes("(not approved)"),
            `option text: ${JSON.stringify(pendingText)}`);
          ok("QA-1977 UI: ...while a head with no flag (written before this change) is offered with no such mark",
            typeof legacyText === "string" && !/not approved|rejected/i.test(legacyText),
            `option text: ${JSON.stringify(legacyText)}`);
        } finally {
          try { await octx.close(); } catch {}
        }
        const mctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const mp = await login(mctx, "admin@vidysea.com", (process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
          await mp.goto(`${BASE}/admin?tab=${encodeURIComponent("Master Lists")}`, { waitUntil: "networkidle" });
          const rowText = (id) => mp.waitForFunction(
            (v) => document.querySelector(`[data-cost-head-id="${v}"]`)?.textContent ?? null,
            id, { timeout: 45000 },
          ).then((h) => h.jsonValue()).catch(() => null);
          const pendingRow = await rowText(qa1977Ui.pendingId);
          const legacyRow = await rowText(qa1977Ui.legacyId);
          ok("QA-1977 UI: the Admin cost-heads list marks the unapproved head \"Not approved\"",
            typeof pendingRow === "string" && pendingRow.includes(qa1977Ui.pendingName) && pendingRow.includes("Not approved"),
            `row: ${JSON.stringify(pendingRow)?.slice(0, 200)}`);
          ok("QA-1977 UI: ...and does not mark an old head with no flag",
            typeof legacyRow === "string" && !/Not approved|Rejected/.test(legacyRow),
            `row: ${JSON.stringify(legacyRow)?.slice(0, 200)}`);
        } finally {
          try { await mctx.close(); } catch {}
        }
      } else {
        ok("QA-1977 UI [precondition]: the API block left a Pending head and an unflagged head to look at", false, JSON.stringify(qa1977Ui));
      }

      // ---- QA-1977 5B: a NON-Admin finance approver can find and sign off a pending head ----
      // /admin (and with it the Approvals tab) is Admin-only, so an approve right that only the API
      // honours would be a right nobody can use from the product. Driven as the non-Admin holder.
      if (qa5bUi.finEmail && qa5bUi.headId && qa5bUi.reqId) {
        const fctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const fp = await fctx.newPage();
          await fp.goto(BASE, { waitUntil: "networkidle" });
          const fb = fp.locator('input[type="email"], input[name="email"]').first();
          if (await fb.count()) {
            await fb.fill(qa5bUi.finEmail);
            await fp.locator('input[type="password"]').first().fill(PW);
            await fp.locator('button[type="submit"]').first().click();
            await fp.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          await fp.goto(`${BASE}/finance`, { waitUntil: "networkidle" });
          const own = fp.locator(`[data-head-approval="${qa5bUi.ownReqId}"]`);
          const ownSeen = qa5bUi.ownReqId ? await own.waitFor({ timeout: 45000 }).then(() => true).catch(() => false) : false;
          const ownText = ownSeen ? await own.innerText() : "";
          // approval-withdraw: the raiser's own Pending head row now carries ONE button - Withdraw - and still never Approve / Reject.
          ok("QA-1977 5B UI: on a head they added THEMSELVES the approver gets no Approve/Reject - only the note that someone else must sign it off (and a Withdraw)",
            ownSeen && ownText.includes(qa5bUi.ownName) && /another finance approver must sign it off/i.test(ownText)
              && (await own.getByRole("button", { name: /Approve|Reject/ }).count()) === 0
              && (await own.getByRole("button").count()) === 1 && (await own.getByRole("button", { name: "Withdraw", exact: true }).count()) === 1,
            `own row seen=${ownSeen} text=${JSON.stringify(ownText.slice(0, 200))}`);
          const row = fp.locator(`[data-head-approval="${qa5bUi.reqId}"]`);
          const seen = await row.waitFor({ timeout: 45000 }).then(() => true).catch(() => false);
          const rowText = seen ? await row.innerText() : "";
          ok("QA-1977 5B UI: a non-Admin finance approver sees the pending head on /finance, named, with an Approve control",
            seen && rowText.includes(qa5bUi.headName) && (await row.getByRole("button", { name: /^Approve$/ }).count()) === 1,
            `row seen=${seen} text=${JSON.stringify(rowText.slice(0, 200))}`);
          if (seen) {
            await row.getByRole("button", { name: /^Approve$/ }).click();
            const gone = await row.waitFor({ state: "detached", timeout: 30000 }).then(() => true).catch(() => false);
            const after = await rawCategories.findOne({ _id: new ObjectId(qa5bUi.headId) });
            ok("QA-1977 5B UI: ...and approving it there flips the head to Approved and clears it from the list",
              gone && after?.approval_status === "Approved", `gone=${gone} flag=${after?.approval_status}`);
          }
        } finally {
          try { await fctx.close(); } catch {}
        }
      } else {
        ok("QA-1977 5B UI [precondition]: the API block left a pending head and a non-Admin approver", false, JSON.stringify(qa5bUi));
      }

      // ---- Q-1006a: a new head is reached THROUGH the dropdown's Others, never typed beside it ----
      // Umesh, 2026-10-06: *"drop down k sath new category add krenge tho vo others k though add hogi so
      // that we have proper labels"*. Two persona walks on /costs (Operations and Admin), and the
      // no-Other deployment, where the picker itself must offer "Others (add a new head)".
      {
        const signIn = async (ctx, email, pw) => {
          const p = await ctx.newPage();
          await p.goto(BASE, { waitUntil: "networkidle" });
          const b = p.locator('input[type="email"], input[name="email"]').first();
          if (await b.count()) {
            await b.fill(email);
            await p.locator('input[type="password"]').first().fill(pw);
            await p.locator('button[type="submit"]').first().click();
            await p.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          return p;
        };
        const openForm = async (p) => {
          await p.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
          const cat = p.locator("label", { hasText: /^Category/ }).locator("select");
          await cat.waitFor({ timeout: 45000 });
          await p.waitForFunction(() => document.querySelectorAll("label select option").length > 6, undefined, { timeout: 45000 }).catch(() => {});
          return cat;
        };
        const fillRest = async (p, amount, note) => {
          // .first(): a finance.view holder (the Admin walk) also gets the ledger's own "Location"
          // filter further down the page; the entry form's field comes first.
          await p.locator("label", { hasText: /^Location/ }).locator("select").first().selectOption({ index: 1 });
          await p.locator("label", { hasText: /^Amount/ }).locator("input").fill(String(amount));
          await p.locator("label", { hasText: /^Description/ }).locator("input").fill(note);
          await attachCostBill(p); // #11: a new cost needs its bill, so the Add assertions below test the HEAD rule, not a missing bill
        };
        const addBtn = (p) => p.getByRole("button", { name: /^Add$/ });
        const waitHead = async (name) => {
          for (let i = 0; i < 60; i++) {
            const h = await rawCategories.findOne({ name });
            if (h) return h;
            await new Promise((r) => setTimeout(r, 500));
          }
          return null;
        };
        // The head row is written BEFORE its request (and before the parked cost), so the browser
        // arms poll for the request too - reading it the instant the head appears raced (green3).
        const waitApproval = async (filter) => {
          for (let i = 0; i < 60; i++) {
            const r = await rawApprovals.findOne(filter);
            if (r) return r;
            await new Promise((res) => setTimeout(res, 500));
          }
          return null;
        };
        const otherValue = (cat) => cat.locator("option").evaluateAll((os) =>
          (os.find((o) => /^(others?|miscellaneous|misc)$/i.test((o.textContent ?? "").trim())) ?? { value: "" }).value);

        // Operations, with the seeded "Other" head present.
        const opsName = `ZZ Ops Walk Head ${stamp}`;
        const octx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const op = await signIn(octx, "ops@vidysea.com", PW);
          const cat = await openForm(op);
          const nameBox = op.getByLabel("Name of the new cost head");
          const hiddenAtStart = (await nameBox.count()) === 0;
          const ov = await otherValue(cat);
          if (ov) await cat.selectOption(ov);
          const shown = await nameBox.waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
          const hint = shown ? await op.locator("[data-new-head-hint]").innerText() : "";
          // Owner 22:00 "Others needs a name": with Others chosen and no name typed, the hint says so in
          // the server's own words and Add stays disabled (a cost cannot be filed under Others itself).
          if (shown) await fillRest(op, 321, `Q-1006a ops walk ${stamp}`);
          const disabledNoName = shown ? await addBtn(op).isDisabled() : false;
          ok("Q-1006a UI (Operations): no head-name box until Others is chosen in the dropdown; choosing it reveals the box, and with no name the hint says 'name the new head' and Add is disabled",
            hiddenAtStart && !!ov && shown && /name the new head/i.test(hint) && /cannot be filed under/i.test(hint) && disabledNoName,
            `hiddenAtStart=${hiddenAtStart} other=${!!ov} shown=${shown} disabled=${disabledNoName} hint=${JSON.stringify(hint)}`);
          if (shown) {
            await nameBox.fill(`ZZ Hint Probe ${stamp}`);
            const okHint = await op.locator("[data-new-head-hint]").innerText();
            ok("Q-1006a UI (Operations): ...with a proper name typed, the hint says the head is added not approved and ANOTHER finance approver reviews it",
              /not approved/i.test(okHint) && /another finance approver will review/i.test(okHint), `hint=${JSON.stringify(okHint)}`);
            await nameBox.fill("Others");
            const refusedHint = await op.locator("[data-new-head-hint]").innerText();
            await fillRest(op, 321, `Q-1006a ops walk ${stamp}`);
            const disabledOnOthers = await addBtn(op).isDisabled();
            ok("Q-1006a UI (Operations): typing 'Others' as the name is refused on the form, in the server's words, and Add stays disabled",
              /not a label/i.test(refusedHint) && disabledOnOthers, `hint=${JSON.stringify(refusedHint)} disabled=${disabledOnOthers}`);
            await nameBox.fill(opsName);
            await addBtn(op).click();
            const h = await waitHead(opsName);
            const hr = h ? await waitApproval({ action: "costcategory.create", entity_id: h._id }) : null;
            ok("Q-1006a UI (Operations): Add creates the head under exactly the typed label, NOT approved, with its head-approval request",
              h?.approval_status === "Pending" && hr?.payload?.kind === "head-approval" && hr?.payload?.name === opsName,
              `head=${h?.name ?? "none"} flag=${h?.approval_status} req=${hr?.payload?.kind}`);
          }
        } finally {
          try { await octx.close(); } catch {}
        }

        // The no-Other deployment (reconcile-workbook's list can lack one): the PICKER offers the route.
        const seededOther = await rawCategories.findOne({ name: { $regex: "^(others?|miscellaneous|misc)$", $options: "i" } });
        const parkedName = `ZZ Parked Other ${stamp}`;
        if (seededOther) await rawCategories.updateOne({ _id: seededOther._id }, { $set: { name: parkedName } });
        const sentName = `ZZ Sentinel Head ${stamp}`;
        const sctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const sp = await signIn(sctx, "ops@vidysea.com", PW);
          const cat = await openForm(sp);
          const labels = await cat.locator("option").allTextContents();
          const offered = labels.some((t) => t.trim() === "Others (add a new head)");
          const nameBox = sp.getByLabel("Name of the new cost head");
          const hiddenAtStart = (await nameBox.count()) === 0;
          ok("Q-1006a UI (no Other head): the dropdown itself offers 'Others (add a new head)', and there is NO free-text head box until it is chosen",
            !!seededOther && !labels.some((t) => /^(others?|miscellaneous|misc)$/i.test(t.trim())) && offered && hiddenAtStart,
            `parkedOther=${!!seededOther} offered=${offered} hiddenAtStart=${hiddenAtStart}`);
          if (offered) {
            await cat.selectOption({ label: "Others (add a new head)" });
            const shown = await nameBox.waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
            await fillRest(sp, 322, `Q-1006a sentinel walk ${stamp}`);
            const disabledEmpty = await addBtn(sp).isDisabled();
            ok("Q-1006a UI (no Other head): choosing it reveals the name box with its hint, and Add stays disabled until a name is typed",
              shown && (await sp.locator("[data-new-head-hint]").count()) === 1 && disabledEmpty,
              `shown=${shown} disabledEmpty=${disabledEmpty}`);
            if (shown) {
              await nameBox.fill(sentName);
              // Senior review: the server overwrites `category` whenever a name is given, so a leaked
              // sentinel would be silently repaired there. Read what the BROWSER actually sends.
              const sentBodies = [];
              sp.on("request", (r) => { if (r.method() === "POST" && /\/api\/costs(\?|$)/.test(r.url())) sentBodies.push(r.postData() ?? ""); });
              await addBtn(sp).click();
              const h = await waitHead(sentName);
              const parked = h ? await waitApproval({ action: "cost.post", "payload.category": { $in: [String(h._id), h._id] } }) : null;
              const leaked = sentBodies.filter((b) => b.includes("__new_head__")).length + (sentBodies.length ? 0 : 1);
              ok("Q-1006a UI (no Other head): Add creates the head (not approved) and files the cost under IT - the sentinel never reaches the server",
                h?.approval_status === "Pending" && !!parked && leaked === 0,
                `head=${h?.name ?? "none"} flag=${h?.approval_status} costFiledUnderIt=${!!parked} sentinelRows=${leaked}`);
            }
          }
        } finally {
          try { await sctx.close(); } catch {}
          if (seededOther) await rawCategories.updateOne({ _id: seededOther._id }, { $set: { name: seededOther.name } });
        }

        // Admin: the same route, the truthful hint for an Admin, and the head is made approved.
        const admName = `ZZ Admin Walk Head ${stamp}`;
        const actx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const ap = await signIn(actx, "admin@vidysea.com", (process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
          const cat = await openForm(ap);
          const nameBox = ap.getByLabel("Name of the new cost head");
          const hiddenAtStart = (await nameBox.count()) === 0;
          const ov = await otherValue(cat);
          if (ov) await cat.selectOption(ov);
          const shown = await nameBox.waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
          // DELIBERATE CONTRACT CHANGE (owner 22:00, "Admin heads also wait"): these two pins asserted the
          // Admin hint said "made straight away" and that Add made the head approved with no request.
          if (shown) await nameBox.fill(admName);
          const hint = shown ? await ap.locator("[data-new-head-hint]").innerText() : "";
          ok("Q-1006a UI (Admin): the same Others route, and the Admin is told the SAME thing as everyone - added not approved, another finance approver reviews it",
            hiddenAtStart && shown && /not approved/i.test(hint) && /another finance approver will review/i.test(hint) && !/straight away under/i.test(hint),
            `hiddenAtStart=${hiddenAtStart} shown=${shown} hint=${JSON.stringify(hint)}`);
          if (shown) {
            await fillRest(ap, 323, `Q-1006a admin walk ${stamp}`);
            await addBtn(ap).click();
            const h = await waitHead(admName);
            const hr = h ? await waitApproval({ action: "costcategory.create", entity_id: h._id }) : null;
            ok("Q-1006a UI (Admin): Add creates the head NOT approved (Pending) with its head-approval request - an Admin's head waits too",
              h?.approval_status === "Pending" && hr?.payload?.kind === "head-approval", `head=${h?.name ?? "none"} flag=${h?.approval_status} req=${hr?.payload?.kind}`);
          }
        } finally {
          try { await actx.close(); } catch {}
        }
      }

      // ---- QA-2518: "No cost head matches" was unreachable in the only case that needs it ----
      //
      // Filed by the live -305 checker and reproduced there both ways in a real browser. The
      // picker forces two rows into the rendered list on purpose - a matched subhead's PARENT, and
      // the row currently SELECTED (hiding the selected row would blank the select while `value`
      // still points at it). The sentence under the select was gated on `shown.length === 0`, which
      // is a question about the rendered list, not about the search. With ANY head selected that
      // length is never 0, so the explanation was withheld in exactly the case that reads as a
      // broken taxonomy, and offered only when the empty list already said it.
      //
      // THIS IS DRIVEN IN A BROWSER, not asserted structurally, because the defect is a rendered
      // condition and a structural pin would only prove the string exists in the file - it did
      // exist, the whole time, unreachable.
      //
      // Both arms carry the GUARANTEE beside the message, not instead of it: the selected row must
      // STILL be in the options. "The message renders now" and "the forcing rule was deleted" have
      // identical message-visible readings, and only the option list tells them apart. That is this
      // project's fixed-guard-vs-deleted-guard shape, and the arm exists to be red if a future
      // change closes this by dropping `needed.add(String(value))`.
      {
        const qctx = await browser2.newContext({ viewport: { width: 1400, height: 1000 } });
        try {
          const qp = await qctx.newPage();
          await qp.goto(BASE, { waitUntil: "networkidle" });
          const qb = qp.locator('input[type="email"], input[name="email"]').first();
          if (await qb.count()) {
            await qb.fill("admin@vidysea.com");
            await qp.locator('input[type="password"]').first().fill((process.env.ADMIN_PASSWORD || (() => { throw new Error("ADMIN_PASSWORD env var is required (no default)"); })()));
            await qp.locator('button[type="submit"]').first().click();
            await qp.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
          }
          await qp.goto(`${BASE}/costs`, { waitUntil: "networkidle" });
          const search = qp.locator('input[aria-label="Search cost heads"]').first();
          const appeared = await search.waitFor({ state: "visible", timeout: 45000 }).then(() => true).catch(() => false);
          ok("QA-2518 [precondition] the cost-head search box is on the Add-cost form in a real browser",
            appeared, "no input[aria-label=\"Search cost heads\"] on /costs - every arm below would be vacuous");

          if (appeared) {
            // The select is the picker's own - the one immediately after the search box.
            const sel = qp.locator('input[aria-label="Search cost heads"] ~ select').first();
            const readOpts = () => sel.evaluate((el) => Array.from(el.options).map((o) => o.value).filter(Boolean));
            const msgVisible = () => qp.locator('text=/No cost head matches/').count().then((n) => n > 0);

            const optionsBefore = await readOpts();
            // Captured before any typing, so nothing downstream depends on the list still being intact.
            const labelBefore = await sel.evaluate((el) => {
              const o = Array.from(el.options).find((x) => x.value);
              return String(o?.textContent || "").trim();
            });
            ok("QA-2518 [precondition] the picker offers at least one real cost head before any typing",
              optionsBefore.length > 0, `options=${optionsBefore.length}`);

            // ARM 1 - the case the message could never reach: a head SELECTED, a term matching nothing.
            const pick = optionsBefore[0];
            if (pick) {
              await sel.selectOption(pick);
              await search.fill("zzzz-no-such-cost-head-zzzz");
              await qp.waitForTimeout(250);
              const optsSelected = await readOpts();
              const saidSo = await msgVisible();
              ok("QA-2518: with a head SELECTED, a search that matches nothing says so in words",
                saidSo,
                `the picker collapsed to ${JSON.stringify(optsSelected)} and rendered no explanation - which is the pre-fix reading, where "no cost head matches" was gated on the rendered list rather than on the search`);
              ok("QA-2518: ...and the selected row is STILL offered, so the message did not arrive by deleting the rule that keeps it",
                optsSelected.includes(String(pick)),
                `selected head ${pick} vanished from the options (${JSON.stringify(optsSelected)}) - the select now shows nothing while the form would still post that head. A message-only assertion would have stayed green through exactly this.`);
            }

            // ARM 2 - the message must not become permanent furniture. A term that DOES match is the
            // only thing that distinguishes "reachable now" from "always on".
            // QA-2527: read the word from the label captured BEFORE any term was typed. The first
            // version read it off the live select AFTER the no-match term was in the box, which made
            // this arm depend on arm 1b's subject still being there - so under the mutation that
            // deletes `needed.add(String(value))` the word evaluated to empty and this arm SILENTLY
            // DID NOT RUN. Five lines printed where the fixed build prints six, and nothing in the
            // output said an arm had gone missing. An arm that can vanish is an arm that cannot fail.
            const word = String(labelBefore).split(/\s+/).filter((w) => w.length >= 4)[0] || "";
            ok("QA-2518 [precondition] a searchable word was captured from the first head's label",
              !!word, `no word of 4+ characters in ${JSON.stringify(labelBefore)} - arm 2 below would not run, and a branch that skips itself reports as silence rather than as red`);
            if (word) {
              await search.fill(word);
              await qp.waitForTimeout(250);
              const stillSaying = await msgVisible();
              const optsMatch = await readOpts();
              ok("QA-2518: a search that DOES match stays silent - the explanation is conditional, not permanent",
                !stillSaying && optsMatch.length > 0,
                `term "${word}" matched ${optsMatch.length} head(s) and the no-match sentence was rendered anyway - the condition is now always-true, which is the opposite failure and just as useless`);
            }

            // ARM 3 - clearing the search restores the full list. Pinned because the fix touches the
            // same branch that computes `shown`.
            await search.fill("");
            await qp.waitForTimeout(250);
            const optsCleared = await readOpts();
            ok("QA-2518: clearing the search restores every head, and the explanation goes away",
              optsCleared.length === optionsBefore.length && !(await msgVisible()),
              `before=${optionsBefore.length} afterClear=${optsCleared.length}`);
          }
        } finally {
          try { await qctx.close(); } catch {}
        }
      }
    }
  } catch (e) {
    ok("QA-2295: the browser block ran without error", false, String((e && e.message) || e).slice(0, 300));
  } finally {
    try { if (ctx2) await ctx2.close(); } catch {}
    try { if (browser2) await browser2.close(); } catch {}
  }
}


// ---- QA-2461: the per-account mail switch, and QA-2462: a finished batch records rather than parks ----
//
// Both need the cost.post approval rule ON, so it is turned on here and put back below.
{
  await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: true, approver_role: "Admin" });
  const s304 = `qa304-${stamp}`;
  const normalHeadId = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false)?._id;
  ok("QA-2461/2462 [precondition] an ordinary (not pre-approved) cost head exists to post against",
    !!normalHeadId, "none - every arm below would post against nothing");

  // Two Admins in the approver role: one SILENCED, one left alone. The second is what makes the
  // first mean anything - "this account got no mail" and "the mail stopped working entirely" look
  // identical with one recipient, and the whole point of a per-account switch is that it is PER
  // ACCOUNT.
  const mkAdmin = async (tag) => {
    const email = `zz.mail.${tag}.${stamp}@vidysea-test.local`;
    const made = await req(admin, "POST", "/api/users", {
      name: `Mail ${tag} ${stamp}`, email, password: PW, role: "Admin", can_edit: true, location_scope: [],
    });
    return { id: made.data?.item?._id ?? made.data?._id, email, status: made.status };
  };
  const silenced = await mkAdmin("off");
  const noisy = await mkAdmin("on");
  const off = silenced.id ? await req(admin, "PATCH", `/api/users/${silenced.id}`, { mail_enabled: false }) : { status: 0 };
  const readBack = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
    .find((u) => String(u._id) === String(silenced.id));

  ok("QA-2461 [precondition] two approver-role Admins exist and one is silenced, read back from the server",
    silenced.status === 201 && noisy.status === 201 && off.status === 200 && readBack?.mail_enabled === false,
    JSON.stringify({ made: silenced.status, other: noisy.status, patch: off.status, readBack: readBack?.mail_enabled }));

  const parked304 = await req(ops, "POST", "/api/costs", baseEntry({ category: normalHeadId, amount: 640, note: s304 }));
  const rid304 = parked304.data?.item?._id;
  ok("QA-2461 [precondition] a cost parked, so the bell and the mail both fired for the approver role",
    parked304.status === 202 && !!rid304, `got ${parked304.status} - without a parked request every arm below is vacuous`);

  if (rid304) {
    // READ THE MAIL LOG FROM THE DATABASE, NOT THROUGH `/api/test-email`. That endpoint returns the
    // LAST TWENTY rows (test-email/route.ts:19, `.limit(20)`), and by this point in the wall the CI
    // database holds 1,600+ of them - and `mailUsersByRole` writes one per active Admin, of which
    // earlier suites have created many. My first version read through that endpoint and got an EMPTY
    // list for both accounts, which is not "no mail was written": 14 rows addressed to these two
    // admins existed the whole time. A cap returns true rows and hides that they are a subset - the
    // same class as the `/api/approvals` 100-row cap and as a `grep | head -N`, both of which cost
    // this project a wrong conclusion today.
    // AND WAIT FOR THEM, because the mail is FIRE-AND-FORGET. `requireApproval` calls
    // `mailUsers(...)/mailUsersByRole(...)` with a bare `.catch(() => {})` and never awaits it, so
    // the 202 returns BEFORE any MailLog row exists. My first two versions read the log immediately
    // and got an empty list both times - once through a 20-row cap, and once, after fixing that,
    // through this race. Both printed `rows=0`, which reads as "no mail was written" and meant "I
    // looked too early": the rows were all there seconds later. Poll instead of assuming.
    // AND POLL UNTIL THE ROW I ACTUALLY WANT EXISTS, not until ANY row does. `mailUsersByRole`
    // writes one row per recipient in a loop with an await, so returning on the FIRST row and then
    // filtering for a specific account is the same race one level down - it would print the same
    // reassuring `rows=0` for a recipient whose row was still being written. Found by the peer
    // checker reading the fix for the previous race.
    const waitForMail = async (id, match = () => true) => {
      for (let i = 0; i < 60; i++) {
        const rows = await rawDb.collection("maillogs").find({ entity_id: new ObjectId(String(id)) }).toArray();
        if (rows.filter(match).length) return rows;
        await new Promise((r) => setTimeout(r, 250));
      }
      return [];
    };
    const addressed = (e) => (m) => String(m.to ?? "").toLowerCase() === e.toLowerCase();
    // wait for BOTH accounts' rows, since the whole claim is a comparison between them
    await waitForMail(rid304, addressed(silenced.email));
    const mail304 = await waitForMail(rid304, addressed(noisy.email));
    const forSilenced = mail304.filter((m) => String(m.to ?? "").toLowerCase() === silenced.email.toLowerCase());
    const forNoisy = mail304.filter((m) => String(m.to ?? "").toLowerCase() === noisy.email.toLowerCase());

    // `every()` on an EMPTY array is TRUE, so the first version of this arm passed while the two
    // below it failed on the same empty list - a vacuous green sitting inside the very block written
    // to prevent vacuous greens. It only surfaced because the other two arms existed. Require the
    // rows to BE there before saying anything about their status.
    ok("QA-2461: a silenced account is never SENT the mail",
      forSilenced.length > 0 && forSilenced.every((m) => m.status !== "sent"),
      `rows=${forSilenced.length} ${JSON.stringify(forSilenced.map((m) => ({ status: m.status, reason: m.reason })))}`);

    // SILENCE MUST BE LEGIBLE, NOT ABSENT. -109 records the cost of the other choice: the one case
    // where "did the mail go?" went unanswered was the case where it definitely had not. Filtering
    // the recipient out of the query upstream would have been shorter and would have left no row.
    ok("QA-2461: ...and the reason is ON THE RECORD - a skipped row naming the toggle, not silence",
      forSilenced.length > 0 && forSilenced.some((m) => /mail off for this account/i.test(String(m.reason ?? ""))),
      JSON.stringify(forSilenced.map((m) => ({ status: m.status, reason: m.reason }))));

    // The arm that stops "the toggle works" from being indistinguishable from "mail is broken".
    ok("QA-2461: ...while the account that was NOT silenced still has its own mail row for the same request",
      forNoisy.length > 0 && !forNoisy.some((m) => /mail off for this account/i.test(String(m.reason ?? ""))),
      JSON.stringify({ rows: forNoisy.length, reasons: forNoisy.map((m) => m.reason) }));

    // The switch governs MAIL, not whether the person is told. A silenced Admin must still see it
    // in the bell - otherwise this quietly became "hide the work from them".
    const bell304 = ((await req(admin, "GET", "/api/notifications?status=all")).data?.items ?? [])
      .filter((n) => String(n.entity_id) === String(rid304));
    ok("QA-2461: ...and the in-app alert still exists, because this silences the INBOX and not the person",
      bell304.length > 0, `notifications for this request: ${bell304.length}`);

    // And it reverses, which is the half Umesh actually asked for: "admin chahe to toggle on kar dega".
    await req(admin, "PATCH", `/api/users/${silenced.id}`, { mail_enabled: true });
    const parkedBack = await req(ops, "POST", "/api/costs", baseEntry({ category: normalHeadId, amount: 641, note: `${s304}-back` }));
    const ridBack = parkedBack.data?.item?._id;
    const mailBack = ridBack
      ? (await waitForMail(ridBack, addressed(silenced.email))).filter(addressed(silenced.email))
      : [];
    ok("QA-2461: switching it back ON restores that account's mail - the toggle is not one-way",
      parkedBack.status === 202 && mailBack.length > 0 && !mailBack.some((m) => /mail off for this account/i.test(String(m.reason ?? ""))),
      JSON.stringify({ parked: parkedBack.status, rows: mailBack.length, reasons: mailBack.map((m) => m.reason) }));
  }

  // ---- QA-2462: a cost on a batch that is ALREADY FINISHED is recorded, not queued ----
  const batches304 = (await req(admin, "GET", "/api/batches?limit=500")).data?.items ?? [];
  const finished = batches304.find((b) => ["Completed", "Closed"].includes(String(b.status)));
  const active304 = batches304.find((b) => String(b.status) === "Active");
  ok("QA-2462 [precondition] a finished batch and an Active batch both exist to compare",
    !!finished && !!active304,
    JSON.stringify({ finished: finished?.code, finishedStatus: finished?.status, active: active304?.code }));

  if (finished && active304) {
    // THE ARM THAT STOPS THIS BECOMING "NOTHING NEEDS APPROVAL ANY MORE". If the Active batch also
    // stopped parking, the change would have removed the queue rather than narrowed it - and every
    // other arm here would still be green.
    const onActive = await req(ops, "POST", "/api/costs", baseEntry({
      category: normalHeadId, batch: active304._id, amount: 642, note: `${s304}-active`,
    }));
    ok("QA-2462: a cost on an ACTIVE batch still parks for approval - the queue was narrowed, not removed",
      onActive.status === 202, `got ${onActive.status}`);

    // QA-2469 (peer checker, pre-push): THE ARM THAT CLOSES THE ESCALATION, and it has to come
    // first because without it the two below describe a money door anyone can reach.
    // `/api/batches/[id]/transition` needs only `requireEdit` + `batches.manage` with NO role check,
    // and Operations holds batches.manage, closure.manage and costs.manage by default - so an
    // Operations user could walk a batch Active->Closing->Completed across no enabled gate and then
    // post against it. Of nine approval actions on live -303 exactly two are ON and `cost.post` is
    // one of them, so that would have routed around THE money control, not one of several.
    const opsOnFinished = await req(ops, "POST", "/api/costs", baseEntry({
      category: normalHeadId, batch: finished._id, amount: 644, note: `${s304}-ops-finished`,
    }));
    ok("QA-2469: an OPERATIONS user posting to a finished batch STILL PARKS - the recording path is Admin-only",
      opsOnFinished.status === 202,
      `got ${opsOnFinished.status} - 201 means walking a batch to Completed is a no-approval money door`);

    const onFinished = await req(admin, "POST", "/api/costs", baseEntry({
      category: normalHeadId, batch: finished._id, amount: 643, note: `${s304}-finished`,
    }));
    ok("QA-2462: an ADMIN's cost on a FINISHED batch is recorded straight away, not queued",
      onFinished.status === 201, `got ${onFinished.status} - 202 means Manish's historical rows still need two approvers`);

    // Recorded is not enough: it has to REACH the places money is actually read from.
    const costId304 = onFinished.data?.item?._id;
    const ledger304 = ((await req(admin, "GET", "/api/costs?limit=500")).data?.items ?? [])
      .find((c) => String(c._id) === String(costId304));
    const reg304 = ((await req(admin, "GET", "/api/reports/costs")).data?.register ?? [])
      .find((r) => String(r.id) === String(costId304));
    ok("QA-2462: ...and it reaches the ledger AND the finance register, which is where it is read",
      !!ledger304 && ledger304.amount === 643 && !!reg304,
      JSON.stringify({ ledger: !!ledger304, amount: ledger304?.amount, register: !!reg304 }));

    // A recording path that leaves the same trail as an approved one is indistinguishable from a
    // bypass. The audit row must say nobody approved this, and why.
    const trail304 = (await req(admin, "GET", `/api/audit/CostEntry/${costId304}`)).data?.items ?? [];
    const flat304 = JSON.stringify(trail304);
    ok("QA-2462: ...and the audit trail SAYS the queue was skipped and names the batch state",
      /recorded without approval/i.test(flat304) && new RegExp(String(finished.status), "i").test(flat304),
      `trail did not explain itself: ${flat304.slice(0, 240)}`);
  }


  // ---- QA-2479: whose inbox it is, not what role you hold ----
  //
  // Umesh: "jo jo apne admin account mai jaakr off krna chaahe, and admin ye right and access kisi
  // aur user ya role ko dena chahee unko". Two halves: your OWN mail needs no permission, and the
  // right to silence SOMEBODY ELSE is grantable to any user or role.
  {
    const loc = ((await req(admin, "GET", "/api/locations?limit=5")).data?.items ?? [])[0]?._id;
    const mkUser = async (tag, role) => {
      const email = `zz.mt.${tag}.${stamp}@vidysea-test.local`;
      const made = await req(admin, "POST", "/api/users", {
        name: `MT ${tag} ${stamp}`, email, password: PW, role, can_edit: true,
        location_scope: role === "Location" ? [loc] : [],
      });
      return { id: made.data?.item?._id ?? made.data?._id, email, status: made.status, cookie: await login(email, PW) };
    };
    const selfer = await mkUser("self", "Location");   // holds NO users.manage
    const target = await mkUser("target", "Location");
    ok("QA-2479 [precondition] two ordinary (non-Admin) accounts exist and can sign in",
      selfer.status === 201 && target.status === 201 && !!selfer.cookie && !!target.cookie,
      JSON.stringify({ a: selfer.status, b: target.status, signedIn: !!selfer.cookie }));

    if (selfer.cookie && target.cookie) {
      // 1. YOUR OWN inbox, with no users.manage and no grant at all.
      const own = await req(selfer.cookie, "PATCH", `/api/users/${selfer.id}`, { mail_enabled: false });
      const ownBack = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(selfer.id));
      ok("QA-2479: anyone may silence their OWN mail without users.manage and without any grant",
        own.status === 200 && ownBack?.mail_enabled === false,
        `status=${own.status} readBack=${ownBack?.mail_enabled}`);

      // 2. SOMEBODY ELSE'S, without the right - must be refused. Without this arm the exemption
      //    above is indistinguishable from "this route no longer checks anything".
      const other = await req(selfer.cookie, "PATCH", `/api/users/${target.id}`, { mail_enabled: false });
      const otherBack = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(target.id));
      ok("QA-2479: ...but silencing SOMEBODY ELSE without the right is refused, and changes nothing",
        other.status === 403 && otherBack?.mail_enabled !== false,
        `status=${other.status} theirMail=${otherBack?.mail_enabled}`);

      // 3. THE ESCALATION ARM. A body carrying mail_enabled AND a privileged field is not a
      //    self-service mail change; if the exemption keyed on "mail_enabled is present" instead of
      //    "mail_enabled is the ONLY key", this is how a Location user would have made themselves
      //    an Admin.
      const sneak = await req(selfer.cookie, "PATCH", `/api/users/${selfer.id}`, { mail_enabled: true, role: "Admin" });
      const sneakBack = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(selfer.id));
      ok("QA-2479: ...and mail_enabled bundled with a privileged field is NOT self-service - no escalation",
        sneak.status >= 400 && sneakBack?.role === "Location",
        `status=${sneak.status} roleNow=${sneakBack?.role}`);

      // 4. GRANTABLE, which is the half that was actually asked for.
      await req(admin, "PATCH", `/api/users/${selfer.id}`, { extra_permissions: ["users.mail_toggle"] });
      const granted = await req(selfer.cookie, "PATCH", `/api/users/${target.id}`, { mail_enabled: false });
      const grantedBack = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(target.id));
      ok("QA-2479: ...and once GRANTED users.mail_toggle, that same non-Admin can silence another account",
        granted.status === 200 && grantedBack?.mail_enabled === false,
        `status=${granted.status} theirMail=${grantedBack?.mail_enabled}`);

      // 5. QA-2481: THE ARM THAT GUARDS THE WIDENING ITSELF, and it is not arm 3 repeated. Arm 3
      //    fires on the caller's OWN row and BEFORE any grant, so it exercises the old door. This
      //    one fires on SOMEBODY ELSE'S row and AFTER the grant - the exact path QA-2481 opened.
      //    The right to silence a person is not a right to send a privileged body about them, and
      //    the only thing standing between those two is `keys.length === 1`. If a later edit widens
      //    the door on "mail_enabled is present" rather than "mail_enabled is the ONLY key", this
      //    is the arm that goes red; arms 1-4 all stay green through that mistake.
      //    Its "nothing moved" is measured against the state JUST BEFORE this arm, never against a
      //    hardcoded value. The first version asserted `mail_enabled === false`, which is only true
      //    if arm 4 above succeeded - so on a build where arm 4 fails this arm went red too, for a
      //    reason that has nothing to do with what it tests. That is the cascading-failure shape
      //    this suite charges elsewhere (the rendered-candidates abort guard), and it was found by
      //    mutating arm 4 and watching this one fall over beside it rather than by reading.
      const beforeSneak = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(target.id));
      const sneak2 = await req(selfer.cookie, "PATCH", `/api/users/${target.id}`, { mail_enabled: true, role: "Admin" });
      const sneak2Back = ((await req(admin, "GET", "/api/users?limit=500")).data?.items ?? [])
        .find((u) => String(u._id) === String(target.id));
      ok("QA-2481: ...but that grant is NOT a licence to send a privileged body about them - refused, and nothing moved",
        sneak2.status >= 400 && sneak2Back?.role === "Location"
          && sneak2Back?.mail_enabled === beforeSneak?.mail_enabled,
        `status=${sneak2.status} roleNow=${sneak2Back?.role} mail ${beforeSneak?.mail_enabled}->${sneak2Back?.mail_enabled}`);
    }
  }

  await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
}

// ---------------------------------------------------------------------------------------------
// QA-3034 (qa-3034-project-report): a per-batch BUDGET and the "Project Report" table.
//
// Umesh's workbook has one row per batch with 18 columns - Batch, Location, Job Role, Start, End, Status,
// Duration, Target Seats, Enrolled, Certified, Fill Rate, Certification Rate, Budget, Actual, Variance,
// % Utilised, Cost/Enrolled, Cost/Certified. The product had the money half (Actual, Cost/...) but no
// budget on the batch (the only budget lived on the cost HEAD, for the whole project).
//
// Every arm is derived from the INPUTS the fixture is built from, never from the output it checks. The
// fixture is raw-inserted batches + members + results (so the counts are known exactly) and costs posted
// through the real door. Arm names a..f follow the unit's spec:
//   a  exact fill / certification / variance / % utilised for a seeded batch
//   b  zero target, zero enrolled, no budget, budget 0 -> null (never NaN / Infinity), rendered as an em dash
//   c  a caller without finance.view cannot write budget: 403, value unchanged, NO audit row
//   d  finance writes it (audited), a negative or non-number is 400, blank clears it
//   e  the Excel "Project Report" sheet carries the SAME numbers as the screen's rollup row
//   f  a per-batch variance survives a batch / date filter (the head variance is the one that hides)
{
  await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
  const s3 = `p3034${stamp}`;
  const COLS = [
    ["batch", "Batch"], ["location", "Location"], ["job_role", "Job Role"], ["planned_start", "Start"],
    ["planned_end", "End"], ["status", "Status"], ["duration_days", "Duration"], ["target_size", "Target Seats"],
    ["enrolled", "Enrolled"], ["certified", "Certified"], ["fill_rate", "Fill Rate"],
    ["cert_rate", "Certification Rate"], ["budget", "Budget"], ["amount", "Actual"], ["variance", "Variance"],
    ["pct_utilised", "% Utilised"], ["cost_per_enrolled", "Cost/Enrolled"], ["cost_per_certified", "Cost/Certified"],
  ];
  const template = await rawBatches.findOne({ location: { $exists: true }, program: { $exists: true } });
  const progDoc = template ? await rawDb.collection("programs").findOne({ _id: template.program }) : null;
  const head = ((await req(admin, "GET", "/api/master-lists/cost-categories")).data?.items ?? [])
    .find((c) => !c.pre_approved && c.active !== false);
  ok("QA-3034 [precondition] a template batch and an ordinary cost head exist to build the fixture on",
    !!template && !!head?._id, JSON.stringify({ template: !!template, head: !!head }));

  if (template && head?._id) {
    const mkBatch = async (tag, over = {}) => {
      const _id = new ObjectId();
      const code = `ZZ-P3034-${tag}-${stamp}`;
      const doc = {
        _id, code, status: "Active", location: template.location, program: template.program, target_size: 40,
        planned_start: new Date("2026-10-01"), planned_end: new Date("2026-10-31"),
        createdAt: new Date(), updatedAt: new Date(), ...over,
      };
      for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
      await rawBatches.insertOne(doc);
      return { _id, id: String(_id), code };
    };
    const A = await mkBatch("A");                                              // the exact-numbers batch
    const Z = await mkBatch("Z", { target_size: 0, planned_end: undefined });  // zero target, no end date, no budget
    const B = await mkBatch("B", { target_size: 10 });                         // budget 0, nobody enrolled
    const C = await mkBatch("C", { status: "Completed" });                     // a closed batch
    // 30 on A's roster, 15 of them certified (Pass).
    const memberIds = Array.from({ length: 30 }, () => new ObjectId());
    await rawDb.collection("batchmembers").insertMany(memberIds.map((_id) => ({
      _id, batch: A._id, candidate: new ObjectId(), left_on: null, createdAt: new Date(), updatedAt: new Date(),
    })));
    await rawDb.collection("candidateresults").insertMany(memberIds.slice(0, 15).map((m) => ({
      batch: A._id, batch_member: m, candidate: new ObjectId(), result: "Pass", createdAt: new Date(), updatedAt: new Date(),
    })));
    const postCost = (batch, amount, date, note) => req(admin, "POST", "/api/costs", {
      entry_date: date, location: template.location, batch, category: head._id, amount, note: `${s3}-${note}`,
    });
    const costs = [
      await postCost(A.id, 10000, "2026-10-05", "a1"), await postCost(A.id, 15000, "2026-11-05", "a2"),
      await postCost(Z.id, 700, "2026-10-06", "z1"), await postCost(B.id, 400, "2026-10-07", "b1"),
    ];
    const loose = await req(admin, "POST", "/api/costs", { entry_date: "2026-10-08", location: template.location, category: head._id, amount: 300, note: `${s3}-loose` });
    ok("QA-3034 [precondition] four batches (25000 / 700 / 400 spend) and one batch-less cost were created through the real doors",
      costs.every((c) => c.status === 201) && loose.status === 201, JSON.stringify(costs.map((c) => c.status)) + loose.status);

    const nonFin = await (async () => {
      const email = `zz.p3034.${stamp}@vidysea-test.local`;
      const made = await req(admin, "POST", "/api/users", { name: `P3034 ops ${stamp}`, email, password: PW, role: "Operations", can_edit: true, location_scope: [] });
      return { id: made.data?.item?._id, email, cookie: await login(email, PW), status: made.status };
    })();
    const noMoney = nonFin.cookie ? await req(nonFin.cookie, "GET", "/api/reports/costs") : { status: 0 };
    const reachDoor = nonFin.cookie ? await req(nonFin.cookie, "PATCH", `/api/batches/${A.id}`, { relevant_skills: [] }) : { status: 0 };
    ok("QA-3034 [precondition] the unprivileged persona is signed in, holds NO finance.view (403 on the report) and DOES reach the batch PATCH door (200 on an ordinary field)",
      nonFin.status === 201 && !!nonFin.cookie && noMoney.status === 403 && reachDoor.status === 200,
      JSON.stringify({ made: nonFin.status, signedIn: !!nonFin.cookie, report: noMoney.status, door: reachDoor.status }));

    const rowOf = async (qs, code) => {
      const r = await req(admin, "GET", `/api/reports/costs${qs ? "?" + qs : ""}`);
      return { res: r, row: (r.data?.unit_economics ?? []).find((x) => x.batch === code) };
    };
    const budgetOf = async (b) => (await rawBatches.findOne({ _id: b._id }))?.budget;
    const budgetAudits = async (b) => rawAudits.find({ entity: "Batch", entity_id: b._id, field: "budget" }).sort({ _id: 1 }).toArray();

    // ---- d: the write door -------------------------------------------------------------------
    const noAuditYet = (await budgetAudits(A)).length;
    const set1 = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: 100000 });
    const audits1 = await budgetAudits(A);
    ok("QA-3034 d: finance sets a batch budget (200), it is stored as a number, and one audit row records old -> new",
      set1.status === 200 && (await budgetOf(A)) === 100000 && audits1.length === noAuditYet + 1
        && audits1.at(-1)?.new_value === 100000 && (audits1.at(-1)?.old_value ?? null) === null,
      JSON.stringify({ status: set1.status, stored: await budgetOf(A), audits: audits1.length, last: audits1.at(-1) }));
    const set2 = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: 120000 });
    const audits2 = await budgetAudits(A);
    ok("QA-3034 d: changing it again records the OLD value too (100000 -> 120000)",
      set2.status === 200 && audits2.length === audits1.length + 1 && audits2.at(-1)?.old_value === 100000 && audits2.at(-1)?.new_value === 120000,
      JSON.stringify({ status: set2.status, last: audits2.at(-1) }));
    const neg = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: -1 });
    const nan = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: "lots" });
    const obj = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: { v: 5 } });
    ok("QA-3034 d: a negative, a word and an object are each refused with 400, and the stored budget is untouched",
      neg.status === 400 && nan.status === 400 && obj.status === 400 && (await budgetOf(A)) === 120000 && (await budgetAudits(A)).length === audits2.length,
      JSON.stringify({ neg: neg.status, nan: nan.status, obj: obj.status, stored: await budgetOf(A) }));
    const clr = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: null });
    const afterClr = await budgetOf(A);
    const setBack = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: 100000 });
    const blank = await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: "" });
    const afterBlank = await budgetOf(A);
    await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: 100000 }); // back to the figure the exact-numbers arm uses
    ok("QA-3034 d: null and a blank string both CLEAR the budget (field gone, not 0), and it can be set again",
      clr.status === 200 && (afterClr === undefined || afterClr === null) && setBack.status === 200 && blank.status === 200
        && (afterBlank === undefined || afterBlank === null) && (await budgetOf(A)) === 100000,
      JSON.stringify({ clr: clr.status, afterClr, blank: blank.status, afterBlank, now: await budgetOf(A) }));
    const zero = await req(admin, "PATCH", `/api/batches/${B.id}`, { budget: 0 });
    ok("QA-3034 d: zero is a real budget (stored as 0, not cleared)", zero.status === 200 && (await budgetOf(B)) === 0, JSON.stringify({ s: zero.status, v: await budgetOf(B) }));
    const closedOk = await req(admin, "PATCH", `/api/batches/${C.id}`, { budget: 5000 });
    const closedMixed = await req(admin, "PATCH", `/api/batches/${C.id}`, { budget: 6000, target_size: 99 });
    const cRaw = await rawBatches.findOne({ _id: C._id });
    ok("QA-3034 d: a CLOSED batch still takes a budget on its own (a finance annotation), but budget plus any other field gets the usual closed-batch refusal and neither is written",
      closedOk.status === 200 && closedMixed.status >= 400 && cRaw?.budget === 5000 && cRaw?.target_size === 40,
      JSON.stringify({ own: closedOk.status, mixed: closedMixed.status, budget: cRaw?.budget, target: cRaw?.target_size }));

    // ---- c: the gate ---------------------------------------------------------------------------
    if (nonFin.cookie) {
      const auditsBefore = (await budgetAudits(A)).length;
      const stored = await budgetOf(A);
      const denied = await req(nonFin.cookie, "PATCH", `/api/batches/${A.id}`, { budget: 777 });
      const deniedMixed = await req(nonFin.cookie, "PATCH", `/api/batches/${A.id}`, { budget: 888, target_size: 41 });
      const deniedClear = await req(nonFin.cookie, "PATCH", `/api/batches/${A.id}`, { budget: null });
      const aRaw = await rawBatches.findOne({ _id: A._id });
      ok("QA-3034 c: a caller WITHOUT finance.view is refused 403 on budget - alone, bundled with another field, and as a clear - and nothing is written",
        denied.status === 403 && deniedMixed.status === 403 && deniedClear.status === 403
          && aRaw?.budget === stored && aRaw?.target_size === 40,
        JSON.stringify({ a: denied.status, b: deniedMixed.status, c: deniedClear.status, budget: aRaw?.budget, target: aRaw?.target_size }));
      ok("QA-3034 c: ...and the refusals wrote NO audit row (the trail is not a side channel for a refused edit)",
        (await budgetAudits(A)).length === auditsBefore, `before=${auditsBefore} after=${(await budgetAudits(A)).length}`);
    }

    // ---- a / b / f: the rollup row -------------------------------------------------------------
    const a = await rowOf("", A.code);
    const aLabel = a.row?.status;
    const r = a.row;
    ok("QA-3034 a: the rollup row for the seeded batch carries every Project Report field with exactly the figures the fixture implies",
      !!r && String(r.planned_start).slice(0, 10) === "2026-10-01" && String(r.planned_end).slice(0, 10) === "2026-10-31"
        && typeof aLabel === "string" && aLabel.length > 0 && r.duration_days === 30 && r.target_size === 40
        && r.enrolled === 30 && r.certified === 15 && r.amount === 25000
        && r.fill_rate === 75 && r.cert_rate === 50 && r.budget === 100000 && r.variance === 75000 && r.pct_utilised === 25
        && r.cost_per_enrolled === 833.33 && r.cost_per_certified === 1666.67,
      JSON.stringify(r));
    const z = (await rowOf("", Z.code)).row;
    const progDays = typeof progDoc?.duration_days === "number" ? progDoc.duration_days : null;
    ok("QA-3034 b: zero target / no budget -> fill rate, budget, variance and % utilised are null (not 0, not NaN); no end date -> the duration falls back to the programme's",
      !!z && z.target_size === 0 && z.fill_rate === null && z.budget === null && z.variance === null && z.pct_utilised === null
        && (z.planned_end ?? null) === null && (z.duration_days ?? null) === progDays,
      JSON.stringify({ z, progDays }));
    ok("QA-3034 b: zero enrolled -> certification rate is null and the unit costs stay null, while the money column is still real",
      !!z && z.enrolled === 0 && z.cert_rate === null && z.cost_per_enrolled === null && z.amount === 700, JSON.stringify(z));
    const bRow = (await rowOf("", B.code)).row;
    ok("QA-3034 b: a budget of 0 is a budget - variance is the (negative) overspend, % utilised is null because the denominator is zero, and a real 0% fill rate stays 0 (not null)",
      !!bRow && bRow.budget === 0 && bRow.variance === -400 && bRow.pct_utilised === null && bRow.fill_rate === 0 && bRow.cert_rate === null,
      JSON.stringify(bRow));
    const none = ((await req(admin, "GET", "/api/reports/costs")).data?.unit_economics ?? []).find((x) => x.key === "none");
    ok("QA-3034 b: the batch-less 'Unassigned' row exists and carries nulls for every batch-only field (no crash, no invented dates)",
      !!none && none.planned_start == null && none.planned_end == null && none.status == null && none.duration_days == null
        && none.target_size == null && none.fill_rate == null && none.cert_rate == null && none.budget == null
        && none.variance == null && none.pct_utilised == null, JSON.stringify(none));

    // f: filters. The head-level variance is the one that must still hide (budget_comparable false) - that
    // contrast proves the filter was really ON when the per-batch variance is read.
    const fb = await rowOf(`batch=${A.id}`, A.code);
    ok("QA-3034 f: with a BATCH filter on (head variance hidden: budget_comparable=false) the per-batch row still carries budget, variance and % utilised",
      fb.res.data?.totals?.budget_comparable === false && fb.res.data?.totals?.variance === null
        && fb.row?.budget === 100000 && fb.row?.variance === 75000 && fb.row?.pct_utilised === 25,
      JSON.stringify({ comparable: fb.res.data?.totals?.budget_comparable, headVar: fb.res.data?.totals?.variance, row: fb.row }));
    const fw = await rowOf(`from=2026-10-01&to=2026-10-31`, A.code);
    ok("QA-3034 f: with a DATE window that selects only the 10000 entry, the row's variance is budget minus THAT slice (90000) and % utilised 10 - not hidden",
      fw.res.data?.totals?.budget_comparable === false && fw.row?.amount === 10000 && fw.row?.variance === 90000 && fw.row?.pct_utilised === 10,
      JSON.stringify({ comparable: fw.res.data?.totals?.budget_comparable, row: fw.row }));

    // ---- e: the Excel sheet --------------------------------------------------------------------
    const xl = await reqBuffer(admin, "/api/reports/costs/export");
    const wb = xl.status === 200 ? XLSX.read(xl.data, { type: "buffer" }) : null;
    const ws = wb?.Sheets?.["Project Report"];
    const header = ws ? XLSX.utils.sheet_to_json(ws, { header: 1 })[0] : [];
    ok("QA-3034 e: the workbook has a 'Project Report' sheet whose header is the 18 columns in the workbook's order",
      !!ws && JSON.stringify(header) === JSON.stringify(COLS.map((c) => c[1])), JSON.stringify(header));
    const sheetRows = ws ? XLSX.utils.sheet_to_json(ws, { defval: null }) : [];
    const sameAsScreen = (screen, sheet) => COLS.every(([k, label]) => {
      // a date is a full timestamp in the rollup and the IST day in the sheet; compare the day
      const want = screen[k] === null || screen[k] === undefined ? "—" : (k === "planned_start" || k === "planned_end") ? String(screen[k]).slice(0, 10) : screen[k];
      return String(sheet[label]) === String(want);
    });
    const screenRows = (await req(admin, "GET", "/api/reports/costs")).data?.unit_economics ?? [];
    const diffs = [A.code, Z.code, B.code].map((code) => {
      const sc = screenRows.find((x) => x.batch === code), sh = sheetRows.find((x) => x.Batch === code);
      return sc && sh ? (sameAsScreen(sc, sh) ? null : { code, sc, sh }) : { code, missing: { sc: !!sc, sh: !!sh } };
    }).filter(Boolean);
    ok("QA-3034 e: for the seeded, the zero-target and the budget-0 batch, EVERY one of the 18 cells equals the screen's rollup value (null as an em dash)",
      diffs.length === 0, JSON.stringify(diffs).slice(0, 700));
    const aSheet = sheetRows.find((x) => x.Batch === A.code);
    ok("QA-3034 e: ...and the seeded batch's cells equal the fixture-derived figures, not merely the rollup's (Fill 75, Cert 50, Budget 100000, Actual 25000, Variance 75000, Utilised 25)",
      aSheet?.["Fill Rate"] === 75 && aSheet?.["Certification Rate"] === 50 && aSheet?.Budget === 100000 && aSheet?.Actual === 25000
        && aSheet?.Variance === 75000 && aSheet?.["% Utilised"] === 25 && aSheet?.["Target Seats"] === 40 && aSheet?.Duration === 30,
      JSON.stringify(aSheet));
    const zSheet = sheetRows.find((x) => x.Batch === Z.code);
    ok("QA-3034 e: ...and the zero-target batch's blank cells are the em dash text, never NaN / Infinity / #NUM!",
      zSheet?.["Fill Rate"] === "—" && zSheet?.Budget === "—" && zSheet?.Variance === "—" && zSheet?.["% Utilised"] === "—"
        && zSheet?.["Certification Rate"] === "—" && !/NaN|Infinity|#/.test(JSON.stringify(zSheet)),
      JSON.stringify(zSheet));
    const nonFinXl = nonFin.cookie ? await reqBuffer(nonFin.cookie, "/api/reports/costs/export") : { status: 0 };
    ok("QA-3034 e: the export stays behind the finance door (403 for the unprivileged persona)", nonFinXl.status === 403, `status=${nonFinXl.status}`);

    // ---- c5 (API half): the money never reaches a caller without finance.view ----------------------
    const getA = await req(admin, "GET", `/api/batches/${A.id}`);
    const getAnf = nonFin.cookie ? await req(nonFin.cookie, "GET", `/api/batches/${A.id}`) : { data: {} };
    const listNf = nonFin.cookie ? await req(nonFin.cookie, "GET", "/api/batches?limit=2000") : { data: {} };
    const listRow = (listNf.data?.items ?? []).find((x) => x.code === A.code);
    const patchNf = nonFin.cookie ? await req(nonFin.cookie, "PATCH", `/api/batches/${A.id}`, { relevant_skills: [] }) : { data: {} };
    ok("QA-3034 c5: the batch detail payload carries the budget for finance.view (100000) and OMITS the key for a caller without it - also on the list row and on the PATCH echo",
      getA.data?.item?.budget === 100000 && !!getAnf.data?.item && !("budget" in getAnf.data.item)
        && !!listRow && !("budget" in listRow) && !!patchNf.data?.item && !("budget" in patchNf.data.item),
      JSON.stringify({ fin: getA.data?.item?.budget, nf: getAnf.data?.item?.budget, list: listRow ? listRow.budget : "no row", patch: patchNf.data?.item?.budget }));
    const trailAdmin = await req(admin, "GET", `/api/audit/Batch/${A.id}`);
    const trailNf = nonFin.cookie ? await req(nonFin.cookie, "GET", `/api/audit/Batch/${A.id}`) : { data: {} };
    const budgetRows = (x) => (x.data?.items ?? []).filter((i) => i.field === "budget");
    ok("QA-3034 c5: the audit trail shows the budget values to finance.view and withholds them from a caller without it",
      budgetRows(trailAdmin).some((i) => i.new_value === 100000)
        && budgetRows(trailNf).every((i) => i.old_value == null && i.new_value == null) && !/100000|120000/.test(JSON.stringify(trailNf.data ?? {})),
      JSON.stringify({ admin: budgetRows(trailAdmin).length, nf: budgetRows(trailNf) }));

    // ---- c3 / c5 in a real browser --------------------------------------------------------------
    let pb;
    try {
      const { chromium } = await import("playwright");
      pb = await chromium.launch({ headless: true });
      const signInAs = async (email, pw) => {
        const ctx = await pb.newContext({ viewport: { width: 1600, height: 1000 } });
        const p = await ctx.newPage();
        await p.goto(BASE, { waitUntil: "networkidle" });
        const box = p.locator('input[type="email"], input[name="email"]').first();
        if (await box.count()) {
          await box.fill(email);
          await p.locator('input[type="password"]').first().fill(pw);
          await p.locator('button[type="submit"]').first().click();
          await p.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
        }
        return { ctx, p };
      };
      const adminPw = process.env.ADMIN_PASSWORD;
      const adm = await signInAs("admin@vidysea.com", adminPw);
      ok("QA-3034 [precondition] the finance browser is signed in", !/login/i.test(adm.p.url()), adm.p.url());
      await adm.p.goto(`${BASE}/finance`, { waitUntil: "networkidle" });
      const heading = adm.p.getByRole("heading", { name: "Project Report", exact: true });
      const seen = await heading.first().waitFor({ timeout: 45000 }).then(() => true).catch(() => false);
      ok("QA-3034 c3: /finance renders a section titled 'Project Report'", seen, "no heading 'Project Report' on /finance");
      if (seen) {
        const section = adm.p.locator("section, div").filter({ has: heading }).filter({ has: adm.p.locator("table") }).last();
        const search = section.locator('input[placeholder^="Search"]');
        if (await search.count()) await search.first().fill(`-${stamp}`);
        await adm.p.waitForTimeout(500);
        const heads = await section.locator("thead th").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
        const wantHeads = COLS.map((c) => c[1]);
        ok("QA-3034 c3: the table's headers are the 18 workbook columns in order",
          wantHeads.every((h, i) => (heads[i] ?? "").startsWith(h)) && heads.filter(Boolean).length === 18, JSON.stringify(heads));
        const cellsFor = async (code) => {
          const tr = section.locator("tbody tr").filter({ hasText: code }).first();
          return (await tr.count()) ? await tr.locator("td").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim())) : null;
        };
        const idx = (label) => wantHeads.indexOf(label);
        const ac = await cellsFor(A.code), zc = await cellsFor(Z.code);
        ok("QA-3034 c3: the seeded batch's row reads Fill 75%, Cert 50%, Budget 1,00,000, Actual 25,000, Variance 75,000, Utilised 25%",
          !!ac && /75\s*%/.test(ac[idx("Fill Rate")]) && /50\s*%/.test(ac[idx("Certification Rate")]) && /1,00,000/.test(ac[idx("Budget")])
            && /25,000/.test(ac[idx("Actual")]) && /75,000/.test(ac[idx("Variance")]) && /25\s*%/.test(ac[idx("% Utilised")]),
          JSON.stringify(ac));
        ok("QA-3034 c3: the zero-target / no-budget batch renders an em dash (never NaN, Infinity or 0%) in Fill Rate, Certification Rate, Budget, Variance and % Utilised",
          !!zc && ["Fill Rate", "Certification Rate", "Budget", "Variance", "% Utilised"].every((l) => zc[idx(l)] === "—") && !/NaN|Infinity/.test(zc.join("|")),
          JSON.stringify(zc));
      }
      await adm.ctx.close();

      // c5: the batch page's Budget field
      const finPage = await signInAs("admin@vidysea.com", adminPw);
      await finPage.p.goto(`${BASE}/batches/${A.id}`, { waitUntil: "networkidle" });
      const bf = finPage.p.locator("label", { hasText: /^Budget/ }).locator("input");
      const bfSeen = await bf.first().waitFor({ timeout: 45000 }).then(() => true).catch(() => false);
      ok("QA-3034 c5: the batch page shows finance a Budget input holding the stored value", bfSeen && (await bf.first().inputValue()) === "100000",
        bfSeen ? await bf.first().inputValue() : "no Budget input");
      if (bfSeen) {
        await bf.first().fill("130000");
        await finPage.p.getByRole("button", { name: /^Save details$/ }).click();
        await finPage.p.waitForTimeout(2500);
        ok("QA-3034 c5: ...and saving it from the page writes the new figure", (await budgetOf(A)) === 130000, `stored=${await budgetOf(A)}`);
        await req(admin, "PATCH", `/api/batches/${A.id}`, { budget: 100000 });
      }
      await finPage.ctx.close();
      if (nonFin.cookie) {
        const nf = await signInAs(nonFin.email, PW);
        await nf.p.goto(`${BASE}/batches/${A.id}`, { waitUntil: "networkidle" });
        await nf.p.getByRole("button", { name: /^Save details$/ }).waitFor({ timeout: 45000 }).catch(() => {});
        const body = await nf.p.locator("body").innerText();
        ok("QA-3034 c5: a user WITHOUT finance.view gets the details form but no Budget field and no budget figure anywhere on the page",
          (await nf.p.getByRole("button", { name: /^Save details$/ }).count()) === 1
            && (await nf.p.locator("label", { hasText: /^Budget/ }).count()) === 0 && !/1,00,000|100000|100,000/.test(body),
          body.slice(0, 200));
        await nf.ctx.close();
      }
    } catch (e) {
      ok("QA-3034 [browser] the Project Report / batch page browser block ran without throwing", false, String(e?.message ?? e).slice(0, 300));
    } finally {
      if (pb) await pb.close().catch(() => {});
    }

    // ---- cleanup: deactivate the persona, remove the fixtures --------------------------------------
    if (nonFin.id) await req(admin, "PATCH", `/api/users/${nonFin.id}`, { active: false });
    const looseId = loose.data?.item?._id;
    if (looseId) await req(admin, "DELETE", `/api/costs/${looseId}`, { reason: DEL_REASON });
    for (const e of costs) { const id = e.data?.item?._id; if (id) await req(admin, "DELETE", `/api/costs/${id}`, { reason: DEL_REASON }); }
    for (const b of [A, Z, B, C]) {
      await rawBatches.deleteOne({ _id: b._id });
    }
    await rawDb.collection("batchmembers").deleteMany({ batch: A._id });
    await rawDb.collection("candidateresults").deleteMany({ batch: A._id });
    ok("QA-3034 [cleanup] the four fixture batches, their roster and results are gone",
      (await rawBatches.countDocuments({ _id: { $in: [A._id, Z._id, B._id, C._id] } })) === 0
        && (await rawDb.collection("batchmembers").countDocuments({ batch: A._id })) === 0,
      JSON.stringify({ left: await rawBatches.countDocuments({ _id: { $in: [A._id, Z._id, B._id, C._id] } }) }));
  }
}

// R-339 (finance-head-split): the rest of Manish sir's RPL_Costing_and_Project_Reports_v2.xlsx, which
// Karunn sir asked to see on 2026-11-01. The workbook has a "Report - X wise" sheet per dimension, each a
// cross-tab of X by cost head with a Total; the product had that only for the batch. It also has a
// Dashboard with Trainees Enrolled and Cost/Enrolled tiles. Every expected figure below comes from the
// four entries this block posts, read back through a BATCH filter so no other suite's data can move them.
{
  await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
  const s9 = `r339${stamp}`;
  const template = await rawBatches.findOne({ location: { $exists: true }, program: { $exists: true } });
  // Two heads of its OWN, signed off. Borrowing the master's first two failed the full wall: by the time
  // this block runs an earlier suite has left an approval rule on one of them, two posts parked (202) and
  // the report correctly counted only the other two.
  const heads = [];
  for (const n of ["H1", "H2"]) {
    const r = await mkSignedHead({ name: `ZZ R339 ${n} ${stamp}`, active: true });
    if (r.data?.item?._id) heads.push(r.data.item);
  }
  const trainers = template
    ? [...((await req(admin, "GET", `/api/trainers?home_location=${template.location}&limit=2000`)).data?.items ?? []),
       ...((await req(admin, "GET", "/api/trainers?limit=2000")).data?.items ?? [])]
    : [];
  const [T1, T2] = [...new Map(trainers.map((t) => [String(t._id), t])).values()];
  ok("R-339 [precondition] a template batch, two ordinary cost heads and two trainers exist to build the fixture on",
    !!template && heads.length >= 2 && !!T1 && !!T2, JSON.stringify({ template: !!template, heads: heads.length, T1: !!T1, T2: !!T2 }));

  if (template && heads.length >= 2 && T1 && T2) {
    const [H1, H2] = heads;
    const X = { _id: new ObjectId(), code: `ZZ-R339-X-${stamp}` };
    await rawBatches.insertOne({ ...X, status: "Active", location: template.location, program: template.program, target_size: 20,
      planned_start: new Date("2026-10-01"), planned_end: new Date("2026-11-30"), createdAt: new Date(), updatedAt: new Date() });
    await rawDb.collection("batchmembers").insertMany(Array.from({ length: 5 }, () => ({
      batch: X._id, candidate: new ObjectId(), left_on: null, createdAt: new Date(), updatedAt: new Date(),
    })));
    const post = (head, trainer, amount, date, tag) => req(admin, "POST", "/api/costs", {
      entry_date: date, location: template.location, batch: String(X._id), category: head._id, amount, note: `${s9}-${tag}`,
      ...(trainer ? { trainer: trainer._id } : {}),
    });
    const made = [
      await post(H1, T1, 1000, "2026-10-05", "a"), await post(H2, T1, 2000, "2026-10-20", "b"),
      await post(H1, T2, 500, "2026-11-03", "c"), await post(H2, null, 250, "2026-11-04", "d"),
    ];
    ok("R-339 [precondition] four costs (1000 + 2000 + 500 + 250) were posted through the real door",
      made.every((m) => m.status === 201), JSON.stringify(made.map((m) => [m.status, m.data?.error])));

    const res = await req(admin, "GET", `/api/reports/costs?batch=${X._id}`);
    const d = res.data ?? {};
    const hs = d.head_split ?? {};
    const k1 = String(H1._id), k2 = String(H2._id);
    const cellsOf = (rows, label) => (rows ?? []).find((r) => r.label === label);
    const t1 = cellsOf(hs.trainer, T1.name), t2 = cellsOf(hs.trainer, T2.name), tn = cellsOf(hs.trainer, "Unassigned");
    ok("R-339 a: trainer-wise - each trainer's row is split by head exactly as posted, and the trainer-less cost sits under Unassigned",
      t1?.cells?.[k1] === 1000 && t1?.cells?.[k2] === 2000 && t1?.total === 3000 && t1?.entries === 2
        && t2?.cells?.[k1] === 500 && (t2?.cells?.[k2] ?? 0) === 0 && t2?.total === 500
        && tn?.cells?.[k2] === 250 && tn?.total === 250,
      JSON.stringify({ t1, t2, tn }));
    const bt = (d.by_trainer ?? []).find((r) => r.label === T1.name);
    ok("R-339 a: by_trainer carries the same total and share as the split (3000 of 3750 = 80%)",
      bt?.amount === 3000 && bt?.entries === 2 && bt?.pct_of_total === 80, JSON.stringify(d.by_trainer));
    const oct = cellsOf(hs.month, "2026-10"), nov = cellsOf(hs.month, "2026-11");
    ok("R-339 b: monthly - October and November are split by head (IST months)",
      oct?.cells?.[k1] === 1000 && oct?.cells?.[k2] === 2000 && oct?.total === 3000
        && nov?.cells?.[k1] === 500 && nov?.cells?.[k2] === 250 && nov?.total === 750,
      JSON.stringify({ oct, nov }));
    const loc = (hs.location ?? [])[0], role = (hs.job_role ?? [])[0];
    ok("R-339 c: location- and job-role-wise - one row each, 1500 on the first head and 2250 on the second",
      hs.location?.length === 1 && loc?.cells?.[k1] === 1500 && loc?.cells?.[k2] === 2250 && loc?.total === 3750
        && hs.job_role?.length === 1 && role?.cells?.[k1] === 1500 && role?.cells?.[k2] === 2250 && role?.total === 3750,
      JSON.stringify({ loc, role }));
    const tieOut = ["location", "job_role", "month", "trainer"].map((dim) => {
      const rows = hs[dim] ?? [];
      const sumTotals = rows.reduce((s, r) => s + r.total, 0);
      const rowsTie = rows.every((r) => Object.values(r.cells ?? {}).reduce((s, v) => s + v, 0) === r.total);
      return { dim, sumTotals, rowsTie };
    });
    ok("R-339 d: every split's rows sum to the grand total, and every row's head cells sum to that row's total",
      d.totals?.actual === 3750 && tieOut.every((t) => t.sumTotals === 3750 && t.rowsTie)
        && JSON.stringify((hs.heads ?? []).map((h) => h.key)) === JSON.stringify((d.cross_tab?.heads ?? []).map((h) => h.key)),
      JSON.stringify({ actual: d.totals?.actual, tieOut }));
    ok("R-339 e: the dashboard tiles - 5 trainees enrolled and 3750 / 5 = 750 per enrolled",
      d.totals?.enrolled === 5 && d.totals?.cost_per_enrolled === 750, JSON.stringify(d.totals));

    const xl = await reqBuffer(admin, `/api/reports/costs/export?batch=${X._id}`);
    const wb = xl.status === 200 ? XLSX.read(xl.data, { type: "buffer" }) : null;
    const rowsOf = (name) => (wb?.Sheets?.[name] ? XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: null }) : null);
    const xTr = rowsOf("by trainer"), xMo = rowsOf("monthly"), xLo = rowsOf("by location"), xRo = rowsOf("by job role");
    const xt1 = xTr?.find((r) => r.Trainer === T1.name), xOct = xMo?.find((r) => r.Month === "2026-10");
    ok("R-339 f: the workbook carries the same splits - a 'by trainer' sheet and head columns on monthly, location and job role",
      xt1?.[H1.name] === 1000 && xt1?.[H2.name] === 2000 && xt1?.["Grand Total"] === 3000
        && xOct?.[H1.name] === 1000 && xOct?.[H2.name] === 2000 && xOct?.["Grand Total"] === 3000
        && xLo?.[0]?.[H2.name] === 2250 && xRo?.[0]?.[H1.name] === 1500,
      JSON.stringify({ xt1, xOct, lo: xLo?.[0], ro: xRo?.[0] }));

    const mine = await rawDb.collection("costentries").find({ note: { $regex: `^${s9}-` } }).project({ _id: 1 }).toArray();
    await rawDb.collection("costentries").deleteMany({ _id: { $in: mine.map((m) => m._id) } });
    await rawDb.collection("batchmembers").deleteMany({ batch: X._id });
    await rawBatches.deleteOne({ _id: X._id });
    ok("R-339 [cleanup] the fixture batch, its roster and its four costs are gone",
      (await rawBatches.countDocuments({ _id: X._id })) === 0
        && (await rawDb.collection("costentries").countDocuments({ note: { $regex: `^${s9}-` } })) === 0,
      "left behind");
  }
}

// leave the rule as we found it, so the next suite is not measuring ours
await req(admin, "PUT", "/api/approvals", { action: "cost.post", enabled: false, approver_role: "Admin" });
await req(admin, "PUT", "/api/approvals", { action: "costcategory.create", enabled: false, approver_role: "Admin" });
await rawClient.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
