import { USE_MOCK, getUser, getLibrary, refreshLibrary } from "./api.js";
import { logout } from "./auth.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

const signedIn = requireLogin();

function renderUser(user, gameCount) {
    // The name typed at sign-in wins so the demo stays consistent across pages
    const name = /*getDisplayName() || */user.displayName; // deprecated getDisplayName()

    document.getElementById("user-name").textContent = name;
    document.getElementById("user-meta").textContent =
        `${gameCount} games in library - ` +
        (user.profileVisibility === "private" ? "private profile" : "public profile");
    document.getElementById("user-id").textContent = `Steam ID ${user.steamId}`;

    const avatar = document.getElementById("user-avatar");
    if (user.avatarUrl) avatar.src = user.avatarUrl;
    avatar.alt = `${name}'s avatar`;
}

async function loadAccount() {
    const [user, library] = await Promise.all([getUser(), getLibrary()]);
    const games = library.games || [];
    renderUser(user, games.length);
    return games.length;
}

document.addEventListener("DOMContentLoaded", async () => {
    if (!signedIn) return;
    renderHeaderAccount();
    renderSidebar();

    const refreshBtn = document.getElementById("refresh-library");
    const statusEl = document.getElementById("refresh-status");

    refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        statusEl.textContent = "Refreshing...";
        try {
            await refreshLibrary();
            const count = await loadAccount();
            renderSidebar();
            statusEl.textContent = USE_MOCK
                ? `Mock data: ${count} games (nothing new to pull)`
                : `Up to date: ${count} games`;
        } catch (err) {
            console.error("Could not refresh the library:", err);
            statusEl.textContent = "Could not refresh your library. Try again.";
        }
        refreshBtn.disabled = false;
    });

    document.getElementById("logout").addEventListener("click", async () => {
        await logout();
        window.location.href = "login.html";
    });

    try {
        await loadAccount();
    } catch (err) {
        console.error("Could not load your account:", err);
        document.getElementById("user-name").textContent = "Could not load your account";
    }
});
