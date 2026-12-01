// Generates test rosters in tests/fixtures: one valid file plus one per R12 failure.
// Run: npm run fixtures
import * as XLSX from "xlsx";
import fs from "node:fs";
import path from "node:path";

type Row = (string | number | Date | null)[];
const dir = path.join(process.cwd(), "tests", "fixtures");
fs.mkdirSync(dir, { recursive: true });

const CH: Row = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const IH: Row = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
const MGR = "manager@example.com";

const creators = (): Row[] => [
  CH,
  ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
  ["C002", "Arjun Mehta", "arjun.mehta@example.com", "Lifestyle", "12,000", "₹15,000"],
  ["C003", "Sana Shaikh", "sana.shaikh@example.com", "Beauty", 8000, 10000],
  ["C004", "Kabir Rao", "kabir.rao@example.com", "Wellness", 9000, 12000],
];
const invitations = (): Row[] => [
  IH,
  ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", MGR],
  ["INV-002", "C002", "Glow Serum Launch", "1 Reel", 46371, MGR], // Excel serial for 2026-12-15
  ["INV-003", "C003", "Glow Serum Launch", "2 Stories", "15/12/2026", MGR],
  ["INV-004", "C004", "Glow Serum Launch", "1 Reel and 1 Story", "2026-12-20", MGR],
];

function write(name: string, sheets: Record<string, Row[]>) {
  const wb = XLSX.utils.book_new();
  for (const [sheet, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
  XLSX.writeFile(wb, path.join(dir, name));
}
const edit = (rows: Row[], r: number, c: number, v: Row[number]) => { rows[r] = [...rows[r]]; rows[r][c] = v; return rows; };

// Valid, with messy-but-allowed formatting: odd header case, spaces, blank rows, mixed sheet-name case.
write("valid.xlsx", { Creators: creators(), Invitations: invitations() });
write("valid-messy.xlsx", {
  " creators ": [[" Creator_ID ", "NAME", "Email ", "niche", "Standard_Fee", "MAX_FEE"], ...creators().slice(1, 3), [null, null, null, null, null, null]],
  INVITATIONS: [["Invite_ID", "Creator_ID", "Campaign", "Deliverables", "Post_Deadline", "Manager_Email"], [], invitations()[1], invitations()[2]],
});
write("valid-two-managers.xlsx", { Creators: creators(), Invitations: edit(invitations(), 2, 5, "second.manager@example.com") });

// One file per R12 failure.
write("missing-sheet.xlsx", { Creators: creators() });
write("missing-column.xlsx", { Creators: creators().map((r) => r.slice(0, 5)), Invitations: invitations() });
write("empty-sheet.xlsx", { Creators: creators(), Invitations: [IH] });
write("unknown-creator.xlsx", { Creators: creators(), Invitations: edit(invitations(), 3, 1, "C999") });
write("bad-creator-email.xlsx", { Creators: edit(creators(), 2, 2, "arjun.at.example.com"), Invitations: invitations() });
write("missing-creator-email.xlsx", { Creators: edit(creators(), 2, 2, null), Invitations: invitations() });
write("bad-manager-email.xlsx", { Creators: creators(), Invitations: edit(invitations(), 1, 5, "manager@") });
write("missing-manager-email.xlsx", { Creators: creators(), Invitations: edit(invitations(), 1, 5, null) });
write("duplicate-invite.xlsx", { Creators: creators(), Invitations: edit(invitations(), 2, 0, "INV-001") });
write("duplicate-creator.xlsx", { Creators: edit(creators(), 2, 0, "C001"), Invitations: invitations() });
write("non-numeric-fee.xlsx", { Creators: edit(creators(), 1, 4, "ten thousand"), Invitations: invitations() });
write("non-positive-fee.xlsx", { Creators: edit(creators(), 1, 4, 0), Invitations: invitations() });
write("max-below-standard.xlsx", { Creators: edit(creators(), 1, 5, 9000), Invitations: invitations() });
write("too-many.xlsx", {
  Creators: creators(),
  Invitations: [IH, ...Array.from({ length: 51 }, (_, i): Row => [`INV-${String(i + 1).padStart(3, "0")}`, "C001", "Glow Serum Launch", "1 Reel", "2026-12-15", MGR])],
});
fs.writeFileSync(path.join(dir, "not-xlsx.xlsx"), "creator_id,name\nC001,Riya\n");

console.log("Wrote", fs.readdirSync(dir).filter((f) => f.endsWith(".xlsx")).length, "fixtures to", dir);
