"use strict";

const el = id => document.getElementById(id);
const number = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", {day: "2-digit", month: "short", timeZone: "UTC"});
const statusDate = new Intl.DateTimeFormat("en-GB", {day: "2-digit", month: "short", year: "numeric", timeZone: "UTC"});
const sharePercent = new Intl.NumberFormat("en-IN", {style: "percent", maximumFractionDigits: 1});
const palette = ["#6834b5", "#08745c", "#2364a6", "#a34d00", "#a5316e", "#617328", "#975796", "#a13f3b"];
const liveRefreshSpanMs = 30 * 86400000;
const selected = new Set(["indiatv"]);
const hiddenSeries = new Set();
const chartChannelReset = el("showAllChartChannels");
const overviewChart = el("overviewChart");
const overviewChartSlot = overviewChart.parentElement;
const overviewChartDialog = el("overviewChartDialog");
const expandOverviewChart = el("expandOverviewChart");
const overviewPlot = el("chart");
const overviewHoverReadout = el("overviewHoverReadout");
const overviewHoverPoint = el("overviewHoverPoint");
let options = [];
let calendar;
let rangeCalendar;
let draftRange;
let loadingCalendar = false;
let active;
let displayed;
let chart;
let channelShareChart;
let overviewLines = [];
let overviewTimes = [];
let overviewHover;
let controller;
let refreshTimer;
let liveVideosTimer;
let resumeRefresh;
const loadingMessages = new Map();

function renderLoading() {
  const overlay = el("dashboardLoading");
  const host = document.querySelector("#videoDetail:modal, #overviewChartDialog:modal") ||
    document.fullscreenElement || document.body;
  const message = Array.from(loadingMessages.values()).at(-1);
  if ((!message || overlay.parentNode !== host) && overlay.matches(":popover-open")) {
    overlay.hidePopover();
  }
  if (overlay.parentNode !== host) host.append(overlay);
  overlay.hidden = !message;
  if (message && el("dashboardLoadingLabel").textContent !== message) {
    el("dashboardLoadingLabel").textContent = message;
  }
  if (message && !overlay.matches(":popover-open") && overlay.showPopover) {
    overlay.popover = "manual";
    overlay.showPopover();
  }
}

function beginLoading(message) {
  const operation = Symbol();
  loadingMessages.set(operation, message);
  renderLoading();
  return () => {
    if (loadingMessages.delete(operation)) renderLoading();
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

function clearChannelShare() {
  channelShareChart?.destroy();
  channelShareChart = null;
  el("channelShareFrame").hidden = true;
}

async function refreshChannelShare(params, request, channels) {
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
    const colorByChannel = new Map(channels.map(({key}, index) => [key, palette[index % palette.length]]));
    const colors = slices.map(row => colorByChannel.get(row.key));
    const labels = slices.map(row => row.name + " · " + sharePercent.format(row.count / data.total));
    const timestamp = formatChartTime(data.date + "T" + data.time);
    statusLine.textContent = timestamp + " · " + format(data.total) + " across " + slices.length + " channels shown";
    const canvas = el("channelShareChart");
    canvas.setAttribute("aria-label", "Channel share at " + timestamp + ". " + labels.join(", "));
    el("channelShareFrame").hidden = false;
    channelShareChart = new Chart(canvas, {
      type: "pie",
      data: {labels, datasets: [{data: slices.map(row => row.count), backgroundColor: colors, borderColor: "#fff", borderWidth: 2}]},
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: {
          legend: {position: "bottom", onClick: null, labels: {usePointStyle: true}},
          tooltip: {callbacks: {label: item => labels[item.dataIndex] + " · " + format(item.raw) + " viewers"}},
        },
      },
    });
  } catch (error) {
    if (!request.signal.aborted) statusLine.textContent = channelShareChart
      ? "Refresh failed. Showing the previous channel share." : error.message;
  }
}

function hideOverviewReading() {
  if (!overviewHover) return;
  chart.dispatchAction({type: "downplay", seriesIndex: overviewHover.line});
  overviewHover = null;
  overviewHoverPoint.hidden = overviewHoverReadout.hidden = true;
}

