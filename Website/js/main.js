import { getSession, getUser, getRecommendations } from "./api.js";

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const session = await getSession();
    const user = await getUser();
    const recs = await getRecommendations(session.activeGroupId);
    console.log("session", session);
    console.log("user", user);
    console.log("recommendations", recs);
  } catch (err) {
    console.error("Data load failed:", err);
  }
});
