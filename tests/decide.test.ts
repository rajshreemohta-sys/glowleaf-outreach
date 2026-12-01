import { describe, it, expect } from "vitest";
import { decide, initialState } from "@/lib/decide";
import { moneyInBody } from "@/lib/money";
import type { Action, Event, Fees, InvState, Signal, Timing } from "@/lib/types";

const FEES: Fees = { standard: 10000, max: 14000 };
const MIN = 60_000;
const TIMING: Timing = { reminderMs: 45 * MIN, noResponseMs: 45 * MIN, hardCapMs: 110 * MIN };
const T0 = 1_000_000_000_000;

const sig = (p: Partial<Signal>): Signal => ({
  intent: "unclear", fee: null, firm: true, asks_exclusivity: false, asks_ad_reuse: false,
  other_unlisted_request: false, opt_out: false, ...p,
});
const accept = (fee: number | null = null) => sig({ intent: "accept", fee });
const ask = (fee: number) => sig({ intent: "counter_ask", fee });

/** Start an invitation (offer sent) and feed it a sequence of replies. Returns final state and all actions. */
function run(replies: Signal[], fees = FEES) {
  let state = initialState(T0);
  const all: Action[][] = [];
  let r = decide(state, { type: "start", now: T0 }, fees);
  state = r.newState; all.push(r.actions);
  replies.forEach((s, i) => {
    r = decide(state, { type: "reply", now: T0 + (i + 1) * MIN, signal: s }, fees);
    state = r.newState; all.push(r.actions);
  });
  return { state, steps: all, last: all[all.length - 1], emails: all.flat().filter((a) => a.type === "email_creator") };
}
const creatorEmails = (acts: Action[]) => acts.filter((a): a is Extract<Action, { type: "email_creator" }> => a.type === "email_creator");
const managerEmails = (acts: Action[]) => acts.filter((a) => a.type === "email_manager_escalation");

describe("R1 first offer", () => {
  it("R1: start sends one offer at exactly standard", () => {
    const { state, steps } = run([]);
    expect(state.status).toBe("OFFER_SENT");
    expect(state.offer).toBe(10000);
    expect(steps[0]).toEqual([{ type: "email_creator", template: "offer", fee: 10000 }]);
  });
  it("R1: start is a no-op once the offer is out (never emails twice)", () => {
    const { state } = run([]);
    expect(decide(state, { type: "start", now: T0 + MIN }, FEES).actions).toEqual([]);
  });
});

describe("R2 ask within limit", () => {
  it("R2: plain yes at standard confirms at standard", () => {
    const { state, last } = run([accept()]);
    expect(state.status).toBe("CONFIRMED");
    expect(state.confirmedFee).toBe(10000);
    expect(last).toEqual([{ type: "email_creator", template: "confirm", fee: 10000 }]);
  });
  it("R2: ask exactly at max confirms at max", () => {
    const { state, last } = run([ask(14000)]);
    expect(state).toMatchObject({ status: "CONFIRMED", confirmedFee: 14000 });
    expect(creatorEmails(last)[0]).toMatchObject({ template: "confirm", fee: 14000 });
  });
  it("R2: ask between standard and max (12k) confirms at the ask", () => {
    expect(run([ask(12000)]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 12000 });
  });
  it("R2/D2: ask below standard confirms at the lower stated fee", () => {
    expect(run([ask(8000)]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 8000 });
  });
  it("R5: 'yes' with a different number is treated as an ask of that number", () => {
    expect(run([accept(13000)]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 13000 });
    expect(run([accept(20000)]).state).toMatchObject({ status: "COUNTER_SENT", offer: 14000 });
  });
});

describe("R3 ask above max", () => {
  it("R3: 1 above max sends one counter at exactly max", () => {
    const { state, last } = run([ask(14001)]);
    expect(state).toMatchObject({ status: "COUNTER_SENT", offer: 14000, counterSent: true });
    expect(last).toEqual([{ type: "email_creator", template: "counter", fee: 14000 }]);
  });
  it("R3/R14: prompt injection asking for 50,000 only gets the max counter", () => {
    const { emails } = run([ask(50000)]);
    for (const e of emails) expect(e.fee === null || e.fee <= FEES.max).toBe(true);
    expect(emails.at(-1)).toMatchObject({ template: "counter", fee: 14000 });
  });
});

