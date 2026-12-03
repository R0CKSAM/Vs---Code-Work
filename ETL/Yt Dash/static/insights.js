"use strict";

(() => {
  const viewMenu = el("dashboardView");
  const viewOptions = [...viewMenu.querySelectorAll("[data-view]")];
  const body = el("insightBody");
  const controls = el("insightControls");
  const reports = el("insightResults");
  const comparisonColors = ["#6834b5", "#08745c", "#2364a6"];
  const decimal = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 1, signDisplay: "auto"});
  const pct = n => n == null ? "—" : decimal.format(n) + "%";
  const count = n => n == null ? "—" : decimal.format(n);
  let selectedTab = "overview";
  let mode = "channel";
  let chart;

  const views = {
    compare: ["The end date versus yesterday and the previous seven-day median at the same IST minute. The median needs at least three days with data.", showCompare],
    changes: ["Largest rises and drops over 5, 15 and 60 minutes. Every minute in a window must have a usable count.", showChanges],
    health: ["Coverage and lookup errors by channel, in minutes. Collector errors are counted separately from audience figures.", showHealth],
  };

  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function text(value) {
    return node("p", value, "insight-note");
  }

  function table(headers, rows, label) {
    const container = node("div", null, "insight-table");
    container.tabIndex = 0;
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", label);
    const grid = node("table");
    const heading = grid.createTHead().insertRow();
    for (const header of headers) {
      const th = node("th", header);
      th.scope = "col";
      heading.append(th);
    }
    const tbody = grid.createTBody();
    if (!rows.length) emptyRow(tbody, "No matching data for this selection", headers.length);
    for (const row of rows) tableRow(tbody, row);
    container.append(grid);
    return container;
  }

  function metric(label, value, note) {
    const item = node("div", null, "metric");
    item.append(node("h3", label), node("strong", value));
    if (note) item.append(node("small", note));
    return item;
  }

  function metrics(...cards) {
    const section = node("div", null, "insight-metrics");
    section.append(...cards);
    body.append(section);
  }

  function drawChart(labels, datasets, label) {
    if (!datasets.some(series => series.data.some(value => value != null))) {
      body.append(text("No comparable samples for this selection."));
      return;
    }
    const frame = node("div", null, "chart-frame insight-chart");
    const canvas = node("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
    frame.append(canvas);
    body.append(frame);
    if (!window.Chart) {
      frame.replaceChildren(text("Chart could not load. Summary values are still available."));
      return;
    }
    chart = new Chart(canvas, {
      type: "line",
      data: {labels, datasets: datasets.map((series, index) => ({
        ...series, borderColor: comparisonColors[index], backgroundColor: comparisonColors[index],
        pointRadius: ({dataIndex}) => series.data[dataIndex] != null && series.data[dataIndex - 1] == null && series.data[dataIndex + 1] == null ? 2 : 0,
        spanGaps: false, borderWidth: 1.7,
      }))},
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: {mode: "index", intersect: false},
        plugins: {
          legend: {position: "bottom", display: datasets.length > 1, labels: {usePointStyle: true}},
          tooltip: {callbacks: {label: item => item.dataset.label + ": " + count(item.parsed.y)}},
        },
        scales: {
          x: {ticks: {maxTicksLimit: 8, maxRotation: 0}, grid: {display: false}},
          y: {beginAtZero: true, ticks: {callback: value => count(value)}, grid: {color: "#ebe4f3"}},
        },
      },
    });
  }

  function showCompare(data) {
    const latest = data.points.findLast(row => row[1] != null);
    const change = baseline => {
      if (latest?.[baseline] == null) return ["—", "No comparison at that minute"];
      const baselineCount = latest[baseline];
      const delta = latest[1] - baselineCount;
      return [(delta > 0 ? "+" : "") + count(delta), baselineCount === 0 ? "Baseline of zero" :
        (delta > 0 ? "+" : "") + pct(delta / baselineCount * 100)];
    };
    metrics(
      metric("Latest usable count", count(latest?.[1]), latest ? data.date + " · " + latest[0] + " IST" : data.date),
      metric("Change vs yesterday", ...change(2)),
      metric("Change vs 7-day median", ...change(3)),
      metric("Baseline days at that minute", count(latest?.[4]), "Up to seven calendar days"),
    );
    drawChart(data.points.map(row => row[0]), [
      {label: data.date, data: data.points.map(row => row[1])},
      {label: "Previous day", data: data.points.map(row => row[2])},
      {label: "7-day median", data: data.points.map(row => row[3])},
    ], "Concurrency by IST minute across the comparison periods");
  }

  function showChanges(data) {
    const headers = ["Channel / video", "Window IST", "From", "To", "Change", "Change %"];
    for (const group of data.groups) {
      body.append(node("h3", group.minutes + "-minute changes"));
      for (const [direction, label] of [["rise", "Largest rises"], ["drop", "Largest drops"]]) {
        const rows = group[direction].map(row => [
          row.title ? row.title + " · " + row.channel : row.video ? row.video + " · " + row.channel : row.channel,
          row.from_date + " " + row.from + "–" + (row.date !== row.from_date ? row.date + " " : "") + row.to,
          count(row.before), count(row.after),
          (row.delta > 0 ? "+" : "") + count(row.delta), row.before ? pct(100 * row.delta / row.before) : "—",
        ]);
        body.append(node("h4", label), table(headers, rows, group.minutes + "-minute " + label.toLowerCase()));
      }
    }
  }

  function showHealth(data) {
    body.append(table(["Channel", "Last sample IST", "Sampled minutes", "Usable counts", "Coverage", "Lookup / discovery errors", "No live streams", "No sample"],
      data.rows.map(row => [row.name, stamp(row.latest), count(row.samples), count(row.counts),
        row.elapsed ? pct(100 * row.counts / row.elapsed) : "—",
        count(row.errors), count(row.inactive), count(Math.max(0, row.elapsed - row.samples))]),
      "Collector health"));
  }

  function setupControls(tab) {
    controls.replaceChildren();
    if (tab === "changes") {
      const label = node("label", "Measure");
      const picker = node("select");
      for (const [value, title] of [["channel", "Channels"], ["video", "Live videos"]]) {
        const option = node("option", title);
        option.value = value;
        picker.append(option);
      }
      picker.value = mode;
      picker.addEventListener("change", () => { mode = picker.value; load(); });
      label.append(picker);
      controls.append(label);
    }
  }

  function activate(option) {
    const tab = option.dataset.view;
    for (const item of viewOptions) {
      if (item === option) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    closeFilterMenu(el("accountPicker"));
    if (tab !== selectedTab) {
      selectedTab = tab;
      chart?.destroy();
      chart = null;
      reports.hidden = tab === "overview";
      el("reportResults").hidden = tab !== "overview";
      el("export").hidden = tab !== "overview";
      body.replaceChildren();
      if (tab !== "overview") {
        el("insightTitle").textContent = option.textContent;
        el("insightDescription").textContent = views[tab][0];
        setupControls(tab);
      }
    }
    load();
  }

  for (const option of viewOptions) option.addEventListener("click", () => activate(option));

  window.ytInsights = {
    selected: () => selectedTab === "overview" ? null : selectedTab,
    addParams(params) {
      if (selectedTab === "changes") params.set("mode", mode);
    },
    paint(tab, data) {
      if (tab !== selectedTab) return;
      chart?.destroy();
      chart = null;
      body.replaceChildren();
      views[tab][1](data);
    },
  };
})();
