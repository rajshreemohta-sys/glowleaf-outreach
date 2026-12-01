import { handle, json } from "@/lib/http";
import { listBatches } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => json({ ok: true, batches: await listBatches() }));
