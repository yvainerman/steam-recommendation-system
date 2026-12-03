// Tests for the live group vote. Runs in plain Node, no install needed:
//
//   node --test Website/tests/
//
// The browser bits (fetch, localStorage, sessionStorage) are stubbed so
// js/api.js runs against the real mock JSON, and the mock's clock is swapped
// for one these tests move by hand, so a 10 second timer takes no time at all

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    clear: () => data.clear(),
  };
}

globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();
globalThis.fetch = async (url) => {
  const body = await readFile(path.join(SITE, url), "utf8");
  return { ok: true, json: async () => JSON.parse(body) };
};
console.log = () => {};

const api = await import("../js/api.js");
const { VOTE_MS, REVEAL_MS, GENRE_MS, GENRE_OPTIONS } = await import("../js/mock-vote.js");

const HOST = "76561190000000001";
let now = 0;
let sessionId = null;
let guests = [];

// Acts as one member, the way a dev tab opened with ?as= does
function as(steamId) {
  if (steamId === HOST) sessionStorage.removeItem("womm.devPlayingAs");
  else sessionStorage.setItem("womm.devPlayingAs", steamId);
}

function advance(ms) {
  now += ms;
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  now = 1_000_000;
  api.devSetClock(() => now);
  api.devSetBots(false);

  // The host starts alone, then three players join through the invite link
  const roster = JSON.parse(await readFile(path.join(SITE, "mock/guests.json"), "utf8"));
  guests = roster.guests.slice(0, 3).map((g) => g.steamId);
  as(HOST);
  const created = await api.createPlaySession();
  sessionId = created.id;
  for (const id of guests) {
    as(id);
    await api.joinPlaySession(sessionId);
  }
  as(HOST);
  // Wide-open settings, so budgets are the only thing shrinking the pool
  await api.setSessionFilters(sessionId, { maxBuyers: null, includedTags: [], excludedTags: [] });
});

// From a view on the genres question, lets its timer run out
async function startPastGenresFrom(view) {
  advance(view.deadline - now);
  return api.getVote(sessionId);
}

// Starts the vote as the host and lets the genres question time out, so the
// first matchup is open (its timer starting now)
async function startPastGenres() {
  as(HOST);
  let view = await api.startVote(sessionId);
  assert.equal(view.phase, "genres");
  advance(GENRE_MS);
  view = await api.getVote(sessionId);
  assert.equal(view.phase, "vote");
  return view;
}

async function readyEveryone(budget = null) {
  for (const id of [HOST, ...guests]) {
    as(id);
    await api.setVoteReady(sessionId, { ready: true, budget });
  }
  as(HOST);
}

test("starts in the lobby with every member listed", async () => {
  const view = await api.getVote(sessionId);
  assert.equal(view.phase, "lobby");
  assert.equal(view.players.length, 4);
  assert.ok(view.players.every((p) => !p.ready));
});

test("only the host can start, and only with two players ready", async () => {
  as(HOST);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  await assert.rejects(api.startVote(sessionId), /two players/);

  as(guests[0]);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  await assert.rejects(api.startVote(sessionId), /Only the host/);

  as(HOST);
  let view = await api.startVote(sessionId);
  assert.equal(view.phase, "genres");
  view = await startPastGenresFrom(view);
  assert.equal(view.phase, "vote");
  assert.equal(view.deadline, now + VOTE_MS);
  assert.equal(view.match.number, 1);
  assert.equal(view.match.total, 7, "8 games make 7 matchups");
  assert.equal(view.match.round, "Quarterfinals");
});

test("budgets stay private", async () => {
  await readyEveryone(20);
  as(guests[0]);
  const view = await api.getVote(sessionId);
  assert.equal(view.myBudget, 20);
  assert.ok(view.players.every((p) => !("budget" in p)));
});

test("who voted for what stays hidden until the reveal", async () => {
  await readyEveryone();
  let view = await startPastGenres();
  const { index, a } = view.match;

  as(guests[0]);
  view = await api.castVote(sessionId, index, a.appId);
  assert.equal(view.match.myVote, a.appId);
  assert.equal(view.match.votedCount, 1);
  assert.equal(view.match.result, null);
  assert.equal(view.players.find((p) => p.steamId === guests[0]).voted, true);
});

