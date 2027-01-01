import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry.ts";

describe("ui.layout", () => {
    // The bug this guards against: navigation attributes were declared on the
    // section that WRAPS the page. htmx inherits hx-target/hx-swap/hx-push-url
    // into every descendant, so the chat's tail poll — sitting inside #main —
    // answered itself by replacing the whole page and pushing
    // `/agent/wk/events.html?offset=62` into the address bar.
    test("the container that holds the page owns no navigation", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "<p>page</p>", title: "t" });

        const pageView = /<section id="page-view"[^>]*>/.exec(html)?.[0] ?? "";
        expect(pageView).not.toBe("");
        for (const attr of ["hx-target", "hx-swap", "hx-push-url", "hx-boost"]) {
            expect(pageView).not.toContain(attr);
        }
        expect(html).toContain('<main id="main"');
        expect(html).toContain("<p>page</p>");
    });

    test("navigation is the palette, not a tab strip", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "", title: "t" });

        expect(html).toContain('id="nav-overlay"');
        expect(html).not.toContain('id="agents-rail"');
        // No agent rail or tabs: reaching a page goes through the global menu;
        // quick access is only a thin strip of pinned page icons.
        expect(html).toContain('id="dock"');
        expect(html).not.toContain('data-action="open-tab"');
        const dock=/<nav [^>]*id="dock"[\s\S]*?<\/nav>/.exec(html)?.[0]??'';
        expect(dock).toContain('data-dock-id="menu"');
        expect(dock).toContain('id="theme-toggle"');
    });

    test("loads one synchronous theme controller before every stylesheet", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "", title: "t" });
        const tag = '<script src="/ui/theme.js"></script>';
        expect(html.split(tag)).toHaveLength(2);
        expect(html.indexOf(tag)).toBeLessThan(html.indexOf('<style>'));
        expect(html.indexOf(tag)).toBeLessThan(html.indexOf('<link rel="stylesheet"'));
        expect(html).not.toContain("localStorage.getItem('hyper-theme')");
        expect(html).toContain('id="theme-toggle"');
        expect(html).toContain('class="bg-base-200 text-base-content text-sm h-screen"');
    });

    test("provides one reusable dotted surface for chat and content pages", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "", title: "t" });
        expect(html).toContain(".dot-grid-surface {");
        expect(html).toContain("background-image: radial-gradient");
    });



    test("embed mode renders only the page surface for iframe previews", async () => {
        const ctx: any = await mkTestCtx();
        const session: any = { url: new URL("http://localhost/files/absolute/tmp/readme.md?embed=1"), req: new Request("http://localhost/files/absolute/tmp/readme.md?embed=1") };
        const html = await ctx.state.registry.ui.layout(ctx, session, { main: "<p>embedded</p>", title: "file" });
        expect(html).toContain("<p>embedded</p>");
        expect(html).not.toContain('id="dock"');
        expect(html).not.toContain('id="app-popup"');
        expect(html).not.toContain('id="nav-overlay"');
        expect(html).toContain("window.parent.postMessage({type:'ui.close-popup'}");
    });


    test("sidebar presentation reuses the live page without navigation and keeps popup hosts", async () => {
        const ctx: any = await mkTestCtx();
        const url = new URL("http://localhost/agent/ab?presentation=sidebar");
        const session: any = { url, req: new Request(url.toString()) };
        const main = '<div data-page="agent"><section id="chat-panel"><header>Chat</header><div id="messages" data-stream="live"></div></section><aside id="agent-meta-ab">Meta</aside></div>';
        const html = await ctx.state.registry.ui.layout(ctx, session, { main, currentId: "ab" });
        expect(html).toContain(main);
        expect(html).toMatch(/<body[^>]*data-presentation="sidebar"/);
        expect(html).toContain('data-agent-id="ab"');
        for (const id of ["dock", "nav-overlay", "mobile-nav-button", "theme-toggle"]) {
            expect(html).not.toContain(`id="${id}"`);
        }
        for (const id of ["app-popup", "app-popup-body", "secure-input-host"]) {
            expect(html).toContain(`id="${id}"`);
        }
        for (const script of ["/agent/chat.js", "/procs/events/client.js", "/ui/hotkeys.js", "/ui/popup.js", "/ui/meta.js"]) {
            expect(html).toMatch(new RegExp(`src="${script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?v=\\d+)?"`));
        }
        // These scoped overrides follow (rather than live inside) the mobile media query.
        expect(html).toMatch(/}\s*\/\* Sidebar presentation/);
        expect(html).toContain('body[data-presentation="sidebar"] #mobile-nav-button,');
        expect(html).toContain('body[data-presentation="sidebar"] #chat-panel > header { padding-left: .55rem !important; }');
        expect(html).toContain("event.data?.type!=='ui.close-popup'");
    });

    test("sidebar is explicit and does not change ordinary or embedded pages", async () => {
        const ctx: any = await mkTestCtx();
        for (const query of ["", "?presentation=other", "?presentation=sidebar&embed=1"]) {
            const url = new URL(`http://localhost/agent/ab${query}`);
            const html = await ctx.state.registry.ui.layout(ctx, { url, req: new Request(url.toString()) }, { main: "page" });
            expect(html).not.toMatch(/<body[^>]*data-presentation="sidebar"/);
            if (query.includes("embed=1")) {
                expect(html).not.toContain('id="app-popup"');
                expect(html).not.toContain('id="nav-overlay"');
                expect(html).toContain("window.parent.postMessage({type:'ui.close-popup'}");
            } else {
                expect(html).toContain('id="app-popup"');
                expect(html).toContain('id="nav-overlay"');
                expect(html).toContain('id="mobile-nav-button"');
            }
        }
    });

    test("layout=desktop marks <html> and swaps the phone breakpoints for the wide-screen ones", async () => {
        const ctx: any = await mkTestCtx();
        const url = new URL("http://localhost/agent/ab?presentation=sidebar&layout=desktop");
        const html = await ctx.state.registry.ui.layout(ctx, { url, req: new Request(url.toString()) }, { main: "page" });
        expect(html).toMatch(/<html data-layout="desktop">/);
        expect(html).toMatch(/<body[^>]*data-presentation="sidebar"/);
        expect(html).not.toContain("@media (max-width: 700px)");
        expect(html).not.toContain("@media (min-width: 701px)");
        expect(html).toContain("@media not all {");
        expect(html).toContain("@media all {");
        expect(html).toContain(':is(html[data-layout="desktop"] body, body:not([data-presentation="sidebar"])) [data-page="agent"]');
    });

    test("without layout=desktop the page keeps its viewport breakpoints", async () => {
        const ctx: any = await mkTestCtx();
        for (const query of ["", "?presentation=sidebar", "?layout=other"]) {
            const url = new URL(`http://localhost/agent/ab${query}`);
            const html = await ctx.state.registry.ui.layout(ctx, { url, req: new Request(url.toString()) }, { main: "page" });
            expect(html).toContain("<html>");
            expect(html).not.toContain('<html data-layout');
            expect(html).toContain("@media (max-width: 700px) {");
            expect(html).toContain("@media (min-width: 701px) {");
            expect(html).not.toContain("@media not all");
        }
    });

    test("host layout closes its popup when an embedded Files frame sends Escape", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "", title: "t" });
        expect(html).toContain("event.data?.type!=='ui.close-popup'");
        expect(html).toContain("dialog.close()");
    });

    test("dock side panel morphs in place so switching chats keeps DOM nodes and scroll position", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "", title: "t" });
        const panel = /<aside id="dock-panel"[^>]*>/.exec(html)?.[0] ?? "";
        expect(panel).toContain('hx-swap="innerMorph"');
    });

    test("renders an accessible dock-panel resizer outside #dock-panel and restores stored width before styles", async () => {
        const ctx: any = await mkTestCtx();
        const html = await ctx.fns.ui.layout({ main: "<p>page</p>", title: "t" });

        // Stored width is restored synchronously in <head> before stylesheets to prevent reload jumps.
        const widthScriptIdx = html.indexOf("localStorage.getItem('hyper-dock-panel-width')");
        expect(widthScriptIdx).toBeGreaterThan(-1);
        expect(widthScriptIdx).toBeLessThan(html.indexOf("<style>"));
        expect(html).toContain("--dock-panel-w");
        expect(html).toContain("clamp(min(180px, 50vw), var(--dock-panel-w, 16.5rem), min(480px, 50vw))");

        // Resizer sits as a direct sibling after #dock-panel so HTMX innerHTML swaps never remove it.
        const resizer = /<div id="dock-panel-resizer"[^>]*><\/div>/.exec(html)?.[0] ?? "";
        expect(resizer).toContain('class="dock-panel-resizer"');
        expect(resizer).toContain("data-dock-resizer");
        expect(resizer).toContain('role="separator"');
        expect(resizer).toContain('aria-orientation="vertical"');
        expect(resizer).toContain('aria-label="Resize sidebar"');
        expect(resizer).toContain('aria-controls="dock-panel"');
        expect(resizer).toContain('aria-valuemin="180"');
        expect(resizer).toContain('aria-valuemax="480"');
        expect(resizer).toContain('aria-valuenow="264"');
        expect(resizer).toContain('tabindex="0"');
        expect(html.indexOf("</aside>")).toBeLessThan(html.indexOf('id="dock-panel-resizer"'));

        // Hidden when navigation is omitted (embed and sidebar presentation).
        for (const query of ["?embed=1", "?presentation=sidebar"]) {
            const url = new URL(`http://localhost/agent/ab${query}`);
            const hiddenHtml = await ctx.state.registry.ui.layout(ctx, { url, req: new Request(url.toString()) }, { main: "page" });
            expect(hiddenHtml).not.toContain('id="dock-panel-resizer"');
        }
    });

});
