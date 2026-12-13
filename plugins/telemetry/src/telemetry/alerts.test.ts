import { expect, test, describe } from "bun:test";
import alertsEval from "./alertsEval";
import alertsCheck from "./alertsCheck";
import alertRules from "./alertRules";
import processDir from "./processDir";
import processHistory from "./processHistory";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GB = 1024 ** 3;
const T0 = Date.parse("2026-12-13T10:00:00Z");

function pt(min: number, over: Record<string, any> = {}, sys: Record<string, any> = {}): types.telemetry.ProcessPoint {
    return {
        ts: new Date(T0 + min * 60_000).toISOString(), pid: 100, startedAt: "2026-12-13T09:00:00.000Z", uptimeSec: 3600,
        cpuPct: 20, osRss: 3 * GB, bunRss: GB, heapUsed: GB, heapTotal: GB, external: 0, arrayBuffers: 0,
        jscHeap: GB, jscExtra: 0, objects: 1e6, promises: 1000, asyncGenerators: 500, agents: 5, activeSpans: 1,
        sys: { cores: 10, cpuPct: 20, load1: 2, memFree: 200 * GB, memTotal: 512 * GB, diskFreePct: 50, gpu: { devicePct: 10, rendererPct: 10, tilerPct: 10, memInUse: GB }, ...sys },
        ...over,
    } as types.telemetry.ProcessPoint;
}
const rule = (id: string) => alertRules({ fns: { procs: { config: { resolve: () => ({ alertRules: "" }) }, log: { warn() {} } } } } as any, null).find(r => r.id === id)!;

/** Run a series minute by minute, carrying state, collecting transitions. */
function play(ruleId: string, series: types.telemetry.ProcessPoint[]) {
    const r = rule(ruleId);
    let state: types.telemetry.AlertState | null = null;
    const events: Array<{ at: number; kind: string }> = [];
    series.forEach((p, i) => {
        const now = Date.parse(p.ts) + 1000;
        const out = alertsEval(null as any, null, { rule: r, points: series.slice(0, i + 1), state, now });
        state = out.state;
        if (out.transition) events.push({ at: i, kind: out.transition.kind });
    });
    return { events, state: state as types.telemetry.AlertState | null };
}

