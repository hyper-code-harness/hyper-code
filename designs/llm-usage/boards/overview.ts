/** Overview: 1) daily by provider, 2) daily by node (local vs external clients) + top-10 internal champions, 3) daily cache vs uncached. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const kpi = `<div class="lu-kpi-grid" data-widget-id="${d.id}.kpis">
  <div class="lu-kpi" data-widget-id="${d.id}.kpi.calls">
    <div class="lu-kpi-label">Вызовы (14д)</div>
    <div class="lu-kpi-val">3 940</div>
    <div class="lu-kpi-sub">2 510 local · 1 430 node</div>
  </div>
  <div class="lu-kpi" data-widget-id="${d.id}.kpi.input">
    <div class="lu-kpi-label">Всего Input</div>
    <div class="lu-kpi-val">68.4M</div>
    <div class="lu-kpi-sub">11.6M uncached · 56.8M cache</div>
  </div>
  <div class="lu-kpi" data-widget-id="${d.id}.kpi.cache">
    <div class="lu-kpi-label">Кэш vs Новые</div>
    <div class="lu-kpi-val">83%</div>
    <div class="lu-kpi-sub">read 56.8M · write 3.4M</div>
  </div>
  <div class="lu-kpi" data-widget-id="${d.id}.kpi.output">
    <div class="lu-kpi-label">Output токены</div>
    <div class="lu-kpi-val">830K</div>
    <div class="lu-kpi-sub">known: 99.1% · ошибок: 14</div>
  </div>
</div>`;

    const pies = `<div class="lu-three-col" data-widget-id="${d.id}.pies">
  <div class="lu-pie-card" data-widget-id="${d.id}.pie.providers">
    <div class="lu-pie-title">1. Доли по провайдерам</div>
    <div class="lu-pie-body">
      <div class="lu-donut" style="background:conic-gradient(#d97706 0 42%, #2f6feb 42% 77%, #1a7f37 77% 96%, #8250df 96% 100%)">
        <div class="lu-donut-hole">68.4M</div>
      </div>
      <div class="lu-pie-legend">
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#d97706"></i>anthropic</span><span class="lu-pie-pct">42%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#2f6feb"></i>google-ultra</span><span class="lu-pie-pct">35%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#1a7f37"></i>codex</span><span class="lu-pie-pct">19%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#8250df"></i>xai</span><span class="lu-pie-pct">4%</span></div>
      </div>
    </div>
  </div>
  <div class="lu-pie-card" data-widget-id="${d.id}.pie.nodes">
    <div class="lu-pie-title">2. Ноды: Local vs внешние</div>
    <div class="lu-pie-body">
      <div class="lu-donut" style="background:conic-gradient(#2f6feb 0 62%, #8250df 62% 83%, #0969da 83% 92%, #bf8700 92% 97%, #8c959f 97% 100%)">
        <div class="lu-donut-hole">62/38</div>
      </div>
      <div class="lu-pie-legend">
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#2f6feb"></i>local</span><span class="lu-pie-pct">62%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#8250df"></i>hyper/anna</span><span class="lu-pie-pct">21%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#0969da"></i>team-ci</span><span class="lu-pie-pct">9%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#bf8700"></i>mac + др.</span><span class="lu-pie-pct">8%</span></div>
      </div>
    </div>
  </div>
  <div class="lu-pie-card" data-widget-id="${d.id}.pie.cache">
    <div class="lu-pie-title">3. Кэш vs Uncached</div>
    <div class="lu-pie-body">
      <div class="lu-donut" style="background:conic-gradient(#1a7f37 0 82%, #2f6feb 82% 94%, #d97706 94% 99%, #cf222e 99% 100%)">
        <div class="lu-donut-hole">83%</div>
      </div>
      <div class="lu-pie-legend">
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#1a7f37"></i>Cache read</span><span class="lu-pie-pct">82%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#2f6feb"></i>Uncached</span><span class="lu-pie-pct">12%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#d97706"></i>Cache write</span><span class="lu-pie-pct">5%</span></div>
        <div class="lu-pie-row"><span class="lu-pie-name"><i class="lu-dot" style="background:#cf222e"></i>Output</span><span class="lu-pie-pct">1%</span></div>
      </div>
    </div>
  </div>
</div>`;

    const days = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14"];
    const stackedChart = (
        widgetId: string,
        title: string,
        series: Array<{ label: string; color: string; data: number[] }>,
    ) => `<div class="lu-chart" data-widget-id="${widgetId}">
  <div class="lu-chart-head">
    <span>${title}</span>
    <span class="lu-legend">
      ${series.map((s) => `<span><i class="lu-dot" style="background:${s.color}"></i>${s.label}</span>`).join("")}
    </span>
  </div>
  <div class="lu-bars">
    ${days
        .map(
            (day, i) => `<div class="lu-bar-col">
      <div class="lu-bar-stack">
        ${series.map((s) => `<div class="lu-seg" style="height:${s.data[i]}%;background:${s.color}"></div>`).join("")}
      </div>
      <span class="lu-bar-lbl">${day}</span>
    </div>`,
        )
        .join("")}
  </div>
</div>`;

    // 1. Развёртка по провайдерам (14д)
    const dailyByProvider = stackedChart(`${d.id}.dailyProviders`, "1. Развёртка по дням — по провайдерам (UTC)", [
        { label: "xai", color: "#8250df", data: [3, 4, 2, 5, 4, 3, 2, 4, 6, 5, 4, 5, 4, 6] },
        { label: "codex", color: "#1a7f37", data: [10, 12, 8, 16, 18, 14, 9, 15, 20, 17, 14, 20, 18, 22] },
        { label: "google-ultra", color: "#2f6feb", data: [14, 18, 11, 22, 26, 20, 12, 21, 30, 26, 22, 28, 25, 32] },
        { label: "anthropic", color: "#d97706", data: [18, 22, 14, 28, 34, 24, 15, 26, 36, 31, 26, 34, 30, 36] },
    ]);

    // 2. Развёртка по нодам: local и конкретные внешние (14д)
    const dailyByNode = stackedChart(`${d.id}.dailyNodes`, "2. Развёртка по дням — ноды (local и внешние)", [
        { label: "mac + др.", color: "#bf8700", data: [4, 5, 3, 6, 7, 5, 3, 6, 8, 6, 5, 8, 6, 8] },
        { label: "team-ci", color: "#0969da", data: [5, 7, 4, 9, 11, 8, 4, 10, 12, 10, 8, 12, 11, 13] },
        { label: "hyper/anna", color: "#8250df", data: [10, 14, 8, 16, 20, 14, 8, 16, 22, 18, 14, 22, 20, 24] },
        { label: "local", color: "#2f6feb", data: [26, 32, 20, 42, 48, 34, 23, 36, 52, 46, 40, 52, 45, 55] },
    ]);

    // 3. Развёртка кэш vs uncached (14д)
    const dailyByCache = stackedChart(`${d.id}.dailyCache`, "3. Развёртка по дням — кэш vs uncached", [
        { label: "output", color: "#cf222e", data: [2, 3, 2, 3, 4, 3, 2, 3, 4, 3, 3, 4, 4, 5] },
        { label: "cache write", color: "#d97706", data: [5, 6, 4, 8, 9, 6, 4, 7, 10, 8, 7, 9, 8, 10] },
        { label: "uncached in", color: "#2f6feb", data: [8, 11, 7, 14, 16, 12, 8, 14, 18, 15, 13, 17, 15, 18] },
        { label: "cache read", color: "#1a7f37", data: [30, 38, 22, 48, 56, 40, 24, 44, 62, 54, 44, 64, 55, 67] },
    ]);

    const externalCard = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "external",
                title: "Внешние ноды — 38% всего (26.2M / 68.4M)",
                rows: [
                    ["ext1", "hyper/anna", "14.2M in · 85% cache · 140K out", "21% всего"],
                    ["ext2", "team-ci-runner", "6.4M in · 74% cache · 88K out", "9% всего"],
                    ["ext3", "niquola-macbook", "3.8M in · 81% cache · 49K out", "5.5% всего"],
                    ["ext4", "crm-worker", "1.4M in · 69% cache · 21K out", "2% всего"],
                    ["ext5", "staging-bot", "420K in · 58% cache · 9K out", "0.6% всего"],
                ],
            },
        ],
    });

    const championsCard = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "champions",
                title: "Чемпионы внутри — Топ-10 (62% всего)",
                rows: [
                    ["c1", "#1 cgtx · Правки промпта", "9.8M in · 89% cache · 112K out", "14.3% всего"],
                    ["c2", "#2 cfo1 · FHIR IG студия", "7.4M in · 84% cache · 94K out", "10.8% всего"],
                    ["c3", "#3 ab12 · Телеметрия", "5.9M in · 79% cache · 71K out", "8.6% всего"],
                    ["c4", "#4 k902 · CRM синк", "4.6M in · 82% cache · 53K out", "6.7% всего"],
                    ["c5", "#5 m311 · Тест-раннер", "3.8M in · 76% cache · 44K out", "5.6% всего"],
                    ["c6", "#6 p77a · Календарь", "2.9M in · 88% cache · 31K out", "4.2% всего"],
                    ["c7", "#7 d409 · Доки/поиск", "2.4M in · 80% cache · 28K out", "3.5% всего"],
                    ["c8", "#8 r120 · Wireframer", "2.1M in · 85% cache · 24K out", "3.1% всего"],
                    ["c9", "#9 t881 · Деплой", "1.8M in · 72% cache · 19K out", "2.6% всего"],
                    ["c10", "#10 z004 · Прочее", "1.5M in · 67% cache · 16K out", "2.2% всего"],
                ],
            },
        ],
    });

    const providersCapacityCard = await ctx.fns.wireframer.cards({
        board: d.id,
        items: [
            {
                id: "providersCap",
                title: "Провайдеры: доля от общего объёма и ёмкость пула",
                rows: [
                    ["pc1", "anthropic-oauth (hs 56%, work 96%)", "28.4M in · 86% cache · 9×429", "42% всего"],
                    ["pc2", "google-ultra (niquola@gmail.com)", "24.1M in · 88% cache · 0×429", "35% всего"],
                    ["pc3", "codex (default 5%, persona 5%)", "13.2M in · 75% cache · 3×429", "19% всего"],
                    ["pc4", "xai (SuperGrok)", "2.7M in · 62% cache · 2×429", "4% всего"],
                ],
            },
        ],
    });

    return d.parts.frame({
        title: "LLM Usage — Обзор",
        body: kpi + pies + dailyByProvider + dailyByNode + dailyByCache + `<div class="lu-two-col">${externalCard}${championsCard}</div>` + providersCapacityCard,
    });
}
