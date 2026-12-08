import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, HttpError, readJson } from "@/lib/authz";
import { requirePerm, requireFinance, hasPermission, hasFinanceApprove, maskApprovalMoney, FINANCE_VIEW } from "@/lib/permissions";
import { applyApprovedCostEdit, assertSeenHeadCap, decideApproval, editPendingCostRequest, headLimitChanged, headLimitOf, financeAuditEvent, finalizeApprovalDecision, flushPendingFinanceAuditEvents, rollbackApprovalDecision, settleFinanceAuditEvents, withdrawApproval } from "@/lib/approvals";
import { assertActiveCostCategory, assertCostEntryValid, createBatchScopedCostEntryIdempotently, transitionBatch, updateInvoiceChecked } from "@/lib/rules";
import { ApprovalRequest, Batch, CostEntry, Location, LocationTarget, Room, CostCategory, COST_PAYMENT_MODE } from "@/models";
import { audit } from "@/lib/audit";
import { Types } from "mongoose";
import { isBareOtherHeadName, OTHER_HEAD_NEEDS_NAME } from "@/lib/validate";

// GET - -352 (Umesh, 12 Nov): the raiser's own Pending request, unmasked, so "Edit" beside Withdraw can
// prefill the cost form with exactly what they typed. The list masks figures for anyone without
// finance.view (maskApprovalMoney), and the raiser typed those figures, so the prefill cannot come from it.
// Anyone else, or a request no longer Pending, gets the same 404 a missing id gets.
export const GET = apiHandler(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!Types.ObjectId.isValid(String(id))) throw new HttpError(404, "Approval request not found");
  const r: any = await ApprovalRequest.findById(id).select("action status initiator payload summary revision").lean();
  if (!r || !r.initiator || String(r.initiator) !== String(user.id) || r.status !== "Pending") throw new HttpError(404, "Approval request not found");
  const { _pre_approved_basis, idempotency_key, ...payload } = (r.payload ?? {}) as Record<string, unknown>;
  void _pre_approved_basis; void idempotency_key;
  return NextResponse.json({ item: { _id: r._id, action: r.action, status: r.status, payload, revision: Number(r.revision ?? 0) } });
});

// PATCH { action: "withdraw", reason? } - approval-withdraw (Umesh, 2026-10-20).
// PATCH { action: "edit", base_revision, entry } - -352: the raiser corrects their own Pending cost entry
// (editPendingCostRequest, lib/approvals.ts: initiator only, plain cost.post only, compare-and-swap on
// base_revision, same checks as POST /api/costs).
// The person who raised a request takes it back while it is still Pending. This is NOT a decision and
// needs no approvals.decide right: the only test is "are you the initiator", made inside
// withdrawApproval (lib/approvals.ts) together with the Pending-only compare-and-swap. An Admin who did
// not raise the request is refused (403) like anyone else; they use Reject.
export const PATCH = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (body?.action === "edit") {
    const edited = await editPendingCostRequest(id, user, body.base_revision, body.entry);
    const seeMoneyEdit = await hasPermission(user, FINANCE_VIEW);
    const editedItem: any = maskApprovalMoney(edited, seeMoneyEdit);
    // -353: the edit is the raiser's own request; their bills are theirs to see.
    const ep: any = (edited as any)?.payload;
    if (!seeMoneyEdit && ep && Array.isArray(ep.bill_files)) editedItem.payload = { ...(editedItem.payload ?? {}), bill_files: ep.bill_files };
    return NextResponse.json({ item: editedItem, edited: true });
  }
  if (body?.action !== "withdraw") throw new HttpError(400, 'action must be "withdraw" or "edit"');
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== "string") throw new HttpError(400, "reason must be text");
  const reason = String(body.reason ?? "").trim();
  if (reason.length > 500) throw new HttpError(400, "The reason is too long - keep it under 500 characters.");
  const request = await withdrawApproval(id, user, reason || undefined);
  const seeMoney = await hasPermission(user, FINANCE_VIEW);
  return NextResponse.json({ item: maskApprovalMoney(request.toObject ? request.toObject() : request, seeMoney), withdrawn: true });
});

