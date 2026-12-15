import { login, isLoggedIn, peekReturnTo, takeReturnTo } from "./auth.js";
import { USE_MOCK } from "./api.js";

// Real Steam OpenID has to start on the backend, so until that endpoint exists
// the button explains itself and the mock form below it is the way in
const STEAM_LOGIN_PATH = "/auth/steam/login";

function goAfterLogin() {
    // An invite link that bounced through login wins over the default landing page
    const returnTo = takeReturnTo();
    window.location.replace(returnTo || "index.html");
}

document.addEventListener("DOMContentLoaded", async () => {
    // Already signed in? No reason to look at this page
    if (await isLoggedIn()) {
        goAfterLogin();
        return;
    }

    // Invite links point at the lobby (older ones at the survey), so that's how
    // an invited visitor shows up
    if (/(groups|survey)\.html\?.*session=/.test(peekReturnTo())) {
        document.getElementById("invite-note").hidden = false;
    }

    const steamBtn = document.getElementById("steam-login");
    const steamNote = document.getElementById("steam-note");

    steamBtn.addEventListener("click", () => {
        if (USE_MOCK) {
            steamNote.hidden = false;
            document.getElementById("mock-name")?.focus();
            return;
        }
        // Full page handoff, not fetch: Steam's own page has to own the address bar
        window.location.href = STEAM_LOGIN_PATH;
    });

    // The mock form is commented out of login.html for production
    const mockForm = document.getElementById("mock-form");
    mockForm?.addEventListener("submit", (event) => {
        event.preventDefault();
        login(document.getElementById("mock-name").value.trim());
        goAfterLogin();
    });
});
