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
      if (file.disabled) return;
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
  bindUpload(find("upload"), file, review, error, select);
}

function confirmReference(result, name) {
  const modal = find("confirm-reference");
  find("reference-name").textContent = name === result.reference ? name : name + " → " + result.reference;
  find("reference-summary").textContent = result.summary;
  const warning = find("reference-conflicts");
  warning.hidden = !result.conflicts;
  warning.textContent = result.conflicts + " conflicting mapping values. Adex keeps the original data where available and leaves unresolved fields blank.";
  find("reference-effect").textContent = (result.replacing ? "The previous file will be backed up. " : "") +
    "Only future uploads use these mappings. Published reports stay unchanged.";
  find("save-reference").textContent = result.replacing ? "Replace reference" : "Save reference";
  modal.returnValue = "";
  modal.showModal();
  return new Promise(resolve => modal.addEventListener("close", () => resolve(modal.returnValue === "yes"), {once:true}));
}

for (const form of document.querySelectorAll(".reference-slot")) {
  const picker = form.querySelector("[data-pick]");
  if (!picker) continue;
  const input = form.querySelector("input[type=file]");
  const error = form.querySelector("[role=alert]");
  picker.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    if (input.files.length) form.requestSubmit();
  });
  bindUpload(form, input, picker, error, () => {
    input.value = "";
    picker.disabled = false;
  });
}

function bindUpload(form, input, review, error, reset) {
  const kind = form.dataset.reference || "";
  const transfer = form.querySelector("[data-transfer], #transfer");
  const cancel = transfer.querySelector("button");
  const progress = transfer.querySelector("progress"), status = transfer.querySelector("[role=status]");
  const minimumPart = 16 * 1024;
  async function send(operation, fields, signal) {
    const body = new FormData();
    body.set("csrf", form.elements.csrf.value);
    body.set("operation", "upload_" + operation);
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    const res = await fetch(form.action, {method: "POST", body, signal});
    if (res.redirected || [401, 403].includes(res.status))
      throw new Error("Your session or access changed. Refresh and sign in again.");
    if (res.status === 413) return {tooLarge: true};
    if ([408, 502, 503, 504].includes(res.status)) throw new TypeError("Connection interrupted.");
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw new Error(result?.error || "Upload failed. Refresh and try again.");
    return result;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const chosen = input.files[0];
    if (review.disabled || !chosen) return;
    const controller = new AbortController();
    const signal = controller.signal;
    cancel.onclick = () => controller.abort();
    const others = [...document.querySelectorAll("#upload, .reference-slot")].filter(other => other !== form);
    for (const other of others) other.inert = true;
    input.disabled = review.disabled = error.hidden = true;
    cancel.disabled = transfer.hidden = false;
    progress.max = chosen.size;
    progress.value = 0;
    status.textContent = "Preparing upload…";
    let id, finishing = false;
    try {
      const start = await send("begin", {name: chosen.name, size: chosen.size, reference: kind}, signal);
      id = start.transfer;
      let size = start.partSize;
      if (!id || !Number.isSafeInteger(size) || size <= 0) throw new Error("Could not start the upload. Refresh and try again.");
      let offset = 0, retries = 0;
      while (offset < chosen.size) {
        if (signal.aborted) throw signal.reason;
        const part = chosen.slice(offset, offset + size);
        const percent = Math.floor(100 * offset / chosen.size);
        status.textContent = "Uploading " + percent + "% · Keep this page open.";
        let result;
        try {
          const attempt = AbortSignal.any && AbortSignal.timeout
            ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : signal;
          result = await send("part", {transfer: id, offset, part}, attempt);
        } catch (err) {
          if (signal.aborted || !(err instanceof TypeError || err.name === "TimeoutError") || ++retries > 3) throw err;
          status.textContent = "Reconnecting at " + percent + "% · Retry " + retries + " of 3";
          await new Promise(resolve => setTimeout(resolve, 600 * 2 ** (retries - 1)));
          continue;
        }
        if (result.tooLarge) {
          if (size <= minimumPart) throw new Error("The server rejected even a 16 KB part. Contact the administrator.");
          size = Math.max(minimumPart, Math.floor(size / 2));
          continue;
        }
        if (result.received !== offset + part.size) throw new Error("Upload interrupted. Please try again.");
        retries = 0;
        progress.value = offset = result.received;
      }
      if (signal.aborted) throw signal.reason;
      finishing = cancel.disabled = true;
      status.textContent = "Uploaded 100% · Starting workbook checks…";
      let result = await send("finish", {transfer: id}, signal);
      if (kind) {
        finishing = false;
        if (!result.reference) throw new Error("Refresh to check the reference status.");
        if (!await confirmReference(result, chosen.name)) {
          controller.abort();
          throw signal.reason;
        }
        finishing = true;
        status.textContent = "Saving reference…";
        result = await send("apply", {transfer: id}, signal);
      }
      if (!result.review) throw new Error("Refresh to check the workbook status.");
      location.assign(result.review);
    } catch (err) {
      if (id && !finishing) send("cancel", {transfer:id}).catch(() => {});
      input.disabled = false;
      for (const other of others) other.inert = false;
      transfer.hidden = true;
      reset();
      error.hidden = false;
      error.textContent = signal.aborted ? "Upload cancelled. No data changed." :
        err instanceof TypeError || err.name === "TimeoutError" ?
          (finishing ? "Connection interrupted. Refresh to check the workbook status." : "Connection interrupted. Please try again.") :
          err.message;
    }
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
