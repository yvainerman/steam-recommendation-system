import {
  createPlaySession,
  getLibrary,
  getGamesForYou,
  getMyGroupPicks,
  getPopularMultiplayer,
} from "./api.js";
import { appAsGame, appAsPortrait, artFor, steamHeaderArt } from "./art.js";
import { formatPrice } from "./format.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

// Signing in happens on login.html, so this page only ever renders for a
// logged-in user
requireLogin();

const STEAM_STORE = "https://store.steampowered.com/app/";
// The row scrolls, so this is a guard against a huge list, not a layout limit
const SHELF_MAX = 20;

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Arrows are dim until there is somewhere to go in that direction, and the
// right edge fades whatever card the row is cutting off
function wireShelf(row, prev, next, edge) {
  function update() {
    const max = row.scrollWidth - row.clientWidth;
    const atStart = row.scrollLeft <= 1;
    const atEnd = row.scrollLeft >= max - 1;

    prev.classList.toggle("is-live", max > 0 && !atStart);
    next.classList.toggle("is-live", max > 0 && !atEnd);
    edge.hidden = max <= 0 || atEnd;
  }

  // Just under a full screenful, so a card stays on screen as an anchor
  const step = () => Math.max(row.clientWidth * 0.8, 160);
  const scrollBy = (amount) =>
    row.scrollBy({ left: amount, behavior: reduceMotion ? "auto" : "smooth" });

  prev.addEventListener("click", () => scrollBy(-step()));
  next.addEventListener("click", () => scrollBy(step()));
  row.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  // Art arriving late can change how much there is to scroll
  window.addEventListener("load", update);

  update();
}

// Fills one shelf (ids <key>-row, -shelf, -prev, -next, -edge) and shows it.
// An empty list leaves the shelf hidden
function fillShelf(key, cards) {
  if (cards.length === 0) return;
  const row = document.getElementById(`${key}-row`);
  row.replaceChildren(...cards);
  document.getElementById(`${key}-shelf`).hidden = false;
  wireShelf(
    row,
    document.getElementById(`${key}-prev`),
    document.getElementById(`${key}-next`),
    document.getElementById(`${key}-edge`)
  );
}

/* ---------- cards ---------- */

function storeLink(game, className) {
  const link = document.createElement("a");
  link.className = `shelf-card-link ${className}`;
  link.href = `${STEAM_STORE}${game.appId}/`;
  // Leaves our flow for Steam's, so it opens in its own tab
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = game.name;
  return link;
}

function discountBadge(game, lead) {
  const badge = document.createElement("span");
  badge.className = lead ? "sale-badge sale-badge-lead" : "sale-badge";
  badge.textContent = `-${game.price.discountPercent}%`;
  return badge;
}

// Struck-through original next to the sale price, or just the price
function priceLine(game) {
  const price = document.createElement("span");
  price.className = "sale-price";

  if (game.price && game.price.discountPercent > 0) {
    const was = document.createElement("s");
    was.className = "sale-was";
    was.textContent = `$${game.price.original.toFixed(2)}`;
    price.append(was);
  }

  const now = document.createElement("span");
  now.className = "sale-now";
  now.textContent = game.price && game.price.current > 0
    ? `$${game.price.current.toFixed(2)}`
    : "Free";
  price.append(now);
  return price;
}

// 150x225, the portrait capsule the client's library grid uses, with a strip
// over the bottom of the art. foot is a string or a node
function buildCard(game, foot, { discount = false } = {}) {
  const li = document.createElement("li");
  li.className = "shelf-card";

  const link = storeLink(game, "overlap-link");
  link.append(artFor(appAsPortrait(game.appId, game.name), "overlap-art"));
  if (discount) link.append(discountBadge(game, false));

  const strip = document.createElement("div");
  strip.className = "overlap-owned";
  strip.append(foot);
  link.append(strip);

  li.append(link);
  return li;
}

// The first card runs at 305x225: 150px of capsule art, then a 75px strip
// tinted by the game's own art. lines are the strip's text, top to bottom
function buildLead(game, lines, { discount = false } = {}) {
  const li = document.createElement("li");
  li.className = "shelf-card shelf-card-lead";

  const link = storeLink(game, "lead-link");
  link.removeAttribute("title");

  const strip = document.createElement("div");
  strip.className = "lead-owners";

  // The same capsule again, blurred, so the strip is tinted by the game rather
  // than being another flat panel
  const wash = document.createElement("div");
  wash.className = "lead-owners-art";
  wash.style.backgroundImage = `url("${steamHeaderArt(game.appId)}")`;

  const shade = document.createElement("div");
  shade.className = "lead-owners-shade";

  const body = document.createElement("div");
  body.className = "lead-owners-body";

  const title = document.createElement("div");
  title.className = "lead-owners-label";
  title.textContent = game.name;
  body.append(title, ...lines);

  strip.append(wash, shade, body);
  link.append(artFor(appAsGame(game.appId, game.name), "lead-art"));
  if (discount) link.append(discountBadge(game, true));
  link.append(strip);
  li.append(link);
  return li;
}

function reasonLine(text) {
  const why = document.createElement("div");
  why.className = "lead-reason";
  why.textContent = text;
  return why;
}

/* ---------- why a game suits this user ---------- */

// Counts how many games in the user's library carry each genre, so a tag can
// be ranked by how much they actually play it
function genreWeights(games) {
  const weights = new Map();
  for (const game of games) {
    for (const genre of game.genres || []) {
      weights.set(genre, (weights.get(genre) || 0) + 1);
    }
  }
  return weights;
}

function fitScore(game, weights) {
  return (game.tags || []).reduce((sum, tag) => sum + (weights.get(tag) || 0), 0);
}

