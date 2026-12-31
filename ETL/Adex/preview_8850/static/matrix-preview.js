// The cross-report picker is restricted to the local Testing page.
window.createMatrixPreview = function(cards, reports, titles, read, save) {
  const saved = read("adex-preview-table");
  let report = reports.includes(saved) ? saved : reports[0];
  const layouts = new Map([
    ["focus", "Focus"], ["monitor", "Monitor"], ["executive", "Executive"], ["existing", "Existing"]
  ]);
  let layout = read("adex-preview-layout");
  if (!layouts.has(layout)) layout = "focus";
  const picker = node("button", "", "peer-picker preview-picker");
  const tableName = id => id === "zones" ? "Zone" : titles[id];
  function caption(button, id) {
    const icon = viewButtons.find(tab => tab.dataset.view === id)?.querySelector("svg");
    button.replaceChildren(node("span", tableName(id)));
    if (icon) button.prepend(icon.cloneNode(true));
  }
  bindPicker(picker, "Table to preview", menu => {
    const list = node("div", "", "activity-picker-list preview-options");
    for (const id of reports) {
      const option = node("button", "", "activity-picker-option");
      option.type = "button";
      caption(option, id);
      option.setAttribute("aria-pressed", String(id === report));
      option.onclick = async () => {
        menu.hidePopover();
        picker.focus({preventScroll: true});
        if (id === report) return;
        report = id;
        save("adex-preview-table", id);
        cards.closest("main").scrollTo(0, 0);
        await refreshView();
        if (picker.isConnected && document.activeElement === document.body) picker.focus({preventScroll: true});
      };
      list.append(option);
    }
    menu.replaceChildren(list);
    menu.style.width = "min(222px, calc(100vw - 16px))";
    return () => list.querySelector('[aria-pressed="true"]').focus({preventScroll: true});
  });
  picker.onkeydown = event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      picker.click();
    }
  };
  // Keep the picker accessible while a report loads or has no matching rows.
  function mount() {
    cards.dataset.previewReport = report;
    caption(picker, report);
    picker.setAttribute("aria-label", "Table to preview: " + tableName(report));
    cards.prepend(picker);
  }

  return {
    get report() { return report; }, mount, picker, layouts,
    get layout() { return layout; },
    set layout(value) {
      layout = value;
      save("adex-preview-layout", value);
    }
  };
};
