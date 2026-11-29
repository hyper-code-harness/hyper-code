/**
 * Makes the parts of a diagram SVG selectable on a Diagramer board
 *
 * Use when a board draws its own SVG (hand-written or from another renderer) and the person should be able to click its parts: every element carrying one of `attrs` gets a design-wide widget id `<sheet>.<value>` and a selection label, and the SVG is wrapped to fit the board width with hover/selection styling. diagramer.flow and diagramer.scenario already call it. Elements that already carry `data-widget-id` keep it verbatim (no sheet prefix) and only gain a selection label, so markup from the w.* kit or with explicit widget ids stays compatible with Wireframer. Values that are not valid widget ids are sanitized (characters outside letters, digits, `.`, `_`, `-` become `_`). Returns trusted markup; the SVG itself is not re-sanitized.
 * @param opts.sheet Board id (`d.id`) that prefixes every widget id.
 * @param opts.svg Trusted SVG markup produced by a renderer.
 * @param opts.attrs Attribute names whose value names a selectable part, e.g. `data-node-id`.
 * @param opts.labels Human labels by raw attribute value, shown on selection and in Ask agent.
 * @param opts.maxScale How far the SVG may grow past its natural size to fill the board. @default 1 @minimum 1 @maximum 4
 */
export default function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Board id (`d.id`) that prefixes every widget id. */
        sheet: string;
        /** Trusted SVG markup produced by a renderer. */
        svg: string;
        /** Attribute names whose value names a selectable part, e.g. `data-node-id`. */
        attrs: string[];
        /** Human labels by raw attribute value, shown on selection and in Ask agent. */
        labels?: Record<string, string>;
        /** How far the SVG may grow past its natural size to fill the board. @default 1 @minimum 1 @maximum 4 */
        maxScale?: number;
    },
): string {
    if (!/^[a-z][a-zA-Z0-9]{0,59}$/.test(opts.sheet)) throw new Error("sheet must be the board id (d.id)");
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const names = opts.attrs.filter(a => /^data-[a-z-]+$/.test(a));
    if (!names.length) throw new Error("attrs must name data-* attributes");
    const pattern = new RegExp(`\\s(${names.join("|")})="([^"]*)"`, "g");
    // Elements that already carry data-widget-id (w.* kit markup, hand-written SVG, widgetId) keep it as is; they only get a label when they lack one.
    const marked = opts.svg.replace(/<[a-zA-Z][^>]*\sdata-widget-id="([^"]*)"[^>]*>/g, (tag, value: string) =>
        /\sdata-selection-label=/.test(tag) ? tag : tag.replace(/\sdata-widget-id="[^"]*"/, m => `${m} data-selection-label="${esc((opts.labels?.[unesc(value)] ?? unesc(value)).slice(0, 120))}"`));
    const svg = marked.replace(/<[a-zA-Z][^>]*>/g, tag => /\sdata-widget-id=/.test(tag) ? tag : tag.replace(pattern, (whole, _name: string, value: string) => {
        const raw = unesc(value);
        const id = (opts.sheet + "." + raw.replace(/[^A-Za-z0-9._-]/g, "_")).slice(0, 160);
        const label = opts.labels?.[raw] ?? raw;
        return `${whole} data-widget-id="${esc(id)}" data-selection-label="${esc(label.slice(0, 120))}"`;
    }));
    const style = `<style>.dg-sheet{display:block;overflow:auto}.dg-sheet>svg{display:block;max-width:100%;height:auto;margin:0 auto}`
        + `.dg-sheet [data-widget-id]{cursor:pointer}.dg-sheet [data-hovered]>*{filter:drop-shadow(0 0 2px var(--w-focus,#0f62fe))}`
        + `.dg-sheet [data-picked]>*,.dg-sheet [data-picked-also]>*{filter:drop-shadow(0 0 3px var(--w-focus,#0f62fe)) drop-shadow(0 0 1px var(--w-focus,#0f62fe))}`
        + `.dg-sheet [data-hovered],.dg-sheet [data-picked],.dg-sheet [data-picked-also]{outline:none!important}</style>`;
    // The root keeps its viewBox but loses its fixed size: it scales down to the board, and up at most maxScale times its own width.
    const natural = /<svg\b[^>]*?\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1];
    const fluid = svg.replace(/<svg\b[^>]*>/, root => root.replace(/\s(width|height)="[^"]*"/g, "").replace("<svg", `<svg style="width:100%;max-width:${natural ? Math.round(Number(natural) * Math.min(4, Math.max(1, opts.maxScale ?? 1))) + "px" : "100%"};height:auto"`));
    return `<div class="dg-sheet">${style}${fluid}</div>`;
}
