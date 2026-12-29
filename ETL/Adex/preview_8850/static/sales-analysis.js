"use strict";

const analysisRegion = el("salesAnalysisRegion");
const analysisMatrix = analysisRegion.firstElementChild;
const analysisScroll = bindReportScroll(el("salesAnalysisScrollTools"), el("salesAnalysisView"), () => [analysisRegion]);
const showAnalysisRows = progressiveRows(el("salesAnalysisRows"), el("salesAnalysisLoaded"));
const analysisCohorts = new Map([
  ["all", "All advertisers"], ["active", "Active on focus"], ["top20", "Top 20 on focus"], ["exclusive", "Exclusive to focus"],
  ["missed", "Missed by focus"], ["winback", "Win-back candidates"], ["declining", "Declining on focus"],
  ["stopped", "Stopped across selected channels"],
]);
const analysisPeriods = ["prior", "current"];
const governmentGroups = new Map([
  ["all", "All advertisers"], ["mapped", "Central + State (deck)"], ["central", "Central Govt. (deck)"],
  ["state", "State Govt. (deck)"], ["review", "GOVT tag to review"],
]);
const governmentButton = el("salesAnalysisGovernment");
const crore = {format: value => "\u20b9" + wholeMetric(value)};
let analysisMode = "scorecard";
let analysisReport;
let analysisFocus;
let analysisBenchmark;
let analysisCohort = "all";
let analysisGovernment = "all";
let analysisSort;
let analysisDirection = -1;

analysisRegion.addEventListener("scroll", () => analysisScroll.sync(analysisRegion), {passive: true});

function analysisPeriodLabel(period) {
  if (analysisReport.date_labels) return analysisReport.date_labels[period];
  const months = analysisReport.periods[period].months;
  return dateLabel(months[0], months.at(-1));
}

function analysisColumn(key, label, format, value = item => item[key]) {
  return {key, label, format, value};
}

function analysisColumns() {
  const prices = (pricing, period = "", prefix = "") => [
    analysisColumn(`${period}rate-coverage`, `${prefix}Rate coverage %`, share, row => pricing(row)?.coverage),
    analysisColumn(`${period}est-value`, `${prefix}Est. FCT value (₹ cr)`, crore, row => {
      const value = pricing(row)?.estimated_inr;
      return value == null ? null : value / 1e7;
    }),
  ];
  const withPrices = analysisReport.price_scope;
  if (analysisMode === "scorecard") {
    return [analysisColumn("channel", "Channel"), analysisColumn("period", "Period", null, row => analysisPeriodLabel(row.period)),
      analysisColumn("seconds", "FCT seconds", fct), analysisColumn("share", "FCT share %", share),
      analysisColumn("rank", "FCT rank", number), analysisColumn("clients", "Active clients", number),
      analysisColumn("missed", "Missed clients", number), analysisColumn("exclusive", "Exclusive clients", number),
      analysisColumn("top20", "Top 20 FCT share %", share), ...(withPrices ? prices(row => row.pricing) : [])];
  }
  const agency = analysisMode === "agencies";
  const perChannel = ["current", "prior"].flatMap(period => analysisReport.channels.map((channel, index) =>
    analysisColumn(`${period}-${index}`, `${period === "current" ? "Current" : "Prior"} ${channel}`, fct, row => {
      const covered = analysisReport.periods[period].covered[channel];
      return covered ? row[period][channel] ?? 0 : null;
    })));
  return [analysisColumn("name", agency ? "Master agency" : "Advertiser"),
    analysisColumn("focus_rank", "Focus rank", number), analysisColumn("focus_share", "Focus share %", share),
    analysisColumn("benchmark", "Benchmark"), analysisColumn("gap", "Focus − benchmark (sec.)", fct),
    analysisColumn("focus_change", "Focus FCT change (sec.)", fct),
    analysisColumn("current_total", "Current total FCT", fct), analysisColumn("prior_total", "Prior total FCT", fct),
    ...(withPrices ? [...prices(row => row.pricing?.current, "current-", "Current "),
      ...prices(row => row.pricing?.prior, "prior-", "Prior ")] : []), ...perChannel];
}

