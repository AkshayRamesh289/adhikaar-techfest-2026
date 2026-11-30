"""POST /extract — read a document's text in Lambda memory. Nothing is written to S3 or disk.

1. Amazon Bedrock (Nova Lite, multimodal) transcribes the image / PDF.
2. If Bedrock is not available (account not yet enabled, throttled, model access), Amazon
   Textract DetectDocumentText is tried with the same in-memory bytes.
3. If neither is available the API answers 503 and the browser reads the file on-device.

The bytes only live in this invocation's memory and are discarded when it returns.
"""

from __future__ import annotations

import base64
import logging
import os

from verify import ApiError

log = logging.getLogger()

MAX_FILE_BYTES = 4 * 1024 * 1024               # decoded; base64 body stays under Lambda's 6 MB limit
FORMATS = {"image/jpeg": "jpeg", "image/jpg": "jpeg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf"}
PROMPT = (
    "You are reading an Indian government or bank document for a scholarship pre-check. "
    "Transcribe ALL text exactly as printed, line by line, keeping labels such as 'Name:', 'DOB', "
    "'Date of Issue', 'IFSC', 'A/c No' with their values. Keep numbers and spellings exactly. "
    "Output only the transcribed text."
)
UNAVAILABLE = {"AccessDeniedException", "ThrottlingException", "ServiceUnavailableException",
               "ResourceNotFoundException", "ValidationException", "ModelNotReadyException",
               "SubscriptionRequiredException", "UnrecognizedClientException", "ModelTimeoutException"}


def _code(exc) -> str:
    return getattr(exc, "response", {}).get("Error", {}).get("Code", "") or type(exc).__name__


def decode_request(body: dict) -> tuple[bytes, str]:
    ctype = str(body.get("contentType") or "").lower().strip()
    if ctype not in FORMATS:
        raise ApiError(400, "Only JPG, PNG, WEBP or PDF files can be read")
    data = body.get("data")
    if not isinstance(data, str) or not data:
        raise ApiError(400, "data (base64 file content) is required")
    if len(data) > MAX_FILE_BYTES * 4 // 3 + 16:
        raise ApiError(413, "File is larger than 4 MB — compress it and try again")
    try:
        raw = base64.b64decode(data, validate=True)
    except ValueError as exc:
        raise ApiError(400, "data is not valid base64") from exc
    if not raw or len(raw) > MAX_FILE_BYTES:
        raise ApiError(413, "File is larger than 4 MB — compress it and try again")
    return raw, FORMATS[ctype]


def bedrock_text(bedrock, model_id: str, raw: bytes, fmt: str) -> str:
    block = ({"document": {"format": "pdf", "name": "document", "source": {"bytes": raw}}} if fmt == "pdf"
             else {"image": {"format": fmt, "source": {"bytes": raw}}})
    resp = bedrock.converse(
        modelId=model_id,
        messages=[{"role": "user", "content": [block, {"text": PROMPT}]}],
        inferenceConfig={"maxTokens": 1500, "temperature": 0},
    )
    parts = resp.get("output", {}).get("message", {}).get("content", [])
    return "\n".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()


def textract_text(textract, raw: bytes) -> str:
    resp = textract.detect_document_text(Document={"Bytes": raw})
    return "\n".join(b.get("Text", "") for b in resp.get("Blocks", []) if b.get("BlockType") == "LINE").strip()


def extract(body: dict, *, bedrock, textract, model_id: str) -> dict:
    raw, fmt = decode_request(body)
    errors = []
    if bedrock is not None:
        try:
            text = bedrock_text(bedrock, model_id, raw, fmt)
            if text:
                return {"text": text, "engine": "bedrock:" + model_id}
        except Exception as exc:  # noqa: BLE001
            errors.append(_code(exc))
            log.warning("Bedrock unavailable: %s: %s", _code(exc), str(exc)[:300])
    if textract is not None and fmt != "webp":
        try:
            text = textract_text(textract, raw)
            if text:
                return {"text": text, "engine": "textract"}
        except Exception as exc:  # noqa: BLE001
            errors.append(_code(exc))
            log.warning("Textract unavailable: %s: %s", _code(exc), str(exc)[:200])
    raise ApiError(503, "Document reader is unavailable right now (" + ", ".join(errors or ["no text"]) + ") — reading on the device instead")


def model_id() -> str:
    return os.environ.get("BEDROCK_MODEL_ID") or "apac.amazon.nova-lite-v1:0"
