// Eval: Trainers list + detail (the SCREENS, not the pipeline state machine — that lives in
// e2e-trainer-pipeline.mjs). Before 2026-08-13 this surface had ~6 assertions, all masking.
import { ok, req, login, adminLogin, finish, stamp, phone, BASE } from "./e2e-lib.mjs";

const admin = await adminLogin();
const ADMIN_PW = process.env.ADMIN_PASSWORD;
const s = stamp("ET");

const loc = (await req(admin, "POST", "/api/locations", { code: "L" + s, name: "TEST-EvalTr Loc " + s, approval_status: "Approved", city: "Basti" }, 201)).data.item;
const loc2 = (await req(admin, "POST", "/api/locations", { code: "M" + s, name: "TEST-EvalTr Loc2 " + s, approval_status: "Approved", city: "Deoria" }, 201)).data.item;

// three trainers in three different stages, plus a searchable name/phone
const p1 = phone("91"), p2 = phone("92"), p3 = phone("93");
const t1 = (await req(admin, "POST", "/api/trainers", { name: "TEST-ET Applied " + s, phone: p1, skills: ["ETSkill" + s] }, 201)).data.item;
const t2 = (await req(admin, "POST", "/api/trainers", { name: "TEST-ET Moving " + s, phone: p2, skills: ["ETSkill" + s] }, 201)).data.item;
const t3 = (await req(admin, "POST", "/api/trainers", { name: "TEST-ET Unique" + s, phone: p3, skills: ["ETSkill" + s] }, 201)).data.item;

// [best] search finds by name AND by phone (the two things the team actually types).
const byName = (await req(admin, "GET", `/api/trainers?q=${encodeURIComponent("TEST-ET Unique" + s)}&limit=10`, undefined, 200)).data.items ?? [];
ok("[best] search by name finds exactly the trainer", byName.length === 1 && byName[0]._id === t3._id, `${byName.length} hits`);
const byPhone = (await req(admin, "GET", `/api/trainers?q=${p3}&limit=10`, undefined, 200)).data.items ?? [];
ok("[best] search by phone finds the same trainer", byPhone.some((t) => t._id === t3._id), `${byPhone.length} hits`);

// [best] stage chips: the list's pipeline_status is the same one the detail screen shows.
await req(admin, "PATCH", `/api/trainers/${t2._id}`, { nominated_for_location: loc._id, nominated_for_program: null }, 200);
const move = await req(admin, "POST", `/api/trainers/${t2._id}/transition`, { target: "Shortlisted" });
ok("[best] a stage move succeeds through the guarded transition route", move.status === 200, `got ${move.status}: ${JSON.stringify(move.data).slice(0, 100)}`);
const listed = (await req(admin, "GET", `/api/trainers?q=${p2}&limit=10`, undefined, 200)).data.items ?? [];
ok("[best] the list shows the moved stage (chip data source)", listed[0]?.pipeline_status === "Shortlisted", listed[0]?.pipeline_status);

// [best] detail: GET by id returns the full editable record for the drawer.
const detail = (await req(admin, "GET", `/api/trainers/${t1._id}`, undefined, 200)).data.item;
ok("[best] detail carries the drawer's fields", detail.name.startsWith("TEST-ET Applied") && detail.pipeline_status === "Fresh Lead" && Array.isArray(detail.skills), JSON.stringify({ p: detail.pipeline_status }));
// QA-111 (15/08): the detail hands the UI the LEGAL next steps from the server's own edge
// table — the Move drawer offers exactly these, so no more dead-end picks.
ok("QA-111: detail carries allowed_next from the edge table (Fresh Lead → Shortlisted/Dropped)",
  JSON.stringify(detail.allowed_next) === JSON.stringify(["Shortlisted", "Dropped"]), JSON.stringify(detail.allowed_next));

