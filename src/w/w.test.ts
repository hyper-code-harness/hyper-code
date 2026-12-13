import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

test("Action: exactly one kind, explicit request semantics, confirm on every kind", async () => {
    const ctx: any = await mkTestCtx();
    const A = (action: any) => ctx.fns.w.actionAttrs({ action });
    expect(() => A({})).toThrow(/exactly one/);
    expect(() => A({ href: "/a", post: "/b" })).toThrow(/exactly one/);
    expect(() => A({ get: "/x" })).toThrow(/target/);
    expect(A({ post: "/x" }).attrs).toContain('hx-swap="none"');
    expect(A({ get: "/x", target: "#out" }).attrs).toContain('hx-swap="innerHTML"');
    expect(A({ action: "go", confirm: "Sure?" }).attrs).toContain('hx-confirm="Sure?"');
    const pop = A({ popover: "m1" });
    expect(pop.attrs).toContain('anchor-name:--m1');
    expect(pop.attrs).toContain('aria-haspopup="true"');
});

test("URLs: local paths and http(s) only; protocol-relative and javascript: render no link", async () => {
    const ctx: any = await mkTestCtx();
    const u = (url: string, image = false) => ctx.fns.w.safeUrl({ url, image });
    expect(u("/agent/da")).toBe("/agent/da");
    expect(u("https://x.dev/a")).toBe("https://x.dev/a");
    expect(u("//evil.com")).toBeNull();
    expect(u("javascript:alert(1)")).toBeNull();
    expect(u("data:image/png;base64,AAA")).toBeNull();
    expect(u("data:image/png;base64,AAA", true)).toBe("data:image/png;base64,AAA");
    expect(ctx.fns.w.actionAttrs({ action: { href: "//evil.com" } }).tag).toBe("div");
    const msg = ctx.fns.w.message({ role: "user", html: "hi", attachments: [{ url: "javascript:x", name: "x" }, { url: "/a.png", name: "a", image: true }] });
    expect(msg).not.toContain("javascript:");
    expect(msg).toContain('src="/a.png"');
});

test("popover and menu: the opener is the widget itself — no button inside a button", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.menu({ id: "m", trigger: ctx.fns.w.button({ label: "Open", action: { popover: "m" } }), items: [{ label: "Copy" }, "-", { label: "Delete", danger: true }] });
    // No element opens inside another: every <button …> is closed before the next one starts.
    const opens = [...html.matchAll(/<\/?button\b/g)].map(m => m[0]);
    for (let i = 0; i < opens.length; i += 2) expect([opens[i], opens[i + 1]]).toEqual(["<button", "</button"]);
    expect(html.match(/<button/g)!.length).toBe(3); // opener + 2 items
    expect(html).toContain('role="menuitem" tabindex="-1"');
});

test("avatar: online is a mark the theme draws, not a different size", async () => {
    const ctx: any = await mkTestCtx();
    const on = await ctx.fns.w.avatar({ name: "Roman Pogorov", size: 24, online: true });
    const off = await ctx.fns.w.avatar({ name: "Roman Pogorov", size: 24 });
    expect(on).toContain("data-online");
    expect(off).not.toContain("data-online");
    expect(on).toContain('data-size="24"');
});

// The four widgets that used to read — the database, the session, the clock — draw from their opts alone, on the
// ctx a design board has (docs/draw-functions.md).
test("time, avatar, agentRow and personChip read nothing: they draw from opts on a board's ctx, and say so when given an id to look up", async () => {
    const ctx = await mkDrawCtx();
    const w = ctx.fns.w;
    const now = Date.UTC(2026, 10, 29, 12, 0, 0);
    const said = (html: string) => />([^<]*)<\/time>$/.exec(html)?.[1];
    expect([0, 59e3, 61e3, 3599e3, 3600e3, 86399e3, 3 * 86400e3, -5e3].map(ago => said(w.time({ ts: now - ago, format: "ago", now }))))
        .toEqual(["just now", "just now", "1 min ago", "59 min ago", "1 h ago", "23 h ago", "3 d ago", "just now"]);
    expect(() => w.time({ ts: now, format: "ago" })).toThrow(/needs `now`/);

    // An agent's face is its own icon or its model's logo; an agent nobody knows is a robot.
    const face = w.avatar({ agent: { icon: "", model: "anthropic:claude-opus-4-5" }, name: "Release <chat>", size: 32 });
    expect(face).toContain('data-kind="agent" title="Release &lt;chat&gt;"');
    expect(face).toContain('class="w-chat-icon" data-size="md"');
    expect(w.avatar({ agent: {}, name: "ab" })).toContain("ph-robot");

    const row = w.agentRow({ id: "ab", title: "Release <chat>", model: "anthropic:claude-opus-4-5", project: "Hyper", running: true });
    for (const part of ['href="/agent/ab"', "Release &lt;chat&gt;", "Hyper", "w-chat-icon-ring"]) expect(row).toContain(part);
    // Without a title or a project the id stands in.
    const bare = w.agentRow({ id: "ab", model: "mock:test" });
    expect(bare.match(/>ab</g)?.length).toBe(2);
    expect(w.agentRow({ id: "ab", title: "T", model: "anthropic:claude-opus-4-5", project: "Hyper", variant: "card" })).toContain("ab · Hyper · claude-opus-4-5");

    const chip = w.personChip({ name: "Roman <P>", online: true });
    expect(chip).toContain("<span>Roman &lt;P&gt;</span>");
    expect(chip).toContain('class="w-dot"');
    expect(w.personChip({ name: "Roman" })).not.toContain('class="w-dot"');

    // The options that made them read are refused, not ignored.
    expect(() => w.avatar({ agentId: "ab" })).toThrow(/agent\.brief/);
    expect(() => w.agentRow({ agentId: "ab" })).toThrow(/agent\.brief/);
    expect(() => w.personChip({ userId: "roman" })).toThrow(/reads nothing/);
});

