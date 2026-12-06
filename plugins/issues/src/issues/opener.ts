/**
 * Link attributes that open an issue: in the drawer of the view it is shown from, or as an issue tab of its own
 *
 * With `host` (the board or grid address) the link moves that same canvas tab to the host with `open: key`, so the
 * issue slides in as a drawer over the board and the address says which issue is open. Without it, the link goes
 * to `issues.issueView`.
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.host The view the drawer belongs to: its function and params.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** The view the drawer belongs to: its function and params. */
    host?: { fn: string; params: Record<string, unknown> };
}): string {
    const esc = (text: unknown) => ctx.fns.procs.ui.escape({ text });
    const href = opts.host
        ? ctx.fns.rpc.url({ fn: opts.host.fn, params: { ...opts.host.params, open: opts.key } })
        : ctx.fns.rpc.url({ fn: "issues.issueView", params: { key: opts.key } });
    return `href="${esc(href)}" data-canvas-open="${opts.host ? "here" : "tab"}"`;
}
