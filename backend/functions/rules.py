"""Adhikaar eligibility rule engine (Python twin of frontend/js/engine.js).

Implements CONTRACT.md §4 exactly:

* A node is a group ``{"all": [...]}`` / ``{"any": [...]}`` or a condition
  ``{"field", "op", "value", "label"}``.
* Three-valued logic: every node evaluates to ``pass`` | ``fail`` | ``unknown``.
* A condition whose profile field is missing / ``None`` / ``""`` is ``unknown``.
* Labels are collected from ALL condition leaves (also inside ``any`` groups).

Schemes are loaded from DynamoDB (cached in a module global) and fall back to a
``schemes.json`` bundled next to this file when the table is empty/unreachable.
"""

from __future__ import annotations

import json
import logging
import os
import time
from decimal import Decimal
from typing import Any, Iterable

log = logging.getLogger(__name__)

PASS, FAIL, UNKNOWN = "pass", "fail", "unknown"
STATUS_ORDER = {"eligible": 0, "maybe": 1, "not_eligible": 2}

# Result-object keys copied verbatim from the scheme (CONTRACT §4).
_COPY_KEYS = (
    "id", "name", "name_hi", "type", "category", "level", "state", "summary",
    "benefits", "apply_url", "source_url", "deadline", "exam_spec_id",
)


# --------------------------------------------------------------------------- #
# Condition evaluation
# --------------------------------------------------------------------------- #
def _is_missing(v: Any) -> bool:
    # JS twin treats undefined / null / "" / NaN as missing.
    return v is None or (isinstance(v, str) and v.strip() == "") or (isinstance(v, float) and v != v)


def _bool(v: Any) -> bool | None:
    """Same coercion as engine.js toBool(): true/"true"/"yes"/1/"1" -> True, etc."""
    if isinstance(v, bool):
        return v
    if v in ("true", "yes", "1") or (isinstance(v, (int, float)) and v == 1):
        return True
    if v in ("false", "no", "0") or (isinstance(v, (int, float)) and v == 0):
        return False
    return None


