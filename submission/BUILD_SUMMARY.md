# Adhikaar — Build Summary

Techfest 2026-27 · Campus to Cloud Hackathon (AWS)
Team: R Akshay · NM Srivinu · Suganthan S · Aswin S

| | |
|---|---|
| **Live app** | https://main.d3dlb2xwe00s62.amplifyapp.com |
| **Backend API** | https://ijbf0vlc6d.execute-api.ap-south-1.amazonaws.com (try `/health`) |
| **Code** | https://github.com/AkshayRamesh289/adhikaar-techfest-2026 |
| **Region** | ap-south-1 (Mumbai): lowest latency for Indian users, and data stays in India |
| **Account** | AWS Free plan; expected bill at hackathon scale ₹0 |

---

## 1. What we built

A fully serverless web app with three features:

1. **Verify my documents (the starting point).** The user picks a scheme or scholarship, can answer only that scheme's 2–6 questions for an instant "Am I eligible?" result, then uploads its required documents. Each document's text is read by OCR and checked against the scheme's rules (income limit, category, marks, state, validity, name match); missing required documents are flagged.
2. **Eligibility check.** Adaptive questions (blank each time) are matched by a rule engine against 56 schemes, scholarships and exams (47 central and 9 Tamil Nadu), with reasons for every result.
3. **Batch exam file reducer.** Photos, signatures and certificates are resized for 10 exam and portal presets (JEE Main, NEET, CUET, CLAT, GATE, UPSC, SSC, TNPSC, NSP, TN e-Sevai) plus a custom option. This runs fully in the browser.

## 2. Architecture

```
Citizen's phone browser (EN / हिंदी, mobile-first)
   │
   ├── AWS Amplify Hosting ............ static website over HTTPS + CDN
   │      (file reducer runs here, in the browser: files never leave the phone)
   │
   ├── Amazon API Gateway (HTTP API) .. /health /schemes /eligibility /upload-url /verify
   │      └── AWS Lambda (Python 3.12, arm64) — router, rule engine, OCR parsers, checks
   │             ├── Amazon DynamoDB ... scheme catalogue and eligibility rules
   │             ├── Amazon S3 ......... temporary document uploads (private, auto-deleted after 1 day)
   │             └── Amazon Textract ... OCR of certificates, marksheets, ID cards
   │
   └── PUT file directly to S3 using a 5-minute presigned URL

Infrastructure as code: AWS SAM / CloudFormation · Logs: Amazon CloudWatch · Permissions: AWS IAM
```

**Per-scheme quick check:** the questions shown are derived from the fields used in that scheme's rule tree, and the same three-valued engine evaluates the answers in the browser — instantly, with nothing sent anywhere.

**Eligibility flow:** `POST /eligibility` → Lambda evaluates every scheme's rule tree with three-valued logic (pass / fail / unknown) → returns *eligible* and *maybe* results with reasons.

**Document flow:** `POST /upload-url` → the browser uploads directly to S3 → `POST /verify` → Lambda reads the file and calls Textract `DetectDocumentText`. Document-specific parsers (Aadhaar, income, caste, marksheet, domicile, disability, passbook, ration card) pull out fields. These are checked against the scheme's own limits and the user's answers, giving ✅ / ⚠️ / ❌ per check.

## 3. AWS services and why we chose each

| Service | Role in Adhikaar | Why |
|---|---|---|
| **AWS Amplify Hosting** | Hosts the static frontend with HTTPS and CDN | No servers for a static site; free TLS; one-command deploys |
| **Amazon API Gateway (HTTP API)** | Public JSON API, CORS, throttling (10 req/s, burst 20) | The cheapest, lowest-latency API Gateway type; throttling protects the Free Tier from abuse |
| **AWS Lambda** (Python 3.12, arm64, 256 MB) | One function with an internal router: rule engine, presigning, OCR parsing, checks | Pay per request and scales to zero; Graviton (arm64) is about 20% cheaper; one function means one cold start |
| **Amazon DynamoDB** (on-demand) | Scheme catalogue and rules | Serverless with no capacity planning; schemes are updated by re-seeding data, with no code redeploy |
| **Amazon S3** | Temporary storage for uploaded documents | Presigned URLs let phones upload directly (no Lambda payload limits); private, encrypted, HTTPS-only, with a lifecycle rule deleting every file after 1 day |
| **Amazon Textract** | OCR for certificates, marksheets, Aadhaar, passbooks | Managed OCR that handles phone photos and PDFs, with no ML model to host; available in Mumbai |
| **AWS IAM** | Least-privilege role for the Lambda | Lambda may only read the schemes table, read and write `uploads/*` in our bucket, and call Textract |
| **Amazon CloudWatch Logs** | Lambda logs | 7-day retention, so cost stays near zero and data isn't kept longer than needed |
| **AWS SAM / CloudFormation** | Whole backend defined in `backend/template.yaml` | Reproducible: `deploy.sh` builds everything in one command, and `sam delete` removes it |

## 4. Resilience: it keeps working when a service can't be reached

- The **same rule engine** is written in JavaScript (browser) and Python (Lambda), and gives identical results on 300 random test profiles. If the API can't be reached, eligibility still works offline.
- If Textract is unavailable, the API returns HTTP 503 and the site **automatically switches to on-device OCR** (Tesseract.js). The user still gets a document check.
- *Current status:* our AWS account is newly created on the Free plan, and Textract is still returning `SubscriptionRequiredException` while the account activates. The Textract integration is deployed, and live document checks fall back to on-device OCR until activation completes.

## 5. Privacy and security

- **No login and no personal-data database.** Answers stay in the user's browser and are sent only with a request; the backend never stores them.
- **Uploads** are private (Block Public Access, SSE-S3 encryption, HTTPS-only bucket policy), presigned URLs expire in 5 minutes, and files **auto-delete after 1 day**.
- **Aadhaar and bank numbers are masked** (`XXXX XXXX 1234`) before leaving Lambda and are never logged. The Aadhaar checksum is verified locally, with no external lookup.
- `/verify` only accepts keys under `uploads/<uuid>/`, rejects files over 5 MB, and only signs JPG / PNG / PDF uploads.
- Results are labelled as a **pre-check**; the issuing department does the final verification.

## 6. Quality

- **159 backend tests** (pytest) covering the rule engine, OCR field extractors, verifier, API handler and seeding.
- Frontend tests for the rule engine, local verifier and questionnaire, plus a browser smoke test for the file reducer.
- One-command, repeatable deployment (`bash deploy.sh`): SAM stack → DynamoDB seed → frontend wired to the API → Amplify publish.

## 7. Cost

At about 1,000 users: roughly 5,000 Lambda invocations, 5,000 API calls, a few hundred Textract pages and a few MB in S3 (deleted daily). All of this is within Free Tier allowances, so the **expected bill is ₹0**.

## 8. Next steps on AWS

- **Amazon Translate / Polly / Transcribe** for Tamil and other Indian languages, read-aloud results and voice input
- **Amazon EventBridge + SNS** for scheme deadline reminders by SMS or WhatsApp
- **Amazon Cognito** (optional) so users can save profiles across devices
- **AWS WAF** in front of API Gateway when traffic grows