test("agent.brief reads what an agent's face and row are drawn from; the row of a real agent is the widget on exactly that", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.procs.db.run({ sql: "UPDATE agents SET title = ?, icon = ?, run_state = 'running' WHERE id = ?", params: ["Release", "<svg/>", a.id] });
    const brief = await ctx.fns.agent.brief({ id: a.id });
    expect(brief).toEqual({ id: a.id, title: "Release", icon: "<svg/>", model: "mock:test", running: true, project: null });
    expect(ctx.fns.w.agentRow(brief)).toContain(`href="/agent/${a.id}"`);
    expect(await ctx.fns.agent.brief({ id: "no-such-agent" })).toBeNull();
});

test("toolGroup: a folded run draws each call once", async () => {
    const ctx: any = await mkTestCtx();
    const calls = Array.from({ length: 8 }, (_, i) => ({ icon: "terminal", title: `call ${i}`, error: i === 3 }));
    const html = ctx.fns.w.toolGroup({ calls });
    expect(html.match(/class="w-tool"/g)!.length).toBe(8);
    expect(html.match(/call 3/g)!.length).toBe(2); // title + aria-label of the one cell
    // Thinking cells are drawn but not counted as calls: 4 calls + 4 asides do not fold, 8 calls + asides say 8.
    const think = (i: number) => ({ icon: "brain", title: `thought ${i}s`, aside: true });
    const few = ctx.fns.w.toolGroup({ calls: Array.from({ length: 4 }, (_, i) => [think(i), { icon: "terminal", title: `c${i}` }]).flat() });
    expect(few).not.toContain("w-tool-fold");
    expect(ctx.fns.w.toolGroup({ calls: [...calls, think(1)] })).toContain(">8 tool calls");
});

test("tabs are navigation: aria-current on the open one, no fake tablist", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.tabs({ items: [{ id: "a", label: "A" }, { id: "b", label: "B", close: { action: "close" } }], active: "a" });
    expect(html).not.toContain("tablist");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="Close B"');
});

test("every widget in the gallery renders without an error", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo" });
    const html = await ctx.fns.w.gallery({ agentId: a.id });
    expect(html).not.toContain("color:var(--w-danger);font-size:12px");
    expect((html.match(/class="wg-cell"/g) ?? []).length).toBeGreaterThan(40);
});

test("mix: named atoms merge left to right, box carries no inline style", async () => {
    const ctx: any = await mkTestCtx();
    const caption = { caption: true, ink: "faint" };
    const cls = ctx.fns.w.mix({ mixes: [caption, { ink: "muted", gap: "inside" }, false] });
    expect(cls.split(" ").sort()).toEqual(["wx-caption", "wx-gap-inside", "wx-ink-muted"]);
    const html = ctx.fns.w.box({ body: "x", mix: [{ layout: "row", gap: "s2" }, { radius: "item", line: "around" }] });
    expect(html).toBe('<div class="wx-row wx-gap-s2 wx-radius-item wx-line-around">x</div>');
    expect(html).not.toContain("style=");
});

test("stylesheet keeps the principles: grid spacing, two weights, named radii and shadow, grey hover", async () => {
    const css = await Bun.file(new URL("./$style_w.css", import.meta.url)).text();
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1]!.trim().split("\n").pop()!.trim(), body: m[2]! }))
        .filter(r => r.sel.startsWith(".w") && !r.sel.startsWith(".w-markdown"));
    const bad: string[] = [];
    for (const { sel, body } of rules) {
        for (const m of body.matchAll(/font-weight:\s*(\d+)/g)) if (!["400", "500"].includes(m[1]!)) bad.push(`${sel}: weight ${m[1]}`);
        for (const m of body.matchAll(/border-radius:\s*([^;]+)/g)) if (!/^var\(--w-radius-(frame|item|window|bubble|round)\)$|^0$/.test(m[1]!.trim())) bad.push(`${sel}: radius ${m[1]}`);
        for (const m of body.matchAll(/(?<![-\w])box-shadow:\s*([^;]+)/g)) if (/^0 \d+px \d+px/.test(m[1]!.trim())) bad.push(`${sel}: raw shadow`);
        for (const m of body.matchAll(/(?<![-\w])(?:padding|margin|gap)[\w-]*:\s*([^;]+)/g))
            for (const t of m[1]!.match(/-?[\d.]+(?:px|rem)\b/g) ?? []) {
                const px = Math.abs(t.endsWith("rem") ? parseFloat(t) * 16 : parseFloat(t));
                if (px > 2 && px % 4) bad.push(`${sel}: spacing ${t}`);
            }
        // sizes by name: numbers only for optical offsets and content widths, listed here on purpose
        const sizeOk = /badge-mark|send-wrap\[data-running\]|split-handle|floating-grip|floating-corner|attach-img|composer textarea/.test(sel);
        for (const m of body.matchAll(/(?<![-\w])(font-size|line-height|(?:min-|max-)?(?:width|height))\s*:\s*([^;]+)/g))
            if (!sizeOk && /\d(px|rem)\b/.test(m[2]!) && !/^[012]px$/.test(m[2]!.trim())) bad.push(`${sel}: ${m[1]} ${m[2]!.trim()} — use a named token`);
        // motion and layers: durations and z-index by token only
        for (const m of body.matchAll(/(?<![-\w])(transition|animation|z-index)\s*:\s*([^;]+)/g))
            if (/(^|\s)-?\d*\.?\d+m?s\b|^\d+$/.test(m[2]!.trim())) bad.push(`${sel}: ${m[1]} ${m[2]!.trim()} — use --w-motion-* / --w-layer-*`);
        // lines (principle 13): the one rule by token; 2px only through --w-focus-width; one caps spacing
        if (!/markdown|floating-corner|kbd/.test(sel)) for (const m of body.matchAll(/(?<![-\w])(border(?:-top|-bottom|-left|-right|-inline-start|-inline-end)?|outline)\s*:\s*([^;]+)/g))
            if (/\d+px solid/.test(m[2]!) && !/^1px solid transparent$/.test(m[2]!.trim())) bad.push(`${sel}: ${m[1]} ${m[2]!.trim()} — use --w-rule / --w-focus-width`);
        for (const m of body.matchAll(/letter-spacing:\s*([^;]+)/g)) if (m[1]!.trim() !== "var(--w-caps-spacing)") bad.push(`${sel}: letter-spacing ${m[1]}`);
        if (/:hover/.test(sel) && !/w-link|markdown a/.test(sel) && /--w-(selected|link|focus|blue)/.test(body)) bad.push(`${sel}: blue hover`);
    }
    expect(bad).toEqual([]);
});

