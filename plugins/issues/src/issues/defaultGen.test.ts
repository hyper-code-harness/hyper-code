import { expect, test } from "bun:test";
import { mkTestCtx } from "../../../../src/_testCtx.entry";

const initial = (await import("./$migration_20331201120000_issues.ts")).default;
const compatibility = (await import("./$migration_20331201120100_issue_key_compat.ts")).default;
const rename = (await import("./$migration_20331201120200_issues_default_gen.ts")).default;
const description = "Общие задачи без отдельного проекта. Используется, если при создании не выбран проект. Задачи по ядру Hyper заводите в Hyper Core (HYPE)";

async function setup() {
    const ctx = await mkTestCtx({ env: { PROCS_PLUGINS: "./plugins" } });
    const db = ctx.fns.procs.db;
    await db.exec({ sql: "DROP SCHEMA IF EXISTS issues CASCADE" });
    await initial.up(ctx);
    await compatibility.up(ctx);
    return ctx;
}

test("rename preserves legacy issue links, numbers, and project references", async () => {
    const ctx = await setup();
    const db = ctx.fns.procs.db;
    const issues = ctx.fns.issues;
    await db.run({ sql: `INSERT INTO issues.project (project_id, key, statuses) VALUES ('default', 'HYP', ?::jsonb)`,
        params: [JSON.stringify(issues.defaultStatuses({}))] });
    await db.run({ sql: "INSERT INTO projects (id, slug, title, default_dir, created_at, updated_at) VALUES ('core-test', 'hyperCore', 'Hyper Core', '/tmp', 0, 0)" });
    const core = await issues.create({ project: "hyperCore", title: "Core issue" });
    const parent = await issues.create({ title: "Legacy parent" });
    const child = await issues.create({ title: "Legacy child", parent: parent.key });
    const archived = await issues.create({ title: "Legacy archive" });
    await issues.archive({ key: archived.key });
    await issues.link({ from: child.key, to: core.key, kind: "relates" });
    await db.run({ sql: "UPDATE issues.counter SET last_number = 8 WHERE project_id = 'default'" });

    await rename.up(ctx);
    await rename.up(ctx); // A second application must not move the cutoff.
    const project = await issues.project({ project: "hyp" });
    expect(project).toMatchObject({ projectId: "default", key: "GEN", title: "Общие задачи", description });
    expect(await issues.project({ project: "GEN" })).toEqual(project);
    expect(await issues.project({ project: "HYPE" })).toMatchObject({ projectId: "core-test", key: "HYPE", title: "Hyper Core", description: null });
    expect((await issues.projects({}))[0]).toMatchObject(project);
    expect((await issues.get({ key: "hyp-001" })).id).toBe(parent.id);
    expect((await issues.get({ key: parent.key })).children).toContain(child.key);
    expect(await issues.get({ key: child.key })).toMatchObject({ parentKey: parent.key, links: [expect.objectContaining({ key: core.key })] });
    expect((await issues.get({ key: archived.key })).key).toBe("HYP-3");
    expect((await issues.get({ key: core.key })).links).toEqual([expect.objectContaining({ key: child.key })]);
    expect(await issues.linkRefs({ html: `${parent.key} and #${child.key} but GEN-1` })).toContain(`>${parent.key}</a>`);
    expect(await issues.mentionOptions({ kind: "issues", q: "HYP-" })).toContain(`data-insert="#${parent.key}"`);
    expect(await issues.save({ key: child.key, title: "Edited legacy child" })).toMatchObject({ key: child.key, title: "Edited legacy child" });
    await expect(issues.get({ key: "GEN-1" })).rejects.toThrow(/no issue/);
    for (const html of [await issues.boardView({ project: "HYP", open: child.key }), await issues.gridView({ project: "HYP", open: child.key })]) {
        expect(html).toContain(description);
        expect(html).toContain('data-issue="HYP-2"');
        expect(html).toContain("is-in-drawer");
        expect(html).toContain("Edited legacy child");
    }
    const made = await issues.save({ project: "HYP", title: "New via old form" });
    expect(made).toMatchObject({ key: "GEN-9", projectId: "default" });
    expect((await issues.create({ title: "New with no project" })).key).toBe("GEN-10");
    await rename.up(ctx);
    expect((await issues.get({ key: "GEN-9" })).id).toBe(made.id);
    await expect(issues.get({ key: "HYP-9" })).rejects.toThrow(/no issue/);
});

test("fresh installation starts at GEN-1 and reserves both default project references", async () => {
    const ctx = await setup();
    const db = ctx.fns.procs.db;
    const issues = ctx.fns.issues;
    await rename.up(ctx);
    await db.run({ sql: "INSERT INTO projects (id, slug, title, default_dir, created_at, updated_at) VALUES ('other', 'gen', 'Another project', '/tmp', 0, 0)" });
    expect((await issues.project({ project: "other" })).key).toBe("GEN2");
    expect((await issues.create({ title: "First default task" })).key).toBe("GEN-1");
    expect(await issues.project({ project: "HYP" })).toMatchObject({ key: "GEN", projectId: "default", description });
});
