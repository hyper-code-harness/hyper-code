import { describe, expect, test, beforeAll } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// Memory v2: records in the memories table — two levels (system, project), free kind, summary before full text.
let ctx: any, slug: string, otherSlug: string, agentId: string, otherId: string, ownerId: string, loneId: string;
const as = (id: string) => { const c = Object.create(ctx); c.session = { kind: "agent", agentId: id }; return c; };

beforeAll(async () => {
    ctx = await mkTestCtx({});
    const now = Date.now();
    slug = "t" + Math.random().toString(36).slice(2, 8);
    otherSlug = "u" + Math.random().toString(36).slice(2, 8);
    for (const s of [slug, otherSlug]) await ctx.fns.procs.db.run({ sql: `insert into projects (id, slug, title, default_dir, created_at, updated_at) values (?, ?, 'test', '/tmp', ?, ?)`, params: [s, s, now, now] });
    for (const [id, role] of [["alice", "member"], ["root", "owner"]]) {
        await ctx.fns.procs.db.run({ sql: `insert into users (id, email, name, role, created_at, updated_at) values (?, ?, ?, ?, ?, ?) on conflict do nothing`, params: [id, `${id}@x`, id, role, now, now] });
    }
    agentId = (await ctx.fns.agent.start({ model: "mock:test", title: "a" })).id;
    otherId = (await ctx.fns.agent.start({ model: "mock:test", title: "b" })).id;
    ownerId = (await ctx.fns.agent.start({ model: "mock:test", title: "o" })).id;
    loneId = (await ctx.fns.agent.start({ model: "mock:test", title: "l" })).id;
    await ctx.fns.procs.db.run({ sql: `update agents set project_id = ?, created_by = 'alice' where id = ?`, params: [slug, agentId] });
    await ctx.fns.procs.db.run({ sql: `update agents set project_id = ?, created_by = 'alice' where id = ?`, params: [otherSlug, otherId] });
    await ctx.fns.procs.db.run({ sql: `update agents set project_id = ?, created_by = 'root' where id = ?`, params: [slug, ownerId] });
});

