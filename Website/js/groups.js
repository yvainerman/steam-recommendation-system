import {
    USE_MOCK,
    getAuthSession,
    getPlaySession,
    createPlaySession,
    joinPlaySession,
    leavePlaySession,
    closePlaySession,
    setSessionFilters,
    getTagOptions,
    getVote,
    setVoteReady,
    startVote,
    resetVote,
    devBotsOn,
    devSetBots,
    DEFAULT_FILTERS,
    devToggleAllSurveysDone,
    devAddMockPlayer,
    devNextGuest,
    inviteUrl,
    joinBlockedReason,
    SESSION_CAPACITY,
} from "./api.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { buildSeat, buildOpenSeat, captureSeats } from "./seats.js";
import { renderSidebar } from "./sidebar.js";
import { createTagPicker } from "./tag-picker.js";
import { createVoteView } from "./vote-view.js";

// A session's lobby: one screen for everyone that fills the main area. Each
// player sets their own price range and sees who's in. Guests (they arrive from
// the invite link) ready up here; the host also gets the invite link, the
// group-wide settings, and the button that starts the vote.
// The vote then runs on this same page (js/vote-view.js), so starting it never
// reloads anything: the lobby fades, the vote fades in, the seats slide over.
// Nothing below runs while signed out, so nobody is joined to a session before
// they've signed in
const signedIn = requireLogin();

// Often enough that ready lights change about as fast as people press ready.
// In the mock each poll also counts as "this player has a tab open", which is
// what stops the stand-in bots from playing for them
const POLL_MS = USE_MOCK ? 1500 : 3000;

// The price range stops, in dollars, for games this player doesn't own. Same
// as the vote page's: uneven on purpose, since $5 vs $10 matters more than $40
// vs $45. null is "any price"
const BUDGET_STOPS = [0, 5, 10, 15, 20, 30, 40, 60, null];
const DEFAULT_STOP = 4;

let playSessionId = new URLSearchParams(window.location.search).get("session");
let mySteamId = null;
let current = null;
let pollTimer = null;
// The vote as this player sees it (who's ready, our own budget), and the
// steamIds of everyone who's set a budget and readied up
let vote = null;
let readyIds = new Set();
let sendingReady = false;
let starting = false;
// True while the vote has the room; the lobby stops drawing and polling
let voting = false;
// Set once we're on our way out, so polling can't fire a second navigation
let leaving = false;

const loadingEl = document.getElementById("lobby-loading");
const emptyEl = document.getElementById("lobby-empty");
const roomEl = document.getElementById("room");
const roomTitleEl = document.getElementById("room-title");
const roomSeatsEl = document.getElementById("room-seats");
const startBtn = document.getElementById("start-vote");
const startNoteEl = document.getElementById("start-note");
const getRecsBtn = document.getElementById("get-recs");
const leaveBtn = document.getElementById("leave");
const copyMsgEl = document.getElementById("copy-msg");
const copyLabelEl = document.getElementById("copy-label");
const copyBtn = document.getElementById("copy-link");
const filtersLockEl = document.getElementById("filters-lock");
const filtersLockTextEl = document.getElementById("filters-lock-text");
const devPanelEl = document.getElementById("dev-panel");
const createBtn = document.getElementById("create-session");
const sessionCodeEl = document.getElementById("session-code");
const unavailableEl = document.getElementById("lobby-unavailable");
const unavailableNoteEl = document.getElementById("unavailable-note");
const ownersEl = document.getElementById("filter-owners");
const ownersValueEl = document.getElementById("filter-owners-value");
const includePicker = createTagPicker(document.getElementById("include-tags"), {
    inputId: "include-tags-input",
    onChange: (tags) => saveFilters({ includedTags: tags }),
});
const excludePicker = createTagPicker(document.getElementById("exclude-tags"), {
    inputId: "exclude-tags-input",
    onChange: (tags) => saveFilters({ excludedTags: tags }),
});
const filterNoteEl = document.getElementById("filter-note");
const budgetEl = document.getElementById("budget");
const budgetAmountEl = document.getElementById("budget-amount");
const budgetCaptionEl = document.getElementById("budget-caption");
const budgetFieldValueEl = document.getElementById("budget-field-value");
const budgetStopsEl = document.getElementById("budget-stops");
const readyBtn = document.getElementById("ready-btn");
const readyNoteEl = document.getElementById("ready-note");
// Keeps a poll from re-enabling the controls while a change is still saving
let savingFilters = false;

