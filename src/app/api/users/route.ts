import { centerManagerScopeError } from "@/lib/roles";
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, requireRole, HttpError, readJson } from "@/lib/authz";
import { requirePerm, requireView } from "@/lib/permissions";
import { AuditLog, User } from "@/models";
import { linkTrainerLoginByEmail, centerManagerUnknownCentre, assertDigestDay, istStart, istEnd } from "@/lib/rules"; // QA-1578: one email-link rule, two callers
import { audit } from "@/lib/audit";
import { emailError, canonicalPhone, phoneError } from "@/lib/validate";
import { renderMail, sendMail, staffSignInUrl } from "@/lib/mailer";

export const GET = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  // #10 (Shubhi ma'am 7 Dec; Umesh 8 Dec): the cost forms' "Spent by" picker. Whoever may enter a cost (costs.manage)
  // gets the ACTIVE users' names and ids - nothing else (no email, role, scope, login time) - plus their own id, so
  // the form can pre-fill "Spent by" with the person entering. The full list below stays users.manage.
  if (req.nextUrl.searchParams.get("names") === "1") {
    await requirePerm(user, "costs.manage");
    const people = await User.find({ active: { $ne: false } }).select("name").sort({ name: 1 }).lean<any[]>();
    return NextResponse.json({ items: people.map((u) => ({ _id: String(u._id), name: String(u.name ?? "") })), me: String(user.id) });
  }
  await requireView(user, "users.manage"); // QA-025 P3: reading the user list = view level
  // last_login_at is part of the activity tracker, which is Admin-only (below), so other viewers do not get it.
  const items = await User.find({}, user.role === "Admin" ? "-password_hash" : "-password_hash -last_login_at").populate("location_scope", "name code").lean();
  // Activity tracker (Karunn sir, 2026-11-02): ?activity=YYYY-MM-DD adds, per account, that IST day's sign-ins and
  // the work they did (AuditLog rows by actor, grouped by what was touched). ADMIN-ONLY, the same rule as
  // audit/by-user (QA-137): a person's trail spans every centre, so a scoped role must not read it through here.
  const day = req.nextUrl.searchParams.get("activity");
  if (!day) return NextResponse.json({ items });
  if (user.role !== "Admin") throw new HttpError(403, "Only an Admin may read the activity of every account.");
  assertDigestDay(day);
  const rows = await AuditLog.aggregate([
    { $match: { actor: { $ne: null }, created_at: { $gte: istStart(day), $lte: istEnd(day) } } },
    { $group: {
      _id: { actor: "$actor", login: { $and: [{ $eq: ["$entity", "User"] }, { $eq: ["$field", "login"] }] }, entity: "$entity" },
      n: { $sum: 1 }, first: { $min: "$created_at" }, last: { $max: "$created_at" },
    } },
  ]);
  const by: Record<string, { logins: number; first_login: Date | null; last_login: Date | null; actions: number; first_action: Date | null; last_action: Date | null; touched: Record<string, number> }> = {};
  for (const r of rows) {
    const k = String(r._id.actor);
    const a = (by[k] ??= { logins: 0, first_login: null, last_login: null, actions: 0, first_action: null, last_action: null, touched: {} });
    if (r._id.login) {
      a.logins += r.n;
      a.first_login = !a.first_login || r.first < a.first_login ? r.first : a.first_login;
      a.last_login = !a.last_login || r.last > a.last_login ? r.last : a.last_login;
    } else {
      a.actions += r.n;
      a.touched[r._id.entity] = (a.touched[r._id.entity] ?? 0) + r.n;
      a.first_action = !a.first_action || r.first < a.first_action ? r.first : a.first_action;
      a.last_action = !a.last_action || r.last > a.last_action ? r.last : a.last_action;
    }
  }
  return NextResponse.json({ items, activity: { day, by_user: by } });
});

