import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

let ctx: any;
let agentId = "";
const csrf = { "x-csrf-token": "valid" };
const post = (url: string, form: Record<string, string>) =>
    ctx.fns.procs.http.dispatch({ method: "POST", url, body: new URLSearchParams(form).toString(), headers: { ...csrf, "content-type": "application/x-www-form-urlencoded" } });

beforeAll(async () => {
    ctx = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    await (await import("./$migration_20331201120000_issues.ts")).default.up(ctx);
    await (await import("./$migration_20331201120100_issue_key_compat.ts")).default.up(ctx);
    await (await import("./$migration_20331201120200_issues_default_gen.ts")).default.up(ctx);
    ctx.state.registry.auth.verifyCsrf = async (_c: any, _s: any, o: any) => o.token === "valid";
    agentId = (await ctx.fns.agent.start({ model: "mock:a", title: "Builder" })).id;
});
afterAll(async () => { await ctx?.fns.procs.db.close?.({}); });

test("board view draws a column per status with the cards in it", async () => {
    await ctx.fns.issues.create({ title: "Card <one>", status: "In Progress", labels: ["ui"], assignees: [`agent:${agentId}`] });
    await ctx.fns.issues.create({ title: "Card two" });
    const html = await ctx.fns.issues.boardView({});
    for (const s of ["Backlog", "Todo", "In Progress", "In Review", "Done"]) expect(html).toContain(`data-status="${s}"`);
    expect(html).not.toContain('data-status="Canceled"');
    expect(html).toContain("Card &lt;one&gt;");
    expect(html).toContain('data-key="GEN-1"');
    expect(html).toContain('data-canvas-open="here"');
    expect(html).toContain("%22open%22%3A%22GEN-1%22%2C%22project%22%3A%22GEN%22");
    expect(html).toContain("%22open%22%3A%22new%22");
    expect(html).toContain("%22status%22%3A%22In%20Progress%22");
});

test("open= draws the issue in a drawer inside the same tab, closing goes back", async () => {
    const board = await ctx.fns.issues.boardView({ project: "GEN", open: "GEN-1" });
    expect(board).toContain('class="is-drawer"');
    expect(board).toContain("is-in-drawer");
    expect(board).toContain("is-current");
    expect(board).toContain('data-canvas-key="Escape"');
    const grid = await ctx.fns.issues.gridView({ sort: "key", open: "GEN-2" });
    expect(grid).toContain('class="is-drawer"');
    expect(grid).toContain("%22sort%22%3A%22key%22");
    const missing = await ctx.fns.issues.boardView({ project: "GEN", open: "GEN-999" });
    expect(missing).toContain('class="is-drawer"');
});

test("the issue form is one function: a canvas tab of its own and the drawer, new and edit", async () => {
    const model = await ctx.fns.issues.editor({ project: "GEN", status: "In Review", onlyModel: true });
    expect(model.mode).toBe("new");
    expect(model.status).toBe("In Review");
    expect(model.statuses.map((s: any) => s.name)).toContain("Backlog");
    const page = await ctx.fns.issues.editor({ project: "GEN" });
    expect(page).toContain('hx-post="/issues/save"');
    expect(page).toContain('hx-encoding="multipart/form-data"');
    expect(page).toContain("New issue");
    const drawer = await ctx.fns.issues.boardView({ project: "GEN", open: "new", status: "Todo" });
    expect(drawer).toContain('class="is-drawer"');
    expect(drawer).toContain("data-editor");
    expect(drawer).toContain('name="host"');
    const i = await ctx.fns.issues.create({ title: "Edit me", body: "old", labels: ["a"], assignees: [`agent:${agentId}`] });
    const edit = await ctx.fns.issues.editor({ key: i.key, onlyModel: true });
    expect(edit.mode).toBe("edit");
    expect(edit.title).toBe("Edit me");
    expect(edit.assignees.map((p: any) => p.name)).toEqual(["Builder"]);
    const inDrawer = await ctx.fns.issues.gridView({ open: i.key, edit: true });
    expect(inDrawer).toContain(`value="${i.key}"`);
    expect(inDrawer).toContain("Save");
    const view = await ctx.fns.issues.boardView({ project: "GEN", open: i.key });
    expect(view).toContain("data-desc");
    expect(view).toContain("is-author");
});

