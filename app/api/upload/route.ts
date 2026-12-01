import { handle, json } from "@/lib/http";
import { uploadRoster } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;

// Accepts multipart/form-data (any file field name) OR a raw .xlsx body.
export const POST = handle(async (req) => {
  const type = req.headers.get("content-type") ?? "";
  let bytes: Uint8Array | null = null;
  let filename: string | null = null;

  if (type.includes("multipart/form-data")) {
    let form: FormData;
    try { form = await req.formData(); } catch { return json({ ok: false, batch_id: null, errors: [err("Could not read the multipart form.")] }, 400); }
    for (const [, v] of form.entries()) {
      if (typeof v !== "string") { bytes = new Uint8Array(await v.arrayBuffer()); filename = v.name || null; break; }
    }
    if (!bytes) return json({ ok: false, batch_id: null, errors: [err("No file found in the form. Attach the .xlsx as a file field (e.g. 'file').")] }, 400);
  } else {
    bytes = new Uint8Array(await req.arrayBuffer());
    filename = req.headers.get("x-filename");
  }
  if (bytes.length === 0) return json({ ok: false, batch_id: null, errors: [err("Empty upload. Send an .xlsx file.")] }, 400);
  if (bytes.length > MAX_BYTES) return json({ ok: false, batch_id: null, errors: [err("File is larger than 5 MB.")] }, 413);

  const result = await uploadRoster(bytes, filename);
  return json(result, result.ok ? 200 : 400);
});

const err = (message: string) => ({ sheet: "-", row: null, column: null, message });
