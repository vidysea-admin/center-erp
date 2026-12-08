"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, fmtDT, offerable } from "@/lib/client";
import { BASE_PATH } from "@/lib/base-path";
import { paymentStatusLabel } from "@/lib/user-copy";
import { Btn, costHeadApprovalNote, DataTable, ErrorBanner, useOwnCostActions, ownCostActionable, WithdrawRequestButton } from "@/components/ui";
import { usePerms } from "@/components/shell";
import { useSession } from "next-auth/react";

// QA-1830 — the finance dashboard. Manish sir's workbook and his HTML mock, as one screen fed by
// one server function (`costRollup`), so the screen and the .xlsx cannot disagree about a figure.
//
// It is its own route rather than a tab on /costs because the two answer different questions and
// have different audiences: Operations posts costs there (`costs.manage`) and must never read the
// totals here (`finance.view`, which the Admin short-circuit does not open). One route cannot hold
// both without one of them being wrong.
export default function FinancePage() {
  return <Suspense><FinanceInner /></Suspense>;
}

// mtg-a3 R9 / R5: payment_status (Payment Pending / Paid), approved_by (a user id, "pre-approved" or
// "direct") and the approved on window travel in the URL like every other filter, and are applied by
// costRollup on the server - the figures, the register and the Excel download all see them.
type Filters = {
  from: string; to: string; location: string; program: string; category: string; batch: string;
  payment_status: string; approved_by: string; approved_from: string; approved_to: string;
  spent_by: string; // #10: u:<id> / n:<name> / none
};
const EMPTY: Filters = {
  from: "", to: "", location: "", program: "", category: "", batch: "",
  payment_status: "", approved_by: "", approved_from: "", approved_to: "", spent_by: "",
};

