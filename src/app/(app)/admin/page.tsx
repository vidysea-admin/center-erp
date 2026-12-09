"use client";
import { Fragment, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { api, fmtAuditValue, fmtDT, fmtDate, offerable, istTodayInput, parsePartialAmount, partialAmountTypingOk, partialAmountPasteBlocked, PARTIAL_AMOUNT_UNCLEAR } from "@/lib/client";
import { emailError } from "@/lib/validate";
import { Btn, Chip, DataTable, Drawer, ErrorBanner, Field, Section, Tabs, inputCls, parkedCostHeadNote, WithdrawRequestButton, approvalStatusLabel, BillLinks } from "@/components/ui";
import { usePerms } from "@/components/shell";

const TABS = ["Programs", "Users & Access", "Permissions", "Sync Source", "Approvals", "Master Lists", "Defaults", "Targets"];

// QA-1896 (found in the browser on production, 2026-09-06, minutes after the release went live):
// six of the eight actions had a human label and the two the CEO's own rule is about — `cost.post`
// and `location.edit` — rendered as raw dotted identifiers on the screen an Admin uses to decide
// who approves money. Every action in APPROVAL_ACTIONS needs a line here; a missing one does not
// break anything, which is exactly why it survived two releases unnoticed.
const APPROVAL_LABELS: Record<string, string> = {
  "location.close": "Close a location",
  "location.stop": "Stop a location",
  "batch.cancel": "Cancel a batch",
  "batch.complete": "Complete a batch",
  "invoice.raise": "Mark an invoice raised",
  "invoice.paid": "Mark an invoice paid",
  "cost.post": "Post a cost / expense",
  "costcategory.create": "Create a new cost head / subhead",
  "location.edit": "Edit a location's details",
};

export default function AdminPage() {
  // Deep links land here from notifications ("New signup awaiting approval" → ?tab=Users),
  // so the query parameter has to choose the tab — it was previously ignored and every
  // link dropped the user on Programs. Prefixes match so ?tab=Users finds "Users & Access".
  // Read the query in an effect, not the initializer: the server renders "Programs" and a
  // window-dependent initial state made every deep link a hydration mismatch (React #418,
  // seen in the production console on /admin?tab=Users, 2026-08-13).
  const [tab, setTab] = useState("Programs");
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("tab");
    const match = TABS.find((t) => t === want)
      ?? TABS.find((t) => want && t.toLowerCase().startsWith(want.toLowerCase()));
    if (match) setTab(match);
  }, []);
  const [error, setError] = useState("");
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Admin</h1>
      <ErrorBanner msg={error} onDismiss={() => setError("")} />
      <Tabs tabs={TABS} active={tab} onChange={setTab} />
      {tab === "Programs" && <Programs error={error} setError={setError} />}
      {tab === "Users & Access" && <Users error={error} setError={setError} />}
      {tab === "Permissions" && <Permissions error={error} setError={setError} />}
      {tab === "Sync Source" && <SyncSources error={error} setError={setError} />}
      {tab === "Approvals" && <Approvals error={error} setError={setError} />}
      {tab === "Master Lists" && <MasterLists error={error} setError={setError} />}
      {tab === "Defaults" && <DefaultsTab error={error} setError={setError} />}
      {tab === "Targets" && <WeeklyTargets setError={setError} />}
    </div>
  );
}

function Programs({ error, setError }: any) {
  const [items, setItems] = useState<any[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));
  // 2026-08-25 (Umesh, feedback-inbox): "courses aatay hai, woh courses delete ka bhi option nai
  // a raha hai" — a togglable right, matching batches.delete/candidates.delete/trainers.delete.
  const { can, loaded: rightsLoaded } = usePerms();
  const canDeleteProgram = rightsLoaded && can("programs.delete", "edit");

  const load = () => api("/api/programs?limit=1000").then((d) => setItems(d.items)).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);
  // QA-118: the job-roles master feeds the skill input as suggestions (free text stays
  // allowed — legacy programmes carry skills the master may not list yet).
  const [jobRoles, setJobRoles] = useState<any[]>([]);
  // QA-2624: the last of the five, and the only one that stays an empty catch on purpose — the
  // skill input keeps free text by design (QA-118 above), so an unfetched suggestion list costs a
  // reader nothing and claims nothing. It logs, because a silent refusal that nobody can see is
  // how the other four went unnoticed for a release.
  useEffect(() => {
    api("/api/master-lists/job-roles")
      .then((d) => setJobRoles(d.items ?? []))
      .catch((e: any) => console.error("[admin] job-role suggestions failed to load; free text is unaffected:", e));
  }, []);

  function open(p?: any) {
    setEdit(p ?? null);
    setForm(p ?? { duration_days: 15, buffer_days: 5, default_batch_size: 45, completion_deadline_days: 90, requires_lab: false, active: true }); // -117 (M4-09): 45
    setDrawer(true);
  }
  async function save() {
    try {
      if (edit) await api(`/api/programs/${edit._id}`, { method: "PATCH", json: form });
      else await api("/api/programs", { method: "POST", json: form });
      setDrawer(false); load();
    } catch (e: any) { setError(e.message); throw e; }
  }
  async function remove() {
    if (!edit) return;
    // 2026-08-27 (Umesh, verbal): "the sentence doesn't say WHAT breaks" — the plain confirm
    // never named how many batches/candidates use the course. Delete itself stays unconditional
    // (2026-08-25 decision, programs/[id]/route.ts) — this only fetches the real numbers first so
    // the confirm reads them instead of a blind "are you sure". A usage-lookup failure falls back
    // to the plain sentence rather than blocking the delete on it.
    // QA-2814: batches/candidates/target_seats only ever counted what a Batch carried. rules.ts's
    // programUsage() now also counts LocationTarget/TrainerRequest/direct-Candidate/Trainer
    // references that point at the program WITHOUT a Batch in between — those were invisible here
    // before, so the gate below can no longer be "batches > 0 alone" or a program with zero
    // batches but real location targets / candidates / trainer requests would still read "No
    // batches reference this course".
    let msg = `Delete ${edit.code} (${edit.name})? This removes the course record permanently.`;
    try {
      const u = await api<{ batches: number; candidates: number; target_seats: number; location_targets: number; trainer_requests: number; direct_candidates: number; trainers: number }>(`/api/programs/${edit._id}/usage`);
      const parts: string[] = [];
      if (u.batches > 0) parts.push(`${u.batches} batch${u.batches === 1 ? "" : "es"}, ${u.candidates} candidate${u.candidates === 1 ? "" : "s"}, ${u.target_seats} target seat${u.target_seats === 1 ? "" : "s"}`);
      if (u.direct_candidates > 0) parts.push(`${u.direct_candidates} candidate${u.direct_candidates === 1 ? "" : "s"} registered against this course`);
      if (u.location_targets > 0) parts.push(`${u.location_targets} location target${u.location_targets === 1 ? "" : "s"}`);
      if (u.trainer_requests > 0) parts.push(`${u.trainer_requests} trainer request${u.trainer_requests === 1 ? "" : "s"}`);
      if (u.trainers > 0) parts.push(`${u.trainers} trainer${u.trainers === 1 ? "" : "s"} (applied/nominated)`);
      msg = parts.length
        ? `Delete ${edit.code} (${edit.name})? ${parts.join("; ")} reference this course — deleting it will not delete them, but they will point at a program that no longer exists.`
        : `Delete ${edit.code} (${edit.name})? Nothing references this course — this removes the course record permanently.`;
    } catch { /* usage lookup failed - fall back to the plain confirm above, not a block */ }
    if (!confirm(msg)) return;
    try {
      await api(`/api/programs/${edit._id}`, { method: "DELETE" });
      setDrawer(false); load();
    } catch (e: any) { setError(e.message); }
  }

  return (
    <Section title="Programs & Courses" actions={<Btn small onClick={() => open()}>Add Program</Btn>}>
      <DataTable rows={items} onRowClick={open}
        cardTitle={(r: any) => r.name}
        defaultSort={{ key: "name", dir: "asc" }}
        columns={[
          { key: "code", label: "Code", sortable: true },
          { key: "name", label: "Name", sortable: true },
          // 2026-08-13 (Manish): the same job role exists once per SCHEME — never show one without the other.
          { key: "scheme", label: "Scheme", sortable: true, filterable: true, render: (r: any) => r.scheme ? <Chip value={r.scheme} /> : <span className="text-gray-400">—</span> },
          { key: "default_batch_size", label: "Batch size", sortable: true },
          { key: "duration_days", label: "Duration (d)", sortable: true },
          { key: "buffer_days", label: "Buffer (d)" },
          { key: "completion_deadline_days", label: "Deadline (d)" },
          { key: "trainer_skill", label: "Trainer skill", sortable: true },
          // QA-093: the assessment bar is derived from this. Empty is not neutral — it silently
          // becomes duration_days × 8, and then × the Defaults percentage. Say so where it is fixable.
          { key: "hours", label: "QP hours", sortable: true,
            filterText: (r: any) => (r.hours ? String(r.hours) : "not set"),
            render: (r: any) => r.hours
              ? <span className="tabular-nums">{r.hours}</span>
              : <span className="cursor-help text-amber-700"
                  title={`Not set, so the assessment bar is being derived: ${r.duration_days ?? 15} days × 8 hours = ${(r.duration_days ?? 15) * 8} hours, then the Defaults attendance percentage. Neither number comes from the scheme — enter the QP hours here and the bar becomes the real one.`}>
                  not set → assuming {(r.duration_days ?? 15) * 8}h
                </span> },
          { key: "requires_lab", label: "Lab?", filterText: (r: any) => (r.requires_lab ? "Yes" : "No"), render: (r: any) => (r.requires_lab ? "Yes" : "No") },
          { key: "active", label: "Active", filterText: (r: any) => (r.active ? "Active" : "Closed"), render: (r: any) => <Chip value={r.active ? "Active" : "Closed"} /> },
        ]} empty="No programs — every computed value depends on these." />
      <Drawer error={error} open={drawer} onClose={() => setDrawer(false)} title={edit ? `Edit ${edit.name}` : "Add Program"}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code" required><input className={inputCls} value={form.code ?? ""} onChange={(e) => set("code", e.target.value)} /></Field>
            <Field label="Name" required><input className={inputCls} value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} /></Field>
          </div>
          <Field label="Trainer skill (matched to Trainer.skills)" required>
            <input className={inputCls} list="job-roles-master" value={form.trainer_skill ?? ""} onChange={(e) => set("trainer_skill", e.target.value)} />
            <datalist id="job-roles-master">{jobRoles.map((j: any) => <option key={j._id} value={j.name} />)}</datalist>
          </Field>
          {/* R-H (CEO [02:56-03:14]): the scheme/job-role master carries its own basic data —
              scheme, QP training hours (drives the assessment-qualification threshold), and
              the amount we receive, which the API shows to Admin alone.
              QA-093: while `hours` is blank the threshold is derived from duration × 8 AND the
              Defaults percentage, so neither half of it comes from the scheme. That sentence belongs
              on screen, not in this comment — see the note under the input below. */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Scheme">
              <select className={inputCls} value={form.scheme ?? ""} onChange={(e) => set("scheme", e.target.value || undefined)}>
                <option value="">—</option>
                {["RPL-AVPL", "RPL-HSL", "PMKVY-BECIL", "DDU-GKY2.0", "DDUGKY 2.0 SPH"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="QP training hours">
              <input type="number" className={inputCls} value={form.hours ?? ""} onChange={(e) => set("hours", e.target.value === "" ? undefined : +e.target.value)} />
              <span className={`mt-0.5 block text-[11px] ${form.hours ? "text-gray-400" : "text-amber-700"}`}>
                Drives &ldquo;qualified for assessments&rdquo; (min-attendance % × these hours).
                {form.hours
                  ? " This programme carries its own figure, so the bar is the scheme's."
                  : ` Blank, so the bar is being ASSUMED: ${(form.duration_days ?? 15)} days × 8 hours = ${(form.duration_days ?? 15) * 8}, then the Defaults percentage. Neither half comes from the scheme.`}
              </span>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Duration days"><input type="number" className={inputCls} value={form.duration_days ?? ""} onChange={(e) => set("duration_days", +e.target.value)} /></Field>
            <Field label="Buffer days"><input type="number" className={inputCls} value={form.buffer_days ?? ""} onChange={(e) => set("buffer_days", +e.target.value)} /></Field>
            <Field label="Default batch size"><input type="number" className={inputCls} value={form.default_batch_size ?? ""} onChange={(e) => set("default_batch_size", +e.target.value)} /></Field>
            <Field label="Completion deadline days"><input type="number" className={inputCls} value={form.completion_deadline_days ?? ""} onChange={(e) => set("completion_deadline_days", +e.target.value)} /></Field>
          </div>
          {/* -115 (QA-221 / Manish 17/08 M4-12: "इनएक्टिव करने का मेरे को ऑप्शन दे दीजिए"): the model
              has carried `active` all along and this table has shown an Active/Closed chip for it —
              but nothing could ever set it, so a wrong or retired course stayed in every dropdown
              forever. Retiring is not deleting: batches, candidates and targets point at the
              programme and history must keep reading. */}
          <Field label="Status">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.active !== false} onChange={(e) => set("active", e.target.checked)} />
              <span>{form.active !== false ? "Active — offered when creating batches, candidates and targets" : "Retired — hidden from those pickers; existing batches, candidates and targets keep it"}</span>
            </label>
          </Field>
          <Field label="Amount we receive (₹ — Admin-only, masked for every other login)">
            <input type="number" className={inputCls} value={form.contract_amount ?? ""} onChange={(e) => set("contract_amount", e.target.value === "" ? undefined : +e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.requires_lab} onChange={(e) => set("requires_lab", e.target.checked)} /> Requires Lab</label>
          {/* 2026-08-12 (Manish): experience certificates are mandatory PER JOB ROLE to qualify
              for TVP. Aadhaar/PAN/Photo/CV/Educational Qualification always apply; ticks here add
              to that floor for trainers nominated to this job role. */}
          <Field label="Extra mandatory trainer documents (on top of the standard five)">
            <div className="grid gap-1.5 md:grid-cols-2">
              {/* -129 (QA-268): CIPSA -> CITS. Pinned against TRAINER_DOC_TYPE in the wall. */}
              {["CITS Certificate", "Industry Experience", "Teaching Experience", "Other"].map((d) => (
                <label key={d} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={(form.mandatory_trainer_docs ?? []).includes(d)}
                    onChange={() => {
                      const cur: string[] = form.mandatory_trainer_docs ?? [];
                      set("mandatory_trainer_docs", cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]);
                    }} />
                  {d}
                </label>
              ))}
            </div>
          </Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active ?? true} onChange={(e) => set("active", e.target.checked)} /> Active</label>
          <div className="flex items-center gap-2">
            <Btn feedback resetKey={JSON.stringify(form)} onClick={save} disabled={!form.code || !form.name || !form.trainer_skill}>{edit ? "Save" : "Add Program"}</Btn>
            {edit && canDeleteProgram && <Btn kind="danger" onClick={remove}>Delete Program</Btn>}
          </div>
        </div>
      </Drawer>
    </Section>
  );
}

