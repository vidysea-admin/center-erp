import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, HttpError, readJson, assertLocationInScope, isScoped } from "@/lib/authz";
import { requirePerm, requireFinance, hasPermission, FINANCE_VIEW } from "@/lib/permissions";
import { ApprovalRequest, AuditLog, Batch, BatchMember, CandidateResult, Closure, CostEntry, DailyLog, GovtAttendanceRow, Invoice, Program, Trainer } from "@/models";
import { assertBatchInScope, assertLocationOperational, assertRoomInScope, assertTrainerInScope, mergePlan, earliestPossibleStart, earliestStartNote, assertRoomFreeForBatch, assertSlotWithinGuidelines, assertTrainerAvailableForBatch, batchHealth, computePlannedEnd, deriveTrainerStatus, batchReadiness, govtBatchIdConflict, planBatchBackward, settlementStage, targetCertifiedOf, trainerBookingWarnings } from "@/lib/rules";
import { canonicalGovtBatchId } from "@/lib/validate";
import { batchStatusLabel } from "@/lib/candidate-journey";
import { getDefaults } from "@/lib/defaults";
import { audit, auditDiff } from "@/lib/audit";
import { maskTrainerSecrets } from "@/app/api/trainers/route";
import { createHash } from "crypto";
import { Types } from "mongoose";

// The fields this door may write. ONE list, because two consumers now read it: the assignment loop
// in PATCH, and the closed-batch test right above it. A second hand-written copy of these names is
// how "what can be patched" ends up meaning two different things inside one function.
const PATCHABLE = ["trainer", "room", "session", "target_size", "planned_start", "planned_end", "slot_start", "slot_end",
  "govt_batch_id", "drive_folder_url", "relevant_skills", "target_certified"];

export const GET = apiHandler(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  const { id } = await ctx.params;
  await assertBatchInScope(user, id); // Rule 38
  const readiness = await batchReadiness(id); // includes populated batch
  // -368 (review of trainer-pay): batchReadiness populates the WHOLE trainer, so this payload
  // carried the day rate and the payment list to anyone who may open a batch. Same mask and same
  // right as the trainer routes; the screen only reads the trainer's name and id. `item` below is
  // this same object, so one assignment covers both copies in the response.
  if (readiness.batch.trainer && typeof readiness.batch.trainer === "object" && !(await hasPermission(user, "trainers.manage"))) {
    readiness.batch.trainer = maskTrainerSecrets([readiness.batch.trainer], false)[0];
  }
  const health = await batchHealth(id);
  // QA-048: the post-Completed money stage rides the detail payload too.
  const st = ["Completed", "Closed"].includes(readiness.batch.status)
    ? settlementStage(readiness.batch.status,
        await Closure.findOne({ batch: id }).select("certification_status dues_settled").lean(),
        await Invoice.findOne({ batch: id }).select("status").lean())
    : null;
  // QA-2736: the per-batch status WORD, derived once here from the same predicate the register and
  // settlementStage use, so the screen renders it rather than re-deciding it.
  const status_label = batchStatusLabel(readiness.batch.status, readiness.batch.status === "Closing"
    ? await Closure.findOne({ batch: id }).select("assessment_status exam_held").lean<any>()
    : null);
  // QA-3034: the batch budget is a money figure on a document many roles read. `budget` is select:false
  // on the schema, so it reaches this payload only through this line, and only for finance.view.
  const item = (await hasPermission(user, FINANCE_VIEW))
    ? { ...readiness.batch, budget: (await Batch.findById(id).select("+budget").lean<any>())?.budget }
    : readiness.batch;
  return NextResponse.json({ item, readiness, health, settlement_stage: st, status_label });
});

