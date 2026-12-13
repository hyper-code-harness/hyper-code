// agent.effortPickerDraw and agent.planPopupDraw place a model written by hand, with no database
// (docs/draw-functions.md). What they say is their main functions', checked in effort.test.ts and planBadge.test.ts.
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

test("the effort picker lists the model's levels in order, marks the current one and posts a level to the agent's effort route", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.effortPickerDraw({ agentId: "a/1", model: "x:<model>", note: "Requested <max>", levels: [
        { effort: "low", label: "Low", detail: "Fast", icon: "leaf", current: false },
        { effort: "high", label: "High & mighty", detail: "Hard work", icon: "brain", current: true },
    ] });
    for (const part of ['data-popup-kind="effort-picker"', "x:&lt;model&gt;", "Requested &lt;max&gt;", "High &amp; mighty", "Hard work", "ph-brain", 'hx-post="/agent/a%2F1/effort"', "&quot;effort&quot;:&quot;low&quot;"]) expect(html).toContain(part);
    expect(html.indexOf(">Low<")).toBeLessThan(html.indexOf("High &amp; mighty"));
    // Exactly one row is the current one.
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    expect(ctx.fns.agent.effortPickerDraw({ agentId: "a1", model: "m", levels: [] })).not.toContain("w-note");
});

test("the plan popup is its title over the to-do list (w.todo of the model), or the words said instead of the list", async () => {
    const ctx = await mkDrawCtx();
    const todo = { rpc: { method: "agent.planPopup", params: { agentId: "a1" } }, state: "working" as const, summary: "0 of 1 done", items: [{ id: "t", title: "Build it", status: "active" as const }] };
    const html: string = ctx.fns.agent.planPopupDraw({ title: "Release <1>", todo });
    expect(html).toContain('data-popup-title="Release &lt;1&gt;"');
    expect(html).toContain(ctx.fns.w.todo(todo));
    const refused: string = ctx.fns.agent.planPopupDraw({ title: "Plan", problem: "Not <your> chat" });
    expect(refused).toContain("Not &lt;your&gt; chat");
    expect(refused).not.toContain("w-todo");
});
