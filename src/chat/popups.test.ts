// The rename form and the icon editor of a chat: what each says is its model (docs/draw-functions.md); their
// draws place a model written by hand, with no database.
import { expect, test } from "bun:test";
import { mkDrawCtx, mkTestCtx } from "../_testCtx.entry";

test("the rename form and the icon editor say the chat's name, icon and model; an unknown chat has neither", async () => {
    const ctx: any = await mkTestCtx();
    const agent = await ctx.fns.agent.start({ model: "anthropic:claude-opus-4-5" });
    const id: string = agent.id;
    const part = { agentId: id, onlyModel: true };
    // A chat without a name is called by its id; without an icon of its own it is on its model's logo.
    agent.title = "";
    expect(await ctx.fns.chat.renamePopup(part)).toEqual({ agentId: id, heading: `Rename · ${id}`, name: "" });
    expect(await ctx.fns.chat.iconPopup(part)).toEqual({ agentId: id, heading: `Icon · ${id}`, model: "anthropic:claude-opus-4-5" });
    agent.title = "Release notes";
    agent.icon = "<svg/>";
    const rename = await ctx.fns.chat.renamePopup(part), icon = await ctx.fns.chat.iconPopup(part);
    expect(rename).toEqual({ agentId: id, heading: "Rename · Release notes", name: "Release notes" });
    expect(icon).toEqual({ agentId: id, heading: "Icon · Release notes", model: "anthropic:claude-opus-4-5", icon: "<svg/>" });
    // What each popup shows is exactly its model, drawn.
    expect(await (await ctx.fns.chat.renamePopup({ agentId: id })).text()).toBe(ctx.fns.chat.renamePopupDraw(rename));
    expect(await (await ctx.fns.chat.iconPopup({ agentId: id })).text()).toBe(ctx.fns.chat.iconPopupDraw(icon));
    for (const popup of [ctx.fns.chat.renamePopup, ctx.fns.chat.iconPopup]) {
        expect(await popup({ agentId: "nobody", onlyModel: true })).toBeNull();
        expect((await popup({ agentId: "nobody" })).status).toBe(404);
    }
});

test("the draws place a model written by hand: the name in the field, the icon in the editor, each form bound to its chat", async () => {
    const ctx = await mkDrawCtx();
    const rename: string = ctx.fns.chat.renamePopupDraw({ agentId: "a1", heading: 'Rename · "Notes"', name: "<Notes>" });
    for (const part of ['data-popup-title="Rename · &quot;Notes&quot;"', 'hx-popup="chat.rename"', "{&quot;agentId&quot;:&quot;a1&quot;}", 'name="title" value="&lt;Notes&gt;"', 'placeholder="a1"']) expect(rename).toContain(part);
    const own: string = ctx.fns.chat.iconPopupDraw({ agentId: "a1", heading: "Icon · Notes", model: "anthropic:claude-opus-4-5", icon: '<svg id="x"/>' });
    for (const part of ['data-popup-title="Icon · Notes"', 'hx-popup="chat.saveIcon"', "&lt;svg id=&quot;x&quot;/&gt;</textarea>", "Back to model logo", "&quot;reset&quot;:true"]) expect(own).toContain(part);
    // On the model's logo there is nothing to go back to.
    expect(ctx.fns.chat.iconPopupDraw({ agentId: "a1", heading: "Icon · Notes", model: "anthropic:claude-opus-4-5" })).not.toContain("Back to model logo");
});
