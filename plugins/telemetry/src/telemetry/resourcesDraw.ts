// Pure drawing of the CPU / Memory / GPU pages: the model is final — every
// label, number and point is decided by telemetry.resources — and this file
// only places it. Charts are hand-placed SVG so the page needs no script and
// survives a live morph unchanged.

type Series = { label: string; color: string; values: Array<number | null>; dashed?: boolean };
type Chart = { title: string; unit: string; note?: string; max: number; series: Series[] };

const W = 960;
const H = 180;
const PAD = { l: 52, r: 12, t: 10, b: 22 };

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/**
 * Draw the CPU, Memory or GPU resources page from a finished model.
 *
 * Pure: no database, clock or formatting. Each chart is an SVG with one line per
 * series over shared time slots; null slots break the line (gaps), restart
 * markers are vertical rules, gap ranges are shaded.
 *
 * @param opts.title Page heading.
 * @param opts.subtitle Line under the heading: window, sample count, pid.
 * @param opts.tabs View switcher links (CPU / Memory / GPU).
 * @param opts.ranges Window links (hour / day / week).
 * @param opts.cards Current-value cards.
 * @param opts.slots Time labels of the x axis, one per slot.
 * @param opts.restarts Slot indexes where the process id changed, with their label.
 * @param opts.gaps Slot ranges with no samples.
 * @param opts.charts Charts to draw, top to bottom.
 * @param opts.notes Explanations shown under the charts.
 * @param opts.empty Message instead of charts when there is no data.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Page heading. */
    title: string;
    /** Line under the heading: window, sample count, pid. */
    subtitle: string;
    /** View switcher links (CPU / Memory / GPU). */
    tabs: Array<{ label: string; href: string; selected: boolean }>;
    /** Window links (hour / day / week). */
    ranges: Array<{ label: string; href: string; selected: boolean }>;
    /** Current-value cards. */
    cards: Array<{ label: string; value: string; hint: string; tone?: "default" | "warn" }>;
    /** Time labels of the x axis, one per slot. */
    slots: string[];
    /** Slot indexes where the process id changed, with their label. */
    restarts: Array<{ at: number; label: string }>;
    /** Slot ranges with no samples. */
    gaps: Array<{ from: number; to: number }>;
    /** Charts to draw, top to bottom. */
    charts: Chart[];
    /** Explanations shown under the charts. */
    notes: string[];
    /** Message instead of charts when there is no data. */
    empty?: string;
}): string {
    const pill = (l: { label: string; href: string; selected: boolean }) =>
        `<a href="${esc(l.href)}" data-canvas-open="replace" class="rounded-md px-2.5 py-1 text-xs ${l.selected ? "bg-surface-2 font-medium text-default" : "text-muted hover:text-default"}">${esc(l.label)}</a>`;
    const head = `<div class="flex flex-wrap items-center justify-between gap-3">
  <div class="min-w-0"><div class="text-sm font-semibold tracking-tight">${esc(opts.title)}</div><div class="mt-0.5 text-micro text-faint">${esc(opts.subtitle)}</div></div>
  <div class="flex items-center gap-3"><nav class="flex gap-1">${opts.tabs.map(pill).join("")}</nav><span class="text-faint">·</span><nav class="flex gap-1">${opts.ranges.map(pill).join("")}</nav></div>
</div>`;
    const cards = `<div class="grid grid-cols-2 gap-3 md:grid-cols-4">${opts.cards.map(c => `<div class="rounded-lg border border-default px-4 py-3">
  <div class="text-2xs uppercase tracking-wide text-faint">${esc(c.label)}</div>
  <div class="mt-1 text-lg tabular-nums ${c.tone === "warn" ? "text-warning" : ""}">${esc(c.value)}</div>
  <div class="mt-0.5 text-micro text-faint">${esc(c.hint)}</div></div>`).join("")}</div>`;
    if (opts.empty) {
        return `<div class="mx-auto w-full max-w-[1200px] space-y-4 px-5 py-6">${head}<div class="rounded-lg border border-default px-4 py-8 text-center text-xs text-faint">${esc(opts.empty)}</div></div>`;
    }

    const n = Math.max(2, opts.slots.length);
    const x = (i: number) => PAD.l + (i / (n - 1)) * (W - PAD.l - PAD.r);
    const ticks = [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1];

    const chart = (c: Chart) => {
        const max = c.max > 0 ? c.max : 1;
        const y = (v: number) => PAD.t + (1 - Math.min(v, max) / max) * (H - PAD.t - PAD.b);
        const gaps = opts.gaps.map(g => `<rect x="${x(g.from).toFixed(1)}" y="${PAD.t}" width="${Math.max(2, x(g.to) - x(g.from)).toFixed(1)}" height="${H - PAD.t - PAD.b}" fill="currentColor" opacity="0.06"/>`).join("");
        const restarts = opts.restarts.map(r => `<line x1="${x(r.at).toFixed(1)}" x2="${x(r.at).toFixed(1)}" y1="${PAD.t}" y2="${H - PAD.b}" stroke="#dc2626" stroke-width="1" stroke-dasharray="3 3"><title>${esc(r.label)}</title></line>`).join("");
        const grid = [0, 0.5, 1].map(f => {
            const yy = PAD.t + (1 - f) * (H - PAD.t - PAD.b);
            return `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${yy}" y2="${yy}" stroke="currentColor" opacity="0.08"/><text x="${PAD.l - 6}" y="${yy + 3}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.5">${esc(fmtAxis(max * f))}</text>`;
        }).join("");
        const xlabels = ticks.map(i => `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}" font-size="10" fill="currentColor" opacity="0.5">${esc(opts.slots[i] ?? "")}</text>`).join("");
        const lines = c.series.map(s => {
            let d = "";
            let pen = false;
            s.values.forEach((v, i) => {
                if (v == null) { pen = false; return; }
                d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
                pen = true;
            });
            return `<path d="${d}" fill="none" stroke="${esc(s.color)}" stroke-width="1.6"${s.dashed ? ` stroke-dasharray="4 3"` : ""}/>`;
        }).join("");
        const legend = c.series.map(s => `<span class="inline-flex items-center gap-1.5"><span class="inline-block h-0.5 w-3" style="background:${esc(s.color)}"></span>${esc(s.label)}</span>`).join("");
        return `<section class="rounded-lg border border-default px-4 py-3">
  <div class="flex items-start justify-between gap-4"><div><div class="text-xs font-medium">${esc(c.title)}</div>${c.note ? `<div class="mt-0.5 text-micro text-faint">${esc(c.note)}</div>` : ""}</div>
  <div class="flex flex-wrap justify-end gap-3 text-micro text-muted">${legend}<span class="text-faint">${esc(c.unit)}</span></div></div>
  <svg viewBox="0 0 ${W} ${H}" class="mt-2 h-auto w-full text-default" role="img" aria-label="${esc(c.title)}">${gaps}${grid}${restarts}${lines}${xlabels}</svg>
</section>`;
    };

    const notes = opts.notes.length ? `<ul class="space-y-1 text-micro text-faint">${opts.notes.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    return `<div class="mx-auto w-full max-w-[1200px] space-y-4 px-5 py-6">${head}${cards}${opts.charts.map(chart).join("")}${notes}</div>`;
}

function fmtAxis(v: number): string {
    if (v >= 1e9) return `${(v / 1e9).toFixed(v >= 1e10 ? 0 : 1)}G`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}k`;
    return v >= 10 ? String(Math.round(v)) : v.toFixed(1);
}