// [best] drawer edit round-trip: the fields a wrong sheet import needs corrected.
await req(admin, "PATCH", `/api/trainers/${t1._id}`, { qualification: "B.Sc Electronics", email: `et${s}@example.com`, home_location: loc._id, capable_locations: [loc._id, loc2._id], industry_experience_years: 4 }, 200);
const edited = (await req(admin, "GET", `/api/trainers/${t1._id}`, undefined, 200)).data.item;
ok("[best] edit round-trip: qualification/email/experience", edited.qualification === "B.Sc Electronics" && edited.email === `et${s}@example.com` && edited.industry_experience_years === 4, JSON.stringify({ q: edited.qualification, e: edited.email }));
ok("[best] edit round-trip: home + capable locations", String(edited.home_location?._id ?? edited.home_location) === String(loc._id) && (edited.capable_locations ?? []).length === 2, JSON.stringify(edited.capable_locations?.length));

// [worst] duplicate phone is refused (unique index) — one trainer, one number.
const dup = await req(admin, "POST", "/api/trainers", { name: "TEST-ET Dup " + s, phone: p1, skills: ["ETSkill" + s] });
ok("[worst] duplicate phone refused on create", dup.status >= 400, `got ${dup.status}`);
const dupPatch = await req(admin, "PATCH", `/api/trainers/${t3._id}`, { phone: p1 });
ok("[worst] duplicate phone refused on edit too", dupPatch.status >= 400, `got ${dupPatch.status}`);

// [worst] pipeline_status is NOT writable through the drawer PATCH — stages move only through
// the guarded transition route. Found live 2026-08-13: a plain PATCH could certify anyone,
// skipping the docs gate, the NSDC round-trip, and Rule T7. The field is silently dropped now.
await req(admin, "PATCH", `/api/trainers/${t1._id}`, { pipeline_status: "Certified" }, 200);
const sneak = (await req(admin, "GET", `/api/trainers/${t1._id}`, undefined, 200)).data.item;
ok("[worst] a stage jump by plain PATCH is dropped — no certification without the journey", sneak.pipeline_status === "Fresh Lead", `pipeline now: ${sneak.pipeline_status}`);

// [avg] pagination contract: total is the truth, limit only pages it.
const page = (await req(admin, "GET", "/api/trainers?limit=1", undefined, 200)).data;
ok("[avg] limit=1 returns one row but the real total", page.items.length === 1 && page.total >= 3, `total=${page.total}`);
const pageAll = (await req(admin, "GET", "/api/trainers?limit=2000", undefined, 200)).data;
ok("[avg] full-scale fetch returns every trainer (no hidden cap)", pageAll.items.length === pageAll.total || pageAll.total > 2000, `items=${pageAll.items.length} total=${pageAll.total}`);

// [avg] filter by pipeline_status narrows correctly.
const applied = (await req(admin, "GET", "/api/trainers?pipeline_status=Shortlisted&limit=2000", undefined, 200)).data.items ?? [];
ok("[avg] pipeline_status filter returns only that stage", applied.length > 0 && applied.every((t) => t.pipeline_status === "Shortlisted"), JSON.stringify([...new Set(applied.map((t) => t.pipeline_status))]));


// QA-031/045 (checker): the availability tag must come from REAL batch links, not the stored
// status field — "Assigned 6" was being derived from pipeline_status while no batch pointed
// at those trainers. The list payload now carries live_batches per row.
{
  const rows = (await req(admin, "GET", "/api/trainers?limit=2000", undefined, 200)).data.items ?? [];
  ok("[best] every trainer row carries live_batches", rows.length > 0 && rows.every((t) => Array.isArray(t.live_batches)), `sample=${JSON.stringify(rows[0]?.live_batches)}`);
  const linked = rows.filter((t) => (t.live_batches ?? []).length > 0);
  ok("[best] live_batches names the batch (code + status), so 'Assigned' is checkable",
    linked.length === 0 || linked.every((t) => t.live_batches.every((b) => b.code && b.status)),
    JSON.stringify(linked[0]?.live_batches ?? "none linked in this fixture"));
}

