// Three-valued eligibility rules engine (CONTRACT §4). Pure functions, no DOM.

const isMissing = (v) => v === undefined || v === null || v === "" ||
  (typeof v === "number" && Number.isNaN(v));

function toNum(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return NaN;
}

function toBool(v) {
  if (v === true || v === false) return v;
  if (v === "true" || v === "yes" || v === 1 || v === "1") return true;
  if (v === "false" || v === "no" || v === 0 || v === "0") return false;
  return null;
}

// Loose equality: numbers compare numerically, strings case-insensitively, bools via toBool.
function same(a, b) {
  if (typeof b === "boolean" || typeof a === "boolean") return toBool(a) === toBool(b);
  if (typeof b === "number" || typeof a === "number") {
    const x = toNum(a), y = toNum(b);
    if (!Number.isNaN(x) && !Number.isNaN(y)) return x === y;
  }
  if (typeof a === "string" && typeof b === "string") return a.trim().toLowerCase() === b.trim().toLowerCase();
  return a === b;
}

function cmp(op, actual, expected) {
  const a = toNum(actual), e = toNum(expected);
  if (Number.isNaN(a) || Number.isNaN(e)) return false;
  switch (op) {
    case "lt": return a < e;
    case "lte": return a <= e;
    case "gt": return a > e;
    case "gte": return a >= e;
    default: return false;
  }
}

/** Evaluate a single condition leaf -> "pass" | "fail" | "unknown". */
export function evaluateCondition(cond, profile) {
  const actual = profile ? profile[cond.field] : undefined;
  if (isMissing(actual)) return "unknown";
  const { op, value } = cond;
  let ok;
  switch (op) {
    case "eq": ok = same(actual, value); break;
    case "neq": ok = !same(actual, value); break;
    case "in": ok = Array.isArray(value) && value.some((v) => same(actual, v)); break;
    case "not_in": ok = !(Array.isArray(value) && value.some((v) => same(actual, v))); break;
    case "lt": case "lte": case "gt": case "gte": ok = cmp(op, actual, value); break;
    case "between": {
      const a = toNum(actual);
      ok = Array.isArray(value) && !Number.isNaN(a) && a >= toNum(value[0]) && a <= toNum(value[1]);
      break;
    }
    case "is_true": ok = toBool(actual) === true; break;
    case "is_false": ok = toBool(actual) === false; break;
    default: ok = false; // unknown op: be conservative
  }
  return ok ? "pass" : "fail";
}

const labelOf = (c) => c.label || `${c.field} ${c.op}${c.value !== undefined ? " " + JSON.stringify(c.value) : ""}`;

/**
 * Evaluate a rule node (group or condition).
 * -> { result: "pass"|"fail"|"unknown", reasons: [], failed: [], unknown: [] }
 * Labels are collected from ALL condition leaves, including inside `any` groups.
 */
export function evaluateNode(node, profile = {}) {
  const out = { result: "pass", reasons: [], failed: [], unknown: [] };
  if (!node || typeof node !== "object") return out;
  const isGroup = Array.isArray(node.all) || Array.isArray(node.any);
  if (!isGroup) {
    if (!node.field) return out;
    const r = evaluateCondition(node, profile || {});
    out.result = r;
    (r === "pass" ? out.reasons : r === "fail" ? out.failed : out.unknown).push(labelOf(node));
    return out;
  }
  const mode = Array.isArray(node.all) ? "all" : "any";
  const children = node[mode];
  const results = [];
  for (const child of children) {
    const r = evaluateNode(child, profile);
    results.push(r.result);
    out.reasons.push(...r.reasons);
    out.failed.push(...r.failed);
    out.unknown.push(...r.unknown);
  }
  if (children.length === 0) { out.result = "pass"; return out; }
  if (mode === "all") {
    out.result = results.includes("fail") ? "fail" : results.includes("unknown") ? "unknown" : "pass";
  } else {
    out.result = results.includes("pass") ? "pass" : results.includes("unknown") ? "unknown" : "fail";
  }
  return out;
}

const STATUS = { pass: "eligible", unknown: "maybe", fail: "not_eligible" };

/** Evaluate one scheme -> Result object (§4). */
export function evaluateScheme(scheme, profile = {}) {
  const p = profile || {};
  const ev = evaluateNode(scheme.rules, p);
  let result = ev.result;
  const failed = [...ev.failed];
  // State-level schemes only apply to residents of that state (when state is known).
  if (scheme.level === "state" && scheme.state && !isMissing(p.state) &&
      String(p.state).toUpperCase() !== String(scheme.state).toUpperCase()) {
    result = "fail";
    failed.push(`Only for residents of ${scheme.state}`);
  }
  const total = ev.reasons.length + ev.failed.length + ev.unknown.length;
  const score = total === 0 ? 1.0 : ev.reasons.length / total;
  return {
    id: scheme.id,
    name: scheme.name,
    name_hi: scheme.name_hi ?? null,
    type: scheme.type,
    category: scheme.category,
    level: scheme.level,
    state: scheme.state ?? null,
    summary: scheme.summary ?? "",
    benefits: scheme.benefits ?? "",
    apply_url: scheme.apply_url ?? null,
    source_url: scheme.source_url ?? null,
    deadline: scheme.deadline ?? null,
    exam_spec_id: scheme.exam_spec_id ?? null,
    documents: scheme.documents || [],
    eligibility_text: scheme.eligibility_text || [],
    tags: scheme.tags || [],
    status: STATUS[result],
    reasons: ev.reasons,
    failed,
    unknown: ev.unknown,
    score,
  };
}

const ORDER = { eligible: 0, maybe: 1, not_eligible: 2 };

/** Evaluate all schemes -> only eligible + maybe, sorted status, score desc, name asc. */
export function evaluateAll(schemes = [], profile = {}) {
  return (schemes || [])
    .map((s) => evaluateScheme(s, profile))
    .filter((r) => r.status !== "not_eligible")
    .sort((a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      b.score - a.score ||
      String(a.name || "").localeCompare(String(b.name || "")));
}
