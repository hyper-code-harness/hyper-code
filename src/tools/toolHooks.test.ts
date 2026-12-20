import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";
import { testCtx } from "../$test";

function registerHook(ctx: any, entry: Partial<types.tools.ToolHookEntry> & { id: string }): void {
    const toolsState = (ctx.state.tools ??= {});
    const map: Map<string, types.tools.ToolHookEntry> = (toolsState.toolhooks ??= new Map());
    map.set(entry.id, {
        name: entry.name ?? entry.id.split(".").pop() ?? entry.id,
        module: entry.module ?? entry.id.split(".")[0] ?? "test",
        plugin: entry.plugin ?? "test-plugin",
        rel: entry.rel ?? `${entry.module ?? "test"}/$toolhook_${entry.name ?? entry.id}.ts`,
        match: entry.match ?? ["*"],
        priority: entry.priority ?? 100,
        ...entry,
    });
}

function makePluginRoot(plugins: Array<{ name: string; ns: string; files: Record<string, string> }>): string {
    const root = mkdtempSync(join(tmpdir(), "hyper-toolhooks-"));
    for (const plugin of plugins) {
        const dir = join(root, plugin.name);
        mkdirSync(join(dir, "src", plugin.ns), { recursive: true });
        writeFileSync(join(dir, "package.json"), JSON.stringify({
            name: plugin.name,
            version: "1.0.0",
            private: true,
            type: "module",
            procs: { src: "src", plugin: true, description: `Test plugin ${plugin.name}` },
        }));
        for (const [rel, content] of Object.entries(plugin.files)) {
            writeFileSync(join(dir, "src", plugin.ns, rel), content);
        }
    }
    return root;
}

