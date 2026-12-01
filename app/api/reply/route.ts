import { z } from "zod";
import { adminAuthorized, handle, json } from "@/lib/http";
import { processReply } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  invite_id: z.string().trim().min(1).max(64),
  from: z.string().trim().min(3).max(320),
  body: z.string().max(20000),
  message_id: z.string().trim().min(1).max(500).optional(),
  subject: z.string().max(500).optional(),
});

// Simulates a creator reply; runs the same pipeline as real inbound email.
// Admin only (ADMIN_KEY). Real creator emails never come through here: /api/tick reads them over IMAP
// and calls processReply directly, so this gate does not affect them.
export const POST = handle(async (req) => {
  if (!adminAuthorized(req)) return json({ ok: false, error: "Unauthorized: simulating replies needs the admin key (x-admin-key header or ?key=)." }, 401);
  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ ok: false, error: "Body must be JSON: {invite_id, from, body}" }, 400); }
  const p = Body.safeParse(raw);
  if (!p.success) return json({ ok: false, error: "Invalid input", issues: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, 400);
  const { invite_id, from, body, message_id, subject } = p.data;
  const r = await processReply({ from, body, messageId: message_id ?? null, source: "api", subject: subject ?? `Re: [${invite_id}]` });
  return json(r, 200);
});
