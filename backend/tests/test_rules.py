import rules
from rules import evaluate_node, evaluate_scheme, evaluate_all

C = lambda field, op, value=None, label=None: {"field": field, "op": op, "value": value, "label": label or f"{field}-{op}"}


class TestConditions:
    def test_missing_null_empty_are_unknown(self):
        cond = C("age", "gte", 18)
        for profile in ({}, {"age": None}, {"age": ""}, {"age": "  "}):
            assert evaluate_node(cond, profile)["result"] == "unknown"

    def test_zero_and_false_are_known(self):
        assert evaluate_node(C("land_acres", "gt", 0), {"land_acres": 0})["result"] == "fail"
        assert evaluate_node(C("bpl", "is_false"), {"bpl": False})["result"] == "pass"

    def test_all_ops(self):
        p = {"age": 20, "state": "TN", "category": "SC", "bpl": True, "pct": 72.5}
        cases = [
            (C("age", "eq", 20), "pass"), (C("age", "neq", 20), "fail"),
            (C("category", "in", ["SC", "ST"]), "pass"), (C("category", "not_in", ["SC", "ST"]), "fail"),
            (C("age", "lt", 20), "fail"), (C("age", "lte", 20), "pass"),
            (C("age", "gt", 19), "pass"), (C("age", "gte", 21), "fail"),
            (C("age", "between", [18, 20]), "pass"), (C("age", "between", [21, 25]), "fail"),
            (C("bpl", "is_true"), "pass"), (C("bpl", "is_false"), "fail"),
            (C("pct", "gte", 72.5), "pass"), (C("state", "eq", "KA"), "fail"),
        ]
        for cond, want in cases:
            assert evaluate_node(cond, p)["result"] == want, cond

    def test_loose_equality_matches_engine_js(self):
        assert evaluate_node(C("x", "eq", 180000), {"x": 180000.0})["result"] == "pass"
        assert evaluate_node(C("x", "eq", 180000), {"x": "180000"})["result"] == "pass"
        assert evaluate_node(C("x", "eq", "farmer"), {"x": "Farmer "})["result"] == "pass"
        assert evaluate_node(C("x", "in", ["SC", "ST"]), {"x": "sc"})["result"] == "pass"
        assert evaluate_node(C("x", "is_true"), {"x": "yes"})["result"] == "pass"
        assert evaluate_node(C("x", "is_true"), {"x": "maybe"})["result"] == "fail"
        assert evaluate_node(C("x", "eq", True), {"x": "true"})["result"] == "pass"
        assert evaluate_node(C("x", "gte", 18), {"x": float("nan")})["result"] == "unknown"

    def test_unknown_op_fails(self):
        assert evaluate_node(C("age", "approx", 5), {"age": 5})["result"] == "fail"


class TestGroups:
    def test_all_semantics(self):
        node = {"all": [C("a", "eq", 1, "A"), C("b", "eq", 1, "B")]}
        assert evaluate_node(node, {"a": 1, "b": 1})["result"] == "pass"
        assert evaluate_node(node, {"a": 1})["result"] == "unknown"
        assert evaluate_node(node, {"b": 2})["result"] == "fail"  # fail beats unknown

    def test_any_semantics(self):
        node = {"any": [C("a", "eq", 1, "A"), C("b", "eq", 1, "B")]}
        assert evaluate_node(node, {"a": 2, "b": 1})["result"] == "pass"
        assert evaluate_node(node, {"b": 1})["result"] == "pass"  # pass beats unknown
        assert evaluate_node(node, {"a": 2})["result"] == "unknown"
        assert evaluate_node(node, {"a": 2, "b": 2})["result"] == "fail"

    def test_nested_and_labels_from_all_leaves(self):
        node = {"all": [
            C("area", "eq", "rural", "Rural"),
            {"any": [C("bpl", "is_true", label="BPL"), C("income", "lt", 300000, "Low income"),
                     {"all": [C("sc", "is_true", label="SC"), C("age", "gte", 60, "Senior")]}]},
        ]}
        r = evaluate_node(node, {"area": "rural", "bpl": False, "income": 100000})
        assert r["result"] == "pass"
        assert r["reasons"] == ["Rural", "Low income"]
        assert r["failed"] == ["BPL"]
        assert r["unknown"] == ["SC", "Senior"]

        r = evaluate_node(node, {"area": "urban", "bpl": True})
        assert r["result"] == "fail"

    def test_empty_rules_pass(self):
        assert evaluate_node(None, {})["result"] == "pass"
        assert evaluate_node({}, {})["result"] == "pass"
        assert evaluate_node({"all": []}, {})["result"] == "pass"
        assert evaluate_node({"any": []}, {})["result"] == "pass"


