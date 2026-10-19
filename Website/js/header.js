import { getUser } from "./api.js";
import { isLoggedIn, getDisplayName, logout } from "./auth.js";

// Fills the #header-actions slot on every page so account state stays in sync.
// Signing in and out both route through login.html, so no page owns a modal

const PLACEHOLDER_AVATAR = "assets/avatar-placeholder.svg";

// Where the menu goes. Log out is handled separately since it isn't a link
const MENU_LINKS = [
  ["dashboard.html", "Dashboard"],
  ["games.html", "Your games"],
  ["friends.html", "Friends"],
];

function buildMenu(onLogout) {
  const menu = document.createElement("div");
  menu.className = "account-menu";
  menu.id = "account-menu";
  menu.hidden = true;

  for (const [href, label] of MENU_LINKS) {
    const link = document.createElement("a");
    link.className = "account-menu-item";
    link.href = href;
    link.textContent = label;
    menu.append(link);
  }

  const divider = document.createElement("div");
  divider.className = "account-menu-divider";

  const out = document.createElement("button");
  out.type = "button";
  out.className = "account-menu-item account-menu-out";
  out.textContent = "Log out";
  out.addEventListener("click", onLogout);

  menu.append(divider, out);
  return menu;
}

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

  const account = document.createElement("div");
  account.className = "account";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "account-trigger";
  trigger.setAttribute("aria-haspopup", "true");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", "account-menu");

  const avatar = document.createElement("img");
  avatar.className = "account-avatar";
  avatar.src = PLACEHOLDER_AVATAR;
  avatar.alt = "";

  const name = document.createElement("span");
  name.className = "account-name";
  name.textContent = getDisplayName() || "Account";

  const caret = document.createElement("span");
  caret.className = "account-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "▾";

  trigger.append(avatar, name, caret);

  const menu = buildMenu(() => {
    logout();
    window.location.href = "login.html";
  });

  function close() {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", onDocumentClick, true);
    document.removeEventListener("keydown", onKeydown);
  }

  // Capture phase so a click anywhere, including inside other handlers, closes
  function onDocumentClick(event) {
    if (!account.contains(event.target)) close();
  }

  function onKeydown(event) {
    if (event.key === "Escape") {
      close();
      trigger.focus();
    }
  }

  trigger.addEventListener("click", () => {
    if (menu.hidden) {
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      document.addEventListener("click", onDocumentClick, true);
      document.addEventListener("keydown", onKeydown);
    } else {
      close();
    }
  });

  account.append(trigger, menu);
  slot.append(account);

  // The real avatar arrives with the profile, so the placeholder shows first
  getUser()
    .then((user) => {
      if (user.avatarUrl) avatar.src = user.avatarUrl;
    })
    .catch((err) => console.error("Could not load your avatar:", err));
}