test("states: disabled is one opacity everywhere, empty and error share w.empty, an empty list draws it", async () => {
    const ctx: any = await mkTestCtx();
    expect(ctx.fns.w.iconButton({ icon: "trash", label: "Delete", disabled: true, action: { action: "x" } })).toContain(" disabled");
    expect(ctx.fns.w.list({ body: "", empty: "No chats" })).toContain('class="w-empty"');
    const err = ctx.fns.w.empty({ title: "Failed", tone: "danger" });
    expect(err).toContain('role="alert"');
    const css = await Bun.file(new URL("./$style_w.css", import.meta.url)).text();
    expect([...css.matchAll(/[^{}]*disabled[^{}]*\{([^}]*)\}/g)].filter(m => /opacity/.test(m[1]!) && !/var\(--w-disabled-opacity\)/.test(m[1]!)).length).toBe(0);
});

test("colours are meanings only: no numbered scale, every colour defined is used by a widget", async () => {
    const css = await Bun.file(new URL("./$style_w.css", import.meta.url)).text();
    const cut = css.indexOf("/* sizes and type");
    const colours = [...new Set([...css.slice(0, cut).matchAll(/(--w-[a-z-]+):\s*#/g)].map(m => m[1]!))];
    const rules = css.slice(cut);
    expect(colours.length).toBeLessThanOrEqual(19);
    expect([...css.matchAll(/--w-(grey|blue)-\d+/g)].map(m => m[0])).toEqual([]);
    expect(colours.filter(c => !rules.includes(`var(${c})`))).toEqual([]);
});

test("no two files differ only by letter case (macOS would write one over the other)", async () => {
    const { readdirSync } = await import("node:fs");
    const names = readdirSync(new URL(".", import.meta.url)).map(n => n.replace(/\.[^.]+$/, ""));
    const seen = new Map<string, string>(); const clash: string[] = [];
    for (const n of names) { const k = n.toLowerCase(); if (seen.has(k) && seen.get(k) !== n) clash.push(`${seen.get(k)} / ${n}`); seen.set(k, n); }
    expect(clash).toEqual([]);
});

test("button: submit and automation marks", async () => {
    const ctx: any = await mkTestCtx();
    const s = ctx.fns.w.button({ label: "Save", tone: "primary", submit: { name: "op", value: "save" }, marks: { action: "save-node" } });
    expect(s).toContain('type="submit"');
    expect(s).toContain('name="op" value="save"');
    expect(s).toContain('data-action="save-node"');
    expect(s).not.toContain("hx-");
    expect(() => ctx.fns.w.button({ label: "x", submit: true, action: { href: "/" } })).toThrow();
    const i = ctx.fns.w.iconButton({ icon: "x", label: "Close", marks: { action: "close", id: "a1" } });
    expect(i).toContain('data-action="close" data-id="a1"');
});

test("page-level widgets: page, field, form, record carry the automation markers", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    expect(w.escape({ text: `<a "x">` })).toBe("&lt;a &quot;x&quot;&gt;");
    expect(w.marks({ entity: "x", id: 3, gone: "" })).toBe('data-entity="x" data-id="3"');
    expect(w.page({ page: "modules", title: "Plugins", body: "B" })).toContain('data-page="modules"');
    const input = w.input({ name: "q", value: "", invalid: true, describedBy: "q-err" });
    expect(input).toContain('data-field="q"'); expect(input).toContain('value=""'); expect(input).toContain('aria-invalid="true"');
    const code = w.input({ name: "value", mono: true, inputmode: "numeric", autocomplete: "one-time-code" });
    expect(code).toContain("data-mono"); expect(code).toContain('inputmode="numeric"'); expect(code).toContain('autocomplete="one-time-code"');
    const field = w.field({ name: "q", label: "Query", control: input, error: "Too short" });
    expect(field).toContain('data-invalid="true"'); expect(field).toContain('data-role="error"');
    expect(() => w.form({ form: "f", body: "" })).toThrow();
    expect(w.form({ form: "f", post: "/x", body: "" })).toContain('data-form="f"');
    const rec = w.record({ entity: "llm-account", id: "a/b", status: "ready", cells: [{ role: "plan", text: "Max" }], end: "E" });
    expect(rec).toContain('data-entity="llm-account"'); expect(rec).toContain('data-role="plan"');
    expect(w.segmented({ items: [] })).toBe("");
    expect(w.segmented({ value: "b", items: [{ label: "A", value: "a", action: { href: "/x?a" } }, { label: "B", value: "b", action: { href: "/x?b" } }] })).toContain('aria-current="true"');
    expect(w.crumbs({ items: [{ label: "News", href: "/news" }, { label: "Here" }] })).toContain('aria-current="page"');
    expect(w.sparkline({ values: [1, 3, 2] })).toContain("<path");
    expect(w.stats({ items: [{ label: "Runs", value: 3, tone: "danger" }] })).toContain('data-tone="danger"');
    const res = w.respond({ html: "ok", toast: { message: "Сохранено" } });
    expect(res.headers.get("HX-Trigger")).toContain("\\u0421");
});

test("pressable and hooks: behaviour hooks pass, visual attributes are refused", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const p = w.pressable({ html: "<i></i>", label: "Pin", marks: { action: "toggle-dock-pin" }, attrs: { "data-dock-pin-toggle": "", onclick: "x()" }, class: "dock-btn" });
    expect(p).toContain('data-action="toggle-dock-pin"'); expect(p).toContain('data-dock-pin-toggle=""'); expect(p).toContain('aria-label="Pin"');
    expect(() => w.hooks({ attrs: { style: "color:red" } })).toThrow();
    expect(w.hooks({ attrs: { "anchor-name": "--x" } })).toBe(' style="anchor-name:--x"');
    expect(w.iconButton({ icon: "trash", label: "Delete", submit: { name: "action", value: "delete" } })).toContain('type="submit" name="action" value="delete"');
    expect(w.button({ label: "Save", submit: true, wide: true })).toContain("data-wide");
});

test("dialog, dialogOpener, textarea and page aside: native dialog form, escaped, opener points at it", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const d = w.dialog({ id: "new task", title: "<New>", post: "/tasks", submitLabel: "Create", body: w.textarea({ name: "description", value: "<b>", rows: 99, required: true }) });
    expect(d).toContain('<dialog id="new-task" class="w-dialog"');
    expect(d).toContain("&lt;New&gt;");
    expect(d).toContain('hx-post="/tasks"'); expect(d).toContain("data-dialog-form");
    expect(d).toContain('data-dialog-close=""'); expect(d).toContain('type="submit"');
    expect(d).toContain('rows="40" required>&lt;b&gt;</textarea>');
    expect(w.dialogOpener({ dialog: "new task", label: "New" })).toContain('data-dialog-open="new-task"');
    const page = w.page({ page: "task", title: "T", body: "<p>main</p>", aside: "<p>side</p>", crumbs: w.crumbs({ items: [{ label: "Tasks", href: "/tasks" }, { label: "T" }] }) });
    expect(page).toContain('<aside class="w-page-aside"><p>side</p></aside>');
    expect(page.indexOf("w-crumbs")).toBeLessThan(page.indexOf("w-page-title"));
});

test("menu widgets: palette starts hidden, rows keep hooks and put the pin outside the link, tiles carry size", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const pal = w.palette({ id: "nav-overlay", label: "Global menu", head: w.search({ url: "/nav/items", target: "#nav-results", id: "nav-q", include: "#nav-tab", trigger: "input changed delay:250ms", variant: "bar", keys: "esc" }), bodyId: "nav-results", hints: [{ keys: "↵", label: "open" }] });
    expect(pal).toContain('id="nav-overlay" hidden');
    expect(pal).toContain('id="nav-q" hx-include="#nav-tab" hx-sync="this:replace"');
    expect(pal).toContain('hx-trigger="input changed delay:250ms"');
    expect(pal).toContain('id="nav-results"');
    const row = w.listRow({ label: "<x>", meta: "(da)", action: { href: "/agent/da" }, attrs: { "data-nav-row": true, "data-nav-id": "agent:da" }, end: w.iconButton({ icon: "push-pin", label: "Pin", submit: true }) });
    expect(row).toMatch(/^<div class="w-row-wrap"><a class="w-row"[^>]*data-nav-row data-nav-id="agent:da"/);
    expect(row.indexOf("</a>")).toBeLessThan(row.indexOf("<button"));
    expect(row).toContain("&lt;x&gt;");
    expect(() => w.listRow({ label: "x", attrs: { class: "evil" } })).toThrow();
    expect(w.tile({ title: "Chats", size: "wide", body: "" })).toContain('data-size="wide"');
    expect(w.listSection({ title: "Pinned", tone: "warning", rows: "" })).toContain('data-tone="warning"');
    expect(w.tabs({ variant: "underline", items: [{ id: "a", label: "A", attrs: { "data-nav-tab": "a" } }], end: "E" })).toContain('<span class="w-tabs-end">E</span>');
});

