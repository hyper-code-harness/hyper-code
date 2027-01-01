import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import routeGet from "./$route_GET";
import routeProgressGet from "./$route_progress_GET";
import routeRunPost from "./$route_run_POST";
import routeCancelPost from "./$route_cancel_POST";
import routeImpactPost from "./$route_impact_POST";
import routeIssuePost from "./$route_issue_POST";
import routeInvestigatePost from "./$route_investigate_POST";
import routeTogglePost from "./$route_toggle_POST";
import routeMapGet from "./$route_map_GET";
import routeMapPost from "./$route_map_POST";
import routeTargetsGet from "./$route_targets_GET";
import suggestTargets from "./suggestTargets";
import chatBadge from "./$chatbadge_safety";
import chatCard from "./$chatcard_controls";
import widget from "./$widget_safety";
import validateWorkspace from "./validateWorkspace";
import appManifest from "./$app_code-safety.json";
import dockManifest from "./$dock_code-safety.json";

const ESC_MAP: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

function esc(value: unknown): string {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ESC_MAP[ch] ?? ch);
}

interface MockGateResult {
    ok: boolean;
    status: "pass" | "warn" | "fail" | "unavailable" | "disabled" | "cancelled";
    workspace: string;
    ranAt: string;
    elapsedMs: number;
    failOn: "error" | "warning";
    base: string | null;
    checksRun: string[];
    checkedFiles: number;
    counts: { total: number; error: number; warning: number; info: number };
    findingsByFamily: Record<string, number>;
    findings: Array<{
        ruleId: string;
        family: string;
        severity: "error" | "warning" | "info";
        file: string;
        line: number;
        endLine?: number;
        symbol?: string;
        message: string;
        hint?: string;
    }>;
    quality: { complexityHotspots: number; duplicateBlocks: number; deadSymbols: number } | null;
    deadCount: number | null;
    exitCode: number | null;
    error?: string;
}

interface MockRunningGate {
    workspace: string;
    mode: "diff" | "full";
    base: string | null;
    startedAt: number;
    stage: string;
    logs: string[];
}

interface MockStatus {
    enabled: boolean;
    available: boolean;
    bin: string[];
    binDisplay: string | null;
    binSource: "setting" | "path" | "venv" | "none";
    version: string | null;
    workspace: string;
    hasConfig: boolean;
    hasGraph: boolean;
    hasMap?: boolean;
    failOn: "error" | "warning";
    dispatchRoots: string[];
    guardWrites?: boolean;
    lastGate: MockGateResult | null;
    running?: MockRunningGate | null;
    error?: string;
}

interface MockImpactResult {
    ok: boolean;
    target: string;
    normalizedTarget: string;
    workspace: string;
    depth: number;
    dispatchRoots: string[];
    dispatchRootsInConfig: boolean;
    directCount: number;
    totalCount: number;
    impactedFiles: Array<{ file: string; depth: number; via: string; through: string | null }>;
    callers: Array<{
        callerQualified: string;
        callerModule: string;
        callerFn: string;
        targetQualified: string;
        file: string;
        line: number;
        col: number;
        depth: number;
        via: string;
        snippet: string;
    }>;
    suggestions: string[];
    error?: string;
}

