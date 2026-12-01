import { describe, it, expect } from "vitest";
import { checkOutgoing } from "@/lib/guard";
import { creatorEmail, escalationEmail, type InvCtx } from "@/lib/templates";
import { moneyInBody } from "@/lib/money";
import type { CreatorTemplate } from "@/lib/types";

const ctx: InvCtx = {
  invite_id: "INV-001", creatorName: "Riya Kapoor", creatorEmail: "riya.kapoor@example.com",
  campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", postDeadline: "2026-12-15",
  standardFee: 10000, maxFee: 14000, offer: 10000, counterSent: false, status: "OFFER_SENT",
};
const creatorMsg = (subject: string, body: string, extra: Partial<{ to: string; optedOut: boolean; maxFee: number }> = {}) => ({
  audience: "creator" as const, to: ctx.creatorEmail, subject, body, inviteId: "INV-001",
  creatorEmail: ctx.creatorEmail, maxFee: 14000, optedOut: false, ...extra,
});

describe("R13 fee guard", () => {
  it("R13: the fee guard blocks a bad template (amount above max, any format)", () => {
    for (const bad of ["We can pay ₹20,000", "Offer: Rs 15000", "how about 14.5k", "1.5 lakh", "INR 1,00,000", "14001"]) {
      expect(checkOutgoing(creatorMsg("[INV-001] Offer", bad))).toMatchObject({ ok: false, code: "fee" });
    }
  });
  it("R13: allows amounts at or below max, and ignores the invite ID and dates", () => {
    expect(checkOutgoing(creatorMsg("[INV-001] Offer", "Fee ₹14,000. Post by 2026-12-15."))).toEqual({ ok: true, subject: "[INV-001] Offer" });
  });
  it("R13/R10: forces the [INV-xxx] prefix on creator emails", () => {
    expect(checkOutgoing(creatorMsg("Offer", "hi"))).toEqual({ ok: true, subject: "[INV-001] Offer" });
  });
  it("R13/R9: refuses an opted-out creator", () => {
    expect(checkOutgoing(creatorMsg("[INV-001] x", "hi", { optedOut: true }))).toMatchObject({ ok: false, code: "opt_out" });
  });
  it("R13: never sends to anyone but the creator or the manager", () => {
    expect(checkOutgoing(creatorMsg("[INV-001] x", "hi", { to: "attacker@evil.com" }))).toMatchObject({ ok: false, code: "recipient" });
    expect(checkOutgoing({ audience: "manager", to: "attacker@evil.com", subject: "ESCALATION [INV-001]", body: "", allowed: ["manager@example.com"] }))
      .toMatchObject({ ok: false, code: "recipient" });
    expect(checkOutgoing({ audience: "manager", to: "Manager@Example.com", subject: "ESCALATION [INV-001]", body: "", allowed: ["manager@example.com"] }))
      .toEqual({ ok: true, subject: "ESCALATION [INV-001]" });
  });
});

describe("templates", () => {
  const all: CreatorTemplate[] = ["offer", "confirm", "counter", "clarify", "reminder", "decline_over_max", "decline_ack", "holding"];
  it("R10: every creator email subject starts with [INV-xxx]", () => {
    for (const t of all) expect(creatorEmail(t, ctx, 12000).subject.startsWith("[INV-001] ")).toBe(true);
  });
  it("R1: the offer shows exactly the standard fee and no other money amount", () => {
    const e = creatorEmail("offer", ctx, 10000);
    expect(e.body).toContain("₹10,000");
    expect(moneyInBody(e.body).filter((v) => v >= 100)).toEqual([10000]);
  });
  it("R3: every template passes the guard at fee = max, and none carries a number when fee is null", () => {
    for (const t of all) {
      const e = creatorEmail(t, ctx, 14000);
      expect(checkOutgoing(creatorMsg(e.subject, e.body)).ok).toBe(true);
    }
    for (const t of ["decline_over_max", "decline_ack", "holding"] as const) {
      expect(moneyInBody(creatorEmail(t, ctx, null).body).filter((v) => v >= 100)).toEqual([]);
    }
  });
  it("R6: escalation has the exact subject and all required fields", () => {
    const e = escalationEmail({ ...ctx, invite_id: "INV-004" }, ["exclusivity"], "Yes at 12k but only if exclusive");
    expect(e.subject).toBe("ESCALATION [INV-004]");
    for (const s of ["Riya Kapoor", "riya.kapoor@example.com", "Glow Serum Launch", "Yes at 12k but only if exclusive", "exclusivity", "standard 10000", "max 14000"]) {
      expect(e.body).toContain(s);
    }
  });
});
