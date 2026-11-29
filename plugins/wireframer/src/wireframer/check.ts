/**
 * Draws a design folder without opening it and reports what is in it: every board with its widget count, and the problems found.
 *
 * Use after writing or editing a design when no tab of it is open, or before opening one: a board that is missing or failed to render, a duplicate or unselectable widget id, a board without its root, trouble with parts/, design.css or the kits and styles studio.json names. With an open tab use wireframer.refresh, which also draws the tab again.
 * @param opts.file Workspace-relative design folder or its studio.json.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative design folder or its studio.json. */
        file: string;
    },
): Promise<{ file: string; title: string; boards: Array<{ id: string; file: string; caption: string; widgets: number; error?: string }>; problems: types.wireframer.Design["problems"] }> {
    const ws = await ctx.fns.workspace.get({});
    if (ws.host && ws.host !== "local") throw new Error("Local project required");
    const doc = await ctx.fns.wireframer.document({ project: ws.dir, file: opts.file, fresh: true });
    return { file: doc.files[0]!.path, title: doc.title, boards: doc.boards.map(b => ({ id: b.id, file: b.file, caption: b.caption, widgets: b.widgets, ...(b.error ? { error: b.error } : {}) })), problems: doc.problems };
}
