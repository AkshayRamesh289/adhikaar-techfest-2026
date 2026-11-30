// Adhikaar — app shell: router, views, rendering, event wiring. Owned by UI agent.
// Consumes the module API in CONTRACT.md §7. Modules are imported dynamically so one
// failing module degrades a single feature instead of blanking the whole site.

import { t, getLang, setLang, pick, pickAlt } from "./i18n.js";

/* ------------------------------------------------------------------ modules */
const M = { config: null, data: null, questions: null, engine: null, api: null, reducer: null };
const MOD_PATHS = {
  config: "./config.js", data: "./data.js", questions: "./questions.js",
  engine: "./engine.js", api: "./api.js", reducer: "./reducer.js",
};
async function loadModules() {
  await Promise.all(Object.entries(MOD_PATHS).map(async ([k, p]) => {
    try { M[k] = await import(p); }
    catch (e) { M[k] = null; console.warn(`[adhikaar] module ${p} failed to load`, e); }
  }));
}

/* ------------------------------------------------------------------ storage */
const KEYS = {
  profile: "adhikaar.profile", results: "adhikaar.results", theme: "adhikaar.theme",
  docs: "adhikaar.docs", demoDismissed: "adhikaar.demoDismissed",
};
const store = {
  get(k, fb = null) {
    try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (_) { return fb; }
  },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} },
};

/* ------------------------------------------------------------------ state */
const S = {
  profile: store.get(KEYS.profile, {}) || {},
  results: store.get(KEYS.results, null),        // { items, at, source }
  haveDocs: store.get(KEYS.docs, {}) || {},
  wiz: { current: null, history: [], dir: "fwd" },
  resFilter: { type: "all", cat: "all" },
  verify: { schemeId: null, files: {}, urls: {}, name: null, result: null, busy: false },
  red: { examId: null, slots: [], busy: false, done: false, filter: "" },
  mainView: null,
};

/* ------------------------------------------------------------------ utils */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isHi = () => getLang() === "hi";
const reducedMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
const isDesktop = () => window.matchMedia && matchMedia("(min-width: 960px)").matches;
const coarse = () => window.matchMedia && matchMedia("(pointer: coarse)").matches;
const inr = (n) => "₹" + new Intl.NumberFormat("en-IN").format(Math.round(Number(n)));

function lakhWords(n) {
  n = Number(n);
  if (!isFinite(n) || n <= 0) return "";
  const trim = (x) => x.toFixed(2).replace(/\.?0+$/, "");
  if (n >= 1e7) return `${trim(n / 1e7)} ${isHi() ? "करोड़" : "crore"}`;
  if (n >= 1e5) return `${trim(n / 1e5)} ${isHi() ? "लाख" : "lakh"}`;
  if (n >= 1e3) return `${trim(n / 1e3)} ${isHi() ? "हज़ार" : "thousand"}`;
  return String(n);
}
function fmtBytes(n) {
  if (M.reducer && M.reducer.formatBytes) { try { return M.reducer.formatBytes(n); } catch (_) {} }
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function humanize(s) { return String(s || "").replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()); }

function announce(msg) {
  const a = $("#announcer"); if (!a) return;
  a.textContent = ""; setTimeout(() => { a.textContent = msg; }, 30);
}
function toast(msg, kind = "info", ms = 4500) {
  const box = $("#toasts"); if (!box) return;
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.innerHTML = `<span class="toast-ic">${icon(kind === "error" ? "alert" : kind === "success" ? "check" : "info")}</span><span class="toast-msg">${esc(msg)}</span><button type="button" class="toast-x" aria-label="${esc(t("common.dismiss"))}">${icon("x")}</button>`;
  const kill = () => { el.classList.add("out"); setTimeout(() => el.remove(), 250); };
  el.querySelector(".toast-x").addEventListener("click", kill);
  box.appendChild(el);
  setTimeout(kill, ms);
}
function demoMode() {
  try { if (M.api && M.api.isDemoMode) return !!M.api.isDemoMode(); } catch (_) {}
  return !(M.config && M.config.CONFIG && M.config.CONFIG.API_BASE);
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
}

