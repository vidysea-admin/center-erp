// Deployed-build marker. Bump RELEASE on every meaningful release so anyone can tell,
// from outside and without logging in, exactly which build production is running:
//     curl https://www.vidysea.com/erp/api/public/version
// GIT_COMMIT is optional - set it at build time (docker build --build-arg / env) to also
// surface the exact commit.
// KEEP THIS FILE ASCII. -117 first shipped its note with three Devanagari lines quoting Manish;
// tsc was happy, the Turbopack build was not ("failed to analyze ecmascript module" -> every route
// importing @/lib/version could not resolve), and the wall then ran against a stale .next. Romanise
// quotes here; the Devanagari belongs in the ledger and the manifests, which are read, not compiled.
// -127 (QA-265): this file used to be ONE constant whose continuation lines carried no `+`.
// JS then applied automatic semicolon insertion: the first line became RELEASE_NOTE and the other
// 329 became dead no-op expression statements. Production published a 97-character note for an
// unknown number of releases. Joining them made the constant whole (32,613 chars) - and made the
// UNAUTHENTICATED /api/public/version endpoint publish the entire internal archive, which is worse
// than the truncation was. So the note is two constants: what THIS build changed, which is what a
// public build-marker is for, and the archive behind it, which stays in the bundle for anyone with
// the source. Bumping a release writes RELEASE_NOTE_CURRENT and moves the old text to the archive.
const RELEASE_NOTE_ARCHIVE_230 =
  "-230 finishes the repairs to the screen where candidates are marked and certificates are "  +
  "issued, and opens three things that had been closed to everyone but one role. On the "  +
  "marking grid, a bulk mark that succeeded left the refusals it had just overcome sitting on "  +
  "the cards, so a candidate recorded as passed still carried a message saying the assessment "  +
  "had to be reopened first; those clear when the mark lands. The reopen control itself is no "  +
  "longer offered on a batch whose sign-off was worked out from the individual results rather "  +
  "than typed in, where it explained itself with two statements that were not true and did "  +
  "nothing when pressed. Bulk certificate upload is no longer offered to someone the server "  +
  "will refuse; it names the right they would need instead, and it did more than look "  +
  "clickable - the files were uploaded to storage before the refusal came back. "  +
  "Deleting is now three separate rights rather than a single test for one role. A centre may "  +
  "be given the right to remove a wrong row from its own candidate pool without also being "  +
  "able to remove a trainer or a batch. Every refusal that guarded these before still stands: "  +
  "a candidate who has batch history and a batch that carries recorded work are both still "  +
  "refused, to anyone. "  +
  "A candidate's Aadhaar number can now be recorded, on the staff form and on both public "  +
  "registration pages, checked for the twelve digits and the checksum the number carries. "  +
  "And a batch that is being entered after it already ran now counts its students from the day "  +
  "it really began rather than the day someone typed them in. The roster is normally built "  +
  "after the batch exists, so students added afterwards were being counted from today, and the "  +
  "attendance a centre actually holds for those weeks could not be entered against them at "  +
  "all. The screen says which day they will be counted from before the enrolment, not after. "  +
  "Someone who genuinely joined mid-course can still be given their own date, and a batch that "  +
  "has not started is unaffected.";
const RELEASE_NOTE_ARCHIVE_239 =
  "-239 names three changes that reached production without a release describing them, and "  +
  "carries a repair to the screen where sheet changes are reviewed. On that screen every row "  +
  "used to offer the same seven actions, and for any given row at least one of them could not "  +
  "work - the reviewer only found out by choosing it and reading a refusal. Each row now offers "  +
  "the actions that fit it, the one right step is marked, and an action that would be refused "  +
  "is shown greyed out with the reason written beside it rather than hidden or silently "  +
  "offered. Every action carries a one-line description, and the manual now defines all seven. "  +
  "Three refusals that a person could previously only discover by pressing are now answered "  +
  "before the press: a change that already raised follow-up actions can no longer be dismissed "  +
  "and leave them with nothing to belong to; the suggested action on a job-role row is only "  +
  "suggested when the centre actually has that job role on record; and the rollback button "  +
  "appears only where rolling back genuinely works, instead of asking for confirmation and "  +
  "then refusing. A value the sheet has cleared now reads as cleared in both the list and the "  +
  "review panel, where it used to print as nothing at all while still being written into the "  +
  "record. Alongside these, two controls on the batch screen now ask for the same right the "  +
  "server asks for, so neither is offered to someone it would refuse.";
const RELEASE_NOTE_ARCHIVE_246 =
  "-246 closes something the reports screen was giving away, and stops one upload message from "  +
  "arguing with the screen it sits on. Anyone who opened Reports could read the name of the "  +
  "connected spreadsheet, whether it was syncing, and the text of its last error - including "  +
  "staff who are refused that same screen everywhere else in the product. Reports now asks for "  +
  "the same right the sync screen asks for, and shows the counts without the source behind them. "  +
  "Second, uploading government attendance for a batch whose students have all left it used to "  +
  "say that nobody in the file belonged to the batch - printed directly above a note offering to "  +
  "match those very people by hand. Where two students share a name, the file cannot tell them "  +
  "apart on its own and the screen offers to let a person choose; in that case it now says "  +
  "nothing and shows the preview, because the person doing the upload can already see what to do. "  +
  "Third, the controls that move a batch through its stages - Mark Ready, Start, Record start "  +
  "date, Assessment done, Complete, Cancel, and the room picker - now ask the same permission the "  +
  "server asks, instead of deciding from a list of role names. Nothing changes for anyone holding "  +
  "the normal rights; what changes is that a person who has had that right taken away no longer "  +
  "sees a button that refuses them on press. This release also carries corrections to four "  +
  "counts on the batch screens that stated more than they had measured, and a refusal message "  +
  "that named an internal rule number to the person reading it.";

const RELEASE_NOTE_ARCHIVE_247 =
  "-247 is mostly about screens that answered a question with the wrong half of an answer. "  +
  "Opening a summary card on the candidates screen used to be able to land you on a list that "  +
  "announced a count and then showed nothing under it, together with an invitation to add or "  +
  "import the very people it had just counted; -246 fixed that for three of the values those "  +
  "cards use and left it in place for the rest, so a link built on any of the remaining journey "  +
  "labels still opened an empty screen. A card now opens the list of the records it counted, on "  +
  "every value. Second, the two batch-interest choices are now called what the client calls "  +
  "them - The current batch and Upcoming batch - and they are called that everywhere the second "  +
  "one appears: the row tag and its filter, both hover labels, the amber hint, the row action, "  +
  "the refusal an operator reads when enrolment is declined, and the spreadsheet import column. "  +
  "Stored records are untouched; only the words changed. Third, marking a candidate Not eligible "  +
  "and then passing them no longer happens without a recorded reason, and the decision that "  +
  "governs it now lives in one place instead of four. Fourth, a save on a batch's details "  +
  "panel that had always worked but never said so now confirms itself, so nobody presses it "  +
  "twice wondering - and it also shows the answer the server had been working out and throwing "  +
  "away every time: whether the trainer on the batch is actually cleared for the portal, and "  +
  "whether the start date is earlier than the centre can realistically manage, with the reasons. "  +
  "And four separate doors that each asked whether a certificate is settled "  +
  "now ask it the same way, which is what stops two of them quietly disagreeing about the same "  +
  "candidate.";

const RELEASE_NOTE_ARCHIVE_249 =
  "-249 is about counts and controls that were reading only part of the picture. The Locations "  +
  "screen shows how many of our own trainers a centre has for a job role, and it was counting "  +
  "only the trainers who had been nominated to that centre by name. Putting a trainer on a batch "  +
  "there never recorded that, so a centre with a trainer running a live batch could still read "  +
  "zero, even after the nomination had gone out. That count now also sees the trainer through the "  +
  "batch they are running, and a trainer who is both nominated and on a batch is still counted "  +
  "once. Stored records are untouched: this is a count being read correctly, not data being "  +
  "rewritten. Second, a student who has left a batch no longer appears where they should not. "  +
  "The attendance view and the closure controls were still showing and counting people who had "  +
  "left, so a figure could include somebody the list beneath it did not, and a control could be "  +
  "offered whose only possible outcome was a refusal. The record of the departure stays on the "  +
  "candidate, where it belongs, and the certificate controls are deliberately left alone so "  +
  "somebody who passed and then left can still have the certificate they earned attached. Third, "  +
  "government attendance files are now matched on the portal Candidate ID rather than on the "  +
  "name, so a roster that has never carried that ID no longer reports every row as matched.";

const RELEASE_NOTE_ARCHIVE_253 =
  "-253 closes a door the client asked about directly on a call. Three places that move a "  +
  "student through enrolment - marking a step done, doing that for a whole roster at once, and "  +
  "taking a student off a roster - asked only whether the signed-in person was allowed to make "  +
  "changes at all, never whether they specifically held the right to touch enrolment. The two "  +
  "doors that ADD a student to a roster in the first place already asked for that right; these "  +
  "three, right next to them, did not. All three now ask the same question the doors beside "  +
  "them already ask, so a login that can put someone on a roster and a login that can carry "  +
  "them through it are the same login, by design, not by accident.";

const RELEASE_NOTE_ARCHIVE_254 =
  "-254 stops a batch screen from going silent about a real gap. A batch's portal-ID panel "  +
  "answers two different questions on purpose - how many people on the WHOLE roster still need "  +
  "a portal Candidate ID, and how many of THEM are actually stopping certification right now - "  +
  "and those numbers can genuinely differ, most often on a batch still in Planning where nobody "  +
  "is enrolled yet. The panel used to disappear entirely the moment nothing was blocking, even "  +
  "when dozens of people on the roster still had no ID at all. It now says so, plainly and "  +
  "without the certification warning, whenever that roster-wide gap exists and nothing is "  +
  "blocking yet, so an operator working ahead of enrolment is not left looking at an empty "  +
  "screen for a real number sitting one tab over.";

const RELEASE_NOTE_ARCHIVE_270 =
  "-270 adds a search box and status filters to the Enrollment tab, matching the ones the Closure "  +
  "tab already had, plus a small analytics line at the top showing how many students have finished "  +
  "Registration, e-KYC and Batch Accept. Typing a name, phone number or Candidate ID narrows the "  +
  "list of cards to the one being looked for instead of scrolling past everyone else; clicking a "  +
  "status pill (Not Started / In Progress / Completed / Failed) does the same by stage, and each "  +
  "pill shows its own count. The bulk-action buttons (Mark Registration, Mark e-KYC, and so on) now "  +
  "act only on whatever the search or filter is currently showing, not the whole batch, so narrowing "  +
  "the list before using one of them is safe. Nothing about who can see or edit a student changed, "  +
  "and no other tab or screen is touched.";

const RELEASE_NOTE_ARCHIVE_283 =
  "-283 is mostly checking, not building. The drop-from-batch dialog that -282 added to the "  +
  "Enrollment tab was a hand-copy of the one already on the Candidates tab; both now share a "  +
  "single piece of code, so a future fix to that dialog lands on both screens at once instead of "  +
  "needing to be made twice. Alongside that, the list of drop reasons offered in the dialog now "  +
  "refreshes every time it is opened, on both tabs - a reason an admin has just renamed, disabled "  +
  "or added now appears immediately, rather than only after the page is reloaded. Nothing else "  +
  "about how a candidate is dropped from a batch has changed.";

// -317. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master 1abd96b..this bump: 736f7ca qa-delete-a-batch-drawer checked-PASS c1, verdict
// d2bd12b7; d2434e5 qa-delete-c-result-delete checked-PASS c1, verdict 3b93a851). [C1] no counts.
// Batch clauses = the A checker's own Mode D run (Confirm disabled until BOTH the exact code and a
// reason; Cancel writes nothing, read back through the API) and its own mutant widening the force
// gate, which went red - so 'who may delete is unchanged' is measured, not argued. The snapshot
// fields named are exactly what route.ts records (code, status, location, programme, planned dates).
// [C2] boundary words, and the reason this note is worded the way it is: the C checker CONFIRMED
// that Operations, Location and Trainer lose the un-mark capability on deploy, and bounded it -
// nothing on any screen changes (QA-2789).
//   CORRECTED 2026-09-21: this line used to cite `grep -rn "api/results/" src` at d2434e5 as finding
//   NO client caller. That grep is the wrong instrument and its stated result is false - it matches
//   five callers in batches/[id]/page.tsx (a DELETE on the `/certificate` SUB-route at :1497 and
//   :5177, and PATCHes at :4825, :4846, :5752). None of them is the bare `DELETE /api/results/[id]`
//   that this right guards, so the NOTE's sentence still holds - but the evidence under it did not,
//   and a false supporting claim is how the next reader gets misled about a true one. Re-derived at
//   80abcb6 by looking for the bare DELETE specifically: still no client caller. An unbounded 'three roles can no longer remove a result' would read as a visible
// feature being withdrawn, which is this project's own repeat failure (QA-2019/-294, QA-2047/-295,
// QA-2058/-297, QA-2088/-298). Hence 'no screen in the product offers this yet'. The per-result
// control, its Drawer and its live check are still owed (spec section 2b stays open).
// -317, REWRITTEN 2026-09-21 because the release grew after the bump and the note did not.
// The first version of this string described sub-units A and C alone. Four more user-visible
// changes then landed on the same unpushed bump (QA-2792, QA-2793, QA-2794, QA-2796), and QA-2058
// (-297) is the standing lesson that a note must be judged over WHAT USERS RECEIVE, not over the
// author's own push range - a narrow framing is favourable by construction. Scoping of the four
// new clauses, each to a checker's measurement and not to the unit's intent:
//   - dropped candidate re-add: qa-2794 verdict (own mutants 7/14, 1/14, 1/14; "exactly one row",
//     attendance-survives and result-survives are assertions, not claims). The note says the place
//     is restored rather than duplicated because that is the shape Umesh chose over widening the
//     index, and it is what the one-row assertion pins.
//   - the fee setting: qa-2793 verdict. The guard refuses ARMING only. A deployment where the
//     setting is ALREADY on is untouched by this release, so the note says exactly that instead of
//     implying the refusal is gone - QA-2088's boundary-deletion shape, avoided on purpose.
//   - raw database text: qa-2796 verdict. The bulk door leaked E11000 verbatim inside a 200; the
//     single door translated but garbled the compound index name. Both measured, both fixed.
//   - the activity line: qa-2792 verdict, AND QA-2803, which disproved the manifest's claim that
//     only the two batch-delete sites carry a summary key - approvals.ts:700 stages one too. So the
//     clause names both surfaces rather than saying "only", which would have been false as written.
// No clause here describes QA-2791, QA-2797 or QA-2798: those are test-harness repairs and a user
// receives nothing from them.
// -318 provenance. Every clause below is traced to a verdict on disk, and the BOUNDARIES are the
// part that took the work - four of the last five public notes shipped a false clause, and each
// time the sentence came from the work intended rather than the evidence measured (QA-2019, -2047,
// -2058, -2088). This note is judged over the whole delta production receives, not a push range.
//   - the Dropped filter: qa-2795 verdict, cycle 1 (design ruled contract-correct) and cycle 2
//     (PASS). The pill shows a departed member whose enrollment was marked FAILED. A departed
//     member who was not Failed stays hidden - the cycle-1 checker verified that live - so the
//     clause says "marked as failed" rather than "anyone who left", which would be false.
//   - the unchanged-population clause: the unit kept the other filters and the counts on the active
//     population deliberately, and the checker measured that. Said plainly because a visibility
//     change is exactly what readers assume moved their numbers. It was DRAFTED as "Nothing else on
//     that tab changed" and that lead clause was deleted before shipping: the tab demonstrably did
//     change (a pill and a disclosure line were added), so as written it claimed more than was
//     measured while the specific sentence after it already carried the whole meaning. Deleting a
//     quantifier that adds nothing is cheaper than defending it.
//   - the four step buttons: QA-2813, found by the cycle-1 checker and fixed in cycle 2. The old
//     text claimed the reader lacked permission; it was shown to a persona who HELD the right.
//   - bulk failure messages: qa-2799 verdict (PASS, cycle 1). The clause NAMES the seven actions
//     instead of saying "bulk actions", because only those seven were changed. It does not say
//     "every failure now reads as a sentence": QA-2812 records that one of the seven, importing
//     batches, was never driven to a real failure by either the maker or the checker, and QA-2811
//     records a DIFFERENT bulk-enroll defect that this release does not fix - completing enrollment
//     in bulk still leaves a member marked Failed after all four steps are ticked.
// No clause describes the test-harness work: a user receives nothing from it.
// -338 note: one clause per checked criterion of qa-3034-project-report (C1-C5), judged over what users of production
// receive (-337 .. this bump): C1 budget on a batch, settable only with finance rights; C2/C3 the Project Report columns and
// the dash for an undefined ratio; C4 the Excel sheet; C5 who sees the Budget field and the masked audit values. The filter
// clause states the shipped behaviour (whole budget against filtered spend) rather than a fix; no number is quoted.
// -339 note: R-339 finance-head-split - the remaining report sheets of RPL_Costing_and_Project_Reports_v2.xlsx
// (Karunn, 2026-11-01): centre / job role / month split by cost head, a trainer-wise report, the two Dashboard
// tiles, and the matching Excel sheets. No number is quoted.
// -340 note: re-enrolment (Umesh, 2026-11-02, "based on the batch status hona chahiye") - a student whose batch is
// Completed, Closed or Cancelled, or who was dropped, can join another batch of any course at any centre with the same
// CAN ID. Ships with scripts/backfill-released-on.mjs, run on production after this build is live. No number is quoted.
// -341 note: digest-tables (Karunn sir review 2026-11-02) - tabular digest, weekly targets, trainer unavailable
// reason, sign-in/activity tracker, payment-pending day cut-off fix. No number is quoted.
// -348 note: the daily digest reaches an account whose own mail switch is off, when an Admin has put it on the
// digest list (Umesh 2026-11-04, for Karunn sir: "turn it on for the daily reports only"). No number is quoted.
// -350 note: daily digest row names and notes reworded so each figure says what it counts (Manish sir, 2026-11-06). No number is quoted.
// -351 note: corrects -350's false "same group as the Trainers tab" claim (Manish sir, 2026-11-10: the 3 is still wrong); the tab's
// Under preparation gets its own row; Costs rows name their date and month (Umesh, same day). No number is quoted.
// -352 note: cost-entry fixes from the 12 Nov call (Umesh): Edit scrolls to the form, Payment date blank until paid, the
// approval box folds, Edit beside Withdraw on one's own waiting entry, and the daily report shows approved and pending
// apart (the combined total row Manish sir asked for on 6 Nov is removed by Umesh's 12 Nov decision). No number is quoted.
// -353 note: a bill (photo or PDF) can be attached to a cost entry, optional, and only before approval (Umesh, 12 Nov).
// No number is quoted.
// -354 note: the daily digest goes to the admins as ONE mail together, each other in copy (Umesh, 13 Nov); everyone else
// keeps a private mail. No number is quoted.
// -355 note: the scheduled daily digest moves to 22:00 IST and goes Monday to Saturday only (23 Nov). No number is quoted.
// -356 note: the daily report mail has no table descriptions; Against target reads trainers as a headcount and students as new
// ones each week, and gains an enrolment target (Umesh, 24 Nov). No number is quoted.
// -357 note: an Admin, Defaults switch turns the 22:00 daily digest on or off; it stays on (Umesh, 3 Dec). No number is quoted.
// -358 note: the -357 digest checkbox becomes an On/Off switch that saves on click (Umesh, 3 Dec). No number is quoted.
// -359 note: the cost "Approved by" column is renamed "Approval", and a cost nobody approved says "No approval taken" (Umesh, 7 Dec). No number is quoted.
// -360 note: a cost payment status "Payment Pending" is shown as "Not paid" on screens, the filter and the Excel export; the stored value is unchanged (Umesh, 7 Dec). No number is quoted.
// -361 note: cost columns "Source / Entered by" / "Entered by" become "Requested by" before the approval, and "Requested" becomes "Requested amount" (Umesh, 7 Dec). No number is quoted.
// -362 note: a bill (photo or PDF) is now required on every new cost entry, for every role, up to 3; the batch trainer-fee suggestion fills the form instead of adding the cost (Shubhi ma'am, 7 Dec; Umesh, 8 Dec). No number is quoted.
// -363 note: a cost now records who SPENT the money apart from who entered it (#10), and Reports gains an Expenses section, head-wise and batch-wise, for Finance readers (#12) (7 Dec meeting; Umesh, 8 Dec). No number is quoted.
// -365 note: Reports gains Target vs actual certified per running centre at Admin-set checkpoint dates (erp06, Manish 8 Dec plan), and Admin Defaults gains Follow-up alerts, switched off (Umesh, 9 Dec). No number is quoted.
// -366 note: Trainers gains an optional Awaiting TOT stage between NSDC Approved and TOT Payment Done (Manish 8 Dec trainer sheet; Umesh, 9 Dec). No number is quoted.
// -367 note: a fortnight digest, the daily digest's mail over the fortnight, behind its own Admin switch, OFF (Umesh, 9 Dec). No number is quoted.
// -368 note: an invoice records the party billed and NSDC's answer, with four home counts; a trainer gets a Payments record with an import; Admin can stop cost forms adding a new head, left ON (Shubhi + Manish call, 9 Dec; Umesh, 9 Dec). No number is quoted.
export const RELEASE = "2026.08.14-368";
const RELEASE_NOTE_ARCHIVE_318 =
  "-318 changes what you can see about someone who was dropped from a batch, and what the screen "  +
  "says when several things are done at once and some of them fail. "  +
  "A candidate who was dropped from a batch, and whose enrollment had been marked as failed, can "  +
  "now be found again on that batch's Enrollment tab, under a new Dropped filter. Their card is "  +
  "read-only: it shows the date they left and the reason recorded for it, and it names the way to "  +
  "bring them back, which is to add them to the batch again. "  +
  "The other filters, the counts and the actions that work on several people at once still cover "  +
  "only the people currently in the batch, and someone who left without their enrollment being "  +
  "marked as failed is not shown, as before. "  +
  "On that card, the four enrollment step buttons now say that the member has left the batch. "  +
  "Until this release they said the person looking at them did not have permission to change "  +
  "enrollment, which was wrong for everyone who did have it. "  +
  "When several items are handled at once and some of them fail, the reason now reads as a "  +
  "sentence rather than as raw text from the database or the mail server. The actions this covers "  +
  "are attaching certificates, sending the assessment-completion notice, adding daily logs in "  +
  "bulk, completing enrollment in bulk, importing batches, and archiving or restoring candidates "  +
  "in bulk. "  +
  "One thing this release does not change: completing enrollment in bulk still leaves a candidate "  +
  "marked as failed even after all four of their enrollment steps are ticked. Clearing that is "  +
  "done by adding them to the batch again.";

const RELEASE_NOTE_ARCHIVE_319 =
  "-319 explains the Excel download of the main report in one more place, and makes one "  +
  "arithmetic promise about it checkable rather than assumed. "  +
  "The workbook's 'where the numbers come from' tab now explains the Not approved yet column, "  +
  "which the sheet has carried since August but which that tab never mentioned - the seven other "  +
  "columns were explained, so a reader could not tell what the eighth figure meant without "  +
  "phoning someone. "  +
  "The report also states, as a checked fact, that the Not approved yet figure equals the target "  +
  "minus the approved figure on every row, every row total and the grand total. This was true "  +
  "before by construction; now a test refuses any future edit that breaks it. "  +
  "No other screen, figure or permission changes in this release.";

const RELEASE_NOTE_ARCHIVE_320 =
  "-320 makes two deletions honest about what they remove. "  +
  "When a batch is force-deleted, any pending cost-approval requests attached to that batch are "  +
  "now counted and shown before the delete, named in the reason if the delete is refused, and "  +
  "recorded in the permanent audit snapshot of what was removed. Before this they were deleted "  +
  "along with the batch without appearing in that count, that warning, or that record. "  +
  "When deleting a course, the warning shown before the delete now also counts the places that "  +
  "reference the course without going through a batch - its centre targets, its trainer requests, "  +
  "the candidates recorded directly against it, and the trainers who applied for it or were "  +
  "nominated to it - so the number the administrator decides on reflects what the delete will "  +
  "orphan, not batches alone. The delete itself is unchanged. "  +
  "No other screen, figure or permission changes in this release.";

const RELEASE_NOTE_ARCHIVE_321 =
  "-321 adds a way to delete a location, and closes a gap in how a candidate with no date of "  +
  "birth is checked on the public attendance lookup. "  +
  "An administrator who has been granted the new location-delete permission can now delete a "  +
  "location; until this release there was no way to remove one. Before the delete goes through, "  +
  "the screen names the batches recorded at that location and counts the other records that "  +
  "reference it - its rooms, its centre targets, its meeting notes and the rest - and the delete "  +
  "has to be typed to confirm. The delete is never refused: it shows what will be removed and "  +
  "then removes it. "  +
  "On the public attendance lookup, a candidate who has no date of birth on file is no longer "  +
  "identified by a phone number alone. Until this release a matching phone number was enough to "  +
  "issue that candidate an attendance link; now a second factor, a one-time code sent to the "  +
  "phone on file, is required before any link is issued. Where text-message sending is not yet "  +
  "switched on, no link is issued for such a candidate and they are directed to their centre "  +
  "coordinator. A candidate who does have a date of birth on file is checked exactly as before. "  +
  "No other screen, figure or permission changes in this release.";

// -337 note: one clause per checked criterion of qa-3001-3002-trainer-clash, judged over what users of production receive
// (-336 .. this bump): QA-3001 (a batch waiting for results no longer books its trainer), QA-3002 (saving a batch whose dates
// only shrink, with the same trainer and slot, is not refused over an older clash; a real new overlap is still refused),
// QA-3023 (reopening a batch waiting for results to Active is refused when the trainer or the room is taken), QA-3025 (the
// planning tracker keeps batches waiting for results). Each was shown by the unit's own checks; the pass was recorded by the
// checker. No number is quoted.
export const RELEASE_NOTE_CURRENT =
  "-368: An invoice now records who was billed and what NSDC said. On a batch's invoice you can pick the party billed, and once the invoice is raised you can record NSDC's answer as Yes, No or Pending, with the date payment is expected. A No needs a reason and a Yes needs the approval date. Invoices raised earlier show as Pending. The parties are kept in Admin, Master Lists; that list starts empty and an Admin adds to it. The home screen shows four invoice counts: to raise, waiting for NSDC, NSDC said No, and approved with payment awaited. " +
  "A trainer's page has a new Payments section. The move to TOT Payment Done now asks for the amount paid, who paid it and how. Other payments to a trainer are added one at a time under one of three payment types, or uploaded together with Import past payments on the Trainers list, which shows each row with its date before anything is saved. These payments are a record on the trainer; they are not added to batch costs and need no approval. Only people who can manage trainers see them. The three type names are set in Admin, Defaults, and are placeholders until the final names are given. " +
  "Admin, Defaults has a new switch that decides whether a cost form may add a new cost head. It is switched on, so cost forms work as before. When an Admin turns it off, a cost can only be filed under the heads listed in Admin, Master Lists, Cost Categories.";

// -368: the -367 note moved here unchanged when -368 became current.
const RELEASE_NOTE_ARCHIVE_367 =
  "-367: There is now a fortnight digest. It is the daily digest mail, with the same tables and the same recipients, but covering a fortnight instead of a day: on the 15th it covers the 1st to the 15th, and on the last day of the month it covers the 16th to that day. It goes at 22:00 IST, Sundays included. " +
  "It has its own switch in Admin, Defaults, below the daily digest switch, and it is switched off. Turning it on does not change the daily digest, and the daily digest switch does not affect it.";

// -367: the -366 note moved here unchanged when -367 became current.
const RELEASE_NOTE_ARCHIVE_366 =
  "-366: Trainers has a new stage, Awaiting TOT, for a trainer whom NSDC has approved but who is still waiting for a TOT slot. From NSDC Approved a trainer can be moved to Awaiting TOT, or straight to TOT Payment Done as before; from Awaiting TOT the next step is TOT Payment Done, or Dropped. Moving a trainer to Awaiting TOT records no payment. " +
  "The daily report lists Awaiting TOT as its own line under NSDC approved, TOT not yet complete. The trainer upload reads Awaiting for ToT and Awaiting TOT in the stage column as this stage. Trainers already in the ERP stay at their current stage; nobody is moved automatically.";

// -366: the -365 note moved here unchanged when -366 became current.
const RELEASE_NOTE_ARCHIVE_365 =
  "-365: Reports has a new section, Target vs actual certified. For each centre that has batch targets, and for each checkpoint date, it shows how many candidates were planned to be certified by then and how many actually passed. A batch counts toward a date once its end date plus the days to assessment has passed (6 days unless changed). Passes in batches with no target are shown on their own, in the Pass, no target column. " +
  "The checkpoint dates and the days from batch end to assessment are set in Admin, Defaults, Report checkpoints. A batch's planned certified count is the Target certified field on the batch page, and it can still be set after the batch has closed. " +
  "Admin, Defaults also has a new Follow-up alerts section: an alert when certificates are still pending some days after the candidates passed, and when an invoice raised some days ago is still not paid, with a mail to the addresses listed there. It is switched off. The day counts and the addresses will be filled in before it is turned on.";

// -365: the -364 note moved here unchanged when -365 became current.
const RELEASE_NOTE_ARCHIVE_364 =
  "-364: the ERP now records which mobiliser brought each candidate into a batch. Admin, Master Lists has a new Mobilisers list: name, phone, the centres they work for, and a rate per candidate. A mobiliser saved without a rate gets a placeholder of Rs 100, shown as not confirmed, until the real rate is typed in. Only people who can see Finance can set or change a rate. " +
  "Every staff way of putting candidates into a batch (Add from pool on the batch, Assign to a batch on the Candidates page, and the bulk upload into a batch) has an optional Mobiliser dropdown with that centre's mobilisers, plus No mobiliser for walk-ins. Left empty, the candidate shows Not set and can be fixed later. " +
  "A batch's Candidates tab shows a Mobiliser column; the Enrollment tab can change one candidate's mobiliser, or tick several and use Set mobiliser. A candidate who has left the batch cannot be changed. " +
  "A batch's Costs tab suggests a Mobilisation cost per mobiliser (candidates x rate); Add as cost entry fills in the form. It stays greyed out while the rate is still the placeholder.";

// -364: the -363 note moved here unchanged when -364 became current.
const RELEASE_NOTE_ARCHIVE_363 =
  "-363: every new cost entry now says who spent the money (Spent by), separately from who entered it. Pick the person from the ERP user list, or choose Other and type the name; it is required on new entries, and older entries show a dash. " +
  "Costs, a batch's Costs tab, the Finance register and the Excel export show a Spent by column, and Costs and Finance can be filtered by it. " +
  "Reports now has an Expenses section for people who can see Finance: spend by cost head and by batch, with date, centre, batch, head and Spent by filters, the same figures as the Finance register, and a link that opens the register with the same filters.";

// -363: the -362 note moved here unchanged when -363 became current.
const RELEASE_NOTE_ARCHIVE_362 =
  "-362: every new cost entry now needs its bill - a photo or PDF of the receipt - before it can be added. This applies to everyone, Admin and Finance included. " +
  "One entry can carry up to 3 bills (it was 5). The bill box is on both cost forms, the Costs page and a batch's Costs tab, and Add stays greyed out until a bill is attached. " +
  "On a batch's Costs tab, Add as cost entry on the trainer fee suggestion now fills in the form (Trainer Fee, the amount and the reason) instead of adding the cost straight away: attach the bill, then press Add Cost. " +
  "Entries already waiting for approval without a bill can still be approved; editing one needs a bill. Entries already approved are not changed.";

// -362: the -361 note moved here unchanged when -362 became current.
const RELEASE_NOTE_ARCHIVE_361 =
  "-361: on Costs, on the Finance cost register and in the cost Excel export, the column Source / Entered by (on Finance, Entered by) is now called Requested by and sits just before Approval, so who asked for a cost and who approved it are read side by side. " +
  "The column Requested is now called Requested amount. Only the names and the order change; the entries, the filters and the totals are as before.";

// -361: the -360 note moved here unchanged when -361 became current.
const RELEASE_NOTE_ARCHIVE_360 =
  "-360: on Costs and Finance, and in the cost Excel export, a cost that has not been paid yet now says Not paid instead of Payment Pending. " +
  "The payment status filter offers Not paid and Paid. Nothing about the cost itself changes: who entered it, the amount, the approval and Mark paid work as before.";

// -360: the -359 note moved here unchanged when -360 became current.
const RELEASE_NOTE_ARCHIVE_359 =
  "-359: on Costs and Finance, and in the cost Excel export, the column Approved by is now called Approval, and Approved on is now Approval date. " +
  "A cost that nobody approved used to read Direct (Admin) or Direct (Operations) there, which looked as if someone had approved it; it now says No approval taken. Who entered it is still shown in its own column. " +
  "A cost that was approved still shows the name of the person who approved it, and a pre-approved one still says Pre-approved. The filters are renamed the same way and work as before.";

// -359: the -358 note moved here unchanged when -359 became current.
const RELEASE_NOTE_ARCHIVE_358 =
  "-358: in Admin, Defaults the daily digest setting is now an On/Off switch instead of a tick box, with Off on one side and On on the other. " +
  "It is saved as soon as it is clicked, without the Save button, and a line next to it says it was saved. If the change is refused, for example while Digest only is on, the switch stays where it was and the reason is shown next to it. " +
  "The switch is on; the mail, who receives it, the time and the days are unchanged.";

// -358: the -357 note moved here unchanged when -358 became current.
const RELEASE_NOTE_ARCHIVE_357 =
  "-357: Admin, Defaults has a new switch, Send the daily digest at 22:00 IST, ticked by default. " +
  "Switched off, the 22:00 daily report mail is not sent; the list of people who get it is kept, and Publish now on the Reports, Daily digest screen still sends. That screen says so while the switch is off. " +
  "The switch cannot be turned off while Digest only is on, and Digest only cannot be turned on while the switch is off, because the cost-approval mails would then reach nobody. " +
  "The switch is on, so the mail still goes as before: who receives it, the time and the days are unchanged.";

// -357: the -356 note moved here unchanged when -357 became current.
const RELEASE_NOTE_ARCHIVE_356 =
  "-356: the daily report mail no longer carries the grey description lines under each table. They are still on the Reports, Daily digest screen. " +
  "Against target now reads each row the way it really works. Trainers are a headcount: the target is the total number of trained trainers we should have by that week, and it is not added up over the weeks, so two weeks of 10 mean 10, not 20. The report compares it with the trainers trained today, those assigned to a live batch plus those free to assign. If a week has no trainer figure, the latest earlier one is used. " +
  "Students are counted as new ones each week: a week's target is that week's figure, and the cumulative target is the weeks added up from the first target week. " +
  "A new target, students enrolled (new that week), is added to Against target and to Admin, Targets, which also accepts it in a paste. The running column there now adds up only certified and enrolled, not trainers. " +
  "Who receives the mail and the time it goes are unchanged.";

// -356: the -355 note moved here unchanged when -356 became current.
const RELEASE_NOTE_ARCHIVE_355 =
  "-355: the daily report mail now goes at 22:00 IST instead of 21:00, and only from Monday to Saturday. " +
  "No daily report mail is sent on a Sunday. Sunday's figures are still on the Reports, Daily digest screen, and they count in the cumulative column of the following mails. " +
  "Publish now on the daily digest screen still works on any day, Sunday included. " +
  "Who receives the mail, and the one shared mail for the admins, are unchanged. The time and the days are fixed in the system, not an Admin setting. " +
  "No figure in the report has changed.";

// -355: the -354 note moved here unchanged when -355 became current.
const RELEASE_NOTE_ARCHIVE_354 =
  "-354: the daily report mail now goes to the admins together. " +
  "Until now every person on the daily digest list got a separate mail and could not see who else had it. Now the admins on the list get one mail between them: it is addressed to the first admin on the list, the other admins are in copy, and the mail starts with a line naming everyone it went to, so they can reply to each other on it. " +
  "Only admins whose report is exactly the same share the mail. An admin who cannot see cost figures, or who sees only some centres, gets their own mail as before, so no one sees a figure through the shared mail that their own report would not show. " +
  "Everyone else on the list, and any outside address, still gets a private mail. The time is unchanged, 21:00 IST. " +
  "Publish now on the daily digest screen says how many admins were in the one mail. " +
  "No figure in the report has changed.";

// -354: the -353 note moved here unchanged when -354 became current.
const RELEASE_NOTE_ARCHIVE_353 =
  "-353: a bill can now be attached to a cost entry. " +
  "The cost form has a new field, Bill (optional), for a photo or PDF of the receipt, up to five files. Each file is uploaded as soon as it is picked and listed with View; the cross removes it before you save. An entry without a bill is still accepted. " +
  "A bill can be added or removed only before the entry is approved: when it is first entered, or through Edit on your own waiting entry in My submissions. Once approved, the bills stay as they were. The finance edit and your own later edit of an approved entry do not change them, and the edit form says so. " +
  "The approver sees the bill in the Waiting for your approval box and on the Admin approvals tab, or \"No bill attached\" when there is none. All cost entries has a Bill column, and My submissions shows your own bills. " +
  "A bill on an entry, or on a request that is still waiting, cannot be deleted on its own. " +
  "Someone who cannot see cost amounts sees only that a bill is attached, not the bill itself, because a bill shows the amount. The person who entered the cost always sees their own. " +
  "No figure has changed.";

// -353: the -352 note moved here unchanged when -353 became current.
const RELEASE_NOTE_ARCHIVE_352 =
  "-352: changes to Costs from the 12 November call. " +
  "Edit on a cost entry now takes you to the form, which is titled \"Edit cost entry\". Before, the form filled in at the top of the page while the screen stayed where it was, so the button seemed to do nothing. " +
  "For an entry that has not been paid, Payment date is now blank instead of showing today's date. It was never saved unless you pressed Mark payment done; it only looked as if it had been. " +
  "The \"Waiting for your approval\" box can be folded with Hide the list / Show the list. It remembers your choice on this browser, and the Home card's link still opens it. " +
  "In My submissions, an entry that is still waiting has an Edit button beside Withdraw. It opens the same form with everything you entered filled in, under \"Edit pending entry\". Saving updates the same request, and the approver is told it was updated. " +
  "If you change an entry after an approver has opened it, their Approve or Reject is refused and they are asked to refresh, so nobody approves a version they have not seen. " +
  "Only the person who entered it can edit it, and only while it is waiting. A new cost head cannot be named in an edit. If the head is changed, its pre-approved note is dropped. " +
  "In the daily report and the evening mail, Costs shows Pending approval and Approved as separate rows. The row that added them together has been removed, so a changed approved cost is no longer counted twice. " +
  "No figure has changed.";

