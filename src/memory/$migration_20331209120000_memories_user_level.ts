// Memory v2: a third level, `user` — the person's own preferences and habits, seen by every agent of that person.
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: `
            alter table memories add column if not exists user_id text;
            create unique index if not exists memories_level_owner_key_idx
                on memories (level, coalesce(project_id, ''), coalesce(user_id, ''), key);
            drop index if exists memories_level_key_idx;
            create index if not exists memories_user_idx on memories (user_id) where user_id is not null;
        ` });
    },
    async down(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: `
            drop index if exists memories_user_idx;
            drop index if exists memories_level_owner_key_idx;
            create unique index if not exists memories_level_key_idx on memories (level, coalesce(project_id, ''), key);
            alter table memories drop column if exists user_id;
        ` });
    },
};
