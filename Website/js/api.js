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

export async function getPlaySession(playSessionId) {
  if (!USE_MOCK) {
    return loadJSON(`${API_BASE}/play-sessions/${playSessionId}`);
  }
  // A session the user just created lives in localStorage; play-session.json is
  // the fallback so the lobby still renders from a cold start
  const stored = readMockSession();
  const data =
    stored && stored.id === playSessionId
      ? stored
      : await loadJSON(`${MOCK_BASE}/play-session.json`);
  return applyDevOverrides(data);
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

export async function joinPlaySession(playSessionId) {
  if (USE_MOCK) {
    console.log("joinPlaySession", { playSessionId });
    return getPlaySession(playSessionId);
  }
  return send("POST", `/play-sessions/${playSessionId}/members`);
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
export function getRecommendations(playSessionId) {
  return loadJSON(
    endpoint(
      "recommendations.json",
      `/play-sessions/${playSessionId}/recommendations`
    )
  );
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

function applyDevOverrides(playSession) {
  if (!forceAllSurveysDone) return playSession;
  return {
    ...playSession,
    status: "ready",
    members: playSession.members.map((m) => ({ ...m, surveyDone: true })),
  };
}
