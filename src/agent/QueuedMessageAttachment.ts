export type QueuedMessageAttachment = {
    ref: types.tools.Content;
    meta: { id: string; fileName: string; mimeType: string; size: number; kind: string };
};
