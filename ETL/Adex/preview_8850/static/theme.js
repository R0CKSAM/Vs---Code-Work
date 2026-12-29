"use strict";
// Resolve both colours before first paint, including direct report and admin links.
(() => {
  const root = document.documentElement;
  const key = "adex.workspace.theme:" + document.currentScript.dataset.user;
  const presets = {
    blue:   ["#105bb8", "#ffac3e"],
    cyan:   ["#006a80", "#ffac3e"],
    purple: ["#6941c6", "#53e2b5"]
  };
  const hex = /^#[0-9a-f]{6}$/i;
  let picker, colors;

  const rgbChannels = value => value.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255);
  const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  const luminance = ([r, g, b]) => r * .2126 + g * .7152 + b * .0722;

  // Preserve the chosen hue while keeping white labels and dark icons legible.
  function tone(value, min, max) {
    const channels = rgbChannels(value).map(linear);
    const light = luminance(channels);
    if (light >= min && light <= max) return value;
    const rgb = channels.map(c => {
      const v = light > max ? c * max / light : c + (1 - c) * (min - light) / (1 - light);
      return Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055));
    });
    return "rgb(" + rgb.join(",") + ")";
  }

  function read(value) {
    // Previous versions stored the preset name or a single primary hex.
    if (Object.hasOwn(presets, value)) return presets[value];
    const [primary, secondary] = (value || "").toLowerCase().split(",");
    return hex.test(primary) ? [primary, hex.test(secondary) ? secondary : presets.cyan[1]] : presets.cyan;
  }

  function apply(pair) {
    colors = pair;
    const [primary, secondary] = colors;
    const family = Object.keys(presets).find(name => presets[name][0] === primary);
    root.dataset.theme = family || "custom";
    root.style.setProperty("--custom-color", primary);
    root.style.setProperty("--custom-tone", tone(primary, .05, .11));
    root.style.setProperty("--secondary", secondary);
    root.style.setProperty("--highlight", tone(secondary, .45, .72));
    root.style.setProperty("--secondary-ink", tone(secondary, .08, .13));
    if (!picker) return;
    picker.querySelectorAll('[name="workspace-theme"]').forEach(input => {
      input.checked = input.value === family && presets[family][1] === secondary;
    });
    picker.querySelectorAll(".theme-color").forEach((row, i) => {
      row.querySelector('[type="color"]').value = pair[i];
      const field = row.querySelector('[type="text"]');
      if (field !== document.activeElement) field.value = pair[i].toUpperCase();
    });
  }

  function choose(pair) {
    apply(pair);
    try { localStorage.setItem(key, pair.join(",")); } catch { /* Private browsing can disable storage. */ }
  }

  // Sample the colour wheel outside the pink range. Avoid near repeats even
  // when the current colours came from the pickers or a previous session.
  function randomHue(previous, primary) {
    const [r, g, b] = rgbChannels(previous);
    const angle = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI;
    const last = (angle + 360) % 360;
    const choices = [];
    for (let hue = primary == null ? 8 : 22; hue <= 272; hue++) {
      const distance = Math.abs(hue - last);
      if (Math.min(distance, 360 - distance) < 50) continue;
      if (primary != null && Math.abs(hue - primary) < 65) continue;
      choices.push(hue);
    }
    return choices[Math.floor(Math.random() * choices.length)];
  }

  // Solve for HSL lightness at high saturation. This keeps the actual swatch
  // within the contrast bounds used by tone(), even for yellows and blues.
  function vividColor(hue, target) {
    const saturation = .8 + Math.random() * .2;
    const offsets = [0, 8, 4].map(n => {
      const k = (n + hue / 30) % 12;
      return saturation * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    });
    let low = 0, high = 1, rgb;
    for (let i = 0; i < 10; i++) {
      const light = (low + high) / 2;
      rgb = offsets.map(offset => light - offset * Math.min(light, 1 - light));
      if (luminance(rgb.map(linear)) < target) low = light;
      else high = light;
    }
    return "#" + rgb.map(c => Math.round(255 * c).toString(16).padStart(2, "0")).join("");
  }

  function randomPair() {
    const primary = randomHue(colors[0]);
    const secondary = randomHue(colors[1], primary);
    return [vividColor(primary, .076 + Math.random() * .03),
            vividColor(secondary, .47 + Math.random() * .2)];
  }

  let saved;
  try { saved = localStorage.getItem(key); } catch { /* Use the default palette. */ }
  apply(read(saved));
  document.addEventListener("DOMContentLoaded", () => {
    picker = document.getElementById("themePicker");
    if (!picker) return;
    picker.querySelectorAll('[name="workspace-theme"]').forEach(input => {
      const [primary, secondary] = presets[input.value];
      input.parentElement.style.setProperty("--sample-primary", primary);
      input.parentElement.style.setProperty("--sample-secondary", secondary);
      input.addEventListener("change", () => choose(presets[input.value]));
    });
    picker.querySelector(".theme-random").addEventListener("click", () => choose(randomPair()));
    picker.querySelectorAll(".theme-color").forEach((row, i) => {
      const swatch = row.querySelector('[type="color"]');
      const field = row.querySelector('[type="text"]');
      const change = value => {
        const next = colors.slice();
        next[i] = value;
        choose(next);
      };
      swatch.addEventListener("input", () => change(swatch.value));
      field.addEventListener("focus", () => field.select());
      field.addEventListener("input", () => {
        const value = "#" + field.value.replace(/^#/, "").toLowerCase();
        if (hex.test(value)) change(value);
      });
      field.addEventListener("blur", () => { field.value = colors[i].toUpperCase(); });
      field.addEventListener("keydown", event => {
        if (event.key === "Enter" && field.validity.valid) field.blur();
      });
    });
    apply(colors);
    picker.hidden = false;
  }, {once: true});
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(read(event.newValue));
  });
})();
