"use strict";

const el = id => document.getElementById(id);
const fieldButtons = [...document.querySelectorAll("[data-field]")];
const labels = new Map(fieldButtons.map(button => [button.dataset.field, button.textContent]));
const filterRules = new Map(fieldButtons.map(button => [button.dataset.field, {
  aliases: button.dataset.valueAliases ? JSON.parse(button.dataset.valueAliases) : null,
  ignoreCase: button.hasAttribute("data-ignore-case"),
}]));
const number = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 0});
// Round only at display time. Keep small movements distinct from an actual zero.
function wholeMetric(value, unit = "", signed = false) {
  if (value == null || !Number.isFinite(value)) return "\u2014";
  if (value !== 0 && Math.abs(value) < 0.5) {
    const direction = value < 0 ? "\u2193 " : signed ? "\u2191 " : "";
    return direction + "<1" + unit;
  }
  return (signed && value > 0 ? "+" : "") + number.format(value || 0) + unit;
}
const fct = {format: value => wholeMetric(value)};
const share = {format: value => wholeMetric(value == null ? null : 100 * value, "%")};
const signedShare = value => wholeMetric(value == null ? null : 100 * value, "%", true);
const displayMetric = (value, formatter = fct) => value == null ? "—" : value === 0 ? "-" : formatter.format(value);
function channelHue(name) {
  let hash = 0;
  for (const character of name.toLowerCase()) {
    hash = (Math.imul(31, hash) + character.codePointAt(0)) >>> 0;
  }
  return String(38 + hash % 193);
}
const blank = value => value === "" ? "(Blank)" : value;
const accountName = document.querySelector(".account-details strong")?.textContent;
const filterHeader = document.querySelector(".filter-header");
// A new channel assignment must not restore a previously selected, unavailable channel.
const channelScope = JSON.parse(filterHeader.dataset.channelScope);
const filterStorageKey = "adex.filters:" + accountName + (channelScope ? ":" + JSON.stringify(channelScope.sort()) : "");
const defaultChannels = JSON.parse(filterHeader.dataset.defaultChannels);
const filterControls = filterHeader.querySelector(".filter-controls");
const filterSiteHeader = filterHeader.closest(".site-header");
const workspaceRail = document.querySelector(".workspace-rail");
const narrowReport = matchMedia("(max-width:720px)");
// Only choices made in Filters persist across reports. Row clicks belong to a
// history entry, and may temporarily narrow several fields at once.
const manualFilters = readSavedFilters();
let drillFilters = {};
let active, draft;
let reportRequest;
let reportLoadingTimer;
let optionRequest;
let dateRequest;
let hasMoreOptions = false;
let searchTimer;
let revision;
let field;
let fieldOpener;
let channels = [];
let order = "fct_seconds";
let direction = -1;
const sortButtons = [...document.querySelectorAll("[data-sort]")];
let reportMode = "";
let tableKey = "";
const sectionGrants = document.body.hasAttribute("data-sections")
  ? new Set(document.body.dataset.sections.split(" ")) : null;
// Both advertiser views use the same permission and report data.
const reportSection = id => id === "activity/summary" ? "activity" :
  id?.startsWith("predictions/") ? "predictions" : id;
const canView = id => !sectionGrants || sectionGrants.has(reportSection(id));
const previewReports = document.querySelector('[data-view="testing"]')?.dataset.reports?.split(" ").filter(canView) ?? [];
// Each table retains its own query, period rules, drill-downs and CSV export.
const tableGroups = [
  ["Channel Performance", [
    ["overview","Overview"], ["yearly","Yearly"],
    ["scorecard","Channel scorecard","sales-analysis"]
  ],"tables/channel"],
  ["Yearly Zone Performance", [
    ["zones","All metrics"], ["zone-seconds","FCT seconds","zones"],
    ["zone-share","FCT share %","zones"], ["zone-clients","Advertiser count","zones"]
  ],"tables/zones"],
  ["Advertiser Intelligence", [
    ["activity","Channel activity"], ["advertisers","Advertiser comparison","sales-analysis"],
    ["movement","Client movement","sales-growth"],
    ["monthly","Monthly buying patterns","sales-growth"]
  ],"tables/advertiser"],
  ["Agency Intelligence", [
    ["opportunities","Opportunities by zone"],
    ["agencies","Agency ranking","sales-analysis"], ["agency","Agency portfolio","sales-growth"]
  ],"tables/agency"],
  ["Category & Brand Intelligence", [
    ["category","Category opportunities","sales-growth"], ["brand","Brand gaps","sales-growth"]
  ],"tables/category"]
].filter(([, , grant]) => canView(grant));
const tableRoutes = new Map();
// Detail reports keep their own period, filters and export but belong to a main section.
tableRoutes.set("overlap",{parent:"activity",label:"Compare advertisers",report:"sales-growth"});
tableRoutes.set("shortlist",{parent:"opportunities",label:"Agency & zone details",report:"shortlist"});
for (const [group,items] of tableGroups) {
  for (const [key,label,report=key] of items) tableRoutes.set(key,{group,label,report});
}
function allowedView(id, key = "") {
  if (id === "testing") return canView(id) && previewReports.length > 0;
  if (key) {
    const route = tableRoutes.get(key);
    return !!route && (!route.parent || canView(route.parent));
  }
  return id === "data-tables" ? tableGroups.length > 0 : canView(id);
}
const viewButtons = [...document.querySelectorAll("[data-view]")];
for (const button of viewButtons) {
  if (!allowedView(button.dataset.view)) button.hidden = true;
}
const basisButtons = [...document.querySelectorAll("[data-basis]")];
const csvExports = new Map();
const reportDownload = el("reportDownload");
let view = "overview";
let basis = "channel";
const showOverviewRows = progressiveRows(el("leaders"), el("overviewLoaded"));
const showActivityRows = progressiveRows(el("activityRows"), el("activityLoaded"));
let drillRequest;
let drillExport;
const monthFormat = new Intl.DateTimeFormat("en-GB", {month: "short", year: "numeric", timeZone: "UTC"});
let months = [];
let availableDateMonths;
let dateCoverageKey;
let dateCoverageRequest;
let dateCoveragePromise;
let defaultDateLabel;
let reportDates;
let publishedDates = [];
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
  const appRoot = document.body.dataset.appRoot || "";
  const response = await fetch(appRoot + url, {signal});
  if (!adexSession.valid(response)) throw new Error("Session changed.");
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "The request could not be completed.");
  }
  return response.json();
}

function comparisonFields() {
  return ["compare","compare_from","compare_to"];
}
function comparisonKey(params) {
  return comparisonFields().map(key=>params.get(key)).join("|");
}
function comparisonMode() {
  return active.get("compare") || "yoy";
}
function comparisonLabel() {
  const mode = comparisonMode();
  if (mode === "yoy") return "YoY";
  if (mode === "previous" && active.has("from") && active.get("from") === active.get("to")) {
    return {daily:"DoD", weekly:"WoW", monthly:"MoM"}[periodMode(active.get("from"))];
  }
  return "Change";
}
function drawSelections() {
  const chips = [...draft].filter(([key])=>!comparisonFields().includes(key)).map(([field, value]) => {
    const label = labels.get(field) || (field === "from" ? "From" : "To");
    const chip = node("button", label + ": " + blank(value) + " ×");
    chip.onclick = () => {
      if (field === "from" || field === "to") {
        draft.delete("from");
        draft.delete("to");
        comparisonFields().forEach(key=>draft.delete(key));
      } else draft.delete(field, value);
      updateDraft();
      loadOptions();
    };
    return chip;
  });
  el("selections").replaceChildren(...chips);
}

function monthLabel(value) {
  if (periodMode(value) === "weekly") return value.slice(4)+" "+value.slice(0,4);
  if (periodMode(value) === "daily") return dayFormat.format(new Date(value+"T00:00:00Z"));
  return monthFormat.format(new Date(value + "-01T00:00:00Z"));
}

function dateLabel(start, end) {
  if (start && end && start === end) return monthLabel(start);
  if (start && end) return monthLabel(start) + " – " + monthLabel(end);
  if (start) return "From " + monthLabel(start);
  if (end) return "Through " + monthLabel(end);
  return "No months available";
}

function monthBounds(start, end, days) {
  if (!days.length || !start || !end || periodMode(start) !== "monthly") return null;
  const first = days[0], last = days.at(-1);
  const lo = start === first.slice(0,7) ? first : start+"-01";
  const monthEnd = key => new Date(Date.UTC(+key.slice(0,4), +key.slice(5,7), 0)).toISOString().slice(0,10);
  const hi = end === last.slice(0,7) ? last : monthEnd(end);
  return lo.endsWith("-01") && hi === monthEnd(end) ? null : [lo,hi];
}

// Compact the report's actual period labels, including partial months and workbook weeks.
// The full labels (including week boundaries) remain available on the date button.
function compactPeriod(label) {
  const short = label.replace(/ \(.*\)$/, "").replace(/\b0(?=\d [A-Za-z])/g, "");
  const [first, last] = short.split(" – ");
  if (!last || first.slice(-4) !== last.slice(-4)) return short;
  const day = first.match(/^(\d+) (.+)$/);
  if (day && last.endsWith(" " + day[2])) return day[1] + "–" + last;
  return first.slice(0, -5) + " – " + last;
}

// Comparison reports can default to a shorter period than the full library.
function applyReportDates(labels, compare) {
  reportDates = labels?.current ? {
    current: labels.current, prior: compare ? labels.prior : null,
    from: active.get("from"), to: active.get("to"), mode: reportMode, comparison: comparisonKey(active)
  } : undefined;
  updateDateLabel();
}

// Only abbreviate dates already identified by the report's header. Subperiods
// (for example a peak week) and incomplete comparisons keep their own dates.
function periodCaption(label, previous) {
  if (!label) return previous ? "Previous unavailable" : "Current unavailable";
  const full = reportDates?.[previous ? "prior" : "current"];
  return full && label === full ? (previous ? "Previous" : "Current") : compactPeriod(label);
}