describe("alert evaluation", () => {
    test("quiet data never alerts", () => {
        for (const r of ["hyper.cpu", "hyper.rss", "hyper.rss.growth", "hyper.asyncgen.growth", "hyper.promises", "machine.cpu", "machine.memfree", "machine.disk", "machine.gpu"]) {
            expect(play(r, Array.from({ length: 120 }, (_, i) => pt(i))).events).toEqual([]);
        }
    });

    test("fires once after forMin, not before; holds without repeating", () => {
        const s = Array.from({ length: 30 }, (_, i) => pt(i, { cpuPct: i >= 5 ? 95 : 20 }));
        const { events } = play("hyper.cpu", s);
        expect(events).toEqual([{ at: 15, kind: "fire" }]); // 95% from minute 5, 10 minutes later
    });

    test("a short spike below forMin does not fire", () => {
        const s = Array.from({ length: 40 }, (_, i) => pt(i, { cpuPct: i >= 5 && i < 12 ? 99 : 20 }));
        expect(play("hyper.cpu", s).events).toEqual([]);
    });

    test("hysteresis: dropping between clear and threshold does not recover", () => {
        const s = Array.from({ length: 60 }, (_, i) => pt(i, { cpuPct: i < 20 ? 95 : 75 }));
        expect(play("hyper.cpu", s).events.map(e => e.kind)).toEqual(["fire"]);
    });

    test("recovers once below clear for clearMin, then respects cooldown", () => {
        // over 0–19, under 20–39 (recover ~25), over again 40–79 (cooldown 60 min from recovery → no second fire before 85)
        const s = Array.from({ length: 80 }, (_, i) => pt(i, { cpuPct: i < 20 || i >= 40 ? 95 : 10 }));
        const { events } = play("hyper.cpu", s);
        expect(events.map(e => e.kind)).toEqual(["fire", "recover"]);
        expect(events[1]!.at).toBe(25);
    });

    test("missing metric neither fires nor recovers", () => {
        const s = Array.from({ length: 40 }, (_, i) => pt(i, {}, { gpu: null }));
        expect(play("machine.gpu", s).events).toEqual([]);
        const firing = Array.from({ length: 40 }, (_, i) => pt(i, { cpuPct: i < 20 ? 95 : null }));
        expect(play("hyper.cpu", firing).events.map(e => e.kind)).toEqual(["fire"]);
    });

    test("a gap in samples breaks the streak instead of counting as a breach", () => {
        const s = [...Array.from({ length: 6 }, (_, i) => pt(i, { cpuPct: 95 })), ...Array.from({ length: 6 }, (_, i) => pt(20 + i, { cpuPct: 95 }))];
        expect(play("hyper.cpu", s).events).toEqual([]);
    });

    test("stale data (collector silent) never fires", () => {
        const series = Array.from({ length: 20 }, (_, i) => pt(i, { cpuPct: 99 }));
        const out = alertsEval(null as any, null, { rule: rule("hyper.cpu"), points: series, state: null, now: T0 + 60 * 60_000 });
        expect(out.transition).toBeNull();
    });

    test("RSS growth within one pid fires; a restart is not growth", () => {
        const grow = Array.from({ length: 30 }, (_, i) => pt(i, { osRss: 3 * GB + i * 0.15 * GB }));
        expect(play("hyper.rss.growth", grow).events.map(e => e.kind)).toEqual(["fire"]);
        const restart = Array.from({ length: 30 }, (_, i) => i < 15 ? pt(i, { osRss: 1 * GB }) : pt(i, { pid: 200, osRss: 4 * GB }));
        expect(play("hyper.rss.growth", restart).events).toEqual([]);
    });

    test("AsyncFunctionGenerator ×3 within one pid fires only above minValue", () => {
        const small = Array.from({ length: 60 }, (_, i) => pt(i, { asyncGenerators: 100 + i * 20 })); // ×13 but < 2000
        expect(play("hyper.asyncgen.growth", small).events).toEqual([]);
        const big = Array.from({ length: 60 }, (_, i) => pt(i, { asyncGenerators: 1000 + i * 100 }));
        expect(play("hyper.asyncgen.growth", big).events.map(e => e.kind)).toEqual(["fire"]);
    });

    test("restart while firing closes the alert once and does not re-fire on the new pid", () => {
        const s = Array.from({ length: 40 }, (_, i) => i < 20 ? pt(i, { osRss: 9 * GB }) : pt(i, { pid: 200, osRss: 2 * GB }));
        const { events } = play("hyper.rss", s);
        expect(events.map(e => e.kind)).toEqual(["fire", "recover"]);
        expect(events[1]!.at).toBe(20);
    });

    test("machine disk and free memory use <= with hysteresis", () => {
        const s = Array.from({ length: 30 }, (_, i) => pt(i, {}, { diskFreePct: i < 15 ? 4 : 5.5 }));
        expect(play("machine.disk", s).events.map(e => e.kind)).toEqual(["fire"]); // 5.5% is between 5 and 6
    });
});

