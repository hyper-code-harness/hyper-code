// Recompile every registered stylesheet and tell open tabs to re-fetch them.
// Called after a hot-reload: a class introduced by the change is in the freshly
// built css, and the `styles` event bumps the <link> so it lands without a full
// page reload. Failures are logged, not thrown — a broken $style must not take
// dev.sync down with it.
// hyper-code2: a sheet whose inputs did not change (same modules, same .css, no class it lacks) is left
// as it is — an ordinary function edit costs a file walk, not 18 Tailwind runs. `full` forces them all.
/**
 * Recompiles the stylesheets a hot reload made stale and tells open tabs to re-fetch them
 *
 * Use after code, route, style or module changes. A sheet is rebuilt with Tailwind when the module set, its style file or any scanned .css changed, or a changed file uses a valid class the sheet lacks; otherwise it is kept. Calls during a running pass ask for one more pass. Failures are logged, never thrown.
 * @param opts.full Rebuild every sheet with Tailwind even when none looks stale. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Rebuild every sheet with Tailwind even when none looks stale. @default false */
    full?: boolean;
} = {}): Promise<void> {
    // hyper-code2: one rebuild at a time. A call made while one runs only asks for one more pass
    // after it, so a burst of saves costs two rebuilds, not one Tailwind per sheet per save.
    const st = ((ctx.state.procs as any).stylesRebuild ??= { running: null, again: false, full: false, pass: 0 }) as { running: Promise<void> | null; again: boolean; full: boolean; pass: number };
    if (opts?.full) st.full = true;
    if (st.running) { st.again = true; return st.running; }
    st.running = (async () => {
        try {
            do {
                st.again = false;
                st.pass++;
                const full = st.full;
                st.full = false;
                const counters = ((ctx.state.procs as any).stylesCounters ??= { tailwind: 0, skipped: 0 });
                const before = counters.tailwind;
                for (const style of ctx.state.procs?.styles ?? []) {
                    try { await ctx.fns.procs.styles.build({ abs: style.abs, key: style.key, force: true, ifStale: !full }); }
                    catch (error: any) { ctx.fns.procs.log.warn({ event: "styles.build", msg: String(error?.message ?? error) }); }
                }
                // Tabs re-fetch only when a sheet was actually recompiled.
                if (counters.tailwind !== before) ctx.fns.procs.events.emit({ event: { type: "styles" } });
            } while (st.again);
        } finally { st.running = null; }
    })();
    return st.running;
}
