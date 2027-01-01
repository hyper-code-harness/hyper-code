const HTML_HEADERS = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
} as const;

/**
 * GET /codeSafety/targets — returns ranked file, symbol, and finding target `<button role="option">`
 * items for the live typeahead combobox on the Code Safety Impact & Callers Lookup form.
 *
 * Strictly validates `workspace` via `codeSafety.validateWorkspace` (HTTP 400 on unregistered paths)
 * and reads query text from `?q=` or `?target=` (for HTMX input inclusion).
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety`, `ctx.fns.w`, and cached state.
 * @param _session - Unused request session.
 * @param opts - HTTP route options containing the incoming `Request`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<Response> {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const url = new URL(opts.req.url);
    const rawWorkspace = (url.searchParams.get("workspace") ?? "").trim();

    const validateFn = (ctx.fns.codeSafety as {
        validateWorkspace?: (o: { workspace?: string }) => Promise<{ ok: boolean; workspace: string; error?: string }>;
    })?.validateWorkspace;
    const check = typeof validateFn === "function"
        ? await validateFn({ workspace: rawWorkspace })
        : { ok: false, workspace: "", error: "Workspace validation unavailable." };

    if (!check.ok || !check.workspace) {
        return new Response(
            w.empty({
                title: "Invalid workspace",
                icon: "warning",
                hint: check.error ?? "Workspace is not registered in Hyper.",
                tone: "danger",
            }),
            { status: 400, headers: HTML_HEADERS },
        );
    }

    const query = (url.searchParams.get("q") ?? url.searchParams.get("target") ?? "").trim();
    const suggestFn = (ctx.fns.codeSafety as {
        suggestTargets?: (o: {
            workspace?: string;
            query?: string;
            limit?: number;
        }) => Promise<types.codeSafety.TargetSuggestion[]>;
    })?.suggestTargets;

    const suggestions = typeof suggestFn === "function"
        ? await suggestFn({ workspace: check.workspace, query })
        : [];

    if (suggestions.length === 0) {
        if (!query) {
            return new Response("", { status: 200, headers: HTML_HEADERS });
        }
        return new Response(
            `<div class="cs-target-empty" role="presentation">No matching targets for <code>${esc(query)}</code></div>`,
            { status: 200, headers: HTML_HEADERS },
        );
    }

    const html = suggestions.map((item, idx) => {
        const badgeText = item.meta || item.kind;
        return `<button type="button" role="option" id="cs-target-opt-${idx}" class="cs-target-option" tabindex="-1" aria-selected="false" data-target="${esc(item.target)}" data-kind="${esc(item.kind)}"><span class="cs-target-option-text" title="${esc(item.target)}">${esc(item.target)}</span><span class="cs-target-option-meta" data-kind="${esc(item.kind)}">${esc(badgeText)}</span></button>`;
    }).join("");

    return new Response(html, { status: 200, headers: HTML_HEADERS });
}
