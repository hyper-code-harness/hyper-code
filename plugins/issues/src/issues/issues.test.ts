import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

let ctx: any;
let me: { type: string; id: string } = { type: "user", id: "" };
let userId = "", agentA = "", agentB = "";

const lastMessage = async (id: string) => (await ctx.fns.session.getMessages({ id })).filter((m: any) => m.role === "user").at(-1)?.content ?? "";
const userTurns = async (id: string) => (await ctx.fns.session.getMessages({ id })).filter((m: any) => m.role === "user").length;
const as = (who: { type: string; id: string }) => { me = who; };

beforeAll(async () => {
    ctx = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    // The test template holds core migrations only; a plugin applies its own (the per-process copy is reset after the file).
    await (await import("./$migration_20331201120000_issues.ts")).default.up(ctx);
    await (await import("./$migration_20331201120100_issue_key_compat.ts")).default.up(ctx);
    await (await import("./$migration_20331201120200_issues_default_gen.ts")).default.up(ctx);
    // Who is calling: the tests switch between a person and agents without a real request or agent run.
    ctx.state.registry.issues.actor = async () => me;
    const u = await ctx.fns.auth.createUser({ name: "Nik", email: "nik@example.com", password: "password-123" });
    userId = String(u.id ?? u.user?.id);
    agentA = (await ctx.fns.agent.start({ model: "mock:a", title: "Agent A" })).id;
    agentB = (await ctx.fns.agent.start({ model: "mock:b", title: "Agent B" })).id;
    as({ type: "user", id: userId });
});
afterAll(async () => { await ctx?.fns.procs.db.close?.({}); });

test("create numbers issues per project from the counter, in the default project", async () => {
    const a = await ctx.fns.issues.create({ title: "First" });
    const b = await ctx.fns.issues.create({ title: "Second", priority: 1, labels: ["ui", "ui", "api"] });
    expect(a.key).toBe("GEN-1");
    expect(b.key).toBe("GEN-2");
    expect(a.status).toBe("Todo");
    expect(a.category).toBe("todo");
    expect(b.labels).toEqual(["ui", "api"]);
    expect(a.createdBy).toBe(`user:${userId}`);
    expect(b.position).toBeGreaterThan(a.position);
});

test("concurrent creates never reuse a number", async () => {
    const made = await Promise.all(Array.from({ length: 8 }, (_, i) => ctx.fns.issues.create({ title: `Parallel ${i}` })));
    const numbers = made.map((i: any) => i.number);
    expect(new Set(numbers).size).toBe(8);
});

test("a Hyper project gets its own key and counter", async () => {
    await ctx.fns.procs.db.run({ sql: "INSERT INTO projects (id, slug, title, default_dir, created_at, updated_at) VALUES ('px', 'atomicEhr', 'Atomic EHR', '/tmp', 0, 0)" }).catch(async () => {
        await ctx.fns.procs.db.run({ sql: "INSERT INTO projects (id, slug, title, default_dir) VALUES ('px', 'atomicEhr', 'Atomic EHR', '/tmp')" });
    });
    const i = await ctx.fns.issues.create({ project: "atomicEhr", title: "In a project" });
    expect(i.key).toBe("ATOM-1");
    expect(i.projectId).toBe("px");
    expect((await ctx.fns.issues.create({ project: "ATOM", title: "Again" })).key).toBe("ATOM-2");
});

test("update changes fields, keeps history in one batch, sets and clears closed_at", async () => {
    const i = await ctx.fns.issues.create({ title: "Edit me" });
    const u = await ctx.fns.issues.update({ key: i.key, title: "Edited", status: "Done", addLabels: ["x"], priority: 2 });
    expect(u.title).toBe("Edited");
    expect(u.category).toBe("done");
    expect(u.closedAt).not.toBeNull();
    const feed = await ctx.fns.issues.activity({ key: i.key });
    const last = feed.at(-1);
    expect(last.kind).toBe("change");
    expect(last.changes.map((c: any) => c.kind)).toEqual(["title", "status", "priority", "label.add"]);
    const reopened = await ctx.fns.issues.update({ key: i.key, status: "In Progress" });
    expect(reopened.closedAt).toBeNull();
    await expect(ctx.fns.issues.update({ key: i.key, status: "Nope" })).rejects.toThrow(/unknown status/);
});

test("a form save that resends the same due date logs nothing about it", async () => {
    const i = await ctx.fns.issues.create({ title: "No due" });
    const dueKinds = async () => (await ctx.fns.issues.activity({ key: i.key })).flatMap((e: any) => e.changes ?? []).filter((c: any) => c.kind === "due").length;
    await ctx.fns.issues.update({ key: i.key, due: null });
    await ctx.fns.issues.update({ key: i.key, due: "" as any });
    expect(await dueKinds()).toBe(0);
    await ctx.fns.issues.update({ key: i.key, due: "2031-01-02" });
    await ctx.fns.issues.update({ key: i.key, due: "2031-01-02" });
    expect(await dueKinds()).toBe(1);
});

