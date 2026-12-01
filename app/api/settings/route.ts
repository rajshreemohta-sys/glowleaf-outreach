import { adminAuthorized, handle, json } from "@/lib/http";
import { advanceTimeEnabled, envEmailMode, timing } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Read-only. Email mode is set by the EMAIL_MODE env var on the server and cannot be changed from the web.
export const GET = handle(async (req) => {
  const t = timing();
  return json({
    ok: true, email_mode: envEmailMode(),
    reminder_after_min: t.reminderMin, no_response_after_min: t.noResponseMin, hard_cap_min: t.hardCapMin, time_scale: t.scale,
    fast_forward_enabled: advanceTimeEnabled(),
    admin: adminAuthorized(req), // true only when the request carries the right ADMIN_KEY
  });
});
