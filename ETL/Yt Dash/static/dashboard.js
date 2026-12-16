"use strict";

const el = id => document.getElementById(id);
const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", {day: "2-digit", month: "short", timeZone: "UTC"});
const statusDate = new Intl.DateTimeFormat("en-GB", {day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"});
const sharePercent = new Intl.NumberFormat("en-IN", {style: "percent", maximumFractionDigits: 1});
const channelOrder = new Intl.Collator("en", {sensitivity: "base", numeric: true});
const chartFontFamily = getComputedStyle(document.documentElement).fontFamily;
if (window.Chart) Chart.defaults.font.family = chartFontFamily;
const channelColors = new Map([
  ["aajtak", "#00b050"],
  ["abpnews", "#0000ff"],
  ["tv9bharatvarsh", "#ff9900"],
  ["news18india", "#ff00ff"],
  ["indiatv", "#ff0000"],
  ["newsnation", "#800080"],
  ["zeenews", "#ffff00"],
  ["news24", "#00ffff"],
  ["indianews", "#808080"],
  ["republicbharat", "#963634"],
  ["timesnownavbharat", "#e15759"],
  ["ndtvindia", "#aa00ff"],
]);
const fallbackColors = ["#6834b5", "#08745c", "#2364a6", "#a34d00", "#a5316e", "#617328", "#975796", "#a13f3b"];
const liveRefreshSpanMs = 30 * 86400000;
const groupedBarDays = 7;
const defaultChannel = "indiatv";
const filtersStorageKey = "veto.youtube.filters:" + document.querySelector(".account-menu-email").textContent;
const applyButton = el("apply");
const resetFiltersButton = el("resetFilters");
const resetFiltersDialog = el("resetFiltersDialog");
// The API uses an omitted channel filter for all channels. An empty set is an unapplied draft.
let selected = new Set([defaultChannel]);
const hiddenSeries = new Set();
const chartChannelReset = el("showAllChartChannels");
const overviewChart = el("overviewChart");
const overviewChartSlot = overviewChart.parentElement;
const overviewChartDialog = el("overviewChartDialog");
const expandOverviewChart = el("expandOverviewChart");
const overviewPlot = el("chart");
const overviewHoverReadout = el("overviewHoverReadout");
const overviewHoverPoint = el("overviewHoverPoint");
const overviewViewButtons = overviewChart.querySelectorAll("[data-concurrency-view]");
const overviewMeasureButtons = overviewChart.querySelectorAll("[data-concurrency-measure]");
let options = [];
let calendar;
let rangeCalendar;
let draftRange;
let pickerPreset = null;
let pickerLastMinutes = null;
let loadingCalendar = false;
let active;
let displayed;
let chart;
let channelShareChart;
let overviewLines = [];
let overviewTimes = [];
let overviewHover;
let overviewData;
let overviewDateKey;
let overviewView = "timeline";
let overviewMeasure = "average";
let overviewUsesBars = false;
let controller;
let refreshTimer;
let liveVideosTimer;
let resumeRefresh;
const loadingOperations = new Set();

function channelColor(key, label = "") {
  const normalize = value => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const id = normalize(key);
  const assigned = channelColors.get(id) ?? channelColors.get(normalize(label));
  if (assigned) return assigned;
  let index = 0;
  for (const char of id) index = (index * 31 + char.charCodeAt(0)) % fallbackColors.length;
  return fallbackColors[index];
}

function renderLoading() {
  const overlay = el("dashboardLoading");
  const host = document.querySelector("#videoDetail:modal, #overviewChartDialog:modal") ||
    document.fullscreenElement || document.body;
  const operation = Array.from(loadingOperations).findLast(item => item.visible);
  if ((!operation || overlay.parentNode !== host) && overlay.matches(":popover-open")) {
    overlay.hidePopover();
  }
  if (overlay.parentNode !== host) host.append(overlay);
  overlay.hidden = !operation;
  const progress = operation?.progress;
  const percent = el("dashboardLoadingPercent");
  percent.hidden = !(progress?.elapsed >= 2 && progress.completed > 0 && progress.completed < progress.total);
  if (!percent.hidden) percent.textContent = Math.floor(100 * progress.completed / progress.total) + "%";
  if (operation && !overlay.matches(":popover-open") && overlay.showPopover) {
    overlay.popover = "manual";
    overlay.showPopover();
  }
}

function beginLoading(immediate = false) {
  const operation = {visible: immediate || !el("dashboardLoading").hidden, progress: null};
  loadingOperations.add(operation);
  const showTimer = operation.visible ? null : setTimeout(() => {
    operation.visible = true;
    renderLoading();
  }, 180);
  renderLoading();
  return {
    update(progress) {
      if (!loadingOperations.has(operation)) return;
      operation.progress = progress;
      renderLoading();
    },
    finish() {
      clearTimeout(showTimer);
      if (loadingOperations.delete(operation)) renderLoading();
    },
  };
}

function format(value) {
  return value == null ? "—" : number.format(value);
}

function formatAverage(value) {
  return format(value == null ? null : Math.round(value));
}

function stamp(value) {
  return value ? value.replace("T", " ").slice(0, 16) : "—";
}

function formatChartTime(value) {
  return value ? statusDate.format(new Date(value.slice(0, 10))) + " · " + value.slice(11, 19) + " IST" : "—";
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

function notice(text, retry) {
  const banner = el("notice");
  banner.textContent = text;
  banner.hidden = !text;
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "notice-retry";
    button.textContent = "Retry";
    button.onclick = retry;
    banner.append(" ", button);
  }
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

async function getWithProgress(url, signal, loading) {
  if (!loading || !window.crypto?.getRandomValues) return get(url, signal);
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const reportUrl = new URL(url, location.origin);
  reportUrl.searchParams.set("progress", id);
  let timer;
  let finished = false;
  async function poll() {
    try {
      const response = await fetch("/api/progress/" + id, {signal});
      if (response.ok) {
        const {progress} = await response.json();
        if (!finished && progress) loading.update(progress);
      }
    } catch {
      // The report request handles errors independently of progress polling.
    }
    if (!finished && !signal.aborted) timer = setTimeout(poll, 1000);
  }
  timer = setTimeout(poll, 500);
  try {
    return await get(reportUrl, signal);
  } finally {
    finished = true;
    clearTimeout(timer);
  }
}

function updatePicker() {
  const list = el("channelOptions");
  const focused = list.contains(document.activeElement) ? document.activeElement.value : null;
  list.replaceChildren();
  if (!options.length) list.textContent = "No channels in this period";
  for (const [key, label] of options) {
    const row = document.createElement("label");
    const input = document.createElement("input");
    const swatch = document.createElement("span");
    input.type = "checkbox";
    input.value = key;
    input.checked = selected === null || selected.has(key);
    input.addEventListener("change", () => {
      if (selected === null) selected = new Set(options.map(([channel]) => channel));
      if (input.checked) selected.add(key);
      else selected.delete(key);
      if (options.every(([channel]) => selected.has(channel))) selected = null;
      updateFilterDraft();
    });
    swatch.className = "channel-option-swatch";
    swatch.style.backgroundColor = channelColor(key, label);
    swatch.setAttribute("aria-hidden", "true");
    row.append(input, document.createTextNode(label), swatch);
    list.append(row);
    if (key === focused) input.focus({preventScroll: true});
  }
  if (focused && !options.some(([key]) => key === focused)) el("selectAllChannels").focus({preventScroll: true});
  updateSummary();
}

function updateSummary() {
  const all = selected === null;
  const count = all ? options.length : selected.size;
  const label = !all && count === 1 ? channelLabel(selected.values().next().value) : null;
  el("channelSummary").textContent = label || (all ? "All channels" : count ? number.format(count) + " selected" : "No channels selected");
  el("channelSelectionCount").textContent = options.length ? `${format(count)} of ${format(options.length)} selected` : "";
  const toggle = el("selectAllChannels");
  toggle.textContent = all ? "Clear all" : "Select all";
  toggle.setAttribute("aria-disabled", String(!options.length));
}

function channelLabel(key) {
  return options.find(([channel]) => channel === key)?.[1] ?? (key === defaultChannel ? "India TV" : key);
}

function defaultFilters() {
  return {from: calendar.today, to: calendar.today, fromTime: "00:00", toTime: "23:59",
    preset: 1, lastMinutes: null, channels: [defaultChannel]};
}

function draftFilters() {
  return {...draftRange, channels: selected === null ? [] : [...selected], empty: selected?.size === 0};
}

function sameFilters(left, right) {
  if (left.empty || left.preset !== right.preset || left.lastMinutes !== right.lastMinutes ||
      left.channels.length !== right.channels.length || left.channels.some(key => !right.channels.includes(key))) return false;
  return Boolean(left.preset || left.lastMinutes) || (left.from === right.from && left.to === right.to &&
    left.fromTime === right.fromTime && left.toTime === right.toTime);
}

function updateFilterDraft() {
  updateSummary();
  updateFilterContext();
  saveFilters();
}

function updateFilterContext() {
  if (displayed) {
    const {channels} = displayed;
    const names = channels.map(channelLabel);
    const scope = names.length === 0 ? "All channels" : names.length <= 2 ? names.join(", ") : names.length + " selected channels";
    el("reportSelection").textContent = "Showing " + rangeLabel(displayed) + " IST · " + scope;
  } else {
    el("reportSelection").textContent = "";
  }
  const pending = Boolean(active && draftRange && !sameFilters(draftFilters(), active));
  const custom = Boolean(active && !pending && !sameFilters(active, defaultFilters()));
  const noChannels = selected?.size === 0;
  const actionsChanged = applyButton.hidden === pending || resetFiltersButton.hidden === custom;
  applyButton.hidden = !pending;
  applyButton.disabled = noChannels;
  resetFiltersButton.hidden = !custom;
  el("filterPending").textContent = noChannels ? "Select at least one channel" : "";
  if (actionsChanged) requestAnimationFrame(() => filterPickers.forEach(positionFilterMenu));
}

function tableRow(body, values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = row.insertCell();
    if (value instanceof Node) cell.append(value);
    else cell.textContent = value;
  }
  body.append(row);
  return row;
}

const tableScrollObserver = new ResizeObserver(entries => {
  const scrollers = new Set(entries.map(({target}) => target.closest(".table-scroll")));
  for (const scroller of scrollers) {
    const heading = scroller.querySelector("thead");
    scroller.toggleAttribute("data-scrollable", scroller.scrollHeight > scroller.clientHeight);
    scroller.style.setProperty("--table-head-height", heading.offsetHeight + "px");
  }
});
for (const scroller of document.querySelectorAll(".table-scroll")) {
  tableScrollObserver.observe(scroller);
  tableScrollObserver.observe(scroller.querySelector("table"));
}

function emptyRow(body, text, columns) {
  const cell = body.insertRow().insertCell();
  cell.colSpan = columns;
  cell.textContent = text;
  cell.className = "empty-cell";
}

function paintTables(data) {
  const channels = el("channels");
  const scroller = channels.closest(".table-scroll");
  const scroll = scroller.scrollTop;
  channels.replaceChildren();
  const ranked = [...data.channels].sort((a, b) => (b.latest ?? -1) - (a.latest ?? -1));
  if (!ranked.length) emptyRow(channels, "No channels in this selection", 5);
  for (const item of ranked) {
    const name = document.createElement("strong");
    name.className = "channel-name";
    name.textContent = item.name;
    name.style.setProperty("--channel-color", channelColor(item.key, item.name));
    tableRow(channels, [name, format(item.latest), formatAverage(item.average), format(item.peak), tableStamp(item.last)]);
  }
  scroller.scrollTop = scroll;
}

function clearChannelShare() {
  channelShareChart?.destroy();
  channelShareChart = null;
  el("channelShareFrame").hidden = true;
  el("channelShareLegend")?.replaceChildren();
}

function prepareChannelShareFrame(canvas, frame) {
  // A running server can serve a cached template alongside newer static assets.
  let legend = el("channelShareLegend");
  if (!legend) {
    const plot = document.createElement("div");
    plot.className = "channel-share-plot";
    canvas.before(plot);
    plot.append(canvas);
    legend = document.createElement("ul");
    legend.id = "channelShareLegend";
    legend.className = "channel-share-legend";
    legend.setAttribute("aria-label", "Channels ranked by share");
    frame.append(legend);
  }
  return legend;
}

const shareSliceLabels = {
  id: "shareSliceLabels",
  afterDatasetsDraw(chart, _args, { percentages }) {
    const {ctx} = chart;
    const arcs = chart.getDatasetMeta(0).data;
    if (!arcs[0]?.outerRadius) return;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    arcs.forEach((arc, index) => {
      const {x, y, startAngle, endAngle, outerRadius} = arc;
      const sweep = endAngle - startAngle;
      if (sweep <= 0) return;
      const angle = startAngle + sweep / 2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const narrow = sweep < Math.PI / 2.5;
      const radius = outerRadius * (narrow ? .77 : .60);
      const label = percentages[index];
      let size = narrow ? Math.max(9, Math.min(13, outerRadius * .105))
        : Math.max(11, Math.min(24, outerRadius * .18));
      const fits = () => {
        ctx.font = `700 ${Math.round(size)}px "Segoe UI", Arial, sans-serif`;
        const halfWidth = ctx.measureText(label).width / 2 + 2;
        const halfHeight = size / 2 + 1;
        return [-halfWidth, halfWidth].every(px => [-halfHeight, halfHeight].every(py => {
          const along = radius + px * dx + py * dy;
          const across = py * dx - px * dy;
          return Math.abs(Math.atan2(across, along)) < sweep / 2
            && Math.hypot(along, across) < outerRadius - 2;
        }));
      };
      while (!fits()) {
        if (size <= 9) return;
        size = Math.max(9, size - 1);
      }
      const left = x + dx * radius;
      const top = y + dy * radius;
      ctx.save();
      ctx.strokeStyle = "#b8b5be";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1.4, size * .09);
      ctx.strokeText(label, left, top);
      ctx.fillStyle = "#000";
      ctx.fillText(label, left, top);
      ctx.restore();
    });
    ctx.restore();
  },
};

async function refreshChannelShare(params, request) {
  const statusLine = el("channelShareStatus");
  if (!channelShareChart) statusLine.textContent = "Loading channel share";
  try {
    const data = await get("/api/insights/share?" + params, request.signal);
    if (request.signal.aborted) return;
    clearChannelShare();
    const slices = data.rows.filter(row => row.count != null).sort((a, b) => b.count - a.count);
    if (slices.length < 2 || !data.total) {
      statusLine.textContent = data.time && data.total === 0
        ? "No viewers at the latest shared minute."
        : "No shared minute with counts for this selection.";
      return;
    }
    if (!window.Chart) {
      statusLine.textContent = "Channel share chart unavailable.";
      return;
    }
    const colors = slices.map(row => channelColor(row.key, row.name));
    const sliceColors = colors.map(color => {
      const channels = color.slice(1).match(/../g);
      return "#" + channels.map(channel =>
        Math.round(parseInt(channel, 16) * .86).toString(16).padStart(2, "0")).join("");
    });
    const percentages = slices.map(row => sharePercent.format(row.count / data.total));
    const positiveCount = slices.filter(row => row.count > 0).length;
    const minimumAngle = Math.min(18, 144 / positiveCount);
    // Reserve room for small labels, then divide the remaining angle by actual share.
    const displayAngles = slices.map(row => row.count > 0
      ? minimumAngle + (360 - minimumAngle * positiveCount) * row.count / data.total : 0);
    const timestamp = formatChartTime(data.date + "T" + data.time);
    statusLine.textContent = timestamp + " · " + format(data.total) + " across " + slices.length
      + " channels shown" + (positiveCount > 1 ? " · Slice widths adjusted for readability" : "");
    const canvas = el("channelShareChart");
    const frame = el("channelShareFrame");
    const legend = prepareChannelShareFrame(canvas, frame);
    canvas.setAttribute("aria-label", "Channel share pie chart at " + timestamp + ". Small slices are widened for readability.");
    frame.hidden = false;
    channelShareChart = new Chart(canvas, {
      type: "pie",
      plugins: [shareSliceLabels],
      data: {labels: slices.map(row => row.name), datasets: [{data: displayAngles,
        backgroundColor: sliceColors, borderColor: "rgba(49, 40, 63, .45)", borderWidth: 1,
        borderJoinStyle: "round"}]},
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, events: [],
        layout: {padding: 14},
        plugins: {
          legend: {display: false},
          shareSliceLabels: {percentages},
          tooltip: {enabled: false},
        },
      },
    });
    slices.forEach((row, index) => {
      const item = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "channel-share-swatch";
      dot.style.backgroundColor = colors[index];
      dot.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.textContent = row.name;
      const share = document.createElement("strong");
      share.textContent = percentages[index];
      item.append(dot, name, share);
      legend.append(item);
    });
  } catch (error) {
    if (!request.signal.aborted) statusLine.textContent = channelShareChart
      ? "Refresh failed. Showing the previous channel share." : error.message;
  }
}

