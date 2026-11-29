/**
 * Loads a Wireframer design folder and renders its boards, one board at a time.
 *
 * A design is a plain folder: `studio.json` (version 2: title, lang and the ordered board names), `boards/<name>.ts` with one default-exported function per board, `parts/<name>.ts` for what the boards of this design share, and an optional `design.css`. `studio.json` may also name what lives outside the folder: `kits` ({ "<namespace>": "<folder>" } — another project's widget functions, callable from a board as `ctx.fns.<namespace>.<fn>`) and `styles` (finished .css files, or a command that builds one, put before design.css); those are trusted like the boards. `"isolate": true` keeps every board's content in a shadow root, with the design's CSS inside it only. Nothing is mounted or registered. The board functions run in a worker that lives for one drawing (render.entry.ts): an edited file is simply read again, nothing of a board stays in the server, and a board that never returns is stopped after 10 s. A board that is missing, throws, lacks its `screen.<id>` root or repeats a widget id does not fail the design: it is listed in `problems`, and a failed board becomes an error card in its place. Problems of the design as a whole (its parts folder, an oversized design.css) have boardId "". A board or part may import only `bun`, `node:*` and npm packages: a relative import is refused, because nothing would notice an edit of that file. The drawing is kept by its digest — the design's sources and the stamp of the widget library (wireframer.library) — so asking again for an unchanged design does not run the boards again; `fresh` does.
 * @param opts.project Absolute root of the trusted local project containing the design.
 * @param opts.file Project-relative design folder or its studio.json.
 * @param opts.fresh Draw again even when the sources did not change (a widget of the library was edited). @default false
 * @param opts.timeoutMs How long one board may take before it is stopped. @default 10000 @minimum 100 @maximum 60000
 * @param opts.forTab Canvas tab this drawing is being fetched by: it shows the result, so it is not told to draw itself again.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Absolute root of the trusted local project containing the design. */
        project: string;
        /** Project-relative design folder or its studio.json. */
        file: string;
        /** Draw again even when the sources did not change (a widget of the library was edited). @default false */
        fresh?: boolean;
        /** How long one board may take before it is stopped. @default 10000 @minimum 100 @maximum 60000 */
        timeoutMs?: number;
        /** Canvas tab this drawing is being fetched by: it shows the result, so it is not told to draw itself again. */
        forTab?: number;
    },
): Promise<types.wireframer.Design> {
    const fs = await import("node:fs/promises"); const path = await import("node:path"); const os = await import("node:os");
    if (!path.isAbsolute(opts.project)) throw new Error("Expected absolute project root");
    const root = await fs.realpath(opts.project);
    // Containment by relative path, so it also holds for a project at "/" and for the project folder itself.
    const under = (base: string, full: string) => { const rel = path.relative(base, full); return rel === "" || (!path.isAbsolute(rel) && rel.split(path.sep)[0] !== ".."); };
    async function local(rel: string) {
        if (!rel || path.isAbsolute(rel) || rel.split("/").includes("..")) throw new Error("Expected project-relative path");
        const full = await fs.realpath(path.resolve(root, rel));
        if (!under(root, full)) throw new Error("File outside project");
        return full;
    }
    const requested = await local(opts.file);
    const manifest = (await fs.stat(requested)).isDirectory() ? await local(path.join(opts.file, "studio.json")) : requested;
    if (path.basename(manifest) !== "studio.json") throw new Error("Expected a design folder or its studio.json");
    const folder = path.dirname(manifest), relFolder = path.relative(root, folder) || ".";
    const manifestStat = await fs.stat(manifest);
    if (!manifestStat.isFile()) throw new Error("Expected a design folder or its studio.json");
    if (manifestStat.size > 64000) throw new Error("Manifest too large");
    const bytes = await fs.readFile(manifest, "utf8");
    let doc: any;
    try { doc = JSON.parse(bytes); } catch { throw new Error("Invalid Wireframer manifest: not JSON"); }
    const ident = /^[a-z][a-zA-Z0-9]{0,59}$/;
    // The ids a message can be about (wireframer.resolve takes the same): no spaces, quotes or brackets.
    const widgetId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
    const LIMITS = { source: 200_000, html: 2_000_000, ms: Math.max(100, Math.min(60_000, Math.round(Number(opts.timeoutMs) || 10_000))) };
    if (doc?.version === 1) throw new Error(`${relFolder} is a version 1 design (boards as plugin functions). Version 2 keeps them in boards/<name>.ts and lists the names in studio.json — see the Wireframer skill`);
    if (doc?.version !== 2 || typeof doc.title !== "string" || !doc.title.trim() || !Array.isArray(doc.boards) || doc.boards.length < 1 || doc.boards.length > 50) throw new Error('Invalid Wireframer manifest: expected { "version": 2, "title": "…", "boards": ["name", …] }');
    const names: string[] = [];
    for (const b of doc.boards) {
        if (typeof b !== "string" || !ident.test(b) || names.includes(b)) throw new Error("Invalid or duplicate board name: " + JSON.stringify(b).slice(0, 80));
        names.push(b);
    }
    const within = (value: unknown, min: number, max: number, fallback: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? value as number : fallback;
    const esc = (text: string) => ctx.fns.w.escape({ text });

    // A file of the design: inside its folder even after symlinks are resolved, or null when it is not there.
    // A link that leads nowhere is not "not there": writing through it would create a file wherever it points.
    async function inside(rel: string) {
        const at = path.join(folder, rel);
        const full = await fs.realpath(at).catch(() => null);
        if (!full && await fs.lstat(at).then(() => true, () => false)) throw new Error("File outside the design folder: " + rel);
        if (full && (full === folder || !under(folder, full))) throw new Error("File outside the design folder: " + rel);
        return full;
    }
    // A source file of the design: its real path and text. The functions themselves run in the worker.
    async function source(rel: string): Promise<{ full: string; source: string; outside?: string } | null> {
        const full = await inside(rel);
        if (!full) return null;
        if (full.includes("?")) throw new Error("A path with ? in it cannot be loaded");
        const st = await fs.stat(full);
        // a pipe or a device would keep the read waiting forever
        if (!st.isFile()) throw new Error("Not a regular file");
        if (st.size > LIMITS.source) throw new Error("The file is larger than 200 KB");
        const text = await fs.readFile(full, "utf8");
        // What the file imports besides packages. (A file that does not parse says so itself when it is run.)
        let outside: string | undefined;
        try { outside = new Bun.Transpiler({ loader: "ts" }).scanImports(text).map(i => i.path).find(p => p.startsWith(".") || p.startsWith("/") || p.startsWith("~")); } catch {}
        return { full, source: text, ...(outside ? { outside: `It imports "${outside}": a board or part may import only bun, node:* and npm packages — share code through parts/` } : {}) };
    }
    const says = (e: any) => String(e?.message ?? e).slice(0, 500);
    const manifestPath = path.relative(root, manifest);
    const files: types.wireframer.Design["files"] = [{ id: "", path: manifestPath, source: bytes }];
    const problems: types.wireframer.Design["problems"] = [];

    // The design's own styles are inlined into the page: nothing in them may close the style element.
    let css = "", cssFile: string | null = null, cssSource = "";
    try {
        cssFile = await inside("design.css");
        if (cssFile) {
            const st = await fs.stat(cssFile);
            if (!st.isFile()) { cssFile = null; throw new Error("design.css is not a regular file"); }
            if (st.size > 200_000) { cssFile = null; throw new Error("design.css is larger than 200 KB and was not applied"); }
            cssSource = await fs.readFile(cssFile, "utf8");
            css = cssSource.replace(/<\//g, "<\\/");
        }
    } catch (e: any) { problems.push({ boardId: "", kind: "design", message: says(e) }); }

    // What studio.json names outside the design. These are trusted like the boards — opening a design runs them —
    // and, unlike the design's own files, may live anywhere on this machine: a widget kit is another project's
    // code. A path is absolute, starts with ~/ or is relative to the design folder.
    const elsewhere = (where: string) => path.resolve(folder, where.startsWith("~/") ? path.join(os.homedir(), where.slice(2)) : where);
    const outsideSeen: unknown[] = [];
    // kits: { "<namespace>": "<folder>" } — every function file of the folder (<fn>.ts default-exporting
    // (ctx, session, opts) => string) is callable from a board as ctx.fns.<namespace>.<fn>.
    const kits: Array<{ name: string; dir: string; files: Record<string, string> }> = [];
    const LIBRARY = ["w", "markdown", "wireframer"];
    if (doc.kits != null && (typeof doc.kits !== "object" || Array.isArray(doc.kits))) problems.push({ boardId: "", kind: "design", message: 'kits: expected { "<namespace>": "<folder>" }' });
    const askedKits = doc.kits && typeof doc.kits === "object" && !Array.isArray(doc.kits) ? Object.entries(doc.kits as Record<string, unknown>) : [];
    if (askedKits.length > 8) problems.push({ boardId: "", kind: "design", message: `kits: ${askedKits.length} kits, only the first 8 are loaded` });
    for (const [name, where] of askedKits.slice(0, 8)) {
        try {
            if (!/^[a-z][a-zA-Z0-9]{0,39}(\.[a-z][a-zA-Z0-9]{0,39}){0,3}$/.test(name)) throw new Error('a kit is named like a namespace, e.g. "procs.ui"');
            if (LIBRARY.includes(name.split(".")[0]!)) throw new Error(`ctx.fns.${name.split(".")[0]}.* is the library every board already has; give the kit another name`);
            if (typeof where !== "string" || !where.trim()) throw new Error("expected the folder of the kit");
            const dir = await fs.realpath(elsewhere(where)).catch(() => { throw new Error("folder not found: " + where); });
            if (!(await fs.stat(dir)).isDirectory()) throw new Error("not a folder: " + where);
            const found = (await fs.readdir(dir)).filter(n => /^[a-z][A-Za-z0-9]*\.ts$/.test(n)).sort();
            if (found.length > 500) throw new Error(`${found.length} function files; a kit holds at most 500`);
            const map: Record<string, string> = {};
            for (const n of found) {
                const st = await fs.stat(path.join(dir, n)).catch(() => null);
                if (!st?.isFile()) continue;
                map[n.slice(0, -3)] = path.join(dir, n);
                outsideSeen.push([name, n, st.mtimeMs, st.size]);
            }
            if (!Object.keys(map).length) throw new Error("no function files (<name>.ts) in " + where);
            kits.push({ name, dir, files: map });
        } catch (e: any) { problems.push({ boardId: "", kind: "design", message: `kits: ${name.slice(0, 60)}: ` + says(e) }); }
    }
    // styles: what is put on the page before design.css, in order. An entry is a finished stylesheet
    // ("<file.css>") or a command that prints one ({ build: [command, …args], cwd, watch }): another project
    // compiles its own sheet, scanning this design's boards too. The command runs only when a drawing is made
    // (wireframer.buildStyle keeps the result until its sources change; `fresh` runs it anyway).
    const styles: types.wireframer.Design["styles"] = [];
    const sheets: string[] = [];
    const builds: Array<{ at: number; entry: types.wireframer.Design["styles"][number]; build: string[]; cwd: string; label: string }> = [];
    if (doc.styles != null && !Array.isArray(doc.styles)) problems.push({ boardId: "", kind: "design", message: 'styles: expected ["<file.css>", …]' });
    for (const where of Array.isArray(doc.styles) ? doc.styles.slice(0, 8) : []) {
        if (where && typeof where === "object" && !Array.isArray(where)) {
            const asked = (where as any).build;
            const label = "styles: build " + (Array.isArray(asked) ? asked.slice(0, 3).map(a => String(a).slice(0, 60)).join(" ") : "");
            try {
                if (!Array.isArray(asked) || !asked.length || asked.length > 32 || asked.some(a => typeof a !== "string" || !a || a.length > 1000)) throw new Error('expected { "build": ["command", "arg", …], "cwd": "<folder>", "watch": ["<folder>", …] }');
                const cwdAsked = (where as any).cwd;
                if (cwdAsked != null && (typeof cwdAsked !== "string" || !cwdAsked.trim())) throw new Error("cwd: expected a folder");
                const cwd = cwdAsked == null ? folder : await fs.realpath(elsewhere(cwdAsked)).catch(() => { throw new Error("cwd: folder not found: " + cwdAsked); });
                if (!(await fs.stat(cwd)).isDirectory()) throw new Error("cwd: not a folder: " + cwdAsked);
                // The folders the stylesheet is made from besides the boards and the kits (the style sources):
                // relative to cwd. A change of a file in one of them is a new drawing, and the tab follows them.
                const watchAsked = (where as any).watch;
                if (watchAsked != null && (!Array.isArray(watchAsked) || watchAsked.length > 16 || watchAsked.some(w => typeof w !== "string" || !w.trim()))) throw new Error("watch: expected up to 16 folders");
                const watch: string[] = [];
                for (const w of (watchAsked ?? []) as string[]) {
                    const dir = await fs.realpath(path.resolve(cwd, w.startsWith("~/") ? path.join(os.homedir(), w.slice(2)) : w)).catch(() => null);
                    if (!dir || !(await fs.stat(dir)).isDirectory()) { problems.push({ boardId: "", kind: "design", message: `${label}: watch: folder not found: ${w.slice(0, 120)}` }); continue; }
                    watch.push(dir);
                    for (const n of (await fs.readdir(dir)).sort().slice(0, 2000)) { const st = await fs.stat(path.join(dir, n)).catch(() => null); if (st?.isFile()) outsideSeen.push(["", path.join(dir, n), st.mtimeMs, st.size]); }
                }
                const entry: types.wireframer.Design["styles"][number] = { path: cwd, bytes: 0, build: asked as string[], watch };
                outsideSeen.push(["build", asked, cwd]);
                builds.push({ at: sheets.length, entry, build: asked as string[], cwd, label });
                sheets.push("");
                styles.push(entry);
            } catch (e: any) { problems.push({ boardId: "", kind: "design", message: `${label}: ` + says(e) }); }
            continue;
        }
        try {
            if (typeof where !== "string" || !where.trim()) throw new Error("expected the path of a .css file");
            const full = await fs.realpath(elsewhere(where)).catch(() => { throw new Error("file not found"); });
            const st = await fs.stat(full);
            if (!st.isFile() || !full.endsWith(".css")) throw new Error("not a .css file");
            if (st.size > 2_000_000) throw new Error("larger than 2 MB and was not applied");
            sheets.push((await fs.readFile(full, "utf8")).replace(/<\//g, "<\\/") + "\n");
            styles.push({ path: full, bytes: st.size });
            outsideSeen.push(["", full, st.mtimeMs, st.size]);
        } catch (e: any) { problems.push({ boardId: "", kind: "design", message: `styles: ${String(where).slice(0, 120)}: ` + says(e) }); }
    }

    // What the boards share. A part that cannot be read fails the boards that call it, not the design.
    const parts: Record<string, string> = {};
    let partNames: string[] = [];
    try {
        const partsDir = await inside("parts");
        partNames = partsDir ? (await fs.readdir(partsDir)).filter(n => n.endsWith(".ts") && ident.test(n.slice(0, -3))).sort() : [];
    } catch (e: any) { problems.push({ boardId: "", kind: "design", message: "parts: " + says(e) }); }
    if (partNames.length > 50) { problems.push({ boardId: "", kind: "design", message: `parts: ${partNames.length} files, only the first 50 by name are loaded` }); partNames = partNames.slice(0, 50); }
    for (const file of partNames) {
        const name = file.slice(0, -3), rel = "parts/" + file;
        // `d.parts.then` would make the scope look like a promise to `await`
        if (name === "then") { problems.push({ boardId: "", kind: "design", message: "parts/then.ts cannot be called as d.parts.then — rename it" }); continue; }
        try {
            const part = await source(rel);
            files.push({ id: "", path: path.relative(root, part!.full), source: part!.source });
            if (part!.outside) throw new Error(part!.outside);
            parts[name] = part!.full;
        } catch (e: any) { problems.push({ boardId: "", kind: "design", message: rel + ": " + says(e) }); }
    }

    // The boards' sources, before anything runs: together with the manifest, parts and css they are the digest.
    const sources: Array<{ id: string; rel: string; file: string; full?: string; error?: string }> = [];
    for (const id of names) {
        const rel = path.join(relFolder, "boards", id + ".ts");
        // Where a message about this board points. A path that left the design folder is not offered for editing:
        // such a board points at the manifest instead.
        const entry: (typeof sources)[number] = { id, rel, file: rel };
        try {
            const board = await source("boards/" + id + ".ts").catch(e => { entry.file = manifestPath; throw e; });
            // a board that does not exist yet would be created under boards/: that folder must be the design's own too
            if (!board && await inside("boards").then(() => false, () => true)) { entry.file = manifestPath; throw new Error("File outside the design folder: boards"); }
            if (!board) entry.error = "Board file not found";
            else {
                files.push({ id, path: rel, source: board.source });
                if (board.outside) entry.error = board.outside; else entry.full = board.full;
            }
        } catch (e: any) { entry.error = says(e) || "The board failed"; }
        sources.push(entry);
    }
    if (cssFile) files.push({ id: "", path: path.relative(root, cssFile), source: cssSource });
    // The widget library is part of what a drawing is made of: an edited widget is a new drawing.
    const library = await ctx.fns.wireframer.library({});
    const digest = Bun.hash(JSON.stringify([files, sources.map(b => [b.id, b.error ?? ""]), problems, library.stamp, outsideSeen])).toString(36);
    const kept: Map<string, { design: types.wireframer.Design; ms: number; used?: string[]; deps?: string }> = (((ctx.state as any).wireframer ??= {}).drawn ??= new Map());
    const last = kept.get(folder);
    // A drawing made under another deadline is not the same drawing: a board may have been stopped by it.
    // Nor is one whose boards called functions that are other files now. The worker loads a function from the file
    // the registry names at that moment: a function saved a moment before it was registered is "does not exist"
    // on the drawing, and no file changes when the registry catches up. So the names a drawing asked for are kept
    // with it and looked up again here (a kit's names are its folder's files, already in the digest).
    // every function file the server's registry knows, by name, as it is now: the workers of this drawing load the ones a board uses
    const known: Record<string, string> = {};
    const walk = (node: any, name: string, depth: number) => { for (const key of Object.keys(node ?? {})) { const v = node[key], full = name ? name + "." + key : key; if (typeof v === "function") { if (v.meta?.abs) known[full] = v.meta.abs; } else if (v && typeof v === "object" && depth < 3) walk(v, full, depth + 1); } };
    walk(ctx.state.registry, "", 0);
    const depsOf = async (names: string[], files: Record<string, string>): Promise<string> => {
        const now: unknown[] = [];
        for (const name of [...names].sort()) {
            if (kits.some(k => name.startsWith(k.name + "."))) continue;
            const abs = Object.hasOwn(files, name) ? files[name]! : "";
            const st = abs ? await fs.stat(abs).catch(() => null) : null;
            now.push([name, abs, st?.mtimeMs ?? 0, st?.size ?? 0]);
        }
        return Bun.hash(JSON.stringify(now)).toString(36);
    };
    // Which drawing each open tab last fetched (`shown`, with its problems: what the person sees) and which one it
    // was last told to fetch (`told`). The tab that fetches a drawing shows it.
    const state = (ctx.state as any).wireframer;
    const shown: Map<number, { picture: string; at: number; problems: types.wireframer.Design["problems"] }> = (state.shown ??= new Map());
    const told: Map<number, { picture: string; seq: number }> = (state.told ??= new Map());
    const fetched = (design: types.wireframer.Design) => {
        if (opts.forTab == null) return;
        shown.delete(Number(opts.forTab));
        shown.set(Number(opts.forTab), { picture: design.picture, at: Date.now(), problems: design.problems.slice(0, 50) });
        for (const id of [...shown.keys()].slice(0, Math.max(0, shown.size - 200))) shown.delete(id);
    };
    if (last && last.design.digest === digest && last.ms === LIMITS.ms && !opts.fresh && await depsOf(last.used ?? [], known) === last.deps) { fetched(last.design); return last.design; }

    // The worker of this drawing. A board that does not answer in time takes the worker with it; the next board gets a new one.
    let worker: Worker | null = null, sent = 0;
    const waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
    const stop = (why?: Error) => { worker?.terminate(); worker = null; for (const w of waiting.values()) w.fail(why ?? new Error("The drawing was stopped")); waiting.clear(); };
    const ask = async (job: Record<string, unknown>): Promise<any> => {
        if (!worker) {
            const made = new Worker((await import("node:url")).fileURLToPath(new URL("./render.entry.ts", import.meta.url)));
            made.onmessage = (e: MessageEvent) => { const w = waiting.get(e.data?.id); waiting.delete(e.data?.id); w?.ok(e.data); };
            made.onerror = (e: ErrorEvent) => { if (worker === made) stop(new Error("The board crashed: " + String(e?.message ?? "worker error").slice(0, 300))); };
            made.addEventListener("close", () => { if (worker === made) stop(new Error("The board ended its worker (process.exit?)")); });
            worker = made;
            await ask({ op: "init", files: known, kits: Object.fromEntries(kits.map(k => [k.name, k.files])) });
        }
        const id = ++sent;
        let timer: ReturnType<typeof setTimeout>;
        return new Promise<any>((ok, fail) => {
            waiting.set(id, { ok, fail });
            timer = setTimeout(() => { if (waiting.has(id)) stop(new Error(`The board did not finish in ${LIMITS.ms / 1000} s and was stopped`)); }, LIMITS.ms);
            worker!.postMessage({ ...job, id });
        }).finally(() => clearTimeout(timer));
    };

    // The elements of one board, read the way a browser reads them: its widget ids in order and the label of its root.
    async function read(markup: string, id: string) {
        const ids: string[] = []; let label = "";
        await new HTMLRewriter().on("[data-widget-id]", { element(el) {
            const widget = String(el.getAttribute("data-widget-id") ?? "");
            ids.push(widget);
            if (widget === "screen." + id && !label) label = el.getAttribute("data-selection-label") ?? "";
        } }).transform(new Response(markup)).text();
        return { ids, label };
    }
    // Where an id is written. The worker saw which line of the board or of a part called the widget: that is exact
    // and is the answer when the line draws this widget alone. A line that draws several (a loop over rows, a
    // helper) cannot tell them apart: there the line of the same file that spells this id — or the nearest
    // enclosing id — is the better answer, and the calling line is what is left. A widget written as raw markup
    // was never called: its id is searched for as text, the board's own file first, then the parts.
    // Spelled means: the first line with the id, or the longest tail of it, as a string (`"contacts.all.elena"`,
    // `"elena"`, `d.id + ".title"`).
    const partFiles = files.filter(f => f.path.split(path.sep).includes("parts"));
    const spelled = (text: string, id: string): number => {
        const lines = text.split("\n"), segments = id.split(".");
        for (let from = 0; from < segments.length; from++) {
            const tail = segments.slice(from).join(".");
            const forms = ['"', "'", "`"].flatMap(q => [q + tail + q, q + "." + tail + q]);
            const found = lines.map((line, i) => [line, i] as const).filter(([line]) => forms.some(form => line.includes(form)));
            if (!found.length) continue;
            // Where it is given as an id — the first item of a row, or after `id:` — rather than where it is only mentioned.
            const given = found.find(([line]) => forms.some(form => { const at = line.indexOf(form); return at >= 0 && /(\[|\bid:|Id:)\s*$/.test(line.slice(0, at)); }));
            return (given ?? found[0]!)[1] + 1;
        }
        return 0;
    };
    const whereIs = (boardId: string, file: string, id: string, called?: { file: string; line: number; alone: boolean }): { file: string; line: number } | null => {
        const own = files.find(f => f.id === boardId);
        if (!own) return null;
        if (id === "screen." + boardId) { const at = own.source.split("\n").findIndex(line => line.includes("export default")); return { file, line: Math.max(1, at + 1) }; }
        if (called) {
            const text = called.alone && called.line ? "" : files.find(f => f.path === called.file)?.source ?? "";
            let at = 0;
            for (let name = id; text && !at && name.includes("."); name = name.slice(0, name.lastIndexOf("."))) at = spelled(text, name);
            // line 0: called from this part, the line unknown and not spelled either — the part itself is the answer
            return { file: called.file, line: at || called.line || 1 };
        }
        const line = spelled(own.source, id);
        if (line) return { file, line };
        for (const part of partFiles) { const at = spelled(part.source, id); if (at) return { file: part.path, line: at }; }
        return null;
    };
    // The stylesheets that are built, while the boards are drawn. What they are built from besides their own
    // sources: the design's boards and parts, and the kits.
    const styleKey = Bun.hash(JSON.stringify([files.filter(f => f.path.endsWith(".ts")), outsideSeen])).toString(36);
    const building = builds.map(b => ctx.fns.wireframer.buildStyle({ build: b.build, cwd: b.cwd, source: folder, key: styleKey, force: !!opts.fresh })
        .catch((e: any) => ({ ok: false, css: "", cached: false, ms: 0, error: says(e), stale: false as boolean | undefined })));
    const boards: types.wireframer.Design["boards"] = [];
    const html: string[] = [];
    const used = new Set<string>();
    const seen = new Map<string, string>();
    try {
    for (const [index, { id, rel, file, full, error: unread }] of sources.entries()) {
        const number = String(index + 1).padStart(2, "0");
        let caption = number + " / " + id, out = "", error = unread ?? "";
        const called = new Map<string, { file: string; line: number; site: string }>();
        if (full) {
            try {
                const answer = await ask({ op: "board", file: full, board: id, number, title: doc.title, folder: relFolder, parts, maxHtml: LIMITS.html, isolate: doc.isolate === true });
                for (const name of Array.isArray(answer.used) ? answer.used : []) if (typeof name === "string") used.add(name);
                if (answer.error) error = answer.error;
                else if (answer.html.length > LIMITS.html) error = `The board returned ${Math.round(answer.html.length / 1000)} KB of HTML; the limit is ${LIMITS.html / 1000} KB`;
                else {
                    out = answer.html;
                    // the worker names files as it loaded them; a target names them as the workspace does
                    const named = new Map<string, string>([[full, file], ...Object.values(parts).map(p => [p, path.relative(root, p)] as [string, string])]);
                    for (const [w, at, line, column] of Array.isArray(answer.where) ? answer.where : []) {
                        const rel = named.get(at);
                        if (rel && Number.isInteger(line) && line >= 0) called.set(String(w), { file: rel, line, site: rel + ":" + line + ":" + column });
                    }
                }
            } catch (e: any) { error = says(e) || "The board failed"; }
        }
        const drawn = error ? { ids: [], label: "" } : await read(out, id);
        // An id a message cannot be about (a space, a quote, too long) is reported and left out: it is not selectable.
        const odd = [...new Set(drawn.ids.filter(w => !widgetId.test(w)))];
        if (odd.length) problems.push({ boardId: id, kind: "id", message: `Widget ids may hold only letters, digits, ".", "_" and "-" (up to 160): ${odd.slice(0, 5).map(w => JSON.stringify(w.slice(0, 40))).join(", ")}` });
        const widgets = drawn.ids.filter(w => widgetId.test(w));
        if (!error && !widgets.includes("screen." + id)) problems.push({ boardId: id, kind: "root", message: `The board has no element with data-widget-id="screen.${id}"; return d.board({ title, body })` });
        const label = drawn.label;
        if (label) caption = label.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
        // One pass: an id met twice here, or already owned by an earlier board. A failed board still owns its root.
        const own = new Set<string>(), twice = new Set<string>();
        for (const w of widgets) { if (own.has(w)) twice.add(w); own.add(w); }
        for (const dup of twice) problems.push({ boardId: id, kind: "duplicate", message: `Widget id "${dup}" is used more than once on this board` });
        for (const w of error ? ["screen." + id] : own) {
            const other = seen.get(w);
            if (other && other !== id) problems.push({ boardId: id, kind: "duplicate", message: `Widget id "${w}" is already used on board ${other}` });
            else seen.set(w, id);
        }
        if (error) {
            problems.push({ boardId: id, kind: "render", message: error });
            // The failed board keeps its place and stays selectable, so the person can ask the agent about it.
            out = `<section class="wf-board" data-wf-error aria-label="${esc(caption)}" data-widget-id="screen.${id}" data-selection-label="${esc(caption)}"><button class="wf-caption" type="button" title="Select board">${esc(caption)}</button><div class="wf-page">`
                + ctx.fns.w.empty({ icon: "warning", tone: "danger", title: "This board could not be drawn", hint: error + " — " + rel }) + "</div></section>";
        }
        const where: Record<string, { file: string; line: number }> = {};
        const sites = new Map<string, number>();
        for (const at of called.values()) sites.set(at.site, (sites.get(at.site) ?? 0) + 1);
        for (const w of error ? ["screen." + id] : own) {
            const seenAt = called.get(w);
            const at = whereIs(id, file, w, seenAt && { file: seenAt.file, line: seenAt.line, alone: sites.get(seenAt.site) === 1 });
            if (at) where[w] = at;
        }
        boards.push({ id, file, caption, widgets: widgets.length, ...(error ? { error } : {}), ids: error ? ["screen." + id] : [...own], where, html: out });
        html.push(out);
    }
    } finally { stop(); }
    for (const [i, b] of builds.entries()) {
        const built = await building[i]!;
        sheets[b.at] = built.css.replace(/<\//g, "<\\/") + "\n";
        Object.assign(b.entry, { bytes: built.css.length, ms: built.ms, cached: built.cached, ...(built.ok ? {} : { error: built.error ?? "failed" }) });
        // A build that failed leaves the sheet it made last on the page, when there is one: a red line in the list
        // of problems, not an unstyled design.
        if (!built.ok) problems.push({ boardId: "", kind: "design", message: `${b.label}: ${built.error ?? "failed"} — ${built.stale ? "the stylesheet built last is shown" : "no stylesheet"}; Refresh runs it again` });
    }
    const outsideCss = sheets.join("");
    // problems of the design itself come after those of its boards
    problems.sort((a, b) => Number(a.boardId === "") - Number(b.boardId === ""));
    // What was drawn, not only what it was drawn from: the same sources can give another result (a function
    // registered since), and a tab is current only when it shows this very drawing.
    const picture = Bun.hash(JSON.stringify([digest, html.join(""), outsideCss + css, problems])).toString(36);
    const design: types.wireframer.Design = {
        title: doc.title, folder: relFolder, digest, picture, html: html.join(""), css: outsideCss + css,
        kits: kits.map(k => ({ name: k.name, dir: k.dir, functions: Object.keys(k.files).length })), styles, isolate: doc.isolate === true,
        boardWidth: within(doc.boardWidth, 320, 1600, 740), columns: within(doc.columns, 1, 6, 3), lang: typeof doc.lang === "string" && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(doc.lang) ? doc.lang : "en",
        boards, files, problems,
    };
    kept.delete(folder);
    kept.set(folder, { design, ms: LIMITS.ms, used: [...used], deps: await depsOf([...used], known) });
    // a few designs are kept, not every one ever opened
    for (const key of [...kept.keys()].slice(0, Math.max(0, kept.size - 12))) kept.delete(key);
    // One drawing for everyone. Whoever asked for this one — the watcher, a person's Refresh, an agent's check or
    // snapshot — an open tab of the design that shows another is told to draw itself again, so the agent never
    // reads a drawing the person is not looking at. A tab told once is not told again for the same drawing.
    fetched(design);
    try {
        const open = (await ctx.fns.procs.db.select({ sql: "SELECT id, agent_id, payload->>'project' AS project FROM canvas_items WHERE kind = 'wireframer.design' AND closed_at IS NULL AND payload->>'file' = ?", params: [manifestPath] })) as Array<{ id: number | string; agent_id: string; project: string }>;
        for (const tab of open) {
            const id = Number(tab.id);
            if (shown.get(id)?.picture === picture || told.get(id)?.picture === picture) continue;
            // the same file name in another project is another design
            if (tab.project !== opts.project && await fs.realpath(String(tab.project)).catch(() => "") !== root) continue;
            told.delete(id); told.set(id, { picture, seq: (state.toldSeq = (state.toldSeq ?? 0) + 1) });
            await ctx.fns.canvas.refresh({ agentId: tab.agent_id, itemId: id }).catch(() => null);
        }
        for (const id of [...told.keys()].slice(0, Math.max(0, told.size - 200))) told.delete(id);
    } catch (error: any) {
        ctx.fns.procs.log.warn({ event: "wireframer.tabs.failed", msg: String(error?.message ?? error), folder: relFolder });
    }
    return design;
}
