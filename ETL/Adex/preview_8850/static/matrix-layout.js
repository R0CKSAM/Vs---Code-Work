// Switching designs only changes presentation. Filters, rows and insights stay mounted.
window.createMatrixLayout = function(cards, icon, user) {
  const layouts = new Map([["executive", "Executive"], ["monitor", "Monitor"]]);
  const key = "adex.matrix.layout:" + user;
  let reportLayout = "executive";
  try {
    const saved = localStorage.getItem(key);
    if (layouts.has(saved)) reportLayout = saved;
  } catch { /* Browser storage is optional. */ }

  const sizes = new Map();
  const sizeTargets = new Map([
    ["all", "All text"], ["labels", "Row labels"], ["now", "Current"],
    ["before", "Previous"], ["change", "% Change"]
  ]);
  const defaultRatios = {labels: 1, now: 1, before: .8, change: .8};
  const step = 5;
  const validTableSize = n => Number.isInteger(n) && n >= 90 && n <= 150 && n % step === 0;
  const valueSize = (state, id) => id === "all" ? state.all :
    Math.max(65, Math.min(200, Math.round(state.all * state.ratios[id])));
  function readSizes(storageKey, legacyKey) {
    if (sizes.has(storageKey)) return sizes.get(storageKey);
    let saved;
    // Each layout starts from the former shared preference until first customized.
    try {
      saved = JSON.parse(localStorage.getItem(storageKey) ?? localStorage.getItem(legacyKey));
    } catch { /* Use defaults. */ }
    const all = validTableSize(saved) ? saved : validTableSize(saved?.all) ? saved.all : 100;
    const state = {target: sizeTargets.has(saved?.target) ? saved.target : "all",
      all, ratios: {...defaultRatios}};
    // Keep the old absolute percentages when migrating individual preferences.
    for (const id of Object.keys(defaultRatios)) {
      const ratio = saved?.ratios?.[id];
      if (Number.isFinite(ratio) && ratio >= .4 && ratio <= 2.25) state.ratios[id] = ratio;
      else if (validTableSize(saved?.[id])) state.ratios[id] = saved[id] / all;
    }
    sizes.set(storageKey, state);
    return state;
  }

  function textSizeRow(testing) {
    const legacyKey = (testing ? "adex.preview.textSize:" : "adex.matrix.textSize:") + user;
    let storageKey, state;
    const row = node("div", "", "preview-size-row");
    const targets = node("div", "", "preview-size-targets");
    targets.setAttribute("role", "group");
    targets.setAttribute("aria-label", "Choose text to resize");
    for (const [id, label] of sizeTargets) {
      const option = node("button", label);
      option.type = "button";
      option.dataset.sizeTarget = id;
      option.append(node("small", ""));
      option.title = id === "all" ? "Scale the table while keeping your proportions" :
        id === "labels" ? "Resize names in the first column" : "Resize only " + label;
      option.onclick = () => {
        state.target = id;
        save();
      };
      targets.append(option);
    }
    const controls = node("div", "", "preview-size-controls");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", "Table text size");
    const value = node("output", "");
    value.setAttribute("aria-label", "Table text size");
    function save() {
      try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* Keep in memory. */ }
      update();
    }
    function button(symbol, action) {
      const el = node("button", symbol);
      el.type = "button";
      el.onclick = () => {
        action(state.target);
        save();
      };
      return el;
    }
    // Keep ratios unrounded so stepping the table up and back restores every size.
    function adjust(id, delta) {
      if (id === "all") state.all += delta;
      else state.ratios[id] = Math.max(65, Math.min(200, valueSize(state, id) + delta)) / state.all;
    }
    const less = button("−", id => adjust(id, -step));
    const more = button("+", id => adjust(id, step));
    const reset = button("", id => {
      if (id === "all") {
        state.all = 100;
        state.ratios = {...defaultRatios};
      } else state.ratios[id] = defaultRatios[id];
    });
    reset.append(icon("reset"));
    const match = button("Same size", () => {
      state.ratios.before = state.ratios.now;
      state.ratios.change = state.ratios.now;
    });
    match.className = "preview-size-match";
    match.title = "Match Previous and % Change to Current";
    function update() {
      const size = valueSize(state, state.target);
      const all = state.target === "all";
      const label = sizeTargets.get(state.target);
      const values = new Set();
      for (const option of targets.children) {
        const id = option.dataset.sizeTarget;
        const percent = valueSize(state, id);
        if (id !== "all" && id !== "labels") values.add(percent);
        option.setAttribute("aria-pressed", String(id === state.target));
        option.lastChild.textContent = percent + "%";
        cards.style.setProperty(id === "all" ? "--matrix-scale" : "--matrix-" + id, percent / 100);
      }
      match.disabled = values.size === 1;
      cards.toggleAttribute("data-large-values", Math.max(...values) > 120);
      for (const [el, title] of [[less, "Decrease " + label], [more, "Increase " + label],
                                 [reset, all ? "Restore default text sizes" : "Reset " + label + " to its default proportion"]]) {
        el.title = title;
        el.setAttribute("aria-label", title);
      }
      value.textContent = size + "%";
      less.disabled = size <= (all ? 90 : 65);
      more.disabled = size >= (all ? 150 : 200);
      reset.disabled = all ? state.all === 100 && Object.keys(defaultRatios).every(id =>
        state.ratios[id] === defaultRatios[id]) : state.ratios[state.target] === defaultRatios[state.target];
    }
    controls.append(less, value, more, reset);
    row.append(node("strong", "Text size"), match, controls, targets);
    function selectLayout(layout) {
      storageKey = legacyKey + ":" + layout;
      state = readSizes(storageKey, legacyKey);
      update();
    }
    return {row, selectLayout};
  }

  function layoutOptions(options, onChange) {
    const group = node("div", "", "preview-styles");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Table design");
    for (const [id, label] of options) {
      const button = node("button", label);
      button.type = "button";
      button.dataset.layout = id;
      button.onclick = () => onChange(id);
      group.append(button);
    }
    return group;
  }
  const account = document.getElementById("accountMenu");
  const trigger = node("button", "", "account-setting preview-trigger");
  const selected = node("b", "");
  trigger.type = "button";
  trigger.append(icon("layers"), node("span", "Table layout"), selected, icon("chevron"));
  function clear() {
    trigger.remove();
    trigger.onclick = null;
  }

  // Only show the account action while a configurable table is mounted.
  function controls(tools, periods, search, units, preview) {
    const options = preview?.layouts ?? layouts;
    const menu = node("div", "");
    const styles = layoutOptions(options, id => {
      if (preview) preview.layout = id;
      else {
        reportLayout = id;
        try { localStorage.setItem(key, id); } catch { /* Keep the in-page choice. */ }
      }
      apply(id);
    });
    const legend = node("div", "", "preview-legend");
    if (preview) {
      legend.toggleAttribute("data-advertiser", preview.report === "activity");
      legend.append(node("span", "Highest FCT", "preview-key"));
    }
    menu.id = "previewDisplay";
    menu.popover = "auto";
    menu.setAttribute("role", "group");
    menu.setAttribute("aria-label", "Table display settings");
    account.querySelector(".account-details").after(trigger);
    const heading = node("div", "", "setting-heading preview-heading");
    const done = node("button", "Done");
    done.type = "button";
    heading.append(node("strong", "Table layout"), done);
    const unitRow = node("div", "", "preview-unit-row");
    unitRow.append(node("strong", "Units"), units);
    const textSize = textSizeRow(!!preview);
    menu.append(heading, styles, node("strong", "Show values"), periods,
      textSize.row, unitRow);
    function apply(layout) {
      cards.dataset.matrixLayout = menu.dataset.matrixLayout = layout;
      textSize.selectLayout(layout);
      selected.textContent = options.get(layout);
      trigger.setAttribute("aria-label", "Table layout: " + selected.textContent);
      for (const button of styles.children) {
        button.setAttribute("aria-pressed", String(layout === button.dataset.layout));
      }
    }
    bindAccountSetting(trigger, menu, '.preview-styles [aria-pressed="true"]');
    tools.replaceChildren(search, menu, legend);
    if (preview) search.after(preview.picker);
    apply(preview?.layout ?? reportLayout);
  }
  function columns(table, names, focus, rankLabels) {
    const legend = document.querySelector("#matrixTools > .preview-legend");
    const featured = names.indexOf(focus);
    if (featured >= 0) table.tHead.rows[0].cells[featured + 1].classList.add("preview-focus");
    const ranks = node("div", "FCT rank in row", "preview-ranks");
    rankLabels.slice(0, names.length).forEach((label, index) => {
      const badge = node("span", label);
      badge.dataset.fctRank = index + 1;
      ranks.append(badge);
    });
    legend.append(ranks,
      node("span", "↑ Growth", "positive"), node("span", "↓ Decline", "negative"));
  }
  return {columns, controls, clear};
};
