import { describe, it, expect } from "vitest";
import { buildSummaries, allFinal, type SummaryRow } from "@/lib/summary";

const row = (invite_id: string, status: SummaryRow["status"], confirmedFee: number | null, r: number, m = "manager@example.com"): SummaryRow =>
  ({ invite_id, status, confirmedFee, manager_email: m, row: r });

describe("R11 summary format", () => {
  it("R11: exact lines, sheet order, fee only for CONFIRMED", () => {
    const rows = [
      row("INV-004", "ESCALATED", null, 5), row("INV-002", "DECLINED", null, 3),
      row("INV-001", "CONFIRMED", 12000, 2), row("INV-003", "NO_RESPONSE", null, 4),
    ];
    expect(buildSummaries(rows)).toEqual([{
      to: "manager@example.com",
      subject: "Creator outreach summary",
      body: "INV-001 | CONFIRMED | 12000\nINV-002 | DECLINED | -\nINV-003 | NO_RESPONSE | -\nINV-004 | ESCALATED | -",
    }]);
  });
  it("R11: one summary per distinct manager, each with only their invitations", () => {
    const s = buildSummaries([
      row("INV-001", "CONFIRMED", 10000, 2), row("INV-002", "DECLINED", null, 3, "b@example.com"),
      row("INV-003", "CONFIRMED", 9000, 4, "Manager@Example.com"),
    ]);
    expect(s).toEqual([
      { to: "manager@example.com", subject: "Creator outreach summary", body: "INV-001 | CONFIRMED | 10000\nINV-003 | CONFIRMED | 9000" },
      { to: "b@example.com", subject: "Creator outreach summary", body: "INV-002 | DECLINED | -" },
    ]);
  });
  it("R11: allFinal is false while anything is still working", () => {
    expect(allFinal([row("INV-001", "CONFIRMED", 1, 2), row("INV-002", "COUNTER_SENT", null, 3)])).toBe(false);
    expect(allFinal([row("INV-001", "CONFIRMED", 1, 2), row("INV-002", "ESCALATED", null, 3)])).toBe(true);
    expect(allFinal([])).toBe(false);
  });
});
