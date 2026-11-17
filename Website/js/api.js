// All data loading for the site goes through this file.
// When the backend is ready: set USE_MOCK to false, fill in API_BASE, and adjust
// the paths in endpoint() below. No other file should need to change probably

import * as mockVote from "./mock-vote.js";

export const USE_MOCK = true;
const MOCK_BASE = "mock";
const API_BASE = ""; // TODO: we need a real backend origin

// TODO: once we pick cookie vs. token, the auth bit goes in loadJSON only.
async function loadJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} - ${url}`);
  return res.json();
}

function endpoint(mockFile, apiPath) {
  return USE_MOCK ? `${MOCK_BASE}/${mockFile}` : `${API_BASE}${apiPath}`;
}

async function send(method, apiPath, body) {
  const res = await fetch(`${API_BASE}${apiPath}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} - ${apiPath}`);
  return res.json();
}

/* ---------- auth session (who is logged in) ---------- */

export async function getAuthSession() {
  const data = await loadJSON(endpoint("auth-session.json", "/session"));
  const as = USE_MOCK ? devPlayingAs() : null;
  return as ? { ...data, steamId: as } : data;
}

// Dev only: a tab opened with ?as=<steamId> plays as that member, so the live
// vote can be tested with several people in one browser. Kept in
// sessionStorage, so it sticks to that one tab and never leaks into the others
const DEV_AS = "womm.devPlayingAs";

if (USE_MOCK && typeof window !== "undefined") {
  const as = new URLSearchParams(window.location.search).get("as");
  if (as) {
    try {
      sessionStorage.setItem(DEV_AS, as);
    } catch {
      // Private mode can refuse storage; the override just won't stick
    }
  }
}

export function devPlayingAs() {
  try {
    return sessionStorage.getItem(DEV_AS);
  } catch {
    return null;
  }
}

export function getUser() {
  return loadJSON(endpoint("user.json", "/me"));
}

/* ---------- owned games ---------- */

// TODO: confirm with backend whether genres come from Steam's store categories or
// the ML side's own tags. The games page just renders whatever strings are in
// genres[], so either source works without a frontend change
export function getLibrary() {
  return loadJSON(endpoint("library.json", "/me/games"));
}

/* ---------- saved groups ---------- */

// A group is a named, reusable set of people. Play sessions reference one by
// groupId, so renaming or editing a group doesn't disturb its history
//
// TODO: confirm with backend whether the stats below (timesPlayed, lastPlayedAt,
// lastPick) come back on the group itself or have to be derived here

export async function getGroups() {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/groups`);
  }

  const groups = await readMockGroups();
  const { sessions } = await getPastSessions();
  return { groups: groups.map((group) => withStats(group, sessions)) };
}

export async function getGroup(groupId) {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/groups/${groupId}`);
  }

  const groups = await readMockGroups();
  const group = groups.find((g) => g.id === groupId);
  if (!group) throw new Error(`No such group: ${groupId}`);

  const { sessions } = await getPastSessions();
  return withStats(group, sessions);
}

// What this group has played before, newest first
export async function getGroupHistory(groupId) {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/groups/${groupId}/sessions`);
  }

  const { sessions } = await getPastSessions();
  return {
    sessions: sessions
      .filter((session) => session.groupId === groupId)
      .sort((a, b) => b.playedAt.localeCompare(a.playedAt)),
  };
}

export async function createGroup(name, memberSteamIds = []) {
  if (!USE_MOCK) {
    return send("POST", "/groups", { name, memberSteamIds });
  }

  const [groups, roster] = await Promise.all([readMockGroups(), memberRoster()]);
  const auth = await getAuthSession();

  const created = {
    id: `grp_${Math.random().toString(36).slice(2, 8)}`,
    name: name || "New group",
    ownerSteamId: auth.steamId,
    createdAt: new Date().toISOString(),
    // The owner is always in their own group, listed first
    members: [auth.steamId, ...memberSteamIds.filter((id) => id !== auth.steamId)]
      .map((id) => roster.get(id))
      .filter(Boolean),
  };

  writeMockGroups([...groups, created]);
  console.log("createGroup", created);
  return created;
}

