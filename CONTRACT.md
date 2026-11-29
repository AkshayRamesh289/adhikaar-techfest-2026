# Adhikaar — Shared Build Contract

> **Adhikaar** — *Your rights, your schemes, your documents, in one place.*
> Hackathon: Techfest 2026-27 Campus to Cloud (AWS). Deadline 30 Nov 2026 11:59 PM IST.
> Every agent MUST follow this contract exactly so the pieces fit together without edits.

## 1. Repository layout & ownership

```
adhikaar/
├── CONTRACT.md                 (this file — read-only for agents)
├── data/                       DATA AGENT
│   ├── schemes.json            schemes + scholarships + entrance exams (eligibility rules)
│   ├── exams.json              per-exam upload file specs (for the File Reducer)
│   └── doc_types.json          document type catalogue
├── frontend/                   static site, NO build step, deployed on AWS Amplify Hosting
│   ├── index.html              UI AGENT
│   ├── css/styles.css          UI AGENT
│   ├── js/app.js               UI AGENT   (router, views, rendering, event wiring)
│   ├── js/i18n.js              UI AGENT   (EN + HI UI strings)
│   ├── js/config.js            FRONTEND-LOGIC AGENT
│   ├── js/questions.js         FRONTEND-LOGIC AGENT
│   ├── js/engine.js            FRONTEND-LOGIC AGENT
│   ├── js/data.js              FRONTEND-LOGIC AGENT
│   ├── js/api.js               FRONTEND-LOGIC AGENT
│   ├── js/reducer.js           FRONTEND-LOGIC AGENT
│   ├── data/                   copy of /data/*.json (copied by integrator; data.js fetches from here)
│   └── assets/                 UI AGENT (svg logo, favicon)
├── backend/                    BACKEND AGENT (AWS SAM, Python 3.12)
│   ├── template.yaml
│   ├── functions/…             Lambda handlers + shared rules engine + extractors
│   ├── scripts/seed.py         loads /data/schemes.json into DynamoDB
│   └── tests/                  pytest, runs offline (no AWS needed)
└── docs/                       BACKEND AGENT writes docs/DEPLOY.md + docs/ARCHITECTURE.md
```
Never write files owned by another agent. Plain ES modules in the browser (`<script type="module">`), no npm build.
Allowed CDNs (pin exact versions): `cdn.jsdelivr.net/npm/`, `cdnjs.cloudflare.com`, `unpkg.com`. Fonts: Google Fonts.

## 2. User profile (answers to the questionnaire)

All fields optional; missing = `null`/absent = "unknown".

| field | type | values |
|---|---|---|
| `name` | string | full name as on documents (used for name-match checks) |
| `age` | int | years |
| `gender` | enum | `male` `female` `transgender` |
| `state` | enum | 2-letter code: AN AP AR AS BR CH CG DN DL GA GJ HR HP JK JH KA KL LA LD MP MH MN ML MZ NL OD PY PB RJ SK TN TS TR UP UK WB |
| `area` | enum | `rural` `urban` |
| `annual_income` | int | family annual income in INR |
| `category` | enum | `General` `EWS` `OBC` `SC` `ST` |
| `minority` | bool | belongs to notified minority religion |
| `disability` | bool | |
| `disability_percent` | int | 0–100 |
| `is_student` | bool | |
| `education_level` | enum | `none` `class_1_8` `class_9_10` `class_11_12` `diploma` `ug` `pg` `phd` — the level the person is *currently studying in* (students) or *highest completed* (others) |
| `last_exam_percent` | number | marks % in last qualifying exam |
| `occupation` | enum | `student` `farmer` `labourer` `unemployed` `salaried` `self_employed` `homemaker` `other` |
| `bpl` | bool | has BPL / ration (AAY/PHH) card |
| `land_acres` | number | agricultural land owned |
| `marital_status` | enum | `single` `married` `widowed` `divorced` |

## 3. `data/schemes.json`

