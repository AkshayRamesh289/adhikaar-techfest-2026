"""Field extraction from OCR text (Amazon Textract LINE blocks) for Indian documents.

Every extractor takes ``lines: list[str]`` (Textract LINE text, top to bottom) and
returns a plain dict of extracted fields. Missing fields are simply absent.
Heuristics are deliberately forgiving: OCR on phone photos is noisy, and every
result is a *pre-check*, never a certification.

Public API:
    extract(doc_type, lines, today=None) -> dict
    name_similarity(a, b) -> float in [0, 1]
    parse_amount(text) / parse_date(text) / find_dates(text) / find_state(text)
    format_inr(n) -> "₹1,80,000"
    mask_aadhaar("234567890123") -> "XXXX XXXX 0123"
"""

from __future__ import annotations

import re
from datetime import date
from difflib import SequenceMatcher

# --------------------------------------------------------------------------- #
# Formatting helpers
# --------------------------------------------------------------------------- #


def format_indian(n: float | int) -> str:
    """1800000 -> '18,00,000' (Indian digit grouping)."""
    neg = n < 0
    n = abs(n)
    if float(n).is_integer():
        int_part, frac = str(int(n)), ""
    else:
        int_part, frac = f"{n:.2f}".split(".")
    if len(int_part) > 3:
        head, tail = int_part[:-3], int_part[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        int_part = ",".join(groups + [tail])
    return ("-" if neg else "") + int_part + ("." + frac if frac else "")


def format_inr(n: float | int) -> str:
    return "₹" + format_indian(n)


def mask_aadhaar(number: str) -> str:
    digits = re.sub(r"\D", "", number or "")
    return f"XXXX XXXX {digits[-4:]}" if len(digits) >= 4 else "XXXX XXXX XXXX"


def mask_account(number: str) -> str:
    digits = re.sub(r"\D", "", number or "")
    return "X" * max(len(digits) - 4, 0) + digits[-4:]


# --------------------------------------------------------------------------- #
# Verhoeff checksum (Aadhaar's last digit is a Verhoeff check digit)
# --------------------------------------------------------------------------- #
_V_D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
_V_P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]
_V_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9]


def verhoeff_valid(number: str) -> bool:
    c = 0
    for i, ch in enumerate(reversed(number)):
        c = _V_D[c][_V_P[i % 8][int(ch)]]
    return c == 0


def verhoeff_check_digit(number: str) -> str:
    c = 0
    for i, ch in enumerate(reversed(number)):
        c = _V_D[c][_V_P[(i + 1) % 8][int(ch)]]
    return str(_V_INV[c])


# --------------------------------------------------------------------------- #
# Dates
# --------------------------------------------------------------------------- #
_MONTHS = {
    m: i + 1
    for i, names in enumerate([
        ("jan", "january"), ("feb", "february"), ("mar", "march"), ("apr", "april"),
        ("may",), ("jun", "june"), ("jul", "july"), ("aug", "august"),
        ("sep", "sept", "september"), ("oct", "october"), ("nov", "november"), ("dec", "december"),
    ])
    for m in names
}
_MON_RE = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"

