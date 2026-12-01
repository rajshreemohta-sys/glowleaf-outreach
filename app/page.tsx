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

const STATUSES = ["OFFER_SENT", "AWAITING_CLARIFICATION", "COUNTER_SENT", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];
const label = (s: string) => s.replace(/_/g, " ");
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const time = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join("");
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } } };

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  let r: Response;
  try { r = await fetch(path, { cache: "no-store", ...init }); }
  catch { return { status: 0, body: { ok: false, error: "Network error: could not reach the server." } as T }; }
  let body: T;
  try { body = await r.json(); } catch { body = { ok: false, error: `HTTP ${r.status}` } as T; }
  return { status: r.status, body };
}

/** Fades children up when they scroll into view. */
function Reveal({ children, i = 0, as: Tag = "div", className = "" }: { children: React.ReactNode; i?: number; as?: "div" | "section"; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { el.classList.add("in"); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <Tag ref={ref as React.RefObject<HTMLDivElement>} className={`reveal ${className}`} style={{ ["--i" as string]: i }}>{children}</Tag>;
}

/** Animates a number when it changes. */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value;
    if (a === b) return;
    let raf = 0;
    const step = (t: number) => { const p = Math.min(1, (t - start) / 500); setShown(Math.round(a + (b - a) * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); else from.current = b; };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown}</>;
}

export default function Dashboard() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ busy: boolean; ok?: boolean; errors?: RosterError[]; message?: string }>({ busy: false });
  const [adminKey, setAdminKey] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState("");

  useEffect(() => { setAdminKey(ls.get("glowleaf_admin_key") ?? ""); const q = new URLSearchParams(location.search).get("batch"); setBatchId(q ?? ls.get("glowleaf_batch")); }, []);

  // Header shadow on scroll + highlight the nav link of the section in view.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin: "-45% 0px -50% 0px" });
    ["upload", "status", "activity", "simulate"].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => { window.removeEventListener("scroll", onScroll); io.disconnect(); };
  }, []);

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

  const choose = (id: string) => { setBatchId(id); setSelected(null); setFilter(null); ls.set("glowleaf_batch", id); history.replaceState(null, "", `?batch=${id}`); };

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

  const mode = settings?.email_mode ?? "dry";
  const invs = batch?.invitations ?? [];
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, invs.filter((i) => i.status === s).length])), [invs]);
  const shown = filter ? invs.filter((i) => i.status === filter) : invs;
  const sel = invs.find((i) => i.invite_id === selected) ?? null;

  const ticker = [
    <>Email mode <span className="live">{mode.toUpperCase()}</span></>,
    <>Reminder after <b>{settings?.reminder_after_min ?? 45} min</b></>,
    <>No-response after <b>{settings?.no_response_after_min ?? 45} min</b></>,
    <>Everything closes by <b>{settings?.hard_cap_min ?? 110} min</b></>,
    <>Sent today <b>{settings?.sent_today ?? 0}/{settings?.daily_cap ?? 200}</b></>,
    <>No deal above the approved max</>,
    <>Every reply read, every rupee checked</>,
  ];

  return (
    <>
      <div className="marquee" aria-label="Live settings">
        <div className="marquee-track">
          {[0, 1].map((k) => <div key={k} style={{ display: "flex" }} aria-hidden={k === 1}>{ticker.map((t, i) => <span className="marquee-item" key={i}>{t}</span>)}</div>)}
        </div>
      </div>

      <nav className={`nav ${scrolled ? "scrolled" : ""}`}>
        <div className="links">
          {["upload", "status", "activity", "simulate"].map((id) => <a key={id} href={`#${id}`} className={active === id ? "active" : ""}>{id[0].toUpperCase() + id.slice(1)}</a>)}
        </div>
        <a href="#top" className="brand" aria-label="Glowleaf Outreach"><span className="word">Glowleaf</span><em>Outreach</em></a>
        <div className="right">{batch ? <>Batch <b>{batch.batch_id.slice(0, 8)}</b> · {batch.status}</> : "No batch selected"}</div>
      </nav>

      <Hero />
      <WaveRibbon />

      <main>
        <section id="upload">
          <Reveal><h2 className="title">Upload <em>your</em> roster</h2></Reveal>
          <Reveal i={1}><p className="sub">An .xlsx with two sheets: <b>Creators</b> (creator_id, name, email, niche, standard_fee, max_fee) and <b>Invitations</b> (invite_id, creator_id, campaign, deliverables, post_deadline, manager_email). Up to 50 invitations.</p></Reveal>
          <Reveal i={2}><DropZone busy={upload.busy} onFile={sendFile} /></Reveal>
          {upload.ok === true && <div className="banner ok"><b>Roster accepted.</b> Offers are going out. Scroll down to watch them.</div>}
          {upload.ok === false && (
            <div className="banner blocked" role="alert">
              <b>Batch blocked: nothing was sent to any creator.</b> {upload.message ?? "Fix these problems and upload again. The manager has been emailed the same list."}
              {!!upload.errors?.length && <ErrorTable errors={upload.errors} />}
            </div>
          )}
        </section>

        <section id="status">
          <Reveal><h2 className="title">The <em>creator</em> line-up</h2></Reveal>
          <Reveal i={1}><p className="sub">One card per invitation. Tap a card for its full email and decision trail.</p></Reveal>
          <Reveal i={2}>
            <div className="toolbar">
              <select value={batchId ?? ""} onChange={(e) => choose(e.target.value)} aria-label="Batch">
                <option value="" disabled>Choose a batch…</option>
                {batches.map((b) => <option key={b.batch_id} value={b.batch_id}>{new Date(b.uploaded_at).toLocaleString()} · {b.filename ?? "upload"} · {b.status}</option>)}
              </select>
              <div className={`switch ${mode}`} role="group" aria-label="Email mode">
                <span className="knob" />
                <button className={mode === "live" ? "on" : ""} onClick={() => setMode("live")} disabled={settings?.env_email_mode === "dry"} title={settings?.env_email_mode === "dry" ? "EMAIL_MODE=dry is set on the server (kill-switch)" : "Needs the admin key"}>Live</button>
                <button className={mode === "dry" ? "on" : ""} onClick={() => setMode("dry")}>Dry</button>
              </div>
              <button className="btn sm" onClick={() => fastForward(settings?.reminder_after_min ?? 45)} disabled={!batchId || batch?.status !== "ACTIVE"}>Fast-forward {settings?.reminder_after_min ?? 45} min ↗</button>
              <input type="password" placeholder="Admin key (live / fast-forward)" value={adminKey} onChange={(e) => { setAdminKey(e.target.value); ls.set("glowleaf_admin_key", e.target.value); }} aria-label="Admin key" />
            </div>
          </Reveal>
          {notice && <p className="notice" key={notice}>{notice}</p>}
          {batch?.status === "BLOCKED" && (
            <div className="banner blocked" role="alert"><b>This batch was blocked by validation. Nothing was sent to creators.</b><ErrorTable errors={batch.errors} /></div>
          )}
          {batch?.summary_sent_at && <div className="banner ok"><b>All invitations are final.</b> Summary sent to the manager at {time(batch.summary_sent_at)}.</div>}

          {invs.length > 0 && (
            <div className="filters" role="group" aria-label="Filter by status">
              <button className={`fchip ${filter === null ? "on" : ""}`} onClick={() => setFilter(null)}>All <span className="n"><CountUp value={invs.length} /></span></button>
              {STATUSES.filter((s) => counts[s] > 0).map((s) => (
                <button key={s} className={`fchip ${filter === s ? "on" : ""}`} onClick={() => setFilter(filter === s ? null : s)}>{label(s)} <span className="n"><CountUp value={counts[s]} /></span></button>
              ))}
            </div>
          )}

          {!batch ? <p className="empty">Upload a roster or choose a batch.</p> : invs.length === 0 ? <p className="empty">No invitations in this batch.</p> : (
            <div className="grid">
              {shown.map((i, k) => <Card key={i.invite_id} inv={i} index={k} selected={selected === i.invite_id} onClick={() => setSelected(selected === i.invite_id ? null : i.invite_id)} />)}
            </div>
          )}
          {sel && batch && <Detail key={sel.invite_id} inv={sel} batch={batch} />}
        </section>

        <section id="activity" className="band">
          <Reveal><h2 className="title">The <em>paper</em> trail</h2></Reveal>
          <Reveal i={1}><p className="sub">Every decision and every email for this batch, newest first.</p></Reveal>
          <Reveal i={2}><div className="feed">{!batch ? <p className="empty">No batch selected.</p> : <Timeline items={merge(batch.timeline, batch.emails)} />}</div></Reveal>
        </section>

        <section id="simulate">
          <Reveal><h2 className="title">Play <em>the</em> creator</h2></Reveal>
          <Reveal i={1}><p className="sub">Runs exactly the same pipeline as a real email reply. The sender must be the creator&rsquo;s email.</p></Reveal>
          <Reveal i={2}><Simulate invs={invs} onDone={refresh} /></Reveal>
        </section>
      </main>

      <footer><span className="word">Glowleaf</span> · deals close in a day, never above the approved max.</footer>
    </>
  );
}

