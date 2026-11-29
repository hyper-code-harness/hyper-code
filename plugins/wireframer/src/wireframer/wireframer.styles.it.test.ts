// A stylesheet that is BUILT for a design: studio.json names a command, it is run as a real process (so an
// integration test) with `--source <design folder>`, and what it prints is the design's CSS — kept until its
// sources change, never left running, and never the reason a design goes unstyled.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOARDS, designFixture } from "../../test/fixture";

const cleanups: Array<() => void> = [];
afterAll(() => { for (const fn of cleanups) fn(); });
const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 150) => { let v = await read(); for (let i = 0; i < tries && !ok(v); i++) { await Bun.sleep(40); v = await read(); } return v; };

// The other project's build script, as a kit would ship it. What it does is steered by src/mode.txt — a file of
// its style sources, so a change of it is a change of what the stylesheet is built from.
const SCRIPT = `import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const dir = import.meta.dir;
const at = process.argv.indexOf("--source");
const source = at > 0 ? process.argv[at + 1]! : "";
appendFileSync(join(dir, "runs.log"), process.pid + "\\n");
const runs = readFileSync(join(dir, "runs.log"), "utf8").split("\\n").filter(Boolean).length;
const mode = existsSync(join(dir, "src", "mode.txt")) ? readFileSync(join(dir, "src", "mode.txt"), "utf8").trim() : "ok";
if (mode === "fail") { console.error("tailwind: cannot resolve the entry\\n  at build\\nthird line\\nfourth line"); process.exit(3); }
if (mode === "empty") process.exit(0);
if (mode === "slow") await Bun.sleep(30_000);
if (mode === "big") { process.stdout.write("x".repeat(60_000)); process.exit(0); }
const boards = readdirSync(join(source, "boards")).sort().join(",");
console.log(".built{--runs:" + runs + ";--boards:'" + boards + "';--cwd:'" + process.cwd() + "';--db:'" + (process.env.DATABASE_URL ? "leaked" : "none") + "'}</style>");
`;

async function builtDesign(boards = ["list"]) {
    const f = await designFixture({ boards, css: ".own{color:red}" });
    cleanups.push(f.cleanup);
    // outside the design and outside the project, as another project is
    const kit = join(f.project, "..", "kit-" + f.project.split("/").pop());
    mkdirSync(join(kit, "src"), { recursive: true });
    cleanups.push(() => rmSync(kit, { recursive: true, force: true }));
    writeFileSync(join(kit, "css.ts"), SCRIPT);
    writeFileSync(join(kit, "src", "tokens.css"), ":root{--ink:#111}");
    writeFileSync(join(kit, "plain.css"), ".plain{color:teal}");
    const manifest = (styles: unknown, extra: Record<string, unknown> = {}) => writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards, styles, ...extra }));
    const runs = () => existsSync(join(kit, "runs.log")) ? readFileSync(join(kit, "runs.log"), "utf8").split("\n").filter(Boolean).length : 0;
    const mode = (word: string) => writeFileSync(join(kit, "src", "mode.txt"), word);
    const entry = { build: ["bun", "css.ts"], cwd: kit, watch: ["src"] };
    const draw = (fresh = false) => f.ctx.fns.wireframer.document({ project: f.project, file: f.file, fresh });
    const design = (d: any) => d.problems.filter((p: any) => p.kind === "design").map((p: any) => p.message);
    return { f, kit, manifest, runs, mode, entry, draw, design };
}

