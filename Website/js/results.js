import { getAuthSession, getRecommendations } from "./api.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

requireLogin();

// "Run recommender" is a step in the flowchart, not a page load, so the scoring
// panel stays up for at least this long even when the mock answers instantly
const MIN_SCORING_MS = 1200;

const STEAM_STORE = "https://store.steampowered.com/app/";

function steamHeaderArt(appId) {
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
}

function formatPrice(price) {
  if (!price) return "";
  // Free games come back as 0, which is worth saying out loud rather than "$0.00"
  if (!price.current) return "Free";

  const amount = `$${price.current.toFixed(2)}`;
  if (!price.discountPercent) return amount;
  return `${amount} (-${price.discountPercent}%)`;
}

function buildResult(game, memberCount) {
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

  body.append(name, owned, tags);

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
  const results = Array.isArray(data.results) ? data.results : [];

  document.getElementById("results-title").textContent =
    data.groupName ? `Picks for ${data.groupName}` : "Recommendations";

  document.getElementById("results-meta").textContent =
    `${results.length} games ranked for ${data.memberCount} players`;

  list.replaceChildren(
    ...results.map((game) => buildResult(game, data.memberCount))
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

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();

  // Normally reached from the lobby; fall back to the active session so opening
  // results.html directly still works
  let playSessionId = new URLSearchParams(window.location.search).get("session");

  try {
    if (!playSessionId) {
      const auth = await getAuthSession();
      playSessionId = auth.activeGroupId;
    }

    document.getElementById("back-to-lobby").href =
      `groups.html?session=${encodeURIComponent(playSessionId)}`;

    // Both start now so the floor isn't added on top of the real wait
    const [data] = await Promise.all([
      getRecommendations(playSessionId),
      new Promise((resolve) => window.setTimeout(resolve, MIN_SCORING_MS)),
    ]);

    if (!data.results || data.results.length === 0) {
      // TODO: this is where "relax the softest filter" from the flowchart goes
      fail("No games matched everyone. Try again with fewer filters.");
      return;
    }

    renderResults(data);
  } catch (err) {
    console.error("Could not load recommendations:", err);
    fail("Could not load recommendations for this session.");
  }
});
