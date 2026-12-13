import { expect, test, describe } from "bun:test";
import procParse from "./procParse";
import procDelta from "./procDelta";
import procsAggregate from "./procsAggregate";
import procsDraw from "./procsDraw";

const PS = `  441 Wed Nov 18 13:27:42 2026  4988:12.05 276624 WindowServer
64832 Sun Dec 13 02:38:51 2026    10:00.70 3110112 postgres: hyper hyper [local] SELECT
  900 Sun Dec 13 02:00:00 2026 1-02:00:00.00 1024 /usr/bin/secret --token=abc
garbage line`;
const IOREG = `+-o AGXDeviceUserClient  <class AGXDeviceUserClient, id 0x10000184f, !registered>
      "AppUsage" = ({"API"="Metal","lastSubmittedTime"=1,"accumulatedGPUTime"=1000000000},{"API"="Metal","accumulatedGPUTime"=500000000})
      "IOUserClientCreator" = "pid 441, WindowServer"
+-o AGXDeviceUserClient  <class AGXDeviceUserClient, id 0x100001850, !registered>
      "AppUsage" = ()
      "IOUserClientCreator" = "pid 441, WindowServer"`;

const snap = (at: number, procs: any[], gpu: any[] | null) => ({ at, procs, gpu });

describe("per-process top lists", () => {
    test("parse keeps only the executable name, never paths, arguments or titles", () => {
        const s = procParse(null as any, null, { at: 1, ps: PS, ioreg: IOREG });
        expect(s.procs.map(p => p.name)).toEqual(["WindowServer", "postgres", "secret --token=abc"]);
        expect(JSON.stringify(s)).not.toContain("/usr/bin");
        expect(s.procs[0]!.cpuSec).toBeCloseTo(4988 * 60 + 12.05);
        expect(s.procs[2]!.cpuSec).toBe(86_400 + 7200);
        expect(s.procs[1]!.rss).toBe(3110112 * 1024);
        expect(s.gpu).toEqual([{ pid: 441, client: "0x10000184f", gpuNs: 1.5e9 }, { pid: 441, client: "0x100001850", gpuNs: 0 }]);
        expect(procParse(null as any, null, { at: 1, ps: null, ioreg: null })).toEqual({ at: 1, procs: [], gpu: null });
    });

    test("delta charges only what both snapshots saw: no new pids, reused pids, resets or vanished clients", () => {
        const a = { pid: 1, start: 100, name: "a", cpuSec: 10, rss: 5 };
        const b = { pid: 2, start: 100, name: "b", cpuSec: 10, rss: 9 };
        const prev = snap(0, [a, b, { pid: 3, start: 100, name: "old", cpuSec: 0, rss: 1 }],
            [{ pid: 1, client: "x", gpuNs: 1e9 }, { pid: 2, client: "y", gpuNs: 5e9 }, { pid: 9, client: "z", gpuNs: 1 }]);
        const cur = snap(60_000, [
            { ...a, cpuSec: 40 },                              // 30 s over 60 s → 50 %
            { ...b, cpuSec: 10 },                              // idle
            { pid: 3, start: 200, name: "new", cpuSec: 50, rss: 1 }, // pid reused → not charged
            { pid: 4, start: 300, name: "fresh", cpuSec: 99, rss: 2 },
        ], [
            { pid: 1, client: "x", gpuNs: 1.25e9 },              // +250 ms
            { pid: 2, client: "y", gpuNs: 1e9 },                 // reset → dropped
            { pid: 1, client: "new", gpuNs: 7e9 },               // new client → dropped
        ]);
        const m = procDelta(null as any, null, { prev, cur });
        expect(m.cpu).toEqual([{ pid: 1, start: 100, name: "a", value: 50 }]);
        expect(m.rss[0]!.name).toBe("b");
        expect(m.gpu).toEqual([{ pid: 1, start: 100, name: "a", value: 250 }]);
        expect(m.intervalSec).toBe(60);
        expect(procDelta(null as any, null, { prev: { ...prev, gpu: null }, cur }).gpu).toBeNull();
    });

    test("aggregate: CPU is a time-weighted mean, RSS a max, GPU a sum; series keeps absent minutes as null", () => {
        const minute = (cpu: number | null, gpu: number) => ({
            ts: "t", intervalSec: 60,
            cpu: cpu == null ? [] : [{ pid: 1, start: 1, name: "a", value: cpu }],
            rss: [{ pid: 1, start: 1, name: "a", value: (cpu ?? 1) * 10 }],
            gpu: [{ pid: 1, start: 1, name: "a", value: gpu }],
        });
        const agg = procsAggregate(null as any, null, { minutes: [minute(100, 5), minute(null, 5), minute(50, 0)] });
        expect(agg.cpu[0]).toMatchObject({ value: 50, peak: 100, minutes: 2, series: [100, null, 50] });
        expect(agg.rss[0]!.value).toBe(1000);
        expect(agg.gpu![0]!.value).toBe(10);
        expect(agg.coveredSec).toBe(180);
    });

    test("draw escapes names and labels Powerlog as app groups, not culprits", () => {
        const html = procsDraw(null as any, null, {
            title: "Processes", subtitle: "s", tabs: [], ranges: [], spans: [], sorts: [], nowHref: null,
            slots: [{ label: "10:00", cpu: 50, gpu: 10, mem: 40, hasProcs: true, selected: true, href: "/rpc/x" }],
            source: "recorded", collecting: false, cards: [],
            tables: [{ title: "CPU", unit: "%", rows: [{ name: "<b>", pid: 1, started: "—", value: "1%", peak: "1%", minutes: "1/1", series: [1, 2] }] }],
            powerlog: { note: "n", rows: [{ group: "com.mitchellh.ghostty", cpu: "1 s", gpu: "0 s", energy: "1 J" }] },
            notes: [],
        });
        expect(html).toContain("&lt;b&gt;");
        expect(html).toContain("App groups");
        expect(html).toContain("is off");
    });
});
