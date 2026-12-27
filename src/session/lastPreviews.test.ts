import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

test("returns the latest user or assistant text of each chat as one plain line", async () => {
    const ctx: any = await mkTestCtx();
    const chat = async (events: any[]) => {
        const a = await ctx.fns.agent.start({ model: "mock:echo" });
        await ctx.fns.session.save({ agent: a });
        for (const event of events) await ctx.fns.session.appendEvent({ id: a.id, event });
        return a.id as string;
    };
    const answered = await chat([
        { type: "user", text: "Привет" },
        { type: "assistant", text: "**Готово:**\n\n- смотри [отчёт](https://x.y/z) и `код`" },
        { type: "tool_call", name: "bash", args: {} },
    ]);
    const asked = await chat([{ type: "user", text: 'Скажи "да"' }]);
    const long = await chat([{ type: "assistant", text: "я".repeat(9000) }]);
    const empty = await chat([]);

    const got = await ctx.fns.session.lastPreviews({ ids: [answered, asked, long, empty], maxLength: 50 });
    expect(got[answered]).toEqual({ role: "assistant", text: "Готово: смотри отчёт и код" });
    expect(got[asked]).toEqual({ role: "user", text: 'Скажи "да"' });
    expect(got[long].text).toBe("я".repeat(49) + "…");
    expect(got[empty]).toBeUndefined();
    expect(await ctx.fns.session.lastPreviews({ ids: [] })).toEqual({});
});
