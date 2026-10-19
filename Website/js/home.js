import {
  getAuthSession,
  getActivePlaySession,
  getLibrary,
  getPastSessions,
  getRecommendations,
} from "./api.js";
import { appAsGame, appAsPortrait, artFor, steamHeaderArt } from "./art.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

// Signing in happens on login.html, so this page only ever renders for a
// logged-in user
requireLogin();

const STEAM_STORE = "https://store.steampowered.com/app/";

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

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/* ---------- session in progress ---------- */

// The one piece of live state on this page: something is open right now and
// you probably came back to rejoin it
async function renderResume() {
  const session = await getActivePlaySession();
  if (!session) return;

  const members = Array.isArray(session.members) ? session.members : [];
  const done = members.filter((m) => m.surveyDone).length;

  document.getElementById("resume-meta").textContent =
    `${members.length} players - ${done} of ${members.length} surveys done`;
  document.getElementById("resume-link").href =
    `groups.html?session=${encodeURIComponent(session.id)}`;

  document.getElementById("resume").hidden = false;
}

/* ---------- because you all own it ---------- */

// 150x225, the portrait capsule the client's library grid uses, with the
// ownership count sitting over the bottom of the art
function buildOverlapCard(game, memberCount) {
  const li = document.createElement("li");
  li.className = "shelf-card";

  const link = document.createElement("a");
  link.className = "shelf-card-link overlap-link";
  link.href = `${STEAM_STORE}${game.appId}/`;
  // Leaves our flow for Steam's, so it opens in its own tab
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = game.name;

  const owned = document.createElement("div");
  owned.className = "overlap-owned";
  owned.textContent =
    game.ownedByMemberCount === memberCount
      ? `All ${memberCount} own it`
      : `${game.ownedByMemberCount} of ${memberCount} own it`;

  link.append(artFor(appAsPortrait(game.appId, game.name), "overlap-art"), owned);
  li.append(link);
  return li;
}

// The first card runs at 305x225: 150px of capsule art, then a 75px strip
// showing who in the group actually owns it
function buildLeadCard(game, data) {
  const li = document.createElement("li");
  li.className = "shelf-card shelf-card-lead";

  const link = document.createElement("a");
  link.className = "shelf-card-link lead-link";
  link.href = `${STEAM_STORE}${game.appId}/`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";

  const art = artFor(appAsGame(game.appId, game.name), "lead-art");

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

  const label = document.createElement("div");
  label.className = "lead-owners-label";
  label.textContent =
    game.ownedByMemberCount === data.memberCount
      ? "Everyone in the group owns it"
      : `${game.ownedByMemberCount} of ${data.memberCount} own it`;

  const row = document.createElement("div");
  row.className = "owner-row";

  // ownedBy is a list of steamIds, so names and avatars come from the roster
  const roster = new Map(
    (data.members || []).map((m) => [m.steamId, m])
  );
  const owners = (game.ownedBy || [])
    .map((steamId) => roster.get(steamId))
    .filter(Boolean);

  for (const owner of owners) {
    const avatar = document.createElement("img");
    avatar.className = "owner-avatar";
    avatar.src = owner.avatarUrl || "assets/avatar-placeholder.svg";
    avatar.alt = "";
    avatar.title = owner.displayName;
    avatar.addEventListener("error", () => {
      avatar.src = "assets/avatar-placeholder.svg";
    });
    row.append(avatar);
  }

  const names = document.createElement("span");
  names.className = "owner-names";
  names.textContent = owners.map((o) => o.displayName).join(", ");
  row.append(names);

  body.append(label, row);
  strip.append(wash, shade, body);
  link.append(art, strip);
  li.append(link);
  return li;
}