test("the reveal comes early once everyone has voted", async () => {
  await readyEveryone();
  let view = await startPastGenres();
  const { index, a, b } = view.match;

  for (const [id, pick] of [[HOST, a], [guests[0], a], [guests[1], a], [guests[2], b]]) {
    as(id);
    view = await api.castVote(sessionId, index, pick.appId);
  }

  assert.equal(view.phase, "reveal");
  assert.equal(view.match.result.winner, a.appId);
  assert.equal(view.match.result.tie, false);
  assert.equal(view.match.result.votersA.length, 3);
  assert.equal(view.match.result.votersB.length, 1);
});

test("the timer running out reveals with whoever voted", async () => {
  await readyEveryone();
  let view = await startPastGenres();
  const { index, b } = view.match;

  await api.castVote(sessionId, index, b.appId);
  advance(VOTE_MS);
  view = await api.getVote(sessionId);

  assert.equal(view.phase, "reveal");
  assert.equal(view.match.result.winner, b.appId);
});

test("a tie is settled by a coin flip", async () => {
  await readyEveryone();
  let view = await startPastGenres();
  advance(VOTE_MS);
  view = await api.getVote(sessionId);

  assert.equal(view.match.result.tie, true);
  assert.ok([view.match.a.appId, view.match.b.appId].includes(view.match.result.winner));
});

test("late and double votes are refused", async () => {
  await readyEveryone();
  const view = await startPastGenres();
  const { index, a, b } = view.match;

  await api.castVote(sessionId, index, a.appId);
  await assert.rejects(api.castVote(sessionId, index, b.appId), /already voted/);

  as(guests[0]);
  advance(VOTE_MS + 1000);
  await assert.rejects(api.castVote(sessionId, index, a.appId), /over|Time/);
});

test("players who weren't ready watch instead of voting", async () => {
  as(HOST);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  as(guests[0]);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  const view = await startPastGenres();

  as(guests[1]);
  await assert.rejects(api.castVote(sessionId, view.match.index, view.match.a.appId), /watching/);
});

test("a free-only budget keeps paid games out unless that player owns them", async () => {
  await readyEveryone(0);
  const view = await startPastGenres();
  const seeds = [view.match.a, view.match.b];
  for (const game of seeds) {
    const everyoneOwns = game.ownedBy.length === 4;
    assert.ok(!game.price.current || everyoneOwns, `${game.name} shouldn't be in a free-only bracket`);
  }
});

test("no games fitting ends in the empty state, and the host can reset", async () => {
  await api.setSessionFilters(sessionId, { includedTags: ["Not A Real Tag"] });
  await readyEveryone();
  let view = await api.startVote(sessionId);
  assert.equal(view.phase, "empty");
  assert.match(view.emptyReason, /No games fit/);

  view = await api.resetVote(sessionId);
  assert.equal(view.phase, "lobby");
});

test("a full game with bots runs to a champion and marks everyone done", async () => {
  api.devSetBots(true);
  as(HOST);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  // Bots ready up a few seconds after the room opens
  advance(5000);
  let view = await api.startVote(sessionId);
  assert.equal(view.players.filter((p) => p.ready).length, 4);

  // The host votes left every time; the bots do their own thing
  for (let guard = 0; guard < 50 && view.phase !== "done"; guard += 1) {
    if (view.phase === "genres" && !view.genres.myPicks) {
      view = await api.pickVoteGenres(sessionId, ["Co-op"]);
    }
    if (view.phase === "vote" && !view.match.myVote) {
      view = await api.castVote(sessionId, view.match.index, view.match.a.appId);
    }
    advance(view.phase === "reveal" ? REVEAL_MS : VOTE_MS);
    view = await api.getVote(sessionId);
  }

  assert.equal(view.phase, "done");
  assert.ok(view.champion, "there's a champion");
  assert.equal(view.history.length, 7);

  const session = await api.getPlaySession(sessionId);
  assert.ok(session.members.every((m) => m.surveyDone));
  assert.equal(session.bracket.champion, view.champion.appId);

  // The win shows up in "Recent group picks" for everyone who played
  const { picks } = await api.getMyGroupPicks();
  assert.equal(picks.length, 1);
  assert.equal(picks[0].game.appId, view.champion.appId);
  assert.equal(picks[0].playerCount, 4);
});

test("no group picks until a vote has been finished", async () => {
  const { picks } = await api.getMyGroupPicks();
  assert.deepEqual(picks, []);
});

