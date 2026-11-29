/** What a board or part function of a design is given as its second argument: where it is drawn and what the design shares. The first argument is a ctx for drawing only: of `ctx.fns` it has the widget library (`w.*`), `markdown.*`, `wireframer.cards` and the diagram library (`diagramer.flow/scenario/selectable/sketch.*`, `diagrams.*`, `svg.flowHelpers`); `ctx.state` is empty and there is no database. */
export type Scope = {
    /** Name of the board being drawn (its file is boards/<id>.ts). */
    id: string;
    /** Its place in studio.json as shown in captions: "01", "02", … */
    number: string;
    /** Title of the design (studio.json). */
    title: string;
    /** Project-relative folder of the design. */
    folder: string;
    /** Wraps the board's markup in its frame with the caption `<number> / <title>` and the root id `screen.<id>`. `width` (px) gives this board a width of its own — a phone screen beside desktop ones. `isolate` keeps the content in a shadow root (default: what studio.json says in `isolate`). */
    board: (opts: { title: string; body: string; pad?: boolean; width?: number; isolate?: boolean }) => string;
    /** The design's shared functions, parts/<name>.ts: `d.parts.frame({ … })` calls it with this scope. */
    parts: Record<string, (opts?: Record<string, any>) => any>;
};
