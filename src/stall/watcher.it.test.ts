import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkTestCtx } from "../_testCtx.entry";
import start from "./$start";
import stop from "./$stop";

let c: any;
afterEach(async () => { if (c) await stop(c, null, {}); c = null; });

// The watcher runs in its own thread, so it writes stall.started WHILE the main thread is still stuck,
// names what the slots say is running, and stall.ended carries the full duration.
test("a main thread blocked by a synchronous call is recorded while it is still blocked", async () => {
    c = await mkTestCtx({ env: { STALL_THRESHOLD_MS: "300" } });
    const dir = mkdtempSync(`${tmpdir()}/stall-it-`);
    c.state.registry.procs.project.runtimeDir = () => dir;
    await start(c, null, {});
    const file = c.state.stall.file;
    await Bun.sleep(300);
    const token = c.fns.stall.mark({ kind: "tool", label: "eval", agentId: "ab", runId: "run-7", codeHash: "beef" });
    const blockedAt = Date.now();
    let seenWhileBlocked = "";
    // A CPU loop that also peeks at the file the Worker writes: proof it is written during the stall.
    while (Date.now() - blockedAt < 1500) {
        if (!seenWhileBlocked && Date.now() - blockedAt > 900) {
            try { seenWhileBlocked = require("node:fs").readFileSync(file, "utf8"); } catch {}
        }
    }
    c.fns.stall.done({ token });
    await Bun.sleep(600);
    expect(seenWhileBlocked).toContain('"stall.started"');
    const records = await c.fns.stall.list({});
    const startedRec = records.find((r: any) => r.type === "stall.started");
    const ended = records.find((r: any) => r.type === "stall.ended");
    expect(startedRec.suspects).toEqual([expect.objectContaining({ kind: "tool", label: "eval", agentId: "ab", runId: "run-7", codeHash: "beef" })]);
    expect(ended.durationMs).toBeGreaterThanOrEqual(1300);
    expect(ended.since).toBe(startedRec.since);
    // The main thread got the records too once it was free.
    expect(c.fns.stall.current({}).recent.map((r: any) => r.type)).toEqual(["stall.started", "stall.ended"]);
    expect(c.fns.stall.lag({}).maxMs).toBeGreaterThanOrEqual(1000);
});