// QA-1897: role → the accounts in it → what each account can actually DO.
//
// The rights are fetched from `/api/users/<id>/rights`, which calls the SAME `getEffectiveLevels`
// every gate calls. They are deliberately not recomputed here from the matrix plus the person's
// extras: that would be a second copy of the one rule this module exists to defend, and it would
// have been wrong on its first render — a browser-side "Admin gets everything" would show every
// Admin holding finance.view, which is the exact thing NO_ADMIN_BYPASS was built to stop.
function RolesOverview({ items, onOpen, setError, myId }: { items: any[]; onOpen: (u?: any) => void; setError: (s: string) => void; myId: string }) {
  const [openRole, setOpenRole] = useState<string | null>(null);
  const [rightsFor, setRightsFor] = useState<any>(null);
  const [rights, setRights] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const roles = ["Admin", "Operations", "Center Manager", "Location", "Enrollment", "Trainer"];
  // Only ACTIVE accounts are counted. A deactivated login cannot do anything, so counting it in
  // "Admin · 4" tells an Admin they have four people with Admin powers when they have two. The rows
  // still LIST the inactive ones (with their badge) — hiding them would be the opposite mistake.
  const byRole = (r: string) => items.filter((u) => u.role === r);
  const activeInRole = (r: string) => byRole(r).filter((u) => u.active !== false).length;
  const activeCount = items.filter((u: any) => u.active !== false).length;

  // The server owns every rule here. This deliberately does NOT pre-check whether the person is the
  // last Admin: a browser-side copy of that rule is a second place it can be wrong, and the whole
  // reason the rule exists is that the screen is where the mistake gets made. The refusal comes back
  // as a sentence and is shown as one.
  async function setActive(u: any, next: boolean) {
    setBusy(true);
    try {
      await api(`/api/users/${u._id}`, { method: "PATCH", json: { active: next } });
      u.active = next; // the list is the parent's; reflect it without a refetch
      setError("");
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  }

  async function showRights(u: any) {
    setRightsFor(u); setRights([]);
    try { const d = await api(`/api/users/${u._id}/rights`); setRights(d.rights ?? []); }
    catch (e: any) { setError(e.message); }
  }
  // Grant or take back ONE right for ONE person, from the same screen that shows it. The write is
  // the ordinary user PATCH — no new door, no second way of changing rights.
  async function toggle(u: any, key: string, give: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const extra = new Set<string>((u.extra_permissions ?? []).map(String));
      const revoked = new Set<string>((u.revoked_permissions ?? []).map(String));
      if (give) { extra.add(key); revoked.delete(key); } else { extra.delete(key); revoked.add(key); }
      await api(`/api/users/${u._id}`, { method: "PATCH", json: { extra_permissions: [...extra], revoked_permissions: [...revoked] } });
      // Re-read from the server rather than assuming the write landed — a permissions change that
      // is not read back is not a fact (QA-036, learned on this very module).
      const fresh = (await api("/api/users")).items?.find((x: any) => x._id === u._id) ?? u;
      setRightsFor(fresh);
      const d = await api(`/api/users/${u._id}/rights`);
      setRights(d.rights ?? []);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  }

  return (
    <div className="mb-4 rounded-lg border border-gray-200 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-semibold">Access by role</span>
        {/* QA-1908 (checker on cycle 1): this said "N active accounts" while N counted the
            deactivated ones too — 7 shown, 6 actually active. The chips beside it were already
            active-only, so the two numbers on one line disagreed by definition. */}
        <span className="text-xs text-gray-500">{activeCount} active account{activeCount === 1 ? "" : "s"}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => (
          <button key={r} onClick={() => setOpenRole(openRole === r ? null : r)}
            className={`rounded-full border px-3 py-1 text-xs ${openRole === r ? "border-blue-400 bg-blue-50 text-blue-700" : "border-gray-200 bg-gray-50 text-gray-700"}`}>
            {r} · {activeInRole(r)}
          </button>
        ))}
      </div>

      {openRole && (
        <div className="mt-3 rounded border border-gray-100 bg-gray-50 p-2">
          {byRole(openRole).length === 0 && <p className="p-2 text-xs text-gray-500">Nobody holds the {openRole} role.</p>}
          {byRole(openRole).map((u) => (
            <div key={u._id} className="flex flex-wrap items-center gap-2 border-b border-gray-100 py-1.5 last:border-0">
              <span className="min-w-[10rem] text-sm font-medium">{u.name}</span>
              <span className="text-xs text-gray-500">{u.email}</span>
              {u.active === false && <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600">inactive</span>}
              {!u.can_edit && <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600">view only</span>}
              <span className="ml-auto flex gap-1.5">
                <Btn small kind="ghost" onClick={() => showRights(u)}>What can they do?</Btn>
                <Btn small kind="ghost" onClick={() => onOpen(u)}>Edit</Btn>
                {/* QA-1912: Umesh asked for this view AND for the ability to remove somebody from
                    it; only the view shipped. It calls the SAME PATCH the main table calls - not a
                    second write path - so every server guard applies unchanged, including the new
                    last-Admin refusal, which a second path would have had to remember to repeat. */}
                {/* QA-1998 (checker, cycle 1): this shipped rendering on the ACTOR'S OWN ROW, where it
                    can only ever return the self-edit 400 as a red banner - the identical defect this
                    same commit fixed one component up in the Users table, using `myId`, which was
                    sitting in the parent and simply never passed down. A button that cannot succeed is
                    not a smaller bug here than it was there. */}
                {myId && String(u._id) === myId ? null : (
                  <Btn small kind={u.active === false ? "ghost" : "danger"} disabled={busy}
                    onClick={() => setActive(u, u.active === false)}>
                    {u.active === false ? "Reactivate" : "Stop access"}
                  </Btn>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {rightsFor && (
        <div className="mt-3 rounded border border-blue-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold">{rightsFor.name} — {rights.filter((r) => r.level !== "none").length} of {rights.length} rights</span>
            <Btn small kind="ghost" onClick={() => setRightsFor(null)}>Close</Btn>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {Object.entries(rights.reduce((acc: any, r: any) => { (acc[r.group] ||= []).push(r); return acc; }, {})).map(([group, list]: any) => (
              <div key={group} className="mb-2">
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400">{group}</div>
                {list.map((r: any) => (
                  <div key={r.key} className="flex flex-wrap items-center gap-2 py-1 text-sm">
                    <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${r.level === "none" ? "bg-gray-300" : "bg-green-500"}`} />
                    <span className="min-w-[16rem] flex-1">{r.label}</span>
                    <span className="text-xs text-gray-400">{r.source}</span>
                    {/* The two keys the Admin short-circuit does not open. An Admin who cannot find
                        money among their own rights is told why, rather than left to guess. */}
                    {r.no_admin_bypass && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800" title="The Admin role does not open this — it must be granted to a person by name (the CEO's rule, 2026-09-05)">named grant only</span>}
                    <Btn small kind={r.level === "none" ? undefined : "ghost"} onClick={() => toggle(rightsFor, r.key, r.level === "none")} disabled={busy}>
                      {r.level === "none" ? "Grant" : "Take back"}
                    </Btn>
                  </div>
                ))}
              </div>
            ))}
            {!rights.length && <p className="py-2 text-xs text-gray-500">Loading…</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function Users({ error, setError }: any) {
  // QA-1912a: the row-action comment below claimed "the button only renders where it can succeed".
  // This summary used to say that was *"false for exactly one row - the actor's own"*.
  //
  // QA-2110: **"exactly one row" was already wrong when it was written, and wrong by the same
  // commit.** Filtering the actor's own row closed that class; shipping `enforceAdminFloor` in the
  // same change opened a second one, where the last remaining Admin's row renders both actions and
  // the server answers 409. The correction read to the end of the own-row problem and stopped
  // before the end of the sentence it was correcting — the seventh instance of that exact habit,
  // and the one place a reader of THIS screen's code would look.
  //
  // `myId` below exists for the own-row half and is still needed. The last-Admin half is answered
  // by the server, on purpose — see the cell's own comment.
  const { data: _session } = useSession();
  const myId = String((_session?.user as any)?.id ?? "");
  const [items, setItems] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));

  const load = () => Promise.all([
    api("/api/users").then((d) => setItems(d.items)),
    api("/api/locations?limit=2000").then((d) => setLocations(d.items)),
  ]).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);

  function open(u?: any) {
    setEdit(u ?? null);
    setForm(u ? { ...u, location_scope: (u.location_scope ?? []).map((l: any) => l._id ?? l), password: "" } : { role: "Location", can_edit: false, active: true, mail_enabled: true, location_scope: [] });
    setDrawer(true);
  }
  // QA-141 rider (-72): in-flight guard against double-submit.
  const [savingU, setSavingU] = useState(false);
  async function save() {
    if (savingU) return false;
    setSavingU(true);
    try {
      const json = { ...form };
      if (!json.password) delete json.password;
      if (edit) await api(`/api/users/${edit._id}`, { method: "PATCH", json });
      else await api("/api/users", { method: "POST", json });
      setDrawer(false); load();
    } catch (e: any) { setSavingU(false); setError(e.message); throw e; }
    setSavingU(false);
  }

  // 2026-08-11 (CEO): self-signups queue here until an Admin approves them.
  const pending = items.filter((u) => u.approval_status === "Pending");
  async function decide(u: any, approval: "approve" | "reject") {
    try {
      await api(`/api/users/${u._id}`, { method: "PATCH", json: { approval } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  // QA-137 (Umesh, 15/08): "Divya ne aaj kya kiya" — a per-person activity drawer, fed by the
  // Admin-only /api/audit/by-user route. Works for dropped accounts too: backtracking is the
  // whole point, and the dropped are exactly who you backtrack.
  const [act, setAct] = useState<any>(null);
  const [actRows, setActRows] = useState<any[]>([]);
  const [actTotal, setActTotal] = useState(0);
  const [actDay, setActDay] = useState("");
  async function openActivity(u: any, day?: string) {
    try {
      const d = await api(`/api/audit/by-user/${u._id}?limit=200${day ? `&day=${day}` : ""}`);
      setActRows(d.items ?? []); setActTotal(d.total ?? 0); setActDay(day ?? ""); setAct(u);
    } catch (e: any) { setError(e.message); }
  }
  const isAdmin = (_session?.user as any)?.role === "Admin";

  // 15/08 (Umesh): DROP — soft delete. History and created-data stay; login dies; the email
  // frees up so a new account can be made. Hidden by default behind a "Show dropped" toggle.
  const [showDropped, setShowDropped] = useState(false);
  const droppedCount = items.filter((u) => u.dropped).length;
  async function dropUser(u: any) {
    if (!window.confirm(`Are you sure? ${u.name} will be DROPPED — they cannot sign in anymore, but the logs keep their history and everything they created stays. You can create a new account with the same email afterwards.`)) return;
    try {
      await api(`/api/users/${u._id}`, { method: "PATCH", json: { drop: true } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  return (
    <Section title="Users & Access" actions={<Btn small onClick={() => open()}>Add User</Btn>}>
      {pending.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <div className="mb-2 text-sm font-semibold text-amber-800">🔔 {pending.length} signup{pending.length > 1 ? "s" : ""} awaiting approval</div>
          <ul className="space-y-2">
            {pending.map((u) => (
              <li key={u._id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                <span className="font-medium">{u.name}</span>
                <span className="text-gray-500">{u.email}{u.phone ? ` · ${u.phone}` : ""}</span>
                <Chip value={u.requested_role ?? u.role} />
                {(u.location_scope ?? []).length > 0 && <span className="text-xs text-gray-500">wants: {(u.location_scope ?? []).map((l: any) => l.name ?? l.code).join(", ")}</span>}
                <span className="ml-auto flex gap-1.5">
                  <Btn small kind="ghost" onClick={() => open(u)}>Review & edit…</Btn>
                  <Btn small onClick={() => decide(u, "approve")}>Approve</Btn>
                  <Btn small kind="danger" onClick={() => decide(u, "reject")}>Reject</Btn>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-700">"Review &amp; edit…" lets you correct the role/scope before approving. Approval activates the account; the role's toggled rights (Permissions tab) apply immediately.</p>
        </div>
      )}
      {/* QA-1897 (Umesh, 2026-09-06): *"admin waale me bas role dikh raha hai… role wise, jaise admin
          role hai, admin role mein kaun se account hain, account mein kaun se access hain, woh
          dikhna chahiye."* The table below is a flat list sorted by name — it can tell you a
          person's role but never answers "who is in this role", which is the question an Admin
          asks before granting anything. This is that answer, above the list rather than instead of
          it: the list stays for editing one person, this is for seeing the shape of access. */}
      {isAdmin && <ActivityOverview users={items} onLog={openActivity} setError={setError} />}
      <RolesOverview items={items.filter((u) => !u.dropped && u.approval_status !== "Pending")} onOpen={open} setError={setError} myId={myId} />
      {droppedCount > 0 && (
        <label className="mb-2 flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={showDropped} onChange={(e) => setShowDropped(e.target.checked)} />
          Show dropped ({droppedCount})
        </label>
      )}
      <DataTable rows={items.filter((u) => u.approval_status !== "Pending" && (showDropped || !u.dropped))} onRowClick={(r: any) => { if (!r.dropped) open(r); }}
        cardTitle={(r: any) => r.name}
        defaultSort={{ key: "name", dir: "asc" }}
        columns={[
          { key: "name", label: "Name", sortable: true, render: (r: any) => r.dropped ? <span className="text-gray-400 line-through">{r.name}</span> : r.name },
          { key: "email", label: "Email", sortable: true, render: (r: any) => r.dropped ? <span className="text-gray-400">{r.dropped_email ?? r.email} (dropped)</span> : r.email },
          { key: "role", label: "Role", sortable: true, render: (r: any) => <Chip value={r.role} /> },
          { key: "location_scope", label: "Scope", filterText: (r: any) => ["Location", "Trainer", "Center Manager"].includes(r.role) ? (r.location_scope ?? []).map((l: any) => l.name ?? l.code).join(", ") || "none" : "All", render: (r: any) => ["Location", "Trainer", "Center Manager"].includes(r.role) ? (r.location_scope ?? []).map((l: any) => l.name ?? l.code).join(", ") || "none" : "All" },
          { key: "can_edit", label: "Can edit", filterText: (r: any) => (r.can_edit ? "Yes" : "View only"), render: (r: any) => (r.can_edit ? "Yes" : "View only") },
          // QA-2461: visible in the LIST, not only inside the row - a silenced account nobody can spot
          // from the table is how one quietly stays silenced after testing ends.
          // QA-2479: a CONTROL, not a read-out, and it sends ONLY `mail_enabled`. The edit form
          // beside it posts the whole form object - role, can_edit, active - so using it on your own
          // row trips the self-edit refusal and 400s. That would have shipped a toggle nobody can
          // apply to themselves, which is the first thing anyone wants to do with it. One key in the
          // body is also what the route's narrow exemption requires, so this is the only shape that
          // works for a granted non-Admin too.
          { key: "mail_enabled", label: "Emails",
            filterText: (r: any) => (r.mail_enabled === false ? "Off" : "On"),
            render: (r: any) => (
              <button type="button"
                className={`rounded px-2 py-0.5 text-xs ${r.mail_enabled === false ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-700"}`}
                title={r.mail_enabled === false ? "This account is not being emailed. Click to start again." : "Stop emailing this account. They still see alerts in the app, and still get the daily digest if they are on its list."}
                onClick={async (e) => {
                  e.stopPropagation();
                  try { await api(`/api/users/${r._id}`, { method: "PATCH", json: { mail_enabled: r.mail_enabled === false } }); load(); }
                  catch (err: any) { setError(err.message); }
                }}>{r.mail_enabled === false ? "Off" : "On"}</button>
            ) },
          {
            // QA-073: name the rights, not just a count — the cell says which, on hover too.
            key: "extra_permissions", label: "Special rights", mobile: false,
            filterText: (r: any) => [...(r.extra_permissions ?? []), ...(r.revoked_permissions ?? []).map((p: string) => `-${p}`)].join(" "),
            render: (r: any) => {
              const extra: string[] = r.extra_permissions ?? [];
              const revoked: string[] = r.revoked_permissions ?? [];
              if (!extra.length && !revoked.length) return "—";
              return (
                <span title={[extra.length ? `granted: ${extra.join(", ")}` : "", revoked.length ? `removed: ${revoked.join(", ")}` : ""].filter(Boolean).join(" · ")}>
                  {extra.length ? <span className="text-green-700">+{extra.length}</span> : null}
                  {extra.length && revoked.length ? " · " : null}
                  {revoked.length ? <span className="text-red-700">−{revoked.length}</span> : null}
                  <span className="ml-1 text-[10px] text-gray-400">{[...extra.map((p) => p.split(".")[0]), ...revoked.map((p) => p.split(".")[0])].slice(0, 3).join(", ")}{extra.length + revoked.length > 3 ? "…" : ""}</span>
                </span>
              );
            },
          },
          { key: "last_login_at", label: "Last sign-in", sortable: true, mobile: false, render: (r: any) => (r.last_login_at ? fmtDT(r.last_login_at) : "—") },
          { key: "active", label: "Active", filterText: (r: any) => (r.active ? "Yes" : r.approval_status === "Rejected" ? "Rejected" : "No"), render: (r: any) => (r.active ? "Yes" : r.approval_status === "Rejected" ? "Rejected" : "No") },
          {
            // CEO 14/08 [35:13]: "we should be able to stop access to certain people if need
            // be … right away" — one click on the row, no drawer hunt.
            //
            // QA-2110 — THIS COMMENT CLAIMED "the button only renders where it can succeed", and
            // this unit had already corrected that sentence once and banked it as a win. It was
            // still false, and THE SAME COMMIT made it false a second way: filtering the actor's
            // own row closed one class of rows that cannot succeed, while shipping
            // enforceAdminFloor opened another. On the row of the only Admin who can still sign
            // in, "Stop access" and "Drop…" both render and are both answered 409.
            //
            // The parenthetical that licensed the claim — "(Admin-only, never yourself)" —
            // enumerated TWO refusals and concluded completeness from them. The third is the
            // last-Admin floor. That is QA-1997's fault class ("a guard that covers two of three
            // is the shape this repo keeps paying for") written in a comment instead of in code.
            //
            // WHAT IS TRUE, and it is a design choice rather than a gap: this cell renders the
            // action for every row the actor is ALLOWED TO ATTEMPT, and the server decides. Two
            // rows are filtered because their refusal carries nothing a person could act on — a
            // Pending signup has no access to stop, and your own row is refused for being yours,
            // which you already know. **The last-Admin row is deliberately NOT filtered:** its
            // refusal is the one sentence here worth reading, and pre-computing it would put a
            // copy of that rule in the browser. The comment at the top of this file's drawer
            // says exactly that, and is why nothing here pre-checks it.
            key: "_stop", label: "", mobile: false,
            render: (r: any) => (r.approval_status === "Pending" || (myId && String(r._id) === myId)) ? null : (
              <span onClick={(e) => e.stopPropagation()} className="flex gap-1.5">
                {!r.dropped && (
                  <>
                    <Btn small kind={r.active ? "danger" : "ghost"}
                      onClick={async () => {
                        try { await api(`/api/users/${r._id}`, { method: "PATCH", json: { active: !r.active } }); load(); }
                        catch (err: any) { setError(err.message); }
                      }}>{r.active ? "Stop access" : "Reactivate"}</Btn>
                    {/* 15/08 (Umesh): drop = terminal soft-delete with a plain-words confirm. */}
                    <Btn small kind="ghost" onClick={() => dropUser(r)}>Drop…</Btn>
                  </>
                )}
                {/* QA-137: the per-person trail — dropped accounts included, that's the point. */}
                <Btn small kind="ghost" onClick={() => openActivity(r)}>Activity</Btn>
              </span>
            ),
          },
        ]} empty="No users." />
      {/* QA-137: "what did this person do" — read-only, Admin-only, latest 200 actions. */}
      <Drawer error={error} open={!!act} onClose={() => setAct(null)} title={act ? `Activity — ${act.name}` : ""}>
        <p className="mb-2 text-xs text-gray-500">
          {actTotal} recorded action{actTotal === 1 ? "" : "s"}{actDay ? ` on ${actDay}` : ""} in the audit log, sign-ins included{actTotal > 200 ? " (latest 200 shown)" : ""}.
        </p>
        {actRows.length === 0 ? <p className="text-sm text-gray-400">No activity recorded for this account.</p> : (
          <ul className="divide-y text-sm">
            {actRows.map((a: any) => (
              <li key={a._id} className="py-2">
                <span className="text-xs text-gray-400">{fmtDT(a.created_at)} · {a.entity}</span>
                <div>{a.field ?? "event"}: <span className="text-gray-500">{fmtAuditValue(a.old_value)} → {fmtAuditValue(a.new_value)}</span></div>
              </li>
            ))}
          </ul>
        )}
      </Drawer>
      <Drawer error={error} open={drawer} onClose={() => setDrawer(false)} title={edit ? `Edit ${edit.name}` : "Add User"}>
        <div className="space-y-3">
          <Field label="Name" required><input className={inputCls} value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} /></Field>
          {/* QA-141: a mistyped login email is an account nobody can ever mail or reset. */}
          <Field label="Email" required>
            <input type="email" className={inputCls} value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />
            {form.email && emailError(form.email) && <p className="mt-1 text-xs text-red-600">{emailError(form.email)}</p>}
          </Field>
          <Field label={edit ? "New password (blank = unchanged)" : "Password"} required={!edit}>
            <input type="password" className={inputCls} value={form.password ?? ""} onChange={(e) => set("password", e.target.value)} />
          </Field>
          <Field label="Role (the preset profile — its toggled rights apply on sign-in)">
            <select className={inputCls} value={form.role} onChange={(e) => set("role", e.target.value)}>
              {["Admin", "Operations", "Center Manager", "Location", "Enrollment", "Trainer"].map((r) => <option key={r}>{r}</option>)}
            </select>
            <RolePresetSummary role={form.role} />
          </Field>
          {["Location", "Trainer", "Center Manager"].includes(form.role) && (
            <Field label="Which centres this account can see" required={form.role === "Center Manager"}>
              <select multiple className={inputCls + " h-32"} value={form.location_scope ?? []}
                onChange={(e) => set("location_scope", [...e.target.selectedOptions].map((o) => o.value))}>
                {offerable(locations, form.location_scope).map((l: any) => <option key={l._id} value={l._id} title={l.name}>{l.name}</option>)}
              </select>
              {/* 2026-08-12: an approved Trainer/Location user with no scope signs in to a
                  completely empty app and cannot tell why. Say so at the moment of approval. */}
              {(form.location_scope ?? []).length === 0 && (
                <p className="mt-1 text-xs font-medium text-amber-700">
                  {form.role === "Center Manager" ? "A Center Manager must have at least one centre - pick one or more before saving." : "⚠ No location selected — this user will sign in and see no locations, batches or candidates at all. Pick at least one."}
                </p>
              )}
            </Field>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.can_edit} onChange={(e) => set("can_edit", e.target.checked)} /> Can edit (off = view only)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active ?? true} onChange={(e) => set("active", e.target.checked)} /> Active</label>
          {/* QA-2461 (Umesh, 2026-09-11): testing on the live system mails every Admin on every parked
              cost, and real people were being disturbed at their inbox during a working day. Worded for
              what it does to the PERSON - the alert still reaches them, only the email stops. */}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.mail_enabled ?? true} onChange={(e) => set("mail_enabled", e.target.checked)} /> Send this account emails</label>
          <p className="-mt-1 pl-6 text-[11px] text-gray-500">Turn this off while testing so this person is not emailed. They still see alerts in the app, and you can turn it back on at any time.</p>
          {/* 2026-08-11 (CEO): "किसी को special देने तो admin दे पाएगा" */}
          {edit && <SpecialGrants form={form} set={set} />}
          {edit && <RevokedRights form={form} set={set} />}
          {edit?.approval_status === "Pending" && (
            <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <Btn onClick={async () => { try { await api(`/api/users/${edit._id}`, { method: "PATCH", json: { ...form, password: form.password || undefined, approval: "approve" } }); setDrawer(false); load(); } catch (e: any) { setError(e.message); } }}>Approve with these settings</Btn>
              <Btn kind="danger" onClick={async () => { try { await api(`/api/users/${edit._id}`, { method: "PATCH", json: { approval: "reject" } }); setDrawer(false); load(); } catch (e: any) { setError(e.message); } }}>Reject</Btn>
            </div>
          )}
          <Btn feedback resetKey={JSON.stringify(form)} onClick={save} disabled={savingU || !form.name || !form.email || !!emailError(form.email) || (!edit && !form.password) || (form.role === "Center Manager" && (form.location_scope ?? []).length === 0)}>{savingU ? "Saving…" : edit ? "Save" : "Add User"}</Btn>
        </div>
      </Drawer>
    </Section>
  );
}

// QA-073 (CEO [34:59] "preset profiles"): show what the chosen profile actually carries,
// at the moment of choosing it — the matrix tab remains where it is edited.
function RolePresetSummary({ role }: { role?: string }) {
  const [roles, setRoles] = useState<any[]>([]);
  // QA-2624. The empty catch here was the worst of the five in this file, because this component
  // does not merely go blank on a failure — it makes a STATEMENT. With `roles` stuck at [], the
  // sentence below reads "This profile carries 0 rights" to an administrator AT THE MOMENT OF
  // CHOOSING A ROLE. That is not a missing control; it is a false claim about permissions, dressed
  // as a measurement, on the screen where someone decides what a colleague can do.
  const [rolesFailed, setRolesFailed] = useState(false);
  useEffect(() => {
    api("/api/permissions")
      .then((d) => { setRoles(d.roles ?? []); setRolesFailed(false); })
      .catch((e: any) => { setRolesFailed(true); console.error("[admin] role presets failed to load; the profile summary cannot be shown:", e); });
  }, []);
  if (!role || role === "Admin") return role === "Admin" ? <p className="mt-1 text-[11px] text-gray-500">Admin bypasses the matrix — every right, always.</p> : null;
  if (rolesFailed) return (
    <p className="mt-1 text-[11px] text-amber-700">
      What this profile carries could not be loaded, so it is not shown here rather than shown as none. Check the Permissions tab.
    </p>
  );
  const set = roles.find((r) => r.role === role)?.permissions ?? [];
  return (
    <p className="mt-1 text-[11px] text-gray-500" title={set.join(", ") || "no rights toggled"}>
      This profile carries <b>{set.length}</b> right{set.length === 1 ? "" : "s"}{set.length ? `: ${set.slice(0, 4).map((p: string) => p.split(".").pop()).join(", ")}${set.length > 4 ? "…" : ""}` : ""} — adjust per-user below after saving, or per-role on the Permissions tab.
    </p>
  );
}

// Per-user special grants on top of the role's toggled set (2026-08-11, CEO).
function SpecialGrants({ form, set }: any) {
  const [catalog, setCatalog] = useState<any[]>([]);
  // QA-2624: `if (!catalog.length) return null` cannot tell "the catalogue is empty" from "that
  // request was refused", so a failed fetch made this whole section DISAPPEAR from the user form.
  // An administrator who opened the form to grant a right sees no grant control and reasonably
  // concludes there is none to give.
  const [catalogFailed, setCatalogFailed] = useState(false);
  useEffect(() => {
    api("/api/permissions")
      // QA-2628: `?? []` because a 200 whose body lacks `catalog` would otherwise put `undefined`
      // into state, and `catalog.length` then throws where the sibling list merely renders empty.
      .then((d) => { setCatalog(d.catalog ?? []); setCatalogFailed(false); })
      .catch((e: any) => { setCatalogFailed(true); console.error("[admin] permission catalogue failed to load; special grants cannot be shown:", e); });
  }, []);
  if (catalogFailed) return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
      Special rights could not be loaded, so they are not shown. Any rights this user already has are unchanged and saving here will not remove them.
    </p>
  );
  if (!catalog.length) return null;
  const extra: string[] = form.extra_permissions ?? [];
  const toggle = (key: string) =>
    set("extra_permissions", extra.includes(key) ? extra.filter((k) => k !== key) : [...extra, key]);

  // 2026-08-12: granting a trusted person everything meant ticking sixteen boxes one at a time.
  // Select all does it in one, and unticks the same way; the box shows a dash while only some
  // are granted, so it never claims a state that isn't true.
  const allKeys = catalog.map((p) => p.key);
  const allOn = allKeys.length > 0 && allKeys.every((k) => extra.includes(k));
  const someOn = !allOn && allKeys.some((k) => extra.includes(k));

  return (
    <details className="rounded-lg border border-gray-200 p-3">
      <summary className="cursor-pointer text-sm font-medium">Special rights ({extra.length} granted) — on top of the role's set</summary>
      <label className="mt-2 flex items-center gap-2 border-b border-gray-200 pb-2 text-xs font-semibold">
        <input
          type="checkbox"
          checked={allOn}
          ref={(el) => { if (el) el.indeterminate = someOn; }}
          onChange={() => set("extra_permissions", allOn ? [] : allKeys)}
        />
        <span>Select all — grant every right ({allKeys.length})</span>
      </label>
      <div className="mt-2 grid gap-1.5 md:grid-cols-2">
        {catalog.map((p) => (
          <label key={p.key} className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={extra.includes(p.key)} onChange={() => toggle(p.key)} />
            <span><b>{p.group}</b> · {p.label}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

// CEO 14/08 [35:07]: "give them additional rights OR REMOVE the rights" — the deny half.
// A ticked right here is taken away from THIS user even though their role (or an extra
// grant) carries it. Deny wins; pointless on an Admin, whose role bypasses every check.
function RevokedRights({ form, set }: any) {
  const [catalog, setCatalog] = useState<any[]>([]);
  // QA-2624, same shape as SpecialGrants: a refused fetch silently removed the "Removed rights"
  // section, so an administrator who came to check what had been taken away from a user saw
  // nothing and could read that as nothing being taken away.
  const [catalogFailed, setCatalogFailed] = useState(false);
  useEffect(() => {
    api("/api/permissions")
      // QA-2628: `?? []` because a 200 whose body lacks `catalog` would otherwise put `undefined`
      // into state, and `catalog.length` then throws where the sibling list merely renders empty.
      .then((d) => { setCatalog(d.catalog ?? []); setCatalogFailed(false); })
      .catch((e: any) => { setCatalogFailed(true); console.error("[admin] permission catalogue failed to load; removed rights cannot be shown:", e); });
  }, []);
  if (catalogFailed && form.role !== "Admin") return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
      Removed rights could not be loaded, so they are not shown — this does not mean none are set. Any already removed stay removed and saving here will not restore them.
    </p>
  );
  if (!catalog.length || form.role === "Admin") return null;
  const revoked: string[] = form.revoked_permissions ?? [];
  const toggle = (key: string) =>
    set("revoked_permissions", revoked.includes(key) ? revoked.filter((k) => k !== key) : [...revoked, key]);
  return (
    <details className="rounded-lg border border-red-200 p-3">
      <summary className="cursor-pointer text-sm font-medium text-red-700">Removed rights ({revoked.length}) — taken away from this user, wins over the role</summary>
      <div className="mt-2 grid gap-1.5 md:grid-cols-2">
        {catalog.map((p) => (
          <label key={p.key} className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={revoked.includes(p.key)} onChange={() => toggle(p.key)} />
            <span><b>{p.group}</b> · {p.label}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

// Permission matrix (2026-08-11, CEO — AWS-style group toggles): each role is a group;
// tick which feature-rights it carries. Applies within seconds, no re-login needed.
function Permissions({ error, setError }: any) {
  const [catalog, setCatalog] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [saving, setSaving] = useState("");

  const load = () => api("/api/permissions").then((d) => { setCatalog(d.catalog); setRoles(d.roles); }).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);

  // QA-025 P1: a cell is none / view / edit now. Encoding stays backward-compatible — a
  // bare key means edit (its meaning since day one), "key:view" is the new middle level.
  const levelOf = (r: any, key: string) =>
    r.permissions.includes(key) ? "edit" : r.permissions.includes(`${key}:view`) ? "view" : "none";
  async function setLevel(role: string, key: string, level: string) {
    const r = roles.find((x) => x.role === role);
    if (!r) return;
    const next = r.permissions.filter((k: string) => k !== key && k !== `${key}:view` && k !== `${key}:edit`);
    if (level === "edit") next.push(key);
    if (level === "view") next.push(`${key}:view`);
    setSaving(role + key);
    try {
      await api("/api/permissions", { method: "PUT", json: { role, permissions: next } });
      load();
    } catch (e: any) { setError(e.message); }
    setSaving("");
  }

  const groups = [...new Set(catalog.map((p) => p.group))];
  const editableRoles = roles.filter((r) => r.role !== "Admin");

  return (
    <Section title="Role permissions — what each role's group can do">
      <p className="mb-3 text-sm text-gray-500">
        Each cell is <b>—</b> (no access), <b>view</b> (read-only where the screen supports it) or <b>edit</b> (full right).
        Admin always has everything. Individual users can get <b>special rights</b> on top via Users &amp; Access → open the user.
        The key control the CEO asked for — <b>who approves sheet changes</b> — is the first row.
        View-level enforcement is live on the finance screens (costs, invoices, approvals queue); more screens join phase by phase.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-gray-500">
              <th className="py-2 pr-3">Right</th>
              {editableRoles.map((r) => <th key={r.role} className="px-2 py-2 text-center">{r.role}</th>)}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g}>
                <tr className="bg-gray-50"><td colSpan={1 + editableRoles.length} className="px-2 py-1.5 text-xs font-semibold text-gray-600">{g}</td></tr>
                {catalog.filter((p) => p.group === g).map((p) => (
                  <tr key={p.key} className="border-b border-gray-100">
                    <td className="py-1.5 pr-3">{p.label}</td>
                    {editableRoles.map((r) => {
                      const lv = levelOf(r, p.key);
                      return (
                        <td key={r.role} className="px-2 py-1.5 text-center">
                          <select disabled={saving === r.role + p.key}
                            className={`rounded border px-1 py-0.5 text-xs ${lv === "edit" ? "border-green-300 bg-green-50 text-green-800" : lv === "view" ? "border-blue-300 bg-blue-50 text-blue-800" : "border-gray-200 bg-gray-50 text-gray-400"}`}
                            value={lv} onChange={(e) => setLevel(r.role, p.key, e.target.value)}>
                            <option value="none">—</option>
                            <option value="view">view</option>
                            <option value="edit">edit</option>
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function SyncSources({ error, setError }: any) {
  const [items, setItems] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ frequency: "Manual only" });
  const [mapping, setMapping] = useState("");
  const [edit, setEdit] = useState<any>(null);
  const [running, setRunning] = useState("");
  const [result, setResult] = useState("");

  const load = () => api("/api/sync-sources").then((d) => setItems(d.items)).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);

  function open(s?: any) {
    setEdit(s ?? null);
    setForm(s ?? { frequency: "Manual only" });
    setMapping(s ? JSON.stringify(s.field_mappings ?? {}, null, 2) : '{\n  "Center ID": "external_id",\n  "Job role": "job_role",\n  "Status": "approval_status",\n  "Target": "approved_target",\n  "TC Status": "tc_status"\n}');
  }
  async function save() {
    try {
      const json = {
        ...form,
        field_mappings: form.mode === "watch" ? {} : JSON.parse(mapping),
        key_columns: typeof form.key_columns === "string"
          ? form.key_columns.split(",").map((s: string) => s.trim()).filter(Boolean)
          : form.key_columns,
      };
      if (edit) await api(`/api/sync-sources/${edit._id}`, { method: "PATCH", json });
      else await api("/api/sync-sources", { method: "POST", json });
      setEdit(null); setForm({ frequency: "Manual only" }); load();
    } catch (e: any) { setError(e.message.includes("JSON") ? "Field mappings must be valid JSON" : e.message); throw e; }
  }
  async function run(id: string) {
    setRunning(id); setResult("");
    try {
      const r = await api(`/api/sync-sources/${id}/run`, { method: "POST" });
      setResult(r.tabs !== undefined
        ? `Status ${r.status}: ${r.changes} cell change(s) across ${r.tabs} tab(s)${r.error ? " — " + r.error : ""}`
        : `Status ${r.status}: ${r.created} changes detected${r.error ? " — " + r.error : ""}`);
      load();
    } catch (e: any) { setError(e.message); }
    setRunning("");
  }

  return (
    <div className="space-y-4">
      <Section title="Sync sources (external sheets)">
        {result && <p className="mb-2 rounded bg-blue-50 px-3 py-2 text-sm text-blue-700">{result}</p>}
        <DataTable rows={items} onRowClick={open}
          cardTitle={(r: any) => r.name}
          columns={[
            { key: "name", label: "Name", sortable: true },
            { key: "mode", label: "Mode", render: (r: any) => r.mode === "watch" ? <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-700">Watch · {r.interval_minutes ?? 30}m</span> : <span className="text-xs text-gray-500">Mapped</span> },
            { key: "source_url", label: "URL", render: (r: any) => <span className="block max-w-64 truncate text-xs" title={r.source_url}>{r.source_url}</span> },
            // QA-168 (second half): a watch source polls on interval_minutes regardless of its stored
            // frequency — showing "Manual only" here is what misled the QA-166 diagnosis. Say what it does.
            { key: "frequency", label: "Frequency", mobile: false, render: (r: any) => r.mode === "watch" ? `Every ${r.interval_minutes ?? 30} min (auto)` : (r.frequency ?? "—") },
            { key: "last_synced_at", label: "Last sync", sortable: true, sortValue: (r: any) => r.last_synced_at ? new Date(r.last_synced_at).getTime() : null, render: (r: any) => fmtDT(r.last_synced_at) },
            { key: "last_status", label: "Status", render: (r: any) => <Chip value={r.last_status} /> },
            { key: "_run", label: "", render: (r: any) => <Btn small disabled={running === r._id} onClick={() => run(r._id)}>{running === r._id ? "Syncing…" : "Sync Now"}</Btn> },
          ]} empty="No sync source configured yet — add the SDP sheet CSV URL when access is available." />
        {items.some((i) => i.last_error) && (
          <p className="mt-2 text-xs text-red-600">Last error: {items.find((i) => i.last_error)?.last_error}</p>
        )}
      </Section>
      <Section title={edit ? `Edit ${edit.name}` : "Add sync source"}>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Name" required><input className={inputCls} value={form.name ?? ""} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="URL (CSV export, xlsx, or OneDrive share link)" required><input className={inputCls} value={form.source_url ?? ""} onChange={(e) => setForm({ ...form, source_url: e.target.value })} placeholder="https://… (OneDrive share links work as-is)" /></Field>
          <Field label="Mode">
            <select className={inputCls} value={form.mode ?? "mapped"} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              <option value="mapped">Mapped (writes review queue for Location fields)</option>
              <option value="watch">Watch (track every tab & cell — Sheet Watch)</option>
            </select>
          </Field>
        </div>
        {form.mode === "watch" ? (
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <Field label="Poll every (minutes)">
              <input type="number" className={inputCls} value={form.interval_minutes ?? 30} onChange={(e) => setForm({ ...form, interval_minutes: +e.target.value })} />
            </Field>
            <Field label="Row identity columns (comma-separated)">
              <input className={inputCls}
                value={Array.isArray(form.key_columns) ? form.key_columns.join(", ") : form.key_columns ?? ""}
                onChange={(e) => setForm({ ...form, key_columns: e.target.value })}
                placeholder="Institution Name, Job role" />
            </Field>
          </div>
        ) : (
          <>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <Field label="Frequency">
                <select className={inputCls} value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
                  <option>Manual only</option><option>Daily</option>
                </select>
              </Field>
            </div>
            <Field label='Field mappings (JSON: "Sheet Column" → erp_field; one column must map to external_id. Per job role there are two shapes. If the sheet has ONE ROW PER JOB ROLE, map its job-role column to "job_role" and then write "approved_target", "tc_status", "tc_id" bare — each row is matched to that TC ID&apos;s own target row. If the sheet has A COLUMN PER JOB ROLE, name the programme in the mapping instead: "approved_target:<PROGRAM_CODE>". Never point one column at one programme code when the sheet is one row per job role — every one of a centre&apos;s rows would write that same programme.)'>
              <textarea className={inputCls + " mt-1 h-40 font-mono text-xs"} value={mapping} onChange={(e) => setMapping(e.target.value)} />
            </Field>
          </>
        )}
        <div className="mt-2 flex gap-2">
          <Btn feedback resetKey={JSON.stringify(form) + mapping} onClick={save} disabled={!form.name || !form.source_url}>{edit ? "Save" : "Add source"}</Btn>
          {edit && <Btn kind="ghost" onClick={() => open()}>New</Btn>}
        </div>
      </Section>
    </div>
  );
}

// RPL M24 — which actions need a second person, and the queue of requests waiting.
// Everything ships OFF: with no switch enabled the app behaves exactly as before.
function Approvals({ error, setError }: any) {
  // approval-withdraw: which rows are the signed-in user's own (display only; the server decides).
  const { data: _approvalsSession } = useSession();
  const meId = String((_approvalsSession?.user as any)?.id ?? "");
  const [config, setConfig] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [status, setStatus] = useState("Pending");
  const [note, setNote] = useState<Record<string, string>>({});
  const [approvedAmount, setApprovedAmount] = useState<Record<string, string>>({});
  const [amountError, setAmountError] = useState<Record<string, string>>({});

  // QA-1827: the named-approver picker needs people to pick. Fetched once; the list is small.
  const [people, setPeople] = useState<any[]>([]);

  // QA-2578: `map_to_category` was fully implemented server-side — read, validated against an
  // active head, and replayed — and reachable from NO screen: `grep map_to_category --include=*.tsx`
  // returned zero, so this panel only ever sent {decision, note, approved_amount}. That left the
  // CEO's first option unbuildable in practice: *"यह उसको एप्रोप्रियेट हेड, सबहेड में डाल पाएं या
  // फिर एक नया हेड और सबहेड क्रिएट करें"* — the approver could only ever do the SECOND. Approving
  // with nothing chosen still creates the head as proposed, so this select is additive and the
  // existing default is untouched.
  const [mapTo, setMapTo] = useState<Record<string, string>>({});
  const [cats, setCats] = useState<any[]>([]);
  const [catsFailed, setCatsFailed] = useState(false);
  const load = () => api(`/api/approvals?status=${status}`).then((d) => { setConfig(d.config); setItems(d.items); })
    .catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, [status]);
  // QA-2624: an empty catch here produces the same class of false statement as the role summary —
  // with `people` stuck at [], the branch below prints "No active <role> accounts to name", which
  // tells an administrator there is nobody to name when in fact the list was never fetched.
  const [peopleFailed, setPeopleFailed] = useState(false);
  useEffect(() => {
    api("/api/users")
      .then((d) => { setPeople(d.items ?? []); setPeopleFailed(false); })
      .catch((e: any) => { setPeopleFailed(true); console.error("[admin] the people list failed to load; named approvers cannot be listed:", e); });
  }, []);
  // The cost-category master is readable by every role by design (money masked, structure travels),
  // so this needs no extra grant beyond the one already required to stand on this screen.
  //
  // QA-2597. This fetch shipped in -310 with an EMPTY catch, and on THIS screen an empty catch is
  // worse than it looks: `cats` is the only source for the map-to-a-head control, so one refused
  // request leaves the approver with exactly one option — "Create the head as proposed" — which is
  // the branch -310 exists to stop being the only one. Silently, with no error and no console line
  // OF THE APPLICATION'S OWN — QA-2599 corrects the first version of this comment, which said a
  // live checker's console rule "sees nothing": the browser still logs its own `Failed to load
  // resource ... 403`, so a COUNT rule does see a line. It just names no control and no
  // consequence, which is the half that actually mattered. Same class as QA-2582, which was
  // fixed and shipped two files away in this very release; that fix was scoped to a QA id when the
  // defect was a class. The failure is NOT fatal to the screen — the queue itself still loads — so
  // it is named where the missing control is, not raised as a page-level error.
  useEffect(() => {
    api("/api/master-lists/cost-categories")
      .then((d) => { setCats(d.items ?? []); setCatsFailed(false); })
      .catch((e: any) => { setCatsFailed(true); console.error("[admin] cost-head list failed to load; the approver cannot file a parked cost onto an existing head:", e); });
  }, []);

  async function toggle(action: string, enabled: boolean, approver_role?: string, approver_users?: string[]) {
    try { await api("/api/approvals", { method: "PUT", json: { action, enabled, approver_role, ...(approver_users ? { approver_users } : {}) } }); load(); }
    catch (e: any) { setError(e.message); }
  }
  async function decide(id: string, decision: string) {
    const amount = approvedAmount[id];
    // QA-2958: a non-empty partial amount that is not a usable number must NEVER fall through to "approve in full".
    // Empty keeps today's meaning; anything else is parsed, and a refusal posts nothing and leaves the row as it is.
    let sanctioned: number | undefined;
    if (decision === "Approved" && String(amount ?? "").trim() !== "") {
      const requested = Number(items.find((i: any) => i._id === id)?.payload?.amount);
      const parsed = parsePartialAmount(amount);
      if (parsed === null) { setAmountError({ ...amountError, [id]: PARTIAL_AMOUNT_UNCLEAR }); return; }
      if (Number.isFinite(requested) && parsed > requested) {
        setAmountError({ ...amountError, [id]: `Amount maangi gayi raashi (₹${requested.toLocaleString("en-IN")}) se zyada nahi ho sakti` });
        return;
      }
      sanctioned = parsed;
    }
    if (amountError[id]) setAmountError({ ...amountError, [id]: "" });
    // QA-2578: sent ONLY on an approval that actually chose a head. An empty string is not sent at
    // all rather than sent as "", because the route treats `map_to_category !== undefined` as the
    // caller having expressed an intent — passing "" would mean "map to nothing", which is a third
    // state nobody asked for.
    const mapped = decision === "Approved" ? String(mapTo[id] ?? "").trim() : "";
    // pending-head-cap-bind: approving a Pending head carries the limit the approver is looking at; the
    // server refuses (and the list reloads to the current limit) if its creator changed it meanwhile.
    const row = items.find((x: any) => String(x._id) === String(id));
    const seenCap = decision === "Approved" && row?.payload?.kind === "head-approval" ? { seen_cap: row.head_cap ? { amount: row.head_cap.amount, unit: row.head_cap.unit, min_billable: row.head_cap.min_billable, basis: row.head_cap.basis } : null } : {};
    try {
      await api(`/api/approvals/${id}`, {
        method: "POST",
        json: {
          decision,
          note: note[id],
          ...(sanctioned !== undefined ? { approved_amount: sanctioned } : {}),
          ...(mapped ? { map_to_category: mapped } : {}),
          ...seenCap,
          // -352: a Pending cost can be edited by its raiser; the server refuses a decision on a version not seen.
          ...(row?.action === "cost.post" ? { seen_revision: Number(row.revision ?? 0) } : {}),
        },
      });
      load();
    }
    catch (e: any) { setError(e.message); load(); }
  }

  return (
    <div className="space-y-4">
      <Section title="Which actions need a second person's approval">
        <p className="mb-3 text-sm text-gray-500">
          All off by default. Turn one on and that action stops applying immediately — it is parked
          for the chosen role to approve. An initiator can never approve their own request.
        </p>
        <ul className="divide-y">
          {config.map((c) => (
            <li key={c.action} className="py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-medium">{APPROVAL_LABELS[c.action] ?? c.action}</span>
              <div className="flex items-center gap-3">
                <select className="rounded-lg border border-gray-300 px-2 py-1 text-sm" value={c.approver_role}
                  onChange={(e) => toggle(c.action, c.enabled, e.target.value)}>
                  {["Admin", "Operations"].map((r) => <option key={r}>{r}</option>)}
                </select>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={c.enabled} onChange={(e) => toggle(c.action, e.target.checked, c.approver_role)} />
                  {c.enabled ? "Approval required" : "Off"}
                </label>
              </div>
            </div>
            {/* QA-1827 (Umesh): "admin mein name user list hogi". A role was the only granularity,
                so "only these three may approve" could not be said. Named approvers NARROW the
                role — tick nobody and the role decides exactly as it always did. */}
            {c.enabled && (
              <div className="mt-2 rounded-lg bg-gray-50 px-3 py-2">
                <div className="mb-1 text-xs text-gray-500">
                  {(c.approver_users ?? []).length
                    ? `Only these ${(c.approver_users ?? []).length} may decide it — everyone else with the role is refused.`
                    : `Anyone with the ${c.approver_role} role may decide it. Tick people to narrow it to them.`}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {people.filter((u: any) => u.role === c.approver_role && u.active !== false && !u.dropped).map((u: any) => {
                    const on = (c.approver_users ?? []).includes(String(u._id));
                    return (
                      <label key={u._id} className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={on}
                          onChange={() => toggle(c.action, c.enabled, c.approver_role,
                            on ? (c.approver_users ?? []).filter((x: string) => x !== String(u._id))
                               : [...(c.approver_users ?? []), String(u._id)])} />
                        {u.name}
                      </label>
                    );
                  })}
                  {peopleFailed ? (
                    <span className="text-xs text-amber-700">The people list could not be loaded, so who can be named is not shown — this does not mean nobody can be.</span>
                  ) : !people.some((u: any) => u.role === c.approver_role) && (
                    <span className="text-xs text-gray-400">No active {c.approver_role} accounts to name.</span>
                  )}
                </div>
              </div>
            )}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Requests — ${items.length}`} actions={
        <select className="rounded-lg border border-gray-300 px-2 py-1 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
          {["Pending", "Applying", "Approved", "Rejected", "Cancelled", "all"].map((s) => <option key={s} value={s}>{approvalStatusLabel(s)}</option>)}
        </select>
      }>
        {items.length === 0 ? <p className="text-sm text-gray-400">Nothing waiting.</p> : (
          <ul className="space-y-2">
            {items.map((r) => (
              <li key={r._id} id={`approval-request-${r._id}`} data-approval-request-id={r._id} className="rounded-lg border px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium">{r.summary}{parkedCostHeadNote(r)}</div>
                    {/* -353: a plain cost entry shows its bill (or that there is none) before the decision. */}
                    {r.action === "cost.post" && !r.payload?.kind && <div className="text-xs text-gray-700"><BillLinks files={r.payload?.bill_files} count={r.payload?.bill_count} none="No bill attached" /></div>}
                    <div className="text-xs text-gray-500">
                      {r.location?.name ? `${r.location.name} · ` : ""}requested by {r.initiator?.name} · {fmtDT(r.createdAt)}
                      {/* QA-2296: this said "decided by X" beside the REQUEST's timestamp. The
                          decision time is stored (`decided_at`) and was rendered nowhere, so the one
                          line an auditor reads carried the wrong clock. */}
                      {r.decided_by?.name ? ` · ${r.status === "Cancelled" ? "withdrawn" : "decided"} by ${r.decided_by.name}${r.decided_at ? ` · ${fmtDT(r.decided_at)}` : ""}` : ""}
                    </div>
                    {/* QA-2295 (live checker, -299): the rejection REASON was stored and readable on
                        no screen the raiser could reach. It is rendered here for any decided request,
                        which is the row the approver and the Admin already have open - and, with the
                        costs page fix, on the raiser's own submissions list too. A rejection nobody
                        can read is a cost that quietly never gets reposted. */}
                    {r.status !== "Pending" && r.decision_note ? (
                      <div className="mt-1 text-xs text-gray-700">
                        <span className="text-gray-500">{r.status === "Rejected" || r.status === "Cancelled" ? "Reason: " : "Note: "}</span>
                        {r.decision_note}
                      </div>
                    ) : null}
                    {["Applying", "Approved"].includes(r.status) && r.approved_amount !== undefined ? (
                      <div className="mt-1 text-xs text-gray-700">Approved amount: ₹{Number(r.approved_amount).toLocaleString("en-IN")}</div>
                    ) : null}
                  </div>
                  <Chip value={r.status} label={approvalStatusLabel(r.status)} />
                </div>
                {/* approval-withdraw: the raiser's own Pending request can be taken back (the server re-checks both). */}
                {r.status === "Pending" && meId && String(r.initiator?._id ?? r.initiator ?? "") === meId && (
                  <div className="mt-2 flex flex-wrap items-center gap-2" data-own-request>
                    <span className="text-xs text-gray-500">You raised this request.</span>
                    <WithdrawRequestButton what={r.summary} onDismiss={() => load()} onWithdraw={async (reason) => {
                      await api(`/api/approvals/${r._id}`, { method: "PATCH", json: { action: "withdraw", ...(reason ? { reason } : {}) } });
                      await load();
                    }} />
                  </div>
                )}
                {["Pending", "Applying"].includes(r.status) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {r.status === "Pending" && (r.action === "cost.post" || r.action === "costcategory.create") && r.payload?.amount !== undefined && (
                      <input type="text" inputMode="decimal" data-partial-amount aria-invalid={!!amountError[r._id]}
                        className={inputCls + " max-w-44"} placeholder={`Approve ₹${Number(r.payload.amount).toLocaleString("en-IN")} or less`}
                        value={approvedAmount[r._id] ?? ""}
                        onPaste={(e) => { partialAmountPasteBlocked(e); }}
                              onChange={(e) => { if (!partialAmountTypingOk(e.target.value)) return; setApprovedAmount({ ...approvedAmount, [r._id]: e.target.value }); if (amountError[r._id]) setAmountError({ ...amountError, [r._id]: "" }); }} />
                    )}
                    {amountError[r._id] && <p role="alert" data-partial-amount-error className="w-full text-xs text-red-700">{amountError[r._id]}</p>}
                    {/* QA-2578. `min-w-0 max-w-[13rem]` is not decoration: a <select> takes its
                        intrinsic width from its WIDEST OPTION, and a head label here is
                        "Head → Subhead" of two admin-typed names, so it is the longest option list
                        on this screen. -309 shipped exactly this cap on the finance filters after
                        a 76-character centre name was measured in production. */}
                    {/* QA-1977: a head-only request is about a head that ALREADY exists and is in use; there is nothing to map. */}
                    {["Pending", "Applying"].includes(r.status) && r.payload?.kind === "cap-approval" && (<span className="text-xs text-gray-600">Pre-approved policy proposal. The effective policy stays unchanged until a different finance approver agrees.{r.payload?.proposed && <span className="block">Proposed cap: {r.payload.proposed.pre_approved_amount ?? "None"}; unit: {r.payload.proposed.pre_approved_unit ?? "Fixed amount"}; basis: {r.payload.proposed.pre_approved_basis ?? "None"}; minimum billable: {r.payload.proposed.pre_approved_min_billable ?? "None"}</span>}</span>)}
                    {r.status === "Pending" && r.action === "costcategory.create" && r.payload?.kind === "head-approval" && (
                      <span className="text-xs text-gray-600">
                        This head was added while entering a cost and is already in use, marked &quot;Not approved&quot;. Approving marks it approved; rejecting marks it rejected and keeps the costs filed under it.
                        {r.head_cap && (
                          <span className="block font-medium text-gray-800" data-head-cap>
                            {r.head_cap.amount === null && !r.head_cap.basis ? "No pre-approved limit" : `Pre-approved limit: ${r.head_cap.label}`}
                          </span>
                        )}
                      </span>
                    )}
                    {r.status === "Pending" && r.action === "costcategory.create" && !["head-approval", "cap-approval"].includes(r.payload?.kind) && (
                      <select className={inputCls + " min-w-0 max-w-[13rem]"}
                        value={mapTo[r._id] ?? ""}
                        onChange={(e) => setMapTo({ ...mapTo, [r._id]: e.target.value })}>
                        <option value="">Create the head as proposed</option>
                        {cats.filter((c: any) => c.active !== false).map((c: any) => {
                          const parent = c.parent ? cats.find((p: any) => String(p._id) === String(c.parent)) : null;
                          return <option key={c._id} value={c._id}>{parent ? `${parent.name} → ${c.name}` : c.name}</option>;
                        })}
                      </select>
                    )}
                    {/* QA-2597: say why the only choice is "create as proposed" rather than letting
                        a failed fetch look like an empty master list. */}
                    {r.status === "Pending" && r.action === "costcategory.create" && !["head-approval", "cap-approval"].includes(r.payload?.kind) && catsFailed && (
                      <span className="text-xs text-amber-700">
                        Cost heads could not be loaded, so filing this onto an existing head is unavailable — approving now creates the head as proposed. Reload to try again.
                      </span>
                    )}
                    {r.status === "Pending" && <input className={inputCls + " max-w-72"} placeholder="Note (optional)"
                      value={note[r._id] ?? ""} onChange={(e) => setNote({ ...note, [r._id]: e.target.value })} />}
                    <Btn small onClick={() => decide(r._id, "Approved")}>{r.status === "Applying" ? "Resume apply" : <>Approve &amp; apply</>}</Btn>
                    {r.status === "Pending" && <Btn small kind="danger" onClick={() => decide(r._id, "Rejected")}>Reject</Btn>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function MasterLists({ error, setError }: any) {
  // QA-118/119 (15/08): job roles and schemes join the editable masters. Schemes carry
  // the hours-and-money facts (Manish's data) that make the assessment threshold honest.
  const [lists, setLists] = useState<any>({ "cost-categories": [], "drop-reasons": [], "job-roles": [], "schemes": [], "mobilisers": [], "parties": [] });
  const [names, setNames] = useState<any>({});
  const TITLES: Record<string, string> = { "cost-categories": "Cost Categories", "drop-reasons": "Drop Reasons", "job-roles": "Job Roles", "schemes": "Schemes (hours & amount)", "mobilisers": "Mobilisers", "parties": "Parties (invoices billed to)" };

  const load = () => Promise.all(
    Object.keys(lists).map((l) => api(`/api/master-lists/${l}`).then((d) => ({ l, items: d.items }))),
  ).then((rs) => setLists(Object.fromEntries(rs.map((r) => [r.l, r.items])))).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function add(list: string) {
    try { await api(`/api/master-lists/${list}`, { method: "POST", json: { name: names[list] } }); setNames({ ...names, [list]: "" }); load(); }
    catch (e: any) { setError(e.message); throw e; }
  }
  async function saveScheme(id: string, patch: any) {
    try { await api(`/api/master-lists/schemes/${id}`, { method: "PATCH", json: patch }); load(); }
    catch (e: any) { setError(e.message); }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Object.entries(lists).map(([list, items]: any) => (
        <Section key={list} title={TITLES[list] ?? list}>
          {list === "cost-categories" ? (
            <CostHeads items={items} reload={load} setError={setError} />
          ) : list === "mobilisers" ? (
            <Mobilisers items={items} reload={load} setError={setError} />
          ) : list === "parties" ? (
            <Parties items={items} reload={load} setError={setError} />
          ) : list === "schemes" ? (
            <div className="mb-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-gray-500">
                  <th className="py-1 pr-2">Scheme</th><th className="py-1 pr-2">Total hrs</th><th className="py-1 pr-2">Min hrs</th><th className="py-1 pr-2">Amount (₹)</th><th></th>
                </tr></thead>
                <tbody>
                  {items.map((s: any) => <SchemeRow key={s._id} s={s} onSave={saveScheme} />)}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-gray-500">Min ÷ total hours sets the assessment threshold for that scheme's batches; blank = the Defaults percentage applies.</p>
            </div>
          ) : (
            <ul className="mb-3 flex flex-wrap gap-1.5">
              {items.map((i: any) => <li key={i._id} className="rounded-full bg-gray-100 px-3 py-1 text-xs">{i.name}</li>)}
            </ul>
          )}
          {/* Cost heads carry their own Add form — a bare name box cannot say which head a subhead
              belongs under, and a subhead created without a parent is a head nobody meant to make. */}
          {list !== "cost-categories" && list !== "mobilisers" && list !== "parties" && (
            <div className="flex gap-2">
              <input className={inputCls} placeholder="New entry…" value={names[list] ?? ""} onChange={(e) => setNames({ ...names, [list]: e.target.value })} />
              <Btn small feedback resetKey={names[list] ?? ""} onClick={() => add(list)} disabled={!names[list]}>Add</Btn>
            </div>
          )}
        </Section>
      ))}
    </div>
  );
}

// invoice-chain (goal-00 9 Dec): who an invoice is raised to - name, GSTIN, address. The batch Closure tab's
// "Billed to" pick offers the active rows. No delete: a party once billed is history; untick Active instead.
function Parties({ items, reload, setError }: { items: any[]; reload: () => void; setError: (s: string) => void }) {
  const [f, setF] = useState<any>({ name: "", gstin: "", address: "" });
  async function add() {
    try { await api("/api/master-lists/parties", { method: "POST", json: f }); setF({ name: "", gstin: "", address: "" }); reload(); }
    catch (e: any) { setError(e.message); throw e; }
  }
  async function toggle(p: any) {
    try { await api(`/api/master-lists/parties/${p._id}`, { method: "PATCH", json: { active: p.active === false } }); reload(); }
    catch (e: any) { setError(e.message); }
  }
  return (
    <div className="mb-3" data-testid="parties-section">
      {items.length === 0 && <p className="mb-2 text-xs text-gray-500">No parties yet. Add one below.</p>}
      <ul className="space-y-1 text-sm">
        {items.map((p: any) => (
          <li key={p._id} className="flex items-center justify-between gap-2 rounded border border-gray-100 px-2 py-1">
            <span className={p.active === false ? "text-gray-400 line-through" : ""}>
              {p.name}{p.gstin ? <span className="text-xs text-gray-500"> · {p.gstin}</span> : null}{p.address ? <span className="text-xs text-gray-500"> · {p.address}</span> : null}
            </span>
            <Btn small kind="ghost" onClick={() => toggle(p)}>{p.active === false ? "Make active" : "Make inactive"}</Btn>
          </li>
        ))}
      </ul>
      <div className="mt-3 grid gap-2 rounded border border-gray-200 p-2 md:grid-cols-3">
        <input data-testid="party-new-name" className={inputCls} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} placeholder="GSTIN (optional)" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} />
        <input className={inputCls} placeholder="Address (optional)" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        <div className="md:col-span-3"><Btn small feedback resetKey={JSON.stringify(f)} onClick={add} disabled={!f.name.trim()} testId="party-add">Add party</Btn></div>
      </div>
    </div>
  );
}

// #7/#8/#9 (Umesh, 8 Dec): who brought each student in. A mobiliser serves one or more centres; the
// enrolment dropdowns offer only the active mobilisers of the batch's centre. The rate is per candidate.
// A rate left blank saves the placeholder and is marked "not confirmed" until a real one is typed: the
// batch Costs tab refuses to turn a placeholder into money. Rates are money, so the column (and the
// API field) exists only for a reader holding finance.view, the same rule as cost-head budgets.
function Mobilisers({ items, reload, setError }: { items: any[]; reload: () => void; setError: (s: string) => void }) {
  const { can, loaded } = usePerms();
  const showMoney = loaded && can("finance.view");
  const [locations, setLocations] = useState<any[]>([]);
  useEffect(() => { api("/api/locations?limit=2000").then((d) => setLocations(d.items ?? [])).catch(() => {}); }, []);
  const [f, setF] = useState<any>({ name: "", phone: "", locations: [] as string[], rate: "" });

  async function add() {
    try {
      await api("/api/master-lists/mobilisers", { method: "POST", json: { name: f.name, phone: f.phone, locations: f.locations, ...(showMoney ? { rate: f.rate } : {}) } });
      setF({ name: "", phone: "", locations: [], rate: "" });
      reload();
    } catch (e: any) { setError(e.message); throw e; }
  }
  async function save(id: string, patch: any) {
    try { await api(`/api/master-lists/mobilisers/${id}`, { method: "PATCH", json: patch }); reload(); }
    catch (e: any) { setError(e.message); throw e; }
  }
  const picked = (e: any) => Array.from(e.target.selectedOptions as HTMLCollectionOf<HTMLOptionElement>).map((o) => o.value);

  return (
    <div className="mb-3" data-testid="mobilisers-section">
      {items.length === 0 && <p className="mb-2 text-xs text-gray-500">No mobilisers yet. Add one below.</p>}
      <div className="space-y-2">
        {items.map((m) => <MobiliserRow key={`${m._id}:${m.updatedAt}`} m={m} locations={locations} showMoney={showMoney} onSave={save} />)}
      </div>
      <div className="mt-3 grid gap-2 rounded border border-gray-200 p-2 md:grid-cols-2">
        <input data-testid="mobiliser-new-name" className={inputCls} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} placeholder="Phone (optional)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <select data-testid="mobiliser-new-centres" multiple className={`${inputCls} h-20`} value={f.locations} onChange={(e) => setF({ ...f, locations: picked(e) })}>
          {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
        </select>
        {showMoney && <input className={inputCls} type="number" min={0} placeholder="Rate per candidate, ₹ (blank = placeholder)" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
        <div className="md:col-span-2"><Btn small feedback resetKey={JSON.stringify(f)} onClick={add} disabled={!f.name || f.locations.length === 0} testId="mobiliser-add">Add mobiliser</Btn></div>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Centres: hold Ctrl to pick more than one. A blank rate saves a placeholder, and the batch Costs tab will not suggest a cost from it until a real rate is saved here.
      </p>
    </div>
  );
}

function MobiliserRow({ m, locations, showMoney, onSave }: { m: any; locations: any[]; showMoney: boolean; onSave: (id: string, patch: any) => Promise<void> }) {
  const ids = (m.locations ?? []).map((l: any) => String(l?._id ?? l));
  const [f, setF] = useState<any>({ phone: m.phone ?? "", locations: ids, rate: m.rate_confirmed ? String(m.rate ?? "") : "", active: m.active !== false });
  const dirty = f.phone !== (m.phone ?? "") || f.active !== (m.active !== false) || [...f.locations].sort().join() !== [...ids].sort().join()
    || (showMoney && f.rate !== (m.rate_confirmed ? String(m.rate ?? "") : ""));
  const names = ids.map((id: string) => locations.find((l) => String(l._id) === id)?.name).filter(Boolean);
  const cell = "rounded border border-gray-200 px-2 py-1 text-sm";
  return (
    <div data-mobiliser-id={m._id} className={`rounded border p-2 ${m.active === false ? "border-gray-100 opacity-60" : "border-gray-200"}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{m.name}</span>
        {m.active === false && <span className="rounded bg-gray-100 px-1.5 text-xs text-gray-600">Inactive</span>}
        <span className="text-xs text-gray-500">{names.length ? names.join(", ") : "No centre"}</span>
        {showMoney && (m.rate_confirmed
          ? <span className="text-xs text-gray-700">₹{Number(m.rate ?? 0).toLocaleString("en-IN")} per candidate</span>
          : <span className="text-xs text-amber-700">₹{Number(m.rate ?? 0).toLocaleString("en-IN")} (placeholder, not confirmed)</span>)}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input className={`${cell} w-36`} placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <select multiple className={`${cell} h-16 w-48`} value={f.locations} onChange={(e) => setF({ ...f, locations: Array.from(e.target.selectedOptions).map((o) => o.value) })}>
          {locations.map((l) => <option key={l._id} value={l._id}>{l.name}</option>)}
        </select>
        {showMoney && <input data-testid="mobiliser-rate" className={`${cell} w-32`} type="number" min={0} placeholder="Rate ₹" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
        <Btn small feedback resetKey={JSON.stringify(f)} disabled={!dirty} testId="mobiliser-save"
          onClick={() => onSave(m._id, { phone: f.phone, locations: f.locations, active: f.active, ...(showMoney && f.rate !== "" ? { rate: f.rate } : {}) })}>Save</Btn>
      </div>
    </div>
  );
}

// QA-1828 (CEO, 2026-09-05): *"head ho, sub head ho, description ho… pre approve hai ki nahi hai wo
// daalein."* Two levels, rendered as what they are — a head with its subheads under it — because a
// flat chip list is exactly what could not express this and is what the CEO was looking at.
//
// The MONEY columns render only for someone holding `finance.view`. That is not cosmetic and it is
// not the control either: the API strips those fields for everyone else (`maskCostCategoryMoney`),
// so a reader without the grant receives no budget to render. Hiding the column as well means they
// are not shown an empty box that looks like a budget of nothing — the same reason a masked field is
// omitted rather than zeroed.
function CostHeads({ items, reload, setError }: { items: any[]; reload: () => void; setError: (s: string) => void }) {
  const { can, loaded } = usePerms();
  const showMoney = loaded && can("finance.view");
  const canSetPreapproval = loaded && can("finance.approve");
  const heads = items.filter((i) => !i.parent);
  const subs = (headId: string) => items.filter((i) => String(i.parent?._id ?? i.parent) === String(headId));
  const orphans = items.filter((i) => i.parent && !heads.some((h) => String(h._id) === String(i.parent?._id ?? i.parent)));
  const [f, setF] = useState<any>({ name: "", code: "", parent: "", description: "", head_type: "" });

  async function add() {
    try {
      await api("/api/master-lists/cost-categories", { method: "POST", json: { ...f, parent: f.parent || undefined } });
      setF({ name: "", code: "", parent: "", description: "", head_type: "" });
      reload();
    } catch (e: any) { setError(e.message); throw e; }
  }
  async function save(id: string, patch: any) {
    try { await api(`/api/master-lists/cost-categories/${id}`, { method: "PATCH", json: patch }); reload(); }
    catch (e: any) { setError(e.message); }
  }

  return (
    <div className="mb-3">
      {heads.length === 0 && <p className="mb-2 text-xs text-gray-500">No cost heads yet. Add one below — leave “Under head” blank to create a head.</p>}
      <div className="space-y-3">
        {heads.map((h) => (
          <div key={h._id} className="rounded border border-gray-200 p-2">
            <CostHeadRow key={`${h._id}:${h.updatedAt}`} c={h} showMoney={showMoney} canSetPreapproval={canSetPreapproval} onSave={save} isHead />
            <div className="mt-1 space-y-1 border-l-2 border-gray-100 pl-3">
              {subs(h._id).map((s) => <CostHeadRow key={`${s._id}:${s.updatedAt}`} c={s} showMoney={showMoney} canSetPreapproval={canSetPreapproval} onSave={save} />)}
              {subs(h._id).length === 0 && <p className="py-1 text-xs text-gray-400">No subheads.</p>}
            </div>
          </div>
        ))}
        {/* A subhead whose head was never loaded would otherwise vanish from this screen entirely
            and look deleted. It is shown rather than hidden. */}
        {orphans.length > 0 && (
          <div className="rounded border border-amber-200 bg-amber-50 p-2">
            <p className="mb-1 text-xs font-medium text-amber-800">Subheads whose head is missing</p>
            {orphans.map((o) => <CostHeadRow key={`${o._id}:${o.updatedAt}`} c={o} showMoney={showMoney} canSetPreapproval={canSetPreapproval} onSave={save} />)}
          </div>
        )}
      </div>

      <div className="mt-3 grid gap-2 rounded border border-gray-200 p-2 md:grid-cols-2">
        <input className={inputCls} placeholder="Name (e.g. Trainer fee)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inputCls} placeholder="Code (optional)" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
        <select className={inputCls} value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })}>
          <option value="">— New head (top level) —</option>
          {heads.map((h) => <option key={h._id} value={h._id}>Under: {h.name}</option>)}
        </select>
        <select className={inputCls} value={f.head_type} onChange={(e) => setF({ ...f, head_type: e.target.value })}>
          <option value="">Head type…</option>
          <option value="Direct">Direct</option>
          <option value="Indirect">Indirect</option>
        </select>
        <input className={`${inputCls} md:col-span-2`} placeholder="Description — what belongs under this head" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <div className="md:col-span-2"><Btn small feedback resetKey={JSON.stringify(f)} onClick={add} disabled={!f.name}>Add cost head</Btn></div>
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Two levels only: a head, and subheads under it. Entries are deactivated, never deleted — a head something was once filed against is history.
      </p>
    </div>
  );
}

function CostHeadRow({ c, showMoney, canSetPreapproval, onSave, isHead }: { c: any; showMoney: boolean; canSetPreapproval: boolean; onSave: (id: string, patch: any) => void; isHead?: boolean }) {
  const [f, setF] = useState<any>({
    description: c.description ?? "", head_type: c.head_type ?? "",
    budget: c.budget ?? "", pre_approved: !!c.pre_approved,
    pre_approved_amount: c.pre_approved_amount ?? "", pre_approved_basis: c.pre_approved_basis ?? "",
    pre_approved_unit: c.pre_approved_unit ?? "Fixed amount",
    pre_approved_min_billable: c.pre_approved_min_billable ?? "",
  });
  const same = (k: string, orig: any) => String(f[k] ?? "") === String(orig ?? "");
  const dirty = !same("description", c.description) || !same("head_type", c.head_type)
    || (canSetPreapproval && f.pre_approved !== !!c.pre_approved)
    || (showMoney && !same("budget", c.budget))
    || (canSetPreapproval && (!same("pre_approved_amount", c.pre_approved_amount)
      || !same("pre_approved_basis", c.pre_approved_basis) || !same("pre_approved_unit", c.pre_approved_unit ?? "Fixed amount")
      || !same("pre_approved_min_billable", c.pre_approved_min_billable)));
  const cell = "rounded border border-gray-200 px-2 py-1 text-sm";
  // Only the fields this reader can actually see are sent. A PATCH built from a form that never
  // received `budget` would otherwise post an empty string and CLEAR a budget the sender was not
  // allowed to know existed — masking a field on read while letting a blind write erase it is worse
  // than not masking it at all.
  const patch = () => ({
    description: f.description,
    head_type: f.head_type,
    ...(showMoney ? { budget: f.budget } : {}),
    ...(canSetPreapproval ? {
      pre_approved: f.pre_approved,
      pre_approved_amount: f.pre_approved_amount,
      pre_approved_basis: f.pre_approved_basis,
      pre_approved_unit: f.pre_approved_unit,
      pre_approved_min_billable: f.pre_approved_min_billable,
    } : {}),
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5 py-1" data-cost-head-id={String(c._id)}>
      <span className={`${isHead ? "font-medium" : ""} min-w-[9rem] text-sm`}>{c.name}{c.code ? <span className="ml-1 text-xs text-gray-400">{c.code}</span> : null}</span>
      {!c.active && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">inactive</span>}
      {/* QA-1977: a head named while entering a cost is in use before anyone has approved it. No flag = approved. */}
      {c.approval_status === "Pending" && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800" title="Added while entering a cost. Approve or reject it under Approvals.">Not approved</span>}
      {c.approval_status === "Rejected" && <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] text-red-700" title="Rejected under Approvals. Costs already filed under it are kept.">Rejected</span>}
      {c.pre_approval_proposal && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">Policy approval pending — fields show the effective cap</span>}
      <input className={`${cell} min-w-[12rem] flex-1`} placeholder="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      {isHead && (
        <select className={cell} value={f.head_type} onChange={(e) => setF({ ...f, head_type: e.target.value })}>
          <option value="">type…</option><option value="Direct">Direct</option><option value="Indirect">Indirect</option>
        </select>
      )}
      <label className="flex items-center gap-1 text-xs text-gray-600">
        <input type="checkbox" checked={f.pre_approved} disabled={!canSetPreapproval} title={canSetPreapproval ? undefined : "finance.approve is required to change this policy"} onChange={(e) => setF({ ...f, pre_approved: e.target.checked })} />
        pre-approved
      </label>
      {showMoney && <input type="number" className={`${cell} w-24`} placeholder="budget" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} />}
      {showMoney && f.pre_approved && (
        <select className={cell} value={f.pre_approved_unit} disabled={!canSetPreapproval} onChange={(e) => setF({ ...f, pre_approved_unit: e.target.value })}>
          <option value="Fixed amount">Fixed amount</option>
          <option value="Per billable passed">Per billable passed</option>
        </select>
      )}
      {showMoney && f.pre_approved && <input type="number" className={`${cell} w-28`} disabled={!canSetPreapproval} placeholder={f.pre_approved_unit === "Per billable passed" ? "₹ per pass" : "₹ limit"} value={f.pre_approved_amount} onChange={(e) => setF({ ...f, pre_approved_amount: e.target.value })} />}
      {showMoney && f.pre_approved && f.pre_approved_unit === "Per billable passed" && (
        <input type="number" className={`${cell} w-28`} disabled={!canSetPreapproval} placeholder="min pass-outs" value={f.pre_approved_min_billable} onChange={(e) => setF({ ...f, pre_approved_min_billable: e.target.value })} />
      )}
      {showMoney && f.pre_approved && <input className={`${cell} w-40`} disabled={!canSetPreapproval} placeholder="basis, e.g. ₹50 per child" value={f.pre_approved_basis} onChange={(e) => setF({ ...f, pre_approved_basis: e.target.value })} />}
      <Btn small onClick={() => onSave(c._id, { active: !c.active })}>{c.active ? "Deactivate" : "Reactivate"}</Btn>
      {dirty && <Btn small onClick={() => onSave(c._id, patch())}>Save</Btn>}
    </div>
  );
}

function SchemeRow({ s, onSave }: { s: any; onSave: (id: string, patch: any) => void }) {
  const [f, setF] = useState<any>({ total_hours: s.total_hours ?? "", min_required_hours: s.min_required_hours ?? "", amount_received: s.amount_received ?? "" });
  const dirty = String(f.total_hours) !== String(s.total_hours ?? "") || String(f.min_required_hours) !== String(s.min_required_hours ?? "") || String(f.amount_received) !== String(s.amount_received ?? "");
  const cell = "w-20 rounded border border-gray-200 px-2 py-1 text-sm";
  return (
    <tr className="border-t border-gray-100">
      <td className="py-1.5 pr-2 font-medium">{s.name}</td>
      <td className="py-1.5 pr-2"><input type="number" className={cell} value={f.total_hours} onChange={(e) => setF({ ...f, total_hours: e.target.value })} /></td>
      <td className="py-1.5 pr-2"><input type="number" className={cell} value={f.min_required_hours} onChange={(e) => setF({ ...f, min_required_hours: e.target.value })} /></td>
      <td className="py-1.5 pr-2"><input type="number" className={cell} value={f.amount_received} onChange={(e) => setF({ ...f, amount_received: e.target.value })} /></td>
      <td className="py-1.5">{dirty && <Btn small onClick={() => onSave(s._id, f)}>Save</Btn>}</td>
    </tr>
  );
}

function DefaultsTab({ error, setError }: any) {
  const [form, setForm] = useState<any>(null);
  const [savedKey, setSavedKey] = useState("0");   // bumped after a save so the digest control re-reads who can receive it
  // -358: the digest on/off switch saves on its own click (only that one field), so it needs its own busy/result state,
  // the last "Digest only" value the server holds (an unsaved change to it locks the switch), and the section-save flag
  const [digestBusy, setDigestBusy] = useState(false);
  const [typingBusy, setTypingBusy] = useState(false);
  const [typingMsg, setTypingMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // trainer-pay #6: the three trainer cost-type names save from their own button (a half-typed list must not fail
  // an unrelated section Save with its 400, same reasoning as the report checkpoints).
  const [payTypesBusy, setPayTypesBusy] = useState(false);
  const [payTypesMsg, setPayTypesMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [digestMsg, setDigestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fortnightBusy, setFortnightBusy] = useState(false);
  const [fortnightMsg, setFortnightMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedDigestOnly, setSavedDigestOnly] = useState(false);
  const [sectionSaving, setSectionSaving] = useState(false);
  const { data: _sess } = useSession();            // QA-2923: only an Admin may type an outside digest address
  useEffect(() => { api("/api/defaults").then((d) => { setForm(d.item); setSavedDigestOnly(d.item?.digest_only_approval_mails === true); }).catch((e: any) => setError(e.message)); }, []);
  // QA-2761 / QA-2763 (5): Umesh's exact complaint. Six Save buttons, and this handler gave no busy
  // state, no reload and no message - a Save that worked and a Save that did nothing looked the same.
  // It clears the old banner, re-reads what the server now serves (GET, not the PUT body: the PUT
  // answers with the raw document, the GET with the merged defaults this form was loaded from), and
  // rethrows, so each Save button can show pending, a check mark, or red. A change to any field puts
  // the buttons back to active (resetKey).
  // -358: the section Saves never send digest_enabled - the switch saves itself, so the form's copy can only be stale
  // and would silently undo another admin's change.
  // erp06-nits: the report checkpoints travel ONLY from their own section's Save. Every other Save leaves them out
  // (so a half-typed date there cannot fail an unrelated save with its 400) and keeps the unsaved text in the box.
  async function save(own?: unknown) {
    const withCheckpoints = own === true; // `onClick={save}` passes the click event - only the explicit `true` counts
    // alerts: the follow-up recipient list travels only from its own section's Save, for the same reason
    const withFollowup = own === "followup";
    setError(""); setDigestMsg(null); setSectionSaving(true);
    try {
      // fixed-heads: cost_head_typing saves itself too (reviewer: a stale copy here re-opened the switch silently)
      const { digest_enabled: _switchSavesItself, fortnight_digest_enabled: _fortnightSavesItself, cost_head_typing: _typingSavesItself, trainer_pay_types: _payTypesSaveThemselves, report_checkpoints: typedCheckpoints, followup_alert_emails: typedFollowup, ...rest } = form;
      const body = { ...rest, ...(withCheckpoints ? { report_checkpoints: typedCheckpoints } : {}), ...(withFollowup ? { followup_alert_emails: typedFollowup } : {}) };
      await api("/api/defaults", { method: "PUT", json: body });
      const d = await api("/api/defaults");
      if (d?.item) {
        // the box's CURRENT text, not the click-time copy - typing during the round trip is kept too
        setForm((f: any) => ({
          ...d.item,
          ...(withCheckpoints ? {} : { report_checkpoints: f?.report_checkpoints ?? typedCheckpoints }),
          ...(withFollowup ? {} : { followup_alert_emails: f?.followup_alert_emails ?? typedFollowup }),
        }));
        setSavedDigestOnly(d.item.digest_only_approval_mails === true);
      }
      setSavedKey(String(Date.now()));
    } catch (e: any) { setError(e.message); throw e; }
    finally { setSectionSaving(false); }
  }
  // -358 (Umesh 3 Dec): a switch, not a checkbox, and it takes effect on the click. It sends ONLY digest_enabled, so
  // unsaved edits elsewhere in the form are neither saved nor lost; a refusal (e.g. while "Digest only" is on)
  // leaves the switch where it was and says why next to it.
  async function saveDigestEnabled(next: boolean) {
    if (digestLocked) return;
    setError(""); setDigestMsg(null); setDigestBusy(true);
    try {
      await api("/api/defaults", { method: "PUT", json: { digest_enabled: next } });
      setForm((f: any) => ({ ...f, digest_enabled: next }));
      setDigestMsg({ ok: true, text: next ? "Saved: the 22:00 digest is ON." : "Saved: the 22:00 digest is OFF." });
    } catch (e: any) { setDigestMsg({ ok: false, text: e.message }); }
    finally { setDigestBusy(false); }
  }
  // Fortnight digest (Umesh 2026-12-09): the same kind of switch, saved on the click, sending ONLY its own field.
  async function saveFortnightEnabled(next: boolean) {
    if (fortnightBusy || sectionSaving) return;
    setError(""); setFortnightMsg(null); setFortnightBusy(true);
    try {
      await api("/api/defaults", { method: "PUT", json: { fortnight_digest_enabled: next } });
      setForm((f: any) => ({ ...f, fortnight_digest_enabled: next }));
      setFortnightMsg({ ok: true, text: next ? "Saved: the fortnight digest is ON." : "Saved: the fortnight digest is OFF." });
    } catch (e: any) { setFortnightMsg({ ok: false, text: e.message }); }
    finally { setFortnightBusy(false); }
  }
  if (!form) return null;
  const formKey = JSON.stringify(form);
  const digestOn = form.digest_enabled !== false;
  const digestOnlyUnsaved = (form.digest_only_approval_mails === true) !== savedDigestOnly;
  const digestLocked = digestBusy || sectionSaving || digestOnlyUnsaved;
  const fortnightOn = form.fortnight_digest_enabled === true;
  const fortnightLocked = fortnightBusy || sectionSaving;
  const FIELDS: [string, string][] = [
    ["batch_size", "Default batch size"], ["duration_days", "Duration days"], ["buffer_days", "Buffer days"],
    ["completion_deadline_days", "Completion deadline days"], ["mobilisation_lead_days", "Mobilisation lead days"],
    ["attendance_gap_amber", "Attendance gap amber (pts)"], ["attendance_gap_red", "Attendance gap red (pts)"],
    ["daily_log_edit_window_hours", "Daily log edit window (hrs)"], ["max_concurrent_batches", "Max concurrent batches"],
    ["enrollment_threshold_pct", "Enrollment threshold for start (%)"],
  ];
  // 2026-08-11 meeting tunables
  const ELIGIBILITY: [string, string][] = [
    ["min_age", "Minimum age"], ["max_age", "Maximum age"], ["training_cooldown_months", "Training cooldown (months)"],
  ];
  const LEADS: [string, string][] = [
    ["lead_trainer_found_days", "Trainer identified (days before start)"],
    // 2026-08-13 parity: two of the seven planner milestones had no knob here — the API
    // accepted them, so only script users could tune them.
    ["lead_trainer_ready_for_tot_days", "Trainer ready for TOT (days before start)"],
    ["lead_tot_start_days", "TOT begins (days before start)"],
    ["lead_tot_done_days", "TOT done (days before start)"],
    // -164, Karunn sir col 14. Added here in the same change as the schema and the API
    // allowlist: this list has already drifted once (see the 2026-08-13 note above).
    ["lead_trainer_mapped_sidh_days", "Trainer mapped on SIDH portal (days before start)"],
    ["lead_mobilization_days", "Mobilization done (days before start)"],
    ["lead_trainer_ready_days", "Trainer ready (days before start)"],
    ["lead_enrollment_days", "Registration & enrollment done (days before start)"],
  ];
  return (
    <div className="space-y-4">
      <Section title="Planning defaults (§8)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <div className="grid gap-3 md:grid-cols-3">
          {FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" className={inputCls} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: +e.target.value })} />
            </Field>
          ))}
        </div>
      </Section>
      <Section title="Candidate eligibility (2026-08-11)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <div className="grid gap-3 md:grid-cols-3">
          {ELIGIBILITY.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" className={inputCls} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: +e.target.value })} />
            </Field>
          ))}
          <Field label="Min daily photo/video uploads">
            <input type="number" className={inputCls} value={form.min_daily_evidence ?? ""} onChange={(e) => setForm({ ...form, min_daily_evidence: +e.target.value })} />
          </Field>
          <Field label="SIDH portal URL">
            <input className={inputCls} value={form.sidh_url ?? ""} onChange={(e) => setForm({ ...form, sidh_url: e.target.value })} />
          </Field>
          {/* Manish's evidence backup: RPL project → All Locations → District. The batch screen
              links here so the parallel Drive copy is one click from where evidence is entered. */}
          <Field label="Project Drive folder (evidence backup root)">
            <input className={inputCls} value={form.drive_root_url ?? ""} onChange={(e) => setForm({ ...form, drive_root_url: e.target.value })} placeholder="https://drive.google.com/drive/folders/…" />
          </Field>
        </div>
      </Section>
      <Section title="Backward batch plan — lead times (2026-08-11)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <div className="grid gap-3 md:grid-cols-3">
          {LEADS.map(([k, label]) => (
            <Field key={k} label={label}>
              <input type="number" className={inputCls} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: +e.target.value })} />
            </Field>
          ))}
        </div>
      </Section>

      {/* erp06 (goal-00, 2026-12-08): the dates the Target vs actual certified report reads - Manish's fortnightly
          line. Typed by an Admin; the server refuses anything that is not a real date and stores them sorted. */}
      <Section title="Report checkpoints (Target vs actual certified)" actions={<Btn small feedback resetKey={formKey} onClick={() => save(true)}>Save</Btn>}>
        <Field label="Checkpoint dates (YYYY-MM-DD, separated by commas)">
          <textarea className={inputCls} rows={2} value={form.report_checkpoints ?? ""} placeholder="2026-12-15, 2026-12-30, 2027-01-14"
            onChange={(e) => setForm({ ...form, report_checkpoints: e.target.value })} data-report-checkpoints />
        </Field>
        <Field label="Days from batch end to assessment">
          <input type="number" min={0} max={60} className={inputCls} value={form.cert_track_assessment_days ?? ""}
            onChange={(e) => setForm({ ...form, cert_track_assessment_days: e.target.value === "" ? undefined : +e.target.value })} data-cert-track-days />
        </Field>
        <p className="mt-1 text-xs text-gray-500">
          Reports, Target vs actual certified shows, for each centre and each date here, the certified target of batches
          assessed by that date (planned end plus the days above; Manish&apos;s plan uses 6) against the Pass results on those
          batches assessed by it. Only centres with at least one batch target are shown. Leave the dates empty to hide the table.
        </p>
      </Section>

      {/* alerts (goal-00 9 Dec; Umesh "Ship OFF, fill later"): two follow-up alerts behind one switch, OFF by default.
          The day thresholds are placeholders until Umesh names the real ones. */}
      <Section title="Follow-up alerts (certificate pending, invoice unpaid)" actions={<Btn small feedback resetKey={formKey} onClick={() => save("followup")}>Save</Btn>}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.followup_alerts_enabled === true}
            onChange={(e) => setForm({ ...form, followup_alerts_enabled: e.target.checked })} data-followup-enabled />
          Raise these alerts (and mail the people below)
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Certificate still pending after (days from the Pass)">
            <input type="number" min={1} max={365} className={inputCls} value={form.cert_pending_alert_days ?? ""}
              onChange={(e) => setForm({ ...form, cert_pending_alert_days: e.target.value === "" ? undefined : +e.target.value })} data-cert-pending-days />
          </Field>
          <Field label="Invoice raised and not paid after (days)">
            <input type="number" min={1} max={365} className={inputCls} value={form.invoice_unpaid_alert_days ?? ""}
              onChange={(e) => setForm({ ...form, invoice_unpaid_alert_days: e.target.value === "" ? undefined : +e.target.value })} data-invoice-unpaid-days />
          </Field>
        </div>
        <Field label="Mail these addresses when a new follow-up alert is raised (separated by commas)">
          <textarea className={inputCls} rows={2} value={form.followup_alert_emails ?? ""} placeholder="name@vidysea.com, other@vidysea.com"
            onChange={(e) => setForm({ ...form, followup_alert_emails: e.target.value })} data-followup-emails />
        </Field>
        <p className="mt-1 text-xs text-gray-500">
          Off by default. While off, neither alert is raised and nobody is mailed. When on, the alerts appear in Notifications
          for Admin and Operations (and the centre&apos;s Center Managers), and each address above gets one mail when new
          follow-up alerts are raised. The 30 and 45 days are placeholders until the real numbers are confirmed.
        </p>
      </Section>

      {/* -87 (QA-157, Umesh 15/08): every stored file passes one compression door; these are its
          numbers. Turn them after looking at ONE sample — faces and text must stay readable. */}
      <Section title="Media compression (-87)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <p className="mb-3 text-xs text-gray-500">
          Applied on the server to every upload (photos, scans, certificates) — no screen can bypass it. Faces and text must stay
          readable for the NSDC audit: change a value, upload one sample, look at it. Video is compressed on the device before upload (coming next).
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Image longest edge (px)"><input type="number" min={800} max={4000} className={inputCls} value={form.image_max_px ?? ""} onChange={(e) => setForm({ ...form, image_max_px: +e.target.value })} /></Field>
          <Field label="Image quality (30–95)"><input type="number" min={30} max={95} className={inputCls} value={form.image_quality ?? ""} onChange={(e) => setForm({ ...form, image_quality: +e.target.value })} /></Field>
          <Field label="Compress PDFs (Ghostscript /ebook)">
            <select className={inputCls} value={form.pdf_compress === false ? "off" : "on"} onChange={(e) => setForm({ ...form, pdf_compress: e.target.value === "on" })}>
              <option value="on">On</option><option value="off">Off</option>
            </select>
          </Field>
          {/* -91: video is compressed ON THE DEVICE before upload (record in-app at these settings,
              or re-encode a gallery clip in the browser). ~11–12 MB per minute at 720p/1500 kbps. */}
          <Field label="Compress video on the device before upload">
            <select className={inputCls} value={form.video_compress === false ? "off" : "on"} onChange={(e) => setForm({ ...form, video_compress: e.target.value === "on" })}>
              <option value="on">On</option><option value="off">Off (upload as recorded)</option>
            </select>
          </Field>
          <Field label="Video max height (px)"><input type="number" min={360} max={1080} step={120} className={inputCls} value={form.video_max_height ?? ""} onChange={(e) => setForm({ ...form, video_max_height: +e.target.value })} /></Field>
          <Field label="Video bitrate (kbps)"><input type="number" min={400} max={8000} step={100} className={inputCls} value={form.video_bitrate_kbps ?? ""} onChange={(e) => setForm({ ...form, video_bitrate_kbps: +e.target.value })} /></Field>
          <Field label="Audio bitrate (kbps)"><input type="number" min={32} max={192} step={16} className={inputCls} value={form.video_audio_kbps ?? ""} onChange={(e) => setForm({ ...form, video_audio_kbps: +e.target.value })} /></Field>
        </div>
        <p className="mt-2 text-[11px] text-gray-500">Rule of thumb: 720p @ 1500 kbps ≈ 11–12 MB per minute and faces stay recognisable; 480p @ 800 kbps ≈ 6 MB per minute (max compression). Record ONE sample after changing and look at it.</p>
      </Section>

      {/* 2026-08-12 — Manish confirmed these against the scheme guidelines. They are settings
          rather than constants because a circular can move them without a deploy. */}
      <Section title="Scheme timing guidelines (Manish, 2026-08-12)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <p className="mb-3 text-xs text-gray-500">
          Batch time slots are validated against these. Confirmed: the day runs 9 to 6, a session may be up to
          4 hours, and two 4-hour batches a day is the sanctioned pattern (three 3-hour batches was refused).
          No minimum break between sessions is prescribed.
        </p>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Day starts"><input type="time" className={inputCls} value={form.day_start_time ?? "09:00"} onChange={(e) => setForm({ ...form, day_start_time: e.target.value })} /></Field>
          <Field label="Day ends"><input type="time" className={inputCls} value={form.day_end_time ?? "18:00"} onChange={(e) => setForm({ ...form, day_end_time: e.target.value })} /></Field>
          <Field label="Max hours per session">
            <input type="number" className={inputCls} value={form.max_session_hours ?? ""} onChange={(e) => setForm({ ...form, max_session_hours: +e.target.value })} />
            {/* 2026-08-13 (Manish): slots are exactly 4 or 8 hours — that pair is enforced in code;
                this knob no longer drives slot validation and stays only for older documents. */}
            <span className="mt-0.5 block text-[11px] text-gray-400">Superseded: slots are validated as exactly 4 or 8 hours.</span>
          </Field>
          <Field label="Max sessions per day"><input type="number" className={inputCls} value={form.max_batches_per_day ?? ""} onChange={(e) => setForm({ ...form, max_batches_per_day: +e.target.value })} /></Field>
          <Field label="Max teaching hours per trainer per day"><input type="number" className={inputCls} value={form.max_daily_hours ?? ""} onChange={(e) => setForm({ ...form, max_daily_hours: +e.target.value })} /></Field>
          <Field label="Min attendance % for exam">
            <input type="number" className={inputCls} value={form.min_attendance_pct ?? 50} onChange={(e) => setForm({ ...form, min_attendance_pct: +e.target.value })} />
            <span className="mt-0.5 block text-[11px] text-gray-400">Of programme hours — e.g. 60 of 120 hrs at 50%. Drives the student attendance link.</span>
          </Field>
        </div>
      </Section>

      <Section title="Client contract & uploads (Manish, 2026-08-12)" actions={<Btn small feedback resetKey={formKey} onClick={save}>Save</Btn>}>
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={form.absent_counts_as_appeared !== false}
              onChange={(e) => setForm({ ...form, absent_counts_as_appeared: e.target.checked })} />
            <span>
              <span className="font-medium">Absentees count towards “appeared”</span>
              <span className="block text-xs text-gray-500">Confirmed for the current client: an absentee is not deducted from the appeared figure. Untick only if a contract counts the other way.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={form.dropped_pass_is_billable === true}
              onChange={(e) => setForm({ ...form, dropped_pass_is_billable: e.target.checked })} />
            <span>
              <span className="font-medium">A candidate who dropped out but passed is billable</span>
              <span className="block text-xs text-gray-500">Confirmed off: their result is still kept, but it is excluded from the billable count.</span>
            </span>
          </label>
          {/* R-J (QA-049): the CEO's "enrolled = fees paid", as a switch — OFF for
              government-funded schemes where the candidate pays nothing. */}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={form.fee_required_for_enrollment === true}
              onChange={(e) => setForm({ ...form, fee_required_for_enrollment: e.target.checked })} />
            <span>
              <span className="font-medium">Enrollment requires the fee to be paid</span>
              <span className="block text-xs text-gray-500">On: enrollment cannot complete until a fee payment is recorded on the candidate. Off (default): the fee fields are informational.</span>
            </span>
          </label>
          {/* 15/08 (Umesh): app-side upload cap REMOVED entirely ("koi bhi cap nahi") — the
              knob is gone so nobody thinks the app is the limiter. The only limit left is the
              reverse proxy's body cap (infra, with devops to raise). */}
          <p className="text-xs text-gray-500">
            Upload size is not limited by the app. Very large files can still be refused by the web server in front of
            the app (its body-size cap is being raised by devops).
          </p>
          {/* QA-115: outbound email kill-switch. The transport itself is configured on the
              server (env) — this only mutes/unmutes sending without a redeploy. */}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={form.email_enabled ?? true}
              onChange={(e) => setForm({ ...form, email_enabled: e.target.checked })} />
            <span>
              <span className="font-medium">Send emails (approvals, confirmations, team alerts)</span>
              <span className="block text-xs text-gray-500">Off: every send is skipped and recorded as skipped. Sending also stays off until the mail credentials are configured on the server.</span>
            </span>
          </label>
          {/* fixed-heads (goal-00, 2026-12-09): ON (default) is today's behaviour. Saves on the click and sends ONLY this
              field, so a section Save can never carry a stale copy of it (same reason as the digest switch, -358). */}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" data-testid="cost-head-typing" checked={form.cost_head_typing !== false} disabled={typingBusy}
              onChange={async (e) => {
                const next = e.target.checked; setTypingBusy(true); setTypingMsg(null);
                try {
                  await api("/api/defaults", { method: "PUT", json: { cost_head_typing: next } });
                  setForm((f: any) => ({ ...f, cost_head_typing: next }));
                  setTypingMsg({ ok: true, text: next ? "Saved: cost forms can add a new head." : "Saved: cost forms offer listed heads only." });
                } catch (err: any) { setTypingMsg({ ok: false, text: err.message }); }
                finally { setTypingBusy(false); }
              }} />
            <span>
              <span className="font-medium">Let people add a new cost head from a cost form</span>
              <span className="block text-xs text-gray-500">On (default): a cost form offers &quot;Others (add a new head)&quot;; the new head waits for a second approver. Off: a cost can only be filed under a head already in Master Lists &gt; Cost Categories, and only an Admin adds heads there. Saves as soon as you click it.</span>
              {typingMsg && <span data-testid="cost-head-typing-msg" className={"block text-xs " + (typingMsg.ok ? "text-green-700" : "text-red-700")}>{typingMsg.text}</span>}
            </span>
          </label>
          {/* trainer-pay #6 (goal-00, 2026-12-09): the names of the three trainer cost types, comma-separated. The
              defaults are placeholders until Shubhi confirms the real names. Exactly three, all different. */}
          <div className="space-y-1 text-sm">
            <span className="font-medium">Trainer cost types (exactly three, separated by commas)</span>
            <div className="flex flex-wrap gap-2">
              <input data-testid="trainer-pay-types" className={inputCls + " min-w-[20rem] flex-1"} value={form.trainer_pay_types ?? ""}
                onChange={(e) => { setPayTypesMsg(null); setForm({ ...form, trainer_pay_types: e.target.value }); }} />
              <Btn small kind="ghost" disabled={payTypesBusy} onClick={async () => {
                setPayTypesBusy(true); setPayTypesMsg(null);
                try {
                  await api("/api/defaults", { method: "PUT", json: { trainer_pay_types: form.trainer_pay_types ?? "" } });
                  const d = await api("/api/defaults");
                  setForm((f: any) => ({ ...f, trainer_pay_types: d?.item?.trainer_pay_types ?? f.trainer_pay_types }));
                  setPayTypesMsg({ ok: true, text: "Saved." });
                } catch (err: any) { setPayTypesMsg({ ok: false, text: err.message }); }
                finally { setPayTypesBusy(false); }
              }}>Save cost types</Btn>
            </div>
            <span className="block text-xs text-gray-500">Used on each trainer&apos;s Payments section and in the past-payments import. Renaming a type does not change payments already recorded under the old name.</span>
            {payTypesMsg && <span data-testid="trainer-pay-types-msg" className={"block text-xs " + (payTypesMsg.ok ? "text-green-700" : "text-red-700")}>{payTypesMsg.text}</span>}
          </div>
          {/* -357 (Manish 2026-12-03): on/off for the 22:00 digest. Off stops only the scheduled mail. */}
          <div className="flex items-start gap-3 text-sm">
            <button type="button" role="switch" aria-checked={digestOn} aria-label="Send the daily digest at 22:00 IST" data-testid="digest-enabled-toggle"
              aria-disabled={digestLocked} aria-describedby="digest-enabled-help digest-enabled-msg" onClick={() => saveDigestEnabled(!digestOn)}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded text-xs font-semibold aria-disabled:cursor-not-allowed aria-disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              <span className={digestOn ? "text-gray-400" : "text-gray-900"}>Off</span>
              <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${digestOn ? "bg-emerald-600" : "bg-gray-300"}`}>
                <span className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${digestOn ? "translate-x-[18px]" : "translate-x-0.5"}`} />
              </span>
              <span className={digestOn ? "text-emerald-700" : "text-gray-400"}>On</span>
            </button>
            <span>
              <span className="font-medium">Send the daily digest at 22:00 IST (Monday to Saturday)</span>
              <span id="digest-enabled-help" className="block text-xs text-gray-500">On (default): the digest goes to everyone listed below. Off: the 22:00 mail stops; the list below and Publish now stay as they are. The switch is saved as soon as you click it; no Save needed. It cannot be switched off while &quot;Digest only&quot; is on.</span>
              {digestOnlyUnsaved && <span className="block text-xs text-amber-700">&quot;Digest only&quot; has an unsaved change below: save &quot;Digest only&quot; first (the Save of this section), then use this switch.</span>}
              {digestMsg && <span id="digest-enabled-msg" data-testid="digest-enabled-msg" role={digestMsg.ok ? "status" : "alert"} className={`block text-xs ${digestMsg.ok ? "text-emerald-700" : "text-red-700"}`}>{digestMsg.text}</span>}
            </span>
          </div>
          {/* Fortnight digest (Umesh 2026-12-09): the daily digest's mail with the fortnight as its range. Off by default. */}
          <div className="flex items-start gap-3 text-sm">
            <button type="button" role="switch" aria-checked={fortnightOn} aria-label="Send the fortnight digest" data-testid="fortnight-digest-toggle"
              aria-disabled={fortnightLocked} aria-describedby="fortnight-digest-help fortnight-digest-msg" onClick={() => saveFortnightEnabled(!fortnightOn)}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded text-xs font-semibold aria-disabled:cursor-not-allowed aria-disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              <span className={fortnightOn ? "text-gray-400" : "text-gray-900"}>Off</span>
              <span className={`relative inline-block h-5 w-9 rounded-full transition-colors ${fortnightOn ? "bg-emerald-600" : "bg-gray-300"}`}>
                <span className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${fortnightOn ? "translate-x-[18px]" : "translate-x-0.5"}`} />
              </span>
              <span className={fortnightOn ? "text-emerald-700" : "text-gray-400"}>On</span>
            </button>
            <span>
              <span className="font-medium">Send the fortnight digest at 22:00 IST (on the 15th and on the last day of the month)</span>
              <span id="fortnight-digest-help" className="block text-xs text-gray-500">The same mail as the daily digest, with the fortnight as its range: 1st to 15th, then 16th to the month&apos;s last day. It goes to everyone listed below, whether the daily digest is on or off. Off by default. The switch is saved as soon as you click it; no Save needed.</span>
              {fortnightMsg && <span id="fortnight-digest-msg" data-testid="fortnight-digest-msg" role={fortnightMsg.ok ? "status" : "alert"} className={`block text-xs ${fortnightMsg.ok ? "text-emerald-700" : "text-red-700"}`}>{fortnightMsg.text}</span>}
            </span>
          </div>
          {/* mtg-c1 (R4, Umesh 2026-10-06: "Screen + 1 mail"): the 22:00 IST daily digest. Recipients are ERP
              accounts; the finance section goes only to those who hold finance.view. */}
          <DigestRecipients value={form.digest_recipients ?? ""} onChange={(v) => setForm({ ...form, digest_recipients: v })} toggleOn={form.digest_only_approval_mails === true} reloadKey={savedKey} canType={(_sess?.user as any)?.role === "Admin"} />
          <label className="flex items-start gap-2 text-sm">
            <input data-testid="digest-only-toggle" type="checkbox" className="mt-0.5" checked={form.digest_only_approval_mails === true}
              onChange={(e) => { setDigestMsg(null); setForm({ ...form, digest_only_approval_mails: e.target.checked }); }} />
            <span>
              <span className="font-medium">Digest only: stop the separate mail for each approval</span>
              <span className="block text-xs text-gray-500">On: the mails for COST approvals (a cost waiting for approval, a new cost head, a corrected cost) are not sent one by one; each is recorded as skipped, with this reason, and the approver still sees the bell and the cost block of the digest. Other approvals keep their own mail. Needs at least one digest recipient. Off (default): every approval sends its own mail.</span>
            </span>
          </label>
          <MailPanel error={error} setError={setError} />
        </div>
      </Section>
    </div>
  );
}

// QA-132 (checker, 15/08): mail attempts were logged but invisible — even the Admin had to
// call the API by hand to answer "mail gayi ki nahi". This panel is that answer, and it is
// honest about what SES can and cannot promise: "sent" means SES ACCEPTED the message; the
// system never learns about a bounce (that needs SNS hooks — devops). Labels say so.
// -97: the "where did it go" table — Admin-only list from /api/files (names/paths, never bytes).
function FilesPanel({ mb }: { mb: (n: number) => string }) {
  const [open, setOpen] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [status, setStatus] = useState("");
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = async (pfx = prefix, st = status) => {
    setBusy(true);
    try { setData(await api(`/api/files?limit=100&prefix=${encodeURIComponent(pfx)}&status=${encodeURIComponent(st)}`)); }
    catch (e: any) { setData({ error: e.message }); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (open && !data) load(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mt-2 border-t border-current/20 pt-2 text-gray-800">
      <button type="button" className="text-left font-semibold underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)}>{open ? "▾" : "▸"} Files — where every upload lives</button>
      {open && (
        <div className="mt-1">
          <div className="text-[11px] text-gray-600">
            Objects are stored at <code>&lt;Centre&gt;/&lt;Batch&gt;/&lt;kind&gt;/&lt;file&gt;</code>{data?.bucket ? <> in bucket <b>{data.bucket}</b> (Vidysea's Google Cloud project) — <a className="text-blue-700 underline" href={data.console_url} target="_blank" rel="noreferrer">open the bucket in the Google Cloud console ↗</a></> : data?.backend ? <> on the <b>{data.backend}</b> backend</> : null}.
            The app serves them through <code>/api/files/&lt;name&gt;</code> (login + rights); nothing in the bucket is public.
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <input className="rounded border px-2 py-1" placeholder="folder prefix — e.g. AVP-GURU/AVP-GURU-RPLAVP-DST-02" value={prefix} onChange={(e) => setPrefix(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") load(); }} style={{ minWidth: 280 }} />
            <select className="rounded border px-2 py-1" value={status} onChange={(e) => { setStatus(e.target.value); load(prefix, e.target.value); }}>
              <option value="">all statuses</option><option value="ready">ready</option><option value="pending">pending</option><option value="failed">failed</option><option value="deleted">deleted</option>
            </select>
            <Btn small kind="ghost" disabled={busy} onClick={() => load()}>{busy ? "Loading…" : "Refresh"}</Btn>
            {data?.by_status && <span className="text-gray-500">{Object.entries(data.by_status).map(([k, v]: any) => `${k}: ${v.n} (${mb(v.bytes ?? 0)})`).join(" · ")}</span>}
          </div>
          {data?.error && <div className="mt-1 text-red-700">{data.error}</div>}
          {Array.isArray(data?.items) && (
            <div className="mt-1 max-h-72 overflow-auto rounded border bg-white">
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 bg-gray-50 text-left"><tr><th className="px-2 py-1">When</th><th className="px-2 py-1">Where</th><th className="px-2 py-1">File</th><th className="px-2 py-1">Size</th><th className="px-2 py-1">Compression</th><th className="px-2 py-1">By</th><th className="px-2 py-1">Status</th><th className="px-2 py-1"></th></tr></thead>
                <tbody>
                  {data.items.map((r: any) => (
                    <tr key={r.name} className={`border-t ${r.status === "deleted" ? "text-gray-400 line-through" : ""}`}>
                      <td className="whitespace-nowrap px-2 py-1">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="px-2 py-1 font-mono">{r.folder_path ?? "—"}</td>
                      <td className="px-2 py-1">{(r.original_name ?? r.name).slice(0, 40)}</td>
                      <td className="whitespace-nowrap px-2 py-1">{mb(r.size ?? 0)}{r.original_size && r.original_size > (r.size ?? 0) ? ` (was ${mb(r.original_size)})` : ""}</td>
                      <td className="px-2 py-1">{r.compression ?? "—"}</td>
                      <td className="px-2 py-1">{r.uploaded_by ?? "—"}</td>
                      <td className="px-2 py-1">{r.status}{r.status === "deleted" && r.deleted_by ? ` by ${r.deleted_by}` : ""}</td>
                      <td className="whitespace-nowrap px-2 py-1">
                        {r.status === "ready" && <a className="text-blue-700 underline" href={r.url} target="_blank" rel="noreferrer">open</a>}
                        {r.console_url && <> · <a className="text-blue-700 underline" href={r.console_url} target="_blank" rel="noreferrer" title={r.object_path ?? ""}>folder in console ↗</a></>}
                      </td>
                    </tr>
                  ))}
                  {data.items.length === 0 && <tr><td className="px-2 py-2 text-gray-500" colSpan={8}>No files match.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MailPanel({ error, setError }: any) {
  const [mail, setMail] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [storageCheck, setStorageCheck] = useState<any>(null);
  const [comp, setComp] = useState<any>(null); // -87: compression tools + totals + last 20
  const loadMail = () => api("/api/test-email").then(setMail).catch((e: any) => setError(e.message));
  useEffect(() => { loadMail(); api("/api/test-storage").then(setComp).catch(() => setComp(null)); }, []);
  const mb = (n: number) => n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(2)} GB` : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
  const STATUS: Record<string, { label: string; cls: string }> = {
    sent: { label: "accepted by SES — delivery not confirmed", cls: "text-green-700" },
    failed: { label: "failed", cls: "text-red-700" },
    skipped: { label: "skipped", cls: "text-gray-500" },
    // QA-132 (-72): once devops points the SES SNS topic at /api/public/ses-notifications,
    // these two arrive on their own and a typo'd address stops looking like a success.
    bounced: { label: "BOUNCED — never delivered", cls: "text-red-700 font-semibold" },
    complained: { label: "marked as spam by the recipient", cls: "text-red-700" },
  };
  return (
    <div className="rounded-lg border p-3">
      {/* QA-145: evidence storage — the loud, honest state. Red until Drive is connected,
          because until then every upload is lost on the next deploy. */}
      {mail?.storage && (
        <div className={`mb-3 rounded-lg border px-3 py-2 text-xs ${mail.storage.configured ? "border-green-200 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><b>Evidence storage:</b> {mail.storage.configured ? (mail.storage.backend === "gcs" ? "Google Cloud Storage connected" : "Google Drive connected") : "NOT CONNECTED"} — {mail.storage.reason}</span>
            {/* QA-145 rider: one click proves the Drive path end to end (write probe → read back). */}
            <Btn small kind="ghost" disabled={busy || !mail.storage.configured} onClick={async () => {
              setBusy(true); setStorageCheck(null);
              try { setStorageCheck(await api("/api/test-storage", { method: "POST", json: {} })); }
              catch (e: any) { setStorageCheck({ ok: false, note: e.message }); } finally { setBusy(false); }
            }}>{busy ? "Checking…" : "Run storage check"}</Btn>
          </div>
          {storageCheck && (
            <div className={`mt-1 ${storageCheck.ok ? "text-green-800" : "text-red-800"}`}>
              {storageCheck.ok ? "✓" : "✗"} {storageCheck.note}{storageCheck.folder_path ? ` — ${storageCheck.folder_path}/ (id ${storageCheck.drive_file_id}, ${storageCheck.ms} ms)` : ""}
              {storageCheck.fix && <div className="mt-0.5"><b>Fix:</b> {storageCheck.fix}</div>}
              {/* -95: the ladder — one rung per thing that can break, so red says WHAT broke. */}
              {Array.isArray(storageCheck.steps) && storageCheck.steps.length > 0 && (
                <ol className="mt-1 space-y-0.5 font-mono text-[11px]">
                  {storageCheck.steps.map((s: any) => (
                    <li key={s.step}>{s.ok ? "✓" : "✗"} {s.step} · {s.ms} ms{!s.ok && typeof s.detail === "string" ? ` — ${s.detail}` : ""}{s.step === "cors" && s.ok ? ` — ${s.detail?.state}` : ""}{s.step === "session-put" && s.ok ? ` — HTTP ${s.detail?.status}` : ""}</li>
                  ))}
                </ol>
              )}
            </div>
          )}
          {/* -95: the bucket's immutable facts (checker 16/08) — location · uniform access · public
              access prevention · CORS. Anything off the expected values is called out in red. */}
          {(storageCheck?.bucket ?? comp?.bucket) && (() => { const b = storageCheck?.bucket ?? comp?.bucket; return (
            <div className="mt-1 text-[11px]">
              <b>Bucket {b.name}:</b> location {b.location ?? "?"} {b.location && b.location.toUpperCase() === b.expected?.location ? "✓" : "✗"} · uniform access {b.ubla === true ? "✓ on" : "✗ off"} · public access prevention {b.pap ?? "?"} {(b.pap ?? "").toLowerCase() === "enforced" ? "✓" : "✗"} · CORS {b.cors_ok ? `✓ ${(b.cors_origins ?? []).join(", ")}` : "✗ not yet"} · checked {new Date(b.checked_at).toLocaleString()}
              {(b.warnings ?? []).length > 0 && <div className="mt-0.5 text-red-700">⚠ {b.warnings.join(" ")}</div>}
            </div>
          ); })()}
          {/* -89: what the container actually holds (names, never values) — the fact that ends the
              ".env me daal diya" guesswork; screenshot this for devops. */}
          {comp?.env && !mail.storage.configured && (
            <div className="mt-2 border-t border-current/20 pt-2">
              <div><b>Why:</b> {comp.env.hint}</div>
              {comp.env.wif && (
                <div className="mt-1 text-[11px]">
                  WIF identity file: {comp.env.wif.present ? `✓ ${comp.env.wif.source}${comp.env.wif.impersonating ? ` → ${comp.env.wif.impersonating}` : ""}` : "✗ not present"} ·
                  AWS: region {comp.env.aws?.region ?? "—"} · task credentials endpoint {comp.env.aws?.container_creds ? "✓ (ECS)" : "✗"} · env {comp.env.aws?.execution_env ?? "—"}
                  {comp.aws_identity && <> · this container's AWS identity: {comp.aws_identity.arn ? <code className="rounded bg-white/60 px-1">{comp.aws_identity.arn}</code> : <span className="text-red-700">unknown ({comp.aws_identity.error})</span>}</>}
                </div>
              )}
              <details className="mt-1"><summary className="cursor-pointer">what this container sees (names only)</summary>
                <ul className="mt-1 columns-2 text-[11px] font-mono">
                  {Object.entries(comp.env.env_seen ?? {}).map(([k, v]: any) => (
                    <li key={k}>{v.present ? (v.length ? "✓" : "∅") : "✗"} {k}{v.present ? ` (${v.length ? `${v.length} chars` : "EMPTY"})` : ""}</li>
                  ))}
                  {(comp.env.other_names ?? []).map((o: any) => <li key={o.name}>? {o.name} ({o.length} chars) — not a name the app reads</li>)}
                </ul>
                <div className="mt-1 text-[11px]">✓ present with a value · ∅ present but empty · ✗ not in this container. Values are never shown.</div>
              </details>
            </div>
          )}
          {/* -87 (QA-157): what the compression door has done — tools present, totals, last 20 files. */}
          {comp && (
            <div className="mt-2 border-t border-current/20 pt-2 text-gray-800">
              <div>
                <b>Compression:</b> images {comp.tools?.sharp ? "✓ sharp" : "✗ sharp missing"} · PDFs {comp.tools?.gs ? "✓ Ghostscript" : "✗ Ghostscript missing (stored as-is, recorded)"}
                {comp.compression?.totals && <> · {comp.compression.totals.files} file{comp.compression.totals.files === 1 ? "" : "s"} · {mb(comp.compression.totals.stored ?? 0)} stored ({mb(comp.compression.totals.original ?? 0)} before) · {comp.compression.totals.compressed} compressed</>}
              </div>
              {(comp.compression?.recent ?? []).length > 0 && (
                <details className="mt-1"><summary className="cursor-pointer">last {comp.compression.recent.length} uploads</summary>
                  <ul className="mt-1 space-y-0.5">
                    {comp.compression.recent.map((r: any) => (
                      <li key={r._id} className="font-mono text-[11px]">{(r.original_name ?? "").slice(0, 40)} · {mb(r.original_size ?? r.size ?? 0)} → {mb(r.size ?? 0)} · {r.compression ?? "—"}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {/* -97 (Umesh: "server me kahan ja raha hai, kaise dekhen"): every stored file, where it
              lives (<Centre>/<Batch>/<kind>/<file>), who put it there, and a link to the same folder
              in the Google Cloud console. Deleted rows stay listed as the audit trail. */}
          <FilesPanel mb={mb} />
        </div>
      )}
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium">Mail — last 20 attempts</span>
        <span className="flex items-center gap-2">
          <span className={`text-xs ${mail?.configured ? "text-green-700" : "text-amber-700"}`}>
            {mail == null ? "…" : mail.configured ? "credentials configured" : "not configured on the server"}
          </span>
          <Btn small kind="ghost" disabled={busy || !mail?.configured} onClick={async () => {
            setBusy(true);
            try { await api("/api/test-email", { method: "POST", json: { send_to_self: true } }); await loadMail(); }
            catch (e: any) { setError(e.message); } finally { setBusy(false); }
          }}>{busy ? "Sending…" : "Send test mail to me"}</Btn>
        </span>
      </div>
      {(mail?.log ?? []).length === 0 ? (
        <p className="text-xs text-gray-400">No mail attempts recorded yet.</p>
      ) : (
        <ul className="divide-y text-xs">
          {(mail.log ?? []).map((m: any) => (
            <li key={m._id} className="flex flex-wrap items-baseline gap-2 py-1.5">
              <span className="text-gray-400">{fmtDT(m.createdAt)}</span>
              <span className="font-medium">{m.to}</span>
              <span className="text-gray-500">{m.subject}</span>
              <span className={`ml-auto ${STATUS[m.status]?.cls ?? ""}`}>{STATUS[m.status]?.label ?? m.status}{m.reason ? ` — ${m.reason}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// mtg-c1 cycle 2 (Umesh 2026-10-07: "a custom list of users to select ... we can select it or add custom mail, it will
// send to all of them"). The list is one string in Defaults: `u:<ERP user id>` for a picked account (so a renamed or
// re-emailed user keeps receiving it) and a plain address for a typed one. This control edits that string; the server
// (PUT /api/defaults) is what judges it. A typed address that matches no ERP account is sent the FULL report, money
// included, so each one carries the warning.
function DigestRecipients({ value, onChange, toggleOn, reloadKey, canType }: { value: string; onChange: (v: string) => void; toggleOn: boolean; reloadKey: string; canType: boolean }) {
  const [users, setUsers] = useState<any[]>([]);
  const [health, setHealth] = useState<any>(null);
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [typedErr, setTypedErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    api("/api/reports/daily/recipients").then((d) => { setUsers(d.users ?? []); setHealth(d.health ?? null); }).catch(() => {}).finally(() => setLoaded(true));
  }, [reloadKey]);
  const tokens = String(value ?? "").split(/[,;\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  const byId = new Map(users.map((u) => [u.id, u]));
  const write = (next: string[]) => onChange(next.join(", "));
  const picked = new Set(tokens);
  const matches = users
    .filter((u) => !picked.has(`u:${u.id}`) && (!q.trim() || `${u.name} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase())))
    .slice(0, 8);
  const addTyped = () => {
    const e = typed.trim().toLowerCase();
    const bad = emailError(e);
    if (bad) { setTypedErr(bad); return; }
    if (picked.has(e)) { setTypedErr("That address is already on the list."); return; }
    setTypedErr(""); setTyped(""); write([...tokens, e]);
  };
  return (
    <div className="block text-sm" data-testid="digest-recipients">
      <span className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">Daily digest recipients</span>
        {/* A shortcut, not a second Publish button: publishing stays on the digest screen, where the figures being sent are visible. */}
        <Link href="/reports/daily" data-testid="digest-publish-shortcut" className="text-xs text-blue-700 underline">See today&apos;s digest and Publish now</Link>
      </span>
      <span className="block text-xs text-gray-500">
        One mail a day at 22:00 IST, Monday to Saturday (none on Sunday), to everyone listed. Pick ERP users (each gets the report for their own centres, and the cost section only if they hold the finance right)
        {canType ? " and/or type any email address (a typed address gets the full report, cost section included). " : ". Only an Admin can add an outside email address. "}Admins whose report is the same get one mail together, each other in copy; everyone else gets a private mail. Empty: no digest mail is sent.
      </span>
      {toggleOn && health?.digest_only_nobody && (
        <div className="mt-1 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="digest-only-nobody-warning">
          Digest-only is ON but no one can receive the digest, so the approval mails are currently going nowhere. Add an active recipient below, or switch digest-only off.
        </div>
      )}
      <ul className="mt-2 flex flex-col gap-1" data-testid="digest-chips">
        {tokens.length === 0 && <li className="text-xs text-gray-400">No recipients yet.</li>}
        {tokens.map((t) => {
          const m = /^u:([0-9a-f]{24})$/.exec(t);
          const u = m ? byId.get(m[1]) : null;
          return (
            <li key={t} data-testid="digest-chip" data-kind={m ? "user" : "address"} data-token={t} className="flex flex-wrap items-center gap-2 rounded border border-gray-200 bg-white px-2 py-1">
              {m ? (
                <span>{u ? <><b>{u.name}</b> <span className="text-gray-500">{u.email}</span>{u.mail_enabled === false && <span className="ml-1 text-gray-500">(other mails off for this account; still gets this digest)</span>}</> : !loaded ? <span className="text-gray-400">Loading.</span> : <span className="text-amber-700">An ERP user who can no longer receive it (removed, deactivated or a Trainer)</span>}</span>
              ) : (
                <>
                  <span><b>{t}</b> <span className="text-gray-500">(typed address)</span></span>
                  {users.some((x) => x.email === t)
                    ? <span data-testid="digest-typed-account" className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">This is an ERP account: it gets that account's own view</span>
                    : <span data-testid="digest-typed-warning" className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-900">This address will receive cost figures</span>}
                </>
              )}
              <button type="button" data-testid="digest-chip-remove" className="ml-auto text-xs text-red-700 underline" onClick={() => write(tokens.filter((x) => x !== t))}>Remove</button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 grid gap-3 md:grid-cols-2">
        <div>
          <input data-testid="digest-picker-search" className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ERP users by name or email" />
          <ul className="mt-1 max-h-48 overflow-auto rounded border border-gray-200 bg-white" data-testid="digest-picker-list">
            {matches.length === 0 && <li className="px-2 py-1 text-xs text-gray-400">{users.length ? "No matching ERP user." : "Loading the ERP users."}</li>}
            {matches.map((u) => (
              <li key={u.id} data-testid="digest-picker-option" data-email={u.email} className="flex items-center justify-between gap-2 border-b border-gray-100 px-2 py-1 last:border-0">
                <span><b>{u.name}</b> <span className="text-gray-500">{u.email} ({u.role})</span></span>
                <button type="button" className="text-xs text-blue-700 underline" data-testid="digest-picker-add" onClick={() => write([...tokens, `u:${u.id}`])}>Add</button>
              </li>
            ))}
          </ul>
        </div>
        {canType && (<div>
          <div className="flex gap-2">
            <input data-testid="digest-typed-input" className={inputCls} value={typed} onChange={(e) => { setTyped(e.target.value); setTypedErr(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTyped(); } }} placeholder="Or type any email address" />
            <button type="button" data-testid="digest-typed-add" className="rounded border border-gray-300 px-3 py-1 text-sm" onClick={addTyped}>Add</button>
          </div>
          {typedErr && <div className="mt-1 text-xs text-red-700" data-testid="digest-typed-error">{typedErr}</div>}
          <div className="mt-1 text-xs text-amber-800">A typed address is not an ERP account, so it gets the full report with the cost figures.</div>
        </div>)}
        {!canType && <div className="text-xs text-gray-600" data-testid="digest-typed-admin-only">Adding an outside email address is for Admins only, because it receives the cost figures. You can pick any ERP user, and keep or remove an address that is already listed.</div>}
      </div>
    </div>
  );
}

// Karunn sir, review 2026-11-02: the daily digest shows actual against "the week's target and the cumulative
// target, both", and "the targets are with Manish ji". Entered here, typed into the grid or pasted straight
// from his Excel (Umesh: both). A week runs Monday to Sunday (IST) and is keyed by its Monday. The SERVER
// (/api/targets/weekly) is the validator: every row is checked before anything is written, and a bad row
// is refused by number. This screen only reads the paste and shows what will be sent.
const TARGET_COLS = [
  ["trainers_trained", "Trainers trained (total)"],
  ["candidates_in_training", "Candidates in training"],
  ["candidates_certified", "Candidates certified (new that week)"],
  ["candidates_enrolled", "Students enrolled (new that week)"],
] as const;
const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
// Excel hands dates over as 2026-11-02, 02-11-2026, 02/11/2026 or 2-Nov-2026 / 2 Nov 26 (day first, India).
function pastedDay(raw: string): string | null {
  const day = pastedDayRaw(raw);
  // 31-02-2026 would roll over to 3 March: a date that does not exist is not a date (same test as assertDigestDay).
  return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day ? day : null;
}
function pastedDayRaw(raw: string): string | null {
  const t = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{2,4})$/.exec(t);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
  return null;
}
function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

function WeeklyTargets({ setError }: { setError: (m: string) => void }) {
  const { can } = usePerms();
  const mayEdit = can("defaults.manage", "edit");
  const [rows, setRows] = useState<any[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [paste, setPaste] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api("/api/targets/weekly").then((d) => { setRows(d.items ?? []); setRemoved([]); }).catch((e: any) => setError(e.message));
  useEffect(() => { load(); }, []);

  const setCell = (i: number, k: string, v: string) => {
    // Moving a saved row to another week must remove the old week on save, or both would stand.
    if (k === "week_start" && rows[i]?.week_start) setRemoved((rm) => [...rm, rows[i].week_start]);
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  };
  const sorted = (rs: any[]) => [...rs].sort((a, b) => String(a.week_start).localeCompare(String(b.week_start)));
  function addWeek() {
    const last = sorted(rows).at(-1)?.week_start;
    const next = last ? new Date(new Date(`${last}T00:00:00Z`).getTime() + 7 * 86_400_000).toISOString().slice(0, 10) : mondayOf(istTodayInput());
    setRows((rs) => [...rs, { week_start: next, trainers_trained: "", candidates_in_training: "", candidates_certified: "", candidates_enrolled: "" }]);
  }
  function readPaste() {
    const notes: string[] = [];
    const byWeek = new Map(rows.map((r) => [r.week_start, r]));
    let read = 0;
    paste.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      // Excel copies tab-separated, with figures as DISPLAYED ("1,200"): a tab line splits on tabs only and the
      // thousands commas go; only a line with no tab is read as comma-separated (where a comma cannot be both).
      const cells = (line.includes("\t") ? line.split("\t") : line.split(",")).map((c, j) => (j === 0 ? c.trim() : c.trim().replace(/,/g, "")));
      const day = pastedDay(cells[0] ?? "");
      if (!day) { if (i > 0 || /\d/.test(cells[0] ?? "")) notes.push(`Line ${i + 1} skipped: "${(cells[0] ?? "").slice(0, 20)}" is not a date.`); return; }
      const mon = mondayOf(day);
      if (mon !== day) notes.push(`Line ${i + 1}: ${day} moved to the Monday of its week, ${mon}.`);
      byWeek.set(mon, { week_start: mon, trainers_trained: cells[1] ?? "", candidates_in_training: cells[2] ?? "", candidates_certified: cells[3] ?? "", candidates_enrolled: cells[4] ?? "" });
      read++;
    });
    setRows([...byWeek.values()]);
    setRemoved((rm) => rm.filter((w) => !byWeek.has(w)));
    setPasteNote(`${read} week${read === 1 ? "" : "s"} read from the paste. Check the grid, then Save.${notes.length ? " " + notes.join(" ") : ""}`);
  }
  async function save() {
    setBusy(true); setSaved("");
    try {
      const body = [...rows.map((r) => ({ week_start: r.week_start, ...Object.fromEntries(TARGET_COLS.map(([k]) => [k, r[k] ?? ""])) })),
        ...removed.filter((w) => !rows.some((r) => r.week_start === w)).map((w) => ({ week_start: w }))];
      const r = await api("/api/targets/weekly", { method: "PUT", json: { rows: body } });
      setSaved(`Saved ${r.saved} week${r.saved === 1 ? "" : "s"}${r.removed ? `, removed ${r.removed}` : ""}. The daily digest uses them from now.`);
      setPaste(""); setPasteNote(""); load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  // Display only: the running total the digest calls "cumulative target" (the digest computes its own). -356: only the two
  // FLOW figures (certified, enrolled) are added up; trainers are a headcount and are shown as they are, never summed.
  const view = sorted(rows);
  const running: Record<string, number> = {};
  return (
    <Section title="Weekly targets" actions={mayEdit ? <Btn small onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Btn> : undefined}>
      <p className="mb-3 text-sm text-gray-600">
        The daily digest (22:00 mail and Reports, Daily digest) shows each week&apos;s actual against these. Trainers: the total we should have by that week
        (not added up). Students: new ones that week; the running column adds them up. A week runs Monday to Sunday. Leave a figure blank if there is no target for it.
      </p>
      {saved && <div data-testid="targets-saved" className="mb-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{saved}</div>}
      {mayEdit && (
        <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="text-sm font-medium">Paste from Excel</div>
          <p className="mb-2 text-xs text-gray-500">Copy the rows from Manish ji&apos;s sheet: week date, trainers (total), candidates in training, candidates certified (new that week), students enrolled (new that week), in that order. A header row is skipped.</p>
          <textarea data-testid="targets-paste" className={inputCls + " h-24 font-mono text-xs"} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"2026-11-02\t11\t120\t40\t28\n2026-11-09\t14\t140\t45\t30"} />
          <div className="mt-2 flex items-center gap-3">
            <Btn small kind="ghost" onClick={readPaste} disabled={!paste.trim()}>Read paste into the grid</Btn>
            {pasteNote && <span data-testid="targets-paste-note" className="text-xs text-gray-700">{pasteNote}</span>}
          </div>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full text-sm" data-testid="targets-grid">
          <thead className="bg-gray-50 text-xs text-gray-600">
            <tr>
              <th className="px-3 py-2 text-left">Week (Monday)</th>
              {TARGET_COLS.map(([k, l]) => <th key={k} className="px-3 py-2 text-right">{l}</th>)}
              <th className="px-3 py-2 text-right">Running total: certified / enrolled</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {view.length === 0 && <tr><td colSpan={7} className="px-3 py-3 text-gray-400">No targets yet.</td></tr>}
            {view.map((r) => {
              const i = rows.indexOf(r);
              for (const k of ["candidates_certified", "candidates_enrolled"]) running[k] = (running[k] ?? 0) + (Number(r[k]) || 0);
              const notMonday = r.week_start && mondayOf(r.week_start) !== r.week_start;
              return (
                <tr key={i} className="border-t border-gray-100">
                  <td className="px-3 py-1">
                    <input type="date" className={inputCls + (notMonday ? " border-red-400" : "")} value={r.week_start ?? ""} disabled={!mayEdit} onChange={(e) => setCell(i, "week_start", e.target.value)} />
                    {notMonday && <div className="text-xs text-red-600">Not a Monday: the week starts {mondayOf(r.week_start)}.</div>}
                  </td>
                  {TARGET_COLS.map(([k]) => (
                    <td key={k} className="px-3 py-1"><input inputMode="numeric" className={inputCls + " text-right"} value={r[k] ?? ""} disabled={!mayEdit} onChange={(e) => setCell(i, k, e.target.value)} /></td>
                  ))}
                  <td className="px-3 py-1 text-right tabular-nums text-gray-600">{running.candidates_certified ?? 0} / {running.candidates_enrolled ?? 0}</td>
                  <td className="px-3 py-1">{mayEdit && <Btn small kind="ghost" onClick={() => { setRemoved((rm) => [...rm, r.week_start]); setRows((rs) => rs.filter((_, j) => j !== i)); }}>Remove</Btn>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {mayEdit && <div className="mt-2"><Btn small kind="ghost" onClick={addWeek}>Add a week</Btn></div>}
    </Section>
  );
}

// Activity tracker (Karunn sir, review 2026-11-02: "how will we know who logged in how many times, what work
// was done - put an activity tracker"; Umesh: a daily summary overview plus the log per user). One row per
// account for the chosen IST day: sign-ins (recorded at sign-in since 2026-11-02), first and last, and the work
// done = audit rows by that person, grouped by what was touched. "Log" opens that person's trail for the day.
// Admin-only, like the per-person trail it summarises.
function ActivityOverview({ users, onLog, setError }: { users: any[]; onLog: (u: any, day?: string) => void; setError: (m: string) => void }) {
  const [today] = useState(istTodayInput);
  const [day, setDay] = useState(today);
  // The answer is kept with the day it is for, so a new day shows "Loading…" until its own answer lands.
  const [res, setRes] = useState<{ day: string; by: Record<string, any> } | null>(null);
  const by = res?.day === day ? res.by : null;
  const [showIdle, setShowIdle] = useState(false);
  useEffect(() => {
    let live = true;
    api(`/api/users?activity=${day}`).then((d) => { if (live) setRes({ day, by: d.activity?.by_user ?? {} }); }).catch((e: any) => setError(e.message));
    return () => { live = false; };
  }, [day, setError]);
  const known = users.filter((u) => u.approval_status !== "Pending");
  const rows = known
    .map((u) => ({ u, a: by?.[String(u._id)] ?? { logins: 0, actions: 0, touched: {} } }))
    .filter((r) => showIdle ? !r.u.dropped : r.a.logins > 0 || r.a.actions > 0)
    .sort((x, y) => (y.a.actions + y.a.logins) - (x.a.actions + x.a.logins) || String(x.u.name).localeCompare(String(y.u.name)));
  const activeCount = known.filter((u) => (by?.[String(u._id)]?.logins ?? 0) + (by?.[String(u._id)]?.actions ?? 0) > 0).length;
  // Summed over the same accounts the rows come from, so the line and the table add up.
  const sum = (k: "logins" | "actions") => known.reduce((t: number, u) => t + (by?.[String(u._id)]?.[k] ?? 0), 0);
  const time = (d?: string | null) => (d ? fmtDT(d).split(" ").slice(-2).join(" ") : "—");
  return (
    <div className="mb-5 rounded-lg border border-gray-200 bg-white p-3" data-testid="activity-overview">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Activity</div>
          <div className="text-xs text-gray-500" data-testid="activity-summary">
            {by === null ? "Loading…" : `${activeCount} of ${known.filter((u) => !u.dropped).length} accounts active on ${day}: ${sum("logins")} sign-ins, ${sum("actions")} recorded changes.`}
          </div>
        </div>
        <div className="flex items-end gap-3">
          <label className="flex items-center gap-1 text-xs text-gray-600"><input type="checkbox" checked={showIdle} onChange={(e) => setShowIdle(e.target.checked)} /> Show accounts with no activity</label>
          <label className="text-sm"><span className="block text-xs text-gray-500">Day (IST)</span>
            <input data-testid="activity-day" type="date" className="rounded border border-gray-300 px-2 py-1" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
        </div>
      </div>
      {by !== null && rows.length === 0 ? <p className="text-sm text-gray-400">Nobody signed in or changed anything on {day}.</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-600">
              <tr><th className="px-3 py-1.5 text-left">Person</th><th className="px-3 py-1.5 text-left">Role</th><th className="px-3 py-1.5 text-right">Sign-ins</th><th className="px-3 py-1.5 text-right">First / last sign-in</th><th className="px-3 py-1.5 text-right">Changes</th><th className="px-3 py-1.5 text-left">What they worked on</th><th /></tr>
            </thead>
            <tbody>
              {rows.map(({ u, a }) => (
                <tr key={u._id} className="border-t border-gray-100" data-testid={`activity-row-${u._id}`}>
                  <td className="px-3 py-1.5">{u.name}</td>
                  <td className="px-3 py-1.5"><Chip value={u.role} /></td>
                  <td className="px-3 py-1.5 text-right tabular-nums" data-testid="activity-logins">{a.logins}</td>
                  <td className="px-3 py-1.5 text-right text-xs text-gray-600">{a.logins ? `${time(a.first_login)} / ${time(a.last_login)}` : "—"}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums" data-testid="activity-actions">{a.actions}</td>
                  <td className="px-3 py-1.5 text-xs text-gray-700">{Object.entries(a.touched ?? {}).sort((x: any, y: any) => y[1] - x[1]).map(([e, n]) => `${e} ${n}`).join(", ") || "—"}</td>
                  <td className="px-3 py-1.5"><Btn small kind="ghost" onClick={() => onLog(u, day)}>Log</Btn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-1 text-[11px] text-gray-400">Sign-ins are recorded from 2 Nov 2026. Changes are recorded field changes by that person (one save that changes five fields counts five).</p>
    </div>
  );
}
