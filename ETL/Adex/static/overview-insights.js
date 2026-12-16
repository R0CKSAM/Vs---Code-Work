"use strict";

const overviewColors = new Map([
  ["India TV", "#b72329"], ["Aaj Tak", "#168057"], ["ABP News", "#3154a6"],
  ["News18 India", "#6941a1"], ["TV9 Bharatvarsh", "#b6640b"],
]);
const overviewPlot = document.getElementById("overviewTrendChart");
const overviewTrendLegend = document.getElementById("overviewTrendLegend");
const overviewHiddenChannels = new Set();
const compactFct = new Intl.NumberFormat("en-IN", {notation: "compact", maximumFractionDigits: 1});
let overviewChart;
let overviewTrend;
let overviewReading;
let overviewInsightReport;
let overviewMetric = "seconds";
let overviewAdvertiserMode = "top";

function overviewColor(channel) {
  return overviewColors.get(channel) ?? `hsl(${channelHue(channel)} 48% 36%)`;
}

function overviewDelta(value, points = false) {
  if (value == null) return "";
  const formatted = points ? `${new Intl.NumberFormat("en-IN", {maximumFractionDigits: 2}).format(Math.abs(value * 100))} pp`
    : share.format(Math.abs(value));
  return (value > 0 ? "+" : value < 0 ? "−" : "") + formatted;
}

function overviewTrendPoints(insights) {
  return insights.trend.length === 1 ? [...insights.prior_trend, ...insights.trend] : insights.trend;
}

function renderOverviewInsights(result, error = "") {
  overviewInsightReport = result;
  el("overviewMetrics").replaceChildren();
  el("overviewRanking").replaceChildren();
  el("overviewAdvertisers").replaceChildren();
  el("overviewTrendData").hidden = true;
  if (!result) {
    hideOverviewReading();
    overviewChart?.clear();
    overviewTrend = null;
    overviewPlot.hidden = true;
    overviewTrendLegend.replaceChildren();
    el("overviewTrendScope").textContent = "";
    el("overviewTrendEmpty").hidden = el("overviewRankingEmpty").hidden = el("overviewAdvertisersEmpty").hidden = !error;
    el("overviewTrendEmpty").textContent = error;
    el("overviewRankingEmpty").textContent = error ? "Ranking unavailable." : "";
    el("overviewAdvertisersEmpty").textContent = error ? "Advertisers unavailable." : "";
    return;
  }
  const {insights} = result;
  const months = insights.trend;
  const period = months.length ? dateLabel(months[0].month, months.at(-1).month) : "";
  el("overviewScope").textContent = [period, `${number.format(result.channels.length)} reporting channels`,
    !insights.complete && months.length ? "Incomplete channel coverage" : ""].filter(Boolean).join(" · ");
  renderOverviewKpis(result);
  renderOverviewTrend();
  renderOverviewRanking();
  renderOverviewAdvertisers();
}

function renderOverviewKpis(result) {
  const {insights} = result;
  const scopeAvailable = insights.focus_in_scope && Boolean(insights.trend.length);
  const focus = insights.focus_row;
  const seconds = scopeAvailable && (focus || insights.focus_complete) ? focus?.fct_seconds ?? 0 : null;
  const accounts = scopeAvailable && (focus || insights.focus_complete) ? focus?.clients ?? 0 : null;
  const focusShare = seconds != null && result.market_seconds ? seconds / result.market_seconds : null;
  const missed = scopeAvailable && insights.complete && result.channels.some(row => row.channel !== insights.focus)
    && insights.focus_complete ? result.market_clients - (accounts ?? 0) : null;
  const comparison = insights.comparison;
  const span = comparison ? `${dateLabel(comparison.current[0], comparison.current.at(-1))} vs ${dateLabel(comparison.prior[0], comparison.prior.at(-1))}` : "";
  const definitions = [
    ["airtime", "India TV FCT seconds", seconds, fct, comparison?.growth, scopeAvailable ? "Airtime in the selected period" : "India TV outside this report"],
    ["share", "India TV FCT share", focusShare, share, comparison?.share_change, "Of selected channels’ FCT"],
    ["clients", "Active advertisers", accounts, number, null, "Distinct on India TV"],
    ["missed", "Missed advertisers", missed, number, null, "On selected peers, absent on India TV"],
  ];
  el("overviewMetrics").replaceChildren(...definitions.map(([tone, title, value, format, delta, description]) => {
    const card = node("section", "", `overview-kpi kpi-${tone}`);
    card.append(node("h2", title), node("strong", value == null ? "—" : format.format(value)));
    if (delta != null) {
      const label = node("span", overviewDelta(delta, tone === "share"), "overview-delta");
      label.dataset.change = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
      card.append(label, node("p", span));
    } else {
      card.append(node("p", description));
    }
    return card;
  }));
}

