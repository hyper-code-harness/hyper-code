/**
 * Draws the pending-message queue tray above the composer from its model.
 *
 * The pure half of agent.queueTray (docs/draw-functions.md): it reads nothing, formats nothing and
 * decides nothing. Returns an empty string when there are no queued items so the outer live region
 * collapses without shifting layout.
 * @param opts.agentId Chat whose queue actions the buttons address.
 * @param opts.heading Header text, e.g. "Queued (2)".
 * @param opts.items Queued follow-up items in FIFO order.
 */
export default function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Chat whose queue actions the buttons address. */
        agentId: string;
        /** Header text, e.g. "Queued (2)". */
        heading: string;
        /** Queued follow-up items in FIFO order. */
        items: Array<{
            /** Stable queued item identifier. */
            id: string;
            /** Truncated single-line preview shown in the row. */
            preview: string;
            /** Full single-line text shown in the row tooltip. */
            fullText: string;
            /** Original text loaded into the composer when editing. */
            rawText?: string;
            /** Optional compact file suffix when the item has both text and attachments. */
            attachmentsLabel?: string;
            /** Disambiguated accessible name for the Edit button. */
            editLabel?: string;
            /** Disambiguated accessible name for the Steer button, starting with "Steer". */
            steerLabel: string;
            /** Disambiguated accessible name for the Remove button. */
            removeLabel: string;
        }>;
    },
): string {
    if (!opts.items.length) return "";
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    const w = ctx.fns.w;
    const agentPath = encodeURIComponent(opts.agentId);
    const rows = opts.items.map((item) => {
        const itemPath = encodeURIComponent(item.id);
        const editBtn = w.iconButton({
            icon: "pencil-simple",
            size: 24,
            label: item.editLabel ?? `Edit queued message: ${item.preview}`,
            marks: { action: "queue-edit", entity: "queue-item", id: item.id },
        });
        const steerBtn = w.button({
            label: "Steer",
            size: "sm",
            tone: "neutral",
            action: { post: `/agent/${agentPath}/queue/${itemPath}/steer`, swap: "none" },
            title: "Send now and steer the active turn (⌘⇧Enter / Ctrl+Shift+Enter steers oldest)",
            marks: { action: "queue-steer", entity: "queue-item", id: item.id },
            attrs: { "aria-label": item.steerLabel },
        });
        const removeBtn = w.iconButton({
            icon: "x",
            size: 24,
            label: item.removeLabel,
            action: { post: `/agent/${agentPath}/queue/${itemPath}/remove`, swap: "none" },
            marks: { action: "queue-remove", entity: "queue-item", id: item.id },
        });
        const meta = item.attachmentsLabel ? `<span class="w-queue-meta">${esc(item.attachmentsLabel)}</span>` : "";
        return `<li class="w-queue-item" data-queue-item="${esc(item.id)}" data-queue-text="${esc(item.rawText ?? item.fullText)}">`
            + `<span class="w-queue-text" title="${esc(item.fullText)}">${esc(item.preview)}</span>`
            + meta
            + `<span class="w-queue-actions">${editBtn}${steerBtn}${removeBtn}</span>`
            + `</li>`;
    }).join("");
    return `<div class="w-queue-tray" data-queue-tray>`
        + `<div class="w-queue-head"><span class="w-queue-title">${esc(opts.heading)}</span></div>`
        + `<ol class="w-queue-list" role="list">${rows}</ol>`
        + `</div>`;
}
