// A design folder as a canvas tab (kind wireframer.design): all its boards on one pannable canvas, in a
// sandboxed page of its own (Kind.frame). The boards are drawn from their sources when the frame loads, and the
// tab draws itself again when the design folder changes (wireframer.watch); camera, selection and the place
// the agent pointed at live in the tab state.

export const hint = "a code-defined design (a folder with studio.json) as boards on a pannable canvas — open it with wireframer.open({ file }), not canvas.show; the person selects a widget and asks about it in place, wireframer.focus({ board }) moves the view, wireframer.refresh({}) draws it again after an edit";

export default {
    icon: "layout",
    liveState: true,
    live: true,
    popup: "wireframer.askPopup",
    async prepare(ctx: Context, opts: { agentId: string; args: Record<string, any> }) {
        const project = String(opts.args.project ?? ""), file = String(opts.args.file ?? "");
        // Fails in the agent's turn, not as an error box nobody reads.
        const doc = await ctx.fns.wireframer.document({ project, file });
        return { args: { project, file: doc.files[0]!.path }, title: "Wireframer · " + doc.title };
    },
    render(ctx: Context, opts: { agentId: string; item: types.canvas.Item }) {
        return ctx.fns.canvas.frameTag({ agentId: opts.agentId, item: opts.item });
    },
    async frame(ctx: Context, opts: { agentId: string; item: types.canvas.Item }) {
        const project = String(opts.item.args.project), file = String(opts.item.args.file);
        // The Refresh button of the page counts up `redraw` in the tab state before it reloads the frame: the
        // boards are then run again even though their sources are the same (a widget of the library changed).
        const seen: Map<number, number> = (((ctx.state as any).wireframer ??= {}).redrawn ??= new Map());
        const asked = Number(opts.item.state?.redraw ?? 0);
        const fresh = seen.has(opts.item.id) && seen.get(opts.item.id) !== asked;
        seen.set(opts.item.id, asked);
        const data = await ctx.fns.wireframer.document({ project, file, fresh, forTab: opts.item.id });
        // From now on the tab follows the folder: an edited board draws itself again.
        await ctx.fns.wireframer.watch({ project, file, digest: data.digest }).catch(() => null);
        // Which boards look different from what this tab drew last: the page outlines them for a moment.
        const pictures: Map<number, Record<string, string>> = ((ctx.state as any).wireframer.pictures ??= new Map());
        const now = Object.fromEntries(data.boards.map(b => [b.id, Bun.hash(b.html).toString(36)]));
        const before = pictures.get(opts.item.id);
        const changed = before ? data.boards.filter(b => before[b.id] !== now[b.id]).map(b => b.id) : [];
        pictures.set(opts.item.id, now);
        for (const id of [...pictures.keys()].slice(0, Math.max(0, pictures.size - 50))) pictures.delete(id);
        // the page gets the boards once, as `html`; the per-board index stays on the server
        return { html: await ctx.fns.wireframer.workspace({ lang: data.lang, title: data.title }), data: { ...data, changed, boards: data.boards.map(({ html, ids, ...board }) => board) } };
    },
    async describe(ctx: Context, opts: { item: types.canvas.Item }) {
        // What is wrong on the tab as the person sees it now (the drawing it last fetched): said here, every turn,
        // so a board that failed is not something the agent learns from the person.
        const seen = (ctx.state as any).wireframer?.shown?.get(opts.item.id) as { problems: types.wireframer.Design["problems"] } | undefined;
        const wrong = seen?.problems ?? [];
        const trouble = wrong.length ? ` — ${wrong.length} problem${wrong.length > 1 ? "s" : ""} ON THE TAB: ${wrong.slice(0, 3).map(p => `${p.boardId ? "board " + p.boardId : "design"}: ${p.message.slice(0, 160)}`).join(" | ")}${wrong.length > 3 ? " | … wireframer.problems({}) lists all" : ""}` : "";
        const what = `Wireframer design ${String(opts.item.args.file).replace(/\/studio\.json$/, "")}${trouble} — wireframer.focus({ board }) moves the view, wireframer.refresh({}) draws it again, wireframer.problems({}) reads what is wrong on it`;
        // The page says only which id is picked. Where that is — board, label, source file — is read from the
        // sources here, so the agent never takes a path from the page.
        const picked = opts.item.state?.selectedWidget;
        if (!picked || typeof picked.id !== "string") return what;
        try {
            const t = await ctx.fns.wireframer.resolve({ project: String(opts.item.args.project), file: String(opts.item.args.file), id: picked.id, ...(typeof picked.boardId === "string" ? { board: picked.boardId } : {}) });
            const more = Array.isArray(opts.item.state?.selectedWidgets) ? opts.item.state.selectedWidgets.filter((s: any) => typeof s?.id === "string").map((s: any) => s.id).slice(0, 8) : [];
            return `${what}; selected: ${t.kind} ${t.id} "${t.label}" on board ${t.boardId} (${t.board}), source ${t.file}${t.line ? ":" + t.line : ""}${more.length ? `; also selected: ${more.join(", ")}` : ""}`;
        } catch { return `${what}; the selection ${JSON.stringify(picked.id).slice(0, 80)} is not in the design as it is on disk now`; }
    },
} satisfies types.canvas.Kind;
