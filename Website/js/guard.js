import { isLoggedIn, setReturnTo, takeReturnTo } from "./auth.js";

// Single place that decides where a logged-out visitor gets sent. Every page
// except login.html calls this at the top of its module, before any rendering,
// so a logged-out user never sees a flash of a page they can't use
const LOGIN_PAGE = "login.html";

// export function requireLogin() {
//   if (isLoggedIn()) return true;
//
//   // Remember where they were headed (invite links especially) so login can
//   // drop them back here instead of the dashboard
//   setReturnTo(window.location.pathname + window.location.search);
//   window.location.replace(LOGIN_PAGE);
//   return false;
// }

export async function requireLogin() {
    const res = await fetch("/api/session", { credentials: "same-origin" });

    if (res.status === 401) {
        setReturnTo(window.location.pathname + window.location.search);
        window.location.replace(LOGIN_PAGE);
        return false;
    }

    const returnTo = takeReturnTo();
    const here = window.location.pathname + window.location.search;
    if (returnTo && returnTo.startsWith("/") && returnTo !== here) {
        window.location.replace(returnTo);
        return false;
    }

    return true;
}
