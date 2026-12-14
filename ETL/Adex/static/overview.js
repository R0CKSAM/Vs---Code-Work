"use strict";

const el = id => document.getElementById(id);
const fieldButtons = [...document.querySelectorAll("[data-field]")];
const labels = new Map(fieldButtons.map(button => [button.dataset.field, button.textContent]));
const number = new Intl.NumberFormat("en-IN");
const fct = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 2});
const share = new Intl.NumberFormat("en-IN", {style: "percent", maximumFractionDigits: 2});
const blank = value => value === "" ? "(Blank)" : value;
let active = new URLSearchParams();
let draft = new URLSearchParams();
let reportRequest;
let optionRequest;
let optionOffset = 0;
let searchTimer;
let revision;
let field;
let fieldOpener;
let openedFromFields = false;
let channels = [];
let order = "fct_seconds";
let direction = -1;
const sortButtons = [...document.querySelectorAll("[data-sort]")];
const viewButtons = [...document.querySelectorAll("[data-view]")];
let view = "overview";
let comparisonYear;
let comparisonYears = new Set();
let comparisonData;
let zoneData = [];
const monthFormat = new Intl.DateTimeFormat("en-GB", {month: "short", year: "numeric", timeZone: "UTC"});
let months = [];
let calendarYear;
let rangeStart = "";
let rangeEnd = "";
let choosingEnd = false;

function node(tag, text, className) {
  const result = document.createElement(tag);
  result.textContent = text;
  if (className) result.className = className;
  return result;
}

async function get(url, signal) {
  const response = await fetch(url, {signal});
  if (response.status === 401) {
    location.assign("/login");
    throw new Error("Session expired.");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "The request could not be completed.");
  }
  return response.json();
}

function drawSelections(container, filters, removable) {
  const chips = [...filters].map(([field, value]) => {
    const label = labels.get(field) || (field === "from" ? "From" : "To");
    const chip = node(removable ? "button" : "span", label + ": " + blank(value) + (removable ? " ×" : ""));
    if (removable) chip.onclick = () => {
      draft.delete(field, value);
      updateDraft();
      loadOptions();
    };
    return chip;
  });
  container.replaceChildren(...chips);
}

function monthLabel(value) {
  return monthFormat.format(new Date(value + "-01T00:00:00Z"));
}

function dateLabel(start, end) {
  if (start && end && start === end) return monthLabel(start);
  if (start && end) return monthLabel(start) + " – " + monthLabel(end);
  if (start) return "From " + monthLabel(start);
  if (end) return "Through " + monthLabel(end);
  return "All months";
}

function updateDraft() {
  drawSelections(el("selections"), draft, true);
  el("dateLabel").textContent = dateLabel(draft.get("from"), draft.get("to"));
  const changed = draft.toString() !== active.toString();
  el("applyFilters").classList.toggle("pending", changed);
  for (const button of fieldButtons) {
    const count = draft.getAll(button.dataset.field).length;
    button.textContent = labels.get(button.dataset.field) + (count ? ` · ${count}` : "");
    button.classList.toggle("has-selection", count > 0);
  }
}

async function loadOptions(append = false) {
  if (el("filterValues").hidden) return;
  optionRequest?.abort();
  optionRequest = new AbortController();
  const current = optionRequest;
  if (!append) {
    optionOffset = 0;
    el("options").replaceChildren();
  }
  el("moreOptions").hidden = true;
  const selectedField = field;
  const params = new URLSearchParams(draft);
  params.set("q", el("findValue").value);
  params.set("offset", optionOffset);
  params.set("sort", el("valueSort").value);
  el("optionStatus").textContent = "Loading values…";
  try {
    const result = await get("/api/options/" + selectedField + "?" + params, current.signal);
    if (current !== optionRequest) return;
    const options = result.values.map(value => {
      const label = node("label", "");
      const box = node("input", "");
      box.type = "checkbox";
      box.checked = draft.getAll(selectedField).includes(value);
      box.onchange = () => {
        if (box.checked) draft.append(selectedField, value);
        else draft.delete(selectedField, value);
        updateDraft();
      };
      label.append(box, node("span", blank(value)));
      return label;
    });
    el("options").append(...options);
    optionOffset += options.length;
    el("optionStatus").textContent = optionOffset ? number.format(optionOffset) + " values shown" : "No matching values.";
    el("moreOptions").hidden = !result.more;
  } catch (error) {
    if (!current.signal.aborted) el("optionStatus").textContent = error.message;
  }
}

