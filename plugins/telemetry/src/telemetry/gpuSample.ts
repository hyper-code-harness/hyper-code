// Machine-wide GPU load on Apple Silicon, read from the AGX accelerator's
// PerformanceStatistics through ioreg — no sudo, no powermetrics. This is the
// whole GPU, never "Hyper's GPU": the process does not render, and macOS gives
// no per-process figure without root.

/**
 * Read system GPU utilization (device, renderer, tiler %) and GPU memory in use via ioreg.
 *
 * Returns null when ioreg is missing, the machine has no AGX GPU, or the read
 * exceeds the timeout — a gap on the chart, never an error.
 *
 * @param opts.timeoutMs Kill ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000
 */
export default async function (_ctx: Context, _session: Session | null, opts?: {
    /** Kill ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000 */
    timeoutMs?: number;
}): Promise<{ devicePct: number; rendererPct: number; tilerPct: number; memInUse: number | null } | null> {
    if (process.platform !== "darwin") return null;
    const timeoutMs = Math.max(100, Math.min(Number(opts?.timeoutMs ?? 2000), 10_000));
    try {
        const proc = Bun.spawn(["ioreg", "-r", "-d", "1", "-c", "AGXAccelerator"], { stdout: "pipe", stderr: "ignore" });
        const killer = setTimeout(() => proc.kill(), timeoutMs);
        const text = await new Response(proc.stdout).text();
        clearTimeout(killer);
        await proc.exited;
        const block = text.match(/"PerformanceStatistics" = \{([^}]*)\}/)?.[1];
        if (!block) return null;
        const num = (key: string) => {
            const m = block.match(new RegExp(`"${key.replace(/[%()]/g, c => `\\${c}`)}"=(\\d+)`));
            return m ? Number(m[1]) : null;
        };
        const device = num("Device Utilization %");
        if (device == null) return null;
        return {
            devicePct: device,
            rendererPct: num("Renderer Utilization %") ?? 0,
            tilerPct: num("Tiler Utilization %") ?? 0,
            memInUse: num("In use system memory"),
        };
    } catch {
        return null; // ioreg unavailable: a skipped point, not a failure
    }
}
