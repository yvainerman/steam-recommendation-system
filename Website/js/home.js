import { login, isLoggedIn, takeReturnTo } from "./auth.js";
import { getUser } from "./api.js";
import { renderHeaderAccount } from "./header.js";

document.addEventListener("DOMContentLoaded", async () => {
  const modal = document.getElementById("login-modal");
  const nameInput = document.getElementById("login-name");

  // Set when the modal was opened by the hero CTA, so signing in starts a
  // session instead of just dropping the user on the dashboard
  let startAfterLogin = false;

  function openLoginModal() {
    modal.showModal();
    nameInput.select();
  }

  // The friend picker lives on the lobby page, so starting a session just goes there.
  function startSession() {
    window.location.href = "groups.html";
  }

  // Only a "signin" submit counts; Esc and Cancel both leave returnValue alone
  modal.addEventListener("close", () => {
    if (modal.returnValue !== "signin") return;
    login(nameInput.value.trim());

    // An invite link that bounced through login wins over everything else
    const returnTo = takeReturnTo();
    if (returnTo) {
      window.location.href = returnTo;
    } else if (startAfterLogin) {
      startSession();
    } else {
      window.location.href = "dashboard.html";
    }
  });

  renderHeaderAccount({ onLoginClick: openLoginModal });

  document.getElementById("start-session").addEventListener("click", () => {
    if (isLoggedIn()) {
      startSession();
    } else {
      startAfterLogin = true;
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
