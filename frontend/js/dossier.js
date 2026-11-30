// Adhikaar — "Pre-check documents": 4-document dossier check with cross-document comparison,
// bank (PFMS/NPCI DBT) audit, on-screen Aadhaar masking, a readiness score and a printable fix-pack.
import { checkDocument, crossDocumentChecks, cleanName, verhoeffValid, maskAadhaar, formatINR } from "./verify-local.js";
import { extractText, ocrWords } from "./api.js";
import { loadDocTypes } from "./data.js";

const SLOTS = [
  { type: "aadhaar", ic: "user" },
  { type: "marksheet", ic: "cap" },
  { type: "income_certificate", ic: "file" },
  { type: "bank_passbook", ic: "building" },
];
const D = { files: {}, previews: {}, texts: {}, sample: null, busy: false, result: null };
let H = null; // helpers from app.js: { t, icon, esc, toast, announce }

// ------------------------------------------------------------------ synthetic sample dossiers
function withCheckDigit(base11) {
  for (let d = 0; d <= 9; d++) if (verhoeffValid(base11 + d)) return base11 + d;
  return base11 + "0";
}
const SAMPLE_UID = withCheckDigit("49183726053");
const grp = (n) => n.replace(/(\d{4})(?=\d)/g, "$1 ");

const SAMPLES = {
  A: {
    aadhaar: `IDENTITY CARD - SAMPLE (synthetic, not a real Aadhaar)\nName: KARTHIK RAJ\nDOB: 14/06/2008\nGender: Male\n${grp(SAMPLE_UID)}`,
    marksheet: `SECONDARY SCHOOL LEAVING CERTIFICATE - SAMPLE\nClass X Board Examination\nName: R. KARTHIK\nDate of Birth: 14/06/2008\nTotal Marks: 412 / 500\nPercentage: 82.4%`,
    income_certificate: `INCOME CERTIFICATE - SAMPLE\nFinancial Year: FY 2025-26\nName: KARTHIK RAJ\nAnnual family income: Rs. 1,80,000\nDate of Issue: 10/04/2025\nTamil Nadu`,
    bank_passbook: `SAMPLE BANK - SAVINGS PASSBOOK\nAccount type: Minor Savings Account\nName: KARTHIK RAJ\nGuardian: RAJ KUMAR\nA/c No: 31245678901\nIFSC: SMPL0001234\nBranch: Anna Nagar, Chennai\nNPCI DBT Status: Unseeded`,
  },
  B: {
    aadhaar: `IDENTITY CARD - SAMPLE (synthetic, not a real Aadhaar)\nName: KARTHIK RAJ\nDOB: 14/06/2008\nGender: Male\n${grp(SAMPLE_UID)}`,
    marksheet: `SECONDARY SCHOOL LEAVING CERTIFICATE - SAMPLE\nClass X Board Examination\nName: KARTHIK RAJ\nDate of Birth: 14/06/2008\nTotal Marks: 412 / 500\nPercentage: 82.4%`,
    income_certificate: `INCOME CERTIFICATE - SAMPLE\nFinancial Year: FY 2026-27\nName: KARTHIK RAJ\nAnnual family income: Rs. 1,50,000\nDate of Issue: 05/08/2026\nTamil Nadu`,
    bank_passbook: `SAMPLE BANK - SAVINGS PASSBOOK\nAccount type: Savings Account\nName: KARTHIK RAJ\nA/c No: 31245678901\nIFSC: SMPL0001234\nBranch: Anna Nagar, Chennai\nAadhaar seeded with NPCI (DBT): Active`,
  },
};

