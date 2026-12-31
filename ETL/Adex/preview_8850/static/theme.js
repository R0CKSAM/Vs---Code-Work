"use strict";
// Resolve both colours before first paint, including direct report and admin links.
(() => {
  const root = document.documentElement;
  const key = "adex.workspace.theme:" + document.currentScript.dataset.user;
  const presets = {
    brown:  ["#743f2b", "#f3b686"],
    cyan:   ["#006a80", "#ffac3e"],
    black:  ["#000000", "#808080"]
  };
  const hex = /^#[0-9a-f]{6}$/i;
  let picker, colors;

  const rgbChannels = value => value.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255);
  const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  const luminance = ([r, g, b]) => linear(r) * .2126 + linear(g) * .7152 + linear(b) * .0722;

  // Preserve the chosen hue while keeping white labels and dark icons legible.
  function tone(value, min, max) {
    const channels = rgbChannels(value);
    const light = luminance(channels);
    if (light >= min && light <= max) return value;
    // Brighten the hue before mixing in white so deep accents stay colourful.
    const peak = Math.max(...channels);
    let low = [0, 0, 0], high = peak ? channels.map(c => c / peak) : [1, 1, 1];
    const target = light < min ? min : max;
    if (luminance(high) < target) {
      low = high;
      high = [1, 1, 1];
    }
    for (let n = 0; n < 9; n++) {
      const mid = low.map((c, i) => (c + high[i]) / 2);
      if (luminance(mid) < target) low = mid;
      else high = mid;
    }
    return "rgb(" + high.map(c => Math.round(c * 255)).join(",") + ")";
  }

  function read(value) {
    // Previous versions stored the preset name or a single primary hex.
    if (value === "blue" || value === "#105bb8,#ffac3e") return presets.brown;
    if (value === "purple") return presets.black;
    if (Object.hasOwn(presets, value)) return presets[value];
    const [primary, secondary] = (value || "").toLowerCase().split(",");
    return hex.test(primary) ? [primary, hex.test(secondary) ? secondary : presets.cyan[1]] : presets.brown;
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
      const swatch = row.querySelector('[type="color"]');
      if (swatch.value !== pair[i]) swatch.value = pair[i];
      const field = row.querySelector('[type="text"]');
      if (field !== document.activeElement) field.value = pair[i].toUpperCase();
    });
  }

  function choose(pair) {
    apply(pair);
    try { localStorage.setItem(key, pair.join(",")); } catch { /* Private browsing can disable storage. */ }
  }

  // Keep the two colours paired. Small shade shifts preserve each palette's
  // character and leave the same contrast safeguards in apply() in force.
  const palettes = [
    // Ocean and ink
    ["#12467d", "#ffb654"], ["#1a4676", "#62d9dd"], ["#1c4d72", "#a0caff"],
    ["#314969", "#80dfc1"], ["#2e4566", "#ffd074"], ["#21496e", "#bcbaff"],
    // Sapphire
    ["#1354ac", "#ffae55"], ["#204bc0", "#76ddeb"], ["#165099", "#81e1b8"],
    ["#2351a3", "#ffcd64"], ["#25529a", "#b6bcff"], ["#0f579b", "#ffab87"],
    // Indigo
    ["#37409b", "#78dcea"], ["#4541ac", "#ffb950"], ["#393b94", "#85deb5"],
    ["#32468c", "#ffac85"], ["#424794", "#ffd170"], ["#3d469f", "#99caff"],
    // Violet
    ["#643ca7", "#79dfc5"], ["#5737ac", "#ffbd67"], ["#7637a0", "#8cd7f4"],
    ["#593c91", "#ffb08a"], ["#694394", "#fcd070"], ["#5843a5", "#9ec6ff"],
    // Deep cyan
    ["#075b77", "#ffb144"], ["#085a66", "#bac3ff"], ["#00597c", "#ffad83"],
    ["#15556e", "#76dcca"], ["#12596a", "#ffd172"], ["#0e586f", "#8dd2ff"],
    // Teal and evergreen
    ["#00605d", "#ffb960"], ["#075c4e", "#9bcbff"], ["#125548", "#ffd172"],
    ["#0b594e", "#bfc1ff"], ["#165a56", "#ffad80"], ["#07594e", "#7bdaee"]
  ];
  const recent = [];

  function distance(a, b) {
    const other = rgbChannels(b);
    return Math.hypot(...rgbChannels(a).map((c, i) => (c - other[i]) * 255));
  }

  function shade(value, radius) {
    const shift = Math.floor(Math.random() * (2 * radius + 1)) - radius;
    return "#" + rgbChannels(value).map(channel => {
      const adjusted = Math.max(0, Math.min(255, Math.round(channel * 255) + shift));
      return adjusted.toString(16).padStart(2, "0");
    }).join("");
  }

  function randomPair() {
    const available = palettes.filter(pair => !recent.includes(pair));
    // Avoid a near repeat after manual edits, preset changes or a reload.
    const candidates = available.map(pair => {
      const next = [shade(pair[0], 5), shade(pair[1], 7)];
      const score = Math.min(distance(next[0], colors[0]) / 45, distance(next[1], colors[1]) / 60);
      return {pair, next, score};
    });
    const choices = candidates.filter(item => item.score >= 1);
    const {pair, next} = choices.length ? choices[Math.floor(Math.random() * choices.length)]
      : candidates.reduce((a, b) => a.score > b.score ? a : b);
    recent.push(pair);
    if (recent.length > 6) recent.shift();
    return next;
  }

  let saved;
  try { saved = localStorage.getItem(key); } catch { /* Use the default palette. */ }
  apply(read(saved));
  document.addEventListener("DOMContentLoaded", () => {
    picker = document.getElementById("themePicker");
    if (!picker) return;
    // Keep the floating palette outside the collapsible sidebar.
    document.body.append(picker);
    const trigger = document.getElementById("themeTrigger");
    bindAccountSetting(trigger, picker, '.theme-presets input:checked, .theme-random');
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
        if (value === colors[i] || !hex.test(value)) return;
        const next = colors.slice();
        next[i] = value;
        choose(next);
      };
      const fromSwatch = () => change(swatch.value);
      swatch.addEventListener("input", fromSwatch);
      swatch.addEventListener("change", fromSwatch);
      field.addEventListener("focus", () => field.select());
      const fromText = commit => {
        let digits = field.value.trim().replace(/^#/, "").toLowerCase();
        if (commit && digits.length === 3) digits = digits.replace(/./g, "$&$&");
        change("#" + digits);
      };
      field.addEventListener("input", () => fromText(false));
      field.addEventListener("change", () => fromText(true));
      field.addEventListener("blur", () => {
        field.value = colors[i].toUpperCase();
      });
      field.addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        if (field.reportValidity()) {
          fromText(true);
          field.blur();
        }
      });
    });
    apply(colors);
    trigger.hidden = false;
  }, {once: true});
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) apply(read(event.newValue));
  });
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    try { apply(read(localStorage.getItem(key))); } catch { /* Keep the current colours. */ }
  });
})();
