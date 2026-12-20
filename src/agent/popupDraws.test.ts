// The draws of the agent's popups place a model written by hand, with no database (docs/draw-functions.md). What
// they say is their main functions', checked in effort.test.ts, planBadge.test.ts, goalBadge.test.ts, teamPopup.test.ts,
// systemPrompts.test.ts and modelPicker.test.ts.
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

test("the goal form holds the text, the line about the goal now and the model's buttons in order, then Remove; each sends its action back", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.goalPopupDraw({ agentId: "a1", form: {
        state: "running", statement: "ship <it>", notice: "Write <more>", now: { dot: "running", text: "Running & checked" }, remove: true, iterations: "7", steps: ["3", "7"],
        buttons: [{ action: "save", label: "Save", tone: "primary", title: "Save tip" }, { action: "pause", label: "Pause", tone: "ghost", title: "Pause tip" }],
    } });
    for (const part of [
        'hx-popup="agent.goalPopup"', "{&quot;agentId&quot;:&quot;a1&quot;}", 'data-goal-state="running"', "ship &lt;it&gt;</textarea>", "Write &lt;more&gt;", "Running &amp; checked",
        'data-state="running"', 'title="Save tip"', '<option value="7" selected',
    ]) expect(html).toContain(part);
    expect([...html.matchAll(/name="action" value="(\w+)"/g)].map(m => m[1])).toEqual(["save", "pause", "remove"]);
    const refused: string = ctx.fns.agent.goalPopupDraw({ agentId: "a1", problem: "Not <your> chat." });
    expect(refused).toContain("Not &lt;your&gt; chat.");
    expect(refused).not.toContain("<form");
});

test("the subagents list is a row per child — a running one with a clock and Stop, a finished one with its time; none says so", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.teamPopupDraw({ agentId: "p1", title: "Subagents · 1 working", notice: "Stopped <x>.", rows: [
        { id: "c1", name: "Inspect <logs>", tip: "Inspect <logs>", state: "running", since: 1_700_000_000_000, doing: "Read & report", plan: "1/3" },
        { id: "c2", name: "c2", tip: "", state: "error", time: "2m 05s", doing: "failed · broke", plan: "" },
    ] });
    for (const part of [
        'data-popup-title="Subagents · 1 working"', "Stopped &lt;x&gt;.", 'href="/agent/c1"', "Inspect &lt;logs&gt;", "Read &amp; report", ">1/3<", 'data-since="1700000000000"',
        "&quot;stop&quot;:&quot;c1&quot;", '<tr data-done><td><span class="w-dot" data-state="error"', ">2m 05s<",
    ]) expect(html).toContain(part);
    // Only the running child can be stopped.
    expect(html.match(/data-action="stop"/g)?.length).toBe(1);
    expect(ctx.fns.agent.teamPopupDraw({ agentId: "p1", title: "Subagents", rows: [] })).toContain("No subagents in this chat.");
    expect(ctx.fns.agent.teamPopupDraw({ agentId: "p1", title: "Subagents", problem: "Not your chat." })).not.toContain("<table");
});

test("the system prompt popup names the prompt in use, offers the model's choices and unfolds the text", async () => {
    const ctx = await mkDrawCtx();
    const html: string = ctx.fns.agent.systemPromptPopupDraw({ agentId: "a1", prompt: {
        current: "lean", tokens: "1,204", text: "Be <brief>.", notice: { tone: "error", text: "No <such> prompt" }, missing: "old <one>",
        options: [{ value: "full", label: "Full · 12,480t", selected: false }, { value: "lean", label: "Lean · mine", selected: true }, { value: "", label: "Own text", selected: false, disabled: true }],
    } });
    for (const part of [
        'hx-popup="agent.systemPromptPopup"', "{&quot;agentId&quot;:&quot;a1&quot;}", "<b>lean</b>", 'class="text-xs text-error">No &lt;such&gt; prompt', '"old &lt;one&gt;" no longer exists',
        '<option value="full">Full · 12,480t</option><option value="lean" selected>Lean · mine</option><option value="" disabled>Own text</option>', "Current text · 1,204t", "Be &lt;brief&gt;.</pre>",
    ]) expect(html).toContain(part);
    expect(ctx.fns.agent.systemPromptPopupDraw({ agentId: "a1", problem: "No chat a1." })).not.toContain("<form");
});

test("the model picker is three columns from its model — an account posts its route for the agent, or fills the form's hidden input", async () => {
    const ctx = await mkDrawCtx();
    const account = { name: "persona", detail: "Pro · 16% left", disabled: false, current: false, route: "codex/persona:gpt-x" };
    const providers = [
        { name: "Codex", proxy: false, logo: "codex:gpt-x", count: "1", label: "Show Codex models", selected: true, accountsHeading: "3. Account", note: "Choose <one>.", models: [
            { name: "gpt-x", current: true, selected: true, accounts: [account, { ...account, name: "main", status: "Quota exhausted", disabled: true, route: "codex:gpt-x", claudeAccount: "b" }] },
        ] },
        { name: "anna", proxy: true, count: "2", label: "Show models relayed by Hyper node anna", selected: false, accountsHeading: "3. Managed on host", note: "On host.", models: [
            { name: "claude-y", current: false, selected: true, accounts: [{ name: "Use model on host", detail: "usage —", disabled: false, current: false, route: "hyper/anna:claude-y" }] },
        ] },
    ];
    const html: string = ctx.fns.agent.modelPickerDraw({ agentId: "a<1>", picker: { mode: "agent", agentId: "a<1>", providers } });
    for (const part of [
        'data-popup-title="Subscription type, model and account"', "data-model-picker", "1. Subscription type", "2. Model", "3. Account", "3. Managed on host", "via proxy", "Choose &lt;one&gt;.",
        'aria-label="Show Codex models"', "Pro · 16% left", "Quota exhausted", 'data-model-route="codex/persona:gpt-x"', 'data-claude-account="b"', "/agent/a%3C1%3E/model",
        "&quot;scope&quot;:&quot;agent&quot;", "data-model-provider-panel hidden", "Model changes apply to agent a&lt;1&gt;.",
    ]) expect(html).toContain(part);
    // Only the accounts that can be chosen post; the one out of quota is marked disabled.
    expect(html.match(/hx-post="/g)?.length).toBe(2);
    expect(html.match(/aria-disabled="true"/g)?.length).toBe(1);

    const form: string = ctx.fns.agent.modelPickerHtmlDraw({ mode: "form", route: "codex:gpt-x", routeLabel: "codex:gpt-x", providers });
    expect(form).toContain('<div data-model-picker-field><input type="hidden" name="model" value="codex:gpt-x">');
    expect(form).toContain("<span data-model-picker-current>codex:gpt-x</span>");
    expect(form).not.toContain("hx-post=");
    // Column 2 model tabs use aria-selected alone (never aria-current), so switching models never highlights two rows.
    for (const rendered of [html, form]) {
        const modelTabs = [...rendered.matchAll(/<button[^>]*data-picker-model-tab[^>]*>/g)].map(m => m[0]);
        expect(modelTabs.length).toBe(2);
        for (const tab of modelTabs) expect(tab).not.toContain("aria-current");
    }
    // Nothing to choose from: the picker says so, and the popup adds no note under it.
    const empty: string = ctx.fns.agent.modelPickerDraw({ agentId: "a1", picker: { mode: "agent", agentId: "a1", providers: [] } });
    expect(empty).toContain("No configured model providers are available.");
    expect(empty).not.toContain("Model changes apply");
});