/** Draw a synthetic document card -> data URL. Aadhaar cards are drawn already masked. */
function sampleImage(type, text) {
  const c = document.createElement("canvas"); c.width = 900; c.height = 560;
  const x = c.getContext("2d");
  const tint = { aadhaar: "#F26B21", marksheet: "#3A6FC4", income_certificate: "#2E7D4F", bank_passbook: "#7A4FB8" }[type];
  x.fillStyle = "#FFFDF8"; x.fillRect(0, 0, 900, 560);
  x.fillStyle = tint; x.fillRect(0, 0, 900, 70);
  x.strokeStyle = "#D6C9B8"; x.lineWidth = 3; x.strokeRect(1.5, 1.5, 897, 557);
  const lines = text.split("\n");
  x.fillStyle = "#fff"; x.font = "bold 26px Montserrat, Arial, sans-serif"; x.fillText(lines[0].slice(0, 52), 28, 46);
  x.fillStyle = "#241F1B"; x.font = "26px Montserrat, Arial, sans-serif";
  let y = 120;
  for (const ln of lines.slice(1)) {
    if (type === "aadhaar" && /^\d{4} \d{4} \d{4}$/.test(ln)) {
      x.font = "bold 46px Consolas, monospace"; x.fillText(ln, 28, y + 40);
      const w = x.measureText(ln.slice(0, 9)).width;
      x.fillStyle = "#000"; x.fillRect(22, y - 2, w + 8, 56);           // redaction bar over first 8 digits
      x.fillStyle = "#fff"; x.font = "bold 22px Montserrat, Arial"; x.fillText("XXXX XXXX", 34, y + 34);
      x.fillStyle = "#241F1B"; x.font = "26px Montserrat, Arial, sans-serif"; y += 70; continue;
    }
    x.fillText(ln.slice(0, 60), 28, y); y += 46;
  }
  x.save(); x.translate(600, 440); x.rotate(-0.18);
  x.fillStyle = "rgba(200,30,30,.16)"; x.font = "bold 64px Montserrat, Arial"; x.fillText("SAMPLE", -150, 0); x.restore();
  return c.toDataURL("image/jpeg", 0.9);
}

// ------------------------------------------------------------------ Aadhaar masking for real uploads
async function maskedAadhaarPreview(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const words = await ocrWords(file).catch(() => []);
    let masked = 0;
    const box = (b) => { const p = Math.max(4, (b.y1 - b.y0) * 0.25); x.fillStyle = "#000"; x.fillRect(b.x0 - p, b.y0 - p, b.x1 - b.x0 + 2 * p, b.y1 - b.y0 + 2 * p); masked++; };
    for (let i = 0; i < words.length; i++) {
      const w = (words[i].text || "").replace(/\D/g, "");
      if (w.length === 12) { const b = words[i].bbox; box({ ...b, x1: b.x0 + (b.x1 - b.x0) * 0.67 }); continue; }
      if (w.length === 4 && i + 2 < words.length && /^\d{4}$/.test((words[i + 1].text || "").replace(/\D/g, "")) && /^\d{4}$/.test((words[i + 2].text || "").replace(/\D/g, ""))) {
        box(words[i].bbox); box(words[i + 1].bbox); i += 2;
      }
    }
    return { url: c.toDataURL("image/jpeg", 0.85), masked };
  } finally { URL.revokeObjectURL(url); }
}

