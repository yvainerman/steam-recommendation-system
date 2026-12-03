import {
  VOTE_MS,
  GENRE_MS,
  VOTE_POLL_MS,
  SESSION_CAPACITY,
  getVote,
  castVote,
  pickVoteGenres,
  resetVote,
} from "./api.js";
import { formatPrice } from "./format.js";
import { buildSeat, slideSeatsFrom } from "./seats.js";

// The live group vote, drawn inside the lobby page (groups.html) so starting
// it never reloads anything: the lobby hands over the seat row and the vote
// takes it from there. The server (js/mock-vote.js for now) runs the clock and
// the bracket; this polls it, draws whatever phase it's in, and sends votes.
// It never decides anything about the game itself.
//
// createVoteView() wires it to the page once; show() starts it and stop()
// hands the page back to the lobby

const PLACEHOLDER_AVATAR = "assets/avatar-placeholder.svg";
const URGENT_MS = 3000;

export function createVoteView({ seatsEl, onLeave }) {
  let playSessionId = null;
  let mySteamId = null;
  let view = null;
  // Server time minus ours, so the countdown matches the server's deadline
  let clockOffset = 0;
  // The matchup the cards were last built for. Cards are only rebuilt when
  // this changes, so a poll mid-vote doesn't reload the art
  let builtFor = null;
  let pollTimer = null;
  let frame = null;
  let sending = false;
  let active = false;
  // Seat positions from the lobby, used once to slide the seats over
  let slideFrom = null;

  const progressEl = document.getElementById("vote-progress");
  const timerEl = document.getElementById("vote-timer");
  const timebarEl = document.getElementById("vote-timebar");
  const timebarFillEl = document.getElementById("vote-timebar-fill");
  const steps = {
    genres: document.getElementById("step-genres"),
    match: document.getElementById("step-match"),
    done: document.getElementById("step-done"),
    empty: document.getElementById("step-empty"),
  };
  const roundEl = document.getElementById("match-round");
  const matchupEl = document.getElementById("matchup");
  const resetBtn = document.getElementById("reset-vote");
  const genreGridEl = document.getElementById("genre-grid");
  const genreSubmitBtn = document.getElementById("genre-submit");
  // The genres ticked on this screen, before they're sent
  let genreSelection = new Set();
  genreSubmitBtn.addEventListener("click", sendGenres);

  // "No games fit": back to the lobby, where the host can loosen the settings
  resetBtn.addEventListener("click", async () => {
    try {
      await resetVote(playSessionId);
    } catch (err) {
      console.error("Could not reset the vote:", err);
    }
    leave();
  });

  document.addEventListener("keydown", (event) => {
    if (!active || !view || steps.match.hidden || !canVote()) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      vote(view.match.a.appId);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      vote(view.match.b.appId);
    }
  });

  const titleEl = document.getElementById("vote-title");
  const voteMainEl = document.getElementById("vote-main");

  function showStep(name) {
    for (const [key, el] of Object.entries(steps)) {
      el.hidden = key !== name;
    }
    const done = name === "done";
    titleEl.textContent = done ? "Results" : "Vote";
    // The results don't need the timer
    voteMainEl.classList.toggle("is-done", done);
  }

  function isHost() {
    return view && view.hostSteamId === mySteamId;
  }

  function leave() {
    stop();
    onLeave();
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

  /* ---------- the players along the bottom ---------- */

  // Only the players in the vote get a seat, centred, with no empty ones;
  // their light turns green once they've voted on the current matchup
  function renderSeats() {
    const players = view.players.filter((p) => p.participant);
    const live = view.phase === "vote" || view.phase === "reveal" || view.phase === "genres";
    seatsEl.style.setProperty("--seats", String(SESSION_CAPACITY));
    seatsEl.replaceChildren(
      ...players.map((p) =>
        buildSeat(p, {
          isHost: p.steamId === view.hostSteamId,
          isMe: p.steamId === mySteamId,
          lit: live ? Boolean(p.voted) : true,
          labels: { on: live ? (view.phase === "genres" ? "Sent their genres" : "Voted") : "Played", off: "Deciding" },
        })
      )
    );
    if (slideFrom) {
      slideSeatsFrom(seatsEl, slideFrom);
      slideFrom = null;
    }
  }

  /* ---------- genres question ---------- */

  // Each tile is a button that toggles; once sent they lock, showing what was sent
  function renderGenres() {
    showStep("genres");
    const g = view.genres;
    progressEl.textContent = "Before the bracket";
    roundEl.textContent = "Preferred genres";
    if (!view.amPlaying) progressEl.textContent += " · Watching";

    const sent = Array.isArray(g.myPicks);
    const chosen = sent ? new Set(g.myPicks) : genreSelection;
    const canPick = view.amPlaying && !sent && !sending && remainingMs() > 0;

    if (builtFor !== "genres") {
      builtFor = "genres";
      genreSelection = new Set();
      genreGridEl.replaceChildren(
        ...g.options.map((name, i) => {
          const tile = document.createElement("button");
          tile.type = "button";
          tile.className = "genre-tile";
          tile.dataset.genre = name;
          // Each genre gets its own colour from the same family
          tile.style.setProperty("--hue", String((i * 45 + 200) % 360));
          const label = document.createElement("span");
          label.className = "genre-name";
          label.textContent = name;
          const check = document.createElement("span");
          check.className = "genre-check";
          check.setAttribute("aria-hidden", "true");
          check.textContent = "✓";
          tile.append(label, check);
          tile.addEventListener("click", () => {
            if (tile.disabled) return;
            if (genreSelection.has(name)) genreSelection.delete(name);
            else genreSelection.add(name);
            renderGenres();
          });
          return tile;
        })
      );
    }

    for (const tile of genreGridEl.querySelectorAll(".genre-tile")) {
      const on = chosen.has(tile.dataset.genre);
      tile.classList.toggle("is-on", on);
      tile.setAttribute("aria-pressed", String(on));
      tile.disabled = !canPick;
    }

    genreSubmitBtn.hidden = !view.amPlaying;
    genreSubmitBtn.disabled = !canPick;
    genreSubmitBtn.textContent = sent
      ? "Locked In"
      : genreSelection.size === 0
        ? "Lock In (no preference)"
        : `Lock In ${genreSelection.size} Genre${genreSelection.size === 1 ? "" : "s"}`;
    genreSubmitBtn.classList.toggle("is-sent", sent);

    renderSeats();
  }

  async function sendGenres() {
    if (sending || !view || view.phase !== "genres") return;
    sending = true;
    genreSubmitBtn.disabled = true;
    try {
      apply(await pickVoteGenres(playSessionId, [...genreSelection]));
    } catch (err) {
      console.error("Could not send genres:", err);
      progressEl.textContent = err.message;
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
      progressEl.textContent = err.message;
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
    showStep("match");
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

    // The reveal lives on the cards themselves (votes, faces, "Moves on"), so
    // there's no line of text under them and they can use that height
    if (view.phase === "reveal" && match.result) {
      const { winner, votersA, votersB } = match.result;
      for (const [card, voters] of [[aEl, votersA], [bEl, votersB]]) {
        const won = Number(card.dataset.appId) === winner;
        card.classList.toggle("is-picked", won);
        card.classList.toggle("is-out", !won);
        if (card.querySelector(".vs-card-result").hidden) fillResult(card, voters, won);
      }
    }
    // Someone who wasn't ready when it started can only watch
    if (!view.amPlaying) progressEl.textContent += " · Watching";

    renderSeats();
  }

  /* ---------- done / empty ---------- */

  function renderDone() {
    showStep("done");
    stopPolling();
    progressEl.textContent = "";
    renderSeats();
    if (builtFor === "done") return;
    builtFor = "done";

    // The winner, big, with its tag and how it won the final
    const card = buildGameCard(view.champion, null);
    card.classList.add("is-winner");
    const badge = document.createElement("span");
    badge.className = "podium-badge";
    badge.textContent = "Winner";
    card.append(badge);
    const final = view.history[view.history.length - 1];
    if (final) {
      const won = final.winner === final.a.appId;
      const note = document.createElement("span");
      note.className = "podium-note";
      note.textContent = final.tie
        ? `Won the final on a coin flip (${won ? final.votesA : final.votesB}–${won ? final.votesB : final.votesA})`
        : `Won the final ${won ? final.votesA : final.votesB}–${won ? final.votesB : final.votesA}`;
      card.querySelector(".vs-card-body").append(note);
    }
    document.getElementById("champion").replaceChildren(card);

    document.getElementById("vote-history").replaceChildren(
      ...rankLosers(view.history).map((entry, i) => buildStandingRow(entry, i + 2))
    );
  }

  // Everyone who lost, best first: the further they got, the higher they
  // rank, and within a round the one with more votes goes first
  function rankLosers(history) {
    const roundOrder = [];
    for (const m of history) if (!roundOrder.includes(m.round)) roundOrder.push(m.round);
    const lastIndex = history.length - 1;
    return history
      .map((m, index) => {
        const aWon = m.winner === m.a.appId;
        return {
          game: aWon ? m.b : m.a,
          round: m.round,
          depth: roundOrder.indexOf(m.round),
          isFinal: index === lastIndex,
          mine: aWon ? m.votesB : m.votesA,
          theirs: aWon ? m.votesA : m.votesB,
          tie: m.tie,
        };
      })
      .sort((x, y) => y.depth - x.depth || y.mine - x.mine);
  }

  // #rank | small art | name, and where and how it went out
  function buildStandingRow(entry, rank) {
    const li = document.createElement("li");
    li.className = "podium-row";

    const num = document.createElement("span");
    num.className = "podium-rank";
    num.textContent = `#${rank}`;

    const img = document.createElement("img");
    img.className = "podium-art";
    img.src = entry.game.imageUrl || "assets/game-placeholder.svg";
    img.alt = "";
    img.addEventListener("error", () => {
      img.src = "assets/game-placeholder.svg";
    });

    const text = document.createElement("span");
    text.className = "podium-text";
    const name = document.createElement("span");
    name.className = "podium-name";
    name.textContent = entry.game.name || `App ${entry.game.appId}`;
    const detail = document.createElement("span");
    detail.className = "podium-detail";
    // Just the round it went out in and the score, so it fits beside the name
    detail.textContent = `${entry.round} · ${entry.mine}–${entry.theirs}${entry.tie ? " (coin flip)" : ""}`;
    detail.title = entry.isFinal ? "Lost the final" : `Out in the ${entry.round.toLowerCase()}`;
    text.append(name, detail);

    li.append(num, img, text);
    return li;
  }

  function renderEmpty() {
    showStep("empty");
    progressEl.textContent = "";
    renderSeats();
    document.getElementById("empty-note").textContent = isHost()
      ? `${view.emptyReason} Loosen the session settings in the lobby and start again.`
      : `${view.emptyReason} Waiting for the host to change the settings.`;
    resetBtn.hidden = !isHost();
  }

  /* ---------- timer ---------- */

  function remainingMs() {
    if (!view || !view.deadline) return 0;
    return Math.max(0, view.deadline - (Date.now() + clockOffset));
  }

  // Runs every frame while the vote is showing, so the bar moves smoothly
  // between polls
  function drawTimer() {
    const live =
      view && (view.phase === "vote" || view.phase === "reveal" || view.phase === "genres");
    timerEl.hidden = !live;
    timebarEl.hidden = !live;

    if (live) {
      const left = remainingMs();
      const seconds = Math.ceil(left / 1000);
      const genres = view.phase === "genres";
      const voting = view.phase === "vote" || genres;
      timerEl.textContent = voting ? `${seconds}` : `Next in ${seconds}`;
      timerEl.classList.toggle("is-urgent", voting && left <= URGENT_MS);
      timebarEl.classList.toggle("is-urgent", voting && left <= URGENT_MS);
      timebarEl.classList.toggle("is-reveal", !voting);
      const total = genres ? GENRE_MS : voting ? VOTE_MS : Math.max(left, 1);
      timebarFillEl.style.transform = `scaleX(${voting ? left / total : 1})`;

      // Out of time: stop accepting clicks before the server's answer lands
      if (voting && left === 0) {
        for (const card of matchupEl.querySelectorAll("button.vs-card")) card.disabled = true;
        if (genres) {
          for (const tile of genreGridEl.querySelectorAll(".genre-tile")) tile.disabled = true;
          genreSubmitBtn.disabled = true;
        }
      }
    }
    frame = active ? window.requestAnimationFrame(drawTimer) : null;
  }

  /* ---------- polling ---------- */

  function apply(next) {
    clockOffset = next.serverNow - Date.now();
    if (view && view.phase !== next.phase && next.phase !== "reveal") builtFor = null;
    view = next;
  }

  function render() {
    if (!active || !view) return;
    // Back to the lobby phase (the host reset it): the lobby takes over again
    if (view.phase === "lobby") leave();
    else if (view.phase === "genres") renderGenres();
    else if (view.phase === "vote" || view.phase === "reveal") renderMatch();
    else if (view.phase === "done") renderDone();
    else if (view.phase === "empty") renderEmpty();
  }

  async function poll() {
    try {
      const next = await getVote(playSessionId);
      if (!active) return;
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

  function stopPolling() {
    if (pollTimer) window.clearTimeout(pollTimer);
    pollTimer = null;
  }

  /* ---------- start / stop ---------- */

  // Takes over from the lobby with the vote it just fetched. `fromSeats` is
  // where the lobby's seats were (captureSeats), so they slide into place
  function show({ sessionId, steamId, initialView, fromSeats = null }) {
    playSessionId = sessionId;
    mySteamId = steamId;
    view = null;
    builtFor = null;
    sending = false;
    slideFrom = fromSeats;
    active = true;
    apply(initialView);
    render();
    if (!active) return;
    if (view.phase !== "done") {
      pollTimer = 0;
      pollTimer = window.setTimeout(poll, VOTE_POLL_MS);
    }
    if (frame === null) frame = window.requestAnimationFrame(drawTimer);
  }

  function stop() {
    active = false;
    stopPolling();
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
  }

  return { show, stop, isActive: () => active };
}
