import {
  USE_MOCK,
  VOTE_MS,
  VOTE_POLL_MS,
  getAuthSession,
  getPlaySession,
  joinPlaySession,
  joinBlockedReason,
  getVote,
  setVoteReady,
  startVote,
  castVote,
  resetVote,
  devBotsOn,
  devSetBots,
  devPlayingAs,
  devAddMockPlayer,
} from "./api.js";
import { formatPrice } from "./format.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

// Invite links point here, so a signed-out visitor is sent to sign in with
// Steam first and comes straight back. Nothing below runs for them, or they'd
// join the session before signing in
const signedIn = requireLogin();

// The live group vote. The server (js/mock-vote.js for now) runs the clock and
// the bracket; this page polls it, draws whatever phase it's in, and sends
// ready / start / vote. It never decides anything about the game itself

// The slider's stops, in dollars, for games this player doesn't own. Uneven on
// purpose: the difference between $5 and $10 matters more than $40 and $45.
// null is "any price"
const BUDGET_STOPS = [0, 5, 10, 15, 20, 30, 40, 60, null];
const DEFAULT_STOP = 4;
const PLACEHOLDER_AVATAR = "assets/avatar-placeholder.svg";
const URGENT_MS = 3000;

let playSessionId = null;
let mySteamId = null;
let view = null;
// Server time minus ours, so the countdown matches the server's deadline
let clockOffset = 0;
// The phase + matchup the cards were last built for. Cards are only rebuilt
// when this changes, so a poll mid-vote doesn't reload the art
let builtFor = null;
let pollTimer = null;
let sending = false;

const progressEl = document.getElementById("vote-progress");
const timerEl = document.getElementById("vote-timer");
const timebarEl = document.getElementById("vote-timebar");
const timebarFillEl = document.getElementById("vote-timebar-fill");
const steps = {
  lobby: document.getElementById("step-lobby"),
  match: document.getElementById("step-match"),
  done: document.getElementById("step-done"),
  empty: document.getElementById("step-empty"),
  unavailable: document.getElementById("step-unavailable"),
};
const budgetEl = document.getElementById("budget");
const budgetValueEl = document.getElementById("budget-value");
const readyBtn = document.getElementById("ready");
const startBtn = document.getElementById("start-vote");
const lobbyNoteEl = document.getElementById("lobby-note");
const lobbyPlayersEl = document.getElementById("lobby-players");
const roundEl = document.getElementById("match-round");
const matchupEl = document.getElementById("matchup");
const bannerEl = document.getElementById("match-banner");
const matchPlayersEl = document.getElementById("match-players");
const resetBtn = document.getElementById("reset-vote");

function show(name) {
  for (const [key, el] of Object.entries(steps)) {
    el.hidden = key !== name;
  }
}

function isHost() {
  return view && view.hostSteamId === mySteamId;
}

function playerName(steamId) {
  const player = view.players.find((p) => p.steamId === steamId);
  return player ? player.displayName : "Someone";
}

function buildAvatar(player, extraClass = "") {
  const img = document.createElement("img");
  img.className = `vote-avatar ${extraClass}`.trim();
  img.src = player.avatarUrl || PLACEHOLDER_AVATAR;
  img.alt = "";
  img.title = player.displayName;
  img.addEventListener("error", () => {
    img.src = PLACEHOLDER_AVATAR;
  });
  return img;
}

/* ---------- budget ---------- */

function budgetLabel(value) {
  if (value === null) return "Any price";
  if (value === 0) return "Free games only";
  return `Up to $${value} per game`;
}

function chosenBudget() {
  return BUDGET_STOPS[Number(budgetEl.value)];
}

function showBudget() {
  const label = budgetLabel(chosenBudget());
  budgetValueEl.textContent = label;
  budgetEl.setAttribute("aria-valuetext", label);
}

/* ---------- lobby (ready up) ---------- */

