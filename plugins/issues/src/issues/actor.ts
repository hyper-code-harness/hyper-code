/**
 * Returns who makes the current call, as an Issues actor
 *
 * Inside an agent run the actor is that agent; from a page or the REPL it is the signed-in person; with neither it is
 * `system`. Used by every issues function that writes, so history and comments name the author without a parameter.
 */
export default async function (ctx: Context, session: Session | null, _opts: {} = {}): Promise<types.issues.ActorRef> {
    const agentId = session?.agentId ?? session?.agent?.id;
    if (agentId) return { type: "agent", id: String(agentId) };
    const userId = (session as any)?.user?.id;
    if (userId) return { type: "user", id: String(userId) };
    return { type: "system", id: "system" };
}
