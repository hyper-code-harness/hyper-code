/** How PostgreSQL is built: processes, shared memory and files on disk. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const sk = ctx.fns.diagramer.sketch;

    const clients = sk.box({ label: "Клиенты", note: "psql · приложения · пулер" });
    const postmaster = sk.box({ label: "Postmaster", note: "слушает 5432, порождает процессы", tone: "blue" });

    const backend = sk.zone({ title: "Backend — один процесс на соединение", tone: "blue", child: sk.column({ gap: 10, children: [
        sk.row({ gap: 24, children: ["Parser", "Rewriter", "Planner", "Executor"].map(label => sk.box({ label, tone: "blue" })) }),
        sk.text({ text: "SQL → дерево разбора → правила и представления → план → выполнение" }),
        sk.text({ text: "work_mem: сортировки и хэши — в памяти самого процесса" }),
    ] }) });
    const workers = sk.zone({ title: "Фоновые процессы", child: sk.grid({ columns: 2,
        children: ["Checkpointer", "Background writer", "WAL writer", "Autovacuum", "WAL sender", "Stats / archiver"].map(label => sk.box({ label })) }) });

    const buffers = sk.box({ label: "Shared buffers", note: "кэш страниц таблиц и индексов по 8 КБ", tone: "purple" });
    const walBuffers = sk.box({ label: "WAL buffers", note: "журнал до записи на диск", tone: "purple" });
    const locks = sk.box({ label: "Блокировки", note: "lock table", tone: "purple" });
    const clog = sk.box({ label: "CLOG / снимки", note: "статусы транзакций", tone: "purple" });
    const memory = sk.zone({ title: "Общая память (shared memory)", tone: "purple", child: sk.row({ children: [buffers, walBuffers, locks, clog] }) });

    const files = sk.drum({ label: "Файлы данных", note: "base/ — таблицы и индексы, страницы 8 КБ", tone: "green" });
    const wal = sk.drum({ label: "WAL", note: "pg_wal/ — журнал изменений", tone: "green" });
    const archive = sk.drum({ label: "Архив WAL · standby", note: "восстановление на момент, реплики", tone: "green" });
    const disk = sk.zone({ title: "Диск ($PGDATA)", tone: "green", child: sk.row({ gap: 150, children: [files, wal, archive] }) });

    const root = sk.column({ gap: 44, children: [
        sk.row({ gap: 80, grow: false, children: [clients, postmaster] }),
        sk.row({ gap: 32, children: [backend, workers] }),
        memory,
        disk,
    ] });

    const arrows = [
        sk.arrow({ from: clients, to: postmaster }),
        sk.arrow({ from: clients, to: backend, label: "SQL", dashed: true }),
        sk.arrow({ from: postmaster, to: backend, label: "fork()", at: 0.8 }),
        sk.arrow({ from: backend, to: buffers, label: "читает / меняет страницы" }),
        sk.arrow({ from: backend, to: walBuffers, label: "пишет WAL" }),
        sk.arrow({ from: workers, to: clog, label: "те же буферы", at: 0.3 }),
        sk.arrow({ from: buffers, to: files, label: "checkpoint, bgwriter" }),
        sk.arrow({ from: walBuffers, to: wal, label: "fsync при COMMIT" }),
        sk.arrow({ from: wal, to: archive, label: "archive / стриминг" }),
    ];

    return d.board({ title: "Как устроен PostgreSQL", body: await sk.render({ sheet: d.id, root, arrows, theme: "ibm" }) });
}
