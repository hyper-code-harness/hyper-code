// Runs one kind of tests. The kind is in the file name:
//
//   *.test.ts        fast         code, stubs, the test Postgres — run on every change
//   *.it.test.ts     integration  real processes: git, docker sshd, tsgo, duckdb, headless Chrome
//   *.live.test.ts   live         the real network and real accounts — only on demand
//
//   bun script/test.ts [fast|it|live|all] [bun test flags…] [paths…]
//   bun script/test.ts <kind> --list [paths…]     print the files, one per line, run nothing
//
// "all" = fast + it (never live). Paths default to src, plugins and script. The files are
// listed here and passed to bun explicitly, so bun never walks the tree itself.
// code.runTests (the Tests page) starts this same script.
//
// Per-test timeout: bun's 5 s is too tight for 16 parallel files on a busy machine —
// a test that needs 1.5 s alone (first testCtx: template db + module load) times out
// at load ~20 without anything being wrong. Default 20 s; TEST_TIMEOUT_MS or an
// explicit --timeout=<ms> overrides it.

import { Glob } from "bun";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

export const KINDS = ["fast", "it", "live", "all"] as const;
export type Kind = typeof KINDS[number];

const ROOT = resolve(import.meta.dir, "..");
export const DEFAULT_TIMEOUT_MS = 20_000;

export function timeoutFlag(flags: string[], env: Record<string, string | undefined> = process.env): string[] {
    if (flags.some(f => f === "--timeout" || f.startsWith("--timeout="))) return [];
    const ms = Number(env.TEST_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
    return [`--timeout=${ms}`];
}

export function kindOf(file: string): "fast" | "it" | "live" {
    return file.endsWith(".live.test.ts") ? "live" : file.endsWith(".it.test.ts") ? "it" : "fast";
}

export function testFiles(kind: Kind, paths: string[] = ["src", "plugins", "script"]): string[] {
    const want = (f: string) => kind === "all" ? kindOf(f) !== "live" : kindOf(f) === kind;
    const out: string[] = [];
    for (const p of paths) {
        const abs = resolve(ROOT, p);
        if (!existsSync(abs)) continue;
        if (statSync(abs).isFile()) { if (want(p)) out.push(p); continue; }
        for (const f of new Glob("**/*.test.{ts,tsx}").scanSync({ cwd: abs })) {
            if (f.split("/").some(seg => seg === "node_modules" || seg.startsWith("."))) continue;
            const rel = `${p.replace(/\/$/, "")}/${f}`;
            if (want(rel)) out.push(rel);
        }
    }
    return out.sort();
}

// Linked worktrees don't get the ignored .env. Never copy the instance environment,
// derive credentials from the live URL, or follow socket/host overrides from another tree.
export function localTestUrl(text: string): string | undefined {
    try {
        const env = parseEnv(text);
        if (!env.TEST_DATABASE_URL) return;
        const url = new URL(env.TEST_DATABASE_URL);
        if (!["postgres:", "postgresql:"].includes(url.protocol) || url.port !== "54399" ||
            !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.search || url.hash) return;
        if (env.DATABASE_URL && new URL(env.DATABASE_URL).port === url.port) return;
        return url.href;
    } catch { return undefined; } // Never include a malformed URL in diagnostics.
}

async function linkedTestUrl(): Promise<string | undefined> {
    if (!statSync(resolve(ROOT, ".git"), { throwIfNoEntry: false })?.isFile()) return;
    const git = await Bun.$`git rev-parse --path-format=absolute --git-common-dir`.cwd(ROOT).quiet().nothrow();
    if (git.exitCode) return;
    const common = git.text().trim();
    if (!common.endsWith("/.git")) return;
    const file = Bun.file(resolve(common, "..", ".env"));
    return await file.exists() ? localTestUrl(await file.text()) : undefined;
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const kind = (KINDS as readonly string[]).includes(args[0]!) ? args.shift() as Kind : "fast";
    const flags = args.filter(a => a.startsWith("-"));
    const paths = args.filter(a => !a.startsWith("-"));
    const files = testFiles(kind, paths.length ? paths : undefined);
    if (flags.includes("--list")) { if (files.length) console.log(files.join("\n")); process.exit(0); }
    if (!files.length) { console.error(`no ${kind} tests under ${paths.join(" ") || "src plugins script"}`); process.exit(0); }
    if (kind !== "live" && !process.env.TEST_DATABASE_URL && !process.env.DATABASE_URL) {
        const url = await linkedTestUrl();
        if (url) process.env.TEST_DATABASE_URL = url;
        else if (!paths.length) {
            console.error("Missing test database: set TEST_DATABASE_URL for this checkout, or configure local test Postgres on port 54399 in the main checkout's .env. No tests started.");
            process.exit(1);
        }
    }
    // A suite owns its browser, not the first worker that happens to run.
    // Leave explicitly provisioned test ports alone. Fast tests need no browser.
    // Fast tests get no browser; the others borrow the machine-wide test Chrome (test/chrome/headless.ts
    // sharedChrome) — started once, shared by every run, never stopped by a run.
    const { sharedChrome, hasTestChrome, NO_CHROME_URL } = await import("../test/chrome/headless");
    const external = Boolean(process.env.TEST_CHROME_PORT);
    const chrome = !external && kind !== "fast" && hasTestChrome() ? { url: await sharedChrome() } : null;
    try {
        const p = Bun.spawn({
            cmd: ["bun", "test", "--parallel=16", "--no-isolate", ...timeoutFlag(flags), ...flags, ...files.map(f => "./" + f)],
            cwd: ROOT, stdio: ["inherit", "inherit", "inherit"],
            env: { ...process.env, HYPER_TEST_CHROME_URL: external ? "" : chrome?.url ?? NO_CHROME_URL },
        });
        process.exitCode = await p.exited;
    } finally {
        // The shared browser outlives this run; its owner stops it when no run has used it for a while.
    }
}
