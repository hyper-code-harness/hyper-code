// chat.composerDraw places a model written by hand — the models of the box's parts — with no database
// (docs/draw-functions.md).
import { expect, test } from "bun:test";
import { mkDrawCtx } from "../_testCtx.entry";

const model = {
    agentId: "a/1",
    chip: { agentId: "a/1", model: { name: "Opus 4.5", route: "anthropic:claude-opus-4-5", title: "Model title", label: "Model label" } },
    goal: { agentId: "a/1", status: "active", tone: "info" as const, label: "Goal active: ship" },
    plan: { agentId: "a/1", status: "working", count: "1/3", tone: "info" as const, title: "Plan title" },
    team: { agentId: "a/1", count: 2, label: "2 subagents working" },
    jobs: { agentId: "a/1", count: 1, label: "1 job running" },
    ring: { agentId: "a/1", value: 38, tone: "neutral" as const, title: "Context 38%" },
    stop: { agentId: "a/1", part: "stop" as const, busy: true },
    inject: { above: false, trigger: "<i>TRIGGER</i>", panel: "<i>PANEL</i>" },
    tools: [] as string[],
};

test("the box is every part's own draw, each meter in the live region that re-fetches it, in order; the inject's popover follows the box", async () => {
    const ctx = await mkDrawCtx();
    const f = ctx.fns;
    const html: string = await f.chat.composerDraw(model);
    // The form posts to the chat.
    expect(html).toContain('id="form" data-form="chat" hx-post="/agent/a%2F1?debounceSeconds=0.1"');
    // Each part is exactly its own draw inside its region, and the regions come in this order.
    const regions: Array<[id: string, url: string, part: string]> = [
        ["chat-goal-badge", "/agent/a%2F1/goal-badge", f.agent.goalBadgeDraw(model.goal)],
        ["chat-plan-badge", "/agent/a%2F1/plan-badge", f.agent.planBadgeDraw(model.plan)],
        ["chat-team-badge", "/agent/a%2F1/team-badge", f.agent.teamBadgeDraw(model.team)],
        ["chat-jobs-badge", "/jobs/a%2F1/badge", f.jobs.badgeDraw(model.jobs)],
        ["chat-context-ring", "/chat/a%2F1/ring", f.chat.contextRingDraw(model.ring)],
        ["chat-stop-control", "/agent/a%2F1/statusbar?part=stop", f.agent.statusBarDraw(model.stop)],
    ];
    let at = html.indexOf(f.chat.modelChipDraw(model.chip));
    expect(at).toBeGreaterThan(-1);
    for (const [id, url, part] of regions) {
        const region = html.indexOf(`id="${id}" hx-get="${url}"`, at);
        expect(region, id).toBeGreaterThan(at);
        expect(html.slice(region, region + 400 + part.length), id).toContain(`data-live-topic="agent:a/1"`);
        at = html.indexOf(part, region);
        expect(at, id + " part").toBeGreaterThan(region);
    }
    expect(html.endsWith("<i>PANEL</i>")).toBe(true);
});

test("a part without a model leaves its region empty; the inject's trigger sits among the meters or above the text, as the model says", async () => {
    const ctx = await mkDrawCtx();
    const empty: string = await ctx.fns.chat.composerDraw({ ...model, goal: null, plan: null, team: null, jobs: null, ring: null });
    for (const id of ["goal-badge", "plan-badge", "team-badge", "jobs-badge", "context-ring"]) expect(empty).toMatch(new RegExp(`id="chat-${id}"[^>]*></div>`));
    const among: string = await ctx.fns.chat.composerDraw(model);
    const above: string = await ctx.fns.chat.composerDraw({ ...model, inject: { ...model.inject, above: true } });
    const box = (html: string) => html.indexOf('class="w-composer-box"');
    expect(among.indexOf("<i>TRIGGER</i>")).toBeGreaterThan(among.indexOf('id="chat-context-ring"'));
    expect(above.indexOf("<i>TRIGGER</i>")).toBeLessThan(above.indexOf('id="chat-goal-badge"'));
    expect(above.indexOf("<i>TRIGGER</i>")).toBeGreaterThan(-1);
    expect(box(above)).toBeGreaterThan(-1);
});
