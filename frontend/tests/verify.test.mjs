import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as V from "../js/verify-local.js";

const NOW = new Date("2026-11-29T00:00:00Z");
const schemes = JSON.parse(readFileSync(new URL("./fixtures/data/schemes.json", import.meta.url))).items;
const docTypes = JSON.parse(readFileSync(new URL("./fixtures/data/doc_types.json", import.meta.url))).items;
const nsp = schemes.find((s) => s.id === "nsp-post-matric-sc");
const info = (t) => docTypes.find((d) => d.type === t);
const statusOf = (doc, id) => doc.checks.find((c) => c.id === id)?.status;

const AADHAAR = `
भारत सरकार
GOVERNMENT OF INDIA
रवि कुमार
Ravi Kumar
जन्म तिथि/DOB: 15/08/2007
पुरुष / MALE
2345 6789 0124
मेरा आधार, मेरी पहचान`;

const AADHAAR_YOB = `Government of India\nPriya Sharma\nYear of Birth : 1998\nFemale\n9999 1234 5678\nVID : 9134 5678 9012 3456`;

const INCOME = `GOVERNMENT OF UTTAR PRADESH
REVENUE DEPARTMENT
INCOME CERTIFICATE
Certificate No. : 162240012345
This is to certify that Shri RAVI KUMAR S/o Shri Ramesh Kumar, resident of Village Rampur,
Tehsil Sadar, District Varanasi, Uttar Pradesh. The annual income of the family from all
sources is Rs. 1,80,000/- (Rupees One Lakh Eighty Thousand Only).
Date of Issue : 14/03/2026
Tehsildar, Sadar`;

const INCOME_LAKH = `Income Certificate\nName: Meena Devi\nAnnual Family Income : 3.2 Lakh\nIssued on 05-Jan-2025`;
const INCOME_WORDS = `INCOME CERTIFICATE\nCertified that the annual income of Smt. Lakshmi from all sources is Rupees Two Lakh Fifty Thousand only.\nDated: 2026-10-01`;

const CASTE_SC = `GOVERNMENT OF BIHAR
CASTE CERTIFICATE
This is to certify that Shri Ravi Kumar son of Shri Ramesh Kumar of Village Rampur District Patna
belongs to the Dhobi caste which is recognised as a Scheduled Caste under
the Constitution (Scheduled Castes) Order, 1950.
Date: 02.07.2019`;
const CASTE_MBC = `COMMUNITY CERTIFICATE\nThis is to certify that Selvi K. ANITHA daughter of Thiru Kannan belongs to Vanniyar community,\nwhich is recognised as a Most Backward Class (MBC) as per G.O. 2007.\nTamil Nadu\nDate: 12/12/2022`;
const CASTE_ST_BOILER = `Certificate under the Scheduled Castes and Scheduled Tribes Orders (Amendment) Act, 1976.\nThis is to certify that Shri Birsa Munda belongs to the Munda tribe which is recognised as a Scheduled Tribe.`;

const MARKS = `CENTRAL BOARD OF SECONDARY EDUCATION\nSENIOR SCHOOL CERTIFICATE EXAMINATION 2026\nName of Candidate: RAVI KUMAR\nTOTAL 392 / 500\nResult: PASS`;
const MARKS_PCT = `Statement of Marks\nName : Ravi Kumar\nPercentage : 47.60 %`;
const MARKS_CGPA = `Grade Card\nName: Anita Rao\nCGPA : 8.4`;

const DOMICILE = `Government of Maharashtra\nDOMICILE CERTIFICATE\nThis is to certify that Shri Ravi Kumar is a resident of the State of Maharashtra since 2005.\nIssue Date: 20 June 2024`;
const DISAB = `CERTIFICATE FOR PERSONS WITH DISABILITIES\nThis is to certify that Shri Ravi Kumar ... is a case of locomotor disability.\nHe has 45% (Forty five percent) permanent physical impairment in relation to his left leg.`;
const PASSBOOK = `STATE BANK OF INDIA\nBranch: Varanasi Main\nIFSC : SBIN0OO1234\nCustomer Name: RAVI KUMAR\nA/c No. : 3012 3456 7890\nCIF No: 85012345678`;

