"""Single Lambda behind API Gateway HTTP API (payload v2) — routes all endpoints.

GET  /health        -> {"ok": true}
GET  /schemes       -> {"items": [...]}
POST /eligibility   -> {"results": [...], "count": n}
POST /upload-url    -> {"uploadUrl", "key", "expiresIn"}
POST /verify        -> VerifyResponse (CONTRACT §8)
POST /extract       -> {"text", "engine"}  (file bytes in the request; read in memory, never stored)
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import uuid
from decimal import Decimal

import extract as extractor
import rules
import verify as verifier
from verify import ApiError

log = logging.getLogger()
log.setLevel(os.environ.get("LOG_LEVEL", "INFO"))

# Formats Textract DetectDocumentText accepts. "image/jpg" is a non-standard alias some clients send.
ALLOWED_CONTENT_TYPES = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png", "application/pdf": ".pdf"}
UPLOAD_EXPIRES = 300
MAX_UPLOAD_BYTES = verifier.MAX_BYTES
MAX_BODY_BYTES = 256 * 1024

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}

# AWS clients, created lazily; tests replace entries with fakes.
clients: dict = {}


def _client(name: str):
    if name not in clients:
        import boto3
        from botocore.config import Config

        if name == "s3":
            # SigV4 + virtual-host style => regional URL that works for browser PUTs right after deploy.
            clients[name] = boto3.client(
                "s3", region_name=os.environ.get("AWS_REGION"),
                config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
            )
        elif name == "bedrock":
            region = os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION") or "ap-south-1"
            clients[name] = boto3.client("bedrock-runtime", region_name=region,
                                         config=Config(read_timeout=25, retries={"max_attempts": 1}))
        elif name == "textract":
            region = os.environ.get("TEXTRACT_REGION") or os.environ.get("AWS_REGION") or "ap-south-1"
            clients[name] = boto3.client("textract", region_name=region)
    return clients[name]


def _json_default(o):
    if isinstance(o, Decimal):
        return int(o) if o == o.to_integral_value() else float(o)
    raise TypeError(f"Not JSON serialisable: {type(o).__name__}")


def respond(status: int, body: dict | None) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json; charset=utf-8", **CORS_HEADERS},
        "body": "" if body is None else json.dumps(body, ensure_ascii=False, default=_json_default),
    }


def _parse_body(event: dict, max_bytes: int = MAX_BODY_BYTES) -> dict:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            raise ApiError(400, "Body is not valid base64 UTF-8") from exc
    if len(raw.encode("utf-8")) > max_bytes:
        raise ApiError(413, "Request body too large")
    if not raw.strip():
        raise ApiError(400, "Request body is required")
    try:
        body = json.loads(raw)
    except ValueError as exc:
        raise ApiError(400, "Body must be valid JSON") from exc
    if not isinstance(body, dict):
        raise ApiError(400, "Body must be a JSON object")
    return body


# --------------------------------------------------------------------------- #
# Route handlers
# --------------------------------------------------------------------------- #
def health(_event):
    return 200, {"ok": True}


def list_schemes(_event):
    return 200, {"items": rules.load_schemes()}


def eligibility(event):
    body = _parse_body(event)
    profile = body.get("profile")
    if not isinstance(profile, dict):
        raise ApiError(400, "profile must be an object")
    results = rules.evaluate_all(rules.load_schemes(), profile)
    return 200, {"results": results, "count": len(results)}


def sanitize_filename(name: str, content_type: str) -> str:
    base = re.split(r"[\\/]", name or "")[-1]
    stem, dot, ext = base.rpartition(".")
    if not dot:
        stem, ext = base, ""
    stem = re.sub(r"[^A-Za-z0-9_\-]+", "_", stem).strip("._-")[:60] or "file"
    ext = re.sub(r"[^A-Za-z0-9]", "", ext).lower()[:5]
    if not ext:
        ext = ALLOWED_CONTENT_TYPES[content_type].lstrip(".")
    return f"{stem}.{ext}"


def upload_url(event):
    body = _parse_body(event)
    content_type = body.get("contentType")
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise ApiError(400, "contentType must be image/jpeg, image/png or application/pdf")
    file_name = body.get("fileName")
    if not isinstance(file_name, str) or not file_name.strip():
        raise ApiError(400, "fileName is required")
    size = body.get("size")
    if size is not None and (not isinstance(size, (int, float)) or size <= 0 or size > MAX_UPLOAD_BYTES):
        raise ApiError(400, "File must be between 1 byte and 5 MB")
    doc_type = body.get("docType")
    if doc_type is not None and (not isinstance(doc_type, str) or not re.match(r"^[a-z][a-z0-9_]{1,40}$", doc_type)):
        raise ApiError(400, "Invalid docType")

    key = f"uploads/{uuid.uuid4()}/{sanitize_filename(file_name, content_type)}"
    # Presigned PUT cannot enforce size itself; /verify rejects objects > 5 MB
    # and the bucket lifecycle deletes everything after 1 day.
    url = _client("s3").generate_presigned_url(
        "put_object",
        Params={"Bucket": os.environ["BUCKET_NAME"], "Key": key, "ContentType": content_type},
        ExpiresIn=UPLOAD_EXPIRES,
    )
    return 200, {"uploadUrl": url, "key": key, "expiresIn": UPLOAD_EXPIRES, "maxBytes": MAX_UPLOAD_BYTES}


def verify(event):
    body = _parse_body(event)
    result = verifier.verify(
        body, s3=_client("s3"), textract=_client("textract"), bucket=os.environ.get("BUCKET_NAME", "")
    )
    return 200, result


def extract_text(event):
    body = _parse_body(event, max_bytes=6 * 1024 * 1024)
    return 200, extractor.extract(body, bedrock=_client("bedrock"), textract=_client("textract"),
                                  model_id=extractor.model_id())


ROUTES = {
    ("GET", "/health"): health,
    ("GET", "/schemes"): list_schemes,
    ("POST", "/eligibility"): eligibility,
    ("POST", "/upload-url"): upload_url,
    ("POST", "/verify"): verify,
    ("POST", "/extract"): extract_text,
}


def lambda_handler(event, context=None):
    http = (event.get("requestContext") or {}).get("http") or {}
    method = (http.get("method") or event.get("httpMethod") or "GET").upper()
    path = event.get("rawPath") or http.get("path") or event.get("path") or "/"
    if path != "/" and path.endswith("/"):
        path = path[:-1]

    if method == "OPTIONS":  # HTTP API normally answers preflight itself; this is a fallback
        return {"statusCode": 204, "headers": CORS_HEADERS, "body": ""}

    handler = ROUTES.get((method, path))
    if handler is None:
        if any(p == path for (_, p) in ROUTES):
            return respond(405, {"error": f"Method {method} not allowed on {path}"})
        return respond(404, {"error": f"No route for {method} {path}"})
    try:
        status, body = handler(event)
        return respond(status, body)
    except ApiError as exc:
        return respond(exc.status, {"error": exc.message})
    except Exception:  # noqa: BLE001
        log.exception("Unhandled error on %s %s", method, path)
        return respond(500, {"error": "Internal server error"})
