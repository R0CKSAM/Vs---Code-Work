"use strict";

const zoneMetrics = {
  seconds: {label: "FCT Seconds", format: fct},
  share: {label: "Zone Share", format: share},
  clients: {label: "Distinct Advertisers", format: number},
};
const zoneMetricButtons = [...document.querySelectorAll("[data-zone-metric]")];
const zoneScrollTools = el("zoneScrollTools");
const zoneSorts = new Map();
const zoneTotalColumn = Symbol("Total FCT seconds");
let zoneTables = [];
let zoneChannels = [];
let zoneMetric = "yearly";
const zoneScroll = bindReportScroll(zoneScrollTools, el("zonesView"), () => zoneTables.map(table => table.region));

function sortedZoneRows(table) {
  const {column, direction} = table.sort;
  const index = zoneChannels.indexOf(column);
  const value = column === zoneTotalColumn ? zone => table.rowTotals.get(zone) : zone => zone.cells[index][table.metric];
  return [...table.period.zones].sort((a, b) => {
    const nameOrder = a.name.localeCompare(b.name);
    if (column === null) return direction * nameOrder;
    return sortMetric(value(a), value(b), direction) || nameOrder;
  });
}

function renderZoneTable(table, restoreSort = false) {
  const {format} = zoneMetrics[table.metric];
  const year = table.period.year;
  const header = node("tr", "");
  let activeSort;
  const addHeader = (label, column) => {
    const cell = node("th", "", column ? "number" : "");
    if (column === zoneTotalColumn) cell.classList.add("zone-total");
    const button = node("button", label);
    button.type = "button";
    button.setAttribute("aria-label", label);
    cell.scope = "col";
    if (column === table.sort.column) {
      cell.setAttribute("aria-sort", table.sort.direction === 1 ? "ascending" : "descending");
      activeSort = button;
    }
    button.onclick = () => {
      table.sort.direction = table.sort.column === column ? -table.sort.direction : column ? -1 : 1;
      table.sort.column = column;
      renderZoneTable(table, true);
    };
    cell.append(button);
    header.append(cell);
  };
  addHeader("Zone", null);
  zoneChannels.forEach(channel => addHeader(channel, channel));
  if (year) addHeader("Total FCT seconds", zoneTotalColumn);
  table.head.replaceChildren(header);
  if (restoreSort) activeSort?.focus({preventScroll: true});

  const rows = sortedZoneRows(table).map(zone => {
    const row = node("tr", "");
    const name = node("th", zone.name);
    name.scope = "row";
    row.append(name);
    const leader = Math.max(0, ...zone.cells.map(cell => cell[table.metric] ?? 0));
    zone.cells.forEach((data, index) => {
      const channel = zoneChannels[index];
      const value = data[table.metric];
      const text = displayMetric(value, format);
      const cell = node("td", "", "number");
      const values = year ? node("span", "", "zone-year-values") : cell;
      if (year) cell.append(values);
      const leadsZone = value > 0 && value === leader && zoneChannels.length > 1;
      if (leadsZone) cell.classList.add("zone-leader");
      if (value > 0) {
        const button = node("button", text, "zone-drill");
        button.type = "button";
        button.setAttribute("aria-label", `${channel}, ${zone.name}, ${text}.${leadsZone ? " Zone leader." : ""} View advertisers`);
        button.onclick = () => openDrill(`${channel} · ${zone.name}`, "region", zone.name, {channel, year});
        values.append(button);
      } else {
        values.textContent = text;
      }
      if (year && data.growth != null) {
        const change = data.growth;
        const tone = change > 0 ? " up" : change < 0 ? " down" : "";
        const delta = node("span", (change > 0 ? "+" : "") + share.format(change), "delta" + tone);
        delta.title = "Growth versus the same months last year";
        values.append(delta);
      }
      row.append(cell);
    });
    if (year) row.append(node("td", displayMetric(table.rowTotals.get(zone)), "number zone-total"));
    return row;
  });
  table.body.replaceChildren(...rows);
  if (!rows.length) tableMessage(table.body, header.cells.length, "No zone activity matches the filters.");
}

function renderZoneTables() {
  for (const table of zoneTables) {
    table.metric = table.period.year ? "seconds" : zoneMetric;
    renderZoneTable(table);
  }
  const heading = el("zoneScope");
  heading.textContent = zoneMetric === "share" ? "Share of FCT among the channels shown in each zone" : "";
  zoneScroll.update();
  setReportDownload("zones", zoneTables.some(table => table.period.zones.length > 0));
}