class TestScheme:
    def test_result_shape(self, schemes):
        r = evaluate_scheme(schemes[0], {"occupation": "farmer", "land_acres": 2})
        for k in ("id", "name", "name_hi", "type", "category", "level", "state", "summary", "benefits",
                  "apply_url", "source_url", "deadline", "exam_spec_id", "documents", "eligibility_text",
                  "status", "reasons", "failed", "unknown", "score"):
            assert k in r
        assert r["status"] == "eligible" and r["score"] == 1.0
        assert r["reasons"] == ["You are a farmer", "You own cultivable land"]

    def test_maybe_and_score(self, schemes):
        r = evaluate_scheme(schemes[0], {"occupation": "farmer"})
        assert r["status"] == "maybe" and r["score"] == 0.5 and r["unknown"] == ["You own cultivable land"]

    def test_no_conditions_score_one(self, schemes):
        jee = next(s for s in schemes if s["id"] == "jee-main")
        r = evaluate_scheme(jee, {})
        assert r["status"] == "eligible" and r["score"] == 1.0

    def test_state_scheme_filtered_for_other_state(self, schemes):
        tn = next(s for s in schemes if s["id"] == "tn-bc-mbc-scholarship")
        good = {"state": "TN", "category": "OBC", "annual_income": 100000, "last_exam_percent": 80, "age": 20}
        assert evaluate_scheme(tn, good)["status"] == "eligible"
        assert evaluate_scheme(tn, {**good, "state": "KA"})["status"] == "not_eligible"
        assert evaluate_scheme(tn, {k: v for k, v in good.items() if k != "state"})["status"] == "maybe"


class TestEvaluateAll:
    def test_filters_and_sorts(self, schemes):
        profile = {"occupation": "farmer", "land_acres": 1, "area": "rural", "bpl": True, "state": "KA"}
        res = evaluate_all(schemes, profile)
        ids = [r["id"] for r in res]
        assert all(r["status"] in ("eligible", "maybe") for r in res)
        assert "tn-bc-mbc-scholarship" not in ids  # other state
        # eligible first, then by score desc, then name asc
        eligible = [r for r in res if r["status"] == "eligible"]
        assert {r["id"] for r in eligible} == {"pm-kisan", "pm-awas-gramin", "jee-main"}
        awas = next(r for r in res if r["id"] == "pm-awas-gramin")
        assert awas["unknown"] == ["Family income below ₹3,00,000"] and round(awas["score"], 2) == 0.67
        assert res.index(eligible[-1]) < min((i for i, r in enumerate(res) if r["status"] == "maybe"), default=99)
        keys = [(rules.STATUS_ORDER[r["status"]], -r["score"], r["name"].lower()) for r in res]
        assert keys == sorted(keys)

    def test_empty_profile_all_maybe_or_eligible(self, schemes):
        res = evaluate_all(schemes, {})
        assert len(res) == len(schemes)


class TestLoading:
    def test_dynamo_items_preferred_and_decimals_converted(self, monkeypatch):
        from decimal import Decimal

        class Table:
            def __init__(self):
                self.calls = 0

            def scan(self, **kw):
                self.calls += 1
                if "ExclusiveStartKey" not in kw:
                    return {"Items": [{"id": "b", "name": "B", "rules": {"field": "age", "op": "gte", "value": Decimal("18")}}],
                            "LastEvaluatedKey": {"id": "b"}}
                return {"Items": [{"id": "a", "name": "A", "x": Decimal("2.5")}]}

        t = Table()
        monkeypatch.setattr(rules, "table_factory", lambda: t)
        rules.clear_cache()
        items = rules.load_schemes()
        assert [i["id"] for i in items] == ["a", "b"]
        assert items[1]["rules"]["value"] == 18 and isinstance(items[1]["rules"]["value"], int)
        assert items[0]["x"] == 2.5
        rules.load_schemes()
        assert t.calls == 2  # cached

    def test_fallback_when_dynamo_fails_or_empty(self, monkeypatch):
        def boom():
            raise RuntimeError("no creds")

        monkeypatch.setattr(rules, "table_factory", boom)
        rules.clear_cache()
        assert len(rules.load_schemes()) == 6

    def test_missing_bundled_file_is_graceful(self, monkeypatch, tmp_path):
        monkeypatch.setattr(rules, "BUNDLED_PATH", str(tmp_path / "nope.json"))
        rules.clear_cache()
        assert rules.load_schemes() == []
        assert rules.get_scheme("pm-kisan") is None
