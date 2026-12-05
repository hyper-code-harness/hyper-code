// Events keep data, not markup. The chat used to store a rendered HTML copy next to the Markdown of every answer and
// message (payload.html) — ~170 MB that froze old bubbles in whatever markup the renderer produced back then. Rendering
// now happens on every read (agent.renderEventHtml), so the copy is dropped. Only a respondHtml answer keeps its html:
// that HTML is the answer itself and cannot be rebuilt from text. Old respondHtml answers did not carry the `terminal`
// flag; they are the assistant event right after a successful respondHtml tool call, so they get the flag here.
// Batched per agent so no single statement holds a long lock on the whole table.
const isJson = `(payload IS JSON OBJECT)`;
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.run({
            sql: `UPDATE events a SET payload = (a.payload::jsonb || '{"terminal": true}'::jsonb)::text
                  FROM events t
                  WHERE a.type = 'assistant' AND ${isJson.replaceAll("payload", "a.payload")}
                    AND t.agent_id = a.agent_id AND t.idx = a.idx - 1 AND t.type = 'tool_call'
                    AND t.payload LIKE '{"type":"tool_call","name":"respondHtml"%' AND t.payload NOT LIKE '%"isError":true%'
                    AND a.payload LIKE '%"html":%' AND a.payload NOT LIKE '%"terminal":true%'`,
            params: [],
        });
        const agents = (await ctx.fns.procs.db.select({
            sql: `SELECT DISTINCT agent_id FROM events WHERE payload LIKE '%"html":%' AND type IN ('assistant', 'user', 'input', 'tool_busy')`,
            params: [],
        })) as any[];
        for (const row of agents) {
            await ctx.fns.procs.db.run({
                sql: `UPDATE events SET payload = (payload::jsonb - 'html')::text
                      WHERE agent_id = ? AND type IN ('assistant', 'user', 'input', 'tool_busy')
                        AND payload LIKE '%"html":%' AND ${isJson} AND jsonb_exists(payload::jsonb, 'html')
                        AND NOT (type = 'assistant' AND payload::jsonb @> '{"terminal": true}'::jsonb)`,
                params: [row.agent_id],
            });
        }
    },
};
