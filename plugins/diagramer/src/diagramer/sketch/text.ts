/**
 * Makes a line of small grey text that takes part in a sketch diagram's arrangement
 *
 * Use for a caption or a one-line explanation inside a zone or column of a sketch diagram (diagramer.sketch.render). Returns plain data.
 * @param opts.text The text.
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** The text. */
        text: string;
    },
): types.diagramer.sketch.Node {
    return { kind: "text", label: opts.text };
}