_DATE_PATTERNS = [
    # 14/03/2026, 14-03-2026, 14.03.2026, 14/3/26
    ("dmy", re.compile(r"(?<!\d)(\d{1,2})\s?[/.\-]\s?(\d{1,2})\s?[/.\-]\s?(\d{4}|\d{2})(?!\d)")),
    # 2026-03-14
    ("ymd", re.compile(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)")),
    # 14 March 2026, 14th Mar, 2026, 14-Mar-2026
    ("d_mon_y", re.compile(r"(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*(?:of\s+)?" + _MON_RE + r"[a-z]*[\s,\-/.]*(\d{4})", re.I)),
    # March 14, 2026
    ("mon_d_y", re.compile(_MON_RE + r"[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})", re.I)),
]


def _mk_date(y: int, m: int, d: int) -> date | None:
    if y < 100:
        y += 2000 if y <= (date.today().year % 100) + 1 else 1900
    try:
        dt = date(y, m, d)
    except ValueError:
        return None
    return dt if 1900 <= dt.year <= 2100 else None


def find_dates(text: str) -> list[tuple[date, int]]:
    """All dates in text as (date, char_position), sorted by position."""
    found: dict[int, date] = {}
    for kind, rx in _DATE_PATTERNS:
        for m in rx.finditer(text):
            if any(abs(m.start() - p) < 3 for p in found):
                continue
            g = m.groups()
            if kind == "dmy":
                dt = _mk_date(int(g[2]), int(g[1]), int(g[0]))
            elif kind == "ymd":
                dt = _mk_date(int(g[0]), int(g[1]), int(g[2]))
            elif kind == "d_mon_y":
                dt = _mk_date(int(g[2]), _MONTHS[g[1].lower()[:3]], int(g[0]))
            else:
                dt = _mk_date(int(g[2]), _MONTHS[g[0].lower()[:3]], int(g[1]))
            if dt:
                found[m.start()] = dt
    return sorted(((d, p) for p, d in found.items()), key=lambda x: x[1])


def parse_date(text: str) -> date | None:
    ds = find_dates(text)
    return ds[0][0] if ds else None


def _date_after_keyword(text: str, keywords: str, window: int = 60) -> date | None:
    for km in re.finditer(keywords, text, re.I):
        seg = text[km.end(): km.end() + window]
        ds = find_dates(seg)
        if ds:
            return ds[0][0]
    return None


def months_between(earlier: date, later: date) -> int:
    months = (later.year - earlier.year) * 12 + (later.month - earlier.month)
    if later.day < earlier.day:
        months -= 1
    return months


def age_on(dob: date, today: date) -> int:
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


# --------------------------------------------------------------------------- #
# Money
# --------------------------------------------------------------------------- #
_WORD_NUM = {
    w: i for i, w in enumerate(
        "zero one two three four five six seven eight nine ten eleven twelve thirteen "
        "fourteen fifteen sixteen seventeen eighteen nineteen".split()
    )
}
_WORD_NUM.update({w: (i + 2) * 10 for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split())})
_WORD_NUM["fourty"] = 40
_SCALES = {"hundred": 100, "thousand": 1_000, "lakh": 100_000, "lakhs": 100_000, "lac": 100_000,
           "lacs": 100_000, "crore": 10_000_000, "crores": 10_000_000}


def words_to_number(text: str) -> int | None:
    """'One Lakh Eighty Thousand' -> 180000 (Indian numbering words)."""
    tokens = re.findall(r"[a-z]+", text.lower().replace("-", " "))
    total, current, seen = 0, 0, False
    for t in tokens:
        if t in ("and", "only", "rupees", "rupee", "rs"):
            continue
        if t in _WORD_NUM:
            current += _WORD_NUM[t]
            seen = True
        elif t == "hundred":
            current = (current or 1) * 100
            seen = True
        elif t in _SCALES:
            total += (current or 1) * _SCALES[t]
            current, seen = 0, True
        else:
            break  # stop at the first non-number word
    return total + current if seen else None


_LAKH = r"(?:lakhs?|lacs?|lakh)"
_CUR_AMOUNT = re.compile(
    r"(?:rs\.?|inr|₹|rupees)\s*[:\-]?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:/-)?\s*(" + _LAKH + r")?", re.I
)
_LAKH_AMOUNT = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)\s*" + _LAKH + r"\b", re.I)
_WORDS_AMOUNT = re.compile(r"rupees\s+((?:[a-z]+[\s\-]+){1,12}?)only", re.I)


def _to_amount(num: str, lakh: str | None) -> float | None:
    try:
        v = float(num.replace(",", ""))
    except ValueError:
        return None
    return v * 100_000 if lakh else v


def find_amounts(text: str) -> list[tuple[float, int]]:
    """Money amounts as (value_in_rupees, position)."""
    out: dict[int, float] = {}
    for m in _CUR_AMOUNT.finditer(text):
        v = _to_amount(m.group(1), m.group(2))
        if v is not None:
            out[m.start()] = v
    for m in _LAKH_AMOUNT.finditer(text):
        if not any(abs(m.start() - p) < 12 for p in out):
            out[m.start()] = float(m.group(1)) * 100_000
    for m in _WORDS_AMOUNT.finditer(text):
        v = words_to_number(m.group(1))
        if v and not any(abs(m.start() - p) < 3 for p in out):
            out[m.start()] = float(v)
    return sorted(((v, p) for p, v in out.items()), key=lambda x: x[1])


