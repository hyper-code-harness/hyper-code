import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * POST /codeSafety/toggle — toggles or sets `codeSafety.guardWrites` via `ctx.fns.codeSafety.toggleGuard`
 * and returns the updated Write Guard switch/checkbox HTML fragment for HTMX swap.
 *
 * Forwards optional `workspace` so enabling Write guard automatically launches a background gate
 * scan for that workspace, and emits OOB progress updates when toggled ON from the dashboard.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.toggleGuard` and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request (checkbox form submit or JSON `{ enabled?: boolean, workspace?: string }`).
 * @returns Updated toggle form HTML fragment (`text/html; charset=utf-8`).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<Response> {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const url = new URL(opts.req.url);
    const parsed = await parseToggleRequest(opts.req, url);
    let validatedWorkspace = "";
    if (parsed.workspace) {
        const validateFn = (ctx.fns.codeSafety as {
            validateWorkspace?: (o: { workspace?: string }) => Promise<{ ok: boolean; workspace: string; error?: string }>;
        })?.validateWorkspace;
        const check = typeof validateFn === "function"
            ? await validateFn({ workspace: parsed.workspace })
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
        validatedWorkspace = check.workspace;
    }

    const normSurface = parsed.surface.toLowerCase();
    const surface = normSurface === "chatcard" || normSurface === "card" ? "chatcard" : "dashboard";
    const formId = surface === "chatcard"
        ? "code-safety-chat-guard-toggle"
        : "code-safety-guard-toggle";
    const formName = surface === "chatcard"
        ? "code-safety-chat-guard"
        : "code-safety-guard";

    let guardWrites: boolean;
    let running: types.codeSafety.RunningGate | null = null;
    try {
        const res = await ctx.fns.codeSafety.toggleGuard({
            ...(parsed.enabled === undefined ? {} : { enabled: parsed.enabled }),
            ...(validatedWorkspace ? { workspace: validatedWorkspace } : {}),
        }) as { guardWrites: boolean; running?: types.codeSafety.RunningGate };
        guardWrites = Boolean(res.guardWrites);
        running = res.running ?? null;
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        const failHtml = `<div id="${esc(formId)}">${w.box({
            mix: { layout: "row", gap: "s1", wrap: true, align: "center", text: "small" },
            body: `${w.badge({ text: "Toggle failed", tone: "danger", title: msg })}<span>${esc(msg)}</span>`,
        })}</div>`;
        return new Response(failHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const inputId = surface === "chatcard"
        ? "code-safety-chat-guard-input"
        : "code-safety-guard-input";

    const body = surface === "chatcard"
        ? `<label for="${inputId}" class="w-switch chat-row flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-base-200 hover:text-base-content" title="Pre-check agent code edits before saving to disk"><i class="ph ph-shield-check shrink-0 text-sm" aria-hidden="true"></i><span class="w-switch-text min-w-0 truncate">Write guard</span><input id="${inputId}" type="checkbox" switch role="switch" data-field="enabled" name="enabled" value="1"${guardWrites ? " checked" : ""}><span class="w-switch-track" aria-hidden="true"></span></label>`
        : `<label for="${inputId}" class="w-switch" title="Pre-check agent code edits before saving to disk"><span class="w-switch-text"><span>Write guard</span></span><input id="${inputId}" type="checkbox" switch role="switch" data-field="enabled" name="enabled" value="1"${guardWrites ? " checked" : ""}><span class="w-switch-track" aria-hidden="true"></span></label>`;

    const vals: Record<string, string> = {
        submitted: "1",
        surface,
        ...(validatedWorkspace ? { workspace: validatedWorkspace } : {}),
    };

    const html = w.form({
        id: formId,
        form: formName,
        post: "/codeSafety/toggle",
        target: `#${formId}`,
        swap: "outerHTML",
        trigger: "change delay:250ms",
        layout: "row",
        vals,
        body,
    });

    if (guardWrites) {
        const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
        const resolvedWs = validatedWorkspace ? resolve(validatedWorkspace) : "";
        const activeRun = running ?? (resolvedWs ? (state?.runningByWorkspace?.[resolvedWs] ?? null) : null);
        if (activeRun) {
            if (surface === "chatcard") {
                const oobCard = renderCardRunningOob(ctx, validatedWorkspace ? resolvedWs : activeRun.workspace, activeRun);
                return new Response(html + oobCard, {
                    status: 200,
                    headers: { "content-type": "text/html; charset=utf-8" },
                });
            }
            const oobProgress = renderRunningProgressOob(ctx, activeRun);
            const oobOverview = renderScanningOverviewOob(ctx, activeRun);
            return new Response(html + oobProgress + oobOverview, {
                status: 200,
                headers: { "content-type": "text/html; charset=utf-8" },
            });
        }
    }

    return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
    });
}

