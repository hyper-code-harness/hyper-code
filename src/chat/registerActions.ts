/**
 * Registers `$selection_<name>` or `$messageaction_<name>` files in ctx.state.chat.actions[kind].
 *
 * Used by the two loaders. Validates the name (lower-case letters, digits, dashes), the label and run(); the id is
 * `<module>.<name>` (just `<name>` in the chat module); reloading a file replaces its entry.
 * @param opts.kind Which kind of chat action the files declare.
 * @param opts.entries The classified files to register.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Which kind of chat action the files declare. */
        kind: "selection" | "messageaction";
        /** The classified files to register. */
        entries: any[];
    },
): Promise<void> {
    const state = ((ctx.state as any).chat ??= {});
    const byId: Record<string, types.chat.RegisteredChatAction> = ((state.actions ??= {})[opts.kind] ??= {});
    for (const entry of opts.entries) {
        const short = String(entry.name ?? "");
        const file = `$${opts.kind}_`;
        if (!/^[a-z][a-z0-9-]*$/.test(short)) throw new Error(`${entry.rel}: ${file} name must be lower-case letters, digits and dashes`);
        const module = entry.moduleDir === "." ? "app" : String(entry.moduleDir).replaceAll("/", ".");
        const id = module === "chat" ? short : `${module}.${short}`;
        const def: any = (entry.mod ?? await import(String(entry.abs) + `?t=${Date.now()}`))?.default;
        if (!def || typeof def !== "object") throw new Error(`${entry.rel}: ${file} file must default-export an object`);
        if (typeof def.run !== "function") throw new Error(`${entry.rel}: ${file} needs run()`);
        if (!String(def.label ?? "").trim()) throw new Error(`${entry.rel}: ${file} needs a label`);
        if (def.roles !== undefined && (!Array.isArray(def.roles) || def.roles.some((r: any) => r !== "agent" && r !== "user"))) {
            throw new Error(`${entry.rel}: ${file} roles must be "agent" and/or "user"`);
        }
        byId[id] = { ...def, kind: opts.kind, id, module, rel: entry.rel };
        ctx.fns.procs.log.debug({ event: `load.chat${opts.kind}`, msg: id, from: entry.rel });
    }
}
