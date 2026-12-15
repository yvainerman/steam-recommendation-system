import express from "express";
import { getPopularMultiplayer } from "../steam.js";

const router = express.Router();

router.get("/games/popular", async (req, res) => {
    const category = req.query.category || "multiplayer";
    if (category !== "multiplayer") {
        return res.status(400).json({ error: "unknown_category" });
    }
    res.json(await getPopularMultiplayer());
});

export default router;