function periodBadge(tag, label, previous) {
  const badge = node(tag, periodCaption(label, previous), previous ? "period-prior" : "period-current");
  if (label) badge.title = label;
  return badge;
}

function showScopePeriods(host, current, prior) {
  host.replaceChildren();
  if (prior) host.append(periodBadge("span", prior, true), " vs ");
  host.append(periodBadge("span", current, false));
}

function matchesReportDates(params) {
  return reportDates && reportDates.mode === reportMode && reportDates.comparison === comparisonKey(params) &&
    reportDates.from === params.get("from") && reportDates.to === params.get("to");
}

function updateDateLabel() {
  const start = draft.get("from");
  const end = draft.get("to");
  const selected = Boolean(start || end);
  const bounds = reportMode !== "old" && monthBounds(start,end,publishedDates);
  const label = bounds ? dateLabel(...bounds) : selected ? dateLabel(start, end)
    : availableDateMonths === undefined ? "Loading dates…"
    : availableDateMonths === null ? "Dates unavailable"
    : dateLabel(availableDateMonths[0], availableDateMonths.at(-1));
  const button = el("openDates");
  const display = el("dateLabel");
  const applied = matchesReportDates(draft);
  const current = applied ? reportDates.current :
    reportMode !== "old" && !selected && defaultDateLabel ? defaultDateLabel : label;
  const prior = applied && reportDates.prior;
  button.classList.toggle("has-selection", selected);
  const title = prior ? "Previous · " + prior + "\nCurrent · " + current : current;
  if (button.title === title && display.dataset.mode === reportMode) return;
  display.dataset.mode = reportMode;
  if (prior) {
    const segment = (label, date, role) => {
      const part = node("span", "", "date-" + role);
      part.append(node("small", label), node("b", compactPeriod(date)));
      part.title = label + " · " + date;
      return part;
    };
    display.replaceChildren(segment("Previous", prior, "prior"), segment("Current", current, "current"));
  } else display.textContent = reportMode === "old" ? current : compactPeriod(current);
  button.title = title;
  button.setAttribute("aria-label", "Change dates · " + title.replace("\n", " · "));
}

function dateCoverageParams(filters) {
  if (reportMode !== "old") return new URLSearchParams();
  const params = new URLSearchParams(filters);
  params.delete("from");
  params.delete("to");
  comparisonFields().forEach(key=>params.delete(key));
  params.set("coverage", ["overview", "yearly"].includes(view) ? basis : "channel");
  return params;
}

async function refreshAvailableDates() {
  const params = dateCoverageParams(active);
  const key = params.toString();
  if (key === dateCoverageKey) return;
  dateCoverageKey = key;
  dateCoverageRequest?.abort();
  const request = dateCoverageRequest = new AbortController();
  availableDateMonths = undefined;
  publishedDates = [];
  defaultDateLabel = undefined;
  updateDateLabel();
  try {
    dateCoveragePromise = get("/api/months?" + params, request.signal);
    const result = await dateCoveragePromise;
    if (request !== dateCoverageRequest) return;
    availableDateMonths = result.months;
    // The calendar follows access rules even when a table filters the month list.
    const calendar = Object.keys(result.calendar || {}).sort();
    const coverage = calendar.length ? calendar : reportMode !== "old" ? result.months : [];
    el("dataCoverage").hidden = !coverage.length;
    el("coverageDates").textContent = coverage.length ? compactPeriod(dateLabel(coverage[0], coverage.at(-1))) : "";
    if (reportMode !== "old" && result.months.length) {
      const endMonth = result.months.at(-1);
      const year = endMonth.slice(0,4);
      publishedDates = calendar;
      const days = publishedDates.filter(day => day.startsWith(year));
      defaultDateLabel = days.length ? dateLabel(days[0],days.at(-1))
        : dateLabel(result.months.find(month => month.startsWith(year)),endMonth);
    }
  } catch {
    if (request !== dateCoverageRequest) return;
    availableDateMonths = null;
    el("dataCoverage").hidden = true;
    dateCoverageKey = undefined;
  }
  updateDateLabel();
  window.updateLibraryDates?.();
}

function filterLabel(field, value) {
  const rules = filterRules.get(field);
  if (rules?.aliases) {
    const trimmed = value.trim();
    const key = trimmed.toLowerCase();
    return Object.hasOwn(rules.aliases, key) ? rules.aliases[key] : trimmed;
  }
  return rules?.ignoreCase ? value.trim() : value;
}

function filterValueKey(field, value) {
  return filterRules.get(field)?.ignoreCase ? value.toLowerCase() : value;
}

function defaultFilters() {
  const filters = new URLSearchParams(defaultChannels.map(channel => ["channel", channel]));
  filters.set("inhouse", "#N/A");
  return filters;
}

function selectionKey(params) {
  return JSON.stringify([...params].map(([field, value]) =>
    JSON.stringify([field, filterValueKey(field, value)])).sort());
}

// Rebuilding manual filters can move an edited field to the end of the query.
function matchesReportFilters(serialized) {
  return typeof serialized === "string" && (serialized === active.toString() ||
    selectionKey(new URLSearchParams(serialized)) === selectionKey(active));
}

function readSavedFilters() {
  const parse = value => {
    const params = new URLSearchParams();
    const seen = new Set();
    for (const [field, raw] of new URLSearchParams(typeof value === "string" ? value : "")) {
      if (!labels.has(field) && !["from","to",...comparisonFields()].includes(field)) continue;
      const label = filterLabel(field, raw);
      const key = JSON.stringify([field, filterValueKey(field, label)]);
      if (seen.has(key)) continue;
      seen.add(key);
      params.append(field, label);
    }
    return params;
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem(filterStorageKey));
    if (typeof saved?.active === "string") return {
      active: parse(saved.active), draft: parse(saved.draft ?? saved.active), revisions: saved.revisions ?? {}
    };
  } catch {
    // Browser storage is optional.
  }
  return {active: defaultFilters(), draft: defaultFilters(), revisions: {}};
}

function replaceFilter(params, field, values) {
  params.delete(field);
  for (const value of values) params.append(field, value);
}

function filterRevision(field) {
  return manualFilters.revisions[field] ?? manualFilters.revisions.reset ?? 0;
}

function restoreFilters(state) {
  active = new URLSearchParams(manualFilters.active);
  draft = new URLSearchParams(manualFilters.draft);
  drillFilters = {};
  if (state?.owner !== filterStorageKey) return;
  for (const [field, entry] of Object.entries(state.drillFilters ?? {})) {
    // An explicit edit or reset supersedes an older drill on this field.
    if (!labels.has(field) || entry.revision !== filterRevision(field)) continue;
    drillFilters[field] = entry;
    replaceFilter(active, field, entry.values);
    replaceFilter(draft, field, entry.draft ?? entry.values);
  }
}

function rememberManualField(field, values) {
  manualFilters.revisions[field] = Date.now();
  delete drillFilters[field];
  replaceFilter(manualFilters.active, field, values);
  replaceFilter(manualFilters.draft, field, values);
}

function clearReportFilter(field) {
  if (drillFilters[field]) delete drillFilters[field];
  else rememberManualField(field, []);
  restoreFilters(reportState());
  updateDraft();
  refreshView();
}

function hasCustomFilterSelection() {
  const baseline = selectionKey(defaultFilters());
  return selectionKey(active) !== baseline || selectionKey(draft) !== baseline;
}

function updateFilterReset() {
  el("resetFilters").hidden = !hasCustomFilterSelection() &&
    !(view === "activity" && (activityStatus !== "all" || activityYear));
}

function updateDraft() {
  if (!el("filterValues").hidden) updateFieldSelection();
  const savedDraft = new URLSearchParams(draft);
  for (const [field, entry] of Object.entries(drillFilters)) {
    entry.draft = draft.getAll(field);
    replaceFilter(savedDraft, field, manualFilters.draft.getAll(field));
  }
  manualFilters.draft = savedDraft;
  const state = history.state;
  if (state?.owner === filterStorageKey) {
    history.replaceState({...state, ...reportState(), ui:state.ui && matchesReportFilters(state.active) ? state.ui : null}, "");
  }
  drawSelections();
  updateDateLabel();
  const changed = selectionKey(draft) !== selectionKey(active);
  el("applyFilters").classList.toggle("pending", changed);
  updateFilterReset();
  try {
    const saved = manualFilters;
    const baseline = selectionKey(defaultFilters());
    if (Object.keys(saved.revisions).length || selectionKey(saved.active) !== baseline || selectionKey(saved.draft) !== baseline) {
      sessionStorage.setItem(filterStorageKey, JSON.stringify({
        active: saved.active.toString(), draft: saved.draft.toString(), revisions: saved.revisions
      }));
    } else {
      sessionStorage.removeItem(filterStorageKey);
    }
  } catch {
    // Filters remain usable when browser storage is unavailable.
  }
  for (const button of fieldButtons) {
    const count = draft.getAll(button.dataset.field).length;
    const label = labels.get(button.dataset.field);
    button.textContent = count ? `${label} · ${count}` : button.dataset.field === "channel" ? "All channels" : label;
    button.classList.toggle("has-selection", count > 0);
  }
}

function updateFieldSelection() {
  const count = draft.getAll(field).length;
  const clear = el("clearField");
  clear.disabled = !count;
  clear.querySelector("b").hidden = !count;
  clear.querySelector("b").textContent = count;
  clear.setAttribute("aria-label", count ? "Clear selection (" + count + ")" : "Clear selection");
}

function beginOptionSearch() {
  clearTimeout(searchTimer);
  optionRequest?.abort();
  hasMoreOptions = false;
  el("retryOptions").hidden = true;
  // Keep the list in place during typing, but prevent clicks on old results.
  el("options").inert = true;
}

