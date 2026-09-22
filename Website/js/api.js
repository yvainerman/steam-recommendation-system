// All data loading for the site goes through this file.
// When the backend is ready: set USE_MOCK to false, fill in API_BASE, and adjust
// the paths in endpoint() below. No other file should need to change probably

const USE_MOCK = true;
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

export function getSession() {
  return loadJSON(endpoint("session.json", "/session"));
}

export function getUser() {
  return loadJSON(endpoint("user.json", "/me"));
}

export function getRecommendations(groupId) {
  return loadJSON(
    endpoint("recommendations.json", `/groups/${groupId}/recommendations`)
  );
}

export function getPastSessions() {
  return loadJSON(endpoint("past-sessions.json", "/sessions"));
}

// TODO: decide with backend/ML what actually fills this deck
// titles, games pulled from the group members' libraries, or a mix. The frontend
// just renders whatever comes back, so that choice can change without touching survey.js
export function getSurveyDeck(groupId) {
  return loadJSON(
    endpoint("survey-deck.json", `/groups/${groupId}/survey-deck`)
  );
}

export async function submitSurvey(groupId, answers) {
  const session = await getSession();
  const payload = {
    groupId,
    steamId: session.steamId,
    submittedAt: new Date().toISOString(),
    responses: answers,
  };

  if (USE_MOCK) {
    console.log("submitSurvey", payload);
    return { ok: true };
  }

  const res = await fetch(`${API_BASE}/groups/${groupId}/survey`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} - submitSurvey`);
  return res.json();
}
