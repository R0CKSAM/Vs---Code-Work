"use strict";

const el = id => document.getElementById(id);
const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", {day: "2-digit", month: "short", timeZone: "UTC"});
const statusDate = new Intl.DateTimeFormat("en-GB", {day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"});
const palette = ["#6834b5", "#08745c", "#2364a6", "#a34d00", "#a5316e", "#617328", "#975796", "#a13f3b"];
const selected = new Set(["indiatv"]);
const hiddenSeries = new Set();
let options = [];
let calendar;
let rangeCalendar;
let draftRange;
let loadingCalendar = false;
let active;
let current;
let displayed;
let chart;
let breakdown = true;
let controller;
let refreshTimer;
let liveVideosTimer;

function format(value) {
  return value == null ? "—" : number.format(value);
}

function formatAverage(value) {
  return format(value == null ? null : Math.round(value));
}

function stamp(value) {
  return value ? value.replace("T", " ").slice(0, 16) : "—";
}

function tableStamp(value) {
  if (!value) return "—";
  const time = document.createElement("time");
  time.dateTime = value + ":00+05:30";
  time.className = "sample-time";
  const day = document.createElement("span");
  day.textContent = shortDate.format(new Date(value.slice(0, 10)));
  const clock = document.createElement("span");
  clock.textContent = value.slice(11, 16);
  time.append(day, " ", clock);
  return time;
}

function status(text, state = "") {
  el("feedStatus").textContent = text;
  el("feedStatus").dataset.state = state;
}

function notice(text) {
  el("notice").textContent = text;
  el("notice").hidden = !text;
}

async function get(url, signal) {
  const response = await fetch(url, {signal});
  if (response.status === 401) {
    location.assign("/login");
    throw new Error("Please sign in again.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Could not load the report. Try again.");
  }
  return response.json();
}

function updatePicker() {
  const search = el("channelSearch").value.trim().toLowerCase();
  const list = el("channelOptions");
  const focused = list.contains(document.activeElement) ? document.activeElement.value : null;
  list.replaceChildren();
  const matches = options.filter(([, label]) => label.toLowerCase().includes(search));
  if (!matches.length) list.textContent = search ? "No matching channels" : "No channels in this period";
  for (const [key, label] of matches) {
    const row = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = key;
    input.checked = selected.has(key);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(key);
      else selected.delete(key);
      updateSummary();
      updateFilterContext();
    });
    row.append(input, document.createTextNode(label));
    list.append(row);
    if (key === focused) input.focus({preventScroll: true});
  }
  if (focused && !matches.some(([key]) => key === focused)) el("channelSearch").focus();
  updateSummary();
}

function updateSummary() {
  const label = selected.size === 1 ? options.find(([key]) => selected.has(key))?.[1] : null;
  el("channelSummary").textContent = label || (selected.size ? number.format(selected.size) + " selected" : "All channels");
}

function updateFilterContext() {
  if (displayed) {
    const {from, to, channels} = displayed;
    const date = from === to ? from : from + " to " + to;
    const names = channels.map(key => options.find(option => option[0] === key)?.[1] || key);
    const scope = names.length === 0 ? "All channels" : names.length <= 2 ? names.join(", ") : names.length + " selected channels";
    el("reportSelection").textContent = "Showing " + date + " IST · " + scope;
  } else {
    el("reportSelection").textContent = "";
  }
  const pending = active && (draftRange.from !== active.from || draftRange.to !== active.to ||
    selected.size !== active.channels.length || active.channels.some(key => !selected.has(key)));
  el("filterPending").textContent = pending ? "Changes ready to apply" : "";
}

function tableRow(body, values) {
  const row = body.insertRow();
  for (const value of values) {
    const cell = row.insertCell();
    if (value instanceof Node) cell.append(value);
    else cell.textContent = value;
  }
}

function emptyRow(body, text, columns) {
  const cell = body.insertRow().insertCell();
  cell.colSpan = columns;
  cell.textContent = text;
  cell.className = "empty-cell";
}

function paintTables(data) {
  const channels = el("channels");
  channels.replaceChildren();
  const ranked = [...data.channels].sort((a, b) => (b.latest ?? -1) - (a.latest ?? -1));
  if (!ranked.length) emptyRow(channels, "No channels in this selection", 5);
  for (const item of ranked) {
    tableRow(channels, [item.name, format(item.latest), formatAverage(item.average), format(item.peak), tableStamp(item.last)]);
  }
}

