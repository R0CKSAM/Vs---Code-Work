"use strict";

const overviewColors = new Map([
  ["India TV", "#b72329"], ["Aaj Tak", "#168057"], ["ABP News", "#3154a6"],
  ["News18 India", "#6941a1"], ["TV9 Bharatvarsh", "#b6640b"],
]);
const overviewPlot = document.getElementById("overviewTrendChart");
const overviewTrendLegend = document.getElementById("overviewTrendLegend");
const overviewBuyerTiles = document.querySelectorAll("[data-overview-buyers]");
const overviewBuyerLimit = 3;
const overviewHiddenChannels = new Set();
const compactKpi = new Intl.NumberFormat("en-US", {notation: "compact", maximumFractionDigits: 1});
let overviewChart;
let overviewTrend;
let overviewReading;
let overviewInsightReport;
let overviewMetric = "seconds";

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

function overviewPeriodComparison(periods) {
  if (!periods) return "";
  const {current, prior} = periods;
  const label = months => {
    const first = months[0], last = months.at(-1);
    return first !== last && first.slice(0, 4) === last.slice(0, 4)
      ? `${monthLabel(first).split(" ")[0]}–${monthLabel(last)}`
      : dateLabel(first, last);
  };
  return `${label(current)} vs ${label(prior)}`;
}

function renderOverviewInsights(result, error = "") {
  overviewInsightReport = result;
  el("overviewLead").hidden = el("overviewDrivers").hidden = true;
  el("overviewMetrics").replaceChildren();
  el("overviewRanking").replaceChildren();
  renderOverviewAdvertisers(result, error);
  el("overviewTrendData").hidden = true;
  if (!result) {
    el("overviewRankScope").textContent = "";
    hideOverviewReading();
    overviewChart?.clear();
    overviewTrend = null;
    overviewPlot.hidden = true;
    overviewTrendLegend.replaceChildren();
    el("overviewTrendScope").textContent = "";
    el("overviewTrendEmpty").hidden = el("overviewRankingEmpty").hidden = !error;
    el("overviewTrendEmpty").textContent = error;
    el("overviewRankingEmpty").textContent = error ? "Ranking unavailable." : "";
    return;
  }
  const {insights} = result;
  renderOverviewLead(result);
  const drivers = overviewDiscovery(insights);
  el("overviewMetrics").replaceChildren(...drivers.map(makeOverviewKpi));
  el("overviewDrivers").hidden = !drivers.length;
  renderOverviewTrend();
  renderOverviewRanking();
}

function overviewDiscovery(insights) {
  if (!insights.focus_in_scope || !insights.trend.length) return [];
  const {exclusive, top_clients: topClients, top_client_share: topShare, zones, movement} = insights.discovery;
  const zone = zones.find(row => row.name !== "Unassigned");
  const percent = value => share.format(value / 100);
  const nameColumn = {heading: "Advertiser"};
  const secondsColumn = {heading: "FCT seconds", format: value => fct.format(value)};
  const shareColumn = {heading: "Share of India TV FCT (%)", format: percent};
  const span = overviewPeriodComparison(movement);
  const total = insights.focus_row?.fct_seconds ?? 0;
  const active = insights.focus_row?.clients ?? 0;
  const topSeconds = topClients.reduce((sum, row) => sum + row.seconds, 0);
  return [
    {
      tone: "clients", title: "Exclusive advertisers", value: exclusive?.length,
      ratio: exclusive && active ? exclusive.length / active : null, basis: "of India TV clients",
      noteAmount: exclusive?.reduce((sum, row) => sum + row.seconds, 0),
      note: exclusive ? "FCT sec. on India TV" : "Requires comparable coverage and at least one peer",
      open: exclusive?.length ? () => openOverviewData("Exclusive advertisers",
        "Positive FCT on India TV and zero FCT on selected peers in the applied filters.",
        [nameColumn, secondsColumn], exclusive.map(row => [row.name, row.seconds])) : null,
    },
    {
      tone: "share", title: "Top 5 India TV advertisers", value: topClients.length ? topSeconds : null,
      ratio: topShare, basis: "of India TV FCT",
      note: topClients.length ? `FCT sec. from ${topClients.length} advertisers`
        : "No FCT for named advertisers in this selection",
      open: topClients.length ? () => openOverviewData("Top India TV advertisers",
        "Ranked by India TV FCT. Shares use all India TV FCT in the applied filters.",
        [nameColumn, secondsColumn, shareColumn],
        topClients.map(row => [row.name, row.seconds, 100 * row.seconds / total])) : null,
    },
    {
      tone: "airtime", title: "Strongest sales zone", value: zone?.name ?? "—",
      ratio: zone?.share, basis: "of India TV FCT",
      noteAmount: zone?.seconds,
      note: zone ? "FCT sec." : "No FCT for an assigned zone in this selection",
      open: zones.length ? () => openOverviewData("India TV FCT by sales zone",
        "The strongest zone is the assigned zone with the most FCT. Share uses total FCT, including unassigned zones.",
        [{heading: "Zone"}, secondsColumn, shareColumn], zones.map(row => [row.name, row.seconds, 100 * row.share])) : null,
    },
    {
      tone: "missed", title: "Advertiser retention",
      ratio: movement?.retention, basis: "of prior buyers retained",
      value: movement ? `${number.format(movement.new)} new · ${number.format(movement.lapsed)} lapsed` : "—",
      note: movement ? span : "Requires the same reported months one year apart",
      open: movement?.clients.length ? () => openOverviewData("India TV advertiser movement",
        `${span} · Retention is the share of prior-period India TV buyers with positive FCT in both periods. This list shows buyers with positive FCT in just one period.`,
        [nameColumn, {heading: "Status"}, {heading: "Current FCT seconds", format: value => fct.format(value)},
          {heading: "Prior FCT seconds", format: value => fct.format(value)}],
        movement.clients.map(row => [row.name, row.status, row.current, row.prior])) : null,
    },
  ];
}

