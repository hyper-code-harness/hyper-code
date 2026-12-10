/**
 * Who created an issue, as a link with face and name, and when: for the header of the issue view and the drawer
 *
 * A person links to the issues assigned to them (grid), an agent to its chat.
 * @param opts.person The author.
 * @param opts.at Creation time (ISO).
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** The author. */
    person: types.issues.Person | null | undefined;
    /** Creation time (ISO). */
    at: string;
}): string {
    const ico = ctx.fns.issues.icons({});
    const p = opts.person;
    if (!p) return `<span class="is-author is-muted">created ${ico.esc(ico.when(opts.at))}</span>`;
    const href = p.kind === "agent"
        ? `href="/agent/${ico.esc(p.ref.slice(6))}" target="_blank" title="Open ${ico.esc(p.name)}'s chat"`
        : p.kind === "user"
            ? `href="${ico.esc(ctx.fns.rpc.url({ fn: "issues.gridView", params: { assignee: p.ref } }))}" data-canvas-open="tab" title="Issues of ${ico.esc(p.name)}"`
            : "";
    const who = `${ico.actor(p)}<b>${ico.esc(p.name)}</b>`;
    // An issue filed by an agent names its person first — the one to talk to — and the agent after "via".
    if (p.kind === "agent" && p.owner) {
        const o = p.owner;
        const ohref = `href="${ico.esc(ctx.fns.rpc.url({ fn: "issues.gridView", params: { assignee: o.ref } }))}" data-canvas-open="tab" title="Issues of ${ico.esc(o.name)}"`;
        const person = `${ico.actor({ ref: o.ref, kind: "user", name: o.name, picture: o.picture })}<b>${ico.esc(o.name)}</b>`;
        return `<span class="is-author"><a class="is-author-link" ${ohref}>${person}</a><span class="is-muted">via</span><a class="is-author-link" ${href}>${ico.esc(p.name)}</a><span class="is-muted">created ${ico.esc(ico.when(opts.at))}</span></span>`;
    }
    return `<span class="is-author">${href ? `<a class="is-author-link" ${href}>${who}</a>` : who}<span class="is-muted">created ${ico.esc(ico.when(opts.at))}</span></span>`;
}