function showOverviewReading({offsetX: x, offsetY: y}) {
  if (!chart.containPixel({gridIndex: 0}, [x, y])) {
    hideOverviewReading();
    return;
  }
  const minute = Math.round(chart.convertFromPixel({xAxisIndex: 0}, x));
  let closest;
  let distance = 20;
  overviewLines.forEach(([key, , values], line) => {
    const count = values[minute];
    if (count == null || hiddenSeries.has(key)) return;
    const [plotX, plotY] = chart.convertToPixel({seriesIndex: line}, [minute, count]);
    const candidate = Math.abs(plotY - y);
    if (candidate < distance) {
      distance = candidate;
      closest = {line, minute, count, x: plotX, y: plotY};
    }
  });
  if (!closest) {
    hideOverviewReading();
    return;
  }
  if (overviewHover?.line === closest.line && overviewHover.minute === minute) return;
  if (overviewHover?.line !== closest.line) {
    hideOverviewReading();
    chart.dispatchAction({type: "highlight", seriesIndex: closest.line});
  }
  overviewHover = closest;
  const color = palette[closest.line % palette.length];
  el("overviewHoverChannel").textContent = overviewLines[closest.line][1];
  el("overviewHoverViewers").textContent = format(closest.count) + " viewers";
  const band = displayed?.from === displayed?.to ? "" : "Band starting ";
  el("overviewHoverTime").textContent = band + stamp(overviewTimes[minute]) + " IST";
  overviewHoverPoint.style.left = closest.x + "px";
  overviewHoverPoint.style.top = closest.y + "px";
  overviewHoverPoint.style.backgroundColor = color;
  overviewHoverPoint.hidden = false;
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

function paintChart(data) {
  hideOverviewReading();
  const singleDay = displayed?.from === displayed?.to;
  overviewLines = data.channels.map(item => [item.key, item.name, data.channel_series[item.key]]);
  overviewTimes = data.trend.map(point => point[0]);
  for (const [id, value] of [["chartStart", data.range_start], ["chartEnd", data.range_end]]) {
    const time = el(id);
    time.textContent = formatChartTime(value);
    if (value) time.dateTime = value + "+05:30";
    else time.removeAttribute("datetime");
  }
  const legend = el("chartLegend");
  const focusedSeries = legend.contains(document.activeElement) ? document.activeElement.dataset.series : null;
  legend.replaceChildren();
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
    new ResizeObserver(() => {
      if (overviewPlot.clientWidth && overviewPlot.clientHeight) {
        hideOverviewReading();
        chart.resize();
      }
    }).observe(overviewPlot);
  }
  chart.setOption({
    animation: false,
    grid: {left: 6, right: 18, top: 14, bottom: 8, outerBoundsMode: "same", outerBoundsContain: "axisLabel"},
    xAxis: {type: "category", data: overviewTimes, boundaryGap: false,
      axisTick: {show: false}, axisLine: {lineStyle: {color: "#d8cfe4"}},
      axisLabel: {hideOverlap: true, showMinLabel: true, showMaxLabel: true, color: "#655773",
        formatter: value => {
          const time = value.slice(11, 16);
          return singleDay ? time : shortDate.format(new Date(value.slice(0, 10))) + "\n" + time;
        }}},
    yAxis: {type: "value", min: 0, splitNumber: 5,
      axisLabel: {color: "#655773", formatter: value => format(value)},
      splitLine: {lineStyle: {color: "#ebe4f3"}}},
    series: overviewLines.map(([key, title, values], index) => ({
      id: key, name: title, type: "line", data: hiddenSeries.has(key) ? [] : values,
      showSymbol: true, symbolSize: 5,
      symbol: (_value, {dataIndex}) => (
        values[dataIndex] != null && values[dataIndex - 1] == null && values[dataIndex + 1] == null ? "circle" : "none"
      ),
      connectNulls: false, lineStyle: {color: palette[index % palette.length], width: 1.8},
      itemStyle: {color: palette[index % palette.length]},
      emphasis: {focus: "series", lineStyle: {width: 3.2}},
      blur: {lineStyle: {opacity: 0.22}, itemStyle: {opacity: 0.22}},
    })),
  }, {notMerge: true});
  if (!data.observed_minutes) {
    legend.textContent = "No reported viewer counts for this selection.";
  } else {
    const updateReset = () => chartChannelReset.setAttribute("aria-disabled",
      String(!overviewLines.some(([key]) => hiddenSeries.has(key))));
    overviewLines.forEach(([key, label], index) => {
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
        updateOverviewChannels();
        updateReset();
      });
      legend.append(button);
      if (key === focusedSeries) button.focus({preventScroll: true});
    });
    updateReset();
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
  const multipleChannels = data.channels.length > 1;
  el("overviewMetrics").hidden = multipleChannels;
  if (!multipleChannels) {
    el("latest").textContent = format(data.latest_total);
    el("peak").textContent = format(data.peak_total);
    el("average").textContent = formatAverage(data.average_total);
    el("latestNote").textContent = data.latest_minute ? stamp(data.latest_minute) + " IST" : "";
    el("peakNote").textContent = data.peak_minute ? stamp(data.peak_minute) + " IST" : "";
  }
  el("chartNote").textContent = data.band === 1 ? "One-minute samples · IST" : "Peak minute in each " + data.band + "-minute band · IST";
  const breakdown = el("channelBreakdown");
  breakdown.hidden = !multipleChannels;
  if (!breakdown.hidden) paintTables(data);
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
  return active.to === calendar.today && Date.parse(active.to) - Date.parse(active.from) <= liveRefreshSpanMs;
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
  if (!request.signal.aborted && !refreshesAutomatically()) {
    liveVideosTimer = scheduleRefresh(() => refreshLiveVideos(params, request));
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
  const params = new URLSearchParams({from: active.from, to: active.to});
  for (const key of active.channels) params.append("channel", key);
  const insight = window.ytInsights?.selected() || null;
  const panel = el(insight ? "insightResults" : "reportResults");
  const endpoint = insight ? "/api/insights/" + insight : "/api/report";
  if (insight) window.ytInsights.addParams(params);
  else params.set("catalog", "all");
  const reportKey = endpoint + "?" + params;
  const previous = displayed?.key === reportKey;
  const foreground = !quiet || !previous;
  const finishLoading = foreground
    ? beginLoading(insight ? "Loading " + el("dashboardView").querySelector('[aria-current="page"]').textContent.toLowerCase() : "Loading report")
    : null;
  if (!previous) {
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
    if (!previous) {
      el("export").removeAttribute("href");
      el("export").setAttribute("aria-disabled", "true");
    }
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
      paint(result);
      params.delete("catalog");
      if (!previous || result.channels.length < 2) clearChannelShare();
      if (result.channels.length > 1) {
        refreshChannelShare(params, request, result.channels);
      } else {
        const liveParams = new URLSearchParams();
        if (result.channels.length === 1) liveParams.set("channel", result.channels[0].key);
        refreshLiveVideos(liveParams, request);
      }
      el("export").href = "/api/export?" + params;
      el("export").removeAttribute("aria-disabled");
    }
  } catch (error) {
    if (controller === request && error.name !== "AbortError") {
      status("Report unavailable", "warning");
      notice(error.message + (previous ? " The last successful report is still shown." : ""));
    }
  } finally {
    finishLoading?.();
    if (controller === request || panel.hidden) panel.setAttribute("aria-busy", "false");
    if (controller === request && refreshesAutomatically()) {
      refreshTimer = scheduleRefresh(() => load(true));
    }
  }
}