function resultsUrl(id) {
    return `results.html?session=${encodeURIComponent(id)}`;
}

function showUnavailable(reason) {
    stopPolling();
    loadingEl.hidden = true;
    emptyEl.hidden = true;
    roomEl.hidden = true;
    devPanelEl.hidden = true;
    unavailableNoteEl.textContent = reason;
    unavailableEl.hidden = false;
}

function render() {
    if (voting) return;
    // The host closing the lobby is what ends it for everyone, so whoever is
    // still sitting here gets taken to the results
    if (current.status === "complete" && !leaving) {
        leaving = true;
        stopPolling();
        window.location.href = resultsUrl(current.id);
        return;
    }
    // The vote has started (or is already on when the page opens): over to it
    if (vote && vote.phase !== "lobby" && !leaving) {
        enterVote();
        return;
    }

    const members = Array.isArray(current.members) ? current.members : [];
    const isHost = current.hostSteamId === mySteamId;

    loadingEl.hidden = true;
    emptyEl.hidden = true;
    roomEl.hidden = false;
    roomEl.classList.toggle("is-host", isHost);
    // Sized to the window and never scrolls
    document.body.classList.add("is-room");
    if (USE_MOCK) renderDevLinks(members);

    roomTitleEl.textContent = current.groupName || "Lobby";
    renderBudget(isHost);
    renderSeats(members);

    if (isHost) {
        sessionCodeEl.textContent = current.id;
        renderStart(members);
        renderFilters(isHost, members);
    }
}

// Everyone in, one seat each, plus a + for every seat still free
function renderSeats(members) {
    const capacity = current.capacity || SESSION_CAPACITY;
    // One column per seat, so the whole room always fits on one row
    roomSeatsEl.style.setProperty("--seats", String(capacity));
    roomSeatsEl.replaceChildren(
        ...members.map((m) =>
            buildSeat(m, {
                isHost: m.steamId === current.hostSteamId,
                isMe: m.steamId === mySteamId,
                // Green once they've set a price range and readied up
                lit: readyIds.has(m.steamId),
                labels: { on: "Ready", off: "Not ready yet" },
            })
        ),
        ...Array.from({ length: Math.max(0, capacity - members.length) }, buildOpenSeat)
    );
}

/* ---------- price range and ready up ---------- */

function renderBudget(isHost) {
    const myReady = Boolean(vote && vote.myReady);
    // Once ready, the slider shows what was sent rather than wherever it was left
    if (myReady && vote.myBudget !== undefined) {
        const stop = BUDGET_STOPS.indexOf(vote.myBudget);
        if (stop >= 0) budgetEl.value = String(stop);
    }
    budgetEl.disabled = myReady || starting;
    showBudget();
    roomEl.classList.toggle("is-ready", myReady);

    // The host has no ready button: starting the vote is their ready
    if (isHost) {
        readyNoteEl.textContent = "";
        return;
    }
    readyBtn.disabled = sendingReady;
    readyBtn.textContent = myReady ? "Change Price Range" : "Ready Up";
    readyBtn.classList.toggle("btn-primary", !myReady);
    readyBtn.classList.toggle("btn-hero", !myReady);
    readyBtn.classList.toggle("btn-unready", myReady);
    readyNoteEl.textContent = myReady
        ? "You're ready. The vote starts when the host kicks it off."
        : "";
}

/* ---------- host: start the vote ---------- */

