// R18 abuse limits against the real Postgres test database, with a fake transport that records sends.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import * as XLSX from "xlsx";

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

import { db, schema } from "@/lib/db";
import { uploadRoster, getBatch } from "@/lib/pipeline";
import { setTransportForTests, sentToday } from "@/lib/send";

const sends: string[] = [];
const RUN = randomUUID().slice(0, 8);
function roster(n: number) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ...Array.from({ length: n }, (_, i) => [`C${i}`, `N${i}`, `r18-${i}.${RUN}@example.com`, "x", 1000, 2000])]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ...Array.from({ length: n }, (_, i) => [`INV-R${i}`, `C${i}`, "Glow", "1 Reel", "2026-12-15", `m.${RUN}@example.com`])]), "Invitations");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}
const setMode = (v: string) => db().insert(schema.settings).values({ key: "email_mode", value: v }).onConflictDoUpdate({ target: schema.settings.key, set: { value: v } });

describe.skipIf(!TEST_DB)("R18 abuse limits (real Postgres)", () => {
  beforeAll(() => { setTransportForTests(async (m) => { sends.push(m.to); return { messageId: `<${randomUUID()}@test>`, accepted: [m.to], rejected: [], response: "250 test" }; }); });
  afterAll(async () => { await setMode("dry"); process.env.EMAIL_MODE = "dry"; delete process.env.DAILY_EMAIL_CAP; });

  it("R18: EMAIL_MODE=dry is a kill-switch even when the dashboard says live", async () => {
    process.env.EMAIL_MODE = "dry";
    await setMode("live");
    sends.length = 0;
    const r = await uploadRoster(roster(2), null);
    expect(sends).toEqual([]);
    expect((await getBatch(r.batch_id!))!.emails.map((e) => e.result)).toEqual(["dry", "dry"]);
  });

  it("R18: the daily email cap stops sending and logs it, never silently", async () => {
    process.env.EMAIL_MODE = "live";
    await setMode("live");
    sends.length = 0;
    process.env.DAILY_EMAIL_CAP = String((await sentToday(db())) + 1);
    const r = await uploadRoster(roster(2), null);
    const b = (await getBatch(r.batch_id!))!;
    expect(b.emails.map((e) => e.result)).toEqual(["sent", "capped"]);
    expect(sends).toHaveLength(1);
    expect(b.timeline.some((t) => t.type === "send_capped")).toBe(true);
  });

  it("R18: more than 50 invitations per upload is rejected before any email", async () => {
    sends.length = 0;
    const r = await uploadRoster(roster(51), null);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.message).join(" ")).toMatch(/Too many invitations: 51/);
    expect(sends.filter((s) => s.includes(RUN) && !s.startsWith("m."))).toEqual([]);
  });
});
