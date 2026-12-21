import { test, expect } from "bun:test";
import { testCtx } from "../../../../src/$test";
import { rm, mkdir, symlink } from "node:fs/promises";

// The project root is moved into a fixture folder, so test paths have no hidden segments.
const proj = `${process.cwd()}/.test-tmp/mindmaps-${process.pid}`;
const rel = "maps";
const mk = async () => { const ctx: any = await testCtx({ env: { PROCS_PLUGINS: "./plugins" } }); await mkdir(`${proj}/docs`, { recursive: true }); ctx.state.root = proj; return ctx; };

test("a tree written as .mindmap.ts loads back the same, with doc on leaves and branches; computed code runs", async () => {
    const ctx = await mk();
    const root = { text: "Centre \"q\"", doc: "c.md", children: [{ text: "A", folded: true, doc: "a.md#x", children: [{ text: "a1", doc: "a1.html", children: [] }] }, { text: "B", children: [] }] };
    const w = await ctx.fns.mindmapper.write({ path: `${rel}/t.mindmap.ts`, root });
    const l = await ctx.fns.mindmapper.load({ path: `${rel}/t.mindmap.ts` });
    expect(l.root).toEqual(root);
    expect(l.version).toBe(w.version);
    await Bun.write(`${proj}/${rel}/c.mindmap.ts`, `export default (ctx, m) => m.map("N", [1, 2, 3].map(i => m.b("n" + i)));\n`);
    const c = await ctx.fns.mindmapper.load({ path: `${rel}/c.mindmap.ts` });
    expect(c.root.children.map((n: any) => n.text)).toEqual(["n1", "n2", "n3"]);
    await rm(proj, { recursive: true, force: true });
});

test("write refuses a stale or missing baseVersion and accepts the current one", async () => {
    const ctx = await mk();
    const path = `${rel}/v.mindmap.ts`;
    const v1 = (await ctx.fns.mindmapper.write({ path, root: { text: "one", children: [] } })).version;
    await expect(ctx.fns.mindmapper.write({ path, root: { text: "x", children: [] } })).rejects.toThrow(/changed since/);
    const v2 = (await ctx.fns.mindmapper.write({ path, root: { text: "two", children: [] }, baseVersion: v1 })).version;
    await expect(ctx.fns.mindmapper.write({ path, root: { text: "x", children: [] }, baseVersion: v1 })).rejects.toThrow(/changed since/);
    expect((await ctx.fns.mindmapper.load({ path })).version).toBe(v2);
    await rm(proj, { recursive: true, force: true });
});

test("paths stay inside the project: no escapes, dotfiles, code roots, symlinks out or wrong extensions", async () => {
    const ctx = await mk();
    const f = ctx.fns.mindmapper.file;
    await expect(f({ path: "../x.mindmap.ts" })).rejects.toThrow(/outside/);
    await expect(f({ path: "docs/x.md" })).rejects.toThrow(/\.mindmap\.ts/);
    await expect(f({ path: "src/x.mindmap.ts" })).rejects.toThrow(/code root/);
    await expect(f({ path: "../.env", kind: "doc", base: `${proj}/docs/m.mindmap.ts` })).rejects.toThrow();
    await expect(f({ path: ".env.md", kind: "doc" })).rejects.toThrow(/hidden/);
    await expect(f({ path: "x.ts", kind: "doc" })).rejects.toThrow(/\.md or \.html/);
    expect((await f({ path: "architecture.md#queue", kind: "doc", base: `${proj}/docs/m.mindmap.ts` })).rel).toBe("docs/architecture.md");
    await mkdir(`${proj}/${rel}`, { recursive: true });
    await symlink("/tmp", `${proj}/${rel}/out`);
    await expect(f({ path: `${rel}/out/x.mindmap.ts` })).rejects.toThrow(/outside/);
    await rm(proj, { recursive: true, force: true });
});

test("articles render passively: no scripts, no fence renderers, html sanitized", async () => {
    const ctx = await mk();
    await Bun.write(`${proj}/${rel}/m.mindmap.ts`, `export default (ctx, m) => m.map("M");\n`);
    await Bun.write(`${proj}/${rel}/a.md`, "# Title\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n\n```svg tsx\nreturn <svg/>\n```\n");
    await Bun.write(`${proj}/${rel}/b.html`, `<p onclick="x()">hi</p><script>bad()</script>`);
    const a = await ctx.fns.mindmapper.doc({ map: `${rel}/m.mindmap.ts`, doc: "a.md" });
    expect(a.html).toContain("Title");
    expect(a.html).not.toMatch(/<script|onerror|<svg/);
    const b = await ctx.fns.mindmapper.doc({ map: `${rel}/m.mindmap.ts`, doc: "b.html" });
    expect(b.html).toContain("hi");
    expect(b.html).not.toMatch(/<script|onclick/);
    expect((await ctx.fns.mindmapper.doc({ map: `${rel}/m.mindmap.ts`, doc: "none.md" })).exists).toBe(false);
    await rm(proj, { recursive: true, force: true });
});

test("article links open in the popup, relative images go through the asset route, maps are listed", async () => {
    const ctx = await mk();
    await Bun.write(`${proj}/${rel}/m.mindmap.ts`, `export default (ctx, m) => m.map("M");\n`);
    await Bun.write(`${proj}/${rel}/sub/a.md`, "[next](b.md#part) [out](https://example.com) [code](x.ts)\n\n![pic](img/p.png) ![up](../../../x.png)\n");
    const a = await ctx.fns.mindmapper.doc({ map: `${rel}/m.mindmap.ts`, doc: "sub/a.md" });
    expect(a.html).toContain(`href="#mm-doc=${encodeURIComponent("sub/b.md#part")}"`);
    expect(a.html).toContain(`target="_blank" href="https://example.com"`);
    expect(a.html).not.toContain("x.ts");
    expect(a.html).toContain(`src="/mindmapper/asset?path=${encodeURIComponent("maps/sub/img/p.png")}"`);
    expect(a.html).not.toContain("x.png");
    await expect(ctx.fns.mindmapper.file({ path: "maps/sub/a.md", kind: "image" })).rejects.toThrow(/image/);
    await Bun.write(`${proj}/src/hidden.mindmap.ts`, "x");
    await Bun.write(`${proj}/.git/h.mindmap.ts`, "x");
    expect((await ctx.fns.mindmapper.list({})).map((r: any) => r.path)).toEqual(["maps/m.mindmap.ts"]);
    await rm(proj, { recursive: true, force: true });
});
