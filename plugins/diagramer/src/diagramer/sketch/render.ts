/**
 * Draws a hand-arranged sketch diagram as one selectable sheet on a Diagramer board
 *
 * Use for an architecture or "how it is built" picture where you decide the arrangement (layers, groups, side by side) and a graph layout would only get in the way; for flowcharts use diagramer.flow, for who-sends-what diagramer.scenario. Make pieces with diagramer.sketch.box/drum/text, arrange them with row/column/grid/zone, connect them with diagramer.sketch.arrow, then `d.board({ title, body: await ctx.fns.diagramer.sketch.render({ sheet: d.id, root, arrows }) })`. No coordinates: sizes come from the text (diagramer.sketch.layout), arrows are routed by diagramer.sketch.route. Every piece and labelled arrow is selectable as `<sheet>.<id or label>`. Throws when an arrow names a piece that is not in the diagram.
 * @param opts.sheet Board id (`d.id`) that prefixes every widget id.
 * @param opts.root Top piece of the diagram.
 * @param opts.arrows Arrows from diagramer.sketch.arrow. @default []
 * @param opts.theme Colour theme: ibm, pastel, mono or dark. @default "ibm"
 * @param opts.fontSize Title font size in px. @default 16 @minimum 12 @maximum 24
 * @param opts.maxScale How far the sheet may grow past its natural size to fill the board. @default 2 @minimum 1 @maximum 4
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id (`d.id`) that prefixes every widget id. */
        sheet: string;
        /** Top piece of the diagram. */
        root: types.diagramer.sketch.Node;
        /** Arrows from diagramer.sketch.arrow. @default [] */
        arrows?: types.diagramer.sketch.Link[];
        /** Colour theme: ibm, pastel, mono or dark. @default "ibm" */
        theme?: "ibm" | "pastel" | "mono" | "dark" | "samurai";
        /** Title font size in px. @default 16 @minimum 12 @maximum 24 */
        fontSize?: number;
        /** How far the sheet may grow past its natural size to fill the board. @default 2 @minimum 1 @maximum 4 */
        maxScale?: number;
    },
): Promise<string> {
    const st = ctx.fns.diagramer.sketch.style({ theme: opts.theme, fontSize: opts.fontSize });
    const root = ctx.fns.diagramer.sketch.layout({ root: opts.root, style: st });
    const { fs, small, zonePad, zoneHead } = st;
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const key = (n: types.diagramer.sketch.Placed) => n.id ?? n.label ?? "";
    const byKey = new Map<string, types.diagramer.sketch.Placed>();
    const titles: { x1: number; x2: number; y1: number; y2: number }[] = [];
    const out: string[] = [];

    const draw = (n: types.diagramer.sketch.Placed) => {
        if (n.kind !== "row" && n.kind !== "column" && n.kind !== "grid" && key(n)) byKey.set(key(n), n);
        const [fill, stroke] = st.tones[n.tone ?? "neutral"];
        const cx = n.x + n.w / 2, part = ` data-part="${esc(key(n))}"`;
        const lines = (top: number, height: number) => {
            const mid = top + height / 2;
            return n.note
                ? `<text x="${cx}" y="${mid - fs * 0.15}" text-anchor="middle" font-size="${fs}" fill="${st.ink}">${esc(n.label ?? "")}</text>`
                    + `<text x="${cx}" y="${mid + small * 1.15}" text-anchor="middle" font-size="${small}" fill="${st.muted}">${esc(n.note)}</text>`
                : `<text x="${cx}" y="${mid + fs * 0.35}" text-anchor="middle" font-size="${fs}" fill="${st.ink}">${esc(n.label ?? "")}</text>`;
        };
        if (n.kind === "box") out.push(`<g${part}><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${fill}" stroke="${stroke}"/>${lines(n.y, n.h)}</g>`);
        else if (n.kind === "drum") {
            const e = Math.round(fs * 0.6), body = n.h - 2 * e;
            out.push(`<g${part}><path d="M${n.x} ${n.y + e} v${body} a${n.w / 2} ${e} 0 0 0 ${n.w} 0 v${-body}" fill="${fill}" stroke="${stroke}"/>`
                + `<ellipse cx="${cx}" cy="${n.y + e}" rx="${n.w / 2}" ry="${e}" fill="${fill}" stroke="${stroke}"/>${lines(n.y + 2 * e, n.h - 2 * e)}</g>`);
        } else if (n.kind === "text") out.push(`<text x="${n.x}" y="${n.y + small}" font-size="${small}" fill="${st.muted}">${esc(n.label ?? "")}</text>`);
        else if (n.kind === "zone") {
            titles.push({ x1: n.x + zonePad - 4, x2: n.x + zonePad + ctx.fns.svg.measureText({ text: n.label ?? "", size: fs, weight: 600 }).width * 1.08 + 6, y1: n.y, y2: n.y + zoneHead });
            out.push(`<g${part}><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${fill}" fill-opacity="0.45" stroke="${stroke}" stroke-dasharray="6 4"/>`
                + `<text x="${n.x + zonePad}" y="${n.y + zonePad + fs * 0.55}" font-size="${fs}" font-weight="600" fill="${stroke}">${esc(n.label ?? "")}</text></g>`);
        }
        for (const k of n.children) draw(k);
    };
    draw(root);

    for (const a of opts.arrows ?? []) {
        const from = byKey.get(a.from), to = byKey.get(a.to);
        if (!from || !to) throw new Error(`diagramer.sketch.render: the arrow ${a.from} → ${a.to} names a piece that is not in the diagram: ${!from ? a.from : a.to}`);
        const r = ctx.fns.diagramer.sketch.route({ from, to, at: a.at, labelled: !!a.label, avoid: titles, small });
        const d = r.points.map((pt, i) => `${i ? "L" : "M"}${pt[0]} ${pt[1]}`).join(" ");
        const id = a.id ?? (a.label ? `${a.from}--${a.to}` : undefined);
        out.push(`<g${id ? ` data-part="${esc(id)}"` : ""}><path d="${d}" fill="none" stroke="${st.line}" stroke-width="1.5" marker-end="url(#sk-arrow)"${a.dashed ? ` stroke-dasharray="5 4"` : ""}/>`);
        if (a.label && r.label) out.push(`<text x="${r.label.x}" y="${r.label.y}" font-size="${small}" fill="${st.muted}" stroke="${st.bg}" stroke-width="4" paint-order="stroke" stroke-linejoin="round"${r.label.anchor === "middle" ? ` text-anchor="middle"` : ""}>${esc(a.label)}</text>`);
        out.push(`</g>`);
    }

    const W = Math.ceil(root.w + 16), H = Math.ceil(root.h + 16);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="IBM Plex Sans, Inter, system-ui, sans-serif">`
        + `<rect width="${W}" height="${H}" fill="${st.bg}"/>`
        + `<defs><marker id="sk-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${st.line}"/></marker></defs>`
        + out.join("") + `</svg>`;
    return ctx.fns.diagramer.selectable({ sheet: opts.sheet, svg, attrs: ["data-part"], maxScale: Math.min(4, Math.max(1, opts.maxScale ?? 2)) });
}