```json
{
  "version": "2026-11-29",
  "items": [
    {
      "id": "pm-kisan",
      "type": "scheme",                     // "scheme" | "scholarship" | "exam"
      "name": "PM-KISAN Samman Nidhi",
      "name_hi": "प्रधानमंत्री किसान सम्मान निधि",
      "category": "agriculture",            // agriculture|education|health|housing|women|pension|employment|business|disability|social_welfare|exam
      "level": "central",                   // "central" | "state"
      "state": null,                        // state code if level == "state"
      "ministry": "Ministry of Agriculture & Farmers Welfare",
      "summary": "One-line description.",
      "benefits": "₹6,000 per year in three instalments via DBT.",
      "eligibility_text": ["Human-readable bullet", "..."],
      "rules": {                            // see §4
        "all": [
          { "field": "occupation", "op": "eq", "value": "farmer", "label": "You are a farmer" },
          { "field": "land_acres", "op": "gt", "value": 0, "label": "You own cultivable land" }
        ]
      },
      "documents": [
        { "type": "aadhaar", "required": true },
        { "type": "land_record", "required": true }
      ],
      "apply_url": "https://pmkisan.gov.in/",
      "source_url": "https://www.myscheme.gov.in/schemes/pm-kisan",
      "deadline": "Open all year",          // free text
      "exam_spec_id": null,                 // for type=="exam": id in exams.json
      "tags": ["farmer", "dbt"]
    }
  ]
}
```

## 4. Rule language (implemented identically in JS `engine.js` and Python backend)

A rule node is either a **group** `{ "all": [nodes] }` / `{ "any": [nodes] }` or a **condition**
`{ "field", "op", "value", "label" }`.

Ops: `eq`, `neq`, `in` (value is array), `not_in`, `lt`, `lte`, `gt`, `gte`, `between` (inclusive `[min,max]`), `is_true`, `is_false` (no value).

Three-valued evaluation — each node returns `pass` | `fail` | `unknown`:
- condition: field missing / `null` / `""` → `unknown`; else compare → `pass`/`fail`.
- `all`: any child `fail` → `fail`; else any `unknown` → `unknown`; else `pass`.
- `any`: any child `pass` → `pass`; else any `unknown` → `unknown`; else `fail`.
- Empty/absent `rules` → `pass`.

Scheme status: root `pass` → `"eligible"`, `unknown` → `"maybe"`, `fail` → `"not_eligible"`.

**Result object** (same from JS engine and backend `POST /eligibility`):
```json
{
  "id": "pm-kisan", "name": "...", "name_hi": "...", "type": "scheme", "category": "agriculture",
  "level": "central", "state": null, "summary": "...", "benefits": "...",
  "apply_url": "...", "source_url": "...", "deadline": "...", "exam_spec_id": null,
  "documents": [ { "type": "aadhaar", "required": true } ],
  "eligibility_text": ["..."],
  "status": "eligible",
  "reasons": ["You are a farmer"],          // labels of conditions that passed
  "failed":  [],                             // labels of conditions that failed
  "unknown": [],                             // labels of conditions with unknown fields
  "score": 1.0                               // passed / (passed+failed+unknown), 1.0 if no conditions
}
```
Collect labels from ALL condition leaves (inside `any` groups too). `evaluateAll` returns only `eligible` + `maybe`, sorted: status (eligible first), then score desc, then name asc.
Also skip state schemes whose `state` ≠ profile.state (when profile.state known) → treated as `not_eligible`.

## 5. `data/doc_types.json`

