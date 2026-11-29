// agent.goalBadgeDraw draws the goal button of the message box from a literal goal, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const seen = (html: string) => ({ label: /title="([^"]*)"/.exec(html)?.[1], status: /data-status="([\w-]+)"/.exec(html)?.[1], tone: /data-tone="(\w+)"/.exec(html)?.[1] ?? "grey" });

test("without a goal the target icon is grey and invites to set one", async () => {
    const ctx = await mkDrawCtx();
    for (const statement of [undefined, "", "   "]) {
        const html: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", statement, enabled: true });
        expect(seen(html)).toEqual({ label: "No goal — click to set one", status: "none", tone: "grey" });
        expect(html).toContain("ph-target");
        expect(html).toContain('hx-popup="agent.goalPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    }
});

test("only an active goal is drawn in colour; an off goal says why it is off", async () => {
    const ctx = await mkDrawCtx();
    const draw = (goal: Record<string, unknown>) => seen(ctx.fns.agent.goalBadgeDraw({ agentId: "a1", statement: "Ship v2", ...goal }));
    expect(draw({ enabled: true, status: "active" })).toEqual({ label: "Goal active: Ship v2 — click to edit", status: "active", tone: "info" });
    expect(draw({ enabled: false, status: "active" })).toEqual({ label: "Goal paused: Ship v2 — click to edit", status: "paused", tone: "grey" });
    expect(draw({ enabled: false })).toEqual({ label: "Goal paused: Ship v2 — click to edit", status: "paused", tone: "grey" });
    expect(draw({ enabled: false, status: "achieved" })).toEqual({ label: "Goal reached: Ship v2 — click to edit", status: "reached", tone: "grey" });
    // The checker's own verdict is shown in words, and as one token in the marker.
    expect(draw({ enabled: false, status: "budget_exhausted" })).toEqual({ label: "Goal budget exhausted: Ship v2 — click to edit", status: "budget-exhausted", tone: "grey" });
});

test("a long goal is cut in the tooltip and its text is escaped; the button is never drawn pressed", async () => {
    const ctx = await mkDrawCtx();
    const long = "g".repeat(300);
    const html: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", statement: long, enabled: true });
    expect(seen(html).label).toBe(`Goal active: ${long.slice(0, 139)}… — click to edit`);
    expect(html).not.toContain("aria-pressed");
    const odd: string = ctx.fns.agent.goalBadgeDraw({ agentId: "a1", statement: "  <i>done</i>  " });
    expect(odd).toContain("Goal paused: &lt;i&gt;done&lt;/i&gt; — click to edit");
});
