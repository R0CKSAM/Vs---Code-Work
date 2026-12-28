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
  const compact = matchMedia(admin ? "(max-width: 800px)" : "(max-width: 850px)");
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const key = "adex.sidebar.collapsed";
  let collapsed = false;
  try { collapsed = localStorage.getItem(key) === "1"; } catch { /* Storage is optional. */ }
  function syncNavigation() {
    const hidden = collapsed && !compact.matches;
    const restoreFocus = document.activeElement === toggle;
    if (admin && "popover" in rail) {
      rail.popover = compact.matches ? "auto" : null;
      for (const trigger of document.querySelectorAll('[popovertarget="workspaceNav"]')) {
        trigger.hidden = !compact.matches;
      }
    }
    document.body.classList.toggle("rail-closed", hidden);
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
  toggle.addEventListener("click", () => {
    collapsed = !collapsed;
    try { localStorage.setItem(key, collapsed ? "1" : "0"); } catch { /* Keep the in-page choice. */ }
    document.body.classList.toggle("rail-moving", motion.matches && !compact.matches);
    syncNavigation();
    // Only animate an explicit toggle. A breakpoint change or page load should settle immediately.
    const slide = document.body.getAnimations().find(a => a.transitionProperty === "grid-template-columns");
    if (slide) slide.onfinish = finishSlide;
    else finishSlide();
  });
  function finishSlide() {
    document.body.classList.remove("rail-moving");
    window.dispatchEvent(new Event("resize"));
  }
  compact.addEventListener("change", () => {
    document.body.classList.remove("rail-moving");
    syncNavigation();
  });
  motion.addEventListener("change", finishSlide);
  syncNavigation();
})();
