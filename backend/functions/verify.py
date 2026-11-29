"""Document pre-check: S3 object -> Textract LINE text -> extracted fields -> checks.

Produces the VerifyResponse of CONTRACT.md §8. Limits come from the scheme's
rules (see ``scheme_limits``) and the user's profile. AWS clients are passed in
so tests can use simple fakes (no boto3 / moto needed).
"""

from __future__ import annotations

import json
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import extractors as ex
import rules

log = logging.getLogger(__name__)

MAX_BYTES = 5 * 1024 * 1024
MAX_DOCUMENTS = 10
UNREADABLE_MSG = "Could not read text clearly — upload a sharper scan"
DISCLAIMER = (
    "Adhikaar pre-checks document contents. It does not certify authenticity; "
    "final verification is done by the issuing department."
)
_RANK = {"pass": 0, "warn": 1, "fail": 2}

# Built-in catalogue; overridden per type by a bundled doc_types.json if present
# (the integrator may copy data/doc_types.json next to this file).
DEFAULT_DOC_TYPES = {
    "aadhaar": ("Aadhaar Card", None, ["name_match", "aadhaar_number", "dob_or_age"]),
    "income_certificate": ("Income Certificate", 12, ["name_match", "income_limit", "issue_date_validity"]),
    "caste_certificate": ("Caste / Community Certificate", None, ["name_match", "category_match"]),
    "domicile_certificate": ("Domicile / Nativity Certificate", None, ["name_match", "state_match"]),
    "marksheet": ("Marksheet", None, ["name_match", "marks_threshold"]),
    "bank_passbook": ("Bank Passbook", None, ["name_match", "ifsc_present", "account_number_present"]),
    "ration_card": ("Ration Card", None, ["name_match"]),
    "disability_certificate": ("Disability Certificate", None, ["name_match", "disability_percent"]),
    "birth_certificate": ("Birth Certificate", None, ["name_match", "dob_or_age"]),
    "bonafide_certificate": ("Bonafide Certificate", 6, ["name_match", "issue_date_validity"]),
    "fee_receipt": ("Fee Receipt", None, ["name_match"]),
    "land_record": ("Land Record", None, ["name_match"]),
    "photo": ("Photograph", None, []),
    "signature": ("Signature", None, []),
}
_BUNDLED_DOC_TYPES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "doc_types.json")
_doc_type_cache: dict | None = None


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def doc_types() -> dict:
    """type -> {label, validity_months, checks, verifiable}"""
    global _doc_type_cache
    if _doc_type_cache is not None:
        return _doc_type_cache
    cat = {
        t: {"label": l, "validity_months": v, "checks": c, "verifiable": bool(c)}
        for t, (l, v, c) in DEFAULT_DOC_TYPES.items()
    }
    try:
        with open(_BUNDLED_DOC_TYPES, encoding="utf-8") as fh:
            for item in json.load(fh).get("items", []):
                t = item.get("type")
                if t:
                    base = cat.get(t, {"label": t.replace("_", " ").title(), "validity_months": None, "checks": []})
                    cat[t] = {
                        "label": item.get("label") or base["label"],
                        "validity_months": item.get("validity_months", base["validity_months"]),
                        "checks": [c for c in item.get("checks", base["checks"]) if c in CHECKS],
                        "verifiable": item.get("verifiable", bool(item.get("checks", base["checks"]))),
                    }
    except FileNotFoundError:
        pass
    except (OSError, ValueError, AttributeError) as exc:
        log.warning("doc_types.json unreadable, using defaults: %s", exc)
    _doc_type_cache = cat
    return cat


