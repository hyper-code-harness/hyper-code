/**
 * Stores one file in the instance's blob folder, under the chat it belongs to, with a name a person can read
 *
 * Use for any file a chat, an agent or a plugin keeps. The file goes to
 * `<Hyper home>/blobs/<agent id>-<chat title>/<date>-<time>-<name>-<8 hex of sha256>.<ext>`; the caller keeps the key
 * and the hash. One folder per agent: it is named at the first file and keeps that name when the chat is renamed, so
 * a stored key never goes stale. A file is never replaced: if the name is taken by other bytes, the new file gets the
 * whole hash in its name. There is deliberately no function that deletes blobs.
 * @param opts.bytes File content.
 * @param opts.name Original file name; its extension is kept unless ext is given. @default file
 * @param opts.ext Extension without the dot when the content says more than the name (a PNG called photo.jpg).
 * @param opts.agentId Agent the file belongs to; without it the file goes to the folder `shared`.
 * @param opts.now Time of storing in epoch milliseconds, for tests.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** File content. */
        bytes: Uint8Array;
        /** Original file name; its extension is kept unless ext is given. @default file */
        name?: string;
        /** Extension without the dot when the content says more than the name (a PNG called photo.jpg). */
        ext?: string;
        /** Agent the file belongs to; without it the file goes to the folder `shared`. */
        agentId?: string;
        /** Time of storing in epoch milliseconds, for tests. */
        now?: number;
    },
): Promise<{ hash: string; key: string; path: string; size: number }> {
    const { chmod, link, mkdir, readdir, unlink } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { createHash } = await import("node:crypto");
    const root = join(await ctx.fns.memory.home({}), "blobs");
    const [, stem = "", tail = ""] = /^(.*?)(?:\.([A-Za-z0-9]{1,10}))?$/s.exec(String(opts.name ?? "")) ?? [];
    const wanted = String(opts.ext ?? tail).toLowerCase();
    const ext = /^[a-z0-9]{1,10}$/.test(wanted) ? wanted : "bin";
    const hash = createHash("sha256").update(opts.bytes).digest("hex");
    const at = new Date(opts.now ?? Date.now());
    const two = (n: number) => String(n).padStart(2, "0");
    const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`;
    const folder = await agentFolder();
    const size = opts.bytes.byteLength;
    const base = `${folder}/${stamp}-${slug(stem) || "file"}`;
    await mkdir(join(root, folder), { recursive: true, mode: 0o700 });
    const temp = join(root, folder, `.${crypto.randomUUID()}.tmp`);
    try {
        await Bun.write(temp, opts.bytes);
        await chmod(temp, 0o600);
        // Written beside and linked: the final name appears with the whole file or not at all, and link never replaces.
        for (const key of [`${base}-${hash.slice(0, 8)}.${ext}`, `${base}-${hash}.${ext}`]) {
            const path = join(root, key);
            try { await link(temp, path); return { hash, key, path, size }; }
            catch (error: any) { if (error?.code !== "EEXIST") throw error; }
            const taken = createHash("sha256").update(new Uint8Array(await Bun.file(path).arrayBuffer())).digest("hex");
            if (taken === hash) return { hash, key, path, size };
        }
        throw new Error("blobs.put: the stored file with this hash is damaged");
    } finally {
        await unlink(temp).catch(() => {});
    }

    async function agentFolder(): Promise<string> {
        const id = slug(String(opts.agentId ?? ""));
        if (!id) return "shared";
        // Agent ids hold no dash, so `<id>-` belongs to exactly one agent.
        const known = (await readdir(root).catch(() => [] as string[])).filter(name => name === id || name.startsWith(id + "-")).sort()[0];
        if (known) return known;
        const rows = await ctx.fns.procs.db.select({ sql: "SELECT title FROM agents WHERE id = ?", params: [String(opts.agentId)] }) as any[];
        const title = slug(String(rows[0]?.title ?? ""));
        return title && title !== id ? `${id}-${title}` : id;
    }
}

// Letters of any alphabet and digits; everything else, path separators and dots included, becomes one dash.
function slug(text: string): string {
    return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
}
