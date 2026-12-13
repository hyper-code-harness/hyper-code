// Pure drawing of the "Processes" tab: every word and number is final in the
// model (telemetry.procs); this file only places it. The picking chart is a row
// of plain links (one per slot) so a click is ordinary canvas navigation.

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
type Link = { label: string; href: string; selected: boolean };
type Row = { name: string; pid: number; started: string; value: string; peak: string; minutes: string; series: Array<number | null> };

/**
 * Draw the per-process "who loaded the machine" page from a finished model.
 *
 * Pure: no database, clock or formatting. A clickable machine-load strip (CPU,
 * GPU, memory per slot; marked where per-process lists exist), the selection's
 * cards, three top-N tables with sparklines, an optional Powerlog app-group
 * table and notes.
 *
 * @param opts.title Page heading.
 * @param opts.subtitle Selection, length and data source.
 * @param opts.tabs Resource tabs.
 * @param opts.ranges Picking-chart windows.
 * @param opts.spans Selection lengths.
 * @param opts.sorts Table orders.
 * @param opts.nowHref Link back to "now", null when already there.
 * @param opts.slots Picking-chart slots.
 * @param opts.source Where the tables came from.
 * @param opts.collecting Whether per-process collection is switched on.
 * @param opts.cards Summary cards.
 * @param opts.tables Top-N tables.
 * @param opts.powerlog Powerlog app-group table, null when not shown.
 * @param opts.notes Explanations.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Page heading. */
    title: string;
    /** Selection, length and data source. */
    subtitle: string;
    /** Resource tabs. */
    tabs: Link[];
    /** Picking-chart windows. */
    ranges: Link[];
    /** Selection lengths. */
    spans: Link[];
    /** Table orders. */
    sorts: Link[];
    /** Link back to "now", null when already there. */
    nowHref: string | null;
    /** Picking-chart slots. */
    slots: Array<{ label: string; cpu: number | null; gpu: number | null; mem: number | null; hasProcs: boolean; selected: boolean; href: string }>;
    /** Where the tables came from. */
    source: "recorded" | "ondemand" | "none";
    /** Whether per-process collection is switched on. */
    collecting: boolean;
    /** Summary cards. */
    cards: Array<{ label: string; value: string; hint: string; tone?: "default" | "warn" }>;
    /** Top-N tables. */
    tables: Array<{ title: string; unit: string; rows: Row[]; empty?: string }>;
    /** Powerlog app-group table, null when not shown. */
    powerlog: { note: string; rows: Array<{ group: string; cpu: string; gpu: string; energy: string }> } | null;
    /** Explanations. */
    notes: string[];
}): string {
    const pill = (l: Link) => `<a href="${esc(l.href)}" data-canvas-open="replace" class="rounded-md px-2.5 py-1 text-xs ${l.selected ? "bg-surface-2 font-medium text-default" : "text-muted hover:text-default"}">${esc(l.label)}</a>`;
    const nav = (links: Link[]) => `<nav class="flex gap-1">${links.map(pill).join("")}</nav>`;
    const head = `<div class="flex flex-wrap items-center justify-between gap-3">
  <div class="min-w-0"><div class="text-sm font-semibold tracking-tight">${esc(opts.title)}</div><div class="mt-0.5 text-micro text-faint">${esc(opts.subtitle)}</div></div>
  <div class="flex items-center gap-3">${nav(opts.tabs)}<span class="text-faint">·</span>${nav(opts.ranges)}</div>
</div>`;

    const H = 64;
    const bar = (v: number | null, color: string) => v == null ? "" : `<span class="block w-full" style="height:${Math.max(1, Math.round((Math.min(v, 100) / 100) * H))}px;background:${color}"></span>`;
    const strip = `<section class="rounded-lg border border-default px-4 py-3">
  <div class="flex items-start justify-between gap-4"><div><div class="text-xs font-medium">Machine load — click a bar to pick an interval</div>
  <div class="mt-0.5 text-micro text-faint">CPU of all cores (blue), system GPU (purple), used RAM (grey line); a dot below means process lists exist for that minute</div></div>
  <div class="flex items-center gap-2 text-micro text-muted">${nav(opts.spans)}${opts.nowHref ? `<a href="${esc(opts.nowHref)}" data-canvas-open="replace" class="rounded-md border border-default px-2 py-0.5 text-xs">now</a>` : ""}</div></div>
  <div class="mt-2 flex items-end gap-px" style="height:${H + 8}px">${opts.slots.map(s => {
        const empty = s.cpu == null && s.gpu == null;
        return `<a href="${esc(s.href)}" data-canvas-open="replace" title="${esc(`${s.label} · CPU ${s.cpu == null ? "—" : Math.round(s.cpu) + "%"} · GPU ${s.gpu == null ? "—" : Math.round(s.gpu) + "%"} · RAM ${s.mem == null ? "—" : Math.round(s.mem) + "%"}${s.hasProcs ? " · has lists" : ""}`)}" class="relative flex h-full min-w-0 flex-1 items-end gap-px ${s.selected ? "bg-surface-2 outline outline-1 outline-current" : empty ? "bg-surface-2/40" : "hover:bg-surface-2"}">
    <span class="flex h-full flex-1 items-end">${bar(s.cpu, "#2563eb")}</span><span class="flex h-full flex-1 items-end">${bar(s.gpu, "#7c3aed")}</span>
    ${s.mem == null ? "" : `<span class="absolute inset-x-0 h-px bg-current opacity-30" style="bottom:${Math.round((Math.min(s.mem, 100) / 100) * H)}px"></span>`}
    ${s.hasProcs ? `<span class="absolute -bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current opacity-50"></span>` : ""}</a>`;
    }).join("")}</div>
  <div class="mt-2 flex justify-between text-micro text-faint"><span>${esc(opts.slots[0]?.label ?? "")}</span><span>${esc(opts.slots.at(-1)?.label ?? "")}</span></div>
</section>`;

    const banner = opts.collecting ? "" : `<div class="rounded-lg border border-default px-4 py-2 text-micro text-muted">Continuous recording of process lists is off (processTopEnabled=false). For "now" the tables come from the collector's latest snapshot; for the past only Powerlog app groups are available.</div>`;

    const cards = `<div class="grid grid-cols-2 gap-3 md:grid-cols-4">${opts.cards.map(c => `<div class="rounded-lg border border-default px-4 py-3">
  <div class="text-2xs uppercase tracking-wide text-faint">${esc(c.label)}</div>
  <div class="mt-1 text-lg tabular-nums ${c.tone === "warn" ? "text-warning" : ""}">${esc(c.value)}</div>
  <div class="mt-0.5 text-micro text-faint">${esc(c.hint)}</div></div>`).join("")}</div>`;

    const spark = (vs: Array<number | null>) => {
        if (vs.length < 2) return "";
        const max = Math.max(1e-9, ...vs.map(v => v ?? 0));
        const w = 80, h = 16;
        let d = "", pen = false;
        vs.forEach((v, i) => {
            if (v == null) { pen = false; return; }
            d += `${pen ? "L" : "M"}${((i / (vs.length - 1)) * w).toFixed(1)} ${(h - (v / max) * h).toFixed(1)}`;
            pen = true;
        });
        return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="text-muted"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`;
    };
    const th = (t: string, right = false) => `<th class="px-2 py-1 font-normal ${right ? "text-right" : "text-left"}">${t}</th>`;
    const table = (t: (typeof opts.tables)[number]) => `<section class="rounded-lg border border-default px-4 py-3">
  <div class="flex items-baseline justify-between gap-3"><div class="text-xs font-medium">${esc(t.title)}</div><div class="text-micro text-faint">${esc(t.unit)}</div></div>
  ${t.rows.length ? `<table class="mt-2 w-full text-xs tabular-nums"><thead class="text-micro text-faint"><tr>${th("process")}${th("PID", true)}${th("started", true)}${th("value", true)}${th("peak", true)}${th("min", true)}${th("trend", true)}</tr></thead><tbody>${t.rows.map(r => `<tr class="border-t border-default">
    <td class="max-w-[16rem] truncate px-2 py-1" title="${esc(r.name)}">${esc(r.name)}</td><td class="px-2 py-1 text-right text-muted">${r.pid}</td><td class="px-2 py-1 text-right text-muted">${esc(r.started)}</td>
    <td class="px-2 py-1 text-right font-medium">${esc(r.value)}</td><td class="px-2 py-1 text-right">${esc(r.peak)}</td><td class="px-2 py-1 text-right text-muted">${esc(r.minutes)}</td><td class="px-2 py-1 text-right">${spark(r.series)}</td></tr>`).join("")}</tbody></table>`
        : `<div class="mt-2 py-4 text-center text-micro text-faint">${esc(t.empty ?? "no data for this interval")}</div>`}
</section>`;

    const pl = opts.powerlog ? `<section class="rounded-lg border border-default px-4 py-3">
  <div class="text-xs font-medium">App groups (Powerlog, retrospective)</div><div class="mt-0.5 text-micro text-faint">${esc(opts.powerlog.note)}</div>
  ${opts.powerlog.rows.length ? `<table class="mt-2 w-full text-xs tabular-nums"><thead class="text-micro text-faint"><tr>${th("app group")}${th("CPU", true)}${th("GPU", true)}${th("energy", true)}</tr></thead><tbody>${opts.powerlog.rows.map(r => `<tr class="border-t border-default"><td class="max-w-[20rem] truncate px-2 py-1" title="${esc(r.group)}">${esc(r.group)}</td><td class="px-2 py-1 text-right">${esc(r.cpu)}</td><td class="px-2 py-1 text-right">${esc(r.gpu)}</td><td class="px-2 py-1 text-right text-muted">${esc(r.energy)}</td></tr>`).join("")}</tbody></table>` : ""}
</section>` : "";

    const sorts = `<div class="flex items-center justify-end gap-2 text-micro text-faint">sort ${nav(opts.sorts)}</div>`;
    const notes = opts.notes.length ? `<ul class="space-y-1 text-micro text-faint">${opts.notes.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    return `<div class="mx-auto w-full max-w-[1200px] space-y-4 px-5 py-6">${head}${strip}${banner}${cards}${sorts}<div class="space-y-4">${opts.tables.map(table).join("")}</div>${pl}${notes}</div>`;
}