test("a stylesheet named as a build command is run with the design folder, kept until its sources change, and run again when they do", async () => {
    const { f, kit, manifest, runs, mode, entry, draw, design } = await builtDesign();
    manifest([join(kit, "plain.css"), entry]);
    const first = await draw();
    expect(first.problems).toEqual([]);
    expect(runs()).toBe(1);
    // the file's sheet, the built sheet, the design's own — in that order; the built one cannot close its style element
    const cwd = realpathSync(kit);
    expect(first.css).toBe(`.plain{color:teal}\n.built{--runs:1;--boards:'list.ts';--cwd:'${cwd}';--db:'none'}<\\/style>\n\n.own{color:red}`);
    expect(first.styles).toEqual([
        { path: realpathSync(join(kit, "plain.css")), bytes: 18 },
        { path: cwd, bytes: expect.any(Number), build: ["bun", "css.ts"], watch: [join(cwd, "src")], ms: expect.any(Number), cached: false },
    ]);
    // Asked again with nothing changed — by the tab, by the Canvas block every turn: no process.
    expect(await draw()).toBe(first);
    expect(runs()).toBe(1);

    // A board is edited: classes on it may be new, so the sheet is built again…
    writeFileSync(join(f.folder, "boards", "list.ts"), BOARDS.list!.replace("Ann <Lee>", "Anna"));
    expect((await draw()).css).toContain("--runs:2;");
    // …and so it is when a style source of the other project changes (a file in a `watch` folder).
    writeFileSync(join(kit, "src", "tokens.css"), ":root{--ink:#222222}");
    const third = await draw();
    expect(third.css).toContain("--runs:3;");
    expect(third.styles[1]).toMatchObject({ cached: false });
    // design.css is not what the sheet is built from: the drawing is new, the kept sheet is reused
    writeFileSync(join(f.folder, "design.css"), ".own{color:blue}");
    const fourth = await draw();
    expect(fourth.css).toContain("--runs:3;");
    expect(fourth.css).toContain(".own{color:blue}");
    expect(fourth.styles[1]).toMatchObject({ cached: true, ms: 0 });
    expect(runs()).toBe(3);
    // Refresh means "draw it all again", the stylesheet too.
    expect((await draw(true)).css).toContain("--runs:4;");

    // The build breaks. The design is still drawn, with the sheet that was built last, and says what happened.
    mode("fail");
    const broken = await draw();
    expect(design(broken)).toEqual(["styles: build bun css.ts: exited with 3: tailwind: cannot resolve the entry / at build / third line — the stylesheet built last is shown; Refresh runs it again"]);
    expect(broken.css).toContain("--runs:4;");
    expect(broken.styles[1]).toMatchObject({ error: "exited with 3: tailwind: cannot resolve the entry / at build / third line" });
    expect(broken.boards.map((b: any) => b.error ?? "")).toEqual([""]);
    // a failed run is not repeated for every reader of the same drawing
    const ran = runs();
    expect(await draw()).toBe(broken);
    expect(runs()).toBe(ran);
    // nothing printed is a failure too, not an empty stylesheet
    mode("empty");
    expect(design(await draw())).toEqual(["styles: build bun css.ts: printed no CSS — the stylesheet built last is shown; Refresh runs it again"]);
    // repaired: the next drawing has a fresh sheet and no problem
    mode("ok");
    const repaired = await draw();
    expect(repaired.problems).toEqual([]);
    expect(repaired.css).toContain(`--runs:${runs()};`);
}, 60_000);

test("what cannot be a build is said and the design is drawn; a command that never built anything leaves no stylesheet", async () => {
    const { kit, manifest, mode, entry, draw, design } = await builtDesign();
    manifest([
        { build: "bun css.ts" },
        { build: [] },
        { build: ["bun", "css.ts"], cwd: join(kit, "nope") },
        { build: ["bun", "css.ts"], cwd: kit, watch: "src" },
        { build: ["no-such-command-of-wireframer"], cwd: kit },
        { ...entry, watch: ["src", "missing"] },
    ]);
    mode("fail");
    const doc = await draw();
    expect(design(doc)).toEqual([
        'styles: build : expected { "build": ["command", "arg", …], "cwd": "<folder>", "watch": ["<folder>", …] }',
        'styles: build : expected { "build": ["command", "arg", …], "cwd": "<folder>", "watch": ["<folder>", …] }',
        "styles: build bun css.ts: cwd: folder not found: " + join(kit, "nope"),
        "styles: build bun css.ts: watch: expected up to 16 folders",
        "styles: build bun css.ts: watch: folder not found: missing",
        expect.stringMatching(/^styles: build no-such-command-of-wireframer: could not start no-such-command-of-wireframer: .* — no stylesheet; Refresh runs it again$/),
        "styles: build bun css.ts: exited with 3: tailwind: cannot resolve the entry / at build / third line — no stylesheet; Refresh runs it again",
    ]);
    expect(doc.css).toBe("\n\n.own{color:red}");
    expect(doc.boards.map((b: any) => [b.id, b.error ?? ""])).toEqual([["list", ""]]);
}, 60_000);