function hideOverviewReading() {
  if (!overviewHover) return;
  if (!overviewUsesBars) chart.dispatchAction({type: "downplay", seriesIndex: overviewHover.line});
  overviewHover = null;
  overviewHoverPoint.hidden = overviewHoverReadout.hidden = true;
}

function showOverviewReading({offsetX: x, offsetY: y}) {
  if (overviewUsesBars) return;
  if (!chart.containPixel({gridIndex: 0}, [x, y])) {
    hideOverviewReading();
    return;
  }
  const index = Math.round(chart.convertFromPixel({xAxisIndex: 0}, x));
  let closest;
  let distance = 20;
  overviewLines.forEach(([key, , values], line) => {
    const count = values[index];
    if (count == null || hiddenSeries.has(key)) return;
    const [plotX, plotY] = chart.convertToPixel({seriesIndex: line}, [index, count]);
    const candidate = Math.abs(plotY - y);
    if (candidate < distance) {
      distance = candidate;
      closest = {line, index, count, x: plotX, y: plotY};
    }
  });
  if (!closest) {
    hideOverviewReading();
    return;
  }
  paintOverviewReading(closest);
}

function showOverviewBarReading({seriesIndex: line, dataIndex: index, value: count, event}) {
  if (overviewUsesBars && count != null && event) {
    paintOverviewReading({line, index, count, x: event.offsetX, y: event.offsetY});
  }
}

