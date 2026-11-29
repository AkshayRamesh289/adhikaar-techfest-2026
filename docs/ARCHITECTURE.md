# Adhikaar — Architecture & Build Summary

*Adhikaar* helps Indian citizens find the government schemes, scholarships and entrance exams they qualify for,
and pre-checks their documents (name, income limit, category, validity…) **before** they apply, so
applications are not rejected over avoidable mistakes. It is fully serverless and runs inside the AWS Free Tier.

## Diagram

```mermaid
flowchart LR
    U["Citizen<br/>(phone browser)"] -->|HTTPS| AMP["AWS Amplify Hosting<br/>static site (HTML/JS, EN + हिंदी)"]
    U -->|"fetch JSON"| APIGW["Amazon API Gateway<br/>HTTP API · CORS · throttling"]
    APIGW --> L["AWS Lambda (Python 3.12, arm64)<br/>router · rule engine · extractors · verifier"]
    L -->|"Scan (cached 5 min)"| DDB[("Amazon DynamoDB<br/>Schemes table")]
    L -->|"presign PUT / GetObject"| S3[("Amazon S3<br/>uploads bucket<br/>SSE · private · 1-day expiry")]
    U -. "PUT file via presigned URL" .-> S3
    L -->|"DetectDocumentText (bytes)"| TX["Amazon Textract<br/>OCR"]
    L --> CW["Amazon CloudWatch Logs<br/>7-day retention"]
    SAM["AWS SAM / CloudFormation<br/>infrastructure as code"] -. deploys .-> APIGW & L & DDB & S3
```

### Request flows

1. **Eligibility** — `POST /eligibility {profile}` → Lambda evaluates every scheme's rule tree with three-valued
   logic (pass / fail / unknown) → returns *eligible* and *maybe* results, sorted, with the reasons that passed,
   failed or are unknown. The same engine also runs in the browser, so the site works offline/demo mode.
2. **Document check**
   1. `POST /upload-url {fileName, contentType}` → Lambda validates the type (JPG/PNG/PDF), creates key
      `uploads/<uuid>/<safe-name>` and returns a 5-minute presigned S3 `PUT` URL.
   2. The browser uploads the file **directly to S3** (it never passes through Lambda/API Gateway).
   3. `POST /verify {schemeId, profile, documents:[{key, docType}]}` → Lambda reads each object (≤ 5 MB),
      sends the bytes to Textract `DetectDocumentText`, parses the LINE text with document-specific extractors
      (Aadhaar, income, caste/community, marksheet, domicile, disability, bank passbook, ration card) and runs the
      checks against limits taken from the scheme's own rules (income ≤ ₹2,50,000, category ∈ {SC}, marks ≥ 50%,
      state = TN, age range, disability ≥ 40/80%) and the user's profile → ✅ / ⚠️ / ❌ per check.

## AWS services and why

| Service | What it does in Adhikaar | Why this choice |
|---|---|---|
| **AWS Amplify Hosting** | Serves the static frontend (HTML/CSS/ES modules) over HTTPS with a global CDN | Zero-config hosting, drag-and-drop or Git deploys, free TLS; no servers for a static site |
| **Amazon API Gateway (HTTP API)** | Public REST endpoints `/health /schemes /eligibility /upload-url /verify`, CORS, rate limiting | HTTP APIs are the cheapest/lowest-latency API Gateway type; built-in CORS and throttling (10 req/s, burst 20) protect the Free Tier |
| **AWS Lambda** (Python 3.12, arm64, 256 MB) | One function with an internal router: rule engine, presigning, OCR parsing, checks | Pay per request, scales to zero; arm64 (Graviton) is ~20% cheaper; a single function means one cold start and simple code sharing |
| **Amazon DynamoDB** (on-demand) | Stores the scheme catalogue (`id` partition key) | Serverless, no capacity planning, always-free 25 GB; schemes can be updated by re-running `seed.py` without redeploying code |
| **Amazon S3** | Temporary storage for uploaded documents | Presigned URLs let phones upload directly (no Lambda payload limits); Block Public Access, SSE-S3 encryption, TLS-only policy, and a lifecycle rule that deletes every file after 1 day |
| **Amazon Textract** | OCR (`DetectDocumentText`) of certificates, marksheets, Aadhaar, passbooks | Managed OCR that handles phone photos and PDFs well, no ML model to host; available in Mumbai (ap-south-1) |
| **AWS IAM** | Least-privilege execution role | Lambda may only: read the Schemes table, `PutObject`/`GetObject` under `uploads/*` in our bucket, and call `textract:DetectDocumentText` |
| **Amazon CloudWatch Logs** | Lambda logs for debugging | 7-day retention keeps cost at zero and avoids keeping data longer than needed |
| **AWS SAM / CloudFormation** | Infrastructure as code (`backend/template.yaml`) | One command (`sam deploy`) creates everything reproducibly; `sam delete` removes it all |
| **AWS Budgets** | $1 / zero-spend alert | Safety net for a student account |

Region: **ap-south-1 (Mumbai)** — lowest latency for Indian users and keeps data in India.

## Privacy & security

- **No accounts, no PII database.** The profile lives in the user's browser (`localStorage`) and is sent only
  with a request; the backend never writes it anywhere.
- **Uploads auto-delete after 1 day** (S3 lifecycle rule) and are private (Block Public Access, bucket-owner-enforced,
  SSE-S3 encryption at rest, HTTPS-only bucket policy). Presigned upload URLs expire in **5 minutes**.
- **Aadhaar numbers are masked** (`XXXX XXXX 1234`) before leaving the Lambda; bank account numbers likewise
  (`XXXXXXXX9012`). Full numbers are never returned or logged. The Aadhaar checksum (Verhoeff) is verified
  locally — no UIDAI lookup is made.
- `/verify` only accepts keys under `uploads/<uuid>/…` (no path traversal, no other prefixes) and rejects objects
  over 5 MB; only JPG / PNG / PDF uploads are signed.
- Textract is called synchronously with the document bytes (nothing is stored by our code). Amazon Textract may
  retain content for service improvement unless you opt out — for production, enable an **AI services opt-out
  policy** in AWS Organizations.
- Results are a **pre-check**, not certification: every response carries a disclaimer that the issuing department
  performs final verification.

## Code map

| Path | Purpose |
|---|---|
| `backend/template.yaml` | SAM template (API, Lambda, table, bucket, IAM, logs, outputs) |
| `backend/functions/app.py` | Lambda entry point and router, CORS headers, input validation, presigned URLs |
| `backend/functions/rules.py` | Three-valued rule engine (mirrors `frontend/js/engine.js`), scheme loading with DynamoDB → bundled JSON fallback |
| `backend/functions/extractors.py` | OCR text → fields (Indian dates, ₹ amounts incl. lakh / words, state names, categories, fuzzy names, Verhoeff) |
| `backend/functions/verify.py` | Per-document checks and the VerifyResponse |
| `backend/scripts/seed.py` | Loads `data/schemes.json` into DynamoDB |
| `backend/tests/` | Offline pytest suite (fake S3/Textract) |

## Cost at hackathon scale

With ~1,000 users: ~5,000 Lambda invocations, ~5,000 API calls, a few hundred Textract pages and a few MB in S3
(deleted daily) — all within Free Tier allowances; expected bill **₹0**.