export async function renameGroup(groupId, name) {
  if (!USE_MOCK) {
    return send("PATCH", `/groups/${groupId}`, { name });
  }

  const groups = await readMockGroups();
  const updated = groups.map((group) =>
    group.id === groupId ? { ...group, name } : group
  );
  writeMockGroups(updated);
  console.log("renameGroup", { groupId, name });
  return updated.find((group) => group.id === groupId);
}

// Add and remove both go through one call, so the caller never has to diff
export async function setGroupMembers(groupId, memberSteamIds) {
  if (!USE_MOCK) {
    return send("PUT", `/groups/${groupId}/members`, { memberSteamIds });
  }

  const [groups, roster] = await Promise.all([readMockGroups(), memberRoster()]);
  const updated = groups.map((group) =>
    group.id === groupId
      ? {
          ...group,
          members: memberSteamIds.map((id) => roster.get(id)).filter(Boolean),
        }
      : group
  );
  writeMockGroups(updated);
  console.log("setGroupMembers", { groupId, memberSteamIds });
  return updated.find((group) => group.id === groupId);
}

export async function deleteGroup(groupId) {
  if (!USE_MOCK) {
    return send("DELETE", `/groups/${groupId}`);
  }

  const groups = await readMockGroups();
  writeMockGroups(groups.filter((group) => group.id !== groupId));
  console.log("deleteGroup", { groupId });
  return { ok: true };
}

// Past sessions carry what a group actually played, so the counts are derived
// rather than stored twice
function withStats(group, sessions) {
  const mine = sessions
    .filter((session) => session.groupId === group.id)
    .sort((a, b) => b.playedAt.localeCompare(a.playedAt));

  return {
    ...group,
    timesPlayed: mine.length,
    lastPlayedAt: mine.length > 0 ? mine[0].playedAt : null,
    lastPick: mine.length > 0 ? mine[0].topPick : null,
  };
}

// steamId -> {steamId, displayName, avatarUrl} for the account and its friends
async function memberRoster() {
  const user = await getUser();
  const roster = new Map();
  roster.set(user.steamId, {
    steamId: user.steamId,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  });
  for (const friend of user.friends || []) {
    roster.set(friend.steamId, {
      steamId: friend.steamId,
      displayName: friend.displayName,
      avatarUrl: friend.avatarUrl,
    });
  }
  return roster;
}

/* ---------- play sessions (a group gathering to play) ---------- */

// TODO: decide whether these stay as throwaway link sessions or whether a group can
// be saved and reused. A saved group would probably just be a play session with a name
// TODO: decide how long a play session lives before it expires

// TODO: confirm the real cap with the backend. The lobby only needs the number
// to tell someone why an invite link won't let them in
export const SESSION_CAPACITY = 6;

// The host's group-wide filters.
// - maxBuyers: how many members may have to buy a game, null for no limit.
//   Stored this way rather than "N must own it" so the rule keeps its meaning
//   when someone joins. It's the softest filter, so it's what gets relaxed
// - includedTags: a game needs at least one of these; empty means anything
// - excludedTags: a game with any of these is out
// Tags are never relaxed. Budgets are each player's own, asked in the survey,
// and never relaxed either
export const DEFAULT_FILTERS = { maxBuyers: 1, includedTags: [], excludedTags: [] };

// "at least 3 of 4 own it", or null when ownership doesn't matter
export function describeOwnership(maxBuyers, memberCount) {
  if (maxBuyers === null || maxBuyers === undefined || maxBuyers >= memberCount) {
    return null;
  }
  if (maxBuyers <= 0) return "everyone owns it";
  return `at least ${memberCount - maxBuyers} of ${memberCount} own it`;
}

