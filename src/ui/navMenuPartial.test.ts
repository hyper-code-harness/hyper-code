import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// The global menu opens a page of this Hyper the way the rail does: only #main is swapped and the address is
// pushed. A full page load (location.href) threw away the rail, the canvas and the chat on every menu jump.
test("the menu opens own pages by swapping #main, and only other sites, sign-in and raw files load the page", async () => {
    const ctx: any = await mkTestCtx();
    const html = String(await ctx.fns.ui.navMenu({}));
    const script = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>", html.indexOf("<script>")));
    expect(() => new Function(script)).not.toThrow();
    const body = script.slice(script.indexOf("const partial"), script.indexOf("window.__navGo"));
    const partial = new Function("window", "document", body + "; return partial;")(
        { htmx: { ajax: () => {} } }, { getElementById: (id: string) => id === "main" ? {} : null });
    for (const href of ["/llms", "/agent/abc", "/issues?project=a"]) expect(partial(href)).toBe(true);
    for (const href of ["https://example.com", "//evil.example/x", "/auth/login", "/files/raw?path=a", "/rpc/x"]) expect(partial(href)).toBe(false);
    // Back/Forward: htmx restores only entries it pushed itself ({ htmx: true }); a bare history.pushState entry
    // changed the address on Back and left the old page in #main.
    expect(script).toContain("htmx.ajax('GET', href, { target: '#main', swap: 'innerHTML', push: 'true' })");
    expect(script).not.toContain("history.pushState");
    // The left sidebar (#dock-panel and #dock) uses the same partial #main swap so switching agents never
    // reloads the whole document.
    expect(script).toContain("#dock-panel a[href]");
    expect(script).toContain("#dock a[href]");
    expect(script).toContain("link.closest('[popover]')?.hidePopover?.()");
    expect(script).toContain("if (window.__navIsOpen?.()) window.__navClose?.()");
});
