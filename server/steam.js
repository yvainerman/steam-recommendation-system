import { db, save } from "./db.js";
import { readMock } from "./lib/mock.js";

const API_KEY = process.env.STEAM_API_KEY;
const HOUR = 60 * 60 * 1000;
const DETAILS_TTL = 24 * HOUR;
const LIST_TTL = 6 * HOUR;
const POPULAR_COUNT = 20;
const FREE = { currency: "USD", current: 0, original: 0, discountPercent: 0 };

export function headerImageUrl(appId) {
    return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;
}

async function fetchJSON(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
        const err = new Error(`${res.status} from ${new URL(url).host}`);
        err.status = res.status;
        throw err;
    }
    return res.json();
}

let lastWarning = 0;
function warn(what, err) {
    if (Date.now() - lastWarning < 60000) return;
    lastWarning = Date.now();
    console.warn(`Steam call failed (${what}): ${err.message}. Using cached or mock data.`);
}

const inFlight = new Map();

async function cachedCall(key, ttl, load) {
    const entry = db.steamCache[key];
    if (entry && Date.now() - entry.fetchedAt < ttl) return entry.value;
    if (inFlight.has(key)) return inFlight.get(key);

    const job = (async () => {
        const value = await load();
        db.steamCache[key] = { value, fetchedAt: Date.now() };
        save();
        return value;
    })();

    inFlight.set(key, job);
    try {
        return await job;
    } finally {
        inFlight.delete(key);
    }
}

function cachedOrMock(key, mock) {
    const entry = db.steamCache[key];
    return entry ? entry.value : mock();
}

export async function getOwnedGames(steamId) {
    if (!API_KEY) return null;
    const url =
        "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/" +
        `?key=${API_KEY}&steamid=${encodeURIComponent(steamId)}` +
        "&include_appinfo=1&include_played_free_games=1&format=json";

    try {
        const data = await fetchJSON(url);
        const games = (data.response && data.response.games) || [];
        return games.map((game) => ({
            appId: game.appid,
            name: game.name,
            imageUrl: headerImageUrl(game.appid),
            genres: [],
            playtimeMinutes: game.playtime_forever || 0,
        }));
    } catch (err) {
        warn("owned games", err);
        return null;
    }
}

let storeBlockedUntil = 0;

function parseAppDetails(appId, data) {
    const genres = (data.genres || []).map((g) => g.description);
    const categories = (data.categories || []).map((c) => c.description);

    const multiplayer = categories.includes("Multi-player");
    const coop = categories.some((c) => c.includes("Co-op"));
    const pvp = categories.some((c) => c.includes("PvP"));

    const tags = [...genres];
    if (coop) tags.push("Co-op");
    if (multiplayer) tags.push("Multiplayer");
    if (pvp) tags.push("PvP");

    let price = null;
    if (data.is_free) {
        price = { ...FREE };
    } else if (data.price_overview) {
        const p = data.price_overview;
        price = {
            currency: p.currency,
            current: p.final / 100,
            original: p.initial / 100,
            discountPercent: p.discount_percent,
        };
    }

    return {
        appId,
        name: data.name,
        tags: [...new Set(tags)],
        price,
        multiplayer: multiplayer || coop || pvp,
    };
}

async function fetchAppDetails(appId) {
    if (Date.now() < storeBlockedUntil) throw new Error("waiting out the store's rate limit");

    let data;
    try {
        data = await fetchJSON(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us`);
    } catch (err) {
        if (err.status === 429 || err.status === 403) storeBlockedUntil = Date.now() + 60000;
        throw err;
    }
    if (data === null) {
        storeBlockedUntil = Date.now() + 60000;
        throw new Error("rate limited by the store");
    }

    const entry = data[appId];
    if (!entry || !entry.success || !entry.data) return null;
    return parseAppDetails(appId, entry.data);
}

export async function getAppDetails(appId) {
    const key = `app:${appId}`;
    try {
        return await cachedCall(key, DETAILS_TTL, () => fetchAppDetails(appId));
    } catch (err) {
        warn(`details for ${appId}`, err);
        return cachedOrMock(key, () => mockCatalog().get(appId) || null);
    }
}

export function getCachedAppDetails(appId) {
    return cachedOrMock(`app:${appId}`, () => mockCatalog().get(appId) || null);
}

// SteamSpy prices are strings in cents
function steamSpyPrice(game) {
    const current = Number(game.price || 0) / 100;
    const original = Number(game.initialprice || game.price || 0) / 100;
    return { currency: "USD", current, original, discountPercent: Number(game.discount || 0) };
}

async function loadPopular() {
    const data = await fetchJSON("https://steamspy.com/api.php?request=tag&tag=Multiplayer");
    const top = Object.values(data)
        .sort((a, b) => (b.ccu || 0) - (a.ccu || 0))
        .slice(0, POPULAR_COUNT);
    if (top.length === 0) throw new Error("SteamSpy returned no games");

    const games = [];
    for (const [i, game] of top.entries()) {
        const details = await getAppDetails(game.appid);
        games.push({
            rank: i + 1,
            appId: game.appid,
            name: game.name,
            tags: details ? details.tags : [],
            price: (details && details.price) || steamSpyPrice(game),
        });
    }
    return { games };
}

export async function getPopularMultiplayer() {
    try {
        return await cachedCall("popular", LIST_TTL, loadPopular);
    } catch (err) {
        warn("popular games", err);
        return cachedOrMock("popular", () => readMock("popular-multiplayer.json"));
    }
}

async function loadOnSale() {
    const data = await fetchJSON("https://store.steampowered.com/api/featuredcategories?cc=us");
    // type 0 is a game; other types are bundles and packages
    const items = ((data.specials && data.specials.items) || []).filter((item) => item.type === 0);
    if (items.length === 0) throw new Error("the store returned no specials");

    const seen = new Set();
    const games = [];
    for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        games.push({
            appId: item.id,
            name: item.name,
            tags: [],
            price: {
                currency: item.currency || "USD",
                current: item.final_price / 100,
                original: item.original_price / 100,
                discountPercent: item.discount_percent,
            },
        });
    }
    return { games };
}

// { games: [{ appId, name, tags[], price }] }
export async function getOnSale() {
    try {
        return await cachedCall("onSale", LIST_TTL, loadOnSale);
    } catch (err) {
        warn("games on sale", err);
        return cachedOrMock("onSale", () => readMock("for-you.json"));
    }
}

function fullPrice(price) {
    if (!price) return null;
    return {
        currency: price.currency || "USD",
        current: price.current || 0,
        original: price.original ?? price.current ?? 0,
        discountPercent: price.discountPercent || 0,
    };
}

let catalog = null;

function mockCatalog() {
    if (catalog) return catalog;
    catalog = new Map();

    const add = (games, { multiplayer }) => {
        for (const game of games) {
            const old = catalog.get(game.appId) || {};
            catalog.set(game.appId, {
                appId: game.appId,
                name: game.name,
                tags: game.tags || game.genres || old.tags || [],
                price: fullPrice(game.price) || old.price || null,
                multiplayer: multiplayer || old.multiplayer || false,
            });
        }
    };

    add(readMock("library.json").games, { multiplayer: false });
    add(readMock("survey-deck.json").cards, { multiplayer: true });
    add(readMock("popular-multiplayer.json").games, { multiplayer: true });
    add(readMock("for-you.json").games, { multiplayer: false });
    add(readMock("recommendations.json").results, { multiplayer: true });
    return catalog;
}
