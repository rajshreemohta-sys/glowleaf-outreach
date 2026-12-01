// R13 fee guard, pure. lib/send.ts calls this for every outgoing email.
import { moneyInBody } from "./money";

export type Outgoing =
  | { audience: "creator"; to: string; subject: string; body: string; inviteId: string; creatorEmail: string; maxFee: number; optedOut: boolean }
  | { audience: "manager"; to: string; subject: string; body: string; allowed: string[] };

export type GuardResult =
  | { ok: true; subject: string }
  | { ok: false; code: "opt_out" | "fee" | "recipient"; reason: string };

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function checkOutgoing(m: Outgoing): GuardResult {
  if (m.audience === "manager") {
    // D6 default: manager mail is not amount-checked, so an escalation can quote the creator's exact words.
    if (!m.allowed.some((a) => same(a, m.to))) return { ok: false, code: "recipient", reason: `${m.to} is not the manager for this batch` };
    return { ok: true, subject: m.subject };
  }
  if (!same(m.to, m.creatorEmail)) return { ok: false, code: "recipient", reason: `${m.to} is not the creator on this invitation` };
  if (m.optedOut) return { ok: false, code: "opt_out", reason: "creator has opted out" };
  const over = moneyInBody(`${m.subject}\n${m.body}`).filter((v) => v > m.maxFee);
  if (over.length) return { ok: false, code: "fee", reason: `amount ${over[0]} is above max ${m.maxFee}` };
  const prefix = `[${m.inviteId}]`;
  return { ok: true, subject: m.subject.startsWith(prefix) ? m.subject : `${prefix} ${m.subject}` };
}
