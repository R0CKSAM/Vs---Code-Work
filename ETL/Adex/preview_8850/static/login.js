"use strict";

const form = document.getElementById("signin-form");
const password = document.getElementById("password");
const toggle = document.getElementById("toggle-password");
const submit = document.getElementById("signin-button");
const submitLabel = submit.querySelector("span");
const hasEyeIcon = Boolean(toggle.querySelector("svg"));

function setPasswordVisible(reveal) {
  password.type = reveal ? "text" : "password";
  if (!hasEyeIcon) toggle.textContent = reveal ? "Hide" : "Show";
  toggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
}

toggle.hidden = false;
toggle.addEventListener("click", () => setPasswordVisible(password.type === "password"));

// Keep native validation and use the in-card alert where available.
const message = document.getElementById("signin-message");
if (message) {
  const alertBox = document.getElementById("signin-error");
  const email = document.getElementById("email");
  const fields = [email, password];

  function showError(text, invalidFields) {
    alertBox.hidden = !text;
    message.textContent = text;
    for (const field of fields) {
      if (invalidFields.includes(field)) {
        field.setAttribute("aria-invalid", "true");
        field.setAttribute("aria-describedby", alertBox.id);
      } else {
        field.removeAttribute("aria-invalid");
        field.removeAttribute("aria-describedby");
      }
    }
  }

  form.addEventListener("invalid", event => {
    event.preventDefault();
    const first = fields.find(field => !field.validity.valid);
    if (event.target !== first) return;
    if (email.validity.valueMissing && password.validity.valueMissing) {
      showError("Enter your email and password.", fields);
    } else if (first === email) {
      showError(email.validity.valueMissing ? "Enter your email." : "Enter a valid email address.", [email]);
    } else {
      showError("Enter your password.", [password]);
    }
    first.focus();
  }, true);

  form.addEventListener("input", event => {
    if (event.target.hasAttribute("aria-invalid")) showError("", []);
  });
}

form.addEventListener("submit", event => {
  if (event.defaultPrevented || submit.disabled) {
    event.preventDefault();
    return;
  }
  if (password.type === "text") setPasswordVisible(false);
  submit.disabled = true;
  submitLabel.textContent = "Signing in…";
  form.setAttribute("aria-busy", "true");
});

window.addEventListener("pageshow", event => {
  if (event.persisted) password.value = "";
  if (password.type === "text") setPasswordVisible(false);
  submit.disabled = false;
  submitLabel.textContent = "Sign In";
  form.removeAttribute("aria-busy");
});
