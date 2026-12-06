/**
 * POST /issues/:key/update — one change made in the issue view: status, priority, due, title, description, labels, assignees,
 * parent, a link added or removed, a sub-issue added, archive or restore.
 * @param opts.req Incoming request with the changed fields.
 * @param opts.params Route params with key.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }): Promise<Response> {
    const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(s => s.trim()).filter(Boolean);
    const str = (v: string | string[] | undefined) => typeof v === "string" ? v.trim() : undefined;
    const key = opts.params.key!;
    return ctx.fns.issues.respond({ req: opts.req, run: async f => {
        const linkTo = str(f.linkTo), unlinkTo = str(f.unlinkTo), subTitle = str(f.subTitle), archive = str(f.archive);
        if (linkTo) {
            const kind = str(f.linkKind) ?? "relates";
            // "blocked by" is "blocks" seen from the other side.
            return kind === "blocked-by"
                ? ctx.fns.issues.link({ from: linkTo.toUpperCase(), to: key, kind: "blocks" })
                : ctx.fns.issues.link({ from: key, to: linkTo.toUpperCase(), kind: kind as "blocks" | "duplicates" | "relates" });
        }
        if (unlinkTo) {
            const [kind, other, dir] = unlinkTo.split(":");
            const [from, to] = dir === "in" ? [other!, key] : [key, other!];
            return ctx.fns.issues.unlink({ from, to, kind: kind as "blocks" | "duplicates" | "relates" });
        }
        if (subTitle) {
            const parent = await ctx.fns.issues.get({ key });
            return ctx.fns.issues.create({ project: parent.projectId, parent: parent.key, title: subTitle });
        }
        if (archive) return ctx.fns.issues.archive({ key, restore: archive === "restore" });
        const parent = str(f.parent);
        return ctx.fns.issues.update({
            key,
            status: str(f.status),
            priority: typeof f.priority === "string" ? Number(f.priority) : undefined,
            due: typeof f.due === "string" ? (f.due || null) : undefined,
            title: str(f.title),
            body: typeof f.body === "string" ? f.body : undefined,
            parent: parent === undefined ? undefined : parent ? parent.toUpperCase() : null,
            addLabels: list(f.addLabels), removeLabels: list(f.removeLabels),
            addAssignees: list(f.addAssignees), removeAssignees: list(f.removeAssignees),
        });
    } });
}