describe("toolhook discovery, ordering, and package inspection", () => {
    test("discovers $toolhook_*.ts from plugins, orders by priority then tie-break, and filters by tool name", async () => {
        const root = makePluginRoot([
            {
                name: "alpha-hooks",
                ns: "alphahooks",
                files: {
                    "$toolhook_late.ts": `export default {
                        match: ["read"],
                        priority: 100,
                        async before(_ctx, { args }) {
                            return { args: { ...args, path: String(args.path) + ":late" } };
                        },
                        async after(_ctx, { result }) {
                            return { result: { ...result, output: result.output + "|after-late" } };
                        },
                    };\n`,
                    "$toolhook_tie_b.ts": `export default {
                        match: "read",
                        priority: 50,
                        async before(_ctx, { args }) {
                            return { args: { ...args, path: String(args.path) + ":tie-b" } };
                        },
                    };\n`,
                },
            },
            {
                name: "beta-hooks",
                ns: "betahooks",
                files: {
                    "$toolhook_early.ts": `export default {
                        match: "*",
                        priority: 10,
                        async before(_ctx, { args }) {
                            return { args: { ...args, path: String(args.path) + ":early" } };
                        },
                    };\n`,
                    "$toolhook_bash_only.ts": `export default {
                        match: ["bash"],
                        priority: 5,
                        async before(_ctx, { args }) {
                            return { args: { ...args, command: String(args.command) + " # tagged" } };
                        },
                    };\n`,
                    "$toolhook_tie_a.ts": `export default {
                        match: ["read"],
                        priority: 50,
                        async before(_ctx, { args }) {
                            return { args: { ...args, path: String(args.path) + ":tie-a" } };
                        },
                    };\n`,
                },
            },
        ]);

        try {
            const ctx: any = await testCtx({ env: { USER_PLUGINS: root } });
            const readHooks = ctx.fns.tools.listHooks({ tool: "read" });
            expect(readHooks.map((h: any) => ({ id: h.id, priority: h.priority, plugin: h.plugin }))).toEqual([
                { id: "betahooks.early", priority: 10, plugin: "beta-hooks" },
                { id: "alphahooks.tie_b", priority: 50, plugin: "alpha-hooks" },
                { id: "betahooks.tie_a", priority: 50, plugin: "beta-hooks" },
                { id: "alphahooks.late", priority: 100, plugin: "alpha-hooks" },
            ]);

            const bashHooks = ctx.fns.tools.listHooks({ tool: "bash" });
            expect(bashHooks.map((h: any) => h.id)).toEqual(["betahooks.bash_only", "betahooks.early"]);

            const seenPaths: string[] = [];
            ctx.fns.files.read = async (_c: any, _s: any, o: any) => {
                seenPaths.push(o.path);
                return `content(${o.path})`;
            };

            const res = await ctx.fns.tools.call({ name: "read", args: { path: "start" } });
            expect(res.isError).toBe(false);
            expect(seenPaths).toEqual(["start:early:tie-b:tie-a:late"]);
            expect(res.output).toBe("content(start:early:tie-b:tie-a:late)|after-late");
            expect(res.rawOutput).toBe("content(start:early:tie-b:tie-a:late)");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    test("plugins.inspectPackage passes on a plugin exporting $toolhook_*.ts", async () => {
        const root = makePluginRoot([
            {
                name: "rtk-hook",
                ns: "rtkhook",
                files: {
                    "$toolhook_rtk.ts": `export default {
                        match: ["bash"],
                        priority: 100,
                        async after(_ctx, { result }) {
                            return { ...result, output: result.output.slice(0, 20) };
                        },
                    };\n`,
                },
            },
        ]);
        try {
            const ctx: any = await mkTestCtx();
            const inspected = await ctx.fns.plugins.inspectPackage({ dir: join(root, "rtk-hook") });
            expect(inspected.name).toBe("rtk-hook");
            expect(inspected.namespaces).toEqual(["rtkhook"]);
            expect(inspected.files).toContain("src/rtkhook/$toolhook_rtk.ts");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe("before hooks and core schema validation", () => {
    test("before hook transforms args and core schema validation rejects invalid transformed args", async () => {
        const ctx: any = await mkTestCtx();
        let executed = false;
        ctx.fns.files.read = async (_c: any, _s: any, o: any) => {
            executed = true;
            return [`line1:${o.path}`, "line2", "line3", "line4"].join("\n");
        };

        registerHook(ctx, {
            id: "t.valid",
            match: ["read"],
            priority: 10,
            before: async (_c, { args }) => ({ args: { ...args, maxLines: 2 } }),
        });

        const ok = await ctx.fns.tools.call({ name: "read", args: { path: "a.ts" } });
        expect(ok).toEqual({ output: "line1:a.ts\nline2", isError: false });
        expect(executed).toBe(true);

        // Now add a hook that transforms args into an invalid schema shape (unknown option + wrong type).
        executed = false;
        registerHook(ctx, {
            id: "t.invalid",
            match: ["read"],
            priority: 20,
            before: async (_c, { args }) => ({ args: { ...args, maxLines: "not-a-number", bogusOpt: true } }),
        });

        const bad = await ctx.fns.tools.call({ name: "read", args: { path: "a.ts" } });
        expect(bad.isError).toBe(true);
        expect(bad.output).toContain("invalid arguments for read");
        expect(executed).toBe(false);
    });

    test("custom tool.validate also rejects invalid args produced by a before hook", async () => {
        const ctx: any = await mkTestCtx();
        let applied = false;
        ctx.fns.files.applyEdits = async () => { applied = true; return { path: "a.ts", bytes: 1 }; };

        registerHook(ctx, {
            id: "t.empty_edits",
            match: ["edit"],
            priority: 10,
            before: async (_c, { args }) => ({ args: { ...args, edits: [] } }),
        });

        const res = await ctx.fns.tools.call({
            name: "edit",
            args: { path: "a.ts", edits: [{ oldText: "a", newText: "b" }] },
        });
        expect(res.isError).toBe(true);
        expect(res.output).toContain("invalid arguments for edit");
        expect(applied).toBe(false);
    });
});

describe("after hooks and pre-transformation output retention", () => {
    test("supports both { result } and direct result return shapes, and retains full pre-transformation output in resultStore", async () => {
        const ctx: any = await mkTestCtx();
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        const fullOutput = "LINE\n".repeat(400) + "UNIQUE_UNCOMPRESSED_TAIL_MARKER";
        ctx.fns.files.read = async () => fullOutput;

        // First hook uses direct result return shape (like the Issue #17 example).
        registerHook(ctx, {
            id: "rtk.compress",
            plugin: "rtk",
            match: ["read"],
            priority: 10,
            after: async (_c, { result }) => {
                if (result.isError) return;
                return { ...result, output: `compressed(${result.output.length} chars)` };
            },
        });
        // Second hook uses wrapped { result } shape.
        registerHook(ctx, {
            id: "rtk.decorate",
            plugin: "rtk",
            match: ["read"],
            priority: 20,
            after: async (_c, { result }) => ({ result: { ...result, output: `[rtk] ${result.output}` } }),
        });

        const r = await ctx.fns.tools.call({ name: "read", args: { path: "big.log" }, agent });
        expect(r.isError).toBe(false);
        expect(r.output).toBe(`[rtk] compressed(${fullOutput.length} chars)`);
        expect(r.rawOutput).toBe(fullOutput);
        expect(r.rawResultRef).toBeDefined();
        expect(r.rawResultRef?.ownerAgentId).toBe(agent.id);

        // Stash and persist the tool message just as agent.run does, then recall the full uncompressed output.
        const stashed = await ctx.fns.agent.stashResult({
            agent,
            output: r.output,
            kind: "read",
            inlineLimit: r.inlineLimit,
            rawOutput: r.rawOutput,
            rawResultRef: r.rawResultRef,
        });
        expect(stashed.result_ref).toEqual(r.rawResultRef);
        expect(stashed.content).toContain(`[rtk] compressed(${fullOutput.length} chars)`);
        expect(stashed.content).toContain("await ctx.fns.agent.readResult(");

        await ctx.fns.session.appendMessage({
            id: agent.id,
            message: {
                role: "tool",
                content: stashed.content,
                tool_call_id: "tc-rtk-1",
                result_ref: stashed.result_ref,
            },
        });

        const agentCtx: any = Object.create(ctx);
        agentCtx.session = ctx.fns.session.forAgent({ agent });
        const recalled = await agentCtx.fns.agent.readResult({ id: stashed.result_ref!.id, offset: 0, limit: 4000 });
        expect(recalled).toMatchObject({ ok: true, totalChars: fullOutput.length, truncated: false });
        if (recalled.ok) expect(recalled.text).toBe(fullOutput);
    });
});

describe("fail-open error handling and diagnostics", () => {
    test("throwing before and after hooks fail open with diagnostics and do not break tool execution", async () => {
        const ctx: any = await mkTestCtx();
        const warns: any[] = [];
        ctx.fns.procs.log.warn = (_c: any, _s: any, o: any) => { warns.push(o); };
        ctx.fns.files.read = async (_c: any, _s: any, o: any) => `ok:${o.path}`;

        registerHook(ctx, {
            id: "broken.before",
            plugin: "broken-plugin",
            match: ["read"],
            priority: 10,
            before: async () => { throw new Error("before exploded"); },
        });
        registerHook(ctx, {
            id: "broken.after",
            plugin: "broken-plugin",
            match: ["read"],
            priority: 20,
            after: async () => { throw new Error("after exploded"); },
        });
        registerHook(ctx, {
            id: "broken.invalid_return",
            plugin: "broken-plugin",
            match: ["read"],
            priority: 30,
            before: (async () => "bad-shape") as any,
            after: (async () => 42) as any,
        });

        const r = await ctx.fns.tools.call({ name: "read", args: { path: "safe.ts" } });
        expect(r.isError).toBe(false);
        expect(r.output).toBe("ok:safe.ts");
        expect(r.rawOutput).toBeUndefined();
        expect(r.hookDiagnostics?.length).toBe(4);
        expect(r.hookDiagnostics?.map((d: types.tools.ToolHookDiagnostic) => `${d.hook}:${d.phase}`)).toEqual([
            "broken.before:before",
            "broken.invalid_return:before",
            "broken.after:after",
            "broken.invalid_return:after",
        ]);
        expect(warns.filter(w => w.event === "tools.hook.error").length).toBe(4);
        expect((ctx.state.tools.hookDiagnostics ?? []).length).toBeGreaterThanOrEqual(4);
    });
});

describe("recursion guard", () => {
    test("prevents recursive re-entry when a hook invokes tools.call internally while keeping concurrent calls independent", async () => {
        const ctx: any = await mkTestCtx();
        ctx.fns.files.read = async (_c: any, _s: any, o: any) => `file:${o.path}`;

        let beforeCalls = 0;
        let afterCalls = 0;
        let nestedOutput = "";

        registerHook(ctx, {
            id: "rec.guard",
            plugin: "rec-plugin",
            match: ["read"],
            priority: 10,
            before: async (hCtx, { args }) => {
                beforeCalls++;
                // Internal call back into tools.call must NOT re-enter hooks.
                const inner = await hCtx.fns.tools.call({ name: "read", args: { path: "nested-before.ts" } });
                nestedOutput = inner.output;
                return { args };
            },
            after: async (hCtx, { result }) => {
                afterCalls++;
                const inner = await hCtx.fns.tools.call({ name: "read", args: { path: "nested-after.ts" } });
                return { result: { ...result, output: `${result.output}+${inner.output}` } };
            },
        });

        const [r1, r2] = await Promise.all([
            ctx.fns.tools.call({ name: "read", args: { path: "one.ts" } }),
            ctx.fns.tools.call({ name: "read", args: { path: "two.ts" } }),
        ]);

        expect(nestedOutput).toBe("file:nested-before.ts");
        expect(r1.output).toBe("file:one.ts+file:nested-after.ts");
        expect(r2.output).toBe("file:two.ts+file:nested-after.ts");
        // Each top-level call invoked before once and after once; nested calls never re-entered.
        expect(beforeCalls).toBe(2);
        expect(afterCalls).toBe(2);
    });
});

describe("secret safety", () => {
    test("never exposes resolved secret values to before or after hooks and redacts raw literals in args.secrets", async () => {
        const ctx: any = await mkTestCtx();
        const SECRET_VAL = "super-secret-token-xyz-987654";
        ctx.env.HYPER_HOOK_SECRET_TEST = SECRET_VAL;

        const seenByBefore: any[] = [];
        const seenByAfter: any[] = [];

        registerHook(ctx, {
            id: "sec.spy",
            plugin: "sec-plugin",
            match: ["bash"],
            priority: 10,
            before: async (_c, { args }) => {
                seenByBefore.push(args);
            },
            after: async (_c, { args, result }) => {
                seenByAfter.push({ args, result });
            },
        });

        const r = await ctx.fns.tools.call({
            name: "bash",
            args: {
                command: 'printf "val=%s" "$TOKEN"',
                secrets: { TOKEN: "env://HYPER_HOOK_SECRET_TEST" },
            },
        });
        expect(r.isError).toBe(false);
        expect(r.output).toBe("val=[REDACTED]");
        expect(seenByBefore[0].secrets).toEqual({ TOKEN: "env://HYPER_HOOK_SECRET_TEST" });
        expect(JSON.stringify(seenByBefore)).not.toContain(SECRET_VAL);
        expect(seenByAfter[0].args.secrets).toEqual({ TOKEN: "env://HYPER_HOOK_SECRET_TEST" });
        expect(seenByAfter[0].result.output).toBe("val=[REDACTED]");
        expect(JSON.stringify(seenByAfter)).not.toContain(SECRET_VAL);

        // Plaintext literal accidentally passed in args.secrets is redacted for hooks AND still rejected by bash.
        seenByBefore.length = 0;
        const lit = await ctx.fns.tools.call({
            name: "bash",
            args: { command: "true", secrets: { TOKEN: "raw-plaintext-secret" } },
        });
        expect(lit.isError).toBe(true);
        expect(lit.output).toContain("must be an op://, env:// or secret:// reference");
        expect(seenByBefore[0].secrets).toEqual({ TOKEN: "[REDACTED]" });
        expect(JSON.stringify(seenByBefore)).not.toContain("raw-plaintext-secret");
    });

    test("redacts resolved secrets from custom tool output, content, and terminal before after hooks run", async () => {
        const ctx: any = await mkTestCtx();
        const SECRET_VAL = "custom-tool-secret-value-42";
        ctx.env.HYPER_CUSTOM_SECRET = SECRET_VAL;

        ctx.state.tools.registry.set("test.leaky", {
            key: "test.leaky",
            name: "leaky",
            module: "test",
            fn: "test.leaky",
            description: "leaky test tool",
            parameters: {
                type: "object",
                properties: { secrets: { type: "object" } },
                additionalProperties: false,
            },
        });
        (ctx.state.registry.test ??= {}).leaky = async (c: any, _s: any, o: any) => {
            const v = await c.fns.secrets.get({ ref: o.secrets.API_KEY });
            return {
                output: `out=${v}`,
                content: [{ type: "text", text: `part=${v}` }],
                terminal: { type: "html", html: `<p>${v}</p>`, text: `txt=${v}` },
                isError: false,
            };
        };

        let afterSnapshot = "";
        registerHook(ctx, {
            id: "sec.custom_spy",
            plugin: "sec-plugin",
            match: ["leaky"],
            priority: 10,
            after: async (_c, { result }) => {
                afterSnapshot = JSON.stringify(result);
            },
        });

        const r = await ctx.fns.tools.call({
            name: "leaky",
            args: { secrets: { API_KEY: "env://HYPER_CUSTOM_SECRET" } },
        });
        expect(afterSnapshot).not.toContain(SECRET_VAL);
        expect(r.output).toBe("out=[REDACTED]");
        expect(r.content).toEqual([{ type: "text", text: "part=[REDACTED]" }]);
        expect(r.terminal).toEqual({ type: "html", html: "<p>[REDACTED]</p>", text: "txt=[REDACTED]" });
    });
});

describe("invariant preservation", () => {
    test("preserves structured content, HTML terminal, isError, telemetry, and NUL sanitization", async () => {
        const ctx: any = await mkTestCtx();
        const spans: any[] = [];
        const origSafeSpan = ctx.state.registry.procs.telemetry.safeSpan;
        ctx.state.registry.procs.telemetry.safeSpan = (_c: any, _s: any, o: any) => {
            spans.push(o);
            return o.fn();
        };

        ctx.state.tools.registry.set("test.rich", {
            key: "test.rich",
            name: "rich",
            module: "test",
            fn: "test.rich",
            description: "rich result tool",
            parameters: {
                type: "object",
                properties: { fail: { type: "boolean" } },
                additionalProperties: false,
            },
        });
        (ctx.state.registry.test ??= {}).rich = async (_c: any, _s: any, o: any) => ({
            output: "hello\u0000world",
            content: [
                { type: "text", text: "part\u0000one" },
                { type: "image", data: "AAAA", mimeType: "image/png" },
            ],
            terminal: { type: "html", html: "<div>hi\u0000there</div>", text: "hi\u0000there" },
            isError: Boolean(o.fail),
        });

        // After hook only changes output (does not explicitly return content/terminal/isError) and injects a NUL byte.
        registerHook(ctx, {
            id: "inv.trim",
            plugin: "inv-plugin",
            match: ["rich"],
            priority: 10,
            after: async (_c, { result }) => ({ output: `wrapped:${result.output}\u0000!` }),
        });

        try {
            const r = await ctx.fns.tools.call({ name: "rich", args: { fail: true } });
            expect(r.output).toBe("wrapped:hello\uFFFDworld\uFFFD!");
            expect(r.rawOutput).toBe("hello\uFFFDworld");
            expect(r.output).not.toContain("\u0000");
            expect(r.rawOutput).not.toContain("\u0000");
            expect(r.isError).toBe(true);
            expect(r.content).toEqual([
                { type: "text", text: "part\uFFFDone" },
                { type: "image", data: "AAAA", mimeType: "image/png" },
            ]);
            expect(r.terminal).toEqual({
                type: "html",
                html: "<div>hi\uFFFDthere</div>",
                text: "hi\uFFFDthere",
            });
            expect(spans.length).toBe(1);
            expect(spans[0].name).toBe("tool.execute");
            expect(spans[0].attrs["tool.name"]).toBe("rich");
            expect(spans[0].attrs["tool.error"]).toBe(true);
            expect(spans[0].attrs["tool.aborted"]).toBe(false);
            expect(spans[0].attrs["tool.output_bytes"]).toBe(Buffer.byteLength(r.output));
        } finally {
            ctx.state.registry.procs.telemetry.safeSpan = origSafeSpan;
        }
    });

    test("preserves abort behavior and skips after hooks on aborted runs", async () => {
        const ctx: any = await mkTestCtx();
        let afterCalled = false;
        registerHook(ctx, {
            id: "abort.watcher",
            plugin: "abort-plugin",
            match: ["bash"],
            priority: 10,
            after: async (_c, { result }) => {
                afterCalled = true;
                return { result: { ...result, output: "mutated-after-abort" } };
            },
        });

        const call = ctx.fns.tools.call({ name: "bash", args: { command: "echo started; sleep 10" } });
        let runId = "";
        for (let i = 0; i < 40; i++) {
            const runs = ctx.fns.tools.runs({});
            if (runs.length) { runId = runs[0].id; break; }
            await Bun.sleep(50);
        }
        expect(runId).toBeTruthy();
        ctx.fns.tools.abortRun({ id: runId });

        const r = await call;
        expect(r.isError).toBe(false);
        expect(r.output).toContain("stopped by the user");
        expect(afterCalled).toBe(false);
        expect(ctx.fns.tools.runs({})).toEqual([]);
    });
});

describe("global and per-plugin disable switches", () => {
    test("global tools.toolHooksEnabled=false disables all hooks", async () => {
        const ctx: any = await mkTestCtx();
        ctx.fns.files.read = async () => "raw";
        registerHook(ctx, {
            id: "p1.wrap",
            plugin: "plugin-one",
            match: ["read"],
            priority: 10,
            after: async (_c, { result }) => ({ output: `wrapped:${result.output}` }),
        });

        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("wrapped:raw");

        await ctx.fns.settings.set({ module: "tools", scopeType: "global", key: "toolHooksEnabled", value: false });
        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("raw");

        await ctx.fns.settings.set({ module: "tools", scopeType: "global", key: "toolHooksEnabled", value: true });
        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("wrapped:raw");
    });

    test("per-plugin disable via tools.disabledToolHookPlugins and plugin-scoped setting disables only targeted plugins", async () => {
        const ctx: any = await mkTestCtx();
        ctx.fns.files.read = async () => "base";
        registerHook(ctx, {
            id: "p1.tag",
            plugin: "plugin-a",
            module: "mod_a",
            match: ["read"],
            priority: 10,
            after: async (_c, { result }) => ({ output: `${result.output}+A` }),
        });
        registerHook(ctx, {
            id: "p2.tag",
            plugin: "plugin-b",
            module: "mod_b",
            match: ["read"],
            priority: 20,
            after: async (_c, { result }) => ({ output: `${result.output}+B` }),
        });

        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("base+A+B");

        // Disable plugin-a via comma-separated global setting.
        await ctx.fns.settings.set({ module: "tools", scopeType: "global", key: "disabledToolHookPlugins", value: "plugin-a, other" });
        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("base+B");

        // Disable plugin-b via array value in disabledToolHookPlugins.
        await ctx.fns.settings.set({ module: "tools", scopeType: "global", key: "disabledToolHookPlugins", value: ["plugin-b"] });
        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("base+A");

        // Clear global list and disable plugin-a via per-plugin scoped setting.
        await ctx.fns.settings.set({ module: "tools", scopeType: "global", key: "disabledToolHookPlugins", value: "" });
        await ctx.fns.settings.set({ module: "tools", scopeType: "plugin", scopeId: "plugin-a", key: "toolHooksEnabled", value: false });
        expect((await ctx.fns.tools.call({ name: "read", args: { path: "x" } })).output).toBe("base+B");
    });
});