def parse_amount(text: str) -> float | None:
    a = find_amounts(text)
    return a[0][0] if a else None


# --------------------------------------------------------------------------- #
# States
# --------------------------------------------------------------------------- #
STATE_NAMES = {
    "AN": ["andaman and nicobar", "andaman & nicobar", "andaman"], "AP": ["andhra pradesh"],
    "AR": ["arunachal pradesh"], "AS": ["assam"], "BR": ["bihar"], "CH": ["chandigarh"],
    "CG": ["chhattisgarh", "chattisgarh", "chhatisgarh"],
    "DN": ["dadra and nagar haveli", "daman and diu", "dadra & nagar haveli"],
    "DL": ["delhi", "nct of delhi", "new delhi"], "GA": ["goa"], "GJ": ["gujarat"],
    "HR": ["haryana"], "HP": ["himachal pradesh"], "JK": ["jammu and kashmir", "jammu & kashmir"],
    "JH": ["jharkhand"], "KA": ["karnataka"], "KL": ["kerala"], "LA": ["ladakh"],
    "LD": ["lakshadweep"], "MP": ["madhya pradesh"], "MH": ["maharashtra"], "MN": ["manipur"],
    "ML": ["meghalaya"], "MZ": ["mizoram"], "NL": ["nagaland"], "OD": ["odisha", "orissa"],
    "PY": ["puducherry", "pondicherry"], "PB": ["punjab"], "RJ": ["rajasthan"], "SK": ["sikkim"],
    "TN": ["tamil nadu", "tamilnadu", "tamil nadu state"], "TS": ["telangana"], "TR": ["tripura"],
    "UP": ["uttar pradesh"], "UK": ["uttarakhand", "uttaranchal"], "WB": ["west bengal"],
}
STATE_DISPLAY = {code: names[0].title().replace(" And ", " and ") for code, names in STATE_NAMES.items()}
STATE_DISPLAY.update({"DL": "Delhi", "TN": "Tamil Nadu", "JK": "Jammu and Kashmir"})
_STATE_RX = [
    (code, re.compile(r"\b" + r"\s*".join(map(re.escape, n.split())) + r"\b", re.I))
    for code, names in STATE_NAMES.items() for n in names
]


def find_states(text: str) -> list[tuple[str, int]]:
    """Non-overlapping state mentions as (code, position); longest match wins."""
    spans = sorted(
        ((m.start(), m.end(), code) for code, rx in _STATE_RX for m in rx.finditer(text)),
        key=lambda x: (x[0], -(x[1] - x[0])),
    )
    out, last_end = [], -1
    for start, end, code in spans:
        if start >= last_end:
            out.append((code, start))
            last_end = end
    return out


def find_state(text: str) -> str | None:
    """Best guess state code; prefer one following resident/domicile wording."""
    hits = find_states(text)
    if not hits:
        return None
    for km in re.finditer(r"resident|domicile|domiciled|native|permanent(?:ly)?|belongs? to the state", text, re.I):
        after = [c for c, p in hits if km.end() <= p <= km.end() + 160]
        if after:
            return after[0]
    counts: dict[str, int] = {}
    for c, _ in hits:
        counts[c] = counts.get(c, 0) + 1
    return max(counts, key=lambda c: (counts[c], -min(p for cc, p in hits if cc == c)))


# --------------------------------------------------------------------------- #
# Names
# --------------------------------------------------------------------------- #
_TITLES = {
    "MR", "MRS", "MS", "MISS", "SHRI", "SHREE", "SRI", "SMT", "KUMARI", "KUM", "THIRU",
    "THIRUMATHI", "TMT", "SELVAN", "SELVI", "DR", "MASTER", "MST", "KU", "SH",
}
_TITLE_RX = r"(?:thirumathi|thiru|tmt|selvan|selvi|shri|shree|sri|smt|kumari|kum|mrs|mr|ms|miss|dr|master|sh)\b"


def normalize_name(name: str) -> list[str]:
    """Upper-case tokens with titles, dots and punctuation removed."""
    s = re.sub(r"[^A-Za-z\s.]", " ", name or "").upper().replace(".", " ")
    toks = [t for t in s.split() if t]
    while toks and toks[0] in _TITLES:  # titles only at the front ("Kumar" is a real surname)
        toks.pop(0)
    return toks


