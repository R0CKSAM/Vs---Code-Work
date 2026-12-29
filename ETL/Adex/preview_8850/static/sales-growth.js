"use strict";

const growthRegion = el("growthRegion");
const growthMatrix = growthRegion.firstElementChild;
const growthScroll = bindReportScroll(el("growthScrollTools"), el("growthView"), () => [growthRegion]);
const growthRows = progressiveRows(el("growthRows"), el("growthLoaded"));
const growthDrillRows = progressiveRows(el("drillRows"), el("growthDrillLoaded"));
const monthlyBuyingChart = el("monthlyBuyingChart");
const signedFct = {format: value => wholeMetric(value, "", true)};
const growthSearch = el("growthSearch");
const growthFilter = el("growthFilter");
const growthFocusButton = el("growthFocus");
let growthSection = "category";
let growthFocus;
let growthData;
let growthQuery;
let growthSort;
let growthDirection = -1;
let growthSubset = "all";

growthRegion.addEventListener("scroll", () => growthScroll.sync(growthRegion), {passive: true});
el("advertiserDrill").addEventListener("close", () => {
  if (el("drillHead").closest("table").classList.contains("growth-drill-table")) {
    growthDrillRows([]);
    el("drillHead").closest("table").classList.remove("growth-drill-table");
    el("advertiserDrill").classList.remove("growth-drill");
    monthlyBuyingChart.hidden = true;
    monthlyBuyingChart.replaceChildren();
  }
});

function growthColumn(key, label, format, get = row => row[key], description) {
  return {key, label, format, get, description};
}

function overlapLabels(focus) {
  return {
    total: "Advertisers on this channel",
    both: "On both channels",
    peerOnly: `On this channel but not on ${focus}`,
    focusOnly: `On ${focus} but not on this channel`,
    exclusive: "Only on this channel",
    percent: `% also on ${focus}`,
    percentHint: `Percentage of this channel’s advertisers who also ran ads on ${focus}.`,
    note: "“Only on this channel” excludes advertisers who ran ads on any other selected channel."
  };
}

function growthColumns() {
  const descriptors = {
    category: ["Category", "Zone"],
    brand: ["Advertiser", "Brand"],
    agency: ["Master agency", "Sister agency", "Zone"],
    movement: ["Advertiser"],
    overlap: ["Channel"],
    monthly: ["Advertiser"],
  }[growthSection].map((label, index) => growthColumn(`label${index}`, label, null, row => row.labels[index]));
  if (growthSection === "overlap") {
    const labels = overlapLabels(growthData.focus);
    return [...descriptors, growthColumn("focus_clients", "Advertisers on " + growthData.focus, number),
      growthColumn("peer_clients", labels.total, number), growthColumn("shared", labels.both, number),
      growthColumn("peer_only", labels.peerOnly, number), growthColumn("focus_only", labels.focusOnly, number),
      growthColumn("exclusive", labels.exclusive, number, undefined, labels.note),
      growthColumn("shared_share", labels.percent, share, undefined, labels.percentHint)];
  }
  if (growthSection === "monthly") {
    const included = new Set(growthData.included_months);
    return [...descriptors, growthColumn("buying_months", "Buying months", number, undefined,
      growthData.auto_channels ? "Number of months with observed positive FCT." : "Number of fully covered months with positive FCT."),
      growthColumn("last_active", "Last observed activity", null, row => row.last_active),
      growthColumn("focus_fct", "Focus FCT", fct), growthColumn("peer_fct", "Peer FCT", fct),
      growthColumn("total", "Total FCT", fct),
      ...growthData.periods.current.map(month => growthColumn(month, monthLabel(month), fct,
        row => included.has(month) ? row.months[month] ?? 0 : null,
        included.has(month) ? undefined : "Source coverage is unavailable for this month."))];
  }
  if (growthSection === "movement") {
    return [...descriptors, growthColumn("trend", "Movement"),
      growthColumn("prior", "Prior focus FCT", fct), growthColumn("current", "Current focus FCT", fct),
      growthColumn("change", "Focus FCT change", signedFct), growthColumn("share_change", "Focus share change (pp)", signedFct,
        row => row.share_change == null ? null : row.share_change * 100,
        "Current focus share minus prior focus share, in percentage points."),
      growthColumn("gainer", "Biggest peer gain"), growthColumn("gain", "Peer gain (sec.)", signedFct),
      growthColumn("prior_total", "Prior scope FCT", fct), growthColumn("current_total", "Current scope FCT", fct)];
  }
  const focus = growthColumn("focus_fct", "Focus FCT", fct);
  const peer = growthColumn("peer_fct", "Peer FCT", fct);
  if (growthSection === "brand") {
    return [...descriptors, focus, peer, growthColumn("top_peer", "Leading peer"),
      growthColumn("top_peer_fct", "Leading peer FCT", fct)];
  }
  const missed = growthColumn("missed", "Missed clients", number, undefined,
    "Distinct advertisers with positive airtime on selected peers and zero airtime on the focus channel within this row.");
  const extra = growthSection === "agency" ? [growthColumn("missed_brands", "Peer-only brands", number, undefined,
    "Distinct advertiser and brand pairs with positive peer airtime and zero focus airtime within this row.")] : [];
  return [...descriptors, focus, peer, growthColumn("total", "Total FCT", fct), growthColumn("share", "Focus share %", share),
    growthColumn("active", "Focus clients", number), missed, ...extra,
    growthColumn("top_peer", "Leading peer"), growthColumn("top_peer_fct", "Leading peer FCT", fct)];
}

