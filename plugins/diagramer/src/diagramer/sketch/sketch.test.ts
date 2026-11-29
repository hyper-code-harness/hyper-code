import { test, expect } from "bun:test";
import box from "./box";
import drum from "./drum";
import text from "./text";
import zone from "./zone";
import row from "./row";
import column from "./column";
import grid from "./grid";
import arrow from "./arrow";
import style from "./style";
import layout from "./layout";
import route from "./route";
import render from "./render";
import selectable from "../selectable";
import measureText from "../../../../svg/src/svg/measureText";

const ctx: any = { fns: {
    svg: { measureText: (o: any) => measureText(ctx, null, o) },
    diagramer: {
        selectable: (o: any) => selectable(ctx, null, o),
        sketch: { style: (o: any) => style(ctx, null, o), layout: (o: any) => layout(ctx, null, o), route: (o: any) => route(ctx, null, o) },
    },
} };
const ids = (html: string) => [...html.matchAll(/data-widget-id="([^"]*)"/g)].map(m => m[1]);

test("pieces are plain data with defaults", () => {
    expect(box(ctx, null, { label: "A" })).toEqual({ kind: "box", label: "A", note: undefined, tone: "neutral", id: undefined, minWidth: undefined });
    expect(drum(ctx, null, { label: "D", tone: "green" }).kind).toBe("drum");
    expect(text(ctx, null, { text: "t" })).toEqual({ kind: "text", label: "t" });
    expect(row(ctx, null, { children: [] })).toMatchObject({ gap: 16, grow: true });
    expect(column(ctx, null, { children: [] }).gap).toBe(16);
    expect(grid(ctx, null, { children: [], columns: 40 }).columns).toBe(12);
    expect(zone(ctx, null, { title: "Z", child: text(ctx, null, { text: "x" }) }).children).toHaveLength(1);
    expect(arrow(ctx, null, { from: box(ctx, null, { label: "A", id: "a" }), to: "B", at: 3 })).toEqual({ from: "a", to: "B", label: undefined, dashed: false, at: 1, id: undefined });
});

test("style clamps the font size and falls back to ibm", () => {
    expect(style(ctx, null, { fontSize: 99 }).fs).toBe(24);
    expect(style(ctx, null, { theme: "nope" as any }).bg).toBe("#ffffff");
    expect(style(ctx, null, { theme: "dark" }).bg).toBe("#161616");
});

test("layout sizes from text and shares space down the tree", () => {
    const st = style(ctx, null, {});
    const a = box(ctx, null, { label: "A" }), b = box(ctx, null, { label: "A much longer label" });
    const wide = box(ctx, null, { label: "x".repeat(80) });
    const r = layout(ctx, null, { root: column(ctx, null, { gap: 10, children: [row(ctx, null, { gap: 8, children: [a, b] }), wide] }), style: st });
    const [top, bottom] = r.children;
    const [pa, pb] = top!.children;
    expect(pb!.w).toBeGreaterThan(pa!.w);
    expect(pa!.x).toBe(8);
    expect(pb!.x + pb!.w).toBeCloseTo(bottom!.x + bottom!.w, 5); // the row stretched to the column width
    expect(bottom!.y).toBe(top!.y + top!.h + 10);
});

test("route goes straight when pieces overlap and labels sit past the start", () => {
    const p = { kind: "box", x: 0, y: 0, w: 100, h: 40, children: [] } as any;
    const down = route(ctx, null, { from: p, to: { ...p, y: 100 }, labelled: true, small: 10 });
    expect(down.points).toEqual([[50, 40], [50, 100]]);
    expect(down.label).toMatchObject({ x: 58, anchor: "start" });
    const across = route(ctx, null, { from: p, to: { ...p, x: 200 } });
    expect(across.points).toEqual([[100, 20], [200, 20]]);
    const bend = route(ctx, null, { from: p, to: { ...p, x: 200, y: 100 } });
    expect(bend.points).toHaveLength(3);
    const aside = route(ctx, null, { from: p, to: { ...p, y: 100 }, avoid: [{ x1: 40, x2: 60, y1: 60, y2: 80 }] });
    expect(aside.points[0]![0]).toBe(72);
});

test("render makes every piece and labelled arrow selectable and rejects unknown arrow ends", async () => {
    const a = box(ctx, null, { label: "A", id: "a" }), b = drum(ctx, null, { label: "B", id: "b" });
    const root = zone(ctx, null, { title: "Z", id: "z", child: column(ctx, null, { gap: 40, children: [a, b] }) });
    const html = await render(ctx, null, { sheet: "s", root, arrows: [arrow(ctx, null, { from: a, to: b, label: "go" })] });
    expect(ids(html).sort()).toEqual(["s.a", "s.a--b", "s.b", "s.z"]);
    expect(html).toContain(">go</text>");
    await expect(render(ctx, null, { sheet: "s", root, arrows: [arrow(ctx, null, { from: a, to: "nowhere" })] })).rejects.toThrow(/nowhere/);
});
