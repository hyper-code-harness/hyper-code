/** How PostgreSQL is built, drawn with diagramer.draw: pieces are variables, arrows join the variables; all sizes are grid steps of 8 px. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const g = ctx.fns.diagramer.draw;
    const font = 15;

    // ── parts: ordinary functions over plain data
    const proc = (label: string, note?: string) => g.chip({ label, note, tone: "blue", font, noteWidth: 21 });
    const mem = (label: string, note: string) => g.chip({ label, note, tone: "purple", font, noteWidth: 19 });
    const group = (title: string, body: types.diagramer.draw.Piece, o: { tone?: types.diagramer.draw.Piece["tone"]; dashed?: boolean; w?: number } = {}) =>
        g.box({ title, body, font, ...o });

    // ── clients
    const psql = g.chip({ label: "psql" }), app = g.chip({ label: "приложение", note: "libpq / JDBC" }), pooler = g.chip({ label: "pgbouncer", note: "пулер" });
    const clients = group("Клиенты", g.row({ items: [psql, app, pooler], gap: 2 }));

    // ── processes: postmaster above its backends, placed by hand inside a small group
    const pm = proc("postmaster", "слушает 5432, порождает процессы");
    const be1 = proc("backend"), be2 = proc("backend"), beN = proc("backend …");
    const fork = g.tree({ parent: pm, children: [be1, be2, beN] });
    const stages = g.text({ text: "parser → rewriter → planner → executor; work_mem — в памяти процесса", width: fork.w });
    const fg = group("Бэкенды: один на соединение", g.col({ items: [fork, stages], gap: 1 }), { tone: "blue" });

    const worker = (label: string) => g.chip({ label, font });
    const ckpt = worker("checkpointer"), bgw = worker("bgwriter"), walw = worker("walwriter");
    const av = worker("autovacuum"), arch = worker("archiver"), ws = worker("walsender");
    const bg = group("Фоновые", g.wrap({ items: [ckpt, bgw, walw, av, arch, ws], width: 41, gap: 1 }));

    const procs = group("Процессы", g.row({ items: [fg, bg], gap: 3, align: "start" }), { tone: "plain" });

    // ── shared memory: as wide as the processes — the size is asked, not guessed
    const sb = mem("shared buffers", "кэш страниц по 8 КБ"), walb = mem("WAL buffers", "журнал до записи");
    const locks = mem("lock table", "блокировки"), clog = mem("CLOG", "статусы транзакций");
    const shm = group("Общая память", g.row({ items: [sb, walb, locks, clog], gap: 3 }), { tone: "purple", w: procs.w });

    // ── disk
    const data = g.drum({ label: "файлы данных", note: "base/" }), wal = g.drum({ label: "pg_wal", note: "журнал" }), archive = g.drum({ label: "архив WAL" });
    const disk = group("Диск ($PGDATA)", g.row({ items: [data, wal, archive], gap: 7 }), { tone: "green", w: procs.w });

    const replica = g.chip({ label: "реплика", note: "standby", tone: "yellow" });

    // ── assembly: top to bottom, hints instead of coordinates
    const main = g.col({ items: [clients, procs, shm, disk], gap: 7 });
    const root = g.row({ items: [main, replica], gap: 9, align: "start" });
    const L = g.layout({ root, hints: [
        g.align({ axis: "x", pieces: [pm, clients] }),     // clients right above the postmaster
        g.align({ axis: "y", pieces: [ws, replica] }),     // the replica level with walsender
        g.under({ piece: data, anchor: sb }),              // data files under the shared buffers
    ] });

    // ── arrows join the variables, after layout
    const wires = [
        g.link({ layout: L, from: app, to: fg, label: "connect" }),
        g.fan({ layout: L, from: pm, to: [be1, be2, beN], label: "fork()" }),
        g.fan({ layout: L, from: procs, to: [sb, walb, locks, clog], label: "читают и пишут" }),
        g.link({ layout: L, from: sb, to: disk, label: "checkpoint" }),
        g.link({ layout: L, from: walb, to: wal, label: "fsync при COMMIT" }),
        g.link({ layout: L, from: wal, to: archive, label: "archiver" }),
        g.link({ layout: L, from: ws, to: replica, label: "стриминг" }),
    ];

    const problems = g.check({ layout: L, wires, maxWidth: 175 });
    const note = problems.length ? `<pre style="color:#da1e28;font-size:12px;white-space:pre-wrap">${problems.map(p => "• " + p).join("\n").replace(/</g, "&lt;")}</pre>` : "";
    return d.board({ title: "PostgreSQL · diagramer.draw", body: g.render({ sheet: d.id, layout: L, wires }) + note });
}
