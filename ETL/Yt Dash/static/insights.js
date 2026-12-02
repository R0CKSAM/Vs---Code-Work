"use strict";

(() => {
  const tabs = [...el("dashboardTabs").querySelectorAll("[role=tab]")];
  const body = el("insightBody");
  const controls = el("insightControls");
  const reports = el("insightResults");
  const decimal = new Intl.NumberFormat("en-IN", {maximumFractionDigits: 1, signDisplay: "auto"});
  const pct = n => n == null ? "—" : decimal.format(n) + "%";
  const count = n => n == null ? "—" : decimal.format(n);
  let selectedTab = "overview";
  let mode = "channel";
  let search = "";
  let video = "";
  let videoChannel = "";
  let chart;
  let searchTimer;
  let hasResults = false;

  const views = {
    compare: ["The end date versus yesterday and the previous seven-day median at the same IST minute. The median needs at least three days with data.", showCompare],
    changes: ["Largest rises and drops over 5, 15 and 60 minutes. Every minute in a window must have a usable count.", showChanges],
    peaks: ["Highest reported minute and the best uninterrupted 15-minute average in the selected period.", showPeaks],
    share: ["Share at the latest minute on the end date with a count for every channel tracked in the archive that day.", showShare],
    videos: ["Open a video to see its timeline, peak and share of its channel’s reported audience.", showVideos],
    heatmap: ["Mean reported concurrency by IST hour. Each cell shows how many minutes contributed.", showHeatmap],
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
        ...series, borderColor: palette[index], backgroundColor: palette[index],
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
          row.date + " " + row.from + "–" + row.to, count(row.before), count(row.after),
          (row.delta > 0 ? "+" : "") + count(row.delta), row.before ? pct(100 * row.delta / row.before) : "—",
        ]);
        body.append(node("h4", label), table(headers, rows, group.minutes + "-minute " + label.toLowerCase()));
      }
    }
  }

  function showPeaks(data) {
    body.append(table(["Channel", "Peak viewers", "Peak IST", "Best 15-min avg", "Best window IST"],
      data.rows.map(row => [row.name, count(row.peak), row.peak_at || "—", count(row.average), row.average_at || "—"]),
      "Peak and sustained audience"));
  }

  function showShare(data) {
    metrics(metric("Reported across tracked channels", count(data.total), data.time ? data.date + " · " + data.time + " IST" : "No shared measurement minute"),
      metric("Channels tracked", count(data.tracked), "Denominator includes all tracked channels for " + data.date));
    const rows = [...data.rows].sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
    body.append(table(["Channel", "Concurrent viewers", "Share of tracked audience"],
      rows.map(row => [row.name, count(row.count), pct(row.share)]), "Channel share"));
  }

  function showVideos(data) {
    if (data.detail) {
      const item = data.detail;
      body.append(node("h3", item.title), text(item.channel + " · " + item.video));
      metrics(metric("Peak viewers", count(item.peak)),
        metric("First live sample", stamp(item.first) + " IST"),
        metric("Last live sample", stamp(item.last) + " IST"),
        metric("Share of channel audience", pct(item.share), "Matched minutes while this video had a count"));
      if (item.band > 1) body.append(text("Chart shows the peak minute in each " + item.band + "-minute band."));
      drawChart(data.points.map(([label]) => stamp(label)), [{label: "Concurrent viewers", data: data.points.map(row => row[1])}], "Video concurrency timeline in IST");
    } else if (video) {
      body.append(text("That video has no live samples in the selected dates and channels."));
    }
    body.append(text("Showing " + count(data.rows.length) + " of " + count(data.matches) + " matching live videos."));
    const rows = data.rows.map(item => {
      const button = node("button", item.title, "inline-action video-choice");
      button.type = "button";
      button.addEventListener("click", () => {
        video = item.video;
        videoChannel = item.channel_key;
        load();
      });
      return [button, item.channel, item.video, count(item.peak), stamp(item.last)];
    });
    body.append(table(["Video", "Channel", "Video ID", "Peak", "Last live IST"], rows, "Video catalog"));
  }

  function showHeatmap(data) {
    const peak = Math.max(1, ...data.rows.flatMap(row => row.hours.map(([value]) => value || 0)));
    const grid = table(["Date", ...Array.from({length: 24}, (_, hour) => String(hour).padStart(2, "0") + ":00")],
      data.rows.map(row => [row.date, ...row.hours.map(([value, minutes]) => {
        const cell = node("span", count(value), "heat-value");
        cell.dataset.level = value == null ? "missing" : String(Math.min(4, Math.floor(value / peak * 5)));
        cell.title = value == null ? "No usable count" : count(minutes) + " measured " + (minutes === 1 ? "minute" : "minutes");
        cell.setAttribute("aria-label", count(value) + " viewers, " + minutes + " measured minutes");
        return cell;
      })]), "Hourly concurrency in IST");
    grid.classList.add("heatmap");
    body.append(grid);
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
    } else if (tab === "videos") {
      const label = node("label", "Find a video");
      const input = node("input");
      input.type = "search";
      input.placeholder = "Title, channel or video ID";
      input.value = search;
      input.addEventListener("input", () => {
        search = input.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => load(true), 250);
      });
      const clear = node("button", "Clear video");
      clear.type = "button";
      clear.addEventListener("click", () => { video = ""; videoChannel = ""; load(); });
      label.append(input);
      controls.append(label, clear);
    }
  }

  function activate(tab, focus = false) {
    const button = tabs.find(item => item.dataset.view === tab);
    if (!button) return;
    if (focus) button.focus();
    if (tab !== selectedTab) {
      clearTimeout(searchTimer);
      selectedTab = tab;
      hasResults = false;
      chart?.destroy();
      chart = null;
      for (const item of tabs) {
        item.setAttribute("aria-selected", String(item === button));
        item.tabIndex = item === button ? 0 : -1;
      }
      reports.hidden = tab === "overview";
      el("reportResults").hidden = tab !== "overview";
      el("export").hidden = tab !== "overview";
      body.replaceChildren();
      if (tab !== "overview") {
        reports.setAttribute("aria-labelledby", button.id);
        el("insightTitle").textContent = button.textContent;
        el("insightDescription").textContent = views[tab][0];
        setupControls(tab);
      }
    }
    load();
  }

  for (const button of tabs) {
    button.addEventListener("click", () => activate(button.dataset.view));
    button.addEventListener("keydown", event => {
      const index = tabs.indexOf(button);
      const next = {ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      activate(tabs[next].dataset.view, true);
    });
  }

  window.ytInsights = {
    selected: () => selectedTab === "overview" ? null : selectedTab,
    hasResults: () => hasResults,
    openVideo(channel, id) {
      videoChannel = channel;
      video = id;
      activate("videos", true);
    },
    addParams(params) {
      if (selectedTab === "changes") params.set("mode", mode);
      else if (selectedTab === "videos") {
        if (search) params.set("search", search);
        if (video) {
          params.set("video", video);
          params.set("video_channel", videoChannel);
        }
      }
    },
    paint(tab, data) {
      if (tab !== selectedTab) return;
      chart?.destroy();
      chart = null;
      body.replaceChildren();
      views[tab][1](data);
      hasResults = true;
      const clear = controls.querySelector("button");
      if (tab === "videos" && clear) clear.disabled = !video;
    },
  };
})();
