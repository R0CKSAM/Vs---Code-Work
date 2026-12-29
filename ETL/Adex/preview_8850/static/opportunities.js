"use strict";

const opportunityTypes = new Map([
  ["all", "All types"], ["winback", "Win back"], ["new", "New opportunity"], ["protect", "Protect share"],
  ["lapsed", "Lapsed"], ["new_on_channel", "New on channel"], ["declining", "Declining"], ["growing", "Growing"],
]);
const peerOpportunityTypes = ["winback", "new", "protect"];
const channelOpportunityTypes = ["lapsed", "new_on_channel", "declining", "growing"];
const opportunityDescriptions = {
  winback: "The focus channel had airtime in the prior period. This period, only peers have airtime.",
  new: "Peers have airtime this period. The focus channel has zero airtime in both periods.",
  protect: "The focus channel still has airtime. Its share fell while combined airtime held steady or grew.",
  lapsed: "The advertiser had airtime on this channel in the prior period and zero this period.",
  new_on_channel: "The advertiser has airtime on this channel this period and had zero in the prior period.",
  declining: "The advertiser still has airtime on this channel, but its FCT fell.",
  growing: "The advertiser had airtime in both periods and increased its FCT on this channel.",
};
const agencyColumns = [["agency", "Master agency"], ["zone", "Zone"]];
const peerSummaryColumns = [
  ["current", "Focus FCT", fct], ["share", "Focus share", share], ["leading_peer", "Leading peer"], ["gap", "Gap to peer (sec.)", fct],
];
const peerDetailColumns = [
  ["peer_fct", "Current peer FCT", fct], ["leading_peer", "Leading peer"], ["share", "Focus share", share],
  ["share_change_pp", "Share change (pp)", fct],
];
const airtimeColumns = [["prior", "Prior FCT", fct], ["current", "Current FCT", fct]];
const airtimeChangeColumn = ["fct_change", "FCT change (sec.)", fct];
const salesSettingsKey = "adex.sales-view:" + accountName;
let salesFocus;
try { salesFocus = JSON.parse(sessionStorage.getItem(salesSettingsKey))?.focus; } catch { /* Defaults apply. */ }
const salesTables = {
  opportunities: {prefix: "opportunity"},
  shortlist: {prefix: "shortlist"},
};
for (const table of Object.values(salesTables)) {
  const region = el(table.prefix + "Region");
  table.matrix = region.firstElementChild;
  table.scroll = bindReportScroll(el(table.prefix + "ScrollTools"), region.closest(".channel-board"), () => [region]);
  region.addEventListener("scroll", () => table.scroll.sync(region), {passive: true});
  table.showRows = progressiveRows(el(table.prefix + "Rows"), el(table.prefix + "Loaded"));
}
let salesReport;
let salesFilterKey;
let salesGroup;
let salesType = "all";

function resetSalesShortlist(group, type = "all") {
  salesGroup = group;
  salesType = type;
  salesTables.shortlist.sort = undefined;
  el("opportunitySearch").value = "";
}

function openSalesShortlist(group, type) {
  resetSalesShortlist(group, type);
  openTable("shortlist");
  el("shortlistHeading").focus({preventScroll: true});
}

function opportunityColumns(summary) {
  const scope = salesReport.scope;
  const changeColumn = scope.normalized_change ? ["fct_change", "FCT change per month (sec.)", fct] : airtimeChangeColumn;
  if (!summary) {
    return [["advertiser", "Advertiser"], ["status", "Opportunity"], ...agencyColumns,
      ...airtimeColumns, ...(scope.compare_peers ? peerDetailColumns : [changeColumn])];
  }
  const metrics = scope.compare_peers ? peerSummaryColumns
    : scope.trend_available ? [...airtimeColumns, changeColumn] : [airtimeColumns[1]];
  const statuses = scope.compare_peers ? peerOpportunityTypes : channelOpportunityTypes;
  return [...agencyColumns, ...metrics, ...(scope.trend_available ? statuses.map(key => [key, opportunityTypes.get(key), number]) : [])];
}

