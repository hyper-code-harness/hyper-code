/**
 * Measures text the way diagramer.draw lays it out, without drawing anything
 *
 * Use before composing to decide an arrangement: whether labels fit a width, how wide a column must be. Lines split on "\n"; with `width` the text is also wrapped at spaces to that width. Returns the lines and the block size in px (line height 1.2 × size).
 * @param opts.text Text to measure; "\n" starts a new line.
 * @param opts.font Font size in px. @default 15 @minimum 8 @maximum 40
 * @param opts.bold Measure the bold face. @default false
 * @param opts.width Wrap at spaces to this width in px; omitted = no wrapping. @minimum 10
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Text to measure; "\n" starts a new line. */
        text: string;
        /** Font size in px. @default 15 @minimum 8 @maximum 40 */
        font?: number;
        /** Measure the bold face. @default false */
        bold?: boolean;
        /** Wrap at spaces to this width in px; omitted = no wrapping. @minimum 10 */
        width?: number;
    },
): { w: number; h: number; lines: string[] } {
    const size = opts.font ?? 15, weight = opts.bold ? 600 : 400;
    const wOf = (s: string) => ctx.fns.svg.measureText({ text: s, size, weight }).width * 1.06;
    const lines: string[] = [];
    for (const para of opts.text.split("\n")) {
        if (!opts.width) { lines.push(para); continue; }
        let cur = "";
        for (const word of para.split(" ")) {
            const next = cur ? cur + " " + word : word;
            if (cur && wOf(next) > opts.width) { lines.push(cur); cur = word; } else cur = next;
        }
        lines.push(cur);
    }
    return { w: Math.ceil(Math.max(0, ...lines.map(wOf))), h: Math.round(size * 1.2 * lines.length), lines };
}
