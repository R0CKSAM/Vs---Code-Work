/* A local design switch changes presentation without reloading the active report. */
window.createMatrixPreview = function(cards, reports, titles, read, save) {
  const layouts = new Map([
    ["focus", "Focus"], ["monitor", "Monitor"], ["executive", "Executive"], ["existing", "Existing"]
  ]);
  const saved = read("adex-preview-table");
  let report = reports.includes(saved) ? saved : reports[0];
  let layout = read("adex-preview-layout");
  if (!layouts.has(layout)) layout = "focus";
  const bar = node("section", "", "matrix-preview");
  const controls = node("div", "", "preview-controls");
  const picker = node("select", "");
  picker.setAttribute("aria-label", "Table to preview");
  for (const id of reports) picker.add(new Option(id === "zones" ? "Zone" : titles[id], id));
  picker.value = report;
  picker.onchange = () => {
    report = picker.value;
    save("adex-preview-table", report);
    cards.closest("main").scrollTo(0, 0);
    refreshView();
  };
  const styles = node("div", "", "preview-styles");
  styles.setAttribute("role", "group");
  styles.setAttribute("aria-label", "Table design");
  const legend = node("div", "", "preview-legend");
  const stats = node("div", "", "preview-stats");
  for (const [id, label] of layouts) {
    const button = node("button", label);
    button.type = "button";
    button.dataset.layout = id;
    button.onclick = () => {
      layout = id;
      save("adex-preview-layout", id);
      apply();
    };
    styles.append(button);
  }
  const choice = node("label", "Table");
  choice.append(picker);
  controls.append(choice, styles, legend);
  bar.append(controls, stats);

  function apply() {
    cards.dataset.preview = layout;
    for (const button of styles.children) {
      button.setAttribute("aria-pressed", String(layout === button.dataset.layout));
    }
  }
  function mount() {
    legend.replaceChildren();
    stats.replaceChildren();
    cards.prepend(bar);
    apply();
  }
  function columns(table, names, focus) {
    const featured = names.indexOf(focus);
    if (featured >= 0) table.tHead.rows[0].cells[featured + 1].classList.add("preview-focus");
    legend.replaceChildren(node("span", "Highest FCT", "preview-key"),
      node("span", "↑ Growth", "positive"), node("span", "↓ Decline", "negative"));
  }
  function summary(names, totals, comparable, rows, values) {
    stats.replaceChildren();
    if (!rows.length) return;
    function fact(label, subject, value, tone = "") {
      const item = node("div", "");
      const text = node("b", subject);
      text.title = subject;
      item.append(node("small", label), text, node("span", value, tone));
      stats.append(item);
    }
    const now = totals.reduce((sum, pair) => sum + (pair[0] ?? 0), 0);
    const before = totals.reduce((sum, pair) => sum + (pair[1] ?? 0), 0);
    const peak = Math.max(...totals.map(pair => pair[0] ?? 0));
    const delta = now - before;
    fact("Current FCT", number.format(now) + " sec", comparable && before ? signedShare(delta / before) + " YoY" : "",
      !comparable || !delta ? "" : delta > 0 ? "positive" : "negative");
    if (comparable) {
      let up, down;
      for (const row of rows) {
        const [name, current, prior] = values(row);
        const difference = current - prior;
        if (difference > (up?.difference ?? 0)) up = {name, difference};
        if (difference < (down?.difference ?? 0)) down = {name, difference};
      }
      if (up) fact("Largest gain", up.name || "Unassigned", "+" + number.format(up.difference) + " sec", "positive");
      if (down) fact("Largest drop", down.name || "Unassigned", number.format(down.difference) + " sec", "negative");
    }
    if (peak) fact("Top channel", names.filter((_, i) => totals[i][0] === peak).join(" / "), number.format(peak) + " sec");
  }
  return {get report() { return report; }, mount, columns, summary};
};
