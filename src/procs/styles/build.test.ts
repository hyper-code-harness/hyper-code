import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import build from "./build";

const framework = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");

// A ctx with just what build reads; the app name keys the output folder, so a
// unique one keeps this test's files apart from the running server's.
async function setup() {
    const dir = await mkdtemp(join(tmpdir(), "styles-build-"));
    const app = `styles-test-${crypto.randomUUID()}`;
    const warnings: string[] = [];
    const ctx: any = {
        state: { procs: { styles: [] } },
        fns: { procs: {
            project: { projectRoot: () => `/nonexistent/${app}` },
            modules: { discover: async () => [{ dir }] },
            log: { warn: (o: any) => warnings.push(String(o.msg)), debug: () => {} },
        } },
    };
    const cleanup = async () => {
        await rm(dir, { recursive: true, force: true });
        await rm(join(framework, ".runtime-tw", app), { recursive: true, force: true });
    };
    return { dir, ctx, warnings, cleanup };
}

test("styles.build runs Tailwind on this bun, not on a node or bunx from PATH", async () => {
    const { dir, cleanup } = await setup();
    const bin = join(dir, "bin");
    try {
        await Bun.write(join(bin, "node"), "#!/bin/sh\necho broken-node >&2; exit 7\n");
        await Bun.write(join(bin, "bunx"), "#!/bin/sh\necho broken-bunx >&2; exit 7\n");
        await chmod(join(bin, "node"), 0o755); await chmod(join(bin, "bunx"), 0o755);
        const abs = join(dir, "app.css");
        await writeFile(join(dir, "page.html"), `<div class="flex-col-reverse"></div>`);
        await writeFile(abs, `.marker-rule { color: red; }`);
        // A child process: PATH is read when a process starts, so the broken
        // node/bunx must be first on PATH for the whole server-like process.
        const script = `
            import build from ${JSON.stringify(join(framework, "src/procs/styles/build.ts"))};
            const app = "styles-test-" + crypto.randomUUID();
            const ctx = { state: { procs: { styles: [] } }, fns: { procs: {
                project: { projectRoot: () => "/nonexistent/" + app },
                modules: { discover: async () => [{ dir: ${JSON.stringify(dir)} }] },
                log: { warn: () => {} } } } };
            try { const out = await build(ctx, null, { abs: ${JSON.stringify(abs)}, key: "probe" }); console.log(await Bun.file(out).text()); }
            finally { (await import("node:fs/promises")).rm(${JSON.stringify(join(framework, ".runtime-tw"))} + "/" + app, { recursive: true, force: true }); }`;
        await Bun.write(join(dir, "run.ts"), script);
        const proc = Bun.spawn([process.execPath, join(dir, "run.ts")], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, stdout: "pipe", stderr: "pipe" });
        const [css, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        expect(err).not.toContain("broken-");
        expect(code).toBe(0);
        expect(css).toContain("flex-col-reverse");
        expect(css).toContain("marker-rule");
    } finally {
        await cleanup();
    }
}, 60_000);

test("scratch folders inside a scanned root (tmp, _runtime, .hyper/results) are not read for classes", async () => {
    const { dir, ctx, cleanup } = await setup();
    try {
        // As in a repo: src/ and .hyper/ are separate scanned roots.
        const src = join(dir, "src"), hyper = join(dir, ".hyper");
        ctx.fns.procs.modules.discover = async () => [{ dir: src }, { dir: hyper }];
        await Bun.write(join(src, "page.html"), `<div class="mt-[101px]"></div>`);
        await Bun.write(join(src, "tmp", "dump.html"), `<div class="mt-[202px]"></div>`);
        await Bun.write(join(hyper, "tmp", "a1", "dump.html"), `<div class="mt-[212px]"></div>`);
        await Bun.write(join(src, "_runtime", "x.html"), `<div class="mt-[303px]"></div>`);
        await Bun.write(join(hyper, "results", "r.json"), `"mt-[404px]"`);
        await Bun.write(join(hyper, "skill", "view.ts"), `const c = "mt-[505px]";`);
        const abs = join(dir, "app.css");
        await writeFile(abs, `.marker-rule { color: red; }`);
        const css = await Bun.file(await build(ctx, null, { abs, key: "probe" })).text();
        expect(css).toContain("101px");
        expect(css).toContain("505px");
        for (const px of ["202px", "212px", "303px", "404px"]) expect(css).not.toContain(px);
    } finally {
        await cleanup();
    }
}, 60_000);

test("a failed rebuild serves the last good stylesheet; with none it throws", async () => {
    const { dir, ctx, warnings, cleanup } = await setup();
    try {
        const abs = join(dir, "app.css");
        await writeFile(abs, `.good-rule { color: red; }`);
        const out = await build(ctx, null, { abs, key: "probe" });
        await writeFile(abs, `.bad { @apply no-such-utility-xyz; }`);
        expect(await build(ctx, null, { abs, key: "probe", force: true })).toBe(out);
        expect(await Bun.file(out).text()).toContain("good-rule");
        expect(warnings.join("\n")).toContain("last good stylesheet");

        await expect(build(ctx, null, { abs, key: "never-built", force: true })).rejects.toThrow("tailwind build failed");
    } finally {
        await cleanup();
    }
}, 60_000);