function growthPeriod(period) {
  const selected = growthData.periods[period];
  if (selected.length && growthData.date_labels) return growthData.date_labels[period];
  return selected.length ? dateLabel(selected[0], selected.at(-1)) : "";
}

function renderGrowthScope() {
  const subtitle = el("growthScope");
  subtitle.replaceChildren(node("span", growthPeriod("current"), "scope-current"));
  if (growthSection === "movement") subtitle.append(" vs ", node("span", growthPeriod("prior"), "scope-prior"));
  const channelScope = growthData.channels.length <= 5 ? growthData.channels.join(", ")
    : `${number.format(growthData.channels.length)} selected channels`;
  if (!growthData.channels.length) {
    subtitle.append(" · No channels match these filters");
    subtitle.removeAttribute("title");
    return;
  }
  subtitle.append(" · ", node("span", growthSection === "overlap" ? `Compared with ${growthData.focus}` : `Focus ${growthData.focus}`, "scope-focus"), " · ",
    growthData.auto_channels ? "Matching channels · " : "", node("b",channelScope,"channel-name"),
    growthSection === "overlap" ? " · " + overlapLabels(growthData.focus).note : " · FCT seconds");
  const shortfalls = Object.entries(growthData.periods).flatMap(([period, months]) =>
    growthData.channels.filter(channel => growthData.coverage[period][channel] < months.length)
      .map(channel => `${channel} ${period} ${growthData.coverage[period][channel]}/${months.length} months`));
  if (shortfalls.length) subtitle.append(growthSection === "monthly"
    ? growthData.auto_channels ? " · Observed FCT, including partial months" : " · Totals use fully covered months"
    : " · Incomplete channel coverage");
  subtitle.title = [...growthData.channels, ...shortfalls].join("\n");
}

function bindGrowthControls() {
  growthFocusButton.hidden = growthData.channels.length < 2;
  const comparing = growthSection === "overlap";
  growthFocusButton.textContent = growthData.focus ? `${comparing ? "Compare with" : "Focus"} · ${growthData.focus}` : "";
  bindSinglePicker(growthFocusButton, comparing ? "Compare with" : "Focus channel", () => growthData.channels.map(channel => [channel, channel]),
    growthData.focus, channel => {
      growthFocus = channel;
      loadGrowthReport();
    });

  let options = [["all", "All rows"]];
  if (growthSection === "movement") {
    const trends = [...new Set(growthData.rows.map(row => row.trend))].sort();
    options = [["all", "All movements"], ...trends.map(trend => [trend, trend])];
  } else if (["category", "agency"].includes(growthSection) && growthData.channels.length > 1 && growthData.complete.current) {
    options.push(["missed", "With missed clients"]);
  }
  if (!options.some(([value]) => value === growthSubset)) growthSubset = "all";
  growthFilter.hidden = options.length < 2;
  growthFilter.textContent = options.find(([value]) => value === growthSubset)[1];
  bindSinglePicker(growthFilter, growthSection === "movement" ? "Movement" : "Opportunity filter",
    () => options, growthSubset, value => {
      growthSubset = value;
      renderGrowthReport();
    }, false);
}

