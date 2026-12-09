"use client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, fmtDate, fmtDT } from "@/lib/client";
import { BASE_PATH } from "@/lib/base-path";
import { Btn, DataTable, Drawer, ErrorBanner } from "@/components/ui";
import { usePerms } from "@/components/shell";

// QA-398 — the high-level report. Karunn sir, 18:51: "aapki ek ye high level aur doosra batch
// planning — bas in do mein saara kaam nikal jaata hai, teesri cheez ki zaroorat hi nahi."
//
// ONE table, not two. His own workbook carries two pivots, approved and not-approved, and that was
// read as the requirement for a while — it is not. At 17:09 he says "total itne hain, USME SE
// approved itne hain": Approved is a COLUMN, so both readings sit in one place. At 18:00 he gives
// the reason — "badhaate jaate hain report, aur jo end user hai woh phir FED UP ho jaata hai." Two
// pivots are what a spreadsheet can do, not what he asked for.
export default function ReportsPage() {
  return <Suspense><ReportsInner /></Suspense>;
}

function ReportsInner() {
  // QA-1074: `?drill=<measure>` is the open panel, so a tile someone opened can be sent to
  // somebody else and the back button means what it looks like it means. Same idiom as
  // candidates/page.tsx:28 — a deep link the page reads, not a piece of component state nobody
  // outside this tab can reach.
  const sp = useSearchParams();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // -253: the duplicate-warning the batch PATCH door already returns (govtBatchIdConflict,
  // rules.ts) when an inline Batch ID edit collides with another batch — same words, same door,
  // just surfaced on this screen instead of the batch page.
  const [batchIdWarn, setBatchIdWarn] = useState("");
  // QA-532 (REQ-365e second half; Karunn sir 16:53: "aur ek ULTA - ki main program ki dekhna
  // chahun, ki khaali Solar Panel... ACROSS ALL LOCATIONS target itna tha"). The location-first
  // table is the default; this flips which axis is the row and which is the column, reading the
  // exact same underlying figures the other way round — not a second report.
  const [orientation, setOrientation] = useState<"location" | "program">("location");

  // QA-1074 — the fetch is NAMED because Refresh needs it too. Umesh read "Passed 26" off this
  // screen and reported it as an under-count; it was measured that 53 Pass results exist and the
  // report drops none of them — 27 of them were entered AFTER the tab he was looking at had
  // loaded. The page fetched once on mount and never said when. A screen that cannot be refreshed
  // and does not date itself is a screen that will be quoted as today's truth tomorrow.
  const load = useCallback((o: "location" | "program") => {
    setBusy(true);
    return api(`/api/reports/rollup${o === "program" ? "?orientation=program" : ""}`)
      .then((d) => setData(d))
      .catch((e) => setError(String(e?.message ?? e)))
      .finally(() => { setLoading(false); setBusy(false); });
  }, []);
  useEffect(() => { void load(orientation); }, [load, orientation]);

  // mtg-b1 (R1a): the "Recently approved" strip. Its own fetch so a failure here never blanks the
  // report; the window, the verdict and the grouping all come from the server (recentlyApprovedTargets
  // in rules.ts) - this screen counts nothing.
  const [recentDays, setRecentDays] = useState(7);
  const [recent, setRecent] = useState<any>(null);
  const [recentErr, setRecentErr] = useState("");
  useEffect(() => {
    let live = true;
    setRecentErr(""); setRecent(null);
    api(`/api/reports/recently-approved?days=${recentDays}`)
      .then((d) => { if (live) setRecent(d); })
      .catch((e) => { if (live) setRecentErr(String(e?.message ?? e)); });
    return () => { live = false; };
  }, [recentDays]);

  const roles: string[] = data?.roles ?? [];
  const s = data?.sources;
  const g = data?.sync_gap;
  // The measure vocabulary arrives from the server (REPORT_LABELS in rules.ts) rather than being
  // typed here a second time — the tiles, the table headers and the Excel info tab all have to say
  // the same words, and this file cannot import rules.ts. Object key order IS the display order.
  const L: Record<string, any> = data?.labels ?? {};
  const measures = Object.keys(L);
  const drill = sp.get("drill") ?? "";
  const openDrill = (k: string) => router.push(`/reports?drill=${encodeURIComponent(k)}`, { scroll: false });
  const closeDrill = () => router.push("/reports", { scroll: false });

  // Five figures under each job role, then a Grand Total group — the shape Manish sir picked from
  // the two he was shown ("yahi wala better hai na?").
  const num = (v: number) => (v ? v.toLocaleString("en-IN") : <span className="text-gray-300">·</span>);
  // QA-524: the total row, per job role, the way his own pivot has it. Summed over the rows the
  // table is CURRENTLY showing — a total that ignored the filter would describe something the
  // reader is not looking at, which is worse than no total at all.
  const sumOf = (rs: any[], pick: (r: any) => number) => <b>{num(rs.reduce((a, r) => a + (pick(r) || 0), 0))}</b>;
  const roleTotal = (role: string, k: string) => (rs: any[]) => sumOf(rs, (r) => r.cells?.[role]?.[k] ?? 0);
  const grandTotal = (k: string) => (rs: any[]) => sumOf(rs, (r) => r.total?.[k] ?? 0);
  // The WORD comes from centreVerdict() in rules.ts, which the Excel export reads too - a screen and
  // its download must not be able to disagree about what a centre's status is. Only the colours and
  // the tooltip live here, because those are presentation and the file has no use for them.
  const VCLS: Record<string, { cls: string; title: string }> = {
    "Approved": { cls: "bg-green-100 text-green-800", title: "Every job role at this centre reads Approved on the client sheet" },
    "Not approved": { cls: "bg-red-100 text-red-800", title: "Every job role at this centre is marked Unapproved on the client sheet" },
    "No verdict yet": { cls: "bg-gray-200 text-gray-700", title: "The client sheet has not filled in TC Status for any job role here. Nobody has refused this centre - nobody has approved it either." },
  };
  const verdictOf = (r: any = {}) => {
    const label = r?.verdict ?? "";
    if (!label) return { label: "", cls: "", title: "" };
    const known = VCLS[label];
    const c = r.total ?? {};
    return known ? { label, ...known } : {
      label, cls: "bg-amber-100 text-amber-800",
      // QA-762 (CEO, on this screen): "jab approved dekh rahe ho to approved SAARE programme aane
      // chahiye usme." A centre like this one HAS approved targets — they are the `approved` figure
      // right here — but its Status word is "Mixed", so filtering Status = Approved drops the whole
      // row AND the approved targets inside it. The seven Mixed centres carry the largest targets
      // (Madihan 1,090, Mirzapur 1,045, Khurja 910), which is why the loss is so visible. The tile
      // is the control that answers his question — it opens the rows its own figure was summed
      // from, Mixed centres included — so the chip now says so instead of leaving him to discover
      // that the obvious control answers a different question.
      title: `Approved ${c.approved}, not approved ${c.not_approved}, no verdict ${c.unknown}, of ${c.target}. `
        + `The Status filter matches this whole word, so filtering "Approved" hides this centre along with its ${c.approved} approved. `
        + `To see every approved target, click the Approved tile above instead.`,
    };
  };
  const columns: any[] = [
    {
      // "Batch Location" is Umesh's own wording (2026-08-21), and it is the better name: the row is
      // a place where batches run, not an institution in the abstract. filterable:true so the funnel
      // is always offered rather than appearing only while there are 25 or fewer distinct centres -
      // this list grows, and a filter that vanishes as the data grows is a filter you cannot rely on.
      // QA-532: `r.location` carries a programme's identity when flipped (rules.ts reuses the same
      // field rather than a parallel type) - the label follows so the header still names what the
      // row actually is.
      key: "name", label: "Batch Location", minWidth: 260, sortable: true, filterable: true,
      total: (rs: any[]) => <span className="whitespace-nowrap">{orientation === "program" ? "All programmes" : "All centres"} <span className="font-normal text-gray-400">({rs.length})</span></span>,
      sortValue: (r: any) => r.location.name,
      filterText: (r: any) => r.location.name,
      render: (r: any) => (
        <span className="font-medium">
          {r.location.name}
          {r.breaks?.length > 0 && (
            // criterion 3: a row that cannot be true says so, here, instead of being rendered
            // straight-faced. Hiding it would teach people to distrust the whole table.
            <span className="ml-2 cursor-help rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
              title={r.breaks.join("\n")}>check</span>
          )}
        </span>
      ),
    },
  ];
  if (orientation === "program") columns[0].label = "Programme";
  // QA-542 / QA-554 (-176) — the verdict as a COLUMN, not only a chip. Umesh: "bas centre pr label
  // show krne se kuch nhi hoga naa… ya ek status wala column de de aur uss column mai status daal
  // dena." He is right and the -175 trade was wrong: I saved table width and gave up the one thing
  // a person wants to do with the answer, which is FILTER BY IT. A chip cannot be filtered, cannot
  // be sorted, and does not leave the screen as a value.
  //
  // A checker reached the same place from the other side (QA-554): 7 of the 20 live centres read
  // "mixed", and those seven carry the LARGEST targets — Madihan 1,090, Mirzapur 1,045, Khurja 910.
  // For them the chip alone says nothing useful; the column and its filter are how you get from
  // "mixed" to which rows to look at.
  columns.push({
    key: "verdict", label: "Status", minWidth: 132, sortable: true, filterable: true,
    sortValue: (r: any) => verdictOf(r).label,
    filterText: (r: any) => verdictOf(r).label,
    // QA-762: this funnel matches the centre's WHOLE word, so "Approved" means "every job role here
    // is approved" and not "show me the approved". Saying that in the header is the cheapest half of
    // the fix; the expensive half — making the funnel match the verdicts INSIDE a centre — changes
    // what a filter means on the screen the CEO reads, and is his call, not the maker's.
    hint: "The centre's overall verdict. Filtering here matches the whole word: \"Approved\" means every job role at that centre is approved, so centres reading Mixed drop out even though they hold approved targets. To see every approved target, click the Approved tile.",
    render: (r: any) => { const v = verdictOf(r); return v.label ? <span className={"rounded px-1.5 py-0.5 text-[11px] font-semibold " + v.cls} title={v.title}>{v.label}</span> : null; },
    // QA-762: the tile said 7,315 and this footer said 4,110 two inches below it, with nothing on
    // the screen explaining the gap — which reads as a broken report rather than as a filter doing
    // its job. QA-524 already decided the footer follows the filter ("a total that ignored the
    // filter would describe something the reader is not looking at"); the tiles never got that
    // sentence applied to them and still show the unfiltered totals. Rather than quietly moving the
    // tiles — which would make the screen agree with a filter that is answering the wrong question —
    // the footer now names the gap while it exists.
    total: (rs: any[]) => {
      const all = data?.rows?.length ?? rs.length;
      if (rs.length === all) return <span className="text-xs font-normal text-gray-500">{rs.length} shown</span>;
      return (
        <span className="whitespace-nowrap text-xs font-normal text-amber-700"
          title={`A filter is on. The figures in this row are summed over the ${rs.length} centres you can see; the tiles at the top of the page still count all ${all}. That is why the two disagree.`}>
          {rs.length} of {all} — tiles still count all {all}
        </span>
      );
    },
  });
  for (const role of roles) {
    columns.push(
      { key: `${role}|t`, group: role, label: "Target", minWidth: 94, sortable: true, sortValue: (r: any) => r.cells[role]?.target ?? 0, render: (r: any) => num(r.cells[role]?.target ?? 0), total: roleTotal(role, "target") },
      { key: `${role}|a`, group: role, label: "Approved", minWidth: 112, sortable: true, sortValue: (r: any) => r.cells[role]?.approved ?? 0, render: (r: any) => num(r.cells[role]?.approved ?? 0), total: roleTotal(role, "approved") },
      { key: `${role}|m`, group: role, label: "Mobilised", minWidth: 114, sortable: true, sortValue: (r: any) => r.cells[role]?.mobilised ?? 0, render: (r: any) => num(r.cells[role]?.mobilised ?? 0), total: roleTotal(role, "mobilised") },
      { key: `${role}|i`, group: role, label: "In training", minWidth: 122, sortable: true, sortValue: (r: any) => r.cells[role]?.in_training ?? 0, render: (r: any) => num(r.cells[role]?.in_training ?? 0), total: roleTotal(role, "in_training") },
      { key: `${role}|c`, group: role, label: "Passed", minWidth: 94, sortable: true, sortValue: (r: any) => r.cells[role]?.certified ?? 0, render: (r: any) => num(r.cells[role]?.certified ?? 0), total: roleTotal(role, "certified") },
    );
  }
  columns.push(
    { key: "gt", group: "Grand Total", label: "Target", minWidth: 96, sortable: true, sortValue: (r: any) => r.total.target, render: (r: any) => <b>{num(r.total.target)}</b>, total: grandTotal("target") },
    { key: "ga", group: "Grand Total", label: "Approved", minWidth: 114, sortable: true, sortValue: (r: any) => r.total.approved, render: (r: any) => <b>{num(r.total.approved)}</b>, total: grandTotal("approved") },
    // QA-527: the two columns that make Target readable. They sit in the Grand Total group ONLY -
    // adding them under every job role would widen the table by 40% to answer a question that is
    // asked of the centre, not of the cell. The per-role split IS in the Excel export, which is
    // where the pivoting happens and where width costs nothing.
    { key: "gn", group: "Grand Total", label: "Not approved", minWidth: 140, sortable: true, sortValue: (r: any) => r.total.not_approved, render: (r: any) => num(r.total.not_approved), total: grandTotal("not_approved") },
    // QA-1074: "No verdict" -> "Pending", with the old name in the header's hint. Umesh renamed the
    // TILE to "Pending Target" and left the column to me: "column mai info button daal de ya 2 naam
    // daal de with | or /". The short word fits the header; the sentence fits the tooltip. The
    // literal is a FALLBACK for the first paint only — the word itself is the server's
    // (REPORT_LABELS), so the tile, this header and the Excel info tab cannot drift apart.
    { key: "gu", group: "Grand Total", label: L.unknown?.short ?? "Pending", hint: L.unknown?.was, minWidth: 122, sortable: true, sortValue: (r: any) => r.total.unknown, render: (r: any) => num(r.total.unknown), total: grandTotal("unknown") },
    // REQ-365f. The CEO reads a blank TC Status as a refusal; this report deliberately does not
    // (QA-527/528), and Umesh's settlement was "alag rakho, par jod kar bhi dikhao" - so the two
    // columns above stay exactly as they are and this one shows them added. It sits immediately
    // after them because it is read as their sum, not as a further independent count. Label and
    // hint come from the server (REPORT_LABELS) for the same reason `gu` does: the tile, this
    // header and the Excel info tab must say one thing. The literal is a first-paint fallback.
    { key: "gy", group: "Grand Total", label: L.not_yet_approved?.short ?? "Not approved yet", hint: L.not_yet_approved?.was, minWidth: 148, sortable: true, sortValue: (r: any) => r.total.not_yet_approved, render: (r: any) => num(r.total.not_yet_approved), total: grandTotal("not_yet_approved") },
    { key: "gm", group: "Grand Total", label: "Mobilised", minWidth: 116, sortable: true, sortValue: (r: any) => r.total.mobilised, render: (r: any) => <b>{num(r.total.mobilised)}</b>, total: grandTotal("mobilised") },
    { key: "gi", group: "Grand Total", label: "In training", minWidth: 124, sortable: true, sortValue: (r: any) => r.total.in_training, render: (r: any) => <b>{num(r.total.in_training)}</b>, total: grandTotal("in_training") },
    { key: "gc", group: "Grand Total", label: "Passed", minWidth: 96, sortable: true, sortValue: (r: any) => r.total.certified, render: (r: any) => <b>{num(r.total.certified)}</b>, total: grandTotal("certified") },
  );

  const t = data?.total;
  // criterion 9 (17:15): "total 10000 the, approved kewal 5000; 5000 mein SE 3000 mobilise" — the
  // funnel nests inside Approved. A percentage of Total would flatter every centre with an
  // unapproved job role on its books.
  const pct = (n: number) => (t?.approved ? Math.round((n / t.approved) * 100) : 0);

  // QA-1074 — the drill panel's columns. Every measure is present, not just the one clicked: the
  // question a reader asks next is almost always "and how far did THAT row get", and a panel that
  // shows one number per row sends them back to the table to find out. The clicked measure is the
  // default sort, so the rows that built the tile are at the top.
  // -253 (QA-1288's own maker_note, quoting QA-246 "chaar jhoothi ginti"): a batch row's
  // target/approved/not_approved/unknown are hardcoded to 0 on the server because those measures
  // belong to the centre x role, never to one batch under it - printing that 0 as a plain number
  // reads as "this batch has zero target", a false measurement the client has been burned by
  // before. Dash it, and say why, instead of letting a batch row show four more zeroes.
  const drillNum = (k: string) => (r: any) => {
    if (r.batch && !L[k]?.batch_scoped) {
      return <span className="text-gray-300" title="This measure belongs to the centre × job role target, not to any one batch - it does not apply on a batch row.">—</span>;
    }
    return drill === k
      ? <b className="text-gray-900">{num(r[k] ?? 0)}</b>
      : num(r[k] ?? 0);
  };
  const measureCol = (k: string) => ({
    key: k, label: L[k]?.short ?? k, minWidth: k === "in_training" ? 124 : 112, sortable: true,
    hint: L[k]?.was || undefined,
    sortValue: (r: any) => r[k] ?? 0, render: drillNum(k),
    // The footer the whole panel exists for: this sum is the tile's number, arrived at from the
    // same array the tile was summed from.
    //
    // -256: on a batch-scoped drill the rows are batch rows ONLY (Umesh: "report mai location wise
    // batch wise aana chaiyee data"), and a batch row carries a hardcoded 0 for the four centre x
    // role measures - which `drillNum` above already dashes rather than printing as a number. Adding
    // those zeroes up would put a bold `0` under a column of dashes: the one figure on this panel
    // that measures nothing at all. Dash the footer for the same reason, in the same words.
    total: (rs: any[]) => (L[drill]?.batch_scoped && !L[k]?.batch_scoped
      ? <span className="text-gray-300" title="This measure belongs to the centre × job role target - every row below is a batch, so there is nothing here to add up.">—</span>
      : <b>{num(rs.reduce((a: number, r: any) => a + (r[k] || 0), 0))}</b>),
  });
  const drillColumns: any[] = [
    {
      key: "name", label: "Batch Location", minWidth: 240, sortable: true, filterable: true,
      sortValue: (r: any) => r.location.name, filterText: (r: any) => r.location.name,
      // The centre page is where TC Status per job role is actually edited, so the row links to the
      // place the reader would have to go anyway.
      render: (r: any) => <Link href={`/locations/${r.location._id}`} className="font-medium text-blue-700 hover:underline">{r.location.name}</Link>,
      total: (rs: any[]) => <span className="whitespace-nowrap">{rs.length} row{rs.length === 1 ? "" : "s"}</span>,
    },
    // -253 (Umesh, on the client's own OneDrive sheet): "location wise, batch wise analytics" —
    // right after Location, per his own ask. Only present when the drilled measure is one of the
    // three this report can actually attribute to a single batch (REPORT_LABELS.batch_scoped);
    // Target/Approved/Pending/Not-approved stay exactly as they were, no Batch ID column at all,
    // because those figures belong to the centre x role, not to any one batch under it.
    // Manish K, mail 2026-09-12 item 2: "Under Finance and Revenue & P&L, please add Batch Code as a
    // reporting/filtering parameter... to view the financial statistics batch-wise within each
    // location." The Batch ID column below is NOT that, and the difference is not cosmetic: it reads
    // `govt_batch_id`, the client's PORTAL id, while he asked for the BATCH CODE - the string he and
    // the centre actually say out loud (MUZ-CHAR-RPLHSL-SPIT-01). And the old column cannot tell
    // those batches apart: its filterText falls back to "(blank)" and its sortValue to "", so every
    // batch without a portal id collapses to ONE identical token. Filtering his way through it would
    // have looked like an answer while grouping them all together.
    //
    // QA-2524: this comment used to assert "THREE of the four Completed batches have no portal id",
    // a count I took from a peer in chat and that exists in no census on disk. It was retracted from
    // the public release note and left standing HERE and in finance/pnl - QA-2088's lesson word for
    // word: correcting an over-claim everywhere you can SEE it does not correct the copy you forgot
    // you had written. The sentence now rests on a code fact any checker can re-derive instead.
    //
    // No API work: reportRollup (rules.ts) already emits batch as { _id, code, govt_batch_id, status },
    // so the code was on the wire the whole time and only the column was missing. Both columns stay -
    // the portal id is still the one SIDH wants and BatchIdCell is where it is typed in.
    ...(L[drill]?.batch_scoped ? [{
      key: "batch_code", label: "Batch Code", minWidth: 200, sortable: true, filterable: true,
      hint: "The batch's own code - the one the centre and the client use in conversation. Filter or sort by it to read one batch's revenue, cost and margin.",
      sortValue: (r: any) => r.batch?.code ?? "",
      filterText: (r: any) => r.batch?.code ?? "(no batch)",
      render: (r: any) => r.batch
        ? <Link href={`/batches/${r.batch._id}`} className="font-medium text-blue-700 hover:underline">{r.batch.code}</Link>
        : <span className="text-[11px] text-gray-400">no batch</span>,
    }] : []),
    ...(L[drill]?.batch_scoped ? [{
      key: "batch_id", label: "Batch ID", minWidth: 170, sortable: true, filterable: true,
      hint: "The client's own portal/scheme Batch ID for this batch. Blank ones can be typed in right here.",
      sortValue: (r: any) => r.batch?.govt_batch_id ?? "",
      filterText: (r: any) => r.batch?.govt_batch_id ?? "(blank)",
      // The second arm is unreachable since -256 (a batch-scoped drill carries batch rows only) and
      // is kept as a fallback that SAYS what it means rather than printing a dot nobody can read.
      render: (r: any) => r.batch
        ? <BatchIdCell row={r} onSaved={(w?: string) => { setBatchIdWarn(w ?? ""); void load(orientation); }} />
        : <span className="text-[11px] text-gray-400">no batch</span>,
    }] : []),
    { key: "role", label: "Job role", minWidth: 190, sortable: true, filterable: true, sortValue: (r: any) => r.role, filterText: (r: any) => r.role, render: (r: any) => <span>{r.role}</span> },
    // THE CLICKED MEASURE SITS HERE, third, before anything else — a browser screenshot is what
    // asked for it. With the seven measures all after the two status columns, opening a tile put
    // that tile's own column off the right edge of the drawer behind a horizontal scroll: the panel
    // opened on everything except the number the person had just clicked on. The other six stay
    // below, in their usual order, so the row can still be read across.
    ...(measures.includes(drill) ? [measureCol(drill)] : []),
    {
      // The two TC Statuses side by side — this pairing IS the finding. One of them is counted and
      // the other is not, they carry the same name, and until they were printed together nobody
      // could see a centre reading "Approved" over a blank row.
      key: "row_status", label: "TC Status", minWidth: 132, sortable: true, filterable: true,
      hint: "The TC Status on THIS (centre × job role) row — the one every figure in this report counts.",
      sortValue: (r: any) => r.row_status || "", filterText: (r: any) => r.row_status || "(blank)",
      render: (r: any) => r.row_status
        ? <span>{r.row_status}</span>
        : <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[11px] font-semibold text-gray-700">blank</span>,
    },
    {
      key: "centre_status", label: "Centre record", minWidth: 148, sortable: true, filterable: true,
      hint: "The TC Status written on the CENTRE itself. This report does not count it. When it disagrees with the row beside it, the client's answer has not reached the field that is counted.",
      sortValue: (r: any) => r.centre_status || "", filterText: (r: any) => r.centre_status || "(blank)",
      render: (r: any) => {
        const disagrees = (r.centre_status || "").trim().toLowerCase() !== (r.row_status || "").trim().toLowerCase();
        return r.centre_status
          ? <span className={disagrees ? "rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800" : ""}
              title={disagrees ? "The centre says this, its job-role row says something else. Only the row is counted." : undefined}>{r.centre_status}</span>
          : <span className="text-gray-300">·</span>;
      },
    },
    // The remaining six, in REPORT_LABELS order. The clicked one is filtered out because it is
    // already third — a column key appearing twice would collide in the table's saved column
    // choice, which is keyed by `key`.
    ...measures.filter((k) => k !== drill).map(measureCol),
  ];

  // -253: which rows the drill shows changes shape ONLY for the three batch-scoped measures.
  // Everything else is untouched — same filter, same rows, same numbers as before this unit.
  const detailAll: any[] = data?.detail ?? [];
  const batchDrill = !!L[drill]?.batch_scoped;
  // -256 (Umesh, on his own screenshot): "agar batch bnn hi nhi skta tho vo batch successfull wali
  // report mai aayega bhi nhi naa. report mai location wise batch wise aana chaiyee data. vo hi
  // correct way hogaa."
  //
  // -253 kept a centre x job-role placeholder row for centres with no batches yet, so that they
  // would not "silently vanish" from the drill. What that actually produced was a row in a BATCH
  // report with no batch on it: nothing to identify it by, nothing to type a Batch ID into (it
  // rendered a bare `·`, which is what he asked about), and a hardcoded 0 for the very measure being
  // drilled. On a batch-scoped drill the unit is the batch, full stop.
  //
  // NO ARITHMETIC MOVES. Those placeholder rows are built with mobilised/in_training/certified
  // hardcoded to 0 (rules.ts, the `batch: null` push), so the footer and the tile are still the same
  // number and `sum(detail[k]) === total[k]` is a server-side invariant this does not touch. The
  // centres have not gone anywhere either - the table BEHIND this drawer is centre x job role by
  // construction, which is where a centre holding a target and no batches is meant to be read. The
  // footnote below names how many were left out, so the exclusion is visible rather than silent.
  const centreRowsHidden = batchDrill ? detailAll.filter((d) => !d.batch).length : 0;
  const drillRows = batchDrill
    ? detailAll.filter((d) => d.batch)
    : detailAll.filter((d) => Number(d?.[drill] ?? 0) !== 0);

  return (
    <div className="space-y-4">
      {/* QA-1832. The CEO's verdict on everything that had been built for him was that it was all
          cost: *"कॉस्ट से बिजनेस नहीं चलता।"* His own first question is three counts and four
          blocker categories, so they sit ABOVE the target table rather than behind a tab — the
          thing he asked for first should not need a click to find. */}
      <KpiPanel />
      <CertTrackPanel />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Reports</h1>
          <p className="text-sm text-gray-500">
            {orientation === "program"
              ? "Every job role, every centre — pick one programme and read its target across every location."
              : "Every centre, every job role — target, approval, and how far each one has actually got."}
          </p>
        </div>
        <span className="flex items-center gap-2">
          {/* QA-532: "aur ek ULTA" — the same figures, read the other way round. Two buttons rather
              than a dropdown: this is a binary flip (which axis is the row), not a picker among
              many options, and a toggle answers "which one am I looking at right now" without a
              click to find out. */}
          <span className="flex overflow-hidden rounded-lg border border-gray-300 text-xs">
            <button type="button" disabled={busy}
              className={`px-2.5 py-1.5 font-medium ${orientation === "location" ? "bg-blue-600 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
              onClick={() => setOrientation("location")}>By Location</button>
            <button type="button" disabled={busy}
              className={`border-l border-gray-300 px-2.5 py-1.5 font-medium ${orientation === "program" ? "bg-blue-600 text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
              onClick={() => setOrientation("program")}>By Programme</button>
          </span>
          {/* QA-1074 — WHEN this was counted, beside the figures it counted. Not decoration: the
              "Passed is under-counting" report that started this work was a tab that had been open
              since before 27 results were entered, and nothing on the screen could have told
              anybody that. A figure without its timestamp is a claim about right now that was true
              at some other time. */}
          {data?.measured_at && (
            <span className="text-[11px] leading-4 text-gray-400" title={`Counted at ${fmtDT(data.measured_at)}. Nothing on this screen updates on its own — press Refresh to count again.`}>
              Measured {fmtDT(data.measured_at)}
            </span>
          )}
          <Btn kind="ghost" small disabled={busy} onClick={() => void load(orientation)}>{busy ? "Refreshing…" : "Refresh"}</Btn>
          <Btn kind="ghost" onClick={() => { window.location.href = `${BASE_PATH}/api/reports/rollup/export`; }}>Download Excel</Btn>
        </span>
      </div>
      <ErrorBanner msg={error} onDismiss={() => setError("")} />

      <section className="rounded-xl border border-gray-100 bg-white px-4 py-3" data-testid="recent-approved">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">Recently approved</h2>
          <label className="flex items-center gap-1 text-xs text-gray-500">
            in the last
            <select className="rounded border border-gray-200 px-1 py-0.5 text-xs text-gray-700" data-testid="recent-days"
              value={recentDays} onChange={(e) => setRecentDays(Number(e.target.value))}>
              {[7, 14, 30].map((n) => <option key={n} value={n}>{n} days</option>)}
            </select>
          </label>
        </div>
        {recentErr && <p className="mt-1 text-xs text-red-700">{recentErr}</p>}
        {!recent && !recentErr && <p className="mt-1 text-xs text-gray-400">Loading…</p>}
        {recent && recent.rows.length === 0 && (
          <p className="mt-1 text-xs text-gray-500" data-testid="recent-empty">No centre and job role was approved in the last {recent.days} days.</p>
        )}
        {recent && recent.rows.length > 0 && (
          <>
            <p className="mt-1 text-xs text-gray-500" data-testid="recent-total">
              {recent.total.count} approval{recent.total.count === 1 ? "" : "s"} · {recent.total.seats.toLocaleString("en-IN")} seats · {recent.total.rows} centre and job role{recent.total.rows === 1 ? "" : "s"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {recent.rows.map((r: any) => (
                <div key={`${r.location._id}|${r.job_role}`} className="rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs" data-testid="recent-row">
                  <div className="font-medium text-gray-900">{r.location.name} <span className="text-gray-500">· {r.job_role}</span></div>
                  <div className="text-gray-600"><b className="tabular-nums" data-testid="recent-count">{r.count}</b> approved · {r.seats.toLocaleString("en-IN")} seats · {fmtDate(r.last_approved_at)}</div>
                </div>
              ))}
            </div>
          </>
        )}
        {recent && recent.undated_approved > 0 && (
          <p className="mt-2 text-[11px] text-gray-400">
            {recent.undated_approved} other approved row{recent.undated_approved === 1 ? " has" : "s have"} no approval date recorded (decided before dates were kept), so {recent.undated_approved === 1 ? "it is" : "they are"} not shown here.
          </p>
        )}
      </section>

      {t && (
        <div className="flex flex-wrap gap-3">
          {measures
            // QA-1074 (Umesh, 24/08): "remove the not approved card as it is 0 only." Hidden while
            // it is zero, and back the moment it is not — asked and answered directly, because
            // deleting it outright has a delayed cost: the day the client marks one row Unapproved,
            // Total stops equalling Approved + Pending and the screen offers no reason why. Nothing
            // is lost while it is hidden; the Grand Total column and the Excel file both keep it.
            .filter((k) => k !== "not_approved" || (t.not_approved ?? 0) > 0)
            .map((k) => {
              // QA-566 (-180) - EVERY tile names its source, and that is REQ-367's actual demand:
              // each figure says WHICH of the sources it came from. Before this, four tiles said
              // "Client sheet" and three said "3% of approved" - a denominator, not a source. So
              // when -178 folded the definitions into a card, the client's four numbers kept their
              // attribution on screen and OUR three lost theirs. A checker measured it: with the
              // card closed, "Client sheet" renders and "Our records" renders nowhere.
              //
              // The label and the tag now arrive from the server (REPORT_LABELS) instead of being
              // typed here: the tile, the table header and the Excel info tab have to say the same
              // words, and only one of those three can import rules.ts.
              const meta = L[k] ?? {};
              const value = Number(t[k] ?? 0);
              const sub = meta.of_approved ? `${meta.tag} · ${pct(value)}% of approved` : meta.tag;
              const red = k === "not_approved";
              return (
                // QA-1074 - a tile is a BUTTON now. Umesh: "yeh total targets me main click karoon
                // to woh mujhe 12,090 waali rows par le jaaye na? This is the way you see how the
                // data is occurring." It opens the rows this very figure was summed from - not a
                // filtered list somewhere else that would answer a slightly different question.
                <button key={k} type="button" onClick={() => openDrill(k)}
                  title={`Open the ${meta.label} rows — ${s?.[k] ?? ""}`}
                  className={"min-w-[140px] flex-1 rounded-xl border bg-white px-4 py-3 text-left transition-all hover:border-blue-300 hover:shadow-md "
                    + (red ? "border-red-200" : "border-gray-100")}>
                  <div className={"text-[11px] uppercase tracking-wider " + (red ? "text-red-500" : "text-gray-400")}>{meta.label}</div>
                  <div className={"text-2xl font-semibold " + (red ? "text-red-700" : "")}>{value.toLocaleString("en-IN")}</div>
                  <div className="text-[11px] text-gray-500">{sub}</div>
                  <div className="mt-0.5 text-[11px] font-medium text-blue-600">See the rows →</div>
                </button>
              );
            })}
        </div>
      )}

      {s && (
        // QA-564 (-178) — Umesh: "ye definations wala dropdown type card hoga." It used to sit open
        // permanently: seven definitions and a caveat, eight lines, pushing the table itself below
        // the fold on the one screen people came to read the table on.
        //
        // <details>/<summary> rather than a new component - the same disclosure card this codebase
        // already uses at admin/page.tsx:430 and govt-attendance/page.tsx:348.
        //
        // REQ-367 says these sources belong "on the screen, not in a footnote", and folding them
        // behind a click moves toward a footnote. So the split is deliberate: the DEFINITIONS go
        // inside, because they are reference you consult once; the WARNINGS stay outside and always
        // visible, because a line that stops a reader misunderstanding a number is worthless if the
        // reader has to know to go looking for it. The checker rules on whether that satisfies
        // REQ-367 - the maker does not edit the contract.
        <details className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-gray-500">
            Where these numbers come from
          </summary>
          {/* QA-1074: driven off the same label map the tiles use, so a definition can never end
              up filed under a name no tile carries — which is exactly what a hand-maintained list
              of seven <div>s does the first time one of the seven is renamed. */}
          <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-gray-600">
            {measures.map((k) => (<div key={k}><b>{L[k]?.label}</b> — {s[k]}</div>))}
          </div>
        </details>
      )}

      {/* The caveat is OUTSIDE the card on purpose - see the note above. It is the one line that
          changes how the figures beside it should be read.

          QA-1280 (checker, qa-573 cycle 2): `data-warning` is a SEMANTIC hook, and it exists because
          the only handle a test had on this line was `text-amber-800`. The checker changed that one
          class to `text-orange-800` - caveat still rendered, still visible, still outside the card -
          and the suite went red saying "the amber caveat is rendered at all... if this fails the
          assertions below are vacuous", which sends the next reader into rules.ts to find out why the
          caveat stopped being set. Nothing was wrong with rules.ts. That is QA-1243's disease
          (meaning expressed only as a colour) relocated into the block that guards REQ-367b. What
          this element IS - a warning that must stay outside any disclosure card and always visible -
          is now written down, and a restyle cannot take it away. */}
      {s?.caveat && (
        <p data-warning="caveat" className="px-1 text-[11px] font-medium leading-relaxed text-amber-800">{s.caveat}</p>
      )}

      {/* QA-552: a value the report does not recognise is NAMED, not quietly counted as blank.
          Empty today, and that is exactly why it has to be here - the row that grows a word like
          "Transferable" (Karunn sir's own word at 12:31) is the one nobody would go looking for. */}
      {data?.unrecognised_status?.length > 0 && (
        <div data-warning="unrecognised-status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <b>The client sheet has {data.unrecognised_status.length} status value(s) this report does not recognise.</b>{" "}
          They are counted under <b>{L.unknown?.label ?? "Pending Target"}</b> for now, because guessing what they mean would put words in the client&apos;s mouth:{" "}
          {data.unrecognised_status.map((u: any) => `"${u.value}" (${u.rows} row${u.rows === 1 ? "" : "s"})`).join(" · ")}
        </div>
      )}

      {/* QA-1074 (Umesh, 24/08): "kuch aisa notify ho sakta hai ki sheet ka kuch data hai jiski
          wajah se mismatch ho raha hai… action lengee toh data update ho jayega naa report ka."
          Three separate facts, each with its own sentence, because they have three different
          answers — and the count of changes that CAN move these figures is measured through
          sync.ts's own targetRowField(), never guessed from how many are sitting in the inbox.
          Measured on production the day this was written: 20 Open, and NONE of them can move a
          number here (19 TC passwords and one centre-level tc_status). Saying "20 pending changes
          affect this report" would have been false on day one, so the screen is allowed to say
          zero, out loud. */}
      {g && (g.open_total > 0 || g.verdict_not_on_row?.rows > 0 || g.target_recon || (g.last_status && g.last_status !== "OK")) && (
        <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
          {g.open_affecting > 0 ? (
            <div>
              <b>{g.open_affecting} change{g.open_affecting === 1 ? "" : "s"} waiting in the Sync inbox would change these figures.</b>{" "}
              Until they are actioned, this report is showing what the ERP holds, not what the client&apos;s sheet now says.{" "}
              <Link href="/sync" className="font-medium underline">Review them →</Link>
            </div>
          ) : g.open_total > 0 && (
            <div>
              {g.open_total} change{g.open_total === 1 ? "" : "s"} are waiting in the Sync inbox, and <b>none of them can change a figure on this page</b> —
              they touch fields no count here reads.{" "}
              <Link href="/sync" className="font-medium underline">Open the Sync inbox →</Link>
            </div>
          )}
          {g.verdict_not_on_row?.rows > 0 && (
            // The one that is genuinely invisible without being said. sync.ts:89-97 has documented
            // it since -100: tc_status exists on the CENTRE and on the (centre x job role) ROW, and
            // only the row is counted here. A sheet can therefore approve a centre and leave this
            // report unmoved, which reads from the outside as the report being wrong.
            // Written as two whole sentences rather than one stitched from fragments: a browser
            // screenshot caught "1 … row carrying 60 of target HAVE no TC Status", because the
            // pluralisation covered the noun and not the verb. Half-pluralised copy is the kind of
            // thing that only ever shows up on the one dataset where the count is 1.
            <div>
              {g.verdict_not_on_row.rows === 1 ? (
                <>
                  <b>1 (centre × job role) row, carrying {g.verdict_not_on_row.target.toLocaleString("en-IN")} of target,</b>{" "}
                  has no TC Status of its own while its centre record already carries one.
                </>
              ) : (
                <>
                  <b>{g.verdict_not_on_row.rows} (centre × job role) rows, carrying {g.verdict_not_on_row.target.toLocaleString("en-IN")} of target,</b>{" "}
                  have no TC Status of their own while their centre records already carry one.
                </>
              )}{" "}
              The client&apos;s verdict has not reached the field this report counts, so that target sits in {L.unknown?.label ?? "Pending Target"}.{" "}
              <button type="button" className="font-medium underline" onClick={() => openDrill("unknown")}>See which rows →</button>
            </div>
          )}
          {/* QA-1263 (client call 25/08): "sheet me isko boliye 12398, yaha pe 12,090 hai, kis aadhar
              pe hai? Aur sath me yeh bhi match kara lijiyega total." Until now nothing in the product
              subtracted the client's own total from this one, so the question had no answer on any
              screen. The books are kept by the SYNC, at the moment each row is read or refused, and
              printed here verbatim — deriving them from the prose above would be QA-805 again.
              `unexplained` is always shown when it is non-zero, and that is the honest half: it is
              whatever the named reasons do NOT account for, so this block can never claim to have
              explained more of the gap than it has. */}
          {g.target_recon && (
            <div>
              <b>The client sheet totals {g.target_recon.sheet_total.toLocaleString("en-IN")}</b> across{" "}
              {g.target_recon.sheet_rows.toLocaleString("en-IN")} rows;{" "}
              <b>this report counts {g.target_recon.erp_total.toLocaleString("en-IN")}</b>.
              {g.target_recon.sheet_total !== g.target_recon.erp_total && (
                <> The difference is <b>{Math.abs(g.target_recon.sheet_total - g.target_recon.erp_total).toLocaleString("en-IN")}</b>.</>
              )}
              {g.target_recon.skipped.length > 0 && (
                <ul className="mt-1 ml-4 list-disc">
                  {g.target_recon.skipped.map((s: any) => (
                    <li key={s.reason}>
                      <b>{s.target.toLocaleString("en-IN")}</b> of target on {s.rows} row{s.rows === 1 ? "" : "s"} — {s.reason}
                    </li>
                  ))}
                </ul>
              )}
              {g.target_recon.unexplained !== 0 && (
                <div className="mt-1">
                  <b>{Math.abs(g.target_recon.unexplained).toLocaleString("en-IN")} is not accounted for by any reason above.</b>{" "}
                  The sheet read cannot explain it, so it is shown rather than hidden inside another figure.
                </div>
              )}
              {g.target_recon.landed_total !== g.target_recon.erp_total && (
                <div className="mt-1">
                  {g.target_recon.landed_total.toLocaleString("en-IN")} of target reached the ERP on the last read.
                  Where that differs from the {g.target_recon.erp_total.toLocaleString("en-IN")} counted here, the change
                  is waiting in the sync queue — applying it moves this report.
                </div>
              )}
              <div className="mt-1 text-[11px] text-blue-700">Counted while the sheet was read, {fmtDT(g.target_recon.measured_at)}.</div>
            </div>
          )}
          {g.last_status && g.last_status !== "OK" && (
            // The sync's OWN sentence, verbatim. It names what it skipped and what to do about it;
            // re-writing it here, or deriving a count by running a regex over it, is the QA-805
            // mistake — a warning chosen by grepping somebody's prose is not a warning.
            <div className="text-blue-800">
              Client sheet last read {fmtDT(g.last_synced_at)} — <b>{g.last_status}</b>
              {g.last_error ? <>: {g.last_error}</> : null}
            </div>
          )}
        </div>
      )}

      <DataTable
        storageKey="reports-rollup"
        rows={data?.rows ?? []}
        loading={loading}
        columns={columns}
        defaultSort={{ key: "name", dir: "asc" }}
        cardTitle={(r: any) => r.location.name}
        // QA-544: the centre and its Status stay put while the figures scroll under them, so a
        // reader never loses whose row they are on. QA-543: search is on explicitly rather than
        // left to the >10-rows default, because a report is searched even when it is short.
        freeze={2}
        // QA-580: REQ-397 - "sirf report wali tab ke liye". The unique-entry list is opted into HERE
        // and nowhere else, so every other table picker is untouched.
        pickerMode="unique"
        searchable
      />

      {/* QA-1074 — the drill-down. The rows here are the SAME rows the tile above was summed from
          (rules.ts ships them as `detail`, filled inside the very loop that does the summing), so
          the footer under this table and the number on the tile are the same arithmetic performed
          once. That equality is pinned in scripts/e2e.mjs — `sum(detail[k]) === total[k]` for every
          k — because "the panel and the tile agree" is the whole promise, and a promise nothing
          checks is a promise this codebase has already broken more than once.

          It is a Drawer rather than a second page on purpose: a person reading 12,090 wants to see
          what it is made of and then keep reading the table, and the alternative — sending them to
          the candidate list — cannot even reconcile. There is no "has a Pass result" filter there,
          so clicking Passed would land on a number that is not 53. */}
      <Drawer open={!!drill && !!L[drill]} onClose={closeDrill} wide error={error}
        title={`${L[drill]?.label ?? ""} — ${Number(t?.[drill] ?? 0).toLocaleString("en-IN")}`}>
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-gray-500">
            {s?.[drill]}
          </p>
          {drill === "unknown" && g?.verdict_not_on_row?.rows > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
              {/* Same singular/plural care as the banner, and for the same reason: a screenshot of
                  this very panel read "1 of these rows … ARE waiting on a field". */}
              {g.verdict_not_on_row.rows === 1 ? (
                <>
                  <b>One of these rows ({g.verdict_not_on_row.target.toLocaleString("en-IN")} of target) is waiting on a field, not on the client.</b>{" "}
                  Its <b>Centre record</b> column already carries a verdict while its own <b>TC Status</b> is blank
                </>
              ) : (
                <>
                  <b>{g.verdict_not_on_row.rows} of these rows ({g.verdict_not_on_row.target.toLocaleString("en-IN")} of target) are waiting on a field, not on the client.</b>{" "}
                  Their <b>Centre record</b> column already carries a verdict while their own <b>TC Status</b> is blank
                </>
              )}{" "}
              — the client&apos;s answer reached the centre and never reached the job-role row, which is the only one this report counts. Fix it on the
              centre (Locations → the centre → TC per job role), or in the sheet.
            </p>
          )}
          {batchIdWarn && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              ⚠ {batchIdWarn} <button className="ml-2 font-bold" onClick={() => setBatchIdWarn("")}>×</button>
            </div>
          )}
          <DataTable
            storageKey={`reports-drill-${drill}`}
            rows={drillRows}
            columns={drillColumns}
            defaultSort={{ key: drill, dir: "desc" }}
            cardTitle={(r: any) => `${r.location.name} — ${r.role}`}
            pageSize={50}
            searchable
          />
          <p className="text-[11px] text-gray-400">
            {batchDrill
              ? <>One row per batch — every batch at every centre × job role, including ones with zero, so the list can be read against the portal's own: {drillRows.length} batch{drillRows.length === 1 ? "" : "es"}.
                  {centreRowsHidden > 0 && <> Not shown: {centreRowsHidden} centre × job-role row{centreRowsHidden === 1 ? "" : "s"} with no batch yet — a batch report has nowhere to put that, and the table behind this panel is where it is read.</>}
                  {" "}Target/Approved/Not approved/Pending show — on every row here: those are centre × job-role figures, never one batch's.</>
              : <>Rows with nothing in this column are left out — {detailAll.filter((d) => !d.batch).length} (centre × job role) rows exist in total.
                  The figure under the table is the same one on the tile.</>}
          </p>
        </div>
      </Drawer>
      <ExpensesSection />
    </div>
  );
}

// #12 (Shubhi ma'am 7 Dec; Umesh 8 Dec): an Expenses section in Reports, head-wise and batch-wise.
// NOT a second sum: it reads GET /api/reports/costs - the Finance register's own door and its one rollup
// (costRollup: by_head, unit_economics, totals) - with the register's own filter keys, so a figure here is the
// register's figure for the same filters, and "Open in Finance register" carries them across. Money, so it is
// finance.view only: the section is not rendered and the figures are never fetched without it (the door 403s too).
const EXPENSE_FILTER_KEYS = ["from", "to", "location", "batch", "category", "spent_by"] as const;
type ExpenseFilterKey = (typeof EXPENSE_FILTER_KEYS)[number];
function ExpensesSection() {
  const { can, loaded } = usePerms();
  if (!loaded || !can("finance.view")) return null;
  return <ExpensesInner />;
}
function ExpensesInner() {
  const [f, setF] = useState<Record<ExpenseFilterKey, string>>({ from: "", to: "", location: "", batch: "", category: "", spent_by: "" });
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(true);
  const [lists, setLists] = useState<{ locations: any[]; batches: any[] }>({ locations: [], batches: [] });
  const [listErr, setListErr] = useState("");
  const qs = new URLSearchParams(EXPENSE_FILTER_KEYS.filter((k) => f[k]).map((k) => [k, f[k]] as [string, string])).toString();
  useEffect(() => {
    Promise.all([api("/api/locations?limit=2000"), api("/api/batches?limit=2000")])
      .then(([l, b]) => setLists({ locations: l.items ?? [], batches: b.items ?? [] }))
      .catch((e) => setListErr(`The centre and batch lists did not load (${String(e?.message ?? e)}); the figures below are still right.`));
  }, []);
  useEffect(() => {
    // The old figures are cleared first and a late answer for an older filter is dropped, so money
    // is never shown under a filter it was not summed for (a failed or slow request included).
    let live = true;
    setBusy(true); setErr(""); setD(null);
    api(`/api/reports/costs${qs ? `?${qs}` : ""}`)
      .then((r) => { if (live) setD(r); })
      .catch((e) => { if (live) setErr(String(e?.message ?? e)); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [qs]);
  const set = (k: ExpenseFilterKey, v: string) => setF((p) => ({ ...p, [k]: v }));
  const rupees = (n: unknown) => `₹${Number(n ?? 0).toLocaleString("en-IN")}`;
  const sel = "mt-1 block w-full min-w-0 max-w-[13rem] rounded-lg border border-gray-200 px-2 py-1.5 text-sm";
  const heads = (d?.by_head ?? []).filter((h: any) => h.amount > 0);
  const batches = d?.unit_economics ?? [];
  const spenders: { value: string; label: string }[] = d?.spender_options ?? [];
  return (
    <section data-testid="expenses-section" className="rounded-lg border border-gray-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">Expenses</h2>
        <Link href={`/finance${qs ? `?${qs}` : ""}`} className="text-sm font-medium text-blue-600 hover:underline">Open in Finance register →</Link>
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-500">From
          <input type="date" value={f.from} onChange={(e) => set("from", e.target.value)} aria-label="Expenses from" className={sel + " max-w-[10rem]"} />
        </label>
        <label className="text-xs text-gray-500">To
          <input type="date" value={f.to} onChange={(e) => set("to", e.target.value)} aria-label="Expenses to" className={sel + " max-w-[10rem]"} />
        </label>
        <label className="text-xs text-gray-500">Centre
          <select value={f.location} onChange={(e) => set("location", e.target.value)} aria-label="Expenses centre filter" className={sel}>
            <option value="">All</option>
            {lists.locations.map((l: any) => <option key={l._id} value={l._id}>{l.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-500">Batch
          <select value={f.batch} onChange={(e) => set("batch", e.target.value)} aria-label="Expenses batch filter" className={sel}>
            <option value="">All</option>
            {/* Same list as the Finance register's Batch filter: narrowed by the chosen Centre, by code. */}
            {[...lists.batches]
              .filter((b: any) => !f.location || String(b.location?._id ?? b.location ?? "") === f.location)
              .sort((a: any, b: any) => String(a.code ?? "").localeCompare(String(b.code ?? "")))
              .map((b: any) => <option key={b._id} value={b._id}>{b.code}{b.location?.name ? ` · ${b.location.name}` : ""}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-500">Cost head
          <select value={f.category} onChange={(e) => set("category", e.target.value)} aria-label="Expenses head filter" className={sel}>
            <option value="">All</option>
            {(d?.by_head ?? []).map((h: any) => <option key={h.key} value={h.key}>{h.head}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-500">Spent by
          <select value={f.spent_by} onChange={(e) => set("spent_by", e.target.value)} aria-label="Expenses spent by filter" className={sel}>
            <option value="">All</option>
            {spenders.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            {f.spent_by && !spenders.some((o) => o.value === f.spent_by) && <option value={f.spent_by}>The chosen person (no entries in this view)</option>}
          </select>
        </label>
        {qs && <Btn kind="ghost" onClick={() => setF({ from: "", to: "", location: "", batch: "", category: "", spent_by: "" })}>Clear</Btn>}
      </div>
      {err && <ErrorBanner msg={err} />}
      {listErr && (
        <p className="mb-2 text-xs text-amber-700">{listErr}{" "}
          <button type="button" className="underline" onClick={() => setListErr("")}>Dismiss</button>
        </p>
      )}
      {d && (
        <p data-testid="expenses-total" className="mb-3 text-sm text-gray-700">
          Total <b>{rupees(d.totals?.actual)}</b> over {Number(d.totals?.entries ?? 0).toLocaleString("en-IN")} cost entr{d.totals?.entries === 1 ? "y" : "ies"}
          {qs ? " (filtered)" : ""} - the same figure as the Finance register for these filters.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div data-testid="expenses-by-head">
          <h3 className="mb-1 text-sm font-semibold text-gray-700">Head-wise</h3>
          <DataTable storageKey="reports-expenses-head" rows={heads} loading={busy} pageSize={500}
            cardTitle={(r: any) => `${r.head} - ${rupees(r.amount)}`}
            columns={[
              { key: "head", label: "Cost head", sortable: true },
              { key: "amount", label: "Amount", sortable: true, render: (r: any) => rupees(r.amount) },
              { key: "entries", label: "Entries", sortable: true },
              { key: "pct_of_total", label: "% of total", sortable: true, render: (r: any) => r.pct_of_total == null ? "—" : `${r.pct_of_total}%` },
              { key: "budget", label: "Budget", sortable: true, render: (r: any) => r.budget ? rupees(r.budget) : "—" },
              { key: "variance", label: "Variance", sortable: true, render: (r: any) => r.variance == null ? "—" : rupees(r.variance) },
            ]} empty="No spend for these filters." />
        </div>
        <div data-testid="expenses-by-batch">
          <h3 className="mb-1 text-sm font-semibold text-gray-700">Batch-wise</h3>
          <DataTable storageKey="reports-expenses-batch" rows={batches} loading={busy} pageSize={500}
            cardTitle={(r: any) => `${r.batch} - ${rupees(r.amount)}`}
            columns={[
              { key: "batch", label: "Batch", sortable: true },
              { key: "location", label: "Centre", sortable: true, render: (r: any) => r.location ?? "—" },
              { key: "job_role", label: "Job role", sortable: true, render: (r: any) => r.job_role ?? "—" },
              { key: "amount", label: "Amount", sortable: true, render: (r: any) => rupees(r.amount) },
              { key: "entries", label: "Entries", sortable: true },
              { key: "budget", label: "Budget", sortable: true, render: (r: any) => r.budget == null ? "—" : rupees(r.budget) },
              { key: "variance", label: "Variance", sortable: true, render: (r: any) => r.variance == null ? "—" : rupees(r.variance) },
            ]} empty="No spend for these filters." />
        </div>
      </div>
    </section>
  );
}

// -253: the inline Batch ID cell for a batch-scoped drill row. Same uncontrolled/onBlur pattern
// as the roster's Candidate ID cell (batches/[id]/page.tsx, sidh_candidate_id) — commit only on
// blur and only if changed — but through the BATCH's own PATCH door
// (api/batches/[id]/route.ts), not the candidate/results door that precedent uses: `govt_batch_id`
// is a batch-level field, and that door already normalizes (canonicalGovtBatchId) and already
// warns-never-blocks on a duplicate (govtBatchIdConflict). No new endpoint, no new write logic.
function BatchIdCell({ row, onSaved }: { row: any; onSaved: (warning?: string) => void }) {
  const { can, role, loaded: permsReady } = usePerms();
  const closed = ["Completed", "Cancelled"].includes(row.batch.status);
  // Gated on the SAME rule the PATCH door itself enforces, which -256 changed on BOTH sides at once:
  // requirePerm(user, "batches.manage") to reach the door at all, and on a closed batch the SIDH id
  // and nothing else, Admin only. An editable box that will always 409 is the dead-control class
  // this codebase has already named three times (QA-712, QA-723, QA-754).
  //
  // -256 (Umesh, with a screenshot of the Passed drill): "top ke 2 mei toh main input nii kar pa
  // raha hon, niche ke jaha par id karke aarek type id, waha par type ho pa raha hai, toh ye kya
  // mili bhagat hai". Those two rows were Completed batches. The box was DISABLED rather than
  // absent, so the screen went on saying "type ID" to somebody who could not type in it - the same
  // dead control, wearing the placeholder of a live one. A cell that cannot be edited now renders
  // as the VALUE, never as an input: there is no box to poke at and no instruction to follow.
  const mayEdit = !permsReady || can("batches.manage", "edit");
  const canEdit = mayEdit && (!closed || role === "Admin");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!canEdit) {
    return (
      <span
        className="font-mono text-[11px] text-gray-500"
        title={closed
          ? "This batch is closed. Its SIDH batch ID can still be recorded — but only by an Admin."
          : "You do not have edit rights on batches, so this ID is shown and not editable."}
      >{row.batch.govt_batch_id || "—"}</span>
    );
  }
  return (
    <div>
      <input
        defaultValue={row.batch.govt_batch_id ?? ""}
        disabled={busy}
        title={closed ? "This batch is closed — the SIDH batch ID is the one field an Admin can still record on it." : undefined}
        placeholder="type ID"
        className="w-32 rounded border border-gray-200 px-1.5 py-0.5 font-mono text-[11px] disabled:bg-gray-50 disabled:text-gray-400"
        onBlur={async (e) => {
          const v = e.target.value.trim();
          if (v === (row.batch.govt_batch_id ?? "")) return;
          setBusy(true); setErr("");
          try {
            const res = await api(`/api/batches/${row.batch._id}`, { method: "PATCH", json: { govt_batch_id: v } });
            onSaved(res?.warning);
          } catch (ex: any) {
            setErr(String(ex?.message ?? ex));
          } finally {
            setBusy(false);
          }
        }}
      />
      {err && <div className="text-[10px] text-red-600">{err}</div>}
    </div>
  );
}

// QA-1832 — the CEO's three counts and his four blocker categories, each with an owner.
//
// It is a PANEL and not a tab because of what he said about the reporting he was shown: all of it
// was cost, and *"कॉस्ट से बिजनेस नहीं चलता"*. The first question he asks should be the first thing
// on the page, not one click away behind something he did not ask for.
function KpiPanel() {
  const sp = useSearchParams();
  const router = useRouter();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/api/reports/kpi").then(setD).catch((e) => setErr(String(e?.message ?? e))); }, []);

  // QA-1927 (Umesh): *"all KPI cards must be clickable to show the relevant information in tabula
  // manner"*. The open card lives in the URL, exactly as the rollup's `?drill=` does — a KPI card is
  // opened in order to send somebody what is inside it, and a link that does not carry which card
  // was open is a link to a different screen. `?kpi=` rather than `?drill=` so the two panels on
  // this page can be open at once and neither closes the other.
  const openKey = sp.get("kpi") ?? "";
  const setOpen = (k: string) => {
    const next = new URLSearchParams(Array.from(sp.entries()));
    if (k && k !== openKey) next.set("kpi", k); else next.delete("kpi");
    router.push(`/reports${next.toString() ? `?${next}` : ""}`, { scroll: false });
  };

  if (err) return <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">KPI: {err}</div>;
  if (!d) return <div className="rounded-lg border border-gray-200 p-3 text-sm text-gray-400">Loading KPIs…</div>;

  const detail: Record<string, any> = d.detail ?? {};
  const open = openKey ? detail[openKey] : null;

  // Every card is a button, and every button names a key that exists in `detail` — so a card can
  // only open the table its own number was summed from. The count printed on the card is read from
  // the same `detail` entry, not from a sibling field, which is what makes "the panel disagrees
  // with the tile" unrepresentable rather than merely unlikely.
  const card = (key: string, label: string, sub?: string) => {
    const dd = detail[key];
    const active = openKey === key;
    return (
      <button key={key} type="button" onClick={() => setOpen(key)}
        aria-expanded={active} data-kpi-card={key}
        className={`rounded-lg border p-3 text-left transition-colors ${active ? "border-blue-400 bg-white ring-1 ring-blue-200" : "border-gray-200 bg-white hover:border-blue-300"}`}>
        <div className="text-2xl font-semibold">{dd ? dd.total : "—"}</div>
        <div className="text-sm font-medium text-gray-700">{label}</div>
        {sub ? <div className="mt-0.5 text-xs text-gray-500">{sub}</div> : null}
        <div className="mt-1 text-[11px] font-medium text-blue-600">{active ? "Hide the list" : "Show the list"}</div>
      </button>
    );
  };

  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">Training KPIs</span>
        <span className="text-xs text-gray-500">as at {new Date(d.measured_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {card("trained", "Trained", "assessed and passed, dropouts excluded — a headcount, not the billable figure")}
        {card("in_training", "In training", `${d.active_batches} batch${d.active_batches === 1 ? "" : "es"} running`)}
        {card("upcoming_batches", "Batches about to start",
          // The forward plan, with its own honesty: a batch with no planned intake is counted as a
          // batch and contributes nothing to the student projection, and that is said rather than
          // buried, because a projection quietly missing rows is how a plan becomes a surprise.
          d.projected_students
            ? `${d.projected_students} students planned${d.upcoming_without_target ? ` · ${d.upcoming_without_target} batch(es) carry no planned size` : ""}`
            : "no planned intake recorded on these yet")}
      </div>

      <div className="mt-3">
        <div className="mb-1 text-sm font-semibold">What is blocking the rest</div>
        <div className="grid gap-2 sm:grid-cols-4">
          {(d.blocker_summary ?? []).map((c: any) => {
            const key = `blocker:${c.category}`;
            const active = openKey === key;
            return (
              <button key={c.category} type="button" onClick={() => setOpen(key)}
                aria-expanded={active} data-kpi-card={key}
                className={`rounded-lg border p-2 text-left transition-colors ${active ? "border-blue-400 bg-white ring-1 ring-blue-200" : "border-gray-200 bg-white/70 hover:bg-white"}`}>
                <div className="text-xl font-semibold">{c.count}</div>
                <div className="text-xs font-medium text-gray-700">{c.category}</div>
                <div className="text-[11px] text-gray-500">owner: {c.owner}</div>
                <div className="text-[11px] text-gray-400">{c.centres} centre{c.centres === 1 ? "" : "s"}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ONE table, under whichever card is open. The columns travel in the payload beside the rows
          (the REPORT_LABELS reason: a client component must not invent its own headers), so a card
          that gains a column in `rules.ts` gains it here with no change to this file. */}
      {open && (
        <div className="mt-3 rounded-lg border border-gray-200 bg-white" data-kpi-table={openKey}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 px-3 py-2">
            <span className="text-sm font-semibold">{open.label} — {open.total}</span>
            <span className="text-xs text-gray-500">
              {open.truncated
                ? `showing the first ${open.shown} of ${open.total} — download or filter to see the rest`
                : `${open.shown} row${open.shown === 1 ? "" : "s"}`}
            </span>
          </div>
          <div className="max-h-80 overflow-auto">
            {open.rows.length === 0 ? (
              <p className="px-3 py-3 text-xs text-gray-500">Nothing in this list right now.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>{open.columns.map(([k, label]: [string, string]) => <th key={k} className="px-3 py-1.5 font-semibold">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {open.rows.map((r: any, i: number) => (
                    <tr key={i} className="border-t border-gray-100">
                      {open.columns.map(([k]: [string, string]) => (
                        <td key={k} className="px-3 py-1.5 text-gray-700">
                          {r[k] === null || r[k] === undefined || r[k] === ""
                            ? <span className="text-gray-300">—</span>
                            : k === "planned_start" ? String(r[k]).slice(0, 10) : String(r[k])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// erp06 (goal-00, 2026-12-08): Target vs actual certified - Manish's fortnightly line, per centre. Each cell is
// "actual of planned" at that checkpoint, cumulative, with the gap underneath. Every number and its rule comes
// from certificationTrack (lib/rules.ts); this only lays it out. Hidden entirely while no checkpoint is set.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ckLabel = (d: string) => { const [y, m, dd] = d.split("-"); return `${+dd} ${MON[+m - 1]} ${y}`; };
function CertTrackPanel() {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api("/api/reports/certification-track").then(setD).catch((e) => setErr(String(e?.message ?? e))); }, []);
  if (err) return <ErrorBanner msg={err} />;
  if (!d || !d.checkpoints?.length) return null;
  const cell = (planned: number, actual: number, gap: number, k: string) => (
    <td key={k} className="px-3 py-2 text-right whitespace-nowrap" data-cert-cell={k}>
      <div><b>{actual}</b> <span className="text-gray-500">of {planned}</span></div>
      <div className={gap < 0 ? "text-xs text-red-600" : "text-xs text-green-700"}>{gap < 0 ? `${-gap} behind` : gap > 0 ? `${gap} ahead` : "on plan"}</div>
    </td>
  );
  return (
    <div className="rounded-lg border border-gray-200 bg-white" data-cert-track>
      <div className="border-b border-gray-100 px-4 py-3">
        <h2 className="font-semibold">Target vs actual certified</h2>
        <p className="text-xs text-gray-500">{d.note} Checkpoint dates are set in Admin, Defaults.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-3 py-2 text-left">Centre</th>
              {d.checkpoints.map((c: string) => <th key={c} className="px-3 py-2 text-right">{ckLabel(c)}</th>)}
              <th className="px-3 py-2 text-right" title="Batches at this centre (not cancelled) with no certified target set yet">No target</th>
              <th className="px-3 py-2 text-right" title="Batches with a certified target but no planned end date - their target cannot be placed on a date, so it is not in the columns">Target, no end date</th>
              <th className="px-3 py-2 text-right" title="Pass results with no assessment date - they cannot be placed on a date, so they are not in the columns">Pass, no date</th>
              <th className="px-3 py-2 text-right" title="Pass results on batches with no certified target - outside the plan, so they are not in the columns">Pass, no target</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r: any) => (
              <tr key={r.location._id} className="border-t border-gray-100" data-cert-row={r.location.code}>
                <td className="px-3 py-2">{r.location.name}</td>
                {d.checkpoints.map((c: string, i: number) => cell(r.planned[i], r.actual[i], r.gap[i], `${r.location.code}-${c}`))}
                <td className="px-3 py-2 text-right">{r.batches_without_target || "—"}</td>
                <td className="px-3 py-2 text-right">{r.batches_without_end || "—"}</td>
                <td className="px-3 py-2 text-right">{r.undated_passes || "—"}</td>
                <td className="px-3 py-2 text-right">{r.passes_outside_plan || "—"}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300 font-medium" data-cert-row="total">
              <td className="px-3 py-2">Total</td>
              {d.checkpoints.map((c: string, i: number) => cell(d.total.planned[i], d.total.actual[i], d.total.gap[i], `total-${c}`))}
              <td className="px-3 py-2 text-right">{d.total.batches_without_target || "—"}</td>
              <td className="px-3 py-2 text-right">{d.total.batches_without_end || "—"}</td>
              <td className="px-3 py-2 text-right">{d.total.undated_passes || "—"}</td>
              <td className="px-3 py-2 text-right">{d.total.passes_outside_plan || "—"}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