function renderCardRunningOob(
    ctx: Context,
    workspace: string,
    running: types.codeSafety.RunningGate,
): string {
    const esc = (value: unknown): string => ctx.fns.w.escape({ text: value });
    const rowBase = "chat-row flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-base-200 hover:text-base-content";
    const elapsedSec = Math.max(0, Math.floor((Date.now() - running.startedAt) / 1000));
    const pollWorkspace = running.workspace || workspace;
    const progressUrl = pollWorkspace
        ? `/codeSafety/progress?surface=card&workspace=${encodeURIComponent(pollWorkspace)}`
        : "/codeSafety/progress?surface=card";
    const dashboardHref = workspace
        ? `/codeSafety?workspace=${encodeURIComponent(workspace)}`
        : "/codeSafety";
    const runRow = `<button type="button" class="${rowBase} cs-card-run" data-action="run-gate-card" disabled aria-busy="true" title="${esc(`${running.stage} (${elapsedSec}s)`)}"><progress class="cs-spinner shrink-0" aria-label="Scanning workspace"></progress><span class="min-w-0 truncate">Scanning…</span><span class="ml-auto shrink-0 font-mono text-3xs text-faint cs-tabular">${elapsedSec}s</span></button>`;
    const statusIndicator = `<span class="cs-card-status ml-auto shrink-0 inline-flex items-center gap-1" data-status="scanning" aria-hidden="true"><span class="cs-status-dot" data-state="scanning"></span></span>`;
    const openRow = `<a href="${esc(dashboardHref)}" class="${rowBase} cs-card-open" title="${esc(`${running.stage} (${elapsedSec}s)`)}" aria-label="${esc(`Open Code Safety — scanning (${elapsedSec}s)`)}"><i class="ph ph-shield-check shrink-0 text-sm" aria-hidden="true"></i><span class="min-w-0 flex-1 truncate">Open Code Safety</span>${statusIndicator}</a>`;
    return `<div id="code-safety-card-actions" class="cs-card-actions flex flex-col" hx-swap-oob="outerHTML" aria-busy="true" hx-get="${esc(progressUrl)}" hx-trigger="every 1s" hx-target="this" hx-swap="outerHTML" hx-sync="this:drop">${runRow}${openRow}</div>`;
}

function renderRunningProgressOob(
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

    return `<div id="code-safety-findings" hx-swap-oob="outerHTML" aria-busy="true" hx-get="${esc(progressUrl)}" hx-trigger="every 1s" hx-target="this" hx-swap="outerHTML">${card}</div>`;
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

function parseBoolString(raw: string): boolean | undefined {
    const norm = raw.trim().toLowerCase();
    if (norm === "true" || norm === "1" || norm === "on" || norm === "yes") return true;
    if (norm === "false" || norm === "0" || norm === "off" || norm === "no") return false;
    return undefined;
}

async function parseToggleRequest(
    req: Request,
    url: URL,
): Promise<{ enabled: boolean | undefined; surface: string; workspace: string }> {
    const contentType = req.headers.get("content-type") ?? "";
    const querySurface = (url.searchParams.get("surface") ?? "").trim();
    const queryWorkspace = (url.searchParams.get("workspace") ?? "").trim();
    const queryEnabledRaw = url.searchParams.get("enabled");

    try {
        if (contentType.includes("application/json")) {
            const text = await req.text();
            if (text.trim()) {
                const parsed: unknown = JSON.parse(text);
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    const obj = parsed as Record<string, unknown>;
                    const surface = typeof obj.surface === "string" ? obj.surface.trim() : querySurface;
                    const workspace = typeof obj.workspace === "string" ? obj.workspace.trim() : queryWorkspace;
                    if (typeof obj.enabled === "boolean") return { enabled: obj.enabled, surface, workspace };
                    if (typeof obj.enabled === "string") {
                        return { enabled: parseBoolString(obj.enabled), surface, workspace };
                    }
                    return { enabled: undefined, surface, workspace };
                }
            }
            return { enabled: undefined, surface: querySurface, workspace: queryWorkspace };
        }

        if (
            contentType.includes("application/x-www-form-urlencoded")
            || contentType.includes("multipart/form-data")
        ) {
            const form = await req.formData();
            const fields: Record<string, string> = {};
            for (const [key, value] of form.entries()) {
                if (typeof value === "string") fields[key] = value;
            }
            const surface = (fields.surface ?? querySurface).trim();
            const workspace = (fields.workspace ?? queryWorkspace).trim();
            if ("enabled" in fields) {
                return { enabled: parseBoolString(fields.enabled ?? ""), surface, workspace };
            }
            if (fields.submitted === "1" || fields.submitted === "true") {
                return { enabled: false, surface, workspace };
            }
            return { enabled: undefined, surface, workspace };
        }
    } catch {
        // Malformed or empty request body falls back to query parameters or flip.
        return {
            enabled: queryEnabledRaw !== null ? parseBoolString(queryEnabledRaw) : undefined,
            surface: querySurface,
            workspace: queryWorkspace,
        };
    }

    return {
        enabled: queryEnabledRaw !== null ? parseBoolString(queryEnabledRaw) : undefined,
        surface: querySurface,
        workspace: queryWorkspace,
    };
}
