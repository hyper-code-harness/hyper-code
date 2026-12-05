import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { CHUNK, decrypt, encrypt } from "./crypto.ts";

const key = randomBytes(32), data = randomBytes(CHUNK * 2 + 123);

test("round trip, sizes around chunk boundary", () => {
    for (const n of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, data.length]) expect(decrypt(key, "o", encrypt(key, "o", data.subarray(0, n))).equals(data.subarray(0, n))).toBe(true);
});
test("same plaintext encrypts differently", () => { expect(encrypt(key, "o", data).equals(encrypt(key, "o", data))).toBe(false); });
test("changed byte fails", () => { const e = encrypt(key, "o", data); e[e.length >> 1]! ^= 1; expect(() => decrypt(key, "o", e)).toThrow(/authentication/); });
test("cut tail fails", () => { const e = encrypt(key, "o", data); expect(() => decrypt(key, "o", e.subarray(0, 20 + 5 + CHUNK + 16))).toThrow(/truncated/); });
test("object under another name fails", () => { expect(() => decrypt(key, "wal/B", encrypt(key, "wal/A", data))).toThrow(/authentication/); });
test("wrong key fails", () => { expect(() => decrypt(randomBytes(32), "o", encrypt(key, "o", data))).toThrow(/authentication/); });
