import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const DEFAULT_TTL_MS = 30_000;
const DEFAULT_EMPTY_LIMIT = 8;
const DEFAULT_QUERY_LIMIT = 12;
const MAX_FALLBACK_FILES = 1_500;
const MAX_FALLBACK_DEPTH = 5;
const MAX_CACHED_SYMBOLS = 8_000;

const LANG_EXT: Readonly<Record<string, string>> = {
    ts: "ts",
    tsx: "tsx",
    typescript: "ts",
    js: "js",
    jsx: "jsx",
    javascript: "js",
    mjs: "mjs",
    cjs: "cjs",
    py: "py",
    python: "py",
    rs: "rs",
    rust: "rs",
    go: "go",
    rb: "rb",
    ruby: "rb",
    php: "php",
    java: "java",
    cs: "cs",
    csharp: "cs",
    c: "c",
    cpp: "cpp",
    cc: "cpp",
    dart: "dart",
    swift: "swift",
    kt: "kt",
    kotlin: "kt",
};

const CODE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|rb|php|java|cs|c|cc|cpp|h|hpp|dart|swift|kt|vue|svelte)$/i;
const TEST_PATH_RE = /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec|it\.test)\.[^./]+$/i;
const SKIP_DIRS = new Set([
    ".git",
    ".wingbox",
    ".next",
    ".turbo",
    ".cache",
    ".venv",
    "venv",
    "node_modules",
    "dist",
    "build",
    "out",
    "coverage",
    "__pycache__",
    "target",
]);

const ENTITY_KIND_LABEL: Readonly<Record<string, string>> = {
    fn: "fn",
    cls: "class",
    ifc: "interface",
    typ: "type",
};

type CachedEntry = {
    target: string;
    kind: "file" | "symbol";
    meta?: string;
};

type TargetIndexCache = {
    builtAt: number;
    indexMtimeMs: number | null;
    entries: CachedEntry[];
};

function resolveWorkspace(ctx: Context, explicit?: string): string {
    if (explicit && explicit.trim()) return resolve(explicit.trim());
    const projectRootFn = (ctx.fns as {
        procs?: { project?: { projectRoot?: (o: Record<string, never>) => string } };
    })?.procs?.project?.projectRoot;
    if (typeof projectRootFn === "function") {
        try {
            const root = projectRootFn({});
            if (typeof root === "string" && root.trim()) return resolve(root.trim());
            // Best-effort projectRoot lookup; fall back to state root or cwd.
        } catch {
            // ignore
        }
    }
    if (typeof ctx.state?.root === "string" && ctx.state.root.trim()) {
        return resolve(ctx.state.root.trim());
    }
    return resolve(process.cwd());
}

