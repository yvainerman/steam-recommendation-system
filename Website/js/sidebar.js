import { getUser, getLibrary } from "./api.js";
import { artFor } from "./art.js";

// The left rail, modelled on the Steam client's: a switcher at the top, a
// search field under it, then the list filling the rest of the column
//
// Pages leave an empty <aside class="sidebar" id="sidebar"> for this to fill

const TAB_STORE = "womm.railTab";
const DEFAULT_TAB = "games";

let activeTab = DEFAULT_TAB;
let query = "";

// One fetch per tab per page load
const cache = new Map();

/* ---------- rows ---------- */

function buildGameRow(game) {
  const row = document.createElement("li");

  const link = document.createElement("a");
  link.className = "sb-row";
  link.href = "games.html";

  const name = document.createElement("span");
  name.className = "sb-name";
  name.textContent = game.name;

  link.append(artFor(game, "sb-art"), name);
  row.append(link);
  return row;
}

function buildFriendRow(friend) {
  const row = document.createElement("li");

  const link = document.createElement("a");
  link.className = "sb-row";
  link.href = "friends.html";

  const avatar = document.createElement("img");
  avatar.className = "sb-avatar";
  avatar.src = friend.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });

  const name = document.createElement("span");
  name.className = "sb-name";
  name.textContent = friend.displayName || friend.steamId;

  link.append(avatar, name);

  // A private profile is the one thing about a friend that changes what we can
  // recommend, so it gets a mark here rather than only on the friends page
  if (friend.profileVisibility === "private") {
    const flag = document.createElement("span");
    flag.className = "sb-flag";
    flag.textContent = "private";
    link.append(flag);
  }

  row.append(link);
  return row;
}

/* ---------- tabs ---------- */

const TABS = {
  games: {
    label: "Games",
    placeholder: "Search games",
    viewAll: ["games.html", "All games"],
    empty: "No games found.",
    failed: "Could not load your games.",
    load: async () => (await getLibrary()).games || [],
    name: (g) => g.name || "",
    row: buildGameRow,
  },
  friends: {
    label: "Friends",
    placeholder: "Search friends",
    viewAll: ["friends.html", "All friends"],
    empty: "No friends found.",
    failed: "Could not load your friends.",
    load: async () => (await getUser()).friends || [],
    name: (f) => f.displayName || f.steamId || "",
    row: buildFriendRow,
  },
};

/* ---------- rendering ---------- */

let els = null;

function renderTabs() {
  els.tabs.replaceChildren();

  for (const [id, tab] of Object.entries(TABS)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sb-tab";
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
        console.error("Could not remember the sidebar tab:", err);
      }
      renderTabs();
      renderList();
    });

    els.tabs.append(btn);
  }
}

async function renderList() {
  const tab = TABS[activeTab];

  els.search.placeholder = tab.placeholder;
  const [href, label] = tab.viewAll;
  els.viewAll.href = href;
  els.viewAll.textContent = label;

  if (!cache.has(activeTab)) {
    els.list.replaceChildren();
    els.count.textContent = "LOADING";
    try {
      cache.set(activeTab, await tab.load());
    } catch (err) {
      console.error(`Could not load the ${activeTab} sidebar:`, err);
      els.count.textContent = "";
      els.status.hidden = false;
      els.status.textContent = tab.failed;
      return;
    }
    // A tab switch mid-fetch means this result is no longer what's on screen
    if (TABS[activeTab] !== tab) return;
  }

  const all = cache.get(activeTab);
  const needle = query.trim().toLowerCase();
  const rows = all.filter(
    (item) => !needle || tab.name(item).toLowerCase().includes(needle)
  );

  // "ALL (21)" the way the client heads its list
  els.count.textContent = `ALL (${all.length})`;

  if (rows.length === 0) {
    els.list.replaceChildren();
    els.status.hidden = false;
    els.status.textContent = needle ? "No matches." : tab.empty;
    return;
  }

  els.status.hidden = true;
  els.list.replaceChildren(...rows.map(tab.row));
}

export function renderSidebar() {
  const host = document.getElementById("sidebar");
  if (!host) return;

  try {
    const saved = localStorage.getItem(TAB_STORE);
    if (saved && TABS[saved]) activeTab = saved;
  } catch (err) {
    console.error("Could not read the saved sidebar tab:", err);
  }

  // Built as one string because it's a fixed shell. Only the rows below are
  // built node by node, where the data is untrusted
  host.innerHTML = `
    <div class="sb-tabs" id="sb-tabs"></div>
    <div class="sb-search">
      <input type="search" class="sb-input" id="sb-search" aria-label="Search the list below" />
    </div>
    <div class="sb-main">
      <div class="sb-count" id="sb-count"></div>
      <p class="sb-status" id="sb-status" hidden></p>
      <ul class="sb-list" id="sb-list"></ul>
      <div class="sb-foot">
        <a class="sb-viewall" id="sb-viewall" href="games.html">All games</a>
      </div>
    </div>
  `;

  els = {
    tabs: host.querySelector("#sb-tabs"),
    search: host.querySelector("#sb-search"),
    count: host.querySelector("#sb-count"),
    status: host.querySelector("#sb-status"),
    list: host.querySelector("#sb-list"),
    viewAll: host.querySelector("#sb-viewall"),
  };

  els.search.addEventListener("input", () => {
    query = els.search.value;
    renderList();
  });

  renderTabs();
  renderList();
}
