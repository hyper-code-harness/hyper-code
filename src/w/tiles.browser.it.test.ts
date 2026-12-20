// Real headless Chrome verification for w.tiles grid rendering:
// ensures unfilled grid cells (e.g. Home with 2 tall tiles or Plugins with 1 wide + 2 M tiles)
// render as the document surface rather than a solid --w-border block, while preserving 1px hairlines
// between real tiles across light and dark themes.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const CSS = readFileSync(new URL("./$style_w.css", import.meta.url), "utf8");

type Rect = { x: number; y: number; width: number; height: number; left: number; right: number; top: number; bottom: number };

const buildPage = (theme: "light" | "dark", gridHtml: string) => `<!doctype html>
<html data-theme="${theme}">
<head>
<meta charset="utf-8">
<style>body { margin: 0; font-family: system-ui, -apple-system, sans-serif; } ${CSS}</style>
</head>
<body>
<div class="w-palette" style="position:fixed;inset:0">
  <div class="w-palette-box">
    <div class="w-palette-head"><div class="w-search" data-variant="bar"><input placeholder="Search…"></div></div>
    <div class="w-palette-body">
      <nav class="w-tabs" data-variant="underline">
        <button class="w-tab" data-active>Home</button>
        <button class="w-tab">Plugins</button>
      </nav>
      ${gridHtml}
    </div>
    <div class="w-palette-foot"><span class="w-palette-hint">Shortcuts</span></div>
  </div>
</div>
</body>
</html>`;

async function inspectGrid(opts: { theme: "light" | "dark"; width: number; height: number; gridHtml: string; probes: Array<{ name: string; x: (g: Rect, tiles: Rect[]) => number; y: (g: Rect, tiles: Rect[]) => number }> }) {
    const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    ws.onmessage = event => {
        const message = JSON.parse(String(event.data)) as { id?: number; error?: unknown; result?: unknown };
        const req = message.id ? pending.get(message.id) : undefined;
        if (!req || !message.id) return;
        pending.delete(message.id);
        if (message.error) req.reject(new Error(JSON.stringify(message.error)));
        else req.resolve(message.result);
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((resolve, reject) => {
        const rid = ++id;
        pending.set(rid, { resolve: resolve as (v: unknown) => void, reject });
        ws.send(JSON.stringify({ id: rid, method, params }));
    });
    const evaluate = async <T>(expression: string): Promise<T> => {
        const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }) as { exceptionDetails?: unknown; result?: { value: T } };
        if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
        return res.result!.value;
    };
    try {
        await send("Page.enable");
        await send("Emulation.setDeviceMetricsOverride", { width: opts.width, height: opts.height, deviceScaleFactor: 1, mobile: false });
        await send("Page.setDocumentContent", { frameId: target.id, html: buildPage(opts.theme, opts.gridHtml) });
        const layout = await evaluate<{ gridBg: string; tileBg: string; tileShadow: string; grid: Rect; tiles: Rect[] }>(`(() => {
            const g = document.querySelector(".w-tiles");
            const tiles = [...document.querySelectorAll(".w-tile")];
            const gs = getComputedStyle(g);
            const ts = getComputedStyle(tiles[0]);
            return {
                gridBg: gs.backgroundColor,
                tileBg: ts.backgroundColor,
                tileShadow: ts.boxShadow,
                grid: g.getBoundingClientRect().toJSON(),
                tiles: tiles.map(t => t.getBoundingClientRect().toJSON()),
            };
        })()`);
        const shot = await send("Page.captureScreenshot", { format: "png" }) as { data: string };
        const points = opts.probes.map(p => ({
            name: p.name,
            x: Math.round(p.x(layout.grid, layout.tiles)),
            y: Math.round(p.y(layout.grid, layout.tiles)),
        }));
        const pixels = await evaluate<Record<string, [number, number, number]>>(`(async () => {
            const img = new Image();
            img.src = "data:image/png;base64," + ${JSON.stringify(shot.data)};
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            const out = {};
            for (const p of ${JSON.stringify(points)}) {
                const d = ctx.getImageData(p.x, p.y, 1, 1).data;
                out[p.name] = [d[0], d[1], d[2]];
            }
            return out;
        })()`);
        return { layout, pixels };
    } finally {
        ws.close();
        await fetch(`${CDP}/json/close/${target.id}`);
    }
}

const LIGHT_DOC: [number, number, number] = [255, 255, 255];
const LIGHT_BORDER: [number, number, number] = [216, 221, 227];
const DARK_DOC: [number, number, number] = [31, 36, 48];
const DARK_BORDER: [number, number, number] = [54, 62, 76];

