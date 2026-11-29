# Adhikaar — Demo Video Script (target 2:45, hard limit < 3:00)

**Setup before recording**
- Record the phone screen (Android: built-in screen recorder; iPhone: Control Centre → Screen Recording), or use Chrome on a laptop with DevTools mobile view (Ctrl+Shift+M).
- Open https://main.d3dlb2xwe00s62.amplifyapp.com and clear old answers so the questions start fresh.
- Keep ready: one **sample** income certificate photo (a mock or a masked copy; never a real Aadhaar), plus any passport photo and signature image for the file reducer.
- For the AWS shot: have the AWS Console open in a tab on the Lambda function or CloudFormation stack `adhikaar` (Mumbai, ap-south-1).
- On a phone, other pages (Check eligibility, File reducer, About) are in the ☰ menu at the top left.
- Speak slowly. One speaker is fine; the timings below are the budget for each part.

---

### 0:00 – 0:20 · Hook: the problem
**Screen:** Adhikaar home page.
**Say:**
> "Every year, lakhs of eligible Indians miss scholarships and welfare schemes. Not because they don't qualify, but because they never find out, or their application is rejected over a small document mistake. Many families even pay agents just to find a scheme. We built **Adhikaar**, meaning *your right*, to fix that."

### 0:20 – 1:05 · Feature 1: eligibility check
**Screen:** Tap **Check eligibility**. Answer as a student: *Female · 19 · Tamil Nadu · OBC · family income ₹1,50,000 · student · UG · 85%*. Results appear.
**Say:**
> "Meet Priya, a 19-year-old first-generation college student from Tamil Nadu. She answers about a dozen simple questions, and the questions adapt to her answers."
>
> *(results appear)* "In seconds she sees the schemes and scholarships she's eligible for, and the ones that are a *maybe*. Each one says exactly **why**: income within the limit, category matches, and what she still needs to confirm."
**Screen:** Open one scholarship → scroll the benefits, document checklist and **Official apply link**.
> "Every scheme shows its benefits, the documents she'll need, and the **official government link** to apply. No agent, no fee."
**Screen (2 s):** Zoom on the small **"Checked by Adhikaar cloud"** label.

### 1:05 – 1:45 · Feature 2: document pre-check
**Screen:** On the scheme page, tap **Check my documents** → upload the sample income certificate → results with ✅ / ⚠️ / ❌.
**Say:**
> "The biggest reason applications get rejected is documents. So before Priya applies, she uploads her income certificate. Adhikaar reads it and checks it against **this scheme's own rules**: is the income under the limit, is the certificate still valid, does the name match her other documents?"
>
> "She finds any problem **now**, not weeks later in a rejection letter. Aadhaar numbers are always masked, and uploads are deleted automatically after one day."

### 1:45 – 2:15 · Feature 3: batch exam file reducer
**Screen:** Open **File reducer** (on a phone it's in the ☰ menu at the top left; on a computer, in the left sidebar) → pick **NEET (UG)** → all slots appear with their KB and pixel limits → drop the photo and signature → **Reduce all** → **Download all (ZIP)**.
**Say:**
> "Next, exam forms. NEET, JEE, CUET, UPSC: each wants photos and signatures in different sizes. Priya picks her exam, drops in all her files at once, and gets every file resized to the exact official limits in one ZIP. This runs **on her phone**, so her files never leave the device."

### 2:15 – 2:40 · Built on AWS
**Screen:** Show the architecture diagram (slide or the README on GitHub) for a few seconds, then the AWS Console with the `adhikaar` stack in Mumbai.
**Say:**
> "Adhikaar is fully serverless on AWS in the Mumbai region. **Amplify** hosts the site, **API Gateway** and **Lambda** run our eligibility engine, **DynamoDB** stores the scheme rules, **S3** holds uploads temporarily, and **Amazon Textract** reads the documents. The whole backend is one SAM template and runs within the Free Tier. No login, no personal data stored, and it works on any basic phone."

### 2:40 – 2:55 · Close: impact and what's next
**Screen:** Back to the home page; switch the language to **हिंदी** for a moment.
**Say:**
> "Adhikaar works in English and Hindi today. Next come Tamil, voice input, every state, and WhatsApp reminders. Your rights, your schemes, your documents, in one place. Thank you."

---

**Recording tips**
- Total spoken words are about 380. At a calm pace that is roughly 2:40, leaving buffer under 3:00.
- If you run long, shorten the 0:20–1:05 section (skip opening the scheme detail).
- Export at 1080p, then upload to Google Drive or YouTube (unlisted) and **set sharing to "Anyone with the link"**.
- Before the document part, open the uploaded certificate once off-camera, so the on-device reader (if it's in use) has already loaded.
