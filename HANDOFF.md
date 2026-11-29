# Handoff — continue Adhikaar in a local Claude Code session

Paste this to the new session: **"Read HANDOFF.md and continue from 'Next steps'."**

## Context
- Hackathon: Techfest 2026-27 Campus to Cloud (AWS). **Submission deadline 30 Nov 2026, 11:59 PM IST.**
  Required (all in one Google Drive folder, team leader submits on techfest.org with AWS Builder Center alias):
  live AWS URL (must stay up to Demo Day 17 Dec), Idea Brief, Build Summary (AWS services + why), public code repo, demo video < 3 min.
  Judging: Bharat Impact 30%, Working AWS Build 25%, Innovation 25%, Demo & Storytelling 20%. Must use AWS Free Tier.
- Project: **Adhikaar** — "Your rights, your schemes, your documents, in one place."
  Eligibility checker (56 schemes/scholarships/exams, central + Tamil Nadu), document pre-check (Textract), batch exam file reducer (in-browser).

## State (done)
- `frontend/` static site (no build), works standalone in demo mode (`frontend/js/config.js` `API_BASE: ""`).
- `backend/` AWS SAM: one Python 3.12 Lambda, HTTP API, DynamoDB, S3 (1-day expiry), Textract. 157 pytest tests pass.
- `data/` schemes.json, exams.json, doc_types.json. Some figures are unverified (see README "Data & accuracy").
- `deploy.sh` — one command: deploys SAM stack (ap-south-1), seeds DynamoDB, sets API_BASE, publishes frontend to Amplify, prints live URL.
- Docs: `README.md`, `docs/DEPLOY.md`, `docs/ARCHITECTURE.md`, `CONTRACT.md`, `docs/screenshots/`.

## Next steps
1. Verify tools: `aws sts get-caller-identity`, `sam --version`, `python --version` (user installed AWS CLI, SAM CLI, Git, Python via winget).
2. Deploy: from Git Bash in this folder run `bash deploy.sh` (if Textract fails in ap-south-1: `REGION=us-east-1 bash deploy.sh`).
   On Windows, if `python3` isn't found, run with `python` (edit the two `python3` calls in deploy.sh) — and `zip` may be missing in Git Bash: install via `winget install -e --id GnuWin32.Zip` or replace with PowerShell `Compress-Archive`.
3. Open the live URL on a phone; eligibility results should say "Checked by Adhikaar cloud". Test document check and file reducer.
4. Replace "Team member 1–4" in `viewAbout` in `frontend/js/app.js`; re-run `bash deploy.sh`.
5. Create a public GitHub repo and push (`git remote add origin …; git push -u origin main`).
6. Write Idea Brief, Build Summary (from docs/ARCHITECTURE.md), and a < 3 min demo video script; put everything in one Google Drive folder.