function renderOverviewTrend() {
  if (!overviewInsightReport) return;
  hideOverviewReading();
  const {insights} = overviewInsightReport;
  const points = overviewTrendPoints(insights);
  const channels = insights.chart_channels;
  const single = insights.trend.length === 1;
  const empty = el("overviewTrendEmpty");
  const metric = overviewMetric === "shares" ? "FCT share" : "FCT seconds";
  const useful = points.some(point => point[overviewMetric].some(value => value != null));
  const available = useful && Boolean(window.echarts);
  overviewPlot.hidden = !available;
  empty.hidden = available;
  el("overviewTrendData").hidden = !useful;
  const context = single ? "Same month last year" : "Calendar month";
  const cap = overviewInsightReport.channels.length > 5 ? " · Showing up to five channels" : "";
  const coverage = points.some(point => !point.covered) ? " · Missing coverage shown as gaps" : "";
  el("overviewTrendScope").textContent = channels.length ? context + cap + coverage : "";
  overviewPlot.setAttribute("aria-label", `${metric} by channel. Use Trend data for exact values.`);
  if (!available) {
    overviewChart?.clear();
    overviewTrend = null;
    overviewTrendLegend.replaceChildren();
    empty.textContent = useful ? "Chart unavailable. Use Trend data to see the figures."
      : "No reported FCT for this chart and selection.";
    return;
  }
  for (const channel of overviewHiddenChannels) {
    if (!channels.includes(channel)) overviewHiddenChannels.delete(channel);
  }
  if (channels.every(channel => overviewHiddenChannels.has(channel))) overviewHiddenChannels.clear();
  const lines = channels.map((channel, index) => ({
    channel, color: overviewColor(channel), width: channel === insights.focus ? 2.6 : 1.65,
    values: points.map(point => point[overviewMetric][index]),
  }));
  overviewTrend = {points, lines, single, metric, format: overviewMetric === "shares" ? share : fct};
  if (!overviewChart) initOverviewChart();
  overviewChart.resize();
  overviewChart.setOption({
    animation: false,
    textStyle: {fontFamily: getComputedStyle(overviewPlot).fontFamily},
    grid: {left: 3, right: 14, top: 14, bottom: 5, outerBoundsMode: "same", outerBoundsContain: "axisLabel"},
    xAxis: {type: "category", data: points.map(point => monthLabel(point.month)), boundaryGap: single,
      axisTick: {show: false}, axisLine: {lineStyle: {color: "#cfddda"}},
      axisLabel: {hideOverlap: true, showMinLabel: true, showMaxLabel: true, color: "#526976", margin: 9}},
    yAxis: {type: "value", min: 0, splitNumber: 5, axisLabel: {color: "#526976",
      formatter: value => (overviewMetric === "shares" ? share : compactFct).format(value)},
    splitLine: {lineStyle: {color: "#e5eeeb"}}},
    series: lines.map(({channel, color, width, values}) => {
      const common = {id: channel, name: channel, data: overviewHiddenChannels.has(channel) ? values.map(() => null) : values,
        itemStyle: {color}, emphasis: {focus: "series"}};
      if (single) return {...common, type: "bar", barMaxWidth: 38, barGap: "14%",
        itemStyle: {color, borderRadius: [4, 4, 0, 0]}, blur: {itemStyle: {opacity: .28}}};
      return {...common, type: "line", silent: true, connectNulls: false, showSymbol: true, symbolSize: 5,
        symbol: (_value, {dataIndex}) => points.length <= 12 ||
          (values[dataIndex - 1] == null && values[dataIndex + 1] == null) ? "circle" : "none",
        lineStyle: {color, width}, emphasis: {disabled: true}};
    }),
  }, {notMerge: true});
  renderOverviewLegend(lines);
}