function compactOverviewAmount(value) {
  const exact = fct.format(value);
  if (Math.abs(value) < 10000) return exact;
  const amount = node("abbr", compactKpi.format(value));
  amount.title = exact;
  amount.setAttribute("aria-label", exact);
  return amount;
}

function makeOverviewKpi({tone, title, value, ratio, basis, note, noteAmount, deltas = [], open}) {
  const card = node(open ? "button" : "section", "", `overview-kpi kpi-${tone}`);
  if (open) {
    card.type = "button";
    card.setAttribute("aria-haspopup", "dialog");
    card.onclick = open;
  }
  const knownShare = Number.isFinite(ratio) && ratio >= 0 && ratio <= 1;
  const ring = node("span", knownShare ? share.format(ratio) : "—", "overview-kpi-ring");
  if (knownShare) ring.style.setProperty("--kpi-progress", `${ratio * 100}%`);
  ring.setAttribute("aria-label", knownShare ? `${share.format(ratio)} ${basis}` : `Unavailable · ${basis}`);
  ring.setAttribute("role", "img");
  const caption = node("span", basis, "overview-kpi-basis");
  caption.setAttribute("aria-hidden", "true");
  const details = node("span", "", "overview-kpi-details");
  const quantity = node("strong", typeof value === "number" ? fct.format(value) : value ?? "—", "overview-kpi-value");
  details.append(quantity, caption);
  const changes = node("span", "", "overview-kpi-changes");
  for (const {delta, points, label, lowerIsBetter} of deltas) {
    if (delta == null) continue;
    const badge = node("span", `${overviewDelta(delta, points)} ${label}`, "overview-delta");
    const direction = lowerIsBetter ? -delta : delta;
    badge.dataset.change = direction > 0 ? "up" : direction < 0 ? "down" : "flat";
    changes.append(badge);
  }
  details.append(changes);
  const body = node("span", "", "overview-kpi-body");
  body.append(ring, details);
  const context = node("small", "", "overview-kpi-note");
  if (noteAmount != null) context.append(fct.format(noteAmount), " ");
  context.append(note);
  card.append(node(open ? "span" : "h2", title, "overview-kpi-title"), body, context);
  return card;
}

function renderOverviewLead(result) {
  const {insights, channels, market_seconds: marketSeconds} = result;
  const {focus_row: focus, comparison, trend} = insights;
  const reporting = insights.focus_in_scope && (focus || insights.focus_complete);
  const seconds = reporting ? focus?.fct_seconds ?? 0 : null;
  const focusShare = seconds != null && insights.complete && insights.focus_complete && marketSeconds > 0
    ? seconds / marketSeconds : null;
  const growth = comparison?.growth;
  const hasGrowth = Number.isFinite(growth);
  const period = trend.length ? dateLabel(trend[0].month, trend.at(-1).month) : "";
  const channelCount = reporting && channels.length
    ? `${number.format(channels.length)} reporting channel${channels.length === 1 ? "" : "s"}` : "";
  const coverage = !insights.complete && trend.length ? "Incomplete channel coverage" : "";
  const scope = [period, channelCount, coverage].filter(Boolean).join(" · ");
  const description = hasGrowth
    ? growth === 0 ? "India TV’s FCT held steady year on year"
      : `India TV’s FCT ${growth < 0 ? "fell" : "rose"} ${share.format(Math.abs(growth))} year on year`
    : reporting ? "India TV FCT" : channels.length ? "FCT across selected channels" : "No FCT data for this selection";
  el("overviewLeadTitle").textContent = description;
  el("overviewLeadPeriod").textContent = [hasGrowth ? overviewPeriodComparison(comparison) : "",
    focusShare == null ? scope : ""].filter(Boolean).join(" · ");
  const facts = reporting
    ? [[seconds, "India TV FCT seconds"],
       [focusShare == null ? null : share.format(focusShare), "Share of selected FCT", period, channelCount],
       [comparison?.share_change == null ? null : overviewDelta(comparison.share_change, true), "Share change YoY"]]
    : [[channels.length ? marketSeconds : null, "FCT seconds in selection"],
       [channels.length || null, "Reporting channels"]];
  el("overviewLeadFacts").replaceChildren(...facts.filter(([value]) => value != null).map(([value, label, dateRange, channelLabel]) => {
    const fact = node("div", "");
    const caption = node("dt", label);
    if (dateRange) caption.append(node("span", dateRange, "overview-share-period"));
    if (channelLabel) caption.append(node("span", channelLabel, "overview-share-channels"));
    const amount = node("dd", typeof value === "number" ? fct.format(value) : value);
    fact.append(caption, amount);
    return fact;
  }));
  el("overviewLead").hidden = false;
}

