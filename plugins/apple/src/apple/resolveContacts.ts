/**
 * Resolves phone numbers and emails to contact names from local macOS Contacts.
 *
 * Phone numbers match by their last digits regardless of formatting or country prefix.
 * Unknown handles map to null. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Phone numbers and/or emails to resolve (up to 200). */
    handles: string[];
}): Promise<{ names: Record<string, string | null> }> {
    const handles = (opts.handles ?? []).map(h => String(h).trim()).filter(Boolean).slice(0, 200);
    if (!handles.length) return { names: {} };
    return await ctx.fns.apple.request({ path: "/contacts/resolve", query: { handles: handles.join(",") } }) as any;
}
