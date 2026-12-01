// R13 end to end: a template bug that would leak an above-max amount is caught by send(),
// nothing goes to the creator, the invitation is ESCALATED and the manager is told.
import { describe, it, expect, beforeAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import * as XLSX from "xlsx";

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.EMAIL_MODE = "dry"; }

vi.mock("@/lib/templates", async (orig) => {
  const real = await orig<typeof import("@/lib/templates")>();
  return {
    ...real,
    // Deliberately broken confirmation template: leaks "₹50,000".
    creatorEmail: (t: Parameters<typeof real.creatorEmail>[0], c: Parameters<typeof real.creatorEmail>[1], fee: number | null) =>
      t === "confirm" ? { subject: `[${c.invite_id}] Confirmed`, body: `Confirmed at ${fee}. Next time we can pay ₹50,000!` } : real.creatorEmail(t, c, fee),
  };
});

import { uploadRoster, processReply, getBatch } from "@/lib/pipeline";
import { setLlmForTests } from "@/lib/classify";
import { setTransportForTests } from "@/lib/send";

describe.skipIf(!TEST_DB)("R13 fee guard in the pipeline (real Postgres)", () => {
  beforeAll(() => {
    setLlmForTests(async () => ({ intent: "accept", fee: null, evidence: null, firm: true, asks_exclusivity: false, asks_ad_reuse: false, other_unlisted_request: false }));
    setTransportForTests(async () => { throw new Error("real email must never be sent in tests"); });
  });

  it("R13: the fee guard blocks a bad template, escalates, and tells the manager", async () => {
    const run = randomUUID().slice(0, 8);
    const creator = `guard.${run}@example.com`, mgr = `mgr.${run}@example.com`;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ["C1", "Riya", creator, "Skincare", 10000, 14000]]), "Creators");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ["INV-G1", "C1", "Glow", "1 Reel", "2026-12-15", mgr]]), "Invitations");
    const up = await uploadRoster(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })), null);

    const res = await processReply({ from: creator, subject: "Re: [INV-G1]", body: "Yes", source: "api" });
    expect(res.status).toBe("ESCALATED");

    const b = (await getBatch(up.batch_id!))!;
    expect(b.emails.map((e) => [e.kind, e.result, e.to])).toEqual([
      ["offer", "dry", creator],
      ["confirm", "blocked", creator],
      ["escalation", "dry", mgr],
      ["summary", "dry", mgr],
    ]);
    expect(b.emails[1].detail).toMatch(/fee: amount 50000 is above max 14000/);
    expect(b.emails[2].subject).toBe("ESCALATION [INV-G1]");
    expect(b.emails[2].body).toMatch(/fee guard/);
    expect(b.timeline.some((t) => t.type === "send_blocked")).toBe(true);
    expect(b.emails[3].body).toBe("INV-G1 | ESCALATED | -");
  });
});