function reasonFor(game, weights) {
  const matches = (game.tags || [])
    .filter((tag) => weights.has(tag))
    .sort((a, b) => weights.get(b) - weights.get(a))
    .slice(0, 2);

  if (matches.length === 0) return "Something different for your next session";
  if (matches.length === 1) return `Because you play ${matches[0]} games`;
  return `Because you play ${matches[0]} and ${matches[1]} games`;
}

/* ---------- on sale recommendations + new games for you ---------- */

// One list of unowned games feeds both: the deals, deepest discount first,
// then everything at full price, best fit first
function renderForYou(games, library) {
  const weights = genreWeights(library);
  const byFit = (a, b) => fitScore(b, weights) - fitScore(a, weights);

  const deals = games
    .filter((g) => g.price && g.price.discountPercent > 0 && g.price.current > 0)
    .sort((a, b) => b.price.discountPercent - a.price.discountPercent || byFit(a, b))
    .slice(0, SHELF_MAX);

  if (deals.length > 0) {
    const [first, ...rest] = deals;
    fillShelf("sale", [
      buildLead(first, [reasonLine(reasonFor(first, weights)), priceLine(first)], {
        discount: true,
      }),
      ...rest.map((g) => buildCard(g, priceLine(g), { discount: true })),
    ]);
  }

  const fresh = games
    .filter((g) => !(g.price && g.price.discountPercent > 0))
    .sort(byFit)
    .slice(0, SHELF_MAX);

  if (fresh.length > 0) {
    const [first, ...rest] = fresh;
    fillShelf("new", [
      buildLead(first, [reasonLine(reasonFor(first, weights)), priceLine(first)]),
      ...rest.map((g) => buildCard(g, priceLine(g))),
    ]);
  }
}

/* ---------- recent group picks ---------- */

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Only votes this user finished come back, so a user who hasn't been through
// one never sees the shelf at all
async function renderGroupPicks() {
  const { picks } = await getMyGroupPicks();
  const list = (picks || []).slice(0, SHELF_MAX);
  if (list.length === 0) return;

  const meta = (pick) => `${formatDate(pick.playedAt)} - ${pick.playerCount} players`;
  const [first, ...rest] = list;
  fillShelf("picks", [
    buildLead(first.game, [reasonLine(`Your group's pick on ${meta(first)}`)]),
    ...rest.map((pick) => buildCard(pick.game, meta(pick))),
  ]);
}

/* ---------- popular multiplayer games ---------- */

async function renderPopular(ownedIds) {
  const { games } = await getPopularMultiplayer();
  const list = (games || []).slice(0, SHELF_MAX);
  if (list.length === 0) return;

  // Owning it already is the most useful thing to say about a popular game
  const status = (g) => (ownedIds.has(g.appId) ? "In your library" : formatPrice(g.price));
  const [first, ...rest] = list;
  fillShelf("popular", [
    buildLead(first, [reasonLine("Most played multiplayer game on Steam right now"), reasonLine(status(first))]),
    ...rest.map((g) => buildCard(g, status(g))),
  ]);
}

/* ---------- hero art ---------- */

// The user's most played games become the wall behind the headline. It only
// fades in once some art has loaded, so a slow or failed load just leaves the
// plain gradient
//
// The wall has more rows than the hero normally shows, so opening "How It
// Works" (which makes the hero taller) reveals more games instead of gaps
const HERO_COLUMNS = 3;
const HERO_ROWS = 8;

function renderHeroArt(library) {
  const host = document.getElementById("hero-art");
  const top = [...library]
    .sort((a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0))
    .slice(0, 6);
  if (top.length === 0) return;

  const tiles = [];
  for (let row = 0; row < HERO_ROWS; row += 1) {
    for (let col = 0; col < HERO_COLUMNS; col += 1) {
      // Each row starts one game further along, so no column repeats a game
      // in the rows right above and below it
      const game = top[(row * HERO_COLUMNS + col + row) % top.length];
      const img = document.createElement("img");
      img.src = steamHeaderArt(game.appId);
      img.alt = "";
      img.addEventListener("load", () => host.classList.add("is-ready"), { once: true });
      img.addEventListener("error", () => img.remove(), { once: true });
      tiles.push(img);
    }
  }
  host.replaceChildren(...tiles);
}

/* ---------- start up ---------- */

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();
  renderSidebar();

  // Nobody to pick: the session is made straight away and the lobby hands the
  // host an invite link to send round
  const startBtn = document.getElementById("start-session");
  startBtn.addEventListener("click", async () => {
    startBtn.disabled = true;
    try {
      const created = await createPlaySession();
      window.location.href = `groups.html?session=${encodeURIComponent(created.id)}`;
    } catch (err) {
      console.error("Could not start a session:", err);
      startBtn.disabled = false;
    }
  });

  const toggle = document.getElementById("how-toggle");
  const panel = document.getElementById("how-it-works");
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
  });

  // The library tunes two shelves and marks owned games on another, but each
  // shelf still renders without it
  const library = await getLibrary()
    .then((lib) => lib.games || [])
    .catch((err) => {
      console.error("Could not load your library:", err);
      return [];
    });

  renderHeroArt(library);

  // Each shelf stays hidden if its data isn't there, so one failure doesn't
  // take the others down with it
  getGamesForYou()
    .then(({ games }) => renderForYou(games || [], library))
    .catch((err) => console.error("Could not load games for you:", err));
  renderGroupPicks().catch((err) =>
    console.error("Could not load your recent group picks:", err)
  );
  renderPopular(new Set(library.map((g) => g.appId))).catch((err) =>
    console.error("Could not load popular multiplayer games:", err)
  );
});
