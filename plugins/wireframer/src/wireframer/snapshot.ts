/**
 * Takes a picture of a design, or of one board of it, as a PNG file — so you can look at what you drew.
 *
 * Use after writing or editing a board to check the result with your own eyes: read the returned path with the read tool. The boards are drawn from their sources as in the tab (same widgets, same design.css), in a background tab of the browser Hyper drives; no Wireframer tab has to be open and the person's view is not touched. Without `board` the picture is the whole design laid out as on the canvas.
 * @param opts.file Workspace-relative design folder or its studio.json.
 * @param opts.board Name of one board; omit for the whole design.
 * @param opts.theme Colours to draw with. @default "light"
 * @param opts.scale Pixels per CSS pixel. @default 1 @minimum 1 @maximum 3
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Workspace-relative design folder or its studio.json. */
        file: string;
        /** Name of one board; omit for the whole design. */
        board?: string;
        /** Colours to draw with. @default "light" */
        theme?: "light" | "dark";
        /** Pixels per CSS pixel. @default 1 @minimum 1 @maximum 3 */
        scale?: number;
    },
): Promise<{ path: string; width: number; height: number; board: string | null; problems: types.wireframer.Design["problems"] }> {
    const ws = await ctx.fns.workspace.get({});
    if (ws.host && ws.host !== "local") throw new Error("Local project required");
    const cdp = (ctx.fns as any).cdp, browser = (ctx.fns as any).browser;
    if (typeof cdp?.send !== "function" || typeof browser?.tabClose !== "function") throw new Error("wireframer.snapshot needs the browser plugin");
    const doc = await ctx.fns.wireframer.document({ project: ws.dir, file: opts.file });
    const only = opts.board ? doc.boards.find(b => b.id === opts.board) : null;
    if (opts.board && !only) throw new Error(`No board "${String(opts.board).slice(0, 60)}" in ${doc.folder}. Boards: ${doc.boards.map(b => b.id).join(", ")}`);
    const theme = opts.theme === "dark" ? "dark" : "light";
    const scale = Math.max(1, Math.min(3, Number(opts.scale) || 1));
    const html = only ? only.html : doc.html;
    const columns = only ? 1 : Math.min(doc.columns, doc.boards.length);
    // The same looks as the tab: the app and widget sheets, the icons the boards name, the page's own styles, the design's.
    const [appCss, iconCss, pageCss, boardCss, roots] = await Promise.all([
        ctx.fns.canvas.frameCss({}),
        ctx.fns.canvas.frameIcons({ text: html }),
        Bun.file(import.meta.dir + "/page.css").text(),
        Bun.file(import.meta.dir + "/board.css").text(),
        Bun.file(import.meta.dir + "/roots.js").text(),
    ]);
    const safe = (css: string) => css.replace(/<\//g, "<\\/");
    const page = `<!doctype html><html lang="${doc.lang}" data-theme="${theme}" style="color-scheme:${theme}"><head><meta charset="utf-8">`
        + `<style>${safe(appCss)}</style>${iconCss ? `<style>${iconCss}</style>` : ""}<style>${safe(pageCss)}</style><style id="wf-board-css">${safe(boardCss)}</style>`
        // An isolated design's sheet is for the roots of its boards only: it is carried in a style element that
        // applies to nothing, and roots.js hands its text to them.
        + `<style id="wf-design-css"${doc.isolate ? ' media="not all"' : ""}>${doc.css}</style>`
        // no pannable view here: the boards are simply laid out, on the colour of the canvas
        + `<style>html,body{height:auto;display:block;margin:0;background:color-mix(in oklab,var(--w-surface-document) 86%,var(--w-ink))}#scene{position:static;display:inline-block;padding:24px}</style>`
        + `</head><body><div id="scene"><div class="wf-sheet" style="--wf-board-width:${doc.boardWidth}px;grid-template-columns:repeat(${columns},minmax(${doc.boardWidth}px,max-content))">${html}</div></div></body></html>`;

    const name = "wireframer-snapshot-" + crypto.randomUUID().slice(0, 8);
    const send = (method: string, params: Record<string, unknown> = {}) => cdp.send({ session: name, method, params, timeoutMs: 15000 });
    try {
        await send("Page.enable");
        await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: scale, mobile: false });
        const tree = await send("Page.getFrameTree");
        await send("Page.setDocumentContent", { frameId: tree.frameTree.frame.id, html: page });
        // the shadow roots of isolated boards, made the same way the tab makes them
        if (html.includes("data-wf-isolate")) {
            const made = await send("Runtime.evaluate", { expression: roots + `;window.wfRoots(document, document.getElementById("wf-design-css").textContent, document.getElementById("wf-board-css").textContent).length`, returnByValue: true });
            if (made?.exceptionDetails) throw new Error("The isolated boards could not be drawn: " + String(made.exceptionDetails.exception?.description ?? made.exceptionDetails.text).slice(0, 200));
        }
        // fonts (the icon font is inlined) and layout have settled when the box stops changing
        const measure = `(async () => { await document.fonts.ready; const r = document.getElementById('scene').getBoundingClientRect(); return JSON.stringify({ w: Math.ceil(r.width), h: Math.ceil(r.height), boards: document.querySelectorAll('.wf-board').length, dpr: devicePixelRatio }); })()`;
        let box = { w: 0, h: 0, boards: 0, dpr: scale };
        for (let i = 0, last = ""; i < 20; i++) {
            const got = String((await send("Runtime.evaluate", { expression: measure, awaitPromise: true, returnByValue: true }))?.result?.value ?? "");
            if (got && got === last) { box = JSON.parse(got); break; }
            last = got;
            await Bun.sleep(60);
        }
        if (!box.w || !box.h || !box.boards) throw new Error("The design did not draw in the browser");
        // A picture has an end: a very long design is cut, and the answer says how tall it really was.
        const height = Math.min(box.h, 12000);
        // A browser whose pages are zoomed (the person's Chrome at 125%) measures the clip in zoomed pixels:
        // without this the picture is cut on the right and at the bottom. The zoom is what is left of
        // devicePixelRatio after the scale asked for here.
        const zoom = box.dpr > 0 ? box.dpr / scale : 1;
        const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: box.w * zoom, height: height * zoom, scale: 1 / zoom } });
        if (!shot?.data) throw new Error("Chrome returned no image");
        const slug = (text: string) => text.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "design";
        const path = await ctx.fns.workspace.tmp({ path: `wireframer/${slug(doc.folder)}${only ? "-" + only.id : ""}-${theme}.png` });
        const bytes = Buffer.from(shot.data, "base64");
        await Bun.write(path, bytes);
        // the size as the file says it (IHDR), in device pixels
        return { path, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), board: only?.id ?? null, problems: only ? doc.problems.filter(p => p.boardId === only.id) : doc.problems };
    } finally {
        await browser.tabClose({ session: name }).catch(() => null);
        // the closed tab's name is one-off: nothing should remember it
        try { browser.sessionForget?.({ session: name }); } catch {}
    }
}
