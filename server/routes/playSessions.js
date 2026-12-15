import express from "express";
import { save } from "../db.js";
import { getLibraryGames } from "../lib/libraries.js";
import { groupResults } from "../lib/recommend.js";
import {
    DEFAULT_FILTERS,
    activeSessionFor,
    createSession,
    findMember,
    hostOnly,
    isFinished,
    loadSession,
    newMember,
    publicSession,
    touch,
} from "../lib/sessionStore.js";

const router = express.Router();

function mergeFilters(current, input) {
    const filters = { ...DEFAULT_FILTERS, ...current };

    if (input.maxBuyers !== undefined) {
        const ok = input.maxBuyers === null || (Number.isInteger(input.maxBuyers) && input.maxBuyers >= 0);
        if (!ok) return null;
        filters.maxBuyers = input.maxBuyers;
    }

    for (const key of ["includedTags", "excludedTags"]) {
        if (input[key] === undefined) continue;
        const ok = Array.isArray(input[key]) && input[key].every((tag) => typeof tag === "string");
        if (!ok) return null;
        filters[key] = [...new Set(input[key])];
    }

    return filters;
}

router.post("/play-sessions", (req, res) => {
    const me = req.user.steamId;
    const existing = activeSessionFor(me);
    if (existing) {
        touch(existing, me);
        return res.json(publicSession(existing, me));
    }
    res.json(publicSession(createSession(req.user), me));
});

router.get("/play-sessions/active", (req, res) => {
    const me = req.user.steamId;
    const session = activeSessionFor(me);
    if (!session) return res.json(null);
    touch(session, me);
    res.json(publicSession(session, me));
});

router.get("/play-sessions/:id", loadSession, (req, res) => {
    res.json(publicSession(req.playSession, req.user.steamId));
});

router.patch("/play-sessions/:id", loadSession, hostOnly, (req, res) => {
    const session = req.playSession;
    if (isFinished(session)) {
        return res.status(409).json({ error: "cannot_change", reason: "finished" });
    }
    if (session.vote && session.vote.phase !== "lobby") {
        return res.status(409).json({ error: "cannot_change", reason: "vote_started" });
    }

    const filters = mergeFilters(session.filters, (req.body && req.body.filters) || {});
    if (!filters) return res.status(400).json({ error: "bad_filters" });

    session.filters = filters;
    save();
    res.json(publicSession(session, req.user.steamId));
});

router.post("/play-sessions/:id/members", loadSession, (req, res) => {
    const session = req.playSession;
    const me = req.user.steamId;

    if (!findMember(session, me)) {
        if (isFinished(session)) {
            return res.status(409).json({ error: "cannot_join", reason: "finished" });
        }
        if (session.members.length >= session.capacity) {
            return res.status(409).json({ error: "cannot_join", reason: "full" });
        }
        session.members.push(newMember(req.user));
        save();
    }

    res.json(publicSession(session, me));
});

router.delete("/play-sessions/:id/members/me", loadSession, (req, res) => {
    const session = req.playSession;
    const me = req.user.steamId;

    session.members = session.members.filter((m) => m.steamId !== me);

    if (session.members.length === 0) {
        session.status = "closed";
    } else if (session.hostSteamId === me) {
        session.hostSteamId = session.members[0].steamId;
    }

    save();
    res.json({ ok: true });
});

router.post("/play-sessions/:id/close", loadSession, hostOnly, (req, res) => {
    const session = req.playSession;
    if (!isFinished(session)) {
        session.status = "complete";
        save();
    }
    res.json({ ok: true, status: session.status });
});

router.get("/play-sessions/:id/tags", loadSession, async (req, res) => {
    const counts = {};
    for (const member of req.playSession.members) {
        for (const game of await getLibraryGames(member.steamId)) {
            for (const genre of game.genres || []) counts[genre] = (counts[genre] || 0) + 1;
        }
    }
    const tags = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
    res.json({ tags });
});

router.get("/play-sessions/:id/recommendations", loadSession, async (req, res) => {
    const relaxed = req.query.relaxed === "true";
    res.json(await groupResults(req.playSession, { relaxed }));
});

export default router;
