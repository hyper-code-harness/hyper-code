export type ToolHookDiagnostic = {
    hook: string;
    plugin: string;
    phase: "before" | "after";
    tool: string;
    error: string;
    ts: number;
};
