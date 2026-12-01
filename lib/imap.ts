// Real inbound mail: poll the Gmail inbox over IMAP from /api/tick (section 6).
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { inArray } from "drizzle-orm";
import { db, schema } from "./db";
import { processReply } from "./pipeline";

export type PollResult = { ok: boolean; scanned: number; processed: number; skipped: number; error?: string };

/** Stops processing new messages after `deadline`; anything left is picked up by the next tick (R14). */
export async function pollInbox(deadline = Infinity): Promise<PollResult> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) return { ok: false, scanned: 0, processed: 0, skipped: 0, error: "GMAIL_USER / GMAIL_APP_PASSWORD not set" };

  const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 20000 });
  let scanned = 0, processed = 0, skipped = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      const since = new Date(Date.now() - 2 * 24 * 3600_000);
      const uids = (await client.search({ since, subject: "INV-" }, { uid: true })) || [];
      const recent = uids.slice(-50);
      if (recent.length === 0) return { ok: true, scanned: 0, processed: 0, skipped: 0 };

      const msgs = await client.fetchAll(recent.join(","), { envelope: true, source: true }, { uid: true });
      scanned = msgs.length;
      const ids = msgs.map((m) => m.envelope?.messageId).filter((x): x is string => !!x);
      const seen = new Set(ids.length ? (await db().select({ id: schema.inbound.messageId }).from(schema.inbound).where(inArray(schema.inbound.messageId, ids))).map((r) => r.id) : []);

      for (const m of msgs) {
        if (Date.now() > deadline) break;
        const messageId = m.envelope?.messageId;
        const from = m.envelope?.from?.[0]?.address?.toLowerCase();
        if (!messageId || !from || !m.source || seen.has(messageId)) { skipped++; continue; }
        if (from === user.toLowerCase()) { skipped++; continue; } // our own sent mail
        const parsed = await simpleParser(m.source);
        const auto = String(parsed.headers.get("auto-submitted") ?? "").toLowerCase();
        await processReply({
          from, subject: parsed.subject ?? m.envelope?.subject ?? "", body: parsed.text ?? "",
          messageId, source: "imap", autoSubmitted: auto !== "" && auto !== "no",
        });
        processed++;
      }
    } finally {
      lock.release();
    }
    await client.logout();
    return { ok: true, scanned, processed, skipped };
  } catch (e) {
    try { client.close(); } catch { /* already closed */ }
    return { ok: false, scanned, processed, skipped, error: e instanceof Error ? e.message : String(e) };
  }
}
