import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateNode, evaluateScheme, evaluateAll } from "../js/engine.js";

const schemes = JSON.parse(readFileSync(new URL("./fixtures/data/schemes.json", import.meta.url))).items;
const byId = (id) => schemes.find((s) => s.id === id);
const c = (field, op, value, label = field) => ({ field, op, value, label });

test("condition ops", () => {
  const p = { age: 20, gender: "female", income: 100, bpl: true, x: false, cat: "SC" };
  const r = (n) => evaluateNode(n, p).result;
  assert.equal(r(c("age", "eq", 20)), "pass");
  assert.equal(r(c("age", "neq", 20)), "fail");
  assert.equal(r(c("cat", "in", ["SC", "ST"])), "pass");
  assert.equal(r(c("cat", "not_in", ["SC", "ST"])), "fail");
  assert.equal(r(c("age", "lt", 20)), "fail");
  assert.equal(r(c("age", "lte", 20)), "pass");
  assert.equal(r(c("age", "gt", 19)), "pass");
  assert.equal(r(c("age", "gte", 21)), "fail");
  assert.equal(r(c("age", "between", [18, 20])), "pass");
  assert.equal(r(c("age", "between", [21, 30])), "fail");
  assert.equal(r({ field: "bpl", op: "is_true" }), "pass");
  assert.equal(r({ field: "x", op: "is_false" }), "pass");
  assert.equal(r({ field: "x", op: "is_true" }), "fail");
});

test("missing / null / empty -> unknown", () => {
  for (const p of [{}, { age: null }, { age: "" }]) {
    const e = evaluateNode(c("age", "gte", 18, "Adult"), p);
    assert.equal(e.result, "unknown");
    assert.deepEqual(e.unknown, ["Adult"]);
  }
  // false is a known value, not unknown
  assert.equal(evaluateNode({ field: "bpl", op: "is_true", label: "BPL" }, { bpl: false }).result, "fail");
});

test("all / any three-valued semantics", () => {
  const P = c("a", "eq", 1, "P"), F = c("a", "eq", 2, "F"), U = c("u", "eq", 1, "U");
  const p = { a: 1 };
  const r = (n) => evaluateNode(n, p).result;
  assert.equal(r({ all: [P, P] }), "pass");
  assert.equal(r({ all: [P, U] }), "unknown");
  assert.equal(r({ all: [U, F] }), "fail");
  assert.equal(r({ any: [F, P] }), "pass");
  assert.equal(r({ any: [F, U] }), "unknown");
  assert.equal(r({ any: [F, F] }), "fail");
  assert.equal(r({ any: [U, P] }), "pass");
  assert.equal(r({ all: [] }), "pass");
  assert.equal(r(null), "pass");
  assert.equal(r({ all: [P, { any: [F, { all: [U, P] }] }] }), "unknown");
});

test("labels collected from all leaves including inside any", () => {
  const e = evaluateNode({ all: [c("a", "eq", 1, "A"), { any: [c("a", "eq", 2, "B"), c("u", "eq", 1, "C"), c("a", "gt", 0, "D")] }] }, { a: 1 });
  assert.equal(e.result, "pass");
  assert.deepEqual(e.reasons, ["A", "D"]);
  assert.deepEqual(e.failed, ["B"]);
  assert.deepEqual(e.unknown, ["C"]);
});

test("evaluateScheme result object + score", () => {
  const r = evaluateScheme(byId("pm-kisan"), { occupation: "farmer" });
  assert.equal(r.status, "maybe");
  assert.deepEqual(r.reasons, ["You are a farmer"]);
  assert.deepEqual(r.unknown, ["You own cultivable land"]);
  assert.equal(r.score, 0.5);
  for (const k of ["id", "name", "name_hi", "type", "category", "level", "state", "summary", "benefits", "apply_url",
    "source_url", "deadline", "exam_spec_id", "documents", "eligibility_text", "status", "reasons", "failed", "unknown", "score"])
    assert.ok(k in r, k);
  const full = evaluateScheme(byId("pm-kisan"), { occupation: "farmer", land_acres: 2 });
  assert.equal(full.status, "eligible");
  assert.equal(full.score, 1);
  assert.equal(evaluateScheme(byId("pm-kisan"), { occupation: "student" }).status, "not_eligible");
  const empty = evaluateScheme(byId("open-to-all"), {});
  assert.equal(empty.status, "eligible");
  assert.equal(empty.score, 1.0);
});

test("state filter", () => {
  const s = byId("tn-pudhumai-penn");
  assert.equal(evaluateScheme(s, { gender: "female", state: "TN" }).status, "eligible");
  assert.equal(evaluateScheme(s, { gender: "female", state: "KA" }).status, "not_eligible");
  assert.equal(evaluateScheme(s, { gender: "female" }).status, "eligible"); // state unknown: not filtered
});

test("evaluateAll filters and sorts", () => {
  const p = { occupation: "student", is_student: true, category: "SC", annual_income: 200000, age: 18, gender: "female", state: "KA" };
  const res = evaluateAll(schemes, p);
  const ids = res.map((r) => r.id);
  assert.ok(!ids.includes("pm-kisan"));
  assert.ok(!ids.includes("tn-pudhumai-penn"));
  assert.ok(res.every((r) => r.status !== "not_eligible"));
  // eligible first, then by score desc, then name asc
  for (let i = 1; i < res.length; i++) {
    const a = res[i - 1], b = res[i];
    const o = { eligible: 0, maybe: 1 };
    assert.ok(o[a.status] < o[b.status] || (o[a.status] === o[b.status] && (a.score > b.score ||
      (a.score === b.score && a.name.localeCompare(b.name) <= 0))), `${a.id} before ${b.id}`);
  }
  // NSP: education unknown/percent unknown -> any unknown -> maybe
  const nsp = res.find((r) => r.id === "nsp-post-matric-sc");
  assert.equal(nsp.status, "maybe");
  assert.equal(res[0].status, "eligible");
  // Equal-score eligibles sorted by name
  const el = res.filter((r) => r.status === "eligible").map((r) => r.name);
  assert.deepEqual(el, [...el].sort((a, b) => a.localeCompare(b)));
});
