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
document.addEventListener("click", event => {
  if (accountMenu.open && !event.composedPath().includes(accountMenu)) accountMenu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && accountMenu.open) {
    accountMenu.open = false;
    accountMenu.querySelector("summary").focus();
  }
});
