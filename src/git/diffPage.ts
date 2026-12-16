type DiffFileEntry = types.git.DiffPageModel["files"][number];
type DiffLine = DiffFileEntry["lines"][number];

/**
 * Shows git changes (working tree or a specific commit/range, optionally
 * filtered to specific files) as an accordion of highlighted diffs on the canvas.
 * @view
 * @param opts.dir Repository directory; defaults to the agent workspace.
 * @param opts.host SSH host alias, or "local"; omitted means the agent workspace.
 * @param opts.files Only show diffs for these repository-relative paths.
 * @param opts.file Convenience alias for a single repository-relative path.
 * @param opts.ref Git revision or range (e.g. "HEAD~1..HEAD", "main"); when omitted shows uncommitted changes.
 * @param opts.scope Which uncommitted changes to include when `ref` is omitted. @default "all"
 * @param opts.wrap Wrap long code lines by default. @default true
 * @param opts.expandAll Expand all file sections by default (automatically true when filtering to specific files). @default false
 * @param opts.title Optional header title; defaults to "Git Diff".
 * @param opts.comments Ephemeral inline review comments attached to specific file/line pairs.
 * @param opts.viewed Paths marked as viewed by default (collapsed and dimmed).
 * @param opts.agentId Target agent id for line comments; defaults to the current session agent.
 * @param opts.onlyModel Return the computed DiffPageModel instead of HTML. @default false
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Repository directory; defaults to the agent workspace. */
        dir?: string;
        /** SSH host alias, or "local"; omitted means the agent workspace. */
        host?: string;
        /** Only show diffs for these repository-relative paths. */
        files?: string[];
        /** Convenience alias for a single repository-relative path. */
        file?: string;
        /** Git revision or range (e.g. "HEAD~1..HEAD", "main"); when omitted shows uncommitted changes. */
        ref?: string;
        /** Which uncommitted changes to include when `ref` is omitted. @default "all" */
        scope?: "all" | "staged" | "unstaged";
        /** Wrap long code lines by default. @default true */
        wrap?: boolean;
        /** Expand all file sections by default. @default false */
        expandAll?: boolean;
        /** Optional header title; defaults to "Git Diff". */
        title?: string;
        /** Ephemeral inline review comments attached to specific file/line pairs. */
        comments?: Array<{ path: string; line: number; text: string; author?: string }>;
        /** Paths marked as viewed by default (collapsed and dimmed). */
        viewed?: string[];
        /** Target agent id for line comments; defaults to the current session agent. */
        agentId?: string;
        /** Return the computed DiffPageModel instead of HTML. @default false */
        onlyModel?: boolean;
    } = {},
): Promise<string | types.git.DiffPageModel> {
    const dir = opts.dir ?? session?.agent?.workspaceDir ?? process.cwd();
    const host = opts.host;
    const agentId = opts.agentId ?? session?.agent?.id;
    const filterFiles = [
        ...(Array.isArray(opts.files) ? opts.files : []),
        ...(opts.file ? [opts.file] : []),
    ]
        .map((s) => String(s).trim())
        .filter(Boolean);
    const ref = opts.ref?.trim() || "";
    const scope = opts.scope ?? "all";
    const wrap = opts.wrap !== false;
    const expandAll = opts.expandAll === true || filterFiles.length > 0;
    const pathArgs = filterFiles.length ? ["--", ...filterFiles] : [];

    const branchRes = await ctx.fns.git.run({
        args: ["rev-parse", "--abbrev-ref", "HEAD"],
        dir,
        host,
        allowFailure: true,
    });
    if (!branchRes.ok) {
        const model: types.git.DiffPageModel = {
            dir,
            branch: "",
            ...(opts.title ? { title: opts.title } : {}),
            wrap,
            totalFiles: 0,
            totalAdded: 0,
            totalRemoved: 0,
            files: [],
            error: branchRes.stderr.trim() || "Not a git repository",
        };
        return opts.onlyModel ? model : ctx.fns.git.diffPageDraw(model);
    }

    const branch = branchRes.stdout.trim();
    const files: DiffFileEntry[] = [];

    if (ref) {
        const refRes = await ctx.fns.git.run({
            args: ["diff", ref, "--no-color", "--unified=3", ...pathArgs],
            dir,
            host,
            allowFailure: true,
        });
        if (!refRes.ok) {
            const model: types.git.DiffPageModel = {
                dir,
                branch,
                ...(opts.title ? { title: opts.title } : {}),
                subtitle: ref,
                wrap,
                ...(agentId ? { agentId } : {}),
                totalFiles: 0,
                totalAdded: 0,
                totalRemoved: 0,
                files: [],
                error: refRes.stderr.trim() || `git diff ${ref} failed`,
            };
            return opts.onlyModel ? model : ctx.fns.git.diffPageDraw(model);
        }
        files.push(...parseUnifiedDiff(refRes.stdout, "ref", ref));
    } else {
        const [stagedRes, unstagedRes, untrackedRes] = await Promise.all([
            scope === "all" || scope === "staged"
                ? ctx.fns.git.run({ args: ["diff", "--cached", "--no-color", "--unified=3", ...pathArgs], dir, host, allowFailure: true })
                : Promise.resolve({ ok: true, code: 0, stdout: "", stderr: "" }),
            scope === "all" || scope === "unstaged"
                ? ctx.fns.git.run({ args: ["diff", "--no-color", "--unified=3", ...pathArgs], dir, host, allowFailure: true })
                : Promise.resolve({ ok: true, code: 0, stdout: "", stderr: "" }),
            scope === "all"
                ? ctx.fns.git.run({ args: ["ls-files", "--others", "--exclude-standard", ...pathArgs], dir, host, allowFailure: true })
                : Promise.resolve({ ok: true, code: 0, stdout: "", stderr: "" }),
        ]);

        files.push(
            ...parseUnifiedDiff(stagedRes.stdout, "staged", "staged"),
            ...parseUnifiedDiff(unstagedRes.stdout, "unstaged", "unstaged"),
        );

        const untrackedPaths = untrackedRes.stdout
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 50);

        for (const p of untrackedPaths) {
            files.push({
                path: p,
                scope: "untracked",
                statusLabel: "untracked",
                added: 0,
                removed: 0,
                openByDefault: false,
                lines: [{ kind: "meta", text: "Untracked file (not staged yet)" }],
            });
        }
    }

    const viewedSet = new Set(Array.isArray(opts.viewed) ? opts.viewed.map((s) => String(s).trim()).filter(Boolean) : []);
    // Open either all files (when expandAll / filtered) or the first 3 changed files, unless marked viewed.
    let openBudget = expandAll ? files.length : 3;
    for (const f of files) {
        if (viewedSet.has(f.path)) {
            f.viewed = true;
            f.openByDefault = false;
            continue;
        }
        if ((expandAll || f.scope !== "untracked") && openBudget > 0) {
            f.openByDefault = true;
            openBudget--;
        }
    }

    await Promise.all(files.map((f) => highlightFileLines(ctx, f)));
    attachEphemeralComments(files, opts.comments);

    const totalAdded = files.reduce((s, f) => s + f.added, 0);
    const totalRemoved = files.reduce((s, f) => s + f.removed, 0);
    const subtitleParts = [
        ...(ref ? [`ref: ${ref}`] : []),
        ...(filterFiles.length ? [`files: ${filterFiles.join(", ")}`] : []),
    ];
    const model: types.git.DiffPageModel = {
        dir,
        branch,
        ...(opts.title ? { title: opts.title } : {}),
        ...(subtitleParts.length ? { subtitle: subtitleParts.join(" · ") } : {}),
        wrap,
        ...(agentId ? { agentId } : {}),
        totalFiles: files.length,
        totalAdded,
        totalRemoved,
        files,
    };
    return opts.onlyModel ? model : ctx.fns.git.diffPageDraw(model);
}

