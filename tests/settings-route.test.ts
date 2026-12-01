// The public settings endpoint is read-only and email mode follows EMAIL_MODE only.
import { describe, it, expect, afterEach } from "vitest";
import { GET } from "@/app/api/settings/route";
import { POST as advance } from "@/app/api/advance-time/route";
import { POST as reply } from "@/app/api/reply/route";
import { getEmailMode } from "@/lib/send";

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe("email mode and fast-forward controls", () => {
  it("R18: email mode is read only from EMAIL_MODE (anything but 'live' is dry)", () => {
    for (const [v, want] of [["live", "live"], ["dry", "dry"], ["", "dry"], ["LIVE", "dry"], [undefined, "dry"]] as const) {
      if (v === undefined) delete process.env.EMAIL_MODE; else process.env.EMAIL_MODE = v;
      expect(getEmailMode()).toBe(want);
    }
  });
  it("settings endpoint exposes no way to change the mode and no send counter", async () => {
    process.env.EMAIL_MODE = "dry";
    const body = await (await GET(new Request("http://x/api/settings"), {})).json();
    expect(body).toMatchObject({ ok: true, email_mode: "dry" });
    expect(body).not.toHaveProperty("sent_today");
    expect(body.admin).toBe(false);
    process.env.ADMIN_KEY = "k";
    expect((await (await GET(new Request("http://x/api/settings", { headers: { "x-admin-key": "k" } }), {})).json()).admin).toBe(true);
    expect((await (await GET(new Request("http://x/api/settings", { headers: { "x-admin-key": "wrong" } }), {})).json()).admin).toBe(false);
    const mod = await import("@/app/api/settings/route");
    expect("POST" in mod).toBe(false);
  });
  it("POST /api/reply needs ADMIN_KEY (header or ?key=); without it nothing is processed", async () => {
    process.env.ADMIN_KEY = "k".repeat(48);
    const body = JSON.stringify({ invite_id: "INV-001", from: "a@b.com", body: "Yes" });
    const r = (url: string, h: Record<string, string> = {}) => reply(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...h }, body }), {});
    expect((await r("http://x/api/reply")).status).toBe(401);
    expect((await r("http://x/api/reply", { "x-admin-key": "wrong" })).status).toBe(401);
    expect((await r("http://x/api/reply?key=wrong")).status).toBe(401);
    delete process.env.ADMIN_KEY;
    expect((await r("http://x/api/reply", { "x-admin-key": "" })).status).toBe(401); // unset key: nobody is admin
    process.env.ADMIN_KEY = "k".repeat(48);
    const bad = (h: Record<string, string>, url = "http://x/api/reply") => reply(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...h }, body: "{}" }), {});
    expect((await bad({ "x-admin-key": "k".repeat(48) })).status).toBe(400); // past the gate; body invalid
    expect((await bad({}, `http://x/api/reply?key=${"k".repeat(48)}`)).status).toBe(400);
  });
  it("R17: /api/advance-time is 404 unless ENABLE_ADVANCE_TIME=true, and 401 without ADMIN_KEY", async () => {
    process.env.ADMIN_KEY = "s3cret"; process.env.CRON_SECRET = "cron";
    const req = (auth?: string) => new Request("http://x/api/advance-time", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { "x-admin-key": auth } : {}) }, body: "{}" });
    delete process.env.ENABLE_ADVANCE_TIME;
    expect((await advance(req("s3cret"), {})).status).toBe(404);
    process.env.ENABLE_ADVANCE_TIME = "true";
    expect((await advance(req(), {})).status).toBe(401);
    expect((await advance(req("cron"), {})).status).toBe(401); // CRON_SECRET is not the admin key
    expect((await advance(req("s3cret"), {})).status).toBe(400); // past both gates; body invalid
  });
});
