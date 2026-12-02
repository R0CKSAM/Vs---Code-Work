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
let active;
let current;
let displayed;
let chart;
let breakdown = true;
let controller;
let refreshTimer;

function format(value) {
  return value == null ? "—" : number.format(value);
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
  }
  const pending = active && (el("from").value !== active.from || el("to").value !== active.to ||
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
  if (!ranked.length) emptyRow(channels, "No channels in this selection", 4);
  for (const item of ranked) {
    tableRow(channels, [item.name, format(item.latest), format(item.peak), tableStamp(item.last)]);
  }
  const videos = el("videoRows");
  videos.replaceChildren();
  if (!data.videos.length) emptyRow(videos, "No live videos observed", 3);
  for (const item of data.videos) {
    const content = document.createElement("span");
    const validId = /^[a-zA-Z0-9_-]{11}$/.test(item.video);
    const title = document.createElement(validId ? "a" : "span");
    title.textContent = item.title || item.video;
    if (validId) {
      title.href = "https://www.youtube.com/watch?v=" + item.video;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
    }
    const detail = document.createElement("small");
    detail.className = "video-meta";
    detail.textContent = item.channel + " · " + item.video;
    content.append(title, detail);
    if (el("tab-videos")) {
      const inspect = document.createElement("button");
      inspect.type = "button";
      inspect.className = "inline-action";
      inspect.textContent = "Inspect";
      inspect.addEventListener("click", () => window.ytInsights.openVideo(item.channel_key, item.video));
      content.append(inspect);
    }
    tableRow(videos, [content, format(item.peak), tableStamp(item.last)]);
  }
}

function paintChart(data) {
  chart?.destroy();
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
                      return displayed.from === displayed.to ? value.slice(11, 16) : value.slice(5, 10);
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
  const knownOptions = new Map(data.options);
  for (const [key, label] of options) if (selected.has(key) && !knownOptions.has(key)) knownOptions.set(key, label);
  const nextOptions = [...knownOptions];
  if (JSON.stringify(options) !== JSON.stringify(nextOptions)) {
    options = nextOptions;
    updatePicker();
  }
  updateFilterContext();
  const messages = [];
  if (data.missing_dates.length) messages.push("No archive samples for " + data.missing_dates.join(", ") + ".");
  if (data.read_errors) messages.push(data.read_errors + " source files could not be read. Results may be partial.");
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
  el("videos").textContent = format(data.video_count);
  el("minutes").textContent = format(data.observed_minutes);
  el("latestNote").textContent = data.latest_minute ? stamp(data.latest_minute) + " · " + data.latest_channels + "/" + data.channels.length + " channels" : "";
  el("peakNote").textContent = data.peak_minute ? stamp(data.peak_minute) + " IST" : "";
  el("coverageNote").textContent = "Out of " + format(data.total_minutes) + " elapsed minutes";
  el("chartNote").textContent = data.band === 1 ? "One-minute samples · IST" : "Peak minute in each " + data.band + "-minute band · IST";
  paintTables(data);
  paintChart(data);
}

async function load(quiet = false) {
  if (!active) return;
  clearTimeout(refreshTimer);
  controller?.abort();
  const request = new AbortController();
  controller = request;
  const params = new URLSearchParams({from: active.from, to: active.to});
  for (const key of active.channels) params.append("channel", key);
  const insight = window.ytInsights?.selected();
  const panel = el(insight ? "insightResults" : "reportResults");
  const endpoint = insight ? "/api/insights/" + insight : "/api/report";
  if (insight) window.ytInsights.addParams(params);
  if (!quiet) {
    status("Loading report", "loading");
    panel.setAttribute("aria-busy", "true");
    notice("");
    el("export").removeAttribute("href");
    el("export").setAttribute("aria-disabled", "true");
  }
  try {
    const result = await get(endpoint + "?" + params, request.signal);
    if (controller !== request) return;
    const today = result.now.slice(0, 10);
    if (today !== calendar.today) {
      const previous = calendar.today;
      calendar.today = today;
      for (const id of ["from", "to"]) el(id).max = today;
      if (active.from === previous && active.to === previous) {
        if (el("from").value === previous && el("to").value === previous) {
          el("from").value = el("to").value = today;
        }
        active = {...active, from: today, to: today};
        return load(true);
      }
    }
    displayed = active;
    paintReportContext(result);
    if (insight) window.ytInsights.paint(insight, result);
    else {
      current = result;
      paint(result);
      el("export").href = "/api/export?" + params;
      el("export").removeAttribute("aria-disabled");
    }
  } catch (error) {
    if (controller === request && error.name !== "AbortError") {
      status("Report unavailable", "warning");
      const previous = insight ? window.ytInsights.hasResults() : current;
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
  if (!calendar) return;
  const from = el("from").value;
  const to = el("to").value;
  const delta = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (!(delta >= 0 && delta < calendar.max_days && to <= calendar.today)) {
    notice("Choose a valid date range of up to " + calendar.max_days + " days, ending no later than today IST.");
    return;
  }
  active = {from, to, channels: [...selected]};
  el("channelPicker").open = false;
  updateFilterContext();
  load();
}

async function initialize() {
  try {
    calendar = await get("/api/dates");
    const first = calendar.dates[0] || calendar.today;
    for (const id of ["from", "to"]) {
      el(id).min = first;
      el(id).max = calendar.today;
      el(id).value = calendar.today;
    }
    apply();
  } catch (error) {
    status("Archive unavailable", "warning");
    notice(error.message);
    el("reportResults").setAttribute("aria-busy", "false");
  }
}

el("channelSearch").addEventListener("input", () => updatePicker());
el("clearChannels").addEventListener("click", () => { selected.clear(); updatePicker(); updateFilterContext(); });
el("applyChannels").addEventListener("click", () => {
  apply();
  if (!el("channelPicker").open) el("channelPicker").querySelector("summary").focus();
});
for (const id of ["from", "to"]) el(id).addEventListener("input", updateFilterContext);
el("apply").addEventListener("click", () => calendar ? apply() : initialize());
el("today").addEventListener("click", () => {
  if (!calendar) return initialize();
  el("from").value = el("to").value = calendar.today;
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
const channelPicker = el("channelPicker");
const channelToggle = channelPicker.querySelector("summary");

function positionChannelMenu() {
  if (!channelPicker.open) return;
  const bounds = channelToggle.getBoundingClientRect();
  const below = window.innerHeight - bounds.bottom - 16;
  const above = bounds.top - 16;
  const opensAbove = below < 280 && above > below;
  channelPicker.dataset.placement = opensAbove ? "above" : "below";
  channelPicker.style.setProperty("--picker-height", Math.min(352, Math.max(0, opensAbove ? above : below)) + "px");
}

channelPicker.addEventListener("toggle", () => {
  document.documentElement.classList.toggle("channel-menu-open", channelPicker.open);
  if (channelPicker.open) positionChannelMenu();
});
window.addEventListener("resize", positionChannelMenu);
document.addEventListener("click", event => {
  if (!channelPicker.contains(event.target)) channelPicker.open = false;
});
channelPicker.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    channelPicker.open = false;
    channelToggle.focus({preventScroll: true});
  }
});
initialize();