test("rail: hooks on the bar and its areas, railItem toggles carry aria-pressed and refuse visual attributes", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const item = w.railItem({ label: "Panel", icon: "sidebar-simple", pressed: false, action: { action: "toggle-dock-panel" }, attrs: { "data-dock-id": "panel", "data-dock-fixed": true } });
    expect(item).toContain('aria-pressed="false"'); expect(item).toContain('data-action="toggle-dock-panel"'); expect(item).toContain("data-dock-fixed");
    expect(w.railItem({ label: "x" })).not.toContain("aria-pressed");
    expect(() => w.railItem({ label: "x", attrs: { class: "y" } })).toThrow();
    const rail = w.rail({ label: "Dock", attrs: { id: "dock" }, itemsAttrs: { "data-zone": "top" }, footAttrs: { "data-zone": "bottom" }, items: item });
    expect(rail).toContain('<nav class="w-rail" aria-label="Dock" id="dock">'); expect(rail).toContain('class="w-rail-items" data-zone="top"'); expect(rail).toContain('class="w-rail-foot" data-zone="bottom"');
});

test("chatIcon: the model logo or the chat's own icon, a turning ring while it runs, live ring hidden until the header runs", async () => {
    const ctx: any = await mkTestCtx();
    const idle = ctx.fns.w.chatIcon({ model: "anthropic:claude-opus-4-5" });
    expect(idle).toContain('class="w-chat-icon" data-size="sm"');
    expect(idle).not.toContain("w-chat-icon-ring");
    expect(ctx.fns.w.chatIcon({ model: "x", active: true })).toContain('aria-label="running"');
    expect(ctx.fns.w.chatIcon({ model: "x", live: true, size: "md" })).toContain('class="w-chat-icon-ring" data-live');
    const line = ctx.fns.w.chatIcon({ icon: '<svg viewBox="0 0 8 8" stroke="currentColor"><path d="M0 0"/></svg>' });
    expect(line).toContain('data-kind="line"');
    expect(line).toContain("<svg aria-hidden");
    const pic = ctx.fns.w.chatIcon({ icon: '<svg viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/></svg>', size: "lg" });
    expect(pic).toContain('<img src="data:image/svg+xml,');
    expect(pic).not.toContain("size-");
});

