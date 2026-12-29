"""Compare mapped spot multisets, keeping original batch ownership for corrections."""
from tempfile import SpooledTemporaryFile
import hashlib

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell


def fingerprint(path):
    if not path.exists():
        return None
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def plan(db, source, snapshot, candidate, batch_id, legacy, hidden, changes):
    db.execute("SET VARIABLE batch = ?", [batch_id])
    db.execute("SET VARIABLE legacy = ?::VARCHAR", [legacy])
    db.read_parquet(str(source), file_row_number=True).create_view("fresh")
    if snapshot.exists():
        db.read_parquet(str(snapshot), file_row_number=True).create_view("published")
        batch = "coalesce(nullif(adex_batch,''), getvariable('legacy'))" if "adex_batch" in db.table("published").columns else "getvariable('legacy')"
        db.execute(f"CREATE VIEW old AS SELECT * EXCLUDE(adex_batch), {batch} AS adex_batch FROM published"
                   if "adex_batch" in db.table("published").columns else
                   f"CREATE VIEW old AS SELECT *, {batch} AS adex_batch FROM published")
    else:
        db.execute("CREATE VIEW old AS SELECT *, NULL::VARCHAR AS adex_batch FROM fresh WHERE false")
    db.execute("CREATE TEMP TABLE coverage AS SELECT DISTINCT channel,air_date FROM fresh")
    db.execute("CREATE VIEW covered AS SELECT old.* FROM old SEMI JOIN coverage USING(channel,air_date)")
    if hidden:
        if db.execute("""SELECT 1 FROM covered WHERE coalesce(adex_batch,'') IN
                     (SELECT unnest(?::VARCHAR[])) LIMIT 1""",[list(hidden)]).fetchone():
            raise ValueError("This file overlaps an archived upload. Review the archive before continuing.")
    # Compare the final dashboard fields, after advertiser, Inhouse and BARC mapping.
    fields = [c for c in db.table("fresh").columns if c not in {"source_key", "file_row_number"}]
    columns = ", ".join(f'"{c}"' for c in fields)
    for table in ("fresh", "covered"):
        db.execute(f"""CREATE TEMP TABLE {table}_keys AS
            WITH keys AS (SELECT file_row_number AS pos, sha256(to_json(row({columns}))) AS token
                          FROM {table})
            SELECT *, row_number() OVER (PARTITION BY token ORDER BY pos) AS copy_no FROM keys""")
    for side, table, opposite in (("new", "fresh", "covered"), ("prior", "covered", "fresh")):
        db.execute(f"""CREATE TEMP TABLE {side}_diff AS
            SELECT file_row_number AS pos, channel, air_date, airtime::BIGINT AS sec,
                   advertiser, brand, description, inhouse,
                   count(*) OVER (PARTITION BY channel,air_date,advertiser,brand,description) AS copies
            FROM {table} SEMI JOIN (
              SELECT pos FROM {table}_keys ANTI JOIN {opposite}_keys USING(token,copy_no)
            ) unmatched ON file_row_number=pos""")
    # An export has no spot ID. Only suggest a one-to-one correction on a stable identity.
    db.execute("""CREATE TEMP TABLE pairs AS
        SELECT n.pos AS fresh_id, o.pos AS old_id
        FROM new_diff n JOIN prior_diff o ON n.channel=o.channel AND n.air_date=o.air_date
          AND n.advertiser=o.advertiser AND n.brand IS NOT DISTINCT FROM o.brand
          AND n.description IS NOT DISTINCT FROM o.description
        WHERE n.copies=1 AND o.copies=1
          AND lower(trim(n.advertiser)) NOT IN ('','-','na','n/a','#n/a','unknown','null')""")
    db.execute("""CREATE TEMP TABLE missing AS SELECT o.* FROM prior_diff o
                  ANTI JOIN pairs p ON o.pos=p.old_id""")
    db.execute("""CREATE TEMP TABLE edits AS
        SELECT n.pos AS fresh_id, p.old_id,
            CASE WHEN p.old_id IS NOT NULL THEN 'Update'
                 WHEN m.channel IS NOT NULL THEN 'Unmatched incoming'
                 ELSE 'Add' END AS action
        FROM new_diff n LEFT JOIN pairs p ON n.pos=p.fresh_id
        LEFT JOIN (SELECT DISTINCT channel,air_date FROM missing) m USING(channel,air_date)
        UNION ALL SELECT NULL, pos, 'Missing' FROM missing""")
    # Keep the review data narrow for ordinary appends. Store before/after fields for Excel.
    audit_fields = [c for c in fields if c not in {"sheet","channel","air_date","report_month","airtime"}]
    details = ", ".join(f'o."{c}" AS "before_{c}", n."{c}" AS "after_{c}"' for c in audit_fields)
    db.sql(f"""SELECT e.action, coalesce(n.channel,o.channel) AS channel,
                      coalesce(n.air_date,o.air_date) AS air_date,
                      o.airtime::BIGINT AS old_sec,n.airtime::BIGINT AS new_sec, {details}
               FROM edits e LEFT JOIN old o ON e.old_id=o.file_row_number
               LEFT JOIN fresh n ON e.fresh_id=n.file_row_number""").write_parquet(str(changes), compression="zstd")
    db.read_parquet(str(changes)).create_view("diff")
    counts = {name: (rows, seconds, delta) for name, rows, seconds, delta in db.execute("""
        SELECT action,count(*),sum(coalesce(new_sec,0)-coalesce(old_sec,0)),
               sum(if(after_inhouse='#N/A',new_sec,0)-if(before_inhouse='#N/A',old_sec,0))
        FROM diff GROUP BY action""").fetchall()}
    added, seconds, selected = counts.get("Add", (0,0,0))
    updated, shift, selected_shift = counts.get("Update", (0,0,0))
    removed, loss, selected_loss = counts.get("Missing", (0,0,0))
    conflicts, extra, selected_extra = counts.get("Unmatched incoming", (0,0,0))
    overlap = db.execute("""SELECT count(*) FROM edits e JOIN new_diff n ON e.fresh_id=n.pos
        SEMI JOIN covered USING(channel,air_date) WHERE action='Add'""").fetchone()[0]
    untouched = db.execute("""SELECT count(*) FROM
        (SELECT DISTINCT channel, air_date FROM old SEMI JOIN coverage USING(channel)
         WHERE air_date BETWEEN (SELECT min(air_date) FROM coverage) AND (SELECT max(air_date) FROM coverage))
         ANTI JOIN coverage USING(channel,air_date)""").fetchone()[0]
    def build(path, replace):
        condition = "true" if replace else "action IN ('Update','Add')"
        db.sql(f"""WITH applied AS (SELECT * FROM edits WHERE {condition})
            SELECT o.* EXCLUDE(file_row_number) FROM old o ANTI JOIN applied e ON o.file_row_number=e.old_id
            UNION ALL BY NAME
            SELECT n.* EXCLUDE(file_row_number),
                   CASE WHEN e.old_id IS NULL THEN getvariable('batch') ELSE o.adex_batch END AS adex_batch
            FROM applied e JOIN fresh n ON e.fresh_id=n.file_row_number
            LEFT JOIN old o ON e.old_id=o.file_row_number""").write_parquet(str(path),compression="zstd")
    if added or updated:
        build(candidate, False)
    if removed:
        build(candidate.with_name("replacement.parquet"), True)
    return dict(smart=True, added=added, added_seconds=seconds, updated=updated,
                updated_seconds=shift, missing=removed, missing_seconds=-loss,
                ambiguous=conflicts, ambiguous_seconds=extra, overlap=overlap, untouched=untouched,
                selected_delta=selected+selected_shift, replace_selected_delta=selected+selected_shift+selected_loss+selected_extra,
                net_seconds=seconds+shift, replace_seconds=seconds+shift+loss+extra,
                retagged=db.execute("""SELECT count(*) FROM diff WHERE action='Update'
                                      AND before_inhouse IS DISTINCT FROM after_inhouse""").fetchone()[0])


def change_book(db, path):
    """Stream the review as data cells, including formula-like advertiser names."""
    data = db.read_parquet(str(path))
    book = Workbook(write_only=True)
    headings = [name.replace("_", " ").capitalize() for name in data.columns]
    stream = SpooledTemporaryFile(max_size=8*1024**2)
    sheet = None
    cursor = data.execute()
    index = 0
    while rows := cursor.fetchmany(1000):
        for row in rows:
            if index % 1000000 == 0:
                sheet = book.create_sheet(f"Changes {index//1000000+1}")
                sheet.freeze_panes = "D2"
                sheet.append(headings)
            values = []
            for value in row:
                if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
                    value = WriteOnlyCell(sheet, value=value)
                    value.data_type = "s"
                values.append(value)
            sheet.append(values)
            index += 1
    book.save(stream)
    stream.seek(0)
    return stream
