# Adhikaar — अधिकार

**Your rights, your schemes, your documents, in one place.**

Adhikaar helps ordinary Indians — farmers, students, parents, women, senior citizens and persons with disability —
find the government schemes, scholarships and entrance exams they are eligible for, pre-check their documents
before applying, and resize every exam upload file to the official limits in one click. No login, no agent fees,
English & हिंदी, built mobile-first on AWS.

> Built for **Techfest 2026-27 · Campus to Cloud Hackathon sponsored by AWS**.
> Independent student project — not affiliated with the Government of India. Always apply on the official portals linked in the app.

![Home](docs/screenshots/home-desktop-light.jpg)

**Working website:** https://main.d3dlb2xwe00s62.amplifyapp.com

## The problem

- Crores of rupees in welfare schemes and scholarships go unclaimed every year — usually not because people are
  ineligible, but because they never find out, or get stuck on documents.
- Families pay cyber-cafés / e-Sevai agents just to find a scheme or fill a form.
- Applications get rejected for avoidable reasons: expired income certificate, name mismatch, income over the limit.
- Every entrance exam (NEET, JEE, CUET, GATE, UPSC…) wants different photo/signature/certificate sizes in KB and pixels —
  students struggle with this at the last minute.

## What Adhikaar does

| Feature | How |
|---|---|
| **Verify my documents** (start here) | Pick a scheme or scholarship → optionally answer only its 2–6 questions for an instant *Am I eligible?* → upload each required document. Every document is checked against that scheme's rules, and missing required documents are flagged. |
| **Eligibility check** | 10–14 adaptive questions (blank every time) (age, state, income, category, studies, occupation…). A rule engine matches you against **56 central, Tamil Nadu and exam entries** and explains *why* you match, what failed and what's still unknown. |
| **Scheme details** | Benefits, eligibility, required-documents checklist, **official apply link** and **source link** (myScheme / NSP / ministry portals). |
| **Pre-check documents** | Load **Sample A** (problems) or **Sample B** (clean) in one click, or upload Aadhaar, 10th marksheet, income/caste certificate and bank passbook. Aadhaar is the anchor: a **side-by-side field comparison** highlights name / date-of-birth mismatches, expired certificates and **PFMS/NPCI DBT** bank problems (unseeded or minor account), gives a **0–100 readiness score**, masks the Aadhaar number on screen, and generates a **printable fix-pack** (one-and-same-person declaration, Aadhaar bank-seeding request). |
| **Batch file reducer** | Pick an exam → every required file slot shown at once with its official limits → drop all files → **Reduce all** → download one ZIP. Images are cropped/resized/compressed to the exact KB & pixel range; PDFs are compressed; images are converted to PDF where required. Runs fully in the browser — files never leave the device. |

**Pre-check documents** — Sample A: cross-document comparison, PFMS/NPCI bank audit and readiness score

![Pre-check documents](docs/screenshots/precheck-desktop-light.jpg)

<p>
<img src="docs/screenshots/documents-mobile-light.jpg" width="24%">
<img src="docs/screenshots/quick-eligibility-mobile-light.jpg" width="24%">
<img src="docs/screenshots/results-mobile-light.jpg" width="24%">
<img src="docs/screenshots/reducer-mobile-light.jpg" width="24%">
</p>

## Architecture (AWS Free Tier)

```
Browser (static site, EN/हिंदी, mobile-first)  ──  AWS Amplify Hosting  (working website)
   │  file reducer runs in-browser (privacy, zero cost)
   └── Amazon API Gateway (HTTP API)
          └── AWS Lambda (Python 3.12, arm64)
                 ├── Amazon DynamoDB   schemes & eligibility rules
                 └── Amazon Bedrock    Nova Lite reads documents in Lambda memory — never stored
                                       (Amazon Textract as backup; on-device OCR if AWS is unavailable)
       Amazon CloudWatch (logs)
```

Full details and the reasoning behind every service: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Step-by-step deployment for a new AWS account: [docs/DEPLOY.md](docs/DEPLOY.md).

The frontend works on its own in **demo mode** (`API_BASE: ""` in `frontend/js/config.js`): eligibility runs on the
same rule engine in the browser and documents are read with on-device OCR. Set `API_BASE` to the deployed API URL to
switch on the AWS backend.

## Repository layout

```
frontend/   static site (index.html, css/, js/, data/, assets/) — deploy this folder to Amplify
backend/    AWS SAM template + Lambda code (rules engine, Bedrock/Textract document reader, extractors, verifier) + tests + seed script
data/       schemes.json, exams.json, doc_types.json — the source data (copied into frontend/ and backend/)
docs/       DEPLOY.md, ARCHITECTURE.md, screenshots
CONTRACT.md shared data/API contract
```

## Run locally

```bash
cd frontend && python3 -m http.server 8080   # open http://localhost:8080
```

## Tests

```bash
python3 -m pytest backend/tests -q          # backend: rules engine, extractors, verifier, handler
node --test frontend/tests/*.test.mjs       # frontend: engine, local verifier, questions
node frontend/tests/smoke.cjs               # browser smoke test of the file reducer / OCR (needs Playwright)
```

The Python and JavaScript rule engines produce identical results (checked on 300 random profiles).

## Data & accuracy

Scheme rules, amounts and exam upload limits were compiled from official sources (myscheme.gov.in, scholarships.gov.in,
ministry and exam portals) in November 2026. Government rules change — each entry links to its official source, and
every exam spec says to verify against the latest information bulletin. Adhikaar pre-checks document *contents*; it does
not certify authenticity.

## Roadmap

- Apply for certificates (income / community / OBC) online without visiting an e-Sevai centre
- All states & UTs, Tamil and more Indian languages, voice input
- WhatsApp bot & Android app; deadline reminders
- DigiLocker integration for verified documents
