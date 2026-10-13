import { getUser, getLibrary, getPastSessions, createPlaySession } from "./api.js";

// The rail is the same on every page, so it renders from here instead of being
// copy-pasted into five HTML files. Pages just leave an empty
// <aside class="sidebar" id="sidebar"> for it to fill
//
// Tabs replace what used to be top-nav links. The full pages still exist behind
// each tab's "All ..." link, for the management views the rail is too narrow for

const TAB_STORE = "womm.railTab";
const DEFAULT_TAB = "friends";

// Friend picks survive tab switches so you can check a few names, glance at the
// games tab, and come back without starting over
const picked = new Set();

// One fetch per tab per page load
const cache = new Map();

let activeTab = DEFAULT_TAB;
let query = "";

/* ---------- rows ---------- */

function avatarImg(src) {
  const img = document.createElement("img");
  img.className = "rail-avatar";
  img.src = src || "assets/avatar-placeholder.svg";
  img.alt = "";
  img.addEventListener("error", () => {
    img.src = "assets/avatar-placeholder.svg";
  });
  return img;
}

function buildFriendRow(friend) {
  const li = document.createElement("li");
  li.className = "rail-row";

  const label = document.createElement("label");
  label.className = "rail-pick";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.value = friend.steamId;
  input.checked = picked.has(friend.steamId);
  input.addEventListener("change", () => {
    if (input.checked) {
      picked.add(friend.steamId);
    } else {
      picked.delete(friend.steamId);
    }
    renderFoot();
  });

  const name = document.createElement("span");
  name.className = "rail-name";
  name.textContent = friend.displayName || friend.steamId;

  label.append(input, avatarImg(friend.avatarUrl), name);
  li.append(label);

  // A private profile means we can't read their library, so it changes what a
  // session can recommend
  if (friend.profileVisibility === "private") {
    const chip = document.createElement("span");
    chip.className = "rail-flag";
    chip.textContent = "private";
    chip.title = "Private profile - their library can't be read";
    li.append(chip);
  }

  return li;
}

function buildGroupRow(session) {
  const li = document.createElement("li");
  li.className = "rail-row";

  // TODO: these are past sessions, not saved groups. If a group becomes a
  // reusable thing, this link should open it instead of its last session
  const link = document.createElement("a");
  link.className = "rail-link";
  link.href = `groups.html?session=${encodeURIComponent(session.id)}`;

  const name = document.createElement("span");
  name.className = "rail-name";
  name.textContent = session.groupName || "Unnamed group";

  const meta = document.createElement("span");
  meta.className = "rail-meta";
  meta.textContent = `${session.memberCount} players · ${session.topPick?.name || "no pick"}`;

  link.append(name, meta);
  li.append(link);
  return li;
}

function buildGameRow(game) {
  const li = document.createElement("li");
  li.className = "rail-row";

  const art = document.createElement("img");
  art.className = "rail-art";
  art.src = game.imageUrl;
  art.alt = "";
  art.loading = "lazy";
  art.addEventListener("error", () => {
    art.src = "assets/game-placeholder.svg";
  });

  const body = document.createElement("div");
  body.className = "rail-stack";

  const name = document.createElement("span");
  name.className = "rail-name";
  name.textContent = game.name;

  const meta = document.createElement("span");
  meta.className = "rail-meta";
  meta.textContent = (game.genres || []).join(", ");

  body.append(name, meta);
  li.append(art, body);
  return li;
}

/* ---------- tab definitions ---------- */

// Sort options differ per tab, which is why the control lives in the panel
// header and gets rebuilt on every tab switch rather than sitting in a fixed box
const byName = (key) => (a, b) => key(a).localeCompare(key(b));

const TABS = {
  friends: {
    label: "Friends",
    viewAll: "friends.html",
    placeholder: "Search friends",
    unit: ["friend", "friends"],
    empty: "No friends found on your account.",
    failed: "Could not load your friends list.",
    load: async () => (await getUser()).friends || [],
    name: (f) => f.displayName || f.steamId,
    row: buildFriendRow,
    sorts: [
      ["name-asc", "Name A-Z", byName((f) => f.displayName || f.steamId)],
      [
        "name-desc",
        "Name Z-A",
        (a, b) => byName((f) => f.displayName || f.steamId)(b, a),
      ],
    ],
  },
  groups: {
    label: "Groups",
    viewAll: "groups.html",
    placeholder: "Search groups",
    unit: ["group", "groups"],
    empty: "No groups yet. Pick friends to start one.",
    failed: "Could not load your groups.",
    load: async () => (await getPastSessions()).sessions || [],
    name: (s) => s.groupName || "",
    row: buildGroupRow,
    sorts: [
      ["recent", "Most recent", (a, b) => b.playedAt.localeCompare(a.playedAt)],
      ["oldest", "Oldest first", (a, b) => a.playedAt.localeCompare(b.playedAt)],
    ],
  },
  games: {
    label: "Games",
    viewAll: "games.html",
    placeholder: "Search games",
    unit: ["game", "games"],
    empty: "No games found. Your profile may be private.",
    failed: "Could not load your games.",
    load: async () => (await getLibrary()).games || [],
    name: (g) => g.name || "",
    row: buildGameRow,
    sorts: [
      ["name-asc", "Name A-Z", byName((g) => g.name || "")],
      [
        "playtime",
        "Most played",
        (a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0),
      ],
    ],
  },
};

// Whatever the user picked last, per tab
const sortChoice = new Map();