function addZoneTable(root, period) {
  const key = period.year ?? "all";
  let sort = zoneSorts.get(key);
  if (!sort || (typeof sort.column === "string" && !zoneChannels.includes(sort.column))) {
    sort = {column: zoneChannels[0] ?? null, direction: zoneChannels.length ? -1 : 1};
    zoneSorts.set(key, sort);
  }
  const matrix = root.querySelector("table");
  matrix.style.setProperty("--column-count", zoneChannels.length + (period.year ? 1 : 0));
  const region = matrix.parentElement;
  region.scrollLeft = 0;
  region.onscroll = () => zoneScroll.sync(region);
  const table = {period, sort, region, head: matrix.tHead, body: matrix.tBodies[0]};
  zoneTables.push(table);
  if (period.year) {
    table.rowTotals = new Map(period.zones.map(zone => [zone, zone.cells.reduce((total, cell) => total + cell.seconds, 0)]));
    table.totals = zoneChannels.map((_, index) =>
      period.zones.reduce((total, zone) => total + zone.cells[index].seconds, 0));
    table.grandTotal = table.totals.reduce((total, seconds) => total + seconds, 0);
    const row = node("tr", "");
    const label = node("th", "Total FCT seconds");
    label.scope = "row";
    row.append(label, ...table.totals.map(total => node("td", displayMetric(total), "number")),
      node("td", displayMetric(table.grandTotal), "number zone-total"));
    root.querySelector("tfoot").append(row);
  }
}

async function zonesReport() {
  const current = beginReport("Loading Zones…");
  const yearly = zoneMetric === "yearly";
  const single = el("zoneSingleTable");
  const yearlyTables = el("zoneYearlyTables");
  zoneTables = [];
  zoneChannels = [];
  zoneScrollTools.hidden = true;
  single.hidden = yearly;
  yearlyTables.hidden = !yearly;
  yearlyTables.replaceChildren();
  el("zoneScope").textContent = "";
  el("zoneStatus").textContent = "Loading zones by channel…";
  el("zoneHead").replaceChildren();
  el("zoneRows").replaceChildren();
  try {
    const params = new URLSearchParams(active);
    if (yearly) params.set("years", "1");
    const result = await get("/api/zone-channels?" + params, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    zoneChannels = result.channels;
    if (yearly) {
      for (const period of result.years) {
        const section = el("zoneYearTemplate").content.firstElementChild.cloneNode(true);
        const heading = section.querySelector("h3");
        heading.id = "zone-year-" + period.year;
        heading.textContent = period.year;
        section.setAttribute("aria-labelledby", heading.id);
        section.querySelector(".table-scroll").setAttribute("aria-labelledby", heading.id);
        const range = section.querySelector(".yearly-period span");
        range.textContent = dateLabel(period.from, period.to);
        if (period.covered < period.expected) {
          range.append(" · ", node("strong", period.covered + "/" + period.expected + " months available", "coverage-tag"));
        }
        yearlyTables.append(section);
        addZoneTable(section, period);
      }
      if (!zoneTables.length) yearlyTables.append(node("p", "No zone activity matches the filters.", "empty"));
    } else {
      addZoneTable(single, result);
    }
    renderZoneTables();
    el("zoneStatus").textContent = yearly ? zoneTables.length + " yearly zone tables"
      : result.zones.length + " zones across " + zoneChannels.length + " channels";
  } catch (error) {
    if (!current.signal.aborted) {
      el("zoneStatus").textContent = error.message;
      if (yearly) yearlyTables.append(node("p", error.message, "empty"));
      else tableMessage(el("zoneRows"), 1, error.message);
    }
  } finally {
    finishReport(current);
  }
}

for (const button of zoneMetricButtons) button.onclick = () => {
  if (button.dataset.zoneMetric === zoneMetric) return;
  const switchReport = (zoneMetric === "yearly") !== (button.dataset.zoneMetric === "yearly");
  zoneMetric = button.dataset.zoneMetric;
  for (const control of zoneMetricButtons) control.setAttribute("aria-pressed", String(button === control));
  if (switchReport) zonesReport();
  else if (zoneTables.length) renderZoneTables();
};

csvExports.set("zones", () => {
  if (zoneMetric === "yearly") {
    const headings = zoneChannels.flatMap(channel => [channel + " FCT sec.", channel + " YoY growth (%)"]);
    const rows = zoneTables.flatMap(table => {
      const {year, from, to, covered, expected} = table.period;
      const rows = sortedZoneRows(table).map(zone => [year, from, to, covered, expected, zone.name,
        ...zone.cells.flatMap(cell => [cell.seconds, cell.growth == null ? null : cell.growth * 100]), table.rowTotals.get(zone)]);
      rows.push([year, from, to, covered, expected, "Total FCT seconds",
        ...table.totals.flatMap(total => [total, null]), table.grandTotal]);
      return rows;
    });
    downloadCsv("Adex Zones by Channel - By Year.csv",
      ["Year", "Period start", "Period end", "Months available", "Months selected", "Zone", ...headings, "Total FCT seconds"], rows);
    return;
  }
  const rows = sortedZoneRows(zoneTables[0]).map(zone => [zone.name, ...zone.cells.map(cell => {
    const value = cell[zoneMetric];
    return zoneMetric === "share" && value !== null ? value * 100 : value;
  })]);
  downloadCsv("Adex Zones by Channel - " + zoneMetrics[zoneMetric].label + ".csv", ["Zone", ...zoneChannels], rows);
});
