# Adhikaar (अधिकार) — Idea Brief

**Your rights, your schemes, your documents, in one place.**

Techfest 2026-27 · Campus to Cloud Hackathon (AWS)
Team: R Akshay · NM Srivinu · Suganthan S · Aswin S

- Working website: https://main.d3dlb2xwe00s62.amplifyapp.com
- Code: https://github.com/AkshayRamesh289/adhikaar-techfest-2026

---

## 1. The problem

India runs hundreds of welfare schemes, scholarships and public exams, but the people they are meant for often miss out:

- **They never find out.** Eligibility rules are spread across many portals and written in dense government language. Many benefits go unclaimed simply because families don't know they qualify.
- **They pay middlemen.** Families pay cyber-cafés and e-Sevai agents just to find a scheme or fill in a form.
- **Applications get rejected for avoidable reasons.** Common causes are an expired income certificate, a name spelt differently on two documents, or income just over the limit. Applicants usually discover the problem weeks later.
- **Exam uploads are a last-minute panic.** Every entrance exam (NEET, JEE, CUET, GATE, UPSC, SSC, TNPSC…) wants photos, signatures and certificates in different KB and pixel limits. Students lose time, money and sometimes their application.

The people hit hardest are first-generation students, farmers, daily-wage workers, women, senior citizens and persons with disability. They are also the people with the least time and the least digital help.

## 2. Our solution

Adhikaar is a free, mobile-first web app with no login. It does three jobs:

| | What the user does | What Adhikaar does |
|---|---|---|
| **1. Verify my documents (starts here)** | Picks the scheme or scholarship they are applying for. Can first answer **only that scheme's 2–6 questions** to see "Am I eligible?", then uploads each document the scheme needs (income or caste certificate, Aadhaar, marksheet, bank passbook…) | Shows exactly which documents the scheme requires. Reads each upload in AWS Lambda memory with **Amazon Bedrock (Nova Lite)** — never stored — with on-device OCR as a fallback and checks it against the scheme's own rules: income limit, category, marks, state, certificate validity and the name matching across documents. Flags **required documents that are missing**. Gives ✅ / ⚠️ / ❌ for every check. **Pre-check documents** compares Aadhaar, 10th marksheet, income/caste certificate and bank passbook side by side, gives a 0–100 readiness score, flags PFMS/NPCI DBT bank problems and generates a printable fix-pack. Aadhaar and bank numbers are always masked. |
| **2. Find every scheme I'm eligible for** | Answers 10–14 simple adaptive questions (age, state, income, category, studies, occupation…). Starts blank every time | A rule engine checks the answers against **56 central and Tamil Nadu schemes, scholarships and exams**. It shows *eligible* and *maybe* results and explains in plain words why each matches, what fails and what is still unknown. |
| **3. Get my exam files ready** | Picks an exam and drops in all files at once | Every file slot is resized, cropped and compressed to the exact official KB and pixel limits, then downloaded as one ZIP. This runs **entirely on the phone**, so the files never leave the device. |

Each scheme page has benefits, a document checklist, and links to the **official apply page and source** (myScheme, NSP and ministry portals). Adhikaar points people to the real government portal; it never replaces it.

## 3. Who it's for, and the Bharat impact

- **Students:** scholarships (NSP, post-matric, merit-cum-means, TN state schemes) and nine entrance and recruitment exams.
- **Farmers, workers and families:** pensions, housing, health cover, women's schemes, self-employment and business loans.
- **Persons with disability and senior citizens:** disability-specific schemes and pensions.

Why it matters:

- **Cuts the agent fee to zero.** No login, no app install, and it works on a basic Android phone over a slow connection.
- **Fewer rejected applications.** Problems are caught before the citizen submits, not weeks later.
- **Explainable, not a black box.** Every result says *why*, so people trust it and can correct their answers.
- **Language:** English and हिंदी today; Tamil and more Indian languages are next.
- **Built to grow:** schemes are data, not code. Adding a state or a new scheme means adding a rule entry, with no redeploy.

## 4. What makes it different

- **Three-valued eligibility logic** (pass / fail / unknown): "maybe" results tell people exactly which detail to confirm, instead of hiding schemes they might qualify for.
- **Documents first, tied to scheme rules:** pick a scheme, answer only its few questions, then have every required document checked against that scheme's limits — including a warning for any required document that is missing.
- **Batch exam file reducer:** one drop of files gives every slot ready to the exact spec. Existing tools do one file at a time and only cover one exam.
- **Privacy by design:** no accounts and no personal-data database. Documents are read in memory and never stored, and ID numbers are masked.

## 5. Why AWS

Adhikaar is fully serverless on AWS in the Mumbai region (ap-south-1), close to users and keeping data in India. It uses Amplify Hosting, API Gateway, Lambda, DynamoDB, Amazon Bedrock (Nova Lite), Textract, IAM, CloudWatch and SAM. It scales from zero to thousands of users with no servers to manage and stays within the Free Tier at hackathon scale. Details are in the Build Summary.

## 6. Roadmap

1. Apply online for income, community and OBC certificates without visiting an e-Sevai centre
2. All states and UTs; Tamil and other Indian languages; voice input for low-literacy users
3. WhatsApp bot and Android app, with deadline reminders
4. DigiLocker integration to use verified documents directly

*Adhikaar is an independent student project and is not affiliated with the Government of India. Scheme data was compiled from official sources in November 2026; users always apply on the official portals linked in the app.*
