// Backend client with offline/demo fallbacks (CONTRACT §7, §8).
import { CONFIG } from "./config.js";
import { evaluateAll } from "./engine.js";
import { loadSchemes, loadDocTypes, docTypeLabel } from "./data.js";
import { checkDocument, buildVerifyResponse, DISCLAIMER } from "./verify-local.js";

export { DISCLAIMER };

const TESSERACT_VER = "5.1.1";
const TESSERACT_ESM = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VER}/dist/tesseract.esm.min.js`;
const TESSERACT_WORKER = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VER}/dist/worker.min.js`;
const TESSERACT_CORE = `https://cdn.jsdelivr.net/npm/tesseract.js-core@${TESSERACT_VER}`;
const TESSERACT_LANG = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int";

export function isDemoMode() {
  return !CONFIG.API_BASE;
}

const apiUrl = (path) => CONFIG.API_BASE.replace(/\/+$/, "") + path;

async function fetchJson(path, body, { timeoutMs = CONFIG.REQUEST_TIMEOUT_MS || 8000, method = "POST" } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(apiUrl(path), {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function tagResults(results, source) {
  // Return a plain array of Result objects; also expose .results/.count/.source for
  // callers that expect the backend envelope shape.
  Object.defineProperty(results, "results", { value: results, enumerable: false });
  Object.defineProperty(results, "count", { value: results.length, enumerable: false });
  Object.defineProperty(results, "source", { value: source, enumerable: false });
  return results;
}

/** -> Result[] (eligible + maybe, sorted). Uses backend if configured, else local engine. */
export async function checkEligibility(profile = {}) {
  if (!isDemoMode()) {
    try {
      const j = await fetchJson("/eligibility", { profile });
      if (j && Array.isArray(j.results)) return tagResults(j.results, "api");
      throw new Error("Bad /eligibility response");
    } catch (e) {
      console.warn("[adhikaar] /eligibility failed, using local engine:", e && e.message);
    }
  }
  const schemes = await loadSchemes();
  return tagResults(evaluateAll(schemes, profile), "local");
}

// ---------------------------------------------------------------- verify
/**
 * files: [{ docType, file: File }] -> VerifyResponse (§8)
 * opts.onProgress?(done, total, label) is optional.
 */
export async function verifyDocuments({ schemeId, profile = {}, files = [], onProgress } = {}) {
  return verifyLocal({ schemeId, profile, files, onProgress });
}

/**
 * Read a document's text. Live mode: the file bytes go straight to our Lambda (API Gateway),
 * which reads them in memory with Amazon Bedrock (Nova Lite) and discards them — nothing is
 * stored. If the API is unreachable, throttled or not yet enabled, fall back to on-device OCR.
 * -> { text, engine: "aws" | "device" }
 */
export async function extractText(file) {
  const max = Math.min(CONFIG.MAX_UPLOAD_BYTES || 5 * 1024 * 1024, 4 * 1024 * 1024);
  if (!isDemoMode() && file && file.size <= max && !isHeic(file)) {
    try {
      const data = await fileToBase64(file);
      const j = await fetchJson("/extract", { fileName: file.name || "document", contentType: file.type || guessType(file.name), data }, { timeoutMs: 30000 });
      if (j && typeof j.text === "string" && j.text.trim()) return { text: j.text, engine: "aws", model: j.engine || "" };
    } catch (e) {
      console.warn("[adhikaar] /extract unavailable, reading on this device:", e && e.message);
    }
  }
  return { text: await ocrFile(file), engine: "device" };
}

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] || "");
    r.onerror = () => rej(r.error || new Error("read failed"));
    r.readAsDataURL(file);
  });
}

function guessType(name = "") {
  const ext = name.toLowerCase().split(".").pop();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", pdf: "application/pdf", webp: "image/webp" }[ext] || "application/octet-stream";
}

async function verifyLocal({ schemeId, profile, files, onProgress }) {
  const [schemes, docTypes] = await Promise.all([
    loadSchemes().catch(() => []),
    loadDocTypes().catch(() => []),
  ]);
  const scheme = schemes.find((s) => s.id === schemeId) || null;
  const documents = [];
  let done = 0;
  for (const { docType, file } of files) {
    const info = docTypes.find((d) => d.type === docType) || null;
    const label = (info && info.label) || docTypeLabel(docType);
    let text = "";
    let error = null;
    const needsText = !(info && info.verifiable === false) && !["photo", "signature"].includes(docType);
    let engine = null;
    if (needsText) {
      try { const r = await extractText(file); text = r.text; engine = r.engine; } catch (e) { error = e; }
    }
    if (error) {
      documents.push({ docType, label, extracted: {}, status: "warn",
        checks: [{ id: "readable", status: "warn", message: `Could not read this file: ${error.message || error}` }] });
    } else {
      documents.push({ ...checkDocument({ docType, text, profile, scheme, docTypeInfo: info, label }), engine });
    }
    onProgress && onProgress(++done, files.length, label);
  }
  return buildVerifyResponse(schemeId, documents);
}

// ---------------------------------------------------------------- OCR (lazy CDN)
let workerPromise = null;

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import(/* @vite-ignore */ TESSERACT_ESM);
      const Tesseract = mod.default || mod;
      return Tesseract.createWorker("eng", 1, {
        workerPath: TESSERACT_WORKER,
        corePath: TESSERACT_CORE,
        langPath: TESSERACT_LANG,
      });
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

function isHeic(file) {
  return /heic|heif/i.test(file.type || "") || /\.(heic|heif)$/i.test(file.name || "");
}
function isPdf(file) {
  return (file.type || "") === "application/pdf" || /\.pdf$/i.test(file.name || "");
}

/** OCR a File (image or PDF page 1) -> text. */
export async function ocrFile(file) {
  if (isHeic(file)) throw new Error("HEIC photos are not supported. Set your camera to 'Most compatible' (JPEG) or take a screenshot");
  let input = file;
  if (isPdf(file)) {
    const { pdfFirstPageCanvas } = await import("./reducer.js");
    input = await pdfFirstPageCanvas(file, 2);
  }
  const worker = await getWorker();
  const { data } = await worker.recognize(input);
  return (data && data.text) || "";
}

/** OCR an image File -> words with bounding boxes (for masking the Aadhaar number on screen). */
export async function ocrWords(file) {
  if (isHeic(file) || isPdf(file)) return [];
  const worker = await getWorker();
  const { data } = await worker.recognize(file, {}, { blocks: true });
  const words = [];
  for (const b of (data && data.blocks) || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) words.push({ text: w.text, bbox: w.bbox });
  if (!words.length && data && Array.isArray(data.words)) data.words.forEach((w) => words.push({ text: w.text, bbox: w.bbox }));
  return words;
}

export async function terminateOcr() {
  if (workerPromise) { try { (await workerPromise).terminate(); } catch { /* ignore */ } workerPromise = null; }
}
