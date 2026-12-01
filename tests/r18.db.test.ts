// R18 abuse limits against the real Postgres test database, with a fake transport that records sends.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import * as XLSX from "xlsx";

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

import { db } from "@/lib/db";
import { uploadRoster, getBatch } from "@/lib/pipeline";
import { setTransportForTests, sentToday, send } from "@/lib/send";

const sends: string[] = [];
const RUN = randomUUID().slice(0, 8);
function roster(n: number) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ...Array.from({ length: n }, (_, i) => [`C${i}`, `N${i}`, `r18-${i}.${RUN}@example.com`, "x", 1000, 2000])]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ...Array.from({ length: n }, (_, i) => [`INV-R${i}`, `C${i}`, "Glow", "1 Reel", "2026-12-15", `m.${RUN}@example.com`])]), "Invitations");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

describe.skipIf(!TEST_DB)("R18 abuse limits (real Postgres)", () => {
  beforeAll(() => { setTransportForTests(async (m) => { sends.push(m.to); return { messageId: `<${randomUUID()}@test>`, accepted: [m.to], rejected: [], response: "250 test" }; }); });
  afterAll(() => { process.env.EMAIL_MODE = "dry"; delete process.env.DAILY_EMAIL_CAP; });

  it("R18: EMAIL_MODE=dry is a kill-switch: nothing reaches the transport", async () => {
    process.env.EMAIL_MODE = "dry";
    sends.length = 0;
    const r = await uploadRoster(roster(2), null);
    expect(sends).toEqual([]);
    expect((await getBatch(r.batch_id!))!.emails.map((e) => e.result)).toEqual(["dry", "dry"]);
  });

  it("R18: the daily email cap stops sending and logs it, never silently", async () => {
    process.env.EMAIL_MODE = "live";
    sends.length = 0;
    process.env.DAILY_EMAIL_CAP = String((await sentToday(db())) + 1);
    const r = await uploadRoster(roster(2), null);
    const b = (await getBatch(r.batch_id!))!;
    expect(b.emails.map((e) => e.result)).toEqual(["sent", "capped"]);
    expect(sends).toHaveLength(1);
    expect(b.timeline.some((t) => t.type === "send_capped")).toBe(true);
  });

  it("R18: the daily cap holds under parallel sends (no overshoot)", async () => {
    process.env.EMAIL_MODE = "live";
    sends.length = 0;
    process.env.DAILY_EMAIL_CAP = String((await sentToday(db())) + 2);
    const results = await Promise.all(Array.from({ length: 6 }, (_, k) => db().transaction((tx) => send(tx,
      { audience: "manager", to: `cap${k}.${RUN}@example.com`, subject: "cap test", body: "x", allowed: [`cap${k}.${RUN}@example.com`] },
      { kind: "test", batchId: null, invitationId: null }))));
    expect(results.filter((r) => r.result === "sent")).toHaveLength(2);
    expect(results.filter((r) => r.result === "capped")).toHaveLength(4);
    expect(sends).toHaveLength(2);
  });

  it("R14: a 15-creator upload sends offers in parallel and returns well inside the 60 s limit", async () => {
    process.env.EMAIL_MODE = "live";
    delete process.env.DAILY_EMAIL_CAP;
    process.env.DAILY_EMAIL_CAP = "100000";
    sends.length = 0;
    setTransportForTests(async (m) => { await new Promise((r) => setTimeout(r, 1000)); sends.push(m.to); return { messageId: `<${randomUUID()}@test>`, accepted: [m.to], rejected: [], response: "250 test" }; });
    const t0 = Date.now();
    const r = await uploadRoster(roster(15), null);
    const ms = Date.now() - t0;
    setTransportForTests(async (m) => { sends.push(m.to); return { messageId: `<${randomUUID()}@test>`, accepted: [m.to], rejected: [], response: "250 test" }; });
    console.log(`15 offers with a 1 s SMTP delay each: upload returned in ${ms} ms`);
    expect(r.invitations!.every((i) => i.status === "OFFER_SENT")).toBe(true);
    expect(sends).toHaveLength(15);
    expect(ms).toBeLessThan(15 * 1000 / 2); // sequential would be 15 s+
  });

  it("R18: more than 50 invitations per upload is rejected before any email", async () => {
    sends.length = 0;
    const r = await uploadRoster(roster(51), null);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.message).join(" ")).toMatch(/Too many invitations: 51/);
    expect(sends.filter((s) => s.includes(RUN) && !s.startsWith("m."))).toEqual([]);
  });
});
