import { homedir, tmpdir } from "node:os";
import type { Engine } from "../Engine.ts";

// whisper.cpp large-v3-turbo on Metal through a resident whisper-server (model stays loaded, ~0.2 s per 6 s clip).
const model = process.env.WHISPER_MODEL ?? "large-v3-turbo";
const modelPath = `${homedir()}/.local/share/whisper-cpp/ggml-${model}.bin`;
const port = Number(process.env.WHISPER_PORT ?? 8872);
const url = `http://127.0.0.1:${port}`;
let starting: Promise<void> | null = null;

async function up() { try { return (await fetch(url, { signal: AbortSignal.timeout(500) })).status < 500; } catch { return false; } }
async function ensure() {
    if (await up()) return;
    starting ??= (async () => {
        const log = Bun.file(`${tmpdir()}/whisper-server-${model}.log`);
        const p = Bun.spawn(["whisper-server", "-m", modelPath, "--host", "127.0.0.1", "--port", String(port), "-nt", "-t", "8"], { stdout: log, stderr: log, stdin: "ignore" });
        p.unref();
        for (let i = 0; i < 120; i++) { await Bun.sleep(250); if (await up()) return; if (p.exitCode !== null) break; }
        throw new Error("whisper-server failed to start");
    })().finally(() => { starting = null; });
    await starting;
}

export default {
    id: "whisper.turbo",
    label: "Whisper large-v3-turbo (this Mac)",
    kind: "stt",
    audio: "local",
    available: () => Bun.file(modelPath).exists(),
    async transcribe({ wav, language, prompt, signal }) {
        await ensure();
        const fd = new FormData();
        fd.append("file", new Blob([wav], { type: "audio/wav" }), "a.wav");
        fd.append("response_format", "json");
        fd.append("temperature", "0");
        fd.append("language", language || "auto");
        if (prompt) fd.append("prompt", prompt);
        const r = await fetch(`${url}/inference`, { method: "POST", body: fd, signal });
        const j: any = await r.json();
        if (j.error) throw new Error(String(j.error));
        return { text: String(j.text ?? "").trim().replace(/\s*\n\s*/g, " ") };
    },
} satisfies Engine;
