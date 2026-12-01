import type { Timing } from "./types";

const num = (name: string, def: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : def;
};

/** R17: all timers from env, divided by TIME_SCALE so a demo can compress time. */
export function timing(): Timing & { reminderMin: number; noResponseMin: number; hardCapMin: number; scale: number } {
  const scale = num("TIME_SCALE", 1);
  const reminderMin = num("REMINDER_AFTER_MIN", 45);
  const noResponseMin = num("NO_RESPONSE_AFTER_MIN", 45);
  const hardCapMin = num("HARD_CAP_MIN", 110);
  const ms = (m: number) => Math.round((m * 60_000) / scale);
  return { reminderMs: ms(reminderMin), noResponseMs: ms(noResponseMin), hardCapMs: ms(hardCapMin), reminderMin, noResponseMin, hardCapMin, scale };
}

export const dailyCap = () => num("DAILY_EMAIL_CAP", 200);

/** Email mode comes only from EMAIL_MODE. Anything but "live" means dry (nothing is sent, everything is logged). */
export const envEmailMode = (): "live" | "dry" => (process.env.EMAIL_MODE === "live" ? "live" : "dry");

/** /api/advance-time only works when ENABLE_ADVANCE_TIME=true (and the request carries CRON_SECRET). */
export const advanceTimeEnabled = () => process.env.ENABLE_ADVANCE_TIME === "true";

export const fallbackManager = () => process.env.MANAGER_FALLBACK_EMAIL || null;
