export type UsageSlice = {
    key: string;
    label: string;
    calls: number;
    attempts: number;
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheWriteTokens: number | null;
    totalVolume: number;
    sharePct: number | null;
    cacheHitPct: number | null;
    color: string;
    filterHref?: string;
};

export type TrendSeries = {
    key: string;
    label: string;
    color: string;
    values: number[];
};

export type PageLink = {
    label: string;
    href: string;
    active?: boolean;
};

export type PageModel = {
    report: types.llmUsage.AccountingReport;
    nowIso: string;
    totalVolume: number;
    cacheHitPct: number | null;
    localCalls: number;
    nodeCalls: number;
    localVolume: number;
    nodeVolume: number;
    providerSlices: UsageSlice[];
    nodeSlices: UsageSlice[];
    externalClients: UsageSlice[];
    champions: UsageSlice[];
    providerTrend: TrendSeries[];
    nodeTrend: TrendSeries[];
    urls: {
        presets: PageLink[];
        sources: PageLink[];
        refresh: string;
        share: string;
        groupLinks: PageLink[];
    };
};
