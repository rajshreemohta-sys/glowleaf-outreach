"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type RosterError = { sheet: string; row: number | null; column: string | null; message: string };
type Inv = {
  invite_id: string; creator_name: string; creator_email: string; campaign: string; deliverables: string; post_deadline: string;
  standard_fee: number; max_fee: number; status: string; offer: number | null; fee: number | null; counter_sent: boolean; opted_out: boolean;
};
type TL = { at: string; invitation: string | null; type: string; message: string; data: unknown };
type Mail = { at: string; invitation: string | null; to: string; subject: string; body: string; kind: string; result: string; detail: string | null };
type Batch = { batch_id: string; status: string; filename: string | null; uploaded_at: string; errors: RosterError[]; summary_sent_at: string | null; invitations: Inv[]; timeline: TL[]; emails: Mail[] };
type Settings = { email_mode: "live" | "dry"; env_email_mode: "live" | "dry"; reminder_after_min: number; no_response_after_min: number; hard_cap_min: number; time_scale: number; daily_cap: number; sent_today: number };
type BatchRow = { batch_id: string; status: string; filename: string | null; uploaded_at: string };

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } } };

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  let r: Response;
  try { r = await fetch(path, { cache: "no-store", ...init }); }
  catch { return { status: 0, body: { ok: false, error: "Network error: could not reach the server." } as T }; }
  let body: T;
  try { body = await r.json(); } catch { body = { ok: false, error: `HTTP ${r.status}` } as T; }
  return { status: r.status, body };
}

