/** POST /side/continue — make an answered side question an ordinary chat and open it (form field sideId). */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request }): Promise<Response> {
    const form = await opts.req.formData().catch(() => null);
    const sideId = String(form?.get("sideId") ?? "").trim();
    if (!sideId) return new Response("sideId is required", { status: 400 });
    try {
        const out = await ctx.fns.side.continue({ sideId });
        const location = `/agent/${encodeURIComponent(out.agentId)}`;
        return new Response(null, { status: 204, headers: { "HX-Redirect": location } });
    } catch (error: any) {
        return new Response(String(error?.message ?? error), { status: 404 });
    }
}
