/**
 * Starts a diagram design folder with working flowchart and scenario sheets, ready to open on the canvas
 *
 * Use to begin drawing diagrams with a person: it writes `studio.json` and one small, already-drawing board per sheet (`boards/<id>.ts`), then you edit those files and open the folder with wireframer.open({ file }). A `flow` sheet uses svg.flowHelpers + diagramer.flow, a `scenario` sheet diagrams.scenarioHelpers + diagramer.scenario; both use explicit ids so Ask agent finds the exact source line. The folder must not hold a design yet. Saving a sheet redraws the open tab by itself.
 * @param opts.file Workspace-relative folder, e.g. `diagrams/auth`.
 * @param opts.title Title of the diagram set.
 * @param opts.sheets Sheets in order: lower-camel id and kind. @default [{ id: "main", kind: "flow" }]
 * @param opts.lang Page language, e.g. `ru`. @default "en"
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative folder, e.g. `diagrams/auth`. */
        file: string;
        /** Title of the diagram set. */
        title: string;
        /** Sheets in order: lower-camel id and kind. @default [{ id: "main", kind: "flow" }] */
        sheets?: Array<{ id: string; kind: "flow" | "scenario"; title?: string }>;
        /** Page language, e.g. `ru`. @default "en" */
        lang?: string;
    },
): Promise<{ file: string; created: string[] }> {
    const sheets = opts.sheets?.length ? opts.sheets : [{ id: "main", kind: "flow" as const }];
    for (const s of sheets) if (s.kind !== "flow" && s.kind !== "scenario") throw new Error("Sheet kind must be flow or scenario");
    // Reuses the design-folder rules of wireframer (path checks, no overwrite), then replaces the starter boards.
    const made = await ctx.fns.wireframer.create({ file: opts.file, title: opts.title, boards: sheets.map(s => s.id), ...(opts.lang ? { lang: opts.lang } : {}) });
    const fs = await import("node:fs/promises"); const path = await import("node:path");
    const root = (await ctx.fns.workspace.get({})).dir;
    // Diagrams are wider than UI screens: two wide columns.
    const manifest = path.join(root, made.file, "studio.json");
    await fs.writeFile(manifest, JSON.stringify({ ...JSON.parse(await fs.readFile(manifest, "utf8")), boardWidth: 1200, columns: 2 }, null, 2) + "\n");
    const q = JSON.stringify;
    for (const s of sheets) {
        const title = s.title ?? s.id.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
        const body = s.kind === "flow" ? `/** ${title}: a flowchart. Explicit ids keep Ask agent pointing at the right line. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const { step, decision, database, link } = await ctx.fns.svg.flowHelpers({});
    const start = step("Request arrives", { id: "start" });
    const check = decision("Allowed?", { id: "check" });
    const store = database("Save to Postgres", { id: "store" });
    const deny = step("403 · Denied", { id: "deny" });
    const body = await ctx.fns.diagramer.flow({
        sheet: d.id,
        nodes: [start, check, store, deny],
        edges: [link(start, check), link(check, store, "Yes"), link(check, deny, "No")],
    });
    return d.board({ title: ${q(title)}, body });
}
` : `/** ${title}: an interaction scenario. Explicit ids keep Ask agent pointing at the right line. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const { actor, request, reply, action, phase } = await ctx.fns.diagrams.scenarioHelpers({});
    const user = actor("user", "User"), app = actor("app", "Application"), db = actor("db", "Database");
    const body = await ctx.fns.diagramer.scenario({
        sheet: d.id,
        model: { actors: [user, app, db], steps: [
            phase("Save", [
                request(user, app, "Submit form", { id: "submit" }),
                action(app, "Validate input", { id: "validate" }),
                request(app, db, "INSERT row", { id: "insert" }),
                reply(db, app, "id", { id: "inserted" }),
                reply(app, user, "201 Created", { id: "created" }),
            ], { id: "save" }),
        ] },
    });
    return d.board({ title: ${q(title)}, body });
}
`;
        await fs.writeFile(path.join(root, made.file, "boards", s.id + ".ts"), body);
    }
    return made;
}