function normalizeRelPath(raw: string): string {
    return raw.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function appendLangExt(modulePath: string, lang: string | undefined): string {
    if (!lang) return modulePath;
    if (CODE_EXT_RE.test(modulePath)) return modulePath;
    const ext = LANG_EXT[lang.toLowerCase()];
    return ext ? `${modulePath}.${ext}` : modulePath;
}

function parseSexpIndex(content: string): CachedEntry[] {
    const idToModule = new Map<string, string>();
    const idToLang = new Map<string, string>();
    const exportedById = new Map<string, Set<string>>();
    const rawEntities: Array<{ id: string; kind: string; name: string }> = [];

    const dirStack: string[] = [];
    let inPathsTree = false;

    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!.trim();
        if (!line) continue;
        if (line.startsWith(";")) {
            if (line.startsWith("; --- edges ---") || line.startsWith("; --- architecture ---")) {
                break;
            }
            continue;
        }

        if (inPathsTree) {
            if (line === ")") {
                if (dirStack.length > 0) {
                    dirStack.pop();
                } else {
                    inPathsTree = false;
                }
                continue;
            }
            const leafMatch = /^\(([^\s()]+)\s+(?:"([^"]+)"|([^\s()]+))\)$/.exec(line);
            if (leafMatch) {
                const id = leafMatch[1]!;
                const stem = leafMatch[2] ?? leafMatch[3] ?? "";
                if (stem) {
                    const mod = dirStack.length > 0 ? `${dirStack.join("/")}/${stem}` : stem;
                    idToModule.set(id, normalizeRelPath(mod));
                }
                continue;
            }
            const dirMatch = /^\((?:"([^"]+)"|([^\s()]+))$/.exec(line);
            if (dirMatch) {
                const seg = dirMatch[1] ?? dirMatch[2] ?? "";
                if (seg) dirStack.push(seg);
                continue;
            }
            continue;
        }

        if (line === "(paths") {
            inPathsTree = true;
            dirStack.length = 0;
            continue;
        }

        if (line.startsWith("(def ")) {
            const defMatch = /^\(def\s+([^\s()]+)\s+"([^"]+)"\)$/.exec(line);
            if (defMatch) {
                idToModule.set(defMatch[1]!, normalizeRelPath(defMatch[2]!));
            }
            continue;
        }

        if (line.startsWith("(node ")) {
            const nodeMatch = /^\(node\s+([^\s()]+)\s+([a-zA-Z0-9_+-]+)/.exec(line);
            if (nodeMatch) {
                idToLang.set(nodeMatch[1]!, nodeMatch[2]!.toLowerCase());
            }
            continue;
        }

        if (line.startsWith("(export ")) {
            const expMatch = /^\(export\s+([^\s()]+)\s+\(([^)]*)\)\)$/.exec(line);
            if (expMatch) {
                const id = expMatch[1]!;
                const names = expMatch[2]!.trim().split(/\s+/).filter(Boolean);
                if (names.length > 0) {
                    let set = exportedById.get(id);
                    if (!set) {
                        set = new Set<string>();
                        exportedById.set(id, set);
                    }
                    for (const name of names) set.add(name);
                }
            }
            continue;
        }

        if (
            line.startsWith("(fn ")
            || line.startsWith("(cls ")
            || line.startsWith("(ifc ")
            || line.startsWith("(typ ")
        ) {
            const entMatch = /^\((fn|cls|ifc|typ)\s+([^\s()]+)\s+([^\s()]+)/.exec(line);
            if (entMatch) {
                const kind = entMatch[1]!;
                const id = entMatch[2]!;
                const name = entMatch[3]!;
                if (name.length >= 2 && !name.startsWith("_")) {
                    rawEntities.push({ id, kind, name });
                }
            }
        }
    }

    const entries: CachedEntry[] = [];
    const seenTargets = new Set<string>();

    for (const [id, modulePath] of idToModule.entries()) {
        if (!modulePath) continue;
        const lang = idToLang.get(id);
        const filePath = appendLangExt(modulePath, lang);
        if (!seenTargets.has(filePath)) {
            seenTargets.add(filePath);
            entries.push({
                target: filePath,
                kind: "file",
                ...(lang ? { meta: lang } : {}),
            });
        }
    }

    const exportedSymbols: CachedEntry[] = [];
    const localSymbols: CachedEntry[] = [];

    for (const ent of rawEntities) {
        const modulePath = idToModule.get(ent.id);
        if (!modulePath || TEST_PATH_RE.test(modulePath)) continue;
        const target = `${modulePath}::${ent.name}`;
        if (seenTargets.has(target)) continue;
        seenTargets.add(target);
        const isExported = Boolean(exportedById.get(ent.id)?.has(ent.name));
        const label = ENTITY_KIND_LABEL[ent.kind] ?? ent.kind;
        const entry: CachedEntry = { target, kind: "symbol", meta: label };
        if (isExported) {
            exportedSymbols.push(entry);
        } else {
            localSymbols.push(entry);
        }
    }

    for (const [id, names] of exportedById.entries()) {
        const modulePath = idToModule.get(id);
        if (!modulePath || TEST_PATH_RE.test(modulePath)) continue;
        for (const name of names) {
            if (name.length < 2 || name.startsWith("_")) continue;
            const target = `${modulePath}::${name}`;
            if (seenTargets.has(target)) continue;
            seenTargets.add(target);
            exportedSymbols.push({ target, kind: "symbol", meta: "export" });
        }
    }

    let addedSymbols = 0;
    for (const entry of exportedSymbols) {
        if (addedSymbols >= MAX_CACHED_SYMBOLS) break;
        entries.push(entry);
        addedSymbols++;
    }
    for (const entry of localSymbols) {
        if (addedSymbols >= MAX_CACHED_SYMBOLS) break;
        entries.push(entry);
        addedSymbols++;
    }

    return entries;
}

