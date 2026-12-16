/** Relay breakdown: external clients, cache ratio per client, and pool account load. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const summary = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            { id: "clients", title: "Внешних клиентов", badge: { text: "5 активных", tone: "info" } },
            { id: "relayTokens", title: "Токены через /node/v1", badge: { text: "26.2M in · 307K out", tone: "success" } },
            { id: "cacheNode", title: "Средний Cache Hit", badge: { text: "81%", tone: "info" } },
        ],
    });

    const clientsTable = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "clientList",
                title: "Разбивка по внешним клиентам (доля от общего объёма 68.4M)",
                rows: [
                    ["anna", "hyper/anna · 127.0.0.1:3110", "712 вызовов · 85% cache · opus-5-5, astra", "14.2M (21% всего)"],
                    ["team-ci", "team-ci-runner", "394 вызова · 74% cache · gpt-6.3-astra", "6.4M (9% всего)"],
                    ["niquola-mac", "niquola-macbook", "212 вызовов · 81% cache · gemini-4-hydrogen", "3.8M (5.5% всего)"],
                    ["crm-worker", "crm-worker", "84 вызова · 69% cache · opus-5-5", "1.4M (2% всего)"],
                    ["staging", "staging-bot", "28 вызовов · 58% cache · grok-4.6", "420K (0.6% всего)"],
                ],
            },
        ],
    });

    const accountsTable = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "poolAccounts",
                title: "Нагрузка на аккаунты пула и fallback",
                rows: [
                    ["acc1", "anthropic-oauth / hs", "620 попыток · 87% cache · 2×429", "14.8M in / 160K out"],
                    ["acc2", "anthropic-oauth / adam", "410 попыток · 85% cache · 0×429", "9.6M in / 108K out"],
                    ["acc3", "anthropic-oauth / work", "210 попыток · 82% cache · 7×429 → fallback", "4.0M in / 42K out"],
                    ["acc4", "codex / default", "790 попыток · 76% cache · 3×429", "10.9M in / 155K out"],
                ],
            },
        ],
    });

    return d.parts.frame({
        title: "Внешние клиенты (Node)",
        meta: "Потребление через /node/v1 по client_id и нагрузке на пул",
        body: `<div class="wf-grid">${summary}</div>` + clientsTable + accountsTable,
    });
}