function renderStart(members) {
    const others = members.filter((m) => m.steamId !== mySteamId);
    const readyOthers = others.filter((m) => readyIds.has(m.steamId));
    const notReady = others.filter((m) => !readyIds.has(m.steamId)).map((m) => m.displayName);
    const allDone = members.length > 0 && members.every((m) => m.surveyDone);

    // After a finished vote the next step is the results, not another vote
    getRecsBtn.hidden = !allDone;
    startBtn.hidden = allDone;
    // The vote needs two players, and the host is one of them
    startBtn.disabled = starting || readyOthers.length === 0;
    startBtn.textContent = starting ? "Starting..." : "Start the Group Vote";

    if (others.length === 0) {
        startNoteEl.textContent = "Waiting for your group to join.";
    } else if (readyOthers.length === 0) {
        startNoteEl.textContent = "Waiting for someone to ready up.";
    } else if (notReady.length > 0) {
        startNoteEl.textContent = `${notReady.join(", ")} ${notReady.length === 1 ? "isn't" : "aren't"} ready and will watch if you start now.`;
    } else {
        startNoteEl.textContent = "Everyone's ready.";
    }
}

// Readies the host at their chosen price range, then starts the vote for
// everyone who's ready and takes the host into it
async function startGroupVote() {
    if (starting || !vote) return;
    starting = true;
    render();
    try {
        if (!vote.myReady || vote.myBudget !== chosenBudget()) {
            vote = await setVoteReady(playSessionId, { ready: true, budget: chosenBudget() });
        }
        vote = await startVote(playSessionId);
        enterVote();
        return;
    } catch (err) {
        console.error("Could not start the vote:", err);
        startNoteEl.textContent = err.message;
    }
    starting = false;
    render();
}

/* ---------- the vote, in the same room ---------- */

const voteView = createVoteView({ seatsEl: roomSeatsEl, onLeave: leaveVote });

// Hands the room to the vote. If the lobby is on screen it goes smoothly: the
// settings, empty seats and anyone not playing fade out, then the vote fades
// in and the remaining seats slide from where they are into the vote's row.
// Opening the page mid-vote just shows the vote
async function enterVote() {
    if (voting) return;
    voting = true;
    stopPolling();
    const members = Array.isArray(current.members) ? current.members : [];

    let fromSeats = null;
    const onScreen = !roomEl.hidden;
    if (onScreen && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const playing = new Set(
            ((vote && vote.players) || []).filter((p) => p.participant).map((p) => p.steamId)
        );
        roomEl.classList.add("is-leaving");
        for (const seat of roomSeatsEl.querySelectorAll(".seat[data-steam-id]")) {
            if (playing.size > 0 && !playing.has(seat.dataset.steamId)) seat.classList.add("is-leaving");
        }
        await new Promise((resolve) => window.setTimeout(resolve, 220));
        fromSeats = captureSeats(roomSeatsEl);
    }

    loadingEl.hidden = true;
    emptyEl.hidden = true;
    roomEl.hidden = false;
    roomEl.classList.toggle("is-host", current.hostSteamId === mySteamId);
    document.body.classList.add("is-room");
    if (USE_MOCK) renderDevLinks(members);
    roomEl.classList.remove("is-leaving");
    roomEl.classList.add("is-voting");

    voteView.show({ sessionId: playSessionId, steamId: mySteamId, initialView: vote, fromSeats });
}

// The vote handed the room back (reset, or "Back to the lobby" when it's done)
function leaveVote() {
    voting = false;
    starting = false;
    roomEl.classList.remove("is-voting");
    refresh();
    startPolling();
}

function budgetParts(value) {
    if (value === null) return ["Any price", "price won't rule anything out"];
    if (value === 0) return ["Free", "free games only"];
    return [`$${value}`, "max per game"];
}

function budgetLabel(value) {
    if (value === null) return "Any price";
    if (value === 0) return "Free games only";
    return `Up to $${value} per game`;
}

function chosenBudget() {
    return BUDGET_STOPS[Number(budgetEl.value)];
}

