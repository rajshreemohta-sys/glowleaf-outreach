// Public batch endpoints expose basic status only; ADMIN_KEY unlocks the rest. Times are IST.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import * as XLSX from "xlsx";

const TEST_DB = process.env.TEST_DATABASE_URL;
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

import { uploadRoster } from "@/lib/pipeline";
import { GET as getOne } from "@/app/api/batches/[id]/route";
import { GET as getList } from "@/app/api/batches/route";
import { istIso } from "@/lib/time";

const RUN = randomUUID().slice(0, 8);
const saved = { ...process.env };
function roster() {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ["C1", "Priv Person", `priv.${RUN}@example.com`, "x", 1000, 2000]]), "Creators");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ["INV-P1", "C1", "Glow", "1 Reel", "2026-12-15", `boss.${RUN}@example.com`]]), "Invitations");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

describe("istIso", () => {
  it("writes the same instant in IST", () => {
    expect(istIso("2026-12-01T16:40:14.592Z")).toBe("2026-12-01T22:10:14+05:30");
    expect(istIso("2026-12-01T20:00:00Z")).toBe("2026-12-02T01:30:00+05:30");
    expect(new Date(istIso("2026-12-01T16:40:14Z")!).toISOString()).toBe("2026-12-01T16:40:14.000Z");
    expect(istIso(null)).toBeNull();
  });
});

describe.skipIf(!TEST_DB)("batch endpoints: public vs admin (real Postgres)", () => {
  let id = "";
  beforeAll(async () => { process.env.EMAIL_MODE = "dry"; process.env.ADMIN_KEY = "a".repeat(48); id = (await uploadRoster(roster(), "Priv_Roster.xlsx")).batch_id!; });
  afterAll(() => { process.env = { ...saved }; });
  const one = (h: Record<string, string> = {}) => getOne(new Request(`http://x/api/batches/${id}`, { headers: h }), { params: Promise.resolve({ id }) });

  it("without the key: status only, no names, emails, bodies or timeline", async () => {
    const res = await one();
    expect(res.status).toBe(200);
    const b = await res.json();
    const text = JSON.stringify(b);
    expect(text).not.toContain(RUN);           // no creator or manager address
    expect(text).not.toContain("Priv Person");  // no name
    expect(b).not.toHaveProperty("emails");
    expect(b).not.toHaveProperty("timeline");
    expect(b.invitations).toEqual([{ invite_id: "INV-P1", row: 2, status: "OFFER_SENT", fee: null }]);
    expect(b.uploaded_at).toMatch(/\+05:30$/);
  });
  it("wrong key = public view; right key = full detail", async () => {
    expect(JSON.stringify(await (await one({ "x-admin-key": "wrong" })).json())).not.toContain(RUN);
    const full = await (await one({ "x-admin-key": "a".repeat(48) })).json();
    expect(full.invitations[0].creator_email).toBe(`priv.${RUN}@example.com`);
    expect(full.emails[0].body).toContain("Priv Person");
    expect(full.emails[0].at).toMatch(/\+05:30$/);
  });
  it("list: filenames only with the key", async () => {
    const pub = await (await getList(new Request("http://x/api/batches"), {})).json();
    expect(pub.batches.find((b: { batch_id: string }) => b.batch_id === id)).not.toHaveProperty("filename");
    const adm = await (await getList(new Request("http://x/api/batches", { headers: { "x-admin-key": "a".repeat(48) } }), {})).json();
    expect(adm.batches.find((b: { batch_id: string }) => b.batch_id === id).filename).toBe("Priv_Roster.xlsx");
  });
});
