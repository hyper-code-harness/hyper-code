/** Progress and result of attachments.moveAllInlineImages. */
export type MoveAllReport = {
    /** running while the move goes on; done when every chat was looked at; failed when it stopped early (see error). */
    state: "running" | "done" | "failed";
    startedAt: number;
    finishedAt: number | null;
    /** Chats that had pictures inside their messages at the start. */
    chats: number;
    /** Chats finished so far. */
    chatsDone: number;
    /** Messages whose pictures are files now. */
    moved: number;
    /** Characters of text that left the messages table. */
    freedChars: number;
    /** Messages that keep their pictures inline, with the reason; the first 100. */
    kept: Array<{ agentId: string; idx: number; why: string }>;
    /** Chats that were at work every time; call again later. */
    busy: string[];
    /** Chats whose move threw. */
    failed: Array<{ agentId: string; error: string }>;
    /** Check of all tool pictures at the end: files read, files missing, files with other bytes. */
    files: { checked: number; missing: number; wrong: number } | null;
    error: string | null;
};