function renderLobby() {
  show("lobby");
  const readyCount = view.players.filter((p) => p.ready).length;
  progressEl.textContent = `${readyCount} of ${view.players.length} ready`;

  // Once ready, the slider shows what was sent rather than a stale position
  if (view.myReady && view.myBudget !== undefined) {
    const stop = BUDGET_STOPS.indexOf(view.myBudget);
    if (stop >= 0) budgetEl.value = String(stop);
    showBudget();
  }
  budgetEl.disabled = view.myReady;
  readyBtn.textContent = view.myReady ? "Change budget" : "I'm ready";
  readyBtn.classList.toggle("btn-primary", !view.myReady);
  readyBtn.disabled = sending;

  startBtn.hidden = !isHost();
  startBtn.disabled = sending || readyCount < 2;
  startBtn.textContent = readyCount >= 2 ? `Start the vote (${readyCount} players)` : "Start the vote";

  const notReady = view.players.filter((p) => !p.ready).map((p) => p.displayName);
  if (isHost()) {
    lobbyNoteEl.textContent =
      readyCount < 2
        ? "You need at least two players ready to start."
        : notReady.length > 0
          ? `${notReady.join(", ")} ${notReady.length === 1 ? "isn't" : "aren't"} ready yet and will watch if you start now.`
          : "Everyone's ready.";
  } else {
    lobbyNoteEl.textContent = view.myReady
      ? "You're in. Waiting for the host to start."
      : "Set your budget and hit ready.";
  }

  lobbyPlayersEl.replaceChildren(
    ...view.players.map((p) => {
      const li = document.createElement("li");
      li.className = `vote-player ${p.ready ? "is-ready" : ""}`;
      const name = document.createElement("span");
      name.className = "vote-player-name";
      name.textContent = p.displayName + (p.steamId === view.hostSteamId ? " (host)" : "");
      const status = document.createElement("span");
      status.className = "vote-player-status";
      status.textContent = p.ready ? "Ready" : "Setting budget";
      if (USE_MOCK && p.bot) status.textContent += " · bot";
      li.append(buildAvatar(p), name, status);
      return li;
    })
  );
}

async function toggleReady() {
  if (sending) return;
  sending = true;
  readyBtn.disabled = true;
  try {
    apply(
      await setVoteReady(playSessionId, {
        ready: !view.myReady,
        budget: chosenBudget(),
      })
    );
  } catch (err) {
    console.error("Could not update ready:", err);
    lobbyNoteEl.textContent = err.message;
  }
  sending = false;
  render();
}

async function start() {
  if (sending) return;
  sending = true;
  startBtn.disabled = true;
  try {
    apply(await startVote(playSessionId));
  } catch (err) {
    console.error("Could not start the vote:", err);
    lobbyNoteEl.textContent = err.message;
  }
  sending = false;
  render();
}

/* ---------- matchup ---------- */

function buildGameCard(game, onPick) {
  const card = document.createElement(onPick ? "button" : "div");
  card.className = "vs-card";
  card.dataset.appId = String(game.appId);
  if (onPick) {
    card.type = "button";
    card.addEventListener("click", onPick);
  }

  const img = document.createElement("img");
  img.className = "vs-card-img";
  img.src = game.imageUrl || "assets/game-placeholder.svg";
  img.alt = "";
  // A dead or blocked image URL shouldn't leave a broken icon in the card
  img.addEventListener("error", () => {
    img.src = "assets/game-placeholder.svg";
  });

  const body = document.createElement("span");
  body.className = "vs-card-body";

  const title = document.createElement("span");
  title.className = "vs-card-title";
  title.textContent = game.name || `App ${game.appId}`;
  body.append(title);

  const tags = Array.isArray(game.tags) ? game.tags : [];
  if (tags.length > 0) {
    const row = document.createElement("span");
    row.className = "vs-card-tags";
    for (const tag of tags) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = tag;
      row.append(chip);
    }
    body.append(row);
  }

  const meta = document.createElement("span");
  meta.className = "vs-card-meta";

  const ownedBy = Array.isArray(game.ownedBy) ? game.ownedBy : [];
  const price = document.createElement("span");
  if (ownedBy.includes(mySteamId)) {
    price.className = "vs-card-price is-owned";
    price.textContent = "In your library";
  } else {
    price.className = "vs-card-price";
    price.textContent = formatPrice(game.price);
  }

  const owners = document.createElement("span");
  const memberCount = view ? view.memberCount : 0;
  if (memberCount > 0) {
    owners.textContent =
      ownedBy.length === memberCount ? "Everyone owns it" : `${ownedBy.length} of ${memberCount} own it`;
  }
  meta.append(price, owners);
  body.append(meta);

  // Filled in at the reveal: the vote count and who voted for it
  const result = document.createElement("span");
  result.className = "vs-card-result";
  result.hidden = true;
  body.append(result);

  card.append(img, body);
  return card;
}

