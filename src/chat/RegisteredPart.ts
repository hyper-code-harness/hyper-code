/** A loaded chat header part: its definition plus id (`<module>.<name>`), kind, owner module and declaring file. */
export type RegisteredPart = (types.chat.Badge | types.chat.Button | types.chat.Card | types.chat.Tool) & {
    id: string;
    kind: "badge" | "button" | "card" | "tool";
    module: string;
    rel: string;
};
