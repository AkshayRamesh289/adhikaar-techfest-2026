import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import seed  # noqa: E402

FIX = Path(__file__).resolve().parent / "fixtures" / "schemes.json"


def test_load_items_uses_decimal(tmp_path):
    p = tmp_path / "s.json"
    p.write_text('{"items": [{"id": "a", "rules": {"field": "x", "op": "gte", "value": 72.5}}]}')
    items = seed.load_items(p)
    assert items[0]["rules"]["value"] == Decimal("72.5")


def test_fixture_dry_run(capsys):
    assert seed.main(["--file", str(FIX), "--dry-run"]) == 0
    assert "Loaded 6 items" in capsys.readouterr().out


def test_duplicate_ids_rejected(tmp_path):
    p = tmp_path / "s.json"
    p.write_text('{"items": [{"id": "a"}, {"id": "a"}]}')
    try:
        seed.load_items(p)
    except SystemExit as e:
        assert "Duplicate" in str(e)
    else:
        raise AssertionError("expected SystemExit")