describe("alert check: state, delivery, no duplicates", () => {
    async function makeCtx(config: Record<string, any> = {}) {
        const runtime = await mkdtemp(join(tmpdir(), "telalert-"));
        const woken: any[] = [];
        const ctx: any = {
            state: {},
            fns: {
                procs: {
                    project: { runtimeDir: () => runtime },
                    config: { resolve: () => ({ alertTo: "cgnt", alertsEnabled: true, alertRules: "", ...config }) },
                    log: { info() {}, warn() {} },
                },
                rpc: { url: ({ fn, params }: any) => `/rpc/${fn}?${encodeURIComponent(JSON.stringify(params))}` },
                agent: { wake: async (o: any) => { if (config.failWake) throw new Error("down"); woken.push(o); return { id: "j", nextAt: 0, hint: "" }; } },
                telemetry: {} as any,
            },
        };
        const bind = (fn: any) => (opts: any = {}) => fn(ctx, null, opts);
        Object.assign(ctx.fns.telemetry, {
            processDir: bind(processDir), processHistory: bind(processHistory), alertRules: bind(alertRules), alertsEval: bind(alertsEval),
        });
        const write = async (points: types.telemetry.ProcessPoint[]) => {
            const dir = processDir(ctx, null);
            await mkdir(dir, { recursive: true });
            const byDay: Record<string, string> = {};
            for (const p of points) byDay[p.ts.slice(0, 10)] = (byDay[p.ts.slice(0, 10)] ?? "") + JSON.stringify(p) + "\n";
            for (const [day, text] of Object.entries(byDay)) await writeFile(`${dir}/${day}.ndjson`, text);
        };
        return { ctx, woken, write, runtime };
    }
    // Samples ending "now" so processHistory's real-clock window includes them.
    const recent = (n: number, f: (i: number) => Record<string, any>) => {
        const end = Date.now();
        return Array.from({ length: n }, (_, i) => ({ ...pt(0, f(i)), ts: new Date(end - (n - 1 - i) * 60_000).toISOString() }));
    };

    test("quiet history sends nothing", async () => {
        const { ctx, woken, write } = await makeCtx();
        await write(recent(90, () => ({})));
        const r = await alertsCheck(ctx, null, {});
        expect(r.sent).toBe(0);
        expect(woken).toEqual([]);
    });

    test("fire is sent once with fact, threshold, pid and view link; a second check is silent", async () => {
        const { ctx, woken, write } = await makeCtx();
        await write(recent(20, () => ({ osRss: 9 * GB })));
        const first = await alertsCheck(ctx, null, {});
        expect(first.sent).toBe(1);
        expect(woken[0].id).toBe("cgnt");
        expect(woken[0].prompt).toContain("ALERT Hyper RSS");
        expect(woken[0].prompt).toContain("9.0 GB");
        expect(woken[0].prompt).toContain(">= 8.0 GB");
        expect(woken[0].prompt).toContain("pid 100");
        expect(woken[0].prompt).toContain("/rpc/telemetry.resources");
        const second = await alertsCheck(ctx, null, {}); // e.g. after a restart: state is on disk
        expect(second.sent).toBe(0);
        expect(woken).toHaveLength(1);
    });

    test("dryRun reports but neither saves nor wakes", async () => {
        const { ctx, woken, write } = await makeCtx();
        await write(recent(20, () => ({ osRss: 9 * GB })));
        const dry = await alertsCheck(ctx, null, { dryRun: true });
        expect(dry.rules.find(r => r.id === "hyper.rss")!.transition).toBe("fire");
        expect(woken).toEqual([]);
        expect((await alertsCheck(ctx, null, {})).sent).toBe(1); // still an edge: dry run did not consume it
    });

    test("failed delivery keeps the edge for the next minute", async () => {
        const { ctx, write, runtime } = await makeCtx({ failWake: true });
        await write(recent(20, () => ({ osRss: 9 * GB })));
        expect((await alertsCheck(ctx, null, {})).sent).toBe(0);
        const state = JSON.parse(await readFile(`${runtime}/telemetry/process/alerts.json`, "utf8"));
        expect(state.rules?.["hyper.rss"]?.status ?? "ok").toBe("ok");
    });

    test("a collection gap is reported once", async () => {
        const { ctx, woken, write } = await makeCtx();
        const end = Date.now();
        const pts = [...Array.from({ length: 5 }, (_, i) => ({ ...pt(0), ts: new Date(end - (40 - i) * 60_000).toISOString() })),
            ...Array.from({ length: 5 }, (_, i) => ({ ...pt(0), ts: new Date(end - (4 - i) * 60_000).toISOString() }))];
        await write(pts);
        const a = await alertsCheck(ctx, null, {});
        expect(a.gap?.minutes).toBeGreaterThanOrEqual(30);
        expect(woken).toHaveLength(1);
        expect(woken[0].prompt).toContain("SAMPLING GAP");
        await alertsCheck(ctx, null, {});
        expect(woken).toHaveLength(1);
    });

    test("no recipient → disabled, nothing sent", async () => {
        const { ctx, woken, write } = await makeCtx({ alertTo: "" });
        await write(recent(20, () => ({ osRss: 9 * GB })));
        const r = await alertsCheck(ctx, null, {});
        expect(r.enabled).toBe(false);
        expect(woken).toEqual([]);
    });
});