def _token_score(a: str, b: str) -> float:
    if a == b:
        return 1.0
    if len(a) == 1 or len(b) == 1:  # initial vs full token
        return 0.9 if a[0] == b[0] else 0.0
    r = SequenceMatcher(None, a, b).ratio()
    return r if r >= 0.75 else 0.0


def name_similarity(a: str, b: str) -> float:
    """Fuzzy, order-independent token match. 1.0 = same name.

    'RAVI KUMAR S' ~ 'Ravi Kumar' -> high (missing initial tolerated),
    'S. Ravi Kumar' ~ 'Ravi Kumar Selvam' -> high (initial matches Selvam).
    """
    ta, tb = normalize_name(a), normalize_name(b)
    if not ta or not tb:
        return 0.0
    short, long_ = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    remaining = list(long_)
    credit = 0.0
    # Match full tokens first so initials don't steal a token a full word needs.
    for tok in sorted(short, key=len, reverse=True):
        best_i, best = -1, 0.0
        for i, cand in enumerate(remaining):
            sc = _token_score(tok, cand)
            if sc > best:
                best_i, best = i, sc
        if best_i >= 0:
            credit += best
            remaining.pop(best_i)
    coverage = credit / len(short)
    # A single-token name matching only one of several tokens is weaker evidence.
    weight = 0.85 if len(short) >= 2 else 0.65
    token_score = weight * coverage + (1 - weight) * (len(short) / len(long_))
    joined = SequenceMatcher(None, "".join(sorted(ta)), "".join(sorted(tb))).ratio()
    compact = SequenceMatcher(None, "".join(ta), "".join(tb)).ratio()  # "RAVIKUMAR" vs "RAVI KUMAR"
    return round(max(token_score, joined, compact), 3)


def _clean_name(raw: str) -> str | None:
    raw = re.split(r"\s{2,}|\||;|\(|,", raw.strip())[0]
    toks = [t for t in re.sub(r"[^A-Za-z.\s']", " ", raw).split()]
    while toks and toks[0].rstrip(".").upper() in _TITLES:
        toks.pop(0)
    # Drop slash-joined title combos left over ("Thiru/Tmt") and trailing noise words.
    stop = {"SON", "DAUGHTER", "WIFE", "OF", "S/O", "D/O", "W/O", "RESIDING", "AGED", "AGE", "R/O"}
    out = []
    for t in toks:
        if t.upper().rstrip(".") in stop:
            break
        out.append(t)
    name = " ".join(out).strip(" .'")
    if not name or len(name) < 2 or len(out) > 6:
        return None
    return name.upper()


_LABEL_NAME = re.compile(
    r"^\s*(?:name\s+of\s+(?:the\s+)?(?:candidate|student|applicant|card\s*holder|account\s*holder|person|beneficiary|customer)"
    r"|(?:candidate|student|applicant|customer|beneficiary)'?s?\s+name"
    r"|account\s+holder(?:'s)?(?:\s+name)?|a/c\s+holder(?:\s+name)?|head\s+of\s+(?:the\s+)?family|family\s+head"
    r"|name)\b\s*(?:[:\-]\s*(.*))?$",
    re.I,
)


def _name_from_label(lines: list[str]) -> str | None:
    for i, line in enumerate(lines):
        m = _LABEL_NAME.match(line)
        if not m:
            continue
        val = (m.group(1) or "").strip()
        if not val and i + 1 < len(lines):
            val = lines[i + 1]  # label alone on its line -> value on the next line
        n = _clean_name(val) if val else None
        if n:
            return n
    return None


_CERTIFY_NAME = re.compile(
    r"certif(?:y|ied)\s+that\s+(?:the\s+)?(?:annual\s+|family\s+)?(?:income\s+of\s+)?(?:the\s+family\s+of\s+)?"
    r"(?:" + _TITLE_RX + r"\.?\s*(?:/\s*" + _TITLE_RX + r"\.?\s*)*)?"
    r"([A-Za-z][A-Za-z.\s']{1,60}?)\s*(?:,|\b(?:son|daughter|wife|husband|s/o|d/o|w/o|c/o|r/o|residing|resident|aged|age|belongs?)\b)",
    re.I,
)


def _name_from_certify(text: str) -> str | None:
    m = _CERTIFY_NAME.search(text)
    return _clean_name(m.group(1)) if m else None


