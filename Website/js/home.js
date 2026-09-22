import { login, isLoggedIn } from "./auth.js";
import { getUser } from "./api.js";
import { renderHeaderAccount } from "./header.js";

document.addEventListener("DOMContentLoaded", async () => {
  const modal = document.getElementById("login-modal");
  const nameInput = document.getElementById("login-name");

  function openLoginModal() {
    modal.showModal();
    nameInput.select();
  }

  // Only a "signin" submit counts; Esc and Cancel both leave returnValue alone
  modal.addEventListener("close", () => {
    if (modal.returnValue !== "signin") return;
    login(nameInput.value.trim());
    window.location.href = "dashboard.html";
  });

  renderHeaderAccount({ onLoginClick: openLoginModal });

  document.getElementById("start-session").addEventListener("click", () => {
    if (isLoggedIn()) {
      window.location.href = "dashboard.html";
    } else {
      openLoginModal();
    }
  });

  const toggle = document.getElementById("how-toggle");
  const panel = document.getElementById("how-it-works");
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
  });

  try {
    const user = await getUser();
    nameInput.value = user.displayName;
  } catch (err) {
    console.error("Could not prefill the login name:", err);
  }
});
