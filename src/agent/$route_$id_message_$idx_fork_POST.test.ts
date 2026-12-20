import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("POST /agent/:id/message/:idx/fork", () => {
    test("returns JSON 201 for JSON Accept, HX-Redirect for HTMX, and 303 for plain form submits", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test", title: "Route test" });
        await ctx.fns.session.appendUserMessage({ id: a.id, text: "Original" });
        await ctx.fns.session.appendAssistantMessage({ id: a.id, msg: { content: "Reply" } });

        // 1. JSON Accept (used by inline editor fetch)
        const form1 = new FormData();
        form1.set("text", "Edited via fetch");
        const res1 = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${a.id}/message/0/fork?debounceSeconds=0`,
            headers: { accept: "application/json" },
            body: form1,
        });
        expect(res1.status).toBe(201);
        const body1 = await res1.json();
        expect(body1.ok).toBe(true);
        expect(body1.url).toBe(`/agent/${encodeURIComponent(body1.id)}`);
        expect(body1.messageIdx).toBe(0);

        // 2. HTMX request -> 204 + HX-Redirect
        const form2 = new FormData();
        form2.set("text", "Edited via htmx");
        const res2 = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${a.id}/message/0/fork?debounceSeconds=0`,
            headers: { "hx-request": "true" },
            body: form2,
        });
        expect(res2.status).toBe(204);
        const hxRedirect = res2.headers.get("hx-redirect");
        expect(hxRedirect).toMatch(/^\/agent\/.+$/);

        // 3. Plain form submit -> 303 redirect
        const res3 = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${a.id}/message/0/fork?debounceSeconds=0`,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text: "Edited via plain" }),
        });
        expect(res3.status).toBe(303);
        expect(res3.headers.get("location")).toMatch(/^\/agent\/.+$/);
    });

    test("returns 400 on blank text or assistant message and 404 on unknown agent", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test", title: "Route errors" });
        await ctx.fns.session.appendUserMessage({ id: a.id, text: "Hello" });
        await ctx.fns.session.appendAssistantMessage({ id: a.id, msg: { content: "World" } });

        const blank = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${a.id}/message/0/fork`,
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ text: "   " }),
        });
        expect(blank.status).toBe(400);

        const assistantEdit = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: `/agent/${a.id}/message/1/fork`,
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ text: "Cannot edit assistant" }),
        });
        expect(assistantEdit.status).toBe(400);

        const missing = await ctx.fns.procs.http.dispatch({
            method: "POST",
            url: "/agent/does-not-exist/message/0/fork",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ text: "Hello" }),
        });
        expect(missing.status).toBe(404);
    });
});