// Fixed ids so an invite link can demo the "session unavailable" branch without
// a backend: groups.html?session=ps_full and ?session=ps_closed
const DEMO_SESSIONS = {
  ps_full: { status: "waiting_for_surveys", fill: SESSION_CAPACITY },
  ps_closed: { status: "closed", fill: 2 },
};

function buildDemoSession(playSessionId) {
  const { status, fill } = DEMO_SESSIONS[playSessionId];
  return {
    id: playSessionId,
    hostSteamId: "76561190000000099",
    createdAt: new Date().toISOString(),
    status,
    capacity: SESSION_CAPACITY,
    members: Array.from({ length: fill }, (_, i) => ({
      steamId: `765611900000001${i}`,
      displayName: `Player${i + 1}`,
      avatarUrl: "assets/avatar-placeholder.svg",
      surveyDone: true,
    })),
  };
}

export async function getPlaySession(playSessionId) {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/play-sessions/${playSessionId}`);
  }

  if (DEMO_SESSIONS[playSessionId]) {
    return buildDemoSession(playSessionId);
  }

  // A session the user just created lives in localStorage; play-session.json is
  // the fallback so the lobby still renders from a cold start
  const stored = readMockSession();
  const data =
    stored && stored.id === playSessionId
      ? stored
      : await loadJSON(`${MOCK_BASE}/play-session.json`);
  return applyDevOverrides({
    capacity: SESSION_CAPACITY,
    filters: { ...DEFAULT_FILTERS },
    ...data,
  });
}

// Host only, and only before anyone has finished their bracket
export async function setSessionFilters(playSessionId, filters) {
  if (!USE_MOCK) {
    return send("PATCH", `/play-sessions/${playSessionId}`, { filters });
  }

  const stored = readMockSession();
  if (stored && stored.id === playSessionId) {
    stored.filters = { ...DEFAULT_FILTERS, ...stored.filters, ...filters };
    writeMockSession(stored);
  }
  console.log("setSessionFilters", { playSessionId, filters });
  return getPlaySession(playSessionId);
}

export async function createPlaySession(memberSteamIds = [], group = null) {
  if (!USE_MOCK) {
    return send("POST", "/play-sessions", {
      memberSteamIds,
      groupId: group ? group.id : null,
    });
  }

  const [auth, user] = await Promise.all([getAuthSession(), getUser()]);
  const invited = (user.friends || []).filter((f) =>
    memberSteamIds.includes(f.steamId)
  );

  const created = {
    id: `ps_${Math.random().toString(36).slice(2, 8)}`,
    hostSteamId: auth.steamId,
    groupId: group ? group.id : null,
    groupName: group ? group.name : null,
    createdAt: new Date().toISOString(),
    status: "waiting_for_surveys",
    capacity: SESSION_CAPACITY,
    filters: { ...DEFAULT_FILTERS },
    members: [
      {
        steamId: auth.steamId,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        surveyDone: false,
      },
      // Everyone starts waiting, since the host's filters lock as soon as
      // anyone finishes. The dev toggle in the lobby fills the rest in
      ...invited.map((f) => ({
        steamId: f.steamId,
        displayName: f.displayName,
        avatarUrl: f.avatarUrl,
        surveyDone: false,
      })),
    ],
  };

  writeMockSession(created);
  console.log("createPlaySession", { memberSteamIds, created });
  return created;
}

// The home page asks "is anything already going on?" without knowing an id
export async function getActivePlaySession() {
  if (!USE_MOCK) {
    // TODO: needs an endpoint that returns the caller's open session, or null
    return loadJSON(`${API_BASE}/play-sessions/active`);
  }

  const stored = readMockSession();
  if (!stored) return null;
  // A finished session isn't something to rejoin
  if (stored.status === "complete" || stored.status === "closed") return null;
  return applyDevOverrides(stored);
}

export async function joinPlaySession(playSessionId) {
  if (USE_MOCK) {
    console.log("joinPlaySession", { playSessionId });
    return getPlaySession(playSessionId);
  }
  return send("POST", `/play-sessions/${playSessionId}/members`);
}

// The host closing the lobby is what sends every other member to the results,
// so it's a state change on the session rather than a navigation
export async function closePlaySession(playSessionId) {
  if (!USE_MOCK) {
    return send("POST", `/play-sessions/${playSessionId}/close`);
  }

  const stored = readMockSession();
  if (stored && stored.id === playSessionId) {
    stored.status = "complete";
    writeMockSession(stored);
  }
  console.log("closePlaySession", { playSessionId });
  return { ok: true, status: "complete" };
}

export async function leavePlaySession(playSessionId) {
  if (USE_MOCK) {
    console.log("leavePlaySession", { playSessionId });
    clearMockSession();
    return { ok: true };
  }
  return send("DELETE", `/play-sessions/${playSessionId}/members/me`);
}

/* ---------- survey ---------- */

// TODO: decide with backend/ML what fills the vote's candidate pool - popular
// titles, games pulled from the group members' libraries, or a mix. The page
// just renders whatever comes back, so that choice can change without touching survey.js
//
// Every genre/category the host could choose to leave out
export async function getTagOptions(playSessionId) {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/play-sessions/${playSessionId}/tags`);
  }

  const [deck, recs] = await Promise.all([
    loadJSON(`${MOCK_BASE}/survey-deck.json`),
    loadJSON(`${MOCK_BASE}/recommendations.json`),
  ]);
  const tags = new Set([...deck.cards, ...recs.results].flatMap((g) => g.tags || []));
  return { tags: [...tags].sort((a, b) => a.localeCompare(b)) };
}

