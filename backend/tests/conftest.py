"""Shared fixtures. Tests run fully offline: no boto3, no AWS credentials."""

import io
import json
import os
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
FUNCTIONS = HERE.parent / "functions"
sys.path.insert(0, str(FUNCTIONS))
FIXTURES = HERE / "fixtures"

import rules  # noqa: E402
import verify  # noqa: E402


def load_ocr(name: str) -> list[str]:
    return (FIXTURES / "ocr" / f"{name}.txt").read_text(encoding="utf-8").splitlines()


@pytest.fixture
def schemes():
    return json.loads((FIXTURES / "schemes.json").read_text(encoding="utf-8"))["items"]


@pytest.fixture(autouse=True)
def isolated_scheme_source(monkeypatch, schemes):
    """Point the rule engine at the test fixture instead of DynamoDB / bundled file."""
    monkeypatch.delenv("TABLE_NAME", raising=False)
    monkeypatch.setattr(rules, "BUNDLED_PATH", str(FIXTURES / "schemes.json"))
    monkeypatch.setattr(rules, "table_factory", lambda: None)
    # Use the built-in doc-type catalogue even if the integrator copied doc_types.json in.
    monkeypatch.setattr(verify, "_BUNDLED_DOC_TYPES", str(FIXTURES / "does-not-exist.json"))
    monkeypatch.setattr(verify, "_doc_type_cache", None)
    rules.clear_cache()
    yield
    rules.clear_cache()


class FakeClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class FakeS3:
    """Stores objects in memory: key -> bytes."""

    def __init__(self, objects=None):
        self.objects = dict(objects or {})
        self.presigned = []

    def get_object(self, Bucket, Key):
        if Key not in self.objects:
            raise FakeClientError("NoSuchKey")
        data = self.objects[Key]
        return {"Body": io.BytesIO(data), "ContentLength": len(data)}

    def generate_presigned_url(self, op, Params, ExpiresIn):
        self.presigned.append((op, Params, ExpiresIn))
        return f"https://{Params['Bucket']}.s3.ap-south-1.amazonaws.com/{Params['Key']}?X-Amz-Signature=fake"


class FakeTextract:
    """Returns LINE blocks for the text stored in the S3 object bytes.

    Test objects are simply the OCR text encoded as UTF-8, so the 'image' *is* its text.
    Raise `error` (a FakeClientError code) to simulate Textract failures.
    """

    def __init__(self, error=None):
        self.error = error
        self.calls = 0

    def detect_document_text(self, Document):
        self.calls += 1
        if self.error:
            raise FakeClientError(self.error)
        text = Document["Bytes"].decode("utf-8")
        blocks = [{"BlockType": "PAGE"}]
        for i, line in enumerate(l for l in text.splitlines() if l.strip()):
            blocks.append({"BlockType": "LINE", "Text": line, "Confidence": 98.0, "Id": str(i)})
            for w in line.split():
                blocks.append({"BlockType": "WORD", "Text": w})
        return {"Blocks": blocks, "DocumentMetadata": {"Pages": 1}}


@pytest.fixture
def fake_s3():
    return FakeS3()


@pytest.fixture
def fake_textract():
    return FakeTextract()


@pytest.fixture(autouse=True)
def bucket_env(monkeypatch):
    monkeypatch.setenv("BUCKET_NAME", "test-bucket")