function makeW() {
    return {
        escape: (opts: { text: unknown }) => esc(opts.text),
        spinner: (opts: { size?: number } = {}) =>
            `<span class="w-arc" data-size="${esc(opts.size ?? 16)}" role="status" aria-label="working"></span>`,
        page: (opts: { page: string; title?: string; lead?: string; actions?: string; body: string }) =>
            `<section class="w-page" data-page="${esc(opts.page)}"><h1>${esc(opts.title)}</h1><p>${opts.lead ?? ""}</p><div class="w-page-actions">${opts.actions ?? ""}</div>${opts.body}</section>`,
        box: (opts: { body: string; tag?: string; mix?: Record<string, unknown> }) => {
            const tag = opts.tag ?? "div";
            const classes = ["wx-box"];
            if (opts.mix?.truncate) classes.push("wx-truncate");
            if (opts.mix?.grow) classes.push("wx-grow");
            if (opts.mix?.mono) classes.push("wx-mono");
            if (opts.mix?.pre) classes.push("wx-pre");
            if (opts.mix?.line === "between") classes.push("wx-line-between");
            return `<${tag} class="${classes.join(" ")}">${opts.body}</${tag}>`;
        },
        card: (opts: { title?: string; actions?: string; body: string; tone?: string }) =>
            `<section class="w-card"${opts.tone ? ` data-tone="${esc(opts.tone)}"` : ""}><div class="w-card-head">${esc(opts.title ?? "")}${opts.actions ?? ""}</div><div class="w-card-body">${opts.body}</div></section>`,
        stats: (opts: { items: Array<{ label: string; value: string | number; sub?: string; tone?: string; role?: string }> }) =>
            `<div class="w-stats">${opts.items.map((it) => `<div class="w-stat"${it.role ? ` data-role="${esc(it.role)}"` : ""}><span>${esc(it.label)}</span><strong>${esc(it.value)}</strong>${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</div>`).join("")}</div>`,
        keyValue: (opts: { items: Array<{ key: string; value?: string | number; html?: string }> }) =>
            `<dl class="w-kv">${opts.items.map((it) => `<dt>${esc(it.key)}</dt><dd>${it.html ?? esc(it.value ?? "—")}</dd>`).join("")}</dl>`,
        badge: (opts: { text: string | number; tone?: string }) =>
            `<span class="w-badge" data-tone="${esc(opts.tone ?? "neutral")}">${esc(opts.text)}</span>`,
        empty: (opts: { title: string; hint?: string; tone?: string }) =>
            `<div class="w-empty"${opts.tone === "danger" ? ' data-tone="danger" role="alert"' : ""}><div>${esc(opts.title)}</div>${opts.hint ? `<div>${esc(opts.hint)}</div>` : ""}</div>`,
        button: (opts: {
            label: string;
            submit?: boolean;
            attrs?: Record<string, string | number | boolean | null | undefined>;
            action?: { href?: string; post?: string; target?: string; swap?: string; vals?: Record<string, unknown> };
        }) => {
            const extra = Object.entries(opts.attrs ?? {})
                .filter(([, value]) => value !== undefined && value !== null && value !== false)
                .map(([key, value]) => value === true ? ` ${esc(key)}` : ` ${esc(key)}="${esc(value)}"`)
                .join("");
            if (opts.submit) return `<button type="submit" class="w-btn"${extra}>${esc(opts.label)}</button>`;
            const act = opts.action;
            if (act?.href) return `<a class="w-btn" href="${esc(act.href)}"${extra}>${esc(opts.label)}</a>`;
            if (act?.post) {
                const target = act.target ? ` hx-target="${esc(act.target)}"` : "";
                const swap = act.swap ? ` hx-swap="${esc(act.swap)}"` : "";
                const vals = act.vals ? ` hx-vals="${esc(JSON.stringify(act.vals))}"` : "";
                return `<button type="button" class="w-btn" hx-post="${esc(act.post)}"${target}${swap}${vals}${extra}>${esc(opts.label)}</button>`;
            }
            return `<button type="button" class="w-btn"${extra}>${esc(opts.label)}</button>`;
        },
        form: (opts: {
            form: string;
            id?: string;
            post?: string;
            target?: string;
            swap?: string;
            trigger?: string;
            vals?: Record<string, unknown>;
            body: string;
        }) =>
            `<form class="w-form" data-form="${esc(opts.form)}"${opts.id ? ` id="${esc(opts.id)}"` : ""} hx-post="${esc(opts.post ?? "")}" hx-target="${esc(opts.target ?? "#main")}" hx-swap="${esc(opts.swap ?? "innerHTML")}"${opts.trigger ? ` hx-trigger="${esc(opts.trigger)}"` : ""}${opts.vals ? ` hx-vals="${esc(JSON.stringify(opts.vals))}"` : ""}>${opts.body}</form>`,
        switch: (opts: { name: string; on?: boolean; label: string; title?: string }) =>
            `<label class="w-switch"${opts.title ? ` title="${esc(opts.title)}"` : ""}><span>${esc(opts.label)}</span><input type="checkbox" role="switch" name="${esc(opts.name)}" value="1"${opts.on ? " checked" : ""}></label>`,
        input: (opts: { name: string; type?: string; value?: string | number; placeholder?: string; label?: string }) =>
            `<input class="w-input" name="${esc(opts.name)}" type="${esc(opts.type ?? "text")}" value="${esc(opts.value ?? "")}" placeholder="${esc(opts.placeholder ?? "")}"${opts.label ? ` aria-label="${esc(opts.label)}"` : ""}>`,
        table: (opts: { rows: Array<Record<string, unknown>>; columns?: Array<{ key: string; label?: string }>; empty?: string }) => {
            if (!opts.rows.length) return `<div class="w-empty">${esc(opts.empty ?? "No rows")}</div>`;
            const cols = opts.columns ?? Object.keys(opts.rows[0] ?? {}).map((key) => ({ key, label: key }));
            const head = cols.map((c) => `<th>${esc(c.label ?? c.key)}</th>`).join("");
            const body = opts.rows.map((r) => `<tr>${cols.map((c) => {
                const v = r[c.key];
                if (v && typeof v === "object" && "html" in v && typeof (v as { html?: unknown }).html === "string") {
                    return `<td>${(v as { html: string }).html}</td>`;
                }
                return `<td>${esc(v)}</td>`;
            }).join("")}</tr>`).join("");
            return `<div class="w-table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
        },
    };
}

function sampleGate(overrides: Partial<MockGateResult> = {}): MockGateResult {
    return {
        ok: false,
        status: "fail",
        workspace: "/tmp/demo-repo",
        ranAt: "2026-12-20T12:00:00.000Z",
        elapsedMs: 420,
        failOn: "error",
        base: null,
        checksRun: ["arch", "security"],
        checkedFiles: 12,
        counts: { total: 2, error: 1, warning: 1, info: 0 },
        findingsByFamily: { arch: 1, security: 1 },
        findings: [
            {
                ruleId: "SEC001",
                family: "security",
                severity: "error",
                file: "src/<evil>.ts",
                line: 14,
                endLine: 18,
                message: "Unsafe <script>alert(1)</script> sink",
                hint: "Escape <input> before rendering",
            },
            {
                ruleId: "ARCH002",
                family: "arch",
                severity: "warning",
                file: "src/app/router.ts",
                line: 42,
                message: "Layer boundary crossed",
            },
        ],
        quality: { complexityHotspots: 2, duplicateBlocks: 0, deadSymbols: 1 },
        deadCount: 1,
        exitCode: 1,
        ...overrides,
    };
}

function sampleStatus(lastGate: MockGateResult | null = null): MockStatus {
    return {
        enabled: true,
        available: true,
        bin: ["wingbox"],
        binDisplay: "wingbox",
        binSource: "path",
        version: "0.26.1",
        workspace: "/tmp/demo-<ws>",
        hasConfig: true,
        hasGraph: true,
        failOn: "error",
        dispatchRoots: ["ctx.fns"],
        guardWrites: false,
        lastGate,
    };
}

function makeCtx(options: {
    status?: (opts?: { workspace?: string }) => Promise<MockStatus>;
    gate?: (opts: Record<string, unknown>) => Promise<MockGateResult>;
    startGate?: (opts: Record<string, unknown>) => Promise<{ started: boolean; running: MockRunningGate; throttled?: boolean }>;
    impact?: (opts: Record<string, unknown>) => Promise<MockImpactResult>;
    suggestTargets?: (opts: Record<string, unknown>) => Promise<Array<{ target: string; kind: "file" | "symbol" | "finding"; meta?: string }>>;
    toggleGuard?: (opts: Record<string, unknown>) => Promise<{ guardWrites: boolean; scanStarted?: boolean; running?: MockRunningGate }>;
    guardWritesSetting?: boolean;
    sessionList?: () => Promise<Array<{ workspaceDir?: string; workspaceHost?: string }>>;
    projectList?: () => Promise<Array<{ defaultDir?: string | null; defaultHost?: string }>>;
    createIssue?: (opts: Record<string, unknown>) => Promise<{
        ok: boolean;
        created: boolean;
        issueId: string | null;
        issueHref: string | null;
        title: string;
        error?: string;
    }>;
    investigate?: (opts: Record<string, unknown>) => Promise<{
        ok: boolean;
        issueId: string | null;
        issueHref: string | null;
        agentId: string | null;
        agentHref: string | null;
        error?: string;
    }>;
    lastGate?: MockGateResult | null;
    byWorkspace?: Record<string, MockGateResult>;
    runningByWorkspace?: Record<string, MockRunningGate>;
    cancelledByWorkspace?: Record<string, boolean>;
    lastBin?: { available: boolean; version: string | null; binSource: "setting" | "path" | "venv" | "none" };
    guardWritesState?: boolean;
    lastImpact?: MockImpactResult | null;
    resolveBin?: () => Promise<{ available: boolean; cmd: string[]; display: string | null; source: "setting" | "path" | "venv" | "none"; version: string | null; error?: string }>;
    buildMap?: (opts: { workspace?: string; timeoutMs?: number }) => Promise<types.codeSafety.BuildMapResult>;
    env?: Record<string, string>;
} = {}): Context {
    const ctx = {
        env: options.env ?? {},
        state: {
            codeSafety: {
                lastGate: options.lastGate ?? null,
                ...(options.byWorkspace ? { byWorkspace: options.byWorkspace } : {}),
                ...(options.runningByWorkspace ? { runningByWorkspace: options.runningByWorkspace } : {}),
                ...(options.cancelledByWorkspace ? { cancelledByWorkspace: options.cancelledByWorkspace } : {}),
                ...(options.lastBin ? { lastBin: options.lastBin } : {}),
                ...(options.guardWritesState !== undefined ? { guardWrites: options.guardWritesState } : {}),
                lastImpact: options.lastImpact ?? null,
            },
        },
        fns: {
            w: makeW(),
            settings: {
                get: async (o?: { key?: string }) => {
                    if (o?.key === "enabled") return true;
                    return options.guardWritesSetting ?? false;
                },
            },
            ...(options.sessionList ? { session: { list: options.sessionList } } : {}),
            ...(options.projectList ? { project: { list: options.projectList } } : {}),
            codeSafety: {
                validateWorkspace: async (o?: { workspace?: string }) => validateWorkspace(ctx as unknown as Context, null, o),
                ...(options.resolveBin ? { resolveBin: options.resolveBin } : {}),
                status: options.status ?? (async (o?: { workspace?: string }) => ({
                    ...sampleStatus(options.lastGate ?? null),
                    ...(o?.workspace ? { workspace: o.workspace } : {}),
                })),
                gate: options.gate ?? (async () => sampleGate()),
                startGate: options.startGate ?? (async (opts) => ({
                    started: true,
                    running: {
                        workspace: String(opts.workspace ?? "/tmp/demo-repo"),
                        mode: opts.fullRepo ? "full" : "diff",
                        base: typeof opts.base === "string" ? opts.base : null,
                        startedAt: Date.now() - 3_000,
                        stage: "Indexing code graph...",
                        logs: ["[code-graph] Loaded 42 files"],
                    },
                })),
                toggleGuard: options.toggleGuard ?? (async (opts) => ({
                    guardWrites: typeof opts.enabled === "boolean" ? opts.enabled : true,
                })),
                buildMap: options.buildMap ?? (async (opts) => ({
                    ok: true,
                    workspace: opts.workspace ?? "/tmp/demo-repo",
                    mapPath: `${opts.workspace ?? "/tmp/demo-repo"}/.wingbox/map.html`,
                    hasMap: true,
                    elapsedMs: 145,
                    exitCode: 0,
                })),
                createIssue: options.createIssue ?? (async () => ({
                    ok: true,
                    created: true,
                    issueId: "GEN-42",
                    issueHref: "/issues/GEN-42",
                    title: "[Wingbox SEC001] src/app.ts:14",
                })),
                investigate: options.investigate ?? (async () => ({
                    ok: true,
                    issueId: "GEN-42",
                    issueHref: "/issues/GEN-42",
                    agentId: "ag-99",
                    agentHref: "/agent/ag-99",
                })),
                impact: options.impact ?? (async () => ({
                    ok: true,
                    target: "src/agent/run.ts",
                    normalizedTarget: "src/agent/run.ts",
                    workspace: "/tmp/demo-repo",
                    depth: 2,
                    dispatchRoots: ["ctx.fns"],
                    dispatchRootsInConfig: true,
                    directCount: 1,
                    totalCount: 2,
                    impactedFiles: [
                        { file: "src/agent/workerLoop.ts", depth: 1, via: "call", through: null },
                    ],
                    callers: [
                        {
                            callerQualified: "agent.workerLoop",
                            callerModule: "agent",
                            callerFn: "workerLoop",
                            targetQualified: "agent.run",
                            file: "src/agent/workerLoop.ts",
                            line: 88,
                            col: 5,
                            depth: 1,
                            via: "dispatch",
                            snippet: "await ctx.fns.agent.run(<tag>)",
                        },
                    ],
                    suggestions: [],
                })),
                suggestTargets: options.suggestTargets ?? (async (o: { workspace?: string; query?: string; q?: string; limit?: number }) =>
                    suggestTargets(ctx as unknown as Context, null, o)),
            },
        },
    };
    return ctx as unknown as Context;
}

describe("code-safety manifests", () => {
    test("$app_code-safety.json and $dock_code-safety.json target /codeSafety", () => {
        expect(appManifest.href).toBe("/codeSafety");
        expect(appManifest.label).toBe("Code Safety");
        expect(appManifest.icon).toBe("ph-shield-check");
        expect(appManifest.group).toBe("Development");

        expect(dockManifest.href).toBe("/codeSafety");
        expect(dockManifest.label).toBe("Code Safety");
        expect(dockManifest.icon).toBe("ph-shield-check");
    });
});

async function expectPage(
    result: Promise<{ title: string; main: string } | Response>,
): Promise<{ title: string; main: string }> {
    const value = await result;
    expect(value).not.toBeInstanceOf(Response);
    return value as { title: string; main: string };
}

describe("$route_GET", () => {
    test("auto-starts gate when Wingbox is available and no cached result exists (never renders 'No gate run yet')", async () => {
        const startCalls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            lastGate: null,
            startGate: async (opts) => {
                startCalls.push(opts);
                return {
                    started: true,
                    running: {
                        workspace: String(opts.workspace ?? "/tmp/demo-<ws>"),
                        mode: "diff",
                        base: "HEAD",
                        startedAt: Date.now() - 2_000,
                        stage: "Indexing code graph...",
                        logs: ["[code-graph] Loaded 42 files"],
                    },
                };
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety");
        const page = await expectPage(routeGet(ctx, null, { req }));

        expect(startCalls).toEqual([{ workspace: "/tmp/demo-<ws>" }]);
        expect(page.title).toBe("Code Safety");
        expect(page.main).toContain("v0.26.1");
        expect(page.main).toContain("/tmp/demo-&lt;ws&gt;");
        expect(page.main).not.toContain("/tmp/demo-<ws>");
        expect(page.main).toContain('class="cs-action-group" hx-sync="closest .cs-action-group:drop"');
        expect(page.main).toContain('class="cs-path"');
        expect(page.main).toContain("<dt>Config</dt><dd>Present (.wingbox/config.yaml)</dd>");
        expect(page.main).toContain("<dt>Graph</dt><dd>Present (.wingbox/index.sexp)</dd>");
        expect(page.main).toContain('aria-label="Depth"');
        expect(page.main).toContain('hx-post="/codeSafety/run"');
        expect(page.main).toContain('hx-indicator="#code-safety-running"');
        expect(page.main).toContain('hx-disabled-elt="this"');
        expect(page.main).toContain('<div id="code-safety-overview">');
        expect(page.main).toContain("vs origin/main");
        expect(page.main).toContain("Full Scan");
        expect(page.main).toContain("fullRepo");
        expect(page.main).toContain("Write guard");
        expect(page.main).toContain('for="code-safety-guard-input"');
        expect(page.main).toContain('id="code-safety-guard-input"');
        expect(page.main).toContain('role="switch"');
        expect(page.main).not.toContain('data-role="guard-writes-badge"');
        expect(page.main).toContain('href="https://wingbox.dev"');
        expect(page.main).toContain('href="https://aileron-tech.com"');
        expect(page.main).toContain("Aileron Technologies");
        expect(page.main).toContain('hx-post="/codeSafety/toggle"');
        expect(page.main).toContain('hx-trigger="change delay:250ms"');
        expect(page.main).toContain('type="checkbox"');
        expect(page.main).not.toMatch(/name="enabled"[^>]*checked/);
        expect(page.main).toContain('hx-post="/codeSafety/impact"');
        expect(page.main).toContain("SCANNING");
        expect(page.main).toContain('hx-trigger="every 1s"');
        expect(page.main).toContain('hx-post="/codeSafety/cancel"');
        expect(page.main).not.toContain("No gate run yet");
        expect(page.main).not.toMatch(/<div id="code-safety-impact"[^>]*hx-/);
    });

    test("renders clear setup or disabled card without auto-starting when Wingbox is unavailable or disabled", async () => {
        const startCalls: Array<Record<string, unknown>> = [];
        const unavailableCtx = makeCtx({
            status: async () => ({
                ...sampleStatus(null),
                available: false,
                bin: [],
                binDisplay: null,
                binSource: "none",
                version: null,
                error: "Wingbox binary not found.",
            }),
            startGate: async (opts) => {
                startCalls.push(opts);
                throw new Error("must not startGate when unavailable");
            },
        });
        const unavailPage = await expectPage(routeGet(unavailableCtx, null, { req: new Request("http://127.0.0.1:3010/codeSafety") }));
        expect(startCalls).toHaveLength(0);
        expect(unavailPage.main).toContain("SETUP REQUIRED");
        expect(unavailPage.main).toContain("Wingbox CLI not detected");
        expect(unavailPage.main).not.toContain("No gate run yet");
        expect(unavailPage.main).not.toMatch(/<div id="code-safety-findings"[^>]*hx-/);

        const disabledCtx = makeCtx({
            status: async () => ({ ...sampleStatus(null), enabled: false }),
            startGate: async (opts) => {
                startCalls.push(opts);
                throw new Error("must not startGate when disabled");
            },
        });
        const disabledPage = await expectPage(routeGet(disabledCtx, null, { req: new Request("http://127.0.0.1:3010/codeSafety") }));
        expect(startCalls).toHaveLength(0);
        expect(disabledPage.main).toContain("DISABLED");
        expect(disabledPage.main).toContain("Code Safety is disabled");
        expect(disabledPage.main).not.toContain("No gate run yet");
    });

    test("renders calm neutral CANCELLED state without red UNAVAILABLE or auto-restarting after cancel", async () => {
        const ws = "/tmp/demo-ws";
        const startCalls: Array<Record<string, unknown>> = [];
        const ctxCancelledFlag = makeCtx({
            status: async () => ({ ...sampleStatus(null), workspace: ws }),
            cancelledByWorkspace: { [ws]: true },
            startGate: async (opts) => {
                startCalls.push(opts);
                throw new Error("must not auto-start after explicit cancel");
            },
        });
        const page = await expectPage(routeGet(ctxCancelledFlag, null, { req: new Request("http://127.0.0.1:3010/codeSafety") }));
        expect(startCalls).toHaveLength(0);
        expect(page.main).toContain('data-tone="neutral">CANCELLED</span>');
        expect(page.main).toContain("Scan cancelled");
        expect(page.main).not.toContain("Gate execution issue");
        expect(page.main).not.toContain("UNAVAILABLE");
        expect(page.main).not.toContain('<section class="w-card" data-tone="danger">');

        // Also gracefully neutralizes a cancelled GateResult object (including legacy error string).
        const ctxCancelledResult = makeCtx({
            status: async () => ({
                ...sampleStatus(sampleGate({
                    workspace: ws,
                    status: "cancelled",
                    ok: false,
                    counts: { total: 0, error: 0, warning: 0, info: 0 },
                    findings: [],
                    error: "Wingbox scan cancelled.",
                })),
                workspace: ws,
            }),
        });
        const page2 = await expectPage(routeGet(ctxCancelledResult, null, { req: new Request("http://127.0.0.1:3010/codeSafety") }));
        expect(page2.main).toContain('data-tone="neutral">CANCELLED</span>');
        expect(page2.main).toContain("Scan cancelled");
        expect(page2.main).not.toContain("Gate execution issue");
        expect(page2.main).not.toContain("UNAVAILABLE");
    });

    test("ships scoped container-query stylesheet for responsive Code Safety layout, accessible spinner, and status dots", () => {
        const css = readFileSync(join(import.meta.dir, "$style_code-safety.css"), "utf8");
        expect(css).toContain('container: code-safety / inline-size');
        expect(css).toContain('@container code-safety (inline-size >= 760px)');
        expect(css).toContain('@container code-safety (inline-size >= 380px)');
        expect(css).toContain('.cs-path');
        expect(css).toContain('text-overflow: ellipsis');
        expect(css).toContain('flex: 0 0 4.5rem');
        expect(css).toContain('progress.cs-spinner:indeterminate');
        expect(css).toContain('@supports (background-clip: border-area)');
        expect(css).toContain('@supports not (background-clip: border-area)');
        expect(css).toContain('@media (prefers-reduced-motion: reduce)');
        expect(css).toContain('@media (forced-colors: active)');
        expect(css).toContain('.cs-status-dot[data-state="pass"]');
        expect(css).toContain('var(--w-success)');
        expect(css).toContain('.cs-status-dot[data-state="warn"]');
        expect(css).toContain('var(--w-warning)');
        expect(css).toContain('.cs-status-dot[data-state="fail"]');
        expect(css).toContain('var(--w-danger)');
    });

    test("renders escaped findings table when lastGate is populated", async () => {
        const gate = sampleGate();
        const ctx = makeCtx({ lastGate: gate });
        const req = new Request("http://127.0.0.1:3010/codeSafety");
        const page = await expectPage(routeGet(ctx, null, { req }));

        expect(page.main).toContain("SEC001");
        expect(page.main).toContain("ARCH002");
        expect(page.main).toContain("src/&lt;evil&gt;.ts:14-18");
        expect(page.main).toContain("Unsafe &lt;script&gt;alert(1)&lt;/script&gt; sink");
        expect(page.main).not.toContain("<script>alert(1)</script>");
        expect(page.main).toContain("wx-pre");
        expect(page.main).toContain("wx-line-between");
        expect(page.main).toContain("+ Issue");
        expect(page.main).toContain("Investigate");
        expect(page.main).toContain('hx-post="/codeSafety/issue"');
        expect(page.main).toContain('hx-post="/codeSafety/investigate"');
        expect(page.main).toContain('<div id="finding-actions-0">');
        expect(page.main).not.toMatch(/<div id="finding-actions-0"[^>]*hx-/);
    });

    test("renders Write Guard OFF by default and checked when status.guardWrites is true", async () => {
        const ctxOff = makeCtx({
            status: async () => ({ ...sampleStatus(null), guardWrites: false }),
        });
        const pageOff = await routeGet(ctxOff, null, { req: new Request("http://127.0.0.1:3010/codeSafety") });
        expect(pageOff).not.toBeInstanceOf(Response);
        const offHtml = (pageOff as { title: string; main: string }).main;
        expect(offHtml).toContain("Write guard");
        expect(offHtml).not.toContain(">OFF<");
        expect(offHtml).not.toMatch(/name="enabled"[^>]*checked/);

        const ctxOn = makeCtx({
            status: async () => ({ ...sampleStatus(null), guardWrites: true }),
        });
        const pageOn = await routeGet(ctxOn, null, { req: new Request("http://127.0.0.1:3010/codeSafety") });
        expect(pageOn).not.toBeInstanceOf(Response);
        expect((pageOn as { title: string; main: string }).main).toMatch(/name="enabled"[^>]*checked/);
    });

    test("renders workspace switcher pills and live progress card when a scan is running", async () => {
        const wsMain = "/tmp/hyper-code2";
        const wsWingbox = "/tmp/wingbox";
        const ctx = makeCtx({
            status: async (o) => ({
                ...sampleStatus(null),
                workspace: o?.workspace ?? wsMain,
            }),
            byWorkspace: {
                [wsMain]: sampleGate({ workspace: wsMain, status: "pass", ok: true, counts: { total: 0, error: 0, warning: 0, info: 0 }, findings: [] }),
            },
            runningByWorkspace: {
                [wsWingbox]: {
                    workspace: wsWingbox,
                    mode: "full",
                    base: null,
                    startedAt: Date.now() - 4_000,
                    stage: "Indexing code graph...",
                    logs: ["[code-graph] Loaded 100 files", "Syntax pass <ok>"],
                },
            },
            sessionList: async () => [{ workspaceDir: wsMain }, { workspaceDir: wsWingbox }],
        });

        const req = new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent(wsWingbox)}`);
        const page = await expectPage(routeGet(ctx, null, { req }));

        expect(page.main).toContain('<nav aria-label="Workspaces">');
        expect(page.main).toContain(`/codeSafety?workspace=${encodeURIComponent(wsMain)}`);
        expect(page.main).toContain(`/codeSafety?workspace=${encodeURIComponent(wsWingbox)}`);
        expect(page.main).toContain('aria-current="page"');
        expect(page.main).toContain("Scanning…");
        expect(page.main).toContain(`hx-get="/codeSafety/progress?workspace=${encodeURIComponent(wsWingbox)}"`);
        expect(page.main).toContain('hx-trigger="every 1s"');
        expect(page.main).toContain('hx-target="this"');
        expect(page.main).toContain("Indexing &amp; running Wingbox gate (Full Scan)");
        expect(page.main).toContain("Syntax pass &lt;ok&gt;");
        expect(page.main).not.toContain("Syntax pass <ok>");
    });
});