test("save creates and edits: whole assignee and label lists, files to disk", async () => {
    const made = await ctx.fns.issues.save({ project: "GEN", title: "Saved", body: "b", status: "In Review", priority: 2, labels: ["ui", "api"], assignees: [`agent:${agentId}`], due: "2034-01-02", files: [new File(["hello"], "note.txt")] });
    expect(made.status).toBe("In Review");
    expect(made.labels).toEqual(["ui", "api"]);
    const files = await ctx.fns.issues.attachments({ key: made.key });
    expect(files.map((f: any) => f.name)).toEqual(["note.txt"]);
    expect(files[0].path).toContain(`/issues/${made.key}/note.txt`);
    expect(await Bun.file(files[0].path).text()).toBe("hello");
    const edited = await ctx.fns.issues.save({ key: made.key, title: "Saved again", body: "new", labels: ["api", "x"], assignees: [], due: "", files: [new File(["again"], "note.txt")], removeFiles: [] });
    expect(edited.title).toBe("Saved again");
    expect(edited.labels.sort()).toEqual(["api", "x"]);
    expect(edited.assignees).toEqual([]);
    expect(edited.dueAt).toBeNull();
    expect((await ctx.fns.issues.attachments({ key: made.key })).map((f: any) => f.name).sort()).toEqual(["note (2).txt", "note.txt"]);
    await ctx.fns.issues.save({ key: made.key, title: "Saved again", removeFiles: ["note.txt", "../escape"] });
    expect((await ctx.fns.issues.attachments({ key: made.key })).map((f: any) => f.name)).toEqual(["note (2).txt"]);
    const html = await ctx.fns.issues.issueView({ key: made.key });
    expect(html).toContain("note (2).txt");
    expect(html).toContain("attached");
    expect(() => ctx.fns.issues.attachmentDir({ key: "../x" })).toThrow();
});

test("assignee search finds people and agents with faces, and leaves out who is assigned", async () => {
    const all = await ctx.fns.issues.assigneeOptions({ q: "build" });
    expect(all).toContain("Builder");
    expect(all).toContain("data-pick=");
    expect(all).toContain("<template>");
    const i = await ctx.fns.issues.create({ title: "Assigned", assignees: [`agent:${agentId}`] });
    expect(await ctx.fns.issues.assigneeOptions({ q: "build", key: i.key })).not.toContain(`agent:${agentId}`);
    expect(await ctx.fns.issues.assigneeOptions({ q: "zzzz-nobody" })).toContain("No one matches");
});

test("save route takes multipart with files and answers where to go", async () => {
    const fd = new FormData();
    fd.set("project", "GEN"); fd.set("title", "Via save route"); fd.append("labels", "r1"); fd.append("assignees", `agent:${agentId}`);
    fd.set("host", JSON.stringify({ fn: "issues.boardView", params: { project: "GEN" } }));
    fd.append("files", new File(["png?"], "shot.txt"));
    const r = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/issues/save", body: fd, headers: csrf });
    expect(r.status).toBe(200);
    const trig = JSON.parse(r.headers.get("hx-trigger") ?? "{}");
    expect(trig["issues-saved"].href).toContain("%22open%22%3A%22");
    const made = (await ctx.fns.issues.list({ q: "Via save route" }))[0]!;
    expect(made.labels).toEqual(["r1"]);
    expect((await ctx.fns.issues.attachments({ key: made.key })).length).toBe(1);
    const bad = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/issues/save", body: new FormData(), headers: { "x-csrf-token": "nope" } });
    expect(bad.status).toBe(403);
    const people = await ctx.fns.procs.http.dispatch({ method: "GET", url: "/issues/people?q=build" });
    expect(await people.text()).toContain("Builder");
});

