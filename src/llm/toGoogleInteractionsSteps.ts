// Step shapes ported from pi-mono (MIT, Earendil Inc., commit c0076e5), packages/ai/src/api/google-interactions.ts.
/**
 * Convert the canonical transcript to Google Interactions API steps.
 *
 * user → user_input, assistant text → model_output, tool calls →
 * function_call (preceded by a thought step carrying the stored signature, or
 * Google's skip sentinel when the call was not signed by this model), tool
 * results → function_result. System messages are returned separately.
 * @param opts.messages Conversation messages from agent.buildLlmRequest.
 * @param opts.modelId Current model id; signatures from other models are not replayed.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Conversation messages. */ messages: { role: string; content?: any; tool_calls?: any[]; tool_call_id?: string; name?: string }[];
    /** Current model id. */ modelId: string;
}): { system: string; steps: any[] } {
    // Google's documented value for replaying function calls the model did not sign.
    const SKIP = "skip_thought_signature_validator";
    const clean = (s: string) => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
    const parts = (c: any): any[] => typeof c === "string" ? (c ? [{ type: "text", text: c }] : [])
        : Array.isArray(c) ? c : c == null ? [] : [{ type: "text", text: JSON.stringify(c) }];
    const toContent = (p: any): any[] => p?.type === "image" ? [{ type: "image", mime_type: p.mimeType, data: p.data }]
        : p?.type === "document" ? [{ type: "text", text: clean(`[Attached PDF: ${p.fileName}]${p.extractedText ? `\n\n${p.extractedText}` : ""}`) }]
        : typeof p?.text === "string" && p.text ? [{ type: "text", text: clean(p.text) }] : [];
    let system = "";
    const steps: any[] = [];
    const names = new Map<string, string>();
    for (const m of opts.messages) {
        if (m.role === "system") { system = clean(typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "")); continue; }
        if (m.role === "user") { const content = parts(m.content).flatMap(toContent); if (content.length) steps.push({ type: "user_input", content }); continue; }
        if (m.role === "assistant") {
            const text = parts(m.content).flatMap(toContent).filter((p: any) => p.type === "text");
            const calls = m.tool_calls ?? [];
            const signed = calls.find((c: any) => c.thoughtSignature && c.thoughtModel === opts.modelId)?.thoughtSignature;
            if (calls.length) steps.push({ type: "thought", signature: signed ?? SKIP });
            if (text.length) steps.push({ type: "model_output", content: text });
            for (const c of calls) {
                const name = c.name ?? c.function?.name, args = c.args ?? (typeof c.function?.arguments === "string" ? JSON.parse(c.function.arguments || "{}") : {});
                names.set(String(c.id), name);
                steps.push({ type: "function_call", id: c.id, name, arguments: args?.__unparsed !== undefined ? {} : args });
            }
            continue;
        }
        if (m.role === "tool") {
            const content = parts(m.content);
            const text = content.flatMap(toContent).filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n");
            const images = content.filter((p: any) => p?.type === "image").flatMap(toContent);
            steps.push({ type: "function_result", call_id: m.tool_call_id, name: m.name ?? names.get(String(m.tool_call_id)) ?? "tool",
                result: images.length ? [...(text ? [{ type: "text", text }] : []), ...images] : text });
        }
    }
    return { system, steps };
}
