// Fixed email templates. Fees come only from the database via `fee`. The LLM never writes here.
import type { CreatorTemplate } from "./types";

export type InvCtx = {
  invite_id: string; creatorName: string; creatorEmail: string; campaign: string;
  deliverables: string; postDeadline: string; standardFee: number; maxFee: number;
  offer: number | null; counterSent: boolean; status: string;
};
export type Email = { subject: string; body: string };

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const SIGN = "\n\nWarm regards,\nGlowleaf Partnerships";
const brief = (c: InvCtx) => `Campaign: ${c.campaign}\nDeliverables: ${c.deliverables}\nPost by: ${c.postDeadline}`;

export function creatorEmail(t: CreatorTemplate, c: InvCtx, fee: number | null): Email {
  const hi = `Hi ${c.creatorName},\n\n`;
  const need = () => { if (fee === null) throw new Error(`template ${t} needs a fee`); return rupees(fee); };
  const s = (x: string) => `[${c.invite_id}] ${x}`;
  switch (t) {
    case "offer": return {
      subject: s(`Collaboration invite: ${c.campaign}`),
      body: `${hi}Glowleaf would love to collaborate with you.\n\n${brief(c)}\nFee: ${need()}\n\nReply "yes" to accept this fee, or reply with the fee you'd like.${SIGN}`,
    };
    case "confirm": return {
      subject: s(`Confirmed: ${c.campaign}`),
      body: `${hi}You're confirmed for ${c.campaign} at ${need()}.\n\n${brief(c)}\n\nThank you, we're excited to work with you!${SIGN}`,
    };
    case "counter": return {
      subject: s(`Our best offer: ${c.campaign}`),
      body: `${hi}Thank you for your reply. The best we can offer for this campaign is ${need()}.\n\n${brief(c)}\n\nReply "yes" to accept this fee.${SIGN}`,
    };
    case "clarify": return {
      subject: s(`Quick check: ${c.campaign}`),
      body: `${hi}Thanks for getting back to us. Just to be sure we understand: our current offer is ${need()}.\n\nCould you reply "yes" to accept, "no" to decline, or tell us a single fee?${SIGN}`,
    };
    case "reminder": return {
      subject: s(`Reminder: ${c.campaign}`),
      body: `${hi}A gentle reminder about our invitation.\n\n${brief(c)}\nFee: ${need()}\n\nReply "yes" to accept, or tell us the fee you'd like.${SIGN}`,
    };
    case "decline_over_max": return {
      subject: s(`Re: ${c.campaign}`),
      body: `${hi}Thank you for considering this. Unfortunately we can't go higher for this campaign, so we'll have to pass this time. We hope to work together in future.${SIGN}`,
    };
    case "decline_ack": return {
      subject: s(`Re: ${c.campaign}`),
      body: `${hi}Thanks for letting us know. We hope to work together in future.${SIGN}`,
    };
    case "holding": return {
      subject: s(`Re: ${c.campaign}`),
      body: `${hi}Thanks for your reply. We've passed it to our brand manager, who will get back to you.${SIGN}`,
    };
  }
}

export const escalationSubject = (inviteId: string) => `ESCALATION [${inviteId}]`;

export function escalationEmail(c: InvCtx, reasons: string[], creatorMessage: string | null): Email {
  return {
    subject: escalationSubject(c.invite_id),
    body: [
      `An invitation needs your decision. Nothing has been agreed or refused.`,
      ``,
      `Invite: ${c.invite_id}`,
      `Creator: ${c.creatorName}`,
      `Email: ${c.creatorEmail}`,
      `Campaign: ${c.campaign}`,
      `Deliverables: ${c.deliverables}`,
      `Post by: ${c.postDeadline}`,
      ``,
      `What was asked: ${reasons.join("; ")}`,
      ``,
      `Fee state: standard ${c.standardFee}, approved max ${c.maxFee}, last offer ${c.offer ?? "none"}, counter sent: ${c.counterSent ? "yes" : "no"}`,
      ``,
      `Creator's exact message:`,
      `----------`,
      creatorMessage ?? "(no message: raised by the system)",
      `----------`,
    ].join("\n"),
  };
}

export const FILE_PROBLEMS_SUBJECT = "Creator outreach: file has problems";

export function fileProblemsEmail(filename: string | null, errors: { sheet: string; row: number | null; column: string | null; message: string }[]): Email {
  const lines = errors.map((e) => `- ${e.sheet}${e.row ? `, row ${e.row}` : ""}${e.column ? `, column ${e.column}` : ""}: ${e.message}`);
  return {
    subject: FILE_PROBLEMS_SUBJECT,
    body: `The roster${filename ? ` "${filename}"` : ""} could not be used. No emails were sent to any creator.\n\nPlease fix these problems and upload again:\n\n${lines.join("\n")}`,
  };
}
