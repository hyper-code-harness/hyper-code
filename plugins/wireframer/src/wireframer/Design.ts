/** A design folder as Wireframer shows it: the manifest, the rendered boards and what went wrong. */
export type Design = {
    /** Title from studio.json. */
    title: string;
    /** Project-relative folder of the design. */
    folder: string;
    /** Digest of what the drawing is made of — the design's sources (manifest, boards, parts, design.css) and the widget library: it changes when any of them does. */
    digest: string;
    /** Identity of this very drawing: the digest together with what came out (boards' markup, CSS, problems). Two drawings of the same sources differ when a function a board calls was registered or replaced in between. A tab shows the current drawing when it fetched this one. */
    picture: string;
    /** All boards rendered one after another; a board that failed is an error card in its place. */
    html: string;
    /** CSS of the design, already safe to inline: the stylesheets studio.json names in `styles`, then design.css. */
    css: string;
    /** The design is isolated (studio.json `"isolate": true`): its CSS is given to the shadow roots of its boards and not to the page, and a board is isolated unless it says `isolate: false`. */
    isolate: boolean;
    /** Widget kits studio.json names in `kits`: the namespace a board calls them by (`ctx.fns.<name>.<fn>`), the folder they were read from and how many function files it has. */
    kits: Array<{ name: string; dir: string; functions: number }>;
    /** Stylesheets studio.json names in `styles`, in order. A file: its absolute path and size. A build command: `build` is its argv, `path` the folder it ran in, `watch` the absolute folders of its style sources, `bytes` what it printed, `ms` how long it took (0 with `cached`), `error` why it failed. */
    styles: Array<{ path: string; bytes: number; build?: string[]; watch?: string[]; ms?: number; cached?: boolean; error?: string }>;
    /** Width of one board in px. */
    boardWidth: number;
    /** Boards per row on the canvas. */
    columns: number;
    /** Lang of the page, e.g. `ru`. */
    lang: string;
    /** The boards in manifest order. */
    boards: Array<{
        id: string;
        /** Project-relative source a message about this board points at: boards/<id>.ts, or the manifest when that path left the design folder. */
        file: string;
        caption: string;
        /** Number of widgets drawn (0 for a failed board). */
        widgets: number;
        error?: string;
        /** The distinct widget ids of this board, in order; a failed board has only its root. Not sent to the page. */
        ids: string[];
        /** Where each id is written in the sources, when it could be found: a project-relative file (the board's, or a part's) and a line. */
        where: Record<string, { file: string; line: number }>;
        /** This board's own markup (the same text that is part of `html`). Not sent to the page. */
        html: string;
    }>;
    /** Sources for the Code view: the manifest first, then parts, boards and design.css. `id` is the board name, "" for a file that is not a board. */
    files: Array<{ id: string; path: string; source: string }>;
    /** Problems found while rendering: a failed board, a duplicate id, a board without its root, an id that cannot be selected; `design` with boardId "" for the folder itself (parts, design.css). */
    problems: Array<{ boardId: string; kind: "render" | "duplicate" | "root" | "id" | "design"; message: string }>;
};
