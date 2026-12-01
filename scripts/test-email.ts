// Sends one real test email and prints Gmail's actual response.
// Usage: npx tsx --env-file=.env.local scripts/test-email.ts someone@example.com
import { sendMail, verifyMailer, senderAddress } from "../lib/mailer";

async function main() {
  const to = process.argv[2];
  if (!to) {
    console.error("Usage: npx tsx --env-file=.env.local scripts/test-email.ts <to-address>");
    process.exit(1);
  }
  console.log(`From: ${senderAddress()}  To: ${to}`);
  console.log("SMTP login:", await verifyMailer());
  const r = await sendMail({
    to,
    subject: "[INV-TEST] Glowleaf outreach test email",
    text: `This is a test email from the Glowleaf creator outreach app.\nSent at ${new Date().toISOString()}.`,
  });
  console.log(JSON.stringify(r, null, 2));
  if (r.rejected.length || !r.accepted.length) process.exit(2);
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
