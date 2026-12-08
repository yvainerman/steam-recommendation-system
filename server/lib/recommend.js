import { scoreLibrary, rankMap, catalogEntry } from "./model.js";

import { getAppDetails, getCachedAppDetails, getOnSale, getPopularMultiplayer, headerImageUrl } from "../steam.js";
import { getLibraryGames } from "./libraries.js";
import { DEFAULT_FILTERS } from "./sessionStore.js";

export const WEIGHTS = { owned: 0.4, genres: 0.3, playtime: 0.2, discount: 0.1 };

const GENRE_TAGS = {
    "Co-op": ["co-op", "local co-op", "online co-op"],
    Shooter: ["shooter", "fps", "looter shooter", "hero shooter", "tactical"],
    Survival: ["survival", "zombies"],
    Strategy: ["strategy", "tower defense", "rts", "moba"],
    Party: ["party", "casual", "social deduction"],
    Sandbox: ["sandbox", "open world", "crafting"],
    Horror: ["horror"],
    Competitive: ["competitive", "pvp", "battle royale", "sports", "moba"],
};

export function matchesGenre(tags, genre) {
    const wanted = GENRE_TAGS[genre] || [genre.toLowerCase()];
    return tags.some((tag) => wanted.includes(tag.toLowerCase()));
}

export function matchScore(game) {
    return game.matchScore || 0;
}

const MULTIPLAYER_TAGS = ["multiplayer", "multi-player", "co-op", "online co-op", "local co-op", "pvp", "online pvp"];

export function isMultiplayer(game) {
    return game.multiplayer || game.tags.some((tag) => MULTIPLAYER_TAGS.includes(tag.toLowerCase()));
}

export function passesTags(tags, filters) {
    const included = filters.includedTags || [];
    const excluded = filters.excludedTags || [];
    if (included.length > 0 && !tags.some((tag) => included.includes(tag))) return false;
    return !tags.some((tag) => excluded.includes(tag));
}

export function fitsBudget(price, budget) {
    if (budget === null || budget === undefined) return true;
    return ((price && price.current) || 0) <= budget;
}

export function passesOwnership(game, memberCount, maxBuyers) {
    if (maxBuyers === null || maxBuyers === undefined) return true;
    return memberCount - game.ownedByMemberCount <= maxBuyers;
}

export function describeOwnership(maxBuyers, memberCount) {
    if (maxBuyers === null || maxBuyers === undefined || maxBuyers >= memberCount) return null;
    if (maxBuyers <= 0) return "everyone owns it";
    return `at least ${memberCount - maxBuyers} of ${memberCount} own it`;
}

function tagPlaytime(libraries) {
    const minutes = {};
    for (const games of libraries) {
        for (const game of games) {
            for (const tag of game.genres || []) {
                minutes[tag] = (minutes[tag] || 0) + (game.playtimeMinutes || 0);
            }
        }
    }
    return minutes;
}

function playtimeAffinity(tags, minutes) {
    const most = Math.max(0, ...Object.values(minutes));
    if (most === 0 || tags.length === 0) return 0;
    const total = tags.reduce((sum, tag) => sum + (minutes[tag] || 0) / most, 0);
    return total / tags.length;
}

const TOP_PER_PLAYER = 20;

export async function candidateGames(steamIds) {
    const libraries = await Promise.all(steamIds.map((id) => getLibraryGames(id)));
    const ownedSets = libraries.map((games) => new Set(games.map((g) => g.appId)));
    const ranks = libraries.map((games) => rankMap(scoreLibrary(games)));

    const picked = new Set();

    for (const appId of ownedSets[0] || []) {
        if (ranks[0].has(appId) && ownedSets.every((owned) => owned.has(appId))) picked.add(appId);
    }

    ranks.forEach((playerRanks, p) => {
        [...playerRanks]
            .filter(([appId]) => !ownedSets[p].has(appId))
            .sort((a, b) => b[1] - a[1])
            .slice(0, TOP_PER_PLAYER)
            .forEach(([appId]) => picked.add(appId));
    });

    return [...picked].map((appId) => {
        const info = catalogEntry(appId) || {};
        const ownedBy = steamIds.filter((id, i) => ownedSets[i].has(appId));
        const groupScore = ranks.reduce((sum, r) => sum + (r.get(appId) || 0), 0);
        return {
            appId,
            name: info.name || String(appId),
            imageUrl: headerImageUrl(appId),
            tags: info.tags || [],
            price: info.price || null,
            multiplayer: true, // only recommendable games
            ownedBy,
            ownedByMemberCount: ownedBy.length,
            matchScore: Math.round((groupScore / steamIds.length) * 100),
        };
    });
}