describe("$route_progress_GET", () => {
    test("returns live polling progress card and Scanning overview while running, then stops polling once finished", async () => {
        const ws = "/tmp/wingbox";
        const ctx = makeCtx({
            status: async () => ({ ...sampleStatus(null), workspace: ws }),
            runningByWorkspace: {
                [ws]: {
                    workspace: ws,
                    mode: "full",
                    base: null,
                    startedAt: Date.now() - 5_000,
                    stage: "Indexing code graph...",
                    logs: ["[code-graph] Loaded 88 files", "Dispatch roots: <ctx.fns>"],
                },
            },
        });

        const req = new Request(`http://127.0.0.1:3010/codeSafety/progress?workspace=${encodeURIComponent(ws)}`);
        const runningRes = await routeProgressGet(ctx, null, { req });
        expect(runningRes.status).toBe(200);
        const runningHtml = await runningRes.text();
        expect(runningHtml).toContain(`hx-get="/codeSafety/progress?workspace=${encodeURIComponent(ws)}"`);
        expect(runningHtml).toContain('hx-trigger="every 1s"');
        expect(runningHtml).toContain('hx-swap="outerHTML"');
        expect(runningHtml).toContain('aria-busy="true"');
        expect(runningHtml).toContain("w-arc");
        expect(runningHtml).toContain("Indexing &amp; running Wingbox gate (Full Scan)");
        expect(runningHtml).toContain("Dispatch roots: &lt;ctx.fns&gt;");
        expect(runningHtml).not.toContain("<ctx.fns>");
        expect(runningHtml).toContain('<div id="code-safety-overview" hx-swap-oob="true">');
        expect(runningHtml).toContain("Scanning…");

        // Simulate completion: clear runningByWorkspace and store final result in byWorkspace.
        const st = ctx.state.codeSafety as {
            runningByWorkspace?: Record<string, MockRunningGate>;
            byWorkspace?: Record<string, MockGateResult>;
        };
        delete st.runningByWorkspace?.[ws];
        st.byWorkspace = { [ws]: sampleGate({ workspace: ws }) };

        const doneRes = await routeProgressGet(ctx, null, { req });
        expect(doneRes.status).toBe(200);
        const doneHtml = await doneRes.text();
        expect(doneHtml).toContain('<div id="code-safety-findings">');
        expect(doneHtml).not.toContain("hx-trigger=");
        expect(doneHtml).not.toMatch(/<div id="code-safety-findings"[^>]*hx-/);
        expect(doneHtml).toContain("SEC001");
        expect(doneHtml).toContain('<div id="code-safety-overview" hx-swap-oob="true">');
        expect(doneHtml).toContain("FAIL");
    });

    test("supports surface=card polling with elapsed seconds and stops polling into colored status dot on completion", async () => {
        const ws = "/tmp/card-repo";
        const ctx = makeCtx({
            runningByWorkspace: {
                [ws]: {
                    workspace: ws,
                    mode: "diff",
                    base: "HEAD",
                    startedAt: Date.now() - 3_200,
                    stage: "Running Wingbox checks...",
                    logs: [],
                },
            },
        });

        const req = new Request(`http://127.0.0.1:3010/codeSafety/progress?surface=card&workspace=${encodeURIComponent(ws)}`);
        const runningRes = await routeProgressGet(ctx, null, { req });
        expect(runningRes.status).toBe(200);
        const runningHtml = await runningRes.text();
        expect(runningHtml).toContain('id="code-safety-card-actions"');
        expect(runningHtml).toContain('aria-busy="true"');
        expect(runningHtml).toContain(`hx-get="/codeSafety/progress?surface=card&amp;workspace=${encodeURIComponent(ws)}"`);
        expect(runningHtml).toContain('hx-trigger="every 1s"');
        expect(runningHtml).toContain('hx-sync="this:drop"');
        expect(runningHtml).toContain('<progress class="cs-spinner');
        expect(runningHtml).toContain("Scanning…");
        expect(runningHtml).toMatch(/>[3-9]s<\/span>/);
        expect(runningHtml).toContain('data-state="scanning"');
        expect(runningHtml).not.toContain("aria-live=");

        // Complete with PASS -> pure green dot, no verbose "pass (N files)" text in visible label, polling stopped.
        const st = ctx.state.codeSafety as {
            runningByWorkspace?: Record<string, MockRunningGate>;
            byWorkspace?: Record<string, MockGateResult>;
        };
        delete st.runningByWorkspace?.[ws];
        st.byWorkspace = {
            [ws]: sampleGate({
                workspace: ws,
                ok: true,
                status: "pass",
                checkedFiles: 9,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findings: [],
            }),
        };

        const passRes = await routeProgressGet(ctx, null, { req });
        expect(passRes.status).toBe(200);
        const passHtml = await passRes.text();
        expect(passHtml).toContain('id="code-safety-card-actions"');
        expect(passHtml).not.toContain('aria-busy="true"');
        expect(passHtml).not.toContain('hx-trigger="every 1s"');
        expect(passHtml).toContain('hx-trigger="click delay:250ms"');
        expect(passHtml).toContain('hx-sync="this:drop"');
        expect(passHtml).toContain('hx-disabled-elt="this"');
        expect(passHtml).toContain("Run gate");
        expect(passHtml).toContain('data-state="pass"');
        expect(passHtml).toContain('title="Pass (9 files, 0 errors)"');
        expect(passHtml).toContain('aria-label="Open Code Safety — pass (9 files)"');
        expect(passHtml).not.toContain("cs-card-count");

        // Warn -> amber dot + compact count.
        st.byWorkspace = {
            [ws]: sampleGate({
                workspace: ws,
                ok: true,
                status: "warn",
                checkedFiles: 4,
                counts: { total: 3, error: 0, warning: 3, info: 0 },
            }),
        };
        const warnHtml = await (await routeProgressGet(ctx, null, { req })).text();
        expect(warnHtml).toContain('data-state="warn"');
        expect(warnHtml).toContain('<span class="cs-card-count font-mono text-3xs cs-tabular">3</span>');

        // Fail -> red dot + compact error count.
        st.byWorkspace = {
            [ws]: sampleGate({
                workspace: ws,
                ok: false,
                status: "fail",
                counts: { total: 2, error: 2, warning: 1, info: 0 },
            }),
        };
        const failHtml = await (await routeProgressGet(ctx, null, { req })).text();
        expect(failHtml).toContain('data-state="fail"');
        expect(failHtml).toContain('<span class="cs-card-count font-mono text-3xs cs-tabular">2</span>');
    });
});