function opportunityRows(summary, {sort, direction}) {
  const query = summary ? "" : el("opportunitySearch").value.trim().toLowerCase();
  const rows = summary ? [...salesReport.summary] : salesReport.opportunities.filter(row =>
    (!salesGroup || (row.agency === salesGroup.agency && row.zone === salesGroup.zone)) &&
    (salesType === "all" || row.status === salesType) &&
    (!query || row.advertiser.toLowerCase().includes(query)));
  return rows.sort((a, b) => {
    const left = a[sort];
    const right = b[sort];
    const order = typeof left === "number" || typeof right === "number"
      ? sortMetric(left, right, direction)
      : direction * String(left ?? "").localeCompare(String(right ?? ""));
    return order || (a.advertiser ?? a.agency).localeCompare(b.advertiser ?? b.agency)
      || a.zone.localeCompare(b.zone) || a.agency.localeCompare(b.agency);
  });
}

function renderOpportunities(focusSort) {
  const table = salesTables[view];
  const summary = view === "opportunities";
  const focusButton = el(table.prefix + "Focus");
  const {focus, focus_choices: channels} = salesReport.scope;
  focusButton.hidden = channels.length < 2;
  if (!focusButton.hidden) {
    focusButton.textContent = "Focus: " + focus;
    bindSinglePicker(focusButton, "Focus channel", () => channels.map(channel => [channel, channel]), focus, channel => {
      salesFocus = channel;
      try { sessionStorage.setItem(salesSettingsKey, JSON.stringify({focus: channel})); } catch { /* Keep the in-page selection. */ }
      loadOpportunities();
    });
  }
  const statuses = salesReport.scope.compare_peers ? peerOpportunityTypes : channelOpportunityTypes;
  if (!summary) {
    const type = el("opportunityType");
    if (salesType !== "all" && !statuses.includes(salesType)) {
      salesType = "all";
      table.sort = undefined;
    }
    type.disabled = el("opportunitySearch").disabled = !salesReport.opportunities.length;
    el("clearShortlistGroup").hidden = !salesGroup;
    type.textContent = opportunityTypes.get(salesType);
    type.setAttribute("aria-label", `Opportunity type: ${type.textContent}`);
    bindSinglePicker(type, "Opportunity type", () => ["all", ...statuses].map(key => [key, opportunityTypes.get(key)]), salesType, value => {
      salesType = value;
      table.sort = undefined;
      renderOpportunities();
    }, false);
  }
  describeOpportunityScope(salesReport.scope, el(table.prefix + "Scope"), summary ? undefined : salesGroup);

  const columns = opportunityColumns(summary);
  table.matrix.style.setProperty("--column-count", columns.length - 1);
  if (!columns.some(([key]) => key === table.sort)) {
    if (summary) {
      table.sort = salesReport.scope.compare_peers ? "gap" : "current";
      table.direction = -1;
    } else {
      table.sort = salesReport.scope.compare_peers ? (salesType === "protect" ? "share_change_pp" : "peer_fct")
        : ["lapsed", "declining", "growing"].includes(salesType) ? "fct_change" : "current";
      table.direction = ["protect", "lapsed", "declining"].includes(salesType) ? 1 : -1;
    }
  }
  const heading = node("tr", "");
  for (const [key, label, formatter] of columns) {
    const cell = node("th", "", formatter ? "number" : "");
    const button = node("button", label);
    cell.scope = "col";
    button.type = "button";
    button.dataset.sortOpportunity = key;
    if (opportunityDescriptions[key]) button.title = opportunityDescriptions[key];
    if (key === "share") button.title = `${salesReport.scope.focus} FCT divided by total FCT across the channels in scope.`;
    if (key === "gap") button.title = "Seconds behind the leading peer, when a peer leads.";
    if (key === table.sort) cell.setAttribute("aria-sort", table.direction === 1 ? "ascending" : "descending");
    cell.dataset.salesColumn = key;
    button.onclick = () => {
      table.direction = table.sort === key ? -table.direction : formatter ? -1 : 1;
      table.sort = key;
      renderOpportunities(key);
    };
    cell.append(button);
    heading.append(cell);
  }
  el(table.prefix + "Head").replaceChildren(heading);
  if (focusSort) heading.querySelector(`[data-sort-opportunity="${focusSort}"]`)?.focus({preventScroll: true});
  const rows = opportunityRows(summary, table);
  const conflict = salesReport.scope.channel_key_conflict;
  const message = conflict ? `The selected channel/advertiser key is for ${conflict}. Change the channel or clear the key filter.`
    : summary ? "No airtime matches these filters." : "No advertiser opportunities match these filters.";
  table.showRows(rows, item => {
    const row = node("tr", "");
    columns.forEach(([key, , formatter], index) => {
      const value = item[key];
      const text = formatter ? displayMetric(value, formatter) : value ?? "—";
      const cell = node(index === 0 ? "th" : "td", "", formatter ? "number" : "");
      if (index === 0) cell.scope = "row";
      if (summary && allowedView(null,"shortlist") &&
          ((key === "agency" && statuses.some(status => item[status] > 0)) || (opportunityDescriptions[key] && value > 0))) {
        const link = node("button", text, "drill-link");
        link.type = "button";
        link.setAttribute("aria-label", key === "agency" ? `Review ${item.agency}, ${item.zone}`
          : `${text} ${opportunityTypes.get(key)} opportunities for ${item.agency}, ${item.zone}`);
        link.onclick = () => openSalesShortlist(item, key === "agency" ? "all" : key);
        cell.append(link);
      } else if (key === "status") {
        const badge = node("span", opportunityTypes.get(value), "opportunity-badge");
        badge.dataset.opportunityType = value;
        badge.title = opportunityDescriptions[value];
        cell.append(badge);
      } else {
        cell.textContent = text;
      }
      row.append(cell);
    });
    return row;
  }, columns.length, message);
  table.scroll.update();
  setReportDownload(view, rows.length > 0);
}

