import {
  USE_MOCK,
  SESSION_CAPACITY,
  createGroup,
  deleteGroup,
  getAuthSession,
  getGroupHistory,
  getGroups,
  getUser,
  renameGroup,
  setGroupMembers,
  getPlaySession,
  createPlaySession,
  joinPlaySession,
  leavePlaySession,
  closePlaySession,
  setSessionFilters,
  getTagOptions,
  DEFAULT_FILTERS,
  devToggleAllSurveysDone,
} from "./api.js";
import { getDisplayName } from "./auth.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { steamHeaderArt } from "./art.js";
import { renderSidebar } from "./sidebar.js";
import { createTagPicker } from "./tag-picker.js";

// An invite link opened while logged out comes back here after sign-in
requireLogin();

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
const friendPickerEl = document.getElementById("friend-picker");
const createBtn = document.getElementById("create-session");
const unavailableEl = document.getElementById("lobby-unavailable");
// Set when a saved group seeds the picker, so the session can carry its name
let pickedGroup = null;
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

// Why an invite link won't let this user in, or null if it will. Someone
// already in the session always gets back in, full or not
function blockedReason(session) {
  const members = Array.isArray(session.members) ? session.members : [];
  if (members.some((m) => m.steamId === mySteamId)) return null;
  if (session.status === "closed" || session.status === "complete") {
    return "This session has already finished.";
  }
  if (members.length >= (session.capacity || SESSION_CAPACITY)) {
    return `This session is full (${members.length} of ${session.capacity || SESSION_CAPACITY} players).`;
  }
  return null;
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
    pickedGroup = null;
    for (const card of document.querySelectorAll(".group-pick-main")) {
      card.classList.remove("is-picked");
      card.setAttribute("aria-pressed", "false");
    }
  });

  const avatar = document.createElement("img");
  avatar.className = "member-avatar";
  avatar.src = friend.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });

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

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// Checking a group's members is the point of this card: it seeds the picker
// below so a regular group can be re-invited without hunting through friends
function selectMembers(steamIds) {
  const wanted = new Set(steamIds);
  for (const input of friendPickerEl.querySelectorAll("input")) {
    input.checked = wanted.has(input.value);
  }
  createBtn.disabled = selectedFriendIds().length === 0;
}

function groupSummary(group) {
  const count = (group.members || []).length;
  const players = `${count} ${count === 1 ? "player" : "players"}`;
  if (!group.lastPlayedAt) return `${players} - not played yet`;
  return `${players} - last played ${formatDate(group.lastPlayedAt)}`;
}

function buildGroupPick(group, onPick) {
  const li = document.createElement("li");

  const wrap = document.createElement("div");
  wrap.className = "group-pick";

  // The card itself selects; the gear edits. Separate buttons because one
  // can't be nested inside the other
  const card = document.createElement("button");
  card.type = "button";
  card.className = "group-pick-main";
  card.setAttribute("aria-pressed", "false");

  const name = document.createElement("span");
  name.className = "group-pick-name";
  name.textContent = group.name || "Unnamed group";

  const meta = document.createElement("span");
  meta.className = "group-pick-meta";
  meta.textContent = groupSummary(group);

  card.append(name, meta);

  const members = Array.isArray(group.members) ? group.members : [];
  if (members.length > 0) {
    const faces = document.createElement("span");
    faces.className = "group-faces";

    const SHOWN = 5;
    for (const member of members.slice(0, SHOWN)) {
      const avatar = document.createElement("img");
      avatar.className = "group-face";
      avatar.src = member.avatarUrl || "assets/avatar-placeholder.svg";
      avatar.alt = "";
      avatar.title = member.displayName;
      avatar.addEventListener("error", () => {
        avatar.src = "assets/avatar-placeholder.svg";
      });
      faces.append(avatar);
    }

    if (members.length > SHOWN) {
      const more = document.createElement("span");
      more.className = "group-face-more";
      more.textContent = `+${members.length - SHOWN}`;
      faces.append(more);
    }

    card.append(faces);
  }

  card.addEventListener("click", () => onPick(card, members, group));

  const manage = document.createElement("button");
  manage.type = "button";
  manage.className = "group-pick-edit";
  manage.title = `Manage ${group.name || "group"}`;
  manage.setAttribute("aria-label", `Manage ${group.name || "group"}`);
  manage.textContent = "⚙";
  manage.addEventListener("click", () => openGroupModal(group));

  wrap.append(card, manage);
  li.append(wrap);
  return li;
}

