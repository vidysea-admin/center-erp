import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, locationFilter } from "@/lib/authz";
import { requireFinance } from "@/lib/permissions";
import { paymentStatusLabel } from "@/lib/user-copy";
import { COST_FILTER_KEYS, COST_LABELS, costRollup, istDayOf, parseCostFilters, type CostFilters } from "@/lib/rules";

// QA-1830 — the finance dashboard as an .xlsx, carrying THE SAME NUMBERS as the screen because it
// calls the same `costRollup`. An export that recomputes is an export that eventually disagrees,
// and then nobody can tell which of the two is the report.
//
// The same finance door as the screen. This one matters more than it looks: the money-leak probe in
// `scripts/e2e-roles.mjs` walks endpoints and greps their JSON, so it CANNOT see inside a binary
// xlsx — an export that skipped the gate would be the one leak the probe is structurally unable to
// find. The gate is therefore asserted directly in the suite for this route (QA-1830).
export const GET = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  await requireFinance(user, "view");

  const p = req.nextUrl.searchParams;
  const filters: CostFilters = parseCostFilters(p, COST_FILTER_KEYS);
  const data = await costRollup(locationFilter(user), filters);
  const L = COST_LABELS;
  const money = (n: number | null) => (n === null ? "—" : n);

  const wb = XLSX.utils.book_new();

  // Budget vs actual, head then subhead. Two levels in one flat sheet, because Excel has no
  // two-row header worth trusting — a subhead row names its head so a filter still works.
  const headSheet: Record<string, string | number>[] = [];
  for (const h of data.by_head) {
    headSheet.push({
      Head: h.head, Subhead: "— all —", Code: h.code ?? "", Type: h.head_type ?? "",
      [L.actual]: h.amount, [L.entries]: h.entries, [L.pct_of_total]: h.pct_of_total,
      [L.budget]: money(h.budget), [L.variance]: money(h.variance), [L.pct_used]: money(h.pct_used),
      "Budget taken from": h.budget_basis,
    });
    for (const s of h.subheads) {
      headSheet.push({
        Head: h.head, Subhead: s.subhead, Code: s.code ?? "", Type: h.head_type ?? "",
        [L.actual]: s.amount, [L.entries]: s.entries, [L.pct_of_total]: "",
        [L.budget]: money(s.budget), [L.variance]: "", [L.pct_used]: "", "Budget taken from": "",
      });
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(headSheet), "by head");

  // R-339: the workbook's "Report - X wise" sheets - one row per centre / job role / month / trainer, a
  // column per cost head from the live master, then the Grand Total. Same `head_split` rows as the screen.
  const hs = data.head_split;
  for (const [dim, first, sheet] of [
    ["location", "Location", "by location"], ["job_role", "Job role", "by job role"],
    ["month", "Month", "monthly"], ["trainer", "Trainer", "by trainer"],
  ] as const) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      hs[dim].map((r) => ({
        [first]: r.label,
        ...Object.fromEntries(hs.heads.map((h) => [h.head, r.cells[h.key] ?? 0])),
        "Grand Total": r.total, [L.entries]: r.entries,
      })),
    ), sheet);
  }

  // The cross-tab's columns come from the live master, so a head added this morning is a column in
  // this file this afternoon with no deployment (developer note #1).
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    data.cross_tab.rows.map((r) => ({
      Batch: r.batch, Location: r.location, "Job role": r.job_role,
      ...Object.fromEntries(data.cross_tab.heads.map((h) => [h.head, r.cells[h.key] ?? 0])),
      "Grand Total": r.total,
    })),
  ), "batch x head");

  // QA-3034: the "Project Report" - the same 18 columns, in the same order, from the same `unit_economics`
  // rows the screen renders. The column list comes from the rollup payload (`project_report_columns`), not
  // from a copy here, and an absent value is the em dash exactly as on the screen (never NaN / Infinity).
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    data.unit_economics.map((r) => Object.fromEntries(data.project_report_columns.map((c) => {
      const v = (r as Record<string, unknown>)[c.key];
      return [c.label, v === null || v === undefined ? "—" : c.kind === "date" ? istDayOf(new Date(v as Date)) : v];
    }))),
  ), "Project Report");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
    data.register.map((r) => ({
      Date: r.entry_date ? new Date(r.entry_date).toISOString().slice(0, 10) : "",
      Head: r.head, Subhead: r.subhead, Type: r.head_type ?? "",
      Amount: r.amount, Location: r.location, Batch: r.batch, "Job role": r.job_role,
      Trainer: r.trainer, Description: r.note,
      // QA-1828b: the workbook gets the same columns as the screen in the SAME change. The P&L
      // export was fixed one cycle late for exactly this reason (QA-1959) - the producer changed
      // and the consumer did not, so the file and the screen disagreed about one number.
      "Paid to": r.vendor_payee ?? "—", "Voucher no": r.voucher_no ?? "—",
      "Paid how": r.payment_mode ?? "—", "Payment status": paymentStatusLabel(r.payment_status),
      "Paid on": r.paid_on ? new Date(r.paid_on).toISOString().slice(0, 10) : "—",
      "Payment reference": r.payment_ref ?? "—",
      "Requested amount": r.requested_amount ?? r.amount,
      "Pre-approved": r.pre_approved ?? "—",
      // 7 Dec 2026 meeting: "Entered by" is now "Requested by", before the approval, as on the screens.
      // #10: who spent the money ("—" before #10), next to who requested it.
      "Spent by": r.spent_by,
      "Requested by": r.entered_by,
      // mtg-a3 R5: the same two columns as the screen, from the same costRollup stamp.
      "Approval": r.approved_by ?? "—",
      "Approval date": r.approved_on ? istDayOf(new Date(r.approved_on)) : "—",
    })),
  ), "cost entry register");

  // What was counted, and what was NOT. A number without its origin starts an argument the moment it
  // leaves the screen, and this file is exactly what leaves the screen.
  const f = data.filters_applied;
  const applied = Object.keys(f).length
    ? Object.entries(f).map(([k, v]) => `${k}=${v}`).join(" · ")
    : "no filters — every cost entry in your scope";
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
    { Item: "Filters applied", Detail: applied },
    { Item: "Grand total", Detail: `${data.totals.actual} across ${data.totals.entries} entries` },
    { Item: "Untagged costs", Detail: `Entries with no batch or no centre are counted under "${COST_LABELS.unassigned}" — they are never dropped, so every sheet in this file sums to the grand total above.` },
    { Item: L.certified, Detail: "A Pass minus the dropped-but-passed — the same billable_passed the invoice bills on, so cost per certified and revenue share one denominator." },
    ...(data.totals.budget_note ? [{ Item: "Budget columns", Detail: data.totals.budget_note }] : []),
    { Item: "Ratios", Detail: 'A batch with nobody enrolled shows "—" for cost per trainee, never 0 and never an error.' },
    { Item: "Counted at", Detail: `${data.measured_at} (UTC). A snapshot of that moment, not a live feed.` },
  ]), "where the numbers come from");

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buf, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="finance-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    },
  });
});