// ------------------------------------------------------------------ view
export async function renderDossier(main, helpers) {
  H = helpers;
  const { t, icon, esc } = H;
  main.innerHTML = `
  <div class="wrap-dash dash dossier">
    <h1 class="dash-h1">${esc(t("dos.title"))}</h1>
    <p class="dash-sub">${esc(t("dos.sub"))}</p>

    <div class="dos-samples">
      <button type="button" class="dos-sample dos-sample-a" data-sample="A">
        <span class="dtile dtile-amber">${icon("alert")}</span>
        <span class="dcard-txt"><b>${esc(t("dos.sample_a"))}</b><span>${esc(t("dos.sample_a_sub"))}</span></span>
      </button>
      <button type="button" class="dos-sample dos-sample-b" data-sample="B">
        <span class="dtile">${icon("check")}</span>
        <span class="dcard-txt"><b>${esc(t("dos.sample_b"))}</b><span>${esc(t("dos.sample_b_sub"))}</span></span>
      </button>
    </div>

    <section class="panel">
      <div class="panel-head">
        <span class="dtile">${icon("fileCheck")}</span>
        <div><h2 class="panel-label">${esc(t("dos.slots_title"))}</h2><p class="panel-sub">${esc(t("dos.slots_sub"))}</p></div>
      </div>
      <div class="dos-grid" id="dos-grid"></div>
      <div class="dos-actions">
        <button type="button" class="btn btn-accent btn-lg" id="dos-go">${icon("shield")}${esc(t("dos.check"))}</button>
        <button type="button" class="btn btn-quiet" id="dos-clear">${icon("refresh")}${esc(t("dos.clear"))}</button>
      </div>
    </section>
    <div id="dos-out" aria-live="polite"></div>
  </div>`;
  renderSlots();
  main.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", () => loadSample(b.dataset.sample)));
  main.querySelector("#dos-go").addEventListener("click", runDossier);
  main.querySelector("#dos-clear").addEventListener("click", () => { resetState(); renderSlots(); document.getElementById("dos-out").innerHTML = ""; });
  if (D.result) renderResult(D.result);
}

function resetState() {
  Object.values(D.previews).forEach((u) => { if (u && u.startsWith("blob:")) URL.revokeObjectURL(u); });
  D.files = {}; D.previews = {}; D.texts = {}; D.sample = null; D.result = null; D.masked = {};
}

function renderSlots() {
  const { t, icon, esc } = H;
  const grid = document.getElementById("dos-grid"); if (!grid) return;
  grid.innerHTML = SLOTS.map((s) => {
    const pv = D.previews[s.type];
    const isA = s.type === "aadhaar";
    return `<div class="dos-slot ${pv ? "has" : ""}" data-type="${s.type}">
      <div class="dos-slot-head"><span class="svc-ic">${icon(s.ic)}</span>
        <div><b>${esc(t(`dos.slot_${s.type}`))}</b><span>${esc(t(`dos.slot_${s.type}_sub`))}</span></div></div>
      ${pv ? `<div class="dos-prev ${isA && D.maskPending ? "blur" : ""}"><img src="${pv}" alt="${esc(t(`dos.slot_${s.type}`))}">
          ${isA ? `<span class="dos-mask-badge">${icon("eyeOff")}${esc(D.maskPending ? t("dos.masking") : t("dos.mask_badge"))}</span>` : ""}</div>`
        : `<div class="dos-empty">${icon("upload")}<span>${esc(t("dos.drop"))}</span></div>`}
      <label class="btn btn-sm btn-ghost dos-pick"><input type="file" class="sr-only" accept="image/*,application/pdf" data-in="${s.type}">${icon("upload")}${esc(t(pv ? "dos.replace" : "dos.choose"))}</label>
    </div>`;
  }).join("");
  grid.querySelectorAll("input[data-in]").forEach((inp) => inp.addEventListener("change", (e) => takeFile(inp.dataset.in, e.target.files && e.target.files[0])));
}

async function takeFile(type, file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { H.toast(H.t("dos.too_big"), "error"); return; }
  if (D.sample) { resetState(); }
  D.files[type] = file; delete D.texts[type];
  if (D.previews[type] && D.previews[type].startsWith("blob:")) URL.revokeObjectURL(D.previews[type]);
  const isImg = /^image\//.test(file.type) && !/heic|heif/i.test(file.type);
  D.previews[type] = isImg ? URL.createObjectURL(file) : sampleImage(type, `${file.name}\n(PDF — preview not shown)`);
  if (type === "aadhaar" && isImg) {
    D.maskPending = true; renderSlots();
    const m = await maskedAadhaarPreview(file).catch(() => null);
    D.maskPending = false;
    if (D.files.aadhaar === file && m) { URL.revokeObjectURL(D.previews.aadhaar); D.previews.aadhaar = m.url; }
  }
  renderSlots();
}