function showBudget() {
    const stop = Number(budgetEl.value);
    const [amount, caption] = budgetParts(chosenBudget());
    budgetAmountEl.textContent = amount;
    budgetCaptionEl.textContent = caption;
    // The host's compact readout, beside the "Max per game" label
    budgetFieldValueEl.textContent = amount;
    budgetEl.setAttribute("aria-valuetext", budgetLabel(chosenBudget()));
    budgetEl.style.setProperty("--fill", `${(stop / (BUDGET_STOPS.length - 1)) * 100}%`);
    budgetStopsEl.querySelectorAll(".budget-stop").forEach((el, i) => {
        el.classList.toggle("is-active", i === stop);
    });
}

// Labels under the slider, one per stop. Clicking one jumps the slider there;
// keyboard users already have the slider itself
function buildBudgetStops() {
    budgetStopsEl.replaceChildren(
        ...BUDGET_STOPS.map((value, i) => {
            const el = document.createElement("span");
            el.className = "budget-stop";
            el.textContent = value === null ? "Any" : value === 0 ? "Free" : `$${value}`;
            el.addEventListener("click", () => {
                if (budgetEl.disabled) return;
                budgetEl.value = String(i);
                showBudget();
            });
            return el;
        })
    );
}

async function toggleReady() {
    if (sendingReady || !vote) return;
    sendingReady = true;
    readyBtn.disabled = true;
    try {
        vote = await setVoteReady(playSessionId, { ready: !vote.myReady, budget: chosenBudget() });
        readyIds = readyFrom(vote);
    } catch (err) {
        console.error("Could not update ready:", err);
        readyNoteEl.textContent = err.message;
    }
    sendingReady = false;
    render();
}

function currentFilters() {
    return { ...DEFAULT_FILTERS, ...current.filters };
}

// The slider is "how many must own it" (0 = doesn't matter), the stored rule is
// "how many may have to buy it", so these two convert between them
function ownersFromFilters(filters, memberCount) {
    if (filters.maxBuyers === null || filters.maxBuyers === undefined) return 0;
    return Math.max(0, memberCount - filters.maxBuyers);
}

function ownersLabel(owners, memberCount) {
    if (owners === 0) return "Doesn't matter";
    if (owners >= memberCount) return "Everyone owns it";
    return `At least ${owners} of ${memberCount} own it`;
}

// Lights the slider's track up to the thumb (see .lobby-range)
function fillOwners() {
    const max = Number(ownersEl.max) || 1;
    ownersEl.style.setProperty("--fill", `${(Number(ownersEl.value) / max) * 100}%`);
}

function renderFilters(isHost, members) {
    const filters = currentFilters();
    // The bracket is built from the games these settings allow, so they lock
    // once the vote starts
    const locked =
        current.status === "voting" || starting || members.some((m) => m.surveyDone);
    const disabled = !isHost || locked || savingFilters;

    ownersEl.max = String(members.length);
    // Leave the slider alone while the host is mid-drag, or a poll snaps it back
    if (document.activeElement !== ownersEl) {
        ownersEl.value = String(ownersFromFilters(filters, members.length));
    }
    ownersEl.disabled = disabled;
    const owners = Number(ownersEl.value);
    ownersValueEl.textContent = ownersLabel(owners, members.length);
    ownersEl.setAttribute("aria-valuetext", ownersLabel(owners, members.length));
    fillOwners();

    // A tag can only sit on one side, so each picker hides what the other holds.
    // The pickers skip savingFilters so the host can add several tags in a row
    // without the search box losing focus between saves
    const included = filters.includedTags || [];
    const excluded = filters.excludedTags || [];
    includePicker.setSelected(included, excluded);
    excludePicker.setSelected(excluded, included);
    includePicker.setDisabled(!isHost || locked);
    excludePicker.setDisabled(!isHost || locked);

    filtersLockEl.hidden = isHost && !locked;
    filtersLockTextEl.textContent = locked ? "Locked" : "Host only";

    if (!isHost) {
        filterNoteEl.textContent = "Set by the host. Your own budget is asked when you join the vote.";
    } else if (locked) {
        filterNoteEl.textContent = "Locked once the group vote starts.";
    } else {
        filterNoteEl.textContent = "Applies to the whole group.";
    }
}

