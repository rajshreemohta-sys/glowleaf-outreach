// R13: the one function all outgoing mail goes through.
import { and, eq, gte, sql } from "drizzle-orm";
import { schema, type Tx } from "./db";
import { checkOutgoing, type Outgoing } from "./guard";
import { sendMail } from "./mailer";
import { dailyCap, envEmailMode } from "./config";

export type SendMeta = { kind: string; batchId: string | null; invitationId: number | null };
export type SendResult = { result: "sent" | "dry" | "blocked" | "failed" | "capped"; code?: string; reason?: string };

// Tests can swap the transport; production uses Gmail SMTP.
let transport: typeof sendMail = sendMail;
export const setTransportForTests = (t: typeof sendMail) => { transport = t; };

export async function getEmailMode(tx: Tx): Promise<"live" | "dry"> {
  if (envEmailMode() === "dry") return "dry";
  const [row] = await tx.select().from(schema.settings).where(eq(schema.settings.key, "email_mode"));
  return row?.value === "dry" ? "dry" : "live";
}

function istDayStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000);
}

export async function sentToday(tx: Tx): Promise<number> {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(schema.outbound)
    .where(and(eq(schema.outbound.result, "sent"), gte(schema.outbound.createdAt, istDayStart())));
  return r.n;
}

export async function send(tx: Tx, msg: Outgoing, meta: SendMeta): Promise<SendResult> {
  const log = async (result: SendResult["result"], detail: string | null, subject = msg.subject) => {
    await tx.insert(schema.outbound).values({
      batchId: meta.batchId, invitationId: meta.invitationId, toAddr: msg.to, subject, body: msg.body,
      kind: meta.kind, result, detail,
    });
  };

  // Re-check the opt-out list at send time (R9), not just the flag on the invitation.
  if (msg.audience === "creator") {
    const [o] = await tx.select().from(schema.optOuts).where(eq(schema.optOuts.email, msg.to.trim().toLowerCase()));
    if (o) msg = { ...msg, optedOut: true };
  }

  const g = checkOutgoing(msg);
  if (!g.ok) {
    await log("blocked", `${g.code}: ${g.reason}`);
    await tx.insert(schema.events).values({
      batchId: meta.batchId, invitationId: meta.invitationId, type: "send_blocked",
      message: `Did not send "${msg.subject}" to ${msg.to}: ${g.reason}`, data: { code: g.code, kind: meta.kind },
    });
    return { result: "blocked", code: g.code, reason: g.reason };
  }

  if ((await sentToday(tx)) >= dailyCap()) {
    await log("capped", `daily cap ${dailyCap()} reached`, g.subject);
    await tx.insert(schema.events).values({
      batchId: meta.batchId, invitationId: meta.invitationId, type: "send_capped",
      message: `Daily email cap (${dailyCap()}) reached; "${g.subject}" to ${msg.to} was not sent.`,
    });
    return { result: "capped", reason: "daily cap reached" };
  }

  if ((await getEmailMode(tx)) === "dry") {
    await log("dry", null, g.subject);
    return { result: "dry" };
  }

  try {
    const r = await transport({ to: msg.to, subject: g.subject, text: msg.body });
    await log("sent", r.messageId, g.subject);
    return { result: "sent" };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await log("failed", reason, g.subject);
    await tx.insert(schema.events).values({
      batchId: meta.batchId, invitationId: meta.invitationId, type: "send_failed",
      message: `Sending "${g.subject}" to ${msg.to} failed: ${reason}`,
    });
    return { result: "failed", reason };
  }
}
