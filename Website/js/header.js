import { isLoggedIn, getDisplayName, logout } from "./auth.js";

// Fills the #header-actions slot on every page so account state stays in sync.
// Signing in and out both route through login.html now, so no page owns a modal
export function renderHeaderAccount() {
  const slot = document.getElementById("header-actions");
  if (!slot) return;

  slot.replaceChildren();

  if (!isLoggedIn()) {
    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "btn btn-sm";
    loginBtn.textContent = "Log in with Steam";
    loginBtn.addEventListener("click", () => {
      window.location.href = "login.html";
    });
    slot.append(loginBtn);
    return;
  }

  const account = document.createElement("a");
  account.className = "account-link";
  account.href = "dashboard.html";
  account.textContent = getDisplayName() || "Account";

  const logoutBtn = document.createElement("button");
  logoutBtn.type = "button";
  logoutBtn.className = "btn btn-sm btn-muted";
  logoutBtn.textContent = "Log out";
  logoutBtn.addEventListener("click", () => {
    logout();
    window.location.href = "login.html";
  });

  slot.append(account, logoutBtn);
}
