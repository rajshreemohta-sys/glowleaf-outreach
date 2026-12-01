// I/O around the pure rulebook: load state, lock the row, decide(), persist, send.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Tx } from "./db";
import { decide, initialState } from "./decide";
import { classify, type Classified } from "./classify";
import { parseRoster, type RosterError } from "./roster";
import { send } from "./send";
import { creatorEmail, escalationEmail, fileProblemsEmail, type InvCtx } from "./templates";
import { allFinal, buildSummaries } from "./summary";
import { fallbackManager, timing } from "./config";
import { istIso } from "./time";
import { isFinal, type Action, type Event, type InvState, type Status } from "./types";

type InvRow = typeof schema.invitations.$inferSelect;

/** Runs fn over items with at most `limit` in flight, starting nothing new after `deadline` (ms epoch). */
async function forEachLimited<T>(items: T[], limit: number, deadline: number, fn: (x: T) => Promise<void>): Promise<T[]> {
  const skipped: T[] = [];
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const x = items[i++];
      if (Date.now() > deadline) { skipped.push(x); continue; }
      await fn(x);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return skipped;
}

/** Offers go out 4 at a time. Anything not started within this budget stays QUEUED and the next /api/tick sends it. */
export const OFFER_CONCURRENCY = 4;
export const UPLOAD_SEND_BUDGET_MS = 40_000;

const stateOf = (r: InvRow, uploadedAt: Date): InvState => ({
  status: r.status as Status, offer: r.offer, confirmedFee: r.confirmedFee, counterSent: r.counterSent,
  unclearCount: r.unclearCount, reminderSent: r.reminderSent, optedOut: r.optedOut,
  uploadedAt: uploadedAt.getTime(), lastOutboundAt: r.lastOutboundAt ? r.lastOutboundAt.getTime() : null,
});
const patchOf = (s: InvState) => ({
  status: s.status, offer: s.offer, confirmedFee: s.confirmedFee, counterSent: s.counterSent,
  unclearCount: s.unclearCount, reminderSent: s.reminderSent, optedOut: s.optedOut,
  lastOutboundAt: s.lastOutboundAt === null ? null : new Date(s.lastOutboundAt), updatedAt: new Date(),
});
const ctxOf = (r: InvRow): InvCtx => ({
  invite_id: r.inviteId, creatorName: r.creatorName, creatorEmail: r.creatorEmail, campaign: r.campaign,
  deliverables: r.deliverables, postDeadline: r.postDeadline, standardFee: r.standardFee, maxFee: r.maxFee,
  offer: r.offer, counterSent: r.counterSent, status: r.status,
});

async function event(tx: Tx, batchId: string | null, invitationId: number | null, type: string, message: string, data?: unknown) {
  await tx.insert(schema.events).values({ batchId, invitationId, type, message, data: data ?? null });
}

/**
 * Apply one event to one invitation inside a transaction with the row locked (R15).
 * Emails are sent inside the lock so two replies can never race each other.
 */
