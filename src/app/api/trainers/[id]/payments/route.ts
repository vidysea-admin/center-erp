import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, readJson, HttpError } from "@/lib/authz";
import { requirePerm } from "@/lib/permissions";
import { Trainer } from "@/models";
import { assertTrainerInScope, trainerPaymentKey, trainerPaymentTotals, validateTrainerPayment } from "@/lib/rules";
import { getDefaults, parsePayTypes } from "@/lib/defaults";
import { audit } from "@/lib/audit";

// trainer-pay #6 (goal-00, 2026-12-09): record one payment of one of the three configured types on a trainer.
// Same right and scope as editing the trainer (trainers.manage, Rule 38). A record on the trainer, not a cost entry.
export const POST = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  await requirePerm(user, "trainers.manage");
  const { id } = await ctx.params;
  await assertTrainerInScope(user, id);
  const types = parsePayTypes((await getDefaults()).trainer_pay_types).types;
  const clean = validateTrainerPayment(await readJson(req), types);
  const t = await Trainer.findById(id);
  if (!t) throw new HttpError(404, "Trainer not found");
  const key = trainerPaymentKey(clean);
  if (((t as any).payments ?? []).some((p: any) => trainerPaymentKey(p) === key)) {
    throw new HttpError(409, "This payment is already recorded on this trainer (same type, amount, date and reference).");
  }
  (t as any).payments.push({ ...clean, source: "manual", entered_by: user.id, entered_at: new Date() });
  await t.save();
  await audit({ entity: "Trainer", entityId: t._id, field: "payment_added", newValue: { ...clean, paid_on: clean.paid_on.toISOString().slice(0, 10) }, actor: user.id });
  const item = t.toObject();
  return NextResponse.json({ item: { ...item, payment_totals: trainerPaymentTotals((item as any).payments, types), payment_types: types } }, { status: 201 });
});
