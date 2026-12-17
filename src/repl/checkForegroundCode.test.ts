import { describe, expect, test } from "bun:test";
import checkForegroundCode from "./checkForegroundCode";
import replEval from "./eval";

const check = (code: string) => checkForegroundCode({} as any, null, { code });

describe("repl.checkForegroundCode", () => {
    test("blocks Bun.spawnSync and Bun.sleepSync", () => {
        expect(check(`Bun.spawnSync(["ls"])`).ok).toBe(false);
        expect(check(`Bun.spawnSync(["ls"])`).blocked).toContain("Bun.spawnSync");
        expect(check(`Bun.sleepSync(5000)`).ok).toBe(false);
        expect(check(`Bun.sleepSync(5000)`).blocked).toContain("Bun.sleepSync");
    });

    test("blocks child_process sync APIs via property, bracket, destructuring, and direct call", () => {
        expect(check(`const cp = await import("node:child_process"); cp.execSync("ls")`).ok).toBe(false);
        expect(check(`const cp = await import("node:child_process"); cp.execFileSync("ls")`).ok).toBe(false);
        expect(check(`const cp = await import("node:child_process"); cp.spawnSync("ls")`).ok).toBe(false);
        expect(check(`const cp = await import("node:child_process"); cp["execSync"]("ls")`).ok).toBe(false);
        expect(check(`const { execSync } = await import("node:child_process"); execSync("ls")`).ok).toBe(false);
        expect(check(`const { execSync: sh } = await import("node:child_process"); sh("ls")`).ok).toBe(false);
        expect(check(`const run = Bun["spawnSync"]; run(["ls"])`).ok).toBe(false);
        expect(check(`execSync("ls")`).ok).toBe(false);
    });

    test("blocks Atomics.wait", () => {
        expect(check(`Atomics.wait(arr, 0, 0)`).ok).toBe(false);
        expect(check(`Atomics["wait"](arr, 0, 0)`).ok).toBe(false);
        expect(check(`const { wait } = Atomics; wait(arr, 0, 0)`).ok).toBe(false);
    });

    test("allows async alternatives", () => {
        expect(check(`const p = Bun.spawn(["ls"]); await new Response(p.stdout).text()`).ok).toBe(true);
        expect(check(`await Bun.$\`ls\`.text()`).ok).toBe(true);
        expect(check(`await Bun.sleep(100)`).ok).toBe(true);
        expect(check(`const { exec } = await import("node:child_process"); exec("ls")`).ok).toBe(true);
        expect(check(`await ctx.fns.tools.bash({ command: "ls" })`).ok).toBe(true);
    });

    test("does not false-positive on strings, comments, object keys, or type annotations", () => {
        expect(check(`await ctx.fns.files.grep({ pattern: "execSync|Bun.spawnSync" })`).ok).toBe(true);
        expect(check(`// never call execSync or Bun.spawnSync here\nconst x = 1; x`).ok).toBe(true);
        expect(check(`const note = \`avoid \${"spawnSync"} and Atomics.wait\`; note`).ok).toBe(true);
        expect(check(`const cfg = { execSync: false, spawnSync: false }; cfg`).ok).toBe(true);
        expect(check(`type T = { execSync: () => void }; const x: number = 1; x`).ok).toBe(true);
        expect(check(`const { wait } = obj; wait()`).ok).toBe(true);
    });

    test("repl.eval rejects forbidden sync calls before invoking procs.repl.eval", async () => {
        let called = false;
        const fakeCtx: any = {
            fns: {
                repl: {
                    checkForegroundCode: (o: { code: string }) => checkForegroundCode(fakeCtx, null, o),
                },
                procs: {
                    repl: {
                        eval: async () => { called = true; return { output: "", return: undefined }; },
                    },
                },
            },
        };
        await expect(
            replEval(fakeCtx, null, { code: `const { execSync } = await import("node:child_process"); execSync("grep -rn foo /")` }),
        ).rejects.toThrow(/forbidden in foreground eval/);
        expect(called).toBe(false);
    });
});