export async function applyEvent(invitationId: number, ev: Event, creatorMessage: string | null = null) {
  return db().transaction(async (tx) => {
    const [row] = await tx.select().from(schema.invitations).where(eq(schema.invitations.id, invitationId)).for("update");
    if (!row) throw new Error(`invitation ${invitationId} not found`);
    const [batch] = await tx.select().from(schema.batches).where(eq(schema.batches.id, row.batchId));
    const fees = { standard: row.standardFee, max: row.maxFee };

    let { newState, actions } = decide(stateOf(row, batch.uploadedAt), ev, fees);
    let current = { ...row, ...patchOf(newState) };
    await tx.update(schema.invitations).set(patchOf(newState)).where(eq(schema.invitations.id, row.id));
    if (newState.optedOut && !row.optedOut) {
      await tx.insert(schema.optOuts).values({ email: row.creatorEmail.toLowerCase() }).onConflictDoNothing();
    }
    if (newState.status !== row.status) {
      await event(tx, row.batchId, row.id, "status", `${row.status} → ${newState.status}`, { from: row.status, to: newState.status });
    }

    // Run actions. A fee-guard block feeds back into decide() as a guard_blocked event (R13).
    const queue: Action[] = [...actions];
    while (queue.length) {
      const a = queue.shift()!;
      if (a.type === "log") { await event(tx, row.batchId, row.id, "decision", a.message); continue; }
      if (a.type === "email_manager_escalation") {
        const e = escalationEmail(ctxOf(current), a.reasons, creatorMessage);
        await send(tx, { audience: "manager", to: row.managerEmail, subject: e.subject, body: e.body, allowed: [row.managerEmail] },
          { kind: "escalation", batchId: row.batchId, invitationId: row.id });
        continue;
      }
      const e = creatorEmail(a.template, ctxOf(current), a.fee);
      const r = await send(tx, {
        audience: "creator", to: row.creatorEmail, subject: e.subject, body: e.body, inviteId: row.inviteId,
        creatorEmail: row.creatorEmail, maxFee: row.maxFee, optedOut: current.optedOut,
      }, { kind: a.template, batchId: row.batchId, invitationId: row.id });
      if (r.result === "blocked" && r.code === "fee") {
        // The blocked email never reached the creator, so the status change it announced
        // (e.g. CONFIRMED) did not really happen: undo it, then escalate (R13).
        const undone: InvState = { ...newState, status: row.status as Status, confirmedFee: row.confirmedFee };
        const g = decide(undone, { type: "guard_blocked", now: Date.now(), reason: r.reason ?? "fee guard" }, fees);
        newState = g.newState;
        current = { ...current, ...patchOf(newState) };
        await tx.update(schema.invitations).set(patchOf(newState)).where(eq(schema.invitations.id, row.id));
        await event(tx, row.batchId, row.id, "status", `→ ${newState.status} (fee guard)`, { to: newState.status });
        queue.push(...g.actions);
      }
    }
    return current;
  });
}

// ---------- Upload (R12, R1)

export type UploadResult = { ok: boolean; batch_id: string | null; errors: RosterError[]; invitations?: { invite_id: string; status: string }[] };

export async function uploadRoster(bytes: Uint8Array, filename: string | null): Promise<UploadResult> {
  const parsed = parseRoster(bytes);
  const batchId = randomUUID();
  const d = db();

  if (!parsed.ok) {
    await d.transaction(async (tx) => {
      await tx.insert(schema.batches).values({ id: batchId, status: "BLOCKED", filename, errors: parsed.errors });
      await event(tx, batchId, null, "blocked", `Upload blocked: ${parsed.errors.length} problem(s). Nothing sent to creators.`, parsed.errors);
      const to = parsed.managerEmail ?? fallbackManager();
      if (to) {
        const e = fileProblemsEmail(filename, parsed.errors);
        await send(tx, { audience: "manager", to, subject: e.subject, body: e.body, allowed: [to] }, { kind: "file_problems", batchId, invitationId: null });
      } else {
        await event(tx, batchId, null, "warning", "No valid manager email in the file and MANAGER_FALLBACK_EMAIL is not set; problem report not emailed.");
      }
    });
    return { ok: false, batch_id: batchId, errors: parsed.errors };
  }

  const byId = new Map(parsed.creators.map((c) => [c.creator_id.toUpperCase(), c]));
  const ids = await d.transaction(async (tx) => {
    await tx.insert(schema.batches).values({ id: batchId, status: "ACTIVE", filename, errors: [] });
    const optedOut = new Set((await tx.select().from(schema.optOuts)).map((o) => o.email));
    const rows = await tx.insert(schema.invitations).values(parsed.invitations.map((i) => {
      const c = byId.get(i.creator_id.toUpperCase())!;
      const out = optedOut.has(c.email.toLowerCase());
      return {
        batchId, inviteId: i.invite_id, rowNumber: i.row, creatorId: c.creator_id, creatorName: c.name, creatorEmail: c.email,
        niche: c.niche, standardFee: c.standard_fee, maxFee: c.max_fee, campaign: i.campaign, deliverables: i.deliverables,
        postDeadline: i.post_deadline, managerEmail: i.manager_email,
        status: out ? "DECLINED" : "QUEUED", optedOut: out,
      };
    })).returning({ id: schema.invitations.id, status: schema.invitations.status, inviteId: schema.invitations.inviteId });
    await event(tx, batchId, null, "upload", `Roster accepted: ${rows.length} invitation(s).`);
    for (const r of rows) if (r.status === "DECLINED") await event(tx, batchId, r.id, "decision", "Creator previously opted out; not contacted.");
    return rows;
  });

  // Offers in parallel (R14 time budget): never let the upload request run into the 60 s function limit.
  const queued = ids.filter((r) => r.status === "QUEUED");
  const left = await forEachLimited(queued, OFFER_CONCURRENCY, Date.now() + UPLOAD_SEND_BUDGET_MS, async (r) => {
    try {
      await applyEvent(r.id, { type: "start", now: Date.now() });
    } catch (e) {
      await event(d, batchId, r.id, "warning", `Offer not sent yet (${e instanceof Error ? e.message : String(e)}); the next tick will retry.`);
    }
  });
  if (left.length) await event(d, batchId, null, "warning", `${left.length} offer(s) left QUEUED to stay within the time limit; the next tick sends them.`);
  await maybeSendSummary(batchId);
  const inv = await d.select({ invite_id: schema.invitations.inviteId, status: schema.invitations.status })
    .from(schema.invitations).where(eq(schema.invitations.batchId, batchId)).orderBy(asc(schema.invitations.rowNumber));
  return { ok: true, batch_id: batchId, errors: [], invitations: inv };
}

