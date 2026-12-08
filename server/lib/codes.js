// random session code

import { randomInt } from "node:crypto";

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 5;

function randomCode() {
    let code = "";
    for (let i = 0; i < CODE_LENGTH; i += 1) {
        code += CODE_CHARS[randomInt(CODE_CHARS.length)];
    }
    return code;
}

export function newSessionCode(existingIds) {
    let code = randomCode();
    while (existingIds.has(code)) code = randomCode();
    return code;
}
