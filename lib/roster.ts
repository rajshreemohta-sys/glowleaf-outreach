// Parse and validate the uploaded roster (section 3 + R12). Pure: bytes in, data or errors out.
import * as XLSX from "xlsx";
import { z } from "zod";
import { parseFeeCell } from "./money";

export const MAX_INVITATIONS = 50; // R18

export type Creator = {
  creator_id: string; name: string; email: string; niche: string;
  standard_fee: number; max_fee: number; row: number;
};
export type Invitation = {
  invite_id: string; creator_id: string; campaign: string; deliverables: string;
  post_deadline: string; manager_email: string; row: number;
};
export type RosterError = { sheet: string; row: number | null; column: string | null; message: string };
export type RosterResult = {
  ok: boolean; creators: Creator[]; invitations: Invitation[]; errors: RosterError[];
  /** A valid manager email found anywhere in the file, used to report a blocked file (R12). */
  managerEmail: string | null;
};

const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

const emailSchema = z.email();
export const isValidEmail = (v: string) => emailSchema.safeParse(v).success;

const normHeader = (h: unknown) => String(h ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const cellText = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const isBlankRow = (r: unknown[]) => r.every((c) => cellText(c) === "");

/** post_deadline as text, Excel serial or Date -> YYYY-MM-DD, or null if not a real date. */
export function normalizeDate(v: unknown): string | null {
  const fmt = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    if (y < 2000 || y > 2200) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  if (v instanceof Date) return isNaN(v.getTime()) ? null : fmt(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return null;
    const p = XLSX.SSF.parse_date_code(v);
    return p ? fmt(p.y, p.m, p.d) : null;
  }
  const s = cellText(v);
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return fmt(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/))) return fmt(+m[1], +m[2], +m[3]);
  // Day first (Indian convention): 15/12/2026, 15-12-2026, 15.12.2026
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) return fmt(+m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(s)) return normalizeDate(Number(s));
  if (/[a-z]/i.test(s)) {
    const t = Date.parse(s + " UTC");
    if (!isNaN(t)) { const d = new Date(t); return fmt(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  }
  return null;
}

type Table = { name: string; rows: { row: number; values: Record<string, unknown> }[] };

function readSheet(wb: XLSX.WorkBook, want: string, cols: readonly string[], errors: RosterError[]): Table | null {
  const actual = wb.SheetNames.find((n) => n.trim().toLowerCase() === want.toLowerCase());
  if (!actual) {
    errors.push({ sheet: want, row: null, column: null, message: `Missing sheet "${want}". Found: ${wb.SheetNames.join(", ") || "none"}.` });
    return null;
  }
  const ws = wb.Sheets[actual];
  if (!ws["!ref"]) {
    errors.push({ sheet: want, row: null, column: null, message: `Sheet "${want}" is empty.` });
    return null;
  }
  const firstRow = XLSX.utils.decode_range(ws["!ref"]).s.r + 1;
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const headerIdx = grid.findIndex((r) => !isBlankRow(r));
  if (headerIdx === -1) {
    errors.push({ sheet: want, row: null, column: null, message: `Sheet "${want}" is empty.` });
    return null;
  }
  const headers = grid[headerIdx].map(normHeader);
  const missing = cols.filter((c) => !headers.includes(c));
  if (missing.length) {
    errors.push({ sheet: want, row: firstRow + headerIdx, column: null, message: `Missing required column(s): ${missing.join(", ")}.` });
    return null;
  }
  const rows: Table["rows"] = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    if (isBlankRow(grid[i])) continue;
    const values: Record<string, unknown> = {};
    for (const c of cols) values[c] = grid[i][headers.indexOf(c)];
    rows.push({ row: firstRow + i, values });
  }
  if (rows.length === 0) {
    errors.push({ sheet: want, row: null, column: null, message: `Sheet "${want}" has a header but no data rows.` });
    return null;
  }
  return { name: want, rows };
}

