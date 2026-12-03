import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { MailLog, User } from "@/models";
import { getDefaults } from "@/lib/defaults";
import { BASE_PATH } from "@/lib/base-path";

// QA-115 (CEO [19:48] "I didn't get the mail" — 2026-08-15): the product's first real
// outbound-email layer. Pattern ported from pathlynks-self-discovery-quiz (the working
// SES SMTP setup: ap-south-1, port 587, STARTTLS) — WITHOUT its flaws: no open send
// endpoint, no client-built HTML, no per-request transport.
//
// Design rules that must survive future edits:
//  - Credentials come from ENV ONLY (SES_SMTP_*), never from Defaults/DB — the defaults
//    GET is readable by every authenticated user (SEC-01 lesson: creds never where a
//    reader can lift them).
//  - sendMail NEVER throws and never blocks a business action: no creds / toggle off →
//    MailLog "skipped"; SES error → MailLog "failed". Callers fire-and-forget.
//  - Every attempt lands in MailLog — "mail gaya ki nahi?" is answerable from records.

const FROM_NAME = () => process.env.MAIL_FROM_NAME || "Vidysea Center ERP";
const FROM_EMAIL = () => process.env.MAIL_FROM_EMAIL || "product@vidysea.com";

// Staff welcome links must name the account they were issued for. A bare product-root link reuses
// whichever Auth.js session cookie happens to be active in that browser; that made Karunn's
// invitation silently open Umesh's already-signed-in Admin account. `switch=1` tells the public
// login page to clear that browser session before asking for this account's password.
export function staffSignInUrl(email: string): string {
  const qs = new URLSearchParams({ email: String(email ?? "").trim().toLowerCase(), switch: "1" });
  return `https://www.vidysea.com${BASE_PATH}/login?${qs.toString()}`;
}

// QA-129 (-69, "make suppression the DEFAULT, not a flag someone must remember"): a test
// environment is RECOGNISED, not declared. Every wall points the app at a test DB and a
// localhost auth URL — if either shape is present, mail is off no matter what flags exist.
// Production sets neither, so nothing changes there. MAIL_DISABLED stays as an extra
// explicit off-switch; forgetting it can no longer send real mail from a test run.
// -110: exported so the SMS door (lib/sms.ts) suppresses on the SAME structural signal. Two copies
// of "is this a test environment" is how one of them drifts and a wall run texts real students.
export function testEnvironmentShape(): string | null {
  const db = process.env.MONGODB_DB;
  if (db && db !== "center_erp") return `test database (${db})`;
  if ((process.env.AUTH_URL ?? "").includes("localhost")) return "localhost auth URL";
  return null;
}

export function mailConfigured(): boolean {
  if (testEnvironmentShape()) return false; // QA-129: structural, flag-free suppression
  // MAIL_DISABLED=1 is the CI/wall override: PowerShell deletes a variable assigned "",
  // so "blank the creds" cannot be expressed there — an explicit flag can. The e2e wall
  // runs with this set so no test run can ever send real mail (learned the hard way:
  // the first -54 wall mailed the team through the .env.local creds).
  if (process.env.MAIL_DISABLED === "1") return false;
  return !!(process.env.SES_SMTP_USER && process.env.SES_SMTP_PASS);
}

// Module-singleton pooled transport — pathlynks rebuilt one per request; we do not.
let transporter: Transporter | null = null;
export function getTransporter(): Transporter | null {
  if (!mailConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SES_SMTP_HOST || "email-smtp.ap-south-1.amazonaws.com",
      port: parseInt(process.env.SES_SMTP_PORT || "587", 10),
      secure: false, // 587 = STARTTLS, the proven pairing from pathlynks
      auth: { user: process.env.SES_SMTP_USER!, pass: process.env.SES_SMTP_PASS! },
      pool: true, maxConnections: 3,
    });
  }
  return transporter;
}

