/**
 * Wraps the widgets of one screen in a selectable Wireframer board.
 *
 * Use as the last line of every board function: it gives the board its `screen.<id>` root, the caption a person clicks to select the whole board, and the page the widgets sit on. The page grows with its content. Nothing here belongs to a particular design: a design's own header, tabs or styles go into `body` and into the `css` of its studio.json.
 * @param opts.id Board id from studio.json.
 * @param opts.number Visible board number, e.g. "04".
 * @param opts.title Visible board title.
 * @param opts.body Trusted widget markup of the board.
 * @param opts.pad Padding and gap between the top-level blocks. @default true
 * @param opts.width Width of this board in px when it differs from the design's (a phone screen: 390).
 * @param opts.isolate Keep the content in a shadow root: the design's stylesheet styles it and nothing outside it, and the widget library's styles do not reach in. For a board drawn with another project's kit. @default false
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id from studio.json. */
        id: string;
        /** Visible board number, e.g. "04". */
        number: string;
        /** Visible board title. */
        title: string;
        /** Trusted widget markup of the board. */
        body: string;
        /** Padding and gap between the top-level blocks. @default true */
        pad?: boolean;
        /** Width of this board in px when it differs from the design's (a phone screen: 390). @minimum 240 @maximum 2400 */
        width?: number;
        /** Keep the content in a shadow root: the design's stylesheet styles it and nothing outside it, and the widget library's styles do not reach in. For a board drawn with another project's kit. @default false */
        isolate?: boolean;
    },
): string {
    const esc = (text: string) => ctx.fns.w.escape({ text });
    const caption = opts.number + " / " + opts.title;
    // The content of an isolated board travels as a template: the page (roots.js) moves it into a shadow root. A
    // browser that parses this markup as a document makes the root by itself (declarative shadow DOM).
    const body = opts.isolate ? `<template shadowrootmode="open">${opts.body}</template>` : opts.body;
    const width = Number.isFinite(opts.width) ? Math.max(240, Math.min(2400, Math.round(opts.width as number))) : 0;
    return `<section class="wf-board"${width ? ` style="width:${width}px" data-wf-width="${width}"` : ""} aria-label="${esc(opts.title)}" data-widget-id="screen.${esc(opts.id)}" data-selection-label="${esc(caption)}"><button class="wf-caption" type="button" title="Select board">${esc(caption)}</button><div class="wf-page"${opts.pad === false ? " data-flush" : ""}${opts.isolate ? " data-wf-isolate" : ""}>${body}</div></section>`;
}
