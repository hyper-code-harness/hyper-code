/** Buttons, badges and the small marks of Hyper's widget library. Sample data only. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const row = (html: string) => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">${html}</div>`;
    const tones = ["neutral", "primary", "accent", "success", "warning", "danger", "ghost"] as const;
    const buttons = w.card({ widgetId: "controls.buttons", title: "Buttons", body: `<div class="wf-stack">`
        + row(tones.map(tone => w.button({ widgetId: "controls.button." + tone, label: tone[0]!.toUpperCase() + tone.slice(1), tone })).join(""))
        + row(w.button({ widgetId: "controls.button.icon", label: "New agent", icon: "plus", tone: "primary" })
            + w.button({ widgetId: "controls.button.small", label: "Small", size: "sm" })
            + w.button({ widgetId: "controls.button.disabled", label: "Disabled", disabled: true })
            + w.button({ widgetId: "controls.button.keys", label: "Search", icon: "magnifying-glass", keys: "⌘K" }))
        + row(w.iconButton({ icon: "gear", label: "Settings" }) + w.iconButton({ icon: "bell", label: "Notifications", badge: 3 })
            + w.iconButton({ icon: "push-pin", label: "Pinned", pressed: true }) + w.iconButton({ icon: "trash", label: "Delete", tone: "danger" })
            + w.iconButton({ icon: "archive", label: "Archive", size: 24 }))
        + `</div>` });
    const badgeTones = ["neutral", "info", "success", "warning", "danger", "accent"] as const;
    const badges = w.card({ widgetId: "controls.badges", title: "Badges and marks", body: `<div class="wf-stack">`
        + row(badgeTones.map(tone => w.badge({ widgetId: "controls.badge." + tone, text: tone, tone })).join("") + w.badge({ widgetId: "controls.badge.count", text: 12, tone: "info" }))
        + row((["idle", "running", "unread", "waiting", "done", "warning", "error"] as const).map(state => w.dot({ state, label: state })).join(""))
        + row(w.spinner({ kind: "arc", size: 16 }) + w.ring({ value: 62, max: 100, label: "Context 62%", size: 20 }) + w.ring({ value: 91, max: 100, label: "Context 91%", tone: "danger", size: 20 })
            + w.kbd({ keys: "⌘K" }) + w.kbd({ keys: "Ctrl+Shift+P" }) + w.icon({ name: "sparkle", size: 16 }) + w.icon({ name: "warning", size: 16, tone: "warning" }))
        + `</div>` });
    const choice = w.card({ widgetId: "controls.choice", title: "Choice", body: `<div class="wf-stack">`
        + w.segmented({ name: "view", value: "board", items: [{ label: "List", value: "list" }, { label: "Board", value: "board" }, { label: "Timeline", value: "timeline" }] })
        + w.tabs({ active: "open", variant: "underline", items: [{ id: "open", label: "Open", count: 8 }, { id: "done", label: "Done", count: 31 }, { id: "archived", label: "Archived" }] })
        + w.switch({ name: "rag", label: "Function search", hint: "Find functions by meaning before each turn", on: true })
        + w.switch({ name: "quiet", label: "Quiet mode", hint: "No toasts while this agent works" })
        + `</div>` });
    return d.board({ title: "Controls", body: w.heading({ widgetId: "controls.title", title: "Controls", meta: "Buttons, badges, marks and switches — w.*" }) + buttons + badges + choice });
}
