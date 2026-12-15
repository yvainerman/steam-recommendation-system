// fallback

import fs from "node:fs";
import path from "node:path";

const MOCK_DIR = path.join(import.meta.dirname, "..", "..", "Website", "mock");

export function readMock(fileName) {
    return JSON.parse(fs.readFileSync(path.join(MOCK_DIR, fileName), "utf8"));
}
