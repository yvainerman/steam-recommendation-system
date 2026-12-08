import { db, save } from "../db.js";
import { readMock } from "./mock.js";
import { getAppDetails, getOwnedGames } from "../steam.js";

const GENRE_LOOKUPS = 0;

// from mock-vote.js in frontend
export function hash(key) {
    let h = 2166136261;
    for (let i = 0; i < key.length; i += 1) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function standInLibrary(steamId) {
    const mock = readMock("library.json");
    if (steamId === mock.steamId) return mock.games;
    return mock.games.filter((game) => hash(`${steamId}:${game.appId}`) % 10 >= 3);
}

const inFlight = new Map();

export async function refreshLibrary(steamId) {
    if (inFlight.has(steamId)) return inFlight.get(steamId);

    const job = (async () => {
        const owned = await getOwnedGames(steamId);
        if (!owned) return null;
        const user = db.users[steamId];
        if (owned.length === 0 && user && user.dev) return null;

        const previous = new Map(((db.libraries[steamId] && db.libraries[steamId].games) || []).map((g) => [g.appId, g]));
        const byPlaytime = [...owned].sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
        const mostPlayed = new Set(byPlaytime.slice(0, GENRE_LOOKUPS).map((g) => g.appId));

        const games = [];
        for (const game of byPlaytime) {
            let genres = game.genres && game.genres.length > 0 ? game.genres : (previous.get(game.appId) || {}).genres || [];
            if (mostPlayed.has(game.appId)) {
                const details = await getAppDetails(game.appId);
                if (details && details.tags.length > 0) genres = details.tags;
            }
            games.push({ ...game, genres });
        }

        db.libraries[steamId] = { steamId, games, fetchedAt: new Date().toISOString() };
        save();
        return db.libraries[steamId];
    })();

    inFlight.set(steamId, job);
    try {
        return await job;
    } finally {
        inFlight.delete(steamId);
    }
}

export async function getLibraryGames(steamId) {
    const saved = db.libraries[steamId];
    if (saved) return saved.games;
    const fetched = await refreshLibrary(steamId);
    return fetched ? fetched.games : standInLibrary(steamId);
}
