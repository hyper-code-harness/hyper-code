import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOARDS, PARTS, designFixture } from "../../test/fixture";

const cleanups: Array<() => void> = [];
afterAll(() => { for (const fn of cleanups) fn(); });
const fixture = async (opts?: Parameters<typeof designFixture>[0]) => { const f = await designFixture(opts); cleanups.push(f.cleanup); return f; };

describe("wireframer.document", () => {
    test("renders every board of the manifest with its caption, sources and layout settings", async () => {
        const f = await fixture({ manifest: { lang: "ru", columns: 2, boardWidth: 600 }, css: ".x{color:red}</style><script>" });
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc).toMatchObject({ title: "People", folder: "designs/people", lang: "ru", columns: 2, boardWidth: 600, problems: [] });
        expect(doc.boards.map(({ html, where, ...b }: any) => b)).toEqual([
            { id: "list", file: "designs/people/boards/list.ts", caption: "01 / People", widgets: 6, ids: ["screen.list", "list.card", "list.L3c119", "list.card.ann", "list.card.bob", "list.blank"] },
            { id: "detail", file: "designs/people/boards/detail.ts", caption: "02 / Ann", widgets: 2, ids: ["screen.detail", "detail.title"] },
        ]);
        expect(doc.boards.map((b: any) => b.html).join("")).toBe(doc.html);
        expect(doc.files.map((x: any) => [x.id, x.path])).toEqual([["", "designs/people/studio.json"], ["list", "designs/people/boards/list.ts"], ["detail", "designs/people/boards/detail.ts"], ["", "designs/people/design.css"]]);
        expect(doc.html).toContain('data-widget-id="screen.list"');
        expect(doc.html).toContain('class="wf-board"');
        // the design's css is inlined into a style element: it cannot close it
        expect(doc.css).toContain(".x{color:red}");
        expect(doc.css).not.toContain("</style>");
        // the same design by its manifest path
        expect((await f.ctx.fns.wireframer.document({ project: f.project, file: f.file + "/studio.json" })).boards).toHaveLength(2);
        // nothing was registered for it: a design is not a plugin
        expect(Object.keys(f.ctx.state.registry).filter((ns: string) => /people|design/i.test(ns))).toEqual([]);
    });

    test("refuses paths outside the project, other manifests and bad board names", async () => {
        const f = await fixture();
        const doc = (file: string) => f.ctx.fns.wireframer.document({ project: f.project, file });
        await expect(doc("../outside")).rejects.toThrow("project-relative");
        await expect(doc("/etc")).rejects.toThrow("project-relative");
        await expect(f.ctx.fns.wireframer.document({ project: "relative", file: f.file })).rejects.toThrow("absolute project root");
        writeFileSync(join(f.project, "other.json"), "{}");
        await expect(doc("other.json")).rejects.toThrow("design folder or its studio.json");
        mkdirSync(join(f.project, "bad"));
        const manifest = (value: unknown) => writeFileSync(join(f.project, "bad", "studio.json"), typeof value === "string" ? value : JSON.stringify(value));
        manifest("{not json");
        await expect(doc("bad")).rejects.toThrow("not JSON");
        manifest({ version: 99 });
        await expect(doc("bad")).rejects.toThrow('expected { "version": 2');
        // a design of the earlier format says what to do instead of failing obscurely
        manifest({ version: 1, title: "x", namespace: "old", boards: [{ id: "list", file: "src/old/list.ts" }] });
        await expect(doc("bad")).rejects.toThrow("bad is a version 1 design");
        for (const name of ["../list", "boards/list", "List", "a.b", "", 7]) {
            manifest({ version: 2, title: "x", boards: [name] });
            await expect(doc("bad")).rejects.toThrow("Invalid or duplicate board name");
        }
        manifest({ version: 2, title: "x", boards: ["list", "list"] });
        await expect(doc("bad")).rejects.toThrow("Invalid or duplicate board name");
        manifest({ version: 2, title: "x", boards: [] });
        await expect(doc("bad")).rejects.toThrow("Invalid Wireframer manifest");
    });

    test("a board that is missing or reaches outside the design folder is a problem, not a crash, and is never run", async () => {
        const f = await fixture({ boards: ["list", "gone", "leak"] });
        writeFileSync(join(f.project, "secret.ts"), "export default async function () { throw new Error('must never run'); }\n");
        symlinkSync(join(f.project, "secret.ts"), join(f.folder, "boards", "leak.ts"));
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems).toEqual([
            { boardId: "gone", kind: "render", message: "Board file not found" },
            { boardId: "leak", kind: "render", message: "File outside the design folder: boards/leak.ts" },
        ]);
        // A missing board points at the file to create. One that left the folder is not offered for editing at
        // all: a message about it points at the manifest, never at the path the loader refused.
        expect(doc.boards.map((b: any) => [b.id, b.file, !!b.error])).toEqual([["list", "designs/people/boards/list.ts", false], ["gone", "designs/people/boards/gone.ts", true], ["leak", "designs/people/studio.json", true]]);
        expect((await f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id: "screen.leak" })).file).toBe("designs/people/studio.json");
        expect(doc.html).toContain('data-widget-id="list.card.ann"');
        expect(doc.html).not.toContain("must never run");
        expect(doc.files.map((x: any) => x.path)).toEqual(["designs/people/studio.json", "designs/people/boards/list.ts"]);
    });

    test("a design may be the project folder itself", async () => {
        const f = await fixture();
        writeFileSync(join(f.project, "studio.json"), JSON.stringify({ version: 2, title: "Root", boards: ["home"] }));
        mkdirSync(join(f.project, "boards"));
        writeFileSync(join(f.project, "boards", "home.ts"), BOARDS.detail!);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: "." });
        expect(doc).toMatchObject({ title: "Root", folder: ".", problems: [] });
        expect(doc.boards[0]).toMatchObject({ id: "home", file: "boards/home.ts" });
        const opened = await f.as.fns.wireframer.open({ file: "." });
        expect(await f.as.fns.wireframer.tab({ file: "." })).toMatchObject({ itemId: opened.id, file: "studio.json" });
        expect(await f.as.fns.wireframer.tab({ file: "./studio.json" })).toMatchObject({ itemId: opened.id });
    });

    test("a link that leads nowhere is not a place to create a board", async () => {
        const f = await fixture({ boards: ["list", "ghost"] });
        symlinkSync(join(f.project, "not-there.ts"), join(f.folder, "boards", "ghost.ts"));
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems).toEqual([{ boardId: "ghost", kind: "render", message: "File outside the design folder: boards/ghost.ts" }]);
        expect(doc.boards[1]).toMatchObject({ id: "ghost", file: "designs/people/studio.json" });
    });

    test("a board that never answers, or answers with too much, fails alone; ids nobody could select are reported", async () => {
        const f = await fixture({ boards: ["list", "huge", "odd", "detail"] });
        writeFileSync(join(f.folder, "boards", "huge.ts"), `export default async function (): Promise<string> { return "x".repeat(2_000_001); }\n`);
        writeFileSync(join(f.folder, "boards", "odd.ts"), `export default async function (_ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Odd", body: '<b data-widget-id="odd one">x</b><b data-widget-id="odd.fine">y</b><b data-widget-id="">z</b>' }); }\n`);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.boards.map((b: any) => [b.id, !!b.error, b.ids.length])).toEqual([["list", false, 6], ["huge", true, 1], ["odd", false, 2], ["detail", false, 2]]);
        expect(doc.problems).toEqual([
            { boardId: "huge", kind: "render", message: "The board returned 2000 KB of HTML; the limit is 2000 KB" },
            { boardId: "odd", kind: "id", message: 'Widget ids may hold only letters, digits, ".", "_" and "-" (up to 160): "odd one", ""' },
        ]);
        // what was reported is not offered: focus and Ask refuse it the same way
        await expect(f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id: "odd one" })).rejects.toThrow("Invalid widget id");
    });

    test("a failed board still owns its root: another board cannot take screen.<its name>", async () => {
        const f = await fixture({ boards: ["thief", "broken"] });
        writeFileSync(join(f.folder, "boards", "thief.ts"), `export default async function (_ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Thief", body: '<b data-widget-id="screen.broken">x</b>' }); }\n`);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems.map((p: any) => `${p.boardId}:${p.kind}:${p.message}`)).toEqual(['broken:duplicate:Widget id "screen.broken" is already used on board thief', "broken:render:boom in <board>"]);
    });

    test("boards run outside the server: one that spins forever is stopped, one that reaches for the server is refused, the rest are drawn", async () => {
        const f = await fixture({ boards: ["list", "spin", "reach", "probe", "detail"] });
        const started = Date.now();
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file, timeoutMs: 400 });
        expect(Date.now() - started).toBeLessThan(5000);
        expect(doc.boards.map((b: any) => [b.id, !!b.error])).toEqual([["list", false], ["spin", true], ["reach", true], ["probe", false], ["detail", false]]);
        expect(doc.problems).toEqual([
            { boardId: "spin", kind: "render", message: "The board did not finish in 0.4 s and was stopped" },
            // nothing forbids the call; there is no database here to answer it
            { boardId: "reach", kind: "render", message: expect.stringContaining("procs/db") },
        ]);
        // a board sees neither the server's state nor its environment
        expect(doc.html).toContain('<b data-widget-id="probe.state">0/0</b>');
        // and the server is alive and answers at once after the spinning board was stopped
        expect((await f.ctx.fns.procs.db.select({ sql: "SELECT 1 AS one", params: [] }))[0].one).toBe(1);
        // a drawing made under a short deadline is not served to a request with another one
        const patient = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file, timeoutMs: 700 });
        expect(patient.problems[0].message).toBe("The board did not finish in 0.7 s and was stopped");
    });

    test("a part that hangs or is broken fails only the boards that call it; a pipe in place of a board is refused, not read", async () => {
        const f = await fixture({ boards: ["list", "shared", "piped"], parts: ["frame"] });
        writeFileSync(join(f.folder, "parts", "frame.ts"), "for (;;) {}\nexport default function () { return ''; }\n");
        Bun.spawnSync(["mkfifo", join(f.folder, "boards", "piped.ts")]);
        const started = Date.now();
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file, timeoutMs: 400 });
        expect(Date.now() - started).toBeLessThan(5000);
        expect(doc.boards.map((b: any) => [b.id, b.error ?? null])).toEqual([["list", null], ["shared", "The board did not finish in 0.4 s and was stopped"], ["piped", "Not a regular file"]]);
        expect(doc.html).toContain('data-widget-id="list.card.ann"');
    });

    test("nothing of a board stays in the server: after many edits its modules are not in the server's module cache", async () => {
        const f = await fixture();
        const file = join(f.folder, "boards", "list.ts");
        const mine = () => Object.keys(require.cache).filter(key => key.includes(f.project));
        for (let i = 0; i < 25; i++) {
            writeFileSync(file, BOARDS.list!.replace("Ann <Lee>", "Ann " + i));
            expect((await f.ctx.fns.wireframer.document({ project: f.project, file: f.file })).html).toContain("Ann " + i);
        }
        expect(mine()).toEqual([]);
        // one drawing is kept per design, not one per edit
        expect(f.ctx.state.wireframer.drawn.size).toBe(1);
    });

    test("an unchanged design is not drawn twice; `fresh` and an edit draw it again", async () => {
        const f = await fixture({ boards: ["probe"] });
        const log = join(f.project, "designs", "runs.log");
        const runs = () => readFileSync(log, "utf8").split("\n").filter(Boolean).length;
        const draw = (fresh?: boolean) => f.ctx.fns.wireframer.document({ project: f.project, file: f.file, ...(fresh ? { fresh } : {}) });
        const first = await draw();
        expect(runs()).toBe(1);
        expect((await draw()).digest).toBe(first.digest);
        await f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id: "probe.state" });
        expect(runs()).toBe(1);
        await draw(true);
        expect(runs()).toBe(2);
        writeFileSync(join(f.folder, "design.css"), ".x{}");
        const changed = await draw();
        expect(changed.digest).not.toBe(first.digest);
        expect(runs()).toBe(3);
    });

    test("a board that imports a project file is refused before it runs; a part that does fails the boards that call it", async () => {
        const f = await fixture({ boards: ["list", "importer", "shared"], parts: ["frame"] });
        writeFileSync(join(f.project, "helper.ts"), "export default () => 'must never run';\n");
        writeFileSync(join(f.folder, "parts", "frame.ts"), `import x from "./other";\n` + PARTS.frame);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        const why = (path: string) => `It imports "${path}": a board or part may import only bun, node:* and npm packages — share code through parts/`;
        expect(doc.problems).toEqual([
            { boardId: "importer", kind: "render", message: why("../../helper") },
            { boardId: "shared", kind: "render", message: 'No part "frame" in designs/people/parts' },
            { boardId: "", kind: "design", message: "parts/frame.ts: " + why("./other") },
        ]);
        expect(doc.html).not.toContain("must never run");
        // the refused files are still shown in the Code view, and a message about the board points at its file
        expect(doc.files.map((x: any) => x.path)).toContain("designs/people/boards/importer.ts");
        expect(doc.boards[1]).toMatchObject({ id: "importer", file: "designs/people/boards/importer.ts" });
    });

    test("a board may have a width of its own", async () => {
        const f = await fixture({ boards: ["list", "phone"] });
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems).toEqual([]);
        expect(doc.boards[1].html).toContain('<section class="wf-board" style="width:390px" data-wf-width="390" aria-label="Phone"');
        expect(doc.boards[0].html).toContain('<section class="wf-board" aria-label="People"');
    });

    test("an edited widget of the library is a new drawing: the digest follows the library's stamp", async () => {
        const f = await fixture();
        const draw = () => f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        const first = await draw();
        expect((await draw()).digest).toBe(first.digest);
        const library = await f.ctx.fns.wireframer.library({ fresh: true });
        expect(library.dirs.some((dir: string) => dir.endsWith("/src/w"))).toBe(true);
        // as if a widget file had been saved: the stamp the server keeps is another one
        f.ctx.state.wireframer.library = { at: Date.now(), dirs: library.dirs, stamp: library.stamp + "x" };
        expect((await draw()).digest).not.toBe(first.digest);
    });

    test("the folder's own trouble is a problem of the design, and the boards are still drawn", async () => {
        const f = await fixture({ css: "x".repeat(200_001) });
        writeFileSync(join(f.folder, "parts"), "not a folder");
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.boards.map((b: any) => !!b.error)).toEqual([false, false]);
        expect(doc.css).toBe("");
        expect(doc.problems.map((p: any) => [p.boardId, p.kind, p.message.replace(/:.*/, "")])).toEqual([["", "design", "design.css is larger than 200 KB and was not applied"], ["", "design", "parts"]]);
    });

    test("widgets are read as a browser reads them: single quotes count, a comment does not", async () => {
        const f = await fixture({ boards: ["list", "odd"] });
        writeFileSync(join(f.folder, "boards", "odd.ts"), `export default async function (_ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Odd", body: "<b data-widget-id='odd.single'>x</b><!-- <i data-widget-id=\\"odd.ghost\\"></i> -->" }); }\n`);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.boards[1]).toMatchObject({ id: "odd", widgets: 2, ids: ["screen.odd", "odd.single"] });
        expect((await f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id: "odd.single" })).boardId).toBe("odd");
        await expect(f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id: "odd.ghost" })).rejects.toThrow('No "odd.ghost"');
    });

    test("boards share the design's parts; a missing part fails only the board that calls it", async () => {
        const f = await fixture({ boards: ["shared", "lost", "list"], parts: ["frame"] });
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.boards.map((b: any) => [b.id, b.caption, b.widgets])).toEqual([["shared", "01 / Shared", 3], ["lost", "02 / lost", 0], ["list", "03 / People", 6]]);
        expect(doc.problems).toEqual([{ boardId: "lost", kind: "render", message: 'No part "nothing" in designs/people/parts' }]);
        // the part was called with the scope of the board that called it
        expect(doc.html).toContain('data-widget-id="shared.head"');
        expect(doc.html).toContain("in 01");
        expect(doc.files.map((x: any) => x.path)).toEqual(["designs/people/studio.json", "designs/people/parts/frame.ts", "designs/people/boards/shared.ts", "designs/people/boards/lost.ts", "designs/people/boards/list.ts"]);
    });

    test("a kit named in studio.json: boards call another project's widgets by its namespace, and the kit's names are its own", async () => {
        const f = await fixture({ boards: ["list"] });
        // A kit lives outside the design and outside the project. It takes the name `procs.ui`, which the server
        // has functions under too (ctx.fns.procs.ui.badge exists here): a board must get the kit's, never the server's.
        const kit = join(f.project, "..", "kit-" + f.project.split("/").pop());
        mkdirSync(kit, { recursive: true });
        cleanups.push(() => rmSync(kit, { recursive: true, force: true }));
        writeFileSync(join(kit, "esc.ts"), `export default function (_ctx: any, _s: any, opts: { text: string }): string { return String(opts.text).replace(/</g, "&lt;"); }\n`);
        writeFileSync(join(kit, "badge.ts"), `export default function (ctx: any, _s: any, opts: { id: string; text: string }): string {\n    return '<b class="kit-badge" data-widget-id="' + opts.id + '">' + ctx.fns.procs.ui.esc({ text: opts.text }) + "</b>";\n}\n`);
        // a kit function may use the library, like a board; it gets no more of the server than a board does
        writeFileSync(join(kit, "row.ts"), `export default function (ctx: any, _s: any, opts: { id: string; label: string }): string { return ctx.fns.w.listRow({ widgetId: opts.id, label: opts.label }); }\n`);
        writeFileSync(join(kit, "reach.ts"), `export default async function (ctx: any): Promise<string> { await ctx.fns.procs.db.select({ sql: "SELECT 1", params: [] }); return ""; }\n`);
        writeFileSync(join(kit, "state.ts"), `export default function (ctx: any): string { return Object.keys(ctx.state).length + "/" + Object.keys(ctx.env).length; }\n`);
        writeFileSync(join(kit, "badge.test.ts"), `throw new Error("a test file is not a kit function");\n`);
        writeFileSync(join(kit, "kit.css"), `.kit-badge{color:teal}</style>`);
        const board = (body: string) => `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {\n    const ui = ctx.fns.procs.ui;\n    return d.board({ title: "Kit", body: ${body} });\n}\n`;
        writeFileSync(join(f.folder, "boards", "list.ts"), board(`ui.badge({ id: d.id + ".vital", text: "<72>" }) + ui.row({ id: "list.row", label: "Row" }) + '<i data-widget-id="list.state">' + ui.state({}) + "</i>"`));
        writeFileSync(join(f.folder, "boards", "server.ts"), board(`ui.avatar({ name: "Ann" })`));
        writeFileSync(join(f.folder, "boards", "deep.ts"), board(`await ui.reach({})`));
        writeFileSync(join(f.folder, "design.css"), ".own{color:red}");
        const manifest = (extra: Record<string, unknown>) => writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards: ["list", "server", "deep"], ...extra }));
        manifest({ kits: { "procs.ui": kit }, styles: [join(kit, "kit.css")] });
        const draw = () => f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        const doc = await draw();
        expect(typeof f.ctx.fns.procs.ui.avatar).toBe("function");
        expect(doc.kits).toEqual([{ name: "procs.ui", dir: realpathSync(kit), functions: 5 }]);
        expect(doc.boards.map((b: any) => [b.id, b.error ?? ""])).toEqual([
            ["list", ""],
            // the server has procs.ui.avatar; the kit does not, and the kit owns the name
            ["server", "ctx.fns.procs.ui.avatar does not exist: the kit procs.ui has no avatar.ts"],
            // a kit function reaching for the server gets what a board gets: no database
            ["deep", expect.stringContaining("procs/db")],
        ]);
        // drawn by the kit, its inner call resolved to the kit; its widgets are selectable like any other
        expect(doc.html).toContain('<b class="kit-badge" data-widget-id="list.vital">&lt;72></b>');
        expect(doc.html).toContain('<i data-widget-id="list.state">0/0</i>');
        expect(doc.boards[0].ids).toEqual(["screen.list", "list.vital", "list.row", "list.state"]);
        // the line of the board that called the kit, as for a widget of the library
        expect(doc.boards[0].where["list.row"]).toEqual({ file: "designs/people/boards/list.ts", line: 3 });
        // the kit's sheet comes before the design's own, and cannot close the style element it is inlined into
        expect(doc.css).toBe(".kit-badge{color:teal}<\\/style>\n.own{color:red}");
        expect(doc.styles).toEqual([{ path: realpathSync(join(kit, "kit.css")), bytes: 30 }]);

        // An edited kit function is a new drawing, with nothing to reload…
        const before = doc.digest;
        expect((await draw()).digest).toBe(before);
        writeFileSync(join(kit, "badge.ts"), `export default function (_ctx: any, _s: any, opts: { id: string; text: string }): string { return '<b data-widget-id="' + opts.id + '">v2</b>'; }\n`);
        const again = await draw();
        expect(again.digest).not.toBe(before);
        expect(again.html).toContain('<b data-widget-id="list.vital">v2</b>');
        // …and so is an edited sheet.
        writeFileSync(join(kit, "kit.css"), ".kit-badge{color:navy}");
        expect((await draw()).css).toBe(".kit-badge{color:navy}\n.own{color:red}");

        // What cannot be a kit is said, and the design is still drawn: a board that needs the kit fails by itself.
        manifest({ kits: { w: kit, "Bad Name": kit, "procs.ui": join(kit, "nope"), empty: join(f.folder, "boards", "..", "..") }, styles: [join(kit, "nope.css"), join(kit, "badge.ts"), 7] });
        const odd = await draw();
        expect(odd.kits).toEqual([]);
        expect(odd.problems.filter((p: any) => p.kind === "design").map((p: any) => p.message)).toEqual([
            "kits: w: ctx.fns.w.* is the library every board already has; give the kit another name",
            'kits: Bad Name: a kit is named like a namespace, e.g. "procs.ui"',
            "kits: procs.ui: folder not found: " + join(kit, "nope"),
            "kits: empty: no function files (<name>.ts) in " + join(f.folder, "boards", "..", ".."),
            "styles: " + join(kit, "nope.css") + ": file not found",
            "styles: " + join(kit, "badge.ts") + ": not a .css file",
            "styles: 7: expected the path of a .css file",
        ]);
        // without the kit the name is the server's again: its own procs.ui.badge, which takes other options
        expect(odd.boards[0].error ?? "").not.toContain("the kit procs.ui has no");
        manifest({ kits: ["procs.ui"], styles: "kit.css" });
        expect((await draw()).problems.filter((p: any) => p.kind === "design").map((p: any) => p.message)).toEqual(['kits: expected { "<namespace>": "<folder>" }', 'styles: expected ["<file.css>", …]']);
        // a design without kits says so
        manifest({});
        expect(await draw()).toMatchObject({ kits: [], styles: [], css: ".own{color:red}" });
    });

    test("a function that is registered after a drawing makes that drawing stale, though no file of the design changed", async () => {
        const f = await fixture({ boards: ["list"] });
        // a widget file that is on disk before the server knows it: what a board gets is "does not exist"
        const late = join(f.project, "lateWidget.ts");
        writeFileSync(late, `export default function (_ctx: any, _s: any, opts: { id: string }): string { return '<b data-widget-id="' + opts.id + '">late one</b>'; }\n`);
        writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> { return d.board({ title: "Late", body: ctx.fns.w.wfLate({ id: "list.late" }) }); }\n`);
        const draw = () => f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        const first = await draw();
        expect(first.problems).toEqual([{ boardId: "list", kind: "render", message: "ctx.fns.w.wfLate does not exist" }]);
        // asked again with nothing changed: the same drawing, not made again
        expect(await draw()).toBe(first);
        try {
            f.ctx.state.registry.w.wfLate = Object.assign(() => "", { meta: { abs: late } });
            const second = await draw();
            expect(second.problems).toEqual([]);
            expect(second.html).toContain('<b data-widget-id="list.late">late one</b>');
            // the sources are the same; the drawing is another one
            expect(second.digest).toBe(first.digest);
            expect(second.picture).not.toBe(first.picture);
            expect(await draw()).toBe(second);
            // …and so is one whose function was written again
            writeFileSync(late, `export default function (_ctx: any, _s: any, opts: { id: string }): string { return '<b data-widget-id="' + opts.id + '">late two, longer</b>'; }\n`);
            expect((await draw()).html).toContain("late two, longer");
        } finally { delete f.ctx.state.registry.w.wfLate; }
        expect((await draw()).problems).toEqual([{ boardId: "list", kind: "render", message: "ctx.fns.w.wfLate does not exist" }]);
    });

    test("isolate: a board's content travels as a shadow-root template — for the whole design, or for one board", async () => {
        const f = await fixture({ boards: ["list", "detail"], manifest: { isolate: true } });
        writeFileSync(join(f.folder, "boards", "detail.ts"), BOARDS.detail!.replace("d.board({", "d.board({ isolate: false,"));
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems).toEqual([]);
        expect(doc.isolate).toBe(true);
        const [list, detail] = doc.boards;
        // the frame and the caption stay outside; the content is the template of the page
        expect(list.html).toMatch(/^<section class="wf-board"[^>]*data-widget-id="screen\.list"[^>]*><button class="wf-caption"[^>]*>01 \/ People<\/button><div class="wf-page" data-wf-isolate><template shadowrootmode="open">/);
        expect(list.html.endsWith("</template></div></section>")).toBe(true);
        // its widgets are still found, with their lines
        expect(list.ids).toEqual(["screen.list", "list.card", "list.L3c119", "list.card.ann", "list.card.bob", "list.blank"]);
        expect(list.where["list.card.ann"]).toEqual({ file: "designs/people/boards/list.ts", line: 3 });
        // a board may opt out (one drawn with the widget library in a design that is otherwise a kit's)
        expect(detail.html).not.toContain("data-wf-isolate");
        expect(detail.html).not.toContain("<template");
        // and the other way round: one isolated board in an ordinary design
        writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards: ["list", "detail"] }));
        writeFileSync(join(f.folder, "boards", "detail.ts"), BOARDS.detail!.replace("d.board({", "d.board({ isolate: true,"));
        const mixed = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(mixed.isolate).toBe(false);
        expect(mixed.boards.map((b: any) => b.html.includes("data-wf-isolate"))).toEqual([false, true]);
    });

    test("a board may draw with the code of the real screen: any function of the registry, given literal data", async () => {
        const f = await fixture({ boards: ["list"] });
        // the chat's own renderers, as the chat column calls them — not a copy of their markup
        writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> {
    const said = await ctx.fns.agent.renderEventHtml({ agentId: "demo", event: { type: "user", idx: 1, text: "Hello <there>" } });
    const tools = await ctx.fns.agent.renderToolRun({ agentId: "demo", events: [{ type: "tool_call", idx: 2, name: "read", args: { path: "a.txt" } }] });
    const input = await ctx.fns.ui.chatComposer({ action: "/agent/demo" });
    return d.board({ title: "Chat", body: said + tools + input + '<i data-widget-id="list.state">' + Object.keys(ctx.state).length + "</i>" });
}
`);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.problems).toEqual([]);
        expect(doc.html).toContain('class="w-msg" data-role="user"');
        expect(doc.html).toContain("Hello &lt;there&gt;");
        expect(doc.html).toContain("w-tool-group");
        expect(doc.html).toContain('<form class="w-composer" id="form"');
        // it is still a ctx for drawing: nothing of the server's state came with the functions
        expect(doc.html).toContain('<i data-widget-id="list.state">0</i>');
    });

    test("an edited board is drawn from its new source, with nothing to reload", async () => {
        const f = await fixture();
        const draw = async () => (await f.ctx.fns.wireframer.document({ project: f.project, file: f.file })).html;
        expect(await draw()).toContain("Ann &lt;Lee&gt;");
        const file = join(f.folder, "boards", "list.ts");
        // the same length, the same timestamp: only the text differs
        const stamp = statSync(file).mtime;
        writeFileSync(file, BOARDS.list!.replace("Ann <Lee>", "Bea <Lee>"));
        utimesSync(file, stamp, stamp);
        const html = await draw();
        expect(html).toContain("Bea &lt;Lee&gt;");
        expect(html).not.toContain("Ann &lt;Lee&gt;");
    });


    test("a failing board does not fail the design: an error card in its place, duplicates and a missing root are reported", async () => {
        const f = await fixture({ boards: ["list", "broken", "twin", "bare"] });
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file });
        expect(doc.boards.map((b: any) => [b.id, !!b.error])).toEqual([["list", false], ["broken", true], ["twin", false], ["bare", false]]);
        const kinds = doc.problems.map((p: any) => `${p.boardId}:${p.kind}`).sort();
        expect(kinds).toEqual(["bare:root", "broken:render", "twin:duplicate", "twin:duplicate"]);
        expect(doc.problems.find((p: any) => p.boardId === "broken").message).toBe("boom in <board>");
        expect(doc.problems.filter((p: any) => p.boardId === "twin").map((p: any) => p.message).sort()).toEqual(['Widget id "list.card" is already used on board list', 'Widget id "twin.a" is used more than once on this board']);
        // the failed board keeps its place, is selectable, and its message is escaped
        expect(doc.html).toContain('data-wf-error aria-label="02 / broken" data-widget-id="screen.broken"');
        expect(doc.html).toContain("boom in &lt;board&gt;");
        expect(doc.html).not.toContain("boom in <board>");
        // the boards that work are still there
        expect(doc.html).toContain('data-widget-id="list.card.ann"');
    });

});