function paintOverviewReading(closest) {
  const {line, index} = closest;
  if (overviewHover?.line === closest.line && overviewHover.index === index) return;
  if (overviewHover?.line !== closest.line) {
    hideOverviewReading();
    if (!overviewUsesBars) chart.dispatchAction({type: "highlight", seriesIndex: line});
  }
  overviewHover = closest;
  const [, title, , color, coverage] = overviewLines[closest.line];
  el("overviewHoverChannel").textContent = title;
  el("overviewHoverViewers").textContent = formatAverage(closest.count) + " viewers";
  const period = overviewTimes[index];
  const hoverTime = el("overviewHoverTime");
  if (overviewView === "hourly") hoverTime.textContent = period + "–" + period.slice(0, 2) + ":59 IST";
  else if (overviewView === "daily") hoverTime.textContent = statusDate.format(new Date(period)) + (period === calendar.today ? " · Partial day" : "");
  else hoverTime.textContent = (overviewData.band > 1 ? "Band starting " : "") + stamp(period) + " IST";
  const coverageLine = el("overviewHoverCoverage");
  coverageLine.hidden = !coverage;
  if (coverage) coverageLine.textContent = format(coverage[index]) + " reported minutes";
  overviewHoverPoint.style.left = closest.x + "px";
  overviewHoverPoint.style.top = closest.y + "px";
  overviewHoverPoint.style.backgroundColor = color;
  overviewHoverPoint.hidden = overviewUsesBars;
  overviewHoverReadout.hidden = false;
  const width = overviewHoverReadout.offsetWidth;
  const height = overviewHoverReadout.offsetHeight;
  const left = closest.x + width + 12 < overviewPlot.clientWidth ? closest.x + 12 : closest.x - width - 12;
  const top = closest.y - height - 12 >= 6 ? closest.y - height - 12 : closest.y + 12;
  overviewHoverReadout.style.left = Math.max(6, left) + "px";
  overviewHoverReadout.style.top = Math.max(6, Math.min(top, overviewPlot.clientHeight - height - 6)) + "px";
}