describe("$route_toggle_POST", () => {
    test("handles checked checkbox submit -> ON and unchecked form submit -> OFF", async () => {
        const calls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: "/tmp/wingbox" }],
            toggleGuard: async (opts) => {
                calls.push(opts);
                return { guardWrites: Boolean(opts.enabled) };
            },
        });

        const checkedReq = new Request("http://127.0.0.1:3010/codeSafety/toggle", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "submitted=1&surface=dashboard&enabled=1",
        });
        const checkedRes = await routeTogglePost(ctx, null, { req: checkedReq });
        expect(checkedRes.status).toBe(200);
        const checkedHtml = await checkedRes.text();
        expect(checkedHtml).toContain('id="code-safety-guard-toggle"');
        expect(checkedHtml).toContain('for="code-safety-guard-input"');
        expect(checkedHtml).toContain('role="switch"');
        expect(checkedHtml).toContain("checked");
        expect(checkedHtml).not.toContain(">ON<");

        const uncheckedReq = new Request("http://127.0.0.1:3010/codeSafety/toggle", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "submitted=1&surface=chatcard",
        });
        const uncheckedRes = await routeTogglePost(ctx, null, { req: uncheckedReq });
        expect(uncheckedRes.status).toBe(200);
        const uncheckedHtml = await uncheckedRes.text();
        expect(uncheckedHtml).toContain('id="code-safety-chat-guard-toggle"');
        expect(uncheckedHtml).toContain('for="code-safety-chat-guard-input"');
        expect(uncheckedHtml).toContain("ph-shield-check");
        expect(uncheckedHtml).not.toContain(">OFF<");
        expect(uncheckedHtml).not.toMatch(/name="enabled"[^>]*checked/);

        const jsonReq = new Request("http://127.0.0.1:3010/codeSafety/toggle", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: true, workspace: "/tmp/wingbox" }),
        });
        const jsonRes = await routeTogglePost(ctx, null, { req: jsonReq });
        expect(jsonRes.status).toBe(200);
        const jsonHtml = await jsonRes.text();
        expect(jsonHtml).toContain("/tmp/wingbox");

        expect(calls).toEqual([
            { enabled: true },
            { enabled: false },
            { enabled: true, workspace: "/tmp/wingbox" },
        ]);
    });

    test("forwards workspace and appends OOB live progress when toggling ON starts a scan on dashboard", async () => {
        const ws = "/tmp/wingbox";
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: ws }],
            toggleGuard: async () => ({
                guardWrites: true,
                scanStarted: true,
                running: {
                    workspace: ws,
                    mode: "diff",
                    base: "HEAD",
                    startedAt: Date.now() - 1_000,
                    stage: "Indexing code graph...",
                    logs: ["[code-graph] Building index"],
                },
            }),
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/toggle", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: `submitted=1&surface=dashboard&enabled=1&workspace=${encodeURIComponent(ws)}`,
        });
        const res = await routeTogglePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('id="code-safety-guard-toggle"');
        expect(html).toContain('hx-swap-oob="outerHTML"');
        expect(html).toContain(`hx-get="/codeSafety/progress?workspace=${encodeURIComponent(ws)}"`);
        expect(html).toContain('hx-trigger="every 1s"');
        expect(html).toContain("Scanning…");
    });

    test("appends OOB live scanning card actions when toggling Write guard ON inside chat card", async () => {
        const ws = "/tmp/chat-toggle-ws";
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: ws }],
            toggleGuard: async () => ({
                guardWrites: true,
                scanStarted: true,
                running: {
                    workspace: ws,
                    mode: "diff",
                    base: "HEAD",
                    startedAt: Date.now() - 1_500,
                    stage: "Indexing code graph...",
                    logs: [],
                },
            }),
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/toggle", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: `submitted=1&surface=chatcard&enabled=1&workspace=${encodeURIComponent(ws)}`,
        });
        const res = await routeTogglePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('id="code-safety-chat-guard-toggle"');
        expect(html).toContain('hx-trigger="change delay:250ms"');
        expect(html).toContain('id="code-safety-card-actions"');
        expect(html).toContain('hx-swap-oob="outerHTML"');
        expect(html).toContain('aria-busy="true"');
        expect(html).toContain(`hx-get="/codeSafety/progress?surface=card&amp;workspace=${encodeURIComponent(ws)}"`);
        expect(html).toContain('hx-trigger="every 1s"');
        expect(html).toContain('<progress class="cs-spinner');
        expect(html).toContain("Scanning…");
        expect(html).toContain('data-state="scanning"');
        expect(html).not.toContain("aria-live=");
    });
});

describe("$route_run_POST", () => {
    test("runs gate synchronously when sync=true and returns escaped findings fragment", async () => {
        const calls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: "/tmp/repo" }],
            gate: async (opts) => {
                calls.push(opts);
                return sampleGate();
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/run", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "workspace=%2Ftmp%2Frepo&failOn=warning&sync=true",
        });

        const res = await routeRunPost(ctx, null, { req });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/html");
        const html = await res.text();
        expect(calls).toEqual([{ workspace: "/tmp/repo", failOn: "warning" }]);
        expect(html).toContain('<div id="code-safety-findings">');
        expect(html).toContain('<div id="code-safety-overview" hx-swap-oob="true">');
        expect(html).toContain("SEC001");
        expect(html).not.toContain("<script>alert(1)</script>");
    });

    test("splits comma-separated checks query param and runs all modes via non-blocking startGate by default (sync=true runs inline)", async () => {
        const gateCalls: Array<Record<string, unknown>> = [];
        const startCalls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: "/tmp/wingbox" }],
            gate: async (opts) => {
                gateCalls.push(opts);
                return sampleGate();
            },
            startGate: async (opts) => {
                startCalls.push(opts);
                return {
                    started: true,
                    running: {
                        workspace: String(opts.workspace ?? "/tmp/demo-repo"),
                        mode: opts.fullRepo ? "full" : "diff",
                        base: typeof opts.base === "string" ? opts.base : null,
                        startedAt: Date.now(),
                        stage: "Indexing code graph...",
                        logs: [],
                    },
                };
            },
        });

        const queryReq = new Request("http://127.0.0.1:3010/codeSafety/run?checks=arch,%20security&base=origin/main", {
            method: "POST",
        });
        const queryRes = await routeRunPost(ctx, null, { req: queryReq });
        expect(queryRes.status).toBe(200);
        expect(await queryRes.text()).toContain("Indexing &amp; running Wingbox gate (Diff (origin/main))");

        const syncReq = new Request("http://127.0.0.1:3010/codeSafety/run?checks=arch,%20security&base=origin/main&sync=true", {
            method: "POST",
        });
        const syncRes = await routeRunPost(ctx, null, { req: syncReq });
        expect(syncRes.status).toBe(200);
        expect(await syncRes.text()).toContain("SEC001");

        const jsonReq = new Request("http://127.0.0.1:3010/codeSafety/run", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ checks: ["arch", "wiring"], base: "HEAD", fullRepo: true, workspace: "/tmp/wingbox" }),
        });
        const jsonRes = await routeRunPost(ctx, null, { req: jsonReq });
        expect(jsonRes.status).toBe(200);
        const jsonHtml = await jsonRes.text();
        expect(jsonHtml).toContain('hx-trigger="every 1s"');
        expect(jsonHtml).toContain("/codeSafety/progress?workspace=%2Ftmp%2Fwingbox");
        expect(jsonHtml).toContain("Scanning…");

        const formFullReq = new Request("http://127.0.0.1:3010/codeSafety/run", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "fullRepo=true",
        });
        const formFullRes = await routeRunPost(ctx, null, { req: formFullReq });
        expect(formFullRes.status).toBe(200);
        expect(await formFullRes.text()).toContain("Indexing &amp; running Wingbox gate (Full Scan)");

        expect(gateCalls).toEqual([
            { base: "origin/main", checks: ["arch", "security"] },
        ]);
        expect(startCalls).toEqual([
            { base: "origin/main", checks: ["arch", "security"] },
            { workspace: "/tmp/wingbox", base: "HEAD", checks: ["arch", "wiring"], fullRepo: true },
            { fullRepo: true },
        ]);
    });

    test("returns live progress card immediately when a scan is already running for the workspace", async () => {
        const ws = "/tmp/wingbox";
        const ctx = makeCtx({
            runningByWorkspace: {
                [ws]: {
                    workspace: ws,
                    mode: "full",
                    base: null,
                    startedAt: Date.now() - 2_000,
                    stage: "Running Wingbox checks...",
                    logs: ["Checking arch rules"],
                },
            },
            gate: async () => {
                throw new Error("should not call gate while already running");
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/run", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: `workspace=${encodeURIComponent(ws)}`,
        });
        const res = await routeRunPost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('hx-trigger="every 1s"');
        expect(html).toContain("Checking arch rules");
        expect(html).toContain('hx-post="/codeSafety/cancel"');
    });

    test("handles thrown startGate and sync gate errors gracefully without crashing", async () => {
        const ctxAsync = makeCtx({
            startGate: async () => {
                throw new Error("boom <img src=x>");
            },
        });
        const asyncRes = await routeRunPost(ctxAsync, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/run", { method: "POST" }),
        });
        expect(asyncRes.status).toBe(200);
        const asyncHtml = await asyncRes.text();
        expect(asyncHtml).toContain("Gate run failed");
        expect(asyncHtml).toContain("boom &lt;img src=x&gt;");
        expect(asyncHtml).not.toContain("<img src=x>");

        const ctxSync = makeCtx({
            gate: async () => {
                throw new Error("sync-boom <img src=y>");
            },
        });
        const syncRes = await routeRunPost(ctxSync, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/run?sync=true", { method: "POST" }),
        });
        expect(syncRes.status).toBe(200);
        const syncHtml = await syncRes.text();
        expect(syncHtml).toContain("Gate run failed");
        expect(syncHtml).toContain("sync-boom &lt;img src=y&gt;");
        expect(syncHtml).not.toContain("<img src=y>");
    });

    test("supports surface=card live progress response, throttled cooldown no-flicker response, and error recovery", async () => {
        const ws = "/tmp/card-run-ws";
        const startCalls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: ws }],
            startGate: async (opts) => {
                startCalls.push(opts);
                return {
                    started: true,
                    running: {
                        workspace: ws,
                        mode: "diff",
                        base: "HEAD",
                        startedAt: Date.now(),
                        stage: "Indexing code graph...",
                        logs: [],
                    },
                };
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/run", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: `surface=card&workspace=${encodeURIComponent(ws)}`,
        });
        const res = await routeRunPost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(startCalls).toEqual([{ workspace: ws }]);
        expect(html).toContain('id="code-safety-card-actions"');
        expect(html).toContain('aria-busy="true"');
        expect(html).toContain(`hx-get="/codeSafety/progress?surface=card&amp;workspace=${encodeURIComponent(ws)}"`);
        expect(html).toContain('hx-trigger="every 1s"');
        expect(html).toContain('<progress class="cs-spinner');
        expect(html).toContain("Scanning…");
        expect(html).toContain("disabled");
        expect(html).toContain('data-state="scanning"');
        expect(html).not.toContain("aria-live=");

        // Throttled duplicate click returns idle card with fresh cached result and no polling flicker.
        const throttledCtx = makeCtx({
            byWorkspace: {
                [ws]: sampleGate({
                    workspace: ws,
                    ok: true,
                    status: "pass",
                    checkedFiles: 6,
                    counts: { total: 0, error: 0, warning: 0, info: 0 },
                    findings: [],
                }),
            },
            startGate: async () => ({
                started: false,
                throttled: true,
                running: {
                    workspace: ws,
                    mode: "diff",
                    base: "HEAD",
                    startedAt: Date.now() - 100,
                    stage: "Completed",
                    logs: [],
                },
            }),
        });
        const throttledRes = await routeRunPost(throttledCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/run", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `surface=card&workspace=${encodeURIComponent(ws)}`,
            }),
        });
        const throttledHtml = await throttledRes.text();
        expect(throttledHtml).toContain('id="code-safety-card-actions"');
        expect(throttledHtml).not.toContain('hx-trigger="every 1s"');
        expect(throttledHtml).not.toContain('aria-busy="true"');
        expect(throttledHtml).toContain('data-state="pass"');
        expect(throttledHtml).toContain("Run gate");

        // Error in startGate on card surface returns re-enabled button and fail status dot.
        const errCtx = makeCtx({
            sessionList: async () => [{ workspaceDir: ws }],
            startGate: async () => {
                throw new Error("spawn <err>");
            },
        });
        const errHtml = await (await routeRunPost(errCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/run", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `surface=card&workspace=${encodeURIComponent(ws)}`,
            }),
        })).text();
        expect(errHtml).toContain('data-state="fail"');
        expect(errHtml).toContain("Gate run failed: spawn &lt;err&gt;");
        expect(errHtml).toContain("Run gate");
        expect(errHtml).not.toContain('hx-trigger="every 1s"');
    });
});

