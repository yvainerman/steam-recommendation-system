import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

requireLogin();

document.addEventListener("DOMContentLoaded", () => {
  renderHeaderAccount();
  renderSidebar();
});
