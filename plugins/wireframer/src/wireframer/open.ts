/**
 * Opens a design folder on the Hyper canvas as boards you can pan, select and ask about.
 *
 * Use to show a code-defined design of the current local workspace. Nothing is installed: the boards are read from the folder. A design that is already open keeps its tab, camera and selection and is drawn again from source.
 * @param opts.file Workspace-relative design folder or its studio.json.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative design folder or its studio.json. */
        file: string;
    },
): Promise<{ id: number; file: string; boards: number; reused: boolean; problems: types.wireframer.Design["problems"] }> {
    const ws = await ctx.fns.workspace.get({});
    if (ws.host && ws.host !== "local") throw new Error("Local project required");
    const agentId = (await ctx.fns.agent.current({})).id;
    const doc = await ctx.fns.wireframer.document({ project: ws.dir, file: opts.file });
    const file = doc.files[0]!.path;
    const shown = await ctx.fns.canvas.show({ agentId, kind: "wireframer.design", args: { project: ws.dir, file } });
    // An open tab shows what it rendered when its frame loaded: draw it again from the current source.
    if (shown.reused) await ctx.fns.canvas.refresh({ agentId, itemId: shown.id });
    return { id: shown.id, file, boards: doc.boards.length, reused: shown.reused, problems: doc.problems };
}
