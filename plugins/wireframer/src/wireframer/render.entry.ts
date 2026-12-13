// The worker that runs the board functions of ONE drawing of a design (wireframer.document starts it and
// terminates it when the drawing is done). Three things follow from running the boards here and not in the server:
//   - nothing of a board stays in the server's memory: every drawing starts with an empty module cache, so an
//     edited board is simply read again, and old versions do not pile up;
//   - a board that never returns — even one spinning in synchronous code — is stopped by terminating the worker;
//   - a board draws, it does not reach into the server: `ctx.state` is empty here and there is no database
//     (any function of ctx.fns may be called; one that needs the server's state fails by itself).
//     That is not a sandbox: a board is still trusted project code with the file
//     system and the network of this process.
// The widget functions are loaded on first use from the files the server's registry names (so `.hyper`
// overrides and hot-reloaded edits are what a board gets).
import { createRequire } from "node:module";
declare var self: Worker;

const require = createRequire(import.meta.url);
// A board or a part may call any function the server's registry knows — the chat's own renderers as well as the
// widgets — so a design can be drawn with the code of the real screen. What it is given is still a ctx for
// drawing: empty `ctx.state`, no session, no database; a function that needs those fails with its own message.

let files: Record<string, string> = {};
// The kits of the design (studio.json `kits`): a namespace and the function files of its folder. A kit is another
// project's widget library, so its names are its own: `ctx.fns.<namespace>.<fn>` is the kit's file or an error,
// never a function the server happens to have under the same name. A kit function is given the board's ctx — it
// may call what a board may call: kits and the library.
let kits: Record<string, Record<string, string>> = {};
const kitOf = (name: string) => { const dot = name.lastIndexOf("."), ns = dot > 0 ? name.slice(0, dot) : ""; return ns && Object.hasOwn(kits, ns) ? { ns, fn: name.slice(dot + 1) } : null; };
const loaded = new Map<string, (...args: any[]) => any>();
const inner: any = { state: {}, env: process.env, session: null };
// Where each widget of the board being drawn was called from: the nearest line of the board file or of a part on
// the stack when a widget function is given a `widgetId`. That is the line a person would edit — exact, where a
// search for the id as text can only guess. The engine drops the frame of a function that ends in the call
// (`return w.heading(…)`, an arrow with an expression body): then the nearest frame left is the caller's. For a
// helper inside a board that is still a line of the board; for a part it would be the wrong file, so the parts
// being run are kept here, and a widget whose nearest frame is not the running part is put down as written
// somewhere in that part (line 0: the server looks the id up in the part's text).
Error.stackTraceLimit = 40;
let drawing: { sources: string[]; running: string[]; where: Map<string, [file: string, line: number, column: number]>; board: string; parts: Record<string, string>; sites: Map<string, number> } | null = null;
const siteOf = (): [file: string, line: number, column: number] | null => {
    const part = drawing!.running.at(-1);
    for (const frame of String(new Error().stack ?? "").split("\n")) for (const file of drawing!.sources) {
        const at = frame.indexOf(file + ":");
        const m = at < 0 ? null : /^(\d+):(\d+)/.exec(frame.slice(at + file.length + 1));
        if (!m) continue;
        return part && part !== file ? [part, 0, 0] : [file, Number(m[1]), Number(m[2])];
    }
    return null;
};
const note = (id: string) => { const at = siteOf(); if (at) drawing!.where.set(id, at); };
// Every widget is selectable, an id given or not. A call made by the board's (or a part's) own code without a
// `widgetId` is named by where it is: `<board>.L<line>c<column>`, or `<board>.<part>.L…` in a part, and `.2`, `.3`…
// when the same line draws again (a .map). The id goes on the first tag of what the call returned, unless that tag
// already has one. Only calls of the design's own code are named — what a widget draws inside itself is selected
// with it (a widget passed as another's body is named too, and nests) — and only a synchronous result. Such an id lasts until an edit moves the line; give `widgetId` where a selection must
// survive edits (a row of data, a node of a diagram).
let depth = 0;
const autoId = (): string | null => {
    const at = siteOf();
    if (!at || !at[1]) return null;
    const partName = Object.entries(drawing!.parts).find(([, abs]) => abs === at[0])?.[0];
    const base = `${drawing!.board}.${partName ? partName.replace(/[^A-Za-z0-9_-]/g, "_") + "." : ""}L${at[1]}c${at[2]}`;
    const n = (drawing!.sites.get(base) ?? 0) + 1;
    drawing!.sites.set(base, n);
    const id = n > 1 ? `${base}.${n}` : base;
    drawing!.where.set(id, at);
    return id;
};
const named = (html: string, id: string) => {
    const m = /^\s*<([a-zA-Z][\w:-]*)\b[^>]*>/.exec(html);
    if (!m || /\sdata-widget-id=/.test(m[0])) return html;
    const at = m[0].indexOf("<") + 1 + m[1]!.length;
    return html.slice(0, at) + ` data-widget-id="${id}"` + html.slice(at);
};
// Every function name the board being drawn asked for, found or not, its widgets' own calls included: the server
// keeps the list with the drawing, and a name that is another file later — or exists at last — makes it stale.
let asked: Set<string> | null = null;
const call = (name: string, opts: any) => {
    asked?.add(name);
    if (drawing && typeof opts?.widgetId === "string" && !drawing.where.has(opts.widgetId)) note(opts.widgetId);
    const auto = drawing && depth === 0 && !(typeof opts?.widgetId === "string" && opts.widgetId) && name !== "wireframer.board" ? autoId() : null;
    const kit = kitOf(name);
    let fn = loaded.get(name);
    if (!fn) {
        const abs = kit ? (Object.hasOwn(kits[kit.ns]!, kit.fn) ? kits[kit.ns]![kit.fn] : undefined) : files[name];
        if (!abs) throw new Error(kit ? `ctx.fns.${name} does not exist: the kit ${kit.ns} has no ${kit.fn}.ts` : `ctx.fns.${name} does not exist`);
        fn = require(abs).default;
        if (typeof fn !== "function") throw new Error(`ctx.fns.${name} is not a function`);
        loaded.set(name, fn);
    }
    depth++;
    let out: any;
    try { out = fn(kit ? outer : inner, null, opts ?? {}); } finally { depth--; }
    return auto && typeof out === "string" ? named(out, auto) : out;
};
const fns = () => {
    const at = (name: string): any => new Proxy(function () {}, {
        get: (_t, key) => typeof key === "string" && key !== "then" ? at(name ? name + "." + key : key) : undefined,
        apply: (_t, _this, args) => call(name, args[0]),
    });
    return at("");
};
inner.fns = fns();
const outer: any = { state: {}, env: {}, session: null, fns: fns() };