export default function Dashboard() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ busy: boolean; ok?: boolean; errors?: RosterError[]; message?: string }>({ busy: false });
  const [adminKey, setAdminKey] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { setAdminKey(ls.get("glowleaf_admin_key") ?? ""); const q = new URLSearchParams(location.search).get("batch"); setBatchId(q ?? ls.get("glowleaf_batch")); }, []);

  const refresh = useCallback(async () => {
    const [s, l] = await Promise.all([api<Settings>("/api/settings"), api<{ batches: BatchRow[] }>("/api/batches")]);
    if (s.status === 200) setSettings(s.body);
    if (l.status === 200) setBatches(l.body.batches ?? []);
    if (batchId) {
      const b = await api<Batch & { ok: boolean }>(`/api/batches/${batchId}`);
      setBatch(b.status === 200 ? b.body : null);
    }
  }, [batchId]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 5000); return () => clearInterval(t); }, [refresh]);

  const choose = (id: string) => { setBatchId(id); setSelected(null); ls.set("glowleaf_batch", id); history.replaceState(null, "", `?batch=${id}`); };

  async function sendFile(file: File) {
    setUpload({ busy: true });
    const fd = new FormData();
    fd.append("file", file);
    const r = await api<{ ok: boolean; batch_id: string | null; errors: RosterError[]; error?: string }>("/api/upload", { method: "POST", body: fd });
    setUpload({ busy: false, ok: r.body.ok, errors: r.body.errors ?? [], message: r.body.error });
    if (r.body.batch_id) choose(r.body.batch_id);
  }

  const authHeaders = (): HeadersInit => ({ "content-type": "application/json", ...(adminKey ? { authorization: `Bearer ${adminKey}` } : {}) });

  async function setMode(mode: "live" | "dry") {
    const r = await api<Settings & { error?: string }>("/api/settings", { method: "POST", headers: authHeaders(), body: JSON.stringify({ email_mode: mode }) });
    if (r.status === 200) { setSettings(r.body); setNotice(`Email mode set to ${r.body.email_mode.toUpperCase()}.`); }
    else setNotice(r.body.error ?? "Could not change mode.");
  }

  async function fastForward(minutes: number) {
    if (!batchId) return;
    const r = await api<{ ok: boolean; error?: string }>("/api/advance-time", { method: "POST", headers: authHeaders(), body: JSON.stringify({ batch_id: batchId, minutes }) });
    setNotice(r.status === 200 ? `Advanced ${minutes} minutes and ran the timers.` : r.body.error ?? "Fast-forward failed.");
    refresh();
  }

  const effectiveMode = settings?.email_mode ?? "dry";
  const invs = batch?.invitations ?? [];
  const sel = invs.find((i) => i.invite_id === selected) ?? null;

  return (
    <>
      <div className="ribbon">
        Email mode: <b className={effectiveMode === "live" ? "live" : ""}>{effectiveMode.toUpperCase()}</b>
        {settings && <> · reminder {settings.reminder_after_min}m · no-response {settings.no_response_after_min}m · closes {settings.hard_cap_min}m{settings.time_scale !== 1 ? ` · time ×${settings.time_scale}` : ""} · sent today {settings.sent_today}/{settings.daily_cap}</>}
      </div>
      <nav className="nav">
        <div className="links"><a href="#upload">Upload</a><a href="#status">Status</a><a href="#activity">Activity</a><a href="#simulate">Simulate</a></div>
        <div className="brand">Glowleaf <em>Outreach</em></div>
        <div className="right">{batch ? `Batch ${batch.batch_id.slice(0, 8)} · ${batch.status}` : "No batch selected"}</div>
      </nav>

      <header className="hero">
        <h1>Lock your creators in a day.</h1>
        <p>Upload the campaign roster. Every creator is emailed the standard fee, replies are read and negotiated within the approved maximum, anything unusual comes to you, and you get one summary when it&rsquo;s done.</p>
        <a className="arrow-link" href="#upload">Upload roster ↗</a>
      </header>

      <main>
        <section id="upload">
          <h2>Upload</h2>
          <p className="sub">An .xlsx with two sheets: <b>Creators</b> (creator_id, name, email, niche, standard_fee, max_fee) and <b>Invitations</b> (invite_id, creator_id, campaign, deliverables, post_deadline, manager_email). Up to 50 invitations.</p>
          <DropZone busy={upload.busy} onFile={sendFile} />
          {upload.ok === true && <div className="banner ok">Roster accepted. Offers are going out. Batch selected below.</div>}
          {upload.ok === false && (
            <div className="banner blocked" role="alert">
              <b>Batch blocked: nothing was sent to any creator.</b> {upload.message ?? "Fix these problems and upload again. The manager has been emailed the same list."}
              {!!upload.errors?.length && <ErrorTable errors={upload.errors} />}
            </div>
          )}
        </section>

        <section id="status">
          <h2>Status</h2>
          <div className="toolbar">
            <select value={batchId ?? ""} onChange={(e) => choose(e.target.value)} aria-label="Batch">
              <option value="" disabled>Choose a batch…</option>
              {batches.map((b) => <option key={b.batch_id} value={b.batch_id}>{new Date(b.uploaded_at).toLocaleString()} · {b.filename ?? "upload"} · {b.status}</option>)}
            </select>
            <div className="switch" role="group" aria-label="Email mode">
              <button className={effectiveMode === "live" ? "on" : ""} onClick={() => setMode("live")} disabled={settings?.env_email_mode === "dry"} title={settings?.env_email_mode === "dry" ? "EMAIL_MODE=dry is set on the server (kill-switch)" : "Needs the admin key"}>Live</button>
              <button className={effectiveMode === "dry" ? "on" : ""} onClick={() => setMode("dry")}>Dry</button>
            </div>
            <button className="btn ghost" onClick={() => fastForward(settings?.reminder_after_min ?? 45)} disabled={!batchId || batch?.status !== "ACTIVE"}>Fast-forward {settings?.reminder_after_min ?? 45} min ↗</button>
            <input type="password" placeholder="Admin key (for live / fast-forward)" value={adminKey} onChange={(e) => { setAdminKey(e.target.value); ls.set("glowleaf_admin_key", e.target.value); }} aria-label="Admin key" />
          </div>
          {notice && <p className="muted">{notice}</p>}
          {batch?.status === "BLOCKED" && (
            <div className="banner blocked" role="alert"><b>This batch was blocked by validation. Nothing was sent to creators.</b><ErrorTable errors={batch.errors} /></div>
          )}
          {batch?.summary_sent_at && <div className="banner ok">All invitations are final. Summary sent to the manager at {time(batch.summary_sent_at)}.</div>}
          {!batch ? <p className="empty">Upload a roster or choose a batch.</p> : invs.length === 0 ? <p className="empty">No invitations in this batch.</p> : (
            <div className="grid">
              {invs.map((i) => (
                <button key={i.invite_id} className={`card ${selected === i.invite_id ? "sel" : ""}`} onClick={() => setSelected(selected === i.invite_id ? null : i.invite_id)}>
                  <span className="id">{i.invite_id}</span>
                  <span className="name">{i.creator_name}</span>
                  <span className="camp">{i.campaign}</span>
                  <span className={`chip ${i.status}`}>{i.status.replace(/_/g, " ")}</span>
                  <span className="price">
                    {i.status === "CONFIRMED" && i.fee !== null ? rupees(i.fee) : i.offer !== null ? <>{rupees(i.offer)}<small>offered</small></> : <span className="muted">—</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
          {sel && batch && <Detail inv={sel} batch={batch} />}
        </section>

        <section id="activity">
          <h2>Activity</h2>
          <p className="sub">Every decision and email for this batch, newest first.</p>
          {!batch ? <p className="empty">No batch selected.</p> : <Timeline items={merge(batch.timeline, batch.emails)} />}
        </section>

        <section id="simulate">
          <h2>Simulate a creator reply</h2>
          <p className="sub">Runs exactly the same pipeline as a real email reply. The sender must be the creator&rsquo;s email.</p>
          <Simulate invs={invs} onDone={refresh} />
        </section>
      </main>
    </>
  );
}

function DropZone({ busy, onFile }: { busy: boolean; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={`drop ${over ? "over" : ""}`} role="button" tabIndex={0}
      onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}>
      <strong>{busy ? "Uploading and sending offers…" : "Drop the roster here"}</strong>
      <span className="muted">or click to choose an .xlsx file</span>
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </div>
  );
}

function ErrorTable({ errors }: { errors: RosterError[] }) {
  return (
    <table className="errors">
      <thead><tr><th>Sheet</th><th>Row</th><th>Column</th><th>Problem</th></tr></thead>
      <tbody>{errors.map((e, i) => <tr key={i}><td>{e.sheet}</td><td>{e.row ?? "—"}</td><td>{e.column ?? "—"}</td><td>{e.message}</td></tr>)}</tbody>
    </table>
  );
}

type Item = { at: string; kind: string; title: string; body?: string };
function merge(tl: TL[], mails: Mail[]): Item[] {
  return [
    ...tl.map((t) => ({ at: t.at, kind: t.invitation ? `${t.invitation} · ${t.type}` : t.type, title: t.message })),
    ...mails.map((m) => ({ at: m.at, kind: `${m.invitation ?? "manager"} · email ${m.result}`, title: `To ${m.to}: ${m.subject}${m.detail && m.result !== "sent" ? ` (${m.detail})` : ""}`, body: m.body })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}

function Timeline({ items }: { items: Item[] }) {
  if (!items.length) return <p className="empty">Nothing yet.</p>;
  return (
    <ul className="timeline">
      {items.map((it, i) => (
        <li key={i}><time>{time(it.at)}</time><div><span className="kind">{it.kind}</span>{it.title}{it.body && <pre>{it.body}</pre>}</div></li>
      ))}
    </ul>
  );
}

function Detail({ inv, batch }: { inv: Inv; batch: Batch }) {
  const items = useMemo(() => merge(batch.timeline.filter((t) => t.invitation === inv.invite_id), batch.emails.filter((m) => m.invitation === inv.invite_id)).reverse(), [batch, inv.invite_id]);
  return (
    <div className="detail">
      <h3>{inv.creator_name} · {inv.invite_id}</h3>
      <p className="muted">{inv.creator_email} · {inv.deliverables} · post by {inv.post_deadline} · standard {rupees(inv.standard_fee)} · max {rupees(inv.max_fee)}{inv.opted_out ? " · opted out" : ""}</p>
      <Timeline items={items} />
    </div>
  );
}

function Simulate({ invs, onDone }: { invs: Inv[]; onDone: () => void }) {
  const [invite, setInvite] = useState("");
  const [from, setFrom] = useState("");
  const [body, setBody] = useState("");
  const [res, setRes] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!invite && invs[0]) { setInvite(invs[0].invite_id); setFrom(invs[0].creator_email); } }, [invs, invite]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await api<Record<string, unknown>>("/api/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invite_id: invite, from, body }) });
    setBusy(false);
    const b = r.body;
    setRes(r.status === 200
      ? `Outcome: ${b.outcome}${b.status ? ` · status ${b.status}` : ""}${b.fee ? ` · fee ${b.fee}` : ""}${b.reason ? ` · ${b.reason}` : ""}${b.classification ? ` · read as ${(b.classification as { intent: string }).intent}` : ""}`
      : `Error: ${b.error ?? r.status}${Array.isArray(b.issues) ? ` (${(b.issues as string[]).join("; ")})` : ""}`);
    onDone();
  }

  return (
    <form onSubmit={submit} className="two">
      <div style={{ display: "grid", gap: 14 }}>
        <label className="field">Invitation
          <select value={invite} onChange={(e) => { setInvite(e.target.value); const i = invs.find((x) => x.invite_id === e.target.value); if (i) setFrom(i.creator_email); }}>
            {invs.length === 0 && <option value="">No batch selected</option>}
            {invs.map((i) => <option key={i.invite_id} value={i.invite_id}>{i.invite_id} · {i.creator_name} · {i.status}</option>)}
          </select>
        </label>
        <label className="field">From<input type="text" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <div className="toolbar">
          {["Yes, happy to do it!", "My fee would be 12k.", "I'd want 25,000 given my reach.", "Yes, but only with exclusivity.", "Please don't email me again.", "Hmm, maybe?"].map((s) => (
            <button type="button" key={s} className="btn ghost" style={{ fontSize: 12, padding: "6px 10px" }} onClick={() => setBody(s)}>{s}</button>
          ))}
        </div>
      </div>
      <div style={{ display: "grid", gap: 14 }}>
        <label className="field">Reply text<textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Type the creator's reply…" /></label>
        <div><button className="btn" disabled={busy || !invite || !from || !body.trim()}>{busy ? "Reading reply…" : "Send reply ↗"}</button></div>
        {res && <p className="result">{res}</p>}
      </div>
    </form>
  );
}
