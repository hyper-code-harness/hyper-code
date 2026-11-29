export default function (ctx: Context, m: types.mindmapper.Scope) {
    return m.map("Hyper", [
        m.b("Агенты", [
            m.b("Делегирование", [
                m.b("delegate"),
                m.b("finishTask"),
                m.b("team"),
            ]),
            m.b("Память", [
                m.b("system"),
                m.b("user"),
                m.b("project"),
                m.b("agent"),
            ], { doc: "projects-and-memory.md" }),
            m.b("Очередь", [
                m.b("workerLoop"),
                m.b("next_run_at"),
            ], { doc: "architecture.md" }),
        ], { doc: "agent-handbook.md" }),
        m.b("Канва", [
            m.b("view-страницы"),
            m.b("Wireframer"),
            m.b("Excalidraw"),
            m.b("Mindmapper"),
        ], { doc: "canvas-views.md" }),
        m.b("Плагины", [
            m.b("official"),
            m.b("user", [
                m.b("~/.hyper/user"),
            ]),
            m.b("hyperhub"),
        ], { doc: "plugin-authoring.md" }),
        m.b("Данные", [
            m.b("Postgres", [
                m.b("paradedb"),
                m.b("миграции"),
            ]),
            m.b("Файлы"),
            m.b("Секреты", [
                m.b("secret://"),
                m.b("1Password"),
            ]),
        ], { doc: "architecture.md" }),
        m.b("Код", [
            m.b("одна функция — один файл"),
            m.b("ctx.fns"),
            m.b("hot reload", [], { doc: "../AGENTS.md#server-repl-hot-reload" }),
            m.b("граф вызовов"),
        ]),
    ]);
}
