import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, HttpError } from "@/lib/authz";
import { requirePerm } from "@/lib/permissions";
import { Trainer } from "@/models";
import { assertTrainerInScope, trainerPaymentTotals } from "@/lib/rules";
import { getDefaults, parsePayTypes } from "@/lib/defaults";
import { audit } from "@/lib/audit";

// trainer-pay #6: remove one wrongly entered payment. The audit row keeps what it was and who removed it.
export const DELETE = apiHandler(async (_req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  await requirePerm(user, "trainers.manage");
  const { id, pid } = await ctx.params;
  await assertTrainerInScope(user, id);
  if (!Types.ObjectId.isValid(pid)) throw new HttpError(404, "Payment not found");
  const t = await Trainer.findById(id);
  if (!t) throw new HttpError(404, "Trainer not found");
  const p = ((t as any).payments ?? []).find((x: any) => String(x._id) === pid);
  if (!p) throw new HttpError(404, "Payment not found");
  const was = { type: p.type, amount: p.amount, paid_on: p.paid_on ? new Date(p.paid_on).toISOString().slice(0, 10) : null, paid_by: p.paid_by, mode: p.mode, reference: p.reference ?? null, source: p.source };
  (t as any).payments.pull({ _id: p._id });
  await t.save();
  await audit({ entity: "Trainer", entityId: t._id, field: "payment_removed", oldValue: was, newValue: null, actor: user.id });
  const types = parsePayTypes((await getDefaults()).trainer_pay_types).types;
  const item = t.toObject();
  return NextResponse.json({ item: { ...item, payment_totals: trainerPaymentTotals((item as any).payments, types), payment_types: types } });
});