function filteredGrowthRows(columns) {
  const query = growthSearch.value.trim().toLowerCase();
  const rows = growthData.rows.filter(row => {
    if (growthSubset === "missed" && !(row.missed > 0)) return false;
    if (growthSubset !== "all" && growthSubset !== "missed" && row.trend !== growthSubset) return false;
    return !query || [...row.labels, row.top_peer, row.gainer, row.trend].some(value => value?.toLowerCase().includes(query));
  });
  const defaultKeys = {movement: "current_total", overlap: "peer_only", monthly: "total"};
  const defaultKey = defaultKeys[growthSection] ?? (growthData.channels.length > 1 ? "peer_fct" : "total");
  const column = columns.find(item => item.key === (growthSort ?? defaultKey)) ?? columns[0];
  const order = growthSort ? growthDirection : -1;
  rows.sort((a, b) => (column.format ? sortMetric(column.get(a), column.get(b), order) :
    order * String(column.get(a) ?? "").localeCompare(String(column.get(b) ?? ""), "en-IN"))
    || a.labels[0].localeCompare(b.labels[0], "en-IN")
    || a.labels.join("\u0000").localeCompare(b.labels.join("\u0000"), "en-IN"));
  return {rows, column, order};
}

function renderGrowthReport(restoreSort = false) {
  if (!growthData) return;
  bindGrowthControls();
  renderGrowthScope();
  const columns = growthColumns();
  const {rows, column, order} = filteredGrowthRows(columns);
  growthMatrix.style.setProperty("--column-count", columns.length - 1);
  const header = node("tr", "");
  let focused;
  for (const item of columns) {
    const cell = node("th", "", item.format ? "number" : "");
    cell.scope = "col";
    cell.dataset.salesColumn = item.key === "prior" ? "prior" : item.key === "current" || item.key === "focus_fct" ? "current"
      : item.key === "share_change" ? "change" : item.key;
    const button = node("button", item.label);
    button.type = "button";
    if (item.description) button.title = item.description;
    if (item === column) {
      cell.setAttribute("aria-sort", order > 0 ? "ascending" : "descending");
      focused = button;
    }
    button.onclick = () => {
      growthSort = item.key;
      growthDirection = item === column ? -order : item.format ? -1 : 1;
      renderGrowthReport(true);
    };
    cell.append(button);
    header.append(cell);
  }
  el("growthHead").replaceChildren(header);
  if (restoreSort) focused?.focus({preventScroll: true});
  const noBrands = growthSection === "brand" && !growthData.rows.length;
  const needsPeer = growthData.channels.length === 1 && (noBrands || growthSection === "overlap");
  const emptyText = needsPeer ? "Only one channel is in scope. Include another matching channel to compare."
    : noBrands && !growthData.complete.current ? "Brand gaps require complete airtime coverage for each selected channel."
      : noBrands ? "No peer-only brands from active focus-channel advertisers match these filters."
        : "No rows match these filters.";
  growthRows(rows, row => {
    const line = node("tr", "");
    for (const [index, item] of columns.entries()) {
      const value = item.get(row);
      const change = item.key === "change" || item.key === "share_change";
      const showZero = growthSection === "monthly" || growthSection === "overlap";
      const text = item.key === "last_active" && value ? monthLabel(value)
        : item.format ? ((change || showZero) && value != null ? item.format.format(value) : displayMetric(value, item.format))
          : value ?? "—";
      const cell = node(index ? "td" : "th", "", item.format ? "number" : "");
      if (!index) {
        cell.scope = "row";
        if (growthSection === "overlap") cell.classList.add("channel-name");
        if (row.can_drill === false) {
          cell.textContent = text;
          cell.title = "This channel or the focus channel has incomplete month coverage.";
        } else {
          const button = node("button", text, "drill-link");
          button.type = "button";
          button.setAttribute("aria-label", `Open details for ${row.labels.join(" · ")}`);
          button.onclick = () => openGrowthDrill(row);
          cell.append(button);
        }
      } else {
        if (change && value) cell.classList.add(value > 0 ? "growth-positive" : "growth-negative");
        cell.textContent = text;
      }
      line.append(cell);
    }
    return line;
  }, columns.length, emptyText, restoreSort);
  growthScroll.update();
  setReportDownload("sales-growth", rows.length > 0);
}