```json
{ "items": [
  { "type": "aadhaar", "label": "Aadhaar Card", "label_hi": "आधार कार्ड",
    "verifiable": true, "validity_months": null,
    "checks": ["name_match", "aadhaar_number", "dob_or_age"] },
  { "type": "income_certificate", "label": "Income Certificate", "label_hi": "आय प्रमाण पत्र",
    "verifiable": true, "validity_months": 12,
    "checks": ["name_match", "income_limit", "issue_date_validity"] }
]}
```
Required types (add more if needed): `aadhaar`, `income_certificate`, `caste_certificate`, `domicile_certificate`, `marksheet`, `bank_passbook`, `photo`, `signature`, `ration_card`, `disability_certificate`, `land_record`, `fee_receipt`, `bonafide_certificate`, `birth_certificate`.
Check ids: `name_match`, `aadhaar_number`, `dob_or_age`, `income_limit`, `issue_date_validity`, `category_match`, `state_match`, `marks_threshold`, `disability_percent`, `ifsc_present`, `account_number_present`.

## 6. `data/exams.json` (File Reducer specs)

```json
{ "items": [
  { "id": "neet-ug", "name": "NEET (UG)", "body": "National Testing Agency",
    "official_url": "https://neet.nta.nic.in/", "notice_note": "As per latest information bulletin; verify before upload.",
    "files": [
      { "key": "photo", "label": "Passport size photograph", "formats": ["jpg","jpeg"],
        "min_kb": 10, "max_kb": 200, "width": null, "height": null,
        "aspect": null, "notes": "White background, 80% face visible" },
      { "key": "signature", "label": "Signature", "formats": ["jpg","jpeg"], "min_kb": 4, "max_kb": 30,
        "width": null, "height": null, "aspect": null, "notes": "" },
      { "key": "category_cert", "label": "Category certificate", "formats": ["pdf"], "min_kb": 50, "max_kb": 300,
        "width": null, "height": null, "aspect": null, "notes": "" }
    ] }
]}
```
`width`/`height` in px (exact target, may be null); `aspect` like `"3.5:4.5"` (may be null). Include a generic `"custom"` exam with no files (UI lets user add slots manually).

## 7. Frontend logic module API (FRONTEND-LOGIC implements, UI consumes)

```js
// js/config.js
export const CONFIG = { API_BASE: "" /* "" => demo/offline mode */, APP_NAME: "Adhikaar" };

// js/data.js
export async function loadSchemes()  // -> items[] from ./data/schemes.json (cached)
export async function loadExams()    // -> items[] from ./data/exams.json
export async function loadDocTypes() // -> items[] from ./data/doc_types.json
export function docTypeLabel(type, lang = "en") // -> string

// js/questions.js
export const STATES = [ { code: "TN", name: "Tamil Nadu" }, ... ]   // all states/UTs
export const QUESTIONS = [
  { id: "age", type: "number", label: "How old are you?", label_hi: "...", min: 0, max: 120,
    help: "...", required: true, showIf: null },
  { id: "gender", type: "choice", options: [{ value: "female", label: "Female", label_hi: "..." }, ...] },
  { id: "state", type: "select", options: <STATES mapped> },
  { id: "is_student", type: "boolean", ... },
  { id: "education_level", type: "choice", showIf: (p) => true, ... },
  { id: "last_exam_percent", type: "number", showIf: (p) => p.is_student === true }, ...
]  // types: number | choice | select | boolean | text ; ~10–14 questions, adaptive via showIf(profile)
export function visibleQuestions(profile) // -> QUESTIONS filtered by showIf

// js/engine.js
export function evaluateNode(node, profile)        // -> {result:"pass"|"fail"|"unknown", reasons, failed, unknown}
export function evaluateScheme(scheme, profile)    // -> Result object (§4)
export function evaluateAll(schemes, profile)      // -> Result[] (eligible+maybe, sorted)

// js/api.js
export function isDemoMode()                        // CONFIG.API_BASE === ""
export async function checkEligibility(profile)     // backend POST /eligibility, falls back to local engine on error/demo
export async function verifyDocuments({ schemeId, profile, files })
   // files: [{ docType, file: File }]
   // live: POST /upload-url per file -> PUT to S3 -> POST /verify
   // demo: runs in-browser OCR with Tesseract.js (CDN, lazy-loaded) + same check logic in JS, so the feature works with no backend
   // -> VerifyResponse (§8)

// js/reducer.js
export async function reduceFile(file, spec, opts = {})
   // spec = exams.json file spec. Images: decode, crop/resize to width/height or aspect, export as JPEG/PNG per formats,
   // binary-search quality (and downscale if needed) to land within [min_kb, max_kb]. If below min_kb, upscale quality/size.
   // PDFs: if already within limits pass through; else re-render pages via pdf.js to JPEG at decreasing scale/quality and rebuild with pdf-lib/jsPDF.
   // Image -> PDF conversion when spec only allows pdf.
   // -> { ok, blob, name, originalSize, finalSize, width, height, format, message }
export async function reduceAll(items, onProgress)  // items: [{ file, spec }] -> results[] ; onProgress(doneCount, total, lastResult)
export async function zipResults(results, zipName)  // -> Blob (JSZip) ; triggers nothing, UI handles download
export function formatBytes(n)                      // "182 KB"
```