function FinanceInner() {
  const sp = useSearchParams();
  const router = useRouter();
  // QA-2483: this screen is already behind finance.view - that is what the route demands - but
  // CORRECTING a row is finance.approve, a separate key the Admin role deliberately does not carry.
  // So the controls below are offered on the narrower right, not on the fact that you got here.
  const { can, loaded: permsLoaded } = usePerms();
  const canApproveCosts = permsLoaded && can("finance.approve", "edit");
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lists, setLists] = useState<{ locations: any[]; programs: any[]; categories: any[]; batches: any[] }>({ locations: [], programs: [], categories: [], batches: [] });
  // QA-2582: which filter lists failed to load, by name. Kept SEPARATE from `error` on purpose —
  // the report itself is fine, so this must not wear the colour of a failed report.
  const [listsFailed, setListsFailed] = useState<string[]>([]);

  // The filters live in the URL, not in component state. A finance figure gets sent to somebody —
  // "yeh dekho" — and a link that does not carry what it was filtered by is a link to a different
  // number. Same idiom as the report page's `?drill=`.
  const f: Filters = { ...EMPTY };
  for (const k of Object.keys(EMPTY) as (keyof Filters)[]) f[k] = sp.get(k) ?? "";
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

  // QA-2483/QA-2484: the register is the list every total on this page is summed from, so a wrong
  // row is read here far more often than on /costs - and until now this table could only be looked
  // at. Editing hands off to the Costs form rather than growing a second cost form on a reporting
  // screen: ARCHITECTURE section 3 already charges this product for one concept living on two
  // screens, and a third copy of the cost form is how that bill grows.
  const removeEntry = async (r: any) => {
    const reason = window.prompt("Why is this cost being removed? The amount disappears from every total on this page, and this reason is kept on the record.");
    if (reason === null) return;
    if (!reason.trim()) { setError("A reason is needed to remove a cost entry - nothing was deleted."); return; }
    try {
      await api(`/api/costs/${r.id}`, { method: "DELETE", json: { reason: reason.trim() } });
      await load();
    } catch (e: any) { setError(e.message); }
  };

  // mtg-b3 R10 (Umesh, 2026-10-07): a row the caller entered themselves can be edited or deleted by them
  // until it is paid (an approved one asks first, in a dialog). The server enforces; this only offers.
  const own = useOwnCostActions({ onChanged: () => load(), onError: (m) => setError(m) });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api(`/api/reports/costs${qs ? `?${qs}` : ""}`));
      setError("");
    } catch (e: any) { setError(e.message ?? String(e)); }
    setLoading(false);
  }, [qs]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    (async () => {
      // QA-2582. The old shape was `Promise.all` inside an EMPTY catch, and it was wrong twice
      // over. `Promise.all` is all-or-nothing, so ONE refused endpoint emptied all FOUR dropdowns;
      // and the empty catch meant the screen could not tell "there are no batches" from "that
      // request was refused" — the reader sees four empty selects and no reason, which is the
      // silent-failure shape this project keeps paying for. The half that was right is kept: this
      // is NOT fatal and must not colour the report as broken.
      const names = ["Centres", "Job roles", "Cost heads", "Batches"] as const;
      const rs = await Promise.allSettled([
        api("/api/locations?limit=500"), api("/api/programs?limit=500"),
        api("/api/master-lists/cost-categories"), api("/api/batches?limit=2000"),
      ]);
      const got = (i: number) => (rs[i].status === "fulfilled" ? ((rs[i] as any).value.items ?? []) : []);
      setLists({ locations: got(0), programs: got(1), categories: got(2), batches: got(3) });
      const bad = names.filter((_, i) => rs[i].status === "rejected");
      setListsFailed(bad as unknown as string[]);
      rs.forEach((r, i) => { if (r.status === "rejected") console.error(`[finance] filter list "${names[i]}" failed to load:`, (r as any).reason); });
    })();
  }, []);

  const set = (k: keyof Filters, v: string) => {
    const next = new URLSearchParams(qs);
    if (v) next.set(k, v); else next.delete(k);
    router.push(`/finance${next.toString() ? `?${next}` : ""}`, { scroll: false });
  };

  // QA-2741: this screen's Cost head filter offered TOP-LEVEL HEADS ONLY, so the one branch the
  // server wrote for subheads was unreachable from every screen in the product. `costRollup` states
  // the rule in its own words (rules.ts:6105) - "Choosing a HEAD means the head and everything under
  // it; choosing a subhead means that one only" - and implements both halves at :6106-6110. The
  // second half was dead by construction: nothing could produce a subhead id for this filter.
  // REQ-424 makes Head -> Subhead the taxonomy and REQ-428 makes the activity-wise cut P0, and the
  // by-head x by-subhead grid further down THIS VERY SCREEN already shows the split it could not
  // narrow to. The server needs no change and gets none.
  //
  // Two things ride along, and both are older lessons arriving late at this one control:
  //  - `offerable()` (QA-2555/QA-2518). This select greps 0 for `active`, so a head an admin
  //    retired is still offered - the defect fixed in the Job role select thirty lines below, whose
  //    comment names THIS select as the contrast and was wrong to (QA-2571). A currently-selected
  //    row stays listed even when inactive, or the select blanks while the URL still carries its id.
  //  - an ORPHAN group, because `offerable()` can drop an inactive HEAD while its subheads are still
  //    live. With nowhere to put them those options would vanish in silence, which is QA-426's
  //    shape: a value is offered or refused out loud, never dropped quietly.
  const catParent = (c: any) => String(c?.parent?._id ?? c?.parent ?? "");
  // QA-2852 (Umesh, 2026-10-07): an unapproved head (Pending / Rejected) is marked here as it is in the cost
  // form's picker - the one helper, costHeadApprovalNote. A head with no flag reads as approved.
  const catLabel = (c: any) => `${c?.name}${costHeadApprovalNote(c)}${c?.active === false ? " (inactive)" : ""}`;
  const offeredCats: any[] = offerable(lists.categories, f.category);
  const costHeads = offeredCats.filter((c: any) => !catParent(c));
  const subsOfHead = (id: string) => offeredCats.filter((c: any) => catParent(c) === String(id));
  const orphanSubs = offeredCats.filter(
    (c: any) => catParent(c) !== "" && !costHeads.some((h: any) => String(h._id) === catParent(c)));

  // The measure vocabulary comes from the server (COST_LABELS) rather than being typed here a
  // second time — the tiles, the table headers and the xlsx all have to say the same words, and a
  // client component cannot import rules.ts.
  const L: Record<string, string> = data?.labels ?? {};
  const t = data?.totals ?? {};
  const rupee = (n: number | null | undefined) =>
    n === null || n === undefined ? <span className="text-gray-300">—</span> : `₹${Number(n).toLocaleString("en-IN")}`;
  const pctCell = (n: number | null) => (n === null ? <span className="text-gray-300">—</span> : `${n}%`);
  const sumCol = (pick: (r: any) => number) => (rs: any[]) => <b>{`₹${rs.reduce((a, r) => a + (pick(r) || 0), 0).toLocaleString("en-IN")}`}</b>;

  // QA-1927 (Umesh): every KPI card opens the rows behind it, as a table. Each card names the array
  // it was summed from — `by_head`, `register`, `unit_economics` — so it can only ever open the rows
  // its own figure came from. Those arrays are already built in ONE pass in `costRollup`, which is
  // what makes the table and the number the same arithmetic rather than two that agree today.
  const openKey = sp.get("card") ?? "";
  const openCard = (k: string) => {
    const next = new URLSearchParams(qs);
    if (k && k !== openKey) next.set("card", k); else next.delete("card");
    router.push(`/finance${next.toString() ? `?${next}` : ""}`, { scroll: false });
  };
  const tile = (key: string, label: string, value: string, sub?: string) => {
    const active = openKey === key;
    return (
      <button key={key} type="button" onClick={() => openCard(key)} aria-expanded={active} data-finance-card={key}
        className={`rounded-xl border p-3 text-left transition-colors ${active ? "border-blue-400 bg-white ring-1 ring-blue-200" : "border-gray-200 bg-white hover:border-blue-300"}`}>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{label}</div>
        <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
        {sub && <div className="mt-0.5 text-[11px] text-gray-400">{sub}</div>}
        <div className="mt-1 text-[11px] font-medium text-blue-600">{active ? "Hide the list" : "Show the list"}</div>
      </button>
    );
  };
  // What each card opens, and the ONE array it is allowed to open.
  const CARD_TABLES: Record<string, { label: string; rows: any[]; columns: [string, string][] }> = {
    actual: { label: L.actual ?? "Actual spend", rows: data?.register ?? [],
      columns: [["entry_date", "Date"], ["head", "Cost head"], ["subhead", "Subhead"], ["amount", "Amount"],
                ["location", "Centre"], ["batch", "Batch"], ["job_role", "Job role"], ["spent_by", "Spent by"], ["entered_by", "Requested by"]] },
    budget: { label: L.budget ?? "Budget", rows: (data?.by_head ?? []).filter((h: any) => h.budget),
      columns: [["head", "Cost head"], ["budget", "Budget"], ["amount", "Actual"], ["budget_basis", "Budget taken from"]] },
    variance: { label: L.variance ?? "Variance", rows: (data?.by_head ?? []).filter((h: any) => h.budget),
      columns: [["head", "Cost head"], ["budget", "Budget"], ["amount", "Actual"], ["variance", "Variance"], ["pct_used", "% used"]] },
    batches: { label: "Batches with spend", rows: (data?.unit_economics ?? []).filter((b: any) => b.key !== "none"),
      columns: [["batch", "Batch"], ["location", "Centre"], ["job_role", "Job role"], ["amount", "Actual spend"],
                ["enrolled", "Enrolled"], ["certified", "Certified"], ["cost_per_enrolled", "Cost / enrolled"]] },
  };
  // R-339: the two Dashboard tiles open the same per-batch rows their figures are summed from.
  CARD_TABLES.enrolled = { ...CARD_TABLES.batches, label: "Trainees enrolled" };
  CARD_TABLES.cost_per_enrolled = { ...CARD_TABLES.batches, label: "Cost per enrolled" };
  const shown = openKey ? CARD_TABLES[openKey] : null;
  const MONEY_COLS = new Set(["amount", "budget", "variance", "cost_per_enrolled", "cost_per_certified"]);
  const cell = (r: any, k: string) => {
    const v = r[k];
    if (v === null || v === undefined || v === "") return <span className="text-gray-300">—</span>;
    if (k === "entry_date") return String(v).slice(0, 10);
    if (k === "pct_used") return `${v}%`;
    if (MONEY_COLS.has(k)) return `₹${Number(v).toLocaleString("en-IN")}`;
    return String(v);
  };

  // R-339: the workbook's "Report - X wise" shape - one row per centre / job role / month / trainer, a
  // column per cost head (the live master, like "Batch × cost head"), then the Grand Total.
  const headCross = (nameLabel: string) => [
    { key: "label", label: nameLabel, sortable: true, filterable: true, minWidth: 180, render: (r: any) => r.label },
    ...((data?.head_split?.heads ?? []).map((h: any) => ({
      key: `h_${h.key}`, label: h.head, sortable: true,
      sortValue: (r: any) => r.cells?.[h.key] ?? 0,
      render: (r: any) => (r.cells?.[h.key] ? `₹${Number(r.cells[h.key]).toLocaleString("en-IN")}` : <span className="text-gray-300">·</span>),
      total: sumCol((r: any) => r.cells?.[h.key] ?? 0),
    }))),
    { key: "total", label: "Grand Total", sortable: true, sortValue: (r: any) => r.total, render: (r: any) => <b>{`₹${Number(r.total).toLocaleString("en-IN")}`}</b>, total: sumCol((r) => r.total) },
    { key: "entries", label: L.entries ?? "Entries", sortable: true, render: (r: any) => r.entries },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-gray-900">Finance</h1>
          {data?.measured_at && <div className="text-[11px] text-gray-400">Measured {fmtDT(data.measured_at)}</div>}
        </div>
        <div className="flex gap-2">
          <Btn kind="ghost" onClick={load}>Refresh</Btn>
          {/* A plain navigation so the session cookie rides, to a route that calls the SAME
              costRollup with the SAME filters — the download is this screen, not a recomputation. */}
          <Btn kind="ghost" onClick={() => { window.location.href = `${BASE_PATH}/api/reports/costs/export${qs ? `?${qs}` : ""}`; }}>Download Excel</Btn>
        </div>
      </div>

      <ErrorBanner msg={error} />

      {canApproveCosts && <HeadApprovals />}

      {/* ONE filter object, applied server-side to every table below and to the export
          (developer note #4) — never a per-table filter, which is how two tables on one screen
          start describing two different windows. */}
      {/* QA-2582: says WHICH list is missing and why the dropdown is empty. Deliberately not an
          ErrorBanner — the report below is correct and complete; only the choices are short. */}
      {listsFailed.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {listsFailed.join(", ")} could not be loaded, so {listsFailed.length === 1 ? "that filter is" : "those filters are"} empty.
          The figures below are unaffected. This is usually a permissions problem — ask an administrator to check your access.
        </p>
      )}

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-gray-200 bg-white p-3">
        <label className="text-xs text-gray-500">From
          <input type="date" value={f.from} onChange={(e) => set("from", e.target.value)}
            className="mt-1 block rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
        </label>
        <label className="text-xs text-gray-500">To
          <input type="date" value={f.to} onChange={(e) => set("to", e.target.value)}
            className="mt-1 block rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
        </label>
        <label className="text-xs text-gray-500">Centre
          <select value={f.location} onChange={(e) => set("location", e.target.value)}
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All centres</option>
            {lists.locations.map((l: any) => <option key={l._id} value={l._id}>{l.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-500">Payment status
          <select value={f.payment_status} onChange={(e) => set("payment_status", e.target.value)} aria-label="Payment status filter"
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">Any</option>
            <option value="Payment Pending">{paymentStatusLabel("Payment Pending")}</option>
            <option value="Paid">Paid</option>
          </select>
        </label>
        <label className="text-xs text-gray-500">Approval
          <select value={f.approved_by} onChange={(e) => set("approved_by", e.target.value)} aria-label="Approval filter"
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All</option>
            {(data?.approver_options ?? []).map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {/* #10: who spent the money; "Not recorded" picks the entries made before the field existed. */}
        <label className="text-xs text-gray-500">Spent by
          <select value={f.spent_by} onChange={(e) => set("spent_by", e.target.value)} aria-label="Spent by filter"
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All</option>
            {(data?.spender_options ?? []).map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
            {f.spent_by && !(data?.spender_options ?? []).some((o: any) => o.value === f.spent_by) && <option value={f.spent_by}>The chosen person (no entries in this view)</option>}
          </select>
        </label>
        <label className="text-xs text-gray-500">Approval date from
          <input type="date" value={f.approved_from} onChange={(e) => set("approved_from", e.target.value)} aria-label="Approval date from"
            className="mt-1 block rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
        </label>
        <label className="text-xs text-gray-500">Approval date to
          <input type="date" value={f.approved_to} onChange={(e) => set("approved_to", e.target.value)} aria-label="Approval date to"
            className="mt-1 block rounded-lg border border-gray-200 px-2 py-1.5 text-sm" />
        </label>
        <label className="text-xs text-gray-500">Job role
          <select value={f.program} onChange={(e) => set("program", e.target.value)}
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All job roles</option>
            {/* QA-2555: a job role an admin has switched OFF is not offered here. Until now this
                list ignored `active` entirely - so the product's own reversible way to retire a row did
                not retire it in the place people look. (An earlier version of this comment said
                the Cost head select below "has always filtered", offered as the contrast. That is
                FALSE: it filters on `!c.parent` - top-level heads only - and greps 0 for `active`.
                The claim was checked by confirming a filter EXISTS rather than reading what it
                filters ON, which is the same error one altitude down from QA-2565's.) That is why Umesh's screenshot of this screen
                showed "Drone Service Technician" twice: one live role and one already-disabled
                scheme variant, reported to us as a duplicate. It was a duplicate ON THIS SCREEN and
                nowhere else.
                ...but a role that is CURRENTLY SELECTED stays listed even when inactive. Dropping
                it would blank the select while the URL still carries its id, so the screen would
                stop showing what the figures are actually filtered by - QA-2518's lesson, which
                cost a whole release to learn on the cost-head picker.
                Both halves are `offerable()` (src/lib/client.ts), which exists for exactly this. I
                hand-rolled the same logic before finding it - a guard nobody invokes and a guard
                that does not exist have the same effect, and so does one nobody knows is there.
                (QA-2571: an earlier version of this sentence said offerable() "was already being
                used on the LOCATION select a few lines above". FALSE in THIS file - the Centre
                select at :179 does not call it, and :207 below is the only call site here. The
                true version of that observation belongs to trainers/[id], where the location
                select did already use it. A claim carried from the file where it was true into
                the file where it was not - third false neighbour-claim in this one comment
                block, which is why the block now carries its own corrections instead of being
                rewritten clean.) */}
            {offerable(lists.programs, f.program)
              .map((p: any) => <option key={p._id} value={p._id}>{p.name}{p.active === false ? " (inactive)" : ""}</option>)}
          </select>
        </label>
        {/* QA-2552 - Manish's item 2, the half of it that was NOT delivered. His mail says "Under
            Finance AND Revenue & P&L, please add Batch Code as a reporting/filtering parameter".
            Revenue & P&L got the filter in -306; THIS screen got only a Batch COLUMN, and I twice
            reported the item as complete on the strength of that. A column you can type into is not
            the parameter he asked for: the column search is a text match over rendered cells, so it
            cannot tell one batch from another whose code contains it, it does not survive into the
            Excel download, and it is not in the URL - so a finance figure sent to somebody as a link
            arrives unfiltered, which is the exact failure the comment at the top of this file exists
            to prevent.
            The SERVER has accepted this filter the whole time (api/reports/costs/route.ts:27 reads
            `batch` alongside location/program/category), so every total, the batch x head grid, the
            register and the Excel download all narrow together and by construction still sum to the
            grand total. Only the control was missing. */}
        <label className="text-xs text-gray-500">Batch
          <select value={f.batch} onChange={(e) => set("batch", e.target.value)}
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All batches</option>
            {/* QA-2556: batch-wise WITHIN a location - picking a Centre narrows this list to that
                centre's batches, so the two filters read as one question rather than two. */}
            {[...lists.batches]
              .filter((b: any) => !f.location || String(b.location?._id ?? b.location ?? "") === f.location)
              .sort((a: any, b: any) => String(a.code ?? "").localeCompare(String(b.code ?? "")))
              .map((b: any) => <option key={b._id} value={b._id}>{b.code}{b.location?.name ? ` · ${b.location.name}` : ""}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-500">Cost head
          <select value={f.category} onChange={(e) => set("category", e.target.value)}
            className="mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
            <option value="">All heads</option>
            {/* Grouped exactly the way batches/page.tsx:619 groups its trainer select - one
                <optgroup> per head, with "All of <head>" carrying the HEAD's own id so the
                head-and-everything-under-it reading stays one click away. A head with no subheads
                stays a plain <option>, because an optgroup of one is noise. */}
            {costHeads.map((h: any) => {
              const mine = subsOfHead(String(h._id));
              return mine.length === 0 ? (
                <option key={String(h._id)} value={String(h._id)}>{catLabel(h)}</option>
              ) : (
                <optgroup key={String(h._id)} label={catLabel(h)}>
                  <option value={String(h._id)}>All of {catLabel(h)}</option>
                  {mine.map((s: any) => <option key={String(s._id)} value={String(s._id)}>{catLabel(s)}</option>)}
                </optgroup>
              );
            })}
            {orphanSubs.length > 0 && (
              <optgroup label="Subheads whose head has been retired">
                {orphanSubs.map((s: any) => <option key={String(s._id)} value={String(s._id)}>{catLabel(s)}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        {qs && <Btn kind="ghost" onClick={() => router.push("/finance", { scroll: false })}>Clear</Btn>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tile("actual", L.actual ?? "Actual spend", `₹${Number(t.actual ?? 0).toLocaleString("en-IN")}`, `${t.entries ?? 0} entries · ${t.heads ?? 0} heads`)}
        {tile("budget", L.budget ?? "Budget", t.budget ? `₹${Number(t.budget).toLocaleString("en-IN")}` : "—", t.budget ? "from the cost head master" : "no budgets set yet")}
        {tile("variance", L.variance ?? "Variance", t.variance === null || t.variance === undefined ? "—" : `₹${Number(t.variance).toLocaleString("en-IN")}`, t.pct_used === null || t.pct_used === undefined ? "" : `${t.pct_used}% of budget used`)}
        {tile("batches", "Batches with spend", String(t.batches ?? 0), "untagged costs sit in Unassigned")}
        {tile("enrolled", "Trainees enrolled", String(t.enrolled ?? 0), "on the batches with spend")}
        {tile("cost_per_enrolled", "Cost per enrolled", t.cost_per_enrolled === null || t.cost_per_enrolled === undefined ? "—" : `₹${Number(t.cost_per_enrolled).toLocaleString("en-IN")}`, "all spend ÷ trainees enrolled")}
      </div>

      {shown && (
        <div className="rounded-xl border border-gray-200 bg-white" data-finance-table={openKey}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 px-3 py-2">
            <span className="text-sm font-semibold">{shown.label}</span>
            <span className="text-xs text-gray-500">{shown.rows.length} row{shown.rows.length === 1 ? "" : "s"}</span>
          </div>
          <div className="max-h-80 overflow-auto">
            {shown.rows.length === 0 ? (
              // QA-1932 (live checker): opening a card from a shared link showed "Nothing in this
              // list" for the second before the payload landed — an empty state announcing a fact
              // nobody had checked yet, and the first thing the person you sent the link to reads.
              // The /reports twin already said "Loading"; this one now does too.
              <p className="px-3 py-3 text-xs text-gray-500">{loading ? "Loading…" : "Nothing in this list for the filters above."}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>{shown.columns.map(([k, label]) => <th key={k} className="px-3 py-1.5 font-semibold">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {shown.rows.map((r: any, i: number) => (
                    <tr key={r.id ?? r.key ?? i} className="border-t border-gray-100">
                      {shown.columns.map(([k]) => <td key={k} className="px-3 py-1.5 text-gray-700">{cell(r, k)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* QA-1830 live check: the "not here yet" line was inside the collapsed disclosure below, so a
          reader looking for a vendor or voucher column found neither the column nor the reason. The
          rollup report already has this shape — an always-visible caveat line beside a collapsed
          "where these numbers come from" — and it is the right one: what is MISSING has to be
          readable without a click, or the register quietly looks complete. */}
      <p className="text-[11px] leading-relaxed text-gray-500" data-warning="caveat">
        Untagged costs are counted under &quot;{L.unassigned ?? "Unassigned"}&quot; rather than dropped, so every
        table here sums to the grand total. A batch with nobody enrolled shows &quot;—&quot; for cost per
        trainee, never 0.
      </p>

      {/* Where these numbers come from — the same disclosure idiom the rollup report uses. The
          honest half matters more than the flattering half: three columns Manish sir's mock has do
          not exist on a cost entry yet, and this says so rather than shipping empty columns. */}
      <details className="rounded-xl border border-gray-200 bg-white p-3 text-xs text-gray-500">
        <summary className="cursor-pointer font-semibold text-gray-600">Where these numbers come from</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
          <li><b>Every figure is one query.</b> Spend by head, by centre, by job role, by trainer, by month, the batch × head grid and the register are all filled from the same pass over the same entries, so they sum to the same grand total by construction.</li>
          <li><b>Untagged costs are counted, not dropped.</b> An entry with no batch or no centre appears under <b>Unassigned</b> — that is what keeps the grand total tied to the register.</li>
          <li><b>Certified means billable.</b> A Pass minus the dropped-but-passed, which is the number the invoice bills on. Cost per certified and revenue therefore share one denominator.</li>
          <li><b>A ratio with no denominator shows “—”.</b> A batch with nobody enrolled has no cost per trainee; it does not have a cost per trainee of zero.</li>
          <li><b>Cost heads are never hard-coded.</b> Columns come from the live cost-head master, so a head added in Admin is a column here immediately — and renaming a head leaves every historical figure unchanged, because the join is on id.</li>
          <li><b>Vendor / payee, voucher no and payment mode</b> are captured on a cost entry as of QA-1828b and appear in the register below. Entries posted before that carry none, and show &quot;—&quot; rather than a guess.</li>
        </ul>
      </details>

      {/* When a filter narrows the spend, the budget columns stop being a comparison and the report
          says so where the columns are, not in a footnote nobody reads. */}
      {t.budget_note && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900" data-warning="budget-not-comparable">
          {t.budget_note}
        </div>
      )}

      <Section title="Spend by cost head" hint="Click a head to see its subheads.">
        <DataTable storageKey="finance-by-head" rows={data?.by_head ?? []} loading={loading} searchable
          defaultSort={{ key: "amount", dir: "desc" }} cardTitle={(r: any) => r.head}
          columns={[
            { key: "head", label: "Cost head", sortable: true, filterable: true, minWidth: 220,
              render: (r: any) => (
                <div>
                  <div className="font-medium text-gray-800">{r.head}</div>
                  {r.subheads?.length > 0 && (
                    <div className="mt-0.5 space-y-0.5 text-[11px] text-gray-400">
                      {r.subheads.map((s: any) => (
                        <div key={s.key}>{s.subhead} — ₹{Number(s.amount).toLocaleString("en-IN")}</div>
                      ))}
                    </div>
                  )}
                </div>
              ) },
            { key: "type", label: "Type", sortable: true, filterable: true, render: (r: any) => r.head_type ?? <span className="text-gray-300">—</span> },
            { key: "amount", label: L.actual ?? "Actual", sortable: true, sortValue: (r: any) => r.amount, render: (r: any) => rupee(r.amount), total: sumCol((r) => r.amount) },
            { key: "pct", label: L.pct_of_total ?? "% of total", sortable: true, sortValue: (r: any) => r.pct_of_total, render: (r: any) => `${r.pct_of_total}%` },
            { key: "budget", label: L.budget ?? "Budget", sortable: true, sortValue: (r: any) => r.budget ?? -1, render: (r: any) => rupee(r.budget),
              hint: "A head's own budget when it carries one, otherwise the sum of its subheads'." },
            { key: "variance", label: L.variance ?? "Variance", sortable: true, sortValue: (r: any) => r.variance ?? 0,
              render: (r: any) => (r.variance === null ? <span className="text-gray-300">—</span> : <span className={r.variance < 0 ? "font-semibold text-red-600" : "text-gray-700"}>{`₹${Number(r.variance).toLocaleString("en-IN")}`}</span>) },
            { key: "pct_used", label: L.pct_used ?? "% used", sortable: true, sortValue: (r: any) => r.pct_used ?? -1, render: (r: any) => pctCell(r.pct_used) },
          ]} />
      </Section>

      <Section title="Spend by centre" hint="Each centre split by cost head.">
        <DataTable storageKey="finance-by-location" rows={data?.head_split?.location ?? []} loading={loading} freeze={1}
          defaultSort={{ key: "total", dir: "desc" }} cardTitle={(r: any) => r.label} columns={headCross("Centre")} />
      </Section>
      <Section title="Spend by job role" hint="Each job role split by cost head.">
        <DataTable storageKey="finance-by-role" rows={data?.head_split?.job_role ?? []} loading={loading} freeze={1}
          defaultSort={{ key: "total", dir: "desc" }} cardTitle={(r: any) => r.label} columns={headCross("Job role")} />
      </Section>
      <Section title="Spend by trainer" hint="Costs tagged to a trainer, split by cost head. Untagged costs sit in Unassigned.">
        <DataTable storageKey="finance-by-trainer" rows={data?.head_split?.trainer ?? []} loading={loading} searchable freeze={1}
          defaultSort={{ key: "total", dir: "desc" }} cardTitle={(r: any) => r.label} columns={headCross("Trainer")} />
      </Section>

      <Section title="Monthly spend" hint="Each month split by cost head. Months are bucketed in IST, not in the server's timezone.">
        <DataTable storageKey="finance-monthly" rows={data?.head_split?.month ?? []} loading={loading} freeze={1}
          defaultSort={{ key: "label", dir: "asc" }} cardTitle={(r: any) => r.label} columns={headCross("Month")} />
      </Section>

      {/* The cross-tab. Its columns ARE the live master — add a head in Admin and it is a column
          here on the next load, with no deployment. That is developer note #1, and it is the note
          the whole build turns on. */}
      <Section title="Batch × cost head">
        <DataTable storageKey="finance-cross" rows={data?.cross_tab?.rows ?? []} loading={loading} searchable freeze={1}
          defaultSort={{ key: "total", dir: "desc" }} cardTitle={(r: any) => r.batch}
          columns={[
            { key: "batch", label: "Batch", sortable: true, filterable: true, minWidth: 150, render: (r: any) => r.batch },
            { key: "location", label: "Centre", sortable: true, filterable: true, render: (r: any) => r.location },
            ...((data?.cross_tab?.heads ?? []).map((h: any) => ({
              key: `h_${h.key}`, label: h.head, sortable: true,
              sortValue: (r: any) => r.cells?.[h.key] ?? 0,
              render: (r: any) => (r.cells?.[h.key] ? `₹${Number(r.cells[h.key]).toLocaleString("en-IN")}` : <span className="text-gray-300">·</span>),
              total: sumCol((r: any) => r.cells?.[h.key] ?? 0),
            }))),
            { key: "total", label: "Grand Total", sortable: true, sortValue: (r: any) => r.total, render: (r: any) => <b>{`₹${Number(r.total).toLocaleString("en-IN")}`}</b>, total: sumCol((r) => r.total) },
          ]} />
      </Section>

      {/* QA-3034: the Project Report - one row per batch, the 18 columns of the workbook. The column list
          (keys, labels, order, kind) comes from the rollup payload so the screen and the Excel sheet are
          drawn from one definition; an absent value is an em dash, never NaN or 0. */}
      <Section title="Project Report" hint="One row per batch: dates, seats, rates and money against its own budget.">
        <DataTable storageKey="finance-project-report" rows={data?.unit_economics ?? []} loading={loading} searchable
          defaultSort={{ key: "amount", dir: "desc" }} cardTitle={(r: any) => r.batch}
          columns={((data?.project_report_columns ?? []) as { key: string; label: string; kind: string }[]).map((c) => {
            const dash = <span className="text-gray-300">—</span>;
            const text = c.kind === "text";
            return {
              key: c.key, label: c.label, sortable: true, filterable: text ? true : undefined,
              minWidth: c.key === "batch" ? 150 : undefined,
              sortValue: (r: any) => (text || c.kind === "date" ? String(r[c.key] ?? "") : r[c.key] ?? -1),
              render: (r: any) => {
                const v = r[c.key];
                if (v === null || v === undefined) return dash;
                if (c.kind === "money") return rupee(v);
                if (c.kind === "pct") return pctCell(v);
                if (c.kind === "date") return String(v).slice(0, 10);
                return v;
              },
              total: c.key === "amount" ? sumCol((r: any) => r.amount) : undefined,
            };
          })} />
      </Section>

      {own.modal}
      <Section title="Cost entry register" hint="Every entry the filters above select — the list every total on this page is summed from.">
        <DataTable storageKey="finance-register" rows={data?.register ?? []} loading={loading} searchable pageSize={50}
          defaultSort={{ key: "entry_date", dir: "desc" }} cardTitle={(r: any) => `${r.head}${costHeadApprovalNote({ approval_status: r.head_approval_status })} — ₹${Number(r.amount).toLocaleString("en-IN")}`}
          columns={[
            { key: "entry_date", label: "Date", sortable: true, sortValue: (r: any) => String(r.entry_date ?? ""), render: (r: any) => (r.entry_date ? String(r.entry_date).slice(0, 10) : <span className="text-gray-300">—</span>) },
            // QA-2852: the register says when a head / subhead is not approved. The status comes from the same
            // rollup pass as the name; filterable still matches on the bare name.
            { key: "head", label: "Cost head", sortable: true, filterable: true, minWidth: 180, render: (r: any) => `${r.head}${costHeadApprovalNote({ approval_status: r.head_approval_status })}` },
            { key: "subhead", label: "Subhead", sortable: true, filterable: true, render: (r: any) => `${r.subhead}${costHeadApprovalNote({ approval_status: r.subhead_approval_status })}` },
            { key: "amount", label: "Amount", sortable: true, sortValue: (r: any) => r.amount, render: (r: any) => rupee(r.amount), total: sumCol((r) => r.amount) },
            { key: "location", label: "Centre", sortable: true, filterable: true, render: (r: any) => r.location },
            { key: "batch", label: "Batch", sortable: true, filterable: true, render: (r: any) => r.batch },
            { key: "job_role", label: "Job role", sortable: true, filterable: true, render: (r: any) => r.job_role },
            { key: "trainer", label: "Trainer", sortable: true, filterable: true, render: (r: any) => r.trainer },
            { key: "note", label: "Description", minWidth: 220, render: (r: any) => r.note || <span className="text-gray-300">—</span> },
            { key: "vendor_payee", label: "Paid to", sortable: true, filterable: true, render: (r: any) => r.vendor_payee || <span className="text-gray-300">—</span> },
            { key: "voucher_no", label: "Voucher no", sortable: true, filterable: true, render: (r: any) => r.voucher_no || <span className="text-gray-300">—</span> },
            { key: "payment_mode", label: "Paid how", sortable: true, filterable: true, render: (r: any) => r.payment_mode || <span className="text-gray-300">—</span> },
            { key: "payment_status", label: "Payment status", sortable: true, filterable: true, sortValue: (r: any) => (r.payment_status ? paymentStatusLabel(r.payment_status) : undefined), filterText: (r: any) => (r.payment_status ? paymentStatusLabel(r.payment_status) : ""), render: (r: any) => (r.payment_status ? paymentStatusLabel(r.payment_status) : <span className="text-gray-300">Not recorded</span>) },
            { key: "paid_on", label: "Paid on", sortable: true, render: (r: any) => r.paid_on ? String(r.paid_on).slice(0, 10) : <span className="text-gray-300">—</span> },
            { key: "payment_ref", label: "Payment ref", sortable: true, filterable: true, render: (r: any) => r.payment_ref || <span className="text-gray-300">—</span> },
            { key: "requested_amount", label: "Requested amount", sortable: true, sortValue: (r: any) => r.requested_amount ?? r.amount, render: (r: any) => r.requested_amount && Number(r.requested_amount) !== Number(r.amount) ? rupee(r.requested_amount) : <span className="text-gray-300">—</span> },
            { key: "pre_approved", label: "Pre-approved", minWidth: 160, render: (r: any) => r.pre_approved || <span className="text-gray-300">—</span> },
            // 7 Dec 2026 meeting: "Entered by" is now "Requested by", placed before the approval.
            // #10: who spent the money ("—" on entries made before it was recorded), beside who requested it.
            { key: "spent_by", label: "Spent by", sortable: true, filterable: true, render: (r: any) => r.spent_by },
            { key: "entered_by", label: "Requested by", sortable: true, filterable: true, render: (r: any) => r.entered_by },
            // mtg-a3 R5: from the approval request's decided_by / decided_at (or "Pre-approved" /
            // "No approval taken" when nobody was asked) - the same stamp the ledger and the Excel carry.
            { key: "approved_by", label: "Approval", sortable: true, filterable: true, sortValue: (r: any) => r.approved_by ?? "", render: (r: any) => r.approved_by || <span className="text-gray-300">—</span> },
            { key: "approved_on", label: "Approval date", sortable: true, sortValue: (r: any) => String(r.approved_on ?? ""), render: (r: any) => (r.approved_on ? fmtDT(r.approved_on) : <span className="text-gray-300">—</span>) },
            // QA-2483: omitted entirely rather than rendered blank for a finance.view-only reader,
            // so an 18-column table does not grow a nineteenth empty one for most of its audience.
            ...(canApproveCosts || (data?.register ?? []).some((r: any) => r.is_mine) ? [{
              key: "_act", label: "", minWidth: 150,
              render: (r: any) => !canApproveCosts ? (ownCostActionable(r) ? (
                <span onClick={(e: any) => e.stopPropagation()} className="flex items-center gap-1">
                  <Btn small kind="ghost" onClick={() => router.push(`/costs?edit=${r.id}`)}>Edit</Btn>
                  <Btn small kind="danger" onClick={() => own.remove(r)}>Delete</Btn>
                </span>
              ) : r.is_mine ? <span className="text-xs text-gray-500">Paid - locked</span> : null) : (
                <span onClick={(e: any) => e.stopPropagation()} className="flex items-center gap-1">
                  {/* QA-2499 (checker, cycle 1 FAIL): this read `${BASE_PATH}/costs?edit=...` and was the ONLY
                      router.push in the app carrying that prefix - every other one passes a plain path,
                      because Next applies basePath itself. So the button rendered perfectly and navigated
                      to /erp/erp/costs, a bare 404, which means the ?edit= deep-link handler -305 added to
                      /costs HAD NEVER ONCE EXECUTED. Nothing at the API level could see this: the route,
                      the rights check and the handler are all correct and all reachable by URL. Only a
                      browser pressing the button finds it, which is exactly what the checker did. */}
                  <Btn small kind="ghost" onClick={() => router.push(`/costs?edit=${r.id}`)}>Edit</Btn>
                  <Btn small kind="danger" onClick={() => removeEntry(r)}>Delete</Btn>
                </span>
              ),
            }] : []),
          ]} />
      </Section>
    </div>
  );
}

// QA-1977 5B (Umesh, 2026-10-06): *"jisne approve kra hai uske alawa remaining 2 mai se koi bhi approve
// krr lee"*. A new cost head is signed off by ANY holder of the finance approve right except whoever
// added it. The Approvals tab lives under /admin, which is Admin-only, so a holder who is not an
// Admin had nowhere to do it - this panel is that place, on the screen their right already opens.
// It lists head sign-offs only (the API returns nothing else to a reader without the queue right,
// and this filters to the same shape for one who has it), and offers no buttons on your own head.
function HeadApprovals() {
  const { data: session } = useSession();
  const me = String((session?.user as any)?.id ?? "");
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await api("/api/approvals?status=Pending&kind=head-approval");
      setRows((r?.items ?? []).filter((x: any) => x.action === "costcategory.create" && ["head-approval", "cap-approval"].includes(x.payload?.kind) && ["Pending", "Applying"].includes(x.status)));
    } catch (e: any) { setErr(e.message); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const decide = async (r: any, decision: "Approved" | "Rejected") => {
    let note = "";
    if (decision === "Rejected") {
      const n = window.prompt("Why is this head being rejected? The person who added it will see this.");
      if (n === null) return;
      note = n.trim();
    }
    setBusy(String(r._id)); setErr("");
    try {
      // A head sign-off carries the limit the approver is looking at; the server refuses (and the list
      // reloads to the current limit) if its creator changed it meanwhile.
      const seen = decision === "Approved" && r.payload?.kind === "head-approval" ? { seen_cap: r.head_cap ? { amount: r.head_cap.amount, unit: r.head_cap.unit, min_billable: r.head_cap.min_billable, basis: r.head_cap.basis } : null } : {};
      await api(`/api/approvals/${r._id}`, { method: "POST", json: { decision, ...(note ? { note } : {}), ...seen } });
      await load();
    } catch (e: any) { setErr(e.message); await load(); }
    finally { setBusy(""); }
  };
  if (!rows || rows.length === 0) return err ? <ErrorBanner msg={err} /> : null;
  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3" data-head-approvals>
      <div>
        <h2 className="text-sm font-bold text-gray-800">New cost heads waiting for approval</h2>
        <p className="text-[11px] text-gray-500">Added from the cost form and already in use, marked not approved. Any finance approver except the person who added a head can sign it off.</p>
      </div>
      <ErrorBanner msg={err} />
      <ul className="divide-y divide-amber-100">
        {rows.map((r) => {
          const mine = me && String(r.initiator?._id ?? r.initiator ?? "") === me;
          return (
            <li key={String(r._id)} data-head-approval={String(r._id)} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-semibold text-gray-900">{r.payload?.name ?? "(unnamed head)"}</span>
                {r.payload?.kind === "head-approval" && r.head_cap && (
                  <span className="block text-xs text-gray-700" data-head-cap>
                    {r.head_cap.amount === null && !r.head_cap.basis ? "No pre-approved limit" : `Pre-approved limit: ${r.head_cap.label}`}
                  </span>
                )}
                {r.payload?.kind === "cap-approval" && <span className="ml-2 text-xs text-amber-800">Policy change — existing cap remains effective until approval</span>}
                {r.payload?.kind === "cap-approval" && r.payload?.proposed && <span className="block text-xs text-gray-700">{r.payload.expected?.pre_approved ? "Enabled" : "Disabled"} → {r.payload.proposed.pre_approved ? "Enabled" : "Disabled"}; cap {r.payload.expected?.pre_approved_amount == null ? "None" : `₹${Number(r.payload.expected.pre_approved_amount).toLocaleString("en-IN")}`} → {r.payload.proposed.pre_approved_amount == null ? "None" : `₹${Number(r.payload.proposed.pre_approved_amount).toLocaleString("en-IN")}`}; {r.payload.proposed.pre_approved_unit ?? "Fixed amount"}; basis: {r.payload.proposed.pre_approved_basis ?? "None"}; minimum billable: {r.payload.proposed.pre_approved_min_billable ?? "None"}</span>}
                <span className="ml-2 text-[11px] text-gray-500">added by {r.initiator?.name ?? "someone"}{r.createdAt ? `, ${fmtDT(r.createdAt)}` : ""}</span>
              </span>
              {mine ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-gray-500">You added this head - another finance approver must sign it off.</span>
                  {/* approval-withdraw: only while the request is still Pending (an Applying claim is in flight and cannot be taken back). */}
                  {r.status === "Pending" && (
                    <WithdrawRequestButton what={r.payload?.name} onDismiss={() => load()} onWithdraw={async (reason) => {
                      await api(`/api/approvals/${r._id}`, { method: "PATCH", json: { action: "withdraw", ...(reason ? { reason } : {}) } });
                      await load();
                    }} />
                  )}
                </span>
              ) : (
                <span className="flex gap-1">
                  <Btn small onClick={() => decide(r, "Approved")} disabled={busy === String(r._id)}>Approve</Btn>
                  <Btn small kind="danger" onClick={() => decide(r, "Rejected")} disabled={busy === String(r._id)}>Reject</Btn>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <h2 className="text-sm font-bold text-gray-800">{title}</h2>
        {hint && <p className="text-[11px] text-gray-400">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