// -352: the -351 note moved here unchanged when -352 became current.
const RELEASE_NOTE_ARCHIVE_351 =
  "-351: a correction to the daily report and the evening mail. In Trainers, -350 said the row \"Under preparation (NSDC approved, TOT under way)\" was the same people as Under preparation on the Trainers tab. That was wrong: the tab counts every stage before Certified, the row counted only NSDC Approved and the TOT stages. " +
  "The row is now \"NSDC approved, TOT not yet complete\", with its four stages listed under it. A new row, Under preparation, counts every trainer who is not yet Certified and not rejected or dropped, and matches the Trainers tab for the same login. Trained, not available now comes after Total trainers, because it is not part of the total, and its name says its trainers are already counted in Certified or Rejected / dropped. " +
  "In Candidates, \"Certified (certificate issued)\" is now \"Certificates issued\", and the note says how it differs from the Certified line under Enrolled, and how Training Ongoing differs from In training. " +
  "In Costs, the rows that said \"on the day\" or \"this month\" now give the real dates. The approved figure for the month reads \"Approved, expense date 1 to <report date>\" (on the 1st, just that day), with the report day's part under it. \"Entered this month\" is now \"Total for 1 to <report date> (approved + pending entered in <month>)\" and comes after the two figures it adds up. Under Pending approval, the report day's part sits under its own month's row; when nothing pending was entered in that month it comes first, named by its day alone. " +
  "The notes under Costs and Against target now also say how a cost that needs no approval, a pending change to an approved cost, Trainers trained and Candidates certified are counted. " +
  "No existing figure has changed. Trainers has one new total row and one new breakdown, and the Costs rows are in a new order.";

// -351: the -350 note moved here when -351 became current. One clause was false as shipped (the Trainers row was NOT the same
// group as the Trainers tab's Under preparation); the text is kept as it went out and the correction is marked inside it.
const RELEASE_NOTE_ARCHIVE_350 =
  "-350: the daily report and the evening mail now say plainly what each row counts. In Trainers, the row that read \"NSDC approved\" is now \"Under preparation (NSDC approved, TOT under way)\", the same people the Trainers tab shows as Under preparation (this was wrong, corrected in -351). " +
  "In Costs, Pending approval comes first; the approved rows say \"Approved\"; and a new row, Entered this month, adds approved and pending together. A cost is counted as approved only after someone approves it. " +
  "No figure has changed, only the wording.";

// -350: the -349 note moved here unchanged when -350 became current.
const RELEASE_NOTE_ARCHIVE_349 =
  "-349: a student who was certified or failed now waits before joining another batch: 6 months from the certificate date, or from the result date for a fail. " +
  "Joining any batch is refused until then, and the message gives the date. The batch's student list shows them as \"Eligible from <date>\" without an Add button. " +
  "A student who dropped out, or whose batch was cancelled, can join straight away. The 6 months is Admin, Defaults, Training cooldown.";

// -349: the -348 note moved here unchanged when -349 became current.
const RELEASE_NOTE_ARCHIVE_348 =
  "-348: a person on the daily digest list now gets the digest even when emails are switched off for their account. " +
  "Their other emails (approvals, costs) stay off. In Admin, Users and Admin, Defaults the label now says so.";

// -348: the -347 note moved here unchanged when -348 became current.
const RELEASE_NOTE_ARCHIVE_347 =
  "-347 explains two figures in the daily digest. Under Enrolled, new rows show where those people are now (enrollment in progress, training ongoing, certified, failed and so on), using the same words as the Candidates screen, and they add up to Enrolled. " +
  "In Costs, pending approval is split by the month each request was raised and payment pending by the month of the expense, back to the oldest open item. " +
  "Admin, Defaults now has a link from the digest recipients to the digest screen, where Publish now is.";

// -347: the -346 note moved here unchanged when -347 became current.
const RELEASE_NOTE_ARCHIVE_346 =
  "-346: on the candidate screen, History now shows a centre login only the batches held at its own centres. " +
  "Admin and Operations still see every batch the student joined, at any centre.";

// -346: the -345 note moved here unchanged when -346 became current.
const RELEASE_NOTE_ARCHIVE_345 =
  "-345 lets a free student join a batch at any centre, and shows every student their full course history. " +
  "A student is free when no running batch holds them: they finished a batch, dropped out, or never joined one. A free student no longer belongs to a centre and can join any centre's batch; joining moves their centre and course to the new batch, and this is recorded in the audit. " +
  "In a batch, Add from pool now lists the free students of every centre you can see, this centre first. If you look after one centre only, Find by mobile or CAN ID adds a free student from another centre; type the exact number. " +
  "A batch upload attaches a free student from another centre who already has that CAN or APAAR ID, instead of making a second record; a match on mobile number alone is still only a warning. " +
  "Students who sign in to My Training now see My courses, one card for each batch they joined, with dates, attendance, result and certificate number. On the candidate screen, the new History list shows the same for staff. " +
  "Fixed: a student is shown as Certified only when their latest batch passed, and a finished batch with no result yet shows Training Completed, not Training Ongoing. The government attendance figure now shows only against its own batch. " +
  "My Training sign-in is safer: a code opens exactly the student it was sent for, and a mobile number gets at most 10 date-of-birth tries an hour.";

// -345: the -344 note moved here unchanged when -345 became current.
const RELEASE_NOTE_ARCHIVE_344 =
  "-344 tidies the daily digest after its figures were checked against the records (every figure matched). " +
  "The notes under the tables now say what each figure counts: Enrolled now includes everyone who entered the batch journey, joins count seats, batches created include cancelled ones, cost figures go by the expense date, and Trained, not available is not added again (its people are already inside Certified or Rejected / dropped). " +
  "On Reports, Daily digest, choosing a table in Show also hides the candidate lists below the tables, and three quick changes in a row (Show, Range from, day) are all kept. " +
  "A viewer without the cost figures no longer reads a sentence about them, and the mail names at most 10 batches on a big joining day and counts the rest.";

// -344: the -343 note moved here unchanged when -344 became current.
const RELEASE_NOTE_ARCHIVE_343 =
  "-343 fixes one thing on Reports, Daily digest: choosing a table in Show and then, straight away, a Range from date no longer puts Show back to what it was before. " +
  "Both choices are now kept, on the screen and in the link. Nothing else changes.";

// -343: the -342 note moved here unchanged when -343 became current.
const RELEASE_NOTE_ARCHIVE_342 =
  "-342 lets the daily digest cover any range of days, and makes Reports, Daily digest easier to work with. " +
  "Next to the day there is now an optional Range from date. With a range chosen, the last column counts everything from that day up to the chosen day, for example Monday to Thursday, and Against target adds up only the weekly targets of the weeks the range covers. " +
  "Publish now mails the range that is on the screen, and the mail's subject and link name it. The 21:00 mail is unchanged. " +
  "A Show menu picks one table (Trainers, Candidates, Against target or Costs) or all of them. " +
  "Clicking a column heading sorts the rows by it; under the headings you can filter rows by name or set a minimum for a column, and Hide zero rows hides the rows that are all zero. " +
  "Each table has a Download CSV button that saves the rows as shown, ready for Excel. Against target shows a bar for how far the week has got towards its target. " +
  "The figures themselves, and who may see them, are unchanged.";

// -342: the -341 note moved here unchanged when -342 became current.
const RELEASE_NOTE_ARCHIVE_341 =
  "-341 turns the daily digest into tables, and adds weekly targets, a reason for trainers who are not available, and a record of who signed in. " +
  "The 21:00 mail and Reports, Daily digest now show the same tables: Trainers by stage, Candidates, Against target and Costs, each with the position now, the day, the week (Monday to Sunday) and the total since the first target week. " +
  "Against target shows trainers trained, candidates in training and candidates certified for the week and in total, with the difference marked plus or minus. " +
  "Weekly targets are entered by an Admin under Admin, Targets, typed into the grid or pasted from a spreadsheet; every value is checked before anything is saved. " +
  "In training now counts only candidates whose batch is Active and has really started. " +
  "A trainer marked Unavailable, or dropped after being certified, now needs a reason: Backed out, Absconding or Temporarily unavailable; the digest counts them separately. " +
  "Every sign-in is recorded. Admin, Users and Access shows each person's last sign-in, and a day's activity shows who signed in, how often and what they changed, with a full log per person. " +
  "Payment pending in the digest now includes cost entries made later in the day; before, entries after 05:30 IST were left out. " +
  "No other screen or permission changes in this release.";

// -341: the -340 note moved here unchanged when -341 became current.
const RELEASE_NOTE_ARCHIVE_340 =
  "-340 lets a student join another batch once their batch is over. " +
  "When a batch is Completed, Closed or Cancelled, its students are free to join a new batch of any course at any centre, with the same mobile number and the same Skill India CAN ID; no second candidate record is created. " +
  "This does not depend on the result: a student who passed, failed or was never assessed is freed the same way, and a student who was dropped from a batch is free at once. " +
  "While a batch is still waiting for results or closing, its students stay on it and cannot join another batch. " +
  "The finished batch keeps its roster, results, certificates and reports unchanged, and its students are not counted as dropouts. " +
  "A student who rejoins takes the course and centre of the new batch, and the change is recorded in the audit trail. " +
  "Reopening a finished batch, or restoring a cancelled one, is refused while any of its students is already in another batch, and the refusal names them. " +
  "The six-month gap between batches remains a warning only. " +
  "No other screen, figure or permission changes in this release.";


// -340: the -339 note moved here unchanged when -340 became current.
const RELEASE_NOTE_ARCHIVE_339 =
  "-339 adds the remaining cost reports to the Finance page. " +
  "Spend by centre, Spend by job role and Monthly spend now show each row split by cost head, with a grand total, in the same way as the batch table. " +
  "A new Spend by trainer table shows the costs tagged to each trainer, split by cost head; costs with no trainer are shown as Unassigned. " +
  "Two new tiles at the top show the number of trainees enrolled on the batches with spend, and the cost per enrolled trainee. " +
  "The Excel download has the same splits on its location, job role and monthly sheets, and a new trainer sheet. " +
  "No other screen, figure or permission changes in this release.";

// -339: the -338 note moved here unchanged when -339 became current.
const RELEASE_NOTE_ARCHIVE_338 =
  "-338 completes the Project Report on the Finance page. " +
  "A batch can now carry its own budget, entered on the batch page. Only someone with finance rights can see or change it; anyone else who tries to change it is refused and nothing is saved, and the audit trail hides the amounts from them. " +
  "The per-batch table on the Finance page is now called Project Report and shows, for each batch with spend, its location, job role, start and end dates, status, duration, target seats, enrolled, certified, fill rate, certification rate, budget, actual spend, variance, percentage of budget used, and cost per enrolled and per certified. " +
  "Where a figure cannot be worked out, for example no target seats, nobody enrolled yet or no budget entered, the cell shows a dash. " +
  "With a date or cost-head filter on, the actual spend covers only the filtered entries while the budget stays the whole budget of the batch. " +
  "The Excel download from the Finance page has a Project Report sheet with the same columns. " +
  "No other screen, figure or permission changes in this release.";

// -338: the -337 note moved here unchanged when -338 became current.
const RELEASE_NOTE_ARCHIVE_337 =
  "-337 fixes how a trainer is counted as busy when a batch is waiting for its results. " +
  "A batch that is waiting for results no longer holds its trainer: the trainer can be given to another batch whose dates overlap, which was refused before. " +
  "Saving an edit to a batch that already carries a trainer is no longer refused because of an older clash when the edit only keeps or shortens the dates and leaves the trainer and the time slot as they were. An edit that starts earlier, ends later, changes the trainer or changes the slot into a real overlap is still refused, and a refused edit saves nothing. " +
  "Putting a batch that is waiting for results back to Active is now refused, with the reason, when its trainer or its room is already taken by another batch in those dates, and nothing is changed by the refusal. " +
  "The planning tracker keeps batches that are waiting for results on the board, so their trainer and dates remain visible there. " +
  "No other screen, figure or permission changes in this release.";

// -337: the -336 note moved here unchanged when -337 became current.
// -336 note: one clause per checked criterion of qa-2958 A1/A2, qa-2984 L1-L3 and qa-cm-polish (QA-2985, QA-2990), judged over
// what users of production receive (-335 .. the -336 bump). No number is quoted.
const RELEASE_NOTE_ARCHIVE_336 =
  "-336 tightens the approved-amount box, limits three lists to the centres a user may see, and fixes two smaller faults. " +
  "On the cost approval box and on Admin, Approvals, the approved-amount field now accepts only a whole number or a decimal: commas, a currency sign, letters or a second dot cannot be typed or pasted into it, and nothing is rewritten for you. If the box holds something that is not a usable number, such as a lone dot, Approve sends nothing and says why, instead of approving the full requested amount. An empty box still means approving the full amount, as before. " +
  "Invoices, sheet changes and workbook changes now follow the same centre rule as the rest of the system: a user limited to certain centres sees and can act on only those centres' rows, and is refused a row of another centre with nothing changed. Workbook changes are not tied to any centre, so a user limited to centres now sees none of them and cannot act on them. Administrators and users not limited to centres see exactly what they saw before. " +
  "The Create a Trainer login button on a trainer's page now appears only to users who hold the right to manage user logins; others, who were refused when they pressed it, no longer see it. " +
  "A request whose body is not a JSON object, for example null or a list, is now answered with a plain refusal instead of a 'Something went wrong' error, and nothing is written. " +
  "No other screen, figure or permission changes in this release.";

// -336: the -335 note moved here unchanged when -336 became current.
// -335 note: one clause per checked criterion of qa-batch-media-zip (field ask via Umesh, 2026-10-24), judged over what
// users of production receive (-334 .. this bump). M1 (the section shows after Active; measured on Assessment Awaited by the
// suite, the other post-Active states share the same branch and are the live checker's to see), M2 (per-day ZIP: that day's
// photos and videos only, under a folder named by the date), M3 (all-days ZIP: one folder per day with media, attendance
// sheets left out), M4 (same doors as the daily logs: a Center Manager of another centre and an anonymous caller refused),
// M5 (MISSING.txt), M6 (the Active entry form unchanged). No number is quoted.
const RELEASE_NOTE_ARCHIVE_335 =
  "-335 makes the photos and videos of a batch's daily logs visible after training ends, and lets them be downloaded as ZIP files, one folder per day. " +
  "Until this release the Daily Execution tab of a batch showed nothing once the batch had moved to Assessment Awaited, Completed, Closed or Cancelled, so the photos and videos trainers had uploaded could no longer be seen there; they had not been deleted. " +
  "The tab now lists, for every day that has at least one photo or video, the date, the photos and videos of that day, and a Download ZIP button for that day. A Download all days button gives one ZIP with one folder per day, each folder named by its date. " +
  "The same list also appears under the daily-log form while a batch is running; the form itself is unchanged. " +
  "The ZIP holds photos and videos only: attendance sheets are not included. If a file named in a daily log cannot be fetched from storage, the ZIP includes a MISSING.txt that lists it, instead of leaving it out without saying so. " +
  "Only people who can already see the batch's daily logs can download them: a user limited to other centres is refused. " +
  "No other screen, figure or permission changes in this release.";

// -335: the -334 note moved here unchanged when -335 became current.
// -334 note: one clause per checked criterion (qa-2996, Umesh 2026-10-22 "Operations jaise 9"), judged over what users of
// production receive (-333 .. this bump). The Center Manager code default is now 9 rights (the Operations default set minus
// the cost right and the three delete rights); a stored role row, which production has, still wins and is not changed. The
// nine is pinned by the CM1 and CM8 arms of the roles suite, the grant-then-own-centre cost arms by CM2/CM3/CM5. No clause
// states anything about Operations beyond the match the decision itself names, and none claims a fix to a stored row.
const RELEASE_NOTE_ARCHIVE_334 =
  "-334 changes the built-in default rights of the Center Manager role and corrects two sentences of the -333 note. " +
  "A Center Manager's default rights are now nine, the same nine rights the Operations team currently holds on this site: they no longer include entering costs, deleting candidates, trainers or batches, or the actions that need those rights, such as restoring archived candidates and archiving or restoring several candidates at once. " +
  "On this site the Center Manager role was already set to these nine rights on the permissions screen before this release, so this release does not change what any current Center Manager can do; it makes the built-in default match that setting. " +
  "Creating batches and candidates, mapping candidates into batches and marking attendance at their own centre(s) stay available to a Center Manager, and so does the limit to their own centre(s). " +
  "An Admin can still give a Center Manager the right to enter costs, for their own centre(s), on the permissions screen. " +
  "This corrects the -333 note, which said a Center Manager has the same default rights as the Operations team and can enter costs for their own centre(s): by default they cannot enter costs. " +
  "No other screen, figure or permission changes in this release.";

// -334: the -333 note moved here unchanged when -334 became current.
// -333 note: one clause per checked criterion (center-manager-role CM1-CM7, withdraw-fixes QA-2977/QA-2978),
// corrected after the bump review (qa/evidence/release-333-bump-review.md): fixed centre fields are REFUSED, not parked;
// approve/create-users is "by default" (rights are grantable); other centres "cannot be opened" (plan-batch is in repair).
// -332 note: each clause is one checked criterion, judged over what users receive (3cfe6ed = -331 ..
// this bump). approval-withdraw (dual PASS cycle 0, qa/verdicts/approval-withdraw.md and .b.md, head
// 7a7c79e): the person who raised a request can withdraw it while it is Pending, from My submissions
// on the Costs page, Admin -> Approvals and the Finance head approvals; a request raised by someone else
// is refused (another approver, an Admin, a finance reader and a second Operations user were each
// refused); a request that is no longer Pending cannot be withdrawn; a withdrawn request is shown as
// "Withdrawn" with who, when and the reason, nothing is applied and no ledger row is written, and it
// leaves the Pending lists and the Home count; the Costs approval box has a Withdrawn tab; withdrawing a
// request for a new cost head marks that head Rejected, as a rejection does (manifest, review open
// question; the head's costs are NOT claimed usable). No number is quoted. No clause claims more than
// those verdicts and the manifest.
const RELEASE_NOTE_ARCHIVE_333 =
  "-333 adds a new user role, Center Manager, makes two small corrections to the Withdraw button, and tightens what centre-limited logins can do with trainers. " +
  "In Admin -> Users an Admin can now give a user the Center Manager role and must pick one or more centres for them; a Center Manager cannot be saved without a centre. " +
  "A Center Manager has the same default rights as the Operations team, but only for their own centre(s): with those default rights, records of other centres cannot be opened or changed, and a batch, candidate, trainer request or trainer cannot be moved to or tied to another centre. " +
  "As with a Principal login, a Center Manager cannot change their centre's code, name, TC, AEBAS or status fields, and their changes to its other details, approved targets and rooms go to an Admin for approval. " +
  "A Center Manager gets only the alerts tied to their own centre(s) and can enter costs for them; by default the role has no right to approve requests or to create users. " +
  "When an Admin changes a Center Manager's centres, the change applies to their open session within a few seconds. " +
  "Logins limited to particular centres (Center Manager, Location, Trainer, and Enrollment logins given a centre limit) can no longer tie a trainer to, or untie a trainer from, another centre, and when such a login asks batch planning about a trainer outside its centre(s) it is now refused instead of being shown that trainer's name and status; asking about a trainer that does not exist now gets 'not found'. " +
  "The Operations team is unchanged. " +
  "Withdraw: asking to withdraw a request raised by someone else now gets the same answer as asking for a request that does not exist; and after a cost-edit request is withdrawn, its raiser can submit the same edit again. " +
  "Apart from these, no screen, figure or permission changes in this release.";

// -333 note: one clause per checked criterion (center-manager-role CM1-CM7, withdraw-fixes QA-2977/QA-2978, qa-2983 plan-batch trainer scope).
const RELEASE_NOTE_ARCHIVE_332 =
  "-332 lets the person who raised a cost or approval request withdraw it while it is still waiting. " +
  "On a request you raised that is still Pending, the Costs page (My submissions), Admin -> Approvals and the Finance cost head approvals now show a Withdraw button. " +
  "It asks you to confirm and lets you add a reason. " +
  "A request raised by someone else cannot be withdrawn, even by an Admin, and a request that has already been approved, rejected or withdrawn cannot be withdrawn. " +
  "A withdrawn request is shown as \"Withdrawn\", with who withdrew it, when, and the reason if one was given. " +
  "Nothing is applied from a withdrawn request and no cost is posted from it. " +
  "It leaves the Pending lists, it is no longer counted on the Home page, and the Waiting for your approval box on the Costs page has a Withdrawn tab. " +
  "Withdrawing a request for a new cost head marks that head as Rejected, in the same way as a rejection does. " +
  "No other screen, figure or permission changes in this release.";

// -331 note: each clause is one checked criterion, and the note is judged over what users receive
// (6c0b46d = -330 .. this bump). costs-approval-box (dual PASS cycle 2, qa/verdicts/costs-approval-box.md
// and .b.md): the "Waiting for your approval" box on the Costs page, the pending count in its title and
// on a new Home card, the count staying right with more than 100 approvals of all kinds waiting, the
// "newest 100 of the total" line when more than 100 cost requests wait, Admin -> Approvals unchanged.
// f1-partial-amount (PASS cycle 0, qa/verdicts/f1-partial-amount.md): approving less than requested -
// 3,000 or the rupee-sign form is read as 3000; unreadable text is not sent and never approves the full
// amount; Admin -> Approvals and the new box. No clause claims more than those verdicts.
// -332: the -331 note moved here unchanged when -332 became current.
const RELEASE_NOTE_ARCHIVE_331 =
  "-331 adds a \"Waiting for your approval\" box for cost requests, and makes the amount typed when approving less than requested safer. " +
  "People who can decide cost requests now see a \"Waiting for your approval\" box at the top of the Costs page, with filters and Pending, Approved and Rejected tabs. " +
  "The box title and a new card on the Home page show the number of cost requests waiting for a decision, and that number stays right when more than 100 approvals of all kinds are waiting. " +
  "When more than 100 cost requests are waiting, the box says it shows the newest 100 of the total. " +
  "Admin -> Approvals keeps working as before. " +
  "When approving less than the requested amount, an amount written like 3,000 or ₹3,000 is now understood as 3000. " +
  "An amount that cannot be read is not sent; the screen asks for a plain number instead of approving the full requested amount. " +
  "This applies in Admin -> Approvals and in the new box. " +
  "No other screen, figure or permission changes in this release.";

// -330 note: each clause is one checked criterion. pending-head-cap-bind (dual PASS cycle 1,
// qa/verdicts/pending-head-cap-bind.md and .b.md): the approver sees the limit of a Pending cost head;
// Approve is refused when the creator changed amount, unit, minimum billable or basis after the approver
// loaded it, and nothing is saved. help-approvals (PASS, qa/verdicts/help-approvals.md): the Approvals
// section in the Help manual (Admin role, with screenshots). No clause claims more than those verdicts.
// -331: the Costs approval box sentence that HEAD carried here shipped after -330 (12f6ec1 came after
// 6c0b46d) and now lives in -331's note, so this archive describes only what -330 shipped.
const RELEASE_NOTE_ARCHIVE_330 =
  "-330 changes how a cost head waiting for approval is signed off, and adds a section to the Help manual. " +
  "The person approving a cost head that is still waiting for approval now sees its pre-approved limit on the approval screen. " +
  "If the person who created the head changes that limit (the amount, the unit, the minimum billable or the basis) after the approver opened it and before the approver presses Approve, the approval is refused with a message that reads \"Limit changed from ... to ..., please review again.\" and nothing is saved, so the head stays waiting and the approver can look at the new limit and decide again. " +
  "The Help manual has a new Approvals section, shown to Admins, with screenshots of where the Approvals tab is and how to approve in full, approve less or reject a request. " +
  "No other screen, figure or permission changes in this release.";

// -329 note: each clause is one checked criterion. subject-amount (Umesh 2026-10-19, "Amount in mail
// subjects: show it only to the 4 people with finance access"): C1 the approval-needed email, C2 the
// decision email, C3 the "not changed" clauses (bell, everyone without the right). "finance pages" is
// the finance.view right, the same one the in-app lists use. Nothing here says "every" or "always"
// beyond what the pins in check-approval-decision-mail.mjs (S1-S3) exercise: three audiences
// (everyone holding the role, a named list, finance approvers) and both decisions.
// Mail-log clause: S4 pins (MailLog rows masked for the holder on the role, named, finance-grant and decision paths).
const RELEASE_NOTE_ARCHIVE_329 =
  "-329 changes who sees the amount in approval emails. " +
  "In the 'approval needed' email, the amount, and any other figure in the request's description, now appears in the subject and in the message only for people who can see the finance pages; everyone else who receives that email gets the same text as before, with the amount hidden. " +
  "The email that tells someone their request was approved or rejected follows the same rule: it shows the amount only if that person can see the finance pages. " +
  "The mail log that administrators can open records both of these emails with the amount hidden, even for the people who were sent the amount. " +
  "The in-app notification bell is not changed by this release. " +
  "No other screen, figure or permission changes in this release.";

// -328 note: each clause is one checked criterion. approval-decision-mail (PASS,
// qa/verdicts/approval-decision-mail.md): C1-C3 decision mail, C4 requester excluded from the
// approval-needed mail, C5 self-approval refusal (already enforced, now pinned - so the note says
// "still", not "now"). approval-decision-mail-r2 (PASS, -r2.md): C6 reason only with finance.view,
// C7 not folded into digest-only. Not live-exercised on production: no decision is taken there.
const RELEASE_NOTE_ARCHIVE_328 =
  "-328 changes who is emailed about approval requests. " +
  "When a request is approved or rejected, the person who raised it now gets an email saying which way it went and who decided it. " +
  "When the approver typed a reason or comment, it is included only for someone who can see the finance pages; anyone else is told to open the app or ask the approver instead. " +
  "This email is not held back for the daily digest, even when per-request emails are set to arrive that way, because the digest does not list decisions; switching email off, or off for that person's account, still stops it. " +
  "The 'approval needed' email no longer goes to the person who raised the request, even when they are themselves an approver; it goes to everyone else who receives it. " +
  "As before, nobody can approve their own request. " +
  "No other screen, figure or permission changes in this release.";

// -327 note: each clause is one checked criterion. QA-2930 (dual PASS, verdicts
// qa-2930-import-lookalike-scope.md / .b.md): C1, C4, C5; C2 is the "unchanged" clause.
// QA-2923 (dual PASS): C1-C4. -326 (fb40e2b, 52e600c) changed nothing a user receives.
const RELEASE_NOTE_ARCHIVE_327 =
  "-327 changes what the candidate import reveals about people outside your access, and who may add an outside email address to the daily digest. " +
  "In the Import Excel preview, when a row looks like a candidate who belongs to a centre outside your access (by phone, alternate phone, or name and date of birth), that candidate is no longer named and none of their details are shown; the preview says only that a possible duplicate exists at a centre you cannot see. " +
  "The lines saying an APAAR ID or portal Candidate ID is already taken no longer name a holder outside your access either, and the ID is still not used for the new row. " +
  "What an administrator, or any user whose access covers every centre, sees is unchanged, and so is what a user sees about candidates at their own centres. " +
  "In the daily digest settings, only an administrator can add a recipient by typing an email address; anyone else who holds the settings right is refused if they try, and can still pick existing users and keep or remove addresses already on the list. " +
  "The duplicate check on the Add Candidate form, for a Location or Trainer user whose access covers no centre, now finds nothing instead of searching every centre. " +
  "No other screen, figure or permission changes in this release.";

const RELEASE_NOTE_ARCHIVE_325 =
  "-325 lets the candidate import put the sheet's people straight onto a batch. " +
  "In the Import Excel window, once a location and a job role are chosen, an optional Add to batch list offers the open batches (planning, ready or active) of that location and job role. It is offered only to someone who may assign candidates, and the server asks for both the import right and the assign right. " +
  "The preview says how many will be added to the batch and warns before the roster would pass its target. " +
  "If a row's APAAR ID or portal Candidate ID already belongs to a candidate in the system, no second candidate is made for it: the preview shows who holds it, with a link to that person and a tick box, and only the people you tick are added to the batch; unticked people are left as they were. " +
  "A candidate who is already in another batch, or who belongs to another centre or job role, cannot be ticked, and the preview says why. A holder at a centre outside your access is not named. " +
  "After the import the screen reports how many were created, how many were added and which were refused with the reason, counted from what was actually saved. " +
  "Importing without choosing a batch works as before. " +
  "The centre and job-role joining checks for adding from the batch screen, bulk assign and this import are now written once and shared. Two visible differences: bulk assign now also refuses a batch whose centre is not operational, as adding one candidate at a time already did, and adding one candidate from the batch screen now refuses an archived candidate, as bulk assign and this import already did.";

// Preserve the previous public note as literal history.
const RELEASE_NOTE_ARCHIVE_324 =
  "-324 repairs candidate links to their assigned batches and adds cost-entry and daily-report controls. " +
  "Pending or rejected cost heads cannot authorize new ledger commitments, even with the ordinary cost approval rule off. " +
  "For an approved cost head, disabling pre-approval or lowering its cap on the same terms takes effect without another proposal; enabling or increasing pre-approval, or otherwise changing its calculation terms, waits for another finance approver while the existing policy remains effective. " +
  "Finance and Costs show head approval markers, approver details and payment filters; costs can be filtered by head and subhead. " +
  "Creators with current access can change or remove their own unpaid entries, with confirmation for approved entries; material changes to an approved entry go back for approval. " +
  "Removed creator entries can be restored; paid entries remain locked to their creator. Eligible retries of the same submission and key reuse its recorded result, subject to current access and visibility. " +
  "The daily report includes daily enrolments and actual training starts, plus current enrolled and ongoing learner totals with their measurement time. " +
  "An Admin can select ERP recipients or add external addresses. ERP recipients retain their own centre scope and finance permissions; explicitly chosen external addresses without an ERP account receive the full report. " +
  "Manual publication and the 9 PM India-time schedule are separate sends, with recorded sent, skipped or failed outcomes.";

const RELEASE_NOTE_ARCHIVE_323 =
  "-323 changes the Candidates, Locations, Batches and Reports screens, and changes how a new "  +
  "cost head is approved. "  +
  "On the Candidates screen, a Download Excel button saves the candidates that match the current "  +
  "filters and search, with the columns the table is showing, in the order it shows them. The "  +
  "Columns picker offers extra optional columns that start hidden: email, alternate phone, "  +
  "gender, date of birth, father's name, district, education and the SIDH candidate id. Aadhaar "  +
  "and APAAR numbers are not offered and are not in the file. The button is not shown on the "  +
  "Archived tab. "  +
  "When someone hides a column on the Candidates table, or on a table built the same way, a chip "  +
  "beside it says how many columns are hidden, and Reset brings the default columns back. On the "  +
  "Locations screen the Approval (centre) column now shows by default. "  +
  "On Batches, creating a batch with the trainer or the room left on Assign later already worked, "  +
  "and still does; a trainer or room that is chosen is checked for a clash, and one left on "  +
  "Assign later is not. What changes is the message when a trainer or room is already booked: it "  +
  "now names the batch that holds it and the date that booking runs until, and suggests Assign "  +
  "later. The batch edit form now reads assign later for an empty trainer or room instead of a "  +
  "bare dash. Choosing a trainer or room afterwards goes through the same clash check. "  +
  "The Planning tab on Batches shows Target, Mobilised and Gap against the planned batches it lists, with a "  +
  "summary at the top for the batches starting this week, India time: total target, total "  +
  "mobilised and total gap. Target is the seats planned for the batch. Mobilised is the "  +
  "candidates currently on its roster. Gap is Target less Mobilised, counted as zero for a batch "  +
  "that is over-filled, and the total gap adds up those per-batch figures. "  +
  "Reports has a Recently approved strip: centre and job role targets approved in a recent period "  +
  "the person picks, grouped by centre and job role with a count, for the centres that person's "  +
  "access covers. Approvals made before this release carry no date, so they are not in the strip, "  +
  "and the strip says that; it fills as new approvals are made from now on. "  +
  "A new cost head, whether typed in the cost form or added in Master Lists, is created at once "  +
  "and marked not approved until a finance approver other than the person who created it approves "  +
  "it. This now includes a head created by an Admin. In the cost form, choosing Others asks for a "  +
  "name for the new head, and a cost cannot be filed under the bare Others head; Other, Others, "  +
  "Misc and Miscellaneous are not accepted as the new name. That naming rule is on the cost form; "  +
  "Master Lists does not apply it, and a cost that was already waiting for approval under Others "  +
  "before this release is not re-checked.";

// -323: the -322 note moved here as its own literal string, never an alias (the -310 defect).
const RELEASE_NOTE_ARCHIVE_322 =
  "-322 lets the public attendance lookup send that second-factor code by email, not only by "  +
  "text message. "  +
  "A candidate with no date of birth on file needs a one-time code before an attendance link is "  +
  "issued. Until now that code could only go by text message, which is not switched on, so those "  +
  "candidates could not get in by themselves. From this release the code is sent to the email "  +
  "address on file when there is one, and email is delivering; a candidate with no email on file "  +
  "still needs text messaging, once it is switched on, or their centre coordinator, as before. "  +
  "A candidate who has a date of birth on file is unaffected. "  +
  "No other screen, figure or permission changes in this release.";

const RELEASE_NOTE_ARCHIVE_317 =
  "-317 changes how a batch is deleted, who may remove a result that has already been recorded, and "  +
  "what happens when someone who left a batch is taken back into it. "  +
  "Deleting a batch no longer asks for confirmation in a browser dialog: the delete opens a panel "  +
  "where the batch code has to be typed exactly as it is, together with a reason, and Confirm stays "  +
  "unavailable until both are given. What the batch was - its code, stage, location, programme and "  +
  "planned dates - is recorded alongside the deletion, because a deleted batch cannot be brought "  +
  "back. Who is allowed to delete a batch has not changed. Removing a result that has been recorded "  +
  "now needs a right of its own, held by an administrator; until this release any role that can mark "  +
  "results could send that request. No screen in the product offers this result delete yet, so "  +
  "nothing on any page changes: the right guards the request itself. "  +
  "A candidate who was dropped from a batch can now be taken back into that same batch. Until this "  +
  "release the attempt ended in a database error, and the only way round it was for an "  +
  "administrator to erase the earlier membership outright - which the product refuses once any "  +
  "attendance, result or government-portal row has been recorded against it. Their original "  +
  "place on the roster is restored rather than a second one being created, so the attendance and "  +
  "results already recorded against them stay attached, the joining date is set afresh, and the "  +
  "reason they were dropped is kept in the record of what changed. "  +
  "The setting that requires a candidate's fee to be recorded before their enrollment can be "  +
  "completed can no longer be switched on, because the product has had nowhere to record that fee "  +
  "since fees were withdrawn. Where the setting is already on, this release does not change it and "  +
  "it has to be switched off in Admin settings. "  +
  "When candidates are added to a batch from the candidates list, a failure no longer shows raw "  +
  "database text; where a record already exists, the message names what clashed. "  +
  "In the activity trail, deleting a batch reads as a sentence again rather than as a block of "  +
  "stored data, and so does the line recorded when an approval is created; the full detail is still "  +
  "kept underneath for anyone auditing it.";

// -317: the -316 note moved here as its own literal string, never an alias (the -310 defect).
// -316. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master 2a11aac..this bump: 67da001 qa-candidates-purge checked-PASS c2, verdict ce238141).
// [C1] no counts. Every clause is scoped to what the cycle-2 verdict measured, not to what the unit
// intends: grantable = permissions.ts candidates.purge + e2e-roles default/grant/revoke arms; typed
// name + reason = checker Mode D 41/41 (Confirm disabled until both); the blockers named are exactly
// the PurgeBlocker keys in candidate-archive.ts:52 (not_archived, batch_history, results, govt_rows,
// documents) - the first draft of this note claimed a COST-ENTRY refusal that cannot exist (CostEntry
// carries no candidate field, :51) and omitted DOCUMENTS, the blocker Umesh himself ruled on in spec
// section 9 answer 2; caught pre-push by erp-d7 as QA-2781 (S3, 82f11e0f) and corrected here.
// 'attendance' is kept: DailyLog.present_member_ids holds BatchMember ids, so attendance is refused
// through the batch-history query (:49-50) - true to what a user meets, with no query of its own.
// masked fields = the checker's own DB read-back plus /api/audit/Candidate/<id> as
// Admin AND Operations; 'kept, with who acted, which field changed and when' = row count and
// field/actor/created_at untouched; sheet clauses = its own two-marker probe (old phone not
// re-created, a genuinely new row still created, review names the row by number).
// [C2] boundary words: 'the activity trail and the mail records ... and the records of changes that
// came from a watched sheet' names ONLY the three stores the verdict read back. Workbook snapshots,
// notification and follow-up text, unattached uploads and mail logged under other entities are NOT
// masked (manifest disclosure) - so the note says nothing like 'everywhere' or 'all records'.
const RELEASE_NOTE_ARCHIVE_316 =
  "-316 adds a permanent delete for a student record that has already been archived. An Admin, or "  +
  "a user an Admin grants the right to, can delete such a record from the Candidates screen after "  +
  "typing the student's name and a reason. The delete is refused while the record is still active, "  +
  "while it is attached to a batch, a result, attendance or a government row, and while any "  +
  "documents are still on file - those are removed first. The "  +
  "activity trail and the mail records for that student are kept, with who acted, which field "  +
  "changed and when, but the name, phone number, email, date of birth and government id numbers "  +
  "they carried are replaced by a masked form; the records of changes that came from a watched "  +
  "sheet are masked the same way. A student deleted this way is not created again by the sheet "  +
  "sync while the row is still on the sheet, and the sync names that row by its row number.";

// -316: the -315 note moved here as its own literal string, never an alias (the -310 defect).
// -315. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master aa89d6d..this bump: 880444b qa-2761-save-button-feedback checked-PASS c1, verdict
// 181c14fa). [C1] no counts. Screens named = the manifest's wired-button list; check mark / red scoped
// to buttons with the feedback prop (maker mutants M3/M5/M6 + checker Mode D DefaultsTab, forced-500
// Add Program); 'stay open' = QA-2763 1-4 (H1-H5); parked 202 = H9 + checker probe; not-yet list =
// QA-2773. Closure Saves return to active on failure rather than red (disclosed) - so the note does
// not name closure; batch status buttons = Mark Ready/Start/Record it/Complete/Cancel/Reopen (feedback prop).
const RELEASE_NOTE_ARCHIVE_315 =
  "-315 is about what a save button shows after it is pressed. On the batch, plan, location, Admin, "  +
  "Costs and Trainers screens and in the candidate edit form, a button that sends a save is disabled "  +
  "and shows that it is working until the server answers, so pressing it twice does not send the "  +
  "save twice. On Admin Defaults, the batch status buttons, bulk enrollment and the attendance grid, the plan editor, "  +
  "location details and contacts, and the Costs page, a save that succeeds shows a check mark on a "  +
  "green button, and a save that fails turns the button red while the error is shown. The batch "  +
  "status forms, the plan milestone editor, location contacts and the batch round and daily log "  +
  "editors used to close or clear what had been typed when a save was refused; they now stay open "  +
  "with the error. A save that is sent for approval instead of being applied does not show a check "  +
  "mark. Save buttons on the Candidates and Finance screens and on approvals do not show a check "  +
  "mark yet.";

// -315: the -314 note moved here as its own literal string, never an alias (the -310 defect).
// -314. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master 33989fa..this bump: fb09cda qa-2736 checked-PASS c2, verdict b4ba1d2a+11d63526;
// 89aa4f9 cost-head checked-PASS c5, verdict e0ffb328). [C1] no counts. Clauses: label predicate and
// screens (qa-2736 manifest consumer inventory, checker probe 47/47 + browser 31/31); filter pill
// unchanged on purpose (same inventory); Admin-only reopen with reason, audit row, actual_start kept,
// Ops + Trainer refused (checker probe); Assessment Awaited->Closing without the press when all
// results are entered (disclosed + pinned, K8_M11); cost-head plain head offered + (inactive) on a
// selected retired row (cost-head c5 Mode D 8/8). [C2] boundary words read: 'every candidate's result'
// is the derivation's own condition; 'Operations and Trainer' names only the refused personas measured.
const RELEASE_NOTE_ARCHIVE_314 =
  "-314 changes the batch screens and the Finance screen. A batch in the Closing stage whose "  +
  "assessment has not been signed off, and has not been recorded as held, is now labelled "  +
  "Assessment sign-off pending instead of Result Awaited. That label is shown on the batches list, "  +
  "on the batch page and its plan page, and where the batch is listed on a programme, location or "  +
  "trainer page. The status filter on the batches list still calls the stage Result Awaited. An "  +
  "Admin can move a batch in the Closing stage back to Active from the batch page by giving a "  +
  "reason. The reason is recorded in the batch's activity and the batch keeps its actual start "  +
  "date; Operations and Trainer users are refused. A batch waiting for its assessment can now move "  +
  "to Closing once every candidate's result has been entered, without the Assessment done step. On "  +
  "the Finance screen, the cost head filter offers a cost head that has no subheads, and a retired "  +
  "head or subhead that is already chosen is shown with (inactive) after its name.";

