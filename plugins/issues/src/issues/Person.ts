/** An assignee or author as drawn: a person or an agent, with what its face needs. */
export type Person = { ref: string; kind: "user" | "agent" | "system"; name: string; picture?: string | null; model?: string | null; icon?: string | null; running?: boolean; owner?: { ref: string; name: string; picture?: string | null } | null };
