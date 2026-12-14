"""Build an offline, column-by-column profile of the Adex workbook."""

import argparse
from collections import Counter
from decimal import Decimal
from html import escape, unescape
import json
from pathlib import Path
import re
from zipfile import ZipFile

import openpyxl
from openpyxl.reader.strings import read_string_table


CELL = re.compile(rb'<c r="([A-X])(\d+)"([^>]*?)(?:/>|>(.*?)</c>)', re.S)
VALUE = re.compile(rb'<v>([^<]*)</v>')
TYPE = re.compile(rb'\bt="([^"]+)"')
ROW = re.compile(rb'<row r="(\d+)"')


def profile_sheet(archive, sheet, strings):
    headers = next(sheet.values)
    if len(headers) != 24 or any(header is None for header in headers):
        raise ValueError(f"Unexpected header in {sheet.title}")
    counts = [Counter() for _ in headers]
    rows = 0
    tail = b""
    with archive.open(sheet._worksheet_path) as stream:
        while chunk := stream.read(8 * 1024 * 1024):
            block = tail + chunk
            split = block.rfind(b"</row>") + len(b"</row>")
            if split < len(b"</row>"):
                tail = block
                continue
            data, tail = block[:split], block[split:]
            rows += len(ROW.findall(data))
            cells = CELL.findall(data)
            if len(cells) != data.count(b"<c "):
                raise ValueError(f"Unexpected cell layout in {sheet.title}")
            for column, row, attributes, body in cells:
                if row == b"1":
                    continue
                match = VALUE.search(body)
                kind = TYPE.search(attributes)
                kind = kind[1] if kind else b"n"
                if kind == b"inlineStr" or (not match and b"<f" in body):
                    raise ValueError(f"Unsupported or uncached cell in {sheet.title}, row {row.decode()}")
                if match and match[1]:
                    counts[column[0] - ord("A")][kind, match[1]] += 1
    if rows != sheet.max_row or b"<row " in tail:
        raise ValueError(f"Row count mismatch in {sheet.title}: {rows} vs {sheet.max_row}")

    columns = []
    for index, (header, raw) in enumerate(zip(headers, counts)):
        values = Counter()
        for (kind, token), count in raw.items():
            if kind == b"s":
                value, label = strings[int(token)], "Text"
            elif kind == b"n":
                value, label = format(Decimal(token.decode()).normalize(), "f"), "Number"
            elif kind == b"b":
                value, label = ("TRUE" if token == b"1" else "FALSE"), "Boolean"
            else:
                value, label = unescape(token.decode()), {b"e": "Excel error", b"d": "Date", b"str": "Text"}[kind]
            if value != "":
                values[value, label] += count
        populated = sum(values.values())
        if populated > rows - 1:
            raise ValueError(f"Unexpected population for {sheet.title} / {header}")
        columns.append({
            "letter": chr(ord("A") + index), "name": header, "blanks": rows - 1 - populated,
            "values": [[value, label, count] for (value, label), count in sorted(
                values.items(), key=lambda item: (-item[1], item[0][0].casefold(), item[0])
            )],
        })
    print(f"{sheet.title}: {rows - 1:,} rows, {len(columns)} columns", flush=True)
    return {"name": sheet.title, "rows": rows - 1, "columns": columns}