function updateOverviewChannels() {
  hideOverviewReading();
  chart.setOption({series: overviewLines.map(([key, , values]) => ({
    id: key, data: hiddenSeries.has(key) ? [] : values,
  }))});
}

function clockLabel(minute) {
  return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
}

function paintChart(data) {
  hideOverviewReading();
  const {from, to, fromTime, toTime, lastMinutes} = displayed;
  const singleDay = from === to;
  const fullDay = wholeDays(displayed);
  const dateKey = from + "/" + to + "/" + (lastMinutes || fromTime + "/" + toTime);
  if (overviewDateKey !== dateKey) {
    const briefWindow = !fullDay && Date.parse(to + "T" + toTime + "Z") - Date.parse(from + "T" + fromTime + "Z") < 86400000;
    overviewView = singleDay || briefWindow ? "timeline" : "daily";
    overviewMeasure = "average";
    overviewDateKey = dateKey;
  }
  overviewData = data;
  const timeline = overviewView === "timeline";
  const hourly = overviewView === "hourly";
  const peak = overviewMeasure === "peak";
  for (const button of overviewViewButtons) {
    button.hidden = singleDay && button.dataset.concurrencyView === "daily";
    button.setAttribute("aria-pressed", String(button.dataset.concurrencyView === overviewView));
  }
  el("chartMeasure").hidden = timeline;
  for (const button of overviewMeasureButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.concurrencyMeasure === overviewMeasure));
  }

  const note = timeline ? (data.band === 1 ? "One-minute samples · IST" : "Peak minute in each " + data.band + "-minute band · IST") :
    (peak ? "Highest reported minute" : "Average across reported minutes") + (hourly ? " by IST hour across selected dates" : " per IST day");
  el("chartNote").textContent = note + (to === calendar.today && fullDay ? " · Today is partial" : "");
  overviewPlot.setAttribute("aria-label", "YouTube concurrency by channel. " + note);

  const padToDay = timeline && singleDay && fullDay;
  const padding = padToDay ? Array(Math.max(0, 1440 - data.trend.length)).fill(null) : [];
  overviewTimes = timeline ? (padToDay ? Array.from({length: 1440}, (_, i) => from + "T" + clockLabel(i)) : data.trend.map(point => point[0])) :
    (hourly ? Array.from({length: 24}, (_, hour) => clockLabel(hour * 60)) : data.summary_dates);
  overviewUsesBars = overviewView === "daily" && overviewTimes.length <= groupedBarDays;
  overviewLines = data.channels.map(({key, name}) => {
    const color = channelColor(key, name);
    if (timeline) return [key, name, data.channel_series[key].concat(padding), color];
    const bins = data.channel_summaries[key][overviewView];
    return [key, name, bins.map(bin => bin?.[overviewMeasure] ?? null), color, bins.map(bin => bin?.minutes ?? 0)];
  });

  const chartStart = timeline ? data.range_start : from;
  const chartEnd = timeline ? (padToDay ? to + "T23:59" : data.range_end) : to;
  const labelTime = timeline || !fullDay;
  for (const [id, value] of [["chartStart", chartStart], ["chartEnd", chartEnd]]) {
    const time = el(id);
    const boundary = !timeline && labelTime ? value + "T" + (id === "chartStart" ? fromTime : toTime) : value;
    time.textContent = labelTime ? formatChartTime(boundary) : statusDate.format(new Date(boundary));
    if (boundary) time.dateTime = labelTime ? boundary + "+05:30" : boundary;
    else time.removeAttribute("datetime");
  }
  const legend = el("chartLegend");
  const focusedSeries = legend.contains(document.activeElement) ? document.activeElement.dataset.series : null;
  legend.replaceChildren();
  chartChannelReset.hidden = overviewLines.length < 2;
  chartChannelReset.setAttribute("aria-disabled", "true");
  if (!window.echarts) {
    legend.textContent = "Chart unavailable. The tables and CSV are available.";
    return;
  }
  if (!chart) {
    chart = echarts.init(overviewPlot, null, {renderer: "canvas"});
    chart.getZr().on("mousemove", showOverviewReading);
    chart.getZr().on("click", showOverviewReading);
    chart.getZr().on("globalout", hideOverviewReading);
    chart.on("mouseover", "series.bar", showOverviewBarReading);
    chart.on("click", "series.bar", showOverviewBarReading);
    chart.on("mouseout", "series.bar", hideOverviewReading);
    new ResizeObserver(() => {
      if (overviewPlot.clientWidth && overviewPlot.clientHeight) {
        hideOverviewReading();
        chart.resize();
      }
    }).observe(overviewPlot);
  }
  chart.setOption({
    animation: false,
    textStyle: {fontFamily: chartFontFamily},
    grid: {left: 6, right: 18, top: 14, bottom: 8, outerBoundsMode: "same", outerBoundsContain: "axisLabel"},
    xAxis: {type: "category", data: overviewTimes, boundaryGap: overviewUsesBars,
      axisTick: {show: false}, axisLine: {lineStyle: {color: "#d8cfe4"}},
      axisLabel: {hideOverlap: true, showMinLabel: true, showMaxLabel: true, color: "#655773",
        interval: timeline ? "auto" : Math.max(0, Math.ceil(overviewTimes.length / 12) - 1),
        formatter: value => {
          if (hourly) return value;
          if (!timeline) return shortDate.format(new Date(value));
          const time = value.slice(11, 16);
          return singleDay ? time : shortDate.format(new Date(value.slice(0, 10))) + "\n" + time;
        }}},
    yAxis: {type: "value", min: 0, splitNumber: 5,
      axisLabel: {color: "#655773", formatter: value => format(value)},
      splitLine: {lineStyle: {color: "#ebe4f3"}}},
    series: overviewLines.map(([key, title, values, color]) => {
      const series = {id: key, name: title, data: hiddenSeries.has(key) ? [] : values, itemStyle: {color}};
      if (overviewUsesBars) return {
        ...series, type: "bar", barMaxWidth: 32, barGap: "12%", barCategoryGap: "25%",
        emphasis: {focus: "series", itemStyle: {color}},
      };
      return {
        ...series, type: "line", showSymbol: true, symbolSize: timeline ? 5 : 7,
        symbol: !timeline && values.length <= 62 ? "circle" : (_value, {dataIndex}) => (
          values[dataIndex] != null && values[dataIndex - 1] == null && values[dataIndex + 1] == null ? "circle" : "none"
        ),
        connectNulls: false, lineStyle: {color, width: 1.8},
        emphasis: {focus: "series", lineStyle: {width: 3.2}},
        blur: {lineStyle: {opacity: 0.22}, itemStyle: {opacity: 0.22}},
      };
    }),
  }, {notMerge: true});
  if (!data.observed_minutes) {
    legend.textContent = "No reported viewer counts for this selection.";
  } else {
    const updateReset = () => chartChannelReset.setAttribute("aria-disabled",
      String(!overviewLines.some(([key]) => hiddenSeries.has(key))));
    overviewLines.forEach(([key, label, , color]) => {
      const button = document.createElement("button");
      const swatch = document.createElement("span");
      button.type = "button";
      button.dataset.series = key;
      button.setAttribute("aria-pressed", String(!hiddenSeries.has(key)));
      swatch.className = "swatch";
      swatch.style.backgroundColor = color;
      swatch.setAttribute("aria-hidden", "true");
      button.append(swatch, label);
      button.addEventListener("click", () => {
        const visible = hiddenSeries.delete(key);
        if (!visible) hiddenSeries.add(key);
        button.setAttribute("aria-pressed", String(visible));
        updateOverviewChannels();
        updateReset();
      });
      legend.append(button);
      if (key === focusedSeries) button.focus({preventScroll: true});
    });
    updateReset();
  }
}