describe("memory v2", () => {
    test("save creates then updates by key; get returns summary, full on request", async () => {
        const m = as(agentId).fns.memory;
        const a = await m.save({ key: "migration-order", kind: "rule", summary: "Migration first, code second.\nThe watcher makes a save live.", memory: "Long text about the watcher and migrate.up" });
        expect(a).toMatchObject({ level: "project", projectId: slug, version: 1, created: true });
        const b = await m.save({ key: "migration-order", kind: "rule", summary: "Migration first, code second.", memory: "Updated text" });
        expect(b).toMatchObject({ id: a.id, version: 2, created: false });
        const short = await m.get({ key: "migration-order" });
        expect(short).toMatchObject({ title: "Migration first, code second.", summary: "Migration first, code second.", kind: "rule" });
        expect(short.memory).toBeUndefined();
        const full = await m.get({ key: "migration-order", detail: "all" });
        expect(full.memory).toBe("Updated text");
        expect(full).toMatchObject({ reads: 2, fullReads: 1, lastReadBy: agentId, createdBy: agentId, updatedBy: agentId, rating: 0, comments: [] });
        expect(full.createdAt).toBeLessThanOrEqual(full.updatedAt);
        expect((await m.catalog({})).find((r: any) => r.key === "migration-order")).toMatchObject({ reads: 2, fullReads: 1, lastReadBy: agentId, createdBy: agentId, summary: "Migration first, code second.", textChars: 12 });
        expect(await m.get({ key: "nope" })).toBeNull();
    });

    test("save guards other agents' records with ifVersion and reports similar ones", async () => {
        const a = as(agentId).fns.memory, o = as(ownerId).fns.memory;
        // the agent's own records of the last 30 minutes are its current batch and do not refuse; older ones do
        await ctx.fns.procs.db.run({ sql: "update memories set updated_at = updated_at - 3600000 where key = 'migration-order'", params: [] });
        await expect(a.save({ key: "deploy-steps", kind: "how-to", summary: "Deploy: migrate first, then deploy.", memory: "bun run migrate; bun run deploy" })).rejects.toThrow(/same topic:\n- migration-order/);
        const first = await a.save({ key: "deploy-steps", kind: "how-to", summary: "Deploy: migrate first, then deploy.", memory: "bun run migrate; bun run deploy", newTopic: true });
        expect(first).toMatchObject({ created: true, previous: null });
        await expect(o.save({ key: "deploy-steps", kind: "how-to", summary: "x", memory: "y" })).rejects.toThrow(/another agent.*ifVersion: 1/s);
        await expect(o.save({ key: "deploy-steps", kind: "how-to", summary: "x", memory: "y", ifVersion: 0 })).rejects.toThrow(/already exists/);
        await expect(o.save({ key: "deploy-steps", kind: "how-to", summary: "x", memory: "y", ifVersion: 5 })).rejects.toThrow(/changed since/);
        const merged = await o.save({ key: "deploy-steps", kind: "how-to", summary: "Deploy: migrate first, then deploy; check health.", memory: "merged", ifVersion: 1 });
        expect(merged).toMatchObject({ created: false, version: 2, previous: { version: 1, updatedBy: agentId } });
        const again = await o.save({ key: "deploy-steps", kind: "how-to", summary: "Deploy: migrate first.", memory: "own record now" });
        expect(again.version).toBe(3);
        await expect(a.save({ key: "stage-deploy", kind: "how-to", summary: "Deploy to stage: migrate first.", memory: "dup", ifVersion: 0 })).rejects.toThrow(/same topic:\n- deploy-steps/);
        const dup = await a.save({ key: "stage-deploy", kind: "how-to", summary: "Deploy to stage: migrate first.", memory: "dup", ifVersion: 0, newTopic: true });
        expect(dup.similar.map((x: any) => x.key)).toContain("deploy-steps");
    });

    test("save validates key, kind, summary and level rights", async () => {
        const m = as(agentId).fns.memory;
        await expect(m.save({ key: "../x", kind: "fact", summary: "s", memory: "m" })).rejects.toThrow(/key/);
        await expect(m.save({ key: "x", kind: "", summary: "s", memory: "m" })).rejects.toThrow(/kind/);
        await expect(m.save({ key: "x", kind: "fact", summary: " ", memory: "m" })).rejects.toThrow(/summary/);
        await expect(m.save({ key: "x", kind: "fact", summary: "s", memory: "m", level: "system" })).rejects.toThrow(/owner/);
        await expect(as(loneId).fns.memory.save({ key: "x", kind: "fact", summary: "s", memory: "m" })).rejects.toThrow(/no project/);
    });

    test("project records stay in their project; system is seen by all", async () => {
        await as(ownerId).fns.memory.save({ key: "hyper-ports", kind: "fact", summary: "Server runs on port 3010.", memory: "3010 app, 54393 db", level: "system" });
        await as(otherId).fns.memory.save({ key: "other-secret-sauce", kind: "how-to", summary: "Only for the other project.", memory: "x" });
        const mine = (await as(agentId).fns.memory.catalog({})).map((r: any) => r.key);
        expect(mine).toContain("hyper-ports");
        expect(mine).toContain("migration-order");
        expect(mine).not.toContain("other-secret-sauce");
        expect(await as(agentId).fns.memory.get({ key: "other-secret-sauce" })).toBeNull();
        expect((await as(otherId).fns.memory.get({ key: "hyper-ports" }))?.level).toBe("system");
    });

    test("user records follow the person across projects, not other people", async () => {
        const r = await as(agentId).fns.memory.save({ key: "reply-brief", kind: "preference", summary: "Alice wants short replies.", memory: "1-2 paragraphs", level: "user" });
        expect(r.level).toBe("user");
        expect((await as(otherId).fns.memory.get({ key: "reply-brief" }))?.level).toBe("user");
        expect(await as(ownerId).fns.memory.get({ key: "reply-brief" })).toBeNull();
        const f = await as(otherId).fns.memory.fix({ key: "reply-brief", level: "user", summary: "Alice wants very short replies.", ifVersion: 1 });
        expect(f.version).toBe(2);
    });

    test("search finds by words and skips obsolete", async () => {
        const m = as(agentId).fns.memory;
        await m.save({ key: "chip-icons", kind: "how-to", summary: "How to install padded chat icons.", memory: "Use icons.install with lucide names" });
        const hits = await m.search({ query: "second" });
        expect(hits[0]?.key).toBe("migration-order");
        expect((await m.search({ query: "lucide" })).map((h: any) => h.key)).toEqual(["chip-icons"]);
        await m.obsolete({ key: "chip-icons", reason: "replaced by icons plugin docs" });
        expect(await m.search({ query: "lucide" })).toEqual([]);
        expect((await m.search({ query: "lucide", includeObsolete: true }))[0]?.status).toBe("obsolete");
        expect(await m.get({ key: "chip-icons" })).toMatchObject({ status: "obsolete", obsoleteReason: "replaced by icons plugin docs" });
        expect((await m.catalog({})).map((r: any) => r.key)).not.toContain("chip-icons");
        await m.save({ key: "chip-icons", kind: "how-to", summary: "Back.", memory: "again" });
        expect((await m.get({ key: "chip-icons" })).status).toBe("active");
        await expect(m.obsolete({ key: "missing" })).rejects.toThrow(/no project record/);
    });

    test("kinds lists six suggested kinds plus own ones; stats counts reads", async () => {
        const m = as(agentId).fns.memory;
        await m.save({ key: "weekly-sync", kind: "ritual", summary: "Our own kind.", memory: "x" });
        const kinds = await m.kinds({});
        expect(kinds.filter((k: any) => k.suggested).map((k: any) => k.kind)).toEqual(expect.arrayContaining(["how-to", "rule", "fact", "decision", "pitfall", "preference", "code"]));
        expect(kinds.find((k: any) => k.kind === "ritual")).toMatchObject({ suggested: false, count: 1 });
        expect(kinds.find((k: any) => k.kind === "rule")?.count).toBe(1);
        const st = await m.stats({});
        expect(st.reads.days30).toBeGreaterThanOrEqual(3);
        expect(st.reads.full30).toBeGreaterThanOrEqual(1);
        expect(st.mostRead.find((r: any) => r.key === "migration-order")?.reads).toBe(2);
        expect(st.neverRead.map((r: any) => r.key)).toContain("weekly-sync");
        expect(st.byLevel.system).toBe(1);
        expect(st.readers.find((r: any) => r.agentId === agentId)?.reads).toBeGreaterThanOrEqual(3);
    });

    test("save does not take the project's common words (its name) for a duplicate", async () => {
        const m = as(agentId).fns.memory;
        await m.save({ key: "notes-api-no-npm", kind: "rule", summary: "notes-api: только Bun, без npm-зависимостей.", memory: "x" });
        await m.save({ key: "notes-api-port", kind: "fact", summary: "notes-api слушает порт 5100.", memory: "x" });
        await m.save({ key: "notes-api-storage", kind: "decision", summary: "notes-api хранит данные в data.json.", memory: "x" });
        expect((await m.save({ key: "notes-api-tests-next-to-file", kind: "rule", summary: "notes-api: тесты bun test рядом с файлом.", memory: "x" })).created).toBe(true);
        const fresh = await m.save({ key: "notes-api-port-env", kind: "fact", summary: "notes-api слушает порт из PORT, по умолчанию 5100.", memory: "x" });
        expect(fresh.created).toBe(true); // own records from minutes ago do not refuse
        await m.obsolete({ key: "notes-api-port-env", reason: "test" });
        await ctx.fns.procs.db.run({ sql: "update memories set updated_at = updated_at - 3600000 where key like 'notes-api%'", params: [] });
        await expect(m.save({ key: "notes-api-listen-port", kind: "fact", summary: "notes-api слушает порт 5150 теперь.", memory: "x" })).rejects.toThrow(/same topic:\n- notes-api-port/);
    });

    test("fix edits in place, rate votes, comment adds remarks", async () => {
        const m = as(agentId).fns.memory;
        await m.save({ key: "port-note", kind: "fact", summary: "App on 3000.", memory: "The app listens on 3000; the db on 54393." });
        await expect(m.fix({ key: "port-note", oldText: "absent", newText: "x" })).rejects.toThrow(/0 times/);
        const f = await m.fix({ key: "port-note", oldText: "listens on 3000", newText: "listens on 3010", summary: "App on 3010." });
        expect(f).toMatchObject({ version: 2, changed: ["memory", "summary", "title"] });
        expect((await m.get({ key: "port-note", detail: "full" })).memory).toBe("The app listens on 3010; the db on 54393.");
        expect((await m.fix({ key: "port-note", newKey: "hyper-port" })).key).toBe("hyper-port");
        expect(await m.get({ key: "port-note" })).toBeNull();
        const ow = as(ownerId).fns.memory;
        await expect(ow.fix({ key: "hyper-port", summary: "App on 3011." })).rejects.toThrow(/ifVersion: 3/);
        await expect(ow.fix({ key: "hyper-port", summary: "App on 3011.", ifVersion: 2 })).rejects.toThrow(/version 3/);
        await m.save({ key: "long-title", kind: "fact", summary: "Output is file:line text for the CI parser. More words follow here.", memory: "m" });
        const lt = await m.fix({ key: "long-title", summary: "Output is file:line [TAG] text for the CI parser. Other." });
        expect(lt.changed).toContain("title");
        expect((await m.get({ key: "long-title", detail: "minimal" })).title).toBe("Output is file:line [TAG] text for the CI parser.");
        await expect(m.rate({ key: "hyper-port", vote: 1 })).rejects.toThrow(/you changed hyper-port last/);
        const o = as(ownerId).fns.memory;
        expect((await o.rate({ key: "hyper-port", vote: -1, note: "wrong port?" })).rating).toBe(-1);
        expect((await o.rate({ key: "hyper-port", vote: 1, note: "still right" })).rating).toBe(1);
        await expect(o.rate({ key: "hyper-port", vote: 2 as any })).rejects.toThrow(/vote/);
        expect((await m.comment({ key: "hyper-port", body: "check after the move to 3011?" })).comments).toBe(1);
        const g = await m.get({ key: "hyper-port", detail: "all" });
        expect(g).toMatchObject({ rating: 1, commentCount: 1, updatedBy: agentId });
        expect(g.votes.map((v: any) => v.vote)).toEqual([1]);
        expect(g.votes[0].note).toBe("still right");
        const min = await m.get({ key: "hyper-port", detail: "minimal" });
        expect(min.summary).toBeUndefined();
        expect(min.memory).toBeUndefined();
        expect(min).toMatchObject({ title: "App on 3010.", rating: 1 });
        const fullOnly = await m.get({ key: "hyper-port", detail: "full" });
        expect(fullOnly.memory).toContain("3010");
        expect(fullOnly.comments).toBeUndefined();
        await expect(m.get({ key: "hyper-port", detail: "huge" as any })).rejects.toThrow(/detail/);
        expect(g.comments[0]).toMatchObject({ author: agentId, body: "check after the move to 3011?" });
        expect((await m.stats({})).topRated.find((r: any) => r.key === "hyper-port")?.rating).toBe(1);
        await expect(m.fix({ key: "hyper-ports", summary: "x", level: "system" })).rejects.toThrow(/owner/);
    });
});