async function saveFilters(changes) {
    const filters = { ...currentFilters(), ...changes };
    // Applied locally first, so the render below (or a poll mid-save) shows the
    // change instead of snapping back to the old settings
    current = { ...current, filters };
    savingFilters = true;
    render();
    try {
        current = await setSessionFilters(current.id, filters);
    } catch (err) {
        console.error("Could not save the session settings:", err);
    }
    savingFilters = false;
    render();
}

// Who's readied up lives with the vote rather than the session, so the vote
// is fetched alongside it on every refresh
async function loadVote() {
    try {
        vote = await getVote(playSessionId);
        readyIds = readyFrom(vote);
    } catch (err) {
        console.error("Could not load the vote:", err);
    }
}

function readyFrom(view) {
    return new Set((view.players || []).filter((p) => p.ready).map((p) => p.steamId));
}

async function refresh() {
    try {
        current = await getPlaySession(playSessionId);
        await loadVote();
        // A ready press in flight already drew its own state; don't flash it back
        if (!sendingReady) render();
    } catch (err) {
        console.error("Could not refresh the play session:", err);
    }
}

function startPolling() {
    if (pollTimer !== null) return;
    pollTimer = window.setInterval(refresh, POLL_MS);
}

function stopPolling() {
    if (pollTimer === null) return;
    window.clearInterval(pollTimer);
    pollTimer = null;
}

async function copyLink() {
    const link = inviteUrl(playSessionId);
    try {
        await navigator.clipboard.writeText(link);
        // The button itself says so; the status line is there for screen readers
        copyMsgEl.hidden = false;
        copyLabelEl.textContent = "Copied!";
        copyBtn.classList.add("is-copied");
        window.setTimeout(() => {
            copyMsgEl.hidden = true;
            copyLabelEl.textContent = "Copy Invite Link";
            copyBtn.classList.remove("is-copied");
        }, 2000);
    } catch (err) {
        // Clipboard needs a secure context, so fall back to showing the URL
        console.error("Clipboard write failed:", err);
        window.prompt("Copy this link:", link);
    }
}

/* ---------- dev: see the lobby as someone else ---------- */

// A tab per other member, each playing as them via ?as=. Lets the host check
// what a guest sees, and a guest tab get back to the host's view
function renderDevLinks(members) {
    const links = document.getElementById("dev-open-as");
    links.replaceChildren(
        ...members
            .filter((m) => m.steamId !== mySteamId)
            .map((m) => {
                const a = document.createElement("a");
                a.className = "btn btn-sm btn-muted";
                a.href = asUrl(m.steamId);
                a.target = "_blank";
                a.textContent = `Open as ${m.displayName}`;
                return a;
            })
    );
    document.getElementById("dev-join-as").disabled = Boolean(joinBlockedReason(current, null));
}

function asUrl(steamId) {
    return `groups.html?session=${encodeURIComponent(playSessionId)}&as=${encodeURIComponent(steamId)}`;
}

async function startSession() {
    createBtn.disabled = true;
    try {
        const created = await createPlaySession();
        window.location.href = `groups.html?session=${encodeURIComponent(created.id)}`;
    } catch (err) {
        console.error("Could not start a session:", err);
        createBtn.disabled = false;
    }
}

async function leaveSession() {
    const isHost = current && current.hostSteamId === mySteamId;
    const message = isHost
        ? "End this session for everyone?"
        : "Leave this session?";
    if (!window.confirm(message)) return;

    stopPolling();
    try {
        await leavePlaySession(playSessionId);
    } catch (err) {
        console.error("Could not leave the session:", err);
    }
    window.location.href = "index.html";
}

// Only reachable once everyone has voted (the button is hidden until then)
async function goToRecommendations() {
    leaving = true;
    stopPolling();

    // Closing it is what pulls the rest of the group through to the results
    if (current.hostSteamId === mySteamId) {
        try {
            await closePlaySession(current.id);
        } catch (err) {
            console.error("Could not close the session:", err);
        }
    }

    window.location.href = resultsUrl(current.id);
}

document.addEventListener("visibilitychange", () => {
    if (voting) return;
    if (document.hidden) {
        stopPolling();
    } else if (playSessionId) {
        refresh();
        startPolling();
    }
});

