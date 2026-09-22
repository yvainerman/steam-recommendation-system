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
