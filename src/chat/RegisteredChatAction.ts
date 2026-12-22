// A loaded chat action: its definition plus kind, id (`<module>.<name>`), owner module and file.
export type RegisteredChatAction = types.chat.ChatAction & {
    kind: "selection" | "messageaction";
    id: string;
    module: string;
    rel: string;
};