/* ---------- live group vote ---------- */

// Everyone votes on the same matchup at the same time, so the server has to run
// it: it owns the clock, tallies the votes and moves the bracket on. The page
// only polls getVote() and sends ready / start / vote. Times in the response
// are server times, with serverNow included so the page can correct for a
// clock that's off.
//
// In the mock, js/mock-vote.js plays the server and the game lives in
// localStorage, so every tab in one browser shares it. Members without a tab
// open are played by bots (see devSetBots)
//
// TODO: a websocket would beat polling once the backend exists
export const VOTE_POLL_MS = USE_MOCK ? 400 : 1000;
export const VOTE_MS = mockVote.VOTE_MS;

export async function getVote(playSessionId) {
  if (!USE_MOCK) return loadJSON(`${API_BASE}/play-sessions/${playSessionId}/vote`);
  return withMockVote(playSessionId, () => null);
}

// budget is a dollar cap for games this player doesn't own, null for any price.
// It stays private: no other player's view ever includes it
export async function setVoteReady(playSessionId, { ready, budget }) {
  if (!USE_MOCK) {
    return send("POST", `/play-sessions/${playSessionId}/vote/ready`, { ready, budget });
  }
  return withMockVote(playSessionId, (state, me) =>
    mockVote.setReady(state, me, { ready, budget })
  );
}

// Host only. Builds the bracket from the games that pass the host's settings
// and every ready player's budget
export async function startVote(playSessionId) {
  if (!USE_MOCK) return send("POST", `/play-sessions/${playSessionId}/vote/start`);

  const candidates = await voteCandidates(playSessionId);
  return withMockVote(playSessionId, (state, me, now, session) => {
    if (me !== session.hostSteamId) return { ok: false, error: "Only the host can start." };
    const result = mockVote.start(state, candidates, now);
    if (result.ok) setMockSessionStatus(playSessionId, "voting");
    return result;
  });
}

export async function castVote(playSessionId, matchIndex, appId) {
  if (!USE_MOCK) {
    return send("POST", `/play-sessions/${playSessionId}/vote/votes`, { matchIndex, appId });
  }
  return withMockVote(playSessionId, (state, me, now) =>
    mockVote.vote(state, me, matchIndex, appId, now)
  );
}