function canVote() {
  return (
    view.phase === "vote" &&
    view.amPlaying &&
    !view.match.myVote &&
    !sending &&
    remainingMs() > 0
  );
}

async function vote(appId) {
  if (!canVote()) return;
  sending = true;
  // Show the pick straight away rather than waiting on the round trip
  view.match.myVote = appId;
  renderMatch();
  try {
    apply(await castVote(playSessionId, view.match.index, appId));
  } catch (err) {
    console.error("Vote failed:", err);
    bannerEl.textContent = err.message;
  }
  sending = false;
  render();
}

function fillResult(card, voters, isWinner) {
  const result = card.querySelector(".vs-card-result");
  const count = document.createElement("span");
  count.className = "vs-card-votes";
  count.textContent = `${voters.length} vote${voters.length === 1 ? "" : "s"}`;

  const faces = document.createElement("span");
  faces.className = "vs-card-voters";
  for (const id of voters) {
    const player = view.players.find((p) => p.steamId === id);
    if (player) faces.append(buildAvatar(player, "vote-avatar-sm"));
  }

  result.replaceChildren(count, faces);
  if (isWinner) {
    const badge = document.createElement("span");
    badge.className = "vs-card-badge";
    badge.textContent = "Moves on";
    result.append(badge);
  }
  result.hidden = false;
}

function renderMatch() {
  show("match");
  const match = view.match;
  progressEl.textContent = `Vote ${match.number} of ${match.total}`;
  roundEl.textContent =
    match.roundMatches > 1 ? `${match.round} · match ${match.roundMatch} of ${match.roundMatches}` : match.round;

  const key = `${match.index}`;
  if (builtFor !== key) {
    builtFor = key;
    const vs = document.createElement("span");
    vs.className = "matchup-vs";
    vs.textContent = "VS";
    matchupEl.replaceChildren(
      buildGameCard(match.a, () => vote(match.a.appId)),
      vs,
      buildGameCard(match.b, () => vote(match.b.appId))
    );
  }

  const [aEl, bEl] = matchupEl.querySelectorAll(".vs-card");
  const voting = canVote();
  for (const card of [aEl, bEl]) {
    card.disabled = !voting;
    card.classList.toggle("is-mine", Number(card.dataset.appId) === match.myVote);
  }

  if (view.phase === "reveal" && match.result) {
    const { winner, tie, votersA, votersB } = match.result;
    for (const [card, voters] of [[aEl, votersA], [bEl, votersB]]) {
      const won = Number(card.dataset.appId) === winner;
      card.classList.toggle("is-picked", won);
      card.classList.toggle("is-out", !won);
      if (card.querySelector(".vs-card-result").hidden) fillResult(card, voters, won);
    }
    const winnerName = winner === match.a.appId ? match.a.name : match.b.name;
    bannerEl.textContent = tie
      ? votersA.length === 0
        ? `Nobody voted, so a coin flip sent ${winnerName} through.`
        : `It's a tie! A coin flip sent ${winnerName} through.`
      : `${winnerName} moves on.`;
    bannerEl.className = "vote-banner is-result";
  } else {
    bannerEl.className = "vote-banner";
    if (!view.amPlaying) {
      bannerEl.textContent = "You weren't ready when it started, so you're watching this one.";
    } else if (match.myVote) {
      const waiting = match.voterCount - match.votedCount;
      bannerEl.textContent =
        waiting > 0 ? `Locked in. Waiting on ${waiting} more...` : "Locked in.";
    } else {
      bannerEl.textContent = "Pick the one you'd rather play. The arrow keys work too.";
    }
  }

  // Faces of the players, ticked off as they lock in. Which game they picked
  // stays hidden until the reveal
  matchPlayersEl.replaceChildren(
    ...view.players
      .filter((p) => p.participant)
      .map((p) => {
        const li = document.createElement("li");
        li.className = `vote-player-chip ${p.voted ? "is-voted" : ""}`;
        li.title = `${p.displayName}${p.voted ? " has voted" : " is deciding"}`;
        li.append(buildAvatar(p));
        return li;
      })
  );
}