test("labels change by add/remove, so two writers do not overwrite each other", async () => {
    const i = await ctx.fns.issues.create({ title: "Labels", labels: ["a"] });
    await Promise.all([ctx.fns.issues.update({ key: i.key, addLabels: ["b"] }), ctx.fns.issues.update({ key: i.key, addLabels: ["c"] })]);
    const after = await ctx.fns.issues.update({ key: i.key, removeLabels: ["a"] });
    expect(after.labels.sort()).toEqual(["b", "c"]);
});

test("several assignees: people and agents; unknown ones are refused", async () => {
    const i = await ctx.fns.issues.create({ title: "Team", assignees: [`user:${userId}`, `agent:${agentA}`] });
    expect(i.assignees).toEqual([`user:${userId}`, `agent:${agentA}`]);
    await expect(ctx.fns.issues.create({ title: "Bad", assignees: ["agent:nope"] })).rejects.toThrow(/unknown agent/);
    const mine = await ctx.fns.issues.list({ assignee: `agent:${agentA}` });
    expect(mine.map((x: any) => x.key)).toContain(i.key);
});

test("an assigned agent gets the issue in its chat once; its own changes do not come back", async () => {
    const before = await userTurns(agentB);
    const i = await ctx.fns.issues.create({ title: "Fix the parser", body: "Details here", assignees: [`agent:${agentB}`] });
    expect(await lastMessage(agentB)).toContain(`You are assigned to issue ${i.key}`);
    expect(await userTurns(agentB)).toBe(before + 1);

    as({ type: "agent", id: agentB });
    await ctx.fns.issues.update({ key: i.key, status: "In Review" });
    await ctx.fns.issues.comment({ key: i.key, body: "done, please check" });
    expect(await userTurns(agentB)).toBe(before + 1);

    as({ type: "user", id: userId });
    await ctx.fns.issues.comment({ key: i.key, body: "one more thing" });
    expect(await lastMessage(agentB)).toContain("one more thing");
    as({ type: "user", id: userId });
});

test("an agent's comment reaches another agent only when it @mentions it", async () => {
    const i = await ctx.fns.issues.create({ title: "Pair", assignees: [`agent:${agentA}`, `agent:${agentB}`] });
    const b0 = await userTurns(agentB);
    as({ type: "agent", id: agentA });
    await ctx.fns.issues.comment({ key: i.key, body: "working on it" });
    expect(await userTurns(agentB)).toBe(b0);
    await ctx.fns.issues.comment({ key: i.key, body: `@${agentB} can you review?` });
    expect(await userTurns(agentB)).toBe(b0 + 1);
    expect(await lastMessage(agentB)).toContain("can you review?");
    as({ type: "user", id: userId });
});

test("an @mentioned agent that is not assigned gets the comment once; unknown ids are ignored", async () => {
    const i = await ctx.fns.issues.create({ title: "Ask around" });
    const a0 = await userTurns(agentA);
    await ctx.fns.issues.comment({ key: i.key, body: `@${agentA} and @nobody-here, take a look` });
    expect(await userTurns(agentA)).toBe(a0 + 1);
    expect(await lastMessage(agentA)).toContain(`You were mentioned in a comment on ${i.key}`);
    expect(await lastMessage(agentA)).toContain("take a look");
    await ctx.fns.issues.comment({ key: i.key, body: "no mention this time" });
    expect(await userTurns(agentA)).toBe(a0 + 1);
});

test("removing an agent tells it to stop", async () => {
    const i = await ctx.fns.issues.create({ title: "Reassign", assignees: [`agent:${agentA}`] });
    await ctx.fns.issues.update({ key: i.key, removeAssignees: [`agent:${agentA}`] });
    expect(await lastMessage(agentA)).toContain(`You were removed from issue ${i.key}`);
});

test("move reorders through issue_order without touching the issue, and renumbers when out of room", async () => {
    const [a, b, c] = [await ctx.fns.issues.create({ project: "ATOM", title: "A" }), await ctx.fns.issues.create({ project: "ATOM", title: "B" }), await ctx.fns.issues.create({ project: "ATOM", title: "C" })];
    const stamp = (await ctx.fns.issues.get({ key: c.key })).updatedAt;
    await ctx.fns.issues.move({ key: c.key, before: a.key });
    const keys = (await ctx.fns.issues.list({ project: "ATOM" })).map((x: any) => x.key);
    expect(keys.indexOf(c.key)).toBeLessThan(keys.indexOf(a.key));
    expect((await ctx.fns.issues.get({ key: c.key })).updatedAt).toEqual(stamp);
    for (let k = 0; k < 14; k++) await ctx.fns.issues.move({ key: k % 2 ? b.key : c.key, after: a.key });
    const order = (await ctx.fns.issues.list({ project: "ATOM" })).map((x: any) => x.key);
    expect(order.indexOf(a.key)).toBeLessThan(order.indexOf(c.key));
});