// Host only: back to the ready-up screen, e.g. when no games fit
export async function resetVote(playSessionId) {
  if (!USE_MOCK) return send("DELETE", `/play-sessions/${playSessionId}/vote`);

  localStorage.removeItem(mockVoteKey(playSessionId));
  const stored = readMockSession();
  if (stored && stored.id === playSessionId) {
    stored.status = "waiting_for_surveys";
    stored.members = stored.members.map((m) => ({ ...m, surveyDone: false }));
    writeMockSession(stored);
  }
  return getVote(playSessionId);
}

// The games that pass the host's settings, before anyone's budget. Each one
// carries price and ownedBy so the matchup cards can show them
async function voteCandidates(playSessionId) {
  const [deck, session] = await Promise.all([
    loadJSON(`${MOCK_BASE}/survey-deck.json`),
    getPlaySession(playSessionId),
  ]);
  const members = session.members || [];
  const owns = await ownershipCheck();
  const filters = { ...DEFAULT_FILTERS, ...session.filters };

  return deck.cards
    .map((card) => {
      const ownedBy = members.filter((m) => owns(m.steamId, card.appId)).map((m) => m.steamId);
      return { ...card, ownedBy, ownedByMemberCount: ownedBy.length };
    })
    .filter(
      (card) => passesTags(card, filters) && passesOwnership(card, members.length, filters)
    );
}

// One read-modify-write of the shared game, with no awaits between the read
// and the write so two tabs can't interleave. action returns {ok, error} or null
async function withMockVote(playSessionId, action) {
  const [session, auth] = await Promise.all([
    getPlaySession(playSessionId),
    getAuthSession(),
  ]);
  const now = clock();
  const key = mockVoteKey(playSessionId);

  let state = null;
  try {
    state = JSON.parse(localStorage.getItem(key));
  } catch {
    state = null;
  }
  if (!state) state = mockVote.newGame(now);

  mockVote.syncPlayers(state, session.members || []);
  mockVote.heartbeat(state, auth.steamId, now);
  // Caught up before the action (so it acts on the game as it is now, bots
  // included) and again after (so a last vote reveals straight away)
  const botOptions = { bots: mockBotsOn(), botBudget: mockBudget };
  mockVote.tick(state, now, botOptions);
  const result = action(state, auth.steamId, now, session);
  mockVote.tick(state, now, botOptions);

  if (state.phase === "done" && !state.recorded) {
    recordMockVote(playSessionId, state);
    state.recorded = true;
  }

  localStorage.setItem(key, JSON.stringify(state));

  if (result && !result.ok) throw new Error(result.error);
  return {
    ...mockVote.view(state, auth.steamId, now),
    hostSteamId: session.hostSteamId,
    memberCount: (session.members || []).length,
  };
}

function mockVoteKey(playSessionId) {
  return `womm.mockVote.${playSessionId}`;
}

// A finished vote is what counts as everyone's survey: the lobby sees them as
// done, and the recommender gets their budgets and the bracket
function recordMockVote(playSessionId, state) {
  const stored = readMockSession();
  if (!stored || stored.id !== playSessionId) return;

  stored.members = stored.members.map((m) =>
    state.participants.includes(m.steamId)
      ? { ...m, surveyDone: true, budget: state.players[m.steamId].budget }
      : m
  );
  stored.status = stored.members.every((m) => m.surveyDone) ? "ready" : "waiting_for_surveys";
  stored.bracket = {
    seeds: state.seeds.map((g) => g.appId),
    matches: state.matches.map((m) => ({ a: m.a, b: m.b, votes: m.votes, winner: m.winner })),
    champion: state.champion,
  };
  writeMockSession(stored);
}

function setMockSessionStatus(playSessionId, status) {
  const stored = readMockSession();
  if (!stored || stored.id !== playSessionId) return;
  stored.status = status;
  writeMockSession(stored);
}

/* ---------- recommendations ---------- */