function paintChart(data) {
  chart?.destroy();
  const singleDay = displayed?.from === displayed?.to;
  const sources = breakdown
    ? data.channels.map(item => [item.key, item.name, data.channel_series[item.key]])
    : [[null, "Combined", data.trend.map(point => point[1])]];
  const legend = el("chartLegend");
  const focusedSeries = legend.contains(document.activeElement) ? document.activeElement.dataset.series : null;
  legend.replaceChildren();
  if (!window.Chart) {
    legend.textContent = "Chart unavailable. The tables and CSV are available.";
    return;
  }
  const datasets = sources.map(([key, label, values], index) => ({
    label, data: values, borderColor: palette[index % palette.length],
    backgroundColor: "#9160d41c", fill: !breakdown, hidden: hiddenSeries.has(key),
    pointRadius: ({dataIndex}) => (
      values[dataIndex] != null && values[dataIndex - 1] == null && values[dataIndex + 1] == null ? 2 : 0
    ),
    pointHoverRadius: 4, borderWidth: 1.7, spanGaps: false,
  }));
  chart = new Chart(el("chart"), {
    type: "line", data: {labels: data.trend.map(point => point[0]), datasets},
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      interaction: {mode: "index", intersect: false},
      plugins: {
        legend: {display: false},
        tooltip: {callbacks: {
          title: entries => (data.band === 1 ? "" : "Band starting ") + stamp(entries[0]?.label) + " IST",
          label: entry => entry.dataset.label + ": " + format(entry.parsed.y),
          afterBody: entries => {
            const point = data.trend[entries[0]?.dataIndex];
            return !breakdown && point ? point[2] + " channels with counts at this peak" : "";
          },
        }},
      },
      scales: {
        x: {ticks: {maxTicksLimit: 8, maxRotation: 0, color: "#655773",
                    callback(index) {
                      const value = this.getLabelForValue(index);
                      return singleDay ? value.slice(11, 16) : value.slice(5, 10);
                    }},
            grid: {display: false}},
        y: {beginAtZero: true, ticks: {color: "#655773", callback: value => format(value)},
            grid: {color: "#ebe4f3"}},
      },
    },
  });
  if (!data.observed_minutes) {
    legend.textContent = "No reported viewer counts for this selection.";
  } else if (breakdown) {
    sources.forEach(([key, label], index) => {
      const button = document.createElement("button");
      const swatch = document.createElement("span");
      button.type = "button";
      button.dataset.series = key;
      button.setAttribute("aria-pressed", String(!hiddenSeries.has(key)));
      swatch.className = "swatch";
      swatch.dataset.color = String(index % palette.length);
      swatch.setAttribute("aria-hidden", "true");
      button.append(swatch, label);
      button.addEventListener("click", () => {
        const visible = hiddenSeries.delete(key);
        if (!visible) hiddenSeries.add(key);
        button.setAttribute("aria-pressed", String(visible));
        chart.setDatasetVisibility(index, visible);
        chart.update("none");
      });
      legend.append(button);
      if (key === focusedSeries) button.focus({preventScroll: true});
    });
  }
}

function paintReportContext(data) {
  const knownOptions = new Map([...options, ...data.options]);
  const nextOptions = [...knownOptions].sort((first, second) => first[1].localeCompare(second[1]));
  if (JSON.stringify(options) !== JSON.stringify(nextOptions)) {
    options = nextOptions;
    updatePicker();
  }
  updateFilterContext();
  const messages = [];
  if (data.missing_dates.length) messages.push("No samples for the selected channels on " + data.missing_dates.join(", ") + ".");
  if (data.read_errors) messages.push(data.read_errors + " source files contain missing or unreadable records. Results may be partial.");
  notice(messages.join(" "));
  const through = data.latest_minute;
  if (!through) status("No data available for this selection", "warning");
  else {
    const age = (Date.parse(data.now + "+05:30") - Date.parse(through + "+05:30")) / 60000;
    const state = active.to === calendar.today ? (age < 5 ? "live" : "warning") : "";
    status("Data through " + statusDate.format(new Date(through.slice(0, 10))) + ", " + through.slice(11, 16) + " IST", state);
  }
}

function paint(data) {
  el("latest").textContent = format(data.latest_total);
  el("peak").textContent = format(data.peak_total);
  el("average").textContent = formatAverage(data.average_total);
  el("latestNote").textContent = data.latest_minute ? stamp(data.latest_minute) + " · " + data.latest_channels + "/" + data.channels.length + " channels" : "";
  el("peakNote").textContent = data.peak_minute ? stamp(data.peak_minute) + " IST · " + data.peak_channels + "/" + data.channels.length + " channels" : "";
  el("chartNote").textContent = data.band === 1 ? "One-minute samples · IST" : "Peak minute in each " + data.band + "-minute band · IST";
  paintTables(data);
  window.ytVideoExplorer.paint(data.videos, displayed);
  paintChart(data);
}

