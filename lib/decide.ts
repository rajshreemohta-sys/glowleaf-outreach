// The rulebook (section 4) as one pure function. No I/O, no clock, no randomness.
import { isFinal, type Action, type CreatorTemplate, type Event, type Fees, type InvState, type Signal } from "./types";

export type Decision = { newState: InvState; actions: Action[] };

export function initialState(uploadedAt: number): InvState {
  return {
    status: "QUEUED", offer: null, confirmedFee: null, counterSent: false, unclearCount: 0,
    reminderSent: false, optedOut: false, uploadedAt, lastOutboundAt: null,
  };
}

export function decide(state: InvState, event: Event, fees: Fees): Decision {
  // R15 / R6: final states are immutable. Late replies and ticks are only logged.
  if (isFinal(state.status)) {
    return {
      newState: state,
      actions: event.type === "reply"
        ? [{ type: "log", message: `Reply received after final status ${state.status}; not acted on.` }]
        : [],
    };
  }
  switch (event.type) {
    case "start": return start(state, event.now, fees);
    case "tick": return tick(state, event, fees);
    case "guard_blocked": return {
      newState: { ...state, status: "ESCALATED" },
      actions: [
        { type: "log", message: `Send blocked by fee guard: ${event.reason}` },
        { type: "email_manager_escalation", reasons: [`An outgoing email was blocked by the fee guard (${event.reason}). Nothing was sent to the creator.`] },
      ],
    };
    case "reply": return reply(state, event.signal, event.now, fees);
  }
}

// R1: one offer at exactly standard.
function start(s: InvState, now: number, fees: Fees): Decision {
  if (s.status !== "QUEUED") return { newState: s, actions: [] };
  return sendCreator({ ...s, status: "OFFER_SENT", offer: fees.standard }, "offer", fees.standard, now);
}

function sendCreator(s: InvState, template: CreatorTemplate, fee: number | null, now: number, extra: Action[] = []): Decision {
  return { newState: { ...s, lastOutboundAt: now }, actions: [...extra, { type: "email_creator", template, fee }] };
}

// R8 + R17: one reminder, then NO_RESPONSE; hard cap finalises anything still working.
function tick(s: InvState, e: Extract<Event, { type: "tick" }>, fees: Fees): Decision {
  const { now, timing } = e;
  if (now - s.uploadedAt >= timing.hardCapMs) {
    return { newState: { ...s, status: "NO_RESPONSE" }, actions: [{ type: "log", message: "Hard cap reached; finalised as NO_RESPONSE." }] };
  }
  if (s.status === "QUEUED") return start(s, now, fees);
  if (s.lastOutboundAt === null) return { newState: s, actions: [] };
  const silentFor = now - s.lastOutboundAt;
  if (!s.reminderSent && silentFor >= timing.reminderMs) {
    if (s.optedOut) return { newState: s, actions: [] };
    return sendCreator({ ...s, reminderSent: true }, "reminder", s.offer, now);
  }
  if (s.reminderSent && silentFor >= timing.noResponseMs) {
    return { newState: { ...s, status: "NO_RESPONSE" }, actions: [{ type: "log", message: "No reply after reminder; NO_RESPONSE." }] };
  }
  return { newState: s, actions: [] };
}

function outOfBrief(sig: Signal): string[] {
  const r: string[] = [];
  if (sig.asks_exclusivity) r.push("exclusivity");
  if (sig.asks_ad_reuse) r.push("reuse of content in ads / usage rights");
  if (sig.other_unlisted_request) r.push("a request not covered by the invitation (fee, deliverables, deadline)");
  return r;
}

function reply(s: InvState, sig: Signal, now: number, fees: Fees): Decision {
  const offer = s.offer ?? fees.standard;

  // R9: opt-out. Never email the creator again. If they also accepted a fee, the manager decides.
  if (sig.opt_out || sig.intent === "opt_out") {
    const optedOut = { ...s, optedOut: true };
    const acceptsFee = sig.intent === "accept" || (sig.intent === "counter_ask" && sig.fee !== null);
    if (acceptsFee) {
      return {
        newState: { ...optedOut, status: "ESCALATED" },
        actions: [
          { type: "log", message: "Opt-out together with a fee acceptance; escalated, no email to creator." },
          { type: "email_manager_escalation", reasons: ["creator opted out of email but also appears to accept a fee"] },
        ],
      };
    }
    return { newState: { ...optedOut, status: "DECLINED" }, actions: [{ type: "log", message: "Creator opted out; DECLINED." }] };
  }

  // Section 5.6: auto-replies are logged only and do not count as a reply.
  if (sig.intent === "auto_reply") {
    return { newState: s, actions: [{ type: "log", message: "Auto-reply logged; ignored." }] };
  }

  // R6 overrides R2-R4: anything outside the brief goes to the manager.
  const reasons = outOfBrief(sig);
  if (reasons.length > 0) {
    return sendCreator({ ...s, status: "ESCALATED" }, "holding", null, now, [
      { type: "email_manager_escalation", reasons },
    ]);
  }

  if (sig.intent === "decline") {
    return sendCreator({ ...s, status: "DECLINED" }, "decline_ack", null, now);
  }

  // R5: a deal needs a firm yes to a specific fee.
  if (sig.intent === "accept" && sig.firm) {
    // "Yes" to an offer is yes to that offer's fee. A different number is an ask.
    if (sig.fee === null || sig.fee === offer) return confirm(s, offer, now);
    return ask(s, sig.fee, now, fees);
  }
  if (sig.intent === "counter_ask" && sig.firm && sig.fee !== null) {
    return ask(s, sig.fee, now, fees);
  }

  return unclear(s, offer, now);
}

function confirm(s: InvState, fee: number, now: number): Decision {
  return sendCreator({ ...s, status: "CONFIRMED", confirmedFee: fee }, "confirm", fee, now);
}

// R2 / R3 / R4.
function ask(s: InvState, x: number, now: number, fees: Fees): Decision {
  if (x <= fees.max) return confirm(s, x, now);
  if (s.counterSent) return sendCreator({ ...s, status: "DECLINED" }, "decline_over_max", null, now);
  return sendCreator({ ...s, status: "COUNTER_SENT", offer: fees.max, counterSent: true }, "counter", fees.max, now);
}

// R7: first unclear -> one clarification; second -> DECLINED. Counter never resets.
function unclear(s: InvState, offer: number, now: number): Decision {
  const n = s.unclearCount + 1;
  if (n >= 2) {
    return { newState: { ...s, unclearCount: n, status: "DECLINED" }, actions: [{ type: "log", message: "Second unclear reply; treated as no." }] };
  }
  return sendCreator({ ...s, unclearCount: n, status: "AWAITING_CLARIFICATION" }, "clarify", offer, now);
}
