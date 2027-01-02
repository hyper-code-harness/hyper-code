// The person's own order of pinned chats (menu, Dock, mobile list). Starts as the order the menu showed until now:
// newest message first. NULL = no place yet, sorted last.
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: "ALTER TABLE user_agent_state ADD COLUMN IF NOT EXISTS pin_order INTEGER" });
        await ctx.fns.procs.db.exec({ sql: `
            UPDATE user_agent_state s SET pin_order = o.n
            FROM (SELECT p.user_id, p.agent_id,
                         row_number() OVER (PARTITION BY p.user_id ORDER BY a.last_message_at DESC NULLS LAST, p.agent_id) AS n
                    FROM user_agent_state p LEFT JOIN agents a ON a.id = p.agent_id WHERE p.pinned) o
            WHERE s.user_id = o.user_id AND s.agent_id = o.agent_id AND s.pin_order IS NULL` });
    },
    async down(ctx: Context) {
        await ctx.fns.procs.db.exec({ sql: "ALTER TABLE user_agent_state DROP COLUMN IF EXISTS pin_order" });
    },
};
