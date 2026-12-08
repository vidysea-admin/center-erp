"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { api, fmtDate, istTodayInput, offerable } from "@/lib/client";
import { personLabel } from "@/lib/person";
import { CANDIDATE_IMPORT_FIELDS } from "@/lib/field-catalog";
import { FRESH_TAGS, JOURNEY_TAGS, isFreshCandidate, freshJourneyOf as sharedFreshJourneyOf, journeyOf as sharedJourneyOf, FUTURE_INTEREST_TAG, isFutureInterest } from "@/lib/candidate-journey";
import { Btn, Chip, CopyBtn, DataTable, Drawer, ErrorBanner, Field, FilterPills, NameCell, ShareLinkPanel, SourceCell, copyText, inputCls , Tabs, MobiliserPicker, useCentreMobilisers} from "@/components/ui";
import { useLocationCtx, usePerms } from "@/components/shell";
import { CandidateEditDrawer } from "@/components/candidate-edit-drawer";
import { BASE_PATH } from "@/lib/base-path";
import { CANDIDATE_COLUMNS, CANDIDATE_COLUMN_KEYS, eligibilityTextOf } from "@/lib/candidate-columns";
import { bulkSmsCsv, smsLink, unsendableCount, waLink } from "@/lib/messaging";

// -115 (QA-221): a RETIRED programme (active === false) leaves the pickers where something new is
// created, but never disappears from a record that already points at one — editing such a record must
// not silently blank the field. Retiring is a decision about what may be started, not about history.


export default function CandidatesPage() {
  return <Suspense><CandidatesInner /></Suspense>;
}