test("paneHeader, disclosure and popover take behaviour hooks and refuse visual attributes", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const html = w.paneHeader({ lead: w.popover({ id: "p1", attrs: { "data-src": "/x" }, body: "b", trigger: w.disclosure({ label: "Chat", popover: "p1", attrs: { "data-chat-part": "icon" } }) }), attrs: { "data-chat-header": "a1" } });
    expect(html).toContain('<header class="w-pane-header" data-chat-header="a1">');
    expect(html).toContain('data-chat-part="icon"');
    expect(html).toMatch(/class="w-popover"[^>]*data-src="\/x"/);
    expect(() => w.disclosure({ label: "x", popover: "p", attrs: { class: "big" } })).toThrow();
});

test("composer: slots, attachments, ids for the page script; sendButton; disclosure and ring open a popup", async () => {
    const ctx: any = await mkTestCtx();
    const w = ctx.fns.w;
    const html = w.composer({ post: "/agent/a1", id: "form", files: "image/*", hidden: { requestId: "" }, tools: "<i>T</i>", meters: "<i>M</i>", above: "<i>A</i>", attrs: { "data-form": "chat" } });
    expect(html).toContain('<form class="w-composer" id="form" data-form="chat" hx-post="/agent/a1"');
    expect(html).toContain('hx-encoding="multipart/form-data"');
    expect(html).toContain('id="files" accept="image/*"');
    expect(html).toContain('id="input"');
    expect(html).toContain('data-attach-button');
    expect(html).toContain('<div class="w-composer-above"><i>A</i></div>');
    expect(html).toContain('<span class="w-composer-meters"><i>M</i></span>');
    expect(html).toContain('<input type="hidden" name="requestId" value="">');
    expect(w.composer({ post: "/x" })).not.toContain("multipart");
    // As a form of the shell popup: a small rounded field with send inside it, no attach, tools or meters.
    const inline = w.composer({ popup: { method: "demo.send", params: { id: 'a"b' } }, maxlength: 50, above: "<i>A</i>", below: "<i>B</i>", attrs: { "data-popup-stay": true } });
    expect(inline).toContain('<form class="w-composer" data-inline data-popup-stay hx-popup="demo.send" hx-popup-params="{&quot;id&quot;:&quot;a\\&quot;b&quot;}" data-popup-enter>');
    expect(inline).toContain('<textarea name="text" rows="2" required aria-label="Message" maxlength="50"');
    expect(inline).toContain('<button type="submit" class="w-send"');
    expect(inline).toContain('<div class="w-composer-above"><i>A</i></div>');
    expect(inline.endsWith("</div><i>B</i></form>")).toBe(true);
    expect(inline).not.toContain("hx-post");
    expect(inline).not.toContain("data-attach-button");
    // its keys are a line one can read, left of send — not a tooltip nobody finds
    expect(inline).not.toContain("w-composer-keys");
    const keyed = w.composer({ popup: { method: "demo.send" }, hint: "↵ send <now>" });
    expect(keyed).toContain('<span class="w-composer-tools"><span class="w-composer-keys">↵ send &lt;now&gt;</span></span>');
    expect(keyed).not.toMatch(/<textarea[^>]*title=/);
    expect(() => w.composer({})).toThrow("pass post or popup");
    expect(w.sendButton({})).toContain('type="submit" class="w-send"');
    expect(w.sendButton({ running: true, stop: { post: "/stop" } })).toMatch(/w-send-wrap" data-running>.*hx-post="\/stop"/);
    expect(w.disclosure({ label: "Opus", popup: { method: "agent.modelPicker", params: { agentId: "a1" } } })).toContain('hx-popup="agent.modelPicker"');
    expect(() => w.disclosure({ label: "x" })).toThrow();
    const ring = w.ring({ value: 46, action: { popup: { method: "chat.compactPopup" } }, title: "Context 46%" });
    expect(ring).toMatch(/^<button class="w-ring-button" title="Context 46%" aria-label="Context 46%" type="button" hx-popup="chat.compactPopup"/);
});


test("message: a caption is one quiet escaped line under the text, with the source as its tooltip", async () => {
    const ctx: any = await mkTestCtx();
    const plain = ctx.fns.w.message({ role: "user", html: "hi" });
    expect(plain).not.toContain("w-msg-caption");
    const html = ctx.fns.w.message({ role: "user", html: "hi", caption: "Design › <Row>", captionTitle: 'a.ts · "x"' });
    expect(html).toContain('<div class="w-msg-text" data-copy-text>hi</div><div class="w-msg-caption" data-no-copy title="a.ts · &quot;x&quot;">Design › &lt;Row&gt;</div></div>');
    expect(ctx.fns.w.message({ role: "user", html: "hi", caption: "x" })).toContain('<div class="w-msg-caption" data-no-copy>x</div>');
});

test("eventNote: tone, badge, body and a safe link; message: peer author links and meta", async () => {
    const ctx: any = await mkTestCtx();
    const note = ctx.fns.w.eventNote({ text: "Agent at", icon: "users-three", tone: "danger", badge: "blocked", body: "<b>why</b>", href: "/agent/at" });
    expect(note).toContain('data-tone="danger"');
    expect(note).toContain('<a class="w-note-text" href="/agent/at">');
    expect(note).toContain('class="w-badge" data-tone="danger">blocked<');
    expect(note).toContain('<div class="w-note-body"><b>why</b></div>');
    expect(ctx.fns.w.eventNote({ text: "x", href: "javascript:alert(1)" })).not.toContain("href=");
    const peer = ctx.fns.w.message({ role: "peer", author: "Оливия", authorHref: "/agent/at", meta: "hop 1", html: "hi" });
    expect(peer).toContain('<a href="/agent/at">Оливия</a>');
    expect(peer).toContain('class="w-msg-author-meta">hop 1<');
});

test("message: id, trail after the time, its own right-click menu; dim: badge on a dimmed block", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.message({ role: "agent", id: "m-7", html: "<p>ok</p>", ts: Date.now(), trail: ctx.fns.w.dot({ state: "idle" }), actions: [{ label: "Copy text", icon: "copy", action: { action: "copy-text" } }, "-", { label: "Delete", danger: true, action: { post: "/x", vals: { idx: "7" } } }], marks: { "agent-message": "at" } });
    expect(html).toContain('<div id="m-7" class="w-msg" data-role="agent" data-agent-message="at">');
    expect(html).toContain('class="w-msg-text w-markdown"');
    expect(html).toContain('id="m-7-menu" popover class="w-menu"');
    expect(html).toContain('data-context-of="#m-7"');
    expect(html).toContain('data-action="copy-text"');
    expect(html).toMatch(/<p>ok<span class="w-msg-meta" data-no-copy><span class="w-dot"[^>]*><\/span><time[^>]*>[^<]+<\/time><\/span><\/p>/);
    expect(ctx.fns.w.message({ role: "user", html: "hi", actions: [{ label: "x" }] })).not.toContain("w-menu");
    const dim = ctx.fns.w.dim({ body: "<p>x</p>", label: "outside context" });
    expect(dim).toContain('class="w-dim"');
    expect(dim).toContain(">outside context<");
});

