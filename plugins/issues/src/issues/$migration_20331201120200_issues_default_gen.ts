export default {
    up: async (ctx: Context) => {
        const db = ctx.fns.procs.db;
        await db.transaction({ fn: async () => {
            // create allocates its number and inserts the issue in the same transaction.
            // Holding that counter lock makes the prefix change and its cutoff atomic with numbering.
            await db.run({ sql: `INSERT INTO issues.counter (project_id)
                SELECT project_id FROM issues.project WHERE project_id = 'default' AND key = 'HYP'
                ON CONFLICT DO NOTHING` });
            await db.select({ sql: "SELECT last_number FROM issues.counter WHERE project_id = 'default' FOR UPDATE" });
            const conflicts = await db.select({ sql: "SELECT key FROM issues.project WHERE project_id <> 'default' AND key IN ('GEN', 'HYP')" });
            if (conflicts.length) throw new Error("issues: cannot rename the default project; GEN or HYP belongs to another project");
            await db.run({ sql: `UPDATE issues.counter c SET last_number = GREATEST(c.last_number,
                       (SELECT MAX(i.number) FROM issues.issue i WHERE i.project_id = c.project_id))
                FROM issues.project p WHERE c.project_id = p.project_id AND p.project_id = 'default' AND p.key = 'HYP'` });
            await db.run({ sql: `UPDATE issues.project p SET key = 'GEN', legacy_hyp_through = c.last_number, updated_at = now()
                FROM issues.counter c WHERE c.project_id = p.project_id AND p.project_id = 'default' AND p.key = 'HYP'` });
        } });
    },
};
