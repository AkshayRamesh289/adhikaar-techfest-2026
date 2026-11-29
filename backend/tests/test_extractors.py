from datetime import date

import pytest

import extractors as ex
from conftest import load_ocr

TODAY = date(2026, 11, 29)


def X(doc_type, fixture):
    return ex.extract(doc_type, load_ocr(fixture), today=TODAY)


class TestHelpers:
    @pytest.mark.parametrize("n,want", [(0, "₹0"), (999, "₹999"), (1000, "₹1,000"), (180000, "₹1,80,000"),
                                        (250000, "₹2,50,000"), (12345678, "₹1,23,45,678"), (1500.5, "₹1,500.50")])
    def test_format_inr(self, n, want):
        assert ex.format_inr(n) == want

    @pytest.mark.parametrize("text,want", [
        ("Rs. 1,80,000/-", 180000), ("Rs 1,80,000/-", 180000), ("₹1,80,000", 180000), ("₹ 96,000", 96000),
        ("INR 250000", 250000), ("Rs.1.8 lakh", 180000), ("1.5 lakhs per annum", 150000),
        ("Rupees One Lakh Eighty Thousand Only", 180000), ("Rupees Two Lakh Fifty Thousand only", 250000),
        ("Rupees Ninety Six Thousand Five Hundred only", 96500),
    ])
    def test_parse_amount(self, text, want):
        assert ex.parse_amount(text) == want

    def test_words_to_number(self):
        assert ex.words_to_number("One Lakh Eighty Thousand") == 180000
        assert ex.words_to_number("twelve crore three lakh") == 120300000
        assert ex.words_to_number("hello") is None

    @pytest.mark.parametrize("text,want", [
        ("14/03/2026", date(2026, 3, 14)), ("14-03-2026", date(2026, 3, 14)), ("14.03.2026", date(2026, 3, 14)),
        ("14 March 2026", date(2026, 3, 14)), ("14th Mar, 2026", date(2026, 3, 14)), ("March 14, 2026", date(2026, 3, 14)),
        ("2026-03-14", date(2026, 3, 14)), ("5-Sep-2025", date(2025, 9, 5)), ("31/02/2026", None),
    ])
    def test_parse_date(self, text, want):
        assert ex.parse_date(text) == want

    def test_months_between(self):
        assert ex.months_between(date(2026, 3, 14), date(2026, 11, 29)) == 8
        assert ex.months_between(date(2026, 3, 30), date(2026, 4, 29)) == 0

    def test_state_lookup(self):
        assert ex.find_state("resident of Tamilnadu") == "TN"
        assert ex.find_state("State of Orissa") == "OD"
        assert ex.find_state("Government of Andhra Pradesh") == "AP"
        assert ex.find_state("Pondicherry") == "PY"
        assert ex.find_state("nothing here") is None
        # resident-of wording beats a header mention
        assert ex.find_state("Government of Karnataka. He is a permanent resident of Kerala.") == "KL"

    def test_verhoeff(self):
        assert ex.verhoeff_valid("234567890124")
        assert not ex.verhoeff_valid("234567890123")
        assert ex.mask_aadhaar("2345 6789 0124") == "XXXX XXXX 0124"


class TestNameMatch:
    @pytest.mark.parametrize("a,b", [
        ("Ravi Kumar", "RAVI KUMAR"), ("Ravi Kumar", "RAVI KUMAR S"), ("S. Ravi Kumar", "Ravi Kumar Selvam"),
        ("Thiru Ravi Kumar", "RAVI KUMAR"), ("Kumar Ravi", "Ravi Kumar"), ("Ravikumar", "RAVI KUMAR"),
        ("Ravi Kumar", "Ravi Kumaar"), ("Smt. Sunita Devi", "SUNITA DEVI"),
    ])
    def test_pass(self, a, b):
        assert ex.name_similarity(a, b) >= 0.8

    @pytest.mark.parametrize("a,b", [("Ravi", "Ravi Kumar Selvam"), ("Ravi Kumar", "Ravi Shankar")])
    def test_warn(self, a, b):
        assert 0.6 <= ex.name_similarity(a, b) < 0.8

    @pytest.mark.parametrize("a,b", [("Priya Sharma", "Meena Kumari"), ("Arjun Mehta", "Sunita Devi"), ("", "X")])
    def test_fail(self, a, b):
        assert ex.name_similarity(a, b) < 0.6


class TestAadhaar:
    def test_front_with_dob(self):
        x = X("aadhaar", "aadhaar")
        assert x["aadhaar_number"] == "XXXX XXXX 0124"
        assert x["aadhaar_valid"] is True
        assert x["name"] == "RAVI KUMAR"
        assert x["dob"] == "2004-08-15" and x["age"] == 22
        assert x["gender"] == "male"
        assert "9134" not in str(x)  # VID not mistaken for Aadhaar, full number never output

    def test_year_of_birth(self):
        x = X("aadhaar", "aadhaar_yob")
        assert x["year_of_birth"] == 1999 and x["age"] == 27
        assert x["gender"] == "female" and x["name"] == "PRIYA SHARMA"
        assert x["aadhaar_number"].endswith("3451")

    def test_inline_number(self):
        x = ex.extract("aadhaar", ["Your Aadhaar No. : 2345 6789 0124 enrolment"], today=TODAY)
        assert x["aadhaar_number"] == "XXXX XXXX 0124"