def extract_name(lines: list[str], text: str) -> str | None:
    return _name_from_label(lines) or _name_from_certify(text)


# --------------------------------------------------------------------------- #
# Per-document extractors
# --------------------------------------------------------------------------- #
_AADHAAR_LINE = re.compile(r"^\s*([2-9]\d{3})\s?(\d{4})\s?(\d{4})\s*$")
_AADHAAR_ANY = re.compile(r"(?<![\d])(?<!\d\s)([2-9]\d{3})\s?(\d{4})\s?(\d{4})(?!\s?\d)")
_AADHAAR_SKIP = re.compile(
    r"government|india|aadhaar|aadhar|unique|identification|authority|dob|birth|male|female|"
    r"address|father|mother|s/o|d/o|w/o|c/o|vid|enrol|issue|download|help|www|uidai|mera|meri",
    re.I,
)


def extract_aadhaar(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    number = None
    for line in lines:
        m = _AADHAAR_LINE.match(line)
        if m:
            number = "".join(m.groups())
            break
    if not number:
        # Ignore 16-digit VIDs ("VID : 9134 5678 ...") by masking that line first.
        cleaned = "\n".join(l for l in lines if not re.search(r"\bVID\b", l, re.I))
        m = _AADHAAR_ANY.search(cleaned)
        if m:
            number = "".join(m.groups())
    if number:
        out["aadhaar_number"] = mask_aadhaar(number)
        out["aadhaar_valid"] = verhoeff_valid(number)

    dob = _date_after_keyword(text, r"\bD\.?O\.?B\b|date\s+of\s+birth|जन्म\s*तिथि", 40)
    dob_line_idx = None
    for i, line in enumerate(lines):
        if re.search(r"\bD\.?O\.?B\b|birth|जन्म", line, re.I):
            dob_line_idx = i
            break
    if dob:
        out["dob"] = dob.isoformat()
        out["age"] = age_on(dob, today)
    else:
        m = re.search(r"(?:year\s+of\s+birth|\bYoB\b|जन्म\s*वर्ष)\s*[:\-/]?\s*((?:19|20)\d{2})", text, re.I)
        if m:
            out["year_of_birth"] = int(m.group(1))
            out["age"] = today.year - int(m.group(1))

    # (No \b around Devanagari: vowel signs are not "word" chars for `re`.)
    if re.search(r"\bfemale\b|महिला", text, re.I):
        out["gender"] = "female"
    elif re.search(r"\btransgender\b|ट्रांसजेंडर", text, re.I):
        out["gender"] = "transgender"
    elif re.search(r"\bmale\b|पुरुष", text, re.I):
        out["gender"] = "male"

    name = None
    m = re.search(r"\bname\s*[:\-]\s*([A-Za-z][A-Za-z .']{1,60})", text, re.I)
    if m:
        name = _clean_name(m.group(1))
    if not name:
        # The English name is normally the Latin-script line just above the DOB line.
        end = dob_line_idx if dob_line_idx is not None else len(lines)
        for line in reversed(lines[:end]):
            s = line.strip()
            if re.fullmatch(r"[A-Za-z][A-Za-z .']{1,60}", s) and 1 <= len(s.split()) <= 5 and not _AADHAAR_SKIP.search(s):
                name = _clean_name(s)
                if name:
                    break
    if name:
        out["name"] = name
    return out


def _pick_income(text: str) -> tuple[float | None, str | None]:
    amounts = find_amounts(text)
    kws = [m.start() for m in re.finditer(r"income|आय", text, re.I)]
    chosen = None
    for k in kws:
        after = [(v, p) for v, p in amounts if k <= p <= k + 400]
        if after:
            chosen = after[0]
            break
    if not chosen:
        # Tables: "Total Annual Income : 1,80,000" with no currency symbol.
        m = re.search(r"income[^\d\n]{0,40}?(\d{1,3}(?:,\d{2,3})+|\d{4,8})(?![\d/\-.])\s*(" + _LAKH + r")?", text, re.I)
        if m and not re.fullmatch(r"(?:19|20)\d{2}", m.group(1)):
            v = _to_amount(m.group(1), m.group(2))
            if v is not None:
                chosen = (v, m.start(1))
    if not chosen and amounts:
        chosen = amounts[0]
    if not chosen:
        return None, None
    v, pos = chosen
    tail = text[pos: pos + 80].lower()
    if re.search(r"per\s+month|monthly|p\.\s?m\.|/\s?month", tail) and not re.search(r"annual|per\s+annum|p\.\s?a\.", tail):
        return v * 12, "monthly"
    return v, "annual"


def _issue_date(text: str, today: date) -> date | None:
    # Strong issue keywords first, then a bare "Date:" (but never "Date of Birth").
    for kw in (r"date\s+of\s+issue|issue\s+date|issued\s+on|date\s+of\s+issuance|जारी",
               r"\bdated\b|\bdate\b(?!\s+of\s+birth)|दिनांक"):
        d = _date_after_keyword(text, kw, 40)
        if d and d <= today:
            return d
    # Otherwise the latest non-future date that isn't a date of birth.
    dob = _date_after_keyword(text, r"\bD\.?O\.?B\b|date\s+of\s+birth", 40)
    cands = [dt for dt, _ in find_dates(text) if dt <= today and dt != dob]
    return max(cands) if cands else None


def extract_income(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    income, period = _pick_income(text)
    if income is not None:
        out["annual_income"] = int(round(income))
        if period == "monthly":
            out["income_period"] = "monthly_converted"
    d = _issue_date(text, today)
    if d:
        out["issue_date"] = d.isoformat()
    m = re.search(r"(?:certificate|cert\.?)\s*(?:no|number)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{4,30})", text, re.I)
    if m:
        out["certificate_number"] = m.group(1)
    st = find_state(text)
    if st:
        out["state"] = st
    return out


# Order matters: more specific phrases first. (pattern, contract category, raw community)
_CATEGORY_PHRASES = [
    (r"scheduled\s+tribes?|अनुसूचित\s+जनजाति|आदिवासी", "ST", "ST"),
    (r"scheduled\s+castes?|अनुसूचित\s+जाति|adi\s*dravidar", "SC", "SC"),
    (r"most\s+backward\s+class(?:es)?", "OBC", "MBC"),
    (r"de-?\s*notified\s+communit(?:y|ies)|denotified\s+tribes?", "OBC", "DNC"),
    (r"other\s+backward\s+class(?:es)?|अन्य\s+पिछड़ा\s+वर्ग|अन्य\s+पिछड़ा\s+वर्ग", "OBC", "OBC"),
    (r"backward\s+class(?:es)?|पिछड़ा\s+वर्ग|पिछड़ा\s+वर्ग", "OBC", "BC"),
    (r"economically\s+weaker\s+sections?", "EWS", "EWS"),
]
_CATEGORY_ABBR = [
    (r"\bST\b", "ST", "ST"), (r"\bSC\b", "SC", "SC"), (r"\bMBC\b", "OBC", "MBC"), (r"\bDNC\b", "OBC", "DNC"),
    (r"\bDNT\b", "OBC", "DNT"), (r"\bOBC\b", "OBC", "OBC"), (r"\bBCM?\b", "OBC", "BC"), (r"\bEWS\b", "EWS", "EWS"),
    (r"\bGEN(?:ERAL)?\b|\bOC\b|\bUR\b", "General", "General"),
]


def _classify(segment: str, allow_abbr: bool) -> tuple[str, str] | None:
    best = None
    patterns = _CATEGORY_PHRASES + (_CATEGORY_ABBR if allow_abbr else [])
    for i, (rx, cat, raw) in enumerate(patterns):
        flags = re.I if i < len(_CATEGORY_PHRASES) else 0  # abbreviations: upper-case only
        m = re.search(rx, segment, flags)
        if m and (best is None or m.start() < best[0]):
            best = (m.start(), cat, raw)
    return (best[1], best[2]) if best else None


def extract_caste(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    result = None
    # 1. "... belongs to the Vanniyar community which is recognised as Most Backward Class"
    for m in re.finditer(r"belongs?\s+to|recogni[sz]ed\s+as|community\s*[:\-]|category\s*[:\-]|caste\s*[:\-]|जाति\s*[:\-]", text, re.I):
        result = _classify(text[m.start(): m.start() + 250], allow_abbr=True)
        if result:
            break
    # 2. Anywhere in the text, full phrases only (abbreviations are too noisy: "ST" = street).
    if not result:
        result = _classify(text, allow_abbr=False)
    if result:
        out["category"], out["community"] = result
    m = re.search(r"belongs?\s+to\s+(?:the\s+)?([A-Za-z][A-Za-z\s\-()]{2,40}?)\s+(?:community|caste|tribe)\b", text, re.I)
    if m:
        out["caste_name"] = m.group(1).strip().title()
    d = _issue_date(text, today)
    if d:
        out["issue_date"] = d.isoformat()
    st = find_state(text)
    if st:
        out["state"] = st
    return out


def extract_marksheet(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    pct = None
    m = re.search(r"(?:percentage|percent|aggregate)\s*(?:of\s+marks)?\s*(?:obtained)?\s*[:\-]?\s*(\d{1,3}(?:\.\d{1,2})?)\s*%?", text, re.I)
    if m and 0 < float(m.group(1)) <= 100:
        pct = float(m.group(1))
    obtained = maximum = None
    m = re.search(
        r"(?:grand\s+)?total(?:\s+marks)?(?:\s+obtained)?\s*[:\-]?\s*(\d{2,4})\s*(?:/|out\s+of|of)\s*(\d{2,4})", text, re.I
    )
    if m:
        obtained, maximum = int(m.group(1)), int(m.group(2))
    else:
        mo = re.search(r"marks\s+(?:obtained|secured)\s*[:\-]?\s*(\d{2,4})", text, re.I)
        mm = re.search(r"(?:maximum|max\.?|total)\s+marks\s*[:\-]?\s*(\d{2,4})", text, re.I)
        if mo and mm:
            obtained, maximum = int(mo.group(1)), int(mm.group(1))
    if obtained is not None and maximum and obtained <= maximum:
        out["marks_obtained"], out["max_marks"] = obtained, maximum
        if pct is None:
            pct = round(obtained * 100 / maximum, 2)
    if pct is None:
        m = re.search(r"\b(?:C\.?G\.?P\.?A|CGPA|SGPA|GPA)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)", text, re.I)
        if m and float(m.group(1)) <= 10:
            out["cgpa"] = float(m.group(1))
            pct = round(float(m.group(1)) * 9.5, 2)  # CBSE/UGC convention
    if pct is None:
        m = re.search(r"(?<![\d.])(\d{2}(?:\.\d{1,2})?)\s*%", text)
        if m:
            pct = float(m.group(1))
    if pct is not None:
        out["percentage"] = pct
    m = re.search(r"\bresult\s*[:\-]?\s*(pass(?:ed)?|fail(?:ed)?|first\s+class|distinction)", text, re.I)
    if m:
        out["result"] = m.group(1).upper()
    return out


def extract_domicile(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    st = find_state(text)
    if st:
        out["state"] = st
        out["state_name"] = STATE_DISPLAY.get(st, st)
    d = _issue_date(text, today)
    if d:
        out["issue_date"] = d.isoformat()
    return out


def extract_disability(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    pct = None
    for km in re.finditer(r"disab|handicap|impairment|divyang|विकलांग|दिव्यांग", text, re.I):
        m = re.search(r"(?<![\d.])(\d{1,3})(?:\.\d+)?\s*(?:%|percent|per\s*cent)", text[km.start(): km.start() + 200], re.I)
        if m and 0 <= int(m.group(1)) <= 100:
            pct = int(m.group(1))
            break
    if pct is None:
        m = re.search(r"percentage\s+of\s+(?:permanent\s+)?(?:physical\s+)?(?:disability|impairment)\s*[:\-]?\s*(\d{1,3})", text, re.I)
        if m:
            pct = int(m.group(1))
    if pct is not None:
        out["disability_percent"] = pct
    m = re.search(r"\b(locomotor|visual|blind(?:ness)?|low\s+vision|hearing|speech|intellectual|autism|multiple|cerebral\s+palsy|dwarfism|mental)", text, re.I)
    if m:
        out["disability_type"] = m.group(1).lower()
    m = re.search(r"\bUDID\b\s*(?:no|number)?\.?\s*[:\-]?\s*([A-Z0-9]{10,20})", text, re.I)
    if m:
        out["udid"] = m.group(1)
    d = _issue_date(text, today)
    if d:
        out["issue_date"] = d.isoformat()
    return out


_IFSC = re.compile(r"\b([A-Z]{4})[0O]([A-Z0-9]{6})\b")


def extract_bank(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    ifsc = None
    m = re.search(r"IFS(?:C)?\s*(?:code)?\s*[:\-]?\s*([A-Z]{4}[0O][A-Z0-9]{6})\b", text, re.I)
    if m:
        ifsc = m.group(1).upper()
    else:
        m = _IFSC.search(text.upper())
        if m:
            ifsc = m.group(0)
    if ifsc:
        out["ifsc"] = ifsc[:4] + "0" + ifsc[5:]  # OCR often reads the mandatory 0 as O
    acct = None
    m = re.search(r"\b(?:a/?c|account|acct|sb\s*a/?c)\s*(?:no|number|num)?\.?\s*[:\-]?\s*(\d[\d\s]{7,22}\d)", text, re.I)
    if m:
        digits = re.sub(r"\s", "", m.group(1))
        if 9 <= len(digits) <= 18:
            acct = digits
    if not acct:
        runs = [r for r in re.findall(r"(?<!\d)\d{11,18}(?!\d)", text)]
        if runs:
            acct = max(runs, key=len)
    if acct:
        out["account_number"] = mask_account(acct)
    m = re.search(
        r"(state bank of india|indian overseas bank|indian bank|canara bank|bank of baroda|punjab national bank|"
        r"union bank of india|bank of india|central bank of india|hdfc bank|icici bank|axis bank|kotak mahindra bank|"
        r"india post payments bank|tamilnad mercantile bank|karur vysya bank|city union bank|uco bank|bank of maharashtra|"
        r"idbi bank|federal bank|south indian bank|yes bank|[a-z]+(?: [a-z]+)? grama?in bank)",
        text, re.I,
    )
    if m:
        out["bank_name"] = m.group(1).strip().title()
    return out


def extract_ration(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    m = re.search(r"(?:ration|smart|family)?\s*card\s*(?:no|number)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{5,20})", text, re.I)
    if m:
        out["card_number"] = m.group(1)
    card_type = None
    checks = [
        (r"PHH\s*-?\s*AAY|\bAAY\b|antyodaya|अंत्योदय", "AAY"),
        (r"\bNPHH(?:\s*-?\s*S)?\b|non[\s\-]*priority", "NPHH"),
        (r"\bPHH\b|priority\s+household|पात्र\s+गृहस्थी", "PHH"),
        (r"\bBPL\b|below\s+poverty\s+line", "BPL"),
        (r"\bAPL\b|above\s+poverty\s+line", "APL"),
    ]
    for rx, t in checks:
        if re.search(rx, text, re.I):
            card_type = t
            break
    if card_type:
        out["card_type"] = card_type
        out["bpl"] = card_type in ("AAY", "PHH", "BPL")
    m = re.search(r"(?:members|family\s+members|no\.?\s+of\s+members|units)\s*[:\-]?\s*(\d{1,2})\b", text, re.I)
    if m:
        out["members"] = int(m.group(1))
    st = find_state(text)
    if st:
        out["state"] = st
    return out


def extract_generic(lines: list[str], text: str, today: date) -> dict:
    out: dict = {}
    name = extract_name(lines, text)
    if name:
        out["name"] = name
    dob = _date_after_keyword(text, r"\bD\.?O\.?B\b|date\s+of\s+birth", 40)
    if dob:
        out["dob"] = dob.isoformat()
        out["age"] = age_on(dob, today)
    d = _issue_date(text, today)
    if d:
        out["issue_date"] = d.isoformat()
    st = find_state(text)
    if st:
        out["state"] = st
    return out


EXTRACTORS = {
    "aadhaar": extract_aadhaar,
    "income_certificate": extract_income,
    "caste_certificate": extract_caste,
    "community_certificate": extract_caste,
    "marksheet": extract_marksheet,
    "domicile_certificate": extract_domicile,
    "nativity_certificate": extract_domicile,
    "disability_certificate": extract_disability,
    "bank_passbook": extract_bank,
    "ration_card": extract_ration,
}


def extract(doc_type: str, lines: list[str], today: date | None = None) -> dict:
    today = today or date.today()
    lines = [l.strip() for l in lines or [] if l and l.strip()]
    text = "\n".join(lines)
    fn = EXTRACTORS.get(doc_type, extract_generic)
    return fn(lines, text, today)
