// File Reducer: compress/resize images & PDFs to exam portal specs, entirely in-browser.
// Heavy libraries (pdf.js, pdf-lib, JSZip) are lazy-loaded from pinned CDN URLs.
// No top-level DOM access (module is importable in Node for formatBytes etc.).

const PDFJS_VER = "4.2.67";
const PDFJS_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.min.mjs`;
const PDFJS_WORKER = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}/build/pdf.worker.min.mjs`;
const PDFLIB_URL = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";

// ---------------------------------------------------------------- utils
export function formatBytes(n) {
  if (n == null || !Number.isFinite(n)) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Byte bounds. Max uses 1000 (strict), min uses 1024 (strict) so either portal convention passes. */
export function sizeBounds(spec = {}) {
  const maxBytes = spec.max_kb ? spec.max_kb * 1000 : Infinity;
  let minBytes = spec.min_kb ? spec.min_kb * 1024 : 0;
  if (minBytes > maxBytes) minBytes = spec.min_kb * 1000;
  return { minBytes, maxBytes };
}

export function parseAspect(a) {
  if (!a) return null;
  if (typeof a === "number") return a > 0 ? a : null;
  const m = String(a).match(/([\d.]+)\s*[:x\/]\s*([\d.]+)/i);
  if (!m) return null;
  const w = parseFloat(m[1]), h = parseFloat(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

/** Normalise spec formats -> { jpg, png, pdf, out } where out is the preferred image format. */
export function specFormats(spec = {}) {
  const f = (spec.formats || ["jpg"]).map((x) => String(x).toLowerCase().replace(/^\./, ""));
  const jpg = f.includes("jpg") || f.includes("jpeg");
  const png = f.includes("png");
  const pdf = f.includes("pdf");
  return { jpg, png, pdf, list: f };
}

/** Target pixel size for an image given the spec. Pure. */
export function targetSize(srcW, srcH, spec = {}, maxDim = 2000) {
  const W = spec.width ? Math.round(spec.width) : null;
  const H = spec.height ? Math.round(spec.height) : null;
  let crop = { sx: 0, sy: 0, sw: srcW, sh: srcH };
  let aspect = null;
  if (W && H) aspect = W / H; else aspect = parseAspect(spec.aspect);
  if (aspect) {
    const srcA = srcW / srcH;
    if (srcA > aspect) { const sw = Math.round(srcH * aspect); crop = { sx: Math.round((srcW - sw) / 2), sy: 0, sw, sh: srcH }; }
    else if (srcA < aspect) { const sh = Math.round(srcW / aspect); crop = { sx: 0, sy: Math.round((srcH - sh) / 2), sw: srcW, sh }; }
  }
  let w, h, fixed = false;
  if (W && H) { w = W; h = H; fixed = true; }
  else if (W) { w = W; h = Math.round((crop.sh / crop.sw) * W); fixed = true; }
  else if (H) { h = H; w = Math.round((crop.sw / crop.sh) * H); fixed = true; }
  else {
    const s = Math.min(1, maxDim / Math.max(crop.sw, crop.sh));
    w = Math.max(1, Math.round(crop.sw * s)); h = Math.max(1, Math.round(crop.sh * s));
  }
  return { ...crop, w, h, fixed };
}

export function outputName(file, spec = {}, ext, examId) {
  const base = spec.key || String(file && file.name ? file.name : "file").replace(/\.[^.]+$/, "");
  const safe = (s) => String(s).toLowerCase().replace(/[^a-z0-9_\-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${safe(base)}${examId ? "_" + safe(examId) : ""}.${ext}`;
}

const isHeic = (f) => /heic|heif/i.test(f.type || "") || /\.(heic|heif)$/i.test(f.name || "");
const isPdf = (f) => (f.type || "") === "application/pdf" || /\.pdf$/i.test(f.name || "");
const isImage = (f) => /^image\//.test(f.type || "") || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name || "");

// ---------------------------------------------------------------- lazy loaders
const loaded = new Map();
function loadScript(url, globalName) {
  if (globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
  if (!loaded.has(url)) {
    loaded.set(url, new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url; s.async = true; s.crossOrigin = "anonymous";
      s.onload = () => (globalThis[globalName] ? resolve(globalThis[globalName]) : reject(new Error(`${globalName} missing after load`)));
      s.onerror = () => { loaded.delete(url); reject(new Error(`Could not load ${url} (offline?)`)); };
      document.head.appendChild(s);
    }));
  }
  return loaded.get(url);
}

let pdfjsPromise = null;
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(/* @vite-ignore */ PDFJS_URL).then((m) => {
      const lib = m.GlobalWorkerOptions ? m : m.default;
      lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      return lib;
    }).catch((e) => { pdfjsPromise = null; throw new Error("Could not load PDF engine: " + e.message); });
  }
  return pdfjsPromise;
}
export const loadPdfLib = () => loadScript(PDFLIB_URL, "PDFLib");
export const loadJSZip = () => loadScript(JSZIP_URL, "JSZip");

// ---------------------------------------------------------------- canvas helpers
function makeCanvas(w, h) {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas"); c.width = w; c.height = h; return c;
  }
  return new OffscreenCanvas(w, h);
}

function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Canvas export failed"))), type, quality));
}

async function decodeImage(file) {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { /* fall through */ }
    try { return await createImageBitmap(file); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error("Could not read this image. Use a JPG or PNG file");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const srcDims = (src) => ({ w: src.width || src.naturalWidth, h: src.height || src.naturalHeight });

function draw(src, t, w, h, opaque) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d");
  if (opaque) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h); }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, t.sx, t.sy, t.sw, t.sh, 0, 0, w, h);
  return c;
}

// ---------------------------------------------------------------- padding (meet min size)
/** Insert JPEG COM segments after SOI so the file reaches `target` bytes (pixels unchanged). */
async function padJpeg(blob, target) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let need = target - buf.length;
  if (need <= 0) return blob;
  const segs = [];
  while (need > 0) {
    const payload = Math.min(65533, Math.max(1, need - 4));
    const seg = new Uint8Array(payload + 4);
    seg[0] = 0xff; seg[1] = 0xfe; seg[2] = ((payload + 2) >> 8) & 0xff; seg[3] = (payload + 2) & 0xff;
    seg.fill(0x20, 4);
    segs.push(seg);
    need -= seg.length;
  }
  return new Blob([buf.slice(0, 2), ...segs, buf.slice(2)], { type: "image/jpeg" });
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Insert a tEXt chunk before IEND so the PNG reaches `target` bytes. */
async function padPng(blob, target) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const need = target - buf.length;
  if (need <= 0) return blob;
  const dataLen = Math.max(8, need - 12);
  const chunk = new Uint8Array(12 + dataLen);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, dataLen);
  const typeAndData = new Uint8Array(4 + dataLen);
  typeAndData.set([0x74, 0x45, 0x58, 0x74]); // tEXt
  const kw = [0x43, 0x6f, 0x6d, 0x6d, 0x65, 0x6e, 0x74, 0x00]; // "Comment\0"
  typeAndData.set(kw, 4);
  typeAndData.fill(0x20, 4 + kw.length);
  chunk.set(typeAndData, 4);
  dv.setUint32(8 + dataLen, crc32(typeAndData));
  const iend = buf.length - 12;
  return new Blob([buf.slice(0, iend), chunk, buf.slice(iend)], { type: "image/png" });
}

// ---------------------------------------------------------------- image pipeline
/**
 * Encode `src` to JPEG within [minBytes, maxBytes].
 * Returns { blob, w, h, quality, note }.
 */
async function fitJpeg(src, t, minBytes, maxBytes, { allowResize = true, allowUpscale = true } = {}) {
  let w = t.w, h = t.h;
  let canvas = draw(src, t, w, h, true);
  let best = null;
  for (let round = 0; round < 12; round++) {
    let lo = 0.3, hi = 0.95, found = null;
    const top = await canvasToBlob(canvas, "image/jpeg", hi);
    if (top.size <= maxBytes) found = { blob: top, q: hi };
    else {
      for (let i = 0; i < 7; i++) {
        const q = (lo + hi) / 2;
        const b = await canvasToBlob(canvas, "image/jpeg", q);
        if (b.size <= maxBytes) { found = { blob: b, q }; lo = q; } else hi = q;
      }
      if (!found) {
        const b = await canvasToBlob(canvas, "image/jpeg", 0.3);
        if (b.size <= maxBytes) found = { blob: b, q: 0.3 };
      }
    }
    if (found) { best = { blob: found.blob, w, h, quality: found.q }; break; }
    if (!allowResize) {
      // Fixed pixel size: squeeze quality below 0.3 as a last resort.
      for (const q of [0.2, 0.12, 0.06]) {
        const b = await canvasToBlob(canvas, "image/jpeg", q);
        if (b.size <= maxBytes) { best = { blob: b, w, h, quality: q }; break; }
      }
      if (!best) { const b = await canvasToBlob(canvas, "image/jpeg", 0.06); return { blob: b, w, h, quality: 0.06, tooBig: true }; }
      break;
    }
    w = Math.max(16, Math.round(w * 0.8)); h = Math.max(16, Math.round(h * 0.8));
    canvas = draw(src, t, w, h, true);
  }
  if (!best) return { blob: await canvasToBlob(canvas, "image/jpeg", 0.3), w, h, quality: 0.3, tooBig: true };

  // Too small? raise size (if allowed) at high quality, then pad as last resort.
  if (best.blob.size < minBytes) {
    if (allowUpscale && allowResize) {
      let uw = best.w, uh = best.h;
      for (let i = 0; i < 6 && best.blob.size < minBytes; i++) {
        uw = Math.round(uw * 1.25); uh = Math.round(uh * 1.25);
        if (Math.max(uw, uh) > 4000) break;
        const c = draw(src, t, uw, uh, true);
        const b = await canvasToBlob(c, "image/jpeg", 0.95);
        if (b.size > maxBytes) break;
        best = { blob: b, w: uw, h: uh, quality: 0.95 };
      }
    }
    if (best.blob.size < minBytes) {
      const c = draw(src, t, best.w, best.h, true);
      const b = await canvasToBlob(c, "image/jpeg", 1.0);
      if (b.size <= maxBytes && b.size > best.blob.size) best = { ...best, blob: b, quality: 1.0 };
    }
    if (best.blob.size < minBytes) {
      best = { ...best, blob: await padJpeg(best.blob, minBytes + 64), note: "padded with metadata to reach the minimum size" };
    }
  }
  return best;
}

async function fitPng(src, t, minBytes, maxBytes, { allowResize = true } = {}) {
  let w = t.w, h = t.h;
  for (let i = 0; i < 14; i++) {
    const c = draw(src, t, w, h, false);
    let b = await canvasToBlob(c, "image/png");
    if (b.size <= maxBytes) {
      let note;
      if (b.size < minBytes) { b = await padPng(b, minBytes + 64); note = "padded with metadata to reach the minimum size"; }
      return { blob: b, w, h, note };
    }
    if (!allowResize) return { blob: b, w, h, tooBig: true };
    w = Math.max(16, Math.round(w * 0.85)); h = Math.max(16, Math.round(h * 0.85));
  }
  const c = draw(src, t, w, h, false);
  return { blob: await canvasToBlob(c, "image/png"), w, h, tooBig: true };
}

async function imageToPdf(src, t, maxBytes, minBytes) {
  const PDFLib = await loadPdfLib();
  let budget = maxBytes === Infinity ? 2_000_000 : maxBytes - 4000;
  for (let i = 0; i < 6; i++) {
    const j = await fitJpeg(src, t, 0, Math.max(5000, budget), { allowResize: !t.fixed });
    const doc = await PDFLib.PDFDocument.create();
    const img = await doc.embedJpg(new Uint8Array(await j.blob.arrayBuffer()));
    // A4 portrait page, image fitted with margin.
    const pw = 595.28, ph = 841.89, m = 24;
    const s = Math.min((pw - 2 * m) / j.w, (ph - 2 * m) / j.h);
    const dw = j.w * s, dh = j.h * s;
    const page = doc.addPage([pw, ph]);
    page.drawImage(img, { x: (pw - dw) / 2, y: ph - m - dh, width: dw, height: dh });
    const bytes = await doc.save();
    if (bytes.length <= maxBytes || i === 5) {
      return { blob: new Blob([bytes], { type: "application/pdf" }), w: j.w, h: j.h, quality: j.quality, under: bytes.length < minBytes };
    }
    budget = Math.round(budget * 0.85);
  }
}

// ---------------------------------------------------------------- PDF pipeline
async function openPdf(file) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  return pdfjs.getDocument({ data, isEvalSupported: false }).promise;
}

async function renderPage(pdf, n, scale) {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale });
  const c = makeCanvas(Math.max(1, Math.round(vp.width)), Math.max(1, Math.round(vp.height)));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const base = page.getViewport({ scale: 1 });
  return { canvas: c, ptW: base.width, ptH: base.height };
}

/** Render page 1 of a PDF File to a canvas (used by OCR in api.js). */
export async function pdfFirstPageCanvas(file, scale = 2) {
  const pdf = await openPdf(file);
  const { canvas } = await renderPage(pdf, 1, scale);
  return canvas;
}

const PDF_STEPS = [
  [1.6, 0.8], [1.4, 0.7], [1.2, 0.6], [1.0, 0.55], [0.9, 0.45], [0.75, 0.4], [0.6, 0.35], [0.5, 0.3], [0.4, 0.25], [0.3, 0.2],
];

async function rebuildPdf(pdf, scale, quality) {
  const PDFLib = await loadPdfLib();
  const out = await PDFLib.PDFDocument.create();
  for (let n = 1; n <= pdf.numPages; n++) {
    const { canvas, ptW, ptH } = await renderPage(pdf, n, scale);
    const jpg = await canvasToBlob(canvas, "image/jpeg", quality);
    const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const page = out.addPage([ptW, ptH]);
    page.drawImage(img, { x: 0, y: 0, width: ptW, height: ptH });
    canvas.width = canvas.height = 0;
  }
  return out.save();
}

async function reducePdf(file, spec, minBytes, maxBytes) {
  if (file.size <= maxBytes && file.size >= minBytes) return { blob: file, passthrough: true };
  const pdf = await openPdf(file);
  if (file.size < minBytes) {
    const bytes = await rebuildPdf(pdf, 2.0, 0.92);
    if (bytes.length >= minBytes && bytes.length <= maxBytes) return { blob: new Blob([bytes], { type: "application/pdf" }), pages: pdf.numPages };
    return { blob: file, passthrough: true, under: true };
  }
  let last = null;
  // Scale steps down; skip ahead using size ratio to save time on big files.
  for (let i = 0; i < PDF_STEPS.length; i++) {
    const [s, q] = PDF_STEPS[i];
    const bytes = await rebuildPdf(pdf, s, q);
    last = { bytes, s, q };
    if (bytes.length <= maxBytes) break;
    const ratio = bytes.length / maxBytes;
    if (ratio > 3 && i < PDF_STEPS.length - 3) i += 2; else if (ratio > 1.8 && i < PDF_STEPS.length - 2) i += 1;
  }
  return { blob: new Blob([last.bytes], { type: "application/pdf" }), pages: pdf.numPages, scale: last.s, quality: last.q,
    tooBig: last.bytes.length > maxBytes };
}

// ---------------------------------------------------------------- public API
/**
 * spec: exams.json file spec. opts: { examId, maxDim }
 * -> { ok, blob, name, originalSize, finalSize, width, height, format, message }
 */
export async function reduceFile(file, spec = {}, opts = {}) {
  const originalSize = file ? file.size : 0;
  const fmt = specFormats(spec);
  const { minBytes, maxBytes } = sizeBounds(spec);
  const range = spec.min_kb ? `${spec.min_kb}–${spec.max_kb || "∞"} KB` : `≤${spec.max_kb || "∞"} KB`;
  const fail = (message) => ({ ok: false, blob: null, name: outputName(file, spec, fmt.list[0] || "jpg", opts.examId),
    originalSize, finalSize: 0, width: null, height: null, format: null, message });
  if (!file) return fail("No file selected");
  try {
    if (isHeic(file)) return fail("HEIC/HEIF photos (iPhone) are not supported. Change camera setting to 'Most Compatible', or share the photo as JPEG and try again");

    // ---- PDF input
    if (isPdf(file)) {
      if (fmt.pdf) {
        const r = await reducePdf(file, spec, minBytes, maxBytes);
        const size = r.blob.size;
        const ok = size <= maxBytes && size >= minBytes;
        let message;
        if (r.passthrough && ok) message = `Already within the size limit (${range}); kept as is`;
        else if (r.under) message = `PDF is ${formatBytes(size)}, below the ${spec.min_kb} KB minimum. Scan at higher quality and try again`;
        else if (r.tooBig) message = `Could not get below ${spec.max_kb} KB (now ${formatBytes(size)}). Try removing extra pages`;
        else message = `Compressed ${r.pages || ""} page PDF from ${formatBytes(originalSize)} to ${formatBytes(size)}`.replace("  ", " ");
        return { ok, blob: r.blob, name: outputName(file, spec, "pdf", opts.examId), originalSize, finalSize: size,
          width: null, height: null, format: "pdf", message };
      }
      if (fmt.jpg || fmt.png) {
        const canvas = await pdfFirstPageCanvas(file, 2);
        return reduceImageSource(canvas, file, spec, opts, fmt, minBytes, maxBytes, range, originalSize, " (page 1 of PDF)");
      }
      return fail(`This slot needs ${fmt.list.join("/").toUpperCase()}`);
    }

    // ---- image input
    if (!isImage(file)) return fail("Unsupported file type. Use JPG, PNG or PDF");
    const src = await decodeImage(file);
    if (!fmt.jpg && !fmt.png && fmt.pdf) {
      const d = srcDims(src);
      const t = targetSize(d.w, d.h, spec, opts.maxDim || 1800);
      const r = await imageToPdf(src, t, maxBytes, minBytes);
      if (src.close) src.close();
      const size = r.blob.size;
      const ok = size <= maxBytes && size >= minBytes;
      return { ok, blob: r.blob, name: outputName(file, spec, "pdf", opts.examId), originalSize, finalSize: size,
        width: r.w, height: r.h, format: "pdf",
        message: ok ? `Converted image to PDF: ${formatBytes(size)}` :
          r.under ? `PDF is ${formatBytes(size)}, below the ${spec.min_kb} KB minimum; use a higher-resolution scan` :
          `Could not get the PDF below ${spec.max_kb} KB (now ${formatBytes(size)})` };
    }
    const res = await reduceImageSource(src, file, spec, opts, fmt, minBytes, maxBytes, range, originalSize, "");
    if (src.close) src.close();
    return res;
  } catch (e) {
    return fail(e && e.message ? e.message : String(e));
  }
}

async function reduceImageSource(src, file, spec, opts, fmt, minBytes, maxBytes, range, originalSize, suffix) {
  const d = srcDims(src);
  const t = targetSize(d.w, d.h, spec, opts.maxDim || 2000);
  const usePng = !fmt.jpg && fmt.png;
  const r = usePng
    ? await fitPng(src, t, minBytes, maxBytes, { allowResize: !t.fixed })
    : await fitJpeg(src, t, minBytes, maxBytes, { allowResize: !t.fixed });
  const ext = usePng ? "png" : (fmt.list.includes("jpg") || !fmt.list.includes("jpeg") ? "jpg" : "jpeg");
  const size = r.blob.size;
  const ok = size <= maxBytes && size >= minBytes;
  let message;
  if (!ok && r.tooBig) message = `Could not get below ${spec.max_kb} KB at ${r.w}×${r.h} px (now ${formatBytes(size)})`;
  else if (!ok) message = `Result ${formatBytes(size)} is outside ${range}`;
  else {
    message = `${formatBytes(originalSize)} → ${formatBytes(size)}, ${r.w}×${r.h} px` +
      (r.quality ? `, quality ${Math.round(r.quality * 100)}%` : "") + suffix;
    if (r.note) message += ` (${r.note})`;
  }
  return { ok, blob: r.blob, name: outputName(file, spec, ext, opts.examId), originalSize, finalSize: size,
    width: r.w, height: r.h, format: usePng ? "png" : "jpg", message };
}

/** items: [{ file, spec, examId? , opts? }] -> results[] (sequential). */
export async function reduceAll(items = [], onProgress) {
  const results = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const opts = { ...(it.opts || {}), ...(it.examId ? { examId: it.examId } : {}) };
    let r;
    try { r = await reduceFile(it.file, it.spec || {}, opts); }
    catch (e) { r = { ok: false, blob: null, name: it.file ? it.file.name : "file", originalSize: it.file ? it.file.size : 0, finalSize: 0, width: null, height: null, format: null, message: String(e && e.message || e) }; }
    if (it.spec && it.spec.key) r.key = it.spec.key;
    results.push(r);
    if (onProgress) { try { onProgress(i + 1, items.length, r); } catch { /* ignore UI errors */ } }
  }
  return results;
}

/** -> Blob (zip) of all results that have a blob. */
export async function zipResults(results = [], zipName = "adhikaar-files") {
  const JSZip = await loadJSZip();
  const zip = new JSZip();
  const folder = zip; // files at zip root (zipName is used by the UI for the download name)
  const used = new Set();
  for (const r of results) {
    if (!r || !r.blob) continue;
    let name = r.name || "file";
    if (used.has(name)) {
      const dot = name.lastIndexOf(".");
      let k = 2;
      while (used.has(`${name.slice(0, dot)}-${k}${name.slice(dot)}`)) k++;
      name = `${name.slice(0, dot)}-${k}${name.slice(dot)}`;
    }
    used.add(name);
    folder.file(name, r.blob);
  }
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}
