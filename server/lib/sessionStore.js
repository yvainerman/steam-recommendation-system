import { db, save } from "../db.js";
import { newSessionCode } from "./codes.js";

export const CAPACITY = 8;
export const DEFAULT_FILTERS = { maxBuyers: 1, includedTags: [], excludedTags: [] };

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CLEANUP_EVERY_MS = 10 * 60 * 1000;

export function isFinished(session) {
    return session.status === "complete" || session.status === "closed";
}

export function findSession(id) {
    return db.playSessions[String(id || "").toUpperCase()] || null;
}

export function findMember(session, steamId) {
    return session.members.find((m) => m.steamId === steamId) || null;
}

export function isHost(session, steamId) {
    return session.hostSteamId === steamId;
}

export function newMember(user) {
    return {
        steamId: user.steamId,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        surveyDone: false,
        budget: null,
        lastSeen: new Date().toISOString(),
    };
}

export function activeSessionFor(steamId) {
    const open = Object.values(db.playSessions)
        .filter((s) => !isFinished(s) && s.status !== "ready" && findMember(s, steamId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return open[0] || null;
}

export function createSession(user) {
    const id = newSessionCode(new Set(Object.keys(db.playSessions)));
    const session = {
        id,
        hostSteamId: user.steamId,
        groupId: null,
        groupName: `${user.displayName}'s session`,
        createdAt: new Date().toISOString(),
        status: "waiting_for_surveys",
        capacity: CAPACITY,
        filters: { ...DEFAULT_FILTERS },
        members: [newMember(user)],
        vote: null,
        bracket: null,
    };
    db.playSessions[id] = session;
    save();
    return session;
}

export function touch(session, steamId) {
    const member = findMember(session, steamId);
    if (!member) return;
    member.lastSeen = new Date().toISOString();
    save();
}

export function publicSession(session, viewerSteamId) {
    const { vote, ...rest } = session;
    return {
        ...rest,
        filters: { ...DEFAULT_FILTERS, ...session.filters },
        members: session.members.map((member) => {
            if (member.steamId === viewerSteamId) return { ...member };
            const { budget, ...others } = member;
            return others;
        }),
    };
}

export function loadSession(req, res, next) {
    const session = findSession(req.params.id);
    if (!session) return res.status(404).json({ error: "not_found" });
    touch(session, req.user.steamId);
    req.playSession = session;
    next();
}

export function hostOnly(req, res, next) {
    if (!isHost(req.playSession, req.user.steamId)) {
        return res.status(403).json({ error: "not_host" });
    }
    next();
}

export function deleteOldSessions(now = Date.now()) {
    let removed = 0;
    for (const [id, session] of Object.entries(db.playSessions)) {
        if (now - Date.parse(session.createdAt) > MAX_AGE_MS) {
            delete db.playSessions[id];
            removed += 1;
        }
    }
    if (removed > 0) {
        save();
        console.log(`Deleted ${removed} session(s) older than 24 hours`);
    }
    return removed;
}

export function startCleanup() {
    deleteOldSessions();
    setInterval(deleteOldSessions, CLEANUP_EVERY_MS).unref();
}
