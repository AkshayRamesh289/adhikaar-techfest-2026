import { test } from "node:test";
import assert from "node:assert/strict";
import { QUESTIONS, STATES, visibleQuestions, normalizeProfile } from "../js/questions.js";

const FIELDS = ["name", "age", "gender", "state", "area", "annual_income", "category", "minority", "disability",
  "disability_percent", "is_student", "education_level", "last_exam_percent", "occupation", "bpl", "land_acres", "marital_status"];
const CODES = "AN AP AR AS BR CH CG DN DL GA GJ HR HP JK JH KA KL LA LD MP MH MN ML MZ NL OD PY PB RJ SK TN TS TR UP UK WB".split(" ");

test("STATES has all 36 codes", () => {
  assert.equal(STATES.length, 36);
  assert.deepEqual(STATES.map((s) => s.code).sort(), [...CODES].sort());
});

test("every profile field has a question with bilingual text", () => {
  const ids = QUESTIONS.map((q) => q.id);
  for (const f of FIELDS) assert.ok(ids.includes(f), f);
  for (const q of QUESTIONS) {
    assert.ok(["number", "choice", "select", "boolean", "text"].includes(q.type), q.id);
    for (const k of ["label", "label_hi", "help", "help_hi"]) assert.ok(q[k], `${q.id}.${k}`);
    if (q.options) for (const o of q.options) assert.ok(o.label && o.label_hi, `${q.id} option`);
  }
  assert.equal(QUESTIONS.find((q) => q.id === "name").required, false);
  assert.equal(QUESTIONS.find((q) => q.id === "state").options.length, 36);
});

test("visibleQuestions adapts", () => {
  const ids = (p) => visibleQuestions(p).map((q) => q.id);
  const base = ids({});
  assert.ok(!base.includes("disability_percent"));
  assert.ok(!base.includes("land_acres"));
  assert.ok(!base.includes("last_exam_percent"));
  assert.ok(base.includes("marital_status"));
  assert.ok(ids({ disability: true }).includes("disability_percent"));
  assert.ok(ids({ occupation: "farmer" }).includes("land_acres"));
  assert.ok(ids({ is_student: true }).includes("last_exam_percent"));
  assert.ok(ids({ occupation: "student" }).includes("last_exam_percent"));
  assert.ok(!ids({ age: 12 }).includes("marital_status"));
  assert.ok(ids({ age: 30 }).includes("marital_status"));
});

test("normalizeProfile drops hidden answers", () => {
  const p = normalizeProfile({ occupation: "student", land_acres: 3, disability: false, disability_percent: 50 });
  assert.equal(p.is_student, true);
  assert.ok(!("land_acres" in p));
  assert.ok(!("disability_percent" in p));
});
