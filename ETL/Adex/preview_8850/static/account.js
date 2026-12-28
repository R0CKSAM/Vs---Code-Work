"use strict";

const accountMenu = document.getElementById("accountMenu");
document.addEventListener("click", event => {
  if (accountMenu.open && !event.composedPath().includes(accountMenu)) accountMenu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && accountMenu.open) {
    accountMenu.open = false;
    accountMenu.querySelector("summary").focus();
  }
});