function analysisRows(columns) {
  const search = el("salesAnalysisSearch").value.trim().toLowerCase();
  const rows = analysisReport[analysisMode].filter(row => analysisMode === "scorecard" ||
    (row.name.toLowerCase().includes(search) && (analysisMode !== "advertisers" || analysisCohort === "all" || row.cohorts.includes(analysisCohort))));
  const defaultSort = {scorecard: "seconds", agencies: "gap", advertisers: "current_total"};
  if (analysisCohort === "top20") defaultSort.advertisers = `current-${analysisReport.channels.indexOf(analysisReport.focus)}`;
  const column = columns.find(item => item.key === analysisSort)
    ?? columns.find(item => item.key === defaultSort[analysisMode]);
  const direction = analysisSort === column.key ? analysisDirection : analysisMode === "agencies" ? 1 : -1;
  rows.sort((a, b) => {
    const periodOrder = analysisMode === "scorecard" ? analysisPeriods.indexOf(a.period) - analysisPeriods.indexOf(b.period) : 0;
    const totalOrder = Number(Boolean(a.is_total)) - Number(Boolean(b.is_total));
    const left = column.value(a);
    const right = column.value(b);
    const order = column.format ? sortMetric(left, right, direction)
      : direction * String(left ?? "").localeCompare(String(right ?? ""));
    return (column.key === "period" ? direction * periodOrder : periodOrder)
      || totalOrder || order || (a.name ?? a.channel).localeCompare(b.name ?? b.channel);
  });
  return {rows, column, direction};
}

function renderAnalysisScope() {
  const scope = el("salesAnalysisScope");
  const report = analysisReport;
  scope.replaceChildren(node("span", analysisPeriodLabel("current"), "scope-current"), " vs ",
    node("span", analysisPeriodLabel("prior"), "scope-prior"));
  const channels = report.channels.length <= 5 ? report.channels.join(", ") : `${report.channels.length} selected channels`;
  if (report.channels.length) {
    scope.append(report.auto_channels ? " · Matching channels · " : " · ", node("b",channels,"channel-name"), " · FCT seconds");
  } else scope.append(" · No channels match these filters");
  if (report.exclusions?.length) scope.append(" · Excluding ", node("b", report.exclusions.join(", ")));
  if (report.government_scope !== "all") scope.append(" · ", governmentGroups.get(report.government_scope));
  if (report.price_scope) {
    const coverage = report.scorecard.filter(row => row.is_total).map(row => row.pricing?.coverage);
    if (coverage.some(value => value > 0)) scope.append(" · Approved rates applied where available");
    else if (coverage.includes(0)) scope.append(" · No approved rates for the selected airtime");
  }
  const incomplete = [];
  for (const period of analysisPeriods) {
    const {months, covered} = report.periods[period];
    for (const channel of report.channels) {
      if (covered[channel] < months.length) incomplete.push(`${period} ${channel}: ${covered[channel]}/${months.length}`);
    }
  }
  if (incomplete.length) scope.append(" · Incomplete coverage: ", incomplete.slice(0, 2).join(", "),
    incomplete.length > 2 ? ` +${incomplete.length - 2} more` : "");
  scope.title = [...report.channels, ...(incomplete.length ? ["Months available:", ...incomplete] : [])].join("\n");
}