test("after a restart the previous run's sheet is served at once and one rebuild follows; a failing rebuild keeps it", async () => {
    const { dir, ctx, warnings, cleanup } = await setup();
    try {
        const abs = join(dir, "app.css");
        await writeFile(abs, `.good-rule { color: red; }`);
        const out = await build(ctx, null, { abs, key: "probe" });
        // A new process: same app and files on disk, nothing built in this run.
        const rebuilds: Promise<string>[] = [];
        const restarted: any = { ...ctx, state: { procs: { styles: [{ key: "probe" }] } } };
        restarted.fns = { procs: { ...ctx.fns.procs, styles: { rebuild: async () => { rebuilds.push(build(restarted, null, { abs, key: "probe", force: true })); } } } };
        await writeFile(abs, `.bad { @apply no-such-utility-xyz; }`);
        // Served without running Tailwind, and marked built so the next request does not build either.
        expect(await build(restarted, null, { abs, key: "probe" })).toBe(out);
        expect(restarted.state.procs.styles[0].built).toBe(out);
        expect(await build(restarted, null, { abs, key: "probe" })).toBe(out);
        await Bun.sleep(0);
        expect(rebuilds.length).toBe(1);
        // The rebuild fails on the broken source: the last good sheet stays.
        expect(await rebuilds[0]).toBe(out);
        expect(await Bun.file(out).text()).toContain("good-rule");
        expect(warnings.join("\n")).toContain("last good stylesheet");
    } finally {
        await cleanup();
    }
}, 60_000);

test("a rebuild skips Tailwind while nothing the sheet needs changed, and runs it for a new class, a .css or a module set change", async () => {
    const { dir, ctx, cleanup } = await setup();
    try {
        const src = join(dir, "src"), other = join(dir, "plugin");
        ctx.fns.procs.modules.discover = async () => [{ dir: src }];
        ctx.state.procs.styles = [{ key: "probe" }];
        await Bun.write(join(src, "page.ts"), `const c = "mt-[101px] flex";`);
        const abs = join(src, "app.css");
        await writeFile(abs, `.marker-rule { color: red; }`);
        const out = await build(ctx, null, { abs, key: "probe" });
        const runs = () => ctx.state.procs.stylesCounters.tailwind as number;
        const rebuild = () => build(ctx, null, { abs, key: "probe", force: true, ifStale: true });
        expect(runs()).toBe(1);

        // An ordinary code edit: classes the sheet already has, plain words, a new file without classes.
        await Bun.sleep(5);
        await Bun.write(join(src, "page.ts"), `const c = "mt-[101px] flex"; const note = "nothing new here";`);
        await Bun.write(join(src, "util.ts"), `export const answer = 42;`);
        expect(await rebuild()).toBe(out);
        expect(runs()).toBe(1);
        expect(ctx.state.procs.stylesCounters.skipped).toBe(1);

        // A class the sheet lacks.
        await Bun.write(join(src, "util.ts"), `export const c = "mt-[202px]";`);
        await rebuild();
        expect(runs()).toBe(2);
        expect(await Bun.file(out).text()).toContain("202px");
        await rebuild();
        expect(runs()).toBe(2);

        // The style file itself, and any other stylesheet in the scan.
        await Bun.sleep(5);
        await writeFile(abs, `.marker-rule { color: blue; }`);
        await rebuild();
        expect(runs()).toBe(3);
        await Bun.write(join(src, "extra.css"), `.x { color: red; }`);
        await rebuild();
        expect(runs()).toBe(4);

        // A mounted module brings a new scan root.
        await Bun.write(join(other, "view.ts"), `const c = "mt-[303px]";`);
        ctx.fns.procs.modules.discover = async () => [{ dir: src }, { dir: other }];
        await rebuild();
        expect(runs()).toBe(5);
        expect(await Bun.file(out).text()).toContain("303px");

        // Forced without ifStale still always runs Tailwind.
        await build(ctx, null, { abs, key: "probe", force: true });
        expect(runs()).toBe(6);
    } finally {
        await cleanup();
    }
}, 60_000);

test("styles.rebuild runs Tailwind only for stale sheets, tells tabs only when one changed, and full forces all", async () => {
    const { dir, ctx, cleanup } = await setup();
    try {
        const rebuild = (await import("./rebuild")).default;
        const events: any[] = [];
        ctx.fns.procs.events = { emit: (o: any) => events.push(o.event) };
        ctx.fns.procs.styles = { build: (o: any) => build(ctx, null, o) };
        const a = join(dir, "a.css"), b = join(dir, "b.css");
        await writeFile(a, `.a-rule { color: red; }`);
        await writeFile(b, `.b-rule { color: red; }`);
        await Bun.write(join(dir, "page.ts"), `const c = "mt-[11px]";`);
        ctx.state.procs.styles = [{ key: "a", abs: a }, { key: "b", abs: b }];
        await rebuild(ctx, null, {});
        const runs = () => ctx.state.procs.stylesCounters.tailwind as number;
        expect(runs()).toBe(2);
        expect(events.length).toBe(1);
        await Bun.write(join(dir, "page.ts"), `const c = "mt-[11px]"; // edited`);
        await rebuild(ctx, null, {});
        expect(runs()).toBe(2);
        expect(events.length).toBe(1);
        await rebuild(ctx, null, { full: true });
        expect(runs()).toBe(4);
        expect(events.length).toBe(2);
    } finally {
        await cleanup();
    }
}, 60_000);