async function refreshLiveVideos(params, request) {
  try {
    const live = await get("/api/live-videos?" + params, request.signal);
    if (request.signal.aborted) return;
    const partial = live.checked < live.channels;
    el("videos").textContent = live.count == null || (partial && live.count === 0)
      ? format(null) : format(live.count) + (partial ? "+" : "");
    el("liveVideosNote").textContent = live.as_of
      ? live.as_of.slice(11) + " IST" + (partial ? " · " + live.checked + "/" + live.channels + " channels fully checked" : " · selected channels")
      : "No recent live status";
  } catch {
    if (request.signal.aborted) return;
    el("videos").textContent = format(null);
    el("liveVideosNote").textContent = "Live status unavailable";
  }
  if (active.to !== calendar.today && !request.signal.aborted) {
    liveVideosTimer = setTimeout(() => refreshLiveVideos(params, request), 30000);
  }
}

async function load(quiet = false) {
  if (!active) return;
  clearTimeout(refreshTimer);
  clearTimeout(liveVideosTimer);
  controller?.abort();
  const request = new AbortController();
  controller = request;
  const params = new URLSearchParams({from: active.from, to: active.to});
  for (const key of active.channels) params.append("channel", key);
  const insight = window.ytInsights?.selected() || null;
  const panel = el(insight ? "insightResults" : "reportResults");
  const endpoint = insight ? "/api/insights/" + insight : "/api/report";
  if (insight) window.ytInsights.addParams(params);
  else params.set("catalog", "all");
  const reportKey = endpoint + "?" + params;
  const previous = displayed?.key === reportKey;
  if (!previous) {
    window.ytVideoExplorer.reset();
    displayed = null;
    panel.dataset.ready = "false";
    el("videos").textContent = format(null);
    el("liveVideosNote").textContent = "Checking current status";
    updateFilterContext();
  }
  if (!insight) {
    const liveParams = new URLSearchParams();
    for (const key of active.channels) liveParams.append("channel", key);
    refreshLiveVideos(liveParams, request);
  }
  if (!quiet || !previous) {
    status("Loading report", "loading");
    panel.setAttribute("aria-busy", "true");
    notice("");
    el("export").removeAttribute("href");
    el("export").setAttribute("aria-disabled", "true");
  }
  try {
    const result = await get(reportKey, request.signal);
    if (controller !== request) return;
    const today = result.now.slice(0, 10);
    if (today !== calendar.today) {
      const previous = calendar.today;
      calendar.today = today;
      rangeCalendar.set("maxDate", today);
      if (active.from === previous && active.to === previous) {
        if (draftRange.from === previous && draftRange.to === previous) {
          stageDateRange(today, today);
        }
        active = {...active, from: today, to: today};
        return load(true);
      }
    }
    displayed = {...active, key: reportKey};
    paintReportContext(result);
    panel.dataset.ready = "true";
    if (insight) window.ytInsights.paint(insight, result);
    else {
      current = result;
      paint(result);
      params.delete("catalog");
      el("export").href = "/api/export?" + params;
      el("export").removeAttribute("aria-disabled");
    }
  } catch (error) {
    if (controller === request && error.name !== "AbortError") {
      status("Report unavailable", "warning");
      notice(error.message + (previous ? " The last successful report is still shown." : ""));
    }
  } finally {
    if (controller === request) panel.setAttribute("aria-busy", "false");
    if (controller === request && active.to === calendar.today) {
      refreshTimer = setTimeout(() => load(true), 30000);
    }
  }
}

function apply() {
  if (!draftRange) return;
  const {from, to} = draftRange;
  const delta = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (!(delta >= 0 && delta < calendar.max_days && to <= calendar.today)) {
    notice("Choose a valid date range of up to " + calendar.max_days + " days, ending no later than today IST.");
    return;
  }
  active = {from, to, channels: [...selected]};
  for (const picker of filterPickers) picker.open = false;
  updateFilterContext();
  load();
}

function stageDateRange(from, to, syncCalendar = true) {
  draftRange = {from, to};
  if (syncCalendar) rangeCalendar.setDate([from, to], false);
  const endLabel = statusDate.format(new Date(to));
  const startLabel = (from.slice(0, 4) === to.slice(0, 4) ? shortDate : statusDate).format(new Date(from));
  el("dateRangeValue").textContent = from === to ? endLabel : startLabel + " – " + endLabel;
  updateFilterContext();
}

