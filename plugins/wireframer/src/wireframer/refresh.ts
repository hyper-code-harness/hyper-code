/**
 * Draws a Wireframer preview again from its board sources and reports what is on it.
 *
 * Use after editing a board: the open tab is drawn again in place (camera and selection are kept in the tab state), and the answer lists every board with its widget count plus the problems found — a board that failed to render, a duplicate widget id, a board without its root. To only read what is wrong on the tab, without drawing it again, use wireframer.problems.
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
): Promise<{ itemId: number; file: string; boards: Array<{ id: string; widgets: number; error?: string }>; problems: types.wireframer.Design["problems"] }> {
    const tab = await ctx.fns.wireframer.tab({ file: opts.file, itemId: opts.itemId });
    const told: Map<number, { seq: number }> | undefined = (ctx.state as any).wireframer?.told;
    const before = told?.get(tab.itemId)?.seq;
    const doc = await ctx.fns.wireframer.document({ project: tab.project, file: tab.file, fresh: true });
    // A new drawing has already told the tab to draw itself; one that came out the same has not, and was asked for.
    if ((ctx.state as any).wireframer?.told?.get(tab.itemId)?.seq === before) await ctx.fns.canvas.refresh({ agentId: tab.agentId, itemId: tab.itemId });
    return { itemId: tab.itemId, file: tab.file, boards: doc.boards.map(b => ({ id: b.id, widgets: b.widgets, ...(b.error ? { error: b.error } : {}) })), problems: doc.problems };
}
