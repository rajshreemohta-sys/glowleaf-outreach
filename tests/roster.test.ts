import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseRoster, normalizeDate } from "@/lib/roster";
import { parseFeeCell, findAmounts, parseSingleFee, parseNumberWords, looksLikeRange, distinctFees } from "@/lib/money";

const load = (f: string) => parseRoster(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", f))));

describe("roster parsing (section 3)", () => {
  it("parses the valid file: 4 creators, 4 invitations, normalised fees and dates", () => {
    const r = load("valid.xlsx");
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.creators.map((c) => [c.creator_id, c.standard_fee, c.max_fee])).toEqual([
      ["C001", 10000, 14000], ["C002", 12000, 15000], ["C003", 8000, 10000], ["C004", 9000, 12000],
    ]);
    expect(r.invitations.map((i) => i.post_deadline)).toEqual(["2026-12-15", "2026-12-15", "2026-12-15", "2026-12-20"]);
    expect(r.invitations.map((i) => i.row)).toEqual([2, 3, 4, 5]);
    expect(r.managerEmail).toBe("manager@example.com");
  });
  it("accepts case-insensitive, padded sheet names and headers, and skips blank rows", () => {
    const r = load("valid-messy.xlsx");
    expect(r.errors).toEqual([]);
    expect(r.invitations.map((i) => i.invite_id)).toEqual(["INV-001", "INV-002"]);
  });
  it("normalizeDate handles text, Excel serial and Date", () => {
    expect(normalizeDate("2026-12-15")).toBe("2026-12-15");
    expect(normalizeDate(46371)).toBe("2026-12-15");
    expect(normalizeDate("46371")).toBe("2026-12-15");
    expect(normalizeDate(new Date(2026, 11, 15))).toBe("2026-12-15");
    expect(normalizeDate("15/12/2026")).toBe("2026-12-15");
    expect(normalizeDate("15 Dec 2026")).toBe("2026-12-15");
    expect(normalizeDate("2026-02-30")).toBeNull();
    expect(normalizeDate("soon")).toBeNull();
    expect(normalizeDate(null)).toBeNull();
  });
  it("parseFeeCell handles 10000, '10,000', '₹10,000' and rejects bad values", () => {
    expect(parseFeeCell(10000)).toBe(10000);
    expect(parseFeeCell("10,000")).toBe(10000);
    expect(parseFeeCell("₹10,000")).toBe(10000);
    expect(parseFeeCell(" Rs. 10000 ")).toBe(10000);
    for (const bad of [0, -5, 10.5, "ten", "", null, "10k"]) expect(parseFeeCell(bad)).toBeNull();
  });
});

describe("R12 validation: all or nothing, with sheet and row", () => {
  const cases: [string, RegExp, string, number | null][] = [
    ["missing-sheet.xlsx", /Missing sheet "Invitations"/, "Invitations", null],
    ["missing-column.xlsx", /Missing required column\(s\): max_fee/, "Creators", 1],
    ["empty-sheet.xlsx", /no data rows/, "Invitations", null],
    ["unknown-creator.xlsx", /"C999" is not on the Creators sheet/, "Invitations", 4],
    ["bad-creator-email.xlsx", /Invalid email/, "Creators", 3],
    ["missing-creator-email.xlsx", /Missing email/, "Creators", 3],
    ["bad-manager-email.xlsx", /Invalid manager_email/, "Invitations", 2],
    ["missing-manager-email.xlsx", /Missing manager_email/, "Invitations", 2],
    ["duplicate-invite.xlsx", /Duplicate invite_id "INV-001"/, "Invitations", 3],
    ["duplicate-creator.xlsx", /Duplicate creator_id "C001"/, "Creators", 3],
    ["non-numeric-fee.xlsx", /standard_fee must be a positive whole number/, "Creators", 2],
    ["non-positive-fee.xlsx", /standard_fee must be a positive whole number/, "Creators", 2],
    ["max-below-standard.xlsx", /max_fee \(9000\) is less than standard_fee \(10000\)/, "Creators", 2],
    ["too-many.xlsx", /Too many invitations: 51/, "Invitations", null],
    ["not-xlsx.xlsx", /not an \.xlsx file/, "-", null],
  ];
  for (const [file, msg, sheet, row] of cases) {
    it(`R12: ${file} is blocked with a located error and no invitations`, () => {
      const r = load(file);
      expect(r.ok).toBe(false);
      expect(r.invitations).toEqual([]); // nothing can be sent
      expect(r.errors).toContainEqual(expect.objectContaining({ sheet, row, message: expect.stringMatching(msg) }));
    });
  }
  it("R12: a valid manager email is found even in a broken file (for the problem report)", () => {
    expect(load("unknown-creator.xlsx").managerEmail).toBe("manager@example.com");
    expect(load("missing-sheet.xlsx").managerEmail).toBeNull();
  });
  it("R12: garbage bytes do not throw", () => {
    expect(() => parseRoster(new Uint8Array([0x50, 0x4b, 1, 2, 3]))).not.toThrow();
    expect(parseRoster(new Uint8Array([])).ok).toBe(false);
  });
});

describe("fee parsing in replies (section 5.2)", () => {
  it("parses 12k, 12,000, ₹12000, 1.2 lakh, Rs 12000", () => {
    for (const t of ["12k", "12,000", "₹12000", "Rs 12000", "12 thousand", "INR 12,000"]) {
      expect(parseSingleFee(t)).toBe(12000);
    }
    expect(parseSingleFee("1.2 lakh")).toBe(120000); // 1.2 lakh = 1,20,000
    expect(parseSingleFee("1,50,000")).toBe(150000);
  });
  it("parses number words only when they are all number words", () => {
    expect(parseNumberWords("twelve thousand")).toBe(12000);
    expect(parseNumberWords("one lakh twenty thousand")).toBe(120000);
    expect(parseNumberWords("twelve thousand please")).toBeNull();
  });
  it("two different amounts in the evidence do not parse to a single fee", () => {
    expect(parseSingleFee("10 to 12k")).toBeNull();
    expect(parseSingleFee("12000 or 13000")).toBeNull();
  });
  it("detects ranges but not deliverable counts", () => {
    expect(looksLikeRange("I can do 10 to 12k")).toBe(true);
    expect(looksLikeRange("somewhere 10-12k")).toBe(true);
    expect(looksLikeRange("₹10,000–12,000 works")).toBe(true);
    expect(looksLikeRange("I can do 1 or 2 reels for 12k")).toBe(false);
    expect(looksLikeRange("posting 2026-12-15 is fine, 12k")).toBe(false);
  });
  it("distinctFees counts fee-sized amounts only", () => {
    expect(distinctFees("1 reel, 2 stories for 12k")).toEqual([12000]);
    expect(distinctFees("I usually charge 15000 but will do 12000")).toEqual([15000, 12000]);
    expect(findAmounts("₹14,000").map((a) => a.value)).toEqual([14000]);
  });
});
