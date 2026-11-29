// Browser smoke test for reducer.js / api.js / data.js.
// Run: node frontend/tests/smoke.cjs   (needs python3 + preinstalled Playwright Chromium)
// Serves a temp site: js/ -> frontend/js, data/ -> tests/fixtures/data, tests/ -> frontend/tests.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert/strict");

const FRONTEND = path.resolve(__dirname, "..");
const PORT = 8000 + Math.floor(Math.random() * 900);

function makeSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adhikaar-smoke-"));
  fs.symlinkSync(path.join(FRONTEND, "js"), path.join(dir, "js"));
  fs.symlinkSync(path.join(__dirname, "fixtures", "data"), path.join(dir, "data"));
  fs.symlinkSync(__dirname, path.join(dir, "tests"));
  return dir;
}

async function waitForServer(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
}

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try { const info = await fn(); results.push(["PASS", name, info || "", Date.now() - t]); }
  catch (e) { results.push(["FAIL", name, e.message.split("\n")[0], Date.now() - t]); }
}
async function cdnStep(name, fn) {
  const t = Date.now();
  try { const info = await fn(); results.push(["PASS", name, info || "", Date.now() - t]); }
  catch (e) {
    const m = e.message.split("\n")[0];
    const cdn = /Could not load|Failed to fetch|NetworkError|importing a module|net::|dynamically imported/i.test(m);
    results.push([cdn ? "SKIP(CDN)" : "FAIL", name, m, Date.now() - t]);
  }
}

