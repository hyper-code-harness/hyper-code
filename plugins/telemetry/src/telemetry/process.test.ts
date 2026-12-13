import { expect, test, describe } from "bun:test";
import resourcesModel from "./resourcesModel";
import resourcesDraw from "./resourcesDraw";
import processHistory from "./processHistory";
import processRecord from "./processRecord";
import processSample from "./processSample";
import processTimer from "./processTimer";
import processDir from "./processDir";
import { mkdtemp, readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GB = 1024 ** 3;
const NOW = Date.parse("2026-12-13T12:00:00Z");

function point(minAgo: number, over: Record<string, any> = {}): types.telemetry.ProcessPoint {
    const ts = new Date(NOW - minAgo * 60_000).toISOString();
    return {
        ts, pid: 100, startedAt: "2026-12-13T00:00:00.000Z", uptimeSec: 3600,
        cpuPct: 50, osRss: 3 * GB, bunRss: 0.5 * GB, heapUsed: 1 * GB, heapTotal: GB, external: 0.2 * GB,
        arrayBuffers: 0, jscHeap: GB, jscExtra: 0.2 * GB, objects: 1e6, promises: 1000, asyncGenerators: 10,
        agents: 5, activeSpans: 2,
        sys: { cores: 10, cpuPct: 30, load1: 4, memFree: 200 * GB, memTotal: 512 * GB, gpu: { devicePct: 20, rendererPct: 18, tilerPct: 19, memInUse: GB } },
        ...over,
    } as types.telemetry.ProcessPoint;
}

async function makeCtx(config: Record<string, any> = {}) {
    const runtime = await mkdtemp(join(tmpdir(), "telproc-"));
    const refreshed: string[] = [];
    const ctx: any = {
        state: { agent: { a: {}, b: {} }, procs: { telemetry: { active: new Map([["s", {}]]) } } },
        fns: {
            procs: {
                project: { runtimeDir: () => runtime },
                config: { resolve: () => ({ processSampleMs: 60_000, processRetentionDays: 8, processHeapStats: false, ...config }) },
                log: { info: () => undefined, warn: () => undefined },
                events: { refresh: ({ topic }: any) => refreshed.push(topic) },
            },
            telemetry: {} as any,
        },
    };
    const bind = (fn: any) => (opts: any = {}) => fn(ctx, null, opts);
    Object.assign(ctx.fns.telemetry, {
        processDir: bind(processDir), processSample: bind(processSample), processRecord: bind(processRecord),
        processHistory: bind(processHistory), gpuSample: async () => null, collectorSnapshot: async () => ({ snapshot: null, ageMs: null, running: false, kicked: false }), alertsCheck: async () => ({ sent: 0 }),
    });
    return { ctx, runtime, refreshed };
}

describe("process samples", () => {
    test("sample keeps Hyper and machine apart and has both RSS figures", async () => {
        const { ctx } = await makeCtx();
        const first = await ctx.fns.telemetry.processSample({ heapStats: false });
        expect(first.pid).toBe(process.pid);
        expect(first.cpuPct).toBeNull(); // no previous sample → no delta yet
        expect(first.bunRss).toBeGreaterThan(0);
        expect(first.agents).toBe(2);
        expect(first.activeSpans).toBe(1);
        expect(first.sys.cores).toBeGreaterThan(0);
        expect(first.sys.gpu).toBeNull(); // stubbed as unavailable → skipped, not an error
        await Bun.sleep(5);
        const second = await ctx.fns.telemetry.processSample({ heapStats: false });
        expect(typeof second.cpuPct).toBe("number");
    });

    test("record appends to the day file, prunes old days and signals the live topic", async () => {
        const { ctx, refreshed } = await makeCtx();
        const dir = ctx.fns.telemetry.processDir({});
        await mkdir(dir, { recursive: true });
        await writeFile(`${dir}/2000-01-01.ndjson`, "{}\n");
        const result = await ctx.fns.telemetry.processRecord({});
        expect(result.pruned).toEqual(["2000-01-01.ndjson"]);
        const files = await readdir(dir);
        expect(files).toEqual([`${result.sample.ts.slice(0, 10)}.ndjson`]);
        expect((await readFile(result.file, "utf8")).trim().split("\n")).toHaveLength(1);
        expect(refreshed).toContain("telemetry-process");
    });

    test("history skips torn lines and points outside the window", async () => {
        const { ctx } = await makeCtx();
        const dir = ctx.fns.telemetry.processDir({});
        await mkdir(dir, { recursive: true });
        const now = Date.now();
        const recent = { ...point(0), ts: new Date(now - 60_000).toISOString() };
        const old = { ...point(0), ts: new Date(now - 3 * 3_600_000).toISOString() };
        const day = recent.ts.slice(0, 10);
        await writeFile(`${dir}/${day}.ndjson`, `${JSON.stringify(old)}\n${JSON.stringify(recent)}\n{"torn`);
        const rows = await ctx.fns.telemetry.processHistory({ hours: 1 });
        expect(rows.map((r: any) => r.ts)).toEqual([recent.ts]);
    });

    test("timer never leaves two intervals running", async () => {
        const { ctx } = await makeCtx();
        const a = await processTimer(ctx, null, { everyMs: 600_000 });
        const b = await processTimer(ctx, null, { everyMs: 600_000 });
        expect(a.replaced).toBe(false);
        expect(b.replaced).toBe(true);
        const stopped = await processTimer(ctx, null, { stop: true });
        expect(stopped).toMatchObject({ running: false, replaced: true });
        expect((globalThis as any)[Symbol.for("hyper.telemetry.processTimer")]).toBeUndefined();
    });
});

describe("resources model", () => {
    test("marks restarts by pid change and shades gaps", () => {
        const second = { pid: 200, startedAt: new Date(NOW - 48 * 60_000).toISOString() };
        const points = [point(50), point(49), point(48, second), point(10, second), point(9, second)];
        const m = resourcesModel(null as any, null, { view: "cpu", hours: 1, slotMin: 1, points, now: NOW });
        expect(m.restarts).toHaveLength(1);
        expect(m.restarts[0].label).toContain("pid 100 → 200");
        expect(m.gaps.some(g => g.to - g.from >= 30)).toBe(true);
        expect(m.subtitle).toContain("restarts: 1");
    });

    test("cpu: Hyper share is converted to machine percent, never added on top", () => {
        const m = resourcesModel(null as any, null, { view: "cpu", hours: 1, slotMin: 1, points: [point(1)], now: NOW });
        const machine = m.charts[1];
        const at = machine.series[1].values.findIndex(v => v != null);
        // 50% of one core on 10 cores = 5% of the machine; others = 30 − 5
        expect(machine.series[1].values[at]).toBe(5);
        expect(machine.series[2].values[at]).toBe(25);
        expect(m.cards[0].value).toBe("50%");
    });

    test("memory: machine used is split into Hyper (OS RSS) and the rest", () => {
        const m = resourcesModel(null as any, null, { view: "memory", hours: 1, slotMin: 1, points: [point(1)], now: NOW });
        const machine = m.charts.at(-1)!;
        const at = machine.series[0].values.findIndex(v => v != null);
        expect(machine.series[0].values[at]).toBe(312 * GB);
        expect(machine.series[2].values[at]).toBe(309 * GB);
        expect(m.cards[0].hint).toContain("Bun RSS");
        expect(m.charts.map(c => c.title)).toContain("Hyper: live AsyncFunctionGenerators");
    });

    test("gpu: says the figure is system-wide and is empty without samples", () => {
        const m = resourcesModel(null as any, null, { view: "gpu", hours: 1, slotMin: 1, points: [point(1)], now: NOW });
        expect(m.cards[0]).toMatchObject({ value: "20%", hint: "whole machine" });
        const none = resourcesModel(null as any, null, { view: "gpu", hours: 1, slotMin: 1, points: [point(1, { sys: { ...point(1).sys, gpu: null } })], now: NOW });
        expect(none.empty).toContain("GPU");
    });

    test("no samples → an explanation instead of charts", () => {
        const m = resourcesModel(null as any, null, { view: "memory", hours: 24, slotMin: 5, points: [], now: NOW });
        expect(m.empty).toContain("processTimer");
        expect(resourcesDraw(null as any, null, { ...m, tabs: [], ranges: [] })).toContain("No samples");
    });

    test("draw breaks the line at a gap and escapes labels", () => {
        const html = resourcesDraw(null as any, null, {
            title: "<CPU>", subtitle: "s", tabs: [], ranges: [], cards: [], slots: ["a", "b", "c", "d"],
            restarts: [{ at: 2, label: "restart" }], gaps: [{ from: 1, to: 2 }], notes: [],
            charts: [{ title: "t", unit: "%", max: 100, series: [{ label: "x", color: "#000", values: [1, null, 3, 4] }] }],
        });
        expect(html).toContain("&lt;CPU&gt;");
        expect((html.match(/<path d="([^"]*)"/)?.[1].match(/M/g) ?? []).length).toBe(2);
        expect(html).toContain("stroke-dasharray=\"3 3\"");
    });
});
