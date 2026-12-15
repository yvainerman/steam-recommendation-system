import "dotenv/config";
import path from "node:path";
import express from "express";
import session from "express-session";
import passport from "passport";

import { authRouter, requireAuth } from "./auth.js";
import meRoutes from "./routes/me.js";
import gamesRoutes from "./routes/games.js";
import playSessionRoutes from "./routes/playSessions.js";
import voteRoutes from "./routes/vote.js";
import { startCleanup } from "./lib/sessionStore.js";

const PORT = Number(process.env.PORT) || 8000;
const WEBSITE_DIR = path.join(import.meta.dirname, "..", "Website");
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const IS_PROD = process.env.NODE_ENV === "production";

if (!process.env.SESSION_SECRET) {
    if (IS_PROD) throw new Error("SESSION_SECRET must be set in production");
    console.warn("SESSION_SECRET is not set in .env - using an insecure dev secret.");
}

const app = express();
app.set("trust proxy", 1);

app.use(express.json());
app.use(
    session({
        secret: process.env.SESSION_SECRET || "dev-only-secret-change-me",
        resave: false,
        saveUninitialized: false,
        cookie: {
            maxAge: SEVEN_DAYS_MS,
            httpOnly: true,
            sameSite: "lax",
            secure: IS_PROD,
        },
    })
);
app.use(passport.initialize());
app.use(passport.session());

app.use("/auth", authRouter);

app.use("/api", requireAuth);
app.use("/api", meRoutes);
app.use("/api", gamesRoutes);
app.use("/api", playSessionRoutes);
app.use("/api", voteRoutes);

app.use("/api", (req, res) => {
    res.status(404).json({ error: "not_found" });
});

app.use(express.static(WEBSITE_DIR));

app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({ error: "bad_json" });
    }
    console.error(err);
    res.status(err.status || 500).json({ error: "server_error" });
});

startCleanup();

app.listen(PORT, "127.0.0.1", () => {
    console.log(`Server running at http://127.0.0.1:${PORT}`);
});