function Hero() {
  const ref = useRef<HTMLElement>(null);
  const words: [string, string?][] = [["Lock"], ["your"], ["creators"], ["in"], ["a day.", "mark"]];
  function move(e: React.PointerEvent) {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--px", String((e.clientX - r.left) / r.width - 0.5));
    el.style.setProperty("--py", String((e.clientY - r.top) / r.height - 0.5));
  }
  return (
    <header className="hero" id="top" ref={ref} onPointerMove={move} onPointerLeave={() => { ref.current?.style.setProperty("--px", "0"); ref.current?.style.setProperty("--py", "0"); }}>
      <div className="blob a"><span /></div><div className="blob b"><span /></div><div className="blob c"><span /></div>
      <div className="hero-inner">
        <span className="eyebrow">Creator outreach, on autopilot</span>
        <h1>{words.map(([w, cls], i) => <span key={i}>{i > 0 && " "}<span className={`w ${cls ?? ""}`} style={{ ["--i" as string]: i }}>{cls ? <em>{w}</em> : w}</span></span>)}</h1>
        <p>Upload the campaign roster. Every creator is emailed the standard fee, replies are read and negotiated within the approved maximum, anything unusual comes to you, and you get one summary when it&rsquo;s done.</p>
        <div className="cta"><a className="btn" href="#upload">Upload roster ↗</a><a className="btn ghost" href="#simulate">Try a reply</a></div>
      </div>
    </header>
  );
}

