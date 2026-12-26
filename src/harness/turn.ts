/** Hyper tools a foreign agent may call. Explicit on purpose: tools.call only warns about a tool outside agent.tools. */
const OFFERED = ["skill", "grep", "find", "eval"];
const TURN_LIMIT_MS = 60 * 60_000;
const SILENCE_LIMIT_MS = 10 * 60_000;
/** An adapter cleans up within seconds; two turns at once would mix their actions, so the next one fails instead. */
const CLOSING_LIMIT_MS = 60_000;

/** What the agent is told about each tool; only the offered ones are mentioned. */
const ABOUT: Record<string, string> = {
    find: `"find" lists files.`,
    grep: `"grep" searches file contents.`,
    skill: `"skill" finds and loads ready procedures.`,
    eval: `"eval" runs TypeScript with ctx.fns of the live Hyper server (ctx.state is not there). Every function takes one object: await ctx.fns.<module>.<fn>({ ... }). Print results with console.log(JSON.stringify(x)). Look functions up, do not guess: ctx.fns.plugins.search({ query }) and ctx.fns.plugins.read({ name }) for plugins, ctx.fns.runtime.docs.search({ query }) and ctx.fns.runtime.docs.get({ name }) for functions. Search in English. Database: ctx.fns.procs.db.select({ sql, params }).
  eval has real effects. Change files, data or anything outside only when the person asked for exactly that; never use it to repeat an action that was refused, never print secrets.`,
};
/** agy cuts a prompt at about 190 KB and drops its end, which is the question itself. */
const MAX_PROMPT_BYTES = 150_000;
const intro = (tools: string[], own: boolean) => `You are working in a Hyper chat. Hyper shows your answer and your actions to the person and keeps the history.
${own ? `Your own tools work here: read files anywhere on this machine, edit files, run shell commands. They have real effects: change only what the task asks for, never print secrets. A command left in the background dies when your turn ends.`
    : `The tools of this chat are limited, so some of your own actions may be refused. Read files with your own file viewer.`}
${tools.length ? `Use the tools of the "hyper" MCP server, always through call_mcp_tool with ServerName "hyper":\n${tools.map(t => `- ${ABOUT[t] ?? t}`).join("\n")}` : "This chat gives you no other tools."}
Files the person attached to this chat are outside its folder; open them with your own file viewer by the path given in the message.
If something is refused, finish what can be done without it and say what was left out.`;
const NOT_SHOWN = "Hyper went down before your last answer reached the person. Include what matters from it in this answer.";
/** Goal checks that end the work: nothing for the agent to answer. */
const GOAL_CLOSED = /^Goal (achieved|check limit reached):/;
const MAX_IMAGES = 10;
/** Agents without tools of their own: they get every Hyper tool of the chat and the ordinary Hyper prompt. */
const FULL = new Set(["cursor"]);
/** Its HTML is published by agent.run, which does not see the calls of a foreign loop. */
const NOT_OFFERED = "respondHtml";
const INTERRUPTED = "Your previous turn was stopped before it finished. Check what is already done before acting and do not repeat actions blindly. The messages below may include ones you have already seen.";