for (const button of overviewViewButtons) {
  button.addEventListener("click", () => {
    if (!overviewData || overviewView === button.dataset.concurrencyView) return;
    overviewView = button.dataset.concurrencyView;
    paintChart(overviewData);
  });
}

for (const button of overviewMeasureButtons) {
  button.addEventListener("click", () => {
    if (!overviewData || overviewMeasure === button.dataset.concurrencyMeasure) return;
    overviewMeasure = button.dataset.concurrencyMeasure;
    paintChart(overviewData);
  });
}

function paintReportContext(data) {
  const knownOptions = new Map([...options, ...data.options]);
  for (const key of [...active.channels, ...(selected ?? [])]) {
    if (!knownOptions.has(key)) knownOptions.set(key, channelLabel(key));
  }
  const nextOptions = [...knownOptions].sort(([, first], [, second]) => channelOrder.compare(first, second));
  if (JSON.stringify(options) !== JSON.stringify(nextOptions) || !options.length) {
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
    const state = includesLiveMinute(displayed, data.now) ? (age < 5 ? "live" : "warning") : "";
    status("Data through " + statusDate.format(new Date(through.slice(0, 10))) + ", " + through.slice(11, 16) + " IST", state);
  }
}

function paint(data, historical) {
  const multipleChannels = data.channels.length > 1;
  el("overviewMetrics").hidden = multipleChannels;
  el("currentLiveVideosMetric").hidden = historical;
  if (!multipleChannels) {
    el("latestHeading").textContent = historical ? "Last recorded concurrency" : "Live Concurrency";
    el("latest").textContent = format(data.latest_total);
    el("peak").textContent = format(data.peak_total);
    el("average").textContent = formatAverage(data.average_total);
    el("latestNote").textContent = data.latest_minute ? stamp(data.latest_minute) + " IST" : "";
    el("peakNote").textContent = data.peak_minute ? stamp(data.peak_minute) + " IST" : "";
  }
  const breakdown = el("channelBreakdown");
  breakdown.hidden = !multipleChannels;
  if (!breakdown.hidden) {
    el("channelLatestHeading").textContent = historical ? "Last recorded" : "Latest reported";
    el("channelBreakdownNote").textContent = historical
      ? "Last recorded shows each channel’s final reported count in the selected dates."
      : "Latest sample times may differ. Averages use reported minutes per channel.";
    paintTables(data);
  }
  el("videoHeading").textContent = historical ? "Videos in selected dates" : "Live videos";
  el("videoListNote").textContent = historical
    ? "Sorted by peak viewers. Current counts appear when today is included."
    : "Select a title to explore its timeline. Sorted by peak viewers.";
  if (historical) window.ytVideoExplorer.updateLive([]);
  window.ytVideoExplorer.paint(data.videos, displayed);
  paintChart(data);
}

function scheduleRefresh(callback) {
  return setTimeout(() => {
    if (document.hidden) resumeRefresh = callback;
    else callback();
  }, 30000);
}

function refreshesAutomatically() {
  return Boolean(active.lastMinutes || (active.to === calendar.today &&
    (active.preset || includesLiveMinute(active, istMinute())) &&
    Date.parse(active.to) - Date.parse(active.from) <= liveRefreshSpanMs));
}

async function refreshLiveVideos(params, request) {
  try {
    const live = await get("/api/live-videos?" + params, request.signal);
    if (request.signal.aborted) return;
    window.ytVideoExplorer.updateLive(live.readings ?? []);
    const partial = live.checked < live.channels;
    el("videos").textContent = live.count == null || (partial && live.count === 0)
      ? format(null) : format(live.count) + (partial ? "+" : "");
    el("liveVideosNote").textContent = live.as_of
      ? live.as_of.slice(11) + " IST" + (partial ? " · " + live.checked + "/" + live.channels + " channels fully checked" : " · selected channels")
      : "No recent live status";
  } catch {
    if (request.signal.aborted) return;
    window.ytVideoExplorer.updateLive([]);
    el("videos").textContent = format(null);
    el("liveVideosNote").textContent = "Live status unavailable";
  }
  if (!request.signal.aborted && !refreshesAutomatically()) {
    liveVideosTimer = scheduleRefresh(() => {
      if (!includesLiveMinute(active, istMinute())) load(true);
      else refreshLiveVideos(params, request);
    });
  }
}

