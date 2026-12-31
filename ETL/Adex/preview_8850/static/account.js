"use strict";

// An open tab may outlive its grants or a different user may sign in in another tab.
const adexSession = (() => {
  const viewId = document.currentScript.dataset.viewId;
  const root = document.body.dataset.appRoot || "";
  let checking = false;
  function valid(response) {
    const current = response.headers.get("X-Adex-View");
    const signedOut = response.status === 401 || response.redirected;
    if (!signedOut && (!current || current === viewId)) return true;
    document.body.hidden = true;
    location.replace(root + (signedOut ? "/login" : "/"));
    return false;
  }
  async function check() {
    if (document.hidden || checking) return;
    checking = true;
    try {
      valid(await fetch(root + "/account", {method: "HEAD", cache: "no-store"}));
    } catch {
      // An offline browser retries when the connection returns.
    } finally {
      checking = false;
    }
  }
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
  window.addEventListener("pageshow", event => { if (event.persisted) check(); });
  if (document.body.classList.contains("admin-workspace")) setInterval(check, 30000);
  return {valid, check};
})();

const accountMenu = document.getElementById("accountMenu");
function bindAccountSetting(trigger, panel, focusSelector) {
  const avatar = accountMenu.querySelector("summary");
  trigger.setAttribute("aria-controls", panel.id);
  trigger.setAttribute("aria-expanded", "false");
  trigger.onclick = () => {
    accountMenu.open = false;
    avatar.focus({preventScroll: true});
    panel.showPopover();
    position();
    panel.querySelector(focusSelector).focus({preventScroll: true});
  };
  panel.querySelector(".setting-heading button").onclick = () => panel.hidePopover();
  panel.addEventListener("beforetoggle", event => {
    const open = event.newState === "open";
    trigger.setAttribute("aria-expanded", String(open));
    if (open) window.addEventListener("resize", position);
    else window.removeEventListener("resize", position);
  });
  function position() {
    if (!panel.matches(":popover-open")) return;
    const rect = avatar.getBoundingClientRect();
    const above = rect.top > innerHeight - rect.bottom;
    const gap = 8;
    const left = rect.left < innerWidth / 2 ? rect.left : rect.right - panel.offsetWidth;
    const limit = document.documentElement.clientWidth - panel.offsetWidth - gap;
    panel.style.left = Math.max(gap, Math.min(left, limit)) + "px";
    panel.style.top = above ? "auto" : rect.bottom + gap + "px";
    panel.style.bottom = above ? innerHeight - rect.top + gap + "px" : "auto";
    panel.style.maxHeight = Math.max(0, (above ? rect.top : innerHeight - rect.bottom) - 2 * gap) + "px";
  }
}
document.addEventListener("click", event => {
  if (accountMenu.open && !event.composedPath().includes(accountMenu)) accountMenu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && accountMenu.open) {
    accountMenu.open = false;
    accountMenu.querySelector("summary").focus();
  }
});
