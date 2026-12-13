/**
 * Reports, as data, everything that collides in a laid-out diagramer.draw diagram, with sizes and advice
 *
 * Use when diagramer.draw.check said something is wrong and you need to know how much to move what: every issue names both things, gives their rectangles and the shared area in grid steps, the shift that clears it (`by`) and a concrete `fix`. Finds overlapping pieces, a piece sticking out of its frame, arrows through foreign pieces or across a box title, labels over boxes, labels longer than their segment, labels on top of each other, labels lying on another arrow, and a diagram wider than `maxWidth`. Empty list means clean.
 * @param opts.layout Result of diagramer.draw.layout.
 * @param opts.wires Wires from link and fan. @default []
 * @param opts.maxWidth Widest acceptable diagram in grid steps (1 step = 8 px). @minimum 10
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Result of diagramer.draw.layout. */
        layout: types.diagramer.draw.Placed;
        /** Wires from link and fan. @default [] */
        wires?: types.diagramer.draw.Wire[];
        /** Widest acceptable diagram in grid steps (1 step = 8 px). @minimum 10 */
        maxWidth?: number;
    },
): types.diagramer.draw.Issue[] {
    type P = types.diagramer.draw.Piece; type R = types.diagramer.draw.Rect; type Pt = [number, number];
    const L = opts.layout, out: types.diagramer.draw.Issue[] = [];
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const rr = (r: R): R => ({ x: r2(r.x), y: r2(r.y), w: r2(r.w), h: r2(r.h) });
    const name = (p: P): string => p.id ?? (p.label ? p.label.split("\n")[0]! : p.kind);
    const visible = L.order.filter(p => p.kind !== "group" && p.kind !== "space" && p.kind !== "band");
    const ancestors = (p: P) => { const s = new Set<P>(); for (let q = L.parent.get(p); q; q = L.parent.get(q)) s.add(q); return s; };
    const anc = new Map(visible.map(p => [p, ancestors(p)]));
    const box = (p: P) => L.boxes.get(p)!;
    const meet = (a: R, b: R, e = 0.05): R | null => {
        const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
        return x1 - x > e && y1 - y > e ? { x, y, w: x1 - x, h: y1 - y } : null;
    };
    const segRect = (p: Pt, q: Pt): R => ({ x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) });
    const crosses = (p: Pt, q: Pt, b: R) => {
        const s = segRect(p, q);
        return s.x < b.x + b.w - 0.1 && s.x + s.w > b.x + 0.1 && s.y < b.y + b.h - 0.1 && s.y + s.h > b.y + 0.1;
    };
    const segsOf = (w: types.diagramer.draw.Wire) => w.segs.flatMap(s => s.pts.slice(1).map((v, i) => [s.pts[i]!, v] as [Pt, Pt]));
    const push = (m: R) => Math.ceil(Math.min(m.w, m.h) + 1);

    // pieces against pieces
    for (let i = 0; i < visible.length; i++) for (let j = i + 1; j < visible.length; j++) {
        const a = visible[i]!, b = visible[j]!;
        if (anc.get(a)!.has(b) || anc.get(b)!.has(a)) continue;
        const m = meet(box(a), box(b));
        if (!m) continue;
        const by = push(m), axis = m.w <= m.h ? "gap between them (sideways)" : "gap between them (vertically)";
        out.push({ kind: "overlap", text: `${name(a)} and ${name(b)} overlap`, a: name(a), b: name(b), aRect: rr(box(a)), bRect: rr(box(b)), at: rr(m), by,
            fix: `widen the ${axis} by ${by} steps, or move one of them with under/align` });
    }
    for (const p of visible) {
        const fr = [...anc.get(p)!].find(q => q.kind === "box");
        if (!fr) continue;
        const a = box(p), f = box(fr);
        const dx = Math.max(f.x - a.x, a.x + a.w - f.x - f.w, 0), dy = Math.max(f.y - a.y, a.y + a.h - f.y - f.h, 0);
        if (dx <= 0.05 && dy <= 0.05) continue;
        const by = Math.ceil(Math.max(dx, dy));
        out.push({ kind: "outside", text: `${name(p)} sticks out of ${name(fr)}`, a: name(p), b: name(fr), aRect: rr(a), bRect: rr(f), by,
            fix: `${name(p)} sticks out ${r2(dx)} steps sideways and ${r2(dy)} down; drop the hint that moves it or give ${name(fr)} ${by} more steps of body` });
    }

    // arrows
    const titles = visible.filter(p => p.kind === "box" && p.label).map(p => {
        const b = box(p), tw = Math.ceil(ctx.fns.diagramer.draw.measure({ text: p.label!, font: p.font, bold: true }).w / 8);
        const x = p.titleAlign === "center" ? b.x + (b.w - tw) / 2 : b.x + 1.5;
        return { p, r: { x, y: b.y, w: tw, h: Math.min(b.h, 1.25 + p.font * 1.2 / 8) } };
    });
    const wn = (w: types.diagramer.draw.Wire) => w.label ?? `${name(w.from)}→${w.to.map(name).join(",")}`;
    const labels: Array<{ w: types.diagramer.draw.Wire; r: R }> = [];
    for (const w of opts.wires ?? []) {
        const ends = [w.from, ...w.to], skip = new Set<P>(ends);
        for (const e of ends) for (const a of ancestors(e)) skip.add(a);
        const hit = new Map<P, R>();
        for (const [u, v] of segsOf(w)) for (const p of visible) {
            if (skip.has(p) || ends.some(e => anc.get(p)?.has(e)) || hit.has(p)) continue;
            if (crosses(u, v, box(p))) hit.set(p, segRect(u, v));
        }
        for (const [p, s] of hit) {
            const b = box(p), vertical = s.w < s.h;
            const by = Math.ceil(vertical ? Math.min(s.x - b.x, b.x + b.w - s.x) + 1 : Math.min(s.y - b.y, b.y + b.h - s.y) + 1);
            out.push({ kind: "through", text: `arrow ${wn(w)} runs through ${name(p)}`, a: `arrow ${wn(w)}`, b: name(p), aRect: rr(s), bRect: rr(b), at: meet(s.w ? s : { ...s, w: 0.2 }, b, 0) ?? undefined, by,
                fix: `move ${name(p)} ${by} steps ${vertical ? "sideways" : "up or down"} off the line, or route the arrow around it (route "-|" / "|-" or a different from/to side)` });
        }
        if (w.label && w.labelAt) {
            const lw = ctx.fns.diagramer.draw.measure({ text: w.label, font: 13 }).w / 8 + 0.5, lh = 2, [lx, ly] = w.labelAt;
            const r: R = { x: w.labelAnchor === "middle" ? lx - lw / 2 : lx, y: ly - lh / 2 - 0.25, w: lw, h: lh };
            labels.push({ w, r });
            const shared = new Set<P>(); for (const e of ends) for (const a of ancestors(e)) shared.add(a);
            for (const p of visible.filter(p => !shared.has(p) || ends.includes(p))) {
                if (!crosses([r.x, r.y], [r.x + r.w, r.y + r.h], box(p))) continue;
                const m = meet(r, box(p), 0) ?? r, by = push(m);
                out.push({ kind: "label-box", text: `the label of arrow ${wn(w)} overlaps ${name(p)}`, a: `label ${w.label}`, b: name(p), aRect: rr(r), bRect: rr(box(p)), at: rr(m), by,
                    fix: `give the arrow ${by} more steps of room (gap: g.gap({ label: ${JSON.stringify(w.label)} })) or shorten the label` });
            }
            if (w.labelAnchor === "middle") {
                const seg = segsOf(w).find(([u, v]) => u[1] === v[1] && Math.abs(u[1] - ly - 0.75) < 0.01 && Math.min(u[0], v[0]) <= lx && lx <= Math.max(u[0], v[0]));
                const len = seg ? Math.abs(seg[1][0] - seg[0][0]) : Infinity;
                if (seg && len < lw) {
                    const by = Math.ceil(lw - len);
                    out.push({ kind: "label-long", text: `the label of arrow ${wn(w)} is longer than its segment (${Math.ceil(lw)} > ${len} steps)`, a: `label ${w.label}`, aRect: rr(r), bRect: rr(segRect(seg[0], seg[1])), by,
                        fix: `the label needs ${Math.ceil(lw)} steps, the segment has ${len}: add ${by} steps to the gap it crosses (g.gap({ label: ${JSON.stringify(w.label)} })) or shorten the label` });
                }
            }
        }
        for (const t of titles) if (!ends.includes(t.p)) {
            const s = segsOf(w).find(([u, v]) => crosses(u, v, t.r));
            if (!s) continue;
            const by = Math.ceil(t.r.h + 1);
            out.push({ kind: "title", text: `arrow ${wn(w)} crosses the title of ${name(t.p)}`, a: `arrow ${wn(w)}`, b: name(t.p), aRect: rr(segRect(s[0], s[1])), bRect: rr(t.r), by,
                fix: `move the arrow ${Math.ceil(t.r.x + t.r.w - Math.min(s[0][0], s[1][0]) + 1)} steps right of the title, or set titleAlign so the title clears it` });
        }
    }

    // labels against labels and against other arrows
    for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i]!, b = labels[j]!, m = meet(a.r, b.r, 0.1);
        if (!m) continue;
        const by = push(m);
        out.push({ kind: "label-label", text: `labels ${a.w.label} and ${b.w.label} overlap`, a: `label ${a.w.label}`, b: `label ${b.w.label}`, aRect: rr(a.r), bRect: rr(b.r), at: rr(m), by,
            fix: `move one arrow ${by} steps away from the other, or shorten one of the labels` });
    }
    for (const l of labels) for (const w of opts.wires ?? []) {
        if (w === l.w) continue;
        const s = segsOf(w).find(([u, v]) => crosses(u, v, l.r));
        if (!s) continue;
        const sr = segRect(s[0], s[1]), vertical = sr.w < sr.h;
        const by = Math.ceil(vertical ? Math.min(sr.x - l.r.x, l.r.x + l.r.w - sr.x) + 1 : Math.min(sr.y - l.r.y, l.r.y + l.r.h - sr.y) + 1);
        out.push({ kind: "label-wire", text: `the label of arrow ${wn(l.w)} lies on arrow ${wn(w)}`, a: `label ${l.w.label}`, b: `arrow ${wn(w)}`, aRect: rr(l.r), bRect: rr(sr), by,
            fix: `move one of the arrows ${by} steps ${vertical ? "sideways" : "up or down"}, or shorten the label` });
    }

    if (opts.maxWidth && L.w > opts.maxWidth) {
        const by = L.w - opts.maxWidth;
        out.push({ kind: "too-wide", text: `the diagram is ${L.w} steps (${L.w * 8}px) wide, more than ${opts.maxWidth}`, a: "diagram", aRect: { x: 0, y: 0, w: L.w, h: L.h }, by,
            fix: `remove ${by} steps of width: smaller gaps, a row turned into a col, or shorter labels` });
    }
    return out;
}