function renderOverviewLegend(lines) {
  const focused = document.activeElement?.dataset.overviewChannel;
  const buttons = lines.map(({channel, color}) => {
    const button = node("button", channel);
    button.type = "button";
    button.dataset.overviewChannel = channel;
    const visible = !overviewHiddenChannels.has(channel);
    const lastVisible = visible && lines.length - overviewHiddenChannels.size === 1;
    button.setAttribute("aria-pressed", String(visible));
    if (lastVisible) button.setAttribute("aria-disabled", "true");
    const swatch = node("span", "");
    swatch.setAttribute("aria-hidden", "true");
    swatch.style.backgroundColor = color;
    button.prepend(swatch);
    button.onclick = () => {
      if (visible && !lastVisible) overviewHiddenChannels.add(channel);
      else if (!visible) overviewHiddenChannels.delete(channel);
      else return;
      renderOverviewTrend();
    };
    return button;
  });
  overviewTrendLegend.replaceChildren(...buttons);
  if (focused) buttons.find(button => button.dataset.overviewChannel === focused)?.focus({preventScroll: true});
}

function initOverviewChart() {
  overviewChart = echarts.init(overviewPlot, null, {renderer: "canvas"});
  overviewChart.getZr().on("mousemove", trackOverviewLine);
  overviewChart.getZr().on("click", trackOverviewLine);
  overviewChart.getZr().on("globalout", hideOverviewReading);
  overviewChart.on("mouseover", "series.bar", trackOverviewBar);
  overviewChart.on("click", "series.bar", trackOverviewBar);
  overviewChart.on("mouseout", "series.bar", hideOverviewReading);
  new ResizeObserver(() => {
    if (!overviewPlot.clientWidth || !overviewPlot.clientHeight) return;
    hideOverviewReading();
    overviewChart.resize();
  }).observe(overviewPlot);
}

function hideOverviewReading() {
  if (overviewReading) emphasizeOverviewSeries(null);
  overviewReading = null;
  el("overviewTrendReadout").hidden = el("overviewTrendGuide").hidden = el("overviewTrendPoint").hidden = true;
}

function emphasizeOverviewSeries(activeIndex) {
  if (overviewTrend.single) {
    if (overviewReading) overviewChart.dispatchAction({type: "downplay", seriesIndex: overviewReading.seriesIndex});
    if (activeIndex != null) overviewChart.dispatchAction({type: "highlight", seriesIndex: activeIndex});
    return;
  }
  overviewChart.setOption({
    series: overviewTrend.lines.map(({channel, color, width}, index) => {
      const active = index === activeIndex;
      const opacity = activeIndex == null || active ? 1 : .25;
      return {id: channel, z: active ? 4 : 2, lineStyle: {color, width: active ? 3.4 : width, opacity},
        itemStyle: {color, opacity}};
    }),
  }, {silent: true});
}

function trackOverviewLine({offsetX, offsetY}) {
  if (!overviewTrend || overviewTrend.single) return;
  if (!overviewChart.containPixel({gridIndex: 0}, [offsetX, offsetY])) {
    hideOverviewReading();
    return;
  }
  const month = Math.round(overviewChart.convertFromPixel({xAxisIndex: 0}, offsetX));
  let closest;
  let distance = Infinity;
  for (const [seriesIndex, line] of overviewTrend.lines.entries()) {
    const value = line.values[month];
    if (value == null || overviewHiddenChannels.has(line.channel)) continue;
    const [x, y] = overviewChart.convertToPixel({seriesIndex}, [month, value]);
    if (Math.abs(y - offsetY) >= distance) continue;
    distance = Math.abs(y - offsetY);
    closest = {seriesIndex, month, value, x, y};
  }
  if (closest) showOverviewReading(closest);
  else hideOverviewReading();
}

function trackOverviewBar({seriesIndex, dataIndex, value, event}) {
  if (overviewTrend?.single && value != null && event) {
    showOverviewReading({seriesIndex, month: dataIndex, value, x: event.offsetX, y: event.offsetY});
  }
}

