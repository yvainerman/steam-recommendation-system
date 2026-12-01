import {
  USE_MOCK,
  getAuthSession,
  getRecommendations,
  devToggleNoMatches,
} from "./api.js";
import { steamHeaderArt } from "./art.js";
import { formatPrice, listNames } from "./format.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

requireLogin();

// "Run recommender" is a step in the flowchart, not a page load, so the scoring
// panel stays up for at least this long even when the mock answers instantly
const MIN_SCORING_MS = 1200;

const STEAM_STORE = "https://store.steampowered.com/app/";

// Names whoever doesn't own the game yet, so the group knows who'd be paying
function buildBuyers(game, members) {
  if (!Array.isArray(game.ownedBy) || !Array.isArray(members)) return null;
  const buyers = members.filter((m) => !game.ownedBy.includes(m.steamId));
  if (buyers.length === 0) return null;

  const names = listNames(buyers.map((m) => m.displayName));
  const line = document.createElement("div");
  line.className = "result-buy";
  line.textContent =
    game.price && game.price.current
      ? `${names} would need to buy it`
      : `Free for ${names} to add`;
  return line;
}

function buildResult(game, memberCount, members) {
  const li = document.createElement("li");
  li.className = "result";

  const rank = document.createElement("span");
  rank.className = "result-rank";
  rank.textContent = `#${game.rank}`;

  const art = document.createElement("img");
  art.className = "result-art";
  art.src = steamHeaderArt(game.appId);
  art.alt = "";
  art.loading = "lazy";
  // Steam's CDN 404s for delisted or unreleased apps
  art.addEventListener("error", () => {
    art.src = "assets/game-placeholder.svg";
  });

  const body = document.createElement("div");
  body.className = "result-body";

  const name = document.createElement("div");
  name.className = "result-name";
  name.textContent = game.name;

  const owned = document.createElement("div");
  owned.className = "result-owned";
  // The headline number for a group pick: who already has it
  owned.textContent =
    game.ownedByMemberCount === memberCount
      ? "Everyone owns it"
      : `${game.ownedByMemberCount} of ${memberCount} own it`;

  const tags = document.createElement("ul");
  tags.className = "result-tags";
  for (const tag of game.tags || []) {
    const chip = document.createElement("li");
    chip.className = "chip";
    chip.textContent = tag;
    tags.append(chip);
  }

  body.append(name, owned);
  const buyers = buildBuyers(game, members);
  if (buyers) body.append(buyers);
  body.append(tags);

  const side = document.createElement("div");
  side.className = "result-side";

  const score = document.createElement("div");
  score.className = "match";
  score.textContent = `${game.matchScore}% match`;

  const price = document.createElement("div");
  price.className = "result-price";
  price.textContent = formatPrice(game.price);

  const store = document.createElement("a");
  store.className = "btn btn-sm";
  store.href = `${STEAM_STORE}${game.appId}/`;
  // Leaves our flow for Steam's, so it opens in its own tab
  store.target = "_blank";
  store.rel = "noopener noreferrer";
  store.textContent = "View on Steam";

  side.append(score, price, store);

  li.append(rank, art, body, side);
  return li;
}

function renderResults(data) {
  const list = document.getElementById("results-list");
  const banner = document.getElementById("relaxed-banner");
  const results = Array.isArray(data.results) ? data.results : [];

  // Say which filter was dropped, or the ranking looks like it ignored the
  // group's answers
  if (data.relaxedFilter) {
    banner.textContent =
      `No games matched every filter, so the "${data.relaxedFilter}" rule was relaxed to fill this list. Everyone's budget still applies.`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }

  document.getElementById("results-title").textContent =
    data.groupName ? `Picks for ${data.groupName}` : "Recommendations";

  document.getElementById("results-meta").textContent =
    `${results.length} games ranked for ${data.memberCount} players`;

  list.replaceChildren(
    ...results.map((game) => buildResult(game, data.memberCount, data.members))
  );

  // Say so while the ranking is still a stand-in, so nobody reads the demo
  // numbers as real output
  if (data.scoringMethod === "placeholder") {
    document.getElementById("results-note").textContent =
      "Scores are placeholder values until the recommender is wired up.";
  }

  document.getElementById("scoring").hidden = true;
  document.getElementById("results").hidden = false;
}

function fail(message) {
  const status = document.getElementById("results-status");
  document.getElementById("scoring").hidden = true;
  status.hidden = false;
  status.textContent = message;
}

function showScoring(note) {
  const scoring = document.getElementById("scoring");
  document.getElementById("results").hidden = true;
  document.getElementById("results-status").hidden = true;
  document.getElementById("scoring-note").textContent = note;
  scoring.hidden = false;
}

async function run(playSessionId) {
  showScoring("Comparing libraries and survey answers...");

  try {
    // Both start now so the floor isn't added on top of the real wait
    const [strict] = await Promise.all([
      getRecommendations(playSessionId),
      new Promise((resolve) => window.setTimeout(resolve, MIN_SCORING_MS)),
    ]);

    if (strict.results && strict.results.length > 0) {
      renderResults(strict);
      return;
    }

    // Nothing cleared the strict pass, so drop the softest filter and score
    // again rather than showing the group an empty page
    showScoring("No matches yet - relaxing the softest filter...");
    const [relaxed] = await Promise.all([
      getRecommendations(playSessionId, { relaxed: true }),
      new Promise((resolve) => window.setTimeout(resolve, MIN_SCORING_MS)),
    ]);

    if (!relaxed.results || relaxed.results.length === 0) {
      fail("No games fit everyone's budget, even with the ownership rule relaxed.");
      return;
    }

    renderResults(relaxed);
  } catch (err) {
    console.error("Could not load recommendations:", err);
    fail("Could not load recommendations for this session.");
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();

  // Normally reached from the lobby; fall back to the active session so opening
  // results.html directly still works
  let playSessionId = new URLSearchParams(window.location.search).get("session");

  if (!playSessionId) {
    try {
      const auth = await getAuthSession();
      playSessionId = auth.activeGroupId;
    } catch (err) {
      console.error("Could not work out which session to score:", err);
      fail("Could not load recommendations for this session.");
      return;
    }
  }

  document.getElementById("back-to-lobby").href =
    `groups.html?session=${encodeURIComponent(playSessionId)}`;

  if (USE_MOCK) {
    const devPanel = document.getElementById("dev-panel");
    devPanel.hidden = false;
    document.getElementById("dev-no-matches").addEventListener("click", (event) => {
      const on = devToggleNoMatches();
      event.target.textContent = on
        ? "Strict pass: empty (on)"
        : "Force no matches";
      run(playSessionId);
    });
  }

  run(playSessionId);
});