// A table in a mail (the daily digest, Karunn sir 2026-11-02: "tabular form, text is not understood").
// Cells arrive already worded; `tones` colours a +/- cell. Same shape as rules.ts DigestTable.
export type MailTable = {
  title: string; head: string[]; note?: string;
  rows: { label: string; cells: string[]; sub?: boolean; strong?: boolean; tones?: ("pos" | "neg" | "")[] }[];
};

// Small server-built HTML wrapper — English copy, ERP blue, no client input ever lands
// here unescaped beyond names the server already stores.
export function renderMail(opts: { title: string; lines: string[]; tables?: MailTable[]; cta?: { label: string; url: string } }): { html: string; text: string } {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const tables = opts.tables ?? [];
  // Inline styles only: mail clients drop <style> blocks. A wide table scrolls inside its own box on a phone.
  const td = "padding:5px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap";
  const tone = (t?: string) => (t === "pos" ? "color:#047857;font-weight:bold;" : t === "neg" ? "color:#b91c1c;font-weight:bold;" : "");
  const tableHtml = (t: MailTable) => `<p style="font-size:14px;font-weight:bold;margin:18px 0 6px">${esc(t.title)}</p>
    <div style="overflow-x:auto"><table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;width:100%">
      <tr>${t.head.map((h, i) => `<th style="${td};background:#f3f4f6;font-weight:bold;white-space:normal;vertical-align:bottom;${i === 0 ? "text-align:left" : ""}">${esc(h)}</th>`).join("")}</tr>
      ${t.rows.map((r) => `<tr><td style="${td};text-align:left;white-space:normal;${r.sub ? "padding-left:22px;color:#4b5563;" : ""}${r.strong ? "font-weight:bold;" : ""}">${esc(r.label)}</td>${r.cells.map((c, i) => `<td style="${td};${r.strong ? "font-weight:bold;" : ""}${tone(r.tones?.[i])}">${esc(c)}</td>`).join("")}</tr>`).join("\n      ")}
    </table></div>
    ${t.note ? `<p style="margin:4px 0 0;color:#6b7280;font-size:11px">${esc(t.note)}</p>` : ""}`;
  // Plain-text twin: fixed-width columns, so a text-only client still reads a table.
  const tableText = (t: MailTable) => {
    const grid = [t.head, ...t.rows.map((r) => [(r.sub ? "  - " : "") + r.label, ...r.cells])];
    const w = t.head.map((_, i) => Math.max(...grid.map((row) => String(row[i] ?? "").length)));
    return [t.title.toUpperCase(), ...grid.map((row) => row.map((c, i) => (i === 0 ? String(c).padEnd(w[i]) : String(c).padStart(w[i]))).join("  ")), ...(t.note ? [t.note] : []), ""].join("\n");
  };
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:${tables.length ? 760 : 560}px;margin:0 auto;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
  <div style="background:#1d4ed8;color:#ffffff;padding:14px 20px;font-size:16px;font-weight:bold">Vidysea Center ERP</div>
  <div style="padding:20px;color:#111827;font-size:14px;line-height:1.6">
    <p style="font-size:15px;font-weight:bold;margin:0 0 10px">${esc(opts.title)}</p>
    ${opts.lines.map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`).join("\n    ")}
    ${tables.map(tableHtml).join("\n    ")}
    ${opts.cta ? `<p style="margin:16px 0 4px"><a href="${opts.cta.url}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:9px 18px;border-radius:6px;display:inline-block">${esc(opts.cta.label)}</a></p>` : ""}
  </div>
  <div style="padding:10px 20px;background:#f9fafb;color:#6b7280;font-size:11px">This is an automated message from the Vidysea Center ERP. Please do not reply to this email.</div>