HTML = r"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Adex Workbook Profile</title>
<style>
:root{font:15px 'Segoe UI',system-ui,sans-serif;color:#162635;background:#edf2f5}
*{box-sizing:border-box}body{max-width:1400px;margin:auto;padding:clamp(14px,3vw,36px)}
h1{margin:0 0 4px;font-size:2rem}h2{margin:0;font-size:1.1rem}p{color:#405868;margin:6px 0 14px}
nav,.tools,.pages{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:14px 0}
button,input,select{font:inherit;padding:8px 11px;border:1px solid #aabdc9;border-radius:7px;background:#fff;color:inherit}
button{cursor:pointer}button[aria-pressed=true]{background:#125e62;color:#fff;border-color:#125e62}
button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #167b80;outline-offset:2px}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:16px}
section{background:#fff;border:1px solid #cbd8df;border-radius:12px;padding:16px;min-width:0}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:8px;border-bottom:1px solid #e1e9ed;overflow-wrap:anywhere}
th{background:#eef5f5}.number{text-align:right;white-space:nowrap}
td button{padding:3px 6px;text-align:left;border-color:transparent}
input{min-width:120px;flex:1}label{font-weight:600}
@media(max-width:800px){main{grid-template-columns:1fr}}
</style>
<h1>Adex Workbook Profile</h1><p>__SOURCE__</p>
<nav id="sheets" aria-label="Workbook sheets"></nav>
<main>
<section><h2>Headers and distinct counts</h2><p id="sheetInfo"></p>
<table><thead><tr><th>Column</th><th>Header</th><th class="number">Distinct</th><th class="number">Blank</th></tr></thead><tbody id="summary"></tbody></table></section>
<section><h2>Distinct values</h2>
<div class="tools"><label for="column">Column</label><select id="column"></select></div>
<div class="tools"><label for="search">Search</label><input id="search" type="search"><button id="download">Download CSV</button></div>
<p id="matches" aria-live="polite"></p>
<table><thead><tr><th>Value</th><th>Type</th><th class="number">Rows</th></tr></thead><tbody id="values"></tbody></table>
<div class="pages"><button id="prev">Previous</button><button id="next">Next</button></div>
</section></main>
<script type="application/json" id="data">__DATA__</script>
<script>
const byId = id => document.getElementById(id);
const sheets = JSON.parse(byId("data").textContent);
const fmt = new Intl.NumberFormat("en-IN");
const pageSize = 50;
let sheet = 0, column = 0, page = 0, matches = [];
function make(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
function chooseColumn(index) {
  column = index;
  byId("column").selectedIndex = index;
  byId("search").value = "";
  filterValues();
}
function showSheet(index) {
  sheet = index;
  [...byId("sheets").children].forEach((button, i) => button.setAttribute("aria-pressed", i === index));
  const {rows, columns} = sheets[sheet];
  byId("sheetInfo").textContent = fmt.format(rows) + " data rows · " + columns.length + " columns. Blank cells are counted separately.";
  byId("column").replaceChildren(...columns.map(c => make("option", c.letter + " · " + c.name)));
  byId("summary").replaceChildren(...columns.map((c, i) => {
    const tr = make("tr", ""), header = make("td", ""), button = make("button", c.name);
    button.onclick = () => chooseColumn(i);
    header.append(button);
    tr.append(make("td", c.letter), header, make("td", fmt.format(c.values.length), "number"), make("td", fmt.format(c.blanks), "number"));
    return tr;
  }));
  chooseColumn(0);
}
function filterValues() {
  const query = byId("search").value.trim().toLowerCase();
  const values = sheets[sheet].columns[column].values;
  matches = query ? values.filter(row => row[0].toLowerCase().includes(query)) : values;
  page = 0;
  showValues();
}
function showValues() {
  const start = page * pageSize;
  const end = Math.min(start + pageSize, matches.length);
  byId("matches").textContent = matches.length ? fmt.format(start + 1) + "–" + fmt.format(end) + " of " + fmt.format(matches.length) + " distinct values" : "No values match.";
  byId("values").replaceChildren(...matches.slice(start, end).map(([value, type, count]) => {
    const tr = make("tr", "");
    tr.append(make("td", value), make("td", type), make("td", fmt.format(count), "number"));
    return tr;
  }));
  byId("prev").disabled = page === 0;
  byId("next").disabled = end >= matches.length;
}
sheets.forEach((entry, i) => {
  const button = make("button", entry.name);
  button.onclick = () => showSheet(i);
  byId("sheets").append(button);
});
byId("column").onchange = event => chooseColumn(event.target.selectedIndex);
byId("search").oninput = filterValues;
byId("prev").onclick = () => { page--; showValues(); };
byId("next").onclick = () => { page++; showValues(); };
byId("download").onclick = () => {
  const field = value => '"' + String(value).replaceAll('"', '""') + '"';
  const safe = value => /^[=+@\-\t\r\n]/.test(value) ? "'" + value : value;
  const csv = ["Value,Type,Rows", ...matches.map(([value, type, count]) => [safe(value), type, count].map(field).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], {type:"text/csv;charset=utf-8"}));
  const link = make("a", "");
  link.href = url;
  link.download = sheets[sheet].name + " - " + sheets[sheet].columns[column].name.replace(/[^a-z0-9 -]/gi, "_") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
showSheet(0);
</script>
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    args = parser.parse_args()
    source = args.workbook
    output = source.with_name("Adex Workbook Profile.html")
    workbook = openpyxl.load_workbook(source, read_only=True, data_only=True, keep_links=False)
    try:
        with ZipFile(source) as archive, archive.open("xl/sharedStrings.xml") as shared:
            strings = read_string_table(shared)
            sheets = [profile_sheet(archive, sheet, strings) for sheet in workbook]
    finally:
        workbook.close()
    data = json.dumps(sheets, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    output.write_text(HTML.replace("__SOURCE__", escape(source.name)).replace("__DATA__", data), encoding="utf-8")
    print(output, flush=True)


if __name__ == "__main__":
    main()
