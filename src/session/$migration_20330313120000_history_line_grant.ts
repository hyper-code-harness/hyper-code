/** history_reader may call history.line(): it returns only the grant of the caller's own backend pid. */
export default {
    up: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: "GRANT EXECUTE ON FUNCTION history.line() TO history_reader;" });
    },
};
