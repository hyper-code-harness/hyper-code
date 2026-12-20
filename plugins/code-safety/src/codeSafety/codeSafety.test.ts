import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import resolveBin from "./resolveBin";
import status from "./status";
import gate from "./gate";
import startGate from "./startGate";
import cancelGate from "./cancelGate";
import impact from "./impact";
import checkEdit from "./checkEdit";
import createIssue from "./createIssue";
import investigate from "./investigate";
import toggleGuard from "./toggleGuard";
import buildMap from "./buildMap";
import suggestTargets from "./suggestTargets";
import validateWorkspace from "./validateWorkspace";
import promptAugment from "./$hook_agent.promptAugment";
import settingEnabled from "./$setting_enabled";
import settingGuardWrites from "./$setting_guardWrites";
import settingWingboxBin from "./$setting_wingboxBin";
import settingFailOn from "./$setting_failOn";
import settingDispatchRoots from "./$setting_dispatchRoots";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function makeFakeWingboxScript(dir: string, name: string, scriptBody: string): string {
    const scriptPath = join(dir, name);
    writeFileSync(scriptPath, `#!/bin/sh\n${scriptBody}\n`, "utf8");
    chmodSync(scriptPath, 0o755);
    return scriptPath;
}

type MockSettings = Record<string, unknown>;

function makeCtx(opts?: {
    root?: string;
    env?: Record<string, string | undefined>;
    settings?: MockSettings;
    resolveBinResult?: {
        available: boolean;
        cmd: string[];
        display: string | null;
        source: "setting" | "path" | "venv" | "none";
        version: string | null;
        error?: string;
    };
    codeRules?: (o: { text: string; rel: string }) => Array<{ line: number; rule: string; severity: "error" | "warn"; detail: string }>;
    issues?: {
        list?: (o: { category?: string; q?: string; limit?: number }) => Promise<Array<{ id?: number | string; key?: string; title?: string }>>;
        create?: (o: { title: string; body?: string; priority?: number; labels?: string[] }) => Promise<{ id?: number | string; key?: string; title?: string }>;
    };
    agent?: {
        start?: (o: { model: string; title?: string; workspaceDir?: string }) => Promise<{ id: string }>;
        deliver?: (o: { to: string; type: string; text: string; key?: string; source?: string; event?: Record<string, unknown>; wake?: string }) => Promise<{ delivered: boolean; duplicate?: boolean }>;
        getLive?: (o: { id: string; touch?: boolean }) => Promise<{ workspaceDir?: string; workspaceHost?: string } | null>;
    };
    dbSelect?: (o: { sql: string; params: unknown[] }) => Promise<Array<{ value?: unknown }>>;
}): Context {
    const state: Record<string, unknown> = {
        registry: {},
        ...(opts?.root ? { root: opts.root } : {}),
    };
    const ctxObj: Record<string, unknown> = {
        env: opts?.env ?? {},
        state,
        session: null,
        fns: {},
    };
    const ctx = ctxObj as unknown as Context;

    const settingsValues: MockSettings = { ...(opts?.settings ?? {}) };
    ctxObj.fns = {
        settings: {
            get: async (req: { module: string; scopeType: string; key: string }) => {
                if (req.module === "codeSafety" && req.key in settingsValues) {
                    return settingsValues[req.key];
                }
                return undefined;
            },
            set: async (req: { module: string; scopeType: string; key: string; value: unknown }) => {
                if (req.module === "codeSafety") {
                    settingsValues[req.key] = req.value;
                }
                return { ok: true };
            },
            modelDefault: async () => "claude-code:claude-opus-5",
        },
        procs: {
            project: {
                projectRoot: () => opts?.root ?? process.cwd(),
            },
            ...(opts?.dbSelect ? { db: { select: opts.dbSelect } } : {}),
        },
        ...(opts?.codeRules ? { code: { rules: opts.codeRules } } : {}),
        ...(opts?.issues ? { issues: opts.issues } : {}),
        ...(opts?.agent ? { agent: opts.agent } : {}),
        codeSafety: {
            resolveBin: async (o?: { bin?: string; fallbackPython?: string | null }) =>
                opts?.resolveBinResult ? opts.resolveBinResult : resolveBin(ctx, null, o),
            status: async (o?: { workspace?: string }) => status(ctx, null, o),
            gate: async (o?: Record<string, unknown>) => gate(ctx, null, o as Parameters<typeof gate>[2]),
            startGate: async (o?: Record<string, unknown>) => startGate(ctx, null, o as Parameters<typeof startGate>[2]),
            cancelGate: async (o?: { workspace?: string }) => cancelGate(ctx, null, o),
            impact: async (o: Parameters<typeof impact>[2]) => impact(ctx, null, o),
            checkEdit: async (o: Parameters<typeof checkEdit>[2]) => checkEdit(ctx, null, o),
            createIssue: async (o: Parameters<typeof createIssue>[2]) => createIssue(ctx, null, o),
            investigate: async (o: Parameters<typeof investigate>[2]) => investigate(ctx, null, o),
            toggleGuard: async (o?: Parameters<typeof toggleGuard>[2]) => toggleGuard(ctx, null, o),
            buildMap: async (o?: Parameters<typeof buildMap>[2]) => buildMap(ctx, null, o),
            suggestTargets: async (o?: Parameters<typeof suggestTargets>[2]) => suggestTargets(ctx, null, o),
        },
    };
    return ctx;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
});

describe("settings declarations", () => {
    test("declares expected defaults and enum options", () => {
        expect(settingEnabled.type).toBe("boolean");
        expect(settingEnabled.default).toBe(true);
        expect(settingGuardWrites.type).toBe("boolean");
        expect(settingGuardWrites.default).toBe(false);
        expect(settingWingboxBin.type).toBe("string");
        expect(settingWingboxBin.default).toBe("");
        expect(settingFailOn.type).toBe("enum");
        expect(settingFailOn.default).toBe("error");
        expect(settingFailOn.options).toEqual(["error", "warning"]);
        expect(settingDispatchRoots.type).toBe("string");
        expect(settingDispatchRoots.default).toBe("ctx.fns");
        // Hyper renders setting descriptions as plain text, never raw markdown backticks.
        for (const decl of [settingEnabled, settingGuardWrites, settingWingboxBin, settingFailOn, settingDispatchRoots]) {
            expect(decl.description).not.toContain("`");
        }
    });
});

describe("resolveBin", () => {
    test("resolves explicitly configured setting binary and parses version", async () => {
        const binDir = makeTempDir("cs-bin-");
        const fakeBin = makeFakeWingboxScript(binDir, "wingbox", 'echo "wingbox 0.26.1"');
        const ctx = makeCtx({ settings: { wingboxBin: fakeBin } });

        const res = await resolveBin(ctx, null, { fallbackPython: null });
        expect(res.available).toBe(true);
        expect(res.source).toBe("setting");
        expect(res.cmd).toEqual([fakeBin]);
        expect(res.version).toBe("0.26.1");
    });

    test("returns unavailable when explicit setting points to missing binary", async () => {
        const ctx = makeCtx({ settings: { wingboxBin: "/nonexistent/path/wingbox-missing" } });
        const res = await resolveBin(ctx, null, { fallbackPython: null });
        expect(res.available).toBe(false);
        expect(res.source).toBe("setting");
        expect(res.error).toBeTruthy();
    });

    test("auto-detects wingbox on PATH", async () => {
        const binDir = makeTempDir("cs-path-");
        const fakeBin = makeFakeWingboxScript(binDir, "wingbox", 'echo "wingbox 0.26.9"');
        const ctx = makeCtx({ env: { PATH: binDir } });

        const res = await resolveBin(ctx, null, { fallbackPython: null });
        expect(res.available).toBe(true);
        expect(res.source).toBe("path");
        expect(res.cmd).toEqual([fakeBin]);
        expect(res.version).toBe("0.26.9");
    });

    test("falls back to venv python -m wingbox when PATH has no wingbox", async () => {
        const binDir = makeTempDir("cs-venv-");
        const fakePython = makeFakeWingboxScript(
            binDir,
            "python",
            'if [ "$1" = "-m" ] && [ "$2" = "wingbox" ] && [ "$3" = "--version" ]; then echo "wingbox 0.25.0"; exit 0; fi; exit 1',
        );
        const ctx = makeCtx({ env: { PATH: "" } });

        const res = await resolveBin(ctx, null, { fallbackPython: fakePython });
        expect(res.available).toBe(true);
        expect(res.source).toBe("venv");
        expect(res.cmd).toEqual([fakePython, "-m", "wingbox"]);
        expect(res.version).toBe("0.25.0");
    });

    test("falls back to VIRTUAL_ENV/bin/python when PATH has no wingbox", async () => {
        const venvDir = makeTempDir("cs-venv-env-");
        const binDir = join(venvDir, "bin");
        mkdirSync(binDir, { recursive: true });
        const fakePython = makeFakeWingboxScript(
            binDir,
            "python",
            'if [ "$1" = "-m" ] && [ "$2" = "wingbox" ] && [ "$3" = "--version" ]; then echo "wingbox 0.27.0"; exit 0; fi; exit 1',
        );
        const ctx = makeCtx({ env: { PATH: "", VIRTUAL_ENV: venvDir } });

        const res = await resolveBin(ctx, null, {});
        expect(res.available).toBe(true);
        expect(res.source).toBe("venv");
        expect(res.cmd).toEqual([fakePython, "-m", "wingbox"]);
        expect(res.version).toBe("0.27.0");
    });

    test("returns unavailable cleanly when neither PATH nor fallback exists", async () => {
        const ctx = makeCtx({ env: { PATH: "" } });
        const res = await resolveBin(ctx, null, {});
        expect(res.available).toBe(false);
        expect(res.source).toBe("none");
        expect(res.cmd).toEqual([]);
        expect(res.display).toBeNull();
        expect(res.error).toContain("codeSafety.wingboxBin");
        expect(res.error).toContain("https://wingbox.dev");
    });
});