test("amount parsing (Indian commas, lakh, words)", () => {
  assert.equal(V.parseIndianAmount("1,80,000/-"), 180000);
  assert.equal(V.parseIndianAmount("2.5 lakh"), 250000);
  assert.equal(V.parseIndianAmount("Rs 180000.00"), 180000);
  assert.equal(V.wordsToNumber("One Lakh Eighty Thousand"), 180000);
  assert.equal(V.wordsToNumber("Two Lakh Fifty Thousand Five Hundred"), 250500);
  assert.equal(V.extractIncomeAmount(INCOME), 180000);
  assert.equal(V.extractIncomeAmount(INCOME_LAKH), 320000);
  assert.equal(V.extractIncomeAmount(INCOME_WORDS), 250000);
  assert.equal(V.extractIncomeAmount("Annual income ₹ 2,40,500"), 240500);
  assert.equal(V.formatINR(250000), "₹2,50,000");
  assert.equal(V.formatINR(12345678), "₹1,23,45,678");
});

test("date parsing", () => {
  assert.equal(V.parseDate("14/03/2026"), "2026-03-14");
  assert.equal(V.parseDate("02.07.2019"), "2019-07-02");
  assert.equal(V.parseDate("05-Jan-2025"), "2025-01-05");
  assert.equal(V.parseDate("20 June 2024"), "2024-06-20");
  assert.equal(V.parseDate("March 14, 2026"), "2026-03-14");
  assert.equal(V.parseDate("2026-10-01"), "2026-10-01");
  assert.equal(V.parseDate("31/02/2026"), null);
  assert.equal(V.extractIssueDate(INCOME, NOW), "2026-03-14");
});

test("Aadhaar extraction", () => {
  const a = V.extractAadhaar(AADHAAR);
  assert.equal(a.aadhaar_number, "XXXX XXXX 0124");
  assert.equal(a.aadhaar_checksum_ok, true);
  assert.equal(a.dob, "2007-08-15");
  assert.equal(a.gender, "male");
  assert.equal(a.name, "RAVI KUMAR");
  const b = V.extractAadhaar(AADHAAR_YOB);
  assert.equal(b.yob, 1998);
  assert.equal(b.gender, "female");
  assert.equal(b.aadhaar_number, "XXXX XXXX 5678"); // VID (16 digits) ignored
  assert.equal(V.verhoeffValid("234567890124"), true);
  assert.equal(V.verhoeffValid("234567890123"), false);
});

test("Aadhaar document checks", () => {
  const doc = V.checkDocument({ docType: "aadhaar", text: AADHAAR, profile: { name: "Ravi Kumar", age: 19 }, docTypeInfo: info("aadhaar"), now: NOW });
  assert.equal(statusOf(doc, "name_match"), "pass");
  assert.equal(statusOf(doc, "aadhaar_number"), "pass");
  assert.equal(statusOf(doc, "dob_or_age"), "pass");
  assert.equal(doc.status, "pass");
  const mismatch = V.checkDocument({ docType: "aadhaar", text: AADHAAR, profile: { name: "Suresh Yadav", age: 30 }, docTypeInfo: info("aadhaar"), now: NOW });
  assert.equal(statusOf(mismatch, "name_match"), "fail");
  assert.equal(statusOf(mismatch, "dob_or_age"), "warn");
  assert.equal(mismatch.status, "fail");
});

test("name fuzzy match thresholds", () => {
  assert.ok(V.nameSimilarity("Ravi Kumar", "KUMAR RAVI") >= 0.99);
  assert.ok(V.nameSimilarity("Shri Ravi Kumar", "RAVI KUMAR") >= 0.99);
  assert.ok(V.findNameInText("Ravi Kumar", "Name: RAVl KUMAR\n").score >= 0.8); // OCR l for I
  const warn = V.findNameInText("Ravi Kumar", "Name: RAVINDER KUMAR").score;
  assert.ok(warn >= 0.6 && warn < 0.8, String(warn));
  assert.ok(V.findNameInText("Ravi Kumar", "Name: ANITA SHARMA").score < 0.6);
});