/**
 * Run one whole turn of a foreign agent as if it were one model reply without tool calls.
 *
 * Continues the agent's own session while it still matches our transcript, otherwise starts a new one from Postgres
 * (after a fold, an edit, a compaction, a model or folder change). What was sent is recorded before sending, so a retry
 * after a crash or Stop continues the session instead of repeating the work. Actions are written to messages and events
 * as they happen; agent.run writes the final answer. Turns of one chat never overlap: after Stop the next one waits until
 * the stopped one has closed its session. An empty text means that everything was answered already.
 * @param opts.agent Agent whose turn runs.
 * @param opts.signal Stop, or a new message of the person.
 * @param opts.onEvent Receives text_delta and thinking_delta.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose turn runs. */
        agent: types.agent.Agent;
        /** Stop, or a new message of the person. */
        signal?: AbortSignal;
        /** Receives text_delta and thinking_delta. */
        onEvent?: (ev: any) => void;
    },
): Promise<Reply> {
    const turns: Map<string, Promise<void>> = ((ctx.state as any).harness ??= { turns: new Map() }).turns;
    const id = opts.agent.id;
    const before = turns.get(id);
    const ended = Promise.withResolvers<void>();
    // Also when this turn is stopped while waiting: the next one still waits for the one before.
    const both = Promise.all([before, ended.promise]).then(() => undefined);
    turns.set(id, both);
    try {
        if (before && !opts.signal?.aborted) {
            const stopped = Promise.withResolvers<void>();
            const onStop = () => stopped.resolve();
            opts.signal?.addEventListener("abort", onStop, { once: true });
            const late = await Promise.race([before, stopped.promise, Bun.sleep(CLOSING_LIMIT_MS).then(() => true)]);
            opts.signal?.removeEventListener("abort", onStop);
            // "timed out" makes the worker try again by itself.
            if (late === true) throw new Error("timed out waiting for the stopped turn to close");
        }
        if (opts.signal?.aborted) throw new Error("aborted");
        return await runTurn(ctx, opts);
    } finally {
        ended.resolve();
        void both.then(() => { if (turns.get(id) === both) turns.delete(id); });
    }
}

type Reply = { text: string; thinking: string; finishReason: string; usage: Record<string, number>; toolCalls: [] };

