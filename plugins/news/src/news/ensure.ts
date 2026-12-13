/** Applies pending News storage migrations without running migrations owned by other plugins. */
export default async function (ctx: Context, _session: Session | null, _opts?: {}): Promise<void> {
    await ctx.fns.procs.migrate.up({ only: [
        "20290819010000_news",
        "20290901010000_source_label",
        "20290901040000_image_url",
        "20290901050000_share_destination_usage",
        "20290906020000_canonical_url",
    ] });
}
