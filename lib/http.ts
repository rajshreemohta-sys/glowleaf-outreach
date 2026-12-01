import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });

/** CRON_SECRET via "Authorization: Bearer <secret>", "x-cron-secret", or ?secret=. */
export function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const url = new URL(req.url);
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-cron-secret") ?? url.searchParams.get("secret") ?? "";
  const a = Buffer.from(given), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** ADMIN_KEY via the "x-admin-key" header, ?key= or ?admin_key=. Unset ADMIN_KEY means nobody is admin. */
export function adminAuthorized(req: Request): boolean {
  const key = process.env.ADMIN_KEY;
  if (!key) return false;
  const q = new URL(req.url).searchParams;
  const given = req.headers.get("x-admin-key") ?? q.get("key") ?? q.get("admin_key") ?? "";
  const a = Buffer.from(given), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Every route goes through this: unexpected errors become JSON 500s, never a crash page. */
export function handle(fn: (req: Request, ctx: any) => Promise<Response>) {
  return async (req: Request, ctx: any) => {
    try {
      return await fn(req, ctx);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: e instanceof Error ? e.message : "Internal error" }, 500);
    }
  };
}