function overviewBuyerKpis(result) {
  const {insights} = result;
  if (!insights.focus_in_scope || !insights.trend.length) return {};
  const focus = insights.focus_row;
  const accounts = focus || insights.focus_complete ? focus?.clients ?? 0 : null;
  const missed = insights.complete && result.channels.some(row => row.channel !== insights.focus)
    && insights.focus_complete ? result.market_clients - (accounts ?? 0) : null;
  const comparison = insights.comparison;
  const movement = insights.discovery.movement;
  const span = overviewPeriodComparison(comparison);
  const activeGrowth = movement?.active_growth;
  const missedGrowth = missed == null || !comparison ? null : movement?.missed_growth;
  const coverage = count => count != null && result.market_clients > 0 && insights.complete && insights.focus_complete
    ? count / result.market_clients : null;
  return {
    top: {
      tone: "clients", title: "Active on India TV", value: accounts,
      ratio: coverage(accounts), basis: "of selected clients",
      deltas: [{delta: activeGrowth, label: "YoY"}],
      note: activeGrowth == null ? "Distinct advertisers on India TV"
        : overviewPeriodComparison(movement),
    },
    missed: {
      tone: "missed", title: "On other channels only", value: missed,
      ratio: coverage(missed), basis: "of selected clients",
      deltas: [{delta: missedGrowth, label: "YoY", lowerIsBetter: true}],
      note: missedGrowth == null ? "On selected peers, absent on India TV" : span,
    },
  };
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
      formatter: value => (overviewMetric === "shares" ? share : compactKpi).format(value)},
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

function overviewBarTrack(value, largest, mix, color) {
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
  return bar;
}

function overviewAirtimeBlocks(total, largest, indiaShare, showShare) {
  const visual = node("span", "", "overview-airtime-breakdown");
  const blocks = node("span", "", "overview-airtime-blocks");
  blocks.setAttribute("aria-hidden", "true");
  const count = 12;
  const filled = count * total / largest;
  const own = filled * indiaShare;
  const portion = (length, position) => `${Math.max(0, Math.min(1, length - position)) * 100}%`;
  for (let index = 0; index < count; index++) {
    const cell = node("span", "", "overview-airtime-block");
    cell.style.setProperty("--india-fill", portion(own, index));
    cell.style.setProperty("--total-fill", portion(filled, index));
    blocks.append(cell);
  }
  visual.append(blocks);
  if (showShare) {
    const label = node("span", `${share.format(indiaShare)} India TV`, "overview-airtime-share");
    if (indiaShare === 0) label.classList.add("no-india-airtime");
    visual.append(label);
  }
  return visual;
}

function overviewBar(label, value, largest, {onClick, focus = false, color, mix = null, suffix = "", details = [], visual, exact = false} = {}) {
  const line = node("li", "", "overview-bar");
  if (focus) line.classList.add("overview-bar-focus");
  const heading = node(onClick ? "button" : "span", label, onClick ? "drill-link" : "");
  if (onClick) {
    heading.type = "button";
    heading.onclick = onClick;
  } else if (details.length) line.tabIndex = 0;
  const amount = node("span", "", "overview-bar-value");
  amount.append(exact ? fct.format(value) : compactOverviewAmount(value));
  if (suffix) amount.append(node("small", suffix));
  line.append(heading, amount, visual ?? overviewBarTrack(value, largest, mix, color));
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
    focus: row.channel === focus, color: overviewColor(row.channel), exact: true,
    suffix: row.fct_share == null ? "" : share.format(row.fct_share / 100),
    details: [["FCT seconds", fct.format(row.fct_seconds)], ["FCT share", row.fct_share == null ? "—" : share.format(row.fct_share / 100)]],
  })));
  const empty = el("overviewRankingEmpty");
  empty.hidden = rows.length > 0;
  empty.textContent = "No channels match these filters.";
}