function renderAnalysisControls() {
  const detail = analysisMode !== "scorecard";
  const search = el("salesAnalysisSearch");
  search.hidden = !detail;
  search.placeholder = analysisMode === "agencies" ? "Find agency" : "Find advertiser";
  search.setAttribute("aria-label", search.placeholder);
  const focus = el("salesAnalysisFocus");
  focus.hidden = !detail || !analysisReport.focus;
  focus.textContent = analysisReport.focus ? `Focus: ${analysisReport.focus}` : "";
  bindSinglePicker(focus, "Focus channel", () => analysisReport.channels.map(channel => [channel, channel]), analysisReport.focus, channel => {
    analysisFocus = channel;
    if (analysisBenchmark === channel) analysisBenchmark = undefined;
    loadSalesAnalysis();
  });
  const benchmark = el("salesAnalysisBenchmark");
  benchmark.hidden = !detail || analysisReport.channels.length < 2;
  benchmark.textContent = `Benchmark: ${analysisReport.benchmark ?? "Leading peer"}`;
  bindSinglePicker(benchmark, "Benchmark channel", () => [["", "Leading peer"], ...analysisReport.channels
    .filter(channel => channel !== analysisReport.focus).map(channel => [channel, channel])], analysisReport.benchmark ?? "", channel => {
    analysisBenchmark = channel || undefined;
    loadSalesAnalysis();
  });
  const cohort = el("salesAnalysisCohort");
  cohort.hidden = analysisMode !== "advertisers";
  cohort.textContent = analysisCohorts.get(analysisCohort);
  bindSinglePicker(cohort, "Advertiser cohort", () => [...analysisCohorts], analysisCohort, choice => {
    analysisCohort = choice;
    renderSalesAnalysis();
  }, false);
}

function setAnalysisMode(mode) {
  analysisMode = mode;
  analysisSort = undefined;
  el("salesAnalysisSearch").value = "";
  el("salesAnalysisHeading").textContent=tableRoutes.get(mode).label;
}

function inspectAnalysisClients(row, cohort) {
  analysisCohort = cohort;
  analysisFocus = row.channel;
  if (analysisBenchmark === analysisFocus) analysisBenchmark = undefined;
  openTable("advertisers");
}

function renderSalesAnalysis(restoreSort = false) {
  if (!analysisReport) return;
  renderAnalysisControls();
  renderAnalysisScope();
  const columns = analysisColumns();
  const {rows, column, direction} = analysisRows(columns);
  analysisMatrix.style.setProperty("--column-count", columns.length - 1);
  const header = node("tr", "");
  let sortedButton;
  for (const item of columns) {
    const cell = node("th", "", item.format ? "number" : "");
    cell.scope = "col";
    cell.dataset.salesColumn = item.key.startsWith("prior-") ? "prior" : item.key.startsWith("current-") || item.key === "seconds" ? "current" : item.key;
    const button = node("button", item.label);
    button.type = "button";
    if (item.key === "exclusive") button.title = "Advertisers with airtime only on this channel within the comparison scope.";
    if (item.key === "top20") button.title = "Airtime from this channel’s top 20 advertisers divided by its total FCT.";
    if (item.key === "gap") button.title = "Focus-channel FCT minus benchmark-channel FCT. A negative value means the focus trails.";
    if (item.key.endsWith("rate-coverage")) button.title = "Share of positive FCT seconds covered by an approved rate.";
    if (item.key.endsWith("est-value")) button.title = "Estimated FCT value uses approved rates. Available when the data period and rate coverage are complete.";
    if (item === column) {
      cell.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
      sortedButton = button;
    }
    button.onclick = () => {
      analysisSort = item.key;
      analysisDirection = item === column ? -direction : item.format ? -1 : 1;
      renderSalesAnalysis(true);
    };
    cell.append(button);
    header.append(cell);
  }
  el("salesAnalysisHead").replaceChildren(header);
  if (restoreSort) sortedButton?.focus({preventScroll: true});
  showAnalysisRows(rows, row => {
    const line = node("tr", "", row.is_total ? "analysis-total" : "");
    for (const [index, item] of columns.entries()) {
      const result = item.value(row);
      const pricingColumn = item.key.endsWith("rate-coverage") || item.key.endsWith("est-value");
      const text = pricingColumn && result === 0 ? item.format.format(result)
        : item.format ? displayMetric(result, item.format) : result ?? "—";
      const cell = node(index ? "td" : "th", "", item.format ? "number" : "");
      if (!index) cell.scope = "row";
      if (item.key === "channel" && !row.is_total) cell.className = "channel-name";
      if (item.key === "period") cell.className = "period-" + row.period;
      const cohort = item.key === "clients" ? "active" : item.key;
      if (allowedView(null,"advertisers") && !row.is_total && row.period === "current" &&
          ["active", "exclusive", "missed", "top20"].includes(cohort) && result > 0) {
        const link = node("button", text, "drill-link");
        link.type = "button";
        link.setAttribute("aria-label", `View ${analysisCohorts.get(cohort)} for ${row.channel}`);
        link.onclick = () => inspectAnalysisClients(row, cohort);
        cell.append(link);
      } else {
        cell.textContent = text;
      }
      line.append(cell);
    }
    return line;
  }, columns.length, "No rows match this selection.");
  analysisScroll.update();
  setReportDownload("sales-analysis", rows.length > 0);
}

