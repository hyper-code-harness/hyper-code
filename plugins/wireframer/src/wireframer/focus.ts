/**
 * Moves the Wireframer canvas to one board or widget and selects it, so the person sees what you mean.
 *
 * Use to show a place in a design instead of describing it: the open preview pans and zooms until the board (or widget) fills the view, and the tab comes to the front. Works on the running page, without reloading it.
 * @param opts.board Board id from studio.json, e.g. contacts.
 * @param opts.widget Widget id to focus instead of a whole board, e.g. contacts.all.elena.
 * @param opts.file Workspace-relative design folder, when several Wireframer tabs are open.
 * @param opts.itemId Canvas tab id, when already known.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id from studio.json, e.g. contacts. */
        board?: string;
        /** Widget id to focus instead of a whole board, e.g. contacts.all.elena. */
        widget?: string;
        /** Workspace-relative design folder, when several Wireframer tabs are open. */
        file?: string;
        /** Canvas tab id, when already known. */
        itemId?: number;
    },
): Promise<{ itemId: number; id: string; file: string }> {
    const id = opts.widget ?? (opts.board ? "screen." + opts.board : "");
    if (!id) throw new Error("Pass board or widget");
    const tab = await ctx.fns.wireframer.tab({ file: opts.file, itemId: opts.itemId });
    const doc = await ctx.fns.wireframer.document({ project: tab.project, file: tab.file });
    if (!doc.boards.some(b => b.ids.includes(id))) throw new Error(`No "${id}" in ${doc.folder}. Boards: ${doc.boards.map(b => b.id).join(", ")}`);
    // The page watches state.focus; a new n makes it move even to the place it showed last time.
    await ctx.fns.canvas.setState({ agentId: tab.agentId, itemId: tab.itemId, state: { focus: { id, n: Date.now() } } });
    await ctx.fns.canvas.update({ agentId: tab.agentId, open: true, activeItemId: tab.itemId });
    return { itemId: tab.itemId, id, file: tab.file };
}