describe("status", () => {
    test("reports workspace config/graph presence, settings, and cached lastGate", async () => {
        const ws = makeTempDir("cs-ws-");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(join(ws, ".wingbox", "config.yaml"), "dispatch_roots:\n  - ctx.fns\n", "utf8");
        writeFileSync(join(ws, ".wingbox", "index.sexp"), "(graph)\n", "utf8");

        const ctx = makeCtx({
            root: ws,
            settings: { enabled: true, failOn: "warning", dispatchRoots: "ctx.fns, this.services" },
            resolveBinResult: {
                available: true,
                cmd: ["/usr/local/bin/wingbox"],
                display: "/usr/local/bin/wingbox",
                source: "path",
                version: "0.26.1",
            },
        });
        ctx.state.codeSafety = {
            lastGate: {
                ok: true,
                status: "pass",
                workspace: ws,
                ranAt: "2026-12-20T12:00:00.000Z",
                elapsedMs: 42,
                failOn: "warning",
                base: null,
                checksRun: ["arch"],
                checkedFiles: 3,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: { arch: 0 },
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: 0,
            },
        };

        const res = await status(ctx, null, {});
        expect(res.enabled).toBe(true);
        expect(res.available).toBe(true);
        expect(res.version).toBe("0.26.1");
        expect(res.workspace).toBe(ws);
        expect(res.hasConfig).toBe(true);
        expect(res.hasGraph).toBe(true);
        expect(res.failOn).toBe("warning");
        expect(res.dispatchRoots).toEqual(["ctx.fns", "this.services"]);
        expect(res.lastGate?.status).toBe("pass");
        expect(res.error).toBeUndefined();
    });

    test("notes missing graph without crashing", async () => {
        const ws = makeTempDir("cs-nograph-");
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: ["/usr/local/bin/wingbox"],
                display: "/usr/local/bin/wingbox",
                source: "path",
                version: "0.26.1",
            },
        });

        const res = await status(ctx, null, {});
        expect(res.available).toBe(true);
        expect(res.hasConfig).toBe(false);
        expect(res.hasGraph).toBe(false);
        expect(res.error).toContain("wingbox build");
    });
});

