// Owns `mod/$toolhook_<name>.ts` — ordered plugin middleware around `tools.call`.
//
// Each file default-exports a `types.tools.ToolHook` object:
//   { match?: string[] | string, priority?: number, before?(ctx, payload), after?(ctx, payload) }
// Collected into `ctx.state.tools.toolhooks` keyed `<module>.<name>` (or `<name>`
// at the root). Re-running replaces entries in place so `dev.sync` hot-reloads hooks.

const DEFAULT_PRIORITY = 100;

function normalizeMatch(raw: unknown): string[] | null {
    if (raw === undefined) return ["*"];
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        return trimmed ? [trimmed] : [];
    }
    if (Array.isArray(raw)) {
        const out: string[] = [];
        for (const item of raw) {
            if (typeof item !== "string") return null;
            const trimmed = item.trim();
            if (trimmed) out.push(trimmed);
        }
        return out;
    }
    return null;
}

/**
 * Registers `$toolhook_<name>.ts` middleware declarations discovered by the module loader.
 * @param opts.entries Classified toolhook entries to register.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Classified toolhook entries to register. */
        entries: Array<{
            name?: string;
            module?: string;
            moduleDir?: string;
            root?: string;
            rel?: string;
            abs: string;
            fn?: unknown;
        }>;
    },
): Promise<void> {
    const toolsState = ((ctx.state as Record<string, unknown>).tools ??= {}) as Record<string, unknown>;
    const registry = (toolsState.toolhooks ??= new Map<string, types.tools.ToolHookEntry>()) as Map<string, types.tools.ToolHookEntry>;

    for (const entry of opts.entries) {
        let decl: unknown;
        try {
            decl = entry.fn ?? (await import(entry.abs + `?t=${Date.now()}`)).default;
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error(`[toolhook] ${entry.rel ?? entry.abs}: ${msg}`);
            continue;
        }

        if (!decl || typeof decl !== "object" || Array.isArray(decl)) {
            console.warn(`[toolhook] skip (default export must be an object): ${entry.rel ?? entry.abs}`);
            continue;
        }

        const record = decl as Record<string, unknown>;
        const before = record.before;
        const after = record.after;
        if (before !== undefined && typeof before !== "function") {
            console.warn(`[toolhook] skip (before must be a function): ${entry.rel ?? entry.abs}`);
            continue;
        }
        if (after !== undefined && typeof after !== "function") {
            console.warn(`[toolhook] skip (after must be a function): ${entry.rel ?? entry.abs}`);
            continue;
        }
        if (typeof before !== "function" && typeof after !== "function") {
            console.warn(`[toolhook] skip (requires before and/or after function): ${entry.rel ?? entry.abs}`);
            continue;
        }

        const match = normalizeMatch(record.match);
        if (!match) {
            console.warn(`[toolhook] skip (match must be a string or string[]): ${entry.rel ?? entry.abs}`);
            continue;
        }

        let priority = DEFAULT_PRIORITY;
        if (record.priority !== undefined) {
            if (typeof record.priority !== "number" || !Number.isFinite(record.priority)) {
                console.warn(`[toolhook] skip (priority must be a finite number): ${entry.rel ?? entry.abs}`);
                continue;
            }
            priority = record.priority;
        }

        const module = entry.module || (entry.moduleDir && entry.moduleDir !== "." ? String(entry.moduleDir).replaceAll("/", ".") : "");
        const hookName = String(entry.name ?? "").trim();
        if (!hookName) {
            console.warn(`[toolhook] skip (missing hook name): ${entry.rel ?? entry.abs}`);
            continue;
        }
        const id = module ? `${module}.${hookName}` : hookName;
        const plugin = String(entry.root || (module ? module.split(".")[0] : "") || "app");

        registry.set(id, {
            id,
            name: hookName,
            module,
            plugin,
            rel: String(entry.rel ?? ""),
            match,
            priority,
            ...(typeof before === "function" ? { before: before as types.tools.ToolHook["before"] } : {}),
            ...(typeof after === "function" ? { after: after as types.tools.ToolHook["after"] } : {}),
        });
        ctx.fns.procs?.log?.debug?.({ event: "load.toolhook", msg: id, from: entry.rel, plugin, priority });
    }
}
