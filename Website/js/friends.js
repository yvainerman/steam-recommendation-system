import { getUser } from "./api.js";
import { requireLogin } from "./guard.js";
import { renderHeaderAccount } from "./header.js";

requireLogin();

// Read-only for now. Picking who plays happens in the lobby, so this page is
// just the roster plus whether we can see each library
function buildFriend(friend) {
  const li = document.createElement("li");
  li.className = "friend-row";

  const avatar = document.createElement("img");
  avatar.className = "friend-avatar";
  avatar.src = friend.avatarUrl || "assets/avatar-placeholder.svg";
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    avatar.src = "assets/avatar-placeholder.svg";
  });

  const name = document.createElement("span");
  name.className = "friend-name";
  name.textContent = friend.displayName || friend.steamId;

  li.append(avatar, name);

  const status = document.createElement("span");
  const isPrivate = friend.profileVisibility === "private";
  status.className = isPrivate ? "friend-private" : "friend-public";
  status.textContent = isPrivate ? "Private profile" : "Library visible";
  li.append(status);

  return li;
}

document.addEventListener("DOMContentLoaded", async () => {
  renderHeaderAccount();

  const list = document.getElementById("friends-list");
  const count = document.getElementById("friends-count");
  const status = document.getElementById("friends-status");

  try {
    const user = await getUser();
    const friends = Array.isArray(user.friends) ? user.friends : [];

    if (friends.length === 0) {
      status.textContent = "No friends found on your Steam account.";
      return;
    }

    const visible = friends.filter(
      (f) => f.profileVisibility !== "private"
    ).length;
    count.textContent = `${friends.length} friends - ${visible} with a readable library`;

    list.append(...friends.map(buildFriend));
    status.hidden = true;
  } catch (err) {
    console.error("Could not load your friends:", err);
    status.textContent = "Could not load your friends list.";
  }
});