// Saved groups, newest activity first
async function renderYourGroups() {
  const list = document.getElementById("your-groups");

  let groups = [];
  try {
    const data = await getGroups();
    groups = Array.isArray(data.groups) ? data.groups : [];
  } catch (err) {
    console.error("Could not load your groups:", err);
    return;
  }

  const empty = document.getElementById("your-groups-empty");
  empty.hidden = groups.length > 0;

  if (groups.length === 0) {
    list.replaceChildren();
    return;
  }

  function onPick(card, members, group) {
    const picked = card.getAttribute("aria-pressed") === "true";

    // One group at a time, so picking a second replaces the first
    for (const other of list.querySelectorAll(".group-pick-main")) {
      other.classList.remove("is-picked");
      other.setAttribute("aria-pressed", "false");
    }

    if (picked) {
      pickedGroup = null;
      selectMembers([]);
      return;
    }

    card.classList.add("is-picked");
    card.setAttribute("aria-pressed", "true");
    pickedGroup = { id: group.id, name: group.name };
    // Whoever hosted is the account itself, so only the others go in the picker
    selectMembers(
      members.map((m) => m.steamId).filter((id) => id !== mySteamId)
    );
  }

  list.replaceChildren(
    ...groups
      .sort((a, b) => (b.lastPlayedAt || "").localeCompare(a.lastPlayedAt || ""))
      .map((group) => buildGroupPick(group, onPick))
  );
}


/* ---------- managing a group ---------- */

// The dialog edits a working copy, so Cancel really does discard everything
let editing = null;

const groupModal = document.getElementById("group-modal");
const groupNameEl = document.getElementById("group-name");
const groupStatsEl = document.getElementById("group-stats");
const groupMembersEl = document.getElementById("group-members");
const groupAddRow = document.getElementById("group-add-row");
const groupAddInput = document.getElementById("group-add-input");
const groupAddNote = document.getElementById("group-add-note");
const friendOptions = document.getElementById("friend-options");
const groupHistoryEl = document.getElementById("group-history");
const groupHistoryBlock = document.getElementById("group-history-block");
const groupErrorEl = document.getElementById("group-error");
const groupDeleteBtn = document.getElementById("group-delete");

function avatarFor(person) {
  const avatar = document.createElement("img");
  avatar.className = "member-avatar";
  avatar.src = person.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });
  return avatar;
}

function memberRow(person, action, label, className) {
  const li = document.createElement("li");
  li.className = "member-edit";

  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = person.displayName || person.steamId;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `member-edit-btn ${className}`;
  btn.textContent = label;
  btn.setAttribute(
    "aria-label",
    `${className === "is-add" ? "Add" : "Remove"} ${person.displayName || person.steamId}`
  );
  btn.addEventListener("click", () => action(person));

  li.append(avatarFor(person), name, btn);
  return li;
}

// The owner stays put: removing yourself from your own group is really a delete
function ownerRow(person) {
  const li = document.createElement("li");
  li.className = "member-edit";

  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = person.displayName || person.steamId;

  const badge = document.createElement("span");
  badge.className = "member-badge";
  badge.textContent = "YOU";

  li.append(avatarFor(person), name, badge);
  return li;
}