// TODO: settle whether a recommended game has to be owned by every member or only
// some of them. results[].ownedByMemberCount is there either way
//
// A strict first pass can come back empty, so the caller retries with
// relaxed=true. Whichever side ends up doing the relaxing, the response names
// the filter it dropped in relaxedFilter and the frontend just reports it.
// Only the host's ownership rule is ever relaxed - never anyone's budget
export async function getRecommendations(playSessionId, { relaxed = false } = {}) {
  if (!USE_MOCK) {
    const query = relaxed ? "?relaxed=true" : "";
    return loadJSON(
      `${API_BASE}/play-sessions/${playSessionId}/recommendations${query}`
    );
  }

  const [raw, session] = await Promise.all([
    loadJSON(`${MOCK_BASE}/recommendations.json`),
    getPlaySession(playSessionId),
  ]);
  const data = await fitToSession(raw, session);
  const filters = { ...DEFAULT_FILTERS, ...session.filters };

  // Every member who'd have to buy a game has to be able to afford it
  const budgets = new Map(
    (session.members || []).map((m) => [
      m.steamId,
      "budget" in m ? m.budget : mockBudget(m.steamId),
    ])
  );
  // Budgets and excluded tags are hard filters; ownership is the soft one
  const hard = data.results.filter(
    (game) =>
      passesTags(game, filters) &&
      data.members.every(
        (m) =>
          game.ownedBy.includes(m.steamId) ||
          fitsBudget(game.price, budgets.get(m.steamId))
      )
  );
  const strict = hard.filter((game) =>
    passesOwnership(game, data.memberCount, filters)
  );

  const base = { ...data, filters };

  if (!relaxed) {
    const results = forceNoMatches ? [] : rerank(strict);
    console.log("getRecommendations", { playSessionId, relaxed, results: results.length });
    return { ...base, results };
  }

  return {
    ...base,
    results: rerank(hard),
    relaxedFilter: describeOwnership(filters.maxBuyers, data.memberCount),
  };
}

function rerank(games) {
  return games.map((game, i) => ({ ...game, rank: i + 1 }));
}

function passesOwnership(game, memberCount, filters) {
  if (filters.maxBuyers === null || filters.maxBuyers === undefined) return true;
  return memberCount - game.ownedByMemberCount <= filters.maxBuyers;
}

function passesTags(game, filters) {
  const tags = game.tags || [];
  const included = filters.includedTags || [];
  const excluded = filters.excludedTags || [];
  if (included.length > 0 && !tags.some((tag) => included.includes(tag))) return false;
  return !tags.some((tag) => excluded.includes(tag));
}

// budget is a dollar cap, or null for "any price"
function fitsBudget(price, budget) {
  if (budget === null || budget === undefined) return true;
  return ((price && price.current) || 0) <= budget;
}

// recommendations.json is a fixed list of games scored for a fixed group, so
// the group details and the ownership counts are rebuilt around the session's
// actual members so the page doesn't report somebody else's group back at them
async function fitToSession(data, session) {
  const members = (session.members || []).map((m) => ({
    steamId: m.steamId,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
  }));
  if (members.length === 0) return data;

  const owns = await ownershipCheck();

  const results = data.results.map((game) => {
    const ownedBy = members
      .filter((member) => owns(member.steamId, game.appId))
      .map((member) => member.steamId);

    return { ...game, ownedBy, ownedByMemberCount: ownedBy.length };
  });

  return {
    ...data,
    playSessionId: session.id,
    groupName: session.groupName || "this group",
    memberCount: members.length,
    members,
    results,
  };
}

// The signed-in account owns exactly what its library says; everyone else
// falls back to the stable stand-in below. Reads the real account rather than
// getAuthSession(), so a dev tab playing as a friend sees the same owners
async function ownershipCheck() {
  const { steamId: mySteamId } = await loadJSON(endpoint("auth-session.json", "/session"));
  let mine = new Set();
  try {
    const library = await getLibrary();
    mine = new Set((library.games || []).map((g) => g.appId));
  } catch (err) {
    console.error("Could not read the library for ownership:", err);
  }
  return (steamId, appId) =>
    steamId === mySteamId ? mine.has(appId) : ownsInMock(steamId, appId);
}

