import base64
import json

import pytest

import app
import extract as ex
from conftest import FakeClientError
from verify import ApiError

IMG = base64.b64encode(b"\xff\xd8\xff fake jpeg bytes").decode()


class FakeBedrock:
    def __init__(self, text="Name: KARTHIK RAJ\nDOB: 14/06/2008", error=None):
        self.text, self.error, self.calls = text, error, []

    def converse(self, **kw):
        self.calls.append(kw)
        if self.error:
            raise FakeClientError(self.error)
        return {"output": {"message": {"content": [{"text": self.text}]}}}


class FakeTextract:
    def __init__(self, lines=("Name: KARTHIK RAJ",), error=None):
        self.lines, self.error = lines, error

    def detect_document_text(self, Document):
        if self.error:
            raise FakeClientError(self.error)
        return {"Blocks": [{"BlockType": "LINE", "Text": t} for t in self.lines]}


def body(ctype="image/jpeg", data=IMG):
    return {"fileName": "a.jpg", "contentType": ctype, "data": data}


def test_bedrock_reads_in_memory():
    br = FakeBedrock()
    r = ex.extract(body(), bedrock=br, textract=FakeTextract(), model_id="apac.amazon.nova-lite-v1:0")
    assert r["engine"].startswith("bedrock:") and "KARTHIK RAJ" in r["text"]
    content = br.calls[0]["messages"][0]["content"]
    assert content[0]["image"]["format"] == "jpeg" and content[0]["image"]["source"]["bytes"].startswith(b"\xff\xd8")


def test_pdf_goes_as_document_block():
    br = FakeBedrock()
    ex.extract(body("application/pdf"), bedrock=br, textract=None, model_id="m")
    assert br.calls[0]["messages"][0]["content"][0]["document"]["format"] == "pdf"


def test_falls_back_to_textract_when_bedrock_not_enabled():
    r = ex.extract(body(), bedrock=FakeBedrock(error="AccessDeniedException"), textract=FakeTextract(), model_id="m")
    assert r["engine"] == "textract" and r["text"] == "Name: KARTHIK RAJ"


def test_503_when_no_reader_available_so_browser_falls_back():
    with pytest.raises(ApiError) as e:
        ex.extract(body(), bedrock=FakeBedrock(error="AccessDeniedException"),
                   textract=FakeTextract(error="SubscriptionRequiredException"), model_id="m")
    assert e.value.status == 503


@pytest.mark.parametrize("b,status", [
    (body("text/plain"), 400),
    (body(data="!!!not base64!!!"), 400),
    ({"contentType": "image/png"}, 400),
    (body(data=base64.b64encode(b"x" * (4 * 1024 * 1024 + 1)).decode()), 413),
])
def test_rejects_bad_input(b, status):
    with pytest.raises(ApiError) as e:
        ex.extract(b, bedrock=FakeBedrock(), textract=FakeTextract(), model_id="m")
    assert e.value.status == status


def test_handler_route(monkeypatch):
    monkeypatch.setitem(app.clients, "bedrock", FakeBedrock())
    monkeypatch.setitem(app.clients, "textract", FakeTextract())
    event = {"rawPath": "/extract", "requestContext": {"http": {"method": "POST"}}, "body": json.dumps(body())}
    r = app.lambda_handler(event)
    assert r["statusCode"] == 200 and json.loads(r["body"])["engine"].startswith("bedrock:")
