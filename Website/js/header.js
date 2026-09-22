import { isLoggedIn, getDisplayName, logout } from "./auth.js";

// Fills the #header-actions slot on every page so account state stays in sync.
// onLoginClick is only passed on the page that owns the login modal so everywhere
// else the button just sends you to the home page to sign in
export function renderHeaderAccount({ onLoginClick } = {}) {
  const slot = document.getElementById("header-actions");
  if (!slot) return;

  slot.replaceChildren();

  if (!isLoggedIn()) {
    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "btn btn-sm";
    loginBtn.textContent = "Log in with Steam";
    loginBtn.addEventListener("click", () => {
      if (onLoginClick) {
        onLoginClick();
      } else {
        window.location.href = "index.html";
      }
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
    window.location.href = "index.html";
  });

  slot.append(account, logoutBtn);
}