describe("starting and checking a design", () => {
    test("create writes a design that draws at once; check reports it without a tab; a second create is refused", async () => {
        const f = await fixture();
        const made = await f.as.fns.wireframer.create({ file: "designs/billing/", title: "Billing", boards: ["invoices", "newInvoice"], lang: "ru" });
        expect(made).toEqual({ file: "designs/billing", created: ["designs/billing/studio.json", "designs/billing/boards/invoices.ts", "designs/billing/boards/newInvoice.ts"] });
        const report = await f.as.fns.wireframer.check({ file: "designs/billing" });
        expect(report).toEqual({ file: "designs/billing/studio.json", title: "Billing", problems: [], boards: [
            { id: "invoices", file: "designs/billing/boards/invoices.ts", caption: "01 / Invoices", widgets: 4 },
            { id: "newInvoice", file: "designs/billing/boards/newInvoice.ts", caption: "02 / New Invoice", widgets: 4 },
        ] });
        expect((await f.ctx.fns.canvas.list({ agentId: f.agent.id }))).toEqual([]);
        await expect(f.as.fns.wireframer.create({ file: "designs/billing", title: "Again" })).rejects.toThrow("already holds a design");
        await expect(f.as.fns.wireframer.create({ file: "../out", title: "x" })).rejects.toThrow("workspace-relative");
        await expect(f.as.fns.wireframer.create({ file: "designs/x", title: "x", boards: ["Bad name"] })).rejects.toThrow("Invalid or duplicate board name");
        symlinkSync("/tmp", join(f.project, "away"));
        await expect(f.as.fns.wireframer.create({ file: "away/design", title: "x" })).rejects.toThrow("outside the workspace");
        // a folder whose `boards` is a link elsewhere: nothing is written through it
        mkdirSync(join(f.project, "designs", "linked"));
        mkdirSync(join(f.project, "elsewhere"));
        symlinkSync(join(f.project, "elsewhere"), join(f.project, "designs", "linked", "boards"));
        await expect(f.as.fns.wireframer.create({ file: "designs/linked", title: "x" })).rejects.toThrow("boards is a link out of the design folder");
        expect(readdirSync(join(f.project, "elsewhere"))).toEqual([]);
        expect(existsSync(join(f.project, "designs", "linked", "studio.json"))).toBe(false);
        // check says what is wrong with a design too
        expect((await f.as.fns.wireframer.check({ file: f.file })).problems).toEqual([]);
    });

    test("a redraw tells the page which boards look different from last time", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const changed = async () => JSON.parse((await (await f.ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id })).text()).match(/"changed":(\[[^\]]*\])/)![1]!);
        expect(await changed()).toEqual([]);          // the first drawing: nothing to compare with
        expect(await changed()).toEqual([]);          // a plain reload: nothing changed
        writeFileSync(join(f.folder, "boards", "detail.ts"), BOARDS.detail!.replace("Ann Lee", "Ann B. Lee"));
        expect(await changed()).toEqual(["detail"]);
        expect(await changed()).toEqual([]);
    });
});

