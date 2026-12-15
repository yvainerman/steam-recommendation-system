// Fake auth for the mock build. Real Steam OpenID has to go through the backend,
// so this only stands in for "is someone signed in" until that endpoint exists

const FLAG = "womm.loggedIn";
const NAME = "womm.displayName";
const RETURN = "womm.returnTo";

// export function isLoggedIn() {
//   return localStorage.getItem(FLAG) === "true";
// }

export async function isLoggedIn() {
    const res = await fetch("/api/session", { credentials: "same-origin" });
    return res.ok;
}

export function getDisplayName() {
    return localStorage.getItem(NAME) || "";
}

// export function login(displayName) {
//   localStorage.setItem(FLAG, "true");
//   if (displayName) {
//     localStorage.setItem(NAME, displayName);
//   }
// }

export function login() {
    window.location.href = "/auth/steam/login";
}

export async function logout() {
    try {
        await fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch (err) {
        console.error("failed to logout", err);
    }
    localStorage.removeItem(FLAG);
    localStorage.removeItem(NAME);
    // Drop any pending redirect so a later sign-in does not land somewhere stale
    localStorage.removeItem(RETURN);
    // The sidebar's saved copy of the library belongs to this account only
    // (see getCachedLibrary in api.js)
    localStorage.removeItem("womm.library");
}

// Lets an invite link survive the login detour. the page stashes where it wanted
// to go, and the login flow picks it back up
export function setReturnTo(path) {
    localStorage.setItem(RETURN, path);
}

// Looks without clearing, so login.html can tell an invited visitor apart
export function peekReturnTo() {
    return localStorage.getItem(RETURN) || "";
}

export function takeReturnTo() {
    const path = localStorage.getItem(RETURN);
    localStorage.removeItem(RETURN);
    // Only same-origin relative paths so a tampered value can't bounce someone off-site
    if (!path || !path.startsWith("/") || path.startsWith("//")) return "";
    return path;
}
