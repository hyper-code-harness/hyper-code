/**
 * Starts a new design folder: studio.json and one small working board per name.
 *
 * Use to begin a design; then edit the board files and open it with wireframer.open. The folder must not hold a design yet. Each board gets a heading and one card, with ids prefixed by the board name, so the design draws at once and shows the shape a board has.
 * @param opts.file Workspace-relative folder for the design, e.g. `designs/billing`.
 * @param opts.title Title of the design.
 * @param opts.boards Board names in order: lower-camel identifiers. @default ["main"]
 * @param opts.lang Lang of the page, e.g. `ru`. @default "en"
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative folder for the design, e.g. `designs/billing`. */
        file: string;
        /** Title of the design. */
        title: string;
        /** Board names in order: lower-camel identifiers. @default ["main"] */
        boards?: string[];
        /** Lang of the page, e.g. `ru`. @default "en" */
        lang?: string;
    },
): Promise<{ file: string; created: string[] }> {
    const fs = await import("node:fs/promises"); const path = await import("node:path");
    const ws = await ctx.fns.workspace.get({});
    if (ws.host && ws.host !== "local") throw new Error("Local project required");
    const rel = String(opts.file ?? "").replace(/\/+$/, "");
    if (!rel || path.isAbsolute(rel) || rel.split("/").includes("..")) throw new Error("Expected a workspace-relative folder");
    const title = String(opts.title ?? "").trim();
    if (!title) throw new Error("Pass a title");
    const names = opts.boards?.length ? opts.boards : ["main"];
    for (const name of names) if (typeof name !== "string" || !/^[a-z][a-zA-Z0-9]{0,59}$/.test(name) || names.indexOf(name) !== names.lastIndexOf(name)) throw new Error("Invalid or duplicate board name: " + JSON.stringify(name).slice(0, 80));
    if (opts.lang != null && !/^[a-z]{2}(-[A-Za-z]{2})?$/.test(opts.lang)) throw new Error("Invalid lang");
    const root = await fs.realpath(ws.dir);
    const folder = path.resolve(root, rel);
    // the nearest existing ancestor decides where the folder really is: a link out of the workspace is refused
    let existing = folder;
    while (!(await fs.stat(existing).catch(() => null))) existing = path.dirname(existing);
    const real = await fs.realpath(existing);
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error("Folder outside the workspace");
    if (await fs.stat(path.join(folder, "studio.json")).catch(() => null)) throw new Error(`${rel} already holds a design`);
    await fs.mkdir(path.join(folder, "boards"), { recursive: true });
    // an existing `boards` may be a link: the files must land in this folder, not wherever it points
    const realFolder = await fs.realpath(folder);
    if (await fs.realpath(path.join(folder, "boards")) !== path.join(realFolder, "boards")) throw new Error("boards is a link out of the design folder");
    const created: string[] = [];
    const write = async (name: string, text: string) => { await fs.writeFile(path.join(folder, name), text, { flag: "wx" }); created.push(path.join(rel, name)); };
    await write("studio.json", JSON.stringify({ version: 2, title, ...(opts.lang ? { lang: opts.lang } : {}), boards: names }, null, 2) + "\n");
    for (const name of names) {
        const label = name.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
        await write(`boards/${name}.ts`, `/** ${label}: describe this screen in one line. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: d.id + ".title", title: ${JSON.stringify(label)}, meta: ${JSON.stringify(title)} });
    const cards = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "first", title: "First card", rows: [["one", "A row", "What it is about", "hint"]] },
    ] });
    return d.board({ title: ${JSON.stringify(label)}, body: heading + cards });
}
`);
    }
    return { file: rel, created };
}