test("a build that runs too long or prints too much is stopped, with what it started; two callers of one build share one run", async () => {
    const { f, kit, runs, mode } = await builtDesign();
    const build = (key: string, more: Record<string, unknown> = {}) => f.ctx.fns.wireframer.buildStyle({ build: ["bun", "css.ts"], cwd: kit, source: f.folder, key, ...more });
    // the same key at the same moment: one process, one answer
    const [a, b] = await Promise.all([build("one"), build("one")]);
    expect(a).toMatchObject({ ok: true, cached: false });
    expect(b).toBe(a);
    expect(runs()).toBe(1);
    expect(await build("one")).toMatchObject({ ok: true, cached: true, ms: 0, css: a.css });
    expect(runs()).toBe(1);

    mode("slow");
    const started = Date.now();
    const slow = await build("two", { timeoutMs: 400 });
    expect(Date.now() - started).toBeLessThan(5000);
    // the sheet built last stays the answer
    expect(slow).toMatchObject({ ok: false, error: "did not finish in 0.4 s and was stopped", stale: true, css: a.css });
    // nothing of it is left running, and nothing is left to stop
    expect(f.ctx.state.wireframer.styleKills.size).toBe(0);
    expect(f.ctx.state.wireframer.styleRunning.size).toBe(0);
    const alive = readFileSync(join(kit, "runs.log"), "utf8").split("\n").filter(Boolean).map(Number).filter(pid => { try { process.kill(pid, 0); return true; } catch { return false; } });
    expect(alive).toEqual([]);

    mode("big");
    expect(await build("three", { maxBytes: 5000 })).toMatchObject({ ok: false, error: "printed more than 0 MB and was stopped", stale: true });
    // a run in flight is stopped when the plugin stops
    mode("slow");
    const hanging = build("four");
    await until(async () => f.ctx.state.wireframer.styleKills.size, n => n === 1);
    for (const kill of [...f.ctx.state.wireframer.styleKills]) kill();
    expect(await hanging).toMatchObject({ ok: false, error: expect.stringMatching(/^exited with (SIGKILL|null|137)/) });
    await expect(f.ctx.fns.wireframer.buildStyle({ build: [], cwd: kit, source: f.folder, key: "x" })).rejects.toThrow("Expected build as a non-empty array of strings");
    await expect(f.ctx.fns.wireframer.buildStyle({ build: ["bun"], cwd: "relative", source: f.folder, key: "x" })).rejects.toThrow("Expected absolute cwd and source");
}, 60_000);

test("the open tab follows the style sources of a build: a saved file there builds again and draws the tab", async () => {
    const { f, kit, manifest, entry, runs } = await builtDesign();
    manifest([entry]);
    const { ctx } = f;
    const opened = await f.as.fns.wireframer.open({ file: f.file });
    const version = async () => Number((await ctx.fns.procs.db.select({ sql: "SELECT version FROM canvas_items WHERE id = ?", params: [opened.id] }))[0].version);
    const frame = async () => await (await ctx.fns.canvas.htmlFrame({ agentId: f.agent.id, itemId: opened.id })).text();
    expect(await frame()).toContain("--runs:1;");
    await Bun.sleep(250);   // the file-system watchers are listening
    const seen = await version();
    writeFileSync(join(kit, "src", "tokens.css"), ":root{--ink:#333333}");
    expect(await until(version, v => v > seen)).toBeGreaterThan(seen);
    expect(await frame()).toContain("--runs:2;");
    expect(runs()).toBe(2);
}, 60_000);