describe.skipIf(!CDP)("w-tiles layout in headless Chrome", () => {
    const homeGrid = `<div class="w-tiles" data-nav-tab-body="home">
        <section class="w-tile" data-size="tall"><div class="w-tile-head"><span class="w-tile-title">Chats</span></div><div style="height:80px"></div></section>
        <section class="w-tile" data-size="tall"><div class="w-tile-head"><span class="w-tile-title">Projects</span></div><div style="height:80px"></div></section>
    </div>`;

    const pluginsGrid = `<div class="w-tiles" data-nav-tab-body="plugins">
        <section class="w-tile" data-size="wide"><div class="w-tile-head"><span class="w-tile-title">Plugin pages</span></div><div style="height:100px"></div></section>
        <section class="w-tile" data-size="M"><div class="w-tile-head"><span class="w-tile-title">Today</span></div><div style="height:50px"></div></section>
        <section class="w-tile" data-size="M"><div class="w-tile-head"><span class="w-tile-title">Inbox</span></div><div style="height:50px"></div></section>
    </div>`;

    const mixedGrid = `<div class="w-tiles" data-nav-tab-body="custom">
        <section class="w-tile" data-size="L"><div class="w-tile-head"><span class="w-tile-title">Col 1 L</span></div><div style="height:140px"></div></section>
        <section class="w-tile" data-size="M"><div class="w-tile-head"><span class="w-tile-title">Row 1 Col 2</span></div><div style="height:60px"></div></section>
        <section class="w-tile" data-size="M"><div class="w-tile-head"><span class="w-tile-title">Row 1 Col 3</span></div><div style="height:60px"></div></section>
        <section class="w-tile" data-size="M"><div class="w-tile-head"><span class="w-tile-title">Row 2 Col 2</span></div><div style="height:60px"></div></section>
    </div>`;

    for (const [theme, docRgb, borderRgb] of [["light", LIGHT_DOC, LIGHT_BORDER], ["dark", DARK_DOC, DARK_BORDER]] as const) {
        test(`Home tab (2 tall tiles in 3-col grid, ${theme}): empty 3rd column is document surface, 1px divider preserved`, async () => {
            const { layout, pixels } = await inspectGrid({
                theme, width: 1200, height: 600, gridHtml: homeGrid,
                probes: [
                    // Center of unfilled 3rd column (right of 2nd tile)
                    { name: "emptyCol3", x: (g, t) => (t[1]!.right + g.right) / 2, y: (_g, t) => (t[0]!.top + t[0]!.bottom) / 2 },
                    // 1px vertical divider between tile 0 and tile 1
                    { name: "divider12", x: (_g, t) => Math.floor((t[0]!.right + t[1]!.left) / 2), y: (_g, t) => (t[0]!.top + t[0]!.bottom) / 2 },
                    // 1px bottom hairline under tile 0
                    { name: "bottomRule", x: (_g, t) => (t[0]!.left + t[0]!.right) / 2, y: (_g, t) => Math.floor(t[0]!.bottom) },
                ],
            });
            expect(layout.gridBg).toBe(layout.tileBg);
            expect(pixels.emptyCol3).toEqual(docRgb);
            expect(pixels.divider12).toEqual(borderRgb);
            expect(pixels.bottomRule).toEqual(borderRgb);
        });

        test(`Plugins tab (wide + 2 M tiles in 3-col grid, ${theme}): empty 3rd column is document surface, row & col dividers preserved`, async () => {
            const { pixels } = await inspectGrid({
                theme, width: 1200, height: 600, gridHtml: pluginsGrid,
                probes: [
                    // Center of unfilled 3rd column on row 2
                    { name: "emptyCol3Row2", x: (g, t) => (t[2]!.right + g.right) / 2, y: (_g, t) => (t[1]!.top + t[1]!.bottom) / 2 },
                    // 1px horizontal divider below wide tile across col 3 too
                    { name: "wideBottomCol3", x: (g, t) => (t[2]!.right + g.right) / 2, y: (_g, t) => Math.floor(t[0]!.bottom) },
                    // 1px vertical divider between Today and Inbox
                    { name: "dividerTodayInbox", x: (_g, t) => Math.floor((t[1]!.right + t[2]!.left) / 2), y: (_g, t) => (t[1]!.top + t[1]!.bottom) / 2 },
                ],
            });
            expect(pixels.emptyCol3Row2).toEqual(docRgb);
            expect(pixels.wideBottomCol3).toEqual(borderRgb);
            expect(pixels.dividerTodayInbox).toEqual(borderRgb);
        });
    }

    test("Mixed L + M spanning grid: unfilled row-2 col-3 cell is document surface", async () => {
        const { pixels } = await inspectGrid({
            theme: "light", width: 1200, height: 600, gridHtml: mixedGrid,
            probes: [
                { name: "emptyCell", x: (_g, t) => (t[2]!.left + t[2]!.right) / 2, y: (_g, t) => (t[3]!.top + t[3]!.bottom) / 2 },
                { name: "dividerCol12", x: (_g, t) => Math.floor((t[0]!.right + t[3]!.left) / 2), y: (_g, t) => (t[3]!.top + t[3]!.bottom) / 2 },
            ],
        });
        expect(pixels.emptyCell).toEqual(LIGHT_DOC);
        expect(pixels.dividerCol12).toEqual(LIGHT_BORDER);
    });

    test("Narrow viewport (< 64rem): stacks in 1 column with 1px horizontal divider and no outer border", async () => {
        const { layout, pixels } = await inspectGrid({
            theme: "light", width: 600, height: 600, gridHtml: homeGrid,
            probes: [
                { name: "dividerRow12", x: (_g, t) => (t[0]!.left + t[0]!.right) / 2, y: (_g, t) => Math.floor(t[0]!.bottom) },
            ],
        });
        expect(Math.round(layout.tiles[0]!.width)).toBe(Math.round(layout.grid.width));
        expect(layout.tiles[1]!.top).toBeGreaterThan(layout.tiles[0]!.bottom);
        expect(pixels.dividerRow12).toEqual(LIGHT_BORDER);
    });
});
