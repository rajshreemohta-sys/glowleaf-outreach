import { z } from "zod";
import { adminAuthorized, handle, json } from "@/lib/http";
import { advanceTime } from "@/lib/pipeline";
import { advanceTimeEnabled } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({ batch_id: z.string().uuid(), minutes: z.number().positive().max(24 * 60) });

// Demo/test only: pretend time has passed for one batch, then run its timers.
// Off unless ENABLE_ADVANCE_TIME=true, and always requires ADMIN_KEY.
export const POST = handle(async (req) => {
  if (!advanceTimeEnabled()) return json({ ok: false, error: "Not found" }, 404);
  if (!adminAuthorized(req)) return json({ ok: false, error: "Unauthorized" }, 401);
  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ ok: false, error: "Body must be JSON: {batch_id, minutes}" }, 400); }
  const p = Body.safeParse(raw);
  if (!p.success) return json({ ok: false, error: "Invalid input", issues: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, 400);
  const r = await advanceTime(p.data.batch_id, p.data.minutes);
  return r ? json({ ok: true, ...r }) : json({ ok: false, error: "Batch not found" }, 404);
});