async function runTurn(ctx: Context, opts: { agent: types.agent.Agent; signal?: AbortSignal; onEvent?: (ev: any) => void }): Promise<Reply> {
    const { agent } = opts;
    const { provider, modelId, account } = await ctx.fns.llm.resolveEndpoint({ model: agent.model });
    const adapter = ({ agy: ctx.fns.harness.agy, cursor: ctx.fns.harness.cursor } as Record<string, types.harness.Adapter | undefined>)[provider];
    if (!adapter) throw new Error(`no harness adapter for ${provider}`);
    const full = FULL.has(provider);
    if ((agent as any).workspaceHost && !full) throw fatal(provider, `${provider} works only in a local folder for now`);
    const workspace = String((agent as any).workspaceDir || process.cwd());

    const offered = full ? allTools(ctx, agent) : offeredTools(ctx, agent);
    const instructions = await chatInstructions(ctx, agent);
    const rows = await ctx.fns.session.getMessages({ id: agent.id });
    const lastIdx = Number(rows.at(-1)?.idx ?? -1);
    const last = ((await ctx.fns.procs.db.select({ sql: "SELECT * FROM harness_sessions WHERE agent_id = ?", params: [agent.id] })) as any[])[0];
    const cuts = await cutsOf(ctx, agent.id, agent.sleepContext);
    const { inherited, ancestors, owners } = await inheritedView(ctx, agent.id);
    const viewHash = (upTo: number) => hashOf([agent.model, workspace, instructions, offered.map(t => t.name), cuts, ancestors, inherited.map(seen), rows.filter(m => Number(m.idx) <= upTo).map(seen)]);
    const sentIdx = Number(last?.sent_idx ?? -1);
    const stored = typeof last?.answer === "string" ? JSON.parse(last.answer) : last?.answer;
    const said = rows.filter(m => m.role === "user" && (full || m.message_type !== "world_state")); // that one describes tools agy does not have
    const fresh = said.filter(m => Number(m.idx) > sentIdx);
    const asked = fresh.some(m => m.message_type !== "status_line" && m.message_type !== "world_state" && !(m.message_type === "goal_feedback" && GOAL_CLOSED.test(plain(m.content))));
    /** What the session said last, as the chat shows it now: missing after a crash or when the person deleted it. */
    const shownAnswer = rows.find(m => Number(m.idx) > sentIdx && m.role === "assistant" && !m.tool_calls?.length);
    // The raw text: getMessages turns an answer like "[]" into an array.
    const shownText = shownAnswer ? ((await ctx.fns.procs.db.select({ sql: "SELECT content FROM messages WHERE agent_id = ? AND idx = ?", params: [agent.id, shownAnswer.idx] })) as any[])[0]?.content : undefined;
    // The queue moves past a message only after its answer is written, so a missing answer behind it was deleted.
    const queue = ((await ctx.fns.procs.db.select({ sql: "SELECT last_processed_msg_idx AS done FROM agents WHERE id = ?", params: [agent.id] })) as any[])[0];
    const answeredRow = said.findLast(m => Number(m.idx) <= sentIdx && !m.excluded_from_cursor);
    const unpublished = !last?.open && !!stored?.text && !shownAnswer && !!answeredRow && Number(queue?.done ?? -1) < Number(answeredRow.idx);
    const fits = !!last && last.adapter === provider && last.view_hash === viewHash(sentIdx)
        && (stored?.made == null || stored.made === madeHash(rows, sentIdx))
        // An answer edited or deleted since is still remembered by the session.
        && (last.open || !asked || unpublished || shownText === stored?.text)
        // Another model may have answered in between; its rows are not in this session.
        && !((await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM events WHERE agent_id = ? AND type = 'model_changed' AND ts > ? LIMIT 1", params: [agent.id, Number(last.updated_at)] })) as any[]).length;

    // Before a new question is looked at: the next answer replaces the stored one.
    if (last && !last.open && shownAnswer && stored?.text && shownText === stored.text) await showInChat(ctx, agent.id, Number(shownAnswer.idx), stored.text, Number(last.updated_at));

    // Nothing new to answer. Either Hyper went down before the answer reached the chat, and it is written now; or the
    // answer is there and only the queue does not know it: a crash right after it, or a message that came between the
    // moment agent.run looked and the moment this turn read the transcript.
    // An answer the person deleted is not written again.
    if (fits && !last.open && stored?.text && !asked) return reply(unpublished ? stored : { text: "", usage: null });

    const lastAnswer = rows.findLast(m => m.role === "assistant" && !m.tool_calls?.length);
    // While a turn is open, `answer` keeps the idx up to which everything was answered: a message may be older than the
    // last answer and still unanswered, when it came while that answer was being written.
    const answeredIdx = !fits ? Number(lastAnswer?.idx ?? -1) : last.open ? Number(stored?.after ?? lastAnswer?.idx ?? -1) : sentIdx;
    const files = await attachedFiles(ctx, [...inherited.map((m, i) => ({ owner: owners[i]!, m })), ...rows.map(m => ({ owner: agent.id, m }))]);
    const continued = async () => {
        const messages = last.open ? said.filter(m => Number(m.idx) > Math.min(sentIdx, answeredIdx)) : fresh;
        const { messages: shown, images } = await withImages(ctx, messages, files);
        return { prompt: [last.open ? INTERRUPTED : unpublished ? NOT_SHOWN : "", ...shown.map(m => plain(m.content))].filter(Boolean).join("\n\n"), images };
    };
    const restarted = async () => {
        const projection = await ctx.fns.agent.contextProjection({ agentId: agent.id, model: agent.model, sleepContext: agent.sleepContext });
        const { messages } = ctx.fns.session.repairToolPairs({ messages: upTo(projection.messages, lastIdx).filter((m: any) => full || m.message_type !== "world_state") });
        const system = (full ? `${await ctx.fns.agent.fullSystemPrompt({ agent })}\n\n${NOT_OFFERED} is not available here: answer with ordinary text.\n`
            : intro(offered.map(t => t.name), !agent.tools?.length) + (instructions ? `\n\nInstructions of this chat, follow them:\n${instructions}\n` : "")) + (last?.open ? `\n${INTERRUPTED}` : "") + (messages.some((m: any) => m.role === "assistant") ? "\nActions shown in the history below are already done." : "");
        const { messages: shown, images } = await withImages(ctx, messages, files);
        return { prompt: ctx.fns.llm.toCursorPrompt({ system, messages: full ? shown : newest(ctx, shown, MAX_PROMPT_BYTES - Buffer.byteLength(system), agent.id) }), images };
    };

    const stop = new AbortController();
    let limit = "";
    const expire = (why: string) => () => { limit = why; stop.abort(new Error(why)); };
    const total = setTimeout(expire(`${provider} worked longer than ${TURN_LIMIT_MS / 60_000} minutes and was stopped`), TURN_LIMIT_MS);
    let silence: ReturnType<typeof setTimeout> | undefined;
    /** Our own tools may work long without a word; that is not the silence of the agent. */
    let working = 0;
    const heard = () => { clearTimeout(silence); if (!working) silence = setTimeout(expire(`${provider} was silent for ${SILENCE_LIMIT_MS / 60_000} minutes and was stopped`), SILENCE_LIMIT_MS); };
    const signal = opts.signal ? AbortSignal.any([opts.signal, stop.signal]) : stop.signal;

    let sent = false;
    let thinking = "";
    const nonce = crypto.randomUUID().slice(0, 8);
    const open = new Map<string, { name: string; args: any; callIdx: number; resultIdx: number }>();
    const emit = async (ev: types.harness.AgentEvent) => {
        heard();
        if (ev.type === "text") opts.onEvent?.({ type: "text_delta", delta: ev.delta });
        else if (ev.type === "thinking") { thinking += ev.delta; opts.onEvent?.({ type: "thinking_delta", delta: ev.delta }); }
        else if (ev.type === "action") {
            const id = `${provider}_${nonce}_${ev.id}`;
            const call = await ctx.fns.session.appendMessage({ id: agent.id, message: { role: "assistant", content: "", tool_calls: [{ id, name: ev.name, args: ev.args }] } });
            const result = await ctx.fns.session.appendMessage({ id: agent.id, message: {
                role: "tool", tool_call_id: id, excluded_from_cursor: true,
                content: `(${ev.name} is running — interrupted before it reported back)`,
            } });
            open.set(ev.id, { name: ev.name, args: ev.args, callIdx: call.idx, resultIdx: result.idx });
        } else if (ev.type === "result") {
            const action = open.get(ev.id);
            if (!action) return;
            open.delete(ev.id);
            const { content, result_ref } = await ctx.fns.agent.stashResult({ agent, output: ev.output, kind: action.name, inlineLimit: ev.inlineLimit });
            await ctx.fns.session.updateMessageContent({ id: agent.id, idx: action.resultIdx, content, result_ref });
            await ctx.fns.session.appendToolCallEvent({ id: agent.id, payload: { name: action.name, args: action.args, result: content, result_ref, isError: ev.isError, messageIdx: action.callIdx } });
            return content;
        }
    };
    /** Actions of this turn as the chat keeps them, to notice later that the person changed them. */
    const made = async () => madeHash(await ctx.fns.session.getMessages({ id: agent.id, fromIdx: lastIdx + 1 }), lastIdx);
    const run = async (sessionId: string | null) => {
        const { prompt, images } = sessionId ? await continued() : await restarted();
        return await adapter({
            sessionId, workspace, model: modelId, account, prompt, images, readable: [...files.values()], allows: kind => allows(agent.tools, kind), signal, emit,
            tools: offered.map(t => ({ ...t, call: async (args: any, ended?: AbortSignal) => {
                working++; heard();
                try { return await t.call(args, ended ? AbortSignal.any([signal, ended]) : signal); }
                finally { working--; heard(); }
            } })),
            onSession: async (id) => {
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO harness_sessions (agent_id, adapter, session_id, sent_idx, view_hash, open, answer, updated_at) VALUES (?, ?, ?, ?, ?, true, ?::jsonb, ?)
                          ON CONFLICT (agent_id) DO UPDATE SET adapter = excluded.adapter, session_id = excluded.session_id, sent_idx = excluded.sent_idx,
                              view_hash = excluded.view_hash, open = true, answer = excluded.answer, updated_at = excluded.updated_at`,
                    params: [agent.id, provider, id, lastIdx, viewHash(lastIdx), JSON.stringify({ after: answeredIdx, turn: nonce }), Date.now()],
                });
                sent = true;
            },
        });
    };

    heard();
    try {
        const answer = await run(fits ? String(last.session_id) : null)
            .catch(error => { if (!error?.sessionMissing) throw error; return run(null); });
        // Stop may come while the adapter was closing: then the chat is free already and must not get this answer.
        if (opts.signal?.aborted) throw new Error("aborted");
        if (!answer.text.trim()) throw new Error("ended without an answer");
        const saved = await ctx.fns.procs.db.run({
            sql: "UPDATE harness_sessions SET open = false, answer = ?::jsonb, updated_at = ? WHERE agent_id = ? AND answer->>'turn' = ?",
            params: [JSON.stringify({ ...answer, turn: nonce, made: await made() }), Date.now(), agent.id, nonce],
        });
        if (saved.changes && opts.signal?.aborted) await ctx.fns.procs.db.run({ // not shown to the person: the turn stays unfinished
            sql: "UPDATE harness_sessions SET open = true, answer = ?::jsonb WHERE agent_id = ? AND answer->>'turn' = ?",
            params: [JSON.stringify({ after: answeredIdx, turn: nonce }), agent.id, nonce],
        });
        if (!saved.changes || opts.signal?.aborted) throw new Error("aborted");
        return reply(answer, thinking);
    } catch (error: any) {
        if (sent) await made().then(hash => ctx.fns.procs.db.run({
            sql: "UPDATE harness_sessions SET answer = answer || ?::jsonb WHERE agent_id = ? AND open AND answer->>'turn' = ?",
            params: [JSON.stringify({ made: hash }), agent.id, nonce],
        })).catch(() => undefined);
        if (opts.signal?.aborted) throw new Error("aborted");
        const message = limit || String(error?.message ?? error);
        if (/authentication required/i.test(message)) throw fatal(provider, `${provider} is not signed in, or tmux runs outside your login session`, "auth");
        // Once sent, the work may be half done: only the person decides to go on, and then the session continues.
        if (sent || limit) throw fatal(provider, `${provider}: ${message}`);
        throw error;
    } finally {
        clearTimeout(total);
        clearTimeout(silence);
    }
}

const hashOf = (value: unknown) => Bun.hash(JSON.stringify(value)).toString(16);
const seen = (m: any) => [m.idx, m.role, m.content, m.tool_calls];
const madeHash = (rows: any[], after: number) => hashOf(rows.filter(m => Number(m.idx) > after && (m.role === "tool" || m.tool_calls?.length)).map(seen));

/** Folds and the compaction in force: they change what a chat sees without touching its rows. */
async function cutsOf(ctx: Context, id: string, sleepContext: any) {
    const folds = await ctx.fns.procs.db.select({ sql: "SELECT id FROM agent_folds WHERE agent_id = ? AND undone_at IS NULL ORDER BY id", params: [id] }) as any[];
    const sleep = ctx.fns.agent.normalizeSleepContext({ sleepContext });
    const active = sleep?.mode === "compact" ? ctx.fns.agent.getSleepGeneration({ sleepContext: sleep, kind: "active" }) : null;
    return [folds.map(f => String(f.id)), active?.activatedAt ?? null];
}

/** What a fork sees of its parents: their rows up to the fork point and their folds. Empty for an ordinary chat. */
async function inheritedView(ctx: Context, id: string): Promise<{ inherited: any[]; ancestors: any[]; owners: string[] }> {
    const read = async (of: string) => ((await ctx.fns.procs.db.select({ sql: "SELECT parent_id, sleep_context FROM agents WHERE id = ?", params: [of] })) as any[])[0];
    const ancestors: any[] = [];
    for (let parent = (await read(id))?.parent_id; parent;) {
        const row = await read(String(parent));
        ancestors.push(await cutsOf(ctx, String(parent), typeof row?.sleep_context === "string" ? JSON.parse(row.sleep_context) : row?.sleep_context ?? undefined));
        parent = row?.parent_id;
    }
    if (!ancestors.length) return { inherited: [], ancestors, owners: [] };
    const history = await ctx.fns.agent.contextHistory({ id });
    return { inherited: history.messages.slice(0, history.inherited), ancestors, owners: (await ownersOf(ctx, id)).slice(0, history.inherited) };
}

/** Whose row each message of the full transcript is, in the order of session.getFullMessages: idx repeats between a fork and its parent. */
async function ownersOf(ctx: Context, id: string): Promise<string[]> {
    const row = ((await ctx.fns.procs.db.select({ sql: "SELECT parent_id, fork_offset FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    const own = (await ctx.fns.session.getMessages({ id })).map(() => id);
    if (!row?.parent_id) return own;
    const above = await ownersOf(ctx, String(row.parent_id));
    return [...(row.fork_offset == null ? above : above.slice(0, Number(row.fork_offset))), ...own];
}

const isFileRef = (p: any) => p?.type === "image_ref" || p?.type === "document_ref";

/**
 * Files this chat may open, by attachment id: each came with a message the chat sees, from the person or from a tool. Typed text can look like
 * a reference, so the upload must belong to the very message that names it.
 */
async function attachedFiles(ctx: Context, messages: Array<{ owner: string; m: any }>): Promise<Map<string, string>> {
    const key = (owner: string, idx: unknown, id: unknown) => JSON.stringify([owner, Number(idx), String(id)]);
    const refs = messages.flatMap(({ owner, m }) => (m.role === "user" || m.role === "tool") && Array.isArray(m.content)
        ? m.content.filter(isFileRef).map((p: any) => ({ id: String(p.attachmentId), key: key(owner, m.idx, p.attachmentId) })) : []);
    if (!refs.length) return new Map();
    const ids = [...new Set(refs.map(r => r.id))], named = new Set(refs.map(r => r.key));
    const files = await ctx.fns.procs.db.select({ sql: `SELECT id, agent_id, message_idx, storage_path FROM attachments WHERE message_idx IS NOT NULL AND id IN (${ids.map(() => "?").join(", ")})`, params: ids }) as any[];
    return new Map(files.filter(f => named.has(key(String(f.agent_id), f.message_idx, f.id))).map(f => [String(f.id), String(f.storage_path)]));
}

/** The projection is read later than our rows: a message that came in between belongs to the next turn. */
function upTo(messages: any[], lastIdx: number): any[] {
    let end = messages.length;
    while (end && Number(messages[end - 1].idx) > lastIdx) end--;
    return messages.slice(0, end);
}

/** The chat draws events: after a crash between the two writes the answer is stored but not visible. */
async function showInChat(ctx: Context, id: string, messageIdx: number, text: string, since: number) {
    const events = await ctx.fns.procs.db.select({ sql: "SELECT payload FROM events WHERE agent_id = ? AND type = 'assistant' AND ts >= ?", params: [id, since] }) as any[];
    const shown = events.some(e => Number((typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload)?.messageIdx ?? -1) === messageIdx);
    if (!shown) await ctx.fns.session.appendAssistantEvent({ id, payload: { text, messageIdx } });
}

/** prompt_tokens stays 0: the agent reports the sum over its inner requests, which is not the size of our context. */
function reply(answer: { text: string; usage: Record<string, number> | null }, thinking = "") {
    const u = answer.usage;
    return {
        text: answer.text, thinking, finishReason: "stop", toolCalls: [] as [],
        usage: { prompt_tokens: 0, completion_tokens: u?.output ?? 0, ...(u ? { turn_input_tokens: u.input ?? 0, turn_cache_read_tokens: u.cacheRead ?? 0 } : {}) },
    };
}

function fatal(provider: string, message: string, kind: "fatal" | "auth" = "fatal") {
    const failure: types.llm.FailureInfo = { kind, provider, account: "default", message, retryable: false };
    return Object.assign(new Error(message), { failure });
}

function plain(content: any): string {
    if (typeof content === "string") return content;
    return (Array.isArray(content) ? content : []).map((p: any) => p?.type === "text" ? String(p.text ?? "") : `[${p?.type ?? "attachment"} omitted]`).join("\n");
}

/** Load attached pictures and name them in the text; of many, the newest are sent. */
async function withImages(ctx: Context, messages: any[], files: Map<string, string>): Promise<{ messages: any[]; images: Array<{ data: string; mimeType: string }> }> {
    const own = messages.map(m => Array.isArray(m.content) ? { ...m, content: m.content.map((p: any) => isFileRef(p) && !files.has(String(p.attachmentId)) ? { type: "text", text: "[attachment unavailable]" } : p) } : m);
    const resolved = await ctx.fns.attachments.resolveContent({ messages: own });
    const isImage = (p: any) => p?.type === "image" && typeof p.data === "string";
    const all = resolved.flatMap(m => Array.isArray(m.content) ? m.content.filter(isImage) : []);
    const images = all.slice(-MAX_IMAGES).map((p: any) => ({ data: p.data, mimeType: p.mimeType }));
    let n = images.length - all.length;
    for (const m of resolved) if (Array.isArray(m.content)) m.content = m.content.map((p: any) => {
        if (isImage(p)) return { type: "text", text: ++n > 0 ? `[image ${n}, attached to this prompt]` : "[older image omitted]" };
        if (p?.type === "document") return { type: "text", text: `[Attached file: ${p.fileName ?? "document"}]${p.path ? `\nPath: ${p.path}` : ""}\n${p.extractedText ?? "Its text could not be extracted."}` };
        return p;
    });
    return { messages: resolved, images };
}

/** What the person wrote for this chat. Hyper's own base prompt is left out: it describes tools this agent does not have. */
async function chatInstructions(ctx: Context, agent: types.agent.Agent): Promise<string> {
    const base = await ctx.fns.agent.systemPromptBase({ agent });
    return [base.source === "builtin" ? "" : base.text, agent.systemPrompt ?? ""].map(s => s.trim()).filter(Boolean).join("\n\n");
}

/** A chat with a limited set of tools limits the agent's own tools in the same way. */
function allows(tools: string[] | null | undefined, kind: string): boolean {
    if (!tools?.length) return true;
    if (kind === "execute") return tools.includes("bash");
    if (["edit", "delete", "move"].includes(kind)) return tools.includes("edit") || tools.includes("write");
    return ["read", "search"].includes(kind) && tools.includes("read");
}

/** The newest messages that fit; what was left out is named, not dropped silently. The last one always stays. */
function newest(ctx: Context, messages: any[], bytes: number, id: string): any[] {
    let from = messages.length, size = 0;
    while (from > 0) {
        size += Buffer.byteLength(ctx.fns.llm.toCursorPrompt({ messages: [messages[from - 1]] })) + 2;
        if (size > bytes && from < messages.length) break;
        from--;
    }
    if (!from) return messages;
    return [{ role: "user", content: `[${from} older messages of this chat are left out for length. Read them when needed: eval with ctx.fns.agent.historySql({ agentId: "${id}", sql }), tables messages(agent_id, idx, role, content, tool_calls).]` }, ...messages.slice(from)];
}

function offeredTools(ctx: Context, agent: types.agent.Agent) {
    const only = agent.tools?.length ? OFFERED.filter(name => agent.tools!.includes(name)) : OFFERED;
    if (!only.length) return []; // an empty `only` would mean every tool
    return ctx.fns.tools.schemas({ api: "anthropic", only }).map((t: any) => ({
        name: String(t.name), description: String(t.description), input_schema: localOnly(t.input_schema),
        // toolSummary and toolAction are agy's own labels, not arguments of ours.
        call: async ({ host: _host, toolSummary: _summary, toolAction: _action, ...args }: any, signal: AbortSignal) => {
            signal.throwIfAborted();
            if (t.name === "eval") return await ctx.fns.harness.runEval({ agent, args, signal });
            const r = await ctx.fns.tools.call({ name: t.name, args, agent });
            return { output: r.output, isError: r.isError };
        },
    }));
}

/** Every tool of the chat, run exactly as agent.run runs it. The end of the turn ends the calls still going. */
function allTools(ctx: Context, agent: types.agent.Agent) {
    return ctx.fns.tools.schemas({ api: "anthropic", only: agent.tools }).filter((t: any) => t.name !== NOT_OFFERED).map((t: any) => ({
        name: String(t.name), description: String(t.description), input_schema: t.input_schema,
        call: async (args: any, signal: AbortSignal) => {
            signal.throwIfAborted();
            const end = () => { for (const run of ctx.fns.tools.runs({ agentId: agent.id })) ctx.fns.tools.abortRun({ id: run.id }); };
            signal.addEventListener("abort", end, { once: true });
            try { return await ctx.fns.tools.call({ name: t.name, args, agent }); }
            finally { signal.removeEventListener("abort", end); }
        },
    }));
}

/** Other machines are not offered: this agent works in the local folder only. */
function localOnly(schema: any) {
    const { host: _host, ...properties } = schema?.properties ?? {};
    return { ...schema, properties };
}