// A game is only a deal worth showing if somebody in the group still needs to
// buy it, so anything everyone already owns is left out
function buildSaleCard(game) {
  const li = document.createElement("li");
  li.className = "shelf-card";

  const link = document.createElement("a");
  link.className = "shelf-card-link overlap-link";
  link.href = `${STEAM_STORE}${game.appId}/`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = game.name;

  const badge = document.createElement("span");
  badge.className = "sale-badge";
  badge.textContent = `-${game.price.discountPercent}%`;

  const foot = document.createElement("div");
  foot.className = "overlap-owned sale-foot";

  const price = document.createElement("span");
  price.className = "sale-price";

  const was = document.createElement("s");
  was.className = "sale-was";
  was.textContent = `$${game.price.original.toFixed(2)}`;

  const now = document.createElement("span");
  now.className = "sale-now";
  now.textContent = `$${game.price.current.toFixed(2)}`;

  price.append(was, now);
  foot.append(price);
  link.append(
    artFor(appAsPortrait(game.appId, game.name), "overlap-art"),
    badge,
    foot
  );
  li.append(link);
  return li;
}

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

function reasonFor(game, weights) {
  const matches = (game.tags || [])
    .filter((tag) => weights.has(tag))
    .sort((a, b) => weights.get(b) - weights.get(a))
    .slice(0, 2);

  if (matches.length === 0) {
    return `Scored ${game.matchScore}% for your group`;
  }
  if (matches.length === 1) {
    return `Because you play ${matches[0]} games`;
  }
  return `Because you play ${matches[0]} and ${matches[1]} games`;
}

// The deepest discount leads at 305x225, with the reason it suits this user in
// the strip below the art
function buildSaleLead(game, weights) {
  const li = document.createElement("li");
  li.className = "shelf-card shelf-card-lead";

  const link = document.createElement("a");
  link.className = "shelf-card-link lead-link";
  link.href = `${STEAM_STORE}${game.appId}/`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";

  const badge = document.createElement("span");
  badge.className = "sale-badge sale-badge-lead";
  badge.textContent = `-${game.price.discountPercent}%`;

  const strip = document.createElement("div");
  strip.className = "lead-owners";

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

  const why = document.createElement("div");
  why.className = "lead-reason";
  why.textContent = reasonFor(game, weights);

  const price = document.createElement("div");
  price.className = "sale-price";

  const was = document.createElement("s");
  was.className = "sale-was";
  was.textContent = `$${game.price.original.toFixed(2)}`;

  const now = document.createElement("span");
  now.className = "sale-now";
  now.textContent = `$${game.price.current.toFixed(2)}`;

  price.append(was, now);
  body.append(title, why, price);
  strip.append(wash, shade, body);
  link.append(artFor(appAsGame(game.appId, game.name), "lead-art"), badge, strip);
  li.append(link);
  return li;
}

function renderSale(data, library) {
  const results = Array.isArray(data.results) ? data.results : [];

  const deals = results
    .filter(
      (game) =>
        game.price &&
        game.price.discountPercent > 0 &&
        game.price.current > 0 &&
        game.ownedByMemberCount < data.memberCount
    )
    .sort((a, b) => b.price.discountPercent - a.price.discountPercent)
    .slice(0, 20);

  if (deals.length === 0) return;

  const weights = genreWeights(library);
  const [first, ...rest] = deals;
  const lead = buildSaleLead(first, weights);

  document.getElementById("sale-row").replaceChildren(
    lead,
    ...rest.map(buildSaleCard)
  );

  document.getElementById("sale-shelf").hidden = false;

  wireShelf(
    document.getElementById("sale-row"),
    document.getElementById("sale-prev"),
    document.getElementById("sale-next"),
    document.getElementById("sale-edge")
  );
}