describe("wireframer.resolve", () => {
    test("finds the board, caption, label and source file of an id from the sources", async () => {
        const f = await fixture();
        const resolve = (id: string) => f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id });
        expect(await resolve("list.card.ann")).toEqual({ id: "list.card.ann", kind: "widget", design: "People", folder: "designs/people", boardId: "list", board: "01 / People", label: "Ann <Lee>", file: `designs/people/boards/list.ts`, line: 3 });
        expect(await resolve("screen.detail")).toMatchObject({ kind: "board", boardId: "detail", board: "02 / Ann", label: "02 / Ann", file: `designs/people/boards/detail.ts` });
        // a card is named by its title, not by all the text inside it
        expect((await resolve("list.card")).label).toBe("All people");
        // a widget with no text at all is named by its id
        expect((await resolve("list.blank")).label).toBe("list.blank");
        await expect(resolve("nope.x")).rejects.toThrow('No "nope.x" in designs/people');
        await expect(resolve('x"] , *')).rejects.toThrow("Invalid widget id");
    });

    test("a target says where its id is written: a line of the board, or of the part that writes it", async () => {
        const f = await fixture({ boards: ["shared", "list"], parts: ["frame"] });
        writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const chosen = "bob";
    const rows = [
        ["ann", "Ann"],
        ["bob", "Bob"],
    ];
    const list = w.list({ body: rows.map(([id, label]) => w.listRow({ widgetId: d.id + ".card." + id, label })).join("") });
    return d.board({ title: "People", body: w.card({ widgetId: "list.card", title: "All", body: list }) });
}
`);
        const resolve = (id: string) => f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id });
        // written in full
        expect(await resolve("list.card")).toMatchObject({ file: "designs/people/boards/list.ts", line: 9 });
        // put together from data: the line of the row it comes from, not the earlier line that only mentions it
        expect(await resolve("list.card.bob")).toMatchObject({ file: "designs/people/boards/list.ts", line: 6 });
        // the board itself: where its function starts
        expect(await resolve("screen.list")).toMatchObject({ line: 1 });
        // written by a part: the board's file stays the target, the part is named beside it
        const head = await resolve("shared.head");
        expect(head).toMatchObject({ file: "designs/people/boards/shared.ts", part: "designs/people/parts/frame.ts:1" });
        expect(head.line).toBeUndefined();
    });

    test("an id that is spelled nowhere still has its line: the one that called the widget", async () => {
        const f = await fixture({ boards: ["shared", "list"], parts: ["frame"] });
        writeFileSync(join(f.folder, "boards", "list.ts"), `export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const computed = w.badge({ widgetId: d.id + "." + ["k", "pi"].join(""), text: "computed" });
    const cards = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "open", title: "Open", badge: { text: "8", tone: "neutral" } },
        { id: "done", title: "Done", badge: { text: "3", tone: "success" } },
    ] });
    const multi = w.card({
        title: "Multi",
        widgetId: [d.id, "multi"].join("."),
        body: "",
    });
    return d.board({ title: "People", body: computed + cards + multi });
}
`);
        // a part that ends in the widget call: the engine keeps no frame of it. The part is still the answer, and
        // the line is found in its text
        writeFileSync(join(f.folder, "parts", "frame.ts"), `// the header