function renderGroupEditor() {
  const mine = new Set(editing.members.map((m) => m.steamId));

  groupMembersEl.replaceChildren(
    ...editing.members.map((person) =>
      person.steamId === editing.ownerSteamId
        ? ownerRow(person)
        : memberRow(person, removeMember, "\u00d7", "is-remove")
    )
  );

  // Whoever is left is what the field will autofill from
  const candidates = editing.roster.filter((p) => !mine.has(p.steamId));
  friendOptions.replaceChildren(
    ...candidates.map((person) => {
      const option = document.createElement("option");
      option.value = person.displayName || person.steamId;
      return option;
    })
  );

  document.getElementById("group-add-toggle").disabled = candidates.length === 0;
}

function showAddNote(message) {
  groupAddNote.textContent = message;
  groupAddNote.hidden = !message;
}

function closeAddFriend() {
  groupAddRow.hidden = true;
  groupAddInput.value = "";
  showAddNote("");
}

// Matches what was typed against the friends not already in the group
function addTypedFriend() {
  const typed = groupAddInput.value.trim().toLowerCase();
  if (!typed) {
    showAddNote("Type a friend's name.");
    return;
  }

  const mine = new Set(editing.members.map((m) => m.steamId));
  const match = editing.roster.find(
    (person) =>
      !mine.has(person.steamId) &&
      (person.displayName || "").toLowerCase() === typed
  );

  if (!match) {
    const already = editing.roster.find(
      (person) => (person.displayName || "").toLowerCase() === typed
    );
    showAddNote(
      already ? `${already.displayName} is already in this group.` : "No friend by that name."
    );
    return;
  }

  addMember(match);
  // Straight back to an empty field, ready for the next name
  groupAddInput.value = "";
  showAddNote("");
  groupAddInput.focus();
}

function addMember(person) {
  editing.members = [...editing.members, person];
  renderGroupEditor();
}

function removeMember(person) {
  editing.members = editing.members.filter((m) => m.steamId !== person.steamId);
  renderGroupEditor();
}

function showGroupError(message) {
  groupErrorEl.textContent = message;
  groupErrorEl.hidden = !message;
}

function emptyHistoryRow() {
  const li = document.createElement("li");
  li.className = "history-empty";
  li.textContent = "No games played with this group yet.";
  return li;
}

function historyRow(session) {
  const li = document.createElement("li");
  li.className = "history-row";

  if (session.topPick) {
    const art = document.createElement("img");
    art.className = "history-art";
    art.src = steamHeaderArt(session.topPick.appId);
    art.alt = "";
    art.loading = "lazy";
    art.addEventListener("error", () => {
      art.src = "assets/game-placeholder.svg";
    });
    li.append(art);
  }

  const left = document.createElement("div");
  left.className = "history-body";

  const game = document.createElement("div");
  game.className = "history-game";
  game.textContent = session.topPick ? session.topPick.name : "No pick recorded";

  const when = document.createElement("div");
  when.className = "history-meta";
  when.textContent = `${formatDate(session.playedAt)} - ${session.memberCount} players`;

  left.append(game, when);
  li.append(left);

  if (session.topPick) {
    const score = document.createElement("span");
    score.className = "match";
    score.textContent = `${session.topPick.matchScore}%`;
    li.append(score);
  }

  return li;
}

async function renderGroupHistory(groupId) {
  // A group being created has nothing to show yet
  if (!groupId) {
    groupHistoryBlock.hidden = true;
    return;
  }

  try {
    const { sessions } = await getGroupHistory(groupId);
    groupHistoryEl.replaceChildren(
      ...(sessions && sessions.length > 0
        ? sessions.map(historyRow)
        : [emptyHistoryRow()])
    );
    groupHistoryBlock.hidden = false;
  } catch (err) {
    console.error("Could not load the group history:", err);
    groupHistoryBlock.hidden = true;
  }
}