type Job = { id: number; op: "init"; files: Record<string, string>; kits?: Record<string, Record<string, string>> }
    | { id: number; op: "board"; file: string; board: string; number: string; title: string; folder: string; parts: Record<string, string>; maxHtml: number; isolate?: boolean };

const parts = new Map<string, ((...args: any[]) => any) | Error>();
self.onmessage = async (event: MessageEvent<Job>) => {
    const job = event.data;
    try {
        if (job.op === "init") { files = job.files; kits = job.kits ?? {}; postMessage({ id: job.id }); return; }
        // A part is loaded when a board first calls it — synchronously, since a board calls it like an ordinary
        // function — and once per worker. One that cannot be loaded fails the boards that call it, not the others.
        const partOf = (name: string) => {
            if (!parts.has(name) && job.parts[name]) {
                try {
                    const part = require(job.parts[name]!).default;
                    parts.set(name, typeof part === "function" ? part : new Error("The file must default-export a function"));
                } catch (error: any) { parts.set(name, error instanceof Error ? error : new Error(String(error))); }
            }
            return parts.get(name);
        };
        const scope: any = {
            id: job.board, number: job.number, title: job.title, folder: job.folder,
            board: (o: any) => call("wireframer.board", { id: job.board, number: job.number, title: o?.title, body: o?.body, pad: o?.pad, width: o?.width, isolate: o?.isolate ?? job.isolate }),
            parts: new Proxy({}, { get(_t, name) {
                if (typeof name !== "string" || name === "then") return undefined;
                const part = partOf(name);
                if (!part) throw new Error(`No part "${name}" in ${job.folder}/parts`);
                if (part instanceof Error) throw new Error(`parts/${name}.ts: ${part.message}`);
                return (o?: Record<string, any>) => {
                    drawing?.running.push(job.parts[name]!);
                    try { return part(outer, scope, o ?? {}); } finally { drawing?.running.pop(); }
                };
            } }),
        };
        const board = (await import(job.file)).default;
        if (typeof board !== "function") throw new Error("The file must default-export a function");
        const seen = drawing = { sources: [job.file, ...Object.values(job.parts)], running: [], where: new Map(), board: job.board, parts: job.parts, sites: new Map() };
        const used = asked = new Set<string>();
        const html = await board(outer, scope);
        drawing = null; asked = null;
        if (typeof html !== "string") throw new Error("The board function must return HTML");
        // too much is refused here: it is never copied into the server
        if (html.length > job.maxHtml) throw new Error(`The board returned ${Math.round(html.length / 1000)} KB of HTML; the limit is ${job.maxHtml / 1000} KB`);
        postMessage({ id: job.id, html, where: [...seen.where].map(([id, at]) => [id, ...at]), used: [...used] });
    } catch (error: any) {
        const used = asked ? [...asked] : [];
        drawing = null; asked = null;
        postMessage({ id: job.id, error: String(error?.message ?? error).slice(0, 500) || "The board failed", used });
    }
};