// ---- 2026-08-13 list-UX cycle: preset filter contracts + the nomination input (F-A1) ----
// [best] ?status= narrows server-side (the Available pill's deep-link contract).
const avail = (await req(admin, "GET", "/api/trainers?status=Available&limit=2000", undefined, 200)).data.items ?? [];
ok("[best] status filter returns only that status", avail.length > 0 && avail.every((t) => t.status === "Available"), JSON.stringify([...new Set(avail.map((t) => t.status))]));

// [best] F-A1: the nomination pair (centre x job role) is settable through plain PATCH — the
// new "Set nomination" form's exact call — and drives the nominated_for_location filter.
const nprog = (await req(admin, "POST", "/api/programs", { code: "NP" + s, name: "EvalTr NomProg " + s, trainer_skill: "ETSkill" + s }, 201)).data.item;
await req(admin, "PATCH", `/api/trainers/${t3._id}`, { nominated_for_location: loc2._id, nominated_for_program: nprog._id }, 200);
const nomRead = (await req(admin, "GET", `/api/trainers/${t3._id}`, undefined, 200)).data.item;
ok("[best] nomination pair lands and reads back populated",
  String(nomRead.nominated_for_location?._id ?? nomRead.nominated_for_location) === String(loc2._id)
  && String(nomRead.nominated_for_program?._id ?? nomRead.nominated_for_program) === String(nprog._id),
  JSON.stringify({ l: nomRead.nominated_for_location?.name, p: nomRead.nominated_for_program?.name }));
const byNom = (await req(admin, "GET", `/api/trainers?nominated_for_location=${loc2._id}&limit=100`, undefined, 200)).data.items ?? [];
ok("[best] the location page's trainer-slots query finds them by nomination", byNom.some((t) => String(t._id) === String(t3._id)), `${byNom.length} hits`);
await req(admin, "PATCH", `/api/trainers/${t3._id}`, { nominated_for_location: null, nominated_for_program: null }, 200);
const nomCleared = (await req(admin, "GET", `/api/trainers/${t3._id}`, undefined, 200)).data.item;
ok("[avg] nomination can be cleared again (wrong pick is reversible)", nomCleared.nominated_for_location == null && nomCleared.nominated_for_program == null, JSON.stringify(nomCleared.nominated_for_location));

