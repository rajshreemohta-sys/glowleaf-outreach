// Low-level Gmail SMTP transport. Do not call this directly from app code:
// all app mail goes through lib/send.ts, which applies the R13 guard first.
import nodemailer, { type Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

export type MailResult = { messageId: string; accepted: string[]; rejected: string[]; response: string };

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

let transporter: Transporter<SMTPTransport.SentMessageInfo> | null = null;
function getTransport() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      // Reuse open connections: a fresh TLS + login per message cost ~3-4 s each.
      pool: true,
      maxConnections: 3,
      maxMessages: 100,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
      auth: { user: requireEnv("GMAIL_USER"), pass: requireEnv("GMAIL_APP_PASSWORD").replace(/\s+/g, "") },
    });
  }
  return transporter;
}

export const senderAddress = () => requireEnv("GMAIL_USER");

/** Send one plain-text email. Throws on SMTP failure; never swallows errors. */
export async function sendMail(opts: { to: string; subject: string; text: string; inReplyTo?: string }): Promise<MailResult> {
  const info = await getTransport().sendMail({
    from: `Glowleaf Outreach <${senderAddress()}>`,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo, references: opts.inReplyTo } : {}),
  });
  const addr = (a: string | { address: string }) => (typeof a === "string" ? a : a.address);
  return { messageId: info.messageId, accepted: info.accepted.map(addr), rejected: info.rejected.map(addr), response: info.response };
}

/** Checks the SMTP login without sending anything. */
export async function verifyMailer(): Promise<true> {
  return getTransport().verify();
}