test("grid view lists every project and narrows to one", async () => {
    await ctx.fns.procs.db.run({ sql: "INSERT INTO projects (id, slug, title, default_dir, created_at, updated_at) VALUES ('p2', 'fhir', 'FHIR Studio', '/tmp', 0, 0)" });
    await ctx.fns.issues.create({ project: "fhir", title: "Profile diff" });
    const all = await ctx.fns.issues.gridView({});
    expect(all).toContain("Profile diff");
    expect(all).toContain("Card two");
    expect(all).toContain("2 projects");
    const one = await ctx.fns.issues.gridView({ project: "FHIR" });
    expect(one).toContain("Profile diff");
    expect(one).not.toContain("Card two");
});

test("@ offers agents, # offers issues but not the one being commented on", async () => {
    const a = await ctx.fns.issues.create({ title: "Mention target" });
    const b = await ctx.fns.issues.create({ title: "Mention source" });
    const people = await ctx.fns.issues.mentionOptions({ q: "Builder" });
    expect(people).toContain(`data-insert="@${agentId}"`);
    expect(people).toContain("agent");
    const issues = await ctx.fns.issues.mentionOptions({ kind: "issues", q: "Mention", key: b.key });
    expect(issues).toContain(`data-insert="#${a.key}"`);
    expect(issues).not.toContain(`data-insert="#${b.key}"`);
    expect(await ctx.fns.issues.mentionOptions({ kind: "issues", q: "zzz-none" })).toContain("No issue matches");
    const res = await ctx.fns.procs.http.dispatch({ method: "GET", url: "/issues/mention?kind=issues&q=Mention" });
    expect(await res.text()).toContain(`#${a.key}`);
});

test("comment text turns @agent into a chip and #KEY into a link, code and unknown refs stay text", async () => {
    const a = await ctx.fns.issues.create({ title: "Linked" });
    const html = await ctx.fns.issues.linkRefs({ html: `<p>ask @${agentId} about #${a.key}, not @ghost or #ZZZ-999</p><code>@${agentId}</code>` });
    expect(html).toContain(`<span class="is-mention">`);
    expect(html).toContain("Builder");
    expect(html).toMatch(new RegExp(`<a class="is-ref"[^>]*>${a.key}</a>`));
    expect(html).toContain("@ghost");
    expect(html).toContain("#ZZZ-999");
    expect(html).toContain(`<code>@${agentId}</code>`);
});

test("board columns by priority or assignee; a drop there changes that field", async () => {
    const i = await ctx.fns.issues.create({ title: "Group me", priority: 3, assignees: [`agent:${agentId}`] });
    const byPrio = await ctx.fns.issues.boardView({ group: "priority" });
    expect(byPrio).toContain(`data-field="priority" data-value="3"`);
    expect(byPrio).toContain("Columns: Priority");
    const byWho = await ctx.fns.issues.boardView({ group: "assignee" });
    expect(byWho).toContain(`data-value="agent:${agentId}"`);
    expect(byWho).toContain("No assignee");
    expect((await post("/issues/move", { key: i.key, priority: "1" })).status).toBe(204);
    expect((await ctx.fns.issues.get({ key: i.key })).priority).toBe(1);
    expect((await post("/issues/move", { key: i.key, assignee: "none", from: `agent:${agentId}` })).status).toBe(204);
    expect((await ctx.fns.issues.get({ key: i.key })).assignees).toEqual([]);
    expect((await post("/issues/move", { key: i.key, assignee: `agent:${agentId}`, from: "none" })).status).toBe(204);
    expect((await ctx.fns.issues.get({ key: i.key })).assignees).toEqual([`agent:${agentId}`]);
});

test("an agent's face carries its chat id, so a click jumps to the chat; a person's does not", async () => {
    await ctx.fns.issues.create({ title: "Face link", assignees: [`agent:${agentId}`] });
    const board = await ctx.fns.issues.boardView({});
    expect(board).toContain(`data-agent-chat="${agentId}"`);
    expect(board).toContain("open chat");
    const icons = ctx.fns.issues.icons({});
    expect(icons.actor({ ref: "user:u1", kind: "user", name: "Nik" })).not.toContain("data-agent-chat");
});

