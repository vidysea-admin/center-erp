"use client";
import { ReactNode, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IconTrendDown, IconTrendUp } from "@/components/icons";
import { api, clearCostIdempotencyKey, costIdempotencyKey, sourceLink } from "@/lib/client";
import { plain } from "@/lib/user-copy";
import { BATCH_STATUS_LABEL, SIGNOFF_PENDING_LABEL, batchStatusLabel } from "@/lib/candidate-journey";
import { OTHER_HEAD_RE, OTHER_HEAD_NEEDS_NAME, costHeadNameProblem, approvedCostSentence, costIsApproved, COST_BILL_MAX, COST_SPENT_BY_NAME_MAX } from "@/lib/validate";
import { uploadWithRetry } from "@/lib/upload";

// 2026-08-14 (Umesh): "jahan bhi table se andar jaate hain, back button hi nahi hai" —
// every drill-down header carries this. Browser-back when there is history (keeps scroll
// and filters on the list), the fallback href when the page was opened directly.
export function BackLink({ fallback, label = "Back" }: { fallback: string; label?: string }) {
  const router = useRouter();
  return (
    <button type="button" title="Go back"
      onClick={() => { if (window.history.length > 1) router.back(); else router.push(fallback); }}
      className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900">
      <span aria-hidden>←</span> {label}
    </button>
  );
}

