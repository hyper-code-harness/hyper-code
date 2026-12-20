export type QueuedMessage = {
    id: string;
    agentId: string;
    text: string;
    context?: string | null;
    caption?: string | null;
    captionTitle?: string | null;
    requestId?: string | null;
    attachments: types.agent.QueuedMessageAttachment[];
    position: number;
    createdAt: number;
};