test("GET /issues is the Issues screen: list by default, board with view=board, the drawer with open=", async () => {
    const i = await ctx.fns.issues.create({ title: "On the screen" });
    const get = (url: string) => ctx.fns.procs.http.dispatch({ method: "GET", url, headers: { "hx-request": "true" } });
    const list = await (await get("/issues")).text();
    expect(list).toContain("is-screen");
    expect(list).toContain("On the screen");
    expect(list).toContain("is-list");
    const board = await (await get("/issues?view=board&group=priority")).text();
    expect(board).toContain("is-board");
    expect(board).toContain("Columns: Priority");
    expect(await (await get(`/issues?open=${i.key}`)).text()).toContain("is-drawer");
});

test("the Dock popover: All issues, My issues and projects with active counts, each a filter link", async () => {
    const html = ctx.fns.issues.dockPopup({ projects: [{ key: "HYP", title: "Hyper", open: 3 }, { key: "FHIR", title: "FHIR Studio", open: 0 }], mine: 2 });
    expect(html).toContain("All issues");
    expect(html).toContain('href="/issues"');
    expect(html).toContain("/issues?assignee=me");
    expect(html).toContain("/issues?project=HYP");
    expect(html).toContain("FHIR Studio");
    expect(html).toMatch(/All issues[\s\S]*3/);
});

test("list rows drag between status groups only when grouped by status; the drop moves the issue", async () => {
    const i = await ctx.fns.issues.create({ title: "Row to drag" });
    const byStatus = await ctx.fns.issues.gridView({});
    expect(byStatus).toContain(`draggable="true" data-key="${i.key}"`);
    expect(byStatus).toContain(`data-status="In Progress"`);
    const byProject = await ctx.fns.issues.gridView({ group: "project" });
    expect(byProject).not.toContain(`data-key="${i.key}"`);
    expect((await post("/issues/move", { key: i.key, status: "In Progress" })).status).toBe(204);
    expect((await ctx.fns.issues.get({ key: i.key })).status).toBe("In Progress");
});

test("issue view renders markdown description, properties and activity", async () => {
    const i = await ctx.fns.issues.create({ title: "Shown", body: "Some **bold** text", priority: 1 });
    await ctx.fns.issues.comment({ key: i.key, body: "first comment" });
    const html = await ctx.fns.issues.issueView({ key: i.key });
    expect(html).not.toContain("[object Promise]");
    expect(html).toContain("bold");
    expect(html).toContain("first comment");
    expect(html).toContain("created the issue");
    expect(html).toContain(`hx-post="/issues/${i.key}/update"`);
});

test("views are @view and @live issues, so they open by address and refresh", async () => {
    const r = await ctx.fns.rpc.render({ url: "/rpc/issues.gridView" });
    expect(r.status).toBe(200);
    expect(String(r.html)).toContain('data-live-topic="issues"');
});

test("form routes create, update, comment and move; a bad csrf token is refused", async () => {
    expect((await post("/issues/new", { project: "GEN", title: "From the form" })).status).toBe(204);
    const made = (await ctx.fns.issues.list({ q: "From the form" }))[0];
    expect(made).toBeTruthy();
    expect((await post(`/issues/${made.key}/update`, { status: "In Review", addLabels: "x" })).status).toBe(204);
    expect((await post(`/issues/${made.key}/comment`, { body: "via form" })).status).toBe(204);
    const got = await ctx.fns.issues.get({ key: made.key });
    expect(got.status).toBe("In Review");
    expect(got.labels).toEqual(["x"]);
    expect((await post("/issues/move", { key: made.key, status: "Done" })).status).toBe(204);
    expect((await ctx.fns.issues.get({ key: made.key })).status).toBe("Done");
    const bad = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/issues/new", body: "title=x", headers: { "x-csrf-token": "nope", "content-type": "application/x-www-form-urlencoded" } });
    expect(bad.status).toBe(403);
    const err = await post(`/issues/${made.key}/update`, { status: "Nope" });
    expect(err.headers.get("hx-trigger") ?? "").toContain("unknown status");
});
