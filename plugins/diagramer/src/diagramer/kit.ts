/**
 * Returns synchronous constructors for hand-arranged diagrams composed from measured pieces
 *
 * Use when a dense block diagram must follow a known arrangement (a stack of layers, groups of chips, side panels) and neither diagramer.sketch (one tree, auto arrows) nor diagramer.flow fits. Every piece knows its size when built — text is measured — so parts are ordinary functions returning pieces, composed with row/col/wrap/grid/box (box fits around its body, like TikZ fit) and placed at offsets with place where the picture is not a tree. Wires connect named pieces by anchors after layout: `"vfs.s"`, `"vfs.s@0.3"`, `"a.e+(0,-8)"`, `"a.s |- b.e"`, with link routes `-|`, `|-`, `|-|` and fan for one trunk into many. Colours are the sketch theme tones. render returns one selectable sheet: every piece with an id is `<sheet>.<id>`. Throws on duplicate ids and on wires that name a missing piece.
 * @param opts.theme Sketch colour theme. @default "ibm"
 * @param opts.fontSize Base font size in px. @default 15 @minimum 10 @maximum 24
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Sketch colour theme. @default "ibm" */
        theme?: "ibm" | "pastel" | "mono" | "dark" | "samurai";
        /** Base font size in px. @default 15 @minimum 10 @maximum 24 */
        fontSize?: number;
    },
): types.diagramer.KitTools {
    type S = types.diagramer.Shape;
    type K = types.diagramer.KitTools;
    type Box = { x: number; y: number; w: number; h: number };
    type Out = Parameters<S["draw"]>[2];
    const fs = Math.min(24, Math.max(10, opts.fontSize ?? 15));
    const st = ctx.fns.diagramer.sketch.style({ theme: opts.theme, fontSize: Math.max(12, fs) });
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const measure: K["measure"] = (text, size = fs, weight = 400) => Math.max(...text.split("\n").map(l => ctx.fns.svg.measureText({ text: l, size, weight }).width * 1.06));
    const tone = (t: types.diagramer.sketch.Tone | "plain" | "none" | undefined): [string, string] =>
        t === "none" ? ["none", "none"] : t === "plain" ? [st.bg, st.tones.neutral[1]] : st.tones[t ?? "neutral"];
    const named = (out: Out, id: string | undefined, label: string | undefined, b: Box) => {
        if (!id) return "";
        if (out.used.has(id)) throw new Error(`diagramer.kit: duplicate id ${id}`);
        out.used.add(id); out.at.set(id, b); if (label) out.labels[id] = label.replace(/\n/g, " ");
        return ` data-part="${esc(id)}"`;
    };
    const textSvg = (x: number, y: number, label: string, size: number, o: { fill?: string; bold?: boolean; anchor?: string; rotate?: number } = {}) => {
        const lines = label.split("\n"), lh = size * 1.2;
        const rot = o.rotate ? ` transform="rotate(${o.rotate} ${x} ${y})"` : "";
        return `<text x="${x}" y="${y}" font-size="${size}" fill="${o.fill ?? st.ink}"${o.bold ? ' font-weight="600"' : ""} text-anchor="${o.anchor ?? "middle"}"${rot}>`
            + lines.map((l, i) => `<tspan x="${x}" dy="${i ? lh : 0}">${esc(l)}</tspan>`).join("") + `</text>`;
    };
    /** Height of a text block whose first baseline sits at 0.8·size below its top. */
    const textH = (label: string, size: number) => Math.round(size * (1.2 * label.split("\n").length));

    const text: K["text"] = (label, o = {}) => {
        const size = o.size ?? fs, tw = Math.ceil(measure(label, size, o.bold ? 600 : 400)), th = textH(label, size);
        const [w, h] = o.rotate === -90 ? [th, tw] : [tw, th];
        return { w, h, id: o.id, draw: (x, y, out) => {
            const part = named(out, o.id, label, { x, y, w, h });
            const fill = o.muted ? st.muted : st.ink;
            const body = o.rotate === -90
                ? textSvg(x + size * 0.85, y + h, label, size, { fill, bold: o.bold, anchor: "start", rotate: -90 })
                : textSvg(o.align === "start" ? x : x + w / 2, y + size * 0.85, label, size, { fill, bold: o.bold, anchor: o.align === "start" ? "start" : "middle" });
            out.svg.push(part ? `<g${part}>${body}</g>` : body);
        } };
    };

    const chip: K["chip"] = (label, o = {}) => {
        const size = o.size ?? fs, lines = label.split("\n").length;
        const w = o.w ?? Math.ceil(measure(label, size) + size * 1.1), h = o.h ?? Math.round(size * (0.9 + 1.2 * lines));
        return { w, h, id: o.id, draw: (x, y, out) => {
            const [fill, stroke] = tone(o.tone);
            const part = named(out, o.id ?? `chip.${label.replace(/\s+/g, "_")}.${out.used.size}`, label, { x, y, w, h });
            out.svg.push(`<g${part}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${stroke}"/>`
                + textSvg(x + w / 2, y + h / 2 + size * 0.35 - (lines - 1) * size * 0.6, label, size) + `</g>`);
        } };
    };

    const box: K["box"] = (title, o = {}) => {
        const size = o.size ?? fs, pad = o.pad ?? Math.round(fs * 0.7), gap = o.gap ?? Math.round(fs * 0.5);
        const tw = title ? Math.ceil(measure(title, size, o.bold ? 600 : 400)) : 0, th = title ? textH(title, size) : 0;
        const b = o.body;
        const w = Math.max(o.w ?? 0, tw + 2 * pad, b ? b.w + 2 * pad : 0);
        const h = Math.max(o.h ?? 0, b ? pad + (title ? th + gap : 0) + b.h + pad : th + 2 * pad);
        return { w, h, id: o.id, draw: (x, y, out) => {
            const [fill, stroke] = tone(o.tone);
            const part = named(out, o.id, title, { x, y, w, h });
            out.svg.push(`<g${part}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.round ?? 6}" fill="${fill}" stroke="${stroke}"${o.dashed ? ' stroke-dasharray="6 4"' : ""}/>`);
            const start = o.titleAlign === "start";
            if (title) out.svg.push(textSvg(start ? x + pad : x + w / 2, (b ? y + pad : y + (h - th) / 2) + size * 0.85, title, size, { bold: o.bold, anchor: start ? "start" : "middle" }));
            out.svg.push(`</g>`);
            if (b) {
                const top = y + pad + (title ? th + gap : 0), room = h - (top - y) - pad;
                const bx = o.bodyAlign === "start" ? x + pad : o.bodyAlign === "end" ? x + w - pad - b.w : x + (w - b.w) / 2;
                b.draw(bx, top + Math.max(0, (room - b.h) / 2), out);
            }
        } };
    };

    const along = (main: "x" | "y") => (children: S[], o: { gap?: number; align?: "start" | "center" | "end" } = {}): S => {
        const gap = o.gap ?? Math.round(fs * 0.5);
        const len = (s: S) => main === "x" ? s.w : s.h, cross = (s: S) => main === "x" ? s.h : s.w;
        const L = children.reduce((a, c) => a + len(c), 0) + gap * Math.max(0, children.length - 1), C = Math.max(0, ...children.map(cross));
        const [w, h] = main === "x" ? [L, C] : [C, L];
        return { w, h, draw: (x, y, out) => {
            let p = 0;
            for (const c of children) {
                const off = o.align === "start" ? 0 : o.align === "end" ? C - cross(c) : (C - cross(c)) / 2;
                main === "x" ? c.draw(x + p, y + off, out) : c.draw(x + off, y + p, out);
                p += len(c) + gap;
            }
        } };
    };
    const row: K["row"] = along("x"), col: K["col"] = along("y");

    const wrap: K["wrap"] = (children, o) => {
        const gap = o.gap ?? 6, lines: S[][] = [[]];
        let used = 0;
        for (const c of children) {
            const line = lines[lines.length - 1]!;
            if (line.length && used + gap + c.w > o.width) { lines.push([c]); used = c.w; } else { used += (line.length ? gap : 0) + c.w; line.push(c); }
        }
        return col(lines.map(l => row(l, { gap })), { gap, align: o.align === "start" ? "start" : "center" });
    };

    const grid: K["grid"] = (children, o) => {
        const gap = o.gap ?? 6, cw = Math.max(0, ...children.map(c => c.w)), ch = Math.max(0, ...children.map(c => c.h));
        const rows = Math.ceil(children.length / o.columns);
        return { w: o.columns * cw + gap * (o.columns - 1), h: rows * ch + gap * Math.max(0, rows - 1), draw: (x, y, out) =>
            children.forEach((c, i) => c.draw(x + (i % o.columns) * (cw + gap) + (cw - c.w) / 2, y + Math.floor(i / o.columns) * (ch + gap) + (ch - c.h) / 2, out)) };
    };

    const space: K["space"] = (w, h = 0) => ({ w, h, draw: () => {} });
    const pad: K["pad"] = (child, p) => {
        const q = typeof p === "number" ? { l: p, r: p, t: p, b: p } : p;
        const l = q.l ?? 0, r = q.r ?? 0, t = q.t ?? 0, b = q.b ?? 0;
        return { w: child.w + l + r, h: child.h + t + b, id: child.id, draw: (x, y, out) => child.draw(x + l, y + t, out) };
    };
    const place: K["place"] = (items, o = {}) => {
        const w = Math.max(0, ...items.map(([s, dx]) => dx + s.w)), h = Math.max(0, ...items.map(([s, , dy]) => dy + s.h));
        return { w, h, id: o.id, draw: (x, y, out) => { named(out, o.id, undefined, { x, y, w, h }); for (const [s, dx, dy] of items) s.draw(x + dx, y + dy, out); } };
    };

    // ---- wires: anchors are resolved after layout ----
    const sideRe = /^(.+)\.(n|s|e|w|c|ne|nw|se|sw)(?:@([0-9.]+))?(?:\+\((-?[0-9.]+),\s*(-?[0-9.]+)\))?$/;
    const point = (a: string, at: Map<string, Box>): [number, number] => {
        const m = sideRe.exec(a.trim());
        if (!m) throw new Error(`diagramer.kit: bad anchor ${a}`);
        const b = at.get(m[1]!);
        if (!b) throw new Error(`diagramer.kit: a wire names a piece that is not in the diagram: ${m[1]}`);
        const f = m[3] === undefined ? 0.5 : Number(m[3]), side = m[2]!;
        const px = side.includes("w") ? b.x : side.includes("e") ? b.x + b.w : b.x + b.w * f;
        const py = side.includes("n") ? b.y : side.includes("s") ? b.y + b.h : b.y + b.h * f;
        const [ox, oy] = [Number(m[4] ?? 0), Number(m[5] ?? 0)];
        return side === "n" || side === "s" ? [px + ox, py + oy] : side === "e" || side === "w" ? [px + ox, py + oy] : [px + ox, py + oy];
    };
    const resolve = (a: string | [number, number], at: Map<string, Box>): [number, number] => {
        if (Array.isArray(a)) return a;
        if (a.includes("|-")) { const [p, q] = a.split("|-").map(s => point(s, at)); return [p![0], q![1]]; }
        if (a.includes("-|")) { const [p, q] = a.split("-|").map(s => point(s, at)); return [q![0], p![1]]; }
        return point(a, at);
    };

    const under: K["under"] = (items, o) => {
        const gap = o.gap ?? 8, h = Math.max(0, ...items.map(([c]) => c.h));
        return { w: o.w, h, draw: (x, y, out) => {
            let next = x;
            for (const [c, a] of items) {
                const want = a ? resolve(a, out.at)[0] - c.w / 2 : next;
                const cx = Math.max(next, want);
                c.draw(cx, y + h - c.h, out);
                next = cx + c.w + gap;
            }
        } };
    };
    const wire: K["wire"] = (points, o = {}) => ({ points, ...o });
    const link: K["link"] = (from, to, route = "-", o = {}) => {
        const { mid, ...rest } = o;
        if (route === "-") return { points: [from, to], ...rest };
        // corner points are expressed as anchors combining both ends, resolved later
        const f = typeof from === "string" ? from : null, t = typeof to === "string" ? to : null;
        if (!f || !t) throw new Error("diagramer.kit: routed links need named anchors");
        if (route === "-|") return { points: [from, `${f} -| ${t}`, to], ...rest };
        if (route === "|-") return { points: [from, `${t} -| ${f}`, to], ...rest };
        return { points: [from, to], ...rest, fan: { from, to: [to], drop: mid ?? -1 } };
    };
    const fan: K["fan"] = (from, to, o = {}) => ({ points: [], fan: { from, to, drop: o.drop ?? -1 } });

    const render: K["render"] = (o) => {
        const m = o.margin ?? 12, out: Out = { svg: [], at: new Map(), labels: {}, used: new Set() };
        o.root.draw(m, m, out);
        const lines: string[] = [];
        let k = 0;
        for (const wr of o.wires ?? []) {
            const paths: [number, number][][] = [];
            if (wr.fan) {
                const s = resolve(wr.fan.from, out.at), ends = wr.fan.to.map(t => resolve(t, out.at));
                const top = Math.min(...ends.map(e => e[1])), busY = wr.fan.drop >= 0 ? s[1] + wr.fan.drop : (s[1] + top) / 2;
                if (ends.length === 1) paths.push([s, [s[0], busY], [ends[0]![0], busY], ends[0]!]);
                else {
                    const xs = [s[0], ...ends.map(e => e[0])];
                    lines.push(`<path d="M${s[0]} ${s[1]}V${busY}M${Math.min(...xs)} ${busY}H${Math.max(...xs)}" fill="none" stroke="${st.line}" stroke-width="1.5"/>`);
                    for (const e of ends) paths.push([[e[0], busY], e]);
                }
            } else paths.push(wr.points.map(p => resolve(p, out.at)));
            const head = wr.head ?? "end";
            const id = wr.id;
            const attrs = `fill="none" stroke="${st.line}" stroke-width="1.5"${head !== "none" ? ' marker-end="url(#kit-ah)"' : ""}${head === "both" ? ' marker-start="url(#kit-ah)"' : ""}${wr.dashed ? ' stroke-dasharray="5 4"' : ""}`;
            const d = paths.map(ps => ps.map((p, i) => `${i ? "L" : "M"}${Math.round(p[0] * 10) / 10} ${Math.round(p[1] * 10) / 10}`).join("")).join("");
            if (id && out.used.has(id)) throw new Error(`diagramer.kit: duplicate id ${id}`);
            const part = id ? ` data-part="${esc(id)}"` : "";
            if (id) { out.used.add(id); if (wr.label) out.labels[id] = wr.label; }
            let label = "";
            if (wr.label) {
                const [lx, ly] = wr.labelAt ? resolve(wr.labelAt, out.at) : (() => { const p = paths[0]!, a = p[0]!, b = p[1] ?? a; return [(a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2]; })();
                label = textSvg(lx, ly, wr.label, st.small, { fill: st.muted, anchor: "start" }).replace("<text ", `<text stroke="${st.bg}" stroke-width="4" paint-order="stroke" stroke-linejoin="round" `);
            }
            lines.push(`<g${part}${id ? "" : ` data-wire="${++k}"`}><path d="${d}" ${attrs}/>${label}</g>`);
        }
        const W = Math.ceil(o.root.w + 2 * m), H = Math.ceil(o.root.h + 2 * m);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="IBM Plex Sans, Inter, system-ui, sans-serif">`
            + `<rect width="${W}" height="${H}" fill="${st.bg}"/>`
            + `<defs><marker id="kit-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${st.line}"/></marker></defs>`
            + out.svg.join("") + lines.join("") + `</svg>`;
        return ctx.fns.diagramer.selectable({ sheet: o.sheet, svg, attrs: ["data-part"], labels: out.labels, maxScale: o.maxScale ?? 2 });
    };

    return { style: st, measure, text, chip, box, row, col, wrap, grid, space, pad, place, under, wire, link, fan, render };
}
