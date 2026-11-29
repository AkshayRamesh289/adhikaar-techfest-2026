import json
from datetime import date
from pathlib import Path

import pytest

import verify as v
from conftest import FakeS3, FakeTextract, load_ocr

TODAY = date(2026, 11, 29)
KEY = "uploads/0b6f3c0e-1d2a-4f7e-9c51-3a1f0c9d2b11/{}.jpg"
RAVI = {"name": "Ravi Kumar S", "age": 22, "state": "TN", "category": "OBC", "annual_income": 180000,
        "last_exam_percent": 88, "is_student": True}


def objects(*names):
    return {KEY.format(n): "\n".join(load_ocr(n)).encode("utf-8") for n in names}


def run(body, s3_objects=None, textract=None):
    return v.verify(body, s3=FakeS3(s3_objects), textract=textract or FakeTextract(), bucket="b", today=TODAY)


def doc(name, doc_type):
    return {"key": KEY.format(name), "docType": doc_type}


def by_id(d):
    return {c["id"]: c for c in d["checks"]}


class TestLimits:
    def test_limits_from_rules(self, schemes):
        tn = next(s for s in schemes if s["id"] == "tn-bc-mbc-scholarship")
        lim = v.scheme_limits(tn)
        assert lim["income_max"] == 250000 and lim["categories"] == ["OBC"] and lim["marks_min"] == 50
        assert lim["states"] == ["TN"] and (lim["age_min"], lim["age_max"]) == (16, 30)

    def test_any_branches_most_lenient(self):
        scheme = {"rules": {"any": [
            {"all": [{"field": "category", "op": "eq", "value": "SC"}, {"field": "annual_income", "op": "lte", "value": 250000}]},
            {"all": [{"field": "category", "op": "eq", "value": "OBC"}, {"field": "annual_income", "op": "lt", "value": 150000}]},
        ]}}
        lim = v.scheme_limits(scheme)
        assert lim["income_max"] == 250000 and lim["income_strict"] is False and lim["categories"] == ["SC", "OBC"]

    def test_no_scheme(self):
        assert v.scheme_limits(None) == {}