test("timer counts in the browser from data hooks; code tints a diff side", async () => {
    const ctx: any = await mkTestCtx();
    const t = ctx.fns.w.timer({ since: 1000, deadline: 61000, format: "clock" });
    expect(t).toBe('<span class="w-timer" data-since="1000" data-deadline="61000" data-format="clock">…</span>');
    expect(ctx.fns.w.timer({ since: 1000 })).not.toContain("data-deadline");
    expect(ctx.fns.w.toolGroup({ calls: [{ icon: "terminal", title: "x", running: true }], runningSince: 5 })).toContain('class="w-timer" data-since="5"');
    expect(await ctx.fns.w.code({ code: "a", diff: "add" })).toContain('data-diff="add"');
    expect(ctx.fns.w.mix({ mixes: [{ pre: true, end: true }] })).toBe("wx-pre wx-end");
});

test("switch: a checkbox with role switch, checked when on; the hint is one quiet line", async () => {
    const ctx: any = await mkTestCtx();
    const on = ctx.fns.w.switch({ name: "rag", label: "RAG <x>", hint: "why", on: true });
    expect(on).toContain('<input type="checkbox" role="switch" data-field="rag" name="rag" value="1" checked>');
    expect(on).toContain("RAG &lt;x&gt;");
    expect(on).toContain('<span class="w-switch-hint">why</span>');
    expect(ctx.fns.w.switch({ name: "g", label: "G", disabled: true })).toContain(" disabled>");
});