async function load(quiet = false) {
  if (!active) return;
  clearTimeout(refreshTimer);
  clearTimeout(liveVideosTimer);
  resumeRefresh = null;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  const params = reportParameters(active, true);
  const insight = window.ytInsights?.selected() || null;
  const panel = el(insight ? "insightResults" : "reportResults");
  const endpoint = insight ? "/api/insights/" + insight : "/api/report";
  if (insight) window.ytInsights.addParams(params);
  else params.set("catalog", "all");
  const reportKey = endpoint + "?" + params;
  const previous = displayed?.key === reportKey;
  const retainReport = panel.dataset.ready === "true" && displayed?.endpoint === endpoint;
  const foreground = !quiet || !previous;
  const loading = foreground ? beginLoading() : null;
  if (!previous && !retainReport) {
    window.ytVideoExplorer.reset();
    displayed = null;
    panel.dataset.ready = "false";
    el("videos").textContent = format(null);
    el("liveVideosNote").textContent = "Checking current status";
    updateFilterContext();
  }
  if (foreground) {
    status("Loading report", "loading");
    panel.setAttribute("aria-busy", "true");
    notice("");
    if (!previous && !retainReport) {
      el("export").removeAttribute("href");
      el("export").setAttribute("aria-disabled", "true");
    }
  }
  try {
    const result = await getWithProgress(reportKey, request.signal, loading);
    if (controller !== request) return;
    const today = result.now.slice(0, 10);
    if (today !== calendar.today) {
      const previous = calendar.today;
      calendar.today = today;
      rangeCalendar.set("maxDate", today);
      if (active.preset && active.to === previous) {
        active = resolveRelativeRange(active);
        if (draftRange.preset && draftRange.to === previous) stageDateRange(resolveRelativeRange(draftRange), false);
        else updateTodayShortcut();
        return load(true);
      }
      if (draftRange.preset && draftRange.to === previous) stageDateRange(resolveRelativeRange(draftRange), false);
      else updateTodayShortcut();
    }
    if (!previous && retainReport && !insight) {
      window.ytVideoExplorer.reset();
      el("videos").textContent = format(null);
    }
    displayed = {...active, ...result.selection, key: reportKey, endpoint};
    paintReportContext(result);
    panel.dataset.ready = "true";
    if (insight) window.ytInsights.paint(insight, result);
    else {
      const historical = !includesLiveMinute(displayed, result.now);
      paint(result, historical);
      const displayedParams = reportParameters(displayed);
      const channelParams = new URLSearchParams();
      for (const channel of result.channels) channelParams.append("channel", channel.key);
      if (!previous || result.channels.length < 2) clearChannelShare();
      if (result.channels.length > 1) {
        const shareParams = new URLSearchParams(displayedParams);
        if (!shareParams.has("channel")) {
          for (const key of channelParams.getAll("channel")) shareParams.append("channel", key);
        }
        refreshChannelShare(shareParams, request);
      }
      if (!historical) refreshLiveVideos(channelParams, request);
      el("export").href = "/api/export?" + displayedParams;
      el("export").removeAttribute("aria-disabled");
    }
  } catch (error) {
    if (controller === request && error.name !== "AbortError") {
      status("Report unavailable", "warning");
      notice(error.message + (retainReport ? " The previous report is still shown." : ""), () => load());
    }
  } finally {
    loading?.finish();
    if (controller === request || panel.hidden) panel.setAttribute("aria-busy", "false");
    if (controller === request && refreshesAutomatically()) {
      refreshTimer = scheduleRefresh(() => load(true));
    }
  }
}

function apply() {
  if (!active || !draftRange || sameFilters(draftFilters(), active) || selected?.size === 0) return;
  const {from, to} = draftRange;
  const delta = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (!(delta >= 0 && (draftRange.lastMinutes || to <= calendar.today))) {
    notice("Choose a valid date range ending no later than today IST.");
    return;
  }
  active = {...draftRange, channels: selected === null ? [] : [...selected]};
  for (const picker of filterPickers) picker.open = false;
  updateFilterContext();
  saveFilters();
  (resetFiltersButton.hidden ? datePicker.querySelector("summary") : resetFiltersButton).focus({preventScroll: true});
  load();
}

function datePresetStart(days) {
  const start = new Date(Date.parse(calendar.today) - (days - 1) * 86400000).toISOString().slice(0, 10);
  const earliest = calendar.dates[0] || calendar.today;
  return start < earliest ? earliest : start;
}

function istMinute(timestamp = Date.now()) {
  return new Date(timestamp + 330 * 60000).toISOString().slice(0, 16);
}

function resolveRelativeRange(range) {
  if (range.preset) return {...range, from: datePresetStart(range.preset), to: calendar.today};
  if (range.lastMinutes) {
    const now = Date.now();
    const start = istMinute(now - (range.lastMinutes - 1) * 60000);
    const end = istMinute(now);
    return {...range, from: start.slice(0, 10), to: end.slice(0, 10), fromTime: start.slice(11), toTime: end.slice(11)};
  }
  return range;
}

function restoreFilter(value, isDraft = false) {
  if (!value || !Array.isArray(value.channels) || value.channels.length > 100 ||
      value.channels.some(channel => typeof channel !== "string" || !channel || channel.length > 100)) return null;
  const {from, to, fromTime, toTime, preset = null, lastMinutes = null} = value;
  const channels = [...new Set(value.channels)];
  const empty = isDraft && value.empty === true && channels.length === 0;
  if (preset !== null && ![1, 7, 30].includes(preset)) return null;
  if (lastMinutes !== null && (!Number.isInteger(lastMinutes) || lastMinutes < 1 || lastMinutes > 2880 || preset !== null)) return null;
  if (preset === null && lastMinutes === null) {
    const validDay = day => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= "2000-01-01" &&
      Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
    const validClock = clock => typeof clock === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(clock);
    if (!validDay(from) || !validDay(to) || from > to || to > calendar.today ||
        !validClock(fromTime) || !validClock(toTime) || (from === to && fromTime > toTime)) return null;
  }
  return resolveRelativeRange({from, to, fromTime: preset ? "00:00" : fromTime,
    toTime: preset ? "23:59" : toTime, preset, lastMinutes, channels, empty});
}

function readSavedFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(filtersStorageKey));
    return {applied: restoreFilter(saved?.applied), draft: restoreFilter(saved?.draft, true)};
  } catch {
    return {};
  }
}

function saveFilters() {
  if (!active || !draftRange) return;
  try {
    const draft = draftFilters();
    if (sameFilters(active, defaultFilters()) && sameFilters(draft, active)) localStorage.removeItem(filtersStorageKey);
    else localStorage.setItem(filtersStorageKey, JSON.stringify({applied: active, draft}));
  } catch {
    // The dashboard still works when browser storage is unavailable.
  }
}

function wholeDays({fromTime, toTime}) {
  return fromTime === "00:00" && toTime === "23:59";
}

function includesLiveMinute(range, now) {
  const minute = now.slice(0, 16);
  return range.from + "T" + range.fromTime <= minute && minute <= range.to + "T" + range.toTime;
}

function rangeLabel(range) {
  const {from, to, fromTime, toTime} = range;
  const end = statusDate.format(new Date(to));
  const start = (from.slice(0, 4) === to.slice(0, 4) ? shortDate : statusDate).format(new Date(from));
  if (wholeDays(range)) return from === to ? end : start + " – " + end;
  return from === to ? end + " · " + fromTime + "–" + toTime : start + " " + fromTime + " – " + end + " " + toTime;
}

