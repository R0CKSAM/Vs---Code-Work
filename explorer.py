import streamlit as st
import duckdb
from pathlib import Path
import tempfile
import os

st.set_page_config(layout="wide")
st.title("📊 Parquet Date-wise Explorer")


def duckdb_path(path_value):
    """Convert Windows/Linux path into safe DuckDB SQL string."""
    return "'" + str(path_value).replace("\\", "/").replace("'", "''") + "'"


# File paths accept Windows Copy-as-path quotes, multiple lines and raw CDN JSON.
from parquet_reader_sources import parse_paths, source_sql

root_path = st.text_area(
    "File or folder paths",
    os.environ.get("PARQUET_EXPLORER_ROOT", r"D:\Veto Logs Backup"),
    height=100,
    help='Paste a folder, a direct Parquet/JSON log file, or multiple quoted paths. One path per line also works.'
)
if not root_path.strip():
    st.info("Paste a file or folder path above.")
    st.stop()
try:
    paths=parse_paths(root_path)
    for path in paths:
        if not path.exists():raise ValueError(f"Path not found or inaccessible: {path}")
    if not paths:raise ValueError("No paths were entered.")
    selected_sources=[]
    if len(paths)==1 and paths[0].is_dir():
        root=paths[0]
        mode=st.radio("Choose input type",["Entire root folder","Select one or more subfolders","Select single parquet file"])
        if mode=="Entire root folder":selected_sources=sorted(root.rglob("*.parquet"))
        elif mode=="Select one or more subfolders":
            folders=sorted(p for p in root.iterdir() if p.is_dir())
            chosen=st.multiselect("Choose one or more subfolders",folders,format_func=lambda p:p.name)
            selected_sources=[p for folder in chosen for p in sorted(folder.glob("*.parquet"))]
        else:
            files=sorted(root.rglob("*.parquet"))
            if files:selected_sources=[st.selectbox("Choose parquet file",files,format_func=lambda p:str(p.relative_to(root)))]
        if not selected_sources:
            st.info("No Parquet files selected. For a raw JSON CDN log, paste its direct file path above.")
            st.stop()
    else:
        for path in paths:
            if path.is_dir():selected_sources.extend(sorted(path.rglob("*.parquet")))
            else:selected_sources.append(path)
    selected_sources=list(dict.fromkeys(selected_sources))
    input_sql=source_sql(selected_sources)
except (ValueError,OSError,EOFError) as e:
    st.error(str(e))
    st.stop()
st.success(f"Selected {len(selected_sources):,} file(s). Files are read in place; they are not converted or overwritten.")
if len(selected_sources)>1:
    st.caption("Files are appended by column name. Missing columns stay null; overlapping requests are not automatically deduplicated.")
with st.expander("Selected source files"):
    st.write([str(p) for p in selected_sources])

# -----------------------------
# DuckDB
# -----------------------------
con = duckdb.connect()
con.execute("SET threads=?", [int(os.environ.get("PARQUET_EXPLORER_THREADS", "4"))])
con.execute("SET memory_limit=?", [os.environ.get("PARQUET_EXPLORER_MEMORY", "4GB")])
con.execute("SET preserve_insertion_order=false;")

# -----------------------------
# Timezone choice
# -----------------------------
try:
    con.execute("CREATE VIEW source_records AS " + input_sql)
    source_columns = [r[0] for r in con.execute("DESCRIBE source_records").fetchall()]
except Exception as e:
    st.error(f"Could not read the selected files: {e}")
    con.close()
    st.stop()
if "reqTimeSec" not in source_columns:
    st.warning("These files have no reqTimeSec CDN timestamp. Showing a raw preview; date analysis is unavailable.")
    st.dataframe(con.execute("SELECT * FROM source_records LIMIT 100").fetchdf(), use_container_width=True)
    con.close()
    st.stop()

timezone_mode = st.radio(
    "Treat date filter as",
    ["IST", "UTC"],
    horizontal=True
)

if timezone_mode == "IST":
    record_date_expr = """
        CAST(
            to_timestamp(TRY_CAST(reqTimeSec AS DOUBLE))
            AT TIME ZONE 'Asia/Kolkata'
            AS DATE
        )
    """
else:
    record_date_expr = """
        CAST(
            to_timestamp(TRY_CAST(reqTimeSec AS DOUBLE))
            AT TIME ZONE 'UTC'
            AS DATE
        )
    """

# -----------------------------
# Create optimized view
# -----------------------------
try:
    con.execute(f"""
        CREATE OR REPLACE VIEW data AS
        SELECT
            *,
            to_timestamp(TRY_CAST(reqTimeSec AS DOUBLE)) AS req_time_utc,
            to_timestamp(TRY_CAST(reqTimeSec AS DOUBLE)) AT TIME ZONE 'Asia/Kolkata' AS req_time_ist,
            {record_date_expr} AS record_date
        FROM source_records
        WHERE TRY_CAST(reqTimeSec AS DOUBLE) IS NOT NULL;
    """)
