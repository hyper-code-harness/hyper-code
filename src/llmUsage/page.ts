type Slice = types.llmUsage.PageModel["providerSlices"][number];
type Series = types.llmUsage.PageModel["providerTrend"][number];

const PALETTE = ["#2f6feb", "#d97706", "#1a7f37", "#8250df", "#cf222e", "#0891b2", "#db2777", "#57606a"];

/**
 * Show an owner-only Canvas page of LLM accounting totals, daily/hourly breakdowns
 * by provider, node (local vs external clients), cache vs uncached, and top-10 internal champions.
 *
 * Open this addressable read-only view to inspect direct provider expenditure without prompts, responses or credentials. Filters use UTC call-start bounds; unknown usage is shown distinctly from zero. The owner check is enforced by the report on every render, including disabled and unmigrated states. No provider requests, writes or migrations are performed.
 * @view
 * @param opts.from Inclusive UTC call-start bound: epoch milliseconds, ISO date or timestamp with timezone. Defaults to 24 hours before to.
 * @param opts.to Exclusive UTC call-start bound: epoch milliseconds, ISO date or timestamp with timezone. Defaults to now. Maximum period 366 days.
 * @param opts.period Rolling UTC preset window ("24h", "7d", "14d", "30d"); used when from/to are omitted so the canvas URL stays fresh.
 * @param opts.source Restrict calls to local use or authenticated node clients.
 * @param opts.agentId Exact local agent id; null selects calls without an agent. Omit or empty string for all.
 * @param opts.clientId Exact authenticated client id; null selects missing client. Omit or empty string for all.
 * @param opts.provider Exact terminal provider; null selects unknown. Omit or empty string for all.
 * @param opts.account Exact terminal account label; null selects unknown. Omit or empty string for all.
 * @param opts.model Exact terminal model; null selects unknown. Omit or empty string for all.
 * @param opts.groupBy Ranked dimension. Accounts are qualified by provider. @default provider
 * @param opts.limit Maximum ranked groups; totals and trend are never truncated. @default 50 @minimum 1 @maximum 100
 * @param opts.onlyModel Return the computed PageModel instead of HTML. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Inclusive UTC call-start bound: epoch milliseconds, ISO date or timestamp with timezone. Defaults to 24 hours before to. */
        from?: number | string;
        /** Exclusive UTC call-start bound: epoch milliseconds, ISO date or timestamp with timezone. Defaults to now. Maximum period 366 days. */
        to?: number | string;
        /** Rolling UTC preset window ("24h", "7d", "14d", "30d"); used when from/to are omitted so the canvas URL stays fresh. */
        period?: "24h" | "7d" | "14d" | "30d";
        /** Restrict calls to local use or authenticated node clients. */
        source?: "local" | "node";
        /** Exact authenticated client id; null selects missing client. Omit or empty string for all. */
        clientId?: string | null;
        /** Exact local agent id; null selects calls without an agent. Omit or empty string for all. */
        agentId?: string | null;
        /** Exact terminal provider; null selects unknown. Omit or empty string for all. */
        provider?: string | null;
        /** Exact terminal account label; null selects unknown. Omit or empty string for all. */
        account?: string | null;
        /** Exact terminal model; null selects unknown. Omit or empty string for all. */
        model?: string | null;
        /** Ranked dimension. Accounts are qualified by provider. @default provider */
        groupBy?: "provider" | "model" | "account" | "client" | "agent" | "who";
        /** Maximum ranked groups; totals and trend are never truncated. @default 50 @minimum 1 @maximum 100 */
        limit?: number;
        /** Return the computed PageModel instead of HTML. @default false */
        onlyModel?: boolean;
    },
): Promise<string | types.llmUsage.PageModel> {
    const now = Date.now();
    const PERIOD_DAYS: Record<string, number> = { "24h": 1, "7d": 7, "14d": 14, "30d": 30 };
    const periodKey = opts.period && PERIOD_DAYS[opts.period] ? opts.period : undefined;
    const reportOpts = { ...opts, source: opts.source || undefined };
    delete reportOpts.period;
    delete reportOpts.onlyModel;
    if (periodKey && (opts.from === undefined || opts.from === "") && (opts.to === undefined || opts.to === "")) {
        reportOpts.to = now;
        reportOpts.from = now - PERIOD_DAYS[periodKey]! * 86_400_000;
    }
    const r = await ctx.fns.llmUsage.report(reportOpts);

    const url = (extra: Record<string, unknown>) => {
        const next: Record<string, unknown> = { ...r.filters, ...extra };
        const effectivePeriod = "period" in extra ? extra.period : periodKey;
        if (effectivePeriod && !("from" in extra) && !("to" in extra)) {
            delete next.from;
            delete next.to;
            next.period = effectivePeriod;
        } else if ("period" in extra && extra.period === undefined) {
            delete next.period;
        }
        return ctx.fns.rpc.url({ fn: "llmUsage.page", params: next });
    };
    const span = r.filters.to - r.filters.from;
    const isCurrent = Math.abs(r.filters.to - now) < 60_000;

    const presets = ([
        ["24h", "24 часа", 1],
        ["7d", "7 дней", 7],
        ["14d", "14 дней", 14],
        ["30d", "30 дней", 30],
    ] as const).map(([key, label, days]) => ({
        label,
        href: url({ period: key }),
        active: periodKey ? periodKey === key : isCurrent && Math.abs(span - days * 86_400_000) < 120_000,
    }));

    const sources = [
        { label: "Все", href: url({ source: undefined }), active: !r.filters.source },
        { label: "Local", href: url({ source: "local" }), active: r.filters.source === "local" },
        { label: "Node", href: url({ source: "node" }), active: r.filters.source === "node" },
    ];

    const groupLinks = ([
        ["who", "Кто тратит"],
        ["provider", "Провайдеры"],
        ["model", "Модели"],
        ["account", "Аккаунты"],
        ["client", "Клиенты"],
        ["agent", "Агенты"],
    ] as const).map(([key, label]) => ({
        label,
        href: url({ groupBy: key }),
        active: r.filters.groupBy === key,
    }));

    const vol = (x: { inputTokens: number | null; outputTokens: number | null; cacheReadTokens: number | null; cacheWriteTokens: number | null }) =>
        (x.inputTokens ?? 0) + (x.outputTokens ?? 0) + (x.cacheReadTokens ?? 0) + (x.cacheWriteTokens ?? 0);
    const cacheHit = (x: { inputTokens: number | null; cacheReadTokens: number | null; cacheWriteTokens: number | null }) => {
        const totalIn = (x.inputTokens ?? 0) + (x.cacheReadTokens ?? 0) + (x.cacheWriteTokens ?? 0);
        return totalIn > 0 && x.cacheReadTokens !== null ? (x.cacheReadTokens / totalIn) * 100 : null;
    };

    const totalVolume = vol(r.totals);
    const cacheHitPct = cacheHit(r.totals);

    let localCalls = 0;
    let nodeCalls = 0;
    let localVolume = 0;
    let nodeVolume = 0;
    let providerSlices: Slice[] = [];
    let nodeSlices: Slice[] = [];
    let externalClients: Slice[] = [];
    let champions: Slice[] = [];
    let providerTrend: Series[] = [];
    let nodeTrend: Series[] = [];

    if (r.available && r.totals.calls > 0) {
        const base = {
            from: r.filters.from,
            to: r.filters.to,
            ...(r.filters.clientId !== undefined ? { clientId: r.filters.clientId } : {}),
            ...(r.filters.agentId !== undefined ? { agentId: r.filters.agentId } : {}),
            ...(r.filters.provider !== undefined ? { provider: r.filters.provider } : {}),
            ...(r.filters.account !== undefined ? { account: r.filters.account } : {}),
            ...(r.filters.model !== undefined ? { model: r.filters.model } : {}),
        };

        const [byProv, byClient, localRep, nodeRep] = await Promise.all([
            ctx.fns.llmUsage.report({ ...base, ...(r.filters.source ? { source: r.filters.source } : {}), groupBy: "provider", limit: 20 }),
            ctx.fns.llmUsage.report({ ...base, ...(r.filters.source === "local" ? { source: "local" } : { source: "node" }), groupBy: "client", limit: 15 }),
            r.filters.source === "node"
                ? Promise.resolve(null)
                : ctx.fns.llmUsage.report({ ...base, source: "local", groupBy: "agent", limit: 10 }),
            r.filters.source === "local"
                ? Promise.resolve(null)
                : ctx.fns.llmUsage.report({ ...base, source: "node", groupBy: "client", limit: 10 }),
        ]);

        localCalls = localRep?.totals.calls ?? 0;
        nodeCalls = nodeRep?.totals.calls ?? 0;
        localVolume = localRep ? vol(localRep.totals) : 0;
        nodeVolume = nodeRep ? vol(nodeRep.totals) : 0;

        const toSlice = (g: types.llmUsage.AccountingReport["groups"][number], idx: number, extraFilter?: Record<string, unknown>): Slice => {
            const v = vol(g);
            return {
                key: g.key,
                label: g.label,
                calls: g.calls,
                attempts: g.attempts,
                inputTokens: g.inputTokens,
                outputTokens: g.outputTokens,
                cacheReadTokens: g.cacheReadTokens,
                cacheWriteTokens: g.cacheWriteTokens,
                totalVolume: v,
                sharePct: totalVolume > 0 ? (v / totalVolume) * 100 : null,
                cacheHitPct: cacheHit(g),
                color: PALETTE[idx % PALETTE.length]!,
                ...(extraFilter ? { filterHref: url(extraFilter) } : {}),
            };
        };

        providerSlices = [...byProv.groups]
            .sort((a, b) => vol(b) - vol(a) || b.calls - a.calls)
            .map((g, i) => toSlice(g, i, { provider: g.key || null }));

        externalClients = [...(r.filters.source === "local" ? [] : byClient.groups)]
            .sort((a, b) => vol(b) - vol(a) || b.calls - a.calls)
            .map((g, i) => toSlice(g, i + 1, { source: "node", clientId: g.key || null }));

        champions = [...(localRep?.groups ?? [])]
            .filter((g) => g.key !== "")
            .sort((a, b) => vol(b) - vol(a) || b.calls - a.calls)
            .slice(0, 10)
            .map((g, i) => toSlice(g, i, { source: "local", agentId: g.key }));

        const extTop = externalClients.slice(0, 3);
        const extRestVol = Math.max(0, nodeVolume - extTop.reduce((s, x) => s + x.totalVolume, 0));
        nodeSlices = [
            ...(localRep && localCalls > 0
                ? [{
                      key: "local",
                      label: "local",
                      calls: localCalls,
                      attempts: localRep.totals.attempts,
                      inputTokens: localRep.totals.inputTokens,
                      outputTokens: localRep.totals.outputTokens,
                      cacheReadTokens: localRep.totals.cacheReadTokens,
                      cacheWriteTokens: localRep.totals.cacheWriteTokens,
                      totalVolume: localVolume,
                      sharePct: totalVolume > 0 ? (localVolume / totalVolume) * 100 : null,
                      cacheHitPct: cacheHit(localRep.totals),
                      color: "#2f6feb",
                      filterHref: url({ source: "local" }),
                  }]
                : []),
            ...extTop,
            ...(extRestVol > 0
                ? [{
                      key: "other-node",
                      label: "прочие node",
                      calls: 0,
                      attempts: 0,
                      inputTokens: null,
                      outputTokens: null,
                      cacheReadTokens: null,
                      cacheWriteTokens: null,
                      totalVolume: extRestVol,
                      sharePct: totalVolume > 0 ? (extRestVol / totalVolume) * 100 : null,
                      cacheHitPct: null,
                      color: "#8c959f",
                  }]
                : []),
        ];

        // Parallel per-provider & per-external-node trend series for the stacked time charts.
        const topProvs = providerSlices.slice(0, 4);
        const [provTrends, extTrends] = await Promise.all([
            Promise.all(
                topProvs.map((p) =>
                    ctx.fns.llmUsage.report({ ...base, ...(r.filters.source ? { source: r.filters.source } : {}), provider: p.key || null, groupBy: "provider", limit: 1 }),
                ),
            ),
            Promise.all(
                extTop.map((c) =>
                    ctx.fns.llmUsage.report({ ...base, source: "node", clientId: c.key || null, groupBy: "client", limit: 1 }),
                ),
            ),
        ]);

        providerTrend = topProvs.map((p, i) => ({
            key: p.key,
            label: p.label,
            color: p.color,
            values: provTrends[i]?.trend.map((pt) => vol(pt)) ?? [],
        }));

        nodeTrend = [
            ...(localRep
                ? [{
                      key: "local",
                      label: "local",
                      color: "#2f6feb",
                      values: localRep.trend.map((pt) => vol(pt)),
                  }]
                : []),
            ...extTop.map((c, i) => ({
                key: c.key,
                label: c.label,
                color: c.color,
                values: extTrends[i]?.trend.map((pt) => vol(pt)) ?? [],
            })),
        ];
    }

    const model: types.llmUsage.PageModel = {
        report: r,
        nowIso: new Date(now).toISOString(),
        totalVolume,
        cacheHitPct,
        localCalls,
        nodeCalls,
        localVolume,
        nodeVolume,
        providerSlices,
        nodeSlices,
        externalClients,
        champions,
        providerTrend,
        nodeTrend,
        urls: {
            presets,
            sources,
            refresh: url({}),
            share: url({}),
            groupLinks,
        },
    };

    return opts.onlyModel ? model : ctx.fns.llmUsage.pageDraw(model);
}