// ---- 2026-08-14 (CEO): quick-invite + public trainer application ----
{
  // QA-1692: this used to re-read process.env.BASE_URL raw, shadowing e2e-lib.mjs's now-guarded
  // BASE export and bypassing requireLocalBase for this block's own writes (quick-invite, a public
  // POST). Reuse the imported, guarded BASE instead.
  const pub = (path, body) => fetch(BASE + path, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  // [best] Divya's flow: name+phone → single-use link → trainer fills the rest himself.
  const qPhone = phone("93");
  const inv = (await req(admin, "POST", "/api/trainers/quick-invite", { name: "TEST-ET Invite " + s, phone: qPhone, email: `invite.${s}@t.local` }, 201)).data.item;
  ok("[best] quick-invite returns an application link", /\/p\/trainer-apply\?token=/.test(inv.link ?? ""), inv.link);
  const tok = inv.link.split("token=")[1];
  const pre = await (await pub(`/api/public/trainer-apply?token=${tok}`)).json();
  ok("[best] the link prefills what Divya typed", pre.prefill?.name === "TEST-ET Invite " + s && pre.prefill?.phone === qPhone, JSON.stringify(pre.prefill));
  const done = await pub("/api/public/trainer-apply", { token: tok, name: "TEST-ET Invite " + s, phone: qPhone, email: "invite." + s + "@test.local", qualification: "B.Tech", skills: "Drone Service, Solar", industry_experience_years: 4, teaching_experience_years: 2, home_location_other: "Basti" });
  ok("[best] applicant completes the profile through the link", done.status === 200, `got ${done.status}`);
  const filled = (await req(admin, "GET", `/api/trainers/${inv.trainer}`, undefined, 200)).data.item;
  ok("[best] the profile carries what the APPLICANT wrote", filled.qualification === "B.Tech" && (filled.skills ?? []).includes("Drone Service") && filled.industry_experience_years === 4, JSON.stringify({ q: filled.qualification, sk: filled.skills }));
  ok("[avg] …and stays at the top of the pipeline for CV review", filled.pipeline_status === "Fresh Lead", filled.pipeline_status);
  // QA-040 regression: a submit whose values EQUAL the stored doc (the prefill-race shape)
  // must still burn the link and answer 200 — and never un-set what was already there.
  // QA-041: the completion raised a notification for the people who make the callback.
  const notifs1 = (await req(admin, "GET", "/api/notifications?limit=100", undefined, 200)).data.items ?? [];
  ok("[best] completing an application notifies Admin/Ops (QA-041)",
    notifs1.some((n) => n.type === "trainer_application" && String(n.entity_id) === String(inv.trainer)), "no trainer_application notification");
  // [worst] the link is single-use — a second submit is refused.
  ok("[worst] a used link is dead", (await pub("/api/public/trainer-apply", { token: tok, name: "x", phone: qPhone, email: "x@test.local", skills: "y" })).status === 404);

  // [best] fresh self-application (no token) lands as Applied / Self Application.
  const fPhone = phone("94");
  // 15/08 (Umesh): email is mandatory on self-application — refused with the field named.
  const noMail = await pub("/api/public/trainer-apply", { name: "TEST-ET NoMail " + s, phone: fPhone, skills: "Battery Repair" });
  const noMailBody = await noMail.json().catch(() => ({}));
  ok("T2: application without email refused, naming the field",
    noMail.status === 400 && /email/i.test(noMailBody.error ?? ""), `got ${noMail.status} ${noMailBody.error ?? ""}`);
  const fresh = await pub("/api/public/trainer-apply", { name: "TEST-ET Fresh " + s, phone: fPhone, email: "fresh." + s + "@test.local", skills: "Battery Repair", qualification: "ITI" });
  ok("[best] fresh public application is accepted", fresh.status === 201, `got ${fresh.status}`);
  const found = ((await req(admin, "GET", `/api/trainers?q=${fPhone}&limit=5`, undefined, 200)).data.items ?? []).find((t) => t.phone === fPhone);
  ok("[best] …and creates the pipeline record", found?.pipeline_status === "Fresh Lead" && found?.source === "Self Application", JSON.stringify({ p: found?.pipeline_status, src: found?.source }));
  const notifs2 = (await req(admin, "GET", "/api/notifications?limit=100", undefined, 200)).data.items ?? [];
  ok("[best] a fresh application notifies Admin/Ops (QA-041)",
    notifs2.some((n) => n.type === "trainer_application" && String(n.entity_id) === String(found?._id)), "no trainer_application notification for fresh app");
  // [worst] duplicate phone: same success shape, no second record (anti-enumeration).
  await pub("/api/public/trainer-apply", { name: "TEST-ET Dup " + s, phone: fPhone, email: "dup." + s + "@test.local", skills: "x" });
  const dupCount = ((await req(admin, "GET", `/api/trainers?q=${fPhone}&limit=10`, undefined, 200)).data.items ?? []).filter((t) => t.phone === fPhone).length;
  ok("[worst] duplicate application creates no second record", dupCount === 1, `count=${dupCount}`);
  // [worst] honeypot bots get a fake yes and write nothing.
  const hpPhone = phone("95");
  await pub("/api/public/trainer-apply", { name: "Bot", phone: hpPhone, skills: "x", website: "spam.example" });
  const hpCount = ((await req(admin, "GET", `/api/trainers?q=${hpPhone}&limit=5`, undefined, 200)).data.items ?? []).filter((t) => t.phone === hpPhone).length;
  ok("[worst] honeypot submission writes nothing", hpCount === 0, `count=${hpCount}`);

  // ---- -130 (QA-274): the public trainer door never adopted the shared phone rule ----
  // The door is rate-limited 5/hour/IP, and this suite already spends that budget on the
  // applications above — so these probes present as a DIFFERENT client (x-real-ip, which is what
  // clientKey reads) rather than eating an allowance the other pins depend on. Same route, same
  // limiter, same validation; just not the same applicant. Ordering alone could not fix this: 5 is
  // 5 whichever end of the suite you spend it at.
  const pubAs = (ip, body) => fetch(BASE + "/api/public/trainer-apply", {
    // x-forwarded-for, not x-real-ip: clientKey checks XFF FIRST and the Next server populates it,
    // so an x-real-ip we set never gets looked at and every probe buckets with everything else.
    // Measured, not assumed — x-real-ip returned 429 and XFF returned the 400 this pin is about.
    method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body),
  });
  // It built its phone as `replace(/\D/g,"").slice(-10)` — the LAST TEN DIGITS of anything — so a
  // 14-digit string always became a valid ten-digit number. -126 taught the candidate door to refuse
  // exactly this value with 400 and never reached here; -130 is that sweep finished. The point is
  // not one route: an UNAUTHENTICATED door being laxer than the staff form behind it is the shape.
  {
    const junk = await pubAs(`203.0.113.${(Date.now() % 200) + 11}`, { name: "TEST-ET Junk " + s, phone: "99999999999999", email: "junk." + s + "@test.local", skills: "Battery Repair" });
    const junkBody = await junk.json().catch(() => ({}));
    ok("-130 (QA-274): a 14-digit phone is REFUSED on the public trainer door, not silently truncated",
      junk.status === 400, `got ${junk.status}`);
    ok("-130 (QA-274): ...with the same sentence every other intake shows",
      /10-digit/i.test(String(junkBody.error ?? "")), String(junkBody.error ?? "").slice(0, 90));
    const badMail = await pubAs(`203.0.113.${(Date.now() % 200) + 12}`, { name: "TEST-ET BadMail " + s, phone: phone("95"), email: "nope@nope.x", skills: "Battery Repair" });
    ok("-130 (QA-274): ...and the shared EMAIL rule too - the local regex had no TLD-length check",
      badMail.status === 400, `got ${badMail.status}`);
  }

}