function loadSample(which) {
  resetState();
  D.sample = which;
  for (const s of SLOTS) { D.texts[s.type] = SAMPLES[which][s.type]; D.previews[s.type] = sampleImage(s.type, SAMPLES[which][s.type]); }
  renderSlots();
  H.announce(H.t(which === "A" ? "dos.sample_a" : "dos.sample_b"));
  runDossier();
}

// ------------------------------------------------------------------ checks
async function runDossier() {
  const { t, icon, esc } = H;
  if (D.busy) return;
  const have = SLOTS.filter((s) => D.texts[s.type] || D.files[s.type]);
  if (!have.length) { H.toast(t("dos.need_one"), "error"); return; }
  D.busy = true;
  const out = document.getElementById("dos-out");
  out.innerHTML = `<div class="dos-busy">${'<span class="spinner sm"></span>'}<span>${esc(t("dos.reading"))}</span></div>`;
  try {
    const types = await loadDocTypes().catch(() => []);
    const engines = new Set();
    for (const s of have) {
      if (!D.texts[s.type]) { const r = await extractText(D.files[s.type]); D.texts[s.type] = r.text; engines.add(r.engine); }
      else engines.add(D.sample ? "sample" : "device");
    }
    // Aadhaar is the root anchor: every other document is compared against its name.
    const aadhaarName = (D.texts.aadhaar && (D.texts.aadhaar.match(/name\s*[:\-]\s*([A-Za-z .]{3,50})/i) || [])[1]) || "";
    const profile = aadhaarName ? { name: cleanName(aadhaarName) } : {};
    const docs = have.map((s) => {
      const info = types.find((d) => d.type === s.type) || null;
      return { ...checkDocument({ docType: s.type, text: D.texts[s.type], profile, docTypeInfo: info, label: t(`dos.slot_${s.type}`) }), text: D.texts[s.type] };
    });
    const cross = crossDocumentChecks(docs, (d) => d.label);
    // A document whose name differs from the Aadhaar anchor must not show a green "name matches".
    const anchorName = profile.name || "";
    for (const d of docs) {
      if (d.docType === "aadhaar" || !anchorName || !d.extracted.name || cleanName(d.extracted.name) === anchorName) continue;
      d.checks = d.checks.map((c) => c.id === "name_match" ? { ...c, status: "warn", message: `Name "${cleanName(d.extracted.name)}" is written differently from Aadhaar ("${anchorName}")` } : c);
    }
    const missing = SLOTS.length - have.length;
    const score = readinessScore(docs, cross, missing);
    D.result = { docs, cross, score, missing, engines: [...engines], sample: D.sample };
    renderResult(D.result);
  } catch (e) {
    console.error(e);
    out.innerHTML = `<div class="banner banner-fail">${icon("alert")}<b>${esc(t("dos.failed"))}</b></div>`;
  } finally { D.busy = false; }
}

/** 0–100 submission readiness: start at 100, subtract per problem (serious problems cost more). */
const SERIOUS = new Set(["cross_name", "cross_dob", "issue_date_validity", "dbt_seeding", "account_type", "aadhaar_number"]);
function readinessScore(docs, cross, missing) {
  let s = 100;
  for (const c of [...cross, ...docs.flatMap((d) => d.checks || [])]) {
    if (c.status === "fail") s -= SERIOUS.has(c.id) ? 15 : 10;
    else if (c.status === "warn") s -= 3;
  }
  s -= missing * 15;
  return Math.max(0, Math.min(100, Math.round(s)));
}

