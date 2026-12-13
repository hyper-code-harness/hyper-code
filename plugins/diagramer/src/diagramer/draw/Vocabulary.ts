/** Drawing vocabulary from diagramer.draw.helpers: cards, frames, groups and arrows in one consistent style, plus `done`, which lays out, routes, checks and renders the sheet. All sizes are grid steps (1 step = 8 px). */
export type Vocabulary = {
    /** A named thing: outlined card with black text in its tone, label plus optional grey note. `w` is the minimum width. */
    card(label: string, note?: string, o?: { tone?: types.diagramer.draw.Piece["tone"]; w?: number; id?: string }): types.diagramer.draw.Piece;
    /** Storage: an outlined cylinder (a volume, a database, etcd). */
    store(label: string, note?: string, o?: { tone?: types.diagramer.draw.Piece["tone"]; w?: number; id?: string }): types.diagramer.draw.Piece;
    /** Short caption (a step, a remark); grey unless `ink: true`. `width` wraps it. */
    text(text: string, o?: { width?: number; bold?: boolean; ink?: boolean; id?: string }): types.diagramer.draw.Piece;
    /** Outer level: a pale borderless area with its title above it (Internet, Worker nodes, Control plane). */
    frame(title: string, body: types.diagramer.draw.Piece, o?: { tone?: types.diagramer.draw.Piece["tone"]; w?: number; id?: string }): types.diagramer.draw.Piece;
    /** Inner level: an outlined group of cards, top to bottom or with `row: true` left to right (a node, a replica, a pod). */
    group(title: string, items: types.diagramer.draw.Piece[], o?: { tone?: types.diagramer.draw.Piece["tone"]; id?: string; row?: boolean }): types.diagramer.draw.Piece;
    /** Left to right; `gap` is a number of steps or the label of the arrow that crosses it. */
    row(items: types.diagramer.draw.Piece[], gap?: number | string, align?: "start" | "center" | "end"): types.diagramer.draw.Piece;
    /** Top to bottom; `gap` as in row. */
    col(items: types.diagramer.draw.Piece[], gap?: number | string, align?: "start" | "center" | "end"): types.diagramer.draw.Piece;
    /** Empty space. */
    space(w: number, h?: number): types.diagramer.draw.Piece;
    /** Parent centred over a row of children; draw the arrows with fan. */
    tree(parent: types.diagramer.draw.Piece, children: types.diagramer.draw.Piece[], o?: { gap?: number; drop?: number }): types.diagramer.draw.Piece;
    /** Arrow between two pieces, routed after layout. `straight` keeps it one straight line at the middle of the narrower piece (a wide frame into a card inside another frame). */
    arrow(from: types.diagramer.draw.Piece, to: types.diagramer.draw.Piece, o?: { label?: string; both?: boolean; dashed?: boolean; straight?: boolean; id?: string }): void;
    /** One-to-many arrow: trunk, bus, a drop into each target. */
    fan(from: types.diagramer.draw.Piece, to: types.diagramer.draw.Piece[], o?: { label?: string; dashed?: boolean; id?: string }): void;
    /** Lays out `root`, routes every arrow and fan declared so far, renders the sheet and appends the self-check problems in red (empty when clean). */
    done(root: types.diagramer.draw.Piece, o?: { hints?: (h: { under: (piece: types.diagramer.draw.Piece, anchor: types.diagramer.draw.Piece) => types.diagramer.draw.Hint; align: (axis: "x" | "y", pieces: types.diagramer.draw.Piece[]) => types.diagramer.draw.Hint }) => types.diagramer.draw.Hint[]; maxWidth?: number }): { html: string; problems: string[] };
};