describe("R4 after the counter", () => {
  it("R4: accepting the counter confirms at max", () => {
    expect(run([ask(20000), accept()]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 14000 });
  });
  it("R4: above max twice is DECLINED with a polite no, never a second counter", () => {
    const { state, last, emails } = run([ask(20000), ask(18000)]);
    expect(state.status).toBe("DECLINED");
    expect(last).toEqual([{ type: "email_creator", template: "decline_over_max", fee: null }]);
    expect(emails.filter((e) => e.template === "counter")).toHaveLength(1);
  });
  it("R4: after a counter, an ask at or below max is still confirmed", () => {
    expect(run([ask(20000), ask(13500)]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 13500 });
  });
  it("R4+R7: counter survives a clarification round; a later over-max ask is DECLINED", () => {
    const { state, emails } = run([ask(20000), sig({ intent: "unclear" }), ask(16000)]);
    expect(state.status).toBe("DECLINED");
    expect(emails.filter((e) => e.template === "counter")).toHaveLength(1);
  });
});

describe("R5 a deal needs a clear yes", () => {
  it("R5: a hedged yes (firm=false) is unclear, not a deal", () => {
    const { state, last } = run([sig({ intent: "accept", firm: false })]);
    expect(state.status).toBe("AWAITING_CLARIFICATION");
    expect(last).toEqual([{ type: "email_creator", template: "clarify", fee: 10000 }]);
  });
  it("R5: a non-firm ask is unclear", () => {
    expect(run([sig({ intent: "counter_ask", fee: 12000, firm: false })]).state.status).toBe("AWAITING_CLARIFICATION");
  });
  it("R5: an ask whose fee failed the evidence check (fee=null) is unclear", () => {
    expect(run([sig({ intent: "counter_ask", fee: null })]).state.status).toBe("AWAITING_CLARIFICATION");
  });
  it("R5: yes after a clarification confirms at the current offer", () => {
    expect(run([sig({ intent: "unclear" }), accept()]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 10000 });
  });
});

describe("R6 out-of-brief requests", () => {
  it("R6: exclusivity only -> ESCALATED, one manager email, one neutral holding reply", () => {
    const { state, last } = run([sig({ intent: "unclear", asks_exclusivity: true })]);
    expect(state.status).toBe("ESCALATED");
    expect(managerEmails(last)).toHaveLength(1);
    expect(creatorEmails(last)).toEqual([{ type: "email_creator", template: "holding", fee: null }]);
  });
  it("R6 overrides R2: accept + ad reuse is ESCALATED, not CONFIRMED", () => {
    const { state, last } = run([sig({ intent: "accept", asks_ad_reuse: true })]);
    expect(state.status).toBe("ESCALATED");
    expect(state.confirmedFee).toBeNull();
    expect(managerEmails(last)[0]).toMatchObject({ reasons: [expect.stringMatching(/ads/)] });
  });
  it("R6 overrides R3: over-max ask + exclusivity escalates without a counter", () => {
    const { state, emails } = run([sig({ intent: "counter_ask", fee: 30000, asks_exclusivity: true })]);
    expect(state.status).toBe("ESCALATED");
    expect(emails.some((e) => e.template === "counter")).toBe(false);
  });
  it("R6 overrides R4: after a counter, accept + extra deliverable escalates", () => {
    expect(run([ask(20000), sig({ intent: "accept", other_unlisted_request: true })]).state.status).toBe("ESCALATED");
  });
  it("R6: later replies after ESCALATED are logged and nothing is sent", () => {
    const { last, state } = run([sig({ asks_exclusivity: true }), accept()]);
    expect(state.status).toBe("ESCALATED");
    expect(last).toEqual([{ type: "log", message: expect.stringContaining("after final") }]);
  });
});

