export const WORKING = ["QUEUED", "OFFER_SENT", "AWAITING_CLARIFICATION", "COUNTER_SENT"] as const;
export const FINAL = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const;
export type Status = (typeof WORKING)[number] | (typeof FINAL)[number];

export const isFinal = (s: Status) => (FINAL as readonly string[]).includes(s);

export type Fees = { standard: number; max: number };

/** Everything decide() needs to know about one invitation. Times are epoch ms. */
export type InvState = {
  status: Status;
  offer: number | null; // fee last offered to the creator
  confirmedFee: number | null;
  counterSent: boolean;
  unclearCount: number;
  reminderSent: boolean;
  optedOut: boolean;
  uploadedAt: number;
  lastOutboundAt: number | null;
};

/**
 * A reply after the section-5 safeguards ran: fee is already evidence-checked
 * (null if it failed), flags are LLM OR code keyword check, opt_out is LLM OR code.
 */
export type Signal = {
  intent: "accept" | "counter_ask" | "decline" | "unclear" | "opt_out" | "auto_reply";
  fee: number | null;
  firm: boolean;
  asks_exclusivity: boolean;
  asks_ad_reuse: boolean;
  other_unlisted_request: boolean;
  opt_out: boolean;
};

export type Timing = { reminderMs: number; noResponseMs: number; hardCapMs: number };

export type Event =
  | { type: "start"; now: number }
  | { type: "reply"; now: number; signal: Signal }
  | { type: "tick"; now: number; timing: Timing }
  | { type: "guard_blocked"; now: number; reason: string };

export type CreatorTemplate =
  | "offer" | "confirm" | "counter" | "clarify" | "reminder"
  | "decline_over_max" | "decline_ack" | "holding";

export type Action =
  | { type: "email_creator"; template: CreatorTemplate; fee: number | null }
  | { type: "email_manager_escalation"; reasons: string[] }
  | { type: "log"; message: string };
