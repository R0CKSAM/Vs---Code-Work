"use strict";

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const numbers = new Intl.NumberFormat("en-IN");
const one = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 1});
const dayDisplay = new Intl.DateTimeFormat("en-GB", {day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"});
const colors = ["#1958b5","#c97638","#157b72","#7446a6","#bd577b","#638530","#247f9e","#965d54","#56647d"];
const detailInputs = ["time_from","time_to","min_seconds","max_seconds"];
const currentInputs = ["from","to","compare","compare_from","compare_to"];
const movementNames = {
  retained:"Retained on India TV",new:"Newly observed on India TV",won:"Won from competitors",
  lost:"Win-back candidates",stopped:"Stopped across tracked channels",
};
const comparisonChoices = {status:new Set(Object.keys(movementNames)),sort:new Set(["share_loss","prior"])};
const defaultTableChoice = {status:"all",sort:"market"};
const state = {
  meta:null, selected:{}, applied:null, summary:null, view:"overview", metric:"airtime",
  page:1, totalPages:1, trend:null, loading:0, changes:0, tableRequest:0, optionRequest:0,
  options:[], chosen:new Set(), profileRequest:0, tableChoice:{...defaultTableChoice}, pendingComparison:null,
};

function el(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}
function labelDate(value) {
  return value ? dayDisplay.format(new Date(value + "T00:00:00Z")) : "—";
}
function number(value) {
  return value === null || value === undefined ? "—" : numbers.format(value);
}
function hours(seconds) {
  return seconds === null || seconds === undefined ? "—" : one.format(seconds / 3600) + " h";
}
function percent(value) {
  return value === null || value === undefined ? "—" : one.format(value * 100) + "%";
}
function measure(value) {
  return state.metric === "airtime" ? hours(value) : number(value);
}
async function call(path, payload, signal) {
  const options = {signal};
  if (payload !== undefined) Object.assign(options, {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload),
  });
  const response = await fetch(path, options);
  let result;
  try { result = await response.json(); } catch { throw Error("The server returned an unreadable response."); }
  if (!response.ok) throw Error(result.error || "The dashboard could not load this request.");
  return result;
}
function message(text, error = false) {
  const notice = $("message");
  notice.textContent = text;
  notice.hidden = !text;
  notice.classList.toggle("error",error);
}
async function busy(fn, text = "Updating report") {
  state.loading++;
  const wait = setTimeout(() => {
    $("loading-label").textContent = text;
    $("loading").hidden = false;
  },180);
  try { return await fn(); }
  finally {
    clearTimeout(wait);
    if (--state.loading === 0) $("loading").hidden = true;
  }
}
function formValues() {
  const data = Object.fromEntries(Object.entries(state.selected).map(([key, values]) => [key,[...values]]));
  for (const key of [...currentInputs,...detailInputs]) {
    const value = $(key.replaceAll("_","-")).value;
    if (value) data[key] = value;
  }
  return data;
}
function refreshControls() {
  if (!state.meta) return;
  $("compare-dates").hidden = $("compare").value !== "custom";
  for (const button of all("[data-facet]")) {
    const key = button.dataset.facet;
    const values = state.selected[key] || [];
    if (values.length === 1) button.textContent = values[0];
    else if (values.length) button.textContent = number(values.length) + " selected";
    else button.textContent = key === "channel" ? "All channels" : key === "advertiser" ? "All advertisers" : "All";
    button.title = values.join(", ");
  }
  const chips = $("chips");
  chips.replaceChildren();
  for (const [key, values] of Object.entries(state.selected)) {
    if (!values.length) continue;
    const title = state.meta.facets[key];
    const chip = el("button",title + " · " + (values.length === 1 ? values[0] : number(values.length) + " selected") + " ×");
    chip.type = "button";
    chip.title = "Clear " + title;
    chip.addEventListener("click", () => {
      delete state.selected[key];
      refreshControls();
    });
    chips.append(chip);
  }
  if (detailInputs.some(key => $(key.replaceAll("_","-")).value)) {
    const chip = el("button","Time or airtime limits ×");
    chip.type = "button";
    chip.addEventListener("click", () => {
      detailInputs.forEach(key => { $(key.replaceAll("_","-")).value = ""; });
      refreshControls();
    });
    chips.append(chip);
  }
  const pending = state.applied && JSON.stringify(formValues()) !== JSON.stringify(state.applied);
  $("pending").hidden = !pending;
  $("apply").classList.toggle("is-pending",Boolean(pending));
}
function coverageNotice(data) {
  const window = data.coverage.current;
  const previous = data.coverage.previous;
  $("scope").textContent = labelDate(window.first) + " – " + labelDate(window.last) + " · India TV benchmark";
  const notices = [];
  if (window.observed_days !== window.days) notices.push("Source records cover " + number(window.observed_days) + " of " + number(window.days) + " selected days.");
  if (window.india_observed_days !== window.days) notices.push("India TV source records cover " + number(window.india_observed_days) + " of " + number(window.days) + " selected days.");
  if (previous && !data.comparison) notices.push("Comparison unavailable. Check source coverage for " + labelDate(previous.first) + " through " + labelDate(previous.last) + ".");
  message(notices.join(" "));
}
function showCard(label, value, note, action) {
  const card = el("article",undefined,"kpi");
  if (action) {
    const button = el("button",label);
    button.type = "button";
    button.addEventListener("click",action);
    card.append(button);
  } else card.append(el("div",label,"label-text"));
  card.append(el("strong",value),el("p",note));
  $("kpis").append(card);
}
function cards(data) {
  const stats = data.stats.current || {};
  const prior = data.stats.previous || {};
  const metric = state.metric;
  const indiaMetric = metric === "airtime" ? "india_airtime" : "india_placements";
  const share = stats[metric] ? stats[indiaMetric] / stats[metric] : null;
  const previousShare = prior[metric] ? prior[indiaMetric] / prior[metric] : null;
  $("kpis").replaceChildren();
  showCard("Total advertisers",number(data.status.all),"Across India TV and selected competitors",() => goToAdvertisers("all","market"));
  showCard("Active on India TV",number(data.status.active),"Advertisers with India TV placements",() => goToAdvertisers("active","india"));
  showCard("Missed by India TV",number(data.status.missed),"Advertisers running on competitors",() => goToAdvertisers("missed","peer"));
  showCard(metric === "airtime" ? "India TV airtime" : "India TV placements",
           measure(stats[indiaMetric] || 0),measure(stats[metric] || 0) + " across selected channels");
  showCard("India TV " + (metric === "airtime" ? "airtime" : "placement") + " share",percent(share),
           share !== null && previousShare !== null ? signed((share - previousShare) * 100) + " pp vs comparison" : "Of the selected channel group");
  $("kpis").setAttribute("aria-busy","false");
}
function signed(value) { return (value > 0 ? "+" : "") + one.format(value); }
function bars(container, records, total, channel = false) {
  container.replaceChildren();
  if (!records.length) { container.append(el("p","No results for this selection.","empty")); return; }
  const peak = Math.max(...records.map(item => item[state.metric]),1);
  for (const item of records) {
    const value = item[state.metric];
    const name = item.name || item.channel;
    const row = el("div",undefined,"bar-row" + (name === "India TV" ? " is-target" : ""));
    const meter = el("meter");
    meter.min = 0; meter.max = peak; meter.value = value;
    meter.setAttribute("aria-label",name + " " + measure(value));
    row.append(el("span",name,"bar-label"),
               el("span",measure(value) + (channel && total ? " · " + percent(value / total) : ""),"bar-value"),meter);
    container.append(row);
  }
}
function timeBuckets(start, end, mode) {
  const cursor = new Date(start + "T00:00:00Z");
  const stop = new Date(end + "T00:00:00Z");
  if (mode === "month") cursor.setUTCDate(1);
  if (mode === "week") cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay()+6)%7));
  const result = [];
  while (cursor <= stop) {
    result.push(cursor.toISOString().slice(0,10));
    if (mode === "month") cursor.setUTCMonth(cursor.getUTCMonth()+1);
    else cursor.setUTCDate(cursor.getUTCDate() + (mode === "week" ? 7 : 1));
  }
  return result;
}
function chart(data) {
  if (state.trend) { state.trend.destroy(); state.trend = null; }
  const inactive = !data.trend.length || !window.Chart;
  $("chart-empty").hidden = !inactive;
  $("trend-chart").hidden = inactive;
  if (inactive) return;
  const range = data.coverage.current;
  const buckets = timeBuckets(range.first,range.last,data.trend_basis);
  const byChannel = new Map();
  for (const entry of data.trend) {
    if (!byChannel.has(entry.channel)) byChannel.set(entry.channel,new Map());
    byChannel.get(entry.channel).set(entry.bucket,entry[state.metric]);
  }
  const channels = data.channels.map(item => item.channel).filter(name => byChannel.has(name));
  const indiaIndex = channels.indexOf("India TV");
  if (indiaIndex > 0) channels.unshift(channels.splice(indiaIndex,1)[0]);
  const asHours = state.metric === "airtime";
  const label = data.trend_basis === "month" ?
    new Intl.DateTimeFormat("en-GB",{month:"short",year:"numeric",timeZone:"UTC"}) :
    new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",timeZone:"UTC"});
  state.trend = new Chart($("trend-chart"),{
    type:"line",
    data:{
      labels:buckets.map(d => label.format(new Date(d + "T00:00:00Z"))),
      datasets:channels.map((name,index) => ({
        label:name, data:buckets.map(d => byChannel.get(name).has(d) ? byChannel.get(name).get(d)/(asHours ? 3600 : 1) : null),
        borderColor:colors[index%colors.length],backgroundColor:colors[index%colors.length],
        borderWidth:name === "India TV" ? 3 : 1.8, pointRadius:buckets.length > 70 ? 0 : 2, pointHoverRadius:5,
      })),
    },
    options:{
      responsive:true, maintainAspectRatio:false, animation:false,
      interaction:{intersect:false,mode:"index"},
      scales:{x:{ticks:{maxTicksLimit:11,maxRotation:0},grid:{display:false}},
              y:{beginAtZero:true,title:{display:true,text:asHours ? "Airtime (hours)" : "Placements"}}},
      plugins:{legend:{labels:{usePointStyle:true,boxWidth:8,padding:10}},
               tooltip:{callbacks:{title:items => items.length ? labelDate(buckets[items[0].dataIndex]) : "",
                                    label:item => item.dataset.label + " · " + one.format(item.raw) + (asHours ? " h" : "")}}},
    },
  });
}
function drawSummary(data) {
  cards(data);
  if (state.view === "overview") chart(data);
  const current = data.stats.current || {};
  bars($("channel-bars"),data.channels.filter(row => row.placements > 0),current[state.metric],true);
  bars($("formats"),[...data.formats].sort((a,b) => b[state.metric]-a[state.metric]).slice(0,12),current[state.metric]);
  bars($("dayparts"),data.dayparts,current[state.metric]);
  $("movement").replaceChildren();
  if (data.comparison) {
    for (const [key,label] of Object.entries(movementNames)) {
      const button = el("button");
      button.type = "button";
      button.append(el("span",label),el("strong",number(data.status[key])));
      button.addEventListener("click",() => goToAdvertisers(key,key === "stopped" ? "prior" : key === "lost" ? "peer" : "india"));
      $("movement").append(button);
    }
  } else $("movement").append(el("p","Choose a comparison period with source coverage to see retained, new and win-back advertisers."));
  $("quality").textContent = number(current.placements || 0) + " selected placement rows · " +
    number(current.unknown_timing || 0) + " without usable timing · " + number(current.duration_mismatches || 0) +
    " recorded durations differed from their start/end times.";
  syncComparison(data);
}
function syncComparison(data) {
  if (data.comparison && state.pendingComparison) {
    const {control,value} = state.pendingComparison;
    state.tableChoice[control] = value;
    state.pendingComparison = null;
  }
  for (const control of Object.keys(comparisonChoices)) {
    if (!data.comparison && comparisonChoices[control].has(state.tableChoice[control])) {
      state.tableChoice[control] = defaultTableChoice[control];
    }
    $(control).value = state.tableChoice[control];
  }
  comparisonContext();
}
function comparisonContext() {
  const context = $("comparison-context");
  context.hidden = state.view !== "advertisers";
  const prior = state.summary?.coverage.previous;
  if (state.summary?.comparison && prior) {
    context.textContent = "Comparison period " + labelDate(prior.first) + " – " + labelDate(prior.last) + ".";
  } else if (state.pendingComparison) {
    context.textContent = state.pendingComparison.label + " will open after you apply a comparison with source coverage.";
  } else {
    context.textContent = "Retained, newly observed, win-back and stopped advertisers use two periods. Select one to set up a comparison.";
  }
}
function dayOffset(value, shift) {
  const day = new Date(value + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() + shift);
  return day.toISOString().slice(0,10);
}
function daysBetween(from,to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
}
function showComparisonPicker(control, value, label) {
  const chosen = formValues();
  const count = daysBetween(chosen.from,chosen.to);
  const canCompareRange = count > 0 && dayOffset(chosen.from,-count) >= state.meta.first && chosen.to <= state.meta.last;
  const days = Math.min(30,Math.floor(daysBetween(state.meta.first,state.meta.last)/2));
  state.pendingComparison = {control,value,label,days};
  $("comparison-description").textContent = "To use " + label + ", compare the selected period with an earlier one.";
  $("compare-current-range").hidden = !canCompareRange;
  $("compare-latest").hidden = days < 1;
  $("compare-latest").textContent = "Compare latest " + days + (days === 1 ? " day" : " days");
  if (days > 0) {
    const latest = state.meta.last;
    $("comparison-suggestion").textContent = labelDate(dayOffset(latest,1-days)) + " – " + labelDate(latest) +
      " compared with " + labelDate(dayOffset(latest,1-2*days)) + " – " + labelDate(dayOffset(latest,-days)) + ".";
  } else {
    $("comparison-suggestion").textContent = "The source needs at least two available dates for a comparison.";
  }
  $("comparison-picker").showModal();
}
function configureComparison(choice) {
  const setup = state.pendingComparison;
  if (!setup) return;
  $("comparison-picker").close();
  $("compare").value = "previous";
  if (choice === "latest") {
    if (setup.days === 30) {
      $("preset").value = "30";
      setPreset();
    } else {
      $("preset").value = "";
      $("from").value = dayOffset(state.meta.last,1-setup.days);
      $("to").value = state.meta.last;
    }
  }
  refreshControls();
  comparisonContext();
  if (choice === "manual") {
    $("filters").scrollIntoView({block:"start"});
    $("from").focus({preventScroll:true});
    return;
  }
  refresh();
}
function cancelComparisonSetup() {
  state.pendingComparison = null;
  comparisonContext();
}
async function refresh() {
  if (!state.meta || !$("filters").reportValidity()) return;
  const criteria = formValues();
  const stamp = ++state.changes;
  try {
    await busy(async () => {
      const data = await call("/api/overview",{...criteria,trend:$("trend-mode").value});
      if (stamp !== state.changes) return;
      state.applied = criteria;
      state.summary = data;
      state.page = 1;
      coverageNotice(data);
      drawSummary(data);
      refreshControls();
      if (state.view !== "overview") await refreshTable(false);
    });
  } catch (err) {
    if (stamp === state.changes) message(err.message,true);
  }
}
function tableFilters() {
  return {...state.applied,view:state.view,status:$("status").value,sort:$("sort").value,
          group:$("group").value,split:$("split").value,metric:state.metric,page:state.page,limit:$("page-size").value};
}
function columns(view, comparison) {
  if (view === "advertisers") return [
    ["advertiser","Advertiser","drill"],["india_rows","India TV placements","number"],["cur_rows","Total placements","number"],
    ["india_airtime","India TV airtime","hours"],["peer_airtime","Competitor airtime","hours"],
    ["airtime","Total airtime","hours"],["share","India TV airtime share","percent"],
    ...(comparison ? [["share_change","Share change","points"],["prev_india_airtime","Prior India TV airtime","hours"]] : []),
    ["top_peer","Leading competitor"],["peers","Peer channels","number"],["last_seen","Last recorded date","date"],["last_india","Last India TV date","date"],
  ];
  if (view === "explore") return [
    ["name",state.meta.groups[$("group").value]],...($("split").value ? [["split",state.meta.groups[$("split").value]]] : []),
    ["placements","Placements","number"],["advertisers","Advertisers","number"],["airtime","Airtime","hours"],
    ["india_airtime","India TV airtime","hours"],...(comparison ? [["prev_airtime","Prior airtime","hours"]] : []),
  ];
  return [["date","Date","date"],["start","Starts"],["end","Ends"],["channel","Channel"],["feed","Source feed"],
          ["advertiser","Advertiser","drill"],["product","Product"],["placement_type","Format"],["theme","Theme"],
          ["airtime_sec","Airtime seconds","number"],["source_duration_sec","Recorded seconds","number"],
          ["ownership","In-house classification"],["zone","Zone"],["raw_type","Source format"],["client_group","Client group"]];
}
function renderTable(view, data) {
  const head = el("tr");
  const kinds = new Set(["number","hours","percent","points"]);
  const fields = columns(view,data.comparison);
  for (const [,title,kind] of fields) {
    const th = el("th",title,kinds.has(kind) ? "numeric" : "");
    th.scope = "col";
    head.append(th);
  }
  $("table-head").replaceChildren(head);
  const tbody = document.createDocumentFragment();
  for (const row of data.rows) {
    const tr = el("tr");
    for (const [key,,kind] of fields) {
      const td = el("td",undefined,kinds.has(kind) ? "numeric" : "");
      const value = row[key];
      if (kind === "drill" && value && value !== "Unidentified") {
        const button = el("button",value,"text-button");
        button.type = "button";
        button.addEventListener("click",() => openProfile(value));
        td.append(button);
      } else if (kind === "points") {
        td.textContent = value === null ? "—" : signed(value * 100) + " pp";
        if (value) td.classList.add(value > 0 ? "positive" : "negative");
      } else {
        const format = {number,hours,percent,date:labelDate}[kind];
        td.textContent = format ? format(value) : value ?? "—";
      }
      tr.append(td);
    }
    tbody.append(tr);
  }
  $("table-body").replaceChildren(tbody);
  $("table-empty").hidden = Boolean(data.rows.length);
  state.totalPages = data.pages;
  state.page = data.page;
  const size = Number($("page-size").value);
  $("pages").textContent = data.total ? number((data.page-1)*size+1) + "–" + number(Math.min(data.page*size,data.total)) + " of " + number(data.total) : "0 results";
  $("prev").disabled = data.page <= 1;
  $("next").disabled = data.page >= data.pages;
}
async function refreshTable(withOverlay = true) {
  if (!state.applied || state.view === "overview") return;
  const view = state.view;
  const stamp = ++state.tableRequest;
  if (state.tableController) state.tableController.abort();
  state.tableController = new AbortController();
  const request = async () => {
    const data = await call("/api/table",tableFilters(),state.tableController.signal);
    if (stamp === state.tableRequest && view === state.view) renderTable(view,data);
  };
  try {
    if (withOverlay) await busy(request,"Loading results");
    else await request();
  } catch (err) { if (err.name !== "AbortError") message(err.message,true); }
}
function switchView(view) {
  state.view = view;
  state.page = 1;
  for (const item of all("[data-view]")) {
    if (item.dataset.view === view) item.setAttribute("aria-current","page");
    else item.removeAttribute("aria-current");
  }
  $("overview").hidden = view !== "overview";
  $("results").hidden = view === "overview";
  $("advertiser-controls").hidden = view !== "advertisers";
  $("explore-controls").hidden = view !== "explore";
  comparisonContext();
  const headings = {advertisers:["Advertisers","Compare India TV activity with selected competitors."],
                    explore:["Breakdown","Group the same filtered placements by one or two dimensions."],
                    placements:["Placements","Inspect the underlying NFCT records."]};
  if (view === "overview") {
    if (state.tableController) state.tableController.abort();
    if (state.summary) chart(state.summary);
  } else {
    [$("result-title").textContent,$("result-caption").textContent] = headings[view];
    $("table-body").replaceChildren();
    $("table-head").replaceChildren();
    $("table-empty").hidden = true;
    refreshTable();
  }
}
function goToAdvertisers(status,sort) {
  state.pendingComparison = null;
  state.tableChoice = {status,sort};
  $("status").value = status;
  $("sort").value = sort;
  switchView("advertisers");
}
async function openProfile(advertiser) {
  const stamp = ++state.profileRequest;
  state.profileName = advertiser;
  $("profile-name").textContent = advertiser;
  $("profile-caption").textContent = $("scope").textContent;
  $("profile-body").replaceChildren(el("p","Loading advertiser activity…"));
  $("profile").showModal();
  try {
    const data = await call("/api/overview",{...state.applied,advertiser:[advertiser]});
    if (stamp !== state.profileRequest || !$("profile").open) return;
    const stats = data.stats.current || {};
    const chartBars = el("div",undefined,"bars");
    const rows = data.channels.filter(item => item.placements > 0);
    bars(chartBars,rows,stats[state.metric],true);
    const label = number(stats.placements || 0) + " placements · " + hours(stats.airtime || 0) + " recorded airtime";
    $("profile-body").replaceChildren(el("p",label),chartBars);
  } catch (err) { if (stamp === state.profileRequest) $("profile-body").replaceChildren(el("p",err.message)); }
}
function pickerSelection() {
  $("selected-count").textContent = state.chosen.size ? number(state.chosen.size) + " selected" : "All values";
  $("pick-clear").disabled = !state.chosen.size;
  $("pick-all").disabled = !state.options.length || state.options.every(item => state.chosen.has(item.value));
}
function renderOptions(result) {
  const list = $("options");
  const items = new Map(result.values.map(item => [item.value,item]));
  for (const value of state.chosen) if (!items.has(value)) items.set(value,{value,count:null});
  list.replaceChildren();
  for (const item of items.values()) {
    const row = el("label",undefined,"option-row");
    const input = el("input");
    input.type = "checkbox"; input.checked = state.chosen.has(item.value);
    input.addEventListener("change",() => {
      if (input.checked) state.chosen.add(item.value);
      else state.chosen.delete(item.value);
      pickerSelection();
    });
    row.append(input,el("span",item.value),el("span",number(item.count),"count"));
    list.append(row);
  }
  if (!items.size) list.append(el("p","No matching values.","empty"));
  if (result.more) list.append(el("p","Search to find further values.","empty"));
  pickerSelection();
}
async function loadOptions() {
  const stamp = ++state.optionRequest;
  const key = state.picking;
  const query = $("option-search").value.trim();
  if (state.optionsController) state.optionsController.abort();
  state.optionsController = new AbortController();
  try {
    const data = await call("/api/options",{...formValues(),field:key,query},state.optionsController.signal);
    if (stamp !== state.optionRequest || !$("picker").open) return;
    state.options = data.values.filter(item => key !== "channel" || item.value !== "India TV");
    state.moreOptions = data.more;
    renderOptions({values:state.options,more:data.more});
  } catch (err) {
    if (stamp === state.optionRequest && err.name !== "AbortError") $("options").replaceChildren(el("p",err.message,"empty"));
  }
}
function openPicker(key) {
  if (!state.meta) return;
  state.picking = key;
  state.chosen = new Set(state.selected[key] || []);
  $("picker-title").textContent = state.meta.facets[key];
  $("picker-caption").textContent = key === "channel" ? "India TV stays in the comparison." : "Choose any number of values.";
  $("option-search").value = "";
  $("options").replaceChildren(el("p","Loading values…","empty"));
  $("pick-deck").hidden = key !== "channel";
  state.options = [];
  pickerSelection();
  $("picker").showModal();
  $("option-search").focus();
  loadOptions();
}
function initializeControls() {
  const fields = Object.entries(state.meta.facets).filter(([key]) => !["channel","advertiser"].includes(key));
  for (const [key,label] of fields) {
    const wrapper = el("div",label,"label");
    const button = el("button","All","select-button");
    button.type = "button"; button.dataset.facet = key;
    wrapper.append(button);
    $("advanced-grid").append(wrapper);
  }
  for (const [key,label] of Object.entries(state.meta.groups)) {
    $("group").add(new Option(label,key));
    $("split").add(new Option(label,key));
  }
  $("split").insertBefore(new Option("No split",""),$("split").firstChild);
  $("group").value = "channel";
  $("split").value = "";
  for (const id of ["from","to","compare-from","compare-to"]) {
    $(id).min = state.meta.first;
    $(id).max = state.meta.last;
  }
  if (!state.meta.has_prior_year) $("compare").querySelector('option[value="year"]').disabled = true;
}
function setPreset() {
  const preset = $("preset").value;
  if (!preset || !state.meta) return;
  const last = state.meta.last;
  let start = state.meta.first;
  if (preset === "month") start = last.slice(0,7) + "-01";
  else if (preset !== "all") {
    const span = new Date(last + "T00:00:00Z");
    span.setUTCDate(span.getUTCDate() - Number(preset) + 1);
    start = span.toISOString().slice(0,10);
  }
  $("from").value = start < state.meta.first ? state.meta.first : start;
  $("to").value = last;
  refreshControls();
}
function resetFilters() {
  if (!state.meta) return;
  state.selected = {};
  state.pendingComparison = null;
  state.tableChoice = {...defaultTableChoice};
  $("preset").value = "all";
  $("compare").value = "none";
  $("status").value = "all";
  $("sort").value = "market";
  for (const key of [...detailInputs,"compare_from","compare_to"]) $(key.replaceAll("_","-")).value = "";
  setPreset();
  refresh();
}
function download() {
  if (!state.applied || state.view === "overview") return;
  const form = document.createElement("form");
  form.method = "post"; form.action = "/api/export"; form.hidden = true;
  const input = document.createElement("input");
  input.type = "hidden"; input.name = "filters"; input.value = JSON.stringify(tableFilters());
  form.append(input);
  document.body.append(form);
  form.submit();
  setTimeout(() => form.remove(),500);
}
function bind() {
  document.addEventListener("click",event => {
    const close = event.target.closest("[data-close]");
    if (close) {
      if (close.dataset.close === "comparison-picker") cancelComparisonSetup();
      $(close.dataset.close).close();
      return;
    }
    const facet = event.target.closest("[data-facet]");
    if (facet) openPicker(facet.dataset.facet);
  });
  $("filters").addEventListener("submit",event => { event.preventDefault(); refresh(); });
  $("preset").addEventListener("change",setPreset);
  for (const id of ["from","to"]) $(id).addEventListener("change",() => {
    $("preset").value = ""; refreshControls();
  });
  for (const key of ["compare","compare_from","compare_to",...detailInputs]) $(key.replaceAll("_","-")).addEventListener("input",refreshControls);
  $("more-filters").addEventListener("click",() => $("advanced").showModal());
  $("apply-advanced").addEventListener("click",() => { $("advanced").close(); refresh(); });
  $("reset").addEventListener("click",resetFilters);
  $("choose").addEventListener("click",() => {
    if (state.chosen.size) state.selected[state.picking] = [...state.chosen];
    else delete state.selected[state.picking];
    $("picker").close();
    refreshControls();
  });
  $("pick-clear").addEventListener("click",() => { state.chosen.clear(); renderOptions({values:state.options,more:state.moreOptions}); });
  $("pick-all").addEventListener("click",() => { for (const item of state.options) state.chosen.add(item.value); renderOptions({values:state.options,more:state.moreOptions}); });
  $("pick-deck").addEventListener("click",() => { state.chosen = new Set(state.meta.peer_groups["Deck channels"]); renderOptions({values:state.options,more:state.moreOptions}); });
  $("option-search").addEventListener("input",() => { clearTimeout(state.searchTimer); state.searchTimer = setTimeout(loadOptions,190); });
  $("picker").addEventListener("close",() => { clearTimeout(state.searchTimer); if (state.optionsController) state.optionsController.abort(); });
  $("profile-explore").addEventListener("click",async () => {
    state.selected.advertiser = [state.profileName];
    $("profile").close();
    $("group").value = "channel"; $("split").value = "month";
    await refresh();
    switchView("explore");
  });
  $("compare-latest").addEventListener("click",() => configureComparison("latest"));
  $("compare-current-range").addEventListener("click",() => configureComparison("selected"));
  $("compare-choose-dates").addEventListener("click",() => configureComparison("manual"));
  $("comparison-picker").addEventListener("cancel",cancelComparisonSetup);
  for (const item of all("[data-metric]")) item.addEventListener("click",() => {
    state.metric = item.dataset.metric;
    for (const other of all("[data-metric]")) other.setAttribute("aria-pressed",String(item===other));
    if (state.summary) drawSummary(state.summary);
    if (state.view === "explore") { state.page = 1; refreshTable(); }
  });
  for (const item of all("[data-view]")) item.addEventListener("click",() => switchView(item.dataset.view));
  for (const id of ["status","sort"]) $(id).addEventListener("change",() => {
    const control = $(id);
    const value = control.value;
    const label = control.selectedOptions[0].textContent;
    if (!state.summary?.comparison && comparisonChoices[id].has(value)) {
      control.value = state.tableChoice[id];
      showComparisonPicker(id,value,label);
      return;
    }
    state.pendingComparison = null;
    state.tableChoice[id] = value;
    comparisonContext();
    state.page = 1;
    refreshTable();
  });
  for (const id of ["group","split","page-size"]) $(id).addEventListener("change",() => {
    if ($("group").value === $("split").value) $("split").value = "";
    state.page = 1;
    refreshTable();
  });
  $("trend-mode").addEventListener("change",async () => {
    if (!state.applied) return;
    const stamp = ++state.changes;
    try {
      const data = await busy(() => call("/api/overview",{...state.applied,trend:$("trend-mode").value}));
      if (stamp !== state.changes) return;
      state.summary = data;
      drawSummary(data);
    } catch (err) { message(err.message,true); }
  });
  $("prev").addEventListener("click",() => { if (state.page > 1) { state.page--; refreshTable(); } });
  $("next").addEventListener("click",() => { if (state.page < state.totalPages) { state.page++; refreshTable(); } });
  $("export").addEventListener("click",download);
}
async function init() {
  bind();
  try {
    state.meta = await call("/api/metadata");
    $("source-status").textContent = "Data through " + labelDate(state.meta.last) + " · " + number(state.meta.records) + " placements";
    $("source-status").title = state.meta.source;
    initializeControls();
    resetFilters();
  } catch (err) {
    $("source-status").textContent = "Data unavailable";
    message(err.message,true);
  }
}
init();
