import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireEdit, HttpError, readFormData } from "@/lib/authz";
import { requirePerm } from "@/lib/permissions";
import { Trainer, COST_PAYMENT_MODE } from "@/models";
import { assertTrainerInScope, trainerPaymentKey, validateTrainerPayment, type CleanTrainerPayment } from "@/lib/rules";
import { getDefaults, parsePayTypes } from "@/lib/defaults";
import { canonicalPhone } from "@/lib/validate";
import { audit } from "@/lib/audit";
import { readUploadedWorkbook } from "@/lib/workbook";

// trainer-pay #6 (goal-00, 2026-12-09): load PAST trainer payments from a sheet. Two steps, like the other importers:
// POST without confirm = a row-by-row check that writes nothing; POST with confirm=1 writes only the ready rows.
// A row the trainer already carries (same type, amount, day, reference) is reported, never written twice, so the same
// sheet can be sent again safely. A trainer is found by phone or TR ID; nothing is guessed.
const MAX_ROWS = 3000;
const COLS = ["phone", "tr_id", "type", "amount", "paid_on", "paid_by", "mode", "reference"] as const;
const norm = (k: string) => k.trim().toLowerCase().replace(/[\s.-]+/g, "_");

// GET: the sample file - the columns this importer reads, with FAKE rows only.
export const GET = apiHandler(async () => {
  await dbConnect();
  const user = await requireUser();
  await requirePerm(user, "trainers.manage");
  const types = parsePayTypes((await getDefaults()).trainer_pay_types).types;
  const lines = [
    COLS.join(","),
    `9999900001,,"${types[0]}",3250,2026-04-10,"Head office (fake)",${COST_PAYMENT_MODE[1]},FAKE-REF-001`,
    `,TR-FAKE-002,"${types[1]}",1500,15-05-2026,"Centre account (fake)",UPI,FAKE-REF-002`,
    `9999900003,,"${types[2]}",800,2026-06-01,"Trainer self (fake)",Cash,`,
  ];
  return new NextResponse(lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"trainer-past-payments-SAMPLE-fake-rows.csv\"" },
  });
});

// paid_on is the day this row WILL be stored under (YYYY-MM-DD), so a misread date is seen in the preview, not after.
type RowOut = { row: number; status: "ready" | "error" | "duplicate" | "written"; reason?: string; trainer?: string; type?: string; amount?: number; paid_on?: string };

