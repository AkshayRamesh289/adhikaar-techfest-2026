#!/usr/bin/env bash
# Adhikaar one-command deploy for AWS CloudShell (or any machine with AWS CLI v2 + SAM CLI logged in).
# Usage:  bash deploy.sh            (region defaults to ap-south-1 / Mumbai)
#         REGION=us-east-1 bash deploy.sh
# Safe to re-run: it updates the same backend stack and the same Amplify app.
set -euo pipefail

REGION="${REGION:-ap-south-1}"
STACK="${STACK:-adhikaar}"
APP_NAME="${APP_NAME:-adhikaar}"
BRANCH="main"
ROOT="$(cd "$(dirname "$0")" && pwd)"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

# Pick a Python that actually runs (on Windows "python3" can be a Microsoft Store stub)
PY=""
for c in python3 python py; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c "import sys" >/dev/null 2>&1; then PY="$c"; break; fi
done
[ -n "$PY" ] || { echo "Python not found — install Python 3 and re-open the terminal"; exit 1; }
# AWS CLI on Windows prints CRLF line endings; strip carriage returns from its text output
awst() { aws "$@" | tr -d '\r'; }
# Zip a directory's contents (excluding tests/) using Python, so it works without the zip tool (e.g. Git Bash on Windows)
zipdir() { "$PY" - "$1" "$2" <<'PYEOF'
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in ("tests", "__pycache__")]
        for f in files:
            full = os.path.join(root, f)
            z.write(full, os.path.relpath(full, src).replace(os.sep, "/"))
PYEOF
}

say "Checking AWS login"
aws sts get-caller-identity --query Account --output text >/dev/null
SAM=""
for c in sam sam.cmd; do command -v "$c" >/dev/null 2>&1 && { SAM="$c"; break; }; done
[ -n "$SAM" ] || { echo "SAM CLI not found. In AWS CloudShell it is preinstalled; elsewhere see docs/DEPLOY.md"; exit 1; }

say "1/4 Deploying backend (Lambda + API Gateway + DynamoDB + S3 + Textract permissions) to $REGION"
cp "$ROOT/data/schemes.json" "$ROOT/data/doc_types.json" "$ROOT/backend/functions/"
rm -rf "$ROOT/backend/functions/__pycache__"
( cd "$ROOT/backend" && "$SAM" deploy \
    --template-file template.yaml \
    --stack-name "$STACK" \
    --region "$REGION" \
    --resolve-s3 \
    --capabilities CAPABILITY_IAM \
    --no-confirm-changeset \
    --no-fail-on-empty-changeset )

out() { awst cloudformation describe-stacks --stack-name "$STACK" \
          --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
API_URL="$(out ApiUrl)"
TABLE="$(out TableName)"
echo "API: $API_URL"

say "2/4 Loading schemes into DynamoDB table $TABLE"
"$PY" -c "import boto3" 2>/dev/null || "$PY" -m pip install --user -q boto3
"$PY" "$ROOT/backend/scripts/seed.py" --table "$TABLE" --region "$REGION" --file "$ROOT/data/schemes.json"
curl -fsS "$API_URL/health" && echo

say "3/4 Connecting website to the backend"
cp "$ROOT/data/"*.json "$ROOT/frontend/data/"
sed -i.bak "s|API_BASE: \"[^\"]*\"|API_BASE: \"$API_URL\"|" "$ROOT/frontend/js/config.js"
rm -f "$ROOT/frontend/js/config.js.bak"; grep -n "API_BASE:" "$ROOT/frontend/js/config.js"
ZIP="$ROOT/site.zip"; rm -f "$ZIP"
zipdir "$ROOT/frontend" "$ZIP"

say "4/4 Publishing website on AWS Amplify Hosting"
APP_ID="$(awst amplify list-apps --query "apps[?name=='$APP_NAME'].appId | [0]" --output text)"
if [ -z "$APP_ID" ] || [ "$APP_ID" = "None" ]; then
  APP_ID="$(awst amplify create-app --name "$APP_NAME" --platform WEB --query app.appId --output text)"
fi
aws amplify get-branch --app-id "$APP_ID" --branch-name "$BRANCH" >/dev/null 2>&1 \
  || aws amplify create-branch --app-id "$APP_ID" --branch-name "$BRANCH" >/dev/null
read -r JOB_ID UPLOAD_URL < <(awst amplify create-deployment --app-id "$APP_ID" --branch-name "$BRANCH" \
  --query "[jobId, zipUploadUrl]" --output text)
curl -fsS -X PUT -H "Content-Type: application/zip" --upload-file "$ZIP" "$UPLOAD_URL"
aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" >/dev/null
for i in $(seq 1 60); do
  STATUS="$(awst amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
    --query job.summary.status --output text)"
  echo "  deployment status: $STATUS"
  case "$STATUS" in SUCCEED) break ;; FAILED|CANCELLED) echo "Amplify deployment $STATUS"; exit 1 ;; esac
  sleep 5
done

SITE="https://$BRANCH.$APP_ID.amplifyapp.com"
say "DONE"
echo "Live website : $SITE"
echo "Backend API  : $API_URL"
echo "Test it: open the website, run the eligibility check — results should say 'Checked by Adhikaar cloud'."
