import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, requireRole, readJson, HttpError } from "@/lib/authz";
import { hasPermission, requirePerm } from "@/lib/permissions";
import { Defaults } from "@/models";
import { getDefaults, parseCheckpoints, parsePayTypes, parseFollowupEmails } from "@/lib/defaults";
import { audit } from "@/lib/audit";
import { FEE_CAPTURE_UI_EXISTS } from "@/lib/fee-capture";
import { parseEntries, resolveRecipients, isDeliverable, validateRecipientList, newTypedAddresses, PROBLEM_USER_GONE } from "@/lib/daily-digest";

export const GET = apiHandler(async () => {
  await dbConnect();
  const user = await requireUser();
  const item = await getDefaults();
  // Defaults are readable by every signed-in user (the batch and candidate screens read tunables from here), but
  // the digest list holds typed outside addresses that receive the full cost report, so it is shown only to a
  // holder of defaults.manage (cycle 2, Umesh 2026-10-07: wanted).
  // alerts: the follow-up recipient list is typed outside addresses too - same rule.
  if (!(await hasPermission(user, "defaults.manage"))) return NextResponse.json({ item: { ...item, digest_recipients: "", followup_alert_emails: "" } });
  return NextResponse.json({ item });
});

export const PUT = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  await requirePerm(user, "defaults.manage"); // togglable (2026-08-11); Admin-only by default (Rule 40)
  requireEdit(user); // Rule 39: can_edit=false is view-only everywhere, including granted rights
  const body = await readJson(req);
  // QA-2793 (S2): Rule 54 refuses enrollment completion on an unpaid fee once this toggle is
  // ON, and its refusal tells the operator to record the payment on the candidate — but no
  // screen in the product can do that (fee-capture UI removed 14 Aug, 231e687). Arming the
  // toggle with nowhere to satisfy it just reproduces that dead-end, so refuse the arm itself
  // and name the surface that would have to exist first.
  //
  // Guarded on the RAW body value, not on `set` after casting: the Defaults schema field is
  // `Boolean`, and Mongoose casts a string like "true" to a real boolean true on write — so a
  // check placed after the $set (or one that only compared `=== true` against something already
  // cast) would let a non-boolean truthy value slip the guard and land as an armed toggle
  // anyway. Any value other than a genuine `true`/`false` is rejected outright before it ever
  // reaches the update, so this guard cannot be bypassed by a type Mongoose would coerce.
  if (body.fee_required_for_enrollment !== undefined && typeof body.fee_required_for_enrollment !== "boolean") {
    throw new HttpError(400, "fee_required_for_enrollment must be a boolean.");
  }
  // mtg-c1 (R4): the digest toggle is a real boolean or nothing, and the recipient list a real string -
  // Mongoose would otherwise coerce "false" to a boolean and an object to a string.
  if (body.digest_only_approval_mails !== undefined && typeof body.digest_only_approval_mails !== "boolean") {
    throw new HttpError(400, "digest_only_approval_mails must be a boolean.");
  }
  if (body.digest_enabled !== undefined && typeof body.digest_enabled !== "boolean") {
    throw new HttpError(400, "digest_enabled must be a boolean.");
  }
  if (body.cost_head_typing !== undefined && typeof body.cost_head_typing !== "boolean") {
    throw new HttpError(400, "cost_head_typing must be a boolean.");
  }
  // trainer-pay #6: exactly three distinct names, stored normalised ("A, B, C")
  if (body.trainer_pay_types !== undefined) {
    if (typeof body.trainer_pay_types !== "string") throw new HttpError(400, "trainer_pay_types must be text: three names separated by commas.");
    const pt = parsePayTypes(body.trainer_pay_types);
    if (pt.problem) throw new HttpError(400, pt.problem);
    body.trainer_pay_types = pt.types.join(", ");
  }
  if (body.fortnight_digest_enabled !== undefined && typeof body.fortnight_digest_enabled !== "boolean") {
    throw new HttpError(400, "fortnight_digest_enabled must be a boolean.");
  }
  // erp06: the Target vs actual checkpoints - real calendar dates only, stored sorted and de-duplicated.
  if (body.report_checkpoints !== undefined) {
    if (typeof body.report_checkpoints !== "string") throw new HttpError(400, "report_checkpoints must be text: dates as YYYY-MM-DD, separated by commas.");
    const ck = parseCheckpoints(body.report_checkpoints);
    if (ck.bad) throw new HttpError(400, `"${ck.bad.slice(0, 40)}" is not a date. Write each checkpoint as YYYY-MM-DD, for example 2026-12-15, separated by commas.`);
    body.report_checkpoints = ck.dates.join(",");
  }
  // erp06-plan: a whole number of days, 0 to 60
  if (body.cert_track_assessment_days !== undefined) {
    const v = body.cert_track_assessment_days;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 60) {
      throw new HttpError(400, "Days from batch end to assessment must be a whole number from 0 to 60.");
    }
  }
  // alerts: switch is a real boolean; days whole numbers 1..365; recipients real addresses, stored "a@x, b@y"
  if (body.followup_alerts_enabled !== undefined && typeof body.followup_alerts_enabled !== "boolean") {
    throw new HttpError(400, "followup_alerts_enabled must be a boolean.");
  }
  for (const [k, label] of [["cert_pending_alert_days", "Certificate pending"], ["invoice_unpaid_alert_days", "Unpaid bill"]] as const) {
    const v = body[k];
    if (v !== undefined && (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 365)) {
      throw new HttpError(400, `${label} days must be a whole number from 1 to 365.`);
    }
  }
  if (body.followup_alert_emails !== undefined) {
    if (typeof body.followup_alert_emails !== "string") throw new HttpError(400, "followup_alert_emails must be text: email addresses separated by commas.");
    const fe = parseFollowupEmails(body.followup_alert_emails);
    if (fe.problem) throw new HttpError(400, fe.problem);
    body.followup_alert_emails = fe.emails.join(", ");
  }
  if (body.digest_recipients !== undefined && typeof body.digest_recipients !== "string") {
    throw new HttpError(400, "digest_recipients must be text: email addresses separated by commas.");
  }
  // The recipient list (cycle 2) is a tagged string: `u:<ERP user id>` entries and typed email addresses. A write that
  // CHANGES the list must be well formed (separator-only, a bad or duplicate address, more than 50 entries, CR/LF or
  // other control characters are all 400) and is stored in its canonical form. A whole-form save that carries the list
  // UNCHANGED is not judged: an old value must not block an unrelated Defaults save.
  // "Digest only" must never leave an approver with neither the mail nor a digest: ON (or a list change while ON)
  // needs at least one DELIVERABLE recipient: an eligible ERP account (active, non-Trainer, mail switch on) or a
  // syntactically valid typed address that is no account (QA-2883, rewritten for the custom list). Judged on the
  // values the document will hold after this write, and the write below is CONDITIONAL on those same stored values
  // (checker A1: two concurrent requests, one switching ON and one emptying the list, each passed alone).
  const touchesDigest = body.digest_only_approval_mails !== undefined || body.digest_recipients !== undefined || body.digest_enabled !== undefined;
  let digestSeen: { on: boolean; list: string; enabled: boolean } | null = null;
  if (touchesDigest) {
    const cur = await getDefaults();
    const curOn = cur.digest_only_approval_mails === true;
    const curList = String(cur.digest_recipients ?? "");
    const curEnabled = cur.digest_enabled !== false;
    digestSeen = { on: curOn, list: curList, enabled: curEnabled };
    const willOn = (body.digest_only_approval_mails ?? curOn) === true;
    // -357: "digest only" folds the cost-approval mails into the digest, so the two cannot be ON and OFF together:
    // the approvals would reach nobody. Judged on the values after this write, under the same compare-and-set.
    const willEnabled = (body.digest_enabled ?? curEnabled) !== false;
    if (willOn && !willEnabled && (body.digest_enabled !== undefined || body.digest_only_approval_mails !== undefined)) {
      // the message names the change that cannot happen: switching OFF a digest that is ON, or turning on "digest only"
      throw new HttpError(400, curEnabled
        ? "The daily digest cannot be switched off while 'Digest only' is on: the cost-approval mails would then reach nobody. Switch 'Digest only' off first."
        : "'Digest only' cannot be switched on while the daily digest is off: the cost-approval mails would then reach nobody. Switch the daily digest on first.");
    }
    const listChanges = body.digest_recipients !== undefined && body.digest_recipients !== curList;
    const toggleChanges = body.digest_only_approval_mails !== undefined && body.digest_only_approval_mails !== curOn;
    let willList = curList;
    if (listChanges) {
      // QA-2923 (S2, Umesh 2026-10-17): ONLY an Admin may add an outside (typed) address. A defaults.manage grantee who is
      // not an Admin may pick existing ERP users (each keeps its own centre scope and finance permission) and may keep or
      // remove what is already stored, but a NEW typed address would receive the money-bearing full report. Refused before
      // anything is judged or written (role is the freshly loaded one, requireUser re-reads it).
      if (user.role !== "Admin" && newTypedAddresses(curList, body.digest_recipients).length) {
        throw new HttpError(403, "Only an Admin can add an outside email address to the daily digest list (a typed address receives the full report, cost figures included). Pick an existing ERP user instead; an address already on the list can be kept or removed.");
      }
      const v = validateRecipientList(String(body.digest_recipients));
      if (!v.ok) throw new HttpError(400, v.error);
      willList = v.canonical;
      body.digest_recipients = v.canonical;
      if ((await resolveRecipients(willList)).some((r) => r.problem === PROBLEM_USER_GONE)) {
        throw new HttpError(400, "One of the picked digest recipients is not an ERP user (the account was removed). Pick the list again.");
      }
    }
    if (willOn && (listChanges || toggleChanges)) {
      if (!parseEntries(willList).length) {
        throw new HttpError(400, "Add at least one digest recipient (an ERP user or an email address) before switching on 'digest only', so the approval mails are replaced by the daily digest and not simply lost.");
      }
      if (!(await resolveRecipients(willList)).some(isDeliverable)) {
        throw new HttpError(400, "None of the digest recipients can receive the digest (Trainer accounts, deactivated accounts and accounts with their mail switched off are not sent it). Add at least one recipient who can, an ERP user or an email address, before switching on 'digest only', so the approval mails are not simply lost.");
      }
    }
  }
  if (body.fee_required_for_enrollment === true && !FEE_CAPTURE_UI_EXISTS) {
    throw new HttpError(409, "Rule 54 (QA-2793): fee_required_for_enrollment cannot be turned on — there is no fee-capture UI on the candidate screen for an operator to record fee_paid_on against. Build that surface first, or leave this switch off.");
  }
  const set: Record<string, unknown> = {};
  for (const f of [
    "batch_size", "duration_days", "buffer_days", "completion_deadline_days", "mobilisation_lead_days",
    "attendance_gap_amber", "attendance_gap_red", "daily_log_edit_window_hours", "max_concurrent_batches",
    "enrollment_threshold_pct", "roster_threshold_pct",
    // 2026-08-11 tunables
    "min_age", "max_age", "training_cooldown_months",
    "lead_enrollment_days", "lead_mobilization_days", "lead_trainer_ready_days", "lead_tot_done_days", "lead_tot_start_days", "lead_trainer_ready_for_tot_days", "lead_trainer_found_days", "lead_trainer_mapped_sidh_days",
    "min_daily_evidence", "sidh_url", "drive_root_url", "snapshot_retention_per_tab",
    // -87 (QA-157): media compression knobs
    "image_max_px", "image_quality", "pdf_compress",
    "video_compress", "video_max_height", "video_bitrate_kbps", "video_audio_kbps",
    // 2026-08-12: scheme timing guidelines + client-contract counting rules (Manish)
    "day_start_time", "day_end_time", "max_session_hours", "max_batches_per_day", "max_daily_hours",
    // QA-104 (15/08): max_upload_mb dropped from the whitelist — the app has no size cap.
    "absent_counts_as_appeared", "dropped_pass_is_billable",
    // 2026-08-13: exam-eligibility attendance floor (Manish: "60 plus hona mandatory hai")
    "min_attendance_pct",
    // R-J (QA-049): unpaid fee blocks enrollment completion only when this is on
    "fee_required_for_enrollment",
    // QA-115 (15/08): admin kill-switch for outbound email
    "email_enabled",
    // mtg-c1 (R4): the daily digest - who gets it, and whether per-approval mails fold into it
    "digest_recipients", "digest_only_approval_mails",
    // -357: on/off for the 22:00 scheduled digest
    "digest_enabled",
    // fixed-heads: may a cost form name a new head (default ON)
    "cost_head_typing",
    // trainer-pay #6: the three trainer payment type names (validated above)
    "trainer_pay_types",
    // fortnight digest: its own on/off (validated above)
    "fortnight_digest_enabled",
    // erp06: Target vs actual checkpoints (validated and normalised above)
    "report_checkpoints", "cert_track_assessment_days",
    // alerts: follow-up rules (validated above)
    "followup_alerts_enabled", "cert_pending_alert_days", "invoice_unpaid_alert_days", "followup_alert_emails",
  ]) {
    if (body[f] !== undefined) set[f] = body[f];
  }
  let doc;
  if (digestSeen) {
    // Compare-and-set: the write lands only if the two digest fields still hold what the checks above judged. A
    // missing field counts as its default (the document may predate the field).
    // (getDefaults() above has already created the singleton, so there is no upsert here.)
    const holds = (f: string, v: unknown, dflt: unknown) => (v === dflt ? { $or: [{ [f]: v }, { [f]: { $exists: false } }] } : { [f]: v });
    doc = await Defaults.findOneAndUpdate(
      { _singleton: "defaults", $and: [holds("digest_only_approval_mails", digestSeen.on, false), holds("digest_recipients", digestSeen.list, ""), holds("digest_enabled", digestSeen.enabled, true)] },
      { $set: set }, { new: true },
    );
    if (!doc) throw new HttpError(409, "The digest settings were changed by someone else while you were saving. Reload the page and save again.");
  } else {
    doc = await Defaults.findOneAndUpdate({ _singleton: "defaults" }, { $set: set }, { upsert: true, new: true });
  }
  await audit({ entity: "Defaults", entityId: doc._id, field: "defaults", newValue: set, actor: user.id });
  return NextResponse.json({ item: doc });
});
