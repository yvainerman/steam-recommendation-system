import { devPlayingAs } from "./api.js";
import { getDisplayName } from "./auth.js";

// The row of player seats along the bottom of the lobby, which stays put
// when the vote starts: the seats just slide from their lobby spots into the
// vote's row (captureSeats, then slideSeatsFrom)

const CROWN_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5l3 3 3-5 3 5 3-3-1.2 7H3.2L2 5Zm1.3 8.5h9.4v1.2H3.3v-1.2Z" fill="currentColor"/></svg>';

// One filled seat: HOST / YOU tags, face, then name. The face lights up green
// when `lit`; what that means is up to the page (ready in the lobby, voted in
// the vote), and `labels` says what each state means for screen readers
export function buildSeat(player, { isHost, isMe, lit, labels }) {
  const li = document.createElement("li");
  li.className = `seat ${lit ? "is-lit" : ""}`.trim();
  li.dataset.steamId = player.steamId;

  const tags = document.createElement("span");
  tags.className = "seat-tags";
  if (isHost) tags.append(badge("Host", "is-host", CROWN_SVG));
  if (isMe) tags.append(badge("You", "is-you"));

  const avatar = document.createElement("img");
  avatar.className = "seat-avatar";
  avatar.src = player.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });

  const name = document.createElement("span");
  name.className = "seat-name";
  // Your own seat shows the name typed at sign-in, so it matches the header
  // (unless this tab is playing as someone else, see ?as=)
  name.textContent = isMe && !devPlayingAs()
    ? getDisplayName() || player.displayName
    : player.displayName || player.steamId;
  const state = lit ? labels.on : labels.off;
  name.title = `${name.textContent}: ${state}`;
  // Said out loud, since the green glow is only something you can see
  const stateText = document.createElement("span");
  stateText.className = "visually-hidden";
  stateText.textContent = `, ${state}`;

  li.append(tags, avatar, name, stateText);
  return li;
}

// A seat nobody has taken yet: just a plus, so the host can see there's room
export function buildOpenSeat() {
  const li = document.createElement("li");
  li.className = "seat is-open";
  li.setAttribute("aria-label", "Open seat");
  const icon = document.createElement("span");
  icon.className = "seat-plus";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "+";
  li.append(icon);
  return li;
}

/* ---------- lobby -> vote handoff ---------- */

// Where each seat is on screen right now, by steamId. The lobby takes this
// just before it switches to the vote
export function captureSeats(listEl) {
  const rects = {};
  for (const seat of listEl.querySelectorAll(".seat[data-steam-id]")) {
    const r = seat.getBoundingClientRect();
    rects[seat.dataset.steamId] = { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  return rects;
}

// Once the vote has redrawn the row, each seat starts where it was (from
// captureSeats) and glides to where it is now, resizing on the way. Anyone
// who wasn't in the old row just fades in
export function slideSeatsFrom(listEl, rects) {
  if (!rects || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const seat of listEl.querySelectorAll(".seat[data-steam-id]")) {
    const from = rects[seat.dataset.steamId];
    if (!from) {
      seat.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 250, fill: "backwards" });
      continue;
    }
    const to = seat.getBoundingClientRect();
    seat.animate(
      [
        {
          transformOrigin: "top left",
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
        },
        { transformOrigin: "top left", transform: "none" },
      ],
      { duration: 600, easing: "cubic-bezier(0.22, 0.8, 0.26, 1)" }
    );
  }
}

function badge(label, kind, iconSvg = "") {
  const el = document.createElement("span");
  el.className = `member-badge ${kind}`;
  // The icon is our own fixed markup; the label goes in as text
  el.innerHTML = iconSvg;
  el.append(label);
  return el;
}