/* ------------------------------------------------------------------ icons (lucide-style, inline) */
const ICONS = {
  search: '<circle cx="11" cy="11" r="7.5"/><path d="m20.5 20.5-4.2-4.2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  arrowR: '<path d="M5 12h14M13 5l7 7-7 7"/>',
  arrowL: '<path d="M19 12H5M11 19l-7-7 7-7"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  ext: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  fileCheck: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9 15 2 2 4-4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
  lang: '<path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>',
  cap: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/><path d="M22 10v6"/>',
  sprout: '<path d="M7 20h10M12 20v-8"/><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 10c0-3.5 2.5-6 7-6 0 4-3 6-7 6z"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  family: '<circle cx="8" cy="6" r="2.6"/><circle cx="16.5" cy="9" r="2"/><path d="M3.5 21v-5a4.5 4.5 0 0 1 9 0v5M13 21v-3.5a3.5 3.5 0 0 1 7 0V21"/>',
  woman: '<circle cx="12" cy="5" r="3"/><path d="M12 9c-2 0-3 1.2-3.5 3L6.5 17h11l-2-5C15 10.2 14 9 12 9zM10 17v4.5M14 17v4.5"/>',
  senior: '<circle cx="10" cy="4" r="2.2"/><path d="M10 7.5v6l-2.5 7.5M10 13.5l3 7.5M7 10.5l3-2.5 3 2.5M17 11v10.5M17 11a1.8 1.8 0 0 0-3.5 0"/>',
  access: '<circle cx="16" cy="4" r="1.6"/><path d="m18 19 1-7-6 1M5 8l3-3 5.5 3-2.36 3.5M4.24 14.5a5 5 0 0 0 6.88 6M13.76 17.5a5 5 0 0 0-6.88-6"/>',
  pillar: '<path d="M3 21h18M5 18v-7M9.5 18v-7M14.5 18v-7M19 18v-7M12 3l9 5H3z"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M12 11h4M12 16h4M8 11h.01M8 16h.01"/>',
  shrink: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3z"/><path d="M12 9v4M12 17h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/>',
  chevR: '<path d="m9 18 6-6-6-6"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3c6.67 0 6.67-10 0-10"/>',
  eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/>',
  userX: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m17 8 5 5M22 8l-5 5"/>',
  sparkle: '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/><path d="M19 17v4M17 19h4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  pen: '<path d="M3 21c3-1 5-4 7-4s2 3 4 3 3-2 7-3"/><path d="m14.5 4.5 5 5L11 18H6v-5z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
};
function icon(name, cls = "") {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.info}</svg>`;
}
const CAT_ICON = {
  agriculture: "sprout", education: "cap", health: "heart", housing: "home", women: "woman",
  pension: "senior", employment: "briefcase", business: "rupee", disability: "access",
  social_welfare: "users", exam: "clipboard",
};
const DOC_ICON = { photo: "image", signature: "pen", aadhaar: "user", bank_passbook: "building", marksheet: "cap", land_record: "sprout" };

/* ------------------------------------------------------------------ data helpers */
function statesList() { return (M.questions && M.questions.STATES) || []; }
function stateName(code) {
  if (!code) return "";
  const s = statesList().find((x) => x.code === code);
  if (!s) return code;
  return isHi() && s.name_hi ? s.name_hi : s.name;
}
function levelLabel(r) { return r.level === "state" ? (stateName(r.state) || humanize(r.state)) : t("level.central"); }
function catLabel(c) { const k = `cat.${c}`; const v = t(k); return v === k ? humanize(c) : v; }
function typeLabel(ty) { const k = `type.${ty}`; const v = t(k); return v === k ? humanize(ty) : v; }
function docLabel(type) {
  try { if (M.data && M.data.docTypeLabel) { const l = M.data.docTypeLabel(type, getLang()); if (l) return l; } } catch (_) {}
  return humanize(type);
}
let DOC_TYPES = null;
async function ensureDocTypes() {
  if (DOC_TYPES) return DOC_TYPES;
  try { DOC_TYPES = (M.data && (await M.data.loadDocTypes())) || []; } catch (e) { console.warn(e); DOC_TYPES = []; }
  return DOC_TYPES;
}
function docMeta(type) { return (DOC_TYPES || []).find((d) => d.type === type) || null; }

async function getSchemes() {
  if (!M.data) throw new Error("data module missing");
  return await M.data.loadSchemes();
}
function normalizeResults(r) {
  if (Array.isArray(r)) return r;
  if (r && Array.isArray(r.results)) return r.results;
  if (r && Array.isArray(r.items)) return r.items;
  return [];
}
/** Find scheme + result for an id. Result comes from stored results, else computed locally. */
async function getSchemeWithResult(id) {
  let result = (S.results && S.results.items || []).find((x) => x.id === id) || null;
  let scheme = null;
  try { scheme = (await getSchemes()).find((x) => x.id === id) || null; } catch (e) { console.warn(e); }
  if (!result && scheme && M.engine && M.engine.evaluateScheme) {
    try { result = M.engine.evaluateScheme(scheme, S.profile || {}); } catch (e) { console.warn(e); }
  }
  if (!scheme && !result) return null;
  return { ...(scheme || {}), ...(result || {}), status: result ? result.status : null, reasons: result?.reasons || [], failed: result?.failed || [], unknown: result?.unknown || [] };
}

/* ------------------------------------------------------------------ chrome */
const NAV = [
  { route: "", key: "nav.home", short: "nav.home", ic: "home", group: "services" },
  { route: "documents", key: "nav.docs", short: "nav.docs_short", ic: "fileCheck", group: "services" },
  { route: "precheck", key: "nav.precheck", short: "nav.precheck_short", ic: "shield", group: "services" },
  { route: "check", key: "nav.check", short: "nav.check_short", ic: "search", group: "services" },
  { route: "results", key: "nav.results", short: "nav.results_short", ic: "fileCheck", needResults: true, group: "services" },
  { route: "reducer", key: "nav.reducer", short: "nav.reducer_short", ic: "shrink", group: "services" },
  { route: "about", key: "nav.about", short: "nav.about", ic: "info", group: "info" },
  { route: "about#privacy", key: "footer.privacy", short: "footer.privacy", ic: "shield", group: "info", noActive: true },
];
function activeRoute(view) {
  if (view === "verify") return "documents";
  if (view === "scheme") return "results";
  return view;
}
function renderChrome() {
  const view = parseHash().parts[0] || "";
  const act = activeRoute(view);
  const hasRes = !!(S.results && S.results.items);
  const top = $("#top-nav");
  top.setAttribute("aria-label", t("nav.main"));
  const navLink = (n) => {
    const on = !n.noActive && act === n.route;
    return `<a href="#/${n.route}" class="side-link${on ? " active" : ""}"${on ? ' aria-current="page"' : ""}>${icon(n.ic)}<span>${esc(t(n.key))}</span></a>`;
  };
  const group = (g, label) => `<p class="side-label">${esc(t(label))}</p>` +
    NAV.filter((n) => n.group === g && (!n.needResults || hasRes)).map(navLink).join("");
  top.innerHTML = group("services", "side.services") + group("info", "side.info") +
    `<p class="side-label">${esc(t("footer.col_sources"))}</p>` +
    [["https://www.myscheme.gov.in/", "myScheme"], ["https://scholarships.gov.in/", "NSP"], ["https://www.tnesevai.tn.gov.in/", "TN e-Sevai"]]
      .map(([h, l]) => `<a href="${h}" class="side-link" target="_blank" rel="noopener">${icon("ext")}<span>${esc(l)}</span></a>`).join("");
  $("#side-title").textContent = t("side.title");
  $("#menu-btn").innerHTML = icon("menu");
  $("#menu-btn").setAttribute("aria-label", t("side.open"));
  $("#side-close").innerHTML = icon("x");
  $("#side-close").setAttribute("aria-label", t("side.close"));

  const lb = $("#lang-btn");
  lb.innerHTML = `<span>${esc(t("nav.lang"))}</span>`;
  lb.setAttribute("aria-label", t("nav.lang_label"));
  lb.setAttribute("lang", isHi() ? "en" : "hi");

  const dark = effectiveTheme() === "dark";
  const tb = $("#theme-btn");
  tb.innerHTML = icon(dark ? "sun" : "moon");
  tb.setAttribute("aria-label", t(dark ? "nav.theme_light" : "nav.theme_dark"));
  tb.title = t(dark ? "nav.theme_light" : "nav.theme_dark");

  $(".skip-link").textContent = t("skip");
  const ts = $("#text-size");
  ts.setAttribute("aria-label", t("util.text_size"));
  const curSize = document.documentElement.getAttribute("data-textsize") || "md";
  $$("button", ts).forEach((btn) => {
    btn.setAttribute("aria-label", t(`util.text_${btn.dataset.size}`));
    btn.title = t(`util.text_${btn.dataset.size}`);
    btn.setAttribute("aria-pressed", String(btn.dataset.size === curSize));
  });

  const banner = $("#demo-banner");
  if (demoMode() && !store.get(KEYS.demoDismissed, false)) {
    banner.hidden = false;
    banner.innerHTML = `<div class="wrap demo-inner"><span class="demo-dot" aria-hidden="true"></span><span>${esc(t("demo.banner"))}</span><button type="button" class="demo-x" aria-label="${esc(t("common.dismiss"))}">${icon("x")}</button></div>`;
    banner.querySelector(".demo-x").onclick = () => { store.set(KEYS.demoDismissed, true); banner.hidden = true; };
  } else banner.hidden = true;

  $("#site-footer").innerHTML = `
    <div class="wrap-dash footer-inner">
      <p class="footer-disclaimer">${icon("info")}<span>${esc(t("footer.disclaimer"))}</span></p>
      <p class="footer-made">${esc(t("footer.updated"))} · ${esc(t("footer.made"))}${demoMode() ? ` · <span class="pill pill-quiet">${esc(t("demo.short"))}</span>` : ""}</p>
    </div>`;
}
function setSideNav(open) {
  const side = $("#side-nav"), bd = $("#side-backdrop"), btn = $("#menu-btn");
  side.classList.toggle("open", open);
  bd.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("no-scroll", open && !isDesktop());
  if (open && !isDesktop()) { const first = side.querySelector(".side-close"); if (first) first.focus(); }
}
function setTextSize(size) {
  const root = document.documentElement;
  root.setAttribute("data-textsize", size === "sm" || size === "lg" ? size : "md");
  try { localStorage.setItem("adhikaar.textsize", size); } catch (_) {}
  renderChrome();
}

/* ------------------------------------------------------------------ theme + lang */
function effectiveTheme() {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem(KEYS.theme, next); } catch (_) {}
  renderChrome();
}
function toggleLang() {
  setLang(isHi() ? "en" : "hi");
  renderChrome();
  S.mainView = null; // force re-render
  S.keepWizard = true; // a language switch must not restart the questionnaire
  router();
}

/* ------------------------------------------------------------------ router */
function parseHash() {
  const raw = (location.hash || "#/").replace(/^#/, "") || "/";
  const [path, qs] = raw.split("#")[0].split("?");
  const parts = path.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (_) { return p; } });
  return { parts, query: new URLSearchParams(qs || "") };
}
const TITLES = { "": null, check: "wiz.title", results: "res.title", reducer: "red.title", about: "about.title", verify: "ver.title", documents: "docs.title", precheck: "dos.title" };

async function router() {
  const { parts, query } = parseHash();
  const view = parts[0] || "";
  const main = $("#main");
  renderChrome();

  // Desktop: scheme detail opens as a drawer over the results list.
  if (view === "scheme" && isDesktop() && S.results && S.results.items) {
    if (S.mainView !== "results") { await safeRender(() => viewResults(main), main); S.mainView = "results"; window.scrollTo(0, 0); }
    await openDrawer(parts[1] || "");
    return;
  }
  const hadDrawer = closeDrawer(false);
  if (view === "results" && hadDrawer && S.mainView === "results") return; // keep list + scroll

  const prev = S.mainView;
  S.mainView = view;
  document.title = TITLES[view] ? `${t(TITLES[view])} · Adhikaar` : "Adhikaar — " + t("app.tagline");
  await safeRender(async () => {
    switch (view) {
      case "": return viewHome(main);
      case "check": return viewCheck(main, query, prev !== "check");
      case "results": return viewResults(main);
      case "scheme": return viewScheme(main, parts[1] || "");
      case "documents": return viewDocuments(main);
      case "precheck": { const m = await import("./dossier.js"); return m.renderDossier(main, { t, icon, esc, toast, announce }); }
      case "verify": return viewVerify(main, parts[1] || "", query);
      case "reducer": return viewReducer(main, query);
      case "about": return viewAbout(main);
      default: return viewNotFound(main);
    }
  }, main);
  if (view !== "check" || prev !== "check") {
    if (!(view === "about" && location.hash.includes("#privacy"))) window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
}
async function safeRender(fn, main) {
  try { await fn(); }
  catch (e) {
    console.error(e);
    main.innerHTML = errorState(t("common.error"));
  }
}
function errorState(msg, retry = true) {
  return `<section class="wrap page-pad"><div class="empty">
    <div class="empty-ic warn">${icon("alert")}</div>
    <h1 class="h2">${esc(msg)}</h1>
    <div class="btn-row center">${retry ? `<button class="btn btn-primary" type="button" onclick="location.reload()">${icon("refresh")}${esc(t("common.retry"))}</button>` : ""}<a class="btn btn-ghost" href="#/">${esc(t("common.home"))}</a></div>
  </div></section>`;
}
function loadingState(msg = t("common.loading")) {
  return `<section class="wrap page-pad"><div class="loading-block" role="status"><div class="spinner" aria-hidden="true"></div><p>${esc(msg)}</p></div></section>`;
}

/* ================================================================== HOME */
async function viewHome(main) {
  const who = [
    ["sprout", "who.farmers"], ["cap", "who.students"], ["family", "who.parents"],
    ["woman", "who.women"], ["senior", "who.seniors"], ["access", "who.pwd"],
  ];
  const trust = [["userX", "trust1"], ["clock", "trust2"], ["eyeOff", "trust3"], ["phone", "trust4"]];
  const hasRes = S.results && S.results.items && S.results.items.length;

  main.innerHTML = `
  <div class="wrap-dash dash">
    <h1 class="dash-h1">${esc(t("home.hello"))}</h1>
    <p class="dash-sub">${esc(t("app.tagline"))}</p>

    <a class="dcard dcard-amber" href="#/documents">
      <span class="dtile dtile-amber">${icon("fileCheck")}</span>
      <span class="dcard-txt"><b>${esc(t("home.card_docs"))}</b><span>${esc(t("home.card_docs_sub"))}</span></span>
      <span class="dcard-go">${icon("arrowR")}</span>
    </a>
    <a class="dcard" href="#/check">
      <span class="dtile">${icon("search")}</span>
      <span class="dcard-txt"><b>${esc(t("home.cta"))}</b><span id="cta-sub">${esc(t("home.cta_time"))}</span></span>
      <span class="dcard-go">${icon("arrowR")}</span>
    </a>
    ${hasRes ? `<a class="dcard" href="#/results">
      <span class="dtile">${icon("fileCheck")}</span>
      <span class="dcard-txt"><b>${esc(t("home.card_results", { n: S.results.items.length }))}</b><span>${esc(t("home.card_results_sub"))}</span></span>
      <span class="dcard-go">${icon("arrowR")}</span>
    </a>` : ""}
    <div class="dcard dcard-lilac">
      <span class="dtile-plain">${icon("shield")}</span>
      <span class="dcard-txt"><b>${esc(t("home.trust_title"))}</b><span>${esc(t("home.card_trust_sub"))}</span></span>
    </div>

    <section class="panel" aria-labelledby="feat-h">
      <div class="panel-head">
        <span class="dtile">${icon("layers")}</span>
        <div><h2 id="feat-h" class="panel-label">${esc(t("home.services_title"))}</h2><p class="panel-sub">${esc(t("home.services_sub"))}</p></div>
      </div>
      <div class="panel-body svc-list">
        ${featureCard("fileCheck", "f2", "#/precheck", "c2")}
        ${featureCard("search", "f1", "#/check", "c1")}
        ${featureCard("shrink", "f3", "#/reducer", "c3")}
      </div>
    </section>

    <section class="panel" aria-label="Adhikaar at a glance">
      <div class="panel-body stats-row">
        <div class="stat"><b id="stat-schemes">—</b><span>${esc(t("home.stat_schemes"))}</span></div>
        <div class="stat"><b id="stat-exams">—</b><span>${esc(t("home.stat_exams"))}</span></div>
        <div class="stat"><b>2</b><span>${esc(t("home.stat_lang"))}</span></div>
        <div class="stat"><b>0</b><span>${esc(t("home.stat_login"))}</span></div>
      </div>
    </section>

    <section class="panel" aria-labelledby="how-h">
      <div class="panel-head">
        <span class="dtile">${icon("clipboard")}</span>
        <div><h2 id="how-h" class="panel-label">${esc(t("home.how_title"))}</h2></div>
      </div>
      <ol class="panel-body steps">
        ${[1, 2, 3].map((i) => `<li><span class="step-n" aria-hidden="true">${i}</span><div><h3>${esc(t(`home.how${i}_t`))}</h3><p>${esc(t(`home.how${i}_b`))}</p></div></li>`).join("")}
      </ol>
    </section>

    <section class="panel" aria-labelledby="who-h">
      <div class="panel-head">
        <span class="dtile">${icon("users")}</span>
        <div><h2 id="who-h" class="panel-label">${esc(t("home.who_title"))}</h2><p class="panel-sub">${esc(t("home.who_sub"))}</p></div>
      </div>
      <ul class="panel-body who-list">
        ${who.map(([ic, k]) => `<li><span class="who-ic">${icon(ic)}</span><div><h3>${esc(t(k))}</h3><p>${esc(t(k + "_b"))}</p></div></li>`).join("")}
      </ul>
    </section>

    <section class="panel" aria-labelledby="trust-h">
      <div class="panel-head">
        <span class="dtile">${icon("lock")}</span>
        <div><h2 id="trust-h" class="panel-label">${esc(t("home.trust_title"))}</h2><p class="panel-sub">${esc(t("home.trust_sub"))}</p></div>
      </div>
      <ul class="panel-body trust-rows">
        ${trust.map(([ic, k]) => `<li><span class="who-ic">${icon(ic)}</span><div><h3>${esc(t(`home.${k}_t`))}</h3><p>${esc(t(`home.${k}_b`))}</p></div></li>`).join("")}
      </ul>
    </section>
  </div>`;

  // Live counts from data
  (async () => {
    try {
      const s = await getSchemes();
      const n = s.length + (s.length >= 10 ? "+" : "");
      const el = $("#stat-schemes"); if (el) el.textContent = n;
      const sub = $("#cta-sub"); if (sub) sub.textContent = t("home.card_cta_sub", { n: s.length });
    } catch (_) {}
    try { const ex = (M.data && (await M.data.loadExams())) || []; const n = ex.filter((e) => e.id !== "custom").length; const el = $("#stat-exams"); if (el) el.textContent = n; } catch (_) {}
  })();
}
function featureCard(ic, k, href, cls) {
  return `<a class="svc ${cls}" href="${href}">
    <span class="svc-ic">${icon(ic)}</span>
    <span class="svc-txt"><b>${esc(t(`home.${k}_title`))}</b><span>${esc(t(`home.${k}_body`))}</span></span>
    <span class="svc-go">${esc(t(`home.${k}_cta`))}${icon("arrowR")}</span>
  </a>`;
}
function heroMock() {
  const rows = [
    ["cap", "Post-Matric Scholarship", isHi() ? "फ़ीस + भत्ता" : "Full fee + monthly allowance", "ok"],
    ["sprout", "PM-KISAN Samman Nidhi", isHi() ? "₹6,000 प्रति वर्ष" : "₹6,000 a year", "ok"],
    ["heart", "Ayushman Bharat PM-JAY", isHi() ? "₹5 लाख स्वास्थ्य कवर" : "₹5 lakh health cover", "maybe"],
  ];
  return `<div class="mock">
    <div class="mock-card">
      <div class="mock-head">
        <span class="mock-eg">${esc(t("home.mock_eg"))}</span>
        <p>${esc(t("home.mock_title"))}</p>
        <p class="mock-num">14 <small>${esc(t("home.mock_benefits"))}</small></p>
        <div class="mock-bar"><i></i></div>
      </div>
      <ul class="mock-list">
        ${rows.map(([ic, n, b, s]) => `<li><span class="mock-ic">${icon(ic)}</span><div><b>${n}</b><span>${b}</span></div><span class="chip chip-${s === "ok" ? "ok" : "maybe"}">${esc(t(s === "ok" ? "status.eligible" : "status.maybe"))}</span></li>`).join("")}
      </ul>
    </div>
    <div class="mock-float f1">${icon("image")}<span><b>photo.jpg</b> 2.4 MB → 48 KB</span><span class="ok-dot">${icon("check")}</span></div>
    <div class="mock-float f2">${icon("fileCheck")}<span><b>${isHi() ? "आय प्रमाण पत्र" : "Income certificate"}</b> ${isHi() ? "मान्य" : "valid"}</span><span class="ok-dot">${icon("check")}</span></div>
  </div>`;
}

/* ================================================================== CHECK (wizard) */
function allQuestions() { return (M.questions && M.questions.QUESTIONS) || []; }
function visible() {
  try { return M.questions.visibleQuestions(S.profile) || []; }
  catch (e) { console.warn(e); return allQuestions().filter((q) => !q.showIf || q.showIf(S.profile)); }
}
function saveProfile() { store.set(KEYS.profile, S.profile); }

function normOptions(q) {
  let opts = q.options;
  if (q.type === "boolean" && (!opts || !opts.length)) {
    opts = [{ value: true, label: "Yes", label_hi: "हाँ" }, { value: false, label: "No", label_hi: "नहीं" }];
  }
  if (q.type === "select" && (!opts || !opts.length) && q.id === "state") opts = statesList();
  return (opts || []).map((o) => (typeof o === "object" && o !== null)
    ? { value: o.value !== undefined ? o.value : o.code, label: o.label ?? o.name ?? String(o.value ?? o.code), label_hi: o.label_hi ?? o.name_hi, help: o.help, help_hi: o.help_hi, icon: o.icon }
    : { value: o, label: String(o) });
}
function isEmpty(v) { return v === undefined || v === null || v === "" || (typeof v === "number" && isNaN(v)); }

async function viewCheck(main, query, entering = false) {
  if (!M.questions || !allQuestions().length) { main.innerHTML = errorState(t("wiz.unavailable")); return; }
  const keep = S.keepWizard; S.keepWizard = false;
  // Opening "Check eligibility" (from home, menu or anywhere else) always starts with empty answers.
  // Only "Edit answers" (?edit / ?q) keeps the previous ones.
  const freshStart = entering && !keep && !query.get("edit") && !query.get("q");
  if (query.get("restart") || freshStart) {
    S.results = null; store.del(KEYS.results);
    S.profile = {}; saveProfile(); S.wiz = { current: null, history: [], dir: "fwd" };
    history.replaceState(null, "", "#/check");
  } else if (query.get("edit") || query.get("q")) {
    const target = query.get("q");
    const vis = visible();
    S.wiz = { current: (target && vis.find((q) => q.id === target)) ? target : vis[0]?.id, history: [], dir: "fwd" };
    if (target && S.wiz.current === target) {
      // rebuild history so Back works naturally
      const idx = vis.findIndex((q) => q.id === target);
      S.wiz.history = vis.slice(0, idx).map((q) => q.id);
    }
    history.replaceState(null, "", "#/check");
  }
  const vis = visible();
  if (!S.wiz.current || !vis.find((q) => q.id === S.wiz.current)) { S.wiz.current = vis[0]?.id; S.wiz.history = []; }
  renderQuestion(main);
}

function inputFor(q, val) {
  const name = `q_${q.id}`;
  if (q.type === "choice" || q.type === "boolean") {
    const opts = normOptions(q);
    const many = opts.length > 4;
    return `<fieldset class="choices ${q.type === "boolean" ? "choices-bool" : ""} ${many ? "choices-many" : ""}">
      <legend class="sr-only">${esc(pick(q, "label"))}</legend>
      ${opts.map((o, i) => {
        const checked = !isEmpty(val) && o.value === val;
        const alt = pickAlt(o, "label");
        const help = pick(o, "help");
        return `<label class="choice">
          <input type="radio" name="${name}" value="${i}" ${checked ? "checked" : ""}>
          <span class="choice-box">
            ${q.type === "boolean" ? `<span class="choice-ic">${icon(o.value === true ? "check" : "x")}</span>` : `<span class="choice-radio" aria-hidden="true"></span>`}
            <span class="choice-txt"><span class="choice-label">${esc(pick(o, "label"))}</span>${alt ? `<span class="choice-alt">${esc(alt)}</span>` : ""}${help ? `<span class="choice-help">${esc(help)}</span>` : ""}</span>
          </span>
        </label>`;
      }).join("")}
    </fieldset>`;
  }
  if (q.type === "select") {
    const opts = normOptions(q);
    return `<div class="select-search">
      <label class="search-field">${icon("search")}<span class="sr-only">${esc(t("wiz.search_state"))}</span>
        <input type="search" id="opt-search" placeholder="${esc(q.id === "state" ? t("wiz.search_state") : t("red.search").replace(/exams?|परीक्षा/i, "").trim() || "Search…")}" autocomplete="off" enterkeyhint="go">
      </label>
      <fieldset class="opt-list" id="opt-list">
        <legend class="sr-only">${esc(pick(q, "label"))}</legend>
        ${opts.map((o, i) => `<label class="opt" data-text="${esc((o.label + " " + (o.label_hi || "") + " " + o.value).toLowerCase())}">
          <input type="radio" name="${name}" value="${i}" ${!isEmpty(val) && o.value === val ? "checked" : ""}>
          <span class="opt-box"><span class="opt-label">${esc(pick(o, "label"))}</span>${pickAlt(o, "label") ? `<span class="opt-alt">${esc(pickAlt(o, "label"))}</span>` : ""}<span class="opt-tick">${icon("check")}</span></span>
        </label>`).join("")}
        <p class="opt-empty" hidden>${esc(t("wiz.no_match"))}</p>
      </fieldset>
    </div>`;
  }
  if (q.type === "number") {
    const dec = (q.step && q.step < 1) || /percent|acre/i.test(q.id);
    const isMoney = /income|amount|salary/i.test(q.id);
    const unit = pick(q, "unit") || (/percent/.test(q.id) ? "%" : /acre/.test(q.id) ? (isHi() ? "एकड़" : "acres") : q.id === "age" ? (isHi() ? "वर्ष" : "years") : "");
    const shown = isEmpty(val) ? "" : (isMoney ? new Intl.NumberFormat("en-IN").format(val) : String(val));
    const quick = isMoney ? [100000, 200000, 250000, 300000, 600000, 800000] : null;
    return `<div class="num-field ${isMoney ? "money" : ""}">
      ${isMoney ? `<span class="num-pre" aria-hidden="true">₹</span>` : ""}
      <input type="text" id="num-input" class="num-input" inputmode="${dec ? "decimal" : "numeric"}" autocomplete="off" enterkeyhint="next"
        aria-describedby="num-help q-error" value="${esc(shown)}" placeholder="${esc(q.placeholder || (isMoney ? "1,80,000" : q.id === "age" ? "18" : "0"))}" aria-label="${esc(pick(q, "label"))}">
      ${unit ? `<span class="num-unit" aria-hidden="true">${esc(unit)}</span>` : ""}
    </div>
    <p class="num-help" id="num-help" aria-live="polite">${isMoney && !isEmpty(val) ? moneyHelp(val) : ""}</p>
    ${quick ? `<div class="quick"><span class="quick-l">${esc(t("wiz.income_quick"))}</span>${quick.map((n) => `<button type="button" class="qchip" data-v="${n}">${esc(lakhWords(n))}</button>`).join("")}</div>` : ""}`;
  }
  // text
  return `<div class="text-field"><input type="text" id="text-input" class="text-input" value="${esc(val ?? "")}" autocomplete="${q.id === "name" ? "name" : "off"}" enterkeyhint="next" aria-label="${esc(pick(q, "label"))}" placeholder="${esc(q.placeholder || "")}" aria-describedby="q-error"></div>`;
}
function moneyHelp(n) {
  n = Number(n);
  if (!isFinite(n) || n <= 0) return "";
  return `<b>${inr(n)}</b> = ${esc(lakhWords(n))}${isHi() ? "" : n >= 1e5 ? " rupees" : ""}`;
}
function parseNum(str) {
  const s = String(str || "").replace(/[₹,\s]/g, "").replace(/lakh|lac/i, "");
  if (!s) return null;
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}
function readAnswer(q, form) {
  if (q.type === "choice" || q.type === "boolean" || q.type === "select") {
    const r = form.querySelector(`input[name="q_${q.id}"]:checked`);
    if (!r) return undefined;
    return normOptions(q)[Number(r.value)]?.value;
  }
  if (q.type === "number") {
    const n = parseNum($("#num-input", form)?.value);
    return n === null ? undefined : n;
  }
  const v = ($("#text-input", form)?.value || "").trim();
  return v || undefined;
}

function renderQuestion(main) {
  const vis = visible();
  const q = vis.find((x) => x.id === S.wiz.current);
  if (!q) { finishWizard(main); return; }
  const idx = vis.indexOf(q);
  const total = vis.length;
  const pct = Math.max(4, Math.round((idx / total) * 100));
  const val = S.profile[q.id];
  const alt = pickAlt(q, "label");
  const help = pick(q, "help");
  const last = idx === total - 1;
  main.innerHTML = `
  <section class="wizard">
    <div class="wiz-bg" aria-hidden="true"></div>
    <div class="wrap-narrow">
      <div class="wiz-head">
        <div class="wiz-meta"><span class="wiz-count">${esc(t("wiz.progress", { i: idx + 1, n: total }))}</span>
          <a href="#/check?restart=1" class="link-quiet">${icon("refresh")}${esc(t("wiz.start_over"))}</a></div>
        <div class="progress" role="progressbar" aria-label="${esc(t("wiz.title"))}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${idx}" aria-valuetext="${esc(t("wiz.progress", { i: idx + 1, n: total }))}"><span style="width:${pct}%"></span></div>
      </div>
      <form class="q-card anim-${S.wiz.dir}" id="qform" novalidate>
        <h1 class="q-title" id="q-title" tabindex="-1">${esc(pick(q, "label"))}</h1>
        ${alt ? `<p class="q-alt" lang="${isHi() ? "en" : "hi"}">${esc(alt)}</p>` : ""}
        ${help ? `<p class="q-help">${icon("info")}<span>${esc(help)}</span></p>` : ""}
        <div class="q-body">${inputFor(q, val)}</div>
        <p class="q-error" id="q-error" role="alert"></p>
        <div class="wiz-actions">
          <button type="button" class="btn btn-ghost" id="q-back" ${idx === 0 && !S.wiz.history.length ? "disabled" : ""}>${icon("arrowL")}<span>${esc(t("wiz.back"))}</span></button>
          <button type="button" class="btn btn-quiet" id="q-skip">${esc(t("wiz.skip"))}</button>
          <button type="submit" class="btn btn-primary" id="q-next"><span>${esc(t(last ? "wiz.finish" : "wiz.next"))}</span>${icon("arrowR")}</button>
        </div>
        <p class="wiz-hint">${esc(t("wiz.skip_hint"))}<span class="kbd-hint"> · ${esc(t("wiz.enter_hint"))}</span></p>
      </form>
    </div>
  </section>`;

  const form = $("#qform");
  const err = $("#q-error");
  const showErr = (m) => { err.textContent = m; form.classList.remove("shake"); void form.offsetWidth; form.classList.add("shake"); };

  const submit = () => {
    const v = readAnswer(q, form);
    if (q.type === "number") {
      if (Number.isNaN(v)) { showErr(t("wiz.err_number")); $("#num-input").setAttribute("aria-invalid", "true"); return; }
      if (v !== undefined) {
        const min = q.min ?? -Infinity, max = q.max ?? Infinity;
        if (v < min || v > max) { showErr(t("wiz.err_range", { min: q.min ?? 0, max: q.max ?? "∞" })); $("#num-input").setAttribute("aria-invalid", "true"); return; }
      }
    }
    if (isEmpty(v)) {
      if (q.required === false || q.type === "text") { delete S.profile[q.id]; saveProfile(); advance(main, q); return; }
      showErr(t("wiz.err_pick")); return;
    }
    S.profile[q.id] = v; saveProfile();
    advance(main, q);
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
  $("#q-skip").addEventListener("click", () => { delete S.profile[q.id]; saveProfile(); advance(main, q); });
  $("#q-back").addEventListener("click", () => goBack(main));
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && e.target.tagName !== "BUTTON" && e.target.tagName !== "A") {
      e.preventDefault();
      if (q.type === "select" && e.target.id === "opt-search") {
        const checked = form.querySelector("input[type=radio]:checked");
        const firstVis = $$(".opt:not([hidden]) input", form)[0];
        if (!checked && firstVis) firstVis.checked = true;
      }
      submit();
    }
  });

  // Choice cards: auto-advance on pointer pick (keyboard users press Enter).
  if (q.type === "choice" || q.type === "boolean") {
    $$(".choice", form).forEach((lab) => lab.addEventListener("click", (e) => {
      if (e.detail === 0) return; // keyboard-triggered click
      setTimeout(() => { if (form.isConnected) submit(); }, reducedMotion() ? 0 : 220);
    }));
  }
  if (q.type === "select") {
    const search = $("#opt-search");
    const filter = () => {
      const term = search.value.trim().toLowerCase();
      let shown = 0;
      $$(".opt", form).forEach((o) => { const hit = !term || o.dataset.text.includes(term); o.hidden = !hit; if (hit) shown++; });
      $(".opt-empty", form).hidden = shown > 0;
    };
    search.addEventListener("input", filter);
    $$(".opt input", form).forEach((r) => r.addEventListener("change", () => { err.textContent = ""; }));
    $$(".opt", form).forEach((lab) => lab.addEventListener("click", (e) => {
      if (e.detail === 0) return;
      setTimeout(() => { if (form.isConnected) submit(); }, reducedMotion() ? 0 : 220);
    }));
    const checked = form.querySelector(".opt input:checked");
    if (checked) setTimeout(() => checked.closest(".opt").scrollIntoView({ block: "nearest" }), 0);
  }
  if (q.type === "number") {
    const inp = $("#num-input");
    const isMoney = /income|amount|salary/i.test(q.id);
    inp.addEventListener("input", () => {
      inp.removeAttribute("aria-invalid"); err.textContent = "";
      if (isMoney) {
        const n = parseNum(inp.value);
        $("#num-help").innerHTML = n && !isNaN(n) ? moneyHelp(n) : "";
        // live Indian digit grouping
        if (n && !isNaN(n) && /^[\d,]+$/.test(inp.value)) {
          const f = new Intl.NumberFormat("en-IN").format(n);
          if (f !== inp.value) { inp.value = f; inp.setSelectionRange(f.length, f.length); }
        }
      }
    });
    $$(".qchip", form).forEach((b) => b.addEventListener("click", () => {
      const n = Number(b.dataset.v);
      inp.value = new Intl.NumberFormat("en-IN").format(n);
      $("#num-help").innerHTML = moneyHelp(n);
      $$(".qchip", form).forEach((x) => x.classList.toggle("on", x === b));
      inp.focus();
    }));
  }
  // focus management
  const focusEl = q.type === "number" ? $("#num-input") : q.type === "text" ? $("#text-input") : q.type === "select" ? (coarse() ? $("#q-title") : $("#opt-search")) : $("#q-title");
  try { focusEl.focus({ preventScroll: true }); } catch (_) {}
  if (window.scrollY > 120) window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
}

function advance(main, q) {
  const order = allQuestions().map((x) => x.id);
  const myIdx = order.indexOf(q.id);
  const vis = visible();
  const next = vis.find((x) => order.indexOf(x.id) > myIdx);
  S.wiz.history.push(q.id);
  S.wiz.dir = "fwd";
  if (!next) { S.wiz.current = null; finishWizard(main); return; }
  S.wiz.current = next.id;
  renderQuestion(main);
}
function goBack(main) {
  const vis = visible().map((q) => q.id);
  let prev;
  while (S.wiz.history.length) { const p = S.wiz.history.pop(); if (vis.includes(p)) { prev = p; break; } }
  if (!prev) return;
  S.wiz.current = prev; S.wiz.dir = "back";
  renderQuestion(main);
}

async function finishWizard(main) {
  // Drop answers to questions that are no longer shown (e.g. changed is_student).
  const visIds = new Set(visible().map((q) => q.id));
  for (const q of allQuestions()) if (!visIds.has(q.id) && q.id in S.profile) delete S.profile[q.id];
  saveProfile();
  S.wiz = { current: null, history: [], dir: "fwd" };

  const steps = ["wiz.loading_1", "wiz.loading_2", "wiz.loading_3", "wiz.loading_4"];
  main.innerHTML = `<section class="wrap-narrow page-pad"><div class="finding" role="status" aria-live="polite">
    <div class="chakra" aria-hidden="true"><img src="assets/motif.svg" alt=""></div>
    <h1 class="h2">${esc(t("wiz.loading_t"))}</h1>
    <ul class="finding-steps">${steps.map((k, i) => `<li data-i="${i}"><span class="fs-dot">${icon("check")}</span>${esc(t(k))}</li>`).join("")}</ul>
  </div></section>`;
  window.scrollTo(0, 0);
  let i = 0;
  const tick = () => { const li = $(`.finding-steps li[data-i="${i}"]`); if (li) li.classList.add("done"); i++; const n = $(`.finding-steps li[data-i="${i}"]`); if (n) n.classList.add("doing"); };
  $(`.finding-steps li[data-i="0"]`)?.classList.add("doing");
  const timer = setInterval(tick, reducedMotion() ? 150 : 380);
  try {
    if (!M.api) throw new Error("api module missing");
    const [res] = await Promise.all([M.api.checkEligibility({ ...S.profile }), sleep(reducedMotion() ? 300 : 1550)]);
    const items = normalizeResults(res);
    S.results = { items, at: Date.now(), source: res && res.source === "api" ? "live" : "local" };
    store.set(KEYS.results, S.results);
    S.resFilter = { type: "all", cat: "all" };
    clearInterval(timer);
    location.hash = "#/results";
  } catch (e) {
    clearInterval(timer);
    console.error(e);
    // Last-resort local evaluation.
    try {
      const items = M.engine.evaluateAll(await getSchemes(), S.profile);
      S.results = { items, at: Date.now(), source: "local" };
      store.set(KEYS.results, S.results);
      location.hash = "#/results";
    } catch (e2) {
      console.error(e2);
      toast(t("common.error"), "error");
      main.innerHTML = errorState(t("common.offline_data"));
    }
  }
}

/* ================================================================== RESULTS */
function profileSummary() {
  const chips = [];
  const p = S.profile || {};
  for (const q of allQuestions()) {
    if (chips.length >= 7) break;
    const v = p[q.id];
    if (isEmpty(v) || q.id === "name") continue;
    let label = "";
    if (q.type === "number") {
      if (/income/.test(q.id)) label = `${inr(v)}/${isHi() ? "वर्ष" : "yr"}`;
      else if (q.id === "age") label = `${v} ${isHi() ? "वर्ष" : "yrs"}`;
      else if (/percent/.test(q.id)) label = `${v}%`;
      else if (/acre/.test(q.id)) label = `${v} ${isHi() ? "एकड़" : "acres"}`;
      else continue;
    } else if (q.type === "boolean") {
      if (v !== true) continue;
      label = pick(q, "short") || ({ is_student: isHi() ? "छात्र" : "Student", minority: isHi() ? "अल्पसंख्यक" : "Minority", disability: isHi() ? "दिव्यांग" : "PwD", bpl: "BPL" }[q.id]) || "";
      if (!label) continue;
    } else if (q.type === "select" && q.id === "state") {
      label = stateName(v);
    } else {
      const o = normOptions(q).find((x) => x.value === v);
      label = o ? pick(o, "label") : String(v);
    }
    if (label) chips.push(label);
  }
  return chips;
}
function statusChip(st) {
  const cls = st === "eligible" ? "ok" : st === "maybe" ? "maybe" : "no";
  const ic = st === "eligible" ? "check" : st === "maybe" ? "help" : "x";
  return `<span class="chip chip-${cls}">${icon(ic)}${esc(t(`status.${st || "maybe"}`))}</span>`;
}
function levelBadge(r) {
  return `<span class="badge badge-${r.level === "state" ? "state" : "central"}">${esc(levelLabel(r))}</span>`;
}
function resultCard(r) {
  const reasons = (r.reasons || []).slice(0, 2);
  const unk = (r.unknown || []).length;
  return `<article class="r-card r-${esc(r.status)}">
    <div class="r-top">
      <span class="r-ic cat-${esc(r.category)}">${icon(CAT_ICON[r.category] || "pillar")}</span>
      <div class="r-badges">${statusChip(r.status)}${levelBadge(r)}<span class="badge badge-type">${esc(typeLabel(r.type))}</span></div>
    </div>
    <h3 class="r-name"><a href="#/scheme/${encodeURIComponent(r.id)}" class="stretch">${esc(pick(r, "name"))}</a></h3>
    ${r.benefits ? `<p class="r-benefit">${icon(r.type === "exam" ? "calendar" : "rupee")}<span>${esc(r.benefits)}</span></p>` : ""}
    ${reasons.length ? `<ul class="r-reasons">${reasons.map((x) => `<li>${icon("check")}<span>${esc(x)}</span></li>`).join("")}</ul>` : ""}
    ${unk ? `<p class="r-unknown">${icon("help")}<span>${esc(unk === 1 ? t("res.confirm_one") : t("res.confirm", { n: unk }))}</span></p>` : ""}
    <div class="r-foot">
      ${r.deadline ? `<span class="r-deadline">${icon("clock")}${esc(r.deadline)}</span>` : "<span></span>"}
      <span class="r-view" aria-hidden="true">${esc(t("res.view"))}${icon("chevR")}</span>
    </div>
  </article>`;
}

async function viewResults(main) {
  if (!S.results || !Array.isArray(S.results.items)) {
    main.innerHTML = `<section class="wrap page-pad"><div class="empty">
      <div class="empty-ic">${icon("search")}</div>
      <h1 class="h2">${esc(t("res.none_t"))}</h1><p class="muted">${esc(t("res.none_b"))}</p>
      <div class="btn-row center"><a class="btn btn-accent btn-lg" href="#/check">${esc(t("home.cta"))}${icon("arrowR")}</a></div>
    </div></section>`;
    return;
  }
  const items = S.results.items;
  const nE = items.filter((r) => r.status === "eligible").length;
  const nM = items.length - nE;
  const chips = profileSummary();
  const title = items.length === 0 ? t("res.count_zero") : items.length === 1 ? t("res.count_one") : t("res.count", { n: items.length });
  const types = ["all", "scheme", "scholarship", "exam"];
  const tcount = (ty) => ty === "all" ? items.length : items.filter((r) => r.type === ty).length;

  main.innerHTML = `
  <section class="res-head">
    <div class="res-motif" aria-hidden="true"></div>
    <div class="wrap">
      <p class="eyebrow on-dark">${icon(S.results.source === "live" ? "cloud" : "phone")}${esc(t(S.results.source === "live" ? "res.source_live" : "res.source_local"))}</p>
      <h1 class="display-sm" id="res-title">${esc(title)}</h1>
      ${items.length ? `<p class="res-split"><span class="dot dot-ok"></span>${esc(t("res.split", { e: nE, m: nM }))}</p>` : ""}
      ${chips.length ? `<div class="profile-chips" aria-label="${esc(t("res.based_on"))}"><span class="pc-l">${esc(t("res.based_on"))}:</span>${chips.map((c) => `<span class="pchip">${esc(c)}</span>`).join("")}</div>` : ""}
      <div class="btn-row"><a class="btn btn-light btn-sm" href="#/check?edit=1">${icon("edit")}${esc(t("res.edit"))}</a><a class="btn btn-onDark btn-sm" href="#/check?restart=1">${icon("refresh")}${esc(t("wiz.start_over"))}</a></div>
    </div>
  </section>
  ${items.length ? `
  <section class="wrap res-filters" aria-label="${esc(t("res.filter_type"))}">
    <div class="tabs" role="group" aria-label="${esc(t("res.filter_type"))}">
      ${types.map((ty) => `<button type="button" class="tab" data-type="${ty}" aria-pressed="${S.resFilter.type === ty}" ${tcount(ty) === 0 && ty !== "all" ? "disabled" : ""}>${esc(t(`res.tab_${ty}`))}<span class="tab-n">${tcount(ty)}</span></button>`).join("")}
    </div>
    <div class="cat-chips" id="cat-chips" role="group" aria-label="${esc(t("res.filter_cat"))}"></div>
  </section>
  <section class="wrap res-body" id="res-list" aria-live="polite"></section>` : `
  <section class="wrap page-pad"><div class="empty">
    <div class="empty-ic warn">${icon("search")}</div>
    <h2 class="h2">${esc(t("res.empty_t"))}</h2><p class="muted">${esc(t("res.empty_b"))}</p>
    <div class="btn-row center"><a class="btn btn-primary" href="#/check?edit=1">${icon("edit")}${esc(t("res.edit"))}</a></div>
  </div></section>`}`;

  if (!items.length) return;
  $$(".tab", main).forEach((b) => b.addEventListener("click", () => {
    S.resFilter = { type: b.dataset.type, cat: "all" };
    $$(".tab", main).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderCats(); renderList();
  }));
  const renderCats = () => {
    const pool = items.filter((r) => S.resFilter.type === "all" || r.type === S.resFilter.type);
    const cats = [...new Set(pool.map((r) => r.category).filter(Boolean))];
    const box = $("#cat-chips");
    if (cats.length < 2) { box.innerHTML = ""; return; }
    box.innerHTML = [`<button type="button" class="cchip" data-cat="all" aria-pressed="${S.resFilter.cat === "all"}">${esc(t("res.all_cats"))}</button>`]
      .concat(cats.map((c) => `<button type="button" class="cchip" data-cat="${esc(c)}" aria-pressed="${S.resFilter.cat === c}">${icon(CAT_ICON[c] || "pillar")}${esc(catLabel(c))}</button>`)).join("");
    $$(".cchip", box).forEach((b) => b.addEventListener("click", () => {
      S.resFilter.cat = b.dataset.cat;
      $$(".cchip", box).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      renderList();
    }));
  };
  const renderList = () => {
    const f = S.resFilter;
    const list = items.filter((r) => (f.type === "all" || r.type === f.type) && (f.cat === "all" || r.category === f.cat));
    // Within each section keep the engine's order, but list exams after schemes/scholarships.
    const rank = (r) => (r.type === "exam" ? 1 : 0);
    const ordered = list.map((r, i) => [r, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    const el = ordered.filter((r) => r.status === "eligible");
    const mb = ordered.filter((r) => r.status !== "eligible");
    const box = $("#res-list");
    if (!list.length) { box.innerHTML = `<div class="empty small"><p class="muted">${esc(t("res.empty_filter"))}</p></div>`; return; }
    box.innerHTML = `
      ${el.length ? `<div class="res-sec"><div class="res-sec-head"><h2 class="h3"><span class="sec-dot ok"></span>${esc(t("res.sec_eligible"))} <span class="count">${el.length}</span></h2><p class="muted">${esc(t("res.sec_eligible_sub"))}</p></div>
        <div class="r-grid">${el.map(resultCard).join("")}</div></div>` : ""}
      ${mb.length ? `<div class="res-sec"><div class="res-sec-head"><h2 class="h3"><span class="sec-dot maybe"></span>${esc(t("res.sec_maybe"))} <span class="count">${mb.length}</span></h2><p class="muted">${esc(t("res.sec_maybe_sub"))} <a href="#/check?edit=1">${esc(t("det.answer_more"))}</a></p></div>
        <div class="r-grid">${mb.map(resultCard).join("")}</div></div>` : ""}`;
  };
  renderCats(); renderList();
}

/* ================================================================== SCHEME DETAIL */
function detailHTML(r, inDrawer) {
  const docs = r.documents || [];
  const have = S.haveDocs[r.id] || {};
  const isExam = r.type === "exam";
  const why = [
    ...(r.reasons || []).map((x) => ["ok", "check", x]),
    ...(r.failed || []).map((x) => ["no", "x", x]),
    ...(r.unknown || []).map((x) => ["maybe", "help", x]),
  ];
  const alt = pickAlt(r, "name");
  return `
    <div class="det-hero">
      <div class="det-badges">${r.status ? statusChip(r.status) : ""}${levelBadge(r)}<span class="badge badge-type">${icon(CAT_ICON[r.category] || "pillar")}${esc(typeLabel(r.type))} · ${esc(catLabel(r.category))}</span></div>
      <h1 class="det-title" id="det-title" tabindex="-1">${esc(pick(r, "name"))}</h1>
      ${alt ? `<p class="det-alt" lang="${isHi() ? "en" : "hi"}">${esc(alt)}</p>` : ""}
      ${r.ministry ? `<p class="det-ministry">${icon("building")}${esc(r.ministry)}</p>` : ""}
      ${r.summary ? `<p class="det-summary">${esc(r.summary)}</p>` : ""}
    </div>
    ${r.benefits ? `<div class="benefit-box"><span class="bb-ic">${icon(isExam ? "calendar" : "rupee")}</span><div><p class="bb-l">${esc(t("det.benefits"))}</p><p class="bb-v">${esc(r.benefits)}</p>${r.deadline ? `<p class="bb-d">${icon("clock")}${esc(t("det.deadline"))}: ${esc(r.deadline)}</p>` : ""}</div></div>` : ""}

    <div class="det-actions">
      ${r.apply_url ? `<a class="btn btn-accent btn-block" href="${esc(r.apply_url)}" target="_blank" rel="noopener noreferrer">${esc(t("det.apply"))}${icon("ext")}<span class="sr-only"> ${esc(t("det.new_tab"))}</span></a>` : ""}
      ${isExam && r.exam_spec_id ? `<a class="btn btn-primary btn-block" href="#/reducer?exam=${encodeURIComponent(r.exam_spec_id)}">${icon("shrink")}${esc(t("det.prepare"))}</a>` : ""}
      ${docs.length ? `<a class="btn btn-ghost btn-block" href="#/verify/${encodeURIComponent(r.id)}">${icon("fileCheck")}${esc(t("det.check_docs"))}</a>` : ""}
    </div>

    <section class="det-sec" aria-labelledby="why-h">
      <h2 class="h3" id="why-h">${esc(t("det.why"))}</h2>
      ${why.length ? `<ul class="why">${why.map(([c, ic, x]) => `<li class="why-${c}"><span class="why-ic">${icon(ic)}</span><span>${esc(x)}</span></li>`).join("")}</ul>` : `<p class="muted">${esc(t("det.why_empty"))}</p>`}
      ${(r.unknown || []).length ? `<p class="det-unknown">${esc(t("det.unknown_hint"))} <a href="#/check?edit=1">${esc(t("det.answer_more"))}${icon("chevR")}</a></p>` : ""}
    </section>

    ${(r.eligibility_text || []).length ? `<section class="det-sec" aria-labelledby="el-h">
      <h2 class="h3" id="el-h">${esc(t("det.eligibility"))}</h2>
      <ul class="bullets">${r.eligibility_text.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </section>` : ""}

    <section class="det-sec" aria-labelledby="doc-h">
      <h2 class="h3" id="doc-h">${esc(t("det.documents"))}</h2>
      ${docs.length ? `<ul class="doc-list">${docs.map((d) => `<li>
        <label class="doc-item">
          <input type="checkbox" data-doc="${esc(d.type)}" ${have[d.type] ? "checked" : ""}>
          <span class="doc-check" aria-hidden="true">${icon("check")}</span>
          <span class="doc-ic">${icon(DOC_ICON[d.type] || "file")}</span>
          <span class="doc-name">${esc(docLabel(d.type))}</span>
          <span class="badge ${d.required ? "badge-req" : "badge-opt"}">${esc(t(d.required ? "det.required" : "det.optional"))}</span>
        </label></li>`).join("")}</ul>
        <p class="tiny muted">${esc(t("det.have_hint"))}</p>` : `<p class="muted">${esc(t("det.docs_none"))}</p>`}
    </section>

    <div class="det-foot">
      <p class="note">${icon("shield")}<span>${esc(t("det.official_note"))}</span></p>
      ${r.source_url ? `<a class="link-src" href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${icon("link")}${esc(t("det.source"))}: ${esc(hostOf(r.source_url))}${icon("ext")}<span class="sr-only"> ${esc(t("det.new_tab"))}</span></a>` : ""}
    </div>`;
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (_) { return u; } }
function wireDetail(root, r) {
  $$("input[data-doc]", root).forEach((cb) => cb.addEventListener("change", () => {
    S.haveDocs[r.id] = S.haveDocs[r.id] || {};
    S.haveDocs[r.id][cb.dataset.doc] = cb.checked;
    store.set(KEYS.docs, S.haveDocs);
  }));
}

async function viewScheme(main, id) {
  main.innerHTML = loadingState();
  await ensureDocTypes();
  const r = await getSchemeWithResult(id);
  if (!r) { main.innerHTML = notFoundHTML(t("det.not_found")); return; }
  document.title = `${pick(r, "name")} · Adhikaar`;
  const back = S.results ? `<a class="back-link" href="#/results">${icon("arrowL")}${esc(t("det.back"))}</a>` : `<a class="back-link" href="#/">${icon("arrowL")}${esc(t("nav.home"))}</a>`;
  main.innerHTML = `<section class="wrap-mid page-pad detail-page">${back}<article class="detail">${detailHTML(r, false)}</article></section>`;
  wireDetail(main, r);
}

let drawerReturnFocus = null;
async function openDrawer(id) {
  let bd = $("#drawer-bd");
  if (!bd) {
    drawerReturnFocus = document.activeElement;
    bd = document.createElement("div");
    bd.id = "drawer-bd";
    bd.className = "drawer-bd";
    bd.innerHTML = `<aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="det-title"><div class="drawer-bar"><button type="button" class="tool-btn icon-only drawer-x" aria-label="${esc(t("det.close"))}">${icon("x")}</button></div><div class="drawer-body">${loadingState()}</div></aside>`;
    document.body.appendChild(bd);
    document.body.classList.add("no-scroll");
    requestAnimationFrame(() => bd.classList.add("open"));
    bd.addEventListener("click", (e) => { if (e.target === bd) location.hash = "#/results"; });
    bd.querySelector(".drawer-x").addEventListener("click", () => { location.hash = "#/results"; });
    bd.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { location.hash = "#/results"; }
      if (e.key === "Tab") { // focus trap
        const f = $$('a[href], button:not([disabled]), input:not([disabled])', bd.querySelector(".drawer")).filter((x) => x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
  }
  await ensureDocTypes();
  const r = await getSchemeWithResult(id);
  const body = bd.querySelector(".drawer-body");
  if (!r) { body.innerHTML = `<div class="empty small"><p>${esc(t("det.not_found"))}</p></div>`; return; }
  document.title = `${pick(r, "name")} · Adhikaar`;
  body.innerHTML = `<article class="detail in-drawer">${detailHTML(r, true)}</article>`;
  body.scrollTop = 0;
  wireDetail(body, r);
  $("#det-title", body)?.focus({ preventScroll: true });
}
function closeDrawer() {
  const bd = $("#drawer-bd");
  if (!bd) return false;
  bd.classList.remove("open");
  document.body.classList.remove("no-scroll");
  setTimeout(() => bd.remove(), reducedMotion() ? 0 : 220);
  bd.id = "";
  if (drawerReturnFocus && drawerReturnFocus.isConnected) { try { drawerReturnFocus.focus({ preventScroll: true }); } catch (_) {} }
  drawerReturnFocus = null;
  return true;
}

/* ================================================================== VERIFY */
const MAX_UPLOAD = 5 * 1024 * 1024;
function okType(f) { return /^image\//.test(f.type) || f.type === "application/pdf" || /\.(jpe?g|png|pdf|webp|heic)$/i.test(f.name); }

async function viewVerify(main, id, query = new URLSearchParams()) {
  main.innerHTML = loadingState();
  await ensureDocTypes();
  const r = await getSchemeWithResult(id);
  if (!r) { main.innerHTML = notFoundHTML(t("det.not_found")); return; }
  if (S.verify.schemeId !== id) {
    Object.values(S.verify.urls).forEach((u) => URL.revokeObjectURL(u));
    S.verify = { schemeId: id, files: {}, urls: {}, name: S.profile.name || "", result: null, busy: false, answers: {}, qeResult: null };
  }
  if (!S.verify.answers) S.verify.answers = {};
  const qs = schemeQuestions(r);
  const startTab = S.verify.result ? "docs" : (query.get("tab") === "elig" ? "elig" : (S.verify.tab || "docs"));
  S.verify.tab = startTab;
  const docs = (r.documents || []).length ? r.documents : [{ type: "aadhaar", required: true }, { type: "income_certificate", required: true }];
  S.verify.docs = docs;
  const nReq = docs.filter((d) => d.required !== false).length;
  const demo = demoMode();
  main.innerHTML = `
  <section class="wrap-mid page-pad">
    <a class="back-link" href="#/documents">${icon("arrowL")}${esc(t("docs.change"))}</a>
    <header class="page-head">
      <span class="ph-ic">${icon("fileCheck")}</span>
      <div><h1 class="h1">${esc(t("ver.title"))}</h1>
      <p class="ph-for">${esc(t("ver.for"))}: <b>${esc(pick(r, "name"))}</b></p>
      <p class="muted">${esc(t("qe.page_sub"))}</p></div>
    </header>
    <div class="vtabs" role="tablist" aria-label="${esc(pick(r, "name"))}">
      <button type="button" role="tab" class="vtab" id="tab-elig" aria-controls="pane-elig" aria-selected="${startTab === "elig"}">
        <span class="vtab-ic">${icon("search")}</span>
        <span class="vtab-txt"><b>${esc(t("qe.tab_elig"))}</b><span>${esc(qs.length ? t("qe.tab_elig_sub", { n: qs.length }) : t("qe.tab_elig_none"))}</span></span>
      </button>
      <button type="button" role="tab" class="vtab" id="tab-docs" aria-controls="pane-docs" aria-selected="${startTab === "docs"}">
        <span class="vtab-ic">${icon("fileCheck")}</span>
        <span class="vtab-txt"><b>${esc(t("qe.tab_docs"))}</b><span>${esc(t("qe.tab_docs_sub", { n: docs.length }))}</span></span>
      </button>
    </div>

    <section id="pane-elig" role="tabpanel" aria-labelledby="tab-elig" class="vpane" ${startTab === "elig" ? "" : "hidden"}>
      ${quickEligHTML(r, qs)}
    </section>

    <section id="pane-docs" role="tabpanel" aria-labelledby="tab-docs" class="vpane" ${startTab === "docs" ? "" : "hidden"}>
    <p class="muted vpane-intro">${esc(t("ver.sub"))}</p>
    <div class="note">${icon("clipboard")}<span><b>${esc(t("docs.needs", { n: docs.length, r: nReq }))}</b> ${docs.map((d) => esc(docLabel(d.type)) + (d.required !== false ? "" : ` (${esc(t("docs.optional"))})`)).join(" · ")}</span></div>
    <p class="note ${demo ? "note-demo" : ""}">${icon(demo ? "phone" : "lock")}<span>${esc(t(demo ? "ver.demo_note" : "ver.live_note"))}</span></p>
    <form id="ver-form" class="ver-form" novalidate>
      <div class="field">
        <label for="ver-name" class="field-l">${esc(t("ver.name"))}</label>
        <input id="ver-name" class="text-input" type="text" autocomplete="name" value="${esc(S.verify.name || "")}" aria-describedby="ver-name-h">
        <p class="field-h" id="ver-name-h">${esc(t("ver.name_help"))}</p>
      </div>
      <div class="up-grid">${docs.map((d) => uploadSlotHTML(d)).join("")}</div>
      <div class="ver-submit">
        <button type="submit" class="btn btn-accent btn-lg btn-block-m" id="ver-go">${icon("shield")}${esc(t("ver.check"))}</button>
      </div>
    </form>
    <div id="ver-out" aria-live="polite"></div>
    </section>
  </section>`;

  const form = $("#ver-form");
  $("#ver-name").addEventListener("input", (e) => { S.verify.name = e.target.value; });
  docs.forEach((d) => wireUploadSlot(d));
  form.addEventListener("submit", (e) => { e.preventDefault(); runVerify(r); });
  if (S.verify.result) renderVerifyResult(S.verify.result);
  const showTab = (tab) => {
    S.verify.tab = tab;
    ["elig", "docs"].forEach((k) => {
      $(`#tab-${k}`).setAttribute("aria-selected", String(k === tab));
      $(`#pane-${k}`).hidden = k !== tab;
    });
  };
  $("#tab-elig").addEventListener("click", () => showTab("elig"));
  $("#tab-docs").addEventListener("click", () => showTab("docs"));
  $$('[role="tab"]', main).forEach((b, i, all) => b.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; n.focus(); n.click();
  }));
  wireQuickElig(r, qs, showTab);
}

