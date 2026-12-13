// One process/machine alert rule. See telemetry.alertRules for the defaults.
export type AlertRule = {
    id: string;
    title: string;
    /** process = keyed by pid (a restart starts it over); machine = one per host. */
    scope: "process" | "machine";
    /** level: value past threshold; growth: rise against the window minimum within one pid. */
    kind: "level" | "growth";
    metric: "cpuPct" | "osRss" | "heapUsed" | "promises" | "asyncGenerators" | "sysCpuPct" | "sysMemFreePct" | "sysDiskFreePct" | "gpuDevicePct";
    op: ">=" | "<=";
    /** level: the bound; growth: absolute rise (0 = use ratio). */
    threshold: number;
    /** level: the bound to return past before it clears (hysteresis); growth: rise below which it clears. */
    clear: number;
    /** growth: value / window minimum that fires. */
    ratio?: number;
    /** growth: ratio below which it clears. */
    clearRatio?: number;
    /** growth: ignore while the value is below this. */
    minValue?: number;
    /** growth: minutes to look back for the minimum. */
    windowMin?: number;
    /** Minutes the condition must hold before firing. */
    forMin: number;
    /** Minutes the clear condition must hold before recovering. */
    clearMin: number;
    /** Minutes after a recovery before the same rule may fire again. */
    cooldownMin: number;
    unit: string;
    enabled?: boolean;
};
