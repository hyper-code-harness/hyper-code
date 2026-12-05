/**
 * Draws one snapshot block of a chat answer: a quiet frame with a caption saying what is shown, and a button.
 *
 * Pure: every word and the body are final in the model (docs/draw-functions.md). `original` is the HTML the block drew
 * when the answer was written; `missing` is an answer from before snapshots were kept, shown as code; `live` is the
 * block run again just now (not saved); `failed` is a recompute that threw.
 * @param opts.state Which picture the frame holds.
 * @param opts.lang Fence language, shown as the tag.
 * @param opts.caption Caption after the tag, e.g. "snapshot", "no snapshot — shown as code".
 * @param opts.ts When the original was drawn (ms); shown as a time after the caption.
 * @param opts.body Trusted, already sanitized HTML of the block.
 * @param opts.action The one button: its label and the POST that swaps this frame.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    state: "original" | "missing" | "live" | "failed";
    lang: string;
    caption: string;
    ts?: number;
    body: string;
    action?: { label: string; post: string; vals: Record<string, string> };
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    const time = opts.ts ? " · " + ctx.fns.w.time({ ts: opts.ts }) : "";
    const button = opts.action
        ? ctx.fns.w.button({ label: opts.action.label, size: "sm", tone: "ghost", marks: { action: "snapshot-" + (opts.state === "live" || opts.state === "failed" ? "original" : "recompute") },
            action: { post: opts.action.post, vals: opts.action.vals, target: "closest .md-snapshot", swap: "outerHTML" } })
        : "";
    return `<figure class="md-snapshot" data-state="${opts.state}"><figcaption class="md-snapshot-bar" data-no-copy>`
        + `<span class="md-snapshot-tag">${esc(opts.lang)}</span><span class="md-snapshot-caption">${esc(opts.caption)}${time}</span>${button}</figcaption>`
        + `<div class="md-snapshot-body">${opts.body}</div></figure>`;
}