</div>`;
  const text = [opts.title, "", ...opts.lines, ...(tables.length ? ["", ...tables.map(tableText)] : []), ...(opts.cta ? ["", `${opts.cta.label}: ${opts.cta.url}`] : [])].join("\n");
  return { html, text };
}

export type MailAttempt = {
  to: string;
  subject: string;
  // QA-142 (checker, 16/08): what the LOG stores when the real subject carries a secret —
  // the OTP mail keeps its code in the subject (phone notification preview), but the Admin
  // mail panel must not become a live-codes list. Bodies were deliberately never stored;
  // the subject line had quietly undone that decision.
  log_subject?: string;
  html: string;
  text: string;
  entity?: string;
  entity_id?: unknown;
  // QA-2461: set when the RECIPIENT has been silenced by an Admin. It is a reason string rather
  // than a boolean so the MailLog row says WHY, and it is handled at this one door rather than by
  // filtering the recipient out of the query upstream - see the note in sendMail.
  suppress?: string;
  // -354 (Umesh 2026-11-13, "admins ko ek saath, baaki CC me"): more people on the SAME mail, each other in copy. Used only by
  // the daily digest, and only for recipients whose rendered copy is byte-identical (daily-digest.ts groupAdmins), so a CC
  // never shows anyone a figure their own copy would not carry. Every address is tested like `to`; one bad one refuses the
  // whole mail. One MailLog row is written per person (the To and each CC), all with the same outcome and cc_group.
  cc?: string[];
};

export const ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The one door out. Resolves to the MailLog outcome; never rejects.
export async function sendMail(m: MailAttempt): Promise<{ status: "sent" | "failed" | "skipped"; reason?: string }> {
  const log = async (status: "sent" | "failed" | "skipped", extra: { reason?: string; message_id?: string } = {}) => {
    // -109: `to` is required on MailLog, so a missing address made create() throw and the catch
    // below swallowed it — the one case where the answer to "did the mail go?" was NOT recorded was
    // the case where it definitely did not. Found by pinning the phone-only candidate path. A
    // placeholder keeps the row, and the reason already says what happened.
    const row = { subject: m.log_subject ?? m.subject ?? "(no subject)", status, entity: m.entity, entity_id: m.entity_id, ...extra };
    const to = m.to && String(m.to).trim() ? m.to : "(no address on record)";
    if (!m.cc?.length) await MailLog.create({ to, ...row }).catch(() => {});
    else {
      const cc_group = [to, ...m.cc.map(String)];
      await MailLog.insertMany(cc_group.map((who) => ({ to: who, ...row, cc_group }))).catch(() => {});
    }
    return { status, reason: extra.reason };
  };
  try {
    if (!m.to || !ADDRESS_RE.test(m.to)) return await log("skipped", { reason: "no valid recipient address" });
    // -354: a CC is held to the same test as the To (a newline or comma in one is how a header gets injected).
    if (m.cc?.length && !m.cc.every((a) => typeof a === "string" && ADDRESS_RE.test(a))) return await log("skipped", { reason: "a CC address is not a valid email address" });
    // QA-2461: the per-account switch, honoured HERE and not by dropping the recipient from the
    // query that found them. Filtering upstream would have been one line shorter and would have
    // written NO MailLog row at all - and -109 already records what that costs: the one case where
    // "did the mail go?" went unanswered was the case where it definitely had not. A silenced
    // account leaves a row saying so, so the answer stays legible instead of merely absent.
    if (m.suppress) return await log("skipped", { reason: m.suppress });
    // QA-129: name the real reason — "not configured" would be a lie in a suppressed test env.
    const shape = testEnvironmentShape();
    if (shape) return await log("skipped", { reason: `test environment (${shape}) — mail suppressed by default` });
    const defaults = await getDefaults();
    if (defaults.email_enabled === false) return await log("skipped", { reason: "email_enabled is off in Defaults" });
    const t = getTransporter();
    if (!t) return await log("skipped", { reason: "not configured (SES_SMTP_USER/PASS env missing)" });
    const info = await t.sendMail({ from: `"${FROM_NAME()}" <${FROM_EMAIL()}>`, to: m.to, ...(m.cc?.length ? { cc: m.cc } : {}), subject: m.subject, text: m.text, html: m.html });
    return await log("sent", { message_id: info.messageId });
  } catch (e) {
    return await log("failed", { reason: e instanceof Error ? e.message : String(e) });
  }
}

// Mirror an "instant" notification to the mailboxes of the users it targets — active,
// approved accounts only, Rule-38 location scope respected (an unscoped user of a
// targeted role always qualifies; a scoped one only if the location matches or none is
// given). Trainer-role accounts are people who work at centres — included when targeted.
// QA-1827: mail exactly these people. `mailUsersByRole` below is the broadcast form and stays the
// fallback; this one exists because a money approval addressed to a role reaches everyone holding
// it, which is the thing the CEO's instruction rules out. Same eligibility rules (active, not
// dropped, not Pending) so a named-but-disabled account is still skipped rather than silently mailed.
// QA-2461: ONE place decides what a silenced recipient means, so the two mail doors below
// cannot drift apart. They are the only two exits mail has; a per-call-site check would have
// meant the next feature that mails somebody quietly ignores the switch.
export const suppressFor = (u: { mail_enabled?: unknown }) =>
  (u?.mail_enabled === false ? "mail off for this account (admin toggle)" : undefined);

// mtg-c1 (R4c, Umesh 2026-10-06: "Screen + 1 mail"). When the Defaults switch "digest only" is ON, the
// PER-EVENT approval mails (a call site marks itself `perEvent: true`) are folded into the 22:00 daily
// digest instead of going out one by one. Like the per-account switch above this is honoured at the mail
// door and leaves a MailLog row - a skipped row naming the reason - rather than dropping the recipient
// upstream, so "did the approval mail go?" stays answerable. The bell notification is a separate write at
// each call site and is untouched. The per-account switch wins when both apply (it is the more specific).
export const DIGEST_ONLY_REASON = "digest-only mode: per-approval mails are folded into the 22:00 daily digest (Monday to Saturday)";
async function perEventSuppress(perEvent: boolean | undefined): Promise<string | undefined> {
  if (!perEvent) return undefined;
  // -357: folded only into a digest that will go. With the 22:00 digest switched off (the API refuses that pair,
  // but a restore or a script could write it) the approval mail goes out on its own rather than nowhere.
  const d = await getDefaults();
  return d.digest_only_approval_mails === true && d.digest_enabled !== false ? DIGEST_ONLY_REASON : undefined;
}

// approval-decision-mail (C4, Umesh 2026-10-19): the person who raised a request never receives the
// "approval needed" mail for it. Matched by user id first and by email (case-insensitive) as the
// fallback, so a requester whose id is not the one on the audience row is still left out. Honoured at
// this one door, like the per-account switch, so both mail exits behave the same.
type MailExclusion = { excludeUserIds?: unknown[]; excludeEmails?: unknown[] };

// subject-amount (Umesh, 2026-10-19: "amount in mail subjects: show it only to the 4 people with finance
// access"): one call used to carry ONE subject and ONE body for every recipient, so a figure was either in
// everybody's mail or in nobody's. `perRecipient` lets the caller decide per person - it is handed the
// recipient and may return a replacement subject + body lines. The base `subject`/`lines` stay the
// FAIL-CLOSED text: a callback that throws, or returns nothing, leaves that person on the base text, so the
// base is always the masked one. Eligibility, exclusion, switches and MailLog stay at this one door.
//
// MAILLOG IS NOT A RECIPIENT. It is read by any Admin (GET /api/test-email, the Admin mail panel) and an
// Admin does not hold finance.view, so the row must never carry what only a holder may read. The row
// therefore stores `logSubject`, which defaults to the caller's BASE `subject` (the masked one): a
// personalised send that forgets to say so logs the masked text - fail closed. The delivered mail keeps
// the personalised subject.
export type MailRecipient = { _id?: unknown; email?: unknown; role?: unknown; name?: unknown };
export type PerRecipientMail = (u: MailRecipient) => Promise<{ subject: string; lines: string[] } | undefined>;
export async function mailFor(
  opts: { title: string; subject: string; lines: string[]; perRecipient?: PerRecipientMail; logSubject?: string },
  u: MailRecipient, base: { html: string; text: string }, cta: { label: string; url: string } | undefined,
): Promise<{ subject: string; log_subject: string; html: string; text: string }> {
  const log_subject = opts.logSubject ?? opts.subject;
  const v = opts.perRecipient ? await opts.perRecipient(u).catch(() => undefined) : undefined;
  if (!v) return { subject: opts.subject, log_subject, ...base };
  return { subject: v.subject, log_subject, ...renderMail({ title: opts.title, lines: v.lines, cta }) };
}
export const isExcludedRecipient = (u: { _id?: unknown; email?: unknown }, ex: MailExclusion) =>
  (ex.excludeUserIds ?? []).some((id) => id && u._id && String(id) === String(u._id))
  || (ex.excludeEmails ?? []).some((e) => e && u.email && String(e).trim().toLowerCase() === String(u.email).trim().toLowerCase());

export async function mailUsers(opts: { userIds: unknown[]; subject: string; title: string; lines: string[]; link?: string; entity?: string; entity_id?: unknown; perEvent?: boolean; perRecipient?: PerRecipientMail; logSubject?: string } & MailExclusion) {
  const ids = (opts.userIds ?? []).filter(Boolean);
  if (!ids.length) return 0;
  const foldedIntoDigest = await perEventSuppress(opts.perEvent);
  const users = await User.find({
    _id: { $in: ids }, active: true, dropped: { $ne: true }, approval_status: { $ne: "Pending" },
  }).select("email mail_enabled role name").lean<any[]>();
  const cta = opts.link ? { label: "Open in the ERP", url: `https://www.vidysea.com/erp${opts.link}` } : undefined;
  const base = renderMail({ title: opts.title, lines: opts.lines, cta });
  const seen = new Set<string>();
  for (const u of users) {
    if (isExcludedRecipient(u, opts)) continue;
    const to = String(u.email ?? "").toLowerCase();
    if (!to || seen.has(to)) continue;
    seen.add(to);
    const m = await mailFor(opts, u, base, cta);
    await sendMail({ to, subject: m.subject, log_subject: m.log_subject, html: m.html, text: m.text, entity: opts.entity, entity_id: opts.entity_id, suppress: suppressFor(u) ?? foldedIntoDigest });
  }
  return seen.size;
}