async function scanFallbackFiles(workspace: string): Promise<CachedEntry[]> {
    const out: CachedEntry[] = [];
    const queue: Array<{ abs: string; rel: string; depth: number }> = [
        { abs: workspace, rel: "", depth: 0 },
    ];

    while (queue.length > 0 && out.length < MAX_FALLBACK_FILES) {
        const current = queue.shift()!;
        let dirents;
        try {
            dirents = await readdir(current.abs, { withFileTypes: true });
        } catch {
            // Optional directory unreadable during fallback scan; skip it.
            continue;
        }
        dirents.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of dirents) {
            if (out.length >= MAX_FALLBACK_FILES) break;
            if (entry.isSymbolicLink()) continue;
            const name = entry.name;
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
                if (current.depth < MAX_FALLBACK_DEPTH) {
                    const rel = current.rel ? `${current.rel}/${name}` : name;
                    queue.push({ abs: join(current.abs, name), rel, depth: current.depth + 1 });
                }
                continue;
            }
            if (!entry.isFile() || !CODE_EXT_RE.test(name)) continue;
            const rel = current.rel ? `${current.rel}/${name}` : name;
            const extMatch = /\.([^.]+)$/.exec(name);
            out.push({
                target: rel,
                kind: "file",
                ...(extMatch ? { meta: extMatch[1]!.toLowerCase() } : {}),
            });
        }
    }

    return out;
}

async function loadWorkspaceIndex(
    ctx: Context,
    workspace: string,
    ttlMs: number,
): Promise<CachedEntry[]> {
    const state = ((ctx.state.codeSafety ??= {}) as types.codeSafety.State);
    const cacheMap = (state.targetIndexByWorkspace ??= {});
    const cached = cacheMap[workspace];
    const now = Date.now();
    const indexPath = join(workspace, ".wingbox", "index.sexp");

    let indexMtimeMs: number | null = null;
    try {
        const info = await stat(indexPath);
        if (info.isFile()) indexMtimeMs = info.mtimeMs;
    } catch {
        // Optional .wingbox/index.sexp may not exist yet; fall back to directory walk.
        indexMtimeMs = null;
    }

    if (
        cached
        && now - cached.builtAt < ttlMs
        && cached.indexMtimeMs === indexMtimeMs
    ) {
        return cached.entries;
    }

    let entries: CachedEntry[] = [];
    if (indexMtimeMs !== null) {
        try {
            const raw = await readFile(indexPath, "utf8");
            entries = parseSexpIndex(raw);
        } catch {
            // Optional .wingbox/index.sexp read error; fall back to directory scan.
            entries = [];
        }
    }
    if (entries.length === 0) {
        entries = await scanFallbackFiles(workspace);
    }

    const nextCache: TargetIndexCache = {
        builtAt: now,
        indexMtimeMs,
        entries,
    };
    cacheMap[workspace] = nextCache;
    return entries;
}