// -314: the -313 note moved here as its own literal string, never an alias (the -310 defect).
// -313. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master a4fe6a8..173bba1, one commit, unit qa-selfreg-fields-drop, checked-PASS cycle 2).
// [C1] no counts - the only digits are the release's own name. Every clause is scoped to what
// qa/verdicts/qa-selfreg-fields-drop.md measured: the drawer after a step toggle (arm 2 + Mode D),
// the no-change Save keeping batch interest and interest lists (arms 3/3b + Mode D "sent {}"), a real
// change still saving (Mode D, mother's name), and no personal fields on the toggle response for a
// user with no candidates.manage key or view-only (arms 4/4b). Scoped to the Enrollment tab because
// that is the only door the verdict drove, although the drawer component is shared.
const RELEASE_NOTE_ARCHIVE_313 =
  "-313 is about editing a student from a batch's Enrollment tab. After one of a student's "  +
  "enrollment steps is ticked there, opening Edit on that student shows the details the student "  +
  "gave when registering, such as father's and mother's name, date of birth, gender, education "  +
  "and email. Before this release it could show only the name and mobile number unless the page "  +
  "was reloaded. Saving that form without changing anything no longer sets the student's batch "  +
  "interest back to Current or empties the programmes and locations the student said they were "  +
  "interested in, and a detail that is changed is still saved. People who do not have edit rights "  +
  "on candidates still do not receive a student's personal details when they tick a step.";

// -313: the -312 note moved here as its own literal string, never an alias (the -310 defect).
// -312. Written against qa/contracts/public-release-note.md over the whole delta production receives
// (origin/master 1237bea..3eed915, eight commits). [C1] no counts - the only digits are the
// release's own name. Five of the eight commits touch test scripts, .gitignore and .env.example
// only; they get one sentence and no claim. The product change is REQ-365f (unit qa-769-767,
// checked-PASS cycle 3): the tile, the Grand Total column and the Excel columns are each measured
// in qa/verdicts/qa-769-767-abhi-tak-approved-nahi.md (D2, D6, D10); the explanation sheet not
// describing the new columns is the same verdict's own reading of the downloaded workbook
// (QA-2733/2734 still Open).
const RELEASE_NOTE_ARCHIVE_312 =
  "-312 is about the Reports screen, where the target for each centre and job role is set "  +
  "against what the client sheet says about it. Alongside the Not approved figure and the "  +
  "Pending figure there is a Not approved yet figure, which is those two added together. It is "  +
  "shown as a tile at the top of the screen, as a column in the Grand Total part of the table, "  +
  "and as columns in the Excel download. Not approved and Pending are still shown as separate "  +
  "figures. Pending is target on rows where the client sheet has not filled in a TC Status, "  +
  "together with any status the report does not recognise. A blank status is not a refusal, so "  +
  "Not approved yet should not be read as a count of refusals, and it is not named Not approved "  +
  "for that reason. The sheet inside the Excel download that explains where "  +
  "the numbers come from does not describe the new columns. This release also changes the "  +
  "automated checks that are run before a release; users will not see those changes.";

// -312: the -311 note moved here as its own literal string, never an alias (the -310 defect).
const RELEASE_NOTE_ARCHIVE_311 =
  "-311 is about a screen declining to state something it has not checked. On the people and "  +
  "roles form, where an administrator chooses what a colleague is allowed to do, a rights list "  +
  "that fails to load is now said on the screen. It used to report that the chosen profile "  +
  "carried nothing at all, which reads as a measurement and was not one. The special rights and "  +
  "removed rights sections used to disappear from the form entirely, which reads as there being "  +
  "nothing to give or to take away. Each of them now says it could not be loaded, and says that "  +
  "rights already held, and rights already taken away, stay as they are: saving the form while "  +
  "that message is showing does not alter them. The list of people who can be named to approve "  +
  "something behaves the same way, where before it said there were no accounts to name when it "  +
  "had not managed to look. "  +
  "The same applies where a cost is waiting on a head that does not exist yet: if the list of "  +
  "heads an approver could file it under fails to load, the screen says so, instead of leaving "  +
  "the approver with creating the head as proposed and no way to tell why. "  +
  "None of this changes what anyone is allowed to do, or what any figure says.";

// The -310 archive holds its TEXT DIRECTLY. My first version of this bump wrote
// `const RELEASE_NOTE_ARCHIVE_310 = RELEASE_NOTE_310_TEXT;` — an alias — and the release gate in
// check-user-copy.mjs caught it: "the -310 archive note reads only 0 characters, too short to
// check CURRENT against". The gate reads this file as TEXT, so an alias has no string in it to
// measure, and its splice test could not run at all. That is the same shape as QA-2612, where
// three ordinary aliasing forms of this very file defeated the note scanner — found here by a
// guard that was already in place, on the very release whose note is about not stating things
// that have not been checked.
const RELEASE_NOTE_ARCHIVE_310 =
  "-310 gives the person approving a cost a choice about where that cost should be filed. "  +
  "Where a cost is waiting for approval because it names a head that does not exist yet, "  +
  "the approver can file it under a head that already exists, or create the head as "  +
  "proposed. Leaving that choice untouched creates the head as proposed, and where a head "  +
  "was chosen the decision records which one. Whether a cost can reach that state depends "  +
  "on your administrator having switched on approval for new cost heads; with "  +
  "that switch off, an administrator naming a new head creates it as they go and everybody "  +
  "else is asked to pick an existing head instead. "  +
  "On Finance and on Revenue and P&L, a filter list that fails to load is named on the "  +
  "screen, and the lists that did load fill their dropdowns. An empty filter box used to "  +
  "look the same whether the list had been refused or simply had no rows to offer, which "  +
  "is a difference worth being able to see: the first is usually a question about your "  +
  "access, and the second is not. The figures on those screens are drawn separately from "  +
  "these lists, so a failure of this kind leaves the figures as they were.";

const RELEASE_NOTE_ARCHIVE_309 =
  "-309 lets Costs, Finance, and Revenue and P&L each be narrowed to one centre and "  +
  "one batch. Batches are listed by their own code with the centre beside them, and "  +
  "choosing a centre narrows the batch list to that centre's batches, so the two read as "  +
  "one question rather than two. "  +
  "On the Costs screen these are new: the ledger could be sorted by location and by batch "  +
  "but not narrowed to one, and the running total at the top now sums only the entries "  +
  "being shown and says so when a filter is on. On Finance the Batch filter is new; "  +
  "Revenue and P&L already had one and it now respects the centre. "  +
  "The choice is kept in the page address, so a figure sent to a colleague as a link "  +
  "arrives filtered the way you left it, and on Finance the Excel download follows what "  +
  "the screen is showing. "  +
  "One related change, on Finance, on Revenue and P&L, and on a trainer's own page: a "  +
  "job role that an administrator has switched off is no longer offered where a job role "  +
  "is chosen. It was being listed whether it was "  +
  "switched on or not, which is why a retired role could appear beside a live one of the "  +
  "same name and read as a duplicate. A role you have already filtered by stays in the "  +
  "list, marked inactive, so the screen never stops showing what the figures are "  +
  "filtered by. "  +
  "The Finance screen already had a Batch column and a box that searches the table. Those "  +
  "are not the same thing: searching the table matches text in what is drawn on screen, so "  +
  "it cannot separate one batch from another whose code contains it, it does not reach the "  +
  "Excel download, and it is not carried in the link. "  +
  "This release also corrects the note published with the previous one, which said that "  +
  "whether a release note is true is established by people reading it, and that this is "  +
  "how the errors it was correcting had been found. Neither half holds. They were found by "  +
  "automated review agents, not by a person, and not the same way as each other: one came "  +
  "from reading the note, the other from reading the records the note was describing. "  +
  "What is actually the case: what runs automatically before a release goes out checks the "  +
  "note's shape - that it names this release, that it is not a copy of an older one. "  +
  "Whether it is TRUE is established afterwards, by review, sometimes by reading the note "  +
  "and sometimes by going and reading the thing it describes. "  +
  "The rule we started with was to keep figures out of these notes. That was not enough: a "  +
  "sentence can say how many, or say only, or every, or both, without using a single "  +
  "figure, and each one still needs someone to go and look.";

const RELEASE_NOTE_ARCHIVE_308 =
  "-308 changes no software. It corrects the note published with the previous release, "  +
  "and the correction is worth reading because of where the mistakes were. "  +
  "The previous note said that a release note is the only thing here published without "  +
  "signing in. That is not true - some reference data, such as the list of states and "  +
  "districts, is also served without a login. The note is unusual in a narrower way: it is "  +
  "prose written by hand, and it is served exactly as written. What gets checked "  +
  "automatically before a release goes out is its shape - that it names this release, "  +
  "that it is not a copy of an older one. Whether what it says is TRUE is established by "  +
  "people reading it, which is how both of the errors above were found. That is the "  +
  "reason to be careful with it, and the previous note overstated it. "  +
  "The previous note also said that the review of the release before it kept finding "  +
  "figures that were correctly calculated from the wrong set of records. Some were. "  +
  "Others were a different mistake - a sentence that claimed more than had been looked "  +
  "at - and at least one had no calculation behind it at all. Describing them as one kind "  +
  "of error made the account tidier than the truth. "  +
  "Both of those sentences were in the paragraph explaining why these notes no longer "  +
  "carry counts, and both are themselves claims about quantity written without their "  +
  "boundaries checked - which is the thing that paragraph was announcing an end to. "  +
  "Removing the figures from these notes was not enough on its own, because a claim about "  +
  "how many or how much survives having its numerals taken out. What we are keeping is the "  +
  "underlying commitment: a note says what changed and why it matters, and anything that "  +
  "can be counted is left to the records where it can be checked.";

const RELEASE_NOTE_ARCHIVE_307 =
  "-307 fixes a small thing on the cost entry form, and it is worth saying what it was "  +
  "because the shape of it matters more than the size. "  +
  "When you type in the box that narrows the list of cost heads and nothing matches what "  +
  "you typed, the form is supposed to tell you so in words - otherwise a list that has "  +
  "gone quiet looks like the cost heads themselves have disappeared. That sentence was "  +
  "there, and it could not appear whenever a cost head was already selected. The reason is "  +
  "that the form deliberately keeps the selected head visible no matter what you type, "  +
  "because hiding it would leave the screen showing nothing while the form still intended "  +
  "to save that head. So the list was never truly empty, and the sentence was waiting for "  +
  "a condition that could not happen. It was withheld in exactly the situation that looks "  +
  "alarming and offered only when the empty list had already made the point. It now appears "  +
  "whenever your search matched nothing, whether or not a head is selected, and the "  +
  "selected head stays visible as before. Nothing about which cost heads are offered, or "  +
  "which head a save posts, has changed. "  +
  "This note carries no counts, and that is deliberate from this release onward. The "  +
  "previous note went through round after round of review, and each one found a different "  +
  "number that was correctly calculated from the wrong set. None of those numbers changed "  +
  "what a reader would do. A note is the one thing here that is published without anyone having to "  +
  "sign in, so it should say what changed and why it matters, and leave the arithmetic to "  +
  "the records that can be checked.";

const RELEASE_NOTE_ARCHIVE_306 =
  "-306 is a reporting change, a repair to the record of who changed a batch, and two "  +
  "repairs to the machinery that checks this software. "  +
  "FIRST, the part you can see. Finance and Revenue and P&L can now be read one batch at a "  +
  "time: the reports table carries a Batch Code column beside the portal Batch ID, and the "  +
  "P&L screen has a Batch filter next to Centre, Job role and Scheme. The Excel download "  +
  "follows whatever the screen is showing, because it is built from the same filters rather "  +
  "than recomputed. The portal Batch ID column stays exactly where it was and is still the "  +
  "field the scheme portal wants; the difference is that the new column reads the batch's own "  +
  "code - the string a centre says out loud. Batches that have not been given a portal id "  +
  "yet were previously all grouped under a blank, so they could not be told apart. "  +
  "SECOND, a batch's status can no longer change without recording who changed it. That "  +
  "record is now written inside the one function every status change passes through, rather "  +
  "than at each of the places that call it, so a path added later cannot silently skip it. "  +
  "Three ways of changing a batch were skipping it: approving a cancellation, approving a "  +
  "completion, and the Complete action itself, which moves a batch in two steps and was "  +
  "recording neither of them. A change made by an approval now names the approver who "  +
  "made it, rather than reading as though the system did it on its own. "  +
  "THIRD, and this one is about the tests rather than the product: one browser test could "  +
  "fail in a way that stopped the rest of its file from running at all, and it had been doing "  +
  "so. Only sixty-two of that file's one hundred and eighty-one checks were running; the "  +
  "other hundred and nineteen sat behind the failure, for several releases, "  +
  "including the one written to catch a list that announces a count and then shows nothing. "  +
  "That failure is still reported as a failure; what changed is that it no longer takes the "  +
  "other checks with it. The checks for the two screen fixes in -305 are added to that file "  +
  "in this release, which is where they should have been when those fixes shipped."

const RELEASE_NOTE_ARCHIVE_305 =
  "-305 is about correcting a cost after it has been recorded, which the screens did not really "  +
  "allow. Every list of costs - the ledger, the finance register, and a batch's own costs tab - now "  +
  "carries an Edit and a Delete control on the row, for a person who has been granted the right to "  +
  "decide money. Before this, the only way to correct an entry was to know that clicking a row "  +
  "loaded it into the form higher up the page, and on two of those three lists clicking did nothing "  +
  "at all. "  +
  "Removing a cost now asks why, and refuses without an answer. The reason is written into the "  +
  "record before the entry is removed, so the history can say what was taken out and on what "  +
  "grounds rather than only that something was. A cost entry also shows its own history on the "  +
  "screen now: when it was created, every correction since, and who made each one. Those records "  +
  "were always being written; no screen had ever shown them. "  +
  "When a recorded cost is corrected, the people who approve money are told, in the app and by "  +
  "email, subject to the per-account email switch from -304. The message names which fields changed "  +
  "and does not carry the amounts, so a figure does not travel into an inbox; the entry itself is "  +
  "where values are read, behind the usual permission. It tells them a change happened. It does not "  +
  "ask them to approve it again - a correction by an authorised person still takes effect "  +
  "immediately, exactly as before. "  +
  "Two smaller things on the cost form. The box for naming a cost head that is not in the list now "  +
  "appears only when Other is chosen, instead of sitting under every entry, and switching to a "  +
  "different head clears anything typed into it, so a name left behind cannot create a head nobody "  +
  "asked for. And the cost head list can be searched by typing, which matters because that list is "  +
  "meant to grow - naming a new head is a normal part of posting a cost. The description stays "  +
  "required on every entry, unchanged."

const RELEASE_NOTE_ARCHIVE_304 =
  "-304 does three things, and two of them are about not disturbing people. Emails can now be "  +
  "turned off for a single account and on again at any time, so an account being used for "  +
  "testing stops filling a real person's inbox; that account still sees every alert inside the "  +
  "app, because this silences the mailbox and not the person. Turning your own emails off needs "  +
  "no permission at all, the same way changing your own password does not; turning off somebody "  +
  "else's needs a right that an administrator already holds and can grant to any other user or "  +
  "role. Second, a cost recorded against a "  +
  "batch that is already completed or closed is now written straight to the ledger instead of "  +
  "waiting for approval - that money was spent and invoiced before the entry was made, so the "  +
  "approval had nothing left to decide. The entry says on its own record that it skipped the queue "  +
  "and why. A cost on a batch that is still running is unchanged and still needs approval, and "  +
  "only an administrator can record one this way. Third, a correction for anyone registering by "  +
  "email: the limit of five codes an hour was being charged for requests the system had already "  +
  "rejected, so mistyping your address twice left you with three codes instead of five and nothing "  +
  "said so. A rejected request no longer costs a code.";

const RELEASE_NOTE_ARCHIVE_303 =
  "-303 closes one gap in who can see a money figure, and one way a cost could get stuck. "  +
  "The approval alert and the approval email now hide a figure typed into a cost note from a "  +
  "reader who has not been granted finance visibility. The approvals screen and the audit trail "  +
  "already hid it; the alert and the mail were built from a rule that could only hide figures "  +
  "the system itself had recorded, so a number somebody typed into a note travelled past them. "  +
  "The date and the person who asked are unchanged. A number written inside the description "  +
  "itself may be hidden along with the money: the rule takes every figure on an approval, so a "  +
  "room capacity or a count typed into the text is hidden too. That is deliberate - on a record "  +
  "whose subject is money, guessing which figure is the secret is how the last four leaks began. "  +
  "Separately, a cost submitted with a payment method this system does not use is now refused "  +
  "at submission with a plain sentence, instead of being accepted and then waiting for an "  +
  "approval that could not be given: the person who typed the value was told the cost was "  +
  "submitted, and a different person was left with a request they could only reject. "  +
  "This release also repairs the account switch on an invitation link. -302 said that opening "  +
  "a welcome link signs out a different account already open in that browser. The server did "  +
  "send that sign-out, but it sent it in a form a secure browser is required to ignore, so on "  +
  "the live site the old session often survived and the invited person could reach the app "  +
  "inside it without typing a password. The sign-out is now sent in a form the browser accepts. "  +
  "The other two halves of that -302 claim were checked on the live site and were already true: "  +
  "the invitation carries and locks the intended email, and a wrong password is refused.";

const RELEASE_NOTE_ARCHIVE_302 =
  "-302 adds the missing Assessment Awaited stage between delivery and assessment, and separates "  +
  "it from active delivery everywhere the team works. An ended batch can be moved there, gets its "  +
  "own batch tab and Home count, stops appearing in hour-log reminders, keeps its assessment date "  +
  "editable, and moves to Result Awaited only after the assessment is explicitly recorded as held. "  +
  "The batch register and reporting use the same two stage labels. This release also completes the "  +
  "cost workflow requested for centres: authorised operational staff can submit scoped costs while "  +
  "the finance ledger remains restricted; formula-based assessment fees are capped by billable "  +
  "passed candidates; an approver can approve a lower amount with a recorded reason; and payment "  +
  "date, reference and payee reach the outgoing-payment report. The person who raised a request "  +
  "still cannot approve it. Finally, staff invitation buttons now carry and lock the intended email, "  +
  "sign out any different account already open in that browser, and require the invited person's "  +
  "password. This closes the case where opening Karunn's mail while an Admin session was active "  +
  "appeared to sign him in without a password; no password was present in the mail or URL.";
const RELEASE_NOTE_ARCHIVE_301 =
  "-301 makes a rejected cost answerable from the screen where it was submitted. A person who "  +
  "could view the full cost ledger used to lose the My submissions section entirely, so the "  +
  "server could record an approver's reason correctly while the person who needed to correct and "  +
  "resubmit the cost had no screen that showed it. My submissions now appears whenever that person "  +
  "has submitted rows, including for someone who can also see the full ledger, and a rejected row "  +
  "shows the recorded reason. The Admin approval history now shows that same decision note and when "  +
  "the decision was made. Existing permission and money-masking rules still apply; this release "  +
  "changes where an already-recorded decision is visible, not who may decide or view protected "  +
  "amounts.";
const RELEASE_NOTE_ARCHIVE_300 =
  "-300 changes nothing about what this system does. It corrects one sentence -299 published here "  +
  "about its own password-reset feature, and it took three attempts to get that correction right, "  +
  "which is recorded below rather than tidied away. -299 said that asking for a code again does "  +
  "not cancel a code you are already holding. THE RULE IS ABOUT WHETHER THE SYSTEM ACCEPTS YOUR "  +
  "REQUEST, NOT ABOUT WHETHER A MAIL ARRIVES. When it accepts, the code you were holding stops "  +
  "working at that moment. When it refuses - you asked less than a minute ago, or five times for "  +
  "that address in the past hour, or too often from your network - the code you are holding keeps "  +
  "working. In the first two of those the screen tells you so in plain words; in the third it says "  +
  "only that there have been too many attempts, and does not mention your code, which is a rough "  +
  "edge this note is not going to describe as a feature. The distinction between accepting and "  +
  "sending is not academic: an account that can no longer sign in has its old code retired without "  +
  "any new mail being sent, so a rule written around the mail would have been wrong there. Two "  +
  "earlier attempts at this sentence were each wrong in the same way - the first named one of the "  +
  "three refusals and dropped the other two, the second described the mail instead of the "  +
  "decision - and both were caught by the reviewer, not by the author. This is the sixth public "  +
  "note in the last seven to carry a clause that did not survive checking. It is recorded here "  +
  "because this text is the one place in the system where a wrong sentence reaches anyone with no "  +
  "login and nothing downstream re-reads it.";
// QA-2301: this is the text production ACTUALLY SERVED as -299, restored from 5542651.
// A peer commit (ed89b22) corrected the resend clause IN PLACE while RELEASE was still
// -299, and the -300 commit then archived the EDITED text - so this constant claimed -299
// had said something no reader ever received, inside the one file whose job is to say what
// each build published. An archive that improves on history is not an archive.
const RELEASE_NOTE_ARCHIVE_299 =
  "-299 adds two things people asked for and corrects a sentence this endpoint published about "  +
  "-298. FIRST: anyone with an account can now set their own password without anybody sharing "  +
  "one. The login screen carries a link; you give your email address, the system mails you a "  +
  "code, and the code lets you choose a new password. The code is never shown on the screen or "  +
  "returned by the server - it only ever arrives in the mail - and asking again does not cancel a "  +
  "code you are already holding. SECOND: a batch can now be moved to Result Awaited before its "  +
  "results exist. That state means the assessment has been held and the results have not come "  +
  "back yet, and until this build it could not be entered until every candidate already had a "  +
  "final result, which is the opposite requirement and left at least one live batch with nowhere "  +
  "to go. Moving it there is now a deliberate press that records who said the assessment was held "  +
  "and when, on the batch's own activity trail. Nothing about COMPLETING a batch has changed: "  +
  "that still requires every roster member to have a final result. THIRD, and smaller: -298's "  +
  "note said its fault meant the release checks could only be run by working around it by hand. "  +
  "That was true of one local setup order and not of the automated checks, which were never "  +
  "affected; the reviewer disproved it from the build logs. That correction is in this build "  +
  "because -298 shipped before it was written. This release changed 13 source files, and its two "  +
  "features were each verified by an independent reviewer rather than by the author - the "  +
  "password flow over ten review cycles, the batch change over seven.";
const RELEASE_NOTE_ARCHIVE_298 =
  "-298 does not change the system at all. It repairs a fault in the automated test harness "  +
  "that runs before every release, and nothing in it can reach a screen, a number, a permission "  +
  "or a stored record. The check that verifies the database is protected against duplicate "  +
  "records was itself building one of those protections in the wrong shape, which stopped that "  +
  "whole set of tests from running on a fresh database - so for some time the release checks "  +
  "could not be run at all in one of the two ways a developer sets that database up locally. The "  +
  "protection is now built in the shape the "  +
  "system actually declares, and it was verified both that the tests run again and that genuine "  +
  "duplicates are still caught, which was the risk worth checking. Recorded publicly because "  +
  "this build exists and deserves a name of its own rather than being folded silently into "  +
  "somebody else's release. Correcting one sentence of this note as first published: it said the "  +
  "release checks could only be run by working around the fault by hand. That was true of one "  +
  "local setup order and not of the automated checks that run on every change, which were never "  +
  "affected. The claim was disproved from the build logs by the reviewer of this release.";
const RELEASE_NOTE_ARCHIVE_297 =
  "-297 changes nothing about what this system does. It is a checking release, and this note "  +
  "says so plainly rather than dressing it up. Two decisions this system already follows had no "  +
  "automated guard on the surfaces people actually read them from. When a profit-and-loss report "  +
  "is narrowed to a date range, the cost that belongs to no single batch is still shown, "  +
  "labelled as not scoped to those dates, so that nothing quietly falls outside the period being "  +
  "reported. When it is narrowed by batch, job role or scheme instead, that same figure is "  +
  "deliberately NOT shown, because it does not apply, and the reason is given in its place. Both "  +
  "behaviours were already correct, and both were checked only in the data the screen and the "  +
  "spreadsheet are built from - so either surface could have lost the number in some later "  +
  "change with no test noticing. They are now checked on the screen and inside the downloaded "  +
  "workbook as well, and every one of those checks was deliberately broken first, to prove it "  +
  "would catch the loss rather than merely sit beside it. No screen, number, permission or "  +
  "stored record is different in this build.";
const RELEASE_NOTE_ARCHIVE_296 =
  "-296: a correction to what -295 said about itself, and the documents around it. -295 described " +
  "one of its own repairs as protection against an administrator being removed by a single " +
  "ordinary request. That overstated it. The flaw was real - the check counted only accounts " +
  "explicitly marked approved, while the sign-in door admits accounts carrying no such mark, " +
  "including the first administrator a fresh installation creates - but on the build that shipped, " +
  "its effect was the opposite one: the system would have REFUSED a legitimate change and told an " +
  "administrator nobody was left, while somebody was. Both readings are now the same reading, and " +
  "the description above is the one the code actually supports. Nothing about who may be removed " +
  "has changed in this release. Alongside it, the explanation sitting beside that check in the " +
  "source still argued the situation could not arise at all, which had already been disproved, and " +
  "the operator instructions still said the same; both now state what is true, that two " +
  "administrators changing each other at the same moment IS possible and is what the check exists " +
  "to refuse.";
const RELEASE_NOTE_ARCHIVE_295 =
  "-295: a safety repair to who may be removed as an administrator, and a correction to what " +
  "-294 said about it. -294's note claimed the system refuses to remove its own last " +
  "administrator. It did not, in two ways. Two administrators switching each other off at the " +
  "same moment could both be allowed through, leaving nobody able to sign in and no way back in " +
  "from outside; that is now checked again after the change is written, and a change that would " +
  "leave nobody is undone rather than kept. And the check counted only accounts explicitly " +
  "marked approved, while the sign-in door admits accounts that carry no such mark at all - " +
  "including the very first administrator a fresh installation creates - so on a new system the " +
  "one person who could actually sign in was invisible to the check and could be removed by an " +
  "ordinary single request. Both now use the same definition the sign-in door uses. Rejecting an " +
  "administrator's account, which also switches it off, is covered too; it had been left out. " +
  "Separately, the Stop access button in the roles view no longer appears on your own row, where " +
  "it could only ever produce an error.";
const RELEASE_NOTE_ARCHIVE_294 =
  "-294: the money loop closes. A batch that has been certified now carries what it EARNED, not " +
  "only what it cost: the system works out the accrual from the trainees who actually passed and " +
  "the rate their scheme pays, and offers that figure beside the invoice box as a proposal with " +
  "its own arithmetic spelled out. Nothing is written by itself - a person still raises the " +
  "invoice. Against a raised invoice you can now record what was actually received, with a " +
  "reference, and receiving less than was invoiced is allowed and shown as a shortfall rather " +
  "than quietly rounded away, because a part payment or a tax deduction is the exact thing a " +
  "settlement report exists to trace. A new profit-and-loss view puts accrued, invoiced, " +
  "received, cost and margin side by side per batch and rolls them up by centre, job role and " +
  "scheme, and every row says which stage of the chain it has reached. Where a scheme has no " +
  "rate recorded the earning is left blank with the reason named, never printed as zero - a " +
  "missing rate and a rate of nothing are different facts - and margin is withheld entirely " +
  "rather than published on top of an unknown. A cost entry now records what a voucher records: " +
  "who was paid, against which voucher number, by which payment mode, and a description that is " +
  "required rather than optional. Both places a cost can be entered ask for the same things. The " +
  "cost head list is shown grouped as head and sub-head instead of one flat list, and somebody " +
  "who cannot find the right head can name the one they need: the whole entry then waits for an " +
  "approver, who either creates that head or files the cost under an existing one. Nothing " +
  "reaches the ledger in the meantime. Everyone can now change their own password from inside " +
  "the system, proving the current one first, which no role could do before - an administrator " +
  "reset was the only route. Removing administrators is also guarded: the system refuses a change " +
  "that would leave it with no administrator who can sign in, and if two such changes are made at " +
  "the same moment it undoes them rather than letting the last one through - there is no way back " +
  "into the building from outside it.";

const RELEASE_NOTE_ARCHIVE_293 =
  "-293: the finance and reporting work from the 5 September review ships together. Money now " +
  "has its own door - reading the cost ledger, the invoice book or the new Finance screen needs " +
  "a finance right that the Admin role does not carry by default, so the people who can see " +
  "spend are named rather than assumed. Raising a cost and approving it are now separate acts: " +
  "whoever enters an amount can no longer approve it, an approval can be routed to named " +
  "people rather than a whole role, and the record shows which of them decided. Cost heads " +
  "gained a second level - a head, then a sub-head - each able to carry a budget and a " +
  "pre-approved marker. A new Finance screen reports spend by head, centre, job role, month, " +
  "and batch against cost head, with cost per enrolled and per certified trainee, and " +
  "downloads the same figures as a workbook; one calculation feeds the screen and the file, so " +
  "the two cannot disagree. The Reports screen gained training KPIs - how many are trained, how " +
  "many are in training, which batches are about to start and how many students they plan to " +
  "take - alongside what is blocking the rest, grouped as infrastructure, trainer, " +
  "mobilisation and batch management, each with an owner. Every KPI card opens the list its own " +
  "number was counted from. Where a figure cannot be worked out honestly the screen says so " +
  "rather than printing a zero.";
const RELEASE_NOTE_ARCHIVE_292 =
  "-292: the high-level report now reads both ways. A By Location / By Programme toggle lets " +
  "a reader pick one job role and see its target across every centre, the way Karunn sir " +
  "asked - the same figures, transposed, not a second report. The location view is unchanged " +
  "and stays the default.";
const RELEASE_NOTE_ARCHIVE_291 =
  "-291: the government attendance import's collision preview now names the colliding " +
  "candidates with their phones, not just the imported file row's own name. When two " +
  "students share a name (or a portal ID) at a centre, the operator can now call the right " +
  "one to confirm before picking, on the same preview screen - the phone is never used as an " +
  "automatic match, only shown for the human to read.";
const RELEASE_NOTE_ARCHIVE_290 =
  "-290: two independent fixes ship together. First, the batch Enrollment tab gains a 4th " +
  "manual marking step - Enrollment - between e-KYC and Batch Accept, matching the real " +
  "workflow (Registration, then e-KYC, then the candidate enrolling into the batch on the " +
  "govt portal, then Batch Accept once govt/ABPL OTP approval comes through). A candidate's " +
  "enrollment now only reads Completed once all four steps are ticked. Second, the 'days " +
  "left' figure on a batch now genuinely counts down against the batch's real calendar " +
  "window, instead of a portal attendance-day counter that did not track actual dates.";
const RELEASE_NOTE_ARCHIVE_289 =
  "-289: the Candidates screen's checkbox selection now does more than feed Assign to Batch. " +
  "Ticking rows offers Archive Selected too, so clearing out unwanted leads no longer means " +
  "pressing Archive one row at a time - and for the first time, an archived candidate can be " +
  "brought back: a Restore button on their row, or Restore Selected in bulk from the Archived " +
  "tab. Scrolling the table sideways used to lose track of which candidate a row even belonged " +
  "to; the checkbox and Name columns now stay pinned in place while the rest scrolls under " +
  "them. And a checked row now shows it - a light highlight runs across the whole row, frozen " +
  "columns included, instead of only the small counter above the table changing.";
const RELEASE_NOTE_ARCHIVE_288 =
  "-288: archived candidates finally get their own place on the Candidates screen, closing what " +
  "-287 left open. A client who archived someone got no sign the button had done anything - the " +
  "row stayed exactly where it was, in the exact same tab, with the same 'Delete' label the " +
  "button had been quietly lying about since it stopped erasing records. It genuinely was " +
  "archiving; the screen just never said so. Fresh and Enrolled now leave a row the moment it is " +
  "archived, a new Archived tab holds it with the reason that was typed in, and the button reads " +
  "Archive - because that is what it has done for two releases now.";
const RELEASE_NOTE_ARCHIVE_287 =
  "-287: a Delete button that permanently destroyed a candidate record and their uploaded " +
  "documents is now Archive. The client asked for this directly: leads cleared by mistake were " +
  "landing in the same door as junk rows, and once pressed there was no way back - the record, " +
  "its Aadhaar and ID documents, all gone. Delete now archives instead: the person stays in the " +
  "database with a status and a reason, the documents survive with them, and they stop showing " +
  "up in bulk Assign-to-Batch and the government SIDH registration run - which is what the " +
  "client actually needed, an unwanted lead out of the way rather than erased. A candidate " +
  "already on a batch roster could not be removed this way at all, on the standing rule that a " +
  "real person is Dropped from a batch, never deleted outright; that still holds, but archiving " +
  "such a person is now possible with a second confirmation naming the batch history, so a " +
  "lead who turned out to have history is not permanently stuck in the active list. Their " +
  "portal ID, since it belongs to the government SIDH portal rather than to this app, stays " +
  "reserved to them either way - archiving is a status change here, not a release of that " +
  "identity. Nothing in the candidates list yet marks who has been archived, so the next " +
  "release gives them their own place on that screen.";
const RELEASE_NOTE_ARCHIVE_286 =
  "-286 closes a gap the -285 fix opened. Scoping the batch Overview's unmatched-portal-row "  +
  "caveat to a single batch was correct - a government-attendance file uploaded against a whole "  +
  "centre had been putting the same warning on every batch there. But it meant rows from a "  +
  "centre-wide upload that match nobody stopped appearing on any batch's Overview at all, which "  +
  "is the exact complaint that started this: a centre's qualified count reading lower than the "  +
  "government portal's, with nothing on the screen explaining why. The Overview now carries a "  +
  "second line for exactly that case, worded so it is never read as part of the batch's own "  +
  "figure: portal rows filed against the centre, attached to nobody, are named separately and "  +
  "linked to the same place to resolve them.";
const RELEASE_NOTE_ARCHIVE_285 =
  "-285 finishes what -284 started, on the one screen where naming a person decides money. On a "  +
  "batch's Attendance list a student's phone number now always sits under their name, with their "  +
  "portal Candidate ID beside it. Before, the ID replaced the phone the moment a student had one - "  +
  "so the row showed that ID twice and the phone nowhere, and the phone is the only thing that "  +
  "separates two students of the same name. On a live batch with two students both called Anil "  +
  "Kumar, nobody could say which portal ID belonged to which man, and a portal ID is what a "  +
  "certificate is later issued against. The same is now true in the box that asks which candidate "  +
  "an unmatched government-attendance row belongs to: its suggestion names the ID and the phone, "  +
  "not just the name. "  +
  "The batch Overview also stops reporting a qualified count as if it were the whole story. When "  +
  "government attendance rows have been imported for that batch but could not be attached to "  +
  "anyone on its roster, the Overview now says so beside the count and links straight to the "  +
  "import to resolve them - because those students' hours are real and simply have nowhere to "  +
  "land. A centre reported 13 qualified where the government portal showed 16; the arithmetic was "  +
  "never wrong - three rows were unattached, and the only screen saying so was one the centre "  +
  "never opened. That count describes the batch being viewed, and is labelled as such. "  +
  "One more correction on the same screen: the line reporting how many students have portal "  +
  "attendance was counting students who had already left the batch in its total, while the "  +
  "Attendance tab counted only current ones - the same sentence giving two different answers on "  +
  "two tabs. It counts current students in both places now.";
const RELEASE_NOTE_ARCHIVE_284 =
  "-284 is about how this product names a person. Wherever the system showed a name - a refusal "  +
  "when something cannot be saved, a warning when a trainer is double-booked, a list of students "  +
  "still waiting on a result, the trainer column on the planning tracker, the hiring lists on a "  +
  "centre page - it now shows something alongside the name that tells two people of the same "  +
  "name apart. For a student that is their portal Candidate ID when they have one and their "  +
  "phone number otherwise; for a trainer it is the NSDC TR ID first, then the portal ID, then "  +
  "the phone. Two students called the same thing on one roster, or two trainers called the same "  +
  "thing at one centre, can now be told apart on the screen that is asking someone to act. "  +
  "One refusal used to name nobody at all: when an assessment could not be completed because "  +
  "some students had no final result, it said how many were missing but not which, because it "  +
  "read the names from the results that did not exist yet. It reads the roster now. "  +
  "Trainers can also send every enrolled candidate their assessment date by email, with a link "  +
  "to their own attendance and eligibility page; the button refuses until a date is actually "  +
  "saved, and reports back exactly who was sent to and who was not. Nothing else about how "  +
  "batches, candidates or certificates work has changed.";

const RELEASE_NOTE_ARCHIVE_282 =
  "-282 fixes a Delete button on the Batch Enrollment tab that looked like it did nothing. Every "  +
  "candidate reachable from that tab already has a history on this batch, and deleting a candidate "  +
  "with batch history has always been refused, correctly, to protect their attendance and results. "  +
  "But the refusal appeared as a small note at the very top of a long edit panel, while the Delete "  +
  "button sits at the bottom, so pressing it and confirming looked like it did nothing at all. "  +
  "Delete now opens the same drop-from-batch dialog already used on the Candidates tab, asking for "  +
  "the day the student left and a reason, and it actually removes them from the batch once "  +
  "confirmed. The underlying rule is unchanged - a candidate with batch history is still never "  +
  "hard-deleted from this tab, and their attendance and results are kept exactly as before.";

const RELEASE_NOTE_ARCHIVE_281 =
  "-281 closes a way a batch's real history could be stranded when a cancelled batch was brought "  +
  "back. A batch that genuinely ran - it has a real start date and real daily attendance logs - "  +
  "could be restored from Cancelled straight back to Planning or Ready while keeping that real "  +
  "start date, with its status reading as though it had never begun. The next time someone started "  +
  "it, the system either quietly stamped a new start date over the old one or accepted a typed-in "  +
  "one, and either way the daily logs from before that new date became impossible to correct - the "  +
  "product's own rule against attendance rows arriving before a batch's start date, working "  +
  "correctly, now working against a government-facing record that already existed. Restoring a "  +
  "batch that really started is now kept out of Planning and Ready - restoring it to Active, where "  +
  "it genuinely was, still works, and a batch that never actually started restores exactly as "  +
  "before. "  +
  "Alongside it: the rule that a halted centre blocks activity is read in eight places across this "  +
  "product, and only two of them had an automated check standing behind them - the other six could "  +
  "have silently stopped enforcing that rule with nothing to say so. All eight now have one. "  +
  "Nothing on any screen looks different; no centre on production is currently halted, so this is "  +
  "a safeguard for a state nobody is in right now, not a fix to one anybody is in.";

