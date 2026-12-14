/**
 * Searches local macOS Contacts (all AddressBook sources) by name, organization, phone or email.
 *
 * Phone matching ignores formatting. Returns names, organization, phones and emails. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Name, organization, email or phone fragment. */
    q: string;
    /** Maximum contacts. @default 20 @minimum 1 @maximum 500 */
    limit?: number;
}): Promise<{ count: number; contacts: Array<{ id: string; name: string; organization: string | null; phones: string[]; emails: string[] }> }> {
    if (!opts.q?.trim()) throw new Error("apple.searchContacts: q is required");
    return await ctx.fns.apple.request({ path: "/contacts/search", query: { q: opts.q, limit: opts.limit } }) as any;
}