describe("$route_cancel_POST", () => {
    test("calls cancelGate, stops polling, and renders cancelled state without hx-trigger", async () => {
        const ws = "/tmp/wingbox";
        const cancelCalls: Array<{ workspace?: string }> = [];
        const ctx = makeCtx({
            runningByWorkspace: {
                [ws]: {
                    workspace: ws,
                    mode: "full",
                    base: null,
                    startedAt: Date.now() - 3_000,
                    stage: "Running Wingbox checks...",
                    logs: [],
                },
            },
        });
        (ctx.fns as unknown as { codeSafety: Record<string, unknown> }).codeSafety.cancelGate = async (o: { workspace?: string }) => {
            cancelCalls.push(o);
            const st = ctx.state.codeSafety as types.codeSafety.State;
            if (st.runningByWorkspace) delete st.runningByWorkspace[ws];
            return { cancelled: true, workspace: ws };
        };

        const req = new Request("http://127.0.0.1:3010/codeSafety/cancel", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: `workspace=${encodeURIComponent(ws)}`,
        });
        const res = await routeCancelPost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(cancelCalls).toEqual([{ workspace: ws }]);
        expect(html).toContain('data-tone="neutral">CANCELLED</span>');
        expect(html).toContain("Scan cancelled");
        expect(html).not.toContain("Gate execution issue");
        expect(html).not.toContain("hx-trigger=");
        expect(html).toContain('id="code-safety-overview" hx-swap-oob="true"');
    });
});

describe("$route_impact_POST", () => {
    test("returns validation message when target is missing", async () => {
        const ctx = makeCtx();
        const req = new Request("http://127.0.0.1:3010/codeSafety/impact", { method: "POST" });
        const res = await routeImpactPost(ctx, null, { req });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Target required");
    });

    test("renders impacted files and escaped caller snippets", async () => {
        const calls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            impact: async (opts) => {
                calls.push(opts);
                return {
                    ok: true,
                    target: "src/agent/run.ts",
                    normalizedTarget: "src/agent/run.ts",
                    workspace: "/tmp/demo-repo",
                    depth: 3,
                    dispatchRoots: ["ctx.fns"],
                    dispatchRootsInConfig: true,
                    directCount: 1,
                    totalCount: 1,
                    impactedFiles: [{ file: "src/agent/workerLoop.ts", depth: 1, via: "call", through: null }],
                    callers: [{
                        callerQualified: "agent.workerLoop",
                        callerModule: "agent",
                        callerFn: "workerLoop",
                        targetQualified: "agent.run",
                        file: "src/agent/workerLoop.ts",
                        line: 88,
                        col: 5,
                        depth: 1,
                        via: "dispatch",
                        snippet: "run(<b>unsafe</b>)",
                    }],
                    suggestions: [],
                };
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/impact", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "target=src%2Fagent%2Frun.ts&depth=3",
        });
        const res = await routeImpactPost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(calls).toEqual([{ target: "src/agent/run.ts", depth: 3 }]);
        expect(html).toContain('wx-truncate');
        expect(html).toContain('title="src/agent/run.ts"');
        expect(html).toContain("src/agent/workerLoop.ts:88");
        expect(html).toContain("run(&lt;b&gt;unsafe&lt;/b&gt;)");
        expect(html).not.toContain("<b>unsafe</b>");
    });
});

describe("$route_issue_POST", () => {
    test("returns danger badge when required finding fields are missing", async () => {
        const ctx = makeCtx();
        const req = new Request("http://127.0.0.1:3010/codeSafety/issue", { method: "POST" });
        const res = await routeIssuePost(ctx, null, { req });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Missing finding fields");
    });

    test("creates issue and renders clickable issue link plus Investigate action", async () => {
        const calls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            createIssue: async (opts) => {
                calls.push(opts);
                return {
                    ok: true,
                    created: true,
                    issueId: "GEN-77",
                    issueHref: "/issues/GEN-77",
                    title: "[Wingbox SEC001] src/app.ts:14",
                };
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/issue", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "ruleId=SEC001&family=security&severity=error&file=src%2Fapp.ts&line=14&message=Unsafe+sink&rowId=0",
        });
        const res = await routeIssuePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(calls).toEqual([{
            ruleId: "SEC001",
            family: "security",
            severity: "error",
            file: "src/app.ts",
            line: 14,
            message: "Unsafe sink",
        }]);
        expect(html).toContain('href="/issues/GEN-77"');
        expect(html).toContain("Created GEN-77");
        expect(html).toContain('hx-post="/codeSafety/investigate"');
        expect(html).toContain('hx-target="#finding-actions-0"');
    });

    test("escapes error message when createIssue fails", async () => {
        const ctx = makeCtx({
            createIssue: async () => ({
                ok: false,
                created: false,
                issueId: null,
                issueHref: null,
                title: "",
                error: "issues <module> missing",
            }),
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/issue", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ruleId: "SEC001", file: "src/a.ts", line: 3, message: "Bad" }),
        });
        const res = await routeIssuePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("Issue failed");
        expect(html).toContain("issues &lt;module&gt; missing");
        expect(html).not.toContain("<module>");
    });
});

describe("$route_investigate_POST", () => {
    test("returns danger badge when required finding fields are missing", async () => {
        const ctx = makeCtx();
        const req = new Request("http://127.0.0.1:3010/codeSafety/investigate", { method: "POST" });
        const res = await routeInvestigatePost(ctx, null, { req });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Missing finding fields");
    });

    test("launches investigation and renders clickable links to both Issue and Agent", async () => {
        const calls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            investigate: async (opts) => {
                calls.push(opts);
                return {
                    ok: true,
                    issueId: "GEN-88",
                    issueHref: "/issues/GEN-88",
                    agentId: "ag-123",
                    agentHref: "/agent/ag-123",
                };
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/investigate", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: "ruleId=ARCH002&family=arch&severity=warning&file=src%2Frouter.ts&line=42&message=Layer+crossed",
        });
        const res = await routeInvestigatePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(calls).toEqual([{
            ruleId: "ARCH002",
            family: "arch",
            severity: "warning",
            file: "src/router.ts",
            line: 42,
            message: "Layer crossed",
            createIssue: true,
        }]);
        expect(html).toContain('href="/issues/GEN-88"');
        expect(html).toContain('href="/agent/ag-123"');
        expect(html).toContain("Open agent -&gt;");
    });

    test("escapes error message when investigate throws", async () => {
        const ctx = makeCtx({
            investigate: async () => {
                throw new Error("no <model> configured");
            },
        });
        const req = new Request("http://127.0.0.1:3010/codeSafety/investigate", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ruleId: "SEC001", file: "src/a.ts", line: 9, message: "Bad" }),
        });
        const res = await routeInvestigatePost(ctx, null, { req });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("Investigate failed");
        expect(html).toContain("no &lt;model&gt; configured");
        expect(html).not.toContain("<model>");
    });
});

