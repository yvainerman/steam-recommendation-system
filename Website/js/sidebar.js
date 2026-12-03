import { getCachedLibrary, getLibrary } from "./api.js";
import { artFor } from "./art.js";

// The left rail, modelled on the Steam client's: a heading at the top, a
// search field under it, then the user's games filling the rest of the column
//
// Pages leave an empty <aside class="sidebar" id="sidebar"> for this to fill

let query = "";
let games = null;
let els = null;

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

function renderList() {
  const needle = query.trim().toLowerCase();
  const rows = games.filter(
    (game) => !needle || (game.name || "").toLowerCase().includes(needle)
  );

  // "ALL (21)" the way the client heads its list
  els.count.textContent = `ALL (${games.length})`;

  if (rows.length === 0) {
    els.list.replaceChildren();
    els.status.hidden = false;
    els.status.textContent = needle ? "No matches." : "No games found.";
    return;
  }

  els.status.hidden = true;
  els.list.replaceChildren(...rows.map(buildGameRow));
}

export async function renderSidebar() {
  const host = document.getElementById("sidebar");
  if (!host) return;
  query = "";
  games = null;

  // Built as one string because it's a fixed shell. Only the rows below are
  // built node by node, where the data is untrusted
  host.innerHTML = `
    <div class="sb-head"><span class="sb-head-label">Games</span></div>
    <div class="sb-search">
      <input type="search" class="sb-input" id="sb-search" placeholder="Search games" aria-label="Search your games" />
    </div>
    <div class="sb-main">
      <div class="sb-count" id="sb-count">LOADING</div>
      <p class="sb-status" id="sb-status" hidden></p>
      <ul class="sb-list" id="sb-list"></ul>
      <div class="sb-foot">
        <a class="sb-viewall" href="games.html">All games</a>
      </div>
    </div>
  `;

  els = {
    search: host.querySelector("#sb-search"),
    count: host.querySelector("#sb-count"),
    status: host.querySelector("#sb-status"),
    list: host.querySelector("#sb-list"),
  };

  els.search.addEventListener("input", () => {
    query = els.search.value;
    if (games) renderList();
  });

  // Draw straight away from the saved copy, so moving between pages never
  // blanks the list, then swap in the fresh one if anything changed
  const cached = getCachedLibrary();
  if (cached && Array.isArray(cached.games)) {
    games = cached.games;
    renderList();
  }

  try {
    const fresh = (await getLibrary()).games || [];
    if (!games || JSON.stringify(fresh) !== JSON.stringify(games)) {
      games = fresh;
      renderList();
    }
  } catch (err) {
    console.error("Could not load the games sidebar:", err);
    // A saved list is still worth showing; only say so if there's nothing
    if (games) return;
    els.count.textContent = "";
    els.status.hidden = false;
    els.status.textContent = "Could not load your games.";
  }
}
