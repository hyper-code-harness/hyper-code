// wireframer.snapshot in the suite's headless Chrome (skipped without Chrome): a PNG of a design or of one
// board, drawn in a background tab that is closed afterwards.
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testChrome } from "../../../../test/chrome/headless";
import { designFixture } from "../../test/fixture";

const CDP = (await testChrome()) ?? "";
const made: string[] = [];
const cleanups: Array<() => void> = [];
afterAll(() => { for (const fn of cleanups) fn(); for (const path of made) rmSync(path, { force: true }); });

test.skipIf(!CDP)("a picture of the whole design and of one board; the tab it was drawn in is closed", async () => {
    const f = await designFixture({ boards: ["list", "phone", "broken"] });
    cleanups.push(f.cleanup);
    f.ctx.env.CDP_BROWSER_URL = CDP; // the shared test Chrome; a test ctx gets none by itself
    // The suite's Chrome is shared: other test files open and close tabs of their own while this one runs, so the
    // number of tabs says nothing. The tabs the snapshots drew in are followed by their ids instead.
    const open = async () => ((await (await fetch(`${CDP}/json/list`)).json()) as any[]).map(t => String(t.id));
    const drawnIn: string[] = [];
    const close = f.ctx.state.registry.browser.tabClose;
    f.ctx.state.registry.browser.tabClose = async (c: any, s: any, o: any) => {
        const target = c.state.cdp?.sessions?.get(o?.session)?.targetId;
        if (String(o?.session).startsWith("wireframer-snapshot-") && target) drawnIn.push(String(target));
        return close(c, s, o);
    };
    const all = await f.as.fns.wireframer.snapshot({ file: f.file });
    made.push(all.path);
    expect(all.board).toBeNull();
    expect(all.problems).toEqual([{ boardId: "broken", kind: "render", message: "boom in <board>" }]);
    const png = readFileSync(all.path);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    // three columns of 740 px with their gaps and the margin around
    expect(all.width).toBeGreaterThan(3 * 740);
    expect(all.width).toBeLessThan(3 * 740 + 200);
    expect(all.height).toBeGreaterThan(300);

    // One board: only as wide as it is — the phone screen is 390 px in a 740 px column.
    const one = await f.as.fns.wireframer.snapshot({ file: f.file, board: "phone", theme: "dark", scale: 2 });
    made.push(one.path);
    expect(one).toMatchObject({ board: "phone", problems: [] });
    expect(one.path).toMatch(/wireframer\/designs-people-phone-dark\.png$/);
    expect(one.width).toBe(2 * (740 + 48));
    expect(existsSync(one.path)).toBe(true);
    // the two pictures differ, and neither is an empty sheet
    expect(readFileSync(one.path).length).toBeGreaterThan(3000);
    expect(png.length).toBeGreaterThan(8000);

    await expect(f.as.fns.wireframer.snapshot({ file: f.file, board: "nope" })).rejects.toThrow('No board "nope" in designs/people. Boards: list, phone, broken');
    // each picture had a tab of its own, the refused call had none, and none of them is left open in the browser
    expect(drawnIn.length).toBe(2);
    expect(new Set(drawnIn).size).toBe(2);
    let left = await open();
    for (let i = 0; i < 40 && drawnIn.some(id => left.includes(id)); i++) { await Bun.sleep(50); left = await open(); }
    expect(drawnIn.filter(id => left.includes(id))).toEqual([]);
    expect([...(f.ctx.state.cdp?.sessions?.keys() ?? [])].filter((name: string) => name.startsWith("wireframer-snapshot-"))).toEqual([]);
}, 60_000);

test.skipIf(!CDP)("a picture of an isolated design: the stylesheet is in the boards' shadow roots there too", async () => {
    // `:host …` matches nothing in a document: the card is this tall only if the sheet reached the board's root.
    const f = await designFixture({ boards: ["list"], css: ':host [data-widget-id="list.card"] { display: block; min-height: 1500px; }' });
    cleanups.push(f.cleanup);
    f.ctx.env.CDP_BROWSER_URL = CDP; // the shared test Chrome; a test ctx gets none by itself
    const plain = await f.as.fns.wireframer.snapshot({ file: f.file });
    made.push(plain.path);
    expect(plain.height).toBeLessThan(1000);
    writeFileSync(join(f.folder, "studio.json"), JSON.stringify({ version: 2, title: "People", boards: ["list"], isolate: true }));
    const isolated = await f.as.fns.wireframer.snapshot({ file: f.file });
    made.push(isolated.path);
    expect(isolated.problems).toEqual([]);
    expect(isolated.height).toBeGreaterThan(1500);
    expect(isolated.width).toBe(plain.width);
}, 60_000);
