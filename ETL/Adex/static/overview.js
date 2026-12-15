"use strict";

const el = id => document.getElementById(id);
const fieldButtons = [...document.querySelectorAll("[data-field]")];
const labels = new Map(fieldButtons.map(button => [button.dataset.field, button.textContent]));
const number = new Intl.NumberFormat("en-IN");
const fct = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 2});
const share = new Intl.NumberFormat("en-IN", {style: "percent", maximumFractionDigits: 2});
const blank = value => value === "" ? "(Blank)" : value;
const accountName = document.querySelector(".account-details strong")?.textContent;
const filterStorageKey = "adex.filters:" + accountName;
const layoutStorageKey = "adex.layout:" + accountName;
const filterHeader = document.querySelector(".filter-header");
const filterControls = filterHeader.querySelector(".filter-controls");
const filterToolbar = filterHeader.querySelector(".filter-toolbar");
const filterSiteHeader = filterHeader.closest(".site-header");
const workspaceRail = document.querySelector(".workspace-rail");
const narrowReport = matchMedia("(max-width:720px)");
const savedFilters = readSavedFilters();
let active = savedFilters.active;
let draft = savedFilters.draft;
let reportRequest;
let reportLoadingTimer;
let optionRequest;
let dateRequest;
let optionOffset = 0;
let searchTimer;
let revision;
let field;
let fieldOpener;
let channels = [];
let order = "fct_seconds";
let direction = -1;
const sortButtons = [...document.querySelectorAll("[data-sort]")];
const viewButtons = [...document.querySelectorAll("[data-view]")];
const basisButtons = [...document.querySelectorAll("[data-basis]")];
let view = "overview";
let basis = "channel";
let overviewPage = 0;
let comparePage = 0;
const pageSize = 75;
let drillRequest;
let drillExport;
let comparisonSeed;
let comparisonPeriods = [];
let comparisonAnchor;
let editingPeriod = null;
let comparisonData;
let zoneData = [];
let zoneOrder = "seconds";
let zoneDirection = -1;
let compareOrder = "base";
let compareDirection = -1;
const zoneSortButtons = [...document.querySelectorAll("[data-zone-sort]")];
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

function readSavedFilters() {
  const parse = value => new URLSearchParams(
    [...new URLSearchParams(typeof value === "string" ? value : "")]
      .filter(([key]) => labels.has(key) || key === "from" || key === "to")
  );
  try {
    const saved = JSON.parse(sessionStorage.getItem(filterStorageKey));
    return {active: parse(saved?.active), draft: parse(saved?.draft ?? saved?.active)};
  } catch {
    return {active: parse(""), draft: parse("")};
  }
}

