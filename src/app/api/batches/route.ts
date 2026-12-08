import { alertRoles } from "@/lib/roles";
import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, requireRole, locationFilter, assertLocationInScope, HttpError, readJson } from "@/lib/authz";
import { requirePerm } from "@/lib/permissions";
import { AuditLog, Batch, BatchMember, CandidateResult, Candidate, Closure, DailyLog, GovtAttendanceRow, Invoice, Location, Notification, Program, Trainer } from "@/models";
import { assertLocationOperational, assertRoomInScope, assertTrainerInScope, earliestPossibleStart, earliestStartNote, assertRoomFreeForBatch, assertSlotWithinGuidelines, assertTrainerAvailableForBatch, batchHealth, computePlannedEnd, createBatchWithCode, deriveTrainerStatus, govtBatchIdConflict, settlementStage, targetCertifiedOf, trainerBookingWarnings, trainerForLogin } from "@/lib/rules";
import { canonicalGovtBatchId } from "@/lib/validate";
import { batchStatusLabel } from "@/lib/candidate-journey";
import { getDefaults } from "@/lib/defaults";
import { audit } from "@/lib/audit";
import { mailUsersByRole } from "@/lib/mailer";

export const GET = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  const sp = req.nextUrl.searchParams;
  // R-I / QA-149: a Trainer login's own profile is resolved ONCE here (explicit link, else
  // same email — self-healed) and its assigned batches are always in view, whatever the
  // login's location_scope says. Resolved before the filter so the OR can use it.
  let myTrainerId: string | null = null;
  if (user.role === "Trainer") {
    const me = await trainerForLogin(user);
    myTrainerId = me ? String(me._id) : null;
  }
  const scope = locationFilter(user);
  const filter: Record<string, unknown> = myTrainerId && Object.keys(scope).length
    ? { $or: [scope, { trainer: myTrainerId }] }
    : { ...scope };
  for (const k of ["program", "status", "trainer"]) {
    const v = sp.get(k);
    if (v) filter[k] = v;
  }
  const loc = sp.get("location");
  if (loc) {
    assertLocationInScope(user, loc); // client filter may narrow scope, never widen it
    filter.location = loc;
  }
  // QA-053 rider (-75): this custom list route ignored ?limit entirely — same explicit
  // contract as the shared crud handler now: absent → no cap here was the old behaviour,
  // so absent keeps returning everything the scope allows (list screens depend on it),
  // but a PRESENT limit must be an integer in [1, 2000] or a 400 naming the bound.
  const rawLimit = sp.get("limit");
  let limit = 0; // 0 = no explicit limit (mongo .limit(0) = unlimited)
  if (rawLimit != null && rawLimit !== "") {
    const asked = Number(rawLimit);
    if (!Number.isInteger(asked) || asked < 1 || asked > 2000) {
      throw new HttpError(400, `limit must be a whole number between 1 and 2000 (got "${rawLimit}").`);
    }
    limit = asked;
  }
  const items = await Batch.find(filter)
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("location", "name code")
    .populate("program", "name code duration_days")
    .populate("trainer", "name")
    .populate("room", "name type")
    .populate("created_by", "name email")
    .lean<any[]>();
  // enrolled/target chip for the list
  const counts = await BatchMember.aggregate([
    { $match: { batch: { $in: items.map((b) => b._id) }, left_on: null } },
    { $group: { _id: "$batch", roster: { $sum: 1 }, enrolled: { $sum: { $cond: [{ $eq: ["$enrollment_status", "Completed"] }, 1, 0] } } } },
  ]);
  const byBatch = new Map(counts.map((c) => [String(c._id), c]));
  // Umesh, 2026-08-25, looking at the Batches list: "Enrolled / Roster / Target — isme ek passed
  // bhi add kar do". The passed figure is the one number that column could not answer: a row could
  // say 45/45/45 and still not say how many of those 45 actually cleared the assessment, which on a
  // Completed batch is the only count anyone is asking about.
  //
  // Counted from CandidateResult.result === "Pass", which is the SAME record the Closure tab marks
  // and the same one `certification`/`settlementStage` already read — not a second derivation.
  // Deliberately NOT filtered on `left_on: null` the way roster/enrolled are: a Pass is a fact about
  // an assessment that happened, and a student who passed and then left the roster still passed.
  // That also means passed_count can exceed a shrunken roster, which is correct and is why the cell
  // prints four independent numbers rather than a percentage.
  const passCounts = await CandidateResult.aggregate([
    { $match: { batch: { $in: items.map((b) => b._id) }, result: "Pass" } },
    { $group: { _id: "$batch", passed: { $sum: 1 } } },
  ]);
  const passByBatch = new Map(passCounts.map((c) => [String(c._id), c.passed as number]));
  // QA-048: the post-Completed money chain, visible per row (derived from Closure+Invoice).
  const doneIds = items.filter((b) => ["Completed", "Closed"].includes(b.status)).map((b) => b._id);
  // QA-2736: Closing batches' closures are read too - assessment_status + exam_held decide whether a
  // Closing batch is "Result Awaited" or "Assessment sign-off pending" (batchStatusLabel). Invoices
  // stay Completed/Closed only; nothing about a Closing batch reads one.
  const closureIds = items.filter((b) => ["Closing", "Completed", "Closed"].includes(b.status)).map((b) => b._id);
  const closures = closureIds.length ? await Closure.find({ batch: { $in: closureIds } }).select("batch certification_status dues_settled assessment_status exam_held").lean<any[]>() : [];
  const invoices = doneIds.length ? await Invoice.find({ batch: { $in: doneIds } }).select("batch status").lean<any[]>() : [];
  const clByB = new Map(closures.map((c) => [String(c.batch), c]));
  const invByB = new Map(invoices.map((i) => [String(i.batch), i]));
  // -86 (Umesh 15/08): "table se pata chale kis batch ki kitne din ki attendance available
  // hai" — two aggregates: our day-wise logs (count + last day) and the newest matched
  // portal import per batch. Nothing else in the row tells this.
  const ids = items.map((b) => b._id);
  const [logAgg, portalAgg] = await Promise.all([
    DailyLog.aggregate([{ $match: { batch: { $in: ids } } }, { $group: { _id: "$batch", days: { $sum: 1 }, last: { $max: "$log_date" } } }]),
    // -99 (QA-159, second half): the portal row count answered "how many students", never
    // "kitne din" — a portal-only batch read "0 days" in bold next to 36 matched rows. The
    // portal's own working-day meter (total_working_days, the same figure the batch page
    // shows) is aggregated here so the list column can say "portal 13 days (36 students)".
    // A-11 (24-Aug sheet, Manish + Shiv clips; measured on live -244): `rows: { $sum: 1 }` counted
    // attendance ROWS and the column called them STUDENTS. Every re-import of the same batch adds a
    // fresh row per student, so the figure grew with the number of IMPORTS and not with the number of
    // people: CHI-ITI-RPLAVP-BSRT-01 had 3 imports and read "129 students" against 45 seats;
    // BHA-ITI-RPLHSL-SPIT-01 had 2 and read 56; the one row that read correctly (28) had exactly one
    // import. A batch capped at 45 cannot have 130 students attending it, and the product said so on
    // three of five rows. Counting DISTINCT candidates is the whole fix — `students` is now the number
    // of people, which is what the word on screen has always claimed.
    //
    // `rows` is kept beside it and still means rows, because the two are genuinely different questions
    // ("how many people" vs "how much did the portal send us") and the batch page's own header asks the
    // second one. Naming them apart is what stops the next reader collapsing them again.
    GovtAttendanceRow.aggregate([{ $match: { batch: { $in: ids }, match_status: "Matched" } }, { $group: { _id: "$batch", as_of: { $max: "$createdAt" }, rows: { $sum: 1 }, students: { $addToSet: "$candidate" }, days: { $max: "$total_working_days" }, present_max: { $max: "$total_days_present" } } }]),
  ]);
  const logByB = new Map(logAgg.map((a: any) => [String(a._id), a]));
  const portalByB = new Map(portalAgg.map((a: any) => [String(a._id), a]));
  // -231 cycle 3 (QA-957): the SERVER's answer to "was this batch's start recorded after it
  // happened", carried on the row instead of re-derived in the client. Cycle 2 moved the roster
  // rule onto the audit record but left the screen computing the same question from a date, so the
  // confirmation and the amber note promised the operator the opposite of what the server did on
  // every ordinary past-started batch. One derivation, one place — ARCHITECTURE.md §3.1.
  // One query for the whole page rather than one per row.
  const afterTheFactIds = new Set((await AuditLog.find({
    entity: "Batch", entity_id: { $in: ids }, field: { $in: ["backdated_start", "auto_activated"] },
  }).select("entity_id").lean<any[]>()).map((a) => String(a.entity_id)));
  // R-I (CEO [38:54-39:10]): a Trainer's default view is "batches assigned to ME", with the
  // rest of their centre reachable as guest faculty. is_mine marks which is which — resolved
  // above via trainerForLogin (link, else email; never by name).
  // Health is computed per row; the list is already capped by location scope + status filter.
  const out = await Promise.all(items.map(async (b) => ({
    ...b,
    roster_count: byBatch.get(String(b._id))?.roster ?? 0,
    enrolled_count: byBatch.get(String(b._id))?.enrolled ?? 0,
    passed_count: passByBatch.get(String(b._id)) ?? 0,
    settlement_stage: settlementStage(b.status, clByB.get(String(b._id)), invByB.get(String(b._id))),
    status_label: batchStatusLabel(b.status, clByB.get(String(b._id))),
    // A-12 (24-Aug sheet; live -244 shows it on FOUR rows, one of them still Active): this read
    // `?? 0`, so a centre that has never logged a single day here was indistinguishable from one that
    // logged zero. Three certified batches and one running batch all printed a bold "0 days ours"
    // beside a full portal import, and the same figure feeds the variance comparisons — a real zero
    // and a never-counted are not the same claim. `null` now means "nothing was ever logged here";
    // `0` is reserved for a batch that genuinely has a log document and no days, which cannot occur
    // today but stops the distinction being re-lost if it ever can. `attendance_last` next to it has
    // always been `null` in exactly this case, so the row is internally consistent for the first time.
    attendance_days: logByB.has(String(b._id)) ? (logByB.get(String(b._id))?.days ?? 0) : null,
    attendance_last: logByB.get(String(b._id))?.last ?? null,
    portal_as_of: portalByB.get(String(b._id))?.as_of ?? null,
    portal_rows: portalByB.get(String(b._id))?.rows ?? 0,
    // A-11: the count the column means when it prints "N students".
    portal_students: (portalByB.get(String(b._id))?.students ?? []).length,
    portal_days: portalByB.get(String(b._id))?.days ?? 0,
    portal_days_present_max: portalByB.get(String(b._id))?.present_max ?? 0,
    // QA-957: the roster rule's own answer, so the screen stops guessing it from a date.
    start_recorded_after_the_fact: afterTheFactIds.has(String(b._id)),
    health: await batchHealth(String(b._id)),
    ...(user.role === "Trainer" ? { is_mine: myTrainerId != null && String(b.trainer?._id ?? b.trainer ?? "") === myTrainerId } : {}),
  })));
  return NextResponse.json({ items: out, total: out.length });
});

