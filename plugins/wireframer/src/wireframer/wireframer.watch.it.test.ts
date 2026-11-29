// The open tab follows the design folder (a real file-system watcher, so an integration test): an edited
// board, part, stylesheet or manifest draws the tab again — and only a real change does.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOARDS, PARTS, designFixture } from "../../test/fixture";

const cleanups: Array<() => void> = [];
afterAll(() => { for (const fn of cleanups) fn(); });
const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 100) => { let v = await read(); for (let i = 0; i < tries && !ok(v); i++) { await Bun.sleep(40); v = await read(); } return v; };

test("an edited board, part, design.css or studio.json draws the open tab again; camera and selection stay", async () => {
    const f = await designFixture({ boards: ["list", "shared"], parts: ["frame"], css: ".a{}" });
    cleanups.push(f.cleanup);
    const { ctx } = f;
    const opened = await f.as.fns.wireframer.open({ file: f.file });
    const version = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
    const frame = async () => await (await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id })).text();
    // the tab draws itself: from that moment the folder is watched
    expect(await frame()).toContain("Ann &lt;Lee&gt;");
    expect([...ctx.state.wireframer.watchers.keys()]).toEqual([f.folder]);
    await ctx.fns.canvas.setState({ agentId: f.agent.id, itemId: opened.id, state: { camera: { x: 12, y: 34, z: 0.5 }, selectedWidget: { id: "list.card.bob", boardId: "list" } } });
    await Bun.sleep(250);   // the file-system watcher is listening
    let seen = await version();
    const changes: Array<[string, () => void, string]> = [
        ["a board", () => writeFileSync(join(f.folder, "boards", "list.ts"), BOARDS.list!.replace("Ann <Lee>", "Anna Maria")), "Anna Maria"],
        ["a part", () => writeFileSync(join(f.folder, "parts", "frame.ts"), PARTS.frame!.replace('title: opts.title })', 'title: opts.title, meta: "from the part" })')), "from the part"],
        ["design.css", () => writeFileSync(join(f.folder, "design.css"), ".b{color:red}"), ".b{color:red}"],
        ["studio.json", () => writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People 2", boards: ["shared", "list"] })), '"title":"People 2"'],
    ];
    for (const [what, edit, shows] of changes) {
        edit();
        const now = await until(version, v => v > seen);
        expect([what, now > seen]).toEqual([what, true]);
        seen = now;
        expect([what, (await frame()).includes(shows)]).toEqual([what, true]);
    }
    // what the person was looking at is where it was
    const state = (await ctx.fns.canvas.list({ agentId: f.agent.id })).find((t: any) => t.id === opened.id).state;
    expect(state).toMatchObject({ camera: { x: 12, y: 34, z: 0.5 }, selectedWidget: { id: "list.card.bob", boardId: "list" } });

    // A save that changes nothing, and a manifest broken in the middle of an edit, redraw nothing.
    writeFileSync(join(f.folder, "design.css"), ".b{color:red}");
    writeFileSync(join(f.folder, "studio.json"), "{ half typed");
    await Bun.sleep(500);
    expect(await version()).toBe(seen);
    writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People 3", boards: ["list"] }));
    expect(await until(version, v => v > seen)).toBeGreaterThan(seen);

    // A file saved after the tab was drawn but before the watcher listened is not lost: the watcher is told
    // which drawing the tab shows and looks at once.
    await ctx.fns.wireframer.unwatch({});
    const shown = (await ctx.fns.wireframer.document({ project: f.project, file: f.file })).digest;
    writeFileSync(join(f.folder, "design.css"), ".late{}");
    seen = await version();
    expect(await ctx.fns.wireframer.watch({ project: f.project, file: f.file, digest: shown })).toMatchObject({ watching: true, started: true });
    expect(await until(version, v => v > seen)).toBeGreaterThan(seen);
    await Bun.sleep(250);

    // Nobody has the design open: the next change stops the watcher instead of drawing.
    await ctx.fns.canvas.close({ agentId: f.agent.id, itemId: opened.id });
    writeFileSync(join(f.folder, "design.css"), ".c{}");
    expect(await until(async () => ctx.state.wireframer.watchers.size, n => n === 0)).toBe(0);
    // and with the last watcher the sweep that looks for closed tabs is gone too
    expect(ctx.state.wireframer.sweep).toBeNull();

    // Without any file event: the sweep's own look closes a watcher whose design nobody has open.
    const again = await f.as.fns.wireframer.open({ file: f.file });
    await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: again.id });
    expect(ctx.state.wireframer.watchers.size).toBe(1);
    await ctx.fns.canvas.close({ agentId: f.agent.id, itemId: again.id });
    for (const each of [...ctx.state.wireframer.watchers.values()]) await each.check();
    expect(ctx.state.wireframer.watchers.size).toBe(0);
}, 30_000);