// POST { decision: "Approved" | "Rejected", note? }
// On approval the parked action is replayed here, so approval and execution stay in one
// place rather than being re-implemented per module.
export const POST = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  // togglable (2026-08-11). QA-1977 5B: the refusal is HELD rather than thrown here, because one kind
  // of request - a new cost head's sign-off - is decided by the finance approve grant instead of the
  // queue right (Umesh, 2026-10-06: any holder except whoever raised it). That can only be known
  // once the request is read, a few lines down. Anybody WITHOUT the finance approve grant is refused
  // right here, exactly as before (senior review: holding the refusal for them let a bad body answer
  // 400 where it used to answer 403). For a holder, a missing id answers with this refusal, not a 404.
  let queueDenied: unknown = null;
  try { await requirePerm(user, "approvals.decide"); } catch (e) { queueDenied = e; }
  if (queueDenied && !(await hasFinanceApprove(user))) throw queueDenied;
  // QA-1844 (checker, qa-1825 cycle 3, confirmed live again in cycles 4-6): the CEO's sentence has
  // TWO halves — *"कॉस्ट की **अप्रूवल** … और **विजिबिलिटी** …"* — and Unit 1 spent six cycles on the
  // second one. An Admin with `finance.view: null` POSTed `{decision:"Approved"}` to a parked cost
  // and it went through: 200, persisted, `decided_by` their name, no 403 anywhere. They could not
  // SEE the figure by then, and approved it anyway.
  //
  // Which actions this covers is derived from the payload's own effect, not from a list of names:
  // an action whose replay writes or moves money is a money decision. The others (location.close,
  // location.stop, batch.cancel, batch.complete, location.edit) stay on `approvals.decide`, because
  // narrowing them would take the queue away from the Operations users whose job it is.
  // QA-1828c: a new head carries `budget` and `pre_approved_amount`, and approving one also posts
  // the cost entry that prompted it. Both halves write money, so it belongs here by this file's own
  // stated criterion rather than as an exception to it.
  const MONEY_ACTIONS = new Set(["cost.post", "invoice.raise", "invoice.paid", "costcategory.create"]);
  const RESUMABLE_COST_ACTIONS = new Set(["cost.post", "costcategory.create"]);
  const { id } = await ctx.params;
  // QA-1828c: `map_to_category` is the CEO's first option - *"एप्रोप्रियेट हेड सब हेड में डाल पाएं
  // या फिर एक नया हेड और सब हेड क्रिएट करें"*. Approving WITHOUT it creates the head the poster
  // proposed; approving WITH it files the cost under an existing head instead and creates nothing.
  // Both are an approval, because in both cases the cost is real and belongs somewhere - only the
  // taxonomy differs, and that is the approver's expertise, not the poster's.
  const { decision, note, map_to_category, approved_amount, seen_cap, seen_revision } = await readJson(req);
  if (!["Approved", "Rejected"].includes(decision)) throw new HttpError(400, "decision must be Approved or Rejected");

  // The gate has to run BEFORE decideApproval, which writes the decision. Gating after it would
  // refuse the caller AFTER their Rejected had already been persisted — the request would be closed
  // by someone the product just said may not close it. So the action is read first, cheaply.
  // A Rejected is gated too: refusing a payment is a money decision as much as allowing one.
  // QA-1981: this used to select ONLY "action", and the QA-1975 pre-validation added directly
  // below then read `pending.payload` from it - a field that was never loaded. It was therefore
  // `undefined` on every request, `?? {}` turned that into an empty object, and
  // `assertCostEntryValid` refused it for having no location, batch or trainer. Every single
  // costcategory.create approval answered 400, by both paths, mapped or not.
  //
  // So the fix for "the queue can half-write" shipped as "the queue cannot write at all", which is
  // strictly worse than the defect it closed - and I did not run the suite that would have said so.
  // e2e-cost-entry caught it immediately: 25 passed / 5 failed, and the three consequence pins
  // ("the head now exists", "the entry is in the ledger") failed downstream of the two 400s rather
  // than independently. The pins were right; nobody ran them.
  const pending = await ApprovalRequest.findById(id)
    .select("action payload status initiator approved_amount decision_map_to_category revision").lean<any>();
  if (!pending) {
    if (queueDenied) throw queueDenied;
    throw new HttpError(404, "Approval request not found");
  }
  // QA-1977: a HEAD-ONLY request. The head was created when the cost was entered and is already in
  // use, flagged not approved; the cost itself went through cost.post separately. Deciding this
  // request only flips that flag, so remapping (entries already point at the head) and a partial
  // amount (there is no amount) are refused rather than silently ignored.
  const headOnly = pending.action === "costcategory.create" && (pending.payload as any)?.kind === "head-approval";
  const capOnly = pending.action === "costcategory.create" && (pending.payload as any)?.kind === "cap-approval" && (pending.payload as any)?.amount === undefined;
  // QA-1977 5B: for a head sign-off the finance approve grant is the whole rule - the queue right is
  // not needed, and neither is the approver role or a named list (decideApproval honours byGrant
  // only for this same request shape). For EVERY other action nothing changes: the queue right is
  // still required and the money gate below still applies.
  if (queueDenied && !((headOnly || capOnly) && await hasFinanceApprove(user))) throw queueDenied;
  if (headOnly || MONEY_ACTIONS.has(pending.action)) await requireFinance(user, "approve");
  // QA-2958: `approved_amount` that is PRESENT but is not a finite positive number is refused, never read
  // as "no amount". A browser that cannot parse the approver's text ("3,000") serialises NaN as `null`,
  // and treating `null` as absent approved the FULL requested amount. Absent (undefined) keeps its meaning,
  // and "" stays absent for the one legacy caller shape. Placed after the permission gates so a caller who
  // may not decide still gets their 403, not a 400.
  if (approved_amount !== undefined && approved_amount !== "" && !(typeof approved_amount === "number" && Number.isFinite(approved_amount) && approved_amount > 0)) {
    throw new HttpError(400, "Approved amount must be a positive number.");
  }
  // approval-withdraw: a request its raiser took back says so, before any body check can say anything else
  // (the cap-approval and head-approval paths below read their own rows, and would otherwise answer a vaguer 409).
  if (pending.status === "Cancelled") throw new HttpError(409, "Already withdrawn by the person who raised it.");
  await flushPendingFinanceAuditEvents().catch(() => {});
  // The head this request decides: linked to it, or - if the post that created both died before the
  // link was written - still Pending with no link at all (senior review). Never a head another
  // request owns, and never one that is already decided.
  const ownedHeadFilter = (catId: Types.ObjectId, reqId: unknown) => ({
    _id: catId,
    $or: [
      { approval_request: new Types.ObjectId(String(reqId)) },
      { approval_request: { $exists: false }, approval_status: "Pending" },
    ],
  });
  if ((headOnly || capOnly) && map_to_category) {
    throw new HttpError(400, "This head already exists and costs are already filed under it, so it cannot be mapped to another head. Approve it, or reject it and move those costs by hand.");
  }
  if ((headOnly || capOnly) && approved_amount !== undefined && approved_amount !== null && approved_amount !== "") {
    throw new HttpError(400, "approved_amount is only valid while approving a cost entry.");
  }
  const resuming = pending.status === "Applying" && decision === "Approved" && RESUMABLE_COST_ACTIONS.has(pending.action);
  const chosenMap = resuming ? String(pending.decision_map_to_category ?? "") : String(map_to_category ?? "");

  // A finance approver may sanction less than was requested, never more. The original request
  // remains in payload.amount; approved_amount is a separate decision fact. A partial approval
  // without a note would leave the raiser unable to understand the cut, so it is refused here.
  const canPartiallyApprove = pending.action === "cost.post" || pending.action === "costcategory.create";
  let sanctionedAmount: number | undefined = resuming && pending.approved_amount !== undefined
    ? Number(pending.approved_amount) : undefined;
  if (approved_amount !== undefined && approved_amount !== null && approved_amount !== "") {
    if (decision !== "Approved" || !canPartiallyApprove) {
      throw new HttpError(400, "approved_amount is only valid while approving a cost entry.");
    }
    const requested = Number((pending.payload ?? {}).amount);
    sanctionedAmount = Number(approved_amount);
    if (!(sanctionedAmount > 0) || !Number.isFinite(requested) || sanctionedAmount > requested) {
      throw new HttpError(400, "Approved amount must be positive and cannot exceed the requested amount.");
    }
    if (sanctionedAmount < requested && !String(note ?? "").trim()) {
      throw new HttpError(400, "Add a note explaining a partial approval.");
    }
  }

  // QA-1975 (checker, cycle 1) — THE QUEUE COULD HALF-WRITE, AND THE HALF IT WROTE WAS PERMANENT.
  //
  // `decideApproval` saves the request as Approved and only THEN does the replay run. So on a
  // costcategory.create whose payload cannot make a valid CostEntry, the checker measured
  // `headCreated=true entryCreated=false approvalStatus=Approved` — a cost head invented, no ledger
  // row, and a request that can never be decided again because it is no longer Pending.
  //
  // This unit's own manifest says "a queue that half-writes is worse than no queue". That was a
  // specification, and it failed in the one direction I never probed: I checked that NOTHING is
  // written before approval, and never that EVERYTHING is written after it.
  //
  // Validating here rather than making the two writes atomic is the honest fix at this size: the
  // route has no transaction, and a rollback that itself fails would just move the problem. What it
  // does guarantee is that the payload which reaches the replay can produce an entry, so the second
  // write cannot fail on data the first write already committed to.
  const capFilter: Record<string, any> = {};
  if (decision === "Approved" && capOnly) {
    const proposal = pending.payload as any;
    if (!Types.ObjectId.isValid(String(proposal.category)) || !proposal.expected || !proposal.proposed || !Number.isSafeInteger(proposal.expected_revision)) {
      throw new HttpError(409, "This policy proposal is incomplete and cannot be applied. Reject it and request it again.");
    }
    Object.assign(capFilter, {
      _id: new Types.ObjectId(String(proposal.category)),
      pre_approval_proposal: new Types.ObjectId(String(id)),
      ...(proposal.expected_revision === 0
        ? { $or: [{ pre_approval_revision: 0 }, { pre_approval_revision: { $exists: false } }] }
        : { pre_approval_revision: proposal.expected_revision }),
    });
    for (const [k, v] of Object.entries(proposal.expected)) capFilter[k] = k === "pre_approved" && !v ? { $ne: true } : v;
    const current = await CostCategory.collection.findOne({ _id: capFilter._id });
    const alreadyApplied = String(current?.pre_approval_applied_request ?? "") === String(id);
    if (!resuming && !alreadyApplied && !(await CostCategory.collection.findOne(capFilter))) {
      throw new HttpError(409, "The effective policy changed or this proposal lost ownership. Its old snapshot cannot replace the current policy; reject it and request it again.");
    }
  }
  if (decision === "Approved" && pending.action === "cost.post") {
    await assertActiveCostCategory((pending.payload as any)?.category, { requireApproved: true });
  }
  if (decision === "Approved" && pending.action === "costcategory.create" && !headOnly && !capOnly) {
    const pp = (pending.payload ?? {}) as any;
    assertCostEntryValid({ ...pp, amount: sanctionedAmount ?? pp.amount, category: pp.category ?? "pending" }); // Rule 37, before anything is written
    if (pp.payment_mode && !COST_PAYMENT_MODE.includes(pp.payment_mode)) {
      throw new HttpError(400, `This request carries a payment mode this system does not use ("${pp.payment_mode}"). Reject it and ask for it again.`);
    }
    if (chosenMap) {
      // Checked here as well as in the replay, because reaching the replay means the decision is
      // already saved. QA-1980: a deactivated head is not a place to file new money either.
      const target = await assertActiveCostCategory(chosenMap, { requireApproved: true });
      // Umesh, 2026-10-06 ~22:00 ("Others needs a name"): an old parked entry is not filed under the
      // bare Other/Misc head either - map it to a real head, or approve the named one as proposed.
      if (isBareOtherHeadName(target.name)) throw new HttpError(400, OTHER_HEAD_NEEDS_NAME);
    } else if (pp.new_head_parent) {
      const parent = await assertActiveCostCategory(pp.new_head_parent, { requireApproved: true });
      if (parent.parent) throw new HttpError(400, "A subhead must belong directly to a head.");
    }
  }

  // pending-head-cap-bind: Approve on a Pending cost head carries the limit the approver saw. If the
  // head's limit is different now (its creator may edit it while the head is Pending) the decision is
  // refused here, BEFORE decideApproval writes anything. Reject is not gated. The raiser's own attempt
  // and an already-decided request skip this and meet decideApproval's own, more specific refusal.
  // `seenGate.guard` is the head's stored limit at the moment of the compare; the flip below requires it
  // unchanged, so the compare and the Approved write cannot be separated by a creator's edit.
  let seenGate: Awaited<ReturnType<typeof assertSeenHeadCap>> = null;
  if (decision === "Approved" && headOnly && pending.status === "Pending" && String(pending.initiator) !== String(user.id)) {
    seenGate = await assertSeenHeadCap((pending.payload as any)?.category, seen_cap);
  }
  const request = await decideApproval(id, user, decision, note, {
    approvedAmount: sanctionedAmount,
    applying: decision === "Approved" && RESUMABLE_COST_ACTIONS.has(pending.action) && !headOnly,
    ...(map_to_category !== undefined ? { mapToCategory: String(map_to_category ?? "") } : {}),
    byGrant: headOnly || capOnly,
    // -352: a Pending cost can now be edited by its raiser. The checks above read `pending`, so the claim is
    // pinned to the revision they read even when the screen sends nothing; a screen that sends
    // seen_revision (the version the approver looked at) is held to that one.
    ...(pending.status === "Pending" && pending.action === "cost.post"
      ? { seenRevision: seen_revision ?? Number(pending.revision ?? 0) }
      : {}),
  });
  // The REJECT path hands back the same document and was the same leak; masked identically rather
  // than only fixing the branch the review happened to quote.
  if (decision !== "Approved") {
    if (capOnly) await CostCategory.collection.updateOne(
      { _id: new Types.ObjectId(String((request.payload as any).category)), pre_approval_proposal: request._id },
      { $unset: { pre_approval_proposal: 1 }, $set: { updatedAt: new Date() } },
    );
    if (request.action === "cost.post" && (request.payload as any)?.kind === "cost-edit") await CostEntry.collection.updateOne(
      { _id: new Types.ObjectId(String((request.payload as any).cost_entry)), cost_edit_request: request._id },
      { $unset: { cost_edit_request: 1, cost_edit_proposal: 1 } },
    );
    // QA-1977: rejecting a head FLAGS it; it does not delete it. Costs may already be filed under it
    // (cost.post decides those on its own), and removing the head would orphan them. It stays active
    // so those entries still read correctly; an Admin can deactivate it or move its costs by hand.
    if (headOnly) {
      const cat = (request.payload as any)?.category;
      if (cat && Types.ObjectId.isValid(String(cat))) {
        const flagged = await CostCategory.collection.updateOne(
          ownedHeadFilter(new Types.ObjectId(String(cat)), request._id),
          { $set: { approval_status: "Rejected" } },
        );
        if (flagged.modifiedCount) {
          await audit({ entity: "CostCategory", entityId: cat, field: "approval_status", oldValue: "Pending", newValue: "Rejected", actor: user.id });
        }
      }
    }
    await finalizeApprovalDecision(request, user, decision, { approvedAmount: sanctionedAmount });
    const seeMoney = await hasPermission(user, FINANCE_VIEW);
    return NextResponse.json({ item: maskApprovalMoney(request.toObject ? request.toObject() : request, seeMoney), applied: false });
  }
  if (decision === "Approved" && pending.action === "cost.post") {
    await assertActiveCostCategory((pending.payload as any)?.category);
  }

  const p = (request.payload ?? {}) as any;
  let effectApplied = false;
  // Only populated when THIS request owns an inactive staged head. A replay failure may reopen the
  // request only after its own deterministic cost has been cancelled and this exact unpublished
  // head has been conditionally removed.
  let stagedCategory: { id: Types.ObjectId; name: string; costId: Types.ObjectId; published: boolean } | null = null;
  let appliedCostId: Types.ObjectId | null = null;
  // Raw fixture markers are bounded and usable only by an isolated CI database on loopback.
  // No request-body marker can enable them or select a different production behavior.
  const capTest = capOnly && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")
    && ["localhost", "127.0.0.1", "[::1]"].includes(req.nextUrl.hostname);
  try {
    switch (request.action) {
    case "location.close":
    case "location.stop":
      await Location.findByIdAndUpdate(request.entity_id, {
        operational_status: request.action === "location.close" ? "Closed" : "Stopped",
        status_reason: p.reason, status_changed_on: new Date(),
      });
      effectApplied = true;
      break;
    // QA-2492: transitionBatch now audits its own status change, so these two finally leave a trail -
    // this whole file used to grep ZERO for entity: "Batch", on success and on failure alike. But the
    // audit can only name whoever it is HANDED, and neither call forwarded one, so an approval-driven
    // cancel or complete would have recorded actor_type SYSTEM. That is true about what transitionBatch
    // knows and WEAKER THAN WHAT HAPPENED: there is a human here, the approver, sitting in `user` since
    // line 16. "A batch was cancelled by the system" and "Karunn approved the cancellation" are not the
    // same sentence, and the second one is the entire reason this row exists.
    case "batch.cancel":
      await transitionBatch(String(request.entity_id), "Cancelled", { isAdmin: true, reason: p.reason, actor: user.id });
      effectApplied = true;
      break;
    case "batch.complete":
      await transitionBatch(String(request.entity_id), "Completed", { isAdmin: true, actor: user.id });
      effectApplied = true;
      break;
    case "invoice.raise":
    case "invoice.paid":
      await updateInvoiceChecked(String(request.entity_id), p);
      effectApplied = true;
      break;
    case "location.edit": {
      // R-F: apply the SPOC's parked suggestion. The fixed ten are stripped again here —
      // the park-side check is the UX, this is the guarantee.
      const FIXED = ["code", "external_id", "name", "city", "state", "district", "operating_partner", "tc_id", "tc_password", "tc_status", "approval_status", "operational_status"]; // QA-089: sheet-truth complete
      if (p.patch) {
        const patch = { ...p.patch };
        for (const f of FIXED) delete patch[f];
        if (Object.keys(patch).length) {
          // QA-621 cycle 4 / QA-1502 cycle 6: a parked SPOC/Principal/Cluster-Head name change
          // lands HERE, via findByIdAndUpdate rather than crud.ts's beforeUpdate — its own,
          // separate write path, which used to mean its own copy of the generation bump. The
          // query middleware on LocationSchema (models/index.ts) now does it for every Mongoose
          // write, and it still compares against whatever the slot's occupant is RIGHT NOW rather
          // than what it was when the suggestion was typed, which may be stale by approval time.
          await Location.findByIdAndUpdate(request.entity_id, patch);
        }
      }
      if (p.target?.program) {
        await LocationTarget.findOneAndUpdate(
          { location: request.entity_id, program: p.target.program },
          { $set: p.target.set ?? {} },
          { upsert: true, new: true },
        );
      }
      // QA-075: a SPOC's classroom/lab suggestion — the Room is created only on approval.
      if (p.room?.name && p.room?.type) {
        await Room.create({ location: request.entity_id, name: p.room.name, type: p.room.type, capacity: p.room.capacity, active: true });
      }
      effectApplied = true;
      break;
    }
    case "costcategory.create": {
      if (capOnly) {
        if (capTest && p._test_cap_pause_before_apply === true) {
          await ApprovalRequest.collection.updateOne({ _id: request._id }, { $set: { "payload._test_cap_reached_before_apply": true } });
          let released = false;
          for (let attempt = 0; attempt < 200; attempt++) {
            const marker = await ApprovalRequest.collection.findOne({ _id: request._id }, { projection: { "payload._test_cap_release_before_apply": 1 } });
            if (marker?.payload?._test_cap_release_before_apply === true) { released = true; break; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          if (!released) throw new HttpError(409, "CI cap before-apply barrier timed out.");
        }
        if (capTest && p._test_cap_fail_before_apply === true) throw new HttpError(409, "CI cap apply interrupted before policy write.");
        const current = await CostCategory.collection.findOne({ _id: capFilter._id });
        if (String(current?.pre_approval_applied_request ?? "") !== String(request._id)) {
          const changed = await CostCategory.collection.updateOne(capFilter, {
            $set: { ...p.proposed, pre_approval_revision: p.expected_revision + 1, pre_approval_applied_request: request._id, updatedAt: new Date() },
          });
          if (changed.modifiedCount !== 1) throw new HttpError(409, "The policy changed while this proposal was applying; no stale policy was written.");
        }
        effectApplied = true;
        if (capTest && p._test_cap_pause_after_apply === true) {
          await ApprovalRequest.collection.updateOne({ _id: request._id }, { $set: { "payload._test_cap_reached_after_apply": true } });
          let released = false;
          for (let attempt = 0; attempt < 200; attempt++) {
            const marker = await ApprovalRequest.collection.findOne({ _id: request._id }, { projection: { "payload._test_cap_release_after_apply": 1 } });
            if (marker?.payload?._test_cap_release_after_apply === true) { released = true; break; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          if (!released) throw new HttpError(409, "CI cap after-apply barrier timed out.");
        }
        break;
      }
      if (headOnly) {
        // QA-1977: sign-off of a head that already exists. Only the head THIS request owns is flipped.
        const cat = p.category && Types.ObjectId.isValid(String(p.category)) ? new Types.ObjectId(String(p.category)) : null;
        // pending-head-cap-bind test hook (CI database on loopback only, same gate as the cap barriers
        // above): hold the replay between the compare and the flip so a test can edit the limit there.
        const headTest = /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")
          && ["localhost", "127.0.0.1", "[::1]"].includes(req.nextUrl.hostname);
        if (headTest && p._test_head_pause_before_flip === true) {
          await ApprovalRequest.collection.updateOne({ _id: request._id }, { $set: { "payload._test_head_reached_before_flip": true } });
          let released = false;
          for (let attempt = 0; attempt < 200; attempt++) {
            const marker = await ApprovalRequest.collection.findOne({ _id: request._id }, { projection: { "payload._test_head_release_before_flip": 1 } });
            if (marker?.payload?._test_head_release_before_flip === true) { released = true; break; }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          if (!released) throw new HttpError(409, "CI head before-flip barrier timed out.");
        }
        const flipped = cat ? await CostCategory.collection.updateOne(
          { ...ownedHeadFilter(cat, request._id), ...(seenGate?.guard ?? {}) },
          { $set: { approval_status: "Approved", approval_request: new Types.ObjectId(String(request._id)) } },
        ) : { matchedCount: 0 };
        if (!flipped.matchedCount) {
          // Nothing matched: either the head is gone, or its limit moved after the compare passed.
          const now = cat && seenGate ? await CostCategory.collection.findOne(ownedHeadFilter(cat, request._id)) : null;
          if (now && seenGate) throw headLimitChanged(seenGate.seen, headLimitOf(now as any));
          throw new HttpError(409, "The cost head this request was about no longer exists, so there is nothing to approve.");
        }
        await audit({ entity: "CostCategory", entityId: cat, field: "approval_status", oldValue: "Pending", newValue: "Approved", actor: user.id });
        effectApplied = true;
        break;
      }
      // The WHOLE cost entry parked, not just the taxonomy request (Umesh, D8): nothing reaches the
      // ledger until somebody has decided where it belongs. So this replay does both writes, in the
      // order that makes the second possible.
      let categoryId = chosenMap;
      if (categoryId) {
        await assertActiveCostCategory(categoryId, { requireApproved: true });
      } else {
        const name = String(p.new_subhead ?? "").trim();
        if (!name) throw new HttpError(400, "This request names no new head, and no existing head was chosen to file it under.");
        const requestId = new Types.ObjectId(String(request._id));
        const parent = p.new_head_parent ? new Types.ObjectId(String(p.new_head_parent)) : undefined;
        if (parent) {
          const approvedParent = await assertActiveCostCategory(parent, { requireApproved: true });
          if (approvedParent.parent) throw new HttpError(400, "A subhead must belong directly to a head.");
        }
        const expectedHead = {
          _id: requestId, name, active: false,
          staged_by_approval: requestId,
          ...(parent ? { parent } : {}),
        };
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const sameName = { name: { $regex: `^${escaped}$`, $options: "i" } };
        let existing: any = await CostCategory.collection.findOne({ _id: requestId });
        if (existing && (existing.name !== name || String(existing.parent ?? "") !== String(parent ?? ""))) {
          throw new HttpError(409, "This approval's deterministic cost-head id is occupied by foreign data. It remains Applying for reconciliation.");
        }
        if (!existing) existing = await CostCategory.collection.findOne(sameName);
        if (!existing) {
          try {
            const now = new Date();
            await CostCategory.collection.insertOne({ ...expectedHead, createdAt: now, updatedAt: now });
            existing = expectedHead;
          } catch (createError) {
            // Either our insert was acknowledged ambiguously or a same-name writer won. Only our
            // exact inactive row is resumable; an independently published head may be reused.
            existing = await CostCategory.collection.findOne({ _id: requestId })
              ?? await CostCategory.collection.findOne(sameName);
            if (!existing) throw createError;
          }
        }
        const ownsInactive = String(existing._id) === String(requestId)
          && existing.active === false
          && String(existing.staged_by_approval) === String(requestId)
          && String(existing.parent ?? "") === String(parent ?? "");
        const ownsPublished = String(existing._id) === String(requestId)
          && existing.active === true
          && !existing.staged_by_approval
          && String(existing.parent ?? "") === String(parent ?? "");
        if (ownsInactive || ownsPublished) {
          categoryId = String(requestId);
          stagedCategory = { id: requestId, name, costId: requestId, published: ownsPublished };
        } else if (existing.active !== false && !existing.staged_by_approval) {
          await assertActiveCostCategory(existing._id, { requireApproved: true });
          categoryId = String(existing._id);
        } else {
          throw new HttpError(409, `"${name}" is inactive or currently staged by another approval. This request remains claimed for reconciliation.`);
        }
        if (stagedCategory && !stagedCategory.published && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) {
          if (Number(p._test_pause_after_head_ms) > 0) {
            await new Promise((resolve) => setTimeout(resolve, Number(p._test_pause_after_head_ms)));
          }
          if (p._test_fail_after_head === true) {
            throw new Error("test-only failure after staged cost head creation");
          }
        }
      }
      const approvedAmount = Number(request.approved_amount ?? p.amount);
      await assertCostEntryValid({ ...p, amount: approvedAmount, category: categoryId });
      const costId = new Types.ObjectId(String(request._id));
      const costEvents = [
        ...(stagedCategory ? [financeAuditEvent(`category:${stagedCategory.id}:created`, {
          entity: "CostCategory", entity_id: stagedCategory.id, field: "created",
          new_value: `"${stagedCategory.name}" created by approving ${request.initiator}'s cost entry`,
          actor: new Types.ObjectId(String(request.decided_by)),
        })] : []),
        financeAuditEvent(`cost:${costId}:created`, {
          entity: "CostEntry", entity_id: costId,
          new_value: chosenMap ? "created (filed under an existing head by the approver)" : "created (new head approved)",
          actor: new Types.ObjectId(String(request.decided_by)),
        }),
      ];
      const entryDraft = {
        _id: costId,
        entry_date: new Date(p.entry_date ?? request.createdAt),
        location: p.location ? new Types.ObjectId(String(p.location)) : undefined,
        batch: p.batch ? new Types.ObjectId(String(p.batch)) : undefined,
        trainer: p.trainer ? new Types.ObjectId(String(p.trainer)) : undefined,
        category: new Types.ObjectId(categoryId), amount: approvedAmount, requested_amount: Number(p.amount),
        approval_request: new Types.ObjectId(String(request._id)), payment_status: "Payment Pending", note: p.note,
        vendor_payee: p.vendor_payee || undefined,
        voucher_no: p.voucher_no || undefined,
        payment_mode: p.payment_mode || undefined,
        // -353: the bill travels to the ledger in BOTH replay sites (here and the plain cost.post one below).
        ...(Array.isArray(p.bill_files) && p.bill_files.length ? { bill_files: p.bill_files.map(String) } : {}),
        // #10: who spent it, as checked when the request was raised (a pre-#10 request has neither).
        ...(p.spent_by && Types.ObjectId.isValid(String(p.spent_by)) ? { spent_by: new Types.ObjectId(String(p.spent_by)) } : {}),
        ...(p.spent_by_name ? { spent_by_name: String(p.spent_by_name) } : {}),
        pre_approved_applied: false,
        reservation_state: stagedCategory ? "Pending" : "Applied",
        ...(stagedCategory ? { reservation_kind: "ApprovalHead" } : {}),
        _audit_events: costEvents,
        entered_by: new Types.ObjectId(String(request.initiator)),
      };
      const entry = await createBatchScopedCostEntryIdempotently(entryDraft, {
        simulateAmbiguousAfterCreate: p._test_ambiguous_after_create === true
          && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? ""),
        ...(stagedCategory ? { acceptedReservationStates: ["Pending", "Applied"] } : {}),
        ...(p._test_pause_after_cost_create_ms && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")
          ? { pauseAfterCreateMs: Math.min(5_000, Number(p._test_pause_after_cost_create_ms)) }
          : {}),
      });
      if (stagedCategory) {
        if (!stagedCategory.published && p._test_fail_after_cost_before_publish === true
            && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) {
          throw new Error("test-only failure after staged cost creation before head publish");
        }
        if (!stagedCategory.published) {
          const published = await CostCategory.collection.updateOne(
            { _id: stagedCategory.id, active: false, staged_by_approval: request._id },
            { $set: { active: true, updatedAt: new Date() }, $unset: { staged_by_approval: "" } },
          );
          if (published.modifiedCount !== 1) {
            const current = await CostCategory.collection.findOne({ _id: stagedCategory.id }, { projection: { active: 1, staged_by_approval: 1 } });
            if (current?.active !== true || current?.staged_by_approval) {
              throw new Error("The staged cost head could not be published by its owning approval.");
            }
          }
          stagedCategory.published = true;
        }
        if (p._test_fail_after_publish_before_cost_apply === true
            && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) {
          throw new Error("test-only interruption after cost head publish before cost visibility");
        }
        const applied = await CostEntry.collection.updateOne(
          {
            _id: costId,
            approval_request: request._id,
            reservation_kind: "ApprovalHead",
            reservation_state: "Pending",
          },
          { $set: { reservation_state: "Applied", updatedAt: new Date() } },
        );
        if (applied.modifiedCount !== 1) {
          const current = await CostEntry.collection.findOne({ _id: costId }, { projection: { reservation_state: 1 } });
          if (current?.reservation_state !== "Applied") {
            throw new Error("The staged head was published but its associated cost could not be made visible.");
          }
        }
      }
      const visible = await CostEntry.findById(costId);
      if (!visible) throw new Error("The approved cost was not visible after replay.");
      appliedCostId = costId;
      effectApplied = true;
      if (p._test_fail_after_cost_applied === true
          && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) {
        throw new Error("test-only interruption after cost visibility before approval finalization");
      }
      break;
    }
    case "cost.post": {
      // R-E: the ledger row is written only here — approval IS the write. It belongs to the
      // person who posted it (entered_by = initiator), with the approval trail alongside.
      const approvedAmount = Number(request.approved_amount ?? p.amount);
      await assertCostEntryValid({ ...p, amount: approvedAmount });
      await assertActiveCostCategory(p.category);
      if (p.kind === "cost-edit") {
        // mtg-b3 R10: a creator's edit of an already-approved cost. Same queue, same decision, but the
        // effect is an UPDATE of the existing row (it is not created here). See applyApprovedCostEdit.
        const editedId = await applyApprovedCostEdit(request, approvedAmount, request.decided_by);
        appliedCostId = editedId;
        effectApplied = true;
        break;
      }
      const costId = new Types.ObjectId(String(request._id));
      const cost = await createBatchScopedCostEntryIdempotently({
        _id: costId,
        entry_date: new Date(p.entry_date ?? request.createdAt),
        location: p.location ? new Types.ObjectId(String(p.location)) : undefined,
        batch: p.batch ? new Types.ObjectId(String(p.batch)) : undefined,
        trainer: p.trainer ? new Types.ObjectId(String(p.trainer)) : undefined,
        category: new Types.ObjectId(String(p.category)), amount: approvedAmount, requested_amount: Number(p.amount),
        approval_request: new Types.ObjectId(String(request._id)), payment_status: "Payment Pending", note: p.note,
        entered_by: new Types.ObjectId(String(request.initiator)),
              // QA-1828b: the SECOND place a CostEntry is built. The inbound payload was never filtered
        // (`payload: body` in costs/route.ts), so a new form field reaches the queue for free and is
        // then dropped HERE unless it is named — which would make an entry's contents depend on
        // whether the cost.post rule happened to be enabled. Same fields, same order, deliberately.
        vendor_payee: p.vendor_payee || undefined,
        voucher_no: p.voucher_no || undefined,
        payment_mode: p.payment_mode || undefined,
        // -353: the bill, as the new-head replay above does.
        ...(Array.isArray(p.bill_files) && p.bill_files.length ? { bill_files: p.bill_files.map(String) } : {}),
        // #10: who spent it, as checked when the request was raised (a pre-#10 request has neither).
        ...(p.spent_by && Types.ObjectId.isValid(String(p.spent_by)) ? { spent_by: new Types.ObjectId(String(p.spent_by)) } : {}),
        ...(p.spent_by_name ? { spent_by_name: String(p.spent_by_name) } : {}),
        // An entry that went through the queue was NOT pre-approved - somebody decided it. The basis
        // is still recorded, because it is what they decided against.
        pre_approved_applied: false,
        pre_approved_basis: p._pre_approved_basis || undefined,
        reservation_state: "Applied",
        _audit_events: [financeAuditEvent(`cost:${costId}:created`, {
          entity: "CostEntry", entity_id: costId, new_value: `created via approval ${request._id}`,
          actor: new Types.ObjectId(String(request.decided_by)),
        })],
      }, {
        simulateAmbiguousAfterCreate: p._test_ambiguous_after_create === true
          && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? ""),
        ...(p._test_pause_after_cost_create_ms && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")
          ? { pauseAfterCreateMs: Math.min(5_000, Number(p._test_pause_after_cost_create_ms)) }
          : {}),
      });
      appliedCostId = costId;
      effectApplied = true;
      if (p._test_fail_after_cost_applied === true
          && /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) {
        throw new Error("test-only interruption after cost visibility before approval finalization");
      }
      break;
    }
    default:
      throw new HttpError(400, "Approved request has no replay handler: " + request.action);
    }
  } catch (error) {
    if (capOnly) {
      // The policy category is payload.category, never the request's deterministic cost/head id.
      // Reading a receipt cannot stop another apply. Unsetting OUR proposal owner competes with
      // the exact same category CAS as apply, and is required before this claim can reopen.
      const categoryId = Types.ObjectId.isValid(String(p.category)) ? new Types.ObjectId(String(p.category)) : null;
      if (!categoryId || effectApplied) throw error;
      const beforeFence = await CostCategory.collection.findOne({ _id: categoryId });
      if (!beforeFence || String(beforeFence.pre_approval_applied_request ?? "") === String(request._id)) throw error;
      if (capTest && p._test_cap_pause_before_fence === true) {
        await ApprovalRequest.collection.updateOne({ _id: request._id }, { $set: { "payload._test_cap_reached_before_fence": true } });
        let released = false;
        for (let attempt = 0; attempt < 200; attempt++) {
          const marker = await ApprovalRequest.collection.findOne({ _id: request._id }, { projection: { "payload._test_cap_release_before_fence": 1 } });
          if (marker?.payload?._test_cap_release_before_fence === true) { released = true; break; }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (!released) throw error;
      }
      await CostCategory.collection.updateOne(
        { _id: categoryId, pre_approval_proposal: request._id, pre_approval_applied_request: { $ne: request._id } },
        { $unset: { pre_approval_proposal: 1 }, $set: { updatedAt: new Date() } },
      );
      const afterFence = await CostCategory.collection.findOne({ _id: categoryId });
      if (!afterFence || afterFence.pre_approval_proposal
          || String(afterFence.pre_approval_applied_request ?? "") === String(request._id)) throw error;
      if (capTest && p._test_cap_pause_after_fence === true) {
        await ApprovalRequest.collection.updateOne({ _id: request._id }, { $set: { "payload._test_cap_reached_after_fence": true } });
        let released = false;
        for (let attempt = 0; attempt < 200; attempt++) {
          const marker = await ApprovalRequest.collection.findOne({ _id: request._id }, { projection: { "payload._test_cap_release_after_fence": 1 } });
          if (marker?.payload?._test_cap_release_after_fence === true) { released = true; break; }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (!released) throw error;
      }
      if (capTest && p._test_cap_fail_after_fence === true) throw error;
      await rollbackApprovalDecision(request);
      throw error;
    }
    // A batch cascade may have deleted this Applying request between its final cost fence and this
    // catch.  It is not a replay failure to reopen: the durable batch deletion won, so preserve the
    // 409 and make an exact best-effort cleanup rather than turning the correct no-orphan outcome
    // into a misleading rollback 500.
    const replayBatchId = p.batch && Types.ObjectId.isValid(String(p.batch))
      ? new Types.ObjectId(String(p.batch)) : null;
    if (replayBatchId) {
      const liveBatch = await Batch.collection.findOne(
        { _id: replayBatchId, deletion_state: { $exists: false } }, { projection: { _id: 1 } },
      );
      if (!liveBatch) {
        // A batch cascade owns the associated CostEntry and ApprovalRequest, but it cannot know
        // that this in-flight replay also owns an unpublished taxonomy row.  Compensate only the
        // exact inactive head before claiming the no-orphan outcome.  A published, foreign, or
        // changed row is deliberately fail-closed: deleting the request in that state would hide
        // a taxonomy effect that may already be visible.
        if (request.action === "costcategory.create") {
          const expectedName = String(p.new_subhead ?? "").trim();
          const expectedParent = p.new_head_parent ? String(p.new_head_parent) : null;
          const rawHead: any = await CostCategory.collection.findOne({ _id: request._id });
          if (rawHead) {
            const ownsInactiveHead = rawHead.active === false
              && String(rawHead.staged_by_approval) === String(request._id)
              && rawHead.name === expectedName
              && (expectedParent === null ? rawHead.parent === undefined : String(rawHead.parent) === expectedParent);
            if (!ownsInactiveHead) {
              throw new HttpError(409, "This batch was deleted while its approval replay held a cost head that is no longer safely compensable. The surviving row needs reconciliation.");
            }
            const removedHead = await CostCategory.collection.deleteOne({
              _id: request._id,
              active: false,
              staged_by_approval: request._id,
              name: rawHead.name,
              ...(rawHead.parent !== undefined ? { parent: rawHead.parent } : { parent: { $exists: false } }),
            });
            const headStillThere = await CostCategory.collection.findOne({ _id: request._id }, { projection: { _id: 1 } });
            if (removedHead.deletedCount !== 1 || headStillThere) {
              throw new HttpError(409, "This batch was deleted while its approval replay held a cost head that could not be proven compensated. The surviving row needs reconciliation.");
            }
          }
        }
        await ApprovalRequest.collection.deleteOne({ _id: request._id, batch: replayBatchId });
        if (error instanceof HttpError) throw error;
        throw new HttpError(409, "This batch began deletion while its approval was being applied. Nothing was left pending.");
      }
    }
    const deterministicId = new Types.ObjectId(String(request._id));
    const rawCost: any = RESUMABLE_COST_ACTIONS.has(request.action)
      ? await CostEntry.collection.findOne({ _id: deterministicId }) : null;
    const ownedCost = !rawCost || String(rawCost.approval_request) === String(request._id);
    const rawHead: any = request.action === "costcategory.create"
      ? await CostCategory.collection.findOne({ _id: deterministicId }) : null;
    const expectedParent = p.new_head_parent ? String(p.new_head_parent) : "";
    const ownedPublishedHead = !!rawHead && rawHead.active === true && !rawHead.staged_by_approval
      && rawHead.name === String(p.new_subhead ?? "").trim()
      && String(rawHead.parent ?? "") === expectedParent;
    const ownedInactiveHead = !!rawHead && rawHead.active === false
      && String(rawHead.staged_by_approval) === String(request._id)
      && rawHead.name === String(p.new_subhead ?? "").trim()
      && String(rawHead.parent ?? "") === expectedParent;
    const foreignHead = !!rawHead && !ownedPublishedHead && !ownedInactiveHead;

    // Once any owned liability or published taxonomy is visible the only safe direction is
    // forward. Leave the durable claim Applying; the default queue shows it and a retry resumes
    // from these exact rows. Foreign deterministic-id data is also fail-closed: never delete or
    // reinterpret somebody else's record merely to make our request look retryable.
    if (effectApplied || rawCost?.reservation_state === "Applied" || ownedPublishedHead || foreignHead || !ownedCost) {
      throw error;
    }

    if (stagedCategory) {
        // Compensate the deterministic associated cost first. Only our own Pending row may become
        // Cancelled; Applied or foreign data means the effect may be visible, so fail closed. Once
        // cancellation is proven, remove that exact hidden row so reopening the request can reuse
        // its deterministic id instead of being permanently poisoned by its own tombstone.
        const cost = await CostEntry.collection.findOne({ _id: stagedCategory.costId });
        if (cost) {
          const cancelled = await CostEntry.collection.updateOne(
            {
              _id: stagedCategory.costId,
              approval_request: request._id,
              category: stagedCategory.id,
              reservation_kind: "ApprovalHead",
              reservation_state: "Pending",
            },
            { $set: { reservation_state: "Cancelled", reservation_cancel_reason: "approval replay failed", updatedAt: new Date() } },
          );
          const after = await CostEntry.collection.findOne({ _id: stagedCategory.costId }, { projection: { reservation_state: 1 } });
          if (cancelled.modifiedCount !== 1 && after?.reservation_state !== "Cancelled") {
            throw new HttpError(500, `Approval apply failed after staging "${stagedCategory.name}", but its associated cost could not be safely cancelled. The request remains claimed for manual reconciliation.`);
          }
          const removedCost = await CostEntry.collection.deleteOne({
            _id: stagedCategory.costId,
            approval_request: request._id,
            category: stagedCategory.id,
            reservation_kind: "ApprovalHead",
            reservation_state: "Cancelled",
          });
          const costStillThere = await CostEntry.collection.findOne(
            { _id: stagedCategory.costId },
            { projection: { reservation_state: 1 } },
          );
          if (removedCost.deletedCount !== 1 || costStillThere) {
            throw new HttpError(500, `Approval apply failed after staging "${stagedCategory.name}", but removal of its cancelled associated cost could not be proven. The request remains claimed for manual reconciliation.`);
          }
        }
        const removed = await CostCategory.collection.deleteOne({
          _id: stagedCategory.id,
          name: stagedCategory.name,
          active: false,
          staged_by_approval: request._id,
        });
        const stillThere = await CostCategory.collection.findOne({ _id: stagedCategory.id }, { projection: { active: 1, staged_by_approval: 1 } });
        if (removed.deletedCount !== 1 || stillThere) {
          throw new HttpError(500, `Approval apply failed after staging "${stagedCategory.name}" and safe compensation could not be proven. The request remains claimed for manual reconciliation; it was not reopened for replay.`);
        }
    }
    try {
      await rollbackApprovalDecision(request);
    } catch (rollbackError) {
      const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
      throw new HttpError(500, `Approval apply failed and its claim could not be released safely: ${detail}`);
    }
    throw error;
  }
  const isTestDb = /^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "");
  const auditFailure = isTestDb && p._test_fail_audit_before_insert === true
    ? "before" as const
    : isTestDb && p._test_fail_audit_after_insert === true ? "after" as const : undefined;
  if (appliedCostId) {
    await settleFinanceAuditEvents({ costIds: [appliedCostId], failure: auditFailure }).catch(() => {});
  }
  const finalized = await finalizeApprovalDecision(request, user, decision, { approvedAmount: sanctionedAmount });
  if (capOnly) {
    await CostCategory.collection.updateOne(
      { _id: capFilter._id, pre_approval_proposal: request._id, pre_approval_applied_request: request._id },
      { $unset: { pre_approval_proposal: 1 } },
    );
  }
  // Senior review of cycles 2-4: this handed back the RAW request — full `payload` (amount,
  // invoice_no) and the original summary — to whoever decided it. The door here is
  // `approvals.decide`, not `finance.view`, and `decideApproval` admits anyone whose role matches
  // the rule's `approver_role` (default "Admin"). So the sibling GET was masked in cycle 4 and the
  // decide response, one file away, handed the same figure over the instant the button was pressed.
  const canSeeMoney = await hasPermission(user, FINANCE_VIEW);
  return NextResponse.json({ item: maskApprovalMoney(finalized.toObject ? finalized.toObject() : finalized, canSeeMoney), applied: true });
});
