"use strict";
(() => {
  const rail = document.getElementById("workspaceNav");
  const toggle = document.querySelector(".rail-switch");
  if (!rail || !toggle) return;
  const admin = document.body.classList.contains("admin-workspace");
  const header = toggle.parentElement;
  const footer = rail.querySelector(".workspace-account");
  const account = document.getElementById("accountMenu");
  const download = footer?.querySelector(".workspace-download");
  const accountNav = account?.querySelector(".account-panel nav");
  download?.addEventListener("click", event => {
    if (account?.open && event.target.closest("button:enabled")) {
      account.open = false;
      account.querySelector("summary").focus({ preventScroll: true });
    }
  }, true);
  const compact = matchMedia(admin ? "(max-width: 960px)" : "(max-width: 850px)");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const key = "adex.sidebar.collapsed";
  let collapsed = false;
  let automatic = false;
  let keepOpen = false;
  try { collapsed = localStorage.getItem(key) === "1"; } catch { /* Storage is optional. */ }
  function syncNavigation() {
    const hidden = (collapsed || automatic) && !compact.matches;
    const restoreFocus = document.activeElement === toggle;
    if (admin && "popover" in rail) {
      rail.popover = compact.matches ? "auto" : null;
      for (const trigger of document.querySelectorAll('[popovertarget="workspaceNav"]')) {
        trigger.hidden = !compact.matches;
      }
    }
    document.body.classList.toggle("rail-closed", hidden);
    header.classList.toggle("table-reading", automatic);
    if (account) account.open = false;
    if (download) {
      if (hidden && accountNav) accountNav.prepend(download);
      else footer.prepend(download);
    }
    // Keep the profile and the reopen control accessible when the rail is offscreen.
    if (!footer || hidden || compact.matches) {
      header.prepend(toggle);
      if (account) (admin || hidden || !footer ? header : footer).append(account);
    } else {
      if (account) footer.append(account);
      footer.append(toggle);
    }
    rail.inert = hidden;
    toggle.hidden = compact.matches;
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.title = hidden ? "Expand sidebar" : "Collapse sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    if (restoreFocus && !toggle.hidden) toggle.focus({ preventScroll: true });
  }
  const main = document.querySelector("main");
  const bar = header.closest(".site-header");
  const surfaces = [rail, bar, main].filter(Boolean);
  let slides = [];
  function stopSlide() {
    for (const slide of slides) slide.cancel();
    slides = [];
    document.body.classList.remove("rail-moving");
  }

  // Commit the grid and toolbar widths once. Animate the visible rectangles
  // instead of reflowing every table row at each frame of the slide.
  function changeLayout(animate, anchor) {
    const moving = animate && motion.matches && !compact.matches && !!rail.animate;
    const before = moving && surfaces.map(node => node.getBoundingClientRect());
    stopSlide();
    if (moving) document.body.classList.add("rail-moving");
    syncNavigation();
    header.dispatchEvent(new Event("tablelayout"));
    if (anchor?.end) main.scrollTop = main.scrollHeight;
    else if (anchor) {
      const {row, head, offset} = anchor;
      main.scrollTop += row.getBoundingClientRect().top - head.getBoundingClientRect().bottom - offset;
    }
    if (!moving) return;
    const after = surfaces.map(node => node.getBoundingClientRect());
    const active = slides;
    surfaces.forEach((node, i) => {
      const from = before[i], to = after[i];
      if (!from.width || !to.width) return;
      const x = from.left - to.left;
      const scale = from.width / to.width;
      if (Math.abs(x) < 0.5 && Math.abs(from.width - to.width) < 0.5) return;
      active.push(node.animate([
        {transformOrigin: "left top", transform: `translateX(${x}px) scaleX(${scale})`},
        {transformOrigin: "left top", transform: "none"}
      ], {duration: 230, easing: "cubic-bezier(.22,.75,.28,1)"}));
    });
    Promise.allSettled(active.map(slide => slide.finished)).then(() => {
      if (slides === active) stopSlide();
    });
  }
  function rowAnchor(table) {
    if (!table || !main.scrollTop) return;
    if (main.scrollHeight - main.clientHeight - main.scrollTop <= 2) return {end: true};
    const head = table.tHead.rows[0].cells[0];
    const {left, bottom} = head.getBoundingClientRect();
    // The name column stays mounted even during a large scrollbar jump.
    const row = document.elementFromPoint(left + 8, bottom + 2)?.closest("tbody tr");
    if (row && table.contains(row)) return {row, head, offset: row.getBoundingClientRect().top - bottom};
  }
  const matrixSelector = ".named-matrix,.page-matrix .advertiser-results table";
  let pendingRail;
  toggle.addEventListener("click", () => {
    clearTimeout(pendingRail);
    const anchor = rowAnchor(main?.querySelector(matrixSelector));
    collapsed = !(collapsed || automatic);
    automatic = false;
    keepOpen = !collapsed;
    try { localStorage.setItem(key, collapsed ? "1" : "0"); } catch { /* Keep the in-page choice. */ }
    changeLayout(true, anchor);
  });
  compact.addEventListener("change", () => {
    clearTimeout(pendingRail);
    stopSlide();
    syncNavigation();
  });
  motion.addEventListener("change", stopSlide);
  window.addEventListener("resize", stopSlide);
  syncNavigation();

  // Long reports may borrow the sidebar space without changing the user's
  // saved preference. An explicit reopen wins for the rest of this report.
  const report = document.getElementById("briefing");
  const cards = document.getElementById("briefCards");
  if (!report || !cards) return;
  const desktop = matchMedia("(min-width: 1240px)");
  function setAutomatic(next, animate = false, anchor) {
    if (automatic === next) return;
    automatic = next;
    changeLayout(animate, anchor);
  }
  function resetTable() {
    clearTimeout(pendingRail);
    keepOpen = false;
    setAutomatic(false);
  }
  const changes = new MutationObserver(records => {
    if (report.hidden || records.some(r => r.target === cards && r.oldValue !== cards.dataset.page)) resetTable();
  });
  changes.observe(cards, {attributes: true, attributeOldValue: true, attributeFilter: ["data-page"]});
  changes.observe(report, {attributes: true, attributeFilter: ["hidden"]});
  desktop.addEventListener("change", () => { if (!desktop.matches) setAutomatic(false); });
  // Changing the report width mid-gesture stretches sticky cells and reflows
  // the insight just as the controls move. Wait for a pause in scrolling.
  function settleRail() {
    if (collapsed || keepOpen || report.hidden || !desktop.matches ||
        account?.open || document.querySelector("dialog[open],:popover-open")) return;
    if (automatic) {
      if (main.scrollTop <= 8) setAutomatic(false, true);
      return;
    }
    if (main.scrollTop < 140) return;
    const table = cards.querySelector(matrixSelector);
    const fourth = table?.tBodies[0].rows[3];
    if (!fourth || table.offsetHeight <= main.clientHeight || rail.matches(":has(:focus-visible)")) return;
    const edge = table.tHead.rows[0].cells[0].getBoundingClientRect().bottom;
    if (fourth.getBoundingClientRect().top > edge) return;
    const anchor = rowAnchor(table);
    if (anchor) setAutomatic(true, true, anchor);
  }
  main.addEventListener("scroll", () => {
    clearTimeout(pendingRail);
    if (collapsed || keepOpen || report.hidden || !desktop.matches) return;
    if (automatic ? main.scrollTop <= 8 : main.scrollTop >= 140) {
      pendingRail = setTimeout(settleRail, 160);
    }
  }, {passive: true});
})();