function describeOpportunityScope(scope, scopeLabel, group) {
  const label = months => scope.date_labels?.[months === scope.prior ? "prior" : "current"] || dateLabel(months[0], months.at(-1));
  const peers = scope.channels.filter(channel => channel !== scope.focus);
  const peerLabel = scope.deck_channels ? `${peers.length} deck peers` : peers.length > 3 ? `${peers.length} selected peers` : peers.join(", ");
  const channel = scope.compare_peers ? `${scope.focus} vs ${peerLabel}` : scope.focus || "No matching channel";
  const notes = [];
  if (scope.combine_excluded) notes.push("Combine excluded");
  if (scope.current_months_available < scope.current.length) notes.push(`Current coverage: ${scope.current_months_available}/${scope.current.length} months`);
  if (scope.reference === "none") notes.push("Current period only");
  else if (scope.focus && !scope.trend_available) notes.push("Period comparison unavailable for incomplete coverage");
  if (scope.normalized_change) notes.push("Growth compares average FCT per month");
  const excluded = scope.excluded_peers;
  if (excluded.length) {
    const issueLabel = excluded.slice(0, 3).join(", ") + (excluded.length > 3 ? ` + ${excluded.length - 3} more` : "");
    notes.push(`Excluded for incomplete current coverage: ${issueLabel}`);
  }
  if (group) notes.unshift(group.agency, group.zone);
  scopeLabel.replaceChildren(node("span", label(scope.current), "scope-current"));
  if (scope.prior.length) scopeLabel.append(" vs ", node("span", label(scope.prior), "scope-prior"));
  const channelLabel = node(view === "shortlist" ? "button" : "span", channel, "scope-channel");
  if (view === "shortlist") {
    channelLabel.type = "button";
    channelLabel.classList.add("filter-button");
    channelLabel.setAttribute("aria-controls", "filterValues");
    channelLabel.setAttribute("aria-label", `Change channel, currently ${channel}`);
    channelLabel.onclick = event => {
      event.stopPropagation();
      const channelFilter = fieldButtons.find(button => button.dataset.field === "channel");
      channelFilter.scrollIntoView({block: "nearest"});
      channelFilter.click();
    };
  }
  scopeLabel.append(" · ", channelLabel);
  if (notes.length) scopeLabel.append(" · " + notes.join(" · "));
  scopeLabel.title = scope.channels.join(", ") + (scope.missing.length ? "\nMissing months:\n" +
    scope.missing.slice(0, 8).map(item => `${item.channel} · ${monthLabel(item.month)}`).join("\n") : "");
}