function reportParameters(range, rolling = false) {
  const params = new URLSearchParams({from: range.from, to: range.to});
  if (rolling && range.lastMinutes) params.set("last_minutes", range.lastMinutes);
  else if (!wholeDays(range)) {
    params.set("from_time", range.fromTime);
    params.set("to_time", range.toTime);
  }
  for (const key of range.channels) params.append("channel", key);
  return params;
}

function updateTodayShortcut() {
  todayShortcut.hidden = !draftRange.lastMinutes && wholeDays(draftRange) &&
    draftRange.from === calendar.today && draftRange.to === calendar.today;
}

function stageDateRange({from, to, preset = null, fromTime = "00:00", toTime = "23:59", lastMinutes = null}, persist = true) {
  draftRange = {from, to, preset, fromTime, toTime, lastMinutes};
  if (!lastMinutes || from >= (calendar.dates[0] || calendar.today)) rangeCalendar.setDate([from, to], false);
  const quick = lastMinutes && datePicker.querySelector(`[data-quick-minutes="${lastMinutes}"]`);
  el("dateRangeValue").textContent = quick ? quick.textContent : rangeLabel(draftRange);
  updateTodayShortcut();
  if (persist) updateFilterDraft();
  else {
    updateSummary();
    updateFilterContext();
  }
}

async function initialize() {
  if (loadingCalendar) return;
  loadingCalendar = true;
  const loading = beginLoading(true);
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
        if (dates.length) {
          showPickerDates(picker.formatDate(dates[0], "Y-m-d"), picker.formatDate(dates.at(-1), "Y-m-d"));
          markQuickRange();
          requestAnimationFrame(() => positionFilterMenu(el("datePicker")));
        }
      },
      onMonthChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
      onYearChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
      onDayCreate(_dates, _value, _picker, day) {
        day.setAttribute("role", "button");
        const disabled = day.matches(".flatpickr-disabled, .notAllowed");
        if (disabled) day.setAttribute("aria-disabled", "true");
        else day.setAttribute("aria-pressed", String(day.classList.contains("selected")));
      },
    });
    const saved = readSavedFilters();
    active = saved.applied ?? defaultFilters();
    const staged = saved.draft ?? active;
    selected = staged.empty || staged.channels.length ? new Set(staged.channels) : null;
    stageDateRange(staged);
    load();
  } catch (error) {
    status("Archive unavailable", "warning");
    notice(error.message, initialize);
    el("reportResults").setAttribute("aria-busy", "false");
  } finally {
    loading.finish();
    loadingCalendar = false;
  }
}

function updateOverviewChartSize() {
  const expanded = document.fullscreenElement === overviewChart || overviewChartDialog.open;
  expandOverviewChart.textContent = expanded ? "Exit full screen" : "Expand chart";
  expandOverviewChart.setAttribute("aria-expanded", String(expanded));
  hideOverviewReading();
  renderLoading();
}

expandOverviewChart.addEventListener("click", async () => {
  if (document.fullscreenElement === overviewChart) {
    await document.exitFullscreen();
    return;
  }
  if (overviewChartDialog.open) {
    overviewChartDialog.close();
    return;
  }
  if (document.fullscreenEnabled) {
    try {
      await overviewChart.requestFullscreen();
      return;
    } catch {
      // Some browsers and embedded dashboards only allow an in-page dialog.
    }
  }
  overviewChartDialog.append(overviewChart);
  overviewChartDialog.showModal();
  updateOverviewChartSize();
  expandOverviewChart.focus({preventScroll: true});
});
document.addEventListener("fullscreenchange", updateOverviewChartSize);
overviewChartDialog.addEventListener("close", () => {
  overviewChartSlot.append(overviewChart);
  updateOverviewChartSize();
  expandOverviewChart.focus({preventScroll: true});
});

chartChannelReset.addEventListener("click", () => {
  if (chartChannelReset.getAttribute("aria-disabled") === "true") return;
  hiddenSeries.clear();
  el("chartLegend").querySelectorAll("button").forEach(button => {
    button.setAttribute("aria-pressed", "true");
  });
  updateOverviewChannels();
  chartChannelReset.setAttribute("aria-disabled", "true");
});
el("selectAllChannels").addEventListener("click", () => {
  if (!options.length) return;
  selected = selected === null ? new Set() : null;
  for (const input of el("channelOptions").querySelectorAll("input")) input.checked = selected === null;
  updateFilterDraft();
});
const datePicker = el("datePicker");
const todayShortcut = el("todayShortcut");
const filterPickers = [datePicker, el("channelPicker"), el("accountPicker")];
const dateClose = el("closeDatePicker");
const quickRanges = datePicker.querySelectorAll("[data-quick-day], [data-quick-minutes]");
const fromDate = el("rangeFromDate");
const toDate = el("rangeToDate");
const fromClock = el("rangeFromTime");
const toClock = el("rangeToTime");
const clockInputs = [fromClock, toClock];
const dateRangeError = el("dateRangeError");
const calendarHost = el("calendarHost");

function setCalendarTabStop(preferred) {
  const days = [...calendarHost.querySelectorAll(".flatpickr-day:not(.flatpickr-disabled, .notAllowed, .hidden)")];
  const target = days.includes(preferred) ? preferred :
    days.find(day => day.matches(".selected")) || days.find(day => day.matches(".today")) || days[0];
  for (const day of days) day.tabIndex = day === target ? 0 : -1;
}

calendarHost.addEventListener("focusin", event => {
  if (event.target.matches(".flatpickr-day")) setCalendarTabStop(event.target);
});

function markQuickRange(preset = null, lastMinutes = null) {
  pickerPreset = preset;
  pickerLastMinutes = lastMinutes;
  dateRangeError.hidden = true;
  clockInputs.forEach(input => input.removeAttribute("aria-invalid"));
  for (const button of quickRanges) {
    const selected = lastMinutes !== null && Number(button.dataset.quickMinutes) === lastMinutes ||
      preset !== null && button.dataset.quickDay === (preset === 1 ? "today" : String(preset));
    button.setAttribute("aria-pressed", String(selected));
  }
}

function showPickerDates(from, to) {
  for (const [label, day] of [[fromDate, from], [toDate, to]]) {
    label.dateTime = day;
    label.textContent = statusDate.format(new Date(day));
  }
}

function showDateControls(range) {
  showPickerDates(range.from, range.to);
  fromClock.value = range.fromTime;
  toClock.value = range.toTime;
  rangeCalendar.setDate([range.from, range.to], false);
  setCalendarTabStop();
  markQuickRange(range.preset, range.lastMinutes);
}

function readPickerClock(input) {
  const clock = input.value.trim().replace(/^(\d{1,2})(\d{2})$/, "$1:$2");
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(clock);
  return match && Number(match[1]) <= 23 ? match[1].padStart(2, "0") + ":" + match[2] : null;
}