async function loadGrowthReport() {
  const current = beginReport("Loading sales report…");
  const section = growthSection;
  const query = new URLSearchParams(active);
  if (growthFocus) query.set("focus", growthFocus);
  growthData = undefined;
  growthFocusButton.hidden = growthFilter.hidden = true;
  el("growthHead").replaceChildren();
  el("growthScope").textContent = "";
  growthRows([]);
  try {
    const response = await get(`/api/sales-growth/${section}?${query}`, current.signal);
    if (current !== reportRequest) return;
    growthQuery = query;
    growthData = response;
    applyReportDates(response.date_labels, section === "movement" && response.complete.prior);
    growthFocus = response.focus;
    revision = response.revision;
    renderGrowthReport();
  } catch (error) {
    if (current === reportRequest && !current.signal.aborted) growthRows([], null, 1, error.message);
  } finally {
    finishReport(current);
  }
}

function growthDetailColumns(section, data, channel) {
  if (section === "overlap") {
    const status = {
      "Shared": "Both channels",
      "Peer only vs focus": channel+" but not "+data.focus,
      "Focus only vs peer": data.focus+" but not "+channel
    };
    return [growthColumn("advertiser", "Advertiser"),
      growthColumn("status", "Where ads ran", null, row => status[row.status] ?? row.status),
      growthColumn("focus_fct", data.focus+" FCT (sec)", fct), growthColumn("peer_fct", channel+" FCT (sec)", fct),
      growthColumn("exclusive", "Only on "+channel+" among selected channels", null, row => row.exclusive == null ? "—" : row.exclusive ? "Yes" : "No")];
  }
  if (section === "monthly") {
    return [growthColumn("month", "Month", null, row => monthLabel(row.month)), growthColumn("focus_fct", "Focus FCT", fct),
      ...(data.channels.length > 1 ? [growthColumn("peer_fct", "Peer FCT", fct)] : []),
      growthColumn("total", "Total FCT", fct),
      growthColumn("coverage_status", "Coverage", null, row => row.total == null ? "Incomplete" : "Complete")];
  }
  if (section === "movement") {
    const comparable = data.complete.current && data.complete.prior;
    return [growthColumn("channel", "Channel"), growthColumn("prior", "Prior FCT", fct,
      row => data.coverage.prior[row.channel] ? row.prior : null),
    growthColumn("current", "Current FCT", fct, row => data.coverage.current[row.channel] ? row.current : null),
    growthColumn("change", "FCT change", signedFct, row => comparable ? row.current - row.prior : null)];
  }
  return [growthColumn("advertiser", "Advertiser"), growthColumn("brand", "Brand"),
    ...data.channels.map((channel, index) => growthColumn(`channel${index}`, channel, fct,
      row => data.coverage.current[channel] ? row.airtime[channel] ?? 0 : null)),
    growthColumn("total", "Total FCT", fct),
    ...(data.channels.length > 1 && data.complete.current ? [growthColumn("peer_only", "Peer-only brand", null,
      row => row.peer_only ? "Yes" : "—")] : [])];
}

function renderMonthlyBuyingChart(data) {
  const max = Math.max(1, ...data.rows.map(row => row.total ?? 0));
  const legend = node("div", "", "buying-chart-legend");
  legend.append(node("span", data.focus, "buying-focus"));
  if (data.channels.length > 1) legend.append(node("span", "Selected peers", "buying-peers"));
  if (data.rows.some(row => row.total == null)) legend.append(node("span", "Incomplete month", "buying-coverage"));
  const plot = node("div", "", "buying-chart-plot");
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", "Monthly FCT by focus channel and selected peers. Exact values appear in the table below.");
  plot.tabIndex = 0;
  for (const {month, focus_fct, peer_fct, total} of data.rows) {
    const column = node("div", "", "buying-chart-column");
    column.title = total == null ? `${monthLabel(month)} · Incomplete coverage`
      : `${monthLabel(month)} · ${fct.format(total)} FCT sec.`;
    const bar = node("div", "", "buying-chart-bar");
    if (total == null) bar.classList.add("buying-missing");
    else {
      const own = node("span", "", "buying-focus");
      own.style.height = `${100 * focus_fct / max}%`;
      const peers = node("span", "", "buying-peers");
      peers.style.height = `${100 * (peer_fct ?? 0) / max}%`;
      bar.append(own, peers);
    }
    column.append(bar, node("div", monthLabel(month), "buying-month"));
    plot.append(column);
  }
  monthlyBuyingChart.replaceChildren(legend, plot);
  monthlyBuyingChart.hidden = false;
}

