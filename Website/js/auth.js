// Fake auth for the mock build. Real Steam OpenID has to go through the backend,
// so this only stands in for "is someone signed in" until that endpoint exists

const FLAG = "womm.loggedIn";
const NAME = "womm.displayName";

export function isLoggedIn() {
  return localStorage.getItem(FLAG) === "true";
}

export function getDisplayName() {
  return localStorage.getItem(NAME) || "";
}

export function login(displayName) {
  localStorage.setItem(FLAG, "true");
  if (displayName) {
    localStorage.setItem(NAME, displayName);
  }
}

export function logout() {
  localStorage.removeItem(FLAG);
  localStorage.removeItem(NAME);
}