// ---------- Replies (R15, R16)

export type ReplyInput = { from: string; subject: string; body: string; messageId?: string | null; source: "api" | "imap"; autoSubmitted?: boolean };
export type ReplyResult = {
  ok: boolean; outcome: "processed" | "duplicate" | "unmatched" | "final";
  invite_id: string | null; batch_id: string | null; status: string | null; fee: number | null;
  classification?: Pick<Classified, "intent" | "fee" | "firm" | "asks_exclusivity" | "asks_ad_reuse" | "other_unlisted_request" | "opt_out" | "notes">;
  reason?: string;
};

export const addressOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
export const inviteIdOf = (subject: string) => subject.match(/\[([^\[\]\s]+)\]/)?.[1] ?? null;

export async function processReply(input: ReplyInput): Promise<ReplyResult> {
  const d = db();
  const messageId = (input.messageId || `api-${randomUUID()}`).trim();
  const from = addressOf(input.from);
  const inviteId = inviteIdOf(input.subject);

  const inserted = await d.insert(schema.inbound).values({
    messageId, source: input.source, fromAddr: from, subject: input.subject, body: input.body, outcome: "pending",
  }).onConflictDoNothing().returning({ id: schema.inbound.messageId });
  if (inserted.length === 0) {
    return { ok: true, outcome: "duplicate", invite_id: inviteId, batch_id: null, status: null, fee: null, reason: `message ${messageId} was already processed` };
  }
  const setOutcome = (outcome: string, invitationId: number | null = null) =>
    d.update(schema.inbound).set({ outcome, invitationId }).where(eq(schema.inbound.messageId, messageId));

  // R16: invite ID from the subject AND the sender must be that creator.
  const [inv] = inviteId ? await d.select().from(schema.invitations)
    .innerJoin(schema.batches, eq(schema.invitations.batchId, schema.batches.id))
    .where(and(sql`upper(${schema.invitations.inviteId}) = upper(${inviteId})`, sql`lower(${schema.invitations.creatorEmail}) = ${from}`))
    .orderBy(desc(schema.batches.createdAt)).limit(1) : [];
  if (!inv) {
    const reason = !inviteId ? "no [INV-xxx] in subject" : `no invitation ${inviteId} for sender ${from}`;
    await setOutcome("unmatched");
    await event(d, null, null, "unmatched", `Unmatched inbound message ignored: ${reason}.`, { messageId, from, subject: input.subject });
    return { ok: true, outcome: "unmatched", invite_id: inviteId, batch_id: null, status: null, fee: null, reason };
  }
  const row = inv.invitations;

  if (isFinal(row.status as Status)) {
    await setOutcome("final", row.id);
    await event(d, row.batchId, row.id, "late_reply", `Reply after final status ${row.status} logged; not acted on.`, { messageId, body: input.body.slice(0, 2000) });
    return { ok: true, outcome: "final", invite_id: row.inviteId, batch_id: row.batchId, status: row.status, fee: row.confirmedFee };
  }

  const c = await classify(input.body, input.subject);
  if (input.autoSubmitted && c.intent !== "opt_out") c.intent = "auto_reply";
  const cls = { intent: c.intent, fee: c.fee, firm: c.firm, asks_exclusivity: c.asks_exclusivity, asks_ad_reuse: c.asks_ad_reuse, other_unlisted_request: c.other_unlisted_request, opt_out: c.opt_out, notes: c.notes };
  await event(d, row.batchId, row.id, "reply", `Reply from ${from} classified as ${c.intent}${c.fee ? ` (fee ${c.fee})` : ""}.`, { messageId, body: input.body.slice(0, 4000), classification: cls, llm: c.raw });

  const updated = await applyEvent(row.id, { type: "reply", now: Date.now(), signal: c }, input.body);
  await setOutcome("processed", row.id);
  await maybeSendSummary(row.batchId);
  return { ok: true, outcome: "processed", invite_id: updated.inviteId, batch_id: updated.batchId, status: updated.status, fee: updated.confirmedFee, classification: cls };
}