function bankFacts(text = "") {
  return {
    minor: /\bminor\b/i.test(text),
    unseeded: /(un\s*-?\s*seeded|not\s+seeded|DBT\s*(status)?\s*[:\-]?\s*(inactive|disabled|no)\b)/i.test(text),
    seeded: /(NPCI|DBT)[^\n]{0,40}\b(seeded|active|enabled|mapped|linked)\b/i.test(text) && !/un\s*-?\s*seeded/i.test(text),
    branch: ((text.match(/branch\s*[:\-]\s*([^\n]{3,60})/i) || [])[1] || "").trim(),
    bank: ((text.split("\n")[0] || "").replace(/-.*$/, "").trim()),
  };
}
function fyOf(text = "") { const m = text.match(/FY\s*(\d{4})\s*[-–]\s*(\d{2,4})/i); return m ? `FY ${m[1]}-${m[2]}` : ""; }

/** Token-level diff: wrap words of `b` that do not appear in `a`. */
function diffName(a, b, esc) {
  const ta = cleanName(a).split(" ");
  return cleanName(b).split(" ").map((w) => ta.includes(w) ? esc(w) : `<mark>${esc(w)}</mark>`).join(" ");
}

function renderResult(R) {
  const { t, icon, esc } = H;
  const out = document.getElementById("dos-out"); if (!out) return;
  const by = Object.fromEntries(R.docs.map((d) => [d.docType, d]));
  const anchor = by.aadhaar && by.aadhaar.extracted && by.aadhaar.extracted.name;
  const verdict = R.score >= 85 ? "pass" : R.score >= 60 ? "warn" : "fail";
  const bank = by.bank_passbook ? bankFacts(by.bank_passbook.text) : null;
  const incomeCk = by.income_certificate && (by.income_certificate.checks || []).find((c) => c.id === "issue_date_validity");
  const nameIssue = R.cross.some((c) => c.id === "cross_name" && c.status === "fail");
  const bankIssue = bank && (bank.minor || bank.unseeded || !bank.seeded);
  const fails = [...R.cross, ...R.docs.flatMap((d) => d.checks || [])].filter((c) => c.status === "fail").length;

  const cell = (type, val, ok) => `<td class="${ok === false ? "dif-bad" : ok === true ? "dif-ok" : ""}">${val || `<span class="muted">—</span>`}</td>`;
  const nameRow = SLOTS.map((s) => {
    const n = by[s.type] && by[s.type].extracted && by[s.type].extracted.name;
    if (!n) return cell(s.type, "", null);
    if (!anchor || s.type === "aadhaar") return cell(s.type, esc(n), anchor ? true : null);
    const same = cleanName(n) === cleanName(anchor);
    return cell(s.type, same ? esc(n) : diffName(anchor, n, esc), same);
  }).join("");
  const dobRow = SLOTS.map((s) => {
    const v = by[s.type] && by[s.type].extracted && by[s.type].extracted.dob;
    const ref = by.aadhaar && by.aadhaar.extracted && by.aadhaar.extracted.dob;
    return cell(s.type, v ? esc(v) : "", v && ref ? v === ref : null);
  }).join("");
  const otherRow = (fn) => SLOTS.map((s) => { const r = by[s.type] ? fn(s.type, by[s.type]) : null; return r ? cell(s.type, r[0], r[1]) : cell(s.type, "", null); }).join("");

  out.innerHTML = `
  <section class="dos-result">
    <div class="dos-score dos-${verdict}">
      <div class="dos-ring" style="--p:${R.score}"><b>${R.score}</b><span>/100</span></div>
      <div><p class="dos-score-l">${esc(t("dos.score"))}</p>
        <h2>${esc(t(`dos.verdict_${verdict}`))}</h2>
        <p class="muted">${esc(t("dos.score_sub", { f: fails, m: R.missing }))}</p>
        <p class="dos-engine">${icon(R.engines.includes("aws") ? "cloud" : "phone")}${esc(t(R.engines.includes("aws") ? "dos.engine_aws" : R.engines.includes("sample") ? "dos.engine_sample" : "dos.engine_device"))}</p></div>
    </div>

    <section class="panel">
      <div class="panel-head"><span class="dtile">${icon("layers")}</span>
        <div><h2 class="panel-label">${esc(t("dos.compare"))}</h2><p class="panel-sub">${esc(t("dos.compare_sub"))}</p></div></div>
      <div class="dos-table-wrap"><table class="dos-table">
        <thead><tr><th></th>${SLOTS.map((s) => `<th>${esc(t(`dos.slot_${s.type}`))}${s.type === "aadhaar" ? `<small>${esc(t("dos.anchor"))}</small>` : ""}</th>`).join("")}</tr></thead>
        <tbody>
          <tr><th>${esc(t("dos.f_name"))}</th>${nameRow}</tr>
          <tr><th>${esc(t("dos.f_dob"))}</th>${dobRow}</tr>
          <tr><th>${esc(t("dos.f_id"))}</th>${otherRow((ty, d) =>
            ty === "aadhaar" && d.extracted.aadhaar_number ? [esc(maskAadhaar(d.extracted.aadhaar_number)), true]
            : ty === "bank_passbook" && (d.extracted.account_number || d.extracted.ifsc) ? [esc(`${d.extracted.account_number ? "XXXX" + String(d.extracted.account_number).slice(-4) : ""} ${d.extracted.ifsc || ""}`.trim()), !!d.extracted.ifsc]
            : ty === "marksheet" && d.extracted.percent != null ? [esc(`${d.extracted.percent}%`), true] : null)}</tr>
          <tr><th>${esc(t("dos.f_validity"))}</th>${otherRow((ty, d) => {
            if (ty !== "income_certificate") return null;
            const ck = (d.checks || []).find((c) => c.id === "issue_date_validity");
            const fy = fyOf(d.text);
            return [esc([fy, d.extracted.annual_income != null ? formatINR(d.extracted.annual_income) : "", ck ? ck.message : ""].filter(Boolean).join(" · ")), ck ? ck.status !== "fail" : null];
          })}</tr>
          <tr><th>${esc(t("dos.f_bank"))}</th>${otherRow((ty) => {
            if (ty !== "bank_passbook" || !bank) return null;
            const ok = !bank.minor && bank.seeded;
            return [esc([bank.minor ? t("dos.minor_acc") : t("dos.regular_acc"), bank.unseeded ? t("dos.unseeded") : bank.seeded ? t("dos.seeded") : t("dos.seed_unknown")].join(" · ")), ok];
          })}</tr>
        </tbody></table></div>
      ${nameIssue ? `<p class="note dos-otr">${icon("alert")}<span>${esc(t("dos.otr_note"))}</span></p>` : ""}
      ${bank && (bank.minor || bank.unseeded) ? `<p class="note dos-otr">${icon("alert")}<span>${esc(t("dos.pfms_note"))}</span></p>` : ""}
    </section>

    <section class="panel">
      <div class="panel-head"><span class="dtile">${icon("clipboard")}</span>
        <div><h2 class="panel-label">${esc(t("dos.checks"))}</h2></div></div>
      <div class="panel-body dos-checks">
        ${R.cross.length ? `<div class="dos-ck-group"><h3>${esc(t("dos.cross"))}</h3><ul class="checks">${R.cross.map(li).join("")}</ul></div>` : ""}
        ${R.docs.map((d) => `<div class="dos-ck-group"><h3>${esc(d.label)}</h3><ul class="checks">${(d.checks || []).map(li).join("")}</ul></div>`).join("")}
        ${R.missing ? `<div class="dos-ck-group"><h3>${esc(t("dos.missing"))}</h3><ul class="checks">${SLOTS.filter((s) => !by[s.type]).map((s) => li({ status: "fail", message: t("dos.missing_one", { d: t(`dos.slot_${s.type}`) }) })).join("")}</ul></div>` : ""}
      </div>
    </section>

    ${nameIssue || bankIssue || (incomeCk && incomeCk.status === "fail") ? `
    <section class="panel dos-fix">
      <div class="panel-head"><span class="dtile dtile-amber">${icon("download")}</span>
        <div><h2 class="panel-label">${esc(t("dos.fixpack"))}</h2><p class="panel-sub">${esc(t("dos.fixpack_sub"))}</p></div></div>
      <div class="panel-body dos-fix-body">
        ${nameIssue ? `<button type="button" class="btn btn-accent" id="fx-decl">${icon("download")}${esc(t("dos.fx_decl"))}</button>` : ""}
        ${bankIssue ? `<button type="button" class="btn btn-accent" id="fx-seed">${icon("download")}${esc(t("dos.fx_seed"))}</button>` : ""}
        ${incomeCk && incomeCk.status === "fail" ? `<p class="note">${icon("info")}<span>${esc(t("dos.fx_income"))}</span></p>` : ""}
      </div>
    </section>` : ""}
    <p class="note">${icon("info")}<span>${esc(t("dos.disclaimer"))}</span></p>
  </section>`;
  const d1 = document.getElementById("fx-decl"); d1 && d1.addEventListener("click", () => downloadDoc("one-and-same-person-declaration", declarationHTML(R)));
  const d2 = document.getElementById("fx-seed"); d2 && d2.addEventListener("click", () => downloadDoc("aadhaar-npci-seeding-request", seedingHTML(R)));
  out.querySelector(".dos-score").scrollIntoView({ behavior: "smooth", block: "start" });
  H.announce(`${t("dos.score")}: ${R.score}/100`);

  function li(c) {
    const mark = c.status === "pass" ? "✅" : c.status === "fail" ? "❌" : "⚠️";
    return `<li class="ck-${esc(c.status)}"><span class="ck-ic">${mark}</span><span>${esc(c.message || c.id)}</span></li>`;
  }
}