// Sibling-page switcher (2026-08-14): Sheet Watch ⇄ Sync Inbox live under ONE nav entry.
export function RouteTabs({ tabs, active }: { tabs: { href: string; label: string; count?: number }[]; active: string }) {
  return (
    // QA-120: overflow-x-auto — the button-based Tabs below always had it; this Link variant
    // was the one pushing Sheet Watch and Sync Inbox 82px past a phone screen.
    <div className="flex gap-1 overflow-x-auto border-b">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href}
          className={`whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium ${active === t.href ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
          {t.label}{t.count != null && t.count > 0 ? <span className="ml-1.5 rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-700">{t.count}</span> : null}
        </Link>
      ))}
    </div>
  );
}

// ---- StatusChip: status colours per UI spec (grey/blue/green/red/amber) ----
const CHIP_COLORS: Record<string, string> = {
  // grey
  "Pending": "bg-gray-100 text-gray-700", "Not Started": "bg-gray-100 text-gray-700",
  "Planning": "bg-gray-100 text-gray-700", "Not Ready": "bg-gray-100 text-gray-700",
  "Unassigned": "bg-gray-100 text-gray-700", "Unavailable": "bg-gray-200 text-gray-600",
  // blue
  "Ready": "bg-blue-100 text-blue-700", "In Progress": "bg-blue-100 text-blue-700",
  "Assigned": "bg-blue-100 text-blue-700", "Raised": "bg-blue-100 text-blue-700",
  "Open": "bg-blue-100 text-blue-700", "Closing": "bg-blue-100 text-blue-700",
  // green
  "Active": "bg-green-100 text-green-700", "Approved": "bg-green-100 text-green-700",
  // (2026-08-14: "Ready to Train" retired — the CEO's word for a free certified trainer is
  // "Certified", which already maps green above via the pipeline entry.)
  "Completed": "bg-green-100 text-green-700", "Available": "bg-green-100 text-green-700",
  "Enrolled": "bg-green-100 text-green-700", "Paid": "bg-green-100 text-green-700",
  "Fulfilled": "bg-green-100 text-green-700", "Done": "bg-green-100 text-green-700", "OK": "bg-green-100 text-green-700",
  // red
  "Rejected": "bg-red-100 text-red-700", "Failed": "bg-red-100 text-red-700",
  "Stopped": "bg-red-100 text-red-700", "Closed": "bg-red-100 text-red-700",
  "Cancelled": "bg-red-100 text-red-700", "Dropped": "bg-red-100 text-red-700",
  // amber
  "On Hold": "bg-amber-100 text-amber-700", "On Leave": "bg-amber-100 text-amber-700",
  "Partial": "bg-amber-100 text-amber-700", "Skipped": "bg-amber-100 text-amber-700",
  "Ignored": "bg-gray-100 text-gray-500", "Actioned": "bg-green-100 text-green-700",
  // Batch health
  "Green": "bg-green-100 text-green-700", "Amber": "bg-amber-100 text-amber-700", "Red": "bg-red-100 text-red-700",
  "Filled": "bg-green-100 text-green-700", // R-G: the CEO's word for a position with its trainers
  "Fee Paid": "bg-green-100 text-green-700", // R-J: money received, ready to enroll

  // 2026-08-13 (list-UX cycle): statuses that used to fall through to grey. Candidate
  // post-batch states + every trainer-pipeline stage — the tag IS the information now.
  "Dropout": "bg-red-100 text-red-700", // ("Failed" already maps red above)
  "No programme": "bg-amber-100 text-amber-700",
  "Under preparation": "bg-amber-100 text-amber-700",
  // QA-1182 (2026-08-25): three keys deleted here — "Docs Requested", "Nominated to NSDC" and
  // "TOT Passed" were stage names REMOVED from TRAINER_PIPELINE in the 2026-08-14 rename and had
  // coloured nothing since. Harmless (an unknown key falls through to grey) but they were the
  // standing evidence that nothing checked this map against the enum: a stage ADDED to
  // TRAINER_PIPELINE and missed here greys out silently, which is the quieter and worse failure.
  // check-user-copy.mjs now asserts totality both ways. NOTE "Nominated to NSDC (sheet)" in
  // locations/page.tsx is a SHEET COLUMN LABEL, not a pipeline stage — different thing, left alone.
  "Fresh Lead": "bg-amber-100 text-amber-700", "Shortlisted": "bg-amber-100 text-amber-700",
  "Documents Completed": "bg-amber-100 text-amber-700",
  "Sent to NSDC": "bg-amber-100 text-amber-700",
  "NSDC Approved": "bg-blue-100 text-blue-700", "Awaiting TOT": "bg-blue-100 text-blue-700", "TOT Payment Done": "bg-blue-100 text-blue-700",
  "TOT Scheduled": "bg-blue-100 text-blue-700", "TOT In Progress": "bg-blue-100 text-blue-700",
  "Certified": "bg-green-100 text-green-700",
  "NSDC Rejected": "bg-red-100 text-red-700",
  // 2026-08-13: schemes are shown as chips wherever a job role appears — one colour per scheme
  // so "which scheme is this" is answerable at a glance (Manish: "scheme ke bina confuse ho jate hain").
  // 2026-08-14 (CEO journey terminology for the Enrolled candidates bucket)
  "Enrollment in progress": "bg-amber-100 text-amber-700",
  "Training Ongoing": "bg-blue-100 text-blue-700",
  "Training Completed": "bg-blue-100 text-blue-700",
  "Result Awaited": "bg-amber-100 text-amber-700",
  "RPL-AVPL": "bg-violet-100 text-violet-700", "RPL-HSL": "bg-cyan-100 text-cyan-700",
  "PMKVY-BECIL": "bg-indigo-100 text-indigo-700", "DDU-GKY2.0": "bg-teal-100 text-teal-700",
  "DDUGKY 2.0 SPH": "bg-teal-100 text-teal-700",
};

// Health is never shown as a bare colour — the reasons always travel with it.
export function HealthChip({ health, inline }: { health?: { score: string; reasons: { label: string; severity: string }[] }; inline?: boolean }) {
  if (!health) return <span className="text-gray-400">—</span>;
  const title = health.reasons.length ? health.reasons.map((r) => r.label).join(" · ") : "No issues";
  if (inline) {
    return (
      <span className="flex flex-wrap items-center gap-1.5" title={title}>
        <Chip value={health.score} />
        {health.reasons.slice(0, 2).map((r, i) => (
          <span key={i} className={`text-[11px] ${r.severity === "red" ? "text-red-600" : "text-amber-600"}`}>{r.label}</span>
        ))}
        {health.reasons.length > 2 && <span className="text-[11px] text-gray-400">+{health.reasons.length - 2}</span>}
      </span>
    );
  }
  return <span title={title}><Chip value={health.score} /></span>;
}

// -86 (Umesh 15/08 22:55): "there must be a cross button to close these" — onDismiss shows a ✕;
// the page decides how long a dismissal lasts (per batch + score, this session).
export function HealthBanner({ health, onDismiss }: { health?: { score: string; reasons: { label: string; severity: string }[] }; onDismiss?: () => void }) {
  if (!health || health.score === "Green") return null;
  const red = health.score === "Red";
  return (
    <div className={`relative rounded-xl border px-4 py-3 ${red ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50"}`}>
      {onDismiss && (
        <button aria-label="Dismiss" title="Hide for now (comes back if the health changes)" onClick={onDismiss}
          className={`absolute right-2 top-2 rounded px-1.5 text-lg leading-none ${red ? "text-red-400 hover:text-red-700" : "text-amber-500 hover:text-amber-800"}`}>×</button>
      )}
      <div className={`text-sm font-semibold ${red ? "text-red-700" : "text-amber-700"}`}>
        Batch health: {health.score}
      </div>
      <ul className="mt-1 space-y-0.5 text-sm">
        {health.reasons.map((r, i) => (
          <li key={i} className={r.severity === "red" ? "text-red-700" : "text-amber-700"}>• {r.label}</li>
        ))}
      </ul>
    </div>
  );
}

// -102, Manish 17/08 ([13:04] "batch ka status ho gaya result awaited" · [08:53] "main isko close
// na karke isko main complete kar pau, kyunki closure wala Tarun ji bol rahe the ki wo sab hum baad
// me dekhenge"): the stage between a finished batch and a completed one is stored as `Closing`,
// which reads as the money/closure work that was explicitly deferred. It is not — the gate is
// assessment (to enter) and certification (to leave), and Completed is NOT Closed. So the word
// changes, the enum does not: `BATCH_STATUS`, every rule, transition, audit row and test keep
// saying "Closing", and only the human-facing label reads the client's own term.
// QA-2736: the map itself now lives in the import-free lib/candidate-journey.ts so the server reads
// the same words; this is a re-export, not a copy.
export const STATUS_LABEL: Record<string, string> = BATCH_STATUS_LABEL;
export { batchStatusLabel, SIGNOFF_PENDING_LABEL };
export function statusLabel(value?: string | null): string {
  return value ? (STATUS_LABEL[value] ?? value) : "";
}

// QA-2736: `label` is the per-batch word the server derived (`status_label`, from batchStatusLabel);
// colour still keys on the stored value.
// approval-withdraw: an approval REQUEST that its raiser took back is stored as "Cancelled" (the enum
// value that already existed) and shown as "Withdrawn". Only approval-request rows go through this; a
// batch's "Cancelled" keeps its own word. The Chip below takes the word as its `label`.
export const WITHDRAWN_LABEL = "Withdrawn";
export function approvalStatusLabel(status?: string | null): string {
  return status === "Cancelled" ? WITHDRAWN_LABEL : (status ?? "");
}

export function Chip({ value, label }: { value?: string | null; label?: string | null }) {
  if (!value) return <span className="text-gray-400">—</span>;
  const shown = label || statusLabel(value);
  return (
    <span title={shown === value ? undefined : shown === WITHDRAWN_LABEL
      ? `Stored as “${value}” — the person who raised this request took it back before anyone decided it. Nothing was applied.`
      : shown === SIGNOFF_PENDING_LABEL
      ? `Stored as “${value}” — a result was removed after the assessment sign-off was derived, so the sign-off no longer holds. Record the missing result, or an Admin can reopen the batch to Active.`
      : `Stored as “${value}” — assessment is done, the result is awaited; certification takes it to Completed.`}
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${shown === WITHDRAWN_LABEL ? "bg-gray-100 text-gray-700" : (CHIP_COLORS[value] ?? "bg-gray-100 text-gray-700")}`}>
      {shown}
    </span>
  );
}

// QA-2761 (Umesh, 2026-09-17): "click mai user ko pta hi nhi chal rha ki click ho gyaa hai ya kya hua
// ... atleast there should some check mark come or slight color change and after any kinda change this
// active button appears again". Btn used to be fire-and-forget, so it could not know a save started,
// finished or failed. It now watches what onClick RETURNS:
//   - nothing (a synchronous handler): exactly the old behaviour, no state at all.
//   - a Promise: the button is PENDING (disabled, spinner) until it settles. That alone stops a
//     double submit, and it is safe for every async handler because it claims nothing.
//   - with `feedback` set, the settled promise is also REPORTED: resolved = SUCCESS (a check mark and
//     a green tint, held until `resetKey` changes or the next click); rejected = ERROR (red for a
//     moment, then active again); resolved `false` = the handler decided nothing was saved (a
//     cancelled prompt, a validation message it already showed) and the button simply returns to
//     active.
// `feedback` is opt-in and not automatic ON PURPOSE. Most handlers in this app catch their own error,
// call setError and RESOLVE. A button that turned every resolved promise into a check mark would claim
// "saved" after a failed write (the QA-2470 class). A call site sets `feedback` only once its handler
// rethrows; the manifest for qa-2761-save-button-feedback lists every one.
// The spinner and the check mark are aria-hidden SVGs with no text node, so the accessible name and the
// textContent stay exactly the children. Tests match names like "Save" and /^(Save|Add|Add Cost)$/.
// There is deliberately NO dirty gate: a plain Save stays clickable before anything is saved.
type BtnState = "idle" | "pending" | "success" | "error";
const BTN_ERROR_MS = 2500;
const BTN_UNSET = Symbol("unset");
export function Btn({ children, onClick, kind = "primary", disabled, type = "button", small, feedback, resetKey, testId }: {
  children: ReactNode; onClick?: (...args: any[]) => unknown; kind?: "primary" | "ghost" | "danger"; disabled?: boolean; type?: "button" | "submit"; small?: boolean;
  feedback?: boolean; resetKey?: string | number | boolean | null; testId?: string;
}) {
  const [state, setState] = useState<BtnState>("idle");
  // React's `disabled` is not synchronous: two clicks in one tick both land before it paints. The ref
  // is what makes a same-tick double click a single call.
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The key the form had when the result was shown. Recorded AFTER that render, so a handler that
  // clears or reloads its own form before resolving does not immediately wipe its own check mark.
  const settledKey = useRef<unknown>(BTN_UNSET);
  useEffect(() => {
    if (state !== "success" && state !== "error") { settledKey.current = BTN_UNSET; return; }
    if (settledKey.current === BTN_UNSET) { settledKey.current = resetKey; return; }
    if (resetKey !== settledKey.current) setState("idle");
  }, [state, resetKey]);
  useEffect(() => {
    if (state !== "error") return;
    const t = setTimeout(() => { if (alive.current) setState((s) => (s === "error" ? "idle" : s)); }, BTN_ERROR_MS);
    return () => clearTimeout(t);
  }, [state]);

  function handle(e: any) {
    if (!onClick) return;
    if (inFlight.current) return;
    const out = onClick(e);
    if (!out || typeof (out as any).then !== "function") {
      if (state !== "idle") setState("idle");
      return;
    }
    inFlight.current = true;
    setState("pending");
    (out as Promise<unknown>).then(
      (v) => { inFlight.current = false; if (alive.current) setState(feedback && v !== false ? "success" : "idle"); },
      () => { inFlight.current = false; if (alive.current) setState(feedback ? "error" : "idle"); },
    );
  }

  const base = small ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm";
  const styles = (state === "success" ? {
    primary: "bg-green-600 text-white hover:bg-green-700 disabled:bg-green-300",
    ghost: "border border-green-400 bg-green-50 text-green-800 hover:bg-green-100 disabled:text-green-300",
    danger: "bg-green-600 text-white hover:bg-green-700 disabled:bg-green-300",
  } : state === "error" ? {
    primary: "bg-red-600 text-white ring-2 ring-red-300 hover:bg-red-700 disabled:bg-red-300",
    ghost: "border border-red-400 bg-red-50 text-red-700 hover:bg-red-100 disabled:text-red-300",
    danger: "bg-red-700 text-white ring-2 ring-red-300 hover:bg-red-800 disabled:bg-red-300",
  } : {
    primary: "bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300",
    ghost: "border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:text-gray-300",
    danger: "bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300",
  })[kind];
  const icon = small ? "h-3 w-3" : "h-3.5 w-3.5";
  return (
    <button type={type} onClick={handle} data-testid={testId} disabled={disabled || state === "pending"} aria-busy={state === "pending" ? true : undefined}
      data-save-state={state} className={`${base} ${styles} rounded-lg font-medium transition-colors whitespace-nowrap`}>
      {state === "pending" && (
        <svg aria-hidden="true" data-btn-icon="spinner" className={`${icon} mr-1.5 inline-block animate-spin align-[-2px]`} viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      {state === "success" && (
        <svg aria-hidden="true" data-btn-icon="check" className={`${icon} mr-1.5 inline-block align-[-2px]`} viewBox="0 0 24 24" fill="none">
          <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {state === "error" && (
        <svg aria-hidden="true" data-btn-icon="error" className={`${icon} mr-1.5 inline-block align-[-2px]`} viewBox="0 0 24 24" fill="none">
          <path d="M12 7v6M12 17h.01" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      {children}
    </button>
  );
}

export function Field({ label, children, required }: { label: string; children: ReactNode; required?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-600">{label}{required && <span className="text-red-500"> *</span>}</span>
      {children}
    </label>
  );
}

// QA-1979 (checker, cycle 1) — REQ-424's *"हेड हो, सब हेड हो"* on the POSTING form was built by
// neither unit: qa-1828a's manifest deferred "the Costs form learning head → subhead" to qa-1828b,
// and qa-1828b's manifest said qa-1828a had shipped it. Each pointed at the other and the select
// stayed flat, so a person choosing where a cost belongs saw one undifferentiated list of every
// head and subhead in the system.
//
// It lives HERE, once, because there are TWO cost forms (/costs and the batch Costs tab) and the
// last thing this unit did was get charged for updating one of them and not the other (QA-1978).
// A second copy of this grouping would be that fault again, in the fix for it.
// QA-2487: Manish, on the 2026-09-11 call - "category me search bhi laga dijiye, kyunki bahut bada
// ho jayega ye aage chal ke". He raised it on the same call where he created a new head FROM this
// form, so the list grows by design (REQ-427), not by accident.
//
// A FILTER OVER THE EXISTING SELECT, not a combobox replacing it. The select carries real
// CostCategory ids, the two-level optgroup, the "Head no longer listed" orphan group and the Other
// row QA-2482 keys on; an input+datalist carries only strings and would have to resolve a typed
// label back to an id - which breaks the moment two subheads share a name under different heads,
// and a Head -> Subhead taxonomy is a machine for producing exactly that.
//
// Q-1006a (Umesh, 2026-10-06): *"drop down k sath new category add krenge tho vo others k though add
// hogi"*. A new head is reached THROUGH THE DROPDOWN, by choosing Others - never by typing beside it.
// Where the head list has a real Other head that row already does this (QA-2482); where it has none,
// `allowNew` appends an "Others (add a new head)" choice so the route exists in every deployment.
// It is a sentinel, not a head: `costHeadPayload` strips it before anything is posted.
// fixed-heads (goal-00, 2026-12-09): the Admin Defaults switch "cost_head_typing" (default ON). Read here, once per
// picker, so both cost forms obey it without each fetching it. Until the answer arrives it is null and the picker
// offers no new-head route (so it cannot be chosen and then vanish); a failed read falls back to ON, today's
// behaviour - the server refuses a typed head anyway when the switch is OFF.
export function useCostHeadTyping(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null); // null = not known yet: offer no new-head route until it is
  useEffect(() => {
    let live = true;
    api("/api/defaults").then((d: any) => { if (live) setOn(d?.item?.cost_head_typing !== false); }).catch(() => { if (live) setOn(true); });
    return () => { live = false; };
  }, []);
  return on;
}

export function CostHeadPicker({ cats, value, onChange, required, allowNew }: {
  cats: any[]; value: unknown; onChange: (id: string) => void; required?: boolean; allowNew?: boolean;
}) {
  const [q, setQ] = useState("");
  // fixed-heads: with typing OFF there is no route to a new head - no "Others (add a new head)" and no bare
  // Others/Misc head (choosing it only opens the naming box). An old entry already filed there keeps showing it.
  const typingState = useCostHeadTyping();
  const typing = typingState === true;
  // the switch read OFF while the sentinel is the value (chosen in another tab's state, or restored): drop it, so the
  // form neither shows a stale choice nor keeps the naming box open
  useEffect(() => { if (typingState === false && String(value ?? "") === NEW_COST_HEAD) onChange(""); }, [typingState, value]); // eslint-disable-line react-hooks/exhaustive-deps
  // mtg-b2 R6: the posting list offers only heads a cost can be filed under. The master list carries
  // the inactive ones too (the Finance filter needs them for old entries) and the server refuses a
  // cost on one (409), so offering it here was a choice that could only fail. The head currently
  // selected stays, as offerable() does (src/lib/client.ts), so an old entry being edited still shows
  // where it sits. Here and not at the two call sites, because there are two cost forms (QA-1978).
  const all = (cats ?? []).filter((c: any) => c?.active !== false || (!!value && String(c?._id) === String(value)))
    .filter((c: any) => typingState !== false || !OTHER_HEAD_RE.test(String(c?.name ?? "").trim()) || (!!value && String(c?._id) === String(value)));
  const parentIdOf = (c: any) => String(c?.parent?._id ?? c?.parent ?? "");
  const term = q.trim().toLowerCase();

  let shown = all;
  // QA-2518: whether the SEARCH found anything, which is not the same question as whether the list
  // is empty. Two rows are forced into `shown` on purpose below - the selected row and a matched
  // subhead's parent - so `shown.length` answers "is the select blank", and the sentence under it
  // wants to answer "did my typing match a head". With any head selected the first is never 0, and
  // the explanation could never render in exactly the case that looks like a broken taxonomy.
  //
  // QA-2526: the ledger row proposed `shown.length === 1 && shown[0]._id === value` instead, and it
  // IS wrong - but not for the reason I first wrote. I argued it breaks on a parent drag; a checker
  // built that case three ways in a browser and the proposal is silent and correct in all three,
  // because a parent drag forces TWO rows in by construction and `length === 1` can never be it.
  // What actually falsifies it: select "Assessment Fee", type "Assessment Fee". `shown` collapses to
  // that one row, `shown[0]._id === value` holds, and it prints "No cost head matches 'Assessment
  // Fee'" under a select displaying Assessment Fee - a false positive the ORIGINAL condition did not
  // have. `matchCount` has neither failure because it asks the question the sentence asks.
  let matchCount = -1;
  if (term) {
    const hit = (c: any) => String(c?.name ?? "").toLowerCase().includes(term);
    const matched = all.filter(hit);
    matchCount = matched.length;
    // A matched SUBHEAD drags its parent head in with it. Without this the subhead lands in the
    // "Head no longer listed" group and a correct search reads as a broken taxonomy.
    const needed = new Set(matched.map((c: any) => String(c._id)));
    for (const c of matched) { const pid = parentIdOf(c); if (pid) needed.add(pid); }
    // ...and the row currently SELECTED is never filtered away. Hiding it blanks the select without
    // clearing `value`, so the screen would stop showing the head the next save would post. Same
    // hazard offerable() exists for on inactive rows (src/lib/client.ts:87).
    if (value) needed.add(String(value));
    shown = all.filter((c: any) => needed.has(String(c._id)));
  }

  return (
    <>
      <input className={inputCls + " mb-1"} value={q} onChange={(e) => setQ(e.target.value)}
        placeholder="Type to narrow the list..." aria-label="Search cost heads" />
      <select className={inputCls} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} required={required}>
        <option value="">Select...</option>
        <CostHeadOptions cats={shown} />
        {allowNew && typing && !hasOtherCostHead(all) && <option value={NEW_COST_HEAD}>Others (add a new head)</option>}
      </select>
      {term && matchCount === 0 && (
        <p className="mt-1 text-xs text-amber-700">No cost head matches &quot;{q}&quot;. {typing
          ? "Clear the search, or choose Others to add a new head."
          : "Clear the search. If the head you need is not in the list, ask an Admin to add it in Admin > Master Lists > Cost Categories."}</p>
      )}
    </>
  );
}

// QA-2482: "Other" is an ordinary cost head that happens to mean "none of these fit", and nothing
// connected it to the free-text box for naming a new head - the box simply sat under every entry.
// Umesh: "ye other head and subhead ... tab hi aaye jab user other click krr rha hai", and on the
// same day's call: "adars jab click ho tabhi aana chahiye".
//
// Matched on the head's NAME, because that is the word the CEO and the team actually use and Umesh
// confirmed the row is already in the list ("list mai other tho aa hi rhaa thaa but usme ye link
// nhi hai"). BOTH vocabularies are recognised because this project's two seed scripts disagree:
// scripts/seed.mjs seeds "Other", scripts/reconcile-workbook.mjs seeds "Miscellaneous" (CH10) and
// wipes the other list first. A deployment can genuinely have either.
export { OTHER_HEAD_RE }; // Q-1006a: defined in lib/validate.ts so the server shares it

export function hasOtherCostHead(cats: any[]): boolean {
  return (cats ?? []).some((c: any) => OTHER_HEAD_RE.test(String(c?.name ?? "").trim()));
}

export function isOtherCostHead(cats: any[], id: unknown): boolean {
  const picked = (cats ?? []).find((c: any) => String(c?._id) === String(id ?? ""));
  return !!picked && OTHER_HEAD_RE.test(String(picked.name ?? "").trim());
}

// The caller asks THIS, not `isOtherCostHead`. QA-2482 made the box fall back to ALWAYS visible
// when a deployment had no Other head, so that naming a head never became silently impossible.
// Q-1006a replaces that fallback with the route Umesh asked for: with no Other head the picker
// offers "Others (add a new head)" (NEW_COST_HEAD), so the box is reachable in every deployment
// and appears only when somebody has chosen to add a head.
export const NEW_COST_HEAD = "__new_head__";
export function showNewHeadBox(cats: any[], id: unknown): boolean {
  return String(id ?? "") === NEW_COST_HEAD || isOtherCostHead(cats, id);
}

// Whether a cost form has a head to post: an existing head, or a name to create one from. Choosing
// "Others (add a new head)" with no name is NOT ready - there is nothing to file the cost under.
// Umesh, 2026-10-06 ~22:00 ("Others needs a name"): neither is choosing the existing Other/Misc head
// with no name - a cost cannot be filed under Others itself (the server refuses it in the same words).
// `editing`: the edit form shows no name box and the server only refuses a MOVE onto Others, so an
// old row already under Others stays saveable.
export function costHeadReady(form: { category?: unknown; new_subhead?: unknown }, cats: any[] = [], editing = false): boolean {
  const name = String(form.new_subhead ?? "").trim();
  if (name) return !costHeadNameProblem(name);
  if (!editing && isOtherCostHead(cats, form.category)) return false;
  return !!form.category && String(form.category) !== NEW_COST_HEAD;
}

// The sentinel never leaves the browser: an "Others (add a new head)" choice posts no category, only
// the name, which is exactly what the server's naming path has always taken.
export function costHeadPayload<T extends Record<string, any>>(form: T): T {
  return String(form.category ?? "") === NEW_COST_HEAD ? { ...form, category: undefined } : form;
}

// The inline sentence under the naming box. Since Umesh's 2026-10-06 ~22:00 decision ("Admin heads
// also wait") the same thing happens whoever types the name - the head is made at once, marked not
// approved, and a DIFFERENT finance approver signs it off - so there is one sentence for everybody,
// plus any problem with the name, and the "needs a name" refusal while the box is empty.
export function NewCostHeadHint({ name }: { name?: unknown }) {
  const problem = String(name ?? "").trim() ? costHeadNameProblem(name) : OTHER_HEAD_NEEDS_NAME;
  return (
    <p className={`mt-1 text-xs ${problem ? "text-red-700" : "text-gray-500"}`} data-new-head-hint>
      {problem ?? "This head is added now under the name you type, marked not approved; another finance approver will review it. You can use it straight away."}
    </p>
  );
}

// QA-1977 (Umesh, 2026-10-06): a head somebody named while entering a cost exists at once but is
// not approved yet. It stays selectable - people keep using it - and it SAYS so wherever it is
// offered. An absent flag means approved: every head that existed before this change carries none
// (since 2026-10-06 ~22:00 every NEW head is created Pending, an Admin's included).
export function costHeadApprovalNote(c: any): string {
  const st = String(c?.approval_status ?? "");
  if (st === "Pending") return " (not approved)";
  if (st === "Rejected") return " (rejected)";
  return "";
}

// QA-2852 (Umesh, 2026-10-07, "ye bhi krna hi hai"): the same mark, on the three places the picker's
// note did not reach. Finance filter / register / Costs ledger call costHeadApprovalNote(head) above;
// the approvals summary of a cost parked under such a head calls this, which only COMPOSES it. The
// server hands a parked request `cost_head` ({ name, approval_status }), read from the head's state
// NOW - the summary text is stored at park time and is never rewritten, so a mark stored there would
// outlive the approval. Nothing to say for an approved or flag-less head, so it returns "".
export function parkedCostHeadNote(r: any): string {
  const h = r?.cost_head;
  const note = costHeadApprovalNote(h);
  return note ? ` · head ${h?.name ?? ""}${note}` : "";
}

export function CostHeadOptions({ cats }: { cats: any[] }) {
  const label = (c: any) => `${c.name}${costHeadApprovalNote(c)}`;
  const idOf = (c: any) => String(c?.parent?._id ?? c?.parent ?? "");
  const heads = cats.filter((c) => !idOf(c));
  const subsOf = (headId: string) => cats.filter((c) => idOf(c) === String(headId));
  // A subhead whose head is missing or deactivated is still a real place a cost was filed. Hiding
  // it would silently remove somewhere people are already posting; it is grouped under a heading
  // that says so instead.
  const orphans = cats.filter((c) => idOf(c) && !heads.some((h) => String(h._id) === idOf(c)));
  return (
    <>
      {heads.map((h) => {
        const subs = subsOf(String(h._id));
        if (!subs.length) return <option key={String(h._id)} value={String(h._id)}>{label(h)}</option>;
        return (
          <optgroup key={String(h._id)} label={label(h)}>
            {/* The head itself stays selectable: a cost can belong to "Travel" without belonging to
                any of its subheads, and forcing a subhead would push people to pick a wrong one. */}
            <option value={String(h._id)}>{label(h)} — no subhead</option>
            {subs.map((c) => <option key={String(c._id)} value={String(c._id)}>{label(c)}</option>)}
          </optgroup>
        );
      })}
      {orphans.length > 0 && (
        <optgroup label="Head no longer listed">
          {orphans.map((c) => <option key={String(c._id)} value={String(c._id)}>{label(c)}</option>)}
        </optgroup>
      )}
    </>
  );
}

// mtg-b2 R6 (meeting 2026-10-06): the Costs ledger could be narrowed by Location and Batch but not by
// the thing the people reading it ask about first - which cost head. A Head -> Subhead select, the
// same two levels the posting picker has: "All of <head>" means the head and everything under it (the
// server expands it - expandCostCategoryFilter in lib/rules.ts - the way the Finance filter does), a
// subhead means that one only. Inactive heads stay listed because old entries still sit under them.
export function CostHeadFilter({ cats, value, onChange, className }: {
  cats: any[]; value: string; onChange: (id: string) => void; className?: string;
}) {
  const all = [...(cats ?? [])].sort((a: any, b: any) => String(a?.name ?? "").localeCompare(String(b?.name ?? "")));
  const parentIdOf = (c: any) => String(c?.parent?._id ?? c?.parent ?? "");
  const label = (c: any) => `${c.name}${c.active === false ? " (inactive)" : ""}${costHeadApprovalNote(c)}`;
  const heads = all.filter((c) => !parentIdOf(c));
  const orphans = all.filter((c) => parentIdOf(c) && !heads.some((h) => String(h._id) === parentIdOf(c)));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Cost head filter" data-cost-head-filter className={className}>
      <option value="">All cost heads</option>
      {heads.map((h) => {
        const subs = all.filter((c) => parentIdOf(c) === String(h._id));
        if (!subs.length) return <option key={String(h._id)} value={String(h._id)}>{label(h)}</option>;
        return (
          <optgroup key={String(h._id)} label={label(h)}>
            <option value={String(h._id)}>All of {label(h)}</option>
            {subs.map((c) => <option key={String(c._id)} value={String(c._id)}>{label(c)}</option>)}
          </optgroup>
        );
      })}
      {orphans.length > 0 && (
        <optgroup label="Head no longer listed">
          {orphans.map((c) => <option key={String(c._id)} value={String(c._id)}>{label(c)}</option>)}
        </optgroup>
      )}
    </select>
  );
}

export const inputCls = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none bg-white";

// -128 (QA-266, Divya 18/08): "Move… ye move nahi ho raha hai" — the trainer Move reported
// "Saving…", reverted, and said nothing. Nothing was swallowed: the route answered 409 with a
// perfectly readable refusal, the page caught it and called setErr — and then rendered it in the
// page-level banner, which this component's own `fixed inset-0 z-50` scrim paints straight over.
// A message the user cannot see is the same as no message. Every drawer in this app pipes its
// failures to a page-level banner, so this was never one screen's bug: it is 31 drawers across 11
// files. The slot lives here so a fix at one place reaches all of them.
export function Drawer({ open, onClose, title, children, wide, error }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; error?: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className={`absolute right-0 top-0 h-full ${wide ? "w-full max-w-2xl" : "w-full max-w-md"} overflow-y-auto bg-white shadow-xl`}>
        <div className="sticky top-0 flex items-center justify-between border-b bg-white px-5 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} className="text-2xl leading-none text-gray-400 hover:text-gray-600">×</button>
        </div>
        <div className="p-5">
          {error && <div className="mb-3"><ErrorBanner msg={error} /></div>}
          {children}
        </div>
      </div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }: { tabs: string[]; active: string; onChange: (t: string) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b">
      {tabs.map((t) => (
        // QA-1243 (2026-08-25, checker on qa-573 cycle 1): which tab is SELECTED was expressed only
        // as a Tailwind colour. A pure restyle of this line therefore changed application MEANING
        // that nothing could read - the checker changed only the colours and the rendered-state
        // suite went green while its active-tab detector was dead on 17 of 17 URLs, noticing
        // nothing. `aria-current` says the same thing to a screen reader, to a test, and to the
        // next restyle, and it does not depend on what colour we happen to be using this month.
        <button key={t} onClick={() => onChange(t)} aria-current={active === t ? "page" : undefined}
          className={`whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium ${active === t ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
          {t}
        </button>
      ))}
    </div>
  );
}

