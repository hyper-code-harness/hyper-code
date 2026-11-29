/**
 * Finds the Wireframer tab on an agent's canvas and the design it shows.
 *
 * Use before acting on a Wireframer preview (focus, refresh): resolves the tab by id, by design folder, or takes the active Wireframer tab. Throws with the list of open designs when the choice is ambiguous.
 * @param opts.file Workspace-relative design folder or manifest of the tab to find.
 * @param opts.itemId Canvas tab id, when already known.
 * @param opts.agentId Agent whose canvas to search. Defaults to the current agent.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative design folder or manifest of the tab to find. */
        file?: string;
        /** Canvas tab id, when already known. */
        itemId?: number;
        /** Agent whose canvas to search. Defaults to the current agent. */
        agentId?: string;
    },
): Promise<{ agentId: string; itemId: number; title: string; project: string; file: string; active: boolean }> {
    const agentId = String(opts.agentId ?? (await ctx.fns.agent.current({})).id);
    const tabs = (await ctx.fns.canvas.list({ agentId }))
        .filter(item => item.kind === "wireframer.design" && typeof item.args.project === "string" && typeof item.args.file === "string")
        .map(item => ({ itemId: item.id, title: item.title, project: String(item.args.project), file: String(item.args.file), active: item.active }));
    // "designs/x", "designs/x/", "./designs/x" and "." (a design in the project root) all name the same folder
    const tidy = (file: string) => file.replace(/^(\.\/)+/, "").replace(/\/+$/, "").replace(/^\.$/, "");
    const wanted = opts.file ? tidy(opts.file) : "";
    const found = opts.itemId != null ? tabs.filter(t => t.itemId === Number(opts.itemId))
        : opts.file ? tabs.filter(t => t.file === wanted || t.file === (wanted ? wanted + "/" : "") + "studio.json")
        : tabs.some(t => t.active) ? tabs.filter(t => t.active) : tabs;
    if (found.length !== 1) {
        const open = tabs.map(t => `${t.itemId}: ${t.file}`).join(", ") || "none";
        throw new Error(found.length ? `Several Wireframer tabs are open (${open}); pass file or itemId` : `No such Wireframer tab; open: ${open}. Open a design with wireframer.open({ file })`);
    }
    return { agentId, ...found[0]! };
}
