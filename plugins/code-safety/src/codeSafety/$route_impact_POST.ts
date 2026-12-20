/**
 * POST /codeSafety/impact — invokes `ctx.fns.codeSafety.impact({ target })` and
 * returns the blast-radius and callers HTML fragment for HTMX swap.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.impact` and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request containing `target` and optional `workspace` / `depth`.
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

    const target = (fields.target ?? url.searchParams.get("target") ?? "").trim();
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
    const rawDepth = (fields.depth ?? url.searchParams.get("depth") ?? "").trim();
    const parsedDepth = rawDepth ? Number(rawDepth) : Number.NaN;
    const depth = Number.isInteger(parsedDepth) && parsedDepth >= 1 && parsedDepth <= 10
        ? parsedDepth
        : undefined;

    if (!target) {
        const emptyHtml = w.empty({
            title: "Target required",
            icon: "magnifying-glass",
            hint: "Enter a file path or symbol name to analyze blast radius and callers.",
            tone: "danger",
        });
        return new Response(emptyHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    let result: types.codeSafety.ImpactResult;
    try {
        result = await ctx.fns.codeSafety.impact({
            target,
            ...(workspace ? { workspace } : {}),
            ...(depth !== undefined ? { depth } : {}),
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        const errorHtml = w.empty({
            title: "Impact analysis failed",
            icon: "warning",
            hint: message,
            tone: "danger",
        });
        return new Response(errorHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const isNoMatch = !result.ok && (
        result.suggestions.length > 0
        || /no[-_\s]?match|no matching file or symbol|multiple matches/i.test(result.error ?? "")
    );

    if (isNoMatch && result.suggestions.length > 0) {
        const title = result.suggestions.length === 1
            ? `Suggested match for ${result.target} — pick a target:`
            : `Multiple matches for ${result.target} — pick a target:`;
        const pickButtons = result.suggestions.map((suggestion) =>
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
                        depth: result.depth,
                        ...(workspace ? { workspace } : {}),
                    },
                    target: "#code-safety-impact",
                    swap: "innerHTML",
                },
            }),
        ).join("");
        const disambigCard = w.card({
            title,
            icon: "magnifying-glass",
            actions: w.badge({ text: `${result.suggestions.length} matches`, tone: "info" }),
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
        return new Response(disambigCard, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    if (isNoMatch && result.suggestions.length === 0) {
        const noMatchHtml = w.empty({
            title: "No matching target found",
            icon: "magnifying-glass",
            hint: `No matching file or symbol found for "${result.target}".`,
        });
        return new Response(noMatchHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const targetDisplay = result.normalizedTarget || result.target;
    const targetRow = w.box({
        mix: { layout: "row", gap: "s2", align: "center", text: "small", ink: "muted" },
        body: [
            `<span>Target:</span>`,
            w.box({
                tag: "span",
                mix: { grow: true, truncate: true, mono: true },
                body: `<code title="${esc(targetDisplay)}">${esc(targetDisplay)}</code>`,
            }),
            result.dispatchRootsInConfig
                ? w.badge({ text: "dispatch_roots active", tone: "info" })
                : result.dispatchRoots.length
                    ? w.badge({ text: `roots: ${result.dispatchRoots.join(", ")}`, tone: "neutral" })
                    : "",
        ].filter(Boolean).join(""),
    });

    const summaryStats = w.stats({
        items: [
            {
                label: "Direct Dependents",
                value: result.directCount,
                sub: `depth <= ${result.depth}`,
            },
            {
                label: "Total Impacted",
                value: result.totalCount,
                tone: result.totalCount >= 10 ? "warning" : undefined,
            },
            {
                label: "Call Sites",
                value: result.callers.length,
            },
        ],
    });

    const errorBlock = !result.ok && result.error
        ? w.empty({
            title: "Impact lookup issue",
            icon: "warning",
            hint: result.error,
            tone: "danger",
        })
        : "";

    const suggestionsBlock = result.suggestions.length > 0
        ? w.card({
            title: "Suggested Targets",
            icon: "magnifying-glass",
            body: w.table({
                columns: [{ key: "candidate", label: "Candidate" }],
                rows: result.suggestions.map((suggestion) => ({
                    candidate: { html: `<code>${esc(suggestion)}</code>` },
                })),
            }),
        })
        : "";

    const impactedBlock = w.card({
        title: "Impacted Files",
        icon: "file-code",
        actions: w.badge({ text: result.impactedFiles.length, tone: "neutral" }),
        body: w.table({
            columns: [
                { key: "file", label: "File" },
                { key: "depth", label: "Depth" },
                { key: "via", label: "Via" },
                { key: "through", label: "Through" },
            ],
            rows: result.impactedFiles.map((item) => ({
                file: { html: `<code>${esc(item.file)}</code>` },
                depth: item.depth,
                via: item.via,
                through: item.through ? { html: `<code>${esc(item.through)}</code>` } : "direct",
            })),
            empty: "No dependent files found",
        }),
    });

    const callersBlock = w.card({
        title: "Callers",
        icon: "git-branch",
        actions: w.badge({ text: result.callers.length, tone: "neutral" }),
        body: w.table({
            columns: [
                { key: "caller", label: "Caller" },
                { key: "location", label: "Location" },
                { key: "via", label: "Via" },
                { key: "snippet", label: "Snippet" },
            ],
            rows: result.callers.map((caller) => ({
                caller: { html: `<code>${esc(caller.callerQualified || caller.callerFn)}</code>` },
                location: { html: `<code>${esc(`${caller.file}:${caller.line}`)}</code>` },
                via: caller.via,
                snippet: { html: `<code>${esc(caller.snippet)}</code>` },
            })),
            empty: "No call sites found",
        }),
    });

    const html = w.box({
        mix: { layout: "stack", gap: "s3" },
        body: [targetRow, summaryStats, errorBlock, suggestionsBlock, impactedBlock, callersBlock]
            .filter(Boolean)
            .join(""),
    });

    return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
    });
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
