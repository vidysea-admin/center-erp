import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { apiHandler, requireUser, requireRole, readJson, HttpError } from "@/lib/authz";
import { evaluateAlerts } from "@/lib/alerts";

// TEST-ONLY door for the alert engine (alerts, goal-00 9 Dec). Every test env runs SCHEDULER_DISABLED=1, so the
// 10-minute alert tick never fires on its own; this runs ONE evaluateAlerts as if the clock read `now`. Same two
// independent gates as /api/test/digest-tick: it 404s unless MONGODB_DB is a center_erp_ci* test database
// (checked FIRST, so in production the route does not exist), and it needs an Admin session.
export const POST = apiHandler(async (req: NextRequest) => {
  if (!/^center_erp_ci(?:_|$)/.test(process.env.MONGODB_DB ?? "")) throw new HttpError(404, "Not found");
  await dbConnect();
  const user = await requireUser();
  requireRole(user, "Admin");
  const body = await readJson(req);
  const now = body?.now ? new Date(body.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new HttpError(400, "now must be an ISO instant");
  return NextResponse.json(await evaluateAlerts({ now }));
});