describe("gate", () => {
    test("parses Wingbox JSON with leading warning line, includes quality/dead, and caches lastGate", async () => {
        const dir = makeTempDir("cs-gate-");
        const ws = join(dir, "ws");
        mkdirSync(ws, { recursive: true });
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `case "$1" in
  gate)
    echo '(warning positions-unavailable "stale" :rerun "wingbox build")'
    cat <<'JSON'
{"status":"warn","root":"${ws}","diff_ref":null,"checked_files":["src/a.ts"],"checks_run":["arch","security","quality"],"metrics":{"findings_by_family":{"arch":0,"security":0,"quality":1},"elapsed_ms":123.4},"findings":[{"rule_id":"COMP002","family":"quality","severity":"warning","file":"src/a.ts","line":14,"end_line":40,"symbol":"heavy","message":"High complexity","hint":"Split helper"}]}
JSON
    exit 0
    ;;
  quality)
    echo '{"summary":{"checked_files":1,"complexity_hotspots":2,"duplicate_blocks":1,"dead_symbols":0}}'
    exit 0
    ;;
  dead)
    echo '{"summary":{"dead_count":3}}'
    exit 0
    ;;
esac`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const res = await gate(ctx, null, { includeQuality: true, includeDead: true });
        expect(res.ok).toBe(true);
        expect(res.status).toBe("warn");
        expect(res.checkedFiles).toBe(1);
        expect(res.counts).toEqual({ total: 1, error: 0, warning: 1, info: 0 });
        expect(res.findings[0]?.ruleId).toBe("COMP002");
        expect(res.findings[0]?.line).toBe(14);
        expect(res.quality).toEqual({ complexityHotspots: 2, duplicateBlocks: 1, deadSymbols: 0 });
        expect(res.deadCount).toBe(3);
        expect((ctx.state.codeSafety as types.codeSafety.State).lastGate?.status).toBe("warn");
    });

    test("marks gate as failed when failOn is warning and a warning finding exists", async () => {
        const dir = makeTempDir("cs-gate-fail-");
        const ws = join(dir, "ws");
        mkdirSync(ws, { recursive: true });
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `cat <<'JSON'
{"status":"fail","checked_files":["src/a.ts"],"checks_run":["security"],"metrics":{"findings_by_family":{"security":1},"elapsed_ms":10},"findings":[{"rule_id":"SEC001","family":"security","severity":"warning","file":"src/a.ts","line":5,"message":"Risky pattern"}]}
JSON
exit 1`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const res = await gate(ctx, null, { failOn: "warning" });
        expect(res.ok).toBe(false);
        expect(res.status).toBe("fail");
        expect(res.exitCode).toBe(1);
        expect(res.counts.warning).toBe(1);
    });

    test("handles missing binary gracefully without throwing", async () => {
        const ws = makeTempDir("cs-gate-nobin-");
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: false,
                cmd: [],
                display: null,
                source: "none",
                version: null,
                error: "Wingbox not installed",
            },
        });

        const res = await gate(ctx, null, {});
        expect(res.ok).toBe(false);
        expect(res.status).toBe("unavailable");
        expect(res.exitCode).toBeNull();
        expect(res.error).toContain("Wingbox not installed");
        expect((ctx.state.codeSafety as types.codeSafety.State).lastGate?.status).toBe("unavailable");
    });

    test("handles missing graph exit code 3 gracefully", async () => {
        const dir = makeTempDir("cs-gate-nograph-");
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo '{"status":"fail","findings":[],"error":"missing code graph .wingbox/index.sexp"}'
exit 3`,
        );
        const ctx = makeCtx({
            root: dir,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const res = await gate(ctx, null, {});
        expect(res.ok).toBe(false);
        expect(res.status).toBe("unavailable");
        expect(res.exitCode).toBe(3);
        expect(res.error).toContain("missing code graph");
    });

    test("accepts comma-separated checks string and defaults to --diff HEAD in git repos unless fullRepo is true", async () => {
        const dir = makeTempDir("cs-gate-args-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".git"), { recursive: true });
        const argsLog = join(dir, "args.txt");
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `printf '%s\\n' "$*" > "${argsLog}"
echo '{"status":"pass","checked_files":[],"checks_run":["arch","security"],"metrics":{"findings_by_family":{"arch":0,"security":0},"elapsed_ms":5},"findings":[]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const diffRes = await gate(ctx, null, { checks: "arch, security" });
        expect(diffRes.ok).toBe(true);
        expect(diffRes.base).toBe("HEAD");
        const diffArgs = await Bun.file(argsLog).text();
        expect(diffArgs).toContain("--diff HEAD");
        expect(diffArgs).toContain("--checks arch,security");

        const fullRes = await gate(ctx, null, { fullRepo: true });
        expect(fullRes.ok).toBe(true);
        expect(fullRes.base).toBeNull();
        const fullArgs = await Bun.file(argsLog).text();
        expect(fullArgs).not.toContain("--diff");
        expect(fullArgs).not.toContain("--no-refresh");

        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(join(ws, ".wingbox", "index.sexp"), "(graph)\n", "utf8");
        const indexedFullRes = await gate(ctx, null, { fullRepo: true });
        expect(indexedFullRes.ok).toBe(true);
        const indexedFullArgs = await Bun.file(argsLog).text();
        expect(indexedFullArgs).toContain("--no-refresh");
        expect(indexedFullArgs).not.toContain("--diff");

        const forcedRefreshRes = await gate(ctx, null, { fullRepo: true, noRefresh: false });
        expect(forcedRefreshRes.ok).toBe(true);
        const forcedRefreshArgs = await Bun.file(argsLog).text();
        expect(forcedRefreshArgs).not.toContain("--no-refresh");
    });

    test("clears runningByWorkspace on timeout even when subprocess ignores SIGTERM", async () => {
        const dir = makeTempDir("cs-timeout-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `trap '' TERM
sleep 5`,
        );
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const startedAt = Date.now();
        const res = await gate(ctx, null, { workspace: ws, timeoutMs: 200 });
        const elapsed = Date.now() - startedAt;

        expect(res.ok).toBe(false);
        expect(res.status).toBe("unavailable");
        expect(res.error).toContain("timed out");
        expect(elapsed).toBeLessThan(2_500);
        const st = ctx.state.codeSafety as types.codeSafety.State | undefined;
        expect(st?.runningByWorkspace?.[ws]).toBeUndefined();
    });

    test("cancelGate aborts an in-flight scan immediately and preserves prior workspace result", async () => {
        const dir = makeTempDir("cs-cancel-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            "sleep 5",
        );
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });
        const priorGate: types.codeSafety.GateResult = {
            ok: true,
            status: "pass",
            workspace: ws,
            ranAt: "2026-12-20T12:00:00.000Z",
            elapsedMs: 120,
            failOn: "error",
            base: "HEAD",
            checksRun: ["arch"],
            checkedFiles: 2,
            counts: { total: 0, error: 0, warning: 0, info: 0 },
            findingsByFamily: {},
            findings: [],
            quality: null,
            deadCount: null,
            exitCode: 0,
        };
        ctx.state.codeSafety = { lastGate: priorGate, byWorkspace: { [ws]: priorGate } };

        const gatePromise = gate(ctx, null, { workspace: ws, fullRepo: true, timeoutMs: 5_000 });
        await new Promise((r) => setTimeout(r, 80));
        const stBefore = ctx.state.codeSafety as types.codeSafety.State;
        expect(stBefore.runningByWorkspace?.[ws]).toBeDefined();

        const startedCancel = Date.now();
        const cancelRes = await cancelGate(ctx, null, { workspace: ws });
        const gateRes = await gatePromise;

        expect(cancelRes.cancelled).toBe(true);
        expect(gateRes.status).toBe("cancelled");
        expect(gateRes.error).toContain("cancelled");
        expect(Date.now() - startedCancel).toBeLessThan(2_000);
        expect(stBefore.runningByWorkspace?.[ws]).toBeUndefined();
        expect(stBefore.byWorkspace?.[ws]?.ranAt).toBe(priorGate.ranAt);
    });

    test("cancelling a fresh startGate scan never caches UNAVAILABLE in byWorkspace", async () => {
        const dir = makeTempDir("cs-cancel-fresh-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });
        const fakeBin = makeFakeWingboxScript(dir, "wingbox", "sleep 5");
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        await startGate(ctx, null, { workspace: ws, fullRepo: true, timeoutMs: 5_000 });
        await Bun.sleep(60);
        const cancelRes = await cancelGate(ctx, null, { workspace: ws });
        await Bun.sleep(100);

        const st = ctx.state.codeSafety as types.codeSafety.State;
        expect(cancelRes.cancelled).toBe(true);
        expect(st.cancelledByWorkspace?.[ws]).toBe(true);
        expect(st.runningByWorkspace?.[ws]).toBeUndefined();
        expect(st.byWorkspace?.[ws]).toBeUndefined();
        expect(st.lastGate).toBeUndefined();
    });

    test("cancels during quality and dead stages and never overwrites byWorkspace or clears cancelledByWorkspace", async () => {
        const dir = makeTempDir("cs-cancel-quality-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });
        const marker = join(dir, "stage.txt");
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `case "$1" in
  gate)
    echo '{"status":"pass","checked_files":["src/a.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":5},"findings":[]}'
    exit 0
    ;;
  quality)
    echo "quality-started" > "${marker}"
    sleep 5
    echo '{"summary":{"complexity_hotspots":1,"duplicate_blocks":0,"dead_symbols":0}}'
    exit 0
    ;;
  dead)
    echo "dead-started" > "${marker}"
    sleep 5
    echo '{"summary":{"dead_count":2}}'
    exit 0
    ;;
esac`,
        );
        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const gatePromise = gate(ctx, null, {
            workspace: ws,
            includeQuality: true,
            includeDead: true,
            timeoutMs: 5_000,
        });
        const deadline = Date.now() + 2_000;
        while (!existsSync(marker) && Date.now() < deadline) {
            await Bun.sleep(20);
        }
        expect(existsSync(marker)).toBe(true);

        const cancelStarted = Date.now();
        const cancelRes = await cancelGate(ctx, null, { workspace: ws });
        const gateRes = await gatePromise;

        expect(cancelRes.cancelled).toBe(true);
        expect(gateRes.status).toBe("cancelled");
        expect(Date.now() - cancelStarted).toBeLessThan(2_000);
        const st = ctx.state.codeSafety as types.codeSafety.State;
        expect(st.cancelledByWorkspace?.[ws]).toBe(true);
        expect(st.byWorkspace?.[ws]).toBeUndefined();
        expect(st.lastGate).toBeUndefined();

        // Also test cancellation during the dead stage specifically (when quality finishes immediately).
        const deadMarker = join(dir, "dead-stage.txt");
        const fakeBinDead = makeFakeWingboxScript(
            dir,
            "wingbox-dead",
            `case "$1" in
  gate)
    echo '{"status":"pass","checked_files":["src/a.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":5},"findings":[]}'
    exit 0
    ;;
  dead)
    echo "dead-started" > "${deadMarker}"
    sleep 5
    echo '{"summary":{"dead_count":2}}'
    exit 0
    ;;
