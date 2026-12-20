import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * POST /codeSafety/run — starts a non-blocking Wingbox scan via `ctx.fns.codeSafety.startGate`
 * for all modes (`Run Gate`, `vs origin/main`, `Full Scan`) by default (or runs synchronously when
 * `sync=true` is passed) and returns the updated `#code-safety-findings` HTML fragment plus OOB overview.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.gate`, `startGate`, and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request with optional form/JSON/query parameters (`workspace`, `failOn`, `base`, `checks`, `fullRepo`, `sync`).
 * @returns HTML fragment Response (`text/html; charset=utf-8`).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<Response> {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const url = new URL(opts.req.url);
    const fields = await parseRequestFields(opts.req);

    const rawWorkspace = (fields.workspace ?? url.searchParams.get("workspace") ?? "").trim();
    let workspace = "";
    if (rawWorkspace) {
        const validateFn = (ctx.fns.codeSafety as {
            validateWorkspace?: (o: { workspace?: string }) => Promise<{ ok: boolean; workspace: string; error?: string }>;
        })?.validateWorkspace;
        const check = typeof validateFn === "function"
            ? await validateFn({ workspace: rawWorkspace })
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
        workspace = check.workspace;
    }
    const base = (fields.base ?? url.searchParams.get("base") ?? "").trim();
    const rawChecks = (fields.checks ?? url.searchParams.get("checks") ?? "").trim();
    const checks = rawChecks
        ? rawChecks.split(",").map((part) => part.trim()).filter(Boolean)
        : [];
    const rawFailOn = (fields.failOn ?? url.searchParams.get("failOn") ?? "").trim();
    const failOn: "error" | "warning" | undefined = rawFailOn === "error" || rawFailOn === "warning"
        ? rawFailOn
        : undefined;
    const rawFullRepo = (fields.fullRepo ?? url.searchParams.get("fullRepo") ?? "").trim().toLowerCase();
    const fullRepo = rawFullRepo === "true" || rawFullRepo === "1";
    const rawSync = (fields.sync ?? url.searchParams.get("sync") ?? "").trim().toLowerCase();
    const syncRun = rawSync === "true" || rawSync === "1";
    const surface = (fields.surface ?? url.searchParams.get("surface") ?? "").trim().toLowerCase();
    const isCardSurface = surface === "card" || surface === "chatcard";

    const resolvedWorkspace = resolveWorkspace(ctx, workspace || undefined);
    const cardWorkspace = workspace ? resolvedWorkspace : "";
    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    const existingRun = state?.runningByWorkspace?.[resolvedWorkspace] ?? null;

    if (existingRun) {
        if (isCardSurface) {
            return new Response(renderCardActions(ctx, cardWorkspace || existingRun.workspace, existingRun, null, false), {
                status: 200,
                headers: { "content-type": "text/html; charset=utf-8" },
            });
        }
        const html = renderProgressCard(ctx, existingRun);
        const oob = renderScanningOverviewOob(ctx, existingRun);
        return new Response(html + oob, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const startGateFn = (ctx.fns.codeSafety as {
        startGate?: (o: Record<string, unknown>) => Promise<{ started: boolean; running: types.codeSafety.RunningGate; throttled?: boolean }>;
    })?.startGate;

    let gate: types.codeSafety.GateResult | null = null;
    if (!syncRun && typeof startGateFn === "function") {
        try {
            const started = await startGateFn({
                ...(workspace ? { workspace } : {}),
                ...(base ? { base } : {}),
                ...(checks.length ? { checks } : {}),
                ...(failOn ? { failOn } : {}),
                ...(fullRepo ? { fullRepo: true } : {}),
            });
            if (started.throttled) {
                const cached = lookupWorkspaceGate(state, resolvedWorkspace);
                if (isCardSurface) {
                    return new Response(
                        renderCardActions(ctx, cardWorkspace, null, cached.gate, cached.wasCancelled),
                        {
                            status: 200,
                            headers: { "content-type": "text/html; charset=utf-8" },
                        },
                    );
                }
                if (cached.gate) {
                    gate = cached.gate;
                } else {
                    const readyHtml = `<div id="code-safety-findings">${w.card({
                        title: "Latest Gate Findings",
                        icon: "shield-check",
                        body: w.empty({
                            title: "Ready to scan",
                            icon: "shield-check",
                            hint: "Click Run Gate to evaluate this workspace with Wingbox.",
                        }),
                    })}</div>`;
                    const oobReady = await renderOverviewOob(ctx, workspace, null);
                    return new Response(readyHtml + oobReady, {
                        status: 200,
                        headers: { "content-type": "text/html; charset=utf-8" },
                    });
                }
            } else {
                if (isCardSurface) {
                    return new Response(
                        renderCardActions(ctx, cardWorkspace || started.running.workspace, started.running, null, false),
                        {
                            status: 200,
                            headers: { "content-type": "text/html; charset=utf-8" },
                        },
                    );
                }
                const html = renderProgressCard(ctx, started.running);
                const oob = renderScanningOverviewOob(ctx, started.running);
                return new Response(html + oob, {
                    status: 200,
                    headers: { "content-type": "text/html; charset=utf-8" },
                });
            }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (isCardSurface) {
                return new Response(
                    renderCardActions(ctx, cardWorkspace, null, null, false, message),
                    {
                        status: 200,
                        headers: { "content-type": "text/html; charset=utf-8" },
                    },
                );
            }
            const fallback = `<div id="code-safety-findings">${w.card({
                title: "Latest Gate Findings",
                icon: "shield-check",
                tone: "danger",
                body: w.empty({
                    title: "Gate run failed",
                    icon: "warning",
                    hint: message,
                    tone: "danger",
                }),
            })}</div>`;
            const oobError = await renderOverviewOob(ctx, workspace, null, message);
            return new Response(fallback + oobError, {
                status: 200,
                headers: { "content-type": "text/html; charset=utf-8" },
            });
        }
    }

    if (!gate) {
        try {
            gate = await ctx.fns.codeSafety.gate({
                ...(workspace ? { workspace } : {}),
                ...(base ? { base } : {}),
                ...(checks.length ? { checks } : {}),
                ...(failOn ? { failOn } : {}),
                ...(fullRepo ? { fullRepo: true } : {}),
            });
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (isCardSurface) {
                return new Response(
                    renderCardActions(ctx, cardWorkspace, null, null, false, message),
                    {
                        status: 200,
                        headers: { "content-type": "text/html; charset=utf-8" },
                    },
                );
            }
            const fallback = `<div id="code-safety-findings">${w.card({
                title: "Latest Gate Findings",
                icon: "shield-check",
                tone: "danger",
                body: w.empty({
                    title: "Gate run failed",
                    icon: "warning",
                    hint: message,
                    tone: "danger",
                }),
            })}</div>`;
            const oobError = await renderOverviewOob(ctx, workspace, null, message);
            return new Response(fallback + oobError, {
                status: 200,
                headers: { "content-type": "text/html; charset=utf-8" },
            });
        }
    }

    if (isCardSurface) {
        const cancelled = isCancelledGate(gate);
        return new Response(
            renderCardActions(ctx, cardWorkspace, null, cancelled ? null : gate, cancelled),
            {
                status: 200,
                headers: { "content-type": "text/html; charset=utf-8" },
            },
        );
    }

    if (isCancelledGate(gate)) {
        const cancelledHtml = `<div id="code-safety-findings">${w.card({
            title: "Latest Gate Findings",
            icon: "shield-check",
            actions: w.badge({ text: "CANCELLED", tone: "neutral" }),
            body: w.empty({
                title: "Scan cancelled",
                icon: "x-circle",
                hint: "Run Gate (fast diff) or Full Scan when ready.",
            }),
        })}</div>`;
        const oobCancelled = await renderOverviewOob(ctx, workspace, gate);
        return new Response(cancelledHtml + oobCancelled, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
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

    const html = `<div id="code-safety-findings">${w.card({
        title: "Latest Gate Findings",
        icon: "shield-check",
        actions: headerBadges,
        tone: gate.status === "fail" || gate.status === "unavailable" ? "danger" : undefined,
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: [metaRow, errorBlock, truncatedNote, findingsList].filter(Boolean).join(""),
        }),
    })}</div>`;

    const oobOverview = await renderOverviewOob(ctx, workspace, gate);

    return new Response(html + oobOverview, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
    });
}

function lookupWorkspaceGate(
    state: types.codeSafety.State | undefined,
    workspace: string,
): { gate: types.codeSafety.GateResult | null; wasCancelled: boolean } {
    const fallback = state?.lastGate ?? null;
    const rawGate = state?.byWorkspace?.[workspace]
        ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null);
    const wasCancelled = Boolean(state?.cancelledByWorkspace?.[workspace] || isCancelledGate(rawGate));
    return {
        gate: isCancelledGate(rawGate) ? null : rawGate,
        wasCancelled,
    };
}

type CardDotState = "scanning" | "pass" | "warn" | "fail" | "idle";

function describeCardStatus(
    running: types.codeSafety.RunningGate | null,
    gate: types.codeSafety.GateResult | null,
    wasCancelled: boolean,
    errorMessage?: string,
): { state: CardDotState; count: string; title: string; ariaLabel: string } {
    if (running) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
        return {
            state: "scanning",
            count: "",
            title: `${running.stage} (${elapsedSec}s)`,
            ariaLabel: `Open Code Safety — scanning (${elapsedSec}s)`,
        };
    }
    if (errorMessage) {
        return {
            state: "fail",
            count: "",
            title: `Gate run failed: ${errorMessage}`,
            ariaLabel: "Open Code Safety — gate run failed",
        };
    }
    if (wasCancelled && !gate) {
        return {
            state: "idle",
            count: "",
            title: "Last scan cancelled",
            ariaLabel: "Open Code Safety — cancelled",
        };
    }
    if (!gate) {
        return {
            state: "idle",
            count: "",
            title: "Not run yet",
            ariaLabel: "Open Code Safety — not run",
        };
    }
    if (gate.status === "disabled") {
        return {
            state: "idle",
            count: "",
            title: "Code Safety disabled",
            ariaLabel: "Open Code Safety — disabled",
        };
    }
    if (gate.status === "unavailable") {
        return {
            state: "fail",
            count: "",
            title: gate.error ? `Unavailable: ${gate.error}` : "Wingbox unavailable",
            ariaLabel: "Open Code Safety — unavailable",
        };
    }
    if (gate.status === "fail" || gate.counts.error > 0) {
        const count = gate.counts.error > 0 ? String(gate.counts.error) : "";
        return {
            state: "fail",
            count,
            title: `Fail (${gate.counts.error} err, ${gate.counts.warning} warn, ${gate.checkedFiles} files)`,
            ariaLabel: `Open Code Safety — fail (${gate.counts.error} errors)`,
        };
    }
    if (gate.status === "warn" || gate.counts.warning > 0) {
        const count = gate.counts.warning > 0 ? String(gate.counts.warning) : "";
        return {
            state: "warn",
            count,
            title: `Warn (${gate.counts.warning} warnings, ${gate.checkedFiles} files)`,
            ariaLabel: `Open Code Safety — ${gate.counts.warning} warnings`,
        };
    }
    return {
        state: "pass",
        count: "",
        title: `Pass (${gate.checkedFiles} files, 0 errors)`,
        ariaLabel: `Open Code Safety — pass (${gate.checkedFiles} files)`,
    };
}

function renderCardActions(
    ctx: Context,
    workspace: string,
    running: types.codeSafety.RunningGate | null,
    gate: types.codeSafety.GateResult | null,
    wasCancelled: boolean,
    errorMessage?: string,
): string {
    const esc = (value: unknown): string => ctx.fns.w.escape({ text: value });
    const rowBase = "chat-row flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-base-200 hover:text-base-content";
    const status = describeCardStatus(running, gate, wasCancelled, errorMessage);
    const dashboardHref = workspace
        ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
        : "/codeSafety";

    let runRow: string;
    if (running) {
        const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
        runRow = `<button type="button" class="${rowBase} cs-card-run" data-action="run-gate-card" disabled aria-busy="true" title="${esc(`${running.stage} (${elapsedSec}s)`)}"><progress class="cs-spinner shrink-0" aria-label="Scanning workspace"></progress><span class="min-w-0 truncate">Scanning…</span><span class="ml-auto shrink-0 font-mono text-3xs text-faint cs-tabular">${elapsedSec}s</span></button>`;
    } else {
        const runVals: Record<string, string> = workspace
            ? { surface: "card", workspace }
            : { surface: "card" };
        runRow = `<button type="button" class="${rowBase} cs-card-run" data-action="run-gate-card" title="Run Wingbox quality gate on this workspace" hx-post="/codeSafety/run" hx-vals="${esc(JSON.stringify(runVals))}" hx-target="#code-safety-card-actions" hx-swap="outerHTML" hx-trigger="click delay:250ms" hx-sync="this:drop" hx-disabled-elt="this" hx-indicator="this"><span class="cs-card-run-idle flex min-w-0 flex-1 items-center gap-2"><i class="ph ph-play shrink-0 text-sm" aria-hidden="true"></i><span class="min-w-0 truncate">Run gate</span></span><span class="cs-card-run-busy min-w-0 flex-1 items-center gap-2"><progress class="cs-spinner shrink-0" aria-label="Scanning workspace"></progress><span class="min-w-0 truncate">Scanning…</span></span></button>`;
    }

    const countHtml = status.count
        ? `<span class="cs-card-count font-mono text-3xs cs-tabular">${esc(status.count)}</span>`
        : "";
    const statusIndicator = `<span class="cs-card-status ml-auto shrink-0 inline-flex items-center gap-1" data-status="${esc(status.state)}" aria-hidden="true">${countHtml}<span class="cs-status-dot" data-state="${esc(status.state)}"></span></span>`;
    const openRow = `<a href="${esc(dashboardHref)}" class="${rowBase} cs-card-open" title="${esc(status.title)}" aria-label="${esc(status.ariaLabel)}"><i class="ph ph-shield-check shrink-0 text-sm" aria-hidden="true"></i><span class="min-w-0 flex-1 truncate">Open Code Safety</span>${statusIndicator}</a>`;

    if (running) {
        const pollWorkspace = running.workspace || workspace;
        const progressUrl = pollWorkspace
            ? `/codeSafety/progress?surface=card&workspace=${encodeURIComponent(pollWorkspace)}`
            : "/codeSafety/progress?surface=card";
        return `<div id="code-safety-card-actions" class="cs-card-actions flex flex-col" aria-busy="true" hx-get="${esc(progressUrl)}" hx-trigger="every 1s" hx-target="this" hx-swap="outerHTML" hx-sync="this:drop">${runRow}${openRow}</div>`;
    }

    return `<div id="code-safety-card-actions" class="cs-card-actions flex flex-col">${runRow}${openRow}</div>`;
}

function resolveWorkspace(ctx: Context, explicit?: string): string {
    if (explicit && explicit.trim()) return resolve(explicit.trim());
    const projectRootFn = (ctx.fns as { procs?: { project?: { projectRoot?: (o: Record<string, never>) => string } } })?.procs?.project?.projectRoot;
    if (typeof projectRootFn === "function") {
        try {
            const root = projectRootFn({});
            if (typeof root === "string" && root.trim()) return resolve(root);
        } catch {
            return typeof ctx.state?.root === "string" && ctx.state.root.trim() ? resolve(ctx.state.root) : resolve(process.cwd());
        }
    }
    if (typeof ctx.state?.root === "string" && ctx.state.root.trim()) return resolve(ctx.state.root);
    return resolve(process.cwd());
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

function renderScanningOverviewOob(
    ctx: Context,
    running: types.codeSafety.RunningGate,
): string {
    const w = ctx.fns.w;
    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
    const hasGraph = existsSync(join(running.workspace, ".wingbox", "index.sexp"));
    const hasConfig = existsSync(join(running.workspace, ".wingbox", "config.yaml"));
    const bin = state?.lastBin;
    const meta = state?.lastMeta;

    const statsHtml = w.stats({
        items: [
            {
                label: "Wingbox",
                value: meta && !meta.enabled ? "Disabled" : bin && !bin.available ? "Unavailable" : "Available",
                sub: bin?.version ? `v${bin.version} (${bin.binSource})` : bin?.binSource,
                tone: meta && !meta.enabled ? "warning" : bin && !bin.available ? "danger" : "success",
                role: "wingbox-status",
            },
            {
                label: "Code Graph",
                value: hasGraph ? "Indexed" : "Indexing…",
                sub: hasConfig ? ".wingbox/config.yaml" : "default config",
                tone: hasGraph ? "success" : "info",
                role: "graph-status",
            },
            {
                label: "Fail Threshold",
                value: meta?.failOn ?? "error",
                sub: meta?.dispatchRoots.length
                    ? `dispatch: ${meta.dispatchRoots.join(", ")}`
                    : "no dispatch roots",
                tone: "info",
                role: "fail-threshold",
            },
            {
                label: "Latest Gate",
                value: "Scanning…",
                sub: `${running.stage} · ${elapsedSec}s`,
                tone: "info",
                role: "gate-status",
            },
        ],
    });

    return `<div id="code-safety-overview" hx-swap-oob="true">${statsHtml}</div>`;
}

async function renderOverviewOob(
    ctx: Context,
    workspace: string,
    gate: types.codeSafety.GateResult | null,
    errorText?: string,
): Promise<string> {
    const w = ctx.fns.w;
    let status: types.codeSafety.Status | null = null;
    try {
        if (typeof ctx.fns.codeSafety?.status === "function") {
            status = await ctx.fns.codeSafety.status(workspace ? { workspace } : {});
        }
    } catch {
        // Best-effort status refresh for OOB overview strip; fall back to gate summary only.
        status = null;
    }

    const wingboxStatTone: "success" | "warning" | "danger" = !status
        ? (gate?.status === "unavailable" ? "danger" : "success")
        : !status.enabled
            ? "warning"
            : status.available
                ? "success"
                : "danger";
    const wingboxStatValue = !status
        ? (gate?.status === "unavailable" ? "Unavailable" : "Available")
        : !status.enabled
            ? "Disabled"
            : status.available
                ? "Available"
                : "Unavailable";
    const wingboxStatSub = status
        ? (status.version
            ? `v${status.version} (${status.binSource})`
            : status.binSource === "none"
                ? "binary not found"
                : status.binSource)
        : undefined;

    const gateItem = gate && isCancelledGate(gate)
        ? {
            label: "Latest Gate",
            value: "Cancelled",
            sub: "Run Gate when ready",
            role: "gate-status",
        }
        : gate
            ? {
                label: "Latest Gate",
                value: gate.status.toUpperCase(),
                sub: `${gate.counts.error} err / ${gate.counts.warning} warn (${gate.checkedFiles} files)`,
                tone: (gate.status === "pass"
                    ? "success"
                    : gate.status === "warn" || gate.status === "disabled"
                        ? "warning"
                        : "danger") as "success" | "warning" | "danger",
                role: "gate-status",
            }
            : {
                label: "Latest Gate",
                value: "ERROR",
                sub: errorText ? errorText.slice(0, 60) : "Gate run failed",
                tone: "danger" as const,
                role: "gate-status",
            };

    const statsHtml = w.stats({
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
                value: status ? (status.hasGraph ? "Indexed" : "Not indexed") : "Checked",
                sub: status ? (status.hasConfig ? ".wingbox/config.yaml" : "default config") : undefined,
                tone: status ? (status.hasGraph ? "success" : "warning") : "info",
                role: "graph-status",
            },
            {
                label: "Fail Threshold",
                value: status?.failOn ?? gate?.failOn ?? "error",
                sub: status?.dispatchRoots.length
                    ? `dispatch: ${status.dispatchRoots.join(", ")}`
                    : "no dispatch roots",
                tone: "info",
                role: "fail-threshold",
            },
            gateItem,
        ],
    });

    return `<div id="code-safety-overview" hx-swap-oob="true">${statsHtml}</div>`;
}

function isCancelledGate(gate: types.codeSafety.GateResult | null | undefined): boolean {
    if (!gate) return false;
    return gate.status === "cancelled"
        || (gate.status === "unavailable" && /cancelled/i.test(gate.error ?? ""));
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

async function parseRequestFields(req: Request): Promise<Record<string, string>> {
    const contentType = req.headers.get("content-type") ?? "";
    try {
        if (contentType.includes("application/json")) {
            const text = await req.text();
            if (!text.trim()) return {};
            const parsed: unknown = JSON.parse(text);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
            const out: Record<string, string> = {};
            for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
                if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
                    out[key] = String(value);
                } else if (Array.isArray(value)) {
                    const items = value
                        .filter((item): item is string => typeof item === "string")
                        .map((item) => item.trim())
                        .filter(Boolean);
                    if (items.length) out[key] = items.join(",");
                }
            }
            return out;
        }
        if (
            contentType.includes("application/x-www-form-urlencoded")
            || contentType.includes("multipart/form-data")
        ) {
            const form = await req.formData();
            const out: Record<string, string> = {};
            for (const [key, value] of form.entries()) {
                if (typeof value === "string") out[key] = value;
            }
            return out;
        }
        return {};
    } catch {
        // Malformed or empty request body falls back to query parameters.
        return {};
    }
}
