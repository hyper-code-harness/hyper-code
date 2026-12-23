/**
 * Serve a few Hyper tools to a foreign agent over a loopback MCP endpoint for the length of one turn.
 *
 * Listens on 127.0.0.1 with a random port and a one-turn bearer token; offers exactly the tools it was given and
 * refuses calls after `signal` aborts. The caller must close it.
 * @param opts.tools Tools to offer.
 * @param opts.signal Turn signal; aborted means no more calls.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Tools to offer. */
        tools: types.harness.HyperTool[];
        /** Turn signal; aborted means no more calls. */
        signal: AbortSignal;
    },
): { config: Record<string, any>; close: () => void } {
    const token = crypto.randomUUID() + crypto.randomUUID();
    const answer = async (method: string, params: any): Promise<any> => {
        if (method === "initialize") return {
            protocolVersion: params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "hyper", version: "1" },
        };
        if (method === "ping") return {};
        if (method === "tools/list") return { tools: opts.tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) };
        if (method === "tools/call") {
            const tool = opts.tools.find(t => t.name === params?.name);
            const r = !tool ? { output: "Error: unknown tool", isError: true }
                : opts.signal.aborted ? { output: "Error: the turn was stopped", isError: true }
                    : await tool.call(params?.arguments ?? {});
            return { content: [{ type: "text", text: r.output }], isError: r.isError };
        }
        return undefined;
    };
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        maxRequestBodySize: 4_000_000,
        fetch: async (req) => {
            if (req.headers.get("authorization") !== `Bearer ${token}` || req.headers.has("origin")) return new Response(null, { status: 401 });
            if (req.method !== "POST") return new Response(null, { status: 405 });
            const body: any = await req.json().catch(() => null);
            if (!body || typeof body.method !== "string") return new Response(null, { status: 400 });
            if (body.id === undefined) return new Response(null, { status: 202 });
            try {
                const result = await answer(body.method, body.params);
                return Response.json(result === undefined
                    ? { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Method not found" } }
                    : { jsonrpc: "2.0", id: body.id, result });
            } catch (error: any) {
                return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32603, message: String(error?.message ?? error).slice(0, 500) } });
            }
        },
    });
    return {
        config: { type: "http", name: "hyper", url: `http://127.0.0.1:${server.port}/mcp`, headers: [{ name: "Authorization", value: `Bearer ${token}` }] },
        close: () => { server.stop(true); },
    };
}