esac`,
        );
        const ctxDead = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBinDead],
                display: fakeBinDead,
                source: "setting",
                version: "0.26.1",
            },
        });
        const deadPromise = gate(ctxDead, null, {
            workspace: ws,
            includeDead: true,
            timeoutMs: 5_000,
        });
        const deadDeadline = Date.now() + 2_000;
        while (!existsSync(deadMarker) && Date.now() < deadDeadline) {
            await Bun.sleep(20);
        }
        expect(existsSync(deadMarker)).toBe(true);

        const deadCancelStarted = Date.now();
        const deadCancel = await cancelGate(ctxDead, null, { workspace: ws });
        const deadRes = await deadPromise;
        expect(deadCancel.cancelled).toBe(true);
        expect(deadRes.status).toBe("cancelled");
        expect(Date.now() - deadCancelStarted).toBeLessThan(2_000);
        const stDead = ctxDead.state.codeSafety as types.codeSafety.State;
        expect(stDead.cancelledByWorkspace?.[ws]).toBe(true);
        expect(stDead.byWorkspace?.[ws]).toBeUndefined();
        expect(stDead.lastGate).toBeUndefined();
    });

    test("cancelled scan cannot overwrite byWorkspace when a new scan restarts immediately", async () => {
        const dir = makeTempDir("cs-cancel-restart-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });
        let calls = 0;
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `sleep 0.12
echo '{"status":"pass","checked_files":["src/new.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":10},"findings":[]}'
exit 0`,
        );
        const ctx = makeCtx({ root: ws });
        (ctx.fns.codeSafety as unknown as {
            resolveBin: () => Promise<{ available: boolean; cmd: string[]; display: string; source: "setting"; version: string }>;
        }).resolveBin = async () => {
            calls++;
            if (calls === 1) {
                // First run pauses before spawning so cancelGate fires while resolveBin is in flight.
                await Bun.sleep(100);
                return { available: false, cmd: [], display: "", source: "setting", version: "0.26.1" };
            }
            return { available: true, cmd: [fakeBin], display: fakeBin, source: "setting", version: "0.26.1" };
        };

        const firstPromise = gate(ctx, null, { workspace: ws, timeoutMs: 5_000 });
        await Bun.sleep(20);
        await cancelGate(ctx, null, { workspace: ws });
        // Immediately restart a new scan, which deletes cancelledByWorkspace[ws].
        await startGate(ctx, null, { workspace: ws, timeoutMs: 5_000 });

        const firstRes = await firstPromise;
        expect(firstRes.status).toBe("cancelled");

        // Wait for the restarted scan to complete and verify its clean result was preserved.
        await Bun.sleep(250);
        const st = ctx.state.codeSafety as types.codeSafety.State;
        expect(st.byWorkspace?.[ws]?.status).toBe("pass");
        expect(st.byWorkspace?.[ws]?.checkedFiles).toBe(1);
    });

    test("persists gate results in runtimeDir (never workspace) and hydrates across in-memory state resets", async () => {
        const dir = makeTempDir("cs-persist-");
        const runtimeDir = join(dir, "runtime");
        const wsA = join(dir, "hyper-code2");
        const wsB = join(dir, "wingbox-repo");
        mkdirSync(wsA, { recursive: true });
        mkdirSync(wsB, { recursive: true });

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo '{"status":"pass","checked_files":["src/a.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":12},"findings":[]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: wsA,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });
        (ctx.fns as unknown as { procs: { project: { runtimeDir: () => string } } }).procs = {
            project: { runtimeDir: () => runtimeDir },
        };

        const resA = await gate(ctx, null, { workspace: wsA });
        const resB = await gate(ctx, null, { workspace: wsB });
        expect(resA.status).toBe("pass");
        expect(resB.status).toBe("pass");

        // Cache file lives strictly inside runtimeDir, never polluting tracked workspaces.
        expect(existsSync(join(runtimeDir, "code-safety-cache.json"))).toBe(true);
        expect(existsSync(join(wsA, "code-safety-cache.json"))).toBe(false);
        expect(existsSync(join(wsB, "code-safety-cache.json"))).toBe(false);

        // Simulate a Hyper restart by wiping in-memory ctx.state.codeSafety completely.
        ctx.state.codeSafety = {};
        const hydratedA = await status(ctx, null, { workspace: wsA });
        const hydratedB = await status(ctx, null, { workspace: wsB });
        expect(hydratedA.lastGate?.status).toBe("pass");
        expect(hydratedA.lastGate?.workspace).toBe(wsA);
        expect(hydratedB.lastGate?.status).toBe("pass");
        expect(hydratedB.lastGate?.workspace).toBe(wsB);
    });

    test("streams progress logs into runningByWorkspace, isolates per-workspace state, and deduplicates startGate", async () => {
        const dir = makeTempDir("cs-stream-");
        const wsA = join(dir, "repo-a");
        const wsB = join(dir, "repo-b");
        mkdirSync(wsA, { recursive: true });
        mkdirSync(wsB, { recursive: true });

        const countLog = join(dir, "invocations.txt");
        const envLog = join(dir, "env.txt");
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo "run" >> "${countLog}"
echo "PYTHONUNBUFFERED=$PYTHONUNBUFFERED" > "${envLog}"
echo "[code-graph] Loaded 10 files" >&2
echo "Dispatch roots: ctx.fns" >&2
echo "Syntax pass: 10/10" >&2
echo "Line 4" >&2
echo "Line 5" >&2
echo "Line 6" >&2
echo "Running arch checks" >&2
sleep 0.15
echo '{"status":"pass","checked_files":["src/a.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":25},"findings":[]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: wsA,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const t0 = Date.now();
        const first = await startGate(ctx, null, { workspace: wsA, fullRepo: true });
        const elapsedStartMs = Date.now() - t0;
        expect(elapsedStartMs).toBeLessThan(100);
        expect(first.started).toBe(true);
        expect(first.running.workspace).toBe(wsA);
        expect(first.running.mode).toBe("full");

        // Second call while running must deduplicate.
        const second = await startGate(ctx, null, { workspace: wsA, fullRepo: true });
        expect(second.started).toBe(false);
        expect(second.running).toBe(first.running);

        // Wait briefly so streamed stderr chunks arrive before the script exits.
        await Bun.sleep(60);
        const stMid = ctx.state.codeSafety as types.codeSafety.State;
        const active = stMid.runningByWorkspace?.[wsA];
        expect(active).toBeTruthy();
        expect(active?.logs.length).toBeLessThanOrEqual(6);
        expect(active?.logs.some(l => l.includes("Running arch checks") || l.includes("Syntax pass"))).toBe(true);
        expect(active?.logs.every(l => !l.startsWith("{"))).toBe(true);

        // Wait for background run to finish.
        for (let i = 0; i < 40; i++) {
            if (!(ctx.state.codeSafety as types.codeSafety.State).runningByWorkspace?.[wsA]) break;
            await Bun.sleep(25);
        }

        const stDone = ctx.state.codeSafety as types.codeSafety.State;
        expect(stDone.runningByWorkspace?.[wsA]).toBeUndefined();
        expect(stDone.byWorkspace?.[wsA]?.status).toBe("pass");
        expect(stDone.byWorkspace?.[wsB]).toBeUndefined();

        // status() for wsB must NOT leak wsA's cached gate result.
        const statusA = await status(ctx, null, { workspace: wsA });
        const statusB = await status(ctx, null, { workspace: wsB });
        expect(statusA.lastGate?.status).toBe("pass");
        expect(statusB.lastGate).toBeNull();

        // Only one Wingbox invocation occurred despite two startGate calls, with unbuffered Python output.
        const invocations = (await Bun.file(countLog).text()).trim().split("\n").filter(Boolean);
        expect(invocations).toHaveLength(1);
        expect((await Bun.file(envLog).text()).trim()).toBe("PYTHONUNBUFFERED=1");
    });

    test("suppresses rapid duplicate startGate triggers within cooldown window after completion and allows re-run after cooldown", async () => {
        const dir = makeTempDir("cs-cooldown-");
        const ws = join(dir, "repo");
        mkdirSync(ws, { recursive: true });

        const countLog = join(dir, "invocations.txt");
        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo "run" >> "${countLog}"
echo '{"status":"pass","checked_files":["src/a.ts"],"checks_run":["arch"],"metrics":{"findings_by_family":{"arch":0},"elapsed_ms":10},"findings":[]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const first = await startGate(ctx, null, { workspace: ws, cooldownMs: 500 });
        expect(first.started).toBe(true);
        expect(first.throttled).toBeUndefined();

        for (let i = 0; i < 40; i++) {
            if (!(ctx.state.codeSafety as types.codeSafety.State).runningByWorkspace?.[ws]) break;
            await Bun.sleep(20);
        }

        // Immediate duplicate click within 500ms cooldown must be throttled without re-invoking Wingbox.
        const duplicate = await startGate(ctx, null, { workspace: ws, cooldownMs: 500 });
        expect(duplicate.started).toBe(false);
        expect(duplicate.throttled).toBe(true);
        expect((ctx.state.codeSafety as types.codeSafety.State).runningByWorkspace?.[ws]).toBeUndefined();

        // After cooldown elapses (or with cooldownMs: 0), a new scan starts cleanly.
        const afterCooldown = await startGate(ctx, null, { workspace: ws, cooldownMs: 0 });
        expect(afterCooldown.started).toBe(true);
        expect(afterCooldown.throttled).toBeUndefined();

        for (let i = 0; i < 40; i++) {
            if (!(ctx.state.codeSafety as types.codeSafety.State).runningByWorkspace?.[ws]) break;
            await Bun.sleep(20);
        }

        const invocations = (await Bun.file(countLog).text()).trim().split("\n").filter(Boolean);
        expect(invocations).toHaveLength(2);
    });
});

describe("impact", () => {
    test("strips dispatch root prefix and parses impact + callers JSON", async () => {
        const dir = makeTempDir("cs-impact-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        mkdirSync(join(ws, "src", "agent"), { recursive: true });
        writeFileSync(join(ws, ".wingbox", "config.yaml"), "dispatch_roots:\n  - ctx.fns\n", "utf8");
        writeFileSync(join(ws, "src", "agent", "run.ts"), "export default function () {}\n", "utf8");

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `case "$1" in
  impact)
    echo '{"impact":[{"file":"src/agent/run.ts","direct":1,"total":2,"rows":[{"file":"src/agent/workerLoop.ts","depth":1,"via":"registry","through":null}]}]}'
    exit 0
    ;;
  callers)
    echo '{"callers":[{"caller_qualified":"src/agent/workerLoop::default","caller_module":"src/agent/workerLoop","caller_fn":"default","target_qualified":"src/agent/run::default","file":"src/agent/workerLoop.ts","line":42,"col":12,"depth":1,"via":"registry","snippet":"await ctx.fns.agent.run({ id })"}]}'
    exit 0
    ;;
