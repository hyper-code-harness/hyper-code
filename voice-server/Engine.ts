// What a file in voice-server/engines/ (or in a directory from VOICE_ENGINES) default-exports.
// One file — one engine. Paid/cloud engines are just more files that read their key from the environment.
export type SttInput = { wav: Uint8Array; language: string; prompt: string; signal: AbortSignal };
export type Engine = {
    /** Stable id clients ask for, e.g. "whisper.turbo". */
    id: string;
    label: string;
    kind: "stt";
    /** Where the audio goes: "local" stays on this machine, "cloud" leaves it (shown to the person). */
    audio: "local" | "cloud";
    /** False hides the engine (no key, model missing). Checked on /engines and before each call. */
    available(): Promise<boolean>;
    transcribe(input: SttInput): Promise<{ text: string }>;
};
