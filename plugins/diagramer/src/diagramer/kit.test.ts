import { test, expect } from "bun:test";
import kit from "./kit";
import style from "./sketch/style";
import selectable from "./selectable";
import measureText from "../../../svg/src/svg/measureText";

const ctx: any = { fns: {
    svg: { measureText: (o: any) => measureText(ctx, null, o) },
    diagramer: { selectable: (o: any) => selectable(ctx, null, o), sketch: { style: (o: any) => style(ctx, null, o) } },
} };
const ids = (html: string) => [...html.matchAll(/data-widget-id="([^"]*)"/g)].map(m => m[1]);

test("pieces know their size and a box fits around its body", () => {
    const k = kit(ctx, null, {});
    const a = k.chip("ext4"), b = k.chip("btrfs");
    const r = k.row([a, b], { gap: 10 });
    expect(r.w).toBe(a.w + b.w + 10);
    const g = k.box("FS", { body: r, pad: 8 });
    expect(g.w).toBeGreaterThanOrEqual(r.w + 16);
    expect(g.h).toBeGreaterThan(r.h + 16);
    const wr = k.wrap([a, b, a, b], { width: a.w + b.w + 6, gap: 6 });
    expect(wr.h).toBe(2 * Math.max(a.h, b.h) + 6);
});

test("wires resolve anchors by name; ids are selectable; unknown names throw", () => {
    const k = kit(ctx, null, {});
    const root = k.col([k.box("A", { id: "a" }), k.box("B", { id: "b" })], { gap: 40 });
    const html = k.render({ sheet: "s", root, wires: [k.link("a.s", "b.n", "-", { id: "ab" }), k.fan("a.s", ["b.n@0.2", "b.n@0.8"])] });
    expect(ids(html).sort()).toEqual(["s.a", "s.ab", "s.b"]);
    expect(html).toContain("marker-end");
    expect(() => k.render({ sheet: "s", root, wires: [k.link("a.s", "nowhere.n")] })).toThrow(/nowhere/);
    expect(() => k.render({ sheet: "s", root: k.row([k.chip("x", { id: "d" }), k.chip("y", { id: "d" })]) })).toThrow(/duplicate/);
});

test("under puts a piece below its anchor and pushes overlaps right", () => {
    const k = kit(ctx, null, {});
    const top = k.row([k.chip("driver", { id: "drv" })]);
    const dev = k.chip("dev", { id: "dev" }), more = k.chip("more", { id: "more" });
    const html = k.render({ sheet: "s", margin: 0, root: k.col([k.pad(top, { l: 200 }), k.under([[dev, "drv.s"], [more, null]], { w: 400 })], { align: "start" }) });
    const x = (id: string) => Number(new RegExp(`data-part="${id}"[^>]*><rect x="([\\d.]+)"`).exec(html)?.[1]);
    expect(x("dev") + dev.w / 2).toBeCloseTo(x("drv") + top.w / 2, 0);
    expect(x("more")).toBeGreaterThan(x("dev") + dev.w);
});