// ---- QA-2985 (qa-cm-polish, Umesh 2026-10-25): the trainer page draws "Create login" only for who the server lets use it ----
// `POST /api/trainers/[id]/create-login` is `requirePerm(user, "users.manage")` (edit level) - creating a login
// IS user management. The page drew the button from ROLE (`isAdminOrOps`), so a Center Manager, and Operations
// at its defaults, were shown a control the server then refused with 403. The page now asks the SAME right the
// server asks, through usePerms().can("users.manage", "edit"). Rendered, not source-read, in a real browser.
//
// Every absence below is paired with a PRESENCE read from the same page, same timing, for a persona holding the
// right: if the perms fetch had not landed, "absent" would be true for the holder too and the pair would show it
// (an absence assertion that cannot fail is the QA-2457 shape). Each persona signs in on its OWN BrowserContext.
{
  const S = Date.now().toString().slice(-6);
  const PW = "CiOnly@123";
  const locs = (await req(admin, "GET", "/api/locations?limit=2000", undefined, 200)).data.items ?? [];
  const jpr = locs.find((l) => l.code === "JPR03");
  ok("QA-2985 [precondition] the seeded centre JPR03 exists (a Center Manager's own centre)", !!jpr);
  const trn = (await req(admin, "POST", "/api/trainers", { name: "TEST-QA2985 " + S, phone: phone("97"), skills: ["QA2985"], home_location: jpr?._id }, 201)).data.item;
  const emHolder = `zzcheck.cm2985.${S}@vidysea-test.local`;
  const mkHolder = await req(admin, "POST", "/api/users", { name: "QA2985 CM holder", email: emHolder, password: PW, role: "Center Manager", location_scope: [jpr?._id], can_edit: true });
  await req(admin, "PATCH", `/api/users/${mkHolder.data.item?._id}`, { extra_permissions: ["users.manage"] });
  ok("QA-2985 [precondition] a throwaway Center Manager holding users.manage exists and signs in", !!(await login(emHolder, PW)), `create ${mkHolder.status}`);

  let browser = null;
  try { const { chromium } = await import("playwright"); browser = await chromium.launch({ headless: true }); }
  catch (e) { ok("QA-2985 [precondition] chromium launches from the `playwright` devDependency", false, String(e.message).slice(0, 160)); }
  if (browser) {
    // Returns { btn, header } for one persona: whether the "Create login" button is on the rendered trainer page,
    // read only AFTER the page header AND the permissions response have both landed.
    const look = async (email, password) => {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      try {
        const page = await context.newPage();
        await page.goto(BASE, { waitUntil: "networkidle" });
        const em = page.locator('input[type="email"], input[name="email"]').first();
        if (await em.count()) {
          await em.fill(email);
          await page.locator('input[type="password"]').first().fill(password);
          await page.locator('button[type="submit"]').first().click();
          await page.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
        }
        const permsLanded = page.waitForResponse((r) => /\/api\/permissions\/me/.test(r.url()) && r.status() === 200, { timeout: 30000 }).catch(() => null);
        await page.goto(`${BASE}/trainers/${trn._id}`, { waitUntil: "domcontentloaded" });
        const header = await page.getByRole("heading", { name: trn.name }).waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
        const landed = !!(await permsLanded);
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForTimeout(600);
        const btn = await page.getByRole("button", { name: /^Create login$/ }).count();
        return { btn, header, landed };
      } finally { await context.close(); }
    };
    const admin_ = await look("admin@vidysea.com", ADMIN_PW);
    ok("QA-2985: the ADMIN sees the trainer page and its Create login control (the control is not gone for everyone)", admin_.header && admin_.landed && admin_.btn === 1, JSON.stringify(admin_));
    const holder = await look(emHolder, PW);
    ok("QA-2985: a Center Manager who HOLDS users.manage (granted) sees the control - the page follows the right, not the role name", holder.header && holder.landed && holder.btn === 1, JSON.stringify(holder));
    const cm = await look("cm.jpr03@vidysea.com", PW);
    ok("QA-2985: a Center Manager at the default rights does NOT see Create login (the server refuses them)", cm.header && cm.landed && cm.btn === 0, JSON.stringify(cm));
    const ops = await look("ops@vidysea.com", PW);
    ok("QA-2985: Operations at the default rights does not see it either - same rule, the server refuses both", ops.header && ops.landed && ops.btn === 0, JSON.stringify(ops));
    await browser.close();
  }
  // the server rule the page mirrors, asserted from the same fixture so the two cannot drift apart silently
  const cmCookie = await login("cm.jpr03@vidysea.com", PW);
  const cmTry = await req(cmCookie, "POST", `/api/trainers/${trn._id}/create-login`, {});
  ok("QA-2985: ...and the server still refuses that Center Manager (403 naming the right) - the hidden button was cosmetic, the door was already shut", cmTry.status === 403 && /Create\/approve users/i.test(String(cmTry.data?.error ?? "")), `got ${cmTry.status} ${JSON.stringify(cmTry.data?.error)}`);
  ok("QA-2985: ...and nothing was written: the trainer still has no linked login", !(await req(admin, "GET", `/api/trainers/${trn._id}`)).data.item?.user);
  await req(admin, "PATCH", `/api/users/${mkHolder.data.item?._id}`, { active: false });
}

