// A loaded chat command: its definition plus id (`<module>.<name>`), the name typed after "/", owner module and file.
export type RegisteredCommand = types.chat.Command & {
    id: string;
    name: string;
    module: string;
    rel: string;
};