/* ---------- quick eligibility for one scheme: only the questions its rules need */
function ruleFields(node, acc = new Set()) {
  if (!node) return acc;
  if (Array.isArray(node.all) || Array.isArray(node.any)) { (node.all || node.any).forEach((c) => ruleFields(c, acc)); return acc; }
  if (node.field) acc.add(node.field);
  return acc;
}
function schemeQuestions(scheme) {
  const f = ruleFields(scheme.rules);
  if (scheme.level === "state") f.add("state");
  if (f.has("disability_percent")) f.add("disability");
  return allQuestions().filter((q) => f.has(q.id) && q.type !== "text");
}
function qeOptions(q) {
  if (q.options && q.options.length) return q.options;
  return [{ value: true, label: "Yes", label_hi: "हाँ" }, { value: false, label: "No", label_hi: "नहीं" }];
}
function quickEligHTML(r, qs) {
  if (!qs.length) return `<div class="qe-card"><p class="qe-empty">${icon("check")}${esc(t("qe.none"))}</p>
    <button type="button" class="btn btn-accent" data-go-docs>${icon("fileCheck")}${esc(t("qe.next_docs"))}</button></div>`;
  const field = (q) => {
    const help = pick(q, "help");
    let ctrl;
    if (q.type === "number") {
      ctrl = `<input class="text-input qe-num" id="qe-${q.id}" name="${q.id}" type="number" inputmode="numeric" min="${q.min ?? 0}"${q.max != null ? ` max="${q.max}"` : ""} step="${q.step || "any"}" placeholder="${esc(pick(q, "placeholder") || "")}">`;
    } else if (q.type === "select") {
      ctrl = `<select class="text-input qe-sel" id="qe-${q.id}" name="${q.id}"><option value="">${esc(t("qe.select"))}</option>${(q.options || []).map((o) => `<option value="${esc(o.value)}">${esc(pick(o, "label"))}</option>`).join("")}</select>`;
    } else {
      ctrl = `<div class="qe-chips" role="radiogroup" aria-labelledby="qe-l-${q.id}">${qeOptions(q).map((o, i) => `
        <label class="qe-chip"><input type="radio" name="${q.id}" value="${esc(String(o.value))}" data-type="${typeof o.value}"><span>${esc(pick(o, "label"))}</span></label>`).join("")}</div>`;
    }
    return `<div class="qe-q">
      <p class="qe-label" id="qe-l-${q.id}">${q.type === "number" || q.type === "select" ? `<label for="qe-${q.id}">${esc(pick(q, "label"))}</label>` : esc(pick(q, "label"))}</p>
      ${help ? `<p class="qe-help">${esc(help)}</p>` : ""}
      ${ctrl}
    </div>`;
  };
  return `<form class="qe-card" id="qe-form" novalidate>
    <div class="qe-head">
      <span class="dtile">${icon("clipboard")}</span>
      <div><h2 class="qe-title">${esc(t("qe.title"))}</h2><p class="qe-sub">${esc(t("qe.sub", { n: qs.length }))}</p></div>
    </div>
    <div class="qe-qs">${qs.map(field).join("")}</div>
    <div class="qe-actions">
      <button type="submit" class="btn btn-accent btn-lg">${icon("search")}${esc(t("qe.check"))}</button>
      <button type="reset" class="btn btn-quiet">${icon("refresh")}${esc(t("qe.reset"))}</button>
    </div>
    <div id="qe-out" aria-live="polite"></div>
  </form>`;
}
function wireQuickElig(r, qs, showTab) {
  $$("[data-go-docs]").forEach((b) => b.addEventListener("click", () => showTab("docs")));
  const form = $("#qe-form");
  if (!form) return;
  const read = () => {
    const a = {};
    qs.forEach((q) => {
      if (q.type === "number") { const v = form.elements[q.id].value; if (v !== "") a[q.id] = Number(v); }
      else if (q.type === "select") { const v = form.elements[q.id].value; if (v) a[q.id] = v; }
      else {
        const c = form.querySelector(`input[name="${q.id}"]:checked`);
        if (c) a[q.id] = c.dataset.type === "boolean" ? c.value === "true" : c.value;
      }
    });
    return a;
  };
  form.addEventListener("reset", () => { S.verify.answers = {}; setTimeout(() => { $("#qe-out").innerHTML = ""; }, 0); });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const answers = read();
    S.verify.answers = answers;
    const res = M.engine && M.engine.evaluateScheme ? M.engine.evaluateScheme(r, answers) : null;
    const out = $("#qe-out");
    if (!res) { out.innerHTML = `<div class="banner banner-fail">${icon("alert")}<b>${esc(t("common.error"))}</b></div>`; return; }
    const st = res.status === "eligible" ? "pass" : res.status === "maybe" ? "warn" : "fail";
    const list = (items, cls, mark) => items.map((x) => `<li class="ck-${cls}"><span class="ck-ic">${mark}</span><span>${esc(x)}</span></li>`).join("");
    out.innerHTML = `<div class="qe-result qe-${st}">
      <div class="banner banner-${st}"><span class="banner-ic">${icon(st === "pass" ? "check" : st === "fail" ? "x" : "alert")}</span>
        <div><b>${esc(t(`qe.res_${res.status}`))}</b><p>${esc(pick(r, "name"))}</p></div></div>
      ${(res.reasons || []).length ? `<p class="vr-l">${esc(t("qe.why_pass"))}</p><ul class="checks">${list(res.reasons, "pass", "✅")}</ul>` : ""}
      ${(res.failed || []).length ? `<p class="vr-l">${esc(t("qe.why_fail"))}</p><ul class="checks">${list(res.failed, "fail", "❌")}</ul>` : ""}
      ${(res.unknown || []).length ? `<p class="vr-l">${esc(t("qe.why_unknown"))}</p><ul class="checks">${list(res.unknown, "warn", "⚠️")}</ul>` : ""}
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-go-docs>${icon("fileCheck")}${esc(t("qe.next_docs"))}</button>
        ${r.apply_url ? `<a class="btn btn-ghost" href="${esc(r.apply_url)}" target="_blank" rel="noopener">${esc(t("qe.apply"))}${icon("ext")}</a>` : ""}
      </div>
    </div>`;
    $$("[data-go-docs]", out).forEach((b) => b.addEventListener("click", () => { showTab("docs"); $("#tab-docs").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }); }));
    out.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
    announce(t(`qe.res_${res.status}`));
  });
}
async function viewDocuments(main) {
  main.innerHTML = loadingState();
  await ensureDocTypes();
  const schemes = await getSchemes();
  const ok = new Set(((S.results && S.results.items) || []).map((r) => r.id));
  const list = [...schemes].sort((a, b) => (ok.has(b.id) - ok.has(a.id)) || pick(a, "name").localeCompare(pick(b, "name")));
  const row = (sc) => {
    const docs = sc.documents || [];
    const req = docs.filter((d) => d.required !== false).length;
    return `<li><a class="svc doc-pick" href="#/verify/${encodeURIComponent(sc.id)}?tab=elig" data-q="${esc((sc.name + " " + (sc.name_hi || "") + " " + (sc.tags || []).join(" ")).toLowerCase())}">
      <span class="svc-ic">${icon(CAT_ICON[sc.category] || "file")}</span>
      <span class="svc-txt"><b>${esc(pick(sc, "name"))}</b><span>${esc(levelLabel(sc))} · ${esc(typeLabel(sc.type))} · ${esc(t("docs.count", { n: docs.length || 2, r: req || 2 }))}${ok.has(sc.id) ? ` · <b class="doc-match">${esc(t("docs.matches"))}</b>` : ""}</span></span>
      <span class="svc-go">${esc(t("docs.pick"))}${icon("arrowR")}</span>
    </a></li>`;
  };
  main.innerHTML = `
  <div class="wrap-dash dash">
    <h1 class="dash-h1">${esc(t("docs.title"))}</h1>
    <p class="dash-sub">${esc(t("docs.sub"))}</p>
    <a class="dcard dcard-lilac doc-precheck" href="#/precheck">
      <span class="dtile-plain">${icon("shield")}</span>
      <span class="dcard-txt"><b>${esc(t("dos.shortcut"))}</b><span>${esc(t("dos.shortcut_sub"))}</span></span>
      <span class="dcard-go">${icon("arrowR")}</span>
    </a>
    <ol class="doc-steps">
      <li><span class="step-n">1</span>${esc(t("docs.step1"))}</li>
      <li><span class="step-n">2</span>${esc(t("docs.step2"))}</li>
      <li><span class="step-n">3</span>${esc(t("docs.step3"))}</li>
    </ol>
    <section class="panel">
      <div class="panel-head">
        <span class="dtile">${icon("search")}</span>
        <div style="flex:1"><label for="doc-q" class="panel-label">${esc(t("docs.choose"))}</label>
        <input id="doc-q" class="text-input doc-search" type="search" placeholder="${esc(t("docs.search"))}" autocomplete="off"></div>
      </div>
      <ul class="panel-body svc-list" id="doc-list">${list.map(row).join("")}</ul>
      <p class="muted small doc-none" id="doc-none" hidden>${esc(t("docs.none"))}</p>
    </section>
  </div>`;
  const q = $("#doc-q");
  q.addEventListener("input", () => {
    const v = q.value.trim().toLowerCase();
    let shown = 0;
    $$("#doc-list .doc-pick").forEach((a) => { const hit = !v || a.dataset.q.includes(v); a.parentElement.hidden = !hit; if (hit) shown++; });
    $("#doc-none").hidden = shown > 0;
  });
}
function uploadSlotHTML(d) {
  const meta = docMeta(d.type);
  const f = S.verify.files[d.type];
  const url = S.verify.urls[d.type];
  const inputId = `up-${d.type}`;
  return `<div class="up-slot ${f ? "has-file" : ""}" data-type="${esc(d.type)}">
    <div class="up-head">
      <span class="doc-ic">${icon(DOC_ICON[d.type] || "file")}</span>
      <div><h3 id="${inputId}-l">${esc(docLabel(d.type))}</h3>
      <p class="tiny"><span class="${d.required ? "t-req" : ""}">${esc(t(d.required ? "det.required" : "det.optional"))}</span> · ${esc(meta && meta.verifiable === false ? t("ver.not_verifiable") : t("ver.auto"))}</p></div>
    </div>
    <div class="dropzone" data-type="${esc(d.type)}">
      ${f ? `<div class="up-file">
          ${url ? `<img src="${url}" alt="" class="up-thumb">` : `<span class="up-thumb pdf">${icon("file")}<b>PDF</b></span>`}
          <div class="up-meta"><b title="${esc(f.name)}">${esc(f.name)}</b><span>${esc(fmtBytes(f.size))}</span></div>
          <div class="up-acts">
            <label class="btn btn-sm btn-ghost"><input type="file" class="sr-only up-in" accept="image/*,application/pdf" aria-labelledby="${inputId}-l">${esc(t("ver.replace"))}</label>
            <button type="button" class="btn btn-sm btn-quiet up-rm" aria-label="${esc(t("ver.remove"))} ${esc(docLabel(d.type))}">${icon("trash")}</button>
          </div>
        </div>`
      : `<div class="dz-empty">
          <span class="dz-ic">${icon("upload")}</span>
          <p class="dz-t">${esc(t("ver.drop"))}</p>
          <p class="dz-s">${esc(t("ver.limit"))}</p>
          <div class="dz-btns">
            ${coarse() ? `<label class="btn btn-sm btn-primary"><input type="file" class="sr-only up-in" accept="image/*" capture="environment" aria-labelledby="${inputId}-l">${icon("camera")}${esc(t("ver.camera"))}</label>` : ""}
            <label class="btn btn-sm ${coarse() ? "btn-ghost" : "btn-primary"}"><input type="file" class="sr-only up-in" accept="image/*,application/pdf" aria-labelledby="${inputId}-l">${icon("upload")}${esc(t("ver.choose"))}</label>
          </div>
        </div>`}
    </div>
  </div>`;
}
function wireUploadSlot(d) {
  const slot = $(`.up-slot[data-type="${CSS.escape(d.type)}"]`);
  if (!slot) return;
  const setFile = (file) => {
    if (!file) return;
    if (!okType(file)) { toast(t("ver.bad_type", { name: file.name }), "error"); return; }
    if (file.size > MAX_UPLOAD) { toast(t("ver.too_big", { name: file.name }), "error"); return; }
    if (S.verify.urls[d.type]) URL.revokeObjectURL(S.verify.urls[d.type]);
    S.verify.files[d.type] = file;
    S.verify.urls[d.type] = /^image\//.test(file.type) ? URL.createObjectURL(file) : null;
    S.verify.result = null;
    rerender();
  };
  const rerender = () => {
    const tmp = document.createElement("div");
    tmp.innerHTML = uploadSlotHTML(d);
    slot.replaceWith(tmp.firstElementChild);
    wireUploadSlot(d);
  };
  $$(".up-in", slot).forEach((inp) => inp.addEventListener("change", () => setFile(inp.files[0])));
  slot.querySelector(".up-rm")?.addEventListener("click", () => {
    if (S.verify.urls[d.type]) URL.revokeObjectURL(S.verify.urls[d.type]);
    delete S.verify.files[d.type]; delete S.verify.urls[d.type];
    rerender();
  });
  const dz = slot.querySelector(".dropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("drag"); setFile(e.dataTransfer.files[0]); });
  // tapping empty area of the dropzone opens the picker
  dz.addEventListener("click", (e) => {
    if (e.target.closest("label, button, input")) return;
    const inp = $$(".up-in", slot).pop(); inp && inp.click();
  });
}

async function runVerify(r) {
  if (S.verify.busy) return;
  const files = Object.entries(S.verify.files).map(([docType, file]) => ({ docType, file }));
  if (!files.length) { toast(t("ver.need_one"), "error"); return; }
  if (!M.api || !M.api.verifyDocuments) { toast(t("common.error"), "error"); return; }
  S.verify.busy = true;
  const out = $("#ver-out");
  const go = $("#ver-go");
  go.disabled = true;
  const steps = ["ver.step1", "ver.step2", "ver.step3"];
  out.innerHTML = `<div class="ver-progress" role="status">
    <ol class="vsteps">${steps.map((k, i) => `<li data-i="${i}"><span class="vs-dot"><span class="spinner sm"></span>${icon("check")}</span><span>${esc(t(k))}</span></li>`).join("")}</ol>
    <div class="progress thin"><span id="ver-bar" style="width:6%"></span></div>
  </div>`;
  out.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
  let stage = -1;
  const setStage = (n) => {
    if (n <= stage) return;
    stage = n;
    $$(".vsteps li", out).forEach((li) => {
      const i = Number(li.dataset.i);
      li.classList.toggle("done", i < n); li.classList.toggle("doing", i === n);
    });
    const bar = $("#ver-bar"); if (bar) bar.style.width = `${Math.min(96, 12 + n * 38)}%`;
    announce(t(steps[Math.min(n, 2)] || steps[2]));
  };
  setStage(0);
  const t1 = setTimeout(() => setStage(1), 900);
  const stageMap = { upload: 0, uploading: 0, ocr: 1, reading: 1, read: 1, extract: 1, rules: 2, checking: 2, check: 2, verify: 2 };
  // api.js calls onProgress(done, total, label); label is "upload"/"verify" (live) or a doc label (local OCR).
  const onProgress = (a, b, c) => {
    const lab = typeof c === "string" ? c.toLowerCase() : typeof a === "string" ? a.toLowerCase() : "";
    if (lab in stageMap) { setStage(stageMap[lab]); if (lab === "upload" && typeof a === "number" && typeof b === "number" && a >= b - 1) setStage(1); return; }
    if (typeof a === "number" && typeof b === "number" && b > 0) {
      setStage(a >= b ? 2 : 1);
      const bar = $("#ver-bar"); if (bar) bar.style.width = `${Math.min(96, 30 + (a / b) * 60)}%`;
    } else if (a && typeof a === "object" && a.stage) onProgress(a.stage);
  };
  try {
    const profile = { ...S.profile, ...(S.verify.answers || {}) };
    const nm = (S.verify.name || "").trim();
    if (nm) profile.name = nm;
    const res = await M.api.verifyDocuments({ schemeId: r.id, profile, files, onProgress });
    clearTimeout(t1);
    setStage(2);
    await sleep(reducedMotion() ? 0 : 500);
    $$(".vsteps li", out).forEach((li) => { li.classList.add("done"); li.classList.remove("doing"); });
    const bar = $("#ver-bar"); if (bar) bar.style.width = "100%";
    await sleep(reducedMotion() ? 0 : 250);
    S.verify.result = res;
    renderVerifyResult(res);
  } catch (e) {
    clearTimeout(t1);
    console.error(e);
    out.innerHTML = `<div class="banner banner-fail">${icon("alert")}<div><b>${esc(t("ver.failed"))}</b><p>${esc(e && e.message ? e.message : "")}</p></div></div>`;
    toast(t("ver.failed"), "error");
  } finally {
    S.verify.busy = false;
    go.disabled = false;
  }
}
const FIELD_LABELS = {
  name: ["Name", "नाम"], annual_income: ["Annual income", "वार्षिक आय"], income: ["Income", "आय"],
  issue_date: ["Issue date", "जारी तिथि"], dob: ["Date of birth", "जन्म तिथि"], age: ["Age", "उम्र"],
  aadhaar: ["Aadhaar", "आधार"], aadhaar_number: ["Aadhaar", "आधार"], category: ["Category", "वर्ग"],
  caste: ["Caste", "जाति"], state: ["State", "राज्य"], percent: ["Marks", "अंक"], last_exam_percent: ["Marks", "अंक"],
  marks_percent: ["Marks", "अंक"], ifsc: ["IFSC", "IFSC"], account_number: ["Account no.", "खाता संख्या"],
  disability_percent: ["Disability", "दिव्यांगता"], gender: ["Gender", "लिंग"], father_name: ["Father’s name", "पिता का नाम"],
  certificate_number: ["Certificate no.", "प्रमाण पत्र संख्या"], valid_till: ["Valid till", "वैध तिथि"],
};
function maskDigits(v, keep = 4) {
  const s = String(v);
  if (/x{2,}/i.test(s)) return s;
  const d = s.replace(/\D/g, "");
  if (d.length < keep + 2) return s;
  if (d.length === 12) return `XXXX XXXX ${d.slice(-4)}`;
  return "X".repeat(Math.max(0, d.length - keep)) + d.slice(-keep);
}
function fmtField(k, v) {
  if (/aadhaar/i.test(k)) return maskDigits(v);
  if (/account/i.test(k)) return maskDigits(v);
  if (/income/i.test(k) && isFinite(Number(v))) return inr(v);
  if (/percent/i.test(k) && isFinite(Number(v))) return `${v}%`;
  if (k === "state") return stateName(v) || v;
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "boolean") return v ? t("wiz.yes") : t("wiz.no");
  return String(v);
}
function renderVerifyResult(res) {
  const out = $("#ver-out"); if (!out) return;
  if (!res || !Array.isArray(res.documents)) { out.innerHTML = `<div class="banner banner-fail">${icon("alert")}<b>${esc(t("ver.failed"))}</b></div>`; return; }
  const sent = new Set(res.documents.map((d) => d.docType));
  const missing = (S.verify.docs || []).filter((d) => d.required !== false && !sent.has(d.type));
  const ov = missing.length ? "fail" : (res.overall || "warn");
  const statusIc = (s) => s === "pass" ? "check" : s === "fail" ? "x" : "alert";
  const stTxt = (s) => t(s === "pass" ? "ver.check_pass" : s === "fail" ? "ver.check_fail" : "ver.check_warn");
  out.innerHTML = `
    <div class="banner banner-${esc(ov)}" tabindex="-1" id="ver-banner">
      <span class="banner-ic">${icon(statusIc(ov))}</span>
      <div><b>${esc(t(`ver.overall_${ov}`))}</b>
      <p>${res.documents.length} · ${res.documents.map((d) => esc(d.label || docLabel(d.docType))).join(" · ")}</p></div>
    </div>
    ${missing.length ? `<article class="vr-card vr-fail vr-missing">
      <header class="vr-head"><span class="doc-ic">${icon("alert")}</span><h3>${esc(t("docs.missing_title", { n: missing.length }))}</h3></header>
      <ul class="checks">${missing.map((d) => `<li class="ck-fail"><span class="ck-ic">❌</span><span><b>${esc(docLabel(d.type))}</b> — ${esc(t("docs.missing_one"))}</span></li>`).join("")}</ul>
    </article>` : ""}
    <div class="vr-grid">
    ${res.documents.map((d) => {
      const fields = Object.entries(d.extracted || {}).filter(([k, v]) => !isEmpty(v) && !/^(raw_?text|text|lines)$/i.test(k));
      const raw = (d.extracted && (d.extracted.raw_text || d.extracted.text)) || d.raw_text || "";
      return `<article class="vr-card vr-${esc(d.status || "warn")}">
        <header class="vr-head">
          <span class="doc-ic">${icon(DOC_ICON[d.docType] || "file")}</span>
          <h3>${esc(d.label || docLabel(d.docType))}</h3>
          <span class="vchip vchip-${esc(d.status || "warn")}">${icon(statusIc(d.status))}${esc(stTxt(d.status))}</span>
        </header>
        ${fields.length ? `<div class="vr-sec"><p class="vr-l">${esc(t("ver.extracted"))}</p><dl class="kv">${fields.map(([k, v]) => {
          const fl = FIELD_LABELS[k]; const lab = fl ? fl[isHi() ? 1 : 0] : humanize(k);
          return `<div><dt>${esc(lab)}</dt><dd>${esc(fmtField(k, v))}</dd></div>`; }).join("")}</dl></div>`
        : `<p class="muted small">${esc(t("ver.nothing_read"))}</p>`}
        ${(d.checks || []).length ? `<div class="vr-sec"><p class="vr-l">${esc(t("ver.checks"))}</p><ul class="checks">${d.checks.map((c) => `
          <li class="ck-${esc(c.status)}"><span class="ck-ic" aria-label="${esc(stTxt(c.status))}">${c.status === "pass" ? "✅" : c.status === "fail" ? "❌" : "⚠️"}</span><span>${esc(c.message || humanize(c.id))}</span></li>`).join("")}</ul></div>` : ""}
        ${raw ? `<details class="raw"><summary>${esc(isHi() ? "पढ़ा गया टेक्स्ट" : "Text we read")}</summary><pre>${esc(String(raw).slice(0, 800))}</pre></details>` : ""}
      </article>`;
    }).join("")}
    </div>
    ${res.disclaimer ? `<p class="note">${icon("info")}<span>${esc(res.disclaimer)}</span></p>` : ""}
    <div class="btn-row">
      <button type="button" class="btn btn-ghost" id="ver-again">${icon("refresh")}${esc(t("ver.again"))}</button>
      <a class="btn btn-primary" href="#/scheme/${encodeURIComponent(res.schemeId || S.verify.schemeId)}">${esc(t("ver.back_scheme"))}</a>
      <a class="btn btn-ghost" href="#/check">${icon("search")}${esc(t("docs.next_check"))}</a>
    </div>`;
  $("#ver-again").addEventListener("click", () => { S.verify.result = null; out.innerHTML = ""; $("#ver-form")?.scrollIntoView({ behavior: "smooth" }); });
  const b = $("#ver-banner"); b && b.focus({ preventScroll: true });
  b && b.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  announce(t(`ver.overall_${ov}`));
}

