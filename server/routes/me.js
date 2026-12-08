import express from "express";
import { db } from "../db.js";
import { getLibraryGames, refreshLibrary } from "../lib/libraries.js";
import { personalRecommendations } from "../lib/recommend.js";

const router = express.Router();

function picksFor(steamId) {
    return db.groupPicks
        .filter((pick) => pick.participants.includes(steamId))
        .sort((a, b) => b.playedAt.localeCompare(a.playedAt));
}

// auth-session.json
router.get("/session", (req, res) => {
    const expires = req.session.cookie.expires;
    res.json({
        authenticated: true,
        steamId: req.user.steamId,
        activeGroupId: null,
        groups: [],
        issuedAt: req.session.issuedAt || new Date().toISOString(),
        expiresAt: expires ? new Date(expires).toISOString() : null,
    });
});

// user.json
router.get("/me", async (req, res) => {
    const games = await getLibraryGames(req.user.steamId);
    res.json({
        steamId: req.user.steamId,
        displayName: req.user.displayName,
        avatarUrl: req.user.avatarUrl,
        profileVisibility: req.user.profileVisibility,
        libraryGameCount: games.length,
    });
});

// library.json
router.get("/me/games", async (req, res) => {
    res.json({
        steamId: req.user.steamId,
        games: await getLibraryGames(req.user.steamId),
    });
});

router.post("/me/games/refresh", async (req, res) => {
    const library = await refreshLibrary(req.user.steamId);
    const games = await getLibraryGames(req.user.steamId);
    res.json({ ok: true, refreshed: Boolean(library), gameCount: games.length });
});

// for-you.json
router.get("/me/recommendations", async (req, res) => {
    res.json(await personalRecommendations(req.user.steamId));
});

router.get("/me/group-picks", (req, res) => {
    res.json({
        picks: picksFor(req.user.steamId).map((pick) => ({
            playSessionId: pick.playSessionId,
            playedAt: pick.playedAt,
            playerCount: pick.playerCount,
            participants: pick.participants,
            game: pick.game,
        })),
    });
});

// past-sessions.json
router.get("/sessions", (req, res) => {
    res.json({
        sessions: picksFor(req.user.steamId).map((pick) => ({
            id: pick.playSessionId,
            groupId: null,
            groupName: pick.groupName,
            playedAt: pick.playedAt,
            memberCount: pick.playerCount,
            members: pick.members,
            topPick: {
                appId: pick.game.appId,
                name: pick.game.name,
                matchScore: pick.matchScore,
            },
        })),
    });
});

export default router;