function visibleChannels() {
  const query = el("channelSearch").value.trim().toLowerCase();
  const rows = channels.filter(row => row.channel.toLowerCase().includes(query));
  rows.sort((a, b) => {
    if (order === "channel") return direction * a.channel.localeCompare(b.channel);
    return direction * ((a[order] ?? -1) - (b[order] ?? -1)) || a.channel.localeCompare(b.channel);
  });
  return rows;
}

function renderTable() {
  const rows = visibleChannels();
  el("overviewCsv").disabled = !rows.length;
  el("leaders").replaceChildren(...rows.map(item => {
    const row = node("tr", "");
    const channel = node("th", item.channel);
    channel.scope = "row";
    const missed = node("td", "", "number");
    missed.append(node("span", number.format(item.missed), item.missed ? "missed" : "missed zero"));
    row.append(channel, node("td", fct.format(item.fct_seconds), "number"),
      node("td", item.fct_share === null ? "—" : share.format(item.fct_share / 100), "number share"),
      node("td", number.format(item.clients), "number"), missed);
    return row;
  }));
  if (!rows.length) {
    const row = node("tr", "");
    const cell = node("td", el("channelSearch").value.trim() ? "No channels match this search." : "No channels in this selection.", "empty");
    cell.colSpan = 5;
    row.append(cell);
    el("leaders").append(row);
  }
  for (const button of sortButtons) {
    const header = button.closest("th");
    if (button.dataset.sort === order) header.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
    else header.removeAttribute("aria-sort");
  }
}