/* ================================================================== REDUCER */
let EXAMS = null;
async function loadExamsSafe() {
  if (EXAMS) return EXAMS;
  let ex = [];
  try { ex = (await M.data.loadExams()) || []; } catch (e) { console.warn(e); }
  if (!ex.find((e) => e.id === "custom")) ex = ex.concat([{ id: "custom", name: "Custom", body: "", files: [] }]);
  EXAMS = ex;
  return ex;
}
function specBadges(sp) {
  const b = [];
  const fm = (sp.formats || []).map((f) => f.toLowerCase() === "jpeg" ? "jpg" : f.toLowerCase());
  const uniq = [...new Set(fm)].map((f) => f.toUpperCase());
  if (uniq.length) b.push(["fmt", uniq.join("/")]);
  if (sp.min_kb != null || sp.max_kb != null) b.push(["kb", sp.min_kb != null && sp.max_kb != null ? `${sp.min_kb}–${sp.max_kb} KB` : sp.max_kb != null ? `≤ ${sp.max_kb} KB` : `≥ ${sp.min_kb} KB`]);
  if (sp.width && sp.height) b.push(["px", `${sp.width}×${sp.height} px`]);
  else if (sp.aspect) b.push(["px", `${sp.aspect}`]);
  return b.map(([c, x]) => `<span class="sb sb-${c}">${esc(x)}</span>`).join("");
}
function slotIcon(sp) {
  const k = `${sp.key} ${sp.label}`.toLowerCase();
  if (/sign/.test(k)) return "pen";
  if (/thumb|finger/.test(k)) return "zap";
  if (/photo|pic|image/.test(k)) return "image";
  return "file";
}
function examById(id) { return (EXAMS || []).find((e) => e.id === id) || null; }
function setExam(id) {
  const ex = examById(id);
  if (!ex) return;
  if (S.red.examId === id && S.red.slots.length) return;
  S.red.slots.forEach(freeSlot);
  S.red.examId = id;
  S.red.slots = (ex.files || []).map((spec) => ({ spec, file: null, url: null, result: null, rurl: null }));
  S.red.done = false;
}
function freeSlot(s) { if (s.url) URL.revokeObjectURL(s.url); if (s.rurl) URL.revokeObjectURL(s.rurl); }