function updateDraft() {
  drawSelections(el("selections"), draft, true);
  el("dateLabel").textContent = dateLabel(draft.get("from"), draft.get("to"));
  el("openDates").classList.toggle("has-selection", draft.has("from") || draft.has("to"));
  const selectionKey = params => JSON.stringify([...params].map(entry => JSON.stringify(entry)).sort());
  const changed = selectionKey(draft) !== selectionKey(active);
  el("applyFilters").classList.toggle("pending", changed);
  el("resetFilters").hidden = !active.size && !draft.size;
  try {
    if (active.size || draft.size) {
      sessionStorage.setItem(filterStorageKey, JSON.stringify({active: active.toString(), draft: draft.toString()}));
    } else {
      sessionStorage.removeItem(filterStorageKey);
    }
  } catch {
    // Filters remain usable when browser storage is unavailable.
  }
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
  params.set("sort", valueDirection);
  el("optionStatus").textContent = "Loading values…";
  el("optionStatus").classList.add("loading-inline");
  try {
    const result = await get("/api/options/" + selectedField + "?" + params, current.signal);
    if (current !== optionRequest) return;
    const options = result.values.map(value => {
      const label = node("label", "");
      const box = node("input", "");
      box.type = "checkbox";
      box.checked = draft.getAll(selectedField).includes(value);
      box.onchange = () => {
        if (box.checked && draft.getAll(selectedField).length >= 300) {
          box.checked = false;
          el("optionStatus").textContent = "Choose up to 300 values for this field.";
          return;
        }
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
  } finally {
    if (current === optionRequest) el("optionStatus").classList.remove("loading-inline");
  }
}

function visibleChannels() {
  const advertiser = basis === "advertiser";
  const name = row => advertiser ? row.advertiser : row.channel;
  const key = advertiser ? ({channel:"advertiser", clients:"channels_reached", missed:"top_channel"}[order] || order) : order;
  const rows = [...channels];
  rows.sort((a, b) => {
    if (typeof a[key] === "string") return direction * a[key].localeCompare(b[key]) || name(a).localeCompare(name(b));
    return direction * ((a[key] ?? -1) - (b[key] ?? -1)) || name(a).localeCompare(name(b));
  });
  return rows;
}

function pageRows(rows, id, page) {
  const paged = basis === "advertiser" && rows.length > pageSize;
  el(id+"Pager").hidden = !paged;
  if (!paged) return rows;
  const start = page * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  el(id+"Page").textContent = `${number.format(start+1)}–${number.format(end)} of ${number.format(rows.length)}`;
  el(id+"Prev").disabled = start === 0;
  el(id+"Next").disabled = end >= rows.length;
  return rows.slice(start, end);
}

function renderTable() {
  const rows = visibleChannels();
  const advertiser = basis === "advertiser";
  el("overviewCsv").disabled = !rows.length;
  el("leaders").replaceChildren(...pageRows(rows, "overview", overviewPage).map(item => {
    const row = node("tr", "");
    const heading = node("th", advertiser ? "" : item.channel);
    heading.scope = "row";
    const last = node("td", advertiser ? item.top_channel : "", advertiser ? "" : "number");
    if (advertiser) {
      const button = node("button", item.advertiser, "drill-link");
      button.onclick = () => openDrill(item.advertiser, "client", item.key);
      heading.append(button);
    } else {
      last.append(clientCount(item, "missed"));
    }
    row.append(heading, node("td", fct.format(item.fct_seconds), "number"),
      node("td", item.fct_share === null ? "—" : share.format(item.fct_share / 100), "number share"),
      advertiser ? node("td", number.format(item.channels_reached), "number")
        : clientCountCell(item), last);
    return row;
  }));
  if (!rows.length) {
    const row = node("tr", "");
    const noun = advertiser ? "advertisers" : "channels";
    const cell = node("td", `No ${noun} in this selection.`, "empty");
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

function beginReport(message) {
  reportRequest?.abort();
  clearTimeout(reportLoadingTimer);
  el("reportLoadingLabel").textContent = message;
  if (el("reportLoading").hidden) {
    reportLoadingTimer = setTimeout(() => { el("reportLoading").hidden = false; }, 180);
  }
  return reportRequest = new AbortController();
}

function finishReport(current) {
  if (current !== reportRequest) return;
  clearTimeout(reportLoadingTimer);
  el("reportLoading").hidden = true;
}

async function report() {
  const current = beginReport("Loading Overview…");
  el("overviewCsv").disabled = true;
  channels = [];
  overviewPage = 0;
  el("reportStatus").textContent = "Loading report…";
  try {
    const advertiser = basis === "advertiser";
    const result = await get((advertiser ? "/api/advertisers?" : "/api/report?") + active, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    channels = advertiser ? result.advertisers : result.channels;
    renderTable();
    el("reportStatus").textContent = result.records
      ? `${number.format(channels.length)} ${advertiser ? "advertisers" : "channels"} · ${fct.format(result.market_seconds)} FCT sec. · Data through ${result.through}`
      : "No records match these filters.";
  } catch (error) {
    if (!current.signal.aborted) {
      el("reportStatus").textContent = error.message;
      channels = [];
      tableMessage(el("leaders"), 5, error.message);
    }
  } finally {
    finishReport(current);
  }
}

function metricCard(name, value, tone = "") {
  const card = node("div", "", "analysis-card " + tone);
  card.append(node("span", name), node("strong", value));
  return card;
}

function tableMessage(body, colspan, message) {
  const row = node("tr", "");
  const cell = node("td", message, "empty");
  cell.colSpan = colspan;
  row.append(cell);
  body.replaceChildren(row);
}

function sortMetric(a, b, direction) {
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return (a - b) * direction;
}

function sortedZones() {
  return [...zoneData].sort((a,b) => zoneOrder === "name" ? zoneDirection * a.name.localeCompare(b.name)
    : sortMetric(a[zoneOrder], b[zoneOrder], zoneDirection) || a.name.localeCompare(b.name));
}

function renderZonesTable() {
  const rows = sortedZones().map(zone => {
    const row = node("tr", "");
    const title = node("th", basis === "advertiser" ? "" : zone.name);
    title.scope = "row";
    if (basis === "advertiser") {
      const button = node("button", zone.name, "drill-link");
      button.onclick = () => openDrill(zone.name + " · Top advertisers", "region", zone.name);
      title.append(button);
    }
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
  for (const button of zoneSortButtons) {
    const header = button.closest("th");
    if (button.dataset.zoneSort === zoneOrder) header.setAttribute("aria-sort", zoneDirection > 0 ? "ascending" : "descending");
    else header.removeAttribute("aria-sort");
  }
}

for (const button of zoneSortButtons) button.onclick = () => {
  const key = button.dataset.zoneSort;
  zoneDirection = key === zoneOrder ? -zoneDirection : key === "name" ? 1 : -1;
  zoneOrder = key;
  renderZonesTable();
};

async function zonesReport() {
  const current = beginReport("Loading Zones…");
  el("zonesCsv").disabled = true;
  zoneData = [];
  el("zoneStatus").textContent = "Loading zone performance…";
  try {
    const result = await get("/api/zones?" + active, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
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
    renderZonesTable();
  } catch (error) {
    if (!current.signal.aborted) {
      zoneData = [];
      el("zoneStatus").textContent = error.message;
      el("zoneCards").replaceChildren();
      tableMessage(el("zoneRows"), 5, error.message);
    }
  } finally {
    finishReport(current);
  }
}

function visibleComparisonChannels() {
  const {periods} = comparisonData;
  const advertiser = basis === "advertiser";
  const data = advertiser ? comparisonData.advertisers : comparisonData.channels;
  const label = key => advertiser ? comparisonData.advertiser_labels[key] : key;
  const query = el("compareSearch").value.trim().toLowerCase();
  const key = compareOrder === "base" ? periodKey(comparisonAnchor) : compareOrder;
  const period = periods.find(item => periodKey(item) === key) || periods.at(-1);
  const value = results => period.covered ? (results[periodKey(period)]?.seconds ?? 0) : null;
  return Object.entries(data).map(([key, results]) => [label(key), results])
    .filter(([name]) => name.toLowerCase().includes(query))
    .sort(([a, one], [b, two]) => compareOrder === "name" ? compareDirection * a.localeCompare(b)
      : sortMetric(value(one), value(two), compareDirection) || a.localeCompare(b));
}

function comparableCoverage(period, prior) {
  return prior && period.expected === prior.expected && period.covered === period.expected &&
    prior.covered === prior.expected && period.month_offsets.every((offset, index) => offset === prior.month_offsets[index]);
}

function comparisonChange(period, prior, current, previous) {
  if (!comparableCoverage(period, prior) || !(previous > 0)) return null;
  return (current - previous) / previous;
}

const periodKey = period => String(period.key ?? period.year ?? `${period.from}:${period.to}`);

function renderComparisonTable() {
  if (!comparisonData) return;
  const {periods} = comparisonData;
  const anchorKey = periodKey(comparisonAnchor);
  if (compareOrder !== "name" && compareOrder !== "base" && !periods.some(p => periodKey(p) === compareOrder && p.covered)) {
    compareOrder = "base";
    compareDirection = -1;
  }
  const header = node("tr", "");
  const sortHeader = (label, key, className, disabled = false) => {
    const heading = node("th", "", className);
    heading.scope = "col";
    const button = node("button", label);
    button.type = "button";
    button.dataset.compareSort = key;
    button.disabled = disabled;
    if (key === compareOrder) heading.setAttribute("aria-sort", compareDirection > 0 ? "ascending" : "descending");
    button.onclick = () => {
      compareDirection = key === compareOrder ? -compareDirection : key === "name" ? 1 : -1;
      compareOrder = key;
      comparePage = 0;
      renderComparisonTable();
      el("compareHead").querySelector(`[data-compare-sort="${key}"]`)?.focus({preventScroll: true});
    };
    heading.append(button);
    return heading;
  };
  header.append(sortHeader(basis === "advertiser" ? "Advertiser" : "Channel", "name"));
  const priorPeriods = periods.map(period => priorYearPeriod(periods, period));
  for (const [index, period] of periods.entries()) {
    const cell = sortHeader(dateLabel(period.from, period.to), periodKey(period) === anchorKey ? "base" : periodKey(period),
      "number", !period.covered);
    cell.dataset.columnTone = index;
    const prior = priorPeriods[index];
    if (comparableCoverage(period, prior)) {
      cell.firstElementChild.append(node("span", `vs ${dateLabel(prior.from, prior.to)}`, "compare-reference"));
    }
    header.append(cell);
  }
  el("compareHead").replaceChildren(header);
  const rows = visibleComparisonChannels();
  el("compareCsv").disabled = !rows.length;
  if (!rows.length) {
    el("comparePager").hidden = true;
    tableMessage(el("compareRows"), periods.length + 1, basis === "advertiser" ? "No advertisers match this comparison." : "No channels match this comparison.");
    return;
  }
  el("compareRows").replaceChildren(...pageRows(rows, "compare", comparePage).map(([name, results]) => {
    const row = node("tr", "");
    const heading = node("th", name);
    heading.scope = "row";
    row.append(heading);
    for (const [index, period] of periods.entries()) {
      const value = results[periodKey(period)]?.seconds ?? 0;
      const cell = node("td", period.covered ? fct.format(value) : "—", "number");
      cell.dataset.columnTone = index;
      const prior = priorPeriods[index];
      const change = prior ? comparisonChange(period, prior, value, results[periodKey(prior)]?.seconds ?? 0) : null;
      if (change !== null) {
        const delta = node("small", (change > 0 ? "+" : "") + share.format(change) + " YoY",
          change > 0 ? "delta up" : change < 0 ? "delta down" : "delta");
        cell.append(" ", delta);
      }
      row.append(cell);
    }
    return row;
  }));
}

function shiftPeriod(base, year) {
  const offset = Number(year) - Number(base.from.slice(0, 4));
  return {
    from: year + base.from.slice(4),
    to: String(Number(base.to.slice(0, 4)) + offset) + base.to.slice(4),
  };
}

function priorYearPeriod(periods, period) {
  const previous = shiftPeriod(period, String(Number(period.from.slice(0, 4)) - 1));
  return periods.find(candidate => candidate.from === previous.from && candidate.to === previous.to);
}

function matchingYearPeriods() {
  return [...new Set(months.map(month => month.slice(0, 4)))].sort()
    .map(year => [year, shiftPeriod(comparisonAnchor, year)])
    .filter(([, period]) => months.some(month => month >= period.from && month <= period.to));
}

function priorYearSelection(matching) {
  return [comparisonAnchor, ...matching.map(([, period]) => period)
    .filter(period => period.from < comparisonAnchor.from).slice(-4)];
}

function periodAction(text, handler) {
  const button = node("button", text, "secondary");
  button.type = "button";
  button.onclick = handler;
  return button;
}

function paintComparisonControls() {
  const base = comparisonAnchor;
  comparisonPeriods.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  el("compareAnchorLabel").textContent = dateLabel(base.from, base.to);
  el("openCompareSettings").textContent = `Compare years (${comparisonPeriods.length})`;
  const selected = new Set(comparisonPeriods.map(periodKey));
  const matching = matchingYearPeriods();
  const quickPeriods = priorYearSelection(matching);
  const previous = priorYearPeriod(quickPeriods, base);
  function bindQuickChoice(button, periods) {
    button.disabled = periods.length < 2;
    button.setAttribute("aria-pressed", String(periods.length === selected.size && periods.every(period => selected.has(periodKey(period)))));
    button.onclick = () => {
      comparisonPeriods = [...periods];
      paintComparisonControls();
      compareReport();
    };
  }
  bindQuickChoice(el("comparePreviousYear"), previous ? [base, previous] : []);
  bindQuickChoice(el("compareAllYears"), quickPeriods);
  el("compareAllYears").hidden = quickPeriods.length < 3;
  el("compareAllYears").textContent = matching.filter(([, period]) => period.from < base.from).length > 4
    ? "Latest 5 periods" : "All prior years";

  const sameMonths = new Set([...matching.map(([, period]) => periodKey(period)), periodKey(base)]);
  el("addComparePeriod").disabled = !months.length || comparisonPeriods.length >= 5;
  el("comparePeriods").replaceChildren(...comparisonPeriods.filter(period => !sameMonths.has(periodKey(period))).map(period => {
    const index = comparisonPeriods.indexOf(period);
    const row = node("li", "", "compare-period");
    row.dataset.period = periodKey(period);
    const label = dateLabel(period.from, period.to);
    const title = node("div", "", "compare-period-title");
    title.append(node("strong", label));
    const actions = node("div", "", "compare-period-actions");
    actions.append(periodAction("Edit", () => editComparisonPeriod(index)));
    if (comparisonPeriods.length > 1) {
      const remove = periodAction("Remove", () => {
        comparisonPeriods.splice(index, 1);
        paintComparisonControls();
        el("addComparePeriod").focus();
        compareReport();
      });
      remove.setAttribute("aria-label", "Remove " + label);
      actions.append(remove);
    }
    row.append(title, actions);
    return row;
  }));
  const years = matching.filter(([, period]) => periodKey(period) !== periodKey(base));
  el("compareYearRow").hidden = !years.length;
  el("compareYears").replaceChildren(...years.map(([year, period]) => {
    const label = node("label", "");
    const input = node("input", "");
    const key = periodKey(period);
    input.type = "checkbox";
    input.value = year;
    input.checked = selected.has(key);
    input.disabled = !input.checked && comparisonPeriods.length >= 5;
    input.onchange = () => {
      if (input.checked) comparisonPeriods.push(period);
      else comparisonPeriods = comparisonPeriods.filter(item => periodKey(item) !== key);
      paintComparisonControls();
      el("compareYears").querySelector(`input[value="${year}"]`)?.focus();
      compareReport();
    };
    const endYear = period.to.slice(0,4);
    label.append(input, node("span", year === endYear ? year : `${year}–${endYear}`));
    return label;
  }));
}

function editComparisonPeriod(index = null) {
  editingPeriod = index;
  const period = index === null ? {from: months.at(-1), to: months.at(-1)} : comparisonPeriods[index];
  el("periodEditorTitle").textContent = index === null ? "Add custom period" : "Edit period";
  for (const id of ["periodFrom", "periodTo"]) {
    const selected = id === "periodFrom" ? period.from : period.to;
    const choices = [...new Set([...months, selected])].sort();
    const button = el(id);
    const options = choices.map(month => [month, monthLabel(month)]);
    function setMonth(month) {
      button.value = month;
      button.textContent = monthLabel(month);
      bindSinglePicker(button, id === "periodFrom" ? "From month" : "To month", () => options, month, setMonth, "Find month");
    }
    setMonth(selected);
  }
  el("periodEditorStatus").textContent = "";
  el("comparePeriodEditor").showModal();
}

el("openCompareSettings").onclick = () => el("compareSettings").showModal();
el("compareChangeDates").onclick = event => {
  event.stopPropagation();
  el("compareSettings").close();
  const dates = el("openDates");
  dates.scrollIntoView({block: "nearest"});
  dates.click();
};
el("addComparePeriod").onclick = () => editComparisonPeriod();
el("cancelPeriodEdit").onclick = () => el("comparePeriodEditor").close();
el("periodEditorForm").onsubmit = event => {
  event.preventDefault();
  const period = {from: el("periodFrom").value, to: el("periodTo").value};
  if (period.from > period.to) {
    el("periodEditorStatus").textContent = "Choose an end month on or after the start month.";
    return;
  }
  if (comparisonPeriods.some((item, index) => index !== editingPeriod && periodKey(item) === periodKey(period))) {
    el("periodEditorStatus").textContent = "This period is already in the comparison.";
    return;
  }
  if (editingPeriod === null) comparisonPeriods.push(period);
  else comparisonPeriods[editingPeriod] = period;
  el("comparePeriodEditor").close();
  paintComparisonControls();
  const periodAction = el("comparePeriods").querySelector(`[data-period="${periodKey(period)}"] button`);
  (periodAction || el("compareCustom").querySelector("summary")).focus();
  compareReport();
};

function comparisonCards(periods) {
  return periods.map((period, index) => {
    const periodName = dateLabel(period.from, period.to);
    const card = metricCard(periodName, period.covered ? fct.format(period.seconds) : "—");
    card.classList.add("period-card");
    card.dataset.columnTone = index;
    card.querySelector("strong").append(node("small", " FCT sec.", "period-unit"));
    const footer = node("div", "", "period-footer");
    if (period.covered) {
      const clients = node("span", "");
      clients.append(node("b", number.format(period.clients)), document.createTextNode(" advertisers"));
      footer.append(clients);
      if (period.covered !== period.expected) {
        footer.append(node("span", `${period.covered}/${period.expected} months available`, "coverage-tag"));
      } else {
        const prior = priorYearPeriod(periods, period);
        const change = comparisonChange(period, prior, period.seconds, prior?.seconds);
        if (change !== null) footer.append(node("span",
          `${change > 0 ? "+" : ""}${share.format(change)} vs ${dateLabel(prior.from, prior.to)}`,
          change > 0 ? "delta up" : change < 0 ? "delta down" : "delta"));
      }
    } else {
      footer.append(node("span", "No workbook coverage", "coverage-tag"));
    }
    card.append(footer);
    return card;
  });
}

async function compareReport() {
  const current = beginReport("Loading Year on Year…");
  el("compareCsv").disabled = true;
  comparisonData = null;
  comparePage = 0;
  el("compareStatus").textContent = "Loading comparable periods…";
  el("compareUpdate").textContent = "Updating comparison…";
  el("compareCards").setAttribute("aria-busy", "true");
  try {
    if (!months.length) {
      const result = await get("/api/months", current.signal);
      if (current !== reportRequest) return;
      months = result.months;
    }
    if (!months.length) throw new Error("No workbook months are available.");
    let start = active.get("from");
    let end = active.get("to");
    if (["sheet", "month_year", "fy"].some(field => active.has(field))) {
      const scoped = await get("/api/compare-period?" + active, current.signal);
      if (current !== reportRequest) return;
      if (!scoped.first) throw new Error("No workbook months match the applied date and period filters.");
      start = scoped.first;
      end = scoped.last;
    } else if (!start && !end) {
      start = end = months.at(-1);
    } else {
      start ||= months[0];
      end ||= months.at(-1);
    }
    const seed = periodKey({from:start, to:end});
    if (seed !== comparisonSeed) {
      comparisonSeed = seed;
      comparisonAnchor = {from:start, to:end};
      comparisonPeriods = priorYearSelection(matchingYearPeriods());
      paintComparisonControls();
    }
    const params = new URLSearchParams(active);
    params.set("anchor", periodKey(comparisonAnchor));
    if (basis === "advertiser") params.set("by", basis);
    for (const period of comparisonPeriods) params.append("period", periodKey(period));
    const result = await get("/api/compare?" + params, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    comparisonData = result;
    el("compareStatus").textContent = `${result.periods.length} comparison periods loaded.`;
    el("compareUpdate").textContent = el("compareStatus").textContent;
    el("compareCards").replaceChildren(...comparisonCards(result.periods));
    renderComparisonTable();
  } catch (error) {
    if (!current.signal.aborted) {
      comparisonData = null;
      el("compareStatus").textContent = error.message;
      el("compareUpdate").textContent = error.message;
      el("comparePager").hidden = true;
      el("compareCards").replaceChildren();
      el("compareHead").replaceChildren();
      tableMessage(el("compareRows"), 1, error.message);
    }
  } finally {
    if (current === reportRequest) el("compareCards").removeAttribute("aria-busy");
    finishReport(current);
  }
}

function refreshView() {
  if (view === "zones") zonesReport();
  else if (view === "compare") compareReport();
  else if (view === "activity") loadActivity();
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

el("overviewExportMenu").addEventListener("beforetoggle", event => {
  if (event.newState !== "open") return;
  const anchor = el("overviewActions").getBoundingClientRect();
  event.currentTarget.style.top = `${anchor.bottom + 5}px`;
  event.currentTarget.style.right = `${Math.max(8, window.innerWidth - anchor.right)}px`;
});
el("overviewCsv").onclick = () => {
  el("overviewExportMenu").hidePopover();
  const advertiser = basis === "advertiser";
  downloadCsv(advertiser ? "Adex Advertiser Overview.csv" : "Adex Channel Overview.csv",
    [advertiser ? "Advertiser" : "Channel", "FCT seconds", "FCT share (%)",
      advertiser ? "Channels reached" : "Client count", advertiser ? "Top channel" : "Missed clients"],
    visibleChannels().map(row => [advertiser ? row.advertiser : row.channel, row.fct_seconds, row.fct_share,
      advertiser ? row.channels_reached : row.clients, advertiser ? row.top_channel : row.missed]));
};
el("zonesCsv").onclick = () => downloadCsv("Adex Zone Performance.csv",
  ["Zone", "FCT seconds", "FCT share (%)", "Client count", "Channels"],
  sortedZones().map(zone => [zone.name, zone.seconds, zone.share === null ? null : zone.share * 100, zone.clients, zone.channels]));
el("compareCsv").onclick = () => {
  if (!comparisonData) return;
  const {periods} = comparisonData;
  const headings = [basis === "advertiser" ? "Advertiser" : "Channel"];
  for (const period of periods) {
    const label = dateLabel(period.from, period.to);
    headings.push(label + " FCT seconds", label + " months available", label + " months selected");
    const prior = priorYearPeriod(periods, period);
    if (prior) headings.push(`${label} YoY growth (%) vs ${dateLabel(prior.from, prior.to)}`);
  }
  const rows = visibleComparisonChannels().map(([channel, results]) => {
    const values = [channel];
    for (const period of periods) {
      const value = results[periodKey(period)]?.seconds ?? 0;
      values.push(period.covered ? value : null, period.covered, period.expected);
      const prior = priorYearPeriod(periods, period);
      if (prior) {
        const change = comparisonChange(period, prior, value, results[periodKey(prior)]?.seconds ?? 0);
        values.push(change === null ? null : change * 100);
      }
    }
    return values;
  });
  downloadCsv(basis === "advertiser" ? "Adex Advertiser Period Comparison.csv" : "Adex Period Comparison.csv", headings, rows);
};

function clientCount(item, status) {
  const missed = status === "missed";
  const count = missed ? item.missed : item.clients;
  if (!count) return node("span", "0", missed ? "missed zero" : "");
  const label = missed ? "Missed clients" : "Active clients";
  const button = node("button", number.format(count), "drill-link");
  button.type = "button";
  button.setAttribute("aria-label", `View ${label.toLowerCase()} for ${item.channel}`);
  button.onclick = () => {
    activityDrillChannel = item.channel;
    activitySort = null;
    setActivityStatus(status);
    el("activityTab").click();
  };
  return button;
}

function clientCountCell(item) {
  const cell = node("td", "", "number");
  cell.append(clientCount(item, "active"));
  return cell;
}

let activityColumns = [];
let activityColumnTones = new Map();
let activityDrillChannel;
let activityFocus;
let activityDragSource;
let activitySort = null;
let activityRows = [];
let activityScope;
let activityOrder;
let activityPage = 0;
const activityPageSize = 100;
const activityStatuses = new Map([["all", "All clients"], ["active", "Active clients"], ["missed", "Missed clients"]]);
let activityStatus = "all";
const activityPicker = node("div", "", "filter-panel activity-picker");
activityPicker.id = "activityPicker";
activityPicker.setAttribute("popover", "auto");
activityPicker.setAttribute("role", "group");
document.body.append(activityPicker);
let activityPickerAnchor;

function setActivityStatus(status) {
  activityStatus = status;
  el("activityStatusFilter").textContent = activityStatuses.get(status);
  bindActivityStatus();
}

function bindSinglePicker(button, label, getOptions, selected, onSelect, searchLabel = "Find channel") {
  button.type = "button";
  button.setAttribute("aria-controls", activityPicker.id);
  button.setAttribute("aria-expanded", "false");
  button.onclick = () => {
    if (activityPicker.matches(":popover-open")) {
      activityPicker.hidePopover();
      if (activityPickerAnchor === button) return;
    }
    activityPickerAnchor = button;
    (button.closest("dialog") || document.body).append(activityPicker);
    activityPicker.setAttribute("aria-label", label);
    const search = node("input", "");
    search.type = "search";
    search.placeholder = searchLabel;
    search.setAttribute("aria-label", searchLabel);
    const list = node("div", "", "activity-picker-list");
    const options = getOptions();
    function renderOptions() {
      const query = search.value.trim().toLowerCase();
      const matches = options.filter(([, name]) => name.toLowerCase().includes(query));
      list.replaceChildren(...matches.map(([key, name]) => {
        const option = node("button", name, "activity-picker-option");
        option.type = "button";
        option.setAttribute("aria-pressed", String(key === selected));
        option.onclick = () => {
          activityPicker.hidePopover();
          button.focus();
          if (key !== selected) onSelect(key);
        };
        return option;
      }));
      if (!matches.length) list.append(node("p", "No matches.", "table-note"));
      if (activityPicker.matches(":popover-open")) placeSinglePicker();
    }
    search.oninput = renderOptions;
    activityPicker.replaceChildren(...(searchLabel ? [search, list] : [list]));
    renderOptions();
    activityPicker.style.width = `min(${searchLabel ? 320 : 220}px, calc(100vw - 16px))`;
    activityPicker.showPopover();
    placeSinglePicker();
    button.setAttribute("aria-expanded", "true");
    (searchLabel ? search : list.querySelector('[aria-pressed="true"]'))?.focus({preventScroll: true});
  };
}

function popupLeft(popup, preferred) {
  return Math.max(8, Math.min(preferred, document.documentElement.clientWidth - popup.offsetWidth - 8));
}

function placeSinglePicker() {
  const anchor = activityPickerAnchor.getBoundingClientRect();
  if (!activityPickerAnchor.isConnected || anchor.bottom <= 0 || anchor.top >= window.innerHeight) {
    activityPicker.hidePopover();
    return;
  }
  const compact = document.body.classList.contains("compact-layout");
  const avoidNavigation = !activityPickerAnchor.closest("dialog") && (compact || !filterHeader.contains(activityPickerAnchor));
  const navigationBottom = (compact ? workspaceRail : filterSiteHeader).getBoundingClientRect().bottom;
  const safeTop = avoidNavigation ? Math.max(8, navigationBottom + 8) : 8;
  activityPicker.style.maxHeight = `${window.innerHeight - 16}px`;
  const belowTop = Math.max(anchor.bottom + 6, safeTop);
  const belowSpace = window.innerHeight - 8 - belowTop;
  const aboveBottom = anchor.top - 6;
  const aboveSpace = aboveBottom - safeTop;
  const below = belowSpace >= activityPicker.offsetHeight || belowSpace >= aboveSpace;
  activityPicker.style.maxHeight = `${Math.max(0, below ? belowSpace : aboveSpace)}px`;
  activityPicker.style.left = `${popupLeft(activityPicker, anchor.left)}px`;
  activityPicker.style.top = `${below ? belowTop : aboveBottom - activityPicker.offsetHeight}px`;
}

activityPicker.addEventListener("beforetoggle", event => {
  if (event.newState === "closed") activityPickerAnchor?.setAttribute("aria-expanded", "false");
});
activityPicker.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    activityPicker.hidePopover();
    activityPickerAnchor?.focus();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const options = [...activityPicker.querySelectorAll(".activity-picker-option")];
  if (!options.length) return;
  const current = options.indexOf(document.activeElement);
  const step = event.key === "ArrowDown" ? 1 : -1;
  const next = current < 0 ? (step === 1 ? 0 : options.length - 1) : (current + step + options.length) % options.length;
  event.preventDefault();
  options[next].focus();
});

function orderedActivityRows() {
  if (activityOrder) return activityOrder;
  const sort = activitySort || {channel: activityFocus, direction: -1};
  const value = item => !activitySort && activityStatus === "missed" ? item.total : activitySeconds(item, sort.channel);
  activityOrder = [...activityRows].sort((a, b) => {
    const order = activitySort && !sort.channel ? a.name.localeCompare(b.name) : value(a) - value(b);
    return sort.direction * order || a.name.localeCompare(b.name);
  });
  return activityOrder;
}

function activitySeconds(item, channel) {
  return Object.hasOwn(item.by_channel, channel) ? item.by_channel[channel] : 0;
}

function activitySortButton(cell, channel = null) {
  const current = activitySort?.channel === channel;
  const direction = current ? -activitySort.direction : channel ? -1 : 1;
  const description = channel ? `Sort ${channel} by FCT seconds` : "Sort by advertiser";
  const button = node("button", channel ?? "Advertiser", "activity-sort");
  button.type = "button";
  button.setAttribute("aria-label", `${description}, ${direction === 1 ? "ascending" : "descending"}`);
  button.title = button.getAttribute("aria-label");
  if (current) cell.setAttribute("aria-sort", activitySort.direction === 1 ? "ascending" : "descending");
  button.onclick = () => {
    activitySort = {channel, direction};
    activityOrder = null;
    activityPage = 0;
    const index = channel ? activityColumns.indexOf(channel) + 1 : 0;
    renderActivity();
    el("activityHead").querySelectorAll(".activity-sort")[index]?.focus({preventScroll: true});
  };
  return button;
}

function moveActivityColumn(from, to) {
  activityColumns.splice(to, 0, ...activityColumns.splice(from, 1));
  renderActivity();
  el("activityHead").querySelectorAll(".activity-sort")[to + 1].focus();
}

function renderActivity() {
  if (activityPicker.matches(":popover-open")) activityPicker.hidePopover();
  const head = node("tr", "");
  const advertiser = node("th", "");
  advertiser.append(activitySortButton(advertiser));
  head.append(advertiser);
  activityColumns.forEach((channel, index) => {
    const cell = node("th", "", "number");
    cell.dataset.columnTone = activityColumnTones.get(channel);
    const button = activitySortButton(cell, channel);
    if (activityColumns.length > 1) {
      button.draggable = true;
      button.title += ". Drag or use Alt + Left/Right to move this column.";
      button.setAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
      button.ondragstart = event => {
        activityDragSource = index;
        event.dataTransfer.setData("text/plain", channel);
        event.dataTransfer.effectAllowed = "move";
      };
      button.ondragend = () => { activityDragSource = undefined; };
      cell.ondragover = event => {
        if (activityDragSource === undefined || activityDragSource === index) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        cell.dataset.dropEdge = activityDragSource < index ? "after" : "before";
      };
      cell.ondragleave = () => { delete cell.dataset.dropEdge; };
      cell.ondrop = event => {
        event.preventDefault();
        const source = activityDragSource;
        activityDragSource = undefined;
        if (source !== undefined && source !== index) moveActivityColumn(source, index);
      };
      button.onkeydown = event => {
        if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const next = index + (event.key === "ArrowLeft" ? -1 : 1);
        if (next >= 0 && next < activityColumns.length) moveActivityColumn(index, next);
      };
    }
    cell.append(button);
    head.append(cell);
  });
  for (const cell of head.children) cell.scope = "col";
  el("activityHead").replaceChildren(head);
  renderActivityRows();
}

function renderActivityRows() {
  const start = activityPage * activityPageSize;
  const page = orderedActivityRows().slice(start, start + activityPageSize);
  el("activityRows").replaceChildren(...page.map(item => {
    const row = node("tr", "");
    const name = node("th", item.name);
    name.scope = "row";
    row.append(name);
    for (const channel of activityColumns) {
      const seconds = activitySeconds(item, channel);
      const cell = node("td", fct.format(seconds), "number");
      cell.dataset.columnTone = activityColumnTones.get(channel);
      row.append(cell);
    }
    return row;
  }));
  if (!page.length) tableMessage(el("activityRows"), activityColumns.length + 1, "No matching advertisers.");
  el("activityCsv").disabled = !activityRows.length;
  el("activityPrev").disabled = activityPage === 0;
  el("activityNext").disabled = start + page.length >= activityRows.length;
  el("activityPage").textContent = page.length
    ? `${number.format(start + 1)}–${number.format(start + page.length)} of ${number.format(activityRows.length)}` : "0 advertisers";
}

async function loadActivity() {
  const current = beginReport("Loading Advertisers…");
  const table = el("activityHead").closest(".table-scroll");
  try {
    const key = active.toString();
    if (activityScope?.key !== key || activityScope.revision !== revision) {
      el("activityMessage").textContent = "Loading client activity…";
      el("activityCsv").disabled = true;
      el("activityPrev").disabled = el("activityNext").disabled = true;
      table.setAttribute("aria-busy", "true");
      const scope = await get("/api/channel-clients?" + key, current.signal);
      if (current !== reportRequest || view !== "activity") return;
      activityScope = {...scope, key};
      revision = scope.revision;
    }
    const selected = [...new Set(active.getAll("channel").map(channel => channel.trim()).filter(Boolean))];
    const available = activityScope.channels;
    const focusOptions = selected.length ? selected : available;
    activityFocus = focusOptions.includes(activityDrillChannel) ? activityDrillChannel
      : focusOptions.find(channel => channel.toLowerCase() === "india tv") ?? focusOptions[0];
    const columns = selected.length ? selected : activityFocus ? [activityFocus] : [];
    activityColumnTones = new Map(columns.map((channel, index) => [channel, index % 5]));
    activityColumns = activityColumns.filter(channel => columns.includes(channel));
    activityColumns.push(...columns.filter(channel => !activityColumns.includes(channel)));
    if (activitySort?.channel && !activityColumns.includes(activitySort.channel)) activitySort = null;
    activityRows = activityStatus === "all" ? activityScope.clients : activityScope.clients.filter(item =>
      Object.hasOwn(item.by_channel, activityFocus) === (activityStatus !== "missed"));
    activityOrder = null;
    activityPage = 0;
    const status = activityStatus === "all" ? "" : ` · ${activityStatuses.get(activityStatus)} for ${activityFocus}`;
    const hint = activityColumns.length > 1 ? " · Drag headers to reorder" : " · Use the Channel filter to compare channels";
    el("activityMessage").textContent = activityColumns.length ? `FCT seconds${status}${hint}` : "No channels match the applied filters.";
    renderActivity();
  } catch (error) {
    if (!current.signal.aborted && view === "activity") {
      el("activityMessage").textContent = error.message;
      el("activityPage").textContent = "";
      el("activityRows").replaceChildren();
      el("activityHead").replaceChildren();
    }
  } finally {
    if (current === reportRequest) table.removeAttribute("aria-busy");
    finishReport(current);
  }
}

function bindActivityStatus() {
  bindSinglePicker(el("activityStatusFilter"), "Client status", () => [...activityStatuses], activityStatus, value => {
    setActivityStatus(value);
    loadActivity();
  }, false);
}
bindActivityStatus();
el("activityPrev").onclick = () => { activityPage--; renderActivityRows(); };
el("activityNext").onclick = () => { activityPage++; renderActivityRows(); };
el("activityCsv").onclick = () => downloadCsv("Adex Client Activity.csv", ["Advertiser", ...activityColumns],
  orderedActivityRows().map(item => [item.name, ...activityColumns.map(channel => activitySeconds(item, channel))]));

async function openDrill(title, field, value) {
  drillRequest?.abort();
  const current = drillRequest = new AbortController();
  const forZone = field === "region";
  const headings = [forZone ? "Advertiser" : "Channel", "FCT seconds", "FCT share (%)"];
  if (forZone) headings.push("Channels reached");
  const head = node("tr", "");
  for (const [i, text] of headings.entries()) {
    const cell = node("th", text, i ? "number" : "");
    cell.scope = "col";
    head.append(cell);
  }
  el("drillTitle").textContent = title;
  el("drillHead").replaceChildren(head);
  el("drillRows").replaceChildren();
  el("drillStatus").textContent = "Loading…";
  el("drillStatus").classList.add("loading-inline");
  el("drillCsv").disabled = true;
  drillExport = null;
  if (!el("advertiserDrill").open) el("advertiserDrill").showModal();
  const params = new URLSearchParams(active);
  params.set(field, value);
  try {
    const endpoint = forZone ? "/api/zone-advertisers?" : "/api/advertiser-channels?";
    const data = await get(endpoint + params, current.signal);
    if (current !== drillRequest || !el("advertiserDrill").open) return;
    const entries = forZone ? data.advertisers : data.channels;
    el("drillRows").replaceChildren(...entries.map(item => {
      const row = node("tr", "");
      row.append(node("td", item.name), node("td", fct.format(item.seconds), "number"),
        node("td", item.share === null ? "—" : share.format(item.share), "number"));
      if (forZone) row.append(node("td", number.format(item.channels), "number"));
      return row;
    }));
    el("drillStatus").textContent = forZone
      ? `Showing ${number.format(entries.length)} of ${number.format(data.count)} advertisers. Share uses total zone airtime.`
      : data.missed_india_tv ? "Active on other channels in scope, with no recorded airtime on India TV." : "Channel breakdown for the applied filters.";
    if (!entries.length) tableMessage(el("drillRows"), headings.length, "No matching activity.");
    else {
      drillExport = {headings, name: forZone ? "Adex Zone Top Advertisers.csv" : "Adex Advertiser Channels.csv",
        rows: entries.map(item => [
          item.name, item.seconds, item.share === null ? null : item.share * 100,
          ...(forZone ? [item.channels] : []),
        ])};
      el("drillCsv").disabled = false;
    }
  } catch (error) {
    if (!current.signal.aborted) el("drillStatus").textContent = error.message;
  } finally {
    if (current === drillRequest) el("drillStatus").classList.remove("loading-inline");
  }
}

el("closeDrill").onclick = () => el("advertiserDrill").close();
el("advertiserDrill").addEventListener("close", () => {
  drillRequest?.abort();
  drillExport = null;
});
el("drillCsv").onclick = () => {
  if (drillExport) downloadCsv(drillExport.name, drillExport.headings, drillExport.rows);
};

function closePanels(restoreFocus = false) {
  if (activityPickerAnchor === el("valueSort") && activityPicker.matches(":popover-open")) activityPicker.hidePopover();
  clearTimeout(searchTimer);
  optionRequest?.abort();
  dateRequest?.abort();
  el("filterValues").hidden = el("datePanel").hidden = true;
  el("openDates").setAttribute("aria-expanded", "false");
  for (const button of fieldButtons) button.setAttribute("aria-expanded", "false");
  if (restoreFocus) fieldOpener?.focus();
}

function placePanel(panel, anchor) {
  if (narrowReport.matches) {
    panel.style.removeProperty("inset-inline-start");
    panel.style.removeProperty("inset-block-start");
    panel.style.removeProperty("max-height");
    return;
  }
  const bounds = filterSiteHeader.getBoundingClientRect();
  const compact = document.body.classList.contains("compact-layout");
  const left = compact ? bounds.right + 8 : anchor.getBoundingClientRect().left;
  const top = compact ? Math.max(8, workspaceRail.getBoundingClientRect().bottom + 8, bounds.top) : bounds.bottom + 8;
  panel.style.insetInlineStart = `${popupLeft(panel, left)}px`;
  panel.style.insetBlockStart = `${top}px`;
  panel.style.maxHeight = `${Math.max(0, window.innerHeight - top - 8)}px`;
}

function revealFilterPanel(panel) {
  placePanel(panel, fieldOpener);
  if (narrowReport.matches) panel.scrollIntoView({block: "nearest"});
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
  fieldOpener = el("openDates");
  fieldOpener.setAttribute("aria-expanded", "true");
  revealFilterPanel(el("datePanel"));
  el("cancelDates").focus({preventScroll: true});
  el("dateSummary").textContent = "Loading available months…";
  el("dateSummary").classList.add("loading-inline");
  const current = dateRequest = new AbortController();
  try {
    const result = await get("/api/months", current.signal);
    if (current !== dateRequest || current.signal.aborted) return;
    months = result.months;
    calendarYear = (rangeEnd || rangeStart || months.at(-1))?.slice(0, 4);
    paintDates();
  } catch (error) {
    if (!current.signal.aborted) el("dateSummary").textContent = error.message;
  } finally {
    if (current === dateRequest) el("dateSummary").classList.remove("loading-inline");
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

for (const button of fieldButtons) button.onclick = () => {
  const show = el("filterValues").hidden || field !== button.dataset.field;
  closePanels();
  if (!show) return;
  field = button.dataset.field;
  fieldOpener = button;
  button.setAttribute("aria-expanded", "true");
  el("filterValues").hidden = false;
  el("filterHeading").textContent = labels.get(field);
  el("findValue").value = "";
  revealFilterPanel(el("filterValues"));
  el("findValue").focus({preventScroll: true});
  loadOptions();
};
el("closeFilters").onclick = () => closePanels(true);
el("clearField").onclick = () => {
  draft.delete(field);
  updateDraft();
  loadOptions();
};
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!el("filterValues").hidden) closePanels(true);
  else if (!el("datePanel").hidden) { closePanels(); el("openDates").focus(); }
});
document.addEventListener("click", event => {
  const path = event.composedPath();
  if (!path.includes(activityPicker) && !path.includes(filterHeader)) closePanels();
});
function repositionFilterPanel() {
  if (activityPicker.matches(":popover-open")) placeSinglePicker();
  const panel = el("filterValues").hidden ? el("datePanel") : el("filterValues");
  if (panel.hidden) return;
  if (!narrowReport.matches && document.body.classList.contains("compact-layout") && filterControls.contains(fieldOpener)) {
    const anchor = fieldOpener.getBoundingClientRect();
    const list = filterControls.getBoundingClientRect();
    if (anchor.bottom <= Math.max(0, list.top) || anchor.top >= Math.min(window.innerHeight, list.bottom)) {
      closePanels();
      return;
    }
  }
  placePanel(panel, fieldOpener);
}
window.addEventListener("resize", repositionFilterPanel);
window.addEventListener("scroll", repositionFilterPanel, {passive: true});
filterControls.addEventListener("scroll", repositionFilterPanel, {passive: true});
document.querySelector("main").addEventListener("scroll", repositionFilterPanel, {passive: true});
el("findValue").oninput = () => {
  clearTimeout(searchTimer);
  optionRequest?.abort();
  searchTimer = setTimeout(loadOptions, 180);
};
const valueDirections = new Map([["asc", "A–Z"], ["desc", "Z–A"]]);
let valueDirection = "asc";
function bindValueSort() {
  const button = el("valueSort");
  button.textContent = valueDirections.get(valueDirection);
  bindSinglePicker(button, "Sort options", () => [...valueDirections], valueDirection, value => {
    valueDirection = value;
    bindValueSort();
    loadOptions();
  }, false);
}
bindValueSort();
el("moreOptions").onclick = () => loadOptions(true);
el("resetFilters").onclick = () => {
  active = new URLSearchParams();
  draft = new URLSearchParams();
  closePanels();
  updateDraft();
  el("openDates").focus();
  refreshView();
};
el("applyFilters").onclick = () => {
  active = new URLSearchParams(draft);
  updateDraft();
  closePanels();
  (fieldOpener || el("openDates")).focus({preventScroll: true});
  refreshView();
};
for (const button of sortButtons) button.onclick = () => {
  const key = button.dataset.sort;
  direction = order === key ? -direction : key === "channel" ? 1 : -1;
  order = key;
  overviewPage = 0;
  renderTable();
};
for (const button of viewButtons) button.onclick = () => {
  if (view === button.dataset.view) return;
  if (activityPicker.matches(":popover-open")) activityPicker.hidePopover();
  view = button.dataset.view;
  const viewBasis = document.querySelector(".view-basis");
  viewBasis.hidden = view === "activity";
  if (view === "compare") el("compareCsv").before(viewBasis);
  else el("viewControls").append(viewBasis);
  for (const tab of viewButtons) {
    const selected = tab === button;
    tab.setAttribute("aria-pressed", String(selected));
    el(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  closePanels();
  document.querySelector(".adex-workspace main").scrollTop = 0;
  refreshView();
};
el("compareSearch").oninput = () => { comparePage = 0; renderComparisonTable(); };
el("overviewPrev").onclick = () => { overviewPage--; renderTable(); };
el("overviewNext").onclick = () => { overviewPage++; renderTable(); };
el("comparePrev").onclick = () => { comparePage--; renderComparisonTable(); };
el("compareNext").onclick = () => { comparePage++; renderComparisonTable(); };
for (const button of basisButtons) button.onclick = () => {
  if (button.dataset.basis === basis) return;
  basis = button.dataset.basis;
  const advertiser = basis === "advertiser";
  for (const control of basisButtons) control.setAttribute("aria-pressed", String(control === button));
  el("channelTableLabel").textContent = advertiser ? "Advertiser performance" : "Channel performance";
  el("zoneHeading").textContent = advertiser ? "Advertisers by zone" : "Airtime by zone";
  el("compareHeading").textContent = advertiser ? "Advertiser FCT year on year" : "Channel FCT year on year";
  el("compareSearchLabel").textContent = advertiser ? "Find advertiser" : "Find channel";
  el("compareSearch").placeholder = el("compareSearchLabel").textContent;
  sortButtons.find(control => control.dataset.sort === "channel").textContent = advertiser ? "Advertiser" : "Channel";
  sortButtons.find(control => control.dataset.sort === "clients").textContent = advertiser ? "Channels reached" : "Client count";
  sortButtons.find(control => control.dataset.sort === "missed").textContent = advertiser ? "Top channel" : "Missed clients";
  el("compareSearch").value = "";
  order = "fct_seconds";
  direction = -1;
  closePanels();
  refreshView();
};

const layoutToggle = el("toggleWorkspaceLayout");
function setWorkspaceLayout(compact) {
  closePanels();
  (compact ? el("filterFooter") : filterToolbar).append(el("filterActions"));
  if (compact) {
    el("filterSidebarHeading").append(el("openDates"));
    filterSiteHeader.before(workspaceRail);
  } else {
    filterToolbar.prepend(el("openDates"));
    filterSiteHeader.after(workspaceRail);
  }
  document.body.classList.toggle("compact-layout", compact);
  layoutToggle.setAttribute("aria-pressed", String(compact));
}

layoutToggle.onclick = () => {
  const compact = layoutToggle.getAttribute("aria-pressed") !== "true";
  setWorkspaceLayout(compact);
  try {
    localStorage.setItem(layoutStorageKey, compact ? "compact" : "standard");
  } catch {
    // The layout can still be switched for this page.
  }
  const menu = el("accountMenu");
  menu.open = false;
  menu.querySelector("summary").focus({preventScroll:true});
};
let useCompactLayout = true;
try {
  useCompactLayout = localStorage.getItem(layoutStorageKey) !== "standard";
} catch {
  // Keep the default layout when browser storage is unavailable.
}
setWorkspaceLayout(useCompactLayout);

updateDraft();
report();
setInterval(async () => {
  if (document.hidden || el("advertiserDrill").open || el("compareSettings").open || el("comparePeriodEditor").open ||
      !el("filterValues").hidden || !el("datePanel").hidden) return;
  try {
    const result = await get("/api/revision");
    if (result.revision && result.revision !== revision) {
      months = [];
      refreshView();
    }
  } catch {
    // Keep the last loaded report until the next poll.
  }
}, 30000);