function showOverviewReading(reading, announce = false) {
  const {seriesIndex, month, value, x, y} = reading;
  if (overviewReading?.seriesIndex === seriesIndex && overviewReading.month === month && !announce) return;
  if (overviewReading?.seriesIndex !== seriesIndex) {
    emphasizeOverviewSeries(seriesIndex);
  }
  overviewReading = reading;
  const channel = overviewTrend.lines[seriesIndex];
  const period = monthLabel(overviewTrend.points[month].month);
  const amount = `${overviewTrend.format.format(value)} ${overviewMetric === "shares" ? "share" : "FCT sec."}`;
  el("overviewReadoutChannel").textContent = channel.channel;
  el("overviewReadoutChannel").style.color = channel.color;
  el("overviewReadoutValue").textContent = amount;
  el("overviewReadoutMonth").textContent = period;
  const guide = el("overviewTrendGuide");
  const point = el("overviewTrendPoint");
  guide.style.left = x + "px";
  point.style.left = x + "px";
  point.style.top = y + "px";
  point.style.backgroundColor = channel.color;
  guide.hidden = point.hidden = overviewTrend.single;
  const readout = el("overviewTrendReadout");
  readout.hidden = false;
  const {offsetWidth: width, offsetHeight: height} = readout;
  const left = x + width + 12 <= overviewPlot.clientWidth ? x + 12 : x - width - 12;
  const top = y - height - 10 >= 6 ? y - height - 10 : y + 10;
  readout.style.left = Math.max(6, Math.min(left, overviewPlot.clientWidth - width - 6)) + "px";
  readout.style.top = Math.max(6, Math.min(top, overviewPlot.clientHeight - height - 6)) + "px";
  if (announce) el("overviewTrendAnnouncement").textContent = `${channel.channel}, ${period}, ${amount}`;
}

overviewPlot.addEventListener("keydown", event => {
  if (!overviewTrend) return;
  if (event.key === "Escape") {
    if (overviewReading) {
      event.preventDefault();
      hideOverviewReading();
    }
    return;
  }
  const step = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1}[event.key];
  if (!step) return;
  event.preventDefault();
  const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
  const {points, lines} = overviewTrend;
  const start = overviewReading ? overviewReading.month + (horizontal ? step : 0) : horizontal && step < 0 ? points.length - 1 : 0;
  for (let month = start; month >= 0 && month < points.length; month += horizontal ? step : 1) {
    const series = lines.flatMap((line, index) =>
      line.values[month] == null || overviewHiddenChannels.has(line.channel) ? [] : [index]);
    if (!series.length) continue;
    const previous = series.indexOf(overviewReading?.seriesIndex);
    const seriesIndex = previous < 0 ? series[0]
      : horizontal ? series[previous] : series[(previous + step + series.length) % series.length];
    const value = lines[seriesIndex].values[month];
    const [x, y] = overviewChart.convertToPixel({seriesIndex}, [month, value]);
    showOverviewReading({seriesIndex, month, value, x, y}, true);
    break;
  }
});
overviewPlot.addEventListener("blur", hideOverviewReading);

function overviewBar(label, value, largest, {onClick, focus = false, color, mix = null, suffix = "", details = []} = {}) {
  const line = node("li", "", "overview-bar");
  if (focus) line.classList.add("overview-bar-focus");
  const heading = node(onClick ? "button" : "span", label, onClick ? "drill-link" : "");
  if (onClick) {
    heading.type = "button";
    heading.onclick = onClick;
  } else if (details.length) line.tabIndex = 0;
  const bar = node("span", "", "overview-bar-track");
  bar.setAttribute("aria-hidden", "true");
  const fill = node("span", "", "overview-bar-fill");
  fill.style.width = `${100 * value / largest}%`;
  if (mix === null) {
    fill.style.backgroundColor = color;
  } else {
    const own = node("span", "", "overview-bar-own");
    own.style.width = `${100 * mix}%`;
    const peer = node("span", "", "overview-bar-peer");
    if (mix < 1) fill.append(own, peer);
    else fill.append(own);
  }
  bar.append(fill);
  const amount = node("span", fct.format(value), "overview-bar-value");
  if (suffix) amount.append(node("small", suffix));
  line.append(heading, amount, bar);
  if (details.length) {
    const readout = node("span", "", "overview-readout overview-bar-readout");
    readout.setAttribute("aria-hidden", "true");
    readout.append(node("strong", label));
    for (const [name, amount] of details) {
      const item = node("span", "");
      item.append(node("span", name), node("b", amount));
      readout.append(item);
    }
    if (onClick) heading.setAttribute("aria-label", `Open ${label} · ${details.map(row => row.join(" ")).join(" · ")}`);
    line.append(readout);
  }
  return line;
}

