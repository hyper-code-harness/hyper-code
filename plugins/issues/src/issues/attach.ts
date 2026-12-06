/**
 * Attaches files to an issue: writes them into its folder on disk and notes it in the issue history
 *
 * A name already taken gets a number (`shot (2).png`). Up to 20 files, 50 MB each, per call.
 * @param opts.key Visible issue key such as `HYP-42`.
 * @param opts.files Files to store (browser uploads or `new File([...], name)`).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
    /** Files to store (browser uploads or `new File([...], name)`). */
    files: File[];
}): Promise<string[]> {
    const { mkdir, access } = await import("node:fs/promises");
    const { join, extname, basename } = await import("node:path");
    const files = (opts.files ?? []).filter(f => f instanceof Blob && f.size > 0);
    if (!files.length) return [];
    if (files.length > 20) throw new Error("issues.attach: at most 20 files at once");
    for (const f of files) if (f.size > 50 * 1024 * 1024) throw new Error(`issues.attach: ${f.name} is over 50 MB`);
    const ref = await ctx.fns.issues.find({ key: opts.key });
    const dir = await ctx.fns.issues.attachmentDir({ key: ref.key });
    await mkdir(dir, { recursive: true });
    const exists = (p: string) => access(p).then(() => true, () => false);
    const saved: string[] = [];
    for (const f of files) {
        const clean = basename(String(f.name || "file")).replace(/[\\/\u0000-\u001f]/g, "_").replace(/^\.+/, "").slice(0, 200) || "file";
        const ext = extname(clean), stem = clean.slice(0, clean.length - ext.length);
        let name = clean;
        for (let n = 2; await exists(join(dir, name)) || saved.includes(name); n++) name = `${stem} (${n})${ext}`;
        await Bun.write(join(dir, name), f);
        saved.push(name);
    }
    const actor = await ctx.fns.issues.actor({});
    const batchId = crypto.randomUUID();
    await ctx.fns.issues.record({ issueId: ref.id, batchId, actor, events: saved.map(name => ({ kind: "attachment.add", data: { name } })) });
    await ctx.fns.procs.db.run({ sql: "UPDATE issues.issue SET updated_at = now() WHERE id = ?", params: [ref.id] });
    ctx.fns.procs.events.refresh({ topic: "issues", reason: "attach" });
    return saved;
}