def _num(v: Any) -> float | None:
    """Coerce to float for ordered comparisons; bools are not numbers here."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float, Decimal)):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v.strip())
        except ValueError:
            return None
    return None


def _eq(a: Any, b: Any) -> bool:
    """Loose equality identical to engine.js same(): bools via coercion, numbers
    numerically (incl. numeric strings, DynamoDB Decimals), strings case-insensitively."""
    if isinstance(a, bool) or isinstance(b, bool):
        return _bool(a) == _bool(b)
    if isinstance(a, (int, float, Decimal)) or isinstance(b, (int, float, Decimal)):
        x, y = _num(a), _num(b)
        if x is not None and y is not None:
            return x == y
    if isinstance(a, str) and isinstance(b, str):
        return a.strip().lower() == b.strip().lower()
    return a == b


def evaluate_condition(cond: dict, profile: dict) -> str:
    field, op, value = cond.get("field"), cond.get("op"), cond.get("value")
    actual = (profile or {}).get(field)
    if _is_missing(actual):
        return UNKNOWN

    if op == "eq":
        ok = _eq(actual, value)
    elif op == "neq":
        ok = not _eq(actual, value)
    elif op == "in":
        ok = any(_eq(actual, v) for v in (value or []))
    elif op == "not_in":
        ok = not any(_eq(actual, v) for v in (value or []))
    elif op in ("lt", "lte", "gt", "gte"):
        a, b = _num(actual), _num(value)
        if a is None or b is None:
            ok = False
        else:
            ok = {"lt": a < b, "lte": a <= b, "gt": a > b, "gte": a >= b}[op]
    elif op == "between":
        a = _num(actual)
        try:
            lo, hi = _num(value[0]), _num(value[1])
        except (TypeError, IndexError, KeyError):
            lo = hi = None
        ok = a is not None and lo is not None and hi is not None and lo <= a <= hi
    elif op == "is_true":
        ok = _bool(actual) is True
    elif op == "is_false":
        ok = _bool(actual) is False
    else:
        log.warning("Unknown op %r in rule %r", op, cond)
        ok = False
    return PASS if ok else FAIL


def evaluate_node(node: dict | None, profile: dict) -> dict:
    """Evaluate a rule node -> {result, reasons, failed, unknown}."""
    out = {"result": PASS, "reasons": [], "failed": [], "unknown": []}
    if not node:
        return out

    if "all" in node or "any" in node:
        is_all = "all" in node
        children = node.get("all" if is_all else "any") or []
        results = []
        for child in children:
            r = evaluate_node(child, profile)
            results.append(r["result"])
            out["reasons"] += r["reasons"]
            out["failed"] += r["failed"]
            out["unknown"] += r["unknown"]
        if not children:
            out["result"] = PASS  # empty group == no rules (matches engine.js)
        elif is_all:
            out["result"] = FAIL if FAIL in results else UNKNOWN if UNKNOWN in results else PASS
        else:
            out["result"] = PASS if PASS in results else UNKNOWN if UNKNOWN in results else FAIL
        return out

    res = evaluate_condition(node, profile)
    label = node.get("label") or f"{node.get('field')} {node.get('op')} {node.get('value')}"
    out["result"] = res
    {PASS: out["reasons"], FAIL: out["failed"], UNKNOWN: out["unknown"]}[res].append(label)
    return out


def iter_conditions(node: dict | None) -> Iterable[dict]:
    """Yield every condition leaf in a rule tree (used by verify.py for limits)."""
    if not node:
        return
    for key in ("all", "any"):
        if key in node:
            for child in node.get(key) or []:
                yield from iter_conditions(child)
            return
    yield node


def evaluate_scheme(scheme: dict, profile: dict) -> dict:
    profile = profile or {}
    ev = evaluate_node(scheme.get("rules"), profile)
    status = {PASS: "eligible", UNKNOWN: "maybe", FAIL: "not_eligible"}[ev["result"]]

    # State schemes only apply to residents of that state (CONTRACT §4).
    if (
        scheme.get("level") == "state"
        and scheme.get("state")
        and not _is_missing(profile.get("state"))
        and str(profile.get("state")).upper() != str(scheme.get("state")).upper()
    ):
        status = "not_eligible"
        ev["failed"].append(f"Only for residents of {scheme.get('state')}")

    total = len(ev["reasons"]) + len(ev["failed"]) + len(ev["unknown"])
    result = {k: scheme.get(k) for k in _COPY_KEYS}
    result["summary"] = result["summary"] or ""
    result["benefits"] = result["benefits"] or ""
    result["documents"] = scheme.get("documents") or []
    result["eligibility_text"] = scheme.get("eligibility_text") or []
    result["tags"] = scheme.get("tags") or []
    result.update(
        status=status,
        reasons=ev["reasons"],
        failed=ev["failed"],
        unknown=ev["unknown"],
        score=round(len(ev["reasons"]) / total, 4) if total else 1.0,
    )
    return result


def evaluate_all(schemes: list[dict], profile: dict) -> list[dict]:
    """Eligible + maybe results; sorted by status, score desc, name asc."""
    results = [evaluate_scheme(s, profile) for s in schemes or []]
    results = [r for r in results if r["status"] in ("eligible", "maybe")]
    results.sort(key=lambda r: (STATUS_ORDER[r["status"]], -r["score"], (r.get("name") or "").lower()))
    return results


# --------------------------------------------------------------------------- #
# Scheme loading (DynamoDB -> bundled JSON fallback), cached per container
# --------------------------------------------------------------------------- #
_CACHE: dict[str, Any] = {"items": None, "at": 0.0}
CACHE_TTL_SECONDS = int(os.environ.get("SCHEMES_CACHE_TTL", "300"))
BUNDLED_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "schemes.json")

# Injectable for tests: a callable returning a boto3 Table-like object.
table_factory = None


def from_dynamo(obj: Any) -> Any:
    """Convert DynamoDB Decimals back to int/float, recursively."""
    if isinstance(obj, list):
        return [from_dynamo(x) for x in obj]
    if isinstance(obj, dict):
        return {k: from_dynamo(v) for k, v in obj.items()}
    if isinstance(obj, Decimal):
        return int(obj) if obj == obj.to_integral_value() else float(obj)
    return obj


def _default_table():
    name = os.environ.get("TABLE_NAME")
    if not name:
        return None
    import boto3  # provided by the Lambda runtime; imported lazily for offline tests

    return boto3.resource("dynamodb").Table(name)


def _scan_table() -> list[dict]:
    table = (table_factory or _default_table)()
    if table is None:
        return []
    items, kwargs = [], {}
    while True:
        page = table.scan(**kwargs)
        items.extend(page.get("Items", []))
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return from_dynamo(items)


def _load_bundled(path: str | None = None) -> list[dict]:
    path = path or BUNDLED_PATH
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data.get("items", []) if isinstance(data, dict) else list(data)
    except FileNotFoundError:
        log.warning("Bundled schemes.json not found at %s", path)
    except (OSError, ValueError) as exc:
        log.error("Bundled schemes.json unreadable: %s", exc)
    return []


def load_schemes(force: bool = False) -> list[dict]:
    now = time.time()
    if not force and _CACHE["items"] is not None and now - _CACHE["at"] < CACHE_TTL_SECONDS:
        return _CACHE["items"]
    items: list[dict] = []
    try:
        items = _scan_table()
    except Exception as exc:  # noqa: BLE001 - any AWS failure -> fallback
        log.warning("DynamoDB scan failed, using bundled schemes: %s", exc)
    if not items:
        items = _load_bundled()
    items.sort(key=lambda s: (s.get("name") or "").lower())
    _CACHE.update(items=items, at=now)
    return items


def get_scheme(scheme_id: str) -> dict | None:
    for s in load_schemes():
        if s.get("id") == scheme_id:
            return s
    return None


def clear_cache() -> None:
    _CACHE.update(items=None, at=0.0)