test("income certificate vs scheme limit + validity", () => {
  const lim = V.deriveLimits(nsp);
  assert.equal(lim.income_max, 250000);
  assert.deepEqual(lim.categories, ["SC"]);
  assert.equal(lim.min_percent, 50); // from inside the any-group
  const doc = V.checkDocument({ docType: "income_certificate", text: INCOME, profile: { name: "Ravi Kumar" }, scheme: nsp, docTypeInfo: info("income_certificate"), now: NOW });
  assert.equal(doc.extracted.annual_income, 180000);
  assert.equal(doc.extracted.issue_date, "2026-03-14");
  assert.equal(statusOf(doc, "income_limit"), "pass");
  assert.match(doc.checks.find((c) => c.id === "income_limit").message, /₹1,80,000.*₹2,50,000/);
  assert.equal(statusOf(doc, "issue_date_validity"), "pass"); // 8 months, valid 12
  assert.equal(doc.status, "pass");
  const old = V.checkDocument({ docType: "income_certificate", text: INCOME_LAKH, profile: { name: "Meena Devi" }, scheme: nsp, docTypeInfo: info("income_certificate"), now: NOW });
  assert.equal(statusOf(old, "income_limit"), "fail");
  assert.equal(statusOf(old, "issue_date_validity"), "fail");
  const soon = V.runCheck("issue_date_validity", { extracted: { issue_date: "2025-12-20" }, validityMonths: 12, now: NOW });
  assert.equal(soon.status, "warn");
  const lt = V.deriveLimits({ rules: { all: [{ field: "annual_income", op: "lt", value: 180000 }] } });
  assert.equal(V.runCheck("income_limit", { extracted: { annual_income: 180000 }, limits: lt }).status, "fail");
});

test("caste certificate -> category", () => {
  assert.equal(V.extractCategory(CASTE_SC), "SC");
  assert.equal(V.extractCategory(CASTE_MBC), "OBC");
  assert.equal(V.extractCategory(CASTE_ST_BOILER), "ST");
  assert.equal(V.extractCategory("belongs to BC-A community"), "OBC");
  assert.equal(V.extractCategory("belongs to Other Backward Classes"), "OBC");
  const ok = V.checkDocument({ docType: "caste_certificate", text: CASTE_SC, profile: { name: "Ravi Kumar", category: "SC" }, scheme: nsp, docTypeInfo: info("caste_certificate"), now: NOW });
  assert.equal(statusOf(ok, "category_match"), "pass");
  assert.equal(statusOf(ok, "issue_date_validity"), "pass"); // no expiry
  const bad = V.checkDocument({ docType: "caste_certificate", text: CASTE_MBC, profile: { name: "Anitha K" }, scheme: nsp, docTypeInfo: info("caste_certificate"), now: NOW });
  assert.equal(statusOf(bad, "category_match"), "fail");
  assert.equal(statusOf(bad, "name_match"), "pass");
});

test("marksheet percent", () => {
  assert.equal(V.extractMarksPercent(MARKS), 78.4);
  assert.equal(V.extractMarksPercent(MARKS_PCT), 47.6);
  assert.equal(V.extractMarksPercent(MARKS_CGPA), 79.8);
  const d = V.checkDocument({ docType: "marksheet", text: MARKS_PCT, profile: { name: "Ravi Kumar" }, scheme: nsp, docTypeInfo: info("marksheet"), now: NOW });
  assert.equal(statusOf(d, "marks_threshold"), "fail");
});

