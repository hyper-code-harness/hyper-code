// Read process samples back for a time window. A week is ~10k small lines in
// at most eight day files, so plain file reads beat starting DuckDB.
import { readdir, readFile } from "node:fs/promises";

/**
 * Read process samples (Hyper process + machine) recorded in the last N hours, oldest first.
 *
 * Skips unreadable lines, so a half-written last line after a crash costs one
 * point, not the page.
 *
 * @param opts.hours Window ending now, in hours. @default 24 @minimum 1 @maximum 720
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Window ending now, in hours. @default 24 @minimum 1 @maximum 720 */
    hours?: number;
}): Promise<types.telemetry.ProcessPoint[]> {
    const hours = Math.max(1, Math.min(Number(opts?.hours ?? 24), 720));
    const from = Date.now() - hours * 3_600_000;
    const firstDay = new Date(from).toISOString().slice(0, 10);
    const dir = ctx.fns.telemetry.processDir({});
    const names = (await readdir(dir).catch(() => [] as string[]))
        .filter(name => /^\d{4}-\d{2}-\d{2}\.ndjson$/.test(name) && name.slice(0, 10) >= firstDay)
        .sort();
    const out: types.telemetry.ProcessPoint[] = [];
    for (const name of names) {
        const text = await readFile(`${dir}/${name}`, "utf8").catch(() => "");
        for (const line of text.split("\n")) {
            if (!line) continue;
            try {
                const point = JSON.parse(line) as types.telemetry.ProcessPoint;
                if (Date.parse(point.ts) >= from) out.push(point);
            } catch { continue; /* torn line after a crash */ }
        }
    }
    return out.sort((a, b) => a.ts.localeCompare(b.ts));
}
