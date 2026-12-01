import { handle, json } from "@/lib/http";
import { getBatch } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "Invalid batch id" }, 400);
  const b = await getBatch(id);
  return b ? json({ ok: true, ...b }) : json({ ok: false, error: "Batch not found" }, 404);
});
