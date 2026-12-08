import { hash } from "./libraries.js";
import { matchScore } from "./recommend.js";

export const GENRE_MS = 20000;
export const GENRE_OPTIONS = [
    "Co-op",
    "Shooter",
    "Survival",
    "Strategy",
    "Party",
    "Sandbox",
    "Horror",
    "Competitive",
];

export const VOTE_MS = 10000;
export const REVEAL_MS = 4000;
export const MAX_SEEDS = 8;
const VOTE_GRACE_MS = 500;
const BOT_IDLE_MS = 3000;

export const EMPTY_REASONS = {
    none: "No games fit everyone's budget and the host's settings.",
    one: "Only one game fits everyone's budget and the host's settings.",
};

export function roundName(size) {
    if (size === 2) return "Final";
    if (size === 4) return "Semifinals";
    if (size === 8) return "Quarterfinals";
    return `Round of ${size}`;
}

export function newGame(now) {
    return {
        version: 0,
        phase: "lobby",
        openedAt: now,
        players: {},
        seen: {},
        participants: [],
        pool: [],
        seeds: [],
        matches: [],
        current: -1,
        deadline: null,
        champion: null,
        emptyReason: null,
        genrePicks: {},
        recorded: false,
    };
}

export function syncPlayers(state, members) {
    for (const m of members) {
        if (!state.players[m.steamId]) {
            state.players[m.steamId] = {
                steamId: m.steamId,
                displayName: m.displayName,
                avatarUrl: m.avatarUrl,
                ready: false,
                budget: null,
            };
            state.version += 1;
        }
    }

    if (state.phase === "lobby") {
        const ids = new Set(members.map((m) => m.steamId));
        for (const id of Object.keys(state.players)) {
            if (!ids.has(id)) {
                delete state.players[id];
                state.version += 1;
            }
        }
    }
}

export function heartbeat(state, steamId, now) {
    state.seen[steamId] = now;
}

function isBot(state, steamId, now) {
    const seen = state.seen[steamId];
    return seen === undefined || now - seen > BOT_IDLE_MS;
}

export function setReady(state, steamId, { ready, budget }) {
    if (state.phase !== "lobby") return { ok: false, error: "The vote has already started." };
    const player = state.players[steamId];
    if (!player) return { ok: false, error: "You aren't in this session." };
    player.ready = Boolean(ready);
    if (budget !== undefined) player.budget = budget;
    state.version += 1;
    return { ok: true };
}

function bracketSize(count) {
    let size = 1;
    while (size * 2 <= Math.min(count, MAX_SEEDS)) size *= 2;
    return size;
}

function pairUp(games, roundSize) {
    const matches = [];
    for (let i = 0; i < games.length; i += 2) {
        matches.push({ roundSize, a: games[i], b: games[i + 1], votes: {}, startedAt: null, winner: null, tie: false });
    }
    return matches;
}

function seedOrder(size) {
    let order = [1];
    while (order.length < size) {
        const n = order.length * 2;
        order = order.flatMap((seed) => [seed, n + 1 - seed]);
    }
    return order;
}

function begin(state, index, at) {
    state.current = index;
    state.matches[index].startedAt = at;
    state.phase = "vote";
    state.deadline = at + VOTE_MS;
    state.version += 1;
}

export function start(state, pool, now) {
    if (state.phase !== "lobby") return { ok: false, error: "The vote has already started." };

    const ready = Object.values(state.players).filter((p) => p.ready);
    if (ready.length < 2) return { ok: false, error: "At least two players need to be ready." };

    state.participants = ready.map((p) => p.steamId);

    if (pool.length < 2) {
        state.phase = "empty";
        state.emptyReason = pool.length === 0 ? EMPTY_REASONS.none : EMPTY_REASONS.one;
        state.version += 1;
        return { ok: true };
    }

    state.pool = pool;
    seedBracket(state);
    begin(state, 0, now);
    return { ok: true };
}

