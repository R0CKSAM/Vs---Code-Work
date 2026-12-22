"""Resume ASN provider lookups and publish new metadata without dropping previous mappings."""
import json
import subprocess
import sys
from pathlib import Path

import duckdb
import pandas as pd

directory = Path(__file__).resolve().parent
etl = directory.parent.parent
stamp = Path(__file__).stem.removeprefix("asn_resume_")
cache = directory / "ip2location_asn_cache.json"
production = directory / "asnDecoded.csv"
counts = directory / f"asn_counts_{stamp}.csv"
decoded = directory / f"asn_current_decoded_{stamp}.csv"
summary = etl / "output/watch_hours/daily_tables/asn_daily.parquet"

with duckdb.connect(config={"threads": 2}) as db:
    observed = db.execute("""
        SELECT cast(try_cast(trim(asn) AS BIGINT) AS VARCHAR) AS asn,
            coalesce(sum(raw_ts_rows), 0)::BIGINT AS requests
        FROM read_parquet(?)
        WHERE regexp_full_match(trim(asn), '[0-9]+')
            AND try_cast(trim(asn) AS BIGINT) BETWEEN 1 AND 4294967295
        GROUP BY 1
    """, [str(summary)]).df()

before = pd.read_csv(production, dtype={"asn": str}, keep_default_na=False)
existing = set(before.asn)
cached = json.loads(cache.read_text(encoding="utf-8"))
if not cached or before.asn.duplicated().any():
    raise RuntimeError("ASN cache or production lookup failed integrity check")

def needs_lookup(asn):
    record = cached.get(asn, {})
    return record.get("as_name") in ("", None, "Unknown") or record.get("status") in ("failed", "unknown")

candidates = observed[observed.asn.map(lambda asn: asn not in existing or needs_lookup(asn))].copy()
older = before.loc[before.lookup_status.ne("ok"), ["asn", "requests"]].copy()
older = older[older.asn.str.fullmatch(r"[0-9]+") & older.asn.map(needs_lookup)]
older = older[~older.asn.isin(candidates.asn)]
candidates = pd.concat([candidates, older], ignore_index=True)
candidates["requests"] = pd.to_numeric(candidates.requests, errors="coerce").fillna(0).astype("int64")
candidates = candidates.sort_values("requests", ascending=False)
candidates.to_csv(counts, index=False)
print(f"ASN candidates: {len(candidates):,}; external lookups pending: {sum(candidates.asn.map(needs_lookup)):,}", flush=True)

def publish():
    if not decoded.is_file():
        return
    updates = pd.read_csv(decoded, dtype={"asn": str}, keep_default_na=False)
    current = pd.read_csv(production, dtype={"asn": str}, keep_default_na=False)
    if updates.asn.duplicated().any() or current.asn.duplicated().any():
        raise RuntimeError("Duplicate ASN mapping; production file preserved")
    original_keys = set(current.asn)
    current = current.set_index("asn")
    updates = updates.set_index("asn")
    metadata = [column for column in current.columns if column not in ("requests", "pct_rows")]
    for asn, row in updates.iterrows():
        if asn in current.index:
            if row.lookup_status == "ok" or current.at[asn, "lookup_status"] != "ok":
                current.loc[asn, metadata] = row[metadata]
        else:
            # The candidate ranking uses TS counts; original request-count metadata is unavailable for new keys.
            current.loc[asn, metadata] = row[metadata]
    if not original_keys.issubset(current.index) or not current.index.is_unique:
        raise RuntimeError("ASN mapping publication failed key validation")
    tmp = production.with_suffix(".csv.resume.tmp")
    current.reset_index().to_csv(tmp, index=False, encoding="utf-8")
    tmp.replace(production)
    print(f"Published {len(current):,} ASN mappings; status counts: {current.lookup_status.value_counts().to_dict()}", flush=True)

try:
    if len(candidates):
        result = subprocess.run(
            [sys.executable, "-u", str(etl / "src/tools/asn/asn_smart_lookup.py"),
             "--csv", str(counts), "--output", str(decoded), "--cache", str(cache),
             "--refresh-unknown", "--batch-save-every", "5"],
            check=False,
        )
        if result.returncode:
            raise RuntimeError(f"ASN decoder exited with {result.returncode}")
finally:
    publish()
