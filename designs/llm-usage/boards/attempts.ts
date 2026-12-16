/** Attempts & coverage: raw token breakdown (input, cache_read, cache_write, output) and usage_state. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const table = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "recent",
                title: "Физические попытки (llm_usage_attempts)",
                rows: [
                    ["a1", "cgtx · anthropic-oauth/hs · opus-5-5", "200 OK · known", "42K in (38K read / 2K write) · 1.2K out"],
                    ["a2", "node:anna · anthropic-oauth/work · opus-5-5", "429 limit · fallback → hs", "0 токенов"],
                    ["a3", "cfo1 · codex/default · gpt-6.3-astra", "200 OK · known", "19K in (12K read) · 640 out"],
                    ["a4", "cgtx · google-ultra/default · gemini-4", "200 OK · known", "31K in (29K read) · 480 out"],
                    ["a5", "node:ci · xai/default · grok-4.6", "200 OK · partial", "8.4K in · 310 out"],
                ],
            },
        ],
    });

    const notes = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "coverage",
                title: "Покрытие учёта (usage_state)",
                rows: [
                    ["u1", "known (99.1%)", "Все счётчики (input, output, cache) получены из ответа провайдера"],
                    ["u2", "partial (0.6%)", "Есть input/output, но провайдер не отдал разбивку по кэшу"],
                    ["u3", "unknown (0.3%)", "Ошибка/обрыв до usage-фрейма — не смешивается с нулём"],
                ],
            },
        ],
    });

    return d.parts.frame({
        title: "Попытки и покрытие",
        meta: "Контроль кэша, ошибок 429 и качества учёта токенов",
        body: table + notes,
    });
}