esac`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });

        const res = await impact(ctx, null, { target: "ctx.fns.agent.run", depth: 2 });
        expect(res.ok).toBe(true);
        expect(res.normalizedTarget).toBe("agent.run");
        expect(res.dispatchRoots).toEqual(["ctx.fns"]);
        expect(res.dispatchRootsInConfig).toBe(true);
        expect(res.directCount).toBe(1);
        expect(res.totalCount).toBe(2);
        expect(res.impactedFiles).toHaveLength(1);
        expect(res.callers).toHaveLength(1);
        expect(res.callers[0]?.file).toBe("src/agent/workerLoop.ts");
        expect(res.callers[0]?.line).toBe(42);
    });

    test("auto-resolves a single exact basename match when wingbox impact returns no-match", async () => {
        const dir = makeTempDir("cs-impact-autoresolve-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(
            join(ws, ".wingbox", "index.sexp"),
            [
                "; --- paths ---",
                "(paths",
                "  (src",
                "    (ui",
                "      (hc1 navMenu)",
                "      (hc2 layout)",
                "    )",
                "  )",
                ")",
                "; --- nodes ---",
                '(node hc1 ts "Nav menu" :naming camelCase)',
                '(node hc2 ts "Layout" :naming camelCase)',
                "; --- entities ---",
                "(fn hc1 navMenu 5 :eid abc12345)",
            ].join("\n"),
            "utf8",
        );

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `if [ "$1" = "impact" ]; then
  if [ "$2" = "src/ui/navMenu.ts" ]; then
    echo '{"impact":[{"file":"src/ui/navMenu.ts","direct":1,"total":2,"rows":[{"file":"src/ui/layout.ts","depth":1,"via":"calls","through":null}]}]}'
    exit 0
  fi
  echo '{"impact":[{"file":"'"$2"'","error":"no-match"}]}'
  exit 0