function collectFindingTargets(
    ctx: Context,
    workspace: string,
): types.codeSafety.TargetSuggestion[] {
    const state = (ctx.state as { codeSafety?: types.codeSafety.State }).codeSafety;
    if (!state) return [];
    const fallbackGate = state.lastGate && state.lastGate.workspace && resolve(state.lastGate.workspace) === workspace
        ? state.lastGate
        : null;
    const gate = state.byWorkspace?.[workspace] ?? fallbackGate;
    if (!gate || !Array.isArray(gate.findings) || gate.findings.length === 0) return [];

    const byFile = new Map<string, { errors: number; warnings: number; total: number }>();
    for (const finding of gate.findings) {
        const file = normalizeRelPath(String(finding.file ?? ""));
        if (!file) continue;
        const agg = byFile.get(file) ?? { errors: 0, warnings: 0, total: 0 };
        agg.total += 1;
        if (finding.severity === "error") agg.errors += 1;
        else if (finding.severity === "warning") agg.warnings += 1;
        byFile.set(file, agg);
    }

    return [...byFile.entries()]
        .sort((a, b) =>
            b[1].errors - a[1].errors
            || b[1].warnings - a[1].warnings
            || b[1].total - a[1].total
            || a[0].localeCompare(b[0]),
        )
        .map(([file, agg]) => {
            const meta = agg.errors > 0
                ? `${agg.errors} ${agg.errors === 1 ? "error" : "errors"}`
                : agg.warnings > 0
                    ? `${agg.warnings} ${agg.warnings === 1 ? "warning" : "warnings"}`
                    : `${agg.total} ${agg.total === 1 ? "finding" : "findings"}`;
            return {
                target: file,
                kind: "finding" as const,
                meta,
            };
        });
}

function defaultFilePriority(target: string): number {
    let score = 0;
    if (TEST_PATH_RE.test(target)) score += 100;
    if (target.startsWith("src/")) score -= 20;
    else if (target.startsWith("plugins/")) score -= 10;
    const depth = target.split("/").length;
    score += depth * 2;
    return score;
}

function isSegmentBoundaryMatch(haystack: string, needle: string): boolean {
    let pos = haystack.indexOf(needle);
    while (pos !== -1) {
        if (pos === 0) return true;
        const prev = haystack[pos - 1]!;
        if (prev === "/" || prev === ":" || prev === "." || prev === "_" || prev === "-") {
            return true;
        }
        pos = haystack.indexOf(needle, pos + 1);
    }
    return false;
}

function scoreMatch(
    item: types.codeSafety.TargetSuggestion,
    queryLower: string,
    tokens: string[],
): number | null {
    const targetLower = item.target.toLowerCase();
    for (const token of tokens) {
        if (!targetLower.includes(token)) return null;
    }

    const symIdx = targetLower.lastIndexOf("::");
    const slashIdx = targetLower.lastIndexOf("/");
    const basenameFull = symIdx >= 0
        ? targetLower.slice(symIdx + 2)
        : (slashIdx >= 0 ? targetLower.slice(slashIdx + 1) : targetLower);
    const dotIdx = symIdx >= 0 ? -1 : basenameFull.lastIndexOf(".");
    const leaf = dotIdx > 0 ? basenameFull.slice(0, dotIdx) : basenameFull;

    let matchScore = 65;
    if (targetLower === queryLower || leaf === queryLower || basenameFull === queryLower) {
        matchScore = 0;
    } else if (leaf.startsWith(queryLower) || basenameFull.startsWith(queryLower)) {
        matchScore = 10;
    } else if (isSegmentBoundaryMatch(targetLower, queryLower)) {
        matchScore = 20;
    } else if (leaf.includes(queryLower) || basenameFull.includes(queryLower)) {
        matchScore = 30;
    } else if (targetLower.startsWith(queryLower)) {
        matchScore = 35;
    } else if (targetLower.includes(queryLower)) {
        matchScore = 50;
    }

    let kindOffset = 0;
    if (item.kind === "finding") {
        kindOffset = -40;
    } else if (item.kind === "symbol") {
        kindOffset = 8;
    } else if (TEST_PATH_RE.test(item.target)) {
        kindOffset = 25;
    }

    return matchScore + kindOffset;
}

