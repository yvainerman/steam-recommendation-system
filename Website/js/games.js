import { getLibrary } from "./api.js";
import { artFor } from "./art.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

requireLogin();

// Flat grid for now. Sorting, search, and the per-game "exclude from
// recommendations" toggle come later
function renderGame(game) {
  const item = document.createElement("li");
  item.className = "library-item";

  const body = document.createElement("div");
  body.className = "library-body";

  const name = document.createElement("div");
  name.className = "library-name";
  name.textContent = game.name;

  const genres = document.createElement("ul");
  genres.className = "library-genres";
  for (const genre of game.genres || []) {
    const chip = document.createElement("li");
    chip.className = "chip";
    chip.textContent = genre;
    genres.append(chip);
  }

  body.append(name, genres);
  item.append(artFor(game, "library-art"), body);
  return item;
}

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();

  const list = document.getElementById("library-list");
  const count = document.getElementById("library-count");
  const status = document.getElementById("library-status");

  try {
    const { games } = await getLibrary();

    if (!games || games.length === 0) {
      status.textContent =
        "No games found. Your Steam profile may be set to private.";
      return;
    }

    count.textContent = `${games.length} ${games.length === 1 ? "game" : "games"}`;
    list.append(...games.map(renderGame));
    status.hidden = true;
  } catch (err) {
    console.error("Could not load the game library:", err);
    status.textContent = "Could not load your games. Try reloading the page.";
  }
});
