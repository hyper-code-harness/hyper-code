import { test, expect } from "bun:test";
import measureText from "../../../../svg/src/svg/measureText";
import style from "../sketch/style";
import selectable from "../selectable";
import measure from "./measure"; import chip from "./chip"; import box from "./box"; import row from "./row"; import col from "./col";
import free from "./free"; import layout from "./layout"; import under from "./under"; import link from "./link"; import fan from "./fan"; import check from "./check"; import report from "./report"; import render from "./render";

const ctx: any = { fns: { svg: { measureText: (o: any) => measureText(ctx, null, o) }, diagramer: { selectable: (o: any) => selectable(ctx, null, o), sketch: { style: (o: any) => style(ctx, null, o) },
    draw: { measure: (o: any) => measure(ctx, null, o), chip: (o: any) => chip(ctx, null, o), report: (o: any) => report(ctx, null, o) } } } };
const c = (label: string) => chip(ctx, null, { label });

test("pieces are data with sizes; a box fits its body; free shifts negative offsets", () => {
    const a = c("ext4"), b = c("btrfs"), r = row(ctx, null, { items: [a, b], gap: 1 });
    expect(r.w).toBe(a.w + b.w + 1);
    expect(Number.isInteger(a.w) && Number.isInteger(a.h)).toBe(true); // sizes are whole grid steps
    expect(box(ctx, null, { title: "FS", body: r, pad: 1 }).w).toBe(Math.max(r.w + 2, box(ctx, null, { title: "FS", pad: 1 }).w));
    const f = free(ctx, null, { items: [{ piece: a, x: -2, y: 0 }, { piece: b, x: 3, y: 5 }] });
    expect(f.children![0]!.x).toBe(0);
    expect(f.w).toBe(5 + b.w);
});

test("hints move pieces, wires join variables, check names overlaps and crossings, render is selectable", () => {
    const top = c("top"), mid = c("middle"), low = c("low"), side = c("a much wider piece");
    const root = col(ctx, null, { items: [top, row(ctx, null, { items: [mid, side], gap: 5 }), low], gap: 6 });
    const L = layout(ctx, null, { root, hints: [under(ctx, null, { piece: low, anchor: mid })] });
    const bx = (p: any) => L.boxes.get(p)!;
    expect(Math.abs(bx(low).x + bx(low).w / 2 - (bx(mid).x + bx(mid).w / 2))).toBeLessThanOrEqual(0.5); // centred to the nearest step
    const wires = [link(ctx, null, { layout: L, from: top, to: low, route: "-" }), fan(ctx, null, { layout: L, from: top, to: [mid, side] })];
    expect(check(ctx, null, { layout: L, wires }).some(p => p.includes("runs through middle"))).toBe(true);
    const html = render(ctx, null, { sheet: "s", layout: L, wires });
    expect(html).toContain('data-widget-id="s.middle"');
    expect(html).toContain('data-widget-id="s.top--middle-a_much_wider_piece"'); // an unlabelled wire is selectable too
    expect(() => link(ctx, null, { layout: L, from: top, to: c("stray") })).toThrow(/not in the diagram/);
});

test("an arrow that crosses a folder title is named", () => {
    const top = c("client"), inner = c("server");
    const folder = box(ctx, null, { title: "A rather long folder title", body: inner, bodyAlign: "start" });
    const L = layout(ctx, null, { root: col(ctx, null, { items: [top, folder], gap: 4, align: "start" }) });
    const wire = link(ctx, null, { layout: L, from: top, to: inner });
    expect(check(ctx, null, { layout: L, wires: [wire] })).toContain("arrow client→server crosses the title of A rather long folder title");
});

test("report gives rectangles, the shift that clears it and advice; check is its text", () => {
    const a = c("alpha"), b = c("beta");
    const L = layout(ctx, null, { root: free(ctx, null, { items: [{ piece: a, x: 0, y: 0 }, { piece: b, x: 3, y: 1 }] }) });
    const issues = report(ctx, null, { layout: L });
    const o = issues.find(i => i.kind === "overlap")!;
    expect(o.a).toBe("alpha"); expect(o.b).toBe("beta");
    expect(o.at!.w).toBeGreaterThan(0); expect(o.by).toBeGreaterThan(0);
    expect(o.fix).toContain(`${o.by} steps`);
    expect(check(ctx, null, { layout: L })).toEqual(issues.map(i => i.text));
});

