#!/usr/bin/env python3
"""Load data/schemes.json into the Adhikaar DynamoDB table.

Usage (from the repo root):
    python backend/scripts/seed.py --stack adhikaar            # table name from stack outputs
    python backend/scripts/seed.py --table adhikaar-SchemesTable-XXXX
    TABLE_NAME=... python backend/scripts/seed.py

Floats are converted to Decimal (DynamoDB has no float type). Existing items
with the same id are overwritten; use --prune to delete items no longer in the file.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from decimal import Decimal
from pathlib import Path

DEFAULT_FILE = Path(__file__).resolve().parents[2] / "data" / "schemes.json"


def load_items(path: Path) -> list[dict]:
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh, parse_float=Decimal)  # exact Decimals, no float rounding
    items = data.get("items", []) if isinstance(data, dict) else data
    bad = [i for i, it in enumerate(items) if not isinstance(it, dict) or not it.get("id")]
    if bad:
        raise SystemExit(f"Items without an 'id' at positions {bad[:10]}")
    ids = [it["id"] for it in items]
    dupes = {x for x in ids if ids.count(x) > 1}
    if dupes:
        raise SystemExit(f"Duplicate ids: {sorted(dupes)}")
    return items


def table_from_stack(stack: str, region: str | None) -> str:
    import boto3

    cfn = boto3.client("cloudformation", region_name=region)
    outputs = cfn.describe_stacks(StackName=stack)["Stacks"][0].get("Outputs", [])
    for o in outputs:
        if o["OutputKey"] == "TableName":
            return o["OutputValue"]
    raise SystemExit(f"Stack {stack} has no TableName output")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--table", default=os.environ.get("TABLE_NAME"), help="DynamoDB table name (or TABLE_NAME env)")
    ap.add_argument("--stack", help="CloudFormation stack name to read the TableName output from")
    ap.add_argument("--file", type=Path, default=DEFAULT_FILE, help=f"schemes.json path (default {DEFAULT_FILE})")
    ap.add_argument("--region", default=os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1")
    ap.add_argument("--prune", action="store_true", help="delete table items whose id is not in the file")
    ap.add_argument("--dry-run", action="store_true", help="validate the file only")
    args = ap.parse_args(argv)

    items = load_items(args.file)
    print(f"Loaded {len(items)} items from {args.file}")
    if args.dry_run:
        return 0

    table_name = args.table or (table_from_stack(args.stack, args.region) if args.stack else None)
    if not table_name:
        ap.error("give --table, --stack or set TABLE_NAME")

    import boto3

    table = boto3.resource("dynamodb", region_name=args.region).Table(table_name)
    with table.batch_writer(overwrite_by_pkeys=["id"]) as batch:
        for it in items:
            batch.put_item(Item=it)
    print(f"Wrote {len(items)} items to {table_name} ({args.region})")

    if args.prune:
        keep = {it["id"] for it in items}
        stale, kwargs = [], {"ProjectionExpression": "id"}
        while True:
            page = table.scan(**kwargs)
            stale += [i["id"] for i in page.get("Items", []) if i["id"] not in keep]
            if "LastEvaluatedKey" not in page:
                break
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
        with table.batch_writer() as batch:
            for sid in stale:
                batch.delete_item(Key={"id": sid})
        print(f"Pruned {len(stale)} stale items")
    return 0


if __name__ == "__main__":
    sys.exit(main())