// ------------------------------------------------------------------ fix-pack (generated in the browser)
function namesFrom(R) {
  const by = Object.fromEntries(R.docs.map((d) => [d.docType, d]));
  const a = (by.aadhaar && by.aadhaar.extracted.name) || "";
  const others = R.docs.filter((d) => d.docType !== "aadhaar" && d.extracted.name && cleanName(d.extracted.name) !== cleanName(a)).map((d) => ({ name: d.extracted.name, doc: d.label }));
  return { a, others, dob: (by.aadhaar && by.aadhaar.extracted.dob) || "", by };
}
function page(title, body) {
  const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(title)}</title>
<style>body{font:15px/1.6 "Times New Roman",serif;color:#111;max-width:720px;margin:40px auto;padding:0 24px}
h1{font-size:20px;text-align:center;text-transform:uppercase;letter-spacing:.04em;margin:0 0 24px}
.blank{display:inline-block;min-width:180px;border-bottom:1px solid #111}.sig{margin-top:56px;display:flex;justify-content:space-between}
.tip{font:13px/1.5 Arial,sans-serif;background:#FFF4E5;border:1px solid #E0BE91;padding:10px 12px;border-radius:6px;margin-top:32px}
@media print{.tip,.noprint{display:none}}</style></head><body>
<p class="noprint" style="font:13px Arial;text-align:right"><button onclick="window.print()">Print / Save as PDF</button></p>
${body}</body></html>`;
}
function declarationHTML(R) {
  const { a, others, dob } = namesFrom(R);
  const variants = others.map((o) => `<li>“<b>${o.name}</b>” — as written in my ${o.doc}</li>`).join("");
  return page("One and the same person — self-declaration", `
<h1>Self-Declaration — One and the Same Person</h1>
<p>I, <b>${a}</b>, ${dob ? `born on <b>${dob}</b>, ` : ""}residing at <span class="blank">&nbsp;</span>, do hereby solemnly declare that:</p>
<ol>
<li>My name as recorded in my Aadhaar card is “<b>${a}</b>”.</li>
<li>The following name(s) appearing in my other documents refer to me only:<ul>${variants}</ul></li>
<li>“<b>${a}</b>” and the name(s) listed above belong to <b>one and the same person</b>, namely myself.</li>
<li>I request that my application be processed with my name as “<b>${a}</b>”, as recorded in Aadhaar.</li>
</ol>
<p>The above statements are true to the best of my knowledge and belief, and nothing has been concealed.</p>
<div class="sig"><div>Place: <span class="blank">&nbsp;</span><br>Date: <span class="blank">&nbsp;</span></div><div style="text-align:right">Signature of the applicant<br><br><b>${a}</b></div></div>
<p class="tip"><b>Before you submit:</b> many institutions and scholarship portals ask for this declaration on non-judicial stamp paper, attested by a Notary or Gazetted Officer. Check your institution's rules. The best permanent fix is to get the name corrected at the source (school board / Aadhaar) so all documents match exactly.</p>`);
}
function seedingHTML(R) {
  const { a, by } = namesFrom(R);
  const b = by.bank_passbook || { extracted: {}, text: "" };
  const f = bankFacts(b.text);
  const acc = b.extracted.account_number || "";
  const uid = by.aadhaar && by.aadhaar.extracted.aadhaar_number ? maskAadhaar(by.aadhaar.extracted.aadhaar_number) : "XXXX XXXX ____";
  return page("Request for Aadhaar seeding with NPCI (DBT)", `
<p>To<br>The Branch Manager<br>${f.bank || "<span class=blank>&nbsp;</span>"}<br>${f.branch || "Branch: <span class=blank>&nbsp;</span>"}</p>
<p>Date: <span class="blank">&nbsp;</span></p>
<p><b>Subject: Request to seed my Aadhaar with my savings account in the NPCI mapper for receiving DBT (scholarship) credits${f.minor ? ", and to convert my minor account into a regular savings account" : ""}</b></p>
<p>Respected Sir/Madam,</p>
<p>I, <b>${a}</b>, hold a savings account with your branch. My details are:</p>
<table style="border-collapse:collapse" cellpadding="6">
<tr><td>Account holder</td><td><b>${a}</b></td></tr>
<tr><td>Account number</td><td><b>${acc || "<span class=blank>&nbsp;</span>"}</b></td></tr>
<tr><td>IFSC</td><td><b>${b.extracted.ifsc || "<span class=blank>&nbsp;</span>"}</b></td></tr>
<tr><td>Aadhaar number</td><td><b>${uid}</b> (self-attested copy enclosed)</td></tr>
</table>
<p>I request you to <b>seed my Aadhaar number with this account and map it in the NPCI Aadhaar mapper</b> so that Direct Benefit Transfer (DBT) payments, including scholarship amounts paid through PFMS, are credited to this account.${f.minor ? " As I have now attained / am about to attain the age of majority, I also request that my <b>minor savings account be converted into a regular savings account</b>, so that scholarship credits are not limited or returned." : ""}</p>
<p>I hereby give my consent to the bank to use my Aadhaar number for the above purpose and for authentication as required.</p>
<div class="sig"><div>Place: <span class="blank">&nbsp;</span></div><div style="text-align:right">Yours faithfully,<br><br><br><b>${a}</b><br>Mobile: <span class="blank">&nbsp;</span></div></div>
<p>Enclosures: self-attested copy of Aadhaar; copy of passbook front page.</p>
<p class="tip"><b>Tip:</b> after the bank seeds your Aadhaar, check the status on the UIDAI / NPCI “Aadhaar–bank seeding status” service before applying, and keep the bank's acknowledgement.</p>`);
}
function downloadDoc(name, html) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${name}.html`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  H.toast(H.t("dos.downloaded"), "success");
}

// exposed for automated checks only
export const _fixpack = { declarationHTML, seedingHTML, readinessScore };