// One pill per status with its count — the shared "tag filter" affordance (2026-08-13,
// generalized from the govt-attendance page's local pattern). Counts come from the fetched
// set, so the pill row doubles as the at-a-glance summary Manish asked for.
export function FilterPills({ options, active, onChange }: {
  // title: what this state MEANS — the N01/N02 review read "Available 0 · Assigned 6" as a
  // contradiction; the states are mutually exclusive, and the hover text is where that lives.
  options: { value: string; label: string; count?: number; title?: string }[];
  active: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {options.map((o) => (
        // QA-1243, same finding as Tabs() above: which pill is SELECTED was a Tailwind colour and
        // nothing else. `aria-pressed` is the standard for a toggle button, so a screen reader, a
        // test and a restyle all read the same fact from the same place.
        <button key={o.value} onClick={() => onChange(o.value)} title={o.title} aria-pressed={active === o.value}
          className={`rounded-full border px-3 py-1 font-medium ${active === o.value ? "border-blue-300 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}>
          {o.label}{o.count != null ? ` ${o.count}` : ""}
        </button>
      ))}
    </div>
  );
}

// Responsive table: real table ≥768px, stacked cards below (spec §0 Rule A). Client pagination.
// 2026-08-13: optional per-column sorting (client-side — every list fetches its full set and
// paginates in the browser already). Cells render JSX, so a sortable column supplies
// sortValue when the raw row[key] is not the thing to compare.
// 2026-08-13 (table-UX cycle): built-in all-column search, per-column value filters and
// drag-to-resize columns — built HERE so every call site gets them ("jha jha table aayegi").
// 2026-08-13 (Umesh): per-table column picker — "jo column select nahi kiya vo na dikhe,
// only selected visible ho". Same build-once placement, so all 28 tables get it for free.
// -141 (QA-294, Umesh 19/08: "sabke niche ek total chahiye, ye jahan-jahan numbers wale columns
// hain"): a totals strip under the grid. It is handed the FILTERED set, not the visible page — the
// whole point of a total is that it covers what you are looking at, and "Showing 1–25 of 57" means
// the page is a window, not the answer. Filter or switch tab and it recomputes, because `view` is
// what the table itself is filtering by.
export function DataTable<T extends { _id?: string }>({ columns, rows, onRowClick, empty, cardTitle, pageSize = 25, defaultSort, searchable, initialSearch, resizable = true, loading, storageKey, totals, freeze, pickerMode, isSelected, exportAction }: {
  columns: {
    // QA-763: `render` now also gets WHERE the row sits in the list the reader is actually
    // looking at. A column that draws a repeated value as a ditto mark ("〃") has to decide that
    // against the PREVIOUS VISIBLE ROW; deciding it from a pre-filter index means one filter click
    // makes a row inherit the name of whatever ended up above it. locations/page.tsx did exactly
    // that. ADDITIVE on purpose: every existing render takes one argument and ignores the second,
    // so no other table changes by a pixel.
    key: string; label: string; render?: (row: T, ctx: { index: number; rows: T[] }) => ReactNode; mobile?: boolean;
    sortable?: boolean; sortValue?: (row: T) => string | number | null | undefined;
    // Text a cell contributes to search + the header funnel filter, when the raw value /
    // sortValue is not what the user sees (derived chips, old→new pairs, …).
    filterText?: (row: T) => string | null | undefined;
    // true = funnel even past the 25-distinct cap; false = never show a funnel.
    filterable?: boolean;
    // Room this column needs to stay readable (px). Feeds the table's min-width floor —
    // heavy columns (old→new diffs, note text) declare more than the 130 default.
    minWidth?: number;
    // QA-1074: what this column means, on hover of its header. Umesh, on renaming the report's
    // "No verdict" column to "Pending": "column mai info button daal de ya 2 naam daal de with |
    // or /". A header has room for one word and a tooltip has room for the sentence, so the column
    // gets the new name and the hint carries the old one — a reader who learned the report last
    // week can still find what they are looking at. Opt-in: a column that declares no hint renders
    // byte-for-byte as before, tooltip included ("Sort" on the sortable ones).
    hint?: string;
    // -170 (QA-398): a banner header spanning consecutive columns that share it. The high-level
    // report is five figures under each job role, and Manish sir picked that shape from two he was
    // shown ("yahi wala better hai na?"). Added HERE rather than in a second table component, so
    // the report keeps the search, funnel filters, column widths and top scrollbar this one
    // already has — a report nobody can filter is a report people export and then work in Excel,
    // which is the habit this is meant to end.
    group?: string;
    // -172 (QA-524): what this column contributes to the total row under the table. His own pivot
    // has that row (row 15: 1080, 900, 1120, 3215, 6315) and 6,315 is the number he speaks in —
    // "main 6,315 pe hi kaam kar sakta hoon". A report whose total exists only in the payload
    // makes a reader add twenty rows by eye, which is the habit the report is meant to end.
    total?: (rows: T[]) => ReactNode;
    // Starts invisible; still searchable and offered in the Columns picker. For wide
    // sheet-format tables whose long tail matters but should not open by default.
    hidden?: boolean;
  }[];
  rows: T[];
  onRowClick?: (row: T) => void;
  empty?: string;
  cardTitle?: (row: T) => ReactNode;
  pageSize?: number;
  defaultSort?: { key: string; dir: "asc" | "desc" };
  // QA-580 (-182): the unique-entry picker is REPORT-ONLY, by contract. REQ-397 says it in so
  // many words - "Scope: the report only… Other tables' pickers must be byte-for-byte
  // unchanged, and a check must prove it" - and -179 put the rewrite into this shared
  // component with no gate. A checker opened the second grouped table (Batches -> Planning)
  // and found the damage: it has colliding labels ACROSS groups - TOT -> Starts and
  // Batch -> Starts - and merging on label alone welded them, so one click hid both an
  // unrelated TOT date and the batch date, with no way to keep one. It also produced `Batch`
  // one line above `Batch x5`: one word naming two things, created by the change whose whole
  // purpose was to stop one word naming several things.
  //
  // Opt-in, so every other picker renders exactly as it did before.
  pickerMode?: "unique";
  // QA-544: how many LEADING columns stay put while the rest scroll sideways. Frozen columns get
  // an explicit width so their offsets are computable; omit it and nothing changes.
  freeze?: number;
  searchable?: boolean;   // default: only tables with >10 rows get the search box
  initialSearch?: string; // seeds (and follows) the ?q= deep link from global search
  resizable?: boolean;
  loading?: boolean;      // true while the page's fetch is in flight — skeleton, not "empty"
  storageKey?: string;    // stable identity for the saved column choice (falls back to colSig)
  // -141 (QA-294): given the FILTERED rows, not the page. Returns whatever the caller wants to
  // sum — it is a strip, not a schema, because which columns are numeric is the page's business.
  totals?: (rows: T[]) => ReactNode;
  // candidates-bulk-archive-restore-ux: a light row tint for rows the caller considers
  // "selected" (its own checkbox/Set — DataTable has no selection concept of its own). Optional
  // and additive; every caller that doesn't pass it renders exactly as before.
  isSelected?: (row: T) => boolean;
  // R8 (QA-2845): a "Download Excel" button in the toolbar for a table whose caller can export what it
  // shows. DataTable owns the column picker, the search and the funnel filters, so it is the only place
  // that knows which columns are visible and which rows survive the filters - the caller gets exactly
  // that, at click time: the visible LABELLED column keys in display order, and EVERY row that matches
  // the current search and filters (not just the page on screen). Optional and additive: a table that
  // passes nothing renders exactly as before.
  exportAction?: { label?: string; busy?: boolean; onClick: (v: { visibleKeys: string[]; rows: T[] }) => void };
}) {
  type Col = (typeof columns)[0];
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(
    defaultSort ? { key: defaultSort.key, dir: defaultSort.dir === "desc" ? -1 : 1 } : null,
  );
  const [query, setQuery] = useState(initialSearch ?? "");
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  // Popover position is fixed-viewport — an absolute popover inside the overflow-x-auto
  // scroll container would be clipped by it.
  const [openFilter, setOpenFilter] = useState<{ key: string; x: number; y: number } | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});

  // ---- top scrollbar (2026-08-14, Umesh: "scroller sabse neeche hai — user ko dikhna
  // chahiye ki scroll kar sakte hain") — a thin bar ABOVE the table, scroll-synced both
  // ways with the real container; renders only when the table actually overflows. ----
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollW, setScrollW] = useState(0);
  useEffect(() => {
    const el = bodyScrollRef.current;
    if (!el) return;
    const measure = () => setScrollW(el.scrollWidth > el.clientWidth + 2 ? el.scrollWidth : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const syncing = useRef(false);
  const syncScroll = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to || syncing.current) return;
    syncing.current = true;
    to.scrollLeft = from.scrollLeft;
    syncing.current = false;
  };

  // ---- column visibility (2026-08-13, Umesh: "only selected columns visible ho") ----
  // Only EXPLICIT user choices are stored; an unchosen column follows its hidden default —
  // so a page that later adds a column shows it without fighting a stale saved map.
  // localStorage is read in an effect, not the initializer: this component SSR-prerenders,
  // and a server/client visibility mismatch would be a hydration error.
  const colSig = columns.map((c) => c.key).join("|");
  const storeId = `dt-cols:${storageKey ?? colSig}`;
  const [colChoice, setColChoice] = useState<Record<string, boolean>>({});
  const [pickerAt, setPickerAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    try { const raw = localStorage.getItem(storeId); setColChoice(raw ? JSON.parse(raw) : {}); } catch { setColChoice({}); }
  }, [storeId]);
  const setColVisible = (key: string, v: boolean) => setColChoice((c) => {
    const next = { ...c, [key]: v };
    try { localStorage.setItem(storeId, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const resetCols = () => { setColChoice({}); try { localStorage.removeItem(storeId); } catch { /* private mode */ } };
  // Label-less columns are action cells (checkboxes, edit buttons) — hiding one would break
  // the row's function, so they are always visible and never offered in the picker.
  const isColVisible = (c: Col) => !c.label || (colChoice[c.key] ?? !c.hidden);
  const visCols = columns.filter(isColVisible);
  const pickable = columns.filter((c) => c.label);

  useEffect(() => { if (initialSearch !== undefined) setQuery(initialSearch); }, [initialSearch]);
  // A different result set, ordering, search or filter all belong on page 1 — the old clamp
  // kept a stale page number when a filter shrank the rows.
  const filterSig = Object.entries(filters).map(([k, v]) => `${k}:${v.join(",")}`).join(";");
  useEffect(() => { setPage(1); }, [rows.length, sort?.key, sort?.dir, query, filterSig]);
  useEffect(() => {
    if (!openFilter && !pickerAt) return;
    const h = (e: Event) => { if (!(e.target as HTMLElement)?.closest?.("[data-dt-pop]")) { setOpenFilter(null); setPickerAt(null); } };
    document.addEventListener("pointerdown", h);
    return () => document.removeEventListener("pointerdown", h);
  }, [openFilter, pickerAt]);

  // One text accessor feeds search AND filters: filterText ?? sortValue ?? raw value, with
  // populated refs ({name}/{code}) and arrays flattened — location/program/trainer columns
  // become searchable with zero call-site changes.
  const textOf = (c: Col, r: T): string => {
    if (c.filterText) return c.filterText(r) ?? "";
    if (c.sortValue) { const v = c.sortValue(r); return v == null ? "" : String(v); }
    const raw = (r as any)[c.key];
    if (raw == null) return "";
    if (Array.isArray(raw)) return raw.map((x: any) => (x && typeof x === "object" ? x.name ?? x.code ?? "" : x)).join(" ");
    if (typeof raw === "object") return (raw as any).name ?? (raw as any).code ?? "";
    return String(raw);
  };

  // Distinct values per column decide which headers get a funnel. Memo keys on the data +
  // column keys — a filterText closing over other page state would show stale counts.
  const distincts = useMemo(() => {
    const m: Record<string, Map<string, number>> = {};
    for (const c of columns) {
      if (c.filterable === false || !c.label) continue; // empty label = action column
      const vals = new Map<string, number>();
      let capped = false;
      for (const r of rows) {
        const t = textOf(c, r).trim();
        if (t) vals.set(t, (vals.get(t) ?? 0) + 1);
        if (vals.size > 25 && c.filterable !== true) { capped = true; break; }
      }
      // filterable:true always shows its funnel — even one distinct value (2026-08-13, Umesh:
      // the Program funnel vanished on a view where every batch was the same job role, which
      // read as "filter missing", not "nothing to narrow").
      if (!capped && (vals.size >= 2 || (c.filterable === true && vals.size >= 1))) m[c.key] = vals;
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, colSig]);

  // rows → search → column filters → sort → paginate
  let view = rows;
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length) {
    view = view.filter((r) => {
      const hay = columns.map((c) => textOf(c, r)).join(" ").toLowerCase();
      return tokens.every((t) => hay.includes(t)); // every word must hit somewhere in the row
    });
  }
  for (const [k, sel] of Object.entries(filters)) {
    if (!sel.length) continue;
    const fc = columns.find((x) => x.key === k);
    if (!fc) continue;
    view = view.filter((r) => sel.includes(textOf(fc, r).trim()));
  }
  if (sort) {
    const col = columns.find((c) => c.key === sort.key);
    const val = (r: T) => (col?.sortValue ? col.sortValue(r) : (r as any)[sort.key]);
    view = [...view].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // empties last, both directions
      if (vb == null) return -1;
      const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return cmp * sort.dir;
    });
  }

  const pages = Math.max(1, Math.ceil(view.length / pageSize));
  const cur = Math.min(page, pages);
  const slice = view.slice((cur - 1) * pageSize, cur * pageSize);
  // While the fetch is in flight an empty list means "don't know yet", not "nothing here" —
  // blanks-that-become-data read as broken (Umesh 2026-08-13). Pulse a skeleton instead.
  if (!rows.length && loading) {
    return (
      <div className="animate-pulse rounded-xl border border-gray-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,.04)]">
        <div className="mb-3 h-4 w-1/3 rounded bg-gray-100" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="mb-2.5 flex gap-3">
            <div className="h-3.5 w-1/4 rounded bg-gray-100" />
            <div className="h-3.5 w-1/6 rounded bg-gray-100" />
            <div className="h-3.5 w-1/3 rounded bg-gray-100" />
            <div className="h-3.5 w-1/5 rounded bg-gray-100" />
          </div>
        ))}
        <div className="mt-3 text-center text-xs text-gray-400">Loading…</div>
      </div>
    );
  }
  if (!rows.length) return <div className="rounded-xl border border-dashed bg-white p-10 text-center text-sm text-gray-400">{empty ?? "Nothing here yet"}</div>;
  const cell = (c: Col, r: T, i: number) => c.render ? c.render(r, { index: i, rows: slice }) : String((r as any)[c.key] ?? "—");
  const headerCell = (c: Col) => {
    // QA-1074: the hint rides on the header itself, so it is reachable whether or not the column
    // sorts. `?? "Sort"` keeps the existing tooltip on every column that declares none.
    if (!c.sortable) return c.hint ? <span title={c.hint} className="cursor-help border-b border-dotted border-gray-300">{c.label}</span> : c.label;
    const is = sort?.key === c.key;
    return (
      // QA-584 (-183): `whitespace-nowrap` on the LABEL, not more pixels on the width. A checker
      // measured why the last attempt missed: the widths were sized against a funnel-less header,
      // and the filter funnel costs 16px (12 + a 4px gap), so `In training` and `No verdict` need
      // 126 and shipped at 122/124 — five of 27 headers still on two lines, which is the complaint
      // Umesh made at 19:55 about `IN TRG`, one release after I said it was fixed.
      //
      // Adding 4px would have fixed today and broken later: the funnel only appears at 2–25
      // distinct values, so `Not approved` fits at 140 until the data grows one more distinct
      // value and then needs 145. A width rule that depends on the data is a bug with a delay on
      // it. Refusing to wrap does not care how wide the column is, and a reader who wants it
      // narrower can still drag it.
      <button className="flex items-center gap-1 whitespace-nowrap font-semibold uppercase tracking-wider hover:text-gray-600"
        onClick={() => setSort(is && sort!.dir === -1 ? null : { key: c.key, dir: is ? -1 : 1 })}
        title={c.hint ?? "Sort"}>
        {c.label}
        <span className={is ? "text-blue-600" : "text-gray-300"}>{is ? (sort!.dir === 1 ? "▲" : "▼") : "↕"}</span>
      </button>
    );
  };
  const clearAll = () => { setQuery(""); setFilters({}); };
  const funnel = (c: Col) => distincts[c.key] && (
    <button data-dt-pop title="Filter" type="button"
      className={filters[c.key]?.length ? "text-blue-600" : "text-gray-300 hover:text-gray-500"}
      onClick={(e) => {
        e.stopPropagation();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setOpenFilter(openFilter?.key === c.key ? null : { key: c.key, x: Math.max(8, Math.min(r.left, window.innerWidth - 248)), y: r.bottom + 4 });
      }}>⏷</button>
  );
  const startResize = (key: string) => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault(); e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest("th");
    if (!th) return;
    const startX = e.clientX, startW = th.getBoundingClientRect().width;
    const move = (ev: PointerEvent) => setWidths((w) => ({ ...w, [key]: Math.max(60, Math.round(startW + ev.clientX - startX)) }));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // QA-544 (-176) — Umesh, reading the report: "first two columns ho jayenge… woh FREEZE rahe, taaki
  // jab hum horizontal scroll karein to tab bhi dikhe ki center se related hum report dekh rahe
  // hain." The report is four job roles of five figures plus a seven-column Grand Total group, so
  // the centre name leaves the screen almost immediately and every figure after it is unattributed.
  // Built HERE rather than in the report, because the planning table (18 columns) and the locations
  // grid have the same problem — one definition, per ARCHITECTURE section 3.
  //
  // Sticky-left needs a KNOWN pixel offset, and this table normally lets the browser size columns.
  // So freezing forces explicit widths on the frozen columns only: they become deterministic, the
  // offsets are computable, and every column after them is laid out exactly as before.
  const freezeN = Math.min(freeze ?? 0, visCols.length);
  const frozenW = (c: Col) => widths[c.key] ?? c.minWidth ?? (c.label ? 130 : 48);
  const frozenLeft: number[] = [];
  for (let i = 0, acc = 0; i < freezeN; i++) { frozenLeft.push(acc); acc += frozenW(visCols[i]); }
  // A frozen cell must paint an OPAQUE background or the scrolling columns show through it, and it
  // must sit above them in z-order. The header is already sticky vertically; a frozen header cell
  // is sticky in both directions at once, which is why its z is the highest of the three.
  // candidates-bulk-archive-restore-ux: `selected` only matters for the "body" kind — a frozen
  // body cell paints its own opaque background, so a selected row's tint would stop dead at the
  // frozen column's edge (the same split-row bug the group-hover comment above already
  // describes) unless the frozen cell matches it.
  const frozenCell = (i: number, kind: "head" | "body" | "foot", selected?: boolean) =>
    i >= freezeN ? {} : {
      className: "sticky " + (kind === "head" ? "z-[7] bg-gray-50" : kind === "foot" ? "z-[3] bg-gray-50"
        : selected ? "z-[2] bg-blue-50 group-hover:bg-blue-50/60" : "z-[2] bg-white group-hover:bg-blue-50/40")
        + (i === freezeN - 1 ? " border-r border-gray-200" : ""),
      style: { left: frozenLeft[i] },
    };

  const anyWidth = Object.keys(widths).length > 0 || freezeN > 0;
  // Every table gets a min-width floor from its columns (2026-08-13, Umesh: "horizontal
  // scroller daal jahan needful hai" — without a floor, wide tables crushed every column
  // into unreadable slivers instead of scrolling). Below the floor the overflow-x-auto
  // wrapper scrolls; on a wide screen nothing changes. Resizing keeps its fixed layout.
  // The floor counts only VISIBLE columns — hiding half the sheet should shrink the scroll.
  const colFloor = (c: Col) => c.minWidth ?? (c.label ? 130 : 48);
  const tableStyle = anyWidth ? {
    tableLayout: "fixed" as const,
    minWidth: visCols.reduce((s, c) => s + (widths[c.key] ?? colFloor(c)), 0),
  } : { minWidth: visCols.reduce((s, c) => s + colFloor(c), 0) };
  const activeFilters = Object.entries(filters).filter(([, v]) => v.length);
  const showSearch = searchable ?? rows.length > 10;
  const hiddenCount = pickable.length - pickable.filter(isColVisible).length;
  const userHiddenCount = pickable.filter((c) => !c.hidden && colChoice[c.key] === false).length;
  // The toolbar always renders now — the Columns picker lives on every table by design.
  const toolbar = (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      {showSearch && (
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all columns…"
          className="h-8 w-56 rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm focus:border-blue-500 focus:bg-white focus:outline-none" />
      )}
      {activeFilters.map(([k, v]) => (
        <button key={k} title="Clear this filter" onClick={() => setFilters((f) => ({ ...f, [k]: [] }))}
          className="rounded-full border border-blue-300 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
          {columns.find((c) => c.key === k)?.label ?? k}: {v.length === 1 ? v[0] : `${v.length} selected`} ×
        </button>
      ))}
      {(query || activeFilters.length > 0) && (
        <button className="text-xs font-medium text-blue-700 hover:underline" onClick={clearAll}>Clear</button>
      )}
      {/* R1b (QA-2846, sir: "column 3 hidden kyun aa raha hai?"): a column a person hid used to leave only
          a small "Columns (N hidden)" label behind, and the choice lives in THIS browser's storage - so
          on a screen shared in a meeting a column simply was not there and nothing said why. The chip
          says it in words, next to the table, and Reset is one click. It counts columns the person hid
          from the DEFAULT view; a column that is optional (hidden by default) is not "hidden by you". */}
      {userHiddenCount > 0 && (
        <span data-dt-hidden-chip className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
          {userHiddenCount} column{userHiddenCount === 1 ? "" : "s"} hidden
          <span aria-hidden="true">·</span>
          <button type="button" data-dt-hidden-reset className="font-semibold underline hover:text-amber-900" onClick={resetCols}>Reset</button>
        </span>
      )}
      <span className="ml-auto flex items-center gap-2">
        {view.length !== rows.length && <span className="text-xs text-gray-400">{view.length} of {rows.length}</span>}
        {exportAction && (
          <button type="button" data-dt-export disabled={exportAction.busy || !view.length}
            title="Download the columns you can see, for every row that matches the current search and filters"
            className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-blue-300 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => exportAction.onClick({ visibleKeys: visCols.filter((c) => c.label).map((c) => c.key), rows: view })}>
            {exportAction.busy ? "Preparing…" : (exportAction.label ?? "Download Excel")}
          </button>
        )}
        <button data-dt-pop type="button" title="Choose which columns are visible"
          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${hiddenCount ? "border-blue-300 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-500 hover:bg-gray-50"}`}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setPickerAt(pickerAt ? null : { x: Math.max(8, Math.min(r.right - 240, window.innerWidth - 248)), y: r.bottom + 4 });
          }}>
          Columns{hiddenCount ? ` (${hiddenCount} hidden)` : ""} ⏷
        </button>
      </span>
    </div>
  );
  const noMatch = (
    <>No rows match — <button className="font-medium text-blue-700 hover:underline" onClick={clearAll}>clear search &amp; filters</button></>
  );
  // The picker lists every labelled column with a checkbox; unticked = hidden. Action
  // columns never appear here. Reset returns to the page's own defaults.
  const pickerPop = pickerAt && (
    <div data-dt-pop style={{ position: "fixed", left: pickerAt.x, top: pickerAt.y }}
      className="z-50 max-h-72 w-60 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 text-xs shadow-lg">
      <div className="px-1.5 pb-1 font-semibold uppercase tracking-wider text-gray-400">Visible columns</div>
      {/* QA-555 (-176) — on a GROUPED table this list was unusable. Umesh, on the report: "isme
          bahut saari duplicate entries hai, bas unique ones hi aani chahiye." He was reading
          twenty-eight rows of which twenty-five said Target / Appr. / Mob. / In trg / Passed over
          and over, because five figures repeat under every job role and again under Grand Total.
          Nothing in the list said WHICH job role, so no entry could be told from any other.

          Sectioned by the banner group instead, with a group-level toggle - so the entries are
          distinct within their section AND the useful action on a four-job-role report becomes
          possible: hide a whole job role at once, rather than un-ticking five identical rows and
          hoping they were the right five. Ungrouped tables render exactly as before. */}
      {(() => {
        // QA-538 (-179): -176 SECTIONED this list by group and that was not what Umesh asked for.
        // His words were "isme bahut saari duplicate entries hai, bas UNIQUE ones hi aani chaiye",
        // and a checker measured what shipped: 34 entries with 20 exact repeats. Grouping made the
        // repeats legible; it did not remove them. Reading "Mobilised" five times still means
        // reading it five times.
        //
        // So the list is now built from what a person actually wants to switch off, and each thing
        // appears ONCE:
        //   - the ungrouped columns as themselves (Batch Location, Status)
        //   - each MEASURE once, toggling every column that carries that label
        //   - each GROUP once, toggling that whole job role
        // Nine plus five instead of thirty-four, no entry repeated, and both actions still
        // available - "hide Mobilised everywhere" and "hide this job role" are different jobs and
        // the old list could do neither without hunting.
        // Not the report -> the -178 sectioned list, unchanged.
        if (pickerMode !== "unique") {
          const sections: { group?: string; cols: Col[] }[] = [];
          for (const c of pickable) {
            const last = sections[sections.length - 1];
            if (last && last.group === c.group) last.cols.push(c);
            else sections.push({ group: c.group, cols: [c] });
          }
          const row = (c: Col) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50">
              <input type="checkbox" checked={colChoice[c.key] ?? !c.hidden} onChange={(e) => setColVisible(c.key, e.target.checked)} />
              <span className="min-w-0 flex-1 truncate text-gray-700" title={c.group ? `${c.group} — ${c.label}` : c.label}>{c.label}</span>
            </label>
          );
          return sections.map((sec, i) => sec.group ? (
            <div key={sec.group + i} className="mt-1 border-t border-gray-100 pt-1">
              <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 font-semibold text-gray-600 hover:bg-gray-50">
                <input type="checkbox"
                  checked={sec.cols.some((c) => colChoice[c.key] ?? !c.hidden)}
                  onChange={(e) => sec.cols.forEach((c) => setColVisible(c.key, e.target.checked))} />
                <span className="min-w-0 flex-1 truncate" title={sec.group}>{sec.group}</span>
              </label>
              <div className="pl-4">{sec.cols.map(row)}</div>
            </div>
          ) : <div key={"_" + i}>{sec.cols.map(row)}</div>);
        }
        const ungrouped = pickable.filter((c) => !c.group);
        const grouped = pickable.filter((c) => c.group);
        const measures: { label: string; cols: Col[] }[] = [];
        for (const c of grouped) {
          const hit = measures.find((m) => m.label === c.label);
          if (hit) hit.cols.push(c); else measures.push({ label: c.label, cols: [c] });
        }
        const groups: { group: string; cols: Col[] }[] = [];
        for (const c of grouped) {
          const hit = groups.find((g) => g.group === c.group);
          if (hit) hit.cols.push(c); else groups.push({ group: c.group!, cols: [c] });
        }
        // A set is ON when ANY of its columns is on, and clicking sets them all - the only rule
        // that behaves the same whether the set is one column or twenty.
        const setRow = (key: string, label: string, cols: Col[], strong?: boolean) => (
          <label key={key} className={"flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50 " + (strong ? "font-semibold text-gray-600" : "text-gray-700")}>
            <input type="checkbox"
              checked={cols.some((c) => colChoice[c.key] ?? !c.hidden)}
              onChange={(e) => cols.forEach((c) => setColVisible(c.key, e.target.checked))} />
            <span className="min-w-0 flex-1 truncate" title={cols.length > 1 ? `${label} — ${cols.length} columns` : label}>
              {label}{cols.length > 1 && <span className="ml-1 font-normal text-gray-400">×{cols.length}</span>}
            </span>
          </label>
        );
        return (
          <>
            {ungrouped.map((c) => setRow(c.key, c.label, [c]))}
            {measures.length > 0 && (
              <div className="mt-1 border-t border-gray-100 pt-1">
                {measures.map((m) => setRow("m:" + m.label, m.label, m.cols))}
              </div>
            )}
            {groups.length > 0 && (
              <div className="mt-1 border-t border-gray-100 pt-1">
                <div className="px-1.5 pb-1 text-[10px] uppercase tracking-wider text-gray-400">By job role</div>
                {groups.map((g) => setRow("g:" + g.group, g.group, g.cols, true))}
              </div>
            )}
          </>
        );
      })()}
      <button className="mt-1 w-full rounded border px-2 py-1 font-medium text-gray-600 hover:bg-gray-50" onClick={resetCols}>
        Reset to default
      </button>
    </div>
  );
  const filterPop = openFilter && distincts[openFilter.key] && (
    <div data-dt-pop style={{ position: "fixed", left: openFilter.x, top: openFilter.y }}
      className="z-50 max-h-64 w-60 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 text-xs shadow-lg">
      {[...distincts[openFilter.key].entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([val, count]) => (
        <label key={val} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-gray-50">
          <input type="checkbox" checked={(filters[openFilter.key] ?? []).includes(val)}
            onChange={(e) => setFilters((f) => ({
              ...f,
              [openFilter.key]: e.target.checked ? [...(f[openFilter.key] ?? []), val] : (f[openFilter.key] ?? []).filter((x) => x !== val),
            }))} />
          <span className="min-w-0 flex-1 truncate text-gray-700" title={val}>{val}</span>
          <span className="text-gray-400">{count}</span>
        </label>
      ))}
      <button className="mt-1 w-full rounded border px-2 py-1 font-medium text-gray-600 hover:bg-gray-50"
        onClick={() => { setFilters((f) => ({ ...f, [openFilter.key]: [] })); setOpenFilter(null); }}>Clear</button>
    </div>
  );
  const totalsStrip = totals ? (
    <div className="border-t bg-gray-50/70 px-3 py-2 text-xs">{totals(view)}</div>
  ) : null;
  const pager = pages > 1 && (
    <div className="flex items-center justify-between border-t bg-white px-3 py-2 text-xs text-gray-500">
      <span>Showing {(cur - 1) * pageSize + 1}–{Math.min(cur * pageSize, view.length)} of {view.length}</span>
      <span className="flex items-center gap-1">
        <button disabled={cur === 1} onClick={() => setPage(cur - 1)} className="rounded-md border px-2 py-1 disabled:opacity-40">‹</button>
        {Array.from({ length: Math.min(pages, 5) }, (_, i) => {
          const p = pages <= 5 ? i + 1 : Math.max(1, Math.min(cur - 2, pages - 4)) + i;
          return (
            <button key={p} onClick={() => setPage(p)}
              className={`rounded-md px-2.5 py-1 ${p === cur ? "bg-blue-600 font-semibold text-white" : "border hover:bg-gray-50"}`}>{p}</button>
          );
        })}
        <button disabled={cur === pages} onClick={() => setPage(cur + 1)} className="rounded-md border px-2 py-1 disabled:opacity-40">›</button>
      </span>
    </div>
  );
  return (
    <>
      {toolbar}
      <div className="hidden overflow-hidden rounded-xl border border-gray-200/80 bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)] md:block">
        {scrollW > 0 && (
          <div ref={topScrollRef} onScroll={() => syncScroll(topScrollRef.current, bodyScrollRef.current)}
            className="dt-scroll overflow-x-auto border-b border-gray-100" title="Scroll sideways — more columns">
            <div style={{ width: scrollW, height: 8 }} />
          </div>
        )}
        {/* 2026-08-14 (Umesh): "top columns and the scroller should be static … in each and
            every table" — the table scrolls INSIDE this container (max-h) so the header row
            can stick to its top; sticky lives on the th cells (thead-sticky is unreliable),
            and the bg must be opaque or data rows ghost through while scrolling. */}
        <div ref={bodyScrollRef} onScroll={() => syncScroll(bodyScrollRef.current, topScrollRef.current)} className="dt-scroll max-h-[72vh] overflow-auto">
          <table className="w-full text-sm" style={tableStyle}>
            {anyWidth && <colgroup>{visCols.map((c, i) => (
              // A frozen column always carries an explicit width — that is what makes its
              // neighbour's `left` offset knowable.
              //
              // QA-581 (-182): EVERY column now carries one, and the reason is a defect a checker
              // measured rather than a preference. `anyWidth` turns on `table-layout: fixed`, and
              // freeze={2} turns `anyWidth` on — so on the report the 27 unfrozen columns had no
              // width here, fixed layout split the remainder EQUALLY, and every one of them
              // rendered at exactly 103px. `minWidth` only ever reached the table's min-width sum;
              // it never reached a column. So -179 raised those numbers to 92–120 to stop the
              // labels wrapping, and seven header cells kept wrapping anyway, including the exact
              // complaint Umesh made: `In training` on two lines, the same shape as `IN TRG`.
              <col key={c.key} style={{ width: widths[c.key] ?? (i < freezeN ? frozenW(c) : colFloor(c)) }} />
            ))}</colgroup>}
            <thead className="text-left text-[11px] uppercase tracking-wider text-gray-400">
              {visCols.some((c) => c.group) && (
                <tr>
                  {(() => {
                    // Consecutive columns sharing a group become one banner cell. Non-grouped
                    // columns (the row label) span both header rows so the two lines stay aligned.
                    //
                    // QA-562 (-177): this cell used to render `{s.group ?? ""}` - so on a grouped
                    // table an UNGROUPED column got a BLANK header here, and the second header row
                    // renders only grouped columns, so its label, its sort control and its FUNNEL
                    // were rendered nowhere at all. Institution has had no header since -170 and
                    // nobody noticed, because a row label is recognisable without one. Then -176
                    // added a Status column for the one thing Umesh actually asked for - "agar main
                    // sirf approved ko filter out karna chahun toh woh kar sakoon" - and it landed
                    // in the same hole: the column shipped, the data shipped, and the control that
                    // makes it worth having was never drawn. Measured on live -176:
                    // hasStatusHeader false, funnels 20, none of them on Status.
                    //
                    // So an ungrouped span now renders its own column's header, exactly as the
                    // second row would have. Same headerCell() and funnel() - no second copy.
                    const spans: { group?: string; n: number; col?: Col; at: number }[] = [];
                    let at = 0;
                    for (const c of visCols) {
                      const last = spans[spans.length - 1];
                      if (last && last.group === c.group && c.group) last.n += 1;
                      else spans.push({ group: c.group, n: 1, col: c.group ? undefined : c, at });
                      at++;
                    }
                    return spans.map((s, i) => {
                      // QA-557: the frozen columns are ungrouped ones, and they live in THIS row.
                      // -176 applied the freeze to the second header row only, so on live the body
                      // cells stayed put and their headers scrolled away with the figures.
                      const f = s.col ? frozenCell(s.at, "head") : {} as { className?: string; style?: object };
                      return (
                        <th key={s.group ?? "_" + i} colSpan={s.n} rowSpan={s.group ? 1 : 2} style={f.style}
                          className={"sticky top-0 border-b border-gray-100 bg-gray-50 px-3.5 pt-3 pb-1 font-semibold "
                            + (s.group ? "z-[6] border-l border-gray-200 text-center text-gray-600" : "text-left align-bottom " + (f.className ?? "z-[6]"))}>
                          {s.col ? (
                            <span className="flex items-center gap-1">
                              {headerCell(s.col)}
                              {funnel(s.col)}
                            </span>
                          ) : s.group}
                          {s.col && resizable && (
                            <span onPointerDown={startResize(s.col.key)}
                              onDoubleClick={() => setWidths((w) => { const { [s.col!.key]: _drop, ...rest } = w; return rest; })}
                              title="Drag to resize · double-click to reset"
                              className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-blue-300" />
                          )}
                        </th>
                      );
                    });
                  })()}
                </tr>
              )}
              <tr>
                {visCols.filter((c) => !visCols.some((x) => x.group) || c.group).map((c) => {
                  const fi = visCols.indexOf(c); const f = frozenCell(fi, "head");
                  return (
                  <th key={c.key} style={f.style}
                    className={"sticky top-0 border-b border-gray-100 bg-gray-50 px-3.5 py-3 font-semibold " + (f.className ?? "z-[5]")}>
                    <span className="flex items-center gap-1">
                      {headerCell(c)}
                      {funnel(c)}
                    </span>
                    {resizable && (
                      <span onPointerDown={startResize(c.key)}
                        onDoubleClick={() => setWidths((w) => { const { [c.key]: _drop, ...rest } = w; return rest; })}
                        title="Drag to resize · double-click to reset"
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-blue-300" />
                    )}
                  </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {slice.length === 0 ? (
                <tr><td colSpan={visCols.length} className="px-3.5 py-8 text-center text-sm text-gray-400">{noMatch}</td></tr>
              ) : slice.map((r, i) => (
                // `group` so a frozen cell can follow the row's hover. A frozen cell paints its own
                // opaque background, so without this the row highlights and the frozen columns stay
                // white — the row visibly splits in two as the pointer crosses it.
                <tr key={r._id ?? i} onClick={() => onRowClick?.(r)}
                  className={"group " + (isSelected?.(r) ? "bg-blue-50 " : "") + (onRowClick ? "cursor-pointer transition-colors hover:bg-blue-50/40" : "")}>
                  {/* align-top: a tall cell (multi-line old→new diff) reads row-wise only if
                      its siblings start at the same line, not floating mid-air. */}
                  {visCols.map((c, ci) => {
                    const f = frozenCell(ci, "body", isSelected?.(r));
                    return <td key={c.key} style={f.style} className={"break-words px-3.5 py-3 align-top " + (f.className ?? "")}>{cell(c, r, i)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
            {visCols.some((c) => c.total) && (
              // Totals are computed over the FILTERED rows, not the page: the number has to answer
              // "what is on screen right now", or filtering the table would quietly leave a total
              // describing something else.
              <tfoot className="text-[13px]">
                <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
                  {visCols.map((c, i) => {
                    const f = frozenCell(i, "foot");
                    return (
                      <td key={c.key} style={f.style} className={"px-3.5 py-3 " + (f.className ?? "")}>
                        {c.total ? c.total(view) : i === 0 ? "All centres" : null}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {totalsStrip}
        {pager}
      </div>
      <div className="space-y-2 md:hidden">
        {slice.length === 0 && (
          <div className="rounded-xl border border-dashed bg-white p-6 text-center text-sm text-gray-400">{noMatch}</div>
        )}
        {slice.map((r, i) => (
          <div key={r._id ?? i} onClick={() => onRowClick?.(r)} className={`rounded-xl border bg-white p-3 shadow-sm ${onRowClick ? "cursor-pointer active:bg-blue-50" : ""}`}>
            {cardTitle && <div className="mb-1.5 font-medium">{cardTitle(r)}</div>}
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              {/* A label-less column (the actions cell) used to render a bare ": " before its
                  button, and a column already shown as the card title was repeated underneath
                  it — "07 Aug 2026" with "Date: 07 Aug 2026" below (audit F-005 screenshots). */}
              {visCols.filter((c) => c.mobile !== false).map((c) => (
                <div key={c.key}>
                  {c.label ? <span className="text-xs text-gray-400">{c.label}: </span> : null}
                  {cell(c, r, i)}
                </div>
              ))}
            </div>
          </div>
        ))}
        {totalsStrip}
        {pager}
      </div>
      {filterPop}
      {pickerPop}
    </>
  );
}

// ---- Copy affordances (2026-08-13). alert() text is not selectable, and 4 copy buttons
// gave no feedback at all — every copy now either flashes "Copied ✓" in place or lands in
// a ShareLinkPanel whose readonly input keeps the text selectable. ----

// navigator.clipboard needs a secure context; the textarea path covers plain-http LAN use.
export async function copyText(t: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = t;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { return document.execCommand("copy"); } finally { ta.remove(); }
  }
}

export function useCopied(ms = 1500) {
  const [copied, setCopied] = useState(false);
  const copy = async (t: string) => { await copyText(t); setCopied(true); setTimeout(() => setCopied(false), ms); };
  return { copied, copy };
}

// Per-instance state — in a list of copy links only the clicked row flashes.
export function CopyBtn({ text, children = "Copy", className }: { text: string; children?: ReactNode; className?: string }) {
  const { copied, copy } = useCopied();
  return (
    <button type="button" className={className ?? "font-medium text-blue-700 hover:underline"}
      onClick={(e) => { e.stopPropagation(); copy(text); }}>
      {copied ? <span className="font-medium text-green-700">Copied ✓</span> : children}
    </button>
  );
}

export function ShareLinkPanel({ label, link, hint, onDismiss }: {
  label: string; link: string; hint?: string; onDismiss: () => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm">
      <span className="shrink-0 font-medium text-blue-900">{label}</span>
      <input readOnly value={link} onFocus={(e) => e.currentTarget.select()}
        className="min-w-0 flex-1 select-all rounded-md border border-blue-200 bg-white px-2 py-1 font-mono text-xs text-gray-800" />
      <CopyBtn text={link} className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100" />
      <a className="text-xs font-medium text-green-700 hover:underline" target="_blank" rel="noreferrer"
        href={`https://wa.me/?text=${encodeURIComponent(link)}`}>WhatsApp</a>
      <button onClick={onDismiss} className="ml-1 font-bold text-blue-400 hover:text-blue-700">×</button>
      {hint && <span className="w-full text-xs text-blue-700/80">{hint}</span>}
    </div>
  );
}

// 2026-08-13 (Manish): every row says where it came from, and the source opens the exact sheet
// tab — "us source pe click karte hi us sheet ke us tab pe chale jayen, taaki pata rahe accha
// yeh data galat hai, hallucinated hai, ya exact accurate hai". Rows born in the app say so.
export function SourceCell({ source, fallback = "Entered in ERP" }: { source?: string | null; fallback?: string }) {
  const link = sourceLink(source);
  if (!link) return <span className="text-xs text-gray-400">{source || fallback}</span>;
  return (
    <a href={link.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
      title={`Open the "${link.tab}" tab in the client workbook`}
      className="text-xs font-medium text-blue-700 hover:underline">
      {link.tab} <span className="text-gray-400">↗</span>
    </a>
  );
}

// -111 (Umesh 18/08): "notification aata hai aur wahin reh jaata hai — 10-15 second me hat jaye, ya
// user ke paas cut karne ka option ho." Both. A notice that TELLS you something (success/info) has
// a × and leaves on its own after ~15s, with a thin bar so it is visibly leaving and hover pauses it.
// A notice that STOPS you (error) has the × and never auto-hides — you have to read it. Until now
// there was no such component at all: successes were inline blocks that stayed until reload, and
// errors were ErrorBanner, which now renders through this.
export function Notice({ kind = "info", children, onDismiss, autoHideMs }: {
  kind?: "success" | "info" | "error"; children: ReactNode; onDismiss?: () => void; autoHideMs?: number;
}) {
  const hide = autoHideMs ?? (kind === "error" ? 0 : 15_000);
  const [paused, setPaused] = useState(false);
  const [left, setLeft] = useState(hide);
  useEffect(() => {
    if (!hide || !onDismiss) return;
    if (paused) return;
    const started = Date.now();
    const from = left;
    const t = setInterval(() => {
      const remain = from - (Date.now() - started);
      if (remain <= 0) { clearInterval(t); onDismiss(); } else setLeft(remain);
    }, 100);
    return () => clearInterval(t);
  }, [paused, hide]); // eslint-disable-line react-hooks/exhaustive-deps
  const tone = kind === "error" ? "border-red-200 bg-red-50 text-red-700"
    : kind === "success" ? "border-green-200 bg-green-50 text-green-800"
      : "border-blue-200 bg-blue-50 text-blue-900";
  const bar = kind === "success" ? "bg-green-400" : "bg-blue-400";
  return (
    <div role={kind === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      className={`relative mb-3 overflow-hidden rounded-lg border px-4 py-2.5 text-sm ${tone}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        {onDismiss && <button onClick={onDismiss} aria-label="Dismiss" className="ml-1 shrink-0 font-bold leading-none opacity-70 hover:opacity-100">×</button>}
      </div>
      {!!hide && onDismiss && (
        <div className={`absolute bottom-0 left-0 h-0.5 ${bar} opacity-60`} style={{ width: `${Math.max(0, (left / hide) * 100)}%`, transition: "width 100ms linear" }} />
      )}
    </div>
  );
}

// Errors keep their old name and behaviour (never auto-hide); the ledger codes are stripped at this
// door too (-111), the client twin of apiHandler's plain().
export function ErrorBanner({ msg, onDismiss }: { msg: string; onDismiss?: () => void }) {
  if (!msg) return null;
  return <Notice kind="error" onDismiss={onDismiss}>{plain(msg)}</Notice>;
}

const KPI_TONES: Record<string, string> = {
  blue: "bg-blue-50 text-blue-600",
  violet: "bg-violet-50 text-violet-600",
  green: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  red: "bg-red-50 text-red-600",
};

export function KPI({ label, value, icon, tone = "blue", delta, href, sub }: {
  label: string; value: ReactNode; icon?: ReactNode; tone?: keyof typeof KPI_TONES; delta?: { value: number; label?: string; goodWhenUp?: boolean }; href?: string;
  // 2026-08-13 (Umesh): "ek ke baad do count" — the companion figure (completed alongside
  // active, pending alongside approved) rides on the same card.
  sub?: ReactNode;
}) {
  const up = (delta?.value ?? 0) >= 0;
  const good = delta ? (delta.goodWhenUp !== false ? up : !up) : true;
  const body = (
    <div className={`flex items-start gap-3 rounded-xl border border-gray-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,.04)] ${href ? "transition-all hover:border-blue-300 hover:shadow-md" : ""}`}>
      {icon && <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${KPI_TONES[tone]}`}>{icon}</span>}
      <div className="min-w-0">
        {/* QA-051 (checker, 390px): the label was truncated to "Ongoing Bat…" / "Completed …"
            on the phone the CEO actually uses, so the big number lost its meaning. Labels and
            sub-lines now wrap instead of clipping — a two-line label beats an ambiguous one. */}
        <div className="text-xs font-medium leading-4 text-gray-500" title={label}>{label}</div>
        <div className="mt-0.5 text-[22px] font-semibold leading-7 tracking-tight text-gray-900">{value}</div>
        {sub && <div className="mt-0.5 text-[11px] font-medium leading-4 text-gray-400">{sub}</div>}
        {delta && (
          <div className={`mt-0.5 flex items-center gap-1 text-[11px] font-medium ${good ? "text-emerald-600" : "text-red-500"}`}>
            {up ? <IconTrendUp size={12} /> : <IconTrendDown size={12} />}
            {Math.abs(delta.value)} {delta.label ?? "vs last 7 days"}
          </div>
        )}
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const AVATAR_TONES = ["bg-blue-100 text-blue-700", "bg-violet-100 text-violet-700", "bg-emerald-100 text-emerald-700", "bg-amber-100 text-amber-700", "bg-rose-100 text-rose-700", "bg-cyan-100 text-cyan-700"];

export function NameCell({ name, sub }: { name?: string; sub?: string }) {
  const n = name ?? "?";
  const tone = AVATAR_TONES[[...n].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    // title = hover reveal for the truncate below — a clipped name is otherwise unreadable.
    <span className="flex items-center gap-2.5" title={sub ? `${n} — ${sub}` : n}>
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${tone}`}>
        {n.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium text-gray-900">{n}</span>
        {sub && <span className="block truncate text-xs text-gray-400">{sub}</span>}
      </span>
    </span>
  );
}

// -111 (Umesh 18/08): "wo scrollable wala part bahut zyada space leta tha, infinite — instead of
// a limited card ka space jisme scroller laga ho." `maxRows` caps the body at roughly that many
// rows and scrolls INSIDE the card; the count already lives in the title, and `titleHref` doubles
// as the "View all →" link so nothing is lost. Opt-in, so every other Section is untouched.
export function Section({ title, children, actions, titleHref, maxRows }: { title: string; children: ReactNode; actions?: ReactNode; titleHref?: string; maxRows?: number }) {
  return (
    <div className="rounded-xl border border-gray-200/80 bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)]">
      {/* QA-120: flex-wrap — a Section whose actions carry two buttons (Closure's marking
          header) pushed the whole card 124px past a phone screen; now the actions drop to
          a second line instead. */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        {titleHref ? (
          <Link href={titleHref} className="text-sm font-semibold text-gray-900 hover:text-blue-700 hover:underline">{title}</Link>
        ) : (
          <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        )}
        <span className="flex items-center gap-2">
          {actions}
          {maxRows && titleHref && <Link href={titleHref} className="text-xs font-medium text-blue-700 hover:underline">View all →</Link>}
        </span>
      </div>
      <div className={maxRows ? "overflow-y-auto p-4" : "p-4"} style={maxRows ? { maxHeight: `${maxRows * 3.1 + 2}rem` } : undefined}>{children}</div>
    </div>
  );
}

// ---------- mtg-b3 R10 (QA-2898, Umesh 2026-10-07): the creator's own edit / delete of a cost entry ----------
// An in-app dialog, never window.confirm: the approved-entry warning has to be readable, carry the
// approver's name and date, and be something a browser test can see. It is a courtesy over a rule - the
// server refuses an approved entry's change or delete that arrives without `confirm_approved: true`.
export function ConfirmModal({ open, title, message, confirmLabel, kind = "danger", error, onConfirm, onCancel }: {
  open: boolean; title: string; message: string; confirmLabel: string; kind?: "primary" | "danger"; error?: string;
  onConfirm: () => unknown; onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title} data-testid="confirm-modal">
      <div className="absolute inset-0 bg-black/40" onClick={onCancel} />
      <div className="relative w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-gray-700" data-testid="confirm-modal-message">{message}</p>
        {error && <div className="mt-3"><ErrorBanner msg={error} /></div>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Btn kind="ghost" onClick={onCancel}>Cancel</Btn>
          <Btn kind={kind} onClick={onConfirm}>{confirmLabel}</Btn>
        </div>
      </div>
    </div>
  );
}

// approval-withdraw (Umesh, 2026-10-20): the "Withdraw" control on a requester's OWN Pending approval
// request. ONE copy for every screen that lists the requester's own requests (Costs box, Costs "My
// submissions", Admin -> Approvals, Finance head sign-offs). It is display only: the button is drawn by
// the caller only for the raiser's own Pending row, and PATCH /api/approvals/[id] re-checks both on the
// server. A confirm step with an optional reason comes first; a refusal from the server is shown inside
// the dialog and the dialog stays open; `onDismiss` runs when the person closes a dialog that showed such a
// refusal, so the screen can reload the list and the row shows what it is now (the dialog lives inside that row).
export function WithdrawRequestButton({ onWithdraw, onDismiss, what }: { onWithdraw: (reason: string) => Promise<unknown>; onDismiss?: () => unknown; what?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, err]);
  function close() { setOpen(false); if (err) onDismiss?.(); }
  async function submit() {
    setErr("");
    try { await onWithdraw(reason.trim()); setOpen(false); setReason(""); }
    catch (e: any) { setErr(String(e?.message ?? "Could not withdraw this request.")); }
  }
  return (
    <>
      <span data-withdraw-open><Btn small kind="ghost" onClick={() => { setErr(""); setOpen(true); }}>Withdraw</Btn></span>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Withdraw this request" data-withdraw-dialog>
          <div className="absolute inset-0 bg-black/40" onClick={close} />
          <div className="relative w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold">Withdraw this request?</h2>
            {what && <p className="mt-2 text-sm font-medium text-gray-800" data-withdraw-what>{what}</p>}
            <p className="mt-2 text-sm text-gray-700">Nothing will be applied and no approver will be asked to decide it. You can raise it again if you need to.</p>
            <label className="mt-3 block text-xs font-medium text-gray-600">Reason (optional)
              <textarea data-withdraw-reason className={inputCls + " mt-1"} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            {err && <div className="mt-3" data-withdraw-error><ErrorBanner msg={err} /></div>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Btn kind="ghost" onClick={close}>Keep request</Btn>
              <Btn kind="danger" onClick={submit}>Withdraw request</Btn>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// A row the caller entered themselves, not yet paid, with no change of its own waiting for a decision.
// Display only - the server decides for itself on every PATCH / DELETE.
export function ownCostActionable(r: { is_mine?: boolean; payment_status?: string | null; edit_pending?: boolean } | null | undefined): boolean {
  return !!r?.is_mine && r.payment_status === "Payment Pending" && !r.edit_pending;
}

// One implementation for the three screens that list cost entries (Costs ledger, Finance register, the
// batch Costs tab), so the wording, the modal and the rules cannot drift between them (ARCHITECTURE
// section 3). `edit` takes the screen's own save as `send(confirmApproved)`.
export function useOwnCostActions({ onChanged, onError, onNotice }: { onChanged: () => unknown; onError: (m: string) => void; onNotice?: (m: string) => void }) {
  type Ask = { title: string; message: string; confirmLabel: string; run: () => Promise<void>; cancel?: () => void };
  const [ask, setAsk] = useState<Ask | null>(null);
  const [askError, setAskError] = useState("");
  const stampOf = (r: any) => ({ kind: r.approved_by_kind, by: r.approved_by, on: r.approved_on });
  const idOf = (r: any) => String(r._id ?? r.id);

  const remove = (row: any) => {
    const scope = `delete-cost:${idOf(row)}:${row.updatedAt ?? ""}`;
    const send = async (confirm: boolean) => {
      const json = { ...(confirm ? { confirm_approved: true } : {}), base_updated_at: row.updatedAt };
      const result = await api(`/api/costs/${idOf(row)}`, {
        method: "DELETE", json, headers: { "Idempotency-Key": costIdempotencyKey(scope, json) },
      });
      clearCostIdempotencyKey(scope);
      return result;
    };
    const done = () => { onNotice?.("Deleted. It is out of every total and can be restored from your deleted entries."); return onChanged(); };
    if (costIsApproved(stampOf(row))) {
      setAskError("");
      setAsk({
        title: "Delete an approved entry?", message: approvedCostSentence(stampOf(row), "delete"), confirmLabel: "Yes, delete it",
        run: async () => { await send(true); await done(); },
      });
      return Promise.resolve();
    }
    return send(false).then(done).catch((e: any) => onError(e.message));
  };

  // `material`: does the change touch the amount, head, batch or centre? Decides which sentence the
  // dialog shows. Resolves true once saved, false when the person backed out; rejects with the server's
  // refusal so the caller's own error handling runs.
  const edit = (row: any, material: boolean, send: (confirmApproved: boolean, mutationKey: string) => Promise<void>, payload?: unknown) => new Promise<boolean>((resolve, reject) => {
    const scope = `edit-cost:${idOf(row)}:${row.updatedAt ?? ""}`;
    const key = costIdempotencyKey(scope, { payload, material, base_updated_at: row.updatedAt });
    const submit = async (confirmApproved: boolean) => {
      await send(confirmApproved, key);
      clearCostIdempotencyKey(scope);
    };
    if (!costIsApproved(stampOf(row))) { submit(false).then(() => resolve(true), reject); return; }
    setAskError("");
    setAsk({
      title: "Change an approved entry?", message: approvedCostSentence(stampOf(row), material ? "edit" : "edit-light"),
      confirmLabel: material ? "Yes, send it back for approval" : "Yes, change it",
      run: async () => { await submit(true); resolve(true); },
      cancel: () => resolve(false),
    });
  });

  const restore = (row: any) => api(`/api/costs/${idOf(row)}/restore`, { method: "POST" })
    .then(() => { onNotice?.("Restored. It is back in every total."); return onChanged(); })
    .catch((e: any) => onError(e.message));

  const modal = (
    <ConfirmModal open={!!ask} title={ask?.title ?? ""} message={ask?.message ?? ""} confirmLabel={ask?.confirmLabel ?? ""} error={askError}
      onCancel={() => { ask?.cancel?.(); setAsk(null); setAskError(""); }}
      onConfirm={async () => {
        try { await ask?.run(); setAsk(null); setAskError(""); } catch (e: any) { setAskError(e.message ?? String(e)); }
      }} />
  );
  return { remove, edit, restore, modal };
}

// -353 / #11: the bill on a NEW cost entry - ONE copy for both cost forms (/costs and the batch Costs tab;
// ARCHITECTURE section 3: one concept, two screens). Each file is uploaded at once (the same door as every other
// evidence upload), listed with View, and ✕ discards it before the entry is saved. #11 (Shubhi ma'am 7 Dec; Umesh
// 8 Dec, every role): REQUIRED - the form's Add stays disabled until one is attached - and at most COST_BILL_MAX (3),
// the same constant the server checks. Bills cannot be changed after approval, so a ledger row shows BillLinks instead.
export const BILL_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif";
export function BillField({ files, onChange, onError }: { files: string[]; onChange: (f: string[]) => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  async function add(picked: File[]) {
    if (!picked.length) return;
    if (files.length + picked.length > COST_BILL_MAX) {
      onError(`At most ${COST_BILL_MAX} bills on one entry.`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    let next = [...files];
    try {
      for (const f of picked) {
        setBusy(`Uploading ${f.name}…`);
        const url = await uploadWithRetry(f, "document", { folder_kind: "cost-bills", entity: "CostEntry" },
          (p) => { if (p.phase === "uploading") setBusy(`${f.name}: ${p.pct}% uploaded…`); });
        next = [...next, url];
        onChange(next);
      }
    } catch (e: any) { onError(`The bill did not upload: ${e?.message ?? e}`); }
    finally { setBusy(""); if (inputRef.current) inputRef.current.value = ""; }
  }
  async function discard(u: string) {
    onChange(files.filter((x) => x !== u));
    const name = u.split("/").pop();
    try { await api(`/api/files/${name}`, { method: "DELETE" }); } catch { /* still on a waiting entry: it is released when that entry is saved */ }
  }
  return (
    <Field label={`Bill — photo or PDF (up to ${COST_BILL_MAX})`} required>
      <input ref={inputRef} type="file" multiple accept={BILL_ACCEPT} data-testid="cost-bill-input" className={inputCls} disabled={!!busy || files.length >= COST_BILL_MAX}
        onChange={(e) => add(Array.from(e.target.files ?? []))} />
      <div data-testid="cost-bill-list" className="mt-1 flex flex-col gap-1 text-xs">
        {busy && <span className="text-gray-500">{busy}</span>}
        {!busy && !files.length && <span className="text-gray-500">Required: attach the bill before adding this cost.</span>}
        {files.map((u, i) => (
          <span key={u} className="flex items-center gap-2">
            <a href={u} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">📎 View bill {files.length > 1 ? i + 1 : ""}</a>
            <button type="button" aria-label="Remove this bill" className="text-red-600 disabled:opacity-40" disabled={!!busy} onClick={() => discard(u)}>✕</button>
          </span>
        ))}
      </div>
    </Field>
  );
}

// #10 (Shubhi ma'am 7 Dec; Umesh 8 Dec): "Spent by" - who actually spent the money, apart from "Requested by" (who
// typed the entry). ONE component for BOTH cost forms (/costs and the batch Costs tab), pinned by check-user-copy.
// The choice is an active ERP user (GET /api/users?names=1, names only) or Other with a typed name. The form holds
// `spent_by` (a user id) or `spent_by_other` (the typed name, "" while Other is chosen but empty) - never both; the
// server turns them into spent_by + spent_by_name (validateCostEntryInput). A new form is pre-filled with the person
// entering (`me`), via blankSpentBy.
export const SPENT_BY_OTHER = "__other";
export type SpenderNames = { items: { _id: string; name: string }[]; me: string };
export function useSpenderNames(enabled = true): SpenderNames {
  const [names, setNames] = useState<SpenderNames>({ items: [], me: "" });
  useEffect(() => {
    if (!enabled) return;
    api("/api/users?names=1").then((d: any) => setNames({ items: d.items ?? [], me: String(d.me ?? "") })).catch(() => {});
  }, [enabled]);
  return names;
}
export const blankSpentBy = (me: string) => (me ? { spent_by: me } : {});
export const spentByReady = (f: { spent_by?: string; spent_by_other?: string }) =>
  !!f.spent_by || String(f.spent_by_other ?? "").replace(/\s+/g, " ").trim().length >= 2;
export function SpentByField({ value, other, people, onChange }: {
  value?: string; other?: string; people: { _id: string; name: string }[];
  onChange: (v: { spent_by?: string; spent_by_other?: string }) => void;
}) {
  const choice = value ? value : other !== undefined ? SPENT_BY_OTHER : "";
  return (
    <Field label="Spent by" required>
      <select data-testid="cost-spent-by" className={inputCls} value={choice}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === SPENT_BY_OTHER ? { spent_by: undefined, spent_by_other: "" } : { spent_by: v || undefined, spent_by_other: undefined });
        }}>
        <option value="">Choose who spent it…</option>
        {people.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
        {/* A waiting entry can name someone who has since been deactivated: show that, rather than a blank pick that
            still holds their id (the server refuses it with the same reason). */}
        {value && people.length > 0 && !people.some((p) => p._id === value) && <option value={value}>No longer an active user - choose again</option>}
        <option value={SPENT_BY_OTHER}>Other (type the name)</option>
      </select>
      {choice === SPENT_BY_OTHER && (
        <input data-testid="cost-spent-by-other" className={inputCls + " mt-1"} maxLength={COST_SPENT_BY_NAME_MAX}
          placeholder="Name of the person who spent it" value={other ?? ""}
          onChange={(e) => onChange({ spent_by: undefined, spent_by_other: e.target.value })} />
      )}
      {!spentByReady({ spent_by: value, spent_by_other: other }) && (
        <span className="mt-1 block text-xs text-gray-500">Required: who spent this money (it can differ from who enters it).</span>
      )}
    </Field>
  );
}

// -353: bill links. `files` are /erp/api/files/<32hex>.<ext> URLs (login-gated). `count` is what a reader
// who has the money masked gets instead of the links (maskApprovalMoney): they learn a bill exists, no more.
export function BillLinks({ files, count, none = "—" }: { files?: unknown; count?: unknown; none?: string }) {
  const list = Array.isArray(files) ? files.map(String) : [];
  if (!list.length) {
    const n = Number(count ?? 0);
    return n > 0 ? <span>{n === 1 ? "Bill attached" : `${n} bills attached`}</span> : <span className="text-gray-500">{none}</span>;
  }
  return (
    <span className="flex flex-wrap gap-2">
      {list.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline" onClick={(e) => e.stopPropagation()}>
          📎 {list.length === 1 ? "View bill" : `Bill ${i + 1}`}
        </a>
      ))}
    </span>
  );
}

// #7/#8/#9 (Umesh, 8 Dec): who brought a student in. One seat holds one of three states - a mobiliser, "No
// mobilisation" (came on their own) or "Not set" (nobody has said yet) - and every staff door into a batch offers
// the same dropdown: the ACTIVE mobilisers of that batch's centre, plus "No mobiliser". `clearLabel` adds a third
// value that sets a seat back to Not set (the bulk bar and a card need it; an enrolment door does not, blank is it).
export const MOBILISER_NONE = "none";
export function mobilisationLabel(m: { mobiliser?: { name?: string } | string | null; no_mobiliser?: boolean } | null | undefined): string {
  if (m?.mobiliser && typeof m.mobiliser === "object" && m.mobiliser.name) return m.mobiliser.name;
  if (m?.no_mobiliser) return "No mobilisation";
  return "Not set";
}
export function useCentreMobilisers(locationId?: string | null): any[] {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    if (!locationId) { setItems([]); return; }
    api(`/api/master-lists/mobilisers?location=${encodeURIComponent(locationId)}`).then((d) => setItems(d.items ?? [])).catch(() => setItems([]));
  }, [locationId]);
  return items;
}
export function MobiliserPicker({ mobilisers, value, onChange, blankLabel = "Mobiliser: not set", clearLabel, testId, className, disabled }: {
  mobilisers: any[]; value: string; onChange: (v: string) => void; blankLabel?: string; clearLabel?: string; testId?: string; className?: string; disabled?: boolean;
}) {
  return (
    <select data-testid={testId} className={className ?? "rounded border border-gray-300 px-2 py-1 text-sm"} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{blankLabel}</option>
      {mobilisers.map((m) => <option key={m._id} value={m._id}>{m.name}</option>)}
      <option value={MOBILISER_NONE}>No mobiliser (came on their own)</option>
      {clearLabel && <option value="__clear">{clearLabel}</option>}
    </select>
  );
}
