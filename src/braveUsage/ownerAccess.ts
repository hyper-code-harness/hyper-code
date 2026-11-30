/**
 * Require an authenticated instance owner for Brave accounting reads and controls
 *
 * Resolve the real HTTP request instead of trusting agent scope or rpc.render user overrides. Deny anonymous and open-mode requests, members and disabled owners.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {},
): Promise<void> {
    if (!session?.req || session.agent || session.agentId) throw new Error('Brave accounting requires an authenticated instance owner');
    const who = await ctx.fns.auth.currentUser({ req: session.req });
    if (who.setCookie) session.setCookie = who.setCookie;
    if (!who.required || who.user?.role !== 'owner' || who.user.disabledAt != null) {
        throw new Error('Brave accounting requires an authenticated instance owner');
    }
}