// trainer-pay #5/#6 (goal-00, 2026-12-09): the screens. A Payments section on the trainer page for someone holding
// trainers.manage (add a payment, see the totals move), nothing of it for a Center Manager without that right (API
// masked too), and the past-payments import on the list page previewing a FAKE sheet without writing anything.
{
  const S2 = stamp("TPU");
  const PW = "CiOnly@123";
  const locs2 = (await req(admin, "GET", "/api/locations?limit=2000", undefined, 200)).data.items ?? [];
  const jpr2 = locs2.find((l) => l.code === "JPR03");
  const tp = (await req(admin, "POST", "/api/trainers", { name: "TEST-TPU " + S2, phone: phone("96"), skills: ["TPU"], home_location: jpr2?._id }, 201)).data.item;
  // A Center Manager HOLDS trainers.manage by default (the Operations-like 9), so they rightly see pay. The persona
  // without it is a throwaway Center Manager at the same centre with that one right revoked.
  const noPayEm = `zzcheck.nopay.${S2}@vidysea-test.local`;
  const mkNoPay = await req(admin, "POST", "/api/users", { name: "TPU no-pay CM", email: noPayEm, password: PW, role: "Center Manager", location_scope: [jpr2?._id], can_edit: true, revoked_permissions: ["trainers.manage"] });
  const cmCk = await login(noPayEm, PW);
  ok("TPU [precondition] a throwaway Center Manager without trainers.manage exists and signs in", !!cmCk, `create ${mkNoPay.status}`);
  // give the trainer a payment first, so "absent" means masked and not merely empty
  const tpTypes = (await req(admin, "GET", `/api/trainers/${tp._id}`)).data?.item?.payment_types ?? [];
  await req(admin, "POST", `/api/trainers/${tp._id}/payments`, { type: tpTypes[0], amount: 700, paid_on: "2026-11-01", paid_by: "Masking (fake)", mode: "UPI", reference: "FAKE-TPU-mask" }, 201);
  const cmView = (await req(cmCk, "GET", `/api/trainers/${tp._id}`)).data?.item ?? {};
  const cmRow = ((await req(cmCk, "GET", `/api/trainers?q=${encodeURIComponent(tp.phone)}&limit=5`)).data?.items ?? []).find((x) => x._id === tp._id) ?? {};
  ok("TPU0 a Center Manager with trainers.manage revoked gets no pay fields from the API, item or list (payments, totals, TOT paid)",
    cmView._id && cmView.payment_totals === undefined && cmView.payments === undefined && cmView.tot_paid_amount === undefined
      && cmRow._id && cmRow.payments === undefined && cmRow.payment_totals === undefined,
    JSON.stringify({ id: cmView._id, t: cmView.payment_totals, p: cmView.payments, row: !!cmRow._id, rp: cmRow.payments }));
  let browser = null;
  try { const { chromium } = await import("playwright"); browser = await chromium.launch({ headless: true }); }
  catch (e) { ok("TPU [precondition] chromium launches", false, String(e.message).slice(0, 160)); }
  if (browser) {
    const open = async (email, password) => {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: "networkidle" });
      const em = page.locator('input[type="email"], input[name="email"]').first();
      if (await em.count()) {
        await em.fill(email);
        await page.locator('input[type="password"]').first().fill(password);
        await page.locator('button[type="submit"]').first().click();
        await page.waitForURL((u) => !/login/i.test(String(u)), { timeout: 30000 }).catch(() => {});
      }
      return { context, page };
    };
    try {
      const { context, page } = await open("admin@vidysea.com", ADMIN_PW);
      await page.goto(`${BASE}/trainers/${tp._id}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: tp.name }).waitFor({ timeout: 30000 }).catch(() => {});
      const section = page.getByTestId("trainer-payments");
      const shown = await section.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
      const before = shown ? (await page.getByTestId("trainer-payments-total").innerText()).trim() : "";
      ok("TPU1 Admin sees the Payments section with three placeholder types and the ₹700 already paid",
        shown && /₹700$/.test(before) && (await section.locator("table").first().getByText(/to confirm \(Shubhi\)/).count()) === 3, JSON.stringify({ shown, before }));
      if (shown) {
        await page.getByRole("button", { name: "Add payment" }).click();
        await page.getByTestId("pay-amount").fill("1500");
        await page.getByTestId("pay-by").fill("Vidysea office (fake)");
        await page.getByTestId("pay-mode").selectOption("UPI");
        await page.getByRole("button", { name: "Save payment" }).click();
        const moved = await page.getByTestId("trainer-payments-total").filter({ hasText: "₹2,200" }).waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
        const stored = (await req(admin, "GET", `/api/trainers/${tp._id}`)).data?.item ?? {};
        ok("TPU2 adding a payment from the page stores it and the total on screen moves from ₹700 to ₹2,200",
          moved && stored.payment_totals?.total === 2200 && (stored.payments ?? []).length === 2, JSON.stringify({ moved, total: stored.payment_totals?.total }));
      }
      // the list page: the import drawer previews a fake sheet and writes nothing
      await page.goto(`${BASE}/trainers`, { waitUntil: "domcontentloaded" });
      const impBtn = page.getByRole("button", { name: "Import past payments" });
      const hasBtn = await impBtn.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
      ok("TPU3 Admin sees 'Import past payments' on the trainers list", hasBtn);
      if (hasBtn) {
        await impBtn.click();
        const types = (await req(admin, "GET", `/api/trainers/${tp._id}`)).data?.item?.payment_types ?? [];
        const csv = `phone,tr_id,type,amount,paid_on,paid_by,mode,reference\n${tp.phone},,${types[0]},700,01/11/2026,Fake payer,UPI,FAKE-TPU-1\n0000000000,,${types[0]},700,01/11/2026,Fake payer,UPI,FAKE-TPU-2\n`;
        await page.getByTestId("pay-import-file").setInputFiles({ name: "fake-payments.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
        await page.getByRole("button", { name: "Preview" }).click();
        const sum = page.getByTestId("pay-import-summary");
        const txt = await sum.waitFor({ timeout: 20000 }).then(() => sum.innerText()).catch(() => "");
        const after = (await req(admin, "GET", `/api/trainers/${tp._id}`)).data?.item ?? {};
        ok("TPU4 preview of a fake sheet: 1 ready, 1 error, and nothing written yet",
          /Ready: 1\b/.test(txt) && /Errors: 1\b/.test(txt) && /Nothing has been written/.test(txt) && (after.payments ?? []).length === 2, JSON.stringify({ txt, n: (after.payments ?? []).length }));
        // review (9 Dec): the preview names the day each ready row will be stored under - 01/11/2026 in a .csv is 1 November
        const days = await page.getByTestId("pay-import-paid-on").allInnerTexts().catch(() => []);
        ok("TPU4b the preview shows the day the ready row will be stored under (01/11/2026 in the .csv reads 01 Nov 2026)", days.some((d) => /^0?1 Nov 2026$/.test(d.trim())), JSON.stringify(days));
        const conf = page.getByRole("button", { name: /^Confirm: write 1 payment$/ });
        if (await conf.count()) {
          await conf.click();
          const done = await sum.filter({ hasText: "Written: 1" }).waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
          const fin = (await req(admin, "GET", `/api/trainers/${tp._id}`)).data?.item ?? {};
          ok("TPU5 Confirm writes the ready row: the trainer now totals ₹2,900", done && fin.payment_totals?.total === 2900, JSON.stringify({ done, total: fin.payment_totals?.total }));
        } else ok("TPU5 Confirm button offered after a preview with a ready row", false);
      }
      await context.close();
      const cm = await open(noPayEm, PW);
      await cm.page.goto(`${BASE}/trainers/${tp._id}`, { waitUntil: "domcontentloaded" });
      // Pre-existing (not this change): the page also reads the trainer's documents, which need trainers.manage, so
      // this persona gets the page's refusal rather than the record. What matters here: no pay reaches the screen.
      await cm.page.waitForLoadState("networkidle").catch(() => {});
      await cm.page.waitForTimeout(800);
      const cmBody = await cm.page.locator("body").innerText().catch(() => "");
      ok("TPU6 that Center Manager's screen shows no Payments section and none of the trainer's pay",
        cmBody.length > 0 && (await cm.page.getByTestId("trainer-payments").count()) === 0 && !/Masking \(fake\)|FAKE-TPU/.test(cmBody),
        cmBody.slice(0, 160));
      await cm.context.close();
    } finally { await browser.close(); }
  }
  await req(admin, "PATCH", `/api/users/${mkNoPay.data?.item?._id}`, { active: false });
}

finish();