async function loadOptions(append = false) {
  if (el("filterValues").hidden || (append && optionRequest)) return;
  if (!append) beginOptionSearch();
  optionRequest = new AbortController();
  const current = optionRequest;
  const list = el("options");
  // Keep the count steady during automatic prefetch. Only explicit requests need a spinner.
  if (!append || !el("retryOptions").hidden) {
    el("optionStatus").textContent = "Loading values…";
    el("optionStatus").classList.add("loading-inline");
  }
  hasMoreOptions = false;
  el("retryOptions").hidden = true;
  const selectedField = field;
  const params = new URLSearchParams(draft);
  params.set("q", el("findValue").value);
  params.set("offset", append ? list.childElementCount : 0);
  params.set("sort", valueSort.dataset.order);
  try {
    const result = await get("/api/options/" + selectedField + "?" + params, current.signal);
    if (current !== optionRequest || current.signal.aborted) return;
    const selected = new Set(draft.getAll(selectedField).map(value => filterValueKey(selectedField, value)));
    const options = result.values.map(value => {
      const label = node("label", "");
      const box = node("input", "");
      const key = filterValueKey(selectedField, value);
      box.type = "checkbox";
      box.checked = selected.has(key);
      box.onchange = () => {
        const currentValues = draft.getAll(selectedField);
        if (box.checked && currentValues.length >= 300) {
          box.checked = false;
          el("optionStatus").textContent = "Choose up to 300 values for this field.";
          return;
        }
        if (box.checked) draft.append(selectedField, value);
        else {
          const savedValue = currentValues.find(item => filterValueKey(selectedField, item) === key);
          if (savedValue !== undefined) draft.delete(selectedField, savedValue);
        }
        updateDraft();
      };
      label.append(box, node("span", blank(value)));
      return label;
    });
    if (append) list.append(...options);
    else {
      list.replaceChildren(...options);
      list.scrollTop = 0;
    }
    const count = list.childElementCount;
    hasMoreOptions = result.more && options.length > 0;
    el("optionStatus").textContent = !count ? "No matching values" :
      number.format(count) + (hasMoreOptions ? "+ values" : count === 1 ? " value" : " values");
  } catch (error) {
    if (current.signal.aborted || current !== optionRequest) return;
    if (!append) list.replaceChildren();
    el("optionStatus").textContent = error.message;
    el("retryOptions").hidden = false;
  } finally {
    if (current === optionRequest) {
      optionRequest = null;
      if (!current.signal.aborted) list.inert = false;
      el("optionStatus").classList.remove("loading-inline");
    }
  }
}

function sortOverviewRows(items, order, direction) {
  const advertiser = basis === "advertiser";
  const name = row => advertiser ? row.advertiser : row.channel;
  const key = advertiser ? ({channel:"advertiser", clients:"channels_reached", missed:"top_channel"}[order] || order) : order;
  const rows = [...items];
  rows.sort((a, b) => {
    if (typeof a[key] === "string") return direction * a[key].localeCompare(b[key]) || name(a).localeCompare(name(b));
    if (key === "fct_growth") return sortMetric(a[key], b[key], direction) || name(a).localeCompare(name(b));
    return direction * ((a[key] ?? -1) - (b[key] ?? -1)) || name(a).localeCompare(name(b));
  });
  return rows;
}

function bindReportScroll(tools, section, getRegions) {
  const track = tools.querySelector(".report-scroll-track");
  const mirroredPositions = new WeakMap();

  function sync(source, fromResize = false) {
    if (tools.hidden) return;
    const mirrored = mirroredPositions.get(source);
    mirroredPositions.delete(source);
    if (!fromResize && source.scrollLeft === mirrored) return;
    const range = source.scrollWidth - source.clientWidth;
    const position = range ? source.scrollLeft / range : 0;
    for (const region of [track, ...getRegions()]) {
      if (region === source) continue;
      const left = Math.round(position * (region.scrollWidth - region.clientWidth));
      if (Math.abs(region.scrollLeft - left) > 1) {
        region.scrollLeft = left;
        mirroredPositions.set(region, region.scrollLeft);
      }
    }
  }

  function update() {
    const region = getRegions()[0];
    const overflow = region?.clientWidth ? region.scrollWidth - region.clientWidth : 0;
    tools.hidden = overflow <= 1;
    if (overflow > 1) {
      track.firstElementChild.style.width = `${track.clientWidth + overflow}px`;
      sync(region, true);
    }
  }

  track.addEventListener("scroll", () => sync(track), {passive: true});
  const observer = new ResizeObserver(update);
  observer.observe(section);
  for (const region of getRegions()) observer.observe(region);
  return {sync, update};
}

function progressiveRows(body, status) {
  const scroller = body.closest(".table-scroll");
  let batchSize = 75;
  let rows = [];
  let renderRow;
  let shown = 0;
  let markers = [];
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting && markers.includes(entry.target))) appendBatch();
  });

  function appendBatch(size = batchSize) {
    observer.disconnect();
    const batch = rows.slice(shown, shown + size).map(renderRow);
    body.append(...batch);
    shown += batch.length;
    status.textContent = `${number.format(shown)} of ${number.format(rows.length)} rows shown`;
    markers = shown < rows.length ? [batch.at(-Math.min(8, Math.ceil(batchSize / 4))), batch.at(-1)].filter(Boolean) : [];
    for (const marker of markers) observer.observe(marker);
  }

  return (nextRows, nextRenderer, colspan, emptyMessage = "", keepPosition = false, restoreCount = 0) => {
    observer.disconnect();
    markers = [];
    batchSize = Math.max(12, Math.min(75, Math.floor(12000 / (colspan || 1))));
    const scrollTop = keepPosition ? scroller.scrollTop : 0;
    const initialBatch = keepPosition ? Math.max(batchSize, shown) : Math.max(batchSize, restoreCount);
    rows = nextRows;
    renderRow = nextRenderer;
    shown = 0;
    body.replaceChildren();
    status.textContent = "";
    if (rows.length) appendBatch(initialBatch);
    else if (emptyMessage) tableMessage(body, colspan, emptyMessage);
    scroller.scrollTop = scrollTop;
  };
}

function renderTable() {
  const rows = sortOverviewRows(channels, order, direction);
  const advertiser = basis === "advertiser";
  setReportDownload("overview", rows.length > 0);
  el("overviewTableDownload").disabled = !rows.length;
  showOverviewRows(rows, item => overviewRow(item), 5, `No ${advertiser ? "advertisers" : "channels"} in this selection.`);
  updateOverviewHead(sortButtons, order, direction);
}

function overviewRow(item, year) {
  const advertiser = basis === "advertiser";
  const row = node("tr", "");
  const heading = node("th", advertiser ? "" : item.channel, advertiser ? "" : "channel-name");
  heading.scope = "row";
  const last = node("td", advertiser ? item.top_channel : "", advertiser ? "channel-name" : "number");
  if (advertiser) {
    const button = node("button", item.advertiser, "drill-link");
    button.onclick = () => openDrill(item.advertiser, "client", item.key, {year});
    heading.append(button);
  } else {
    last.append(clientCount(item, "missed", year));
  }
  const count = node("td", advertiser ? displayMetric(item.channels_reached, number) : "", "number");
  if (!advertiser) count.append(clientCount(item, "active", year));
  row.append(heading, node("td", displayMetric(item.fct_seconds), "number"),
    node("td", displayMetric(item.fct_share === null ? null : item.fct_share / 100, share), "number share"),
    count, last);
  if(item.fct_share!=null)row.querySelector(".share").style.setProperty("--fct-share",item.fct_share+"%");
  if(!advertiser && item.channel==="India TV")row.classList.add("india-channel");
  return row;
}

function updateOverviewHead(buttons, order, direction) {
  const advertiser = basis === "advertiser";
  const labels = {channel: advertiser ? "Advertiser" : "Channel", clients: advertiser ? "Channels reached" : "Client count",
    missed: advertiser ? "Top channel" : "Missed clients"};
  for (const button of buttons) {
    if (labels[button.dataset.sort]) button.textContent = labels[button.dataset.sort];
    const header = button.closest("th");
    if (button.dataset.sort === order) header.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
    else header.removeAttribute("aria-sort");
  }
}

function beginReport(message) {
  reportRequest?.abort();
  setReportDownload(view, false);
  clearTimeout(reportLoadingTimer);
  document.querySelector("main").setAttribute("aria-busy", "true");
  el("reportLoadingLabel").textContent = message;
  if (el("reportLoading").hidden) {
    // Show the first load immediately. Skip the overlay for fast, subsequent updates.
    reportLoadingTimer = setTimeout(() => { el("reportLoading").hidden = false; }, 130);
  }
  return reportRequest = new AbortController();
}

function finishReport(current) {
  if (current !== reportRequest) return;
  clearTimeout(reportLoadingTimer);
  el("reportLoading").hidden = true;
  document.querySelector("main").removeAttribute("aria-busy");
}

async function report() {
  const current = beginReport("Loading Overview…");
  channels = [];
  el("overviewTableDownload").disabled = true;
  showOverviewRows([]);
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
      showOverviewRows([], null, 5, error.message);
    }
  } finally {
    finishReport(current);
  }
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

function refreshView() {
  // Keep the comparison visible between tabs until the next report resolves.
  // Legacy tables own their date coverage and may not supply comparison labels.
  if (reportMode === "old" || !matchesReportDates(active)) reportDates = undefined;
  updateDateLabel();
  refreshAvailableDates();
  window.refreshLibrary?.();
  if (view === "data-tables") {
    reportRequest?.abort();
    finishReport(reportRequest);
    reportRequest = undefined;
    return;
  }
  if (window.adexBriefing && reportMode !== "old") return window.adexBriefing();
  if (view === "zones") zonesReport();
  else if (view === "yearly") loadYearlyOverview();
  else if (view === "activity") loadActivity();
  else if (view === "opportunities" || view === "shortlist") loadOpportunities();
  else if (view === "sales-analysis") loadSalesAnalysis();
  else if (view === "sales-growth") loadGrowthReport();
  else report();
}