test("labels on top of each other and a label on a foreign arrow are reported", () => {
    const l = c("left"), r = c("right");
    const L = layout(ctx, null, { root: row(ctx, null, { items: [l, r], gap: 30 }) });
    const w1 = link(ctx, null, { layout: L, from: l, to: r, label: "first" });
    const w2 = { ...w1, label: "second", labelAt: [w1.labelAt![0] + 1, w1.labelAt![1]] as [number, number] };
    const y = w1.labelAt![1], x = w1.labelAt![0];
    const cross = { segs: [{ pts: [[x, y - 3], [x, y + 3]] as [number, number][], arrow: true }], from: l, to: [r] };
    const kinds = report(ctx, null, { layout: L, wires: [w1, w2, cross] }).map(i => i.kind);
    expect(kinds).toContain("label-label");
    expect(kinds).toContain("label-wire");
});

test("widgetId is written verbatim as data-widget-id on pieces, groups and wires; existing data-widget-id survives selectable", () => {
    const a = chip(ctx, null, { label: "app", widgetId: "crm.app" }), b = chip(ctx, null, { label: "db", id: "db" });
    const g = row(ctx, null, { items: [a, b], gap: 4, widgetId: "crm.backend" });
    const L = layout(ctx, null, { root: col(ctx, null, { items: [g] }) });
    const html = render(ctx, null, { sheet: "s", layout: L, wires: [link(ctx, null, { layout: L, from: a, to: b, widgetId: "crm.sql" })] });
    for (const id of ["crm.app", "crm.backend", "crm.sql", "s.db"]) expect(html).toContain(`data-widget-id="${id}"`);
    expect(html).not.toContain("s.crm.");
    expect(() => render(ctx, null, { sheet: "s", layout: layout(ctx, null, { root: row(ctx, null, { items: [chip(ctx, null, { label: "x", widgetId: "w.x" }), chip(ctx, null, { label: "y", widgetId: "w.x" })] }) }) })).toThrow(/duplicate widgetId/);
    const kept = selectable(ctx, null, { sheet: "s", svg: `<svg width="10"><g data-widget-id="w.card" data-node-id="n1"/><g data-node-id="n2"/></svg>`, attrs: ["data-node-id"] });
    expect(kept).toContain(`data-widget-id="w.card" data-selection-label="w.card"`);
    expect(kept).not.toContain("s.n1");
    expect(kept).toContain(`data-widget-id="s.n2"`);
});

test("matrix puts pieces into whole cells: tracks, gutters, spans, labels and bands are multiples of the cell", async () => {
    const { default: matrix } = await import("./matrix");
    const { default: text } = await import("./text");
    const mctx: any = { fns: { ...ctx.fns, diagramer: { ...ctx.fns.diagramer, draw: { ...ctx.fns.diagramer.draw, text: (o: any) => text(mctx, null, o) } } } };
    const a = c("agent.run"), b = c("a rather long chip label"), db = c("Postgres");
    const m = matrix(mctx, null, { rows: ["UI", "Data"], cols: ["Agents", "Canvas"], cell: 6, cells: [
        { piece: a, row: "UI", col: "Agents" }, { piece: b, row: 0, col: 1 }, { piece: db, row: "Data", col: 0, colSpan: 2 }] });
    const at = (p: any) => m.children!.find(x => x.piece === p)!;
    const L = layout(ctx, null, { root: m, margin: 0 });
    const bx = (p: any) => L.boxes.get(p)!;
    expect(bx(db).w).toBeGreaterThan(bx(a).w + bx(b).w); // a span covers both columns and the gutter
    expect(at(b).x - at(a).x).toBeGreaterThan(0);
    expect(m.w % 6).toBe(0); expect(m.h % 6).toBe(0);
    expect(m.children!.filter(x => x.piece.kind === "band").length).toBe(2);
    expect(report(ctx, null, { layout: L, wires: [] }).length).toBe(0); // bands may sit under pieces
    expect(() => matrix(mctx, null, { cols: ["A"], cells: [{ piece: c("x"), row: 0, col: "B" }] })).toThrow(/no column named "B"/);
    expect(render(ctx, null, { sheet: "s", layout: L, grid: 6 })).toContain('stroke-opacity="0.18"');
});
