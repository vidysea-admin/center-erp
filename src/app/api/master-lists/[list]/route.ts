import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireRole, HttpError, readJson } from "@/lib/authz";
import { hasPermission, FINANCE_VIEW, maskCostCategoryMoneyList, requireFinance, COST_CATEGORY_MONEY_FIELDS, COST_CATEGORY_PREAPPROVAL_FIELDS } from "@/lib/permissions";
import type { SessionUser } from "@/auth";
import { ApprovalRequest, CostCategory, DropReason, FailureReason, JobRole, Location, Mobiliser, MOBILISER_PLACEHOLDER_RATE, Party, Scheme, SCHEME } from "@/models";
import { requireHeadApproval } from "@/lib/approvals";
import { Types } from "mongoose";

const LISTS: Record<string, any> = {
  "cost-categories": CostCategory, "drop-reasons": DropReason, "failure-reasons": FailureReason,
  // QA-118/119 (15/08): job roles and schemes become editable masters. The scheme rows
  // carry hours + money (Manish's data lands here; structure unblocks QA-093).
  "job-roles": JobRole, "schemes": Scheme,
  // #7/#8/#9 (Umesh, 8 Dec): who brings students in, by centre, at a rate per student.
  "mobilisers": Mobiliser,
  // invoice-chain (goal-00 9 Dec): who an invoice is raised to.
  "parties": Party,
};
// Per-list extra writable fields on top of name/active — everything else is dropped.
const EXTRA_FIELDS: Record<string, string[]> = {
  "schemes": ["code", "total_hours", "min_required_hours", "amount_received"],
  "job-roles": ["code"],
  "mobilisers": ["phone", "rate", "locations"],
  "parties": ["gstin", "address"],
  // QA-1828 (CEO): head → subhead → description, with the pre-approval rule on the head.
  "cost-categories": ["code", "parent", "description", "head_type", "budget", "pre_approved", "pre_approved_amount", "pre_approved_basis", "pre_approved_unit", "pre_approved_min_billable"],
};
// Which of those extras are NOT numbers. Everything else in EXTRA_FIELDS is coerced with Number()
// and refused if it is not finite — the original code special-cased the single field named "code",
// which stopped being enough the moment a list had a parent id, a description and a boolean.
const TEXT_FIELDS = new Set(["code", "parent", "description", "head_type", "pre_approved_basis", "pre_approved_unit", "phone", "gstin", "address"]);
const BOOL_FIELDS = new Set(["pre_approved"]);

export const GET = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ list: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  const { list } = await ctx.params;
  const Model = LISTS[list];
  if (!Model) throw new HttpError(404, "Unknown list");
  // Lazy seed: the scheme master mirrors the SCHEME enum so Program.scheme values always
  // have a row to hang their hours on — created once, empty of facts until Admin fills them.
  // QA-131 rider: Admin-only now — a GET that writes must not be reachable by every role.
  if (list === "schemes" && user.role === "Admin" && (await Scheme.countDocuments({})) === 0) {
    await Scheme.insertMany(SCHEME.map((name) => ({ name, active: true }))).catch(() => {});
  }
  // #7/#8/#9: `?location=` is the enrolment dropdown's read - only the ACTIVE mobilisers who serve that
  // centre. The plain read (Admin, Master Lists) lists every row, inactive and other centres included.
  const forLocation = list === "mobilisers" ? String(req.nextUrl.searchParams.get("location") ?? "") : "";
  if (forLocation && !Types.ObjectId.isValid(forLocation)) throw new HttpError(400, "That centre id is not valid.");
  let items = await Model.find(forLocation ? { active: { $ne: false }, locations: new Types.ObjectId(forLocation) } : {}).sort({ name: 1 }).lean();
  // QA-131 (S1, checker 15/08): amount_received is the per-scheme money the client pays —
  // the one field the CEO called admin-only — and this route was handing it to every
  // signed-in role, trainers included. Hours stay readable; the money leaves the payload
  // for everyone but Admin (maskTrainerSecrets pattern: strip on a copy, not a projection,
  // so the Admin path stays a single query).
  if (list === "schemes" && user.role !== "Admin") {
    items = (items as any[]).map(({ amount_received: _a, ...safe }) => safe);
  }
  // QA-1828: the cost-category master carries `budget`, `pre_approved_amount` and a
  // `pre_approved_basis` whose entire content is a money rule. This list must stay readable by every
  // role — the Costs form needs the head and subhead names, and *"cost ki entry apne-apne level ki
  // koi bhi karta hai"* — so the structure travels and the money does not.
  //
  // NOT `user.role !== "Admin"` like the scheme line above it: the CEO's rule is that Admin is
  // precisely the role this must not open for (`NO_ADMIN_BYPASS`), so the test is the GRANT.
  // The rate is what a mobiliser is paid per student: cost information, so it leaves the payload for
  // anyone without finance.view. The names travel, because every enrolment door offers them. (Kept above
  // the cost-categories branch: check-user-copy pins that branch and its return as one shape.)
  if (list === "mobilisers") items = maskMobiliserRate(items as any[], await hasPermission(user, FINANCE_VIEW));
  if (list === "cost-categories") {
    items = maskCostCategoryMoneyList(items as any[], await hasPermission(user, FINANCE_VIEW));
  }
  return NextResponse.json({ items });
});

