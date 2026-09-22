import {
  USE_MOCK,
  getAuthSession,
  getUser,
  getPlaySession,
  createPlaySession,
  joinPlaySession,
  leavePlaySession,
  devToggleAllSurveysDone,
} from "./api.js";
import { isLoggedIn, setReturnTo, getDisplayName } from "./auth.js";
import { renderHeaderAccount } from "./header.js";

// An invite link opened while logged out should come back here after sign-in
if (!isLoggedIn()) {
  setReturnTo(window.location.pathname + window.location.search);
  window.location.replace("index.html");
}

const POLL_MS = 5000;

const STATUS_TEXT = {
  waiting_for_surveys: "Waiting for everyone to finish the survey",
  ready: "Everyone is done - ready for recommendations",
  scoring: "Scoring games for your group",
  complete: "Recommendations are ready",
};

let playSessionId = new URLSearchParams(window.location.search).get("session");
let mySteamId = null;
let current = null;
let pollTimer = null;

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
const friendPickerEl = document.getElementById("friend-picker");
const createBtn = document.getElementById("create-session");

function selectedFriendIds() {
  return [...friendPickerEl.querySelectorAll("input:checked")].map(
    (input) => input.value
  );
}

function buildFriendChoice(friend) {
  const li = document.createElement("li");
  li.className = "friend-choice";

  const label = document.createElement("label");
  label.className = "friend-label";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.value = friend.steamId;
  input.addEventListener("change", () => {
    createBtn.disabled = selectedFriendIds().length === 0;
  });

  const avatar = document.createElement("img");
  avatar.className = "member-avatar";
  avatar.src = friend.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";

  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = friend.displayName || friend.steamId;

  label.append(input, avatar, name);
  li.append(label);

  if (friend.profileVisibility === "private") {
    const chip = document.createElement("span");
    chip.className = "chip";
    // Worth surfacing: a private profile means we can't read their library.
    chip.textContent = "private profile";
    li.append(chip);
  }

  return li;
}

async function showFriendPicker() {
  loadingEl.hidden = true;
  emptyEl.hidden = false;

  try {
    const user = await getUser();
    const friends = Array.isArray(user.friends) ? user.friends : [];
    friendPickerEl.replaceChildren(...friends.map(buildFriendChoice));
    if (friends.length === 0) {
      document.getElementById("picker-note").textContent =
        "No friends found on your account.";
    }
  } catch (err) {
    console.error("Could not load your friends:", err);
    document.getElementById("picker-note").textContent =
      "Could not load your friends list.";
  }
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
  status.className = "member-status";
  status.textContent = member.surveyDone ? "✅ done" : "⏳ waiting";
  li.append(status);

  return li;
}

function render() {
  const members = Array.isArray(current.members) ? current.members : [];
  const isHost = current.hostSteamId === mySteamId;
  const me = members.find((m) => m.steamId === mySteamId);
  const allDone = members.length > 0 && members.every((m) => m.surveyDone);
  const waiting = members.filter((m) => !m.surveyDone).length;

  loadingEl.hidden = true;
  emptyEl.hidden = true;
  lobbyEl.hidden = false;

  titleEl.textContent = `Group session ${current.id}`;
  statusEl.textContent = STATUS_TEXT[current.status] || current.status || "";

  memberListEl.replaceChildren(
    ...members.map((m) => buildMember(m, current.hostSteamId))
  );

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
    gateNoteEl.textContent = `${waiting} still finishing their survey. You can go ahead anyway as the host.`;
  } else {
    gateNoteEl.textContent = `${waiting} still finishing their survey.`;
  }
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
  try {
    await navigator.clipboard.writeText(window.location.href);
    copyMsgEl.hidden = false;
    window.setTimeout(() => {
      copyMsgEl.hidden = true;
    }, 2000);
  } catch (err) {
    // Clipboard needs a secure context, so fall back to showing the URL
    console.error("Clipboard write failed:", err);
    window.prompt("Copy this link:", window.location.href);
  }
}

async function startSession() {
  const invited = selectedFriendIds();
  if (invited.length === 0) return;

  createBtn.disabled = true;
  try {
    const created = await createPlaySession(invited);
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
  window.location.href = "dashboard.html";
}

function goToRecommendations() {
  const members = Array.isArray(current.members) ? current.members : [];
  const allDone = members.length > 0 && members.every((m) => m.surveyDone);

  if (!allDone && !window.confirm(
    "Not everyone has finished their survey. Get recommendations anyway?"
  )) {
    return;
  }
  window.location.href = `games.html?session=${encodeURIComponent(current.id)}`;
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
  renderHeaderAccount();

  createBtn.addEventListener("click", startSession);
  document.getElementById("copy-link").addEventListener("click", copyLink);
  getRecsBtn.addEventListener("click", goToRecommendations);
  leaveBtn.addEventListener("click", leaveSession);

  if (USE_MOCK) {
    devPanelEl.hidden = false;
    document.getElementById("dev-toggle").addEventListener("click", async () => {
      devToggleAllSurveysDone();
      await refresh();
    });
  }

  if (!playSessionId) {
    await showFriendPicker();
    return;
  }

  try {
    const auth = await getAuthSession();
    mySteamId = auth.steamId;

    current = await getPlaySession(playSessionId);
    const alreadyIn = current.members.some((m) => m.steamId === mySteamId);
    if (!alreadyIn) {
      current = await joinPlaySession(playSessionId);
    }

    render();
    startPolling();
  } catch (err) {
    console.error("Could not load the play session:", err);
    loadingEl.textContent = "Could not load that session.";
  }
});
