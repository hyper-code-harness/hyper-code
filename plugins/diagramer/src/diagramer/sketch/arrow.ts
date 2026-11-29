/**
 * Makes an arrow between two pieces of a sketch diagram
 *
 * Use to connect pieces made with diagramer.sketch.box/drum/zone; pass the list of arrows to diagramer.sketch.render. The arrow runs straight down/up when the pieces overlap horizontally, straight across when they overlap vertically, otherwise bends once. Returns plain data.
 * @param opts.from Start piece, or its id (label when it has no id).
 * @param opts.to End piece, or its id.
 * @param opts.label Text next to the arrow, just past its start.
 * @param opts.dashed Dashed line. @default false
 * @param opts.at Where along the span the two pieces share the arrow runs, 0..1. @default 0.5 @minimum 0 @maximum 1
 * @param opts.id Selection id. @default "<from>--<to>" when labelled
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Start piece, or its id (label when it has no id). */
        from: types.diagramer.sketch.Node | string;
        /** End piece, or its id. */
        to: types.diagramer.sketch.Node | string;
        /** Text next to the arrow, just past its start. */
        label?: string;
        /** Dashed line. @default false */
        dashed?: boolean;
        /** Where along the span the two pieces share the arrow runs, 0..1. @default 0.5 @minimum 0 @maximum 1 */
        at?: number;
        /** Selection id. @default "<from>--<to>" when labelled */
        id?: string;
    },
): types.diagramer.sketch.Link {
    const key = (n: types.diagramer.sketch.Node | string) => typeof n === "string" ? n : n.id ?? n.label ?? "";
    return { from: key(opts.from), to: key(opts.to), label: opts.label, dashed: opts.dashed ?? false, at: Math.min(1, Math.max(0, opts.at ?? 0.5)), id: opts.id };
}