export const POST = apiHandler(async (req: NextRequest) => {
  await dbConnect();
  const user = await requireUser();
  requireEdit(user);
  await requirePerm(user, "trainers.manage");
  const form = await readFormData(req, "multipart form-data body required - attach the sheet as 'file'");
  const file = form.get("file") as File | null;
  if (!file || typeof (file as any).arrayBuffer !== "function") throw new HttpError(400, "Attach the payments sheet (.xlsx or .csv) as 'file'.");
  const confirm = form.get("confirm") === "1";
  let rows: Record<string, unknown>[];
  try {
    // QA-1023: a .csv date cell is read US-style (05-06-2026 -> 6 May) unless the workbook is opened this way.
    const wb = readUploadedWorkbook(Buffer.from(await file.arrayBuffer()), file.name);
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  } catch { throw new HttpError(400, "That file could not be read as a sheet. Use .xlsx or .csv (download the sample)."); }
  if (!rows.length) throw new HttpError(400, "The sheet is empty.");
  if (rows.length > MAX_ROWS) throw new HttpError(400, `The sheet has ${rows.length} rows; send at most ${MAX_ROWS} at a time.`);
  const headers = Object.keys(rows[0]).map(norm);
  if (!headers.includes("type") || !headers.includes("amount") || !(headers.includes("phone") || headers.includes("tr_id"))) {
    throw new HttpError(400, "The sheet needs the columns phone (or tr_id), type, amount, paid_on, paid_by and mode. Download the sample to see them.");
  }
  const types = parsePayTypes((await getDefaults()).trainer_pay_types).types;

  const out: RowOut[] = [];
  const plan = new Map<string, { trainer: any; adds: CleanTrainerPayment[]; rowIdx: number[] }>();
  const seenInFile = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r: Record<string, unknown> = Object.fromEntries(Object.entries(rows[i]).map(([k, v]) => [norm(k), typeof v === "string" ? v.trim() : v]));
    const rowNo = i + 2; // the header is row 1
    if (Object.values(r).every((v) => v === "" || v == null)) continue;
    try {
      const phone = r.phone ? canonicalPhone(r.phone) : null;
      const trId = r.tr_id ? String(r.tr_id).trim() : "";
      if (!phone && !trId) throw new HttpError(400, r.phone ? `"${String(r.phone).slice(0, 20)}" is not a 10-digit phone number.` : "Give the trainer's phone or TR ID.");
      const t = phone ? await Trainer.findOne({ phone }) : await Trainer.findOne({ tr_id: trId });
      // reviewer: one answer for "no such trainer" and "not yours" - a different one would tell a scoped user
      // that a phone exists elsewhere, and name that trainer.
      const notFound = `No trainer of your centres has ${phone ? `phone ${phone}` : `TR ID ${trId}`}.`;
      if (!t) throw new HttpError(400, notFound);
      try { await assertTrainerInScope(user, String(t._id)); } catch { throw new HttpError(400, notFound); }
      const clean = validateTrainerPayment(r, types);
      const key = String(t._id) + "|" + trainerPaymentKey(clean);
      const already = ((t as any).payments ?? []).some((p: any) => trainerPaymentKey(p) === trainerPaymentKey(clean));
      if (already || seenInFile.has(key)) {
        out.push({ row: rowNo, status: "duplicate", reason: already ? `${t.name} already has this payment recorded.` : "The same payment appears earlier in this sheet.", trainer: t.name, type: clean.type, amount: clean.amount, paid_on: clean.paid_on.toISOString().slice(0, 10) });
        continue;
      }
      seenInFile.add(key);
      const slot = plan.get(String(t._id)) ?? { trainer: t, adds: [], rowIdx: [] };
      slot.adds.push(clean); slot.rowIdx.push(out.length);
      plan.set(String(t._id), slot);
      out.push({ row: rowNo, status: "ready", trainer: t.name, type: clean.type, amount: clean.amount, paid_on: clean.paid_on.toISOString().slice(0, 10) });
    } catch (e: any) {
      out.push({ row: rowNo, status: "error", reason: e instanceof HttpError ? e.message : "This row could not be read." });
    }
  }

  let written = 0;
  if (confirm) {
    for (const { trainer, adds, rowIdx } of plan.values()) {
      // re-read and re-check at write time, so a concurrent add is not doubled
      const fresh = await Trainer.findById(trainer._id);
      if (!fresh) continue;
      const have = new Set(((fresh as any).payments ?? []).map((p: any) => trainerPaymentKey(p)));
      const toAdd: CleanTrainerPayment[] = [];
      adds.forEach((a, j) => {
        if (have.has(trainerPaymentKey(a))) { out[rowIdx[j]].status = "duplicate"; out[rowIdx[j]].reason = `${fresh.name} already has this payment recorded.`; }
        else { toAdd.push(a); out[rowIdx[j]].status = "written"; }
      });
      if (!toAdd.length) continue;
      for (const a of toAdd) (fresh as any).payments.push({ ...a, source: "import", entered_by: user.id, entered_at: new Date() });
      await fresh.save();
      written += toAdd.length;
      await audit({ entity: "Trainer", entityId: fresh._id, field: "payments_imported", newValue: toAdd.map((a) => ({ ...a, paid_on: a.paid_on.toISOString().slice(0, 10) })), actor: user.id });
    }
  }
  const count = (s: RowOut["status"]) => out.filter((r) => r.status === s).length;
  return NextResponse.json({
    confirmed: confirm,
    summary: { rows: out.length, ready: confirm ? 0 : count("ready"), written, errors: count("error"), duplicates: count("duplicate") },
    rows: out,
  });
});