describe("$chatbadge_safety", () => {
    const fakeRenderCtx = {
        agent: { id: "a1", workspaceDir: "/tmp/demo-repo" },
        parent: null,
        inheritedCount: 0,
    } as unknown as types.chat.RenderContext;

    test("returns null when lastGate is empty and never calls Wingbox", () => {
        const ctx = makeCtx({
            lastGate: null,
            gate: async () => {
                throw new Error("badge must not run gate");
            },
            status: async () => {
                throw new Error("badge must not run status");
            },
        });
        expect(chatBadge.render(ctx, null, fakeRenderCtx)).toBeNull();
    });

    test("renders danger badge on failed gate, pass badge on clean gate, and isolates per-workspace / scanning state", () => {
        const failCtx = makeCtx({ lastGate: sampleGate() });
        const failItem = chatBadge.render(failCtx, null, fakeRenderCtx);
        expect(failItem).toMatchObject({
            icon: "ph-shield-warning",
            label: "1 err",
            href: "/codeSafety?workspace=%2Ftmp%2Fdemo-repo",
            tone: "danger",
        });

        const passCtx = makeCtx({
            lastGate: sampleGate({
                ok: true,
                status: "pass",
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findings: [],
            }),
        });
        const passItem = chatBadge.render(passCtx, null, fakeRenderCtx);
        expect(passItem).toMatchObject({
            icon: "ph-shield-check",
            label: "Pass",
            href: "/codeSafety?workspace=%2Ftmp%2Fdemo-repo",
            tone: "default",
        });

        // Different workspace must NOT inherit another workspace's lastGate.
        const otherRenderCtx = {
            agent: { id: "a2", workspaceDir: "/tmp/other-repo" },
            parent: null,
            inheritedCount: 0,
        } as unknown as types.chat.RenderContext;
        expect(chatBadge.render(failCtx, null, otherRenderCtx)).toBeNull();

        // Active running scan shows Scanning… badge linked to that workspace.
        const scanningCtx = makeCtx({
            runningByWorkspace: {
                "/tmp/other-repo": {
                    workspace: "/tmp/other-repo",
                    mode: "full",
                    base: null,
                    startedAt: Date.now() - 2_000,
                    stage: "Indexing code graph...",
                    logs: [],
                },
            },
        });
        expect(chatBadge.render(scanningCtx, null, otherRenderCtx)).toMatchObject({
            icon: "ph-spinner",
            label: "Scanning…",
            href: "/codeSafety?workspace=%2Ftmp%2Fother-repo",
            tone: "primary",
        });
    });

    test("auto-starts non-blocking gate when Write guard is ON and Wingbox is available, deduplicating repeats and skipping cancelled", () => {
        const ws = "/tmp/wingbox-ws";
        const renderCtx = {
            agent: { id: "a3", workspaceDir: ws },
            parent: null,
            inheritedCount: 0,
        } as unknown as types.chat.RenderContext;

        const startCalls: Array<Record<string, unknown>> = [];
        const ctx = makeCtx({
            lastGate: null,
            lastBin: { available: true, version: "0.26.1", binSource: "path" },
            guardWritesState: true,
            startGate: async (opts) => {
                startCalls.push(opts);
                const st = ctx.state.codeSafety as types.codeSafety.State;
                const run = {
                    workspace: ws,
                    mode: "diff" as const,
                    base: "HEAD",
                    startedAt: Date.now(),
                    stage: "Indexing code graph...",
                    logs: [],
                };
                st.runningByWorkspace = { ...(st.runningByWorkspace ?? {}), [ws]: run };
                return { started: true, running: run };
            },
        });

        const first = chatBadge.render(ctx, null, renderCtx);
        const second = chatBadge.render(ctx, null, renderCtx);
        expect(first).toMatchObject({ icon: "ph-spinner", label: "Scanning…", tone: "primary" });
        expect(second).toMatchObject({ icon: "ph-spinner", label: "Scanning…", tone: "primary" });
        expect(startCalls).toEqual([{ workspace: ws }]);

        // Does NOT auto-start when Write guard is OFF or workspace was explicitly cancelled.
        const guardOffCalls: Array<Record<string, unknown>> = [];
        const guardOffCtx = makeCtx({
            lastBin: { available: true, version: "0.26.1", binSource: "path" },
            guardWritesState: false,
            startGate: async (opts) => {
                guardOffCalls.push(opts);
                throw new Error("should not start when guardWrites is false");
            },
        });
        expect(chatBadge.render(guardOffCtx, null, renderCtx)).toBeNull();
        expect(guardOffCalls).toHaveLength(0);

        const cancelledCtx = makeCtx({
            lastBin: { available: true, version: "0.26.1", binSource: "path" },
            guardWritesState: true,
            cancelledByWorkspace: { [ws]: true },
            startGate: async () => {
                throw new Error("should not start when cancelled");
            },
        });
        expect(chatBadge.render(cancelledCtx, null, renderCtx)).toBeNull();

        // Default opt-in (guardWrites unset): passive chat badge render NEVER probes Wingbox or starts a gate.
        const defaultOptInCtx = makeCtx({
            resolveBin: async () => {
                throw new Error("must not probe Wingbox on passive render when guardWrites defaults to false");
            },
            startGate: async () => {
                throw new Error("must not startGate on passive render when guardWrites defaults to false");
            },
        });
        expect(chatBadge.render(defaultOptInCtx, null, renderCtx)).toBeNull();
    });

    test("hydrates persisted gate result from disk cache after in-memory state reset", () => {
        const dir = mkdtempSync(join(tmpdir(), "cs-badge-cache-"));
        try {
            const cacheFile = join(dir, "code-safety-cache.json");
            const ws = "/tmp/persisted-repo";
            const persisted = sampleGate({
                workspace: ws,
                status: "pass",
                ok: true,
                checkedFiles: 7,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findings: [],
            });
            writeFileSync(cacheFile, JSON.stringify({
                version: 1,
                lastGate: persisted,
                byWorkspace: { [ws]: persisted },
            }), "utf8");

            const ctx = makeCtx({ env: { CODE_SAFETY_CACHE_FILE: cacheFile } });
            const item = chatBadge.render(ctx, null, {
                agent: { id: "a4", workspaceDir: ws },
                parent: null,
                inheritedCount: 0,
            } as unknown as types.chat.RenderContext);
            expect(item).toMatchObject({ icon: "ph-shield-check", label: "Pass", tone: "default" });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("$chatcard_controls", () => {
    const fakeRenderCtx = {
        agent: { id: "a1", workspaceDir: "/tmp/demo-repo" },
        parent: null,
        inheritedCount: 0,
    } as unknown as types.chat.RenderContext;

    test("renders debounced Write guard toggle, inline Run gate button, and colored status dot without executing Wingbox", async () => {
        const ctx = makeCtx({
            lastGate: sampleGate(),
            guardWritesSetting: false,
            gate: async () => {
                throw new Error("card must not execute gate on render");
            },
        });
        const card = await chatCard.render(ctx, null, fakeRenderCtx);
        expect(card.html).toContain("Write guard");
        expect(card.html).toContain('for="code-safety-chat-guard-input"');
        expect(card.html).toContain("ph-shield-check");
        expect(card.html).toContain('hx-post="/codeSafety/toggle"');
        expect(card.html).toContain('hx-trigger="change delay:250ms"');
        expect(card.html).toContain("/tmp/demo-repo");
        expect(card.html).not.toContain(">OFF<");
        expect(card.html).not.toMatch(/name="enabled"[^>]*checked/);
        expect(card.rows).toHaveLength(0);
        expect(card.html).toContain('id="code-safety-card-actions"');
        expect(card.html).toContain('hx-post="/codeSafety/run"');
        expect(card.html).toContain('hx-target="#code-safety-card-actions"');
        expect(card.html).toContain('hx-swap="outerHTML"');
        expect(card.html).toContain('hx-trigger="click delay:250ms"');
        expect(card.html).toContain('hx-sync="this:drop"');
        expect(card.html).toContain('hx-disabled-elt="this"');
        expect(card.html).toContain('&quot;surface&quot;:&quot;card&quot;');
        expect(card.html).toContain("Run gate");
        expect(card.html).toContain('href="/codeSafety?workspace=%2Ftmp%2Fdemo-repo"');
        expect(card.html).toContain("Open Code Safety");
        expect(card.html).toContain('data-state="fail"');
        expect(card.html).toContain('<span class="cs-card-count font-mono text-3xs cs-tabular">1</span>');

        // Pass renders a pure green status dot with full details in title/aria-label and no verbose text.
        const passCtx = makeCtx({
            lastGate: sampleGate({
                ok: true,
                status: "pass",
                checkedFiles: 12,
                counts: { total: 0, error: 0, warning: 0, info: 0 },
                findings: [],
            }),
            guardWritesSetting: false,
        });
        const passCard = await chatCard.render(passCtx, null, fakeRenderCtx);
        expect(passCard.html).toContain('data-state="pass"');
        expect(passCard.html).toContain('title="Pass (12 files, 0 errors)"');
        expect(passCard.html).toContain('aria-label="Open Code Safety — pass (12 files)"');
        expect(passCard.html).not.toContain(">pass (12 files)<");
        expect(passCard.html).not.toContain("cs-card-count");
    });

    test("renders live polling spinner when workspace scan is running and isolates per-workspace status", async () => {
        const wsWingbox = "/tmp/wingbox";
        const wingboxCtx = {
            agent: { id: "b", workspaceDir: wsWingbox },
            parent: null,
            inheritedCount: 0,
        } as unknown as types.chat.RenderContext;

        const runningCtx = makeCtx({
            lastGate: sampleGate({ workspace: "/tmp/demo-repo" }),
            runningByWorkspace: {
                [wsWingbox]: {
                    workspace: wsWingbox,
                    mode: "diff",
                    base: "HEAD",
                    startedAt: Date.now() - 2_000,
                    stage: "Indexing code graph...",
                    logs: [],
                },
            },
        });
        const runningCard = await chatCard.render(runningCtx, null, wingboxCtx);
        expect(runningCard.html).toContain('aria-busy="true"');
        expect(runningCard.html).toContain(`hx-get="/codeSafety/progress?surface=card&amp;workspace=${encodeURIComponent(wsWingbox)}"`);
        expect(runningCard.html).toContain('hx-trigger="every 1s"');
        expect(runningCard.html).toContain('<progress class="cs-spinner');
        expect(runningCard.html).toContain("Scanning…");
        expect(runningCard.html).toContain('data-state="scanning"');
        expect(runningCard.html).toContain(`href="/codeSafety?workspace=${encodeURIComponent(wsWingbox)}"`);
        expect(runningCard.html).not.toContain("aria-live=");

        const idleOtherCtx = makeCtx({
            lastGate: sampleGate({ workspace: "/tmp/demo-repo" }),
            guardWritesSetting: false,
        });
        const idleCard = await chatCard.render(idleOtherCtx, null, wingboxCtx);
        expect(idleCard.html).toContain('data-state="idle"');
        expect(idleCard.html).toContain('title="Not run yet"');
        expect(idleCard.html).not.toContain('hx-trigger="every 1s"');
    });

    test("auto-starts non-blocking gate when Write guard is ON and cached lastBin is available, and never blocks render awaiting resolveBin", async () => {
        const wsWingbox = "/tmp/wingbox-auto";
        const wingboxCtx = {
            agent: { id: "b2", workspaceDir: wsWingbox },
            parent: null,
            inheritedCount: 0,
        } as unknown as types.chat.RenderContext;

        const startCalls: Array<Record<string, unknown>> = [];
        const autoCtx = makeCtx({
            guardWritesSetting: true,
            lastBin: { available: true, version: "0.26.1", binSource: "path" },
            startGate: async (opts) => {
                startCalls.push(opts);
                const run = {
                    workspace: wsWingbox,
                    mode: "diff" as const,
                    base: "HEAD",
                    startedAt: Date.now(),
                    stage: "Indexing code graph...",
                    logs: [],
                };
                const st = autoCtx.state.codeSafety as types.codeSafety.State;
                st.runningByWorkspace = { ...(st.runningByWorkspace ?? {}), [wsWingbox]: run };
                return { started: true, running: run };
            },
        });

        const card1 = await chatCard.render(autoCtx, null, wingboxCtx);
        const card2 = await chatCard.render(autoCtx, null, wingboxCtx);
        expect(card1.html).toContain("Scanning…");
        expect(card1.html).toContain('hx-trigger="every 1s"');
        expect(card2.html).toContain("Scanning…");
        expect(startCalls).toEqual([{ workspace: wsWingbox }]);

        // Cold boot with slow resolveBin must NOT block chat card render (TTFB < 50ms); probes in background instead.
        const coldCalls: Array<Record<string, unknown>> = [];
        const coldCtx = makeCtx({
            guardWritesSetting: true,
            resolveBin: async () => {
                await Bun.sleep(120);
                return {
                    available: true,
                    cmd: ["wingbox"],
                    display: "wingbox",
                    source: "path",
                    version: "0.26.1",
                };
            },
            startGate: async (opts) => {
                coldCalls.push(opts);
                return {
                    started: true,
                    running: {
                        workspace: wsWingbox,
                        mode: "diff",
                        base: "HEAD",
                        startedAt: Date.now(),
                        stage: "Indexing code graph...",
                        logs: [],
                    },
                };
            },
        });
        const t0 = Date.now();
        const coldCard = await chatCard.render(coldCtx, null, wingboxCtx);
        expect(Date.now() - t0).toBeLessThan(60);
        expect(coldCard.html).toContain('id="code-safety-card-actions"');
        await Bun.sleep(160);
        expect(coldCalls).toEqual([{ workspace: wsWingbox }]);

        // Explicit cancel stays calm and does not auto-restart.
        const cancelledCtx = makeCtx({
            guardWritesSetting: true,
            lastBin: { available: true, version: "0.26.1", binSource: "path" },
            cancelledByWorkspace: { [wsWingbox]: true },
            startGate: async () => {
                throw new Error("must not restart cancelled scan");
            },
        });
        const cancelledCard = await chatCard.render(cancelledCtx, null, wingboxCtx);
        expect(cancelledCard.html).toContain('data-state="idle"');
        expect(cancelledCard.html).toContain('title="Last scan cancelled"');
        expect(cancelledCard.html).not.toContain('hx-trigger="every 1s"');

        // Default opt-in (guardWrites unset): passive chat card render renders unchecked toggle and NEVER probes Wingbox or starts a gate.
        const defaultOptInCardCtx = makeCtx({
            resolveBin: async () => {
                throw new Error("must not probe Wingbox on passive chat card render when guardWrites defaults to false");
            },
            startGate: async () => {
                throw new Error("must not startGate on passive chat card render when guardWrites defaults to false");
            },
        });
        const defaultCard = await chatCard.render(defaultOptInCardCtx, null, wingboxCtx);
        expect(defaultCard.html).not.toMatch(/name="enabled"[^>]*checked/);
        expect(defaultCard.html).toContain('data-state="idle"');
        expect(defaultCard.html).not.toContain('hx-trigger="every 1s"');
    });
});

describe("HTTP workspace allowlist", () => {
    test("rejects arbitrary unregistered host paths like /etc and /tmp/unregistered with HTTP 400 on all 6 routes", async () => {
        const ctx = makeCtx({
            sessionList: async () => [{ workspaceDir: "/tmp/registered-agent-ws" }],
            projectList: async () => [{ defaultDir: "/tmp/registered-project-ws", defaultHost: "" }],
            status: async () => {
                throw new Error("status must not be called for unregistered workspace");
            },
            startGate: async () => {
                throw new Error("startGate must not be called for unregistered workspace");
            },
            gate: async () => {
                throw new Error("gate must not be called for unregistered workspace");
            },
            impact: async () => {
                throw new Error("impact must not be called for unregistered workspace");
            },
            toggleGuard: async () => {
                throw new Error("toggleGuard must not be called for unregistered workspace");
            },
        });
        (ctx.fns as unknown as { codeSafety: Record<string, unknown> }).codeSafety.cancelGate = async () => {
            throw new Error("cancelGate must not be called for unregistered workspace");
        };

        for (const badPath of ["/etc", "/tmp/unregistered"]) {
            const getRes = await routeGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent(badPath)}`),
            });
            expect(getRes).toBeInstanceOf(Response);
            expect((getRes as Response).status).toBe(400);

            const runRes = await routeRunPost(ctx, null, {
                req: new Request("http://127.0.0.1:3010/codeSafety/run", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: `workspace=${encodeURIComponent(badPath)}`,
                }),
            });
            expect(runRes.status).toBe(400);

            const impactRes = await routeImpactPost(ctx, null, {
                req: new Request("http://127.0.0.1:3010/codeSafety/impact", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: `target=src/app.ts&workspace=${encodeURIComponent(badPath)}`,
                }),
            });
            expect(impactRes.status).toBe(400);

            const progressRes = await routeProgressGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/progress?workspace=${encodeURIComponent(badPath)}`),
            });
            expect(progressRes.status).toBe(400);

            const toggleRes = await routeTogglePost(ctx, null, {
                req: new Request("http://127.0.0.1:3010/codeSafety/toggle", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: `submitted=1&enabled=1&workspace=${encodeURIComponent(badPath)}`,
                }),
            });
            expect(toggleRes.status).toBe(400);

            const cancelRes = await routeCancelPost(ctx, null, {
                req: new Request("http://127.0.0.1:3010/codeSafety/cancel", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: `workspace=${encodeURIComponent(badPath)}`,
                }),
            });
            expect(cancelRes.status).toBe(400);

            const mapGetRes = await routeMapGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/map?workspace=${encodeURIComponent(badPath)}`),
            });
            expect(mapGetRes.status).toBe(400);

            const mapPostRes = await routeMapPost(ctx, null, {
                req: new Request("http://127.0.0.1:3010/codeSafety/map", {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: `workspace=${encodeURIComponent(badPath)}`,
                }),
            });
            expect(mapPostRes.status).toBe(400);
        }

        // Registered project workspace is accepted on GET /codeSafety.
        const projectCtx = makeCtx({
            projectList: async () => [{ defaultDir: "/tmp/registered-project-ws", defaultHost: "" }],
        });
        const okPage = await routeGet(projectCtx, null, {
            req: new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent("/tmp/registered-project-ws")}`),
        });
        expect(okPage).not.toBeInstanceOf(Response);
        expect((okPage as { title: string; main: string }).title).toBe("Code Safety");
    });
});