/**
 * Finds files, symbols, and finding targets in the Wingbox code graph for blast radius, impact, and callers lookup.
 *
 * Use this to find files or locate exact targets before calling `codeSafety.impact` instead of scanning
 * directories with shell `find` or `grep`. Uses a per-workspace in-memory cache
 * (`ctx.state.codeSafety.targetIndexByWorkspace`, 30s TTL plus `.wingbox/index.sexp` mtime check) with
 * zero subprocess spawning, overlaying live findings from the workspace's latest cached `GateResult` so
 * finding files always rank first.
 *
 * @param opts.workspace Optional workspace root directory; defaults to the Hyper project root.
 * @param opts.query Optional user query for substring and path-segment filtering.
 * @param opts.q Alias for `opts.query`.
 * @param opts.limit Optional cap on returned suggestions (defaults to 8 when empty, 12 when querying).
 * @param opts.ttlMs Optional cache TTL in milliseconds (default 30000).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts?: {
        /** Workspace root directory; defaults to the Hyper project root. */
        workspace?: string;
        /** User query for substring and path-segment filtering. */
        query?: string;
        /** Alias for `query`. */
        q?: string;
        /** Maximum suggestions to return (default 8 when empty, 12 when querying). */
        limit?: number;
        /** Cache TTL in milliseconds (default 30000). */
        ttlMs?: number;
    },
): Promise<types.codeSafety.TargetSuggestion[]> {
    const workspace = resolveWorkspace(ctx, opts?.workspace);
    const query = String(opts?.query ?? opts?.q ?? "").trim();
    const queryLower = query.toLowerCase();
    const ttlMs = typeof opts?.ttlMs === "number" && opts.ttlMs >= 0 ? opts.ttlMs : DEFAULT_TTL_MS;
    const defaultLimit = queryLower ? DEFAULT_QUERY_LIMIT : DEFAULT_EMPTY_LIMIT;
    const rawLimit = typeof opts?.limit === "number" && Number.isFinite(opts.limit)
        ? Math.floor(opts.limit)
        : defaultLimit;
    const limit = Math.max(1, Math.min(25, rawLimit));

    const [indexedEntries, findingTargets] = await Promise.all([
        loadWorkspaceIndex(ctx, workspace, ttlMs),
        Promise.resolve(collectFindingTargets(ctx, workspace)),
    ]);

    const findingMap = new Map<string, types.codeSafety.TargetSuggestion>();
    for (const item of findingTargets) {
        findingMap.set(item.target, item);
    }

    if (!queryLower) {
        const defaults: types.codeSafety.TargetSuggestion[] = [];
        const seen = new Set<string>();
        for (const item of findingTargets) {
            if (defaults.length >= limit) break;
            if (seen.has(item.target)) continue;
            seen.add(item.target);
            defaults.push(item);
        }

        if (defaults.length < limit) {
            const keyFiles = indexedEntries
                .filter((entry) => entry.kind === "file" && !seen.has(entry.target))
                .sort((a, b) =>
                    defaultFilePriority(a.target) - defaultFilePriority(b.target)
                    || a.target.length - b.target.length
                    || a.target.localeCompare(b.target),
                );
            for (const entry of keyFiles) {
                if (defaults.length >= limit) break;
                seen.add(entry.target);
                defaults.push(entry);
            }
        }
        return defaults;
    }

    const tokens = queryLower.split(/\s+/).filter(Boolean);
    const scored: Array<{ item: types.codeSafety.TargetSuggestion; score: number }> = [];
    const seen = new Set<string>();

    for (const item of findingTargets) {
        const score = scoreMatch(item, queryLower, tokens);
        if (score !== null) {
            seen.add(item.target);
            scored.push({ item, score });
        }
    }

    for (const entry of indexedEntries) {
        if (seen.has(entry.target)) continue;
        const promoted = findingMap.get(entry.target);
        const candidate: types.codeSafety.TargetSuggestion = promoted ?? entry;
        const score = scoreMatch(candidate, queryLower, tokens);
        if (score !== null) {
            seen.add(candidate.target);
            scored.push({ item: candidate, score });
        }
    }

    scored.sort((a, b) =>
        a.score - b.score
        || a.item.target.length - b.item.target.length
        || a.item.target.localeCompare(b.item.target),
    );

    return scored.slice(0, limit).map((entry) => entry.item);
}
