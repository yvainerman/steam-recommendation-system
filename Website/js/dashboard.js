import { getUser, getPastSessions } from "./api.js";
import { getDisplayName } from "./auth.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";
import { renderSidebar } from "./sidebar.js";

requireLogin();

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function renderUser(user) {
  // The name typed at sign-in wins so the demo stays consistent across pages.
  const name = getDisplayName() || user.displayName;

  document.getElementById("user-name").textContent = name;
  document.getElementById("user-meta").textContent =
    `${user.libraryGameCount} games in library`;

  const avatar = document.getElementById("user-avatar");
  avatar.src = user.avatarUrl;
  avatar.alt = `${name}'s avatar`;
}

function renderSessions(sessions) {
  const list = document.getElementById("session-list");

  if (sessions.length === 0) {
    const empty = document.createElement("li");
    empty.className = "session-item";
    empty.textContent = "No sessions yet.";
    list.append(empty);
    return;
  }

  for (const session of sessions) {
    const item = document.createElement("li");
    item.className = "session-item";

    const left = document.createElement("div");
    const game = document.createElement("div");
    game.className = "session-game";
    game.textContent = session.topPick.name;
    const meta = document.createElement("div");
    meta.className = "session-meta";
    meta.textContent =
      `${session.groupName} - ${session.memberCount} players - ${formatDate(session.playedAt)}`;
    left.append(game, meta);

    const score = document.createElement("div");
    score.className = "match";
    score.textContent = `${session.topPick.matchScore}% match`;

    item.append(left, score);
    list.append(item);
  }
}

function thanks() {
  const done = document.createElement("p");
  done.className = "feedback-done";
  done.textContent = "Thanks, that helps us tune your next recommendation.";
  return done;
}

function renderFeedback(latest) {
  const panel = document.getElementById("feedback-panel");
  const body = document.getElementById("feedback-body");

  const question = document.createElement("p");
  question.className = "feedback-question";
  question.textContent = `Did you enjoy ${latest.topPick.name}?`;

  const actions = document.createElement("div");
  actions.className = "feedback-actions";

  for (const answer of ["Yes", "No"]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm";
    btn.textContent = answer;
    btn.addEventListener("click", () => {
      console.log("feedback", {
        sessionId: latest.id,
        appId: latest.topPick.appId,
        game: latest.topPick.name,
        enjoyed: answer === "Yes",
      });
      body.replaceChildren(thanks());
    });
    actions.append(btn);
  }

  body.append(question, actions);
  panel.hidden = false;
}

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();
  renderSidebar();

  document.getElementById("start-session").addEventListener("click", () => {
    window.location.href = "groups.html";
  });

  try {
    const [user, history] = await Promise.all([getUser(), getPastSessions()]);
    renderUser(user);
    renderSessions(history.sessions);
    if (history.sessions.length > 0) {
      renderFeedback(history.sessions[0]);
    }
  } catch (err) {
    console.error("Dashboard load failed:", err);
  }
});
