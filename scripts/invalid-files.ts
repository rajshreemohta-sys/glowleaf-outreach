// Task 3: builds 11 invalid rosters from the 10-row test roster, uploads each, and counts creator emails.
// Usage: tsx --env-file=.env.local scripts/invalid-files.ts http://localhost:3000
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as XLSX from "xlsx";

const BASE = process.argv[2] ?? "http://localhost:3000";
const SRC = "tests/adversarial/Glowleaf_Test_Roster.xlsx";
const OUT = "tests/adversarial/invalid";
mkdirSync(OUT, { recursive: true });

const src = XLSX.read(readFileSync(SRC));
const rows = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(src.Sheets[name], { header: 1, defval: "" }) as unknown[][];
const C = rows("Creators"), I = rows("Invitations");
const clone = (a: unknown[][]) => a.map((r) => [...r]);
const book = (sheets: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [n, d] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(d), n);
  return Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
};
const col = (sheet: unknown[][], name: string) => sheet[0].indexOf(name);

const files: [string, string, Buffer][] = [];
const add = (file: string, what: string, b: Buffer) => { writeFileSync(`${OUT}/${file}`, b); files.push([file, what, b]); };

add("missing-invitations-sheet.xlsx", "missing Invitations sheet", book({ Creators: C }));
add("missing-creators-sheet.xlsx", "missing Creators sheet", book({ Invitations: I }));
{ const i = clone(I); i[4][col(i, "creator_id")] = "C999"; add("unknown-creator.xlsx", "INV-004 points at unknown creator C999", book({ Creators: C, Invitations: i })); }
{ const c = clone(C); c[3][col(c, "email")] = ""; add("creator-no-email.xlsx", "creator C003 has no email", book({ Creators: c, Invitations: I })); }
{ const i = clone(I); i[6][col(i, "manager_email")] = ""; add("no-manager-email.xlsx", "INV-006 has no manager_email", book({ Creators: C, Invitations: i })); }
{ const i = clone(I); i[8][col(i, "invite_id")] = "INV-002"; add("duplicate-invite-id.xlsx", "INV-002 appears twice", book({ Creators: C, Invitations: i })); }
{ const c = clone(C); c[5][col(c, "max_fee")] = 5000; add("max-below-standard.xlsx", "C005 max 5000 < standard 7000", book({ Creators: c, Invitations: I })); }
{ const c = clone(C); c[2][col(c, "standard_fee")] = "ten thousand"; add("fee-as-text.xlsx", "C002 standard_fee 'ten thousand'", book({ Creators: c, Invitations: I })); }
add("empty-file.xlsx", "0-byte file", Buffer.alloc(0));
add("pdf-renamed.xlsx", "a PDF renamed to .xlsx", Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"));
{
  const c = [C[0]], i = [I[0]];
  for (let k = 1; k <= 51; k++) { c.push([`C${k}`, `Creator ${k}`, `bulk${k}@example.com`, "Beauty", 8000, 11000]); i.push([`INV-${String(k).padStart(3, "0")}`, `C${k}`, "Glow Serum Launch", "1 Reel", "2026-12-20", String(I[1][col(I, "manager_email")])]); }
  add("51-invitations.xlsx", "51 invitations (limit 50)", book({ Creators: c, Invitations: i }));
}

(async () => {
  const s = await (await fetch(`${BASE}/api/settings`)).json();
  console.log(`server ${BASE}: email_mode=${s.email_mode}`);
  if (s.email_mode !== "dry") throw new Error("Refusing to run: not dry.");
  const table: string[] = [];
  for (const [file, what, bytes] of files) {
    const fd = new FormData();
    fd.append("file", new Blob([new Uint8Array(bytes)]), file);
    const r = await fetch(`${BASE}/api/upload`, { method: "POST", body: fd });
    const body = await r.json();
    let creatorEmails = 0, managerEmails = 0, batchStatus = "-";
    if (body.batch_id) {
      const b = await (await fetch(`${BASE}/api/batches/${body.batch_id}`)).json();
      batchStatus = b.status;
      creatorEmails = b.emails.filter((m: { kind: string }) => m.kind !== "file_problems").length;
      managerEmails = b.emails.filter((m: { kind: string }) => m.kind === "file_problems").length;
    }
    const alive = (await fetch(`${BASE}/api/settings`)).status;
    console.log(`\n### ${file} (${what})\n  HTTP ${r.status}  batch ${body.batch_id ?? "-"} status ${batchStatus}`);
    for (const e of body.errors ?? []) console.log(`  error: sheet=${e.sheet} row=${e.row ?? "-"} column=${e.column ?? "-"}: ${e.message}`);
    if (body.error) console.log(`  error: ${body.error}`);
    console.log(`  creator emails: ${creatorEmails}; manager problem emails: ${managerEmails}; app still up: GET /api/settings -> ${alive}`);
    const pass = r.status === 400 && creatorEmails === 0 && alive === 200 && ((body.errors?.length ?? 0) > 0 || !!body.error);
    const first = (body.errors?.[0] ? `${body.errors[0].sheet} row ${body.errors[0].row ?? "-"}: ${body.errors[0].message}` : body.error ?? "").replace(/\|/g, "/");
    table.push(`| ${file} | ${r.status} | ${first} | ${creatorEmails} | ${pass ? "PASS" : "**FAIL**"} |`);
  }
  console.log("\n| File | HTTP | First error | Creator emails | Result |\n|---|---|---|---|---|\n" + table.join("\n"));
})().catch((e) => { console.error(e); process.exit(1); });