/* ---------- done / empty ---------- */

function renderDone() {
  show("done");
  stopPolling();
  progressEl.textContent = "";
  if (builtFor === "done") return;
  builtFor = "done";

  document.getElementById("champion").replaceChildren(buildGameCard(view.champion, null));
  document.getElementById("vote-history").replaceChildren(
    ...view.history.map((m) => {
      // round | game A | score | game B, with the winner lit up
      const li = document.createElement("li");
      const aWon = m.winner === m.a.appId;
      li.className = "vote-history-row";

      const round = document.createElement("span");
      round.className = "vote-history-round";
      round.textContent = m.round;

      const a = document.createElement("span");
      a.className = `vote-history-game is-left ${aWon ? "is-winner" : ""}`;
      a.textContent = m.a.name;

      const score = document.createElement("span");
      score.className = "vote-history-score";
      score.textContent = `${m.votesA} – ${m.votesB}`;
      if (m.tie) {
        const flip = document.createElement("small");
        flip.textContent = "coin flip";
        score.append(flip);
      }

      const b = document.createElement("span");
      b.className = `vote-history-game ${aWon ? "" : "is-winner"}`;
      b.textContent = m.b.name;

      li.append(round, a, score, b);
      return li;
    })
  );
}

function renderEmpty() {
  show("empty");
  progressEl.textContent = "";
  document.getElementById("empty-note").textContent = isHost()
    ? `${view.emptyReason} Loosen the session settings in the lobby, then set up again.`
    : `${view.emptyReason} Waiting for the host to change the settings.`;
  resetBtn.hidden = !isHost();
}

/* ---------- timer ---------- */

function remainingMs() {
  if (!view || !view.deadline) return 0;
  return Math.max(0, view.deadline - (Date.now() + clockOffset));
}

// Runs every frame so the bar moves smoothly between polls
function drawTimer() {
  const live = view && (view.phase === "vote" || view.phase === "reveal");
  timerEl.hidden = !live;
  timebarEl.hidden = !live;

  if (live) {
    const left = remainingMs();
    const seconds = Math.ceil(left / 1000);
    const voting = view.phase === "vote";
    timerEl.textContent = voting ? `${seconds}` : `Next in ${seconds}`;
    timerEl.classList.toggle("is-urgent", voting && left <= URGENT_MS);
    timebarEl.classList.toggle("is-urgent", voting && left <= URGENT_MS);
    timebarEl.classList.toggle("is-reveal", !voting);
    const total = voting ? VOTE_MS : Math.max(left, 1);
    timebarFillEl.style.transform = `scaleX(${voting ? left / total : 1})`;

    // Out of time: stop accepting clicks before the server's answer lands
    if (voting && left === 0) {
      for (const card of matchupEl.querySelectorAll("button.vs-card")) card.disabled = true;
    }
  }
  window.requestAnimationFrame(drawTimer);
}

/* ---------- polling ---------- */

function apply(next) {
  clockOffset = next.serverNow - Date.now();
  if (view && view.phase !== next.phase && next.phase !== "reveal") builtFor = null;
  view = next;
}

function render() {
  if (!view) return;
  if (view.phase === "lobby") renderLobby();
  else if (view.phase === "vote" || view.phase === "reveal") renderMatch();
  else if (view.phase === "done") renderDone();
  else if (view.phase === "empty") renderEmpty();
}

async function poll() {
  try {
    const next = await getVote(playSessionId);
    // A vote in flight already drew its optimistic state; don't flash it back
    if (!sending && (!view || next.version !== view.version || next.phase !== view.phase)) {
      apply(next);
      render();
    } else if (!sending) {
      apply(next);
    }
  } catch (err) {
    console.error("Could not refresh the vote:", err);
    progressEl.textContent = "Lost touch with the vote. Retrying...";
  }
  if (pollTimer !== null) pollTimer = window.setTimeout(poll, VOTE_POLL_MS);
}