function parseUnifiedDiff(
    raw: string,
    scope: "staged" | "unstaged" | "ref",
    statusLabel: string,
): DiffFileEntry[] {
    if (!raw.trim()) return [];
    const chunks = raw.split(/^diff --git /m).filter((c) => c.trim().length > 0);
    const out: DiffFileEntry[] = [];

    for (const chunk of chunks) {
        const rawLines = chunk.split("\n");
        const header = rawLines[0] ?? "";
        const match = header.match(/^a\/(.+?)\s+b\/(.+)$/);
        const path = match?.[2] ?? header.trim();

        let added = 0;
        let removed = 0;
        let inHunk = false;
        let oldLine = 0;
        let newLine = 0;
        const lines: DiffLine[] = [];

        for (let i = 1; i < rawLines.length; i++) {
            const line = rawLines[i]!;
            if (line.startsWith("@@")) {
                inHunk = true;
                const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
                oldLine = hm ? Number(hm[1]) : 1;
                newLine = hm ? Number(hm[2]) : 1;
                lines.push({ kind: "hunk", text: line });
                continue;
            }
            if (!inHunk) {
                if (
                    line.startsWith("new file mode") ||
                    line.startsWith("deleted file mode") ||
                    line.startsWith("Binary files") ||
                    line.startsWith("rename ")
                ) {
                    lines.push({ kind: "meta", text: line });
                }
                continue;
            }
            if (line.startsWith("+")) {
                added++;
                lines.push({ kind: "add", text: line, line: newLine });
                newLine++;
            } else if (line.startsWith("-")) {
                removed++;
                lines.push({ kind: "del", text: line, line: oldLine });
                oldLine++;
            } else if (line.startsWith("\\ No newline")) {
                lines.push({ kind: "meta", text: line });
            } else {
                lines.push({ kind: "ctx", text: line, line: newLine });
                oldLine++;
                newLine++;
            }
        }

        out.push({
            path,
            scope,
            statusLabel,
            added,
            removed,
            openByDefault: false,
            lines,
        });
    }
    return out;
}