export const POST = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  await requirePerm(user, "batches.manage"); // togglable (2026-08-11); default set matches the old Admin/Ops/Location gate
  requireEdit(user);
  const body = await readJson(req);
  const { location, program: programId, trainer, room, session = "Full Day", planned_start } = body;
  if (!location || !programId || !planned_start) throw new HttpError(400, "location, program and planned_start are required");
  assertLocationInScope(user, location);
  // center-manager-role review (cycle 1): room and trainer are DESTINATIONS too. Checked before any availability
  // rule so a refusal is a 403 about the caller's scope, never a 409 that names another centre's batch.
  if (room) await assertRoomInScope(user, String(room));
  if (trainer) await assertTrainerInScope(user, String(trainer));
  await assertLocationOperational(location, "Creating a batch"); // Rule 1
  const program = await Program.findById(programId).lean<any>();
  if (!program) throw new HttpError(400, "Program not found");

  const start = new Date(planned_start);
  const end = computePlannedEnd(start, program); // Rule 15
  const slot = { slot_start: body.slot_start || null, slot_end: body.slot_end || null };
  await assertSlotWithinGuidelines(slot); // slot-rules.ts: 09:00–18:00 window, exactly 4h or 8h
  if (trainer) await assertTrainerAvailableForBatch(trainer, null, start, end, slot); // Rule 10 + slot clash
  if (room) await assertRoomFreeForBatch(room, null, start, end, session); // Rule 13

  const defaults = await getDefaults();
  // R-J: CENTRE-COURSE-NN code needs the centre's code string (Rule 1 above already
  // proved the location exists and is operational). Name rides along for the
  // batch-created notification below.
  const locDoc = await Location.findById(location).select("code name").lean<any>();
  // -225: the code is minted INSIDE createBatchWithCode, after mongoose has validated this document.
  // It used to be `code: await nextBatchCode(...)` right here - an ARGUMENT, so the number was taken
  // before anything was checked, and a planned_start that is not a date (it survives the required
  // check at the top of this route, then dies on the cast) consumed one and returned 400. That is a
  // burned number with no delete and no cancel behind it.
  const doc = await createBatchWithCode({
    location, program: programId, trainer: trainer || undefined, room: room || undefined,
    session,
    slot_start: slot.slot_start || undefined, slot_end: slot.slot_end || undefined,
    target_size: body.target_size ?? program.default_batch_size,
    // erp06: optional; blank means "no target yet", same reader as the PATCH door.
    target_certified: targetCertifiedOf(body.target_certified) ?? undefined,
    // QA-1287 (client call 2026-08-25): "aap batch create karte waqt ek batch ID daalne ka option
    // daal dijiye." The field has been on the schema and in the PATCH allow-list all along; only
    // this door never took it, which is ARCHITECTURE section 3.9's "divergent by omission" entry
    // written out in full. Recording it at creation is the point — the alternative was to create
    // the batch, open its detail page, find the Details tab, and be reminded by a banner that does
    // not appear until the batch reaches Closing, months later.
    //
    // `drive_folder_url` is deliberately NOT brought across with it: QA-749 records that field as
    // dead — nothing reads it and its own form input has already been removed.
    govt_batch_id: canonicalGovtBatchId(body.govt_batch_id) ?? undefined,
    // QA-133: operator-picked, recorded, never a filter.
    relevant_skills: Array.isArray(body.relevant_skills)
      ? body.relevant_skills.filter((s: unknown) => typeof s === "string" && (s as string).trim()).slice(0, 50)
      : undefined,
    planned_start: start, planned_end: end,
    // QA-152 (-81, Umesh): NO plan at creation — the backward plan is made on demand from
    // the batch page ("Create backward plan"), never as a side-effect of saving a batch.
    milestones: [],
    plan_enabled: false,
    created_by: user.id,
  }, locDoc, program);
  if (trainer) await deriveTrainerStatus(trainer); // Rule 12
  // 2026-08-11: booking a not-yet-Ready trainer, or one not capable at this location,
  // warns but does not block (Rule 11 gates the actual start).
  const warnings = trainer ? await trainerBookingWarnings(trainer, location) : [];
  // QA-1289: warn, never refuse — and name the batch, because "duplicate" without a name sends the
  // operator to search for something they cannot search for (govt_batch_id is on no list screen).
  {
    const clash = await govtBatchIdConflict(canonicalGovtBatchId(body.govt_batch_id), doc._id);
    if (clash) warnings.push(`SIDH batch ID ${canonicalGovtBatchId(body.govt_batch_id)} is already recorded on batch ${clash}. The batch is created — check the portal if that was not intended.`);
  }
  // QA-139 (checker, 15/08): the earliest-possible-start was computed, displayed, then ignored
  // at save. Warn — never block; a back-planned batch is sometimes deliberate.
  // QA-509 (-168): this used to be its OWN max(mobilisation, trainer.available_from) - one of FOUR
  // implementations of "earliest possible start" in the product, each with a different formula. The
  // batch screen had one, this route had one, the PATCH route had a third, and -164 added a fourth
  // that knew about rooms and the trainer's concurrency cap. Four answers to one question is how a
  // screen and the server that serves it end up disagreeing about the same centre. One now.
  {
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const eps = await earliestPossibleStart(location, { trainerId: trainer ?? undefined });
    if (eps.blocked || day(start) < day(eps.date)) {
      warnings.push(`Planned start ${start.toLocaleDateString("en-IN")} is before the earliest possible start ${eps.date.toLocaleDateString("en-IN")} (${earliestStartNote(eps)}) — the batch is created, but it will not be ready by then.`);
    }
  }
  await audit({ entity: "Batch", entityId: doc._id, newValue: "created " + doc.code, actor: user.id });

  // 2026-08-08 (both transcriptions): "Batch open hote hi inke paas aana chahiye — bhaiya tere
  // candidate pool mein 50." The centre's own people are told the batch exists and how many
  // unassigned candidates they have to fill it from, at the moment it opens — not when someone
  // happens to look. Rule 38 scoping on the inbox delivers it to exactly that centre.
  const poolCount = await Candidate.countDocuments({ location, program: programId, lifecycle_status: "Unassigned" });
  await Notification.create({
    type: "batch_created", severity: "info",
    message: `${doc.code} (${program.name}) opened at ${locDoc?.name ?? "your centre"} — ${poolCount} candidate${poolCount === 1 ? "" : "s"} in your pool to assign`,
    entity: "Batch", entity_id: doc._id, link: `/batches/${doc._id}?tab=Candidates`,
    location, role_target: alertRoles(["Location", "Operations", "Enrollment"], location),
  });
  // QA-115: the same news lands in those users' inboxes — scoped exactly like the bell.
  mailUsersByRole({
    roles: alertRoles(["Location", "Operations", "Enrollment"], location), location,
    subject: `Batch ${doc.code} opened at ${locDoc?.name ?? "your centre"}`,
    title: "A new batch has opened",
    lines: [`${doc.code} (${program.name}) opened at ${locDoc?.name ?? "your centre"}.`, `${poolCount} candidate${poolCount === 1 ? "" : "s"} in your pool to assign.`],
    link: `/batches/${doc._id}?tab=Candidates`, entity: "Batch", entity_id: doc._id,
  }).catch(() => {});
  return NextResponse.json({ item: doc, ...(warnings.length ? { warning: warnings.join(" ") } : {}) }, { status: 201 });
});