class TestEndToEnd:
    def test_tn_student_all_pass(self):
        docs = [("aadhaar", "aadhaar"), ("income_tn", "income_certificate"), ("caste_tn", "caste_certificate"),
                ("marksheet_pct", "marksheet"), ("bank", "bank_passbook")]
        res = run({"schemeId": "tn-bc-mbc-scholarship", "profile": {**RAVI, "name": "Ravi Kumar"},
                   "documents": [doc(n, t) for n, t in docs]}, objects(*[n for n, _ in docs]))
        assert set(res) == {"schemeId", "overall", "documents", "disclaimer"}
        assert res["schemeId"] == "tn-bc-mbc-scholarship"
        assert res["disclaimer"].startswith("Adhikaar pre-checks document contents.")
        statuses = {d["docType"]: d["status"] for d in res["documents"]}
        # Income cert issued 14 Mar 2026 = 8 months ago of 12 -> warn (expires soon); rest pass.
        assert statuses == {"aadhaar": "pass", "income_certificate": "warn", "caste_certificate": "pass",
                            "marksheet": "pass", "bank_passbook": "pass"}
        assert res["overall"] == "warn"
        inc = next(d for d in res["documents"] if d["docType"] == "income_certificate")
        assert inc["label"] == "Income Certificate"
        assert inc["extracted"]["annual_income"] == 180000 and inc["extracted"]["issue_date"] == "2026-03-14"
        c = by_id(inc)
        assert c["income_limit"] == {"id": "income_limit", "status": "pass",
                                     "message": "Income ₹1,80,000 is within the ₹2,50,000 limit"}
        assert c["issue_date_validity"]["message"] == "Issued 8 months ago; valid for 12 months"
        assert c["issue_date_validity"]["status"] == "warn"
        caste = by_id(next(d for d in res["documents"] if d["docType"] == "caste_certificate"))
        assert caste["category_match"]["message"] == "Category OBC (MBC) matches"

    def test_income_over_limit_fails(self):
        body = {"schemeId": "nsp-post-matric-sc", "profile": {"name": "Ravi Kumar"},
                "documents": [doc("income_tn", "income_certificate")]}
        objs = {KEY.format("income_tn"): "\n".join(load_ocr("income_tn")).replace("1,80,000", "3,20,000").encode()}
        res = run(body, objs)
        c = by_id(res["documents"][0])["income_limit"]
        assert c["status"] == "fail" and c["message"] == "Income ₹3,20,000 exceeds the ₹2,50,000 limit"
        assert res["overall"] == "fail"

    def test_category_mismatch_fails(self):
        res = run({"schemeId": "nsp-post-matric-sc", "profile": {"name": "Ravi Kumar S", "category": "SC"},
                   "documents": [doc("caste_tn", "caste_certificate")]}, objects("caste_tn"))
        c = by_id(res["documents"][0])["category_match"]
        assert c["status"] == "fail" and "OBC (MBC)" in c["message"] and "SC" in c["message"]

    def test_name_mismatch_and_missing_profile_name(self):
        res = run({"profile": {"name": "Priya Sharma"}, "documents": [doc("income_tn", "income_certificate")]},
                  objects("income_tn"))
        assert by_id(res["documents"][0])["name_match"]["status"] == "fail"
        res = run({"profile": {}, "documents": [doc("income_tn", "income_certificate")]}, objects("income_tn"))
        assert by_id(res["documents"][0])["name_match"]["status"] == "warn"
        assert res["schemeId"] is None

    def test_expired_income_certificate(self):
        res = run({"profile": {"name": "Sunita Devi"}, "documents": [doc("income_up", "income_certificate")]},
                  objects("income_up"))
        c = by_id(res["documents"][0])["issue_date_validity"]
        assert c["status"] == "fail" and c["message"].startswith("Issued 22 months ago")

    def test_marks_below_minimum(self):
        objs = {KEY.format("m"): b"Name of the Candidate : RAVI KUMAR S\nGRAND TOTAL 240 / 600"}
        res = run({"schemeId": "tn-bc-mbc-scholarship", "profile": RAVI,
                   "documents": [{"key": KEY.format("m"), "docType": "marksheet"}]}, objs)
        c = by_id(res["documents"][0])["marks_threshold"]
        assert c["status"] == "fail" and c["message"] == "Marks 40% are below the 50% minimum"

    def test_disability_threshold_from_scheme(self):
        res = run({"schemeId": "pm-disability-pension", "profile": {"name": "Divya M"},
                   "documents": [doc("disability", "disability_certificate")]}, objects("disability"))
        c = by_id(res["documents"][0])["disability_percent"]
        assert c["status"] == "fail" and "80%" in c["message"]

    def test_aadhaar_age_outside_scheme_range(self):
        res = run({"schemeId": "tn-bc-mbc-scholarship", "profile": {"name": "Priya Sharma", "age": 27},
                   "documents": [doc("aadhaar_yob", "aadhaar")]}, objects("aadhaar_yob"))
        c = by_id(res["documents"][0])
        assert c["aadhaar_number"]["status"] == "pass" and c["dob_or_age"]["status"] == "pass"
        res = run({"schemeId": "tn-bc-mbc-scholarship", "profile": {"name": "Ravi Kumar"},
                   "documents": [doc("aadhaar", "aadhaar")]},
                  {KEY.format("aadhaar"): "\n".join(load_ocr("aadhaar")).replace("2004", "1990").encode()})
        assert by_id(res["documents"][0])["dob_or_age"]["status"] == "fail"

    def test_domicile_state(self):
        res = run({"schemeId": "tn-bc-mbc-scholarship", "profile": {"name": "Arjun Mehta"},
                   "documents": [doc("domicile", "domicile_certificate")]}, objects("domicile"))
        c = by_id(res["documents"][0])["state_match"]
        assert c["status"] == "fail" and "Maharashtra" in c["message"] and "Tamil Nadu" in c["message"]

    def test_unreadable_document_warns(self):
        objs = {KEY.format("blurry"): b"~~ ., -- |"}
        res = run({"profile": {}, "documents": [{"key": KEY.format("blurry"), "docType": "income_certificate"}]}, objs)
        d = res["documents"][0]
        assert d["status"] == "warn" and d["checks"][0]["message"] == v.UNREADABLE_MSG
        assert res["overall"] == "warn"

    def test_textract_unsupported_document_is_unreadable(self):
        res = run({"documents": [doc("aadhaar", "aadhaar")]}, objects("aadhaar"),
                  FakeTextract(error="UnsupportedDocumentException"))
        assert res["documents"][0]["checks"][0]["message"] == v.UNREADABLE_MSG

    def test_textract_throttled_is_warn_not_crash(self):
        res = run({"documents": [doc("aadhaar", "aadhaar")]}, objects("aadhaar"),
                  FakeTextract(error="ProvisionedThroughputExceededException"))
        assert res["documents"][0]["status"] == "warn" and "try again" in res["documents"][0]["checks"][0]["message"]

    @pytest.mark.parametrize("code", ["SubscriptionRequiredException", "AccessDeniedException"])
    def test_textract_unavailable_is_503_for_browser_fallback(self, code):
        with pytest.raises(v.ApiError) as e:
            run({"documents": [doc("aadhaar", "aadhaar")]}, objects("aadhaar"), FakeTextract(error=code))
        assert e.value.status == 503

    def test_missing_object(self):
        res = run({"documents": [doc("nothere", "aadhaar")]}, {})
        assert res["documents"][0]["status"] == "warn" and "upload it again" in res["documents"][0]["checks"][0]["message"]

    def test_too_large(self):
        res = run({"documents": [doc("big", "aadhaar")]}, {KEY.format("big"): b"x" * (5 * 1024 * 1024 + 1)})
        assert "5 MB" in res["documents"][0]["checks"][0]["message"]

    def test_photo_not_ocrd(self):
        tx = FakeTextract()
        res = run({"documents": [doc("p", "photo")]}, {KEY.format("p"): b"\xff\xd8"}, tx)
        assert tx.calls == 0 and res["documents"][0]["status"] == "pass" and res["overall"] == "pass"

    def test_unknown_doc_type_still_name_checked(self):
        objs = {KEY.format("x"): b"Name: RAVI KUMAR S\nSome other certificate text here"}
        res = run({"profile": {"name": "Ravi Kumar"}, "documents": [{"key": KEY.format("x"), "docType": "other_doc"}]}, objs)
        assert by_id(res["documents"][0])["name_match"]["status"] == "pass"

    def test_ration_card_name_mismatch_is_only_warn(self):
        res = run({"profile": {"name": "Ravi Kumar"}, "documents": [doc("ration_tn", "ration_card")]}, objects("ration_tn"))
        assert res["documents"][0]["status"] == "warn"

    def test_profile_income_inconsistency_warns(self):
        res = run({"schemeId": "nsp-post-matric-sc", "profile": {"name": "Ravi Kumar S", "annual_income": 100000},
                   "documents": [doc("income_tn", "income_certificate")]}, objects("income_tn"))
        c = by_id(res["documents"][0])["income_limit"]
        assert c["status"] == "warn" and "₹1,00,000" in c["message"]