class TestIncome:
    def test_tamil_nadu(self):
        x = X("income_certificate", "income_tn")
        assert x["name"] == "RAVI KUMAR S"
        assert x["annual_income"] == 180000
        assert x["issue_date"] == "2026-03-14"
        assert x["state"] == "TN"

    def test_uttar_pradesh_rupee_symbol(self):
        x = X("income_certificate", "income_up")
        assert x["name"] == "SUNITA DEVI" and x["annual_income"] == 96000 and x["issue_date"] == "2025-01-02"

    def test_words_only_and_text_date(self):
        x = X("income_certificate", "income_words")
        assert x["annual_income"] == 250000 and x["issue_date"] == "2026-06-05"
        assert x["name"] == "LAKSHMI NARAYANAN"

    def test_lakh(self):
        x = X("income_certificate", "income_lakh")
        assert x["annual_income"] == 180000 and x["issue_date"] == "2026-09-10" and x["name"] == "ARJUN MEHTA"

    def test_monthly_converted(self):
        x = ex.extract("income_certificate", ["Monthly income of the family is Rs. 15,000 per month"], today=TODAY)
        assert x["annual_income"] == 180000 and x["income_period"] == "monthly_converted"

    def test_table_without_currency(self):
        x = ex.extract("income_certificate", ["Income for the year 2025-26", "Total Annual Income : 1,20,000"], today=TODAY)
        assert x["annual_income"] == 120000


class TestCaste:
    def test_tn_mbc_maps_to_obc(self):
        x = X("caste_certificate", "caste_tn")
        assert x["category"] == "OBC" and x["community"] == "MBC"
        assert x["caste_name"] == "Vanniyar" and x["name"] == "RAVI KUMAR S"

    def test_sc(self):
        x = X("caste_certificate", "caste_sc")
        assert x["category"] == "SC" and x["name"] == "MEENA KUMARI" and x["state"] == "RJ"

    def test_labelled_obc(self):
        x = X("caste_certificate", "caste_obc")
        assert x["category"] == "OBC" and x["name"] == "AMIT KUMAR"

    @pytest.mark.parametrize("text,cat,comm", [
        ("belongs to Kallar community recognised as Denotified Community", "OBC", "DNC"),
        ("belongs to Labbai community which is Backward Class (Muslim)", "OBC", "BC"),
        ("Community: BC", "OBC", "BC"), ("Community: MBC", "OBC", "MBC"), ("Community: DNC", "OBC", "DNC"),
        ("belongs to Gond tribe which is recognised as Scheduled Tribe", "ST", "ST"),
        ("वह अनुसूचित जाति से संबंधित है", "SC", "SC"),
        ("Category: EWS", "EWS", "EWS"),
    ])
    def test_variants(self, text, cat, comm):
        x = ex.extract("caste_certificate", [text], today=TODAY)
        assert (x.get("category"), x.get("community")) == (cat, comm)

    def test_street_abbreviation_not_st(self):
        x = ex.extract("caste_certificate", ["12 Main ST, Chennai", "Caste certificate"], today=TODAY)
        assert "category" not in x


class TestMarksheet:
    def test_total_out_of(self):
        x = X("marksheet", "marksheet_pct")
        assert x["percentage"] == 88.0 and x["marks_obtained"] == 528 and x["max_marks"] == 600
        assert x["name"] == "RAVI KUMAR S"

    def test_explicit_percentage(self):
        x = X("marksheet", "marksheet_explicit")
        assert x["percentage"] == 87.6 and x["name"] == "PRIYA SHARMA"

    def test_cgpa(self):
        x = X("marksheet", "marksheet_cgpa")
        assert x["cgpa"] == 8.2 and x["percentage"] == 77.9

    def test_obtained_and_maximum(self):
        x = ex.extract("marksheet", ["Maximum Marks 500", "Marks Obtained 410"], today=TODAY)
        assert x["percentage"] == 82.0


class TestOthers:
    def test_domicile(self):
        x = X("domicile_certificate", "domicile")
        assert x["state"] == "MH" and x["state_name"] == "Maharashtra" and x["name"] == "ARJUN MEHTA"

    def test_disability(self):
        x = X("disability_certificate", "disability")
        assert x["disability_percent"] == 55 and x["name"] == "DIVYA M" and x["disability_type"] == "locomotor"

    def test_bank_ifsc_ocr_fix_and_masking(self):
        x = X("bank_passbook", "bank")
        assert x["ifsc"] == "SBIN0012345"
        assert x["account_number"] == "XXXXXXXX9012"
        assert x["name"] == "RAVI KUMAR S"
        assert "321456789012" not in str(x)

    def test_ration(self):
        x = X("ration_card", "ration_tn")
        assert x["card_type"] == "PHH" and x["bpl"] is True and x["name"] == "SELVAM K" and x["members"] == 4

    @pytest.mark.parametrize("text,t,bpl", [("Card Type: PHH-AAY", "AAY", True), ("NPHH", "NPHH", False),
                                            ("Antyodaya Anna Yojana", "AAY", True), ("APL card", "APL", False)])
    def test_ration_types(self, text, t, bpl):
        x = ex.extract("ration_card", [text], today=TODAY)
        assert x["card_type"] == t and x["bpl"] is bpl

    def test_generic_does_not_use_dob_as_issue_date(self):
        x = ex.extract("birth_certificate", ["Name: Asha R", "Date of Birth: 01/01/2010", "Date: 05/02/2010"], today=TODAY)
        assert x["dob"] == "2010-01-01" and x["issue_date"] == "2010-02-05" and x["name"] == "ASHA R"

    def test_empty(self):
        assert ex.extract("income_certificate", [], today=TODAY) == {}