fi`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.3",
            },
        });

        const res = await impact(ctx, null, { target: "navMenu.ts", depth: 2 });
        expect(res.ok).toBe(true);
        expect(res.target).toBe("navMenu.ts");
        expect(res.normalizedTarget).toBe("src/ui/navMenu.ts");
        expect(res.directCount).toBe(1);
        expect(res.impactedFiles[0]?.file).toBe("src/ui/layout.ts");
        expect(res.error).toBeUndefined();
    });

    test("returns ranked multi-match suggestions instead of raw no-match when multiple files share a basename", async () => {
        const dir = makeTempDir("cs-impact-multi-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(
            join(ws, ".wingbox", "index.sexp"),
            [
                "; --- paths ---",
                "(paths",
                "  (src",
                "    (agent",
                "      (hc1 run)",
                "    )",
                "    (jobs",
                "      (hc2 run)",
                "    )",
                "  )",
                ")",
                "; --- nodes ---",
                '(node hc1 ts "Agent run")',
                '(node hc2 ts "Jobs run")',
            ].join("\n"),
            "utf8",
        );

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo '{"impact":[{"file":"'"$2"'","error":"no-match"}]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.3",
            },
        });

        const res = await impact(ctx, null, { target: "run.ts", depth: 2 });
        expect(res.ok).toBe(false);
        expect(res.suggestions).toEqual(["src/jobs/run.ts", "src/agent/run.ts"]);
        expect(res.error).toContain("Multiple matches");
        expect(res.error).not.toContain("impact: no-match");
    });

    test("returns clean no-match error when zero candidates match", async () => {
        const dir = makeTempDir("cs-impact-none-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(
            join(ws, ".wingbox", "index.sexp"),
            [
                "; --- paths ---",
                '(def hc1 "src/agent/run")',
                "; --- nodes ---",
                '(node hc1 ts "Agent run")',
            ].join("\n"),
            "utf8",
        );

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `echo '{"impact":[{"file":"'"$2"'","error":"no-match"}]}'
exit 0`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.3",
            },
        });

        const res = await impact(ctx, null, { target: "doesNotExist.ts", depth: 2 });
        expect(res.ok).toBe(false);
        expect(res.suggestions).toEqual([]);
        expect(res.error).toBe('No matching file or symbol found for "doesNotExist.ts".');
    });
});

describe("checkEdit", () => {
    test("blocks path traversal outside workspace root", async () => {
        const ws = makeTempDir("cs-ce-trav-");
        const ctx = makeCtx({ root: ws });

        const res = await checkEdit(ctx, null, {
            path: "../outside.ts",
            content: "export const x = 1;\n",
            runWingbox: false,
        });
        expect(res.ok).toBe(false);
        expect(res.blocking).toBe(true);
        expect(res.relativePath).toBeNull();
        expect(res.violations[0]?.source).toBe("containment");
        expect(res.violations[0]?.rule).toBe("workspace-containment");
    });

    test("blocks symlink escape outside workspace root", async () => {
        const ws = makeTempDir("cs-ce-sym-ws-");
        const outside = makeTempDir("cs-ce-sym-out-");
        symlinkSync(outside, join(ws, "linked"));
        const ctx = makeCtx({ root: ws });

        const res = await checkEdit(ctx, null, {
            path: "linked/escape.ts",
            content: "export const x = 1;\n",
            runWingbox: false,
        });
        expect(res.ok).toBe(false);
        expect(res.blocking).toBe(true);
        expect(res.violations[0]?.source).toBe("containment");
    });

    test("blocks invalid TypeScript syntax via Bun.Transpiler", async () => {
        const ws = makeTempDir("cs-ce-syn-");
        const ctx = makeCtx({ root: ws });

        const res = await checkEdit(ctx, null, {
            path: "src/broken.ts",
            content: "export function broken( { return 1;\n",
            runWingbox: false,
        });
        expect(res.ok).toBe(false);
        expect(res.blocking).toBe(true);
        expect(res.checksRun).toContain("syntax");
        expect(res.violations.some(v => v.source === "syntax" && v.blocking)).toBe(true);
    });

    test("passes valid TypeScript code with no violations", async () => {
        const ws = makeTempDir("cs-ce-ok-");
        const ctx = makeCtx({
            root: ws,
            codeRules: () => [],
        });

        const res = await checkEdit(ctx, null, {
            path: "src/good.ts",
            content: "export default function (_ctx: Context, _s: Session | null, opts: { n: number }): number { return opts.n + 1; }\n",
            runWingbox: false,
        });
        expect(res.ok).toBe(true);
        expect(res.blocking).toBe(false);
        expect(res.relativePath).toBe("src/good.ts");
        expect(res.violations).toEqual([]);
        expect(res.checksRun).toEqual(["containment", "syntax", "hyper-rules"]);
    });

    test("surfaces Hyper code.rules errors as blocking violations", async () => {
        const ws = makeTempDir("cs-ce-rules-");
        const ctx = makeCtx({
            root: ws,
            codeRules: () => [
                { line: 2, rule: "procs-ui", severity: "error", detail: "uses procs.ui instead of w.*" },
            ],
        });

        const res = await checkEdit(ctx, null, {
            path: "src/view.ts",
            content: "export const x = 1;\nexport const y = 2;\n",
            runWingbox: false,
        });
        expect(res.ok).toBe(false);
        expect(res.blocking).toBe(true);
        expect(res.violations).toEqual([
            {
                source: "hyper-rules",
                rule: "procs-ui",
                severity: "error",
                blocking: true,
                line: 2,
                message: "uses procs.ui instead of w.*",
            },
        ]);
    });

    test("runs scoped wingbox gate when graph exists without clobbering cached lastGate", async () => {
        const dir = makeTempDir("cs-ce-wb-");
        const ws = join(dir, "ws");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(join(ws, ".wingbox", "index.sexp"), "(graph)\n", "utf8");

        const fakeBin = makeFakeWingboxScript(
            dir,
            "wingbox",
            `cat <<'JSON'
{"status":"fail","checked_files":["src/app.ts"],"checks_run":["security"],"metrics":{"findings_by_family":{"security":1},"elapsed_ms":8},"findings":[{"rule_id":"SEC003","family":"security","severity":"error","file":"src/app.ts","line":3,"message":"Shell injection risk","hint":"Pass argv array"}]}
JSON
exit 1`,
        );

        const ctx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: [fakeBin],
                display: fakeBin,
                source: "setting",
                version: "0.26.1",
            },
        });
        ctx.state.codeSafety = {
            lastGate: {
                ok: true,
                status: "pass",
                workspace: ws,
                ranAt: "2026-12-20T12:00:00.000Z",
                elapsedMs: 12,
                failOn: "error",
                base: null,
                checksRun: ["arch"],
                checkedFiles: 10,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findingsByFamily: {},
                findings: [],
                quality: null,
                deadCount: null,
                exitCode: 0,
            },
        };

        const res = await checkEdit(ctx, null, {
            path: "src/app.ts",
            content: "export const ok = true;\n",
        });
        expect(res.ok).toBe(false);
        expect(res.blocking).toBe(true);
        expect(res.checksRun).toContain("wingbox-gate");
        expect(res.violations.some(v => v.source === "wingbox-gate" && v.rule === "SEC003")).toBe(true);
        // Existing cached workspace gate must stay untouched.
        expect((ctx.state.codeSafety as types.codeSafety.State).lastGate?.status).toBe("pass");
    });
});

describe("createIssue", () => {
    test("creates a new Hyper issue with mapped priority, labels, and href", async () => {
        const ws = makeTempDir("cs-issue-");
        let captured: { title: string; body?: string; priority?: number; labels?: string[] } | null = null;
        const ctx = makeCtx({
            root: ws,
            issues: {
                list: async () => [],
                create: async o => {
                    captured = o;
                    return { id: 42, key: "HYP-42", title: o.title };
                },
            },
        });

        const res = await createIssue(ctx, null, {
            ruleId: "SEC003",
            family: "security",
            severity: "error",
            file: "src/tools/exec.ts",
            line: 19,
            message: "Shell command built with string interpolation",
            hint: "Use argv array in Bun.spawn",
        });

        expect(res.ok).toBe(true);
        expect(res.created).toBe(true);
        expect(res.issueId).toBe("HYP-42");
        expect(res.issueHref).toBe("/issues?project=HYP&open=HYP-42");
        expect(res.title).toBe("[Wingbox SEC003] src/tools/exec.ts:19");
        expect(captured?.priority).toBe(2);
        expect(captured?.labels).toEqual(["wingbox", "security", "SEC003"]);
        expect(captured?.body).toContain("Use argv array in Bun.spawn");
    });

    test("deduplicates against an existing open issue with the same title", async () => {
        const ws = makeTempDir("cs-issue-dedup-");
        let createCalled = false;
        const ctx = makeCtx({
            root: ws,
            issues: {
                list: async () => [{ id: 7, key: "HYP-7", title: "[Wingbox COMP002] src/a.ts:10" }],
                create: async () => {
                    createCalled = true;
                    return { id: 8, key: "HYP-8" };
                },
            },
        });

        const res = await createIssue(ctx, null, {
            ruleId: "COMP002",
            family: "quality",
            severity: "warning",
            file: "src/a.ts",
            line: 10,
            message: "High cyclomatic complexity",
        });

        expect(res.ok).toBe(true);
        expect(res.created).toBe(false);
        expect(res.issueId).toBe("HYP-7");
        expect(res.issueHref).toBe("/issues?project=HYP&open=HYP-7");
        expect(createCalled).toBe(false);
    });

    test("fails gracefully when Hyper issues plugin is not mounted", async () => {
        const ws = makeTempDir("cs-issue-missing-");
        const ctx = makeCtx({ root: ws });

        const res = await createIssue(ctx, null, {
            ruleId: "ARCH001",
            family: "arch",
            severity: "error",
            file: "src/a.ts",
            line: 1,
            message: "Layer violation",
        });

        expect(res.ok).toBe(false);
        expect(res.created).toBe(false);
        expect(res.issueId).toBeNull();
        expect(res.issueHref).toBeNull();
        expect(res.error).toContain("issues plugin is not mounted");
    });
});

describe("investigate", () => {
    test("creates an issue, starts an agent with last-model, and delivers a concrete prompt", async () => {
        const ws = makeTempDir("cs-inv-");
        let startedOpts: { model: string; title?: string; workspaceDir?: string } | null = null;
        let deliveredOpts: { to: string; type: string; text: string; wake?: string; event?: Record<string, unknown> } | null = null;

        const ctx = makeCtx({
            root: ws,
            dbSelect: async () => [{ value: "codex/aileron:gpt-6.1-terra" }],
            issues: {
                list: async () => [],
                create: async o => ({ id: 99, key: "HYP-99", title: o.title }),
            },
            agent: {
                start: async o => {
                    startedOpts = o;
                    return { id: "ag-test-1" };
                },
                deliver: async o => {
                    deliveredOpts = o;
                    return { delivered: true };
                },
            },
        });

        const res = await investigate(ctx, null, {
            ruleId: "SEC001",
            family: "security",
            severity: "error",
            file: "src/auth/token.ts",
            line: 44,
            message: "Hardcoded secret literal",
            hint: "Read from ctx.fns.secrets.get",
        });

        expect(res.ok).toBe(true);
        expect(res.issueId).toBe("HYP-99");
        expect(res.issueHref).toBe("/issues?project=HYP&open=HYP-99");
        expect(res.agentId).toBe("ag-test-1");
        expect(res.agentHref).toBe("/agent/ag-test-1");
        expect(res.model).toBe("codex/aileron:gpt-6.1-terra");
        expect(startedOpts?.workspaceDir).toBe(ws);
        expect(startedOpts?.title).toContain("SEC001");
        expect(deliveredOpts?.to).toBe("ag-test-1");
        expect(deliveredOpts?.wake).toBe("now");
        expect(deliveredOpts?.text).toContain("SEC001");
        expect(deliveredOpts?.text).toContain("src/auth/token.ts:44");
        expect(deliveredOpts?.text).toContain("HYP-99");
        expect(deliveredOpts?.text).toContain("ctx.fns.codeSafety.impact");
        expect(deliveredOpts?.event?.type).toBe("user");
    });

    test("skips issue creation when createIssue is false", async () => {
        const ws = makeTempDir("cs-inv-noissue-");
        let issueCreated = false;
        const ctx = makeCtx({
            root: ws,
            issues: {
                create: async () => {
                    issueCreated = true;
                    return { id: 1, key: "HYP-1" };
                },
            },
            agent: {
                start: async () => ({ id: "ag-2" }),
                deliver: async () => ({ delivered: true }),
            },
        });

        const res = await investigate(ctx, null, {
            ruleId: "RISK001",
            family: "risk",
            severity: "warning",
            file: "src/core.ts",
            line: 12,
            message: "High blast radius hub",
            createIssue: false,
        });

        expect(res.ok).toBe(true);
        expect(res.issueId).toBeNull();
        expect(res.agentId).toBe("ag-2");
        expect(issueCreated).toBe(false);
    });
});

describe("toggleGuard and promptAugment", () => {
    test("toggles and persists codeSafety.guardWrites and reflects it in status", async () => {
        const ws = makeTempDir("cs-guard-");
        const ctx = makeCtx({
            root: ws,
            settings: { guardWrites: true },
            resolveBinResult: {
                available: true,
                cmd: ["/usr/local/bin/wingbox"],
                display: "/usr/local/bin/wingbox",
                source: "path",
                version: "0.26.1",
            },
        });

        const flippedOff = await toggleGuard(ctx, null, {});
        expect(flippedOff).toEqual({ guardWrites: false });
        expect((ctx.state.codeSafety as types.codeSafety.State).guardWrites).toBe(false);

        const stOff = await status(ctx, null, {});
        expect(stOff.guardWrites).toBe(false);

        const explicitOnNoAuto = await toggleGuard(ctx, null, { enabled: true, autoRun: false });
        expect(explicitOnNoAuto).toEqual({ guardWrites: true });
        expect((await status(ctx, null, {})).guardWrites).toBe(true);
    });

    test("auto-starts background gate scan when Write guard flips ON unless autoRun is false", async () => {
        const ws = makeTempDir("cs-guard-autorun-");
        const startCalls: Array<{ workspace?: string }> = [];
        const ctx = makeCtx({
            root: ws,
            settings: { guardWrites: false },
        });
        (ctx.fns.codeSafety as unknown as {
            startGate: (o?: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate }>;
        }).startGate = async (o) => {
            startCalls.push(o ?? {});
            const running: types.codeSafety.RunningGate = {
                workspace: o?.workspace ?? ws,
                mode: "diff",
                base: "HEAD",
                startedAt: Date.now(),
                stage: "Indexing code graph...",
                logs: [],
            };
            return { started: true, running };
        };

        const flippedOn = await toggleGuard(ctx, null, { enabled: true, workspace: ws });
        expect(flippedOn.guardWrites).toBe(true);
        expect(flippedOn.scanStarted).toBe(true);
        expect(flippedOn.running?.workspace).toBe(ws);
        expect(startCalls).toEqual([{ workspace: ws }]);

        const flippedOff = await toggleGuard(ctx, null, { enabled: false, workspace: ws });
        expect(flippedOff).toEqual({ guardWrites: false });
        expect(startCalls).toHaveLength(1);

        const skippedOn = await toggleGuard(ctx, null, { enabled: true, workspace: ws, autoRun: false });
        expect(skippedOn).toEqual({ guardWrites: true });
        expect(startCalls).toHaveLength(1);
    });

    test("promptAugment returns read-only Code Safety guidance when enabled, appends Write Guard note when guardWrites is true, and returns empty when disabled", async () => {
        const ctxGuardOff = makeCtx({ settings: { enabled: true, guardWrites: false } });
        const blockOff = await promptAugment(ctxGuardOff, null, { agentId: "a1", text: "blast radius" });
        expect(blockOff).toContain("ctx.fns.codeSafety.suggestTargets");
        expect(blockOff).toContain("ctx.fns.codeSafety.impact");
        expect(blockOff).toContain("ctx.fns.codeSafety.gate");
        expect(blockOff.toLowerCase()).not.toContain("write guard");
        expect(blockOff.split("\n").length).toBeLessThanOrEqual(6);

        const ctxOn = makeCtx({ settings: { enabled: true, guardWrites: true } });
        const blockOn = await promptAugment(ctxOn, null, { agentId: "a1", text: "edit code" });
        expect(blockOn).toContain("ctx.fns.codeSafety.suggestTargets");
        expect(blockOn).toContain("ctx.fns.codeSafety.impact");
        expect(blockOn).toContain("ctx.fns.codeSafety.gate");
        expect(blockOn.toLowerCase()).toContain("write guard");
        expect(blockOn.split("\n").length).toBeLessThanOrEqual(6);

        const ctxDisabled = makeCtx({ settings: { enabled: false, guardWrites: true } });
        expect(await promptAugment(ctxDisabled, null, { agentId: "a1", text: "edit code" })).toBe("");

        // Local agent workspace is included concisely when resolved via agent.getLive; remote SSH workspaces are skipped.
        const ws = makeTempDir("cs-optin-");
        const ctxWithWorkspace = makeCtx({
            root: ws,
            settings: { enabled: true, guardWrites: true },
            agent: {
                getLive: async ({ id }) => (
                    id === "a-local"
                        ? { workspaceDir: ws, workspaceHost: "" }
                        : { workspaceDir: "/srv/remote", workspaceHost: "ssh-box" }
                ),
            },
        });
        const localBlock = await promptAugment(ctxWithWorkspace, null, { agentId: "a-local", text: "impact" });
        expect(localBlock).toContain(ws);
        expect(localBlock.toLowerCase()).toContain("write guard");
        expect(localBlock.split("\n").length).toBeLessThanOrEqual(6);

        const remoteBlock = await promptAugment(ctxWithWorkspace, null, { agentId: "a-remote", text: "impact" });
        expect(remoteBlock).not.toContain("/srv/remote");
        expect(remoteBlock.split("\n").length).toBeLessThanOrEqual(6);

        // Default opt-in: when guardWrites is unset, status reports false and promptAugment still guides read-only tools without Write Guard.
        const ctxDefault = makeCtx({
            root: ws,
            resolveBinResult: {
                available: true,
                cmd: ["/usr/local/bin/wingbox"],
                display: "/usr/local/bin/wingbox",
                source: "path",
                version: "0.26.1",
            },
        });
        expect((await status(ctxDefault, null, {})).guardWrites).toBe(false);
        const defaultBlock = await promptAugment(ctxDefault, null, { agentId: "a1", text: "edit code" });
        expect(defaultBlock).toContain("ctx.fns.codeSafety.impact");
        expect(defaultBlock).toContain("ctx.fns.codeSafety.suggestTargets");
        expect(defaultBlock).toContain("ctx.fns.codeSafety.gate");
        expect(defaultBlock.toLowerCase()).not.toContain("write guard");
    });
});

describe("validateWorkspace allowlist", () => {
    test("accepts runtime root, known agent workspaces, project dirs, and cached workspaces while rejecting arbitrary paths", async () => {
        const wsRoot = makeTempDir("cs-allow-root-");
        const wsAgent = makeTempDir("cs-allow-agent-");
        const wsProject = makeTempDir("cs-allow-project-");
        const wsCached = makeTempDir("cs-allow-cached-");
        const ctx = makeCtx({ root: wsRoot });
        (ctx.state.codeSafety as types.codeSafety.State) = {
            byWorkspace: {
                [wsCached]: {
                    ok: true,
                    status: "pass",
                    workspace: wsCached,
                    ranAt: "2026-12-20T12:00:00.000Z",
                    elapsedMs: 10,
                    failOn: "error",
                    base: "HEAD",
                    checksRun: ["arch"],
                    checkedFiles: 1,
                    counts: { total: 0, error: 0, warning: 0, info: 0 },
                    findingsByFamily: {},
                    findings: [],
                    quality: null,
                    deadCount: null,
                    exitCode: 0,
                },
            },
        };
        (ctx.fns as unknown as {
            session?: { list: () => Promise<Array<{ workspaceDir: string; workspaceHost?: string }>> };
            project?: { list: () => Promise<Array<{ defaultDir: string; defaultHost?: string }>> };
        }).session = {
            list: async () => [
                { workspaceDir: wsAgent, workspaceHost: "" },
                { workspaceDir: "/srv/remote-only", workspaceHost: "ssh-box" },
            ],
        };
        (ctx.fns as unknown as {
            project?: { list: () => Promise<Array<{ defaultDir: string; defaultHost?: string }>> };
        }).project = {
            list: async () => [{ defaultDir: wsProject, defaultHost: "" }],
        };

        expect((await validateWorkspace(ctx, null, {})).ok).toBe(true);
        expect((await validateWorkspace(ctx, null, { workspace: wsRoot })).ok).toBe(true);
        expect((await validateWorkspace(ctx, null, { workspace: wsAgent })).ok).toBe(true);
        expect((await validateWorkspace(ctx, null, { workspace: wsProject })).ok).toBe(true);
        expect((await validateWorkspace(ctx, null, { workspace: wsCached })).ok).toBe(true);
        expect((await validateWorkspace(ctx, null, { workspace: process.cwd() })).ok).toBe(true);

        expect((await validateWorkspace(ctx, null, { workspace: "/etc" })).ok).toBe(false);
        expect((await validateWorkspace(ctx, null, { workspace: "/tmp/unregistered" })).ok).toBe(false);
        expect((await validateWorkspace(ctx, null, { workspace: "/srv/remote-only" })).ok).toBe(false);
        expect((await validateWorkspace(ctx, null, { workspace: `${wsRoot}\u0000` })).ok).toBe(false);
    });
});

describe("buildMap", () => {
    test("runs wingbox build <workspace> and verifies .wingbox/map.html inside .wingbox/", async () => {
        const binDir = makeTempDir("cs-buildmap-bin-");
        const ws = makeTempDir("cs-buildmap-ws-");
        const argsLog = join(binDir, "args.txt");
        const script = makeFakeWingboxScript(
            binDir,
            "wingbox",
            `if [ "$1" = "--version" ]; then echo "wingbox 0.27.0"; exit 0; fi
