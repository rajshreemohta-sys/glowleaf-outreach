// Pure helpers for reading money amounts out of text and sheet cells.

export type Amount = { value: number; raw: string; index: number };

const MONEY_RE =
  /(₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?\s*(k\b|thousand\b|lakhs?\b|lacs?\b)?/gi;

/** Every number in the text, scaled by k / thousand / lakh. "1.2 lakh" -> 120000. */
export function findAmounts(text: string): Amount[] {
  const out: Amount[] = [];
  for (const m of text.matchAll(MONEY_RE)) {
    const whole = m[2].replace(/,/g, "");
    const num = Number(m[3] ? `${whole}.${m[3]}` : whole);
    if (!Number.isFinite(num)) continue;
    const suffix = (m[4] || "").toLowerCase();
    let mult = 1;
    if (suffix === "k" || suffix === "thousand") mult = 1000;
    else if (suffix.startsWith("lakh") || suffix.startsWith("lac")) mult = 100000;
    out.push({ value: Math.round(num * mult), raw: m[0].trim(), index: m.index ?? 0 });
  }
  return out;
}

const ONES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** "twelve thousand five hundred" -> 12500. Returns null if any word is not a number word. */
export function parseNumberWords(text: string): number | null {
  const words = text.toLowerCase().replace(/[-,]/g, " ").replace(/\b(rupees|rs|inr|and)\b/g, " ")
    .split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  let total = 0, current = 0, seen = false;
  for (const w of words) {
    if (w in ONES) { current += ONES[w]; seen = true; }
    else if (w in TENS) { current += TENS[w]; seen = true; }
    else if (w === "hundred") { current = (current || 1) * 100; seen = true; }
    else if (w === "thousand") { total += (current || 1) * 1000; current = 0; seen = true; }
    else if (w === "lakh" || w === "lakhs" || w === "lac") { total += (current || 1) * 100000; current = 0; seen = true; }
    else return null;
  }
  return seen ? total + current : null;
}

/** Parse a single fee expression (used for the evidence check). Null if zero or 2+ amounts. */
export function parseSingleFee(evidence: string): number | null {
  const amounts = findAmounts(evidence);
  if (amounts.length === 1) return amounts[0].value;
  if (amounts.length === 0) return parseNumberWords(evidence);
  const distinct = new Set(amounts.map((a) => a.value));
  return distinct.size === 1 ? amounts[0].value : null;
}

/** Sheet fee cell: 10000, "10,000", "₹10,000", "Rs 10000". Positive whole numbers only. */
export function parseFeeCell(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/**
 * Amounts in an outgoing email body that could be a fee. Invite IDs (INV-001) and
 * ISO dates (2026-12-15) are removed first so they are not mistaken for money.
 */
export function moneyInBody(body: string): number[] {
  const cleaned = body.replace(/\bINV-[\w-]+/gi, " ").replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  return findAmounts(cleaned).map((a) => a.value);
}

const stripDates = (t: string) =>
  t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, " ");

function scale(n: string, suffix?: string): number {
  const v = Number(n.replace(/,/g, ""));
  const s = (suffix || "").toLowerCase();
  if (s === "k" || s === "thousand") return v * 1000;
  if (s.startsWith("lakh")) return v * 100000;
  return v;
}

const RANGE_RE =
  /(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|thousand)?\s*(?:-|–|—|to|or)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|lakhs?|thousand)?/gi;

/** True if the text contains a fee range: "10 to 12k", "10-12k", "₹10,000–12,000". "1 or 2 reels" is not. */
export function looksLikeRange(text: string): boolean {
  for (const m of stripDates(text).matchAll(RANGE_RE)) {
    const b = scale(m[3], m[4]);
    const a = scale(m[1], m[2] || m[4]); // "10 to 12k": the k applies to both sides
    if (a >= 1000 || b >= 1000) return true;
  }
  return false;
}

/** Distinct fee-sized amounts (>= 1000) in a creator's message. Two or more = two different fees. */
export function distinctFees(text: string): number[] {
  return [...new Set(findAmounts(stripDates(text)).map((a) => a.value).filter((v) => v >= 1000))];
}