async function report() {
  reportRequest?.abort();
  reportRequest = new AbortController();
  const current = reportRequest;
  el("overviewCsv").disabled = true;
  channels = [];
  el("reportStatus").textContent = "Loading report…";
  try {
    const result = await get("/api/report?" + active, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    channels = result.channels;
    el("marketTotal").hidden = false;
    el("marketClients").textContent = number.format(result.market_clients);
    renderTable();
    el("reportStatus").textContent = result.records
      ? `${number.format(channels.length)} channels · ${fct.format(result.market_seconds)} FCT sec. · Data through ${result.through}`
      : "No records match these filters.";
  } catch (error) {
    if (!current.signal.aborted) {
      el("reportStatus").textContent = error.message;
      channels = [];
      el("marketTotal").hidden = true;
      renderTable();
    }
  }
}

function metricCard(name, value, tone, detail = "") {
  const card = node("div", "", "analysis-card " + tone);
  card.append(node("span", name), node("strong", value));
  if (detail) card.append(node("small", detail));
  return card;
}

function tableMessage(body, colspan, message) {
  const row = node("tr", "");
  const cell = node("td", message, "empty");
  cell.colSpan = colspan;
  row.append(cell);
  body.replaceChildren(row);
}

async function zonesReport() {
  reportRequest?.abort();
  const current = reportRequest = new AbortController();
  el("zonesCsv").disabled = true;
  el("zoneStatus").textContent = "Loading zone performance…";
  try {
    const result = await get("/api/zones?" + active, current.signal);
    if (current !== reportRequest) return;
    zoneData = result.zones;
    el("zonesCsv").disabled = !zoneData.length;
    el("zoneStatus").textContent = result.records
      ? `${number.format(result.zones.length)} zones · ${number.format(result.records)} records`
      : "No records match these filters.";
    el("zoneCards").replaceChildren(
      metricCard("FCT seconds", fct.format(result.seconds), "teal"),
      metricCard("Distinct advertisers", number.format(result.clients), "blue"),
      metricCard("Channels", number.format(result.channels), "gold"),
    );
    const rows = result.zones.map(zone => {
      const row = node("tr", "");
      const title = node("th", zone.name);
      title.scope = "row";
      const shareCell = node("td", "", "zone-share");
      if (zone.share !== null) {
        const bar = node("meter", "");
        bar.min = 0;
        bar.max = 1;
        bar.value = zone.share;
        bar.setAttribute("aria-label", zone.name + " FCT share");
        shareCell.append(bar, node("span", share.format(zone.share), "number"));
      } else shareCell.textContent = "—";
      row.append(title, node("td", fct.format(zone.seconds), "number"), shareCell,
        node("td", number.format(zone.clients), "number"), node("td", number.format(zone.channels), "number"));
      return row;
    });
    el("zoneRows").replaceChildren(...rows);
    if (!rows.length) tableMessage(el("zoneRows"), 5, "No zones in this selection.");
  } catch (error) {
    if (!current.signal.aborted) {
      zoneData = [];
      el("zoneStatus").textContent = error.message;
      el("zoneCards").replaceChildren();
      tableMessage(el("zoneRows"), 5, "Zone data unavailable.");
    }
  }
}

function visibleComparisonChannels() {
  const {periods: [base], channels: data} = comparisonData;
  const query = el("compareSearch").value.trim().toLowerCase();
  return Object.entries(data).filter(([name]) => name.toLowerCase().includes(query))
    .sort(([a, one], [b, two]) => (two[base.year]?.seconds ?? 0) - (one[base.year]?.seconds ?? 0) || a.localeCompare(b));
}

function comparisonChange(base, period, current, previous) {
  if (period === base || previous <= 0 || base.covered !== base.expected || period.covered !== period.expected) return null;
  return (current - previous) / previous;
}

function renderComparisonTable() {
  if (!comparisonData) return;
  const {periods} = comparisonData;
  const base = periods[0];
  const header = node("tr", "");
  const channel = node("th", "Channel");
  channel.scope = "col";
  header.append(channel);
  for (const period of periods) {
    const heading = node("th", dateLabel(period.from, period.to), "number");
    heading.scope = "col";
    header.append(heading);
  }
  el("compareHead").replaceChildren(header);
  const rows = visibleComparisonChannels();
  el("compareCsv").disabled = !rows.length;
  if (!rows.length) {
    tableMessage(el("compareRows"), periods.length + 1, "No channels match this comparison.");
    return;
  }
  el("compareRows").replaceChildren(...rows.map(([name, results]) => {
    const row = node("tr", "");
    const heading = node("th", name);
    heading.scope = "row";
    row.append(heading);
    const current = results[base.year]?.seconds ?? 0;
    for (const period of periods) {
      const value = results[period.year]?.seconds ?? 0;
      const cell = node("td", period.covered ? fct.format(value) : "—", "number");
      const change = comparisonChange(base, period, current, value);
      if (change !== null) {
        const delta = node("small", (change > 0 ? "+" : "") + share.format(change) + " base vs period",
          change > 0 ? "delta up" : change < 0 ? "delta down" : "delta");
        cell.append(delta);
      }
      row.append(cell);
    }
    return row;
  }));
}

function paintComparisonYears(years) {
  el("compareYears").replaceChildren(...years.map(year => {
    const label = node("label", "");
    const input = node("input", "");
    input.type = "checkbox";
    input.checked = comparisonYears.has(year);
    input.onchange = () => {
      if (input.checked) comparisonYears.add(year);
      else comparisonYears.delete(year);
      compareReport();
    };
    label.append(input, node("span", year));
    return label;
  }));
}

async function compareReport() {
  reportRequest?.abort();
  const current = reportRequest = new AbortController();
  el("compareCsv").disabled = true;
  comparisonData = null;
  el("compareStatus").textContent = "Loading comparable periods…";
  try {
    if (!months.length) {
      const result = await get("/api/months", current.signal);
      if (current !== reportRequest) return;
      months = result.months;
    }
    if (!months.length) throw new Error("No workbook months are available.");
    const start = active.get("from") || active.get("to") || months.at(-1);
    const end = active.get("to") || active.get("from") || months.at(-1);
    const year = start.slice(0, 4);
    const availableYears = [...new Set(months.map(month => month.slice(0, 4)))].filter(y => y < year).reverse();
    if (year !== comparisonYear) {
      comparisonYear = year;
      comparisonYears = new Set(availableYears.slice(0, 4));
      paintComparisonYears(availableYears.slice(0, 4));
    }
    el("compareBase").textContent = dateLabel(start, end);
    const params = new URLSearchParams(active);
    params.set("from", start);
    params.set("to", end);
    for (const previous of comparisonYears) params.append("year", previous);
    const result = await get("/api/compare?" + params, current.signal);
    if (current !== reportRequest) return;
    comparisonData = result;
    el("compareStatus").textContent = availableYears.length
      ? "FCT seconds and distinct advertisers for the same months."
      : "The workbook has no earlier year for this base period.";
    const tones = ["teal", "blue", "gold", "violet", "blue"];
    el("compareCards").replaceChildren(...result.periods.map((period, index) => {
      const name = (index ? "" : "Base · ") + dateLabel(period.from, period.to);
      const detail = period.covered
        ? `${number.format(period.clients)} advertisers · ${period.covered}/${period.expected} months available`
        : "No workbook coverage";
      return metricCard(name, period.covered ? fct.format(period.seconds) + " sec." : "—", tones[index], detail);
    }));
    renderComparisonTable();
  } catch (error) {
    if (!current.signal.aborted) {
      comparisonData = null;
      el("compareStatus").textContent = error.message;
      el("compareCards").replaceChildren();
      el("compareHead").replaceChildren();
      tableMessage(el("compareRows"), 1, "Comparison unavailable.");
    }
  }
}

function refreshView() {
  if (view === "zones") zonesReport();
  else if (view === "compare") compareReport();
  else report();
}

function downloadCsv(filename, headings, rows) {
  const escape = value => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const csv = [headings, ...rows].map(row => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], {type: "text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el("overviewCsv").onclick = () => downloadCsv("Adex Channel Overview.csv",
  ["Channel", "FCT seconds", "FCT share (%)", "Client count", "Missed clients"],
  visibleChannels().map(row => [row.channel, row.fct_seconds, row.fct_share, row.clients, row.missed]));
el("zonesCsv").onclick = () => downloadCsv("Adex Zone Performance.csv",
  ["Zone", "FCT seconds", "FCT share (%)", "Client count", "Channels"],
  zoneData.map(zone => [zone.name, zone.seconds, zone.share === null ? null : zone.share * 100, zone.clients, zone.channels]));
el("compareCsv").onclick = () => {
  if (!comparisonData) return;
  const {periods} = comparisonData;
  const base = periods[0];
  const headings = ["Channel"];
  for (const period of periods) {
    const label = dateLabel(period.from, period.to);
    headings.push(label + " FCT seconds", label + " months available", label + " months selected");
    if (period !== base) headings.push("Base vs " + label + " change (%)");
  }
  const rows = visibleComparisonChannels().map(([channel, results]) => {
    const values = [channel];
    const current = results[base.year]?.seconds ?? 0;
    for (const period of periods) {
      const value = results[period.year]?.seconds ?? 0;
      values.push(period.covered ? value : null, period.covered, period.expected);
      if (period !== base) {
        const change = comparisonChange(base, period, current, value);
        values.push(change === null ? null : change * 100);
      }
    }
    return values;
  });
  downloadCsv("Adex Period Comparison.csv", headings, rows);
};

function closePanels(restoreFocus = false) {
  clearTimeout(searchTimer);
  optionRequest?.abort();
  el("allFields").hidden = el("filterValues").hidden = el("datePanel").hidden = true;
  el("openDates").setAttribute("aria-expanded", "false");
  el("openFilters").setAttribute("aria-expanded", "false");
  for (const button of fieldButtons) button.setAttribute("aria-expanded", "false");
  if (restoreFocus) {
    const opener = !openedFromFields && fieldOpener?.getClientRects().length ? fieldOpener : el("openFilters");
    opener.focus();
  }
}

function placePanel(panel, anchor) {
  const bounds = document.querySelector(".filter-header").getBoundingClientRect();
  const target = anchor.getBoundingClientRect();
  const gutter = 12;
  panel.style.insetInlineStart = Math.max(gutter, Math.min(
    target.left - bounds.left, bounds.width - panel.offsetWidth - gutter
  )) + "px";
}

function openFields() {
  closePanels();
  el("allFields").hidden = false;
  el("openFilters").setAttribute("aria-expanded", "true");
  el("findField").value = "";
  filterFields();
  placePanel(el("allFields"), el("openFilters"));
  el("findField").focus();
}

function filterFields() {
  const query = el("findField").value.trim().toLowerCase();
  let matches = 0;
  for (const group of document.querySelectorAll(".field-group")) {
    let visible = 0;
    for (const button of group.querySelectorAll("[data-field]")) {
      button.hidden = !labels.get(button.dataset.field).toLowerCase().includes(query);
      if (!button.hidden) visible++;
    }
    group.hidden = visible === 0;
    matches += visible;
  }
  el("noFields").hidden = matches > 0;
}

function paintDates() {
  el("calendarYear").textContent = calendarYear ?? "No data";
  const years = [...new Set(months.map(month => month.slice(0, 4)))];
  const yearIndex = years.indexOf(calendarYear);
  el("prevYear").disabled = yearIndex <= 0;
  el("nextYear").disabled = yearIndex < 0 || yearIndex === years.length - 1;
  el("monthGrid").replaceChildren(...Array.from({length: calendarYear ? 12 : 0}, (_, index) => {
    const month = calendarYear + "-" + String(index + 1).padStart(2, "0");
    const button = node("button", monthLabel(month).split(" ")[0], "month");
    button.type = "button";
    button.disabled = !months.includes(month);
    button.setAttribute("aria-label", monthLabel(month));
    const endpoint = month === rangeStart || month === rangeEnd;
    button.setAttribute("aria-pressed", String(endpoint));
    button.classList.toggle("in-range", Boolean(rangeStart && rangeEnd && month > rangeStart && month < rangeEnd));
    button.onclick = () => {
      if (choosingEnd && rangeStart) {
        [rangeStart, rangeEnd] = [rangeStart, month].sort();
        choosingEnd = false;
      } else {
        rangeStart = month;
        rangeEnd = "";
        choosingEnd = true;
      }
      paintDates();
      el("monthGrid").querySelector(`[aria-label="${monthLabel(month)}"]`)?.focus();
    };
    return button;
  }));
  const presets = [["All months", "", ""]];
  if (months.length) {
    presets.push(["Latest month", months.at(-1), months.at(-1)]);
    for (const size of [3, 6, 12]) {
      if (months.length >= size) {
        const start = new Date(months.at(-1) + "-01T00:00:00Z");
        start.setUTCMonth(start.getUTCMonth() - size + 1);
        presets.push(["Last " + size + " months", start.toISOString().slice(0, 7), months.at(-1)]);
      }
    }
    for (const year of [...years].reverse()) {
      const inYear = months.filter(month => month.startsWith(year));
      presets.push([year, inYear[0], inYear.at(-1)]);
    }
  }
  el("datePresets").replaceChildren(...presets.map(([label, start, end]) => {
    const button = node("button", label, "date-preset");
    button.type = "button";
    button.setAttribute("aria-pressed", String(start === rangeStart && end === rangeEnd && !choosingEnd));
    button.onclick = () => {
      rangeStart = start;
      rangeEnd = end;
      choosingEnd = false;
      if (end) calendarYear = end.slice(0, 4);
      paintDates();
      [...el("datePresets").children].find(item => item.textContent === label)?.focus();
    };
    return button;
  }));
  el("dateSummary").textContent = choosingEnd
    ? monthLabel(rangeStart) + " selected. Pick an end month or use Done for one month."
    : dateLabel(rangeStart, rangeEnd);
}

function moveYear(step) {
  const years = [...new Set(months.map(month => month.slice(0, 4)))];
  calendarYear = years[years.indexOf(calendarYear) + step] || calendarYear;
  paintDates();
}

el("openDates").onclick = async () => {
  const show = el("datePanel").hidden;
  closePanels();
  if (!show) return;
  rangeStart = draft.get("from") || "";
  rangeEnd = draft.get("to") || "";
  choosingEnd = false;
  el("datePanel").hidden = false;
  el("openDates").setAttribute("aria-expanded", "true");
  placePanel(el("datePanel"), el("openDates"));
  el("dateSummary").textContent = "Loading available months…";
  try {
    const result = await get("/api/months");
    if (el("datePanel").hidden) return;
    months = result.months;
    calendarYear = (rangeEnd || rangeStart || months.at(-1))?.slice(0, 4);
    paintDates();
  } catch (error) {
    if (!el("datePanel").hidden) el("dateSummary").textContent = error.message;
  }
};
el("prevYear").onclick = () => moveYear(-1);
el("nextYear").onclick = () => moveYear(1);
el("clearDates").onclick = () => { rangeStart = rangeEnd = ""; choosingEnd = false; paintDates(); };
el("cancelDates").onclick = () => { closePanels(); el("openDates").focus(); };
el("doneDates").onclick = () => {
  const end = choosingEnd ? rangeStart : rangeEnd;
  for (const [name, value] of [["from", rangeStart], ["to", end]]) {
    if (value) draft.set(name, value);
    else draft.delete(name);
  }
  updateDraft();
  closePanels();
  el("openDates").focus();
};

el("openFilters").onclick = () => {
  if (el("allFields").hidden) openFields();
  else closePanels();
};
el("findField").oninput = filterFields;
el("closeFields").onclick = () => { closePanels(); el("openFilters").focus(); };
for (const button of fieldButtons) button.onclick = () => {
  const show = el("filterValues").hidden || field !== button.dataset.field;
  closePanels();
  if (!show) return;
  field = button.dataset.field;
  fieldOpener = button;
  openedFromFields = button.closest("#allFields") !== null;
  const anchor = openedFromFields ? el("openFilters") : button;
  anchor.setAttribute("aria-expanded", "true");
  el("backFields").hidden = !openedFromFields;
  el("filterValues").hidden = false;
  el("filterHeading").textContent = labels.get(field);
  el("findValue").value = "";
  placePanel(el("filterValues"), anchor);
  el("findValue").focus();
  loadOptions();
};
el("backFields").onclick = openFields;
el("closeFilters").onclick = () => closePanels(true);
el("clearField").onclick = () => {
  draft.delete(field);
  updateDraft();
  loadOptions();
};
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!el("allFields").hidden) { closePanels(); el("openFilters").focus(); }
  else if (!el("filterValues").hidden) closePanels(true);
  else if (!el("datePanel").hidden) { closePanels(); el("openDates").focus(); }
});
document.addEventListener("click", event => {
  if (!event.composedPath().includes(el("openDates").closest(".filter-header"))) closePanels();
});
window.addEventListener("resize", () => {
  if (!el("allFields").hidden) placePanel(el("allFields"), el("openFilters"));
  if (!el("filterValues").hidden) placePanel(el("filterValues"), openedFromFields ? el("openFilters") : fieldOpener);
  if (!el("datePanel").hidden) placePanel(el("datePanel"), el("openDates"));
});
el("findValue").oninput = () => {
  clearTimeout(searchTimer);
  optionRequest?.abort();
  searchTimer = setTimeout(loadOptions, 180);
};
el("valueSort").onchange = () => loadOptions();
el("moreOptions").onclick = () => loadOptions(true);
el("resetFilters").onclick = () => {
  draft = new URLSearchParams();
  el("findValue").value = "";
  updateDraft();
  loadOptions();
};
el("applyFilters").onclick = () => {
  active = new URLSearchParams(draft);
  updateDraft();
  closePanels();
  refreshView();
};
el("channelSearch").oninput = renderTable;
for (const button of sortButtons) button.onclick = () => {
  const key = button.dataset.sort;
  direction = order === key ? -direction : key === "channel" ? 1 : -1;
  order = key;
  renderTable();
};
for (const button of viewButtons) button.onclick = () => {
  view = button.dataset.view;
  for (const tab of viewButtons) {
    const selected = tab === button;
    tab.setAttribute("aria-pressed", String(selected));
    el(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  closePanels();
  refreshView();
};
el("compareSearch").oninput = renderComparisonTable;

report();
setInterval(async () => {
  if (document.hidden || !el("filterValues").hidden || !el("allFields").hidden || !el("datePanel").hidden) return;
  try {
    const result = await get("/api/revision");
    if (result.revision && result.revision !== revision) {
      revision = result.revision;
      months = [];
      comparisonYear = undefined;
      refreshView();
    }
  } catch {
    // Keep the last loaded report until the next poll.
  }
}, 30000);
