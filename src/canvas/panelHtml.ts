/**
 * Renders the canvas work surface shown left of an agent's chat.
 *
 * The panel is always in the agent page; the page's data-canvas-open attribute shows or hides it, so
 * toggling never re-renders the chat (drafts, scroll and streaming stay put). Tabs come from canvas.list;
 * the active tab's body is drawn by its kind (canvas catalog). A kind that fails to render shows its error
 * in the body instead of breaking the agent page.
 * @param opts.agentId Agent whose canvas to render.
 * @param opts.itemId Draw this open tab instead of the shared active one, without switching it (a phone).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose canvas to render. */
        agentId: string;
        /** Draw this open tab instead of the shared active one, without switching it (a phone). */
        itemId?: number;
    },
): Promise<string> {
    const w = ctx.fns.w;
    const id = w.escape({ text: opts.agentId });
    const esc = (text: string) => w.escape({ text });
    const items = await ctx.fns.canvas.list({ agentId: opts.agentId }).catch(() => [] as types.canvas.Item[]);
    const kinds = ((ctx.state as any).canvas?.kinds ?? {}) as Record<string, types.canvas.Registered>;
    const iconOf = (item: types.canvas.Item) => kinds[item.kind]?.icon ?? "square";
    const active = items.find(i => opts.itemId === undefined ? i.active : i.id === opts.itemId) ?? null;
    const closed = await ctx.fns.canvas.list({ agentId: opts.agentId, closed: true, limit: 50 }).catch(() => [] as types.canvas.Item[]);
    const now = Date.now();
    const ago = (ms: number) => {
        const s = Math.max(0, Math.round((now - ms) / 1000));
        if (s < 60) return "just now";
        if (s < 3600) return `${Math.round(s / 60)} min ago`;
        if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
        return `${Math.round(s / 86_400)} d ago`;
    };
    const stamp = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const openUrl = `/canvas/${encodeURIComponent(opts.agentId)}`;
    const rev = await ctx.fns.canvas.revision({ agentId: opts.agentId, itemId: opts.itemId });

    // Tabs: macOS Finder-style equal segments (w.tabs). canvas.js selects and closes them by these hooks.
    // Pinned tabs come first (canvas.list orders them), drawn as their icon; every tab can be dragged (canvas.js
    // posts { move } on drop, canvas.move pins or unpins by where it lands).
    const tabs = w.tabs({
        active: active ? String(active.id) : undefined,
        draggable: items.length > 1,
        items: items.map(item => ({
            id: String(item.id),
            label: item.title,
            // A label is enough: the kind's generic icon (the same for every page) only takes room. A pinned tab
            // shows two letters of its title (w.tabs); a tab with an icon of its own (args.icon) keeps it.
            icon: typeof item.args.icon === "string" ? item.args.icon : undefined,
            pinned: item.pinned,
            title: `${item.title}${item.pinned ? " · pinned" : ""} · opened ${stamp(item.createdAt)}`,
            action: { action: "select-canvas-tab" },
            attrs: { "data-canvas-tab": item.id },
            close: { action: "close-canvas-tab" },
            closeAttrs: { "data-canvas-close-item": item.id },
        })),
    });

    // All tabs, as Chrome's tab search: one list of every open tab (in the strip's order, pinned first) and the
    // recently closed ones, with a filter once the list is long. It is the way to a tab the crowded strip cannot
    // show by name. Closing only marks a tab, so a closed one comes back with its state (kept 30 days).
    const historyId = `canvas-all-tabs-${String(opts.agentId).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const openRows = items.map(item => w.listRow({
        label: item.title,
        icon: item.pinned ? "push-pin" : iconOf(item),
        current: item.active,
        action: { action: "goto-canvas-tab" },
        attrs: { "data-canvas-goto": item.id, "aria-label": `${item.title}${item.pinned ? " — pinned" : ""} — opened ${stamp(item.createdAt)}` },
        end: item.pinned ? undefined : w.iconButton({ icon: "x", label: `Close ${item.title}`, size: 24, attrs: { "data-canvas-close-item": item.id } }),
    })).join("");
    const closedRows = closed.map(item => w.listRow({
        label: item.title,
        icon: iconOf(item),
        hint: ago(item.closedAt ?? now),
        action: { action: "reopen-canvas-tab" },
        attrs: { "data-canvas-reopen": item.id, "aria-label": `${item.title} — opened ${stamp(item.createdAt)}, closed ${stamp(item.closedAt ?? now)}` },
    })).join("");
    const history = items.length > 1 || closed.length ? w.popover({
        id: historyId,
        label: "All tabs",
        placement: "below-end",
        width: 320,
        attrs: { "data-canvas-all-tabs": true },
        trigger: w.iconButton({ icon: "caret-down", label: `All tabs — ${items.length} open${closed.length ? `, ${closed.length} recently closed` : ""}`, action: { popover: historyId }, size: 28, marks: { action: "all-canvas-tabs" } }),
        body: (items.length + closed.length > 8 ? w.input({ name: "canvasTabFilter", type: "search", placeholder: "Filter tabs…", label: "Filter tabs", autocomplete: "off" }) : "")
            + (items.length ? w.listSection({ title: "Open", count: items.length, rows: openRows }) : "")
            + (closed.length ? w.listSection({ title: "Recently closed", count: closed.length, rows: closedRows }) : ""),
    }) : "";

    // Canvas controls live with the canvas: fold the chat into a circle over it (canvas on the whole page), reload, close.
    const foldChat = w.iconButton({ icon: "arrows-out-simple", label: "Canvas on the whole page — ⌘\\", size: 28, marks: { action: "fold-chat" },
        action: { post: openUrl, vals: { op: "toggleChat" } }, attrs: { "data-canvas-chat-toggle": true, "hx-disabled-elt": "this" } });
    const reload = active ? w.iconButton({ icon: "arrow-clockwise", label: "Reload tab", size: 28, marks: { action: "reload-canvas-tab" }, attrs: { "data-canvas-reload": true } }) : "";
    // Right-click on a tab, as in Chrome: reload that tab, pin or unpin, close it, close the others, close the ones to its right
    // (pinned tabs stay with the last two). One w.menu per tab (ui/hotkeys.js opens it at the pointer); each item
    // is a plain htmx post and every page of the chat follows canvas.changed.
    const tabMenus = items.map((item, i) => {
        const op = (tabOp: string) => ({ post: openUrl, vals: { tabOp, itemId: item.id } });
        const others = items.some(o => o.id !== item.id && !o.pinned);
        const right = items.slice(i + 1).some(o => !o.pinned);
        return w.menu({
            id: `canvas-tab-menu-${item.id}`,
            label: `${item.title} — tab actions`,
            contextOf: `[data-canvas-header] .w-tab:has(> [data-canvas-tab="${item.id}"])`,
            items: [
                { label: "Reload tab", icon: "arrow-clockwise", action: { action: "reload-canvas-tab" } },
                "-",
                { label: item.pinned ? "Unpin" : "Pin", icon: item.pinned ? "push-pin-slash" : "push-pin", action: op(item.pinned ? "unpin" : "pin") },
                "-",
                { label: "Close", icon: "x", action: op("close") },
                ...(others ? [{ label: "Close other tabs", action: op("closeOthers") }] : []),
                ...(right ? [{ label: "Close tabs to the right", action: op("closeRight") }] : []),
            ],
        });
    }).join("");
    const close = w.iconButton({ icon: "x", label: "Close canvas", size: 28, marks: { action: "close-canvas" }, attrs: { "data-canvas-toggle": "close" } });
    const header = w.paneHeader({ center: tabs, actions: history + foldChat + reload + close + tabMenus, attrs: { "data-canvas-header": true } });

    let body: string;
    if (!active) {
        body = w.empty({ icon: "square-half", title: "Canvas is empty", hint: "Files, images, documents and diagrams opened by you or the agent will appear here." });
    } else {
        const kind = kinds[active.kind];
        try {
            if (!kind) throw new Error(`canvas kind "${active.kind}" is not loaded`);
            body = await kind.render(ctx, { agentId: opts.agentId, item: active });
        } catch (error: any) {
            body = w.empty({ icon: "warning", title: "This tab could not be drawn", hint: String(error?.message ?? error), tone: "danger" });
        }
    }

    // The canvas folded into a bar (shown only while the canvas is closed, ui.layout CSS): a header cell that opens
    // it, then one icon per tab that opens it on that tab. Plain htmx posts; every page follows canvas.changed.
    const rail = w.rail({
        label: "Canvas (closed)",
        attrs: { "data-canvas-rail": true },
        head: w.railItem({ label: "Open canvas — ⌘\\", icon: "square-half", action: { post: openUrl, vals: { open: true } } }),
        items: items.map(item => w.railItem({ label: `Open ${item.title}`, icon: iconOf(item), current: item.active, action: { post: openUrl, vals: { open: true, activeItemId: item.id } } })).join(""),
    });

    const state = active && kinds[active.kind]?.liveState ? ` data-canvas-state="${esc(JSON.stringify(active.state))}"` : "";
    return `<section id="canvas-panel" data-canvas-panel data-agent-id="${id}" data-canvas-rev="${rev.panel}" aria-label="Canvas" class="canvas-panel">
  ${rail}
  ${header}
  <div data-canvas-body data-canvas-item="${active?.id ?? ""}" data-canvas-kind="${esc(active?.kind ?? "")}" data-canvas-body-rev="${rev.body}"${state}${active && kinds[active.kind]?.popup ? " data-canvas-popup" : ""}${active ? "" : " data-empty"}>${body}</div>
</section>
<div class="canvas-resizer" data-canvas-resizer role="separator" aria-orientation="vertical" aria-label="Resize chat" tabindex="0"></div>`;
}
