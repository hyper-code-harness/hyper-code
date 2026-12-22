/** Returns what a person can start with /name in one agent's chat — chat commands first, then that agent's skills — as JSON for the composer's suggestions. */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }): Promise<Response> {
    const id = new URL(opts.req.url).searchParams.get("agent") ?? "";
    const seen = new Set<string>();
    const rows: Array<{ name: string; kind: "command" | "skill"; description: string; hint?: string | null; pack?: string; order?: number; aliasOf?: string }> = [];
    const commands = Object.entries(((ctx.state as any).chat?.commands ?? {}) as Record<string, types.chat.RegisteredCommand>)
        .filter(([name, command]) => name === command.name)
        .map(([, command]) => command)
        .sort((a, b) => Number(a.order ?? 100) - Number(b.order ?? 100) || a.name.localeCompare(b.name));
    for (const command of commands) {
        seen.add(command.name);
        for (const alias of command.aliases ?? []) seen.add(String(alias));
        rows.push({ name: command.name, kind: "command", description: String(command.description).slice(0, 200), hint: command.hint ?? null, order: Number(command.order ?? 100) });
        // An alias is a name of its own in the suggestions: typing "/btw" must find the command declared as "side".
        for (const alias of command.aliases ?? []) rows.push({ name: String(alias), kind: "command", description: String(command.description).slice(0, 200), hint: command.hint ?? null, order: Number(command.order ?? 100), aliasOf: command.name });
    }
    // Skills: the same list as GET /skills/commands; a skill named like a command is hidden — the command wins.
    const agent = id ? await ctx.fns.agent.getLive({ id, touch: false }).catch(() => null) : null;
    if (agent && ctx.fns.skills?.enabledFor?.({ agent })) {
        const skills = await ctx.fns.skills.list({ invocation: "user", limit: 2000 });
        const counts = new Map<string, number>();
        for (const skill of skills) counts.set(skill.name, (counts.get(skill.name) ?? 0) + 1);
        for (const skill of skills) {
            const name = (counts.get(skill.name) ?? 0) > 1 ? skill.id : skill.name;
            if (seen.has(name)) continue;
            rows.push({ name, kind: "skill", pack: skill.pack, description: skill.description.slice(0, 200), hint: skill.argumentHint });
        }
    }
    return Response.json(rows, { headers: { "cache-control": "no-store" } });
}