function startPolling() {
  if (pollTimer !== null) return;
  pollTimer = 0;
  poll();
}

function stopPolling() {
  if (pollTimer) window.clearTimeout(pollTimer);
  pollTimer = null;
}

/* ---------- dev panel ---------- */

function renderDevPanel() {
  const panel = document.getElementById("dev-panel");
  panel.hidden = false;

  const as = devPlayingAs();
  document.getElementById("dev-playing-as").textContent = as
    ? `This tab plays as ${playerName(as)}`
    : "This tab plays as you";

  const botsBtn = document.getElementById("dev-bots");
  botsBtn.textContent = `Bots: ${devBotsOn() ? "on" : "off"}`;

  // One link per other member: each opens a tab that plays as them
  const links = document.getElementById("dev-open-as");
  links.replaceChildren(
    ...view.players
      .filter((p) => p.steamId !== mySteamId)
      .map((p) => {
        const a = document.createElement("a");
        a.className = "btn btn-sm btn-muted";
        a.href = `survey.html?session=${encodeURIComponent(playSessionId)}&as=${encodeURIComponent(p.steamId)}`;
        a.target = "_blank";
        a.textContent = `Open as ${p.displayName}`;
        return a;
      })
  );
}

/* ---------- start up ---------- */

document.addEventListener("keydown", (event) => {
  if (!view || steps.match.hidden || !canVote()) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    vote(view.match.a.appId);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    vote(view.match.b.appId);
  }
});

// Opening the invite link is what joins someone to the session. Returns false
// (and says why) when the link can't be used
async function joinFromInvite() {
  let session;
  try {
    session = await getPlaySession(playSessionId);
  } catch (err) {
    console.error("Could not load the session:", err);
    session = null;
  }
  const reason = session
    ? joinBlockedReason(session, mySteamId)
    : "This invite link doesn't match a session.";
  if (reason) {
    document.getElementById("unavailable-note").textContent = reason;
    progressEl.textContent = "";
    show("unavailable");
    return false;
  }
  await joinPlaySession(playSessionId);
  return true;
}

document.addEventListener("DOMContentLoaded", async () => {
  if (!signedIn) return;
  renderHeaderAccount();

  budgetEl.max = String(BUDGET_STOPS.length - 1);
  budgetEl.value = String(DEFAULT_STOP);
  budgetEl.addEventListener("input", showBudget);
  showBudget();

  readyBtn.addEventListener("click", toggleReady);
  startBtn.addEventListener("click", start);
  resetBtn.addEventListener("click", async () => {
    apply(await resetVote(playSessionId));
    builtFor = null;
    render();
  });

  try {
    // Normally reached from a lobby link; fall back to the active session so
    // opening survey.html directly still works
    playSessionId = new URLSearchParams(window.location.search).get("session");
    const auth = await getAuthSession();
    mySteamId = auth.steamId;
    if (!playSessionId) playSessionId = auth.activeGroupId;

    document.getElementById("back-to-lobby").href =
      `groups.html?session=${encodeURIComponent(playSessionId)}`;

    if (!(await joinFromInvite())) return;

    apply(await getVote(playSessionId));
    render();
    startPolling();
    window.requestAnimationFrame(drawTimer);

    if (USE_MOCK) {
      renderDevPanel();
      document.getElementById("dev-bots").addEventListener("click", () => {
        devSetBots(!devBotsOn());
        renderDevPanel();
      });
      // Stands in for someone else opening the invite link
      document.getElementById("dev-add-player").addEventListener("click", async () => {
        const added = await devAddMockPlayer(playSessionId);
        if (!added) window.alert("No more test players can join this session.");
        apply(await getVote(playSessionId));
        render();
        renderDevPanel();
      });
      document.getElementById("dev-reset").addEventListener("click", async () => {
        apply(await resetVote(playSessionId));
        builtFor = null;
        startPolling();
        render();
      });
    }
  } catch (err) {
    console.error("Could not load the vote:", err);
    progressEl.textContent = "Could not load this session's vote";
  }
});
