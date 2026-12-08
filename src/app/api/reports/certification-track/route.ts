import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, locationFilter } from "@/lib/authz";
import { certificationTrack } from "@/lib/rules";

// erp06 (goal-00, 2026-12-08): Target vs actual certified, per centre, at each checkpoint date. A thin door like
// the rollup report beside it: every figure and its rule lives in `certificationTrack` (lib/rules.ts), and the
// scope is Rule 38's - a centre login sees its own centres.
//
// erp06-nits (3), settled: `requireUser` + `locationFilter`, exactly the rollup door (reports/rollup/route.ts), on
// purpose. /reports has no role or permission gate (shell.tsx ROUTE_RULES: everyone gets the entry, the DATA is
// scoped), so a stricter role list here would leave a panel that 403s on a page the user may open. Scoping is
// fail-closed: Location, Trainer and Center Manager are ALWAYS_SCOPED_ROLES (an empty scope sees nothing), and
// an Enrollment login with a scope is scoped too. The figures are counts and targets - no money, no names - so
// there is no finance.view question here. Writes (the checkpoints) stay behind defaults.manage on PUT /api/defaults.
export const GET = apiHandler(async () => {
  await dbConnect();
  const user = await requireUser();
  return NextResponse.json(await certificationTrack(locationFilter(user)));
});