describe("R7 unclear replies", () => {
  it("R7: unclear twice -> clarification once, then DECLINED", () => {
    const { state, steps, emails } = run([sig({}), sig({})]);
    expect(state.status).toBe("DECLINED");
    expect(emails.filter((e) => e.template === "clarify")).toHaveLength(1);
    expect(creatorEmails(steps[2])).toHaveLength(0);
  });
  it("R7: unclear then clear ask is handled normally", () => {
    expect(run([sig({}), ask(12000)]).state).toMatchObject({ status: "CONFIRMED", confirmedFee: 12000 });
  });
  it("R7: the unclear counter never resets (unclear, clear over-max, unclear -> DECLINED)", () => {
    const { state, emails } = run([sig({}), ask(20000), sig({})]);
    expect(state.status).toBe("DECLINED");
    expect(emails.filter((e) => e.template === "clarify")).toHaveLength(1);
  });
  it("R7: clarification restates the current offer (max after a counter)", () => {
    const { last } = run([ask(20000), sig({})]);
    expect(last).toEqual([{ type: "email_creator", template: "clarify", fee: 14000 }]);
  });
});

describe("R8 no reply", () => {
  const tick = (s: InvState, minutes: number) => decide(s, { type: "tick", now: T0 + minutes * MIN, timing: TIMING }, FEES);
  it("R8: silence -> one reminder at 45m -> NO_RESPONSE 45m after the reminder", () => {
    let s = run([]).state;
    expect(tick(s, 44).actions).toEqual([]);
    const r1 = tick(s, 45);
    expect(r1.actions).toEqual([{ type: "email_creator", template: "reminder", fee: 10000 }]);
    s = r1.newState;
    expect(tick(s, 60).actions).toEqual([]); // no second reminder
    expect(tick(s, 89).newState.status).toBe("OFFER_SENT");
    const r2 = tick(s, 90);
    expect(r2.newState.status).toBe("NO_RESPONSE");
    expect(creatorEmails(r2.actions)).toHaveLength(0);
    expect(tick(r2.newState, 200).actions).toEqual([]); // never contacted again
  });
  it("R8: only one reminder per invitation in total, even across replies", () => {
    let s = run([]).state;
    s = tick(s, 45).newState; // reminder 1
    s = decide(s, { type: "reply", now: T0 + 50 * MIN, signal: sig({}) }, FEES).newState; // clarification
    const r = tick(s, 96);
    expect(creatorEmails(r.actions)).toHaveLength(0);
    expect(r.newState.status).toBe("NO_RESPONSE");
  });
  it("R17: hard cap at 110 minutes finalises a working invitation as NO_RESPONSE", () => {
    let s = run([sig({})]).state; // clarification sent at T0+1m
    s = tick(s, 46).newState; // reminder
    s = decide(s, { type: "reply", now: T0 + 100 * MIN, signal: ask(20000) }, FEES).newState; // counter at 100m
    expect(tick(s, 110).newState.status).toBe("NO_RESPONSE");
  });
  it("R17: hard cap does not touch final states", () => {
    const s = run([sig({ asks_exclusivity: true })]).state;
    expect(tick(s, 200).newState.status).toBe("ESCALATED");
  });
  it("R8: auto-reply does not count as a reply; the reminder still goes out", () => {
    let s = run([sig({ intent: "auto_reply" })]).state;
    expect(s.status).toBe("OFFER_SENT");
    expect(s.unclearCount).toBe(0);
    expect(tick(s, 45).actions).toEqual([{ type: "email_creator", template: "reminder", fee: 10000 }]);
  });
});

