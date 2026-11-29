// The worker that runs the board functions of ONE drawing of a design (wireframer.document starts it and
// terminates it when the drawing is done). Three things follow from running the boards here and not in the server:
//   - nothing of a board stays in the server's memory: every drawing starts with an empty module cache, so an
//     edited board is simply read again, and old versions do not pile up;
//   - a board that never returns — even one spinning in synchronous code — is stopped by terminating the worker;
//   - a board draws, it does not reach into the server: `ctx.state` is empty here, there is no database, and of
//     ctx.fns a board may call the widget library only (ALLOWED below).
//     That is a guard rail for design code, not a sandbox: a board is still trusted project code with the file
//     system and the network of this process.
// The widget functions are loaded on first use from the files the server's registry names (so `.hyper`
// overrides and hot-reloaded edits are what a board gets).
import { createRequire } from "node:module";
declare var self: Worker;

const require = createRequire(import.meta.url);
/** What a board or a part may call: the widgets, Markdown, this plugin's two helpers, and the diagram drawing functions (diagramer flow/scenario/selectable/kit and sketch.*, diagrams.*, svg.flowHelpers). */
const ALLOWED = (name: string) => name.startsWith("w.") || name.startsWith("markdown.") || name === "wireframer.board" || name === "wireframer.cards"
    || name === "diagramer.flow" || name === "diagramer.scenario" || name.startsWith("diagramer.sketch.") || name === "diagramer.kit" || name === "diagramer.selectable" || name.startsWith("diagrams.") || name === "svg.flowHelpers";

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
let drawing: { sources: string[]; running: string[]; where: Map<string, [file: string, line: number, column: number]> } | null = null;
const note = (id: string) => {
    const part = drawing!.running.at(-1);
    for (const frame of String(new Error().stack ?? "").split("\n")) for (const file of drawing!.sources) {
        const at = frame.indexOf(file + ":");
        const m = at < 0 ? null : /^(\d+):(\d+)/.exec(frame.slice(at + file.length + 1));
        if (!m) continue;
        drawing!.where.set(id, part && part !== file ? [part, 0, 0] : [file, Number(m[1]), Number(m[2])]);
        return;
    }
};
// Every function name the board being drawn asked for, found or not, its widgets' own calls included: the server
// keeps the list with the drawing, and a name that is another file later — or exists at last — makes it stale.
let asked: Set<string> | null = null;
const call = (name: string, opts: any) => {
    asked?.add(name);
    if (drawing && typeof opts?.widgetId === "string" && !drawing.where.has(opts.widgetId)) note(opts.widgetId);
    const kit = kitOf(name);
    let fn = loaded.get(name);
    if (!fn) {
        const abs = kit ? (Object.hasOwn(kits[kit.ns]!, kit.fn) ? kits[kit.ns]![kit.fn] : undefined) : files[name];
        if (!abs) throw new Error(kit ? `ctx.fns.${name} does not exist: the kit ${kit.ns} has no ${kit.fn}.ts` : `ctx.fns.${name} does not exist`);
        fn = require(abs).default;
        if (typeof fn !== "function") throw new Error(`ctx.fns.${name} is not a function`);
        loaded.set(name, fn);
    }
    return fn(kit ? outer : inner, null, opts ?? {});
};
const fns = (guard: (name: string) => boolean) => {
    const at = (name: string): any => new Proxy(function () {}, {
        get: (_t, key) => typeof key === "string" && key !== "then" ? at(name ? name + "." + key : key) : undefined,
        apply: (_t, _this, args) => {
            if (!guard(name)) throw new Error(`A board draws with widgets only: ctx.fns.${name} is not available (ctx.fns.w.*, ctx.fns.markdown.*, ctx.fns.wireframer.cards, ctx.fns.diagramer.flow|scenario|selectable|kit|sketch.*, ctx.fns.diagrams.*, ctx.fns.svg.flowHelpers${Object.keys(kits).map(ns => `, ctx.fns.${ns}.*`).join("")})`);
            return call(name, args[0]);
        },
    });
    return at("");
};
// What the widgets call among themselves is not restricted; what a board calls is.
inner.fns = fns(() => true);
const outer: any = { state: {}, env: {}, session: null, fns: fns(name => ALLOWED(name) || !!kitOf(name)) };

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
        const seen = drawing = { sources: [job.file, ...Object.values(job.parts)], running: [], where: new Map() };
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
