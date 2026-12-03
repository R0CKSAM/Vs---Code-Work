"use strict";

const feedback = document.getElementById("viewerCopyFeedback");
const details = document.getElementById("viewerCredentials");
const password = document.getElementById("viewerPassword");

async function copyText(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent = label + " copied.";
  } catch {
    feedback.textContent = "Clipboard access is unavailable. Select and copy the text manually.";
  }
  feedback.hidden = false;
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", () => {
    const source = document.getElementById(button.dataset.copy);
    copyText(source.textContent.trim(), source.id === "viewerSignIn" ? "Sign-in link" : "Email");
  });
}

if (details) {
  document.getElementById("toggleViewerPassword").addEventListener("click", event => {
    const reveal = password.type === "password";
    password.type = reveal ? "text" : "password";
    event.currentTarget.textContent = reveal ? "Hide password" : "Show password";
  });
  document.getElementById("copyViewerDetails").addEventListener("click", event => {
    const link = document.getElementById("viewerSignIn").href;
    copyText([
      "YouTube dashboard sign-in",
      link,
      "Email: " + event.currentTarget.dataset.email,
      "Password: " + password.value,
    ].join("\n"), "Sign-in details");
  });
  function clearDetails() {
    const focused = details.contains(document.activeElement);
    password.value = "";
    password.removeAttribute("value");
    details.remove();
    if (focused) document.querySelector("[data-copy='viewerSignIn']").focus();
  }
  document.getElementById("dismissViewerDetails").addEventListener("click", clearDetails);
  window.addEventListener("pagehide", clearDetails, {once: true});
}