async function viewReducer(main, query) {
  if (!M.reducer || !M.data) { main.innerHTML = errorState(t("red.unavailable")); return; }
  main.innerHTML = loadingState();
  const exams = await loadExamsSafe();
  const want = query.get("exam");
  if (want && examById(want)) setExam(want);
  const custom = examById("custom");
  const list = exams.filter((e) => e.id !== "custom");
  main.innerHTML = `
  <section class="page-hero">
    <div class="wrap">
      <div class="ph-row">
        <div>
          <h1 class="h1">${esc(t("red.title"))}</h1>
          <p class="muted lead-sm">${esc(t("red.sub"))}</p>
        </div>
        <p class="private-pill">${icon("lock")}${esc(t("red.private"))}</p>
      </div>
    </div>
  </section>
  <section class="wrap red-step exam-pick ${S.red.examId ? "collapsed" : ""}" id="exam-pick" aria-labelledby="pick-h">
    <div class="step-head"><h2 class="h3" id="pick-h">${esc(t("red.pick"))}</h2>
      ${list.length > 6 ? `<label class="search-field sm" id="ex-search-wrap">${icon("search")}<span class="sr-only">${esc(t("red.search"))}</span><input type="search" id="ex-search" placeholder="${esc(t("red.search"))}" autocomplete="off"></label>` : ""}
      <button type="button" class="btn btn-ghost btn-sm ex-change" id="ex-change" ${S.red.examId ? "" : "hidden"} aria-expanded="false">${icon("refresh")}${esc(t("red.change"))}</button>
    </div>
    <div class="exam-grid" id="exam-grid" role="radiogroup" aria-labelledby="pick-h">
      ${list.map((e) => examCard(e)).join("")}
      ${custom ? `<button type="button" class="exam-card exam-custom" role="radio" aria-checked="${S.red.examId === "custom"}" data-id="custom" data-text="custom">
        <span class="ex-ic">${icon("plus")}</span><span class="ex-txt"><b>${esc(t("red.custom"))}</b><span>${esc(t("red.custom_b"))}</span></span></button>` : ""}
    </div>
  </section>
  <div id="red-work"></div>`;

  const pick = $("#exam-pick");
  const setCollapsed = (c) => {
    pick.classList.toggle("collapsed", c);
    const ch = $("#ex-change"); ch.hidden = !c || !S.red.examId; ch.setAttribute("aria-expanded", String(!c));
  };
  $("#ex-change").addEventListener("click", () => { setCollapsed(false); $("#ex-search")?.focus(); });
  $$(".exam-card", main).forEach((b) => b.addEventListener("click", () => {
    if (S.red.busy) return;
    if (pick.classList.contains("collapsed")) { setCollapsed(false); return; }
    setExam(b.dataset.id);
    setCollapsed(true);
    $$(".exam-card", main).forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    history.replaceState(null, "", `#/reducer?exam=${encodeURIComponent(b.dataset.id)}`);
    renderRedWork();
    $("#red-work").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  }));
  $("#ex-search")?.addEventListener("input", (e) => {
    const term = e.target.value.trim().toLowerCase();
    $$(".exam-card", main).forEach((c) => { c.hidden = !!term && !c.dataset.text.includes(term) && c.dataset.id !== "custom"; });
  });
  renderRedWork();
}
function examCard(e) {
  const n = (e.files || []).length;
  return `<button type="button" class="exam-card" role="radio" aria-checked="${S.red.examId === e.id}" data-id="${esc(e.id)}" data-text="${esc((e.name + " " + (e.body || "") + " " + e.id).toLowerCase())}">
    <span class="ex-ic">${icon("clipboard")}</span>
    <span class="ex-txt"><b>${esc(e.name)}</b><span>${esc(e.body || "")}</span></span>
    <span class="ex-n">${n} ${isHi() ? "फ़ाइलें" : n === 1 ? "file" : "files"}</span>
  </button>`;
}

