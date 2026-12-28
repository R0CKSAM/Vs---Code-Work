"use strict";
// Apply the saved palette before the first paint, including on direct report links.
(() => {
  const user = document.currentScript.dataset.user;
  const key = "adex.workspace.theme:" + user;
  const customKey = "adex.workspace.color:" + user;
  const root = document.documentElement;
  const hex = /^#[0-9a-f]{6}$/i;
  let picker, swatch, field, selection;

  // Keep the hue but bound relative luminance for white labels and light surfaces.
  function readableTone(value) {
    const channels = value.slice(1).match(/../g).map(pair => {
      const c = parseInt(pair, 16) / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    });
    const light = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    if (light >= .05 && light <= .11) return value;
    const rgb = channels.map(c => {
      const v = light > .11 ? c * .11 / light : c + (1 - c) * (.05 - light) / (1 - light);
      return Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055));
    });
    return "rgb(" + rgb.join(",") + ")";
  }

  function apply(value) {
    const custom = hex.test(value);
    selection = (custom || value === "blue") ? value : "cyan";
    if (custom) {
      root.style.setProperty("--custom-color", value);
      root.style.setProperty("--custom-tone", readableTone(value));
    }
    root.dataset.theme = custom ? "custom" : selection;
    if (!picker) return;
    picker.querySelector('input[value="' + root.dataset.theme + '"]').checked = true;
    if (custom) swatch.value = value;
    if (document.activeElement !== field) field.value = swatch.value.toUpperCase();
  }
  function choose(value) {
    if (selection === value) return;
    apply(value);
    try {
      localStorage.setItem(key, selection);
      if (root.dataset.theme === "custom") localStorage.setItem(customKey, selection);
    } catch { /* In-page selection still works. */ }
  }
  function saved(name) {
    try { return localStorage.getItem(name); } catch { return null; }
  }
  apply(saved(key));
  document.addEventListener("DOMContentLoaded", () => {
    picker = document.getElementById("themePicker");
    if (!picker) return;
    swatch = document.getElementById("themeColor");
    field = document.getElementById("themeHex");
    const lastColor = saved(customKey);
    if (hex.test(lastColor)) swatch.value = lastColor;
    apply(selection);
    picker.hidden = false;
    picker.addEventListener("change", event => {
      const input = event.target;
      if (input.type === "radio") choose(input.value === "custom" ? swatch.value : input.value);
    });
    swatch.addEventListener("input", () => choose(swatch.value));
    field.addEventListener("focus", () => field.select());
    field.addEventListener("input", () => {
      const value = "#" + field.value.replace(/^#/, "").toLowerCase();
      if (hex.test(value)) choose(value);
    });
    field.addEventListener("blur", () => { field.value = swatch.value.toUpperCase(); });
    field.addEventListener("keydown", event => {
      if (event.key === "Enter" && field.validity.valid) field.blur();
    });
  }, {once: true});
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(event.newValue);
    if (event.key === null && picker) {
      swatch.value = swatch.defaultValue;
      field.value = swatch.value.toUpperCase();
    }
  });
})();