export const POST = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ list: string }> }) => {
  await dbConnect();
  const user = await requireUser();
  requireRole(user, "Admin"); // Rule 40
  const { list } = await ctx.params;
  const Model = LISTS[list];
  if (!Model) throw new HttpError(404, "Unknown list");
  const body = await readJson(req);
  const name = String(body.name ?? "").trim();
  if (!name) throw new HttpError(400, "name required");
  // F-B17 (2026-08-14): "Trainer Fee" and "Trainer fee" both existed in production and
  // the trainer-fee auto-suggest matched neither reliably. Names are unique per list,
  // case-insensitively — the refusal names the existing entry so the fix is obvious.
  const nameFilter = { name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } };
  const dupe = list === "cost-categories"
    ? await CostCategory.collection.findOne(nameFilter)
    : await Model.findOne(nameFilter).lean();
  if (dupe) throw new HttpError(409, `"${dupe.name}" already exists in this list — names are unique (case-insensitive).`);
  await assertMayWriteCategoryMoney(user, list, body);
  const extras = await coerceExtras(list, body);
  if (list === "cost-categories") return createCostHeadAwaitingApproval(user, name, body, extras);
  // A mobiliser saved with no rate gets the placeholder, marked not confirmed (coerceExtras does the same
  // for a rate that is sent blank).
  if (list === "mobilisers" && extras.rate === undefined) Object.assign(extras, { rate: MOBILISER_PLACEHOLDER_RATE, rate_confirmed: false });
  const item = await Model.create({ name, active: body.active ?? true, ...extras });
  if (list === "mobilisers") return NextResponse.json({ item: maskMobiliserRate([item.toObject()], await hasPermission(user, FINANCE_VIEW))[0] }, { status: 201 });
  return NextResponse.json({ item }, { status: 201 });
});

// #7/#8/#9: strip a mobiliser's rate (and whether it is confirmed) from a copy, for a reader without
// finance.view. Same shape as maskCostCategoryMoneyList: strip on a copy, never a projection.
export function maskMobiliserRate<T extends Record<string, any>>(rows: T[], canSeeMoney: boolean): T[] {
  if (canSeeMoney) return rows;
  return rows.map(({ rate: _r, rate_confirmed: _c, ...safe }) => safe as T);
}

// Umesh, 2026-10-06 ~22:00 ("Admin heads also wait"): a head added on this master list is created
// NOT approved, exactly like one named on the cost form, and gets the same head-approval request
// (lib/approvals.ts requireHeadApproval) - decided by any finance approve holder except this Admin.
// It is usable at once (the same "added now, approved later" shape QA-1977 set for the cost form).
// Heads that already exist carry no flag and read as approved; nothing is migrated.
async function createCostHeadAwaitingApproval(user: SessionUser, name: string, body: any, extras: Record<string, unknown>) {
  const item = await CostCategory.create({ name, active: body.active ?? true, ...extras, approval_status: "Pending" });
  let outcome: Awaited<ReturnType<typeof requireHeadApproval>>;
  try {
    outcome = await requireHeadApproval(user, { id: item._id, name, parent: extras.parent }, "master list");
  } catch (e) {
    // No request means nobody is ever asked about this head, so it must not exist either. Nothing
    // can point at it yet - it was created a moment ago, in this request.
    await ApprovalRequest.deleteOne({ action: "costcategory.create", entity_id: item._id, status: "Pending" }).catch(() => {});
    await CostCategory.collection.deleteOne({ _id: item._id, approval_status: "Pending" }).catch(() => {});
    throw e;
  }
  await CostCategory.collection.updateOne({ _id: item._id }, { $set: { approval_request: outcome.request._id } });
  const linked = await CostCategory.findById(item._id).lean();
  return NextResponse.json({ item: linked ?? item }, { status: 201 });
}

// Masking a field on READ while leaving it writable is half a rule, and the worse half: an Admin
// without the grant could set a budget they are not allowed to see, and never learn what they
// overwrote. So the money fields on this master need `finance.view` to be WRITTEN too — you cannot
// coherently set a figure you may not read back. The rest of the row (name, code, parent,
// description, head type, the pre-approved FLAG) stays writable by any Admin, because that is
// structure and the CEO's rule is about money.
export async function assertMayWriteCategoryMoney(user: SessionUser, list: string, body: Record<string, any>, existing = false) {
  // #7/#8/#9: a mobiliser's rate is money in the same sense - set only by someone who may read it back. A
  // blank rate on a NEW mobiliser (the placeholder) is not a figure anyone chose, so any Admin may leave it
  // blank. On an EXISTING one a blank is a write to money too: it would wipe a confirmed rate back to the
  // placeholder, done by someone who cannot even see the figure (review of -364).
  if (list === "mobilisers") {
    const sent = body.rate !== undefined;
    const blank = body.rate === null || body.rate === "";
    if (sent && (existing || !blank)) await requireFinance(user, "view");
    return;
  }
  if (list !== "cost-categories") return;
  const touchingPreapproval = COST_CATEGORY_PREAPPROVAL_FIELDS.some((f) => body[f] !== undefined);
  if (touchingPreapproval) {
    await requireFinance(user, "approve");
    return;
  }
  const touching = COST_CATEGORY_MONEY_FIELDS.filter((f) => body[f] !== undefined);
  if (!touching.length) return;
  await requireFinance(user, "view");
}

