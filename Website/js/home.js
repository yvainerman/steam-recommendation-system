import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

// Signing in happens on login.html, so this page only ever renders for a
// logged-in user
requireLogin();

document.addEventListener("DOMContentLoaded", () => {
  renderHeaderAccount();
  renderSidebar();

  // The friend picker lives on the lobby page, so starting a session just goes there
  document.getElementById("start-session").addEventListener("click", () => {
    window.location.href = "groups.html";
  });

  const toggle = document.getElementById("how-toggle");
  const panel = document.getElementById("how-it-works");
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
  });
});
