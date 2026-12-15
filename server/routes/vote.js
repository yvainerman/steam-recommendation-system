import express from "express";
import { db, save } from "../db.js";
import { findMember, hostOnly, isFinished, loadSession } from "../lib/sessionStore.js";
import { votePool } from "../lib/recommend.js";
import * as engine from "../lib/voteEngine.js";

const router = express.Router();

function viewFor(session, me, now) {
    return {
        ...engine.view(session.vote, me, now),
        hostSteamId: session.hostSteamId,
        memberCount: session.members.length,
    };
}

function prepare(session, me, now) {
    if (!session.vote) session.vote = engine.newGame(now);
    engine.syncPlayers(session.vote, session.members);
    if (findMember(session, me)) engine.heartbeat(session.vote, me, now);
    engine.tick(session.vote, now);
}

function recordIfDone(session, now) {
    const state = session.vote;
    if (state.phase !== "done" || state.recorded) return;
    state.recorded = true;

    for (const member of session.members) {
        if (state.participants.includes(member.steamId)) {
            member.surveyDone = true;
            member.budget = state.players[member.steamId].budget;
        }
    }
    if (!isFinished(session)) session.status = "ready";

    session.bracket = {
        seeds: state.seeds.map((g) => g.appId),
        matches: state.matches.map((m) => ({ a: m.a, b: m.b, votes: m.votes, winner: m.winner })),
        champion: state.champion,
    };

    const winner = state.seeds.find((g) => g.appId === state.champion);
    db.groupPicks = db.groupPicks.filter((pick) => pick.playSessionId !== session.id);
    db.groupPicks.push({
        playSessionId: session.id,
        playedAt: new Date(now).toISOString(),
        playerCount: state.participants.length,
        participants: [...state.participants],
        game: { appId: winner.appId, name: winner.name },
        matchScore: winner.matchScore,
        groupName: session.groupName,
        members: state.participants.map((id) => ({
            steamId: id,
            displayName: state.players[id].displayName,
            avatarUrl: state.players[id].avatarUrl,
        })),
    });
}

function runVote(req, res, action) {
    const session = req.playSession;
    const me = req.user.steamId;
    const now = Date.now();

    prepare(session, me, now);
    const result = action ? action(session.vote, me, now) : null;
    engine.tick(session.vote, now);
    recordIfDone(session, now);
    save();

    if (result && !result.ok) return res.status(409).json({ error: result.error });
    res.json(viewFor(session, me, now));
}

function isValidBudget(budget) {
    return budget === undefined || budget === null || (typeof budget === "number" && Number.isFinite(budget) && budget >= 0);
}

router.get("/play-sessions/:id/vote", loadSession, (req, res) => {
    runVote(req, res, null);
});

router.post("/play-sessions/:id/vote/ready", loadSession, (req, res) => {
    const { ready, budget } = req.body || {};
    if (!isValidBudget(budget)) return res.status(400).json({ error: "bad_budget" });

    runVote(req, res, (state, me) => {
        const result = engine.setReady(state, me, { ready, budget });
        const member = findMember(req.playSession, me);
        if (result.ok && member) member.budget = state.players[me].budget;
        return result;
    });
});

router.post("/play-sessions/:id/vote/start", loadSession, hostOnly, async (req, res) => {
    const session = req.playSession;
    if (isFinished(session)) return res.status(409).json({ error: "This session has already finished." });

    prepare(session, req.user.steamId, Date.now());
    const ready = Object.values(session.vote.players).filter((p) => p.ready);
    const pool = session.vote.phase === "lobby" && ready.length >= 2 ? await votePool(session, ready) : [];

    runVote(req, res, (state, me, now) => {
        const result = engine.start(state, pool, now);
        if (result.ok && state.phase === "vote") session.status = "voting";
        return result;
    });
});

router.post("/play-sessions/:id/vote/genres", loadSession, (req, res) => {
    const { genres } = req.body || {};
    if (!Array.isArray(genres)) return res.status(400).json({ error: "bad_genres" });

    runVote(req, res, (state, me, now) => engine.pickGenres(state, me, genres, now));
});

router.post("/play-sessions/:id/vote/votes", loadSession, (req, res) => {
    const { matchIndex, appId } = req.body || {};
    if (!Number.isInteger(matchIndex) || !Number.isInteger(appId)) {
        return res.status(400).json({ error: "bad_vote" });
    }

    runVote(req, res, (state, me, now) => engine.vote(state, me, matchIndex, appId, now));
});

// Host only
router.delete("/play-sessions/:id/vote", loadSession, hostOnly, (req, res) => {
    const session = req.playSession;
    const lastVersion = session.vote ? session.vote.version : 0;
    session.vote = engine.newGame(Date.now());
    session.vote.version = lastVersion + 1;

    session.bracket = null;
    for (const member of session.members) {
        member.surveyDone = false;
        member.budget = null;
    }
    if (!isFinished(session)) session.status = "waiting_for_surveys";

    runVote(req, res, null);
});

export default router;
