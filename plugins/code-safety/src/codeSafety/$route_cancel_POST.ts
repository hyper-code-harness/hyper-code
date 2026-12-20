import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * POST /codeSafety/cancel — cancels an active Wingbox scan for a workspace via
 * `ctx.fns.codeSafety.cancelGate` and returns the idle `#code-safety-findings` HTML fragment
 * (stopping HTMX polling) plus an OOB `#code-safety-overview`.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.cancelGate`, `ctx.state.codeSafety`, and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request with optional `workspace` form/JSON/query parameter.
 * @returns HTML fragment Response (`text/html; charset=utf-8`).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<Response> {
    const url = new URL(opts.req.url);
    const fields = await parseRequestFields(opts.req);
    const rawRequestedWorkspace = (fields.workspace ?? url.searchParams.get("workspace") ?? "").trim();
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
                ctx.fns.w.empty({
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
    const workspace = resolveWorkspace(ctx, requestedWorkspace || undefined);

    const cancelFn = (ctx.fns.codeSafety as {
        cancelGate?: (o: { workspace?: string }) => Promise<{ cancelled: boolean; workspace: string }>;
    })?.cancelGate;
    if (typeof cancelFn === "function") {
        await cancelFn({ workspace });
    }

    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    const fallback = state?.lastGate ?? null;
    const rawGate = state?.byWorkspace?.[workspace]
        ?? (fallback && (!fallback.workspace || resolve(fallback.workspace) === workspace) ? fallback : null);
    const gate = isCancelledGate(rawGate) ? null : rawGate;

    const html = renderCancelledFragment(ctx, gate);
    const oob = renderIdleOverviewOob(ctx, workspace, gate);

    return new Response(html + oob, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
    });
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

function isCancelledGate(gate: types.codeSafety.GateResult | null | undefined): boolean {
    if (!gate) return false;
    return gate.status === "cancelled"
        || (gate.status === "unavailable" && /cancelled/i.test(gate.error ?? ""));
}

function renderCancelledFragment(
    ctx: Context,
    gate: types.codeSafety.GateResult | null,
): string {
    const w = ctx.fns.w;
    if (!gate) {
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
    const esc = (value: unknown): string => w.escape({ text: value });
    const headerBadges = [
        w.badge({ text: gate.status.toUpperCase(), tone: statusTone(gate.status) }),
        w.badge({ text: `${gate.counts.error} errors`, tone: gate.counts.error > 0 ? "danger" : "neutral" }),
        w.badge({ text: `${gate.counts.warning} warnings`, tone: gate.counts.warning > 0 ? "warning" : "neutral" }),
        w.badge({ text: `${gate.checkedFiles} files`, tone: "neutral" }),
    ].join(" ");
    const notice = w.box({
        mix: { text: "small", ink: "muted" },
        body: esc(`Scan cancelled. Showing previous gate result (${gate.ranAt}).`),
    });
    return `<div id="code-safety-findings">${w.card({
        title: "Latest Gate Findings",
        icon: "shield-check",
        actions: headerBadges,
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: [
                notice,
                gate.findings.length === 0
                    ? w.empty({
                        title: gate.status === "pass" ? "No findings" : "No findings reported",
                        icon: gate.status === "pass" ? "check-circle" : "info",
                        hint: gate.error ?? `Checked ${gate.checkedFiles} file(s).`,
                        tone: gate.status === "pass" ? "success" : "neutral",
                    })
                    : w.table({
                        rows: gate.findings.map((finding) => ({
                            severity: { html: w.badge({ text: finding.severity.toUpperCase(), tone: severityTone(finding.severity) }) },
                            rule: { html: `<code>${esc(finding.ruleId)}</code>` },
                            family: finding.family,
                            location: { html: `<code>${esc(`${finding.file}:${finding.line}`)}</code>` },
                            message: finding.hint ? `${finding.message} — ${finding.hint}` : finding.message,
                        })),
                        columns: [
                            { key: "severity", label: "Severity" },
                            { key: "rule", label: "Rule" },
                            { key: "family", label: "Family" },
                            { key: "location", label: "Location" },
                            { key: "message", label: "Details" },
                        ],
                    }),
            ].join(""),
        }),
    })}</div>`;
}

function renderIdleOverviewOob(
    ctx: Context,
    workspace: string,
    gate: types.codeSafety.GateResult | null,
): string {
    const w = ctx.fns.w;
    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    const hasGraph = existsSync(join(workspace, ".wingbox", "index.sexp"));
    const hasConfig = existsSync(join(workspace, ".wingbox", "config.yaml"));
    const bin = state?.lastBin;
    const meta = state?.lastMeta;
    const enabled = meta?.enabled ?? true;
    const available = bin?.available ?? true;
    const binSource = bin?.binSource ?? "path";

    const gateItem = gate
        ? {
            label: "Latest Gate",
            value: gate.status.toUpperCase(),
            sub: `${gate.counts.error} err / ${gate.counts.warning} warn / ${gate.checkedFiles} files`,
            tone: statusTone(gate.status),
            role: "gate-status",
        }
        : {
            label: "Latest Gate",
            value: "Cancelled",
            sub: "Run Gate when ready",
            role: "gate-status",
        };

    const statsHtml = w.stats({
        items: [
            {
                label: "Wingbox",
                value: !enabled ? "Disabled" : available ? "Available" : "Unavailable",
                sub: bin?.version ? `v${bin.version} (${binSource})` : binSource === "none" ? "binary not found" : binSource,
                tone: !enabled ? "warning" : available ? "success" : "danger",
                role: "wingbox-status",
            },
            {
                label: "Code Graph",
                value: hasGraph ? "Indexed" : "Not indexed",
                sub: hasConfig ? ".wingbox/config.yaml" : "default config",
                tone: hasGraph ? "success" : "warning",
                role: "graph-status",
            },
            {
                label: "Fail Threshold",
                value: meta?.failOn ?? gate?.failOn ?? "error",
                sub: meta?.dispatchRoots.length ? `dispatch: ${meta.dispatchRoots.join(", ")}` : "no dispatch roots",
                tone: "info",
                role: "fail-threshold",
            },
            gateItem,
        ],
    });
    return `<div id="code-safety-overview" hx-swap-oob="true">${statsHtml}</div>`;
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
                }
            }
            return out;
        }
        if (contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data")) {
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
