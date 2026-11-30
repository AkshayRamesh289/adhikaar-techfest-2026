// In-browser document pre-check logic (demo mode). Pure functions: text in -> extracted fields
// and checks out. Produces the same VerifyResponse shape as the backend (CONTRACT §8).
// No DOM access; importable in Node for tests.

import { STATES } from "./questions.js";

export const DISCLAIMER =
  "Adhikaar pre-checks document contents. It does not certify authenticity; final verification is done by the issuing department.";

// Default checks per doc type when doc_types.json is unavailable.
export const DEFAULT_CHECKS = {
  aadhaar: ["name_match", "aadhaar_number", "dob_or_age"],
  income_certificate: ["name_match", "income_limit", "issue_date_validity"],
  caste_certificate: ["name_match", "category_match", "issue_date_validity"],
  ews_certificate: ["name_match", "category_match", "income_limit", "issue_date_validity"],
  domicile_certificate: ["name_match", "state_match", "issue_date_validity"],
  marksheet: ["name_match", "marks_threshold"],
  bank_passbook: ["name_match", "ifsc_present", "account_number_present"],
  disability_certificate: ["name_match", "disability_percent"],
  ration_card: ["name_match"],
  birth_certificate: ["name_match", "dob_or_age"],
  bonafide_certificate: ["name_match", "issue_date_validity"],
  fee_receipt: ["name_match"],
  land_record: ["name_match"],
};
export const DEFAULT_VALIDITY = {
  income_certificate: 12, ews_certificate: 12, bonafide_certificate: 12, caste_certificate: null,
  domicile_certificate: null,
};

// ---------------------------------------------------------------- helpers
const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function normalizeText(text) {
  return String(text || "")
    .replace(/\r/g, "\n")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[ \t ]+/g, " ");
}

const pad2 = (n) => String(n).padStart(2, "0");
function iso(y, m, d) {
  if (!(y > 1900 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}
const fixYear = (y) => (y < 100 ? (y > 50 ? 1900 + y : 2000 + y) : y);

const DATE_RES = [
  // 14/03/2026, 14-03-2026, 14.03.2026, 14/03/26
  { re: /\b(\d{1,2})\s?[\/\-.]\s?(\d{1,2})\s?[\/\-.]\s?(\d{4}|\d{2})\b/g, f: (m) => iso(fixYear(+m[3]), +m[2], +m[1]) },
  // 2026-03-14
  { re: /\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/g, f: (m) => iso(+m[1], +m[2], +m[3]) },
  // 14 March 2026, 14-Mar-2026, 14th Mar, 2026
  { re: /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-\/.,]*([A-Za-z]{3,9})[\s\-\/.,]*(\d{4})\b/g,
    f: (m) => (MONTHS[m[2].toLowerCase()] ? iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]) : null) },
  // March 14, 2026
  { re: /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g,
    f: (m) => (MONTHS[m[1].toLowerCase()] ? iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]) : null) },
];

/** Parse one date string in common Indian formats -> "YYYY-MM-DD" | null. */
export function parseDate(s) {
  const all = findDates(s);
  return all.length ? all[0].date : null;
}