export const POST = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  await requirePerm(user, "users.manage"); // togglable (2026-08-11)
  requireEdit(user); // Rule 39: a view-only holder of a granted right still may not write
  const body = await readJson(req);
  if (!body.name || !body.email || !body.password || !body.role) {
    throw new HttpError(400, "name, email, password, role are required");
  }
  // QA-2102 (checker, qa-1829b cycle 1): qa-1829b added an 8-character floor to the Admin RESET
  // path (users/[id] PATCH) and to the public reset door, and left CREATE without one - so the
  // weakest password in the system was the one an account STARTS with, which is exactly the one
  // handed over out-of-band. The asymmetry was undeclared, which is the half that makes it a
  // finding rather than a choice.
  if (String(body.password).length < 8) {
    throw new HttpError(400, "A password must be at least 8 characters.");
  }
  // Security review 2026-08-11: users.manage is grantable — creating an Admin (or a user
  // with pre-granted special rights) stays an Admin-only act.
  // 2026-08-12 audit (S1): the guard named only "Admin", so a users.manage holder could mint
  // themselves an Operations account — unscoped, can_edit, and exempt from Rule 39 — which is
  // the same escalation by a different door. Any privileged shape is now Admin-only.
  const elevated = body.role === "Admin" || body.role === "Operations" || body.role === "Center Manager"
    || (body.extra_permissions?.length ?? 0) > 0
    || body.can_edit === true
    || (body.location_scope?.length ?? 0) === 0; // unscoped == sees every centre
  if (elevated && user.role !== "Admin") {
    throw new HttpError(403, "Only an Admin may create Admin/Operations accounts, unscoped accounts, or grant special rights.");
  }
  // Center Manager (2026-10-21): one or more centres, never none - refused before anything is written.
  const scopeErr = centerManagerScopeError(body.role, body.location_scope);
  if (scopeErr) throw new HttpError(400, scopeErr);
  const unknownErr = await centerManagerUnknownCentre(body.role, body.location_scope); // every listed centre must exist
  if (unknownErr) throw new HttpError(400, unknownErr);
  // QA-141 (Umesh): the login identity itself gets format-checked — a mistyped email here is
  // an account nobody can ever mail or reset.
  const eErr = emailError(body.email);
  if (eErr) throw new HttpError(400, eErr);
  if (body.phone) {
    const pErr = phoneError(body.phone, { optional: true });
    if (pErr) throw new HttpError(400, pErr);
    body.phone = canonicalPhone(body.phone)!;
  }
  const doc = await User.create({
    name: body.name, email: body.email, phone: body.phone,
    password_hash: await bcrypt.hash(body.password, 10),
    role: body.role,
    location_scope: body.location_scope ?? [],
    can_edit: body.can_edit ?? false,
    active: body.active ?? true,
    // QA-1211: these two were MISSING from this list, and the way they were missing is the
    // interesting part - the escalation guard eighteen lines up READS `body.extra_permissions` to
    // decide whether the request needs Admin, and then `User.create` threw the value away. The
    // field was checked for danger and then discarded. So an Admin ticking "Special rights" while
    // CREATING a user got 201, a user holding nothing, and no hint that anything had been dropped -
    // while the SAME drawer, on edit, stored them correctly (`users/[id]/route.ts:70` loops over a
    // list containing both). A control that reports success and does nothing is the dead-input class
    // this project has paid for under QA-712, QA-723 and QA-754; this is the same shape with a 201
    // instead of a 403.
    extra_permissions: body.extra_permissions ?? [],
    revoked_permissions: body.revoked_permissions ?? [],
    // 2026-08-14: self-signup is closed, so a known-but-not-yet-cleared person is entered
    // by the Admin as Pending and approved through the same queue as before.
    approval_status: body.approval_status,
    requested_role: body.requested_role,
  });
  await audit({ entity: "User", entityId: doc._id, newValue: "created " + body.email, actor: user.id });
  // QA-149: an Add-User login with role Trainer and a trainer's email IS that trainer's login —
  // link it now so "My batches" works from the first sign-in (the other direction, Add Trainer
  // → Create login, lives on the trainer page).
  // QA-1578 (checker, qa-1575 cycle 1): this used to hold its OWN copy of the email-link query,
  // character for character identical to the one in rules.ts - and when cycle 2 hardened that copy
  // against an ambiguous email, this door went on linking the first arbitrary match. The pin caught
  // it in the same run. Both halves now call the one helper, which refuses to guess when more than
  // one unlinked row shares the email; ARCHITECTURE section 3 is exactly about this.
  if (doc.role === "Trainer") {
    await linkTrainerLoginByEmail(doc._id, String(doc.email));
  }
  // QA-115: welcome mail — NEVER the password (that stays out-of-band with the admin).
  // A Pending-created account is told on APPROVAL instead, not here.
  if (doc.approval_status !== "Pending") {
    const { html, text } = renderMail({
      title: "Your Center ERP account is ready",
      lines: [`Hello ${doc.name},`, `An account (${doc.email}, role ${doc.role}) has been created for you on the Vidysea Center ERP.`, `${user.name} will share your password with you separately.`],
      cta: { label: "Sign in to the ERP", url: staffSignInUrl(String(doc.email)) },
    });
    sendMail({ to: doc.email, subject: "Your Center ERP account is ready", html, text, entity: "User", entity_id: doc._id }).catch(() => {});
  }
  const { password_hash: _ph, ...safe } = doc.toObject();
  return NextResponse.json({ item: safe }, { status: 201 });
});