function CandidatesInner() {
  const sp = useSearchParams();
  // R-H (CEO [27:45], in the enrollment worklist): "Remove the source from here — we don't
  // need it once the data is included here." Admin/Ops keep provenance; Enrollment doesn't.
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  // 2026-08-24 (QA-904, Umesh: "delete krne ka option dena hai team ko … but vo bhi respective acess
  // wale persons"). This was `role === "Admin"`, which is why the team saw no button and reported the
  // verb as missing. The server refuses independently; this only decides who is OFFERED it.
  const { can: canRight, loaded: rightsLoaded } = usePerms();
  const canDeleteCandidate = rightsLoaded && canRight("candidates.delete", "edit");
  // Sub-unit D (qa-candidates-purge): the PERMANENT delete is its own right, never implied by
  // candidates.delete (which archives). Offered only to holders, and only on archived rows.
  const canPurgeCandidate = rightsLoaded && canRight("candidates.purge", "edit");
  // QA-1364: /api/candidates/[id]/drop now asks candidates.assign too when the candidate carries
  // an active_batch (it is a roster drop by another name, same dropMemberChecked() the roster
  // door calls). Assume yes while rights are loading, same as canImport a hundred lines up this
  // file — the point is to never flicker the button away from someone who does hold the right.
  const canAssignCandidate = !rightsLoaded || canRight("candidates.assign", "edit");
  const [items, setItems] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);
  const [programs, setPrograms] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [ctxLoc] = useLocationCtx();
  const [fLoc, setFLoc] = useState("");
  useEffect(() => { setFLoc(ctxLoc); }, [ctxLoc]);
  // 2026-08-13 (Umesh): status TAG pills with counts instead of a dropdown — including the
  // states nobody could see before: "No programme" (bulk-imported rows), "Multi-interest",
  // "Failed". Pills filter client-side so every count is visible at once; deep links
  // /candidates?lifecycle_status=Enrolled and ?program=null preset the pill.
  // QA-1145 (live on -245, found in a browser): `lifecycle_status` is a STORED value on the
  // candidate ("Enrolled", "Assigned", "Completed"). The pills are JOURNEY labels — `FRESH_TAGS`
  // and `JOURNEY_TAGS` — and "Enrolled" appears in NEITHER (0 hits in both). Presetting the pill
  // from the stored value therefore selected a pill that does not exist, and the client-side
  // filter matched nothing: the Enrolled Students card opened its own list reading
  // "Enrolled Candidates (332) · All 332" above ZERO rows and the empty-state sentence
  // "No candidates — add or import." — telling a centre that already holds 332 candidates to
  // create them again. That is the -245 note's own claim ("Summary cards now open the list of
  // records they are counting") failing on the one card that needed it.
  //
  // The bucket line below already reads the same parameter and resolves it correctly, so the
  // deep link keeps working; only the pill is dropped when the value is not a pill. A value that
  // cannot select anything must select nothing, not everything-filtered-to-empty.
  // QA-1183 (checker on cycle 1). Cycle 1 whitelisted the preset against the UNION of both pill
  // lists — and only ONE bucket's pills are rendered (:159), while the bucket is chosen separately.
  // `"Failed"` is the only value in both lists, so SEVEN of the eight JOURNEY_TAGS still preset a
  // pill that the visible bucket does not carry. The checker drove it: `?lifecycle_status=Certified`
  // landed on the Fresh tab reading "All 185" above ZERO rows and the same "No candidates — add or
  // import." sentence, while 28 Certified candidates sat in the tab beside it. That is QA-1145
  // byte-for-byte on a different value — the union was the wrong set to test against.
  //
  // The two decisions are made TOGETHER now, in the order they actually depend on each other:
  // first WHICH bucket the deep link means, then whether the value is a pill THAT bucket renders.
  // A journey label implies the Enrolled bucket — that is where journey pills live — so it now
  // selects that bucket instead of falling through to Fresh and filtering to nothing.
  const presetTag = sp.get("lifecycle_status") ?? "";
  // `lifecycle_status` carries STORED values ("Assigned", "Enrolled", "Completed", "Failed") and
  // deep links also arrive carrying JOURNEY labels. Both belong to the Enrolled side.
  const initialBucket: "Fresh" | "Enrolled" =
    sp.get("bucket") === "Enrolled"
      || ["Assigned", "Enrolled", "Completed", "Failed"].includes(presetTag)
      || JOURNEY_TAGS.includes(presetTag)
      ? "Enrolled" : "Fresh";
  // ...and only then: is it a pill THIS bucket shows? If not, drop the pill and show the bucket.
  // A value that cannot select anything must select nothing, never everything-filtered-to-empty.
  const [tag, setTag] = useState(
    (initialBucket === "Fresh" ? FRESH_TAGS : JOURNEY_TAGS).includes(presetTag)
      ? presetTag
      : (sp.get("program") === "null" ? "No programme" : ""));
  const [bucket, setBucket] = useState<"Fresh" | "Enrolled" | "Archived">(initialBucket);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [shareLink, setShareLink] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<"" | "add" | "edit" | "import" | "assign" | "health" | "reglink">("");
  // -235: one join date for the whole selection — the case this exists for is a handful of late
  // joiners who all belong to the same batch from the same day. Blank keeps the existing default.
  const [assignJoinOn, setAssignJoinOn] = useState("");
  // #7/#8/#9: an optional mobiliser for everyone assigned in one go. The batches below span centres, so the pick
  // is from every active mobiliser, and a batch at a centre that mobiliser does not serve is not offered.
  const [assignMob, setAssignMob] = useState("");
  const [allMobs, setAllMobs] = useState<any[]>([]);
  useEffect(() => {
    if (drawer !== "assign") return;
    setAssignMob(""); // a pick from an earlier opening must not ride along unseen
    api("/api/master-lists/mobilisers").then((d) => setAllMobs((d.items ?? []).filter((m: any) => m.active !== false))).catch(() => setAllMobs([]));
  }, [drawer]);
  const assignMobRow = allMobs.find((m) => String(m._id) === assignMob);
  const mobServes = (b: any) => !assignMobRow || (assignMobRow.locations ?? []).map(String).includes(String(b.location?._id ?? b.location));
  // 2026-08-24 (Umesh): the self-registration link now pins a PROGRAMME as well as a centre, so
  // minting it is no longer a one-click action on whatever the list filter happens to be — it needs
  // an answer the filter cannot supply. `regShared` carries the two names the panel prints, because
  // the whole point of the change is that a person can see what the link they are about to send does.
  const [regForm, setRegForm] = useState<any>({});
  const [regBusy, setRegBusy] = useState(false);
  const [regShared, setRegShared] = useState<{ location: string; program: string; reused: boolean } | null>(null);
  // -155 (QA-427): the portal-ID health drawer. plan = the GET (writes nothing); sel = the
  // operator's checked rows, keyed "kind:id" so one Set carries all three fixable groups.
  const [health, setHealth] = useState<any>(null);
  const [healthSel, setHealthSel] = useState<Set<string>>(new Set());
  const [healthBusy, setHealthBusy] = useState(false);
  // QA-021: the drop drawer's state.
  const [dropT, setDropT] = useState<any>(null);
  const [dropForm, setDropForm] = useState<any>({});
  // Sub-unit D: the typed-confirmation Drawer. `purgeBlockers` is the server's own precondition list
  // (GET /api/candidates/[id]/purge), so the Drawer names what blocks rather than guessing.
  const [purgeT, setPurgeT] = useState<any>(null);
  const [purgeForm, setPurgeForm] = useState<{ name: string; reason: string }>({ name: "", reason: "" });
  const [purgeBlockers, setPurgeBlockers] = useState<{ key: string; message: string }[] | null>(null);
  const [purgeError, setPurgeError] = useState("");
  const openPurge = async (r: any) => {
    setPurgeT(r); setPurgeForm({ name: "", reason: "" }); setPurgeBlockers(null); setPurgeError("");
    try {
      const pre = await api(`/api/candidates/${r._id}/purge`);
      setPurgeBlockers(pre.blockers ?? []);
    } catch (e: any) { setPurgeError(e.message); setPurgeBlockers([]); }
  };
  const [dropReasons, setDropReasons] = useState<any[]>([]);
  const [editId, setEditId] = useState<string>("");
  const [editRecord, setEditRecord] = useState<any>(null);
  // QA-896 (Umesh 24/08: "iss batch wale mai bulk sheet upload ... kaam nhi krr rha hai properly").
  // A batch with an empty roster shows a banner offering "Import candidates (Excel)", and that
  // button used to be a bare link to this page carrying nothing. The operator then re-picked the
  // centre and job role the batch already knew, imported, and found the batch STILL empty — because
  // the importer fills the pool, not a roster. Four steps, two of them re-answering questions the
  // system had. The banner now sends the batch, centre and programme; this reads them, opens the
  // drawer already filled, and remembers the batch so the enrolment can be offered at the end.
  const [importState, setImportState] = useState<any>(
    sp.get("import") === "1"
      // qa-import-into-batch (-325): the batch the operator came from is now simply the drawer's own
      // "Add to batch" choice (it replaces the old importForBatch state and its after-the-fact
      // window.confirm). The importer adds the people to it in the same request.
      ? { location: sp.get("location") ?? "", program: sp.get("program") ?? "", batch_id: sp.get("batch") ?? "" }
      : {},
  );
  const importMobs = useCentreMobilisers(importState?.location || null);

  const load = () => {
    // Search moved into DataTable (all-column, client-side) — the fetch brings the full
    // scoped set anyway. ?q= deep links from global search land via initialSearch below.
    const params = new URLSearchParams({ limit: "2000" });
    if (fLoc) params.set("location", fLoc);
    return Promise.all([
      api(`/api/candidates?${params}`).then((d) => setItems(d.items)),
      api("/api/locations?limit=2000").then((d) => setLocations(d.items)),
      api("/api/programs?limit=1000").then((d) => setPrograms(d.items)),
      api("/api/batches").then((d) => setBatches(d.items.filter((b: any) => ["Planning", "Ready", "Active"].includes(b.status)))),
      // QA-021: the drop drawer offers the master's reasons (free text stays available —
      // the master ships empty until Admin/Manish fill it).
      api("/api/master-lists/drop-reasons").then((d) => setDropReasons(d.items ?? [])).catch(() => {}),
    ]).catch((e) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [fLoc]);
  // QA-896: arriving from a batch's empty-roster banner opens the importer already filled in.
  // Mount only — reopening it on every render would trap the operator in the drawer.
  useEffect(() => { if (sp.get("import") === "1") setDrawer("import"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 2026-08-14 (CEO): "do bucket banao — FRESH (inquiry, jab tak batch assign nahi) aur
  // ENROLLED (batch se billing tak ki poori journey, current status ke saath)".
  // QA-021 (-68): the whole derivation moved VERBATIM to lib/candidate-journey.ts — the drop
  // verb stamps "Dropped (at <stage>)" with the same function this page renders with, so the
  // two can never disagree (the QA-133/138 dual-copy lesson, third time). Comments preserved
  // there: CEO 14/08 [28:12] dropout vs Fresh, QA-069 result-outranks-lifecycle, [29:36]
  // Fresh's own journey, 15/08 fee-stage removal.
  const isFresh = (r: any) => isFreshCandidate(r);
  // QA-1817: archived rows used to fall into whichever of these two buckets they'd normally land
  // in and render identically to an active row (no badge, no exclusion) — so archiving a candidate
  // looked like the button did nothing. They now get their own bucket and leave both of these.
  const freshItems = items.filter((r: any) => isFresh(r) && !r.archived_at);
  const enrolledItems = items.filter((r: any) => !isFresh(r) && !r.archived_at);
  const archivedItems = items.filter((r: any) => !!r.archived_at);
  const bucketItems = bucket === "Fresh" ? freshItems : bucket === "Enrolled" ? enrolledItems : archivedItems;
  const journeyOf = (r: any): string => sharedJourneyOf({ ...r, active_batch_status: r.active_batch?.status });
  const freshJourneyOf = (r: any): string => sharedFreshJourneyOf(r);
  const LIFECYCLE_TAGS = bucket === "Fresh" ? FRESH_TAGS : bucket === "Enrolled" ? JOURNEY_TAGS : [];
  // 2026-08-13 (Umesh): a candidate in a batch HAS that batch's programme — "No programme"
  // only when neither the row nor an active membership carries one.
  const progOf = (r: any) => r.program ?? r.active_batch?.program ?? null;
  const tagOf = (r: any): string[] => {
    const tags = [bucket === "Fresh" ? freshJourneyOf(r) : journeyOf(r)];
    if (!progOf(r)) tags.push("No programme");
    if ((r.interested_programs?.length ?? 0) > 1) tags.push("Multi-interest");
    // QA-945: ADDITIVE, like the two above, never a value in the stage ladder. Where someone has
    // reached and whether they want this intake are different questions, and a future-interested
    // candidate can already be Registered on Portal - that combination IS the lead worth calling
    // back, so both facts have to be visible at once.
    if (isFutureInterest(r)) tags.push(FUTURE_INTEREST_TAG);
    return tags;
  };
  const tagCount = (t: string) => bucketItems.filter((r) => tagOf(r).includes(t)).length;
  const shown = tag ? bucketItems.filter((r) => tagOf(r).includes(tag)) : bucketItems;

  function toggle(id: string) {
    const s = new Set(selected);
    if (s.has(id)) s.delete(id); else s.add(id);
    setSelected(s);
  }

  // Sheet-imported rows carry sheet mistakes (wrong phone, synthetic DOB from an "age" column,
  // fuzzy-matched location) — the row itself opens the same form for correction. Form population,
  // validation and save now live in CandidateEditDrawer (QA-1436) — this just records which record
  // and hands it the already-loaded row so it skips a redundant fetch.
  function openEdit(r: any) {
    setEditId(r._id);
    setEditRecord(r);
    setDrawer("edit");
  }

  // QA-892 (-230, Umesh 24/08: "purana batch hai naa aur humko actual data chaiye"). A batch that
  // already began counts its roster from the day it began, not from today — otherwise Rule 29 reads
  // every real day as "not on the roster" and the attendance the centre actually holds cannot be
  // entered at all. The server does that for us now; this says it out loud BEFORE the press, because
  // it changes which days the operator will be able to fill in afterwards, and the old behaviour
  // failed silently — nothing told them until they sat down to enter attendance weeks later.
  async function bulkAssign(batch: any) {
    // QA-957 (-231 cycle 3): ask the SERVER, do not re-derive from a date. Cycle 2 moved the roster
    // rule onto the `backdated_start` / `auto_activated` audit record but left this line computing
    // "started on a past day" — true of nearly every running batch — so on an ordinary batch the
    // dialog below promised a back-dated enrolment while the server recorded today. A false sentence
    // at the exact moment the operator is deciding. `start_recorded_after_the_fact` is that same
    // server answer, carried on the row by `GET /api/batches`.
    const isBackdated = batch?.start_recorded_after_the_fact === true;
    // -235: an explicit date the operator typed beats every derived default, on this door and on the
    // roster door both — the automatic default can only ever infer, and QA-958/965 measured it missing
    // the batches that were activated from evidence rather than by the override.
    const typed = assignJoinOn.trim();
    if (typed && !window.confirm(
      `These ${selected.size} candidate(s) will be counted on ${batch.code}'s roster from ${fmtDate(typed)}.\n\n` +
      `Their attendance can then be entered from that day onward.`,
    )) return;
    if (!typed && isBackdated && !window.confirm(
      `${batch.code} already started on ${fmtDate(batch.actual_start)}.\n\n` +
      `These ${selected.size} candidate(s) will be counted on the roster from that day, not from today — ` +
      `so their attendance can be entered for the days the batch actually ran.\n\n` +
      `If someone genuinely joined later, set a joining date at the top of this panel instead.`,
    )) return;
    try {
      const res = await api("/api/candidates/assign", { method: "POST", json: { batch: batch._id, candidate_ids: [...selected], joined_on: typed || undefined, mobiliser: assignMob || undefined } });
      const failed = res.results.filter((r: any) => !r.ok);
      const notes: string[] = [];
      if (failed.length) notes.push(`${failed.length} failed: ${failed[0].error}`);
      if (res.warnings?.length) notes.push(`Eligibility warnings — ${res.warnings.join(" · ")}`);
      // Say which day they landed on, not just that it worked. On a backdated batch that date is the
      // whole point of the enrolment, and it is the one thing the operator cannot see from the grid.
      const landed = res.results.find((r: any) => r.ok && r.joined_on)?.joined_on;
      if ((isBackdated || typed) && landed) notes.push(`counted on the roster from ${fmtDate(landed)}`);
      if (notes.length) setError(`${res.assigned} assigned. ${notes.join(" | ")}`);
      setSelected(new Set()); setDrawer(""); load();
    } catch (e: any) { setError(e.message); }
  }

  // 2026-08-11: SIDH registration link per candidate. 2026-08-12 (Manish): rural candidates are
  // not reliably on WhatsApp, so the same link goes out over SMS too — `channel` picks which.
  async function sendSidhLink(c: any, channel: "wa" | "sms") {
    try {
      const d = await api("/api/defaults");
      const url = d.item?.sidh_url || "https://www.skillindiadigital.gov.in/";
      const msg = `Hello ${c.name}! Please register for your training on the Skill India portal: ${url}`;
      const href = channel === "wa" ? waLink(c.phone, msg) : smsLink(c.phone, msg);
      if (!href) { setError(`${c.name} has no usable 10-digit mobile number.`); return; }
      window.open(href, "_blank");
      await api(`/api/candidates/${c._id}`, { method: "PATCH", json: { sidh_status: "Link Sent", sidh_link_sent_at: new Date().toISOString() } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  // R8 (QA-2845, Manish: "naam, number, phone, email ... download"; Umesh: "jo jo column us table mai
  // selected ho vo download ho jaayee"). DataTable hands over the columns it is SHOWING, in order, and
  // every row that survives its search and filters - not just the page on screen. The ids are a request:
  // the server re-applies the centre scope and refuses anything outside the shared column list
  // (lib/candidate-columns.ts), so this button cannot widen what the caller may see.
  async function downloadTable(v: { visibleKeys: string[]; rows: any[] }) {
    const cols = v.visibleKeys.filter((k) => CANDIDATE_COLUMN_KEYS.includes(k));
    if (!cols.length) { setError("Show at least one column to download."); return; }
    setExporting(true);
    try {
      const res = await fetch(`${BASE_PATH}/api/candidates/export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cols, ids: v.rows.map((r: any) => r._id), location: fLoc || undefined }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Download failed (${res.status})`); }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = `candidates-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setError("");
    } catch (e: any) { setError(e.message); }
    finally { setExporting(false); }
  }

  // Bulk SMS for the filtered list — the gateway-ready CSV, since sending 60 links by hand is
  // not a thing anyone will do.
  async function downloadBulkSms() {
    try {
      const d = await api("/api/defaults");
      const url = d.item?.sidh_url || "https://www.skillindiadigital.gov.in/";
      const targets = items.filter((r: any) => r.sidh_status !== "Registered");
      if (!targets.length) { setError("Every candidate in this view is already registered."); return; }
      const csv = bulkSmsCsv(targets, (t: any) => `Hello ${t.name}! Please register for your training on the Skill India portal: ${url}`);
      const skipped = unsendableCount(targets);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = `sms-sidh-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setError(skipped ? `Downloaded. ${skipped} candidate(s) skipped — no usable mobile number.` : "");
    } catch (e: any) { setError(e.message); }
  }

  async function markSidhRegistered(c: any) {
    try {
      await api(`/api/candidates/${c._id}`, { method: "PATCH", json: { sidh_status: "Registered", sidh_registered_on: new Date().toISOString(), sidh_failure_reason: "" } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  // -135 (QA-283, Umesh 19/08): "ab document dobara mark nahi kar payenge, SIDH portal pe sab kar
  // liya." For a cohort that ran before this ERP existed there is no way to re-mark the documents
  // here, so the only honest route is a person saying so. Confirm before writing, because this is
  // somebody asserting a fact about a real student's paperwork — and the server, not this call,
  // records who said it and when.
  async function markSidhDocsVerified(c: any, on: boolean) {
    if (on && !window.confirm(`Confirm that ${c.name}'s documents were completed on the Skill India portal?\n\nThis is your word, not something the system worked out — it will be recorded against your name.`)) return;
    try {
      await api(`/api/candidates/${c._id}`, { method: "PATCH", json: { sidh_docs_verified: on } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  // GD-81: a refused registration goes into its own queue WITH the why — "registration ho hi
  // nahi paya, to main time kyun waste karun… doosri queue mein dalunga".
  async function markSidhFailed(c: any) {
    const reason = window.prompt(`Why did the portal refuse ${c.name}'s registration?\n(e.g. OTP not received, Aadhaar mismatch, already registered elsewhere)`);
    if (reason == null) return; // cancelled
    if (!reason.trim()) { setError("A failed registration needs the reason — the queue is useless without it."); return; }
    try {
      await api(`/api/candidates/${c._id}`, { method: "PATCH", json: { sidh_status: "Registration Failed", sidh_failure_reason: reason.trim() } });
      load();
    } catch (e: any) { setError(e.message); }
  }

  // GD-70: one click from the row to the portal itself. Cross-site prefill is not possible from
  // a browser; opening the right portal with the row on screen is the practical version.
  async function openSidhPortal() {
    try {
      const d = await api("/api/defaults");
      window.open(d.item?.sidh_url || "https://www.skillindiadigital.gov.in/", "_blank");
    } catch (e: any) { setError(e.message); }
  }

  // 2026-08-11: per-location public self-registration link. 2026-08-13 (Umesh): alert()
  // text can't be selected — the link now lands in a panel with a selectable input.
  async function loadHealth() {
    setHealth(null); setHealthSel(new Set()); setDrawer("health");
    try { setHealth(await api("/api/candidates/portal-id-health")); }
    catch (e: any) { setError(e.message); setDrawer(""); }
  }
  async function applyHealth() {
    const body = { set_null: [] as string[], copy: [] as string[], rematch: [] as string[] };
    for (const k of healthSel) { const [kind, id] = k.split(":"); (body as any)[kind]?.push(id); }
    setHealthBusy(true);
    try {
      const res = await api("/api/candidates/portal-id-health", { method: "POST", json: body });
      // re-read the PLAN rather than trusting the screen: refusals are the interesting part
      setHealth({ ...(await api("/api/candidates/portal-id-health")), last_apply: res });
      setHealthSel(new Set()); load();
    } catch (e: any) { setError(e.message); }
    setHealthBusy(false);
  }
  // 2026-08-24 (Umesh): "it should confirm location and program too jisse jo candidate register krega
  // uska location and program pre fixed rhegaa. vo khud nhi select krega."
  //
  // This used to mint straight off the LIST FILTER, which is why no programme was ever attached: the
  // filter has a centre and nothing else, so there was nowhere for the second answer to come from and
  // the field was simply never sent. A link that decides a student's job role is worth one screen.
  function openRegLink() {
    setRegForm({ location: fLoc || "", program: "" });
    setShareLink(""); setRegShared(null); setError("");
    setDrawer("reglink");
  }
  async function mintRegLink() {
    if (regBusy) return;
    setRegBusy(true);
    try {
      // Reuse has to match on BOTH now. Matching on the centre alone would hand back a link pinned to
      // a DIFFERENT job role than the one just picked, and it would look right — same centre, live
      // token, copies fine. The list route filters on purpose+location only (it has no programme
      // filter), so the second half of the match is made here.
      const existing = await api(`/api/public-tokens?purpose=register&location=${regForm.location}`);
      const active = existing.items?.find((t: any) =>
        t.active && String(t.program?._id ?? t.program ?? "") === String(regForm.program));
      const t = active ?? (await api("/api/public-tokens", {
        method: "POST", json: { purpose: "register", location: regForm.location, program: regForm.program },
      })).item;
      const link = `${window.location.origin}${BASE_PATH}/p/register/${t.token}`;
      await copyText(link); // best-effort auto-copy; the panel is the guarantee
      setRegShared({
        location: locations.find((l) => l._id === regForm.location)?.name ?? "this centre",
        program: programs.find((p) => p._id === regForm.program)?.name ?? "this programme",
        reused: !!active,
      });
      setError(""); setShareLink(link); setDrawer("");
    } catch (e: any) { setError(e.message); }
    setRegBusy(false);
  }

  // Excel import steps
  // QA-110: the same sheet shape shouldn't be re-mapped by hand every time — the last
  // mapping is remembered per column-set (localStorage; purely a convenience, server unchanged).
  // QA-146: key bumped to -v2 — the old key held the poisoned CHI-ITI mapping (real phone
  // under __EMPTY_4) in the operator's browser and would have re-applied it silently.
  const mapMemory = (columns: string[]) => {
    try {
      localStorage.removeItem("erp-import-map-candidates");
      const saved = JSON.parse(localStorage.getItem("erp-import-map-candidates-v2") ?? "null");
      if (saved?.sig === [...columns].sort().join("|")) return saved.mapping as Record<string, string>;
    } catch {}
    return null;
  };
  const clearMapMemory = () => { try { localStorage.removeItem("erp-import-map-candidates-v2"); } catch {}; setImportState((s: any) => ({ ...s, mapping: {}, remembered: false })); };
  async function importUpload(file: File) {
    const fd = new FormData();
    fd.append("file", file); fd.append("location", importState.location); fd.append("program", importState.program);
    try {
      const res = await api("/api/candidates/import", { method: "POST", body: fd });
      const remembered = mapMemory(res.columns ?? []);
      setImportState((s: any) => ({ ...s, file, columns: res.columns, mapping: remembered ?? {}, remembered: !!remembered, total: res.total }));
    } catch (e: any) { setError(e.message); }
  }
  async function importConfirm(preview: boolean) {
    const fd = new FormData();
    fd.append("file", importState.file); fd.append("location", importState.location); fd.append("program", importState.program);
    fd.append("mapping", JSON.stringify(importState.mapping));
    // 15/08 (Umesh): unknown columns are accepted by default — the operator unticks to ignore.
    if (importState.accept_unknown !== false) fd.append("accept_unknown", "1");
    if (!preview) fd.append("confirm", "1");
    // qa-import-into-batch (-325): the optional batch, and (on commit only) exactly the ticked holders.
    if (canAssignCandidate && importState.batch_id) {
      fd.append("batch", importState.batch_id);
      if (importState.mobiliser) fd.append("mobiliser", importState.mobiliser);
      if (!preview) fd.append("assign_holders", JSON.stringify(importState.assign_holders ?? []));
    }
    try {
      const res = await api("/api/candidates/import", { method: "POST", body: fd });
      if (preview) setImportState((s: any) => ({ ...s, preview: res, force_bad: false, assign_holders: [] }));
      else {
        // QA-146: never MEMORIZE a mapping whose preview showed majority-invalid phones —
        // the remembered CHI-ITI mapping would have re-applied itself to every next sheet.
        const bad = (res.phone_invalid_count ?? importState.preview?.phone_invalid_count ?? 0) >= Math.max(1, Math.ceil((importState.preview?.valid ?? 0) / 2));
        if (!bad) { try { localStorage.setItem("erp-import-map-candidates-v2", JSON.stringify({ sig: [...(importState.columns ?? [])].sort().join("|"), mapping: importState.mapping ?? {} })); } catch {} }
        setDrawer(""); setImportState({});
        // qa-import-into-batch (-325): with a batch chosen the importer has already done the adding, in
        // the same request, and its answer is the truth - so the summary below is built from batch_result
        // and never from what the preview promised. (This replaced QA-896's after-the-fact confirm().)
        const br = res.batch_result;
        if (br) {
          const refused: any[] = br.refused ?? [];
          const skipped: any[] = br.holders_skipped ?? [];
          const notAdded = (br.created_not_assigned ?? []).length;
          setError(
            `${br.created} new candidate${br.created === 1 ? "" : "s"} created. ` +
            `${br.assigned_new + br.assigned_existing} added to ${br.batch?.code ?? "the batch"} (${br.assigned_new} new, ${br.assigned_existing} already in the system).` +
            (notAdded ? ` ${notAdded} created but not added.` : "") +
            (skipped.length ? ` ${skipped.length} existing candidate${skipped.length === 1 ? "" : "s"} left as they were.` : "") +
            (refused.length ? ` ${refused.length} refused: ${refused.slice(0, 3).map((r: any) => `row ${r.row} - ${r.reason}`).join(" | ")}${refused.length > 3 ? " | ..." : ""}` : "") +
            ((br.warnings ?? []).length ? ` Note: ${(br.warnings as string[]).slice(0, 2).join(" | ")}` : ""),
          );
        }
        load();
      }
    } catch (e: any) { setError(e.message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Candidates <span className="text-sm font-normal text-gray-400">(pool)</span></h1>
        <div className="flex flex-wrap gap-2">
          <select className={inputCls + " max-w-64"} value={fLoc} onChange={(e) => setFLoc(e.target.value)}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l._id} value={l._id} title={l.name}>{l.name}</option>)}
          </select>
          <Btn kind="ghost" onClick={() => { setImportState({}); setDrawer("import"); }}>Import Excel</Btn>
          {/* -155 (QA-427): identity data goes wrong quietly; this is where it is seen and fixed. */}
          <Btn kind="ghost" onClick={loadHealth}>Portal ID health</Btn>
          <Btn kind="ghost" onClick={openRegLink}>Self-reg link</Btn>
          {/* 2026-08-13 (Umesh): one public door for every candidate — share it anywhere. */}
          <CopyBtn text={`${typeof window !== "undefined" ? window.location.origin : ""}${BASE_PATH}/p/me`}
            className="rounded-lg border border-gray-300 px-3.5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap">
            Candidate portal link
          </CopyBtn>
          <Btn kind="ghost" onClick={downloadBulkSms}>Bulk SMS file</Btn>
          <a href={`${BASE_PATH}/api/candidates/export-sidh${fLoc ? `?location=${fLoc}` : ""}`}
            className="flex h-9 items-center rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:border-blue-300 hover:text-blue-700"
            title="Excel in the SIDH CRM's format — upload it in the assisted-registration console">
            Export for SIDH CRM
          </a>
          <Btn onClick={() => setDrawer("add")}>Add Candidate</Btn>
        </div>
      </div>
      <ErrorBanner msg={error} onDismiss={() => setError("")} />
      {shareLink && (
        <ShareLinkPanel label="Self-registration link" link={shareLink}
          hint={regShared
            ? `${regShared.reused ? "Existing link for" : "New link for"} ${regShared.location} · ${regShared.program}. Share it on WhatsApp — the candidate fills their own details and does not pick the centre or the programme.`
            : "Share it on WhatsApp — candidates fill their own details."}
          onDismiss={() => { setShareLink(""); setRegShared(null); }} />
      )}
      {/* CEO: Fresh = inquiry se batch-assign tak; Enrolled = batch se billing tak. */}
      <Tabs tabs={[`Fresh Candidates (${freshItems.length})`, `Enrolled Candidates (${enrolledItems.length})`, `Archived Candidates (${archivedItems.length})`]}
        active={bucket === "Fresh" ? `Fresh Candidates (${freshItems.length})` : bucket === "Enrolled" ? `Enrolled Candidates (${enrolledItems.length})` : `Archived Candidates (${archivedItems.length})`}
        onChange={(t) => { setBucket(t.startsWith("Fresh") ? "Fresh" : t.startsWith("Enrolled") ? "Enrolled" : "Archived"); setTag(""); }} />
      <FilterPills active={tag} onChange={(v) => setTag(v === tag ? "" : v)}
        options={[
          { value: "", label: "All", count: bucketItems.length },
          ...LIFECYCLE_TAGS.map((t) => ({
            value: t, label: t, count: tagCount(t),
            // Mutually exclusive CURRENT states — a zero on an earlier stage while a later
            // one is full means everyone moved through, not a broken funnel (N02).
            title: {
              "Fresh Lead": "Inquiry stage — Skill India registration not started",
              "Portal Link Sent": "Registration link sent (WhatsApp/SMS) — waiting on the candidate",
              "Registered on Portal": "Skill India registration done — ready for batch assignment",
              "Dropped": "Left/removed",
              "Enrollment in progress": "Placed into a batch; registration/KYC/acceptance still running",
              "Training Ongoing": "Enrolled on a batch that is currently Active",
              "Training Completed": "Their batch finished training; result not final yet",
              "Result Awaited": "Assessment done, awaiting the recorded result",
              "Certified": "Passed — certificate issued or on its way",
              "Dropout": "Enrolled but left before completing the training (CEO stage, set from admin via the roster drop)",
              "Failed": "Completed the training and did not pass",
              "Absent at Assessment": "Did not appear for the assessment — result recorded as Absent",
            }[t as string],
          })),
          { value: "No programme", label: "No programme", count: tagCount("No programme") },
          { value: "Multi-interest", label: "Multi-interest", count: tagCount("Multi-interest") },
          // QA-945 (Umesh): "team ko ye help kregi ki future interested walo se jitna abhi data
          // possible hai vo le legi aur baad mai dobara call kreke convert kr skti hai."
          { value: FUTURE_INTEREST_TAG, label: FUTURE_INTEREST_TAG, count: tagCount(FUTURE_INTEREST_TAG),
            title: "Told us they want the Upcoming batch. They cannot be enrolled until that is changed — which is the point: they stay in the pool as a lead to call back, instead of being lost or wrongly enrolled." },
        ]} />
      {selected.size > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          {bucket === "Archived" ? (
            // candidates-bulk-archive-restore-ux: an already-archived selection has nothing to
            // Assign - QA-1801 already excludes them from that action - so this bar offers
            // Restore here instead, never Assign.
            canDeleteCandidate && (
              <Btn small onClick={async () => {
                const ids = [...selected];
                const res = await api("/api/candidates/bulk-unarchive", { method: "POST", json: { candidate_ids: ids } });
                const failed = (res.results as any[]).filter((r) => !r.ok);
                setSelected(new Set());
                load();
                if (failed.length) setError(`${res.restored} restored, ${failed.length} failed: ${failed[0].error}`);
              }}>Restore Selected</Btn>
            )
          ) : (
            <>
              <Btn small onClick={() => setDrawer("assign")}>Assign to Batch</Btn>
              {canDeleteCandidate && (
                <Btn small kind="ghost" onClick={async () => {
                  const ids = [...selected];
                  const reason = window.prompt(`Archive ${ids.length} selected candidate(s)?\n\nThe records and their documents are KEPT — they move out of active use.\n\nReason:`);
                  if (reason === null) return;
                  let res = await api("/api/candidates/bulk-archive", { method: "POST", json: { candidate_ids: ids, reason } });
                  let failed = (res.results as any[]).filter((r) => !r.ok);
                  const needsConfirm = failed.filter((r) => String(r.error || "").includes("confirm to archive anyway"));
                  if (needsConfirm.length && window.confirm(`${needsConfirm.length} of them have batch history - archive anyway?\n\n(their batch record stays; only the candidate is archived)`)) {
                    const retryIds = needsConfirm.map((r) => r.candidate);
                    const res2 = await api("/api/candidates/bulk-archive", { method: "POST", json: { candidate_ids: retryIds, reason, confirm_batch_history: true } });
                    const stillFailed = (res2.results as any[]).filter((r) => !r.ok);
                    res = { ...res, archived: res.archived + res2.archived };
                    failed = failed.filter((r) => !needsConfirm.includes(r)).concat(stillFailed);
                  }
                  setSelected(new Set());
                  load();
                  if (failed.length) setError(`${res.archived} archived, ${failed.length} failed: ${failed[0].error}`);
                }}>Archive Selected</Btn>
              )}
            </>
          )}
          <Btn small kind="ghost" onClick={() => setSelected(new Set())}>Clear</Btn>
        </div>
      )}
      <DataTable rows={shown}
        cardTitle={(r: any) => r.name}
        onRowClick={openEdit}
        loading={loading}
        defaultSort={{ key: "name", dir: "asc" }}
        initialSearch={sp.get("q") ?? ""}
        freeze={2}
        isSelected={(r: any) => selected.has(r._id)}
        // Stable identity for the saved column choice: it used to be derived from the column list, so
        // adding the optional columns below would have silently dropped everyone's saved picks.
        storageKey="candidates"
        // Archived rows never leave in a file (same rule as the SIDH export), so no button there.
        exportAction={bucket === "Archived" ? undefined : { busy: exporting, onClick: downloadTable }}
        columns={[
          { key: "_sel", label: "", mobile: false, render: (r: any) => (
              // QA-945 (Umesh): "select krne mai aana chaiye ki phle status update kro". The server
              // refuses a Future candidate at `addMemberChecked`, so without this the operator ticks
              // the box, presses Assign, and meets a 409 they could not have predicted. A disabled
              // box that explains itself is the difference between a rule and an obstacle.
              <input type="checkbox" checked={selected.has(r._id)} onChange={() => toggle(r._id)} onClick={(e) => e.stopPropagation()}
                title={isFutureInterest(r) ? "Interested in the Upcoming batch — change that on their record before adding them to this one." : undefined}
                disabled={isFutureInterest(r) || (r.lifecycle_status !== "Unassigned" && r.lifecycle_status !== "Dropped")} />
            ) },
          // QA-1817: the archived reason lives here, not in the row-action cell below — that cell is
          // pinned by QA-1010 to carry exactly one visibility decision (the delete right), and a
          // reason label is display, not a gate.
          { key: "name", label: "Name", sortable: true, sortValue: (r: any) => r.name, render: (r: any) => <NameCell name={r.name} sub={r.archived_at ? `Archived: ${r.archive_reason || "no reason given"}` : r.gender} /> },
          { key: "phone", label: "Phone" },
          {
            // R-H (CEO [11:29]): "If I click on location, I should be able to see the
            // location detail" — the cell is a real link, the row still opens the candidate.
            key: "location", label: "Location", sortable: true, sortValue: (r: any) => r.location?.name,
            render: (r: any) => r.location
              ? <Link className="text-blue-700 hover:underline" href={`/locations/${r.location._id ?? r.location}`} onClick={(e) => e.stopPropagation()}>{r.location.name}</Link>
              : "—",
          },
          {
            // R-H (CEO [12:00]): "you also mention here as a data point, batch number — and
            // when I click on that batch number, I should be able to see all the details".
            key: "batch", label: "Batch", mobile: false, sortable: true, sortValue: (r: any) => r.active_batch?.code ?? "",
            filterText: (r: any) => r.active_batch?.code ?? "",
            render: (r: any) => r.active_batch
              ? <Link className="text-blue-700 hover:underline" href={`/batches/${r.active_batch._id}`} onClick={(e) => e.stopPropagation()}>{r.active_batch.code}</Link>
              : <span className="text-gray-400">—</span>,
          },
          {
            key: "program", label: "Program", sortable: true, filterable: true, sortValue: (r: any) => progOf(r)?.name ?? "",
            // R-K (CEO [11:29]): the programme cell links to its detail page.
            render: (r: any) => r.program
              ? <Link className="text-blue-700 hover:underline" href={`/programs/${r.program._id ?? r.program}`} onClick={(e) => e.stopPropagation()}>{r.program.name}</Link>
              : (r.active_batch?.program
                ? <span title={`Via batch ${r.active_batch.code} — the row itself has no programme yet`}>{r.active_batch.program.name} <span className="text-[10px] text-gray-400">via {r.active_batch.code}</span></span>
                : <Chip value="No programme" />),
          },
          {
            // CEO terminology: Fresh bucket shows the pool state; Enrolled bucket shows the
            // JOURNEY (Enrollment in progress → Training Ongoing → Training Completed →
            // Result Awaited → Certified / Dropout / Failed).
            // QA-021: a dropped row NAMES the stage the journey ended at, trainer-style.
            key: "lifecycle_status", label: bucket === "Fresh" ? "Stage" : "Journey status", sortable: true,
            sortValue: (r: any) => bucket === "Fresh" ? freshJourneyOf(r) : journeyOf(r),
            filterText: (r: any) => bucket === "Fresh" ? freshJourneyOf(r) : journeyOf(r),
            render: (r: any) => {
              const j = bucket === "Fresh" ? freshJourneyOf(r) : journeyOf(r);
              // QA-1052 (qa-235 checker): the manifest for this unit CLAIMED a chip here and there
              // was none — `tagOf()` fed only the pill counts and the filter, so the row itself said
              // "Fresh Lead" and nothing about availability. Measured in a browser, not read.
              // Umesh's ask was "unn candidates ka status bhi proper aa jaana chaiyee", and a status
              // you can only see by clicking a filter is not the row telling you.
              // Rendered BESIDE the stage, never instead of it: where someone has reached and whether
              // they want this intake are different questions, which is the whole reason this field is
              // a separate axis and not a lifecycle value.
              const stage = ["Dropped", "Dropout"].includes(j) && r.dropped_from_stage
                ? <span title={r.dropped_reason ? `Reason: ${r.dropped_reason}` : undefined}><Chip value={`${j} (at ${r.dropped_from_stage})`} /></span>
                : <Chip value={j} />;
              if (!isFutureInterest(r)) return stage;
              return (
                <span className="flex flex-wrap items-center gap-1">
                  {stage}
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                    title="Told us they want the Upcoming batch. They cannot be added to one until this is changed — the row action does it in a click.">
                    {FUTURE_INTEREST_TAG}
                  </span>
                </span>
              );
            },
          },
          {
            key: "eligibility", label: "Eligible",
            filterText: eligibilityTextOf,
            // -134 (QA-283, Umesh 19/08): "jinke training ongoing hai, wahan par unverified likha
            // hai … lekin agar training ongoing hai toh iska bhi toh kuch relevance hai?" Eligibility
            // is a question asked BEFORE somebody joins — is this person allowed on a batch. Once
            // they are ON one, the question has been answered by the enrolment itself, and a chip
            // asking it again is noise on every row of a running cohort. So it stops once they are
            // enrolled. "Not eligible" is NOT hidden: that is a live problem whenever it appears.
            render: (r: any) => {
              if (!r.eligibility) return null;
              if (!r.eligibility.eligible) {
                return <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700" title={r.eligibility.reasons.join("; ")}>Not eligible</span>;
              }
              const enrolled = r.lifecycle_status && r.lifecycle_status !== "Unassigned";
              if (r.sidh_docs_verified) {
                return <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700" title="Documents were completed on the Skill India portal and confirmed here by a person — they cannot be re-marked in this system.">Verified on SIDH</span>;
              }
              if (r.eligibility.unknown?.length && !enrolled) {
                return <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500" title={r.eligibility.unknown.join("; ")}>Unverified</span>;
              }
              return <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700">Eligible</span>;
            },
          },
          {
            key: "sidh_status", label: "SIDH", render: (r: any) => (
              <span className="flex items-center gap-1.5">
                <Chip value={r.sidh_status ?? "Not Registered"} />
                {r.sidh_status === "Registration Failed" && r.sidh_failure_reason && (
                  <span className="text-[11px] text-red-600" title={r.sidh_failure_reason}>({r.sidh_failure_reason.slice(0, 24)}{r.sidh_failure_reason.length > 24 ? "…" : ""})</span>
                )}
                {/* -135 (QA-283): the mark, where the other SIDH actions already are. Offered on a
                    candidate who has an open eligibility question and nothing else to answer it. */}
                {r.eligibility?.eligible && r.eligibility?.unknown?.length > 0 && (
                  r.sidh_docs_verified
                    ? <button className="text-[11px] font-medium text-gray-500 hover:underline" title="Undo — this removes your confirmation and the record of who gave it"
                        onClick={(e) => { e.stopPropagation(); markSidhDocsVerified(r, false); }}>undo SIDH ✓</button>
                    : <button className="text-[11px] font-medium text-green-700 hover:underline" title="Their documents were completed on the Skill India portal and cannot be re-marked here"
                        onClick={(e) => { e.stopPropagation(); markSidhDocsVerified(r, true); }}>docs on SIDH ✓</button>
                )}
                {r.sidh_status !== "Registered" && (
                  <>
                    <button className="text-[11px] font-medium text-blue-700 hover:underline" title="Send registration link on WhatsApp"
                      onClick={(e) => { e.stopPropagation(); sendSidhLink(r, "wa"); }}>WhatsApp</button>
                    <button className="text-[11px] font-medium text-indigo-700 hover:underline" title="Send the same link by SMS — for candidates who do not use WhatsApp"
                      onClick={(e) => { e.stopPropagation(); sendSidhLink(r, "sms"); }}>SMS</button>
                    <button className="text-[11px] font-medium text-gray-600 hover:underline" title="Open the SIDH portal"
                      onClick={(e) => { e.stopPropagation(); openSidhPortal(); }}>Portal↗</button>
                    <button className="text-[11px] font-medium text-green-700 hover:underline" title="Mark as registered on the SIDH portal"
                      onClick={(e) => { e.stopPropagation(); markSidhRegistered(r); }}>✓ Reg.</button>
                    {r.sidh_status !== "Registration Failed" && (
                      <button className="text-[11px] font-medium text-red-600 hover:underline" title="The portal refused this registration — record why"
                        onClick={(e) => { e.stopPropagation(); markSidhFailed(r); }}>✗ Failed</button>
                    )}
                  </>
                )}
              </span>
            ),
          },
          ...(role === "Enrollment" ? [] : [
            { key: "source", label: "Source", mobile: false, filterable: true, filterText: (r: any) => r.source ?? "Entered in ERP", render: (r: any) => <SourceCell source={r.source} /> },
          ]),
          // R8: the optional columns - offered in the Columns picker, hidden until ticked, and built from
          // the SAME list the Excel door reads (lib/candidate-columns.ts), so the table can never offer a
          // column the file cannot carry or the other way round. No government number is on that list.
          ...CANDIDATE_COLUMNS.filter((c) => !c.defaultVisible).map((c) => ({
            key: c.key, label: c.label, mobile: false, hidden: true, sortable: true,
            sortValue: (r: any) => c.value(r), filterText: (r: any) => c.value(r),
            render: (r: any) => c.value(r) || <span className="text-gray-400">—</span>,
          })),
          {
            // 2026-08-24 (QA-904) — THE ACTUAL COMPLAINT. Umesh: "abhi candidate details edit and
            // delete nhi hoo paa rhi hai naa". Both verbs existed: the row has opened the edit drawer
            // on click since it was written, and Delete sat at the bottom of that drawer. Neither was
            // VISIBLE. Nothing on the row said it was clickable, so the feature was unreachable in
            // the only sense that matters to the person using it.
            // The Trainers directory already does this correctly (trainers/page.tsx) - same shape,
            // copied rather than reinvented, so the two lists behave alike.
            // candidates-bulk-archive-restore-ux: `freeze` forces table-layout:fixed on the WHOLE
            // table (ui.tsx:576-586, needed so sticky offsets are computable), which means every
            // unlabeled action column's floor (48px, ui.tsx colFloor) is now the column's REAL
            // width, not just a minimum a browser in auto-layout would have grown past. Without
            // this the Edit+Archive buttons here overflowed into the next column's cell and
            // physically intercepted its clicks - found by the rendered-suite crashing on exactly
            // that.
            key: "_edit", label: "", minWidth: 180, render: (r: any) => (
              <span onClick={(e) => e.stopPropagation()} className="flex items-center gap-1">
                <Btn small kind="ghost" onClick={() => openEdit(r)}>Edit</Btn>
                {/* QA-1817/candidates-bulk-archive-restore-ux: exactly ONE conditional here still -
                    the delete right (QA-1010) - and which VERB it offers is a status choice made
                    inside it, not a second gate: an already-archived row has nothing left to
                    archive, so it offers Restore instead. The label always says what the button
                    does — it used to still read "Delete" after QA-1792/QA-1800 made the action
                    archive, not erase. */}
                {canDeleteCandidate && (r.archived_at ? (
                  <Btn small kind="ghost" onClick={async () => {
                    try {
                      await api(`/api/candidates/${r._id}/unarchive`, { method: "POST" });
                      load();
                    } catch (e: any) { setError(e.message); }
                  }}>Restore</Btn>
                ) : (
                  <Btn small kind="ghost" onClick={async () => {
                    // QA-1795/QA-1798: this used to promise permanent deletion "and their documents
                    // go too" - untrue since QA-1792, so the button was lying about what it does. It
                    // archives now, and the reason the client asked for ("with proper reason") is
                    // collected HERE, because the API accepting a reason nobody can supply meant every
                    // archive read "no reason given".
                    const reason = window.prompt(`Archive "${r.name}" (${r.phone})?

The record and their documents are KEPT — they move out of active use.

Reason:`);
                    if (reason === null) return;
                    // QA-1800 (Umesh: "yes with confirmation"): a candidate WITH batch history can
                    // now be archived too - the server answers 409 naming that history instead of
                    // refusing outright, and this asks a SECOND time before retrying with the
                    // acknowledgement, so the operator sees what they are agreeing to.
                    try {
                      await api(`/api/candidates/${r._id}`, { method: "DELETE", json: { reason } });
                      load();
                    } catch (e: any) {
                      if (String(e.message || "").includes("confirm to archive anyway")) {
                        if (!window.confirm(`${e.message}

Archive anyway?`)) return;
                        try {
                          await api(`/api/candidates/${r._id}`, { method: "DELETE", json: { reason, confirm_batch_history: true } });
                          load();
                        } catch (e2: any) { setError(e2.message); }
                      } else {
                        setError(e.message);
                      }
                    }
                  }}>Archive</Btn>
                ))}
              </span>
            ),
          },
          // Sub-unit D (qa-candidates-purge): the PERMANENT delete gets its own column, present only for
          // holders of candidates.purge. It is kept out of the _edit cell on purpose: that cell carries
          // exactly one access decision (candidates.delete, QA-1010/QA-1061), and erasure must never be
          // offered under the archive right. Within the column the only choice is a STATUS one - an
          // active row has nothing to purge until it is archived.
          ...(canPurgeCandidate ? [{
            key: "_purge", label: "", minWidth: 170, render: (r: any) => (
              <span onClick={(e) => e.stopPropagation()}>
                {r.archived_at ? <Btn small kind="danger" onClick={() => openPurge(r)}>Delete permanently…</Btn> : null}
              </span>
            ),
          }] : []),
          {
            // QA-021 (-68): Dropout is reachable from ANY stage now, not only a batch roster.
            // candidates-bulk-archive-restore-ux: same fixed-layout floor issue as _edit above -
            // this column can carry "Drop..." plus the future-interest conversion button.
            key: "_drop", label: "", minWidth: 160, render: (r: any) => (
              <span onClick={(e) => e.stopPropagation()}>
                {r.lifecycle_status === "Dropped"
                  ? <Btn small kind="ghost" onClick={async () => {
                      if (!window.confirm(`Reinstate ${r.name}? They go back to Unassigned in the Fresh pool.`)) return;
                      try { await api(`/api/candidates/${r._id}/drop`, { method: "POST", json: { undo: true } }); load(); }
                      catch (e: any) { setError(e.message); }
                    }}>Reinstate</Btn>
                  : <span title={r.active_batch && !canAssignCandidate ? "You do not have the right to change enrolment on this batch." : undefined}>
                      <Btn small kind="ghost" disabled={!!r.active_batch && !canAssignCandidate}
                        onClick={() => { setDropT(r); setDropForm({}); }}>Drop…</Btn>
                    </span>}
                {/* QA-945: the conversion Umesh described — "baad mai dobara call kreke convert kr
                    skti hai". One click on the row, because the alternative is opening a drawer,
                    finding one select among thirty fields and saving; a call-back queue worked
                    through twenty at a time will not survive that. */}
                {isFutureInterest(r) && (
                  <Btn small kind="ghost" onClick={async () => {
                    try { await api(`/api/candidates/${r._id}`, { method: "PATCH", json: { batch_interest: "Current" } }); load(); }
                    catch (e: any) { setError(e.message); }
                  }}>Move to the current batch</Btn>
                )}
              </span>
            ),
          },
        ]} empty="No candidates — add or import." />

      <Drawer error={error} open={!!dropT} onClose={() => setDropT(null)} title={dropT ? `Drop ${dropT.name}?` : ""}>
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            Currently at <b>{dropT ? (isFresh(dropT) ? freshJourneyOf(dropT) : journeyOf(dropT)) : ""}</b> — the drop
            is recorded at this stage, with your reason. {dropT?.active_batch ? "They are on a batch roster; the roster drop happens too (results already recorded stay)." : ""}
          </p>
          <Field label="Reason" required>
            {dropReasons.length > 0 && (
              <select className={inputCls} value={dropForm.pick ?? ""} onChange={(e) => setDropForm({ ...dropForm, pick: e.target.value, reason: e.target.value === "__other__" ? "" : e.target.value })}>
                <option value="">Select…</option>
                {dropReasons.map((d: any) => <option key={d._id} value={d.name}>{d.name}</option>)}
                <option value="__other__">Other…</option>
              </select>
            )}
            {(dropReasons.length === 0 || dropForm.pick === "__other__") && (
              <input className={inputCls + (dropReasons.length ? " mt-1.5" : "")} placeholder="Why did they leave?"
                value={dropForm.pick === "__other__" || dropReasons.length === 0 ? (dropForm.reason ?? "") : ""}
                onChange={(e) => setDropForm({ ...dropForm, reason: e.target.value })} />
            )}
          </Field>
          <Field label="Date (blank = today)"><input type="date" className={inputCls} value={dropForm.date ?? ""} onChange={(e) => setDropForm({ ...dropForm, date: e.target.value })} /></Field>
          <div className="flex gap-2">
            <Btn kind="danger" disabled={!(dropForm.reason ?? "").trim()} onClick={async () => {
              try {
                await api(`/api/candidates/${dropT._id}/drop`, { method: "POST", json: { reason: dropForm.reason.trim(), date: dropForm.date || undefined } });
                setDropT(null); load();
              } catch (e: any) { setError(e.message); }
            }}>Confirm Drop</Btn>
            <Btn kind="ghost" onClick={() => setDropT(null)}>Cancel</Btn>
          </div>
        </div>
      </Drawer>

      <Drawer error={purgeError} open={!!purgeT} onClose={() => setPurgeT(null)} title={purgeT ? `Permanently delete ${purgeT.name}?` : ""}>
        <div className="space-y-3">
          <p className="text-sm text-red-700">
            This removes the candidate record for good. It cannot be undone and there is no restore.
            The audit trail keeps only a masked summary (initials and the last 4 digits of the phone), and the
            person&apos;s earlier history and message log are masked too: who changed what, and when, stays.
            If the lead came from a watched sheet tab, that sheet row will not be imported again.
          </p>
          {purgeBlockers === null ? (
            <p className="text-sm text-gray-500">Checking whether this record can be permanently deleted…</p>
          ) : purgeBlockers.length > 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">This candidate cannot be permanently deleted yet:</p>
              <ul className="mt-1 list-disc pl-5">
                {purgeBlockers.map((b) => <li key={b.key}>{b.message}</li>)}
              </ul>
            </div>
          ) : null}
          <Field label={`Type the candidate's name (${purgeT?.name ?? ""}) to confirm`} required>
            <input className={inputCls} value={purgeForm.name} onChange={(e) => setPurgeForm({ ...purgeForm, name: e.target.value })} />
          </Field>
          <Field label="Reason" required>
            <input className={inputCls} placeholder="Why is this record being deleted permanently?" value={purgeForm.reason}
              onChange={(e) => setPurgeForm({ ...purgeForm, reason: e.target.value })} />
          </Field>
          <div className="flex gap-2">
            <Btn kind="danger"
              disabled={!purgeT || !purgeBlockers || purgeBlockers.length > 0 || purgeForm.name.trim() !== String(purgeT?.name ?? "").trim() || !purgeForm.reason.trim()}
              onClick={async () => {
                try {
                  await api(`/api/candidates/${purgeT._id}/purge`, { method: "POST", json: { confirm_name: purgeForm.name, reason: purgeForm.reason.trim() } });
                  setPurgeT(null); load();
                } catch (e: any) { setPurgeError(e.message); }
              }}>Delete permanently</Btn>
            <Btn kind="ghost" onClick={() => setPurgeT(null)}>Cancel</Btn>
          </div>
        </div>
      </Drawer>

      {/* QA-1436: form fields, validation, government-ID save semantics and the document block
          now live in CandidateEditDrawer (src/components/candidate-edit-drawer.tsx) — shared with
          the batch Enrollment tab's Edit button, so there is one copy of this instead of two. The
          already-loaded row is passed as `candidate` so opening Edit here costs no extra fetch. */}
      <CandidateEditDrawer
        open={drawer === "add" || drawer === "edit"}
        mode={drawer === "edit" ? "edit" : "add"}
        candidateId={editId}
        candidate={editRecord}
        locations={locations}
        programs={programs}
        canDelete={canDeleteCandidate}
        onClose={() => { setDrawer(""); setEditId(""); setEditRecord(null); }}
        onSaved={load}
      />

      {/* 2026-08-24 (Umesh): both answers, before the link exists. `offerable` with no second
          argument is deliberate on the programme picker — a retired programme may stay on a record
          that already points at one, but nothing NEW may start under it (-115/QA-221), and a
          registration link is as new as it gets. The API refuses a retired one too, so the picker and
          the door agree instead of the screen offering something the server will reject. */}
      <Drawer error={error} open={drawer === "reglink"} onClose={() => setDrawer("")} title="Self-registration link">
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            The link decides both — whoever opens it registers into <b>this centre</b> for <b>this programme</b>.
            They fill in their own details and choose neither.
          </p>
          <Field label="Centre" required>
            <select className={inputCls} value={regForm.location ?? ""} onChange={(e) => setRegForm({ ...regForm, location: e.target.value })}>
              <option value="">Select…</option>
              {offerable(locations, regForm.location).map((l) => <option key={l._id} value={l._id} title={l.name}>{l.name}</option>)}
            </select>
          </Field>
          <Field label="Programme" required>
            <select className={inputCls} value={regForm.program ?? ""} onChange={(e) => setRegForm({ ...regForm, program: e.target.value })}>
              <option value="">Select…</option>
              {offerable(programs).map((p) => { const t = `${p.name}${p.scheme ? ` (${p.scheme})` : p.code ? ` (${p.code})` : ""}`; return <option key={p._id} value={p._id} title={t}>{t}</option>; })}
            </select>
          </Field>
          <Btn disabled={regBusy || !regForm.location || !regForm.program} onClick={mintRegLink}>
            {regBusy ? "Preparing…" : "Get link"}
          </Btn>
          <p className="text-[11px] text-gray-500">
            A link already made for this exact centre and programme is reused, so re-sending it does not
            invalidate the copy somebody is already holding. Links shared before this change keep working —
            those still let the candidate pick their own programme.
          </p>
        </div>
      </Drawer>

      <Drawer error={error} open={drawer === "assign"} onClose={() => setDrawer("")} title={`Assign ${selected.size} candidates to batch`}>
        <div className="space-y-2">
          {/* -235: the roster door on the batch screen now asks for this date, and both doors run through
              addMemberChecked — so leaving it off here would recreate exactly the asymmetry ARCHITECTURE.md
              §3.1 records from QA-273, where a join rule shipped on one door and not the other. Blank keeps
              the existing automatic default, so nothing changes for anyone who ignores it. */}
          <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
            <Field label="Joined on (optional)">
              <input type="date" className={inputCls} value={assignJoinOn} max={istTodayInput()} onChange={(e) => setAssignJoinOn(e.target.value)} />
            </Field>
            <p className="mt-1 text-[11px] text-gray-500">
              Leave blank and each batch uses its own start date where it has one. Set it for a late joiner
              whose real joining day is not the day the batch began — the roster, and the days their
              attendance can be entered for, both count from here.
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
            <Field label="Mobiliser (optional)">
              <MobiliserPicker testId="assign-mobiliser" className={inputCls} mobilisers={allMobs} value={assignMob} onChange={setAssignMob} blankLabel="Not set (choose later)" />
            </Field>
            <p className="mt-1 text-[11px] text-gray-500">Who brought these students in. Only batches at that mobiliser&apos;s centres are listed. It can be changed later on the batch&apos;s Enrollment tab.</p>
          </div>
          {batches.filter(mobServes).map((b) => (
            <button key={b._id} onClick={() => bulkAssign(b)} className="flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left text-sm hover:bg-blue-50">
              <span>
                <span className="font-medium">{b.code}</span> · {b.location?.name} · {b.program?.name}
                {/* QA-892: a batch that already ran is the case where the join date is not today.
                    Saying so on the row means the operator sees it while CHOOSING, not only in the
                    confirmation after they have already decided. */}
                {/* QA-957: the server's own answer, not a date guess. Cycle 2 lit this note on every
                    batch whose start was simply in the past, which is nearly all of them, and told
                    the operator the roster would count from that day when it would not. */}
                {b.start_recorded_after_the_fact && (
                  <span className="ml-2 text-xs text-amber-700">started {fmtDate(b.actual_start)} — roster counts from that day</span>
                )}
              </span>
              <span className="text-xs text-gray-500">{b.roster_count}/{b.target_size} · <Chip value={b.status} /></span>
            </button>
          ))}
          {batches.length === 0 && <p className="text-sm text-gray-400">No open batches.</p>}
          {batches.length > 0 && !batches.some(mobServes) && <p className="text-sm text-gray-400">No open batch at this mobiliser&apos;s centres.</p>}
        </div>
      </Drawer>

      <Drawer error={error} open={drawer === "import"} onClose={() => setDrawer("")} title="Import candidates from Excel" wide>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Location" required>
              <select className={inputCls} value={importState.location ?? ""} onChange={(e) => setImportState({ ...importState, location: e.target.value, batch_id: "", mobiliser: "", preview: undefined, assign_holders: [] })}>
                <option value="">Select…</option>
                {offerable(locations, importState.location).map((l) => <option key={l._id} value={l._id} title={l.name}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Program" required>
              <select className={inputCls} value={importState.program ?? ""} onChange={(e) => setImportState({ ...importState, program: e.target.value, batch_id: "", preview: undefined, assign_holders: [] })}>
                <option value="">Select…</option>
                {offerable(programs).map((p) => { const t = `${p.name}${p.scheme ? ` (${p.scheme})` : p.code ? ` (${p.code})` : ""}`; return <option key={p._id} value={p._id} title={t}>{t}</option>; })}
              </select>
            </Field>
            {/* qa-import-into-batch (-325): optional. Only batches at THIS centre for THIS job role and still
                open (Planning / Ready / Active - `batches` is already filtered to those), and only for someone
                who may assign (the server enforces candidates.assign whatever this hides). */}
            {canAssignCandidate && importState.location && importState.program && (
              <Field label="Add to batch (optional)">
                <select className={inputCls} data-testid="import-batch" value={importState.batch_id ?? ""}
                  onChange={(e) => setImportState({ ...importState, batch_id: e.target.value, preview: undefined, assign_holders: [] })}>
                  <option value="">Do not add to a batch</option>
                  {batches
                    .filter((b: any) => String(b.location?._id ?? b.location) === String(importState.location) && String(b.program?._id ?? b.program) === String(importState.program))
                    .map((b: any) => <option key={b._id} value={b._id}>{b.code} ({b.status})</option>)}
                </select>
              </Field>
            )}
            {canAssignCandidate && importState.batch_id && (
              <Field label="Mobiliser for this file (optional)">
                <MobiliserPicker testId="import-mobiliser" className={inputCls} mobilisers={importMobs} value={importState.mobiliser ?? ""}
                  onChange={(v) => setImportState({ ...importState, mobiliser: v, preview: undefined })} blankLabel="Not set (choose later)" />
              </Field>
            )}
          </div>
          <a href={`${BASE_PATH}/api/candidates/template`} className="inline-block text-sm font-medium text-blue-700 hover:underline">⬇ Download sample sheet format</a>
          {importState.location && importState.program && !importState.columns && (
            <Field label="Excel file (.xlsx)" required>
              <input type="file" accept=".xlsx,.xls,.csv" className={inputCls} onChange={(e) => e.target.files?.[0] && importUpload(e.target.files[0])} />
            </Field>
          )}
          {importState.columns && (
            <>
              <p className="text-sm text-gray-600">{importState.total} rows found. Map columns → fields (name and phone required):</p>
              {importState.remembered && (
                <p className="text-xs text-blue-700">
                  Mapping pre-filled from your last import of this sheet shape — check it still fits.{" "}
                  <button className="underline" onClick={clearMapMemory}>Clear</button>
                </p>
              )}
              {/* QA-146: the CHI-ITI sheet had a blank header cell — SheetJS names such a column
                  __EMPTY_n and the real phone number lived there while the visible labels shifted
                  one over. Say it loudly instead of listing "__EMPTY_4" as if it were a name. */}
              {importState.columns.some((c: string) => /^__EMPTY/.test(c)) && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <b>This sheet&apos;s header row has blank cells.</b> The columns marked &quot;unnamed&quot; below had no
                  header, so the labels may not line up with the data — check the preview values, not the names.
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {importState.columns.map((c: string) => (
                  <Field key={c} label={/^__EMPTY/.test(c) ? `(unnamed column — header was blank)` : c}>
                    <select className={inputCls} value={importState.mapping?.[c] ?? ""} onChange={(e) => setImportState({ ...importState, mapping: { ...importState.mapping, [c]: e.target.value } })}>
                      <option value="">Ignore</option>
                      {/* F-B4: the eligibility fields (dob · education · last_training_date) are mappable now. */}
                      {/* -154 (QA-414, S1): this list was written by hand and did not offer
                          sidh_candidate_id at all, so a sheet column carrying the portal Candidate
                          ID had NO correct destination and the nearest-looking option - id_reference
                          - took it. 55 live candidates are in that state, and the field the
                          government matcher actually reads is empty for every one of them. It comes
                          from the catalog now (CANDIDATE_IMPORT_FIELDS), so the screen and the
                          writer cannot drift apart again. The label is shown and the key is stored. */}
                      {CANDIDATE_IMPORT_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              {(() => {
                // QA-146: when MOST phones are invalid the mapping itself is almost certainly wrong
                // (CHI-ITI: 45/45 invalid, imported anyway). The report stays a report — but the
                // button waits for an explicit, informed confirmation.
                const badMapping = (importState.preview?.phone_invalid_count ?? 0) >= Math.max(1, Math.ceil((importState.preview?.valid ?? 0) / 2));
                const badCanCount = importState.preview?.candidate_id_invalid_count ?? 0;
                // QA-972 (qa-233 checker, cycle 2): the import route reported unreadable Aadhaar
                // numbers and NO screen rendered it, so the operator was still never told. A report
                // nobody reads is the same as no report - and this one ends at a government export.
                const badAadhaarCount = importState.preview?.aadhaar_invalid_count ?? 0;
                return (
                  <>
                    {/* QA-727 (-212, checker on qa-210): the importer wrote any string to the portal
                        Candidate ID and said nothing, so a mis-mapped column filled a whole roster
                        with values the certification gate cannot read — and each one then blocks the
                        automatic linker for that student permanently, because that door only ever
                        fills an EMPTY id. Reported, never refused (QA-141: client rows are not
                        dropped over format), and shown on the PREVIEW so the mapping can be fixed
                        before the rows land. */}
                    {badCanCount > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{badCanCount} portal Candidate ID{badCanCount === 1 ? "" : "s"} the certification gate cannot read.</b>{" "}
                        They will be imported as they are, but those students will still count as having no portal ID — and the
                        &ldquo;Link portal IDs&rdquo; button will skip them, because it only fills an empty one. Check the column
                        mapping first; a real ID reads like CAN_12345678.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.candidate_id_invalid ?? []).slice(0, 5).join(" · ")}
                          {badCanCount > 5 ? ` · +${badCanCount - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {/* QA-972: same shape as the portal-ID block above, deliberately - an operator
                        who has learned to read one warning should not have to learn a second. The
                        CONSEQUENCE is named, not the mechanism: this student reaches SIDH with a blank
                        Aadhaar column until somebody corrects it. */}
                    {badAadhaarCount > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{badAadhaarCount} Aadhaar number{badAadhaarCount === 1 ? "" : "s"} cannot be read.</b>{" "}
                        They will be imported exactly as they appear in the sheet — nothing is dropped — but the
                        SIDH export will leave the Aadhaar column BLANK for those students until they are corrected.
                        Check the column mapping first; a real one is 12 digits.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.aadhaar_invalid ?? []).slice(0, 5).join(" · ")}
                          {badAadhaarCount > 5 ? ` · +${badAadhaarCount - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {/* QA-976 (-232 cycle 2, checker): cycle 2 added THREE report lanes to the import
                        API and rendered NONE of them, then defended the row loss with "the operator is
                        warned before confirming". They were not warned - the server said it and no
                        screen repeated it. The checker used the portal-CAN block above as a control:
                        same response, same drawer, it renders. Same shape as that block on purpose -
                        somebody who has learned to read one of these should not have to learn a third. */}
                    {(importState.preview?.apaar_duplicate_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
                        <b>{importState.preview.apaar_duplicate_count} APAAR ID{importState.preview.apaar_duplicate_count === 1 ? " is" : "s are"} on more than one row of this sheet.</b>{" "}
                        This one is worth stopping for: an APAAR ID belongs to one student and the database enforces it, so
                        importing as-is <b>fails the whole sheet part-way through</b> — some rows land, the rest are lost, and
                        the error will not tell you which. Fix the duplicate rows in the sheet and preview again.
                        <div className="mt-1 font-mono text-[11px] text-red-700">
                          {(importState.preview.apaar_duplicate ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.apaar_duplicate_count > 5 ? ` · +${importState.preview.apaar_duplicate_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {(importState.preview?.apaar_same_as_aadhaar_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{importState.preview.apaar_same_as_aadhaar_count} row{importState.preview.apaar_same_as_aadhaar_count === 1 ? " has" : "s have"} the same number in the APAAR ID and Aadhaar columns.</b>{" "}
                        They are both 12 digits and they are different numbers, so this is almost always a column mapped to the
                        wrong destination — the mistake that once put 55 students&rsquo; portal IDs in the wrong field. Nothing is
                        dropped; check the mapping before you confirm.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.apaar_same_as_aadhaar ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.apaar_same_as_aadhaar_count > 5 ? ` · +${importState.preview.apaar_same_as_aadhaar_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {(importState.preview?.apaar_invalid_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{importState.preview.apaar_invalid_count} APAAR ID{importState.preview.apaar_invalid_count === 1 ? "" : "s"} cannot be read.</b>{" "}
                        They will be imported exactly as they appear in the sheet — nothing is dropped — but those students will
                        count as having no APAAR ID until they are corrected. Check the column mapping first; a real one is 12 digits.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.apaar_invalid ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.apaar_invalid_count > 5 ? ` · +${importState.preview.apaar_invalid_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {/* QA-991: unlike apaar_duplicate above (two rows of THIS sheet clashing, which
                        still fails the batch part-way through if imported as-is), this is a row
                        clashing with a candidate ALREADY IN THE DATABASE — the importer catches it
                        before insertMany and drops only the one field, so nothing here fails the
                        batch. Same amber "stored as given, but" shape as the invalid-value boxes
                        above it, because the consequence for the operator is the same: fix it, or
                        that student counts as having no ID until they do. */}
                    {(importState.preview?.apaar_taken_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{importState.preview.apaar_taken_count} APAAR ID{importState.preview.apaar_taken_count === 1 ? " is" : "s are"} already recorded for a different candidate.</b>{" "}
                        Those rows will still import, but without the APAAR ID — it is someone else&rsquo;s, so it is not saved here.
                        Confirm which candidate it really belongs to and correct the sheet or the record directly.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.apaar_taken ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.apaar_taken_count > 5 ? ` · +${importState.preview.apaar_taken_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {(importState.preview?.sidh_taken_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{importState.preview.sidh_taken_count} portal Candidate ID{importState.preview.sidh_taken_count === 1 ? " is" : "s are"} already recorded for a different candidate.</b>{" "}
                        Those rows will still import, but without the portal Candidate ID — it is someone else&rsquo;s (even if typed
                        differently), so it is not saved here. Confirm which candidate it really belongs to before correcting either record.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.sidh_taken ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.sidh_taken_count > 5 ? ` · +${importState.preview.sidh_taken_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {/* QA-976, found by this unit's own class pin rather than by a person: the
                        importer has reported unreadable DATES since QA-097 and no screen has ever
                        rendered it. Not this unit's defect - older than it - but the pin exists to
                        make "the API said it" and "the operator was told" the same thing, and an
                        exception carved for the one lane that predates the pin would hollow it out
                        on day one. A date that cannot be read lands as EMPTY, which for a date of
                        birth silently changes who counts as eligible. */}
                    {(importState.preview?.date_unparseable_count ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        <b>{importState.preview.date_unparseable_count} date{importState.preview.date_unparseable_count === 1 ? "" : "s"} could not be read.</b>{" "}
                        Those rows import with the date left EMPTY — nothing else is dropped. A blank date of birth changes
                        whether that student counts as eligible, so check the column mapping and the date format in the sheet
                        before you confirm.
                        <div className="mt-1 font-mono text-[11px] text-amber-800">
                          {(importState.preview.date_unparseable ?? []).slice(0, 5).join(" · ")}
                          {importState.preview.date_unparseable_count > 5 ? ` · +${importState.preview.date_unparseable_count - 5} more` : ""}
                        </div>
                      </div>
                    )}
                    {badMapping && (
                      <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
                        <b>{importState.preview.phone_invalid_count} of {importState.preview.valid} phone numbers are invalid — the column mapping is probably wrong.</b>{" "}
                        Check which column really holds the phone number (a blank header shifts everything), fix the mapping above and preview again.
                        <label className="mt-1.5 flex items-center gap-2 font-normal">
                          <input type="checkbox" checked={!!importState.force_bad}
                            onChange={(e) => setImportState({ ...importState, force_bad: e.target.checked })} />
                          I have checked the mapping — import anyway
                        </label>
                      </div>
                    )}
                    {/* qa-import-into-batch (-325): what the batch will receive, and the existing candidates the
                        sheet's APAAR / portal IDs already belong to. Nothing here is created for a held ID: the
                        operator ticks the people who should join the batch; the rest are left exactly as they are. */}
                    {canAssignCandidate && importState.batch_id && importState.preview?.batch_plan && (() => {
                      const bp = importState.preview.batch_plan;
                      const ticks: string[] = importState.assign_holders ?? [];
                      const assignable = (bp.holders ?? []).filter((h: any) => h.can_assign && h.holder_id);
                      const toggle = (id: string, on: boolean) => setImportState((s: any) => ({ ...s, assign_holders: on ? [...new Set([...(s.assign_holders ?? []), id])] : (s.assign_holders ?? []).filter((x: string) => x !== id) }));
                      return (
                        <div className="space-y-2" data-testid="import-batch-plan">
                          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="import-batch-summary">
                            <b>{bp.will_add_new} will be added to batch {bp.batch?.code}</b>
                            {" "}(roster {bp.batch?.roster_count} now, {bp.roster_after + ticks.length} after your ticks{bp.batch?.target_size ? `, target ${bp.batch.target_size}` : ""}).
                            {bp.will_create > bp.will_add_new && <> {bp.will_create - bp.will_add_new} new candidate(s) will be created but not added (see below).</>}
                            {bp.target_warning && <div className="mt-1 text-amber-800">{bp.target_warning}</div>}
                          </div>
                          {(bp.new_refused ?? []).length > 0 && (
                            <ul className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                              {bp.new_refused.map((r: any, i: number) => <li key={i}>Row {r.row}: {r.label} - will be created but NOT added. {r.reason}</li>)}
                            </ul>
                          )}
                          {(bp.ambiguous ?? []).length > 0 && (
                            <ul className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
                              {bp.ambiguous.map((r: any, i: number) => <li key={i}>Row {r.row}: {r.label} - {r.reason}</li>)}
                            </ul>
                          )}
                          {(bp.holders ?? []).length > 0 && (
                            <div className="rounded-lg border border-gray-200 text-xs" data-testid="import-holders">
                              <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-3 py-2 font-medium text-gray-700">
                                <span>{bp.holders.length} row{bp.holders.length === 1 ? "" : "s"} already belong to an existing candidate (no duplicate is created). Tick who should join {bp.batch?.code}:</span>
                                {assignable.length > 0 && (
                                  <button type="button" className="text-blue-700 hover:underline" onClick={() => setImportState((s: any) => ({ ...s, assign_holders: assignable.map((h: any) => h.holder_id) }))}>Tick all assignable</button>
                                )}
                              </div>
                              <table className="w-full">
                                <tbody>
                                  {bp.holders.map((h: any, i: number) => (
                                    <tr key={i} className="border-b border-gray-100 last:border-0">
                                      <td className="px-3 py-1.5 w-8">
                                        <input type="checkbox" aria-label={`Add ${h.candidate?.name ?? "this candidate"} to the batch`}
                                          disabled={!h.can_assign || !h.holder_id}
                                          checked={!!h.holder_id && ticks.includes(h.holder_id)}
                                          onChange={(e) => h.holder_id && toggle(h.holder_id, e.target.checked)} />
                                      </td>
                                      <td className="px-3 py-1.5">
                                        <div>Row {h.row}: sheet says <b>{h.label}</b> ({h.matched_on === "apaar" ? "APAAR" : "portal Candidate ID"} {h.value})</div>
                                        {h.candidate
                                          ? <div>Already in the system as <a className="font-medium text-blue-700 hover:underline" href={`${BASE_PATH}${h.link}`} target="_blank" rel="noreferrer">{h.candidate.name}</a></div>
                                          : h.holder_id && h.can_assign
                                            ? <div className="text-gray-700">A free student from another centre. Ticking adds their existing record to this batch; no new candidate is created.</div>
                                            : <div className="text-gray-500">Belongs to a candidate at a centre you cannot see.</div>}
                                        {h.refusal && <div className="text-red-700">Cannot be added: {h.refusal}</div>}
                                        {!h.refusal && h.warning && <div className="text-amber-800">{h.warning}</div>}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    <div className="flex gap-2">
                      <Btn kind="ghost" onClick={() => importConfirm(true)}>Preview</Btn>
                      {importState.preview && (
                        canAssignCandidate && importState.batch_id && importState.preview.batch_plan
                          ? <Btn disabled={badMapping && !importState.force_bad} onClick={() => importConfirm(false)}>
                              Import {importState.preview.batch_plan.will_create} and add {importState.preview.batch_plan.will_add_new + (importState.assign_holders ?? []).length} to {importState.preview.batch_plan.batch?.code}
                            </Btn>
                          : <Btn disabled={badMapping && !importState.force_bad} onClick={() => importConfirm(false)}>Import {importState.preview.valid} candidates</Btn>
                      )}
                    </div>
                  </>
                );
              })()}
              {importState.preview && (
                <p className="text-sm text-gray-600">{importState.preview.valid} valid, {importState.preview.skipped} skipped (missing name/phone{importState.preview.template_rows_skipped_count ? " or template/description rows" : ""}).</p>
              )}
              {importState.preview?.template_rows_skipped_count > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <b>{importState.preview.template_rows_skipped_count} template/description row{importState.preview.template_rows_skipped_count === 1 ? "" : "s"} skipped</b> — the sheet's own header/instruction lines, not candidates: {importState.preview.template_rows_skipped.join("; ")}
                </div>
              )}
              {/* QA-110: an operator who forgets to map a column must be able to notice. */}
              {importState.preview?.ignored_columns?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {importState.preview.ignored_columns.length} column{importState.preview.ignored_columns.length > 1 ? "s" : ""} will be IGNORED — their values are not imported: {importState.preview.ignored_columns.join(" · ")}
                </div>
              )}
              {/* 15/08 (Umesh): naye columns restrict nahi hote — accept (default) → har row ka
                  data un columns ke naam se store, candidate par "Extra columns" me dikhta hai. */}
              {importState.preview?.unknown_columns?.length > 0 && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
                  <div className="font-medium">New columns the ERP doesn&apos;t know: {importState.preview.unknown_columns.join(" · ")}</div>
                  <label className="mt-1 flex items-center gap-2">
                    <input type="checkbox" checked={importState.accept_unknown !== false}
                      onChange={(e) => setImportState({ ...importState, accept_unknown: e.target.checked })} />
                    Accept as new columns — their values are stored and shown on each candidate
                  </label>
                  <div className="mt-0.5 text-blue-700">Or map them to an existing field above; unticked = ignored.</div>
                </div>
              )}
              {importState.preview?.interest_unmatched?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Interest names not recognised (must match a centre / job-role name exactly, comma-separated): {importState.preview.interest_unmatched.join(" · ")}
                </div>
              )}
              {importState.preview?.education_unmatched?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Education values not recognised (left blank, never guessed): {importState.preview.education_unmatched.join(" · ")} —
                  valid values are Below 10th · 10th Pass · 12th Pass · Graduate · Post Graduate.
                </div>
              )}
              {/* QA-446: the route has computed and returned these two keys since -154 (REQ-379),
                  same lane as education_unmatched/batch_interest_unmatched above — the API's own
                  comment says "surfaced on the PREVIEW so it is seen before the import runs", but
                  no screen ever rendered them. Same silent-drop shape QA-1235 already caught once
                  for batch_interest_unmatched; these two were the two siblings that fix missed. */}
              {importState.preview?.sidh_status_unmatched?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  SIDH status values not recognised (left at the default, never guessed): {importState.preview.sidh_status_unmatched.join(" · ")} —
                  valid values are Not Registered · Link Sent · Registered · Registration Failed.
                </div>
              )}
              {importState.preview?.unhandled_fields?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Mapped to a field this import cannot write, so nothing is saved for it: {importState.preview.unhandled_fields.join(" · ")} —
                  map it to a different destination, or leave it unmapped.
                </div>
              )}
              {/* QA-1235 (checker on qa-1191 cycle 1). The route reported these and NOTHING SHOWED
                  THEM — proved in a browser, not by reading the diff: the drawer printed the
                  education warning above and said nothing about batch interest. The whole point of
                  qa-1191 was that the preview stayed silent while the confirm died; reporting into a
                  key no screen renders reproduces that silence one layer up.
                  The wording names what happens NEXT, because "not recognised" alone leaves the
                  operator guessing whether the row imported: it did, set to “The current batch”.
                  AND THE FIRST DRAFT OF THIS VERY BLOCK USED QA-1190's BANNED PHRASE for this
                  choice — the wording removed from the product one day earlier. (Not spelled out
                  here: the pin scans comments too, and a comment quoting the banned phrase reddens
                  the wall exactly as a live string would. That is correct, and it is the second
                  time this suite has recorded the trap.) qa-1190's own pin caught it on
                  the wall, which is the whole reason that pin bans a phrase list rather than
                  trusting anyone to remember. A rename is not finished when the screens change; it
                  is finished when writing the old words fails. */}
              {importState.preview?.batch_interest_unmatched?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Batch interest not recognised (never guessed): {importState.preview.batch_interest_unmatched.join(" · ")} —
                  write “The current batch” or “Upcoming batch”. Those rows still import, set to
                  “The current batch”.
                </div>
              )}
              {/* -154 (Umesh: "blank ko accept hi kyun kar raha hai, it should ask"). A blank
                  portal ID is legitimate - a candidate exists here before the government registers
                  them - so this never blocks. But a column the operator MAPPED and left empty is
                  worth saying out loud: it is what a mis-aligned column, a stale sheet or a half
                  file looks like, and it is how 55 portal IDs were lost. Reported per column, so a
                  phone column that comes back all-blank is caught by the same line. */}
              {Object.entries((importState.preview?.blank_by_field ?? {}) as Record<string, number>)
                .filter(([, n]) => n > 0)
                .map(([field, n]) => {
                  const total = importState.preview?.row_count ?? 0;
                  const all = total > 0 && n >= total;
                  return (
                    <div key={field} className={`rounded-lg border px-3 py-2 text-xs ${all ? "border-amber-300 bg-amber-100 text-amber-900" : "border-gray-200 bg-gray-50 text-gray-700"}`}>
                      <b>{n} of {total} rows have nothing in the column mapped to {field}.</b>{" "}
                      {all
                        ? "That is every row — the column is probably mapped to the wrong header, or this sheet does not carry it. Check before importing; nothing will be written for it."
                        : "Those rows are imported without it — blank means not known, and nothing is guessed."}
                    </div>
                  );
                })}
              {importState.preview?.duplicate_count > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  <div className="font-medium">{importState.preview.duplicate_count} possible duplicate{importState.preview.duplicate_count > 1 ? "s" : ""} — review before importing</div>
                  <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-xs">
                    {importState.preview.duplicates.map((d: string, i: number) => <li key={i}>• {d}</li>)}
                  </ul>
                  <div className="mt-1 text-xs text-amber-700">Importing anyway is allowed — these are flagged, not blocked.</div>
                </div>
              )}
            </>
          )}
        </div>
      </Drawer>

      {/* -155 (QA-427 + the QA-414 recovery door). Umesh: "popup ya preview me aana chahiye
          properly, jahan wo fix kar sake, aur SELECTED walo ka fix kar paaye." The groups are NOT
          equally fixable and the layout says so: three selectable fixes, four report-only lists.
          Every apply re-verifies server-side against the database as it is NOW. */}
      <Drawer error={error} open={drawer === "health"} onClose={() => setDrawer("")} title="Portal ID health" wide>
        {!health ? <p className="p-4 text-sm text-gray-400">Reading…</p> : (() => {
          const toggle = (k: string) => setHealthSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
          const allOf = (kind: string, list: any[], key: string) => setHealthSel((s) => {
            const n = new Set(s); const keys = list.map((x) => `${kind}:${x[key]}`);
            const every = keys.every((k) => n.has(k));
            for (const k of keys) every ? n.delete(k) : n.add(k);
            return n;
          });
          const Fix = ({ kind, list, keyName, title, note, render }: any) => (
            <div className="rounded-lg border border-gray-200">
              <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2">
                <b className="text-sm">{title} ({list.length})</b>
                {list.length > 0 && <button className="text-xs font-medium text-blue-700 hover:underline" onClick={() => allOf(kind, list, keyName)}>select all / none</button>}
              </div>
              <p className="px-3 pt-2 text-xs text-gray-500">{note}</p>
              {list.length === 0 ? <p className="px-3 pb-2 text-xs text-green-700">none — clean</p> : (
                <ul className="max-h-44 overflow-y-auto p-2 text-sm">
                  {list.map((x: any) => (
                    <li key={String(x[keyName])} className="flex items-center gap-2 px-1 py-0.5">
                      <input type="checkbox" checked={healthSel.has(`${kind}:${x[keyName]}`)} onChange={() => toggle(`${kind}:${x[keyName]}`)} />
                      {render(x)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
          const Report = ({ title, note, list, render, tone = "amber" }: any) => (
            <div className={`rounded-lg border p-3 text-xs ${tone === "red" ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
              <b>{title} ({list.length})</b> — {note}
              {list.length > 0 && <ul className="mt-1 space-y-0.5">{list.map((x: any, i: number) => <li key={i}>• {render(x)}</li>)}</ul>}
            </div>
          );
          return (
            <div className="space-y-3">
              {health.last_apply && (
                <div className="rounded-lg border border-green-200 bg-green-50 p-2 text-xs text-green-800">
                  Applied: {health.last_apply.set_null} blanked · {health.last_apply.copied} copied · {health.last_apply.rematched} re-matched.
                  {health.last_apply.refused?.length > 0 && <> Refused (re-verified at write time): {health.last_apply.refused.join(" · ")}</>}
                </div>
              )}
              <Fix kind="copy" list={health.misfiled ?? []} keyName="candidate" title="Portal ID sitting in the wrong field"
                note={'A CAN-shaped value in "Govt ID reference" while the real portal-ID field is empty — the import screen sent it there before -154. Copying is safe: an existing value is never overwritten, and a disagreeing row is refused.'}
                render={(x: any) => <span><b>{x.name}</b> {x.phone && <span className="text-gray-500">· {x.phone}</span>} → <span className="font-mono">{x.can}</span></span>} />
              <Fix kind="rematch" list={health.rematchable ?? []} keyName="row" title="Attendance rows attachable by exact portal ID"
                note={"Unattached portal rows whose CAN matches exactly ONE candidate. This is identity equality, not a name guess — and rows from a shift-suspected import are excluded (listed below, never attachable here)."}
                render={(x: any) => <span><b>{x.name}</b> <span className="font-mono">{x.can}</span> → {x.candidate_name} <span className="text-gray-500">({x.from}{x.hours_raw ? ` · ${x.hours_raw}` : ""})</span></span>} />
              <Fix kind="set_null" list={health.empty_strings ?? []} keyName="candidate" title={'Empty-string ("") artefacts'}
                note={'"" is a string, so under the uniqueness rule two of these would collide. Blank means not-known, which is null.'}
                render={(x: any) => <span><b>{x.name}</b> {x.phone && <span className="text-gray-500">· {x.phone}</span>}</span>} />
              <Report tone="red" title="Portal ID on record, but unreadable" list={health.unreadable ?? []}
                note="something was typed and saved here, but it does not match CAN followed by the number — certification can never read it. Open the candidate and retype it from SIDH exactly as it appears there."
                render={(x: any) => <span><b>{x.name}</b> {x.phone && <span className="text-gray-500">· {x.phone}</span>} → <span className="font-mono">{x.stored}</span></span>} />
              <Report tone="red" title="One portal ID on two candidates" list={health.duplicates ?? []}
                note="the machine must not choose whose identity it is — open each candidate and clear the wrong one"
                render={(d: any) => <span><span className="font-mono">{d.id}</span>: {d.members.map(personLabel).filter(Boolean).join(" vs ")}</span>} />
              <Report tone="red" title="id_reference disagrees with the ID on record" list={health.disagreements ?? []}
                note="two different CANs for one person — a human must look; nothing here touches them"
                render={(d: any) => <span><b>{d.name}</b>: on record <span className="font-mono">{d.on_record}</span> vs id_reference <span className="font-mono">{d.in_id_reference}</span></span>} />
              <Report title="Rows held back — their import looks column-shifted" list={health.skipped_suspect_import ?? []}
                note="attachable by ID, but the -154 signature says the file's columns slipped; quarantine or confirm the import first"
                render={(x: any) => <span><b>{x.name}</b> <span className="font-mono">{x.can}</span> ({x.from})</span>} />
              <Report title="Enrolled with no portal ID anywhere" list={health.enrolled_no_can ?? []}
                note="the government issues the CAN; it cannot be invented here — this is the list to take to the portal"
                render={(x: any) => <span><b>{x.name}</b> {x.phone && <span className="text-gray-500">· {x.phone}</span>} {x.batch && <span className="text-gray-500">· {x.batch}</span>}</span>} />
              <Btn onClick={applyHealth} disabled={healthBusy || healthSel.size === 0}>
                {healthBusy ? "Applying…" : `Fix ${healthSel.size} selected`}
              </Btn>
            </div>
          );
        })()}
      </Drawer>
    </div>
  );
}
