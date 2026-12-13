// jobs.popupDraw places a model written by hand, with no database (docs/draw-functions.md). What it says is
// jobs.popup's, checked in popup.test.ts.
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the list is a row per job — a running one with a clock and Kill, a finished one with its exit code and time; a row opens its job", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.jobs.popupDraw({ agentId: "a1", title: "Background jobs · 1 running", notice: "Stopped <j>.", rows: [
        { id: "j1", command: "make <all>", running: true, since: 1_700_000_000_000, output: "step & 2", tip: "step & 2" },
        { id: "j2", command: "exit 4", running: false, exit: "4", time: "12s", output: "boom", tip: "" },
    ] });
    for (const part of [
        'data-popup-title="Background jobs · 1 running"', "Stopped &lt;j&gt;.", "make &lt;all&gt;", 'title="step &amp; 2">step &amp; 2<', 'data-since="1700000000000"',
        "&quot;id&quot;:&quot;j2&quot;", "&quot;stop&quot;:&quot;j1&quot;", "<tr data-done><td>4</td>", ">12s<",
    ]) expect(html).toContain(part);
    // Only the running job can be killed.
    expect(html.match(/data-action="stop"/g)?.length).toBe(1);
    expect(ctx.fns.jobs.popupDraw({ agentId: "a1", title: "Background jobs", rows: [] })).toContain("Nothing ran in the background in this chat.");
});

test("one job is its badge, time, host and log, with Stop while it runs; a problem is said instead of everything", async () => {
    const ctx = await mkDrawCtx();
    const job = { id: "j1", command: "make <all>", status: { text: "exit 4", tone: "danger" as const }, running: false, time: "12s", host: "gpu<1>", cut: "Last 195 KB of 500 KB.", log: "a <b>\nc" };
    const html: string = ctx.fns.jobs.popupDraw({ agentId: "a1", title: "Job j1", job });
    for (const part of ['data-popup-title="Job j1"', 'data-tone="danger">exit 4<', "12s · on gpu&lt;1&gt;", "make &lt;all&gt;", "Last 195 KB of 500 KB.", ">a &lt;b&gt;\nc</pre>", ">All jobs<", ">Refresh<"]) expect(html).toContain(part);
    expect(html).not.toContain('data-action="stop"');
    expect(ctx.fns.jobs.popupDraw({ agentId: "a1", title: "Job j1", job: { ...job, running: true, time: undefined, since: 5 } })).toContain('data-action="stop"');
    expect(ctx.fns.jobs.popupDraw({ agentId: "a1", title: "Background jobs", problem: "No job j<9> in this chat." })).toContain('<p class="text-sm text-error">No job j&lt;9&gt; in this chat.</p>');
});