test("addressBar is a form named url with hooks; tabs carry hooks on the tab and its close button", async () => {
    const ctx: any = await mkTestCtx();
    const bar = ctx.fns.w.addressBar({ url: "https://x.dev/a", secure: true, steps: false, attrs: { "data-canvas-navigate": 7 }, reloadAttrs: { "data-canvas-reload": true } });
    expect(bar).toStartWith('<form class="w-address" data-canvas-navigate="7">');
    expect(bar).toContain('name="url" value="https://x.dev/a"');
    expect(bar).toContain("ph-lock-simple");
    expect(bar).not.toContain('aria-label="Back"');
    expect(bar).toContain("data-canvas-reload");
    const tabs = ctx.fns.w.tabs({ items: [{ id: "1", label: "A", attrs: { "data-canvas-tab": 1 }, close: { action: "close" }, closeAttrs: { "data-canvas-close-item": 1 } }], active: "1" });
    expect(tabs).toContain('data-canvas-tab="1"');
    expect(tabs).toContain('class="w-tab-close" aria-label="Close A" data-canvas-close-item="1"');
});

test("crumbs: no separator after a slash root; plain links skip the htmx swap", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.crumbs({ items: [{ label: "/", href: "/f/" }, { label: "Users", href: "/f/Users" }, { label: "me" }], plain: true });
    expect(html).toContain('<a href="/f/">/</a><a href="/f/Users">Users</a><span class="w-crumb-sep" aria-hidden="true">/</span><span aria-current="page">me</span>');
});

test("table: columns from the rows, objects as JSON, html cells trusted, text escaped, no rows → empty", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.table({ rows: [{ a: "<b>", n: 2 }, { a: { html: "<i>x</i>" }, o: { k: 1 } }] });
    expect(html).toContain('<th scope="col">a</th><th scope="col">n</th><th scope="col">o</th>');
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("<td><i>x</i></td>");
    expect(html).toContain("<td data-num>2</td>");
    expect(html).toContain('<td data-mono>{&quot;k&quot;:1}</td>');
    expect(ctx.fns.w.table({ rows: [], empty: "Nothing" })).toContain('class="w-empty"');
});

test("a button that opens a popover ends with a caret; a plain one has none", async () => {
    const ctx: any = await mkTestCtx();
    expect(ctx.fns.w.button({ label: "Tabs", action: { popover: "p" } })).toContain("w-btn-caret ph ph-caret-down");
    expect(ctx.fns.w.button({ label: "Save", action: { action: "save" } })).not.toContain("w-btn-caret");
});

test("addressBar: start before the steps, end after the address, placeholder, newTab off", async () => {
    const ctx: any = await mkTestCtx();
    const bar = ctx.fns.w.addressBar({ url: "", href: "/x", start: "<b>S</b>", end: "<b>E</b>", placeholder: "Address or search", newTab: false });
    expect(bar.indexOf("<b>S</b>")).toBeLessThan(bar.indexOf('aria-label="Back"'));
    expect(bar).toContain('placeholder="Address or search" spellcheck="false" autocomplete="off" aria-label="Address"><b>E</b>');
    expect(bar).not.toContain("Open in a new tab");
    expect(ctx.fns.w.addressBar({ url: "/x" })).toContain("Open in a new tab");
    expect(ctx.fns.w.addressBar({ url: "/x", outlined: true })).toStartWith('<form class="w-address" data-outlined');
});