/** A curved mint ribbon whose text scrolls along the curve; scrolling the page speeds it up, hovering pauses it. */
function WaveRibbon() {
  const tp = useRef<SVGTextPathElement>(null);
  const txt = useRef<SVGTextElement>(null);
  const paused = useRef(false);
  const phrase = ["every reply read", "no deal above max", "one summary", "nothing hidden", "escalate, never guess"];
  const REPS = 4;
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let offset = 0, boost = 0, lastY = window.scrollY, raf = 0;
    const onScroll = () => { boost = Math.min(14, boost + Math.abs(window.scrollY - lastY) * 0.08); lastY = window.scrollY; };
    window.addEventListener("scroll", onScroll, { passive: true });
    const step = () => {
      const unit = (txt.current?.getComputedTextLength() ?? 0) / REPS;
      if (!paused.current && unit > 0) {
        offset -= 0.9 + boost;
        if (offset < -unit) offset += unit;
        tp.current?.setAttribute("startOffset", String(offset));
      }
      boost *= 0.92;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); };
  }, []);
  const d = "M -60 110 C 220 10, 480 10, 720 90 S 1180 180, 1500 70";
  return (
    <svg className="ribbon-wave" viewBox="0 0 1440 190" preserveAspectRatio="none" aria-hidden onMouseEnter={() => (paused.current = true)} onMouseLeave={() => (paused.current = false)}>
      <path id="wave" d={d} fill="none" stroke="var(--mint)" strokeWidth="74" strokeLinecap="butt" />
      <text ref={txt} dy="12">
        <textPath ref={tp} href="#wave" startOffset="0">
          {Array.from({ length: REPS }).flatMap((_, r) => phrase.map((p, i) => <tspan key={`${r}-${i}`}>{p}<tspan className="sq">{"  ■  "}</tspan></tspan>))}
        </textPath>
      </text>
    </svg>
  );
}