export async function votePool(session, players) {
    const filters = { ...DEFAULT_FILTERS, ...session.filters };
    const ids = players.map((p) => p.steamId);
    const budgets = new Map(players.map((p) => [p.steamId, p.budget]));

    const games = await candidateGames(ids);
    return games.filter(
        (game) =>
            isMultiplayer(game) &&
            ids.every((id) => game.ownedBy.includes(id) || fitsBudget(game.price, budgets.get(id))) &&
            passesTags(game.tags, filters)
    );
}

export const SCORING_METHOD = "weighted-v1";
const MAX_GROUP_RESULTS = 20;

export async function groupResults(session, { relaxed = false } = {}) {
    const filters = { ...DEFAULT_FILTERS, ...session.filters };
    const ids = session.members.map((m) => m.steamId);
    const budgets = new Map(session.members.map((m) => [m.steamId, m.budget ?? null]));
    const pickedGenres = session.vote ? [...new Set(Object.values(session.vote.genrePicks || {}).flat())] : [];

    const scored = (await candidateGames(ids)).map((game) => ({
        ...game,
        matchScore: matchScore(game, { memberCount: ids.length, pickedGenres }),
    }));

    const fits = scored
        .filter(
            (game) =>
                isMultiplayer(game) &&
                ids.every((id) => game.ownedBy.includes(id) || fitsBudget(game.price, budgets.get(id))) &&
                passesTags(game.tags, filters) &&
                (relaxed || passesOwnership(game, ids.length, filters.maxBuyers))
        )
        .sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));

    let ordered = fits;
    const champion = session.bracket && session.bracket.champion;
    const winner = champion ? scored.find((game) => game.appId === champion) : null;
    if (winner) ordered = [winner, ...fits.filter((game) => game.appId !== champion)];

    const response = {
        playSessionId: session.id,
        groupName: session.groupName,
        memberCount: ids.length,
        members: session.members.map((m) => ({
            steamId: m.steamId,
            displayName: m.displayName,
            avatarUrl: m.avatarUrl,
        })),
        generatedAt: new Date().toISOString(),
        scoringMethod: SCORING_METHOD,
        filters,
        results: ordered.slice(0, MAX_GROUP_RESULTS).map((game, i) => ({
            rank: i + 1,
            appId: game.appId,
            name: game.name,
            matchScore: game.matchScore,
            ownedByMemberCount: game.ownedByMemberCount,
            ownedBy: game.ownedBy,
            price: game.price,
            tags: game.tags,
        })),
    };
    if (relaxed) response.relaxedFilter = describeOwnership(filters.maxBuyers, ids.length);
    return response;
}

const MAX_PERSONAL_RESULTS = 12;
export async function personalRecommendations(steamId) {
    const library = await getLibraryGames(steamId);
    const owned = new Set(library.map((g) => g.appId));

    const minutes = tagPlaytime([library]);
    const topGenres = Object.keys(minutes)
        .filter((tag) => minutes[tag] > 0)
        .sort((a, b) => minutes[b] - minutes[a])
        .slice(0, 5)
        .map((tag) => tag.toLowerCase());

    const pool = new Map();
    const [popular, onSale] = await Promise.all([getPopularMultiplayer(), getOnSale()]);
    for (const game of [...popular.games, ...onSale.games]) {
        if (!owned.has(game.appId) && !pool.has(game.appId)) pool.set(game.appId, game);
    }

    const scored = [];
    for (const game of pool.values()) {
        const details = await getAppDetails(game.appId);
        const tags = details && details.tags.length > 0 ? details.tags : game.tags || [];
        const price = (details && details.price) || game.price || null;
        const genreMatches = tags.filter((tag) => topGenres.includes(tag.toLowerCase())).length;
        const discountBonus = ((price && price.discountPercent) || 0) / 100;
        scored.push({ appId: game.appId, name: game.name, tags, price, score: genreMatches + discountBonus });
    }

    scored.sort((a, b) => b.score - a.score);
    return {
        games: scored.slice(0, MAX_PERSONAL_RESULTS).map(({ score, ...game }) => game),
    };
}