const scoreSummary=node("div","","score-summary");
el("salesAnalysisView").prepend(scoreSummary);
function buildScorecard(report){
  if(analysisMode!=="scorecard" || !report.channels?.length)return;
  const rows=period=>report.scorecard.filter(r=>r.period===period&&!r.is_total)
    .sort((a,b)=>(b.seconds??-1)-(a.seconds??-1)||a.channel.localeCompare(b.channel));
  const before=rows("prior"), after=rows("current");
  if(!after.length||!before.length||!analysisPeriods.every(p=>report.periods[p].complete))return;
  const focus=report.focus||after[0].channel;
  const prior=new Map(before.map(r=>[r.channel,r]));
  const block=title=>{
    const box=node("section","","score-block");
    box.append(node("h2",title));scoreSummary.append(box);return box;
  };
  const chart=block("Channel rank by FCT");
  const lead=block(focus+" vs the leader");
  const left=prior.get(focus),right=after.find(r=>r.channel===focus);
  if(!left||!right){scoreSummary.replaceChildren();return;}
  const gap=after[0].seconds-right.seconds;
  lead.append(node("p",gap?after[0].channel+" ahead by":"Tied for first place"),
    node("strong",fct.format(gap)+" sec"),node("p","Prior gap: "+fct.format(before[0].seconds-left.seconds)+" sec"));
  if(!gap)lead.querySelector("p").textContent=right===after[0]?"Gap to first place":"Tied for first place";
  if(left.rank&&right.rank)lead.append(node("b","Rank "+left.rank+" \u2192 "+right.rank));
  const matrix=(box,labels)=>{
    const wrap=node("div","","score-scroll"),table=node("table","");
    wrap.tabIndex=0;wrap.append(table);box.append(wrap);
    const tr=table.createTHead().insertRow();
    for(const label of labels)tr.append(node("th",label));
    return table.createTBody();
  };
  const periods=analysisPeriods.map(analysisPeriodLabel);
  const plot=after.length<=20;
  const dates=node("p","","score-dates");
  dates.append(node("b",periods[0],"period-prior")," / ",node("b",periods[1],"period-current"));
  chart.append(dates);
  const ranks=matrix(chart,["Prior","Seconds","Rank","Current","Seconds","YoY"]);
  const shares=matrix(block("Share and change in FCT"),["Channel","Prior share","Current share","Change (pp)","FCT change (sec)","Current sec per hour"]);
  function delta(row,value,fmt){
    const cell=row.insertCell();
    cell.textContent=fmt===share?signedShare(value):wholeMetric(value,"",true);
    cell.className=value>0?"gain":value<0?"loss":"";
  }
  for(const [i,r] of after.entries()){
    const old=prior.get(r.channel),a=before[i],tr=ranks.insertRow();
    const label=v=>(v.rank??"\u2014")+"  "+v.channel;
    tr.insertCell().textContent=label(a);
    tr.insertCell().textContent=fct.format(a.seconds);
    const link=tr.insertCell();
    const movement=(old.rank??"-")+" to "+(r.rank??"-");
    if(plot){
      link.className="rank-link";
      link.setAttribute("aria-label",r.channel+" rank "+movement);
      const start=before.indexOf(old), y=20+40*(start-i);
      const ink=r.channel===focus?"#00674f":start===i?"#93aeb5":"#38649d";
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 100 40");
      svg.setAttribute("preserveAspectRatio","none");
      svg.setAttribute("aria-hidden","true");
      svg.innerHTML='<path d="M4 '+y+' C50 '+y+' 50 20 96 20" fill="none" stroke="'+ink+'" stroke-width="2"/><circle cx="4" cy="'+y+'" r="3" fill="white" stroke="'+ink+'" stroke-width="2"/><circle cx="96" cy="20" r="3.5" fill="'+ink+'"/>';
      link.append(svg);
    }else link.textContent=movement;
    tr.insertCell().textContent=label(r);
    tr.insertCell().textContent=fct.format(r.seconds);
    delta(tr,old.seconds>0?(r.seconds-old.seconds)/old.seconds:null,share);
    if(a.channel===focus)tr.cells[0].className="focus";
    if(r.channel===focus)tr.cells[3].className="focus";
    const sr=shares.insertRow();
    if(r.channel===focus)sr.className="focus";
    sr.insertCell().textContent=r.channel;
    for(const v of [old.share,r.share])sr.insertCell().textContent=v==null?"\u2014":share.format(v);
    delta(sr,r.share==null||old.share==null?null:(r.share-old.share)*100,fct);
    delta(sr,r.seconds-old.seconds,fct);
    sr.insertCell().textContent=r.share==null?"\u2014":fct.format(3600*r.share);
  }
}

