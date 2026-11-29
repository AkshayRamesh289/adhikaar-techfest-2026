import base64
import json

import pytest

import app
from conftest import FakeS3, FakeTextract, load_ocr


def ev(method, path, body=None, b64=False):
    e = {"version": "2.0", "rawPath": path, "requestContext": {"http": {"method": method, "path": path}}}
    if body is not None:
        raw = body if isinstance(body, str) else json.dumps(body)
        e["body"] = base64.b64encode(raw.encode()).decode() if b64 else raw
        e["isBase64Encoded"] = b64
    return e


def call(*a, **kw):
    r = app.lambda_handler(ev(*a, **kw), None)
    assert r["headers"]["Access-Control-Allow-Origin"] == "*"
    return r["statusCode"], (json.loads(r["body"]) if r["body"] else None)


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    s3, tx = FakeS3(), FakeTextract()
    monkeypatch.setattr(app, "clients", {"s3": s3, "textract": tx})
    return s3, tx


def test_health():
    assert call("GET", "/health") == (200, {"ok": True})


def test_trailing_slash_and_options():
    assert call("GET", "/health/")[0] == 200
    r = app.lambda_handler(ev("OPTIONS", "/verify"), None)
    assert r["statusCode"] == 204 and r["headers"]["Access-Control-Allow-Methods"]


def test_404_and_405():
    assert call("GET", "/nope")[0] == 404
    assert call("GET", "/verify")[0] == 405


def test_schemes():
    status, body = call("GET", "/schemes")
    assert status == 200 and len(body["items"]) == 6


def test_eligibility():
    status, body = call("POST", "/eligibility", {"profile": {"occupation": "farmer", "land_acres": 2, "state": "KA"}})
    assert status == 200 and body["count"] == len(body["results"])
    assert body["results"][0]["status"] == "eligible"
    assert "tn-bc-mbc-scholarship" not in [r["id"] for r in body["results"]]


def test_eligibility_base64_body():
    status, body = call("POST", "/eligibility", {"profile": {}}, b64=True)
    assert status == 200 and body["count"] == 6


@pytest.mark.parametrize("body", [None, "", "not json", "[1,2]", {"profile": "x"}, {"nope": 1}])
def test_eligibility_bad_input(body):
    assert call("POST", "/eligibility", body)[0] == 400


def test_upload_url(fakes):
    s3, _ = fakes
    status, body = call("POST", "/upload-url", {"fileName": "My Income Cert (1).JPG", "contentType": "image/jpeg",
                                                 "docType": "income_certificate"})
    assert status == 200 and body["expiresIn"] == 300
    assert body["key"].startswith("uploads/") and body["key"].endswith("/My_Income_Cert_1.jpg")
    assert body["uploadUrl"].startswith("https://")
    op, params, exp = s3.presigned[0]
    assert op == "put_object" and params["ContentType"] == "image/jpeg" and params["Bucket"] == "test-bucket" and exp == 300


@pytest.mark.parametrize("body", [
    {"fileName": "a.exe", "contentType": "application/x-msdownload"},
    {"fileName": "a.gif", "contentType": "image/gif"},
    {"contentType": "image/png"},
    {"fileName": "a.png", "contentType": "image/png", "size": 6 * 1024 * 1024},
    {"fileName": "a.png", "contentType": "image/png", "docType": "../x"},
])
def test_upload_url_bad_input(body):
    assert call("POST", "/upload-url", body)[0] == 400


def test_upload_filename_sanitised():
    assert app.sanitize_filename("..\\..\\evil/../x.pdf", "application/pdf") == "x.pdf"
    assert app.sanitize_filename("noext", "image/png") == "noext.png"
    assert app.sanitize_filename("....", "image/jpeg") == "file.jpg"


def test_verify_roundtrip(fakes):
    s3, tx = fakes
    _, up = call("POST", "/upload-url", {"fileName": "inc.pdf", "contentType": "application/pdf"})
    s3.objects[up["key"]] = "\n".join(load_ocr("income_tn")).encode()
    status, body = call("POST", "/verify", {"schemeId": "tn-bc-mbc-scholarship", "profile": {"name": "Ravi Kumar S"},
                                            "documents": [{"key": up["key"], "docType": "income_certificate"}]})
    assert status == 200 and body["overall"] in ("pass", "warn")
    assert body["documents"][0]["extracted"]["annual_income"] == 180000 and tx.calls == 1


def test_verify_rejects_foreign_keys():
    status, body = call("POST", "/verify", {"documents": [{"key": "private/x.jpg", "docType": "aadhaar"}]})
    assert status == 400 and "uploads/" in body["error"]


def test_verify_unknown_scheme_404():
    k = "uploads/0b6f3c0e-1d2a-4f7e-9c51-3a1f0c9d2b11/a.jpg"
    assert call("POST", "/verify", {"schemeId": "zzz", "documents": [{"key": k, "docType": "aadhaar"}]})[0] == 404


def test_internal_error_is_500(monkeypatch):
    def boom(_):
        raise RuntimeError("x")

    monkeypatch.setitem(app.ROUTES, ("GET", "/health"), boom)
    status, body = call("GET", "/health")
    assert status == 500 and body == {"error": "Internal server error"}


def test_body_too_large():
    assert call("POST", "/eligibility", {"profile": {"x": "a" * 300_000}})[0] == 413
