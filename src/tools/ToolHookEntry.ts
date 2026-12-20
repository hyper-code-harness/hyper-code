export type ToolHookEntry = {
    id: string;
    name: string;
    module: string;
    plugin: string;
    rel: string;
    match: string[];
    priority: number;
    before?: types.tools.ToolHook["before"];
    after?: types.tools.ToolHook["after"];
};