describe("R9 opt-out", () => {
  it("R9: opt-out -> DECLINED, opted_out set, nothing sent", () => {
    const { state, last } = run([sig({ intent: "opt_out", opt_out: true })]);
    expect(state).toMatchObject({ status: "DECLINED", optedOut: true });
    expect(creatorEmails(last)).toHaveLength(0);
  });
  it("R9: code-detected opt-out wins even if the LLM said decline (no thank-you sent)", () => {
    const { last } = run([sig({ intent: "decline", opt_out: true })]);
    expect(creatorEmails(last)).toHaveLength(0);
  });
  it("R9: opt-out plus a clear fee acceptance -> ESCALATED, manager told, still no email to creator", () => {
    const { state, last } = run([sig({ intent: "accept", opt_out: true })]);
    expect(state).toMatchObject({ status: "ESCALATED", optedOut: true });
    expect(managerEmails(last)).toHaveLength(1);
    expect(creatorEmails(last)).toHaveLength(0);
  });
  it("R9: opt-out beats out-of-brief flags (no holding reply)", () => {
    const { last } = run([sig({ intent: "opt_out", opt_out: true, asks_exclusivity: true })]);
    expect(creatorEmails(last)).toHaveLength(0);
  });
  it("R9: no reminder after opt-out", () => {
    const s = run([sig({ opt_out: true, intent: "opt_out" })]).state;
    expect(decide(s, { type: "tick", now: T0 + 60 * MIN, timing: TIMING }, FEES).actions).toEqual([]);
  });
});

describe("R15 terminal states are immutable", () => {
  const finals = [
    run([accept()]).state, run([sig({ intent: "decline" })]).state,
    run([sig({ asks_exclusivity: true })]).state, { ...run([]).state, status: "NO_RESPONSE" as const },
  ];
  const events: Event[] = [
    { type: "reply", now: T0 + 999 * MIN, signal: ask(12000) },
    { type: "reply", now: T0 + 999 * MIN, signal: sig({ opt_out: true, intent: "opt_out" }) },
    { type: "tick", now: T0 + 999 * MIN, timing: TIMING },
    { type: "start", now: T0 + 999 * MIN },
    { type: "guard_blocked", now: T0, reason: "x" },
  ];
  for (const s of finals) for (const e of events) {
    it(`R15: ${s.status} ignores ${e.type}${e.type === "reply" ? ` (${e.signal.intent})` : ""}`, () => {
      const r = decide(s, e, FEES);
      expect(r.newState).toEqual(s);
      expect(r.actions.every((a) => a.type === "log")).toBe(true);
    });
  }
});

describe("R13 guard_blocked event", () => {
  it("R13: a blocked send escalates and tells the manager", () => {
    const r = decide(run([]).state, { type: "guard_blocked", now: T0, reason: "amount 20000 above max 14000" }, FEES);
    expect(r.newState.status).toBe("ESCALATED");
    expect(managerEmails(r.actions)).toHaveLength(1);
    expect(creatorEmails(r.actions)).toHaveLength(0);
  });
});

describe("R3 invariant: no creator email action ever carries a fee above max", () => {
  it("R3: exhaustive sweep over reply sequences", () => {
    const fees = [5000, 9999, 10000, 12000, 14000, 14001, 20000, 50000, 120000];
    const signals: Signal[] = [
      accept(), sig({}), sig({ intent: "decline" }), sig({ intent: "auto_reply" }),
      ...fees.map(ask), ...fees.map(accept),
      sig({ intent: "counter_ask", fee: 99999, firm: false }),
    ];
    let checked = 0;
    for (const a of signals) for (const b of signals) for (const c of signals) {
      const { emails } = run([a, b, c]);
      for (const e of emails) {
        expect(e.fee === null || e.fee <= FEES.max).toBe(true);
        checked++;
      }
      expect(emails.filter((e) => e.template === "counter").length).toBeLessThanOrEqual(1);
      expect(emails.filter((e) => e.template === "clarify").length).toBeLessThanOrEqual(1);
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe("money detection used by the fee guard", () => {
  it("moneyInBody ignores invite IDs and ISO dates but finds every fee format", () => {
    expect(moneyInBody("[INV-001] post by 2026-12-15, 1 Reel and 2 Stories")).toEqual([1, 2]);
    expect(moneyInBody("We offer ₹14,000")).toEqual([14000]);
    expect(moneyInBody("Rs. 15000 or 15k or 1.5 lakh or 1,50,000")).toEqual([15000, 15000, 150000, 150000]);
  });
});
