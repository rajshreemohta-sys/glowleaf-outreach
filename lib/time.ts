// All times the app shows or returns are in IST (Asia/Kolkata, UTC+05:30, no daylight saving).
const IST_MS = 5.5 * 3600_000;

/** ISO 8601 in IST, e.g. "2026-12-01T22:10:14+05:30". Same instant as the UTC value, just written in IST. */
export function istIso(d: Date | string | null | undefined): string | null {
  if (d == null) return null;
  const t = new Date(d).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t + IST_MS).toISOString().replace(/\.\d{3}Z$/, "+05:30");
}