describe("$widget_safety", () => {
    test("has ttl: 60 and renders empty state without calling Wingbox", () => {
        expect(widget.ttl).toBe(60);
        const ctx = makeCtx({
            lastGate: null,
            gate: async () => {
                throw new Error("widget must not run gate");
            },
        });
        const out = widget.render(ctx, null, { size: "M", config: {} });
        expect(out.items).toHaveLength(1);
        expect(out.items?.[0]?.href).toBe("/codeSafety");
    });

    test("renders cached gate summary and findings bounded by widget size", () => {
        const ctx = makeCtx({ lastGate: sampleGate() });
        const out = widget.render(ctx, null, { size: "S", config: {} });
        expect(out.items?.[0]?.label).toContain("Gate failed: 1 err, 1 warn");
        expect(out.items?.[0]?.href).toBe("/codeSafety");
        expect(out.items?.length).toBe(3);
        expect(out.items?.[1]?.label).toContain("SEC001");
        expect(out.items?.[1]?.hint).toBe("src/<evil>.ts:14");
    });
});

describe("3D Surfaces & Layers Map routes and UI", () => {
    test("GET /codeSafety/map serves existing .wingbox/map.html (200), returns 404 when missing, and rejects unregistered or symlink-escaped paths (400)", async () => {
        const ws = mkdtempSync(join(tmpdir(), "cs-map-get-ws-"));
        const outside = mkdtempSync(join(tmpdir(), "cs-map-get-outside-"));
        try {
            const ctx = makeCtx({
                projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            });

            // Missing map.html -> HTTP 404 with clean HTML placeholder
            const missingRes = await routeMapGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/map?workspace=${encodeURIComponent(ws)}`),
            });
            expect(missingRes.status).toBe(404);
            expect(missingRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
            expect(missingRes.headers.get("cache-control")).toBe("no-store");
            const missingBody = await missingRes.text();
            expect(missingBody).toContain("Build 3D Map");
            expect(missingBody).toContain("wingbox build");

            // Existing .wingbox/map.html -> HTTP 200 with offline HTML and Cache-Control: no-store
            mkdirSync(join(ws, ".wingbox"), { recursive: true });
            const sampleMapHtml = '<!DOCTYPE html><html lang="en"><head><title>Wingbox 3D Map</title></head><body><canvas id="surfaces-3d"></canvas></body></html>';
            writeFileSync(join(ws, ".wingbox", "map.html"), sampleMapHtml, "utf8");

            const okRes = await routeMapGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/map?workspace=${encodeURIComponent(ws)}`),
            });
            expect(okRes.status).toBe(200);
            expect(okRes.headers.get("content-type")).toBe("text/html; charset=utf-8");
            expect(okRes.headers.get("cache-control")).toBe("no-store");
            expect(okRes.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
            expect(await okRes.text()).toBe(sampleMapHtml);

            // Symlink escaping .wingbox/ -> HTTP 400
            const secretPath = join(outside, "secret.html");
            writeFileSync(secretPath, "<html>outside</html>", "utf8");
            rmSync(join(ws, ".wingbox", "map.html"));
            symlinkSync(secretPath, join(ws, ".wingbox", "map.html"));

            const escapeRes = await routeMapGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/map?workspace=${encodeURIComponent(ws)}`),
            });
            expect(escapeRes.status).toBe(400);

            // Unregistered workspace -> HTTP 400
            const unregRes = await routeMapGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/map?workspace=${encodeURIComponent("/tmp/not-registered-ws")}`),
            });
            expect(unregRes.status).toBe(400);
        } finally {
            rmSync(ws, { recursive: true, force: true });
            rmSync(outside, { recursive: true, force: true });
        }
    });

    test("POST /codeSafety/map invokes buildMap for validated workspace, returns updated viewer fragment, and rejects unregistered workspace", async () => {
        const ws = "/tmp/registered-map-post-ws";
        const buildCalls: Array<{ workspace?: string }> = [];
        const ctx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            buildMap: async (opts) => {
                buildCalls.push(opts);
                return {
                    ok: true,
                    workspace: opts.workspace ?? ws,
                    mapPath: `${ws}/.wingbox/map.html`,
                    hasMap: true,
                    elapsedMs: 312,
                    exitCode: 0,
                };
            },
        });

        const res = await routeMapPost(ctx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/map", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `workspace=${encodeURIComponent(ws)}`,
            }),
        });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(buildCalls).toEqual([{ workspace: ws }]);

        const html = await res.text();
        expect(html).toContain('id="code-safety-map-viewer"');
        expect(html).toContain('class="cs-map-frame"');
        expect(html).toContain('title="Wingbox 3D Surfaces and Layers Map"');
        expect(html).toContain('loading="lazy"');
        expect(html).toContain(`/codeSafety/map?workspace=${encodeURIComponent(ws)}`);
        expect(html).toMatch(/<iframe class="cs-map-frame" src="\/codeSafety\/map\?workspace=[^"]*&amp;theme=auto&amp;embed=1&amp;v=\d+" data-cs-map-frame /);
        expect(html).toMatch(/data-action="open-map-fullscreen" href="\/codeSafety\/map\?workspace=[^"&]*"/);
        expect(html).toContain('<script src="/codeSafety/map.js" defer></script>');
        expect(html).toContain("Rebuild Map");
        expect(html).toContain("Open fullscreen");
        expect(html).toContain('target="_blank"');
        expect(html).toContain("Built (312 ms)");

        // Failure case renders danger alert and Build 3D Map retry CTA
        const failCtx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            buildMap: async () => ({
                ok: false,
                workspace: ws,
                mapPath: null,
                hasMap: false,
                elapsedMs: 42,
                exitCode: 1,
                error: "wingbox build failed: syntax error",
            }),
        });
        const failRes = await routeMapPost(failCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/map", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ workspace: ws }),
            }),
        });
        expect(failRes.status).toBe(200);
        const failHtml = await failRes.text();
        expect(failHtml).toContain("BUILD FAILED");
        expect(failHtml).toContain("wingbox build failed: syntax error");
        expect(failHtml).toContain("Build 3D Map");

        // Unregistered workspace -> HTTP 400 without invoking buildMap
        const badCalls: Array<{ workspace?: string }> = [];
        const badCtx = makeCtx({
            buildMap: async (opts) => {
                badCalls.push(opts);
                throw new Error("must not call buildMap for unregistered workspace");
            },
        });
        const badRes = await routeMapPost(badCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/map", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `workspace=${encodeURIComponent("/etc")}`,
            }),
        });
        expect(badRes.status).toBe(400);
        expect(badCalls).toHaveLength(0);
    });

    test("GET /codeSafety?view=map renders iframe + toolbar when map.html exists, Build 3D Map CTA when absent, and accessible view tabs", async () => {
        const ws = "/tmp/registered-map-view-ws";
        const startCalls: Array<Record<string, unknown>> = [];

        // Case 1: map.html exists
        const withMapCtx = makeCtx({
            projectList: async () => [
                { defaultDir: ws, defaultHost: "" },
                { defaultDir: "/tmp/second-registered-ws", defaultHost: "" },
            ],
            sessionList: async () => [
                { workspaceDir: ws },
                { workspaceDir: "/tmp/second-registered-ws" },
            ],
            status: async (o) => ({
                ...sampleStatus(null),
                workspace: o?.workspace ?? ws,
                hasMap: true,
            }),
            startGate: async (opts) => {
                startCalls.push(opts);
                throw new Error("must not auto-start diff gate on ?view=map");
            },
        });

        const pageWithMap = await expectPage(routeGet(withMapCtx, null, {
            req: new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent(ws)}&view=map`),
        }));
        expect(startCalls).toHaveLength(0);
        expect(pageWithMap.main).toContain('<nav class="cs-view-tabs" aria-label="Code Safety views">');
        expect(pageWithMap.main).toMatch(/data-view="map"[^>]*aria-current="page"/);
        expect(pageWithMap.main).not.toMatch(/data-view="overview"[^>]*aria-current="page"/);
        expect(pageWithMap.main).not.toContain('role="tablist"');
        expect(pageWithMap.main).toContain('<iframe class="cs-map-frame"');
        expect(pageWithMap.main).toContain(`src="/codeSafety/map?workspace=${encodeURIComponent(ws)}&amp;theme=auto&amp;embed=1"`);
        expect(pageWithMap.main).toContain("data-cs-map-frame");
        expect(pageWithMap.main).toMatch(/data-action="open-map-fullscreen" href="\/codeSafety\/map\?workspace=[^"&]*"/);
        expect(pageWithMap.main).not.toMatch(/data-action="open-map-fullscreen"[^>]*embed=1/);
        expect(pageWithMap.main).toContain('<script src="/codeSafety/map.js" defer></script>');
        expect(pageWithMap.main).toContain('title="Wingbox 3D Surfaces and Layers Map"');
        expect(pageWithMap.main).toContain('loading="lazy"');
        expect(pageWithMap.main).toContain("Open fullscreen");
        expect(pageWithMap.main).toContain("Rebuild Map");
        expect(pageWithMap.main).toContain('hx-post="/codeSafety/map"');
        // Workspace switcher preserves view=map
        expect(pageWithMap.main).toContain(`workspace=${encodeURIComponent("/tmp/second-registered-ws")}&amp;view=map`);

        // Case 2: map.html absent -> renders Build 3D Map CTA without iframe
        const withoutMapCtx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            status: async (o) => ({
                ...sampleStatus(null),
                workspace: o?.workspace ?? ws,
                hasMap: false,
            }),
            startGate: async (opts) => {
                startCalls.push(opts);
                throw new Error("must not auto-start diff gate on ?view=map");
            },
        });

        const pageWithoutMap = await expectPage(routeGet(withoutMapCtx, null, {
            req: new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent(ws)}&view=map`),
        }));
        expect(startCalls).toHaveLength(0);
        expect(pageWithoutMap.main).toContain("Build 3D Map");
        expect(pageWithoutMap.main).toContain('hx-post="/codeSafety/map"');
        expect(pageWithoutMap.main).toContain("wingbox build");
        expect(pageWithoutMap.main).not.toContain("<iframe");

        // Stylesheet covers accessible view tabs, forced-colors indicator, and non-overflowing iframe
        const css = readFileSync(join(import.meta.dir, "$style_code-safety.css"), "utf8");
        expect(css).toContain(".cs-view-tabs");
        expect(css).toContain('.cs-view-tab[aria-current="page"]::after');
        expect(css).toContain(".cs-map-frame");
        expect(css).not.toMatch(/\.cs-map-frame\s*\{[^}]*overflow\s*:\s*hidden/);
    });
});

