// Static data loaders. Fetches ./data/*.json relative to the site (frontend/data/).
const cache = new Map();

function dataUrl(name) {
  return new URL(`../data/${name}`, import.meta.url).href;
}

function loadJson(name) {
  if (!cache.has(name)) {
    const p = fetch(dataUrl(name), { cache: "no-cache" })
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load ${name}: HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => (Array.isArray(j) ? j : j && Array.isArray(j.items) ? j.items : []))
      .catch((e) => { cache.delete(name); throw e; });
    cache.set(name, p);
  }
  return cache.get(name);
}

export async function loadSchemes() { return loadJson("schemes.json"); }
export async function loadExams() { return loadJson("exams.json"); }
export async function loadDocTypes() {
  const items = await loadJson("doc_types.json");
  docTypeIndex = new Map(items.map((d) => [d.type, d]));
  return items;
}

let docTypeIndex = null;

const FALLBACK_LABELS = {
  aadhaar: ["Aadhaar Card", "आधार कार्ड"],
  income_certificate: ["Income Certificate", "आय प्रमाण पत्र"],
  caste_certificate: ["Caste Certificate", "जाति प्रमाण पत्र"],
  domicile_certificate: ["Domicile Certificate", "मूल निवास प्रमाण पत्र"],
  marksheet: ["Marksheet", "अंकपत्र"],
  bank_passbook: ["Bank Passbook", "बैंक पासबुक"],
  photo: ["Photograph", "फ़ोटो"],
  signature: ["Signature", "हस्ताक्षर"],
  ration_card: ["Ration Card", "राशन कार्ड"],
  disability_certificate: ["Disability Certificate", "दिव्यांगता प्रमाण पत्र"],
  land_record: ["Land Record", "भूमि अभिलेख"],
  fee_receipt: ["Fee Receipt", "शुल्क रसीद"],
  bonafide_certificate: ["Bonafide Certificate", "बोनाफाइड प्रमाण पत्र"],
  birth_certificate: ["Birth Certificate", "जन्म प्रमाण पत्र"],
  ews_certificate: ["EWS Certificate", "EWS प्रमाण पत्र"],
};

/** Synchronous label lookup; uses doc_types.json once loaded, else a built-in table. */
export function docTypeLabel(type, lang = "en") {
  const d = docTypeIndex && docTypeIndex.get(type);
  if (d) return (lang === "hi" ? d.label_hi : d.label) || d.label || type;
  const f = FALLBACK_LABELS[type];
  if (f) return lang === "hi" ? f[1] : f[0];
  return String(type || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Test hook: inject doc types without fetching. */
export function _setDocTypes(items) { docTypeIndex = new Map((items || []).map((d) => [d.type, d])); }
