import { adminAuthorized, handle, json } from "@/lib/http";
import { getBatch, publicBatch } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Without ADMIN_KEY: basic status only (invite ID, status, confirmed fee). With it: everything,
// including creator/manager emails, every email body and the full decision timeline.
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "Invalid batch id" }, 400);
  const b = await getBatch(id);
  if (!b) return json({ ok: false, error: "Batch not found" }, 404);
  return json({ ok: true, ...(adminAuthorized(req) ? b : publicBatch(b)) });
});