export function parseRoster(bytes: Uint8Array): RosterResult {
  const errors: RosterError[] = [];
  const fail = (managerEmail: string | null = null): RosterResult => ({ ok: false, creators: [], invitations: [], errors, managerEmail });

  // .xlsx is a zip file; anything else (CSV, PDF, empty body) is rejected up front.
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    errors.push({ sheet: "-", row: null, column: null, message: "The upload is not an .xlsx file." });
    return fail();
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: "array" });
  } catch {
    errors.push({ sheet: "-", row: null, column: null, message: "Could not read the file as an Excel workbook." });
    return fail();
  }

  const cSheet = readSheet(wb, "Creators", CREATOR_COLS, errors);
  const iSheet = readSheet(wb, "Invitations", INVITE_COLS, errors);

  // Find a usable manager email even if the file is broken, so we can report the problem.
  let managerEmail: string | null = null;
  for (const r of iSheet?.rows ?? []) {
    const e = cellText(r.values.manager_email);
    if (isValidEmail(e)) { managerEmail = e; break; }
  }
  if (!cSheet || !iSheet) return fail(managerEmail);

  const creators: Creator[] = [];
  const seenCreators = new Map<string, number>();
  for (const { row, values: v } of cSheet.rows) {
    const err = (column: string, message: string) => errors.push({ sheet: "Creators", row, column, message });
    const id = cellText(v.creator_id);
    const name = cellText(v.name);
    const email = cellText(v.email);
    const std = parseFeeCell(v.standard_fee);
    const max = parseFeeCell(v.max_fee);
    if (!id) err("creator_id", "Missing creator_id.");
    else if (seenCreators.has(id.toUpperCase())) err("creator_id", `Duplicate creator_id "${id}" (also on row ${seenCreators.get(id.toUpperCase())}).`);
    else seenCreators.set(id.toUpperCase(), row);
    if (!name) err("name", "Missing name.");
    if (!email) err("email", "Missing email.");
    else if (!isValidEmail(email)) err("email", `Invalid email "${email}".`);
    if (std === null) err("standard_fee", `standard_fee must be a positive whole number (got "${cellText(v.standard_fee)}").`);
    if (max === null) err("max_fee", `max_fee must be a positive whole number (got "${cellText(v.max_fee)}").`);
    if (std !== null && max !== null && max < std) err("max_fee", `max_fee (${max}) is less than standard_fee (${std}).`);
    if (id && name && std !== null && max !== null) {
      creators.push({ creator_id: id, name, email, niche: cellText(v.niche), standard_fee: std, max_fee: max, row });
    }
  }

  const invitations: Invitation[] = [];
  const seenInvites = new Map<string, number>();
  for (const { row, values: v } of iSheet.rows) {
    const err = (column: string, message: string) => errors.push({ sheet: "Invitations", row, column, message });
    const id = cellText(v.invite_id);
    const cid = cellText(v.creator_id);
    const campaign = cellText(v.campaign);
    const deliverables = cellText(v.deliverables);
    const deadline = normalizeDate(v.post_deadline);
    const mgr = cellText(v.manager_email);
    if (!id) err("invite_id", "Missing invite_id.");
    else if (/[\[\]\s]/.test(id)) err("invite_id", `invite_id "${id}" must not contain spaces or brackets.`);
    else if (seenInvites.has(id.toUpperCase())) err("invite_id", `Duplicate invite_id "${id}" (also on row ${seenInvites.get(id.toUpperCase())}).`);
    else seenInvites.set(id.toUpperCase(), row);
    if (!cid) err("creator_id", "Missing creator_id.");
    else if (!seenCreators.has(cid.toUpperCase())) err("creator_id", `creator_id "${cid}" is not on the Creators sheet.`);
    if (!campaign) err("campaign", "Missing campaign.");
    if (!deliverables) err("deliverables", "Missing deliverables.");
    if (!deadline) err("post_deadline", `post_deadline "${cellText(v.post_deadline)}" is not a valid date (use YYYY-MM-DD).`);
    if (!mgr) err("manager_email", "Missing manager_email.");
    else if (!isValidEmail(mgr)) err("manager_email", `Invalid manager_email "${mgr}".`);
    if (id && cid && deadline) {
      invitations.push({ invite_id: id, creator_id: cid, campaign, deliverables, post_deadline: deadline, manager_email: mgr, row });
    }
  }
  if (iSheet.rows.length > MAX_INVITATIONS) {
    errors.push({ sheet: "Invitations", row: null, column: null, message: `Too many invitations: ${iSheet.rows.length}. The limit is ${MAX_INVITATIONS} per upload.` });
  }

  if (errors.length) return fail(managerEmail);
  return { ok: true, creators, invitations, errors: [], managerEmail };
}
