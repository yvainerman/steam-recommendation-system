// Stand-in for the server side of the live group vote. The real backend should
// own all of this - the clock, the tallies, moving the bracket on - so every
// player sees the same thing. Nothing in here touches the network or the DOM:
// api.js loads the data and stores the state, and the tests drive it directly
// with a fake clock.
//
// Flow: lobby (players set a budget and ready up) -> host starts -> a genres
// phase (everyone picks the genres they're in the mood for; GENRE_MS, or until
// everyone has sent theirs) -> for each matchup, a vote phase (VOTE_MS, or
// until everyone has voted) then a reveal phase (REVEAL_MS) -> next matchup,
// round by round -> done

// The genres question. Its answers are kept for the backend to curate the
// games with; for now the bracket is built the same either way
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
// Votes this late still count, so a click at 0.1s isn't lost to latency
const VOTE_GRACE_MS = 500;
// A player whose tab hasn't checked in for this long is played by a bot
const BOT_IDLE_MS = 3000;

// FNV-1a, so bot choices and coin flips are stable for a given game
export function hash(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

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
    seeds: [],
    matches: [],
    current: -1,
    deadline: null,
    champion: null,
    emptyReason: null,
    // steamId -> the genres they picked, once they've sent them
    genrePicks: {},
  };
}

// Keeps the player list in step with the session as people join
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

function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Largest power of two that fits, so every round pairs up evenly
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

function begin(state, index, at) {
  state.current = index;
  state.matches[index].startedAt = at;
  state.phase = "vote";
  state.deadline = at + VOTE_MS;
  state.version += 1;
}

// candidates already passed the host's filters; this applies the budgets of
// whoever is ready, since they're the ones playing
export function start(state, candidates, now, random = Math.random) {
  if (state.phase !== "lobby") return { ok: false, error: "The vote has already started." };

  const ready = Object.values(state.players).filter((p) => p.ready);
  if (ready.length < 2) return { ok: false, error: "At least two players need to be ready." };

  state.participants = ready.map((p) => p.steamId);

  // Every ready player who'd have to buy a game has to be able to afford it
  const pool = candidates.filter((game) =>
    ready.every(
      (p) =>
        (game.ownedBy || []).includes(p.steamId) ||
        p.budget === null ||
        ((game.price && game.price.current) || 0) <= p.budget
    )
  );

  const seeds = shuffle(pool, random).slice(0, bracketSize(pool.length));
  if (seeds.length < 2) {
    state.phase = "empty";
    state.emptyReason =
      pool.length === 0
        ? "No games fit everyone's budget and the host's settings."
        : "Only one game fits everyone's budget and the host's settings.";
    state.version += 1;
    return { ok: true };
  }

  state.seeds = seeds;
  state.matches = pairUp(seeds.map((g) => g.appId), seeds.length);
  // The genres question comes first; the first matchup starts after it
  state.phase = "genres";
  state.genrePicks = {};
  state.deadline = now + GENRE_MS;
  state.version += 1;
  return { ok: true };
}

// One player's answer to the genres question: any number of the options,
// none included. Sent once; the matchups start when everyone has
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

// Bots answer a few seconds in, with two or three genres each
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

// Bots vote at a stable, random-looking moment in the window, and about one in
// ten sit a matchup out so the timer running down gets exercised too
function botVotes(state, match, until, now) {
  for (const id of state.participants) {
    if (match.votes[id] || !isBot(state, id, now)) continue;
    const roll = hash(`${state.openedAt}:${id}:${state.current}`);
    if (roll % 10 === 0) continue;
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
    match.winner = hash(`${state.openedAt}:coin:${state.current}`) % 2 === 0 ? match.a : match.b;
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

// Moves the game along to wherever it should be at `now`. Phases are timed off
// each other's deadlines rather than off `now`, so a tab that was asleep (or a
// test that jumps the clock) catches up through every phase it missed
export function tick(state, now, { bots = true, botBudget = () => null } = {}) {
  if (state.phase === "lobby" && bots) {
    for (const player of Object.values(state.players)) {
      if (player.ready || !isBot(state, player.steamId, now)) continue;
      const delay = 1500 + (hash(`${state.openedAt}:ready:${player.steamId}`) % 3000);
      if (now >= state.openedAt + delay) {
        player.ready = true;
        player.budget = botBudget(player.steamId);
        state.version += 1;
      }
    }
  }

  for (let guard = 0; guard < 200; guard += 1) {
    if (state.phase === "genres") {
      if (bots) botGenres(state, Math.min(now, state.deadline), now);
      const allIn = state.participants.every((id) => state.genrePicks[id]);
      if (allIn) begin(state, 0, Math.min(now, state.deadline));
      else if (now >= state.deadline) begin(state, 0, state.deadline);
      else return;
    } else if (state.phase === "vote") {
      const match = state.matches[state.current];
      if (bots) botVotes(state, match, Math.min(now, state.deadline), now);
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

// What one player is allowed to see. Budgets stay private, and who voted for
// which game stays hidden until the reveal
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
    // Voted on this matchup, or during the genres question, sent their genres
    voted:
      state.phase === "genres"
        ? Boolean(state.genrePicks[p.steamId])
        : Boolean(live && match.votes[p.steamId]),
  }));

  // The genres question: the options, and what this player sent (null until
  // they have). Nobody sees anyone else's picks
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
