/**
 * Answers an issues form post: runs the change, returns 204 (the open views refresh themselves) or the error as a toast
 * @param opts.req Incoming POST request.
 * @param opts.run The change, given the parsed form.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming POST request. */
    req: Request;
    /** The change, given the parsed form. */
    run: (form: Record<string, string | string[]>) => Promise<unknown>;
}): Promise<Response> {
    try {
        const form = await ctx.fns.issues.form({ req: opts.req });
        await opts.run(form);
        return new Response(null, { status: 204 });
    } catch (e) {
        if (e instanceof Response) return e;
        return ctx.fns.w.respond({ status: 200, toast: { message: String((e as Error)?.message ?? e).replace(/^issues[.\w]*: /, ""), level: "error" } });
    }
}