/** All dates in text -> [{date, index}] in order of appearance. */
export function findDates(text) {
  const t = String(text || "");
  const out = [];
  for (const { re, f } of DATE_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(t))) {
      const d = f(m);
      if (d && !out.some((o) => o.index === m.index)) out.push({ date: d, index: m.index, end: m.index + m[0].length });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function monthsBetween(isoA, now) {
  const a = new Date(isoA + "T00:00:00Z");
  const b = now instanceof Date ? now : new Date(now);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) -
    (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
}

export function ageFrom(isoDob, now = new Date()) {
  return Math.floor(monthsBetween(isoDob, now) / 12);
}

export function formatINR(n) {
  if (n == null || Number.isNaN(n)) return "";
  const neg = n < 0;
  let s = String(Math.round(Math.abs(n)));
  if (s.length > 3) {
    const last3 = s.slice(-3);
    let rest = s.slice(0, -3);
    rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    s = rest + "," + last3;
  }
  return (neg ? "-" : "") + "₹" + s;
}

function formatDateHuman(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${names[m - 1]} ${y}`;
}

// ---------------------------------------------------------------- amounts
const WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const MULT = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, lac: 100000, lacs: 100000, crore: 10000000, crores: 10000000 };

/** "One Lakh Eighty Thousand" -> 180000 ; null if no number words. */
export function wordsToNumber(s) {
  const toks = String(s || "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  let total = 0, cur = 0, seen = false;
  for (const w of toks) {
    if (w === "and") continue;
    if (w in WORDS) { cur += WORDS[w]; seen = true; }
    else if (w === "hundred") { cur = (cur || 1) * 100; seen = true; }
    else if (w in MULT) { total += (cur || 1) * MULT[w]; cur = 0; seen = true; }
    else if (seen) break;
  }
  return seen ? total + cur : null;
}

/** Parse "1,80,000", "180000.00", "2.5 lakh", "2,50,000/-" -> number | null */
export function parseIndianAmount(s) {
  const str = String(s || "").trim();
  const lakh = str.match(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|l\b)/i);
  if (lakh) return Math.round(parseFloat(lakh[1]) * 100000);
  const crore = str.match(/(\d+(?:\.\d+)?)\s*(crores?|cr\b)/i);
  if (crore) return Math.round(parseFloat(crore[1]) * 10000000);
  const m = str.match(/\d[\d,]*(?:\.\d{1,2})?/);
  if (!m) return null;
  const n = parseFloat(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

const AMOUNT_RE = /(?:₹|\bRs\.?|\bINR|\bRupees)\s*[:\-]?\s*(\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:lakhs?|lacs?|crores?))?)(?:\s*\/-)?/gi;

/** Find annual income in certificate text. */
export function extractIncomeAmount(text) {
  const t = normalizeText(text);
  const cands = [];
  let m;
  AMOUNT_RE.lastIndex = 0;
  while ((m = AMOUNT_RE.exec(t))) {
    const v = parseIndianAmount(m[1]);
    if (v != null && v >= 100) cands.push({ v, index: m.index });
  }
  // bare "1,80,000/-" (Indian comma grouping) with no currency marker
  const bare = /\b(\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{2})?\s*\/-?/g;
  while ((m = bare.exec(t))) {
    const v = parseIndianAmount(m[1]);
    if (v != null && !cands.some((c) => Math.abs(c.index - m.index) < 6)) cands.push({ v, index: m.index });
  }
  // "2.5 lakh" without currency marker
  const lk = /\b(\d+(?:\.\d+)?)\s*(lakhs?|lacs?)\b/gi;
  while ((m = lk.exec(t))) {
    if (!cands.some((c) => Math.abs(c.index - m.index) < 12)) cands.push({ v: Math.round(parseFloat(m[1]) * 100000), index: m.index });
  }
  // words: "Rupees One Lakh Eighty Thousand Only"
  const wr = /rupees\s+((?:[a-z]+\s+){1,12}?)only/gi;
  while ((m = wr.exec(t))) {
    const v = wordsToNumber(m[1]);
    if (v && v >= 100 && !cands.some((c) => Math.abs(c.index - m.index) < 30)) cands.push({ v, index: m.index, words: true });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.index - b.index);
  const incomeIdx = [];
  const ire = /income/gi;
  while ((m = ire.exec(t))) incomeIdx.push(m.index);
  if (incomeIdx.length) {
    const near = cands.filter((c) => !c.words && incomeIdx.some((i) => c.index >= i && c.index - i < 200));
    if (near.length) return near[0].v;
    const nearW = cands.filter((c) => incomeIdx.some((i) => c.index >= i && c.index - i < 200));
    if (nearW.length) return nearW[0].v;
  }
  return cands.find((c) => !c.words)?.v ?? cands[0].v;
}

// ---------------------------------------------------------------- names
const NAME_STOP = new Set(["SHRI", "SRI", "SMT", "KUMARI", "KUM", "KM", "MR", "MRS", "MS", "MISS", "DR", "SELVI", "THIRU", "TMT"]);

export function cleanName(s) {
  return String(s || "").toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/)
    .filter((w) => w && !NAME_STOP.has(w)).join(" ").trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const ratio = (a, b) => (!a && !b ? 1 : 1 - levenshtein(a, b) / Math.max(a.length, b.length));

/** Name similarity 0..1 (case/honorific/order insensitive). */
export function nameSimilarity(a, b) {
  const x = cleanName(a), y = cleanName(b);
  if (!x || !y) return 0;
  const sx = x.split(" ").sort().join(" "), sy = y.split(" ").sort().join(" ");
  return Math.max(ratio(x, y), ratio(sx, sy), ratio(x.replace(/ /g, ""), y.replace(/ /g, "")));
}

/** Best fuzzy occurrence of `name` within OCR text -> { score, match } */
export function findNameInText(name, text) {
  const target = cleanName(name);
  if (!target) return { score: 0, match: null };
  const n = target.split(" ").length;
  const lines = normalizeText(text).split("\n");
  let best = { score: 0, match: null };
  for (const line of lines) {
    const toks = line.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter((w) => w && !NAME_STOP.has(w));
    for (let size = Math.max(1, n - 1); size <= n + 1; size++) {
      for (let i = 0; i + size <= toks.length; i++) {
        const cand = toks.slice(i, i + size).join(" ");
        const s = nameSimilarity(target, cand);
        if (s > best.score) best = { score: s, match: cand };
      }
    }
  }
  return best;
}

/** Labelled name extraction ("Name: X", "certify that Shri X S/o ..."). */
export function extractLabelledName(text) {
  const t = normalizeText(text);
  const pats = [
    /\bname\s*(?:of\s+(?:the\s+)?(?:applicant|candidate|student|account\s*holder|customer))?\s*[:\-]\s*([A-Za-z][A-Za-z .]{2,50})/i,
    /certif(?:y|ied)\s+that\s+(?:Shri|Sri|Smt|Kumari|Kum|Km|Mr|Ms|Miss|Selvi|Thiru|Tmt)?\.?\s*([A-Za-z][A-Za-z .]{2,50}?)\s*(?:,|\bS\/O\b|\bD\/O\b|\bW\/O\b|\bC\/O\b|\bson\b|\bdaughter\b|\bwife\b|\baged\b|\bresident\b)/i,
  ];
  for (const p of pats) {
    const m = t.match(p);
    if (m) {
      const nm = cleanName(m[1].split(/\n/)[0]);
      if (nm.length >= 3) return nm;
    }
  }
  return null;
}

// ---------------------------------------------------------------- Aadhaar
const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];

export function verhoeffValid(num) {
  const s = String(num).replace(/\D/g, "");
  let c = 0;
  const digits = s.split("").reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = VD[c][VP[i % 8][digits[i]]];
  return c === 0;
}

export function maskAadhaar(num) {
  const s = String(num).replace(/\D/g, "");
  return `XXXX XXXX ${s.slice(-4)}`;
}

export function extractAadhaar(text) {
  const t = normalizeText(text);
  const out = {};
  const re = /(?<![\d])([2-9]\d{3})[ \-]?(\d{4})[ \-]?(\d{4})(?![ \-]?\d)/g;
  let m, first = null;
  while ((m = re.exec(t))) {
    const num = m[1] + m[2] + m[3];
    if (!first) first = num;
    if (verhoeffValid(num)) { first = num; out.aadhaar_checksum_ok = true; break; }
  }
  if (first) {
    out.aadhaar_number = maskAadhaar(first);
    if (!out.aadhaar_checksum_ok) out.aadhaar_checksum_ok = verhoeffValid(first);
  }
  const dobm = t.match(/(?:DOB|D\.O\.B|Date\s*of\s*Birth|जन्म\s*तिथि)[^0-9]{0,15}([0-9]{1,2}\s?[\/\-.]\s?[0-9]{1,2}\s?[\/\-.]\s?[0-9]{4})/i);
  if (dobm) out.dob = parseDate(dobm[1]);
  if (!out.dob) {
    const yob = t.match(/(?:Year\s*of\s*Birth|YOB|जन्म\s*वर्ष)[^0-9]{0,15}((?:19|20)\d{2})/i);
    if (yob) out.yob = +yob[1];
  }
  out.gender = extractGender(t);
  const nm = extractLabelledName(t) || aadhaarNameGuess(t);
  if (nm) out.name = nm;
  return out;
}

function aadhaarNameGuess(t) {
  // On Aadhaar the English name is typically the line just above the DOB line.
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => /DOB|Date of Birth|Year of Birth|YOB/i.test(l));
  for (let k = i - 1; k >= 0 && k >= i - 2; k--) {
    const c = lines[k].replace(/[^A-Za-z .]/g, "").trim();
    if (c.length >= 3 && /^[A-Za-z][A-Za-z .]+$/.test(c) && !/government|india|unique|authority/i.test(c)) return cleanName(c);
  }
  return null;
}

export function extractGender(t) {
  if (/\b(transgender|third\s+gender)\b/i.test(t)) return "transgender";
  if (/\bfemale\b|महिला/i.test(t)) return "female";
  if (/\bmale\b|पुरुष/i.test(t)) return "male";
  return null;
}

// ---------------------------------------------------------------- other docs
/** Issue date: keyword-anchored date, else the latest date not in the future. */
export function extractIssueDate(text, now = new Date()) {
  const t = normalizeText(text);
  const dates = findDates(t);
  if (!dates.length) return null;
  const kw = /(date\s*of\s*issue|issue\s*date|issued\s*on|date\s*of\s*issuance|dated|date)\s*[:\-]?/gi;
  let m;
  const anchored = [];
  while ((m = kw.exec(t))) {
    const after = m.index + m[0].length;
    const d = dates.find((x) => x.index >= after - 1 && x.index - after < 25);
    if (d && !/birth/i.test(t.slice(Math.max(0, m.index - 12), m.index + m[0].length))) anchored.push({ d, strong: !/^date\s*[:\-]?$/i.test(m[1]) && !/^dated$/i.test(m[1]) });
  }
  const strong = anchored.find((a) => a.strong);
  if (strong) return strong.d.date;
  if (anchored.length) return anchored[anchored.length - 1].d.date;
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
  const past = dates.map((d) => d.date).filter((d) => d <= nowIso).sort();
  return past.length ? past[past.length - 1] : null;
}

/** Caste/category -> General|EWS|OBC|SC|ST|null. BC/MBC/backward -> OBC. */
export function extractCategory(text) {
  const t = normalizeText(text);
  const rules = [
    [/scheduled\s+tribes?|\bS\.?T\.?\s*(?:community|category)|\bST\b/i, "ST"],
    [/scheduled\s+castes?|\bS\.?C\.?\s*(?:community|category)|\bSC\b|अनुसूचित\s+जाति/i, "SC"],
    [/economically\s+weaker|\bEWS\b/i, "EWS"],
    [/other\s+backward|most\s+backward|backward\s+class|\bOBC\b|\bMBC\b|\bBCM?\b|\bSEBC\b|पिछड़ा/i, "OBC"],
  ];
  // Prefer the phrase right after "belongs to" / "community" (boilerplate may mention SC/ST Acts).
  const anchors = [/(?:belongs?|belonging)\s+to\s+(?:the\s+)?([\s\S]{0,120})/gi, /(?:community|caste|category)\s*[:\-]\s*([\s\S]{0,80})/gi];
  for (const are of anchors) {
    let am;
    while ((am = are.exec(t))) {
      let best = null;
      for (const [re, cat] of rules) {
        const mm = am[1].match(re);
        if (mm && (best === null || mm.index < best.idx)) best = { idx: mm.index, cat };
      }
      if (best) return best.cat;
    }
  }
  let best = null;
  for (const [re, cat] of rules) {
    const mm = t.match(re);
    if (mm && (best === null || mm.index < best.idx)) best = { idx: mm.index, cat };
  }
  return best ? best.cat : null;
}

const STATE_ALIASES = [
  ["OD", /\b(odisha|orissa)\b/i], ["PY", /\b(puducherry|pondicherry)\b/i], ["UK", /\b(uttarakhand|uttaranchal)\b/i],
  ["DL", /\b(nct\s+of\s+delhi|delhi)\b/i], ["TS", /\b(telangana)\b/i], ["CG", /\b(chhattisgarh|chattisgarh)\b/i],
  ["JK", /\bjammu\s*(?:and|&)\s*kashmir\b/i], ["AN", /\bandaman\b/i], ["DN", /\bdadra\b|\bdaman\b/i],
];

/** State code mentioned in text (prefers "resident of ..." / "domicile of ..."). */
export function extractState(text) {
  const t = normalizeText(text);
  const findIn = (s) => {
    let best = null;
    const consider = (code, idx) => { if (idx >= 0 && (best === null || idx < best.idx)) best = { idx, code }; };
    for (const st of STATES) {
      const re = new RegExp("\\b" + st.name.replace(/ and /g, "\\s+(?:and|&)\\s+").replace(/ /g, "\\s+") + "\\b", "i");
      const mm = s.match(re);
      if (mm) consider(st.code, mm.index);
      if (st.name_hi && s.includes(st.name_hi)) consider(st.code, s.indexOf(st.name_hi));
    }
    for (const [code, re] of STATE_ALIASES) { const mm = s.match(re); if (mm) consider(code, mm.index); }
    // "Pradesh" alone is ambiguous; "Andhra Pradesh" vs "Pradesh" handled by full names above.
    return best ? best.code : null;
  };
  const anchor = t.match(/(?:resident|domicile|domiciled|native|permanent(?:ly)?\s+resid\w*)\s+(?:of|in)\s+(?:the\s+)?(?:state\s+of\s+)?([\s\S]{0,140})/i);
  if (anchor) { const c = findIn(anchor[1]); if (c) return c; }
  return findIn(t);
}

/** Marks percentage from a marksheet (explicit %, obtained/max, or CGPA×9.5). */
export function extractMarksPercent(text) {
  const t = normalizeText(text);
  let m = t.match(/(?:percentage|percent|aggregate|result)\s*(?:of\s+marks)?\s*(?:obtained)?\s*[:\-=]?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%?/i);
  if (m && +m[1] <= 100 && +m[1] > 0) return +m[1];
  const pcts = [...t.matchAll(/(\d{1,3}(?:\.\d{1,2})?)\s*%/g)].map((x) => +x[1]).filter((v) => v > 0 && v <= 100);
  if (pcts.length) return pcts[pcts.length - 1];
  m = t.match(/(?:grand\s+)?total(?:\s+marks)?(?:\s+obtained)?\s*[:\-]?\s*(\d{2,4})\s*(?:\/|out\s+of|of)\s*(\d{2,4})/i) ||
      t.match(/(\d{2,4})\s*(?:\/|out\s+of)\s*(\d{3,4})\b/i);
  if (m && +m[2] > 0 && +m[1] <= +m[2]) return Math.round((+m[1] / +m[2]) * 10000) / 100;
  m = t.match(/\b(?:C?GPA|SGPA|CPI)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)/i);
  if (m && +m[1] <= 10) return Math.round(+m[1] * 9.5 * 100) / 100;
  return null;
}

export function extractDisabilityPercent(text) {
  const t = normalizeText(text);
  let m = t.match(/(?:disability|disablement|impairment)[^%\n]{0,80}?(\d{1,3})\s*(?:%|percent|per\s*cent)/i) ||
          t.match(/(\d{1,3})\s*(?:%|percent|per\s*cent)\s*(?:\([^)]*\)\s*)?(?:permanent\s+)?(?:physical\s+)?(?:disability|disablement|impairment)/i) ||
          t.match(/(?:percentage|extent)\s+of\s+(?:the\s+)?(?:disability|disablement)\s*(?:is)?\s*[:\-]?\s*(\d{1,3})/i);
  if (m && +m[1] <= 100) return +m[1];
  return null;
}

export function extractIFSC(text) {
  const t = normalizeText(text).toUpperCase();
  const m = t.match(/\b([A-Z]{4})\s?([0O])\s?([A-Z0-9]{6})\b/);
  if (!m) return null;
  let branch = m[3];
  // OCR often reads 0 as O; if the branch code is mostly digits, map O -> 0.
  if ((branch.match(/\d/g) || []).length >= 3) branch = branch.replace(/O/g, "0");
  return m[1] + "0" + branch;
}

export function extractAccountNumber(text) {
  const t = normalizeText(text);
  let m = t.match(/(?:A\/?C|Account|Acct|SB\s*A\/?C)\.?\s*(?:No|Number|#)?\.?\s*[:\-]?\s*(\d[\d ]{8,20}\d)/i);
  let num = m ? m[1].replace(/\s/g, "") : null;
  if (!num || num.length < 9 || num.length > 18) {
    const all = [...t.matchAll(/(?<!\d)(\d{9,18})(?!\d)/g)].map((x) => x[1]);
    num = all.find((x) => x.length >= 9 && x.length <= 18 && x.length !== 12) || all[0] || null;
  }
  if (!num) return null;
  return "X".repeat(Math.max(0, num.length - 4)) + num.slice(-4);
}

/** Run the extractor for a doc type -> extracted fields object. */
export function extractFields(docType, text, now = new Date()) {
  const t = normalizeText(text);
  const ex = {};
  const name = extractLabelledName(t);
  if (name) ex.name = name;
  switch (docType) {
    case "aadhaar": Object.assign(ex, extractAadhaar(t)); break;
    case "income_certificate": {
      const v = extractIncomeAmount(t); if (v != null) ex.annual_income = v;
      break;
    }
    case "ews_certificate": {
      const v = extractIncomeAmount(t); if (v != null) ex.annual_income = v;
      ex.category = "EWS"; break;
    }
    case "caste_certificate": { const c = extractCategory(t); if (c) ex.category = c; break; }
    case "domicile_certificate": { const s = extractState(t); if (s) ex.state = s; break; }
    case "marksheet": { const p = extractMarksPercent(t); if (p != null) ex.percent = p; break; }
    case "disability_certificate": { const p = extractDisabilityPercent(t); if (p != null) ex.disability_percent = p; break; }
    case "bank_passbook": {
      const i = extractIFSC(t); if (i) ex.ifsc = i;
      const a = extractAccountNumber(t); if (a) ex.account_number = a;
      break;
    }
    case "birth_certificate": {
      const m = t.match(/(?:date\s*of\s*birth|DOB)[^0-9A-Za-z]{0,10}([^\n]{6,25})/i);
      const d = m && parseDate(m[1]); if (d) ex.dob = d; break;
    }
    default: break;
  }
  if (!["aadhaar", "marksheet", "bank_passbook", "birth_certificate"].includes(docType)) {
    const d = extractIssueDate(t, now); if (d) ex.issue_date = d;
  }
  if (!ex.state && docType !== "domicile_certificate") { const s = extractState(t); if (s) ex.state = s; }
  return ex;
}

// ---------------------------------------------------------------- limits from rules
function leaves(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node.all)) node.all.forEach((n) => leaves(n, out));
  else if (Array.isArray(node.any)) node.any.forEach((n) => leaves(n, out));
  else if (node.field) out.push(node);
  return out;
}

/** Derive check limits from a scheme's rules. */
export function deriveLimits(scheme) {
  const lim = { income_max: null, income_strict: false, categories: null, min_percent: null, state: null, min_disability: null, min_age: null, max_age: null };
  if (!scheme) return lim;
  if (scheme.level === "state" && scheme.state) lim.state = scheme.state;
  for (const c of leaves(scheme.rules)) {
    const v = c.value;
    switch (c.field) {
      case "annual_income":
        if ((c.op === "lte" || c.op === "lt") && typeof v === "number") {
          if (lim.income_max == null || v < lim.income_max) { lim.income_max = v; lim.income_strict = c.op === "lt"; }
        } else if (c.op === "between" && Array.isArray(v)) {
          if (lim.income_max == null || v[1] < lim.income_max) { lim.income_max = v[1]; lim.income_strict = false; }
        }
        break;
      case "category": {
        const set = c.op === "in" ? v : c.op === "eq" ? [v] : null;
        if (Array.isArray(set)) lim.categories = [...new Set([...(lim.categories || []), ...set])];
        break;
      }
      case "last_exam_percent":
        if ((c.op === "gte" || c.op === "gt") && typeof v === "number") lim.min_percent = Math.max(lim.min_percent ?? 0, v);
        else if (c.op === "between" && Array.isArray(v)) lim.min_percent = Math.max(lim.min_percent ?? 0, v[0]);
        break;
      case "state":
        if (c.op === "eq") lim.state = v;
        break;
      case "disability_percent":
        if ((c.op === "gte" || c.op === "gt") && typeof v === "number") lim.min_disability = Math.max(lim.min_disability ?? 0, v);
        break;
      case "age":
        if (c.op === "gte" || c.op === "gt") lim.min_age = v;
        if (c.op === "lte" || c.op === "lt") lim.max_age = v;
        if (c.op === "between" && Array.isArray(v)) { lim.min_age = v[0]; lim.max_age = v[1]; }
        break;
      default: break;
    }
  }
  return lim;
}

// ---------------------------------------------------------------- checks
const ck = (id, status, message) => ({ id, status, message });
const stateLabel = (code) => (STATES.find((s) => s.code === code) || {}).name || code;

export function runCheck(id, ctx) {
  const { extracted: ex, text, profile = {}, limits = {}, validityMonths, now = new Date() } = ctx;
  switch (id) {
    case "name_match": {
      if (!profile.name || !String(profile.name).trim()) return ck(id, "warn", "Add your name in the questionnaire to compare it with the document");
      const found = findNameInText(profile.name, text);
      const viaLabel = ex.name ? nameSimilarity(profile.name, ex.name) : 0;
      const score = Math.max(found.score, viaLabel);
      if (found.match && found.score >= viaLabel && found.score >= 0.6) ex.name = found.match;
      const pct = Math.round(score * 100);
      if (score >= 0.8) return ck(id, "pass", `Name matches "${ex.name || profile.name}" (${pct}% similar)`);
      if (score >= 0.6) return ck(id, "warn", `Name is similar but not exact: "${ex.name}" vs "${profile.name}" (${pct}%). Check spelling`);
      return ck(id, "fail", `Your name "${profile.name}" was not found on this document`);
    }
    case "aadhaar_number": {
      if (!ex.aadhaar_number) return ck(id, "warn", "Could not read a 12-digit Aadhaar number");
      if (ex.aadhaar_checksum_ok === false) return ck(id, "warn", `Found ${ex.aadhaar_number} but its check digit looks wrong; the image may be blurry`);
      return ck(id, "pass", `Valid-format Aadhaar number ${ex.aadhaar_number}`);
    }
    case "dob_or_age": {
      let age = null, shown = null;
      if (ex.dob) { age = ageFrom(ex.dob, now); shown = `DOB ${formatDateHuman(ex.dob)}`; }
      else if (ex.yob) { age = (now instanceof Date ? now : new Date(now)).getUTCFullYear() - ex.yob; shown = `Year of birth ${ex.yob}`; }
      if (age == null) return ck(id, "warn", "Could not read date of birth");
      if (limits.min_age != null && age < limits.min_age) return ck(id, "fail", `${shown} gives age ${age}, below the minimum ${limits.min_age}`);
      if (limits.max_age != null && age > limits.max_age) return ck(id, "fail", `${shown} gives age ${age}, above the maximum ${limits.max_age}`);
      if (profile.age != null && profile.age !== "" && Math.abs(Number(profile.age) - age) > 1)
        return ck(id, "warn", `${shown} gives age ${age}, but you entered ${profile.age}`);
      return ck(id, "pass", `${shown} (age ${age})`);
    }
    case "income_limit": {
      if (ex.annual_income == null) return ck(id, "warn", "Could not read the income amount");
      const amt = formatINR(ex.annual_income);
      if (limits.income_max == null) return ck(id, "pass", `Income ${amt} read; this scheme has no income limit`);
      const ok = limits.income_strict ? ex.annual_income < limits.income_max : ex.annual_income <= limits.income_max;
      return ok ? ck(id, "pass", `Income ${amt} is within the ${formatINR(limits.income_max)} limit`)
        : ck(id, "fail", `Income ${amt} exceeds the ${formatINR(limits.income_max)} limit`);
    }
    case "issue_date_validity": {
      if (!ex.issue_date) return ck(id, "warn", "Could not read the issue date");
      const months = monthsBetween(ex.issue_date, now);
      const when = formatDateHuman(ex.issue_date);
      if (months < 0) return ck(id, "warn", `Issue date ${when} is in the future; please check`);
      if (validityMonths == null) return ck(id, "pass", `Issued on ${when}; no expiry for this document`);
      const ago = months === 0 ? "this month" : months === 1 ? "1 month ago" : `${months} months ago`;
      if (months >= validityMonths) return ck(id, "fail", `Issued ${ago} (${when}); valid for only ${validityMonths} months. Get a fresh certificate`);
      if (validityMonths - months <= 2) return ck(id, "warn", `Issued ${ago}; valid for ${validityMonths} months, expires soon`);
      return ck(id, "pass", `Issued ${ago}; valid for ${validityMonths} months`);
    }
    case "category_match": {
      if (!ex.category) return ck(id, "warn", "Could not read the caste/category");
      if (limits.categories && limits.categories.length && !limits.categories.includes(ex.category))
        return ck(id, "fail", `Certificate shows ${ex.category}; this scheme is for ${limits.categories.join("/")}`);
      if (profile.category && profile.category !== ex.category)
        return ck(id, "warn", `Certificate shows ${ex.category}, but you selected ${profile.category}`);
      return ck(id, "pass", `Category ${ex.category}${limits.categories ? " is eligible" : ""}`);
    }
    case "state_match": {
      if (!ex.state) return ck(id, "warn", "Could not read the state");
      const want = limits.state || profile.state;
      if (!want) return ck(id, "pass", `State: ${stateLabel(ex.state)}`);
      return ex.state === want ? ck(id, "pass", `Domicile ${stateLabel(ex.state)} matches`)
        : ck(id, limits.state ? "fail" : "warn", `Document shows ${stateLabel(ex.state)}, expected ${stateLabel(want)}`);
    }
    case "marks_threshold": {
      if (ex.percent == null) return ck(id, "warn", "Could not read marks percentage");
      if (limits.min_percent == null) return ck(id, "pass", `Marks ${ex.percent}% read; no minimum for this scheme`);
      return ex.percent >= limits.min_percent ? ck(id, "pass", `Marks ${ex.percent}% meet the ${limits.min_percent}% minimum`)
        : ck(id, "fail", `Marks ${ex.percent}% are below the ${limits.min_percent}% minimum`);
    }
    case "disability_percent": {
      if (ex.disability_percent == null) return ck(id, "warn", "Could not read disability percentage");
      const min = limits.min_disability ?? 40;
      return ex.disability_percent >= min ? ck(id, "pass", `Disability ${ex.disability_percent}% meets the ${min}% requirement`)
        : ck(id, "fail", `Disability ${ex.disability_percent}% is below the ${min}% requirement`);
    }
    case "ifsc_present":
      return ex.ifsc ? ck(id, "pass", `IFSC ${ex.ifsc} found`) : ck(id, "warn", "IFSC code not found; the passbook page must show it");
    case "account_number_present":
      return ex.account_number ? ck(id, "pass", `Account number ${ex.account_number} found`) : ck(id, "warn", "Account number not found");
    case "account_type": {
      if (/\bminor\b/i.test(text)) return ck(id, "fail", "Minor savings account (operated by a guardian). Scholarship DBT is paid into the student's own regular savings account — convert it or open a regular account");
      if (/\b(savings|SB)\b/i.test(text)) return ck(id, "pass", "Regular savings account");
      return ck(id, "warn", "Could not read the account type; scholarships need a regular savings account");
    }
    case "dbt_seeding": {
      if (/(un\s*-?\s*seeded|not\s+seeded|seeding\s*[:\-]?\s*(no|pending|inactive)|DBT\s*(status)?\s*[:\-]?\s*(inactive|disabled|no)\b)/i.test(text))
        return ck(id, "fail", "Aadhaar is NOT seeded with NPCI for DBT — PFMS will reject scholarship payments to this account. Ask the bank to seed Aadhaar (NPCI mapper)");
      if (/(NPCI|DBT|Aadhaar)[^\n]{0,40}\b(seeded|active|enabled|mapped|linked|yes)\b/i.test(text))
        return ck(id, "pass", "Aadhaar seeded with NPCI — DBT-ready for PFMS payments");
      return ck(id, "warn", "Could not confirm Aadhaar–NPCI (DBT) seeding; check with your bank before applying");
    }
    default:
      return ck(id, "warn", "Check not supported offline");
  }
}

const RANK = { pass: 0, warn: 1, fail: 2 };
export const worst = (statuses) => statuses.reduce((a, s) => (RANK[s] > RANK[a] ? s : a), "pass");

/**
 * Build one document result from OCR text.
 * docTypeInfo: entry from doc_types.json (may be undefined).
 */
export function checkDocument({ docType, text, profile = {}, scheme = null, docTypeInfo = null, label = null, now = new Date() }) {
  const info = docTypeInfo || {};
  const lbl = label || info.label || docType;
  const t = normalizeText(text || "");
  const verifiable = info.verifiable !== undefined ? info.verifiable : !["photo", "signature"].includes(docType);
  if (!verifiable) {
    return { docType, label: lbl, extracted: {}, status: "pass",
      checks: [ck("not_verifiable", "pass", "Not checked automatically; use the File Reducer to meet the portal's size rules")] };
  }
  const letters = (t.match(/[A-Za-z0-9]/g) || []).length;
  if (letters < 20) {
    return { docType, label: lbl, extracted: {}, status: "warn",
      checks: [ck("readable", "warn", "Could not read the text clearly. Upload a sharper, well-lit, straight photo or scan")] };
  }
  const extracted = extractFields(docType, t, now);
  const ids = (Array.isArray(info.checks) && info.checks.length ? info.checks : DEFAULT_CHECKS[docType]) || ["name_match"];
  const validityMonths = info.validity_months !== undefined ? info.validity_months : (DEFAULT_VALIDITY[docType] ?? null);
  const limits = deriveLimits(scheme);
  const ctx = { extracted, text: t, profile, limits, validityMonths, now };
  const allIds = docType === "bank_passbook" ? [...new Set([...ids, "account_type", "dbt_seeding"])] : ids;
  const checks = allIds.map((id) => runCheck(id, ctx));
  return { docType, label: lbl, extracted, checks, status: worst(checks.map((c) => c.status)) };
}

/** Are two names the same person written differently (e.g. "KARTHIK RAJ" vs "R. KARTHIK")? */
function initialsVariant(a, b) {
  const x = cleanName(a).split(" "), y = cleanName(b).split(" ");
  const full = (t) => t.filter((w) => w.length > 1), init = (t) => t.filter((w) => w.length === 1);
  const [lx, ly] = [full(x), full(y)];
  const shared = lx.filter((w) => ly.includes(w));
  if (!shared.length) return false;
  const rest = [...lx.filter((w) => !shared.includes(w)), ...ly.filter((w) => !shared.includes(w))];
  const inits = [...init(x), ...init(y)];
  return inits.length > 0 && rest.every((w) => inits.includes(w[0]));
}

/** Checks that compare documents with each other (name and date of birth consistency). */
export function crossDocumentChecks(documents, labelOf = (d) => d.label || d.docType) {
  const out = [];
  const named = documents.filter((d) => d.extracted && d.extracted.name);
  if (named.length >= 2) {
    const ref = named.find((d) => d.docType === "aadhaar") || named[0];
    const bad = [];
    for (const d of named) {
      if (d === ref) continue;
      const a = cleanName(ref.extracted.name), b = cleanName(d.extracted.name);
      const sim = nameSimilarity(a, b);
      if (a !== b && (sim < 0.92 || initialsVariant(a, b))) bad.push({ d, b, initials: initialsVariant(a, b), sim });
    }
    if (!bad.length) out.push(ck("cross_name", "pass", `Name is identical on all ${named.length} documents ("${cleanName(ref.extracted.name)}")`));
    for (const x of bad) out.push(ck("cross_name", "fail",
      `Name differs between ${labelOf(ref)} ("${cleanName(ref.extracted.name)}") and ${labelOf(x.d)} ("${x.b}")` +
      (x.initials ? " — initial vs full name. NSP/PFMS match names exactly: get the record corrected or attach a name-correction affidavit" : " — get it corrected before applying")));
  }
  const dobs = documents.filter((d) => d.extracted && d.extracted.dob);
  if (dobs.length >= 2) {
    const set = new Set(dobs.map((d) => d.extracted.dob));
    out.push(set.size === 1 ? ck("cross_dob", "pass", `Date of birth matches on ${dobs.length} documents`)
      : ck("cross_dob", "fail", `Date of birth differs across documents (${[...set].join(" vs ")})`));
  }
  return out;
}

/** 0–100 readiness score: pass = 1, warning = ½, fail or missing required document = 0. */
export function dossierScore(documents, crossChecks = [], missingRequired = 0) {
  const all = [...documents.flatMap((d) => d.checks || []), ...crossChecks];
  const pts = all.reduce((s, c) => s + (c.status === "pass" ? 1 : c.status === "warn" ? 0.5 : 0), 0);
  const total = all.length + missingRequired;
  return total ? Math.round((pts / total) * 100) : 0;
}

export function buildVerifyResponse(schemeId, documents) {
  return {
    schemeId,
    overall: documents.length ? worst(documents.map((d) => d.status)) : "warn",
    documents,
    disclaimer: DISCLAIMER,
  };
}
