import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

/** ACP tool kinds that change something. Without our permission none of them may run. */
const CHANGES = new Set(["edit", "delete", "move", "execute"]);

const MAX_NUDGES = 2;
const READ_ONLY = "the tools of this chat do not include it";
const NUDGE = "Hyper refused that action. Do not retry it. Finish the task with the hyper MCP tools find and grep and your own file viewer, then give the final answer and say what could not be done.";

/**
 * Run one whole turn of Google's Antigravity CLI (`agy acp`), which uses its own loop and its own tools.
 *
 * Its own tools run when `allows` lets their kind through; the Hyper tools offered here and reading `readable` always do.
 * Should agy report a finished change that is not allowed and that it never asked about, the turn is stopped with an error. agy stays the agent: Google's terms allow
 * a third-party UI and MCP tools, not using it as a bare model for another loop.
 * @param opts Turn to run, see types.harness.Adapter.
 */
export default async function (ctx: Context, _session: Session | null, opts: Parameters<types.harness.Adapter>[0]): ReturnType<types.harness.Adapter> {
    const { signal, tools } = opts;
    const bin = Bun.which("agy") ?? `${ctx.env.HOME}/.local/bin/agy`;
    const root = await realpath(opts.workspace).catch(() => opts.workspace);
    const readable = new Set(await Promise.all((opts.readable ?? []).flatMap(p => [p, realpath(p).catch(() => p)])));
    /** Ends our tools together with agy, also when its process dies: nobody would hear their answer. */
    const over = new AbortController();
    /** What our tools really returned: agy keeps a long result in a file of its own and reports only the path. */
    const returned: Array<{ name: string; args: any; output: string; isError: boolean }> = [];
    const inFlight = new Set<Promise<unknown>>();
    const mcp = ctx.fns.harness.serveTools({ signal, tools: tools.map(t => ({ ...t, call: async (args: any) => {
        const running = t.call(args, over.signal);
        inFlight.add(running);
        try {
            const r = await running;
            returned.push({ name: t.name, args: ourArgs(args), ...r });
            return r;
        } finally { inFlight.delete(running); }
    } })) });
    type Action = { kind: string; ours: boolean; ended: boolean; name: string; input: any };
    const takeReturned = (a: Action) => {
        const i = a.ours ? returned.findIndex(r => r.name === a.name && Bun.deepEquals(r.args, ourArgs(a.input))) : -1;
        return i < 0 ? null : returned.splice(i, 1)[0]!;
    };
    /** Calls of a subagent have ids like "<its session>:call_1"; numbered in the order they first act. */
    const subagents: string[] = [];
    const subagentOf = (id: string) => {
        const owner = id.includes(":") ? id.slice(0, id.indexOf(":")) : "";
        if (!owner) return "";
        if (!subagents.includes(owner)) subagents.push(owner);
        return `subagent ${subagents.indexOf(owner) + 1}`;
    };
    const whyRefused = (call: any) => {
        const path = call?.locations?.[0]?.path;
        if (CHANGES.has(String(call?.kind)) || !path) return READ_ONLY;
        const rel = relative(root, resolve(root, String(path)));
        return rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? `the file is outside the chat folder ${opts.workspace}` : "this action needs a permission that the chat cannot give yet";
    };
    const actions = new Map<string, Action>();
    /**
     * Our tool behind a call, or undefined. The title does not name the MCP server, and the person may have others with
     * the same tool names. The model sometimes calls mcp_hyper_<tool> directly; `name` is agy's own name of the tool,
     * while a title may repeat the text of a command and proves nothing.
     */
    const ourTool = (call: any) => tools.find(t => call?.name === `mcp_hyper_${t.name}`
        || (call?.rawInput?.ServerName === "hyper" && call.title === `MCP Tool ${t.name}`))?.name;
    /** Permission answers by call id: the request may come before the call itself is announced. */
    const answered = new Map<string, { allow: boolean; why: string }>();
    const refused: string[] = [];
    let text = "";
    /** Something happened since the last words: what comes next is a new paragraph. */
    let paused = false;
    /** Refused, and not a word since: agy tends to end its turn right there. */
    let silentAfterRefusal = false;
    let live = false;
    let violated: ((e: Error) => void) | undefined;
    let writes: Promise<unknown> = Promise.resolve();
    let writeError: unknown;
    const emit = (event: types.harness.AgentEvent) => { writes = writes.then(() => opts.emit(event)).catch(e => { writeError ??= e; }); };

    const onUpdate = (u: any) => {
        if (!live) return; // a resumed session may announce old state
        if (u.sessionUpdate === "agent_message_chunk" && u.content?.text) {
            let delta = String(u.content.text);
            if (delta.trim()) {
                if (paused && text.trim() && !/\n\s*$/.test(text) && !/^\s*\n/.test(delta)) delta = `\n\n${delta}`;
                paused = silentAfterRefusal = false;
            }
            text += delta;
            emit({ type: "text", delta });
            return;
        }
        if (u.sessionUpdate === "agent_thought_chunk" && u.content?.text) { emit({ type: "thinking", delta: u.content.text }); return; }
        if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return;
        const id = String(u.toolCallId);
        let action = actions.get(id);
        if (!action) {
            const ours = ourTool(u);
            const name = ours ?? String(u.kind ?? "other");
            action = { kind: String(u.kind ?? "other"), ours: !!ours, ended: false, name, input: u.rawInput };
            actions.set(id, action);
            const by = subagentOf(id);
            if (!by) paused = true;
            emit({ type: "action", id, name, args: { title: by ? `[${by}] ${u.title}` : u.title, ...(by ? { subagent: by } : {}), ...(u.locations?.[0]?.path ? { path: u.locations[0].path } : {}), ...(u.rawInput && typeof u.rawInput === "object" ? u.rawInput : {}) } });
        }
        if (u.rawInput) action.input = u.rawInput;
        if (action.ended || (u.status !== "completed" && u.status !== "failed")) return;
        // After Stop agy gives up on our tool before the tool has answered: its real result is recorded at the end.
        if (action.ours && signal.aborted && answered.get(id)?.allow !== false) return;
        action.ended = true;
        // agy reports a refused command as completed with empty output.
        const answer = answered.get(id);
        const own = takeReturned(action);
        if (answer?.allow === false) emit({ type: "result", id, output: `Refused by Hyper: ${answer.why}.`, isError: true });
        else if (own) emit({ type: "result", id, output: own.output, isError: own.isError });
        else if (u.name === "invoke_subagent" && u.status === "completed" && u.rawOutput == null && !u.content?.length)
            emit({ type: "result", id, output: "Subagent started. Its own actions are marked [subagent N], numbered in the order they first act.", isError: false });
        else emit({ type: "result", id, output: outputOf(u), isError: u.status === "failed" });
        if (u.status === "completed" && CHANGES.has(action.kind) && !action.ours && !answered.has(id) && !opts.allows?.(action.kind))
            violated?.(new Error(`agy ran "${u.title ?? action.kind}" without asking; the turn was stopped`));
    };
    const onPermission = (p: any) => {
        const id = String(p?.toolCall?.toolCallId);
        const ours = !!ourTool(p?.toolCall) || actions.get(id)?.ours === true;
        const paths = (p?.toolCall?.locations ?? []).map((l: any) => resolve(root, String(l?.path ?? "")));
        const kind = String(p?.toolCall?.kind ?? actions.get(id)?.kind ?? "other");
        const attached = kind === "read" && paths.length > 0 && paths.every((path: string) => readable.has(path));
        const allow = (ours || attached || opts.allows?.(kind) === true) && !signal.aborted;
        const why = whyRefused(p?.toolCall);
        answered.set(id, { allow, why });
        if (!allow) { refused.push(`${p?.toolCall?.title ?? "an action"} (${why})`); silentAfterRefusal = true; }
        const wanted = allow ? "allow_once" : "reject_once";
        const option = (p?.options ?? []).find((o: any) => o.kind === wanted);
        return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
    };

    const stopped = new Promise<never>((_, reject) => {
        violated = reject;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    stopped.catch(() => undefined);
    /** Stop must not wait for a slow start. */
    const orStop = <T>(work: Promise<T>) => Promise.race([work, stopped]);
    let acp: Awaited<ReturnType<typeof ctx.fns.harness.spawnAcp>> | undefined;
    try {
        signal.throwIfAborted();
        acp = await ctx.fns.harness.spawnAcp({
            command: [bin, "acp"],
            cwd: opts.workspace,
            onNotify: (method, params) => { if (method === "session/update") onUpdate(params?.update ?? {}); },
            onRequest: (method, params) => method === "session/request_permission" ? onPermission(params) : undefined,
        });
        signal.throwIfAborted();
        await orStop(acp.request("initialize", { protocolVersion: 1, clientCapabilities: {} }, 30_000));
        const base = { cwd: opts.workspace, mcpServers: [mcp.config] };
        let sessionId = opts.sessionId;
        if (sessionId) {
            await orStop(acp.request("session/resume", { ...base, sessionId }, 60_000))
                .catch(e => { throw e?.code === -32002 ? Object.assign(e, { sessionMissing: true }) : e; });
        } else sessionId = String((await orStop(acp.request("session/new", base, 60_000))).sessionId);
        await orStop(acp.request("session/set_model", { sessionId, modelId: opts.model }, 30_000));
        signal.throwIfAborted();
        await opts.onSession(sessionId);
        live = true;

        let usage = null as { input: number; output: number; cacheRead: number } | null;
        let end: any;
        for (let nudges = 0, next = opts.prompt; ; nudges++, next = NUDGE) {
            signal.throwIfAborted(); // Stop may have come while the session was being recorded
            silentAfterRefusal = false;
            const images = nudges ? [] : (opts.images ?? []).map(i => ({ type: "image", data: i.data, mimeType: i.mimeType }));
            const prompt = acp.request("session/prompt", { sessionId, prompt: [{ type: "text", text: next }, ...images] });
            try { end = await orStop(prompt); }
            catch (error) {
                acp.notify("session/cancel", { sessionId });
                await Promise.race([prompt.catch(() => undefined), Bun.sleep(3_000)]);
                throw error;
            }
            const u = end?.usage;
            if (u) usage = {
                input: (usage?.input ?? 0) + Number(u.inputTokens ?? 0),
                output: (usage?.output ?? 0) + Number(u.outputTokens ?? 0),
                cacheRead: (usage?.cacheRead ?? 0) + Number(u.cachedReadTokens ?? 0),
            };
            if (!silentAfterRefusal || (end?.stopReason ?? "end_turn") !== "end_turn" || nudges >= MAX_NUDGES) break;
        }
        await writes;
        if (writeError) throw writeError;
        const why = String(end?.stopReason ?? "end_turn");
        if (why === "refusal") throw new Error("agy refused to continue");
        if (why === "cancelled") throw new Error("agy cancelled its turn");
        // Even after the nudges agy may end the turn silently; the person still needs to see why nothing happened.
        if (!text.trim() && refused.length) text = `Hyper refused: ${refused.join("; ")}`;
        // max_tokens, max_turn_requests: what is already said is kept, but must not look finished.
        if (text.trim() && why !== "end_turn") text += `\n\n(agy stopped early: ${why})`;
        return { text, usage };
    } finally {
        live = false;
        over.abort(new Error("agy has ended"));
        if (inFlight.size) await Promise.race([Promise.allSettled([...inFlight]), Bun.sleep(10_000)]);
        // After Stop agy may not report a call of ours that has already returned.
        for (const [id, action] of actions) {
            const own = action.ended ? null : takeReturned(action);
            if (own) { action.ended = true; emit({ type: "result", id, output: own.output, isError: own.isError }); }
        }
        await writes;
        mcp.close();
        await acp?.close();
    }
}

/** Arguments as our tool gets them: a direct mcp_hyper_* call has them unwrapped, next to agy's own labels. */
function ourArgs(input: any): any {
    if (input?.ServerName) return input.Arguments ?? {};
    const { toolSummary: _summary, toolAction: _action, ...args } = input ?? {};
    return args;
}

function outputOf(u: any): string {
    const parts = (Array.isArray(u.content) ? u.content : []).map((c: any) =>
        c?.type === "content" ? String(c.content?.text ?? "") : c?.type === "diff" ? `${c.path}\n${c.newText ?? ""}` : "").filter(Boolean);
    if (parts.length) return parts.join("\n");
    if (u.rawOutput == null) return u.status === "failed" ? "(refused or failed)" : "(no output reported)";
    return typeof u.rawOutput === "string" ? u.rawOutput : JSON.stringify(u.rawOutput);
}
