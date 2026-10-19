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

export async function createPlaySession(memberSteamIds = []) {
  if (!USE_MOCK) {
    return send("POST", "/play-sessions", { memberSteamIds });
  }

  const [auth, user] = await Promise.all([getAuthSession(), getUser()]);
  const invited = (user.friends || []).filter((f) =>
    memberSteamIds.includes(f.steamId)
  );

  const created = {
    id: `ps_${Math.random().toString(36).slice(2, 8)}`,
    hostSteamId: auth.steamId,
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

  const data = await loadJSON(`${MOCK_BASE}/recommendations.json`);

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

export function getPastSessions() {
  return loadJSON(endpoint("past-sessions.json", "/sessions"));
}

/* ---------- mock persistence ---------- */

// Created sessions have to survive the redirect into the lobby and the polling
// that follows, so the mock keeps the current one in localStorage
const MOCK_STORE = "womm.mockPlaySession";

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