async function initialize() {
  if (loadingCalendar) return;
  loadingCalendar = true;
  try {
    calendar = await get("/api/dates");
    rangeCalendar = flatpickr(el("rangeCalendar"), {
      inline: true,
      appendTo: el("calendarHost"),
      mode: "range",
      dateFormat: "Y-m-d",
      ariaDateFormat: "j F Y",
      disableMobile: true,
      minDate: calendar.dates[0] || calendar.today,
      maxDate: calendar.today,
      onChange(dates, _text, picker) {
        if (dates.length) stageDateRange(picker.formatDate(dates[0], "Y-m-d"), picker.formatDate(dates.at(-1), "Y-m-d"), false);
      },
      onMonthChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
      onYearChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
    });
    el("dateRangeHint").textContent = "Pick one day or a range of up to " + calendar.max_days + " days.";
    stageDateRange(calendar.today, calendar.today);
    apply();
  } catch (error) {
    status("Archive unavailable", "warning");
    notice(error.message);
    el("reportResults").setAttribute("aria-busy", "false");
  } finally {
    loadingCalendar = false;
  }
}

el("channelSearch").addEventListener("input", () => updatePicker());
el("clearChannels").addEventListener("click", () => { selected.clear(); updatePicker(); updateFilterContext(); });
el("apply").addEventListener("click", () => draftRange ? apply() : initialize());
el("today").addEventListener("click", () => {
  if (!draftRange) return initialize();
  stageDateRange(calendar.today, calendar.today);
  apply();
});
for (const id of ["combined", "byChannel"]) {
  el(id).addEventListener("click", () => {
    breakdown = id === "byChannel";
    el("combined").setAttribute("aria-pressed", String(!breakdown));
    el("byChannel").setAttribute("aria-pressed", String(breakdown));
    if (current) paintChart(current);
  });
}
const filterPickers = [el("datePicker"), el("channelPicker")];
const dateClose = el("closeDatePicker");

function positionFilterMenu(picker) {
  if (!picker.open) return;
  const bounds = picker.querySelector("summary").getBoundingClientRect();
  const headerBottom = picker.closest("header").getBoundingClientRect().bottom;
  const belowTop = Math.max(bounds.bottom, headerBottom);
  const below = window.innerHeight - belowTop - 16;
  const above = bounds.top - 16;
  picker.style.setProperty("--picker-offset", belowTop - bounds.bottom + "px");
  if (picker.id === "datePicker") {
    const panel = picker.querySelector(".date-panel");
    dateClose.hidden = true;
    picker.dataset.placement = "below";
    if (panel.offsetHeight <= below) return;
    if (panel.offsetHeight <= above) {
      picker.dataset.placement = "above";
      return;
    }
    dateClose.hidden = false;
    picker.dataset.placement = "overlay";
    const left = Math.max(8, Math.min(bounds.left, document.documentElement.clientWidth - panel.offsetWidth - 8));
    const top = Math.max(8, Math.min(belowTop + 6, window.innerHeight - panel.offsetHeight - 8));
    panel.style.setProperty("--date-panel-left", left + "px");
    panel.style.setProperty("--date-panel-top", top + "px");
    return;
  }
  const opensAbove = below < 280 && above > below;
  picker.dataset.placement = opensAbove ? "above" : "below";
  picker.style.setProperty("--picker-height", Math.min(352, Math.max(0, opensAbove ? above : below)) + "px");
}

function closeFilterMenu(picker) {
  picker.open = false;
  picker.querySelector("summary").focus({preventScroll: true});
}

dateClose.addEventListener("click", () => closeFilterMenu(el("datePicker")));

for (const picker of filterPickers) {
  picker.addEventListener("toggle", () => {
    if (picker.open) {
      for (const other of filterPickers) if (other !== picker) other.open = false;
      if (picker.id === "datePicker" && draftRange) {
        rangeCalendar.setDate([draftRange.from, draftRange.to], false);
      }
      positionFilterMenu(picker);
    }
    document.documentElement.classList.toggle("filter-menu-open", filterPickers.some(item => item.open));
  });
  picker.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeFilterMenu(picker);
    }
  }, true);
}
window.addEventListener("resize", () => filterPickers.forEach(positionFilterMenu));
document.addEventListener("click", event => {
  const path = event.composedPath();
  for (const picker of filterPickers) if (!path.includes(picker)) picker.open = false;
});
initialize();