except Exception as e:
    st.error(f"Error preparing the selected data: {e}")
    con.close()
    st.stop()

st.success("✅ Data loaded")

# -----------------------------
# Dataset summary
# -----------------------------
st.subheader("📌 Dataset summary")

total_rows = con.execute("SELECT COUNT(*) FROM data").fetchone()[0]
column_df = con.execute("DESCRIBE data").fetchdf()
all_columns = column_df["column_name"].tolist()

col1, col2 = st.columns(2)
col1.metric("Valid rows", f"{total_rows:,}")
col2.metric("Columns", f"{len(all_columns):,}")

# -----------------------------
# Records per day
# -----------------------------
st.subheader("📊 Records per day")

daily_df = con.execute("""
    SELECT
        record_date,
        COUNT(*) AS records
    FROM data
    GROUP BY record_date
    ORDER BY record_date
""").fetchdf()

st.dataframe(daily_df, use_container_width=True)

if daily_df.empty:
    st.warning("No valid reqTimeSec values found.")
    con.close()
    st.stop()

min_date = daily_df["record_date"].min()
max_date = daily_df["record_date"].max()

# -----------------------------
# Date range preview
# -----------------------------
st.subheader("📅 Filter by date range")

date_range = st.date_input(
    "Select date range",
    [min_date, max_date],
    key="range_date"
)

if isinstance(date_range, (tuple, list)) and len(date_range) == 2:
    start_date, end_date = date_range

    filtered = con.execute(f"""
        SELECT *
        FROM data
        WHERE record_date BETWEEN DATE '{start_date}' AND DATE '{end_date}'
        LIMIT 100
    """).fetchdf()

    st.write(f"Showing first {len(filtered):,} rows")
    st.dataframe(filtered, use_container_width=True)

# -----------------------------
# Distinct records for selected date
# -----------------------------
st.subheader("🔍 Distinct records for selected date")

selected_date = st.date_input(
    "Pick a date",
    value=min_date,
    key="single_date"
)

distinct_mode = st.radio(
    "Distinct mode",
    ["Distinct selected columns", "Distinct full rows"]
)

display_limit = 100

if distinct_mode == "Distinct selected columns":
    selected_cols = st.multiselect(
        "Select columns for DISTINCT",
        all_columns,
        default=[c for c in ["record_date", "reqTimeSec"] if c in all_columns]
    )

    if not selected_cols:
        st.info("Select at least one column.")
        con.close()
        st.stop()

    cols_sql = ", ".join([f'"{c}"' for c in selected_cols])

    distinct_count_sql = f"""
        SELECT COUNT(*)
        FROM (
            SELECT DISTINCT {cols_sql}
            FROM data
            WHERE record_date = DATE '{selected_date}'
        )
    """

    preview_sql = f"""
        SELECT DISTINCT {cols_sql}
        FROM data
        WHERE record_date = DATE '{selected_date}'
        LIMIT {display_limit}
    """

    export_sql = f"""
        SELECT DISTINCT {cols_sql}
        FROM data
        WHERE record_date = DATE '{selected_date}'
    """

else:
    distinct_count_sql = f"""
        SELECT COUNT(*)
        FROM (
            SELECT DISTINCT *
            FROM data
            WHERE record_date = DATE '{selected_date}'
        )
    """

    preview_sql = f"""
        SELECT DISTINCT *
        FROM data
        WHERE record_date = DATE '{selected_date}'
        LIMIT {display_limit}
    """

    export_sql = f"""
        SELECT DISTINCT *
        FROM data
        WHERE record_date = DATE '{selected_date}'
    """

distinct_count = con.execute(distinct_count_sql).fetchone()[0]

st.metric("Total distinct records", f"{distinct_count:,}")

preview_df = con.execute(preview_sql).fetchdf()

st.write(f"Showing first {len(preview_df):,} records")
st.dataframe(preview_df, use_container_width=True)

# -----------------------------
# Export all distinct records
# -----------------------------
st.subheader("⬇️ Export")

if st.button("Prepare CSV export"):
    export_file = Path(tempfile.gettempdir()) / f"distinct_records_{selected_date}.csv"
    export_file_sql = export_file.as_posix().replace("'", "''")

    con.execute(f"""
        COPY (
            {export_sql}
        )
        TO '{export_file_sql}'
        (HEADER, DELIMITER ',');
    """)

    with open(export_file, "rb") as f:
        st.download_button(
            label="⬇️ Download all distinct records as CSV",
            data=f,
            file_name=f"distinct_records_{selected_date}.csv",
            mime="text/csv"
        )

# -----------------------------
# Custom SQL
# -----------------------------
st.subheader("🧪 Custom SQL")
st.caption("Use table name: data. The computed date column is record_date.")

sql = st.text_area(
    "SQL query",
    """
SELECT *
FROM data
LIMIT 100
""".strip()
)

if st.button("Run SQL"):
    try:
        custom_df = con.execute(sql).fetchdf()
        st.dataframe(custom_df, use_container_width=True)
    except Exception as e:
        st.error(f"SQL error: {e}")

con.close()