async function openGrowthDrill(row) {
  drillRequest?.abort();
  const current = drillRequest = new AbortController();
  const section = growthSection;
  const reportTitle = el("growthHeading").textContent;
  const periodLabels = [growthPeriod("current"), growthPeriod("prior"), growthData.focus];
  const scopeHeaders = ["Current period", "Prior period", "Focus channel"];
  if (section === "overlap") {
    periodLabels.push(row.labels[0]);
    scopeHeaders.push("Comparison channel");
  }
  const params = new URLSearchParams(growthQuery);
  for (const key of row.key) params.append("key", key);
  const dialog = el("advertiserDrill");
  const table = el("drillHead").closest("table");
  table.classList.add("growth-drill-table");
  dialog.classList.add("growth-drill");
  el("drillTitle").textContent = row.labels.join(" · ");
  el("drillHead").replaceChildren();
  growthDrillRows([]);
  monthlyBuyingChart.hidden = true;
  el("drillStatus").textContent = "Loading…";
  el("drillStatus").classList.add("loading-inline");
  el("drillCsv").disabled = true;
  drillExport = null;
  if (!dialog.open) dialog.showModal();
  try {
    const data = await get(`/api/sales-growth/${section}?${params}`, current.signal);
    if (drillRequest !== current || !dialog.open) return;
    const columns = growthDetailColumns(section, data, row.labels[0]);
    table.style.setProperty("--growth-detail-columns", columns.length);
    const head = node("tr", "");
    for (const item of columns) {
      const cell = node("th", item.label, item.format ? "number" : "");
      cell.scope = "col";
      head.append(cell);
    }
    el("drillHead").replaceChildren(head);
    if (section === "monthly" && data.rows.length) renderMonthlyBuyingChart(data);
    growthDrillRows(data.rows, entry => {
      const line = node("tr", "");
      for (const item of columns) {
        const value = item.get(entry);
        const text = item.format ? (section === "monthly" && value === 0 ? item.format.format(0)
          : displayMetric(value, item.format)) : value;
        line.append(node("td", text, item.key === "channel" ? "channel-name" : item.format ? "number" : ""));
      }
      return line;
    }, columns.length, "No matching activity.");
    el("drillStatus").textContent = section === "overlap" ? `${periodLabels[0]} · Compared with ${data.focus}`
      : [periodLabels[0], periodLabels[1], `Focus · ${data.focus}`].filter(Boolean).join(" · ");
    drillExport = {name: `Adex ${reportTitle} Details.csv`,
      headings: [...columns.map(item => item.label), ...scopeHeaders],
      rows: data.rows.map(entry => [...columns.map(item => item.get(entry)), ...periodLabels])};
    el("drillCsv").disabled = !data.rows.length;
  } catch (error) {
    if (drillRequest === current && !current.signal.aborted) el("drillStatus").textContent = error.message;
  } finally {
    if (drillRequest === current) el("drillStatus").classList.remove("loading-inline");
  }
}

function setGrowthSection(section,label) {
  growthSection = section;
  growthSort = undefined;
  growthSubset = "all";
  growthSearch.value = "";
  el("growthHeading").textContent = label;
}

growthSearch.oninput = () => renderGrowthReport();
csvExports.set("sales-growth", () => {
  if (!growthData) return;
  const columns = growthColumns();
  const {rows} = filteredGrowthRows(columns);
  const scope = [growthPeriod("current"), growthPeriod("prior"), growthData.focus, growthData.channels.join(", "),
    growthData.complete.current ? "Complete" : "Partial", growthSection === "movement" ?
      (growthData.complete.prior ? "Complete" : "Partial") : ""];
  function* csvRows() {
    for (const row of rows) yield [...columns.map(item => {
      const value = item.get(row);
      return value != null && item.format === share ? value * 100 : value;
    }), ...scope];
  }
  downloadCsv(`Adex ${el("growthHeading").textContent}.csv`,
    [...columns.map(item => item.label), "Current period", "Prior period", "Focus channel", "Selected channels",
      "Current coverage", "Prior coverage"], csvRows());
});