test("domicile, disability, passbook", () => {
  assert.equal(V.extractState(DOMICILE), "MH");
  assert.equal(V.extractState("resident of Orissa"), "OD");
  assert.equal(V.extractState("Government of NCT of Delhi"), "DL");
  const dom = V.checkDocument({ docType: "domicile_certificate", text: DOMICILE, profile: { name: "Ravi Kumar", state: "MH" }, scheme: { level: "state", state: "MH", rules: {} }, now: NOW });
  assert.equal(statusOf(dom, "state_match"), "pass");
  const dom2 = V.checkDocument({ docType: "domicile_certificate", text: DOMICILE, profile: { name: "Ravi Kumar" }, scheme: { level: "state", state: "KA", rules: {} }, now: NOW });
  assert.equal(statusOf(dom2, "state_match"), "fail");
  assert.equal(V.extractDisabilityPercent(DISAB), 45);
  assert.equal(V.extractDisabilityPercent("Percentage of disability: 60"), 60);
  const dis = V.checkDocument({ docType: "disability_certificate", text: DISAB, profile: { name: "Ravi Kumar" },
    scheme: { rules: { all: [{ field: "disability_percent", op: "gte", value: 40 }] } }, now: NOW });
  assert.equal(statusOf(dis, "disability_percent"), "pass");
  const pb = V.checkDocument({ docType: "bank_passbook", text: PASSBOOK, profile: { name: "Ravi Kumar" }, now: NOW });
  assert.equal(pb.extracted.ifsc, "SBIN0001234");
  assert.equal(pb.extracted.account_number, "XXXXXXXX7890");
  // This passbook does not show Aadhaar–NPCI (DBT) seeding, so that check can only warn.
  assert.equal(statusOf(pb, "ifsc_present"), "pass");
  assert.equal(statusOf(pb, "dbt_seeding"), "warn");
  assert.equal(pb.status, "warn");
  const seeded = V.checkDocument({ docType: "bank_passbook", text: PASSBOOK + "\nSavings Account\nAadhaar seeded with NPCI (DBT): Active", profile: { name: "Ravi Kumar" }, now: NOW });
  assert.equal(statusOf(seeded, "dbt_seeding"), "pass");
  const minor = V.checkDocument({ docType: "bank_passbook", text: PASSBOOK + "\nMinor Savings Account\nNPCI DBT Status: Unseeded", profile: { name: "Ravi Kumar" }, now: NOW });
  assert.equal(statusOf(minor, "account_type"), "fail");
  assert.equal(statusOf(minor, "dbt_seeding"), "fail");
});

test("cross-document name check catches initial vs full name", () => {
  const a = { docType: "aadhaar", label: "Aadhaar", extracted: { name: "KARTHIK RAJ", dob: "2008-06-14" } };
  const m = { docType: "marksheet", label: "Marksheet", extracted: { name: "R KARTHIK", dob: "2008-06-14" } };
  const cross = V.crossDocumentChecks([a, m]);
  assert.equal(cross.find((c) => c.id === "cross_name").status, "fail");
  assert.equal(cross.find((c) => c.id === "cross_dob").status, "pass");
  const same = V.crossDocumentChecks([a, { ...m, extracted: { name: "KARTHIK RAJ" } }]);
  assert.equal(same.find((c) => c.id === "cross_name").status, "pass");
});

test("unreadable, non-verifiable and response envelope", () => {
  const u = V.checkDocument({ docType: "income_certificate", text: " ~ .. ", profile: {}, docTypeInfo: info("income_certificate") });
  assert.equal(u.status, "warn");
  const ph = V.checkDocument({ docType: "photo", text: "", docTypeInfo: info("photo") });
  assert.equal(ph.status, "pass");
  const noName = V.runCheck("name_match", { extracted: {}, text: "abc", profile: {} });
  assert.equal(noName.status, "warn");
  const resp = V.buildVerifyResponse("nsp-post-matric-sc", [u, ph]);
  assert.equal(resp.overall, "warn");
  assert.equal(resp.disclaimer, V.DISCLAIMER);
  assert.deepEqual(Object.keys(resp), ["schemeId", "overall", "documents", "disclaimer"]);
  for (const d of resp.documents) assert.deepEqual(Object.keys(d).sort(), ["checks", "docType", "extracted", "label", "status"]);
  assert.equal(V.buildVerifyResponse("x", []).overall, "warn");
});