class TestValidation:
    @pytest.mark.parametrize("body", [
        [], {"documents": []}, {"documents": "x"},
        {"documents": [{"key": "secret/abc", "docType": "aadhaar"}]},
        {"documents": [{"key": "uploads/../etc/passwd", "docType": "aadhaar"}]},
        {"documents": [{"key": "uploads/0b6f3c0e-1d2a-4f7e-9c51-3a1f0c9d2b11/a.jpg", "docType": "AADHAAR!"}]},
        {"profile": "x", "documents": [{"key": KEY.format("a"), "docType": "aadhaar"}]},
        {"schemeId": 5, "documents": [{"key": KEY.format("a"), "docType": "aadhaar"}]},
        {"documents": [{"key": KEY.format(i), "docType": "aadhaar"} for i in range(11)]},
    ])
    def test_bad_requests(self, body):
        with pytest.raises(v.ApiError) as e:
            run(body)
        assert e.value.status == 400

    def test_unknown_scheme_404(self):
        with pytest.raises(v.ApiError) as e:
            run({"schemeId": "nope", "documents": [doc("a", "aadhaar")]})
        assert e.value.status == 404


def test_worst():
    assert v.worst(["pass", "warn"]) == "warn"
    assert v.worst(["pass", "fail", "warn"]) == "fail"
    assert v.worst([]) == "pass"


def test_bundled_doc_types_override(monkeypatch, tmp_path):
    p = tmp_path / "doc_types.json"
    p.write_text(json.dumps({"items": [
        {"type": "ration_card", "label": "Ration Card (PDS)", "validity_months": None,
         "checks": ["name_match", "state_match", "not_a_real_check"], "verifiable": True},
        {"type": "service_certificate", "label": "Service Certificate", "checks": ["name_match"], "verifiable": True},
    ]}), encoding="utf-8")
    monkeypatch.setattr(v, "_BUNDLED_DOC_TYPES", str(p))
    monkeypatch.setattr(v, "_doc_type_cache", None)
    cat = v.doc_types()
    assert cat["ration_card"]["label"] == "Ration Card (PDS)"
    assert cat["ration_card"]["checks"] == ["name_match", "state_match"]
    assert cat["service_certificate"]["checks"] == ["name_match"]
    assert cat["aadhaar"]["checks"] == ["name_match", "aadhaar_number", "dob_or_age"]  # defaults kept


def test_real_data_doc_types_if_present(monkeypatch):
    real = Path(__file__).resolve().parents[2] / "data" / "doc_types.json"
    if not real.exists():
        pytest.skip("data/doc_types.json not written yet")
    monkeypatch.setattr(v, "_BUNDLED_DOC_TYPES", str(real))
    monkeypatch.setattr(v, "_doc_type_cache", None)
    cat = v.doc_types()
    for t in ("aadhaar", "income_certificate", "caste_certificate", "marksheet", "bank_passbook"):
        assert cat[t]["checks"], t
    assert cat["photo"]["checks"] == []