function renderOverviewAdvertisers(result, error) {
  const insights = result?.insights;
  const hasPeers = result?.channels.some(row => row.channel !== insights.focus);
  const canCompare = insights?.focus_in_scope && insights.complete && insights.focus_complete && hasPeers;
  const metrics = result ? overviewBuyerKpis(result) : {};
  for (const tile of overviewBuyerTiles) {
    const kind = tile.dataset.overviewBuyers;
    tile.hidden = kind === "missed" ? !canCompare : !result && !error;
    if (tile.hidden) continue;
    const rows = insights?.advertisers[kind] ?? [];
    const metric = tile.querySelector(".overview-buyer-metric");
    metric.replaceChildren(...(metrics[kind] ? [makeOverviewKpi(metrics[kind])] : []));
    const key = tile.querySelector(".overview-chart-key");
    if (key) {
      key.hidden = !rows.length;
      key.querySelector('[data-buyer-key="focus"]').hidden = !insights?.focus_in_scope;
      key.querySelector('[data-buyer-key="peers"]').hidden = !hasPeers;
    }
    const maximum = Math.max(1, rows[0] ? rows[0].focus + rows[0].peers : 0);
    const list = tile.querySelector("ol");
    list.replaceChildren(...rows.map(row => {
      const total = row.focus + row.peers;
      const mix = row.focus / total;
      const visual = kind === "top" ? overviewAirtimeBlocks(total, maximum, mix, insights.focus_in_scope && hasPeers) : null;
      return overviewBar(row.name, total, maximum, {onClick: () => openDrill(row.name, "client", row.key),
        mix, visual, details: [["India TV FCT sec.", fct.format(row.focus)], ["Selected peers FCT sec.", fct.format(row.peers)]]});
    }));
    const empty = tile.querySelector(".overview-empty");
    empty.hidden = rows.length > 0;
    empty.textContent = error ? "Advertisers unavailable." : kind === "missed"
      ? "No missed advertisers in this selection." : "No advertisers match these filters.";
    const more = tile.querySelector(".overview-more-buyers");
    more.hidden = rows.length <= overviewBuyerLimit;
    setOverviewBuyersExpanded(tile, false);
  }
}

function setOverviewBuyersExpanded(tile, expanded) {
  const rows = tile.querySelector("ol").children;
  for (let index = overviewBuyerLimit; index < rows.length; index++) rows[index].hidden = !expanded;
  const more = tile.querySelector(".overview-more-buyers");
  more.setAttribute("aria-expanded", String(expanded));
  more.textContent = expanded ? "Show fewer" : `Show top ${rows.length}`;
}

function openOverviewTrendData() {
  if (!overviewInsightReport) return;
  const {insights} = overviewInsightReport;
  const points = overviewTrendPoints(insights);
  const rows = points.flatMap(point => insights.chart_channels.map((channel, index) => [
    monthLabel(point.month), channel, point.seconds[index],
    point.shares[index] == null ? null : point.shares[index] * 100,
  ]));
  const columns = [{heading: "Month"}, {heading: "Channel"},
    {heading: "FCT seconds", format: value => fct.format(value)},
    {heading: "FCT share (%)", format: value => share.format(value / 100)}];
  openOverviewData("Monthly FCT by channel", "— indicates unavailable data.", columns, rows, "Adex Monthly Channel FCT.csv");
}

function openOverviewData(title, description, columns, rows, filename = `Adex ${title}.csv`) {
  drillRequest?.abort();
  el("drillTitle").textContent = title;
  el("drillStatus").textContent = description;
  el("drillStatus").classList.remove("loading-inline");
  const head = node("tr", "");
  head.append(...columns.map(({heading, format}) => {
    const cell = node("th", heading, format ? "number" : "");
    cell.scope = "col";
    return cell;
  }));
  el("drillHead").replaceChildren(head);
  el("drillRows").replaceChildren(...rows.map(values => {
    const row = node("tr", "");
    row.append(...columns.map(({format}, index) => node("td", values[index] == null ? "—" :
      format ? format(values[index]) : values[index], format ? "number" : "")));
    return row;
  }));
  drillExport = {name: filename, headings: columns.map(column => column.heading), rows};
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
for (const tile of overviewBuyerTiles) {
  const more = tile.querySelector(".overview-more-buyers");
  more.onclick = () => setOverviewBuyersExpanded(tile, more.getAttribute("aria-expanded") === "false");
}