async function loadOpportunities() {
  const table = salesTables[view];
  const summary = view === "opportunities";
  const focusButton = el(table.prefix + "Focus");
  const restoreFocus = document.activeElement === focusButton;
  const current = beginReport(summary ? "Loading agency opportunities…" : "Loading sales shortlist…");
  const query = new URLSearchParams(active);
  if (salesFocus) query.set("focus", salesFocus);
  const filterKey = query.toString();
  if (salesFilterKey !== filterKey) {
    resetSalesShortlist();
    salesTables.opportunities.sort = undefined;
  }
  try {
    if (salesFilterKey !== filterKey || salesReport?.revision !== revision) {
      const scope = el(table.prefix + "Scope");
      scope.textContent = "";
      scope.removeAttribute("title");
      focusButton.hidden = true;
      if (!summary) {
        el("clearShortlistGroup").hidden = true;
        el("opportunityType").disabled = el("opportunitySearch").disabled = true;
      }
      el(table.prefix + "Head").replaceChildren();
      table.showRows([]);
      table.matrix.style.removeProperty("--column-count");
      table.scroll.update();
      const result = await get("/api/sales-opportunities?" + query, current.signal);
      if (current !== reportRequest) return;
      revision = result.revision;
      salesReport = result;
      salesFilterKey = filterKey;
    }
    applyReportDates(salesReport.scope.date_labels, salesReport.scope.trend_available);
    renderOpportunities();
    if (restoreFocus && document.activeElement === document.body && !focusButton.hidden) focusButton.focus({preventScroll: true});
  } catch (error) {
    if (!current.signal.aborted) {
      table.showRows([], null, 1, error.message);
    }
  } finally {
    finishReport(current);
  }
}

el("opportunitySearch").oninput = () => renderOpportunities();
el("clearShortlistGroup").onclick = () => {
  salesGroup = undefined;
  renderOpportunities();
  el("shortlistHeading").focus({preventScroll: true});
};
function exportSalesTable(summary, table) {
  const columns = opportunityColumns(summary);
  const scope = salesReport.scope;
  const headings = [...columns.map(([key, label]) => key === "share" ? label + " (%)" : label),
    "Focus channel", "Current months", "Prior months", "Channels in scope", "Peers with incomplete current coverage", "Combine excluded"];
  const rows = opportunityRows(summary, table).map(row => [...columns.map(([key]) => {
    if (key === "status") return opportunityTypes.get(row.status);
    return key === "share" && row.share != null ? row.share * 100 : row[key];
  }), scope.focus, scope.current.join(", "), scope.trend_available ? scope.prior.join(", ") : "", scope.channels.join(", "), scope.excluded_peers.join(", "),
    scope.combine_excluded ? "Yes" : "No"]);
  downloadCsv(summary ? "Adex Agency and Zone Sales Opportunities.csv" : "Adex Sales Shortlist.csv", headings, rows);
}
csvExports.set("opportunities", () => exportSalesTable(true, salesTables.opportunities));
csvExports.set("shortlist", () => exportSalesTable(false, salesTables.shortlist));
