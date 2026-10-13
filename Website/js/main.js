import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

requireLogin();

document.addEventListener("DOMContentLoaded", () => {
  renderHeaderAccount();
});
