import { z } from "zod";
import { authorized, handle, json } from "@/lib/http";
import { db, schema } from "@/lib/db";
import { envEmailMode, timing, dailyCap } from "@/lib/config";
import { getEmailMode, sentToday } from "@/lib/send";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function state() {
  const t = timing();
  return {
    ok: true, email_mode: await getEmailMode(db()), env_email_mode: envEmailMode(),
    reminder_after_min: t.reminderMin, no_response_after_min: t.noResponseMin, hard_cap_min: t.hardCapMin, time_scale: t.scale,
    daily_cap: dailyCap(), sent_today: await sentToday(db()),
  };
}

export const GET = handle(async () => json(await state()));

// Anyone may switch to dry (safe). Switching to live needs CRON_SECRET, and EMAIL_MODE=dry in env always wins.
export const POST = handle(async (req) => {
  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ ok: false, error: "Body must be JSON: {email_mode}" }, 400); }
  const p = z.object({ email_mode: z.enum(["live", "dry"]) }).safeParse(raw);
  if (!p.success) return json({ ok: false, error: "email_mode must be 'live' or 'dry'" }, 400);
  if (p.data.email_mode === "live" && !authorized(req)) return json({ ok: false, error: "Switching to live needs the admin key" }, 401);
  await db().insert(schema.settings).values({ key: "email_mode", value: p.data.email_mode })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: p.data.email_mode } });
  return json(await state());
});
