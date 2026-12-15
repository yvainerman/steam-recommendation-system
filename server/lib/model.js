import fs from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";

const DIR = path.join(import.meta.dirname, "..", "model");
const model = JSON.parse(fs.readFileSync(path.join(DIR, "model.json"), "utf8"));

const K = model.k;
const N = model.games.length;
const factors = new Float64Array(N * K);
const weights = new Float64Array(N);
const popularity = new Float64Array(N);
const rowOf = new Map();

model.games.forEach((game, i) => {
    rowOf.set(game.appid, i);
    weights[i] = game.weight;
    popularity[i] = game.players;
    for (let f = 0; f < K; f++) factors[i * K + f] = game.factors[f];
});

const catalog = new Map(model.games.map((g) => [g.appid, { name: g.name, tags: [], price: null }]));
const rows = parse(fs.readFileSync(path.join(DIR, "games_catalog.csv")), { columns: true, skip_empty_lines: true });
for (const row of rows) {
    const appId = Number(row.appid);
    if (!catalog.has(appId)) continue;
    const usd = parseFloat(row.price_usd);
    catalog.set(appId, {
        name: row.name,
        tags: row.tags ? row.tags.split(", ").slice(0, 6) : [],
        price: Number.isFinite(usd) ? { currency: "USD", current: usd, original: usd, discountPercent: 0 } : null,
    });
}
console.log(`Model loaded: ${N} games, k = ${K}`);

export function catalogEntry(appId) {
    return catalog.get(appId) || null;
}

export function scoreLibrary(games) {
    const row = new Float64Array(N);
    const playtimeHidden = games.every((g) => !g.playtimeMinutes);
    let any = false;

    for (const g of games) {
        const i = rowOf.get(g.appId);
        if (i === undefined) continue;
        if (playtimeHidden) row[i] = 1;
        else if (g.playtimeMinutes >= model.min_minutes) row[i] = Math.log1p(g.playtimeMinutes / 60);
        else continue;
        any = true;
    }

    if (!any) return Float64Array.from(popularity);

    const player = new Float64Array(K);
    for (let i = 0; i < N; i++) {
        if (!row[i]) continue;
        const w = row[i] * weights[i];
        for (let f = 0; f < K; f++) player[f] += w * factors[i * K + f];
    }

    const scores = new Float64Array(N);
    for (let i = 0; i < N; i++) {
        let s = 0;
        for (let f = 0; f < K; f++) s += factors[i * K + f] * player[f];
        scores[i] = s;
    }
    return scores;
}

export function rankMap(scores) {
    const recommendable = [];
    for (let i = 0; i < N; i++) if (model.games[i].recommendable) recommendable.push(i);
    recommendable.sort((a, b) => scores[a] - scores[b]);

    const ranks = new Map();
    const last = Math.max(recommendable.length - 1, 1);
    recommendable.forEach((i, pos) => ranks.set(model.games[i].appid, pos / last));
    return ranks;
}