// 2026-08-14 (Umesh): "agar data ka koi source nahi hai toh remove that." The 13/08 seed
// generated batch rows per centre×job-role that never came from any sheet and never got a
// roster — they inflate every count, sit in Preparation as blockers, and put a Completed
// batch with zero students on the board. A batch that carries ANY real record is business
// history and is CANCELLED, never deleted; only an empty shell can be removed, and the
// endpoint proves emptiness itself rather than trusting the caller.
export const DELETE = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  // 2026-08-24 (Umesh): "delete krne ka option dena hai team ko … but vo bhi respective acess wale
  // persons." This verb was never missing - it was shut behind a hard-coded Admin test, so the team
  // saw no button and reported the feature as absent. It is a togglable right now, so an Admin can
  // grant or revoke it per role and per person from the Permissions matrix.
  //
  // EVERY SAFETY REFUSAL BELOW IS UNCHANGED. Widening WHO may press the verb is not a reason to
  // soften WHAT it refuses - if anything it is the reason not to, because more people can now reach it.
  //
  // QA-1437 (checker, cycle 1 FAIL): the permission check used to run here, UNCONDITIONALLY,
  // before the total>0 branch below ever got a chance to check batches.delete_with_data instead —
  // so an actor needed BOTH rights to ever force-delete a non-empty batch, contradicting this
  // unit's own "holding one does not imply the other" design and the catalog's own label. Fixed by
  // moving the check past the carried-work count and branching on which right applies.
  const { id } = await ctx.params;
  await assertBatchInScope(user, id); // Rule 38
  // qa-delete-a-batch-drawer: planned_start/planned_end added to the select so the pre-delete
  // SNAPSHOT below (both branches) can name the batch's own dates - the inbox records there is no
  // recovery once this door runs, so the audit row is the only place those dates survive.
  const batch = await Batch.findById(id).select("code status location program planned_start planned_end +deletion_state +deletion_actor +deletion_reason +deletion_recorded_work +deletion_requires_finance +deletion_audit_event_id").lean<any>();
  if (!batch) throw new HttpError(404, "Batch not found");
  // A destination can still be empty while an outside cost owns its claim-before-queue.
  const externalEditRequests = await ApprovalRequest.collection.find({ batch: batch._id, "payload.kind": "cost-edit" },
    { projection: { _id: 1 } }).toArray();
  if (await CostEntry.collection.findOne({ batch: { $ne: batch._id }, deletion_state: { $exists: false },
    cost_edit_request: { $type: "objectId" }, $or: [
      { cost_edit_request: { $in: externalEditRequests.map((request) => request._id) } },
      { "cost_edit_proposal.context.batch": String(batch._id) },
    ] })) {
    throw new HttpError(409, "A cost from another batch has a change waiting for this batch. Resolve that change before deleting the batch.");
  }

  // QA-2634/QA-2631: `approvals` counted alongside every other carried-work total so the
  // force-delete cascade's `ApprovalRequest.deleteMany` below (unconditional, same as it always
  // was) is no longer the one deletion in this handler with no count, no refusal reason, and no
  // permanent audit trace. Computed here, at the same point as the other counts, so BOTH branches
  // below (force-delete AND the empty-shell delete near :217) pick it up automatically through
  // `carried`/`total` — a batch whose ONLY carried row was a pending ApprovalRequest used to read
  // total===0 and be silently vaporized as an "empty shell".
  const [members, results, costs, logs, closures, govtRows, invoices, approvals] = await Promise.all([
    BatchMember.countDocuments({ batch: id }),
    CandidateResult.countDocuments({ batch: id }),
    CostEntry.countDocuments({ batch: id }),
    DailyLog.countDocuments({ batch: id }),
    Closure.countDocuments({ batch: id }),
    GovtAttendanceRow.countDocuments({ batch: id }),
    Invoice.countDocuments({ batch: id }),
    ApprovalRequest.countDocuments({ batch: id }),
  ]);
  const carried = { members, results, costs, logs, closures, govt_rows: govtRows, invoices, approvals };
  const total = Object.values(carried).reduce((a, n) => a + n, 0);
  const breakdown = Object.entries(carried).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace("_", " ")}`).join(", ");
  if (total > 0 || batch.deletion_state === "Deleting") {
    // 2026-08-25 (Umesh, feedback-inbox): a batch created by mistake (e.g. for a test) and then
    // populated with data could only be Cancelled, never removed. batches.delete_with_data is a
    // SEPARATE, narrower-grantable right from batches.delete — holding it ALONE is sufficient for
    // this branch (QA-1437) — and a reason is required, same as every other force-past-history verb
    // in this file (see complete/route.ts's own reason requirement).
    let canForce = false;
    try { await requirePerm(user, "batches.delete_with_data"); canForce = true; } catch { canForce = false; }
    if (!canForce) {
      throw new HttpError(409,
        `${batch.code} carries recorded work (${breakdown}). ` +
        `A batch with history is cancelled, never deleted — use the Cancel transition instead.`);
    }
    let suppliedReason = "";
    try { const body = await readJson(req); suppliedReason = String(body?.reason ?? "").trim().slice(0, 500); } catch { /* no body */ }
    // QA-1864 (checker on qa-1826/1827, found by live probe): this branch runs `CostEntry.deleteMany`
    // and `Invoice.deleteMany` behind `batches.delete_with_data` — a key that is NOT in
    // NO_ADMIN_BYPASS, so an Admin with `finance.view: null` erased ₹42,500 of ledger and got a
    // count of what they had destroyed. Six cycles of this module asked who may READ money and
    // nobody asked who may ERASE it, which is the more permanent act of the two.
    //
    // Gated only when the batch actually carries money rows: deleting a mistaken batch that has
    // members and logs but no costs stays exactly as it was, so this narrows nothing that was not
    // financial to begin with.
    //
    // QA-1865 (senior review): the counts above are taken at the top of the handler, several
    // awaited round-trips before the deletes — `requirePerm`, the body parse, `requireFinance`'s
    // own `User.findById`. The `deleteMany` calls below are UNCONDITIONAL, so a cost written to
    // this batch inside that window would have been erased by an actor who never met the finance
    // gate, because the gate was asked about a count from a few awaits ago rather than about what
    // is on the point of being deleted. Re-counted here, as late as it can be.
    //
    // HONEST LIMIT: this narrows the window to `requireFinance`'s own `User.findById`; it does not
    // close it, and only a transaction would. It is not widened to a second, non-throwing way of
    // asking "does this user hold finance?" — two ways of asking one question is how one of them
    // stops matching, which this codebase has paid for more than once.
    const moneyNow = (await Promise.all([
      CostEntry.countDocuments({ batch: id }),
      Invoice.countDocuments({ batch: id }),
    ])).reduce((a, n) => a + n, 0);
    if (moneyNow > 0 || batch.deletion_requires_finance) {
      await requireFinance(user, "approve");
    }
    // The deletion claim carries the actor, reason, original scope and deterministic audit id.
    // A process may die after this commit and before or during the cascade; a later authorized
    // retry resumes THESE facts rather than creating a second deletion/audit story.
    let deletion = batch;
    let deletionClaimedHere = false;
    if (batch.deletion_state !== "Deleting") {
      if (!suppliedReason) throw new HttpError(400, "Say why this batch is being force-deleted with recorded work still on it — it is recorded against every row this removes.");
      const auditEventId = createHash("sha256").update(`batch-force-delete-v1:${batch._id}`).digest("hex").slice(0, 24);
      const claimed = await Batch.collection.updateOne(
        { _id: batch._id, deletion_state: { $exists: false } },
        {
          $set: {
            deletion_state: "Deleting", deletion_started_at: new Date(), deletion_actor: new Types.ObjectId(String(user.id)),
            deletion_reason: suppliedReason, deletion_recorded_work: breakdown,
            deletion_requires_finance: moneyNow > 0, deletion_audit_event_id: auditEventId,
          },
        },
      );
      if (claimed.modifiedCount !== 1) {
        deletion = await Batch.collection.findOne({ _id: batch._id });
        if (deletion?.deletion_state !== "Deleting") {
          throw new HttpError(409, "This batch changed while force-delete was being prepared. Refresh before trying again.");
        }
      } else {
        deletionClaimedHere = true;
        deletion = await Batch.collection.findOne({ _id: batch._id });
      }
    }
    if (!deletion?.deletion_actor || !deletion.deletion_reason || !deletion.deletion_audit_event_id) {
      throw new HttpError(409, "This batch has an incomplete deletion claim and remains protected for reconciliation.");
    }
    const testFencePause = /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")
      ? Math.max(0, Math.min(5_000, Number(req.nextUrl.searchParams.get("_test_pause_after_deletion_fence_ms") ?? 0)))
      : 0;
    if (testFencePause) await new Promise((resolve) => setTimeout(resolve, testFencePause));
    const isTestDb = /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "");
    if (isTestDb && req.nextUrl.searchParams.get("_test_crash_after_deletion_claim") === "1") {
      throw new Error("test-only crash after durable batch deletion claim");
    }
    const finalEditRequests = await ApprovalRequest.collection.find({ batch: batch._id, "payload.kind": "cost-edit" },
      { projection: { _id: 1 } }).toArray();
    if (await CostEntry.collection.findOne({ batch: { $ne: batch._id }, deletion_state: { $exists: false },
      cost_edit_request: { $type: "objectId" }, $or: [
        { cost_edit_request: { $in: finalEditRequests.map((request) => request._id) } },
        { "cost_edit_proposal.context.batch": String(batch._id) },
      ] })) {
      if (deletionClaimedHere) {
        await Batch.collection.updateOne({ _id: batch._id, deletion_state: "Deleting",
          deletion_started_at: deletion.deletion_started_at, deletion_actor: deletion.deletion_actor,
          deletion_audit_event_id: deletion.deletion_audit_event_id }, { $unset: {
            deletion_state: "", deletion_started_at: "", deletion_actor: "", deletion_reason: "",
            deletion_recorded_work: "", deletion_requires_finance: "", deletion_audit_event_id: "",
          } });
      }
      throw new HttpError(409, "A cost from another batch is waiting for this batch. Nothing was removed; resolve that change before retrying.");
    }
    await BatchMember.deleteMany({ batch: id });
    if (isTestDb && req.nextUrl.searchParams.get("_test_crash_during_deletion_cascade") === "1") {
      throw new Error("test-only crash during batch deletion cascade");
    }
    await Promise.all([
      CandidateResult.deleteMany({ batch: id }),
      CostEntry.deleteMany({ batch: id }),
      DailyLog.deleteMany({ batch: id }),
      Closure.deleteMany({ batch: id }),
      GovtAttendanceRow.deleteMany({ batch: id }),
      Invoice.deleteMany({ batch: id }),
      ApprovalRequest.deleteMany({ batch: id }),
    ]);
    // Persist the original claim's one audit identity before physical removal.  `$setOnInsert`
    // makes a retry after an acknowledgement crash exactly-once, and the batch stays protected if
    // this write fails rather than becoming an unaudited disappearance.
    const auditId = new Types.ObjectId(String(deletion.deletion_audit_event_id));
    const auditSummary = `${batch.code} (${batch.status}) FORCE-deleted with recorded work (${deletion.deletion_recorded_work ?? breakdown}) — reason: ${deletion.deletion_reason}`;
    // qa-delete-a-batch-drawer (contract 2a): this used to be a bare string - a reader had to
    // parse prose to know what was destroyed. `new_value` is Schema.Types.Mixed (models/index.ts
    // AuditLogSchema), so it now also carries the structured counts already computed above
    // (`carried`) plus the batch's own identifying fields, since nothing else on disk remembers
    // them once the deleteOne below runs (no recovery inside the product,
    // qa/feedback-inbox.md:4404-4408). `summary` keeps the old human-readable string so every
    // existing reader (components/activity.tsx JSON.stringify's the whole value either way) stays
    // intact.
    const auditValue = {
      summary: auditSummary,
      snapshot: {
        code: batch.code, status: batch.status, location: batch.location, program: batch.program,
        planned_start: batch.planned_start, planned_end: batch.planned_end, carried,
      },
    };
    await AuditLog.collection.updateOne(
      { _id: auditId },
      {
        $setOnInsert: {
          entity: "Batch", entity_id: batch._id, field: "delete", old_value: null, new_value: auditValue,
          actor: deletion.deletion_actor, actor_type: "USER", created_at: new Date(),
        },
      },
      { upsert: true },
    );
    const removed = await Batch.collection.deleteOne({
      _id: batch._id, deletion_state: "Deleting", deletion_actor: deletion.deletion_actor,
      deletion_reason: deletion.deletion_reason, deletion_audit_event_id: deletion.deletion_audit_event_id,
    });
    if (removed.deletedCount !== 1) {
      throw new HttpError(409, "This batch deletion claim changed before finalization. It remains protected for reconciliation.");
    }
    return NextResponse.json({ deleted: batch.code, forced: true, carried });
  }

  await requirePerm(user, "batches.delete");
  // qa-delete-a-batch-drawer (contract 2a): the empty-shell Drawer now collects a reason too
  // (QA-2484's "a destructive verb records why" standard, even though an empty shell carries no
  // cascade rows to lose - the DECISION being audited is still worth one). Kept OPTIONAL here,
  // not a 400 refusal: QA-904's own e2e pin (scripts/e2e-roles.mjs, "an EMPTY batch shell can be
  // deleted by a non-Admin holding batches.delete") calls this door with no body at all, and this
  // unit's brief is "no change to the gate" - so an existing caller with no reason still succeeds,
  // exactly as before; the Drawer is what makes a reason required for anyone using the product UI.
  let emptyReason = "";
  try { const body = await readJson(req); emptyReason = String(body?.reason ?? "").trim().slice(0, 500); } catch { /* no body */ }
  const emptySnapshot = { code: batch.code, status: batch.status, location: batch.location, program: batch.program, planned_start: batch.planned_start, planned_end: batch.planned_end };
  await Batch.deleteOne({ _id: id });
  const emptySummary = `${batch.code} (${batch.status}) deleted — empty shell, no members/results/costs/logs/closure/attendance/invoice`
    + (emptyReason ? ` — reason: ${emptyReason}` : "");
  // Same structured-snapshot shape as the force-delete branch above, for the same reason: this is
  // the batch's own record disappearing with no other trace of its dates/location/program left.
  await audit({ entity: "Batch", entityId: id, field: "delete", newValue: { summary: emptySummary, snapshot: emptySnapshot }, actor: user.id });
  return NextResponse.json({ deleted: batch.code });
});

export const PATCH = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  await requirePerm(user, "batches.manage"); // togglable (2026-08-11)
  const { id } = await ctx.params;
  await assertBatchInScope(user, id); // Rule 38
  const batch = await Batch.findById(id).select("+budget"); // QA-3034: `before` must carry the budget so the audit diff has an old value
  if (!batch) throw new HttpError(404, "Batch not found");
  const body = await readJson(req);
  // erp06: read (and refuse) the certified target before anything is written; blank clears it.
  const targetPatch = targetCertifiedOf(body.target_certified);
  // QA-3034: the batch BUDGET is a finance figure - writing it needs finance.view, on top of
  // batches.manage, and the answer is a 403 BEFORE anything else is read or written (no audit row, no
  // partial save of the other fields in the same body). Blank/null clears it; 0 is a real budget;
  // anything else that is not a finite number >= 0 is a 400. The head budget on a cost category
  // (master-lists) is a different concept - ARCHITECTURE.md section 3.
  const wantsBudget = body.budget !== undefined;
  if (wantsBudget) await requireFinance(user, "view");
  let budgetPatch: number | null | undefined;
  if (wantsBudget) {
    const raw = body.budget;
    if (raw === null || (typeof raw === "string" && raw.trim() === "")) budgetPatch = null;
    else if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) budgetPatch = raw;
    else throw new HttpError(400, "Budget must be a number, zero or more. Leave it blank to clear it.");
  }
  // Rule 38, the DESTINATION half (center-manager-role review, finding 1): assertBatchInScope above only
  // asks where the batch IS. This door also writes where it is GOING - location, room, trainer - and a
  // scoped login (Location, Center Manager) could send any id and move its batch, or hang a foreign
  // room/trainer on it, into a centre it has no right to. 403 comes before any 409 so a refused caller
  // learns nothing about the target state. Only a value that CHANGES is checked: the batch page
  // re-sends the whole form on every save, and a legacy value must not turn a re-save into a refusal.
  if (body.location !== undefined && String(body.location) !== String(batch.location)) {
    assertLocationInScope(user, String(body.location));
    // Rule 1 on a move is for scoped logins only: Admin and Operations behave exactly as before the Center Manager role
    // (release -333 bump review) - this door never had the check for them.
    if (isScoped(user)) await assertLocationOperational(String(body.location), "Moving a batch to this centre");
  }
  if (body.room && String(body.room) !== String(batch.room ?? "")) await assertRoomInScope(user, String(body.room));
  if (body.trainer && String(body.trainer) !== String(batch.trainer ?? "")) await assertTrainerInScope(user, String(body.trainer));
  // A closed batch is frozen - with ONE exception, and the portal's own timing is what demands it:
  // SIDH issues the batch ID at or after completion, so the single status in which that id actually
  // arrives was the one status in which this door refused to record it. The batch page has been
  // NAGGING for it on Completed batches the whole time (batches/[id]/page.tsx: "Still missing on
  // this finished batch: the SIDH batch ID - fill them below") over a form whose Save then 409'd.
  //
  // Umesh, asked directly with both options on the table, chose ADMIN ONLY for this exception.
  //
  // The test is on what the REQUEST asks to change, never on what the caller says it is doing.
  // `location` and `program` are in the list even though they are handled separately further down -
  // without them a body carrying {govt_batch_id, location} reads as id-only and walks a centre
  // change straight through the freeze. `asked.length > 0` keeps an empty body at 409 rather than
  // letting it answer 200 having done nothing.
  const closed = ["Completed", "Cancelled"].includes(batch.status);
  const asked = [...PATCHABLE, "location", "program"].filter((f) => body[f] !== undefined);
  // erp06-nits: the closed-batch Admin form sends the SIDH id on every save, so a target typed beside it travels
  // with it. Both are annotations; the SIDH id still needs an Admin, and any third field keeps the freeze.
  const idOnly = asked.includes("govt_batch_id") && asked.every((f) => f === "govt_batch_id" || f === "target_certified");
  // QA-3034: a budget on its own is a finance annotation, not a change to the batch, so it is still
  // recordable on a closed batch (the figure is usually reviewed after delivery). Budget plus any other
  // field keeps the freeze.
  // erp06: the certified target is the same kind of annotation - a finished batch's target still counts on
  // the Target vs actual report, so it may be recorded after the fact. Only it (and/or a budget) qualifies.
  const budgetOnly = (wantsBudget || asked.length > 0) && asked.every((f) => f === "target_certified");
  if (closed && !budgetOnly && !(idOnly && user.role === "Admin")) {
    throw new HttpError(409, idOnly
      ? "Batch is closed - only an Admin can still record its SIDH batch ID."
      : "Batch is closed.");
  }
  const before = batch.toObject();

  const patch: Record<string, unknown> = {};
  if (budgetPatch !== undefined) patch.budget = budgetPatch;
  // govt_batch_id and drive_folder_url were added to the schema but never to this list, so both
  // were unreachable through the API — written nowhere, readable nowhere. The SIDH batch id is
  // the key that links our row to the portal's, and the Drive folder is the evidence backup
  // Manish keeps in parallel with the NSDC upload; a field the API cannot write does not exist.
  for (const f of PATCHABLE) {
    if (body[f] !== undefined) patch[f] = body[f];
  }
  // QA-1287: the SIDH batch id is normalised through the SAME helper the create door uses, so the
  // two cannot drift into two ideas of what a blank means. Blank must land as `null`, never `""` —
  // an empty string is a value: it reads back as "there is an id here" and a duplicate check would
  // then match every blank batch against every other.
  if (patch.govt_batch_id !== undefined) patch.govt_batch_id = canonicalGovtBatchId(patch.govt_batch_id);
  if (targetPatch !== undefined) patch.target_certified = targetPatch; // erp06: the normalised value, never the raw body
  // QA-133: operator-picked list, recorded, never a filter — but never a free-form blob either.
  if (patch.relevant_skills !== undefined) {
    if (!Array.isArray(patch.relevant_skills)) throw new HttpError(400, "relevant_skills must be a list of skill names.");
    patch.relevant_skills = patch.relevant_skills.filter((s: unknown) => typeof s === "string" && (s as string).trim()).slice(0, 50);
  }

  // Sheet-imported batches can carry a wrong fuzzy match for centre or job role. Both are
  // correctable, but only while the batch is still Planning with an empty roster — after that,
  // rosters/conflict checks/readiness have all been computed against the old pair.
  if (body.location !== undefined || body.program !== undefined) {
    const rosterCount = await BatchMember.countDocuments({ batch: id });
    if (batch.status !== "Planning" || rosterCount > 0) {
      throw new HttpError(409, "Location/program can only be changed while the batch is in Planning with an empty roster.");
    }
    if (body.location !== undefined) patch.location = body.location;
    if (body.program !== undefined) patch.program = body.program;
  }

  const newStart = patch.planned_start ? new Date(patch.planned_start as string) : batch.planned_start;
  let newEnd = patch.planned_end ? new Date(patch.planned_end as string) : batch.planned_end;
  // Rule 15: recompute planned_end when planned_start changes (unless explicitly set)
  if (patch.planned_start && !patch.planned_end) {
    const program = await Program.findById(batch.program).lean<any>();
    newEnd = computePlannedEnd(newStart, program);
    patch.planned_end = newEnd;
  }
  const session = (patch.session as string) ?? batch.session;
  const trainer = patch.trainer !== undefined ? patch.trainer : batch.trainer;
  const room = patch.room !== undefined ? patch.room : batch.room;
  const slot = {
    slot_start: (patch.slot_start as string | undefined) ?? batch.slot_start,
    slot_end: (patch.slot_end as string | undefined) ?? batch.slot_end,
  };
  // Every refusal here is about a request that MOVES the schedule. Reaching this line with `closed`
  // true means the Admin id-only carve-out above, where nothing about the schedule is changing - and
  // running them anyway would fail that edit for reasons it has nothing to do with: a legacy batch
  // whose stored slot is not exactly 4h or 8h answers 400 (slot-rules.ts), and a trainer who has
  // since been given a LIVE batch at the same hour answers 409 (Rule 10). Neither is a statement
  // about the id being typed.
  if (!closed && !budgetOnly) { // QA-3034: a budget-only save moves no schedule, so the schedule refusals are not its business
    await assertSlotWithinGuidelines(slot); // slot-rules.ts: 09:00–18:00 window, exactly 4h or 8h
    // QA-3002 (live 2026-10-24): the clash check is about a booking this edit CREATES. Re-running it on a
    // save that leaves the trainer and the time slot alone and only shortens or keeps the date range cannot
    // create a clash - it can only trip over one that already existed (a reopened Result Awaited batch, a
    // lowered concurrency cap), and that blocked the very edit that shrinks the overlap. It still runs for a
    // different trainer, a changed slot, an earlier start or a later end, so a real new overlap stays a 409.
    // The range compared is the one the check itself uses: planned_start..planned_end, as stored vs as saved.
    const range = (s: unknown, e: unknown): [number, number] => [new Date(s as Date).getTime(), new Date((e ?? s) as Date).getTime()];
    const [wasStart, wasEnd] = range(batch.planned_start, batch.planned_end);
    const [nowStart, nowEnd] = range(newStart, newEnd);
    const sameBooking = !!batch.trainer && String(trainer) === String(batch.trainer)
      && (slot.slot_start ?? null) === (batch.slot_start ?? null) && (slot.slot_end ?? null) === (batch.slot_end ?? null)
      && nowStart >= wasStart && nowEnd <= wasEnd;
    if (trainer && !sameBooking) await assertTrainerAvailableForBatch(String(trainer), id, newStart, newEnd ?? newStart, slot); // Rule 10 + slot clash
    if (room) await assertRoomFreeForBatch(String(room), id, newStart, newEnd ?? newStart, session); // Rule 13
  }

  // Backward plan follows the start date while the batch is still being planned; once
  // Ready/Active the dates are history and stay put.
  if (patch.planned_start && batch.status === "Planning" && batch.plan_enabled) { // QA-152: only a requested plan follows the date
    // QA-460 (-164): follow the trainer this PATCH is LEAVING the batch with, not the one it had
    // — assigning a certified trainer is precisely when the TOT rows should disappear.
    const nextTrainer = trainer ?? batch.trainer;
    const planTrainer = nextTrainer
      ? await Trainer.findById(nextTrainer).select("pipeline_status tot_done_on").lean<any>()
      : null;
    // QA-504: this is the exact path the checker measured the data loss on - certify the trainer,
    // edit the start date, and a ticked tot_done with its note was gone. mergePlan keeps it.
    patch.milestones = mergePlan(
      batch.milestones ?? [],
      planBatchBackward(newStart, await getDefaults(), { trainer: planTrainer }),
    );
  }

  const oldTrainer = batch.trainer ? String(batch.trainer) : null;
  Object.assign(batch, patch);
  if (patch.budget === null) batch.set("budget", undefined); // QA-3034: clearing UNSETS the field - null is not "no budget", absent is
  if (patch.target_certified === null) batch.set("target_certified", undefined); // erp06: same - absent is "no target yet"
  await batch.save();
  await auditDiff("Batch", batch._id, before, patch, user.id);
  if (oldTrainer && oldTrainer !== String(batch.trainer ?? "")) await deriveTrainerStatus(oldTrainer);
  if (batch.trainer) await deriveTrainerStatus(String(batch.trainer)); // Rule 12
  const warnings = patch.trainer && batch.trainer ? await trainerBookingWarnings(String(batch.trainer), batch.location) : [];
  // QA-1289: same warning as create, and `id` excludes this batch so re-saving an unchanged field
  // never warns about itself.
  if (patch.govt_batch_id !== undefined) {
    const clash = await govtBatchIdConflict(patch.govt_batch_id as string | null, id);
    if (clash) warnings.push(`SIDH batch ID ${patch.govt_batch_id} is already recorded on batch ${clash}. Saved — check the portal if that was not intended.`);
  }
  // QA-139: reschedules are exactly where a too-early start sneaks in — same warning as create.
  // QA-509 (-168): the third of four copies. Same one definition as the create door now, so a
  // reschedule and a create cannot disagree about the same centre on the same day.
  if (patch.planned_start || patch.trainer !== undefined) {
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const eps = await earliestPossibleStart(batch.location, { trainerId: batch.trainer ?? undefined });
    if (eps.blocked || day(new Date(batch.planned_start)) < day(eps.date)) {
      warnings.push(`Planned start ${new Date(batch.planned_start).toLocaleDateString("en-IN")} is before the earliest possible start ${eps.date.toLocaleDateString("en-IN")} (${earliestStartNote(eps)}).`);
    }
  }
  // QA-3034: the echo of the saved document carries the budget only for a caller who may see it.
  const echo: Record<string, unknown> = batch.toJSON(); // same serialiser NextResponse.json applied to the document before
  if (!(await hasPermission(user, FINANCE_VIEW))) delete echo.budget;
  return NextResponse.json({ item: echo, ...(warnings.length ? { warning: warnings.join(" ") } : {}) });
});
