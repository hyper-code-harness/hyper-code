// GET /apple/photo?uuid=<UUID>&size=thumb|full — serves a read-only local Apple Photos image preview or full JPEG.
/** Handles the HTTP GET /apple/photo route to serve a local Apple Photos thumbnail or full image by UUID. */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Incoming HTTP request. */
    req: Request;
}): Promise<Response> {
    const url = new URL(opts.req.url);
    const uuid = (url.searchParams.get("uuid") ?? "").trim();
    const size = url.searchParams.get("size") === "full" ? "full" : "thumb";
    const found = await ctx.fns.apple.photoFile({ uuid, size });
    if (!found) {
        return new Response("photo not found", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
        });
    }
    return new Response(Bun.file(found.path), {
        status: 200,
        headers: {
            "content-type": found.contentType,
            "cache-control": "private, max-age=3600",
            "x-photo-source": found.source,
        },
    });
}