function apply(closePickers = true) {
  if (!draftRange) return;
  const {from, to} = draftRange;
  const delta = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (!(delta >= 0 && to <= calendar.today)) {
    notice("Choose a valid date range ending no later than today IST.");
    return;
  }
  active = {from, to, channels: [...selected]};
  if (closePickers) for (const picker of filterPickers) picker.open = false;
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
  const finishLoading = beginLoading("Loading dashboard");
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
          stageDateRange(picker.formatDate(dates[0], "Y-m-d"), picker.formatDate(dates.at(-1), "Y-m-d"), false);
          requestAnimationFrame(() => positionFilterMenu(el("datePicker")));
        }
      },
      onMonthChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
      onYearChange: () => requestAnimationFrame(() => positionFilterMenu(el("datePicker"))),
    });
    el("dateRangeHint").textContent = "Pick a day or select a start and end date.";
    stageDateRange(calendar.today, calendar.today);
    apply(false);
  } catch (error) {
    status("Archive unavailable", "warning");
    notice(error.message);
    el("reportResults").setAttribute("aria-busy", "false");
  } finally {
    finishLoading();
    loadingCalendar = false;
  }
}

el("channelSearch").addEventListener("input", () => updatePicker());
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
el("clearChannels").addEventListener("click", () => { selected.clear(); updatePicker(); updateFilterContext(); });
el("apply").addEventListener("click", () => draftRange ? apply() : initialize());
el("today").addEventListener("click", () => {
  if (!draftRange) return initialize();
  stageDateRange(calendar.today, calendar.today);
  apply();
});
const datePicker = el("datePicker");
const filterPickers = [datePicker, el("channelPicker"), el("accountPicker")];
const dateClose = el("closeDatePicker");

datePicker.querySelector("summary").addEventListener("click", () => {
  if (!datePicker.open && draftRange) rangeCalendar.setDate([draftRange.from, draftRange.to], false);
});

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
    const month = panel.querySelector(".flatpickr-monthDropdown-months");
    if (month) month.tabIndex = 0;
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
  const isHeaderMenu = picker.classList.contains("header-menu");
  picker.style.setProperty("--picker-height", Math.min(isHeaderMenu ? 640 : 352, Math.max(0, opensAbove ? above : below)) + "px");
  if (isHeaderMenu) {
    picker.style.setProperty("--header-menu-shift", "0px");
    const panel = picker.querySelector(".header-menu-panel").getBoundingClientRect();
    const shift = Math.max(0, 8 - panel.left);
    picker.style.setProperty("--header-menu-shift", shift + "px");
  }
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
    }
  }, true);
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
