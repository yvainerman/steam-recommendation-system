import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(import.meta.dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

function emptyDb() {
    return {
        users: {},
        libraries: {},
        playSessions: {},
        groupPicks: [],
        steamCache: {},
    };
}

function load() {
    try {
        const saved = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
        return { ...emptyDb(), ...saved };
    } catch (err) {
        if (err.code !== "ENOENT") {
            console.warn(`Error loading database:`, err.message);
        }
        return emptyDb();
    }
}

export const db = load();

export function save() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
}
