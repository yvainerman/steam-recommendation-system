// Capsule art, shared by the library grid and the sidebar list so a game looks
// the same in both places

export const PLACEHOLDER_ART = "assets/game-placeholder.svg";

// Recommendations come back as appIds without art, so the capsule is derived
export function steamHeaderArt(appId) {
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
}

// The 600x900 portrait capsule, which is what the client's library grid uses
export function steamPortraitArt(appId) {
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`;
}

// Wraps a bare {appId, name} so it can go through artFor like a library game
export function appAsGame(appId, name) {
  return { appId, name, imageUrl: steamHeaderArt(appId) };
}

export function appAsPortrait(appId, name) {
  return { appId, name, imageUrl: steamPortraitArt(appId) };
}

// A wall of identical grey placeholders reads as broken, so games without real
// store art get a colour of their own. Derived from the appId, so a game keeps
// the same one between loads and between the two views
export function fallbackArt(game, className) {
  const hue = (game.appId * 47) % 360;

  const tile = document.createElement("div");
  tile.className = `${className} art-fallback`;
  tile.style.background =
    `linear-gradient(140deg, hsl(${hue} 42% 32%), hsl(${(hue + 40) % 360} 46% 18%))`;

  const label = document.createElement("span");
  // Initials keep the tile legible once it shrinks to sidebar size
  label.textContent = (game.name || "?")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 2)
    .toUpperCase();

  tile.append(label);
  return tile;
}

export function artFor(game, className) {
  if (!game.imageUrl || game.imageUrl === PLACEHOLDER_ART) {
    return fallbackArt(game, className);
  }

  const img = document.createElement("img");
  img.className = className;
  img.src = game.imageUrl;
  img.alt = "";
  // Real Steam CDN art can 404 for delisted apps, so swap in a coloured tile
  img.addEventListener("error", () => {
    img.replaceWith(fallbackArt(game, className));
  });
  img.loading = "lazy";
  return img;
}
