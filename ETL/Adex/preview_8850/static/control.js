"use strict";

document.addEventListener("submit", event => {
  const message = event.submitter?.dataset.confirm;
  if (message && !window.confirm(message)) event.preventDefault();
});
const profile = document.querySelector(".profile");
// Keep the real table headers for assistive technology. On small screens,
// pair each value with its heading so actions stay in view without sideways scrolling.
const compactRecords = matchMedia("(max-width: 760px)");
function prepareRecords() {
  if (!compactRecords.matches) return;
  for (const table of document.querySelectorAll(".directory .table-scroll table, .history-scroll table")) {
    const headers = [...table.querySelectorAll("thead th")].map(th => th.textContent.trim());
    if (!headers.length) continue;
    for (const row of table.tBodies[0].rows) {
      if (row.cells.length !== headers.length) continue;
      headers.forEach((label, index) => { row.cells[index].dataset.label = label; });
    }
    table.classList.add("records");
  }
  compactRecords.removeEventListener("change", prepareRecords);
}
compactRecords.addEventListener("change", prepareRecords);
prepareRecords();
const eventDetails = document.getElementById("eventDetails");
if (eventDetails) {
  const sheet = document.querySelector(".activity-sheet");
  sheet.addEventListener("click", event => {
    const summary = event.target.closest("summary");
    if (!summary) return;
    event.preventDefault();
    const cells = summary.closest("tr").cells;
    eventDetails.querySelector("h2").textContent = cells[2].textContent;
    eventDetails.querySelector("p").textContent = cells[0].textContent + " IST · " + cells[1].textContent;
    const value = summary.nextElementSibling.textContent;
    let text = value;
    if (value.startsWith("{")) {
      try { text = JSON.stringify(JSON.parse(value), null, 2); } catch { /* Keep legacy entries intact. */ }
    }
    eventDetails.querySelector(".detail").textContent = text;
    eventDetails.showModal();
  });
  const {start, end} = sheet.querySelector("form").elements;
  const syncDates = () => { end.min = start.value; };
  start.addEventListener("input", syncDates);
  syncDates();
}
if (profile) {
  const fields = profile.elements;
  const channelBox = document.getElementById("channels");
  const channelSearch = channelBox.querySelector("input[type=search]");
  const grants = document.getElementById("sectionGrants");
  const choices = [...grants.querySelectorAll('[name="section"]')];
  const testing = grants.querySelector('[name="section"][value="testing"]');
  const groups = [...grants.querySelectorAll(".grant-group")].map(box =>
    [box, [...box.closest(".grant-row").querySelectorAll('[name="section"]')]]);
  groups.push([document.getElementById("allSections"), choices]);
  for (const [box, items] of groups) {
    box.addEventListener("change", () => {
      for (const item of items) item.checked = box.checked;
    });
  }
  const update = () => {
    if (fields.shared) {
      const enabled = fields.shared.checked;
      document.getElementById("external").hidden = !enabled;
      fields.revenue_id.disabled = !enabled;
      const linked = fields.revenue_id.selectedOptions[0]?.dataset;
      if (enabled && linked?.role) {
        fields.role.value = linked.role;
        if (!fields.company.value) fields.company.value = linked.company;
      }
    }
    const role = fields.role.value;
    document.getElementById("roleHelp").textContent = {
      viewer: "View assigned sections and channels.",
      admin: "Manage viewers and reset their passwords within the dashboard access below. Excel access covers all channels, including file downloads, replacements, deletions and restores."
    }[role];
    for (const [box, items] of groups) {
      const count = items.filter(item => item.checked).length;
      box.checked = count === items.length;
      box.indeterminate = count > 0 && !box.checked;
    }
    const selected = choices.filter(item => item.checked).length;
    document.getElementById("grantCount").textContent = selected + " of " + choices.length + " selected";
    choices[0]?.setCustomValidity(!selected ? "Select at least one section." : "");
    testing?.setCustomValidity(testing.checked && !grants.querySelector("[data-testing-report]:checked")
      ? "For Testing, select at least one agency, Zone, Advertiser or Brand report." : "");
    channelBox.hidden = fields.scope.value !== "selected";
    const missingChannel = !channelBox.hidden && !channelBox.querySelector('[name="channel"]:checked');
    channelSearch.setCustomValidity(missingChannel ? "Select at least one dashboard channel." : "");
    if (fields.invite) {
      fields.invite.disabled = Boolean(fields.shared?.checked);
      document.getElementById("inviteLabel").hidden = fields.invite.disabled;
    }
    if (fields.password) {
      fields.password.disabled = Boolean(fields.shared?.checked || fields.invite?.checked);
      document.getElementById("temporary").hidden = fields.password.disabled;
    }
  };
  profile.addEventListener("change", update);
  channelSearch.addEventListener("input", event => {
    const query = event.target.value.toLowerCase().trim();
    for (const label of channelBox.querySelectorAll("label")) {
      label.hidden = !label.textContent.toLowerCase().includes(query);
    }
  });
  update();
}
