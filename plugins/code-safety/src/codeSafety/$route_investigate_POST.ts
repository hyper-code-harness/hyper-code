/**
 * POST /codeSafety/investigate — creates a Hyper Issue and launches a Hyper agent
 * to investigate a Wingbox gate finding, returning inline clickable links for HTMX swap.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.investigate` and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request with finding fields (`ruleId`, `family`, `severity`, `file`, `line`, `message`, optional `hint`, `workspace`).
 * @returns Inline HTML fragment Response (`text/html; charset=utf-8`).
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

    const read = (key: string): string => (fields[key] ?? url.searchParams.get(key) ?? "").trim();
    const ruleId = read("ruleId");
    const family = read("family") || "gate";
    const rawSeverity = read("severity");
    const severity: "error" | "warning" | "info" =
        rawSeverity === "error" || rawSeverity === "warning" || rawSeverity === "info"
            ? rawSeverity
            : "warning";
    const file = read("file");
    const parsedLine = Number(read("line"));
    const line = Number.isInteger(parsedLine) && parsedLine > 0 ? parsedLine : 1;
    const message = read("message");
    const hint = read("hint");
    const workspace = read("workspace");

    if (!ruleId || !file || !message) {
        const invalidHtml = w.badge({
            text: "Missing finding fields",
            tone: "danger",
            title: "ruleId, file, and message are required to start an investigation",
        });
        return new Response(invalidHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    type InvestigateOutput = {
        ok: boolean;
        issueId: string | null;
        issueHref: string | null;
        agentId: string | null;
        agentHref: string | null;
        error?: string;
    };

    let result: InvestigateOutput;
    try {
        result = await ctx.fns.codeSafety.investigate({
            ruleId,
            family,
            severity,
            file,
            line,
            message,
            ...(hint ? { hint } : {}),
            ...(workspace ? { workspace } : {}),
            createIssue: true,
        }) as InvestigateOutput;
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        const failHtml = w.box({
            mix: { layout: "row", gap: "s1", wrap: true, align: "center", text: "small" },
            body: `${w.badge({ text: "Investigate failed", tone: "danger", title: msg })}<span>${esc(msg)}</span>`,
        });
        return new Response(failHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const parts: string[] = [];

    if (result.issueHref) {
        parts.push(w.button({
            label: result.issueId ? `Issue ${result.issueId}` : "View Issue",
            icon: "bug",
            size: "sm",
            title: "Open tracked Hyper Issue",
            action: { href: result.issueHref },
        }));
    }

    if (result.agentHref) {
        parts.push(w.button({
            label: "Open agent ->",
            icon: "sparkle",
            size: "sm",
            tone: "primary",
            title: result.agentId ? `Open investigating agent ${result.agentId}` : "Open investigating agent",
            action: { href: result.agentHref },
        }));
    }

    if (!result.ok) {
        const errText = result.error ?? "Could not start investigation";
        parts.push(w.badge({ text: "Investigate failed", tone: "danger", title: errText }));
        parts.push(`<span>${esc(errText)}</span>`);
    } else if (parts.length === 0) {
        parts.push(w.badge({ text: "Investigation started", tone: "success" }));
    }

    const html = w.box({
        mix: { layout: "row", gap: "s1", wrap: true, align: "center", text: "small" },
        body: parts.join(""),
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
