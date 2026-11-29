/**
 * Measures a sketch diagram and gives every piece its place and size
 *
 * Use through diagramer.sketch.render; call it directly to test an arrangement or to read where pieces landed. Natural sizes come from the measured text (svg.measureText), then the root is placed at `margin` and space is handed down: a row shares extra width, a column stretches children to its width, a grid makes equal cells, a zone stretches to what it is given.
 * @param opts.root Top piece of the diagram.
 * @param opts.style Theme metrics from diagramer.sketch.style.
 * @param opts.margin Space around the diagram, px. @default 8 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Top piece of the diagram. */
        root: types.diagramer.sketch.Node;
        /** Theme metrics from diagramer.sketch.style. */
        style: types.diagramer.sketch.Theme;
        /** Space around the diagram, px. @default 8 @minimum 0 */
        margin?: number;
    },
): types.diagramer.sketch.Placed {
    type P = types.diagramer.sketch.Placed;
    const { fs, small, padX, zonePad, zoneHead } = opts.style;
    const measure = (text: string, size: number, weight = 400) => ctx.fns.svg.measureText({ text, size, weight }).width * 1.08;
    const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);
    const max = (xs: number[]) => Math.max(0, ...xs);

    // Natural size, bottom up.
    const size = (n: types.diagramer.sketch.Node): P => {
        const c = (n.children ?? []).map(size), gap = n.gap ?? 0;
        const p: P = { ...n, children: c, x: 0, y: 0, w: 0, h: 0 };
        if (n.kind === "box" || n.kind === "drum") {
            const textW = Math.max(measure(n.label ?? "", fs), n.note ? measure(n.note, small) : 0);
            const base = n.note ? Math.round(fs * 3.8) : Math.round(fs * 2.7);
            p.w = Math.max(n.minWidth ?? 0, Math.ceil(textW + 2 * padX));
            p.h = n.kind === "drum" ? base + Math.round(fs * 1.4) : base;
        } else if (n.kind === "text") { p.w = Math.ceil(measure(n.label ?? "", small)); p.h = Math.round(small * 1.5); }
        else if (n.kind === "zone") { p.w = Math.max(c[0]?.w ?? 0, measure(n.label ?? "", fs, 600)) + 2 * zonePad; p.h = (c[0]?.h ?? 0) + zoneHead + zonePad; }
        else if (n.kind === "row") { p.w = sum(c.map(k => k.w)) + gap * Math.max(0, c.length - 1); p.h = max(c.map(k => k.h)); }
        else if (n.kind === "column") { p.w = max(c.map(k => k.w)); p.h = sum(c.map(k => k.h)) + gap * Math.max(0, c.length - 1); }
        else if (n.kind === "grid") {
            const cols = n.columns ?? 1, rows = Math.ceil(c.length / cols);
            p.w = cols * max(c.map(k => k.w)) + gap * (cols - 1); p.h = rows * max(c.map(k => k.h)) + gap * Math.max(0, rows - 1);
        }
        return p;
    };

    // Final place, top down.
    const place = (n: P, x: number, y: number, w: number, h: number) => {
        const natural = n.w;
        Object.assign(n, { x, y, w, h });
        const c = n.children, gap = n.gap ?? 0;
        if (n.kind === "zone" && c[0]) place(c[0], x + zonePad, y + zoneHead, w - 2 * zonePad, h - zoneHead - zonePad);
        else if (n.kind === "row") {
            const extra = n.grow === false ? 0 : (w - natural) / Math.max(1, c.length);
            let cx = x;
            for (const k of c) { const kw = k.w + extra; place(k, cx, y, kw, h); cx += kw + gap; }
        } else if (n.kind === "column") {
            let cy = y;
            for (const k of c) { place(k, x, cy, w, k.h); cy += k.h + gap; }
        } else if (n.kind === "grid") {
            const cols = n.columns ?? 1, cw = (w - gap * (cols - 1)) / cols, ch = max(c.map(k => k.h));
            c.forEach((k, i) => place(k, x + (i % cols) * (cw + gap), y + Math.floor(i / cols) * (ch + gap), cw, ch));
        }
    };

    const root = size(opts.root), m = opts.margin ?? 8;
    place(root, m, m, root.w, root.h);
    return root;
}