## 8. Backend HTTP API (API Gateway HTTP API, CORS `*`, JSON)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/health` | – | `{ "ok": true }` |
| GET | `/schemes` | – | `{ "items": [...] }` |
| POST | `/eligibility` | `{ "profile": {...} }` | `{ "results": [Result...], "count": n }` |
| POST | `/upload-url` | `{ "fileName": "a.jpg", "contentType": "image/jpeg", "docType": "income_certificate" }` | `{ "uploadUrl": "...", "key": "uploads/<uuid>/a.jpg", "expiresIn": 300 }` |
| POST | `/verify` | `{ "schemeId": "...", "profile": {...}, "documents": [ { "key": "...", "docType": "..." } ] }` | VerifyResponse |

**VerifyResponse**
```json
{
  "schemeId": "nsp-post-matric-sc",
  "overall": "pass",                         // pass | warn | fail
  "documents": [
    {
      "docType": "income_certificate",
      "label": "Income Certificate",
      "extracted": { "name": "RAVI KUMAR", "annual_income": 180000, "issue_date": "2026-03-14" },
      "checks": [
        { "id": "income_limit", "status": "pass", "message": "Income ₹1,80,000 is within the ₹2,50,000 limit" },
        { "id": "issue_date_validity", "status": "warn", "message": "Issued 8 months ago; valid for 12 months" }
      ],
      "status": "pass"
    }
  ],
  "disclaimer": "Adhikaar pre-checks document contents. It does not certify authenticity; final verification is done by the issuing department."
}
```
Limits used by checks come from the scheme's rules (e.g. `annual_income` `lte` value, `category` `in`, `last_exam_percent` `gte`, `state` `eq`).
Upload bucket has a 1-day lifecycle expiry. Max upload 5 MB. Textract `DetectDocumentText` (JPG/PNG/PDF single page).

## 9. Design direction (UI agent)

Warm, trustworthy, Indian civic feel — not a generic SaaS template. Mobile-first (most users on phones), large tap targets, high contrast,
works on low-end Android. Light + dark mode. Language toggle EN / हिंदी. Sections: Home (hero + 3 feature cards + how it works + trust/privacy),
Check Eligibility (one question per step, progress bar), Results (filter tabs: All / Schemes / Scholarships / Exams, cards with status chip,
reasons, "View details"), Detail drawer (benefits, eligibility, required documents, Apply on official site ↗, "Check my documents"),
Document Check (upload per required doc, results checklist ✅⚠️❌), File Reducer (pick exam → all slots at once → "Reduce all" → per-file before/after → Download ZIP),
About/Privacy. Hash routes: `#/`, `#/check`, `#/results`, `#/scheme/<id>`, `#/verify/<id>`, `#/reducer`, `#/about`.
Profile + results persisted in `localStorage` (wrapped in try/catch). Demo-mode banner when `isDemoMode()`.