function Card({ inv, index, selected, onClick }: { inv: Inv; index: number; selected: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const prev = useRef(inv.status);
  const [pop, setPop] = useState(0);
  useEffect(() => { if (prev.current !== inv.status) { prev.current = inv.status; setPop((p) => p + 1); } }, [inv.status]);
  function tilt(e: React.PointerEvent) {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse") return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
    el.style.setProperty("--rx", `${-((e.clientY - r.top) / r.height - 0.5) * 10}deg`);
  }
  const reset = () => { ref.current?.style.setProperty("--rx", "0deg"); ref.current?.style.setProperty("--ry", "0deg"); };
  const confirmed = inv.status === "CONFIRMED" && inv.fee !== null;
  return (
    <Reveal i={index % 8}>
      <button ref={ref} className={`card s-${inv.status} ${selected ? "sel" : ""}`} onClick={onClick} onPointerMove={tilt} onPointerLeave={reset} aria-expanded={selected}>
        <div className="swatch"><span className="pill">♡ {inv.invite_id}</span><span className="initials">{initials(inv.creator_name)}</span></div>
        <div className="strip pop" key={pop}>{label(inv.status)}</div>
        <div className="body">
          <span className="name">{inv.creator_name}</span>
          <span className="camp">{inv.campaign} · {inv.deliverables}</span>
          <span className="price">
            {confirmed ? <>{inv.fee !== inv.standard_fee && <s>{rupees(inv.standard_fee)}</s>}{rupees(inv.fee!)}</>
              : inv.offer !== null ? <>{rupees(inv.offer)}<small>offered</small></> : <span className="muted">—</span>}
          </span>
        </div>
        <span className="cta">{selected ? "Hide trail" : "View trail"}</span>
      </button>
    </Reveal>
  );
}

function DropZone({ busy, onFile }: { busy: boolean; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={`drop ${over ? "over" : ""} ${busy ? "busy" : ""}`} role="button" tabIndex={0}
      onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}>
      <span className="icon">↑</span>
      <strong>{busy ? "Uploading & sending offers…" : over ? "Let it go!" : "Drop the roster here"}</strong>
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
      <p className="meta">{inv.creator_email} · {inv.deliverables} · post by {inv.post_deadline} · standard {rupees(inv.standard_fee)} · max {rupees(inv.max_fee)}{inv.opted_out ? " · opted out" : ""}</p>
      <Timeline items={items} />
    </div>
  );
}

function Simulate({ invs, onDone }: { invs: Inv[]; onDone: () => void }) {
  const [invite, setInvite] = useState("");
  const [from, setFrom] = useState("");
  const [body, setBody] = useState("");
  const [res, setRes] = useState<{ text: string; err: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!invite && invs[0]) { setInvite(invs[0].invite_id); setFrom(invs[0].creator_email); } }, [invs, invite]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await api<Record<string, unknown>>("/api/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ invite_id: invite, from, body }) });
    setBusy(false);
    const b = r.body;
    setRes(r.status === 200
      ? { err: false, text: `Outcome: ${b.outcome}${b.status ? ` · status ${b.status}` : ""}${b.fee ? ` · fee ${b.fee}` : ""}${b.reason ? ` · ${b.reason}` : ""}${b.classification ? ` · read as ${(b.classification as { intent: string }).intent}` : ""}` }
      : { err: true, text: `Error: ${b.error ?? r.status}${Array.isArray(b.issues) ? ` (${(b.issues as string[]).join("; ")})` : ""}` });
    onDone();
  }

  return (
    <form onSubmit={submit} className="two">
      <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <label className="field">Invitation
          <select value={invite} onChange={(e) => { setInvite(e.target.value); const i = invs.find((x) => x.invite_id === e.target.value); if (i) setFrom(i.creator_email); }}>
            {invs.length === 0 && <option value="">No batch selected</option>}
            {invs.map((i) => <option key={i.invite_id} value={i.invite_id}>{i.invite_id} · {i.creator_name} · {label(i.status)}</option>)}
          </select>
        </label>
        <label className="field">From<input type="text" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <div className="field">Quick replies
          <div className="chips">
            {["Yes, happy to do it!", "My fee would be 12k.", "I'd want 25,000 given my reach.", "Yes, but only with exclusivity.", "Please don't email me again.", "Hmm, maybe?"].map((s) => (
              <button type="button" key={s} onClick={() => setBody(s)}>{s}</button>
            ))}
          </div>
        </div>
      </div>
      <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <label className="field">Reply text<textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Type the creator's reply…" /></label>
        <div><button className="btn" disabled={busy || !invite || !from || !body.trim()}>{busy ? "Reading reply…" : "Send reply ↗"}</button></div>
        {res && <p className={`result ${res.err ? "err" : ""}`} key={res.text}>{res.text}</p>}
      </div>
    </form>
  );
}