# --------------------------------------------------------------------------- #
# Limits from scheme rules
# --------------------------------------------------------------------------- #
def scheme_limits(scheme: dict | None) -> dict:
    """Derive check thresholds from a scheme's rule tree.

    When the same field appears in several `any` branches we take the most
    lenient value (highest income limit, lowest marks, union of categories),
    since the pre-check must not reject someone who qualifies via another branch.
    """
    lim: dict = {}
    for c in rules.iter_conditions((scheme or {}).get("rules")):
        f, op, v = c.get("field"), c.get("op"), c.get("value")
        try:
            if f == "annual_income" and op in ("lte", "lt"):
                if "income_max" not in lim or v > lim["income_max"]:
                    lim["income_max"], lim["income_strict"] = v, op == "lt"
            elif f == "category" and op in ("in", "eq"):
                lim.setdefault("categories", [])
                for x in v if op == "in" else [v]:
                    if x not in lim["categories"]:
                        lim["categories"].append(x)
            elif f == "category" and op in ("not_in", "neq"):
                lim.setdefault("categories_excluded", []).extend(v if op == "not_in" else [v])
            elif f == "last_exam_percent" and op in ("gte", "gt"):
                lim["marks_min"] = min(v, lim.get("marks_min", v))
            elif f == "state" and op in ("eq", "in"):
                lim["states"] = list(v) if op == "in" else [v]
            elif f == "disability_percent" and op in ("gte", "gt"):
                lim["disability_min"] = min(v, lim.get("disability_min", v))
            elif f == "age" and op == "between":
                lim["age_min"], lim["age_max"] = v[0], v[1]
            elif f == "age" and op in ("gte", "gt"):
                lim["age_min"] = v if op == "gte" else v + 1
            elif f == "age" and op in ("lte", "lt"):
                lim["age_max"] = v if op == "lte" else v - 1
        except (TypeError, IndexError):
            log.warning("Ignoring malformed rule %r", c)
    if scheme and scheme.get("level") == "state" and scheme.get("state") and "states" not in lim:
        lim["states"] = [scheme["state"]]
    return lim


# --------------------------------------------------------------------------- #
# Checks: each returns (status, message)
# --------------------------------------------------------------------------- #
def _fmt_date(iso: str) -> str:
    return date.fromisoformat(iso).strftime("%d %b %Y")


def _pct(v: float) -> str:
    return f"{v:g}%"


def check_name_match(doc_type, x, profile, lim, meta, today):
    want, got = (profile or {}).get("name"), x.get("name")
    if not got:
        return "warn", "Could not find a name on the document"
    if not want:
        return "warn", f"Name on document is {got}; add your name in the profile to compare"
    score = ex.name_similarity(want, got)
    if score >= 0.8:
        return "pass", f"Name on document ({got}) matches your name"
    if score >= 0.6 or doc_type == "ration_card":
        extra = " (ration cards may list the head of family)" if doc_type == "ration_card" else ""
        return "warn", f"Name on document ({got}) only partly matches “{want}”{extra}"
    return "fail", f"Name on document ({got}) does not match “{want}”"


def check_aadhaar_number(doc_type, x, profile, lim, meta, today):
    num = x.get("aadhaar_number")
    if not num:
        return "warn", "Could not find a 12-digit Aadhaar number"
    if not x.get("aadhaar_valid"):
        return "warn", f"Aadhaar number {num} may be misread — check the scan"
    return "pass", f"Valid Aadhaar number found ({num})"


def check_dob_or_age(doc_type, x, profile, lim, meta, today):
    age = x.get("age")
    if age is None:
        return "warn", "Could not find date of birth / year of birth"
    shown = f"Date of birth {_fmt_date(x['dob'])}" if x.get("dob") else f"Year of birth {x.get('year_of_birth')}"
    lo, hi = lim.get("age_min"), lim.get("age_max")
    tol = 0 if x.get("dob") else 1  # year of birth only -> +/-1 year uncertainty
    if lo is not None and age + tol < lo:
        return "fail", f"{shown} (age {age}) is below the minimum age of {lo}"
    if hi is not None and age - tol > hi:
        return "fail", f"{shown} (age {age}) is above the maximum age of {hi}"
    p_age = (profile or {}).get("age")
    if isinstance(p_age, (int, float)) and abs(p_age - age) > 1:
        return "warn", f"{shown} gives age {age}, but you entered {int(p_age)}"
    return "pass", f"{shown} (age {age})"


