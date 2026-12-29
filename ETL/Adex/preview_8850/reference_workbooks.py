"""Validate and install private Adex references using the same rules as daily imports."""
import hashlib
import os
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import duckdb
from openpyxl import load_workbook

REFERENCES = {"zone": "Zone & Inhouse New.xlsx", "barc": "BARC Updated List.xlsx"}
LOOKUP_FILES = tuple(REFERENCES.values())
TABLES = {
    "zone": {
        "advertiser_lookup": ("zone", "client_type", "master_agency", "sister_agency"),
        "inhouse_lookup": ("inhouse",),
    },
    "barc": {"barc_lookup": ("language", "network", "barc_language", "genre", "barc_region")},
}
REFERENCE_LIMIT = 10 * 1024 * 1024
MISSING_LOOKUP = {"", "-", "na", "n.a", "n.a.", "n/a", "#n/a", "unknown", "null"}


class InvalidReference(ValueError):
    """An actionable validation message safe to show in the upload panel."""


def lookup_text(value):
    return re.sub(r"\s+", " ", str(value or "").replace("\u00a0", " "), flags=re.ASCII).strip()


def load_lookup_sheet(path, name, headers):
    book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        if name not in book.sheetnames:
            raise InvalidReference(f"Choose the workbook containing the {name} worksheet.")
        rows = book[name].iter_rows(max_col=max(headers) + 1, values_only=True)
        header = next(rows, ())
        if any(index >= len(header) or lookup_text(header[index]).lower() != label
               for index, label in headers.items()):
            raise InvalidReference(f"Unexpected lookup headers on the {name} worksheet.")
        data = []
        for row in rows:
            if len(data) >= 150000:
                raise InvalidReference("A reference sheet can contain up to 150,000 data rows.")
            data.append(row)
        return data
    finally:
        book.close()


def create_table(db, name, columns):
    definition = ", ".join(f"{column} VARCHAR" for column in columns)
    db.execute(f"CREATE TEMP TABLE {name} (lookup_key VARCHAR PRIMARY KEY, {definition})")


def register_lookup(db, name, columns, rows):
    values = {}
    for key, *fields in rows:
        key = lookup_text(key).lower()
        if key in MISSING_LOOKUP:
            continue
        choices = values.setdefault(key, [{} for _ in columns])
        for choices_for_field, field in zip(choices, fields):
            text = lookup_text(field)
            normalized = text.lower()
            if normalized not in MISSING_LOOKUP:
                choices_for_field.setdefault(normalized, text)
    if not values:
        raise InvalidReference(f"The {name} lookup is empty.")
    if not any(field for fields in values.values() for field in fields):
        raise InvalidReference(f"The {name} lookup contains no mapped values.")
    conflicts = sum(len(field) > 1 for fields in values.values() for field in fields)
    create_table(db, name, columns)
    # Bind one vector per column instead of issuing thousands of tiny inserts.
    vectors = [list(values)]
    for i in range(len(columns)):
        vectors.append([next(iter(fields[i].values())) if len(fields[i]) == 1 else None
                        for fields in values.values()])
    placeholders = ", ".join("unnest(?::VARCHAR[])" for _ in vectors)
    db.execute(f"INSERT INTO {name} SELECT {placeholders}", vectors)
    return len(values), conflicts


def load_reference(db, kind, path):
    if kind == "zone":
        rows = load_lookup_sheet(path, "Inhouse", {
            0: "adv", 1: "zone", 2: "corporate/sme/retail/govt", 3: "master agency",
            4: "sister agency", 7: "channelxadvertiser", 8: "status",
        })
        count, conflicts = register_lookup(db, "advertiser_lookup", TABLES[kind]["advertiser_lookup"],
                                            (row[:5] for row in rows))
        pairs, extra = register_lookup(db, "inhouse_lookup", TABLES[kind]["inhouse_lookup"], (
            (row[7], {"yes": "Yes", "no": "No"}.get(lookup_text(row[8]).lower()))
            for row in rows
        ))
        return f"{count:,} advertisers · {pairs:,} Inhouse keys", conflicts + extra
    if kind != "barc":
        raise ValueError("Select a reference type.")
    rows = load_lookup_sheet(path, "List", {
        0: "barc channel", 1: "channel language", 2: "network",
        3: "language", 4: "genre", 5: "state / region",
    })
    count, conflicts = register_lookup(db, "barc_lookup", TABLES[kind]["barc_lookup"], rows)
    return f"{count:,} channels", conflicts


def load_lookups(db, folder):
    paths = {kind: folder / name for kind, name in REFERENCES.items()}
    before = {path: path.stat().st_mtime_ns for path in paths.values() if path.is_file()}
    conflicts = 0
    for kind, path in paths.items():
        if path not in before:
            # Empty joins preserve the source columns and leave BARC-only fields null.
            for name, columns in TABLES[kind].items():
                create_table(db, name, columns)
            continue
        summary, count = load_reference(db, kind, path)
        if count:
            print(f"{path.name} · {summary} · {count} conflicting values left unresolved", flush=True)
        conflicts += count
    for path, stamp in before.items():
        if path.stat().st_mtime_ns != stamp:
            raise ValueError(f"{path.name} changed during import. Try again.")
    db.execute(r"""
        CREATE TEMP MACRO adex_lookup_key(value) AS
            lower(trim(regexp_replace(replace(value, chr(160), ' '), '\s+', ' ', 'g')))
    """)
    return conflicts


def digest(path):
    if not path.is_file():
        return None
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def reference_version(folder):
    return {key: digest(folder / name) for key, name in REFERENCES.items()}


def review_reference(folder, kind, stream):
    name = REFERENCES[kind]
    previous = digest(folder / name)
    stream.seek(0)
    checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    if previous == checksum:
        raise ValueError(f"{name} is already installed. No changes were made.")
    try:
        stream.seek(0)
        with ZipFile(stream) as archive:
            entries = archive.infolist()
            if len(entries) > 2000 or sum(f.file_size for f in entries) > 100 * 1024**2:
                raise InvalidReference("Expanded reference workbook exceeds the permitted size.")
            if any(f.filename.lower().endswith("vbaproject.bin") for f in entries):
                raise InvalidReference("Choose a workbook without macros.")
        stream.seek(0)
        with duckdb.connect(config={"threads": 2, "memory_limit": "1GB"}) as db:
            summary, conflicts = load_reference(db, kind, stream)
    except InvalidReference:
        raise
    except Exception as exc:
        raise ValueError(f"Cannot read {name}. Check the Excel file.") from exc
    return dict(name=name, previous=previous, checksum=checksum, summary=summary, conflicts=conflicts)


def save_reference(folder, stream, review):
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / review["name"]
    if digest(target) != review["previous"]:
        raise ValueError("Another administrator changed this reference. Refresh and check the file again.")
    with TemporaryDirectory(dir=folder) as tmp:
        pending = Path(tmp) / "checked.xlsx"
        stream.seek(0)
        with pending.open("xb") as out:
            shutil.copyfileobj(stream, out)
        if digest(pending) != review["checksum"]:
            raise ValueError("File verification failed. Check the reference again.")
        if review["previous"]:
            backup = Path(tmp) / "previous.xlsx"
            shutil.copyfile(target, backup)
            os.replace(backup, target.with_suffix(".previous.xlsx"))
        os.replace(pending, target)