function activeSort() {
  const { sorts } = TABS[activeTab];
  const chosen = sortChoice.get(activeTab);
  return sorts.find(([id]) => id === chosen) || sorts[0];
}

/* ---------- rendering ---------- */

let els = null;

function renderTabs() {
  els.tabs.replaceChildren();

  for (const [id, tab] of Object.entries(TABS)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rail-tab";
    btn.textContent = tab.label;
    if (id === activeTab) {
      btn.classList.add("is-active");
      btn.setAttribute("aria-current", "true");
    }
    btn.addEventListener("click", () => {
      if (id === activeTab) return;
      activeTab = id;
      // Searching one tab then switching shouldn't hide everything in the next
      query = "";
      els.search.value = "";
      try {
        localStorage.setItem(TAB_STORE, id);
      } catch (err) {
        console.error("Could not remember the rail tab:", err);
      }
      renderTabs();
      renderPanel();
    });
    els.tabs.append(btn);
  }
}

function renderFoot() {
  const tab = TABS[activeTab];

  // The full pages are only reachable from here now that the top nav is just HOME
  els.viewAll.href = tab.viewAll;
  els.viewAll.textContent = `All ${tab.unit[1]}`;

  // Only the friends tab turns a selection into an action
  const forFriends = activeTab === "friends";
  els.start.hidden = !forFriends;
  if (!forFriends) return;

  els.start.disabled = picked.size === 0;
  els.start.textContent =
    picked.size === 0 ? "Start session" : `Start session (${picked.size})`;
}

function renderSort(sorts) {
  els.sort.replaceChildren();
  for (const [id, label] of sorts) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    els.sort.append(option);
  }
  els.sort.value = activeSort()[0];
}

async function renderPanel() {
  const tab = TABS[activeTab];

  els.search.placeholder = tab.placeholder;
  renderSort(tab.sorts);
  renderFoot();

  if (!cache.has(activeTab)) {
    els.list.replaceChildren();
    els.status.hidden = false;
    els.status.textContent = "Loading...";
    els.count.textContent = "";
    try {
      cache.set(activeTab, await tab.load());
    } catch (err) {
      console.error(`Could not load the ${activeTab} rail:`, err);
      els.status.textContent = tab.failed;
      return;
    }
    // A tab switch mid-fetch means this result is no longer what's on screen
    if (TABS[activeTab] !== tab) return;
  }

  const all = cache.get(activeTab);
  const needle = query.trim().toLowerCase();
  const rows = all
    .filter((item) => !needle || tab.name(item).toLowerCase().includes(needle))
    .sort(activeSort()[2]);

  const [one, many] = tab.unit;
  els.count.textContent = `${all.length} ${all.length === 1 ? one : many}`;

  if (all.length === 0) {
    els.status.hidden = false;
    els.status.textContent = tab.empty;
    els.list.replaceChildren();
    return;
  }

  if (rows.length === 0) {
    els.status.hidden = false;
    els.status.textContent = `No ${many} match "${query.trim()}".`;
    els.list.replaceChildren();
    return;
  }

  els.status.hidden = true;
  els.list.replaceChildren(...rows.map(tab.row));
}

async function startSession() {
  if (picked.size === 0) return;

  els.start.disabled = true;
  try {
    const created = await createPlaySession([...picked]);
    window.location.href = `groups.html?session=${encodeURIComponent(created.id)}`;
  } catch (err) {
    console.error("Could not start a session:", err);
    els.start.disabled = false;
    els.status.hidden = false;
    els.status.textContent = "Could not start the session. Try again.";
  }
}

/* ---------- entry point ---------- */

export function renderSidebar() {
  const host = document.getElementById("sidebar");
  if (!host) return;

  try {
    const saved = localStorage.getItem(TAB_STORE);
    if (saved && TABS[saved]) activeTab = saved;
  } catch (err) {
    console.error("Could not read the saved rail tab:", err);
  }

  // Built as one string because it's a fixed shell. Only the list rows below
  // are built node by node, where the data is untrusted
  host.innerHTML = `
    <div class="rail-tabs" id="rail-tabs"></div>
    <div class="rail-search">
      <input type="search" class="rail-input" id="rail-search" aria-label="Search the list below" />
    </div>
    <div class="rail-main">
      <div class="rail-head">
        <span class="rail-count" id="rail-count"></span>
        <select class="rail-sort" id="rail-sort" aria-label="Sort by"></select>
      </div>
      <p class="rail-status" id="rail-status"></p>
      <ul class="rail-list" id="rail-list"></ul>
      <div class="rail-foot">
        <button type="button" class="btn btn-sm btn-primary rail-start" id="rail-start" disabled>
          Start session
        </button>
        <a class="rail-viewall" id="rail-viewall" href="friends.html">All friends</a>
      </div>
    </div>
  `;

  els = {
    tabs: host.querySelector("#rail-tabs"),
    search: host.querySelector("#rail-search"),
    count: host.querySelector("#rail-count"),
    sort: host.querySelector("#rail-sort"),
    status: host.querySelector("#rail-status"),
    list: host.querySelector("#rail-list"),
    start: host.querySelector("#rail-start"),
    viewAll: host.querySelector("#rail-viewall"),
  };

  els.search.addEventListener("input", () => {
    query = els.search.value;
    renderPanel();
  });

  els.sort.addEventListener("change", () => {
    sortChoice.set(activeTab, els.sort.value);
    renderPanel();
  });

  els.start.addEventListener("click", startSession);

  renderTabs();
  renderPanel();
}
