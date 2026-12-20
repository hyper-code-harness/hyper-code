import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { makeRequestCtx } from "../$main";

interface SettingsStub {
    enabled?: unknown;
    guardWrites?: unknown;
}

interface CheckEditCall {
    path: string;
    content: string;
    workspace?: string;
    runWingbox?: boolean;
}

async function setupGuardCtx(opts: {
    settings?: SettingsStub;
    blocking?: boolean;
    initialFile?: string;
    session?: Partial<Session>;
}) {
    const baseCtx = await mkTestCtx();
    const ctx = opts.session
        ? makeRequestCtx(baseCtx, { kind: "test", ...opts.session } as unknown as Session)
        : baseCtx;
    const written: Array<{ path: string; host?: string; content: string }> = [];
    const checkCalls: CheckEditCall[] = [];

    const fns = ctx.fns as unknown as {
        files: {
            read: (c: unknown, s: unknown, o: { path: string; host?: string }) => Promise<string>;
            write: (c: unknown, s: unknown, o: { path: string; host?: string; content: string }) => Promise<{ bytes: number }>;
        };
        settings: {
            get: (c: unknown, s: unknown, o: { module: string; scopeType: string; key: string }) => Promise<unknown>;
        };
        codeSafety?: {
            checkEdit: (c: unknown, s: unknown, o: CheckEditCall) => Promise<{
                ok: boolean;
                blocking: boolean;
                violations: Array<{
                    source: string;
                    rule: string;
                    severity: string;
                    blocking: boolean;
                    line: number;
                    message: string;
                }>;
            }>;
        };
    };

    fns.files.read = async () => opts.initialFile ?? "export const x = 1;\n";
    fns.files.write = async (_c, _s, o) => {
        written.push(o);
        return { bytes: o.content.length };
    };
    fns.settings.get = async (_c, _s, o) => {
        if (o.module !== "codeSafety") return undefined;
        if (o.key === "enabled") return opts.settings?.enabled;
        if (o.key === "guardWrites") return opts.settings?.guardWrites;
        return undefined;
    };
    fns.codeSafety = {
        checkEdit: async (_c, _s, o) => {
            checkCalls.push(o);
            if (opts.blocking) {
                return {
                    ok: false,
                    blocking: true,
                    violations: [
                        {
                            source: "syntax",
                            rule: "syntax-error",
                            severity: "error",
                            blocking: true,
                            line: 1,
                            message: "Unexpected end of file",
                        },
                    ],
                };
            }
            return { ok: true, blocking: false, violations: [] };
        },
    };

    return { ctx, written, checkCalls };
}

