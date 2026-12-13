// Stop the maintenance timer. Pages are plain files; nothing else to release.
/**
 * Stop telemetry storage maintenance and release its timer.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}) {
    await ctx.fns.telemetry.processTimer({ stop: true }).catch(() => undefined);
    await ctx.fns.telemetry.collectorStart({ stop: true }).catch(() => undefined);
    const state = (ctx.state as any)?.telemetry as { timer?: ReturnType<typeof setInterval> } | undefined;
    if (state?.timer) clearInterval(state.timer);
}