def check_income_limit(doc_type, x, profile, lim, meta, today):
    inc = x.get("annual_income")
    if inc is None:
        return "warn", "Could not find the annual income amount"
    limit = lim.get("income_max")
    if limit is not None:
        ok = inc < limit if lim.get("income_strict") else inc <= limit
        if not ok:
            return "fail", f"Income {ex.format_inr(inc)} exceeds the {ex.format_inr(limit)} limit"
        msg = f"Income {ex.format_inr(inc)} is within the {ex.format_inr(limit)} limit"
    else:
        msg = f"Income {ex.format_inr(inc)} found (no income limit for this scheme)"
    p_inc = (profile or {}).get("annual_income")
    if isinstance(p_inc, (int, float)) and p_inc > 0 and abs(p_inc - inc) / max(p_inc, inc) > 0.1:
        return "warn", f"{msg}, but you entered {ex.format_inr(p_inc)} — keep your answers consistent"
    return "pass", msg


def check_issue_date_validity(doc_type, x, profile, lim, meta, today):
    iso = x.get("issue_date")
    if not iso:
        return "warn", "Could not find the issue date"
    issued = date.fromisoformat(iso)
    if issued > today:
        return "warn", f"Issue date {_fmt_date(iso)} is in the future — check the scan"
    validity = meta.get("validity_months")
    if not validity:
        return "pass", f"Issued on {_fmt_date(iso)}"
    months = ex.months_between(issued, today)
    ago = "this month" if months <= 0 else f"{months} month{'s' if months != 1 else ''} ago"
    if months >= validity:
        return "fail", f"Issued {ago}; valid for {validity} months — get a fresh certificate"
    # Warn when it will lapse within ~4 months (portals often reject near-expiry certificates).
    if months >= validity - (4 if validity >= 6 else 1):
        return "warn", f"Issued {ago}; valid for {validity} months"
    return "pass", f"Issued {ago}; valid for {validity} months"


def check_category_match(doc_type, x, profile, lim, meta, today):
    cat = x.get("category")
    if not cat:
        return "warn", "Could not find the category (SC/ST/OBC/EWS) on the certificate"
    shown = cat if x.get("community") in (None, cat) else f"{cat} ({x['community']})"
    allowed, excluded = lim.get("categories"), lim.get("categories_excluded") or []
    if (allowed and cat not in allowed) or cat in excluded:
        target = ", ".join(allowed) if allowed else "categories other than " + ", ".join(excluded)
        return "fail", f"Certificate shows {shown}; this scheme is for {target}"
    p_cat = (profile or {}).get("category")
    if p_cat and p_cat != cat:
        return "warn", f"Certificate shows {shown}, but you selected {p_cat}"
    return "pass", f"Category {shown} matches"


def check_state_match(doc_type, x, profile, lim, meta, today):
    st = x.get("state")
    if not st:
        return "warn", "Could not find the state on the document"
    name = ex.STATE_DISPLAY.get(st, st)
    states = lim.get("states")
    if states and st not in states:
        want = ", ".join(ex.STATE_DISPLAY.get(s, s) for s in states)
        return "fail", f"Document is from {name}; this scheme is for {want}"
    p_st = (profile or {}).get("state")
    if p_st and p_st != st:
        return "warn", f"Document is from {name}, but you selected {ex.STATE_DISPLAY.get(p_st, p_st)}"
    return "pass", f"State: {name}"


def check_marks_threshold(doc_type, x, profile, lim, meta, today):
    pct = x.get("percentage")
    if pct is None:
        return "warn", "Could not find the percentage or total marks"
    mn = lim.get("marks_min")
    if mn is not None and pct < mn:
        return "fail", f"Marks {_pct(pct)} are below the {_pct(mn)} minimum"
    msg = f"Marks {_pct(pct)} meet the {_pct(mn)} minimum" if mn is not None else f"Marks {_pct(pct)} found"
    p = (profile or {}).get("last_exam_percent")
    if isinstance(p, (int, float)) and abs(p - pct) > 2:
        return "warn", f"{msg}, but you entered {_pct(p)}"
    return "pass", msg


