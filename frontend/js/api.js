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
  if (!isDemoMode()) {
    try {
      return await verifyLive({ schemeId, profile, files, onProgress });
    } catch (e) {
      console.warn("[adhikaar] live verify failed, running in-browser check:", e && e.message);
    }
  }
  return verifyLocal({ schemeId, profile, files, onProgress });
}

async function verifyLive({ schemeId, profile, files, onProgress }) {
  const documents = [];
  let done = 0;
  for (const { docType, file } of files) {
    if (file.size > (CONFIG.MAX_UPLOAD_BYTES || 5 * 1024 * 1024)) throw new Error(`${file.name} is larger than 5 MB`);
    const contentType = file.type || guessType(file.name);
    const up = await fetchJson("/upload-url", { fileName: file.name, contentType, docType });
    const put = await fetch(up.uploadUrl, { method: "PUT", headers: { "Content-Type": contentType }, body: file });
    if (!put.ok) throw new Error(`Upload failed: HTTP ${put.status}`);
    documents.push({ key: up.key, docType });
    onProgress && onProgress(++done, files.length + 1, "upload");
  }
  const res = await fetchJson("/verify", { schemeId, profile, documents }, { timeoutMs: 60000 });
  onProgress && onProgress(files.length + 1, files.length + 1, "verify");
  if (!res || !Array.isArray(res.documents)) throw new Error("Bad /verify response");
  if (!res.disclaimer) res.disclaimer = DISCLAIMER;
  return res;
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
    if (needsText) {
      try { text = await ocrFile(file); } catch (e) { error = e; }
    }
    if (error) {
      documents.push({ docType, label, extracted: {}, status: "warn",
        checks: [{ id: "readable", status: "warn", message: `Could not read this file: ${error.message || error}` }] });
    } else {
      documents.push(checkDocument({ docType, text, profile, scheme, docTypeInfo: info, label }));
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

export async function terminateOcr() {
  if (workerPromise) { try { (await workerPromise).terminate(); } catch { /* ignore */ } workerPromise = null; }
}
