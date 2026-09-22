import { getAuthSession, getSurveyDeck, submitSurvey } from "./api.js";
import { isLoggedIn } from "./auth.js";
import { renderHeaderAccount } from "./header.js";

if (!isLoggedIn()) {
  window.location.replace("index.html");
}

const SWIPE_THRESHOLD = 100;
const FLY_MS = 300;

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let cards = [];
let playSessionId = null;
let index = 0;
let answers = [];
let animating = false;

const deckEl = document.getElementById("deck");
const stageEl = document.getElementById("survey-stage");
const doneEl = document.getElementById("survey-done");
const progressEl = document.getElementById("survey-progress");
const summaryEl = document.getElementById("survey-summary");
const undoBtn = document.getElementById("undo");
const submitBtn = document.getElementById("submit");

function buildCard(card, isTop) {
  const el = document.createElement("article");
  el.className = isTop ? "swipe-card swipe-card-top" : "swipe-card swipe-card-behind";

  if (card.imageUrl) {
    const img = document.createElement("img");
    img.className = "swipe-card-img";
    img.src = card.imageUrl;
    img.alt = "";
    // A dead or blocked image URL shouldn't leave a broken icon in the card
    img.addEventListener("error", () => img.remove());
    el.append(img);
  }

  const body = document.createElement("div");
  body.className = "swipe-card-body";

  const title = document.createElement("h2");
  title.className = "swipe-card-title";
  title.textContent = card.name || `App ${card.appId}`;
  body.append(title);

  const tags = Array.isArray(card.tags) ? card.tags : [];
  if (tags.length > 0) {
    const row = document.createElement("div");
    row.className = "swipe-card-tags";
    for (const tag of tags) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = tag;
      row.append(chip);
    }
    body.append(row);
  }

  el.append(body);
  return el;
}

function flyOut(el, choice) {
  const sign = choice === "like" ? 1 : -1;
  el.style.transform = `translate(${sign * 600}px, 0) rotate(${sign * 18}deg)`;
  el.style.opacity = "0";
}

function choose(choice) {
  if (animating || index >= cards.length) return;
  animating = true;

  const top = deckEl.querySelector(".swipe-card-top");
  if (top) flyOut(top, choice);

  window.setTimeout(() => {
    answers.push({ appId: cards[index].appId, choice });
    index += 1;
    animating = false;
    render();
  }, reduceMotion ? 0 : FLY_MS);
}

function attachDrag(el) {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let dx = 0;

  el.addEventListener("pointerdown", (event) => {
    if (animating) return;
    dragging = true;
    dx = 0;
    startX = event.clientX;
    startY = event.clientY;
    el.setPointerCapture(event.pointerId);
    el.classList.add("is-dragging");
  });

  el.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    dx = event.clientX - startX;
    const dy = event.clientY - startY;
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.05}deg)`;
  });

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    el.classList.remove("is-dragging");

    if (Math.abs(dx) > SWIPE_THRESHOLD) {
      // Leave the current transform in place so the fly-off starts from where
      // the card actually is rather than snapping back to the center first
      choose(dx > 0 ? "like" : "pass");
    } else {
      el.style.transform = "";
    }
  }

  el.addEventListener("pointerup", endDrag);
  el.addEventListener("pointercancel", endDrag);
}

function render() {
  undoBtn.disabled = answers.length === 0;

  if (cards.length === 0) {
    progressEl.textContent = "No games to review";
    stageEl.hidden = true;
    doneEl.hidden = true;
    return;
  }

  if (index >= cards.length) {
    progressEl.textContent = `${cards.length} / ${cards.length}`;
    stageEl.hidden = true;
    doneEl.hidden = false;
    const likes = answers.filter((a) => a.choice === "like").length;
    summaryEl.textContent = `${likes} liked, ${answers.length - likes} passed.`;
    return;
  }

  stageEl.hidden = false;
  doneEl.hidden = true;
  progressEl.textContent = `${index + 1} / ${cards.length}`;

  deckEl.replaceChildren();
  // The next card renders first so the current one stacks on top of it.
  if (cards[index + 1]) {
    deckEl.append(buildCard(cards[index + 1], false));
  }
  const top = buildCard(cards[index], true);
  deckEl.append(top);
  attachDrag(top);
}

function undo() {
  if (animating || answers.length === 0) return;
  answers.pop();
  index -= 1;
  render();
}

document.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    choose("pass");
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    choose("like");
  }
});

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();

  document.getElementById("pass").addEventListener("click", () => choose("pass"));
  document.getElementById("like").addEventListener("click", () => choose("like"));
  undoBtn.addEventListener("click", undo);

  submitBtn.addEventListener("click", async () => {
    submitBtn.disabled = true;
    try {
      await submitSurvey(playSessionId, answers);
      window.location.href = `groups.html?session=${encodeURIComponent(playSessionId)}`;
    } catch (err) {
      console.error("Survey submit failed:", err);
      submitBtn.disabled = false;
    }
  });

  try {
    // Normally reached from a lobby link; fall back to the active session so
    // opening survey.html directly still works
    playSessionId = new URLSearchParams(window.location.search).get("session");
    if (!playSessionId) {
      const auth = await getAuthSession();
      playSessionId = auth.activeGroupId;
    }
    const deck = await getSurveyDeck(playSessionId);
    cards = Array.isArray(deck.cards) ? deck.cards : [];
    render();
  } catch (err) {
    console.error("Survey deck load failed:", err);
    progressEl.textContent = "Could not load the deck";
  }
});