def check_disability_percent(doc_type, x, profile, lim, meta, today):
    pct = x.get("disability_percent")
    if pct is None:
        return "warn", "Could not find the disability percentage"
    mn = lim.get("disability_min", 40)  # 40% = benchmark disability (RPwD Act 2016)
    if pct < mn:
        return "fail", f"Disability {pct}% is below the required {mn}%"
    return "pass", f"Disability {pct}% meets the required {mn}%"


def check_ifsc_present(doc_type, x, profile, lim, meta, today):
    if x.get("ifsc"):
        return "pass", f"IFSC {x['ifsc']} found"
    return "warn", "IFSC code not found — upload the first page of the passbook"


def check_account_number_present(doc_type, x, profile, lim, meta, today):
    if x.get("account_number"):
        return "pass", f"Account number {x['account_number']} found"
    return "warn", "Account number not found — upload the first page of the passbook"


CHECKS = {
    "name_match": check_name_match,
    "aadhaar_number": check_aadhaar_number,
    "dob_or_age": check_dob_or_age,
    "income_limit": check_income_limit,
    "issue_date_validity": check_issue_date_validity,
    "category_match": check_category_match,
    "state_match": check_state_match,
    "marks_threshold": check_marks_threshold,
    "disability_percent": check_disability_percent,
    "ifsc_present": check_ifsc_present,
    "account_number_present": check_account_number_present,
}


def worst(statuses) -> str:
    return max(statuses, key=lambda s: _RANK[s], default="pass")


# --------------------------------------------------------------------------- #
# OCR
# --------------------------------------------------------------------------- #
class OcrError(Exception):
    pass


class OcrUnavailable(Exception):
    """Textract itself cannot be used (not subscribed, no access, throttled...).

    Raised up to the API as a 503 so the frontend falls back to in-browser OCR."""


def ocr_lines(s3, textract, bucket: str, key: str) -> list[str]:
    """Download the object and run Textract DetectDocumentText on its bytes.

    Sending bytes (not an S3Object reference) lets Textract run in a different
    region from the bucket (TEXTRACT_REGION) and lets us enforce the 5 MB limit.
    """
    try:
        obj = s3.get_object(Bucket=bucket, Key=key)
    except Exception as exc:  # noqa: BLE001
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "AccessDenied", "403"):
            raise OcrError("File not found — please upload it again") from exc
        raise OcrError("Could not open the uploaded file — please try again") from exc
    if (obj.get("ContentLength") or 0) > MAX_BYTES:
        raise OcrError("File is larger than 5 MB — compress it and upload again")
    data = obj["Body"].read()
    if len(data) > MAX_BYTES:
        raise OcrError("File is larger than 5 MB — compress it and upload again")
    try:
        resp = textract.detect_document_text(Document={"Bytes": data})
    except Exception as exc:  # noqa: BLE001
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", "")
        log.warning("Textract failed for %s: %s %s", key, code, exc)
        if code in ("UnsupportedDocumentException", "BadDocumentException", "InvalidParameterException"):
            return []  # treated as unreadable
        if code in ("DocumentTooLargeException",):
            raise OcrError("File is too large for text recognition — compress it and upload again") from exc
        if code in ("ProvisionedThroughputExceededException", "ThrottlingException", "LimitExceededException"):
            raise OcrError("Text recognition service is busy — please try again in a minute") from exc
        raise OcrUnavailable(code or type(exc).__name__) from exc
    return [b.get("Text", "") for b in resp.get("Blocks", []) if b.get("BlockType") == "LINE"]


def _readable(lines: list[str]) -> bool:
    text = " ".join(lines)
    return len(re.findall(r"[A-Za-z0-9ऀ-෿]", text)) >= 15


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #
_KEY_RX = re.compile(r"^uploads/[A-Za-z0-9\-]{8,64}/[A-Za-z0-9._\-]{1,100}$")
_DOCTYPE_RX = re.compile(r"^[a-z][a-z0-9_]{1,40}$")


