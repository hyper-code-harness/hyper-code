/**
 * Draws a flowchart as a selectable sheet body for a Diagramer board
 *
 * Use inside a board file of a diagram design (`boards/<id>.ts`, opened with wireframer.open): build nodes and edges with ctx.fns.svg.flowHelpers, then return `d.board({ title, body: await ctx.fns.diagramer.flow({ sheet: d.id, nodes, edges }) })`. Lays out with svg.flowDiagram (ELK, DAG only) and tags every node and edge with a widget id `<sheet>.<nodeId>` / `<sheet>.<from>--<to>`, so the person can click it on the canvas and Ask agent about it. Give nodes explicit `{ id }` when the agent should find their source line by id; otherwise the label is the handle. Returns trusted SVG markup scaled to the board width.
 * @param opts.sheet Board id the sheet is drawn on (`d.id`); prefixes every widget id.
 * @param opts.nodes Flow nodes from svg.flowHelpers or literal `{ id, label, shape? }`; at most 100.
 * @param opts.edges Directed edges `{ from, to, label?, bundle? }`; DAG only, at most 200.
 * @param opts.theme Visual preset. @default ibm-inspired
 * @param opts.direction Main layout direction. @default down
 * @param opts.title Optional heading drawn inside the diagram.
 * @param opts.compact Tighter gaps without smaller text. @default false
 * @param opts.mainPath Ordered node ids kept on one straight axis.
 * @param opts.columns Reserve 3 or 5 equal columns for a down layout with mainPath.
 * @param opts.nodeGap Spacing between nodes in one layer, px. @default 16 @minimum 12 @maximum 200
 * @param opts.layerGap Spacing between layers, px; labels may need more. @default 12 @minimum 12 @maximum 200
 * @param opts.fontSize Largest on-screen text size in px: the drawing grows to fill the board until its 14px text reaches this. @default 24 @minimum 14 @maximum 40
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id the sheet is drawn on (`d.id`); prefixes every widget id. */
        sheet: string;
        /** Flow nodes from svg.flowHelpers or literal `{ id, label, shape? }`; at most 100. */
        nodes: types.svg.FlowNode[];
        /** Directed edges `{ from, to, label?, bundle? }`; DAG only, at most 200. */
        edges: types.svg.FlowEdge[];
        /** Visual preset. @default ibm-inspired */
        theme?: "default" | "d2-inspired" | "ibm-inspired";
        /** Main layout direction. @default down */
        direction?: "right" | "down";
        /** Optional heading drawn inside the diagram. */
        title?: string;
        /** Tighter gaps without smaller text. @default false */
        compact?: boolean;
        /** Ordered node ids kept on one straight axis. */
        mainPath?: string[];
        /** Reserve 3 or 5 equal columns for a down layout with mainPath. */
        columns?: 3 | 5;
        /** Spacing between nodes in one layer, px. @default 16 @minimum 12 @maximum 200 */
        nodeGap?: number;
        /** Spacing between layers, px; labels may need more. @default 12 @minimum 12 @maximum 200 */
        layerGap?: number;
        /** Largest on-screen text size in px: the drawing grows to fill the board until its 14px text reaches this. @default 24 @minimum 14 @maximum 40 */
        fontSize?: number;
    },
): Promise<string> {
    const { sheet, fontSize, ...flow } = opts;
    const r = await ctx.fns.svg.flowDiagram({ ...flow, nodeGap: opts.nodeGap ?? 16, layerGap: opts.layerGap ?? 12, theme: opts.theme ?? "ibm-inspired", direction: opts.direction ?? "down" });
    const labels = new Map<string, string>();
    for (const n of opts.nodes) labels.set(n.id, n.label);
    for (const e of opts.edges) labels.set(e.from + "--" + e.to, e.label ? `${labels.get(e.from) ?? e.from} → ${e.label}` : `${labels.get(e.from) ?? e.from} → ${labels.get(e.to) ?? e.to}`);
    // Drop the decorative accent bar and its empty header band: on a board the caption is the title.
    const svg = opts.title ? r.svg : r.svg.replace(/<rect x="32" y="20" width="28" height="3"[^>]*\/>/, "");
    const maxScale = Math.min(40, Math.max(14, fontSize ?? 24)) / 14;
    return ctx.fns.diagramer.selectable({ sheet, svg, maxScale, labels: Object.fromEntries(labels), attrs: ["data-node-id", "data-edge-id"] });
}
