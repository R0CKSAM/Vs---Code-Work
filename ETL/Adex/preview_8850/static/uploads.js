"use strict";
const find = id => document.getElementById(id);
const file = find("file"), checking = find("checking"), dialog = find("confirm");
if (file) {
  const drop = find("drop"), review = find("review"), error = find("upload-error");
  const filename = find("filename"), help = find("filehelp");
  const prompt = filename.cloneNode(true), defaultHelp = help.textContent;
  function select() {
    const chosen = file.files[0];
    const problem = chosen && (!/\.xlsx$/i.test(chosen.name) || !chosen.size || chosen.size > 100*1024*1024);
    error.hidden = !problem;
    error.textContent = problem ? "Choose one nonempty .xlsx file up to 100 MB." : "";
    if (chosen) {
      filename.textContent = chosen.name;
      help.textContent = (chosen.size / 1048576).toFixed(2) + " MB · Click to change";
    } else {
      filename.replaceChildren(...prompt.cloneNode(true).childNodes);
      help.textContent = defaultHelp;
    }
    review.disabled = !chosen || problem;
  }
  file.addEventListener("change", select);
  for (const event of ["dragenter","dragover","dragleave","drop"]) {
    drop.addEventListener(event, e => {
      e.preventDefault();
      drop.classList.toggle("drag", event === "dragenter" || event === "dragover");
      if (event !== "drop") return;
      if (e.dataTransfer.files.length !== 1) {
        file.value = "";
        select();
        error.hidden = false;
        error.textContent = "Drop one workbook at a time.";
        return;
      }
      file.files = e.dataTransfer.files;
      select();
    });
  }
  find("upload").addEventListener("submit", () => {
    review.disabled = true;
    review.textContent = "Uploading…";
  });
}
if (checking) {
  const poll = async () => {
    try {
      const res = await fetch(checking.dataset.url);
      if (res.redirected || res.status === 403) return location.reload();
      if (!res.ok) throw Error();
      const job = await res.json();
      if (job.state !== "checking") return location.reload();
      find("processed").textContent = job.processed.toLocaleString("en-IN") + " rows read";
    } catch {
      find("processed").textContent = "Reconnecting…";
    }
    setTimeout(poll, 1400);
  };
  poll();
}
if (dialog) {
  let pending, approved;
  for (const form of [find("decision"), find("replaceDecision")]) {
    form?.addEventListener("submit", event => {
      const button = event.submitter;
      if (!button || button.value === "discard" || button === approved) return;
      event.preventDefault();
      pending = button;
      find("replaceText").hidden = button.value !== "replace";
      find("publishText").hidden = button.value === "replace";
      dialog.returnValue = "";
      dialog.showModal();
    });
  }
  dialog.addEventListener("close", () => {
    if (dialog.returnValue === "yes" && pending) {
      approved = pending;
      pending.form.requestSubmit(pending);
      approved = undefined;
    }
    pending = undefined;
  });
}