def validate_request(body: dict) -> tuple[str | None, dict, list[dict]]:
    if not isinstance(body, dict):
        raise ApiError(400, "Body must be a JSON object")
    scheme_id = body.get("schemeId")
    if scheme_id is not None and not isinstance(scheme_id, str):
        raise ApiError(400, "schemeId must be a string")
    profile = body.get("profile") or {}
    if not isinstance(profile, dict):
        raise ApiError(400, "profile must be an object")
    docs = body.get("documents")
    if not isinstance(docs, list) or not docs:
        raise ApiError(400, "documents must be a non-empty array")
    if len(docs) > MAX_DOCUMENTS:
        raise ApiError(400, f"At most {MAX_DOCUMENTS} documents per request")
    for d in docs:
        if not isinstance(d, dict):
            raise ApiError(400, "Each document must be an object")
        key, dt = d.get("key"), d.get("docType")
        # Only objects we issued upload URLs for; no traversal, no other prefixes.
        if not isinstance(key, str) or not key.startswith("uploads/") or ".." in key or not _KEY_RX.match(key):
            raise ApiError(400, "Invalid document key (must start with uploads/)")
        if not isinstance(dt, str) or not _DOCTYPE_RX.match(dt):
            raise ApiError(400, "Invalid docType")
    return scheme_id, profile, docs


def verify_document(doc_type: str, lines: list[str], profile: dict, lim: dict, today: date) -> dict:
    meta = doc_types().get(doc_type, {"label": doc_type.replace("_", " ").title(), "validity_months": None, "checks": ["name_match"]})
    out = {"docType": doc_type, "label": meta["label"], "extracted": {}, "checks": [], "status": "pass"}
    if not meta["checks"]:
        out["checks"].append({"id": "uploaded", "status": "pass", "message": "Uploaded — this document is not checked automatically"})
        return out
    if not _readable(lines):
        out["checks"].append({"id": "readable", "status": "warn", "message": UNREADABLE_MSG})
        out["status"] = "warn"
        return out
    x = ex.extract(doc_type, lines, today=today)
    out["extracted"] = x
    if not x:
        out["checks"].append({"id": "readable", "status": "warn", "message": UNREADABLE_MSG})
    for cid in meta["checks"]:
        fn = CHECKS.get(cid)
        if fn:
            status, msg = fn(doc_type, x, profile, lim, meta, today)
            out["checks"].append({"id": cid, "status": status, "message": msg})
    out["status"] = worst(c["status"] for c in out["checks"])
    return out


def verify(body: dict, *, s3, textract, bucket: str, today: date | None = None) -> dict:
    today = today or date.today()
    scheme_id, profile, docs = validate_request(body)
    scheme = None
    if scheme_id:
        scheme = rules.get_scheme(scheme_id)
        if scheme is None:
            raise ApiError(404, f"Unknown scheme: {scheme_id}")
    lim = scheme_limits(scheme)

    def one(d: dict) -> dict:
        dt = d["docType"]
        meta = doc_types().get(dt)
        if meta is not None and not meta["checks"]:
            return verify_document(dt, [], profile, lim, today)  # photo/signature: no OCR
        try:
            lines = ocr_lines(s3, textract, bucket, d["key"])
        except OcrError as exc:
            label = (meta or {}).get("label") or dt.replace("_", " ").title()
            return {"docType": dt, "label": label, "extracted": {},
                    "checks": [{"id": "readable", "status": "warn", "message": str(exc)}], "status": "warn"}
        return verify_document(dt, lines, profile, lim, today)

    # OCR documents in parallel (boto3 clients are thread-safe) to stay well under
    # API Gateway's 30 s limit; map() keeps the request order.
    doc_types()  # warm the catalogue cache before threads start
    try:
        with ThreadPoolExecutor(max_workers=min(4, len(docs))) as pool:
            results = list(pool.map(one, docs))
    except OcrUnavailable as exc:
        raise ApiError(503, "Text recognition is unavailable right now — please try again later") from exc

    return {
        "schemeId": scheme_id,
        "overall": worst(r["status"] for r in results),
        "documents": results,
        "disclaimer": DISCLAIMER,
    }
