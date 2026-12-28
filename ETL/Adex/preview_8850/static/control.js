"use strict";

document.addEventListener("submit", event => {
  const message = event.submitter?.dataset.confirm;
  if (message && !window.confirm(message)) event.preventDefault();
});
const profile = document.querySelector(".profile");
if (profile) {
  const fields = profile.elements;
  const channelBox = document.getElementById("channels");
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
      uploader: "Review, publish and discard your own Excel uploads. No report or user management access.",
      admin: "Manage viewers, rates, workbooks and activity across all channels."
    }[role];
    document.getElementById("permissions").hidden = role !== "viewer";
    channelBox.hidden = fields.scope.value !== "selected";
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
  channelBox.querySelector("input[type=search]").addEventListener("input", event => {
    const query = event.target.value.toLowerCase().trim();
    for (const label of channelBox.querySelectorAll("label")) {
      label.hidden = !label.textContent.toLowerCase().includes(query);
    }
  });
  update();
}