export async function mailUsersByRole(opts: { roles: string[]; location?: unknown; subject: string; title: string; lines: string[]; link?: string; entity?: string; entity_id?: unknown; perEvent?: boolean; perRecipient?: PerRecipientMail; logSubject?: string } & MailExclusion) {
  const foldedIntoDigest = await perEventSuppress(opts.perEvent);
  const users = await User.find({
    role: { $in: opts.roles }, active: true, dropped: { $ne: true },
    approval_status: { $ne: "Pending" },
  }).select("email role name location_scope mail_enabled").lean<any[]>();
  const eligible = users.filter((u) => {
    const scope = (u.location_scope ?? []).map(String);
    // Center Manager: never "everywhere" - no centre on the mail, or an empty scope, means no mail.
    if (u.role === "Center Manager") return !!opts.location && scope.includes(String(opts.location));
    if (!opts.location) return true;
    return scope.length === 0 || scope.includes(String(opts.location));
  });
  const seen = new Set<string>();
  const cta = opts.link ? { label: "Open in the ERP", url: `https://www.vidysea.com/erp${opts.link}` } : undefined;
  const base = renderMail({ title: opts.title, lines: opts.lines, cta });
  for (const u of eligible) {
    if (isExcludedRecipient(u, opts)) continue;
    const to = String(u.email ?? "").toLowerCase();
    if (!to || seen.has(to)) continue;
    seen.add(to);
    const m = await mailFor(opts, u, base, cta);
    await sendMail({ to, subject: m.subject, log_subject: m.log_subject, html: m.html, text: m.text, entity: opts.entity, entity_id: opts.entity_id, suppress: suppressFor(u) ?? foldedIntoDigest });
  }
  return seen.size;
}
