/**
 * Reads what is wrong on an open Wireframer tab as the person sees it now, without drawing it again.
 *
 * Use before saying a design is fine, and after an edit instead of guessing: the answer is the problems of the drawing the tab last fetched (a board that failed to render, a duplicate or unselectable widget id, a board without its root, trouble with parts, kits or styles), whether that drawing is still the current one, and the problems of the current one. All of it comes from wireframer.document, the same source wireframer.refresh, wireframer.check and wireframer.snapshot report from. When the sources changed since the tab drew itself, reading here makes the new drawing and the tab follows it by itself.
 * @param opts.file Workspace-relative design folder, when several Wireframer tabs are open.
 * @param opts.itemId Canvas tab id, when already known.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative design folder, when several Wireframer tabs are open. */
        file?: string;
        /** Canvas tab id, when already known. */
        itemId?: number;
    },
): Promise<{ itemId: number; file: string; onTab: { at: number; current: boolean; problems: types.wireframer.Design["problems"] } | null; boards: Array<{ id: string; widgets: number; error?: string }>; problems: types.wireframer.Design["problems"] }> {
    const tab = await ctx.fns.wireframer.tab({ file: opts.file, itemId: opts.itemId });
        const shown: Map<number, { picture: string; at: number; problems: types.wireframer.Design["problems"] }> | undefined = (ctx.state as any).wireframer?.shown;
        // read before the drawing is asked for: asking may tell the tab to draw itself again
        const seen = shown?.get(tab.itemId) ?? null;
        const doc = await ctx.fns.wireframer.document({ project: tab.project, file: tab.file });
        return {
            itemId: tab.itemId, file: tab.file,
            // null: the tab has not drawn itself since the server started (nobody has it on screen)
            onTab: seen ? { at: seen.at, current: seen.picture === doc.picture, problems: seen.problems } : null,
            boards: doc.boards.map(b => ({ id: b.id, widgets: b.widgets, ...(b.error ? { error: b.error } : {}) })),
            problems: doc.problems,
        };
}