const RELEASE_NOTE_ARCHIVE_280 =
  "-280 widens a fallback -278 introduced, closes a permission gap, and corrects two source "  +
  "comments along the way. -278 taught the reports screen and the readiness check to read a "  +
  "centre's own TC Status when a (centre x job role) row has never carried its own - but the "  +
  "readiness check only looked for a genuinely BLANK row status, missing a row that has never had "  +
  "a TC ID recorded at all either. Both a blank status and a missing TC ID now fall back to the "  +
  "centre's own record the same way. "  +
  "Second: creating a room asked less permission than editing one. Revoking the \"locations "  +
  "management\" right correctly blocked editing a room, but the door that CREATES a room never "  +
  "asked for that right at all - a login with the permission switched off could still add rooms, "  +
  "just not touch them afterward. Creating a room now asks for the same right editing one already "  +
  "does. "  +
  "The rest is checking: two source-code comments that cite which line of the codebase a related "  +
  "rule lives at had drifted out of date after the fallback change above shifted the file around "  +
  "them - corrected, for whoever reads that code next. Nothing on any screen looks different from "  +
  "either of these two.";

const RELEASE_NOTE_ARCHIVE_279 =
  "-279 closes a mismatch and a second gap in how a portal Candidate ID is read. The Sync Inbox's "  +
  "own explanation of what pressing Apply-value does had gone stale the moment -278 shipped - it "  +
  "still told a reviewer that clearing a centre's TC Status left the report counting that row as "  +
  "unknown, when -278 made the report fall back to reading the centre's own status instead. The "  +
  "text now says what actually happens. "  +
  "Second: marking results on a batch already refused a portal Candidate ID repeated byte-for-byte "  +
  "across two students, but \"CAN_12345678\", \"can_12345678\" and \"CAN-12345678\" are the same "  +
  "government identity everywhere else this product reads the field - certificates, the health "  +
  "screen, the candidate record itself - and this one door still saw them as three different ids. "  +
  "Two differently-typed spellings of one real portal ID could be saved onto two different "  +
  "students, in one save or across two, and their certificates would then both be refused as "  +
  "ambiguous. Marking results now reads the field the same normalized way every other screen "  +
  "already does, and refuses a spelling that is really someone else's, naming who holds it.";

const RELEASE_NOTE_ARCHIVE_278 =
  "-278 fixes a report figure and a bulk import in the same release. On the reports screen, a "  +
  "(centre x job role) row that has never carried its own TC Status used to count as unknown "  +
  "forever, even when the centre's own record already reads Approved - so the client's sheet "  +
  "approval never reached the number Karunn sir reads. That figure now falls back to the centre's "  +
  "own status when the row has none of its own, the same way a related readiness count on this "  +
  "product already does; the row's own value is still shown beside it, unchanged, so nothing about "  +
  "what the screen displays is hidden. "  +
  "Second: uploading a spreadsheet of candidates has always caught an APAAR ID or a portal "  +
  "Candidate ID repeated within that one file, but a value that already belonged to a DIFFERENT, "  +
  "existing candidate was invisible on the preview and crashed the import partway through - "  +
  "measured, 11 of 20 rows silently lost with no count shown. The preview now names exactly which "  +
  "rows collide with an existing candidate and who already holds the value; confirming the import "  +
  "still creates every row, just without the one field that was never really theirs to claim.";

const RELEASE_NOTE_ARCHIVE_277 =
  "-277 is checking, not building - it closes two gaps in the tool that checks every other "  +
  "release for a leaked internal rule code or a scope filter a sibling key can silently overwrite "  +
  "(scripts/check-user-copy.mjs, internal only, never reaches a user). The scope-collision guard "  +
  "used to compare a spread against a sibling key only on the SAME physical line, so the exact "  +
  "shape a live scope leak once took - the spread on its own line, the colliding key a line below "  +
  "it - was invisible to the guard meant to catch it; and it could only read what a scope filter "  +
  "defines when that filter was written as an object literal, so the 15 of 18 real cases in this "  +
  "codebase that build one by calling a shared helper function were never checked at all. Both are "  +
  "closed: the guard now reads the whole object literal a spread sits in, not one line of it, and "  +
  "resolves the one helper call this codebase actually uses to build a scope filter. A separate, "  +
  "smaller gap in a different guard is closed alongside it - the one that scans for a stray control "  +
  "character in source now covers the full byte range its own header already claimed to. Nothing "  +
  "on any screen looks different, and the live tree these tools check is unaffected either way.";

const RELEASE_NOTE_ARCHIVE_276 =
  "-276 tells an operator, on the government attendance import PREVIEW, which rows a name collides "  +
  "on - not just how many. When a file carries a name that matches more than one student here and "  +
  "no portal Candidate ID breaks the tie, that row has always imported as Ambiguous rather than a "  +
  "guess; the preview said how many such rows there were, but never which ones, so finding them "  +
  "meant opening the row grid afterwards and reading every status one at a time. The preview now "  +
  "names them, the same way it already names a name-matched row or a shifted column - and, unlike "  +
  "those two, this is not a hold: importing an Ambiguous row writes no guess at all, so there is "  +
  "nothing here to consent past, only something to see while the file is still open. It resolves "  +
  "the same way it always has, from that row's own \"why?\" button after import.";

const RELEASE_NOTE_ARCHIVE_275 =
  "-275 closes a gap in how one portal Candidate ID is told apart from another. Every screen that "  +
  "reads this government identity - certificates, attendance matching, the health screen - already "  +
  "treated \"CAN_5302339001\", \"CAN5302339001\" and \"can 5302339001\" as the same person, but "  +
  "saving a candidate only ever checked for an exact, character-for-character repeat. Three "  +
  "different-looking but identical portal IDs could be typed onto three different candidates, and "  +
  "the health screen that is supposed to flag exactly this kept reporting none. Adding or editing a "  +
  "candidate's portal Candidate ID now checks the same way every other screen already reads it, and "  +
  "refuses a second candidate holding what is really the first candidate's own ID, naming who "  +
  "already has it. The health screen's own duplicate list reads the same way now too, so an "  +
  "existing pair like this is found rather than silently missed. This release also adds automated "  +
  "test coverage behind -274's own fix (the two import warnings render correctly and stay caught if "  +
  "a future change removes them) - no visible change on its own.";

const RELEASE_NOTE_ARCHIVE_274 =
  "-274 makes the candidate import screen say two things it already knew but never said. "  +
  "Uploading a spreadsheet has, for a while now, checked whether a mapped column can actually be "  +
  "written and whether a SIDH status cell reads as one of the four values the portal accepts - "  +
  "but a column this import cannot handle, and a status value it does not recognise, were both "  +
  "computed and then dropped silently before reaching the preview screen an operator actually "  +
  "reads. Both now show up there, next to the identical warning this screen already gives for an "  +
  "unrecognised Education value or batch-interest answer, naming the value and the destination "  +
  "so nothing imports quietly wrong.";

const RELEASE_NOTE_ARCHIVE_273 =
  "-273 is checking, not building - it repairs a hole in the tool that checks every other "  +
  "release's own note before it ships (scripts/check-user-copy.mjs, internal only, never reaches "  +
  "a user). That guard's job is to refuse a note that copies an OLDER release's opening instead of "  +
  "moving it to the archive; three earlier attempts at it each closed one hole while leaving an "  +
  "adjacent one open, and the guard could still be defeated by deleting an archived note's own "  +
  "declaration and pasting its text back into the current note. It now reads every note this file "  +
  "has ever published straight from git history - including a note whose wording was corrected "  +
  "after it was archived, which a same-day fix to this same guard initially missed - so a deletion "  +
  "cannot hide what was already said. Nothing on any screen looks different.";

const RELEASE_NOTE_ARCHIVE_272 =
  "-272 changes what the batch Attendance tab's Days Attendance % column divides by. The figure "  +
  "used to divide every student's government-reported days present by this project's own internal "  +
  "programme length, even on a row whose imported portal file states its own \"Total Training Days "  +
  "(QP)\" figure - so a student whose portal file recorded fewer or more working days than the "  +
  "programme's default could show a percentage that does not match what the government portal "  +
  "itself would report for them. The column now prefers that row's own portal figure when the "  +
  "import carried one, and falls back to the programme length only when it did not - the case an "  +
  "earlier fix (QA-1383) already depends on to avoid showing a blank percentage. Nothing changes "  +
  "for a batch whose imports never carry that column.";

const RELEASE_NOTE_ARCHIVE_271 =
  "-271 collects several fixes that landed after -270 shipped, and adds tests behind work that "  +
  "was already running without any. On the Sync inbox, applying a value the sheet holds for a "  +
  "field that lives BOTH on a centre and on each of that centre's job-role rows writes the "  +
  "centre and leaves the rows alone. That is correct, but the screen did not say so, and for TC "  +
  "Status the report the reviewer is watching counts the rows - so the figure did not move and "  +
  "nothing explained why. The row now says what the press will and will not change before it is "  +
  "pressed, and says it only where it is true: fields that have no such figure on the report are "  +
  "no longer told about one. Who may press it, what it writes and the audit trail behind it are "  +
  "unchanged. "  +
  "A government attendance row that is waiting to be matched to a student can now be resolved "  +
  "from the batch screen where it is noticed, instead of dead-ending on the separate government "  +
  "attendance list, and once one row of a pair is resolved the remaining pairing is suggested. "  +
  "An enrollment card no longer loses the student's name after Registration, e-KYC or Batch "  +
  "Accept is toggled. And a student with no portal ID recorded no longer produces a contradiction "  +
  "or a suggestion about somebody else's portal ID. "  +
  "The rest is test coverage for behaviour already live and previously untested: the per-job-role "  +
  "AEBAS credential masking, the AEBAS fields restored in -269, and an eligibility test whose own "  +
  "fixture asked for a date that does not exist (31 February) and so failed only in the last "  +
  "three days of a month.";

const RELEASE_NOTE_ARCHIVE_269 =
  "-269 finishes what -268 announced but did not fully ship: the AEBAS government-portal login "  +
  "columns on Location Master had their sync, their screen, and their masking live, but not the "  +
  "underlying field on the record itself, so a write reached the database and was silently kept "  +
  "off it every time. Nothing about the earlier fixes was wrong; a database change that belonged "  +
  "with them stayed behind, found by checking what actually shipped rather than trusting a local "  +
  "build. It is added directly here, and confirmed to hold this time by writing to it and reading "  +
  "the value back.";

const RELEASE_NOTE_ARCHIVE_268 =
  "-268 closes the same padded-email lockout on the product's own sign-in, not just a Trainer's: "  +
  "a login created by pasting an address with a stray leading or trailing space could never sign "  +
  "back in, because the address was normalised for case on the way in but not for whitespace. The "  +
  "fix lives in the schema itself, so every writer is covered - the doors, imports, and sheet sync "  +
  "alike - rather than only the ones a form happens to remember. "  +
  "The Location Master sheet also gained a second government portal login - AEBAS, for biometric "  +
  "attendance, distinct from the existing TC portal - synced in per the same per-centre/per-job-role "  +
  "shape the TC fields already use, its password masked by default the same way the existing one "  +
  "is, in every place that masking already applies. A gap in that masking, found while building it, "  +
  "is closed in the same release: a password recorded per job-role was slipping past the mask "  +
  "because it checked for the field's bare name and the row-scoped form did not match it exactly.";

const RELEASE_NOTE_ARCHIVE_267 =
  "-267 fixes a Trainer who could sign in but never reach their own documents, because their "  +
  "record's email carried invisible padding - a stray space typed once, stored, and then never "  +
  "matched again. Signing in was checked in isolation and looked fine; the match itself runs "  +
  "inside the database, and the database's own rules for what counts as a matching space are not "  +
  "the same ones a quick check outside it would suggest. New records are stored without the "  +
  "padding now, and a record that already carries it is still found. Nothing on any screen looks "  +
  "different.";

const RELEASE_NOTE_ARCHIVE_266 =
  "-266 is checking, not building - it repairs the tool that checks every other release. This "  +
  "file's own note is scanned by an automated guard before anything ships, to catch a note that "  +
  "accidentally repeats an old release's opening line instead of the current one. That guard had "  +
  "been broken in both directions since before this note was written: it could never actually "  +
  "fail, and separately it falsely flagged perfectly normal writing as if it were the mistake it "  +
  "exists to catch - meaning no release could pass its own check honestly. It now reads what "  +
  "actually gets published rather than guessing from how the text happens to be written, and both "  +
  "failures are closed. Nothing on any screen looks different.";

const RELEASE_NOTE_ARCHIVE_265 =
  "-265 is checking, on the back of -264's Trainer document upload. A screen check now watches "  +
  "the My Documents card actually draw on a Trainer's own Home screen - not just that the upload "  +
  "succeeds behind it - and confirms nobody else's name ever shows there. And a small write that "  +
  "-264 made was tightened: linking a sign-in to its Trainer record now happens as one uninterruptible "  +
  "step, so two sign-ins can never end up racing for the same record. Nothing on any screen looks "  +
  "different.";

const RELEASE_NOTE_ARCHIVE_264 =
  "-264 lets a Trainer file their own experience and qualification certificates - the one RPL "  +
  "document class only an Admin could file before, now filed by the person who holds the papers. "  +
  "A Trainer signing in now sees a My Documents card on their Home screen, with the same upload "  +
  "checklist an Admin already used on their behalf, and a Trainer can only ever see and add to "  +
  "their own record, never anyone else's. A document already marked verified cannot be replaced "  +
  "from here - that stays an Admin action - and nothing else about who can remove a document has "  +
  "changed. Alongside it, a small correction: two different places in the system used to decide "  +
  "separately whether a sign-in's email address matched a Trainer's record on file; a shared email "  +
  "that matched more than one record could link to either at random. Both places now agree, and "  +
  "an address matching more than one record links to neither, rather than guessing.";

const RELEASE_NOTE_ARCHIVE_263 =
  "-263 accepts .heif photographs at the upload door - the same picture format as .heic, which "  +
  "already worked, but under the file extension some phones use instead. A .heif photograph used "  +
  "to be refused outright; it is now accepted, its location recorded exactly like a .heic photo's, "  +
  "and the stored file is shown as a photo everywhere a .heic photo already is, rather than pushed "  +
  "out as an unlabelled download. Nothing is shown on any screen and nothing else about uploading "  +
  "changes - this only widens which of a phone's own photo formats the door accepts.";

const RELEASE_NOTE_ARCHIVE_262 =
  "-262 corrects a mistake -261's own fix made: a photo taken as a phone's \"Motion Photo\" (a "  +
  "still frame with a few seconds of video bundled into the same file, the default on most "  +
  "Android cameras) could have the WRONG location recorded against it - the location the bundled "  +
  "video clip was taken at, not the still photo. -261 taught the reader to look further into a "  +
  "file when a photo's own information held no location, so it could still find a location saved "  +
  "in a different format; but that same search did not stop at the still photo's own boundary, so "  +
  "for a Motion Photo it kept going and picked up the bundled clip's location instead - a wrong "  +
  "answer where the honest one is simply none. It now stops exactly where the still photo ends. "  +
  "Nothing is shown on any screen and nothing is refused at upload, the same as before - this only "  +
  "makes sure a recorded location is the right one.";

const RELEASE_NOTE_ARCHIVE_261 =
  "-261 closes the one gap -260's geo-tag fix left open: a photograph taken on an iPhone was still "  +
  "recording no location at all. -260 read a photo's GPS location before the compression that runs "  +
  "on every upload could strip it, but the reader only understood one photo format, and the format "  +
  "an iPhone saves by default was not it - so every iPhone photograph in the programme, the device "  +
  "most trainers actually carry, kept losing its location exactly as before. The reader now "  +
  "understands that format too, on both the phone side and the server side, using the same single "  +
  "check either way. Nothing is shown on any screen and nothing is refused at upload, the same as "  +
  "before - this only makes sure the record is captured regardless of which phone took the photo.";

const RELEASE_NOTE_ARCHIVE_260 =
  "-260 closes the one door -259 left open, and stops every uploaded photo from losing the "  +
  "location it was taken at. -259 gave each contact row its own counter so retyping a name could "  +
  "no longer silently kill someone else's plan link - but that protection only ran when a contact "  +
  "was added through an edit. Adding one at the moment a centre itself is created skipped it "  +
  "entirely, so a centre built with contacts already on it could still reuse a link address the "  +
  "same way. It now runs at creation too, the same as every other write. "  +
  "Alongside it: every photo the product asks a trainer to upload as proof of on-site work - daily "  +
  "training photos, assessment photos, the assessment group photo, post-certification photos - was "  +
  "having its GPS location silently stripped on the way to storage, by both the phone-side and "  +
  "server-side compression that runs on every upload. Five of the eight document types the client's "  +
  "RPL mandate requires are specified as geo-tagged, and none of them could have been, after the "  +
  "fact. The location is now read off the original photo before either compression step touches it "  +
  "and kept with the stored file. Nothing is shown on any screen and nothing is refused at upload - "  +
  "this only makes sure the record is there if it is ever needed.";

const RELEASE_NOTE_ARCHIVE_259 =
  "-259 closes two ways a plan link could die without anyone being told. A centre's contact list "  +
  "is the part of the recipient list a coordinator can add to freely, and until now a contact row "  +
  "carried no version of its own. Retyping one person's name over another's on that list rebuilt "  +
  "the first person's exact link address, which silently switched off the link already sent to "  +
  "them - they saw a dead page, and nothing anywhere said why. The second way was subtler: "  +
  "removing a contact row and adding one back could reuse the same underlying row identity and "  +
  "reset that counter, producing the same dead link by a different route. Both are closed - each "  +
  "contact row now carries a counter that moves forward and does not go back, so a new person on "  +
  "an old row always gets a new address and the previous recipient's link keeps working. "  +
  "Nothing that worked before stops working, and no link that is live today is switched off by "  +
  "this release.";

const RELEASE_NOTE_ARCHIVE_258 =
  "-258 restores two rights decided on the day of the 2026-08-24 outage but never written into "  +
  "what a fresh install or a matrix reset would carry: a Trainer can mark a candidate Pass/Fail and "  +
  "upload a certificate, and a centre principal can import the government portal's attendance file "  +
  "for their own centre. Both had already been switched on for the live matrix by hand that day; "  +
  "this makes them the default going forward, exactly as decided, instead of a setting only one "  +
  "person remembered to apply. "  +
  "Alongside it: a slot's generation number - the thing that decides whether a saved plan link still "  +
  "points at the person it was sent to - now advances on the schema itself whenever who holds a slot "  +
  "changes, rather than depending on every write path remembering to bump it by hand; two write "  +
  "paths (the Sync Inbox's Apply-value button, and reverting a synced change) had not, so a plan "  +
  "link could keep pointing at whoever used to hold a slot after someone else took it over. A plan "  +
  "link's identity is also now recorded against the centre it was minted for, not re-derived from "  +
  "wherever the batch happens to sit today, so moving a batch between two centres whose principals "  +
  "share a name can no longer cross a link from one person to the other. "  +
  "And: deleting a course now tells an Admin what it actually affects - real batch, candidate and "  +
  "target counts - before the confirmation, instead of a blind \"are you sure\"; the delete itself "  +
  "is unchanged and stays unconditional, exactly as already decided. "  +
  "A student who enrols today, and so belongs on today's roster by the product's own default "  +
  "joining date, could not have that day's attendance recorded at all: the count a daily log is "  +
  "checked against was frozen at the day's start and refused to grow to admit them. That count may "  +
  "now increase to admit a member who has genuinely joined by that day, and is flagged for review if "  +
  "the day's government-facing figure was already on record - it never shrinks, and a flagged day is "  +
  "never silently resubmitted. "  +
  "Saving ANY edit to a candidate who has no APAAR ID or Aadhaar number on file was refused with a "  +
  "confusing \"must be 12 digits\" error, because the edit screen resends every field on every save "  +
  "and an empty one of these two was being read as the four-letter word \"null\" instead of nothing "  +
  "at all. It is read correctly now, and a record with neither on file can be edited again. "  +
  "And: a single failed attempt to reach the database used to be remembered as a permanent failure - "  +
  "every request after one brief database blip kept retrying the SAME failed attempt forever instead "  +
  "of trying again, which looked from outside like the whole system being down long after the "  +
  "database itself had recovered. It now retries properly. "  +
  "The remainder is checking: a wall-check script that scans for internal rule numbers leaking onto "  +
  "a screen was silently corrupting its own reading of one file whenever a MIME-type attribute like "  +
  "accept=\"image/*\" appeared in it, misreading real code below that point as deleted - found and "  +
  "fixed with no product code involved.";

const RELEASE_NOTE_ARCHIVE_257 =
  "-257 exists to correct something -256 got wrong, and to say so plainly. When the Enrollment tab "  +
  "gained its Edit-candidate button, the list of students behind a batch started being sent to the "  +
  "browser in full rather than as the handful of details that list actually shows. Anyone who could "  +
  "open a batch therefore received every student's Aadhaar number, date of birth, parents' names, "  +
  "religion and category - including a trainer who has no permission to edit students at all and is "  +
  "correctly shown no Edit button. Hiding a button does not close a door. From this release the full "  +
  "record is sent only to someone who may actually edit a student; everyone else gets exactly what "  +
  "the roster displays, which is what they got before the button existed. Nothing on any screen "  +
  "looks different, and no student record was changed. "  +
  "Alongside it: passwords held against a synced centre are now masked in the Sync Inbox for every "  +
  "role, revealed one record at a time when someone chooses to. "  +
  "The remainder is checking. A guard meant to notice if a form ever asks for State, District and "  +
  "Sub-district as free text had quietly stopped watching one of the three forms it covers, and now "  +
  "watches all three again. A second guard was found to be unable to fail for five and a half hours "  +
  "of every day, because it worked in a different timezone from the system it was checking; it now "  +
  "uses the same day the rest of the system does.";

const RELEASE_NOTE_ARCHIVE_256 =
  "-256 is a maintenance release: it does not add a screen, it closes three ways the system could "  +
  "tell you something that was not so. A batch that has finished can now be given the government "  +
  "portal's own Batch ID. That identifier is issued by the portal at or after a batch closes, so "  +
  "the one moment it actually arrives was the one moment the system refused to record it - and the "  +
  "batch page had been asking for it on finished batches the whole time, over a form whose save "  +
  "was then turned away. Recording it is limited to an Admin and to that single field; everything "  +
  "else about a finished batch stays frozen exactly as before, and the edit is logged with who "  +
  "made it. On the reports screen, opening one of the three per-batch figures now lists batches "  +
  "and only batches: rows for a centre that has no batch yet carried nothing to identify them and "  +
  "nothing to type an ID into, and the note under the table now says how many were left out "  +
  "rather than dropping them silently. No total changes. "  +
  "Alongside those, an Admin may now delete a course, and force-delete a batch that already "  +
  "carries recorded work, for the case of a batch created by mistake - both were asked for "  +
  "directly and both are limited to an Admin. "  +
  "The rest of this release is checking that does not show on any screen: several of the automated "  +
  "guards meant to catch a mistake before it ships were found to pass when they should have "  +
  "failed, and were repaired and then deliberately broken again to prove they now notice.";

const RELEASE_NOTE_ARCHIVE_255 =
  "-255 closes a gap in how a centre's edit to its own contacts behaves when that edit needs an "  +
  "Admin's approval first. The save was answered with a 202 carrying no saved record, and the "  +
  "screen could not tell that apart from an ordinary success - so it kept showing the change the "  +
  "person had just typed, unsaved, sometimes without the identity a real save would have given a "  +
  "new contact. Anyone reading that screen afterwards, including a plan-share link keyed on that "  +
  "identity, would have been reading something that was never written. It now recognises a parked "  +
  "save for what it is and says so, the same way a sibling save on this same screen already did. "  +
  "-255 also repairs a batch's Attendance tab, where the Days Attendance % column stood empty for "  +
  "a whole batch while attendance was plainly being recorded. The government portal serves its "  +
  "attendance report in two shapes, and in one of them the column stating how many days each "  +
  "student attended was being read into the slot meant for how many training days the programme "  +
  "has - so the figure the percentage needed was never stored at all, and the count that was "  +
  "stored sat in the wrong place, visible as a stray '1' or '2' beside the students' names. Both "  +
  "shapes of that report now read correctly. Attendance already imported under the old reading is "  +
  "not repaired by this: that file needs uploading once more, after which the newest import "  +
  "corrects the batch.";

const RELEASE_NOTE_ARCHIVE_252 =
  "-252 closes one more door on the same shared save path -251 fixed on two doors already. "  +
  "Editing a centre, a trainer or a job role's contract used to hand the person making that "  +
  "one edit the full unmasked record back in the reply to their own save, including a live "  +
  "government portal password, pay figures or contract money that their own read screen would "  +
  "correctly refuse to show them. The screen never displayed it; the response always carried "  +
  "it, silently, in every one of those three save flows. It now runs through the same masking "  +
  "a read already used, so a save answers with what that login is actually allowed to see.";

const RELEASE_NOTE_ARCHIVE_251 =
  "-251 closes a live credential that a signed-in Operations login could reach without asking. "  +
  "The centre list used to hand every government portal password to whoever loaded it, an Admin "  +
  "included, and answered a different question than the one that mattered - who is ALLOWED to see "  +
  "it, not whether it belongs on a screen nobody opened. It no longer does; the password stays "  +
  "hidden behind a dots-and-Show control that only asks for a centre's own record when someone "  +
  "actually presses it. The same password was also riding out through two other doors nobody "  +
  "thought to check - the home page's pending-action list and the follow-ups screen - both open "  +
  "to Operations, both showing only a centre name, both carrying the credential anyway in what "  +
  "the screen never displayed. Both are closed the same way. One related leak on a shared save "  +
  "path stays open and is recorded for its own release.";

const RELEASE_NOTE_ARCHIVE_250 =
  "-250 finishes three things -249 started and closes one gap the client found on a call. The "  +
  "Locations screen learned in -249 to count a trainer through the batch they are running, not "  +
  "only through a nomination typed against their name; the hiring board beside it had not "  +
  "learned the same thing, so the two screens could report different numbers of trainers for "  +
  "the same centre and job role. They read one shared count now, a trainer who is both "  +
  "nominated and on a batch is still counted once, and the people behind the number are named "  +
  "from that same place, so a slot can no longer show a count of one above an empty line. The "  +
  "trainer roster gained the column that was actually being looked for - which centre and job "  +
  "role a trainer is up for, rather than only the town they live in - and a centre can now "  +
  "nominate a trainer from its own screen instead of opening each trainer in turn. "  +
  "Two dates that can only be known after a batch finishes - the day certificates were handed "  +
  "out, and the day the result was uploaded to the government portal - were being refused "  +
  "BECAUSE the batch had finished, and the screen gave no reason at all. Both can be recorded "  +
  "now, while every other closure date stays locked once a batch is signed off, and the screen "  +
  "says which is which. "  +
  "The client sheet and this system can finally be compared. A row whose registration number "  +
  "cell was left blank used to be dropped in silence and the read still reported itself clean; "  +
  "it is now named like every other kind of row that could not be read. And the report states "  +
  "what the client sheet itself adds up to, what this system counts, and where each part of "  +
  "the difference went - including a line for whatever the named reasons do not account for, "  +
  "so it can never claim to have explained more of the gap than it has. "  +
  "Two more, both about a count that had learned to see too much. A centre whose only trainer was "  +
  "assigned to a batch, and never nominated for the job role, had quietly stopped raising its "  +
  "trainer request - and stopped recording any reason for not raising one, so nothing on any "  +
  "screen showed that a decision had been taken. That centre asks for a trainer again, and if it "  +
  "ever declines to, it now says why. And trainers whose batch at a centre has already finished no "  +
  "longer count towards that centre's live trainer numbers; the column reports who is there now, "  +
  "not who has been. "  +
  "Three more from the same call. The government portal's own batch number can now be typed in "  +
  "when the batch is created. The field existed and the screen to edit it existed, but the form "  +
  "that creates a batch never offered it, so the number had to be added afterwards from a "  +
  "different screen - and nothing asked for it until months later, when the batch was closing. "  +
  "If the same portal number is already recorded against another batch, saving still works and "  +
  "the screen names the batch that already has it, rather than refusing: the portal is not ours "  +
  "to argue with, and a refusal would make a real situation unrecordable. "  +
  "On the Locations screen, the total underneath the live trainer column read zero no matter what "  +
  "the column above it said - it was adding up a figure that was never sent to it. It adds up the "  +
  "one on the screen now. And the two nomination columns on that screen carried only the numbers "  +
  "typed into the client's own workbook, with nothing of ours beside them, so a nomination this "  +
  "system had actually sent changed nothing there. Each now shows our own live figure under the "  +
  "sheet's, counted from where each trainer has actually reached - and a trainer who has been put "  +
  "in front of the government body counts as having been, whether they were approved or turned "  +
  "down, which is how the client's own sheet counts it. "  +
  "One more, and it is about a password. A centre signs in to the government portal with a "  +
  "password of its own, and those passwords pass through this system whenever the client's "  +
  "sheet changes one. Anyone who could open the sheet-review queue could read them - and not "  +
  "only in the queue: also in the reply sent back when a change was undone, in the note that "  +
  "undo left behind, in the record of the change itself, and in the summary of what the change "  +
  "would affect, each of which had to be closed separately and one of which was found only "  +
  "after the others were shut. They are shown to an administrator alone now, everywhere they "  +
  "appear, and undoing a password change records that the old one was put back without "  +
  "repeating it. The home page no longer prints a pending password change in the clear either. "  +
  "Passwords written into older records before today are still in those records; this release "  +
  "stops new ones being written and stops the old ones being handed out, which is not the same "  +
  "as removing them, and removing them is a separate job.";

const RELEASE_NOTE_ARCHIVE_248 =
  "-248 is mostly about a secret that was readable from the wrong side, and about one question "  +
  "that three screens answered differently. The portal password a centre signs in with was being "  +
  "written into the audit trail in full. Restricting who can open the sync queue did nothing "  +
  "about that, because the trail is a separate collection that nothing redacts and anything can "  +
  "read - so the masking now sits on the single path every audit write already goes through, "  +
  "rather than on one caller that half of them never used, and a fourth door that could still "  +
  "reach the raw value has the gate the other three already had. Second, \"is there room at this "  +
  "centre for another batch\" now gets the same answer wherever it is asked, and - the half that "  +
  "was actually missing - that answer now reaches the person who asked instead of being worked "  +
  "out and dropped. Third, importing a spreadsheet no longer loses the whole file to a single "  +
  "unreadable cell, and the preview names the cell instead of going quiet. Fourth, the report's "  +
  "Status filter now says what it matches: it matches a centre's whole verdict, so filtering "  +
  "Approved hides a centre reading Mixed together with the approved targets inside it - the tile "  +
  "above the table is the control that opens every approved row, and the column now points at "  +
  "it. And a warning that quoted an internal rule number at the person reading it no longer "  +
  "does.";
const RELEASE_NOTE_ARCHIVE_245 =
  "-245 corrects a number that could be typed as nonsense and kept, and repairs three places "  +
  "where the screen and the server disagreed about who may do what. A government attendance "  +
  "figure entered alongside a present list was checked only for being too large. A negative "  +
  "figure, or one with a decimal point, was accepted and stored, and the day then read back on "  +
  "screen as minus four out of two, at minus two hundred per cent. Entered on its own the same "  +
  "figure had always been "  +
  "refused; both routes now ask the same three questions. On the batches screen, the count of "  +
  // QA-1156: this sentence described BOTH halves of that fix wrongly, and it was the text the
  // public version endpoint actually published for -245. It said "the count of batches shown
  // against a centre" - it was the count of STUDENTS shown against a BATCH (attendance ROWS were
  // being counted as students, so re-importing the same file grew the figure). And it said "a
  // genuine zero was left out of the list entirely rather than shown as zero" - the defect was the
  // opposite shape: a batch that had NEVER had a day logged here was printed as a literal 0 days,
  // indistinguishable from one that genuinely logged zero. Corrected 2026-08-25. The wording is
  // fixed rather than annotated inside the string, because this text is read by people outside the
  // team who cannot be asked to parse a correction notice - the record of the correction belongs
  // here in the source and in the ledger row, which is where it now lives.
  "students shown against a batch grew on every import of the same file, and a batch that had "  +
  "never had a day logged here was shown as zero days, indistinguishable from one that genuinely "  +
  "logged zero; both are fixed, and the counts now say what period they cover. "  +
  "The controls that cancel, close or reopen a batch now ask for "  +
  "exactly the right the server asks for, so none of them is offered to someone it would refuse. "  +
  "Summary cards on the home and sync screens now open the list of records they are counting "  +
  "instead of being unclickable, and mobilisation is reported per day within the same totals it "  +
  "always used. Nothing on this release changes who may see a candidate, a trainer or a batch.";

const RELEASE_NOTE_ARCHIVE_244 =
  "-244 puts back two things a pair of well-meant guards had taken away, both of which stopped "  +
  "ordinary work that had been possible the day before. Adding someone to a batch that has not "  +
  "started yet was refused whenever their joining date was earlier than the date the batch is "  +
  "planned to begin. That refusal was aimed at a mistyped year, but it also blocked the "  +
  "everyday case this product exists for - a course that really ran earlier being typed into "  +
  "the system now, where the roster is genuinely older than the record of it. A joining date "  +
  "before the batch actually began is still refused, because a person cannot be counted "  +
  "present on days the batch did not run; for a batch that has not started, the date is now "  +
  "accepted with a warning that it cannot be changed afterwards. Second, a day's attendance "  +
  "could not be saved at all when more people were marked present than the day's roster had "  +
  "been frozen at. That happens when somebody joins on the day itself, and again when "  +
  "somebody is added to the batch later with an earlier joining date - which is precisely "  +
  "what entering a course that has already run involves. The second case was the worse of "  +
  "the two, because the days it blocked are days the centre already holds on paper. It "  +
  "refused on both the daily log and the marking screen, so there was no way to record the "  +
  "day at all. That refusal is gone. One related repair was kept: a check on the government "  +
  "figure used to be skipped entirely whenever a present list and a government figure were "  +
  "sent together, and it now applies either way.";

const RELEASE_NOTE_ARCHIVE_243 =
  "-243 tightens who may delete a trainer, and shows a candidate's availability on the row "  +
  "itself. Deleting a whole trainer record was open to any centre listed as able to teach them, "  +
  "while deleting a single one of that trainer's documents was already restricted to the centre "  +
  "that nominated or hosts them - the larger act was the less guarded one. Both now follow the "  +
  "same rule, which narrows deletion rather than widening it. Separately, a candidate who told "  +
  "us they want a later batch was only identifiable by opening a filter; that is now shown "  +
  "beside their stage on the row, because where someone has reached and whether they are "  +
  "available are different questions and a list has to answer both.";

const RELEASE_NOTE_ARCHIVE_242 =
  "-242 corrects a sentence this product started saying two releases ago. When government "  +
  "attendance is uploaded against a batch, and the batch has nobody on it, the upload now says "  +
  "that plainly instead of blaming the portal identifiers. That was right, and it was still "  +
  "wrong in one case: a batch whose students have all LEFT was being called empty, while a row "  +
  "for one of those departed students went on matching perfectly well. The upload then told the "  +
  "operator that nothing in the file could match anyone - over a preview in which something "  +
  "just had - and in doing so it hid the note that would have told them what to actually do. "  +
  "A batch someone has left is not a batch with nobody in it, and the two halves of the product "  +
  "that disagreed about that now read the same record. This release also adds the missing test "  +
  "for restoring a cancelled batch to Ready, which is the path an operator actually takes and "  +
  "the one branch of that feature no test had ever run.";

const RELEASE_NOTE_ARCHIVE_241 =
  "-241 closes a way a centre's records could be destroyed by someone who was not allowed to see "  +
  "them. Deleting a candidate or a trainer had never checked which centre the record belonged to. "  +
  "That could not be reached while deletion was reserved to administrators, who are not restricted "  +
  "to a centre at all; opening deletion to centre staff, which this product did two releases ago, "  +
  "made it reachable. A principal who is refused when merely opening another centre's candidate "  +
  "could delete that same record, and it was really gone. Both now refuse first and say only that "  +
  "the record is not theirs - the refusal comes before any message about batch history, because "  +
  "such a message is itself a disclosure about a record the person may not see. Deleting within "  +
  "one's own centre is unchanged. Batch deletion already checked this and was never affected. "  +
  "Also in this build: a release-notes gate that had been rejecting a correctly declared release "  +
  "over a single space in the file it reads, a fixture that tried to enrol a student on a date in "  +
  "the future and swallowed ten refusals while doing it, and a stray line break inside a source "  +
  "file that had reached the repository three times.";

const RELEASE_NOTE_ARCHIVE_240 =
  "-240 gives a cancelled batch a way back, and gives a late joiner the right date. Until now "  +
  "cancelling a batch was final: there was no route out of the cancelled state at all, and the "  +
  "batch screen offered no control even to try, so a batch cancelled by mistake stayed cancelled "  +
  "with its students still on it. An Admin can now restore one - choosing which state it should "  +
  "return to, giving a reason, and the batch history records both the restore and the reason it "  +
  "had been cancelled for in the first place. Restoring is only that: it changes no dates, it "  +
  "cannot be used to start a batch that never ran, and a batch that was completed or settled "  +
  "still cannot be reopened this way. The second half is the joining date. Adding a student to a "  +
  "batch that has already run was never blocked, but nobody was ever asked which day that "  +
  "student joined, so they were recorded as joining on the day someone typed them in - and the "  +
  "attendance the centre already held for the weeks before that could not be entered against "  +
  "them at all. Both screens that add students to a batch now ask for the joining date and "  +
  "offer the day the batch really began. A date in the future, or one before the batch started, "  +
  "is refused with the reason said out loud. This release also names three changes that would "  +
  "otherwise have reached production undescribed. Importing candidates from a batch that has "  +
  "none no longer sends the operator away at the end: it offers to enrol the people just "  +
  "imported onto that same batch. Uploading government attendance for a batch with an empty "  +
  "roster now says so plainly instead of blaming the portal identifiers - fill the roster "  +
  "first; it now says that about the STUDENT rows specifically, because trainer rows are "  +
  "looked up across the whole system and do match on a batch with nobody on it, and the "  +
  "earlier wording claimed nothing at all could match. And a test pin that measured less "  +
  "than its own description claimed has been repaired. "  +
  "Three further changes are named here rather than shipping undescribed. A staff member "  +
  "restricted to certain centres could DELETE a candidate or a trainer belonging to a "  +
  "centre they are not allowed to so much as open - the record really went. Reading it was "  +
  "refused and deleting it was not. That is closed on both, and the refusal now comes "  +
  "before the batch-history message, because telling someone that a person they may not "  +
  "see has batch history is itself telling them something. This was reachable only after "  +
  "delete was opened up to the team, so anyone who has not ticked those permissions was "  +
  "never exposed. Separately, restoring a cancelled batch while also sending a date now "  +
  "answers the date first: both refusals were correct, and which one you were shown "  +
  "depended on the batch, so the same mistake could be explained two different ways on two "  +
  "different days. And the sheet-inbox fault that -239 described - where a centre marked for "  +
  "closing could quietly stop being closed because a later action on the same row overwrote "  +
  "the record of the first - is now closed for the whole class of actions rather than the two "  +
  "that were found, together with the older test that had been passing it.";