function renderOverviewRanking() {
  const channels = overviewInsightReport.channels;
  const focus = overviewInsightReport.insights.focus;
  const rows = channels.slice(0, 6);
  const index = channels.findIndex(row => row.channel === focus);
  if (index >= 6) rows.push(channels[index]);
  const maximum = Math.max(1, rows[0]?.fct_seconds ?? 0);
  el("overviewRankScope").textContent = index >= 0
    ? `India TV ranks ${number.format(index + 1)} of ${number.format(channels.length)}` : "FCT seconds and share";
  el("overviewRanking").replaceChildren(...rows.map(row => overviewBar(row.channel, row.fct_seconds, maximum, {
    focus: row.channel === focus, color: overviewColor(row.channel),
    suffix: row.fct_share == null ? "" : share.format(row.fct_share / 100),
    details: [["FCT seconds", fct.format(row.fct_seconds)], ["FCT share", row.fct_share == null ? "—" : share.format(row.fct_share / 100)]],
  })));
  const empty = el("overviewRankingEmpty");
  empty.hidden = rows.length > 0;
  empty.textContent = "No channels match these filters.";
}

function renderOverviewAdvertisers() {
  if (!overviewInsightReport) return;
  const {insights, channels} = overviewInsightReport;
  const canCompare = insights.focus_in_scope && insights.complete && insights.focus_complete &&
    channels.some(row => row.channel !== insights.focus);
  if (!canCompare) overviewAdvertiserMode = "top";
  for (const button of document.querySelectorAll("[data-overview-advertisers]")) {
    button.hidden = button.dataset.overviewAdvertisers === "missed" && !canCompare;
    button.setAttribute("aria-pressed", String(button.dataset.overviewAdvertisers === overviewAdvertiserMode));
  }
  const rows = insights.advertisers[overviewAdvertiserMode];
  const maximum = Math.max(1, rows[0] ? rows[0].focus + rows[0].peers : 0);
  el("overviewAdvertisers").replaceChildren(...rows.map(row => {
    const total = row.focus + row.peers;
    return overviewBar(row.name, total, maximum, {onClick: () => openDrill(row.name, "client", row.key),
      mix: row.focus / total, details: [["India TV FCT sec.", fct.format(row.focus)], ["Selected peers FCT sec.", fct.format(row.peers)]]});
  }));
  const empty = el("overviewAdvertisersEmpty");
  empty.hidden = rows.length > 0;
  empty.textContent = overviewAdvertiserMode === "missed" ? "No missed advertisers in this selection." : "No advertisers match these filters.";
}

function openOverviewTrendData() {
  if (!overviewInsightReport) return;
  const {insights} = overviewInsightReport;
  const points = overviewTrendPoints(insights);
  const headings = ["Month", "Channel", "FCT seconds", "FCT share (%)"];
  const rows = points.flatMap(point => insights.chart_channels.map((channel, index) => [
    monthLabel(point.month), channel, point.seconds[index],
    point.shares[index] == null ? null : point.shares[index] * 100,
  ]));
  const title = "Monthly FCT by channel";
  drillRequest?.abort();
  el("drillTitle").textContent = title;
  el("drillStatus").textContent = "— indicates unavailable data.";
  el("drillStatus").classList.remove("loading-inline");
  const head = node("tr", "");
  head.append(...headings.map((heading, index) => node("th", heading, index > 1 ? "number" : "")));
  el("drillHead").replaceChildren(head);
  el("drillRows").replaceChildren(...rows.map(([month, channel, seconds, percent]) => {
    const row = node("tr", "");
    row.append(node("td", month), node("td", channel),
      node("td", seconds == null ? "—" : fct.format(seconds), "number"),
      node("td", percent == null ? "—" : share.format(percent / 100), "number"));
    return row;
  }));
  drillExport = {name: "Adex Monthly Channel FCT.csv", headings, rows};
  el("drillCsv").disabled = !rows.length;
  el("advertiserDrill").showModal();
}

document.getElementById("overviewTrendData").onclick = openOverviewTrendData;
for (const button of document.querySelectorAll("[data-overview-metric]")) button.onclick = () => {
  overviewMetric = button.dataset.overviewMetric;
  for (const toggle of document.querySelectorAll("[data-overview-metric]")) {
    toggle.setAttribute("aria-pressed", String(toggle === button));
  }
  renderOverviewTrend();
};
for (const button of document.querySelectorAll("[data-overview-advertisers]")) button.onclick = () => {
  overviewAdvertiserMode = button.dataset.overviewAdvertisers;
  renderOverviewAdvertisers();
};
