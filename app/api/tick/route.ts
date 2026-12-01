import { authorized, handle, json } from "@/lib/http";
import { tickAll } from "@/lib/pipeline";
import { pollInbox } from "@/lib/imap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Hit every minute by an external scheduler. Polls IMAP, then runs reminders, NO_RESPONSE, hard cap and summaries.
const tick = handle(async (req) => {
  if (!authorized(req)) return json({ ok: false, error: "Unauthorized" }, 401);
  const inbox = await pollInbox();
  const batches = await tickAll();
  return json({ ok: true, inbox, batches });
});
export const GET = tick;
export const POST = tick;
