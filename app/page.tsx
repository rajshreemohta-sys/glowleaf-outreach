"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";

type RosterError = { sheet: string; row: number | null; column: string | null; message: string };
type Inv = {
  invite_id: string; creator_name: string; creator_email: string; campaign: string; deliverables: string; post_deadline: string;
  standard_fee: number; max_fee: number; status: string; offer: number | null; fee: number | null; counter_sent: boolean; opted_out: boolean;
};
type TL = { at: string; invitation: string | null; type: string; message: string; data: unknown };
type Mail = { at: string; invitation: string | null; to: string; subject: string; body: string; kind: string; result: string; detail: string | null };
type Batch = { batch_id: string; status: string; filename: string | null; uploaded_at: string; errors: RosterError[]; summary_sent_at: string | null; invitations: Inv[]; timeline: TL[]; emails: Mail[] };
type Settings = { email_mode: "live" | "dry"; reminder_after_min: number; no_response_after_min: number; hard_cap_min: number; time_scale: number; fast_forward_enabled: boolean };
type BatchRow = { batch_id: string; status: string; filename: string | null; uploaded_at: string };

const STATUSES = ["OFFER_SENT", "AWAITING_CLARIFICATION", "COUNTER_SENT", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];
const label = (s: string) => s.replace(/_/g, " ");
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

  useEffect(() => {
    // Secret admin URL: /#admin=<CRON_SECRET>. The fragment never reaches the server or its logs;
    // it is kept for this tab only and removed from the address bar straight away.
    const readAdmin = () => {
      const m = location.hash.match(/^#admin=(.+)$/);
      if (m) { try { sessionStorage.setItem("glowleaf_admin", decodeURIComponent(m[1])); } catch { /* storage unavailable */ } history.replaceState(null, "", location.pathname + location.search); }
      try { setAdminKey(sessionStorage.getItem("glowleaf_admin") ?? ""); localStorage.removeItem("glowleaf_admin_key"); } catch { /* storage unavailable */ }
    };
    readAdmin();
    window.addEventListener("hashchange", readAdmin);
    const q = new URLSearchParams(location.search).get("batch"); setBatchId(q ?? ls.get("glowleaf_batch"));
    return () => window.removeEventListener("hashchange", readAdmin);
  }, []);

  // Header shadow on scroll + highlight the nav link of the section in view.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin: "-45% 0px -50% 0px" });
    ["upload", "status", "activity"].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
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

  const ticker = [
    <>Email mode <span className="live">{mode.toUpperCase()}</span></>,
    <>Reminder after <b>{settings?.reminder_after_min ?? 45} min</b></>,
    <>No-response after <b>{settings?.no_response_after_min ?? 45} min</b></>,
    <>Everything closes by <b>{settings?.hard_cap_min ?? 110} min</b></>,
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
          {["upload", "status", "activity"].map((id) => <a key={id} href={`#${id}`} className={active === id ? "active" : ""}>{id[0].toUpperCase() + id.slice(1)}</a>)}
        </div>
        <a href="#top" className="brand" aria-label="Glowleaf Outreach"><span className="word">Glowleaf</span><em>Outreach</em></a>
        <div className="right">{batch ? <>Batch <b>{batch.batch_id.slice(0, 8)}</b> · {batch.status}</> : "No batch selected"}</div>
      </nav>

      <Hero />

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
          <Reveal i={1}><p className="sub">One row per invitation. Search, sort any column, or click a row for its full email and decision trail.</p></Reveal>
          <Reveal i={2}>
            <div className="toolbar">
              <select value={batchId ?? ""} onChange={(e) => choose(e.target.value)} aria-label="Batch">
                <option value="" disabled>Choose a batch…</option>
                {batches.map((b) => <option key={b.batch_id} value={b.batch_id}>{new Date(b.uploaded_at).toLocaleString()} · {b.filename ?? "upload"} · {b.status}</option>)}
              </select>
              {adminKey && settings?.fast_forward_enabled && (
                <button className="btn sm" onClick={() => fastForward(settings.reminder_after_min)} disabled={!batchId || batch?.status !== "ACTIVE"}>Fast-forward {settings.reminder_after_min} min ↗</button>
              )}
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
            <InvTable key={batch.batch_id} invs={shown} batch={batch} selected={selected} onSelect={(id) => setSelected(selected === id ? null : id)} />
          )}
        </section>

        <section id="activity" className="band">
          <Reveal><h2 className="title">The <em>paper</em> trail</h2></Reveal>
          <Reveal i={1}><p className="sub">Every decision and every email for this batch, newest first.</p></Reveal>
          <Reveal i={2}><div className="feed">{!batch ? <p className="empty">No batch selected.</p> : <Timeline items={merge(batch.timeline, batch.emails)} />}</div></Reveal>
        </section>

      </main>

      <footer><span className="word">Glowleaf</span> <em>Outreach</em></footer>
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
        <h1>{words.map(([w, cls], i) => <span key={i}>{i > 0 && " "}<span className={`w ${cls ?? ""}`} style={{ ["--i" as string]: i }}>{cls ? <em>{w}</em> : w}</span></span>)}</h1>
        <p>Upload the campaign roster. Every creator is emailed the standard fee, replies are read and negotiated within the approved maximum, anything unusual comes to you, and you get one summary when it&rsquo;s done.</p>
        <div className="cta"><a className="btn" href="#upload">Upload roster ↗</a></div>
      </div>
    </header>
  );
}