async function loadSalesAnalysis() {
  scoreSummary.replaceChildren();
  const current = beginReport("Loading sales analysis…");
  const params = new URLSearchParams(active);
  if (!el("salesAnalysisDeck").checked) params.set("include_promos", "1");
  if (analysisFocus) params.set("focus", analysisFocus);
  if (analysisBenchmark) params.set("benchmark", analysisBenchmark);
  params.set("government", analysisGovernment);
  try {
    const result = await get("/api/sales-analysis?" + params, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    analysisReport = result;
    applyReportDates(result.date_labels, result.periods.prior.complete);
    buildScorecard(result);
    analysisFocus = result.focus;
    analysisBenchmark = result.benchmark ?? undefined;
    renderSalesAnalysis();
  } catch (error) {
    if (current !== reportRequest || current.signal.aborted) return;
    analysisReport = undefined;
    el("salesAnalysisScope").textContent = "";
    el("salesAnalysisHead").replaceChildren();
    for (const control of ["salesAnalysisFocus", "salesAnalysisBenchmark", "salesAnalysisCohort", "salesAnalysisSearch"]) {
      el(control).hidden = true;
    }
    analysisMatrix.style.removeProperty("--column-count");
    showAnalysisRows([], null, 1, error.message);
    analysisScroll.update();
  } finally {
    finishReport(current);
  }
}

function bindGovernmentPicker() {
  governmentButton.textContent = analysisGovernment === "all" ? "Government group" : governmentGroups.get(analysisGovernment);
  bindSinglePicker(governmentButton, "Government advertiser group", () => [...governmentGroups], analysisGovernment, choice => {
    analysisGovernment = choice;
    bindGovernmentPicker();
    loadSalesAnalysis();
  }, false);
}

bindGovernmentPicker();
el("salesAnalysisDeck").onchange = loadSalesAnalysis;
el("salesAnalysisSearch").oninput = () => renderSalesAnalysis();
csvExports.set("sales-analysis", () => {
  if (!analysisReport) return;
  const columns = analysisColumns();
  const {rows} = analysisRows(columns);
  const scope = [analysisPeriodLabel("current"), analysisPeriodLabel("prior"), analysisReport.channels.join(", "),
    governmentGroups.get(analysisReport.government_scope), analysisReport.clean ? "Yes" : "No",
    analysisReport.periods.current.complete ? "Complete" : "Partial",
    analysisReport.periods.prior.complete ? "Complete" : "Partial"];
  function* csvRows() {
    for (const row of rows) yield [...columns.map(item => {
      const value = item.value(row);
      return value != null && item.format === share ? value * 100 : value;
    }), ...scope];
  }
  downloadCsv(`Adex Sales Analysis - ${analysisMode}.csv`,
    [...columns.map(item => item.label), "Current period", "Prior period", "Channels", "Government scope",
      "Deck exclusions", "Current coverage", "Prior coverage"],
    csvRows());
});