(async () => {
  const site = makeSite();
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: site, stdio: "ignore" });
  const base = `http://127.0.0.1:${PORT}`;
  let browser;
  try {
    await waitForServer(`${base}/tests/smoke.html`);
    const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
    browser = await chromium.launch({
      proxy: proxy ? { server: proxy, bypass: "127.0.0.1,localhost" } : undefined,
      args: ["--ignore-certificate-errors"],
    });
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/tests/smoke.html`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });

    await step("reduceFile: 2000x2000 JPEG -> 200x230 within 10-50 KB", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeNoisyJpeg(2000, 2000);
        const res = await reducer.reduceFile(f, { key: "photo", formats: ["jpg"], min_kb: 10, max_kb: 50, width: 200, height: 230 }, { examId: "neet-ug" });
        return { ...res, blob: undefined, real: await dims(res.blob), type: res.blob.type };
      });
      assert.equal(r.ok, true, r.message);
      assert.deepEqual(r.real, [200, 230]);
      assert.equal(r.width, 200); assert.equal(r.height, 230);
      assert.ok(r.finalSize >= 10 * 1024 && r.finalSize <= 50 * 1000, String(r.finalSize));
      assert.equal(r.name, "photo_neet-ug.jpg");
      assert.equal(r.type, "image/jpeg");
      return `${r.originalSize} -> ${r.finalSize} B; ${r.message}`;
    });

    await step("reduceFile: big JPEG, no dims, max 30 KB (downscale path)", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeNoisyJpeg(3000, 2000);
        const res = await reducer.reduceFile(f, { key: "signature", formats: ["jpg", "jpeg"], min_kb: 4, max_kb: 30 });
        return { ...res, blob: undefined };
      });
      assert.equal(r.ok, true, r.message);
      assert.ok(r.finalSize <= 30000 && r.finalSize >= 4096);
      return `${r.width}x${r.height} ${r.finalSize} B`;
    });

    await step("reduceFile: aspect 3.5:4.5 crop", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeNoisyJpeg(1200, 800);
        const res = await reducer.reduceFile(f, { key: "photo", formats: ["jpg"], min_kb: 20, max_kb: 300, aspect: "3.5:4.5" });
        return { ...res, blob: undefined };
      });
      assert.equal(r.ok, true, r.message);
      assert.ok(Math.abs(r.width / r.height - 3.5 / 4.5) < 0.01, `${r.width}x${r.height}`);
      return `${r.width}x${r.height} ${r.finalSize} B`;
    });

    await step("reduceFile: tiny image padded up to min_kb", async () => {
      const r = await page.evaluate(async () => {
        const c = document.createElement("canvas"); c.width = 140; c.height = 60;
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 140, 60);
        const b = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
        const f = new File([b], "s.jpg", { type: "image/jpeg" });
        const res = await reducer.reduceFile(f, { key: "signature", formats: ["jpg"], min_kb: 10, max_kb: 20, width: 140, height: 60 });
        return { ...res, blob: undefined, real: await dims(res.blob) };
      });
      assert.equal(r.ok, true, r.message);
      assert.deepEqual(r.real, [140, 60]);
      assert.ok(r.finalSize >= 10240 && r.finalSize <= 20000, String(r.finalSize));
      return r.message;
    });

    await step("reduceFile: PNG spec", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeNoisyJpeg(1500, 1500);
        const res = await reducer.reduceFile(f, { key: "thumb", formats: ["png"], min_kb: 1, max_kb: 400 });
        return { ...res, blob: undefined, type: res.blob.type, real: await dims(res.blob) };
      });
      assert.equal(r.ok, true, r.message);
      assert.equal(r.type, "image/png");
      assert.ok(r.name.endsWith(".png"));
      return `${r.real.join("x")} ${r.finalSize} B`;
    });

    await step("reduceFile: HEIC rejected with clear message", async () => {
      const r = await page.evaluate(async () => {
        const f = new File([new Uint8Array(10)], "IMG_0001.HEIC", { type: "image/heic" });
        return reducer.reduceFile(f, { formats: ["jpg"], max_kb: 100 });
      });
      assert.equal(r.ok, false);
      assert.match(r.message, /HEIC/);
      return r.message;
    });

    await cdnStep("reduceFile: image -> PDF when spec is pdf-only (pdf-lib CDN)", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeNoisyJpeg(1600, 2200);
        const res = await reducer.reduceFile(f, { key: "category_cert", formats: ["pdf"], min_kb: 10, max_kb: 150 }, { examId: "neet-ug" });
        const head = res.blob ? new TextDecoder().decode((await res.blob.arrayBuffer()).slice(0, 5)) : "";
        return { ...res, blob: undefined, head };
      });
      assert.equal(r.ok, true, r.message);
      assert.equal(r.head, "%PDF-");
      assert.equal(r.name, "category_cert_neet-ug.pdf");
      return `${r.finalSize} B; ${r.message}`;
    });

    await cdnStep("reduceFile: big 2-page PDF -> under 300 KB (pdf.js + pdf-lib CDN)", async () => {
      const r = await page.evaluate(async () => {
        const f = await makeBigPdf(2);
        const res = await reducer.reduceFile(f, { key: "category_cert", formats: ["pdf"], min_kb: 10, max_kb: 300 });
        let pages = null;
        if (res.blob) { const lib = await reducer.loadPdfjs(); const d = await lib.getDocument({ data: new Uint8Array(await res.blob.arrayBuffer()) }).promise; pages = d.numPages; }
        return { ...res, blob: undefined, pages };
      });
      assert.equal(r.ok, true, r.message);
      assert.ok(r.finalSize <= 300000);
      assert.equal(r.pages, 2);
      return `${r.originalSize} -> ${r.finalSize} B; ${r.message}`;
    });

    await cdnStep("reduceFile: small PDF passes through", async () => {
      const r = await page.evaluate(async () => {
        const PDFLib = await reducer.loadPdfLib();
        const d = await PDFLib.PDFDocument.create(); const p = d.addPage(); p.drawText("Hello", { x: 50, y: 700, size: 30 });
        const f = new File([await d.save()], "x.pdf", { type: "application/pdf" });
        const res = await reducer.reduceFile(f, { key: "doc", formats: ["pdf"], min_kb: 0, max_kb: 300 });
        return { ...res, same: res.blob === f, blob: undefined };
      });
      assert.equal(r.ok, true); assert.equal(r.same, true);
      return r.message;
    });

    await cdnStep("reduceAll + zipResults (JSZip CDN)", async () => {
      const r = await page.evaluate(async () => {
        const a = await makeNoisyJpeg(800, 800), b = await makeFlatPng(400, 150);
        const prog = [];
        const res = await reducer.reduceAll([
          { file: a, spec: { key: "photo", formats: ["jpg"], min_kb: 10, max_kb: 100 }, examId: "jee-main" },
          { file: b, spec: { key: "signature", formats: ["jpg"], min_kb: 4, max_kb: 30 }, examId: "jee-main" },
        ], (d, t) => prog.push(`${d}/${t}`));
        const zip = await reducer.zipResults(res, "jee-main");
        const head = new Uint8Array(await zip.slice(0, 2).arrayBuffer());
        return { ok: res.map((x) => x.ok), names: res.map((x) => x.name), prog, zipSize: zip.size, pk: String.fromCharCode(...head) };
      });
      assert.deepEqual(r.ok, [true, true]);
      assert.deepEqual(r.names, ["photo_jee-main.jpg", "signature_jee-main.jpg"]);
      assert.deepEqual(r.prog, ["1/2", "2/2"]);
      assert.equal(r.pk, "PK");
      return `zip ${r.zipSize} B`;
    });

    await step("data.js + api.checkEligibility (demo mode, local engine)", async () => {
      const r = await page.evaluate(async () => {
        const s = await data.loadSchemes(); const e = await data.loadExams(); const d = await data.loadDocTypes();
        const res = await api.checkEligibility({ occupation: "farmer", land_acres: 2, age: 40, state: "KA" });
        return { demo: api.isDemoMode(), n: [s.length, e.length, d.length], ids: res.map((x) => x.id), statuses: res.map((x) => x.status),
          count: res.count, label: data.docTypeLabel("income_certificate", "hi"), same: (await data.loadSchemes()) === s };
      });
      assert.equal(r.demo, true);
      assert.ok(r.ids.includes("pm-kisan"));
      assert.ok(!r.ids.includes("tn-pudhumai-penn"));
      assert.equal(r.label, "आय प्रमाण पत्र");
      assert.equal(r.same, true);
      return `schemes/exams/docTypes=${r.n.join("/")} results=${r.ids.join(",")}`;
    });

    if (!process.argv.includes("--no-ocr")) {
      await cdnStep("api.verifyDocuments demo mode (Tesseract.js OCR from CDN)", async () => {
        const r = await page.evaluate(async () => {
          const f = await makeTextImage([
            "GOVERNMENT OF UTTAR PRADESH", "INCOME CERTIFICATE",
            "This is to certify that Shri RAVI KUMAR S/o Ramesh Kumar,",
            "resident of Varanasi, Uttar Pradesh. The annual income of",
            "the family from all sources is Rs. 1,80,000/-",
            "Date of Issue : 14/03/2026",
          ]);
          return api.verifyDocuments({ schemeId: "nsp-post-matric-sc", profile: { name: "Ravi Kumar" }, files: [{ docType: "income_certificate", file: f }] });
        });
        const d = r.documents[0];
        assert.equal(r.schemeId, "nsp-post-matric-sc");
        assert.ok(r.disclaimer);
        assert.equal(d.extracted.annual_income, 180000, JSON.stringify(d));
        assert.equal(d.checks.find((c) => c.id === "income_limit").status, "pass");
        assert.equal(d.checks.find((c) => c.id === "name_match").status, "pass");
        return `overall=${r.overall}; ${d.checks.map((c) => c.id + ":" + c.status).join(", ")}`;
      });
    }
    if (errors.length) results.push(["FAIL", "page errors", errors.join(" | "), 0]);
  } finally {
    if (browser) await browser.close();
    server.kill();
    fs.rmSync(site, { recursive: true, force: true });
  }
  for (const [s, n, info, ms] of results) console.log(`${s.padEnd(9)} ${n} (${ms} ms)${info ? "\n          " + info : ""}`);
  const failed = results.filter((r) => r[0] === "FAIL").length;
  console.log(`\n${results.length - failed} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
