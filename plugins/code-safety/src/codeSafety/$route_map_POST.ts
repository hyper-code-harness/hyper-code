/**
 * POST /codeSafety/map — validates `workspace`, invokes `ctx.fns.codeSafety.buildMap`
 * (`wingbox build <workspace>`) to generate/refresh `<workspace>/.wingbox/map.html`,
 * and returns the updated `#code-safety-map-viewer` HTML fragment for HTMX swap.
 *
 * @param ctx - Runtime context providing `ctx.fns.codeSafety.validateWorkspace`, `buildMap`, and `ctx.fns.w`.
 * @param _session - Unused request session.
 * @param opts - HTTP route options containing the incoming `Request`.
 * @returns HTML fragment Response (`text/html; charset=utf-8`).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: { req: Request },
): Promise<Response> {
    const w = ctx.fns.w;
    const esc = (value: unknown): string => w.escape({ text: value });
    const iconHtml = (name: string, size: 12 | 14 | 16 = 14): string =>
        typeof (w as { icon?: (o: { name: string; size?: 12 | 14 | 16 }) => string }).icon === "function"
            ? (w as { icon: (o: { name: string; size?: 12 | 14 | 16 }) => string }).icon({ name, size })
            : "";

    const url = new URL(opts.req.url);
    const fields = await parseRequestFields(opts.req);
    const rawWorkspace = (fields.workspace ?? url.searchParams.get("workspace") ?? "").trim();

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
            {
                status: 400,
                headers: {
                    "content-type": "text/html; charset=utf-8",
                    "cache-control": "no-store",
                },
            },
        );
    }

    const workspace = check.workspace;
    let result: types.codeSafety.BuildMapResult;
    try {
        result = await ctx.fns.codeSafety.buildMap({ workspace });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        result = {
            ok: false,
            workspace,
            mapPath: null,
            hasMap: false,
            elapsedMs: 0,
            exitCode: null,
            error: message,
        };
    }

    const mapBaseUrl = `/codeSafety/map?workspace=${encodeURIComponent(workspace)}`;
    const mapFrameSrc = `${mapBaseUrl}&theme=auto&embed=1&v=${Date.now()}`;
    const busyIndicator = `<span id="code-safety-map-busy" class="htmx-indicator" aria-live="polite">${w.spinner({ size: 16 })}</span>`;

    const buildButton = w.button({
        label: result.hasMap ? "Rebuild Map" : "Build 3D Map",
        icon: "arrows-clockwise",
        tone: result.hasMap ? "neutral" : "primary",
        size: "sm",
        marks: { action: "build-map" },
        title: "Run wingbox build offline to generate or refresh .wingbox/map.html",
        attrs: {
            "hx-indicator": "#code-safety-map-busy",
            "hx-disabled-elt": "this",
        },
        action: {
            post: "/codeSafety/map",
            vals: { workspace },
            target: "#code-safety-map-viewer",
            swap: "outerHTML",
        },
    });

    const fullscreenLink = result.hasMap
        ? `<a class="w-btn" data-tone="neutral" data-size="sm" data-action="open-map-fullscreen" href="${esc(mapBaseUrl)}" target="_blank" rel="noopener noreferrer" title="Open 3D Surfaces and Layers Map in a new browser tab">${iconHtml("arrow-square-out", 14)}<span>Open fullscreen</span></a>`
        : "";

    const statusBadge = result.ok
        ? w.badge({ text: `Built (${result.elapsedMs} ms)`, tone: "success" })
        : w.badge({ text: "BUILD FAILED", tone: "danger" });

    const errorBlock = !result.ok
        ? w.empty({
            title: "3D Map build failed",
            icon: "warning",
            hint: result.error ?? "Unable to generate .wingbox/map.html with wingbox build.",
            tone: "danger",
        })
        : "";

    const viewerContent = result.hasMap
        ? `<div class="cs-map-frame-wrap"><iframe class="cs-map-frame" src="${esc(mapFrameSrc)}" data-cs-map-frame title="Wingbox 3D Surfaces and Layers Map" loading="lazy"></iframe></div><script src="/codeSafety/map.js" defer></script>`
        : !result.ok
            ? ""
            : w.empty({
                title: "3D Map not available",
                icon: "cube",
                hint: "Click Build 3D Map to run wingbox build and generate .wingbox/map.html.",
            });

    const card = w.card({
        title: "3D Surfaces & Layers Map",
        icon: "cube",
        actions: `<div class="cs-map-toolbar">${[statusBadge, busyIndicator, buildButton, fullscreenLink].filter(Boolean).join("")}</div>`,
        tone: !result.ok ? "danger" : undefined,
        body: w.box({
            mix: { layout: "stack", gap: "s3" },
            body: [errorBlock, viewerContent].filter(Boolean).join(""),
        }),
    });

    return new Response(`<div id="code-safety-map-viewer">${card}</div>`, {
        status: 200,
        headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
        },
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