const RELEASE_NOTE_ARCHIVE_238 =
  "-238 moves that question out of a block that called it optional. On both public registration "  +
  "pages the choice between the current intake and a later one had been placed inside the section "  +
  "headed \"Government registration details - all optional\", below Salutation. It is not optional: "  +
  "it is the one answer on the page that decides whether the person joins the batch that is "  +
  "starting. It now sits directly beneath the programme, because the programme and this answer "  +
  "together are what somebody is signing up for, and everything under the optional heading is "  +
  "detail that is merely recorded. Nothing else changed - the same field, the same wording, the "  +
  "same reassurance that a person choosing a later batch keeps their registration and will be "  +
  "contacted. This was found by looking at the published page rather than by reading the change "  +
  "that made it, which is why the release that introduced it also described its position "  +
  "incorrectly.";

const RELEASE_NOTE_ARCHIVE_237 =
  "-237 puts a question to the person it was always about. A candidate registering through a "  +
  "public link can now say whether they want the intake that is starting or a later one, on both "  +
  "registration pages. Until now the answer was accepted by the system and never asked for on "  +
  "the screen, so only staff could record it and the candidate whose choice it was could not. "  +
  "Choosing a later batch also says, in as many words, that their details are kept and the "  +
  "centre will contact them - without that sentence the choice reads like cancelling the "  +
  "registration. The question sits above the optional government-ID section, because it decides "  +
  "what happens to the person rather than merely recording something about them. "  +
  "The warning shown when a spreadsheet import carries an unreadable Aadhaar number now says "  +
  "what actually happens: that student reaches the government export with the column empty "  +
  "until someone corrects it. It previously said the number would be carried through as typed, "  +
  "which the same change had already stopped - the code did one thing and the sentence beside "  +
  "it said another. That report is also shown on the import preview now; it was being produced "  +
  "and then dropped before anyone could read it, and a report nobody reads is not a report.";

const RELEASE_NOTE_ARCHIVE_236 =
  "-236 is the build production has actually been running, named. Four changes reached it after "  +
  "the last marker was written and none of them were described from outside, which is the thing "  +
  "this marker exists to prevent. "  +
  "Entering a batch that already ran now behaves the same way on the screen as it does on the "  +
  "server. A batch whose start was recorded after the fact counts its students from the day it "  +
  "really began, so the attendance a centre already holds can be entered against them; a batch "  +
  "that simply started earlier and has been running normally does not, and a student added to "  +
  "one today is counted from today. The confirmation and the note beside each batch now ask the "  +
  "server that question instead of guessing it from a date, so they no longer promise a "  +
  "back-dated enrolment the server would refuse. Both ways a start can be recorded after the "  +
  "fact are covered, including a batch brought to life from imported portal attendance. "  +
  "On the card where a batch is closed, three number boxes that could still be typed into by "  +
  "someone with no right to record results are now closed to them: the certificates-issued "  +
  "count and the two older appeared and passed figures. Six date boxes on the same card were "  +
  "closed earlier; these three were beside them and were missed. "  +
  "The sheet-sync inbox gives every row its own actions and its own explanation of what the row "  +
  "means, instead of one set of controls standing for all of them. "  +
  "And two long-standing defects are closed at their last remaining edge, where a fix had "  +
  "covered the reported case and left an adjacent one open.";
const RELEASE_NOTE_ARCHIVE_231 =
  "-231 records the government APAAR ID for every candidate. It sits beside the portal "  +
  "Candidate ID on the card where a batch is closed, so a centre types both numbers in one "  +
  "place. The new box asks for exactly the same right as the Candidate ID box beside it, so "  +
  "anyone who may record results can fill either one, and anyone who may not sees both boxes "  +
  "greyed out rather than being refused after typing. "  +
  "It is on the candidate form too, it can arrive with a bulk upload, it shows on the batch "  +
  "roster, and a student can be found by it. The number is checked for its twelve digits, and "  +
  "it belongs to one student: giving one person's APAAR ID to a second is refused and names "  +
  "whose it already is. A spreadsheet whose column is wrong is still imported, and every row "  +
  "it could not read is listed before the import runs rather than after. "  +
  "The APAAR ID and the Aadhaar number are both twelve digits and are different numbers, so "  +
  "typing a candidate's own Aadhaar into the APAAR box is refused in those words. Neither "  +
  "number is carried into a developer's local copy of the data. "  +
  "This build also carries -230, which finished the repairs to the marking and certificate "  +
  "screen, made deleting three separate rights instead of one role, began recording the "  +
  "Aadhaar number, and made a batch entered after it ran count its students from the day it "  +
  "really began. -230 was built but never released on its own; the two ship together, and "  +
  "its full note is kept below.";
const RELEASE_NOTE_ARCHIVE_229 =
  "-229 is a day of batch work shipped as one build. Marking candidates pass or fail, and with "  +
  "it certificate upload, works again on a batch whose assessment had already been signed off "  +
  "at batch level - one figure typed in, with no per-candidate result behind it. Every attempt "  +
  "to mark someone individually was refused, and the refusal was right, because a roster would "  +
  "otherwise overwrite figures a person had signed. What was missing was the way out it named: "  +
  "reopening the assessment existed on no screen. There is now a reopen control beside the "  +
  "sign-off, offered only to someone who may record results, which returns the assessment to "  +
  "open and rebuilds the totals from the rows. Refusals in the marking grid are shown where the "  +
  "press happened rather than at the top of a long page, a bulk mark that only partly succeeds "  +
  "no longer reports clean success, and issuing certificates now names every candidate it "  +
  "refused instead of keeping only the last one and closing its own panel. "  +
  "A batch that already ran can now be entered after the fact. Past dates were never the "  +
  "obstacle; the readiness checks were, because a roster can never reach its target on a batch "  +
  "being typed in months later, and the banner named a control that only appeared once the "  +
  "batch was already ready. An administrator may now start such a batch after a confirmation "  +
  "listing every check it does not meet, in the words the checklist itself uses. No reason is "  +
  "demanded - the request was to warn once and not to block. It applies only where the planned "  +
  "start is strictly in the past and is refused on a batch starting today, and a batch that "  +
  "finished in July no longer records today as its end date, which had also made the attendance "  +
  "rules count days that never happened. Every such start is recorded with the checks it "  +
  "passed over. "  +
  "A batch code trailing number is now the count of batches on record for that centre and "  +
  "programme, rather than a separate counter that could drift, and the code is minted only "  +
  "after the batch validates, so a rejected batch no longer consumes a number. "  +
  "The self-registration link now fixes the programme as well as the training centre. Until now "  +
  "a link decided only which centre a candidate joined, and the candidate chose their own job "  +
  "role from every active programme; the field existed on the link and on both public pages, "  +
  "and only the screen that creates the link never sent it. Creating a link now asks for the "  +
  "centre and the programme together and refuses without both, and refuses a retired programme "  +
  "outright. Someone opening the link is shown the programme they are registering for and told "  +
  "the link set it, instead of being given a list. Links shared before this change keep working "  +
  "exactly as they did.";
const RELEASE_NOTE_ARCHIVE_227 =
  "-227 restores marking candidates pass or fail, and with it certificate upload. On a batch "   +
  "whose assessment had already been signed off at batch level - one figure typed in, with no "  +
  "per-candidate result behind it - every attempt to mark an individual candidate was refused. "  +
  "The refusal was right: a roster would otherwise overwrite figures a person had signed. But "   +
  "the remedy it named, reopening the assessment, existed on no screen, and the refusal was "     +
  "drawn at the top of the page, far above the list of candidates the operator had scrolled "     +
  "through. So marking read as dead, and because nothing could reach a pass, certificate "        +
  "upload was dead behind it. Those were one fault, not three. The door now exists, and a "       +
  "refusal is shown where the attempt was made. "                                                 +
  "-226 lets a batch that already began be entered after the fact, and -225 makes a batch code "  +
  "count what is actually on record. Centres could not enter batches that ran months ago. Past "  +
  "dates were never the obstacle: the readiness chain asked for a roster at eighty percent of "  +
  "target, which a batch being typed in long after it ran can never reach, and the banner told "  +
  "the operator to press a control that only appeared once the batch was already Ready, so the "  +
  "instruction named a button that was not there. An administrator may now start such a batch "  +
  "from Planning as well as Ready, after a confirmation that names every check the batch does "  +
  "not meet, in the same words the checklist itself uses. No reason is demanded: the request was "  +
  "to warn once and not to block, and requiring a reason would have been the blocking it ruled "  +
  "out. This is an override and not a general bypass - it applies only where the planned start "  +
  "is strictly in the past, and is refused on a batch starting today. A batch that finished in "  +
  "July no longer records today as its end date, which had also made the attendance rules count "  +
  "days that never happened; the real end date is accepted, and cannot be in the future or "  +
  "before the start. Every such start is recorded with the checks it passed over. -225 corrects "  +
  "the number in a batch code. The codes are per centre and per programme and always were, but "  +
  "the counter issuing them could drift, and the code was minted before the batch was "  +
  "validated; the number is now derived from the batches actually on record.";
const RELEASE_NOTE_ARCHIVE_223 =
  "-223 repairs a fault this project shipped two days ago that took work away from the people who " +
  "do it. Marking candidates pass or fail, and with it certificate upload, became unreachable for " +
  "anyone who did not hold the batch-closure right: the only button that opens the marking grid was " +
  "hidden by the same test that decides whether a batch is finished, so instead of being refused it " +
  "was simply absent, and nothing could be marked, so no candidate ever reached the state where a " +
  "certificate can be attached. Those are one fault, not three. The same test also made four " +
  "sentences claim that a running batch was finished, on a screen whose own heading said it was " +
  "active. Whether a batch is finished and whether a person may change it are now separate " +
  "questions, asked separately: the grid opens for anyone who may see it, read-only where they may " +
  "not record results, the sign-off button is no longer offered to someone the server will refuse, " +
  "and each message states the real reason. The two Save buttons beside it, which record only that " +
  "card's dates, no longer render squashed and now say what they save.";

const RELEASE_NOTE_ARCHIVE_222 =
  "-222 replaces the three free-text State, District and Sub-district boxes on every candidate " +
  "intake form - the internal one and both public ones - with dropdowns that cascade the way the " +
  "government's own portal does: pick a state, see its districts, pick a district, see its " +
  "sub-districts. The list is the Government of India's own Local Government Directory, bundled " +
  "with the app (36 states and union territories, 784 districts, 7,092 sub-districts), so the " +
  "spelling entered here is a spelling the portal will accept. What is already saved on a " +
  "candidate is never rewritten or dropped: a stored value the directory does not carry - a " +
  "renamed district, an old spelling - stays exactly as recorded, shown selected with an amber " +
  "mark saying it is not in the government list.";

const RELEASE_NOTE_ARCHIVE_221 =
  "-221 answers the check on the release before it. The safeguard added last time, which refuses " +
  "a screen whose permission only an administrator could ever reach, recognised only one way of " +
  "writing that fault: the same mistake spelled with different quotes, with an extra comma, or in " +
  "the layout a code formatter itself produces would have passed unnoticed, so running the " +
  "formatter alone would have switched the safeguard off. It now reads the rule rather than its " +
  "spelling, examines every screen in the file rather than one list, and fails outright if it " +
  "cannot account for a rule it has found. Separately, the warning shown before re-opening a " +
  "sheet change no longer searches the change's own note for a phrase - that phrase can be typed " +
  "into the reason box on the very same screen, which would have made the row claim ever after " +
  "that it had been reverted. Whether a change was reverted is now read only as a recorded fact, " +
  "and for changes settled before that fact began to be recorded the warning says plainly that it " +
  "is not known rather than guessing.";

const RELEASE_NOTE_ARCHIVE_220 =
  "-220 repairs the release before it, which fixed two faults by introducing two more. Sync now " +
  "was reporting every healthy source as a failure, in red, because the previous fix compared the " +
  "result against a word this system never produces; it reads the real outcomes now, and a run " +
  "that half-succeeded says so rather than passing as either. The warning before re-opening a sync " +
  "change was telling every change reverted before that release the opposite of the truth, because " +
  "it relied on a marker only newer records carry; it falls back to the record the revert itself " +
  "writes. The permission that guards the workbook-watch screen could never be read, the same " +
  "fault as the one repaired last time and on the line directly above it, and there is now a check " +
  "that refuses this shape for every screen. Dismissing a change, re-opening it and dismissing it " +
  "again no longer loses the note that nobody acted on it, and the Ignore control is no longer " +
  "offered on a change the rules will refuse to close.";

const RELEASE_NOTE_ARCHIVE_219 =
  "-219 corrects three faults in the release before it. The warning shown before re-opening a sync " +
  "change was chosen by searching the change's own note for the word revert - so a change whose " +
  "note happened to mention it was described wrongly, and the important warning, that re-opening " +
  "an already-applied change puts it in line to be written a second time, was replaced by the " +
  "wrong one. Whether a change was reverted is now recorded as a fact and the warning reads that. " +
  "The Sync now button reported a source that had failed as \"0 new changes\" in a green banner, " +
  "because a failed run is returned as an ordinary response with the failure inside it; failures " +
  "are now named and shown as failures. And the sheet-sync screen itself was reachable only by an " +
  "administrator, for whom every permission check passes automatically, so the permission checks " +
  "added to that screen could never actually apply to anyone; the screen is now open to the " +
  "operations role as well, where the granted right decides.";

const RELEASE_NOTE_ARCHIVE_218 =
  "-218 makes the sheet-sync inbox a two-way street. A change that was dismissed could not be " +
  "brought back: the row would not open, it could not be selected, and there was no way at all on " +
  "the server to move it out of that state - so one wrong press of Bulk Ignore was permanent, and " +
  "undoing an applied change dropped it into the same dead end. Any settled change can now be " +
  "re-opened onto the review queue, and any open one closed, with a confirmation that says what " +
  "that particular change will do - a dismissed one simply comes back, but one that was already " +
  "applied warns that re-opening puts it in line to be applied a second time. Every move records " +
  "who made it and why. Changes still holding outstanding follow-up work cannot be closed this way " +
  "either, exactly as before. Settled rows can also now be opened and read, which they could not " +
  "be. And the inbox has its own Sync now button, so the sheet can be pulled immediately instead " +
  "of waiting for the next scheduled run.";

const RELEASE_NOTE_ARCHIVE_217 =
  "-217 finishes two repairs the release before it left half-done. The controls on a batch's " +
  "closure screen are now all disabled for an account that is not allowed to mark results - the " +
  "previous release disabled the ones on each student's card but left the tab's own buttons live, " +
  "so a trainer could press Mark Completed and only then be told they lack the right. The " +
  "certificate upload control had the same problem in reverse and appeared for those accounts more " +
  "often, not less. And saving results now refuses, before writing anything at all, a government " +
  "Candidate ID that has been given to two different students in the same save - previously the " +
  "first was written and the second refused, on a request whose own message said nothing had been " +
  "saved.";

const RELEASE_NOTE_ARCHIVE_216 =
  "-216 fixes three things a review found in the release before it. When the batch screen moves " +
  "government Candidate IDs that were filed in the wrong place, and some of them turn out to have " +
  "been filled in by someone else in the meantime, it now says so - it moved the ones it could and " +
  "reported the rest, where before it moved them silently and the panel simply disappeared. The " +
  "offer to move them is no longer shown to anyone whose account cannot actually carry it out. And " +
  "the list of students offered for a batch is now narrowed on the server rather than in the " +
  "browser, so one centre can never be shown another centre's candidates.";

const RELEASE_NOTE_ARCHIVE_215 =
  "-215 is about students who were never missing anything. On the batch screen, the panel that " +
  "lists everyone holding up certification now checks whether the government Candidate ID is " +
  "already in the system under a different field - it very often is, because an older version of " +
  "the import form offered no correct destination for it and it landed in the ID reference box " +
  "instead. Where that is the case the panel says so, names those students, and offers to move the " +
  "numbers across in one action. Nothing has to be typed, an ID already on record is never " +
  "overwritten, and every move is recorded against the candidate. The tool that does this already " +
  "existed on the candidates screen; what was missing was any sign of it on the screen where the " +
  "problem is actually met.";

const RELEASE_NOTE_ARCHIVE_214 =
  "-214 is four things the centre team asked for on the batch closure screen. The box that asked " +
  "for a roll number is gone - it had never been filled in once - and in its place is the " +
  "government Candidate ID, which is the number that actually matters and which can now be typed " +
  "straight onto a student's card by anyone who marks results. The cards can be filtered and " +
  "searched: by result, by who has no portal ID, by who passed without a certificate, by mock-test " +
  "outcome, and by name, phone or Candidate ID - so a roster of two hundred does not have to be " +
  "scrolled. The request for a Drive evidence folder has been removed from the batch screen " +
  "entirely, because files have not been stored in Drive for some time and nothing in the system " +
  "ever read that link. And the summary at the top of a running batch now also says how many " +
  "students have been marked, how many passed, how many failed and how many certificates are " +
  "issued - separately from the attendance figure above it, because those answer different " +
  "questions.";

const RELEASE_NOTE_ARCHIVE_213 =
  "-213 answers a review of the previous release. Finishing a batch whose students had all been " +
  "removed from the roster could record a sign-off in the administrator's name and then still " +
  "refuse to finish, leaving the batch stuck; and the same batch, finished the ordinary way, moved " +
  "on before refusing, which it had promised not to do. Both are fixed, and the safety check that " +
  "was supposed to catch exactly this could not actually trigger - it now reads both sign-offs " +
  "rather than the one that was already guaranteed. The government Candidate ID a student holds is " +
  "now shown on the two screens it was asked for - the batch's Candidates list and its Attendance " +
  "tab - where before it appeared on neither, and where a student with no ID looked the same as a " +
  "student whose ID cannot be read.";

const RELEASE_NOTE_ARCHIVE_212 =
  "-212 repairs two ways the previous two releases could strand real work. Finishing a batch in " +
  "which nobody passed used to fail at the very last step, but only AFTER it had recorded every " +
  "unmarked student as failed and moved the batch on - leaving it impossible to finish and looking " +
  "as though nothing had happened. It now completes, and the record says the sign-off was a " +
  "person's decision and why. Separately, the new check on the government Candidate ID was being " +
  "applied to every save, not only to a number someone had just typed - so a record that already " +
  "held a bad number could not be edited at all, not the name, the phone, the email or the centre. " +
  "The check now applies only to a number that actually changed, emptying the box really does " +
  "clear it, and the bulk import reports the numbers it cannot read instead of storing them in " +
  "silence. On the batch screen, a student whose stored ID cannot be read now shows that ID and " +
  "says so, rather than appearing to have none at all.";

const RELEASE_NOTE_ARCHIVE_211 =
  "-211 takes three sentences off the batch screen that were not true, and one button away from " +
  "people it could never work for. The button to finish a batch was being offered on batches that " +
  "have not reached the stage where finishing is possible, so for anyone other than an " +
  "administrator every press could only fail. Beside it sat a line saying that finishing over " +
  "unfinished work is an administrator action; it is not, and the operations team could do it. And " +
  "on the certificates panel, a line telling the reader that certain students IDs have to be typed " +
  "in from the government portal had lost the sentence naming which students, so it appeared to be " +
  "about the ones who already have theirs, above an empty list. The screen now says what a press " +
  "will do and lets the rules answer for themselves, rather than describing permissions it does " +
  "not decide.";

const RELEASE_NOTE_ARCHIVE_210 =
  "-210 stops a mistyped government Candidate ID from being accepted in silence. The box that takes " +
  "that number saved whatever was typed into it, and everything that reads the number expects it in " +
  "one shape - the letters CAN followed by the digits. So a number pasted without its prefix, or a " +
  "letter typed where a digit belonged, was stored, recorded in the history as a real change, and " +
  "the student stayed on the list of people still blocking the batch with nothing on screen to " +
  "explain it. Worse, once a value like that was on the record, the automatic matcher could never " +
  "fill it in later, because it only ever fills an empty one. Both doors that take this number by " +
  "hand now refuse what cannot be read, and say what the number should look like and where to copy " +
  "it from.";

const RELEASE_NOTE_ARCHIVE_209 =
  "-209 repairs a button that had stopped working two releases ago and nobody had pressed. The " +
  "certificates screen offers an administrator a way to finish a batch that still has loose ends; " +
  "since the release that made finishing safer, that button only appeared in exactly the situation " +
  "the door behind it had begun refusing, so every press came back with an error and changed " +
  "nothing. It also promised that unmarked students would be recorded absent, which stopped being " +
  "true when they started being recorded as failed. Both corrected. Two other things the screen was " +
  "saying were not true either: it told anyone who was not an administrator that finishing a batch " +
  "is an administrator action, when the ordinary route has always been open to the operations team " +
  "and still is - they get that route back - and one sentence counted two different groups of " +
  "students as though they were one. And the door that finishes a batch now goes through the same " +
  "approval setting as the one it replaced, which it had been skipping. ";

const RELEASE_NOTE_ARCHIVE_208 =
  "-208 puts the list of students missing their government portal ID on the attendance screen too, " +
  "not only on the certificates one. That number is what stops a batch being certified, and until " +
  "now a centre had to know to go looking for it on a tab they may not open for weeks. It is the " +
  "same list in both places - the same names, the same box to type the ID into, and saving one " +
  "updates both - rather than a second copy built to look alike. Where a batch has no missing IDs " +
  "it shows nothing at all. ";

const RELEASE_NOTE_ARCHIVE_207 =
  "-207 leaves one button where there were two, and makes three numbers agree. The batch screen " +
  "offered both \"Mark Completed (Admin)\" and \"Complete Batch\" for the same job, stacked below " +
  "the row of actions rather than in it, and pressing the first opened a panel far down the page " +
  "that read as a different dialog entirely. There is one button now, sitting with Attendance, " +
  "Daily log, Roster and Certificates and looking like them, and it opens the confirmation as a " +
  "proper panel over the screen. That confirmation also stopped contradicting itself: it used to " +
  "announce that every student was marked and every certificate settled on a batch where ten " +
  "students had no government portal ID, two lines under a line correctly saying so. And the two " +
  "places that count those students now count the same people - one screen was counting everyone " +
  "on the roster and the other only the enrolled, so a single question was being answered with " +
  "three different numbers on one page. ";

const RELEASE_NOTE_ARCHIVE_206 =
  "-206 stops a button from half-finishing a batch. When an administrator completed a batch that " +
  "still had students nobody had marked, the system recorded every one of them as failed, signed " +
  "off the assessment, moved the batch a step forward - and only then discovered it could not " +
  "finish, because certification needs every student to carry their government portal ID. It then " +
  "returned an error that mentioned none of what it had just done. The records were permanent and " +
  "the screen still showed the state from before the press. That check now happens before anything " +
  "is written: the batch is refused up front, the refusal says which thing is missing and that " +
  "nothing was changed, and the screen reloads so what is shown is what is stored. Separately, the " +
  "check that protects the status buttons restored last release could itself be switched off by " +
  "one word added to the line deciding who may move a batch; it now watches that line too. ";

const RELEASE_NOTE_ARCHIVE_205 =
  "-205 answers a question the screen was refusing to answer. A batch cannot be certified until " +
  "every enrolled student carries their government portal Candidate ID, and one screen said how " +
  "many were missing without ever saying WHO - it printed a count beside the words \"map by hand " +
  "below\" with nothing below it to map. The list is there now: open it and every student without " +
  "an ID is named, with their phone and their result, and a box beside each name takes the ID " +
  "typed straight from the portal. Saving one recounts the batch immediately, so a centre can work " +
  "down the list and watch the number fall. A second screen was worse than silent: while " +
  "certification was pending it always said the batch was waiting on certificates, even when every " +
  "certificate was already attached and settled - it now names whatever is genuinely outstanding, " +
  "which on the batch that prompted this was the portal IDs and nothing else. That line is also " +
  "read by the operations team and the centres now, not only by an administrator. ";

const RELEASE_NOTE_ARCHIVE_204 =
  "-204 puts the batch status buttons back. Since -112 a batch that had started could not be " +
  "completed, reopened, closed or cancelled from its own screen at all - the buttons were still " +
  "written in the code, but they sat inside the preparation checklist, and that checklist is " +
  "deliberately hidden once a batch is running. The card that replaced it did not carry them " +
  "across. They now sit on the batch itself, so every status has them, and each one still refuses " +
  "what it always refused. Separately, when an administrator completes a batch that still has " +
  "students nobody marked, those students are now recorded as having failed rather than as absent. " +
  "That is a deliberate choice by the person whose records they are: a student with no certificate " +
  "is not certified, and one word is wanted for all of them. Every such row is still written under " +
  "the reason the administrator types and is named individually in the history. ";

const RELEASE_NOTE_ARCHIVE_203 =
  "-203 began as a repair to the checks guarding the planning table and turned up two real faults " +
  "while doing it. The download of that table printed the batch's start and end dates as \"Mon Aug " +
  "17\" - the weekday and the day, with no year - in columns people sort and filter on, while the " +
  "screen showed the same dates correctly. Four existing checks had confirmed that the file's " +
  "column NAMES matched the screen's and not one of them had ever looked at what was underneath " +
  "them. Separately, three places that accept a date now refuse text that merely looks non-empty: " +
  "the single character \"0\" was being read as the first of January 2000, a real date safely in " +
  "the past, and stored as though someone had recorded it. Both faults were found by checks written " +
  "in this release rather than by anyone using the system. The checks themselves were the starting " +
  "point: the table carries a card naming which column of the client's own planning sheet each " +
  "column came from, built by matching two lists against each other, and renaming either side left " +
  "the card empty while every heading was still present in the code - so the checks passed with the " +
  "card showing nothing at all. They now count what the card would actually display, and the " +
  "download is compared value by value against the screen.";

const RELEASE_NOTE_ARCHIVE_202 =
  "-202 gives a trainer's hiring record a way to be corrected. The dates on a trainer's Nomination " +
  "and TOT card - when the nomination went out, when it went to NSDC, when NSDC answered, when the " +
  "eligibility fee was paid, when the TOT was scheduled and when it finished - were written only as " +
  "the trainer moved through the hiring steps, and no screen anywhere could change one afterwards. " +
  "A trainer whose status had been set directly, which is what happens when someone joins us before " +
  "their paperwork catches up, ended with five of those six permanently blank and no way to fill " +
  "them in. The same card now has an Edit mode covering all of them, plus the NSDC TR ID, which the " +
  "page had been telling people to record there while offering nowhere to do it. Corrections are " +
  "open to the same people who move a trainer along - an administrator, the operations team, and " +
  "the centre - and each one is recorded on the trainer's Activity tab with the name of whoever " +
  "made it. A date that records something already done can no longer be set in the future, on this " +
  "screen or on the one that sets a status directly, which until now accepted any date at all. And " +
  "where a correction changes something else - the availability date, a batch's lateness flag, or " +
  "the fee already entered in Costs - the screen says so instead of letting the two quietly differ. ";

const RELEASE_NOTE_ARCHIVE_HEAD =
  "-201 stops the sheet sync dropping rows without telling anyone. The client's team cleared the " +
  "TC Status on five centres that had been Approved, and only one of the five reached the review " +
  "queue. The sync finds a row's centre by its registration number, but it only ever looked at the " +
  "number recorded on the centre itself, and most of the sheet's numbers are recorded on the " +
  "centre's individual job-role rows instead. When it could not find the centre it did not say so " +
  "- it compared the sheet against nothing, and a cleared cell matched that nothing exactly, so " +
  "the row disappeared and the run reported success. Where the cell was not empty the same gap " +
  "filed a change belonging to no centre, which nobody can act on. The sync now finds the centre " +
  "either way, and a row whose number no centre carries is refused out loud and named in the run's " +
  "own result, instead of being counted as agreement. ";