export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string }): string {
    return ctx.fns.w.heading({ widgetId: [d.id, "top"].join("."), title: opts.title });
}
`);
        writeFileSync(join(f.folder, "boards", "shared.ts"), `export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    return d.board({ title: "Shared", body: d.parts.frame({ title: "Shared", body: "" }) });
}
`);
        const doc = await f.ctx.fns.wireframer.document({ project: f.project, file: f.file, fresh: true });
        expect(doc.problems).toEqual([]);
        const resolve = (id: string) => f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id });
        const board = "designs/people/boards/list.ts";
        // put together at run time: no text to find, the calling line is known
        expect(await resolve("list.kpi")).toMatchObject({ file: board, line: 3 });
        // a call over several lines: where it starts
        expect(await resolve("list.multi")).toMatchObject({ file: board, line: 8 });
        // drawn by one call for many widgets: each on the line of the data it comes from, a badge on its card's
        expect(await resolve("list.open")).toMatchObject({ file: board, line: 5 });
        expect(await resolve("list.done.status")).toMatchObject({ file: board, line: 6 });
        const top = await resolve("shared.top");
        expect(top).toMatchObject({ file: "designs/people/boards/shared.ts", part: "designs/people/parts/frame.ts:3" });
        // every widget of the design has a place
        for (const b of doc.boards) expect(Object.keys(b.where).sort()).toEqual([...b.ids].sort());
    });

    test("ownership comes from the board that drew the widget: a repeated id follows the board it was picked on, a board without a root keeps its own file", async () => {
        const f = await fixture({ boards: ["list", "bare2", "twin"] });
        writeFileSync(join(f.folder, "boards", "bare2.ts"), `export default async function (): Promise<string> { return '<p data-widget-id="bare2.note">loose</p>'; }\n`);
        const resolve = (id: string, board?: string) => f.ctx.fns.wireframer.resolve({ project: f.project, file: f.file, id, ...(board ? { board } : {}) });
        // the board before it has a root, this one has none: the widget is still this board's
        expect(await resolve("bare2.note")).toMatchObject({ boardId: "bare2", file: "designs/people/boards/bare2.ts", label: "loose" });
        // list.card is on two boards
        expect(await resolve("list.card")).toMatchObject({ boardId: "list", label: "All people" });
        expect(await resolve("list.card", "twin")).toMatchObject({ boardId: "twin", file: "designs/people/boards/twin.ts", label: "again" });
        await expect(resolve("list.card.ann", "twin")).rejects.toThrow('No "list.card.ann" on board twin');
    });

    test("the Canvas block names the selection from the sources, whatever the page wrote into the tab state", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const block = () => f.ctx.fns.procs.hooks.run({ name: "agent.promptAugment", opts: { agentId: f.agent.id, text: "" } }).then((parts: any) => [].concat(parts).join("\n"));
        expect(await block()).not.toContain("selected:");
        await f.ctx.fns.canvas.setState({ agentId: f.agent.id, itemId: opened.id, state: { selectedWidget: { id: "list.card.ann", boardId: "list", file: "/etc/passwd" } } });
        expect(await block()).toContain('selected: widget list.card.ann "Ann <Lee>" on board list (01 / People), source designs/people/boards/list.ts:3');
        await f.ctx.fns.canvas.setState({ agentId: f.agent.id, itemId: opened.id, state: { selectedWidget: { id: "nope.x", file: "/etc/passwd" } } });
        expect(await block()).toContain('the selection "nope.x" is not in the design as it is on disk now');
    });
});

describe("wireframer tab", () => {
    test("open makes one tab of the wireframer.design kind and reuses it; another design gets its own", async () => {
        const f = await fixture();
        const first = await f.as.fns.wireframer.open({ file: f.file });
        const tabs = async () => (await f.ctx.fns.canvas.list({ agentId: f.agent.id })).map((t: any) => ({ id: t.id, kind: t.kind, title: t.title, args: t.args }));
        expect(await tabs()).toEqual([{ id: first.id, kind: "wireframer.design", title: "Wireframer · People", args: { project: f.project, file: "designs/people/studio.json" } }]);
        const again = await f.as.fns.wireframer.open({ file: f.file + "/studio.json" });
        expect(again).toMatchObject({ id: first.id, reused: true });
        expect(await tabs()).toHaveLength(1);
        expect(await f.as.fns.wireframer.tab({})).toMatchObject({ itemId: first.id, file: "designs/people/studio.json", project: f.project, active: true });
        expect(await f.as.fns.wireframer.tab({ file: "designs/people" })).toMatchObject({ itemId: first.id });
        await expect(f.as.fns.wireframer.tab({ file: "designs/other" })).rejects.toThrow("No such Wireframer tab");
    });

    test("with two designs open, refresh and focus by tab id act on that tab, whichever is active", async () => {
        const f = await fixture();
        const other = join(f.project, "designs", "other");
        mkdirSync(join(other, "boards"), { recursive: true });
        writeFileSync(join(other, "studio.json"), JSON.stringify({ version: 2, title: "Other", boards: ["list"] }));
        writeFileSync(join(other, "boards", "list.ts"), BOARDS.detail!.replace(/detail\./g, "list."));
        const a = await f.as.fns.wireframer.open({ file: f.file });
        const b = await f.as.fns.wireframer.open({ file: "designs/other" });
        expect(b.id).not.toBe(a.id);
        expect(await f.as.fns.wireframer.tab({})).toMatchObject({ itemId: b.id, active: true });
        // B is active; the message was about A
        expect(await f.as.fns.wireframer.refresh({ itemId: a.id })).toMatchObject({ itemId: a.id, file: "designs/people/studio.json", boards: [{ id: "list", widgets: 6 }, { id: "detail", widgets: 2 }] });
        expect(await f.as.fns.wireframer.focus({ board: "list", itemId: a.id })).toMatchObject({ itemId: a.id, id: "screen.list" });
        const tabs = await f.ctx.fns.canvas.list({ agentId: f.agent.id });
        expect(tabs.find((t: any) => t.id === a.id).state.focus.id).toBe("screen.list");
        expect(tabs.find((t: any) => t.id === b.id).state.focus).toBeUndefined();
    });

    test("the frame is a sandboxed page with the design as hyper.data and the bridge", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const res = await f.ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id });
        const csp = res.headers.get("content-security-policy") ?? "";
        expect(csp).toContain("sandbox allow-scripts");
        expect(csp).not.toContain("allow-same-origin");
        expect(csp).toContain("connect-src 'none'");
        const html = await res.text();
        expect(html).toContain('"title":"People"');
        expect(html).toContain("popup(params,at)");
        expect(html).toContain("reload(){");
        expect(html).toContain('id="wf-context"');
        expect(html).not.toMatch(/crm-|Mini CRM|widgetPatches/);
        // the panel draws the tab as a sandboxed frame of that address
        const panel = await f.ctx.fns.canvas.panelHtml({ agentId: f.agent.id });
        expect(panel).toContain(`src="/canvas/${f.agent.id}/item/${opened.id}/frame"`);
        expect(panel).toContain('data-canvas-kind="wireframer.design"');
        // a tab of a kind without a page of its own still has no frame
        const file = await f.as.fns.canvas.show({ args: { path: "designs/people/studio.json" } });
        expect((await f.ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: file.id })).status).toBe(404);
    });

    test("what is wrong on the tab is one answer for everyone: problems reads it without drawing, the Canvas block says it, and a new drawing reaches the tab whoever made it", async () => {
        const f = await fixture({ boards: ["list", "broken"] });
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const version = async () => Number((await f.ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
        const block = () => f.ctx.fns.procs.hooks.run({ name: "agent.promptAugment", opts: { agentId: f.agent.id, text: "" } }).then((parts: any) => [].concat(parts).join("\n"));
        const boom = { boardId: "broken", kind: "render", message: "boom in <board>" };
        // nobody has the tab on screen yet: nothing is "on the tab", the current drawing is still reported
        expect(await f.as.fns.wireframer.problems({})).toMatchObject({ itemId: opened.id, file: "designs/people/studio.json", onTab: null, problems: [boom], boards: [{ id: "list", widgets: 6 }, { id: "broken", widgets: 0, error: "boom in <board>" }] });
        expect(await block()).not.toContain("ON THE TAB");
        // the tab draws itself (the person looks at it)
        await f.ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id });
        const first = await f.as.fns.wireframer.problems({});
        expect(first.onTab).toMatchObject({ current: true, problems: [boom] });
        expect(await block()).toContain("1 problem ON THE TAB: board broken: boom in <board>");
        // reading did not draw anything again
        const seen = await version();
        await f.as.fns.wireframer.problems({});
        await f.as.fns.wireframer.check({ file: f.file });
        expect(await version()).toBe(seen);

        // The board is repaired. Whoever draws next — here a plain check, not refresh — the open tab is told:
        // it showed another drawing than the one just made.
        writeFileSync(join(f.folder, "boards", "broken.ts"), BOARDS.detail!.replaceAll("detail", "broken"));
        const checked = await f.as.fns.wireframer.check({ file: f.file });
        expect(checked.problems).toEqual([]);
        expect(await version()).toBeGreaterThan(seen);
        // until the tab has fetched it, what the person sees is still the old drawing — and the answer says so
        const between = await f.as.fns.wireframer.problems({});
        expect(between.problems).toEqual([]);
        expect(between.onTab).toMatchObject({ current: false, problems: [boom] });
        expect(await block()).toContain("ON THE TAB: board broken");
        // told once for one drawing, not once per reader
        const told = await version();
        await f.as.fns.wireframer.problems({});
        await f.as.fns.wireframer.check({ file: f.file });
        expect(await version()).toBe(told);
        await f.ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id });
        expect((await f.as.fns.wireframer.problems({})).onTab).toMatchObject({ current: true, problems: [] });
        expect(await block()).not.toContain("ON THE TAB");
        // refresh still draws the tab again when nothing changed, exactly once
        const before = await version();
        expect((await f.as.fns.wireframer.refresh({})).problems).toEqual([]);
        expect(await version()).toBe(before + 1);
    });

    test("focus points the open page at a board or a widget through the tab state; refresh redraws and reports", async () => {
        const f = await fixture({ boards: ["list", "broken"] });
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        expect(opened.problems).toHaveLength(1);
        const state = async () => (await f.ctx.fns.canvas.list({ agentId: f.agent.id })).find((t: any) => t.id === opened.id).state;
        expect(await f.as.fns.wireframer.focus({ board: "list" })).toEqual({ itemId: opened.id, id: "screen.list", file: "designs/people/studio.json" });
        const first = (await state()).focus;
        expect(first.id).toBe("screen.list");
        await Bun.sleep(2);
        await f.as.fns.wireframer.focus({ widget: "list.card.bob" });
        const second = (await state()).focus;
        expect(second.id).toBe("list.card.bob");
        expect(second.n).toBeGreaterThan(first.n);
        await expect(f.as.fns.wireframer.focus({ board: "nope" })).rejects.toThrow('No "screen.nope" in designs/people. Boards: list, broken');
        await expect(f.as.fns.wireframer.focus({})).rejects.toThrow("Pass board or widget");
        const before = await f.ctx.fns.canvas.revision({ agentId: f.agent.id });
        const report = await f.as.fns.wireframer.refresh({});
        expect(report.boards).toEqual([{ id: "list", widgets: 6 }, { id: "broken", widgets: 0, error: "boom in <board>" }]);
        expect(report.problems).toEqual([{ boardId: "broken", kind: "render", message: "boom in <board>" }]);
        expect((await f.ctx.fns.canvas.revision({ agentId: f.agent.id })).body).not.toBe(before.body);
    });
});

describe("Ask agent", () => {
    const popup = (f: any, itemId: number, params: unknown) => {
        const body = new FormData(); body.set("params", typeof params === "string" ? params : JSON.stringify(params));
        return f.ctx.fns.procs.http.dispatch({ method: "POST", url: `http://localhost/canvas/${f.agent.id}/item/${itemId}/popup`, body });
    };

    test("the tab's popup is drawn by the function its kind declares, for the id the page sent", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const res = await popup(f, opened.id, { id: "list.card.ann", agentId: "someone-else", itemId: 999, method: "agent.delete" });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain('data-popup-kind="anchored"');
        expect(html).toContain('hx-popup="wireframer.ask"');
        expect(html).toContain("01 / People › Ann &lt;Lee&gt;");
        // agentId and itemId are the tab's, whatever the page sent
        const params = JSON.parse(html.match(/hx-popup-params="([^"]*)"/)![1]!.replace(/&quot;/g, '"'));
        // the chat's own field: the round send button inside it, Enter sends, and it stays on an error
        expect(html).toContain('<form class="w-composer" data-inline data-popup-stay data-form="ask-agent" aria-label="Ask agent"');
        expect(html).toContain('data-popup-enter');
        expect(html).toContain('<button type="submit" class="w-send"');
        expect(html).toContain('maxlength="2000"');
        expect(html).toContain('data-popup-error hidden');
        // the keys are written under the text, in English like the rest of the tool
        expect(html).toContain('<span class="w-composer-keys">↵ send · ⇧↵ new line · Esc close</span>');
        expect(html).not.toContain("w-btn");
        expect(params).toMatchObject({ agentId: f.agent.id, itemId: opened.id, id: "list.card.ann" });
        expect(params.requestId).toMatch(/^[0-9a-f-]{36}$/);
        expect((await popup(f, opened.id, { id: "nope.x" })).status).toBe(400);
        expect((await popup(f, opened.id, "[1]")).status).toBe(400);
        expect((await popup(f, 999999, { id: "list.card.ann" })).status).toBe(404);
        // a tab whose kind declares no popup has none
        const file = await f.as.fns.canvas.show({ args: { path: "designs/people/studio.json" } });
        expect((await popup(f, file.id, { id: "list.card.ann" })).status).toBe(404);
    });

    test("sending stores the person's text, gives the model a server-made target and the chat a caption, once", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const send = (extra: Record<string, unknown> = {}) => f.ctx.fns.wireframer.ask({ agentId: f.agent.id, itemId: opened.id, id: "list.card.ann", text: "  make it bold  ", requestId: "req-1", ...extra });
        const res: Response = await send();
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("");
        await send();   // a retry of the same form
        const messages = (await f.ctx.fns.session.getMessages({ id: f.agent.id })).filter((m: any) => m.role === "user");
        expect(messages).toHaveLength(1);
        expect(messages[0].content).toBe(`make it bold\n\n<design-target design="People" folder="designs/people" board="list" caption="01 / People" kind="widget" id="list.card.ann" label="Ann &lt;Lee&gt;" file="designs/people/boards/list.ts" line="3" tab="${opened.id}"/>`);
        const events = (await f.ctx.fns.session.getEvents({ id: f.agent.id })).filter((e: any) => e.type === "user");
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ text: "make it bold", caption: "People › 01 / People › Ann <Lee>", captionTitle: `designs/people/boards/list.ts · list.card.ann` });
        const bubble = await f.ctx.fns.agent.renderEventHtml({ event: events[0], agentId: f.agent.id });
        expect(bubble).toContain('<div class="w-msg-caption" data-no-copy title="designs/people/boards/list.ts · list.card.ann">People › 01 / People › Ann &lt;Lee&gt;</div>');
        expect(bubble).not.toContain("design-target");
        // the agent is scheduled
        const row = (await f.ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [f.agent.id] }))[0];
        expect(Number(row.next_run_at)).toBeGreaterThan(0);
        await expect(send({ text: "   ", requestId: "req-2" })).rejects.toThrow("Write what to change");
        await expect(send({ id: "nope.x", requestId: "req-3" })).rejects.toThrow('No "nope.x"');
        await expect(send({ itemId: 999999, requestId: "req-4" })).rejects.toThrow("No such Wireframer tab");
    });

    test("several widgets in one question: every target is resolved on the server, the caption counts the others", async () => {
        const f = await fixture();
        const opened = await f.as.fns.wireframer.open({ file: f.file });
        const also = [{ id: "list.card.bob", board: "list" }, { id: "detail.title" }, { id: "list.card.ann" }, { id: "nope.x" }];
        // the form: the unknown one and the repeat of the first are dropped, the rest go to the submit
        const body = new FormData(); body.set("params", JSON.stringify({ id: "list.card.ann", also }));
        const html = await (await f.ctx.fns.procs.http.dispatch({ method: "POST", url: `http://localhost/canvas/${f.agent.id}/item/${opened.id}/popup`, body })).text();
        const params = JSON.parse(html.match(/hx-popup-params="([^"]*)"/)![1]!.replace(/&quot;/g, '"'));
        expect(params.also).toEqual([{ id: "list.card.bob", board: "list" }, { id: "detail.title", board: "detail" }]);
        expect(html).toContain("01 / People › Ann &lt;Lee&gt; + 2 more");
        await f.ctx.fns.wireframer.ask({ agentId: f.agent.id, itemId: opened.id, id: "list.card.ann", also: params.also, text: "align these", requestId: "multi-1" });
        const message = (await f.ctx.fns.session.getMessages({ id: f.agent.id })).filter((m: any) => m.role === "user")[0].content;
        expect(message.split("\n")).toEqual([
            "align these", "",
            `<design-target design="People" folder="designs/people" board="list" caption="01 / People" kind="widget" id="list.card.ann" label="Ann &lt;Lee&gt;" file="designs/people/boards/list.ts" line="3" tab="${opened.id}"/>`,
            `<design-target design="People" folder="designs/people" board="list" caption="01 / People" kind="widget" id="list.card.bob" label="Bob" file="designs/people/boards/list.ts" line="3" tab="${opened.id}"/>`,
            `<design-target design="People" folder="designs/people" board="detail" caption="02 / Ann" kind="widget" id="detail.title" label="Ann Lee" file="designs/people/boards/detail.ts" line="3" tab="${opened.id}"/>`,
        ]);
        const event = (await f.ctx.fns.session.getEvents({ id: f.agent.id })).filter((e: any) => e.type === "user")[0];
        expect(event.caption).toBe("People › 01 / People › Ann <Lee> + 2 more");
        // an unknown one in the submit itself is an error, not a silent drop
        await expect(f.ctx.fns.wireframer.ask({ agentId: f.agent.id, itemId: opened.id, id: "list.card.ann", also: [{ id: "nope.x" }], text: "x", requestId: "multi-2" })).rejects.toThrow('No "nope.x"');
        // the Canvas block names the others of a selection too
        await f.ctx.fns.canvas.setState({ agentId: f.agent.id, itemId: opened.id, state: { selectedWidget: { id: "list.card.ann", boardId: "list" }, selectedWidgets: [{ id: "list.card.bob", boardId: "list" }] } });
        const block = [].concat(await f.ctx.fns.procs.hooks.run({ name: "agent.promptAugment", opts: { agentId: f.agent.id, text: "" } })).join("\n");
        expect(block).toContain("source designs/people/boards/list.ts:3; also selected: list.card.bob");
    });
});
