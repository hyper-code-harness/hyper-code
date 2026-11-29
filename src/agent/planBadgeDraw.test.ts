// agent.planBadgeDraw draws the plan element of the message box from literal tasks, with no database (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const pill = (html: string) => ({ count: />(\d+\/\d+)<\/button>/.exec(html)?.[1], tone: /class="w-badge" data-tone="(\w+)"/.exec(html)?.[1], status: /data-status="([\w-]+)"/.exec(html)?.[1], title: /title="([^"]*)"/.exec(html)?.[1] });

test("without tasks the plan is a quiet list icon that opens the plan popup", async () => {
    const ctx = await mkDrawCtx();
    for (const tasks of [undefined, []]) {
        const html: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", title: "Release", tasks });
        expect(html).toContain('class="w-icon-button"');
        expect(html).toContain("ph-list-checks");
        expect(html).toContain('title="No plan — click to add tasks"');
        expect(html).toContain('data-status="none"');
        expect(html).toContain('hx-popup="agent.planPopup" hx-popup-params="{&quot;agentId&quot;:&quot;a1&quot;}"');
    }
});

test("with tasks it is a count pill: blue while working, grey when waiting or paused, green when all are done", async () => {
    const ctx = await mkDrawCtx();
    const draw = (statuses: string[], extra: Record<string, unknown> = {}) => pill(ctx.fns.agent.planBadgeDraw({ agentId: "a1", title: "Release", tasks: statuses.map((status, i) => ({ title: ["Build it", "Test it", "Ship it"][i], status })), ...extra }));
    expect(draw(["active", "pending", "pending"])).toEqual({ count: "0/3", tone: "info", status: "working", title: "Release · 0 of 3 tasks done · now: Build it — click to open" });
    expect(draw(["done", "active", "pending"])).toEqual({ count: "1/3", tone: "info", status: "working", title: "Release · 1 of 3 tasks done · now: Test it — click to open" });
    // Nothing is active: the next task not done is named.
    expect(draw(["done", "pending", "pending"])).toEqual({ count: "1/3", tone: "neutral", status: "waiting", title: "Release · 1 of 3 tasks done · now: Test it — click to open" });
    expect(draw(["done", "active", "pending"], { paused: true })).toEqual({ count: "1/3", tone: "neutral", status: "paused", title: "Release · 1 of 3 tasks done · paused at: Test it — click to open" });
    // Done wins over paused.
    expect(draw(["done", "done", "done"], { paused: true })).toEqual({ count: "3/3", tone: "success", status: "done", title: "Release · 3 of 3 tasks done · all done — click to open" });
});

test("a plan without a name is called Plan; a long task title is cut and everything is escaped", async () => {
    const ctx = await mkDrawCtx();
    const long = "x".repeat(200);
    const html: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", tasks: [{ title: long, status: "active" }] });
    expect(pill(html).title).toBe(`Plan · 0 of 1 tasks done · ${("now: " + long).slice(0, 119)}… — click to open`);
    const odd: string = ctx.fns.agent.planBadgeDraw({ agentId: "a1", title: "<b>R</b>", tasks: [{ title: 'say "hi"', status: "active" }] });
    expect(odd).not.toContain("<b>");
    expect(odd).toContain("&lt;b&gt;R&lt;/b&gt; · 0 of 1 tasks done · now: say &quot;hi&quot;");
});
