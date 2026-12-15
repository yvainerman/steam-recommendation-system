import express from "express";
import passport from "passport";
import passportSteam from "passport-steam";
import { db, save } from "./db.js";

const SteamStrategy = passportSteam.Strategy || passportSteam;
const BASE_URL = (process.env.BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const STEAM_API_KEY = process.env.STEAM_API_KEY;

passport.serializeUser((user, done) => done(null, user.steamId));

passport.deserializeUser((steamId, done) => done(null, db.users[steamId] || false));

if (STEAM_API_KEY) {
    passport.use(
        new SteamStrategy(
            {
                returnURL: `${BASE_URL}/auth/steam/return`,
                realm: `${BASE_URL}/`,
                apiKey: STEAM_API_KEY,
            },
            (_, profile, done) => {
                const steam = profile._json;
                done(null, {
                    steamId: steam.steamid,
                    displayName: steam.personaname,
                    avatarUrl: steam.avatarfull,
                    profileVisibility: steam.communityvisibilitystate === 3 ? "public" : "private",
                });
            }
        )
    );
} else {
    console.warn("STEAM_API_KEY is not set in .env - Steam login is off. Use /auth/dev to log in.");
}

function logIn(req, user, callback) {
    db.users[user.steamId] = user;
    save();
    req.login(user, (err) => {
        if (err) return callback(err);
        req.session.issuedAt = new Date().toISOString();
        callback(null);
    });
}

export const authRouter = express.Router();

function useFullUrl(req, _, next) {
    req.url = req.originalUrl;
    next();
}

function steamConfigured(_, res, next) {
    if (STEAM_API_KEY) return next();
    res.status(503).send("Steam login isn't set up: add STEAM_API_KEY to server/.env and restart the server.");
}

authRouter.get("/steam/login", steamConfigured, useFullUrl, passport.authenticate("steam"));

authRouter.get("/steam/return", steamConfigured, useFullUrl, (req, res, next) => {
    passport.authenticate("steam", (err, user) => {
        if (err) {
            console.error("Steam login failed:", err.message || err);
            return res.redirect("/login.html");
        }
        // Cancelled on Steam's page, or Steam didn't confirm it
        if (!user) return res.redirect("/login.html");

        logIn(req, user, (loginErr) => {
            if (loginErr) return next(loginErr);
            res.redirect("/index.html");
        });
    })(req, res, next);
});

// test login:
// /auth/dev?steamId=76561190000000001&name=PlaceholderUser
// NODE_ENV=production disables
authRouter.get("/dev", (req, res, next) => {
    if (process.env.NODE_ENV === "production") {
        return res.status(404).json({ error: "not_found" });
    }

    const steamId = String(req.query.steamId || "").trim();
    if (!/^\d{1,20}$/.test(steamId)) {
        return res.status(400).json({ error: "bad_steam_id" });
    }

    const existing = db.users[steamId];
    const name = String(req.query.name || "").trim();
    const user = {
        steamId,
        displayName: name || (existing && existing.displayName) || `Player ${steamId.slice(-4)}`,
        avatarUrl: (existing && existing.avatarUrl) || "assets/avatar-placeholder.svg",
        profileVisibility: (existing && existing.profileVisibility) || "public",
        dev: true,
    };

    logIn(req, user, (err) => {
        if (err) return next(err);
        res.redirect("/index.html");
    });
});

authRouter.post("/logout", (req, res, next) => {
    req.logout((err) => {
        if (err) return next(err);
        req.session.destroy(() => {
            res.clearCookie("connect.sid");
            res.json({ ok: true });
        });
    });
});

export function requireAuth(req, res, next) {
    if (req.isAuthenticated()) return next();
    res.status(401).json({ error: "not_authenticated" });
}