function renderRedWork() {
  const box = $("#red-work"); if (!box) return;
  const ex = examById(S.red.examId);
  if (!ex) { box.innerHTML = `<section class="wrap red-step"><div class="empty small dashed"><span class="empty-ic">${icon("arrowR")}</span><p class="muted">${esc(t("red.choose_first"))}</p></div></section>`; return; }
  const slots = S.red.slots;
  const filled = slots.filter((s) => s.file).length;
  const results = slots.filter((s) => s.result);
  const okN = results.filter((s) => s.result.ok).length;
  box.innerHTML = `
  <section class="wrap red-step" aria-labelledby="slots-h">
    <div class="exam-info">
      <div><h2 class="h3" id="slots-h">${esc(t("red.slots"))}</h2>
        <p class="ei-name"><b>${esc(ex.id === "custom" ? t("red.custom") : ex.name)}</b>${ex.body ? ` · ${esc(ex.body)}` : ""}</p></div>
      ${ex.official_url ? `<a class="link-src" href="${esc(ex.official_url)}" target="_blank" rel="noopener noreferrer">${esc(t("red.official"))}${icon("ext")}<span class="sr-only"> ${esc(t("det.new_tab"))}</span></a>` : ""}
    </div>
    ${ex.notice_note ? `<p class="note">${icon("info")}<span><b>${esc(t("red.notice"))}:</b> ${esc(ex.notice_note)}</span></p>` : ""}
    ${ex.id === "custom" ? customForm() : ""}
    ${slots.length ? `
    <div class="dropall" id="dropall">
      <span class="dz-ic">${icon("layers")}</span>
      <div class="da-txt"><p class="dz-t">${esc(t("red.dropall"))}</p><p class="dz-s">${esc(t("red.dropall_b"))}</p></div>
      <label class="btn btn-primary btn-sm"><input type="file" id="dropall-in" class="sr-only" multiple accept="image/*,application/pdf">${icon("upload")}${esc(t("red.dropall_btn"))}</label>
    </div>
    <div class="slot-grid">${slots.map((s, i) => slotHTML(s, i)).join("")}</div>` : ex.id === "custom" ? `<p class="muted center small">${esc(t("red.custom_empty"))}</p>` : ""}
  </section>
  ${slots.length ? `<div class="red-bar" id="red-bar">
    <div class="wrap red-bar-inner">
      <div class="rb-status" id="rb-status" aria-live="polite">${results.length ? `<span class="rb-ok">${icon("check")}</span>${esc(t("red.done", { ok: okN, n: results.length }))}` : `<b>${filled}/${slots.length}</b> ${isHi() ? "फ़ाइलें जोड़ी गईं" : "files added"}`}</div>
      <div class="progress thin" id="rb-prog" hidden><span style="width:0%"></span></div>
      <div class="rb-acts">
        ${filled ? `<button type="button" class="btn btn-quiet btn-sm" id="rb-reset">${icon("trash")}<span class="hide-xs">${esc(t("red.reset"))}</span></button>` : ""}
        ${results.length
          ? `<button type="button" class="btn btn-ghost" id="rb-go" aria-label="${esc(t("red.reduce"))}">${icon("refresh")}<span class="hide-xs">${esc(t("red.reduce"))}</span></button>
             <button type="button" class="btn btn-accent" id="rb-zip">${icon("download")}${esc(t("red.download_all"))}</button>`
          : `<button type="button" class="btn btn-accent" id="rb-go" ${filled ? "" : "disabled"}>${icon("shrink")}${esc(t("red.reduce"))}</button>`}
      </div>
    </div>
  </div>` : ""}`;
  wireRedWork(ex);
}
function customForm() {
  return `<form class="custom-form" id="custom-form" novalidate>
    <h3 class="h4">${icon("plus")}${esc(t("red.add_slot"))}</h3>
    <div class="cf-grid">
      <label class="field cf-wide"><span class="field-l">${esc(t("red.slot_label"))}</span><input class="text-input" name="label" required placeholder="${esc(t("red.slot_label_ph"))}"></label>
      <label class="field"><span class="field-l">${esc(t("red.format"))}</span><select name="format" class="text-input"><option value="jpg">JPG</option><option value="png">PNG</option><option value="pdf">PDF</option></select></label>
      <label class="field"><span class="field-l">${esc(t("red.min_kb"))} <i>${esc(t("red.optional"))}</i></span><input class="text-input" name="min_kb" inputmode="numeric" placeholder="10"></label>
      <label class="field"><span class="field-l">${esc(t("red.max_kb"))}</span><input class="text-input" name="max_kb" inputmode="numeric" required placeholder="200"></label>
      <label class="field"><span class="field-l">${esc(t("red.width"))} <i>${esc(t("red.optional"))}</i></span><input class="text-input" name="width" inputmode="numeric" placeholder="200"></label>
      <label class="field"><span class="field-l">${esc(t("red.height"))} <i>${esc(t("red.optional"))}</i></span><input class="text-input" name="height" inputmode="numeric" placeholder="230"></label>
    </div>
    <button type="submit" class="btn btn-primary btn-sm">${icon("plus")}${esc(t("red.add"))}</button>
  </form>`;
}
function slotHTML(s, i) {
  const sp = s.spec;
  const r = s.result;
  const id = `slot-${i}`;
  let resHTML = "";
  if (r) {
    const pct = r.originalSize ? Math.max(3, Math.min(100, Math.round((r.finalSize / r.originalSize) * 100))) : 100;
    const saved = r.originalSize && r.finalSize < r.originalSize ? Math.round((1 - r.finalSize / r.originalSize) * 100) : 0;
    resHTML = `<div class="cmp ${r.ok ? "ok" : "warn"}">
      <div class="cmp-thumb">${s.rurl ? `<img src="${s.rurl}" alt="">` : `<span class="pdf">${icon("file")}<b>${esc((r.format || "PDF").toUpperCase())}</b></span>`}</div>
      <div class="cmp-bars">
        <div class="bar-row"><span class="bl">${esc(t("red.before"))}</span><span class="bar"><i style="width:100%"></i></span><b>${esc(fmtBytes(r.originalSize))}</b></div>
        <div class="bar-row"><span class="bl">${esc(t("red.after"))}</span><span class="bar after"><i style="width:${pct}%"></i></span><b>${esc(fmtBytes(r.finalSize))}</b></div>
        <p class="cmp-st">${r.ok ? icon("check") : icon("alert")}<span>${esc(r.ok ? t("red.within") : (r.message || t("red.err")))}${r.ok && saved ? ` · ${esc(t("red.saved", { p: saved + "%" }))}` : ""}</span></p>
        ${r.ok && r.message ? `<p class="tiny muted">${esc(r.message)}</p>` : ""}
      </div>
      ${r.blob ? `<a class="btn btn-sm btn-primary cmp-dl" href="${s.rurlDl || ""}" download="${esc(r.name || sp.key)}">${icon("download")}${esc(t("red.download"))}</a>` : ""}
    </div>`;
  }
  return `<div class="slot ${s.file ? "has-file" : ""} ${r ? (r.ok ? "is-ok" : "is-warn") : ""}" data-i="${i}">
    <div class="slot-head">
      <span class="slot-ic">${icon(slotIcon(sp))}</span>
      <div class="slot-ht"><h3 id="${id}-l">${esc(isHi() && sp.label_hi ? sp.label_hi : sp.label)}</h3><div class="sbs">${specBadges(sp)}</div></div>
      ${S.red.examId === "custom" ? `<button type="button" class="btn btn-quiet btn-xs slot-del" aria-label="${esc(t("ver.remove"))}">${icon("x")}</button>` : ""}
    </div>
    ${sp.notes ? `<p class="slot-note">${esc(sp.notes)}</p>` : ""}
    <label class="dropzone slot-dz">
      <input type="file" class="sr-only slot-in" accept="image/*,application/pdf" aria-labelledby="${id}-l">
      ${s.file ? `<span class="up-file">
          ${s.url ? `<img src="${s.url}" alt="" class="up-thumb">` : `<span class="up-thumb pdf">${icon("file")}<b>PDF</b></span>`}
          <span class="up-meta"><b title="${esc(s.file.name)}">${esc(s.file.name)}</b><span>${esc(fmtBytes(s.file.size))}</span></span>
          <span class="btn btn-sm btn-ghost" aria-hidden="true">${esc(t("ver.replace"))}</span>
        </span>`
      : `<span class="dz-empty row"><span class="dz-ic sm">${icon("upload")}</span><span class="dz-t">${esc(t("red.slot_drop"))}</span></span>`}
    </label>
    ${resHTML}
  </div>`;
}
function assignFile(slot, file) {
  freeSlot(slot);
  slot.file = file;
  slot.url = /^image\//.test(file.type) ? URL.createObjectURL(file) : null;
  slot.result = null; slot.rurl = null; slot.rurlDl = null;
}
function accepts(sp, f) {
  const fm = (sp.formats || []).map((x) => x.toLowerCase());
  const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  return isPdf ? fm.includes("pdf") : fm.some((x) => /jpe?g|png|webp/.test(x));
}
function autoAssign(files) {
  const slots = S.red.slots;
  const rules = [
    [/sign|sig\b|sgn/i, /sign/i],
    [/thumb|finger|(^|[^a-z])(lti|rti)([^a-z]|$)/i, /thumb|finger/i],
    [/photo|pic|passport|face|selfie|img|image|dsc|pxl/i, /photo|pic|image/i],
    [/mark|result|10th|12th|class/i, /mark|class|10|12|result/i],
    [/cert|caste|categ|obc|ews|pwd|disab|domicile|income|\bsc\b|\bst\b/i, /cert|caste|categ|pwd|disab|domicile|income/i],
  ];
  let n = 0;
  const rest = [];
  for (const f of files) {
    let target = null;
    for (const [fre, sre] of rules) {
      if (fre.test(f.name)) { target = slots.find((s) => !s.file && (sre.test(s.spec.key) || sre.test(s.spec.label))); if (target) break; }
    }
    if (target) { assignFile(target, f); n++; } else rest.push(f);
  }
  for (const f of rest) {
    const empt = slots.filter((s) => !s.file);
    const target = empt.find((s) => accepts(s.spec, f)) || empt[0];
    if (target) { assignFile(target, f); n++; }
  }
  return n;
}
function wireRedWork(ex) {
  const box = $("#red-work");
  const refresh = () => renderRedWork();
  // custom slot form
  $("#custom-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const label = String(fd.get("label") || "").trim();
    const num = (k) => { const v = parseNum(fd.get(k)); return v && !isNaN(v) ? Math.round(v) : null; };
    const max = num("max_kb");
    if (!label || !max) { toast(isHi() ? "नाम और अधिकतम KB लिखें।" : "Enter a name and the max KB.", "error"); return; }
    const fmt = String(fd.get("format"));
    S.red.slots.push({ spec: { key: `custom_${S.red.slots.length + 1}`, label, formats: fmt === "jpg" ? ["jpg", "jpeg"] : [fmt], min_kb: num("min_kb"), max_kb: max, width: num("width"), height: num("height"), aspect: null, notes: "" }, file: null, url: null, result: null });
    refresh();
  });
  // drop all
  const da = $("#dropall");
  if (da) {
    const take = (files) => {
      files = Array.from(files || []).filter((f) => { if (f.size > 20 * 1024 * 1024) { toast(t("ver.too_big", { name: f.name }).replace("5 MB", "20 MB"), "error"); return false; } return true; });
      if (!files.length) return;
      const n = autoAssign(files);
      S.red.done = false;
      refresh();
      toast(t("red.assigned", { n }), "success", 2500);
    };
    $("#dropall-in").addEventListener("change", (e) => take(e.target.files));
    da.addEventListener("dragover", (e) => { e.preventDefault(); da.classList.add("drag"); });
    da.addEventListener("dragleave", () => da.classList.remove("drag"));
    da.addEventListener("drop", (e) => { e.preventDefault(); da.classList.remove("drag"); take(e.dataTransfer.files); });
  }
  $$(".slot", box).forEach((el) => {
    const i = Number(el.dataset.i);
    const s = S.red.slots[i];
    const inp = el.querySelector(".slot-in");
    inp.addEventListener("change", () => { const f = inp.files[0]; if (f) { assignFile(s, f); refresh(); } });
    const dz = el.querySelector(".slot-dz");
    dz.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add("drag"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
    dz.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.remove("drag"); const f = e.dataTransfer.files[0]; if (f) { assignFile(s, f); refresh(); } });
    el.querySelector(".slot-del")?.addEventListener("click", () => { freeSlot(s); S.red.slots.splice(i, 1); refresh(); });
  });
  // fill in result download URLs
  S.red.slots.forEach((s) => { if (s.result && s.result.blob && !s.rurlDl) s.rurlDl = URL.createObjectURL(s.result.blob); });
  $$(".slot", box).forEach((el) => { const s = S.red.slots[Number(el.dataset.i)]; const a = el.querySelector(".cmp-dl"); if (a && s.rurlDl) a.href = s.rurlDl; });

  $("#rb-reset")?.addEventListener("click", () => { S.red.slots.forEach((s) => { freeSlot(s); if (s.rurlDl) URL.revokeObjectURL(s.rurlDl); s.file = s.url = s.result = s.rurl = s.rurlDl = null; }); refresh(); });
  $("#rb-go")?.addEventListener("click", () => reduceAllNow(ex));
  $("#rb-zip")?.addEventListener("click", async () => {
    const done = S.red.slots.filter((s) => s.result && s.result.blob).map((s) => s.result);
    if (!done.length) return;
    try {
      const blob = await M.reducer.zipResults(done, `${ex.id}-adhikaar-files.zip`);
      downloadBlob(blob, `${ex.id}-adhikaar-files.zip`);
    } catch (e) { console.error(e); toast(t("common.error"), "error"); }
  });
}
async function reduceAllNow(ex) {
  if (S.red.busy) return;
  const targets = S.red.slots.filter((s) => s.file);
  if (!targets.length) { toast(t("red.nofiles"), "error"); return; }
  S.red.busy = true;
  const go = $("#rb-go"); go.disabled = true; go.classList.add("busy");
  const prog = $("#rb-prog"); prog.hidden = false;
  const bar = prog.querySelector("span");
  const st = $("#rb-status");
  st.innerHTML = `<span class="spinner sm"></span>${esc(t("red.reducing", { i: 1, n: targets.length }))}`;
  $$(".exam-card").forEach((b) => b.setAttribute("aria-disabled", "true"));
  try {
    const items = targets.map((s) => ({ file: s.file, spec: s.spec, examId: ex.id === "custom" ? undefined : ex.id }));
    const results = await M.reducer.reduceAll(items, (done, total) => {
      bar.style.width = `${Math.round((done / total) * 100)}%`;
      if (done < total) st.innerHTML = `<span class="spinner sm"></span>${esc(t("red.reducing", { i: done + 1, n: total }))}`;
    });
    (results || []).forEach((r, i) => {
      const s = targets[i]; if (!s) return;
      if (s.rurl) URL.revokeObjectURL(s.rurl);
      if (s.rurlDl) URL.revokeObjectURL(s.rurlDl);
      s.rurlDl = null;
      s.result = r || { ok: false, message: t("red.err"), originalSize: s.file.size, finalSize: s.file.size };
      s.rurl = r && r.blob && /^image\//.test(r.blob.type) ? URL.createObjectURL(r.blob) : null;
    });
    S.red.done = true;
    const okN = (results || []).filter((r) => r && r.ok).length;
    announce(t("red.done", { ok: okN, n: targets.length }));
  } catch (e) {
    console.error(e);
    toast(`${t("red.err")} ${e && e.message ? e.message : ""}`, "error");
  } finally {
    S.red.busy = false;
    $$(".exam-card").forEach((b) => b.removeAttribute("aria-disabled"));
    renderRedWork();
    const first = $(".slot.is-ok, .slot.is-warn");
    first && first.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
  }
}

