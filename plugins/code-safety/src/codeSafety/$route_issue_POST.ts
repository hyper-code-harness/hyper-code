/**
 * POST /codeSafety/issue — creates (or deduplicates) a Hyper Issue for a Wingbox gate finding
 * and returns a compact inline status/link HTML fragment for HTMX swap.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.createIssue` and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options.
 * @param opts.req - Incoming HTTP request with finding fields (`ruleId`, `family`, `severity`, `file`, `line`, `message`, optional `hint`, `workspace`, `rowId`).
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
    const rowId = read("rowId");

    if (!ruleId || !file || !message) {
        const invalidHtml = w.badge({
            text: "Missing finding fields",
            tone: "danger",
            title: "ruleId, file, and message are required to create an issue",
        });
        return new Response(invalidHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    type CreateIssueOutput = {
        ok: boolean;
        created: boolean;
        issueId: string | null;
        issueHref: string | null;
        title: string;
        error?: string;
    };

    let result: CreateIssueOutput;
    try {
        result = await ctx.fns.codeSafety.createIssue({
            ruleId,
            family,
            severity,
            file,
            line,
            message,
            ...(hint ? { hint } : {}),
            ...(workspace ? { workspace } : {}),
        }) as CreateIssueOutput;
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        const failHtml = w.box({
            mix: { layout: "row", gap: "s1", wrap: true, align: "center", text: "small" },
            body: `${w.badge({ text: "Issue failed", tone: "danger", title: msg })}<span>${esc(msg)}</span>`,
        });
        return new Response(failHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    if (!result.ok) {
        const errText = result.error ?? "Could not create issue";
        const errHtml = w.box({
            mix: { layout: "row", gap: "s1", wrap: true, align: "center", text: "small" },
            body: `${w.badge({ text: "Issue failed", tone: "danger", title: errText })}<span>${esc(errText)}</span>`,
        });
        return new Response(errHtml, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
        });
    }

    const issueLabel = result.issueId
        ? `${result.created ? "Created" : "Existing"} ${result.issueId}`
        : result.created
            ? "Issue created"
            : "Existing issue";

    const issueControl = result.issueHref
        ? w.button({
            label: issueLabel,
            icon: "bug",
            size: "sm",
            tone: "success",
            title: result.title || issueLabel,
            action: { href: result.issueHref },
        })
        : w.badge({ text: issueLabel, tone: "success", title: result.title || issueLabel });

    const investigateVals: Record<string, string | number> = {
        ruleId,
        family,
        severity,
        file,
        line,
        message: message.slice(0, 500),
        ...(hint ? { hint: hint.slice(0, 300) } : {}),
        ...(workspace ? { workspace } : {}),
        ...(rowId ? { rowId } : {}),
    };

    const investigateTarget = rowId ? `#finding-actions-${rowId}` : "closest td";
    const investigateBtn = w.button({
        label: "Investigate",
        icon: "sparkle",
        size: "sm",
        marks: { action: "investigate-finding" },
        title: "Launch a Hyper agent to investigate this finding",
        attrs: { "hx-disabled-elt": "this" },
        action: {
            post: "/codeSafety/investigate",
            vals: investigateVals,
            target: investigateTarget,
            swap: "innerHTML",
        },
    });

    const html = w.box({
        mix: { layout: "row", gap: "s1", wrap: true, align: "center" },
        body: `${issueControl}${investigateBtn}`,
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