test("move to another column changes the status with history", async () => {
    const i = await ctx.fns.issues.create({ title: "Drag me" });
    const m = await ctx.fns.issues.move({ key: i.key, status: "In Progress" });
    expect(m.status).toBe("In Progress");
    expect((await ctx.fns.issues.activity({ key: i.key })).at(-1).changes[0].kind).toBe("status");
});

test("links: relates stored once, no self link, no reverse blocks, duplicate closes", async () => {
    const a = await ctx.fns.issues.create({ title: "L1" }), b = await ctx.fns.issues.create({ title: "L2" });
    expect((await ctx.fns.issues.link({ from: b.key, to: a.key, kind: "relates" })).created).toBe(true);
    expect((await ctx.fns.issues.link({ from: a.key, to: b.key, kind: "relates" })).created).toBe(false);
    await expect(ctx.fns.issues.link({ from: a.key, to: a.key, kind: "relates" })).rejects.toThrow(/itself/);
    await ctx.fns.issues.link({ from: a.key, to: b.key, kind: "blocks" });
    await expect(ctx.fns.issues.link({ from: b.key, to: a.key, kind: "blocks" })).rejects.toThrow(/already blocks/);
    const got = await ctx.fns.issues.get({ key: a.key });
    expect(got.links.map((l: any) => `${l.kind}:${l.direction}:${l.key}`).sort()).toEqual([`blocks:out:${b.key}`, `relates:out:${b.key}`]);
    const dup = await ctx.fns.issues.create({ title: "Dup" });
    await ctx.fns.issues.link({ from: dup.key, to: a.key, kind: "duplicates" });
    expect((await ctx.fns.issues.get({ key: dup.key })).category).toBe("canceled");
    expect((await ctx.fns.issues.unlink({ from: a.key, to: b.key, kind: "relates" })).removed).toBe(true);
});

test("sub-issues stay in one project and cannot form a cycle", async () => {
    const p = await ctx.fns.issues.create({ title: "Parent" });
    const c = await ctx.fns.issues.create({ title: "Child", parent: p.key });
    expect(c.parentKey).toBe(p.key);
    expect((await ctx.fns.issues.get({ key: p.key })).children).toEqual([c.key]);
    await expect(ctx.fns.issues.update({ key: p.key, parent: c.key })).rejects.toThrow(/cycle/);
    const other = await ctx.fns.issues.create({ project: "ATOM", title: "Elsewhere" });
    await expect(ctx.fns.issues.update({ key: other.key, parent: p.key })).rejects.toThrow(/same project/);
});

test("archive hides an issue from lists and keeps it reachable by key", async () => {
    const i = await ctx.fns.issues.create({ title: "Old" });
    await ctx.fns.issues.archive({ key: i.key });
    expect((await ctx.fns.issues.list({})).map((x: any) => x.key)).not.toContain(i.key);
    expect((await ctx.fns.issues.list({ archived: true })).map((x: any) => x.key)).toContain(i.key);
    expect((await ctx.fns.issues.get({ key: i.key })).archivedAt).not.toBeNull();
    await ctx.fns.issues.archive({ key: i.key, restore: true });
    expect((await ctx.fns.issues.list({})).map((x: any) => x.key)).toContain(i.key);
});

test("setStatuses renames with the issues and refuses to orphan them", async () => {
    const i = await ctx.fns.issues.create({ project: "ATOM", title: "Status test", status: "In Progress" });
    const base = ctx.fns.issues.defaultStatuses({});
    const renamed = base.map((s: any) => s.name === "In Progress" ? { ...s, name: "Doing" } : s);
    await ctx.fns.issues.setStatuses({ project: "ATOM", statuses: renamed, rename: { "In Progress": "Doing" } });
    expect((await ctx.fns.issues.get({ key: i.key })).status).toBe("Doing");
    const without = renamed.filter((s: any) => s.name !== "Doing");
    await expect(ctx.fns.issues.setStatuses({ project: "ATOM", statuses: without })).rejects.toThrow(/removed statuses/);
    await expect(ctx.fns.issues.setStatuses({ project: "ATOM", statuses: [{ name: "Only", category: "todo" }] })).rejects.toThrow(/one done/);
});

test("list filters by category, label and text", async () => {
    await ctx.fns.issues.create({ title: "Needle in title", labels: ["findme"] });
    expect((await ctx.fns.issues.list({ q: "needle" })).length).toBe(1);
    expect((await ctx.fns.issues.list({ label: "findme" })).length).toBe(1);
    const open = await ctx.fns.issues.list({ category: "open" });
    expect(open.every((x: any) => x.closedAt == null)).toBe(true);
});
