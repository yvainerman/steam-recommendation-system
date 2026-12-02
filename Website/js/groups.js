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
  DEFAULT_FILTERS,
  devToggleAllSurveysDone,
  devAddMockPlayer,
  inviteUrl,
  joinBlockedReason,
} from "./api.js";
import { getDisplayName } from "./auth.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";
import { createTagPicker } from "./tag-picker.js";

// The host's page for a session: the invite link, who has joined, and the
// group-wide settings. Invited players land on survey.html instead, but can
// come back here from there. Nothing below runs while signed out, so nobody
// is joined to a session before they've signed in
const signedIn = requireLogin();

const POLL_MS = 5000;

const STATUS_TEXT = {
  waiting_for_surveys: "Waiting for everyone to join the group vote",
  voting: "The group vote is on",
  ready: "Everyone has voted - ready for recommendations",
  scoring: "Scoring games for your group",
  complete: "Recommendations are ready",
};

let playSessionId = new URLSearchParams(window.location.search).get("session");
let mySteamId = null;
let current = null;
let pollTimer = null;
// Set once we're on our way out, so polling can't fire a second navigation
let leaving = false;

const loadingEl = document.getElementById("lobby-loading");
const emptyEl = document.getElementById("lobby-empty");
const lobbyEl = document.getElementById("lobby");
const titleEl = document.getElementById("lobby-title");
const statusEl = document.getElementById("lobby-status");
const memberListEl = document.getElementById("member-list");
const takeSurveyEl = document.getElementById("take-survey");
const getRecsBtn = document.getElementById("get-recs");
const leaveBtn = document.getElementById("leave");
const gateNoteEl = document.getElementById("gate-note");
const copyMsgEl = document.getElementById("copy-msg");
const devPanelEl = document.getElementById("dev-panel");
const createBtn = document.getElementById("create-session");
const inviteUrlEl = document.getElementById("invite-url");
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
// Keeps a poll from re-enabling the controls while a change is still saving
let savingFilters = false;

function resultsUrl(id) {
  return `results.html?session=${encodeURIComponent(id)}`;
}

function showUnavailable(reason) {
  stopPolling();
  loadingEl.hidden = true;
  emptyEl.hidden = true;
  lobbyEl.hidden = true;
  devPanelEl.hidden = true;
  unavailableNoteEl.textContent = reason;
  unavailableEl.hidden = false;
}

function buildMember(member, hostSteamId) {
  const li = document.createElement("li");
  li.className = "member";

  const avatar = document.createElement("img");
  avatar.className = "member-avatar";
  avatar.src = member.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });

  const name = document.createElement("span");
  name.className = "member-name";
  // Show the name typed at sign-in for yourself, so the lobby matches the header.
  name.textContent =
    member.steamId === mySteamId
      ? getDisplayName() || member.displayName
      : member.displayName || member.steamId;

  li.append(avatar, name);

  if (member.steamId === hostSteamId) {
    const badge = document.createElement("span");
    badge.className = "member-badge";
    badge.textContent = "HOST";
    li.append(badge);
  }

  const status = document.createElement("span");
  status.className = member.surveyDone
    ? "member-status is-done"
    : "member-status is-waiting";
  status.textContent = member.surveyDone ? "Voted" : "Waiting";
  li.append(status);

  return li;
}