// ---------- Summary (R11)

export async function maybeSendSummary(batchId: string): Promise<boolean> {
  const d = db();
  const rows = await d.select().from(schema.invitations).where(eq(schema.invitations.batchId, batchId));
  const srows = rows.map((r) => ({ invite_id: r.inviteId, status: r.status as Status, confirmedFee: r.confirmedFee, manager_email: r.managerEmail, row: r.rowNumber }));
  if (!allFinal(srows)) return false;

  // Atomic flag: only the caller that flips summary_sent_at from NULL sends.
  const claimed = await d.update(schema.batches).set({ summarySentAt: new Date(), status: "DONE" })
    .where(and(eq(schema.batches.id, batchId), isNull(schema.batches.summarySentAt), eq(schema.batches.status, "ACTIVE")))
    .returning({ id: schema.batches.id });
  if (claimed.length === 0) return false;

  let failed = false;
  await d.transaction(async (tx) => {
    for (const s of buildSummaries(srows)) {
      const r = await send(tx, { audience: "manager", to: s.to, subject: s.subject, body: s.body, allowed: [s.to] }, { kind: "summary", batchId, invitationId: null });
      if (r.result === "failed" || r.result === "capped") failed = true;
    }
    await event(tx, batchId, null, failed ? "warning" : "summary", failed ? "Summary could not be sent; will retry on the next tick." : "Summary sent to manager(s).");
  });
  if (failed) await d.update(schema.batches).set({ summarySentAt: null, status: "ACTIVE" }).where(eq(schema.batches.id, batchId));
  return !failed;
}

// ---------- Timers (R8, R17)

export async function tickBatch(batchId: string, deadline = Infinity) {
  const d = db();
  const working = await d.select({ id: schema.invitations.id }).from(schema.invitations)
    .where(and(eq(schema.invitations.batchId, batchId), inArray(schema.invitations.status, ["QUEUED", "OFFER_SENT", "AWAITING_CLARIFICATION", "COUNTER_SENT"])));
  const t = timing();
  let checked = 0;
  for (const w of working) {
    if (Date.now() > deadline) break; // R14: the rest wait for the next tick
    await applyEvent(w.id, { type: "tick", now: Date.now(), timing: t });
    checked++;
  }
  const summary = await maybeSendSummary(batchId);
  return { batchId, checked, pending: working.length - checked, summary };
}

export async function tickAll(deadline = Infinity) {
  const active = await db().select({ id: schema.batches.id }).from(schema.batches).where(eq(schema.batches.status, "ACTIVE"));
  const out = [];
  for (const b of active) {
    if (Date.now() > deadline) break;
    out.push(await tickBatch(b.id, deadline));
  }
  return out;
}

