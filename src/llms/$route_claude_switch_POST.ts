/** Makes one managed Claude account current for every chat of the shared Claude pool, after an explicit browser confirmation. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const form = await opts.req.formData();
    const account = String(form.get("account") ?? "").trim();
    try {
        const result = await ctx.fns.llm.claudePoolSwitch({ account });
        const moved = result.released.length + result.resumed.length;
        const text = `All Claude chats now use ${result.account}${moved ? ` · ${moved} waiting chat${moved === 1 ? "" : "s"} continue` : ""}`;
        return new Response(`<span class="text-xs text-success">${ctx.fns.w.escape({ text })}</span>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    } catch (error: any) {
        return new Response(ctx.fns.w.escape({ text: String(error?.message ?? error) }), { status: 400, headers: { "content-type": "text/html; charset=utf-8" } });
    }
}