function downloadCsv(filename, headings, rows) {
  const escape = value => {
    let text = String(value ?? "");
    // Keep signed numeric percentages usable in spreadsheets. Escape formula-like text.
    if (typeof value === "string" && /^\s*[=+@-]/.test(text) && !/^[+-]\d+(?:\.\d+)?%$/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const lines = ["\ufeff", headings.map(escape).join(",")];
  for (const row of rows) lines.push("\r\n", row.map(escape).join(","));
  const url = URL.createObjectURL(new Blob(lines, {type: "text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setReportDownload(report, available) {
  if (view !== report) return;
  reportDownload.disabled = !available;
  reportDownload.title = available ? "Download CSV" : "No results to download";
}

let pendingCsvDownload;
function confirmCsvDownload(reportName, download) {
  pendingCsvDownload = download;
  el("csvDownloadDescription").textContent = `Download the results shown in ${reportName} as a CSV file?`;
  el("csvDownloadDialog").showModal();
}

reportDownload.onclick = () => {
  const download = csvExports.get(view);
  if (!download) return;
  confirmCsvDownload(tableRoutes.get(tableKey)?.label || "Overview", download);
};
el("csvDownloadDialog").addEventListener("close", event => {
  if (!event.currentTarget.open) pendingCsvDownload = undefined;
});
el("csvDownloadForm").onsubmit = event => {
  if (event.submitter?.value !== "yes") return;
  event.preventDefault();
  const download = pendingCsvDownload;
  el("csvDownloadDialog").close();
  download?.();
};

csvExports.set("overview", () => {
  downloadCsv(basis === "advertiser" ? "Adex Advertiser Overview.csv" : "Adex Channel Overview.csv",
    overviewCsvHeadings(), sortOverviewRows(channels, order, direction).map(overviewCsvRow));
});

function overviewCsvHeadings() {
  return basis === "advertiser" ? ["Advertiser", "FCT seconds", "FCT share (%)", "Channels reached", "Top channel"]
    : ["Channel", "FCT seconds", "FCT share (%)", "Client count", "Missed clients"];
}

function overviewCsvRow(row) {
  return basis === "advertiser" ? [row.advertiser, row.fct_seconds, row.fct_share, row.channels_reached, row.top_channel]
    : [row.channel, row.fct_seconds, row.fct_share, row.clients, row.missed];
}

function clientCount(item, status, year) {
  const missed = status === "missed";
  const count = missed ? item.missed : item.clients;
  if (!count || !allowedView(null,"activity")) return node("span", displayMetric(count, number));
  const label = missed ? "Missed clients" : "Active clients";
  const button = node("button", number.format(count), "drill-link");
  button.type = "button";
  button.setAttribute("aria-label", `View ${label.toLowerCase()} for ${item.channel}`);
  button.onclick = () => {
    activityYear = year;
    activityReference = item.channel;
    activitySort = null;
    setActivityStatus(status);
    openTable("activity");
  };
  return button;
}

let activityYear;
let activityColumns = [];
let activityColumnTones = new Map();
let activityReference;
let activityScopeChannels = [];
let activityDragSource;
let activitySort = null;
let activityRows = [];
let activityScope;
let activityOrder;
const activityStatuses = new Map([["all", "All clients"], ["active", "Active clients"], ["missed", "Missed clients"]]);
let activityStatus = "all";
const activityRegion = el("activityRegion");
const activityScroll = bindReportScroll(el("activityScrollTools"), el("activityView"), () => [activityRegion]);
activityRegion.addEventListener("scroll", () => activityScroll.sync(activityRegion), {passive: true});
const activityPicker = node("div", "", "filter-panel activity-picker");
activityPicker.id = "activityPicker";
activityPicker.setAttribute("popover", "auto");
activityPicker.setAttribute("role", "group");
document.body.append(activityPicker);
let activityPickerAnchor;

function setActivityStatus(status) {
  activityStatus = status;
  const button = el("activityStatusFilter");
  button.textContent = activityStatuses.get(status);
  button.setAttribute("aria-label", `Client status: ${button.textContent}`);
  bindActivityStatus();
  updateFilterReset();
}

function bindPicker(button, label, render) {
  button.type = "button";
  button.setAttribute("aria-controls", activityPicker.id);
  button.setAttribute("aria-expanded", "false");
  button.popoverTargetElement = activityPicker;
  button.onclick = event => {
    event.preventDefault();
    if (activityPicker.matches(":popover-open")) {
      activityPicker.hidePopover();
      if (activityPickerAnchor === button) return;
    }
    activityPickerAnchor = button;
    const matrix = button.classList.contains("agency-find");
    activityPicker.classList.toggle("peer-menu", matrix || button.classList.contains("peer-picker"));
    activityPicker.classList.toggle("matrix-menu", matrix);
    (button.closest("dialog") || document.body).append(activityPicker);
    activityPicker.setAttribute("aria-label", label);
    const onOpen = render(activityPicker);
    activityPicker.showPopover();
    placeSinglePicker();
    button.setAttribute("aria-expanded", "true");
    onOpen();
  };
}

function bindSinglePicker(button, label, getOptions, selected, onSelect, searchLabel = "Find channel") {
  bindPicker(button, label, () => {
    const peer = button.classList.contains("peer-picker");
    const search = node("input", "");
    search.type = "search";
    search.placeholder = searchLabel;
    search.setAttribute("aria-label", searchLabel);
    const list = node("div", "", "activity-picker-list");
    const options = getOptions();
    function renderOptions() {
      const query = search.value.trim().toLowerCase();
      const matches = options.filter(([, name]) => name.toLowerCase().includes(query));
      list.replaceChildren();
      let group;
      for (const [key, name, section] of matches) {
        if (section && group !== section) {
          group = section;
          list.append(node("div", group, "picker-group"));
        }
        const option = node("button", name, "activity-picker-option");
        option.type = "button";
        option.setAttribute("aria-pressed", String(key === selected));
        option.onclick = () => {
          activityPicker.hidePopover();
          button.focus({preventScroll:true});
          if (key !== selected) onSelect(key);
        };
        list.append(option);
      }
      list.scrollTop = 0;
      if (!matches.length) list.append(node("p", "No matches.", "table-note"));
      // Keep the search field still when a shorter result list could fit on the other side.
      if (!peer && activityPicker.matches(":popover-open")) placeSinglePicker();
    }
    search.oninput = renderOptions;
    if (peer) search.onkeydown = event => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        list.querySelector("button")?.click();
      }
    };
    activityPicker.replaceChildren(...(searchLabel ? [search, list] : [list]));
    renderOptions();
    activityPicker.style.width = `min(${peer ? 276 : searchLabel ? 320 : 220}px, calc(100vw - 16px))`;
    return () => {
      const activeOption = list.querySelector('[aria-pressed="true"]');
      if (peer && activeOption) {
        const top = activeOption.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (top + activeOption.offsetHeight > list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
      }
      if (peer && matchMedia("(pointer: coarse)").matches) return;
      (searchLabel ? search : activeOption)?.focus({preventScroll: true});
    };
  });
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
  const avoidNavigation = !activityPickerAnchor.closest("dialog") && !filterSiteHeader.contains(activityPickerAnchor);
  const navigationBottom = filterSiteHeader.getBoundingClientRect().bottom;
  const safeTop = avoidNavigation ? Math.max(8, navigationBottom + 8) : 8;
  if (activityPicker.classList.contains("peer-menu") && anchor.bottom < safeTop) {
    activityPicker.hidePopover();
    return;
  }
  activityPicker.style.maxHeight = `${window.innerHeight - 16}px`;
  const belowTop = Math.max(anchor.bottom + 6, safeTop);
  const belowSpace = window.innerHeight - 8 - belowTop;
  const aboveBottom = anchor.top - 6;
  const aboveSpace = aboveBottom - safeTop;
  const below = belowSpace >= activityPicker.offsetHeight || belowSpace >= aboveSpace;
  activityPicker.style.maxHeight = `${Math.max(0, below ? belowSpace : aboveSpace)}px`;
  const left = activityPicker.classList.contains("matrix-menu") ? anchor.right - activityPicker.offsetWidth : anchor.left;
  activityPicker.style.left = `${popupLeft(activityPicker, left)}px`;
  activityPicker.style.top = `${below ? belowTop : aboveBottom - activityPicker.offsetHeight}px`;
}

activityPicker.addEventListener("beforetoggle", event => {
  if (event.newState === "closed") activityPickerAnchor?.setAttribute("aria-expanded", "false");
});
activityPicker.addEventListener("toggle", event => {
  // Release the option callbacks and their report data after focus has returned.
  if (event.newState === "closed" && !activityPicker.matches(":popover-open")) {
    activityPicker.replaceChildren();
    activityPickerAnchor = null;
  }
});
activityPicker.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    activityPicker.hidePopover();
    activityPickerAnchor?.focus({preventScroll:true});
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
  const sort = activitySort || {channel: activityStatus === "active" ? activityReference : null, direction: -1};
  const value = item => sort.channel ? activitySeconds(item, sort.channel) : item.total;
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
    const index = channel ? activityColumns.indexOf(channel) + 1 : 0;
    renderActivity();
    el("activityHead").querySelectorAll(".activity-sort")[index]?.focus({preventScroll: true});
  };
  return button;
}

function moveActivityColumn(from, to) {
  activityColumns.splice(to, 0, ...activityColumns.splice(from, 1));
  renderActivity(true);
  el("activityHead").querySelectorAll(".activity-sort")[to + 1].focus();
}

function renderActivity(keepPosition = false) {
  if (activityPicker.matches(":popover-open")) activityPicker.hidePopover();
  activityRegion.firstElementChild.style.setProperty("--column-count", activityColumns.length);
  const head = node("tr", "");
  const advertiser = node("th", "");
  advertiser.append(activitySortButton(advertiser));
  head.append(advertiser);
  activityColumns.forEach((channel, index) => {
    const cell = node("th", "", "number");
    cell.classList.add("channel-name");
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
  renderActivityRows(keepPosition);
  activityScroll.update();
}

function renderActivityRows(keepPosition) {
  showActivityRows(orderedActivityRows(), item => {
    const row = node("tr", "");
    const name = node("th", item.name);
    name.scope = "row";
    row.append(name);
    for (const channel of activityColumns) {
      const seconds = activitySeconds(item, channel);
      row.append(node("td", displayMetric(seconds), "number"));
    }
    return row;
  }, activityColumns.length + 1, el("activityMessage").textContent || "No matching advertisers.", keepPosition);
  setReportDownload("activity", activityRows.length > 0);
}

async function loadActivity() {
  const current = beginReport("Loading Advertisers…");
  try {
    const params = new URLSearchParams(active);
    if (activityYear) params.set("report_year", activityYear);
    const yearFilter = el("activityYearFilter");
    yearFilter.hidden = !activityYear;
    yearFilter.textContent = activityYear ? `${activityYear} ×` : "";
    yearFilter.setAttribute("aria-label", `Clear ${activityYear} drill-down year`);
    const key = params.toString();
    if (activityScope?.key !== key || activityScope.revision !== revision) {
      el("activityMessage").textContent = "Loading client activity…";
      el("activityReference").hidden = true;
      showActivityRows([]);
      activityRegion.setAttribute("aria-busy", "true");
      const scope = await get("/api/channel-clients?" + key, current.signal);
      if (current !== reportRequest || view !== "activity") return;
      activityScope = {...scope, key};
      revision = scope.revision;
    }
    const selected = [...new Set(active.getAll("channel").map(channel => channel.trim()).filter(Boolean))];
    const columns = selected.length ? selected : activityScope.channels;
    activityColumnTones = new Map(columns.map((channel, index) => [channel, index % 5]));
    activityScopeChannels = columns;
    activityColumns = activityColumns.filter(channel => activityColumnTones.has(channel));
    const existing = new Set(activityColumns);
    activityColumns.push(...columns.filter(channel => !existing.has(channel)));
    if (activitySort?.channel && !activityColumnTones.has(activitySort.channel)) activitySort = null;
    if (!activityColumnTones.has(activityReference)) activityReference = columns.length === 1 ? columns[0] : undefined;
    filterActivityRows();
    renderActivity();
  } catch (error) {
    if (!current.signal.aborted && view === "activity") {
      el("activityMessage").textContent = error.message;
      showActivityRows([], null, 1, error.message);
      el("activityHead").replaceChildren();
      activityRegion.firstElementChild.style.removeProperty("--column-count");
      activityScroll.update();
    }
  } finally {
    if (current === reportRequest) activityRegion.removeAttribute("aria-busy");
    finishReport(current);
  }
}

function filterActivityRows() {
  const showAll = activityStatus === "all";
  const needsReference = !showAll && !activityReference;
  const button = el("activityReference");
  button.hidden = showAll || !activityScopeChannels.length;
  button.textContent = activityReference || "Reference channel";
  button.setAttribute("aria-label", activityReference ? `Reference channel: ${activityReference}` : "Choose reference channel");
  bindSinglePicker(button, "Reference channel", () => activityScopeChannels.map(channel => [channel, channel]), activityReference, value => {
    activityReference = value;
    filterActivityRows();
    renderActivityRows();
  });
  activityRows = showAll ? activityScope.clients : needsReference ? [] : activityScope.clients.filter(item =>
    Object.hasOwn(item.by_channel, activityReference) === (activityStatus === "active"));
  activityOrder = null;
  el("activityMessage").textContent = !activityScopeChannels.length ? "No channels match the applied filters."
    : needsReference ? "Choose a reference channel to see these clients." : "";
}

function bindActivityStatus() {
  bindSinglePicker(el("activityStatusFilter"), "Client status", () => [...activityStatuses], activityStatus, value => {
    setActivityStatus(value);
    loadActivity();
  }, false);
}
bindActivityStatus();
csvExports.set("activity", () => {
  function* rows() {
    for (const item of orderedActivityRows()) yield [item.name, ...activityColumns.map(channel => activitySeconds(item, channel))];
  }
  downloadCsv("Adex Client Activity.csv", ["Advertiser", ...activityColumns], rows());
});

el("activityYearFilter").onclick = () => {
  activityYear = undefined;
  updateFilterReset();
  loadActivity();
};

async function openDrill(title, field, value, {year, channel} = {}) {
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
  el("drillTitle").textContent = year ? `${title} · ${year}` : title;
  el("drillHead").replaceChildren(head);
  el("drillRows").replaceChildren();
  el("drillStatus").textContent = "Loading…";
  el("drillStatus").classList.add("loading-inline");
  el("drillCsv").disabled = true;
  drillExport = null;
  if (!el("advertiserDrill").open) el("advertiserDrill").showModal();
  const params = new URLSearchParams(active);
  params.set(field, value);
  if (year) params.set("report_year", year);
  if (channel) params.set("channel", channel);
  try {
    const endpoint = forZone ? "/api/zone-advertisers?" : "/api/advertiser-channels?";
    const data = await get(endpoint + params, current.signal);
    if (current !== drillRequest || !el("advertiserDrill").open) return;
    const entries = forZone ? data.advertisers : data.channels;
    el("drillRows").replaceChildren(...entries.map(item => {
      const row = node("tr", "");
      row.append(node("td", item.name, forZone ? "" : "channel-name"), node("td", displayMetric(item.seconds), "number"),
        node("td", displayMetric(item.share, share), "number"));
      if (forZone) row.append(node("td", displayMetric(item.channels, number), "number"));
      return row;
    }));
    el("drillStatus").textContent = forZone && entries.length < data.count
      ? `Top ${number.format(entries.length)} of ${number.format(data.count)} advertisers` : "";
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
  const data = drillExport;
  if (data) confirmCsvDownload(el("drillTitle").textContent, () => downloadCsv(data.name, data.headings, data.rows));
};

function closePanels(restoreFocus = false) {
  clearTimeout(searchTimer);
  optionRequest?.abort();
  hasMoreOptions = false;
  el("options").replaceChildren();
  dateRequest?.abort();
  el("filterValues").hidden = el("datePanel").hidden = true;
  el("openDates").setAttribute("aria-expanded", "false");
  for (const button of fieldButtons) button.setAttribute("aria-expanded", "false");
  if (restoreFocus) fieldOpener?.focus();
}

function placePanel(panel, anchor) {
  const rect = anchor.getBoundingClientRect();
  panel.style.insetInlineStart = popupLeft(panel, rect.left) + "px";
  // Leave space for the value list on short screens, even for the last filter.
  const limit = panel.id === "filterValues" ? Math.max(8, innerHeight - 540) : innerHeight;
  const top = panel.id === "datePanel"
    ? Math.min(Math.max(rect.bottom,filterSiteHeader.getBoundingClientRect().bottom)+5,innerHeight*.4)
    : Math.min(rect.bottom + 5, innerHeight * .35, limit);
  panel.style.insetBlockStart = top + "px";
  panel.style.maxHeight = (innerHeight - top - 10) + "px";
}

function revealFilterPanel(panel) {
  placePanel(panel, fieldOpener);
  if (narrowReport.matches && panel.id !== "datePanel") panel.scrollIntoView({block: "nearest"});
}

let dateMode = "monthly";
let availableDays = [];
const reportingWeeks = new Map();
const dayFormat = new Intl.DateTimeFormat("en-GB", {day:"numeric", month:"short", year:"numeric", timeZone:"UTC"});
const calendarModes = el("dateModes");
let compareMode = "yoy", dateStep = "current", yearPicker = false;
let ranges = {};
const isComparisonReport = () => calendarModes && reportMode !== "old";
function saveRange() {
  if (dateStep !== "compare") ranges[dateStep] = [rangeStart, rangeEnd || rangeStart];
}
function currentBounds() {
  if (ranges.current[0]) return ranges.current;
  const keys = dateKeys(), end = keys.at(-1);
  return [keys.find(k=>k.startsWith(end?.slice(0,4))), end];
}
function rangeText([a,b]) {
  if (!a || !b) return "Choose dates";
  const bounds = monthBounds(a,b,availableDays);
  if (dateMode === "weekly") {
    const codes = a===b ? monthLabel(a) : compactPeriod(dateLabel(a,b));
    const first = reportingWeeks.get(a)?.[0], last = reportingWeeks.get(b)?.at(-1);
    return first && last ? codes+" · "+compactPeriod(dateLabel(first,last)) : codes;
  }
  return compactPeriod(dateLabel(...(bounds || [a,b])));
}
function changeDateStep(step) {
  saveRange();
  if (dateStep==="prior" && rangeStart) compareMode="custom";
  dateStep = step;
  const panel = el("datePanel");
  if (step === "compare") {
    paintComparison();
  } else {
    const [a,b] = ranges[step];
    showRange(a,b);
    if (step === "prior" && !a && !yearPicker) {
      const [,prev] = previousRange(dateKeys(), ...currentBounds());
      const anchor = prev && dateKeys().includes(prev) ? prev : currentBounds()[1];
      calendarYear = anchor.slice(0,dateMode === "daily" ? 7 : 4);
      paintDates();
    }
    revealSelectedWeeks();
  }
  panel.scrollTop = 0;
  el("dateSteps").focus({preventScroll:true});
}
function previousRange(keys, start, end) {
  if (dateMode === "daily") {
    const first = Date.parse(start), day = 86400000;
    const iso = ms=>new Date(ms).toISOString().slice(0,10);
    return [iso(first - (Date.parse(end)-first) - day), iso(first-day)];
  }
  if (dateMode === "monthly") {
    const first = new Date(start+"-01T00:00:00Z");
    const month = key=>12*Number(key.slice(0,4))+Number(key.slice(5));
    const offset = n=>new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()-n,1)).toISOString().slice(0,7);
    return [offset(month(end)-month(start)+1),offset(1)];
  }
  const first = keys.indexOf(start);
  const length = keys.indexOf(end) - first + 1;
  return [keys[first-length], keys[first-1]];
}
// Use the same bounds as the server for partial months and reporting weeks.
function lastYearText(keys, start, end) {
  const prior = k=>String(+k.slice(0,4)-1)+k.slice(4);
  const a = prior(start), b = prior(end);
  if (!keys.includes(a) || !keys.includes(b)) return "";
  if (dateMode === "daily") {
    for (let year=+start.slice(0,4); year<=+end.slice(0,4); year++) {
      const leap = year+"-02-29";
      if (start<=leap && leap<=end && new Date(leap+"T00:00:00Z").getUTCMonth()===1) return "";
    }
  } else if (dateMode === "weekly") {
    const weekday = d=>new Date(d+"T00:00:00Z").getUTCDay();
    const dates = [];
    for (const key of keys.filter(k=>k>=start && k<=end)) {
      const old = new Map((reportingWeeks.get(prior(key))||[]).map(day=>[weekday(day),day]));
      for (const day of reportingWeeks.get(key)) {
        const match = old.get(weekday(day));
        if (!match) return "";
        dates.push(match);
      }
    }
    dates.sort();
    return compactPeriod(dateLabel(a,b))+" · "+compactPeriod(dateLabel(dates[0],dates.at(-1)));
  } else {
    const [lo,hi] = monthBounds(start,end,availableDays) || [start+"-01",null];
    const first = prior(lo), last = hi && prior(hi).replace(/-02-29$/, "-02-28");
    if (first<availableDays[0]) return "";
    if (hi) return compactPeriod(dateLabel(first,last));
  }
  return rangeText([a,b]);
}
function dateStage() {
  const compare = dateStep === "compare", current = dateStep === "current";
  const panel = el("datePanel");
  panel.dataset.step = dateStep;
  el("currentStep").setAttribute("aria-current",current?"step":"false");
  el("compareStep").setAttribute("aria-current",current?"false":"step");
  el("compareStep").hidden = !isComparisonReport();
  el("compareSettings").hidden = current;
  el("compareModes").hidden = !compare;
  if (!current) el("chosenCurrent").textContent = rangeText(currentBounds());
  calendarModes.hidden = !current;
  panel.querySelector(".date-layout").hidden = compare;
  el("dateHint").hidden = compare;
  el("dateSummary").hidden = compare;
  el("clearDates").hidden = !current;
  el("backDates").hidden = current;
  el("doneDates").textContent = current && isComparisonReport() ? "Next · Compare →" : "Apply";
  el("dateComparison").replaceChildren();
}
function paintComparison() {
  dateStage();
  const keys = dateKeys(), [start,end] = currentBounds();
  const options = el("compareModes");
  options.replaceChildren();
  const [a,b] = previousRange(keys,start,end);
  const previous = keys.includes(a) && keys.includes(b) ? rangeText([a,b]) : "";
  const lastYear = lastYearText(keys,start,end);
  const unit = {daily:"day",weekly:"week",monthly:"month"}[dateMode];
  const n = dateMode==="daily" ? 1+(Date.parse(end)-Date.parse(start))/86400000 :
    keys.indexOf(end)-keys.indexOf(start)+1;
  const choices = [
    ["yoy","Same period last year",lastYear],
    ["previous",n===1 ? "Previous "+unit : "Previous "+n+" "+unit+"s",previous]
  ];
  // Day shortcuts are ordinary custom comparisons once applied.
  if (dateMode==="daily") {
    const iso = d=>d.toISOString().slice(0,10);
    const move = (key,months,days)=>{
      const d = new Date(key+"T00:00:00Z");
      d.setUTCMonth(d.getUTCMonth()-months);
      d.setUTCDate(d.getUTCDate()-days);
      return d;
    };
    for (const [label,m,d] of [["Same dates last month",1,0],["One week earlier",0,7]]) {
      const shifted = [start,end].map(k=>iso(move(k,m,d)));
      if (shifted.every((key,i)=>keys.includes(key) && (!m || key.slice(-2)===[start,end][i].slice(-2))) &&
          (shifted[0]!==a || shifted[1]!==b) && (m ? n<=31 : n<=7)) {
        choices.push([m?"month":"week",label,rangeText(shifted),shifted]);
      }
    }
  }
  choices.push(["custom",yearPicker?"Choose another year":"Custom "+(unit==="day"?"dates":unit+"s"),ranges.prior[0]?rangeText(ranges.prior):"Open calendar"],
               ["none","No comparison","Current period only"]);
  // Recompute shortcuts after going back and changing the current range.
  const selected = choices.find(([mode,,label])=>mode===compareMode && label);
  if (selected?.[3]) ranges.shortcut = selected[3];
  if (!selected) compareMode = lastYear ? "yoy" : "none";
  if (previous && previous===lastYear) choices.splice(compareMode==="previous"?0:1,1);
  for (const [mode,title,detail,shifted] of choices) {
    const button = node("button","");
    button.type = "button";
    button.dataset.compare = mode;
    button.disabled = !detail;
    button.setAttribute("aria-pressed",String(mode===compareMode));
    button.append(node("b",title),node("span",detail||"No matching data"));
    if (mode==="custom") button.append(node("i","›"));
    button.onclick = ()=>{
      if (mode==="custom") return changeDateStep("prior");
      compareMode = mode;
      if (shifted) ranges.shortcut = shifted;
      for (const item of options.children) item.setAttribute("aria-pressed",String(item===button));
    };
    options.append(button);
  }
  el("doneDates").disabled = false;
  placePanel(el("datePanel"), el("openDates"));
}
if (calendarModes) {
  el("editCurrent").onclick = ()=>changeDateStep("current");
  el("backDates").onclick = ()=>changeDateStep(dateStep==="prior"?"compare":"current");
}
function periodMode(key) {
  return key?.includes("W") ? "weekly" : key?.length === 10 ? "daily" : "monthly";
}
function dateKeys() {
  return dateMode === "daily" ? availableDays : dateMode === "weekly" ? [...reportingWeeks.keys()] : months;
}
function calendarPages(keys) {
  return [...new Set(keys.map(key => key.slice(0, dateMode === "daily" ? 7 : 4)))];
}
function weekSpan(id) {
  const days = reportingWeeks.get(id);
  if (!days?.length) return "";
  const short = key => monthLabel(key).split(" ").slice(0,2).join(" ");
  return [...new Set([short(days[0]),short(days.at(-1))])].join(" – ");
}
function showRange(start, end) {
  rangeStart = start;
  rangeEnd = end;
  choosingEnd = false;
  calendarYear = (end || dateKeys().at(-1))?.slice(0,dateMode === "daily" ? 7 : 4);
  paintDates();
}
function calendarButton(key, label, enabled) {
  const button = node("button", label, "month");
  button.type = "button";
  button.disabled = !enabled;
  button.dataset.period = key;
  button.setAttribute("aria-label", monthLabel(key) + (dateMode === "weekly" ? ", " + weekSpan(key) : ""));
  button.setAttribute("aria-pressed", String(key === rangeStart || key === rangeEnd));
  button.classList.toggle("in-range", Boolean(rangeStart && rangeEnd && key > rangeStart && key < rangeEnd));
  button.onclick = () => {
    if (choosingEnd && rangeStart) {
      [rangeStart,rangeEnd] = [rangeStart,key].sort();
      choosingEnd = false;
    } else {
      rangeStart = key;
      rangeEnd = "";
      choosingEnd = true;
    }
    paintDates();
    el("monthGrid").querySelector('[data-period="'+key+'"]')?.focus({preventScroll:true});
  };
  return button;
}
function revealSelectedWeeks() {
  if (dateMode !== "weekly") return;
  const grid = el("monthGrid");
  const [first, last = first] = grid.querySelectorAll('[aria-pressed="true"]');
  if (!first) return;
  // Keep both endpoints visible for short ranges without moving the surrounding panel.
  const viewport = grid.getBoundingClientRect();
  const start = first.getBoundingClientRect().top - 3;
  const end = last.getBoundingClientRect().bottom + 3;
  const delta = end - start > viewport.height || start < viewport.top
    ? start - viewport.top : Math.max(0, end - viewport.bottom);
  if (delta) grid.scrollBy({top: delta, behavior: "instant"});
}
function paintCalendarPage(pages, daily) {
  const title = el("calendarYear");
  if (!calendarModes || !calendarYear || yearPicker) {
    title.textContent = calendarYear || "No data";
    return;
  }
  const year = calendarYear.slice(0,4);
  const chooser = (label,values,selected,display,change)=>{
    if (values.length === 1) return node("span",display(selected));
    const select = node("select","");
    select.setAttribute("aria-label",label);
    for (const value of values) select.add(new Option(display(value),value,false,value===selected));
    select.onchange = ()=>{
      calendarYear = change(select.value);
      el("monthGrid").scrollTop = 0;
      paintDates();
      title.querySelector('[aria-label="'+label+'"]')?.focus({preventScroll:true});
    };
    return select;
  };
  title.replaceChildren();
  if (daily) title.append(chooser("Calendar month",pages.filter(k=>k.startsWith(year)),calendarYear,
    k=>monthLabel(k).split(" ")[0],k=>k));
  title.append(chooser("Calendar year",[...new Set(pages.map(k=>k.slice(0,4)))],year,k=>k,k=>{
    const target = k+calendarYear.slice(4);
    return pages.includes(target) ? target : pages.filter(id=>id.startsWith(k)).at(-1);
  }));
}
function paintDates() {
  const keys = dateKeys(), pages = calendarPages(keys), page = pages.indexOf(calendarYear);
  const daily = dateMode === "daily", weekly = dateMode === "weekly";
  const panel = el("datePanel"), grid = el("monthGrid");
  const unit = daily ? "day" : weekly ? "week" : "month";
  if (calendarModes) {
    panel.dataset.mode = yearPicker ? "yearly" : dateMode;
    panel.querySelector(".date-year").hidden = yearPicker;
    panel.querySelector(".date-quick").hidden = yearPicker;
    for (const button of calendarModes.children) {
      button.setAttribute("aria-pressed", String(panel.dataset.mode === button.dataset.mode));
      button.disabled = button.dataset.mode === "weekly" && !reportingWeeks.size;
    }

  }
  paintCalendarPage(pages, daily);
  el("prevYear").disabled = page <= 0;
  el("nextYear").disabled = page < 0 || page === pages.length - 1;
  el("prevYear").setAttribute("aria-label",daily ? "Previous month" : "Previous year");
  el("nextYear").setAttribute("aria-label",daily ? "Next month" : "Next year");
  grid.setAttribute("aria-label",yearPicker?"Available years":"Available "+unit+"s");
  const scroll = grid.scrollTop;
  grid.replaceChildren();
  if (yearPicker) {
    for (const year of pages.slice().reverse()) {
      const monthsOfYear = keys.filter(key=>key.startsWith(year));
      const a = monthsOfYear[0], b = monthsOfYear.at(-1);
      const button = node("button","","month year-choice");
      button.type = "button";
      button.dataset.period = year;
      button.setAttribute("aria-pressed",String(a===rangeStart && b===rangeEnd));
      button.append(node("b",year),node("span",rangeText([a,b])));
      button.onclick = ()=>{
        showRange(a,b);
        grid.querySelector('[data-period="'+year+'"]')?.focus({preventScroll:true});
      };
      grid.append(button);
    }
  } else if (calendarYear && daily) {
    for (const name of ["Mo","Tu","We","Th","Fr","Sa","Su"]) grid.append(node("span",name));
    const stamp = new Date(calendarYear+"-01T00:00:00Z");
    for (let i=0; i<(stamp.getUTCDay()+6)%7; ++i) grid.append(node("span",""));
    while (stamp.toISOString().startsWith(calendarYear)) {
      const key = stamp.toISOString().slice(0,10);
      grid.append(calendarButton(key, String(stamp.getUTCDate()), keys.includes(key)));
      stamp.setUTCDate(stamp.getUTCDate()+1);
    }
  } else if (calendarYear && weekly) {
    for (const key of keys.filter(id=>id.startsWith(calendarYear))) {
      const button = calendarButton(key,"",true);
      button.append(node("b",key.slice(4)),node("span",weekSpan(key)));
      grid.append(button);
    }
    grid.scrollTo({top: scroll, behavior: "instant"});
  } else if (calendarYear) {
    for (let i=1; i<=12; ++i) {
      const key = calendarYear+"-"+String(i).padStart(2,"0");
      grid.append(calendarButton(key, monthLabel(key).split(" ")[0], keys.includes(key)));
    }
  }
  const presets = [];
  if (keys.length && !yearPicker) {
    const latest = keys.at(-1);
    if (!daily && !weekly && reportMode !== "old" && dateStep === "current") presets.push(["Latest year to date","",""]);
    presets.push(["Latest "+unit,latest,latest]);
    for (const n of daily ? [7,14,30] : weekly ? [4,8,13] : [3,6,12]) {
      if (keys.length >= n) presets.push(["Last "+n+" "+unit+"s",keys.at(-n),latest]);
    }
    if (!calendarModes) {
      for (const yr of [...new Set(keys.map(k=>k.slice(0,4)))].reverse()) {
        const inYear = keys.filter(k=>k.startsWith(yr));
        presets.push([yr,inYear[0],inYear.at(-1)]);
      }
    }
    presets.push(["Full available range",keys[0],latest]);
  }
  el("datePresets").replaceChildren(...presets.map(([label,start,end]) => {
    const button = node("button",label,"date-preset");
    button.type = "button";
    button.setAttribute("aria-pressed",String(start === rangeStart && end === rangeEnd && !choosingEnd));
    button.onclick = () => {
      showRange(start,end);
      [...el("datePresets").children].find(item=>item.textContent===label)?.focus({preventScroll:true});
      revealSelectedWeeks();
    };
    return button;
  }));
  const selected = rangeStart ? [rangeStart,rangeEnd||rangeStart] : currentBounds();
  if (!calendarModes) {
    el("dateSummary").textContent = rangeStart ? dateLabel(...selected) : "Full available range";
    return;
  }
  saveRange();
  dateStage();
  const custom = dateStep==="prior";
  const empty = !keys.length || (custom && !rangeStart);
  el("doneDates").disabled = empty;
  el("dateHint").textContent = yearPicker ? "Select a reporting year. Partial years show available dates only." :
    choosingEnd ? "Select an end "+unit+" or continue with just this "+unit+"." :
    "Select one "+unit+", or select a start and end "+unit+".";
  const summary = el("dateSummary");
  const period = reportMode==="old" && !rangeStart ? [keys[0],keys.at(-1)] : selected;
  summary.replaceChildren(node("span",custom?"Compare with":"Current"),
    node("strong",!keys.length?"No dates available":empty?"Choose a "+(yearPicker?"year":unit):rangeText(period)));
  if (custom && !empty) {
    const length=([a,b])=>dateMode==="daily"?1+(Date.parse(b)-Date.parse(a))/86400000:
      keys.indexOf(b)-keys.indexOf(a)+1;
    const now=length(currentBounds()), old=length(selected);
    const count=n=>n+" "+unit+(n===1?"":"s");
    if (now!==old) el("dateComparison").textContent = "Comparing totals for "+count(now)+" against "+count(old)+".";
  }
  if (!panel.hidden) placePanel(panel,el("openDates"));
}
function moveYear(offset) {
  const pages = calendarPages(dateKeys());
  calendarYear = pages[pages.indexOf(calendarYear)+offset] || calendarYear;
  el("monthGrid").scrollTo({top: 0, behavior: "instant"});
  paintDates();
}
if (calendarModes) calendarModes.onclick = event => {
  const mode = event.target.dataset.mode;
  if (!mode || mode === (yearPicker?"yearly":dateMode)) return;
  yearPicker = mode === "yearly";
  dateMode = yearPicker ? "monthly" : mode;
  ranges.prior = ["",""];
  compareMode = "yoy";
  const keys = dateKeys(), latest = keys.at(-1) || "";
  const first = yearPicker ? keys.find(k=>k.startsWith(latest.slice(0,4))) : latest;
  showRange(first || "",latest);
  revealSelectedWeeks();
};

el("openDates").onclick = async () => {
  const show = el("datePanel").hidden;
  closePanels();
  if (!show) return;
  rangeStart = draft.get("from") || "";
  rangeEnd = draft.get("to") || "";
  dateMode = calendarModes ? periodMode(rangeStart || rangeEnd) : "monthly";
  compareMode = draft.get("compare") || "yoy";
  dateStep = "current";
  yearPicker = false;
  ranges = {current:[rangeStart,rangeEnd], prior:[draft.get("compare_from")||"",draft.get("compare_to")||""]};
  if (calendarModes) {
    dateStage();
    el("datePanel").scrollTop = 0;
  }
  choosingEnd = false;
  el("datePanel").hidden = false;
  fieldOpener = el("openDates");
  fieldOpener.setAttribute("aria-expanded", "true");
  const drawCalendar = () => {
    const pages = calendarPages(dateKeys());
    const selectedYear = (rangeEnd || rangeStart).slice(0, dateMode === "daily" ? 7 : 4);
    calendarYear = pages.includes(selectedYear) ? selectedYear : pages.at(-1);
    paintDates();
    revealSelectedWeeks();
  };
  revealFilterPanel(el("datePanel"));
  (el("dateSteps") || el("cancelDates")).focus({preventScroll:true});
  const params = dateCoverageParams(draft).toString();
  const reuse = params === dateCoverageKey;
  if (!reuse || !availableDateMonths) {
    el("monthGrid").replaceChildren();
    el("dateSummary").textContent = "Loading dates…";
    el("dateSummary").classList.add("loading-inline");
  }
  const dateLayout = el("datePanel").querySelector(".date-layout");
  dateLayout.inert = true;
  if (calendarModes) {
    el("compareSettings").inert = true;
    el("clearDates").disabled = true;
    el("doneDates").disabled = true;
  }
  if (calendarModes) calendarModes.inert = true;
  const current = dateRequest = new AbortController();
  try {
    const result = await (reuse ? dateCoveragePromise : get("/api/months?" + params, current.signal));
    if (current !== dateRequest || current.signal.aborted) return;
    months = result.months;
    availableDays = Object.keys(result.calendar || {}).sort();
    reportingWeeks.clear();
    for (const day of availableDays) {
      const key = result.calendar[day];
      if (!key) continue;
      if (!reportingWeeks.has(key)) reportingWeeks.set(key,[]);
      reportingWeeks.get(key).push(day);
    }
    drawCalendar();
    dateLayout.inert = false;
    if (calendarModes) {
      el("compareSettings").inert = false;
      calendarModes.inert = false;
      el("clearDates").disabled = false;
    }
    el("datePanel").scrollTop = 0;
  } catch (error) {
    if (!current.signal.aborted) {
      el("dateSummary").textContent = error.message;
      el("datePresets").replaceChildren();
      el("monthGrid").replaceChildren();
      el("doneDates").disabled = true;
    }
  } finally {
    if (current === dateRequest) el("dateSummary").classList.remove("loading-inline");
  }
};
el("prevYear").onclick = () => moveYear(-1);
el("nextYear").onclick = () => moveYear(1);
el("clearDates").onclick = () => {
  dateMode = "monthly";
  yearPicker = false;
  compareMode = "yoy";
  ranges.prior = ["",""];
  showRange("","");
};
el("cancelDates").onclick = () => { closePanels(); el("openDates").focus(); };
el("doneDates").onclick = () => {
  if (dateStep==="current" && isComparisonReport()) return changeDateStep("compare");
  saveRange();
  if (dateStep==="prior") compareMode = "custom";
  else if (["month","week"].includes(compareMode)) {
    ranges.prior = ranges.shortcut;
    compareMode = "custom";
  }
  comparisonFields().forEach(key=>draft.delete(key));
  const comparisonReady = compareMode !== "custom" || ranges.prior[0];
  if (calendarModes && compareMode !== "yoy" && comparisonReady && (reportMode !== "old" || ranges.current[0])) {
    draft.set("compare",compareMode);
    if (compareMode === "custom") {
      draft.set("compare_from",ranges.prior[0]);
      draft.set("compare_to",ranges.prior[1]);
    }
  }
  const [start,end] = ranges.current;
  for (const [name, value] of [["from", start], ["to", end]]) {
    if (value) draft.set(name, value);
    else draft.delete(name);
  }
  updateDraft();
  closePanels();
  if (calendarModes) el("applyFilters").click();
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
  updateFieldSelection();
  el("findValue").value = "";
  revealFilterPanel(el("filterValues"));
  el("findValue").focus({preventScroll: true});
  loadOptions();
};
el("closeFilters").onclick = () => closePanels(true);
el("clearField").onclick = () => {
  draft.delete(field);
  for (const box of el("options").querySelectorAll("input:checked")) box.checked = false;
  updateDraft();
};
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  // Let the native month/year picker dismiss itself before closing the date panel.
  if (event.target.matches("#calendarYear option, #calendarYear select:is(:open)")) return;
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
  if (filterControls.contains(fieldOpener)) {
    const anchor = fieldOpener.getBoundingClientRect();
    const list = filterControls.getBoundingClientRect();
    if (anchor.bottom <= Math.max(0, list.top) || anchor.top >= Math.min(window.innerHeight, list.bottom)) {
      closePanels();
      return;
    }
  }
  placePanel(panel, fieldOpener);
}
// The toolbar can gain a row when a date, action or report control changes.
function alignFilterPanel() {
  const top = Math.min(filterSiteHeader.getBoundingClientRect().bottom + 8, innerHeight * .4);
  filterHeader.style.setProperty("--filter-top", top + "px");
  repositionFilterPanel();
}
new ResizeObserver(alignFilterPanel).observe(filterSiteHeader);
window.addEventListener("resize", alignFilterPanel);
window.addEventListener("scroll", repositionFilterPanel, {passive: true});
filterControls.addEventListener("scroll", repositionFilterPanel, {passive: true});
document.querySelector("main").addEventListener("scroll", repositionFilterPanel, {passive: true});
el("findValue").oninput = () => {
  beginOptionSearch();
  el("optionStatus").textContent = "Searching…";
  searchTimer = setTimeout(loadOptions, 180);
};
const valueSort = el("valueSort");
valueSort.onclick = () => {
  const descending = valueSort.dataset.order === "asc";
  valueSort.dataset.order = descending ? "desc" : "asc";
  valueSort.querySelector("span").textContent = descending ? "Z–A" : "A–Z";
  valueSort.setAttribute("aria-label", descending ? "Z–A, sort ascending" : "A–Z, sort descending");
  valueSort.title = descending ? "Sort A–Z" : "Sort Z–A";
  loadOptions();
};
el("options").addEventListener("scroll", ({currentTarget: list}) => {
  if (hasMoreOptions && list.scrollHeight - list.scrollTop - list.clientHeight < 240) loadOptions(true);
}, {passive: true});
el("retryOptions").onclick = () => loadOptions(el("options").childElementCount > 0);
el("resetFilters").onclick = () => {
  closePanels();
  el("resetFiltersDialog").showModal();
};
el("resetFiltersForm").onsubmit = event => {
  if (event.submitter?.value !== "reset") return;
  event.preventDefault();
  el("resetFiltersDialog").close();
  manualFilters.active = defaultFilters();
  manualFilters.draft = defaultFilters();
  manualFilters.revisions = {reset: Date.now()};
  restoreFilters(null);
  activityYear = undefined;
  activityReference = undefined;
  activityColumns = [];
  activitySort = null;
  setActivityStatus("all");
  closePanels();
  updateDraft();
  el("openDates").focus();
  refreshView();
};
el("applyFilters").onclick = () => {
  for (const field of new Set([...active.keys(), ...draft.keys()])) {
    const values = draft.getAll(field);
    if (JSON.stringify(values) !== JSON.stringify(active.getAll(field))) rememberManualField(field, values);
  }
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
  renderTable();
};
el("overviewTableDownload").onclick = () => reportDownload.click();
function openTable(key,recordHistory=true) {
  if (!allowedView(null,key)) return;
  const {report,label}=tableRoutes.get(key);
  if(key===tableKey)return;
  if(report==="sales-analysis")setAnalysisMode(key);
  if(report==="sales-growth")setGrowthSection(key,label);
  selectReportView(viewButtons.find(tab=>tab.dataset.view===report),recordHistory,key);
}

function reportState() {
  return {owner:filterStorageKey, active:active.toString(), drillFilters};
}

function selectReportView(button, recordHistory = true, key = "", drill = null) {
  if (!allowedView(button.dataset.view,key)) return;
  const samePage = view === button.dataset.view && key === tableKey;
  if (samePage && recordHistory && !drill && !Object.keys(drillFilters).length) return;
  const detailFrom = tableRoutes.get(key)?.parent === view ? view : undefined;
  if (recordHistory) {
    history.replaceState({...history.state,...reportState(),ui:window.captureReport?.()},"");
  }
  tableKey=key;
  const mode=key || button.dataset.view==="data-tables" ? "old":"";
  reportMode = mode;
  if (activityPicker.matches(":popover-open")) activityPicker.hidePopover();
  view = button.dataset.view;
  if (recordHistory) {
    const url = new URL(location.href);
    const parent=tableRoutes.get(key)?.parent;
    url.hash = parent ? parent+"/"+key : key ? "tables/"+key : view === "overview" ? "" : view;
    if (drill) {
      for (const [field, value] of Object.entries(drill.filters)) {
        const values = [value].flat();
        if (JSON.stringify(values) === JSON.stringify(manualFilters.active.getAll(field))) {
          delete drillFilters[field];
        } else drillFilters[field] = {values, revision: filterRevision(field)};
      }
      restoreFilters(reportState());
    } else if (!detailFrom) restoreFilters(null);
    history.pushState({...reportState(),from:drill?.label,detailFrom,advertiser:drill?.advertiser}, "", url);
    updateDraft();
  }
  const basisSlot = document.querySelector(`[data-basis-slot="${view}"]`);
  if (basisSlot) basisSlot.append(el("reportBasis"));
  for (const controls of document.querySelectorAll("[data-controls]")) controls.hidden = controls.dataset.controls !== view;
  for (const tab of viewButtons) {
    const selected = tab === button;
    tab.setAttribute("aria-pressed", String(selected));
    el(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  closePanels();
  window.syncBriefingMode?.(mode,button);
  updateFilterReset();
  document.querySelector(".adex-workspace main").scrollTop = 0;
  refreshView();
}

function restoreReport(initial=false) {
  const hash=location.hash.slice(1);
  if(["tables","tables/tables","old-tables"].includes(hash) && canView("sales-growth"))return selectReportView(viewButtons.find(b=>b.dataset.view==="sales-growth"),false);
  if((hash==="activity/overlap" || hash==="opportunities/shortlist") && canView(hash.split("/")[0]))return openTable(hash.split("/")[1],false);
  const legacy=hash.startsWith("old-")?hash.slice(4):"";
  const key=hash.startsWith("tables/")?hash.slice(7):
    legacy==="sales-analysis"?"scorecard":legacy==="sales-growth"?"category":
    legacy || (["tables","yearly","shortlist"].includes(hash)?hash:"");
  if(tableRoutes.has(key) && allowedView(null,key))return openTable(key,false);
  const target=hash==="overview/agency"?(canView("overview/agency/master")?"overview/agency/master":"overview/agency/sister"):
    hash==="overview/zone"?"zones":hash==="overview/advertiser"?"activity/summary":hash;
  const requested=viewButtons.find(tab=>tab.dataset.view===target && !tab.hidden);
  const button=requested ?? viewButtons.find(tab=>!tab.hidden);
  if (target!==hash || (!requested && (hash || button.dataset.view!=="overview"))) {
    const url=new URL(location.href);
    url.hash=button.dataset.view==="overview"?"":button.dataset.view;
    history.replaceState(null,"",url);
  }
  if(initial && button.dataset.view===view)refreshView();
  else selectReportView(button,false);
}

window.addEventListener("popstate", event => {
  for (const id of ["advertiserDrill", "resetFiltersDialog", "csvDownloadDialog"]) {
    if (el(id).open) el(id).close();
  }
  restoreFilters(event.state);
  updateDraft();
  restoreReport();
});
for (const button of viewButtons) button.onclick = () => {
  if (button.dataset.view === "shortlist" && view !== "shortlist") resetSalesShortlist();
  if (button.dataset.view === "activity" && view !== "activity") activityYear = undefined;
  selectReportView(button,true,"");
};
for (const button of basisButtons) button.onclick = () => {
  if (button.dataset.basis === basis) return;
  basis = button.dataset.basis;
  for (const control of basisButtons) control.setAttribute("aria-pressed", String(control === button));
  el("channelTableLabel").textContent = `Overview by ${basis}`;
  order = "fct_seconds";
  direction = -1;
  updateOverviewHead(sortButtons, order, direction);
  closePanels();
  updateFilterReset();
  refreshView();
};


restoreFilters(history.state);
updateDraft();
document.addEventListener("DOMContentLoaded", () => {
  restoreReport(true);
}, {once: true});
setInterval(async () => {
  if (document.hidden) return;
  if (el("advertiserDrill").open || el("resetFiltersDialog").open ||
      el("csvDownloadDialog").open ||
      !el("filterValues").hidden || !el("datePanel").hidden) return adexSession.check();
  try {
    const result = await get("/api/revision");
    if (el("csvDownloadDialog").open) return;
    if (result.revision && result.revision !== revision) {
      revision = undefined;
      months = [];
      dateCoverageKey = undefined;
      activityScope = undefined;
      refreshView();
    }
  } catch {
    // Keep the last loaded report until the next poll.
  }
}, 30000);