test("a saved widget of the library draws the open tab again", async () => {
    const f = await designFixture();
    cleanups.push(f.cleanup);
    const { ctx } = f;
    // A widget whose file lives in a folder of this test: the library is wherever the registry says its functions are.
    const dir = join(f.project, "widgets");
    mkdirSync(dir);
    writeFileSync(join(dir, "probe.ts"), "export default () => 'one';\n");
    ctx.state.registry.w.wfProbe = Object.assign(() => "", { meta: { abs: join(dir, "probe.ts") } });
    try {
        expect((await ctx.fns.wireframer.library({ fresh: true })).dirs).toContain(dir);
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const version = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
        await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id });
        await Bun.sleep(250);   // the file-system watchers are listening
        const seen = await version();
        writeFileSync(join(dir, "probe.ts"), "export default () => 'two, and longer';\n");
        expect(await until(version, v => v > seen)).toBeGreaterThan(seen);
        // nothing of the design changed, so nothing more is drawn
        const settled = await version();
        await Bun.sleep(400);
        expect(await version()).toBe(settled);
    } finally { delete ctx.state.registry.w.wfProbe; }
}, 30_000);

test("a kit named in studio.json is followed too: an edited kit widget or kit stylesheet draws the open tab again", async () => {
    const f = await designFixture({ boards: ["list"] });
    cleanups.push(f.cleanup);
    const { ctx } = f;
    // outside the design and outside the project, as another project's widget library is
    const kit = join(f.project, "..", "kit-" + f.project.split("/").pop());
    mkdirSync(kit, { recursive: true });
    cleanups.push(() => rmSync(kit, { recursive: true, force: true }));
    const tag = (text: string) => `export default function (_ctx: any, _s: any, opts: { id: string }): string { return '<b data-widget-id="' + opts.id + '">${text}</b>'; }\n`;
    writeFileSync(join(kit, "tag.ts"), tag("kit one"));
    writeFileSync(join(kit, "kit.css"), ".k{color:teal}");
    writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Kit", body: ctx.fns.demo.kit.tag({ id: "list.tag" }) }); }\n`);
    writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards: ["list"], kits: { "demo.kit": kit }, styles: [join(kit, "kit.css")] }));
    const opened = await f.as.fns.wireframer.open({ file: f.file });
    const version = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
    const frame = async () => await (await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id })).text();
    expect(await frame()).toContain("kit one");
    await Bun.sleep(250);   // the file-system watchers are listening
    let seen = await version();
    for (const [what, change, expected] of [
        ["a kit widget", () => writeFileSync(join(kit, "tag.ts"), tag("kit two")), "kit two"],
        ["the kit's stylesheet", () => writeFileSync(join(kit, "kit.css"), ".k{color:navy}"), ".k{color:navy}"],
    ] as Array<[string, () => void, string]>) {
        change();
        const next = await until(version, v => v > seen);
        expect([what, next > seen]).toEqual([what, true]);
        seen = next;
        expect(await frame()).toContain(expected);
    }
    // closing the watcher lets go of the kit folder as well: a later edit there draws nothing
    await ctx.fns.wireframer.unwatch({});
    writeFileSync(join(kit, "tag.ts"), tag("kit three"));
    await Bun.sleep(400);
    expect(await version()).toBe(seen);
}, 30_000);

test("a function that appears after the board was saved: the open tab shows the error, then corrects itself when the server knows the function", async () => {
    const f = await designFixture({ boards: ["list"] });
    cleanups.push(f.cleanup);
    const { ctx } = f;
    const dir = join(f.project, "widgets");
    mkdirSync(dir);
    writeFileSync(join(dir, "late.ts"), `export default function (_ctx: any, _s: any, opts: { id: string }): string { return '<b data-widget-id="' + opts.id + '">late widget</b>'; }\n`);
    writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Late", body: ctx.fns.w.wfLate({ id: "list.late" }) }); }\n`);
    try {
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const version = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
        const frame = async () => await (await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id })).text();
        // what the person sees, and what the agent reads without drawing anything
        expect(await frame()).toContain("ctx.fns.w.wfLate does not exist");
        expect((await f.as.fns.wireframer.problems({})).onTab).toMatchObject({ current: true, problems: [{ boardId: "list", kind: "render", message: "ctx.fns.w.wfLate does not exist" }] });
        await Bun.sleep(250);   // the file-system watchers are listening
        const seen = await version();
        // The server registers the function. No file of the design or of the library folders it watched changes.
        ctx.state.registry.w.wfLate = Object.assign(() => "", { meta: { abs: join(dir, "late.ts") } });
        // Nothing has looked yet…
        expect(await version()).toBe(seen);
        // …the next look of the watcher (its sweep, or the late look after any save) draws it and tells the tab.
        for (const each of [...ctx.state.wireframer.watchers.values()]) await each.check();
        expect(await until(version, v => v > seen)).toBeGreaterThan(seen);
        expect(await frame()).toContain("late widget");
        expect((await f.as.fns.wireframer.problems({})).onTab).toMatchObject({ current: true, problems: [] });
        // and the folder the new function lives in is followed from then on: an edit of it redraws the tab
        await Bun.sleep(250);
        const settled = await version();
        writeFileSync(join(dir, "late.ts"), `export default function (_ctx: any, _s: any, opts: { id: string }): string { return '<b data-widget-id="' + opts.id + '">late widget, edited</b>'; }\n`);
        expect(await until(version, v => v > settled)).toBeGreaterThan(settled);
        expect(await frame()).toContain("late widget, edited");
    } finally { delete ctx.state.registry.w.wfLate; }
}, 30_000);
