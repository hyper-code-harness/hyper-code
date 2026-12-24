/**
 * Moves the pictures of all chats from the messages table to files in the background, and reports how far it is
 *
 * Use once on a Hyper that was updated from a version keeping tool pictures as base64 in its messages. The first call
 * starts the move inside the server and returns at once; a call while it runs returns the progress. Read the result
 * with start: false: without it a call after the end starts a new move, which finds only what is left.
 * Archived chats go first; a chat at work is tried again after a pause. Each message is moved by
 * attachments.moveInlineImages, which changes it only after the file was read back equal, so an interrupted move
 * loses nothing: after a restart call it again and it goes on with what is left. At the end every tool picture is
 * read from the disk and compared with its hash. Back up `~/.hyper/blobs` before: afterwards the pictures are only
 * there. The table does not shrink on disk by itself, see docs/images.md.
 * @param opts.start Start a move when none is running; false only reports the last one. @default true
 * @param opts.wait Return only when the move is finished; for tests and small databases. @default false
 * @param opts.rounds How many times chats at work are tried. @default 6 @minimum 1 @maximum 100
 * @param opts.pauseMs Pause before chats at work are tried again, in milliseconds. @default 120000 @minimum 0
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Start a move when none is running; false only reports the last one. @default true */
    start?: boolean;
    /** Return only when the move is finished; for tests and small databases. @default false */
    wait?: boolean;
    /** How many times chats at work are tried. @default 6 @minimum 1 @maximum 100 */
    rounds?: number;
    /** Pause before chats at work are tried again, in milliseconds. @default 120000 @minimum 0 */
    pauseMs?: number;
}): Promise<types.attachments.MoveAllReport | null> {
    const state = ((ctx.state as any).attachments ??= {}) as { moveAll?: types.attachments.MoveAllReport; moveAllRun?: Promise<void> };
    if (state.moveAll?.state !== "running" && opts.start !== false) {
        const report: types.attachments.MoveAllReport = {
            state: "running", startedAt: Date.now(), finishedAt: null, chats: 0, chatsDone: 0, moved: 0, freedChars: 0,
            kept: [], busy: [], failed: [], files: null, error: null,
        };
        state.moveAll = report;
        state.moveAllRun = run(report).then(() => { report.state = "done"; }, (error: any) => {
            report.state = "failed";
            report.error = String(error?.message ?? error).slice(0, 300);
        }).then(() => {
            report.finishedAt = Date.now();
            ctx.fns.procs.log.info({ event: "attachments.move-all", state: report.state, chats: report.chats, moved: report.moved, busy: report.busy.length, kept: report.kept.length, failed: report.failed.length, msg: report.error ?? undefined });
        });
    }
    if (opts.wait) await state.moveAllRun;
    return state.moveAll ? structuredClone(state.moveAll) : null;

    async function run(report: types.attachments.MoveAllReport) {
        const rounds = Math.max(1, Math.min(100, Math.floor(opts.rounds ?? 6)));
        const pauseMs = Math.max(0, opts.pauseMs ?? 120_000);
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT m.agent_id AS id FROM messages m JOIN agents a ON a.id = m.agent_id
                  WHERE m.role = 'tool' AND left(m.content, 1) = '[' AND m.content LIKE '%"type":"image"%'
                  GROUP BY m.agent_id, a.archived_at ORDER BY (a.archived_at IS NULL), m.agent_id`,
            params: [],
        }) as any[];
        let chats = rows.map(row => ({ id: String(row.id), after: -1 }));
        report.chats = chats.length;
        for (let round = 0; round < rounds && chats.length; round++) {
            if (round) await Bun.sleep(pauseMs);
            const later: typeof chats = [];
            for (const chat of chats) {
                try {
                    for (;;) {
                        const r = await ctx.fns.attachments.moveInlineImages({ agentId: chat.id, after: chat.after, limit: 5 });
                        report.moved += r.moved;
                        report.freedChars += r.freedChars;
                        for (const k of r.kept) if (report.kept.length < 100) report.kept.push({ agentId: chat.id, ...k });
                        if (r.busy) { later.push({ id: chat.id, after: r.next ?? chat.after }); break; }
                        if (r.next === null) { report.chatsDone++; break; }
                        chat.after = r.next;
                        // Agents work meanwhile: leave the event loop to them between the pages.
                        await Bun.sleep(20);
                    }
                } catch (error: any) {
                    report.failed.push({ agentId: chat.id, error: String(error?.message ?? error).slice(0, 200) });
                    if (report.failed.length >= 5) throw new Error("stopped after 5 chats failed");
                }
            }
            chats = later;
            report.busy = chats.map(chat => chat.id);
        }
        await check(report);
    }

    async function check(report: types.attachments.MoveAllReport) {
        const files = { checked: 0, missing: 0, wrong: 0 };
        for (let after = "";;) {
            const rows = await ctx.fns.procs.db.select({ sql: "SELECT id, blob_hash, blob_key, storage_path FROM attachments WHERE kind = 'tool' AND id > ? ORDER BY id LIMIT 200", params: [after] }) as any[];
            for (const row of rows) {
                files.checked++;
                const file = Bun.file(await ctx.fns.attachments.path({ row }));
                if (!await file.exists()) { files.missing++; continue; }
                if (new Bun.CryptoHasher("sha256").update(await file.arrayBuffer()).digest("hex") !== String(row.blob_hash)) files.wrong++;
            }
            if (rows.length < 200) break;
            after = String(rows.at(-1).id);
        }
        report.files = files;
        if (files.missing || files.wrong) throw new Error(`${files.missing} picture files are missing and ${files.wrong} have other bytes`);
    }
}