function showDateError(message, input) {
  dateRangeError.textContent = message;
  dateRangeError.hidden = false;
  if (input) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
  }
  return false;
}

function commitDateControls() {
  const from = fromDate.dateTime;
  const to = toDate.dateTime;
  const fromTime = readPickerClock(fromClock);
  const toTime = readPickerClock(toClock);
  if (!fromTime || !toTime) return showDateError("Enter a 24-hour time, such as 17:30.", !fromTime ? fromClock : toClock);
  if (from === to && fromTime > toTime) return showDateError("Choose a To time at or after the From time.", toClock);
  if (!pickerLastMinutes && (from < (calendar.dates[0] || calendar.today) || to > calendar.today)) {
    return showDateError("Choose dates within the available date range.");
  }
  if (!pickerLastMinutes && from + "T" + fromTime > istMinute()) {
    return showDateError("Choose a From time that has already started in IST.", fromClock);
  }
  const preset = typeof pickerPreset === "number" ? pickerPreset : null;
  stageDateRange({from, to, preset, fromTime, toTime, lastMinutes: pickerLastMinutes});
  return true;
}

for (const input of clockInputs) {
  input.addEventListener("input", () => markQuickRange());
  input.addEventListener("blur", () => {
    const clock = readPickerClock(input);
    if (clock) input.value = clock;
  });
}

for (const button of quickRanges) {
  button.addEventListener("click", () => {
    if (!draftRange) return;
    const lastMinutes = Number(button.dataset.quickMinutes);
    if (lastMinutes) {
      showDateControls(resolveRelativeRange({preset: null, lastMinutes}));
    } else {
      const day = button.dataset.quickDay;
      const preset = day === "today" ? 1 : day === "yesterday" ? day : Number(day);
      const to = preset === "yesterday" ? datePresetStart(2) : calendar.today;
      showDateControls({from: preset === "yesterday" ? to : datePresetStart(preset),
                        to, fromTime: "00:00", toTime: "23:59", preset, lastMinutes: null});
    }
  });
}

el("dateRangeForm").addEventListener("submit", event => {
  event.preventDefault();
  if (!draftRange || !commitDateControls()) return;
  closeFilterMenu(datePicker);
  if (!applyButton.hidden && !applyButton.disabled) applyButton.focus({preventScroll: true});
});
applyButton.addEventListener("click", apply);
resetFiltersButton.addEventListener("click", () => {
  resetFiltersDialog.returnValue = "";
  resetFiltersDialog.showModal();
});
resetFiltersDialog.addEventListener("close", () => {
  if (resetFiltersDialog.returnValue !== "reset") return;
  active = defaultFilters();
  selected = new Set(active.channels);
  updatePicker();
  stageDateRange(active);
  datePicker.querySelector("summary").focus({preventScroll: true});
  load();
});

datePicker.querySelector("summary").addEventListener("click", () => {
  if (datePicker.open || !draftRange) return;
  const shown = draftRange.lastMinutes && displayed?.lastMinutes === draftRange.lastMinutes
    ? displayed : draftRange;
  showDateControls(shown);
});

todayShortcut.addEventListener("click", () => {
  if (!draftRange) return;
  stageDateRange(defaultFilters());
  (applyButton.hidden || applyButton.disabled ? datePicker.querySelector("summary") : applyButton).focus({preventScroll: true});
});

function positionFilterMenu(picker) {
  if (!picker.open) return;
  const panel = picker.querySelector(".picker-panel");
  panel.style.removeProperty("--picker-shift");
  const bounds = picker.querySelector("summary").getBoundingClientRect();
  const headerBottom = picker.closest("header").getBoundingClientRect().bottom;
  const belowTop = Math.max(bounds.bottom, headerBottom);
  const below = window.innerHeight - belowTop - 16;
  const above = bounds.top - 16;
  picker.style.setProperty("--picker-offset", belowTop - bounds.bottom + "px");
  if (picker.id === "datePicker") {
    const month = panel.querySelector(".flatpickr-monthDropdown-months");
    if (month) month.tabIndex = 0;
    setCalendarTabStop(document.activeElement);
    picker.dataset.placement = "below";
    if (panel.offsetHeight > below && panel.offsetHeight <= above) {
      picker.dataset.placement = "above";
    } else if (panel.offsetHeight > below) {
      picker.dataset.placement = "overlay";
      const left = Math.max(8, Math.min(bounds.left, document.documentElement.clientWidth - panel.offsetWidth - 8));
      const top = Math.max(8, Math.min(belowTop + 6, window.innerHeight - panel.offsetHeight - 8));
      panel.style.setProperty("--date-panel-left", left + "px");
      panel.style.setProperty("--date-panel-top", top + "px");
      return;
    }
  } else {
    const opensAbove = below < 280 && above > below;
    picker.dataset.placement = opensAbove ? "above" : "below";
    const heightLimit = picker.classList.contains("header-menu") ? 640 : 352;
    picker.style.setProperty("--picker-height", Math.min(heightLimit, Math.max(0, opensAbove ? above : below)) + "px");
  }
  const panelBounds = panel.getBoundingClientRect();
  const panelLeft = Math.max(8, Math.min(panelBounds.left, document.documentElement.clientWidth - panelBounds.width - 8));
  panel.style.setProperty("--picker-shift", panelLeft - panelBounds.left + "px");
}

function closeFilterMenu(picker) {
  picker.open = false;
  picker.querySelector("summary").focus({preventScroll: true});
}

dateClose.addEventListener("click", () => closeFilterMenu(datePicker));

for (const picker of filterPickers) {
  picker.addEventListener("toggle", () => {
    if (picker.open) {
      for (const other of filterPickers) if (other !== picker) other.open = false;
      positionFilterMenu(picker);
    }
    document.documentElement.classList.toggle("filter-menu-open", filterPickers.some(item => item.open));
  });
  picker.addEventListener("keydown", event => {
    const month = event.target.closest(".flatpickr-monthDropdown-months");
    if (month && (event.key !== "Escape" || month.matches(":is(:open)"))) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeFilterMenu(picker);
    } else if (event.key === "Tab" && event.shiftKey && event.target.matches(".flatpickr-day")) {
      // The inline widget's source input is hidden. Let the browser tab back to the month controls.
      event.stopPropagation();
    }
  }, true);
  picker.addEventListener("focusout", event => {
    if (picker.open && event.relatedTarget && !picker.contains(event.relatedTarget)) picker.open = false;
  });
}
window.addEventListener("resize", () => filterPickers.forEach(positionFilterMenu));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && resumeRefresh) {
    const refresh = resumeRefresh;
    resumeRefresh = null;
    refresh();
  }
});
document.addEventListener("click", event => {
  const path = event.composedPath();
  for (const picker of filterPickers) if (!path.includes(picker)) picker.open = false;
});
initialize();