test("todo: current item, queue with grips, add field, finished at the bottom; changes go to its rpc; badge with an action is a button", async () => {
    const ctx: any = await mkTestCtx();
    const html = ctx.fns.w.todo({
        rpc: { method: "agent.planPopup", params: { agentId: "ab" } }, topic: "agent:ab", state: "waiting", summary: "1 of 4 done", start: "Continue", edit: "Details",
        items: [
            { id: "a", title: "Done <first>", status: "done", time: "3m 05s" },
            { id: "b", title: "Now", status: "active", note: "How to do it" },
            { id: "c", title: "Next", status: "pending" },
            { id: "d", title: "Later", status: "pending" },
        ],
    });
    // Where a change is sent and what makes the list re-read itself.
    expect(html).toContain('data-todo data-todo-rpc="agent.planPopup" data-todo-params="{&quot;agentId&quot;:&quot;ab&quot;}" data-live-topic="agent:ab" data-state="waiting"');
    // Open items first, then the add field, then the finished ones under their caption — whatever order they came in.
    expect([...html.matchAll(/data-status="(\w+)" data-todo-id="(\w+)"/g)].map(m => `${m[1]}:${m[2]}`)).toEqual(["active:b", "pending:c", "pending:d", "done:a"]);
    // The finished ones are folded: a "Done · N" line that opens them, closed until the person opens it.
    expect(html).toMatch(/data-todo-open>[\s\S]*data-todo-add[\s\S]*<details class="w-todo-done" data-todo-done-box><summary>.*wx-caption">Done · 1<\/span><\/summary><ol class="w-todo-list" data-todo-done>/);
    expect(html).toContain("Done &lt;first&gt;");
    // The text starts right after the mark: the grip and the cross are at the end of the row; the count and the buttons are in the footer.
    expect(html).toMatch(/<li class="w-todo-item" data-status="pending" data-todo-id="c" data-todo-movable><button[^>]*class="w-todo-mark"/);
    expect(html).toMatch(/class="w-todo-foot"><span class="w-todo-summary" data-todo-summary>1 of 4 done<\/span><span class="w-todo-actions">.*Details.*Continue/);
    expect(html).not.toContain("<progress");
    // Open items change places while the list waits — the current one too; only the queue is removed; open items
    // are renamed in place; every mark is a button.
    expect((html.match(/<button[^>]*data-todo-grip/g) ?? []).length).toBe(3);
    expect([...html.matchAll(/data-todo-id="(\w+)" data-todo-movable/g)].map(m => m[1])).toEqual(["b", "c", "d"]);
    // While the current item is being worked on it stays where it is.
    expect([...ctx.fns.w.todo({ rpc: { method: "x.y" }, state: "working", items: [{ id: "b", title: "Now", status: "active" }, { id: "c", title: "Next", status: "pending" }, { id: "d", title: "Later", status: "pending" }] }).matchAll(/data-todo-id="(\w+)" data-todo-movable/g)].map(m => m[1])).toEqual(["c", "d"]);
    // One row alone has nowhere to go: no grip.
    expect(ctx.fns.w.todo({ rpc: { method: "x.y" }, state: "working", items: [{ id: "b", title: "Now", status: "active" }, { id: "c", title: "Next", status: "pending" }] })).not.toContain("data-todo-grip");
    expect((html.match(/data-todo-act="remove"/g) ?? []).length).toBe(2);
    expect((html.match(/data-todo-title/g) ?? []).length).toBe(3);
    expect((html.match(/data-todo-act="done"/g) ?? []).length).toBe(3);
    expect((html.match(/data-todo-act="reopen"/g) ?? []).length).toBe(1);
    expect(html).toContain('aria-label="Mark done: Now"');
    expect(html).toContain('<p class="w-todo-note">How to do it</p>');
    expect(html).toContain('<span class="w-todo-time">3m 05s</span>');
    expect(html).toMatch(/data-todo-act="start"[^>]*>.*Continue/);
    expect(html).toMatch(/data-todo-act="edit"[^>]*>.*Details/);
    expect(html).not.toContain("style=");
    // A running item shows a clock with the server's reading, kept going by the page script.
    const now = Date.UTC(2026, 10, 29, 12, 0, 0);
    expect(ctx.fns.w.todo({ rpc: { method: "x.y" }, state: "working", now, items: [{ id: "a", title: "A", status: "active", since: now - 65_000 }] })).toContain(`class="w-timer" data-since="${now - 65_000}" data-format="short">1m 05s<`);
    // The widget takes no clock of its own: a running item without `now` is refused, not guessed.
    expect(() => ctx.fns.w.todo({ rpc: { method: "x.y" }, items: [{ id: "a", title: "A", status: "active", since: now }] })).toThrow(/needs `now`/);
    // With an upload address items take files: a paperclip on the field and on every open item, a hidden picker, a
    // tray for picked files; attached ones are drawn as under a chat message, an open item's with a cross.
    const withFiles = ctx.fns.w.todo({ rpc: { method: "x.y" }, attach: "/agent/ab/plan/attach", items: [
        { id: "a", title: "Open", status: "pending", files: [{ id: "f1", name: "shot <1>.png", url: "/attachments/ab/f1", image: true }, { id: "f2", name: "notes.txt", url: "/attachments/ab/f2" }, { id: "f3", name: "bad", url: "javascript:alert(1)" }] },
        { id: "b", title: "Closed", status: "done", files: [{ id: "f4", name: "old.txt", url: "/attachments/ab/f4" }] },
    ] });
    expect(withFiles).toContain('data-todo-attach="/agent/ab/plan/attach"');
    expect(withFiles).toContain('<input type="file" multiple hidden data-todo-picker>');
    expect(withFiles).toContain('<div class="w-composer-files" data-todo-tray></div>');
    expect((withFiles.match(/data-todo-pick[ >]/g) ?? []).length).toBe(2);
    expect(withFiles).toContain('<img src="/attachments/ab/f1" alt="shot &lt;1&gt;.png" loading="lazy" draggable="false">');
    expect(withFiles).toMatch(/<a class="w-attach-file" href="\/attachments\/ab\/f2"[^>]*>.*<span>notes.txt<\/span><\/a>/);
    expect(withFiles).not.toContain("javascript:");
    expect([...withFiles.matchAll(/data-todo-act="detach" data-todo-file="(\w+)"/g)].map(m => m[1])).toEqual(["f1", "f2"]);
    // Without one there is nothing to attach with.
    expect(html).not.toContain("data-todo-pick");
    // Empty: the words and the field, no footer.
    const empty = ctx.fns.w.todo({ rpc: { method: "x.y" }, items: [], empty: "Nothing yet", placeholder: "Add the first…" });
    expect(empty).toContain('<p class="w-todo-empty">Nothing yet</p>');
    expect(empty).toContain('placeholder="Add the first…"');
    expect(empty).not.toContain("w-todo-foot");

    expect(ctx.fns.w.badge({ text: "2/4", tone: "info" })).toBe('<span class="w-badge" data-tone="info">2/4</span>');
    expect(ctx.fns.w.badge({ text: "2/4", tone: "info", title: "Plan", action: { popup: { method: "agent.planPopup", params: { agentId: "ab" } } }, marks: { action: "plan" } }))
        .toBe('<button class="w-badge" data-tone="info" data-action="plan" title="Plan" aria-label="Plan" type="button" hx-popup="agent.planPopup" hx-popup-params="{&quot;agentId&quot;:&quot;ab&quot;}">2/4</button>');
});
