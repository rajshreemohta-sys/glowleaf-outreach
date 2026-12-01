// R13: the one function all outgoing mail goes through.
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "./db";
import { checkOutgoing, type Outgoing } from "./guard";
import { sendMail } from "./mailer";
import { dailyCap, envEmailMode } from "./config";

export type SendMeta = { kind: string; batchId: string | null; invitationId: number | null };
export type SendResult = { result: "sent" | "dry" | "blocked" | "failed" | "capped"; code?: string; reason?: string };

// Tests can swap the transport; production uses Gmail SMTP.
let transport: typeof sendMail = sendMail;
export const setTransportForTests = (t: typeof sendMail) => { transport = t; };

/** Controlled only by the EMAIL_MODE env var; there is no runtime switch. */
export const getEmailMode = (): "live" | "dry" => envEmailMode();

function istDayStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000);
}

/**
 * R18 daily cap, safe under parallel sends: under a short advisory lock, count today's sent + in-flight
 * emails and, if below the cap, record this one as "sending" (its own small transaction, committed at once).
 * Returns the reserved row id, or null when the cap is reached.
 */
async function reserveDailySlot(msg: Outgoing, subject: string, meta: SendMeta): Promise<number | null> {
  return db().transaction(async (t) => {
    await t.execute(sql`select pg_advisory_xact_lock(727274)`);
    const [r] = await t.select({ n: sql<number>`count(*)::int` }).from(schema.outbound)
      .where(and(inArray(schema.outbound.result, ["sent", "sending"]), gte(schema.outbound.createdAt, istDayStart())));
    if (r.n >= dailyCap()) return null;
    const [row] = await t.insert(schema.outbound).values({ toAddr: msg.to, subject, body: msg.body, kind: meta.kind, result: "sending", detail: null })
      .returning({ id: schema.outbound.id });
    return row.id;
  });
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

  if (getEmailMode() === "dry") {
    await log("dry", null, g.subject);
    return { result: "dry" };
  }

  const slot = await reserveDailySlot(msg, g.subject, meta);
  if (slot === null) {
    await log("capped", `daily cap ${dailyCap()} reached`, g.subject);
    await tx.insert(schema.events).values({
      batchId: meta.batchId, invitationId: meta.invitationId, type: "send_capped",
      message: `Daily email cap (${dailyCap()}) reached; "${g.subject}" to ${msg.to} was not sent.`,
    });
    return { result: "capped", reason: "daily cap reached" };
  }

  const finish = (result: "sent" | "failed", detail: string) => tx.update(schema.outbound)
    .set({ result, detail, batchId: meta.batchId, invitationId: meta.invitationId }).where(eq(schema.outbound.id, slot));
  try {
    const r = await transport({ to: msg.to, subject: g.subject, text: msg.body });
    await finish("sent", r.messageId);
    return { result: "sent" };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await finish("failed", reason);
    await tx.insert(schema.events).values({
      batchId: meta.batchId, invitationId: meta.invitationId, type: "send_failed",
      message: `Sending "${g.subject}" to ${msg.to} failed: ${reason}`,
    });
    return { result: "failed", reason };
  }
}
