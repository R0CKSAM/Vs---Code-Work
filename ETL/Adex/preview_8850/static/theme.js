"use strict";
// Apply the saved palette before the first paint, including on direct report links.
(() => {
  const key = "adex.workspace.theme:" + document.currentScript.dataset.user;
  const root = document.documentElement;
  let picker;
  function apply(value) {
    root.dataset.theme = value === "blue" ? "blue" : "cyan";
    if (picker) {
      for (const radio of picker.elements) radio.checked = radio.value === root.dataset.theme;
    }
  }
  try { apply(localStorage.getItem(key)); } catch { apply(null); }
  document.addEventListener("DOMContentLoaded", () => {
    picker = document.getElementById("themePicker");
    if (!picker) return;
    apply(root.dataset.theme);
    picker.hidden = false;
    picker.addEventListener("change", event => {
      apply(event.target.value);
      try { localStorage.setItem(key, root.dataset.theme); } catch { /* In-page selection still works. */ }
    });
  }, {once: true});
  window.addEventListener("storage", event => {
    if (event.key === key) apply(event.newValue);
  });
})();