/** Demo/test helper (R17): pretend `minutes` have passed for a batch, then run its timers. */
export async function advanceTime(batchId: string, minutes: number) {
  const d = db();
  const ms = Math.round(minutes * 60_000);
  const [b] = await d.select().from(schema.batches).where(eq(schema.batches.id, batchId));
  if (!b) return null;
  await d.update(schema.batches).set({ uploadedAt: new Date(b.uploadedAt.getTime() - ms) }).where(eq(schema.batches.id, batchId));
  await d.update(schema.invitations).set({ lastOutboundAt: sql`${schema.invitations.lastOutboundAt} - make_interval(secs => ${ms / 1000})` })
    .where(eq(schema.invitations.batchId, batchId));
  await event(d, batchId, null, "advance_time", `Clock advanced by ${minutes} minute(s).`);
  return tickBatch(batchId);
}

// ---------- Read model for the API and UI

export async function getBatch(batchId: string) {
  const d = db();
  // Four independent reads in parallel: one round trip instead of four.
  const [[batch], invs, events, emails] = await Promise.all([
    d.select().from(schema.batches).where(eq(schema.batches.id, batchId)),
    d.select().from(schema.invitations).where(eq(schema.invitations.batchId, batchId)).orderBy(asc(schema.invitations.rowNumber)),
    d.select().from(schema.events).where(eq(schema.events.batchId, batchId)).orderBy(asc(schema.events.id)),
    d.select().from(schema.outbound).where(eq(schema.outbound.batchId, batchId)).orderBy(asc(schema.outbound.id)),
  ]);
  if (!batch) return null;
  return {
    batch_id: batch.id, status: batch.status, filename: batch.filename, uploaded_at: istIso(batch.uploadedAt), errors: batch.errors,
    summary_sent_at: istIso(batch.summarySentAt),
    invitations: invs.map((r) => ({
      invite_id: r.inviteId, row: r.rowNumber, creator_id: r.creatorId, creator_name: r.creatorName, creator_email: r.creatorEmail,
      campaign: r.campaign, deliverables: r.deliverables, post_deadline: r.postDeadline, manager_email: r.managerEmail,
      standard_fee: r.standardFee, max_fee: r.maxFee, status: r.status, offer: r.offer,
      fee: r.status === "CONFIRMED" ? r.confirmedFee : null, counter_sent: r.counterSent, unclear_count: r.unclearCount,
      reminder_sent: r.reminderSent, opted_out: r.optedOut, last_outbound_at: istIso(r.lastOutboundAt),
    })),
    timeline: events.map((e) => ({ at: istIso(e.createdAt)!, invitation: invs.find((i) => i.id === e.invitationId)?.inviteId ?? null, type: e.type, message: e.message, data: e.data })),
    emails: emails.map((e) => ({ at: istIso(e.createdAt)!, invitation: invs.find((i) => i.id === e.invitationId)?.inviteId ?? null, to: e.toAddr, subject: e.subject, body: e.body, kind: e.kind, result: e.result, detail: e.detail })),
  };
}

export async function listBatches(limit = 20) {
  const rows = await db().select({ batch_id: schema.batches.id, status: schema.batches.status, filename: schema.batches.filename, uploaded_at: schema.batches.uploadedAt, summary_sent_at: schema.batches.summarySentAt })
    .from(schema.batches).orderBy(desc(schema.batches.createdAt)).limit(limit);
  return rows.map((r) => ({ ...r, uploaded_at: istIso(r.uploaded_at), summary_sent_at: istIso(r.summary_sent_at) }));
}

export type FullBatch = NonNullable<Awaited<ReturnType<typeof getBatch>>>;

const maskEmails = (s: string) => s.replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "$1***@$2");

/**
 * What anyone may see without ADMIN_KEY: batch status and, per invitation, only invite ID, status and
 * confirmed fee. No names, email addresses, email bodies, timeline or fee limits.
 */
export function publicBatch(b: FullBatch) {
  return {
    batch_id: b.batch_id, status: b.status, uploaded_at: b.uploaded_at, summary_sent_at: b.summary_sent_at,
    errors: (b.errors as RosterError[]).map((e) => ({ ...e, message: maskEmails(e.message) })),
    invitations: b.invitations.map((i) => ({ invite_id: i.invite_id, row: i.row, status: i.status, fee: i.fee })),
    redacted: true as const,
  };
}
