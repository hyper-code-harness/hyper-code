// Compile one `$style_<name>.css` with Tailwind into a cached file and return
// its path. The input carries theme tokens and rules; this wraps it with the
// framework import, the typography module and an `@source` per scan root — so the
// same file compiles whether it lives in the workspace or in a project under
// WORKDIR, and it is scanned against every class the whole workspace can render.
//
// Both the wrapper and the output live inside this repo (next to node_modules),
// because the Tailwind CLI resolves `tailwindcss` from the input file's
// directory — a style file under WORKDIR could not resolve it on its own. It is
// compiled once per run and cached for the rest of it; `styles.rebuild` forces
// another after a hot reload.
//
// A failed build keeps the site styled: the last good sheet is served and the
// failure is logged, instead of a 500 that leaves every page unstyled.
import { mkdir, realpath, rename, stat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

// The Tailwind CLI entry inside the framework's own node_modules, run by the
// SAME bun binary that runs this server (process.execPath). Neither `bunx` nor
// `node` is looked up on PATH: a Homebrew `bunx` ignored `--bun` and started a
// Homebrew node whose libllhttp had been upgraded under it — every *.css
// answered 500 after a restart.
async function tailwindCli(framework: string): Promise<string> {
    const pkgPath = Bun.resolveSync("@tailwindcss/cli/package.json", framework);
    const pkg = await Bun.file(pkgPath).json();
    const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.tailwindcss;
    if (!bin) throw new Error(`@tailwindcss/cli at ${pkgPath} declares no tailwindcss bin`);
    return join(dirname(pkgPath), bin);
}

async function compile(ctx: Context, opts: {
    /** Absolute path of the `$style_<name>.css` source file to compile. */
    abs: string;
    /** Stable file-safe identifier of the stylesheet, used for the cached input and output file names. */
    key: string;
    /** Rebuild even when this process already compiled the stylesheet. @default false */
    force?: boolean;
    /** With force: skip Tailwind when nothing the sheet depends on changed since this process compiled it. @default false */
    ifStale?: boolean;
}): Promise<string> {
    const repo = ctx.fns.procs.project.projectRoot({});
    // What this run already compiled. Not a file check: the sheet is generated
    // from every class in the tree, so one left over from an earlier run is only
    // right by accident — and being right by accident is how a workspace served
    // a stylesheet with no `flex-col-reverse` in it and laid a conversation out
    // sideways. Once per process, and `styles.rebuild` asks for another.
    const record = (ctx.state.procs.styles ?? []).find((s: any) => s.key === opts.key);
    const modules = await ctx.fns.procs.modules.discover({});
    // Scratch and runtime folders inside a scanned root are never UI: the project scanner skips them too
    // (procs/project/scan). Left in, Tailwind read every agent dump in .hyper/tmp — 105k files, 14 s and
    // 2 GB per sheet instead of 0.9 s and 170 MB, with the same css out.
    // A root reached through a symlink (/var → /private/var, a linked plugin) is excluded under both names:
    // Tailwind matches the exclusion against the path it actually walked.
    const dirs = [...new Set(modules.map((r: any) => String(r.dir)))];
    const real = await Promise.all(dirs.map(dir => realpath(dir).catch(() => dir)));
    const skip = (dir: string, i: number) => [...new Set([dir, real[i]!])].flatMap(d => ["tmp", "_runtime", ...(dir.endsWith("/.hyper") ? ["results", "memory"] : [])].map(s => `@source not ${JSON.stringify(`${d}/${s}`)};`));
    const sources = dirs.flatMap((dir, i) => [`@source ${JSON.stringify(dir)};`, ...skip(dir, i)]).join("\n");

    // Tailwind resolves `@import "tailwindcss"` from the INPUT FILE's directory
    // upward — not from the process's cwd — so the generated input lives inside
    // the framework's own package, where the dependency is. Keyed by the app, so
    // two apps built by one framework never share a file.
    const framework = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
    const dir = `${framework}/.runtime-tw/${repo.split("/").pop()}`;
    await mkdir(dir, { recursive: true });
    const input = `${dir}/${opts.key}.in.css`;
    const output = `${dir}/${opts.key}.css`;
    // `@plugin`, not `@module`: the latter is not a Tailwind directive, so it
    // compiled to nothing and every `prose` class in the tree — the chat's
    // markdown, the file browser's — had no rules behind it.
    // Tailwind and Typography provide utilities and prose styling. Application
    // components and light/dark tokens live in $style_app.css so the project has
    // no external component-theme runtime or generated component layer.
    const wrapper = `@import "tailwindcss" source(none);\n@plugin "@tailwindcss/typography";\n${sources}\n@import ${JSON.stringify(opts.abs)};\n`;
    if (!opts.force && record?.built === output && await Bun.file(output).exists()) return output;
    // hyper-code2: a hot reload asks for every sheet again, and each Tailwind run scans the whole
    // workspace (4-6 s, 200 MB, several cores) — 18 sheets after one plugins.reload. A sheet stays when
    // this process built it from the same module set and no file changed since, except files whose
    // classes it already has: a new class, a changed .css or an unreadable check rebuilds as before.
    let scan: Scan | null = null;
    if (opts.force && opts.ifStale && record?.built === output) {
        try {
            const check = await freshness(ctx, opts, framework, wrapper, sources, output);
            scan = check.scan;
            if (check.fresh) { counters(ctx).skipped++; return output; }
            ctx.fns.procs.log.debug({ event: "styles.stale", msg: `${opts.key}: ${check.reason}` });
        } catch (error: any) {
            ctx.fns.procs.log.debug({ event: "styles.stale", msg: `${opts.key}: check failed, rebuilding: ${String(error?.message ?? error)}` });
        }
    }
    // hyper-code2: right after a restart nothing is built yet, and the first page asked for all eleven
    // sheets at once — eleven Tailwinds scanning the whole workspace in parallel, pages unstyled until
    // the last one finished. The sheet from the previous run is served at once instead, and ONE rebuild
    // of every sheet, one after another, follows in the background; its `styles` event makes open tabs
    // re-fetch, so a class added since the last run lands a moment later rather than never.
    if (!opts.force && record && !record.built && await Bun.file(output).exists()) {
        record.built = output;
        const procs = ctx.state.procs as any;
        if (!procs.stylesBootRebuild) {
            procs.stylesBootRebuild = true;
            queueMicrotask(() => { ctx.fns.procs.styles.rebuild({}).catch(() => undefined); });
        }
        return output;
    }
    await Bun.write(input, wrapper);
    // What this build reads, taken before Tailwind runs: a file saved during the build counts as changed next time.
    const snapshot = await (async () => {
        try { return { wrapper, abs: await signature(opts.abs), files: (scan ?? await scanFiles(ctx, framework, sources, true)).files }; }
        catch { return null; }
    })();
    counters(ctx).tailwind++;

    // Tailwind resolves `@import "tailwindcss"` from the input file's directory
    // upward, so the build runs where the dependency actually is — the framework's
    // own package. (An app that installs procs has it hoisted above both, and an
    // app whose node_modules is elsewhere would otherwise fail with "can't
    // resolve tailwindcss" and no stylesheet at all.)
    // Running on bun (not a node from PATH) also means the native lightningcss
    // it loads is the one bun installed, for bun's own architecture.
    // The CLI writes to a temp file renamed over the output only on success, so
    // a broken build never replaces the last good sheet.
    const temp = `${output}.${process.pid}.tmp`;
    let failure = "";
    try {
        const proc = Bun.spawn([process.execPath, await tailwindCli(framework), "-i", input, "-o", temp, "--minify"], { cwd: framework, stdout: "pipe", stderr: "pipe", env: { ...process.env, BUN_BE_BUN: "1" } });
        const err = await new Response(proc.stderr).text();
        if (await proc.exited !== 0 || !(await Bun.file(temp).exists())) failure = err.trim() || "no output written";
        else await rename(temp, output);
    } catch (error: any) {
        failure = String(error?.message ?? error);
    }
    if (failure) {
        await Bun.file(temp).delete().catch(() => undefined);
        const message = `tailwind build failed for ${opts.abs}:\n${failure}`;
        // Nothing to fall back to — the stylesheet has never been built here.
        if (!(await Bun.file(output).exists())) throw new Error(message);
        // A sheet from this run or, right after a restart, from the previous
        // one: slightly stale styling beats a 500 that leaves every page bare.
        // Marked built so each request does not respawn a failing build; the
        // next `styles.rebuild` (any source change) tries again.
        const stale = record?.built === output ? "" : " (left from an earlier run)";
        ctx.fns.procs.log.warn({ event: "styles.build", msg: `${message}\nserving the last good stylesheet${stale} ${output}` });
        if (record) record.built = output;
        delete snapshots(ctx)[opts.key];
        return output;
    }
    if (record) record.built = output;
    if (snapshot) snapshots(ctx)[opts.key] = snapshot; else delete snapshots(ctx)[opts.key];
    return output;
}

type Scan = { files: Map<string, string> };
type Snapshot = { wrapper: string; abs: string; files: Map<string, string> };

const snapshots = (ctx: Context) => ((ctx.state.procs as any).stylesSnapshots ??= {}) as Record<string, Snapshot>;
/** How many sheets ran Tailwind and how many a rebuild left as they were, for tests and diagnostics. */
const counters = (ctx: Context) => ((ctx.state.procs as any).stylesCounters ??= { tailwind: 0, skipped: 0 }) as { tailwind: number; skipped: number };

async function signature(path: string): Promise<string> {
    const s = await stat(path);
    return `${s.mtimeMs}:${s.size}`;
}

// Tailwind's own scanner, from the CLI the build runs, so the file list is exactly what a build reads
// (.gitignore and the @source exclusions included).
async function tailwindLib(framework: string, name: "@tailwindcss/oxide" | "@tailwindcss/node"): Promise<any> {
    const cli = dirname(Bun.resolveSync("@tailwindcss/cli/package.json", framework));
    return await import(Bun.resolveSync(name, cli));
}

// One walk serves every sheet of one rebuild pass (styles.rebuild numbers them): they share the sources.
async function scanFiles(ctx: Context, framework: string, sources: string, fresh = false): Promise<Scan> {
    const pass = (ctx.state.procs as any).stylesRebuild?.pass as number | undefined;
    const memo = (ctx.state.procs as any).stylesScan as { sources: string; pass: number | undefined; scan: Scan } | undefined;
    if (!fresh && pass !== undefined && memo && memo.sources === sources && memo.pass === pass) return memo.scan;
    const { Scanner } = await tailwindLib(framework, "@tailwindcss/oxide");
    const roots = [...sources.matchAll(/^@source (not )?("[^\n]*");$/gm)].map(m => ({ base: JSON.parse(m[2]!), pattern: "**/*", negated: !!m[1] }));
    const list: string[] = new Scanner({ sources: roots }).files;
    const files = new Map<string, string>();
    await Promise.all(list.map(async f => { try { files.set(f, await signature(f)); } catch { /* removed meanwhile: adds no class */ } }));
    const scan = { files };
    (ctx.state.procs as any).stylesScan = { sources, pass, scan };
    return scan;
}

// Fresh = built here from this wrapper, the style file and every .css unchanged, and every valid class in
// the changed files already has its rule in the built sheet. Removed files only leave unused rules behind.
async function freshness(ctx: Context, opts: { abs: string; key: string }, framework: string, wrapper: string, sources: string, output: string): Promise<{ fresh: boolean; reason: string; scan: Scan | null }> {
    const before = snapshots(ctx)[opts.key];
    if (!before) return { fresh: false, reason: "no snapshot of the last build", scan: null };
    if (before.wrapper !== wrapper) return { fresh: false, reason: "module set changed", scan: null };
    if (before.abs !== await signature(opts.abs)) return { fresh: false, reason: "style file changed", scan: null };
    const scan = await scanFiles(ctx, framework, sources);
    const changed = [...scan.files].filter(([f, sig]) => before.files.get(f) !== sig).map(([f]) => f);
    if (!changed.length) return { fresh: true, reason: "", scan };
    const css = changed.find(f => f.endsWith(".css"));
    if (css) return { fresh: false, reason: `stylesheet changed: ${css}`, scan };
    const { Scanner } = await tailwindLib(framework, "@tailwindcss/oxide");
    const contents = await Promise.all(changed.map(async f => ({ content: await Bun.file(f).text(), extension: extname(f).slice(1) || "txt" })));
    const candidates: string[] = new Scanner({}).scanFiles(contents);
    if (!candidates.length) return { fresh: true, reason: "", scan };
    const rules: (string | null)[] = (await designSystem(ctx, opts, framework, wrapper)).candidatesToCss(candidates);
    const built = await Bun.file(output).text();
    const unescape = (s: string) => s.replace(/\\(.)/g, "$1");
    for (const [i, candidate] of candidates.entries()) {
        const rule = rules[i];
        if (!rule) continue; // not a Tailwind class: ordinary words, identifiers
        const token = [...rule.matchAll(/\.((?:\\.|[\w-])+)/g)].map(m => m[1]!).find(t => unescape(t) === candidate);
        if (!token || !built.includes(`.${token}`)) return { fresh: false, reason: `new class ${candidate}`, scan };
    }
    return { fresh: true, reason: "", scan };
}

// The sheet's design system (theme, plugins, its own @utility rules) without scanning anything; kept
// until the wrapper or the style file changes.
async function designSystem(ctx: Context, opts: { abs: string; key: string }, framework: string, wrapper: string): Promise<any> {
    const cache = ((ctx.state.procs as any).stylesDesign ??= {}) as Record<string, { sig: string; ds: any }>;
    const sig = `${wrapper}\n${await signature(opts.abs)}`;
    if (cache[opts.key]?.sig === sig) return cache[opts.key]!.ds;
    const { __unstable__loadDesignSystem } = await tailwindLib(framework, "@tailwindcss/node");
    const ds = await __unstable__loadDesignSystem(wrapper.replace(/^@source .*$/gm, ""), { base: framework });
    cache[opts.key] = { sig, ds };
    return ds;
}

/**
 * Compiles one module stylesheet with Tailwind and returns the served CSS file path
 *
 * Wraps a `$style_<name>.css` input with the Tailwind import, the typography plugin and a source line per scanned module root, then runs the Tailwind CLI on the same bun binary as the server (never a node or bunx from PATH). Builds once per process unless forced; a failed build keeps serving the last good stylesheet (from this run or, after a restart, the previous one) and logs a warning; it throws only when no stylesheet was ever built.
 * @param opts.abs Absolute path of the `$style_<name>.css` source file to compile.
 * @param opts.key Stable file-safe identifier of the stylesheet, used for the cached input and output file names.
 * @param opts.force Rebuild even when this process already compiled the stylesheet. @default false
 * @param opts.ifStale With force: skip Tailwind when nothing the sheet depends on changed since this process compiled it (no new class, no changed .css, same module set). @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Absolute path of the `$style_<name>.css` source file to compile. */
    abs: string;
    /** Stable file-safe identifier of the stylesheet, used for the cached input and output file names. */
    key: string;
    /** Rebuild even when this process already compiled the stylesheet. @default false */
    force?: boolean;
    /** With force: skip Tailwind when nothing the sheet depends on changed since this process compiled it (no new class, no changed .css, same module set). @default false */
    ifStale?: boolean;
}): Promise<string> {
    // hyper-code2: builds of one stylesheet run one at a time. Every dev.sync forces a rebuild of
    // every sheet, and each build is a Tailwind process scanning the whole workspace: a burst of
    // saves started ~30 of them at once and took the machine to load 400. Queued behind the
    // running build, a forced call compiles once more after it; a plain request finds the fresh
    // sheet in the cache.
    const queue = ((ctx.state.procs as any).stylesBuilds ??= {}) as Record<string, Promise<string>>;
    const run = (queue[opts.key] ?? Promise.resolve("")).catch(() => "").then(() => compile(ctx, opts));
    queue[opts.key] = run;
    return run;
}