/* ================================================================== ABOUT */
async function viewAbout(main) {
  const arch = [1, 2, 3, 4, 5, 6].map((i) => ({ n: t(`about.arch_${i}`), b: t(`about.arch_${i}b`) }));
  main.innerHTML = `
  <section class="page-hero about-hero">
    <div class="hero-motif" aria-hidden="true"></div>
    <div class="wrap-mid">
      <p class="eyebrow">${icon("sparkle")}अधिकार · Adhikaar</p>
      <h1 class="h1">${esc(t("about.title"))}</h1>
      <p class="lead">${esc(t("about.lead"))}</p>
    </div>
  </section>
  <section class="wrap-mid about">
    <div class="about-pair">
      <article class="about-card"><span class="a-ic warn">${icon("alert")}</span><h2 class="h3">${esc(t("about.problem_t"))}</h2><p>${esc(t("about.problem_b"))}</p></article>
      <article class="about-card"><span class="a-ic ok">${icon("sparkle")}</span><h2 class="h3">${esc(t("about.mission_t"))}</h2><p>${esc(t("about.mission_b"))}</p></article>
    </div>
    <article class="about-sec" id="privacy">
      <h2 class="h2">${icon("shield")}${esc(t("about.data_t"))}</h2>
      <ul class="check-list">${[1, 2, 3, 4, 5].map((i) => `<li>${icon("check")}<span>${esc(t(`about.data_${i}`))}</span></li>`).join("")}</ul>
      <button type="button" class="btn btn-ghost btn-sm" id="clear-data">${icon("trash")}${esc(t("about.clear"))}</button>
    </article>
    <article class="about-sec">
      <h2 class="h2">${icon("cloud")}${esc(t("about.arch_t"))}</h2>
      <p>${esc(t("about.arch_b"))}</p>
      <div class="arch" role="img" aria-label="Amplify Hosting → API Gateway → Lambda → DynamoDB, zero-disk processing and Amazon Bedrock">
        <div class="arch-col">
          <div class="arch-node user">${icon("phone")}<b>${isHi() ? "आपका फ़ोन" : "Your phone"}</b><span>${isHi() ? "ब्राउज़र · ऑफ़लाइन नियम-इंजन" : "Browser · offline rule engine"}</span></div>
        </div>
        <span class="arch-arrow" aria-hidden="true">${icon("arrowR")}</span>
        <div class="arch-col">
          <div class="arch-node">${icon("layers")}<b>${esc(arch[0].n)}</b><span>${esc(arch[0].b)}</span></div>
          <div class="arch-node">${icon("zap")}<b>${esc(arch[1].n)}</b><span>${esc(arch[1].b)}</span></div>
        </div>
        <span class="arch-arrow" aria-hidden="true">${icon("arrowR")}</span>
        <div class="arch-col">
          <div class="arch-node accent">${icon("sparkle")}<b>${esc(arch[2].n)}</b><span>${esc(arch[2].b)}</span></div>
        </div>
        <span class="arch-arrow" aria-hidden="true">${icon("arrowR")}</span>
        <div class="arch-col">
          <div class="arch-node">${icon("layers")}<b>${esc(arch[3].n)}</b><span>${esc(arch[3].b)}</span></div>
          <div class="arch-node">${icon("lock")}<b>${esc(arch[4].n)}</b><span>${esc(arch[4].b)}</span></div>
          <div class="arch-node">${icon("fileCheck")}<b>${esc(arch[5].n)}</b><span>${esc(arch[5].b)}</span></div>
        </div>
      </div>
    </article>
    <article class="about-sec">
      <h2 class="h2">${icon("users")}${esc(t("about.team_t"))}</h2>
      <p>${esc(t("about.team_b"))}</p>
      <ul class="team">${["R Akshay", "NM Srivinu", "Suganthan S", "Aswin S"].map((n, i) => `<li><span class="avatar av-${i}" aria-hidden="true">${n.split(" ").reduce((a, b) => (b.length > a.length ? b : a))[0]}</span><span><b>${n}</b><span class="muted tiny">${["Frontend & design", "Backend & AWS", "Data & research", "Rules engine"][i]}</span></span></li>`).join("")}</ul>
    </article>
    <article class="about-sec disclaimer">
      <h2 class="h3">${icon("info")}${esc(t("about.disclaimer_t"))}</h2>
      <p>${esc(t("about.disclaimer_b"))}</p>
    </article>
  </section>`;
  $("#clear-data").addEventListener("click", () => {
    S.profile = {}; S.results = null; S.haveDocs = {};
    store.del(KEYS.profile); store.del(KEYS.results); store.del(KEYS.docs);
    S.wiz = { current: null, history: [], dir: "fwd" };
    renderChrome();
    toast(t("about.cleared"), "success");
  });
  if (location.hash.includes("#privacy")) setTimeout(() => $("#privacy")?.scrollIntoView(), 50);
}

