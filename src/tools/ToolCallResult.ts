export type ToolCallResult = {
    output: string;
    content?: types.tools.Content[];
    isError: boolean;
    terminal?: { type: "html"; html: string; text: string };
    inlineLimit?: number;
    rawOutput?: string;
    rawResultRef?: types.agent.ResultRef;
    hookDiagnostics?: types.tools.ToolHookDiagnostic[];
};