describe("tools.guardWrite pre-write safety hook", () => {
    test("blocks tools.write before touching disk when guardWrites is true and checkEdit blocks", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: true,
        });

        await expect(
            ctx.fns.tools.write({ path: "src/broken.ts", content: "export const x = (" }),
        ).rejects.toThrow(/Wingbox Write Guard blocked write to src\/broken\.ts/);

        expect(written).toHaveLength(0);
        expect(checkCalls).toHaveLength(1);
        expect(checkCalls[0]?.path).toBe("src/broken.ts");
        expect(checkCalls[0]?.content).toBe("export const x = (");
        expect(checkCalls[0]?.runWingbox).toBe(false);
    });

    test("allows tools.write when guardWrites is true and checkEdit passes", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: false,
        });

        const out = await ctx.fns.tools.write({ path: "src/ok.ts", content: "export const x = 1;\n" });
        expect(out).toContain("wrote src/ok.ts");
        expect(checkCalls).toHaveLength(1);
        expect(written).toHaveLength(1);
        expect(written[0]?.content).toBe("export const x = 1;\n");
    });

    test("skips checkEdit and writes normally when guardWrites is false", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: false },
            blocking: true,
        });

        const out = await ctx.fns.tools.write({ path: "src/skip.ts", content: "export const x = (" });
        expect(out).toContain("wrote src/skip.ts");
        expect(checkCalls).toHaveLength(0);
        expect(written).toHaveLength(1);
    });

    test("skips checkEdit when codeSafety.enabled is false", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: false, guardWrites: true },
            blocking: true,
        });

        const out = await ctx.fns.tools.write({ path: "src/disabled.ts", content: "export const x = 2;\n" });
        expect(out).toContain("wrote src/disabled.ts");
        expect(checkCalls).toHaveLength(0);
        expect(written).toHaveLength(1);
    });

    test("does not intercept remote SSH writes", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: true,
        });

        const out = await ctx.fns.tools.write({
            host: "remote-box",
            path: "src/remote.ts",
            content: "export const x = (",
        });
        expect(out).toContain("wrote remote-box:src/remote.ts");
        expect(checkCalls).toHaveLength(0);
        expect(written).toHaveLength(1);
        expect(written[0]?.host).toBe("remote-box");
    });

    test("blocks tools.edit (via files.applyEdits) before writing when candidate content fails checkEdit", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: true,
            initialFile: "export const x = 1;\n",
        });

        await expect(
            ctx.fns.tools.edit({
                path: "src/sample.ts",
                edits: [{ oldText: "1;", newText: "(" }],
            }),
        ).rejects.toThrow(/Wingbox Write Guard blocked write to src\/sample\.ts/);

        expect(written).toHaveLength(0);
        expect(checkCalls).toHaveLength(1);
        expect(checkCalls[0]?.content).toBe("export const x = (\n");
        expect(checkCalls[0]?.runWingbox).toBe(false);
    });

    test("guards files.applyEdits when host is explicitly 'local' and forwards resolved workspace dir", async () => {
        const localDir = "/tmp/hyper-local-ws";
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: true,
            initialFile: "export const x = 1;\n",
            session: { agent: { id: "ag-local", workspaceDir: localDir } as Session["agent"] },
        });

        await expect(
            ctx.fns.files.applyEdits({
                host: "local",
                path: "src/local.ts",
                ops: [{ kind: "literal_replace", old: "1;", replacement: "(" }],
            }),
        ).rejects.toThrow(/Wingbox Write Guard blocked write to src\/local\.ts/);

        expect(written).toHaveLength(0);
        expect(checkCalls).toHaveLength(1);
        expect(checkCalls[0]?.workspace).toBe(localDir);
        expect(checkCalls[0]?.content).toBe("export const x = (\n");

        const line1Hash = ctx.fns.files.lineHash({ line: 1, text: "export const x = 1;" });
        await expect(
            ctx.fns.files.applyEdits({
                host: "local",
                path: "src/local-anchored.ts",
                ops: [{ kind: "replace", start: `1${line1Hash}`, lines: ["export const x = ("] }],
            }),
        ).rejects.toThrow(/Wingbox Write Guard blocked write to src\/local-anchored\.ts/);

        expect(written).toHaveLength(0);
        expect(checkCalls).toHaveLength(2);
        expect(checkCalls[1]?.workspace).toBe(localDir);
    });

    test("skips guardWrite on files.applyEdits when agent workspace is remote SSH and opts.host is omitted", async () => {
        const { ctx, written, checkCalls } = await setupGuardCtx({
            settings: { enabled: true, guardWrites: true },
            blocking: true,
            initialFile: "export const x = 1;\n",
            session: {
                agent: {
                    id: "ag-remote",
                    workspaceHost: "remote-box",
                    workspaceDir: "/srv/remote-app",
                } as Session["agent"],
            },
        });

        const lit = await ctx.fns.files.applyEdits({
            path: "src/remote-lit.ts",
            ops: [{ kind: "literal_replace", old: "1;", replacement: "(" }],
        });
        expect(lit.content).toBe("export const x = (\n");
        expect(checkCalls).toHaveLength(0);
        expect(written).toHaveLength(1);

        const line1Hash = ctx.fns.files.lineHash({ line: 1, text: "export const x = 1;" });
        const anchored = await ctx.fns.files.applyEdits({
            path: "src/remote-anchored.ts",
            ops: [{ kind: "replace", start: `1${line1Hash}`, lines: ["export const x = ("] }],
        });
        expect(anchored.content).toBe("export const x = (\n");
        expect(checkCalls).toHaveLength(0);
        expect(written).toHaveLength(2);
    });
});