printf '%s\\n' "$@" > "${argsLog}"
mkdir -p "$2/.wingbox"
printf '<!DOCTYPE html><html lang="en"><head><title>3D Map</title></head><body>3D Surfaces</body></html>' > "$2/.wingbox/map.html"
exit 0`,
        );

        const ctx = makeCtx({
            root: ws,
            settings: { wingboxBin: script },
        });
        const res = await buildMap(ctx, null, { workspace: ws });
        expect(res.ok).toBe(true);
        expect(res.hasMap).toBe(true);
        expect(res.exitCode).toBe(0);
        expect(res.mapPath).toContain(".wingbox/map.html");

        const logged = await Bun.file(argsLog).text();
        expect(logged.trim().split("\n")).toEqual(["build", ws]);

        // Status also reports hasMap: true when .wingbox/map.html exists.
        const st = await status(ctx, null, { workspace: ws });
        expect(st.hasMap).toBe(true);
    });

    test("handles missing binary, non-zero exit, and symlink escape cleanly", async () => {
        const ws = makeTempDir("cs-buildmap-err-");
        const outsideDir = makeTempDir("cs-buildmap-out-");
        const secretFile = join(outsideDir, "outside.html");
        writeFileSync(secretFile, "<html>secret</html>", "utf8");

        const unavailCtx = makeCtx({
            root: ws,
            resolveBinResult: {
                available: false,
                cmd: [],
                display: null,
                source: "none",
                version: null,
                error: "Wingbox not installed.",
            },
        });
        const unavailRes = await buildMap(unavailCtx, null, { workspace: ws });
        expect(unavailRes.ok).toBe(false);
        expect(unavailRes.hasMap).toBe(false);
        expect(unavailRes.error).toContain("Wingbox not installed");

        // Non-zero exit from wingbox build
        const binDir = makeTempDir("cs-buildmap-fail-bin-");
        const failScript = makeFakeWingboxScript(
            binDir,
            "wingbox",
            `if [ "$1" = "--version" ]; then echo "wingbox 0.27.0"; exit 0; fi
