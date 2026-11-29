# Deploying Adhikaar on AWS (step by step, Windows-friendly)

This guide assumes a **brand-new AWS account** and a Windows laptop. macOS/Linux commands are the same
unless noted. Total time: about 45 minutes. Everything stays inside the AWS Free Tier for hackathon traffic.

What you will deploy:

| Part | Where | How |
|---|---|---|
| API + eligibility engine + document checks | Lambda + API Gateway + DynamoDB + S3 + Textract, region **ap-south-1 (Mumbai)** | AWS SAM (`backend/`) |
| Website (static HTML/JS) | AWS Amplify Hosting | drag-and-drop zip, or GitHub |

> The frontend also works **without** the backend (demo mode, `API_BASE: ""`). Deploy the frontend first if
> you are short on time, then add the backend.

---

## 0. Prerequisites (install once)

Open **PowerShell** (Start menu → "PowerShell").

1. **Python 3.12** — https://www.python.org/downloads/ (tick *"Add python.exe to PATH"*), or:
   ```powershell
   winget install Python.Python.3.12
   ```
   `sam build` needs the same Python version as the Lambda runtime (3.12). If you only have another version,
   install Docker Desktop and use `sam build --use-container` instead.
2. **AWS CLI v2**
   ```powershell
   winget install Amazon.AWSCLI
   ```
   (or the MSI: https://awscli.amazonaws.com/AWSCLIV2.msi). Close and reopen PowerShell, then `aws --version`.
3. **AWS SAM CLI**
   ```powershell
   winget install Amazon.SAM-CLI
   ```
   (or the MSI from https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html).
   Reopen PowerShell, then `sam --version`.
4. **boto3** for the seed script: `py -m pip install boto3`
5. **Git** (only for the GitHub route): `winget install Git.Git`

---

## 1. Secure the new account and create CLI credentials

1. Sign in to https://console.aws.amazon.com as the **root user** (the e-mail you signed up with).
2. Turn on **MFA for root**: top-right account name → *Security credentials* → *Assign MFA device*.
3. Pick the region **Asia Pacific (Mumbai) ap-south-1** in the top-right region menu.

Now choose **one** way to give the CLI credentials:

### Option A — IAM user with access keys (works with every CLI version)

1. Console → **IAM** → *Users* → *Create user* → name `adhikaar-dev`.
2. *Attach policies directly* → tick **AdministratorAccess** (fine for a hackathon account; delete the user afterwards).
3. Open the user → *Security credentials* → *Create access key* → *Command Line Interface (CLI)* → copy both keys.
4. In PowerShell:
   ```powershell
   aws configure
   # AWS Access Key ID:     <paste>
   # AWS Secret Access Key: <paste>
   # Default region name:   ap-south-1
   # Default output format: json
   ```

### Option B — `aws login` (newer CLI, no long-lived keys)

Recent AWS CLI v2 releases include `aws login`, which opens the browser and reuses your console sign-in:
```powershell
aws login --region ap-south-1
```
If your CLI says `login` is not a valid command, update the CLI (`winget upgrade Amazon.AWSCLI`) or use Option A.
(IAM Identity Center users can use `aws configure sso` instead.)

Check it works:
```powershell
aws sts get-caller-identity
```

---

## 2. Set a $1 budget alert (do this before deploying anything)

1. Console → search **Billing and Cost Management** → *Budgets* → *Create budget*.
2. Choose **Use a template** → **Zero spend budget** (alerts on the first cent) **or** *Monthly cost budget* with
   amount **$1.00**.
3. Enter your e-mail → *Create budget*.

Optional (CLI): Billing → *Billing preferences* → enable **Free Tier usage alerts** too.

---

## 3. Textract region check

Amazon Textract **is available in ap-south-1 (Mumbai)**, so the default works. The Lambda reads the
`TEXTRACT_REGION` environment variable (SAM parameter `TextractRegion`, default `ap-south-1`).
If you ever get `Could not connect to the endpoint URL` / *service not available* errors for Textract,
redeploy with `TextractRegion=us-east-1`. That works because the Lambda downloads the file from S3 and sends the
**bytes** to Textract, so the bucket and Textract do not have to be in the same region.

---

## 4. Deploy the backend with SAM

From the repository root (`adhikaar\`):

1. **Bundle the scheme data with the function** (fallback if DynamoDB is empty, and the source for document-type labels):
   ```powershell
   Copy-Item data\schemes.json backend\functions\schemes.json
   Copy-Item data\doc_types.json backend\functions\doc_types.json
   ```
   (macOS/Linux: `cp data/schemes.json data/doc_types.json backend/functions/`)
2. **Build and deploy:**
   ```powershell
   cd backend
   sam build
   sam deploy --guided
   ```
   Answer the prompts:
   | Prompt | Answer |
   |---|---|
   | Stack Name | `adhikaar` |
   | AWS Region | `ap-south-1` |
   | Parameter TextractRegion | `ap-south-1` (Enter) |
   | Parameter AllowedOrigin | `*` (Enter) — later you can put your Amplify URL here |
   | Confirm changes before deploy | `y` |
   | Allow SAM CLI IAM role creation | `y` |
   | Disable rollback | `n` |
   | ApiFunction has no authentication. Is this okay? | `y` (five times, one per route) |
   | Save arguments to configuration file | `y` |

   Type `y` again at *Deploy this changeset?*. It takes 2–4 minutes. At the end SAM prints **Outputs**:
   ```
   ApiUrl      https://abc123xyz.execute-api.ap-south-1.amazonaws.com
   BucketName  adhikaar-uploadsbucket-xxxxxxxx
   TableName   adhikaar-SchemesTable-XXXXXXXX
   ```
   Copy them into a notepad. You can see them again any time with:
   ```powershell
   aws cloudformation describe-stacks --stack-name adhikaar --query "Stacks[0].Outputs" --output table
   ```
   Later redeploys are just `sam build; sam deploy` (settings are saved in `samconfig.toml`).

3. **Seed DynamoDB** with the schemes (from the repo root):
   ```powershell
   cd ..
   py backend\scripts\seed.py --stack adhikaar --region ap-south-1
   # or: py backend\scripts\seed.py --table adhikaar-SchemesTable-XXXXXXXX
   ```
   Expected: `Wrote N items to adhikaar-SchemesTable-...`. Re-run it whenever `data/schemes.json` changes
   (add `--prune` to delete schemes you removed). The Lambda caches schemes for 5 minutes.

4. **Smoke test** (PowerShell; use `curl.exe`, not the `curl` alias):
   ```powershell
   $API = "https://abc123xyz.execute-api.ap-south-1.amazonaws.com"
   curl.exe "$API/health"
   curl.exe "$API/schemes"
   Invoke-RestMethod -Method Post -Uri "$API/eligibility" -ContentType "application/json" `
     -Body '{"profile":{"age":20,"state":"TN","category":"OBC","annual_income":180000,"is_student":true}}'
   Invoke-RestMethod -Method Post -Uri "$API/upload-url" -ContentType "application/json" `
     -Body '{"fileName":"income.jpg","contentType":"image/jpeg","docType":"income_certificate"}'
   ```
   `/health` must return `{"ok": true}`.

---

## 5. Point the frontend at the API

Edit `frontend/js/config.js` and set `API_BASE` to the **ApiUrl** output (no trailing slash):
```js
export const CONFIG = { API_BASE: "https://abc123xyz.execute-api.ap-south-1.amazonaws.com", APP_NAME: "Adhikaar" };
```
Also make sure the integrator copied `data/*.json` into `frontend/data/`.

> Upload flow used by the frontend: `POST /upload-url` → `PUT` the file to `uploadUrl` **with the same
> `Content-Type` header** that was sent to `/upload-url` → `POST /verify` with the returned `key`s.
> Files must be ≤ 5 MB (JPG, PNG or single-page PDF).

---

## 6. Host the frontend on AWS Amplify Hosting

### Route 1 — "Deploy without Git" (drag and drop, fastest)

1. Make a zip whose **root contains `index.html`** (zip the *contents* of `frontend`, not the folder):
   ```powershell
   Compress-Archive -Path frontend\* -DestinationPath adhikaar-frontend.zip -Force
   ```
   (macOS/Linux: `cd frontend && zip -r ../adhikaar-frontend.zip . && cd ..`)
2. Console → **AWS Amplify** → *Create new app* → **Deploy without Git** → *Next*.
3. App name `adhikaar`, branch name `main` → *Drag and drop* → drop `adhikaar-frontend.zip` → *Save and deploy*.
4. After ~1 minute you get a URL like `https://main.d1234abcd.amplifyapp.com`.
5. To update: make a new zip → Amplify app → *Deploy updates* → drop the zip.

### Route 2 — GitHub connection (auto-deploy on every push)

1. Push the repository to GitHub.
2. Amplify → *Create new app* → **GitHub** → authorise → pick the repo and branch `main`.
3. Tick **"My app is a monorepo"** and set the app root to `frontend`. There is no build step; if Amplify asks for
   build settings, use:
   ```yaml
   version: 1
   applications:
     - appRoot: frontend
       frontend:
         phases:
           build:
             commands: []
         artifacts:
           baseDirectory: .
           files:
             - '**/*'
   ```
4. *Save and deploy*. Every `git push` redeploys.

(Optional hardening) Redeploy the backend with `AllowedOrigin=https://main.d1234abcd.amplifyapp.com`
so only your site can call the API and upload to the bucket:
`sam deploy --parameter-overrides TextractRegion=ap-south-1 AllowedOrigin=https://main.d1234abcd.amplifyapp.com`

---

## 7. Test checklist (before submitting)

- [ ] `GET /health` returns `{"ok": true}`.
- [ ] `GET /schemes` returns the same number of items as `data/schemes.json`.
- [ ] Website opens on a phone over mobile data; no demo-mode banner (API_BASE is set).
- [ ] Eligibility questionnaire → results list shows *eligible* first, then *maybe*.
- [ ] A state scheme of another state does **not** appear when you choose your state.
- [ ] Document check: upload a clear photo of a sample income certificate → income and date are read; a ✅/⚠️/❌ list appears.
- [ ] Upload a blurry photo → ⚠️ "Could not read text clearly — upload a sharper scan".
- [ ] Upload a 6 MB file → refused with a friendly message.
- [ ] Browser DevTools → Network: no CORS errors on `/upload-url`, the S3 `PUT`, or `/verify`.
- [ ] S3 console → bucket → *Management* → lifecycle rule **ExpireUploadsAfterOneDay** exists; *Permissions* → Block all public access = **On**.
- [ ] File Reducer works (it runs fully in the browser).
- [ ] Billing → Budgets shows your $1 / zero-spend budget.

Logs: CloudWatch → *Log groups* → `/aws/lambda/adhikaar-ApiFunction-...` (kept 7 days), or
`sam logs --stack-name adhikaar --tail` from `backend/`.

---

## 8. Cost notes (Free Tier) and cleanup

All services are pay-per-use; nothing runs when nobody uses the app.

| Service | Free allowance (check current terms on aws.amazon.com/free) | Our usage |
|---|---|---|
| Lambda | 1M requests + 400,000 GB-s per month (always free) | 256 MB arm64, a few thousand calls |
| API Gateway HTTP API | 1M calls/month for 12 months on legacy Free Tier | throttled to 10 req/s |
| DynamoDB on-demand | 25 GB storage always free; tiny read cost | ~100 small items, cached in Lambda |
| S3 | 5 GB for 12 months on legacy Free Tier | files auto-deleted after 1 day |
| Textract DetectDocumentText | 1,000 pages/month for the first 3 months | one page per document check |
| Amplify Hosting | Free Tier build minutes, storage and data transfer | static site, no build |
| CloudWatch Logs | 5 GB ingestion | 7-day retention |

Accounts created after 15 July 2025 are on the new AWS Free Tier (credits-based "Free plan"); the services
above are covered by those credits — keep the budget alert on either way.

**Cleanup after the hackathon** (stops all charges):
```powershell
# 1. empty the uploads bucket (CloudFormation cannot delete a non-empty bucket)
aws s3 rm s3://<BucketName> --recursive
# 2. delete the backend stack (Lambda, API, table, bucket, roles, logs)
cd backend
sam delete --stack-name adhikaar --region ap-south-1
```
3. (Optional) SAM also created a small stack `aws-sam-cli-managed-default` holding build artifacts in S3;
   empty its bucket and delete that stack in the CloudFormation console if you want a completely clean account.
4. Amplify console → app → *App settings* → *General* → **Delete app**.
5. IAM → delete the `adhikaar-dev` user / its access keys.
