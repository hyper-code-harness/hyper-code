/**
 * Draws a laid-out diagramer.draw diagram with its wires as one selectable SVG sheet
 *
 * Returns HTML for a wireframer board body. Every chip, drum, box and text, every group with an id and every labelled wire becomes selectable as `<sheet>.<id>` (the id, else the label). Throws on two pieces with the same id.
 * @param opts.sheet Board id (`d.id`).
 * @param opts.layout Result of diagramer.draw.layout.
 * @param opts.wires Wires from link and fan. @default []
 * @param opts.theme Sketch colour theme. @default "ibm"
 * @param opts.maxScale How far the sheet may grow past its natural size. @default 2 @minimum 1 @maximum 4
 * @param opts.grid Draw faint grid lines every this many grid steps (e.g. 6 = the 48 px cell of diagramer.draw.matrix); 0 = none. @default 0 @minimum 0
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id (`d.id`). */
        sheet: string;
        /** Result of diagramer.draw.layout. */
        layout: types.diagramer.draw.Placed;
        /** Wires from link and fan. @default [] */
        wires?: types.diagramer.draw.Wire[];
        /** Sketch colour theme. @default "ibm" */
        theme?: "ibm" | "pastel" | "mono" | "dark" | "samurai";
        /** How far the sheet may grow past its natural size. @default 2 @minimum 1 @maximum 4 */
        maxScale?: number;
        /** Draw faint grid lines every this many grid steps (e.g. 6 = the 48 px cell of diagramer.draw.matrix); 0 = none. @default 0 @minimum 0 */
        grid?: number;
    },
): string {
    type P = types.diagramer.draw.Piece;
    const S = 8; // px per grid step: the layout is in steps, the picture in px
    const L = opts.layout, st = ctx.fns.diagramer.sketch.style({ theme: opts.theme });
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const r = (n: number) => Math.round(n * 10) / 10;
    const tone = (t: P["tone"]): [string, string] => t === "none" ? ["none", "none"] : t === "plain" ? [st.bg, st.tones.neutral[1]] : st.tones[t ?? "neutral"];
    const used = new Set<string>(), labels: Record<string, string> = {};
    const part = (p: P | { id?: string; widgetId?: string; label?: string }, fallback?: string) => {
        if (p.widgetId) {
            // A full widget id, as the w.* kit gives it: written verbatim, not prefixed with the sheet.
            if (used.has("w:" + p.widgetId)) throw new Error(`diagramer.draw.render: duplicate widgetId ${p.widgetId}`);
            used.add("w:" + p.widgetId);
            return ` data-widget-id="${esc(p.widgetId)}" data-selection-label="${esc((p.label ?? p.widgetId).replace(/\n/g, " ").slice(0, 120))}"`;
        }
        let id = p.id ?? (fallback ? fallback.replace(/\s+/g, "_").replace(/[^A-Za-z0-9._-]/g, "") : "");
        if (!id) return "";
        if (used.has(id)) { if (p.id) throw new Error(`diagramer.draw.render: duplicate id ${id}`); let k = 2; while (used.has(`${id}_${k}`)) k++; id = `${id}_${k}`; }
        used.add(id); labels[id] = (p.label ?? id).replace(/\n/g, " ");
        return ` data-part="${esc(id)}"`;
    };
    const lines = (x: number, y: number, text: string, size: number, o: { fill?: string; bold?: boolean; anchor?: string } = {}) => {
        const ls = text.split("\n"), lh = size * 1.2;
        return `<text x="${r(x)}" y="${r(y + size * 0.9)}" font-size="${size}" fill="${o.fill ?? st.ink}"${o.bold ? ' font-weight="600"' : ""} text-anchor="${o.anchor ?? "middle"}">`
            + ls.map((l, i) => `<tspan x="${r(x)}" dy="${i ? lh : 0}">${esc(l)}</tspan>`).join("") + `</text>`;
    };
    const svg: string[] = [];
    const name = (p: P) => p.id ?? (p.label ? p.label.split("\n")[0]! : p.kind);
    for (const p of L.order) {
        const g = L.boxes.get(p)!, b = { x: g.x * S, y: g.y * S, w: g.w * S, h: g.h * S };
        const [fill, stroke] = tone(p.tone);
        if (p.kind === "group") { if ((p.id || p.widgetId) && p !== L.root) svg.push(`<rect${part(p)} x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" fill="transparent"/>`); continue; }
        if (p.kind === "space") continue;
        if (p.kind === "band") { // a grid stripe: pale fill under everything placed after it, not selectable
            svg.push(`<rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" rx="10" fill="${p.tone === "none" ? "none" : fill}" fill-opacity="0.55" stroke="none"/>`);
            continue;
        }
        if (p.kind === "text") { const a = part(p, p.label?.slice(0, 24)); svg.push(`<g${a}>${lines(b.x + b.w / 2, b.y, p.label ?? "", p.font, { fill: p.muted ? st.muted : st.ink, bold: p.bold })}</g>`); continue; }
        if (p.kind === "box") {
            const a = part(p, p.label);
            const tx = p.titleAlign === "center" ? b.x + b.w / 2 : b.x + 12;
            // A box is a folder, not a card: pale fill, dashed outline and a title in its tone, so the cards inside stand out.
            const ink = p.tone === "plain" || p.tone === "none" || !p.tone ? st.muted : stroke;
            if (st.flat && p.dashed !== false) { // samurai group card: pale fill in its tone, a thin outline in the same tone as its outlined cards, title in the tone (inside, or above the card with titleAbove)
                const up = (p.titleAbove ?? 0) * S;
                svg.push(`<g${a}><rect x="${r(b.x)}" y="${r(b.y + up)}" width="${r(b.w)}" height="${r(b.h - up)}" rx="14" fill="${p.tone === "none" ? "none" : fill}"${p.borderless && p.tone !== "none" ? ' fill-opacity="0.5"' : ""}${p.tone === "none" || p.borderless ? "" : ` stroke="${!p.tone || p.tone === "neutral" || p.tone === "plain" ? st.muted : stroke}" stroke-width="1.25" stroke-opacity="0.25"`}/>`
                    + (p.label ? lines(p.titleAlign === "center" ? b.x + b.w / 2 : b.x + 16, up ? b.y + up - Math.round(p.font * 1.3) * 0.65 : b.y + 12, p.label, Math.round(p.font * 1.3), { bold: p.bold, fill: p.blackText || ink === st.muted || p.tone === "neutral" ? st.ink : stroke, anchor: p.titleAlign === "center" ? "middle" : "start" }) : "") + `</g>`);
                continue;
            }
            if (st.flat) { // samurai frame (dashed: false): solid outline in its tone, white inside, spaced capital title
                const fx = b.x + b.w / 2, t = (p.label ?? "").toUpperCase();
                svg.push(`<g${a}><rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" rx="14" fill="${st.bg}" stroke="${p.tone === "none" ? "none" : stroke}" stroke-width="${!p.tone || p.tone === "neutral" || p.tone === "plain" ? 2 : 2.5}"/>`
                    + (t ? `<text x="${r(fx)}" y="${r(b.y + 10 + p.font * 0.9)}" font-size="${Math.round(p.font * 0.85)}" font-weight="500" letter-spacing="0.18em" fill="${!p.tone || p.tone === "neutral" || p.tone === "plain" ? st.ink : stroke}" text-anchor="middle">${esc(t)}</text>` : "") + `</g>`);
                continue;
            }
            svg.push(`<g${a}><rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" rx="12" fill="${fill}" fill-opacity="${p.tone === "plain" ? 1 : 0.45}" stroke="${p.tone === "none" ? st.tones.neutral[1] : stroke}"${p.dashed !== false ? ' stroke-dasharray="6 4"' : ""}/>`
                + (p.label ? lines(tx, b.y + 10, p.label, p.font, { bold: true, fill: ink, anchor: p.titleAlign === "center" ? "middle" : "start" }) : "") + `</g>`);
            continue;
        }
        const a = part(p, p.label);
        const small = Math.round(p.font * 0.8), lh = p.font * 1.2 * (p.label ?? "").split("\n").length, nh = p.note ? small * 1.2 * p.note.split("\n").length + 2 : 0;
        const cap = p.kind === "drum" ? Math.round(p.font * 0.5) : 0;
        const top = b.y + (b.h - lh - nh) / 2; // a drum has no inner rim line, so its text centres on the whole shape
        if (st.flat) { // a card: pale fill, no outline; a product (coloured tone) names itself in its colour
            const coloured = p.tone && !["neutral", "plain", "none", "blue"].includes(p.tone);
            const edge = p.outline ? ` stroke="${!p.tone || p.tone === "neutral" || p.tone === "plain" ? st.muted : stroke}" stroke-width="1.25" stroke-opacity="0.4"` : ""; // outlined card: sits on a filled group
            const shape = p.kind === "drum"
                ? `<path d="M${r(b.x)} ${r(b.y + cap)}a${r(b.w / 2)} ${cap} 0 0 1 ${r(b.w)} 0v${r(b.h - 2 * cap)}a${r(b.w / 2)} ${cap} 0 0 1 ${r(-b.w)} 0z" fill="${p.outline ? st.bg : fill}"${edge}/>`
                : `<rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" rx="10" fill="${p.tone === "plain" || p.outline ? st.bg : fill}"${edge}/>`;
            svg.push(`<g${a}>${shape}${lines(b.x + b.w / 2, top, p.label ?? "", p.font, { fill: coloured && !p.blackText ? stroke : st.ink, bold: !!coloured && !!p.note })}${p.note ? lines(b.x + b.w / 2, top + lh + 2, p.note, small, { fill: st.ink }) : ""}</g>`);
            continue;
        }
        const shape = p.kind === "drum"
            ? `<path d="M${r(b.x)} ${r(b.y + cap)}a${r(b.w / 2)} ${cap} 0 0 1 ${r(b.w)} 0v${r(b.h - 2 * cap)}a${r(b.w / 2)} ${cap} 0 0 1 ${r(-b.w)} 0z" fill="${fill}" stroke="${stroke}"/>`
            : `<rect x="${r(b.x)}" y="${r(b.y)}" width="${r(b.w)}" height="${r(b.h)}" rx="6" fill="${fill}" stroke="${stroke}"/>`;
        svg.push(`<g${a}>${shape}${lines(b.x + b.w / 2, top, p.label ?? "", p.font)}${p.note ? lines(b.x + b.w / 2, top + lh + 2, p.note, small, { fill: st.muted }) : ""}</g>`);
    }
    const heads = new Set<string>(); // one arrowhead marker per wire colour
    // marker ids are document-global: several sheets on one page must not share them
    const mkp = `dr-ah-${String(opts.sheet ?? "").replace(/[^\w-]/g, "_")}-${Bun.hash([...(opts.wires ?? []).map(w => w.from.tone ?? "")].join()).toString(36)}`;
    // Every wire is selectable: by its id, else its label, else "<from>--<to>".
    for (const w of opts.wires ?? []) {
        const a = part({ id: w.id, widgetId: w.widgetId, label: w.label ?? `${name(w.from)} → ${w.to.map(name).join(", ")}` }, w.label ?? `${name(w.from)}--${w.to.map(name).join("-")}`);
        const dash = w.dashed ? ' stroke-dasharray="6 5"' : "";
        // samurai: a wire takes the outline colour of the piece it leaves; neutral sources keep the grey line
        const wc = st.flat && w.from.tone && !["neutral", "plain", "none"].includes(w.from.tone) ? tone(w.from.tone)[1] : st.line;
        heads.add(wc); const mk = `${mkp}-${[...heads].indexOf(wc)}`;
        const paths = w.segs.map(s => `<path d="${s.pts.map((p, i) => `${i ? "L" : "M"}${r(p[0] * S)} ${r(p[1] * S)}`).join("")}" fill="none" stroke="${wc}" stroke-width="1.5"${wc === st.line ? "" : ' stroke-opacity="0.6"'}${dash}${s.arrow ? ` marker-end="url(#${mk})"` : ""}${s.arrow && w.both ? ` marker-start="url(#${mk})"` : ""}/>`).join("");
        const pill = (x: number, y: number, mid: boolean) => { // samurai: a monospace grey pill
            const fs = st.small, tw = w.label!.length * fs * 0.62 + 16, x0 = mid ? x - tw / 2 : x + 2;
            if (mid) y -= 10; // above a horizontal wire, not on it
            return `<text x="${r(x0 + tw / 2)}" y="${r(y)}" font-size="${fs}" font-family="IBM Plex Mono, ui-monospace, monospace" letter-spacing="0.04em" text-anchor="middle" fill="${st.muted}">${esc(w.label!.toUpperCase())}</text>`;
        };
        const label = w.label && w.labelAt && st.flat ? pill(w.labelAt[0] * S, w.labelAt[1] * S, w.labelAnchor === "middle") : w.label && w.labelAt ? `<text x="${r(w.labelAt[0] * S)}" y="${r(w.labelAt[1] * S)}" font-size="${st.small}"${w.labelAnchor === "middle" ? ' text-anchor="middle"' : ""} fill="${st.muted}" stroke="${st.bg}" stroke-width="4" paint-order="stroke" stroke-linejoin="round">${esc(w.label)}</text>` : "";
        svg.push(`<g${a}>${paths}${label}</g>`);
    }
    const W = Math.ceil(L.w * S), H = Math.ceil(L.h * S);
    const g = Math.max(0, opts.grid ?? 0) * S;
    let gridLines = "";
    if (g >= S) { // the grid starts at the root's corner, so pieces of a matrix sit on its lines
        const o = L.boxes.get(L.root)!, ox = (o.x * S) % g, oy = (o.y * S) % g, d: string[] = [];
        for (let x = ox; x <= W; x += g) d.push(`M${r(x)} 0V${H}`);
        for (let y = oy; y <= H; y += g) d.push(`M0 ${r(y)}H${W}`);
        gridLines = `<path d="${d.join("")}" stroke="${st.tones.neutral[1]}" stroke-opacity="0.18" stroke-width="1" fill="none"/>`;
    }
    const body = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${st.flat ? "Inter, system-ui, sans-serif" : "IBM Plex Sans, Inter, system-ui, sans-serif"}">`
        + `<rect width="${W}" height="${H}" fill="${st.bg}"/>${gridLines}<defs>${[...heads].map((c, i) => `<marker id="${mkp}-${i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">${st.flat ? `<path d="M1 1L9 5L1 9" fill="none" stroke="${c}"${c === st.line ? "" : ' stroke-opacity="0.6"'} stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` : `<path d="M0 0L10 5L0 10z" fill="${c}"/>`}</marker>`).join("")}</defs>`
        + svg.join("") + `</svg>`;
    return ctx.fns.diagramer.selectable({ sheet: opts.sheet, svg: body, attrs: ["data-part"], labels, maxScale: opts.maxScale ?? 2 });
}