echo "build failed: bad config" >&2
exit 2`,
        );
        const failCtx = makeCtx({ root: ws, settings: { wingboxBin: failScript } });
        const failRes = await buildMap(failCtx, null, { workspace: ws });
        expect(failRes.ok).toBe(false);
        expect(failRes.exitCode).toBe(2);
        expect(failRes.error).toContain("build failed: bad config");

        // Symlink escape from .wingbox/map.html -> outside file must be rejected
        const symlinkScript = makeFakeWingboxScript(
            binDir,
            "wingbox-symlink",
            `if [ "$1" = "--version" ]; then echo "wingbox 0.27.0"; exit 0; fi
mkdir -p "$2/.wingbox"
ln -sf "${secretFile}" "$2/.wingbox/map.html"
exit 0`,
        );
        const symCtx = makeCtx({ root: ws, settings: { wingboxBin: symlinkScript } });
        const symRes = await buildMap(symCtx, null, { workspace: ws });
        expect(symRes.ok).toBe(false);
        expect(symRes.hasMap).toBe(false);
        expect(symRes.mapPath).toBeNull();
    });

    test("escalates from SIGTERM to SIGKILL on timeout when wingbox build stalls", async () => {
        const binDir = makeTempDir("cs-buildmap-hang-bin-");
        const ws = makeTempDir("cs-buildmap-hang-ws-");
        const hangScript = makeFakeWingboxScript(
            binDir,
            "wingbox",
            `if [ "$1" = "--version" ]; then echo "wingbox 0.27.0"; exit 0; fi
trap '' TERM
sleep 10`,
        );
        const ctx = makeCtx({ root: ws, settings: { wingboxBin: hangScript } });
        const t0 = Date.now();
        const res = await buildMap(ctx, null, { workspace: ws, timeoutMs: 120 });
        const elapsed = Date.now() - t0;

        expect(res.ok).toBe(false);
        expect(res.exitCode).toBeNull();
        expect(res.error).toContain("timed out");
        expect(elapsed).toBeLessThan(2_000);
    });
});

describe("suggestTargets", () => {
    test("parses .wingbox/index.sexp paths, nested trees, and symbols, prioritizes findings, and caches index", async () => {
        const ws = makeTempDir("cs-suggest-");
        mkdirSync(join(ws, ".wingbox"), { recursive: true });
        writeFileSync(
            join(ws, ".wingbox", "index.sexp"),
            [
                "; Code Graph",
                "; --- paths ---",
                '(def hc1 "plugins/code-safety/src/codeSafety/$route_GET")',
                "(paths",
                "  (src",
                "    (ui",
                "      (hc2 navMenu)",
                "      (hc3 navMenu.test)",
                "    )",
                "    (agent",
                "      (hc4 run)",
                "    )",
                "  )",
                ")",
                "; --- nodes ---",
                '(node hc1 ts "Route GET")',
                '(node hc2 ts "Nav menu")',
                '(node hc3 ts "Nav menu test")',
                '(node hc4 ts "Agent run")',
                "; --- entities ---",
                "(fn hc2 renderNavMenu 12 :eid 11111111)",
                "(export hc2 (navMenu renderNavMenu))",
                "(fn hc4 runAgent 8 :eid 22222222)",
                "; --- edges ---",
                "(calls hc1 hc2::navMenu :lines 10)",
            ].join("\n"),
            "utf8",
        );

        const ctx = makeCtx({ root: ws });
        ctx.state.codeSafety = {
            byWorkspace: {
                [ws]: {
                    ok: false,
                    status: "fail",
                    workspace: ws,
                    ranAt: "2026-12-20T12:00:00.000Z",
                    elapsedMs: 100,
                    failOn: "error",
                    base: null,
                    checksRun: ["arch"],
                    checkedFiles: 4,
                    counts: { total: 2, error: 2, warning: 0, info: 0 },
                    findingsByFamily: { arch: 2 },
                    findings: [
                        {
                            ruleId: "ARCH001",
                            family: "arch",
                            severity: "error",
                            file: "src/agent/run.ts",
                            line: 10,
                            message: "Layer violation",
                        },
                        {
                            ruleId: "ARCH002",
                            family: "arch",
                            severity: "error",
                            file: "src/agent/run.ts",
                            line: 22,
                            message: "Another violation",
                        },
                    ],
                    quality: null,
                    deadCount: 0,
                    exitCode: 1,
                },
            },
        };

        // Empty query returns prioritized finding files first + defaults (<= 8)
        const defaults = await suggestTargets(ctx, null, { workspace: ws });
        expect(defaults.length).toBeGreaterThan(0);
        expect(defaults.length).toBeLessThanOrEqual(8);
        expect(defaults[0]).toEqual({
            target: "src/agent/run.ts",
            kind: "finding",
            meta: "2 errors",
        });

        // Case-insensitive query returns file + symbol matches and ranks non-test above test
        const navMatches = await suggestTargets(ctx, null, { workspace: ws, query: "NAVMENU" });
        expect(navMatches.map((m) => m.target)).toContain("src/ui/navMenu.ts");
        expect(navMatches.map((m) => m.target)).toContain("src/ui/navMenu::renderNavMenu");
        expect(navMatches.map((m) => m.target)).toContain("src/ui/navMenu::navMenu");
        const srcIdx = navMatches.findIndex((m) => m.target === "src/ui/navMenu.ts");
        const testIdx = navMatches.findIndex((m) => m.target === "src/ui/navMenu.test.ts");
        expect(srcIdx).toBeGreaterThanOrEqual(0);
        expect(testIdx).toBeGreaterThan(srcIdx);

        // Cache entry is reused across calls without rebuilding
        const cacheRecord1 = ctx.state.codeSafety.targetIndexByWorkspace?.[ws];
        expect(cacheRecord1).toBeDefined();
        const builtAt1 = cacheRecord1!.builtAt;
        const second = await suggestTargets(ctx, null, { workspace: ws, q: "route_get" });
        expect(second[0]?.target).toBe("plugins/code-safety/src/codeSafety/$route_GET.ts");
        expect(ctx.state.codeSafety.targetIndexByWorkspace?.[ws]?.builtAt).toBe(builtAt1);
    });

    test("falls back to bounded directory scan when .wingbox/index.sexp is absent", async () => {
        const ws = makeTempDir("cs-suggest-fallback-");
        mkdirSync(join(ws, "src", "billing"), { recursive: true });
        mkdirSync(join(ws, "node_modules", "ignored-pkg"), { recursive: true });
        writeFileSync(join(ws, "src", "billing", "invoice.ts"), "export const x = 1;\n", "utf8");
        writeFileSync(join(ws, "node_modules", "ignored-pkg", "invoice.ts"), "export const y = 2;\n", "utf8");

        const ctx = makeCtx({ root: ws });
        const matches = await suggestTargets(ctx, null, { workspace: ws, query: "invoice" });
        expect(matches).toEqual([{ target: "src/billing/invoice.ts", kind: "file", meta: "ts" }]);
    });
});