// The archive. Everything this product has shipped, newest first.
const RELEASE_NOTE_ARCHIVE =
  // -247: ARCHIVE_245 was DECLARED by the -246 bump and then never added to this chain, so for one
  // whole release it was a dead constant and -245's note was published nowhere - the exact shape
  // QA-265 records, one release after the comment above was written warning about it. tsc stayed
  // silent because tsconfig.json does not set noUnusedLocals. Both -246 and the orphaned -245 are
  // wired in here; adding a note to this chain is the second half of every bump, not an optional one.
  // -256: ARCHIVE_253 and ARCHIVE_254 were each DECLARED by their own bump and then never added to
  // this chain, so for three releases both were dead constants and neither note was published
  // anywhere - the same shape the comment above records for -245, and the same shape QA-265 records
  // for 329 lines of this file. Wired in here together with -255's, archived by this bump. Adding a
  // note to this chain is the second half of every bump, not an optional one.
  // -258: ARCHIVE_257 wired in here in the SAME bump that declared it, deliberately, per the two
  // warnings above (QA-265, then -256's own repeat of it) - the chain, not the declaration, is what
  // publishes a note.
  // -260: ARCHIVE_259 wired in here in the SAME bump that declared it, same discipline.
  // -261: ARCHIVE_260 wired in here in the SAME bump that declared it, same discipline.
  // -262: ARCHIVE_261 wired in here in the SAME bump that declared it, same discipline.
  // -263: ARCHIVE_262 wired in here in the SAME bump that declared it, same discipline.
  // -264: ARCHIVE_263 wired in here in the SAME bump that declared it, same discipline.
  // -265: ARCHIVE_264 wired in here in the SAME bump that declared it, same discipline.
  // -266: ARCHIVE_265 wired in here in the SAME bump that declared it, same discipline.
  // -267: ARCHIVE_266 wired in here in the SAME bump that declared it, same discipline.
  // -268: ARCHIVE_267 wired in here in the SAME bump that declared it, same discipline.
  // -269: ARCHIVE_268 wired in here in the SAME bump that declared it, same discipline.
  // -270: ARCHIVE_269 wired in here in the SAME bump that declared it, same discipline.
  // -271: ARCHIVE_270 wired in here in the SAME bump that declared it, same discipline.
  // -272: ARCHIVE_271 wired in here in the SAME bump that declared it, same discipline.
  // -273: ARCHIVE_272 wired in here in the SAME bump that declared it, same discipline.
  // -274: ARCHIVE_273 wired in here in the SAME bump that declared it, same discipline.
  // -275: ARCHIVE_274 wired in here in the SAME bump that declared it, same discipline.
  // -276: ARCHIVE_275 wired in here in the SAME bump that declared it, same discipline.
  // -277: ARCHIVE_276 wired in here in the SAME bump that declared it, same discipline.
  // -278: ARCHIVE_277 wired in here in the SAME bump that declared it, same discipline.
  // -279: ARCHIVE_278 wired in here in the SAME bump that declared it, same discipline.
  // -280: ARCHIVE_279 wired in here in the SAME bump that declared it, same discipline.
  // -281: ARCHIVE_280 wired in here in the SAME bump that declared it, same discipline.
  // -282: ARCHIVE_281 wired in here in the SAME bump that declared it, same discipline.
  // -283: ARCHIVE_282 wired in here in the SAME bump that declared it, same discipline.
  // -284: ARCHIVE_283 wired in here in the SAME bump that declared it, same discipline -
  // QA-265/-247/-256 record what happens when a bump declares an archive and forgets this line.
  // -285: ARCHIVE_284 wired in here in the SAME bump that declared it, same discipline.
  // -286: ARCHIVE_285 wired in here in the SAME bump that declared it, same discipline -
  // QA-265/-247/-256 record what happens when a bump declares an archive and forgets this line.
  // -287: ARCHIVE_286 wired in here in the SAME bump that declared it, same discipline.
  // -288: ARCHIVE_287 wired in here in the SAME bump that declared it, same discipline.
  // -289: ARCHIVE_288 wired in here in the SAME bump that declared it, same discipline.
  // -292: ARCHIVE_291 wired in here in the SAME bump that declared it, same discipline -
  // QA-265/-247/-256 record what happens when a bump declares an archive and forgets this line.
  // -293: ARCHIVE_292 wired in here in the SAME bump that declared it, same discipline.
  // -294: ARCHIVE_293 wired in here in the SAME bump that declared it, same discipline.
  // -295: ARCHIVE_294 wired in here in the SAME bump that declared it, same discipline.
  // -296: ARCHIVE_295 wired in here in the SAME bump that declared it, same discipline.
  // -297: ARCHIVE_296 wired in here in the SAME bump that declared it, same discipline.
  // -298: ARCHIVE_297 wired in here in the SAME bump that declared it, same discipline.
  // -299 and -298 were DECLARED and never wired in - the SAME defect this block's own comment
  // warns about at -247, twice more, two releases running. QA-2336, found by the -300 live
  // checker: QA-2301's byte-perfect restoration of the -299 text landed in a constant nothing
  // reads. A comment warning about a defect does not prevent it; only an assertion does, so
  // check-user-copy.mjs now fails when a declared ARCHIVE_NNN is missing from this chain.
  // -310: ARCHIVE_309 wired in here. I declared it and did not wire it, and the wall's own gate
  // caught it - which is the assertion this block's comment says was added precisely because a
  // warning comment had already failed to prevent the same thing twice.
  // -311: ARCHIVE_310 wired in here in the SAME bump that declared it. -310's own wall caught me
  // declaring ARCHIVE_309 and not wiring it, on a line whose comment already warned about exactly
  // that. A comment warning about a defect does not prevent it; only an assertion does.
  // -312: ARCHIVE_311 wired in here in the SAME bump that declared it.
  // -313: ARCHIVE_312 wired in here in the SAME bump that declared it.
  // -314: ARCHIVE_313 wired in here in the SAME bump that declared it.
  // -315: ARCHIVE_314 wired in here in the SAME bump that declared it.
  // -316: ARCHIVE_315 wired in here in the SAME bump that declared it.
  // -317: ARCHIVE_316 wired in here in the SAME bump that declared it.
  // -318: ARCHIVE_317 wired in here in the SAME bump that declared it, same discipline.
  // -319: ARCHIVE_318 wired in here in the SAME bump that declared it, same discipline.
  // -320: ARCHIVE_319 wired in here in the SAME bump that declared it, same discipline.
  // -321: ARCHIVE_320 wired in here in the SAME bump that declared it, same discipline.
  // -349: ARCHIVE_348 wired in here in the SAME bump that declared it, same discipline.
  // -350: ARCHIVE_349 wired in here in the SAME bump that declared it, same discipline.
  // -351: ARCHIVE_350 wired in here in the SAME bump that declared it, same discipline.
  // -352: ARCHIVE_351 wired in here in the SAME bump that declared it, same discipline.
  // -353: ARCHIVE_352 wired in here in the SAME bump that declared it, same discipline.
  // -354: ARCHIVE_353 wired in here in the SAME bump that declared it, same discipline.
  // -355: ARCHIVE_354 wired in here in the SAME bump that declared it, same discipline.
  // -356: ARCHIVE_355 wired in here in the SAME bump that declared it, same discipline.
  // -357: ARCHIVE_356 wired in here in the SAME bump that declared it, same discipline.
  // -358: ARCHIVE_357 wired in here in the SAME bump that declared it, same discipline.
  // -359: ARCHIVE_358 wired in here in the SAME bump that declared it, same discipline.
  // -360: ARCHIVE_359 wired in here in the SAME bump that declared it, same discipline.
  // -361: ARCHIVE_360 wired in here in the SAME bump that declared it, same discipline.
  // -363: ARCHIVE_362 wired in here in the SAME bump that declared it, same discipline.
  // -364: ARCHIVE_363 wired in here in the SAME bump that declared it, same discipline.
  // -365: ARCHIVE_364 wired in here in the SAME bump that declared it, same discipline.
  // -366: ARCHIVE_365 wired in here in the SAME bump that declared it, same discipline.
  // -368: ARCHIVE_367 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_367 + " " +
  // -367: ARCHIVE_366 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_366 + " " +
  RELEASE_NOTE_ARCHIVE_365 + " " +
  RELEASE_NOTE_ARCHIVE_364 + " " +
  RELEASE_NOTE_ARCHIVE_363 + " " +
  RELEASE_NOTE_ARCHIVE_362 + " " +
  RELEASE_NOTE_ARCHIVE_361 + " " +
  RELEASE_NOTE_ARCHIVE_360 + " " +
  RELEASE_NOTE_ARCHIVE_359 + " " +
  RELEASE_NOTE_ARCHIVE_358 + " " +
  RELEASE_NOTE_ARCHIVE_357 + " " +
  RELEASE_NOTE_ARCHIVE_356 + " " +
  RELEASE_NOTE_ARCHIVE_355 + " " +
  RELEASE_NOTE_ARCHIVE_354 + " " +
  RELEASE_NOTE_ARCHIVE_353 + " " +
  RELEASE_NOTE_ARCHIVE_352 + " " +
  RELEASE_NOTE_ARCHIVE_351 + " " +
  RELEASE_NOTE_ARCHIVE_350 + " " +
  RELEASE_NOTE_ARCHIVE_349 + " " +
  RELEASE_NOTE_ARCHIVE_348 + " " +
  // -348: ARCHIVE_347 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_347 + " " +
  // -347: ARCHIVE_346 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_346 + " " +
  // -346: ARCHIVE_345 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_345 + " " +
  // -345: ARCHIVE_344 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_344 + " " +
  // -344: ARCHIVE_343 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_343 + " " +
  // -343: ARCHIVE_342 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_342 + " " +
  // -342: ARCHIVE_341 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_341 + " " +
  // -341: ARCHIVE_340 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_340 + " " +
  // -340: ARCHIVE_339 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_339 + " " +
  // -339: ARCHIVE_338 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_338 + " " +
  // -338: ARCHIVE_337 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_337 + " " +
  // -337: ARCHIVE_336 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_336 + " " +
  // -336: ARCHIVE_335 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_335 + " " +
  // -335: ARCHIVE_334 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_334 + " " +
  // -334: ARCHIVE_333 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_333 + " " +
  // -333: ARCHIVE_332 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_332 + " " +
  // -332: ARCHIVE_331 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_331 + " " +
  // -331: ARCHIVE_330 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_330 + " " +
  // -330: ARCHIVE_329 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_329 + " " +
  // -329: ARCHIVE_328 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_328 + " " +
  // -328: ARCHIVE_327 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_327 + " " +
  // -327: ARCHIVE_325 wired in here in the SAME bump that declared it (-326 had no note of its own).
  RELEASE_NOTE_ARCHIVE_325 + " " +
  RELEASE_NOTE_ARCHIVE_324 + " " +
  RELEASE_NOTE_ARCHIVE_323 + " " +
  // -323: ARCHIVE_322 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_322 + " " +
  // -322: ARCHIVE_321 wired in here in the SAME bump that declared it, same discipline.
  RELEASE_NOTE_ARCHIVE_321 + " " +
  RELEASE_NOTE_ARCHIVE_320 + " " +
  RELEASE_NOTE_ARCHIVE_319 + " " +
  RELEASE_NOTE_ARCHIVE_318 + " " +
  RELEASE_NOTE_ARCHIVE_317 + " " +
  RELEASE_NOTE_ARCHIVE_316 + " " +
  RELEASE_NOTE_ARCHIVE_315 + " " +
  RELEASE_NOTE_ARCHIVE_314 + " " +
  RELEASE_NOTE_ARCHIVE_313 + " " +
  RELEASE_NOTE_ARCHIVE_312 + " " +
  RELEASE_NOTE_ARCHIVE_311 + " " +
  RELEASE_NOTE_ARCHIVE_310 + " " +
  RELEASE_NOTE_ARCHIVE_309 + " " +
  RELEASE_NOTE_ARCHIVE_308 + " " +
  RELEASE_NOTE_ARCHIVE_307 + " " +
  RELEASE_NOTE_ARCHIVE_306 + " " +
  RELEASE_NOTE_ARCHIVE_305 + " " +
  RELEASE_NOTE_ARCHIVE_304 + " " +
  RELEASE_NOTE_ARCHIVE_303 + " " +
  RELEASE_NOTE_ARCHIVE_302 + " " +
  RELEASE_NOTE_ARCHIVE_301 + " " +
  RELEASE_NOTE_ARCHIVE_300 + " " +
  RELEASE_NOTE_ARCHIVE_299 + " " +
  RELEASE_NOTE_ARCHIVE_298 + " " +
  RELEASE_NOTE_ARCHIVE_297 + " " +
  RELEASE_NOTE_ARCHIVE_296 + " " +
  RELEASE_NOTE_ARCHIVE_295 + " " +
  RELEASE_NOTE_ARCHIVE_294 + " " +
  RELEASE_NOTE_ARCHIVE_293 + " " +
  RELEASE_NOTE_ARCHIVE_292 + " " +
  RELEASE_NOTE_ARCHIVE_291 + " " +
  // -291: ARCHIVE_290 wired in here in the SAME bump that declared it, same discipline -
  // QA-265/-247/-256 record what happens when a bump declares an archive and forgets this line.
  RELEASE_NOTE_ARCHIVE_290 + " " +
  // -290: ARCHIVE_289 wired in here in the SAME bump that declared it, same discipline -
  // QA-265/-247/-256 record what happens when a bump declares an archive and forgets this line.
  RELEASE_NOTE_ARCHIVE_289 + " " +
  RELEASE_NOTE_ARCHIVE_288 + " " +
  RELEASE_NOTE_ARCHIVE_287 + " " +
  RELEASE_NOTE_ARCHIVE_286 + " " +
  RELEASE_NOTE_ARCHIVE_285 + " " +
  RELEASE_NOTE_ARCHIVE_284 + " " +
  RELEASE_NOTE_ARCHIVE_283 + " " +
  RELEASE_NOTE_ARCHIVE_282 + " " +
  RELEASE_NOTE_ARCHIVE_281 + " " +
  RELEASE_NOTE_ARCHIVE_280 + " " +
  RELEASE_NOTE_ARCHIVE_279 + " " +
  RELEASE_NOTE_ARCHIVE_278 + " " +
  RELEASE_NOTE_ARCHIVE_277 + " " +
  RELEASE_NOTE_ARCHIVE_276 + " " +
  RELEASE_NOTE_ARCHIVE_275 + " " +
  RELEASE_NOTE_ARCHIVE_274 + " " +
  RELEASE_NOTE_ARCHIVE_273 + " " +
  RELEASE_NOTE_ARCHIVE_272 + " " +
  RELEASE_NOTE_ARCHIVE_271 + " " +
  RELEASE_NOTE_ARCHIVE_270 + " " +
  RELEASE_NOTE_ARCHIVE_269 + " " +
  RELEASE_NOTE_ARCHIVE_268 + " " +
  RELEASE_NOTE_ARCHIVE_267 + " " +
  RELEASE_NOTE_ARCHIVE_266 + " " +
  RELEASE_NOTE_ARCHIVE_265 + " " +
  RELEASE_NOTE_ARCHIVE_264 + " " +
  RELEASE_NOTE_ARCHIVE_263 + " " +
  RELEASE_NOTE_ARCHIVE_262 + " " +
  RELEASE_NOTE_ARCHIVE_261 + " " +
  RELEASE_NOTE_ARCHIVE_260 + " " +
  RELEASE_NOTE_ARCHIVE_259 + " " +
  RELEASE_NOTE_ARCHIVE_258 + " " +
  RELEASE_NOTE_ARCHIVE_257 + " " +
  RELEASE_NOTE_ARCHIVE_256 + " " +
  RELEASE_NOTE_ARCHIVE_255 + " " + RELEASE_NOTE_ARCHIVE_254 + " " + RELEASE_NOTE_ARCHIVE_253 + " " +
  RELEASE_NOTE_ARCHIVE_252 + " " + RELEASE_NOTE_ARCHIVE_251 + " " + RELEASE_NOTE_ARCHIVE_250 + " " + RELEASE_NOTE_ARCHIVE_249 + " " + RELEASE_NOTE_ARCHIVE_248 + " " + RELEASE_NOTE_ARCHIVE_247 + " " + RELEASE_NOTE_ARCHIVE_246 + " " + RELEASE_NOTE_ARCHIVE_245 + " " +
  RELEASE_NOTE_ARCHIVE_244 + " " + RELEASE_NOTE_ARCHIVE_243 + " " + RELEASE_NOTE_ARCHIVE_242 + " " + RELEASE_NOTE_ARCHIVE_241 + " " + RELEASE_NOTE_ARCHIVE_240 + " " + RELEASE_NOTE_ARCHIVE_239 + " " + RELEASE_NOTE_ARCHIVE_238 + " " +
  RELEASE_NOTE_ARCHIVE_237 + " " + RELEASE_NOTE_ARCHIVE_236 + " " +
  RELEASE_NOTE_ARCHIVE_231 + " " +
  // -230 was built and never released on its own - -231 carries it. Its note is archived rather
  // than dropped: a note declared and left out of this chain is a dead constant, which is exactly
  // the shape QA-265 records (329 lines of this file were no-op expression statements for an
  // unknown number of releases, and production published 97 characters).
  RELEASE_NOTE_ARCHIVE_230 + " " +
  RELEASE_NOTE_ARCHIVE_229 + " " +
  RELEASE_NOTE_ARCHIVE_227 + " " +
  RELEASE_NOTE_ARCHIVE_223 + " " +
  RELEASE_NOTE_ARCHIVE_222 + " " +
  RELEASE_NOTE_ARCHIVE_221 + " " +
  RELEASE_NOTE_ARCHIVE_220 + " " +
  RELEASE_NOTE_ARCHIVE_219 + " " +
  RELEASE_NOTE_ARCHIVE_218 + " " +
  RELEASE_NOTE_ARCHIVE_217 + " " +
  RELEASE_NOTE_ARCHIVE_216 + " " +
  RELEASE_NOTE_ARCHIVE_215 + " " +
  RELEASE_NOTE_ARCHIVE_214 + " " +
  RELEASE_NOTE_ARCHIVE_213 + " " +
  RELEASE_NOTE_ARCHIVE_212 + " " +
  RELEASE_NOTE_ARCHIVE_211 + " " +
  RELEASE_NOTE_ARCHIVE_210 +
  RELEASE_NOTE_ARCHIVE_209 +
  RELEASE_NOTE_ARCHIVE_208 +
  RELEASE_NOTE_ARCHIVE_207 +
  RELEASE_NOTE_ARCHIVE_206 +
  RELEASE_NOTE_ARCHIVE_205 +
  RELEASE_NOTE_ARCHIVE_204 +
  RELEASE_NOTE_ARCHIVE_203 +
  RELEASE_NOTE_ARCHIVE_202 +
  RELEASE_NOTE_ARCHIVE_HEAD +
  "-200 makes the previous release's headline fix actually work. -198 said it had stopped the " +
  "planning form saving a different checklist from the one it had just shown you, when a centre " +
  "already has a certified trainer and the training steps are correctly left out. It had not: the " +
  "form asked the server for that trainer's record, the server never included the trainer's " +
  "identifier in its answer, so the form had nothing to send and the batch was still created " +
  "without a trainer - and the plan attached to it came back with the training steps in it. Five " +
  "steps on screen, eight on the batch. The server now returns the identifier, and the check that " +
  "guards this no longer looks at whether the code was written a certain way; it plans a batch the " +
  "way the screen does and compares the two lists. Also: a completion date sent as empty, zero or " +
  "null was still being read as today for two of those three; all of them are refused now. " +
  "-199 leaves one button where there were two. Planning a batch was offered twice on the same " +
  "screen - once in the page header and once again in a panel a few rows below it, both reading " +
  "Plan a batch. The one in the header is the one that stays: it opens the planning view and the " +
  "form together, in a single click, from the same place as New Batch. The panel below no longer " +
  "appears at all until that button is pressed, so the planning view is the table and nothing " +
  "else until you ask to plan something." +
  "-198 comes from actually using the new planning screen on the live site rather than reading it. " +
  "Planning a batch showed a plan with the trainer-training steps correctly left out, because the " +
  "centre already has a certified trainer - and then saved a batch with those steps back in, " +
  "because the plan was worked out for that trainer and the batch was created without one. The " +
  "checklist you approve is now the checklist that gets stored, and the screen says which trainer " +
  "it is about to put on the batch. Two buttons reading Plan a batch were stacked on the same " +
  "screen; the one in the page header now appears only where it is a way in, and it opens the form " +
  "instead of leaving you at a prompt asking for the same words again. A date recorded as already " +
  "done was refused a year out but accepted for tomorrow, and an empty one quietly became today - " +
  "both are refused now, on the same calendar-day footing the rest of the system uses. And the " +
  "planning-column work has carried a wrong internal reference since it shipped, in twelve places " +
  "including two test names, so every test run printed the wrong one; it now carries its own." +
  "-197 repairs three things -196 broke or left behind, all found by review rather than by use. The " +
  "planning screen lost its Preparation tab last release, and five links on the home page still " +
  "pointed at it - including a button reading Preparation board - so asking for the centre and " +
  "job-role readiness list handed you a table of batches instead. That list now lives on the home " +
  "page itself, complete rather than the first eight rows, and the links say what they open. The " +
  "bigger one: every save on the new planning screen left the table stuck on Loading, because the " +
  "screen asked for fresh rows by emptying the ones it had, which is not something it was watching " +
  "for. Editing a date, deleting a batch or creating one now shows the result immediately. The " +
  "Excel download sitting above that table still carries every live batch, including the started " +
  "ones the table no longer lists, and it now says so on the button instead of quietly disagreeing " +
  "with the screen. A date recorded as already done can no longer be set in the future, which the " +
  "rest of the system has always refused. And the readiness line inside the planning form used to " +
  "go silent whenever the page filter named a different centre from the one being planned - it " +
  "asks about its own centre now, and says so when there is nothing recorded." +
  "-196 makes batch planning one screen instead of three. Planning a batch used to open a panel " +
  "that could work out the dates and could not create the batch, so the plan was worked out once " +
  "and then typed in again somewhere else; a separate Preparation tab listed what was blocking " +
  "each centre, away from the moment anyone could act on it. There is now a single Planning tab: " +
  "pick the centre, the job role, the start date and how many candidates the batch is for, and " +
  "saving creates the batch AND keeps the backward plan on it as a tick-off checklist. What is " +
  "still blocking that centre is shown right there while the date is being chosen. The table below " +
  "is the planning sheet, one row per batch, and it now holds only the batches that have not " +
  "started - once a batch starts, its row moves to the Batches tab by itself. An Edit switch turns " +
  "the table from a report into a form: dates were already changeable on three columns and nothing " +
  "said so, so nobody found them. With it on, every date this screen owns is outlined and " +
  "editable, an Admin can delete a batch from its row, and the dates this screen does not own are " +
  "greyed with a link to where they are recorded. A date typed for a step that is already done is " +
  "now stored as typed - it used to be silently replaced with today, so a sheet copied in a week " +
  "late recorded the wrong week." +
  "-195 stops the product guessing who a shared plan link belongs to. Four earlier attempts worked " +
  "it out from something about the person - the batch, then the phone number, then their position " +
  "in the centre list, then their name and role - and each one either merged two people or split " +
  "one. The last was the clearest: two different people who happen to share a name and a role were " +
  "treated as one, so sending to either cancelled the other link. There is no detail about a person " +
  "that is safe to use as their identity. So a plan is now sent by choosing one of the centre " +
  "recorded people, the choice travels with the link, and a link that does not say which person it " +
  "is for is refused rather than guessed at. Editing the centre contact list also used to renumber " +
  "everybody, which quietly detached links from the people they were sent to; it no longer does." +
  "-194 fixes, for the third time, who a shared plan link belongs to - and this time the answer is " +
  "the person rather than something about them that the product lets change. A contact was " +
  "identified by its POSITION in the centre list, so removing one contact moved everybody below it " +
  "up a place, and sending the plan to whoever had moved into a freed place cancelled the previous " +
  "occupant link. A contact is now identified by its own record, which does not move when the list " +
  "is edited. The phone number has been dropped from that identity entirely: keeping it as a " +
  "fallback meant somebody shared with once without a number and once with one counted as two " +
  "people. A link created before this identity existed can now be replaced properly instead of " +
  "living on beside its replacement. And the rule deciding who may see the centre staff list is now " +
  "the same rule that decides who may send - it disagreed in both directions, showing the list with " +
  "phone numbers to somebody who could not send, and hiding it from somebody who could." +
  "-193 carries two things. The planning table now uses the same column names as the planning " +
  "sheet: every one of the sheet columns was already there, but the screen had shortened them, and " +
  "two read the same - Starts and Ends each appeared twice, once for the trainer training and once " +
  "for the batch - so two different dates answered to one word. The names are written out now, no " +
  "two alike, and a card under the table quotes the sheet own heading for each column. The second " +
  "is more serious and it was found by an independent check on the last release: a shared plan link " +
  "was tied to a phone number rather than to a person, so a centre that records one landline for " +
  "two of its people had them cancelling each other links - the very thing the last release set out " +
  "to stop. A link now belongs to the person it was sent to. The same page also stopped handing " +
  "centre staff names and phone numbers to anyone who could merely view the batch." +
  "-192 gives the planning table the same column names the planning sheet uses. Every one of the " +
  "sheet column was already there, but the screen had shortened the names to a word or two, and " +
  "two of them read the same - Starts and Ends each appeared twice, once for the trainer training " +
  "and once for the batch - so somebody holding the sheet could not find their own columns and two " +
  "different dates answered to one word. The names are now written out, no two are alike, and a " +
  "card under the table quotes the sheet own heading for every column so the two can be matched " +
  "without guessing. The download already used the longer names and the screen did not, which " +
  "meant one column had two names depending on where you looked; both now say the same thing." +
  "-191 makes a shared plan belong to a PERSON. The batch plan screen now shows who already has " +
  "the plan - their name, their role at the centre, their number and their own link - and, beside " +
  "it, the people that centre records, so a plan is sent by picking a person rather than by typing " +
  "one. That answers the question the product could not answer before: who is this going to, seen " +
  "before it goes. It also closes something that would have gone wrong quietly the day plans were " +
  "sent to more than one person: a link was cancelled for the whole batch, so sending the plan to " +
  "the Principal would have killed the SPOC working link and told neither of them - the first sign " +
  "would have been someone reporting a dead link days later. Re-sending now replaces only that " +
  "person link and leaves everyone else untouched." +
  "-190 makes two more refusals leave a mark, and puts a guard on a word. If a sheet source was " +
  "set up with no column mapping at all, or with none of its columns marked as the identifier, the " +
  "run was correctly refused but nothing was written down - so the source went on displaying the " +
  "result of its last good run while it had in fact stopped working. Both now record the refusal, " +
  "the same way every other refusal here does. The word is in the message about incomplete runs: a " +
  "line whose registration number is claimed by two centres is skipped ENTIRELY, while a line whose " +
  "job role cannot be placed keeps its centre details and loses only its job-role figures. That " +
  "distinction was written last release and nothing was checking it, so it could have been reworded " +
  "away without anything failing." +
  "-189 fixes three edges of the last two releases, all found by an independent check. If a sheet " +
  "had TWO columns with the same heading and that heading was in use, the sync quietly read the " +
  "second one and reported success - so a government approval could land against the wrong job " +
  "role with nothing said. There is no way to tell which of two identically named columns was " +
  "meant, so the run is now refused and names the column. Second, a refused run left no mark: the " +
  "source kept showing the result of its last good run, and on the daily schedule that meant the " +
  "screen said all was well while nothing had run for days. A refusal is now recorded before it is " +
  "raised. Third, a run can be incomplete for three different reasons and only one was ever " +
  "reported; the last release merged two of the three, which left the same problem for every pair " +
  "involving the third. All three are reported together now." +
  "-188 closes three gaps in the change the last release made, all of them found by reading it " +
  "rather than by anything going wrong. A sheet line that left the job role EMPTY was quietly " +
  "passed over while the run still reported success - which is the very thing the last release set " +
  "out to stop, so an empty job role is now reported as loudly as a wrong one. The message about " +
  "skipped lines said the whole line was skipped when only its job-role figures were; the centre " +
  "details on that line are still read, and the message now says so. And a sheet that both names " +
  "its job-role column and pins a job role on a figure column is refused outright instead of being " +
  "warned about in help text - that combination would write one job role for every line of a " +
  "centre. Two reasons for an incomplete run are also reported together now rather than only the " +
  "first one." +
  "-187 lets the centre sheet say something about one job role at a time. The client master lists " +
  "one line per centre and job role with a single status column, but a sheet could only ever be " +
  "connected the other way round - one column per job role - so that master could not be connected " +
  "at all. Connecting it anyway would have been worse than leaving it: every line for a centre " +
  "would have written the same job role, the last one silently winning. A sheet can now name its " +
  "job-role column, and each line is matched to that centre registration number own row for that " +
  "job role, so the scheme is settled by the number rather than guessed from a name - two job roles " +
  "here share a name and differ only by scheme. A line naming a job role the centre has no target " +
  "for is left alone and reported, instead of being written somewhere plausible." +
  "-186 changes nothing you can see. It is the third attempt at one check - the one that keeps the " +
  "report headings on a single line - and this time the check finds the heading by the only fact " +
  "that actually matters: the heading sits inside that box, so that box is where it could wrap. " +
  "The two previous attempts each identified the heading by something incidental - first by how its " +
  "styling was spelled, then by which handler it happened to call - and each time the check could " +
  "be satisfied by a decoy while the real heading was left unprotected, or could report a fault on " +
  "a heading that was perfectly fine. Every check written here was also run against the three " +
  "earlier versions of itself, so each one is shown catching something those versions let past." +
  "-185 changes nothing you can see. The check added two releases ago to stop the report headings " +
  "breaking onto two lines was itself wrong in both directions, and this repairs both. It read only " +
  "the first button it found in the file, so another button written earlier could stand in for the " +
  "heading and the check would pass while the heading was unprotected. It also insisted the " +
  "headings style be written in one particular order, so simply rearranging it, without changing " +
  "anything a reader would see, made the check report a fault that did not exist. It now finds the " +
  "heading by what it does rather than by where it sits or how it is spelled, and every such " +
  "heading has to pass rather than the first one found." +
  "-184 changes nothing you can see. It repairs two of the automated checks that are supposed to " +
  "stop earlier problems coming back, both of which could be satisfied without the thing they " +
  "check being true. One guarded the report heading against breaking onto two lines and could be " +
  "contented by the words appearing anywhere nearby rather than on the heading itself. The other " +
  "guarded the warning line above the report, which must stay visible rather than folding away " +
  "behind a click, and it was reading the position of the test that decides whether to draw the " +
  "warning instead of the position of the warning. Each repair was demonstrated by first breaking " +
  "the screen in the exact way the old check allowed and confirming the new one refuses it." +
  "-183 stops the report headings breaking onto two lines, which is where this started. The " +
  "last two attempts widened the columns, and the widths were measured against a heading with " +
  "no filter control on it - the control takes sixteen pixels, so the longer names still wrapped. " +
  "Adding a few more pixels would have worked until the data grew, because that control only " +
  "appears once a column has more than one value in it. Headings simply refuse to wrap now, " +
  "whatever width they are given, and a column can still be dragged narrower if you want it that " +
  "way." +
  "-182 finishes two things the last release only appeared to do. The wider column names were " +
  "set but never reached the screen - the table was sharing its space equally between columns " +
  "and ignoring them - so headings like In training and Not approved still broke onto two " +
  "lines, which was the original complaint. They fit on one line now. And the tidier list of " +
  "columns, which was asked for on the report and only there, had been applied to every table " +
  "of its kind; on the batch planning table it merged two different dates that happen to share " +
  "a name, so hiding one hid both. That list is now the report's alone and every other table " +
  "behaves exactly as it did before." +
  "-181 is a test fix, not a product change: nothing on any screen moves. The check that " +
  "guards the report's always-visible caution had a hole in it - it confirmed the caution sat " +
  "after the explanations card, which is not the same as confirming it sits outside every such " +
  "card. Wrapping it in a second one would have passed while the rule was broken. The check now " +
  "requires every card opened before that line to have closed, and the exact case it used to " +
  "miss is proved failing." +
  "-180 puts back something the last release quietly removed. Every figure on the report is " +
  "supposed to say where it came from - the client's master sheet, or our own records. When " +
  "the explanations were folded into a card, the four figures taken from the client kept that " +
  "label and the three taken from our records lost it, because those three had been showing a " +
  "percentage instead. All seven now name their source whether the card is open or shut. The " +
  "note under them also stops saying two numbers are close and gives the actual proportion " +
  "instead, so the reader judges rather than being told." +
  "-179 gives the report columns their real names. The screen had been shortening them to " +
  "three or four letters while the Excel download spelled them out, so one column had two " +
  "names and downloading quietly renamed every one of them. They now read the same in both " +
  "places. The width that saved is not missed, because a column can already be resized, " +
  "hidden, or scrolled past - that choice always belonged to the reader. The list of columns " +
  "you can switch on and off was also repeating itself: the same five measures appeared once " +
  "per job role, thirty-four entries with twenty exact duplicates. Each name is listed once " +
  "now, with a count of how many columns it covers, and job roles are listed separately - so " +
  "hiding one measure everywhere and hiding one whole job role are both a single click." +
  "-178 tidies the top of the report. The block explaining where each column's numbers come " +
  "from used to sit open all the time - seven definitions and a note, pushing the table itself " +
  "down the page on the one screen people open to read the table. It folds into a card now, and " +
  "opens when you want it. The one line that changes how the figures should be read stays " +
  "visible outside the card, because a caution you have to go looking for is not a caution." +
  "-177 gives the report the two things it was missing at the front. The first two columns now " +
  "carry their own headings - Batch Location and Status - and both can be filtered, so you can " +
  "ask to see only the approved centres and get exactly those. Until now those headings were " +
  "blank: the column and its figures were on screen, and the little control that filters them " +
  "was never drawn, which is why filtering by status was not possible even though the status " +
  "was right there. Those two columns also stay in place when you scroll sideways, so a long " +
  "row of figures always has the centre name beside it. And the meaning of Mobilised has been " +
  "corrected: it now counts people actually enrolled onto a batch, not everyone typed into the " +
  "system, so it and In training describe two genuinely different stages instead of nearly the " +
  "same one." +
  "-176 makes the report something you can work in rather than only read. The approval " +
  "verdict was shown as a small label next to each centre, which looked tidy and turned out to " +
  "be the wrong trade: a label cannot be filtered, sorted, or carried into a download, and " +
  "filtering by it is the whole reason anyone wants it. It is a proper column now, and it " +
  "matters most on the seven largest centres, whose job roles are part approved and part still " +
  "undecided. The centre and its status stay in place while the figures scroll sideways, so a " +
  "long row never becomes a set of numbers with no name attached. The report also stops " +
  "quietly absorbing anything it does not recognise: a status word nobody taught it used to be " +
  "counted as an empty cell, under a heading that said the cell was empty - those are now " +
  "listed by name on the screen instead. Separately, the tool that copies live data to a " +
  "developer machine no longer copies the share links that grant access to a candidate record." +
  "-175 makes the report say what a blank actually means. It used to report how much of the " +
  "target was approved, and everything else read as zero - which quietly merged two completely " +
  "different things: a centre the government has refused, and a centre nobody has decided about " +
  "yet. On the current data that second group is a third of the whole target and not one row " +
  "anywhere says refused, so almost all of what looked like nothing approved was in fact nobody " +
  "having filled the sheet in. The report now separates the three - approved, not approved, and " +
  "no verdict yet - and the three always add back to the target, so any row can be checked by " +
  "eye. Each centre also carries its own verdict beside its name, because that is the level the " +
  "question gets asked at. The full split per job role is in the Excel download, where pivoting " +
  "happens. Separately, planning a batch now offers only centres and courses that are actually " +
  "approved, and says how many were left out rather than quietly showing a shorter list." +
  "-174 finishes the batch planner. The Plan a batch drawer used to ask for a date and nothing " +
  "else, so it could not know WHICH CENTRE you meant - and everything the last three releases " +
  "taught the system stayed out of reach of the one screen a person opens to plan. It now asks " +
  "for the centre, and once you name one it tells you the earliest that centre could actually " +
  "start and why, warns when the date you typed is inside that window, and drops the trainer-" +
  "certification steps when the trainer teaching there is already certified. Naming a centre is " +
  "optional - without one the plan is exactly what it always was, because people share a plan " +
  "before a centre is picked. The planning table also downloads as Excel now, the same way the " +
  "report does, carrying the same rows the screen shows." +
  "-173 stops a save from pretending. Each screen has a list of the fields it is allowed to " +
  "write, which is right - it is what keeps a request from setting something nobody meant to " +
  "expose. What was wrong is that it did this in silence: send a field the screen does not " +
  "accept and the save came back successful with that field untouched, and there was no way to " +
  "tell what had been saved from what had been quietly dropped. It was found the honest way, by " +
  "a test that set three trainer dates only the certification process may stamp, got a success " +
  "back, and read them as empty. There it only proved the test wrong; in front of a person it " +
  "means they save something, the screen agrees, and nothing changed - and nobody finds out " +
  "until someone reads that record weeks later. Saves now name anything they did not write. " +
  "Nothing became writable that was not before: the rules are exactly as strict, they simply " +
  "say so. Ids and timestamps a screen sends back unchanged are left out, because those are not " +
  "attempts to write anything." +
  "-172 puts the total row back on the report. The figures were being worked out and sent to " +
  "the page all along, and the page never showed them - so anyone wanting the overall number " +
  "had to add twenty rows by eye, which is the exact habit the report was built to end. The " +
  "client own pivot has that row, and the approved total is the number they speak in when they " +
  "say what they can actually work with. It now sits under the table with a figure for every " +
  "job role as well as the overall one, and it follows whatever the table is showing: filter or " +
  "search the list and the totals describe what is in front of you, not the full set. A standing " +
  "check now fails the build if that row ever goes missing again, because the version that was " +
  "missing looked completely finished from the outside." +
  "-171 adds the planning table the client keeps in a spreadsheet, as a Planning tab beside the " +
  "batches: one row for every live batch, with where its trainer has got to and where the batch " +
  "itself has got to, side by side. Eighteen columns, the same ones they track today. The part " +
  "worth explaining is what it deliberately does NOT do: it does not copy the trainer details " +
  "onto each batch. A trainer does their training-of-trainers ONCE and can run up to four " +
  "batches, so copying those dates onto every row would leave four copies of one fact, and " +
  "sooner or later they stop agreeing. Every trainer column is read from the trainer, which is " +
  "why one trainer running two batches shows the same date on both rows - it is the same date. " +
  "The mobilisation column shows a state and a headcount, and the headcount is counted from the " +
  "batch roster each time rather than stored anywhere. Where a trainer is already certified, " +
  "the training columns read Not needed rather than sitting empty, because an empty cell reads " +
  "as nobody having done it yet. And three dates that had nowhere to live before - the SIDH " +
  "profile check, the eligibility check, and when the result is expected - can be filled in " +
  "directly on this table, since that is where the person tracking them is actually working." +
  "-170 adds the report the client has been asking for: every centre down the side, every job " +
  "role across the top, and five figures under each one - the approved target, how much of it " +
  "the government has actually approved, how many candidates have been taken on, how many are " +
  "in training, and how many have passed. It is ONE table, not two. Their own workbook keeps " +
  "two pivots, one for approved centres and one for the rest, and that was nearly built as two " +
  "reports - but a spreadsheet keeps two because it cannot do better, and the ask was the " +
  "opposite: put the approved figure in as a COLUMN so both readings sit in one place, because " +
  "reports keep multiplying and the person at the end gets fed up. Every column says on screen " +
  "where it came from, since two of the five come from the client sheet and three are ours, " +
  "and any argument about the report starts there. Percentages are taken against the approved " +
  "figure rather than the total, which is how they described the funnel. A row whose numbers " +
  "cannot all be true is flagged rather than shown straight-faced. And the screen says plainly " +
  "that the mobilised count currently tracks those in training, because candidates are entered " +
  "when they enrol and the pool before that is not recorded yet. It downloads as Excel, with " +
  "the same numbers and the same notes on where they came from." +
  "-169 lets a correction made in the client sheet reach the row it is actually about. The " +
  "government does not approve a centre as a whole - it registers the centre for each scheme " +
  "and gives every registration its own number, so one building can hold several. The ERP " +
  "could only remember ONE number per centre, and used that number to decide which centre a " +
  "sheet row belonged to. Any row carrying one of the other numbers matched nothing: it was " +
  "reported as a change with no centre attached to it, which nobody could act on, and the run " +
  "still finished saying everything was fine. On the live data that was twenty of the " +
  "thirty-five numbers in the sheet. A row can now carry its own registration number, and the " +
  "sync uses that to find the centre - falling back to the old behaviour when nothing carries " +
  "it, so existing sources are untouched. The job role is still chosen by the mapping, because " +
  "one registration usually covers several. If the same number is claimed by two different " +
  "centres the row is skipped and the run says so plainly instead of picking one. The tool " +
  "that fills these numbers in proposes them for a person to check before anything is written." +
  "-168 makes the product give ONE answer to the question of how soon a centre could start a " +
  "batch. There were four, and they disagreed. The batch form worked one out in the browser, " +
  "the save checked it again its own way, an edit checked it a third way, and the planner added " +
  "a fourth that also looked at whether a room was free and whether the trainer was already at " +
  "capacity. The first three knew nothing about rooms, so on a centre whose only room is booked " +
  "they did not disagree politely - they said nothing at all, and a start date that could never " +
  "work was accepted without a word. Silence about a date that cannot work is worse than a " +
  "wrong date, because there is nothing there to doubt. All four now read the same calculation, " +
  "and they explain it in the same words: the mobilisation lead, the trainer availability or " +
  "batch cap, and the first free room. When a centre has no room at all, the screen now says " +
  "plainly that planning is blocked until one exists, instead of offering a date." +
  "-167 is a safety release with no visible change: it stops the maintenance scripts from " +
  "being able to hit the live database by accident. Seventeen of them write - they seed data, " +
  "run migrations, clean up test records, one of them deletes - and until now, if the variable " +
  "naming the database was simply absent, eight of those quietly fell back to the LIVE one. Not " +
  "an error, not a prompt: a default. One forgotten flag and a seeder would rewrite live " +
  "settings and reset an administrator password, and the run would look completely normal. " +
  "Every script that writes now asks a single shared guard first. With no database named it " +
  "stops and says so instead of guessing; naming the live database is refused on its own, " +
  "because the name alone is not consent; and reaching it deliberately takes a second, " +
  "explicit instruction. The sample seeder writes THROUGH a running server, so it also refuses " +
  "when pointed at anything other than a local one. A standing check now sweeps every script " +
  "in the repository so a new one cannot bring the old default back." +
  "-166 lets the client's own master sheet correct one thing it never could: whether the " +
  "government has approved a particular job role at a particular centre. That verdict is " +
  "recorded per centre AND job role - one centre can be approved for one course and not " +
  "another, and each row even carries its own TC number - but the sheet sync could only ever " +
  "set it for the centre as a whole, while every count in the product reads the per-row value. " +
  "Two different places, and nothing connected them. So a correction made in the sheet simply " +
  "did not arrive, and the sync reported a clean run while doing nothing. The mapping now " +
  "accepts TC Status and TC ID per job role, the same way approved targets have always worked, " +
  "and a change to either shows up for review like any other. Two deliberate limits: a blank " +
  "cell is treated as a real answer rather than a missing one, because blank is what the master " +
  "actually says on the rows that disagree today; and a verdict for a job role the centre has " +
  "no target on is refused with the reason rather than quietly creating that target, since a " +
  "status must not invent the thing it describes." +
  "-165 is the correction pass on -164, and every item in it was found by review rather than by " +
  "a user hitting it. The worst was quiet: the new rule that drops TOT steps for an already-" +
  "certified trainer was also DELETING what people had recorded. A regenerated plan was rebuilt " +
  "from scratch, so any step the new plan no longer wanted disappeared along with its tick, its " +
  "note and its owner - and that happened on the ordinary path, the moment a trainer was marked " +
  "certified and the start date was edited. A plan may now move a date; it may never erase what " +
  "somebody wrote down. Next: the new SIDH-portal mapping step had a default that placed it " +
  "BEFORE the trainer TOT it depends on, so the checklist asked for the portal mapping two days " +
  "before the certification that makes it possible. It now sits after TOT and before " +
  "mobilisation, and steps that fall on the same day keep their real order. The centre-scoped " +
  "planner also read CANCELLED batches when deciding which trainer a centre uses, so a batch " +
  "nobody is running could remove the TOT steps; it reads live batches only. A centre with no " +
  "room at all was handed an earliest start date it could not possibly meet, with no warning - " +
  "it is now told plainly that the plan is blocked until a room exists. And the skip now also " +
  "covers the step that asks whether the trainer is ready for a TOT they have already " +
  "finished." +
  "-164 makes batch planning answer the question people actually ask. Until now the planner " +
  "produced the same seven steps for every batch and only ever answered one question: if you " +
  "pick this date, what has to be finished by when. It could not skip a step, and it could not " +
  "tell you whether the date was possible at all - so a batch whose trainer was already " +
  "certified still got Trainer TOT deadlines nobody had to meet, and a date in the past was " +
  "accepted in silence, handing back deadlines that had already expired before they printed. " +
  "Now a batch whose trainer is certified simply has no TOT steps. A new step - trainer mapped " +
  "on the SIDH portal - sits between TOT and mobilisation, with its own lead time in Admin " +
  "Defaults alongside the other seven. And the planner can be pointed at a centre: it then " +
  "reads that centre's own trainer, and reports the earliest date the centre could realistically " +
  "start, with the reason - mobilisation lead, the trainer's availability or cap, and the first " +
  "free room. The room list has existed since the first schema and no planning path had ever " +
  "read it. Asked without a centre, the planner behaves exactly as it did before." +
  "-163 closes a hole that let a wrong row exist forever. A centre's target is stored per job " +
  "role, and until now the job role was part of the row's IDENTITY rather than something you " +
  "could correct - so if a target landed under the wrong job role, sending the right one simply " +
  "created a SECOND row and left the first behind, taking that centre's target UP instead of " +
  "moving it. Nothing anywhere could delete the wrong row either. That is not hypothetical: two " +
  "rows carrying 280 each sit under a job role the client's own sheet does not have at all, which " +
  "puts 560 of target in the wrong column while the grand total stays right - the reason it " +
  "survived every check that only looked at totals. A target can now be MOVED to the job role its " +
  "own source row states: it travels whole, carrying the government TC identity that belongs to " +
  "it, the move is audited and needs a written reason, and if the destination already has a " +
  "target the move is refused by name rather than quietly merging two government approvals. " +
  "-162 is Manish sir's release. Three things he reported on 20 August had gone a month of " +
  "releases without being opened, and all three were about a screen refusing to say what it knew. " +
  "On a finished batch both Mark Completed buttons were dead AND silent - the very fact that " +
  "switched them off was the fact that hid the explanation beside them - so an operator met a " +
  "control that would not move and no reason why. They now say they are already signed off, when, " +
  "and that an Admin can reopen the batch from the Overview tab; and Save no longer offers itself " +
  "on a frozen batch only to be refused by the server in a banner at the top of the page. The " +
  "certificate line that read '39 already have one, 9 without a certificate number' was describing " +
  "ONE group of nine twice, which reads as eighteen people; it now names the nine once and says " +
  "plainly that none of them carries a number yet. And Total Attendance was a single percentage " +
  "averaged over two meters that cannot be averaged - the government portal's roster and our own " +
  "daily logs, added together into one denominator. The government meter is the one that decides " +
  "who qualifies, so it is the headline now, our own logs sit beside it, and the line says they " +
  "are counted separately and never added. " +
  "-161 is the third correction of one thing, and the honest headline is that the previous two " +
  "releases said this was finished and it was not. Wherever this product lists people, a name on its " +
  "own is not enough to tell two of them apart - and the screen that needed it most was the " +
  "attendance table, where a student with no portal ID had nothing at all beneath their name. That " +
  "exact line was written down as a known problem a day ago and three rounds of this work walked " +
  "past it, because each round searched for the shape of the previous fix instead of the mistake. " +
  "It is fixed now, along with the tap-to-mark-present grid a trainer uses to record that a person " +
  "was here, which had the same flaw and was on no list at all. The rule itself was being written " +
  "out by hand in ten different places, including inside the feature whose whole job is spotting " +
  "duplicate candidates; there is one definition now and every screen reads it. And the note the " +
  "last release published quoted the requirement while shipping only half of it: the requirement " +
  "says show the portal ID when there is one and the phone otherwise, and only the phone was ever " +
  "shown. " +
  "-160 is the third attempt at one thing, and this time the counting is done by the machine rather than by hand. Twice now a release has fixed the places where this product lists people by name alone - which on a roster where two students share a name identifies nobody - and twice the count was wrong. The check found a banner still printing the same name three times over in plain sight, four lines below a line that had just been corrected. So the guard no longer looks for the shape of a fix; it looks for the mistake itself, and it found the survivors on its own before anybody was asked to look again. Every list of people on the batch screen now reads one definition of how a person is named - their name with their phone beside it - and that definition now lives in one place for the whole product, where the previous release had left three copies of it, including one on the very screen it linked people to. " +
  "-159 finishes something -158 only started. -158 stopped one tooltip on the batch screen from naming students by name alone - which on a roster with two students of one name identifies nobody - and the check found the SAME sentence still being written one line above it. Counting properly found four places on that screen where people are listed by name: the complete-batch plan, the two blocker warnings, and the portal-ID line. All four now read one shared definition of how a person is named here - the name with their phone beside it, which is what the contract already required and what a centre uses to tell two people apart on a call - and the check that guards it looks for the whole family rather than the one line that was fixed first. Two of this product own safeguards were repaired in the same pass: one was reading source code with the comments left in, so a comment quoting the right words could satisfy it, and another was watching a fixed-size window that was about five lines of text away from losing sight of the thing it checks. " +
  "-158 answers the two riders the check on -157 filed, and both are about the same habit: a thing that " +
  "LOOKS like it is watching. The Certification warning that -157 added named the students with no portal " +
  "Candidate ID by name alone - so on the one roster this whole week has been about, where two students " +
  "share a name, it read that name twice and identified nobody. It carries the phone now, which is what " +
  "the recovery screen shows and what a centre actually uses to tell them apart. And the check that is " +
  "supposed to keep that warning on the screen turned out to be watching a phrase the DISABLED BUTTON " +
  "also carries, so the entire warning could be deleted and the check would still pass. It now looks for " +
  "the sentence a person reads, proved by deleting the warning and watching it go red. " +
  "-157 is one fix and one correction, and the correction is the point. -156 built the rule that certification cannot complete while an enrolled student has no portal Candidate ID - at both doors, the typed one and the automatic one - and told you, in this very note, that the Closure screen would say WHO was missing one before anybody pressed anything. It did not. The figure was computed and sent, and no part of the screen read it, so on such a batch the certification tick simply stopped arriving while the button still looked ready to press, and the only explanation came as an error after the click. That is the exact complaint the rule was built to end, one step earlier, and the check caught it before anyone had to report it. Now the Certification section names those students, links to the screen that recovers most of their IDs from where they were misfiled, and the button is disabled while any of them is outstanding - the same shape as the line beside it that has always said how many passed candidates are still waiting on a certificate. " +
  "-156 answers a checker's FAIL and finishes a story the same afternoon started. One number on the " +
  "batch Closure tab counted unmatched portal rows differently from the three chips beside it, " +
  "because it read a bucket the enrolment gate empties while they read the row itself; the line now " +
  "counts rows, and says out loud that it cuts across the groups above rather than being a seventh " +
  "one. Where two students of one name are waiting on a single portal row, no screen tells either " +
  "of them it is theirs any more - not the batch tab, not the roster, and not the student's own " +
  "page, which is the reader least able to check. A tooltip that promised hours now reads what the " +
  "row actually holds, including a row whose hours column could not be read. " +
  "And from the check of -155: the Portal ID health screen was showing a centre-scoped user every " +
  "enrolled student in the database without a portal ID - names, phones and batch codes from " +
  "centres they have no scope over - and that group is now scoped like the other five. " +
  "Certification could still complete itself on a batch full of students with no portal Candidate " +
  "ID, because the gate was written on the hand-typed door and per-candidate batches derive instead " +
  "of typing; both doors ask one question now. THE HALF -156 CLAIMED AND DID NOT SHIP: it said the " +
  "Closure screen named who was missing one - the payload was there and no screen read it, so the " +
  "derived tick stopped arriving behind a button that still looked live. The check caught it and " +
  "-157 is the screen. A blank Candidate ID is stored as absence rather than an empty " +
  "string, so the second person without one is no longer refused as a duplicate identity. And a " +
  "portal row that names no batch is held for a person when its student is on two - the ID says " +
  "who, never which batch. " +
  "-155 is the root of the Sachin Kumar story, closed at every door it touched. Measured on live: 55 " +
  "candidates carried their government portal Candidate ID in the wrong field - id_reference, the " +
  "nearest-looking option on a mapping screen that never offered the right one - while the field both " +
  "government matchers join on sat empty. The import screen now derives its destinations from the " +
  "field catalog (one source, where there were five hand-maintained copies), the writer stores what " +
  "the screen offers and REFUSES OUT LOUD a mapped field it cannot handle, an all-blank mapped column " +
  "is reported per column before import, and a blank cell lands as absent, never as an empty string. " +
  "One portal identity now belongs to at most one candidate, enforced by the database itself. And the " +
  "recovery is a screen, not a script: Candidates > Portal ID health shows what is wrong in six " +
  "honest groups - fixable ones with checkboxes (empty-string artefacts, IDs sitting in the wrong " +
  "field, attendance rows attachable by EXACT ID equality) and report-only ones the machine must not " +
  "touch (two people on one ID, disagreeing values, students with no ID anywhere). Every apply " +
  "re-verifies against the database at write time, never overwrites, and rows from an import bearing " +
  "the -154 shifted-column signature are held rather than attached. The portal ID also becomes " +
  "mandatory exactly where it is indispensable: certification cannot be marked complete while an " +
  "enrolled student has none - enrolment stays open, because a candidate legitimately exists here " +
  "before the government registers them. " +
  "-154 is one guard, shipped alone because the deadline sat outside the codebase: a re-upload of " +
  "the government attendance export was being arranged when the 20-08 file was measured, column " +
  "against column, and found SHIFTED - its days-attended figures sitting in the working-days field " +
  "(24 of 24 rows, days-present empty on every one) with hours in decimals where every genuine file " +
  "is HH:MM:SS. That file imported silently, its rows became the newest matched rows, and two " +
  "students who had genuinely cleared the 60-hour bar read as not eligible off figures the " +
  "government never asserted. Newest-import-wins is the right rule; a misread file wearing the " +
  "newest timestamp is how it lies. The import now recognises that signature at preview - " +
  "days-present empty on nearly every row WHILE working-days varies per student, both halves " +
  "required so a genuinely empty column or a two-batch file cannot trip it - names it in red while " +
  "the operator still has the file open, and holds the import button until an explicit tick. A " +
  "genuine export with one batch-level working-day figure imports exactly as before, which is the " +
  "pin that matters most. The rows the corrupt file already wrote are not repaired by code: " +
  "removing that import is a production data decision, prepared for Umesh, and the moment it is " +
  "removed the older correct rows become newest again by themselves. " +
  "-153 is the first two rows of Manish's 20 August list, and both are one shape: a screen stating " +
  "something false with complete confidence. QA-395 - a trainer at a centre running two batches was " +
  "shown a batch count of 2 and, on clicking through, one batch. Neither number was wrong; they were " +
  "answers to different questions. A Trainer login is scoped by LOCATION, so the dashboard counted " +
  "the centre, while the list it links to resolves the login to its own trainer record and defaults " +
  "to My batches. There is now one definition of which batches a login's Home is about, and every " +
  "figure on it reads that - the counts, the subtitles printed under them, attendance, enrolment and " +
  "the log queues. That breadth is the checker's doing: the first attempt moved the two counts and " +
  "left a centre figure in the subtitle directly beneath a headline newly labelled My, which is the " +
  "same defect one line lower, shipped by its own fix. QA-393 and QA-293 - the batch Attendance tab " +
  "told an operator the government export for two students had never been imported. It had been, " +
  "three times, their hours were stored, and the same sentence was correct about the other eight " +
  "members of that batch, which is what made it dangerous. Both students share a name, so the matcher " +
  "refused to guess between them - correctly - and the rows stayed unattached. Unattached is not " +
  "missing, so it now has its own verdict: the export carries these hours, the row is not linked to " +
  "this student yet, and here is the screen that links it. Where the hours column itself could not be " +
  "read the wording says that instead of claiming hours exist. The student's own page was a third " +
  "surface carrying the same false sentence and, after the first attempt, the only one still carrying " +
  "it; it now says a portal attendance record IN THEIR NAME is being matched to them, and quotes " +
  "no shortfall computed off our own logs while it waits - in words or in the progress bar, which " +
  "went on painting a figure from our own logs after every sentence around it had stopped. Saying " +
  "the portal had sent THEIR hours would have been a confident falsehood told to a student whose " +
  "registration is still pending, which is the reader least able to check it. The last correction " +
  "is the one worth naming: three surfaces were given the same LOOKUP and not the same GATE, so one " +
  "unattached row produced three different answers about one not-enrolled student. Eligibility is " +
  "gated on enrolment and always was; where a students hours are is a fact about data and is gated " +
  "on nothing. One helper decides it, the answer rides on the row, and every surface reads that one " +
  "field. A fourth surface - one summary line on the Closure tab - still counts these off the " +
  "gated verdict and under-reports them; it is recorded as QA-432 and fixed in its own unit rather " +
  "than in a hurried fourth pass at this one. Nothing here can qualify anybody - only a row the ERP " +
  "has actually attached to a person may move their hours. " +
  "-152 makes true a claim -150 had already made three times. QA-369: a comment correction was named " +
  "in that release's commit message, in its manifest and in its published note - and git says the " +
  "file was never touched. The cause is small and worth naming exactly: the edit went through a " +
  "plain string replace instead of the asserting helper used everywhere else, so when the anchor did " +
  "not match it did nothing, silently, and reported success. Every other edit in that release " +
  "asserted its anchor and every other edit landed. A claim that is not backed by the artifact is " +
  "the failure this pair exists to catch, and this time it was mine on three surfaces at once. The " +
  "comment now says where the safeguard actually lives, and the line number was measured rather than " +
  "remembered - the previous two attempts at it both quoted a line that had already moved. QA-370, " +
  "outside the app: the missing-row detector walked only from the lowest release number it could " +
  "see, so the FIRST releases of any new series were unprotected - a prefix whose rows start at 3 " +
  "has 1 and 2 missing and nothing said so. It walks from the start of a series now, with the " +
  "genesis prefix keeping its floor because those predate the discipline and are not owed a row. " +
  "-151 fixes a bug I put into product code and could not see, and it took a checker's " +
  "control-character sweep to find it. field-catalog.ts carried a literal NUL byte inside a fallback " +
  "- an escape written into the file as the raw byte it names, the fourth instance of that in one " +
  "session and the first outside a test harness. Two consequences, and the second is the ugly one. " +
  "The header normaliser strips it, so the guard was provably identical to falling back to an empty " +
  "string - and a role check of the form 'role includes empty string' is ALWAYS TRUE, so a programme " +
  "carrying no code would have matched EVERY job role and won the fuzzy pass. Latent only because " +
  "the code field is required today. And the byte made the whole file BINARY to git grep and " +
  "ripgrep, so the thing that broke it is the same thing that hid it from every search that might " +
  "have found it. An absent code now matches nothing, and a scan refuses any control character " +
  "anywhere in src or scripts - proved by putting a NUL back and watching it fail. QA-350: the " +
  "reason -149 gave for leaving trainer matching global was wrong, and the checker was right to " +
  "refuse that closure while accepting the diff - a trainer has FOUR possible links to a centre, not " +
  "one, which the Home scope union has always known. The search stays global as an OPEN question " +
  "rather than a settled one, because narrowing it is a behaviour change to live matching and -150 " +
  "just showed three of those four arms were themselves inert. QA-351 and QA-352, outside the app: " +
  "the commit guard could HANG on an unclosed stdin - and a hook that hangs blocks every command in " +
  "the session, which is worse than the silence it replaced - and it fired on ordinary git reads " +
  "because it matched the words rather than the subcommand. Both fixed and all three cases proved. " +
  "-150 carries a live scope defect that has been silently wrong for scoped centres, found by a " +
  "checker while it was testing something else. The Home trainer union matches a scoped user's " +
  "centres four ways - nomination, capability, home centre, and the batches they run - and three of " +
  "those four have never matched anything. requireUser hands the session its location_scope as " +
  "STRINGS, and Mongoose does no schema casting inside an aggregation pipeline, so comparing them to " +
  "stored ObjectIds silently found nothing; only the arm whose ids come back from Batch.distinct " +
  "survived, because those are real ObjectIds. Measured end to end: a Certified trainer whose " +
  "capable_locations IS the centre matched 1 with ObjectIds and 0 with strings, and Home returned " +
  "zero active trainers for that centre while the trainer existed. So a scoped centre has been " +
  "under-counting its own certified trainers. Same family as the scope leak two releases ago, except " +
  "the filter was not dropped - it was present, and matched nothing. QA-339: -148 stopped the WRITE " +
  "that stamped a student onto a trainer's attendance row and left the READ open, so the picker still " +
  "opened and offered four candidates on a row the product had just refused. Refusing at the write " +
  "while inviting at the read is the worse of the two states, because it spends an operator's " +
  "decision and then rejects it. Both doors refuse now. " +
  "-149 is three residuals from the last two verdicts, and the smallest one is the most interesting. " +
  "QA-334: the portal matcher loaded trainers with Trainer.find(scope.locationId ? {} : {}) - a " +
  "ternary whose two branches are the SAME empty filter, so it has always searched every trainer in " +
  "the database while LOOKING like it narrowed to the import's centre. That is QA-302's shape again, " +
  "a filter that pretends. It is removed rather than implemented, and the reason is measured rather " +
  "than assumed: a trainer's only link to a centre is nominated_for_location, and QA-280 counted 22 " +
  "of 23 live trainers carrying no nomination at all, so scoping on it would match almost nobody and " +
  "would break the trainer rows that match correctly today. The search is global on purpose now, and " +
  "says so. QA-324: this build's own copy scanner had grown from one check to several, and every " +
  "finding was still being summarised as 'user-facing string(s) still carry a Rule/DEC/QA code' - so " +
  "a scope leak was announced as a copy problem and the suggested fix was to rewrite a sentence. It " +
  "names what it actually found now. QA-326, outside the app: the commit guard read the manifests and " +
  "never looked at the working tree, which is why nothing objected when a release commit swept three " +
  "checker scratch files to production. It inspects the tree now - and fixing it uncovered that the " +
  "guard had been silent for every real commit this project has ever made, because its condition " +
  "required the words git and commit to be adjacent while every commit here is written git -C " +
  "<dir> commit. A gate that looks installed and never fires is the failure mode the whole " +
  "arrangement exists to prevent. " +
  "-148 closes a defect -146 created, and the wording was only the invitation. -146 widened the " +
  "read-time note to every unresolved import row and never constructed the case where that row is a " +
  "TRAINER. A portal export carries a centre's own trainers alongside its students, so a trainer the " +
  "ERP had never heard of - stored Unmatched - started reading 'this person IS in the ERP now, click " +
  "this row to link them' the moment anyone enrolled a candidate of the same name. The only control " +
  "that sentence can point at is the CANDIDATE picker. The checker then measured the rest: the API " +
  "ACCEPTED the link and stamped a student onto a trainer's attendance row. The existing refusal " +
  "tested row.trainer, which is set only when the importer already MATCHED a trainer record - so it " +
  "guarded every row except the one that needed it. -127 had already settled which test is right for " +
  "this exact question, for the assessment verdict: the EXPORT's own type column, because a trainer " +
  "the ERP has never heard of is still not a candidate. Both halves now use it. The row says what it " +
  "actually is, and the door refuses the write with a reason, before the body is read, so a bad call " +
  "cannot half-run. Pinned end to end: import an unknown trainer, enrol a candidate sharing the name, " +
  "require the note NOT to offer a link, require the API to answer 400, and require the row to be " +
  "byte-unchanged afterwards. " +
  "-147 exists because the checker FAILED -145 and was right to. That release fixed a live scope " +
  "leak correctly, and claimed both of its pins had been verified by breaking the source and " +
  "watching them fail. That was true of the source scan and FALSE of the end-to-end pin, which I " +
  "asserted rather than ran - in a manifest whose own text says a pin nobody has seen fail is a " +
  "comment. The checker ran it and it passed on the broken code. It was vacuous three ways over: it " +
  "compared our_roster, which is clamped by a Math.max; it carried a disjunct that is true precisely " +
  "in the scenario it was meant to catch; and above all the buggy aggregate only executes when the " +
  "user has a portal-covered batch, which no seeded role had - so the guarded branch was never " +
  "entered at all. The new pin BUILDS that state instead of hoping for it: it makes the scoped " +
  "user's own batch portal-covered, then asserts their own-log figure is zero, because their only " +
  "batch carrying logs is now the one the portal answers for. Measured both ways on real builds " +
  "before it was written - pre-fix the scoped role reads 26 against the organisation's 24, which is " +
  "a scoped user out-counting the whole company and is impossible with a scope applied; post-fix it " +
  "reads 0. QA-323, also from that verdict: two trainer KPIs on the same screen carried no scope at " +
  "all and were safe only because a role list in another file withholds them from scoped users - " +
  "protection living somewhere else, on a different mechanism, one edit away from shipping the " +
  "country's figure to a centre. They carry the scope themselves now. Writing that fix reproduced " +
  "QA-302's own bug MIRRORED, a key declared before a spread and silently replaced by it, so the " +
  "source scan now reads both sides of a spread instead of only what follows it. QA-322: the -145 " +
  "manifest said exactly two scope-spread sites exist; there are eighteen, and two was the count of " +
  "something else. Corrected rather than argued. " +
  "-146 closes the branch -143 deliberately left open, and it was the more embarrassing of the two. " +
  "An import row the ERP could not match keeps the sentence 'No candidate named X in this centre', " +
  "written onto it at import time - so once somebody actually enrols X, the screen goes on denying " +
  "the existence of a student who is sitting in the roster, until the file is imported again. That " +
  "is the exact order a centre works in: import the portal file first, enrol the missing student " +
  "second. -143 fixed only the Ambiguous branch and said so in its own notes rather than widening " +
  "the unit mid-flight; this widens the re-derivation to every unresolved row. It calls the same " +
  "matcher the importer calls rather than a second copy of the rules, and it takes only the NOTE: " +
  "the stored match status is never overwritten, because a read must not decide a match that a " +
  "human has not made. Where nothing has changed the note is simply re-issued with live counts and " +
  "current wording; where the world has moved the row now says what is true - that the person is in " +
  "the ERP now - and points at the control that links them, which is the row itself rather than the " +
  "candidate screen the older sentences sent people to. Pinned by importing a name nobody has, " +
  "confirming the row denies the student, enrolling that student, and requiring the same row to " +
  "stop denying them while staying unresolved. " +
  "Two more rows fold in here because the checker raised them against -144 while this same file was " +
  "open. QA-315: the fix for -144 stopped at the library boundary - the route added by -143 kept its " +
  "own weaker copy of the same expression, so the guard held inside the matcher and not twelve lines " +
  "up the stack. It is derived the same way on both sides now. QA-316 is the better finding and it " +
  "replaces a workaround with the real thing: matchGovtRows declared GovtRow[], where every field is " +
  "required and every string is a string, while the detail route has been feeding it lean documents " +
  "through an `as any` since -143 - so the type described a caller that no longer existed, and tsc " +
  "exited 0, under strict, on the exact bare read that takes the whole import view down. That is why " +
  "a regular expression over the source was standing in for the compiler. The signature is now " +
  "Partial<GovtRow>[], MatchedRow widens with it, the cast at the call site is gone, and re-introducing " +
  "the bare read is now a COMPILE error rather than a green build - which guards every field and every " +
  "method, not the five a scan remembered to look for. " +
  "-145 closes a live scope leak, and the way it hid is the point. Every scoped role's Home tile " +
  "counted the whole country's own-log attendance while every portal figure beside it was " +
  "correctly narrowed. Measured across three roles on -138: the Gurugram SPOC saw portal roster " +
  "1043 not 1447 and 2 batches not 4, all correct - and then our_present 35 / our_roster 180, " +
  "byte-identical to the Admin's. Their own two batches are both portal-covered, so the honest " +
  "figure for them is zero; the 180 they were shown belongs to another centre entirely. The cause " +
  "was not logic. The aggregate read { ...batchScope, batch: { $nin: [...] } }, and batchScope IS " +
  "{ batch: { $in: scopedBatchIds } } - so the object literal set the same key twice and its own " +
  "copy won, deleting the scope filter. Rule 38 and LANDMINE L4 both defeated by JavaScript rather " +
  "than by reasoning, which is exactly why it survived review: the line reads correctly. The tell " +
  "was twelve lines above it, where the neighbouring aggregate avoids the identical collision with " +
  "an explicit conditional. Both conditions are now built into one batch object that no sibling key " +
  "can overwrite. Pinned twice, because one of them would not have caught it: a source scan that " +
  "reads what each scope object actually defines and refuses any colliding sibling key anywhere in " +
  "the codebase, and an end-to-end check that compares a scoped role against the Admin at the same " +
  "instant - a leak makes those two halves identical while the portal half stays narrowed, which is " +
  "the fingerprint that was on screen. " +
  "-144, and the row it fixes was created by -143. The checker's adversarial pass on that release " +
  "found that matchGovtRows reads r.govt_candidate_id.trim() unguarded, and -143 is exactly what " +
  "made it matter: the function used to be fed only rows fresh off the parser, where the field is " +
  "always a string, and -143 began calling it from the import DETAIL route with PERSISTED " +
  "documents. A stored row without that key throws, and it throws in a loop that builds the whole " +
  "response - so the cost is a 500 on the entire import view, not one row's note. The checker was " +
  "careful to state the limit and the limit holds: no shipped path produces such a document, " +
  "because the parser's column reader returns an empty string for a missing column and never " +
  "undefined. So the guard is defence in depth. What earns the fix is that the tell was already " +
  "inside the same function - the identical expression was guarded 46 lines further down, and both " +
  "writers in the match route use String(... ?? \"\"). The value is therefore derived ONCE, guarded, " +
  "and reused at all four sites, rather than patching the single line that was reported and leaving " +
  "the inconsistency for the next reader. Pinned on the shape that IS reachable and is one step " +
  "short of it: a portal export carrying no Candidate ID COLUMN at all, which the header detector " +
  "accepts, whose rows then carry an empty id and are re-matched on every read of the detail. " +
  "-143, and both rows it closes are the same defect wearing two faces: a value worked out at " +
  "IMPORT time and stored answers the question as it stood on the day of the import, and keeps " +
  "answering it that way forever. QA-300, reopened as PARTIAL by the checker: -142 changed the " +
  "wording on the upload preview, which an operator sees once while committing a file. The same " +
  "number prints in two more places - the Variance column on the imports list, which is the " +
  "surface met first and every time and was still a bold amber count, and the detail filter chip, " +
  "which named a comparison that was never made. Neither could be fixed the same way, and the " +
  "reason is the interesting part: have_local_logs is not a field on the import schema, so " +
  "create() dropped it in strict mode and NO import has ever stored it. Both surfaces read " +
  "undefined forever, not only the ones that predate -142, and the grey branch was right on them " +
  "by accident. It is now derived from the rows at read time, on the list and on the detail, and " +
  "on the detail it is derived over the WHOLE import rather than the filtered rows, so the answer " +
  "cannot change with the chip you clicked. QA-298, reopened by the checker: -137 rewrote the " +
  "ambiguity note so two colliding rows could be told apart, and that wording really is in the " +
  "matcher - but match_note is written at import time and persisted on the row, so it reaches " +
  "FUTURE imports only. The two live rows that raised the complaint still read the old sentence, " +
  "character for character identical, pointing at a screen other than the one that resolves them. " +
  "The note is now re-derived on read by calling the same matcher the importer calls, never a " +
  "second copy of the rules, and only the note is taken from it - a row a human resolved through " +
  "the drawer stays resolved. Pinned by changing the world after the import: a third same-name " +
  "candidate must make the note say three, which a stored sentence cannot do. " +
  "-142, the last two rows of the 19 Aug recording, and the first of them turned out not to be a " +
  "bug. QA-297: the File line read 'Gurugram Batch 2 - final attendance.csv' while the Period label " +
  "beneath it read 'Guguram Batch 2 - Final Attendance' - a letter short and Title Cased, which is " +
  "what pointed at derivation. The row said plainly that the recording could not prove whether the " +
  "label was auto-filled or typed, and asked before spending an hour. MEASURED: it is TYPED. The " +
  "drawer's only writer is the operator's own input and the server falls back to the filename only " +
  "when it is left blank. So the misspelling was somebody's mistype, not a derivation bug - and what " +
  "was actually missing is any way to correct it, which is what Umesh asked for. The IMPORT stays " +
  "uneditable, because it is a point-in-time record of what the portal said; the NAME is ours, it is " +
  "how one import is told from the next in a list that already holds several, and it is now " +
  "renameable by anyone who can import, audited old-value-to-new. Pinned that nothing ELSE about the " +
  "import is reachable through that door. QA-300: '35 differ from our logs' printed in orange at a " +
  "centre whose batch header says 'Our logs: 0 days' and whose every candidate row reads 'OUR DAYS " +
  "0 / 0'. Technically true, practically meaningless - nothing was being compared, and the variance " +
  "column was the portal's own figure copied across with a plus sign. An alarming number that cannot " +
  "mean what it says is worse than no number, because it sends somebody looking for a discrepancy " +
  "that does not exist. The importer now reports whether there is any attendance of ours at all, and " +
  "the screen says 'no attendance of our own to compare against yet' instead. " +
  "-141, the Locations screen from the 19 Aug recording, in the order the rows themselves demand. " +
  "QA-295 FIRST, because it decides what QA-294 may sum: the summary line said '55 job-role rows' " +
  "twelve seconds above a table footer reading 'Showing 1-25 of 57', no filter touched between. BOTH " +
  "NUMBERS ARE RIGHT and they count different things - flatRows renders (l.job_roles?.length ? " +
  "l.job_roles : [null]), so a centre with NO job role still contributes one table row. 57 = 55 real " +
  "pairs + 2 centres carrying none. The arithmetic was never wrong; calling both of them 'rows' was. " +
  "They are named apart now, and the count of centres with no job role is stated rather than left to " +
  "be inferred from a gap. QA-294: 'sabke niche ek total chahiye, ye jahan-jahan numbers wale " +
  "columns hain' - a totals strip under the grid, over EVERY numeric column. It is handed the " +
  "FILTERED set rather than the visible page, because a total that covers 25 of 57 rows is worse " +
  "than none; filter or switch tab and it recomputes. The placeholder rows contribute nothing, which " +
  "is the QA-295 distinction turned into arithmetic - and it is why that row had to land first. ";

  "-140: the release note itself, for the third time, and this one is worth writing down. QA-265 " +
  "split the note in two so the UNAUTHENTICATED build marker publishes what THIS build changed " +
  "rather than the whole archive. I have now spliced the previous note into CURRENT on three " +
  "separate bumps. -128 and -129 were caught by reading the endpoint; the pin written after them " +
  "looked only for the archive's own opening and missed both. -139's pin looked for the previous " +
  "release's block but matched `\"-138 ` and `\"-138:` - and the block opened `\"-138,`. So the " +
  "marker published 4,512 characters covering three releases while a green pin said it was fine. " +
  "The pattern is the same one this project keeps paying for: a guard written to catch the exact " +
  "shape of the last mistake, which the next one steps around. The separator is now ANY character, " +
  "and I proved it by re-introducing the splice and watching the wall fail. Also -139's own subject, " +
  "restated because the note that shipped it was buried in the pile: the attendance denominator was " +
  "roster_count summed over DAILY LOGS, so a batch nobody logged contributed nothing to the bottom " +
  "of the fraction and a centre that recorded nothing scored the same as one with perfect " +
  "attendance. It divides by the days that should have happened now. ";

  "-139 (QA-292, the half -138 left open): the attendance DENOMINATOR. -138 fixed where the " +
  "numerator comes from - the portal, not only our own logs - and the checker's row was sharper than " +
  "the sheet on the other half: roster read 180 while 247 students are enrolled, and the right " +
  "figure was already in the same response, unused. THE CAUSE: roster was roster_count summed over " +
  "DAILY LOGS - only the days somebody happened to log. A batch nobody logged contributed nothing to " +
  "the BOTTOM of the fraction, so a centre that recorded nothing scored the same as one with perfect " +
  "attendance; the metric rewarded not writing anything down. 'Total Attendance' has to divide by " +
  "the days that SHOULD have happened, which is expectedDays - computed a few lines above and thrown " +
  "away. Portal-answered batches are excluded from it, because their student-days are already " +
  "counted from the export's own working-day figure and would otherwise sit in the denominator " +
  "twice. The subtitle now reports the same denominator the headline divides by, which it did not. ";

  "-138, the Home dashboard from the 19 Aug recording. G-07: the tile read 'Total Attendance 12%' " +
  "from 16 of 135 LOGGED student-days, at a centre whose batch page says 'Our logs: 0 days' and " +
  "which had just imported 38 students across 17 portal working days. Umesh's own account of why: " +
  "those cohorts ran BEFORE this ERP existed, so their attendance only ever went to the government " +
  "portal - 'attendance same hi hai, bas hum chah rahe hain ki ab hamare system me bhi data aane " +
  "lage.' THE TWO ARE NOT ADDED, and that is the design decision rather than an oversight: they " +
  "describe the SAME days, so summing them would double-count every day a diligent centre recorded " +
  "twice. Per batch the portal answers where an import exists and our own logs answer where it does " +
  "not - the same 'two meters, one truth' split the batch tab already shows. 'Today' stays our logs " +
  "only, because the portal export is cumulative and carries no per-day figure, so there is no " +
  "honest way to ask it what happened today. And the tile now SAYS what it counted instead of " +
  "leaving it to be inferred. G-08: 'Open Trainer Requests 0 / 0 fulfilled' and 'Pending Follow-ups " +
  "0' both read zero and neither was in use. Removed, not hidden - a hidden tile is dead code that " +
  "reads as a feature - and replaced with the two counts he asked for: trainers nominated to date, " +
  "and certified AND free to start. 'Free' is derived exactly as the trainers list derives it " +
  "(-129's availabilityTag: Certified and on no live batch), and a pin asserts the two screens " +
  "agree, because this is a number a manager quotes out loud. The breakdown rides in the subtitle, " +
  "which is what he asked for. G-11: the Ongoing and Completed tiles used each other's HEADLINE as " +
  "their own subtitle, so the pair carried one fact in four places; each has a real breakdown now. " +
  "-137, from the 19 Aug screen recording: two 'Sachin Kumar' rows, both past the 60-hour bar, both " +
  "dropped - 25 qualified shown where 27 qualify, and both reading '~0 / 60 hrs (est.)' on the batch " +
  "tab beside neighbours populated from the same import. THE SHEET'S SUGGESTED FIX WAS ALREADY THE " +
  "SHIPPED BEHAVIOUR: matchGovtRows tries the portal ID FIRST and falls back to name. The trap is " +
  "underneath it. The ID branch can only see candidates that already carry sidh_candidate_id, and " +
  "every automatic writer of that field refuses an ambiguous match - rightly, because an identity " +
  "field must never be written off a guess, and the wall asserts that refusal on purpose. So two " +
  "same-name candidates with no portal ID could NEVER self-heal: the same file re-imported went " +
  "Ambiguous again, every time, forever. A HUMAN CHOOSING IS NOT A GUESS, and that is the whole " +
  "difference. The resolve drawer already existed - the sheet's claim that no control exists is half " +
  "wrong - but it wrote the ROW and stopped. It now also stamps the portal ID onto the chosen " +
  "candidate, guarded exactly as the importer's own write-back is: only when the row carries an ID, " +
  "never over one the candidate already has, and audited against the candidate because it is " +
  "identity data. The count and the batch tab then follow on their own; neither needed a fix. Also " +
  "the message: two rows colliding on a name produced notes identical CHARACTER FOR CHARACTER, " +
  "because only the count and the word 'name' were interpolated while the row carried its portal ID " +
  "all along. Each note names its own row now, and the advice points at the control on that row " +
  "rather than at a drawer on another screen reached by search.";

  "-136 (QA-282, the triage -133 said was not finished): it is finished, and the honest answer is " +
  "SMALLER than the row feared. The scan took three versions and both earlier ones were wrong in " +
  "OPPOSITE directions. v1 required the setter to sit inside an onClick, found 2, and missed the one " +
  "example Umesh actually gave - attLinks is filled inside an async handler. v2 fixed that and then " +
  "over-reported, because it read a setter's argument with a regex that stops at the first ')': " +
  "setShowSources((s) => !s) came back as '(s', so three working toggles and an accordion looked " +
  "trapped. v3 balances the parentheses, and the count fell 19 -> 15 with nothing changed but the " +
  "measuring. A scan that misses the reported case proves nothing; one that invents four proves less " +
  "than nothing, because it turns a real complaint into noise. THE REMAINING 15 WERE READ, NOT " +
  "GUESSED, and none is a trapped panel: filter values on selects that go back to '' (fLoc x2, " +
  "sheet-watch source), a bare <a> (driveRoot), a ring className (selected), spans of text " +
  "(uploadNote, knobs, shortfallMsg), a value loaded from data rather than opened (invoice), a mode " +
  "flag read in an actions prop (legacy), form state and wizard steps (p/enrol, p/register, the tab " +
  "wizard) - and perCandidate, which is a DELIBERATE one-way switch: you do not un-start " +
  "per-candidate marking and go back to the legacy count. So of the 22 the corrected scan would have " +
  "flagged, THREE were real, and all three shipped in -133. The ceiling pin stays as a guard against " +
  "the next one rather than as a claim that 15 things are broken - proved by adding a trapped panel " +
  "and watching it fail at 16.";

  "-135 (QA-283, the half -134 left open and named as open): the 'Verified on SIDH' mark had a " +
  "field and two routes that accepted it, and no way for a human to click it - so it could be set " +
  "through the API and nowhere else, which is a capability rather than a feature. The control now " +
  "sits beside the SIDH actions that already exist, offered only on a candidate who HAS an open " +
  "eligibility question, and it asks for confirmation first because this is somebody asserting a " +
  "fact about a real student's paperwork. THE PART THAT MATTERS IS WHO GETS TO SAY WHO: the caller " +
  "may assert the FACT and never the provenance. sidh_docs_verified_by and _on are deliberately NOT " +
  "on either route's field whitelist, so a client cannot send them; the server stamps both from the " +
  "session inside beforeUpdate, which runs after pick() and before the assign, so they survive. A " +
  "mark whose 'who' the client can write is a field, not evidence. Clearing the mark clears the " +
  "signature too - an un-marked record must not keep a stale one. Pinned by attempting the forgery: " +
  "the test PATCHes a made-up user id and a 1999 date alongside the flag and asserts BOTH are " +
  "ignored.";

  "-134, both rows decided by Umesh rather than by me. QA-283: a student whose training is RUNNING " +
  "was still labelled 'Unverified - Education not recorded'. Eligibility is a question asked BEFORE " +
  "somebody joins - is this person allowed on a batch - and once they are ON one the enrolment has " +
  "answered it, so the chip was noise on every row of a live cohort. It stops at enrolment now. " +
  "'Not eligible' is NOT hidden: that is a live problem whenever it appears. The harder half is the " +
  "one Umesh named: for cohorts that ran before this ERP existed the documents were completed on the " +
  "government portal and CANNOT be re-marked here, so the label was not merely irrelevant, it was " +
  "unfixable by design. There is now a 'Verified on SIDH' mark that a PERSON sets, recorded with who " +
  "and when. Nothing derives it - 'the batch is running, so the documents must exist' is an " +
  "inference, and QA-085 is the rule that a thing we do not know stays unknown rather than becoming " +
  "a confident yes. On BOTH candidate doors, because a field the item route does not accept looks " +
  "saved and is gone on the next read. QA-284: -112 was right to collapse the readiness checklist " +
  "once a batch starts - it is a preparation record with nothing left to say - but NOTHING took its " +
  "place, so half the Overview of a running batch was empty white space on the screen whose whole " +
  "job is to answer 'what is happening with this batch'. The collapse was the fix; the hole was the " +
  "cost of it, and nobody looked at the screen afterwards. It now shows what the page already " +
  "computed and was not displaying - roster against target, days we logged, the portal's working " +
  "days, who is qualified - and carries the four actions Umesh named: attendance, daily log, roster, " +
  "certificates. They move between tabs that already exist; nothing is duplicated.";

  "-133. QA-286 first, because it is mine: -132's importer warning pushed a whole SENTENCE per row " +
  "with the trainer's NAME baked into it and then deduped with new Set() - and every row has a " +
  "different name, so every string was unique and the Set collapsed nothing. The dedup was real code " +
  "that could never fire, and the -132 manifest claimed it worked. One wrong spreadsheet column still " +
  "produced one paragraph per row: eight for the incident it was raised about, capped at 25. It now " +
  "groups by the (skill, near-match) PAIR - the thing that actually repeats - and carries the count " +
  "and the names alongside: '8 rows (A, B, C ...): skill X is the same words as Y'. The count is what " +
  "tells an operator this was a COLUMN rather than a typo. QA-282, Umesh 19/08: 'platform me aisi " +
  "bahut sari jagah hai, toh woh sab main kaise bataata rahoon?' - he is right that enumerating them " +
  "is not his job. His own example was exact: the attendance-links panel opened on a click and " +
  "setAttLinks(null) did not exist ANYWHERE in the file, so there was no close button because nothing " +
  "could clear the state. He asked for this on 15/08 and it was fixed for HealthBanner and " +
  "ShareLinkPanel; four days later the panels BESIDE them still had no way out - the sixth instance " +
  "of the shape this project keeps paying for. Three closed here: the attendance links, the feedback " +
  "links, and the created-login panel, which is the one that matters most because it shows a " +
  "TEMPORARY PASSWORD once and sat on screen until the operator navigated away. NINETEEN REMAIN and " +
  "the release does not pretend otherwise - each needs reading before it is called a defect or " +
  "ordinary layout, and that triage is the work. What ships is a CEILING pin so the count cannot go " +
  "up while it happens. The scan itself had to be corrected first: my first version required the " +
  "setter to sit inside an onClick and therefore missed attLinks, the one example he actually gave, " +
  "which is filled inside an async handler. A scan that misses the reported case proves nothing.";

  "-132 (QA-281): the trainer importer stored the skills column verbatim while THREE columns beside " +
  "it in the same for-loop each resolved against real records and reported what did not match - " +
  "pipeline_status through resolveStage, and both nomination fields through name lookups that push " +
  "onto stage_unmatched / centre_unmatched / role_unmatched. Only the job role was written without a " +
  "word said. That asymmetry has a measured cost: all eight trainers carrying 'Battery Repair System " +
  "Technician' were created at the SAME TIMESTAMP, 2026-08-17T08:04, so nobody typed them past a " +
  "suggestion box - one spreadsheet column was read once into nine Battery rows, eight one way and " +
  "one the other, and the correct spelling ended up on exactly ONE trainer. The importer now resolves " +
  "the column against the same recognised set the trainer form uses (the JobRole master UNION the " +
  "programmes' trainer_skill), and when a value does not match it NAMES THE NEAR MATCH: 'the same " +
  "words as the existing job role X in a different order'. Sorting the words is what catches a " +
  "re-ordering; a genuine misspelling still does not match and is reported as unknown WITHOUT " +
  "inventing a correction, because guessing at somebody's data is worse than saying we do not " +
  "recognise it. It warns and never blocks - that was -69's decision and -128 reaffirmed it, since a " +
  "picker over a master holding zero rows would refuse every real job role - but a warning that names " +
  "the row you meant is a different thing from one that says 'unrecognised', and it is the only " +
  "version that stops a second spelling being created. Warnings are deduped: one wrong column " +
  "produces the same sentence on every row it touched, and eight copies is noise.";

  "-131, both rows from the checker's retro sweep over the five bypassed releases. QA-277: enrol ONE " +
  "candidate over a batch's target and you are warned; enrol thirty and you were not. The warning " +
  "exists and is correct - addMemberChecked computes 'Roster is now 46 of target 45' and returns it " +
  "on the member - and the single-add door has always surfaced it. The bulk door populated its " +
  "warning field ONLY from the eligibility check, so the roster warning was computed on every row " +
  "and thrown away. That is the FOURTH instance of one shape in three days (QA-273 on this very " +
  "route, QA-274, QA-275): a fix correct on the door the row named and absent from the door beside " +
  "it. Both warnings are kept rather than one winning - over-target and not-eligible are different " +
  "facts about the same enrolment and an operator needs both. QA-278: a whole live batch, " +
  "BHA-ITI-RPLHSL-SPIT-01, reads 'No portal hours yet' for all 45 students - 28 of them because one " +
  "file's hours were written as decimals and were imported the day BEFORE -106 taught the parser to " +
  "read that shape. Shivam Yadav has 109.94 hours in the government's own file and the ERP says he " +
  "has none. The row concluded somebody must fetch the spreadsheet again, because the source file is " +
  "not retained. IT DOES NOT HAVE TO BE: GovtAttendanceRow stores total_hours_raw - the string " +
  "exactly as the portal wrote it - beside the parsed minutes, so those 28 rows are not missing " +
  "their data, they are carrying '26.6' and '73.99' in a column nobody re-read after the parser " +
  "learned the shape. scripts/reparse-govt-hours.mjs re-derives minutes from the stored raw values, " +
  "touching only the DERIVED column and never the portal's own record, leaving anything it still " +
  "cannot read as null and naming those rows (QA-085: a figure we do not understand must stay " +
  "unknown rather than become a confident zero). It carries a COPY of hhmmssToMinutes, which is " +
  "unavoidable - the real one imports @/models and no plain migration can reach it - so the copy is " +
  "guarded rather than hoped about: it self-tests against a fixed table and the wall runs that. " +
  "Proved by breaking it, twice: the first version of the table never exercised the 10,000-hour " +
  "sanity guard at all, and the pin stayed green while I broke it.";

  "-130: three doors the earlier sweeps missed, all found by the checker reading the DEPLOYED " +
  "source rather than the diff. QA-273: a walk-in could be enrolled one at a time but not in bulk. " +
  "-124 taught the single-add door that a candidate with NO centre adopts the batch's; the bulk " +
  "door was three files away and got neither half. Without the exemption String(undefined) never " +
  "equalled the batch id, so every walk-in was refused - and refused with 'belongs to another " +
  "centre', naming a centre the person does not have. Without the adoption even a SUCCESSFUL bulk " +
  "enrolment left the record unscoped, so the student sat on the roster invisible to the very centre " +
  "running their batch. Both halves fixed and both pinned, because fixing only the refusal would " +
  "have shipped the silent one. QA-274: the public trainer application built its phone as the LAST " +
  "TEN DIGITS of whatever was typed, so '99999999999999' became a valid ten-digit number - the exact " +
  "value -126 taught the candidate door to refuse with 400. It also carried its own email regex with " +
  "no TLD-length check. Both now use lib/validate, so an UNAUTHENTICATED door is no longer laxer " +
  "than the staff form behind it. QA-275: -126 put the nine Skill India fields on p/register and on " +
  "both internal routes and stopped there. p/enrol - the email/SMS-OTP walk-in link - is a different " +
  "link for the SAME job, so a student arriving through it was still chased later for exactly the " +
  "data those fields exist to stop chasing. All nine are on that form and in that route now, " +
  "explicitly listed rather than spread from the body, because it is an unauthenticated door. " +
  "THE PATTERN, which is the actual lesson: three times now a fix has been correct on the door the " +
  "row named and absent from the door beside it. -126 fixed one public intake of three. -124 fixed " +
  "one roster path of two. Each was verified against the door it named and passed. The checker's own " +
  "words on passing QA-261: 'I checked the door the row named and did not ask whether the product " +
  "had another one.' Every pin here is written on the QUESTION rather than the route.";

  "-129: the trainer data model, from Divya's 18/08 round. QA-268: the document type read 'CIPSA " +
  "Certificate'. CIPSA is not a credential - the trainer certification is CITS, Craft Instructor " +
  "Training Scheme - and the live row so labelled holds a file named CITS Certificate.pdf, which is " +
  "the product being corrected by the person using it. Renamed at the source, not papered over with " +
  "a label map, because this value is STORED: a display layer would leave the wrong string in the " +
  "database and in every export. That makes it a MIGRATION, and the second collection is the " +
  "expensive one: a Program whose mandatory_trainer_docs still said 'CIPSA Certificate' would demand " +
  "a document type the UI can no longer offer, and Rule T2 would refuse Documents Completed for that " +
  "programme's trainers FOREVER - a permanent stall out of a rename. scripts/migrate-cits-doctype.mjs " +
  "moves both collections, names the programmes that would have stalled and the files it touches, " +
  "refuses rather than merges if any trainer somehow holds both names, and is idempotent. QA-270: " +
  "'Home location' offered CENTRES, so it could not hold what its own name promises - and the centre " +
  "a trainer works at was already recorded, just below, as 'Can train at'. -125 had fixed only the " +
  "list COLUMN, making 'Basti - no centre here' readable without touching the control that produced " +
  "it. It is a town now, and an EVOLVING one per Umesh: the options are the home towns already " +
  "recorded, so typing a new one offers it to the next person and the master builds itself. No new " +
  "collection and no new endpoint - the page already fetches every trainer. What it deliberately " +
  "does NOT do is rewrite the 4 trainers whose home is still a centre reference: blank keeps what is " +
  "there, typing replaces it, and quietly converting somebody's record on an unrelated save is data " +
  "loss with a nice name. QA-269: the tabs read 'Certified 0' while trainers showed a green " +
  "Certified chip. Both were right - the tab is a TODAY-state (certified AND on no live batch), the " +
  "chip is the stored stage - but one word meaning two numbers on one screen is a contradiction to " +
  "anyone scanning it, and 'Certified 0' is the figure a manager quotes out loud. The LABEL now says " +
  "what the tab counts ('Free to assign'); the VALUE is untouched because it rides in the URL and " +
  "saved links must keep working, the same split -102 used for Closing/'Result Awaited'. QA-271: the " +
  "centre picker carried a selectable placeholder, 'yet to be identify'. Location was the ONE master " +
  "with no way to retire a row - Program, Room, Trainer, Scheme and JobRole all carry an active flag " +
  "and their pickers honour it, but the offerable() helper had only ever been handed programmes. " +
  "Location has the flag now, on BOTH routes (a field the item route does not accept looks saved and " +
  "is gone on the next read - the -116 lesson), and nine CREATION pickers filter through it while " +
  "the two list FILTERS and the centre switcher deliberately do not: you must still be able to look " +
  "at a retired centre's history and keep working on batches that live there. offerable() itself " +
  "existed three times, copy-pasted, each copy handed only programmes and one of them quietly " +
  "array-aware; there is one now, in lib/client, taking a scalar or an array. Retiring the junk row " +
  "and fixing the 'Govt ITI, Dudhi Sonbhadra' spelling are production data writes, prepared for " +
  "Umesh rather than run from here.";

  "-128 (QA-266, Divya 18/08): \"Move... ye move nahi ho raha hai\". Moving a trainer past " +
  "Shortlisted reported 'Saving...', reverted half a second later, saved nothing and said nothing. " +
  "NOTHING WAS SWALLOWED: the route answered 409 with a perfectly readable refusal, the page caught " +
  "it and called setErr - and rendered it in the PAGE-level banner, which the drawer's own " +
  "fixed inset-0 z-50 scrim paints straight over. A message the user cannot see is the same as no " +
  "message. And it was never one screen's bug: every drawer in this app piped its failures to a " +
  "page banner - 32 drawers across 11 files, including tabs and sub-drawers that are handed the " +
  "page's setError as a prop and so report UP into the thing covering them. Drawer has an error " +
  "slot now and all 32 pass it, the value travels beside the setter wherever setError was threaded, " +
  "and a wall pin fails if a drawer is ever added without one. Two more things the same screen was " +
  "getting wrong. The Move drawer never cleared the previous message before firing, which is why " +
  "the refusal read as an error that was already there rather than an answer to this click. And it " +
  "only REPORTED the one refusal it could have PREDICTED: Documents Completed needs a nomination, " +
  "which the page already knows, so the drawer now says so before the round trip and offers the " +
  "Set nomination control that fixes it - the control was on the same page all along, behind the " +
  "drawer's own scrim. QA-272: the refusal Divya photographed read 'Rule T3: say which centre and " +
  "job role...'. -111 built plain() precisely so nobody reads 'Rule 45' - but every pattern in it, " +
  "and in all three wall detectors, demanded a DIGIT after the prefix. The trainer pipeline numbers " +
  "its rules T2..T8, a letter then a digit, so seven refusals sailed through and the wall was blind " +
  "for the identical reason. Widened to T?, which then exposed two the strippers could never have " +
  "saved: a message with the code mid-sentence, and one written directly into JSX, where plain() " +
  "has no reach at all. QA-267: the amber 'this trainer will not appear on the Preparation board' " +
  "warning is a LIE THE PRODUCT TELLS ABOUT ITSELF. Checked every reader before touching it - the " +
  "Preparation board, Open Positions, the location role counts and the batch trainer dropdown all " +
  "key off nominated_for_location + nominated_for_program; the word skills appears in no query, " +
  "aggregation or filter anywhere in src/lib or src/app/api. The string matching was removed in " +
  "QA-133/134 on 15/08, deliberately, because an exact match had hidden a certified trainer over a " +
  "two-word difference - and this warning was never retired. So the transposed job-role string is " +
  "NOT why those trainers are missing; an unset nomination is, which is the same blank that refuses " +
  "the Move. The warning says what is true of the field and no more. No picker was built: the " +
  "job-roles master holds ZERO rows (QA-143), so a picker would offer four options and block every " +
  "real job role - that is data entry, not a build.";

  "-127 (QA-180): a TRAINER is not a candidate for assessment. Every government attendance export " +
  "carries the centre's own trainers alongside its students - the live Attendance_Till 16th Aug " +
  "file is 37 Trainee rows and one Trainer, Manish himself at 53:48:25 hrs - and the qualification " +
  "grid handed every one of them a student verdict. His own row read 'Not eligible' on -106 and " +
  "'Not enrolled yet' after -109. Both are category errors, and the first matters most because " +
  "'not eligible' is exactly the filter used to build the list of students to chase: it handed him " +
  "his own trainer. -109 had already written the right answer, but behind a no-bar branch - and the " +
  "importer stamps the import's batch onto EVERY row including trainers', so a batch-scoped upload " +
  "(how a centre actually uploads) always supplied a bar and always skipped it. That branch was " +
  "dead code for the entire real-world path. The gate now runs FIRST and reads the EXPORT's own " +
  "type column rather than whether the ERP happened to match a trainer record, so a trainer the ERP " +
  "has never heard of is still not assessed. Trainers get their own count, so the buckets still add " +
  "up to the row count and the strip stops overstating how many students need chasing. Measured " +
  "before it was written: the old fixture committed an import with NO batch, so it never reproduced " +
  "the bug at all - the pin had to be moved onto the production shape first. QA-265, found while " +
  "writing this very note: see the comment above - the note itself was truncated to one line. " +
  "-126: Shivshakti's 18 Aug round, and it is not about the fields being wrong - he says twice that " +
  "they are right. S18-01: the government block shipped in -116 as a COLLAPSED section, so filling a " +
  "candidate took two passes; it is inline now, same fields, same grid, no lid. S18-03: 'ye dono " +
  "option hata do' - Address type and Differently abled are gone from the form and from BOTH " +
  "candidate route whitelists. Worth remembering why they existed: he named EIGHT fields out loud " +
  "and I read three more off the portal screenshot and added them; his spoken request stands, my " +
  "inference did not. The model columns stay - measured first, 0 of 206 candidates carry any portal " +
  "field, and dropping a column is the one change that cannot be undone. S18-02: the self-registration " +
  "link form never got any of this. SS-01 landed on the internal form and the two internal routes and " +
  "never touched the public page, so a candidate who self-registered still had to be chased for " +
  "exactly the data those fields exist to stop chasing. All nine are on it now, all optional - the " +
  "person filling it is a student on a phone from a WhatsApp link, and a long required form is a form " +
  "they abandon. S18-04 turned out to be the SAME fix: that page was the one intake path still " +
  "validating with native `required`, which is why a missed Program produced the browser's own bubble " +
  "in the browser's words. It now uses lib/validate like every other path and says what is missing " +
  "itself - which also ended a real divergence, since the route behind it re-implemented phone " +
  "validation as length >= 10 while the rest of the product used canonicalPhone. " +
  "-125: VM-03, and the measurement changed what the fix should be. The video pass flagged the " +
  "trainers HOME LOCATION column as inconsistent - full centre records beside bare town names like " +
  "Banda and Basti - and the row asked for a data audit. Measured on live first: 22 trainers, 4 " +
  "linked to a real centre, 18 carrying free text - and those 18 are DISTRICTS (Ballia, Ghazipur, " +
  "Basti, Azamgarh, Begusarai...), sixteen of which name places where we have NO centre at all. That " +
  "is not dirty data. It is home_location_other doing exactly the job it exists for, and the column " +
  "was rendering two different KINDS of fact identically, which is what made it look wrong. So the " +
  "column now names the kind: a linked centre reads plainly, a district reads in muted text with " +
  "'no centre here' beside it and an explanation on hover. No data is rewritten - auditing honest " +
  "data into a shape it does not have is how real information gets destroyed. Two of the eighteen DO " +
  "name a place where a centre exists, and those are now visibly the odd ones out, which is the only " +
  "part a human should act on. " +
  "-124: M4-04, the last buildable row on Umesh's sheet. Manish: 'ye location nahi hogi, user ka koi " +
  "bhi location ho sakta hai - yahan pe ye location mat dikhao.' Forcing a centre when a walk-in is " +
  "entered either invents a fact or turns the person away. I had been calling this its own unit " +
  "because it touches Rule 38 scoping, and it does - so the centre is not removed, it is DECIDED BY " +
  "THE FIRST REAL EVENT. There was already a precedent one line away: a programme-less candidate " +
  "adopts the batch's programme when enrolled. A location-less one now adopts its centre the same " +
  "way, audited by name because that is the moment the record becomes visible to that centre's " +
  "staff. Three things deliberately unchanged: a candidate who belongs to ANOTHER centre is still " +
  "refused (Manish's own rule from 13/08); a SCOPED user must still name their own centre, because " +
  "QA-125's reasoning holds - they would otherwise create a person their own list can never show " +
  "them; and unplaced candidates are invisible to scoped users until adoption, which is what " +
  "belonging to no centre means. The form keeps the field, since most entries do know the centre, " +
  "but the blank option now reads 'Not tied to a centre yet (walk-in)' rather than looking like an " +
  "unfinished form. " +
  "-123: QA-157, the half that was still real. Two of the three bypasses that row named are already " +
  "gone - HEIC converts in the browser since -87, and uploadClosureFile went through the shared " +
  "helper - so I swept every upload path instead of assuming: the only one still posting whole files " +
  "was the BULK certificate upload, which is the one Manish actually uses. It built its own FormData " +
  "and sent the files untouched, while the single-candidate path beside it has compressed since day " +
  "one. A scanned certificate is exactly the large image compression exists for, and the storage " +
  "arithmetic on QA-104/QA-145 assumes about 2 MB a photo. It compresses now, still BEST-EFFORT - " +
  "compressImage returns the original on any decode failure, because an upload must not fail - and " +
  "the result is REPORTED rather than silent, which was the other half of the complaint. The file " +
  "NAME is load-bearing and is preserved exactly: the -108 matcher reads CAN_12345 out of it, so a " +
  "compressed blob is re-wrapped under the same name and a changed extension can never break the " +
  "matching the preview depends on. " +
  "-122: QA-093 - the number that decides who may sit an assessment is two assumptions stacked on " +
  "each other, and only one screen ever said so. Measured on live: NONE of the five programmes " +
  "carries QP hours. So DST-01's bar of 60 hours is built as duration_days 15 x 8 hours a day = 120, " +
  "then x 50 percent from Defaults. Neither number came from the scheme. The govt-attendance screen " +
  "has disclosed this since -102 to the person READING a verdict; what was missing was telling the " +
  "person who can FIX it, on the screen where the field lives. Admin > Programs now carries a QP " +
  "hours column that reads 'not set -> assuming Nh' in amber with the full derivation on hover, and " +
  "the note under the input says which of the two states you are in. NO HOURS ARE INVENTED - " +
  "inventing them is precisely the failure this row is about; the fix is to make the assumption " +
  "visible to the one person who can replace it with the scheme's real figure. Caught while writing " +
  "it: my first attempt put that sentence inside a JSX COMMENT, where no user would ever see it - " +
  "the static copy check passes comments, so nothing would have failed. " +
  "-121: QA-260. The checker FAILED -119 for the right reason: its release note claimed a behaviour " +
  "the code did not have. The note said a trainer with no email would be recorded in MailLog as " +
  "'skipped: no valid recipient address', so 'did it go?' stays answerable per trainer. On live it " +
  "recorded nothing at all - the path returned early before any log. That is QA-250 one screen over: " +
  "-109 found MailLog.to is required, so an empty address threw inside a swallowed catch, and the " +
  "one case where the answer was not recorded was the case where the mail certainly had not gone. " +
  "The fix was described then as covering all nine send sites; the trainer path added in -119 was " +
  "the tenth and did not carry it. THE CLAIM WAS THE RIGHT BEHAVIOUR, so the code moved rather than " +
  "the note: sendMail is now called either way and records the skip itself. My own wall pin passed " +
  "for the wrong reason - it accepted 'no row at all' as success and could never have caught this - " +
  "so it now REQUIRES the row and requires it to name the missing address. The checker also warned " +
  "that /api/test-email caps its log at 20 rows, so any count-based check can never move; the pin " +
  "reads rows, not counts. " +
  "-120: M4-14, the chain Manish did not just describe but TYPED on screen - the data half of it. " +
  "His list: mock test / formulation test date, who all are APPEARING, who all are QUALIFYING, a " +
  "provision for the assessment date, a tentative result date, how many passed and failed, the " +
  "reason for a fail, a certificate distribution date, the certificate number, upload to the SIDH " +
  "portal, and raise the invoice for all passed - plus the roll number near the top. Read it and " +
  "almost every noun is a DATE or a LIST; the only thing still owed is his mock-test STATUS wording. " +
  "So the dates and the lists are built and NO status enum is invented: mock test date, result " +
  "expected (tentative), certificate distribution date and uploaded-to-SIDH date on the closure; " +
  "appeared and qualified as TWO separate per-candidate facts rather than one flag, because the gap " +
  "between them is exactly what a centre acts on before the real assessment; a note carrying WHY " +
  "someone did not qualify, which is M4-17 applied to the mock test; and the roll number per " +
  "candidate, distinct from the certificate number and from the portal id. Everything is optional " +
  "and gates nothing - a batch that never ran a mock test is untouched - and the wall pins both that " +
  "the fields survive a round trip (the -116 lesson: a field a route does not accept looks saved and " +
  "is gone on the next read) and that marking the real result does not wipe them. Already existing " +
  "and deliberately not rebuilt: the assessment date, pass/fail counts, the fail reason (Rule 44), " +
  "the certificate number (Rule 46), the file, and the invoice ladder (Rule 36). " +
  "-119: two of Manish's rows that were sitting done-in-diagnosis and not-done-in-code. M4-15, the " +
  "assessor name: I established on 18/08 that NO rule requires it - it never blocked closure, the " +
  "confusion was a bare 'Assessor name' placeholder reading as mandatory - then wrote 'rides the " +
  "next release' and let four releases go past without the two words. It now reads 'Assessor name " +
  "(optional)' and says on hover that the assessment body appoints the assessor, so a centre often " +
  "never learns the name and closure proceeds regardless. M4-16, Add Trainer: the candidate welcome " +
  "mail shipped in -109 after Umesh found nine mail paths existed and none was the one an admin " +
  "actually uses; Manish asked for the same on the trainer screen and it is a separate screen with a " +
  "separate mailer, which is why the sheet calls it separate work. Same discipline as the candidate " +
  "path: fire-and-forget so creating a trainer never fails on mail, and a trainer with no email is " +
  "not an error - MailLog records 'skipped: no valid recipient address' rather than pretending. No " +
  "SMS arm: that needs its own approved DLT template, and inventing one would be a send that cannot " +
  "happen. Pinned on the MailLog row, because that is the only thing that answers 'did it go?' " +
  "months later. " +
  "-118: the measurement that corrected -117. -117 pre-assigned the room when a centre had exactly " +
  "one; then I measured production and of 21 centres ZERO have exactly one room and EIGHTEEN have " +
  "none at all - so that rule fires for nobody today. Manish's complaint was mostly not about " +
  "nothing being pre-selected: for most centres the dropdown is EMPTY, which is the same thing " +
  "QA-147 found on the batch page (CHI-ITI simply had no rooms). An empty dropdown that reads " +
  "'- assign later -' looks like a choice is being offered. It is not. The New Batch form now says " +
  "the centre has no rooms, disables the control, explains that readiness cannot pass without one, " +
  "and links to the centre's Trainers and Infra tab where a room takes a name and a type - the same " +
  "way out the batch page has offered since QA-147, which the form it starts from had never caught " +
  "up with. With several rooms it says how many and warns that two batches in one room on the same " +
  "days is refused on save. The -117 pre-assignment stays: it is right the day a centre has one room. " +
  "-117: M4-09, the last buildable half of Manish's New Batch complaints. 'yahan pe kuch aata nahi hai, " +
  "abhi bhi assign nahi karta hoon - to maan ke chalo room one hi hoga': the room dropdown was populated and " +
  "nothing was ever chosen, so every batch was created with no room and the readiness check then " +
  "failed on a room that was sitting right there. When the centre has exactly ONE room that suits " +
  "the programme it is now taken automatically and stays editable; with SEVERAL it deliberately " +
  "stays unchosen, because guessing between real rooms is how two batches quietly land in the same " +
  "room on the same days (Rule 13). And 'target size default 45 leke chalo': the number belongs to the " +
  "PROGRAMME - a 45-seat course and a 30-seat course both exist - so the form still reads it from " +
  "there; what changed is the fallback and the new-programme default, both 45 now, plus a line " +
  "under the field naming the programme's own figure when it differs. Programmes already storing 30 " +
  "keep 30 until someone edits them: silently rewriting five live programmes is a data decision, " +
  "not a UI change. " +
  "-116: the button where the press actually happens, and four sheet rows I had been treating as " +
  "blocked. Umesh, 18/08: 'manish sir mark complete karenge but complete button show hona chahiye " +
  "right, and andar wala complete button kaam nahi kar raha na.' Both halves were true. Manish IS " +
  "an Admin, so -113's door was visible to him - but it sits on the OVERVIEW tab, while the button " +
  "he presses is inside the CLOSURE tab, and that one refused with an error banner far above where " +
  "he was looking. From his seat it did nothing at all. So: the two Closure buttons now know their " +
  "own rule instead of bouncing off it (disabled, naming the count and who is blocking them - the " +
  "pattern QA-004 established), and the Admin door is offered ON THAT TAB, only when the ordinary " +
  "buttons cannot fire. Then four rows from Umesh's issue sheet I had been holding for " +
  "confirmation, built to exactly what the sheet itself states: M4-06 Source becomes a list " +
  "(Mobiliser, Campaign, Referral, Franchisee, Walk-in, Government portal) that still accepts " +
  "anything typed, because the sheet flags the wording as unreliable and a closed enum would freeze " +
  "a guess into the data model; M4-10 time slots get preset buttons that FILL the inputs and leave " +
  "them editable ('time slot hum change kar sakte hain'), offering only the three slots the sheet " +
  "marks reliable; SS-01 adds all eleven government-portal fields Shivshakti showed - the eight he " +
  "named plus the three the video pass read off the portal screen - optional, collapsed, and pinned " +
  "to store and read back. The portal's Education and Employment section was never opened on " +
  "screen, so its fields stay unknown rather than invented. " +
  "-115: three the checker's sweep raised, none of them glamorous. QA-218: /api/public/version has " +
  "been reporting evidence_storage 'drive' on every deploy while production actually runs on GCS " +
  "via Workload Identity Federation - the label was hardcoded to 'configured at all'. That endpoint " +
  "exists to be trusted from outside, so it now names the real backend. QA-223 (Manish M4-08, 'ye " +
  "trainer required - aise click kara to yahan pe koi field hai hi nahi'): the Locations table's " +
  "TRAINER REQUIRED cell landed on a generic Overview with nothing to type into. The field always " +
  "existed on the centre's Capacity and Target tab - but the tab lived in local state, so nothing " +
  "could link INTO it. ?tab= now works on the location page and the cell opens the right tab, " +
  "reading 'set' when the number has never been entered. QA-239, and this is the interesting one: " +
  "the checker probed plain() directly and found three edges - a bare 'DEC-6' or 'QA-142' " +
  "mid-sentence passed through untouched, a bare 'Rule 27' mid-sentence left a hole in the " +
  "sentence, and the R-alternative ate legitimate parentheticals ('Room (R-4)' became 'Room'). Two " +
  "are fixed in the function. The third is fixed in the GUARD instead: no regex is going to repair " +
  "English, so check-user-copy.mjs stopped skipping thrown messages and now fails the wall unless " +
  "the code sits in a shape plain() strips cleanly - leading, bracketed or trailing. Proved by " +
  "planting both bad shapes and watching the suite go red. All 61 existing messages already " +
  "comply. " +
  "-114: QA-238, raised by the checker against LIVE -112 and worth saying plainly: every one of " +
  "DST-01's eight Issued certificates carries NO certificate NUMBER, and the screen said '8 already " +
  "have one' with nothing hinting that not one of them can be invoiced against. The file settles the " +
  "candidate's STATUS; the number is what invoicing and audits quote, and it arrives later from the " +
  "awarding body. So the count of Issued-without-a-number now sits beside the count of Issued, with " +
  "the sentence explaining where to add it. One derived figure, no rule touched. " +
  "-113: the Admin can finish a batch. Umesh, 18/08, after -112 shipped: 'admin ke paas mark " +
  "completed ka button aaye, aur wo press kar paye - jaise abhi wala press bhi nahi ho raha na.' " +
  "He is right, and -112 could not have fixed it: the buttons refuse until the ROWS allow it - " +
  "Rule 43 wants every student marked, Rule 46 wants every pass settled - and on DST-01 that is " +
  "26 students nobody marked and one pass with no certificate. Real missing facts, and the rules " +
  "are right to hold. But a batch that ended on site months ago has to be closable. So the Admin " +
  "gets the door this codebase already uses for exactly this problem (Rule 19: force-close by an " +
  "Admin, with a reason): it writes the HONEST default for each outstanding row - no result means " +
  "ABSENT, a pass with no certificate means NOT ISSUED - every row audited by name under one " +
  "typed reason, and only then completes. No rule is weakened and no figure is invented; the " +
  "screen lists exactly what it will settle, with the names, BEFORE it is pressed. Because one " +
  "press can now finish a batch, one press can also put it back: an Admin REOPEN door " +
  "(Completed to Result Awaited, reason required, audited) that also clears the end date, so " +
  "attendance is not refused for days after an end that no longer applies. DEC-6 is not " +
  "weakened - the freeze still holds against everyone and everything else; it is now liftable by " +
  "the one role that could always force a close. Also fixed, found by measuring live DST-01 " +
  "minutes after -112 deployed: the closure summarised the rows BEFORE settling them, so eight " +
  "certificates read Issued while the closure still said 'certificates issued: 0 derived' - the " +
  "settle now runs first. On DST-01, -112 already took the certification blocking list from 9 to " +
  "1. " +
  "-112: the batch that would not complete, and the trainer link -111 dropped. TWO THINGS. (1) A " +
  "REGRESSION I shipped in -111: the Log-today attendance strip on Home was nested inside an " +
  "Admin-only block, so the TRAINER - the person it exists for - had no path to today's log at " +
  "all. The strip now stands on its own; a new wall suite (check-home-structure) pins its " +
  "position, and it fails on the -111 file, which is what the -111 wall could not do because the " +
  "old pin asserted API JSON rather than the rendered page. (2) QA-219 / Manish 17/08 (M4-01, " +
  "M4-03, M4-07, VM-01, VM-02): AVP-GURU-RPLAVP-DST-01 carried 9 passes and 8 certificate files " +
  "and still read Active with Mark Completed doing nothing. Nothing was broken - attaching a " +
  "FILE never advanced Rule 46's status ladder, and the two closure halves plus the batch " +
  "transition were three separate hand presses that each refused until the one before it was " +
  "ticked. Now the file IS the certificate (a Pending row with a file settles to Issued, " +
  "including rows attached before this release), every roster row final derives assessment " +
  "Completed, and every pass settled derives certification Completed. Derivation states FACTS " +
  "about the rows and never moves the batch: the batch ladder is one-way (no Closing to Active) " +
  "and Completed is the DEC-6 freeze with no admin override, so a derived transition could not " +
  "be walked back the way a derived sign-off can - un-mark a student and the sign-off returns to " +
  "Pending by itself. Both buttons stay human and now succeed on the FIRST click instead of " +
  "bouncing off Rule 18, and the Complete button says it will freeze the figures. A human tick " +
  "still owns the status from then on, and a human sign-off still blocks un-marking - only the " +
  "derived one does not, because nothing was reported. Three guards came out of the wall rather " +
  "than review: a REJECTED certificate is never revived by the settle (Pending only); removing a " +
  "file that was the only evidence puts the row back to Pending so the result can still be " +
  "corrected; and with a certificate attached the result can no longer be flipped out from " +
  "under it (Rule 45 always said so - it just never fired while the status stayed Pending). " +
  "The readiness checklist collapses once a batch is running (M4-07). " +
  "-111: what the user actually sees - five things Umesh named on 18/08 after using the ERP, all " +
  "measured on production in a real browser before a line changed. (1) 'Rule this, rule that - " +
  "aisa koi rule hai nahi.' Our ledger names (Rule 45, DEC-6, QA-142) were on 28 screen strings " +
  "and 52 API refusals. They are gone from every screen: plain() in lib/user-copy strips them at " +
  "the two chokepoints (apiHandler for every server error, ErrorBanner for the client), the source " +
  "strings were rewritten to what-happened-plus-what-to-do, and a static wall check " +
  "(scripts/check-user-copy.mjs) plus a passive scan of every 4xx the wall sees keep it that way. " +
  "The rules themselves are untouched; only the words. (2) Text-heavy: the Closure two-job banner " +
  "is one line with a ?, the attendance note rides on the bar chip, the certificate hint is eight " +
  "words. (3) The Home page had my own -102 Today section ABOVE the KPI cards, pushing them below " +
  "the fold, and nothing below had a height cap (2,041px, three screens). Cards are first again; " +
  "Today is a compact strip under them; every queue is a five-row box with its own scroll and a " +
  "View all link (Section maxRows, one place). (4) Sync: the watch cadence goes to once a day; a " +
  "REAL bug fixed - all three SheetChange/WorkbookChange creation sites deduped against OPEN rows " +
  "only, so a change the user had Ignored or Actioned was recreated by the next tick (the " +
  "'acknowledge kiya, wapas aa gaya'); a decision already taken now suppresses re-creation. The 37 " +
  "Open rows from the 14/08 first-sync are archived (Ignored, with a note), not deleted; the Sheet " +
  "Sync tabs each show their own open count so a stale pile can never hide behind the badge total. " +
  "(5) The certificate-upload report stayed on screen forever; there was no notice component at " +
  "all. Notice: cross always, success/info leave by themselves in 15s (progress bar, hover pauses), " +
  "errors never auto-hide. Used for the certificate report (refused lines stay) and portal-ID link. " +
  "-110: SMS. EnableX carries SMS (and later WhatsApp); email stays on SES - Umesh's scope. The " +
  "portal was explored end to end before a line was written: the credential in the repo's parent " +
  "was a portal LOGIN, not an API key; the account holds SMS project VIDYSEA_SMS_ENABLE_X, sender " +
  "VIDYSE (fulfilled), an ACTIVE campaign, and exactly ONE approved DLT template - the OTP one, " +
  "888579131 - whose wording differs from the OTP screenshot in circulation, so building to that " +
  "screenshot would have been rejected by the gateway on every send. lib/sms.ts is the twin of " +
  "lib/mailer.ts: env-only credentials from the app's own directory, never throws, every outcome " +
  "lands in the ONE MailLog with channel sms, and suppression is STRUCTURAL first (a non-production " +
  "DB or localhost auth means off, flag or no flag) with SMS_DISABLED as the MAIL_DISABLED twin - " +
  "so no wall run can text one of 167 real students. The template is data, rendered by " +
  "substitution into the approved text; a purpose with no configured template ID records skipped " +
  "and sends nothing, so QA-189/190's messages ship switched off until each is approved on DLT. " +
  "The public enrolment form gains a mobile-number path: the same hardened 6-digit challenge over " +
  "SMS, with three gates the email flow never needed because a code now costs money - a per-phone " +
  "cap independent of IP, a resend cooldown, and a global daily cap that raises a Notification to " +
  "Admin/Ops rather than stopping quietly. The verified number becomes the phone of record, exactly " +
  "as the verified address does on the email path. The first real SMS is a person's decision, not " +
  "a build step. " +
  "-109: two things Umesh caught. (1) 'Not eligible' was being said about students it was not " +
  "true of. Measured on production: BHA-SPIT-02 read it for all 31 students THREE DAYS into a " +
  "fifteen-day course; BHA-SPIT-01 for all 45 purely because that file's decimal hours never " +
  "parsed; CHI-DST-03 for all 45 with no import at all; on DST-01, 20 of 29 simply were not in the " +
  "import. A missing-data state and an unfinished course were both rendering as a negative verdict " +
  "about a real student, on the screen where certificates get decided. His answer shaped the fix: " +
  "the verdict belongs to the candidate JOURNEY - documents, registration, portal registration, " +
  "batch assigned, enrolled - so a student who has not finished enrolling gets no verdict at all. " +
  "One shared eligibilityVerdict now decides, with two gates: the journey gate, and a time gate - " +
  "below the bar while the course RUNS is progress ('42 of 60 hrs so far'), no imported hours is " +
  "'no portal hours yet', and 'Not eligible' waits until the course is actually over. The batch " +
  "Attendance tab, the Closure cards and the portal import grid all read that one function, and " +
  "each screen now reports the split - qualified / still short / no hours / not eligible - instead " +
  "of one lumped bucket. `qualified` keeps its old meaning so nothing else moved. " +
  "(2) A student registered from INSIDE the ERP got no mail. There were nine send sites and none " +
  "of them was POST /api/candidates - every registration mail lived on the public self-registration " +
  "paths, so the moment was simply never built; SES was live and sending all along. It sends now, " +
  "fire-and-forget so registration never fails on mail, and a phone-only student is recorded as a " +
  "skip WITH its reason rather than silently nothing - 'mail gaya ki nahi' is answerable per " +
  "candidate either way. The SMS fallback Umesh asked for needs a provider and its credentials, so " +
  "it is raised for him rather than half-built. " +
  "-108: certificate upload. The reason none of Manish's eight files would attach was not the " +
  "files - every one was named correctly - but that NOT ONE of the 39 roster candidates carried a " +
  "portal ID, and that field is the only key the matcher joins on. So the lookup was empty, every " +
  "file had to fail, and the screen blamed the file. The mapping was never missing either: the " +
  "portal import had already matched all 24 rows to those candidates BY NAME and stored each CAN " +
  "id - the importer just never wrote it back. It does now, on unambiguous matches only and never " +
  "over an existing id, plus a one-click Link portal IDs for everything imported before, so " +
  "nobody re-uploads a file they already imported. Bulk upload is preview-first: every file is " +
  "listed with the candidate it is going to and any of them can be changed BEFORE anything is " +
  "written, which is what makes a wrong auto-match fixable instead of silently committed; " +
  "unmapped files are discarded, an abandoned preview is cleaned up by the next one, and a url " +
  "this batch never staged cannot be attached. Each candidate card also takes a certificate " +
  "directly - no file name, no ID. And the screen now says everything up front: how many of the " +
  "roster carry a portal ID, who can take a certificate today and who cannot in plain words, this " +
  "batch's own expected file names to copy, and when a file cannot be matched it says the roster " +
  "has no IDs rather than blaming the file. Rule 45 still stands, shown in the preview and " +
  "enforced on the write, with a Mark Pass button beside it. " +
  "-107: the trainer dashboard gets the government-sheet upload - and the reason it was missing " +
  "was a DEAD TOGGLE, not an absent feature. The importer API has always gated on the " +
  "attendance.govt right, but every screen gated on the ROLE, so granting a trainer that right " +
  "changed nothing anywhere: Anuj Kumar carries it on production and never saw a door. All four " +
  "gates now read the right - the sidebar, the batch Attendance tab, the Daily Execution history " +
  "and the Home Today row - and Trainer joins the route ceiling so the grant can actually reach a " +
  "screen. It stays OFF for the Trainer role by default, so the trainers who only mark daily logs " +
  "see nothing new; a trainer Umesh grants it to gets the upload on their own dashboard. Pinned " +
  "both ways: without the right the API refuses (403), with it the importer opens, and revoking " +
  "closes it again. " +
  "-106: the portal ships the hours column in TWO shapes and we only read one. Found by smoking " +
  "the new qualification column against REAL production imports instead of fixtures: the live " +
  "Attendance Report 06-08-2026 on Bhadohi SPIT-01 carries hours as decimals (26.6, 73.99, " +
  "109.94), not hh:mm:ss, so all 28 matched rows stored null minutes and the whole batch read " +
  "no hours - nobody on a live batch could be judged qualified, including students well past the " +
  "60-hour bar. Decimal hours are read now, in the one function the whole app converts this " +
  "figure with, and deliberately strictly: anything that is not a duration or a plain number " +
  "still returns null rather than becoming a silent hour count. The same file is also missing a " +
  "days-present column we recognise, so the importer now REPORTS which expected columns a file " +
  "does not carry, and warns before committing when no row produced an hour figure at all - a " +
  "blank column is explained instead of looking like missing data. " +
  "-105: two more places the batch status was still printing the raw enum, both found in the " +
  "browser rather than by grep: the green running banner on a batch Overview said 'Closing' two " +
  "lines under a header chip that said 'Result Awaited', and the batches-list search index only " +
  "matched the enum, so typing what the screen shows found nothing. The banner uses the same " +
  "label map now, and the list is searchable by BOTH words - the client types 'Result Awaited', " +
  "an engineer reading an audit row types 'Closing'. " +
  "-104: found by driving the -102 resolve drawer in a real browser, not by reading code. Two " +
  "same-name candidates carrying no portal ID rendered as two IDENTICAL option rows, so the one " +
  "screen whose entire job is 'pick the right one' gave the operator nothing to pick on - the " +
  "exact case it was built for (Manish's two Sachins). Each option now carries the phone, which " +
  "is unique per candidate, plus the enrolment date and enrollment status, which is how a centre " +
  "register is actually ordered. " +
  "-103: a candidate can be UN-MARKED. Found by running the -102 cleanup on production: the new " +
  "member-removal door correctly refused two test roster rows because each carried a Pass result, " +
  "and nothing could remove a CandidateResult - only PATCH it to another value. A row created on " +
  "the wrong candidate was permanent, and because `legacy` is decided by 'zero result rows', one " +
  "accidental row flipped a batch to per-candidate marking forever and its closure figures then " +
  "derived from it. DELETE /api/results/<id> un-marks: reason required, refused on a Completed or " +
  "Cancelled batch (DEC-6), refused once assessment or certification has been signed off, refused " +
  "while a certificate file is attached (remove that first, so no object is orphaned), and audited " +
  "with the whole row including the attempt count. With the last row gone the batch returns to " +
  "batch-level figures, and the -102 member door finally lets go. " +
  "-102: the six things that got in Manish's way during the 17/08 walkthrough. A trainer had to " +
  "hunt four clicks for the one thing they sign in to do, so Home now opens with 'log your " +
  "today's candidate attendance' per running batch (and the portal-import door for Admin/Ops) - " +
  "Rule 33's queue could not serve this because it reports the PREVIOUS day. Daily Execution used " +
  "to open blank on a day that was already logged, so adding a second photo at 2pm meant " +
  "re-ticking all 45 students: it now reads the day it points at, arrives pre-checked, and Save " +
  "updates that day through the same audited Rule 27 door while media APPENDS. The bulk grid no " +
  "longer opens onto a dead range - it starts at the earliest unlogged day, says how many are " +
  "open, and names the reason each date was left out instead of a bare 'no open days in this " +
  "range'. The batches list leads with Status on every screen size and shows the readiness chip " +
  "only while a batch is still being prepared, so a running batch stops crying Red over logs " +
  "nobody has entered yet. The government-attendance grid regained the QUALIFICATION column - " +
  "Qualified at or above the hours bar, Not eligible below it, and honestly unanswered when the " +
  "portal sent no hours - reusing the batch tab's own bar and verdict so the two screens cannot " +
  "disagree. And an Ambiguous row is finally a door rather than a dead end: it opens onto the " +
  "portal row as received, the importer's reason for not guessing, and the candidates that " +
  "collided, so the operator can record the answer they already have as an audited manual match. " +
  "With them: a roster row enrolled by mistake can be removed (Admin only, reason required, " +
  "refused outright once it carries a result, attendance or a matched portal row), which also " +
  "puts the candidate back in the planner's pool; and 'Closing' is worded 'Result Awaited' " +
  "everywhere while the stored enum stays 'Closing'.";

// What the public build-marker publishes is RELEASE_NOTE_CURRENT; RELEASE_NOTE stays the whole
// story for anything that wants it (and for the reader of this file).
export const RELEASE_NOTE = RELEASE_NOTE_CURRENT + " " + RELEASE_NOTE_ARCHIVE;
