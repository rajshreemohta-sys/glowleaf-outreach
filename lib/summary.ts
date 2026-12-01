// R11: the manager summary. Pure.
import { isFinal, type Status } from "./types";

export const SUMMARY_SUBJECT = "Creator outreach summary";

export type SummaryRow = { invite_id: string; status: Status; confirmedFee: number | null; manager_email: string; row: number };

export const allFinal = (rows: SummaryRow[]) => rows.length > 0 && rows.every((r) => isFinal(r.status));

export function summaryLine(r: SummaryRow): string {
  const fee = r.status === "CONFIRMED" && r.confirmedFee !== null ? String(Math.trunc(r.confirmedFee)) : "-";
  return `${r.invite_id} | ${r.status} | ${fee}`;
}

/** One summary per distinct manager_email, each with only that manager's invitations, in sheet order. */
export function buildSummaries(rows: SummaryRow[]): { to: string; subject: string; body: string }[] {
  const sorted = [...rows].sort((a, b) => a.row - b.row);
  const byManager = new Map<string, { to: string; lines: string[] }>();
  for (const r of sorted) {
    const key = r.manager_email.trim().toLowerCase();
    if (!byManager.has(key)) byManager.set(key, { to: r.manager_email.trim(), lines: [] });
    byManager.get(key)!.lines.push(summaryLine(r));
  }
  return [...byManager.values()].map(({ to, lines }) => ({ to, subject: SUMMARY_SUBJECT, body: lines.join("\n") }));
}