describe("Impact target autocomplete and disambiguation", () => {
    test("GET /codeSafety renders accessible combobox wired to /codeSafety/targets without inline onclick", async () => {
        const ws = "/tmp/demo-combo-ws";
        const ctx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            status: async () => ({
                ...sampleStatus(sampleGate({ workspace: ws })),
                workspace: ws,
            }),
        });
        const page = await expectPage(routeGet(ctx, null, {
            req: new Request(`http://127.0.0.1:3010/codeSafety?workspace=${encodeURIComponent(ws)}`),
        }));

        expect(page.main).toContain('role="combobox"');
        expect(page.main).toContain('aria-autocomplete="list"');
        expect(page.main).toContain('aria-controls="cs-target-listbox"');
        expect(page.main).toContain('aria-expanded="false"');
        expect(page.main).toContain('autocomplete="off"');
        expect(page.main).toContain('autocorrect="off"');
        expect(page.main).toContain('autocapitalize="none"');
        expect(page.main).toContain('spellcheck="false"');
        expect(page.main).toContain(`hx-get="/codeSafety/targets?workspace=${encodeURIComponent(ws)}"`);
        expect(page.main).toContain('hx-trigger="input changed delay:120ms, focus"');
        expect(page.main).toContain('hx-target="#cs-target-listbox"');
        expect(page.main).toContain('id="cs-target-listbox" class="cs-target-listbox" role="listbox"');
        expect(page.main).toContain('<script src="/codeSafety/targets.js" defer></script>');
        expect(page.main).not.toContain("onclick=");

        const css = readFileSync(join(import.meta.dir, "$style_code-safety.css"), "utf8");
        expect(css).toContain(".cs-target-combo");
        expect(css).toContain(".cs-target-listbox");
        expect(css).toContain('.cs-target-listbox[data-placement="top"]');
        expect(css).toContain(".w-card:has(.cs-target-combo)");
        expect(css).toContain(".cs-target-option");
        expect(css).toContain(".cs-pick-targets");

        const scriptSrc = readFileSync(join(import.meta.dir, "$script_targets.js"), "utf8");
        expect(scriptSrc).toContain("isComposing");
        expect(scriptSrc).toContain("keyCode === 229");
        expect(scriptSrc).toContain("aria-activedescendant");
        expect(scriptSrc).toContain("data-placement");
        expect(scriptSrc).toContain("getBoundingClientRect");
        expect(scriptSrc).toContain("maxBlockSize");
        const built = await Bun.build({
            entrypoints: [join(import.meta.dir, "$script_targets.js")],
            target: "browser",
            format: "iife",
        });
        expect(built.success).toBe(true);
    });

    test("$script_map.js posts wingbox:theme to iframe[data-cs-map-frame] on load and live Hyper theme changes without reloading", async () => {
        const scriptSrc = readFileSync(join(import.meta.dir, "$script_map.js"), "utf8");
        expect(scriptSrc).toContain("iframe[data-cs-map-frame]");
        expect(scriptSrc).toContain("wingbox:theme");
        expect(scriptSrc).toContain("postMessage({ type: MESSAGE_TYPE, theme }, window.location.origin)");
        expect(scriptSrc).toContain("MutationObserver");
        expect(scriptSrc).toContain('attributeFilter: ["data-theme", "class"]');
        expect(scriptSrc).toContain("prefers-color-scheme: dark");
        expect(scriptSrc).toContain('"storage"');
        expect(scriptSrc).toContain("htmx:afterSwap");
        const built = await Bun.build({
            entrypoints: [join(import.meta.dir, "$script_map.js")],
            target: "browser",
            format: "iife",
        });
        expect(built.success).toBe(true);
    });

    test("GET /codeSafety/targets rejects unregistered workspace with HTTP 400", async () => {
        const ctx = makeCtx({
            projectList: async () => [{ defaultDir: "/tmp/allowed-ws", defaultHost: "" }],
        });
        const res = await routeTargetsGet(ctx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/targets?workspace=/etc/unregistered&q=run"),
        });
        expect(res.status).toBe(400);
        expect(await res.text()).toContain("Invalid workspace");
    });

    test("GET /codeSafety/targets returns ranked listbox options, prioritizes findings, and supports q and target params", async () => {
        const ws = mkdtempSync(join(tmpdir(), "cs-targets-route-"));
        try {
            mkdirSync(join(ws, ".wingbox"), { recursive: true });
            writeFileSync(
                join(ws, ".wingbox", "index.sexp"),
                [
                    "; --- paths ---",
                    "(paths",
                    "  (src",
                    "    (ui",
                    "      (hc1 navMenu)",
                    "    )",
                    "    (agent",
                    "      (hc2 run)",
                    "    )",
                    "  )",
                    ")",
                    "; --- nodes ---",
                    '(node hc1 ts "Nav menu")',
                    '(node hc2 ts "Agent run")',
                    "; --- entities ---",
                    "(fn hc1 navMenu 5 :eid 12345678)",
                    "(export hc1 (navMenu))",
                ].join("\n"),
                "utf8",
            );

            const ctx = makeCtx({
                projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
                byWorkspace: {
                    [ws]: sampleGate({
                        workspace: ws,
                        findings: [{
                            ruleId: "SEC001",
                            family: "security",
                            severity: "error",
                            file: "src/ui/navMenu.ts",
                            line: 12,
                            message: "Issue",
                        }],
                    }),
                },
            });

            const res1 = await routeTargetsGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/targets?workspace=${encodeURIComponent(ws)}&q=navMenu`),
            });
            expect(res1.status).toBe(200);
            const html1 = await res1.text();
            expect(html1).toContain('role="option"');
            expect(html1).toContain('data-target="src/ui/navMenu.ts"');
            expect(html1).toContain('data-kind="finding"');
            expect(html1).toContain('data-target="src/ui/navMenu::navMenu"');
            expect(html1).toContain('data-kind="symbol"');
            expect(html1.indexOf('data-target="src/ui/navMenu.ts"')).toBeLessThan(
                html1.indexOf('data-target="src/ui/navMenu::navMenu"'),
            );

            const res2 = await routeTargetsGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/targets?workspace=${encodeURIComponent(ws)}&target=run`),
            });
            expect(res2.status).toBe(200);
            const html2 = await res2.text();
            expect(html2).toContain('data-target="src/agent/run.ts"');

            const res3 = await routeTargetsGet(ctx, null, {
                req: new Request(`http://127.0.0.1:3010/codeSafety/targets?workspace=${encodeURIComponent(ws)}&q=${encodeURIComponent("<noMatch>")}`),
            });
            expect(res3.status).toBe(200);
            const html3 = await res3.text();
            expect(html3).toContain("No matching targets");
            expect(html3).toContain("&lt;noMatch&gt;");
            expect(html3).not.toContain("<noMatch>");
        } finally {
            rmSync(ws, { recursive: true, force: true });
        }
    });

    test("POST /codeSafety/impact renders calm multi-match picker buttons and neutral no-match message", async () => {
        const ws = "/tmp/demo-repo";
        const multiCtx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            impact: async () => ({
                ok: false,
                target: "run.ts",
                normalizedTarget: "run.ts",
                workspace: ws,
                depth: 2,
                dispatchRoots: ["ctx.fns"],
                dispatchRootsInConfig: true,
                directCount: 0,
                totalCount: 0,
                impactedFiles: [],
                callers: [],
                suggestions: ["src/agent/run.ts", "src/jobs/run.ts"],
                error: 'Multiple matches for "run.ts".',
            }),
        });

        const multiRes = await routeImpactPost(multiCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/impact", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `target=run.ts&depth=2&workspace=${encodeURIComponent(ws)}`,
            }),
        });
        expect(multiRes.status).toBe(200);
        const multiHtml = await multiRes.text();
        expect(multiHtml).toContain("Multiple matches for run.ts — pick a target:");
        expect(multiHtml).toContain('data-pick-target="src/agent/run.ts"');
        expect(multiHtml).toContain('data-pick-target="src/jobs/run.ts"');
        expect(multiHtml).toContain('hx-post="/codeSafety/impact"');
        expect(multiHtml).toContain('hx-target="#code-safety-impact"');
        expect(multiHtml).not.toContain('data-tone="danger"');
        expect(multiHtml).not.toContain("impact: no-match");

        const noneCtx = makeCtx({
            projectList: async () => [{ defaultDir: ws, defaultHost: "" }],
            impact: async () => ({
                ok: false,
                target: "ghost.ts",
                normalizedTarget: "ghost.ts",
                workspace: ws,
                depth: 2,
                dispatchRoots: ["ctx.fns"],
                dispatchRootsInConfig: true,
                directCount: 0,
                totalCount: 0,
                impactedFiles: [],
                callers: [],
                suggestions: [],
                error: "impact: no-match",
            }),
        });

        const noneRes = await routeImpactPost(noneCtx, null, {
            req: new Request("http://127.0.0.1:3010/codeSafety/impact", {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: `target=ghost.ts&workspace=${encodeURIComponent(ws)}`,
            }),
        });
        expect(noneRes.status).toBe(200);
        const noneHtml = await noneRes.text();
        expect(noneHtml).toContain("No matching target found");
        expect(noneHtml).toContain('No matching file or symbol found for &quot;ghost.ts&quot;.');
        expect(noneHtml).not.toContain('data-tone="danger"');
        expect(noneHtml).not.toContain("impact: no-match");
    });
});
