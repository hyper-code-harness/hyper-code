// A throwaway design for the Wireframer tests: one project folder with a version 2 design in it (studio.json,
// boards/, parts/, design.css) and a test ctx whose agent works in that project. Nothing is mounted anywhere.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkTestCtx } from "../../../src/_testCtx.entry";

const board = (title: string, body: string) =>
    `export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    return d.board({ title: ${JSON.stringify(title)}, body: ${body} });
}
`;

/** The boards of the fixture design, by name. `broken` throws, `twin` repeats an id of `list`, `bare` has no root, `shared` calls a part, `lost` calls a part that is not there. */
export const BOARDS: Record<string, string> = {
    list: board("People", `w.card({ widgetId: "list.card", title: "All people", flush: true, body: w.list({ body: w.listRow({ widgetId: "list.card.ann", label: "Ann <Lee>", detail: "Design", icon: "user" }) + w.listRow({ widgetId: "list.card.bob", label: "Bob", detail: "Sales" }) }) }) + '<div data-widget-id="list.blank"></div>'`),
    detail: board("Ann", `w.heading({ widgetId: "detail.title", title: "Ann Lee", meta: "Design" })`),
    broken: `export default async function (): Promise<string> { throw new Error("boom in <board>"); }\n`,
    twin: board("Twin", `w.badge({ widgetId: "list.card", text: "again" }) + w.badge({ widgetId: "twin.a", text: "a" }) + w.badge({ widgetId: "twin.a", text: "a" })`),
    bare: `export default async function (): Promise<string> { return "<p>no root</p>"; }\n`,
    shared: `export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.parts.frame({ title: "Shared", body: ctx.fns.w.badge({ widgetId: d.id + ".badge", text: "in " + d.number }) }); }\n`,
    lost: `export default async function (_ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.parts.nothing({}); }\n`,
    // a phone screen beside the desktop ones
    phone: board("Phone", `w.heading({ widgetId: d.id + ".title", title: "On a phone" })`).replace('body: ', 'width: 390, body: '),
    // imports a file of the project instead of a package
    importer: `import helper from "../../helper";\nexport default async function (_ctx: Context, d: types.wireframer.Scope): Promise<string> { return d.board({ title: helper(), body: "" }); }\n`,
    // never returns, in synchronous code
    spin: `export default async function (): Promise<string> { for (;;) {} }\n`,
    // reaches for the server instead of drawing
    reach: `export default async function (ctx: any, d: types.wireframer.Scope): Promise<string> { await ctx.fns.procs.db.select({ sql: "SELECT 1", params: [] }); return d.board({ title: "Reach", body: "" }); }\n`,
    // what a board sees of the server's state, and a line in <project>/designs/runs.log each time it runs
    probe: `import { appendFileSync } from "node:fs";\nexport default async function (ctx: any, d: types.wireframer.Scope): Promise<string> { appendFileSync(import.meta.dir + "/../../runs.log", "run\\n"); return d.board({ title: "Probe", body: '<b data-widget-id="probe.state">' + Object.keys(ctx.state).length + "/" + Object.keys(ctx.env).length + "</b>" }); }\n`,
};

/** The parts of the fixture design, by name. */
export const PARTS: Record<string, string> = {
    frame: `export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string }): string { return d.board({ title: opts.title, body: ctx.fns.w.heading({ widgetId: d.id + ".head", title: opts.title }) + opts.body }); }\n`,
};

/** Makes a project with a design of the given boards and a test ctx whose agent works in it. */
export async function designFixture(opts: { boards?: string[]; parts?: string[]; css?: string; manifest?: Record<string, unknown> } = {}) {
    const names = opts.boards ?? ["list", "detail"];
    const project = realpathSync(mkdtempSync(join(tmpdir(), "wf-project-")));
    const folder = join(project, "designs", "people");
    mkdirSync(join(folder, "boards"), { recursive: true });
    writeFileSync(join(folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards: names, ...(opts.manifest ?? {}) }));
    for (const id of names) if (BOARDS[id]) writeFileSync(join(folder, "boards", id + ".ts"), BOARDS[id]!);
    if (opts.parts?.length) { mkdirSync(join(folder, "parts")); for (const id of opts.parts) writeFileSync(join(folder, "parts", id + ".ts"), PARTS[id]!); }
    if (opts.css != null) writeFileSync(join(folder, "design.css"), opts.css);
    const ctx: any = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    const agent = await ctx.fns.agent.start({ model: "mock:test", title: "design", workspaceDir: project });
    // Calls made as the agent (wireframer.open reads the workspace and the current agent from the session).
    const as = Object.create(ctx); as.session = { kind: "agent", agentId: agent.id, agent: { id: agent.id, workspaceDir: project, workspaceHost: "" } };
    const cleanup = () => { for (const watcher of [...(ctx.state.wireframer?.watchers?.values() ?? [])]) watcher.close(); rmSync(project, { recursive: true, force: true }); };
    return { ctx, as, agent, project, folder, file: "designs/people", cleanup };
}