/* ================================================================== 404 */
function notFoundHTML(msg) {
  return `<section class="wrap page-pad"><div class="empty">
    <div class="empty-ic">${icon("help")}</div>
    <h1 class="h2">${esc(msg || t("nf.title"))}</h1><p class="muted">${esc(t("nf.body"))}</p>
    <div class="btn-row center"><a class="btn btn-primary" href="#/">${icon("home")}${esc(t("common.home"))}</a>${S.results ? `<a class="btn btn-ghost" href="#/results">${esc(t("nav.results"))}</a>` : ""}</div>
  </div></section>`;
}
function viewNotFound(main) { main.innerHTML = notFoundHTML(); }

/* ================================================================== boot */
async function boot() {
  setLang(getLang());
  $("#lang-btn").addEventListener("click", toggleLang);
  $("#theme-btn").addEventListener("click", toggleTheme);
  $("#menu-btn").addEventListener("click", () => setSideNav(!$("#side-nav").classList.contains("open")));
  $("#side-close").addEventListener("click", () => { setSideNav(false); $("#menu-btn").focus(); });
  $("#side-backdrop").addEventListener("click", () => setSideNav(false));
  $("#top-nav").addEventListener("click", (e) => { if (e.target.closest("a") && !isDesktop()) setSideNav(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#side-nav").classList.contains("open")) { setSideNav(false); $("#menu-btn").focus(); } });
  $("#text-size").addEventListener("click", (e) => { const btn = e.target.closest("button[data-size]"); if (btn) setTextSize(btn.dataset.size); });
  try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderChrome); } catch (_) {}
  await loadModules();
  const missing = Object.entries(M).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) console.warn("[adhikaar] missing modules:", missing.join(", "));
  window.addEventListener("hashchange", router);
  window.addEventListener("unhandledrejection", (e) => { console.error(e.reason); });
  let wasDesktop = isDesktop();
  window.addEventListener("resize", () => {
    const d = isDesktop();
    if (d !== wasDesktop) { wasDesktop = d; if ((parseHash().parts[0] || "") === "scheme") { S.mainView = null; router(); } }
  });
  await router();
}
boot();
