/** POST /side/send — give an answered side question to the host agent as a message (form field sideId). */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    const form = await opts.req.formData().catch(() => null);
    const sideId = String(form?.get("sideId") ?? "").trim();
    if (!sideId) return new Response("sideId is required", { status: 400 });
    try {
        await ctx.fns.side.send({ sideId });
        return new Response(null, { status: 204 });
    } catch (error: any) {
        return new Response(String(error?.message ?? error), { status: 400 });
    }
}