function seedBracket(state) {
    const pickedGenres = [...new Set(Object.values(state.genrePicks).flat())];
    const memberCount = state.participants.length;

    const ranked = state.pool
        .map((game) => ({
            appId: game.appId,
            name: game.name,
            imageUrl: game.imageUrl,
            tags: game.tags,
            price: game.price,
            ownedBy: game.ownedBy,
            ownedByMemberCount: game.ownedByMemberCount,
            matchScore: matchScore(game, { memberCount, pickedGenres }),
        }))
        .sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));

    const size = bracketSize(ranked.length);
    state.seeds = ranked.slice(0, size);
    const order = seedOrder(size).map((seed) => state.seeds[seed - 1].appId);
    state.matches = pairUp(order, size);
    state.pool = [];
}

export function pickGenres(state, steamId, genres, now) {
    if (state.phase !== "genres") return { ok: false, error: "The genre question is over." };
    if (now > state.deadline + VOTE_GRACE_MS) return { ok: false, error: "Time's up." };
    if (!state.participants.includes(steamId)) return { ok: false, error: "You're watching this one." };
    if (state.genrePicks[steamId]) return { ok: false, error: "You already sent your genres." };
    const picks = [...new Set(genres || [])].filter((g) => GENRE_OPTIONS.includes(g));
    state.genrePicks[steamId] = picks;
    state.version += 1;
    return { ok: true };
}

function botGenres(state, until, now) {
    for (const id of state.participants) {
        if (state.genrePicks[id] || !isBot(state, id, now)) continue;
        const roll = hash(`${state.openedAt}:${id}:genres`);
        const at = state.deadline - GENRE_MS + 2000 + (roll % 6000);
        if (at > until) continue;
        const picks = GENRE_OPTIONS.filter((_, i) => hash(`${roll}:${i}`) % 3 === 0);
        state.genrePicks[id] = picks.length > 0 ? picks : [GENRE_OPTIONS[roll % GENRE_OPTIONS.length]];
        state.version += 1;
    }
}

export function vote(state, steamId, matchIndex, appId, now) {
    if (state.phase !== "vote" || state.current !== matchIndex) {
        return { ok: false, error: "That matchup is over." };
    }
    if (now > state.deadline + VOTE_GRACE_MS) return { ok: false, error: "Time's up." };
    if (!state.participants.includes(steamId)) return { ok: false, error: "You're watching this one." };

    const match = state.matches[matchIndex];
    if (match.votes[steamId]) return { ok: false, error: "You already voted." };
    if (appId !== match.a && appId !== match.b) return { ok: false, error: "Not in this matchup." };

    match.votes[steamId] = appId;
    state.version += 1;
    return { ok: true };
}

function botVotes(state, match, until, now) {
    for (const id of state.participants) {
        if (match.votes[id] || !isBot(state, id, now)) continue;
        const roll = hash(`${state.openedAt}:${id}:${state.current}`);
        const at = match.startedAt + 1500 + (roll % 7000);
        if (at > until) continue;
        match.votes[id] = (roll >> 4) % 2 === 0 ? match.a : match.b;
        state.version += 1;
    }
}

function reveal(state, at) {
    const match = state.matches[state.current];
    const counts = { [match.a]: 0, [match.b]: 0 };
    for (const appId of Object.values(match.votes)) counts[appId] += 1;

    if (counts[match.a] === counts[match.b]) {
        match.tie = true;
        const scoreA = state.seeds.find((g) => g.appId === match.a).matchScore;
        const scoreB = state.seeds.find((g) => g.appId === match.b).matchScore;
        if (scoreA !== scoreB) {
            match.winner = scoreA > scoreB ? match.a : match.b;
        } else {
            match.winner = hash(`${state.openedAt}:coin:${state.current}`) % 2 === 0 ? match.a : match.b;
        }
    } else {
        match.winner = counts[match.a] > counts[match.b] ? match.a : match.b;
    }

    state.phase = "reveal";
    state.deadline = at + REVEAL_MS;
    state.version += 1;
}

