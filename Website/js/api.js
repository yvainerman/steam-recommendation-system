// All data loading for the site goes through this file.
// When the backend is ready: set USE_MOCK to false, fill in API_BASE, and adjust
// the paths in endpoint() below. No other file should need to change probably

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

export function getAuthSession() {
  return loadJSON(endpoint("auth-session.json", "/session"));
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
  return applyDevOverrides({ capacity: SESSION_CAPACITY, ...data });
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
    members: [
      {
        steamId: auth.steamId,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        surveyDone: false,
      },
      // Alternating so the lobby has a mix of done and waiting to look at
      ...invited.map((f, i) => ({
        steamId: f.steamId,
        displayName: f.displayName,
        avatarUrl: f.avatarUrl,
        surveyDone: i % 2 === 0,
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

// TODO: decide with backend/ML what actually fills this deck
// titles, games pulled from the group members' libraries, or a mix. The frontend
// just renders whatever comes back, so that choice can change without touching survey.js
export function getSurveyDeck(playSessionId) {
  return loadJSON(
    endpoint("survey-deck.json", `/play-sessions/${playSessionId}/survey-deck`)
  );
}

export async function submitSurvey(playSessionId, answers) {
  const auth = await getAuthSession();
  const payload = {
    playSessionId,
    steamId: auth.steamId,
    submittedAt: new Date().toISOString(),
    responses: answers,
  };

  if (USE_MOCK) {
    console.log("submitSurvey", payload);
    markMockSurveyDone(playSessionId, auth.steamId);
    return { ok: true };
  }
  return send("POST", `/play-sessions/${playSessionId}/survey`, payload);
}

/* ---------- recommendations ---------- */

// TODO: settle whether a recommended game has to be owned by every member or only
// some of them. results[].ownedByMemberCount is there either way
//
// A strict first pass can come back empty, so the caller retries with
// relaxed=true. Whichever side ends up doing the relaxing, the response names
// the filter it dropped in relaxedFilter and the frontend just reports it
export async function getRecommendations(playSessionId, { relaxed = false } = {}) {
  if (!USE_MOCK) {
    const query = relaxed ? "?relaxed=true" : "";
    return loadJSON(
      `${API_BASE}/play-sessions/${playSessionId}/recommendations${query}`
    );
  }

  const data = await fitToSession(
    await loadJSON(`${MOCK_BASE}/recommendations.json`),
    playSessionId
  );

  if (forceNoMatches && !relaxed) {
    console.log("getRecommendations", { playSessionId, relaxed, results: 0 });
    return { ...data, results: [] };
  }

  // Dropping "owned by everyone" is the softest filter we have: the lower-ranked
  // picks are the ones not everybody owns
  if (relaxed) {
    return { ...data, relaxedFilter: "owned by everyone" };
  }
  return data;
}

// recommendations.json is a fixed list of games scored for a fixed group. When
// the caller has a real session, the group details and the ownership counts are
// rebuilt around that session's actual members so the page doesn't report
// somebody else's group back at them
async function fitToSession(data, playSessionId) {
  const session = readMockSession();
  if (!session || session.id !== playSessionId) return data;

  const members = (session.members || []).map((m) => ({
    steamId: m.steamId,
    displayName: m.displayName,
    avatarUrl: m.avatarUrl,
  }));
  if (members.length === 0) return data;

  // The signed-in account owns exactly what its library says
  let mine = new Set();
  try {
    const library = await getLibrary();
    mine = new Set((library.games || []).map((g) => g.appId));
  } catch (err) {
    console.error("Could not read the library for ownership:", err);
  }

  const auth = await getAuthSession();

  const results = data.results.map((game) => {
    const ownedBy = members
      .filter((member) =>
        member.steamId === auth.steamId
          ? mine.has(game.appId)
          : ownsInMock(member.steamId, game.appId)
      )
      .map((member) => member.steamId);

    return { ...game, ownedBy, ownedByMemberCount: ownedBy.length };
  });

  return {
    ...data,
    playSessionId,
    groupName: session.groupName || "this group",
    memberCount: members.length,
    members,
    results,
  };
}

// Stand-in for a friend's library: stable per person and game, so the same
// member owns the same games every time the page is opened. FNV-1a because
// arithmetic on the ids alone barely varies - most appIds end in a zero
function ownsInMock(steamId, appId) {
  const key = `${steamId}:${appId}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  // Roughly two thirds of a catalogue, which keeps overlaps believable
  return (hash >>> 0) % 10 >= 3;
}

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

function markMockSurveyDone(playSessionId, steamId) {
  const stored = readMockSession();
  if (!stored || stored.id !== playSessionId) return;

  stored.members = stored.members.map((m) =>
    m.steamId === steamId ? { ...m, surveyDone: true } : m
  );
  stored.status = stored.members.every((m) => m.surveyDone)
    ? "ready"
    : "waiting_for_surveys";
  writeMockSession(stored);
}

/* ---------- dev-only mock helpers ---------- */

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
