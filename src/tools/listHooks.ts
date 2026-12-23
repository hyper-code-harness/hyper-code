// Lists registered `$toolhook_*.ts` middleware hooks in deterministic execution
// order: ascending numeric priority, then plugin, hook id, and relative path.

function compareAscii(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function matchesTool(patterns: string[], targets: string[]): boolean {
    if (!targets.length) return true;
    for (const pattern of patterns) {
        if (pattern === "*") return true;
        if (targets.includes(pattern)) return true;
    }
    return false;
}

/**
 * Lists registered tool middleware hooks in deterministic priority order.
 *
 * When tool identifiers are provided, returns only hooks whose `match` pattern
 * targets one of those names (or `"*"`).
 * @param opts.tool Tool wire name to filter by.
 * @param opts.name Optional bare tool name to match in addition to `tool`.
 * @param opts.key Optional registry key (`module.name`) to match in addition to `tool`.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Tool wire name to filter by. */
        tool?: string;
        /** Optional bare tool name to match in addition to `tool`. */
        name?: string;
        /** Optional registry key (`module.name`) to match in addition to `tool`. */
        key?: string;
    } = {},
): types.tools.ToolHookEntry[] {
    const toolsState = (ctx.state as Record<string, unknown>).tools as Record<string, unknown> | undefined;
    const registry = toolsState?.toolhooks as Map<string, types.tools.ToolHookEntry> | undefined;
    if (!registry || !registry.size) return [];

    const targets = [opts.tool, opts.name, opts.key]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map(v => v.trim());

    const list = [...registry.values()].filter(entry => matchesTool(entry.match, targets));
    list.sort((a, b) =>
        a.priority - b.priority
        || compareAscii(a.plugin, b.plugin)
        || compareAscii(a.id, b.id)
        || compareAscii(a.rel, b.rel));
    return list;
}