// Stand-in for a friend's library: stable per person and game, so the same
// member owns the same games every time the page is opened
function ownsInMock(steamId, appId) {
  // Roughly two thirds of a catalogue, which keeps overlaps believable
  return mockHash(`${steamId}:${appId}`) % 10 >= 3;
}

// Stand-in for a friend's survey budget until they've actually answered
function mockBudget(steamId) {
  return [null, 40, 20, null, 10][mockHash(`budget:${steamId}`) % 5];
}

// FNV-1a because arithmetic on the ids alone barely varies - most appIds end
// in a zero
const mockHash = mockVote.hash;

export function getPastSessions() {
  return loadJSON(endpoint("past-sessions.json", "/sessions"));
}

/* ---------- mock persistence ---------- */

// Created sessions have to survive the redirect into the lobby and the polling
// that follows, so the mock keeps the current one in localStorage
const MOCK_STORE = "womm.mockPlaySession";

// Edited groups have to survive a reload for the demo to feel real, so the
// mock keeps the whole list in localStorage once anything changes
const MOCK_GROUPS = "womm.mockGroups";

async function readMockGroups() {
  try {
    const stored = localStorage.getItem(MOCK_GROUPS);
    if (stored) return JSON.parse(stored);
  } catch (err) {
    console.error("Could not read the saved groups:", err);
  }
  const data = await loadJSON(`${MOCK_BASE}/groups.json`);
  return data.groups || [];
}

function writeMockGroups(groups) {
  try {
    localStorage.setItem(MOCK_GROUPS, JSON.stringify(groups));
  } catch (err) {
    console.error("Could not save the groups:", err);
  }
}

// Dev helper: throw away local edits and go back to groups.json
export function resetMockGroups() {
  localStorage.removeItem(MOCK_GROUPS);
}

function readMockSession() {
  try {
    return JSON.parse(localStorage.getItem(MOCK_STORE));
  } catch {
    return null;
  }
}

function writeMockSession(playSession) {
  try {
    localStorage.setItem(MOCK_STORE, JSON.stringify(playSession));
  } catch (err) {
    console.error("Could not save the mock session:", err);
  }
}

function clearMockSession() {
  localStorage.removeItem(MOCK_STORE);
}

/* ---------- dev-only mock helpers ---------- */

// The mock's clock, swappable so tests can fast-forward through a vote
let clock = () => Date.now();

export function devSetClock(fn) {
  clock = fn || (() => Date.now());
}

// Bots stand in for members with no tab open. Off makes them sit still, which
// is how the timer running out gets tested. Saved so every tab agrees
const MOCK_BOTS = "womm.mockBots";

function mockBotsOn() {
  return localStorage.getItem(MOCK_BOTS) !== "off";
}

export function devSetBots(on) {
  localStorage.setItem(MOCK_BOTS, on ? "on" : "off");
}

export function devBotsOn() {
  return mockBotsOn();
}

// Everyone but the signed-in user is a static mock, so this lets the lobby's
// gating be exercised without a backend
let forceAllSurveysDone = false;

export function devToggleAllSurveysDone() {
  forceAllSurveysDone = !forceAllSurveysDone;
  return forceAllSurveysDone;
}

// Makes the strict pass come back empty so the "relax the softest filter"
// branch can be shown on demand
let forceNoMatches = false;

export function devToggleNoMatches() {
  forceNoMatches = !forceNoMatches;
  return forceNoMatches;
}

function applyDevOverrides(playSession) {
  if (!forceAllSurveysDone) return playSession;
  return {
    ...playSession,
    status: "ready",
    members: playSession.members.map((m) => ({ ...m, surveyDone: true })),
  };
}
