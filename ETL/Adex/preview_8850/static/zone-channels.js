"use strict";

const zoneMeasures = {
  seconds: {label:"FCT seconds", format:fct},
  share: {label:"FCT share (%)", format:share},
  clients: {label:"Distinct advertisers", format:number}
};
const zoneScrollTools = el("zoneScrollTools");
const zoneSorts = new Map();
const zoneTotalColumn = Symbol("Total FCT seconds");
let zoneTables = [];
let zoneChannels = [];

const zoneScroll = bindReportScroll(zoneScrollTools, el("zonesView"), () => [...el("zoneYearlyTables").querySelectorAll(".table-scroll:not([hidden])")].filter(r=>!r.closest("[hidden]")));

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
  const {secondsOnly, metric} = table;
  const year = table.period.year;
  const header = node("tr", "");
  let activeSort;
  const addHeader = (label, column) => {
    const cell = node("th", "", column ? "number" : "");
    if (column === zoneTotalColumn) cell.classList.add("zone-total");
    else if (column) cell.classList.add("channel-name");
    const button = node("button", label);
    button.type = "button";
    const selected = column === table.sort.column;
    cell.scope = "col";
    if (selected) {
      cell.setAttribute("aria-sort", table.sort.direction === 1 ? "ascending" : "descending");
      activeSort = button;
    }
    button.onclick = () => {
      table.sort.direction = selected ? -table.sort.direction : column ? -1 : 1;
      table.sort.column = column;
      renderZoneTable(table, true);
    };
    cell.append(button);
    header.append(cell);
  };
  addHeader("Zone", null);
  zoneChannels.forEach(channel => addHeader(channel, channel));
  if (secondsOnly) addHeader("Total FCT seconds", zoneTotalColumn);
  table.head.replaceChildren(header);
  if (restoreSort) activeSort?.focus({preventScroll: true});

  const rows = sortedZoneRows(table).map(zone => {
    const row = node("tr", "");
    const name = node("th", zone.name);
    name.scope = "row";
    row.append(name);
    const leader = Math.max(0,...zone.cells.map(data => data[metric] ?? 0));
    zone.cells.forEach((data, index) => {
      const channel = zoneChannels[index];
      const cell = node("td", "", "number");
      const values = node("div", "", "zone-year-values");
      cell.append(values);
      const value = data[metric];
      if(metric==="share"&&value!=null)cell.style.setProperty("--fct-share",value*100+"%");
      const text = value===0?"0":displayMetric(value, zoneMeasures[metric].format);
      const leadsZone = value > 0 && value === leader && zoneChannels.length > 1;
      if (leadsZone) cell.classList.add("zone-leader");
      if (value > 0) {
        const button = node("button", text, "zone-drill");
        button.type = "button";
        button.setAttribute("aria-label", `${channel}, ${zone.name}, ${zoneMeasures[metric].label} ${text}.${leadsZone ? " Zone leader." : ""} View advertisers`);
        button.onclick = () => openDrill(`${channel} · ${zone.name}`, "region", zone.name, {channel, year});
        values.append(button);
      } else {
        values.textContent = text;
      }
      if (secondsOnly && data.growth != null) {
        const change = data.growth;
        const tone = change > 0 ? " up" : change < 0 ? " down" : "";
        const delta = node("span", signedShare(change), "delta" + tone);
        delta.title = "Growth versus the same months last year";
        values.append(delta);
      }
      row.append(cell);
    });
    if (secondsOnly) row.append(node("td", displayMetric(table.rowTotals.get(zone)), "number zone-total"));
    return row;
  });
  table.body.replaceChildren(...rows);
  if (!rows.length) tableMessage(table.body, header.cells.length, "No zone activity matches the filters.");
}

function renderZoneTables() {
  for (const table of zoneTables) {
    renderZoneTable(table);
  }
  const heading = el("zoneScope");
  heading.textContent = tableKey === "zone-share" || tableKey === "zones" ? "FCT share within each zone · Distinct advertisers per channel" : "";
  zoneScroll.update();
  setReportDownload("zones", zoneTables.some(table => table.period.zones.length > 0));
}