document.addEventListener("DOMContentLoaded", async () => {
    if (!signedIn) return;
    renderHeaderAccount();
    renderSidebar();

    createBtn.addEventListener("click", startSession);

    copyBtn.addEventListener("click", copyLink);
    getRecsBtn.addEventListener("click", goToRecommendations);
    leaveBtn.addEventListener("click", leaveSession);
    startBtn.addEventListener("click", startGroupVote);

    budgetEl.max = String(BUDGET_STOPS.length - 1);
    budgetEl.value = String(DEFAULT_STOP);
    budgetEl.addEventListener("input", showBudget);
    buildBudgetStops();
    showBudget();
    readyBtn.addEventListener("click", toggleReady);

    // input updates the label while dragging; change saves once it's let go
    ownersEl.addEventListener("input", () => {
        const label = ownersLabel(Number(ownersEl.value), Number(ownersEl.max));
        ownersValueEl.textContent = label;
        ownersEl.setAttribute("aria-valuetext", label);
        fillOwners();
    });
    ownersEl.addEventListener("change", () => {
        const owners = Number(ownersEl.value);
        const memberCount = Number(ownersEl.max);
        saveFilters({ maxBuyers: owners === 0 ? null : memberCount - owners });
    });


    if (USE_MOCK) {
        devPanelEl.hidden = false;
        // Stands in for someone opening the invite link
        document.getElementById("dev-add-player").addEventListener("click", async () => {
            if (!playSessionId) return;
            const added = await devAddMockPlayer(playSessionId);
            if (!added) window.alert("No more test players can join this session.");
            await refresh();
        });
        document.getElementById("dev-toggle").addEventListener("click", async () => {
            devToggleAllSurveysDone();
            await refresh();
        });
        // Stands in for someone new opening the invite link: the new tab isn't a
        // member yet, so it joins on load exactly like a real invitee would
        document.getElementById("dev-join-as").addEventListener("click", async () => {
            if (!playSessionId) return;
            const guest = await devNextGuest(playSessionId);
            if (!guest) {
                window.alert("No more test players can join this session.");
                return;
            }
            window.open(asUrl(guest.steamId), "_blank");
        });
        // Stands in for the host closing the lobby from another browser
        document.getElementById("dev-close").addEventListener("click", async () => {
            if (!playSessionId) return;
            await closePlaySession(playSessionId);
            await refresh();
        });
        // Bots stand in for anyone without a tab open: they ready up and vote
        const botsBtn = document.getElementById("dev-bots");
        botsBtn.textContent = `Bots: ${devBotsOn() ? "on" : "off"}`;
        botsBtn.addEventListener("click", () => {
            devSetBots(!devBotsOn());
            botsBtn.textContent = `Bots: ${devBotsOn() ? "on" : "off"}`;
        });
        // Throws the vote away and brings everyone back to the lobby
        document.getElementById("dev-reset").addEventListener("click", async () => {
            if (!playSessionId) return;
            await resetVote(playSessionId);
            if (voting) {
                voteView.stop();
                leaveVote();
            } else {
                await refresh();
            }
        });
    }

    if (!playSessionId) {
        loadingEl.hidden = true;
        emptyEl.hidden = false;
        devPanelEl.hidden = true;
        return;
    }

    try {
        const auth = await getAuthSession();
        mySteamId = auth.steamId;

        current = await getPlaySession(playSessionId);

        const blocked = joinBlockedReason(current, mySteamId);
        if (blocked) {
            showUnavailable(blocked);
            return;
        }

        const alreadyIn = current.members.some((m) => m.steamId === mySteamId);
        if (!alreadyIn) {
            current = await joinPlaySession(playSessionId);
        }

        try {
            const { tags } = await getTagOptions(playSessionId);
            includePicker.setOptions(tags || []);
            excludePicker.setOptions(tags || []);
        } catch (err) {
            console.error("Could not load the genre list:", err);
        }

        await loadVote();
        render();
        startPolling();
    } catch (err) {
        console.error("Could not load the play session:", err);
        loadingEl.textContent = "Could not load that session.";
    }
});
