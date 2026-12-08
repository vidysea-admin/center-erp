import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, locationFilter } from "@/lib/authz";
import { certificationTrack } from "@/lib/rules";

// erp06 (goal-00, 2026-12-08): Target vs actual certified, per centre, at each checkpoint date. A thin door like
// the rollup report beside it: every figure and its rule lives in `certificationTrack` (lib/rules.ts), and the
// scope is Rule 38's - a centre login sees its own centres.
export const GET = apiHandler(async () => {
  await dbConnect();
  const user = await requireUser();
  return NextResponse.json(await certificationTrack(locationFilter(user)));
});
