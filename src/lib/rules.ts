// Business rules engine — implements the numbered rules from
// center-erp-data-model-rules.md §4. Rule numbers are cited inline.
import { isAdminOrOps, alertRoles, CENTER_MANAGER_NEEDS_CENTRE } from "@/lib/roles";
import crypto from "crypto";
import { Types } from "mongoose";
import {
  ApprovalRequest, AuditLog, Batch, BatchDocument, BATCH_DOC_TYPE, BatchMember, Candidate, CandidateResult, Closure, CostCategory, CostEntry, DailyLog, GovtAttendanceImport, GovtAttendanceRow, Invoice, Location,
  LocationTarget, MeetingNote, Mobiliser, NSDC_VERDICT, Notification, Party, Program, PublicToken, Room, Scheme, SheetChange, SLOT_OCCUPANT_FIELDS, SyncSource, TRAINER_PIPELINE, TRAINER_UNAVAILABLE_REASON, Trainer, TrainerDocument, TrainerRequest, User, WeeklyTarget,
  COST_PAYMENT_MODE, StoredFile,
} from "@/models";
import { isBareOtherHeadName, OTHER_HEAD_NEEDS_NAME, COST_BILL_MAX, COST_BILL_REQUIRED, COST_SPENT_BY_REQUIRED, COST_SPENT_BY_NAME_MAX, COST_SPENT_BY_NONE } from "@/lib/validate";
import { audit, auditDiff } from "@/lib/audit";
import { BATCH_STATUS_LABEL, batchStatusLabel, currentStageOf, fmtDay, HOLDS_PERSON, hasRecordedResult, isCertificateSettled, isFreshCandidate, JOURNEY_TAGS, journeyOf, reenrolEligibleFrom } from "@/lib/candidate-journey";
import type { TargetRecon } from "@/lib/sync"; // QA-1263: the shape is sync.ts's, declared once
// QA-1198: re-exported so server callers may import the settled-certificate predicate from either
// module — the same shape normalizeCan has (ARCHITECTURE 3.0), and the reason is the same: the
// definition must live in the import-free module because a CLIENT screen reads it too.
export { isCertificateSettled, SETTLED_CERTIFICATE_STATUSES } from "@/lib/candidate-journey";
import { getDefaults, parseCheckpoints } from "@/lib/defaults";
import { BASE_PATH } from "@/lib/base-path";
import { nameKey, normalizeCan, unresolvedPortalRowsByName } from "@/lib/govt-attendance";
import { HttpError, assertLocationInScope, isScoped, locationFilter } from "@/lib/authz";
// QA-1575: trainerDocsAccess() needs the permission level, not just the role. permissions.ts
// imports authz.ts and models only, so this direction adds no cycle.
import { hasEditLevel, hasPermission, requirePerm, INVOICE_MONEY_FIELDS } from "@/lib/permissions";
// QA-1074: which pending sheet changes can actually move the report's figures. IMPORTED, never
// re-listed — this is the predicate the apply door and the Sync Inbox screen already share
// (-242 / QA-946), and a third copy of "what is a target-row field" is exactly the ARCHITECTURE
// section 3 disease. Safe direction: govt-attendance already pulls sync.ts in on rules.ts's
// behalf, and sync.ts never imports rules.ts, so this adds no cycle and no new module to the graph.
import { targetRowField } from "@/lib/sync";
import type { SessionUser } from "@/auth";
// QA-491 (REQ-389a, Umesh: "har jagah, bina exception"): the same person-naming rule the client
// tooltips already use, so a REFUSAL and the tooltip that preceded it never disagree.
import { personLabel, personList, trainerLabel, trainerAvailabilityTag } from "@/lib/person";

// QA-3001 (live 2026-10-24, Basti SPIT-01 / SPIT-02): "Closing" (worded "Result Awaited") is NOT in this
// list. Delivery is over by then, exactly as in "Assessment Awaited", which was never here; with Closing
// listed, a batch that was only waiting for its exam results still booked its trainer and room and
// refused every overlapping schedule save. Everything that reads this list therefore treats the two
// post-delivery states alike: the trainer clash check (Rule 10), the room check (Rule 13), a trainer's
// derived Assigned / Available status, the "who teaches here" lists and the earliest-start search.
// Three deliberate exceptions still list Closing, because they answer a different question (work that
// is still on a centre's books, not a booking): LIVE_BATCH_STATUSES below (the plan tracker, QA-3025,
// and the "Trainers (ours, live)" centre column, QA-1307) and sync.ts's own private copy for centre closing. Reopening Result Awaited -> Active
// (QA-2736) re-checks the trainer and room since QA-3023; QA-3002's edit-door rule is what keeps a batch
// that already overlaps editable.
export const ACTIVE_BATCH_STATUSES = ["Planning", "Ready", "Active"];

// QA-3025 (checker, post-PASS of the QA-3001 unit): the batches still ON A CENTRE'S BOOKS - the four
// statuses that are work now or work coming - is a different question from ACTIVE_BATCH_STATUSES
// ("which batches book a trainer or a room"). Removing Closing from the latter (QA-3001) silently
// dropped every Result Awaited batch off the plan tracker, its all-live-batches export and the rollup
// (measured: 50 rows before, 44 after, on the same data). The tracker and the centre "Trainers (ours,
// live)" column (QA-1307) read THIS list; nothing that decides a booking may.
export const LIVE_BATCH_STATUSES = ["Planning", "Ready", "Active", "Closing"];

// QA-607 (Umesh, 2026-08-27): the statuses in which a backward plan may be CREATED. Until now the
// only answer was "Planning", and no batch that exists is in Planning — the whole plan-sharing
// feature (QA-557/558/621, seven fix cycles) was correct code nobody could open. Widened to the
// running batch as well, which is what a "backward plan" is for: counting back over days that have
// already happened.
//   - "Ready" is DELIBERATELY absent. `alerts.ts` (milestone_overdue) queries exactly
//     `status: { $in: ["Planning", "Ready"] }` — so a plan minted on a Ready batch whose earlier
//     milestone dates have passed raises an overdue alert per batch on the very next tick. That is
//     the same noise that got QA-607's backfill option declined; Active sits outside that query, so
//     a plan on a running batch raises nothing. If that alert query is ever widened to Active, this
//     comment is the thing to re-read first.
//   - REGENERATION is not widened: it recuts every due date from planned_start, and a running
//     batch's plan is a record, not a schedule.
// The two client screens ((app)/batches/[id]/page.tsx and .../plan/page.tsx) restate this list
// inline because they cannot import this file (mongoose). Change all three together.
export const PLAN_CREATE_STATUSES = ["Planning", "Active"];

// Rule 1 (RPL M1/M10): no operational activity at a location that has been stopped.
// "Not Started" is deliberately allowed — centres are planned before they open, which is
// the whole point of advance batch planning.
// QA-1135 (DRY roadmap D4, 2026-08-25): exported — five inline copies of this list existed (two in
// enrol-otp, trainers/import, trainer-requests/from-shortfall, and one 3,000 lines below in this
// very file) because a private const cannot be imported. The copies were not laziness; they were
// unavoidable. NOT the same list as models OPERATIONAL_STATUS (what a status may BE, 5 values) —
// this is which of those halt operations (Rule 1). check-user-copy.mjs pins the literal.
export const HALTED_LOCATION_STATUSES = ["On Hold", "Stopped", "Closed"];

// Center Manager (checker B P1): every centre in the list that will be stored must EXIST. The shape check in
// roles.ts is synchronous and cannot see the database; this is its other half, shared by both user doors
// (create and edit). null = fine, else the same message as an empty list.
export async function centerManagerUnknownCentre(role: unknown, scope: unknown): Promise<string | null> {
  if (role !== "Center Manager" || !Array.isArray(scope)) return null;
  const ids = [...new Set(scope.map((v) => String(v ?? "")))];
  if (ids.length === 0 || ids.some((i) => !Types.ObjectId.isValid(i))) return CENTER_MANAGER_NEEDS_CENTRE;
  return (await Location.countDocuments({ _id: { $in: ids } })) === ids.length ? null : CENTER_MANAGER_NEEDS_CENTRE;
}

export async function assertLocationOperational(locationId: unknown, action = "This action") {
  const loc = await Location.findById(locationId).select("name operational_status").lean<any>();
  if (!loc) throw new HttpError(400, "Location not found");
  if (HALTED_LOCATION_STATUSES.includes(loc.operational_status)) {
    throw new HttpError(409, `Rule 1: ${action} is blocked — ${loc.name} is ${loc.operational_status}.`);
  }
}

// QA-1578 (checker, qa-1575 cycle 1) — THE ONE PLACE AN EMAIL BECOMES A TRAINER LINK.
// This logic existed TWICE, character for character: here (via trainerForLogin's fallback) and in
// POST /api/users, which links an Add-User login of role Trainer to a trainer row of the same
// email. Cycle 2 hardened only this copy, and the pin caught it immediately — the users door went on
// linking the first arbitrary match. Both callers now share this function, which is what
// ARCHITECTURE section 3 asks for and what would have prevented the split in the first place.
//
// `Trainer.email` carries no unique index and `/p/trainer-apply` is PUBLIC and dedupes on phone
// only, so two unlinked rows can share one email. After qa-1575 the row a login attaches to is also
// the row whose DOCUMENTS it may read and write. It is not a cross-account read — both rows are
// unclaimed, and an explicit `user` link always wins on later calls — but it is a real
// land-grab-and-denial: whoever applied first decides which row a genuine trainer attaches to.
//
// So an AMBIGUOUS email links NOTHING. A trainer who cannot be resolved teaches nothing and files
// nothing, which is the same safe answer this code has always given for an unresolvable login.
// The unique index is a separate migration question and is deliberately not attempted here.
export async function linkTrainerLoginByEmail(userId: unknown, emailIn: string): Promise<{ _id: unknown } | null> {
  const email = String(emailIn ?? "").trim().toLowerCase();
  if (!email) return null;
  // QA-1582: the anchors are padded so a row already carrying " x@y.com " still resolves.
  // Canonicalising the WRITE door stops new rows being padded but cannot reach rows already in
  // the database - and one of those is a real trainer whose own login silently resolves to null.
  //
  // QA-1626 (checker, cycle 1 FAIL) - THE WHITESPACE CLASS IS SPELLED OUT BECAUSE THIS REGEX DOES
  // NOT RUN IN NODE. It is handed to MongoDB (`Trainer.find({ email: rx })` below), and Mongo's
  // `\s` is ASCII-ONLY while the write door trims with Node's Unicode-aware String.trim().
  // So NBSP, EM-space, narrow-NBSP, ideographic space and BOM were all stripped on write and
  // UNFINDABLE on read - exactly the rows this half exists to reach. Cycle 1 verified the pattern
  // with rx.test() in Node, where it passed in all four directions, and the `i` flag DOES cross
  // into Mongo, so the case half really was confirmed and made the whitespace half look confirmed
  // too. Verify a regex in the engine that will run it.
  // QA-1626 cycle 2, corrected by MongoDB itself: the first attempt spelled the class with `\uXXXX`
  // escapes and Mongo rejected the whole query - "PCRE2 does not support \F, \L, \l, \N{name}, \U,
  // or \u" (error 51091), 52 times in one wall, crashing three suites. `\x{00A0}` does not match
  // here either. Probed against a real collection, only the LITERAL CHARACTER matches - so the
  // class is built from actual code points. The escape SYNTAX has to belong to the engine that
  // runs it, not only the escape MEANING: that is the same lesson as cycle 1, one layer down.
  // Cycle 2 again, and again the engine had the answer: U+2028 and U+2029 are LEFT OUT, measured
  // one code point at a time against a real collection. They are JavaScript line terminators, so
  // the driver emits them into the pattern as `\u2028`/`\u2029` - and PCRE2 rejects `\u` outright
  // (error 51091). With them in, EVERY login failed: 52 rejected queries, three suites crashed, and
  // the wall read 2623/9. Every other code point below was accepted. They are LINE and PARAGRAPH
  // SEPARATOR - not plausible padding on a typed email - so the honest trade is to cover what this
  // engine can express and say which two it cannot, rather than break sign-in for everyone.
  const WS = "[" + String.raw`\s` + [0x00A0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006,
    0x2007, 0x2008, 0x2009, 0x200A, 0x202F, 0x205F, 0x3000, 0xFEFF]
    .map((c) => String.fromCharCode(c)).join("") + "]*";
  const rx = new RegExp(`^${WS}${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${WS}$`, "i");
  const unlinked = await Trainer.find({ email: rx, $or: [{ user: null }, { user: { $exists: false } }] })
    .select("_id").limit(2).lean<any[]>();
  // QA-1581 (checker, qa-1575 cycle 2): folding the two copies together turned an ATOMIC write into
  // a read-then-write. The original `updateOne` carried `$or: [{user:null},{user:{$exists:false}}]`
  // in its own FILTER, so a row claimed between the read and the write could not be overwritten;
  // splitting the query out lost that. Not exploitable today (`User.email` is unique, so two logins
  // cannot race for one address), but introducing a TOCTOU while removing a duplication is a bad
  // trade at any severity. The guard goes back where it was - in the filter - so the write itself
  // refuses a row that stopped being unlinked.
  if (unlinked.length === 1) {
    const claimed = await Trainer.updateOne(
      { _id: unlinked[0]._id, $or: [{ user: null }, { user: { $exists: false } }] },
      { $set: { user: userId } },
    );
    if (claimed.modifiedCount) return unlinked[0];
    // Lost the claim between the find and the updateOne above - fall through to the re-read below
    // instead of answering null for a race we might have actually won a moment ago.
  } else if (unlinked.length >= 2) {
    // Genuinely ambiguous: two-or-more still-UNLINKED rows share this email right now. That is the
    // one case with no re-read that can save it - link nothing rather than guess which.
    return null;
  }
  // QA-1596 (checker, qa-1581 cycle 1 FAIL) fixed the loser of the updateOne race above by re-reading
  // the row it lost. QA-1602 (checker, qa-1581 cycle 2 FAIL) found that fix only fires when THIS
  // call's OWN find() returned exactly 1 unlinked row and its OWN updateOne then lost - it never
  // fires when this call's OWN find() above already returns ZERO unlinked rows (`unlinked.length ===
  // 0`), which is the DOMINANT branch under real concurrency: by the time a later of several parallel
  // first-sign-in requests runs its find, an earlier sibling has usually already flipped `user`, so
  // the row no longer matches the unlinked filter at all and the old code returned null immediately,
  // never reaching any re-read. Reproduced 3/3 fresh-DB runs, never 8/8 agreement (4/8, 2/8, 2/8).
  //
  // Both paths - "I lost my own claim" and "the row was never unlinked by the time I looked" - mean
  // exactly the same thing: somebody may already hold this email's link, and if that somebody is ME
  // (this same signed-in user, on a sibling request), that is an ANSWER, not an absence. So both fall
  // through to one re-read, keyed on (email, already-linked-to-ME) rather than on the `_id` of a row
  // this branch may never have seen - which is the only key that is correct in every branch that
  // reaches here. Only a row genuinely linked to a DIFFERENT user, or no row at all, still answers
  // null: the ambiguity rule stays intact, we still never guess, we just stop discarding a fact we
  // already hold.
  const winner = await Trainer.findOne({ email: rx, user: userId }).select("_id").lean<any>();
  return winner ? { _id: winner._id } : null;
}


// QA-149 (Manish, 15/08): "Add Trainer se trainer banaya, certified kiya, batch assign kiya —
// login karun to batch dikhta hi nahi." Trainer.user was declared in 2026-08-11 but NOTHING
// ever set it — Add Trainer makes no login, Add User links to no trainer — so is_mine was
// false for every trainer alive and the batch list opened on an empty "My batches". This
// resolver is the ONE place a login becomes a trainer: the explicit link first, then the
// same email (self-healed onto the record so the next read is direct). Never by name.
export async function trainerForLogin(user: { id: string; email?: string | null; role?: string }): Promise<{ _id: unknown } | null> {
  if (user.role !== "Trainer") return null;
  const byLink = await Trainer.findOne({ user: user.id }).select("_id").lean<any>();
  if (byLink) return byLink;
  const email = String(user.email ?? "").trim().toLowerCase();
  if (!email) return null;
  // QA-1578: the ambiguity rule and the write both live in linkTrainerLoginByEmail above, because
  // POST /api/users holds the other half of this and the two copies had already drifted apart.
  return await linkTrainerLoginByEmail(user.id, email);
}

// Rule 38 on by-ID access: scoped users may only touch batches at their locations.
// QA-149: a Trainer login always reaches the batches ASSIGNED to it, even when the login's
// location_scope missed that centre — assignment is the stronger claim.
export async function assertBatchInScope(user: SessionUser, batchId: string) {
  if (!isScoped(user)) return;
  const b = await Batch.findById(batchId).select("location trainer").lean<any>();
  if (!b) throw new HttpError(404, "Batch not found");
  if (user.location_scope.map(String).includes(String(b.location))) return;
  if (user.role === "Trainer" && b.trainer) {
    const me = await trainerForLogin(user);
    if (me && String(me._id) === String(b.trainer)) return;
  }
  throw new HttpError(403, "Batch out of scope");
}

// Same, resolved via a BatchMember id.
export async function assertMemberInScope(user: SessionUser, memberId: string) {
  if (!isScoped(user)) return;
  const m = await BatchMember.findById(memberId).select("batch").lean<any>();
  if (!m) throw new HttpError(404, "Batch member not found");
  await assertBatchInScope(user, String(m.batch));
}

// QA-179 (2026-09-02): the one link-per-active-roster-member minting shape used to live only
// inside api/public-tokens/route.ts's feedback/attendance branch. A second caller (the
// trainer-triggered assessment-date mail) needed the exact same idempotent mint-or-reuse, and
// this codebase has already paid once for a "one concept, several near-copies" mistake
// (normalizeCan, QA-449) — so this is the shared definition, not a second inline copy.
// `candidateSelect` defaults to the original caller's fields; a caller needing more (e.g. email,
// for a mail send) passes its own projection.
export async function mintMemberLinks(
  purpose: "feedback" | "attendance",
  batchId: string,
  userId: string,
  candidateSelect = "name phone",
) {
  const members = await BatchMember.find({ batch: batchId, left_on: null })
    .populate("candidate", candidateSelect).lean<any[]>();
  const items: any[] = [];
  for (const m of members) {
    const existing = await PublicToken.findOne({ purpose, batch_member: m._id, active: true }).lean<any>();
    if (existing) { items.push({ ...existing, batch_member: m }); continue; }
    const doc = await PublicToken.create({
      token: crypto.randomBytes(16).toString("hex"),
      purpose, batch_member: m._id, created_by: userId,
    });
    items.push({ ...doc.toObject(), batch_member: m });
  }
  return items;
}

// QA-125 (checker, 15/08): Rule 38 on by-ID TRAINER access. The trainers LIST hides
// out-of-scope people (nomination/capability/home union — trainers/route.ts scopeFilter),
// but every item-level route only asked "may you manage trainers", never "may you manage
// THIS trainer" — a Gurugram SPOC documented, un-documented and edited a trainer they
// could not even see. Seventh occurrence of the list-hides/item-allows pattern and the
// first on writes, so the check is a shared helper, not another spot fix.
// A trainer tied to NO centre is out of scope for every scoped user (fail closed) — the
// same person the list already refuses to show them.
export function trainerScopeTies(t: { nominated_for_location?: unknown; home_location?: unknown; capable_locations?: unknown[] }): string[] {
  return [t.nominated_for_location, t.home_location, ...((t.capable_locations as unknown[]) ?? [])]
    .filter(Boolean)
    .map((v) => String((v as { _id?: unknown })?._id ?? v));
}
export function assertTrainerDocInScope(user: SessionUser, t: { nominated_for_location?: unknown; home_location?: unknown; capable_locations?: unknown[] } | null) {
  if (!isScoped(user)) return;
  if (!t) throw new HttpError(404, "Trainer not found");
  const allowed = user.location_scope.map(String);
  if (!trainerScopeTies(t).some((id) => allowed.includes(id))) {
    throw new HttpError(403, "Trainer out of scope — this person is not tied to your centre.");
  }
}
export async function assertTrainerInScope(user: SessionUser, trainerId: string) {
  if (!isScoped(user)) return;
  const t = await Trainer.findById(trainerId).select("nominated_for_location home_location capable_locations").lean<any>();
  assertTrainerDocInScope(user, t);
}
// Rule 38, the destination half for a ROOM (center-manager-role review): a room belongs to one centre, so a
// scoped login may put a batch only into a room of its own centres. ONE definition for both batch doors
// (create and PATCH); the 403 comes before any availability check so the refusal never leaks another
// centre's batch code in a 409.
export async function assertRoomInScope(user: SessionUser, roomId: string) {
  if (!isScoped(user)) return;
  const rm = await Room.findById(roomId).select("location").lean<any>();
  if (!rm) throw new HttpError(404, "Room not found");
  if (!user.location_scope.map(String).includes(String(rm.location))) {
    throw new HttpError(403, "Room out of scope - it belongs to another centre.");
  }
}

// QA-1575 (client RPL mandate item 7, relayed by Umesh 2026-08-27; his decision, asked directly and
// recorded verbatim in qa/feedback-inbox.md: "Trainer sirf APNE documents daal sake").
//
// The mandate requires "Trainer documentation, including experience certificates and relevant
// qualifications/certificates" for every RPL batch. Seven of the client's eight document classes
// already ship; this one did not, for one reason: BOTH doors of
// /api/trainers/[id]/documents demanded `trainers.manage`, and the Trainer role carries
// ["batches.daily_log", "closure.manage"]. So the person who OWNS the certificate was the one
// person who could not file it, and every trainer certificate had to travel through an operator.
//
// Two levels, deliberately not one:
//   "manage" - today's right, unchanged, still scope-checked (QA-125: Aadhaar/PAN are personnel
//              data, so the right alone was never enough and still is not).
//   "self"   - a Trainer login on ITS OWN trainer record, resolved through trainerForLogin() and
//              nothing else. Never by name, never by e-mail alone at this door - that resolver is
//              the ONE place a login becomes a trainer (QA-149) and re-deriving it here is exactly
//              what ARCHITECTURE section 3 exists to prevent.
//
// Returns which level was granted so the caller can narrow what "self" may do; throws the
// project's own worded 403 otherwise, so a stranger sees no difference between "no right" and
// "not your record".
export async function trainerDocsAccess(user: SessionUser, trainerId: string): Promise<"manage" | "self"> {
  if (await hasEditLevel(user, "trainers.manage")) {
    await assertTrainerInScope(user, trainerId);
    return "manage";
  }
  const me = await trainerForLogin(user);
  if (me && String(me._id) === String(trainerId)) return "self";
  await requirePerm(user, "trainers.manage"); // throws with the wording every other door uses
  throw new HttpError(403, "You do not have the \"Trainers\" right. Ask an Admin to grant it.");
}
// QA-125 follow-up (checker design note, 15/08): capable_locations is a TEACHING tie — a
// trainer capable at ten centres would hand all ten SPOCs delete rights over their
// Aadhaar/PAN. Document DELETION follows ownership instead: the nominating centre or the
// home centre. Only a trainer with neither (the quick-invite window, capable-only) falls
// back to the full union — otherwise a mis-upload in that window needs an Admin, which is
// the QA-112 pain this delete exists to end. Reads and uploads keep the wide union.
export async function assertTrainerDocDeleteInScope(user: SessionUser, trainerId: string) {
  if (!isScoped(user)) return;
  const t = await Trainer.findById(trainerId).select("nominated_for_location home_location capable_locations").lean<any>();
  if (!t) throw new HttpError(404, "Trainer not found");
  const owners = [t.nominated_for_location, t.home_location]
    .filter(Boolean)
    .map((v) => String((v as { _id?: unknown })?._id ?? v));
  if (!owners.length) return assertTrainerDocInScope(user, t);
  const allowed = user.location_scope.map(String);
  if (!owners.some((id) => allowed.includes(id))) {
    throw new HttpError(403, "Only the nominating or home centre may delete this trainer's documents.");
  }
}

// QA-093/119 (15/08): the assessment threshold stops being "a guess wearing a number"
// the moment the scheme master carries real hours — min/total from the SCHEME row wins,
// the Defaults percentage stays the honest fallback until Manish's data lands.
export async function minAttendancePctForScheme(scheme: string | undefined, fallbackPct: number): Promise<{ pct: number; source: "scheme" | "defaults" }> {
  if (scheme) {
    const s = await Scheme.findOne({ name: scheme, active: true }).select("total_hours min_required_hours").lean<any>();
    if (s && Number.isFinite(s.total_hours) && Number.isFinite(s.min_required_hours)
      && s.total_hours > 0 && s.min_required_hours > 0 && s.min_required_hours <= s.total_hours) {
      return { pct: Math.round((s.min_required_hours / s.total_hours) * 100), source: "scheme" };
    }
  }
  return { pct: fallbackPct, source: "defaults" };
}

export function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

export function dayStart(d: Date | string): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

// 2026-08-12 audit F-008 (S1): dayStart() is midnight in the SERVER PROCESS's timezone, and
// DailyLog.log_date was stored with it — so "7 Aug" written by a laptop in IST is a different
// instant from "7 Aug" written by the container in UTC. Lookups compared those instants for
// exact equality, so the missing-log alarm never matched the seeded rows and reported "no daily
// log for 8 operating days" directly above a table listing five. It also means the
// {batch, log_date} unique index behind Rule 27 is keyed on a timezone-dependent value.
//
// dayKey is the calendar date itself, pinned to UTC midnight so it does not move with the
// server's timezone. dayRange spans exactly that calendar day for querying.
// QA-097/QA-098 (checker, 14/08): the candidate importer parsed dates with new Date(),
// which cannot read the DD-MM-YYYY its own template asks for (Invalid → silently dropped)
// and reads "05-06-2001" as May 5th; and an .xlsx sheet hands dates over as Excel SERIAL
// numbers. ONE parser for every importer: day-first always wins on ambiguity (the
// template's stated format), serials are days since 1899-12-30, and anything unreadable
// returns null so the caller can REPORT it by row — never guess, never drop silently.
export function parseSheetDate(raw: unknown): Date | null {
  if (raw == null || raw === "") return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : dayKey(raw);
  const build = (y: number, mo: number, d: number): Date | null => {
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt : null;
  };
  if (typeof raw === "number" || /^\d{4,6}(\.\d+)?$/.test(String(raw).trim())) {
    const n = Number(raw);
    // Excel serial: days since 1899-12-30. 20k..60k ≈ years 1954..2064.
    if (Number.isFinite(n) && n > 20000 && n < 60000) {
      // trainer-pay (reviewer): FLOOR, not round - a date-time cell (46130.75 = 6 pm) is that day, not the next.
      // The epsilon keeps a float-noise whole day (46130.9999999) on its own date.
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(n + 1e-6) * 86_400_000);
    }
  }
  const s = String(raw).trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(s); // ISO year-first
  if (m) return build(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s); // DD-MM-YYYY (template format)
  if (m) {
    const yy = +m[3];
    return build(m[3].length <= 2 ? (yy <= 29 ? 2000 + yy : 1900 + yy) : yy, +m[2], +m[1]);
  }
  return null;
}

// QA-081 (checker, 14/08): Rule 53 fixed "today" in one place and left three other
// definitions behind it. ONE definition now: the IST calendar date, in dayKey (UTC-
// midnight) encoding — at 1am IST the server's UTC date is still yesterday, the same
// class as the QA-056 DOB lockout.
export function istToday(): Date {
  return dayKey(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10));
}

// mtg-c1 (R4): the IST calendar day (YYYY-MM-DD) and the IST minute-of-day of ANY instant, not only of
// "now" - the daily digest's tick is handed its clock as an argument so a test can put it at 20:59 and
// 22:00 without touching the process clock. `istToday()` above is the same shift applied to the real
// clock; its literal stays inline because check-user-copy.mjs (QA-1123) reads that shift to prove the
// client's istTodayInput and the server agree.
export const IST_OFFSET_MIN = 330;
export function istDayOf(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}
export function istMinuteOfDay(now: Date = new Date()): number {
  const t = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

export function dayKey(d: Date | string): Date {
  if (typeof d === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }
  const dt = new Date(d);
  return new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
}

export function dayRange(d: Date | string): { $gte: Date; $lt: Date } {
  const s = dayKey(d);
  return { $gte: s, $lt: new Date(s.getTime() + 86_400_000) };
}

// ---------- Computed values (§5) ----------
export function computePlannedEnd(planned_start: Date, program: { duration_days: number; buffer_days: number }): Date {
  // Rule 15
  return addDays(planned_start, program.duration_days + program.buffer_days);
}

export function capacitySummary(
  approved_target: number,
  program: { default_batch_size: number; duration_days: number; buffer_days: number; completion_deadline_days: number },
  maxConcurrentBatches = 5,
) {
  const batches_required = Math.ceil(approved_target / program.default_batch_size);
  const batch_duration = program.duration_days + program.buffer_days;
  const trainer_days = batches_required * batch_duration;
  // Two constraints, both from the spec: the deadline (meeting whiteboard math) and the
  // per-trainer batch cap (RPL M6). Whichever needs more trainers wins.
  const by_deadline = Math.ceil(trainer_days / program.completion_deadline_days);
  const by_concurrency = Math.ceil(batches_required / Math.max(1, maxConcurrentBatches));
  const trainers_required = Math.max(by_deadline, by_concurrency);
  return {
    batches_required, batch_duration, trainer_days, by_deadline, by_concurrency, trainers_required,
    sentence: `Target ${approved_target} → ${batches_required} batches × ${batch_duration} days = ${trainer_days} trainer-days → ${trainers_required} trainer${trainers_required === 1 ? "" : "s"} required within ${program.completion_deadline_days} days.`,
  };
}

// 2026-08-27 (Umesh, verbal): programs/[id]/route.ts's DELETE is a deliberate, unconditional
// delete ("Delete hamesha allow karo, Admin ki marzi") — no usage/reference check, and this
// function adds none. What Umesh asked for is INFORMATIONAL: the confirm dialog on
// admin/page.tsx never named what breaks. This is the read-only count the confirm string quotes
// before the click — same Promise.all(countDocuments) shape as batches/[id]/route.ts's DELETE
// handler (member/results/costs/... carried-work count), scoped to a Program instead of a Batch.
//
// QA-2814: the count above only ever reached `program` through Batch → BatchMember, so anything
// that points at a Program WITHOUT going through a Batch was invisible to the warning — the Admin
// made the delete call on a number that undercounted what actually breaks. `src/models/index.ts`
// has five more required-or-real references to Program: LocationTarget.program (:488, required),
// TrainerRequest.program (:676, required), Candidate.program (:741, required — a candidate can
// carry a program before ever joining a batch), and two Trainer fields that are not required but
// are real pointers a delete would orphan just the same: programs_applied (:553, array) and
// nominated_for_program (:566). Each gets its own count, mirrored on the same
// Promise.all(countDocuments)/distinct shape the batch-derived counts already use — kept SEPARATE
// from `candidates`/`batches`/`target_seats` rather than merged into them, because a
// batch-member candidate and a Candidate.program-only candidate are different populations (a
// candidate can hold one without the other) and collapsing them would need a dedup query this
// function never needed before. Delete behaviour is UNCHANGED — this is still read-only counting.
export async function programUsage(programId: string) {
  const batchIds = await Batch.find({ program: programId }).distinct("_id");
  const [candidates, targetAgg, location_targets, trainer_requests, direct_candidates, trainers] = await Promise.all([
    batchIds.length ? BatchMember.countDocuments({ batch: { $in: batchIds } }) : 0,
    batchIds.length
      ? Batch.aggregate([{ $match: { _id: { $in: batchIds } } }, { $group: { _id: null, sum: { $sum: "$target_size" } } }])
      : [],
    LocationTarget.countDocuments({ program: programId }),
    TrainerRequest.countDocuments({ program: programId }),
    Candidate.countDocuments({ program: programId }),
    Trainer.countDocuments({ $or: [{ programs_applied: programId }, { nominated_for_program: programId }] }),
  ]);
  return {
    batches: batchIds.length, candidates, target_seats: targetAgg[0]?.sum ?? 0,
    location_targets, trainer_requests, direct_candidates, trainers,
  };
}

// qa-location-delete-warn-impact (Umesh, 2026-09-22, qa/gates/location-delete-behaviour.md): the
// read-only impact preview that the Option-B location delete quotes before the typed confirm — the
// same shape `programUsage` above has (the programme Option-B precedent) and the same
// Promise.all(countDocuments) shape `batches/[id]/route.ts`'s force-delete uses for its `carried`
// counts. A Location is referenced by ~19 fields across the model graph (grep `oid("Location"` in
// models/index.ts); a required `Batch.location` and `LocationTarget`/`Room`/`MeetingNote` children
// among them. This reaches EVERY one of them, so the warning cannot undercount what a delete
// orphans — the exact failure QA-2814 fixed one entity over, where programUsage only reached
// `program` through a Batch and missed the direct references. Delete behaviour is UNCHANGED by this
// function — it is read-only counting; the DELETE route decides nothing from a refusal, only names
// the blast radius. The batch list is returned by CODE (a Batch has no name) so the UI can name them.
export async function locationUsage(locationId: string) {
  const batchDocs = await Batch.find({ location: locationId }).select("code").sort({ code: 1 }).lean<any[]>();
  const [
    rooms, targets, meeting_notes, trainer_requests, cost_entries, govt_imports, govt_rows,
    candidates, interested_candidates, home_trainers, capable_trainers, nominated_trainers,
    approvals, notifications, sheet_changes, public_tokens, recipient_tokens, users_scoped,
  ] = await Promise.all([
    Room.countDocuments({ location: locationId }),                          // Room.location (required)
    LocationTarget.countDocuments({ location: locationId }),                // LocationTarget.location (required)
    MeetingNote.countDocuments({ location: locationId }),                   // MeetingNote.location (required)
    TrainerRequest.countDocuments({ location: locationId }),               // TrainerRequest.location (required)
    CostEntry.countDocuments({ location: locationId }),                     // CostEntry.location
    GovtAttendanceImport.countDocuments({ location: locationId }),          // GovtAttendanceImport.location
    GovtAttendanceRow.countDocuments({ location: locationId }),             // GovtAttendanceRow.location
    Candidate.countDocuments({ location: locationId }),                     // Candidate.location (pool)
    Candidate.countDocuments({ interested_locations: locationId }),         // Candidate.interested_locations[]
    Trainer.countDocuments({ home_location: locationId }),                  // Trainer.home_location
    Trainer.countDocuments({ capable_locations: locationId }),             // Trainer.capable_locations[]
    Trainer.countDocuments({ nominated_for_location: locationId }),         // Trainer.nominated_for_location
    ApprovalRequest.countDocuments({ location: locationId }),              // ApprovalRequest.location
    Notification.countDocuments({ location: locationId }),                 // Notification.location
    SheetChange.countDocuments({ location: locationId }),                  // SheetChange.location
    PublicToken.countDocuments({ location: locationId }),                  // PublicToken.location
    PublicToken.countDocuments({ recipient_location: locationId }),        // PublicToken.recipient_location
    User.countDocuments({ location_scope: locationId }),                   // User.location_scope[]
  ]);
  const counts = {
    batches: batchDocs.length, rooms, targets, meeting_notes, trainer_requests, cost_entries,
    govt_imports, govt_rows, candidates, interested_candidates, home_trainers, capable_trainers,
    nominated_trainers, approvals, notifications, sheet_changes, public_tokens, recipient_tokens,
    users_scoped,
  };
  const total = Object.values(counts).reduce((a, n) => a + n, 0);
  return { batch_list: batchDocs.map((b) => ({ id: String(b._id), code: b.code })), counts, total };
}

// ---------- Trainer rules ----------
function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function batchRange(b: { planned_start: Date; planned_end?: Date | null; actual_start?: Date | null; status: string }): [Date, Date] {
  // Rule 10: planned_start..planned_end, or actual_start..planned_end once Active
  const start = b.status === "Active" || b.status === "Closing" ? (b.actual_start ?? b.planned_start) : b.planned_start;
  const end = b.planned_end ?? addDays(start, 30);
  return [new Date(start), new Date(end)];
}

// Meeting 2026-10-06 (R2): when a booking clashes, the person must be told WHICH batch holds the
// trainer or the room, UNTIL WHEN, and what to do instead. There is no override (Umesh refused
// double booking); the way out is to leave the resource on "Assign later" and book a free one after.
// ONE wording, used by every refusal below and therefore by both doors that assign a trainer or a
// room (POST /api/batches and PATCH /api/batches/[id]), so the two cannot drift apart.
function bookedUntil(b: { planned_start: Date; planned_end?: Date | null; actual_start?: Date | null; status: string }): string {
  return batchRange(b)[1].toDateString();
}
function assignLaterHint(what: "trainer" | "room"): string {
  return ` Choose "Assign later" for the ${what} to go ahead without one, then assign a free ${what} once there is one.`;
}

// 2026-08-11: "HH:mm" time-slot pair on a batch. Two slots clash when both are fully
// defined and the times overlap. Batches without slots do NOT clash by time (backward
// compatible — the concurrency cap alone governs them, as before).
function slotsClash(aStart?: string | null, aEnd?: string | null, bStart?: string | null, bEnd?: string | null): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  return aStart < bEnd && bStart < aEnd;
}

// QA-138: the slot guideline rule moved to slot-rules.ts (client-safe) so the batch form can
// run the SAME check while the operator types. One rule, two callers — no drifting copy.
import { slotGuidelineErrors, slotHoursPerDay } from "@/lib/slot-rules";
export { slotGuidelineErrors };

export async function assertSlotWithinGuidelines(
  slot: { slot_start?: string | null; slot_end?: string | null } | undefined,
) {
  const errs = slotGuidelineErrors(slot, await getDefaults());
  if (errs.length) throw new HttpError(400, errs.join(" "));
}

// Rule 10: hard block if trainer would exceed max_concurrent_batches on overlapping ranges.
// 2026-08-11 addition: when both batches carry a time slot, a same-time overlap is blocked
// outright — a trainer cannot teach two rooms at 9:00 no matter how low the count is.
// 2026-08-12 addition: and no more than max_batches_per_day slotted batches on one day, since
// two 4-hour sessions is the pattern the scheme sanctions.
export async function assertTrainerAvailableForBatch(
  trainerId: string, batchId: string | null, planned_start: Date, planned_end: Date,
  slot?: { slot_start?: string | null; slot_end?: string | null },
) {
  const trainer = await Trainer.findById(trainerId).lean<any>();
  if (!trainer) throw new HttpError(400, "Trainer not found");
  // QA-1745 (REQ-389a): a trainer is a human being and these four refusals are messages a user is
  // shown, so they carry the same separator every other person list in this product carries. The
  // portal-ID slot is `govt_candidate_id` — the portal "Candidate ID" (CAN_…), the SAME identity a
  // candidate's `sidh_candidate_id` holds — NOT `tr_id`, which is the NSDC TR certification number
  // and a different thing. `phone` is required on TrainerSchema, so this never renders a bare name.
  const trainerName = trainerLabel(trainer);
  const others = await Batch.find({
    trainer: trainerId,
    status: { $in: ACTIVE_BATCH_STATUSES },
    ...(batchId ? { _id: { $ne: batchId } } : {}),
  }).populate("location", "name code").lean<any[]>();
  const overlapping = others.filter((b) => {
    const [s, e] = batchRange(b);
    return rangesOverlap(new Date(planned_start), new Date(planned_end), s, e);
  });
  const clash = overlapping.find((b) => slotsClash(slot?.slot_start, slot?.slot_end, b.slot_start, b.slot_end));
  if (clash) {
    throw new HttpError(409,
      `Time slot clash: Trainer ${trainerName} already teaches batch ${clash.code} at ${clash.location?.name ?? "?"} during ${clash.slot_start}–${clash.slot_end}, booked until ${bookedUntil(clash)}.${assignLaterHint("trainer")}`);
  }
  // Two 4-hour batches a day is the sanctioned pattern (Manish, 2026-08-12). Only slotted
  // batches are counted — an unslotted batch is "whole day" and is already governed by the
  // concurrency cap, so counting it here would double-penalise legacy data.
  if (slot?.slot_start && slot?.slot_end) {
    const dflt = await getDefaults();
    const maxPerDay = dflt.max_batches_per_day ?? 2;
    const sameDaySlotted = overlapping.filter((b) => b.slot_start && b.slot_end);
    if (sameDaySlotted.length + 1 > maxPerDay) {
      throw new HttpError(409,
        `Scheme guideline: at most ${maxPerDay} sessions a day. Trainer ${trainerName} already runs ${sameDaySlotted.length} slotted batch(es) over these dates (${sameDaySlotted.map((b) => `${b.code} ${b.slot_start}–${b.slot_end}, until ${bookedUntil(b)}`).join("; ")}).${assignLaterHint("trainer")}`);
    }
    // QA-144: the CEO's 8-hour rule. The session cap above bounds HOW MANY sessions; this
    // bounds their TOTAL hours, because two 4-hour sessions pass the count while 4+8 must
    // not. Slot-less batches carry no computable hours and stay outside, exactly as they
    // do for the time-clash check.
    const maxDailyHours = dflt.max_daily_hours ?? 8;
    const hours = [slot, ...sameDaySlotted].reduce((sum, b) => sum + (slotHoursPerDay(b) ?? 0), 0);
    if (hours > maxDailyHours) {
      throw new HttpError(409,
        `Trainer ${trainerName} would teach ${hours}h on overlapping days (${sameDaySlotted.map((b) => `${b.code} ${b.slot_start}–${b.slot_end}, until ${bookedUntil(b)}`).join("; ")} + this batch ${slot.slot_start}–${slot.slot_end}); max daily hours = ${maxDailyHours}.${assignLaterHint("trainer")}`);
    }
  }
  // 2026-08-12 audit F-001: Admin → Defaults shows a "Max concurrent batches" field, but Rule 10
  // read only the per-trainer number, so changing that Default did nothing to enforcement — it
  // fed only the capacity sentence on the location screen. Production had the Default at 5 while
  // the cap actually applied was 4. The per-trainer value still wins when it is set (some
  // trainers genuinely carry more or fewer); the Default is the policy behind everyone else.
  const cap = trainer.max_concurrent_batches ?? (await getDefaults()).max_concurrent_batches ?? 1;
  if (overlapping.length + 1 > cap) {
    // Every batch that holds the trainer in these dates, each with its own end date: with a cap above
    // one, naming only the first would leave the person guessing which of them to wait for.
    const holders = overlapping.map((c) => `${c.code} at ${c.location?.name ?? "?"} (${new Date(batchRange(c)[0]).toDateString()} – ${bookedUntil(c)})`).join("; ");
    throw new HttpError(409,
      `Trainer ${trainerName} already assigned to batch ${holders}; max concurrent = ${cap}.${assignLaterHint("trainer")}`);
  }
}

// 2026-08-11: a trainer still in the hiring pipeline can be booked ahead, but the operator
// must see it. Warn, never block — the availability/TOT date rules (Rule 11) hard-gate the
// actual start. Same for location capability ("trainer कहाँ-कहाँ training ले सकता है"):
// an empty list means "anywhere"; a non-empty list that excludes the batch's location warns.
export async function trainerBookingWarnings(trainerId: string, locationId?: unknown): Promise<string[]> {
  // QA-1745 (REQ-389a): phone + govt_candidate_id ride along so these two warnings name a trainer
  // the same way every other person list does — a bare name does not separate two same-name people.
  const t = await Trainer.findById(trainerId).select("name phone govt_candidate_id tr_id pipeline_status capable_locations").lean<any>();
  if (!t) return [];
  const tName = trainerLabel(t);
  const warnings: string[] = [];
  if (t.pipeline_status && t.pipeline_status !== "Certified") {
    warnings.push(`Trainer ${tName} is still "${t.pipeline_status}" — not yet Certified, so they have no TR ID for the portal.`);
  }
  if (locationId && t.capable_locations?.length &&
      !t.capable_locations.map(String).includes(String(locationId))) {
    const loc = await Location.findById(locationId).select("name").lean<any>();
    warnings.push(`Trainer ${tName} is not listed as able to train at ${loc?.name ?? "this location"} — check travel/availability.`);
  }
  return warnings;
}

// Back-compat wrapper (kept for existing callers/tests).
export async function trainerPipelineWarning(trainerId: string): Promise<string | null> {
  const w = await trainerBookingWarnings(trainerId);
  return w[0] ?? null;
}

// Rule 12: Trainer.status is derived.
export async function deriveTrainerStatus(trainerId: string) {
  const trainer = await Trainer.findById(trainerId);
  if (!trainer) return;
  if (trainer.status === "Unavailable") return; // manual override wins
  const activeCount = await Batch.countDocuments({ trainer: trainerId, status: { $in: ACTIVE_BATCH_STATUSES } });
  const next = activeCount > 0 ? "Assigned" : "Available";
  if (trainer.status !== next) {
    trainer.status = next;
    await trainer.save();
  }
}

// ---------- Room rules ----------
function sessionsConflict(a: string, b: string): boolean {
  // Rule 13: Full Day conflicts with both Morning and Afternoon
  return a === "Full Day" || b === "Full Day" || a === b;
}

export async function assertRoomFreeForBatch(roomId: string, batchId: string | null, planned_start: Date, planned_end: Date, session: string) {
  const others = await Batch.find({
    room: roomId,
    status: { $in: ACTIVE_BATCH_STATUSES },
    ...(batchId ? { _id: { $ne: batchId } } : {}),
  }).lean<any[]>();
  for (const b of others) {
    const [s, e] = batchRange(b);
    if (rangesOverlap(new Date(planned_start), new Date(planned_end), s, e) && sessionsConflict(session, b.session)) {
      throw new HttpError(409, `Room already hosts batch ${b.code} (${b.session}) from ${s.toDateString()} until ${bookedUntil(b)}.${assignLaterHint("room")}`);
    }
  }
}

// ---------- Roster (Rules 20–26) ----------
// Rule 26: roster on date D
export async function rosterOnDate(batchId: string, d: Date): Promise<any[]> {
  // QA-894 (-230): dayKey, not dayStart — the same encoding the roster is WRITTEN with.
  //
  // The join date is stored by `addMemberChecked` (:425) and restamped by `transitionBatch` (:738),
  // and both now use `dayKey`. Comparing those with `dayStart` asked the question in a different
  // encoding than the answer was written in: on a server whose local timezone is not UTC, a member
  // who joined TODAY has `joined_on` = today at 00:00 UTC while `dayStart(today)` is 18:30 UTC
  // YESTERDAY, so `joined_on <= D` is false and someone who joined this morning is not on this
  // morning's roster. Found by FL4 going red under this unit, not by reading the code.
  //
  // This does not make the product "run on UTC". `istToday()` (:191) decides what day it is in IST
  // and always has; `dayKey` is only how that day is WRITTEN DOWN, pinned so it cannot drift when
  // the same date is written by a UTC container and read by an IST laptop. That drift is F-008
  // (:145), an S1 — it is the reason the missing-log alarm once reported "no daily log for 8
  // operating days" directly above a table listing five.
  const D = dayKey(d);
  return BatchMember.find({
    batch: batchId,
    joined_on: { $lte: D },
    $or: [{ left_on: null }, { left_on: { $gt: D } }],
  }).lean<any[]>();
}

export async function activeRoster(batchId: string): Promise<any[]> {
  return BatchMember.find({ batch: batchId, left_on: null }).lean<any[]>();
}

// Rule 20 + 21: add a candidate to a batch.
// Returns { member, warning } — over-target assignment is a WARNING, not a block: centres
// deliberately assign a dropout buffer. The hard cap lands on enrolment (Rule 48).
/**
 * Was this batch's START recorded AFTER it happened? (-231 cycle 3, QA-957/QA-958.)
 *
 * The question is not "did it start on a past day" — that is true of nearly every running batch, and
 * asking it that way is what shipped a live regression in `-230`: a walk-in added today to an
 * ordinary running batch was written back to its start date, and a government-portal attendance row
 * could then claim a student attended before they enrolled.
 *
 * The record already answers it, and there are TWO doors that write the record:
 *   `backdated_start`  — transitionBatch's explicit override, someone typing in a batch that ran (:805)
 *   `auto_activated`   — activateFromEvidence turning a Planning batch Active off portal attendance
 *                        or daily logs, with actual_start set to the earliest evidenced day (:725)
 * Cycle 2 asked only about the first, so the second inherited the original defect in silence —
 * and `e2e-govt.mjs:298` calls that fixture "an after-the-fact Planning batch" in its own words.
 *
 * ONE function, because the API and the roster door both need this answer and re-deriving it in two
 * places is ARCHITECTURE.md §3.1's shape — which is exactly how the screen and the server came to
 * disagree in cycle 2 (the client re-computed "backdated" from a date and promised the operator the
 * opposite of what the server did).
 */
export async function startWasRecordedAfterTheFact(batchId: unknown): Promise<boolean> {
  return !!(await AuditLog.exists({
    entity: "Batch",
    entity_id: batchId,
    field: { $in: ["backdated_start", "auto_activated"] },
  }));
}

// qa-import-into-batch (-325): the two refusal TEXTS addMemberChecked owns, factored out so the importer's
// PREVIEW can show a row the very same sentence the commit would throw - before the row has an _id. One
// spelling each; addMemberChecked below is still the commit-time authority for both rules.
export function rule20Sentence(batchCode: unknown): string {
  return `Candidate already active in batch ${batchCode}.`;
}
export function upcomingInterestRefusal(cand: { name?: string | null; phone?: string | null; sidh_candidate_id?: string | null }): string {
  return `${personLabel(cand) || "This candidate"} is marked as interested in the Upcoming batch, so they are not being enrolled yet. ` +
    `Open their record and change "Interested in" to "The current batch" first — then add them.`;
}

// ---- #7/#8/#9 (Umesh, 8 Dec): who brought this student in ----
// One shape for every door that sets it: the roster add, the Candidates page assign, the import, the
// per-card change and the tick-many bulk set. `undefined` means "this request says nothing about it".
export type MobilisationPick = { mobiliser: Types.ObjectId | null; no_mobiliser: boolean; label: string };
export const MOBILISATION_LABEL = { none: "No mobilisation", unset: "Not set" } as const;

// The request value -> a pick, or a 400 that says what to do. A mobiliser id, "none" (came on their own),
// or null / "" (clear it back to Not set). The mobiliser must be on the list, active, and serve THIS
// batch's centre - the dropdown only offers those, and the server does not trust the dropdown.
export async function resolveMobiliserPick(batch: { location?: any }, raw: unknown): Promise<MobilisationPick | undefined> {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return { mobiliser: null, no_mobiliser: false, label: MOBILISATION_LABEL.unset };
  if (raw === "none") return { mobiliser: null, no_mobiliser: true, label: MOBILISATION_LABEL.none };
  const id = String(raw);
  const m = Types.ObjectId.isValid(id) ? await Mobiliser.findById(id).select("name active locations").lean<any>() : null;
  if (!m) throw new HttpError(400, "That mobiliser is not on the list. Add them in Admin, Master Lists, Mobilisers.");
  if (m.active === false) throw new HttpError(400, `${m.name} is marked inactive, so they cannot be picked. Make them active again in Admin, Master Lists, Mobilisers.`);
  const centre = String(batch.location?._id ?? batch.location ?? "");
  if (!(m.locations ?? []).some((l: unknown) => String(l) === centre)) {
    throw new HttpError(400, `${m.name} does not work for this batch's centre. Add the centre to them in Admin, Master Lists, Mobilisers, or pick someone else.`);
  }
  return { mobiliser: m._id, no_mobiliser: false, label: m.name };
}

// Writes one pick onto several seats of ONE batch, all or nothing: a list naming a seat of another batch
// changes no seat at all. Each seat gets an audit row, old -> new.
export async function setMobilisation(batchId: string, memberIds: unknown, pick: MobilisationPick, actorId: string) {
  const ids = [...new Set((Array.isArray(memberIds) ? memberIds : []).map((v) => String(v ?? "")))].filter(Boolean);
  if (!ids.length) throw new HttpError(400, "Tick at least one candidate first.");
  if (ids.some((v) => !Types.ObjectId.isValid(v))) throw new HttpError(400, "One of the ticked rows is not a roster row, so nothing was changed.");
  const rows = await BatchMember.find({ _id: { $in: ids } }).select("batch mobiliser no_mobiliser left_on").populate("mobiliser", "name").lean<any[]>();
  if (rows.length !== ids.length || rows.some((r) => String(r.batch) !== String(batchId))) {
    throw new HttpError(400, "Some of the ticked rows are not on this batch, so nothing was changed.");
  }
  // A seat that has left is read-only on every door (updateEnrollment refuses it with 409 too).
  if (rows.some((r) => r.left_on)) {
    throw new HttpError(409, "Some of the ticked candidates have left this batch, so nothing was changed. Untick them and try again.");
  }
  await BatchMember.updateMany({ _id: { $in: ids }, batch: batchId }, { $set: { mobiliser: pick.mobiliser, no_mobiliser: pick.no_mobiliser } });
  for (const r of rows) {
    const was = r.no_mobiliser ? MOBILISATION_LABEL.none : r.mobiliser?.name ?? MOBILISATION_LABEL.unset;
    if (was !== pick.label) await audit({ entity: "BatchMember", entityId: r._id, field: "mobiliser", oldValue: was, newValue: pick.label, actor: actorId });
  }
  return { updated: ids.length };
}

export async function addMemberChecked(batchId: string, candidateId: string, joined_on?: Date | null, mobilisation?: MobilisationPick) {
  // Both roster-add doors land here — `api/batches/[id]/members` (single) and
  // `api/candidates/assign` (bulk). ARCHITECTURE.md §3.1 records that those two have already drifted
  // apart once (QA-273: one adopted a centre-less candidate, the other refused them by comparing
  // against the string "undefined"), which is why anything that decides whether or how someone joins
  // belongs in this function and not in a route.
  //
  // Kept in three named parts on purpose, so the next precondition drops in beside the existing one
  // rather than becoming a third spelling of "things to check before someone joins a batch".

  // ---- 1. preconditions: everything that can REFUSE the join ----
  // HOLDS_PERSON, not `left_on: null` alone: a seat in a Completed/Cancelled batch is released and no longer
  // holds the person (re-enrolment, 2026-11-02).
  const existing = await BatchMember.findOne({ candidate: candidateId, ...HOLDS_PERSON }).populate("batch", "code").lean<any>();
  if (existing) {
    throw new HttpError(409, `Rule 20: ${rule20Sentence(existing.batch?.code ?? existing.batch)}`);
  }

  // QA-2794 (S2, Umesh's 2026-09-20 recording): a candidate dropped from THIS batch keeps their
  // BatchMember row (dropMemberChecked sets left_on + lifecycle_status "Dropped"; the row is never
  // deleted). The pool picker at batches/[id]/page.tsx:1515 whitelists "Dropped" exactly so a centre
  // can bring such a candidate back in — but until now the only door back was BatchMember.create,
  // which collided with the `{batch, candidate}` unique index (models/index.ts:941) the instant it
  // ran, surfacing as a raw "Duplicate key error" with no recovery.
  //
  // Umesh's decision (AskUserQuestion, 2026-09-20, qa/gates/video-2026-09-20-fee-switch.md): REVIVE
  // the existing row rather than widen the unique index to allow a second one — two rows for one
  // person in one batch would double-count on the roster, attendance, results and closure, and he
  // explicitly declined that path. So: look for THIS batch's own dropped row for this candidate
  // before falling through to create. A row dropped in a DIFFERENT batch is irrelevant here — the
  // `existing` check above already refused anyone active elsewhere, and a stale row in some other
  // batch has its own `{batch, candidate}` pair, so it can never collide with this one.
  const droppedHere = await BatchMember.findOne({ batch: batchId, candidate: candidateId, left_on: { $ne: null } });

  // QA-945 (-230, Umesh 24/08): "jo future interested hai unka status jab tak update nhi hoga tho vo
  // batch mai register nhi hongee aur select krne mai aana chaiye ki phle status update kro."
  //
  // A candidate who told us they want the Upcoming batch has not agreed to join this one.
  // Enrolling them anyway is not a small slip: it puts a real person on a government roster, and the
  // centre only finds out when that student does not turn up on day one.
  //
  // The candidate is loaded HERE rather than passed in by the caller. Both roster-add doors already
  // load the candidate for their own checks, so accepting it as an argument would have been cheaper -
  // and would have made this refusal depend on every caller remembering to supply it. That is exactly
  // how the pair in ARCHITECTURE.md §3.1 drifted apart (QA-273), and a third door added later would
  // inherit the gap silently. One read, in the one place both doors must pass through.
  //
  // The message names the fix, because a refusal that does not say what to do next is a dead end -
  // the -224 fault this project shipped two days ago was precisely a correct guard whose stated
  // remedy did not exist on screen.
  const cand = await Candidate.findById(candidateId).select("name phone sidh_candidate_id batch_interest").lean<any>(); // QA-1749: REQ-389a separator fields
  if (cand?.batch_interest === "Future") {
    throw new HttpError(409, upcomingInterestRefusal(cand));
  }

  // -349 re-enrolment wait: a certified or failed student joins no batch until the Defaults cooldown has run
  // from the certificate / result date. Here, not in a route, so assign, import, the batch roster and the public
  // registration link all refuse the same person with the same sentence.
  const hold = (await reenrolHoldsByCandidate([candidateId])).get(String(candidateId));
  if (hold && hold.from > istToday()) {
    throw new HttpError(409, reenrolRefusal(cand, hold));
  }

  // ---- 2. context read once, for the checks above and the values below ----
  const batch = await Batch.findById(batchId).select("target_size code actual_start planned_start").lean<any>();
  const rosterCount = await BatchMember.countDocuments({ batch: batchId, left_on: null });
  // QA-892 (-230, Umesh 24/08: "purana batch hai naa aur humko actual data chaiye"): the join date
  // defaults to the day the BATCH really began, not the day someone typed it in.
  //
  // -226 opened the door to record a batch that already ran, and `transitionBatch` restamps the
  // roster to `actual_start` when Start is pressed (:712). But that restamp fires ONCE, at that
  // moment. Anyone added AFTERWARDS — which is the normal order, since the roster is usually built
  // after the batch is created — landed on today's date, and Rule 29 `rosterOnDate` (:385) admits a
  // member only where `joined_on <= D`. So every real day of a July batch read "not on the roster"
  // for them, and the attendance the centre actually holds could not be entered at all. The
  // operator had no way to see the mistake until they sat down to fill attendance weeks later.
  //
  // Both roster-add doors call this function, so the default lives here rather than in either
  // route — ARCHITECTURE.md §3.1 records that those two doors have already drifted apart once
  // (QA-273), and a third copy of this decision is how that happens again.
  //
  // An explicit `joined_on` from the caller still wins: someone who genuinely joined mid-course is
  // a real case, and this only supplies the default when the caller says nothing.
  // ---- 3. resolved values, then the write ----
  // dayKey, not dayStart. F-008 (:145) records that `dayStart` is midnight in the SERVER PROCESS's
  // timezone, so the same calendar day is a different instant on a UTC container and an IST laptop;
  // `dayKey` pins it to UTC midnight. It matters here specifically because `transitionBatch`'s
  // restamp already writes `dayKey(actual_start)` (:738) — writing `dayStart` here would give two
  // encodings of the same day to the same roster, one per door, which is the F-008 shape again.
  // Caught by this unit's own pin failing on an IST machine, not by reading the code.
  const began = batch?.actual_start ? dayKey(batch.actual_start) : null;
  // QA-907 (-231 cycle 2). Cycle 1 tested `began < istToday()` — "this batch started on a past day"
  // — and that is true of almost EVERY running batch, not only one recorded after the fact. Umesh's
  // words were "bss old batches k liye hi". The checker proved the leak rather than arguing it: on a
  // batch taken Planning -> Ready -> Active by the ordinary path with no override, a walk-in enrolled
  // today was written ten days early, and a daily log marking them present on a day BEFORE they
  // arrived went from 400 ("was not on this batch's roster") to 201 Created. A refusal that used to
  // hold stopped holding, on a government-portal-facing attendance row, on a batch nobody asked this
  // unit to change.
  //
  // The marker for "recorded after it ran" already exists and needs no new field: transitionBatch
  // writes a `backdated_start` audit row (:805), and that block's own comment says "the audit trail
  // IS the record ... a `backdated: true` column would be a second source of truth for something
  // already written down". So this asks the record rather than inferring from a date.
  const backdated = began ? await startWasRecordedAfterTheFact(batchId) : false;
  // -235 (Umesh, 24/08): both roster-add screens now let the operator TYPE the join date. The reason
  // is NOT that the default above is broken - an earlier version of this comment said it reads only
  // `backdated_start` and misses `auto_activated`, and that was FALSE (QA-1044): the predicate two
  // hundred lines up asks for BOTH markers, and QA-957/958/965 are Fixed. I wrote that from a stale
  // reading of Open ledger rows without opening the function, and then repeated it in ARCHITECTURE.md.
  // Correcting it here rather than deleting it, because the next person to "notice the gap" will
  // otherwise spend their afternoon on a defect that is not there.
  //
  // The real reason is narrower and still worth it: the default can only ever infer ONE date - the day
  // the batch began - and a student who genuinely joined mid-course has a different one, which nothing
  // could express before. A typed date then needs the guards `actual_start` already has (:824) and
  // this parameter never had: QA-908 measured `joined_on` thirty days in the FUTURE returning 201,
  // leaving a member on no day's roster until that date arrived. Nothing warned anyone.
  //
  // The guards live HERE and not in either route: both doors pass through this function (REQ-358), and
  // §3.1 records what happened the one time a join rule shipped on one door and not the other (QA-273).
  // They sit below rather than in the "preconditions" block above only because they need `began`.
  let earlyJoinNote: string | undefined;
  if (joined_on) {
    const requested = dayKey(joined_on);
    if (isNaN(requested.getTime())) throw new HttpError(400, "The join date is not a valid date.");
    // The upper bound is the BATCH's timeline, not "today", and the difference is a regression I
    // shipped into a wall before catching it. My first version refused anything after today, which
    // reads correctly until you meet a batch that has not started yet: rostering someone onto next
    // week's batch with that batch's own start date is an ordinary, correct thing to do, and it
    // started returning 400. seed-sample.mjs does exactly that (:165 sends joined_on =
    // planned_start; B3 is planned +3 days), every member add failed, its `catch {}` swallowed them,
    // and the seed then died on `PATCH /api/members/undefined` - taking B4/B5, the daily logs, the
    // trainer requests and the cost entries with it. Two sessions read that as a broken seed script.
    //
    // QA-908's complaint was a joined_on THIRTY DAYS PAST a running batch's start, which this still
    // refuses. "Not in the future" was the wrong spelling of it.
    const plannedKey = batch?.planned_start ? dayKey(batch.planned_start) : null;
    const latest = plannedKey && plannedKey > istToday() ? plannedKey : istToday();
    if (requested > latest) {
      throw new HttpError(400, plannedKey && plannedKey > istToday()
        ? `This batch is planned to start on ${plannedKey.toISOString().slice(0, 10)} — a candidate cannot be joined after that date.`
        : "A candidate cannot join in the future — the join date must be today or earlier.");
    }
    // Rule 26 counts a member onto the roster for every day from `joined_on` onward, and Rule 28
    // freezes `roster_count` from exactly that. A join date before the batch began would put someone
    // on the roster for days the batch did not run.
    // A batch that has ALREADY STARTED has a hard floor, and it is Rule 26's: a member dated before
    // `actual_start` would be on the roster for days the batch did not run, and Rule 28 freezes
    // `roster_count` from exactly that count.
    if (began && requested < began) {
      throw new HttpError(400, `This batch began on ${began.toISOString().slice(0, 10)} — a candidate cannot join before that.`);
    }
    // QA-1049 said there is no lower bound at all until `actual_start` is stamped, and that is true:
    // a mistyped year goes in and `joined_on` is not editable afterwards. My first answer was to floor
    // it at `planned_start` — and that answer was WRONG, measured, not argued: it crashed `e2e-govt`
    // outright and took four assertions in `e2e.mjs` with it, because that suite is built on the
    // shape this product exists to support — a batch that really ran earlier, typed into the ERP
    // today, so `planned_start` is today and the roster is twenty days older. That is Umesh's own
    // "humko puraane completed batch bhi tho system mai daalne hai" (REQ-411), and I had just made it
    // a 400.
    //
    // REQ-411 already decides this class: *"just notify them once that this is a past date but dont
    // stop them."* So an early join date on a batch that has not started is a WARNING carried back to
    // the caller, not a refusal. The operator is told; the door stays open.
    if (!began && plannedKey && requested < plannedKey) {
      earlyJoinNote = `Joining date ${requested.toISOString().slice(0, 10)} is before this batch's planned start `
        + `(${plannedKey.toISOString().slice(0, 10)}). That is right for a batch being entered after it ran — `
        + `if it is a typo, correct it now: a joining date cannot be changed afterwards.`;
    }
  }
  const resolvedJoin = joined_on
    ? dayKey(joined_on)
    : backdated && began && began < istToday() ? began : istToday();
  // QA-2794: revive the dropped row for this batch+candidate instead of inserting a second one —
  // both unique indexes on BatchMember (models/index.ts:941/943) still hold either way: this branch
  // is an UPDATE, never an insert, so `{batch, candidate}` cannot collide; the partial `{candidate}`
  // index (left_on: null) cannot collide either, because the `existing` check above (:669-672)
  // already refused anyone with an active membership anywhere.
  const member = droppedHere
    ? await (async () => {
        // Snapshot the drop being reversed BEFORE clearing it, so the audit row can say what it was.
        const prevLeftOn = droppedHere.left_on;
        const prevDropReason = droppedHere.drop_reason;
        droppedHere.left_on = null;
        droppedHere.drop_reason = undefined;
        // dayKey, matching resolvedJoin above and F-008 (:145): both encode "today"/the join date
        // in UTC-midnight terms, so a revived row cannot end up on a different footing than a fresh
        // one would have.
        droppedHere.joined_on = resolvedJoin;
        // OPEN QUESTION this brief asked NOT to answer by assumption: are the four enrollment-step
        // booleans (reg_done/kyc_done/enroll_done/accept_done) kept or reset on revive?
        //
        // ANSWER: KEPT. This is not a guess — it is the one precedent already in this codebase for
        // "un-failing" a member. `updateEnrollment`'s "Clear failure" path (:876 sets Failed without
        // ever touching the four booleans; :883-886 clears Failed by RECOMPUTING enrollment_status
        // from whatever the booleans already hold, never zeroing them) already treats a member's
        // recorded step-work as surviving a Failed detour. A drop-then-revive is the same shape: the
        // registration/KYC/enrollment/batch-accept work that was actually done on the government
        // portal did not become undone because the centre dropped and re-added them in the ERP, and
        // resetting it would make the operator re-walk steps that are already true on the ground —
        // exactly the kind of silent, unrecoverable data loss REQ-117's "can be retried or moved"
        // is written against. Closure/attendance/deriveCompletion/Rule 48 do not read these four
        // booleans directly (checked: deriveCompletion works off CandidateResult rows via
        // assessmentCompleteness/certificationCompleteness; Rule 48 in updateEnrollment reads
        // enrollment_status, not the booleans themselves) — the booleans' only consumer is this same
        // derivation, so keeping them changes nothing else.
        if (droppedHere.enrollment_status === "Failed") {
          const done = [droppedHere.reg_done, droppedHere.kyc_done, droppedHere.enroll_done, droppedHere.accept_done].filter(Boolean).length;
          droppedHere.enrollment_status = done === 0 ? "Not Started" : done === 4 ? "Completed" : "In Progress";
          droppedHere.issue = null;
          droppedHere.issue_note = undefined;
        }
        // #7/#8/#9: a pick made on this join replaces the old seat's; no pick keeps what the seat had.
        if (mobilisation) { droppedHere.mobiliser = mobilisation.mobiliser; droppedHere.no_mobiliser = mobilisation.no_mobiliser; }
        await droppedHere.save();
        await audit({
          entity: "BatchMember", entityId: droppedHere._id, field: "revived_member",
          oldValue: { left_on: prevLeftOn, drop_reason: prevDropReason },
          newValue: { joined_on: resolvedJoin, enrollment_status: droppedHere.enrollment_status },
          actor: null, actorType: "SYSTEM", // addMemberChecked has never threaded an actor through (no other write in this function audits one either)
        });
        return droppedHere;
      })()
    : await BatchMember.create({ batch: batchId, candidate: candidateId, joined_on: resolvedJoin,
        ...(mobilisation ? { mobiliser: mobilisation.mobiliser, no_mobiliser: mobilisation.no_mobiliser } : {}) });
  await Candidate.findByIdAndUpdate(candidateId, { lifecycle_status: "Assigned" }); // Rule 21
  // Both notes ride the ONE `warning` field the two roster routes already surface (members/route.ts
  // returns it, candidates/assign collects it per candidate). Adding a second field would mean two
  // more call sites remembering to render it, which is how the pair in §3.1 drifted apart.
  const notes = [
    batch && rosterCount + 1 > batch.target_size
      ? `Roster is now ${rosterCount + 1} of target ${batch.target_size} — enrolment will be capped at ${batch.target_size}.`
      : undefined,
    earlyJoinNote,
  ].filter(Boolean);
  const warning = notes.length ? notes.join(" ") : undefined;
  return Object.assign(member, { warning });
}

// ---------------------------------------------------------------------------------------------------------
// qa-import-into-batch (-325): THE ROSTER-ADD DOOR, once. ARCHITECTURE.md section 3.1 prescribed this
// extraction after QA-273 (the single-add and bulk-assign routes each carried their own copy of the
// centre test, the job-role test and the two adoptions, and had already drifted apart once). The
// importer is the THIRD caller; adding it as a third inline copy was the forbidden outcome, so all
// three routes now call these. `addMemberChecked` above stays the join authority (Rule 20, QA-2794
// revive, QA-945, joined-on rules, target warning) and is not changed.

/**
 * Pure and sync: the SAME sentences the two routes used before. null = joinable.
 *
 * -342 (Umesh 2026-11-03): "a free student belongs to no centre" - their centre is only where they last
 * studied, and a fresh lead is free like everyone else. So there is no centre test and no job-role test
 * here any more, for anyone: the student ADOPTS the batch's centre and course on joining
 * (assignCandidateToBatch, audited old -> new). "Free" itself - no running batch holds the person - is Rule
 * 20, asked by addMemberChecked, and Rule 38 on the NEW batch's centre is assertBatchJoinable; what is left
 * here is the two things that are about the person, not the place.
 */
export function joinRefusalFor(
  cand: { name?: string | null; phone?: string | null; sidh_candidate_id?: string | null; location?: unknown; program?: unknown; batch_interest?: unknown; archived_at?: unknown },
): string | null {
  const who = (cand.name as string | undefined) ?? "Candidate";
  if (cand.archived_at) return `${who} is archived — restore them before adding them to a batch.`;
  if (cand.batch_interest === "Future") return upcomingInterestRefusal(cand);
  return null;
}

/**
 * Rule 38 on the CANDIDATE when somebody adds them to a batch (-342). A FREE student - no seat holds them
 * now - may be added by anyone who may add to the batch, from whichever centre they last studied at: the
 * scope that matters is the NEW batch's, and assertBatchJoinable already checked it. A student a running
 * batch holds keeps the old test (the caller must be able to see their centre), so a scoped user cannot
 * probe other centres' running students: the refusal is 403, never the Rule 20 sentence that names the
 * holding batch. Unscoped users (Admin, Operations) pass without a query.
 */
export async function assertCandidateJoinScope(user: SessionUser, c: { _id: unknown; location?: unknown }) {
  if (!isScoped(user)) return;
  const held = await BatchMember.exists({ candidate: c._id, ...HOLDS_PERSON });
  if (!held) return;
  assertLocationInScope(user, String(c.location));
}

/** Load and gate a batch for joins: 404, Rule 38 scope, closed, Rule 1. Returns the lean batch. */
export async function assertBatchJoinable(user: SessionUser, batchId: string) {
  const batch = Types.ObjectId.isValid(String(batchId))
    ? await Batch.findById(batchId).select("code status location program target_size").lean<any>()
    : null;
  if (!batch) throw new HttpError(404, "Batch not found");
  assertLocationInScope(user, String(batch.location)); // Rule 38
  // Closed too (2026-11-02): a seat added there would never be released, so it would hold the person for ever.
  if (["Completed", "Closed", "Cancelled"].includes(batch.status)) throw new HttpError(409, "Batch is closed.");
  await assertLocationOperational(batch.location, "Adding a candidate"); // Rule 1
  return batch as { _id: any; code?: string; status: string; location: any; program: any; target_size?: number };
}

/**
 * The whole per-candidate join: joinRefusalFor -> addMemberChecked -> programme + centre
 * adoption (+ audit) -> BatchMember audit. Throws HttpError exactly as the routes did. The eligibility
 * text is returned SEPARATELY so each caller composes exactly what it returned before.
 */
export async function assignCandidateToBatch(a: {
  batch: { _id: any; code?: string; location?: any; program?: any };
  candidate: { _id: any; name?: string; dob?: any; education?: any; last_training_date?: any; location?: any; program?: any; batch_interest?: any; archived_at?: any };
  joinedOn?: Date;
  actorId: string;
  defaults?: { min_age: number; max_age: number; training_cooldown_months: number };
  // #7/#8/#9: already resolved by the door (resolveMobiliserPick), once, before anyone joins.
  mobilisation?: MobilisationPick;
}) {
  const { batch, candidate: c } = a;
  const refusal = joinRefusalFor(c);
  if (refusal) throw new HttpError(409, refusal);
  // QA-892: `undefined`, not `new Date()` - the default belongs to addMemberChecked, which knows whether
  // this batch already began.
  const m = await addMemberChecked(String(batch._id), String(c._id), a.joinedOn, a.mobilisation);
  // Import convention: programme-less candidates inherit the batch's programme on enrolment.
  if (!c.program && batch.program) {
    await Candidate.updateOne({ _id: c._id }, { $set: { program: batch.program } });
  }
  // -342 (was re-enrolment only, 2026-11-02): ANY student joining another course or centre now belongs to it -
  // the candidate list, Rule 38 scoping and the next batch's pool all read these two fields. A free student
  // belongs to no centre (Umesh 2026-11-03), so a fresh lead is no different. The earlier batch keeps its
  // own program/location on the Batch, so nothing about that history changes. Audited by name, old -> new.
  for (const field of ["program", "location"] as const) {
    const was = c[field], now = batch[field];
    if (was && now && String(was) !== String(now)) {
      await Candidate.updateOne({ _id: c._id }, { $set: { [field]: now } });
      await audit({ entity: "Candidate", entityId: c._id, field,
        oldValue: String(was), newValue: `set to this batch's ${field === "program" ? "job role" : "centre"} on joining (${batch.code ?? batch._id})`, actor: a.actorId });
    }
  }
  // -124 (M4-04) / -130 (QA-273): a candidate with no centre ADOPTS this one. Audited by name, because it
  // changes who can see the record from that moment on (Rule 38 scoping keys on exactly this field).
  if (!c.location && batch.location) {
    await Candidate.updateOne({ _id: c._id }, { $set: { location: batch.location } });
    await audit({ entity: "Candidate", entityId: c._id, field: "location",
      oldValue: "(none — walk-in)", newValue: `set to this batch's centre on enrolment (${batch.code ?? batch._id})`, actor: a.actorId });
  }
  await audit({ entity: "BatchMember", entityId: (m as any)._id, newValue: "assigned", actor: a.actorId });
  const defaults = a.defaults ?? await getDefaults();
  const elig = candidateEligibility(c, defaults);
  return {
    member: m,
    rosterWarning: (m as any).warning as string | undefined,
    eligibilityWarning: !elig.eligible ? `${c.name ?? "Candidate"}: ${elig.reasons.join("; ")}` : undefined,
  };
}

// Rules 22–24: enrollment step update
const ENROLLMENT_STEP_ORDER = ["reg_done", "kyc_done", "enroll_done", "accept_done"] as const;
const ENROLLMENT_STEP_LABEL: Record<(typeof ENROLLMENT_STEP_ORDER)[number], string> = {
  reg_done: "Registration", kyc_done: "e-KYC", enroll_done: "Enrollment", accept_done: "Batch Accept",
};

export async function updateEnrollment(memberId: string, patch: {
  reg_done?: boolean; kyc_done?: boolean; enroll_done?: boolean; accept_done?: boolean;
  failed?: boolean; issue?: string | null; issue_note?: string | null;
  source?: "Manual" | "Automation";
  // Rule 55 (QA-1824): set true to acknowledge and auto-fill a step-order gap (see below) in
  // the same request. Never persisted — a one-shot instruction, not roster state.
  confirm_backfill?: boolean;
}) {
  const m = await BatchMember.findById(memberId);
  if (!m) throw new HttpError(404, "Batch member not found");
  if (m.left_on) throw new HttpError(409, "Member has left this batch");

  const now = new Date();
  // Rule 55 (QA-1824, Umesh live: "flow aisa hai ki pehle enroll hota hai, uske baad batch
  // accept... agar direct batch accept karega aur enrolled abhi tick nahi hai, ek confirmation
  // le, aur ok karne pe enrolled bhi ho jaaye aur batch accept bhi"). The four steps have an
  // implied trail order; setting a later one true while an earlier one is (and stays, after this
  // same patch) false is rejected once, naming what's missing, unless the caller already
  // confirmed — then every missing earlier step is backfilled true alongside the one requested.
  // Turning a step OFF is never gated (out of scope per the same conversation).
  {
    let highestOn = -1;
    ENROLLMENT_STEP_ORDER.forEach((step, i) => { if (patch[step] === true) highestOn = i; });
    if (highestOn > 0) {
      const effective = (step: (typeof ENROLLMENT_STEP_ORDER)[number]) =>
        patch[step] !== undefined ? patch[step] : m[step];
      const missing = ENROLLMENT_STEP_ORDER.slice(0, highestOn).filter((step) => !effective(step));
      if (missing.length) {
        if (!patch.confirm_backfill) {
          throw new HttpError(409,
            `Rule 55: ${missing.map((s) => ENROLLMENT_STEP_LABEL[s]).join(", ")} ${missing.length === 1 ? "is" : "are"} not marked done yet for ${ENROLLMENT_STEP_LABEL[ENROLLMENT_STEP_ORDER[highestOn]]}. Resubmit with confirm_backfill to mark ${missing.length === 1 ? "it" : "them"} done too.`);
        }
        for (const step of missing) (patch as Record<string, boolean>)[step] = true;
      }
    }
  }

  for (const step of ENROLLMENT_STEP_ORDER) {
    if (patch[step] !== undefined && patch[step] !== m[step]) {
      m[step] = patch[step]!;
      (m as any)[step + "_at"] = patch[step] ? now : null;
    }
  }
  if (patch.source) m.source = patch.source;

  if (patch.failed === true) {
    if (!patch.issue && !m.issue) throw new HttpError(400, "Rule 23: Failed requires an issue reason.");
    m.enrollment_status = "Failed";
    if (patch.issue) m.issue = patch.issue as any;
    if (patch.issue_note !== undefined) m.issue_note = patch.issue_note ?? undefined;
    // Rule 22: candidate lifecycle_status unchanged
  } else {
    if (patch.failed === false) { m.issue = null; m.issue_note = undefined; }
    // Rule 24: derive from booleans (unless still explicitly Failed and not cleared)
    if (m.enrollment_status !== "Failed" || patch.failed === false) {
      const done = [m.reg_done, m.kyc_done, m.enroll_done, m.accept_done].filter(Boolean).length;
      m.enrollment_status = done === 0 ? "Not Started" : done === 4 ? "Completed" : "In Progress";
    }
    if (patch.issue !== undefined) m.issue = patch.issue as any;
    if (patch.issue_note !== undefined) m.issue_note = patch.issue_note ?? undefined;
  }

  // Rule 48 (RPL M12): enrolled candidates can never exceed batch capacity.
  if (m.enrollment_status === "Completed" && m.isModified("enrollment_status")) {
    const batch = await Batch.findById(m.batch).select("target_size").lean<any>();
    const enrolled = await BatchMember.countDocuments({
      batch: m.batch, left_on: null, enrollment_status: "Completed", _id: { $ne: m._id },
    });
    if (batch && enrolled + 1 > batch.target_size) {
      throw new HttpError(409, `Rule 48: batch capacity is ${batch.target_size} and ${enrolled} are already enrolled. Raise the target size or drop a member first.`);
    }
    // 2026-08-11: eligibility hard-gates enrollment completion (assignment only warns).
    // Only definitive failures block — unknown DOB/education never do.
    const cand = await Candidate.findById(m.candidate).select("name phone sidh_candidate_id dob education last_training_date fee_paid_on").lean<any>(); // QA-1749: REQ-389a separator fields
    if (cand) {
      const defaults = await getDefaults();
      const elig = candidateEligibility(cand, defaults);
      if (!elig.eligible) {
        throw new HttpError(409, `Candidate ${personLabel(cand)} is not eligible: ${elig.reasons.join("; ")}`);
      }
      // R-J (QA-049, CEO: "enrolled = fees paid"): gates only when the Defaults toggle is
      // ON — government-funded schemes charge the candidate nothing, so OFF is the default.
      if (defaults.fee_required_for_enrollment && !cand.fee_paid_on) {
        throw new HttpError(409, `Rule 54: ${personLabel(cand)} has no fee payment on record, and this environment requires the fee before enrollment completes. Record the payment on the candidate first.`);
      }
    }
  }
  await m.save();

  if (m.enrollment_status === "Completed") {
    await Candidate.findByIdAndUpdate(m.candidate, { lifecycle_status: "Enrolled" }); // Rule 21
  // CEO 14/08: capture WHEN the candidate enrolled — first completion only, never overwritten.
  await Candidate.updateOne({ _id: m.candidate, enrolled_at: null }, { enrolled_at: new Date() });
  }
  return m;
}

// Rule 25: drop a member
export async function dropMemberChecked(memberId: string, left_on: Date, drop_reason: string) {
  if (!left_on || !drop_reason) throw new HttpError(400, "Rule 25: left_on and drop_reason are required.");
  const m = await BatchMember.findById(memberId);
  if (!m) throw new HttpError(404, "Batch member not found");
  const lo = dayStart(left_on);
  if (lo < dayStart(m.joined_on)) throw new HttpError(400, "Rule 25: left_on cannot precede joined_on.");
  // QA-081: the future check compares CALENDAR dates on the IST footing (dayKey space);
  // storage below stays in the historical dayStart encoding untouched.
  if (dayKey(left_on).getTime() > istToday().getTime()) throw new HttpError(400, "Rule 25: left_on cannot be a future date.");
  // Re-enrolment (2026-11-02): dropping a finished batch's seat would stamp the person "Dropped" while they
  // sit in their next batch, which then shows a dropout on its roster.
  if (m.released_on) {
    const now = await BatchMember.findOne({ candidate: m.candidate, ...HOLDS_PERSON }).populate("batch", "code").lean<any>();
    if (now) throw new HttpError(409, `This batch has finished and the student is now in batch ${now.batch?.code ?? "another batch"}. Drop them there instead.`);
  }
  m.left_on = lo;
  m.drop_reason = drop_reason;
  await m.save();
  // 2026-08-12 audit F-007 (S1): Rule 26 excludes a member from the roster on their own leave
  // date, so a log for that day kept listing someone who was no longer on it. Every later edit
  // to that log — including entering the government attendance figure, the number the whole
  // system exists to report — was then refused with "present member not in roster on that
  // date", naming neither the member nor the day. Tidy the roster history as we go instead.
  const staleLogs = await DailyLog.find({ batch: m.batch, log_date: { $gte: lo }, present_member_ids: m._id });
  for (const log of staleLogs) {
    log.present_member_ids = log.present_member_ids.filter((id: any) => String(id) !== String(m._id));
    // Rule 51 invariant: biometric ⊆ present — the tidy-up must strip both, or every later
    // edit of that day would be refused for a member who is no longer even on the roster.
    log.biometric_member_ids = (log.biometric_member_ids ?? []).filter((id: any) => String(id) !== String(m._id));
    log.internal_present = log.present_member_ids.length; // Rule 29; roster_count stays frozen (Rule 28)
    await log.save();
  }
  // Rule 21 + QA-021 (-68): the drop is a recorded FACT on the candidate too — reason, date
  // and the journey stage it happened at (derived server-side, same function the page uses).
  {
    const cand = await Candidate.findById(m.candidate).select("lifecycle_status enrolled_at sidh_status").lean<any>();
    const batchDoc = await Batch.findById(m.batch).select("status").lean<any>();
    const stage = cand ? currentStageOf({
      lifecycle_status: cand.lifecycle_status, enrolled_at: cand.enrolled_at, sidh_status: cand.sidh_status,
      latest_result: null, active_batch_status: batchDoc?.status ?? null,
    }) : undefined;
    await Candidate.findByIdAndUpdate(m.candidate, {
      lifecycle_status: "Dropped",
      dropped_reason: drop_reason, dropped_at: lo, ...(stage ? { dropped_from_stage: stage } : {}),
    });
  }
  // Rule 42: an existing result is NOT deleted when someone drops — they still appeared.
  // Recompute so the aggregates reflect the new roster.
  await recomputeClosureAggregates(String(m.batch));
  return m;
}

// ---------- Batch lifecycle (Rules 14–19) ----------
// QA-148 (checker) / Manish point 4: what each FAILED readiness check means in words. Keys mirror batchReadiness().checks.
export const READINESS_FAILURE_TEXT: Record<string, string> = {
  location_approved: "centre not approved / not operational",
  room_assigned: "room not assigned",
  trainer_ready: "trainer not ready",
  tot_lead_ok: "TOT not done 3 days before start", // plan_flags only since -81 (QA-150/152)
  roster_80pct: "roster below threshold",
};

export async function batchReadiness(batchId: string) {
  const batch = await Batch.findById(batchId).populate("program").populate("room").populate("trainer").populate("location", "name code approval_status operational_status").lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  const location = batch.location?.approval_status !== undefined ? batch.location : await Location.findById(batch.location).lean<any>();
  const roster = await activeRoster(batchId);
  const defaults = await getDefaults();

  const trainer = batch.trainer ? await Trainer.findById(batch.trainer._id ?? batch.trainer).lean<any>() : null;
  const trainerAvailable = !!trainer && (!trainer.available_from || dayStart(trainer.available_from) <= dayStart(batch.planned_start)); // Rule 11
  const roomOk = !!batch.room && (!batch.program?.requires_lab || batch.room?.type === "Lab"); // Rule 14

  const enrolled = roster.filter((m) => m.enrollment_status === "Completed").length;
  const enrollmentThreshold = Math.ceil((defaults.enrollment_threshold_pct / 100) * roster.length);

  // F-A3 (Manish, 2026-08-14) asked for "TOT done at least three days before batch start" as
  // a HARD gate on Mark Ready. QA-150/QA-152 (Umesh, 15/08, on his own Gurugram batch): the
  // gate is a PLANNING verdict — it counts back from a FUTURE start — and on a batch entered
  // after it began (planned_start 30-07, trainer bypass-certified 15-08, milestones ticked
  // 15-08) it fails a deadline that can never be met, while the checklist hid it and read
  // "5/5". His word: such warnings live ONLY inside the batch's plan, never on every batch
  // as a gate. So: still computed, returned as plan_flags for the plan section, NOT a check.
  const totLeadDays = defaults.lead_tot_done_days ?? 3;
  const totDue = dayStart(addDays(batch.planned_start, -totLeadDays));
  const totLeadOk = !trainer?.tot_done_on || dayStart(trainer.tot_done_on) <= totDue;

  // Rule 16: the FOUR operational checks that gate Planning → Ready. Exactly these are
  // rendered on the Overview checklist (QA-150: the UI must show what gates, nothing else).
  const checks = {
    location_approved: location?.approval_status === "Approved"
      && !HALTED_LOCATION_STATUSES.includes(location?.operational_status), // Rule 1
    room_assigned: roomOk,
    trainer_ready: trainerAvailable,
    roster_80pct: roster.length >= Math.ceil((defaults.roster_threshold_pct / 100) * batch.target_size),
  };
  return {
    checks,
    ready: Object.values(checks).every(Boolean),
    // QA-152: plan-only verdicts — meaningful when the batch HAS a plan (plan_enabled).
    plan_flags: {
      tot_lead_ok: totLeadOk,
      tot_done_on: trainer?.tot_done_on ?? null,
      tot_due: trainer?.tot_done_on ? totDue : null,
      tot_lead_days: totLeadDays,
    },
    roster_count: roster.length,
    enrolled_count: enrolled,
    enrollment_threshold: enrollmentThreshold,
    enrollment_ok: roster.length > 0 && enrolled >= enrollmentThreshold, // plan1.md resolution #1
    location_halted: HALTED_LOCATION_STATUSES.includes(location?.operational_status),
    batch,
  };
}

// -88 (Umesh 15/08 23:20, on DST-02 with 36 portal rows imported and "Mark Ready" still on
// screen): "jis batch me attendance upload ho gayi hai usme Start batch jaise buttons aa rahe
// hain — ye to apne aap hona chahiye." Attendance IS proof the batch runs; asking a person to
// click Mark Ready / Start afterwards is backwards. When attendance evidence exists (a matched
// portal import or a daily log) for a batch still in Planning/Ready, the batch becomes Active
// on its own: actual_start = the planned start (or today if the plan is in the future — the
// evidence wins), the roster counted from that day (same restamp as a dated Start), the
// readiness gates skipped ON RECORD (audit row says "auto-activated from attendance"). It
// never moves past Active by itself — Closing/Completed still need assessment/certification.
export async function activateFromEvidence(batchId: string, opts: { actor?: string | null; source: string }): Promise<{ activated: boolean; reason?: string }> {
  const batch = await Batch.findById(batchId);
  if (!batch) return { activated: false, reason: "batch not found" };
  if (!["Planning", "Ready"].includes(batch.status)) return { activated: false, reason: `already ${batch.status}` };
  const [logs, portal] = await Promise.all([
    DailyLog.countDocuments({ batch: batchId }),
    GovtAttendanceRow.countDocuments({ batch: batchId, match_status: "Matched" }),
  ]);
  if (!logs && !portal) return { activated: false, reason: "no attendance evidence" };
  const today = istToday();
  const planned = dayKey(batch.planned_start);
  // QA-160 refinement (checker): when our own day-wise logs exist, the earliest logged day is
  // the truest start we have; the planned start otherwise; never a future day.
  const firstLog = logs ? await DailyLog.findOne({ batch: batchId }).sort({ log_date: 1 }).select("log_date").lean<any>() : null;
  const candidates = [planned, ...(firstLog?.log_date ? [dayKey(firstLog.log_date)] : [])].filter((d) => d.getTime() <= today.getTime());
  const start = candidates.length ? new Date(Math.min(...candidates.map((d) => d.getTime()))) : today;
  const from = batch.status;
  batch.actual_start = start;
  batch.status = "Active" as any;
  await batch.save();
  const restamped = await BatchMember.updateMany({ batch: batchId, joined_on: { $gt: start } }, { $set: { joined_on: start } });
  await audit({
    entity: "Batch", entityId: batch._id, field: "status", oldValue: from, newValue: "Active",
    actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
  });
  await audit({
    entity: "Batch", entityId: batch._id, field: "auto_activated",
    newValue: `auto-activated from attendance evidence (${opts.source}: ${portal ? `${portal} portal rows` : ""}${portal && logs ? ", " : ""}${logs ? `${logs} daily logs` : ""}); actual_start ${start.toISOString().slice(0, 10)}${restamped.modifiedCount ? `; roster counted from that day (${restamped.modifiedCount} members)` : ""}; readiness gates skipped — the evidence is the proof`,
    actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
  });
  if (batch.trainer) await deriveTrainerStatus(String(batch.trainer)); // Rule 12
  return { activated: true };
}

// Re-enrolment (2026-11-02): reopening a Completed batch or restoring a Cancelled one puts its released
// roster back on it - and a student who joined another batch meanwhile cannot be in two at once (the
// HOLDS_PERSON unique index would throw a raw duplicate-key error halfway through). So the move is
// refused up front, naming each person, and nothing is changed.
async function assertReleasedRosterFree(batchId: string, verb: "reopened" | "restored") {
  const released = await BatchMember.find({ batch: batchId, left_on: null, released_on: { $ne: null } }).select("candidate").lean<any[]>();
  if (!released.length) return;
  const elsewhere = await BatchMember.find({ candidate: { $in: released.map((m) => m.candidate) }, ...HOLDS_PERSON })
    .populate("candidate", "name phone sidh_candidate_id").populate("batch", "code").lean<any[]>();
  if (!elsewhere.length) return;
  const who = elsewhere.map((m) => `${personLabel(m.candidate) || "a candidate"} (now in ${m.batch?.code ?? "another batch"})`).join(", ");
  throw new HttpError(409, `This batch cannot be ${verb} while some of its students are in another batch: ${who}. Remove them from that batch first, or leave this one as it is.`);
}

export async function transitionBatch(batchId: string, target: string, opts: {
  isAdmin?: boolean; reason?: string; actual_start?: string | Date | null; actor?: string;
  // QA-1973 (Umesh, 07/09, on AVP-GURU-RPLAVP-DST-03): a Gurugram batch had to start on its own
  // planned start date with readiness 4/4 green and was stopped by one number - 37 enrolled against
  // ceil(80% x 53) = 43. The only lever that existed was the GLOBAL Defaults percentage, so the
  // choice on the day was "start this batch" or "keep the check for every other centre", never
  // both. Shown that, Umesh chose the narrow instrument: start below the threshold, but say why,
  // and have the record carry it. Same shape as force-delete and as backdate_override above -
  // the escape hatch is allowed to exist precisely because it cannot be used silently.
  enrollment_override?: boolean;
  // -226 (Umesh, 24/08, on MUZ-CHAR-RPLHSL-SPIT-01): "allow admin to start a batch in past date and
  // all, just notify them once that this is a past date but dont stop them. humko puraane completed
  // batch bhi tho system mai daalne hai." A batch being recorded AFTER it ran cannot pass gates that
  // describe preparation for a batch that has not started - the roster was never 80% of target on
  // the day someone types it in months later. So the gates become advisory, ON RECORD, and only for
  // a batch whose planned start is strictly in the past.
  backdate_override?: boolean;
  // The other end of the same problem, and the reason -81 fixed only half of it: Closing->Completed
  // stamped actual_end = new Date() with no way to say otherwise, so a batch that finished in July
  // and is entered today records "ended today" permanently - and Rule 32 then admits attendance for
  // days after an end that never happened.
  actual_end?: string | Date | null;
} = {}) {
  const batch = await Batch.findById(batchId);
  if (!batch) throw new HttpError(404, "Batch not found");
  const from = batch.status;
  // -112 (QA-219): completion can now DERIVE from the rows (deriveCompletion), so a hand press of
  // "Mark Completed" may arrive after the batch already got there. Same status = already done,
  // not a refusal.
  // QA-2492: no status row on this path, deliberately - nothing moved, so there is nothing to
  // record as a move. It IS a behaviour delta and it is disclosed rather than hidden: the caller's
  // row this change removes fired unconditionally, so a repeat press through /transition on an
  // already-Completed batch used to leave "status: Completed -> Completed" on the Activity tab. That
  // row recorded a PRESS, not a change, and a trail that says a batch changed status when it did not
  // is the reading that cost this project a root-cause in the first place.
  if (from === target && ["Closing", "Completed"].includes(target)) return batch;

  const fail = (msg: string) => { throw new HttpError(409, msg); };

  switch (`${from}->${target}`) {
    case "Planning->Ready": {
      const r = await batchReadiness(batchId);
      if (!r.ready) fail("Rule 16: readiness checks failing: " + Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k).join(", "));
      break;
    }
    case "Ready->Planning":
      break; // allow going back to fix things
    // -226: ONE Start body, two ways in. Planning->Active exists ONLY for a batch that already began;
    // it is a fall-through label rather than a second arm on purpose, so the actual_start handling,
    // the future guard and the roster restamp below cannot drift into two versions.
    case "Planning->Active":
    case "Ready->Active": {
      // QA-101 (-69): the SERVER's day said "before planned_start" at 1am IST — IST calendar
      // dates decide, in dayKey space (QA-081 pattern).
      const plannedKey = dayKey(batch.planned_start);
      if (istToday() < plannedKey) fail("Rule 17: cannot start before planned_start.");
      const began = istToday() > plannedKey;           // strictly a past IST calendar day
      const backdating = opts.backdate_override === true;
      // The line that keeps this an override and not a readiness bypass wearing a costume. Without
      // it, anyone could pass the flag on a batch planned for today and skip every gate.
      if (backdating && !began) fail("This batch's planned start has not passed, so there is nothing to record after the fact — start it the ordinary way.");
      if (from === "Planning" && !backdating) fail("Mark this batch Ready before starting it. If it already began, record it with the real date it started instead.");
      // Computed either way. When backdating, the result is not a gate — it is what the audit row
      // has to say out loud, so the record carries what was not met at the time.
      const r = await batchReadiness(batchId);
      if (!backdating) {
        await assertLocationOperational(batch.location, "Starting a batch"); // Rule 1
        if (!r.enrollment_ok) {
          const overrideReason = String(opts.reason ?? "").trim();
          // BLOCK from a senior review, and it was right: this unit's stated safety claim — "the
          // hatch is only offered when the enrolment threshold is the ONLY thing failing" — was
          // enforced in the React component and NOWHERE ELSE. A batches.manage caller could POST
          // the override directly at a batch that reached Ready and then had its trainer
          // unassigned or its room released, and the server would start it. Only ENROLMENT is
          // waivable; every other readiness check still has to hold, and it is asserted here where
          // the decision is actually made rather than where the button is drawn.
          const stillFailing = Object.entries(r.checks)
            .filter(([, v]) => !v)
            .map(([k]) => READINESS_FAILURE_TEXT[k] ?? k.replace(/_/g, " "));
          if (opts.enrollment_override === true && stillFailing.length) {
            fail(`This batch is not ready for other reasons, and starting below the enrolment threshold does not waive them: ${stillFailing.join(", ")}. Fix those first.`);
          }
          if (opts.enrollment_override !== true) {
            fail(`Enrollment threshold not met: ${r.enrolled_count}/${r.enrollment_threshold} required (${(await getDefaults()).enrollment_threshold_pct}% of roster).`);
          }
          // The reason is the whole price of the hatch. Without it this is just the gate deleted,
          // and the next person to ask "why did this batch start 6 short?" has nowhere to look.
          if (overrideReason.length < 10) {
            fail("Starting below the enrolment threshold needs a reason - it is written to this batch's record and is what anyone auditing the shortfall will read.");
          }
          await audit({
            entity: "Batch", entityId: batch._id, field: "enrollment_override",
            newValue: ((r.roster_count ?? 0) === 0
              ? `started with NO ROSTER AT ALL - nobody is on this batch, so there was no enrolment figure to be below`
              : `started below the enrolment threshold: ${r.enrolled_count} enrolled of ${r.enrollment_threshold} needed (${(await getDefaults()).enrollment_threshold_pct}% of a ${r.roster_count}-member roster)`)
              + `; reason: ${overrideReason}`,
            actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
          });
        }
      } else if (!opts.actual_start) {
        // Recording it without the real date is the exact damage -81 was written to stop: actual_start
        // becomes today, is not editable afterwards, and Rule 32 then refuses every real day.
        fail("A batch recorded after it began must carry the real date it started.");
      }
      // -81 (Umesh, 15/08 — Gurugram DST-02 began 30-07, entered on 15-08): Start may carry
      // the REAL start date. Before this, actual_start was always "now" and unwritable
      // afterwards, so an after-the-fact batch got a wrong date forever and Rule 32 refused
      // every real day. Rules: not in the future; default today (unchanged behaviour).
      if (opts.actual_start) {
        const requested = dayKey(opts.actual_start);
        if (isNaN(requested.getTime())) throw new HttpError(400, "actual_start is not a valid date.");
        if (requested > istToday()) throw new HttpError(400, "A batch cannot start in the future — actual start must be today or earlier.");
        batch.actual_start = requested;
        // The roster is counted from the day the batch really began: members added while
        // catching up carry joined_on = the day of entry, which Rule 29 (rosterOnDate) would
        // read as "not on the roster" for every real day. Restamp only those later than the
        // start; audited once with the count.
        const restamped = await BatchMember.updateMany({ batch: batchId, joined_on: { $gt: requested } }, { $set: { joined_on: requested } });
        if (restamped.modifiedCount) {
          await audit({ entity: "Batch", entityId: batch._id, field: "roster_backdated", newValue: `roster counted from ${requested.toISOString().slice(0, 10)} (${restamped.modifiedCount} members)`, actor: opts.actor });
        }
      } else {
        batch.actual_start = new Date();
      }
      if (backdating) {
        // Same shape as activateFromEvidence's row: the gates are skipped ON RECORD, named, never
        // silently. No new Batch field - the audit trail IS the record, and a `backdated: true`
        // column would be a second source of truth for something already written down.
        const skipped = Object.entries(r.checks).filter(([, v]) => !v)
          .map(([k]) => READINESS_FAILURE_TEXT[k] ?? k.replace(/_/g, " "));
        if (!r.enrollment_ok) skipped.push(`enrolled ${r.enrolled_count} of ${r.enrollment_threshold} needed`);
        if (r.location_halted) skipped.push("the centre is not operational today");
        await audit({
          entity: "Batch", entityId: batch._id, field: "backdated_start",
          newValue: `recorded after it began (was ${from}); actual start ${dayKey(opts.actual_start!).toISOString().slice(0, 10)}, planned start ${plannedKey.toISOString().slice(0, 10)}`
            + `; ${skipped.length ? `not met at the time and recorded anyway: ${skipped.join(", ")}` : "every readiness check was met"}`
            + `${String(opts.reason ?? "").trim() ? `; reason: ${String(opts.reason).trim()}` : ""}`,
          actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
        });
      }
      break;
    }
    // Karunn, 2026-09-10: delivery can be over while the assessor is not assigned yet. This
    // deliberate state ends daily-log/resource obligations without pretending the exam happened.
    // It carries no result gate: the next edge does, and the operator is explicitly recording that
    // assessment is the outstanding step.
    case "Active->Assessment Awaited": {
      const deliveryEnd = batch.actual_end ?? batch.planned_end;
      if (!deliveryEnd) {
        fail("Record the batch's planned end date before marking delivery finished and waiting for assessment.");
      }
      const deliveryEndDay = dayKey(deliveryEnd);
      if (deliveryEndDay > istToday()) {
        fail(`Training delivery is planned through ${deliveryEndDay.toISOString().slice(0, 10)}. Assessment Awaited is available once delivery has ended.`);
      }
      break;
    }
    case "Active->Closing":
    case "Assessment Awaited->Closing": {
      // QA-2250 (Umesh + Manish, live on -298, batch BHA-ITI-RPLHSL-SPIT-02). This used to be
      // `assessment_status !== "Completed"` alone, and that single line made the product contradict
      // its own vocabulary: the button says "Assessment done -> Result Awaited", `Closing` is
      // LABELLED "Result Awaited" (components/ui.tsx), and assessment_status only reaches Completed
      // when EVERY roster member has a final result (assessmentCompleteness walks the roster). So
      // the one state that exists for "the exam happened, the results have not come back" could
      // only be entered once the results had come back. Both doors were shut by the same condition -
      // this one, and Rule 43 on the hand tick - which is why the centre had no way round it.
      //
      // Umesh settled the model himself before any options were put to him: "batch ka status
      // complete toh result aane ke baad hoga na, abhi toh result awaiting hai hi... pehle result
      // aayega phir uske baad hoga complete." The condition that belongs on the SECOND step had
      // been placed on the first.
      //
      // So Rule 18 now means what every label already said: THE EXAM HAS BEEN SAT. He was offered
      // an inferred signal (the assessment date has passed) and chose an explicit audited press, so
      // a batch cannot drift into this state because somebody typed a date once.
      //
      // The assessment_status arm is KEPT, not replaced: a batch whose results are already all in
      // has plainly had its exam, and every such batch keeps working exactly as it did today. This
      // is additive - it opens a door that was shut, it closes none.
      //
      // RULE 43 IS DELIBERATELY UNTOUCHED. "Every roster member has a final result" is a real
      // requirement in the wrong place, and it keeps gating Closing -> Completed, where being
      // finished genuinely does mean the results are recorded.
      const closure = await Closure.findOne({ batch: batchId }).lean<any>();
      if (!closure?.exam_held && closure?.assessment_status !== "Completed") {
        // QA-2736: the word comes from the one label map (lib/candidate-journey), not a literal.
        fail(`Rule 18: record that the assessment was HELD before moving to ${BATCH_STATUS_LABEL.Closing}. `
          + "Use the 'Assessment done' button on the batch - it is a deliberate, audited press, and "
          + `it does NOT need the results: ${BATCH_STATUS_LABEL.Closing} is where a batch waits for them.`);
      }
      break;
    }
    // -113 (Umesh, 18/08): the Admin gets a working "Mark Completed" button, so the Admin also gets
    // the way BACK. DEC-6 froze a Completed batch with no override at all, which was right while
    // completion was a deliberate end-of-life act — but a button that settles outstanding rows and
    // completes in one press needs an undo, or one mis-click is permanent. Admin only, reason
    // required, fully audited; the money side (invoice, dues) is untouched by the reopen, and a
    // CLOSED batch stays final because that is a settlement, not a training record.
    case "Completed->Closing": {
      if (!opts.isAdmin) fail("Only an Admin can reopen a completed batch.");
      if (!opts.reason) fail("Reopening a completed batch needs a reason — it is audited.");
      await assertReleasedRosterFree(batchId, "reopened");
      // Completing stamped an end date on the batch; reopening takes it off again, or Rule 32 goes on
      // refusing attendance for every day after an end that no longer applies.
      batch.set("actual_end", undefined);
      break;
    }
    // QA-2736 (Manish item 4; Umesh 2026-09-16, gate option 1): the way back one rung DOWN from
    // Result Awaited, shaped like -113's Completed->Closing one rung up. Reproduced on an isolated
    // pre-fix copy (qa/evidence/repro-qa-2736-2026-09-17): a batch that reached Closing on a DERIVED
    // assessment sign-off has a result deleted, deriveCompletion walks the sign-off back to Pending
    // (correctly - it follows the rows both ways), and the batch is left at Closing with no door out:
    // Closing->Active and Closing->Assessment Awaited both fell to `default:` and 409'd. The asymmetry
    // - a reopen at the top of the ladder and none one rung below - is what stranded him.
    // Admin only, reason required (trimmed: the QA-1048 standard - "   " is not a reason), audited
    // twice: the central status row below and this explicit one quoting why. It touches NO closure
    // field: human sign-offs are untouched by definition, derived ones already follow the rows, and
    // exam_held stays true if it was pressed, because the exam having been held is still a fact.
    case "Closing->Active": {
      // QA-2764 (cycle 2): the closure is read FIRST so the refusal names the batch's own word -
      // a stranded batch reads "Assessment sign-off pending", and a sentence saying "from Result
      // Awaited" about it was the inconsistency this unit exists to remove.
      const cl = await Closure.findOne({ batch: batchId }).select("assessment_status exam_held").lean<any>();
      if (!opts.isAdmin) fail(`Only an Admin can reopen a batch from ${batchStatusLabel("Closing", cl)} to Active.`);
      if (!String(opts.reason ?? "").trim()) fail("Reopening a batch to Active needs a reason — it is audited.");
      // QA-2765 (cycle 2, checker): the route forwards actual_start for ANY target Active, so a reopen
      // carrying one answered 200 and silently dropped it - the caller believed a date moved. Refused
      // by name, the Cancelled->Active restore arm's shape, before anything is written.
      if (opts.actual_start || opts.backdate_override === true || opts.enrollment_override === true) {
        fail("Reopening a batch puts its status back to Active and changes no dates and no enrolment check. Reopen it first, then correct anything else.");
      }
      // QA-3023 (checker finding on the QA-3001 unit; Umesh decided 2026-11-01): Result Awaited books no
      // trainer or room (QA-3001), so while the batch sat there another batch could take them for the same
      // dates. Going back to Active makes it book them again, so the reopen runs the SAME two checks every
      // other path that puts a trainer or room on a live batch runs (POST/PATCH /api/batches) - nothing
      // is written (no audit row, no status change) if either refuses. The range is the one the batch
      // will book as Active (actual_start..planned_end); the batch itself is excluded from its own clash.
      {
        const [bookStart, bookEnd] = batchRange({ planned_start: batch.planned_start, planned_end: batch.planned_end, actual_start: batch.actual_start, status: "Active" });
        const reopenRefusal = (e: unknown, what: "trainer" | "room") => {
          if (!(e instanceof HttpError) || e.status !== 409) return e;
          return new HttpError(409,
            `Cannot reopen ${batch.code} to Active: ${e.message.replace(assignLaterHint(what), "")} Its ${what} was free while it waited for results and has since been booked for these dates - move the other booking or wait until it ends, then reopen this batch.`);
        };
        if (batch.trainer) {
          try { await assertTrainerAvailableForBatch(String(batch.trainer), String(batch._id), bookStart, bookEnd, { slot_start: batch.slot_start, slot_end: batch.slot_end }); }
          catch (e) { throw reopenRefusal(e, "trainer"); }
        }
        if (batch.room) {
          try { await assertRoomFreeForBatch(String(batch.room), String(batch._id), bookStart, bookEnd, batch.session); }
          catch (e) { throw reopenRefusal(e, "room"); }
        }
      }
      await audit({
        entity: "Batch", entityId: batch._id, field: "reopened_from_closing",
        newValue: `reopened to Active from ${batchStatusLabel("Closing", cl)} (assessment sign-off: ${cl?.assessment_status ?? "none recorded"}); reason: ${String(opts.reason).trim()}`,
        actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
      });
      break;
    }
    case "Closing->Completed": {
      const closure = await Closure.findOne({ batch: batchId }).lean<any>();
      if (closure?.certification_status !== "Completed") fail("Rule 18: certification must be Completed before batch completes.");
      // -226: the other end of -81. This line was always `new Date()` with no door, so a batch that
      // finished in July and is entered today recorded "ended today" - permanently, because
      // actual_end is not editable afterwards either. Rule 32 then ADMITS attendance for every day
      // between the real end and today, which is the same class of wrong as the start-date bug, just
      // pointing the other way. Same override, same two guards, and the second one is the one that
      // matters: an end before the start would make every logged day illegal at once.
      if (opts.backdate_override === true && opts.actual_end) {
        const ended = dayKey(opts.actual_end);
        if (isNaN(ended.getTime())) throw new HttpError(400, "actual_end is not a valid date.");
        if (ended > istToday()) throw new HttpError(400, "A batch cannot end in the future — actual end must be today or earlier.");
        if (batch.actual_start && ended < dayKey(batch.actual_start)) {
          throw new HttpError(400, `A batch cannot end before it started — it started on ${dayKey(batch.actual_start).toISOString().slice(0, 10)}.`);
        }
        batch.actual_end = ended;
        await audit({
          entity: "Batch", entityId: batch._id, field: "backdated_end",
          newValue: `recorded after it finished; actual end ${ended.toISOString().slice(0, 10)} instead of today`,
          actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
        });
      } else {
        batch.actual_end = new Date();
      }
      const roster = await activeRoster(batchId);
      const rosterCandidateIds = roster.map((m) => String(m.candidate));
      const results = await CandidateResult.find({ batch: batchId }).select("candidate result").lean<any[]>();
      if (results.length) {
        // Rule 47: only a Pass finishes as Completed; Fail/Absent are Failed (CEO 14/08 word).
        const passed = results.filter((r) => r.result === "Pass").map((r) => String(r.candidate));
        const notCertified = results.filter((r) => ["Fail", "Absent"].includes(r.result)).map((r) => String(r.candidate));
        await Candidate.updateMany(
          { _id: { $in: passed.filter((id) => rosterCandidateIds.includes(id)) } },
          { lifecycle_status: "Completed" },
        );
        await Candidate.updateMany(
          { _id: { $in: notCertified.filter((id) => rosterCandidateIds.includes(id)) } },
          { lifecycle_status: "Failed" },
        );
      } else {
        // Legacy batches keep the original blanket behaviour (Rule 21).
        await Candidate.updateMany({ _id: { $in: roster.map((m) => m.candidate) } }, { lifecycle_status: "Completed" });
      }
      break;
    }
    case "Completed->Closed": {
      // CEO 13/08 (Rule 52): "Complete hone ke baad certify → invoice → payment → ALL DUES
      // SETTLE — main khali payment lene mein interested nahi hoon; sabka settle karke NO
      // DUES, tab batch CLOSED." Completed is the training outcome; Closed is the money
      // outcome, and it cannot be claimed before the money story is actually over.
      const closure = await Closure.findOne({ batch: batchId }).lean<any>();
      if (closure?.certification_status !== "Completed") fail("Rule 52: certification must be Completed before closing.");
      const invoice = await Invoice.findOne({ batch: batchId }).lean<any>();
      if (invoice?.status !== "Paid") fail(`Rule 52: the invoice must be PAID before a batch closes (currently ${invoice?.status ?? "not raised"}).`);
      if (!closure?.dues_settled) fail("Rule 52: mark ALL dues settled (trainer, centre, vendor — no dues pending) before closing the batch.");
      break;
    }
    case "Planning->Cancelled":
    case "Ready->Cancelled":
    case "Active->Cancelled": {
      const logCount = await DailyLog.countDocuments({ batch: batchId });
      if (logCount > 0 && !opts.isAdmin) fail("Rule 19: batch has daily logs; only Admin may force-close with a reason.");
      if (logCount > 0 && !opts.reason) fail("Rule 19: force-close requires a reason.");
      if (!opts.reason) fail("Cancellation requires a reason.");
      batch.cancel_reason = opts.reason;
      break;
    }
    // -235 (Umesh, 24/08, on MUZ-CHAR-RPLHSL-SPIT-01 again): "Money Sir ne galti se cancel mark kar
    // diya hai, isko phir se active kar dein." Cancel was a ONE-WAY door - there was no `Cancelled->`
    // arm at all, so every attempt fell to `default:` and 409'd, and `statusActions` renders not a
    // single control on a cancelled batch, so the screen could not even say what had happened. One
    // mis-click on a live batch carrying 33 students was permanent.
    //
    // Umesh chose "Admin target khud chune" over a fixed restore point, so all three pre-cancel states
    // are reachable. ONE fall-through body, not three arms - the same reasoning as -226 (:792): three
    // copies of the same two guards is precisely how they drift apart.
    case "Cancelled->Planning":
    case "Cancelled->Ready":
    case "Cancelled->Active": {
      if (!opts.isAdmin) fail("Only an Admin can restore a cancelled batch.");
      // QA-1048 (checker on qa-235): `!opts.reason` accepts "   ", and the audit row four lines down
      // already calls .trim() — so a restore could be recorded with a reason of nothing at all while
      // the guard reported one was given. The two lines disagreed about what a reason IS.
      if (!String(opts.reason ?? "").trim()) fail("Restoring a cancelled batch needs a reason — it is audited.");
      // QA-1063 (checker on qa-235): checked BEFORE the Ready readiness chain below on purpose — a
      // batch carrying actual_start genuinely ran, and telling its restorer "trainer not ready" /
      // "roster below threshold" would be answering a question about a batch that never started,
      // for one that already did. Restoring it to Planning/Ready puts it back in a "not yet begun"
      // status while keeping that date, and the next Start (Planning->Active / Ready->Active, :1083)
      // then either strands real daily logs before a re-stamped actual_start (Rule 32 refuses every
      // door to fix them) or, backdating, silently overwrites the real start with no record it moved.
      if ((target === "Planning" || target === "Ready") && batch.actual_start) {
        fail(`This batch already has a real start date on record (${dayKey(batch.actual_start).toISOString().slice(0, 10)}) — it genuinely ran, so restoring it to ${target} would put it back before its own start with real daily logs against it. Restore it to Active instead.`);
      }
      // Restoring to Ready runs the SAME Rule 16 chain Planning->Ready runs (:786). Without this,
      // cancel-then-restore becomes a way to arrive at Ready without ever passing readiness.
      if (target === "Ready") {
        const r = await batchReadiness(batchId);
        if (!r.ready) fail("Rule 16: readiness checks failing: " + Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k).join(", "));
      }
      // The line that keeps this a RESTORE and not a second, ungated Start door. `actual_start` is
      // stamped by the Active arm above and by activateFromEvidence, and by nothing else - so a batch
      // carrying one genuinely ran. A batch that never started has no Active state to be put back into,
      // and letting it jump there would walk past Rule 17 AND -226's backdate_override in one step:
      // the readiness bypass wearing a costume that :805 exists to refuse.
      // A restore puts the STATUS back and touches no date. The route forwards `actual_start` for any
      // target Active, so it can arrive here - and silently dropping it would be the worse failure:
      // the caller would believe it had corrected a date that never moved. Refused by name instead.
      //
      // This is checked BEFORE the "never started" guard below, and the order is the fix to a pin that
      // caught me: a caller sending BOTH a date and a batch that never ran can be refused for either
      // reason, and whichever guard runs first decides which sentence they read. Answer the thing they
      // actually got wrong in the request before the thing that is wrong about the batch.
      if (opts.actual_start || opts.backdate_override === true) {
        fail("Restoring a cancelled batch puts its status back and changes no dates. Restore it first, then correct the dates.");
      }
      if (target === "Active" && !batch.actual_start) {
        fail("This batch never started, so there is no Active state to restore — restore it to Planning or Ready and start it with its real date.");
      }
      // Last of the refusals and before the audit row, so a refused restore records nothing.
      await assertReleasedRosterFree(batchId, "restored");
      // Same shape as -226's row: the audit trail IS the record. The cancel reason is quoted INTO it
      // because clearing the field on the next line is the only thing that erases it.
      await audit({
        entity: "Batch", entityId: batch._id, field: "restored_from_cancelled",
        newValue: `restored to ${target} (was Cancelled because "${batch.cancel_reason ?? "no reason recorded"}"); reason: ${String(opts.reason).trim()}`,
        actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
      });
      batch.set("cancel_reason", undefined);
      break;
    }
    default:
      fail(`Transition ${from} → ${target} is not allowed.`);
  }

  batch.status = target as any;
  await batch.save();
  // Re-enrolment (Umesh 2026-11-02): "free" = Completed, Closed or Cancelled; Assessment Awaited and Closing
  // keep the roster. Written AFTER the save so a refused or failed move never releases anyone. Completed->
  // Closed only re-runs the idempotent release; the reopen arms above already refused if
  // a released student has since joined another batch (assertReleasedRosterFree).
  const FREEING = ["Completed", "Closed", "Cancelled"];
  // Every move INTO a freeing state releases (HOLDS_PERSON makes it idempotent), so Completed -> Closed also
  // heals seats a crash between save() and this line left holding.
  if (FREEING.includes(target)) {
    await BatchMember.updateMany({ batch: batchId, ...HOLDS_PERSON }, { $set: { released_on: new Date() } });
  } else if (FREEING.includes(from) && !FREEING.includes(target)) {
    await BatchMember.updateMany({ batch: batchId, left_on: null, released_on: { $ne: null } }, { $set: { released_on: null } });
  }
  // QA-2492 (S2, filed by a checker root-causing Manish's 2026-09-12 mail - a batch that appeared to
  // change state on its own). Until this line, a Batch status move was audited at ONE CALLER,
  // transition/route.ts:124, and the three other call sites into this same function wrote nothing:
  // approvals/[id]/route.ts :150/:154 drive Cancelled and Completed off an approval decision and
  // `grep 'entity: "Batch"'` over that whole file returns ZERO, on success and on failure alike;
  // complete/route.ts :334/:339 walks Active -> Closing -> Completed and leaves only its
  // `completed_by_admin` row AFTER the second rung, so a ladder that died on the first left a batch
  // sitting in Closing with nothing on its Activity tab naming who put it there. That is precisely
  // the question the mail asked, and the trail could not answer it.
  //
  // So the row is written HERE, where the status actually changes, rather than at each caller. A
  // rule every caller must remember is the guard-that-cannot-fire shape - audit.ts:16 moved its
  // masking down into audit() for the same reason, after a direct caller leaked a live tc_password -
  // and this one had already been forgotten by three callers out of four. transition/route.ts's copy
  // is REMOVED in the same change rather than left to duplicate this row.
  //
  // `from` is read off the document at the top of this function, before any arm touches it, so it
  // cannot race the way the route's separate findById could. -235 is why it is carried at all: the
  // row used to hardcode `oldValue: undefined` and rendered "null -> Completed", and restoring a
  // mistakenly-cancelled batch has to be able to answer "cancelled from WHAT?".
  //
  // The actor expression is activateFromEvidence's (:1067), unchanged - the existing precedent in
  // this file for a transition with no logged-in actor, and three rows inside this very function
  // already use it. A SYSTEM move records actor null + actorType "SYSTEM", which activity.tsx:30
  // renders as the word SYSTEM (`a.actor?.name ?? a.actor_type`) rather than the blank a null actor
  // on a USER row would have shown - a row that names nobody is worse than no row, because it looks
  // answered. CAVEAT: the approvals route HAS a human (the approver) and simply does not forward
  // one, so its rows say SYSTEM until `actor: user.id` is added THERE. That is honest about what
  // this function knows and weaker than what happened; the approver's name is one hop away on the
  // ApprovalRequest. Deliberately not fixed from here - it is that route's one-line change.
  //
  // Ordered save -> audit -> deriveTrainerStatus, the same order activateFromEvidence uses, and the
  // order earns its place in one direction: deriveTrainerStatus does its own DB writes and can
  // throw, so with the audit downstream of it a Rule 12 failure would commit a status change and
  // lose its row - QA-2492 again, arriving from the other side. And the await is bare, NOT wrapped
  // in try/catch: every other audit() call in this file is bare, and swallowing this one would
  // reinstate the exact defect being fixed, a status change with no trail, this time by design.
  await audit({
    entity: "Batch", entityId: batch._id, field: "status", oldValue: from, newValue: target,
    actor: opts.actor ?? null, actorType: opts.actor ? "USER" : "SYSTEM",
  });
  if (batch.trainer) await deriveTrainerStatus(String(batch.trainer)); // Rule 12
  return batch;
}

// ---------- Daily log (Rules 27–33, 51) ----------
export async function validateDailyLog(batchId: string, log_date: Date, payload: {
  present_member_ids: string[]; govt_present?: number | null; trainer_present?: boolean;
  biometric_member_ids?: string[];
}) {
  const batch = await Batch.findById(batchId).lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  if (batch.status !== "Active" && batch.status !== "Closing") {
    throw new HttpError(409, "Daily logs only for Active/Closing batches.");
  }
  await assertLocationOperational(batch.location, "Entering a daily log"); // Rule 1
  // 2026-08-13 (Manish): the govt portal accepts a day's student attendance only when the
  // trainer's own (biometric) attendance exists for that day — "trainer ka attendance must
  // hai daily basis pe, tabhi bacche us date mein attendance bana sakte hain". Mirrored:
  // students can be marked present only on a day the trainer is asserted present.
  if (payload.present_member_ids.length > 0 && payload.trainer_present === false) {
    throw new HttpError(400, "Students cannot be marked present on a day the trainer was absent — the government portal only accepts student attendance after the trainer's own attendance. Tick 'Trainer present' or clear the student ticks.");
  }
  // F-008: compare calendar dates on one consistent footing. Mixing dayStart (server-local) with
  // the dayKey the log is stored under would shift the day by the server's UTC offset.
  const D = dayKey(log_date);
  if (batch.actual_start && D < dayKey(batch.actual_start)) throw new HttpError(400, "Rule 32: log date before batch actual start.");
  if (batch.actual_end && D > dayKey(batch.actual_end)) throw new HttpError(400, "Rule 32: log date after batch actual end.");
  if (D > istToday()) throw new HttpError(400, "Cannot log a future date."); // QA-081: IST, not the server's UTC day

  const roster = await rosterOnDate(batchId, D); // Rule 26
  const rosterIds = new Set(roster.map((m) => String(m._id)));
  for (const id of payload.present_member_ids) {
    if (!rosterIds.has(String(id))) {
      // Name who and when — the operator cannot act on "a present member" (audit F-007).
      const m = await BatchMember.findById(id).populate("candidate", "name phone sidh_candidate_id").lean<any>(); // QA-1749
      const who = personLabel(m?.candidate) || "That candidate";
      const when = D.toLocaleDateString("en-IN");
      throw new HttpError(400, m?.left_on
        ? `${who} left this batch on ${new Date(m.left_on).toLocaleDateString("en-IN")}, so they were not on the roster on ${when}. Untick them to save.`
        : `${who} was not on this batch's roster on ${when}.`);
    }
  }
  // Rule 51 (Karunn 2026-08-13): "biometric done & present" and "not done & present" are both
  // fine; "biometric done & NOT present" cannot happen — biometric attendance IS presence.
  if (payload.biometric_member_ids?.length) {
    const presentSet = new Set(payload.present_member_ids.map(String));
    for (const id of payload.biometric_member_ids) {
      if (!presentSet.has(String(id))) {
        const m = await BatchMember.findById(id).populate("candidate", "name phone sidh_candidate_id").lean<any>(); // QA-1749
        throw new HttpError(400, `Rule 51: ${personLabel(m?.candidate) || "That student"} is marked "biometric done" but not present — biometric done & not present cannot happen. Tick them present first, or clear the biometric tick.`);
      }
    }
  }
  const internal_present = payload.present_member_ids.length; // Rule 29
  if (internal_present > roster.length) throw new HttpError(400, "Rule 29: present exceeds roster.");
  if (payload.govt_present != null && payload.govt_present > roster.length) {
    throw new HttpError(400, "Rule 30: govt_present cannot exceed roster count.");
  }
  return { roster_count: roster.length, internal_present }; // Rule 28: frozen at save
}

// ---------- REQ-202 growth + REQ-421 review flag (QA-1055) ----------
// The bound on a day-level edit is the Rule 26 roster AS OF `log_date` — which `validateDailyLog`
// above already computes and returns — NOT the number frozen on the row. QA-1047 made the frozen
// number the bound and that over-refused the everyday case: a walk-in enrolled today (the product's
// own default stores `joined_on` = today) is on today's roster by REQ-119, so marking them present
// on today's already-saved log records a real fact. Both doors returned 400 and there was no way at
// all to enter that day's real attendance (QA-1055, S2).
//
// What QA-1047 was actually right about survives untouched: `internal_present` must never exceed
// `roster_count`. It is the DENOMINATOR that moves now, not the guard — the row reads 4 of 4, not
// 4 of 3. And it moves in one direction only. Somebody leaving later still cannot shrink the day
// (REQ-202: "never decrease"), which is the whole original purpose of Rule 28.
//
// Split in two on purpose: `planRosterGrowth` is pure and decides, `recordRosterGrowth` writes the
// trail and only runs after the caller's `save()` succeeded — so a refused edit can never leave a
// notification behind about a change that did not happen.
export type RosterGrowth = {
  grew: boolean;
  from: number;
  to: number;
  flagged: boolean;                       // REQ-421: govt figure already on record for this day
  govt_present_at_flag: number | null;    // the ALREADY-REPORTED figure, read before this edit
  patch: Record<string, unknown>;
};

export function planRosterGrowth(
  log: { roster_count?: number; govt_present?: number | null },
  liveRosterCount: number,
): RosterGrowth {
  const from = Number(log.roster_count ?? 0);
  const none: RosterGrowth = { grew: false, from, to: from, flagged: false, govt_present_at_flag: null, patch: {} };
  if (!Number.isFinite(liveRosterCount) || liveRosterCount <= from) return none; // never decrease
  const to = liveRosterCount;
  // REQ-421 — "already reported to the government portal", read off the fields that exist.
  // There is no per-day sync/sent marker anywhere in this schema: `GovtAttendanceImport` is a
  // CUMULATIVE per-person file (models/index.ts: "cannot be folded into DailyLog.govt_present,
  // which is per day"), and `govt_source` is provenance (Manual / Portal Sync), not a send. What
  // DOES exist is REQ-215's own distinction: `govt_present` null means "Not verified", non-null
  // means a government figure for this day is on record and is what the centre is reporting and
  // being compared against. That is the condition REQ-421 describes, so it is the condition used.
  const flagged = log.govt_present !== null && log.govt_present !== undefined;
  const patch: Record<string, unknown> = { roster_count: to };
  if (flagged) {
    patch.govt_review = {
      needed: true,
      reason: `Roster count for this day grew from ${from} to ${to} after the government figure (${log.govt_present}) was recorded against the smaller number. The already-reported figure has NOT been changed or resubmitted — check the portal and decide (REQ-421).`,
      roster_count_before: from,
      roster_count_after: to,
      govt_present_at_flag: log.govt_present,
      flagged_at: new Date(),
    };
  }
  return { grew: true, from, to, flagged, govt_present_at_flag: flagged ? Number(log.govt_present) : null, patch };
}

// Audit row (REQ-201 already requires one on every daily-log edit — this makes the denominator
// move an explicitly named field rather than something a reader has to infer) plus, when REQ-421
// fires, the in-app review item. Notification is this codebase's existing review queue — the same
// door `attendance_mismatch` uses — deduped by (type, entity_id) exactly as alerts.ts does, so a
// day whose roster grows twice does not raise two live items.
export async function recordRosterGrowth(
  log: { _id: unknown; batch: unknown; log_date: Date },
  growth: RosterGrowth,
  actorId: string,
) {
  if (!growth.grew) return;
  await audit({
    entity: "DailyLog", entityId: log._id, field: "roster_count",
    oldValue: String(growth.from), newValue: String(growth.to), actor: actorId,
  });
  if (!growth.flagged) return;
  const existing = await Notification.findOne({
    type: "govt_roster_grew", entity_id: log._id, status: { $in: ["New", "Acknowledged"] },
  }).select("_id").lean();
  if (existing) return;
  const batch = await Batch.findById(String(log.batch)).select("code location")
    .populate("location", "name").lean<any>();
  const day = dayKey(log.log_date).toLocaleDateString("en-IN");
  await Notification.create({
    type: "govt_roster_grew",
    severity: "warning",
    message: `${batch?.code ?? "A batch"}${batch?.location?.name ? ` at ${batch.location.name}` : ""}: the roster count for ${day} grew from ${growth.from} to ${growth.to} after government attendance (${growth.govt_present_at_flag}) was already recorded for that day. Needs manual review — nothing has been resubmitted to the portal.`,
    entity: "DailyLog", entity_id: log._id,
    link: `/batches/${String(log.batch)}?tab=Daily Execution`,
    location: batch?.location?._id,
    role_target: alertRoles(["Admin", "Operations"], batch?.location?._id),
  });
}


// -82 (Umesh, 15/08: "Attendance tab se bhi us batch ki attendance fill ho, that too bulk").
// The ONE path that turns a request into a DailyLog — the single-day POST and the bulk
// grid both call this, so every rule holds per day whichever door was used:
// Rule 53 (no future day; a Trainer only today/yesterday), Rule 27 (one log per day),
// then validateDailyLog (status, Rule 32 window, Rule 29 roster-on-date, Rule 51, Rule 30).
export async function createDailyLogChecked(
  user: { id: string; role?: string },
  batchId: string,
  body: any,
) {
  // QA-082: the portal figures never come from a trainer's request.
  if (user.role === "Trainer") { delete body.govt_present; delete body.govt_source; delete body.govt_screenshot; }
  if (!body.log_date) throw new HttpError(400, "log_date is required");
  const D = dayKey(body.log_date); // F-008: the calendar date itself
  const todayD = istToday(); // QA-081: the one shared definition of "today"
  if (D.getTime() > todayD.getTime()) throw new HttpError(400, "Rule 53: attendance cannot be taken for a future date.");
  if (user.role === "Trainer" && (todayD.getTime() - D.getTime()) > 86_400_000) {
    throw new HttpError(403, "Rule 53: trainers may log only today or yesterday. Ask Operations/Admin to enter an older day.");
  }
  const clash = await DailyLog.findOne({ batch: batchId, log_date: dayRange(D) }).select("_id").lean();
  if (clash) throw new HttpError(409, "Rule 27: a log already exists for this batch on that date.");
  const { roster_count, internal_present } = await validateDailyLog(batchId, D, {
    present_member_ids: body.present_member_ids ?? [],
    govt_present: body.govt_present ?? null,
    trainer_present: body.trainer_present,
    biometric_member_ids: body.biometric_member_ids ?? [], // Rule 51
  });
  const doc = await DailyLog.create({
    batch: batchId, log_date: D,
    planned_topic: body.planned_topic, actual_topic: body.actual_topic,
    present_member_ids: body.present_member_ids ?? [],
    biometric_member_ids: body.biometric_member_ids ?? [],
    // Karunn 2026-08-13: every marking is a timestamped ROUND; the day starts with round 1.
    sessions: [{ at: new Date(), present_member_ids: body.present_member_ids ?? [], biometric_member_ids: body.biometric_member_ids ?? [], marked_by: user.id }],
    trainer_present: body.trainer_present,
    internal_present, roster_count, // Rule 28: frozen
    govt_present: body.govt_present ?? null,
    govt_source: body.govt_source ?? "Manual",
    govt_screenshot: body.govt_screenshot,
    photos: body.photos ?? [], videos: body.videos ?? [], attendance_sheet: body.attendance_sheet ?? [],
    note: body.note,
    entered_by: user.id, entered_at: new Date(),
  });
  await audit({ entity: "DailyLog", entityId: doc._id, newValue: "created", actor: user.id });
  return doc;
}

export async function canEditDailyLog(log: { entered_by: unknown; entered_at: Date }, userId: string, role: string): Promise<boolean> {
  if (isAdminOrOps(role)) return true; // Rule 27 (Admin, Operations, Center Manager - lib/roles.ts)
  const defaults = await getDefaults();
  const ageHours = (Date.now() - new Date(log.entered_at).getTime()) / 36e5;
  return String(log.entered_by) === String(userId) && ageHours <= defaults.daily_log_edit_window_hours;
}

// ---------- Batch Health Score (RPL cross-cutting) ----------
// A composite Green/Amber/Red — but the score is NEVER shown alone: `reasons` always travels
// with it, because a bare "Amber" hides which thing is actually wrong.
export type BatchHealth = {
  score: "Green" | "Amber" | "Red";
  reasons: { code: string; label: string; severity: "amber" | "red" }[];
};

// Shared gap arithmetic — previously inlined in the Home route, now the single implementation.
export function attendanceGap(log: { roster_count?: number; internal_present?: number; govt_present?: number | null }): number | null {
  if (log.govt_present == null || !log.roster_count) return null;
  const internalPct = (100 * (log.internal_present ?? 0)) / log.roster_count;
  const govtPct = (100 * log.govt_present) / log.roster_count;
  return Math.round(internalPct - govtPct);
}

// How many consecutive operating days (ending yesterday) have no daily log.
export async function missingLogStreak(batch: any, operating: number[]): Promise<{ days: number; lastMissing: Date | null }> {
  let d = addDays(istToday(), -1); // QA-101 (-69): "yesterday" is the IST calendar's, not the server's
  let days = 0, lastMissing: Date | null = null, guard = 0;
  while (guard++ < 21) {
    if (!operating.includes(d.getDay())) { d = addDays(d, -1); continue; }
    if (batch.actual_start && d < dayStart(batch.actual_start)) break;
    const log = await DailyLog.findOne({ batch: batch._id, log_date: dayRange(d) }).select("_id").lean();
    if (log) break;
    days++;
    if (!lastMissing) lastMissing = d;
    d = addDays(d, -1);
  }
  return { days, lastMissing };
}

export async function batchHealth(batchId: string): Promise<BatchHealth> {
  const defaults = await getDefaults();
  const batch = await Batch.findById(batchId).populate("program", "operating_days").lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  const reasons: BatchHealth["reasons"] = [];

  if (batch.status === "Cancelled") return { score: "Green", reasons };
  // QA-003 (checker): a batch that "Completed" with nobody on it was Health Green — the
  // dashboard's word for "all fine" on a row that is provably wrong. Completed stays Green
  // only when it actually had students.
  // QA-1903: the roster-shaped reasons and the passed-start one live in `batchManagementBlockers`
  // now, so this page and the KPI report's "Batch management" tile are ONE source. The words below
  // are unchanged — the function returns them; nothing here restates them.
  const asReasons = (bs: BatchBlocker[]) => bs.map((b) => ({ code: b.code, label: b.text, severity: b.severity }));
  if (batch.status === "Completed") {
    const rosterN = await BatchMember.countDocuments({ batch: batchId, left_on: null });
    const mgmt = asReasons(batchManagementBlockers(batch, rosterN));
    if (mgmt.length) return { score: "Amber", reasons: mgmt };
    return { score: "Green", reasons };
  }
  if (["Active", "Assessment Awaited", "Closing", "Planning", "Ready"].includes(batch.status)) {
    const rosterN = await BatchMember.countDocuments({ batch: batchId, left_on: null });
    reasons.push(...asReasons(batchManagementBlockers(batch, rosterN)));
  }

  // 1. Missing daily logs (Rule 33) — a streak matters more than a single miss.
  if (batch.status === "Active") {
    const operating: number[] = batch.program?.operating_days?.length ? batch.program.operating_days : [1, 2, 3, 4, 5, 6];
    const { days } = await missingLogStreak(batch, operating);
    if (days >= 3) reasons.push({ code: "missing_logs", label: `No daily log for ${days} operating days`, severity: "red" });
    else if (days >= 1) reasons.push({ code: "missing_logs", label: `Daily log missing for ${days} day${days > 1 ? "s" : ""}`, severity: "amber" });
  }

  // 2. Government attendance gap (Rule 31) — worst of the last 10 verified logs.
  const logs = await DailyLog.find({ batch: batchId, govt_present: { $ne: null } })
    .sort({ log_date: -1 }).limit(10).select("roster_count internal_present govt_present").lean<any[]>();
  const worstGap = logs.reduce((w, l) => Math.max(w, attendanceGap(l) ?? 0), 0);
  if (worstGap >= defaults.attendance_gap_red) reasons.push({ code: "govt_gap", label: `Government attendance gap ${worstGap} pts`, severity: "red" });
  else if (worstGap >= defaults.attendance_gap_amber) reasons.push({ code: "govt_gap", label: `Government attendance gap ${worstGap} pts`, severity: "amber" });

  // 3. Open enrollment failures.
  const failures = await BatchMember.countDocuments({ batch: batchId, enrollment_status: "Failed", left_on: null });
  if (failures > 0) reasons.push({ code: "enrollment_failures", label: `${failures} enrollment failure${failures > 1 ? "s" : ""} unresolved`, severity: failures >= 3 ? "red" : "amber" });

  // 4. Planning gaps — only meaningful before the batch starts.
  if (["Planning", "Ready"].includes(batch.status)) {
    const r = await batchReadiness(batchId);
    const failing = Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k);
    const overdue = istToday() > dayKey(batch.planned_start); // QA-101 (-69): IST day decides "overdue"
    if (failing.length) {
      reasons.push({
        code: "not_ready",
        // QA-148 (Manish, 15/08 recording): the check KEYS are positive ("room_assigned"),
        // so joining them after "Not ready:" read backwards — "Not ready: room assigned".
        // He selected the line with the mouse and said "ye samajh nahi aaya". Say the
        // failure, not the check.
        label: `Not ready: ${failing.map((k) => READINESS_FAILURE_TEXT[k] ?? k.replace(/_/g, " ")).join(", ")}`,
        severity: overdue ? "red" : "amber",
      });
    }
    if (r.location_halted) reasons.push({ code: "location_halted", label: "Location is not operational", severity: "red" });
  }

  const score = reasons.some((r) => r.severity === "red") ? "Red" : reasons.length ? "Amber" : "Green";
  return { score, reasons };
}

// QA-048 (CEO): "Completed ke baad ke statuses kya hain?" — the money chain existed only as
// hidden flags (Closure.certification_status, Invoice.status, dues_settled) that Rule 52
// enforces but nothing displayed. Derived, never stored: the next unmet step IS the stage.
export function settlementStage(batchStatus: string, closure: any, invoice: any): string | null {
  if (batchStatus === "Closed") return "Closed — all dues settled";
  if (batchStatus === "Assessment Awaited") return "Assessment awaited";
  // QA-2736: a Closing batch whose derived sign-off walked back is not awaiting results - same
  // predicate as the chip (batchStatusLabel), so the stage and the status can never disagree. The
  // ordinary case keeps its sentence-case spelling, which e2e.mjs pins.
  if (batchStatus === "Closing") {
    const label = batchStatusLabel(batchStatus, closure);
    return label === BATCH_STATUS_LABEL.Closing ? "Result awaited" : label;
  }
  if (batchStatus !== "Completed") return null;
  if (closure?.certification_status !== "Completed") return "Awaiting certification";
  if (!invoice || invoice.status === "Not Ready") return "Certified — invoice not ready";
  if (invoice.status === "Ready") return "Certified — invoice to raise";
  if (invoice.status === "Raised") return "Invoice raised — payment pending";
  if (invoice.status === "Paid" && !closure?.dues_settled) return "Payment received — dues to settle";
  if (invoice.status === "Paid" && closure?.dues_settled) return "Ready to close";
  return null;
}

// Rule 33: Active batches missing previous operating day's log
export async function missingLogQueue(locationScopeFilter: Record<string, unknown>) {
  const batches = await Batch.find({ status: "Active", ...locationScopeFilter })
    .populate("location", "name code spoc_name")
    .populate("program", "name operating_days")
    .lean<any[]>();
  const out: any[] = [];
  const today = istToday(); // QA-101 (-69): the missing-log queue keys on the IST day
  for (const b of batches) {
    const operating: number[] = b.program?.operating_days?.length ? b.program.operating_days : [1, 2, 3, 4, 5, 6];
    // walk back to the previous operating day
    let d = addDays(today, -1);
    let guard = 0;
    while (!operating.includes(d.getDay()) && guard++ < 7) d = addDays(d, -1);
    if (b.actual_start && d < dayStart(b.actual_start)) continue;
    const log = await DailyLog.findOne({ batch: b._id, log_date: dayRange(d) }).lean();
    if (!log) out.push({ batch: b, missing_date: d, owner: b.location?.spoc_name ?? "SPOC" });
  }
  return out;
}

// ---------- Per-candidate assessment & certification (Rules 41–47, RPL M17/M18) ----------

export type ResultSummary = {
  total: number; final: number; pending: number;
  appeared: number; passed: number; failed: number; absent: number; certificates_issued: number;
  billable_passed: number; dropped_passed: number;
};

export type SummaryOpts = {
  // Manish, 2026-08-12: for this client's contract an absentee is NOT deducted from "appeared".
  // It is a contract term rather than a scheme rule, so it stays a Defaults toggle.
  absentCountsAsAppeared?: boolean;
  // BatchMember ids that carry a left_on — a candidate who dropped out is not billable even if
  // they passed (Manish, 2026-08-12), while their result itself is still preserved (Rule 42).
  droppedMemberIds?: Set<string>;
};

// Pure — used on GET so reads never write.
export function summarizeResults(rows: any[], opts: SummaryOpts = {}): ResultSummary {
  const { absentCountsAsAppeared = true, droppedMemberIds } = opts;
  const by = (r: string) => rows.filter((x) => x.result === r).length;
  const passed = by("Pass"), failed = by("Fail"), absent = by("Absent"), pending = by("Pending");
  const droppedPassed = droppedMemberIds
    ? rows.filter((x) => x.result === "Pass" && droppedMemberIds.has(String(x.batch_member))).length
    : 0;
  return {
    total: rows.length,
    final: rows.length - pending,
    pending,
    appeared: absentCountsAsAppeared ? passed + failed + absent : passed + failed,
    passed, failed, absent,
    certificates_issued: rows.filter((x) => x.certificate_status === "Issued").length,
    dropped_passed: droppedPassed,
    billable_passed: passed - droppedPassed,
  };
}

// The DB-aware wrapper: reads the contract toggles and the drop list, so callers get the
// invoice-grade numbers without each one re-deriving them.
export async function summarizeBatchResults(batchId: string, rows?: any[]): Promise<ResultSummary> {
  const [defaults, resultRows, droppedMembers] = await Promise.all([
    getDefaults(),
    rows ? Promise.resolve(rows) : CandidateResult.find({ batch: batchId }).lean<any[]>(),
    BatchMember.find({ batch: batchId, left_on: { $ne: null } }).select("_id").lean<any[]>(),
  ]);
  return summarizeResults(resultRows, {
    absentCountsAsAppeared: defaults.absent_counts_as_appeared !== false,
    droppedMemberIds: defaults.dropped_pass_is_billable ? undefined : new Set(droppedMembers.map((m) => String(m._id))),
  });
}

// Rule 41: a batch with no rows is "legacy" and keeps its stored batch-level figures.
export async function batchUsesPerCandidateResults(batchId: string): Promise<boolean> {
  return (await CandidateResult.countDocuments({ batch: batchId })) > 0;
}

// Rule 42: aggregates are derived from the rows and written through to Closure, so every
// existing reader (invoice flow, dashboards) keeps working unchanged.
export async function recomputeClosureAggregates(batchId: string, actorId?: string) {
  // -113: settle BEFORE summarising. Measured on live DST-01 minutes after -112 shipped: eight rows
  // read Issued while the closure still said "certificates_issued 0", because the summary was taken
  // from the rows as they were before the settle ran. One write stale is still wrong on screen.
  await settleCertificatesFromFiles(batchId, actorId);
  const rows = await CandidateResult.find({ batch: batchId }).lean<any[]>();
  const summary = await summarizeBatchResults(batchId, rows);
  if (!rows.length) return { ...summary, legacy: true };

  const closure = (await Closure.findOne({ batch: batchId })) ?? new Closure({ batch: batchId });
  const before = { appeared: closure.appeared, passed: closure.passed, certificates_issued: closure.certificates_issued, billable_passed: closure.billable_passed };
  closure.appeared = summary.appeared;
  closure.passed = summary.passed;
  // DEC-4 (Umesh, 2026-08-13): dropped-but-passed candidates never count for invoicing. The raw
  // pass count stays (Rule 42 readers unchanged); the billable split is what invoicing reads.
  closure.dropped_passed = summary.dropped_passed;
  closure.billable_passed = summary.billable_passed;
  closure.certificates_issued = summary.certificates_issued;
  if (!closure.assessment_date) {
    const dates = rows.map((r) => r.assessed_on).filter(Boolean).map((d) => new Date(d).getTime());
    if (dates.length) closure.assessment_date = new Date(Math.max(...dates));
  }
  await closure.save();
  // Any previously hand-typed figure survives in the audit trail, attributed to derivation.
  await auditDiff("Closure", closure._id, before,
    { appeared: summary.appeared, passed: summary.passed, certificates_issued: summary.certificates_issued, billable_passed: summary.billable_passed },
    actorId ?? null, "SYSTEM");
  await deriveCompletion(batchId, actorId);
  return { ...summary, legacy: false };
}

// THE RULE IS UNIFORM, NOT JUST FORWARD-LOOKING (-112): "a certificate file on a Pass row IS the
// certificate" has to hold for rows that already carry one, or DST-01's eight files — attached under
// -108, before this rule existed — would sit Pending forever and Manish would stay blocked by
// history. Live batches only, so a frozen one is never rewritten, and every settle is audited by name.
// PENDING ONLY — never Processing/Generated/Rejected/Not Issued. Those are states a human chose: a
// certificate the awarding body REJECTED must not be re-issued by a background rule just because the
// old file is still on the row. Pending + a file = nobody ever decided, and the file is the decision.
export async function settleCertificatesFromFiles(batchId: string, actorId?: string) {
  try {
    const batch = await Batch.findById(batchId).select("status").lean<any>();
    if (!batch || !["Active", "Closing"].includes(batch.status)) return 0;
    const stale = await CandidateResult.find({
      batch: batchId, result: "Pass",
      certificate_file: { $nin: [null, ""] },
      certificate_status: "Pending",
    }).populate("candidate", "name phone sidh_candidate_id"); // QA-1749
    for (const row of stale) {
      row.certificate_status = "Issued";
      if (!row.certificate_date) row.certificate_date = new Date();
      await row.save();
      await audit({ entity: "CandidateResult", entityId: row._id, field: "certificate_status", oldValue: "Pending", newValue: `Issued — the attached certificate file is the evidence (${personLabel(row.candidate) || "candidate"})`, actor: actorId ?? null, actorType: "SYSTEM" });
    }
    return stale.length;
  } catch (e) {
    console.error(`[settleCertificatesFromFiles] batch ${batchId}: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

// -112 (QA-219, Manish 17/08 M4-03/M4-07: "jaise hi batch completed mode me aata hai to completed kar
// dijiye… mark complete karne se kuch ho nahi raha"): the two closure halves and the batch status
// used to be three separate hand ticks, each refusing until the one before it was ticked — the
// order was right and the door was invisible. Now they DERIVE from the per-candidate rows, through
// the very same gates (Rules 43/46/18), after every save:
//   every roster member has a final result       → assessment_status  = Completed
//   every Pass is Issued or Not Issued           → certification_status = Completed
//   (QA-2738: this line used to read "both Completed → the batch walks Active→Closing→Completed
//   itself". It never did - see WHERE DERIVATION STOPS at the bottom of this function. The batch
//   moves only by a human press; QA-2736's Closing->Active reopen is the way back out.)
// A batch with no per-candidate rows (legacy, batch-level figures) is untouched — its ticks stay
// hand-driven. Nothing here can throw into the caller: a derived step that fails is logged and
// left for the hand path, never a 500 on a certificate upload.
export async function deriveCompletion(batchId: string, actorId?: string) {
  try {
    const batch = await Batch.findById(batchId).select("status").lean<any>();
    // QA-2736 (repro C, pre-fix copy 2026-09-17): "Assessment Awaited" was missing from this guard
    // since that status landed (Karunn, 2026-09-10). Results entered while a batch waited for its
    // assessment never derived, so it arrived at Closing with the assessment Pending and could not
    // complete until somebody touched a row. It is a live, un-frozen status like the other two.
    if (!batch || !["Active", "Assessment Awaited", "Closing"].includes(batch.status)) return;
    const closure = await Closure.findOne({ batch: batchId });
    if (!closure) return;
    let changed = false;
    const a = await assessmentCompleteness(batchId);
    if (closure.assessment_status !== "Completed") {
      if (!a.legacy && a.total > 0 && a.complete) {
        closure.assessment_status = "Completed";
        closure.assessment_derived = true;
        if (!closure.assessment_date) closure.assessment_date = new Date();
        changed = true;
        await audit({ entity: "Closure", entityId: closure._id, field: "assessment_status", oldValue: "Pending", newValue: "Completed — derived: every roster member has a final result", actor: actorId ?? null, actorType: "SYSTEM" });
      }
    } else if (closure.assessment_derived && !a.legacy && !a.complete) {
      // Derivation is a statement about the rows, so it follows the rows BOTH ways: un-mark a
      // student and the derived sign-off goes back to Pending rather than standing as a claim
      // nobody made. A HUMAN sign-off is never touched here.
      closure.assessment_status = "Pending";
      closure.assessment_derived = false;
      changed = true;
      await audit({ entity: "Closure", entityId: closure._id, field: "assessment_status", oldValue: "Completed", newValue: "Pending — the derived sign-off no longer holds: a roster member has no final result", actor: actorId ?? null, actorType: "SYSTEM" });
    }
    const c = await certificationCompleteness(batchId);
    // -156 (QA-445): the same question the hand door asks. Proved by the wall rather than by
    // reading: the -112 fixture builds a per-candidate batch of candidates with no portal ID, marks
    // every row Pass, and its derived certification went Completed at -155 while a direct PUT on
    // the identical shape was refused 409. Two doors, one question, two answers.
    // It gates the FORWARD derivation only. The walk-back below is deliberately untouched: a
    // certificate already issued is not un-issued because somebody later cleared an ID, and
    // derivation that reversed on that would be a claim about the certificate it cannot make.
    const noCan = await enrolledWithoutCan(batchId);
    if (closure.assessment_status === "Completed" && closure.certification_status !== "Completed") {
      if (!c.legacy && c.pass_count > 0 && c.complete && noCan.length === 0) {
        closure.certification_status = "Completed";
        closure.certification_derived = true;
        if (!closure.certification_date) closure.certification_date = new Date();
        changed = true;
        await audit({ entity: "Closure", entityId: closure._id, field: "certification_status", oldValue: "Pending", newValue: `Completed — derived: all ${c.pass_count} passes settled (${c.issued} issued)`, actor: actorId ?? null, actorType: "SYSTEM" });
      }
    } else if (closure.certification_derived && !c.legacy && (!c.complete || closure.assessment_status !== "Completed")) {
      closure.certification_status = "Pending";
      closure.certification_derived = false;
      changed = true;
      await audit({ entity: "Closure", entityId: closure._id, field: "certification_status", oldValue: "Completed", newValue: "Pending — the derived sign-off no longer holds: a passed candidate has no settled certificate", actor: actorId ?? null, actorType: "SYSTEM" });
    }
    if (changed) await closure.save();
    // WHERE DERIVATION STOPS, AND WHY — both learned from the wall, not from review.
    // It derives FACTS ABOUT THE ROWS (assessment/certification sign-off) and never moves the batch
    // itself, because the batch's own status ladder is ONE-WAY: there was no Closing→Active (QA-2736
    // added an Admin-only, reasoned reopen - a human door, not a derived one) and
    // Completed is the DEC-6 freeze (results, certificates and figures locked, no admin override —
    // Umesh, 13/08). A derived sign-off has to be reversible (un-mark a student and it walks back);
    // a derived TRANSITION could not be. So the two buttons stay human — and they now succeed on the
    // first click instead of bouncing off Rule 18, which was Manish's actual complaint ("mark
    // complete karne se kuch ho nahi raha"). Making the transition automatic needs a reopen door
    // first: that is a change to a recorded decision, so it is Umesh's call, not the maker's.
  } catch (e) {
    console.error(`[deriveCompletion] batch ${batchId}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Rule 43: no indefinite Pending — every roster member needs a final result.
export async function assessmentCompleteness(batchId: string) {
  const rows = await CandidateResult.find({ batch: batchId }).populate("candidate", "name").lean<any[]>();
  if (!rows.length) return { legacy: true, total: 0, final: 0, pending: [] as any[], complete: true };
  const closure = await Closure.findOne({ batch: batchId }).select("assessment_date").lean<any>();
  const roster = closure?.assessment_date
    ? await rosterOnDate(batchId, new Date(closure.assessment_date))
    : await activeRoster(batchId);
  // QA-491: rosterOnDate/activeRoster return a bare unpopulated `candidate` ObjectId — the name
  // was previously read off the RESULT row instead, which is exactly why a member with no row
  // yet (the case this function exists to catch) came back with no name at all.
  await BatchMember.populate(roster, { path: "candidate", select: "name phone sidh_candidate_id" });
  // Walk the ROSTER, not the rows: a member with no row yet is pending too — otherwise a
  // batch where only two of thirty were marked would count as complete.
  const byMember = new Map(rows.map((r) => [String(r.batch_member), r]));
  const pending: { member: string; name?: string; phone?: string | null; sidh_candidate_id?: string | null }[] = [];
  for (const m of roster) {
    const row = byMember.get(String(m._id));
    if (!row || row.result === "Pending") {
      pending.push({
        member: String(m._id),
        name: m.candidate?.name,
        phone: m.candidate?.phone ?? null,
        sidh_candidate_id: m.candidate?.sidh_candidate_id ?? null,
      });
    }
  }
  return {
    legacy: false,
    total: roster.length,
    final: roster.length - pending.length,
    pending,
    complete: roster.length > 0 && pending.length === 0,
  };
}

// -156 (QA-445): ONE definition of "who is enrolled on this batch with no portal Candidate ID",
// because -155 wrote the test inline on the hand-typed door and the automatic door never asked the
// question. That is the F-010 lesson landing one branch over: the gate was narrowed to per-candidate
// batches for a correct reason (a legacy paper batch cannot be asked for IDs that never existed),
// and per-candidate batches are precisely the mode where certification DERIVES rather than being
// typed - so the narrowing aimed the gate at the door nobody uses.
export async function enrolledWithoutCan(batchId: string) {
  // -158 (QA-471): the PHONE rides along, because a name does not identify a student on the one
  // roster this whole story is about - two Sachin Kumars, one batch. The phone is what the Portal
  // ID health screen shows beside each of them and what a centre actually uses to tell them apart.
  const members = await BatchMember.find({ batch: batchId, left_on: null, enrollment_status: "Completed" })
    .populate("candidate", "name phone sidh_candidate_id").lean<any[]>();
  return members
    .filter((m) => m.candidate && !normalizeCan(m.candidate.sidh_candidate_id))
    // QA-725 (-212, checker on qa-210): the value ON RECORD rides along too. This list is built by
    // asking `normalizeCan`, and `normalizeCan` reads only the DIGITS after CAN - so a student
    // holding `CAN_CHK208A` lands here looking exactly like a student holding nothing at all. The
    // operator sees a blank row, types the id that is already there, and nothing changes. Until
    // QA-719 is decided (widening the matcher changes who matches whom across imports, health and
    // certificates - Umesh's call, not a validation release's), the honest thing is to SAY the
    // record has an id this system cannot read, and print it.
    .map((m) => ({
      member: String(m._id),
      name: String(m.candidate?.name ?? ""),
      phone: m.candidate?.phone ?? null,
      on_record: String(m.candidate?.sidh_candidate_id ?? "").trim() || null,
    }));
}

// Rules 45/46: certification completes when every Pass candidate holds an Issued certificate.
export async function certificationCompleteness(batchId: string) {
  // QA-491: phone/sidh_candidate_id ride along too, so the Rule 46 refusal can separate two
  // same-name people the same way the client tooltip already does — a bare name is not enough.
  const rows = await CandidateResult.find({ batch: batchId }).populate("candidate", "name phone sidh_candidate_id").lean<any[]>();
  if (!rows.length) return { legacy: true, pass_count: 0, issued: 0, blocking: [] as any[], complete: true };
  // 2026-08-12 audit (S0): a candidate who has left the batch kept blocking certification
  // forever, because this walked every result row regardless of membership.
  const dropped = await BatchMember.find({ batch: batchId, left_on: { $ne: null } }).select("_id").lean<any[]>();
  const droppedIds = new Set(dropped.map((m) => String(m._id)));
  const passes = rows.filter((r) => r.result === "Pass" && !droppedIds.has(String(r.batch_member)));
  // "Not Issued" is a settled outcome, not an outstanding one. QA-1198: the predicate is shared —
  // this gate, the upload route, the complete-batch preview and the batch screen's filter all read
  // isCertificateSettled from lib/candidate-journey.ts, so they cannot drift apart.
  const blocking = passes.filter((r) => !isCertificateSettled(r.certificate_status));
  return {
    legacy: false,
    pass_count: passes.length,
    issued: passes.length - blocking.length,
    blocking: blocking.map((b) => ({
      name: b.candidate?.name,
      phone: b.candidate?.phone ?? null,
      sidh_candidate_id: b.candidate?.sidh_candidate_id ?? null,
      status: b.certificate_status,
    })),
    complete: blocking.length === 0,
  };
}

const CERT_FLOW: Record<string, string[]> = {
  Pending: ["Processing"],
  Processing: ["Generated", "Rejected", "Not Issued"],
  Generated: ["Issued", "Rejected", "Not Issued"],
  Issued: [],
  // 2026-08-12 audit (S0): "Rejected" used to lead only back to "Processing", which demands a
  // certificate_no — so a certificate the awarding body refused could never be abandoned and the
  // batch could never leave Closing. "Not Issued" is the honest terminal state.
  Rejected: ["Processing", "Not Issued"], // resubmit, or give up on it
  "Not Issued": ["Processing"], // reopen if the awarding body relents
};

// Rules 41, 42, 44, 45 — mark or update one candidate's assessment result.
export async function upsertCandidateResult(batchId: string, memberId: string, patch: Record<string, any>, userId: string,
  // A-09: the batch's verdicts, when the caller already has them. `bulkMarkResults` computes them
  // ONCE per batch and hands them down - a bulk "mark 45 pending as Pass" must not assemble the
  // whole attendance picture 45 times. Absent, this function fetches them itself, so the two colder
  // callers (the per-result PATCH and the force-complete path) need to know nothing about it.
  verdicts?: Map<string, any>) {
  const batch = await Batch.findById(batchId).select("status").lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  if (["Completed", "Cancelled"].includes(batch.status)) {
    throw new HttpError(409, "Rule 41: this batch is closed — results can no longer be recorded.");
  }
  // 2026-08-12 audit (S0): marking the FIRST candidate on a batch that already completed
  // assessment in batch-level mode silently rewrote Closure.appeared/passed from the real
  // figures (e.g. 30/25) down to 1/1, and left every unmarked candidate stranded at Enrolled
  // on a closed batch. Switching modes after the fact is now refused outright.
  const closureNow = await Closure.findOne({ batch: batchId }).select("assessment_status").lean<any>();
  if (closureNow?.assessment_status === "Completed" && !(await batchUsesPerCandidateResults(batchId))) {
    throw new HttpError(409,
      "Assessment was already completed with batch-level figures. Reopen the assessment before marking candidates individually, so the totals are rebuilt from the roster rather than overwritten.");
  }
  const member = await BatchMember.findById(memberId).select("batch candidate left_on").lean<any>();
  if (!member) throw new HttpError(404, "Batch member not found");
  if (String(member.batch) !== String(batchId)) throw new HttpError(400, "Member belongs to a different batch.");

  // 2026-08-25 (Umesh, on Ashish Rana / AVP-GURU-RPLAVP-DST-03): "log rakho candidate wale mai but
  // baaki jagah se tho data naa dikhee." A member who has LEFT keeps every result already on record
  // - dropMemberChecked deliberately does not delete it, and this guard does not either - and takes
  // no NEW one and no edit to the old one.
  //
  // It lives HERE and not in the route because all three roster-marking callers pass through this
  // function: the closure card and the bulk button via bulkMarkResults, the per-result PATCH, and
  // the force-complete path. A rule written in one of a set is the QA-273 shape.
  //
  // It also makes a sentence on the closure screen TRUE for the first time. That tab has told the
  // operator "a member who has left cannot be marked" since -246, in a tooltip sitting directly
  // above live Pass/Fail/Absent buttons that would happily mark one.
  //
  // The name costs a second query and only on the refusal path, exactly as validateDailyLog does
  // above - populating it on the main read would turn member.candidate into an object and break the
  // two CandidateResult lookups immediately below.
  //
  // FORCE-COMPLETE IS UNAFFECTED, measured not assumed: outstanding() in the complete route builds
  // its unmarked list from activeRoster, so a departed member is never in it and closing a batch
  // cannot trip this.
  if (member.left_on) {
    const who = personLabel(await Candidate.findById(member.candidate).select("name phone sidh_candidate_id").lean<any>()) || "That candidate"; // QA-1749
    throw new HttpError(409,
      `${who} left this batch on ${new Date(member.left_on).toLocaleDateString("en-IN")}. `
      + "Their result stays on record exactly as it is and cannot be changed here. Nothing has been saved.");
  }

  const row = (await CandidateResult.findOne({ batch: batchId, candidate: member.candidate }))
    ?? new CandidateResult({ batch: batchId, candidate: member.candidate, batch_member: memberId });

  const nextResult = patch.result ?? row.result;
  if (nextResult === "Fail" && !(patch.failure_reason ?? row.failure_reason)) {
    throw new HttpError(400, "Rule 44: a Fail result requires a failure reason.");
  }
  const wantsReassessment = patch.reassessment_required ?? row.reassessment_required;
  if (wantsReassessment && !(patch.reassessment_date ?? row.reassessment_date)) {
    throw new HttpError(400, "Rule 44: reassessment required means a reassessment date is required.");
  }

  // A-09 (24-Aug issues sheet). The guard the "Not eligible" pill never had.
  //
  // It lives HERE and not in a route because all three roster-marking callers pass through this
  // function - the card and the bulk button via `bulkMarkResults`, the per-result PATCH, and the
  // force-complete path. A rule written in one of a set is the QA-273 shape, and this file is where
  // ARCHITECTURE.md 3.1 says it belongs.
  //
  // Only a PASS is gated, and only a NEW one. Fail and Absent on a not-eligible candidate are the
  // ordinary outcome and need no ceremony; and a row already sitting at Pass is not re-gated, or
  // every later edit to a score or a certificate would demand the reason again.
  //
  // The reason is demanded by the SERVER, not by the screen, because Umesh's answer to "who may do
  // this" was "anyone who can mark" - no role gate - so the record is the only thing standing
  // between an override and an invisible one. A screen can be bypassed by anything that can POST.
  let overrideAudit: string | null = null;
  if (patch.result === "Pass" && row.result !== "Pass") {
    const map = verdicts ?? await eligibilityByMember(batchId);
    const v = map.get(String(memberId));
    if (v?.state === "not_eligible") {
      const reason = String(patch.eligibility_override_reason ?? "").trim();
      if (!reason) {
        throw new HttpError(400,
          `${personLabel(v) || "This candidate"} is Not eligible${v.detail ? ` — ${v.detail}` : " — they did not meet the attendance requirement"}. `
          + "Passing them anyway is allowed, but the reason has to be recorded first.");
      }
      row.eligibility_override_reason = reason;
      row.eligibility_override_by = userId as any;
      row.eligibility_override_at = new Date();
      // QA-1213: this audit used to be written HERE, before the save it describes. Nothing between
      // the two can throw today (the Rule 45 branch below cannot fire while patch.result is "Pass"),
      // so it was an ordering smell rather than an observed failure - but the trail is the ONLY
      // record standing behind an override that has no role gate, and "the reason was recorded" has
      // to mean the row carrying it actually landed. If row.save() ever threw, bulkMarkResults would
      // report that candidate in errors[] while the trail asserted the override had succeeded.
      // Held until after the write instead.
      overrideAudit = `Passed despite Not eligible (${v.detail ?? "attendance bar not met"}) — ${reason}`;
    }
  }
  // Rule 45: a certificate already in flight pins the result at Pass.
  if (row.result === "Pass" && nextResult !== "Pass" && row.certificate_status !== "Pending") {
    throw new HttpError(409, `Rule 45: this candidate already has a certificate (${row.certificate_status}). Reject the certificate before changing the result.`);
  }

  for (const f of ["result", "score", "max_score", "assessed_on", "assessor", "failure_reason", "failure_note", "reassessment_required", "reassessment_date", "evidence_file",
    "mock_appeared", "mock_qualified", "mock_score", "mock_note", "roll_no"]) {
    if (patch[f] !== undefined) (row as any)[f] = patch[f];
  }
  if (nextResult !== "Fail") { row.failure_reason = undefined; row.failure_note = undefined; }
  row.marked_by = userId as any;
  row.marked_at = new Date();
  await row.save();
  // QA-1213: audited only now that the save has actually landed.
  if (overrideAudit) {
    await audit({ entity: "CandidateResult", entityId: row._id, field: "eligibility_override", actor: userId,
      newValue: overrideAudit });
  }
  await recomputeClosureAggregates(batchId, userId);
  return row;
}

// Rules 45, 46 — certificate lifecycle for one candidate.
export async function upsertCandidateCertificate(resultId: string, patch: Record<string, any>, userId: string) {
  const row = await CandidateResult.findById(resultId);
  if (!row) throw new HttpError(404, "Result not found");
  // DEC-6 (Umesh, 2026-08-13): a Completed batch stays locked — no admin override, even for a
  // mistyped certificate number. This path used to skip the batch-status check the assessment
  // path already had, so `{certificate_no}` could be rewritten after completion.
  const certBatch = await Batch.findById(row.batch).select("status").lean<any>();
  if (["Completed", "Cancelled"].includes(certBatch?.status)) {
    throw new HttpError(409, "The batch is closed — certificate details are frozen (2026-08-13 decision: a Completed batch stays locked).");
  }
  if (row.result !== "Pass") {
    throw new HttpError(409, "Rule 45: no certificate without a Pass result.");
  }
  const target = patch.certificate_status as string | undefined;
  if (target && target !== row.certificate_status) {
    if (!CERT_FLOW[row.certificate_status]?.includes(target)) {
      throw new HttpError(409, `Rule 46: certificate status cannot go from ${row.certificate_status} to ${target}.`);
    }
    if (target === "Generated" && !(patch.certificate_no ?? row.certificate_no) ) {
      throw new HttpError(400, "Rule 46: a generated certificate needs a certificate number.");
    }
    if (target === "Generated" && !(patch.certificate_date ?? row.certificate_date)) {
      throw new HttpError(400, "Rule 46: a generated certificate needs a certificate date.");
    }
    if (target === "Rejected" && !(patch.certificate_rejection_reason ?? row.certificate_rejection_reason)) {
      throw new HttpError(400, "Rule 46: a rejected certificate needs a reason.");
    }
    // Abandoning a certificate is a reportable decision, so it carries a reason too.
    if (target === "Not Issued" && !(patch.certificate_rejection_reason ?? row.certificate_rejection_reason)) {
      throw new HttpError(400, "Rule 46: say why this certificate will never be issued.");
    }
    // A stale number must not survive onto an abandoned or reopened certificate — it would
    // otherwise block its own reuse via the partial unique index (sync S2-10).
    if (["Not Issued", "Processing"].includes(target)) {
      row.set("certificate_no", undefined);
      row.set("certificate_date", undefined);
    }
  }
  for (const f of ["certificate_status", "certificate_no", "certificate_date", "certificate_file", "certificate_rejection_reason"]) {
    if (patch[f] !== undefined) (row as any)[f] = patch[f];
  }
  // -112 (QA-219, Manish 17/08 M4-01/M4-03: "certificate generate ho gaya hai… mark complete karne se
  // kuch ho nahi raha"): the certificate FILE is the certificate. Attaching one to a Pass row used
  // to leave certificate_status at Pending — a hand-driven ladder nobody knew to walk — so DST-01
  // sat at Active with 8 certificates on it and Mark Completed refused. The -108 late-arrival path
  // already created its rows as Issued; this makes the ordinary attach behave the same. The date
  // defaults to today; the number stays optional here (typed later if the portal gives one) — the
  // Rule 46 number/date checks guard the HAND transitions, not the evidence path.
  if (typeof patch.certificate_file === "string" && patch.certificate_file && !patch.certificate_status
      && row.certificate_status === "Pending") {
    row.certificate_status = "Issued";
    if (!row.certificate_date) row.certificate_date = new Date();
  }
  // Never store "" — the partial unique index would then collide across every blank row.
  if (!row.certificate_no) row.set("certificate_no", undefined);
  await row.save();
  await recomputeClosureAggregates(String(row.batch), userId);
  return row;
}

// Rule 44: archive the current attempt and reopen the result.
export async function startReassessment(resultId: string, reassessment_date: Date, userId: string) {
  const row = await CandidateResult.findById(resultId);
  if (!row) throw new HttpError(404, "Result not found");
  if (row.result === "Pending") throw new HttpError(409, "Rule 44: this result is already open.");
  // "Not Issued" is settled, not outstanding — a candidate whose certificate was abandoned may
  // be reassessed. Previously only "Pending" passed here, and the error told you to reject a
  // certificate that was already rejected (2026-08-12 audit, S0).
  if (!["Pending", "Not Issued"].includes(row.certificate_status)) {
    throw new HttpError(409, `Rule 44: this candidate's certificate is ${row.certificate_status} — reject it or mark it Not Issued before reassessing.`);
  }
  const batch = await Batch.findById(row.batch).select("status").lean<any>();
  if (["Completed", "Cancelled"].includes(batch?.status)) throw new HttpError(409, "Rule 44: the batch is closed.");

  row.attempts.push({
    attempt: row.attempt, result: row.result, score: row.score, assessed_on: row.assessed_on,
    assessor: row.assessor, failure_reason: row.failure_reason, evidence_file: row.evidence_file,
    recorded_by: userId as any, recorded_at: new Date(),
  } as any);
  row.attempt = (row.attempt ?? 1) + 1;
  row.result = "Pending";
  row.score = undefined; row.assessed_on = undefined; row.failure_reason = undefined; row.failure_note = undefined;
  row.reassessment_required = false;
  row.reassessment_date = reassessment_date;
  await row.save();
  await recomputeClosureAggregates(String(row.batch), userId);
  return row;
}

// Bulk marking — one bad row must not abort a 30-candidate save.
export async function bulkMarkResults(batchId: string, rows: any[], userId: string) {
  const errors: { member: string; error: string }[] = [];
  let updated = 0;
  // A-09: computed ONCE for the whole batch, not once per row. "Mark 45 pending as Pass" would
  // otherwise assemble the entire attendance picture 45 times. Only fetched when a Pass is actually
  // in the request, so marking a batch Fail/Absent costs nothing extra.
  const verdicts = rows.some((r) => r?.result === "Pass") ? await eligibilityByMember(batchId) : undefined;
  for (const r of rows) {
    try {
      const { member, ...patch } = r;
      delete patch.source; // §7: provenance is never client-declared
      await upsertCandidateResult(batchId, member, patch, userId, verdicts);
      updated++;
    } catch (e) {
      errors.push({ member: r.member, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { updated, errors };
}

// Rule 38 for by-ID result access.
export async function assertResultInScope(user: SessionUser, resultId: string) {
  if (!isScoped(user)) return;
  const row = await CandidateResult.findById(resultId).select("batch").lean<any>();
  if (!row) throw new HttpError(404, "Result not found");
  await assertBatchInScope(user, String(row.batch));
}

// ---------- Closure / Invoice (Rules 34–36) ----------

// QA-1265: "is this incoming value the same fact that is already stored?" — the question the frozen
// -batch filter below asks of every field. It exists because the two sides arrive in different
// shapes: a date comes off Mongo as a Date and off a form as "2026-08-24", and `Date === string` is
// false for values that are the same day. Comparing the CANONICAL form of each is the only way this
// can be both correct and narrow.
//
// Narrow on purpose. `null`/`undefined`/`""` all mean "no value" on this record — a form that never
// filled a date sends "" where Mongo holds null, and refusing that as a "change" would block a save
// over a field nobody touched. Anything else falls through to a strict string comparison, so a real
// edit is still a real edit and the freeze still bites.
function sameStoredValue(incoming: unknown, stored: unknown): boolean {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  if (blank(incoming) && blank(stored)) return true;
  if (blank(incoming) || blank(stored)) return false;
  const canon = (v: unknown) => {
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "string") {
      // A date-only string and a stored Date are the same fact; anything unparseable stays itself.
      const d = new Date(v);
      if (!Number.isNaN(d.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(v)) return d.toISOString();
      return v;
    }
    return String(v);
  };
  return canon(incoming) === canon(stored);
}

export async function upsertClosureChecked(batchId: string, patch: Record<string, unknown>, userId: string) {
  const batch = await Batch.findById(batchId).lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  // DEC-6 (Umesh, 2026-08-13): once the batch is Completed the closure record is frozen.
  // The MONEY-FLOW flags stay writable — invoicing and the Rule 52 dues attestation happen
  // naturally AFTER completion (that is their whole purpose); the training facts stay locked.
  // QA-1265 (client call 2026-08-25, decided by Umesh the same day): the two dates that can only be
  // KNOWN after completion join the money flags, for the identical reason the comment above already
  // gives. The client had distributed certificates on the Monday and had nowhere to record it:
  //   "Certification completed. Yeh Monday ko humne certificate distribute kar diye ... ab jaise
  //    main yeh dalna chahta hu distribution date kab ki thi, ispe portal pe upload hua ki nahi
  //    hua ... toh ab kaise dalu? Yeh add hi nahi ho raha hai."
  // This is an AMENDMENT to DEC-6 and it is deliberately narrow: certificate_distribution_date and
  // sidh_uploaded_on only. assessment_date, mock_test_date, result_expected_date and
  // certification_date stay locked, because those are the training facts DEC-6 exists to freeze.
  const POST_COMPLETION_WRITABLE = new Set(["ready_for_invoice", "dues_settled", "dues_note", "dues_marked_by", "dues_marked_at",
    "certificate_distribution_date", "sidh_uploaded_on"]);
  if (["Completed", "Cancelled"].includes(batch.status)) {
    // -112 (QA-219): a hand tick that merely re-states what derivation already wrote
    // (assessment/certification Completed) is a no-op, not a rewrite of a frozen batch.
    //
    // QA-1265 GENERALISES THAT SENTENCE to every field, and it has to. The Closure form's Save
    // builds its patch from the whole loaded form (`closureDatePatch`), so the moment ONE writable
    // date is editable on a Completed batch the request also carries the four frozen ones at their
    // STORED values — and the old filter would 409 the whole save over values nobody changed. The
    // alternative was a second copy of this allow-list on the client, which is the ARCHITECTURE
    // section 3 disease. A value equal to what is stored is not a rewrite; that was already true
    // for the two statuses and there was never a reason it was true only for them.
    const current = await Closure.findOne({ batch: batchId }).lean<any>();
    const blocked = Object.keys(patch).filter((k) => patch[k] !== undefined && !POST_COMPLETION_WRITABLE.has(k)
      && !sameStoredValue(patch[k], current?.[k]));
    if (blocked.length) {
      throw new HttpError(409, `The batch is closed — ${blocked.join(", ")} can no longer change (2026-08-13 decision: a Completed batch stays locked; only invoice-readiness and the dues attestation may still be marked).`);
    }
  }
  // Rule 52: once CLOSED, even the money flags are history.
  if (batch.status === "Closed") {
    throw new HttpError(409, "The batch is Closed — the settlement record is final.");
  }
  let closure = await Closure.findOne({ batch: batchId });
  if (!closure) closure = new Closure({ batch: batchId });


  const perCandidate = await batchUsesPerCandidateResults(batchId);
  if (perCandidate) {
    // Rule 42: once rows exist the aggregates are derived. Silently drop hand-typed values
    // rather than erroring — the existing Save button still sends them, and the UI shows
    // these fields read-only.
    for (const f of ["appeared", "passed", "certificates_issued"]) delete patch[f];
    // Rule 43
    if (patch.assessment_status === "Completed") {
      const c = await assessmentCompleteness(batchId);
      if (!c.complete) {
        throw new HttpError(409, `Rule 43: ${c.total - c.final} candidate(s) still have no final result — ${personList(c.pending.slice(0, 5))}`);
      }
    }
    // -155 (Umesh, 20/08): "ye bas unke paas mandatory hoga na jo already enrolled hai" - the
    // portal Candidate ID becomes mandatory exactly where it is indispensable: the government
    // issues no certificate without the CAN. Enrolment stays open (a candidate legitimately
    // exists here before the portal registers them).
    //
    // PER-CANDIDATE MODE ONLY, and the first draft learned why the hard way: it sat above both
    // modes and broke the product's own seed script, which records a LEGACY batch-level closure
    // (hand-typed appeared/passed from paper records). A pre-portal paper batch cannot be asked
    // for portal IDs that never existed - demanding them would make legacy entry impossible, not
    // safer. This is a deliberate narrowing of the F-010 rule-in-one-branch lesson: the gate's
    // subject is the GOVERNMENT WORKFLOW, and only per-candidate batches are in it.
    // Placed AHEAD of Rule 46 so the operator hears the actionable message first.
    // TRANSITION only: -112 established that re-stating a value derivation already wrote is a
    // no-op on a frozen batch, and the wall caught this gate breaking that - a re-statement of
    // certification Completed must not suddenly demand IDs the record was closed without.
    if (patch.certification_status === "Completed" && closure.certification_status !== "Completed") {
      // -156 (QA-445): this door and deriveCompletion() now read ONE definition of the test. It
      // was inline here, and the automatic door - the one per-candidate batches actually use -
      // never asked the question at all.
      const noCan = await enrolledWithoutCan(batchId);
      if (noCan.length) {
        throw new HttpError(409,
          `${noCan.length} enrolled student(s) have no portal Candidate ID, and the government issues no certificate without one: ${personList(noCan.slice(0, 5))}${noCan.length > 5 ? "…" : ""}. Fix it from Candidates → Portal ID health (a misfiled or unattached ID may already be in the system), or set the ID on each candidate's card.`);
      }
    }
    // Rules 45/46
    if (patch.certification_status === "Completed") {
      const c = await certificationCompleteness(batchId);
      if (!c.complete) {
        throw new HttpError(409, `Rule 46: certificates not yet Issued for ${c.blocking.slice(0, 5).map((b) => `${personLabel(b)} (${b.status})`).join(", ")}`);
      }
    }
  }

  if (!perCandidate) {
    // Batch-level mode. Audit F-010 (S0): Rules 43/46 used to live ONLY inside the
    // perCandidate branch above, and perCandidate is false exactly when nobody has been
    // assessed — so a batch with zero results could be marked assessment Completed, then
    // certification Completed, then carried all the way to a Paid invoice with no evidence
    // behind it. "No results exist" was being read as "nothing is pending" instead of
    // "nothing was assessed". Completing now requires the numbers, in either mode.
    if (patch.assessment_status === "Completed") {
      const appeared = (patch.appeared as number) ?? closure.appeared;
      const passed = (patch.passed as number) ?? closure.passed;
      if (appeared == null || passed == null) {
        throw new HttpError(409, "Rule 43: record how many candidates appeared and passed, or mark each candidate individually, before completing assessment.");
      }
    }
    if (patch.certification_status === "Completed") {
      const issued = (patch.certificates_issued as number) ?? closure.certificates_issued;
      if (issued == null) {
        throw new HttpError(409, "Rule 46: record how many certificates were issued, or mark each candidate's certificate, before completing certification.");
      }
    }

    if (patch.assessment_status === "Completed" || patch.certification_status === "Completed"
      || patch.appeared != null || patch.passed != null || patch.certificates_issued != null) {
      const assessDate = (patch.assessment_date as Date) ?? closure.assessment_date ?? new Date();
      const roster = await rosterOnDate(batchId, new Date(assessDate));
      const appeared = (patch.appeared as number) ?? closure.appeared;
      const passed = (patch.passed as number) ?? closure.passed;
      const issued = (patch.certificates_issued as number) ?? closure.certificates_issued;
      if (appeared != null && appeared > roster.length) throw new HttpError(400, `Rule 34: appeared (${appeared}) exceeds roster on assessment date (${roster.length}).`);
      // sync S1-7: `passed` was unchecked whenever `appeared` was null, and
      // `certificates_issued` was never checked at all. Both feed the invoice.
      if (passed != null && passed > (appeared ?? roster.length)) {
        throw new HttpError(400, `Rule 34: passed (${passed}) cannot exceed ${appeared != null ? `appeared (${appeared})` : `the roster (${roster.length})`}.`);
      }
      if (issued != null && issued > (passed ?? roster.length)) {
        throw new HttpError(400, `Rule 46: certificates issued (${issued}) cannot exceed ${passed != null ? `passed (${passed})` : `the roster (${roster.length})`}.`);
      }
      if ([appeared, passed, issued].some((n) => n != null && (!Number.isInteger(n) || (n as number) < 0))) {
        throw new HttpError(400, "Rule 34: appeared, passed and certificates issued must be whole numbers of zero or more.");
      }
    }
  }

  // -112: a human writing the status takes ownership of it — derivation stops managing it.
  if (patch.assessment_status !== undefined) (closure as any).assessment_derived = false;
  if (patch.certification_status !== undefined) (closure as any).certification_derived = false;
  const settingReady = patch.ready_for_invoice === true && !closure.ready_for_invoice;
  const certStatus = (patch.certification_status as string) ?? closure.certification_status;
  if (settingReady && certStatus !== "Completed") {
    throw new HttpError(409, "Rule 35: ready_for_invoice requires certification Completed.");
  }

  // 2026-08-13 (Manish): "as an admin main assessment date daal paun, aur student ko notify
  // kar paun". The date lands on the closure; setting or moving it raises an in-app alert for
  // every role that faces candidates. (Direct-to-candidate outreach remains the manual
  // WhatsApp/SMS links — no gateway is provisioned; the student attendance link shows the date.)
  const newAssessDate = patch.assessment_date ? new Date(patch.assessment_date as any) : undefined;
  const assessDateChanged = newAssessDate !== undefined
    && (!closure.assessment_date || dayKey(newAssessDate).getTime() !== dayKey(new Date(closure.assessment_date)).getTime());

  Object.assign(closure, patch);
  if (settingReady) {
    closure.marked_ready_by = new Types.ObjectId(userId);
    closure.marked_ready_at = new Date();
    // 2026-08-12 audit (sync S1-5): this unconditionally forced the invoice back to "Ready",
    // so un-ticking and re-ticking "ready for invoice" walked a Raised or even Paid invoice
    // backwards past both the monotonic order in Rule 36 and the approval gate. Only ever
    // create the invoice or lift it off "Not Ready" — never drag a live one back.
    const existing = await Invoice.findOne({ batch: batchId }).select("status").lean<any>();
    if (!existing) {
      await Invoice.create({ batch: batchId, status: "Ready" }); // Rule 35
    } else if (existing.status === "Not Ready") {
      await Invoice.updateOne({ batch: batchId }, { $set: { status: "Ready" } });
    }
  }
  await closure.save();
  if (assessDateChanged) {
    const b = await Batch.findById(batchId).select("code location").lean<any>();
    const when = new Date(closure.assessment_date!).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    // One live alert per batch (same dedup contract as the scheduler's notifications).
    await Notification.findOneAndUpdate(
      { type: "assessment_scheduled", entity_id: closure.batch, status: "New" },
      {
        $set: {
          severity: "info",
          message: `Assessment for ${b?.code ?? "batch"} scheduled on ${when} — inform the candidates.`,
          entity: "Batch", link: `/batches/${batchId}`,
          role_target: alertRoles(["Admin", "Operations", "Location", "Trainer"], b?.location),
          location: b?.location,
        },
        $setOnInsert: { type: "assessment_scheduled", entity_id: closure.batch, status: "New" },
      },
      { upsert: true },
    );
  }
  if (perCandidate) await recomputeClosureAggregates(batchId, userId); // Rule 42: derived wins
  return closure;
}

const INVOICE_ORDER = ["Not Ready", "Ready", "Raised", "Paid"];

export async function updateInvoiceChecked(batchId: string, patch: Record<string, unknown>) {
  const inv = await Invoice.findOne({ batch: batchId });
  if (!inv) throw new HttpError(404, "Invoice not found (mark batch ready for invoice first).");
  const target = patch.status as string | undefined;
  // Rule 36: the invoice status only ever moves one step forward. Previously enforced only
  // by disabled buttons in the UI, so an API caller could jump Ready → Paid.
  if (target && target !== inv.status) {
    const from = INVOICE_ORDER.indexOf(inv.status);
    const to = INVOICE_ORDER.indexOf(target);
    if (to !== from + 1) {
      throw new HttpError(409, `Rule 36: invoice status moves ${INVOICE_ORDER.join(" → ")}; cannot go from ${inv.status} to ${target}.`);
    }
  }
  if (target === "Raised" && !((patch.invoice_no ?? inv.invoice_no) && (patch.raised_on ?? inv.raised_on))) {
    throw new HttpError(400, "Rule 36: Raised requires invoice_no and raised_on.");
  }
  if (target === "Paid" && !(patch.paid_on ?? inv.paid_on)) {
    throw new HttpError(400, "Rule 36: Paid requires paid_on.");
  }
  // QA-1831: a negative receipt is not a receipt. Zero is refused for the same reason Rule 37
  // refuses a zero cost - it silently shrinks a total while looking like an answer. Absent stays
  // legal and means "not recorded yet", which is a different fact from "nothing came".
  if (patch.received_amount !== undefined && patch.received_amount !== null && !(Number(patch.received_amount) > 0)) {
    throw new HttpError(400, "Amount received must be a positive number (leave it blank if nothing has come in yet).");
  }
  // QA-1945, caught by this unit's OWN pin on its first wall. The freeze further down only engages
  // once the invoice has reached Raised, so BEFORE that these two fields were wide open: money could
  // be recorded as RECEIVED against an invoice nobody had issued. The P&L would then show a batch
  // paid against an invoice that does not exist - the precise opposite of what this unit is for.
  // Nothing can be received before it has been billed.
  if ((patch.received_amount !== undefined && patch.received_amount !== null)
      || (patch.receipt_ref !== undefined && patch.receipt_ref !== null && String(patch.receipt_ref) !== "")) {
    const willBe = (target ?? inv.status) as string;
    if (INVOICE_ORDER.indexOf(willBe) < INVOICE_ORDER.indexOf("Raised")) {
      throw new HttpError(409, "Money received cannot be recorded before the invoice is raised.");
    }
  }
  // 2026-08-12 audit (sync S1-6): the money fields stayed freely editable after Raised, and a
  // field-only PATCH carried no status change so it skipped the approval gate entirely — an
  // invoice number or amount could be rewritten after the fact with nothing recording it.
  // They are now frozen once the invoice has left "Ready"; correcting one means moving the
  // invoice back deliberately, which is itself gated and audited.
  // QA-1846 (checker, cycle 3): this was a SECOND, independent copy of the money field list, which
  // made ARCHITECTURE 3.2d's claim that INVOICE_MONEY_FIELDS is "the single statement of what
  // counts as money" untrue at the moment it was written. Two lists of the same four fields is the
  // section-3 disease the unit was quoting while committing it. One list now; this file already
  // imports from lib/permissions.ts, so nothing new is coupled.
  const MONEY_FIELDS = INVOICE_MONEY_FIELDS;
  if (INVOICE_ORDER.indexOf(inv.status) >= INVOICE_ORDER.indexOf("Raised")) {
    const changed = MONEY_FIELDS.filter((f) => {
      if (patch[f] === undefined) return false;
      const before = (inv as any)[f];
      const a = before instanceof Date ? before.toISOString().slice(0, 10) : before ?? null;
      const b = patch[f] instanceof Date ? (patch[f] as Date).toISOString().slice(0, 10) : String(patch[f] ?? "").slice(0, 10) || null;
      return String(a ?? "") !== String(b ?? "");
    });
    // Setting paid_on as part of the Ready→Raised→Paid move itself is legitimate.
    //
    // QA-1831: `received_amount` and `receipt_ref` join that exception, and they need a second
    // clause the others do not. Money received can only ever be recorded AT or AFTER Paid, so a
    // freeze that blocked them would make the two fields unreachable - the field would exist and
    // could never be filled. And because Umesh's D6 allows received < invoiced, a later top-up is
    // a real event: 80k arrives, status goes Paid, the remaining 20k lands next month.
    //
    // The trap to avoid is the one the comment above this records (sync S1-6): a field-only PATCH
    // carries no status change, so it slips past the approval gate in the route, which fires only
    // on `patch.status === "Raised" | "Paid"`. So the exception is keyed on `target`, not on the
    // stored status. Recording a top-up means re-sending `status: "Paid"` on an already-Paid
    // invoice - a no-op to Rule 36's ladder (it only compares when target !== inv.status) and NOT
    // a no-op to the gate, which parks it for a finance approver exactly like the first payment.
    // Money moving is an approved act every time, not only the first time.
    const allowed = target === "Paid" ? ["paid_on", "received_amount", "receipt_ref"] : [];
    const blocked = changed.filter((f) => !allowed.includes(f));
    if (blocked.length) {
      throw new HttpError(409, `Rule 36: ${blocked.join(", ")} cannot be changed once the invoice is ${inv.status}.`);
    }
  }
  assertInvoiceChainPatch(inv, patch, target);
  // Only a CHANGE of party is checked against the active list: a party deactivated later must not block a
  // save (or a parked approval) that leaves the invoice's party as it was.
  if (patch.party !== undefined && patch.party !== null && patch.party !== "" && String(patch.party) !== String(inv.party ?? "")) {
    const party = await Party.findById(patch.party).select("active").lean<any>();
    if (!party || party.active === false) throw new HttpError(400, "That party is not on the active party list (Admin, Master Lists, Parties).");
  }
  Object.assign(inv, patch);
  await inv.save();
  return inv;
}

// invoice-chain (#1-#4, Shubhi + Manish call; goal-00 9 Dec). NSDC judges an invoice we have SENT, so its
// verdict, approval date and the expected payment date are refused until the invoice is Raised. Shubhi's
// words set the two requirements: "Pending hai to reason kya hai" - a No (and a Pending, optionally) carries
// a reason; "approval date" - a Yes carries the date it came. [ASSUMPTION] Paid is NOT gated on a Yes:
// money that arrived is recorded whatever the verdict screen says, and the home counts show the mismatch.
// Blank strings clear a field. Mutates `patch` only to normalise blanks to null.
export function assertInvoiceChainPatch(inv: any, patch: Record<string, unknown>, target?: string) {
  if (patch.party !== undefined && patch.party !== null && patch.party !== "" && (typeof patch.party !== "string" || !Types.ObjectId.isValid(patch.party))) {
    throw new HttpError(400, "That party id is not valid.");
  }
  if (patch.party === "") patch.party = null;
  const NSDC_FIELDS = ["nsdc_status", "nsdc_reason", "nsdc_approved_on", "payment_expected_on"] as const;
  const sent = NSDC_FIELDS.filter((f) => patch[f] !== undefined);
  if (!sent.length) return;
  const willBe = (target ?? inv.status) as string;
  if (INVOICE_ORDER.indexOf(willBe) < INVOICE_ORDER.indexOf("Raised")) {
    throw new HttpError(409, `NSDC's verdict is recorded on an invoice that has been raised; this one is ${inv.status}.`);
  }
  for (const f of NSDC_FIELDS) {
    if (patch[f] === "") patch[f] = null;
    else if (patch[f] != null && typeof patch[f] !== "string") throw new HttpError(400, `${f} must be text.`);
  }
  if (patch.nsdc_status != null && !(NSDC_VERDICT as readonly string[]).includes(String(patch.nsdc_status))) {
    throw new HttpError(400, `NSDC verdict must be one of ${NSDC_VERDICT.join(", ")}.`);
  }
  for (const f of ["nsdc_approved_on", "payment_expected_on"] as const) {
    if (patch[f] != null && Number.isNaN(new Date(String(patch[f])).getTime())) throw new HttpError(400, `${f === "nsdc_approved_on" ? "NSDC approval date" : "Payment expected date"} is not a date.`);
  }
  if (patch.nsdc_reason != null) patch.nsdc_reason = String(patch.nsdc_reason).trim() || null;
  const pick = (f: string) => (patch[f] !== undefined ? patch[f] : inv[f]);
  const verdict = (pick("nsdc_status") as string | null) ?? "Pending";
  if (verdict === "Rejected" && !pick("nsdc_reason")) {
    throw new HttpError(400, "NSDC said No: write the reason, so whoever corrects and resends it knows what to fix.");
  }
  if (verdict === "Approved" && !pick("nsdc_approved_on")) {
    throw new HttpError(400, "NSDC said Yes: enter the date the approval came.");
  }
}

// invoice-chain: where every open invoice is stuck - the four home counts. One query, one definition;
// a raised invoice with no verdict yet (every invoice from before this field) reads as waiting on NSDC.
// [ASSUMPTION] Shubhi's "4 counts" are these four until she defines them.
export async function invoiceChainCounts(batchFilter?: Record<string, unknown>) {
  const rows = await Invoice.find({ status: { $in: ["Ready", "Raised"] }, ...(batchFilter ?? {}) }).select("status nsdc_status").lean<any[]>();
  const counts = { to_raise: 0, nsdc_pending: 0, nsdc_rejected: 0, payment_awaited: 0 };
  for (const r of rows) {
    if (r.status === "Ready") counts.to_raise++;
    else if (r.nsdc_status === "Approved") counts.payment_awaited++;
    else if (r.nsdc_status === "Rejected") counts.nsdc_rejected++;
    else counts.nsdc_pending++;
  }
  return counts;
}

// ============ QA-1828b: is this cost PRE-APPROVED, and can a machine tell? ============
// CEO, 2026-09-05: *"प्री अप्रूव का मतलब ये होता है जैसे कि हमने ऑलरेडी एक अप्रूवल दे रखा है
// प्रिंसिपल को कि ₹50 पर बच्चा… तो उसमें मनीष जी को ज्यादा दिमाग नहीं लगाना है, टिक करना है, आगे
// बढ़ना है।"* — and then the sentence that makes it a RULE rather than a flag: *"अब अगर उसके 29 रह
// गए… तो वो एक बार अप्रूव होनी चाहिए।"*
//
// So `pre_approved` on the head is not permission to skip the queue. It is a CONDITION, and the
// condition is evaluated when the cost is posted. Two cases, and the second is the common one:
//
//   1. The head carries `pre_approved_amount` — a number. That IS machine-checkable: an entry at or
//      under it satisfies the commitment and goes straight to the ledger. Nobody is asked to
//      re-derive arithmetic somebody already agreed to.
//   2. The head carries only `pre_approved_basis` — free text, deliberately so
//      (models/index.ts: *"the CEO's examples are rules, not numbers"*). *"per batch at 30+
//      pass-outs"* cannot be evaluated here without knowing which batch, whose pass-outs, and as of
//      when. So the entry PARKS — but the summary quotes the basis, so the approver ticks against
//      the commitment instead of rediscovering it. That is *"ज्यादा दिमाग नहीं लगाना है, टिक करना
//      है"* implemented honestly, rather than a flag that waves everything through.
//
// The alternative — treating `pre_approved: true` as "no approval needed" — would have been three
// lines and would have shipped the CEO's 29-vs-30 example backwards: the one case he named as
// needing approval is exactly the one it would have skipped.
export type PreApprovalReservation = {
  cost_entry_id: Types.ObjectId;
  state: "Pending" | "Applied" | "Cancelled";
};
export type PreApproval = {
  applied: boolean;
  basis: string | null;
  reason: string;
  reservation?: PreApprovalReservation;
};

// Batch force-delete claims this durable marker before cascading children. Formula reservations
// cannot atomically join a Batch write, so they check it before persisting and again before they
// can apply or park a liability. A missing batch is also a closed fence: never recreate work for a
// batch that has already been physically removed.
export async function assertBatchAcceptingFinanceWork(batchId: unknown) {
  if (!batchId) return;
  if (!Types.ObjectId.isValid(String(batchId))) {
    throw new HttpError(409, "This batch is no longer available for a finance submission.");
  }
  const live = await Batch.collection.findOne(
    { _id: new Types.ObjectId(String(batchId)), deletion_state: { $exists: false } },
    { projection: { _id: 1 } },
  );
  if (!live) {
    throw new HttpError(409, "This batch is being deleted or no longer exists, so no cost can be posted or queued for it.");
  }
}

// A read before a cross-collection insert is only an advisory check: force-delete can complete
// its child cascade in the gap and leave the subsequent CostEntry orphaned.  Every batch-backed
// finance materialisation therefore confirms the same live predicate with a conditional Batch
// write AFTER its own insert.  On loss, its caller removes only the deterministic newborn row.
export async function confirmBatchAcceptingFinanceWork(batchId: unknown) {
  if (!batchId) return;
  if (!Types.ObjectId.isValid(String(batchId))) {
    throw new HttpError(409, "This batch is no longer available for a finance submission.");
  }
  const confirmed = await Batch.collection.updateOne(
    { _id: new Types.ObjectId(String(batchId)), deletion_state: { $exists: false } },
    { $currentDate: { updatedAt: true } },
  );
  if (confirmed.modifiedCount !== 1) {
    throw new HttpError(409, "This batch began deletion while finance work was being materialized. Nothing was left pending.");
  }
}

type CostEntryDraft = Record<string, any> & { _id: Types.ObjectId };
const COST_ENTRY_IMMUTABLE_FIELDS = [
  "_id", "entry_date", "location", "batch", "trainer", "category", "amount",
  "requested_amount", "approval_request", "payment_status", "note", "vendor_payee",
  "voucher_no", "payment_mode", "bill_files", "pre_approved_applied", "pre_approved_basis",
  "pre_approved_unit", "reservation_state", "reservation_expires_at", "reservation_kind",
  "_audit_events", "entered_by", "idempotency_key", "spent_by", "spent_by_name",
] as const;

function stableCostValue(value: unknown): string {
  if (value === undefined) return "<missing>";
  if (value === null) return "<null>";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value && "toHexString" in value) return String(value);
  return JSON.stringify(value);
}

function assertSameCostEntry(
  existing: Record<string, any>,
  expected: CostEntryDraft,
  acceptedReservationStates?: readonly string[],
) {
  const mismatched = COST_ENTRY_IMMUTABLE_FIELDS.filter(
    (field) => field === "reservation_state" && acceptedReservationStates?.includes(String(existing[field]))
      ? false
      : stableCostValue(existing[field]) !== stableCostValue(expected[field]),
  );
  if (mismatched.length) {
    throw new HttpError(409, `A cost entry with this id already exists with different immutable details (${mismatched.join(", ")}). Nothing was retried.`);
  }
}

async function readBackCostEntry(expected: CostEntryDraft, acceptedReservationStates?: readonly string[]) {
  const existing = await CostEntry.collection.findOne({ _id: expected._id });
  if (!existing) return null;
  assertSameCostEntry(existing as any, expected, acceptedReservationStates);
  return (CostEntry as any).hydrate(existing);
}

// One checked-create for every route that materialises a liability. The id is allocated by the
// caller before the write. If Mongo reports an error after an ambiguous acknowledgement, the exact
// row is accepted only when its FULL immutable business payload and actor match; an id collision
// with different money/context fails closed.
export async function createCostEntryIdempotently(
  entry: CostEntryDraft,
  options: { simulateAmbiguousAfterCreate?: boolean; acceptedReservationStates?: readonly string[] } = {},
) {
  try {
    const created = await CostEntry.create(entry);
    if (options.simulateAmbiguousAfterCreate) {
      throw new Error("test-only ambiguous CostEntry acknowledgement");
    }
    return created;
  } catch (error) {
    const existing = await readBackCostEntry(entry, options.acceptedReservationStates);
    if (existing) return existing;
    throw error;
  }
}

export async function createBatchScopedCostEntryIdempotently(
  entry: CostEntryDraft,
  options: { simulateAmbiguousAfterCreate?: boolean; acceptedReservationStates?: readonly string[]; pauseAfterCreateMs?: number } = {},
) {
  if (!entry.batch) return createCostEntryIdempotently(entry, options);
  await assertBatchAcceptingFinanceWork(entry.batch);
  const created = await createCostEntryIdempotently(entry, options);
  if (options.pauseAfterCreateMs) {
    await new Promise((resolve) => setTimeout(resolve, options.pauseAfterCreateMs));
  }
  try {
    await confirmBatchAcceptingFinanceWork(entry.batch);
  } catch (error) {
    // The id is supplied by the writer (or an ApprovalRequest replay), so this cannot erase a
    // neighbour's cost.  A concurrent cascade may already have removed it; either outcome is the
    // intended no-orphan result.
    await CostEntry.collection.deleteOne({ _id: entry._id, batch: new Types.ObjectId(String(entry.batch)) });
    throw error;
  }
  return created;
}

// ---------------------------------------------------------------------------------------------
// mtg-a3 R7 (Umesh, 2026-10-06 meeting): a cost POST carries a client-generated idempotency key, so
// a double click, a retry after a dropped response, or two tabs cannot post the same cost twice.
// Manish's existing duplicates came exactly from this. The key is stored as "<user id>:<key>" - the
// scope is part of the stored value, so one user's key can never match another user's POST - on the
// created CostEntry (direct / pre-approved / finished-batch recording) or, when the POST parks, on
// the ApprovalRequest. Both carry a unique sparse index, so the race is decided by the database,
// not by a read-then-write.
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,100}$/;

export function scopedIdempotencyKey(userId: unknown, raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const key = String(raw).trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new HttpError(400, "That request key is not valid. Reload the page and try again.");
  }
  return `${String(userId)}:${key}`;
}

export function isIdempotencyKeyCollision(error: any): boolean {
  if (error?.code !== 11000) return false;
  const pattern = error?.keyPattern ?? error?.writeErrors?.[0]?.err?.keyPattern ?? {};
  return "idempotency_key" in pattern || /idempotency_key/.test(String(error?.message ?? ""));
}

export type SettledCostPost = { status: 201; item: any } | { status: 202; item: any };
export type PriorCostPost = SettledCostPost | { status: "in-flight" } | null;

// The FIRST result for a key, if there is one. `in-flight` means a hidden Formula reservation still
// holds the key: the first POST has not finished deciding yet.
export async function findPriorCostPost(scopedKey: string): Promise<PriorCostPost> {
  // Schema middleware hides reservation rows from this find, so a hit is a real ledger row.
  const entry = await CostEntry.findOne({ idempotency_key: scopedKey });
  if (entry) return { status: 201, item: entry };
  const request = await ApprovalRequest.findOne({ idempotency_key: scopedKey }).lean<any>();
  if (request) return { status: 202, item: request };
  // A hidden Formula reservation is "in flight" only while it is live: Pending AND not past its
  // expiry. A Pending row whose expiry has passed is an orphan (its poster died), so it must not
  // park a retry behind a 409 for ever - cancel it (compare-and-set, freeing the key) and say "no
  // prior result". A soft-deleted row is not a result either.
  const reserved: any = await CostEntry.collection.findOne(
    { idempotency_key: scopedKey, deletion_state: { $exists: false } },
    { projection: { _id: 1, reservation_state: 1, reservation_expires_at: 1 } },
  );
  if (!reserved) return null;
  const now = new Date();
  if (reserved.reservation_state === "Pending") {
    if (reserved.reservation_expires_at && new Date(reserved.reservation_expires_at) > now) return { status: "in-flight" };
    await CostEntry.collection.updateOne(
      { _id: reserved._id, reservation_state: "Pending", reservation_expires_at: { $lte: now } },
      { $set: { reservation_state: "Cancelled", reservation_cancel_reason: "expired", updatedAt: now }, $unset: { reservation_expires_at: "", idempotency_key: "" } },
    );
    return null;
  }
  return null;
}

// A concurrent duplicate lost the unique-index race: wait (bounded) for the winner to finish and
// return ITS result. Never create anything here.
export async function awaitPriorCostPost(scopedKey: string, waitMs = 10_000): Promise<SettledCostPost> {
  const until = Date.now() + waitMs;
  for (;;) {
    const prior = await findPriorCostPost(scopedKey);
    if (prior && prior.status !== "in-flight") return prior;
    if (Date.now() >= until) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new HttpError(409, "Your first attempt at this entry is still being processed. Wait a few seconds and check the register before submitting it again.");
}

export async function assertActiveCostCategory(categoryId: unknown, options: { requireApproved?: boolean } = {}): Promise<{ [key: string]: any; approvalNeeded: boolean }> {
  if (!categoryId) throw new HttpError(400, "A cost head is required.");
  // mtg-b2 R6: the head is chosen from the master list, so it arrives as that list's id. A typed
  // word (or a half id) used to reach `new ObjectId()` and answer 500; it is now a plain refusal -
  // a free-typed string can never post a cost, the only way to name a head is the new-head box.
  if (!/^[0-9a-f]{24}$/i.test(String(categoryId))) throw new HttpError(400, "Choose a cost head from the list.");
  // Raw read is intentional: a staged head is hidden by schema middleware, but the write guard
  // must distinguish it from a missing row and refuse it explicitly.
  const category = await CostCategory.collection.findOne(
    { _id: new Types.ObjectId(String(categoryId)) },
    { projection: { _id: 1, name: 1, active: 1, staged_by_approval: 1, approval_status: 1, parent: 1 } },
  );
  if (!category) throw new HttpError(400, "That cost head does not exist.");
  if (category.active === false || category.staged_by_approval) {
    throw new HttpError(409, `"${category.name}" is inactive or still being approved, so new costs cannot be filed under it.`);
  }
  const parent = category.parent
    ? await CostCategory.collection.findOne({ _id: category.parent }, { projection: { name: 1, active: 1, staged_by_approval: 1, approval_status: 1 } })
    : null;
  if (category.parent && (!parent || parent.active === false || parent.staged_by_approval)) {
    throw new HttpError(409, "This subhead's parent is missing or inactive. Choose an active head and subhead.");
  }
  const approvalNeeded = [category, parent].some((c) => c && ["Pending", "Rejected"].includes(String(c.approval_status)));
  if (options.requireApproved && approvalNeeded) {
    throw new HttpError(409, "This cost head or its parent is not approved. A different finance approver must approve the head before this cost can be posted.");
  }
  return { ...category, approvalNeeded };
}

async function persistFormulaReservation(
  entry: CostEntryDraft,
  options: { simulateAmbiguousAfterCreate?: boolean } = {},
) {
  // Raw insertion is required so schema read middleware cannot hide the row from its own writer,
  // but raw must not mean unvalidated: reject enum/cast/required failures before any reservation
  // becomes durable.
  // Canonicalize absent optional values before crossing the native-driver boundary. The driver
  // may otherwise persist `undefined` as null while Mongoose omits it, making an ambiguous-write
  // read-back reject the writer's own otherwise-identical payload.
  const durableEntry = Object.fromEntries(
    Object.entries(entry).filter(([, value]) => value !== undefined),
  ) as CostEntryDraft;
  const validationError = new CostEntry(durableEntry).validateSync();
  if (validationError) throw validationError;
  const now = new Date();
  try {
    await CostEntry.collection.insertOne({ ...durableEntry, createdAt: now, updatedAt: now });
    if (options.simulateAmbiguousAfterCreate) {
      throw new Error("test-only ambiguous formula-reservation acknowledgement");
    }
  } catch (error) {
    const existing = await readBackCostEntry(durableEntry);
    if (!existing) throw error;
  }
  if (durableEntry.batch) {
    try {
      await confirmBatchAcceptingFinanceWork(durableEntry.batch);
    } catch (error) {
      await CostEntry.collection.deleteOne({
        _id: durableEntry._id,
        batch: new Types.ObjectId(String(durableEntry.batch)),
        reservation_kind: "Formula",
      });
      throw error;
    }
  }
}

async function cancelFormulaReservation(reservation: PreApprovalReservation, reason: string) {
  const collection: any = CostEntry.collection;
  const cancelled = await collection.updateOne(
    { _id: reservation.cost_entry_id, reservation_state: "Pending" },
    {
      $set: { reservation_state: "Cancelled", reservation_cancel_reason: reason, updatedAt: new Date() },
      // mtg-a3 R7: a cancelled fencing row is not a result, so it must free the POST's key - the
      // entry that follows (an approval request, or a direct row under a fresh id) carries it.
      $unset: { reservation_expires_at: "", idempotency_key: "" },
    },
  );
  if (cancelled.modifiedCount === 1) {
    reservation.state = "Cancelled";
    return;
  }
  const current = await collection.findOne({ _id: reservation.cost_entry_id }, { projection: { reservation_state: 1 } });
  if (current?.reservation_state === "Cancelled") {
    reservation.state = "Cancelled";
    return;
  }
  throw new HttpError(409, "The pre-approval reservation changed while it was being cancelled. It was not posted or queued; retry after refreshing.");
}

export async function evaluatePreApproval(
  categoryId: unknown,
  amount: number,
  context: {
    batch?: unknown;
    reservation?: {
      entry: CostEntryDraft;
      expiresInMs?: number;
      pauseAfterPersistMs?: number;
      waitForBatchDeletionFenceMs?: number;
      simulateAmbiguousAfterCreate?: boolean;
    };
  } = {},
): Promise<PreApproval> {
  const categoryState = categoryId ? await assertActiveCostCategory(categoryId) : null;
  if (categoryState?.approvalNeeded) {
    return { applied: false, basis: null, reason: "The cost head or its parent is not approved; no pre-approved cap or reservation applies." };
  }
  const cat = categoryId
    ? await CostCategory.findById(categoryId).select("name parent pre_approved pre_approved_amount pre_approved_basis pre_approved_unit pre_approved_min_billable approval_status").lean<any>()
    : null;
  if (!cat) return { applied: false, basis: null, reason: "no cost head on the entry" };

  // QA-1976 (checker, cycle 1) — INHERITANCE REMOVED, and it was a money hole I argued myself into.
  //
  // This used to fall back to the parent head, on the reasoning that "a commitment is made about a
  // kind of spending, and which level somebody recorded it at is bookkeeping, not meaning". That
  // sentence is pleasant and it is wrong in the direction that costs money: the checker posted
  // **90,000 unapproved** from an Operations account, under a subhead carrying no marker at all,
  // because its parent head was capped at 100000. Every subhead drew the FULL parent cap, and per
  // entry rather than cumulatively — so the cap bounded nothing at all.
  //
  // Only the category the entry actually names counts now. That is strictly the safer reading and it
  // weakens nothing: a head that genuinely should pre-approve its children can say so on each of
  // them, which is more typing and no ambiguity.
  //
  // Whether inheritance SHOULD exist is a contract question, not a code one — allowing it would
  // weaken a money control, which is a CRITICAL-class amendment and Umesh's call, decided away from
  // any pending verdict. Raised with him rather than settled here.
  const src = cat.pre_approved ? cat : null;
  if (!src) {
    return {
      applied: false, basis: null,
      reason: cat.parent
        ? `"${cat.name}" is not marked pre-approved (a marker on its parent head does NOT carry down)`
        : `"${cat.name}" is not marked pre-approved`,
    };
  }

  // Umesh, 2026-10-07 (qa/feedback-inbox.md, "Pending head pe auto-approve band"): a cap is a
  // commitment somebody agreed to, and a head nobody has signed off yet carries no agreement. Since
  // the 2026-10-06 ~22:00 decision every new head - an Admin's included - starts Pending, and the
  // master list lets its creator set pre_approved_* in the same request, so without this the creator
  // alone could open a no-queue money door before the second finance person ever looked. While the
  // head is Pending or Rejected nothing auto-posts and no Formula reservation is taken: the entry goes
  // to the normal cost.post queue like any head without a cap. Approved, or no flag at all (a head
  // written before 2026-10-06, which reads as approved), behaves exactly as before.
  if (src.approval_status === "Pending" || src.approval_status === "Rejected") {
    return {
      // basis null: the parked request's summary must not say "pre-approved basis" for a cap that was
      // deliberately ignored (senior review, 2026-10-07).
      applied: false, basis: null,
      reason: src.approval_status === "Pending"
        ? `"${src.name}" is a new head that is not approved yet, so its pre-approved cap does not apply until a second finance approver signs it off`
        : `"${src.name}" was rejected as a head, so its pre-approved cap does not apply`,
    };
  }

  const basis: string | null = src.pre_approved_basis ?? null;
  const cap: number | null = typeof src.pre_approved_amount === "number" ? src.pre_approved_amount : null;
  const unit = src.pre_approved_unit ?? "Fixed amount";

  if (cap === null) {
    return {
      applied: false, basis,
      reason: basis
        ? `pre-approved on "${src.name}", but the basis is a rule this system cannot check by itself: ${basis}`
        : `"${src.name}" is marked pre-approved but carries neither an amount nor a basis, so there is nothing to check it against`,
    };
  }
  if (unit === "Per billable passed") {
    let reservation: PreApprovalReservation | undefined;
    if (context.reservation) {
      await assertBatchAcceptingFinanceWork(context.batch);
      const expiresAt = new Date(Date.now() + Math.max(50, context.reservation.expiresInMs ?? 60_000));
      const pendingEntry: CostEntryDraft = {
        ...context.reservation.entry,
        pre_approved_applied: false,
        pre_approved_basis: basis ?? undefined,
        pre_approved_unit: "Per billable passed",
        reservation_state: "Pending",
        reservation_kind: "Formula",
        reservation_expires_at: expiresAt,
      };
      await persistFormulaReservation(pendingEntry, {
        simulateAmbiguousAfterCreate: context.reservation.simulateAmbiguousAfterCreate,
      });
      reservation = { cost_entry_id: pendingEntry._id, state: "Pending" };
      if (context.reservation.pauseAfterPersistMs) {
        await new Promise((resolve) => setTimeout(resolve, context.reservation!.pauseAfterPersistMs));
      }
      // Test-only deterministic interleaving: the E2E waits until the Pending row exists, starts
      // the real force-delete, then lets this owner observe its durable fence. Production never
      // supplies this option and has no polling path.
      if (context.reservation.waitForBatchDeletionFenceMs) {
        const until = Date.now() + context.reservation.waitForBatchDeletionFenceMs;
        while (Date.now() < until) {
          const batch = await Batch.collection.findOne(
            { _id: new Types.ObjectId(String(context.batch)) },
            { projection: { deletion_state: 1 } },
          );
          if (!batch || batch.deletion_state) break;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      }
    }

    const cancelled = async (reason: string): Promise<PreApproval> => {
      if (reservation) await cancelFormulaReservation(reservation, reason);
      return { applied: false, basis, reason, ...(reservation ? { reservation } : {}) };
    };

    // The write above may have raced the deletion claim. Stop before either the direct
    // Pending->Applied transition or the later approval queue; the force-delete cascade owns any
    // row already present and a caller must never leave a post-delete orphan behind it.
    await assertBatchAcceptingFinanceWork(context.batch);

    if (!context.batch) {
      return cancelled(`pre-approved on "${src.name}" at ${cap} per billable passed, but this entry has no batch whose result can be checked`);
    }
    const closure = await Closure.findOne({ batch: context.batch }).select("billable_passed passed").lean<any>();
    const billable = typeof closure?.billable_passed === "number"
      ? closure.billable_passed
      : typeof closure?.passed === "number" ? closure.passed : null;
    if (billable === null) {
      return cancelled(`pre-approved on "${src.name}" at ${cap} per billable passed, but the batch has no recorded closure result yet`);
    }
    const minimum = typeof src.pre_approved_min_billable === "number" ? src.pre_approved_min_billable : 0;
    if (billable < minimum) {
      return cancelled(`the batch has ${billable} billable passed; this commitment starts at ${minimum}`);
    }
    const totalCap = cap * billable;
    const collection: any = CostEntry.collection;
    const now = new Date();
    // Recovery is a compare-and-swap on Pending. Once an expired zombie is Cancelled, its later
    // Pending->Applied CAS cannot succeed. No owner may resurrect a stale row.
    await collection.updateMany(
      {
        category: src._id,
        batch: new Types.ObjectId(String(context.batch)),
        reservation_kind: "Formula",
        reservation_state: "Pending",
        reservation_expires_at: { $lte: now },
      },
      {
        $set: { reservation_state: "Cancelled", reservation_cancel_reason: "expired", updatedAt: now },
        $unset: { reservation_expires_at: "", idempotency_key: "" }, // mtg-a3 R7: free the key
      },
    );

    // Deterministic ObjectId ordering is the fence: every writer counts all Applied liabilities
    // plus earlier Pending reservations. A later writer may finish first, but the earlier writer
    // will then count that Applied row; both cannot spend the same remainder.
    const prior = await collection.find({
      batch: new Types.ObjectId(String(context.batch)),
      category: src._id,
      $or: [
        {
          pre_approved_applied: true,
          $or: [
            { reservation_state: "Applied" },
            { reservation_state: { $exists: false } },
          ],
        },
        ...(reservation ? [{
          reservation_kind: "Formula",
          reservation_state: "Pending",
          _id: { $lt: reservation.cost_entry_id },
        }] : []),
      ],
    }, { projection: { amount: 1 } }).toArray();
    const committed = prior.reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0);
    const available = Math.max(0, totalCap - committed);
    if (Number(amount) <= available) {
      if (reservation) {
        await assertBatchAcceptingFinanceWork(context.batch);
        let applied;
        try {
          applied = await collection.updateOne(
            {
              _id: reservation.cost_entry_id,
              reservation_state: "Pending",
              reservation_expires_at: { $gt: new Date() },
            },
            {
              $set: { reservation_state: "Applied", pre_approved_applied: true, updatedAt: new Date() },
              $unset: { reservation_expires_at: "" },
            },
          );
        } catch (error) {
          const current = await collection.findOne({ _id: reservation.cost_entry_id }, { projection: { reservation_state: 1 } });
          if (current?.reservation_state !== "Applied") throw error;
          applied = { modifiedCount: 1 };
        }
        if (applied.modifiedCount !== 1) {
          const current = await collection.findOne({ _id: reservation.cost_entry_id }, { projection: { reservation_state: 1 } });
          if (current?.reservation_state !== "Applied") {
            throw new HttpError(409, "This pre-approval reservation expired before it could be applied. Its hidden row was cancelled; retry the submission.");
          }
        }
        reservation.state = "Applied";
      }
      return {
        applied: true, basis,
        reason: `within ${cap} × ${billable} billable passed = ${totalCap} on "${src.name}" (${committed} already used)`,
        ...(reservation ? { reservation } : {}),
      };
    }
    return cancelled(`above the remaining pre-approved amount ${available} (${cap} × ${billable} = ${totalCap}; ${committed} already used) on "${src.name}"`);
  }
  if (Number(amount) <= cap) {
    return { applied: true, basis, reason: `within the pre-approved ${cap} on "${src.name}"${basis ? ` (${basis})` : ""}` };
  }
  return {
    applied: false, basis,
    reason: `above the pre-approved ${cap} on "${src.name}"${basis ? ` (${basis})` : ""}`,
  };
}


// Rule 37
export function assertCostEntryValid(e: { location?: unknown; batch?: unknown; trainer?: unknown; amount?: unknown }) {
  if (!e.location && !e.batch && !e.trainer) {
    throw new HttpError(400, "Rule 37: cost entry needs at least a location, batch, or trainer.");
  }
  // 2026-08-13 (eval sweep): a negative or zero amount was accepted and silently shrank the
  // totals. Money entered here feeds the invoice conversation — refuse what cannot be spent.
  if (!(Number(e.amount) > 0)) {
    throw new HttpError(400, "Rule 37: amount must be a positive number.");
  }
}

// -352: the checks a cost entry's INPUT must pass, wherever it comes from. Moved here (not copied) out of
// POST /api/costs (postCostEntry) so the same rules guard the raiser's edit of their own pending request
// (editPendingCostRequest, lib/approvals.ts). Order and wording are exactly the POST's: Rule 37, the
// description, the payment-mode enum (QA-2450: first, before any write), then every supplied dimension's scope.
export async function validateCostEntryInput(user: SessionUser, body: Record<string, any>, opts: { selfRequestId?: unknown } = {}) {
  assertCostEntryValid(body); // Rule 37
  // QA-1828b: the description is the CEO's, not an optional note.
  if (!String(body.note ?? "").trim()) {
    throw new HttpError(400, "Say what this cost was for — the description is what makes it answerable later.");
  }
  // QA-2450: the enum is checked before anything is written, so a value the schema would refuse on replay
  // can never park a request nobody is able to approve.
  if (body.payment_mode && !COST_PAYMENT_MODE.includes(String(body.payment_mode) as never)) {
    throw new HttpError(400, "Choose how this payment was made.");
  }
  // Cost entry is intentionally wider than finance visibility, but a granted form must never become a
  // foreign-centre write door: every dimension the caller supplied is checked against their scope.
  if (body.location) assertLocationInScope(user, String(body.location));
  if (body.batch) await assertBatchInScope(user, String(body.batch));
  if (body.trainer) await assertTrainerInScope(user, String(body.trainer));
  // -353 / #11: the bill, REQUIRED (1 to COST_BILL_MAX). Normalised in place to a clean list so what parks is what
  // was checked. Both doors (POST /api/costs and the raiser's edit of a waiting entry) come through here, for every
  // role. System-made rows (the auto TOT cost, the replay on approval) do not, so they are unaffected.
  const bills = await validateBillFiles(user, body.bill_files, opts.selfRequestId);
  if (!bills.length) throw new HttpError(400, COST_BILL_REQUIRED);
  body.bill_files = bills;
  await normaliseSpentBy(body);
}

// #10 (Shubhi ma'am 7 Dec; Umesh 8 Dec): who SPENT the money, apart from who entered it (entered_by, "Requested by").
// REQUIRED, through the same two doors as the bill. The form sends ONE of: `spent_by` = an active ERP user's id, or
// `spent_by_other` = a typed name (the person has no login). Normalised in place to what is stored and parked:
// `spent_by` (the id, or nothing) and `spent_by_name` (the user's name at that moment, or the typed name, spaces
// tidied). `spent_by_other` never travels further, and a `spent_by_name` sent by a client is never trusted.
async function normaliseSpentBy(body: Record<string, any>) {
  const id = typeof body.spent_by === "string" ? body.spent_by.trim() : body.spent_by == null ? "" : "?";
  const other = typeof body.spent_by_other === "string" ? body.spent_by_other.replace(/\s+/g, " ").trim() : body.spent_by_other == null ? "" : "?";
  delete body.spent_by_other;
  delete body.spent_by_name;
  if (id && other) throw new HttpError(400, "Pick the person who spent it, or choose Other and type a name - not both.");
  if (id) {
    if (!Types.ObjectId.isValid(id) || !/^[0-9a-f]{24}$/i.test(id)) throw new HttpError(400, "Choose who spent this money from the list.");
    const person = await User.findOne({ _id: new Types.ObjectId(id), active: { $ne: false } }).select("name").lean<any>();
    if (!person) throw new HttpError(400, "That person is not an active ERP user. Choose someone from the list, or choose Other and type the name.");
    body.spent_by = id;
    // Capped like a typed name: the schema allows COST_SPENT_BY_NAME_MAX, and a longer user name must not 500 the insert.
    body.spent_by_name = (String(person.name ?? "").trim() || "Unnamed user").slice(0, COST_SPENT_BY_NAME_MAX);
    return;
  }
  delete body.spent_by;
  if (!other) throw new HttpError(400, COST_SPENT_BY_REQUIRED);
  if (other === "?" || other.length < 2 || other.length > COST_SPENT_BY_NAME_MAX) {
    throw new HttpError(400, `Type the name of the person who spent it (2 to ${COST_SPENT_BY_NAME_MAX} characters).`);
  }
  body.spent_by_name = other;
}

// #10: one key per spender for the ledger / register filter and the per-person total. An ERP user is keyed by id (so a
// later rename does not split their spend); a typed name by the name, case-blind; an entry from before #10 is "none".
export function costSpenderKey(e: { spent_by?: unknown; spent_by_name?: unknown }): string {
  const by: any = e?.spent_by;
  const id = by && typeof by === "object" && "_id" in by ? by._id : by;
  if (id) return `u:${String(id)}`;
  const name = String(e?.spent_by_name ?? "").trim();
  return name ? `n:${name.toLowerCase()}` : "none";
}
export function costSpenderOptions(entries: any[]): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const e of entries) {
    const k = costSpenderKey(e);
    if (k !== "none" && !seen.has(k)) seen.set(k, String(e.spent_by_name ?? "").trim() || "Unnamed user");
  }
  return [
    ...[...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    { value: "none", label: COST_SPENT_BY_NONE },
  ];
}
export function filterCostsBySpender<T extends Record<string, any>>(entries: T[], spentBy?: string): T[] {
  if (!spentBy) return entries;
  // Case-blind like the check in parseCostFilters: "NONE" or an upper-case id means the same spender.
  const want = /^n:/i.test(spentBy) ? `n:${spentBy.slice(2).trim().toLowerCase()}` : spentBy.toLowerCase();
  return entries.filter((e) => costSpenderKey(e) === want);
}

// -353 (Umesh, 12 Nov): a cost entry's bill - photo or PDF - attached only BEFORE approval.
// #11 (Shubhi ma'am's 7 Dec requirement; Umesh 8 Dec: every role, Admin and Finance included): the bill is now
// MANDATORY on a new cost entry, and at most COST_BILL_MAX (3, was 5). Entries already waiting without one can still
// be decided; editing one means adding a bill. Approved ledger rows are not touched.
// Each must be one of OUR stored files (the URL /api/upload returned), ready, uploaded by the person
// entering the cost (a guessed name of someone else's file is refused), and not already on another cost entry or
// on another waiting request. `selfRequestId` lets the raiser's edit of a waiting request keep its own bills.
export const COST_BILL_EXT = ["pdf", "jpg", "jpeg", "png", "webp", "heic", "heif"] as const;
const BILL_URL = new RegExp(`^${BASE_PATH}/api/files/([a-f0-9]{32}[.](?:${COST_BILL_EXT.join("|")}))$`);
export async function validateBillFiles(user: SessionUser, raw: unknown, selfRequestId?: unknown): Promise<string[]> {
  if (raw === undefined || raw === null || raw === "") return [];
  if (!Array.isArray(raw)) throw new HttpError(400, "The bill must be a list of uploaded files.");
  const urls = [...new Set(raw.map((u) => String(u ?? "").trim()).filter(Boolean))];
  if (urls.length > COST_BILL_MAX) throw new HttpError(400, `Attach at most ${COST_BILL_MAX} bill files to one cost entry.`);
  if (!urls.length) return [];
  const names = urls.map((u) => {
    const m = BILL_URL.exec(u);
    if (!m) throw new HttpError(400, "A bill must be a photo or PDF uploaded here (PDF, JPG, PNG, WEBP or HEIC).");
    return m[1];
  });
  const rows = await StoredFile.find({ name: { $in: names } }).select("name status uploaded_by").lean<any[]>();
  for (const n of names) {
    const r = rows.find((x) => x.name === n);
    if (!r || r.status !== "ready") throw new HttpError(400, "A bill file was not found or did not finish uploading. Upload it again.");
    if (String(r.uploaded_by ?? "") !== String(user.id)) throw new HttpError(400, "Attach a bill you uploaded yourself.");
  }
  const onCost = await CostEntry.collection.findOne({ bill_files: { $in: urls } }, { projection: { _id: 1 } });
  const self = selfRequestId && Types.ObjectId.isValid(String(selfRequestId)) ? new Types.ObjectId(String(selfRequestId)) : null;
  const onRequest = await ApprovalRequest.collection.findOne(
    { status: { $in: ["Pending", "Applying"] }, "payload.bill_files": { $in: urls }, ...(self ? { _id: { $ne: self } } : {}) },
    { projection: { _id: 1 } },
  );
  if (onCost || onRequest) throw new HttpError(400, "That bill is already attached to another cost entry. Upload this entry's own bill.");
  return urls;
}

// -352: the head a cost is FILED under must be active, and never the bare Other/Misc head (Umesh,
// 2026-10-06 ~22:00, "Others needs a name"). Shared by POST /api/costs and editPendingCostRequest.
export async function assertFilableCostHead(category: unknown) {
  const filedUnder = await assertActiveCostCategory(category);
  if (isBareOtherHeadName(filedUnder.name)) throw new HttpError(400, OTHER_HEAD_NEEDS_NAME);
  return filedUnder;
}

// ---------- Candidate eligibility (2026-08-11 meeting) ----------
// "Age 18 से 40 के बीच… 10th pass नहीं है तो ineligible… पिछले 6 महीने में training ले रखी
// है तो ineligible।" All thresholds live in Defaults. Advisory on assignment (eligibility
// flips month to month as the cooldown lapses), hard information for the operator either way.
export function candidateEligibility(
  c: { dob?: Date | string | null; education?: string | null; last_training_date?: Date | string | null },
  defaults: { min_age: number; max_age: number; training_cooldown_months: number },
  asOf: Date = new Date(),
): { eligible: boolean; reasons: string[]; unknown: string[] } {
  const reasons: string[] = [];
  const unknown: string[] = [];

  if (c.dob) {
    const dob = new Date(c.dob);
    let age = asOf.getFullYear() - dob.getFullYear();
    const m = asOf.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && asOf.getDate() < dob.getDate())) age--;
    if (age < defaults.min_age) reasons.push(`Age ${age} is below ${defaults.min_age}`);
    if (age > defaults.max_age) reasons.push(`Age ${age} is above ${defaults.max_age}`);
  } else unknown.push("Date of birth not recorded");

  if (c.education) {
    if (c.education === "Below 10th") reasons.push("Not 10th pass");
  } else unknown.push("Education not recorded");

  if (c.last_training_date) {
    const eligibleFrom = new Date(c.last_training_date);
    eligibleFrom.setMonth(eligibleFrom.getMonth() + defaults.training_cooldown_months);
    if (eligibleFrom > asOf) {
      reasons.push(`Trained within the last ${defaults.training_cooldown_months} months — eligible from ${eligibleFrom.toLocaleDateString("en-IN")}`);
    }
  } // absence of a last-training date is the normal case, not an unknown

  return { eligible: reasons.length === 0, reasons, unknown };
}

// -342 (Umesh 2026-11-03): "where this person stands" is read off their LATEST SEAT. That is the seat that
// holds them now; otherwise the most recently joined one (a dropped or released seat). If that seat has no
// decided result the answer is null - an older batch's Pass or Fail is history (admin History shows it), not
// the person's current state. ONE function for enrichCandidateRows and the candidate drop route, which used
// to run their own "latest result of any batch" queries. "Pending" is not a result.
export async function latestSeatByCandidate(candidateIds: unknown[]): Promise<Map<string, any>> {
  const latest = new Map<string, any>();
  const ids = [...new Set(candidateIds.map(String))];
  if (!ids.length) return latest;
  const seats = await BatchMember.find({ candidate: { $in: ids } })
    .select("candidate batch joined_on left_on released_on createdAt").lean<any[]>();
  // a seat with no joined_on falls back to createdAt, so the order never depends on read order (review)
  const t = (s: any) => +new Date(s.joined_on ?? s.createdAt ?? 0) || 0;
  for (const s of seats) {
    const k = String(s.candidate), cur = latest.get(k);
    const holds = !s.left_on && !s.released_on, curHolds = cur && !cur.left_on && !cur.released_on;
    const newer = !cur || (holds && !curHolds)
      || (holds === !!curHolds && (t(s) > t(cur) || (t(s) === t(cur) && (+new Date(s.createdAt) > +new Date(cur.createdAt)
        || (+new Date(s.createdAt) === +new Date(cur.createdAt) && String(s._id) > String(cur._id))))));
    if (newer) latest.set(k, s);
  }
  return latest;
}
// -349: the latest re-enrolment wait per candidate across ALL their finished seats (the strictest wins), for
// addMemberChecked's refusal and the candidate rows' `eligible_from`. The rule itself is reenrolEligibleFrom
// (candidate-journey.ts); this only reads the seats, their results and their batches' status.
export type ReenrolHold = { from: Date; why: "certified" | "failed"; on: Date; months: number };
export async function reenrolHoldsByCandidate(candidateIds: unknown[]): Promise<Map<string, ReenrolHold>> {
  const out = new Map<string, ReenrolHold>();
  const ids = [...new Set(candidateIds.map(String))];
  if (!ids.length) return out;
  const results = await CandidateResult.find({ candidate: { $in: ids }, result: { $in: ["Pass", "Fail"] } })
    .select("candidate batch result certificate_date assessed_on").lean<any[]>();
  if (!results.length) return out;
  const months = Number((await getDefaults()).training_cooldown_months ?? 6);
  const batchIds = [...new Set(results.map((r) => String(r.batch)))];
  const [seats, batches] = await Promise.all([
    BatchMember.find({ candidate: { $in: ids }, batch: { $in: batchIds } }).select("candidate batch left_on released_on").lean<any[]>(),
    Batch.find({ _id: { $in: batchIds } }).select("status").lean<any[]>(),
  ]);
  const seatOf = new Map(seats.map((m) => [`${m.candidate}|${m.batch}`, m]));
  const statusOf = new Map(batches.map((b) => [String(b._id), String(b.status)]));
  for (const r of results) {
    const seat = seatOf.get(`${r.candidate}|${r.batch}`);
    if (!seat) continue; // a result with no seat is orphaned history, not a reason to hold a person
    const h = reenrolEligibleFrom({
      result: r.result, certificate_date: r.certificate_date, assessed_on: r.assessed_on,
      released_on: seat.released_on, left_on: seat.left_on, batch_status: statusOf.get(String(r.batch)),
    }, months);
    if (!h) continue;
    const k = String(r.candidate), cur = out.get(k);
    if (!cur || h.from > cur.from) out.set(k, { ...h, months });
  }
  return out;
}
export function reenrolRefusal(cand: { name?: string | null; phone?: string | null; sidh_candidate_id?: string | null } | null | undefined, h: ReenrolHold): string {
  return `${personLabel(cand ?? {}) || "This candidate"} can join a new batch only from ${fmtDay(h.from)}: ` +
    `${h.why === "certified" ? "certified" : "failed the assessment"} on ${fmtDay(h.on)}, and a student waits ${h.months} months after that ` +
    `before joining any batch (Admin, Defaults, Training cooldown).`;
}
export async function latestSeatResultByCandidate(candidateIds: unknown[], seats?: Map<string, any>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const latest = seats ?? await latestSeatByCandidate(candidateIds);
  if (!latest.size) return out;
  const results = await CandidateResult.find({ candidate: { $in: [...latest.keys()] }, result: { $ne: "Pending" } })
    .select("candidate batch result").lean<any[]>();
  const byPair = new Map(results.map((r) => [`${r.candidate}|${r.batch}`, String(r.result)]));
  for (const [k, s] of latest) {
    const r = byPair.get(`${k}|${s.batch}`);
    if (r) out.set(k, r);
  }
  return out;
}

// The candidate row the Candidates SCREEN shows: eligibility computed on read (never stored - it
// flips on its own as the cooldown lapses), the active batch attached so the list shows the real
// programme, and the latest recorded assessment. It lived inline in api/candidates/route.ts as
// `mapItems`; R8's Excel door (api/candidates/export) needs the very same shape, and a second copy
// is how an export comes to disagree with the table it was downloaded from (ARCHITECTURE.md 1.4 -
// the screen and its export read ONE function). Both doors now call this.
export async function enrichCandidateRows(items: any[]): Promise<any[]> {
  const defaults = await getDefaults();
  const members = await BatchMember.find({ candidate: { $in: items.map((c) => c._id) }, ...HOLDS_PERSON })
    .select("candidate batch")
    .populate({ path: "batch", select: "code program status", populate: { path: "program", select: "name code scheme" } })
    .lean();
  const byCand = new Map(members.map((m: any) => [String(m.candidate), m.batch]));
  // QA-069 (S1): the Enrolled journey read "Result Awaited" for people whose result WAS recorded - the journey
  // trusted lifecycle_status, which historical imports never caught up. The recorded assessment is the truth;
  // it rides on every row as latest_result and the journey derives from it.
  // -342 (Umesh 2026-11-03): from the person's LATEST SEAT only (latestSeatResultByCandidate). Before it, a
  // person held by no batch read the latest result of ANY batch, so a Pass in batch A labelled them Certified
  // after they had left batch B without a result.
  const seats = await latestSeatByCandidate(items.map((c) => c._id));
  const resByCand = await latestSeatResultByCandidate(items.map((c) => c._id), seats);
  // A person no batch holds any more still has a LAST batch, and its status is what the journey reads (Umesh:
  // "based on the batch status"). Without it a finished batch whose student has no result read "Training
  // Ongoing", because the released seat is not `active_batch` (review 2026-11-03).
  const unheldBatchIds = [...seats.entries()].filter(([k]) => !byCand.has(k)).map(([, s]) => s.batch);
  const lastStatus = new Map<string, string>(unheldBatchIds.length
    ? (await Batch.find({ _id: { $in: unheldBatchIds } }).select("status").lean<any[]>()).map((b) => [String(b._id), String(b.status)])
    : []);
  const holds = await reenrolHoldsByCandidate(items.map((c) => c._id));
  const today = istToday();
  return items.map((c) => {
    const k = String(c._id), b: any = byCand.get(k), seat = seats.get(k), hold = holds.get(k);
    return {
      ...c, eligibility: candidateEligibility(c, defaults),
      active_batch: b ? { _id: b._id, code: b.code, status: b.status, program: b.program } : null,
      last_batch_status: !b && seat ? (lastStatus.get(String(seat.batch)) ?? null) : null,
      latest_result: resByCand.get(k) ?? null,
      // -349: YYYY-MM-DD; only while the wait still runs, so the picker and export see nothing for everyone else
      ...(hold && hold.from > today ? { eligible_from: hold.from.toISOString().slice(0, 10), eligible_from_why: hold.why } : {}),
    };
  });
}

// ---------- Backward batch planner (2026-08-11 meeting) ----------
// "Batch date अगर 20 अगस्त है, तो registration+enrollment 19 तक, mobilization उसके दो दिन
// पहले, trainer एक दिन पहले trained, TOT done at least three days before" — each lead time
// configurable in Defaults, the whole plan shareable as a checklist.
export type Milestone = { key: string; label: string; due_date: Date };
// One row of the earliest-possible-start reasoning. `date` null + `blocking` true means the
// constraint cannot be satisfied at all (QA-506) - which is stronger than a late date, not weaker.
export type Basis = { key: string; label: string; date: Date | null; blocking?: boolean; note: string };

// QA-152 part 2 (-82, Umesh 15/08): the batch plan as an ARTIFACT — its own view, a
// shareable link (like the self-registration form: the token is the credential), Excel
// download; the planner edits, the link holder reads (and ticks status only if the link was
// minted with allow_updates). One shape for the signed-in page, the public page and the
// export, built here so all three say the same thing.
// QA-611 / QA-612 (-193): who a plan link belongs to, as ONE value, defined once.
//
// -191 scoped the revocation to the recipient's PHONE, and a checker put the S1 straight back
// through it: a centre that records one landline for its SPOC and its Principal - which nothing in
// the product prevents, since the Location phone fields take any string at all - had those two
// people cutting each other's link off exactly as before. `{"spoc":404,"principal":200}`, the same
// shape as this unit's own pre-fix evidence. It also missed the SAME person's earlier link four
// ways: `+91 98…` against `098…` against bare digits, letter case in a name, and a phone filled in
// after the first share.
//
// A phone number is not a person. `recipient_ref` IS one - but only if it survives an edit, and
// -193's did not. QA-615, reproduced by a checker through the product's own API on the shipped
// build: contacts were [Alice, Bob, Carol, Dave]; Carol was sent the plan at her offered slot
// `contact:2`; an admin then removed Bob; the endpoint re-offered Dave at `contact:2`; sending to
// DAVE revoked CAROL's live link. `{carol:404, dave:200}` - the same shape as `{spoc:404,
// principal:200}` which failed -191 and `{first:404, second:200}` which failed -190.
//
// **A slot number is no more a person than a phone number is.** -190 keyed on the batch, -191 on
// the phone string, -193 on an array index. The three are one mistake wearing three coats: each
// time the key was something ABOUT the recipient that the product lets change, rather than the
// recipient. So a contact's ref is now its own subdocument `_id` - mongoose mints one per entry, it
// does not move when the array is edited, and it dies with the contact rather than being inherited
// by whoever slides into that position.
//
// And the phone is gone from the key entirely (QA-618). Keeping it as a "fallback identity" was the
// same error in miniature: a recipient shared once without a number and once with one produced two
// keys and two live links. For a typed recipient the identity is the name and role a human typed to
// name them; the phone stays on the token as DATA about that person, for the WhatsApp link and the
// screen, and is never asked who they are.
//
// The KEY IS STORED on the token, not recomputed at query time, so the revocation is an exact match
// on an indexed field rather than an $or of shapes - and one definition is read by the route that
// mints links, the endpoint that lists them, and the screen that decides whether someone already
// has one. Three readers of "the same person" is how they start disagreeing (ARCHITECTURE §3).
// The loose phone canonicaliser that sat here until 2026-08-25 (QA-1087) is DELETED, not moved.
// It was -191's plan-share key helper; QA-618 (-195) took the phone out of that key entirely and
// nothing imported it since - measured before deleting: ZERO callers in src/, every canonicalPhone
// import resolves to @/lib/validate. Meanwhile its name collided with the STRICT canonicalPhone in
// lib/validate.ts and INVERTED its contract: "12345" came back "12345" here, where the canon
// returns null and the caller refuses. Every call site writes `canonicalPhone(x)!`, which compiles
// unchanged against either copy - so one editor auto-import away from storing an unvalidated
// fragment as a phone of record (the -126 defect, reintroduced silently). One name, one meaning:
// lib/validate.ts is the only declaration in src/, and check-user-copy.mjs pins that census.
// QA-621 (-195) — the fifth answer, and the first that does not GUESS.
//
// Four keys, four defects, one family: every one of them DERIVED the identity from something the
// product lets change, and each fix moved the guess rather than removing it.
//
//   -190  the batch          -> sending to one killed everyone's link
//   -191  the phone string   -> one landline shared by two people (QA-611)
//   -193  the array index    -> remove a contact and everyone below shifts up (QA-615)
//   -194  the name + role    -> two DIFFERENT people with one name cut each other off (QA-621)
//
// The last is the sharpest lesson, because it was introduced by the fix for the one before it: I
// removed the phone from the identity and left the name carrying it, and a name is no more unique
// than a phone number. There is no attribute of a person that is safe to use as their identity.
//
// So the identity is no longer derived at all. A plan share must NAME THE SLOT it was sent to, the
// caller must supply it, and the route validates it against that centre's current contacts before
// minting. Nothing falls back, because a fallback IS a guess, and every guess here has been wrong.
// A token that carries no ref - only the ones minted before this rule - can be read and revoked by
// hand, and is never silently matched to anybody.
// QA-621 cycle 4 (the sixth answer, and still not a guess): a SLOT (`spoc` / `principal` /
// `cluster_head`) has durable identity as a role name, but its OCCUPANT does not - a centre can
// be handed to a different real person by a plain edit to Location.spoc_name, and the ref alone
// cannot tell "re-sent to the same person" apart from "a different person now holds this slot".
// `contact:<id>` already carries a durable per-person id (the subdocument's own _id, QA-615) and
// needs none of this.
//
// So the three role slots are VERSIONED: each carries its own generation counter on Location
// (spoc_gen / principal_gen / cluster_head_gen, models/index.ts), bumped only when the field that
// names its occupant is actually set to a DIFFERENT value - editing an unrelated field like `code`
// or `contacts` must not touch any of them, and the three slots are independent because a centre
// can change its SPOC without its Principal moving. recipientKey() folds the slot's generation, AT
// MINT TIME, into the key: a link minted for generation N of a slot is `ref:<slot>:g<N>`, so once
// the slot moves to N+1 a new mint for the new occupant lands on a different key and never touches
// the old link.
//
// A slot that has never changed since this shipped stays at generation 0, and 0 is deliberately
// the OLD un-suffixed format (`ref:<slot>`) - so every link minted before this fix, and every
// location whose SPOC/Principal/Cluster Head has simply never been edited, is byte-for-byte
// unchanged. Nothing to migrate, nothing to backfill.
// QA-1502 (cycle 2): both of these now live WITH THE SCHEMA (models/index.ts), because that is
// where the middleware that maintains the counters had to go - a Mongoose model cannot import this
// module, which imports it. Re-exported so every existing caller reads them from here unchanged,
// and so there is still exactly one definition of each (ARCHITECTURE §3). The bump itself is no
// longer anybody's to remember: `LocationSchema.pre("save")` and the query middleware beside it
// fire for every Mongoose write that reaches a Location. slotGenerationBumps() survives for the one
// write in the codebase that never reaches Mongoose - `admin/avpl-rebase`, which upserts through
// the raw driver collection.
export { SLOT_OCCUPANT_FIELDS, slotGenerationBumps } from "@/models";

// The generation currently in effect for a ref, read off the location that offers it.
//
// QA-1516: a `contact:<id>` ref used to fall through to the unconditional `0` this function
// returned for "anything that is not one of the three named slots" - which made the two-signal
// scheme (see the OCCUPANT SNAPSHOT block below) a ONE-signal scheme for exactly the part of the
// audience an Admin can freely add to. A contact row's `_id` is durable, but its OCCUPANT can be
// retyped in place (same `_id`, a different human) - the same class of failure the three named
// slots have `*_gen` for, just one level down. `contacts[].gen` (models/index.ts) is that same
// counter, per-row instead of per-Location, maintained by the same middleware. An unrecognised
// ref, or a `contact:<id>` naming a row that no longer exists on this centre, still has no
// generation of its own - 0, so recipientKey() below falls back to the un-suffixed form.
export function slotGeneration(loc: Record<string, unknown> | null | undefined, ref: string): number {
  const r = String(ref ?? "").trim();
  const field = SLOT_OCCUPANT_FIELDS[r];
  if (field) return Number((loc as any)?.[field.genField] ?? 0);
  if (r.startsWith("contact:")) {
    const id = r.slice("contact:".length);
    const c = ((loc as any)?.contacts ?? []).find((x: any) => x?._id && String(x._id) === id);
    return Number(c?.gen ?? 0);
  }
  return 0;
}

// QA-558 / QA-621 cycle 5 - the OCCUPANT SNAPSHOT, and the reason it is ANDed with the ref rather
// than replacing it.
//
// Five keys, five defects, and re-reading them together says something none of them says alone:
//
//   -190  the batch          -> sending to one killed everyone's link
//   -191  the phone string   -> one landline shared by two people (QA-611)
//   -193  the array index    -> remove a contact and everyone below shifts up (QA-615)
//   -194  the name + role    -> two DIFFERENT people with one name cut each other off (QA-621)
//   -195  the slot ref       -> a slot's occupant is replaced and the new one revokes the old one
//
// Every one of them was a SINGLE derived signal, and every time that one signal turned out to be
// either shared between two people or reassignable from one person to another, a real person's live
// link died silently. A sixth single signal would only be a sixth guess: `contact:<id>` is the best
// ref this codebase has and it STILL fails the same way, because an admin can rename a contact row
// in place (same subdocument `_id`, a different human in it) - the QA-615 shape one level down, and
// a shape no generation counter on the three role slots can see.
//
// So the identity is not one signal. **A prior link is revoked only when TWO INDEPENDENT signals
// both say "the same person": the durable ref (which survives edits and is unique per slot/contact
// row) AND a snapshot of who was actually occupying that ref, taken at mint time from the centre's
// own record and stored on the token.** They fail for different reasons, so a wrongful revocation
// now needs BOTH to fail at once, in the same direction:
//
//   * ref reassigned to a different person (spoc_name edited, contact row renamed in place) ->
//     the snapshot differs -> no revocation, whether or not any generation counter was bumped.
//     That last clause is the point: `slot_generation` is maintained by four write paths calling
//     slotGenerationBumps(), which is DISCIPLINE, and discipline is exactly what fails silently.
//     The snapshot needs no maintenance at all - it is computed at mint from the document in hand.
//   * the same NAME arriving twice as two different people in the same slot (A -> B -> "A" again,
//     a different A) -> the snapshots match, but the generation moved and never comes back -> no
//     revocation. This is the case a snapshot alone would get wrong, and why the generation stays.
//   * genuinely the same person re-sent -> ref, generation and snapshot all match -> their own old
//     link rotates off, which is the half of REQ-393 that is not about safety.
//
// The snapshot is the CURRENT OCCUPANT's name as the centre records it (occupantName() below),
// never the name the caller typed - a caller-supplied string is an input, and an input that can be
// aimed at someone else's link is not an identity.
//
// Normalisation is deliberately timid: case and runs of whitespace only. Anything cleverer (drop
// punctuation, initials, transliterate) MERGES people, and merging people is the entire bug.
export function normalizeOccupantName(name: unknown): string {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

// The name of whoever occupies `ref` on this centre RIGHT NOW, read off the location document.
// One definition, so the mint route and the "Send to" picker cannot disagree about who a slot's
// occupant is (ARCHITECTURE §3 - two readers of one fact is how they start diverging).
export function occupantName(loc: Record<string, unknown> | null | undefined, ref: string): string {
  const r = String(ref ?? "").trim();
  const slot = SLOT_OCCUPANT_FIELDS[r];
  if (slot) return String((loc as any)?.[slot.nameField] ?? "").trim();
  if (r.startsWith("contact:")) {
    const id = r.slice("contact:".length);
    const c = ((loc as any)?.contacts ?? []).find((x: any) => x?._id && String(x._id) === id);
    return String(c?.name ?? "").trim();
  }
  return "";
}

// `occupant_name` and `location_id` are REQUIRED properties, not optional ones, on purpose: a
// caller that forgets one must fail to compile rather than quietly compute an older, wider key and
// match somebody else's token. Any of the three being empty means "this link cannot say whose it
// is" and returns "" - which never matches anything, because the revocation refuses an empty key.
//
// QA-1503 (cycle 2) - why the CENTRE is the third component, and why it is a component of the key
// rather than a filter beside it. `spoc` names a role on whatever centre the batch currently sits
// on, and the generation counters are per-Location and both start at 0, so the SPOC of centre X and
// the SPOC of centre Y minted a byte-identical key whenever their names matched - and a batch can
// be moved between centres by `PATCH /api/batches/[id]`, which is an ordinary supported operation
// that renames nothing and forgets no bump. Two people, two centres, one dead link. Folding the
// centre in makes a ref mean (location, role) rather than role alone, which is what it always
// meant in prose; and a component of the string, rather than a second query condition, because the
// revocation is one exact match on one indexed field and every extra reader of "whose is this" is
// how this bug has restarted before (QA-616).
export function recipientKey(r: { recipient_ref?: unknown; slot_generation?: unknown; occupant_name: unknown; location_id: unknown }): string {
  const ref = String(r.recipient_ref ?? "").trim();
  const who = normalizeOccupantName(r.occupant_name);
  const loc = String(r.location_id ?? "").trim();
  if (!ref || !who || !loc) return "";
  const gen = Number(r.slot_generation ?? 0);
  const base = gen > 0 ? `ref:${ref}:g${gen}` : `ref:${ref}`;
  return `loc:${loc}|${base}|as:${who}`;
}

// The key a token that is ALREADY STORED should carry, derived from that token's OWN recorded
// fields and nothing else. Used to upgrade rows minted under the older single-signal formats
// (`ref:<ref>` / `ref:<ref>:g<n>`) so that re-sending to the same person still rotates their own
// link off after this change.
//
// Nothing here is read from the centre's CURRENT state, which is the whole discipline: `recipient_
// occupant` (or, for a row minted before that field existed, `recipient_name`) on the token is the
// recorded fact of who that link was actually sent to (QA-623 - a key is never INVENTED for a row
// that cannot say whose it is), and the generation is recovered from the row's existing key rather
// than from today's counter, which may have moved since. A row with no ref, or no recorded name,
// gets "" and stays unmatched forever - listed on the plan screen as belonging to nobody the centre
// still lists, revoked by hand.
// QA-1503 (cycle 2): the centre is recovered the same way - from `recipient_location`, stamped on
// the row at mint time, and from nowhere else. Deliberately NOT from the batch's location today:
// that is the guess QA-1503 is made of, because the batch may have been moved since this link was
// sent, and reading where it sits now would hand an old centre's link to the new centre's SPOC.
// A row with no recorded centre therefore gets "" and stays unmatched forever, exactly as a row
// with no recorded person does (QA-623) - it is listed on the plan screen as belonging to nobody
// the centre still lists and revoked by hand, and re-sending to that person adds a second link
// rather than replacing a link the system cannot prove is theirs. That is the failure direction
// this unit chose in cycle 1 and it is the same one here: an extra live link, never a dead one.
export function storedTokenKey(t: { recipient_ref?: unknown; recipient_name?: unknown; recipient_occupant?: unknown; recipient_location?: unknown; recipient_key?: unknown }): string {
  const existing = String(t.recipient_key ?? "");
  // Already in the current three-component format - `loc:` can only have been written by the mint
  // or by this function. Anything else (`ref:<ref>`, `ref:<ref>:g<n>`, or cycle 1's
  // `ref:<ref>|as:<who>`) is rebuilt below from what the ROW itself recorded.
  if (existing.startsWith("loc:") && existing.includes("|as:")) return existing;
  const m = /:g(\d+)(?:\|as:|$)/.exec(existing);
  const recorded = String(t.recipient_occupant ?? "").trim() || t.recipient_name;
  return recipientKey({
    recipient_ref: t.recipient_ref,
    slot_generation: m ? Number(m[1]) : 0,
    occupant_name: recorded,
    location_id: t.recipient_location ? String(t.recipient_location) : "",
  });
}

export async function planArtifact(batchId: string) {
  const batch = await Batch.findById(batchId)
    .populate("program", "name code")
    .populate("location", "name code")
    .populate("trainer", "name tr_id tot_done_on")
    .lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  const today = istToday();
  const rows = (batch.milestones ?? [])
    .slice()
    .sort((a: any, b: any) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())
    .map((m: any) => ({
      key: m.key, label: m.label, due_date: m.due_date, done_on: m.done_on ?? null,
      done_via: m.done_via ?? null, notes: m.notes ?? "", owner_label: m.owner_label ?? "",
      custom: !!m.custom,
      overdue: !m.done_on && !!m.due_date && dayKey(m.due_date).getTime() < today.getTime(),
    }));
  const defaults = await getDefaults();
  const totLeadDays = defaults.lead_tot_done_days ?? 3;
  const totDue = dayStart(addDays(batch.planned_start, -totLeadDays));
  const tr = batch.trainer;
  const plan_flags = {
    tot_lead_ok: !tr?.tot_done_on || dayStart(tr.tot_done_on) <= totDue,
    tot_done_on: tr?.tot_done_on ?? null,
    tot_due: tr?.tot_done_on ? totDue : null,
    tot_lead_days: totLeadDays,
  };
  return {
    batch: {
      _id: batch._id, code: batch.code, status: batch.status, plan_enabled: !!batch.plan_enabled,
      planned_start: batch.planned_start, planned_end: batch.planned_end ?? null,
      program: batch.program ? { name: batch.program.name, code: batch.program.code } : null,
      location: batch.location ? { name: batch.location.name, code: batch.location.code } : null,
      trainer: tr ? { name: tr.name, tr_id: tr.tr_id ?? null } : null,
      target_size: batch.target_size,
    },
    milestones: rows,
    plan_flags,
    counts: { total: rows.length, done: rows.filter((r: any) => r.done_on).length, overdue: rows.filter((r: any) => r.overdue).length },
  };
}

// Rows for the Excel export — plain values, one line per milestone.
export function planExportRows(art: Awaited<ReturnType<typeof planArtifact>>) {
  const d = (x: any) => (x ? new Date(x).toISOString().slice(0, 10) : "");
  return art.milestones.map((m: any, i: number) => ({
    "#": i + 1,
    Milestone: m.label,
    "Due date": d(m.due_date),
    Status: m.done_on ? "Done" : m.overdue ? "OVERDUE" : "Pending",
    "Done on": d(m.done_on),
    Owner: m.owner_label ?? "",
    Notes: m.notes ?? "",
  }));
}

// QA-460 (-164): the plan is no longer the same seven rows for every batch. Karunn sir writes
// "Not needed" in the TOT columns of rows 7, 14 and 15 of his own sheet, because those trainers
// are already certified — 3 of his 16 rows. This function had a HARD-CODED seven-element array
// with zero conditionals, so it handed those batches TOT deadlines nobody has to meet, and it
// did that on the first screen he would open.
//
// `trainer` is optional and the no-trainer call is unchanged on purpose: the standalone
// calculator (/api/plan-batch?start=) is used BEFORE a batch or a trainer exists — "मैं जब चाहूं
// एक batch planning निकाल के किसी को भी share कर सकूं" — and there the full plan is the honest
// answer, because no trainer is known to be certified yet.
export function planBatchBackward(
  planned_start: Date,
  defaults: {
    lead_enrollment_days: number; lead_mobilization_days: number; lead_trainer_ready_days: number;
    lead_tot_done_days: number; lead_trainer_found_days: number;
    lead_tot_start_days: number; lead_trainer_ready_for_tot_days: number;
    lead_trainer_mapped_sidh_days?: number;
  },
  opts?: { trainer?: { pipeline_status?: string | null; tot_done_on?: Date | string | null } | null },
): Milestone[] {
  const start = dayStart(planned_start);
  // Either signal alone is enough: `Certified` is the pipeline's own terminal state, and
  // tot_done_on is stamped when it is reached — but a trainer imported or bypassed into service
  // can carry the date without the stage, and Rule 11 already trusts the date.
  const tr = opts?.trainer;
  const totNeeded = !(tr && (tr.pipeline_status === "Certified" || !!tr.tot_done_on));
  // -164 cycle 2, contract §7 fold: trainer_ready_for_tot goes with them. It asks whether the
  // trainer is available and ready for a TOT they finished in January - the same dead deadline
  // QA-460 is written from. Karunn sir answers columns 7 through 13 as ONE block ("Not needed"),
  // and 7 is the first of them. Cycle 1 shipped six milestones, one of which asked that question;
  // the checker folded the widening after the maker raised it rather than deciding it alone.
  const plan: Milestone[] = [
    { key: "trainer_found", label: "Trainer identified", due_date: addDays(start, -defaults.lead_trainer_found_days) },
    ...(totNeeded ? [
      // The CEO's own gap: how long TOT itself takes was never captured, only its deadline.
      { key: "trainer_ready_for_tot", label: "Trainer available & ready for TOT", due_date: addDays(start, -(defaults.lead_trainer_ready_for_tot_days ?? 12)) },
      { key: "tot_start", label: "TOT starts", due_date: addDays(start, -(defaults.lead_tot_start_days ?? 10)) },
      { key: "tot_done", label: "Trainer TOT completed", due_date: addDays(start, -defaults.lead_tot_done_days) },
    ] : []),
    // Karunn sir's column 14, "Date for Trainer Mapping on SIDH Portal?". Per batch, because the
    // trainer is mapped to EACH batch separately on the portal. It sits after TOT and before
    // mobilization: nobody can be mapped before they are certified, and candidates should not be
    // mobilised for a batch with no mapped trainer. Its lead time is a Default, not a constant.
    //
    // QA-503 (-164 cycle 1 shipped this WRONG): the default was 5, and a bigger lead means an
    // EARLIER date, so on the shipped defaults it sorted five days before start while tot_done
    // sits three days before - the plan told you to map the trainer on the portal two days
    // BEFORE their TOT completed. Exactly the impossibility the paragraph above exists to
    // prevent, printed by the code that paragraph is attached to. Default is 2 now, which is
    // after tot_done (3) and level with mobilization (2), and the sort below breaks that tie by
    // the declared stage order rather than leaving it to chance.
    { key: "trainer_mapped_sidh", label: "Trainer mapped on SIDH portal", due_date: addDays(start, -(defaults.lead_trainer_mapped_sidh_days ?? 2)) },
    { key: "mobilization", label: "Candidate mobilization complete", due_date: addDays(start, -defaults.lead_mobilization_days) },
    { key: "trainer_ready", label: "Trainer finalized & ready", due_date: addDays(start, -defaults.lead_trainer_ready_days) },
    { key: "enrollment_done", label: "Registration & enrollment done", due_date: addDays(start, -defaults.lead_enrollment_days) },
  ];
  // QA-503: date first, DECLARED STAGE ORDER as the tiebreak. Two milestones can legitimately
  // fall on the same day (trainer_mapped_sidh and mobilization both do on the shipped defaults),
  // and a bare date sort leaves which one reads first to the sort's internals. The array above is
  // the sequence of the work; it is the right tiebreak. A lead time an admin configures into
  // nonsense still shows up as an out-of-order DATE, exactly as it always has for the other
  // seven - that is visible, and it is not this change's job to hide it.
  return plan
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.due_date.getTime() - b.m.due_date.getTime() || a.i - b.i)
    .map((x) => x.m);
}

// QA-504 (-164 cycle 2). THE SKIP WAS SILENTLY DELETING RECORDED WORK, and the deletion was new
// in -164 because the skip is what makes a milestone disappear from a regenerated plan at all.
// Both callers rebuilt `batch.milestones` with .map() over the NEW plan, carrying only done_on
// and done_by across - so any row the new plan omits was dropped outright, and any row it keeps
// lost its notes and its owner. Measured by the checker on the NORMAL path: a ticked tot_done
// carrying "TOT finished, certificate in hand" vanished the moment the trainer certified and
// planned_start was edited.
//
// A recalculation may move a DATE. It may never erase what a person recorded. A row that carries
// a tick, a note, an owner, or that a planner added by hand, survives regeneration on its own
// due date even when the new plan has no place for it.
export function mergePlan(existing: any[], next: Milestone[]): any[] {
  const carriesWork = (m: any) => !!m?.done_on || !!m?.custom
    || String(m?.notes ?? "").trim() !== "" || String(m?.owner_label ?? "").trim() !== "";
  const byKey = new Map((existing ?? []).map((m: any) => [m.key, m]));
  const kept = new Set(next.map((m) => m.key));
  const merged: any[] = next.map((m) => {
    const old: any = byKey.get(m.key);
    return {
      ...m,
      done_on: old?.done_on, done_by: old?.done_by, done_via: old?.done_via,
      notes: old?.notes, owner_label: old?.owner_label, custom: old?.custom,
    };
  });
  for (const old of existing ?? []) {
    if (kept.has(old.key) || !carriesWork(old)) continue;
    merged.push(old);
  }
  return merged.sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime());
}

// QA-509 (-168): the ONE sentence for the earliest-possible-start, so the three screens that state
// it cannot state it differently. Built from the same `basis` the computation returns, which is why
// it cannot drift from the number it explains.
export function earliestStartNote(res: { blocked: boolean; basis: Basis[] }): string {
  const parts = res.basis.filter((b) => b.note).map((b) => b.note);
  return parts.join(" · ");
}

// QA-461 / REQ-185 (-164): the planner could only answer "if I pick this date, what must finish
// by when". It could not answer "which date is even possible here", so it would happily count
// backwards past today and hand out deadlines that expired before they were printed.
//
// max(trainer availability, first free room, today + mobilisation lead) — the contract's formula.
// It returns the BASIS as well as the date, because a date with no reason is not usable: the
// operator has to be able to see which of the three constraints is the binding one and go fix it.
export async function earliestPossibleStart(
  locationId: unknown,
  opts?: { trainerId?: unknown },
): Promise<{ date: Date; blocked: boolean; basis: Basis[] }> {
  const defaults = await getDefaults();
  const today = istToday();
  const basis: Basis[] = [];

  // 1. Mobilisation floor — candidates cannot be found retrospectively.
  const mobFloor = addDays(today, defaults.mobilisation_lead_days ?? 7);
  basis.push({
    key: "mobilisation", label: "Mobilisation lead", date: mobFloor,
    note: `${defaults.mobilisation_lead_days ?? 7} days from today to mobilise candidates`,
  });

  // 2. Trainer — available_from, and if they are already at their concurrency cap, the day the
  // earliest of those batches frees a slot. Both are real blocks Rule 10 would enforce anyway.
  if (opts?.trainerId) {
    // QA-1745 (REQ-389a): phone + govt_candidate_id ride along so this note names a trainer the
    // same way every other person mention does.
    const t = await Trainer.findById(opts.trainerId as any).select("name phone govt_candidate_id tr_id available_from max_concurrent_batches").lean<any>();
    if (t) {
      const tName = trainerLabel(t);
      let when: Date | null = t.available_from ? dayStart(t.available_from) : null;
      let note = t.available_from ? `${tName} is free from ${dayStart(t.available_from).toDateString()}` : `${tName} has no availability date on file`;
      const cap = t.max_concurrent_batches ?? defaults.max_concurrent_batches ?? 1;
      const booked = await Batch.find({ trainer: opts.trainerId as any, status: { $in: ACTIVE_BATCH_STATUSES } }).lean<any[]>();
      if (booked.length >= cap) {
        // The cap frees up when the earliest-ending of the booked batches ends.
        const firstFree = addDays(booked.map((b) => batchRange(b)[1]).sort((a, b) => a.getTime() - b.getTime())[0], 1);
        if (!when || firstFree > when) { when = firstFree; }
        note = `${tName} is at the ${cap}-batch cap until ${firstFree.toDateString()}`;
      }
      basis.push({ key: "trainer", label: "Trainer availability", date: when, note });
    }
  }

  // 3. Room — the Room model has existed since the first schema and NO planning path has ever
  // read it. A centre with no room at all is a real state (centres are created before they are
  // equipped), and it is reported rather than silently treated as "free today".
  const rooms = await Room.find({ location: locationId as any, active: true }).select("name").lean<any[]>();
  if (rooms.length === 0) {
    // QA-506 (-164 cycle 2): this used to push a null date and nothing else, and the reducer below
    // then FILTERED IT OUT - so a centre with no room at all was handed a date it cannot possibly
    // meet, and starts_too_soon said false. A constraint we cannot satisfy is not an absent
    // constraint; it is the binding one. `blocking` says so, and the caller must not present the
    // date as achievable while it is set.
    basis.push({ key: "room", label: "Room", date: null, blocking: true, note: "No active room at this centre — a room has to exist before a batch can be scheduled here" });
  } else {
    const roomIds = rooms.map((r) => r._id);
    const booked = await Batch.find({ room: { $in: roomIds }, status: { $in: ACTIVE_BATCH_STATUSES } }).lean<any[]>();
    // A room is free on day D if it hosts nothing overlapping [D, D+duration]. Rather than
    // scanning days, take each room's last booked end: the earliest of those is the first day
    // some room in this centre is certainly free.
    let firstFree: Date | null = null;
    for (const r of rooms) {
      const mine = booked.filter((b) => String(b.room) === String(r._id));
      const free = mine.length === 0 ? today : addDays(mine.map((b) => batchRange(b)[1]).sort((a, b) => b.getTime() - a.getTime())[0], 1);
      if (!firstFree || free < firstFree) firstFree = free;
    }
    basis.push({
      key: "room", label: "Room availability", date: firstFree,
      note: firstFree && firstFree <= today ? `${rooms.length} room(s) here, free now` : `first free room from ${firstFree?.toDateString()}`,
    });
  }

  const dates = basis.map((b) => b.date).filter(Boolean) as Date[];
  const date = dates.reduce((a, b) => (b > a ? b : a), dayStart(today));
  // `date` is still the best answer the satisfiable constraints allow, because an operator wants
  // to see it - but `blocked` travels with it so nothing can quote the date without the caveat.
  return { date, blocked: basis.some((b) => b.blocking), basis };
}

// ---------- Batch code (CEO 14/08 [32:47], QA-076: CENTRE-COURSE-SKILL-NN) ----------
// "Center code, dash, abbreviation for the course, dash, skill that we are training, dash,
// the batch number" — FOUR parts (the checker caught the third one dropped; Umesh: ship the
// four-part form before the bulk wave). The programme code is already COURSE-SKILL fused
// (RPLAVP-DST), so the prefix is the centre code + the FULL programme code:
// AVP-GURU-RPLAVP-DST-01. One counter per prefix in the same `counters` collection; the
// legacy global "batch" counter stays parked — old codes on old paper never collide.
export async function nextBatchCode(location?: { code?: string } | null, program?: { code?: string } | null): Promise<string> {
  const locCode = String(location?.code ?? "").trim().toUpperCase();
  const progAbbr = String(program?.code ?? "").trim().toUpperCase();
  if (!locCode || !progAbbr) {
    // 2026-08-24 (Umesh): this used to fall back to a global "B###" counter whenever either code was
    // missing. Location.code and Program.code are BOTH required:true (models/index.ts), so the only
    // way to arrive here is a caller that failed to PROJECT the field - which is exactly what the
    // batch importer did, for a whole release, while producing codes that looked perfectly fine. A
    // silent second format is worse than a refusal because it is unfindable: nobody reports a code
    // that looks like a code. Old B### codes already on old rows stay valid and are never re-minted.
    throw new HttpError(500, locCode
      ? "Batch code cannot be minted: the programme code was not loaded."
      : "Batch code cannot be minted: the centre code was not loaded.");
  }
  const prefix = `${locCode}-${progAbbr}`;
  // 2026-08-24 (Umesh, on AVP-GURU-RPLAVP-DST-04 with three batches on record): "the code must be
  // location wise and program wise" - the trailing number IS the count of batches for that centre x
  // programme, so it is DERIVED from the batches on record rather than from a `counters` document.
  //
  // What the counter cost, and why the scope was never the bug: the prefix has always been per
  // centre x programme, so Gurugram's drone batches never pushed Chitrakoot's. What drifted was the
  // counter itself - it is monotonic, and it was consumed as an ARGUMENT to Batch.create(), so it
  // committed before mongoose validated the document. One malformed POST (planned_start that is not
  // a date survives the truthiness check and dies on the cast) burned a number with no delete and no
  // cancel; in the importer every refused row burned one. That is how a prefix reaches -04 holding
  // three batches, and a monotonic counter can never give the number back.
  //
  // LOWEST FREE, not max+1 - and cycle 1 of this unit got that wrong in a way worth writing down.
  // max+1 heals a gap only at the END of the series. Delete a MIDDLE batch and the hole is permanent,
  // so the last code again reads higher than the number of batches on record - which is Umesh's
  // original complaint, reproduced by the fix meant to end it. The checker caught it on the first
  // real wall (QA-865), and this function's own new e2e block had already asserted lowest-free
  // behaviour while the code returned max+1: the test was right and the implementation was wrong.
  //
  // Honest cost of lowest-free: a number freed by a hard delete IS reissued, so the trailing number
  // is a slot, not a chronological rank - the 5th batch opened at a centre may carry -03. In exchange
  // the set of numbers for a prefix is always exactly 1..N with no holes, which is what "the code
  // must be location wise and program wise" asks for. Bounded on purpose: a hard delete is Admin-only
  // and is refused outright for any batch carrying a member, log, result, cost, closure, portal row
  // or invoice (api/batches/[id]/route.ts), and a CANCELLED batch keeps its row and its code, so this
  // scan still counts it. The only reusable number therefore belongs to an empty shell that never
  // held a roster, let alone reached a government form. Umesh chose contiguity with that cost written
  // in front of him (2026-08-24); it supersedes the monotonic rationale this function and
  // scripts/check-batch-code-counter.mjs used to carry.
  //
  // A STRING RANGE, not a regex. `code` carries a unique index, so [prefix- , prefix-\uffff) is an
  // index range scan - and unlike an anchored regex it needs no escaping of the prefix, which is
  // operator-supplied (Location.code and Program.code are both editable through their PATCH routes).
  // The range cannot leak into a longer sibling prefix: "AVP-GURU-RPLAVP-DSTX-01" sorts ABOVE
  // "AVP-GURU-RPLAVP-DST-\uffff" because "X" > "-". The all-digits test below is what makes the tail
  // a number rather than an assumption.
  const mine = await Batch.find({ code: { $gte: `${prefix}-`, $lt: `${prefix}-\uffff` } })
    .select("code").lean<{ code: string }[]>();
  const used = new Set<number>();
  for (const b of mine) {
    const tail = String(b.code).slice(prefix.length + 1);
    if (/^[0-9]+$/.test(tail)) used.add(Number(tail));   // [0-9] not \d: this file is edited by tools
  }                                                       // that have already eaten one backslash once
  let n = 1;
  while (used.has(n)) n++;
  // padStart(2) stays: String(100).padStart(2,"0") is "100", so the series widens by itself at -99
  // -> -100. padStart(3) would put -004 beside an existing -04 and make two shapes of one code.
  return `${prefix}-${String(n).padStart(2, "0")}`;
}

// The ONE place a batch is written. The code is minted LAST - after mongoose has validated
// everything else - because a code handed to a document that never gets written is a number nobody
// can account for, which is the whole of the AVP-GURU-RPLAVP-DST-04 report. Two callers: the create
// door and the importer. Do not build a Batch with a `code` anywhere else.
export async function createBatchWithCode(
  fields: Record<string, unknown>,
  location?: { code?: string } | null,
  program?: { code?: string } | null,
) {
  // Validate WITHOUT the code, so an invalid planned_start or a bad enum fails HERE, before a number
  // is derived. (Mongoose defers cast errors to validate(), so an Invalid Date surfaces on this line.)
  await new Batch(fields).validate({ pathsToSkip: ["code"] });
  // Two creates in the same instant can derive the same number; the unique index on `code` is the
  // arbiter, and the answer to losing that race is to re-derive, not to reserve in advance.
  for (let attempt = 0; ; attempt++) {
    try {
      return await Batch.create({ ...fields, code: await nextBatchCode(location, program) });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!(msg.includes("E11000") && msg.includes("code")) || attempt >= 4) throw e;
    }
  }
}

/**
 * QA-1289 — "is some OTHER batch already carrying this SIDH batch id?", asked in exactly one place
 * and answered the same way by both doors that can write it (POST /api/batches, PATCH /api/batches/[id]).
 *
 * This deliberately does NOT refuse and there is NO unique index behind it. Umesh chose warn-over-
 * refuse on 2026-08-25 with the alternatives named: an index refuses at the database with a 409 that
 * no screen can soften, and the portal is not ours — if SIDH ever does hand the same project id to
 * two of our rows, a refusal would make the truth unrecordable. So the product says what it found,
 * names the batch, and lets the operator decide.
 *
 * `selfId` excludes the batch being edited, or every re-save of an unchanged field would warn about
 * itself. Returns the conflicting batch's CODE — the thing a person can actually go and look at —
 * never its ObjectId (QA-1085 is the standing row for an audit line that printed an id at a human).
 */
export async function govtBatchIdConflict(value: string | null, selfId?: unknown): Promise<string | null> {
  if (!value) return null;
  const other = await Batch.findOne({
    govt_batch_id: value,
    ...(selfId ? { _id: { $ne: selfId } } : {}),
  }).select("code").lean<{ code?: string } | null>();
  return other?.code ?? null;
}

// ---------- Trainer preparation pipeline (2026-08-12, Manish's RPL walkthrough) ----------
// The journey is a round-trip through a body we do not control (NSDC/SSC via the ABPL team), so
// the machine has to model waiting and rejection as first-class, not as an afterthought:
//   Fresh Lead -> Shortlisted (docs collected here) -> Documents Completed (Rule T2 gate)
//   -> Sent to NSDC -> NSDC Approved -> [Awaiting TOT] -> TOT Payment Done -> TOT Scheduled -> TOT In Progress -> Certified
// (-366: "Awaiting TOT" is an optional wait between approval and the payment, from Manish's 8 Dec sheet.)
// with "NSDC Rejected" branching off the submission and looping BACK to Shortlisted, because
// "profile mein kya truti hai vo batate hain... hum isko correct karke wapas bhej rahe hain" is
// the normal case, not the exception. Anything can reach "Dropped" with a reason.
// 2026-08-14: stage names ARE the CEO's recorded-review vocabulary — stored, not labelled.

// Documents that must be on file before a nomination can be prepared. Kept here rather than in
// The floor that applies to every job role. A programme can name its own wider set in
// Program.mandatory_trainer_docs — "industry experience aur teaching experience required hai,
// mendetary hai TVP mein jaane ke lie", and which ones differ BY JOB ROLE (2026-08-12, Manish).
export const MANDATORY_TRAINER_DOCS = ["Aadhaar", "PAN", "Photo", "CV", "Educational Qualification"] as const;

// QA-111 (15/08): exported so the trainer GET can hand the UI the LEGAL next steps —
// the Move drawer used to offer all 11 stages and let the server refuse the pick.
export const TRAINER_FLOW: Record<string, string[]> = {
  // 2026-08-14 CEO vocabulary. The old Docs Pending state merged into Shortlisted (documents
  // are collected while Shortlisted); Rule T2's "papers actually in" check still gates the
  // entry into Documents Completed, which is the only exit that mattered.
  "Fresh Lead": ["Shortlisted", "Dropped"],
  "Shortlisted": ["Documents Completed", "Dropped"],
  "Documents Completed": ["Sent to NSDC", "Shortlisted", "Dropped"],
  "Sent to NSDC": ["NSDC Approved", "NSDC Rejected", "Dropped"],
  // The correct-and-resubmit loop. Also allowed straight back to Sent for a clerical fix.
  "NSDC Rejected": ["Shortlisted", "Sent to NSDC", "Dropped"],
  // -366: approved trainers often wait for a TOT slot before the fee is paid; that wait is now its own
  // stage. It books no money and stamps no date - the payment step still does both.
  "NSDC Approved": ["Awaiting TOT", "TOT Payment Done", "Dropped"],
  "Awaiting TOT": ["TOT Payment Done", "Dropped"],
  "TOT Payment Done": ["TOT Scheduled", "Dropped"],
  "TOT Scheduled": ["TOT In Progress", "Dropped"],
  // A trainer can fail TOT - back to scheduled for a retake, or out.
  "TOT In Progress": ["Certified", "TOT Scheduled", "Dropped"],
  "Certified": ["Dropped"],
  "Dropped": ["Fresh Lead"], // re-open a candidate who comes back later
};

export async function trainerDocSummary(trainerId: string) {
  const [docs, trainer] = await Promise.all([
    TrainerDocument.find({ trainer: trainerId }).select("doc_type verified").lean<any[]>(),
    Trainer.findById(trainerId).select("nominated_for_program").lean<any>(),
  ]);
  // The job role decides the extra paperwork: the five identity documents are the floor for
  // everyone, and a role that demands experience certificates names them on the programme —
  // the union gates. No nomination target yet (early pipeline) → the floor alone applies; the
  // role's extras bite once the vacancy is chosen, which is always before Documents Completed
  // (Rule T3 requires the target by then), so nothing incomplete ever reaches NSDC.
  const required: string[] = [...MANDATORY_TRAINER_DOCS];
  if (trainer?.nominated_for_program) {
    const prog = await Program.findById(trainer.nominated_for_program).select("mandatory_trainer_docs").lean<any>();
    for (const d of prog?.mandatory_trainer_docs ?? []) if (!required.includes(d)) required.push(d);
  }
  const have = new Set(docs.map((d) => d.doc_type));
  const missing = required.filter((t) => !have.has(t));
  return { total: docs.length, required, missing, complete: missing.length === 0, verified: docs.filter((d) => d.verified).length };
}

// 2026-08-26 (RPL compliance, client): every one of the six batch-level document types is
// required for every batch — no partial floor the way MANDATORY_TRAINER_DOCS is a subset of
// TRAINER_DOC_TYPE. Mirrors trainerDocSummary's required/have/missing/complete shape so the
// Documents tab's banner reads the same way both places.
export const REQUIRED_BATCH_DOC_TYPES: readonly string[] = BATCH_DOC_TYPE;

export async function batchDocSummary(batchId: string) {
  const docs = await BatchDocument.find({ batch: batchId }).select("doc_type").lean<any[]>();
  const have = new Set(docs.map((d) => d.doc_type));
  const missing = REQUIRED_BATCH_DOC_TYPES.filter((t) => !have.has(t));
  return { total: docs.length, required: REQUIRED_BATCH_DOC_TYPES, missing, complete: missing.length === 0 };
}

// Mirrors transitionBatch: an explicit edge table, each edge naming its own precondition, and a
// 409 that says what is actually missing rather than "invalid transition".
// -202: every date this pipeline stamps records something that has ALREADY happened, so it cannot
// be in the future — the same rule the batch milestones got in -197. It was missing on BOTH doors
// in this file: the bypass branch and the ordinary path each took opts.date verbatim, so the admin
// dropdown could write "TOT completed 2030" and nothing anywhere would argue. One helper, both
// paths, and correctTrainerDates below uses the same one — two doors in one file disagreeing about
// tomorrow is the shape -198 already shipped once.
function stampDate(d?: Date | string): Date {
  // QA-683 (-203, checker on qa-198): "not empty" is not "is a date". new Date("0") is 1 Jan 2000
  // and new Date("1") is 2001 - both real dates, both in the past, so every downstream guard waves
  // them through. The SHAPE has to be checked, not just the emptiness.
  if (typeof d === "string" && !/^\d{4}-\d{2}-\d{2}/.test(d.trim())) {
    throw new HttpError(400, "That is not a date - write it as 2026-08-14.");
  }
  const on = d ? new Date(d) : new Date();
  if (isNaN(on.getTime())) throw new HttpError(400, "That is not a valid date.");
  if (dayKey(on).getTime() > istToday().getTime()) {
    throw new HttpError(400, "That date is in the future - it records something that has already happened.");
  }
  return on;
}

// ---- trainer-pay #5/#6 (goal-00, 2026-12-09) ------------------------------------------------------------------------
// #5: the TOT payment's amount / payer / mode, given when the stage moves to "TOT Payment Done". All optional (the stage
// importer and old moves carry none); whatever IS given must be real.
export function totPaymentFromPayload(payload: Record<string, unknown> | undefined): { amount?: number; by?: string; mode?: string } {
  const out: { amount?: number; by?: string; mode?: string } = {};
  const a = payload?.tot_paid_amount;
  if (a !== undefined && a !== null && a !== "") {
    const n = typeof a === "number" ? a : typeof a === "string" && a.trim() !== "" ? Number(a) : NaN;
    if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) throw new HttpError(400, "The amount paid for the TOT must be a number above 0.");
    out.amount = Math.round(n * 100) / 100;
  }
  const b = payload?.tot_paid_by;
  if (b !== undefined && b !== null && b !== "") {
    if (typeof b !== "string") throw new HttpError(400, "Who paid must be text (a name).");
    const s = b.trim().replace(/\s+/g, " ");
    if (s.length > 120) throw new HttpError(400, "Keep who paid under 120 characters.");
    if (s) out.by = s;
  }
  const m = payload?.tot_paid_mode;
  if (m !== undefined && m !== null && m !== "") {
    if (!(COST_PAYMENT_MODE as readonly string[]).includes(String(m))) throw new HttpError(400, `Payment mode must be one of: ${COST_PAYMENT_MODE.join(", ")}.`);
    out.mode = String(m);
  }
  return out;
}

// #6: one payment of one of the three configured types. Same words for the single form and every import row.
export type CleanTrainerPayment = { type: string; amount: number; paid_on: Date; paid_by: string; mode: string; reference?: string };
export function validateTrainerPayment(input: Record<string, unknown>, types: string[]): CleanTrainerPayment {
  const type = typeof input.type === "string" ? input.type.trim() : "";
  const hit = types.find((x) => x.toLowerCase() === type.toLowerCase());
  if (!hit) throw new HttpError(400, `Payment type must be one of: ${types.join(", ")}.`);
  const a = input.amount;
  const n = typeof a === "number" ? a : typeof a === "string" && a.trim() !== "" ? Number(a.replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) throw new HttpError(400, "Amount must be a number above 0.");
  const d = parseSheetDate(input.paid_on);
  if (!d) throw new HttpError(400, "Paid on must be a real date (YYYY-MM-DD or DD-MM-YYYY).");
  if (d.toISOString().slice(0, 10) > istDayOf()) throw new HttpError(400, "Paid on cannot be a future date.");
  const by = typeof input.paid_by === "string" ? input.paid_by.trim().replace(/\s+/g, " ") : "";
  if (!by) throw new HttpError(400, "Say who paid (a name).");
  if (by.length > 120) throw new HttpError(400, "Keep who paid under 120 characters.");
  const mode = String(input.mode ?? "").trim();
  const modeHit = (COST_PAYMENT_MODE as readonly string[]).find((x) => x.toLowerCase() === mode.toLowerCase());
  if (!modeHit) throw new HttpError(400, `Payment mode must be one of: ${COST_PAYMENT_MODE.join(", ")}.`);
  const ref = input.reference === undefined || input.reference === null ? "" : String(input.reference).trim();
  if (ref.length > 120) throw new HttpError(400, "Keep the reference under 120 characters.");
  return { type: hit, amount: Math.round(n * 100) / 100, paid_on: d, paid_by: by, mode: modeHit, ...(ref ? { reference: ref } : {}) };
}

// The same payment twice (re-imported sheet, double click): same type, amount, day and reference.
export function trainerPaymentKey(p: { type?: unknown; amount?: unknown; paid_on?: unknown; reference?: unknown }): string {
  const day = p.paid_on ? new Date(p.paid_on as any).toISOString().slice(0, 10) : "";
  return [String(p.type ?? "").toLowerCase(), Number(p.amount ?? 0).toFixed(2), day, String(p.reference ?? "").trim().toLowerCase()].join("|");
}

// Per type (every configured type present, 0 when none) and overall. A payment under a type that has since been
// renamed still counts in the total, and is listed under its own old name.
export function trainerPaymentTotals(payments: { type?: unknown; amount?: unknown }[] | undefined, types: string[]) {
  const by_type: Record<string, number> = Object.fromEntries(types.map((x) => [x, 0]));
  let total = 0;
  for (const p of payments ?? []) {
    const amt = Number(p.amount ?? 0);
    if (!Number.isFinite(amt)) continue;
    const k = String(p.type ?? "");
    by_type[k] = Math.round(((by_type[k] ?? 0) + amt) * 100) / 100;
    total = Math.round((total + amt) * 100) / 100;
  }
  return { by_type, total };
}

export async function transitionTrainer(
  trainerId: string,
  target: string,
  opts: { reason?: string; remarks?: string; date?: Date; payload?: Record<string, unknown>; actor?: string; bypass?: boolean; actorName?: string } = {},
) {
  const t = await Trainer.findById(trainerId);
  if (!t) throw new HttpError(404, "Trainer not found");
  // QA-1745 (REQ-389a): same separator as every other person mention in this file.
  const tName = trainerLabel(t);
  const from = t.pipeline_status ?? "Fresh Lead";
  if (from === target) throw new HttpError(409, `${tName} is already at "${target}".`);
  // Computed once, before the bypass branch, so the bypass cannot skip the check the way it skips
  // the gates. Skipping GATES is what a bypass is for; writing a date from next year is not.
  const when = stampDate(opts.date);
  // Karunn sir, 2026-11-02: a trainer who was TRAINED (Certified) and leaves is "backed out" or "absconding",
  // and the daily digest counts them by that word. The free-text reason stays; this is the category beside it.
  // Required on the bypass path too: a bypass skips gates, not the record of why a trained person left.
  const leaveReason = opts.payload?.unavailable_reason as string | undefined;
  if (target === "Dropped" && from === "Certified" && !(TRAINER_UNAVAILABLE_REASON as readonly string[]).includes(String(leaveReason ?? ""))) {
    throw new HttpError(400, `${tName} is a trained (Certified) trainer. Say why they are leaving: ${TRAINER_UNAVAILABLE_REASON.join(", ")}.`);
  }
  // trainer-pay #5 (reviewer): checked before the bypass branch too - a bypass skips gates, not the check that
  // an amount is a number. Junk is a 400 and nothing on the trainer moves, on either path.
  const totPay: ReturnType<typeof totPaymentFromPayload> = target === "TOT Payment Done" ? totPaymentFromPayload(opts.payload) : {};
  const applyTotPay = () => {
    if (totPay.amount !== undefined) t.tot_paid_amount = totPay.amount;
    if (totPay.by !== undefined) t.tot_paid_by = totPay.by;
    if (totPay.mode !== undefined) t.tot_paid_mode = totPay.mode as any;
  };

  // Rule T8 (Umesh 15/08): a pipeline.bypass holder may set ANY status directly — the
  // use-case is a trainer who already works with us (batch live or done) whose paperwork
  // arrives later. Every gate below (edges, T2 docs, T3 vacancy, T5 TR ID) is skipped;
  // the note and the audit row say so in as many words.
  if (opts.bypass) {
    if (!TRAINER_PIPELINE.includes(target as any)) throw new HttpError(400, `Unknown status "${target}".`);
    // -128 (QA-272): this read "Rule T6 holds even on bypass: …". The code sits mid-sentence rather
    // than leading, so plain() cannot lift it out without leaving a hole — the message says the same
    // thing in the user's words instead. The rule number lives in this comment, where it is useful.
    if (target === "Dropped" && !opts.reason) throw new HttpError(400, "Dropping a trainer needs a reason - that holds even when the status is set directly.");
    if (target === "Certified") {
      const trId = (opts.payload?.tr_id as string) ?? t.tr_id;
      if (trId) t.tr_id = trId; // recorded when given; NOT demanded — that is the point
      t.tot_done_on = when;
      if (!t.available_from) t.available_from = t.tot_done_on;
    }
    if (target === "Dropped") { t.dropped_from_stage = from; t.dropped_reason = opts.reason; t.active = false; if (from === "Certified") t.unavailable_reason = leaveReason; }
    if (from === "Dropped") { t.dropped_reason = undefined; t.active = true; t.unavailable_reason = null; }
    if (target === "TOT Payment Done") applyTotPay();
    t.pipeline_status = target as any;
    t.pipeline_note = `BYPASS by ${opts.actorName ?? "admin"}: ${from} → ${target}${opts.reason ? ` (${opts.reason})` : ""}`;
    await t.save();
    return t;
  }

  const allowed = TRAINER_FLOW[from];
  if (!allowed) throw new HttpError(409, `Unknown pipeline state "${from}".`);
  if (!allowed.includes(target)) {
    throw new HttpError(409,
      `A trainer at "${from}" can only move to ${allowed.map((a) => `"${a}"`).join(" or ")} - not "${target}".`);
  }

  switch (target) {
    case "Documents Completed": {
      // The whole point of the document stage. Nominating someone whose papers are incomplete is
      // what gets the profile bounced back by NSDC, which is the delay this pipeline exists to stop.
      const d = await trainerDocSummary(trainerId);
      if (!d.complete) {
        throw new HttpError(409, `Rule T2: ${tName} is still missing ${d.missing.join(", ")}. Collect every mandatory document before preparing the nomination.`);
      }
      if (!t.nominated_for_location || !t.nominated_for_program) {
        throw new HttpError(409, "Rule T3: say which centre and job role this nomination is for - a nomination is always against a specific vacancy.");
      }
      t.nomination_sent_on = when;
      break;
    }
    case "Sent to NSDC":
      t.nsdc_submitted_on = when;
      break;
    case "NSDC Approved":
      t.nsdc_result_on = when;
      t.nsdc_remarks = undefined;
      break;
    case "NSDC Rejected":
      // Without the remarks nobody downstream knows what to correct before resubmitting.
      if (!opts.remarks) throw new HttpError(400, "Rule T4: record what NSDC said was wrong, so it can be corrected and resent.");
      t.nsdc_result_on = when;
      t.nsdc_remarks = opts.remarks;
      break;
    case "TOT Payment Done": {
      // trainer-pay #5: what was paid, by whom, how - checked before anything on the trainer changes
      t.paid_on = when;
      if (opts.payload?.payment_reference) t.payment_reference = String(opts.payload.payment_reference);
      applyTotPay();
      // "har stage pe cost capture karni hai" — the ₹3250 eligibility fee is a real per-trainer
      // spend, and recording it only on the trainer kept it out of the cost model entirely. One
      // CostEntry per trainer, booked by whoever moved the stage; guarded against doubles so a
      // re-entry into this stage (Dropped → re-opened → paid) doesn't book the fee twice.
      if (opts.actor) {
        const cat = await CostCategory.findOneAndUpdate(
          { name: "Trainer eligibility fee" },
          { $setOnInsert: { name: "Trainer eligibility fee", active: true } },
          { upsert: true, new: true },
        );
        await assertActiveCostCategory(cat._id);
        const already = await CostEntry.findOne({ trainer: t._id, category: cat._id }).lean();
        if (!already) {
          await CostEntry.create({
            entry_date: when,
            trainer: t._id,
            location: t.nominated_for_location || undefined,
            category: cat._id,
            amount: t.tot_paid_amount ?? t.eligibility_payment_amount ?? 3250, // trainer-pay #5: what was actually paid
            note: `NSDC eligibility payment for ${tName}${t.payment_reference ? ` (ref ${t.payment_reference})` : ""}`,
            entered_by: opts.actor,
          });
        }
      }
      break;
    }
    case "TOT Scheduled":
      t.tot_scheduled_on = when;
      break;
    case "Certified": {
      // "TOT certified result aa jata hai... phir SIDH portal mein batch formation karte waqt vo
      // trainer ki profile mangta hai" - the TR ID is the whole reason this pipeline exists.
      const trId = (opts.payload?.tr_id as string) ?? t.tr_id;
      if (!trId) throw new HttpError(400, "Rule T5: a certified trainer needs their NSDC TR ID - it is what the portal asks for when a batch is formed.");
      t.tr_id = trId;
      t.tot_done_on = when;
      if (opts.payload?.tot_certificate_no) t.tot_certificate_no = String(opts.payload.tot_certificate_no);
      if (!t.available_from) t.available_from = when;
      break;
    }
    case "Dropped": {
      if (!opts.reason) throw new HttpError(400, "Rule T6: dropping a trainer needs a reason.");
      // CEO 13/08: "har stage pe Accepted/Rejected dikhna chahiye" — record WHERE the
      // journey ended, so the profile can say "Dropped at Shortlisted" instead of a bare tag.
      t.dropped_from_stage = from;
      // Rule T7: dropping someone who is still running a batch stranded it silently — the batch
      // kept pointing at a trainer who had left, the readiness screen still counted them, and
      // nobody found out until the day the class did not start. Name the batches and make the
      // reassignment happen first; this is the same trap the certificate rejection used to set.
      const booked = await Batch.find({ trainer: trainerId, status: { $in: ACTIVE_BATCH_STATUSES } })
        .select("code status").lean<any[]>();
      if (booked.length) {
        throw new HttpError(409,
          `Rule T7: ${tName} is still assigned to ${booked.map((b) => `${b.code} (${b.status})`).join(", ")}. ` +
          `Reassign ${booked.length === 1 ? "that batch" : "those batches"} to another trainer before dropping them.`);
      }
      t.dropped_reason = opts.reason;
      t.active = false;
      if (from === "Certified") t.unavailable_reason = leaveReason;
      break;
    }
    case "Fresh Lead":
      // Re-opening someone previously dropped.
      t.dropped_reason = undefined;
      t.active = true;
      t.unavailable_reason = null;
      break;
  }

  t.pipeline_status = target as any;
  if (opts.reason && target !== "Dropped") t.pipeline_note = opts.reason;
  await t.save();
  return t;
}

// ---------- Correcting what the pipeline already stamped (-202) ----------
// Umesh, 2026-08-22, on a trainer bypassed straight to Certified: "ek baar values kuch bhi fill ho
// jaati hai toh edit nahi kar pa raha hai... agar koi wrong value set ho gayi toh baad me edit nahi
// kar pa raha hai. Edit ka button bhi de bhai."
//
// He is describing a real hole, not a missing button. The bypass above writes ONLY tot_done_on, so
// the five NSDC/payment/schedule dates were never written and NOTHING in the product could write
// them afterwards: they are deliberately absent from the plain PATCH allow-list, and that door
// answers 200 while writing nothing (QA-523). Meanwhile the Planning grid's gated() cell has been
// telling people "open the trainer to record it there" at a page with nothing to record it with.
//
// So the correction lives HERE, behind the pipeline door, not on the plain allow-list. The
// invariant qa-196 ratified — these fields are not writable through PATCH /api/trainers/:id — stays
// literally true, and gets stronger: they are still written only through this file.
//
// Asked how open it should be, Umesh struck the one gate proposed to him ("team chaahe toh kisi bhi
// trainer ka data edit kar sakti hai — issue yahi hai ki wrong daal di aur theek nahi kar paa rahe").
// So all six are set / change / clear. The ONLY hard refusal is a future date. Every other hazard is
// a warning that names what moved, because refusing would rebuild the trap this door exists to open:
// on a trainer with five dates already filled, correcting the wrong one would mean clearing four
// right ones first, in order.
export const CORRECTABLE_TRAINER_DATES = [
  "nomination_sent_on", "nsdc_submitted_on", "nsdc_result_on", "paid_on", "tot_scheduled_on", "tot_done_on",
] as const;

// The screen's own words for each one, so a refusal or a warning names the row the user is looking
// at rather than the column in the database.
const CORRECTABLE_TRAINER_DATE_LABEL: Record<string, string> = {
  nomination_sent_on: "Nomination sent",
  nsdc_submitted_on: "Sent to NSDC",
  nsdc_result_on: "NSDC result",
  paid_on: "Eligibility payment",
  tot_scheduled_on: "TOT scheduled",
  tot_done_on: "TOT completed",
};

const asDay = (d: any) => new Date(d).toISOString().slice(0, 10);

export async function correctTrainerDates(
  trainerId: string,
  patch: Record<string, unknown>,
  opts: { canMoveCost?: boolean } = {},
) {
  const t = await Trainer.findById(trainerId);
  if (!t) throw new HttpError(404, "Trainer not found");
  // QA-1745 (REQ-389a): same separator as every other person mention in this file.
  const tName = trainerLabel(t);

  // ALLOW-list, never a refuse-list. QA-660 (-200) was exactly this shape one door over: a guard
  // that listed the shapes to REJECT let 0 walk through into new Date(0) and stored 1 Jan 1970.
  // Here: undefined = not touched · null or blank = clear it · a non-empty string = a date ·
  // everything else is refused by name, including 0, false, [] and {}.
  const wanted: Record<string, Date | null> = {};
  for (const field of CORRECTABLE_TRAINER_DATES) {
    const raw = patch[field];
    if (raw === undefined) continue;
    const label = CORRECTABLE_TRAINER_DATE_LABEL[field];
    if (raw === null || (typeof raw === "string" && !raw.trim())) { wanted[field] = null; continue; }
    // QA-683: the shape, not just the type. "0" is a non-empty string that new Date reads as
    // 1 Jan 2000 - a real date, safely in the past, accepted by every check below it.
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw.trim())) {
      throw new HttpError(400, `${label} must be a date like 2026-08-14. Leave it blank to clear it.`);
    }
    const on = new Date(raw);
    if (isNaN(on.getTime())) throw new HttpError(400, `${label} is not a valid date.`);
    if (dayKey(on).getTime() > istToday().getTime()) {
      throw new HttpError(400, `${label} cannot be a future date - it records something that has already happened.`);
    }
    wanted[field] = on;
  }

  // Compare on the calendar day, not the millisecond: a date read back from Mongo and re-sent by a
  // form is the same fact even when the clock time differs, and auditing that as a change would
  // fill the Activity tab with edits nobody made (the QA-081 day-vs-instant rule).
  const changed = Object.keys(wanted).filter((f) => {
    const cur = (t as any)[f] ? dayKey((t as any)[f]).getTime() : null;
    const next = wanted[f] ? dayKey(wanted[f]!).getTime() : null;
    return cur !== next;
  });
  if (!changed.length) return { item: t, before: {}, warnings: [] as string[] };

  const before: Record<string, unknown> = {};
  for (const f of changed) { before[f] = (t as any)[f] ?? null; (t as any)[f] = wanted[f] ?? undefined; }

  const warnings: string[] = [];
  const stage = t.pipeline_status ?? "Fresh Lead";
  const live = await Batch.find({ trainer: t._id, status: { $in: ACTIVE_BATCH_STATUSES } })
    .select("code").lean<any[]>();
  const codes = live.map((b) => b.code).join(", ");

  if (changed.includes("tot_done_on")) {
    // available_from is SEEDED from tot_done_on (both Certified arms above) and never re-derived,
    // and it is one of the four gates on Mark Ready. Correcting the TOT date does not move it, so
    // say what it still holds rather than leaving two screens quietly disagreeing.
    warnings.push(t.available_from
      ? `"Available from" still reads ${asDay(t.available_from)}. It was set from the old TOT date and is not recalculated - change it on the trainer's profile if it should move too.`
      : `"Available from" is not set on this trainer, so nothing else moved with it.`);
    // tot_lead_ok compares this date to each batch's TOT deadline and never consults the stage, so
    // this one moves whatever the trainer's status is.
    if (codes) warnings.push(`The plan lateness flag on ${codes} is recomputed from this date.`);
    // The plan SHAPE only moves when this date is the sole TOT signal. A Certified trainer skips the
    // TOT steps on the status alone, so nothing there changes shape - which is why this is gated on
    // the stage rather than announced every time.
    if (stage !== "Certified" && !!before.tot_done_on !== !!t.tot_done_on) {
      warnings.push(t.tot_done_on
        ? `${tName} is at "${stage}", not Certified, so this date alone now marks the TOT as done: the three TOT steps will DROP OUT of every plan regenerated from here${codes ? ` (${codes})` : ""}.`
        : `${tName} is at "${stage}", so clearing this date brings the three TOT steps BACK into every plan regenerated from here${codes ? ` (${codes})` : ""}.`);
    }
  }

  if (changed.includes("paid_on")) {
    // The fee is a real per-trainer spend that lives in the cost model, and it carries its own
    // entry_date. This door NEVER creates one: posting a cost goes through an approval gate that
    // trainers.manage does not stand in for, and a second, quieter money door is worse than a
    // mismatched date somebody can see.
    const cat = await CostCategory.findOne({ name: "Trainer eligibility fee" }).lean<any>();
    const entry = cat ? await CostEntry.findOne({ trainer: t._id, category: cat._id }) : null;
    if (!entry) {
      warnings.push(`There is no eligibility-fee entry in Costs for ${tName} - a trainer moved by bypass never books one. This records the payment on the profile only.`);
    } else if (!t.paid_on) {
      // QA-687 (checker on qa-202): this arm used to fall through to "someone with cost rights has
      // to move it", which told a Costs-right holder they lacked a right they were holding. Clearing
      // the date is not a permission problem at all - there is simply no date left to move the
      // entry to, and deleting money because a profile field was blanked is not this door's call.
      warnings.push(`The payment date was cleared, so there is nothing to move the Costs entry to. It still carries ${asDay(entry.entry_date)} - change or remove it in Costs if the payment did not happen.`);
    } else if (opts.canMoveCost) {
      const wasOn = entry.entry_date;
      entry.entry_date = t.paid_on;
      await entry.save();
      await audit({ entity: "CostEntry", entityId: entry._id, field: "entry_date", oldValue: wasOn, newValue: entry.entry_date });
      warnings.push(`The eligibility-fee entry in Costs was moved to ${asDay(t.paid_on)} as well.`);
    } else {
      warnings.push(`The eligibility-fee entry in Costs still carries ${asDay(entry.entry_date)}. Moving it is a Costs change and needs that right - ask an Admin, or have someone who has it re-date the entry.`);
    }
  }

  // Order is a data-quality nicety here, not a computation - nothing in this product reads these six
  // against each other. So it is SAID and never refused. Centres do pay the fee before the NSDC
  // verdict lands, and TOT sometimes starts before the money clears, so a strict version would
  // refuse arrangements that are simply true.
  const filled = CORRECTABLE_TRAINER_DATES.filter((f) => !!(t as any)[f]);
  for (let i = 1; i < filled.length; i++) {
    const prev = filled[i - 1], cur = filled[i];
    if (dayKey((t as any)[cur]).getTime() < dayKey((t as any)[prev]).getTime()) {
      warnings.push(`${CORRECTABLE_TRAINER_DATE_LABEL[cur]} is earlier than ${CORRECTABLE_TRAINER_DATE_LABEL[prev]}. Saved as typed - worth a look.`);
    }
  }

  await t.save();
  return { item: t, before, warnings };
}

// ---------- Attendance-in-hours (R-D, CEO 14/08 [33:35, 42:15]) ----------
// "Without number of hours we don't know if the student has qualified for the next stage."
// One computation, shared by the public per-student portal and the batch Attendance tab —
// two copies of a threshold formula is how two screens end up disagreeing about the same
// student (the QA-045 lesson, money edition).
export function requiredAssessmentHours(program: any, minPct: number): number {
  // Real QP hours when recorded; duration_days × 8 (the full-day session) until then.
  const programHours = program?.hours || (program?.duration_days ?? 15) * 8;
  return Math.ceil((programHours * minPct) / 100);
}
// QA-085 (checker, 14/08): the old fallback credited a slot-less batch 8 hours a day —
// the longer of the two legal session lengths — which could turn the green
// "qualified for assessments" mark ON for hours never attended. Unknown slot now returns
// null: the caller shows "no slot on the batch" instead of assuming, and the green verdict
// comes from PORTAL hours alone.
export { slotHoursPerDay };

// QA-093 (-70): when the scheme master carries VALID absolute hours, the bar IS
// min_required_hours. The old path collapsed them to a rounded percentage and re-multiplied
// by program.hours — whenever program.hours ≠ scheme.total_hours the required number silently
// stopped equalling what the Admin typed into the master. The pct path stays as the honest
// fallback for schemes without data (Defaults guess, labelled "defaults").
export async function assessmentHoursBar(
  scheme: string | undefined,
  program: any,
  fallbackPct: number,
): Promise<{ requiredHours: number; minPct: number; source: "scheme" | "defaults" }> {
  if (scheme) {
    const s = await Scheme.findOne({ name: scheme, active: true }).select("total_hours min_required_hours").lean<any>();
    if (s && Number.isFinite(s.total_hours) && Number.isFinite(s.min_required_hours)
      && s.total_hours > 0 && s.min_required_hours > 0 && s.min_required_hours <= s.total_hours) {
      return { requiredHours: s.min_required_hours, minPct: Math.round((s.min_required_hours / s.total_hours) * 100), source: "scheme" };
    }
  }
  return { requiredHours: requiredAssessmentHours(program, fallbackPct), minPct: fallbackPct, source: "defaults" };
}

// (slotHoursPerDay moved to slot-rules.ts in -70 — client-safe for the Daily Execution
// summary; re-exported below so the two server routes keep their import path.)

// QA-070 (-70): the per-member hours verdict, extracted — the batch Attendance tab and the
// public portal carried byte-identical inline copies, and the roster + closure surfaces are
// about to become the third and fourth callers. QA-085/086 rules preserved verbatim: our
// hours are days × slot (null when the batch has no slot — never an assumed 8), and the
// GREEN verdict comes from the portal's hour meter ALONE.
export function memberAttendedHours(opts: {
  internalDays: number;
  hoursPerDay: number | null;
  govtMinutes?: number | null;
  requiredHours: number;
}): { our_hours: number | null; govt_hours: number | null; attended_hours: number | null; basis: "portal" | "estimate" | null; qualified: boolean } {
  const govt_hours = opts.govtMinutes != null ? Math.round(opts.govtMinutes / 60) : null;
  const our_hours = opts.hoursPerDay != null ? Math.round(opts.internalDays * opts.hoursPerDay) : null;
  return {
    our_hours,
    govt_hours,
    attended_hours: govt_hours ?? our_hours,
    basis: govt_hours != null ? "portal" : our_hours != null ? "estimate" : null,
    qualified: govt_hours != null && govt_hours >= opts.requiredHours,
  };
}

// ---------- The eligibility VERDICT, and when it is honest to give one (-109) ----------
// Umesh, 17/08: "jo humne student ke step-by-step journey banayi thi — documents update ho gaye,
// registration ho gaya, NSDC portal pe registration ho gaya, batch assigned ho gaya… jab batch
// assigned ho jayega tab wo ENROLLED student me convert hoga, aur enrolled student ke liye ye
// not-eligible wala hoga na. Pehli register karke hi na aa jaye upar."
//
// He is right, and production was worse than the complaint. Measured on 17/08: BHA-SPIT-02 read
// "not eligible" for all 31 students THREE DAYS into a fifteen-day programme; BHA-SPIT-01 read it
// for all 45 purely because that file's decimal hours never parsed (-106); CHI-DST-03 read it for
// all 45 with no import at all; on DST-01, 20 of the 29 had no hours on record whatsoever. So a
// MISSING-DATA state and an UNFINISHED COURSE were both being rendered as a negative verdict about
// a real student — on the very screen where certificates get decided.
//
// Two gates, therefore, and this is the only place either is decided:
//   1. the JOURNEY gate (Umesh's answer) — an eligibility verdict belongs to an ENROLLED student.
//      Before that the honest thing to show is where they are in the journey.
//   2. the TIME gate — "not eligible" is a verdict, so it waits until the course is actually over.
//      While it runs, a student below the bar is IN PROGRESS, not rejected.
// -153 cycle 2 (QA-413): the bucket list in the attendance route was six hand-typed strings against
// a union that has now grown twice (trainer in -127, awaiting_match in -153). The only thing keeping
// the -109 invariant true - that the buckets partition the roster - was somebody remembering to edit
// both places. A guard made of memory is the thing this project keeps paying for. The union and the
// list are ONE value now, so a new state joins the buckets by existing.
export const ELIGIBILITY_STATES = [
  "qualified", "in_progress", "no_hours", "awaiting_match", "not_eligible", "not_enrolled", "trainer",
] as const;
export type EligibilityState = (typeof ELIGIBILITY_STATES)[number];

export type EligibilityVerdict = {
  // -127 (QA-180): "trainer" is a state, not a verdict. A portal export carries the centre's own
  // trainers alongside its students, and eligibility is a question that was never asked of them —
  // so they get their own state rather than being squeezed into a student one. eligibilityVerdict()
  // itself never RETURNS it (it is only ever called about a student); the govt-attendance grid,
  // which is the one screen that sees non-student rows, constructs it.
  // -153 (QA-393): "awaiting_match" splits the one honest half off no_hours. no_hours says the
  // export never arrived; awaiting_match says it DID and the row is not attached to this student
  // yet. Both are "we cannot judge you", and telling them apart is the whole point - one is a
  // missing file somebody must go and fetch, the other is two clicks on a screen we already ship.
  state: EligibilityState;
  label: string;
  detail: string;
  qualified: boolean; // kept for every existing caller — true ONLY for a real pass of the bar
};
// -153 cycle 3 (QA-419): the ONE gate. Three surfaces consulted unresolvedPortalRowsByName with
// three different conditions - eligibilityVerdict behind the -109 journey gate, members/route.ts
// and the public route behind none - so a not-enrolled student got three different answers about
// one unattached row. The question "is a portal row waiting to be attached to this name" has
// nothing to do with enrolment: it is a fact about data. Enrolment gates the ELIGIBILITY VERDICT,
// which is a different question and keeps its own gate below.
export function awaitingMatchFor(opts: {
  basis: "portal" | "estimate" | null;
  hit?: { count: number; hours_minutes: number | null; refs?: { rowId: string; importId: string }[] } | null;
}): { count: number; hours_minutes: number | null; refs?: { rowId: string; importId: string }[] } | null {
  // A member the portal has already answered for is never pulled back into limbo by a namesake.
  if (opts.basis === "portal") return null;
  return opts.hit && opts.hit.count > 0 ? opts.hit : null;
}

export function eligibilityVerdict(opts: {
  enrollmentStatus?: string | null;   // BatchMember.enrollment_status — "Completed" = enrolled (Rule 21)
  sidhStatus?: string | null;         // where the candidate is in portal registration
  attendedHours: number | null;       // from memberAttendedHours — portal hours, or null
  requiredHours: number;
  basis: "portal" | "estimate" | null;
  courseFinished: boolean;            // batch past teaching, or the portal's own working days complete
  // -153 (QA-393): unattached portal rows answering to this student's name, from
  // unresolvedPortalRowsByName(). Present = the export carries hours under this name but the row
  // has not been resolved onto a student. NEVER a route to `qualified` - QA-085 stands: only a
  // row the ERP has actually attached to this person may move their hours.
  awaitingMatch?: { count: number; hours_minutes: number | null } | null;
  // -156 (QA-439): how many LIVE members of this batch answer to this student's name. "under this
  // name" is defensible; "not attached to THIS STUDENT yet" asserts the row IS theirs - which is
  // precisely what nobody knows while two people share the name.
  sameNameMembers?: number;
}): EligibilityVerdict {
  const { enrollmentStatus, sidhStatus, attendedHours, requiredHours, basis, courseFinished, awaitingMatch, sameNameMembers } = opts;

  // 1. The journey gate. A candidate who has not finished enrolling has not started earning hours,
  //    so "eligible / not eligible" is not a question that has been asked of them yet.
  if (enrollmentStatus !== "Completed") {
    const where = sidhStatus === "Registration Failed" ? "portal registration failed"
      : sidhStatus !== "Registered" ? "portal registration pending"
        : enrollmentStatus === "In Progress" ? "enrolment in progress"
          : "not enrolled yet";
    return {
      state: "not_enrolled", qualified: false,
      label: "Not enrolled yet",
      detail: `${where} — attendance hours are counted once the student is enrolled, so there is no eligibility verdict to give yet`,
    };
  }

  // 2. Qualified is the one verdict that never needs to wait: the bar has been cleared.
  //    QA-085 holds — only the PORTAL's hour meter can produce it, never an estimate.
  if (basis === "portal" && attendedHours != null && attendedHours >= requiredHours) {
    return { state: "qualified", qualified: true, label: "Qualified", detail: `${attendedHours} of ${requiredHours} hrs on the government portal` };
  }

  // 3. No hours at all is missing DATA, and saying "not eligible" about it is a lie about a student.
  //
  // -153 (QA-393): but "missing" has two causes and they need different people to do different
  // things. Before -153 both read as "the export has not been imported", which was a false
  // sentence about the two Sachin Kumars on AVP-GURU-RPLAVP-DST-02 - imported three times, hours
  // stored, ambiguous only because they share a name. It was simultaneously the RIGHT sentence for
  // the other eight members of that batch, and that is exactly what made it dangerous: an operator
  // who checks one of the eight, finds it accurate, and then trusts the line for all ten.
  if (attendedHours == null || basis !== "portal") {
    if (awaitingMatch && awaitingMatch.count > 0) {
      // Whole hours, via the SAME rounding memberAttendedHours uses (Math.round(min / 60)). A
      // second convention here would have this line reading 63.2 hrs beside a grid reading 63.
      // -153 cycle 2 (QA-410): say only what the row actually holds. A row whose hours column the
      // importer could not read is still a row waiting to be matched - but claiming it "DOES carry
      // hours" about a null trades one confident falsehood for another, which is the exact shape
      // this state exists to end. The wording it replaced was careful to allow for an unreadable
      // column; this must be too.
      const mins = awaitingMatch.hours_minutes;
      // -156 (QA-439): when more than one student here answers to this name, a single unattached
      // row cannot be said to be ANY of theirs - resolving it is what decides whose it is. The
      // figure is still worth stating, because it is what the export holds under the name; what
      // must not be said is "yours".
      if ((sameNameMembers ?? 1) > 1) {
        return {
          state: "awaiting_match", qualified: false,
          label: "Portal hours waiting on a match",
          detail: `${sameNameMembers} students in this batch share this name, and the export carries ${awaitingMatch.count === 1 ? "one row" : `${awaitingMatch.count} rows`} under it${mins != null && awaitingMatch.count === 1 ? ` (${Math.round(mins / 60)} hrs)` : ""} - which of them it belongs to is exactly what has not been decided yet. Open the import on the Government Attendance screen and pick the right person; nobody's hours can move until then`,
        };
      }
      return {
        state: "awaiting_match", qualified: false,
        label: "Portal hours waiting on a match",
        detail: awaitingMatch.count > 1
          ? `the export carries ${awaitingMatch.count} rows under this name and none is attached to a student yet - open the import on the Government Attendance screen and pick the right person for each, and whatever they hold lands by itself`
          : mins != null
            ? `the export DOES carry ${Math.round(mins / 60)} hrs under this name - the row is just not attached to this student yet; resolve it on the Government Attendance screen and the hours land by themselves`
            : `the export carries a row under this name but its hours column could not be read - attach the row on the Government Attendance screen, and re-import if the hours are still blank after that`,
      };
    }
    return {
      state: "no_hours", qualified: false,
      label: "No portal hours yet",
      detail: "the government portal export for this student has not been imported (or its hours column could not be read) — nothing is known about their attendance yet",
    };
  }

  // 4. Below the bar. While the course runs that is progress, not a verdict.
  if (!courseFinished) {
    return {
      state: "in_progress", qualified: false,
      label: `${attendedHours} of ${requiredHours} hrs so far`,
      detail: `still ${Math.max(0, requiredHours - attendedHours)} hrs short, and the course is still running — this is progress, not a verdict`,
    };
  }
  return {
    state: "not_eligible", qualified: false,
    label: "Not eligible",
    detail: `${attendedHours} of ${requiredHours} hrs and the course is over — short by ${Math.max(0, requiredHours - attendedHours)} hrs (no certificate without a Pass, and no assessment without the hours)`,
  };
}

// Has this cohort finished teaching? Either the batch has left Active, or the portal's own
// working-day count has reached the programme's length — whichever says "over" first.
// A-09 (24-Aug issues sheet). THE ONE PLACE the per-member eligibility verdict is assembled.
//
// Until this existed, `eligibilityVerdict` above was a pure function that anybody could call - and
// exactly one caller knew how to feed it. `api/batches/[id]/attendance/route.ts` assembled its eight
// inputs (the hours bar, slot hours per day, the newest matched portal row per candidate, the
// day-wise logs, the unattached-rows-by-name map, the same-name count, the portal working days and
// whether the course is over) inline in the route. So the SCREEN could say "Not eligible" while the
// door that decides a Pass had no way to ask the same question.
//
// That is why the not-eligible Pass had no guard: writing one meant assembling those eight inputs a
// second time, in a second place, which is the drift ARCHITECTURE.md 3.1 catalogues (QA-273 is the
// same shape - two doors, one rule, and they disagreed). Extracted here so the route and the write
// door read ONE derivation. The route's output is unchanged; it now calls this and spreads the rows.
/**
 * The dropout SUGGESTION, and the emphasis matters: this proposes, a person disposes. Nothing in
 * this file drops anybody - the client and Umesh settled that on the call 2026-09-02, both sides,
 * in the same words: "auto drop nahi karega system" / "wo humse click karwayega tabhi karega".
 *
 * The client's MAIL asked for "not attended for more than one day = dropout". That rule is NOT
 * built here, and the honest reason is narrower than "not computable" (QA-1789 - the checker
 * disproved that wording): our OWN DailyLog.present_member_ids is day-wise and is walked a few
 * lines below, so consecutive absence is derivable from internal logs. It is not used because
 * (a) the recorded call superseded the mail with two different reasons, and (b) QA-085 - internal
 * logs are an estimate and an estimate must not decide who gets removed from a batch. What the
 * GOVERNMENT export cannot answer is which days were missed; that much is true of it. Two reasons,
 * and the call gave both:
 *
 *   1. "jo candidates ek din ke baad gayab ho gaye ... unko remove kar dete hain" - people who
 *      stopped coming are inflating the enrolled count. Cumulative days-present that has NOT MOVED
 *      while the BATCH's own working days advanced is exactly that (QA-1785 - comparing uploads
 *      rather than periods flagged people who were actively attending).
 *   2. "ye nau nau ghante wale to kabhi complete nahi kar payenge ... ab to do-teen din hi batch
 *      chalenge" - the trainer's own arithmetic: hours that cannot reach the bar in the days left.
 *      That one is pure projection and needs no absence data at all.
 *
 * Deliberately NOT suggested: anyone already qualified (they met the bar - dropping them would
 * destroy the very outcome), anyone already departed, and anyone whose hours are an internal
 * estimate rather than the portal's meter (QA-085: an estimate never decides anything).
 */
export function dropoutSignalFor(x: {
  left_on: unknown; qualified: boolean | null; basis: string | null;
  latest?: { total_days_present?: number | null } | null;
  prev?: { total_days_present?: number | null } | null;
  attendedHours: number | null; requiredHours: number;
  hoursPerDay: number | null; today: Date; batchEnd: Date | null;
}): null | {
  stopped_coming: boolean; cannot_reach_bar: boolean;
  days_present: number | null; days_present_prev: number | null;
  remaining_days: number | null; projected_hours: number | null;
} {
  if (x.left_on) return null;            // already gone; nothing to suggest
  if (x.qualified === true) return null; // met the bar - never suggest dropping a pass
  if (x.basis !== "portal") return null; // QA-085: an estimate decides nothing, here least of all

  const days = x.latest?.total_days_present ?? null;
  const prevDays = x.prev?.total_days_present ?? null;
  // Strictly "has not moved": equal, or (defensively) gone backwards. `prev` is supplied only when
  // an earlier row exists from a period with FEWER working days (QA-1785), so reaching here already
  // means the batch itself moved on while this person's total did not. One import - or several
  // uploads of the same period - gives no prior observation, prevDays is null, and this stays FALSE:
  // that is absence of evidence, not evidence of absence, and the two must not be confused on a
  // screen proposing to remove somebody from a batch.
  const stopped = days != null && prevDays != null && days <= prevDays;

  // QA-1822: this used to be `program.duration_days - portalWorkingDays` - the PORTAL's
  // self-reported cumulative working-day counter subtracted from the programme's configured
  // length, which never once touched a real date. The portal counter can reach the programme's
  // duration while the batch's own calendar (`batchEnd`) still has days to run, and that read
  // as "no scheduled days left" on a batch that visibly had six days left before it closed. The
  // trainer's own arithmetic that this signal exists to model - "ab to do-teen din hi batch
  // chalenge" - is about REAL days left, so this is the calendar itself: whole days between
  // today and the batch's effective end (`actual_end ?? planned_end`), never negative.
  const remaining = x.batchEnd != null
    ? Math.max(0, Math.ceil((x.batchEnd.getTime() - x.today.getTime()) / 86_400_000))
    : null;
  const projected = x.attendedHours != null && remaining != null && x.hoursPerDay != null
    ? x.attendedHours + remaining * x.hoursPerDay
    : null;
  const cannotReach = projected != null && projected < x.requiredHours;

  if (!stopped && !cannotReach) return null;
  return {
    stopped_coming: stopped,
    cannot_reach_bar: cannotReach,
    days_present: days,
    days_present_prev: prevDays,
    remaining_days: remaining,
    projected_hours: projected == null ? null : Math.round(projected),
  };
}

// ---------- One member's training picture, and the government figure that belongs to ITS batch (-342) ----------
// Umesh 2026-11-03: a student now has several batches over time, and the portal and the staff drawer have to
// show every one. The public per-member page (public/attendance/[token]) already computed everything a card
// needs - days held and present, hours against the bar, eligibility, result and certificate - inline in its
// route. It lives here now so the portal's "My courses", the admin candidate History and that page read ONE
// computation; the page's own payload is unchanged.

// The government-portal figure is a property of the (candidate, batch) PAIR. It used to be looked up by
// candidate alone, so a finished batch's hours showed under the next batch (public page, batch roster,
// Attendance tab). Rows come back in `order` of createdAt (-1 = newest first), keyed `${candidate}|${batch}`.
// A matched row that carries NO batch (a centre-wide import before the matcher stamped one - 1 such row in
// production at -342) is used only for a candidate with exactly ONE seat anywhere: with several seats it
// cannot be said whose it is, and the answer is "none", never a guess.
export async function matchedGovtRowsByMember(
  pairs: { candidate: unknown; batch: unknown }[],
  order: 1 | -1 = -1,
): Promise<Map<string, any[]>> {
  const out = new Map<string, any[]>();
  const clean = pairs.filter((p) => p.candidate && p.batch);
  if (!clean.length) return out;
  const wanted = new Set(clean.map((p) => `${p.candidate}|${p.batch}`));
  const cands = [...new Set(clean.map((p) => String(p.candidate)))];
  const batches = [...new Set(clean.map((p) => String(p.batch)))];
  const rows = await GovtAttendanceRow.find({ candidate: { $in: cands }, match_status: "Matched", batch: { $in: [...batches, null] } })
    .sort({ createdAt: order })
    .select("candidate batch total_days_present total_working_days total_hours_minutes total_hours_raw createdAt import")
    .lean<any[]>();
  const orphanCands = [...new Set(rows.filter((r) => !r.batch).map((r) => String(r.candidate)))];
  const seatCount = new Map<string, number>();
  if (orphanCands.length) {
    const seats = await BatchMember.find({ candidate: { $in: orphanCands } }).select("candidate").lean<any[]>();
    for (const s of seats) seatCount.set(String(s.candidate), (seatCount.get(String(s.candidate)) ?? 0) + 1);
  }
  for (const r of rows) {
    const keys: string[] = [];
    if (r.batch) keys.push(`${r.candidate}|${r.batch}`);
    else if (seatCount.get(String(r.candidate)) === 1) {
      for (const p of clean) if (String(p.candidate) === String(r.candidate)) keys.push(`${p.candidate}|${p.batch}`);
    }
    for (const k of keys) {
      if (!wanted.has(k)) continue;
      const list = out.get(k);
      if (list) list.push(r); else out.set(k, [r]);
    }
  }
  return out;
}

/** What a seat is called to the person holding it: left it, finished it, had it cancelled, or still on it. */
export function seatStateOf(m: { left_on?: unknown }, batchStatus?: string | null): "Dropped" | "Completed" | "Cancelled" | "Running" {
  if (m.left_on) return "Dropped";
  if (batchStatus === "Completed" || batchStatus === "Closed") return "Completed";
  if (batchStatus === "Cancelled") return "Cancelled";
  return "Running";
}

// One summary per BatchMember id, every query batched with $in. Callers pick the fields they expose - nothing
// here is a response shape. A departed seat (left_on) carries its days and result but none of the live hours
// verdict: the public page tells a person who left only that they left (2026-08-25, Ashish Rana), and
// `live` is null for them so no caller can quote an eligibility verdict about a course they are not on.
export async function memberTrainingSummary(memberIds: unknown[]): Promise<Map<string, any>> {
  const out = new Map<string, any>();
  const ids = [...new Set(memberIds.map(String))];
  if (!ids.length) return out;
  const members = await BatchMember.find({ _id: { $in: ids } })
    .select("candidate batch joined_on left_on released_on")
    .populate({ path: "candidate", select: "name sidh_status" })
    .populate({
      path: "batch", select: "code status slot_start slot_end actual_start planned_start planned_end trainer location program",
      populate: [
        { path: "program", select: "name hours duration_days scheme" },
        { path: "location", select: "name" },
        { path: "trainer", select: "name" },
      ],
    }).lean<any[]>();
  const batchIds = [...new Set(members.map((m) => String(m.batch?._id ?? "")).filter(Boolean))];
  const candIds = [...new Set(members.map((m) => String(m.candidate?._id ?? "")).filter(Boolean))];
  const [logs, closures, results, defaults, govt] = await Promise.all([
    DailyLog.find({ batch: { $in: batchIds } }).select("batch log_date present_member_ids").sort({ log_date: 1 }).lean<any[]>(),
    Closure.find({ batch: { $in: batchIds } }).select("batch assessment_date").lean<any[]>(),
    CandidateResult.find({ batch: { $in: batchIds }, candidate: { $in: candIds } })
      .select("batch candidate result score certificate_status certificate_no certificate_date reassessment_required reassessment_date").lean<any[]>(),
    getDefaults(),
    matchedGovtRowsByMember(members.filter((m) => !m.left_on).map((m) => ({ candidate: m.candidate?._id, batch: m.batch?._id })), -1),
  ]);
  const logsByBatch = new Map<string, any[]>();
  for (const l of logs) { const k = String(l.batch); const a = logsByBatch.get(k); if (a) a.push(l); else logsByBatch.set(k, [l]); }
  const closureByBatch = new Map(closures.map((c) => [String(c.batch), c]));
  const resultByPair = new Map(results.map((r) => [`${r.batch}|${r.candidate}`, r]));
  const barByProgram = new Map<string, Promise<{ requiredHours: number; minPct: number }>>();
  const unresolvedByBatch = new Map<string, ReturnType<typeof unresolvedPortalRowsByName>>();

  for (const m of members) {
    const batch = m.batch, bid = String(batch?._id ?? ""), cid = String(m.candidate?._id ?? "");
    const mid = String(m._id);
    const days = (logsByBatch.get(bid) ?? []).map((l) => ({
      date: l.log_date,
      present: (l.present_member_ids ?? []).some((x: unknown) => String(x) === mid),
    }));
    const internalDays = days.filter((d) => d.present).length;
    const res = resultByPair.get(`${bid}|${cid}`) ?? null;
    const summary: any = {
      member_id: mid,
      joined_on: m.joined_on ?? null, left_on: m.left_on ?? null, released_on: m.released_on ?? null,
      state: seatStateOf(m, batch?.status),
      candidate: m.candidate ? { _id: m.candidate._id, name: m.candidate.name, sidh_status: m.candidate.sidh_status ?? null } : null,
      batch: batch ? { _id: batch._id, code: batch.code, status: batch.status } : null,
      program: batch?.program?.name ?? null,
      centre: batch?.location?.name ?? null,
      trainer: batch?.trainer?.name ?? null,
      start_date: batch?.actual_start ?? batch?.planned_start ?? null,
      end_date: batch?.planned_end ?? null,
      days, internal_days_present: internalDays, days_held: days.length,
      result_row: res,
      // The decided outcome only: a "Pending" row is the absence of a record (hasRecordedResult).
      result: res && hasRecordedResult(res) ? String(res.result) : null,
      live: null,
    };
    if (!m.left_on && batch) {
      const pk = String(batch.program?._id ?? "");
      if (!barByProgram.has(pk)) barByProgram.set(pk, assessmentHoursBar(batch.program?.scheme, batch.program, defaults.min_attendance_pct ?? 50));
      // QA-093 (-70): scheme's ABSOLUTE min_required_hours is the bar when the master has it.
      const { requiredHours, minPct } = await barByProgram.get(pk)!;
      const hoursPerDay = slotHoursPerDay(batch); // null when the batch has no slot (QA-085)
      const govtRow = govt.get(`${cid}|${bid}`)?.[0] ?? null;
      // QA-070 (-70): shared verdict - green from PORTAL hours alone; estimate labelled; no assumed 8.
      const h = memberAttendedHours({ internalDays, hoursPerDay, govtMinutes: govtRow?.total_hours_minutes, requiredHours });
      // -153 cycle 2/3 (QA-409/QA-419): an unattached portal row answering to this name, consulted only when the
      // portal has NOT already answered for this student (awaitingMatchFor), and QA-439's namesake count.
      let uq = unresolvedByBatch.get(bid);
      if (!uq) { uq = unresolvedPortalRowsByName({ batchId: batch._id, locationId: batch.location?._id ?? batch.location }); unresolvedByBatch.set(bid, uq); }
      const awaiting = awaitingMatchFor({ basis: h.basis, hit: (await uq).get(nameKey(m.candidate?.name)) });
      let sameNameMembers = 1;
      if (awaiting) {
        const others = await BatchMember.find({ batch: batch._id, left_on: null, _id: { $ne: m._id } }).populate("candidate", "name").select("candidate").lean<any[]>();
        const nk = nameKey(m.candidate?.name);
        sameNameMembers = 1 + others.filter((o) => nameKey(o.candidate?.name) === nk).length;
      }
      summary.live = {
        govt: govtRow ? {
          days_present: govtRow.total_days_present,
          working_days: govtRow.total_working_days,
          hours: govtRow.total_hours_minutes != null ? Math.round(govtRow.total_hours_minutes / 60) : null,
          hours_raw: govtRow.total_hours_raw,
          as_of: govtRow.createdAt,
        } : null,
        program_hours: batch.program?.hours || (batch.program?.duration_days ?? 15) * 8,
        min_attendance_pct: minPct,
        required_hours: requiredHours,
        attended_hours: h.attended_hours,
        hours_basis: h.basis,
        awaiting_match: awaiting ? { count: awaiting.count, same_name_members: sameNameMembers } : null,
        remaining_hours: awaiting ? null : (h.attended_hours != null ? Math.max(0, requiredHours - h.attended_hours) : null),
        eligible: h.govt_hours != null && h.govt_hours >= requiredHours,
        assessment_date: closureByBatch.get(bid)?.assessment_date ?? null,
      };
    }
    out.set(mid, summary);
  }
  return out;
}

export async function batchAttendanceRows(batchId: string) {
  const batch = await Batch.findById(batchId).populate("program", "name hours duration_days scheme").lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");

  const [members, logs, defaults] = await Promise.all([
    BatchMember.find({ batch: batchId }).populate("candidate", "name phone sidh_candidate_id sidh_status").lean<any[]>(),
    DailyLog.find({ batch: batchId }).select("log_date present_member_ids").sort({ log_date: 1 }).lean<any[]>(),
    getDefaults(),
  ]);

  const { requiredHours, minPct, source: minPctSource } =
    await assessmentHoursBar(batch.program?.scheme, batch.program, defaults.min_attendance_pct ?? 50);
  const hoursPerDay = slotHoursPerDay(batch);

  // -342: THIS batch's portal rows only. Keyed by candidate alone, a finished batch's cumulative figure became
  // the new batch's (matchedGovtRowsByMember: the (candidate, batch) pair, oldest first as the dropout signal needs).
  const govtRows = [...(await matchedGovtRowsByMember(
    members.filter((m) => m.candidate?._id).map((m) => ({ candidate: m.candidate._id, batch: batchId })), 1,
  )).values()].flat().sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  const govtByCand = new Map(govtRows.map((r) => [String(r.candidate), r]));
  const govtPrevByCand = new Map<string, any>();
  // Dropout signal (client call 2026-09-02, filed verbatim in qa/feedback-inbox.md). The portal
  // export is CUMULATIVE per person (models/index.ts:964-968) - a running total, never a day-wise
  // register - so what it CAN show is that somebody's total stopped moving.
  //
  // QA-1785 (checker, cycle 1): cycle 1 keyed the prior observation off the IMPORT ID, and claimed
  // in three places that this made a re-upload of the same file harmless. It did the opposite. A
  // second upload of identical figures is a NEW import id, so it read as a fresh observation of zero
  // progress and flagged a member who had just gone 2 -> 6 days as having stopped coming. One
  // corrective re-upload would have flagged every non-qualified member of the batch - the very
  // false-positive shape this unit rejected the client's mail rule for.
  //
  // The prior observation must therefore be an earlier PERIOD, not merely an earlier upload. The
  // export carries the batch's own progress in `total_working_days`, so: the previous row is the
  // most recent one taken when the batch had had FEWER working days. Two uploads covering the same
  // period yield no prior observation at all and no signal - which is correct, because re-uploading
  // a file tells you nothing new about attendance.
  {
    const byCand = new Map<string, any[]>();
    for (const r of govtRows) {
      const cid = String(r.candidate);
      const list = byCand.get(cid);
      if (list) list.push(r); else byCand.set(cid, [r]);
    }
    for (const [cid, list] of byCand) {
      const latest = list[list.length - 1];
      const latestWd = Number(latest?.total_working_days ?? 0);
      for (let i = list.length - 2; i >= 0; i--) {
        if (Number(list[i]?.total_working_days ?? 0) < latestWd) { govtPrevByCand.set(cid, list[i]); break; }
      }
    }
  }

  const awaitingByName = await unresolvedPortalRowsByName({ batchId, locationId: batch.location });
  // QA-1772: deliberately a SECOND call, scoped to this batch alone (no locationId). The map above
  // must keep its location arm - that is how a member with no hours learns their row arrived on a
  // centre-wide import - but a COUNT printed on one batch's Overview may only describe that batch.
  const unresolvedHereByName = await unresolvedPortalRowsByName({ batchId });
  // QA-1776: and a THIRD scope, because the fix above has a cost and no screen was paying it. Rows
  // from an export filed against the CENTRE land `batch: null` (api/govt-attendance/route.ts:283 -
  // `batch: r.batch ?? batchId`, and an unmatched row has no candidate, so no r.batch and no
  // fallback). The batch-only count cannot see them, which is right; the result was that such rows
  // appeared on NO batch's caveat at all - measured b1 0, b2 0 while that import's own screen read
  // not_enrolled_count 2. That is exactly the Ashvini Vijay Chand Yadav / CAN_41052988 case that
  // produced QA-1763 in the first place, returning by another door.
  const unresolvedCentreByName = batch.location
    ? await unresolvedPortalRowsByName({ batchId: null, locationId: batch.location })
    : new Map<string, { count: number }>();
  const sameNameCount = new Map<string, number>();
  for (const m of members) {
    if (m.left_on) continue;
    const nk = nameKey(m.candidate?.name);
    if (nk) sameNameCount.set(nk, (sameNameCount.get(nk) ?? 0) + 1);
  }

  const portalWorkingDays = Math.max(0, ...govtRows.map((r) => Number(r.total_working_days ?? 0)));
  const finished = courseIsFinished(batch, portalWorkingDays);
  // QA-1822: the batch's real effective end, for the dropout signal's calendar arithmetic below -
  // same "actual once it exists, else planned" shape `courseIsFinished`'s status check and the
  // (module-private) `batchRange()` already use, not a new date policy.
  const batchEnd = batch.actual_end ?? batch.planned_end ?? null;
  const today = istToday();

  const days = logs.map((l) => l.log_date);
  const rows = members.map((m) => {
    const mid = String(m._id);
    const presentByDay = logs.map((l) => (l.present_member_ids ?? []).some((x: unknown) => String(x) === mid));
    const internalDays = presentByDay.filter(Boolean).length;
    const g = m.candidate ? govtByCand.get(String(m.candidate._id)) : undefined;
    const h = memberAttendedHours({ internalDays, hoursPerDay, govtMinutes: g?.total_hours_minutes, requiredHours });
    const awaiting = awaitingMatchFor({ basis: h.basis, hit: awaitingByName.get(nameKey(m.candidate?.name)) });
    return {
      member_id: mid,
      candidate_id: m.candidate?._id ?? null,
      name: m.candidate?.name ?? "(removed)",
      sidh_candidate_id: m.candidate?.sidh_candidate_id ?? null,
      phone: m.candidate?.phone ?? null,
      left_on: m.left_on ?? null,
      present_by_day: presentByDay,
      internal_days: internalDays,
      our_hours: h.our_hours,
      govt: g ? {
        days_present: g.total_days_present ?? null,
        working_days: g.total_working_days ?? null,
        hours: h.govt_hours,
        hours_raw: g.total_hours_raw ?? null,
        as_of: g.createdAt,
      } : null,
      attended_hours: h.attended_hours,
      basis: h.basis,
      qualified: h.qualified,
      verdict: eligibilityVerdict({
        enrollmentStatus: m.enrollment_status,
        sidhStatus: m.candidate?.sidh_status,
        attendedHours: h.attended_hours,
        requiredHours,
        basis: h.basis,
        courseFinished: finished,
        awaitingMatch: awaiting,
        sameNameMembers: sameNameCount.get(nameKey(m.candidate?.name)) ?? 1,
      }),
      awaiting_match: awaiting,
      enrollment_status: m.enrollment_status ?? null,
      dropout_signal: dropoutSignalFor({
        left_on: m.left_on ?? null,
        qualified: h.qualified,
        basis: h.basis,
        latest: g,
        prev: m.candidate ? govtPrevByCand.get(String(m.candidate._id)) : undefined,
        attendedHours: h.attended_hours,
        requiredHours,
        hoursPerDay,
        today,
        batchEnd: batchEnd ? dayKey(batchEnd) : null,
      }),
    };
  });

  // QA-1763: the count the batch Overview prints beside "qualified for assessment". It is NOT the
  // count of rows carrying awaiting_match: that flag is member-gated, so a portal row whose name
  // matches NOBODY on the roster (live: Ashvini Vijay Chand Yadav, CAN_41052988, Bhadohi) sits in no
  // member row at all and is invisible to it - 2 where the import screen said 3.
  //
  // QA-1773: this is a BATCH-LEVEL AGGREGATE and it deliberately does NOT equal any single import
  // screen's not_enrolled_count. The import screen answers "in THIS FILE, how many rows reached no
  // student"; this answers "on THIS BATCH, how many portal rows are still unattached", across every
  // import, deduped newest-import-per-name. On a batch with one import they coincide, which is the
  // live Bhadohi case this was built for; on a batch with two they will not (measured by the
  // checker: 3 here against 2 and 1 on the two import screens). Two honest answers to two different
  // questions - so the screen must not imply it is quoting the import screen, and its label says
  // "on this batch". An earlier version of this comment claimed the two screens "can finally agree";
  // that was unproven and, on a multi-import batch, false.
  const unresolvedPortalRows = [...unresolvedHereByName.values()].reduce((a, v) => a + v.count, 0);

  // QA-1776, and it answers a DIFFERENT question from the line above - which is the whole reason it
  // is a second number and not added into the first (REQ-418). This one counts rows filed against
  // the CENTRE under no batch, and it deliberately drops any name that is already on this batch's
  // roster: such a row is not silent, it is already shown on that member's own line by the
  // location-scoped `awaitingByName` map above, and counting it twice would tell one story twice.
  // What is left is the case that had no surface at all - a centre row matching nobody here.
  //
  // QA-1811 (checker, cycle 1) - AND THIS IS THE WHOLE FINDING, so it is worth stating plainly:
  // cycle 1 excluded a name that is merely PRESENT on the roster. That premise is contradicted by
  // the file it lives in. awaitingMatchFor() returns null for basis "portal" (rules.ts:3614) - a
  // member the portal has already answered for is never pulled back into limbo by a namesake - so
  // once EVERY live member of that name has portal hours, nothing renders the row and the exclusion
  // still dropped it. Measured through the product's own resolve door: batch 0, centre 0, while the
  // import screen read not_enrolled_count 1. That is the exact signature QA-1776 was filed on,
  // narrowed and still alive.
  //
  // So the gate is not "is this name on the roster" but "did a row ACTUALLY render this". Anything
  // else is a claim about a screen made without looking at it.
  const explainedNames = new Set<string>();
  for (const r of rows) {
    if (r.left_on || !r.awaiting_match) continue;
    const nk = nameKey(r.name);
    if (nk) explainedNames.add(nk);
  }
  const unresolvedCentreRows = [...unresolvedCentreByName.entries()]
    .filter(([nk]) => !explainedNames.has(nk))
    .reduce((a, [, v]) => a + v.count, 0);

  return { batch, days, rows, requiredHours, minPct, minPctSource, hoursPerDay, portalWorkingDays, finished, govtRows, unresolvedPortalRows, unresolvedCentreRows };

}

// A-09: the verdict per member, for any door that has to ASK rather than display. Computed once per
// batch and handed down, because a bulk mark of 45 candidates must not assemble this 45 times.
export async function eligibilityByMember(batchId: string): Promise<Map<string, any>> {
  const { rows } = await batchAttendanceRows(batchId);
  return new Map(rows.map((r) => [String(r.member_id), { ...r.verdict, name: r.name, phone: r.phone, sidh_candidate_id: r.sidh_candidate_id }])); // QA-1749: separator rides along
}

export function courseIsFinished(batch: any, portalWorkingDays: number | null | undefined): boolean {
  if (["Assessment Awaited", "Closing", "Completed", "Closed", "Cancelled"].includes(String(batch?.status))) return true;
  const days = Number(batch?.program?.duration_days ?? 0);
  return !!days && Number(portalWorkingDays ?? 0) >= days;
}

// Rule T7 - the counters the client tracks per centre x job role, DERIVED rather than stored.
// The two sheets already disagree with each other (nominated 23 vs 20, certified 18 vs 16),
// which is what happens when the same number is kept in two places; computing it here makes the
// ERP the source of truth and leaves each sheet as a cross-check.
// Exported since 2026-08-13: the locations LIST derives the same live per-centre×job-role
// counts (Umesh: "jaise-jaise trainer approve honge, count update ho jana chahiye").
export const NOMINATED_STATES = ["Documents Completed", "Sent to NSDC", "NSDC Approved", "Awaiting TOT", "NSDC Rejected",
  "TOT Payment Done", "TOT Scheduled", "TOT In Progress", "Certified"];

// QA-1284 (client call 2026-08-25): "jaise NSDC wale mein aa gaye, Nominated to NSDC to wo aa gaye
// yahan pe." The client's workbook column S counts nominations that actually REACHED NSDC, which is
// a narrower question than NOMINATED_STATES answers — a trainer whose documents are complete has
// been nominated to a centre but has not been put in front of NSDC.
//
// DERIVED from NOMINATED_STATES rather than hand-listed, and that is the whole point: the word
// "nominated" is already spelled three different ways in this codebase (this constant, the buckets
// the hiring board used to keep, and api/home/route.ts's "any trainer carrying a nominated_for_
// program", which counts Fresh Leads). A fourth hand-written list is exactly how section 3 of
// ARCHITECTURE.md reproduces. Writing it as a filter states the ONE difference between the two sets
// in a form that cannot drift: everything nominated, except the stage before submission.
//
// "NSDC Rejected" IS included, deliberately — a rejection is a nomination that happened and came
// back, and the client's sheet counts it as sent. Excluding it would make our figure disagree with
// theirs for a reason neither column explains.
export const NSDC_REACHED_STATES = NOMINATED_STATES.filter((s) => s !== "Documents Completed");

// QA-1262 (client call 2026-08-25). The client put a trainer on a Basti batch, the nomination had
// already gone to NSDC, and the Locations grid still read "TRAINERS (OURS, LIVE) 0 / 2":
//
//   "humne Basti me trainer dal rakhe hai... maine ek batch banaya, usme trainer dala hua hai"
//   "Zero zero dikh raha hai. Aur nomination ja chuka tha iska."
//
// The count read exactly ONE of the ways a trainer is tied to a centre - `nominated_for_location` -
// and putting a trainer on a batch never writes that field (`grep nominated_for_location
// src/app/api/batches/**` = 0 hits). Worse, trainer-select.ts:32-41 DELIBERATELY offers trainers
// with no nomination, so the ordinary path creates exactly the state the count cannot see.
//
// UMESH'S DECISION, asked with the file:line evidence and answered 2026-08-25: "Dono" - count the
// BATCH tie as well as the nomination, AND give the Locations screen its own way to nominate.
// `home_location` and `capable_locations` stay OUT: QA-125 already ruled `capable_locations` a
// *teaching* tie, not a fulfilment one, and `home_location` is where the trainer lives (the client
// said it himself: "Kanpur centre nahi, woh toh home location hai").
// He also refused the shortcut: do NOT auto-write `nominated_for_location` when a trainer is put on
// a batch. This is a COUNT DERIVATION, not a data migration, and Rule T3 stays intact.
//
// `Batch.location` and `Batch.program` are BOTH required (models/index.ts:521-522), so a batch is an
// EXACT (centre x job role) tie - the same key this count is grouped by. Cancelled batches do not
// count; a cancelled batch is not a trainer working at a centre.
//
// THIS IS THE ONE PLACE. The same derivation existed in THREE copies - here, the readiness rollup
// (`Trainer.aggregate` further down this file), and `api/locations/route.ts` - all three reading
// only the nomination, so a fix in one would have left two lying. ARCHITECTURE section 3 exists for
// exactly that; both bulk callers now go through `trainerTiesFor` and this function is a wrapper
// over it, so they cannot disagree by construction.
export async function trainerTiesFor(locIds: unknown[], progIds?: unknown[]) {
  // QA-1262b: `trainers` is ADDITIVE — Open Positions needs the people, not only the count, and it
  // had its own single-link aggregation to get them. Two aggregations answering "who is tied to this
  // centre x job role" is exactly the second copy this function was extracted to remove, so the
  // names come from here or the migration is only half done.
  const out = new Map<string, { nominated: number; certified: number; nsdc: number; in_pipeline: number;
    in_pipeline_nominated: number; trainers: { _id: string; name: string; label: string; stage: string }[] }>();
  if (!locIds.length) return out;

  const nomMatch: Record<string, unknown> = { nominated_for_location: { $in: locIds }, active: true };
  // QA-1307 (checker, cycle 1): this said `{ $ne: "Cancelled" }`, so a Completed or Closed batch
  // still counted its trainer as one of the centre's. The checker put my own sentence back to me:
  // the reason for excluding Cancelled - "a cancelled batch is not a trainer working at a centre" -
  // applies word for word to a batch that FINISHED, and the column is headed "Trainers (ours, live)".
  // So the tie is the batches that represent work now or work coming: Planning, Ready, Active,
  // Closing. History does not make a trainer present.
  const batchMatch: Record<string, unknown> = { location: { $in: locIds }, trainer: { $ne: null },
    status: { $in: LIVE_BATCH_STATUSES } };
  if (progIds) { nomMatch.nominated_for_program = { $in: progIds }; batchMatch.program = { $in: progIds }; }

  const [nominatedRows, batches] = await Promise.all([
    Trainer.find(nomMatch).select("_id name phone govt_candidate_id tr_id pipeline_status nominated_for_location nominated_for_program").lean<any[]>(), // QA-1749: REQ-389a separator
    Batch.find(batchMatch).select("location program trainer").lean<any[]>(),
  ]);
  // The batch only carries the trainer's id; its pipeline_status decides which counter it lands in.
  const batchTrainerIds = [...new Set(batches.map((b) => String(b.trainer)))];
  const batchTrainers = batchTrainerIds.length
    ? await Trainer.find({ _id: { $in: batchTrainerIds }, active: true }).select("_id name phone govt_candidate_id tr_id pipeline_status").lean<any[]>() // QA-1749
    : [];
  const statusById = new Map(batchTrainers.map((t) => [String(t._id), String(t.pipeline_status ?? "")]));
  const nameById = new Map<string, string>([...nominatedRows, ...batchTrainers].map((t: any) => [String(t._id), String(t.name ?? "")]));
  // QA-1749 (REQ-389a): the LABEL rides alongside the raw name, because locations/[id] renders this
  // array as a numbered trainer list an operator acts on - a bare name there cannot separate two
  // people. `name` is kept for sorting and for any consumer that wants the raw value.
  const labelById = new Map<string, string>([...nominatedRows, ...batchTrainers].map((t: any) =>
    [String(t._id), trainerLabel(t)]));

  // Keyed per (centre x job role) then per TRAINER, so a trainer who is both nominated here and
  // running a batch here counts ONCE. A union that double-counted would replace one wrong number
  // with another, and this row is what the client reconciles his sheet against.
  const seen = new Map<string, Map<string, string>>();
  const add = (l: unknown, p: unknown, id: string, status: string | undefined) => {
    if (!l || !p || !id || status === undefined) return;
    const k = `${String(l)}|${String(p)}`;
    if (!seen.has(k)) seen.set(k, new Map());
    seen.get(k)!.set(id, status);
  };
  // QA-1306 (checker, cycle 1) - and this is the one that cost something LIVE, so it gets its own
  // set. `in_pipeline` answers TWO different questions and I let one answer serve both:
  //   (a) the screen's "N nominated, M in pipeline" - here the batch tie BELONGS, because a trainer
  //       running a batch at this centre is one of this centre's trainers. That is the whole defect.
  //   (b) from-shortfall's "is hiring already underway for this VACANCY?" - here the batch tie is
  //       WRONG, because nobody nominated them. Somebody working here is not somebody being hired
  //       for the empty seat.
  // Widening (a) silently switched off (b): a centre whose only tie was a batch-tied `Fresh Lead`
  // stopped raising a trainer request AND stopped recording a reason - the checker measured a twin
  // pair, control {created:1} against {created:0, skipped:0}, and it is live on -249.
  // So the nomination-only figure is kept ALONGSIDE rather than the screen being made wrong again.
  const nominatedOnly = new Set<string>();
  for (const t of nominatedRows) {
    if (!t.nominated_for_location || !t.nominated_for_program) continue;
    nominatedOnly.add(`${String(t.nominated_for_location)}|${String(t.nominated_for_program)}|${String(t._id)}`);
  }
  for (const t of nominatedRows) add(t.nominated_for_location, t.nominated_for_program, String(t._id), String(t.pipeline_status ?? ""));
  for (const b of batches) add(b.location, b.program, String(b.trainer), statusById.get(String(b.trainer)));

  for (const [k, trainers] of seen) {
    let nominated = 0, certified = 0, in_pipeline = 0, in_pipeline_nominated = 0, nsdc = 0;
    const people: { _id: string; name: string; label: string; stage: string }[] = [];
    for (const [id, st] of trainers) {
      if ((NOMINATED_STATES as readonly string[]).includes(st)) nominated++;
      // QA-1284: our own answer to the client's "Nominated to NSDC" column, counted from the
      // trainer's real stage rather than read out of their workbook.
      if ((NSDC_REACHED_STATES as readonly string[]).includes(st)) nsdc++;
      if (st === "Certified") certified++;
      if (st !== "Certified" && st !== "Dropped") {
        in_pipeline++;
        if (nominatedOnly.has(`${k}|${id}`)) in_pipeline_nominated++;
      }
      people.push({ _id: id, name: nameById.get(id) ?? "", label: labelById.get(id) || (nameById.get(id) ?? ""), stage: st });
    }
    people.sort((a, b) => a.name.localeCompare(b.name));
    out.set(k, { nominated, certified, nsdc, in_pipeline, in_pipeline_nominated, trainers: people });
  }
  return out;
}

export async function trainerCountsFor(locationId: unknown, programId: unknown) {
  const ties = await trainerTiesFor([locationId], [programId]);
  return ties.get(`${String(locationId)}|${String(programId)}`) ?? { nominated: 0, certified: 0, nsdc: 0, in_pipeline: 0, in_pipeline_nominated: 0, trainers: [] };
}

// Rule T8 - can this centre x job role actually start a batch? The three-way mapping Manish
// described: "ye teen cheezein hain - location, trainer, aur candidate. Ye teeno map ho gaye to
// batch form ho jata hai." Returns the ONE thing that is blocking, so the screen can say what to
// do next rather than showing a wall of red.
// The one definition of "what is stopping this centre x job role", shared by the single-row
// lookup below and the bulk listing. Two copies of this would drift, and a readiness screen that
// disagrees with itself is worse than none.
// QA-1832 (CEO, 2026-09-05): *"blockers kya hain — infrastructure ka issue hai, trainer ka issue
// hai, organization ka issue hai, ya batch management ka issue hai… har ek ka owner ho."*
//
// The four categories are HIS four, not a taxonomy invented here, and the owner is the role whose
// job it is to clear that class of blocker. Attached to the blocker at the one place blockers are
// decided, so the KPI report cannot invent a fifth category or disagree about who owns one —
// `readinessBlockers` stays the single source and every caller gets the category for free.
export const BLOCKER_CATEGORY = ["Infrastructure", "Trainer", "Organization / mobilisation", "Batch management"] as const;
export type BlockerCategory = (typeof BLOCKER_CATEGORY)[number];
export type Blocker = { text: string; category: BlockerCategory; owner: string };

const OWNER_OF: Record<BlockerCategory, string> = {
  "Infrastructure": "Centre SPOC / principal",
  "Trainer": "Trainer team",
  "Organization / mobilisation": "Operations",
  "Batch management": "Centre SPOC",
};

function readinessBlockers(
  loc: { tc_id?: string; tc_status?: string; approval_status?: string; operational_status?: string },
  counts: { certified: number; in_pipeline: number },
  registered: number,
  needed: number,
  infra?: { rooms: number; labs: number; requires_lab?: boolean },
): string[] {
  return readinessBlockersDetailed(loc, counts, registered, needed, infra).map((b) => b.text);
}

// The real one. `readinessBlockers` above is the string view of it, kept so that every existing
// caller and every screen that renders a blocker sentence is byte-identical to before — the
// category is additive, and a unit that changes what the readiness screen SAYS while adding a
// report is a unit that broke something to build something.
export function readinessBlockersDetailed(
  loc: { tc_id?: string; tc_status?: string; approval_status?: string; operational_status?: string },
  counts: { certified: number; in_pipeline: number },
  registered: number,
  needed: number,
  infra?: { rooms: number; labs: number; requires_lab?: boolean },
): Blocker[] {
  const blockers: Blocker[] = [];
  const add = (text: string, category: BlockerCategory) => blockers.push({ text, category, owner: OWNER_OF[category] });

  // A centre with no approved TC cannot enrol anyone on the portal at all, whatever else is ready.
  // The TC is the centre's registration with the government, so it is an ORGANISATION blocker: no
  // amount of rooms, trainers or candidates moves it, and nobody at the centre can clear it.
  if (!loc.tc_id) add("no TC ID on record", "Organization / mobilisation");
  else if (loc.tc_status && loc.tc_status !== "Approved") add(`TC status is "${loc.tc_status}"`, "Organization / mobilisation");
  if (loc.approval_status !== "Approved") add("centre not approved", "Organization / mobilisation");
  if (HALTED_LOCATION_STATUSES.includes(String(loc.operational_status))) add(`centre is ${loc.operational_status}`, "Organization / mobilisation");
  if (counts.certified < 1) {
    add(counts.in_pipeline > 0
      ? `no certified trainer yet (${counts.in_pipeline} in the pipeline)`
      : "no trainer nominated for this job role", "Trainer");
  }
  // 2026-08-08: "teen trainer to rakh diye, classroom do hi hai, lab ek hi hai — can that be
  // managed or not?" The hard floor of that question: a centre with no usable room cannot run
  // any batch, and a lab job role with no lab cannot run either. Finer classroom-vs-parallel-
  // batch arithmetic stays in planning; readiness names only what makes a start impossible.
  if (infra) {
    if (infra.rooms < 1) add("no room at the centre", "Infrastructure");
    else if (infra.requires_lab && infra.labs < 1) add("no lab, and this job role needs one", "Infrastructure");
  }
  // Candidates short of the number a batch needs is MOBILISATION — the thing the CEO separates
  // from batch management, because the fix is recruiting in the field, not scheduling.
  if (registered < needed) add(`${registered} of ${needed} candidates registered on SIDH`, "Organization / mobilisation");
  return blockers;
}

// QA-1903 (checker on qa-1832 cycle 1). The CEO named FOUR blocker categories and this report
// showed four tiles — but `readinessBlockersDetailed` above can only ever emit three of them, so
// "Batch management" rendered a permanent 0 beside an owner's name. A category that cannot be
// non-zero is worse than a missing category: it reads as "nothing is wrong there".
//
// The reasons themselves already existed, inside `batchHealth` — which is per-batch and does five
// queries, so an estate rollup cannot call it. This is that logic as a PURE function over facts the
// caller already loaded, and `batchHealth` now calls it too, so the estate tile and the batch page
// cannot drift into two answers. Same shape as `readinessBlockersDetailed`, for the same reason.
export type BatchBlocker = Blocker & { code: string; severity: "amber" | "red" };
export function batchManagementBlockers(
  batch: { status?: string; planned_start?: Date | string | null },
  roster: number,
  today: Date = istToday(),
): BatchBlocker[] {
  const out: BatchBlocker[] = [];
  const push = (code: string, text: string, severity: "amber" | "red") =>
    out.push({ code, text, severity, category: "Batch management", owner: OWNER_OF["Batch management"] });
  const status = String(batch.status ?? "");

  if (status === "Completed" && roster === 0) {
    push("empty_completed", "Completed with no students on the roster — upload the roster or remove the shell", "amber");
  }
  if (["Active", "Assessment Awaited", "Closing"].includes(status) && roster === 0) {
    push("empty_roster", "No students on the roster", "red");
  }
  // QA-1921 (checker on cycle 2): this reason is NEW to `batchHealth`, which the Home dashboard and
  // the batch page both read, and it fired on 22 of 22 overdue Planning/Ready batches - a
  // fully-ready overdue batch went Green to RED overnight, under a manifest claim that the words
  // were unchanged. AMBER, therefore: a slipped start date is a warning about scheduling, not a
  // statement that the batch is broken, and `not_ready` already goes red when a batch is both
  // overdue AND missing something. The KPI tile counts the blocker either way - severity decides
  // the colour a person sees, not whether the CEO's fourth category gets filled.
  //
  // A batch whose planned start has passed while it is still Planning/Ready is the CEO's own
  // question turned into a blocker — *"कितने बैचेस और चालू होने वाले हैं"*. It is scheduling, so it
  // belongs to the centre SPOC, and it is the reason this category exists at all.
  if (["Planning", "Ready"].includes(status) && batch.planned_start) {
    const start = dayKey(new Date(batch.planned_start as any));
    if (start && today > start) push("start_passed", "Planned start date has passed and the batch has not started", "amber");
  }
  return out;
}

// Bulk readiness for a whole estate. The first version looped mappingReadiness once per target and
// awaited each in turn — about five queries per row, run sequentially, which measured 10.3s for 81
// rows on a laptop. Home calls this on every load for every user, so that was a real outage in
// waiting. This does the same work in three aggregations regardless of how many targets exist.
// ---------- Karunn sir's Back-dated Planning table (QA-399) ----------
// The second of the two things he said the whole job needs. His sheet is 18 columns x 16 rows, one
// row per (Location x Job Role x Batch), and it is a TRACKER: where does every batch across every
// centre actually stand. `planBatchBackward` is a CALCULATOR: given one date, what is due when.
// They are transposes of each other and the contract asks for both, not one instead of the other.
//
// ⛔ THE THING THIS MUST NOT BECOME: a BatchPlan collection. His sheet is flat, so the 18 columns
// read like 18 properties of a batch. They are not - they sit at THREE grains: 1 belongs to the
// location, TEN to the trainer, and 7 to the batch. A trainer does TOT ONCE, not once per batch,
// and `max_concurrent_batches` defaults to 4 - so copying nsdc_submitted_on / nsdc_result_on /
// paid_on / tot_done_on onto each row would give one trainer FOUR copies of one TOT, and they would
// drift. Every trainer column here is read from the TRAINER document, so two batches of one trainer
// show the same date because it IS the same date.
export async function planTrackerRows(scope: Record<string, unknown> = {}) {
  // find() + populate, never an aggregation over the scope filter - authz builds its $in from
  // .map(String) and mongoose does not cast inside a pipeline (QA-302/347/350/395).
  const batches = await Batch.find({ ...scope, status: { $in: LIVE_BATCH_STATUSES } }) // QA-3025: four, Result Awaited stays
    .populate("location", "name code")
    .populate("program", "name code scheme")
    .populate("trainer",
      "name phone govt_candidate_id tr_id pipeline_status sidh_profile_verified_on eligibility_checked_on " // QA-1754: REQ-389a separator
      + "nomination_sent_on nsdc_submitted_on nsdc_result_on nsdc_remarks paid_on payment_reference "
      + "tot_scheduled_on tot_done_on tot_result_expected_on tot_certificate_no")
    .sort({ planned_start: 1 })
    .lean<any[]>();
  if (!batches.length) return [];

  // Column 15 is "Is mobilization done for this batch?" and he writes "Yes - 38" in it: a state AND
  // a count. The count is DERIVED from the roster, never stored - `trainers_required` already
  // carries the comment explaining why ("the two sheets already disagree with each other... which
  // is exactly what happens when a count is kept in more than one place").
  const ids = batches.map((b) => b._id);
  // QA-765. The CEO put this ABOVE reverse planning: "saaton batch jo aap chalu kar rahe ho uski
  // DATE aur kitne candidate mobilise ho gaye, ek ek ke, abhi tak, ROZ BASIS pe - wo main kaise
  // dekhu". The count and its day-by-day expansion come from ONE query on purpose, so the closed
  // cell and the opened one cannot disagree: `count` is SUMMED from `days` below rather than
  // counted separately. A second query here would be a second number for one concept, which is
  // what ARCHITECTURE section 3 is a list of.
  //
  // The day is bucketed with an explicit +05:30 INSIDE mongo, never with dayKey() in node.
  // dayKey reads getFullYear/getMonth/getDate, which are LOCAL. Measured, not asserted: a row
  // joined 2029-03-05T20:00:00Z buckets to 2029-03-05 under TZ=UTC and 2029-03-06 under TZ=IST,
  // so the same wall would be green on one machine and red on another. That is the class of
  // defect QA-1065 cost a production push for. Bucketing here is +05:30 in mongo, so it does not
  // consult the node process zone at all - the two runs return byte-identical days.
  const memberRows = await BatchMember.aggregate([
    { $match: { batch: { $in: ids }, left_on: null } },
    { $group: {
      // QA-1133 (checker, cycle 1): $dateToString THROWS on a value that is not a Date, and the
      // throw takes the WHOLE tracker down - every row, every user - plus the .xlsx that shares this
      // function. At the parent commit the group stage was {_id:"$batch"} and never looked at
      // joined_on, so a malformed row was harmless; adding the date to the key is what made one bad
      // row fatal. joined_on is {type:Date, required:true} and no writer in this repo can produce
      // anything else, so this is a guard against data that arrives some other way (a restore, a
      // migration, a hand edit) - not against our own doors. One bad row should cost that row.
      _id: { b: "$batch", d: { $cond: [
        { $eq: [{ $type: "$joined_on" }, "date"] },
        { $dateToString: { format: "%Y-%m-%d", date: "$joined_on", timezone: "+05:30" } },
        null,
      ] } },
      n: { $sum: 1 },
    } },
    { $sort: { "_id.d": 1 } },
  ]);
  const dayBy = new Map<string, { date: string | null; joined: number }[]>();
  for (const r of memberRows as any[]) {
    const k = String(r._id.b);
    if (!dayBy.has(k)) dayBy.set(k, []);
    dayBy.get(k)!.push({ date: r._id.d ?? null, joined: r.n });
  }
  // A row we could not date still COUNTS - dropping it would break the one invariant this feature
  // rests on (count === sum of days) and would hide a person from the CEO's roster total. It sorts
  // last and the screen and the export both name it in words rather than printing "null".
  for (const ds of dayBy.values()) ds.sort((a, b) => (a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // He asked for "kitne mobilise ho gaye ABHI TAK", so each day carries the running total as well
  // as that day's intake - the reader should not have to add the column up to answer his question.
  const mobDays = (id: unknown) => {
    let run = 0;
    return (dayBy.get(String(id)) ?? []).map((d) => ({ ...d, cumulative: (run += d.joined) }));
  };
  const memberBy = new Map([...dayBy].map(([k, ds]) => [k, ds.reduce((a, d) => a + d.joined, 0)]));

  const ms = (b: any, key: string) => (b.milestones ?? []).find((m: any) => m.key === key) ?? null;
  // "Not needed" is his own word for the TOT columns of a batch whose trainer is already certified -
  // rows 7, 14 and 15 of his sheet. The planner already drops those milestones (QA-460); the tracker
  // has to SAY so rather than leave the cell blank, because blank reads as "nobody has done it yet".
  const totNeeded = (t: any) => !(t && (t.pipeline_status === "Certified" || t.tot_done_on));

  return batches.map((b, i) => {
    const t = b.trainer ?? null;
    const need = totNeeded(t);
    const mob = ms(b, "mobilization");
    return {
      sl: i + 1,                                                    // 1
      location: b.location ? { _id: String(b.location._id), name: b.location.name } : null, // 2
      job_role: b.program?.name ?? null,                            // 3
      scheme: b.program?.scheme ?? null,
      batch: { _id: String(b._id), code: b.code, status: b.status },
      // QA-1754 (REQ-389a): `label` rides beside the raw name. The cycle-2 manifest deferred this
      // to QA-1746 on the claim that its consumers were the plan pages; they are not - they are
      // batches/page.tsx's Back-dated Planning column and plan-tracker/export. Fixed in place.
      trainer: t ? { _id: String(t._id), name: t.name, label: trainerLabel(t), tr_id: t.tr_id ?? null } : null, // 4
      sidh_profile_verified_on: t?.sidh_profile_verified_on ?? null, // 5
      eligibility_checked_on: t?.eligibility_checked_on ?? null,     // 6
      ready_for_tot: need ? (ms(b, "trainer_ready_for_tot")?.done_on ?? ms(b, "trainer_ready_for_tot")?.due_date ?? null) : "Not needed", // 7
      nsdc_submitted_on: need ? (t?.nsdc_submitted_on ?? null) : "Not needed",   // 8
      nsdc_result_on: need ? (t?.nsdc_result_on ?? null) : "Not needed",         // 9
      nsdc_remarks: t?.nsdc_remarks ?? null,
      paid_on: need ? (t?.paid_on ?? null) : "Not needed",                       // 10
      tot_start: need ? (t?.tot_scheduled_on ?? ms(b, "tot_start")?.due_date ?? null) : "Not needed", // 11
      tot_done_on: t?.tot_done_on ?? null,                                       // 12
      tot_result_expected_on: need ? (t?.tot_result_expected_on ?? null) : "Not needed", // 13
      trainer_mapped_sidh: ms(b, "trainer_mapped_sidh")?.done_on ?? ms(b, "trainer_mapped_sidh")?.due_date ?? null, // 14
      mobilization: {                                                            // 15
        status: mob?.done_on ? "Yes" : mob ? "In progress" : "Not started",
        count: memberBy.get(String(b._id)) ?? 0,
        days: mobDays(b._id),                                                    // 15, QA-765
      },
      // mtg-b1 (R3, Karunn sir 2026-10-06: "all reporting from the system, no Excel"): target,
      // mobilised and gap for the batch, sitting beside the mobilisation state. `target` is the
      // batch's own planned seats (Batch.target_size, required on the model); `mobilised` is the SAME
      // number as `mobilization.count` (live roster rows, left_on null) - read from the one map, never
      // counted a second time; `gap` is planGap(), the one definition of the shortfall.
      target: Number(b.target_size) || 0,
      mobilised: memberBy.get(String(b._id)) ?? 0,
      gap: planGap(Number(b.target_size) || 0, memberBy.get(String(b._id)) ?? 0),
      enrollment_done: ms(b, "enrollment_done")?.done_on ?? ms(b, "enrollment_done")?.due_date ?? null, // 16
      planned_start: b.planned_start ?? null,                                    // 17
      planned_end: b.planned_end ?? null,                                        // 18
    };
  });
}

// ---------- Planning tab: target / mobilised / gap and the "this week" summary (mtg-b1, R3) ----------
// Karunn sir, 2026-10-06 meeting: "all reporting from the system, no Excel". For every planned batch
// he wants Target, Mobilised and Gap, and above the table: how many batches start this week, and the
// total target, mobilised and gap. ONE function each, read by the API, the screen and the export -
// the screen never subtracts and never decides which week it is.
//
// The shortfall is clamped at zero: a batch that is over-filled has no gap, and letting it go negative
// would let one over-full batch cancel out another batch's real shortfall in the summed total, which
// is the report understating exactly what it exists to show. The surplus stays visible as
// mobilised > target on the row itself.
export const planGap = (target: number, mobilised: number): number =>
  Math.max(0, (Number(target) || 0) - (Number(mobilised) || 0));

// The statuses the Planning tab lists: a batch that has started has moved to the Batches tab
// (-196). The API echoes it in `summary.statuses`; the screen keeps its own two-word literal (pinned by
// check-user-copy.mjs) and the suite pins that the two agree.
export const PLANNING_TAB_STATUSES = ["Planning", "Ready"];

// "This week" is the IST calendar week, Monday 00:00 inclusive to the next Monday 00:00 exclusive.
// Computed with an explicit +05:30 offset and compared as INSTANTS, never through the process zone
// (the QA-1065 class: a wall green under TZ=UTC and red under TZ=IST). Instants work for both ways a
// start date is stored: a date picked on screen is UTC-midnight of the IST day (05:30 IST, inside that
// day) and a full ISO instant lands on its true IST moment, so Sunday 23:30 IST is last week and
// Monday 00:30 IST is this week under either.
export function istWeekRange(now: Date = new Date()): { start: Date; end: Date } {
  const IST_MS = 330 * 60_000;
  const shifted = new Date(now.getTime() + IST_MS);                       // read with getUTC*: IST wall clock
  const dow = shifted.getUTCDay();                                         // 0 = Sunday
  const sinceMonday = (dow + 6) % 7;
  const istMidnightUtcMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_MS;
  const start = new Date(istMidnightUtcMs - sinceMonday * 86_400_000);
  return { start, end: new Date(start.getTime() + 7 * 86_400_000) };
}

export type PlanTrackerSummary = {
  statuses: string[];
  week: { start: string; end: string };
  total: { batches: number; target: number; mobilised: number; gap: number };
  this_week: { batches: number; target: number; mobilised: number; gap: number };
};

// Over the rows planTrackerRows returned (so the caller's centre scope is already applied there - this
// adds no second filter), restricted to the batches the Planning tab lists. `total` is every listed
// batch; `this_week` is the ones whose planned start falls in the IST week.
export function planTrackerSummary(
  rows: { batch: { status: string }; planned_start: Date | string | null; target: number; mobilised: number; gap: number }[],
  now: Date = new Date(),
): PlanTrackerSummary {
  const { start, end } = istWeekRange(now);
  const zero = () => ({ batches: 0, target: 0, mobilised: 0, gap: 0 });
  const total = zero(); const wk = zero();
  for (const r of rows) {
    if (!PLANNING_TAB_STATUSES.includes(r.batch?.status)) continue;
    total.batches += 1; total.target += r.target; total.mobilised += r.mobilised; total.gap += r.gap;
    const ps = r.planned_start ? new Date(r.planned_start).getTime() : NaN;
    if (ps >= start.getTime() && ps < end.getTime()) {
      wk.batches += 1; wk.target += r.target; wk.mobilised += r.mobilised; wk.gap += r.gap;
    }
  }
  return { statuses: PLANNING_TAB_STATUSES, week: { start: start.toISOString(), end: end.toISOString() }, total, this_week: wk };
}

// ---------- Reports: "Recently approved" (mtg-b1, R1a) ----------
// Karunn sir, 2026-10-06: he wants to see, on the report screen itself, which centre x job-role rows
// were approved lately. LocationTarget carried no approval date until now (the row only kept its
// tc_status text), so the models/index.ts middleware stamps `tc_status_changed_at` whenever a write
// CHANGES that text, and this reads it. Rows approved before the stamp existed have no date and are
// not guessed at - they are counted in `undated_approved` so the screen can say so.
//
// Rule 38 as reportRollup does it: the caller hands in `locationFilter(user)` and it goes straight into
// the LocationTarget query, so a centre login counts its own centres and nothing else. Verdict comes
// from tcVerdict(), the one definition of "approved" (trimmed, case-insensitive), so a pending or
// rejected row can never be counted by a second, looser reading of the same text.
// Only the ROW's own tc_status counts. reportRollup falls back to the centre's tc_status for a blank
// row, but a centre-level approval has no per-row date, so it is out of this strip by construction.
export const RECENT_APPROVAL_DAYS = 7;
export const RECENT_APPROVAL_MAX_DAYS = 90;

export type RecentApprovalRow = {
  location: { _id: string; name: string };
  job_role: string;
  count: number;          // approved (centre x programme) rows decided inside the window
  seats: number;          // their summed approved_target
  last_approved_at: string;
};
export type RecentApprovals = {
  days: number; since: string; measured_at: string;
  rows: RecentApprovalRow[];
  total: { rows: number; count: number; seats: number };
  undated_approved: number;   // approved rows in scope with no stamp yet - not counted, disclosed
};

export async function recentlyApprovedTargets(
  scope: Record<string, unknown> = {},
  opts: { days?: number; now?: Date } = {},
): Promise<RecentApprovals> {
  const raw = Number(opts.days);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), RECENT_APPROVAL_MAX_DAYS) : RECENT_APPROVAL_DAYS;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - days * 86_400_000);
  const inScope = await LocationTarget.find(scope)
    .populate("location", "name")
    .populate("program", "name")
    .select("location program approved_target tc_status tc_status_changed_at")
    .lean<any[]>();
  const by = new Map<string, RecentApprovalRow>();
  let undated = 0;
  for (const t of inScope) {
    if (tcVerdict(t.tc_status) !== "approved") continue;
    if (!t.tc_status_changed_at) { undated += 1; continue; }
    const at = new Date(t.tc_status_changed_at);
    if (at.getTime() < since.getTime()) continue;
    const loc = t.location;
    if (!loc) continue;                                  // an orphan row (its centre was deleted) belongs to nobody's scope
    const role = t.program?.name ?? "(job role not set)";
    const k = `${String(loc?._id)}|${role}`;
    const e = by.get(k) ?? { location: { _id: String(loc?._id), name: loc?.name ?? "" }, job_role: role, count: 0, seats: 0, last_approved_at: at.toISOString() };
    e.count += 1;
    e.seats += Number(t.approved_target) || 0;
    if (at.toISOString() > e.last_approved_at) e.last_approved_at = at.toISOString();
    by.set(k, e);
  }
  const rows = [...by.values()].sort((a, b) =>
    a.last_approved_at < b.last_approved_at ? 1 : a.last_approved_at > b.last_approved_at ? -1 : a.location.name.localeCompare(b.location.name));
  return {
    days, since: since.toISOString(), measured_at: now.toISOString(), rows,
    total: { rows: rows.length, count: rows.reduce((a, r) => a + r.count, 0), seats: rows.reduce((a, r) => a + r.seats, 0) },
    undated_approved: undated,
  };
}

// ---------- The daily digest (mtg-c1, R4) ----------
// Karunn sir, 2026-10-06: "all reporting from the system, no Excel" - and Umesh's decision on the
// notification noise: "Screen + 1 mail". ONE function builds the digest; the screen /reports/daily, the
// "Publish now" button and the 22:00 IST mail (lib/daily-digest.ts) all read it, so the three can never
// disagree about a number and none of them re-derives a count.
//
// Three sections, and each is built from what the product already defines rather than a second reading:
//   candidates  today's joins into batches (BatchMember.joined_on), enrolments (Candidate.enrolled_at),
//               batches created (Batch.createdAt) and started (Batch.actual_start), and the mobilised
//               figure - which IS planTrackerRows/planTrackerSummary's, not a recount.
//   trainers    assigned / free / unavailable / pipeline, from `trainerAvailabilityTag` (the Trainers
//               screen's own rule) over the LIVE BATCH LINKS, never the stored `status` (QA-031), and
//               bucketed with STAGE_BUCKETS (Open Positions' own map).
//   costs       today and month to date from `costRollup`, pending approvals, payment-pending. This
//               section exists ONLY for a viewer holding finance.view (an Admin does not get it for free:
//               it is outside the Admin bypass). It is not hidden by the screen - it is not built.
//
// THE DAY. `day` is an IST calendar date string. Fields are stored in TWO encodings and the digest has
// to respect each: a BUSINESS date (`joined_on`, `actual_start`, `entry_date`) is UTC-midnight of the IST
// date, so it is matched with `dayRange` / `dayKey`; an INSTANT (`enrolled_at`, `createdAt`) is matched
// against the IST day's two instants, with an explicit +05:30 (the Fargate process zone is UTC).
//
// SCOPE (Rule 38) is `locationFilter(viewer)`, applied LAST to every read (L4) and with find(), not an
// aggregation over the filter (QA-302/347/350/395). `actual_start` is matched against the IST day's two
// instants even though a back-dated start is a business date: UTC-midnight of an IST date is 05:30 IST
// that day, inside the same IST day, so one range covers both encodings (a start stamped with
// `new Date()` and a typed one). Mobilised and trainer availability are LIVE state (a roster and a batch link have no
// history here), so they read "now" whichever day is chosen - the screen says so.
export const STAGE_BUCKETS: Record<string, string> = {
  // The CEO's five buckets, from the stored stage names (R-A). The NSDC round-trip
  // (Rejected) sits with "Sent to NSDC" - it is still at the government's door - and the
  // post-approval prep states (payment/TOT) sit with "NSDC Approved".
  "Fresh Lead": "fresh",
  "Shortlisted": "shortlisted",
  "Documents Completed": "docs",
  "Sent to NSDC": "sent",
  "NSDC Rejected": "sent",
  "NSDC Approved": "approved",
  "Awaiting TOT": "approved",
  "TOT Payment Done": "approved",
  "TOT Scheduled": "approved",
  "TOT In Progress": "approved",
  "Certified": "certified",
};
export const BUCKET_KEYS = ["fresh", "shortlisted", "docs", "sent", "approved", "certified"] as const;
const BUCKET_LABEL: Record<(typeof BUCKET_KEYS)[number], string> = {
  // Manish sir, 2026-11-06: "NSDC approved 3 - no trainer has that status." -350 renamed this row after the Trainers tab's
  // "Under preparation" and called it the same group. It is not: the tab's tag is every stage before Certified, this bucket
  // is only NSDC Approved + the TOT stages, so on 2026-11-10 he still read the 3 as wrong (the tab said 15). -351: the row says
  // what it holds and lists its stages (APPROVED_STAGES); the tab's number has its own row (UNDER_PREP_LABEL).
  fresh: "Fresh lead", shortlisted: "Shortlisted", docs: "Documents completed", sent: "Sent to NSDC",
  approved: "NSDC approved, TOT not yet complete", certified: "Certified",
};
// The stages folded into the "approved" row, under the names the Trainers tab shows. Read off STAGE_BUCKETS, so a stage added
// to that bucket gets its own line in the report without a second list to keep in step.
const APPROVED_STAGES = Object.keys(STAGE_BUCKETS).filter((s) => STAGE_BUCKETS[s] === "approved");
// The Trainers tab's "Under preparation" tag (trainerAvailabilityTag): every trainer not yet Certified and not rejected or
// dropped. In the digest that is the five rows before Certified added together (pipelineTotal). The label says who is counted,
// not "the rows above": that could be read as the four stage rows too, and is untrue once the screen is sorted. It also says
// "not rejected or dropped": "not yet Certified" alone fits those trainers too, and they have a row of their own.
const UNDER_PREP_LABEL = "Under preparation (not yet Certified, not rejected or dropped; as on the Trainers tab)";
// Bold and placed after Total trainers, so the name itself says its trainers are already counted. Not "counted above": the
// screen can be sorted. What it is made of (Marked unavailable + dropped after Certified) is in the note.
const NOT_AVAILABLE_LABEL = "Trained, not available (already counted in Certified or Rejected / dropped)";

// Who a centre-scoped login may see on the Trainers screen: tied to the centre by nomination, by
// capability or by home. It was an inline closure in api/trainers/route.ts; the digest needs the same
// answer, and a second copy of "which trainers belong to my centre" is the drift ARCHITECTURE section 3
// exists to prevent. (The Open Positions / Locations "ties" are a different, deliberately narrower
// question - trainerTiesFor above - and are not this.)
export function trainerLocationFilter(ids: unknown[]) {
  const scope = (ids ?? []).map(String);
  return {
    $or: [
      { nominated_for_location: { $in: scope } },
      { capable_locations: { $in: scope } },
      { home_location: { $in: scope } },
    ],
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// A chosen digest day must be a real calendar date; the screen, Publish now and the digest itself share this.
export function assertDigestDay(dayIST: unknown): string {
  const s = String(dayIST ?? "");
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, "The date must be a real calendar day, written YYYY-MM-DD.");
  }
  return s;
}

// Karunn sir, 2026-11-02 (Umesh: a reason dropdown): a trainer marked Unavailable must say WHY - Backed out,
// Absconding or Temporarily unavailable - so the digest can count the trained-but-not-available apart. ONE check for
// both trainer doors (POST create, PATCH edit). Judged only when the write touches `status` or the reason, so a
// partial PATCH of another field never trips on a legacy row; leaving Unavailable clears the reason, except on a
// trainer Dropped after Certified, whose reason was recorded by the transition and stays.
export function applyTrainerUnavailableReason(body: Record<string, any>, existing?: { status?: string | null; unavailable_reason?: string | null; pipeline_status?: string | null }) {
  if (!("status" in body) && !("unavailable_reason" in body)) return;
  const status = "status" in body ? body.status : existing?.status;
  if (body.unavailable_reason === "") body.unavailable_reason = null;
  const reason = "unavailable_reason" in body ? body.unavailable_reason : existing?.unavailable_reason;
  if (status === "Unavailable") {
    // Asked when a trainer is MOVED to Unavailable, or when a reason that is not one of the three is sent. A row
    // already Unavailable from before the reason existed can still be saved as it is (it counts as "Reason not set").
    const moving = existing?.status !== "Unavailable";
    const sentBad = "unavailable_reason" in body && body.unavailable_reason !== null;
    if (!(TRAINER_UNAVAILABLE_REASON as readonly string[]).includes(String(reason ?? "")) && (moving || sentBad)) {
      throw new HttpError(400, `A trainer marked Unavailable needs a reason: ${TRAINER_UNAVAILABLE_REASON.join(", ")}.`);
    }
  } else if (existing?.pipeline_status !== "Dropped") {
    body.unavailable_reason = null;
  } else {
    delete body.unavailable_reason;
  }
}

// Umesh, 2026-11-03: "Monday, then Monday+Tuesday, then Monday..Thursday" - the digest's cumulative column can run from
// any chosen day up to the digest day. ONE check for the screen, Publish now and the digest itself: a real day, not
// after the digest day, at most 366 days back (each range column is one more read over the span).
export function assertDigestFrom(fromIST: unknown, dayIST: string): string | null {
  if (fromIST === undefined || fromIST === null || fromIST === "") return null;
  const from = assertDigestDay(fromIST);
  if (from > dayIST) throw new HttpError(400, "The range must start on or before the report day.");
  if ((Date.parse(`${dayIST}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 > 366) throw new HttpError(400, "The range can span at most 366 days.");
  return from;
}

// The IST week a digest day falls in: MONDAY to Sunday (Umesh, AskUserQuestion 2026-11-02). Pure calendar
// arithmetic on the YYYY-MM-DD string, so no process timezone can move it. `to` is the Sunday; the digest's
// "this week" column runs Monday..the chosen day (week to date), and a WeeklyTarget row is keyed by `from`.
export function istWeekOf(dayIST: string): { from: string; to: string } {
  const d = new Date(`${assertDigestDay(dayIST)}T00:00:00Z`);
  const mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000);
  return { from: mon.toISOString().slice(0, 10), to: new Date(mon.getTime() + 6 * 86_400_000).toISOString().slice(0, 10) };
}

// A digest table, already worded and formatted: the screen and the mail both draw THIS, so neither can
// format a number differently from the other. `tones` marks a +/- cell (pos = at or above target).
export type DigestTable = {
  key: string; title: string; head: string[]; note?: string;
  rows: { label: string; cells: string[]; sub?: boolean; strong?: boolean; tones?: ("pos" | "neg" | "")[] }[];
};
const fmtN = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const fmtRs = (v: number) => `Rs ${fmtN(v)}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-10" -> "Oct 2026"; anything else (an undated row) is said as it is.
const monthName = (ym: string) => (/^\d{4}-\d{2}$/.test(ym) ? `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` : ym);
// "2026-11-10" -> "10 Nov 2026": the report date as a cost row names it (-351: no row says "on the day").
const dayName = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? `${Number(ymd.slice(8))} ${monthName(ymd.slice(0, 7))}` : ymd);
const fmtVar = (actual: number | null, target: number | null) => (actual === null || target === null ? "—" : `${actual - target >= 0 ? "+" : "−"}${fmtN(Math.abs(actual - target))}`);
const toneOf = (actual: number | null, target: number | null): "pos" | "neg" | "" => (actual === null || target === null ? "" : actual >= target ? "pos" : "neg");

// `opts.fullView` (mtg-c1 cycle 2, Umesh 2026-10-07: a typed, non-ERP digest address "receives the full report
// incl. money"): builds the Costs block without asking the viewer's finance right, because such an address has
// no account to ask. It is passed ONLY by lib/daily-digest.ts, for a typed address that matches no ERP account.
// Every other caller (the screen, the API, Publish now, an ERP recipient's mail) leaves it off, so finance.view
// (no Admin bypass) and the centre scope stay exactly as they were.
export async function dailyDigest(dayIST: string, viewer: SessionUser, opts: { fullView?: boolean; from?: string | null } = {}) {
  assertDigestDay(dayIST);
  const rangeFrom = assertDigestFrom(opts.from, dayIST);   // null = the default cumulative (since the first target week)
  const scope = locationFilter(viewer);
  const trainerScope = isScoped(viewer) ? trainerLocationFilter(viewer.location_scope ?? []) : {};
  const instants = { $gte: istStart(dayIST), $lte: istEnd(dayIST) };   // for fields stored as instants
  const business = dayRange(dayIST);                                   // for fields stored as business dates

  // ---- candidates ----------------------------------------------------------------------------------
  const joins = await BatchMember.find({ joined_on: business }).select("batch").lean<any[]>();
  const joinedBy = new Map<string, number>();
  for (const j of joins) joinedBy.set(String(j.batch), (joinedBy.get(String(j.batch)) ?? 0) + 1);
  const joinBatches = joinedBy.size
    ? await Batch.find({ _id: { $in: [...joinedBy.keys()] }, ...scope }).select("code location").populate("location", "name").lean<any[]>()
    : [];
  const by_batch = joinBatches
    .map((b) => ({ batch_id: String(b._id), code: b.code, location: b.location?.name ?? null, count: joinedBy.get(String(b._id)) ?? 0 }))
    .sort((a, b) => b.count - a.count || String(a.code).localeCompare(String(b.code)));
  const [enrolled, created, started, planRows, currentCandidates, trainingBatches] = await Promise.all([
    Candidate.countDocuments({ enrolled_at: instants, ...scope }),
    Batch.find({ createdAt: instants, ...scope }).select("code status location").populate("location", "name").sort({ createdAt: 1 }).lean<any[]>(),
    Batch.find({ actual_start: instants, ...scope }).select("code status location").populate("location", "name").sort({ code: 1 }).lean<any[]>(),
    planTrackerRows(scope),
    Candidate.find({ ...scope, archived_at: null }).lean<any[]>(),
    // A planned date is never evidence that training happened. An already-started status with
    // no actual date remains visible as a data exception, rather than borrowing its planned date.
    Batch.find({ ...scope, $or: [
      { actual_start: { $ne: null } },
      { status: { $in: ["Active", "Assessment Awaited", "Closing", "Completed", "Closed"] } },
    ] }).select("actual_start").lean<any[]>(),
  ]);
  const listOf = (rows: any[]) => rows.map((b) => ({ batch_id: String(b._id), code: b.code, status: b.status, location: b.location?.name ?? null }));

  const [currentRows, trainingMembers] = await Promise.all([
    enrichCandidateRows(currentCandidates),
    trainingBatches.length
      ? BatchMember.find({ batch: { $in: trainingBatches.map((b) => b._id) } }).select("batch candidate joined_on left_on").lean<any[]>()
      : Promise.resolve([] as any[]),
  ]);
  const currentEnrolled = currentRows.filter((r) => !isFreshCandidate(r) && !r.archived_at);
  const enrolledByJourney = new Map<string, number>();
  for (const r of currentEnrolled) { const tag = journeyOf({ ...r, active_batch_status: r.active_batch?.status }); enrolledByJourney.set(tag, (enrolledByJourney.get(tag) ?? 0) + 1); }
  const trainingById = new Map(trainingBatches.map((b) => [String(b._id), b]));
  // In training (Umesh, 2026-11-03): held by an ACTIVE batch that has really started (actual_start set). Not the
  // journey tag, which also says "Training Ongoing" for an enrolled person with no seat or a seat in a Planning batch.
  const currentOngoing = currentEnrolled.filter((r) => r.active_batch?.status === "Active" && !!trainingById.get(String(r.active_batch._id))?.actual_start);
  const trainingStarted = new Set<string>(), missingActualStart = new Set<string>(), missingJoinDate = new Set<string>();
  const startedOn = new Map<string, string>();   // candidate -> the earliest IST day their training started, for the week / cumulative columns
  for (const m of trainingMembers) {
    const candidate = String(m.candidate ?? "");
    if (!candidate) continue;
    const b = trainingById.get(String(m.batch));
    const actual = b?.actual_start ? new Date(b.actual_start) : null;
    const joined = m.joined_on ? new Date(m.joined_on) : null;
    const validActual = !!actual && Number.isFinite(actual.getTime());
    const validJoin = !!joined && Number.isFinite(joined.getTime());
    if (!validActual) missingActualStart.add(candidate);
    if (!validJoin) missingJoinDate.add(candidate);
    if (!validActual || !validJoin) continue;
    // actual_start is an instant; joined_on/left_on are business dates stored at UTC midnight.
    // Compare their day keys, never convert a roster business date through the process timezone.
    const actualDay = istDayOf(actual!), joinedDay = joined!.toISOString().slice(0, 10);
    const startedDay = actualDay > joinedDay ? actualDay : joinedDay;
    const left = m.left_on ? new Date(m.left_on) : null;
    if (left && Number.isFinite(left.getTime()) && left.toISOString().slice(0, 10) < startedDay) continue;
    if (startedDay === dayIST) trainingStarted.add(candidate);
    if (startedDay <= dayIST && (!startedOn.has(candidate) || startedDay < startedOn.get(candidate)!)) startedOn.set(candidate, startedDay);
  }
  const learnerMeasuredAt = new Date().toISOString();

  // ---- trainers ------------------------------------------------------------------------------------
  const trainers = await Trainer.find(trainerScope).select("pipeline_status status createdAt unavailable_reason dropped_from_stage").lean<any[]>();
  const liveLinks = trainers.length
    ? await Batch.find({ trainer: { $in: trainers.map((t) => t._id) }, status: { $in: ACTIVE_BATCH_STATUSES } }).select("trainer").lean<any[]>()
    : [];
  const hasLive = new Set(liveLinks.map((b) => String(b.trainer)));
  const buckets = new Map<string, number>(BUCKET_KEYS.map((k) => [k, 0]));
  const approvedByStage = new Map<string, number>(APPROVED_STAGES.map((s) => [s, 0]));
  let assigned = 0, idle = 0, unavailable = 0, rejected_dropped = 0, pipelineTotal = 0, added = 0;
  // Karunn sir, 2026-11-02: a TRAINED trainer who backed out, absconded or is unavailable is counted apart, by
  // reason, so the headcount never reads them as available: Certified + status Unavailable, and Dropped after
  // reaching Certified. A row with no reason recorded says so ("Reason not set") instead of guessing one.
  const NOT_SET = "Reason not set";
  const notAvailable = new Map<string, number>([...TRAINER_UNAVAILABLE_REASON, NOT_SET].map((k) => [k, 0]));
  let droppedAfterTrained = 0;
  const reasonOf = (t: any): string => ((TRAINER_UNAVAILABLE_REASON as readonly string[]).includes(t.unavailable_reason) ? t.unavailable_reason : NOT_SET);
  for (const t of trainers) {
    const tag = trainerAvailabilityTag({ pipeline_status: t.pipeline_status, status: t.status, live_batches: hasLive.has(String(t._id)) ? [t._id] : [] });
    if (tag === "Assigned") assigned++;
    else if (tag === "Certified") idle++;
    else if (tag === "Unavailable") { unavailable++; notAvailable.set(reasonOf(t), notAvailable.get(reasonOf(t))! + 1); }
    else if (tag === "Rejected/Dropped" && t.pipeline_status === "Dropped" && t.dropped_from_stage === "Certified") {
      rejected_dropped++; droppedAfterTrained++; notAvailable.set(reasonOf(t), notAvailable.get(reasonOf(t))! + 1);
    }
    else if (tag === "Rejected/Dropped") rejected_dropped++;
    else {
      pipelineTotal++;
      const key = STAGE_BUCKETS[t.pipeline_status || "Fresh Lead"] ?? "fresh";
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
      if (key === "approved") approvedByStage.set(t.pipeline_status, (approvedByStage.get(t.pipeline_status) ?? 0) + 1);
    }
    const made = t.createdAt ? new Date(t.createdAt).getTime() : NaN;
    if (made >= instants.$gte.getTime() && made <= instants.$lte.getTime()) added++;
  }

  // ---- costs: built only for a viewer who may see money ----------------------------------------------
  const finance = opts.fullView === true || (await hasPermission(viewer, "finance.view"));
  let costs: null | {
    today: { amount: number; entries: number }; month: { amount: number; entries: number; from: string; to: string };
    pending: { count: number; amount: number; raised_today: { count: number; amount: number }; by_month: { month: string; count: number; amount: number }[] };
    payment_pending: { count: number; amount: number; by_month: { month: string; count: number; amount: number }[] };
  } = null;
  if (finance) {
    const monthFrom = `${dayIST.slice(0, 8)}01`;
    const [todayRoll, monthRoll, pendingRows, payRows] = await Promise.all([
      costRollup(scope, { from: dayIST, to: dayIST }),
      costRollup(scope, { from: monthFrom, to: dayIST }),
      ApprovalRequest.find({ action: "cost.post", status: "Pending", createdAt: { $lte: instants.$lte }, ...scope }).select("payload createdAt").lean<any[]>(),
      CostEntry.find({ payment_status: "Payment Pending", entry_date: { $lte: istEnd(dayIST) }, ...scope }).select("amount entry_date").lean<any[]>(),
    ]);
    const sum = (rows: any[], pick: (r: any) => number) => ({ count: rows.length, amount: round2(rows.reduce((s, r) => s + (pick(r) || 0), 0)) });
    const raised = pendingRows.filter((r) => new Date(r.createdAt).getTime() >= instants.$gte.getTime());
    // Umesh, 2026-11-03 ("jabse system start hua hai tabb se"): what is still open, split by month, newest first,
    // back to the oldest open item. Pending approval by the IST month it was raised; payment pending by the month of
    // the expense (entry_date is a business date, read as its own day key).
    const byMonth = (rows: any[], monthOf: (r: any) => string | null, pick: (r: any) => number) => {
      const m = new Map<string, any[]>();
      for (const r of rows) { const k = monthOf(r) ?? "undated"; m.set(k, [...(m.get(k) ?? []), r]); }
      // Newest month first; the "undated" bucket (no usable date) always goes last.
      const rank = (k: string) => (k === "undated" ? "" : k);
      return [...m.entries()].sort((a, b) => rank(b[0]).localeCompare(rank(a[0]))).map(([month, rs]) => ({ month, ...sum(rs, pick) }));
    };
    const okDate = (d: unknown) => { const t = d ? new Date(d as any) : null; return t && Number.isFinite(t.getTime()) ? t : null; };
    costs = {
      today: { amount: round2(todayRoll.totals.actual), entries: todayRoll.totals.entries },
      month: { amount: round2(monthRoll.totals.actual), entries: monthRoll.totals.entries, from: monthFrom, to: dayIST },
      pending: {
        ...sum(pendingRows, (r) => Number(r.payload?.amount)), raised_today: sum(raised, (r) => Number(r.payload?.amount)),
        by_month: byMonth(pendingRows, (r) => { const t = okDate(r.createdAt); return t ? istDayOf(t).slice(0, 7) : null; }, (r) => Number(r.payload?.amount)),
      },
      payment_pending: {
        ...sum(payRows, (r) => Number(r.amount)),
        by_month: byMonth(payRows, (r) => { const t = okDate(r.entry_date); return t ? t.toISOString().slice(0, 7) : null; }, (r) => Number(r.amount)),
      },
    };
  }

  // ---- periods: on the day, this week (Monday..the day), cumulative (since the first target week) ---------
  // Karunn sir, 2026-11-02: "tabular form, stage-wise, against the target plus or minus - the week's target
  // and the cumulative target, both". Every period column is the SAME reading over a different range, and
  // the "on the day" column must equal the day's figure above it (the e2e pins that): one definition each.
  const week = istWeekOf(dayIST);
  const weeklyRows = isScoped(viewer) ? [] : await WeeklyTarget.find({ week_start: { $lte: dayKey(week.from) } }).sort({ week_start: 1 }).lean<any[]>();
  const targetRows = [...weeklyRows];   // the flow rows' weeks; a range cuts this copy, never the trainers' look-back over weeklyRows
  // A chosen range keeps only the target weeks it touches (the week holding `from` counts whole, like the current week).
  if (rangeFrom) { const firstWeek = istWeekOf(rangeFrom).from; for (let i = targetRows.length - 1; i >= 0; i--) if (new Date(targetRows[i].week_start).toISOString().slice(0, 10) < firstWeek) targetRows.splice(i, 1); }
  const cumFrom: string | null = rangeFrom ?? (targetRows.length ? new Date(targetRows[0].week_start).toISOString().slice(0, 10) : null);
  const periods: { key: "day" | "week" | "cum"; from: string | null }[] = [
    { key: "day", from: dayIST },
    { key: "week", from: week.from },
    { key: "cum", from: cumFrom },
  ];
  // Both encodings in one range, as for actual_start above: UTC-midnight of an IST date is 05:30 IST that day.
  const inst = (from: string | null) => ({ ...(from ? { $gte: istStart(from) } : {}), $lte: istEnd(dayIST) });
  const scopedBatchIds = isScoped(viewer) ? (await Batch.find(scope).select("_id").lean<any[]>()).map((b) => b._id) : null;
  const inScopeBatches = scopedBatchIds ? { batch: { $in: scopedBatchIds } } : {};
  const stageMoves = await AuditLog.find({
    // Read from the EARLIER of the range start and the week's Monday: a range starting mid-week must not cut the week column.
    entity: "Trainer", field: { $in: ["pipeline_status", "pipeline_bypass"] }, created_at: inst(cumFrom && cumFrom > week.from ? week.from : cumFrom),
    entity_id: { $in: trainers.map((t) => t._id) },
  }).select("entity_id new_value created_at").lean<any[]>();
  // The transition door audits the target stage; a bypass writes "BYPASS → <stage>".
  const moveStage = (v: unknown) => String(v ?? "").replace(/^BYPASS → /, "");
  const entered = (stageKey: string, from: string | null) => {
    const lo = from ? istStart(from).getTime() : -Infinity;
    const who = new Set<string>();
    for (const m of stageMoves) {
      const st = moveStage(m.new_value);
      // NSDC Rejected sits under "Rejected / dropped" in the Now column (trainerAvailabilityTag), so it enters there too.
      const k = st === "Dropped" || st === "NSDC Rejected" ? "dropped" : STAGE_BUCKETS[st];
      if (k === stageKey && new Date(m.created_at).getTime() >= lo) who.add(String(m.entity_id));
    }
    return who.size;
  };
  const trainersAdded = (from: string | null) => {
    const lo = from ? istStart(from).getTime() : -Infinity, hi = istEnd(dayIST).getTime();
    return trainers.filter((t) => { const at = t.createdAt ? new Date(t.createdAt).getTime() : NaN; return at >= lo && at <= hi; }).length;
  };
  // Same reading as `joined` above (a roster row whose batch exists and is in scope), over a range.
  const countJoined = async (from: string | null) => {
    const rows = await BatchMember.find({ joined_on: { ...(from ? { $gte: dayKey(from) } : {}), $lt: new Date(dayKey(dayIST).getTime() + 86_400_000) } }).select("batch").lean<any[]>();
    if (!rows.length) return 0;
    const live = new Set((await Batch.find({ _id: { $in: [...new Set(rows.map((r) => String(r.batch)))] }, ...scope }).select("_id").lean<any[]>()).map((b) => String(b._id)));
    return rows.filter((r) => live.has(String(r.batch))).length;
  };
  type Per = Record<"day" | "week" | "cum", number>;
  const per = async (fn: (from: string | null) => Promise<number> | number): Promise<Per> =>
    Object.fromEntries(await Promise.all(periods.map(async (p) => [p.key, await fn(p.from)]))) as Per;
  const [fJoined, fEnrolled, fCertified, fCreated, fStarted] = await Promise.all([
    per(countJoined),
    per((from) => Candidate.countDocuments({ enrolled_at: inst(from), ...scope })),
    per((from) => CandidateResult.countDocuments({ certificate_status: "Issued", certificate_date: inst(from), ...inScopeBatches })),
    per((from) => Batch.countDocuments({ createdAt: inst(from), ...scope })),
    per((from) => Batch.countDocuments({ actual_start: inst(from), ...scope })),
  ]);
  const flows = {
    joined: fJoined, enrolled: fEnrolled, certified: fCertified, batches_created: fCreated, batches_started: fStarted,
    training_started: await per((from) => [...startedOn.values()].filter((d) => !from || d >= from).length),
    trainers_added: await per(trainersAdded),
    trainers_entered: Object.fromEntries([...BUCKET_KEYS, "dropped"].map((k) => [k, Object.fromEntries(periods.map((p) => [p.key, entered(k, p.from)])) as Per])) as Record<string, Per>,
  };

  // ---- targets: organisation-wide, so only for an unscoped viewer (a centre login would read the whole
  // company's target against its own centre's actual and see a false gap) -----------------------------------
  const weekRow = targetRows.find((r) => new Date(r.week_start).toISOString().slice(0, 10) === week.from) ?? null;
  const has = (v: unknown) => v !== null && v !== undefined;
  // -356 (Umesh, 2026-11-24): each target is one of three kinds and is read as that kind.
  //  - FLOW (certified, enrolled): new ones each week; the cumulative target is the weekly rows added up (a range: only the weeks it touches).
  //  - LEVEL (in training): this week's row against the number in training now; no cumulative.
  //  - STOCK (trainers): the row is the TOTAL we should have by that week, so it is never added up (two weeks of 10 is 10, not 20).
  //    The target is the current IST week's row (a range: its end week); a blank or missing row takes the latest earlier figure.
  const sumTo = (f: string) => (targetRows.some((r) => has(r[f])) ? targetRows.reduce((s, r) => s + (Number(r[f]) || 0), 0) : null);
  const tgt = (f: string) => (weekRow && has(weekRow[f]) ? Number(weekRow[f]) : null);
  const trainerRow = [...weeklyRows].reverse().find((r) => has(r.trainers_trained)) ?? null;
  const trainerFrom = trainerRow ? new Date(trainerRow.week_start).toISOString().slice(0, 10) : null;
  const trainerTarget = trainerRow ? Number(trainerRow.trainers_trained) : null;
  // The headcount actual is the Trainers table's own two rows (Assigned to a live batch + Free to assign), not a second count.
  // It is today's headcount, even when an earlier date is picked (like the Now column).
  const trainedNowCount = assigned + idle;
  // Each FLOW measure counts from ITS OWN first target week (a range: the range start), so its cumulative actual covers exactly the
  // weeks its cumulative target adds up. One shared start (the first week of ANY measure) put a false surplus on a measure whose
  // targets begin later (trainer totals from 19 Oct, enrolment from 23 Nov). A measure with no target at all keeps cumFrom.
  const flowFrom = (f: string): string | null => {
    if (rangeFrom) return rangeFrom;
    const first = targetRows.find((r) => has(r[f]));
    return first ? new Date(first.week_start).toISOString().slice(0, 10) : cumFrom;
  };
  const certFrom = flowFrom("candidates_certified"), enrFrom = flowFrom("candidates_enrolled");
  const [certCum, enrCum] = await Promise.all([
    certFrom === cumFrom ? flows.certified.cum : CandidateResult.countDocuments({ certificate_status: "Issued", certificate_date: inst(certFrom), ...inScopeBatches }),
    enrFrom === cumFrom ? flows.enrolled.cum : Candidate.countDocuments({ enrolled_at: inst(enrFrom), ...scope }),
  ]);
  const targets = isScoped(viewer) ? null : {
    week_from: week.from, cumulative_from: cumFrom, rows: [
      { key: "trainers_trained", label: "Trainers trained (total now)", week_target: trainerTarget, week_actual: trainedNowCount, cum_target: null as number | null, cum_actual: null as number | null },
      { key: "candidates_in_training", label: "Candidates in training (started Active batch, now)", week_target: tgt("candidates_in_training"), week_actual: currentOngoing.length, cum_target: null as number | null, cum_actual: null as number | null },
      { key: "candidates_certified", label: "Candidates certified (certificate issued)", week_target: tgt("candidates_certified"), week_actual: flows.certified.week, cum_target: sumTo("candidates_certified"), cum_actual: certCum as number | null },
      { key: "candidates_enrolled", label: "Candidates enrolled (new)", week_target: tgt("candidates_enrolled"), week_actual: flows.enrolled.week, cum_target: sumTo("candidates_enrolled"), cum_actual: enrCum as number | null },
    ],
  };

  // ---- the tables: what the screen and the mail both draw ----------------------------------------------
  const weekHead = `This week (${week.from} to ${dayIST})`;
  const cumHead = rangeFrom ? `Range (${rangeFrom} to ${dayIST})` : cumFrom ? `Cumulative (since ${cumFrom})` : "Cumulative (all time)";
  const flowCells = (f: Per) => [fmtN(f.day), fmtN(f.week), fmtN(f.cum)];
  const dash3 = ["—", "—", "—"];
  const mob = planTrackerSummary(planRows).total;
  const stageRow = (k: (typeof BUCKET_KEYS)[number]) => ({
    label: BUCKET_LABEL[k],
    // Certified NOW is every trainer holding the stage: assigned + free + marked unavailable.
    cells: [fmtN(k === "certified" ? assigned + idle + unavailable : (buckets.get(k) ?? 0)), ...flowCells(k === "fresh" ? flows.trainers_added : flows.trainers_entered[k])],
    strong: k === "certified",
  });
  // Order (-351): the stages before Certified, then their sum under the Trainers tab's own name, then Certified, Rejected /
  // dropped and the total those three add up to. "Trained, not available" comes after the total because it is not part of it.
  const trainerRows: DigestTable["rows"] = [
    ...BUCKET_KEYS.filter((k) => k !== "certified").flatMap((k) => [
      stageRow(k),
      // "at stage": under a row of 3 NSDC-approved trainers, "of which NSDC Approved 0" read as a contradiction.
      ...(k === "approved" ? APPROVED_STAGES.map((s) => ({ label: `of which at stage ${s}`, sub: true, cells: [fmtN(approvedByStage.get(s) ?? 0), ...dash3] })) : []),
    ]),
    { label: UNDER_PREP_LABEL, strong: true, cells: [fmtN(pipelineTotal), ...dash3] },
    stageRow("certified"),
    { label: "Assigned to a live batch", sub: true, cells: [fmtN(assigned), ...dash3] },
    { label: "Free to assign", sub: true, cells: [fmtN(idle), ...dash3] },
    { label: "Marked unavailable", sub: true, cells: [fmtN(unavailable), ...dash3] },
    { label: "Rejected / dropped", cells: [fmtN(rejected_dropped), ...flowCells(flows.trainers_entered.dropped)] },
    { label: "Total trainers", strong: true, cells: [fmtN(trainers.length), ...dash3] },
    { label: NOT_AVAILABLE_LABEL, strong: true, cells: [fmtN(unavailable + droppedAfterTrained), ...dash3] },
    ...[...notAvailable.entries()].map(([r, c]) => ({ label: r, sub: true, cells: [fmtN(c), ...dash3] })),
  ];
  const tables: DigestTable[] = [
    {
      key: "trainers", title: "Trainers", head: ["Stage", "Now", "On the day", weekHead, cumHead], rows: trainerRows,
      note: "Now = how many trainers are at this stage today. The other three columns = how many trainers reached this stage in that period (Fresh lead = trainers added). A trainer who was put in directly at a later stage shows in Now only. NSDC approved, TOT not yet complete = the stages listed under it, named as on the Trainers tab. Under preparation = every trainer not yet Certified and not rejected or dropped: Fresh lead + Shortlisted + Documents completed + Sent to NSDC + NSDC approved, TOT not yet complete. It is the Under preparation number on the Trainers tab for the same login. Certified = Assigned to a live batch + Free to assign + Marked unavailable. Total trainers = Under preparation + Certified + Rejected / dropped. Trained, not available = Marked unavailable + trainers dropped after they were Certified. It is for information only: those trainers are already counted in Certified or in Rejected / dropped, so it is not part of the total.",
    },
    {
      key: "candidates", title: "Candidates", head: ["Measure", "Now", "On the day", weekHead, cumHead],
      rows: [
        { label: "Joined into batches", cells: ["—", ...flowCells(flows.joined)] },
        { label: "Enrolled", cells: [fmtN(currentEnrolled.length), ...flowCells(flows.enrolled)] },
        // Umesh, 2026-11-03: say what the Enrolled-now figure is made of. The same journey tag the Candidates screen
        // shows per person (journeyOf), so a click-through count agrees; the sub-rows add up to Enrolled now.
        ...JOURNEY_TAGS.map((tag) => ({ label: `of which ${tag}`, sub: true, cells: [fmtN(enrolledByJourney.get(tag) ?? 0), ...dash3] })),
        { label: "Training started", cells: ["—", ...flowCells(flows.training_started)] },
        { label: "In training (started Active batch)", strong: true, cells: [fmtN(currentOngoing.length), ...dash3] },
        // -351: was "Certified (certificate issued)", which read as the same thing as "of which Certified" above it (177 vs 63
        // in the 10 Nov mail). That sub-row is everyone with a Pass; this row is certificates issued in the period.
        { label: "Certificates issued", strong: true, cells: ["—", ...flowCells(flows.certified)] },
        { label: "Batches created", cells: ["—", ...flowCells(flows.batches_created)] },
        { label: "Batches started", cells: ["—", ...flowCells(flows.batches_started)] },
        { label: "Mobilised (planning batches)", cells: [`${fmtN(mob.mobilised)} of ${fmtN(mob.target)} (gap ${fmtN(mob.gap)})`, ...dash3] },
      ],
      note: "Now = the position today, even when an earlier date is picked. The other three columns = what happened in that period. Enrolled now = everyone who has started the batch journey, whatever happened next; the 'of which' rows split it by where each person is now (the same tag as on the Candidates screen) and add up to it. Training Ongoing is the Candidates screen's tag: enrolment is complete and the batch has not finished. It also counts people whose batch has not started yet, has no start date recorded or was cancelled, and people with no batch at the moment. In training counts only people in an Active batch that has a start date recorded, whatever their tag. So the two numbers need not match. Certified under Enrolled = people whose result in their latest batch is Pass, whenever it was recorded; a person who later dropped out or joined a new batch is under that tag instead. Certificates issued = certificates marked Issued with a certificate date in that period. It counts certificates, not people. Enrolment dates are recorded since mid-August 2026, so a candidate imported before that shows in Now only. Joined into batches counts seats: a person who re-joined counts twice, and seats in cancelled batches still count. Batches created includes batches cancelled later.",
    },
  ];
  if (targets) tables.push({
    key: "targets", title: "Against target", head: ["Measure", "Week target", "Week actual", "+/−", "Cumulative target", "Cumulative actual", "+/−"],
    rows: targets.rows.map((r) => ({
      label: r.label,
      cells: [fmtN(r.week_target), fmtN(r.week_actual), fmtVar(r.week_actual, r.week_target), fmtN(r.cum_target), fmtN(r.cum_actual), fmtVar(r.cum_actual, r.cum_target)],
      tones: ["", "", toneOf(r.week_actual, r.week_target), "", "", toneOf(r.cum_actual, r.cum_target)],
    })),
    // -356: what each row counts, in plain words (screen only: the mail carries no notes).
    note: weekRow || trainerRow
      ? `${weekRow ? "" : `No target row is set for the week of ${week.from} (Admin, Targets), so only the trainers' figure is shown, carried forward. `}Targets come from the weekly plan (RPL - Revised Plan, Sheet2), entered under Admin, Targets. Week of ${week.from}. `
        + `Trainers: the target is the total number of trained trainers we should have by this week. It is not added up over the weeks${trainerFrom && trainerFrom !== week.from ? ` (this week has no figure, so the latest earlier one, from the week of ${trainerFrom}, is used)` : ""}. The actual is the trainers trained today: Assigned to a live batch + Free to assign in the Trainers table, today's count even when an earlier date is picked. The +/− is that total against that total, and it has no cumulative figure. `
        + `Candidates in training: this week's target against the number in training today, not a running total, so it has no cumulative figure. `
        + `Candidates certified (certificate issued) and Candidates enrolled (new) count NEW ones: the week target is the figure for this week, and the cumulative target is the weekly figures added up ${rangeFrom ? `from the week of ${rangeFrom} (that week counted whole)` : `from the first week that measure has a target (certified from ${certFrom ?? "—"}, enrolled from ${enrFrom ?? "—"}), up to and including this whole week`}, against what actually happened from that same day. The week actual is counted up to ${dayIST}, so early in the week the +/− shows what is still to do. `
        + `Certified matches Certificates issued in the Candidates table: it counts certificates, not people. Enrolled matches the Enrolled row of the Candidates table in its This week column; in its Cumulative (or Range) column only when both start on the same day (that table starts ${cumFrom ?? "at all time"}).`
      : `No target is set for the week of ${week.from} (Admin, Targets).`,
  });
  // -351 (Umesh, 2026-11-10: "cost wale mai bhi label thik krne hai"): every row names its real date or month. "On the day" and
  // "this month" made the reader work out which; "Entered this month" sat beside "of which entered in <month>" and counted
  // something else (it adds the approved row, which goes by expense date). The figures are the same as before.
  if (costs) {
    const reportMonth = dayIST.slice(0, 7);
    const costDay = dayName(dayIST), costMonth = monthName(reportMonth);
    // The month figures run from the 1st to the report date, so the label says that span and not the bare month, which read
    // as the whole month (review of -351). On the 1st the span is that one day.
    const costSpan = dayIST.endsWith("-01") ? costDay : `1 to ${costDay}`;
    // Under Pending approval the month rows add up to it. What was entered on the report day is a part of the report month's
    // row, so it goes straight under that row and is named as part of it; listed beside the months as one more "of which", the
    // rows added up to more than the parent. With nothing pending from the report month there is no such row: the day's row
    // leads, and is named by its day alone, because "of the <month> amount" would point at an amount the table does not show.
    const pendingSubs: DigestTable["rows"] = costs.pending.by_month.map((m) => ({ label: `of which entered in ${monthName(m.month)}`, sub: true, cells: [fmtRs(m.amount), fmtN(m.count)] }));
    const reportMonthAt = costs.pending.by_month.findIndex((m) => m.month === reportMonth);
    pendingSubs.splice(reportMonthAt + 1, 0,
      { label: reportMonthAt >= 0 ? `of the ${costMonth} amount, entered on ${costDay}` : `of which entered on ${costDay}`, sub: true, cells: [fmtRs(costs.pending.raised_today.amount), fmtN(costs.pending.raised_today.count)] });
    tables.push({
      key: "costs", title: "Costs", head: ["Measure", "Amount", "Count"],
      // The note says two things a skeptic read of the code turned up (2026-11-10): a cost that needs no approval (pre-approved
      // head, the rule switched off, an Admin entry on a finished batch) is in the Approved rows at once; and a pending EDIT of an
      // approved cost (payload.kind "cost-edit", payload.amount = the full new amount) sits in Pending approval while its old
      // amount is still in the Approved rows. -351 said the combined Total held it twice; -352 removed that Total, so no row adds them.
      note: `A cost that needs approval is counted in the Approved rows only after it is approved. Until then it shows under Pending approval, by the month it was entered. A cost that needs no approval is counted in the Approved rows straight away. Approved rows go by the expense date written on the entry, not the day it was approved. Every row counts up to the report date. Approved and pending are shown apart and are not added together. A change to an approved cost that is waiting for approval is listed under Pending approval with its full new amount. The old amount stays in the Approved rows until the change is decided. Payment not yet made covers approved costs only, by the month of the expense date. Pending approval and payment not yet made include everything still open, however old.`,
      // Manish sir, 2026-11-06: read "Month to date Rs 540" as wrong because his own November entries were still pending. So
      // the table leads with what is waiting and every approved row says it is approved. -350/-351 also added one row adding
      // the month up (approved by expense date + pending by the month entered), at his request. -352 (Umesh, 2026-11-12:
      // "Approved aur pending alag"): that combined Total is removed. It mixed two different things and counted a pending
      // change to an approved cost twice; the Pending and Approved rows above already carry both figures, each on its own.
      rows: [
        { label: "Pending approval (entered, not yet approved)", strong: true, cells: [fmtRs(costs.pending.amount), fmtN(costs.pending.count)] },
        ...pendingSubs,
        // The report day's approved figure is a part of the month-so-far figure, so it is a row under it, not a row beside it.
        { label: `Approved, expense date ${costSpan}`, cells: [fmtRs(costs.month.amount), fmtN(costs.month.entries)] },
        { label: `of which expense date ${costDay}`, sub: true, cells: [fmtRs(costs.today.amount), fmtN(costs.today.entries)] },
        { label: "Approved, payment not yet made", cells: [fmtRs(costs.payment_pending.amount), fmtN(costs.payment_pending.count)] },
        ...costs.payment_pending.by_month.map((m) => ({ label: `of which expense date in ${monthName(m.month)}`, sub: true, cells: [fmtRs(m.amount), fmtN(m.count)] })),
      ],
    });
  }

  return {
    day: dayIST,
    range_from: rangeFrom,
    generated_at: new Date().toISOString(),
    week,
    flows,
    targets,
    tables,
    finance,
    // The costs sentence only for a viewer who gets the Costs table; anyone else would read about figures they never see.
    live_note: `The Now columns (learner totals, training-date exceptions, mobilisation, trainer availability) show today's position, even when an earlier date is picked.${costs ? " Pending approval and payment not yet made show what is still open today; for an earlier date they count what had been entered by then." : ""}`,
    candidates: {
      joined: { total: by_batch.reduce((s, r) => s + r.count, 0), by_batch },
      enrolled: { total: enrolled },
      training_started: {
        total: trainingStarted.size,
        exceptions: { missing_actual_start: missingActualStart.size, missing_join_date: missingJoinDate.size, measured_at: learnerMeasuredAt },
      },
      current: { enrolled: currentEnrolled.length, training_ongoing: currentOngoing.length, measured_at: learnerMeasuredAt },
      batches_created: listOf(created),
      batches_started: listOf(started),
      mobilised: planTrackerSummary(planRows).total,
    },
    trainers: {
      assigned, idle, unavailable, rejected_dropped, added, total: trainers.length,
      not_available: { total: unavailable + droppedAfterTrained, dropped_after_trained: droppedAfterTrained, by_reason: Object.fromEntries(notAvailable) },
      pipeline: { total: pipelineTotal, buckets: BUCKET_KEYS.map((k) => ({ key: k, label: BUCKET_LABEL[k], count: buckets.get(k) ?? 0 })) },
    },
    costs,
  };
}
export type DailyDigest = Awaited<ReturnType<typeof dailyDigest>>;

// ---------- The high-level report (QA-398) ----------
// Karunn sir, 18:51: "aapki ek ye HIGH LEVEL aur doosra batch planning - bas in do mein saara kaam
// nikal jaata hai, teesri cheez ki zaroorat hi nahi." This is the first of those two.
//
// Rows are institutions, columns are job roles, and FIVE figures sit under each job role. Two of
// them come from the client's own sheet and three from our records, and the screen says which is
// which - a number whose origin is not stated is a number nobody can argue with.
//
// THE ONE MISTAKE THIS FUNCTION EXISTS TO NOT MAKE: cells are SUMMED, never assigned. A
// (centre x job role) cell can receive more than one PROGRAMME, because a programme is
// scheme-x-job-role fused while his columns are job roles alone. Writing `cell[centre][role] = v`
// is keep-last, and keep-last was measured to leave Approved looking EXACTLY RIGHT while Target
// went quietly short - so a reviewer who checks Approved, sees it reconcile, and concludes the
// report is sound is precisely the person it fools. Summing costs one character and removes the
// whole class.
// QA-527 (-175): `approved` alone cannot answer the question people actually ask of this report.
// Umesh, reading the shipped report: "ye approved location ka hai ya not approved ka, vo pata nahi
// chal raha." He is right, and the data says why. Measured on production 2026-08-21, all 55 rows:
//
//     Approved         31 rows    7,315
//     (blank)          24 rows    4,775
//     "Unapproved"      0 rows        0
//
// So the 4,775 the screen renders as "0 approved" is not a refusal by anybody. NOBODY HAS FILLED
// THOSE ROWS IN. Collapsing the two into one zero is what Karunn sir is complaining about at 13:08
// when he says leaving them blank means "koi reporting kabhi fix ho hi nahi sakti", and what he is
// asking for at 17:09: "ab usme ye bhi aa sakta hai ki approve kitne hain, NOT APPROVED kitne hain."
//
// Three buckets, and they sum back to `target` by construction - so the row can always be read as
// "of this much target, this much is approved, this much is refused, and this much nobody has said."
export type ReportCell = {
  target: number; approved: number; not_approved: number; unknown: number;
  // REQ-365f. The CEO reads "no verdict yet" as "not approved"; the report counts them apart
  // because a blank sheet cell is not a refusal (QA-527/528). Umesh settled it verbatim:
  // "alag rakho, par jod kar bhi dikhao" - keep them separate AND show them added. So the three
  // counts above are untouched evidence and this is a FOURTH, combined figure beside them.
  //
  // IT IS NEVER ASSIGNED A LITERAL. Every place a cell is built or summed recomputes it through
  // `notYetApproved` below, so it cannot drift from the two figures it is made of. A stored sum
  // is a transcription, and a transcription of a number sitting on the same screen as its own
  // parts is exactly what goes stale first.
  not_yet_approved: number;
  mobilised: number; in_training: number; certified: number;
};

// ONE definition of the combined figure. Everything that needs it calls this; nothing adds the
// two fields together on its own.
export const notYetApproved = (c: { not_approved: number; unknown: number }) =>
  c.not_approved + c.unknown;
export type ReportRow = {
  location: { _id: string; name: string; code?: string };
  cells: Record<string, ReportCell>;   // job role -> figures
  total: ReportCell;
  // criterion 3: every row must read Target >= Mobilised >= In Training >= Certified, or SAY why
  // not. A report that silently renders an impossible row teaches people to distrust all of it.
  breaks: string[];
  // QA-562 (-177): the centre's verdict is computed HERE and sent, so the screen renders a word it
  // was given rather than deriving its own. rules.ts pulls in mongoose, so a client component
  // cannot import centreVerdict() - and a second copy in the page is exactly how the screen and
  // the Excel export would drift apart on what "Approved" means.
  verdict: ReturnType<typeof centreVerdict>;
};

// QA-1074 (Umesh, 24/08, with a screenshot of /reports): "yeh total targets me main click karoon
// to woh mujhe 12,090 waali rows par le jaaye na? This is the way you see how the data is
// occurring." A tile is a dead end today - it states a number and offers no way to ask what it is
// made of, which is also why he read a Passed figure as under-counted when it was simply older
// than he was.
//
// The drill-down is NOT a second query. It is the SAME rows the tiles are summed from, shipped
// alongside them, so a panel and the tile above it cannot disagree - `sum(detail[k]) === total[k]`
// for every k, by construction rather than by care. That equality is pinned in scripts/e2e.mjs.
//
// One entry per LocationTarget row, deliberately NOT per `cells` entry: a (centre x job role) cell
// is SUMMED over programmes (a programme is scheme-x-job-role fused, his columns are job roles
// alone), so a cell has no single tc_status to show. The row does, and the row is what a person
// then goes and edits.
export type ReportDetailRow = {
  location: { _id: string; name: string };
  role: string; program_code: string;
  target: number; approved: number; not_approved: number; unknown: number;
  not_yet_approved: number;   // REQ-365f, derived - see ReportCell
  mobilised: number; in_training: number; certified: number;
  // The two TC Statuses, side by side, because they are NOT the same field and the difference is
  // what a reader is actually looking for. `row_status` is LocationTarget.tc_status - the ONE this
  // report counts. `centre_status` is Location.tc_status - what the sheet wrote on the centre.
  // sync.ts:89-97 has said since -100 that a sheet can correct the centre and never move the
  // report; measured on production 2026-08-24, EIGHT rows carrying 1,740 of target sit blank while
  // their own centre already reads "Approved". Printing one without the other is what made that
  // invisible.
  row_status: string;
  centre_status: string;
  // -253: null on the centre x role row (target/approved/not_approved/unknown live there);
  // populated on the per-batch rows added for mobilised/in_training/certified. `status` travels so
  // the client can grey out editing on a Completed/Cancelled batch instead of offering an input
  // that will always 409 (the batch PATCH door refuses on those statuses).
  batch: { _id: string; code: string; govt_batch_id: string | null; status: string } | null;
};

const emptyCell = (): ReportCell => ({
  target: 0, approved: 0, not_approved: 0, unknown: 0, not_yet_approved: 0,
  mobilised: 0, in_training: 0, certified: 0,
});
const addInto = (a: ReportCell, b: ReportCell) => {
  a.target += b.target; a.approved += b.approved; a.not_approved += b.not_approved;
  a.unknown += b.unknown; a.mobilised += b.mobilised;
  a.in_training += b.in_training; a.certified += b.certified;
  // RECOMPUTED, not accumulated. `a.not_yet_approved += b.not_yet_approved` gives the same
  // arithmetic today and would make this a SECOND place the figure is maintained - the two could
  // then disagree after any future edit to either part. Deriving it here means the sum and its
  // parts are one statement rather than two that happen to agree.
  a.not_yet_approved = notYetApproved(a);
};

// QA-527: the sheet's verdict on one (centre x job role) row, in three states rather than two.
// A single trimmed, case-insensitive comparison so "approved", "Approved " and "APPROVED" are the
// same answer - the value arrives from a spreadsheet a human types into, and the old strict `===`
// would have read a trailing space as "not approved". Anything that is neither of the two known
// words is `unknown`, INCLUDING a value nobody recognises: inventing a fourth bucket for it would
// hide it, and calling it "not approved" would put words in the client's mouth.
export function tcVerdict(tc_status: unknown): "approved" | "not_approved" | "unknown" {
  const s = String(tc_status ?? "").trim().toLowerCase();
  if (s === "approved") return "approved";
  if (s === "unapproved" || s === "not approved" || s === "rejected") return "not_approved";
  return "unknown";
}

// QA-552 (-176): `unknown` is a DEFAULT, so it receives a blank AND any word nobody taught this
// function. The screen labelled the whole bucket "TC Status is BLANK" - which is the same
// two-meanings-one-number defect QA-527 was raised to end, one level down and written by me while
// fixing it. It is not hypothetical: Karunn sir says "transferable" out loud at 12:31 about the
// very rows in dispute, and a sheet edit that writes it would be counted as "nobody has filled
// this in" under a label asserting exactly that.
//
// Rather than invent a fourth column for something that is currently empty, the unrecognised
// VALUES are collected and reported, so the day one appears it is visible instead of absorbed.
// QA-542/QA-562 (-177): one centre's verdict, in ONE place. The screen needs it for its column,
// its filter and its sort; the Excel export needs the same word or the file and the screen answer
// the same question differently - which is the whole disease ARCHITECTURE section 3 is about, and
// the export is exactly where a disagreement would be found last.
export function centreVerdict(c?: { target?: number; approved?: number; not_approved?: number; unknown?: number }):
  "" | "Approved" | "Not approved" | "No verdict yet" | "Mixed" {
  const t = c?.target ?? 0;
  if (!t) return "";
  if ((c?.approved ?? 0) === t) return "Approved";
  if ((c?.not_approved ?? 0) === t) return "Not approved";
  if ((c?.unknown ?? 0) === t) return "No verdict yet";
  return "Mixed";
}

export function unrecognisedTcStatus(tc_status: unknown): string | null {
  const raw = String(tc_status ?? "").trim();
  if (!raw) return null;                       // blank is a known, expected state
  return tcVerdict(raw) === "unknown" ? raw : null;
}

// QA-1074 (Umesh, 24/08): "kuch aisa notify ho sakta hai ki sheet ka kuch data hai jiski wajah se
// mismatch ho raha hai… inhone approved se no-verdict me convert kar diya, toh count yahan disturb
// ho gaya." Three DIFFERENT things can hold this report behind the client's sheet, and lumping
// them into one scary number would be the third time this file was asked not to do that:
//
//   1. Changes sitting in the Sync inbox that WOULD move these figures when actioned.
//   2. The last sync run's own verdict — it can come back Partial, and it says why in a sentence
//      it wrote itself.
//   3. Rows whose TC Status never reached the field this report counts (filled by reportRollup).
//
// MEASURED on production 2026-08-24 before writing any of it, because the honest answer turned out
// to be the uncomfortable one: 20 changes are Open, and ZERO of them can move a figure here — 19
// are `tc_password` and one is a CENTRE-level `tc_status` that writes Location.tc_status, which no
// count in this report reads. A banner saying "20 pending changes affect this report" would have
// been a lie the day it shipped. So the affecting ones are counted THROUGH targetRowField(), the
// same predicate the apply door refuses through, and the screen is allowed to say zero.
export type ReportSyncGap = {
  open_total: number;
  open_affecting: number;
  last_synced_at: string | null;
  last_status: string;
  last_error: string;
  source_name: string;
  verdict_not_on_row: { rows: number; target: number };
  // QA-1263: the client's own arithmetic, answered. `sheet_total` is what THEIR column adds up to,
  // `erp_total` is what this report counts, and `skipped` + `unexplained` say where the difference
  // went. Null when the caller may not see the sheet surface (same right as `source_name` and
  // `last_error` — see the note on showSource below), and null before the first sync that recorded it.
  target_recon: (TargetRecon & { erp_total: number }) | null;
};

// `showSource` — QA-1104 (checker, cycle 1). The COUNTS below are location-scoped and are the part
// Umesh asked for; the SOURCE fields (its name, its status, and the sync's own error sentence) are
// not. `/api/sheet-changes` and `/api/sync-sources` both refuse a user without `sheet.approve` with
// an explicit 403, so the product has already decided that surface is privileged — and cycle 1
// handed a piece of it to every authenticated role, a Trainer included, measured by the checker on
// five logins. `last_error` is the sharp end: `sync.ts:453` assigns it straight from a caught
// exception, so on a different failure it can carry the workbook URL or the provider's own message.
//
// Decided in the ROUTE, not here, and passed in as a plain boolean: rules.ts has no session
// concept and giving it one to answer this would be a bigger change than the defect.
async function reportSyncGap(scope: Record<string, unknown> = {}, showSource = false): Promise<ReportSyncGap> {
  // Same `scope` object the targets are read with: it is `{location: {$in: […]}}` or `{}`, and
  // SheetChange carries `location` too, so a centre login is told about its own centres and not
  // about somebody else's. Only `field_name` is selected — nothing here needs a value, and one of
  // these rows is a TC password.
  const open = await SheetChange.find({ ...scope, status: "Open" }).select("field_name").lean<any[]>();
  // Not fetched at all when it may not be shown — an omitted field cannot be leaked by a later
  // renderer, and this one is read straight out of an upstream exception.
  const source = showSource
    ? await SyncSource.findOne({ active: true }).sort({ last_synced_at: -1 })
      .select("name last_synced_at last_status last_error last_target_recon").lean<any>()
    : null;
  // QA-1263: shape-checked rather than trusted. This field is Mixed on the model (the shape belongs
  // to sync.ts), so a source written before this existed, or by an older build, hands back null or a
  // half-object — and a screen that renders `undefined.toLocaleString()` is a worse outcome than a
  // screen that says nothing. One test, here, so no renderer has to repeat it.
  const r = source?.last_target_recon as TargetRecon | null | undefined;
  const recon: TargetRecon | null = r && typeof r.sheet_total === "number" && Array.isArray(r.skipped) ? r : null;
  return {
    open_total: open.length,
    open_affecting: open.filter((c) => targetRowField(String(c.field_name ?? ""))).length,
    last_synced_at: source?.last_synced_at ? new Date(source.last_synced_at).toISOString() : null,
    last_status: String(source?.last_status ?? ""),
    // VERBATIM, and never parsed. The sync writes a whole sentence naming what it skipped and what
    // to do about it; deriving a count by running a regex over somebody's prose is the QA-805
    // mistake (a warning chosen by grepping a note showed the wrong warning). Show the sentence.
    last_error: String(source?.last_error ?? ""),
    source_name: String(source?.name ?? ""),
    // Filled by reportRollup once the rows are in hand — it needs the targets, and this function
    // deliberately does not load them a second time.
    verdict_not_on_row: { rows: 0, target: 0 },
    // QA-1263: gated on the SAME right as source_name/last_error, and for the same QA-1104 reason —
    // this is a whole-SHEET total, so handing it to a location-scoped user would tell them the
    // org-wide target through a screen that otherwise shows them only their own centres.
    // `erp_total` is filled by reportRollup, which is the only caller that has the summed rows.
    target_recon: recon ? { ...recon, erp_total: 0 } : null,
  };
}

// `opts.sheetSource` — QA-1104. Defaults to FALSE, so a caller that says nothing gets the safe
// answer: the Excel export takes this path and never carried the source fields anyway.
export async function reportRollup(scope: Record<string, unknown> = {}, opts: { sheetSource?: boolean; orientation?: "location" | "program" } = {}) {
  // QA-532 (REQ-365e second half; Karunn sir, 20-Aug 16:53/17:00): "aur ek ULTA - ki main program
  // ki dekhna chahun, ki khaali Solar Panel... Solar Panel Installation ke liye ACROSS ALL
  // LOCATIONS target itna tha." The location-first table below already groups the exact same
  // per-(location, program) figures by location then job role; `flipped` groups the SAME figures
  // by job role then location instead — a transposition, not a second aggregation. `ReportRow`'s
  // `location` field is reused to carry the row's identity either way (a location normally, a
  // programme when flipped) rather than inventing a parallel type the UI would have to branch on;
  // both shapes are `{_id,name,code}`. Everything below this point (candBy/passBy/detail/grand/
  // breaks) is computed exactly once regardless of orientation - only which map two variables key
  // into changes.
  const flipped = opts.orientation === "program";
  // find() + populate, not an aggregation over the scope filter: authz.ts builds `$in` from
  // `.map(String)`, mongoose casts strings to ObjectId inside find() but NOT inside a pipeline,
  // and four live defects came from exactly that (QA-302, QA-347, QA-350, QA-395). The
  // aggregations below only ever receive ObjectIds taken off documents we already loaded.
  const targets = await LocationTarget.find(scope)
    // QA-1074: `tc_status` on the CENTRE as well, so the drill-down can print it beside the row's
    // own. Two fields with one name is the trap this report has been walking past since -100.
    .populate("location", "name code tc_status")
    .populate("program", "name code scheme")
    .lean<any[]>();
  // QA-1074: the sync block is computed even when this scope has no targets at all. A centre login
  // with nothing mapped yet is precisely who needs to be told the sheet is only half-read.
  const sync_gap = await reportSyncGap(scope, !!opts.sheetSource);
  const measured_at = new Date().toISOString();
  if (!targets.length) {
    return {
      rows: [] as ReportRow[], roles: [] as string[], total: emptyCell(), sources: SOURCES,
      // Same KEYS as the populated return, always. The screen reads `detail` and `sync_gap`
      // unconditionally, and an empty result that quietly ships a different shape is a crash
      // waiting for the first centre that has no targets.
      unrecognised_status: [] as { value: string; rows: number }[],
      detail: [] as ReportDetailRow[], measured_at, sync_gap, labels: REPORT_LABELS,
    };
  }

  const locIds = [...new Set(targets.map((t) => t.location?._id).filter(Boolean))];
  const progIds = [...new Set(targets.map((t) => t.program?._id).filter(Boolean))];
  const key = (l: unknown, p: unknown) => `${String(l)}|${String(p)}`;

  // -253 (Umesh, on the client's own OneDrive sheet, which carries a numeric Batch ID per row):
  // "location wise, batch wise analytics" — the drill drawer needs a batch dimension this report
  // has never had. Fetched here, alongside `targets`, so it shares the same (location, program)
  // scope rather than a second, driftable query.
  const batches = await Batch.find({ location: { $in: locIds }, program: { $in: progIds } })
    .select("code govt_batch_id status location program").lean<any[]>();
  const batchIds = batches.map((b) => b._id);
  const batchesByKey = new Map<string, any[]>();
  for (const b of batches) {
    const k = key(b.location, b.program);
    if (!batchesByKey.has(k)) batchesByKey.set(k, []);
    batchesByKey.get(k)!.push(b);
  }

  // QA-556 (-177) - MOBILISED MEANS ENROLLED INTO A BATCH. Umesh, 2026-08-21, correcting the
  // column's stated source on the live screen: "mobilized vo hoga jo koi bhi ENROLLED hoga uss
  // batch mai. enrollment is needed."
  //
  // It used to count EVERY candidate record for the centre x job role at whatever stage, which
  // made the number "people we have typed in" rather than "people who are actually on a batch".
  // The report's own caveat had been apologising for that since -170 - "Mobilised currently tracks
  // In Training closely, because candidates are entered when they enrol" - and his instruction is
  // the resolution: stop describing the pool, count the enrolment.
  //
  // MEASURED on production before changing it, so the size of the move is known and not a
  // surprise: 252 candidate records, 251 of them on a batch roster, 209 with lifecycle Enrolled.
  // So Mobilised goes 252 -> 251 today. The point is not the one row - it is that the two columns
  // now mean two different things on purpose: Mobilised is "ever enrolled onto a batch here",
  // In training is "studying right now", and the gap between them (Failed 30, Completed 9,
  // Dropped 1) is a real funnel rather than an artefact of when a record was typed.
  //
  // `enrolled` is a lookup rather than a status test because BatchMember.status is null on every
  // one of the 251 live rows - the roster row EXISTING is the enrolment.
  const candRows = await Candidate.aggregate([
    { $match: { location: { $in: locIds }, program: { $in: progIds } } },
    { $lookup: { from: "batchmembers", localField: "_id", foreignField: "candidate", as: "bm" } },
    { $group: {
      _id: { l: "$location", p: "$program" },
      mobilised: { $sum: { $cond: [{ $gt: [{ $size: "$bm" }, 0] }, 1, 0] } },
      in_training: { $sum: { $cond: [{ $eq: ["$lifecycle_status", "Enrolled"] }, 1, 0] } },
    } },
  ]);
  const candBy = new Map(candRows.map((r: any) => [key(r._id.l, r._id.p), r]));

  // Certified = an assessment result of Pass. The screen names it that way rather than
  // "certified", because a certificate being ISSUED is a further step and conflating the two
  // would overstate the last column of every row.
  const passRows = await CandidateResult.aggregate([
    { $match: { result: "Pass" } },
    { $lookup: { from: "candidates", localField: "candidate", foreignField: "_id", as: "c" } },
    { $unwind: "$c" },
    { $match: { "c.location": { $in: locIds }, "c.program": { $in: progIds } } },
    { $group: { _id: { l: "$c.location", p: "$c.program" }, certified: { $sum: 1 } } },
  ]);
  const passBy = new Map(passRows.map((r: any) => [key(r._id.l, r._id.p), r]));

  // -253: the SAME three measures, one level deeper — grouped by the individual Batch instead of
  // collapsed to the centre x role. Kept as SEPARATE aggregations from candRows/passRows above
  // (never folded in), so the centre-level cells/total/grand — what the main table, the tiles and
  // the Excel export read — cannot be touched by this change even by accident.
  //
  // Mobilised/In-training are attributed to a candidate's MOST RECENT BatchMember row, not every
  // historical one (Umesh, 2026-08-26: "sirf uske AAKHRI batch me ginno"). Without this, a
  // candidate who dropped Batch A and re-enrolled into Batch B at the same centre x role would be
  // counted once under each — two batch-rows summing to more than the one centre tile above them,
  // the exact "footer disagrees with the tile" failure this report has fought before (QA-1074,
  // QA-762). $sort before $group + $first is the standard way to pick "latest row per group"
  // without a MongoDB version dependency on $sortArray.
  const candBatchRows = await Candidate.aggregate([
    { $match: { location: { $in: locIds }, program: { $in: progIds } } },
    { $lookup: { from: "batchmembers", localField: "_id", foreignField: "candidate", as: "bm" } },
    { $unwind: "$bm" },
    // `joined_on` alone is not enough to break the tie: it is day-truncated at write time
    // (`dayKey(...)`/`istToday()`, :602-603), so a drop-and-rejoin done within the same calendar
    // day carries an IDENTICAL `joined_on` on both rows. `createdAt` (from this schema's own
    // `{ timestamps: true }`) is millisecond-precision and always reflects true creation order —
    // sort on it second, so a genuine multi-day gap still wins on `joined_on` first.
    { $sort: { "bm.joined_on": -1, "bm.createdAt": -1 } },
    { $group: {
      _id: "$_id",
      location: { $first: "$location" }, program: { $first: "$program" },
      lifecycle_status: { $first: "$lifecycle_status" },
      latest_batch: { $first: "$bm.batch" },
    } },
    { $match: { latest_batch: { $in: batchIds } } },
    { $group: {
      _id: { l: "$location", p: "$program", batch: "$latest_batch" },
      mobilised: { $sum: 1 },
      in_training: { $sum: { $cond: [{ $eq: ["$lifecycle_status", "Enrolled"] }, 1, 0] } },
    } },
  ]);
  const candBatchBy = new Map(candBatchRows.map((r: any) =>
    [`${key(r._id.l, r._id.p)}|${String(r._id.batch)}`, r]));

  // Certified needs no unwind at all — CandidateResult already carries `batch` directly, one row
  // per (batch, candidate) (models/index.ts, unique index), so regrouping by batch instead of by
  // centre x role cannot change which rows are summed, only how they are bucketed.
  const passBatchRows = await CandidateResult.aggregate([
    { $match: { result: "Pass", batch: { $in: batchIds } } },
    { $group: { _id: "$batch", certified: { $sum: 1 } } },
  ]);
  const passBatchBy = new Map(passBatchRows.map((r: any) => [String(r._id), r.certified]));

  const byLoc = new Map<string, ReportRow>();
  const roles = new Set<string>();
  const grand = emptyCell();
  // QA-552: every TC Status value this function did not recognise, and how many rows carry it.
  const unrecognised = new Map<string, number>();
  // QA-1074: the rows the tiles are made of. Filled from the SAME `one` object that is summed into
  // the cell, the centre total and the grand total — one construction, four consumers.
  const detail: ReportDetailRow[] = [];

  for (const t of targets) {
    if (!t.location?._id || !t.program?._id) continue;
    const role = String(t.program.name ?? "").trim() || String(t.program.code ?? "");
    // QA-532: normally the ROW is the location (keyed on its real _id) and the CELL key is the
    // job-role NAME - two different programme documents that happen to share a name already
    // SUM into that one cell (QA-398's own "sum not assign" fixture). Flipped, the axes trade:
    // the ROW must key on that SAME role name, for the SAME reason - two programme _ids sharing
    // one name are the client's one job role, and grouping by the raw _id instead would split
    // them back into two rows, silently un-doing the sum-not-assign discipline on the other axis.
    // (Caught by this unit's own fixture: two same-named, differently-_id'd programmes at two
    // centres first came back as two rows before this fix, not one.)
    const groupKey = flipped ? role : String(t.location._id);
    const groupName = flipped ? role : t.location.name;
    const groupCode = flipped ? undefined : t.location.code;
    const cellKey = flipped ? String(t.location.name ?? "").trim() : role;
    roles.add(cellKey);
    const lid = groupKey;
    if (!byLoc.has(lid)) {
      byLoc.set(lid, {
        location: { _id: lid, name: groupName, code: groupCode },
        cells: {}, total: emptyCell(), breaks: [], verdict: "",
      });
    }
    const row = byLoc.get(lid)!;
    if (!row.cells[cellKey]) row.cells[cellKey] = emptyCell();

    const c = candBy.get(key(t.location._id, t.program._id));
    const p = passBy.get(key(t.location._id, t.program._id));
    // QA-527: the sheet's own verdict, per (centre x job role) row, split three ways instead of
    // two. The target lands in exactly ONE of the three, so approved + not_approved + unknown is
    // always target and a reader can check the row adds up without being told to.
    const tgt = t.approved_target ?? 0;
    // QA-1075: the row's own tc_status wins when it has one (a per-target verdict is more specific
    // than the centre's), but a row that has never been told its own verdict falls back to the
    // centre's — same precedence rules.ts:4650 already uses for readinessBlockers. `||`, not `??`:
    // sync.ts's "Update target" write stores a cleared cell as "" (QA-497 — "a BLANK is a real
    // value here, not a missing one"), so the row can be genuinely, deliberately blank without ever
    // being null/undefined, and `??` alone would never reach the centre's value for that row.
    const rowTc = String(t.tc_status ?? "").trim();
    const verdict = tcVerdict(rowTc || t.location.tc_status);
    const odd = unrecognisedTcStatus(t.tc_status);
    if (odd) unrecognised.set(odd, (unrecognised.get(odd) ?? 0) + 1);
    const one: ReportCell = {
      target: tgt,
      approved: verdict === "approved" ? tgt : 0,
      not_approved: verdict === "not_approved" ? tgt : 0,
      unknown: verdict === "unknown" ? tgt : 0,
      not_yet_approved: 0,   // REQ-365f: derived on the next line, never typed
      mobilised: c?.mobilised ?? 0,
      in_training: c?.in_training ?? 0,
      certified: p?.certified ?? 0,
    };
    one.not_yet_approved = notYetApproved(one);
    // SUM. Never assign. See the note above this function.
    addInto(row.cells[cellKey], one);
    addInto(row.total, one);
    addInto(grand, one);
    // QA-1074: the same figures, un-summed, so a tile can be opened. `...one` rather than a second
    // hand-written object literal — a copy that lists the seven measures again is a copy that
    // eventually lists six.
    //
    // -253: `detail` now carries TWO row shapes, told apart by `batch`. The centre row below keeps
    // target/approved/not_approved/unknown (a target belongs to the centre x role, never to one
    // batch under it) and zeroes the three batch-attributable measures; the per-batch rows pushed
    // after it do the opposite. Every measure's full value therefore lives on exactly one kind of
    // row, so `sum(detail[k]) === total[k]` (pinned in scripts/e2e.mjs) keeps holding without
    // double-counting anything — this is why one array with a `batch: null | {...}` discriminator
    // was chosen over two parallel arrays: the invariant falls out of the shape rather than needing
    // to be maintained by hand across two places.
    // QA-532: `detail` (the drill-down panel) stays location-keyed regardless of orientation - it
    // is never `lid`, which is the ROW group id (a programme id when flipped) - `t.location._id`
    // is the real centre this LocationTarget row is actually about, always.
    detail.push({
      location: { _id: String(t.location._id), name: t.location.name },
      role, program_code: String(t.program.code ?? ""),
      target: one.target, approved: one.approved, not_approved: one.not_approved, unknown: one.unknown,
      not_yet_approved: one.not_yet_approved,
      mobilised: 0, in_training: 0, certified: 0,
      row_status: String(t.tc_status ?? "").trim(),
      centre_status: String(t.location.tc_status ?? "").trim(),
      batch: null,
    });

    // One row per Batch actually running against this (location, role) — even ones with zero on
    // every measure, so an analyst can see the whole roster of batches under a centre and check
    // that they add up, not just the ones with something to show.
    const batchesHere = batchesByKey.get(key(t.location._id, t.program._id)) ?? [];
    for (const b of batchesHere) {
      const cb = candBatchBy.get(`${key(t.location._id, t.program._id)}|${String(b._id)}`);
      detail.push({
        location: { _id: String(t.location._id), name: t.location.name },
        role, program_code: String(t.program.code ?? ""),
        target: 0, approved: 0, not_approved: 0, unknown: 0, not_yet_approved: 0,
        mobilised: cb?.mobilised ?? 0,
        in_training: cb?.in_training ?? 0,
        certified: passBatchBy.get(String(b._id)) ?? 0,
        row_status: String(t.tc_status ?? "").trim(),
        centre_status: String(t.location.tc_status ?? "").trim(),
        batch: { _id: String(b._id), code: b.code, govt_batch_id: b.govt_batch_id ?? null, status: b.status },
      });
    }
  }

  const rows = [...byLoc.values()].sort((a, b) => a.location.name.localeCompare(b.location.name));
  for (const r of rows) {
    r.verdict = centreVerdict(r.total);
    for (const [role, cell] of Object.entries(r.cells)) {
      if (cell.mobilised > cell.target) r.breaks.push(`${role}: mobilised ${cell.mobilised} is more than the target ${cell.target}`);
      if (cell.in_training > cell.mobilised) r.breaks.push(`${role}: in training ${cell.in_training} is more than mobilised ${cell.mobilised}`);
      if (cell.certified > cell.in_training) r.breaks.push(`${role}: passed ${cell.certified} is more than in training ${cell.in_training}`);
    }
  }
  // QA-1074: the part of Pending Target that is waiting on a FIELD, not on the client. A row with
  // no TC Status of its own, at a centre whose record already carries a verdict, is one the sheet
  // has answered and the report cannot see. Counted here rather than on the screen so the drill
  // panel and the banner cannot arrive at two different numbers for it.
  //
  // Gated on `d.unknown > 0` and not merely on a blank status, so this count is a subset of the
  // rows the Pending Target tile opens. The screen says "N OF THESE rows" and then offers a link
  // to them; a row counted here that the panel would not show makes that sentence a small lie.
  let vnrRows = 0, vnrTarget = 0;
  for (const d of detail) {
    if (d.unknown > 0 && !d.row_status && tcVerdict(d.centre_status) !== "unknown") { vnrRows++; vnrTarget += d.target; }
  }
  sync_gap.verdict_not_on_row = { rows: vnrRows, target: vnrTarget };
  // QA-1263: the same `grand` the tiles are made of — not a second count of the same thing, which is
  // how a report ends up disagreeing with itself.
  if (sync_gap.target_recon) sync_gap.target_recon.erp_total = grand.target;
  return {
    rows, roles: [...roles].sort(), total: grand, detail, measured_at, sync_gap, labels: REPORT_LABELS,
    // Empty on todays data, and that is the point: the day the sheet grows a word like
    // "Transferable", it appears HERE instead of being absorbed into a bucket labelled blank.
    unrecognised_status: [...unrecognised.entries()].map(([value, rows]) => ({ value, rows })).sort((a, b) => b.rows - a.rows),
    // QA-568: the caveat carries the actual proportion rather than the word "close" (REQ-366b).
    // Computed here so it can never drift from the figures printed beside it.
    sources: {
      ...SOURCES,
      caveat: grand.mobilised
        ? `Mobilised counts everyone put on a batch (${grand.mobilised.toLocaleString("en-IN")}); In training counts the ones still studying (${grand.in_training.toLocaleString("en-IN")}) - ${Math.round((grand.in_training / grand.mobilised) * 100)}%. The rest have finished, failed or dropped out.`
        : SOURCES.caveat,
    },
  };
}

// REQ-367: every column says where it came from, on the screen. Two are the client's numbers and
// three are ours, and an argument about the report always starts with which is which.
// QA-1074 (Umesh, 24/08): "Total Target · Approved Target · Pending Target — yeh 3 yahan rakhiye."
// The names he wants live HERE, not in the page, because three surfaces have to agree on them: the
// tiles, the table's Grand Total headers, and the Excel workbook's info tab. The tsx file cannot
// import this module (mongoose), so the labels TRAVEL in the payload — the same way the verdict
// word does since QA-562, and for the same reason.
//
// The Excel DATA sheet keeps its old headers on purpose. Umesh, asked directly: "excel toh OneDrive
// wali client ki sheet ki exact duplicate hai, usme kuch edit nahi kar sakte — isliye uske info
// button mein daalna hoga ye naam." So the new vocabulary lands on the "where the numbers come
// from" tab and nowhere else in that file, and `centreVerdict()`'s words are untouched because they
// are written straight into that sheet's Status column.
// Every entry carries every field — including the empty ones. A map whose shape changes per key is
// a map the caller has to test before reading, and this one is read by a client component that
// cannot import the type.
//
// `label` is the tile and the drill panel. `short` is the table header, where there is room for one
// word. `was` is the header's hint, so someone who learned this report last week can still find the
// column. `tag` is REQ-367's demand that every figure names its source ON the screen (QA-566), and
// `of_approved` marks the three that are a percentage OF APPROVED, never of Total — criterion 9,
// 17:15: "total 10000 the, approved kewal 5000; 5000 mein SE 3000 mobilise".
export const REPORT_LABELS = {
  // ORDER MATTERS: this object's key order is the order the tiles, the definitions list and the
  // drill panel's columns render in. Umesh named three and asked for them together - "Total Target /
  // Approved Target / Pending Target - yeh 3 yahan rakhiye" - so Pending sits third and Not approved
  // follows it. A browser screenshot is what caught this: with Not approved between Approved and
  // Pending (which is the order the Excel columns are in), the three he named were split by a tile
  // he had asked to remove, on the one dataset where it is not zero.
  // `batch_scoped` (-253): exactly the three measures the drill drawer can break down per Batch —
  // target/approved/not_approved/unknown are one figure for the whole centre x role, never one
  // batch's alone, and are deliberately left without this flag. One place to name the three, so the
  // server and the client cannot end up with two different lists of "which measures are batch-wise".
  target: { label: "Total Target", short: "Target", was: "", tag: "Client sheet", of_approved: false },
  approved: { label: "Approved Target", short: "Approved", was: "", tag: "Client sheet", of_approved: false },
  unknown: { label: "Pending Target", short: "Pending", was: "Called \"No verdict yet\" until 25 Aug 2026. The client sheet has not filled in TC Status on these (centre x job role) rows - nobody has refused them, nobody has approved them either.", tag: "Client sheet · TC Status blank", of_approved: false },
  not_approved: { label: "Not approved", short: "Not approved", was: "", tag: "Client sheet", of_approved: false },
  // REQ-365f, and it sits HERE - immediately after the two figures it adds - because it is read as
  // their sum, not as a fifth independent count. The three above remain untouched evidence.
  //
  // THE LABEL IS DELIBERATELY NOT "Not approved". That is Umesh's explicit condition in REQ-365f,
  // because reusing that name would repeat the exact false claim REQ-365d exists to prevent - that
  // a blank sheet cell is a refusal. The contract writes the name as "abhi tak approved nahi
  // (not approved yet)"; the English half is what renders, to match every other label in this
  // table, and his words are kept verbatim in the hint so the reason travels with the figure.
  not_yet_approved: { label: "Not approved yet", short: "Not approved yet", was: "Not approved + Pending, added together. The CEO reads a blank TC Status as a refusal; the report keeps them apart because a blank is not a refusal. Umesh, 23 Aug: \"alag rakho, par jod kar bhi dikhao\" - keep them separate and show them added too. This line is that sum; it is NOT a count of refusals.", tag: "Client sheet | Not approved + Pending", of_approved: false },
  mobilised: { label: "Mobilised", short: "Mobilised", was: "", tag: "Our records", of_approved: true, batch_scoped: true },
  in_training: { label: "In training", short: "In training", was: "", tag: "Our records", of_approved: true, batch_scoped: true },
  certified: { label: "Passed", short: "Passed", was: "", tag: "Our records", of_approved: true, batch_scoped: true },
} as const;

export const SOURCES = {
  target: "Client sheet - the approved target on this centre x job role row",
  approved: "Client sheet - the same target, counted only where its TC Status reads Approved",
  // QA-527. These two exist because a single Approved figure cannot distinguish a refusal from a
  // blank, and on this data the blank is a THIRD of the target. Saying so on the screen matters
  // more than usual here: the two look identical in every export anyone has made so far.
  not_approved: "Client sheet - target on rows whose TC Status says Unapproved / Not approved / Rejected",
  not_yet_approved: "Client sheet - Not approved plus Pending, added. Everything the client has not approved, whether refused outright or not yet answered (REQ-365f)",
  unknown: "Client sheet - target on rows whose TC Status is BLANK, plus any value this report does not recognise (those are listed separately on the screen, never hidden here). Nobody has refused these; nobody has approved them either. On 2026-08-21 it was 24 of 55 rows and 4,775 of the target, all of them genuinely blank. NOTE: the TC Status counted here is the one on the (centre x job role) row, not the one on the centre - a centre can read Approved while its own job-role rows are still blank, and then this figure is waiting on a field rather than on the client. Open the tile to see which rows those are.",
  mobilised: "Our records - candidates ENROLLED onto a batch at this centre x job role. A candidate typed into the pool but not yet put on a batch is not counted.",
  in_training: "Our records - candidates whose enrolment is complete",
  certified: "Our records - candidates with a Pass assessment result (a certificate being issued is a further step)",
  // criterion 9 / REQ-366b. This has to be ON the screen, not in a footnote: today the two
  // columns are nearly the same number, and anyone reading a funnel would assume that is a finding.
  // QA-568 (-180): this line used to say Mobilised and In training were "close", and REQ-366b
  // forbids exactly that word - it asks for the FIGURE. "Close" is the reader's judgement to make
  // and the report's job to enable; a number does that and an adjective does not. reportRollup
  // computes the real percentage and overrides this at return time.
  caveat: "Mobilised counts everyone put on a batch; In training counts the ones still studying.",
} as const;

export async function mappingReadinessBulk(targetFilter: Record<string, unknown>, limit = 2000) {
  const targets = await LocationTarget.find(targetFilter)
    .populate("location", "name code tc_id tc_status approval_status operational_status")
    .populate("program", "name code scheme default_batch_size requires_lab")
    .limit(limit).lean<any[]>();
  if (!targets.length) return [];

  const key = (l: unknown, p: unknown) => `${String(l)}|${String(p)}`;
  const locIds = [...new Set(targets.map((t) => t.location?._id).filter(Boolean))];
  const progIds = [...new Set(targets.map((t) => t.program?._id).filter(Boolean))];

  // QA-1262: this used to be its own `Trainer.aggregate` on `nominated_for_location` alone — the
  // second of three copies of the same derivation. It now goes through `trainerTiesFor`, which also
  // counts the BATCH tie, so this readiness view and the Locations grid can no longer disagree
  // about how many of our trainers a centre × job role has.
  const [trainerTies, candRows, roomRows] = await Promise.all([
    trainerTiesFor(locIds, progIds),
    Candidate.aggregate([
      { $match: { location: { $in: locIds }, program: { $in: progIds }, lifecycle_status: "Unassigned" } },
      { $group: {
        _id: { l: "$location", p: "$program" },
        pool: { $sum: 1 },
        registered: { $sum: { $cond: [{ $eq: ["$sidh_status", "Registered"] }, 1, 0] } },
      } },
    ]),
    Room.aggregate([
      { $match: { location: { $in: locIds }, active: { $ne: false } } },
      { $group: {
        _id: "$location",
        rooms: { $sum: 1 },
        labs: { $sum: { $cond: [{ $eq: ["$type", "Lab"] }, 1, 0] } },
      } },
    ]),
  ]);

  // QA-1262: `trainerTiesFor` already returns a Map on the SAME `loc|prog` key this file's `key()`
  // builds, so there is nothing left to re-shape here — the local re-map was the thing that made
  // this look like an independent derivation.
  const byTrainer = trainerTies;
  const byCand = new Map(candRows.map((r) => [key(r._id.l, r._id.p), r]));
  const byRoom = new Map(roomRows.map((r) => [String(r._id), r]));

  return targets.filter((t) => t.location && t.program).map((t) => {
    const k = key(t.location._id, t.program._id);
    const tc = byTrainer.get(k) ?? { nominated: 0, certified: 0, in_pipeline: 0, in_pipeline_nominated: 0, trainers: [] };
    const cc = byCand.get(k) ?? { pool: 0, registered: 0 };
    const needed = t.program.default_batch_size ?? 30;
    // QA-1306: `in_pipeline_nominated` travels WITH `in_pipeline`, because the two answer different
    // questions and from-shortfall needs the narrower one. See trainerTiesFor.
    const counts = { nominated: tc.nominated, certified: tc.certified, in_pipeline: tc.in_pipeline,
      in_pipeline_nominated: tc.in_pipeline_nominated ?? 0 };
    const rc = byRoom.get(String(t.location._id)) ?? { rooms: 0, labs: 0 };
    // 2026-08-13 (Manish: "31 approved"): the government approves each centre×job-role ROW with
    // its own TC ID — a per-target TC wins over the centre-level one when the target carries it.
    // QA-1731: `tc_status` uses `||`, not `??` - the same reason QA-1075 gave reportRollup this
    // fallback (rules.ts:4438-4439): "Update target" stores a cleared cell as a real "", not
    // null/undefined, and `??` alone never reaches the centre's value for a row blanked that way.
    // QA-1732: `tc_id` uses `||` too, same reason as `tc_status` above - a row's tc_id can be
    // deliberately cleared to a real "" via "Update target" (it is also a TARGET_ROW_FIELD), and
    // `??` alone left that blank row reporting a FALSE "no TC ID on record" blocker instead of
    // falling back to a centre that genuinely still has one.
    const tcView = {
      ...t.location,
      tc_id: String(t.tc_id ?? "").trim() || t.location.tc_id,
      tc_status: String(t.tc_status ?? "").trim() || t.location.tc_status,
    };
    // QA-1832: computed ONCE, in its detailed form, and the string list is derived from it. The
    // alternative — calling `readinessBlockers` for the screen and `readinessBlockersDetailed` for
    // the KPI report — is two calls that could return different things the day someone edits one,
    // which is the whole failure mode this file's own comment warns about six lines above.
    const blockersDetailed = readinessBlockersDetailed(tcView, counts, cc.registered, needed,
      { rooms: rc.rooms, labs: rc.labs, requires_lab: !!t.program.requires_lab });
    const blockers = blockersDetailed.map((b) => b.text);
    return {
      location: {
        _id: t.location._id, name: t.location.name, code: t.location.code,
        tc_id: tcView.tc_id ?? null, tc_status: tcView.tc_status ?? null,
        // F-A9: from-shortfall filters on these — the blockers strings alone are not a contract.
        approval_status: t.location.approval_status ?? null, operational_status: t.location.operational_status ?? null,
      },
      program: { _id: t.program._id, name: t.program.name, code: t.program.code, scheme: t.program.scheme ?? null },
      approved_target: t.approved_target ?? null,
      // QA-1262b: the PEOPLE, not only the counts. The Location screen's trainer slots named its
      // occupants from a separate `?nominated_for_location=` call, so the slot count (which came
      // through trainerTiesFor and already saw the batch tie) could read 1 while the name under it
      // was blank — the count and the list disagreeing on one card. Same source for both now.
      trainers: { required: t.trainers_required ?? null, ...counts, people: tc.trainers ?? [] },
      candidates: { pool: cc.pool, registered: cc.registered, needed },
      ready: blockers.length === 0,
      blockers,
      // QA-1832: the same blockers, carrying the CEO's category and its owner. Additive - every
      // existing consumer keeps reading `blockers` and sees byte-identical strings.
      blockers_detailed: blockersDetailed,
      next_action: blockers[0] ?? "Ready to form a batch",
    };
  });
}

export async function mappingReadiness(locationId: string, programId: string) {
  const [loc, prog, target] = await Promise.all([
    Location.findById(locationId).select("name code tc_id tc_status approval_status operational_status").lean<any>(),
    Program.findById(programId).select("name code scheme default_batch_size requires_lab").lean<any>(),
    LocationTarget.findOne({ location: locationId, program: programId }).lean<any>(),
  ]);
  if (!loc || !prog) throw new HttpError(404, "Location or programme not found");

  const counts = await trainerCountsFor(locationId, programId);
  const registered = await Candidate.countDocuments({
    location: locationId, program: programId, sidh_status: "Registered", lifecycle_status: "Unassigned",
  });
  const pool = await Candidate.countDocuments({ location: locationId, program: programId, lifecycle_status: "Unassigned" });

  const rooms = await Room.find({ location: locationId, active: { $ne: false } }).select("type").lean<any[]>();
  const needed = prog.default_batch_size ?? 30;
  // Per-target TC (own id + approval per job role) wins over the centre-level fallback.
  // QA-1731/QA-1732: both `tc_status` and `tc_id` use `||`, not `??` - see the sibling tcView in
  // mappingReadinessBulk above for why (`??` never reaches the centre's value for a row genuinely
  // blanked to "").
  const tcView = {
    ...loc,
    tc_id: String(target?.tc_id ?? "").trim() || loc.tc_id,
    tc_status: String(target?.tc_status ?? "").trim() || loc.tc_status,
  };
  const blockers = readinessBlockers(tcView, counts, registered, needed, {
    rooms: rooms.length,
    labs: rooms.filter((r) => r.type === "Lab").length,
    requires_lab: !!prog.requires_lab,
  });

  return {
    location: { _id: loc._id, name: loc.name, code: loc.code, tc_id: tcView.tc_id ?? null, tc_status: tcView.tc_status ?? null },
    program: { _id: prog._id, name: prog.name, code: prog.code, scheme: prog.scheme ?? null },
    approved_target: target?.approved_target ?? null,
    trainers: { required: target?.trainers_required ?? null, ...counts },
    candidates: { pool, registered, needed },
    ready: blockers.length === 0,
    blockers,
    next_action: blockers[0] ?? "Ready to form a batch",
  };
}

// ---------- KPI reporting (QA-1832) — the CEO's own first question ----------
//
// Karunn, 2026-09-05: *"मेरे को सबसे बड़ी चिंता ये है कि मेरे कितने बच्चे ट्रेन हो गए, कितने ट्रेनिंग में हैं,
// कितने बैचेस और चालू होने वाले हैं"* — and, on everything Manish had built: *"इन्होंने जितनी भी
// रिपोर्टिंग दी है सब कॉस्ट की दी है… कॉस्ट से बिजनेस नहीं चलता।"*
//
// So this report answers HIS three counts plus his four blocker categories with an owner. It is
// deliberately built out of the functions that already produce the substance — `mappingReadinessBulk`
// for what is blocking each centre×job-role, and the same lifecycle values every other screen uses —
// rather than a third derivation of "who is trained". A KPI report that disagrees with the batch
// screen is worse than no KPI report, because two numbers make a reader stop trusting both.
//
// The three counts, and where each comes from (the codebase's own settled answers, not new ones):
//   TRAINED      CandidateResult.result === "Pass"        — the same test `reportRollup` uses
//   IN TRAINING  Candidate.lifecycle_status === "Enrolled" — set by the enrolment rule (Rule 21)
//   UPCOMING     Batch.status ∈ {Planning, Ready}          — a batch that exists but has not started
export type KpiBlockerRow = {
  category: BlockerCategory; owner: string; text: string;
  location: string; location_code?: string; program: string;
};

// QA-1927 (Umesh): *"all KPI cards must be clickable to show the relevant information in tabula
// manner"*. Every card therefore ships the ROWS its number was summed from, built in the SAME pass
// that produced the figure — the `reportRollup` discipline, where `sum(detail) === total` holds by
// construction and the drawer cannot disagree with the tile that opened it.
//
// The cap exists because `in_training` is already 155 on production and only grows. A capped list
// is honest ONLY if it says so, so the payload carries `shown`, `total` and `truncated`, and the
// screen prints the sentence. A silently truncated table is a wrong answer with evidence under it.
export const KPI_DRILL_CAP = 500;

export async function kpiRollup(scope: Record<string, unknown> = {}) {
  const measured_at = new Date();
  const locFilter = (scope.location ? { location: scope.location } : {}) as Record<string, unknown>;

  const [passRows, enrolledRows, batches, readiness] = await Promise.all([
    // TRAINED. Counted from results, and DROPPED members are excluded the same way
    // `closureAggregates` excludes them — a dropout who happened to have a Pass row is not a
    // trained student, and counting them here while the closure screen does not would be the
    // "two numbers" problem this report exists to avoid.
    CandidateResult.find({ result: "Pass" }).select("batch batch_member candidate").lean<any[]>(),
    // QA-1927: the ROWS, not a count. `in_training` is now `rows.length`, so the number on the card
    // and the table it opens are the same arithmetic performed once — they cannot disagree, because
    // there is nothing to disagree with. `countDocuments` is kept only as the fallback when the cap
    // below actually bites, and the payload says so rather than showing a short list confidently.
    Candidate.find({ ...locFilter, lifecycle_status: "Enrolled" })
      .select("name location lifecycle_status").populate("location", "name code")
      .limit(KPI_DRILL_CAP + 1).lean<any[]>(),
    Batch.find({ ...locFilter }).select("code status planned_start location program target_size")
      .populate("location", "name code").populate("program", "name code").lean<any[]>(),
    mappingReadinessBulk(locFilter, 2000),
  ]);

  // QA-1899. This line used to read `BatchMember.find({ status: "Dropped" })` and it was MINE,
  // written one commit earlier with a comment claiming it excluded dropouts "the same way
  // `closureAggregates` excludes them". BatchMember has no `status` field at all (`models/index.ts`
  // - the drop is recorded as `left_on`), so the query matched nothing, the set was always empty,
  // and every dropped-but-passed member was being counted as trained. Nothing failed: an empty
  // exclusion set looks exactly like "there were no dropouts". The one definition of dropped in
  // this codebase is `left_on: { $ne: null }`, which is what `summarizeBatchResults` reads.
  const dropped = new Set((await BatchMember.find({ left_on: { $ne: null } }).select("_id").lean<any[]>()).map((m) => String(m._id)));
  // QA-1900 (checker on cycle 1). `trained` was the ONLY figure on this payload that took no
  // scope: `in_training`, `upcoming_batches` and every blocker were filtered, and the CEO's
  // headline number was the org-wide total — so a centre principal read the whole estate's
  // trained count beside their own centre's everything else, and `?location=` moved three of the
  // four numbers. The batches are already loaded and already scoped; a Pass belongs to a batch, so
  // the same set is the filter. No new query, and no second idea of what "in scope" means.
  // QA-1920 (checker on cycle 2). This exclusion is UNCONDITIONAL, and the closure screen's is not:
  // `summarizeBatchResults` drops the exclusion when the Admin toggle `dropped_pass_is_billable` is
  // on, so with that setting the two numbers part company by exactly the dropped-but-passed. That is
  // deliberate and it is the right way round — the toggle answers "may we INVOICE for someone who
  // passed and then left", which is a billing question. Whether they were TRAINED is not a billing
  // question, and letting an invoicing switch move the CEO's headcount would be the "two numbers for
  // one word" fault this report was built to avoid. The tile says so on screen: "a headcount, not
  // the billable figure".
  const inScope = new Set(batches.map((b) => String(b._id)));
  // QA-1927: the SAME filter now produces the rows and the number — `trained` is `trainedRows.length`,
  // so the card and the table it opens are one arithmetic, not two.
  const trainedRows = passRows.filter((r) => inScope.has(String(r.batch)) && !dropped.has(String(r.batch_member)));
  const trained = trainedRows.length;

  const batchById = new Map(batches.map((b) => [String(b._id), b]));
  // Names for the drill table only. `select("name")` and nothing else: this report is on the
  // money-leak probe's door list and must stay free of money, and a student's phone number is not
  // "the relevant information" for a trained count either.
  const trainedCands = await Candidate.find({ _id: { $in: trainedRows.slice(0, KPI_DRILL_CAP).map((r) => r.candidate) } })
    .select("name").lean<any[]>();
  const candName = new Map(trainedCands.map((c) => [String(c._id), c.name]));
  const trainedDetail = trainedRows.slice(0, KPI_DRILL_CAP).map((r) => {
    const b = batchById.get(String(r.batch));
    return {
      candidate: candName.get(String(r.candidate)) ?? "—",
      batch: b?.code ?? "—",
      location: b?.location?.name ?? "—",
      program: b?.program?.name ?? "—",
    };
  });

  // `in_training` is the length of the rows we actually hold, unless the cap bit — in which case
  // the true number is counted and the shortfall is declared rather than hidden.
  const enrolledTruncated = enrolledRows.length > KPI_DRILL_CAP;
  const enrolledCount = enrolledTruncated
    ? await Candidate.countDocuments({ ...locFilter, lifecycle_status: "Enrolled" })
    : enrolledRows.length;
  const inTrainingDetail = enrolledRows.slice(0, KPI_DRILL_CAP).map((c) => ({
    candidate: c.name ?? "—",
    location: c.location?.name ?? "—",
    stage: c.lifecycle_status ?? "—",
  }));

  const upcomingBatches = batches.filter((b) => ["Planning", "Ready"].includes(String(b.status)));
  const activeBatches = batches.filter((b) => String(b.status) === "Active");

  // The forward plan: what those upcoming batches are FOR, in students. `target_size` is the
  // batch's own planned intake; a batch with none falls back to nothing rather than to a guess,
  // and the count of such batches is reported so the number can be read honestly.
  const projected = upcomingBatches.reduce((n, b) => n + (Number(b.target_size) || 0), 0);
  const withoutTarget = upcomingBatches.filter((b) => !Number(b.target_size)).length;

  // Sorted ONCE and read twice - by `upcoming` (kept for the existing panel) and by the drill
  // table. Two `.map()` calls over the same source is how a list and its own count start to differ.
  const upcomingSorted = upcomingBatches.map((b) => ({
    batch: b.code ?? "—",
    status: b.status, planned_start: b.planned_start,
    location: b.location?.name ?? "—", program: b.program?.name ?? "—",
    target_size: b.target_size ?? null,
  })).sort((a, b) => String(a.planned_start ?? "").localeCompare(String(b.planned_start ?? "")));

  // The blockers, in the CEO's four categories, each carrying its owner. One row per
  // (centre × job role × blocker) so the table can be read either way round.
  const blockers: KpiBlockerRow[] = [];
  for (const r of readiness as any[]) {
    for (const b of (r.blockers_detailed ?? []) as Blocker[]) {
      blockers.push({
        category: b.category, owner: b.owner, text: b.text,
        location: r.location?.name ?? "—", location_code: r.location?.code,
        program: r.program?.name ?? "—",
      });
    }
  }
  // QA-1903: the fourth category, from the same batches already loaded. One aggregate for the
  // roster counts — ObjectIds lifted off documents in hand, never the scope filter (QA-302/347/
  // 350/395) — and then the SAME pure function the batch page reads.
  const bIds = batches.map((b) => b._id);
  const rosterRows = bIds.length ? await BatchMember.aggregate([
    { $match: { batch: { $in: bIds }, left_on: null } },
    { $group: { _id: "$batch", n: { $sum: 1 } } },
  ]) : [];
  const rosterOf = new Map<string, number>((rosterRows as any[]).map((r) => [String(r._id), r.n]));
  const today = istToday();
  for (const b of batches as any[]) {
    for (const mb of batchManagementBlockers(b, rosterOf.get(String(b._id)) ?? 0, today)) {
      blockers.push({
        category: mb.category, owner: mb.owner, text: mb.text,
        location: b.location?.name ?? "—", location_code: b.location?.code,
        program: b.program?.name ?? "—",
      });
    }
  }

  const byCategory = BLOCKER_CATEGORY.map((c) => ({
    category: c,
    owner: OWNER_OF[c],
    count: blockers.filter((b) => b.category === c).length,
    centres: new Set(blockers.filter((b) => b.category === c).map((b) => b.location)).size,
  }));

  return {
    measured_at,
    // The CEO's three, in his order.
    trained,
    in_training: enrolledCount,
    upcoming_batches: upcomingBatches.length,
    // The context those three need to mean anything.
    active_batches: activeBatches.length,
    projected_students: projected,
    upcoming_without_target: withoutTarget,
    // His four, with owners.
    blocker_summary: byCategory,
    blockers,
    upcoming: upcomingSorted,
    // QA-1927 — what each card opens. KEYED BY THE CARD, so the screen cannot open the wrong table:
    // the tile reads `detail[k].total` for its number and `detail[k].rows` for its table, and both
    // come from the same pass above. `columns` travels with the rows for the same reason
    // `REPORT_LABELS` does — the screen is a client component and must not invent its own headers.
    detail: {
      trained: {
        label: "Trained", total: trained, shown: trainedDetail.length,
        truncated: trained > trainedDetail.length,
        columns: [["candidate", "Student"], ["batch", "Batch"], ["location", "Centre"], ["program", "Job role"]],
        rows: trainedDetail,
      },
      in_training: {
        label: "In training", total: enrolledCount, shown: inTrainingDetail.length,
        truncated: enrolledTruncated,
        columns: [["candidate", "Student"], ["location", "Centre"], ["stage", "Stage"]],
        rows: inTrainingDetail,
      },
      upcoming_batches: {
        label: "Batches about to start", total: upcomingBatches.length, shown: upcomingSorted.length,
        truncated: false,
        columns: [["batch", "Batch"], ["location", "Centre"], ["program", "Job role"],
                  ["planned_start", "Planned start"], ["target_size", "Planned seats"], ["status", "Status"]],
        rows: upcomingSorted,
      },
      // One entry per blocker category, so each of the CEO's four cards opens its own table rather
      // than a filtered view of one big list somebody has to re-filter by hand.
      ...Object.fromEntries(BLOCKER_CATEGORY.map((c) => {
        const rows = blockers.filter((b) => b.category === c);
        return [`blocker:${c}`, {
          label: c, total: rows.length, shown: rows.length, truncated: false,
          columns: [["location", "Centre"], ["program", "Job role"], ["text", "What is blocking it"], ["owner", "Owner"]],
          rows,
        }];
      })),
    },
  };
}

// =================================================================================================
// QA-1830 — the cost side of the CEO's 2026-09-05 call, and Manish sir's workbook, as ONE function.
//
// *"पर स्टूडेंट वाइज क्या कॉस्ट आ रही है, बैच वाइज क्या कॉस्ट आ रही है, लोकेशन वाइज क्या कॉस्ट आ रही है,
// एक्टिविटी वाइज क्या कॉस्ट आ रही है।"*
//
// ONE function, because that is this file's settled rule for a report: `reportRollup` and
// `planTrackerRows` each feed a screen AND an export, and the rollup export's own comment says why
// — "an export that recomputes is an export that eventually disagrees, and then nobody can tell
// which of the two is the report."
//
// Manish sir's eight developer notes are the acceptance criteria, and each is implemented HERE
// rather than in the screen:
//   1. no head is hard-coded — every column comes from the live `CostCategory` master;
//   2. joins are on id, never on name, so renaming a head leaves history untouched;
//   3. deletion is blocked once entries exist (that one lives in the master-list route, not here);
//   4. ONE filter object, applied server-side, travelling back in the payload so the screen and the
//      export can both state what was counted;
//   5. untagged costs still reconcile — a null batch/location lands in `Unassigned`, never dropped,
//      so every grouping sums to the same grand total as the register;
//   6. every ratio guarded — `null` (rendered "—") when the denominator is zero, never a crash and
//      never a confident 0;
//   7. row-level scoping applied in the QUERY, not in the UI;
//   8. reconcile to the rupee before go-live.
// =================================================================================================

// The ONE place the finance measures are named, shipped in the payload exactly as `REPORT_LABELS`
// is — the screen is a client component and cannot import this file, and the xlsx must not invent
// its own words for the same columns.
export const COST_LABELS = {
  actual: "Actual spend",
  budget: "Budget",
  variance: "Variance",
  pct_used: "% of budget used",
  pct_of_total: "% of total spend",
  entries: "Entries",
  enrolled: "Enrolled",
  certified: "Certified (billable)",
  cost_per_enrolled: "Cost per enrolled",
  cost_per_certified: "Cost per certified",
  unassigned: "Unassigned",
} as const;

export type CostFilters = {
  from?: string; to?: string;
  location?: string; batch?: string; trainer?: string; program?: string; category?: string;
  // mtg-a3 R9: Payment Pending / Paid. R5: who approved it (a user id, "pre-approved" or "direct")
  // and the window the approval falls in. Approver filters are applied after the join below.
  payment_status?: string; approved_by?: string; approved_from?: string; approved_to?: string;
  // #10: who spent it - "u:<user id>", "n:<typed name>" or "none" (costSpenderKey). Applied after the join, like approver.
  spent_by?: string;
};

// mtg-a3 R5 (Umesh, 2026-10-06 meeting): "Approval" and "Approval date" (headers renamed from "Approved
// by / Approved on" in the 7 Dec 2026 meeting) on the Finance register, the
// Costs ledger and the Excel export - ONE function, so the three can never disagree. Derived from
// stored data only, and each answer says which field it came from:
//   - the entry has `approval_request`  -> that ApprovalRequest's `decided_by` / `decided_at`;
//   - else `pre_approved_applied`        -> "Pre-approved" (the head's rule decided, at post time:
//                                            the date is the entry's `createdAt`);
//   - else                               -> "No approval taken": nobody approved it
//                                            (an Admin posting, or no approval rule on at the time);
//                                            there is no approval date.
export type CostApprovalKind = "approver" | "pre-approved" | "direct";
export const COST_PAYMENT_FILTERS = ["Payment Pending", "Paid"] as const;
export const COST_FILTER_KEYS = [
  "from", "to", "location", "batch", "trainer", "program", "category",
  "payment_status", "approved_by", "approved_from", "approved_to", "spent_by",
] as const satisfies readonly (keyof CostFilters)[];

// mtg-b2 R6: the cost-head filter, read in ONE place for the Finance register, its export and the Costs
// ledger. Choosing a HEAD means the head and everything under it; choosing a subhead means that one
// only. `cats` is the cost-category master. The Costs ledger used to compare the id for equality, so
// choosing a head there showed only the entries filed directly on the head and hid every subhead's.
export function expandCostCategoryFilter(cats: any[], categoryId: string): unknown {
  const chosen = cats.find((c) => String(c._id) === categoryId);
  if (!chosen || chosen.parent) return categoryId;
  const subs = cats.filter((c) => String(c.parent ?? "") === categoryId);
  return { $in: [chosen._id, ...subs.map((c) => c._id)] };
}

// One reader for the finance filter keys, shared by the register, its export and the ledger so a key
// added here reaches all three. Bad values are refused (400) rather than silently ignored: a typo in
// `payment_status` that returned everything would look like a filtered report and be a wrong one.
export function parseCostFilters(sp: URLSearchParams, keys: readonly (keyof CostFilters)[]): CostFilters {
  const filters: CostFilters = {};
  for (const k of keys) {
    const v = sp.get(k);
    if (v) filters[k] = v;
  }
  // mtg-b2 R6: a cost head is picked from the list, so the filter takes a head id and nothing else. A
  // typed word used to reach the query and surface as a 500 cast error rather than a refusal.
  if (filters.category && !/^[0-9a-f]{24}$/i.test(filters.category)) {
    throw new HttpError(400, "Choose a cost head from the list.");
  }
  // 7 Dec 2026: screens say "Not paid" for the stored "Payment Pending" (paymentStatusLabel), so a link
  // typed with the word a person sees is read as the stored value rather than refused.
  if (filters.payment_status && filters.payment_status.trim().toLowerCase() === "not paid") filters.payment_status = "Payment Pending";
  if (filters.payment_status && !(COST_PAYMENT_FILTERS as readonly string[]).includes(filters.payment_status)) {
    throw new HttpError(400, "Payment status must be Not paid or Paid.");
  }
  if (filters.approved_by && !["pre-approved", "direct"].includes(filters.approved_by) && !Types.ObjectId.isValid(filters.approved_by)) {
    throw new HttpError(400, "Choose an approver from the list.");
  }
  if (filters.spent_by && !/^(none|u:[0-9a-f]{24}|n:.{1,80})$/i.test(filters.spent_by)) {
    throw new HttpError(400, "Choose who spent it from the list.");
  }
  for (const k of ["from", "to", "approved_from", "approved_to"] as const) {
    const day = filters[k];
    // A real calendar day: 2026-02-31 matches the shape but is not a date (it would roll to March).
    const parsedDay = day ? new Date(`${day}T00:00:00Z`) : null;
    if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(String(day)) || !Number.isFinite(parsedDay?.getTime()) || parsedDay?.toISOString().slice(0, 10) !== day)) {
      throw new HttpError(400, "Dates must look like 2026-10-31.");
    }
  }
  return filters;
}

export async function stampCostApprovals(entries: any[]): Promise<void> {
  const idOf = (v: any) => (v && typeof v === "object" && "_id" in v ? String(v._id) : v ? String(v) : "");
  const requestIds = [...new Set(entries.map((e) => idOf(e.approval_request)).filter(Boolean))];
  const requests = requestIds.length
    ? await ApprovalRequest.find({ _id: { $in: requestIds } }).select("decided_by decided_at").populate("decided_by", "name").lean<any[]>()
    : [];
  const requestById = new Map(requests.map((r) => [String(r._id), r]));
  for (const e of entries) {
    if (e.approval_request) {
      const r = requestById.get(idOf(e.approval_request));
      e.approved_by_kind = "approver" as CostApprovalKind;
      e.approved_by = r?.decided_by?.name ?? null;
      e.approved_by_id = r?.decided_by ? idOf(r.decided_by) : null;
      e.approved_on = r?.decided_at ?? null;
      e.approved_basis = "approval_request.decided_by";
    } else if (e.pre_approved_applied) {
      e.approved_by_kind = "pre-approved" as CostApprovalKind;
      e.approved_by = "Pre-approved";
      e.approved_by_id = null;
      e.approved_on = e.createdAt ?? null;
      e.approved_basis = "pre_approved_applied";
    } else {
      // 7 Dec 2026 meeting: "Direct (Admin)" under an "Approved by" header read as if someone had
      // approved it. The cell now says plainly that nobody did; who posted it is in "Requested by".
      e.approved_by_kind = "direct" as CostApprovalKind;
      e.approved_by = "No approval taken";
      e.approved_by_id = null;
      e.approved_on = null;
      e.approved_basis = "no approval_request, not pre_approved_applied";
    }
  }
}

// Applied after stampCostApprovals. `approved_by` is a user id, "pre-approved" or "direct".
export function filterCostsByApproval<T extends Record<string, any>>(entries: T[], f: Pick<CostFilters, "approved_by" | "approved_from" | "approved_to">): T[] {
  let out = entries;
  if (f.approved_by) {
    out = out.filter((e) => f.approved_by === "pre-approved" || f.approved_by === "direct"
      ? e.approved_by_kind === f.approved_by
      : e.approved_by_kind === "approver" && e.approved_by_id === String(f.approved_by));
  }
  if (f.approved_from) {
    const from = istStart(f.approved_from).getTime();
    out = out.filter((e) => e.approved_on && new Date(e.approved_on).getTime() >= from);
  }
  if (f.approved_to) {
    const to = istEnd(f.approved_to).getTime();
    out = out.filter((e) => e.approved_on && new Date(e.approved_on).getTime() <= to);
  }
  return out;
}

// ---------- mtg-b3 R10 (QA-2898 / QA-2899, Umesh 2026-10-07): the creator's own edit / delete ----------
// "jo create krr rhaa vo chaahe tho khud ki entry edit ya delete krr paayee" - Until Paid; re-approve on
// change. These are the three things the two doors (PATCH and DELETE /api/costs/[id]) and the approval
// replay all need to agree on, so they live here once.
//
// The fields a creator may change. Payment fields (payment_status, paid_on, payment_ref) are NOT here:
// recording a payment stays finance's. Neither is the pre-approved snapshot or the approval link.
export const COST_OWN_FIELDS = ["entry_date", "location", "batch", "trainer", "category", "amount", "note", "vendor_payee", "voucher_no", "payment_mode"] as const;
// The fields whose change is a NEW money decision: how much, under which head, for which batch or
// centre. A change to any of them is re-approved exactly as a new post would be (Umesh named amount and
// head; batch and centre are the same kind of fact - the approver approved THIS money for THAT place).
// Description, payee, voucher, payment mode, date and trainer are bookkeeping and stay approved.
export const COST_MATERIAL_FIELDS = ["amount", "category", "batch", "location"] as const;

export function isCostCreator(user: { id: unknown }, doc: { entered_by?: unknown }): boolean {
  const by: any = doc?.entered_by;
  const id = by && typeof by === "object" && "_id" in by ? by._id : by;
  return !!id && String(id) === String(user.id);
}

// A creator's edit that is already waiting for a decision. One at a time: a second edit (or a delete)
// while the first is undecided would either be overwritten by it or leave an approver deciding a
// change to a row that no longer looks like the one they were shown.
export async function pendingCostEditRequest(costId: unknown) {
  return ApprovalRequest.findOne({
    action: "cost.post", entity_id: costId, status: { $in: ["Pending", "Applying"] }, "payload.kind": "cost-edit",
  }).select("_id summary").lean<any>();
}

// Does this (head, amount, batch) pass WITHOUT a person? The same pre-approval rule a new post uses
// (QA-1977: nothing auto-posts under a Pending or Rejected head, and the cap is checked) - an edit must
// never be an easier door than a post. A Formula head ("Per billable passed") takes an atomic
// reservation that only the POST path creates, so an edit onto one is NOT auto-approved: it is sent to
// a person rather than spending a cap it cannot reserve.
export async function evaluateCostEditPreApproval(categoryId: unknown, amount: number, batchId: unknown): Promise<PreApproval> {
  const cat: any = categoryId
    ? await CostCategory.collection.findOne({ _id: new Types.ObjectId(String(categoryId)) }, { projection: { pre_approved_unit: 1, pre_approved: 1 } })
    : null;
  if (cat?.pre_approved && cat.pre_approved_unit === "Per billable passed") {
    return { applied: false, basis: null, reason: "this head is pre-approved per billable passed, which an edit cannot reserve - a person decides it" };
  }
  return evaluatePreApproval(categoryId, amount, { batch: batchId });
}

// The distinct approvers present in `entries`, for the filter's drop-down.
export function costApproverOptions(entries: any[]): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const e of entries) {
    if (e.approved_by_kind === "approver" && e.approved_by_id) seen.set(e.approved_by_id, e.approved_by ?? "Unknown");
  }
  return [
    ...[...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    { value: "pre-approved", label: "Pre-approved" },
    { value: "direct", label: "No approval taken" },
  ];
}

const COST_UNASSIGNED = "Unassigned";

// QA-3034: the "Project Report" - one row per batch, the 18 columns of the workbook Umesh works from.
// ONE list, shipped in the costRollup payload as `project_report_columns`, because the screen (a client
// component that cannot import this file) and the Excel export both render FROM it: two hand-written
// copies of "what the columns are called and in what order" is how the sheet and the screen come to
// disagree. `key` is the field on the `unit_economics` row; `kind` tells a renderer how to print it.
export const PROJECT_REPORT_COLUMNS = [
  { key: "batch", label: "Batch", kind: "text" },
  { key: "location", label: "Location", kind: "text" },
  { key: "job_role", label: "Job Role", kind: "text" },
  { key: "planned_start", label: "Start", kind: "date" },
  { key: "planned_end", label: "End", kind: "date" },
  { key: "status", label: "Status", kind: "text" },
  { key: "duration_days", label: "Duration", kind: "int" },
  { key: "target_size", label: "Target Seats", kind: "int" },
  { key: "enrolled", label: "Enrolled", kind: "int" },
  { key: "certified", label: "Certified", kind: "int" },
  { key: "fill_rate", label: "Fill Rate", kind: "pct" },
  { key: "cert_rate", label: "Certification Rate", kind: "pct" },
  { key: "budget", label: "Budget", kind: "money" },
  { key: "amount", label: "Actual", kind: "money" },
  { key: "variance", label: "Variance", kind: "money" },
  { key: "pct_utilised", label: "% Utilised", kind: "pct" },
  { key: "cost_per_enrolled", label: "Cost/Enrolled", kind: "money" },
  { key: "cost_per_certified", label: "Cost/Certified", kind: "money" },
] as const;

// A percentage to one decimal, or null when the denominator is zero/absent. Same rule and same
// rounding as `pct_used` on the head rows; never NaN, never Infinity, and never a confident 0 for "unknown".
const ratePct = (num: number | null, den: number | null): number | null =>
  num === null || den === null || !(den > 0) ? null : Math.round((num / den) * 1000) / 10;

// Guard every ratio (developer note #6). A batch with zero enrolled shows "—", not an error and not
// a zero — a confident 0 is the same failure the money masker already refuses for the same reason.
const perHead = (amount: number, n: number): number | null => (n > 0 ? Math.round((amount / n) * 100) / 100 : null);

// An IST day boundary, stated explicitly rather than built from a node Date's local getters. Same
// reasoning as `planTrackerRows`' `timezone: "+05:30"`: node's getters read the PROCESS zone, so the
// identical filter would select different rows under TZ=UTC and TZ=IST (QA-1065).
export const istStart = (d: string) => new Date(`${d}T00:00:00.000+05:30`);
export const istEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

export async function costRollup(scope: Record<string, unknown> = {}, filters: CostFilters = {}) {
  const measured_at = new Date();

  // The master first — it decides the columns (note #1) and it is how a head is resolved from a
  // subhead, by id (note #2).
  const cats = await CostCategory.find({}).select("name code parent head_type budget active approval_status").lean<any[]>();
  const catById = new Map(cats.map((c) => [String(c._id), c]));
  const heads = cats.filter((c) => !c.parent);
  const subheadsOf = (headId: string) => cats.filter((c) => String(c.parent ?? "") === headId);

  const q: Record<string, any> = { ...scope };
  if (filters.from || filters.to) {
    q.entry_date = {};
    if (filters.from) q.entry_date.$gte = istStart(filters.from);
    if (filters.to) q.entry_date.$lte = istEnd(filters.to);
  }
  // A named location/batch/trainer NARROWS and can never widen: `scope` is spread first, and
  // `location` — the one key the authz filter also uses — is INTERSECTED rather than assigned.
  // Writing straight over it is exactly what QA-1898 was, one commit ago, in a route I wrote.
  if (filters.location) {
    const allowed: string[] | null = Array.isArray((scope as any).location?.$in)
      ? (scope as any).location.$in.map(String) : null;
    if (allowed && !allowed.includes(String(filters.location))) {
      throw new HttpError(403, "That centre is not in your scope.");
    }
    q.location = filters.location;
  }
  if (filters.trainer) q.trainer = filters.trainer;
  if (filters.batch) q.batch = filters.batch;
  if (filters.payment_status) q.payment_status = filters.payment_status; // mtg-a3 R9
  // A cost entry carries no job role. A job role IS a programme here (`ProgramSchema.scheme`'s own
  // comment: "a programme in this business is a JOB ROLE run under a SCHEME"), and it reaches a cost
  // only through the batch — so the filter resolves to batch ids first, inside the same scope.
  if (filters.program) {
    const inRole = await Batch.find({ ...scope, program: filters.program }).select("_id").lean<any[]>();
    const ids = inRole.map((b) => b._id);
    q.batch = filters.batch ? { $in: ids.filter((i) => String(i) === String(filters.batch)) } : { $in: ids };
  }
  // Choosing a HEAD means the head and everything under it; choosing a subhead means that one only.
  if (filters.category) q.category = expandCostCategoryFilter(cats, String(filters.category));

  // find() + populate, never an aggregation over the scope filter — authz builds its `$in` from
  // `.map(String)`, mongoose casts strings inside find() but NOT inside a pipeline, and four live
  // defects came from exactly that (QA-302, QA-347, QA-350, QA-395). The pipelines below only ever
  // receive ObjectIds taken off documents loaded here.
  let entries = await CostEntry.find(q)
    .populate("location", "name code")
    // QA-3034: the Project Report reads dates, status, seats and the budget off the same populated batch.
    // `+budget` is a select:false field - the rollup is finance-gated, and the budget leaves it only inside
    // a `unit_economics` row. Program carries duration_days for the batch with no end date.
    .populate({ path: "batch", select: "code program location planned_start planned_end status target_size +budget", populate: { path: "program", select: "name code scheme duration_days" } })
    .populate("trainer", "name")
    .populate("category", "name code parent head_type")
    .populate("entered_by", "name")
    .sort({ entry_date: -1 })
    .lean<any[]>();
  // mtg-a3 R5: stamp "approved by / on" on every row, offer the approvers that exist in THIS scope
  // (before the approver filter narrows them to one), then narrow. Every total below is computed
  // from the narrowed set, so a filtered register and its KPIs cannot disagree.
  await stampCostApprovals(entries);
  const approverOptions = costApproverOptions(entries);
  // #10: the spenders in this scope, offered BEFORE either the approver or the spender filter narrows them (as the
  // Costs ledger does), so a chosen spender stays in the list whatever approver is picked; then narrow.
  const spenderOptions = costSpenderOptions(entries);
  entries = filterCostsByApproval(entries, filters);
  entries = filterCostsBySpender(entries, filters.spent_by);

  const entryIds = entries.map((e) => e._id);
  const batchIds = [...new Map(entries.filter((e) => e.batch?._id).map((e) => [String(e.batch._id), e.batch._id])).values()];

  // The month bucket is computed with an explicit +05:30 INSIDE mongo and joined back per entry id,
  // so the monthly table is filled in the SAME single pass as every other grouping and cannot
  // disagree with them. A row whose date is not a Date costs that row its month, never the whole
  // report — the `$type` guard is `planTrackerRows`', for the reason written there.
  const monthRows = entryIds.length ? await CostEntry.aggregate([
    { $match: { _id: { $in: entryIds } } },
    { $project: { m: { $cond: [
      { $eq: [{ $type: "$entry_date" }, "date"] },
      { $dateToString: { format: "%Y-%m", date: "$entry_date", timezone: "+05:30" } },
      null,
    ] } } },
  ]) : [];
  const monthOf = new Map<string, string | null>((monthRows as any[]).map((r) => [String(r._id), r.m ?? null]));

  const [enrolledRows, passRows, droppedRows] = await Promise.all([
    batchIds.length ? BatchMember.aggregate([
      { $match: { batch: { $in: batchIds }, left_on: null } },
      { $group: { _id: "$batch", n: { $sum: 1 } } },
    ]) : Promise.resolve([] as any[]),
    batchIds.length ? CandidateResult.find({ batch: { $in: batchIds }, result: "Pass" }).select("batch batch_member").lean<any[]>() : Promise.resolve([] as any[]),
    batchIds.length ? BatchMember.find({ batch: { $in: batchIds }, left_on: { $ne: null } }).select("_id").lean<any[]>() : Promise.resolve([] as any[]),
  ]);
  const enrolledBy = new Map<string, number>((enrolledRows as any[]).map((r) => [String(r._id), r.n]));
  const droppedIds = new Set((droppedRows as any[]).map((m) => String(m._id)));
  // "Certified" is `billable_passed` — a Pass minus the dropped-but-passed — because that is the
  // number the invoice bills on (`summarizeResults`, DEC-4). A cost-per-certified measured against a
  // different denominator than the revenue uses is a ratio nobody can act on.
  const certifiedBy = new Map<string, number>();
  for (const r of passRows as any[]) {
    if (droppedIds.has(String(r.batch_member))) continue;
    const k = String(r.batch);
    certifiedBy.set(k, (certifiedBy.get(k) ?? 0) + 1);
  }

  // ---- ONE pass. Every grouping is filled from the same loop over the same rows, so each sums to
  // `total` BY CONSTRUCTION rather than by a second query that can drift — the same invariant
  // `reportRollup` holds between its drill-down and the tile that opens it.
  type Bucket = { key: string; label: string; amount: number; entries: number };
  const bump = (m: Map<string, any>, key: string, label: string, amt: number) => {
    const b = m.get(key) ?? { key, label, amount: 0, entries: 0 };
    b.amount += amt; b.entries += 1; m.set(key, b);
    return b;
  };
  const byHead = new Map<string, Bucket>();
  const bySub = new Map<string, Bucket & { head: string }>();
  const byLocation = new Map<string, Bucket>();
  const byRole = new Map<string, Bucket>();
  const byMonth = new Map<string, Bucket>();
  const byTrainer = new Map<string, Bucket>();
  const byBatch = new Map<string, Bucket & { centres?: Set<string>; programs?: Set<string> }>();
  const batchDocs = new Map<string, any>();
  const cross = new Map<string, number>();
  // R-339: the workbook's "Report - X wise" sheets are each X by cost head. Filled in the same loop as
  // the buckets above, keyed `dimension::row::head`, so each split sums to its bucket and to `total`.
  const split = new Map<string, number>();
  const register: any[] = [];
  let total = 0;

  for (const e of entries) {
    const amt = Number(e.amount) || 0;
    total += amt;

    const cat = e.category ? catById.get(String(e.category._id)) ?? e.category : null;
    const head = cat?.parent ? catById.get(String(cat.parent)) ?? null : cat;
    const headKey = head ? String(head._id) : "none";
    const headLabel = head?.name ?? "Uncategorised";
    const subLabel = cat && cat.parent ? cat.name : "—";
    bump(byHead, headKey, headLabel, amt);
    if (cat && cat.parent) bump(bySub, String(cat._id), cat.name, amt).head = headLabel;

    const prog = e.batch?.program;
    const m = monthOf.get(String(e._id)) ?? null;
    for (const [dim, map, key, label] of [
      ["location", byLocation, e.location?._id ? String(e.location._id) : "none", e.location?.name ?? COST_UNASSIGNED],
      ["job_role", byRole, prog?._id ? String(prog._id) : "none", prog?.name ?? COST_UNASSIGNED],
      ["month", byMonth, m ?? "undated", m ?? "Undated"],
      ["trainer", byTrainer, e.trainer?._id ? String(e.trainer._id) : "none", e.trainer?.name ?? COST_UNASSIGNED],
    ] as const) {
      bump(map, key, label, amt);
      split.set(`${dim}::${key}::${headKey}`, (split.get(`${dim}::${key}::${headKey}`) ?? 0) + amt);
    }

    const batchKey = e.batch?._id ? String(e.batch._id) : "none";
    const bb = bump(byBatch, batchKey, e.batch?.code ?? COST_UNASSIGNED, amt);
    if (e.batch?._id) batchDocs.set(batchKey, e.batch); // QA-3034: the Project Report's per-batch facts
    // QA-1928 (live checker, on production). This line used to ASSIGN, so the bucket kept whichever
    // centre the LAST entry happened to carry. For a real batch that is invisible - every entry has
    // the same centre - but the `Unassigned` bucket holds untagged spend from EVERY centre, so it
    // rendered "Govt. ITI, Aurai - Rs 19,500" when Aurai's own share was Rs 3,250, on the CEO's
    // screen and in the export. The totals were right the whole time; only the label lied, which is
    // why no arithmetic assertion could see it and why it took a real screen to find.
    (bb.centres ??= new Set()).add(e.location?.name ?? COST_UNASSIGNED);
    (bb.programs ??= new Set()).add(prog?.name ?? COST_UNASSIGNED);
    cross.set(`${batchKey}::${headKey}`, (cross.get(`${batchKey}::${headKey}`) ?? 0) + amt);

    register.push({
      id: String(e._id),
      entry_date: e.entry_date ?? null,
      // QA-1828b: the three the screen apologised for on every load, and the pre-approved decision
      // AS RECORDED - not re-derived from the head, because the head is a master row somebody edits
      // and this column has to say what was true when the money went out.
      vendor_payee: e.vendor_payee ?? null,
      voucher_no: e.voucher_no ?? null,
      payment_mode: e.payment_mode ?? null,
      // -353: the bill links (shown only where the row's money is shown - the register is finance-gated).
      bill_files: Array.isArray(e.bill_files) ? e.bill_files.map(String) : [],
      payment_status: e.payment_status ?? null,
      paid_on: e.paid_on ?? null,
      payment_ref: e.payment_ref ?? null,
      requested_amount: e.requested_amount ?? null,
      pre_approved: e.pre_approved_applied ? (e.pre_approved_basis || "yes") : null,
      approved_by: e.approved_by ?? null,
      approved_by_kind: e.approved_by_kind,
      approved_on: e.approved_on ?? null,
      updatedAt: e.updatedAt ?? null,
      approved_basis: e.approved_basis,
      head: headLabel, subhead: subLabel,
      // QA-2852: the heads' approval state, for the register's "(not approved)" mark. Display only; a head
      // with no flag is null and reads as approved. A subhead's own state rides on `subhead_approval_status`.
      head_approval_status: head?.approval_status ?? null,
      subhead_approval_status: cat && cat.parent ? cat.approval_status ?? null : null,
      head_type: head?.head_type ?? null,
      amount: amt,
      location: e.location?.name ?? COST_UNASSIGNED,
      batch: e.batch?.code ?? COST_UNASSIGNED,
      job_role: prog?.name ?? COST_UNASSIGNED,
      trainer: e.trainer?.name ?? "—",
      note: e.note ?? "",
      entered_by: e.entered_by?.name ?? "—",
      // #10: who spent it (the name as recorded), "—" for an entry from before #10; the key is for the group-by.
      spent_by: String(e.spent_by_name ?? "").trim() || "—",
      spent_by_key: costSpenderKey(e),
      // mtg-b3: the route turns this into `is_mine` for the caller and drops it - the register's
      // row actions (edit / delete your own entry) need to know whose row it is.
      entered_by_id: e.entered_by?._id ? String(e.entered_by._id) : null,
    });
  }

  const pct = (amt: number) => (total > 0 ? Math.round((amt / total) * 1000) / 10 : 0);

  // A trap worth refusing rather than documenting. `budget` lives on the cost head and is
  // whole-project: there is no per-centre and no per-period budget in the model. So the moment a
  // filter narrows the SPEND — a date window, one centre, one batch, one job role — the variance and
  // the "% of budget used" beside it compare a slice of actuals against the whole budget, and read
  // as underspend that is not there. That is a wrong number presented confidently, which is the one
  // failure this whole report is built to avoid, so those two columns go to `null` ("—") and say
  // why. Filtering by cost HEAD is the exception and stays comparable: the head's own budget and the
  // head's own spend are both complete.
  const narrows = !!(filters.from || filters.to || filters.location || filters.batch || filters.trainer || filters.program
    || filters.payment_status || filters.approved_by || filters.approved_from || filters.approved_to);
  const budgetNote = narrows
    ? "Budgets are set per cost head for the whole project, not per centre or per period. While a filter is applied, variance and % used would compare part of the spend against all of the budget, so they are not shown."
    : null;

  // Budget vs actual. A head's budget is its OWN figure when it carries one, otherwise the sum of
  // its subheads' — stated in `budget_basis` rather than silently chosen, because the taxonomy
  // permits a budget at either level and the reader must be able to tell which one they are seeing.
  // A head with a budget and NO spend still appears: that is exactly the row a budget report is for.
  const headRows: any[] = heads.map((h) => {
    const key = String(h._id);
    const spent = byHead.get(key)?.amount ?? 0;
    const subs = subheadsOf(key);
    const ownBudget = Number(h.budget) || 0;
    const subBudget = subs.reduce((s, c) => s + (Number(c.budget) || 0), 0);
    const budget = ownBudget > 0 ? ownBudget : subBudget;
    return {
      key, head: h.name, code: h.code ?? null, head_type: h.head_type ?? null, active: h.active !== false,
      amount: spent, entries: byHead.get(key)?.entries ?? 0, pct_of_total: pct(spent),
      budget: budget || null,
      budget_basis: ownBudget > 0 ? "head" : subBudget > 0 ? "subheads" : "none",
      variance: budget > 0 && !narrows ? budget - spent : null,
      pct_used: budget > 0 && !narrows ? Math.round((spent / budget) * 1000) / 10 : null,
      subheads: subs.map((c) => ({
        key: String(c._id), subhead: c.name, code: c.code ?? null,
        amount: bySub.get(String(c._id))?.amount ?? 0,
        entries: bySub.get(String(c._id))?.entries ?? 0,
        budget: Number(c.budget) || null,
      })).sort((a, b) => b.amount - a.amount),
    };
  });
  // Spend whose category was removed out from under it, or which sits directly on a head, still has
  // to appear or the grand total stops tying to the register (note #5).
  const uncategorised = byHead.get("none");
  if (uncategorised) {
    headRows.push({
      key: "none", head: "Uncategorised", code: null, head_type: null, active: true,
      amount: uncategorised.amount, entries: uncategorised.entries, pct_of_total: pct(uncategorised.amount),
      budget: null, budget_basis: "none", variance: null, pct_used: null, subheads: [],
    });
  }
  headRows.sort((a, b) => b.amount - a.amount);

  // A bucket that spans more than one centre SAYS so rather than picking one of them. "5 centres"
  // is a true answer a reader can act on; a single centre's name beside five centres' money is not.
  const oneOf = (set: Set<string> | undefined, noun: string) => {
    const v = [...(set ?? [])];
    return v.length === 1 ? v[0] : v.length === 0 ? COST_UNASSIGNED : `${v.length} ${noun}`;
  };
  // QA-3034: a Closing batch's status WORD depends on its closure (sign-off pending vs not), the same
  // input `batchStatusLabel` takes on the batch page, so it is read once here for those batches only.
  const closingIds = [...batchDocs.values()].filter((d) => d.status === "Closing").map((d) => d._id);
  const closureBy = new Map<string, any>(
    closingIds.length
      ? (await Closure.find({ batch: { $in: closingIds } }).select("batch assessment_status exam_held").lean<any[]>()).map((c) => [String(c.batch), c] as [string, any])
      : [],
  );
  const dayMs = 24 * 60 * 60 * 1000;
  const batchRows = [...byBatch.values()].map((b) => {
    const enrolled = b.key === "none" ? null : enrolledBy.get(b.key) ?? 0;
    const certified = b.key === "none" ? null : certifiedBy.get(b.key) ?? 0;
    const d = b.key === "none" ? null : batchDocs.get(b.key) ?? null;
    const start = d?.planned_start ? new Date(d.planned_start) : null;
    const end = d?.planned_end ? new Date(d.planned_end) : null;
    // Duration: the planned span when both ends exist (end minus start, whole days, not inclusive), else the
    // programme's own length, else null - never a guess.
    const spanDays = start && end ? Math.round((end.getTime() - start.getTime()) / dayMs) : null;
    const progDays = typeof d?.program?.duration_days === "number" ? d.program.duration_days : null;
    const target = d && typeof d.target_size === "number" ? d.target_size : null;
    const budget = d && typeof d.budget === "number" && Number.isFinite(d.budget) && d.budget >= 0 ? d.budget : null;
    return {
      key: b.key, batch: b.label,
      location: oneOf(b.centres, "centres"), job_role: oneOf(b.programs, "job roles"),
      planned_start: start, planned_end: end,
      status: d ? batchStatusLabel(d.status, closureBy.get(String(d._id)) ?? null) : null,
      duration_days: d ? (spanDays ?? progDays) : null,
      target_size: target,
      amount: b.amount, entries: b.entries,
      enrolled, certified,
      fill_rate: ratePct(enrolled, target),
      cert_rate: ratePct(certified, enrolled),
      budget,
      // Per-batch variance is NOT hidden by the filters the head variance hides on: a batch budget is
      // that batch's own whole figure, so it is comparable with whatever slice of its spend the filter
      // selects (the head budget is whole-project, which is why only that one goes null on a filter).
      variance: budget === null ? null : budget - b.amount,
      pct_utilised: ratePct(budget === null ? null : b.amount, budget),
      cost_per_enrolled: enrolled === null ? null : perHead(b.amount, enrolled),
      cost_per_certified: certified === null ? null : perHead(b.amount, certified),
    };
  }).sort((a, b) => b.amount - a.amount);

  const budgetTotal = headRows.reduce((s, h) => s + (h.budget ?? 0), 0);
  // R-339: the workbook Dashboard's "Trainees Enrolled" and "Cost/Enrolled". Enrolled is summed over the
  // batches that carry spend in this selection; cost per enrolled is ALL of that spend (Unassigned too, as
  // the workbook divides Total Spend) over it, and "—" when nobody is enrolled.
  const enrolledTotal = batchRows.reduce((s, b) => s + (b.enrolled ?? 0), 0);
  const splitRows = (dim: string, m: Map<string, Bucket>) => [...m.values()].map((b) => ({
    key: b.key, label: b.label, entries: b.entries, total: b.amount,
    cells: Object.fromEntries(headRows.map((h) => [h.key, split.get(`${dim}::${b.key}::${h.key}`) ?? 0])),
  }));
  const byAmount = <T extends { total: number }>(rows: T[]) => rows.sort((a, b) => b.total - a.total);

  return {
    measured_at,
    labels: COST_LABELS,
    // The filters travel back exactly as they were applied, so the screen, the export's header and
    // anyone auditing a figure are all reading the same statement of what was counted (note #4).
    filters_applied: filters,
    totals: {
      actual: total,
      entries: entries.length,
      budget: budgetTotal || null,
      variance: budgetTotal > 0 && !narrows ? budgetTotal - total : null,
      pct_used: budgetTotal > 0 && !narrows ? Math.round((total / budgetTotal) * 1000) / 10 : null,
      budget_comparable: !narrows,
      budget_note: budgetNote,
      heads: headRows.filter((h) => h.amount > 0).length,
      batches: batchRows.filter((b) => b.key !== "none").length,
      enrolled: enrolledTotal,
      cost_per_enrolled: perHead(total, enrolledTotal),
    },
    by_head: headRows,
    by_location: [...byLocation.values()].map((b) => ({ ...b, pct_of_total: pct(b.amount) })).sort((a, b) => b.amount - a.amount),
    by_job_role: [...byRole.values()].map((b) => ({ ...b, pct_of_total: pct(b.amount) })).sort((a, b) => b.amount - a.amount),
    by_month: [...byMonth.values()].sort((a, b) => a.key.localeCompare(b.key)),
    by_trainer: [...byTrainer.values()].map((b) => ({ ...b, pct_of_total: pct(b.amount) })).sort((a, b) => b.amount - a.amount),
    // R-339: centre / job role / month / trainer, each by cost head. Same live-master columns as `cross_tab`.
    head_split: {
      heads: headRows.map((h) => ({ key: h.key, head: h.head })),
      location: byAmount(splitRows("location", byLocation)),
      job_role: byAmount(splitRows("job_role", byRole)),
      month: splitRows("month", byMonth).sort((a, b) => a.key.localeCompare(b.key)),
      trainer: byAmount(splitRows("trainer", byTrainer)),
    },
    // The cross-tab's COLUMNS are the live master (note #1) — a new head becomes a new column with
    // no deployment, and a head with no spend in the window is still a column, so the table's shape
    // does not change under the reader as they move the date filter.
    cross_tab: {
      heads: headRows.map((h) => ({ key: h.key, head: h.head })),
      rows: batchRows.map((b) => ({
        key: b.key, batch: b.batch, location: b.location, job_role: b.job_role,
        cells: Object.fromEntries(headRows.map((h) => [h.key, cross.get(`${b.key}::${h.key}`) ?? 0])),
        total: b.amount,
      })),
    },
    unit_economics: batchRows,
    project_report_columns: PROJECT_REPORT_COLUMNS, // QA-3034: the 18 columns, in order, for the screen and the sheet
    register,
    approver_options: approverOptions,
    spender_options: spenderOptions, // #10: the Spent by filter's choices, same scope as approver_options
  };
}


// QA-1831 (Umesh, D5, 2026-09-07): the invoice amount is PROPOSED and never auto-saved.
// *"billable_passed x Scheme.amount_received"* — but written into the Invoice by a person, on
// purpose. Two reasons it is not an autofill: the rate on the scheme master can be stale or absent
// and the system cannot know which, and an invoice is an outward-facing claim to a client, so the
// last hand on it is a human's. What this removes is the RE-DERIVATION, not the decision — Manish
// sir stops multiplying two numbers by hand and starts checking one.
//
// It returns its own basis string. A proposal that cannot say where it came from is a number the
// reader has to trust, which is the thing this whole module exists to stop.
export async function proposeInvoiceAmount(batchId: string) {
  // Same join as `pnlRollup`, for the same reason: `Program.scheme` is an enum STRING, not a ref
  // (models/index.ts:122), so a nested populate on it is silently a no-op. This function had the
  // identical bug and would have proposed "no rate" on every batch for ever.
  const [batch, closure] = await Promise.all([
    Batch.findById(batchId).populate({ path: "program", select: "name scheme" }).lean<any>(),
    Closure.findOne({ batch: batchId }).select("billable_passed passed certification_status").lean<any>(),
  ]);
  const scheme: string | null = (batch as any)?.program?.scheme ? String((batch as any).program.scheme) : null;
  const schemeRow = scheme ? await Scheme.findOne({ name: scheme }).select("amount_received").lean<any>() : null;
  // `?? closure.passed` mirrors Rule 41: a legacy batch with no per-candidate rows keeps its stored
  // batch-level figure, and proposing nothing there would be wrong rather than merely cautious.
  const billable: number | null = closure?.billable_passed ?? closure?.passed ?? null;
  const rate: number | null = schemeRow?.amount_received ?? null;

  // Each refusal names WHICH half is missing and what to do about it. "Cannot propose an amount" on
  // its own sends somebody hunting through three screens.
  if (billable === null) {
    return { amount: null, billable, rate, scheme, basis: "No certified head-count yet — the closure figures have to be entered before an amount can be worked out." };
  }
  if (!scheme) {
    return { amount: null, billable, rate, scheme, basis: `This batch's job role is not linked to a scheme, so there is no rate to bill at. Link one in Admin → Master lists.` };
  }
  if (rate === null) {
    return { amount: null, billable, rate, scheme, basis: `The scheme "${scheme}" carries no amount received per certified candidate, so an amount cannot be worked out. Add the rate in Admin → Master lists → Schemes.` };
  }
  return {
    amount: billable * rate,
    billable, rate, scheme,
    basis: `${billable} certified × ${rate} per certified candidate (scheme "${scheme}")`,
  };
}

// ============================ QA-1831: revenue, receipts and P&L ============================
// CEO, 2026-09-05: *"time to time humne saari cost account for kar liya. Humne saara revenue
// account for kar liya, usko invoice kar diya, wo receive ho gaya."* ... *"koi bhi cheez system se
// chhutegi nahi."* The cost half shipped as `costRollup`. This is the other half, and it is the
// same function shape for the same reason (note above `costRollup`): ONE function feeds the screen
// and the export, because an export that recomputes is an export that eventually disagrees.
//
// FOUR judgements this function makes, each of which could have been made dishonestly and quietly:
//
// 1. THE WINDOW IS THE BATCH'S, NOT THE MONEY'S. A cost entry has `entry_date`, an invoice has
//    `raised_on` and `paid_on`, a batch has `planned_start`. Filtering each by its own date would
//    put March's costs beside a whole batch's revenue and call the difference margin. So a batch is
//    either in the window or out of it, entirely, and its costs and its revenue travel together.
//    `filters_applied` says so and the export's audit tab repeats it.
// 2. A MISSING RATE IS NOT A ZERO RATE. Where a scheme carries no `amount_received`, `accrued` is
//    `null` with a named reason, never 0 - the same rule `perHead` follows for ratios. A zero would
//    read as "this batch earns nothing", which is a claim; null reads as "nobody has told us",
//    which is the truth. The unknown ones are counted in totals so the gap cannot be scrolled past.
// 3. COST THAT CANNOT BE ATTRIBUTED IS DISCLOSED, NOT DROPPED. A cost tagged only to a location or
//    a trainer belongs to no batch, so it cannot appear in a per-batch margin. Silently omitting it
//    would make every margin look better than it is. It is summed into `cost_unattributed` and
//    stated on screen.
// 4. THE STAGE COMES FROM `settlementStage`, NOT FROM A SECOND LADDER. That function (above)
//    already names the CEO's exact chain - certified, invoice not ready, to raise, raised, payment
//    received, ready to close. A parallel state machine here would be the section-3 fault, and the
//    two would disagree the first time either moved.
export const PNL_DRILL_CAP = 500;

export const PNL_LABELS = {
  accrued: "Revenue earned",
  invoiced: "Invoiced",
  received: "Received",
  cost: "Cost",
  margin: "Margin",
  shortfall: "Short received",
  billable: "Certified (billable)",
  rate: "Rate per certified",
  stage: "Stage",
  unassigned: "Unassigned",
  unknown_rate: "Rate not on the scheme",
  // QA-1958: these three were ONE bucket labelled "Rate not on the scheme", and 27 of its 27 rows
  // were the first of them - a different master table, a different owner, a different fix.
  no_scheme: "Job role names no scheme",
  scheme_missing: "Scheme not in the master",
} as const;

// The cause a batch could not be valued for. Set ONCE, in the same ladder that writes the
// human sentence, so a counter, a tile and a note can never name different causes (QA-1958);
// and read back from the row rather than re-tested from the inputs, so a pin asserting on it
// is not re-running the product's own predicate (QA-1950's tautology).
export type PnlAccrualGap = "none" | "no_closure" | "no_scheme" | "scheme_missing" | "no_rate";

export type PnlFilters = {
  from?: string; to?: string;
  location?: string; program?: string; scheme?: string; batch?: string;
};

export async function pnlRollup(scope: Record<string, unknown> = {}, filters: PnlFilters = {}) {
  const measured_at = new Date();

  // ---- which batches. `find()` with the scope object, never an aggregate over it: mongoose casts
  // a string id inside find() and does NOT inside a pipeline, which is the shape of four live
  // defects on this codebase (QA-302/347/350/395).
  const bq: Record<string, any> = { ...scope };
  if (filters.from || filters.to) {
    bq.planned_start = {};
    if (filters.from) bq.planned_start.$gte = istStart(filters.from);
    if (filters.to) bq.planned_start.$lte = istEnd(filters.to);
  }
  if (filters.location) {
    const allowed: string[] | null = Array.isArray((scope as any).location?.$in)
      ? (scope as any).location.$in.map(String) : null;
    if (allowed && !allowed.includes(String(filters.location))) {
      throw new HttpError(403, "That centre is not in your scope.");
    }
    bq.location = filters.location;
  }
  if (filters.program) bq.program = filters.program;
  if (filters.batch) bq._id = filters.batch;

  const batches = await Batch.find(bq)
    .populate("location", "name code")
    // NOT a nested populate on `scheme`. `Program.scheme` is `{ type: String, enum: SCHEME }`
    // (models/index.ts:122) - a NAME, not a ref - so `.populate("scheme")` is silently a no-op and
    // every rate came back undefined. This unit's own accrual pin is the only thing that caught it;
    // every other assertion here stayed green with the whole formula inert, because they check
    // structure, masking and ties, and all three are satisfied by a report full of nulls.
    .populate({ path: "program", select: "name code scheme contract_amount" })
    .sort({ planned_start: -1 })
    .lean<any[]>();

  const batchIds = batches.map((b) => b._id);
  const [closures, invoices, costs] = await Promise.all([
    Closure.find({ batch: { $in: batchIds } }).select("batch billable_passed passed certification_status dues_settled assessment_status exam_held").lean<any[]>(),
    Invoice.find({ batch: { $in: batchIds } }).select("batch amount status invoice_no raised_on paid_on received_amount receipt_ref").lean<any[]>(),
    CostEntry.find({ ...scope, batch: { $in: batchIds } }).select("batch amount").lean<any[]>(),
  ]);
  const closureOf = new Map(closures.map((c) => [String(c.batch), c]));

  // The rate lives on the Scheme master, and the join to it is BY NAME - not by id - because that
  // is how the data models it. The house rule elsewhere is "join on id, never on name" (dev-note #2),
  // and this is a deliberate, disclosed exception: `Program.scheme` is an enum string, so there is
  // no id to join on. The consequence is real and worth stating: renaming a Scheme master row
  // silently detaches every programme pointing at the old name. That is a pre-existing property of
  // the schema, not something this report introduces, but this is now the first place where money
  // depends on it.
  const schemeRows = await Scheme.find({}).select("name amount_received").lean<any[]>();
  const rateByScheme = new Map<string, number | null>(schemeRows.map((sc) => [String(sc.name), sc.amount_received ?? null]));

  // "Certified" is derived the SAME WAY `costRollup` derives it - a Pass minus the dropped-but-passed,
  // read live from CandidateResult - and not from the stored `closure.billable_passed`.
  //
  // The first version of this function read the stored field, and the unit's own pin caught it: every
  // row came back "no closure figures yet" because `recomputeClosureAggregates` only writes that field
  // for batches that have per-candidate rows. But the real objection is not that it was empty. It is
  // that cost-per-certified and revenue-per-certified would have been TWO COMPUTATIONS of one number,
  // and the whole argument for sharing `billable_passed` is that a margin is meaningless unless both
  // halves count the same heads. Two sources agree until they don't, and then nobody can say which is
  // the report.
  const [passRows, droppedRows, resultRows] = await Promise.all([
    batchIds.length ? CandidateResult.find({ batch: { $in: batchIds }, result: "Pass" }).select("batch batch_member").lean<any[]>() : Promise.resolve([] as any[]),
    batchIds.length ? BatchMember.find({ batch: { $in: batchIds }, left_on: { $ne: null } }).select("_id").lean<any[]>() : Promise.resolve([] as any[]),
    batchIds.length ? CandidateResult.find({ batch: { $in: batchIds } }).select("batch").lean<any[]>() : Promise.resolve([] as any[]),
  ]);
  const droppedIds = new Set((droppedRows as any[]).map((m) => String(m._id)));
  const certifiedBy = new Map<string, number>();
  for (const r of passRows as any[]) {
    if (droppedIds.has(String(r.batch_member))) continue;
    certifiedBy.set(String(r.batch), (certifiedBy.get(String(r.batch)) ?? 0) + 1);
  }
  // Rule 41's own definition of legacy: no per-candidate rows at all means the batch keeps its stored
  // batch-level figures. Deriving 0 for those would not be a missing number, it would be a WRONG one -
  // it would say a pre-portal paper batch earned nothing.
  const hasRows = new Set((resultRows as any[]).map((r) => String(r.batch)));
  const invoiceOf = new Map(invoices.map((i) => [String(i.batch), i]));
  const costOf = new Map<string, number>();
  for (const c of costs) costOf.set(String(c.batch), (costOf.get(String(c.batch)) ?? 0) + (Number(c.amount) || 0));

  // Cost that belongs to no batch cannot enter a per-batch margin. Judgement 3: it is measured and
  // disclosed rather than quietly excluded.
  // (Checker, cycle 1, raised and deliberately not charged.) This query ignored EVERY filter, so a
  // reader who narrowed to one centre or one month still saw the whole organisation's untagged
  // spend sitting under their narrowed report. It now takes the same date and centre clauses the
  // batches took.
  //
  // A batch or job-role filter is different in kind, not degree: those select BATCHES, and untagged
  // cost belongs to no batch, so the honest answer is not a smaller number - it is that the figure
  // does not apply. Returning 0 there would read as "nothing untagged", which is a claim; null with
  // a reason is the truth. Same shape as costRollup's `budget_comparable`.
  // QA-1964, and this line is Umesh's call rather than mine (gates/qa-1831-untagged-cost-under-a-
  // date-window.md, answered 2026-09-07). Cycle 3 put from/to in here, which made a dated P&L
  // WITHHOLD this figure - and REQ-432 is the one criterion whose text is about a PERIOD, so a
  // window that excludes nothing still refusing to account for cost the same function measures is
  // the wrong reading. WITHHOLDING and CANNOT-BE-SCOPED are different facts: a batch, job-role or
  // scheme filter selects batches, and untagged cost belongs to no batch, so the figure does not
  // APPLY. A date window is different in kind - the cost exists in the period, it just cannot be
  // placed inside the window, because it has no batch to carry a planned_start. So it is DISCLOSED
  // with a label, the same move Judgement 3 already makes for this figure.
  const selectsBatches = !!(filters.batch || filters.program || filters.scheme);
  let cost_unattributed: number | null = null;
  let cost_unattributed_note: string | null = null;
  // false = the number is real but NOT scoped to the requested window. A reader must never have to
  // infer that from the presence of a note; the screen, the workbook and the pins all key on it.
  let cost_unattributed_scoped = true;
  if (selectsBatches) {
    cost_unattributed_note = "Not applicable under a batch, job-role or scheme filter: those select batches, and untagged cost belongs to no batch.";
  } else {
    // Still NO entry_date clause, and now for a stated reason rather than by omission: narrowing
    // untagged cost by its own entry_date is what QA-1961 objected to - it puts one month's spend
    // beside a whole batch's revenue under a note saying that does not happen. A centre filter DOES
    // narrow it, because a cost entry carries a location even when it carries no batch (QA-1952).
    const uq: Record<string, any> = { ...scope, $or: [{ batch: null }, { batch: { $exists: false } }] };
    if (filters.location) uq.location = filters.location;
    const unattributed = await CostEntry.find(uq).select("amount").lean<any[]>();
    cost_unattributed = unattributed.reduce((a, c) => a + (Number(c.amount) || 0), 0);
    if (filters.from || filters.to) {
      cost_unattributed_scoped = false;
      cost_unattributed_note = "NOT scoped to the selected dates - this is the whole organisation's untagged cost" + (filters.location ? " for the selected centre" : "") + ". Untagged cost belongs to no batch, so it carries no planned start and cannot be placed inside a date window. It is shown rather than withheld so that nothing falls outside the period being reported.";
    }
  }

  // ---- ONE pass. Every grouping and every drill row is filled from the same loop over the same
  // rows, so each sums to its total BY CONSTRUCTION rather than by a second query that can drift.
  type Roll = { key: string; label: string; accrued: number; invoiced: number; received: number; cost: number; batches: number; accrued_unknown: number };
  const roll = (m: Map<string, Roll>, key: string, label: string): Roll => {
    const r = m.get(key) ?? { key, label, accrued: 0, invoiced: 0, received: 0, cost: 0, batches: 0, accrued_unknown: 0 };
    m.set(key, r);
    return r;
  };
  const byLocation = new Map<string, Roll>();
  const byRole = new Map<string, Roll>();
  const byScheme = new Map<string, Roll>();
  const rows: any[] = [];
  const drill = {
    accrued: [] as any[], invoiced: [] as any[], received: [] as any[],
    not_invoiced: [] as any[], shortfall: [] as any[], unknown_rate: [] as any[],
    no_scheme: [] as any[], scheme_missing: [] as any[],
  };

  let tAccrued = 0, tInvoiced = 0, tReceived = 0, tCost = 0, tUnknown = 0;
  const gapCount: Record<PnlAccrualGap, number> = { none: 0, no_closure: 0, no_scheme: 0, scheme_missing: 0, no_rate: 0 };

  for (const b of batches) {
    // The filter names a scheme the same way the programme does - by name. The screen's dropdown
    // is fed from the Scheme master, so it sends whichever of the two the caller has; both are
    // accepted rather than silently matching nothing.
    if (filters.scheme) {
      const wanted = rateByScheme.has(filters.scheme)
        ? filters.scheme
        : (schemeRows.find((sc) => String(sc._id) === String(filters.scheme))?.name ?? filters.scheme);
      if (String(b.program?.scheme ?? "") !== String(wanted)) continue;
    }

    const cl = closureOf.get(String(b._id));
    const inv = invoiceOf.get(String(b._id));
    const cost = costOf.get(String(b._id)) ?? 0;

    // DEC-4: `billable_passed` excludes dropped-but-passed, and it is already the denominator
    // `costRollup` uses for cost-per-certified. Revenue and cost therefore share one definition of
    // "a certified head", which is the only way a margin means anything.
    const billable: number | null = hasRows.has(String(b._id))
      ? (certifiedBy.get(String(b._id)) ?? 0)
      : (cl?.billable_passed ?? cl?.passed ?? null);
    const schemeKey: string | null = b.program?.scheme ? String(b.program.scheme) : null;
    const schemeName: string = schemeKey ?? PNL_LABELS.unassigned;
    // A scheme named on the programme but ABSENT from the master is a third state, distinct from
    // "no scheme" and from "a scheme with no rate", and it is the one a rename produces.
    const rate: number | null = schemeKey ? (rateByScheme.get(schemeKey) ?? null) : null;

    let accrued: number | null = null;
    let accrual_note = "";
    let accrual_gap: PnlAccrualGap = "none";
    if (billable === null) { accrual_gap = "no_closure"; accrual_note = "no results and no closure figures yet, so there is nothing to bill for"; }
    else if (schemeKey === null) { accrual_gap = "no_scheme"; accrual_note = "this batch's job role names no scheme, so there is no rate to bill at"; }
    else if (!rateByScheme.has(schemeKey)) { accrual_gap = "scheme_missing"; accrual_note = `the job role names scheme "${schemeKey}", which is not in the scheme master - it may have been renamed`; }
    else if (rate === null) { accrual_gap = "no_rate"; accrual_note = `the scheme "${schemeName}" carries no amount received per certified candidate`; }
    else accrued = billable * rate;

    const invoiced: number | null = inv?.amount ?? null;
    const received: number | null = inv?.received_amount ?? null;
    const stage = settlementStage(b.status, cl, inv);
    const shortfall = invoiced !== null && received !== null ? invoiced - received : null;

    const row = {
      key: String(b._id), batch: b.code,
      location: b.location?.name ?? PNL_LABELS.unassigned,
      job_role: b.program?.name ?? PNL_LABELS.unassigned,
      scheme: schemeName,
      billable, rate, accrued,
      accrual_basis: accrued !== null ? `${billable} certified x ${rate}` : accrual_note,
      accrual_gap,
      invoiced, received, shortfall,
      cost,
      // Margin is against EARNED revenue, not against what happens to have been invoiced - a batch
      // that earned and was never billed should look unprofitable, because it is.
      margin: accrued !== null ? accrued - cost : null,
      invoice_status: inv?.status ?? "Not Ready",
      stage,
    };
    rows.push(row);

    tCost += cost;
    if (accrued !== null) tAccrued += accrued;
    else {
      tUnknown += 1;
      // Counted by CAUSE, off the row's own `accrual_gap`, which the sentence ladder set. Deriving
      // the breakdown from the same test that produced the null is how QA-1950's tautology
      // happened; collapsing three causes into an `else` is how QA-1958 happened.
      gapCount[accrual_gap] += 1;
    }
    if (invoiced !== null) tInvoiced += invoiced;
    if (received !== null) tReceived += received;

    for (const [m, key] of [
      [byLocation, row.location],
      [byRole, row.job_role],
      [byScheme, row.scheme],
    ] as [Map<string, Roll>, string][]) {
      const r = roll(m, key, key);
      r.accrued += accrued ?? 0; r.invoiced += invoiced ?? 0; r.received += received ?? 0;
      r.cost += cost; r.batches += 1; if (accrued === null) r.accrued_unknown += 1;
    }

    // Drill rows, built HERE so a card can only ever open the list its own number was summed from.
    if (accrued !== null) drill.accrued.push(row);
    if (invoiced !== null) drill.invoiced.push(row);
    if (received !== null) drill.received.push(row);
    // Each bucket holds exactly the rows whose OWN cause it names (QA-1958). The old predicate
    // `rate === null && billable !== null` was true for all three causes at once.
    if (accrual_gap === "no_scheme") drill.no_scheme.push(row);
    if (accrual_gap === "scheme_missing") drill.scheme_missing.push(row);
    if (accrual_gap === "no_rate") drill.unknown_rate.push(row);
    // "Earned it and never billed for it" - the leak the CEO opened the subject with.
    if (accrued !== null && invoiced === null) drill.not_invoiced.push(row);
    if (shortfall !== null && shortfall > 0) drill.shortfall.push(row);
  }

  const COLS: [string, string][] = [
    ["batch", "Batch"], ["location", "Centre"], ["job_role", "Job role"], ["scheme", "Scheme"],
    ["billable", PNL_LABELS.billable], ["rate", PNL_LABELS.rate], ["accrued", PNL_LABELS.accrued],
    ["invoiced", PNL_LABELS.invoiced], ["received", PNL_LABELS.received], ["cost", PNL_LABELS.cost],
    ["margin", PNL_LABELS.margin], ["stage", PNL_LABELS.stage],
  ];
  const card = (label: string, list: any[], total: number) => ({
    label, total, shown: Math.min(list.length, PNL_DRILL_CAP),
    truncated: list.length > PNL_DRILL_CAP, columns: COLS, rows: list.slice(0, PNL_DRILL_CAP),
  });
  // (Checker, cycle 1, raised and deliberately not charged — and it was right.) Judgement 2 above
  // says a missing rate is never a zero, and that was true of ROWS and false of GROUPS: this folded
  // `accrued ?? 0` into the group sum while counting the full cost of the same batches, so a centre
  // with three unvaluable batches showed a margin that was wrong in a KNOWN DIRECTION — too low,
  // every time, by exactly the revenue nobody could compute.
  //
  // A number that is systematically wrong one way is worse than no number, because it is actionable.
  // So a group whose batches are not all valued reports `margin: null` and says why — the same move
  // `costRollup` already makes with `budget_comparable` when a filter narrows the window. The
  // partial `accrued` is still shown, because it is a true sum of what IS known; only the
  // subtraction is withheld.
  const finish = (m: Map<string, Roll>) => [...m.values()]
    .map((r) => ({
      ...r,
      margin: r.accrued_unknown > 0 ? null : r.accrued - r.cost,
      margin_comparable: r.accrued_unknown === 0,
      margin_note: r.accrued_unknown > 0
        ? `${r.accrued_unknown} of ${r.batches} batch(es) could not be valued, so their cost is counted here and their revenue is not. A margin would be understated by exactly that much.`
        : null,
    }))
    .sort((a, b) => b.accrued - a.accrued);

  const shortfallTotal = drill.shortfall.reduce((a, r) => a + (r.shortfall || 0), 0);

  return {
    measured_at,
    labels: PNL_LABELS,
    filters_applied: filters,
    // Judgement 1, said out loud in the payload so the screen and the workbook cannot describe the
    // window differently from each other or from this function.
    window_note: "A date filter selects BATCHES by their planned start; each batch brings all of its own cost and revenue with it, whenever those were recorded.",
    totals: {
      accrued: tAccrued, invoiced: tInvoiced, received: tReceived,
      cost: tCost, cost_unattributed, cost_unattributed_note, cost_unattributed_scoped,
      // The grand total has the identical asymmetry as the groups, for the identical reason.
      margin: tUnknown > 0 ? null : tAccrued - tCost,
      margin_comparable: tUnknown === 0,
      margin_note: tUnknown > 0
        ? `${tUnknown} of ${rows.length} batch(es) could not be valued, so their cost is counted above and their revenue is not. A margin would be understated by exactly that much.`
        : null,
      // Not invoiced yet, and short received: the two places money goes missing between "earned"
      // and "in the bank", which is the whole reason this report exists.
      not_invoiced: drill.not_invoiced.length,
      shortfall: shortfallTotal,
      batches: rows.length,
      accrued_unknown: tUnknown,
      // QA-1949: "no closure figures yet" and "the scheme carries no rate" are DIFFERENT facts with
      // different owners - the first is an operations gap, the second a master-data one - and
      // reporting their sum under either heading sends somebody to fix the wrong thing.
      accrued_unknown_no_closure: gapCount.no_closure,
      accrued_unknown_no_rate: gapCount.no_rate,
      // QA-1958: the two master-data causes the old `no_rate` counter silently absorbed.
      accrued_unknown_no_scheme: gapCount.no_scheme,
      accrued_unknown_scheme_missing: gapCount.scheme_missing,
      accrued_note: tUnknown > 0
        ? [
            `${tUnknown} batch(es) could not be valued, and they are NOT counted as zero.`,
            gapCount.no_closure ? `${gapCount.no_closure} have no closure figures yet.` : "",
            gapCount.no_scheme ? `${gapCount.no_scheme} have a job role that names no scheme, so there is no rate to bill at - that is the JOB ROLE master, not the scheme master.` : "",
            gapCount.scheme_missing ? `${gapCount.scheme_missing} name a scheme that is not in the scheme master, which is what a rename leaves behind.` : "",
            gapCount.no_rate ? `${gapCount.no_rate} are certified but their scheme carries no rate.` : "",
          ].filter(Boolean).join(" ")
        : null,
      cost_note: (cost_unattributed ?? 0) > 0
        ? "Cost not tagged to any batch is excluded from every per-batch margin above and shown separately, so the margins are not flattered by leaving it out."
        : null,
    },
    by_location: finish(byLocation),
    by_job_role: finish(byRole),
    by_scheme: finish(byScheme),
    detail: {
      accrued: card(PNL_LABELS.accrued, drill.accrued, tAccrued),
      invoiced: card(PNL_LABELS.invoiced, drill.invoiced, tInvoiced),
      received: card(PNL_LABELS.received, drill.received, tReceived),
      not_invoiced: card("Earned but not invoiced", drill.not_invoiced, drill.not_invoiced.length),
      shortfall: card("Short received", drill.shortfall, shortfallTotal),
      unknown_rate: card(PNL_LABELS.unknown_rate, drill.unknown_rate, drill.unknown_rate.length),
      no_scheme: card(PNL_LABELS.no_scheme, drill.no_scheme, drill.no_scheme.length),
      scheme_missing: card(PNL_LABELS.scheme_missing, drill.scheme_missing, drill.scheme_missing.length),
    },
    register: rows,
  };
}

// ---------- erp06 (goal-00, 2026-12-08): Target vs actual certified, per centre, at each checkpoint ----------
// Manish's batch plan tracks certified candidates against a cumulative line at fortnightly dates. One reader
// of a batch's target, used by the create and PATCH doors: blank/null clears it (no target yet), anything
// else must be a whole number >= 0.
export function targetCertifiedOf(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return null;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  throw new HttpError(400, "Target certified must be a whole number, zero or more. Leave it blank if this batch has no target yet.");
}

// For each centre in scope and each checkpoint date D (an IST calendar day):
//   planned = the target_certified of that centre's batches ASSESSED (planned_end + cert_track_assessment_days,
//             Manish's sheet: 6) on or before D;
//   actual  = Pass results on that centre's batches WITH A TARGET whose assessed_on falls on or before D (like
//             with like, as the sheet's per-centre column; Passes on batches with no target -> passes_outside_plan);
//   gap     = actual - planned (negative = behind plan).
// Cancelled batches count on neither side. A Pass with no assessed_on cannot be placed on the line, so it is
// counted in undated_passes rather than guessed; a batch with a target but no planned_end in batches_without_end. Results recorded outside the ERP (for example the sheet's
// 265 already certified) are not in it at all - the note says so. A centre with no target on any batch is not a
// row (9 Dec, Umesh: only the running centres - Basti, Muzaffarnagar, Gurugram - are on the plan).
export async function certificationTrack(scope: Record<string, unknown> = {}) {
  const defaults = await getDefaults();
  const checkpoints = parseCheckpoints(defaults.report_checkpoints).dates;
  const lagDays = Number.isInteger(defaults.cert_track_assessment_days) && defaults.cert_track_assessment_days >= 0 ? defaults.cert_track_assessment_days : 6;
  const DAY = 24 * 60 * 60 * 1000;
  const ends = checkpoints.map((d) => Date.parse(`${d}T00:00:00+05:30`) + DAY); // first instant AFTER day D, IST
  const batches = await Batch.find({ ...scope, status: { $ne: "Cancelled" } })
    .select("location target_certified planned_end").lean<any[]>();
  const byLoc = new Map<string, { planned: number[]; actual: number[]; undated_passes: number; passes_outside_plan: number; batches: number; batches_without_target: number; batches_without_end: number; targets: number }>();
  const locOfBatch = new Map<string, string>();
  const targeted = new Set<string>();
  for (const b of batches) {
    const l = String(b.location);
    locOfBatch.set(String(b._id), l);
    if (!byLoc.has(l)) byLoc.set(l, { planned: ends.map(() => 0), actual: ends.map(() => 0), undated_passes: 0, passes_outside_plan: 0, batches: 0, batches_without_target: 0, batches_without_end: 0, targets: 0 });
    const row = byLoc.get(l)!;
    row.batches++;
    if (typeof b.target_certified !== "number") { row.batches_without_target++; continue; }
    row.targets++;
    targeted.add(String(b._id));
    const pe = b.planned_end ? new Date(b.planned_end).getTime() + lagDays * DAY : NaN;
    // Review (erp06): a target with no planned end cannot be placed on the line - counted, never silently dropped.
    if (!Number.isFinite(pe)) { row.batches_without_end++; continue; }
    ends.forEach((e, i) => { if (Number.isFinite(pe) && pe < e) row.planned[i] += b.target_certified; });
  }
  const passes = batches.length
    ? await CandidateResult.find({ batch: { $in: batches.map((b) => b._id) }, result: "Pass" }).select("batch assessed_on").lean<any[]>()
    : [];
  for (const p of passes) {
    const row = byLoc.get(locOfBatch.get(String(p.batch)) ?? "");
    if (!row) continue;
    if (!targeted.has(String(p.batch))) { row.passes_outside_plan++; continue; }
    const at = p.assessed_on ? new Date(p.assessed_on).getTime() : NaN;
    if (!Number.isFinite(at)) { row.undated_passes++; continue; }
    ends.forEach((e, i) => { if (at < e) row.actual[i]++; });
  }
  const planLocs = [...byLoc.keys()].filter((k) => byLoc.get(k)!.targets > 0);
  const locs = await Location.find({ _id: { $in: planLocs } }).select("code name").lean<any[]>();
  const rows = locs
    .map((l) => {
      const { targets: _t, ...r } = byLoc.get(String(l._id))!;
      return { location: { _id: String(l._id), code: l.code, name: l.name }, ...r, gap: r.actual.map((a, i) => a - r.planned[i]) };
    })
    .sort((a, b) => String(a.location.name).localeCompare(String(b.location.name)));
  const sum = (k: "planned" | "actual") => ends.map((_, i) => rows.reduce((s, r) => s + r[k][i], 0));
  const tp = sum("planned"), ta = sum("actual");
  return {
    checkpoints,
    assessment_days: lagDays,
    rows,
    total: { planned: tp, actual: ta, gap: ta.map((a, i) => a - tp[i]),
      undated_passes: rows.reduce((s, r) => s + r.undated_passes, 0),
      batches_without_target: rows.reduce((s, r) => s + r.batches_without_target, 0),
      batches_without_end: rows.reduce((s, r) => s + r.batches_without_end, 0),
      passes_outside_plan: rows.reduce((s, r) => s + r.passes_outside_plan, 0) },
    centres_without_targets: byLoc.size - planLocs.length,
    note: checkpoints.length
      ? `Planned: the certified targets of batches whose assessment (planned end + ${lagDays} day${lagDays === 1 ? "" : "s"}) falls on or before each date. Actual: Pass results on those same batches, assessed on or before it, as recorded in the ERP; Passes on batches with no target and certifications recorded only outside the ERP are not counted. Only centres with at least one target are shown. Cancelled batches are left out.`
      : "No checkpoint dates are set. An Admin adds them under Admin, Defaults, Report checkpoints.",
  };
}
