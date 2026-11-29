/**
 * Draws an interaction scenario as a selectable sheet body for a Diagramer board
 *
 * Use inside a board file of a diagram design: build actors and steps with ctx.fns.diagrams.scenarioHelpers, then return `d.board({ title, body: await ctx.fns.diagramer.scenario({ sheet: d.id, model }) })`. Validates with diagrams.scenarioValidate and lays the scenario out for a board: actor columns spread over the whole sheet width, large readable type, actions as boxes on lifelines, nested phase bands, dashed replies, every message naming its kind. Tags every actor, message, action and phase with a widget id `<sheet>.<id>`, so the person can click it on the canvas and Ask agent about it. Explicit `{ id }` on a step gives it a stable handle the agent finds in the source; generated ids (step-1, …) follow call order. Text widths are estimated. Returns trusted SVG markup scaled to the board width.
 * @param opts.sheet Board id the sheet is drawn on (`d.id`); prefixes every widget id.
 * @param opts.model Scenario: ordered actors and message/action/phase steps; at most 30 actors and 200 steps.
 * @param opts.width Drawing width in px; match the board width. @default 1140 @minimum 480 @maximum 4000
 * @param opts.fontSize Text size in px; everything else scales with it. @default 24 @minimum 11 @maximum 32
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id the sheet is drawn on (`d.id`); prefixes every widget id. */
        sheet: string;
        /** Scenario: ordered actors and message/action/phase steps; at most 30 actors and 200 steps. */
        model: types.diagrams.Scenario;
        /** Drawing width in px; match the board width. @default 1140 @minimum 480 @maximum 4000 */
        width?: number;
        /** Text size in px; everything else scales with it. @default 24 @minimum 11 @maximum 32 */
        fontSize?: number;
    },
): Promise<string> {
    await ctx.fns.diagrams.scenarioValidate({ model: opts.model });
    const model = opts.model;
    const W = Math.round(Math.min(4000, Math.max(480, opts.width ?? 1140)));
    const fs = Math.min(32, Math.max(11, opts.fontSize ?? 24));
    const lh = Math.round(fs * 1.25), cw = fs * 0.5, u = fs / 14;
    const esc = (s: string) => Bun.escapeHTML(s);
    const wrap = (s: string, n: number) => {
        const chars = Array.from(s.replace(/\s+/g, " ")); const lines: string[] = [];
        while (chars.length > n) { let cut = n; for (let i = n - 1; i > 0; i--) if (chars[i] === " ") { cut = i + 1; break; } lines.push(chars.splice(0, cut).join("").trim()); }
        if (chars.length) lines.push(chars.join("")); return lines.length ? lines : [""];
    };
    const fit = (px: number) => Math.max(8, Math.floor(px / cw));
    const text = (lines: string[], x: number, y: number, anchor = "middle", extra = "") => `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="#161616" font-size="${fs}"${extra}>${lines.map((l, i) => `<tspan x="${x}" dy="${i ? lh : 0}">${esc(l)}</tspan>`).join("")}</text>`;

    const pad = Math.round(6 * u), n = Math.max(1, model.actors.length);
    const col = (W - 2 * pad) / n;
    const boxW = Math.round(Math.min(col - 14 * u, 420 * u));
    const cx = new Map(model.actors.map((a, i) => [a.id, Math.round(pad + col * (i + 0.5))]));
    const actorLines = new Map(model.actors.map(a => [a.id, wrap(a.label, fit(boxW - 24 * u))]));
    const actorH = Math.round(Math.max(...[...actorLines.values()].map(l => l.length), 1) * lh + 18 * u);
    const top = Math.round(4 * u);

    const out: string[] = [];
    const bands: string[] = [];
    let y = top + actorH + Math.round(14 * u);
    const layout = (steps: types.diagrams.Scenario["steps"], depth: number) => {
        for (const s of steps) {
            if (s.type === "phase") {
                const x = Math.round(2 * u + depth * 8 * u), w = W - 2 * x;
                const lines = wrap(s.title, fit(w - 32 * u));
                const y0 = y; y += lines.length * lh + Math.round(10 * u);
                const at = bands.length; bands.push("");
                layout(s.steps, depth + 1);
                y += Math.round(4 * u);
                bands[at] = `<g data-phase-id="${esc(s.id)}"><rect x="${x}" y="${y0}" width="${w}" height="${y - y0}" rx="${Math.round(8 * u)}" fill="${depth % 2 ? "#ffffff" : "#f6f7f9"}" stroke="#d4d4d8"/>${text(lines, x + 14 * u, y0 + lh, "start", ' font-weight="600"')}</g>`;
                y += Math.round(8 * u);
            } else if (s.type === "action") {
                const x0 = cx.get(s.actor)!, w = boxW;
                const lines = wrap(s.label, fit(w - 24 * u)), h = Math.round(lines.length * lh + 14 * u);
                out.push(`<g data-action-id="${esc(s.id)}"><rect x="${x0 - w / 2}" y="${y}" width="${w}" height="${h}" rx="${Math.round(8 * u)}" fill="#f6f2ff" stroke="#8a3ffc" stroke-width="${1.2 * u}"/>${text(lines, x0, y + (h - lines.length * lh) / 2 + fs * 0.85)}</g>`);
                y += h + Math.round(10 * u);
            } else {
                const x1 = cx.get(s.from)!, x2 = cx.get(s.to)!, self = s.from === s.to;
                const span = self ? col * 0.8 : Math.abs(x2 - x1) + col * 0.3;
                const lines = wrap(`${s.kind}: ${s.label}`, fit(span));
                const ty = y + fs; y += lines.length * lh + Math.round(4 * u);
                const dash = s.kind === "reply" ? ` stroke-dasharray="${6 * u} ${5 * u}"` : "";
                const a = 8 * u, sw = 1.4 * u;
                if (self) {
                    const lw = Math.round(Math.min(col * 0.45, 120 * u)), h = Math.round(28 * u);
                    out.push(`<g data-message-id="${esc(s.id)}"><path d="M${x1} ${y}H${x1 + lw}V${y + h}H${x1}" fill="none" stroke="#525252" stroke-width="${sw}"${dash}/><path d="M${x1 + a} ${y + h - a / 2}L${x1} ${y + h}L${x1 + a} ${y + h + a / 2}" fill="none" stroke="#0f62fe" stroke-width="${sw}"/>${text(lines, x1 + 10 * u, ty, "start")}</g>`);
                    y += h + Math.round(12 * u);
                } else {
                    const sign = x2 > x1 ? 1 : -1;
                    out.push(`<g data-message-id="${esc(s.id)}"><path d="M${x1} ${y}H${x2}" fill="none" stroke="#525252" stroke-width="${sw}"${dash}/><path d="M${x2 - sign * a} ${y - a / 2}L${x2} ${y}L${x2 - sign * a} ${y + a / 2}" fill="none" stroke="#0f62fe" stroke-width="${sw}"/><rect x="${Math.min(x1, x2)}" y="${ty - fs - 4 * u}" width="${Math.abs(x2 - x1)}" height="${y - ty + fs + 8 * u}" fill="transparent"/>${text(lines, (x1 + x2) / 2, ty)}</g>`);
                    y += Math.round(12 * u);
                }
            }
        }
    };
    layout(model.steps, 0);
    const H = y + Math.round(4 * u);
    const lifelines = model.actors.map(a => `<path d="M${cx.get(a.id)} ${top + actorH}V${H - 4 * u}" stroke="#c6c6c6" stroke-width="${u}" stroke-dasharray="${5 * u} ${5 * u}" fill="none"/>`);
    const actors = model.actors.map(a => {
        const x0 = cx.get(a.id)!, lines = actorLines.get(a.id)!;
        return `<g data-actor-id="${esc(a.id)}"><rect x="${x0 - boxW / 2}" y="${top}" width="${boxW}" height="${actorH}" rx="${Math.round(8 * u)}" fill="#edf5ff" stroke="#0f62fe" stroke-width="${1.2 * u}"/>${text(lines, x0, top + (actorH - lines.length * lh) / 2 + fs * 0.85, "middle", ' font-weight="600"')}</g>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" font-family="IBM Plex Sans,Inter,Arial,sans-serif"><title>${esc(model.title ?? "Scenario")}</title>${bands.join("")}${lifelines.join("")}${out.join("")}${actors.join("")}</svg>`;

    const labels: Record<string, string> = {};
    for (const a of model.actors) labels[a.id] = a.label;
    const walk = (steps: types.diagrams.Scenario["steps"]) => {
        for (const s of steps) {
            if (s.type === "phase") { labels[s.id] = s.title; walk(s.steps); }
            else if (s.type === "action") labels[s.id] = s.label;
            else labels[s.id] = `${s.kind}: ${s.label}`;
        }
    };
    walk(model.steps);
    return ctx.fns.diagramer.selectable({ sheet: opts.sheet, svg, labels, attrs: ["data-actor-id", "data-message-id", "data-action-id", "data-phase-id"] });
}