type SortKey = "row" | "invite_id" | "creator_name" | "status" | "standard_fee" | "max_fee" | "amount" | "post_deadline";
const PAGE = 25;
const amount = (i: Inv) => (i.status === "CONFIRMED" && i.fee !== null ? i.fee : i.offer ?? -1);

/** Sortable, searchable, paginated table: stays readable with hundreds of rows. */
function InvTable({ invs, batch, selected, onSelect }: { invs: Inv[]; batch: Batch; selected: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "row", dir: 1 });
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const order = new Map(invs.map((x, n) => [x.invite_id, n]));
    const f = t ? invs.filter((i) => [i.invite_id, i.creator_name, i.creator_email, i.campaign, i.deliverables, label(i.status)].some((v) => v.toLowerCase().includes(t))) : invs;
    const val = (i: Inv): string | number => sort.k === "row" ? order.get(i.invite_id)! : sort.k === "amount" ? amount(i) : i[sort.k];
    return [...f].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [invs, q, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  const slice = rows.slice(p * PAGE, p * PAGE + PAGE);
  const th = (k: SortKey, text: string, cls = "") => (
    <th className={cls} aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button onClick={() => { setSort(sort.k === k ? { k, dir: sort.dir === 1 ? -1 : 1 } : { k, dir: 1 }); setPage(0); }}>
        {text}<span className="arrow">{sort.k === k ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
  return (
    <div className="inv">
      <div className="inv-bar">
        <input type="search" placeholder="Search name, email, invite ID, status…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search invitations" />
        <span className="muted">{rows.length === invs.length ? `${invs.length} invitations` : `${rows.length} of ${invs.length}`}</span>
      </div>
      <div className="inv-scroll">
        <table className="inv-table">
          <thead><tr>
            {th("invite_id", "Invite")}{th("creator_name", "Creator")}<th>Deliverables</th>{th("post_deadline", "Post by")}
            {th("standard_fee", "Standard", "num")}{th("max_fee", "Max", "num")}{th("amount", "Offer / Fee", "num")}{th("status", "Status")}<th aria-label="Details" />
          </tr></thead>
          <tbody>
            {slice.length === 0 && <tr><td colSpan={9} className="empty">No invitations match.</td></tr>}
            {slice.map((i) => {
              const open = selected === i.invite_id;
              const confirmed = i.status === "CONFIRMED" && i.fee !== null;
              return (
                <Fragment key={i.invite_id}>
                  <tr className={`r ${open ? "open" : ""}`} onClick={() => onSelect(i.invite_id)}>
                    <td className="mono">{i.invite_id}</td>
                    <td><b>{i.creator_name}</b><span className="sub-cell">{i.creator_email}</span></td>
                    <td>{i.deliverables}<span className="sub-cell">{i.campaign}</span></td>
                    <td className="nowrap">{i.post_deadline}</td>
                    <td className="num">{rupees(i.standard_fee)}</td>
                    <td className="num">{rupees(i.max_fee)}</td>
                    <td className="num">{confirmed ? <b>{rupees(i.fee!)}</b> : i.offer !== null ? <>{rupees(i.offer)}<span className="sub-cell">offered</span></> : "—"}</td>
                    <td><span className={`badge b-${i.status}`}>{label(i.status)}</span></td>
                    <td><button className="trail" aria-expanded={open} onClick={(e) => { e.stopPropagation(); onSelect(i.invite_id); }}>{open ? "Hide" : "Trail"}</button></td>
                  </tr>
                  {open && <tr className="trail-row"><td colSpan={9}><Detail inv={i} batch={batch} /></td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn sm" disabled={p === 0} onClick={() => setPage(p - 1)}>← Prev</button>
          <span>Page {p + 1} of {pages}</span>
          <button className="btn sm" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next →</button>
        </div>
      )}
    </div>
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
