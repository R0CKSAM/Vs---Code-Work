"use strict";

const yearlyTables = [];

async function loadYearlyOverview() {
  const current = beginReport("Loading Yearly Overview…");
  const container = el("yearlyTables");
  const status = el("yearlyStatus");
  for (const table of yearlyTables) table.showRows([]);
  yearlyTables.length = 0;
  container.replaceChildren();
  status.textContent = "Loading Yearly Overview…";
  try {
    const params = new URLSearchParams(active);
    const advertiser = basis === "advertiser";
    if (advertiser) params.set("by", basis);
    const result = await get("/api/yearly-overview?" + params, current.signal);
    if (current !== reportRequest) return;
    revision = result.revision;
    if (!result.years.length) {
      const message = "No years match the selected filters.";
      container.append(node("p", message, "empty"));
      status.textContent = message;
      return;
    }
    const availableYears = new Set(result.years.map(period => period.year));
    for (const period of result.years) {
      const section = el("yearlyTableTemplate").content.firstElementChild.cloneNode(true);
      const heading = section.querySelector("h2");
      if (period !== result.years.at(-1)) heading.classList.add("period-prior");
      heading.id = "yearlyHeading" + period.year;
      heading.textContent = period.year;
      section.setAttribute("aria-labelledby", heading.id);
      section.querySelector(".table-scroll").setAttribute("aria-labelledby", heading.id);
      const range = section.querySelector(".yearly-period span");
      range.textContent = dateLabel(period.from, period.to);
      if (period.covered < period.expected) {
        range.append(" · ", node("strong", `${period.covered}/${period.expected} months available`, "coverage-tag"));
      } else if (period.aligned === false) {
        range.append(" · ", node("strong", "Partial coverage", "coverage-tag"));
      }
      if (availableYears.has(period.year - 1)) {
        section.querySelector('[data-sort="fct_growth"]').append(
          node("span", `vs ${period.year - 1}`, "compare-reference"));
      }
      const table = {
        year: period.year,
        from: period.from,
        to: period.to,
        covered: period.covered,
        expected: period.expected,
        items: advertiser ? period.advertisers : period.channels,
        order: "fct_seconds",
        direction: -1,
        buttons: [...section.querySelectorAll("[data-sort]")],
        showRows: progressiveRows(section.querySelector("tbody"), section.querySelector("[role=status]")),
      };
      for (const button of table.buttons) button.onclick = () => {
        const key = button.dataset.sort;
        table.direction = table.order === key ? -table.direction : key === "channel" ? 1 : -1;
        table.order = key;
        renderYearlyTable(table);
      };
      yearlyTables.push(table);
      container.append(section);
      renderYearlyTable(table);
    }
    setReportDownload("yearly", true);
    status.textContent = `${number.format(result.years.length)} years loaded`;
  } catch (error) {
    if (!current.signal.aborted) {
      container.replaceChildren(node("p", error.message, "empty"));
      status.textContent = error.message;
    }
  } finally {
    finishReport(current);
  }
}

function renderYearlyTable(table) {
  const rows = sortOverviewRows(table.items, table.order, table.direction);
  updateOverviewHead(table.buttons, table.order, table.direction);
  table.showRows(rows, item => {
    const row = overviewRow(item, table.year);
    if (basis === "channel") {
      row.classList.add("yearly-channel-row");
      row.style.setProperty("--channel-hue", channelHue(item.channel));
    }
    const growth = item.fct_growth;
    const cell = node("td", "", "number");
    if (growth == null) {
      cell.textContent = "—";
      cell.title = "No comparable prior-year airtime";
    } else {
      const direction = growth > 0 ? " up" : growth < 0 ? " down" : "";
      cell.append(node("span", signedShare(growth), "delta yearly-growth" + direction));
    }
    row.append(cell);
    return row;
  }, 6);
}

csvExports.set("yearly", () => {
  const rows = yearlyTables.flatMap(table => sortOverviewRows(table.items, table.order, table.direction)
    .map(item => [table.year, table.from, table.to, table.covered, table.expected, ...overviewCsvRow(item),
      item.fct_growth == null ? null : item.fct_growth * 100]));
  downloadCsv("Adex Yearly Overview.csv",
    ["Year", "Period start", "Period end", "Months available", "Months selected", ...overviewCsvHeadings(), "FCT growth (%)"], rows);
});
