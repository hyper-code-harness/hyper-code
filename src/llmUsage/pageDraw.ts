type Model = types.llmUsage.PageModel;
type Slice = Model["providerSlices"][number];
type Series = Model["providerTrend"][number];

/**
 * Pure renderer for the LLM accounting dashboard (`llmUsage.page`).
 *
 * Places precomputed provider, node (local vs external), cache vs uncached,
 * and top-10 internal champion breakdowns with zero DB or context access.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: Model,
): string {
    const r = opts.report;
    const t = r.totals;
    const esc = (v: unknown) => Bun.escapeHTML(String(v ?? ""));
    const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US"));
    const compact = (v: number | null | undefined) => {
        if (v === null || v === undefined) return "—";
        if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(1).replace(/\.0$/, "") + "B";
        if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
        if (v >= 1_000) return (v / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
        return String(v);
    };
    const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(1).replace(/\.0$/, "")}%`);

    const style = `<style>
  .lu-wrap { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 1120px; margin: 0 auto; padding: 18px 16px 36px; color: #1f2328; line-height: 1.45; }
  .lu-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid #d0d7de; margin-bottom: 14px; }
  .lu-h1 { margin: 0; font-size: 20px; font-weight: 650; }
  .lu-sub { font-size: 12px; color: #57606a; margin-top: 2px; }
  .lu-pills { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .lu-pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; border: 1px solid #d0d7de; background: #fff; color: #24292f; font-size: 12px; text-decoration: none; cursor: pointer; }
  .lu-pill:hover { background: #f6f8fa; }
  .lu-pill.is-active { background: #ddf4ff; border-color: #54aeff; color: #0550ae; font-weight: 600; }
  .lu-sep { color: #8c959f; font-size: 12px; }
  .lu-adv { margin-bottom: 14px; border: 1px solid #e6ebf1; border-radius: 8px; background: #fafbfc; padding: 6px 12px; }
  .lu-adv > summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: #57606a; user-select: none; }
  .lu-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding-top: 10px; font-size: 12px; }
  .lu-form label { display: flex; flex-direction: column; gap: 3px; color: #57606a; }
  .lu-form input, .lu-form select { border: 1px solid #d0d7de; border-radius: 6px; padding: 4px 8px; font-size: 12px; background: #fff; color: #1f2328; }
  .lu-form button { border: 1px solid #2f6feb; background: #2f6feb; color: #fff; border-radius: 6px; padding: 5px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .lu-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
  .lu-three-col { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
  .lu-two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
  @media (max-width: 820px) { .lu-kpi-grid, .lu-three-col, .lu-two-col { grid-template-columns: 1fr; } }
  .lu-card { border: 1px solid #d0d7de; border-radius: 10px; padding: 12px 14px; background: #fff; }
  .lu-kpi-lbl { font-size: 12px; color: #57606a; margin-bottom: 2px; }
  .lu-kpi-val { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
  .lu-kpi-sub { font-size: 11.5px; color: #57606a; margin-top: 2px; }
  .lu-card-title { font-size: 13px; font-weight: 650; margin: 0 0 10px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .lu-pie-body { display: flex; align-items: center; gap: 12px; }
  .lu-donut { width: 76px; height: 76px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
  .lu-donut-hole { width: 46px; height: 46px; border-radius: 50%; background: #fff; display: flex; align-items: center; justify-content: center; font-size: 10.5px; font-weight: 700; color: #1f2328; }
  .lu-pie-legend { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; min-width: 0; flex: 1; }
  .lu-pie-row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .lu-pie-name { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lu-dot { display: inline-block; width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; }
  .lu-pie-pct { color: #57606a; font-weight: 600; white-space: nowrap; }
  .lu-chart-card { border: 1px solid #d0d7de; border-radius: 10px; padding: 13px 15px; background: #fff; margin-bottom: 12px; }
  .lu-legend { display: inline-flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 11px; font-weight: 500; color: #57606a; }
  .lu-legend > span { display: inline-flex; align-items: center; gap: 5px; }
  .lu-bars { display: flex; align-items: stretch; gap: 4px; padding-top: 6px; }
  .lu-bar-col { flex: 1; min-width: 4px; display: flex; flex-direction: column; align-items: center; }
  .lu-bar-stack { width: 100%; height: 84px; display: flex; flex-direction: column; justify-content: flex-end; border-bottom: 1px solid #d0d7de; padding-bottom: 1px; box-sizing: border-box; }
  .lu-seg { width: 100%; }
  .lu-seg:first-child { border-radius: 3px 3px 0 0; }
  .lu-bar-lbl { height: 16px; line-height: 16px; margin-top: 3px; font-size: 10px; color: #8c959f; white-space: nowrap; overflow: hidden; }
  .lu-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .lu-table th, .lu-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e6ebf1; }
  .lu-table th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: #57606a; font-weight: 600; }
  .lu-table tr:last-child td { border-bottom: none; }
  .lu-num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .lu-share { font-weight: 650; color: #0550ae; }
  .lu-note { font-size: 11.5px; color: #57606a; margin-top: 10px; }
  .lu-empty { padding: 24px; border: 1px dashed #d0d7de; border-radius: 10px; background: #f6f8fa; }
</style>`;

    const navLink = (p: Model["urls"]["presets"][number]) =>
        `<a class="lu-pill${p.active ? " is-active" : ""}" href="${esc(p.href)}">${esc(p.label)}</a>`;

    const header = `<div class="lu-top">
  <div>
    <h1 class="lu-h1">Учёт LLM</h1>
    <div class="lu-sub">${esc(new Date(r.filters.from).toISOString().replace(".000Z", "Z"))} — ${esc(new Date(r.filters.to).toISOString().replace(".000Z", "Z"))} · UTC</div>
  </div>
  <div class="lu-pills">
    ${opts.urls.presets.map(navLink).join("")}
    <span class="lu-sep">·</span>
    ${opts.urls.sources.map(navLink).join("")}
    <span class="lu-sep">·</span>
    <a class="lu-pill" href="${esc(opts.urls.refresh)}" data-canvas-open="replace">Обновить</a>
    <a class="lu-pill" href="${esc(opts.urls.share)}">Ссылка</a>
  </div>
</div>`;

    if (!r.available) {
        const title = r.reason === "disabled" ? "Учёт выключен" : "Хранилище учёта не подготовлено";
        return `<section data-llm-usage>${style}<div class="lu-wrap">${header}<div class="lu-empty"><strong>${esc(title)}</strong><div class="lu-sub">Включение и создание таблиц выполняет владелец отдельно: llmUsage.setup({confirmed:true}), затем llmUsage.enabled=true. Эта страница ничего не записывает и не запускает миграции.</div></div></div></section>`;
    }

    const field = (key: string, label: string, value: unknown) =>
        `<label>${esc(label)}<input name="${esc(key)}" value="${esc(value)}" maxlength="160"></label>`;
    const option = (value: string, label: string, current?: string) =>
        `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;

    const advForm = `<details class="lu-adv">
  <summary>Расширенные фильтры и группировка</summary>
  <form method="get" action="/rpc/llmUsage.page" hx-get="/rpc/llmUsage.page" hx-target="closest [data-llm-usage]" hx-select="[data-llm-usage]" hx-swap="outerHTML" class="lu-form">
    ${field("from", "От (UTC)", new Date(r.filters.from).toISOString())}
    ${field("to", "До (UTC)", new Date(r.filters.to).toISOString())}
    <label>Источник<select name="source">${option("", "Все", r.filters.source)}${option("local", "Локальный", r.filters.source)}${option("node", "Клиенты", r.filters.source)}</select></label>
    ${field("clientId", "Клиент ID", r.filters.clientId)}
    ${field("agentId", "Агент ID", r.filters.agentId)}
    ${field("provider", "Провайдер", r.filters.provider)}
    ${field("account", "Аккаунт", r.filters.account)}
    ${field("model", "Модель", r.filters.model)}
    <label>Группировка<select name="groupBy">${option("provider", "Провайдер", r.filters.groupBy)}${option("model", "Модель", r.filters.groupBy)}${option("account", "Аккаунт", r.filters.groupBy)}${option("client", "Клиент", r.filters.groupBy)}${option("agent", "Агент", r.filters.groupBy)}${option("who", "Кто тратит", r.filters.groupBy)}</select></label>
    ${field("limit", "Лимит", 50)}
    <button type="submit">Применить</button>
  </form>
</details>`;

    const kpis = `<div class="lu-kpi-grid">
  <div class="lu-card">
    <div class="lu-kpi-lbl">Вызовы (calls)</div>
    <div class="lu-kpi-val">${num(t.calls)}</div>
    <div class="lu-kpi-sub">${num(opts.localCalls)} local · ${num(opts.nodeCalls)} node · ${num(t.attempts)} попыток</div>
  </div>
  <div class="lu-card">
    <div class="lu-kpi-lbl">Общий объём токенов</div>
    <div class="lu-kpi-val">${compact(opts.totalVolume)}</div>
    <div class="lu-kpi-sub">вход ${compact(t.inputTokens)} · выход ${compact(t.outputTokens)}</div>
  </div>
  <div class="lu-card">
    <div class="lu-kpi-lbl">Кэш (hit / read / write)</div>
    <div class="lu-kpi-val">${pct(opts.cacheHitPct)}</div>
    <div class="lu-kpi-sub">read ${compact(t.cacheReadTokens)} · write ${compact(t.cacheWriteTokens)}</div>
  </div>
  <div class="lu-card">
    <div class="lu-kpi-lbl">Точность и ошибки</div>
    <div class="lu-kpi-val">${num(t.known)} known</div>
    <div class="lu-kpi-sub">${num(t.partial)} partial · ${num(t.unknown)} unknown · ${num(t.errors)} ошибок</div>
  </div>
</div>`;

    const buildDonut = (title: string, centerText: string, slices: Array<{ label: string; pct: number; valueText: string; color: string }>) => {
        let acc = 0;
        const stops = slices
            .filter((s) => s.pct > 0)
            .map((s) => {
                const start = acc;
                acc += s.pct;
                return `${s.color} ${start.toFixed(1)}% ${Math.min(100, acc).toFixed(1)}%`;
            });
        const bg = stops.length ? `conic-gradient(${stops.join(", ")})` : "#eaeef2";
        const rows = slices.length
            ? slices
                  .slice(0, 5)
                  .map(
                      (s) => `<div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:${s.color}"></i>${esc(s.label)}</span><span class="lu-pie-pct">${esc(s.valueText)}</span></div>`,
                  )
                  .join("")
            : `<div class="lu-sub">Нет данных</div>`;
        return `<div class="lu-card">
  <div class="lu-card-title">${esc(title)}</div>
  <div class="lu-pie-body">
    <div class="lu-donut" style="background:${bg}"><div class="lu-donut-hole">${esc(centerText)}</div></div>
    <div class="lu-pie-legend">${rows}</div>
  </div>
</div>`;
    };

    const provPie = buildDonut(
        "1. По провайдерам (токены)",
        compact(opts.totalVolume),
        opts.providerSlices.slice(0, 5).map((s) => ({
            label: s.label,
            pct: s.sharePct ?? 0,
            valueText: s.totalVolume > 0 ? pct(s.sharePct) : `${num(s.calls)} вызов. (unknown)`,
            color: s.color,
        })),
    );

    const nodePie = buildDonut(
        "2. Ноды: Local vs внешние",
        opts.totalVolume > 0 ? `${Math.round((opts.localVolume / opts.totalVolume) * 100)}/${Math.round((opts.nodeVolume / opts.totalVolume) * 100)}` : "—",
        opts.nodeSlices.slice(0, 5).map((s) => ({
            label: s.label,
            pct: s.sharePct ?? 0,
            valueText: pct(s.sharePct),
            color: s.color,
        })),
    );

    const inNew = t.inputTokens ?? 0;
    const cRead = t.cacheReadTokens ?? 0;
    const cWrite = t.cacheWriteTokens ?? 0;
    const outTok = t.outputTokens ?? 0;
    const tot = inNew + cRead + cWrite + outTok;
    const cachePie = buildDonut(
        "3. Кэш vs Uncached",
        pct(opts.cacheHitPct),
        tot > 0
            ? [
                  { label: "Cache read", pct: (cRead / tot) * 100, valueText: `${Math.round((cRead / tot) * 100)}%`, color: "#1a7f37" },
                  { label: "Uncached in", pct: (inNew / tot) * 100, valueText: `${Math.round((inNew / tot) * 100)}%`, color: "#2f6feb" },
                  { label: "Cache write", pct: (cWrite / tot) * 100, valueText: `${Math.round((cWrite / tot) * 100)}%`, color: "#d97706" },
                  { label: "Output", pct: (outTok / tot) * 100, valueText: `${Math.round((outTok / tot) * 100)}%`, color: "#cf222e" },
              ]
            : [],
    );

    const stepMs = r.trend.length >= 2 ? r.trend[1]!.at - r.trend[0]!.at : r.filters.to - r.filters.from;
    const isDaily = stepMs >= 86_400_000;
    const bucketLabels = r.trend.map((p) => {
        const d = new Date(p.at);
        return isDaily
            ? `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}`
            : `${String(d.getUTCHours()).padStart(2, "0")}:00`;
    });

    const renderStacked = (title: string, series: Series[]) => {
        const count = r.trend.length;
        if (!count || !series.length) return `<div class="lu-chart-card"><div class="lu-card-title">${esc(title)}</div><div class="lu-sub">Нет интервалов</div></div>`;
        const colTotals = Array.from({ length: count }, (_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
        const maxVal = Math.max(1, ...colTotals);
        const chartH = 82;
        const cols = Array.from({ length: count }, (_, i) => {
            const segs = series
                .map((s) => {
                    const v = s.values[i] ?? 0;
                    if (!v) return "";
                    const px = Math.max(2, Math.round((v / maxVal) * chartH));
                    return `<div class="lu-seg" style="height:${px}px;background:${s.color}" title="${esc(s.label)}: ${num(v)}"></div>`;
                })
                .join("");
            const showLbl = count <= 16 || i % Math.ceil(count / 10) === 0;
            return `<div class="lu-bar-col"><div class="lu-bar-stack">${segs}</div><span class="lu-bar-lbl">${showLbl ? esc(bucketLabels[i]) : "&nbsp;"}</span></div>`;
        }).join("");
        const legend = series.map((s) => `<span><i class="lu-dot" style="background:${s.color}"></i>${esc(s.label)}</span>`).join("");
        return `<div class="lu-chart-card"><div class="lu-card-title"><span>${esc(title)}</span><span class="lu-legend">${legend}</span></div><div class="lu-bars">${cols}</div></div>`;
    };

    const cacheSeries: Series[] = [
        { key: "output", label: "Output", color: "#cf222e", values: r.trend.map((p) => p.outputTokens ?? 0) },
        { key: "write", label: "Cache write", color: "#d97706", values: r.trend.map((p) => p.cacheWriteTokens ?? 0) },
        { key: "input", label: "Uncached in", color: "#2f6feb", values: r.trend.map((p) => p.inputTokens ?? 0) },
        { key: "read", label: "Cache read", color: "#1a7f37", values: r.trend.map((p) => p.cacheReadTokens ?? 0) },
    ];

    const sliceTable = (title: string, rows: Slice[], emptyMsg: string) => {
        const body = rows.length
            ? `<table class="lu-table"><thead><tr><th>Имя</th><th class="lu-num">Вызовы</th><th class="lu-num">Токены</th><th class="lu-num">Кэш</th><th class="lu-num">% всего</th></tr></thead><tbody>${rows
                  .map(
                      (s) => `<tr><td>${s.filterHref ? `<a href="${esc(s.filterHref)}">${esc(s.label)}</a>` : esc(s.label)}</td><td class="lu-num">${num(s.calls)}</td><td class="lu-num">${compact(s.totalVolume)}</td><td class="lu-num">${pct(s.cacheHitPct)}</td><td class="lu-num lu-share">${pct(s.sharePct)}</td></tr>`,
                  )
                  .join("")}</tbody></table>`
            : `<div class="lu-sub">${esc(emptyMsg)}</div>`;
        return `<div class="lu-card"><div class="lu-card-title">${esc(title)}</div>${body}</div>`;
    };

    const groupRows = r.groups.map((g) => {
        const gIn = (g.inputTokens ?? 0) + (g.cacheReadTokens ?? 0) + (g.cacheWriteTokens ?? 0);
        const gVol = gIn + (g.outputTokens ?? 0);
        const gShare = opts.totalVolume > 0 ? (gVol / opts.totalVolume) * 100 : null;
        const gCache = gIn > 0 && g.cacheReadTokens !== null ? (g.cacheReadTokens / gIn) * 100 : null;
        return `<tr><td>${esc(g.label)}</td><td class="lu-num">${num(g.calls)}</td><td class="lu-num">${num(g.attempts)}</td><td class="lu-num">${compact(g.inputTokens)}</td><td class="lu-num">${compact(g.cacheReadTokens)}</td><td class="lu-num">${compact(g.outputTokens)}</td><td class="lu-num">${pct(gCache)}</td><td class="lu-num lu-share">${pct(gShare)}</td></tr>`;
    }).join("");

    const groupLinks = opts.urls.groupLinks
        .map((l) => `<a class="lu-pill${l.active ? " is-active" : ""}" href="${esc(l.href)}">${esc(l.label)}</a>`)
        .join("");

    const groupsBlock = `<div class="lu-card" style="margin-bottom:12px">
  <div class="lu-card-title"><span>Группы (${esc(r.filters.groupBy)})</span><span class="lu-pills">${groupLinks}</span></div>
  ${r.groups.length ? `<table class="lu-table"><thead><tr><th>Имя</th><th class="lu-num">Вызовы</th><th class="lu-num">Попытки</th><th class="lu-num">Вход</th><th class="lu-num">Кэш чт.</th><th class="lu-num">Выход</th><th class="lu-num">Кэш %</th><th class="lu-num">% всего</th></tr></thead><tbody>${groupRows}</tbody></table>` : `<div class="lu-sub">Нет данных по выбранным фильтрам.</div>`}
</div>`;

    // Keep the accessible SVG summary of calls over time for screen readers and tests.
    const width = 720, height = 64, maxCalls = Math.max(1, ...r.trend.map((p) => p.calls));
    const step = width / Math.max(1, r.trend.length);
    const callBars = r.trend
        .map((p, i) => `<rect x="${(i * step).toFixed(2)}" y="${(height - (p.calls / maxCalls) * height).toFixed(2)}" width="${Math.max(1, step - 1).toFixed(2)}" height="${((p.calls / maxCalls) * height).toFixed(2)}" fill="#2f6feb"><title>${esc(new Date(p.at).toISOString())}: ${p.calls}</title></rect>`)
        .join("");

    const callsBlock = `<details class="lu-adv">
  <summary>Вызовы по времени (UTC) и таблица интервалов</summary>
  <div style="padding-top:10px">
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Число логических вызовов по времени" style="width:100%;height:64px">${callBars}</svg>
    <table class="lu-table"><thead><tr><th>Интервал UTC</th><th class="lu-num">Вызовы</th><th class="lu-num">Попытки</th><th class="lu-num">Вход</th><th class="lu-num">Кэш чт.</th><th class="lu-num">Кэш зап.</th><th class="lu-num">Выход</th></tr></thead><tbody>${r.trend.map((p) => `<tr><td>${esc(new Date(p.at).toISOString().replace(".000Z", "Z"))}</td><td class="lu-num">${p.calls}</td><td class="lu-num">${p.attempts}</td><td class="lu-num">${num(p.inputTokens)}</td><td class="lu-num">${num(p.cacheReadTokens)}</td><td class="lu-num">${num(p.cacheWriteTokens)}</td><td class="lu-num">${num(p.outputTokens)}</td></tr>`).join("")}</tbody></table>
  </div>
</details>`;

    const note = `<div class="lu-note">Только прямые попытки провайдера; удалённые пересылки: ${num(t.remoteCalls)}. Период по началу вызова (UTC). «—» означает отсутствие данных, а не ноль.</div>`;

    return `<section data-llm-usage>${style}<div class="lu-wrap">
  ${header}
  ${advForm}
  ${kpis}
  <div class="lu-three-col">${provPie}${nodePie}${cachePie}</div>
  ${renderStacked("1. Развёртка по времени — по провайдерам", opts.providerTrend)}
  ${renderStacked("2. Развёртка по времени — ноды (local и внешние)", opts.nodeTrend)}
  ${renderStacked("3. Развёртка по времени — кэш vs uncached", cacheSeries)}
  <div class="lu-two-col">
    ${sliceTable("Внешние ноды (Node) — ёмкость от всего", opts.externalClients, "Нет внешних вызовов за период.")}
    ${sliceTable("Чемпионы внутри (Топ-10 агентов) — ёмкость от всего", opts.champions, "Нет локальных агентов за период.")}
  </div>
  ${groupsBlock}
  ${callsBlock}
  ${note}
</div></section>`;
}
