import type { Engine } from "../Engine.ts";

// NVIDIA Nemotron through the voice-asr service (hyperd unit voice-asr, :18766). Best WER in our bench (9.0).
const base = process.env.NEMOTRON_URL ?? "http://127.0.0.1:18766";

export default {
    id: "nemotron",
    label: "Nemotron (this Mac, voice-asr)",
    kind: "stt",
    audio: "local",
    async available() {
        try { const j: any = await (await fetch(`${base}/health`, { signal: AbortSignal.timeout(500) })).json(); return !!j.ok; } catch { return false; }
    },
    async transcribe({ wav, language, prompt, signal }) {
        const q = new URLSearchParams({ model: "nemotron", language: language || "ru" });
        const headers: Record<string, string> = { "content-type": "audio/wav" };
        if (prompt) headers["x-prompt"] = encodeURIComponent(prompt);
        const r = await fetch(`${base}/transcribe?${q}`, { method: "POST", body: wav, headers, signal });
        const j: any = await r.json();
        if (!r.ok || j.error) throw new Error(String(j.error ?? r.status));
        return { text: String(j.text ?? "").trim() };
    },
} satisfies Engine;
