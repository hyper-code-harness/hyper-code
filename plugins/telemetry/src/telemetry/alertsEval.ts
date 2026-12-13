// The decision behind process alerts, with no I/O: given a rule, the recent
// samples and the rule's previous state, say what the state is now and whether
// that is a transition worth a message. Everything that could cause a false
// message is decided here, so the tests exercise exactly this.
//
// Guards against false alarms:
// - a condition must HOLD for forMin minutes, measured on actual samples that
//   cover that span with no hole longer than MAX_HOLE — a gap never counts as
//   "still over the threshold", and a missing metric (null) is neither a
//   breach nor a recovery;
// - process-scope rules only look at samples of the current pid, so a restart
//   is not a "growth" and does not inherit the previous process's breach;
// - firing → ok needs the value back past `clear` (hysteresis) for clearMin;
// - after a recovery the rule stays quiet for cooldownMin.

type Point = types.telemetry.ProcessPoint;
type Rule = types.telemetry.AlertRule;
type State = types.telemetry.AlertState;

const MAX_HOLE_MS = 150_000; // > two missed minute-samples breaks a streak

/**
 * Evaluate one alert rule over recent samples and return the new state plus a fire/recover transition, if any.
 *
 * Pure: no clock (pass `now`), no files, no messages. A transition is only
 * reported on an edge (ok → firing, firing → ok), never on every sample.
 *
 * @param opts.rule The rule to evaluate.
 * @param opts.points Recent samples, oldest first, covering at least windowMin + forMin minutes.
 * @param opts.state The rule's previous state, or null if it never ran.
 * @param opts.now Evaluation time, epoch ms.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** The rule to evaluate. */
    rule: Rule;
    /** Recent samples, oldest first, covering at least windowMin + forMin minutes. */
    points: Point[];
    /** The rule's previous state, or null if it never ran. */
    state: State | null;
    /** Evaluation time, epoch ms. */
    now: number;
}): { state: State; transition: null | { kind: "fire" | "recover"; value: number | null; reason: string } } {
    const { rule, now } = opts;
    const last = opts.points.at(-1);
    const key = rule.scope === "process" ? `pid:${last?.pid ?? "?"}` : "machine";
    let state: State = opts.state ? { ...opts.state } : { ruleId: rule.id, status: "ok", key, since: now };

    if (rule.enabled === false || !last) return { state, transition: null };

    // A new process: the old one's alert is over — close it, say so once.
    if (rule.scope === "process" && state.key !== key) {
        const wasFiring = state.status === "firing";
        state = { ruleId: rule.id, status: "ok", key, since: now, lastClearedAt: wasFiring ? now : state.lastClearedAt };
        if (wasFiring) return { state, transition: { kind: "recover", value: null, reason: `process restarted (${opts.state?.key} → ${key})` } };
    }

    // Samples that belong to this key, newest last.
    const points = rule.scope === "process" ? opts.points.filter(p => p.pid === last.pid) : opts.points;
    const value = (p: Point) => metric(rule, p);
    const times = points.map(p => Date.parse(p.ts));

    // For growth rules the reading at i is the rise against the window minimum before it.
    const reading = (i: number): number | null => {
        const v = value(points[i]!);
        if (v == null) return null;
        if (rule.kind === "level") return v;
        const from = times[i]! - (rule.windowMin ?? 30) * 60_000;
        let min: number | null = null;
        for (let j = i; j >= 0 && times[j]! >= from; j--) {
            const w = value(points[j]!);
            if (w != null && (min == null || w < min)) min = w;
        }
        if (min == null) return null;
        if (rule.ratio) return min > 0 ? v / min : null;
        return v - min;
    };
    const breach = (i: number) => {
        const r = reading(i);
        if (r == null) return null;
        if (rule.kind === "growth") {
            const v = value(points[i]!)!;
            if (rule.minValue != null && v < rule.minValue) return false;
            return rule.ratio ? r >= rule.ratio : r >= rule.threshold;
        }
        return rule.op === ">=" ? r >= rule.threshold : r <= rule.threshold;
    };
    const recovered = (i: number) => {
        const r = reading(i);
        if (r == null) return null;
        if (rule.kind === "growth") return rule.ratio ? r < (rule.clearRatio ?? rule.ratio) : r < rule.clear;
        return rule.op === ">=" ? r < rule.clear : r > rule.clear;
    };

    // Does `test` hold on every sample over the last `minutes`, with samples
    // actually covering that span? null readings break the streak.
    const holds = (test: (i: number) => boolean | null, minutes: number) => {
        const need = Math.max(1, minutes) * 60_000;
        const end = times.length - 1;
        if (end < 0 || now - times[end]! > MAX_HOLE_MS) return false; // stale: the collector is silent
        let i = end;
        while (i >= 0) {
            if (test(i) !== true) return false;
            if (times[end]! - times[i]! >= need - 30_000) return true;
            if (i > 0 && times[i]! - times[i - 1]! > MAX_HOLE_MS) return false;
            i--;
        }
        return false;
    };

    const current = reading(points.length - 1);
    if (state.status === "ok") {
        const cooling = state.lastClearedAt != null && now - state.lastClearedAt < rule.cooldownMin * 60_000;
        if (!cooling && holds(breach, rule.forMin)) {
            state = { ...state, status: "firing", key, since: now, lastFiredAt: now, value: current };
            return { state, transition: { kind: "fire", value: current, reason: describe(rule, current) } };
        }
        return { state, transition: null };
    }
    if (holds(recovered, rule.clearMin)) {
        state = { ...state, status: "ok", key, since: now, lastClearedAt: now, value: current };
        return { state, transition: { kind: "recover", value: current, reason: describe(rule, current) } };
    }
    return { state: { ...state, value: current ?? state.value }, transition: null };
}

function metric(rule: Rule, p: Point): number | null {
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    switch (rule.metric) {
        case "cpuPct": return n(p.cpuPct);
        case "osRss": return n(p.osRss);
        case "heapUsed": return n(p.heapUsed);
        case "promises": return n(p.promises);
        case "asyncGenerators": return n(p.asyncGenerators);
        case "sysCpuPct": return n(p.sys?.cpuPct);
        case "sysMemFreePct": return p.sys?.memTotal ? (p.sys.memFree / p.sys.memTotal) * 100 : null;
        case "sysDiskFreePct": return n(p.sys?.diskFreePct);
        case "gpuDevicePct": return n(p.sys?.gpu?.devicePct);
    }
}

function describe(rule: Rule, value: number | null): string {
    if (value == null) return "";
    if (rule.kind === "growth") return rule.ratio ? `×${value.toFixed(1)} over the minimum in ${rule.windowMin} min` : `+${fmt(value, rule.unit)} in ${rule.windowMin} min`;
    return fmt(value, rule.unit);
}

function fmt(v: number, unit: string): string {
    if (unit === "bytes") return `${(v / 1024 ** 3).toFixed(1)} GB`;
    return `${Math.round(v * 10) / 10} ${unit}`;
}