// One place that turns a request body into writable fields for BOTH doors. It used to be inline
// here and again in `[id]/route.ts` — two copies of the same coercion, which is the ARCHITECTURE §3
// fault, and the copies had already started to differ before this change added anything to them.
export async function coerceExtras(list: string, body: Record<string, any>): Promise<Record<string, unknown>> {
  const extras: Record<string, unknown> = {};
  for (const f of EXTRA_FIELDS[list] ?? []) {
    if (body[f] === undefined) continue;
    // An explicitly cleared field must be able to become empty again — a head that stops being
    // pre-approved, a budget that is withdrawn. `undefined` means "not sent"; "" and null mean
    // "cleared", and only the first is skipped.
    if (body[f] === null || body[f] === "") { extras[f] = f === "parent" ? null : f === "locations" ? [] : undefined; continue; }
    if (f === "locations") { extras[f] = await mobiliserCentres(body[f]); continue; }
    if (BOOL_FIELDS.has(f)) { extras[f] = body[f] === true || body[f] === "true"; continue; }
    if (TEXT_FIELDS.has(f)) { extras[f] = String(body[f]).trim(); continue; }
    extras[f] = Number(body[f]);
    if (!Number.isFinite(extras[f] as number)) throw new HttpError(400, `${f} must be a number`);
    // QA-1875 (checker on qa-1828a): consolidating two coercions into one DROPPED a guard the copy
    // it replaced had — `[id]/route.ts`'s NUMERIC branch refuses `n < 0`, and this one did not, so a
    // budget of −50,000 was accepted. That is the specific risk of removing a second copy: the
    // copies are rarely identical, and the one being deleted may be the stricter of the two. Every
    // money figure on a master is non-negative, exactly as `total_hours`, `min_required_hours` and
    // `amount_received` already are in the same family.
    if ((extras[f] as number) < 0) throw new HttpError(400, `${f} must be a non-negative number`);
  }
  // #7/#8/#9: a rate sent blank is the placeholder, not confirmed; a figure typed in is confirmed.
  if (list === "mobilisers" && body.rate !== undefined) {
    Object.assign(extras, extras.rate === undefined
      ? { rate: MOBILISER_PLACEHOLDER_RATE, rate_confirmed: false }
      : { rate_confirmed: true });
  }
  // QA-1828: TWO LEVELS, and the API is where that is true rather than the form. A subhead of a
  // subhead is a taxonomy nobody asked for and a report nobody can read; a category that is its own
  // parent is a cycle that hangs any walk of the tree.
  if (list === "cost-categories" && extras.parent) {
    // Raw read distinguishes an internal staged head from a genuinely missing one. Neither staged
    // nor deactivated taxonomy may accept children through the normal Admin master-list door.
    const parent = await CostCategory.collection.findOne(
      { _id: new Types.ObjectId(String(extras.parent)) },
      { projection: { parent: 1, name: 1, active: 1, staged_by_approval: 1 } },
    );
    if (!parent) throw new HttpError(400, "That head does not exist.");
    if (parent.active === false || parent.staged_by_approval) {
      throw new HttpError(409, `"${parent.name}" is inactive or still being approved, so it cannot receive a subhead.`);
    }
    if (parent.parent) {
      throw new HttpError(400, `"${parent.name}" is itself a subhead — cost heads are two levels deep (head → subhead), so a subhead cannot have children.`);
    }
  }
  return extras;
}

// #7/#8/#9: the centres a mobiliser serves - every id must be a real centre, or the enrolment dropdown
// would offer them nowhere and nobody would know why.
async function mobiliserCentres(raw: unknown): Promise<Types.ObjectId[]> {
  const list = (Array.isArray(raw) ? raw : [raw]).map((v) => String(v ?? "").trim()).filter(Boolean);
  if (list.some((v) => !Types.ObjectId.isValid(v))) throw new HttpError(400, "One of the centres picked for this mobiliser is not a valid centre.");
  const ids = [...new Set(list)].map((v) => new Types.ObjectId(v));
  const found = await Location.countDocuments({ _id: { $in: ids } });
  if (found !== ids.length) throw new HttpError(400, "One of the centres picked for this mobiliser does not exist.");
  return ids;
}