test("opening the invite link twice doesn't add someone twice", async () => {
  as(guests[0]);
  await api.joinPlaySession(sessionId);
  as(HOST);
  const session = await api.getPlaySession(sessionId);
  assert.equal(session.members.length, 4);
  assert.equal(session.members.filter((m) => m.steamId === guests[0]).length, 1);
});

test("an invite link stops working once the session is full or finished", async () => {
  // More test players until it's at the cap
  let session = await api.getPlaySession(sessionId);
  while (session.members.length < api.SESSION_CAPACITY) {
    assert.ok(await api.devAddMockPlayer(sessionId));
    session = await api.getPlaySession(sessionId);
  }
  assert.equal(session.members.length, api.SESSION_CAPACITY);
  assert.match(api.joinBlockedReason(session, "someone-new"), /full/);
  assert.equal(await api.devAddMockPlayer(sessionId), null);
  // Anyone already in can always get back in
  assert.equal(api.joinBlockedReason(session, guests[0]), null);

  await api.closePlaySession(sessionId);
  session = await api.getPlaySession(sessionId);
  assert.match(api.joinBlockedReason(session, "someone-new"), /finished/);
});

/* ---------- the genres question ---------- */

test("the vote opens with the genres question", async () => {
  await readyEveryone();
  const view = await api.startVote(sessionId);
  assert.equal(view.phase, "genres");
  assert.equal(view.deadline, now + GENRE_MS);
  assert.equal(view.match, null);
  assert.deepEqual(view.genres.options, GENRE_OPTIONS);
  assert.equal(view.genres.options.length, 8);
  assert.equal(view.genres.myPicks, null);
  assert.equal(view.genres.sentCount, 0);
  assert.equal(view.genres.playerCount, 4);
});

test("genre picks stay private, and a player lights up once they've sent theirs", async () => {
  await readyEveryone();
  await api.startVote(sessionId);

  as(guests[0]);
  let view = await api.pickVoteGenres(sessionId, ["Co-op", "Horror", "Co-op", "Not a genre"]);
  assert.deepEqual(view.genres.myPicks, ["Co-op", "Horror"], "repeats and unknowns are dropped");

  as(HOST);
  view = await api.getVote(sessionId);
  assert.equal(view.genres.myPicks, null, "the host hasn't sent theirs and can't see anyone else's");
  assert.equal(view.genres.sentCount, 1);
  assert.equal(view.players.find((p) => p.steamId === guests[0]).voted, true);
  assert.equal(view.players.find((p) => p.steamId === HOST).voted, false);
});

test("picking no genres at all is allowed", async () => {
  await readyEveryone();
  await api.startVote(sessionId);
  const view = await api.pickVoteGenres(sessionId, []);
  assert.deepEqual(view.genres.myPicks, []);
});

test("the first matchup starts as soon as everyone has sent their genres", async () => {
  await readyEveryone();
  await api.startVote(sessionId);
  let view = null;
  for (const id of [HOST, ...guests]) {
    as(id);
    view = await api.pickVoteGenres(sessionId, ["Party"]);
  }
  assert.equal(view.phase, "vote");
  assert.equal(view.deadline, now + VOTE_MS);
  assert.equal(view.match.number, 1);
});

test("the first matchup starts when the genre timer runs out, answered or not", async () => {
  await readyEveryone();
  await api.startVote(sessionId);
  await api.pickVoteGenres(sessionId, ["Strategy"]);
  advance(GENRE_MS);
  const view = await api.getVote(sessionId);
  assert.equal(view.phase, "vote");
  assert.equal(view.genres, null);
});

test("genres can't be sent twice, late, or by someone watching", async () => {
  as(HOST);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  as(guests[0]);
  await api.setVoteReady(sessionId, { ready: true, budget: null });
  as(HOST);
  await api.startVote(sessionId);

  await api.pickVoteGenres(sessionId, ["Sandbox"]);
  await assert.rejects(api.pickVoteGenres(sessionId, ["Horror"]), /already/);

  as(guests[1]);
  await assert.rejects(api.pickVoteGenres(sessionId, ["Horror"]), /watching/);

  as(guests[0]);
  advance(GENRE_MS + 1000);
  await assert.rejects(api.pickVoteGenres(sessionId, ["Horror"]), /over|Time/);
});