const EXT_TO_LANG: Record<string, string> = {
    ts: "ts",
    mts: "ts",
    cts: "ts",
    tsx: "tsx",
    js: "js",
    mjs: "js",
    cjs: "js",
    jsx: "jsx",
    json: "json",
    md: "markdown",
    css: "css",
    html: "html",
    htm: "html",
    sql: "sql",
    yaml: "yaml",
    yml: "yaml",
    sh: "bash",
    bash: "bash",
    py: "python",
    rs: "rust",
    go: "go",
    toml: "toml",
    txt: "text",
};

function langFromPath(path: string): string | null {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    return EXT_TO_LANG[ext] ?? null;
}

async function highlightFileLines(ctx: Context, file: DiffFileEntry): Promise<void> {
    if (file.scope === "untracked") return;
    const lang = langFromPath(file.path);
    if (!lang || lang === "text") return;

    const codeLines = file.lines.filter((l) => l.kind === "add" || l.kind === "del" || l.kind === "ctx");
    if (!codeLines.length || codeLines.length > 800) return;

    const bodies = codeLines.map((l) => (l.text.length > 0 ? l.text.slice(1) : ""));
    try {
        const rendered = await ctx.fns.markdown.highlight({ code: bodies.join("\n"), lang });
        const inner = rendered.match(/<code[^>]*>([\s\S]*?)<\/code>/)?.[1];
        if (!inner) return;
        const parts = inner.split('<span class="line">').slice(1).map((p) => p.replace(/<\/span>\s*$/, ""));
        if (parts.length !== codeLines.length) return;
        for (let i = 0; i < codeLines.length; i++) {
            codeLines[i]!.html = parts[i]!;
        }
    } catch {
        // Fallback to plain escaped text if highlighting fails.
    }
}

function attachEphemeralComments(
    files: DiffFileEntry[],
    comments?: Array<{ path: string; line: number; text: string; author?: string }>,
): void {
    if (!Array.isArray(comments) || !comments.length) return;
    for (const c of comments) {
        const path = String(c?.path ?? "").trim();
        const text = String(c?.text ?? "").trim();
        const line = Number(c?.line);
        if (!path || !text || !Number.isFinite(line)) continue;
        const matchingFiles = files.filter((f) => f.path === path);
        for (const f of matchingFiles) {
            const target =
                f.lines.find((l) => l.line === line && l.kind === "add") ??
                f.lines.find((l) => l.line === line);
            if (!target) continue;
            if (!target.notes) target.notes = [];
            target.notes.push({ author: c.author?.trim() || "Агент", text });
            f.openByDefault = true;
        }
    }
}
