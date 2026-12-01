import { authorized, handle, json } from "@/lib/http";
import { tickAll } from "@/lib/pipeline";
import { pollInbox } from "@/lib/imap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Hit every minute by an external scheduler. Polls IMAP, then runs reminders, NO_RESPONSE, hard cap and summaries.
const tick = handle(async (req) => {
  if (!authorized(req)) return json({ ok: false, error: "Unauthorized" }, 401);
  // R14 time budget inside the 60 s function limit: inbox first, then timers; leftovers wait for the next minute.
  const start = Date.now();
  const inbox = await pollInbox(start + 25_000);
  const batches = await tickAll(start + 50_000);
  return json({ ok: true, inbox, batches });
});
export const GET = tick;
export const POST = tick;
