// Hyper voice server — speech to text for several Hyper instances. Runs on its own (hyperd unit "voice-server"), no Hyper inside.
//   bun voice-server/serve.ts
// Env: VOICE_PORT (8900), VOICE_HOST (127.0.0.1 — publish through hyperlet, not on all interfaces),
//      VOICE_TOKENS (~/.hyper/voice-server/tokens — created 0600 on first start, one "name token" per line),
//      VOICE_ENGINES (extra engine dirs, ":"-separated — paid/cloud engines live there, outside this repo).
// API (docs/voice-server-openapi.yaml): GET /health · GET /engines · POST /stt (16 kHz WAV body → {text}) · GET /usage.
// Audio and text are never written anywhere; only counters per token name are kept in memory.
import { homedir } from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Engine } from "./Engine.ts";
import { createApp } from "./app.ts";

const port = Number(process.env.VOICE_PORT ?? 8900);
const hostname = process.env.VOICE_HOST ?? "127.0.0.1";
const tokenFile = process.env.VOICE_TOKENS ?? join(homedir(), ".hyper/voice-server/tokens");

async function loadTokens(): Promise<Map<string, string>> {
    if (!(await Bun.file(tokenFile).exists())) {
        await mkdir(dirname(tokenFile), { recursive: true, mode: 0o700 });
        const tok = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
        await writeFile(tokenFile, `default ${tok}\n`, { mode: 0o600 });
        console.log(`voice-server: created ${tokenFile}`);
    }
    const map = new Map<string, string>();
    for (const line of (await Bun.file(tokenFile).text()).split("\n")) {
        const [name, tok] = line.trim().split(/\s+/);
        if (name && tok && !name.startsWith("#")) map.set(tok, name);
    }
    return map;
}

// Engines: every *.ts in engines/ and in the VOICE_ENGINES dirs. A broken file or a duplicate id is skipped loudly.
async function loadEngines(): Promise<Map<string, Engine>> {
    const dirs = [join(import.meta.dir, "engines"), ...(process.env.VOICE_ENGINES ?? "").split(":").filter(Boolean)];
    const map = new Map<string, Engine>();
    for (const dir of dirs) {
        for (const file of new Bun.Glob("*.ts").scanSync(dir)) {
            if (file.endsWith(".test.ts")) continue;
            try {
                const e = (await import(join(dir, file))).default as Engine;
                if (!e?.id || e.kind !== "stt" || typeof e.transcribe !== "function" || typeof e.available !== "function") { console.warn(`voice-server: ${dir}/${file} is not an engine`); continue; }
                if (map.has(e.id)) { console.warn(`voice-server: ${dir}/${file}: engine id ${e.id} is already taken, skipped`); continue; }
                map.set(e.id, e);
            } catch (err) { console.warn(`voice-server: ${dir}/${file}: ${err}`); }
        }
    }
    return map;
}

const app = createApp({ tokens: await loadTokens(), engines: await loadEngines() });
const server = Bun.serve({ port, hostname, maxRequestBodySize: 44 + 32000 * 30 + 4096, fetch: app.fetch });
console.log(`voice-server: listening on http://${hostname}:${server.port}`);
