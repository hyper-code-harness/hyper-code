// Execute one declared tool by name and return what the model should see.
//
// The single execution path for BOTH protocols: agent.executeMarker parses a
// §marker into arguments and lands here, and the native JSON tool-call loop
// lands here with the arguments the provider decoded. Validation, error
// capture, plugin tool middleware hooks, secret redaction and NUL scrubbing
// happen once, here, rather than twice with a drift between them.
//
// Never throws for a tool's own failure: a broken call is a message to the
// model, not an exception for the run loop. An unknown name is reported the
// same way, because in JSON mode the model picks the name itself.
import { AsyncLocalStorage } from "node:async_hooks";

type HookGuardFrame = { active: boolean; hookId: string; depth: number };

const MAX_DIAGNOSTICS = 100;
const RESULT_KEYS = ["output", "content", "terminal", "isError", "inlineLimit"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isSecretRef(value: unknown): value is string {
    return typeof value === "string"
        && (value.startsWith("op://") || value.startsWith("env://") || value.startsWith("secret://"));
}

function cloneValue<T>(value: T): T {
    try {
        return structuredClone(value);
    } catch {
        // Fallback for non-cloneable test stubs or objects containing functions.
        return JSON.parse(JSON.stringify(value)) as T;
    }
}

function scrubNul(text: string): string {
    return text.replaceAll("\u0000", "\uFFFD");
}

function scrubContent(content: types.tools.Content[] | undefined): types.tools.Content[] | undefined {
    if (!content?.length) return undefined;
    return content.map(part => (part.type === "text" ? { ...part, text: scrubNul(part.text) } : { ...part }));
}

function scrubTerminal(
    terminal: { type: "html"; html: string; text: string } | undefined,
): { type: "html"; html: string; text: string } | undefined {
    if (!terminal) return undefined;
    return { type: "html", html: scrubNul(terminal.html), text: scrubNul(terminal.text) };
}

function redactText(text: string, values: string[]): string {
    let out = text;
    for (const value of values) out = out.replaceAll(value, "[REDACTED]");
    return out;
}

function redactResult(result: types.tools.ToolCallResult, values: string[]): void {
    if (!values.length) return;
    result.output = redactText(result.output, values);
    if (result.content?.length) {
        result.content = result.content.map(part =>
            part.type === "text" ? { ...part, text: redactText(part.text, values) } : part);
    }
    if (result.terminal) {
        result.terminal = {
            type: "html",
            html: redactText(result.terminal.html, values),
            text: redactText(result.terminal.text, values),
        };
    }
}

function sanitizeArgsForHook(rawArgs: Record<string, unknown>): {
    safeArgs: Record<string, unknown>;
    redactedSecrets: Record<string, unknown>;
} {
    const safeArgs = cloneValue(rawArgs);
    const redactedSecrets: Record<string, unknown> = {};
    if (isPlainObject(safeArgs.secrets)) {
        for (const [key, val] of Object.entries(safeArgs.secrets)) {
            if (!isSecretRef(val)) {
                redactedSecrets[key] = val;
                safeArgs.secrets[key] = "[REDACTED]";
            }
        }
    }
    return { safeArgs, redactedSecrets };
}

function parseDisabledSet(raw: unknown): Set<string> {
    const out = new Set<string>();
    if (Array.isArray(raw)) {
        for (const item of raw) {
            const name = String(item ?? "").trim();
            if (name) out.add(name);
        }
        return out;
    }
    if (typeof raw === "string") {
        for (const part of raw.split(/[,\n]+/)) {
            const name = part.trim();
            if (name) out.add(name);
        }
    }
    return out;
}

function isDisabledFlag(value: unknown): boolean {
    return value === false || value === "false" || value === "0";
}

function recordDiagnostic(
    ctx: Context,
    diagnostics: types.tools.ToolHookDiagnostic[],
    info: { hook: types.tools.ToolHookEntry; phase: "before" | "after"; tool: string; agentId?: string; error: string },
): void {
    const entry: types.tools.ToolHookDiagnostic = {
        hook: info.hook.id,
        plugin: info.hook.plugin,
        phase: info.phase,
        tool: info.tool,
        error: info.error,
        ts: Date.now(),
    };
    diagnostics.push(entry);
    const toolsState = ((ctx.state as Record<string, unknown>).tools ??= {}) as Record<string, unknown>;
    const log = (toolsState.hookDiagnostics ??= []) as types.tools.ToolHookDiagnostic[];
    log.push(entry);
    if (log.length > MAX_DIAGNOSTICS) log.splice(0, log.length - MAX_DIAGNOSTICS);
    ctx.fns.procs?.log?.warn?.({
        event: "tools.hook.error",
        phase: info.phase,
        hook: info.hook.id,
        plugin: info.hook.plugin,
        tool: info.tool,
        agentId: info.agentId,
        error: info.error,
        msg: `toolhook "${info.hook.id}" (${info.phase}) failed on "${info.tool}": ${info.error}`,
    });
}

function extractAfterPatch(returned: unknown): { ok: true; patch?: Partial<types.tools.ToolCallResult> } | { ok: false; error: string } {
    if (returned === undefined || returned === null) return { ok: true };
    if (!isPlainObject(returned)) return { ok: false, error: `expected object or void, got ${typeof returned}` };
    if ("result" in returned) {
        if (returned.result === undefined) return { ok: true };
        if (!isPlainObject(returned.result)) return { ok: false, error: "returned { result } must be a plain object" };
        return { ok: true, patch: returned.result as Partial<types.tools.ToolCallResult> };
    }
    if (RESULT_KEYS.some(key => key in returned)) {
        return { ok: true, patch: returned as Partial<types.tools.ToolCallResult> };
    }
    return { ok: false, error: "returned object must contain { result } or tool result fields" };
}

function applyAfterPatch(current: types.tools.ToolCallResult, patch: Partial<types.tools.ToolCallResult>): types.tools.ToolCallResult {
    const next: types.tools.ToolCallResult = {
        output: "output" in patch
            ? (typeof patch.output === "string" ? patch.output : String(patch.output ?? ""))
            : current.output,
        isError: "isError" in patch ? Boolean(patch.isError) : current.isError,
    };

    if ("content" in patch) {
        if (Array.isArray(patch.content) && patch.content.length) next.content = cloneValue(patch.content);
        else if (patch.content !== undefined && current.content?.length) next.content = cloneValue(current.content);
    } else if (current.content?.length) {
        next.content = cloneValue(current.content);
    }

    if ("terminal" in patch) {
        if (patch.terminal?.type === "html") {
            next.terminal = {
                type: "html",
                html: String(patch.terminal.html ?? ""),
                text: String(patch.terminal.text ?? ""),
            };
        } else if (patch.terminal !== undefined && current.terminal) {
            next.terminal = { ...current.terminal };
        }
    } else if (current.terminal) {
        next.terminal = { ...current.terminal };
    }

    if ("inlineLimit" in patch) {
        const limit = Number(patch.inlineLimit);
        if (Number.isFinite(limit) && limit > 0) next.inlineLimit = limit;
    } else if (current.inlineLimit && current.inlineLimit > 0) {
        next.inlineLimit = current.inlineLimit;
    }

    return next;
}

async function resolveActiveHooks(
    ctx: Context,
    tool: { wireName: string; name: string; key: string },
): Promise<types.tools.ToolHookEntry[]> {
    const candidates = ctx.fns.tools.listHooks({ tool: tool.wireName, name: tool.name, key: tool.key });
    if (!candidates.length) return [];

    const enabled = await ctx.fns.settings.get({
        module: "tools",
        scopeType: "global",
        key: "toolHooksEnabled",
    }).catch(() => true);
    if (isDisabledFlag(enabled)) return [];

    const disabledRaw = await ctx.fns.settings.get({
        module: "tools",
        scopeType: "global",
        key: "disabledToolHookPlugins",
    }).catch(() => "");
    const disabled = parseDisabledSet(disabledRaw);
    if (disabled.has("*")) return [];

    const remaining = candidates.filter(hook =>
        !disabled.has(hook.plugin) && !disabled.has(hook.module) && !disabled.has(hook.id));
    if (!remaining.length) return [];

    const pluginAllowed = new Map<string, boolean>();
    const settingsRegistry = ((ctx.state as Record<string, unknown>).settings as Record<string, unknown> | undefined)
        ?.registry as Map<string, unknown> | undefined;
    for (const hook of remaining) {
        if (pluginAllowed.has(hook.plugin)) continue;
        const scoped = await ctx.fns.settings.get({
            module: "tools",
            scopeType: "plugin",
            scopeId: hook.plugin,
            key: "toolHooksEnabled",
        }).catch(() => undefined);
        if (isDisabledFlag(scoped)) {
            pluginAllowed.set(hook.plugin, false);
            continue;
        }
        if (settingsRegistry?.has(`${hook.plugin}.toolHooksEnabled`)) {
            const own = await ctx.fns.settings.get({
                module: hook.plugin,
                scopeType: "global",
                key: "toolHooksEnabled",
            }).catch(() => undefined);
            if (isDisabledFlag(own)) {
                pluginAllowed.set(hook.plugin, false);
                continue;
            }
        }
        pluginAllowed.set(hook.plugin, true);
    }

    return remaining.filter(hook => pluginAllowed.get(hook.plugin) !== false);
}

async function resolveSecretValuesForRedaction(
    ctx: Context,
    secretsMap: unknown,
    output: string,
): Promise<string[]> {
    if (!isPlainObject(secretsMap) || output.startsWith("Error: secret ")) return [];
    const values: string[] = [];
    for (const ref of Object.values(secretsMap)) {
        if (!isSecretRef(ref)) continue;
        const value = await ctx.fns.secrets.get({ ref }).catch(() => null);
        if (value) values.push(value);
    }
    return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/**
 * Validates and invokes one registered model tool, returning the text the model should see.
 *
 * Runs matching `$toolhook_*.ts` middleware around execution (with fail-open error handling, recursion guards, secret safety, and pre-transform output retention), checks arguments against the tool's JSON Schema and custom validator after `before` transforms, runs the tool in the agent's workspace, and reports failures as an error result instead of throwing. When the agent has a tool list, a call outside it (or to an opt-in tool it did not name) is logged; with setting tools.enforceAllowlist on it is refused.
 * @param opts.name Tool to call: its wire name, bare name or registry key (`tools.read`).
 * @param opts.args Arguments object decoded from the model's tool call, checked against the tool's schema.
 * @param opts.agent Agent making the call; sets the workspace, the running indicator and the tool-list check.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Tool to call: its wire name, bare name or registry key (`tools.read`). */
        name: string;
        /** Arguments object decoded from the model's tool call, checked against the tool's schema. */
        args?: any;
        /** Agent making the call; sets the workspace, the running indicator and the tool-list check. */
        agent?: types.agent.Agent;
    },
): Promise<types.tools.ToolCallResult> {
    const name = String(opts.name ?? "").trim();
    const all = ctx.fns.tools.list({});
    const tool = all.find((t: any) => t.wireName === name || t.name === name || t.key === name);
    if (!tool) {
        return { output: `Error: unknown tool "${name}". Available: ${all.map((t: any) => t.wireName).join(", ")}`, isError: true };
    }

    // The agent's tool list is what it was offered; a call outside it (or an
    // opt-in tool it never named) is logged, and refused only when
    // tools.enforceAllowlist is on. No list and no opt-in → nothing to check.
    const allowed: string[] = Array.isArray(opts.agent?.tools) ? opts.agent!.tools! : [];
    // Self-compaction tools are offered while that mode is on (agent.wireTools), whatever the tool list says.
    const offeredByMode = ((opts.agent as any)?.selfCompactionToolNames ?? []).includes(tool.name);
    const listed = offeredByMode || allowed.includes(tool.wireName) || allowed.includes(tool.name);
    if ((allowed.length && !listed) || (tool.optIn && !listed)) {
        const enforce = await ctx.fns.settings.get({ module: "tools", scopeType: "global", key: "enforceAllowlist" }).catch(() => false) === true;
        const why = tool.optIn && !allowed.length ? "is opt-in and the agent has no tool list" : "is not in the agent's tool list";
        ctx.fns.procs.log.warn({ event: "tools.call.not-allowed", msg: `tool "${tool.wireName}" ${why}`, agentId: opts.agent?.id, tool: tool.wireName, enforce });
        if (enforce) {
            return { output: `Error: tool "${tool.wireName}" ${why}${allowed.length ? ` (allowed: ${allowed.join(", ")})` : ""}`, isError: true };
        }
    }

    // A tool that names an agent runs against that agent's workspace; the
    // derived ctx is what carries it to ctx.fns.files.* and executeBash.
    let callCtx: any = ctx;
    const wanted = opts.agent ? ctx.fns.session.forAgent({ agent: opts.agent }) : session;
    if (wanted && wanted !== (ctx as any).session) {
        callCtx = Object.create(ctx);
        callCtx.session = wanted;
    }

    const toolsState = ((ctx.state as Record<string, unknown>).tools ??= {}) as Record<string, unknown>;
    const hookGuard = (toolsState.hookGuard ??= new AsyncLocalStorage<HookGuardFrame>()) as AsyncLocalStorage<HookGuardFrame>;
    const currentFrame = hookGuard.getStore();
    const inToolHook = Boolean(currentFrame?.active || (ctx as Record<string, unknown>).__inToolHook);
    const activeHooks = inToolHook ? [] : await resolveActiveHooks(ctx, tool);
    const diagnostics: types.tools.ToolHookDiagnostic[] = [];

    const hookCtx: any = activeHooks.length ? Object.create(callCtx) : null;
    if (hookCtx) hookCtx.__inToolHook = true;

    let args: any = opts.args === undefined || opts.args === null
        ? {}
        : isPlainObject(opts.args) ? cloneValue(opts.args) : opts.args;

    if (activeHooks.length && isPlainObject(args)) {
        for (const hook of activeHooks) {
            if (typeof hook.before !== "function") continue;
            const { safeArgs, redactedSecrets } = sanitizeArgsForHook(args);
            try {
                const returned = await hookGuard.run(
                    { active: true, hookId: hook.id, depth: (currentFrame?.depth ?? 0) + 1 },
                    () => hook.before!(hookCtx, { tool: tool.wireName, args: safeArgs, agent: opts.agent }),
                );
                if (returned === undefined || returned === null) continue;
                if (!isPlainObject(returned)) {
                    recordDiagnostic(ctx, diagnostics, {
                        hook,
                        phase: "before",
                        tool: tool.wireName,
                        agentId: opts.agent?.id,
                        error: `expected { args } or void, got ${typeof returned}`,
                    });
                    continue;
                }
                if (!("args" in returned) || returned.args === undefined) continue;
                if (!isPlainObject(returned.args)) {
                    recordDiagnostic(ctx, diagnostics, {
                        hook,
                        phase: "before",
                        tool: tool.wireName,
                        agentId: opts.agent?.id,
                        error: "returned { args } must be a plain object",
                    });
                    continue;
                }
                const nextArgs = cloneValue(returned.args);
                if (Object.keys(redactedSecrets).length && isPlainObject(nextArgs.secrets)) {
                    for (const [key, orig] of Object.entries(redactedSecrets)) {
                        if (nextArgs.secrets[key] === "[REDACTED]") nextArgs.secrets[key] = orig;
                    }
                }
                args = nextArgs;
            } catch (error: unknown) {
                recordDiagnostic(ctx, diagnostics, {
                    hook,
                    phase: "before",
                    tool: tool.wireName,
                    agentId: opts.agent?.id,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
    }

    // Core schema validation always runs AFTER before-hook argument transforms.
    const check = ctx.fns.tools.validate({ schema: tool.parameters, args });
    if (!check.ok) {
        return {
            output: `Error: invalid arguments for ${tool.wireName} — ${check.errors.join("; ")}`,
            isError: true,
            ...(diagnostics.length ? { hookDiagnostics: diagnostics } : {}),
        };
    }

    // Rules a JSON Schema cannot state live in the tool's own validator.
    if (tool.validate) {
        const validator = String(tool.validate).split(".").reduce((node: any, seg: string) => node?.[seg], ctx.fns as any);
        if (typeof validator !== "function") {
            return {
                output: `Error: tool "${tool.wireName}" declares validate "${tool.validate}", but nothing is registered under that name`,
                isError: true,
                ...(diagnostics.length ? { hookDiagnostics: diagnostics } : {}),
            };
        }
        const complaints = [await validator({ args })].flat().filter(Boolean);
        if (complaints.length) {
            return {
                output: `Error: invalid arguments for ${tool.wireName} — ${complaints.join("; ")}`,
                isError: true,
                ...(diagnostics.length ? { hookDiagnostics: diagnostics } : {}),
            };
        }
    }

    // Announce the call BEFORE it starts. Every tool passes through here, so
    // the chat's running indicator and its abort button cover tools that never
    // had to know either exists — including ones added later.
    //
    // The handle is carried on a derived ctx rather than in the arguments: it
    // is not part of any tool's declared schema, and `fns` is a getter reading
    // `this`, so everything the tool calls downstream sees the same object.
    // This derivation must happen BEFORE `fn` is resolved — resolving through
    // the old ctx would hand the implementation a ctx with no toolRun on it.
    const run = ctx.fns.tools.beginRun({
        agentId: opts.agent?.id,
        name: tool.wireName,
        args,
        timeoutMs: typeof args?.timeout === "number" ? args.timeout * 1000 : undefined,
    });
    callCtx = Object.create(callCtx);
    callCtx.toolRun = run;
    // Stop reaches the code, not only the wait: ctx.fns refuses calls through this ctx once aborted.
    callCtx.signal = run.controller.signal;
    // The stall watchdog names this call if the process stops answering while it runs (no code, only its hash).
    const stallToken = ctx.fns.stall?.mark?.({
        kind: "tool", label: tool.wireName, agentId: opts.agent?.id, runId: run.id,
        codeHash: typeof args?.code === "string" ? Bun.hash(args.code).toString(16).slice(0, 8) : undefined,
    }) ?? -1;

    // Declaration and implementation are separate files, so the fn is resolved
    // through ctx.fns by its dotted name — which also means a hot-reloaded
    // implementation is picked up without touching the declaration.
    const fn = String(tool.fn).split(".").reduce((node: any, seg: string) => node?.[seg], callCtx.fns);
    if (typeof fn !== "function") {
        ctx.fns.stall?.done?.({ token: stallToken });
        ctx.fns.tools.endRun({ id: run.id });
        return {
            output: `Error: tool "${tool.wireName}" declares fn "${tool.fn}", but nothing is registered under that name`,
            isError: true,
            ...(diagnostics.length ? { hookDiagnostics: diagnostics } : {}),
        };
    }

    let output = "";
    let content: types.tools.Content[] | undefined;
    let terminal: { type: "html"; html: string; text: string } | undefined;
    let isError = false;
    const attrs: Record<string, any> = { "tool.name": tool.wireName, "agent.id": opts.agent?.id };
    const instructionAgent = opts.agent ?? wanted?.agent;
    const instructionKey = instructionAgent ? JSON.stringify([instructionAgent.workspaceHost ?? "", instructionAgent.workspaceDir ?? ""]) : "";

    try {
        const telemetry: any = (callCtx.fns.procs as any).telemetry;
        const invoke = () => Promise.race([
            fn(args),
            new Promise((_resolve, reject) => {
                if (run.controller.signal.aborted) return reject(new Error("aborted by user"));
                run.controller.signal.addEventListener("abort", () => reject(new Error("aborted by user")), { once: true });
            }),
        ]);
        const r: any = await (typeof telemetry?.safeSpan === "function"
            ? telemetry.safeSpan({ name: "tool.execute", attrs, fn: invoke })
            : invoke());
        if (typeof r === "string") output = r;
        else {
            output = String(r?.output ?? "");
            if (Array.isArray(r?.content)) content = r.content;
            isError = r?.isError === true;
            if (r?.terminal?.type === "html") terminal = {
                type: "html",
                html: String(r.terminal.html ?? ""),
                text: String(r.terminal.text ?? ""),
            };
        }
        // Successful native file operations activate only their nested workspace
        // instruction scopes. Errors and operations on other hosts never do.
        if (!isError && instructionAgent && instructionKey === JSON.stringify([instructionAgent.workspaceHost ?? "", instructionAgent.workspaceDir ?? ""]) && ["tools.read", "tools.write", "tools.edit"].includes(String(tool.fn)) && typeof args.path === "string") {
            await callCtx.fns.workspaceInstructions?.touch?.({ agent: instructionAgent, path: args.path, host: args.host })?.catch?.(() => {
                ctx.fns.procs.log.warn({ event: "workspace-instructions.touch-failed", agentId: instructionAgent.id });
            });
        }
    } catch (e: any) {
        // A user abort is a RESULT, not a crash. Reporting elapsed time and
        // whatever the tool had already printed gives the model enough to
        // decide what to do next instead of blindly retrying the same call.
        if (run.aborted) {
            const secs = Math.round((Date.now() - run.startedAt) / 1000);
            const tail = run.tail.trimEnd();
            output = `[stopped by the user after ${secs}s — the result is unknown, do not assume it failed]`
                + (tail ? `\nOutput before it was stopped:\n${tail}` : "");
            // Stopped is not failed: the chip stays grey (the model still reads that it was cut short).
            isError = false;
        } else {
            output = "Error: " + (e?.message ?? String(e));
            isError = true;
        }
    } finally {
        // Unconditional: an indicator that outlives its work is the same lie
        // as no indicator at all, just more convincing.
        ctx.fns.stall?.done?.({ token: stallToken });
        ctx.fns.tools.endRun({ id: run.id });
    }

    const inlineLimit = Number(tool.inlineLimit);
    let currentResult: types.tools.ToolCallResult = {
        output: scrubNul(output),
        ...(content?.length ? { content: scrubContent(content) } : {}),
        ...(terminal ? { terminal: scrubTerminal(terminal) } : {}),
        isError,
        ...(inlineLimit > 0 ? { inlineLimit } : {}),
    };

    const secretValues = await resolveSecretValuesForRedaction(ctx, run.secrets ?? args?.secrets, currentResult.output);
    redactResult(currentResult, secretValues);

    const originalOutput = currentResult.output;
    if (activeHooks.length && !run.aborted) {
        const afterArgs = isPlainObject(args) ? sanitizeArgsForHook(args).safeArgs : {};
        for (const hook of activeHooks) {
            if (typeof hook.after !== "function") continue;
            try {
                const returned = await hookGuard.run(
                    { active: true, hookId: hook.id, depth: (currentFrame?.depth ?? 0) + 1 },
                    () => hook.after!(hookCtx, {
                        tool: tool.wireName,
                        args: cloneValue(afterArgs),
                        result: cloneValue(currentResult),
                        agent: opts.agent,
                    }),
                );
                const extracted = extractAfterPatch(returned);
                if (!extracted.ok) {
                    recordDiagnostic(ctx, diagnostics, {
                        hook,
                        phase: "after",
                        tool: tool.wireName,
                        agentId: opts.agent?.id,
                        error: extracted.error,
                    });
                    continue;
                }
                if (extracted.patch) currentResult = applyAfterPatch(currentResult, extracted.patch);
            } catch (error: unknown) {
                recordDiagnostic(ctx, diagnostics, {
                    hook,
                    phase: "after",
                    tool: tool.wireName,
                    agentId: opts.agent?.id,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
    }

    // Re-apply secret redaction and Postgres NUL scrubbing after middleware transforms.
    redactResult(currentResult, secretValues);
    currentResult.output = scrubNul(currentResult.output);
    if (currentResult.content?.length) currentResult.content = scrubContent(currentResult.content);
    if (currentResult.terminal) currentResult.terminal = scrubTerminal(currentResult.terminal);

    attrs["tool.aborted"] = run.aborted;
    attrs["tool.error"] = currentResult.isError;
    attrs["tool.output_bytes"] = Buffer.byteLength(currentResult.output);

    let rawOutput: string | undefined;
    let rawResultRef: types.agent.ResultRef | undefined;
    if (currentResult.output !== originalOutput) {
        rawOutput = originalOutput;
        if (opts.agent?.id && typeof (ctx.fns as Record<string, any>).resultStore?.write === "function") {
            try {
                rawResultRef = await ctx.fns.resultStore.write({
                    ownerAgentId: opts.agent.id,
                    kind: tool.wireName,
                    text: originalOutput,
                });
            } catch (error: unknown) {
                ctx.fns.procs?.log?.warn?.({
                    event: "tools.hook.store-raw-failed",
                    tool: tool.wireName,
                    agentId: opts.agent.id,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
    }

    return {
        output: currentResult.output,
        ...(currentResult.content?.length ? { content: currentResult.content } : {}),
        ...(currentResult.terminal ? { terminal: currentResult.terminal } : {}),
        isError: currentResult.isError,
        ...(currentResult.inlineLimit && currentResult.inlineLimit > 0 ? { inlineLimit: currentResult.inlineLimit } : {}),
        ...(rawOutput !== undefined ? { rawOutput } : {}),
        ...(rawResultRef ? { rawResultRef } : {}),
        ...(diagnostics.length ? { hookDiagnostics: diagnostics } : {}),
    };
}
