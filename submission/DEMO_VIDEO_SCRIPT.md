# Adhikaar — Demo Video Script (target 2:45, hard limit < 3:00)

**Setup before recording**
- Record the phone screen (Android: built-in screen recorder; iPhone: Control Centre → Screen Recording), or use Chrome on a laptop with DevTools mobile view (Ctrl+Shift+M).
- Open https://main.d3dlb2xwe00s62.amplifyapp.com (refresh once so you have the latest version).
- Keep ready: one **sample** income certificate photo (a mock or a masked copy; never a real Aadhaar), plus any passport photo and signature image for the file reducer.
- For the AWS shot: have the AWS Console open in a tab on the CloudFormation stack `adhikaar` (Mumbai, ap-south-1).
- On a phone, the pages (Verify my documents, Check eligibility, File reducer, About) are in the ☰ menu at the top left. On a computer they are in the left sidebar.
- Speak slowly. One speaker is fine; the timings below are the budget for each part.

---

### 0:00 – 0:20 · Hook: the problem
**Screen:** Adhikaar home page — the first card is **"Verify my documents for schemes & scholarships"**.
**Say:**
> "Every year, lakhs of eligible Indians miss scholarships and welfare schemes. Not because they don't qualify, but because they never find out, or their application is rejected over a small document mistake. Many families even pay agents. We built **Adhikaar**, meaning *your right*, to fix that."

### 0:20 – 1:10 · Feature 1: verify my documents (the starting point)
**Screen:** Tap **Verify my documents** → search "Pragati" → pick **AICTE Pragati Scholarship**.
**Say:**
> "Meet Priya, a first-generation college student. She already knows which scholarship she wants, so she starts by picking it."

**Screen:** The **Am I eligible?** tab shows only 3 questions → tap *Female*, type *150000*, tap *Graduation (UG)* → **Check my eligibility** → green "Yes — you are eligible".
> "Adhikaar asks only the three questions this scholarship needs — and instantly tells her she qualifies, and why."

**Screen:** Tap **Now verify my documents** → the list of required documents → upload the sample income certificate → **Check documents** → results with ✅ / ⚠️ / ❌ and the **"required document not uploaded"** warning.
> "Then she uploads her documents. Adhikaar reads each one and checks it against this scholarship's rules: is the income under the limit, is the certificate valid, does the name match? It even tells her which required document is still missing. She fixes problems **now**, not after a rejection. Aadhaar is always masked, and uploads auto-delete in a day."

### (optional, +25 s) · Pre-check documents with one-click samples
**Screen:** Menu → **Pre-check documents** → **Load Sample A** → score **37/100 "High risk of rejection"** → scroll the side-by-side table (KARTHIK RAJ vs **R.** KARTHIK, expired FY 2025-26 income certificate, minor + Aadhaar-unseeded bank account) → the two fix-pack buttons → **Load Sample B** → **100/100 "Ready to submit"**.
**Say:**
> "Don't know the scheme yet? Pre-check documents compares the four core documents with Aadhaar. Here the marksheet name differs, the income certificate has expired and the bank account isn't seeded for DBT — 37 out of 100. Adhikaar even generates the fixes: a one-and-same-person declaration and a bank seeding letter. A clean set scores 100."
*(If you add this part, shorten Feature 2 to keep the video under 3:00.)*

### 1:10 – 1:45 · Feature 2: every scheme I'm eligible for
**Screen:** Open **Check eligibility** (questions start blank) → answer quickly as a student → results appear → open one scholarship → **Official apply link** → zoom on **"Checked by Adhikaar cloud"**.
**Say:**
> "Not sure what to apply for? Priya answers about a dozen simple questions and sees every scheme and scholarship she's eligible for, with the reason for each and the official link to apply. No agent, no fee."

### 1:45 – 2:15 · Feature 3: batch exam file reducer
**Screen:** Open **File reducer** → pick **NEET (UG)** → all slots appear with their KB and pixel limits → drop the photo and signature → **Reduce all** → **Download all (ZIP)**.
**Say:**
> "Finally, exam forms. NEET, JEE, CUET, UPSC: each wants different file sizes. Priya drops in all her files at once and gets every file resized to the exact official limits in one ZIP — right on her phone."

### 2:15 – 2:40 · Built on AWS
**Screen:** Show the architecture diagram (the README on GitHub) for a few seconds, then the AWS Console with the `adhikaar` stack in Mumbai.
**Say:**
> "Adhikaar is fully serverless on AWS in Mumbai. **Amplify** hosts the site, **API Gateway** and **Lambda** run our rules engine, **DynamoDB** stores the scheme rules, **S3** holds uploads temporarily, and **Amazon Textract** reads documents. One SAM template, within the Free Tier, no login and no personal data stored."

### 2:40 – 2:55 · Close: impact and what's next
**Screen:** Back to the home page; switch the language to **हिंदी** for a moment.
**Say:**
> "Adhikaar works in English and Hindi today. Next come Tamil, voice input, every state and WhatsApp reminders. Your rights, your schemes, your documents, in one place. Thank you."

---

**Recording tips**
- Total spoken words are about 390. At a calm pace that is roughly 2:45, leaving buffer under 3:00.
- If you run long, shorten Feature 2 (skip opening the scheme detail).
- Export at 1080p, then upload to the Google Drive folder and check it plays in an incognito window.
- Before the document part, upload the certificate once off-camera, so the on-device reader has already loaded.