function addZoneTable(root, period, metric) {
  const secondsOnly = metric === "seconds";
  const key = metric + ":" + period.year;
  let sort = zoneSorts.get(key);
  if (!sort || (typeof sort.column === "string" && !zoneChannels.includes(sort.column))) {
    sort = {column: zoneChannels[0] ?? null, direction: zoneChannels.length ? -1 : 1};
    zoneSorts.set(key, sort);
  }
  const matrix = root.querySelector("table");
  matrix.style.setProperty("--column-count", zoneChannels.length + (secondsOnly ? 1 : 0));
  const region = matrix.parentElement;
  region.scrollLeft = 0;
  region.onscroll = () => zoneScroll.sync(region);
  const table = {metric, secondsOnly, period, sort, region, head: matrix.tHead, body: matrix.tBodies[0]};
  zoneTables.push(table);
  if (secondsOnly) {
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

function zoneSummary(periods, reports, metrics) {
  const card=node("section","","zone-rollup");
  const title=node("div","","zone-caption");
  const all=metrics.length>1;
  const caption=all?dateLabel(periods[0].from,periods[0].to):zoneMeasures[metrics[0]].label+" by year";
  const latestYear=Math.max(...reports.keys());
  title.append(node("h3",caption,all&&periods[0].year!==latestYear?"period-prior":""));
  const details=node("div","","zone-breakdown");
  details.hidden=all;
  const toggle=node("button","","library-back");
  toggle.type="button";
  const sync=()=>{
    toggle.textContent=details.hidden?"Expand zones +":"Collapse zones \u2212";
    toggle.setAttribute("aria-expanded",String(!details.hidden));
  };
  toggle.onclick=()=>{details.hidden=!details.hidden;sync();zoneScroll.update();};
  sync();
  title.append(toggle);
  const region=node("div","","table-scroll");
  region.tabIndex=0;
  region.setAttribute("role","region");
  region.setAttribute("aria-label",caption+" across zones");
  region.onscroll=()=>zoneScroll.sync(region);
  const matrix=node("table","","report-matrix zone-matrix");
  matrix.style.setProperty("--column-count",zoneChannels.length);
  const head=matrix.createTHead().insertRow();
  for(const name of [all?"All zones":"All zones / period",...zoneChannels]){
    const th=node("th",name,head.cells.length?"channel-name":"");th.scope="col";head.append(th);
  }
  const body=matrix.createTBody();
  for(const period of periods){
    const report=reports.get(period.year);
    if(!report)throw Error("Yearly totals unavailable for "+period.year);
    const indexed=new Map(report.channels.map(r=>[r.channel,r]));
    for(const metric of metrics){
      const row=body.insertRow();
      const name=node("th",all?zoneMeasures[metric].label:dateLabel(period.from,period.to));
      name.scope="row";
      if(!all)name.className=period.year===latestYear?"period-current":"period-prior";
      row.append(name);
      if(!all && period===periods.at(-1))row.className="latest-zone";
      const values=zoneChannels.map(channel=>{
        const r=indexed.get(channel);
        if(metric==="share")return report.market_seconds?(r?.fct_seconds??0)/report.market_seconds:null;
        return (metric==="clients"?r?.clients:r?.fct_seconds)??0;
      });
      const max=Math.max(0,...values);
      for(const value of values){
        const td=row.insertCell();
        td.textContent=value==null?"\u2014":zoneMeasures[metric].format.format(value);
        if(metric==="share"&&value!=null)td.style.setProperty("--fct-share",value*100+"%");
        td.className="number"+(value>0&&value===max?" best-zone":"");
      }
    }
  }
  region.append(matrix);
  card.append(title,region,details);
  el("zoneYearlyTables").append(card);
  return details;
}

function syncZoneLayout(){
  const classic=document.body.classList.contains("classic-report");
  for(const card of el("zoneYearlyTables").children){
    if(!card.classList.contains("zone-rollup"))continue;
    const [title,summary,details]=card.children;
    title.hidden=summary.hidden=classic;
    details.hidden=!classic&&title.querySelector("button").getAttribute("aria-expanded")==="false";
  }
  zoneScroll.update();
}

async function zonesReport() {
  const current = beginReport("Loading Zones…");
  const yearlyTables = el("zoneYearlyTables");
  zoneTables = [];
  zoneChannels = [];
  zoneScrollTools.hidden = true;
  yearlyTables.replaceChildren();
  el("zoneScope").textContent = "";
  el("zoneStatus").textContent = "Loading zones by channel…";
  try {
    const params = new URLSearchParams(active);
    params.set("years", "1");
    const [result, totals] = await Promise.all(["zone-channels","yearly-overview"].map(path=>get("/api/"+path+"?"+params,current.signal)));
    if(result.revision!==totals.revision)throw Error("Data changed. Refresh to compare the same snapshot.");
    const reports=new Map(totals.years.map(p=>[p.year,p]));
    if (current !== reportRequest) return;
    revision = result.revision;
    zoneChannels = result.channels;
    const metrics = tableKey === "zones" ? Object.keys(zoneMeasures) : [tableKey.slice(5)];
    const shared=metrics.length===1 && result.years.length?zoneSummary(result.years,reports,metrics):null;
    for (const period of result.years) {
      const details=shared||zoneSummary([period],reports,metrics);
      for(const metric of metrics){
      const section = el("zoneYearTemplate").content.firstElementChild.cloneNode(true);
      const heading = section.querySelector("h3");
      if(period!==result.years.at(-1))heading.classList.add("period-prior");
      heading.id = "zone-" + metric + "-" + period.year;
      heading.textContent = period.year + " · " + zoneMeasures[metric].label;
      section.setAttribute("aria-labelledby", heading.id);
      section.querySelector(".table-scroll").setAttribute("aria-labelledby", heading.id);
      const range = section.querySelector(".yearly-period span");
      range.textContent = dateLabel(period.from, period.to);
      if (period.covered < period.expected) {
        range.append(" · ", node("strong", period.covered + "/" + period.expected + " months available", "coverage-tag"));
      } else if (period.aligned === false) {
        range.append(" · ", node("strong", "Partial coverage", "coverage-tag"));
      }
      details.append(section);
      addZoneTable(section, period, metric);
      }
    }
    if (!zoneTables.length) yearlyTables.append(node("p", "No zone activity matches the filters.", "empty"));
    renderZoneTables();
    syncZoneLayout();
    el("zoneStatus").textContent = zoneTables.length + " yearly zone tables";
  } catch (error) {
    if (!current.signal.aborted) {
      el("zoneStatus").textContent = error.message;
      yearlyTables.append(node("p", error.message, "empty"));
    }
  } finally {
    finishReport(current);
  }
}

csvExports.set("zones", () => {
  const rows = zoneTables.flatMap(table => {
    const {year, from, to, covered, expected} = table.period;
    const prefix = [year, from, to, covered, expected, zoneMeasures[table.metric].label];
    const lines = sortedZoneRows(table).map(zone => [...prefix, zone.name,
      ...zone.cells.map(cell => table.metric === "share" && cell.share != null ? cell.share * 100 : cell[table.metric]),
      table.rowTotals?.get(zone) ?? null]);
    if (table.secondsOnly) {
      lines.push([...prefix, "Total FCT seconds", ...table.totals, table.grandTotal]);
      for (const zone of sortedZoneRows(table)) {
        lines.push([year, from, to, covered, expected, "FCT YoY (%)", zone.name,
          ...zone.cells.map(cell => cell.growth == null ? null : cell.growth * 100), null]);
      }
    }
    return lines;
  });
  downloadCsv("Adex Yearly Zone Performance.csv",
    ["Year", "Period start", "Period end", "Months available", "Months selected", "Metric", "Zone", ...zoneChannels, "Total FCT seconds"], rows);
});
