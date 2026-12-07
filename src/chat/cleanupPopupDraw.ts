/**
 * Draws the card of one self-compaction cleanup for the app popup from its model
 *
 * The pure half of chat.cleanupPopup (docs/draw-functions.md).
 * @param opts.agentId Agent the cleanup belongs to.
 * @param opts.cleanupId Cleanup id.
 * @param opts.found Whether the cleanup exists.
 * @param opts.reason Why it ran: self, end_of_run, critical, sleep.
 * @param opts.status applied, nothing, discarded, undone, open.
 * @param opts.beforeK Size before, thousands of tokens.
 * @param opts.afterK Size after, thousands of tokens.
 * @param opts.note What the model said when it kept everything.
 * @param opts.folds Folds made in it.
 * @param opts.notes Memory notes written during it.
 * @param opts.canUndo Whether the undo button is shown.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent the cleanup belongs to. */ agentId: string;
    /** Cleanup id. */ cleanupId: number;
    /** Whether the cleanup exists. */ found: boolean;
    /** Why it ran: self, end_of_run, critical, sleep. */ reason: string;
    /** applied, nothing, discarded, undone, open. */ status: string;
    /** Size before, thousands of tokens. */ beforeK: number | null;
    /** Size after, thousands of tokens. */ afterK: number | null;
    /** What the model said when it kept everything. */ note: string | null;
    /** Folds made in it. */ folds: Array<{ range: string; recall: string; k: number; summary: string; lesson: string | null; constraints: string | null; unverified: string | null; undone: boolean }>;
    /** Memory notes written during it. */ notes: Array<{ key: string; title: string }>;
    /** Whether the undo button is shown. */ canUndo: boolean;
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: v });
    const title = `Cleanup cl-${opts.cleanupId}`;
    if (!opts.found) return ctx.fns.ui.popupContent({ title, html: `<p class="text-sm text-ui-muted">Not found.</p>` });
    // Saved = what the folds took minus what replaced them; before/after are only estimates and misled (188K → 58K for 394K → 190K).
    const saved = opts.folds.filter((f) => !f.undone).reduce((n, f) => n + Number(f.k) - Math.ceil((String(f.summary).length + String(f.lesson ?? "").length + String(f.constraints ?? "").length) / 4000), 0);
    const reason: Record<string, string> = { self: "the agent folded on its own", end_of_run: "asked at the end of a run", critical: "critical context size", sleep: "sleep turn in a pause" };
    const head = `<p class="text-xs text-ui-muted">${esc(reason[opts.reason] ?? opts.reason)} · ${esc(opts.status)}${saved ? ` · saved ${esc(saved)}K` : ""}</p>`;
    const folds = opts.folds.map((f) => `<li class="rounded-lg border border-ui-border p-2${f.undone ? " opacity-50" : ""}">
  <div class="text-2xs text-faint">${esc(f.range)} · ${esc(f.k)}K${f.undone ? " · undone" : ""} · originals: <code>recall("${esc(f.recall)}")</code></div>
  <div class="mt-1 whitespace-pre-wrap text-sm">${esc(f.summary)}</div>
  ${f.lesson ? `<div class="mt-1 text-xs"><b>lesson:</b> ${esc(f.lesson)}</div>` : ""}
  ${f.constraints ? `<div class="mt-1 text-xs"><b>constraints:</b> ${esc(f.constraints)}</div>` : ""}
  ${f.unverified ? `<div class="mt-1 text-xs text-warning"><b>unverified:</b> ${esc(f.unverified)}</div>` : ""}
</li>`).join("");
    const notes = opts.notes.length ? `<div class="text-xs"><b>Memory:</b> ${opts.notes.map((n) => `<code>${esc(n.key)}</code>${n.title ? ` — ${esc(n.title)}` : ""}`).join(", ")}</div>` : "";
    const note = opts.note ? `<div class="text-xs"><b>Kept:</b> ${esc(opts.note)}</div>` : "";
    const undo = opts.canUndo ? `<form hx-popup="chat.undoCleanup" hx-popup-params='${esc(JSON.stringify({ agentId: opts.agentId, cleanupId: opts.cleanupId }))}'>${ctx.fns.w.button({ label: "Undo this cleanup", size: "md", submit: true, marks: { action: "undo-cleanup" } })}<p class="mt-1 text-2xs text-faint">Folded rows come back in full from the next request. Memory notes stay.</p></form>` : "";
    return ctx.fns.ui.popupContent({ title, html: `<div class="space-y-3">${head}${folds ? `<ul class="space-y-2">${folds}</ul>` : ""}${notes}${note}${undo}</div>` });
}
