/** What a stall slot holds: a tool call, an HTTP request, a turn phase, a cron or job run, a heavy synchronous call. */
export type SlotKind = "tool" | "http" | "turn" | "job" | "sync";
