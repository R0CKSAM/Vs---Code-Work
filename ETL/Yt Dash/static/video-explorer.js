"use strict";

(() => {
  const list = el("videoList");
  const rows = el("videoRows");
  const more = el("moreVideos");
  const pane = el("videoDetail");
  const heading = el("videoDetailHeading");
  const expand = el("expandVideoDetail");
  const message = el("videoDetailStatus");
  const retry = el("retryVideoDetail");
  const stage = el("videoChartStage");
  const scrub = el("videoScrub");
  const jumpPeak = el("videoJumpPeak");
  const jumpLatest = el("videoJumpLatest");
  const compact = matchMedia("(max-width: 960px)");
  const batchSize = 30;
  const keyOf = item => JSON.stringify([item.channel_key, item.video]);
  const videoCount = value => value == null ? "NA" : formatAverage(value);
  let catalog = [];
  let liveViewers = new Map();
  let signature = "";
  let visible = 0;
  let scope;
  let chosen;
  let request;
  let detailNeedsRefresh = false;
  let detailLoading;
  let plot;
  let expanded = false;
  let scrollFrame = 0;

  function listButton(key) {
    return Array.from(rows.rows).find(row => row.dataset.videoKey === key)?.querySelector("button");
  }

  function renderBatch(count = batchSize) {
    const start = visible;
    const stop = Math.min(start + count, catalog.length);
    const batch = document.createDocumentFragment();
    for (let index = start; index < stop; index++) {
      const item = catalog[index];
      const key = keyOf(item);
      const content = document.createElement("div");
      const button = document.createElement("button");
      const meta = document.createElement("small");
      button.type = "button";
      button.className = "video-title-button";
      button.textContent = item.title || item.video;
      button.setAttribute("aria-controls", pane.id);
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-pressed", String(chosen?.key === key));
      meta.className = "video-meta";
      meta.textContent = item.channel + " · " + item.video;
      content.append(button, meta);
      const row = tableRow(batch, [content, videoCount(liveViewers.get(key)), videoCount(item.average), videoCount(item.peak)]);
      row.dataset.videoKey = key;
      row.style.setProperty("--channel-color", channelColor(item.channel_key, item.channel));
      row.addEventListener("click", () => openVideo(item, button));
    }
    rows.append(batch);
    visible = stop;
    el("videoListCount").textContent = catalog.length ? format(visible) + " of " + format(catalog.length) + " videos" : "";
    more.hidden = visible === catalog.length;
  }

  function setMessage(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function clearDetail() {
    request?.abort();
    request = null;
    detailNeedsRefresh = false;
    detailLoading?.finish();
    detailLoading = null;
    plot?.destroy();
    plot = null;
    scrub.oninput = null;
    jumpPeak.onclick = null;
    jumpLatest.onclick = null;
    pane.removeAttribute("aria-busy");
    retry.hidden = true;
    stage.hidden = true;
    el("videoDetailContent").hidden = true;
  }

  function closeVideo(restoreFocus = true) {
    const button = chosen && listButton(chosen.key);
    clearDetail();
    chosen = null;
    expanded = false;
    if (pane.open) pane.close();
    renderLoading();
    button?.setAttribute("aria-pressed", "false");
    if (restoreFocus) (button || list).focus();
  }

  function presentPane() {
    const modal = compact.matches || expanded;
    const pageScroll = window.scrollY;
    expand.hidden = compact.matches;
    expand.textContent = expanded ? "Dock chart" : "Expand chart";
    const scroll = pane.scrollTop;
    if (pane.open && pane.matches(":modal") !== modal) pane.close();
    if (!pane.open) {
      if (modal) pane.showModal();
      else pane.show();
      pane.scrollTop = scroll;
      window.scrollTo({top: pageScroll, behavior: "instant"});
    }
    renderLoading();
    heading.focus({preventScroll: true});
    if (!modal) {
      const bounds = pane.getBoundingClientRect();
      if (bounds.top < 0 || bounds.top + Math.min(240, bounds.height) > innerHeight) {
        pane.scrollIntoView({block: "start"});
      }
    }
  }

  function openVideo(item, button) {
    const key = keyOf(item);
    if (chosen?.key !== key) {
      if (chosen) listButton(chosen.key)?.setAttribute("aria-pressed", "false");
      chosen = {key, item};
      button.setAttribute("aria-pressed", "true");
      updateTitle();
      presentPane();
      pane.scrollTop = 0;
      loadDetail();
    } else {
      heading.focus({preventScroll: true});
    }
  }

  function updateTitle() {
    const {item} = chosen;
    pane.style.setProperty("--channel-color", channelColor(item.channel_key, item.channel));
    el("videoDetailTitle").textContent = item.title || item.video;
    el("videoDetailChannel").textContent = item.channel + " · " + item.video;
    el("videoDetailRange").textContent = rangeLabel(scope) + " · IST";
    const link = el("watchVideo");
    link.hidden = !/^[a-zA-Z0-9_-]{11}$/.test(item.video);
    if (!link.hidden) link.href = "https://www.youtube.com/watch?v=" + item.video;
  }

  function setReadingTime(id, value) {
    const time = el(id);
    time.hidden = !value;
    if (value) {
      time.dateTime = value + "+05:30";
      time.textContent = formatChartTime(value);
    } else {
      time.removeAttribute("datetime");
      time.textContent = "";
    }
  }

  function drawDetail(result, hadChart) {
    const {detail, points, last_count: latest} = result;
    const selectedTime = hadChart && scrub.value !== scrub.max ? plot.data.labels[Number(scrub.value)] : null;
    retry.hidden = true;
    plot?.destroy();
    plot = null;
    scrub.oninput = null;
    jumpPeak.onclick = null;
    jumpLatest.onclick = null;
    stage.hidden = true;
    el("videoDetailContent").hidden = !detail;
    if (!detail) {
      setMessage("No live samples for this video in the applied dates.");
      return;
    }
    el("videoDetailPeak").textContent = format(detail.peak);
    el("videoDetailLatest").textContent = format(latest);
    setReadingTime("videoDetailPeakTime", detail.peak_at);
    setReadingTime("videoDetailLatestTime", result.last_reading);
    const first = points.findIndex(point => point[1] != null);
    const last = points.findLastIndex(point => point[1] != null);
    const notice = [detail.band === 1 ? "One-minute samples" : "Peak minute in each " + detail.band + "-minute band", "IST"];
    if (result.read_errors) notice.push("Some source files could not be read");
    el("videoChartNote").textContent = notice.join(" · ");
    if (first < 0 || !window.Chart) {
      setMessage(first < 0 ? "No minute-by-minute counts are available to plot for this video." : "Chart unavailable. The reported counts are shown below.");
      return;
    }

    const range = points.slice(first, last + 1);
    const values = range.map(point => point[1]);
    const multiDay = range[0][0].slice(0, 10) !== range.at(-1)[0].slice(0, 10);
    const axis = stamp => multiDay ? shortDate.format(new Date(stamp.slice(0, 10))) + " " + stamp.slice(11, 16) : stamp.slice(11, 16);
    let selectedIndex = -1;
    const showReading = (index, activeChart) => {
      if (index === selectedIndex) return;
      selectedIndex = index;
      const [time, count] = range[index];
      const when = (detail.band === 1 ? "" : "Band from ") + stamp(time) + " IST";
      const value = count == null ? "No sample" : format(count) + " viewers";
      scrub.value = index;
      el("videoReadingValue").textContent = value;
      el("videoReadingTime").textContent = when;
      scrub.setAttribute("aria-valuetext", when + " · " + value);
      activeChart?.draw();
    };
    const oldReading = selectedTime ? range.findIndex(([time]) => time === selectedTime) : -1;
    scrub.max = String(range.length - 1);
    scrub.disabled = range.length === 1;
    jumpPeak.disabled = scrub.disabled;
    jumpLatest.disabled = scrub.disabled;
    showReading(oldReading >= 0 ? oldReading : range.length - 1);
    stage.hidden = false;
    setMessage("");
    const color = pane.style.getPropertyValue("--channel-color");
    plot = new Chart(el("videoChart"), {
      type: "line",
      data: {
        labels: range.map(point => point[0]),
        datasets: [{
          label: "Concurrent viewers", data: values, borderColor: color, borderWidth: 2.25,
          pointBackgroundColor: color,
          backgroundColor: ({chart}) => {
            if (!chart.chartArea) return color + "30";
            const fill = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
            fill.addColorStop(0, color + "60");
            fill.addColorStop(1, color + "0c");
            return fill;
          },
          fill: true, spanGaps: false, pointHoverRadius: 5,
          pointRadius: ({dataIndex}) => values[dataIndex] != null && values[dataIndex - 1] == null && values[dataIndex + 1] == null ? 3 : 0,
        }],
      },
      plugins: [{
        id: "video-timeline-marker",
        afterEvent(chart, {event, inChartArea, replay}) {
          if (!inChartArea || replay) return;
          const index = Math.round(chart.scales.x.getValueForPixel(event.x));
          if (index >= 0 && index < range.length) showReading(index, chart);
        },
        afterDatasetsDraw(chart) {
          const {ctx, chartArea} = chart;
          const x = chart.scales.x.getPixelForValue(selectedIndex);
          if (!Number.isFinite(x)) return;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x, chartArea.top);
          ctx.lineTo(x, chartArea.bottom);
          ctx.stroke();
          if (values[selectedIndex] != null) {
            const y = chart.scales.y.getPixelForValue(values[selectedIndex]);
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(x, y, 4.5, 0, 2 * Math.PI);
            ctx.fillStyle = color;
            ctx.fill();
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          ctx.restore();
        },
      }],
      options: {
        animation: false, responsive: true, maintainAspectRatio: false,
        plugins: {legend: {display: false}, tooltip: {enabled: false}},
        scales: {
          x: {offset: range.length === 1, ticks: {maxTicksLimit: 5, maxRotation: 0, color: "#655773",
              callback(index) { return axis(this.getLabelForValue(index)); }}, grid: {display: false}},
          y: {beginAtZero: true, ticks: {maxTicksLimit: 6, color: "#655773", callback: value => format(value)},
              grid: {color: "#e6dcee"}},
        },
      },
    });
    const peak = values.reduce((best, count, index) => count != null && count > values[best] ? index : best, 0);
    if (values[peak] !== detail.peak) {
      el("videoChartNote").textContent += " · The card shows the highest individual reading. The chart groups readings by time.";
    }
    scrub.oninput = () => showReading(Number(scrub.value), plot);
    jumpPeak.onclick = () => showReading(peak, plot);
    jumpLatest.onclick = () => showReading(range.length - 1, plot);
  }

  async function loadDetail(quiet = false) {
    if (quiet && request) {
      detailNeedsRefresh = true;
      return;
    }
    const controller = new AbortController();
    const {item} = chosen;
    const params = reportParameters(scope);
    params.set("video", item.video);
    params.set("video_channel", item.channel_key);
    if (!quiet) {
      clearDetail();
      setMessage("");
      detailLoading = beginLoading();
    }
    request = controller;
    pane.setAttribute("aria-busy", "true");
    try {
      const result = await getWithProgress("/api/insights/videos?" + params, controller.signal, detailLoading);
      if (request !== controller) return;
      drawDetail(result, quiet && Boolean(plot));
    } catch (error) {
      if (request !== controller || error.name === "AbortError") return;
      setMessage(error.message + (quiet && plot ? " The last successful chart is still shown." : ""));
      retry.hidden = false;
    } finally {
      if (request === controller) {
        request = null;
        pane.removeAttribute("aria-busy");
        detailLoading?.finish();
        detailLoading = null;
        if (detailNeedsRefresh) {
          detailNeedsRefresh = false;
          loadDetail(true);
        }
      }
    }
  }

  list.addEventListener("scroll", () => {
    if (scrollFrame || more.hidden) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!more.hidden && list.scrollHeight - list.clientHeight - list.scrollTop <= 100) renderBatch();
    });
  }, {passive: true});
  more.addEventListener("click", () => {
    const index = visible;
    renderBatch();
    if (catalog[index]) listButton(keyOf(catalog[index]))?.focus();
  });
  el("closeVideoDetail").addEventListener("click", () => closeVideo());
  expand.addEventListener("click", () => {
    expanded = !expanded;
    presentPane();
  });
  compact.addEventListener("change", () => {
    if (chosen) presentPane();
  });
  pane.addEventListener("cancel", event => {
    event.preventDefault();
    closeVideo();
  });
  retry.addEventListener("click", () => {
    heading.focus({preventScroll: true});
    loadDetail();
  });
  pane.addEventListener("keydown", event => {
    if (event.key === "Escape" && !pane.matches(":modal")) {
      event.preventDefault();
      closeVideo();
    }
  });

  window.ytVideoExplorer = {
    reset() {
      closeVideo(false);
      catalog = [];
      liveViewers.clear();
      signature = "";
      visible = 0;
      list.scrollTop = 0;
      scope = null;
    },
    paint(items, selection) {
      const windowMoved = scope && ["from", "to", "fromTime", "toTime"].some(key => scope[key] !== selection[key]);
      scope = selection;
      const mapping = JSON.stringify(items);
      if (mapping === signature) {
        if (windowMoved && chosen) {
          updateTitle();
          loadDetail(true);
        }
        return;
      }
      signature = mapping;
      const focus = rows.contains(document.activeElement) ? document.activeElement.closest("tr")?.dataset.videoKey : null;
      const scroll = list.scrollTop;
      const count = visible || batchSize;
      catalog = items;
      rows.replaceChildren();
      visible = 0;
      if (!catalog.length) emptyRow(rows, "No live videos observed", 4);
      const focusIndex = focus ? catalog.findIndex(item => keyOf(item) === focus) : -1;
      renderBatch(Math.max(count, focusIndex + 1));
      list.scrollTop = scroll;
      if (focus) (listButton(focus) || list).focus({preventScroll: true});
      if (chosen) {
        const next = items.find(item => keyOf(item) === chosen.key);
        if (!next) closeVideo(false);
        else {
          const changed = next.last !== chosen.item.last || next.peak !== chosen.item.peak || next.average !== chosen.item.average;
          chosen.item = next;
          updateTitle();
          if (changed || windowMoved) loadDetail(true);
        }
      }
    },
    updateLive(readings) {
      liveViewers = new Map(readings.map(item => [keyOf(item), item.viewers]));
      for (const row of rows.rows) {
        const key = row.dataset.videoKey;
        if (!key) continue;
        const value = videoCount(liveViewers.get(key));
        if (row.cells[1].textContent !== value) row.cells[1].textContent = value;
      }
    },
  };
})();