// Games the group already shares, which is the whole premise of the site
function renderOverlap(data) {
  const results = Array.isArray(data.results) ? data.results : [];

  // Only worth showing when more than one person has it. The row scrolls, so
  // the cap is just a guard against an enormous library rather than a layout
  // limit
  const shared = results
    .filter((game) => game.ownedByMemberCount > 1)
    .sort((a, b) => b.ownedByMemberCount - a.ownedByMemberCount)
    .slice(0, 20);

  if (shared.length === 0) return;

  // The top pick leads at full size; the rest stay as plain cards. A backend
  // that doesn't send ownedBy falls back to the plain card for the lead too
  const [first, ...rest] = shared;
  const lead = first.ownedBy
    ? buildLeadCard(first, data)
    : buildOverlapCard(first, data.memberCount);

  document.getElementById("overlap-row").replaceChildren(
    lead,
    ...rest.map((game) => buildOverlapCard(game, data.memberCount))
  );

  document.getElementById("overlap-shelf").hidden = false;

  wireShelf(
    document.getElementById("overlap-row"),
    document.getElementById("overlap-prev"),
    document.getElementById("overlap-next"),
    document.getElementById("overlap-edge")
  );
}

// One request feeds both recommendation shelves
async function renderRecommendationShelves() {
  const auth = await getAuthSession();
  const [data, library] = await Promise.all([
    getRecommendations(auth.activeGroupId),
    getLibrary().then((lib) => lib.games || []).catch(() => []),
  ]);
  renderOverlap(data);
  renderSale(data, library);
}

/* ---------- my groups ---------- */

function buildGroupCard(group) {
  const li = document.createElement("li");
  li.className = "shelf-card group-card";

  const link = document.createElement("a");
  link.className = "group-card-link";
  // Opens the group's most recent session until saved groups exist
  link.href = `groups.html?session=${encodeURIComponent(group.id)}`;

  const name = document.createElement("div");
  name.className = "group-card-name";
  name.textContent = group.groupName || "Unnamed group";

  const meta = document.createElement("div");
  meta.className = "group-card-meta";
  meta.textContent =
    `${group.memberCount} players - last played ${formatDate(group.playedAt)}`;

  link.append(name, meta);

  // Faces rather than just a number, so a group is recognisable at a glance
  const members = Array.isArray(group.members) ? group.members : [];
  if (members.length > 0) {
    const faces = document.createElement("div");
    faces.className = "group-faces";

    // Past a handful the row gets crowded, so the rest become a +N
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

    link.append(faces);
  }

  if (group.topPick) {
    const pick = document.createElement("div");
    pick.className = "group-card-pick";
    pick.textContent = `Last pick: ${group.topPick.name}`;
    link.append(pick);
  }

  li.append(link);
  return li;
}

async function renderGroups() {
  const history = await getPastSessions();
  const sessions = Array.isArray(history.sessions) ? history.sessions : [];

  // A group appears once per session it played, so keep only its latest
  const latest = new Map();
  for (const session of sessions) {
    const key = session.groupId || session.id;
    const seen = latest.get(key);
    if (!seen || session.playedAt > seen.playedAt) {
      latest.set(key, session);
    }
  }

  if (latest.size === 0) return;

  document.getElementById("group-row").replaceChildren(
    ...[...latest.values()]
      .sort((a, b) => b.playedAt.localeCompare(a.playedAt))
      .map(buildGroupCard)
  );

  document.getElementById("groups-shelf").hidden = false;

  wireShelf(
    document.getElementById("group-row"),
    document.getElementById("groups-prev"),
    document.getElementById("groups-next"),
    document.getElementById("groups-edge")
  );
}

document.addEventListener("DOMContentLoaded", () => {
  renderHeaderAccount();
  renderSidebar();

  // The friend picker lives on the lobby page, so starting a session just goes there
  document.getElementById("start-session").addEventListener("click", () => {
    window.location.href = "groups.html";
  });

  const toggle = document.getElementById("how-toggle");
  const panel = document.getElementById("how-it-works");
  toggle.addEventListener("click", () => {
    const open = panel.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(open));
  });

  // Each section stays hidden if its data isn't there, so one failure doesn't
  // take the others down with it
  renderResume().catch((err) =>
    console.error("Could not check for an open session:", err)
  );
  renderRecommendationShelves().catch((err) =>
    console.error("Could not load the recommendation shelves:", err)
  );
  renderGroups().catch((err) =>
    console.error("Could not load your groups:", err)
  );
});