// Called with a group to edit it, or with nothing to create one
async function openGroupModal(group) {
  const creating = !group;

  let me = null;
  let roster = [];
  try {
    const user = await getUser();
    me = {
      steamId: user.steamId,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    };
    roster = (user.friends || []).map((f) => ({
      steamId: f.steamId,
      displayName: f.displayName,
      avatarUrl: f.avatarUrl,
    }));
  } catch (err) {
    console.error("Could not load your friends:", err);
  }

  editing = {
    id: creating ? null : group.id,
    ownerSteamId: creating ? me && me.steamId : group.ownerSteamId,
    members: creating ? [me].filter(Boolean) : [...(group.members || [])],
    roster,
  };

  document.getElementById("group-modal-title").textContent = creating
    ? "New group"
    : "Manage group";
  groupNameEl.value = creating ? "" : group.name || "";
  groupNameEl.placeholder = creating ? "Friday night crew" : "";

  groupStatsEl.textContent = creating
    ? "Pick a name and who is in it. Both can change later."
    : `Played ${group.timesPlayed} ${group.timesPlayed === 1 ? "time" : "times"}` +
      (group.lastPick ? ` - last pick ${group.lastPick.name}` : "");

  groupDeleteBtn.hidden = creating;
  closeAddFriend();
  showGroupError("");
  renderGroupEditor();
  await renderGroupHistory(editing.id);

  groupModal.showModal();
  groupNameEl.focus();
}

async function saveGroup() {
  const name = groupNameEl.value.trim();
  if (!name) {
    showGroupError("Give the group a name.");
    groupNameEl.focus();
    return;
  }
  // A group of one is just you, and no session can be built from that
  if (editing.members.length < 2) {
    showGroupError("A group needs at least one other person.");
    return;
  }

  const memberIds = editing.members.map((m) => m.steamId);

  try {
    if (editing.id) {
      await renameGroup(editing.id, name);
      await setGroupMembers(editing.id, memberIds);
    } else {
      await createGroup(
        name,
        memberIds.filter((id) => id !== editing.ownerSteamId)
      );
    }
  } catch (err) {
    console.error("Could not save the group:", err);
    showGroupError("Could not save the group. Try again.");
    return;
  }

  groupModal.close();
  await renderYourGroups();
}

async function removeGroup() {
  if (!editing.id) return;

  const name = groupNameEl.value.trim() || "this group";
  if (!window.confirm(`Delete ${name}? This cannot be undone.`)) return;

  try {
    await deleteGroup(editing.id);
  } catch (err) {
    console.error("Could not delete the group:", err);
    showGroupError("Could not delete the group. Try again.");
    return;
  }

  groupModal.close();
  await renderYourGroups();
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
    await renderYourGroups();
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
    const created = await createPlaySession(invited, pickedGroup);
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
  renderHeaderAccount();
  renderSidebar();

  createBtn.addEventListener("click", startSession);

  // Group dialog
  document.getElementById("group-save").addEventListener("click", saveGroup);
  groupDeleteBtn.addEventListener("click", removeGroup);
  document.getElementById("group-cancel").addEventListener("click", () => {
    groupModal.close();
  });
  document.getElementById("new-group").addEventListener("click", () => {
    openGroupModal(null);
  });

  document.getElementById("group-add-toggle").addEventListener("click", () => {
    groupAddRow.hidden = !groupAddRow.hidden;
    showAddNote("");
    if (!groupAddRow.hidden) groupAddInput.focus();
  });

  document.getElementById("group-add-confirm").addEventListener("click", addTypedFriend);

  groupAddInput.addEventListener("keydown", (event) => {
    // Enter would otherwise submit nothing, since the dialog has no form
    if (event.key === "Enter") {
      event.preventDefault();
      addTypedFriend();
    }
  });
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

  if (USE_MOCK) {
    devPanelEl.hidden = false;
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
    // Needed so a group card can tell the account apart from its friends
    try {
      const auth = await getAuthSession();
      mySteamId = auth.steamId;
    } catch (err) {
      console.error("Could not read the session:", err);
    }
    await showFriendPicker();
    return;
  }

  try {
    const auth = await getAuthSession();
    mySteamId = auth.steamId;

    current = await getPlaySession(playSessionId);

    const blocked = blockedReason(current);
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
