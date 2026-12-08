// Memory v2: allow level 'user' in the level check constraint.
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: `
            alter table memories drop constraint if exists memories_level_check;
            alter table memories add constraint memories_level_check check (level in ('project', 'user', 'system'));
        ` });
    },
    async down(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: `
            alter table memories drop constraint if exists memories_level_check;
            alter table memories add constraint memories_level_check check (level in ('project', 'system'));
        ` });
    },
};
