"use strict";

const form = document.getElementById("signin-form");
const password = document.getElementById("password");
const toggle = document.getElementById("toggle-password");
const submit = document.getElementById("signin-button");

toggle.hidden = false;
toggle.addEventListener("click", () => {
  const reveal = password.type === "password";
  password.type = reveal ? "text" : "password";
  toggle.textContent = reveal ? "Hide" : "Show";
  toggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
});

form.addEventListener("submit", () => {
  submit.disabled = true;
  submit.textContent = "Signing in…";
  form.setAttribute("aria-busy", "true");
});

window.addEventListener("pageshow", () => {
  submit.disabled = false;
  submit.textContent = "Sign In";
  form.removeAttribute("aria-busy");
});
