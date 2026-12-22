/**
 * Registers `$command_<name>` files in ctx.state.chat.commands, keyed by the name typed after "/".
 *
 * Called by the command loader at boot and on reload. Validates each default export (description and run), gives it the
 * id `<module>.<name>` and indexes it under its name and aliases. Two commands with one name: the later file wins and
 * the clash is logged.
 * @param opts.entries The classified command files to register.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** The classified command files to register. */
        entries: any[];
    },
): Promise<void> {
    const state = ((ctx.state as any).chat ??= {});
    const byName: Record<string, types.chat.RegisteredCommand> = (state.commands ??= {});
    for (const entry of opts.entries) {
        const short = String(entry.name ?? "");
        if (!/^[a-z][a-z0-9-]*$/.test(short)) throw new Error(`${entry.rel}: $command_ name must be lower-case letters, digits and dashes`);
        const module = entry.moduleDir === "." ? "app" : String(entry.moduleDir).replaceAll("/", ".");
        const id = module === "chat" ? short : `${module}.${short}`;
        const def: any = (entry.mod ?? await import(String(entry.abs) + `?t=${Date.now()}`))?.default;
        if (!def || typeof def !== "object") throw new Error(`${entry.rel}: $command_ file must default-export an object`);
        if (typeof def.run !== "function") throw new Error(`${entry.rel}: $command_ needs run()`);
        if (!String(def.description ?? "").trim()) throw new Error(`${entry.rel}: $command_ needs a description`);
        if (def.aliases !== undefined && (!Array.isArray(def.aliases) || def.aliases.some((a: any) => !/^[a-z][a-z0-9-]*$/.test(String(a))))) {
            throw new Error(`${entry.rel}: $command_ aliases must be names like btw`);
        }
        const command: types.chat.RegisteredCommand = { ...def, id, name: short, module, rel: entry.rel };
        // A reload of the same file replaces its old names (an alias may have been removed).
        for (const [key, value] of Object.entries(byName)) if (value.id === id) delete byName[key];
        for (const name of [short, ...(def.aliases ?? []).map(String)]) {
            const taken = byName[name];
            if (taken && taken.id !== id) ctx.fns.procs.log.warn({ event: "chat.command.clash", msg: `/${name}: ${id} replaces ${taken.id}`, from: entry.rel });
            byName[name] = command;
        }
        ctx.fns.procs.log.debug({ event: "load.chatcommand", msg: id, from: entry.rel });
    }
}
