import { advanceTimeEnabled, envEmailMode, timing } from "./config";
import type { ServerSettings } from "@/app/dashboard";

/** The public settings, read from env on the server (same values GET /api/settings returns to a visitor). */
export function serverSettings(): ServerSettings {
  const t = timing();
  return {
    email_mode: envEmailMode(), reminder_after_min: t.reminderMin, no_response_after_min: t.noResponseMin,
    hard_cap_min: t.hardCapMin, time_scale: t.scale, fast_forward_enabled: advanceTimeEnabled(), admin: false,
  };
}
