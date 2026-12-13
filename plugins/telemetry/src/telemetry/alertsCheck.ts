// Run every alert rule after each minute sample. No LLM is involved per
// sample: this is plain code; an agent is woken only on an edge (fire or
// recover). State is a small JSON file next to the samples, written BEFORE the
// wake is queued, so a restart never repeats a message; if queueing fails the
// state is rolled back and the next minute tries again.
import { readFile, writeFile, rename } from "node:fs/promises";

const GAP_ALERT_MIN = 5; // the collector was silent this long → one message on resume

/**
 * Evaluate process/machine alert rules on the recorded samples and wake the on-call agent on fire and recovery edges.
 *
 * Also reports, once, a collection gap longer than 5 minutes (server down or
 * collector stalled) when sampling resumes. `dryRun` evaluates against the
 * saved state without saving it and without waking anyone — the safe way to
 * check what would fire right now.
 *
 * @param opts.dryRun Evaluate only: no state change, no messages. @default false
 * @param opts.now Evaluation time, epoch ms (tests). @default Date.now()
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Evaluate only: no state change, no messages. @default false */
    dryRun?: boolean;
    /** Evaluation time, epoch ms (tests). @default Date.now() */
    now?: number;
}): Promise<{
    enabled: boolean;
    to: string;
    rules: Array<{ id: string; status: "ok" | "firing"; value: number | null; transition: "fire" | "recover" | null; reason: string | null }>;
    gap: { minutes: number; reported: boolean } | null;
    sent: number;
}> {
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const now = opts?.now ?? Date.now();
    const to = String(config.alertTo ?? "").trim();
    const enabled = config.alertsEnabled !== false && !!to;
    const dry = opts?.dryRun === true || !enabled;
    const rules = ctx.fns.telemetry.alertRules({});
    const lookbackMin = Math.max(60, ...rules.map(r => (r.windowMin ?? 0) + Math.max(r.forMin, r.clearMin) + 5));
    const points = await ctx.fns.telemetry.processHistory({ hours: Math.ceil(lookbackMin / 60) + 1 });

    const file = `${ctx.fns.telemetry.processDir({})}/alerts.json`;
    const saved = await readFile(file, "utf8").then(t => JSON.parse(t)).catch(() => ({})) as {
        rules?: Record<string, types.telemetry.AlertState>;
        gapReportedTs?: string;
    };
    const next = { rules: { ...(saved.rules ?? {}) }, gapReportedTs: saved.gapReportedTs };

    const out: Array<{ id: string; status: "ok" | "firing"; value: number | null; transition: "fire" | "recover" | null; reason: string | null }> = [];
    const messages: string[] = [];
    const view = (rule: types.telemetry.AlertRule) => {
        const v = rule.metric === "gpuDevicePct" ? "gpu" : ["osRss", "heapUsed", "promises", "asyncGenerators", "sysMemFreePct"].includes(rule.metric) ? "memory" : "cpu";
        return ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: v, hours: 24 } });
    };
    const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { hour12: false });
    const last = points.at(-1);

    for (const rule of rules) {
        const result = ctx.fns.telemetry.alertsEval({ rule, points, state: next.rules[rule.id] ?? null, now });
        next.rules[rule.id] = result.state;
        const t = result.transition;
        out.push({ id: rule.id, status: result.state.status, value: result.state.value ?? null, transition: t?.kind ?? null, reason: t?.reason ?? null });
        if (!t) continue;
        const bound = rule.kind === "growth"
            ? (rule.ratio ? `×${rule.ratio} over the minimum in ${rule.windowMin} min` : `+${fmt(rule.threshold, rule.unit)} in ${rule.windowMin} min`)
            : `${rule.op} ${fmt(rule.threshold, rule.unit)}`;
        const scope = rule.scope === "process" ? `Hyper pid ${last?.pid}` : "machine";
        messages.push(t.kind === "fire"
            ? `🔴 ALERT ${rule.title} (${rule.id}): ${t.reason}; threshold ${bound} for at least ${rule.forMin} min. ${scope}, ${when(now)}. View: ${view(rule)}`
            : `🟢 RECOVERED ${rule.title} (${rule.id}): ${t.reason || "value returned"}; clear ${rule.kind === "level" ? `${rule.op === ">=" ? "<" : ">"} ${fmt(rule.clear, rule.unit)}` : "on growth rollback"} for ${rule.clearMin} min. ${scope}, ${when(now)}. View: ${view(rule)}`);
    }

    // A hole in the samples: say so once, when sampling is back.
    let gap: { minutes: number; reported: boolean } | null = null;
    for (let i = points.length - 1; i > 0; i--) {
        const a = Date.parse(points[i - 1]!.ts), b = Date.parse(points[i]!.ts);
        if (b - a <= GAP_ALERT_MIN * 60_000) continue;
        const minutes = Math.round((b - a) / 60_000);
        const already = next.gapReportedTs != null && next.gapReportedTs >= points[i]!.ts;
        gap = { minutes, reported: already };
        if (!already) {
            next.gapReportedTs = points[i]!.ts;
            const restart = points[i]!.pid !== points[i - 1]!.pid ? `, restart pid ${points[i - 1]!.pid} → ${points[i]!.pid}` : ", same pid (sampler or event loop stalled)";
            messages.push(`⚪ SAMPLING GAP ${minutes} min: from ${when(a)} to ${when(b)}${restart}. View: ${ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: "cpu", hours: 24 } })}`);
        }
        break;
    }

    let sent = 0;
    if (!dry) {
        const tmp = `${file}.tmp`;
        await writeFile(tmp, JSON.stringify(next, null, 1));
        await rename(tmp, file);
        if (messages.length) {
            try {
                await ctx.fns.agent.wake({
                    id: to,
                    inMs: 1000,
                    prompt: `[telemetry alert] ${messages.join("\n")}\n\nRules: telemetry.alertRules, state: ${file}, dry run without sending: telemetry.alertsCheck({ dryRun: true }).`,
                });
                sent = messages.length;
            } catch (error: any) {
                // Could not queue: put the old state back so the edge is seen again next minute.
                await writeFile(tmp, JSON.stringify(saved, null, 1));
                await rename(tmp, file);
                ctx.fns.procs.log.warn({ event: "telemetry.alerts.notifyFailed", msg: String(error?.message ?? error), to });
            }
        }
    }
    return { enabled, to, rules: out, gap, sent };
}

function fmt(v: number, unit: string): string {
    if (unit === "bytes") return `${(v / 1024 ** 3).toFixed(1)} GB`;
    return `${Math.round(v * 10) / 10} ${unit}`;
}
