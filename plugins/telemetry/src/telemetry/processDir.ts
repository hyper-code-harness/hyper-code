// Where process samples live, next to the span tiers.
/**
 * Resolve the directory holding daily process-sample NDJSON files.
 */
export default function (ctx: Context, _session: Session | null, _opts?: {}): string {
    return `${ctx.fns.procs.project.runtimeDir({})}/telemetry/process`;
}
