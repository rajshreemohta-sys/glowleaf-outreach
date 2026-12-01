import { adminAuthorized, handle, json } from "@/lib/http";
import { listBatches } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public: id, status and times only. Filenames (which can contain names) need ADMIN_KEY.
export const GET = handle(async (req) => {
  const rows = await listBatches();
  const admin = adminAuthorized(req);
  return json({ ok: true, batches: admin ? rows : rows.map(({ filename: _f, ...r }) => r) });
});
