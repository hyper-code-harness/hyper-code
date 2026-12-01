/** One search hit on a remote Hyper: a message, or a file attached to a chat. */
export type SearchHit = {
    peer: string;
    kind: "message" | "file";
    chat: string;
    title: string;
    messageIdx: number;
    role: string;
    ts: number;
    snippet: string;
    file?: { id: string; name: string; mimeType: string; size: number };
};
