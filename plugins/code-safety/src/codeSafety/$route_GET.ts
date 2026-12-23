import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/**
 * GET /codeSafety — renders the Code Safety dashboard with Wingbox status,
 * workspace switcher pills (when multiple workspaces exist), Run Gate / Full Scan actions,
 * live scan progress polling when a run is in flight, Impact lookup form, and latest findings.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety`, `ctx.fns.w`, and cached state.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request (supports optional `?workspace=` query parameter).
 * @returns Page payload `{ title, main }` wrapped by `ctx.fns.ui.layout`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<{ title: string; main: string } | Response> {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const url = new URL(opts.req.url);
    const rawView = (url.searchParams.get("view") ?? "").trim().toLowerCase();
    const activeView: "overview" | "map" = rawView === "map" ? "map" : "overview";
    const rawRequestedWorkspace = (url.searchParams.get("workspace") ?? "").trim();
    let requestedWorkspace = "";
    if (rawRequestedWorkspace) {
        const validateFn = (ctx.fns.codeSafety as {
            validateWorkspace?: (o: { workspace?: string }) => Promise<{ ok: boolean; workspace: string; error?: string }>;
        })?.validateWorkspace;
        const check = typeof validateFn === "function"
            ? await validateFn({ workspace: rawRequestedWorkspace })
            : { ok: false, workspace: "", error: "Workspace validation unavailable." };
        if (!check.ok) {
            return new Response(
                w.empty({
                    title: "Invalid workspace",
                    icon: "warning",
                    hint: check.error ?? "Workspace is not registered in Hyper.",
                    tone: "danger",
                }),
                {
                    status: 400,
                    headers: { "content-type": "text/html; charset=utf-8" },
                },
            );
        }
        requestedWorkspace = check.workspace;
    }

    const status = await ctx.fns.codeSafety.status(
        requestedWorkspace ? { workspace: requestedWorkspace } : {},
    );
    const activeWorkspace = status.workspace ? resolve(status.workspace) : "";
    const cachedState = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    let running = (activeWorkspace ? cachedState?.runningByWorkspace?.[activeWorkspace] : null)
        ?? status.running
        ?? null;

    const fallbackGate = cachedState?.lastGate ?? null;
    const rawLastGate = status.lastGate
        ?? (activeWorkspace ? cachedState?.byWorkspace?.[activeWorkspace] : null)
        ?? (fallbackGate && (!activeWorkspace || !fallbackGate.workspace || resolve(fallbackGate.workspace) === activeWorkspace)
            ? fallbackGate
            : null);
    const wasCancelled = Boolean(
        (activeWorkspace && cachedState?.cancelledByWorkspace?.[activeWorkspace])
        || isCancelledGate(rawLastGate),
    );
    const lastGate = isCancelledGate(rawLastGate) ? null : rawLastGate;
    const lastImpact = cachedState?.lastImpact ?? null;

    // Auto-start a non-blocking diff gate on Overview when Wingbox is ready and this workspace has
    // neither a cached/persisted result nor an explicit user cancellation.
    if (activeView === "overview" && status.enabled && status.available && !running && !lastGate && !wasCancelled && activeWorkspace) {
        const startGateFn = (ctx.fns.codeSafety as {
            startGate?: (o: { workspace?: string }) => Promise<{ started: boolean; running: types.codeSafety.RunningGate; throttled?: boolean }>;
        })?.startGate;
        if (typeof startGateFn === "function") {
            try {
                const started = await startGateFn({ workspace: activeWorkspace });
                if (!started.throttled) {
                    running = started.running;
                }
                // Best-effort auto-start on dashboard load; fall back to idle state if startGate fails.
            } catch {
                // ignore
            }
        }
    }

    const knownWorkspaces = await collectKnownWorkspaces(ctx, activeWorkspace, cachedState);
    const workspacePills = renderWorkspacePills(ctx, knownWorkspaces, activeWorkspace, cachedState, activeView);

    const workspaceVal = requestedWorkspace || activeWorkspace;
    const hasMap = status.hasMap !== undefined
        ? Boolean(status.hasMap)
        : (activeWorkspace ? hasSafeMapFile(activeWorkspace) : false);
    const viewTabs = renderViewTabs(ctx, activeView, workspaceVal, hasMap);
    const guardWrites = (status as types.codeSafety.Status & { guardWrites?: boolean }).guardWrites ?? false;
    const guardInputId = "code-safety-guard-input";
    const guardToggle = w.form({
        id: "code-safety-guard-toggle",
        form: "code-safety-guard",
        post: "/codeSafety/toggle",
        target: "#code-safety-guard-toggle",
        swap: "outerHTML",
        trigger: "change delay:250ms",
        layout: "row",
        vals: {
            submitted: "1",
            surface: "dashboard",
            ...(workspaceVal ? { workspace: workspaceVal } : {}),
        },
        body: `<label for="${guardInputId}" class="w-switch" title="Pre-check agent code edits before saving to disk"><span class="w-switch-text"><span>Write guard</span></span><input id="${guardInputId}" type="checkbox" switch role="switch" data-field="enabled" name="enabled" value="1"${guardWrites ? " checked" : ""}><span class="w-switch-track" aria-hidden="true"></span></label>`,
    });

    const actionButtons = [
        w.button({
            label: "Run Gate",
            icon: "play",
            tone: "primary",
            size: "sm",
            marks: { action: "run-gate" },
            title: "Run Wingbox quality gate on working-tree changes",
            attrs: {
                "hx-indicator": "#code-safety-running",
                "hx-disabled-elt": "this",
            },
            action: {
                post: "/codeSafety/run",
                ...(workspaceVal ? { vals: { workspace: workspaceVal } } : {}),
                target: "#code-safety-findings",
                swap: "outerHTML",
            },
        }),
        w.button({
            label: "vs origin/main",
            icon: "git-diff",
            size: "sm",
            marks: { action: "run-gate-main" },
            title: "Run Wingbox quality gate against origin/main",
            attrs: {
                "hx-indicator": "#code-safety-running",
                "hx-disabled-elt": "this",
            },
            action: {
                post: "/codeSafety/run",
                vals: {
                    base: "origin/main",
                    ...(workspaceVal ? { workspace: workspaceVal } : {}),
                },
                target: "#code-safety-findings",
                swap: "outerHTML",
            },
        }),
        w.button({
            label: "Full Scan",
            icon: "magnifying-glass",
            size: "sm",
            marks: { action: "run-gate-full" },
            title: "Run full-repository Wingbox baseline scan",
            attrs: {
                "hx-indicator": "#code-safety-running",
                "hx-disabled-elt": "this",
            },
            action: {
                post: "/codeSafety/run",
                vals: {
                    fullRepo: "true",
                    ...(workspaceVal ? { workspace: workspaceVal } : {}),
                },
                target: "#code-safety-findings",
                swap: "outerHTML",
            },
        }),
        w.button({
            label: "Settings",
            icon: "gear-six",
            size: "sm",
            marks: { action: "open-settings" },
            action: { href: "/plugins/code-safety?tab=settings" },
        }),
    ].join("");

    const actions = [
        guardToggle,
        `<span id="code-safety-running" class="htmx-indicator" aria-live="polite">${w.spinner({ size: 16 })}</span>`,
        `<div class="cs-action-group" hx-sync="closest .cs-action-group:drop">${actionButtons}</div>`,
    ].join("");

    const wingboxStatTone: "success" | "warning" | "danger" = !status.enabled
        ? "warning"
        : status.available
            ? "success"
            : "danger";
    const wingboxStatValue = !status.enabled
        ? "Disabled"
        : status.available
            ? "Available"
            : "Unavailable";
    const wingboxStatSub = status.version
        ? `v${status.version} (${status.binSource})`
        : status.binSource === "none"
            ? "binary not found"
            : status.binSource;

    const gateSummaryStat = gateStat(lastGate, running, wasCancelled, status);

    const overviewStats = `<div id="code-safety-overview">${w.stats({
        items: [
            {
                label: "Wingbox",
                value: wingboxStatValue,
                sub: wingboxStatSub,
                tone: wingboxStatTone,
                role: "wingbox-status",
            },
            {
                label: "Code Graph",
                value: status.hasGraph ? "Indexed" : (running ? "Indexing…" : "Not indexed"),
                sub: status.hasConfig ? ".wingbox/config.yaml" : "default config",
                tone: status.hasGraph ? "success" : (running ? "info" : "warning"),
                role: "graph-status",
            },
            {
                label: "Fail Threshold",
                value: status.failOn,
                sub: status.dispatchRoots.length
                    ? `dispatch: ${status.dispatchRoots.join(", ")}`
                    : "no dispatch roots",
                tone: "info",
                role: "fail-threshold",
            },
            gateSummaryStat,
        ],
    })}</div>`;

    const binDisplayText = status.binDisplay ?? "Not detected";
    const runtimeCard = w.card({
        title: "Workspace & Runtime",
        icon: "folder-open",
        body: [
            w.keyValue({
                cols: 2,
                items: [
                    { key: "Workspace", html: `<code class="cs-path" title="${esc(status.workspace)}">${esc(status.workspace)}</code>` },
                    { key: "Binary", html: `<code class="cs-path" title="${esc(binDisplayText)}">${esc(binDisplayText)}</code>` },
                    { key: "Version", value: status.version ?? "Unknown" },
                    { key: "Source", value: status.binSource },
                    { key: "Config", value: status.hasConfig ? "Present (.wingbox/config.yaml)" : "Missing (.wingbox/config.yaml)" },
                    { key: "Graph", value: status.hasGraph ? "Present (.wingbox/index.sexp)" : "Missing (.wingbox/index.sexp)" },
                    { key: "3D Map", value: hasMap ? "Present (.wingbox/map.html)" : "Missing (.wingbox/map.html)" },
                ],
            }),
            status.error
                ? w.empty({
                    title: "Wingbox diagnostic",
                    icon: "warning",
                    hint: status.error,
                    tone: "danger",
                })
                : "",
        ].filter(Boolean).join(""),
    });

    const findingsSection = running
        ? renderProgressCard(ctx, running)
        : renderFindingsFragment(ctx, lastGate, wasCancelled, status);

    const targetsUrl = workspaceVal
        ? `/codeSafety/targets?workspace=${encodeURIComponent(workspaceVal)}`
        : "/codeSafety/targets";
    const targetCombo = [
        `<div class="cs-target-combo">`,
        `<label for="cs-target-input" class="cs-sr-only">File path or symbol</label>`,
        `<input id="cs-target-input" class="w-input" data-width="fill" data-mono data-field="target" name="target" type="text" value="" placeholder="src/agent/run.ts or ctx.fns.codeSafety.gate" required autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" role="combobox" aria-autocomplete="list" aria-controls="cs-target-listbox" aria-expanded="false" hx-get="${esc(targetsUrl)}" hx-trigger="input changed delay:120ms, focus" hx-target="#cs-target-listbox" hx-swap="innerHTML" hx-include="this">`,
        `<div id="cs-target-listbox" class="cs-target-listbox" role="listbox" aria-label="Suggested targets" hidden></div>`,
        `<span id="cs-target-status" class="cs-sr-only" role="status" aria-live="polite" aria-atomic="true"></span>`,
        `</div>`,
    ].join("");

    const impactForm = w.form({
        form: "code-safety-impact",
        post: "/codeSafety/impact",
        target: "#code-safety-impact",
        swap: "innerHTML",
        layout: "row",
        ...(workspaceVal ? { vals: { workspace: workspaceVal } } : {}),
        body: [
            targetCombo,
            w.input({
                name: "depth",
                type: "number",
                label: "Depth",
                value: 2,
                min: 1,
                max: 6,
                width: "short",
                inputmode: "numeric",
            }),
            w.button({
                label: "Analyze Impact",
                icon: "graph",
                submit: true,
                marks: { action: "analyze-impact" },
            }),
        ].join(" "),
    });

    const impactInitial = lastImpact
        ? renderCachedImpact(ctx, lastImpact, workspaceVal)
        : w.empty({
            title: "Blast-radius lookup",
            icon: "graph",
            hint: "Enter a file path or symbol name to inspect impacted files and callers.",
        });

    const impactCard = w.card({
        title: "Impact & Callers Lookup",
        icon: "graph",
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: `${impactForm}<div id="code-safety-impact">${impactInitial}</div><script src="/codeSafety/targets.js" defer></script>`,
        }),
    });

    const pageSections = activeView === "map"
        ? [workspacePills, viewTabs, renderMapViewer(ctx, workspaceVal, hasMap, status)]
        : [workspacePills, viewTabs, overviewStats, findingsSection, runtimeCard, impactCard];

    const body = w.page({
        page: "code-safety",
        title: "Code Safety",
        lead: 'Deterministic quality gates, findings and impact analysis powered by <a href="https://wingbox.dev" target="_blank" rel="noopener noreferrer">Wingbox</a> (<a href="https://aileron-tech.com" target="_blank" rel="noopener noreferrer">Aileron Technologies</a>).',
        actions,
        body: w.box({
            mix: { layout: "stack", gap: "s4" },
            body: pageSections.filter(Boolean).join(""),
        }),
    });

    return {
        title: "Code Safety",
        main: body,
    };
}

async function collectKnownWorkspaces(
    ctx: Context,
    activeWorkspace: string,
    cachedState: types.codeSafety.State | undefined,
): Promise<string[]> {
    const known = new Set<string>();
    if (activeWorkspace) known.add(activeWorkspace);
    for (const ws of Object.keys(cachedState?.byWorkspace ?? {})) {
        if (ws.trim()) known.add(resolve(ws));
    }
    for (const ws of Object.keys(cachedState?.runningByWorkspace ?? {})) {
        if (ws.trim()) known.add(resolve(ws));
    }

    const sessionList = (ctx.fns as {
        session?: { list?: (o: { includeArchived?: boolean }) => Promise<Array<{ workspaceDir?: string }>> };
    })?.session?.list;
    if (typeof sessionList === "function") {
        try {
            const agents = await sessionList({ includeArchived: false });
            for (const agent of agents) {
                const dir = String(agent?.workspaceDir ?? "").trim();
                if (dir) known.add(resolve(dir));
            }
            // Best-effort agent workspace discovery; cached workspaces are still shown.
        } catch {
            // ignore
        }
    }

    const agentState = (ctx.state as { agent?: Record<string, { workspaceDir?: string }> }).agent;
    if (agentState && typeof agentState === "object") {
        for (const agent of Object.values(agentState)) {
            const dir = String(agent?.workspaceDir ?? "").trim();
            if (dir) known.add(resolve(dir));
        }
    }

    return [...known];
}

function renderWorkspacePills(
    ctx: Context,
    workspaces: string[],
    activeWorkspace: string,
    cachedState: types.codeSafety.State | undefined,
    activeView: "overview" | "map",
): string {
    if (workspaces.length <= 1) return "";
    const w = ctx.fns.w;
    const baseCounts = new Map<string, number>();
    for (const ws of workspaces) {
        const base = basename(ws) || ws;
        baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
    }

    const pills = workspaces.map((ws) => {
        const base = basename(ws) || ws;
        const parent = basename(dirname(ws));
        const label = (baseCounts.get(base) ?? 0) > 1 && parent ? `${parent}/${base}` : base;
        const isCurrent = ws === activeWorkspace;
        const isRunning = Boolean(cachedState?.runningByWorkspace?.[ws]);
        const viewSuffix = activeView === "map" ? "&view=map" : "";
        return w.button({
            label: isRunning ? `${label} (scanning)` : label,
            icon: isRunning ? "spinner" : "folder",
            size: "sm",
            tone: isCurrent ? "primary" : "neutral",
            title: ws,
            marks: { role: "workspace-pill" },
            attrs: isCurrent ? { "aria-current": "page" } : undefined,
            action: { href: `/codeSafety?workspace=${encodeURIComponent(ws)}${viewSuffix}` },
        });
    });

    return `<nav aria-label="Workspaces">${w.box({
        mix: { layout: "row", gap: "s2", wrap: true, align: "center" },
        body: [
            w.box({ tag: "span", mix: { text: "small", ink: "muted" }, body: "Workspaces:" }),
            ...pills,
        ].join(""),
    })}</nav>`;
}

function hasSafeMapFile(workspace: string): boolean {
    const wingboxDir = join(workspace, ".wingbox");
    const mapPath = join(wingboxDir, "map.html");
    if (!existsSync(wingboxDir) || !existsSync(mapPath)) return false;
    try {
        const realDir = realpathSync(wingboxDir);
        const realMap = realpathSync(mapPath);
        const rel = relative(realDir, realMap);
        if (!rel || rel === "." || rel.startsWith("..") || isAbsolute(rel)) return false;
        return statSync(realMap).isFile();
    } catch {
        // Unreadable or dangling symlink; treat map as absent.
        return false;
    }
}

function renderIcon(ctx: Context, name: string, size: 12 | 14 | 16 = 14): string {
    const iconFn = (ctx.fns.w as { icon?: (o: { name: string; size?: 12 | 14 | 16 }) => string }).icon;
    return typeof iconFn === "function" ? iconFn({ name, size }) : "";
}

function renderViewTabs(
    ctx: Context,
    activeView: "overview" | "map",
    workspace: string,
    hasMap: boolean,
): string {
    const esc = (value: unknown): string => ctx.fns.w.escape({ text: value });
    const wsQuery = workspace ? `workspace=${encodeURIComponent(workspace)}` : "";
    const overviewHref = wsQuery ? `/codeSafety?${wsQuery}` : "/codeSafety";
    const mapHref = wsQuery ? `/codeSafety?${wsQuery}&view=map` : "/codeSafety?view=map";
    const overviewCurrent = activeView === "overview" ? ' aria-current="page"' : "";
    const mapCurrent = activeView === "map" ? ' aria-current="page"' : "";
    const mapBadge = hasMap
        ? ctx.fns.w.badge({ text: "Ready", tone: "success" })
        : "";

    return `<nav class="cs-view-tabs" aria-label="Code Safety views"><a class="cs-view-tab" data-view="overview" href="${esc(overviewHref)}"${overviewCurrent}>${renderIcon(ctx, "shield-check", 14)}<span>Overview</span></a><a class="cs-view-tab" data-view="map" href="${esc(mapHref)}"${mapCurrent}>${renderIcon(ctx, "cube", 14)}<span>3D Map</span>${mapBadge}</a></nav>`;
}

function renderMapViewer(
    ctx: Context,
    workspace: string,
    hasMap: boolean,
    status: types.codeSafety.Status,
): string {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const mapUrl = workspace
        ? `/codeSafety/map?workspace=${encodeURIComponent(workspace)}`
        : "/codeSafety/map";
    // Embedded frame: compact Wingbox UI (embed=1) with Hyper's theme (auto until the theme script syncs it).
    const mapFrameUrl = `${mapUrl}${workspace ? "&" : "?"}theme=auto&embed=1`;
    const busyIndicator = `<span id="code-safety-map-busy" class="htmx-indicator" aria-live="polite">${w.spinner({ size: 16 })}</span>`;

    if (hasMap) {
        const rebuildBtn = w.button({
            label: "Rebuild Map",
            icon: "arrows-clockwise",
            size: "sm",
            marks: { action: "build-map" },
            title: "Run wingbox build offline to refresh .wingbox/map.html",
            attrs: {
                "hx-indicator": "#code-safety-map-busy",
                "hx-disabled-elt": "this",
            },
            action: {
                post: "/codeSafety/map",
                ...(workspace ? { vals: { workspace } } : {}),
                target: "#code-safety-map-viewer",
                swap: "outerHTML",
            },
        });
        const fullscreenLink = `<a class="w-btn" data-tone="neutral" data-size="sm" data-action="open-map-fullscreen" href="${esc(mapUrl)}" target="_blank" rel="noopener noreferrer" title="Open 3D Surfaces and Layers Map in a new browser tab">${renderIcon(ctx, "arrow-square-out", 14)}<span>Open fullscreen</span></a>`;
        const card = w.card({
            title: "3D Surfaces & Layers Map",
            icon: "cube",
            actions: `<div class="cs-map-toolbar">${busyIndicator}${rebuildBtn}${fullscreenLink}</div>`,
            body: `<div class="cs-map-frame-wrap"><iframe class="cs-map-frame" src="${esc(mapFrameUrl)}" data-cs-map-frame title="Wingbox 3D Surfaces and Layers Map" loading="lazy"></iframe></div><script src="/codeSafety/map.js" defer></script>`,
        });
        return `<div id="code-safety-map-viewer">${card}</div>`;
    }

    if (!status.enabled) {
        const card = w.card({
            title: "3D Surfaces & Layers Map",
            icon: "cube",
            actions: w.badge({ text: "DISABLED", tone: "warning" }),
            body: w.empty({
                title: "Code Safety is disabled",
                icon: "shield-slash",
                hint: "Enable codeSafety.enabled in Settings to build the interactive 3D map with Wingbox.",
            }),
        });
        return `<div id="code-safety-map-viewer">${card}</div>`;
    }

    if (!status.available) {
        const card = w.card({
            title: "3D Surfaces & Layers Map",
            icon: "cube",
            actions: w.badge({ text: "SETUP REQUIRED", tone: "warning" }),
            body: w.empty({
                title: "Wingbox CLI not detected",
                icon: "wrench",
                hint: status.error ?? "Install wingbox on PATH or configure codeSafety.wingboxBin in Settings to run wingbox build.",
            }),
        });
        return `<div id="code-safety-map-viewer">${card}</div>`;
    }

    const buildCta = w.button({
        label: "Build 3D Map",
        icon: "cube",
        tone: "primary",
        size: "sm",
        marks: { action: "build-map" },
        title: "Run wingbox build offline to generate .wingbox/map.html",
        attrs: {
            "hx-indicator": "#code-safety-map-busy",
            "hx-disabled-elt": "this",
        },
        action: {
            post: "/codeSafety/map",
            ...(workspace ? { vals: { workspace } } : {}),
            target: "#code-safety-map-viewer",
            swap: "outerHTML",
        },
    });

    const card = w.card({
        title: "3D Surfaces & Layers Map",
        icon: "cube",
        actions: `<div class="cs-map-toolbar">${busyIndicator}${w.badge({ text: "NOT BUILT", tone: "neutral" })}</div>`,
        body: w.box({
            mix: { layout: "stack", gap: "s3", align: "center" },
            body: [
                w.empty({
                    title: "3D Map not built yet",
                    icon: "cube",
                    hint: "Run wingbox build to generate the offline interactive 3D Surfaces and 3D Layers visualization (.wingbox/map.html).",
                }),
                buildCta,
            ].join(""),
        }),
    });

    return `<div id="code-safety-map-viewer">${card}</div>`;
}

function renderProgressCard(
    ctx: Context,
    running: types.codeSafety.RunningGate,
): string {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
    const modeLabel = running.mode === "full"
        ? "Full Scan"
        : running.base
            ? `Diff (${running.base})`
            : "Diff";
    const progressUrl = `/codeSafety/progress?workspace=${encodeURIComponent(running.workspace)}`;

    const headingLine = w.box({
        mix: { layout: "row", gap: "s2", align: "center", wrap: true },
        body: [
            w.spinner({ size: 16 }),
            w.box({
                tag: "span",
                mix: { weight: "strong", text: "ui" },
                body: esc(`Indexing & running Wingbox gate (${modeLabel}) · ${elapsedSec}s`),
            }),
        ].join(""),
    });

    const stageLine = w.box({
        mix: { text: "small", ink: "muted" },
        body: `<div class="cs-stage-row"><span>${esc(running.stage)}</span><code class="cs-path" title="${esc(running.workspace)}">${esc(running.workspace)}</code></div>`,
    });

    const logLines = running.logs.length > 0
        ? running.logs.join("\n")
        : "Analyzing workspace offline (Wingbox emits results on completion)...";
    const logBlock = `<div class="w-code"><div class="w-code-head"><span>Wingbox output</span></div><pre>${esc(logLines)}</pre></div>`;

    const card = w.card({
        title: "Latest Gate Findings",
        icon: "shield-check",
        actions: [
            w.badge({ text: "SCANNING", tone: "info" }),
            w.button({
                label: "Cancel",
                icon: "x",
                size: "sm",
                tone: "danger",
                marks: { action: "cancel-gate" },
                action: {
                    post: "/codeSafety/cancel",
                    vals: { workspace: running.workspace },
                    target: "#code-safety-findings",
                    swap: "outerHTML",
                },
            }),
        ].join(" "),
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: [headingLine, stageLine, logBlock].join(""),
        }),
    });

    return `<div id="code-safety-findings" aria-busy="true" hx-get="${esc(progressUrl)}" hx-trigger="every 1s" hx-target="this" hx-swap="outerHTML">${card}</div>`;
}

function isCancelledGate(gate: types.codeSafety.GateResult | null | undefined): boolean {
    if (!gate) return false;
    return gate.status === "cancelled"
        || (gate.status === "unavailable" && /cancelled/i.test(gate.error ?? ""));
}

function gateStat(
    lastGate: types.codeSafety.GateResult | null,
    running: types.codeSafety.RunningGate | null,
    wasCancelled: boolean,
    status: types.codeSafety.Status,
): {
    label: string;
    value: string | number;
    sub?: string;
    tone?: "info" | "success" | "warning" | "danger";
    role?: string;
} {
    if (running) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
        return {
            label: "Latest Gate",
            value: "Scanning…",
            sub: `${running.stage} · ${elapsedSec}s`,
            tone: "info",
            role: "gate-status",
        };
    }
    if (isCancelledGate(lastGate) || (!lastGate && wasCancelled)) {
        return {
            label: "Latest Gate",
            value: "Cancelled",
            sub: "Run Gate when ready",
            role: "gate-status",
        };
    }
    if (!lastGate) {
        if (!status.enabled) {
            return {
                label: "Latest Gate",
                value: "Disabled",
                sub: "Enable in Settings",
                tone: "warning",
                role: "gate-status",
            };
        }
        if (!status.available) {
            return {
                label: "Latest Gate",
                value: "Unavailable",
                sub: "Install Wingbox CLI",
                tone: "danger",
                role: "gate-status",
            };
        }
        return {
            label: "Latest Gate",
            value: "Ready",
            sub: "Click Run Gate",
            role: "gate-status",
        };
    }
    const tone: "success" | "warning" | "danger" = lastGate.status === "pass"
        ? "success"
        : lastGate.status === "warn" || lastGate.status === "disabled"
            ? "warning"
            : "danger";
    return {
        label: "Latest Gate",
        value: lastGate.status.toUpperCase(),
        sub: `${lastGate.counts.error} err / ${lastGate.counts.warning} warn (${lastGate.checkedFiles} files)`,
        tone,
        role: "gate-status",
    };
}

function severityTone(severity: "error" | "warning" | "info"): types.w.Tone {
    if (severity === "error") return "danger";
    if (severity === "warning") return "warning";
    return "info";
}

function statusTone(status: types.codeSafety.GateResult["status"]): types.w.Tone {
    if (status === "pass") return "success";
    if (status === "warn") return "warning";
    if (status === "fail" || status === "unavailable") return "danger";
    return "neutral";
}

function renderFindingsFragment(
    ctx: Context,
    gate: types.codeSafety.GateResult | null,
    wasCancelled: boolean,
    status: types.codeSafety.Status,
): string {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    if (isCancelledGate(gate) || (!gate && wasCancelled)) {
        return `<div id="code-safety-findings">${w.card({
            title: "Latest Gate Findings",
            icon: "shield-check",
            actions: w.badge({ text: "CANCELLED", tone: "neutral" }),
            body: w.empty({
                title: "Scan cancelled",
                icon: "x-circle",
                hint: "Run Gate (fast diff) or Full Scan when ready.",
            }),
        })}</div>`;
    }
    if (!gate) {
        if (!status.enabled) {
            return `<div id="code-safety-findings">${w.card({
                title: "Latest Gate Findings",
                icon: "shield-check",
                actions: w.badge({ text: "DISABLED", tone: "warning" }),
                body: w.empty({
                    title: "Code Safety is disabled",
                    icon: "shield-slash",
                    hint: "Enable codeSafety.enabled in Settings to run Wingbox quality gates.",
                }),
            })}</div>`;
        }
        if (!status.available) {
            return `<div id="code-safety-findings">${w.card({
                title: "Latest Gate Findings",
                icon: "shield-check",
                actions: w.badge({ text: "SETUP REQUIRED", tone: "warning" }),
                body: w.empty({
                    title: "Wingbox CLI not detected",
                    icon: "wrench",
                    hint: status.error ?? "Install wingbox on PATH or configure codeSafety.wingboxBin in Settings.",
                }),
            })}</div>`;
        }
        return `<div id="code-safety-findings">${w.card({
            title: "Latest Gate Findings",
            icon: "shield-check",
            body: w.empty({
                title: "Ready to scan",
                icon: "shield-check",
                hint: "Click Run Gate to evaluate this workspace with Wingbox.",
            }),
        })}</div>`;
    }

    const headerBadges = [
        w.badge({ text: gate.status.toUpperCase(), tone: statusTone(gate.status) }),
        w.badge({ text: `${gate.counts.error} errors`, tone: gate.counts.error > 0 ? "danger" : "neutral" }),
        w.badge({ text: `${gate.counts.warning} warnings`, tone: gate.counts.warning > 0 ? "warning" : "neutral" }),
        w.badge({ text: `${gate.checkedFiles} files`, tone: "neutral" }),
    ].join(" ");

    const familyBadges = Object.entries(gate.findingsByFamily)
        .filter(([, count]) => count > 0)
        .map(([family, count]) => w.badge({ text: `${family}: ${count}`, tone: "neutral" }))
        .join(" ");

    const metaParts = [
        `Ran ${gate.ranAt}`,
        `${gate.elapsedMs} ms`,
        `fail-on: ${gate.failOn}`,
        ...(gate.base ? [`diff: ${gate.base}`] : []),
        ...(gate.quality
            ? [`hotspots: ${gate.quality.complexityHotspots}`, `duplicates: ${gate.quality.duplicateBlocks}`]
            : []),
        ...(gate.deadCount !== null ? [`dead exports: ${gate.deadCount}`] : []),
    ];

    const metaRow = w.box({
        mix: { layout: "row", gap: "s2", wrap: true, text: "small", ink: "muted" },
        body: `<span>${esc(metaParts.join(" · "))}</span>${familyBadges ? `<span>${familyBadges}</span>` : ""}`,
    });

    const errorBlock = gate.error
        ? w.empty({
            title: "Gate execution issue",
            icon: "warning",
            hint: gate.error,
            tone: "danger",
        })
        : "";

    const severityRank = (sev: "error" | "warning" | "info"): number =>
        sev === "error" ? 0 : sev === "warning" ? 1 : 2;
    const MAX_DISPLAY_FINDINGS = 200;
    const sortedFindings = [...gate.findings].sort(
        (a, b) => severityRank(a.severity) - severityRank(b.severity),
    );
    const displayedFindings = sortedFindings.slice(0, MAX_DISPLAY_FINDINGS);
    const truncatedNote = gate.findings.length > MAX_DISPLAY_FINDINGS
        ? w.box({
            mix: { text: "small", ink: "muted" },
            body: esc(`Showing top ${MAX_DISPLAY_FINDINGS} of ${gate.findings.length} findings (errors prioritized)`),
        })
        : "";

    const rowItems = displayedFindings.map((finding, index) => {
        const range = finding.endLine && finding.endLine > finding.line
            ? `${finding.file}:${finding.line}-${finding.endLine}`
            : `${finding.file}:${finding.line}`;
        const rowVals: Record<string, string | number> = {
            ruleId: finding.ruleId,
            family: finding.family,
            severity: finding.severity,
            file: finding.file,
            line: finding.line,
            message: finding.message.slice(0, 500),
            ...(finding.hint ? { hint: finding.hint.slice(0, 300) } : {}),
            workspace: gate.workspace,
            rowId: String(index),
        };
        const headerLeft = w.box({
            mix: { layout: "row", gap: "s2", align: "center", wrap: true, grow: true },
            body: [
                w.badge({ text: finding.severity, tone: severityTone(finding.severity) }),
                w.box({ tag: "span", mix: { weight: "strong", mono: true, text: "ui" }, body: esc(finding.ruleId) }),
                w.box({ tag: "span", mix: { ink: "muted", text: "small" }, body: esc(finding.family) }),
                w.box({
                    tag: "span",
                    mix: { mono: true, text: "small", ink: "muted", truncate: true },
                    body: `<code title="${esc(range)}">${esc(range)}</code>`,
                }),
            ].join(""),
        });
        const actionCell = `<div id="finding-actions-${index}">${w.box({
            mix: { layout: "row", gap: "s1", wrap: true, align: "center" },
            body: [
                w.button({
                    label: "+ Issue",
                    icon: "plus-circle",
                    size: "sm",
                    marks: { action: "create-finding-issue" },
                    title: "Create Hyper Issue for this finding",
                    attrs: { "hx-disabled-elt": "this" },
                    action: {
                        post: "/codeSafety/issue",
                        vals: rowVals,
                        target: `#finding-actions-${index}`,
                        swap: "innerHTML",
                    },
                }),
                w.button({
                    label: "Investigate",
                    icon: "sparkle",
                    size: "sm",
                    marks: { action: "investigate-finding" },
                    title: "Create Issue and launch a Hyper agent to investigate",
                    attrs: { "hx-disabled-elt": "this" },
                    action: {
                        post: "/codeSafety/investigate",
                        vals: rowVals,
                        target: `#finding-actions-${index}`,
                        swap: "innerHTML",
                    },
                }),
            ].join(""),
        })}</div>`;
        const line1 = w.box({
            mix: { layout: "row", gap: "s2", align: "center", justify: "between", wrap: true },
            body: `${headerLeft}${actionCell}`,
        });
        const line2 = w.box({
            mix: { layout: "stack", gap: "s1", text: "ui" },
            body: [
                w.box({ mix: { text: "ui", pre: true }, body: esc(finding.message) }),
                finding.hint
                    ? w.box({ mix: { text: "small", ink: "muted", pre: true }, body: esc(finding.hint) })
                    : "",
            ].filter(Boolean).join(""),
        });
        return w.box({
            mix: { layout: "stack", gap: "s1", padY: "s2" },
            body: `${line1}${line2}`,
        });
    });

    const findingsList = gate.error && rowItems.length === 0
        ? ""
        : rowItems.length === 0
            ? w.empty({ title: "No findings reported", icon: "shield-check" })
            : w.box({
                mix: { layout: "stack", line: "between" },
                body: rowItems.join(""),
            });

    const card = w.card({
        title: "Latest Gate Findings",
        icon: "shield-check",
        actions: headerBadges,
        tone: gate.status === "fail" || gate.status === "unavailable" ? "danger" : undefined,
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: [metaRow, errorBlock, truncatedNote, findingsList].filter(Boolean).join(""),
        }),
    });

    return `<div id="code-safety-findings">${card}</div>`;
}

function renderCachedImpact(
    ctx: Context,
    impact: types.codeSafety.ImpactResult,
    workspace: string,
): string {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const isNoMatch = !impact.ok && (
        impact.suggestions.length > 0
        || /no[-_\s]?match|no matching file or symbol|multiple matches/i.test(impact.error ?? "")
    );
    if (isNoMatch && impact.suggestions.length > 0) {
        const title = impact.suggestions.length === 1
            ? `Suggested match for ${impact.target} — pick a target:`
            : `Multiple matches for ${impact.target} — pick a target:`;
        const pickButtons = impact.suggestions.map((suggestion) =>
            w.button({
                label: suggestion,
                icon: "file-code",
                size: "sm",
                marks: { action: "pick-impact-target" },
                title: `Analyze impact for ${suggestion}`,
                attrs: { "data-pick-target": suggestion },
                action: {
                    post: "/codeSafety/impact",
                    vals: {
                        target: suggestion,
                        depth: impact.depth,
                        ...(workspace ? { workspace } : {}),
                    },
                    target: "#code-safety-impact",
                    swap: "innerHTML",
                },
            }),
        ).join("");
        return w.card({
            title,
            icon: "magnifying-glass",
            actions: w.badge({ text: `${impact.suggestions.length} matches`, tone: "info" }),
            body: w.box({
                mix: { layout: "stack", gap: "s2" },
                body: [
                    w.box({
                        mix: { text: "small", ink: "muted" },
                        body: esc("Select an exact file path or symbol below to run blast-radius and callers analysis."),
                    }),
                    `<div class="cs-pick-targets">${pickButtons}</div>`,
                ].join(""),
            }),
        });
    }
    if (isNoMatch) {
        return w.empty({
            title: "No matching target found",
            icon: "magnifying-glass",
            hint: `No matching file or symbol found for "${impact.target}".`,
        });
    }
    if (!impact.ok && impact.error) {
        return w.empty({
            title: `Impact error for ${impact.target}`,
            icon: "warning",
            hint: impact.error,
            tone: "danger",
        });
    }
    const targetDisplay = impact.normalizedTarget || impact.target;
    const targetRow = w.box({
        mix: { layout: "row", gap: "s2", align: "center", text: "small", ink: "muted" },
        body: [
            `<span>Target:</span>`,
            w.box({
                tag: "span",
                mix: { grow: true, truncate: true, mono: true },
                body: `<code title="${esc(targetDisplay)}">${esc(targetDisplay)}</code>`,
            }),
            impact.dispatchRootsInConfig
                ? w.badge({ text: "dispatch_roots", tone: "info" })
                : "",
        ].filter(Boolean).join(""),
    });

    return w.box({
        mix: { layout: "stack", gap: "s2" },
        body: [
            targetRow,
            w.stats({
                items: [
                    { label: "Direct Dependents", value: impact.directCount },
                    { label: "Total Impacted", value: impact.totalCount },
                    { label: "Call Sites", value: impact.callers.length },
                ],
            }),
            w.table({
                columns: [
                    { key: "file", label: "Impacted File" },
                    { key: "depth", label: "Depth" },
                    { key: "via", label: "Via" },
                ],
                rows: impact.impactedFiles.map((item) => ({
                    file: { html: `<code>${esc(item.file)}</code>` },
                    depth: item.depth,
                    via: item.via,
                })),
                empty: "No impacted files found",
            }),
        ].join(""),
    });
}