function next(state, at) {
    const index = state.current;
    if (index + 1 < state.matches.length) {
        begin(state, index + 1, at);
        return;
    }

    const roundSize = state.matches[index].roundSize;
    const winners = state.matches.filter((m) => m.roundSize === roundSize).map((m) => m.winner);
    if (winners.length === 1) {
        state.phase = "done";
        state.champion = winners[0];
        state.deadline = null;
        state.version += 1;
        return;
    }

    state.matches.push(...pairUp(winners, winners.length));
    begin(state, index + 1, at);
}

export function tick(state, now) {
    for (let guard = 0; guard < 200; guard += 1) {
        if (state.phase === "genres") {
            botGenres(state, Math.min(now, state.deadline), now);
            const allIn = state.participants.every((id) => state.genrePicks[id]);
            if (allIn) {
                seedBracket(state);
                begin(state, 0, Math.min(now, state.deadline));
            } else if (now >= state.deadline) {
                seedBracket(state);
                begin(state, 0, state.deadline);
            } else {
                return;
            }
        } else if (state.phase === "vote") {
            const match = state.matches[state.current];
            botVotes(state, match, Math.min(now, state.deadline), now);
            const allIn = state.participants.every((id) => match.votes[id]);
            if (allIn) reveal(state, Math.min(now, state.deadline));
            else if (now >= state.deadline) reveal(state, state.deadline);
            else return;
        } else if (state.phase === "reveal" && now >= state.deadline) {
            next(state, state.deadline);
        } else {
            return;
        }
    }
}

export function view(state, me, now) {
    const games = new Map(state.seeds.map((g) => [g.appId, g]));
    const match = state.current >= 0 ? state.matches[state.current] : null;
    const live = match && (state.phase === "vote" || state.phase === "reveal");
    const participants = new Set(state.participants);

    const players = Object.values(state.players).map((p) => ({
        steamId: p.steamId,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
        ready: p.ready,
        participant: participants.has(p.steamId),
        bot: p.steamId !== me && isBot(state, p.steamId, now),
        voted:
            state.phase === "genres"
                ? Boolean(state.genrePicks[p.steamId])
                : Boolean(live && match.votes[p.steamId]),
    }));

    const genres =
        state.phase === "genres"
            ? {
                options: GENRE_OPTIONS,
                myPicks: state.genrePicks[me] || null,
                sentCount: Object.keys(state.genrePicks).length,
                playerCount: state.participants.length,
            }
            : null;

    let current = null;
    if (live) {
        const sameRound = state.matches.filter((m) => m.roundSize === match.roundSize);
        current = {
            index: state.current,
            number: state.current + 1,
            total: state.seeds.length - 1,
            round: roundName(match.roundSize),
            roundMatch: sameRound.indexOf(match) + 1,
            roundMatches: match.roundSize / 2,
            a: games.get(match.a),
            b: games.get(match.b),
            myVote: match.votes[me] || null,
            votedCount: Object.keys(match.votes).length,
            voterCount: state.participants.length,
            result:
                state.phase === "reveal"
                    ? {
                        winner: match.winner,
                        tie: match.tie,
                        votersA: Object.keys(match.votes).filter((id) => match.votes[id] === match.a),
                        votersB: Object.keys(match.votes).filter((id) => match.votes[id] === match.b),
                    }
                    : null,
        };
    }

    const history = state.matches
        .filter((m) => m.winner !== null)
        .map((m) => {
            const votes = Object.values(m.votes);
            return {
                round: roundName(m.roundSize),
                a: games.get(m.a),
                b: games.get(m.b),
                winner: m.winner,
                tie: m.tie,
                votesA: votes.filter((v) => v === m.a).length,
                votesB: votes.filter((v) => v === m.b).length,
            };
        });

    const mine = state.players[me];
    return {
        version: state.version,
        phase: state.phase,
        serverNow: now,
        deadline: state.deadline,
        players,
        myReady: Boolean(mine && mine.ready),
        myBudget: mine ? mine.budget : null,
        amPlaying: participants.has(me),
        match: current,
        genres,
        history,
        champion: state.champion ? games.get(state.champion) : null,
        emptyReason: state.emptyReason,
    };
}