function render() {
  // The host closing the lobby is what ends it for everyone, so whoever is
  // still sitting here gets taken to the results
  if (current.status === "complete" && !leaving) {
    leaving = true;
    stopPolling();
    window.location.href = resultsUrl(current.id);
    return;
  }

  const members = Array.isArray(current.members) ? current.members : [];
  const isHost = current.hostSteamId === mySteamId;
  const me = members.find((m) => m.steamId === mySteamId);
  const allDone = members.length > 0 && members.every((m) => m.surveyDone);
  const waiting = members.filter((m) => !m.surveyDone).length;

  loadingEl.hidden = true;
  emptyEl.hidden = true;
  lobbyEl.hidden = false;

  titleEl.textContent = current.groupName || "Group session";
  statusEl.textContent = STATUS_TEXT[current.status] || current.status || "";
  document.getElementById("lobby-id").textContent = `Session ${current.id}`;

  memberListEl.replaceChildren(
    ...members.map((m) => buildMember(m, current.hostSteamId))
  );

  inviteUrlEl.value = inviteUrl(current.id);
  takeSurveyEl.href = `survey.html?session=${encodeURIComponent(current.id)}`;
  takeSurveyEl.hidden = Boolean(me && me.surveyDone);

  getRecsBtn.disabled = !allDone && !isHost;
  getRecsBtn.textContent = allDone
    ? "Get recommendations"
    : "Get recommendations anyway";

  leaveBtn.textContent = isHost ? "End session" : "Leave session";

  if (allDone) {
    gateNoteEl.textContent = "";
  } else if (isHost) {
    gateNoteEl.textContent = `${waiting} haven't voted yet. You can go ahead anyway as the host.`;
  } else {
    gateNoteEl.textContent = `${waiting} haven't voted yet.`;
  }

  renderFilters(isHost, members);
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

function renderFilters(isHost, members) {
  const filters = currentFilters();
  // The bracket is built from the games these settings allow, so they lock
  // once the vote starts
  const locked = current.status === "voting" || members.some((m) => m.surveyDone);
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

  // A tag can only sit on one side, so each picker hides what the other holds.
  // The pickers skip savingFilters so the host can add several tags in a row
  // without the search box losing focus between saves
  const included = filters.includedTags || [];
  const excluded = filters.excludedTags || [];
  includePicker.setSelected(included, excluded);
  excludePicker.setSelected(excluded, included);
  includePicker.setDisabled(!isHost || locked);
  excludePicker.setDisabled(!isHost || locked);

  if (!isHost) {
    filterNoteEl.textContent = "Set by the host. Your own budget is asked when you join the vote.";
  } else if (locked) {
    filterNoteEl.textContent = "Locked once the group vote starts.";
  } else {
    filterNoteEl.textContent = "Applies to the whole group. Each player sets their own budget when they join the vote.";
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

async function refresh() {
  try {
    current = await getPlaySession(playSessionId);
    render();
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
    copyMsgEl.hidden = false;
    window.setTimeout(() => {
      copyMsgEl.hidden = true;
    }, 2000);
  } catch (err) {
    // Clipboard needs a secure context, so fall back to showing the URL
    console.error("Clipboard write failed:", err);
    window.prompt("Copy this link:", link);
  }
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

async function goToRecommendations() {
  const members = Array.isArray(current.members) ? current.members : [];
  const allDone = members.length > 0 && members.every((m) => m.surveyDone);

  if (!allDone && !window.confirm(
    "Not everyone has finished their survey. Get recommendations anyway?"
  )) {
    return;
  }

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

  document.getElementById("copy-link").addEventListener("click", copyLink);
  getRecsBtn.addEventListener("click", goToRecommendations);
  leaveBtn.addEventListener("click", leaveSession);

  // input updates the label while dragging; change saves once it's let go
  ownersEl.addEventListener("input", () => {
    const label = ownersLabel(Number(ownersEl.value), Number(ownersEl.max));
    ownersValueEl.textContent = label;
    ownersEl.setAttribute("aria-valuetext", label);
  });
  ownersEl.addEventListener("change", () => {
    const owners = Number(ownersEl.value);
    const memberCount = Number(ownersEl.max);
    saveFilters({ maxBuyers: owners === 0 ? null : memberCount - owners });
  });

  // Clicking the field selects the whole link, ready to copy by hand
  inviteUrlEl.addEventListener("focus", () => inviteUrlEl.select());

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
    // Stands in for the host closing the lobby from another browser
    document.getElementById("dev-close").addEventListener("click", async () => {
      if (!playSessionId) return;
      await closePlaySession(playSessionId);
      await refresh();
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

    render();
    startPolling();
  } catch (err) {
    console.error("Could not load the play session:", err);
    loadingEl.textContent = "Could not load that session.";
  }
});
