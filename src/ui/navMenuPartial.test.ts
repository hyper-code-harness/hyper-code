import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// Every eligible same-origin Hyper link (#main tabs/breadcrumbs/cards, #dock, #dock-panel, #nav-results, popovers)
// swaps #main in place and pushes history through htmx so the shell never reloads or flickers. External links,
// same-page hashes, raw/binary/auth/API routes and explicit opt-outs keep native browser behavior.
test("universal partial navigation accepts app pages/tabs and excludes external, hash, raw, auth, API and opt-out links", async () => {
    const ctx: any = await mkTestCtx();
    const html = String(await ctx.fns.ui.navMenu({}));
    const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>", html.indexOf("<script>")));
    expect(() => new Function(script)).not.toThrow();

    const body = script.slice(script.indexOf("const baseHref"), script.indexOf("window.__navGo"));
    const buildHelpers = (currentHref = "http://hyper.local/plugins/code-safety") =>
        new Function("window", "document", "location", body + "; return { partial, resolvePartial, shouldIntercept };")(
            { htmx: { ajax: () => {} }, location: { href: currentHref } },
            { getElementById: (id: string) => id === "main" ? {} : null },
            { href: currentHref },
        );

    const { partial, shouldIntercept } = buildHelpers();

    for (const href of [
        "/llms",
        "/agent/abc",
        "/issues?project=a",
        "/plugins",
        "/plugins?tab=installed",
        "/plugins/code-safety",
        "/plugins/code-safety?tab=settings",
        "/plugins/code-safety?tab=functions",
        "/plugins/code-safety?tab=overview",
        "/settings",
        "/cron",
        "/auth/users",
        "/procs/modules/skill?name=code-safety",
        "/files/absolute/repo/src/events/index.ts",
        "?tab=settings",
        "http://hyper.local/plugins/code-safety?tab=functions",
    ]) {
        expect(partial(href)).toBe(true);
    }

    for (const href of [
        "",
        "   ",
        "#section",
        "/plugins/code-safety#section",
        "https://example.com",
        "//evil.example/x",
        "mailto:test@example.com",
        "javascript:void(0)",
        "tel:+33123456789",
        "/auth/login",
        "/auth/setup",
        "/auth/google",
        "/auth/logout",
        "/api/mobile/v1/agents",
        "/attachments/abc/123",
        "/files/raw?path=a",
        "/files/embed/tmp/a.md",
        "/files/absolute/tmp/a.bin?raw=1",
        "/files?path=a&embed=1",
        "/rpc/x",
        "/procs/events",
        "/procs/ui/htmx.js",
        "/canvas/framesExtension.zip",
        "/canvas/abc/mobile",
        "/code/tests",
        "/agent/abc/events",
        "/agent/abc/events.html",
        "/events",
        "/raw/file",
        "/download/file",
        "/export/download",
    ]) {
        expect(partial(href)).toBe(false);
    }

    const mkLink = (attrs: Record<string, string | true>, ancestors: Record<string, Record<string, string>> = {}) => ({
        getAttribute: (name: string) => {
            const v = attrs[name];
            return v === true ? "" : (v ?? null);
        },
        hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(attrs, name),
        closest: (selector: string) => {
            for (const part of selector.split(",").map(s => s.trim())) {
                if (ancestors[part]) {
                    const map = ancestors[part]!;
                    return { getAttribute: (n: string) => map[n] ?? null };
                }
                if (part === "[hx-boost]" && Object.prototype.hasOwnProperty.call(attrs, "hx-boost")) {
                    return { getAttribute: (n: string) => (attrs[n] === true ? "" : (attrs[n] ?? null)) };
                }
            }
            return null;
        },
    });
    const mkEvent = (overrides: Record<string, any> = {}) => ({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: { closest: () => null },
        ...overrides,
    });

    // Eligible links intercept
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/plugins/code-safety?tab=settings" }))).toBe(true);
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/plugins", target: "_self" }))).toBe(true);
    // Non-click hx-get (e.g. update badge polling on load/interval) still navigates on click
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/update", "hx-get": "/update/status", "hx-trigger": "load, every 15m" }))).toBe(true);

    // Modifiers / non-left button / already prevented
    for (const mod of [{ defaultPrevented: true }, { button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
        expect(shouldIntercept(mkEvent(mod), mkLink({ href: "/plugins" }))).toBe(false);
    }
    // Nested interactive control inside link
    expect(shouldIntercept(mkEvent({ target: { closest: () => ({}) } }), mkLink({ href: "/plugins" }))).toBe(false);

    // Explicit opt-outs and own HTMX click actions
    for (const attrs of [
        { href: "/plugins", target: "_blank" },
        { href: "/plugins", download: true },
        { href: "/plugins", "data-nav-new-tab": true },
        { href: "/plugins", "data-no-partial": true },
        { href: "/plugins", "hx-boost": "false" },
        { href: "/plugins", "hx-post": "/act" },
        { href: "/plugins", "hx-put": "/act" },
        { href: "/plugins", "hx-patch": "/act" },
        { href: "/plugins", "hx-delete": "/act" },
        { href: "/plugins", "hx-popup": "agent.info" },
        { href: "/plugins", "hx-get": "/plugins" },
        { href: "/plugins", "hx-get": "/plugins", "hx-trigger": "click" },
    ] as Array<Record<string, string | true>>) {
        expect(shouldIntercept(mkEvent(), mkLink(attrs))).toBe(false);
    }
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/plugins" }, { "[data-no-partial]": {} }))).toBe(false);
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/plugins" }, { "[data-canvas-body]": {} }))).toBe(false);
    expect(shouldIntercept(mkEvent(), mkLink({ href: "/plugins" }, { "[hx-boost]": { "hx-boost": "false" } }))).toBe(false);

    // Back/Forward history must go through htmx.ajax (never bare history.pushState)
    expect(script).toContain("window.htmx.ajax('GET', reqPath, { target: '#main', swap: 'innerHTML', push })");
    expect(script).not.toContain("history.pushState");
    // Universal window-level click listener (runs after element/document handlers like canvas.js and htmx)
    expect(script).toContain("window.addEventListener('click'");
    expect(script).toContain("event.target?.closest?.('a[href]')");
    expect(script).toContain("link.closest('[popover]')?.hidePopover?.()");
    expect(script).toContain("if (window.__navIsOpen?.()) window.__navClose?.()");
    // Fallback safety net for non-HTML / standalone full-document responses
    expect(script).toContain("document.addEventListener('htmx:after:request'");
    expect(script).toContain("location.assign(finalUrl)");
});

test("htmx:after:request never intercepts HX-Redirect, HX-Location or HX-Refresh with empty body", async () => {
    const ctx: any = await mkTestCtx();
    const html = String(await ctx.fns.ui.navMenu({}));
    const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>", html.indexOf("<script>")));

    const docListeners = new Map<string, Array<(event: any) => void>>();
    const assigned: string[] = [];
    const currentHref = "http://hyper.local/agent/a";
    const mockLocation = {
        href: currentHref,
        hash: "",
        assign: (url: string) => assigned.push(url),
    };
    const mockWindow = {
        htmx: { ajax: () => {} },
        location: mockLocation,
        addEventListener: () => {},
    };
    const mockDocument = {
        body: { addEventListener: () => {} },
        getElementById: (id: string) => (id === "main" ? {} : null),
        addEventListener: (type: string, fn: (event: any) => void) => {
            const list = docListeners.get(type) ?? [];
            list.push(fn);
            docListeners.set(type, list);
        },
    };

    new Function("window", "document", "location", "localStorage", script)(
        mockWindow,
        mockDocument,
        mockLocation,
        { getItem: () => null, setItem: () => {} },
    );

    const afterRequest = docListeners.get("htmx:after:request")?.[0];
    expect(afterRequest).toBeDefined();

    const dispatch = (htmxCtx: Record<string, any>) => {
        let prevented = false;
        afterRequest!({
            detail: { ctx: htmxCtx },
            preventDefault: () => { prevented = true; },
        });
        return prevented;
    };

    // HTMX 4 HX-Redirect with empty body (via ctx.hx) must not be prevented or reassigned
    expect(dispatch({
        target: { id: "main" },
        request: { method: "GET", action: "/sidebar/draft", headers: {} },
        response: { status: 200, raw: { url: "http://hyper.local/sidebar/draft" }, headers: new Headers({ "HX-Redirect": "/agent/new-id" }) },
        hx: { redirect: "/agent/new-id" },
        text: "",
    })).toBe(false);
    expect(assigned).toEqual([]);

    // Header-only HX-Redirect / HX-Location / HX-Refresh with empty body must also pass through untouched
    for (const [header, value] of [
        ["HX-Redirect", "/agent/new-id"],
        ["HX-Location", "/plugins"],
        ["HX-Refresh", "true"],
    ] as const) {
        expect(dispatch({
            target: { id: "main" },
            request: { method: "GET", action: "/sidebar/draft", headers: {} },
            response: { status: 200, raw: { url: "http://hyper.local/sidebar/draft" }, headers: new Headers({ [header]: value }) },
            hx: {},
            text: "",
        })).toBe(false);
    }
    expect(assigned).toEqual([]);

    // Non-HTML GET response without HX redirect/location/refresh still triggers fallback navigation
    expect(dispatch({
        target: { id: "main" },
        request: { method: "GET", action: "/plugins", headers: {} },
        response: { status: 200, raw: { url: "http://hyper.local/plugins" }, headers: new Headers({ "content-type": "application/json" }) },
        hx: {},
        text: "{}",
    })).toBe(true);
    expect(assigned).toEqual(["http://hyper.local/plugins"]);
});
