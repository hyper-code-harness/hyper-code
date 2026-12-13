/**
 * Gives a board one drawing vocabulary over diagramer.draw: card, store, text, frame, group, row, col, tree, arrow, fan and done
 *
 * Use at the top of a Wireframer diagram sheet instead of calling chip/box/link one by one: every card has the same font, outline and black text, frames and groups have the same paddings, an arrow is declared by the two pieces it joins before anything is placed, and `done(root)` lays the tree out, routes all arrows, renders it and runs diagramer.draw.check. Arrow gaps can be given as the label text (`row([a, b], "watch")`) so the label always fits. The style is the samurai theme used by diagrams/kubernetes; `theme` switches it.
 * @param opts.sheet Board id (`d.id`); prefixes every widget id.
 * @param opts.font Card label size in px. @default 14 @minimum 10 @maximum 24
 * @param opts.theme Sketch colour theme. @default "samurai"
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id (`d.id`); prefixes every widget id. */
        sheet: string;
        /** Card label size in px. @default 14 @minimum 10 @maximum 24 */
        font?: number;
        /** Sketch colour theme. @default "samurai" */
        theme?: "ibm" | "pastel" | "mono" | "dark" | "samurai";
    },
): types.diagramer.draw.Vocabulary {
    type P = types.diagramer.draw.Piece;
    const g = ctx.fns.diagramer.draw;
    const F = opts.font ?? 14;
    const gapOf = (gap: number | string | undefined, dflt: number) => typeof gap === "string" ? g.gap({ label: gap }) : gap ?? dflt;
    // Arrows are declared before layout and routed in done(): a wire needs the placed rectangles.
    const pending: Array<(L: types.diagramer.draw.Placed) => types.diagramer.draw.Wire> = [];
    return {
        card: (label, note, o = {}) => g.chip({ label, note, tone: o.tone ?? "neutral", font: F, outline: true, blackText: true, w: o.w, h: note ? 7 : 5, id: o.id }),
        store: (label, note, o = {}) => g.drum({ label, note, tone: o.tone ?? "green", font: F, outline: true, blackText: true, w: o.w, id: o.id }),
        text: (text, o = {}) => g.text({ text, width: o.width, bold: o.bold, muted: !o.ink, font: F - 1, id: o.id }),
        frame: (title, body, o = {}) => g.box({ title, body, tone: o.tone ?? "neutral", font: 12, pad: 4, titleAbove: true, blackText: true, borderless: true, w: o.w, id: o.id }),
        group: (title, items, o = {}) => g.box({ title, tone: o.tone ?? "neutral", id: o.id, body: o.row ? g.row({ items, gap: 2 }) : g.col({ items, gap: 2 }), font: 12, pad: 2, titleAbove: true, blackText: true }),
        row: (items, gap, align) => g.row({ items, gap: gapOf(gap, 2), align }),
        col: (items, gap, align) => g.col({ items, gap: gapOf(gap, 2), align }),
        space: (w, h) => g.space({ w, h }),
        tree: (parent, children, o = {}) => g.tree({ parent, children, gap: o.gap, drop: o.drop }),
        arrow: (from, to, o = {}) => {
            pending.push(L => {
                if (!o.straight) return g.link({ layout: L, from, to, label: o.label, both: o.both, dashed: o.dashed, id: o.id });
                const A = L.boxes.get(from)!, B = L.boxes.get(to)!;
                const vertical = A.y + A.h <= B.y || B.y + B.h <= A.y;
                const down = A.y < B.y, right = A.x < B.x;
                const n = vertical ? (A.w > B.w ? B : A) : (A.h > B.h ? B : A);
                const at = (r: types.diagramer.draw.Rect) => vertical ? (n.x + n.w / 2 - r.x) / r.w : (n.y + n.h / 2 - r.y) / r.h;
                const sa = vertical ? (down ? "s" : "n") : (right ? "e" : "w"), sb = vertical ? (down ? "n" : "s") : (right ? "w" : "e");
                return g.link({ layout: L, from: { piece: from, side: sa, at: at(A) }, to: { piece: to, side: sb, at: at(B) }, label: o.label, both: o.both, dashed: o.dashed, id: o.id });
            });
        },
        fan: (from, to, o = {}) => { pending.push(L => g.fan({ layout: L, from, to, label: o.label, dashed: o.dashed, id: o.id })); },
        done: (root: P, o = {}) => {
            const hints = o.hints?.({ under: (piece, anchor) => g.under({ piece, anchor }), align: (axis, pieces) => g.align({ axis, pieces }) }) ?? [];
            const L = g.layout({ root, hints });
            const wires = pending.splice(0).map(f => f(L));
            const problems = g.check({ layout: L, wires, maxWidth: o.maxWidth });
            const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
            const note = problems.length ? `<pre style="color:#da1e28;font-size:12px;white-space:pre-wrap">${esc(problems.map(p => "• " + p).join("\n"))}</pre>` : "";
            return { html: g.render({ sheet: opts.sheet, layout: L, wires, theme: opts.theme ?? "samurai" }) + note, problems };
        },
    };
}
