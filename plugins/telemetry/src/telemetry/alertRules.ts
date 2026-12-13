// Default alert rules for process samples, plus overrides from config. Rules
// are data, not code: `metric` names one of a fixed set of extractors in
// alertsEval, so a config change can tune thresholds but never run anything.

/**
 * List the active process alert rules: built-in defaults merged with config overrides by id.
 *
 * Kinds: `level` — the value stays past `threshold` for `forMin` minutes and
 * clears once it stays on the other side of `clear` for `clearMin`; `growth` —
 * the value rose by `threshold` (bytes) or by `ratio`× against its minimum over
 * the last `windowMin` minutes within the same process id. Override any field
 * through config `alertRules` (JSON array of partial rules with their `id`);
 * `enabled: false` turns one rule off.
 */
export default function (ctx: Context, _session: Session | null, _opts?: {}): types.telemetry.AlertRule[] {
    const GB = 1024 ** 3;
    const defaults: types.telemetry.AlertRule[] = [
        { id: "hyper.cpu", title: "Hyper CPU", scope: "process", kind: "level", metric: "cpuPct", op: ">=", threshold: 90, clear: 60, forMin: 10, clearMin: 5, cooldownMin: 60, unit: "% core" },
        { id: "hyper.rss", title: "Hyper RSS (OS)", scope: "process", kind: "level", metric: "osRss", op: ">=", threshold: 8 * GB, clear: 6 * GB, forMin: 5, clearMin: 5, cooldownMin: 60, unit: "bytes" },
        { id: "hyper.rss.growth", title: "Sharp Hyper memory growth", scope: "process", kind: "growth", metric: "osRss", op: ">=", threshold: 2 * GB, clear: 1 * GB, windowMin: 30, forMin: 2, clearMin: 5, cooldownMin: 60, unit: "bytes" },
        { id: "hyper.asyncgen.growth", title: "AsyncFunctionGenerator growth", scope: "process", kind: "growth", metric: "asyncGenerators", op: ">=", ratio: 3, minValue: 2000, threshold: 0, clear: 0, clearRatio: 2, windowMin: 60, forMin: 5, clearMin: 10, cooldownMin: 60, unit: "count" },
        { id: "hyper.promises", title: "Live Promises", scope: "process", kind: "level", metric: "promises", op: ">=", threshold: 500_000, clear: 300_000, forMin: 10, clearMin: 5, cooldownMin: 60, unit: "count" },
        { id: "machine.cpu", title: "Machine CPU", scope: "machine", kind: "level", metric: "sysCpuPct", op: ">=", threshold: 90, clear: 70, forMin: 15, clearMin: 5, cooldownMin: 60, unit: "%" },
        { id: "machine.memfree", title: "Machine free RAM", scope: "machine", kind: "level", metric: "sysMemFreePct", op: "<=", threshold: 5, clear: 8, forMin: 10, clearMin: 5, cooldownMin: 60, unit: "%" },
        { id: "machine.disk", title: "Free disk (.runtime volume)", scope: "machine", kind: "level", metric: "sysDiskFreePct", op: "<=", threshold: 5, clear: 6, forMin: 5, clearMin: 5, cooldownMin: 60, unit: "%" },
        { id: "machine.gpu", title: "Machine GPU", scope: "machine", kind: "level", metric: "gpuDevicePct", op: ">=", threshold: 95, clear: 80, forMin: 15, clearMin: 5, cooldownMin: 60, unit: "%" },
    ];
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    let overrides: Array<Partial<types.telemetry.AlertRule> & { id: string }> = [];
    try {
        const raw = String(config.alertRules ?? "").trim();
        if (raw) overrides = JSON.parse(raw);
    } catch (error: any) {
        ctx.fns.procs.log.warn({ event: "telemetry.alerts.badRules", msg: String(error?.message ?? error) });
    }
    return defaults.map(rule => ({ ...rule, ...(overrides.find(o => o?.id === rule.id) ?? {}) }));
}
